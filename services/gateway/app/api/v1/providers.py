"""Tenant-isolated provider connection management, credential rotation, health checks, and model discovery."""

from __future__ import annotations

import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import (
    get_adapter_factory,
    get_current_user,
    get_repository,
    get_secret_store,
    require_permission,
)
from app.core.secrets import SecretStore, mask_secret
from app.domain.models import AuthenticatedUser, Permission, TenantContext, utc_now
from app.domain.providers import (
    DiscoverySyncResponse,
    ProviderConnectionCreateRequest,
    ProviderConnectionRecord,
    ProviderConnectionUpdateRequest,
    ProviderExecutionError,
    ProviderHealthCheckResult,
    ProviderHealthStatus,
    ProviderPresetDescriptor,
    ProviderSecretRotateRequest,
)
from app.providers.presets import get_provider_preset, list_provider_presets
from app.providers.registry import ProviderAdapterFactory
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/providers", tags=["Providers"])


def _resolve_base_url(req: ProviderConnectionCreateRequest) -> str:
    preset = get_provider_preset(req.serving_provider)
    if req.base_url and req.base_url.strip():
        return req.base_url.strip().rstrip("/")
    if req.region and req.region in preset.regional_endpoints:
        return preset.regional_endpoints[req.region]
    if preset.default_base_url:
        return preset.default_base_url
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=(
            f"baseUrl is required for serving provider '{req.serving_provider.value}'."
        ),
    )


def _resolve_connection_secret(
    conn: ProviderConnectionRecord, secret_store: SecretStore
) -> Optional[str]:
    if not conn.secret_ref:
        return None
    try:
        return secret_store.resolve_secret(conn.secret_ref)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to resolve provider credential from Secret Store: {exc}",
        ) from exc


@router.get("/presets", response_model=List[ProviderPresetDescriptor])
def get_provider_presets(
    _: AuthenticatedUser = Depends(get_current_user),
) -> List[ProviderPresetDescriptor]:
    """Return official verified serving provider presets and regional endpoint options."""
    return list_provider_presets()


@router.get("", response_model=List[ProviderConnectionRecord])
def list_providers(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ProviderConnectionRecord]:
    return repo.list_provider_connections(ctx.tenant_id, limit=limit)


@router.get("/health", response_model=List[ProviderConnectionRecord])
def list_provider_health(
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ProviderConnectionRecord]:
    """Return health telemetry and status across all tenant provider connections."""
    return repo.list_provider_connections(ctx.tenant_id, limit=100)


@router.post("", response_model=ProviderConnectionRecord, status_code=status.HTTP_201_CREATED)
def create_provider_connection(
    req: ProviderConnectionCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> ProviderConnectionRecord:
    """Create a tenant-scoped provider connection; store secret exclusively in Secret Store."""
    preset = get_provider_preset(req.serving_provider)
    base_url = _resolve_base_url(req)
    connection_id = f"prov_{uuid.uuid4().hex[:14]}"

    secret_ref: Optional[str] = None
    masked = "none"

    if req.api_key and req.api_key.strip():
        secret_ref = secret_store.store_secret(
            ctx.tenant_id, connection_id, req.api_key.strip()
        )
        masked = mask_secret(req.api_key.strip())
    elif req.env_secret_name and req.env_secret_name.strip():
        secret_ref = f"env://{req.env_secret_name.strip()}"
        masked = f"env:{req.env_secret_name.strip()}"
    elif preset.requires_api_key and req.auth_type != "none":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"An API key is required to connect '{preset.display_name}'.",
        )

    now = utc_now()
    record = ProviderConnectionRecord(
        connectionId=connection_id,
        tenantId=ctx.tenant_id,
        name=req.name.strip(),
        servingProvider=req.serving_provider,
        protocol=preset.protocol,
        baseUrl=base_url,
        region=req.region,
        authType=req.auth_type,
        customAuthHeader=req.custom_auth_header,
        secretRef=secret_ref,
        maskedKey=masked,
        enabled=req.enabled,
        priority=req.priority,
        notes=req.notes.strip(),
        healthStatus=ProviderHealthStatus.UNVERIFIED,
        createdBy=ctx.user.uid,
        createdAt=now,
        updatedAt=now,
    )
    return repo.create_provider_connection(ctx.tenant_id, ctx.user.uid, record)


@router.patch("/{connection_id}", response_model=ProviderConnectionRecord)
def update_provider_connection(
    connection_id: str,
    req: ProviderConnectionUpdateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ProviderConnectionRecord:
    patch = req.model_dump(exclude_none=True)
    updated = repo.update_provider_connection(ctx.tenant_id, ctx.user.uid, connection_id, patch)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found.")
    return updated


@router.post("/{connection_id}/rotate-secret", response_model=ProviderConnectionRecord)
def rotate_provider_secret(
    connection_id: str,
    req: ProviderSecretRotateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> ProviderConnectionRecord:
    conn = repo.get_provider_connection(ctx.tenant_id, connection_id)
    if conn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found.")

    if conn.secret_ref and not conn.secret_ref.startswith("env://"):
        new_ref = secret_store.rotate_secret(conn.secret_ref, req.api_key.strip())
    else:
        new_ref = secret_store.store_secret(ctx.tenant_id, connection_id, req.api_key.strip())

    updated = repo.update_provider_connection(
        ctx.tenant_id,
        ctx.user.uid,
        connection_id,
        {
            "secret_ref": new_ref,
            "masked_key": mask_secret(req.api_key.strip()),
            "health_status": ProviderHealthStatus.UNVERIFIED,
        },
    )
    assert updated is not None
    return updated


@router.delete("/{connection_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_provider_connection(
    connection_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> Response:
    deleted = repo.delete_provider_connection(ctx.tenant_id, ctx.user.uid, connection_id)
    if deleted is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found.")
    if deleted.secret_ref:
        secret_store.delete_secret(deleted.secret_ref)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{connection_id}/test", response_model=ProviderHealthCheckResult)
async def test_provider_connection(
    connection_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
) -> ProviderHealthCheckResult:
    """Validate provider connectivity and credentials live against the configured endpoint."""
    conn = repo.get_provider_connection(ctx.tenant_id, connection_id)
    if conn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found.")

    secret = _resolve_connection_secret(conn, secret_store)
    adapter = adapter_factory.get_adapter(conn)
    result = await adapter.health_check(conn, secret)
    repo.record_provider_health(ctx.tenant_id, connection_id, result)
    return result


@router.post("/{connection_id}/discover", response_model=DiscoverySyncResponse)
async def discover_provider_models(
    connection_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
) -> DiscoverySyncResponse:
    """Discover available models from the serving endpoint and upsert them into Firestore."""
    conn = repo.get_provider_connection(ctx.tenant_id, connection_id)
    if conn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found.")

    secret = _resolve_connection_secret(conn, secret_store)
    adapter = adapter_factory.get_adapter(conn)
    try:
        discovered = await adapter.discover_models(conn, secret)
    except ProviderExecutionError as exc:
        raise HTTPException(
            status_code=exc.status_code or status.HTTP_502_BAD_GATEWAY,
            detail=exc.message,
        ) from exc

    stored = repo.upsert_discovered_models(ctx.tenant_id, ctx.user.uid, conn, discovered)
    return DiscoverySyncResponse(
        connectionId=connection_id,
        servingProvider=conn.serving_provider,
        discoveredCount=len(stored),
        models=stored,
    )

