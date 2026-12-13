"""Tenant-isolated project management endpoints."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import get_repository, require_permission
from app.domain.models import Permission, ProjectCreateRequest, ProjectRecord, TenantContext
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/projects", tags=["Projects"])


@router.get("", response_model=List[ProjectRecord])
def list_projects(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ProjectRecord]:
    return repo.list_projects(ctx.tenant_id, limit=limit)


@router.post("", response_model=ProjectRecord, status_code=status.HTTP_201_CREATED)
def create_project(
    req: ProjectCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ProjectRecord:
    return repo.create_project(ctx.tenant_id, ctx.user.uid, req)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.PROJECTS_DELETE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    deleted = repo.delete_project(ctx.tenant_id, ctx.user.uid, project_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)

