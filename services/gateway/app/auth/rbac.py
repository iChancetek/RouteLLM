"""Enterprise Role-Based Access Control (RBAC) permission matrix."""

from __future__ import annotations

from typing import Iterable, List, Set

from app.domain.models import Permission, TenantRole

ALL_PERMISSIONS: Set[Permission] = set(Permission)

ROLE_PERMISSIONS: dict[TenantRole, Set[Permission]] = {
    TenantRole.OWNER: set(ALL_PERMISSIONS),
    TenantRole.ADMIN: set(ALL_PERMISSIONS),
    TenantRole.DEVELOPER: {
        Permission.TENANT_READ,
        Permission.MEMBERS_READ,
        Permission.PROJECTS_READ,
        Permission.PROJECTS_WRITE,
        Permission.APPLICATIONS_READ,
        Permission.APPLICATIONS_WRITE,
        Permission.API_KEYS_READ,
        Permission.API_KEYS_WRITE,
        Permission.PROVIDERS_READ,
        Permission.POLICIES_READ,
        Permission.USAGE_READ,
        Permission.EVALUATIONS_READ,
        Permission.EVALUATIONS_WRITE,
        Permission.FILES_READ,
        Permission.FILES_WRITE,
        Permission.GATEWAY_INVOKE,
    },
    TenantRole.ANALYST: {
        Permission.TENANT_READ,
        Permission.MEMBERS_READ,
        Permission.PROJECTS_READ,
        Permission.APPLICATIONS_READ,
        Permission.POLICIES_READ,
        Permission.USAGE_READ,
        Permission.EVALUATIONS_READ,
        Permission.EVALUATIONS_WRITE,
        Permission.FILES_READ,
        Permission.FILES_WRITE,
        Permission.GATEWAY_INVOKE,
    },
    TenantRole.BILLING_MANAGER: {
        Permission.TENANT_READ,
        Permission.MEMBERS_READ,
        Permission.PROJECTS_READ,
        Permission.APPLICATIONS_READ,
        Permission.USAGE_READ,
        Permission.BILLING_READ,
        Permission.BILLING_WRITE,
    },
    TenantRole.VIEWER: {
        Permission.TENANT_READ,
        Permission.MEMBERS_READ,
        Permission.PROJECTS_READ,
        Permission.APPLICATIONS_READ,
        Permission.POLICIES_READ,
        Permission.USAGE_READ,
        Permission.FILES_READ,
    },
}


def resolve_permissions(
    role: TenantRole, custom_permissions: Iterable[Permission] = ()
) -> List[Permission]:
    """Compute effective tenant permissions for a verified role + optional custom grants."""
    effective = set(ROLE_PERMISSIONS.get(role, set()))
    effective.update(custom_permissions)
    return sorted(effective, key=lambda p: p.value)


def has_permission(permissions: Iterable[Permission], required: Permission) -> bool:
    return required in set(permissions)

