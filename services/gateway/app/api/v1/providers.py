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
    application_id: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ProviderConnectionRecord]:
    return repo.list_provider_connections(
        ctx.tenant_id, limit=limit, application_id=application_id
    )


@router.get("/health", response_model=List[ProviderConnectionRecord])
def list_provider_health(
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ProviderConnectionRecord]:
    """Return health telemetry and status across all tenant provider connections."""
    return repo.list_provider_connections(ctx.tenant_id, limit=100)


_PLACEHOLDER_KEY_MARKERS = (
    "your_api_key",
    "your-api-key",
    "your_key",
    "replace_me",
    "placeholder",
    "sk-xxxx",
    "sk-...",
    "rllm_live_",
)


def _validate_api_key_format(raw_key: str) -> str:
    """Reject empty, env-assignment, or placeholder keys before saving to Secret Store."""
    cleaned = raw_key.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="API key cannot be empty.",
        )
    if "=" in cleaned[:40] and cleaned.split("=", 1)[0].strip().replace("_", "").isupper():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Paste only the API key value, not the full KEY=value assignment.",
        )
    lower = cleaned.lower()
    if any(marker in lower for marker in _PLACEHOLDER_KEY_MARKERS) or "..." in cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Placeholder or truncated API key detected. Paste a valid provider API key.",
        )
    return cleaned


@router.post("/verify", response_model=ProviderHealthCheckResult)
async def verify_provider_credentials(
    req: ProviderConnectionCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
) -> ProviderHealthCheckResult:
    """Pre-flight verification ping for provider credentials without saving to Firestore."""
    preset = get_provider_preset(req.serving_provider)
    base_url = _resolve_base_url(req)
    raw_key: Optional[str] = None
    if req.api_key and req.api_key.strip():
        raw_key = _validate_api_key_format(req.api_key)
    elif preset.requires_api_key and req.auth_type != "none":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"An API key is required to verify '{preset.display_name}'.",
        )

    probe_conn = ProviderConnectionRecord(
        connectionId="preflight_probe",
        tenantId=ctx.tenant_id,
        name=req.name.strip() or preset.display_name,
        servingProvider=req.serving_provider,
        protocol=preset.protocol,
        baseUrl=base_url,
        region=req.region,
        authType=req.auth_type,
        customAuthHeader=req.custom_auth_header,
        secretRef=None,
        maskedKey=mask_secret(raw_key) if raw_key else "none",
        enabled=True,
        priority=req.priority,
        notes="",
        healthStatus=ProviderHealthStatus.UNVERIFIED,
        createdBy=ctx.user.uid,
    )
    adapter = adapter_factory.get_adapter(probe_conn)
    return await adapter.health_check(probe_conn, raw_key)


@router.post("", response_model=ProviderConnectionRecord, status_code=status.HTTP_201_CREATED)
async def create_provider_connection(
    req: ProviderConnectionCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
) -> ProviderConnectionRecord:
    """Create a tenant-scoped provider connection; store secret exclusively in Secret Store.

    When `verifyOnCreate` is enabled, runs a live pre-flight ping against the upstream provider
    and blocks invalid/401 keys BEFORE saving to Secret Store or entering the load balancer pool.
    """
    preset = get_provider_preset(req.serving_provider)
    base_url = _resolve_base_url(req)
    connection_id = f"prov_{uuid.uuid4().hex[:14]}"

    resolved_app_id: Optional[str] = None
    resolved_app_name: Optional[str] = None
    if req.application_id and req.application_id.strip():
        app_rec = repo.get_application(ctx.tenant_id, req.application_id.strip())
        if app_rec is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Target applicationId not found in this tenant.",
            )
        resolved_app_id = app_rec.application_id
        resolved_app_name = app_rec.name

    cleaned_api_key: Optional[str] = None
    if req.api_key and req.api_key.strip():
        cleaned_api_key = _validate_api_key_format(req.api_key)
    elif not (req.env_secret_name and req.env_secret_name.strip()):
        if preset.requires_api_key and req.auth_type != "none":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"An API key is required to connect '{preset.display_name}'.",
            )

    now = utc_now()
    initial_health = ProviderHealthStatus.UNVERIFIED
    initial_latency_ms: Optional[float] = None
    initial_checked_at = None
    preflight_discovered = None

    if req.verify_on_create:
        probe_conn = ProviderConnectionRecord(
            connectionId=connection_id,
            tenantId=ctx.tenant_id,
            name=req.name.strip(),
            servingProvider=req.serving_provider,
            protocol=preset.protocol,
            baseUrl=base_url,
            region=req.region,
            authType=req.auth_type,
            customAuthHeader=req.custom_auth_header,
            secretRef=None,
            maskedKey=mask_secret(cleaned_api_key) if cleaned_api_key else "none",
            enabled=req.enabled,
            priority=req.priority,
            notes=req.notes.strip(),
            healthStatus=ProviderHealthStatus.UNVERIFIED,
            createdBy=ctx.user.uid,
            createdAt=now,
            updatedAt=now,
        )
        adapter = adapter_factory.get_adapter(probe_conn)
        check = await adapter.health_check(probe_conn, cleaned_api_key)
        if check.status == ProviderHealthStatus.UNHEALTHY:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Pre-flight key verification failed for {preset.display_name}: "
                    f"{check.error_message or 'Upstream rejected the credentials (check API key & endpoint URL).'}"
                ),
            )
        initial_health = check.status
        initial_latency_ms = check.latency_ms
        initial_checked_at = check.checked_at
        try:
            preflight_discovered = await adapter.discover_models(probe_conn, cleaned_api_key)
        except Exception:
            preflight_discovered = None

    secret_ref: Optional[str] = None
    masked = "none"

    if cleaned_api_key:
        secret_ref = secret_store.store_secret(ctx.tenant_id, connection_id, cleaned_api_key)
        masked = mask_secret(cleaned_api_key)
    elif req.env_secret_name and req.env_secret_name.strip():
        secret_ref = f"env://{req.env_secret_name.strip()}"
        masked = f"env:{req.env_secret_name.strip()}"

    record = ProviderConnectionRecord(
        connectionId=connection_id,
        tenantId=ctx.tenant_id,
        applicationId=resolved_app_id,
        applicationName=resolved_app_name,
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
        healthStatus=initial_health,
        lastHealthCheckAt=initial_checked_at,
        lastLatencyMs=initial_latency_ms,
        createdBy=ctx.user.uid,
        createdAt=now,
        updatedAt=now,
    )
    created = repo.create_provider_connection(ctx.tenant_id, ctx.user.uid, record)
    if preflight_discovered:
        entries = repo.upsert_discovered_models(
            ctx.tenant_id, ctx.user.uid, created, preflight_discovered
        )
        created = created.model_copy(update={"discovered_models_count": len(entries)})
    return created


@router.patch("/{connection_id}", response_model=ProviderConnectionRecord)
def update_provider_connection(
    connection_id: str,
    req: ProviderConnectionUpdateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ProviderConnectionRecord:
    patch = req.model_dump(exclude_none=True)
    if "application_id" in patch:
        raw_app_id = str(patch["application_id"]).strip()
        if not raw_app_id:
            patch["application_id"] = None
            patch["application_name"] = None
        else:
            app_rec = repo.get_application(ctx.tenant_id, raw_app_id)
            if app_rec is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Target applicationId not found in this tenant.",
                )
            patch["application_id"] = app_rec.application_id
            patch["application_name"] = app_rec.name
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

    cleaned_key = _validate_api_key_format(req.api_key)
    if conn.secret_ref and not conn.secret_ref.startswith("env://"):
        new_ref = secret_store.rotate_secret(conn.secret_ref, cleaned_key)
    else:
        new_ref = secret_store.store_secret(ctx.tenant_id, connection_id, cleaned_key)

    updated = repo.update_provider_connection(
        ctx.tenant_id,
        ctx.user.uid,
        connection_id,
        {
            "secret_ref": new_ref,
            "masked_key": mask_secret(cleaned_key),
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

