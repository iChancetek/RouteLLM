"""Multi-tenant account bootstrap, organization creation, and membership management."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.auth.dependencies import (
    get_current_user,
    get_repository,
    get_tenant_context,
    require_permission,
)
from app.domain.models import (
    AuthenticatedUser,
    BootstrapResponse,
    MemberAddRequest,
    MemberRoleUpdateRequest,
    OrganizationCreateRequest,
    Permission,
    TenantContext,
    TenantMemberRecord,
    TenantRecord,
    UserMembershipSummary,
)
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/tenants", tags=["Tenants & Organizations"])


@router.post("/bootstrap", response_model=BootstrapResponse)
def bootstrap_user_account(
    user: AuthenticatedUser = Depends(get_current_user),
    repo: RouteLLMRepository = Depends(get_repository),
) -> BootstrapResponse:
    """Idempotently provision the authenticated user's private personal tenant."""
    return repo.bootstrap_user(user)


@router.get("", response_model=List[UserMembershipSummary])
def list_my_tenants(
    user: AuthenticatedUser = Depends(get_current_user),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[UserMembershipSummary]:
    """List only tenants where the authenticated user holds membership."""
    return repo.list_user_memberships(user.uid)


@router.post(
    "/organizations",
    response_model=TenantRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_organization(
    req: OrganizationCreateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    repo: RouteLLMRepository = Depends(get_repository),
) -> TenantRecord:
    """Create a new isolated organization tenant with caller as Owner."""
    return repo.create_organization(user, req.name)


@router.get("/current", response_model=TenantContext)
def get_current_tenant_context(
    ctx: TenantContext = Depends(get_tenant_context),
) -> TenantContext:
    """Return the server-verified tenant context and effective RBAC permissions."""
    return ctx


@router.get("/current/members", response_model=List[TenantMemberRecord])
def list_tenant_members(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.MEMBERS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[TenantMemberRecord]:
    return repo.list_members(ctx.tenant_id, limit=limit)


@router.post(
    "/current/members",
    response_model=TenantMemberRecord,
    status_code=status.HTTP_201_CREATED,
)
def add_tenant_member(
    req: MemberAddRequest,
    ctx: TenantContext = Depends(require_permission(Permission.MEMBERS_MANAGE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> TenantMemberRecord:
    try:
        return repo.add_member(ctx.tenant_id, ctx.user.uid, req)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.patch("/current/members/{member_uid}", response_model=TenantMemberRecord)
def update_tenant_member(
    member_uid: str,
    req: MemberRoleUpdateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.MEMBERS_MANAGE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> TenantMemberRecord:
    updated = repo.update_member(ctx.tenant_id, ctx.user.uid, member_uid, req)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")
    return updated

