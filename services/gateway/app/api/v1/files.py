"""Tenant-isolated Firebase Storage file metadata authorization endpoints."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import get_repository, require_permission
from app.domain.models import (
    FileMetadataRecord,
    FileRegistrationRequest,
    Permission,
    TenantContext,
)
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/files", tags=["Storage Files"])


@router.get("", response_model=List[FileMetadataRecord])
def list_files(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.FILES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[FileMetadataRecord]:
    return repo.list_files(ctx.tenant_id, limit=limit)


@router.post("/register", response_model=FileMetadataRecord, status_code=status.HTTP_201_CREATED)
def register_file(
    req: FileRegistrationRequest,
    ctx: TenantContext = Depends(require_permission(Permission.FILES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> FileMetadataRecord:
    """Allocate a strictly tenant-scoped Firebase Storage path and persist metadata in Firestore."""
    return repo.register_file(ctx.tenant_id, ctx.user.uid, req)


@router.get("/{file_id}", response_model=FileMetadataRecord)
def get_file(
    file_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.FILES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> FileMetadataRecord:
    rec = repo.get_file(ctx.tenant_id, file_id)
    if rec is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")
    return rec


@router.delete("/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(
    file_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.FILES_DELETE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    deleted = repo.delete_file(ctx.tenant_id, ctx.user.uid, file_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)

