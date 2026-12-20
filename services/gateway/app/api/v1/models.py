"""Tenant-isolated serving-endpoint-aware Model Registry endpoints."""

from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import (
    get_readable_principal,
    get_repository,
    require_permission,
)
from app.domain.gateway import GatewayPrincipal
from app.domain.models import Permission, TenantContext
from app.domain.providers import (
    ManualModelRegisterRequest,
    ModelEntryUpdateRequest,
    ModelFamily,
    ModelRegistryEntry,
    ServingProvider,
)
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/models", tags=["Model Registry"])


@router.get("", response_model=List[ModelRegistryEntry])
def list_tenant_models(
    serving_provider: Optional[ServingProvider] = Query(default=None),
    model_family: Optional[ModelFamily] = Query(default=None),
    modality: Optional[str] = Query(default=None),
    connection_id: Optional[str] = Query(default=None),
    application_id: Optional[str] = Query(default=None),
    enabled_only: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=250),
    principal: GatewayPrincipal = Depends(get_readable_principal),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ModelRegistryEntry]:
    """List distinct route candidates for the authenticated tenant (Firebase Auth or API key)."""
    effective_app_id = application_id
    if not effective_app_id and len(principal.application_ids) == 1:
        effective_app_id = principal.application_ids[0]
    if principal.application_ids and effective_app_id and effective_app_id not in principal.application_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="API key is not authorized for the requested application.",
        )

    items = repo.list_models(
        principal.tenant_id,
        serving_provider=serving_provider,
        model_family=model_family,
        modality=modality,
        connection_id=connection_id,
        application_id=effective_app_id,
        enabled_only=enabled_only,
        limit=limit,
    )
    if principal.allowed_providers:
        items = [m for m in items if m.serving_provider.value in principal.allowed_providers]
    if principal.allowed_models:
        items = [
            m
            for m in items
            if m.model_id in principal.allowed_models
            or f"{m.serving_provider.value}/{m.model_id}" in principal.allowed_models
        ]
    return items


@router.post("/manual", response_model=ModelRegistryEntry, status_code=status.HTTP_201_CREATED)
def register_manual_model(
    req: ManualModelRegisterRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ModelRegistryEntry:
    """Manually register or enrich a model on an authorized tenant provider connection."""
    conn = repo.get_provider_connection(ctx.tenant_id, req.connection_id)
    if conn is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target provider connection not found in this tenant.",
        )
    return repo.register_manual_model(ctx.tenant_id, ctx.user.uid, conn, req)


@router.patch("/{entry_id}", response_model=ModelRegistryEntry)
def update_model_entry(
    entry_id: str,
    req: ModelEntryUpdateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ModelRegistryEntry:
    updated = repo.update_model_entry(ctx.tenant_id, ctx.user.uid, entry_id, req)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model entry not found.")
    return updated


@router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_model_entry(
    entry_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.PROVIDERS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    deleted = repo.delete_model_entry(ctx.tenant_id, ctx.user.uid, entry_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model entry not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)

