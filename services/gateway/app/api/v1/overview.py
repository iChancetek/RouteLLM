"""Tenant-scoped real Firestore overview metrics and immutable audit log endpoints."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, Query

from app.auth.dependencies import get_repository, require_permission
from app.domain.models import (
    AuditLogRecord,
    OverviewMetricsResponse,
    Permission,
    TenantContext,
)
from app.repositories.base import RouteLLMRepository

router = APIRouter(tags=["Overview & Governance"])


@router.get("/overview", response_model=OverviewMetricsResponse)
def get_overview_metrics(
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> OverviewMetricsResponse:
    return repo.get_overview_metrics(ctx.tenant_id, ctx.role)


@router.get("/audit-logs", response_model=List[AuditLogRecord])
def list_audit_logs(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.AUDIT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[AuditLogRecord]:
    return repo.list_audit_logs(ctx.tenant_id, limit=limit)

