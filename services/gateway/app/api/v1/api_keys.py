"""Tenant-isolated API key lifecycle and hash-based gateway verification endpoints."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.auth.api_keys import generate_api_key, hash_api_key
from app.auth.dependencies import (
    authenticate_gateway_api_key,
    get_repository,
    require_permission,
)
from app.core.config import Settings, get_settings
from app.domain.models import (
    ApiKeyContext,
    ApiKeyCreateRequest,
    ApiKeyCreateResponse,
    ApiKeyRecord,
    Permission,
    TenantContext,
)
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/api-keys", tags=["API Keys"])


@router.get("", response_model=List[ApiKeyRecord])
def list_api_keys(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.API_KEYS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ApiKeyRecord]:
    return repo.list_api_keys(ctx.tenant_id, limit=limit)


@router.post("", response_model=ApiKeyCreateResponse, status_code=status.HTTP_201_CREATED)
def create_api_key(
    req: ApiKeyCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.API_KEYS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    settings: Settings = Depends(get_settings),
) -> ApiKeyCreateResponse:
    """Create a cryptographically secure API key; return secret ONCE and persist only its hash."""
    raw_key, key_prefix = generate_api_key()
    key_hash = hash_api_key(raw_key, settings.api_key_pepper)
    record = repo.create_api_key(
        tenant_id=ctx.tenant_id,
        actor_uid=ctx.user.uid,
        req=req,
        key_prefix=key_prefix,
        key_hash=key_hash,
    )
    return ApiKeyCreateResponse(metadata=record, secretKey=raw_key)


@router.post("/{key_id}/revoke", response_model=ApiKeyRecord)
def revoke_api_key(
    key_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.API_KEYS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ApiKeyRecord:
    revoked = repo.revoke_api_key(ctx.tenant_id, ctx.user.uid, key_id)
    if revoked is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="API key not found.")
    return revoked


@router.get("/introspect", response_model=ApiKeyContext)
def introspect_gateway_api_key(
    key_ctx: ApiKeyContext = Depends(authenticate_gateway_api_key),
) -> ApiKeyContext:
    """Verify an API key and return its authoritative tenant binding and scopes."""
    return key_ctx

