"""Tenant-isolated dynamic application management endpoints."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import get_repository, require_permission
from app.domain.models import (
    ApplicationCreateRequest,
    ApplicationRecord,
    ApplicationUpdateRequest,
    Permission,
    TenantContext,
)
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/applications", tags=["Applications"])


@router.get("", response_model=List[ApplicationRecord])
def list_applications(
    limit: int = Query(default=200, ge=1, le=500),
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ApplicationRecord]:
    return repo.list_applications(ctx.tenant_id, limit=limit)


@router.post("", response_model=ApplicationRecord, status_code=status.HTTP_201_CREATED)
def create_application(
    req: ApplicationCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ApplicationRecord:
    return repo.create_application(ctx.tenant_id, ctx.user.uid, req)


@router.patch("/{application_id}", response_model=ApplicationRecord)
def update_application(
    application_id: str,
    req: ApplicationUpdateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ApplicationRecord:
    updated = repo.update_application(ctx.tenant_id, ctx.user.uid, application_id, req)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return updated


@router.delete("/{application_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_application(
    application_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_DELETE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    deleted = repo.delete_application(ctx.tenant_id, ctx.user.uid, application_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)

