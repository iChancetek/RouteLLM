"""Strict Pydantic v2 multi-tenant domain schemas and API contracts."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class TenantType(str, Enum):
    PERSONAL = "personal"
    ORGANIZATION = "organization"


class TenantRole(str, Enum):
    OWNER = "owner"
    ADMIN = "admin"
    DEVELOPER = "developer"
    ANALYST = "analyst"
    BILLING_MANAGER = "billing_manager"
    VIEWER = "viewer"


class MemberStatus(str, Enum):
    ACTIVE = "active"
    INVITED = "invited"
    SUSPENDED = "suspended"


class Permission(str, Enum):
    TENANT_READ = "tenant:read"
    TENANT_MANAGE = "tenant:manage"
    MEMBERS_READ = "members:read"
    MEMBERS_MANAGE = "members:manage"
    PROJECTS_READ = "projects:read"
    PROJECTS_WRITE = "projects:write"
    PROJECTS_DELETE = "projects:delete"
    APPLICATIONS_READ = "applications:read"
    APPLICATIONS_WRITE = "applications:write"
    APPLICATIONS_DELETE = "applications:delete"
    API_KEYS_READ = "api_keys:read"
    API_KEYS_WRITE = "api_keys:write"
    PROVIDERS_READ = "providers:read"
    PROVIDERS_WRITE = "providers:write"
    POLICIES_READ = "policies:read"
    POLICIES_WRITE = "policies:write"
    USAGE_READ = "usage:read"
    BILLING_READ = "billing:read"
    BILLING_WRITE = "billing:write"
    EVALUATIONS_READ = "evaluations:read"
    EVALUATIONS_WRITE = "evaluations:write"
    FILES_READ = "files:read"
    FILES_WRITE = "files:write"
    FILES_DELETE = "files:delete"
    INTEGRATIONS_READ = "integrations:read"
    INTEGRATIONS_WRITE = "integrations:write"
    AUDIT_READ = "audit:read"
    GATEWAY_INVOKE = "gateway:invoke"


class AuthenticatedUser(BaseModel):
    uid: str
    email: Optional[str] = None
    display_name: Optional[str] = None
    email_verified: bool = False
    is_platform_admin: bool = False


class TenantContext(BaseModel):
    tenant_id: str
    tenant_type: TenantType
    user: AuthenticatedUser
    role: TenantRole
    permissions: List[Permission]


class TenantRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    tenant_id: str = Field(alias="tenantId")
    type: TenantType
    name: str
    slug: str
    owner_uid: str = Field(alias="ownerUid")
    plan: str = "starter"
    status: Literal["active", "suspended"] = "active"
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class TenantMemberRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    uid: str
    tenant_id: str = Field(alias="tenantId")
    email: Optional[str] = None
    display_name: Optional[str] = Field(default=None, alias="displayName")
    role: TenantRole
    custom_permissions: List[Permission] = Field(default_factory=list, alias="customPermissions")
    status: MemberStatus = MemberStatus.ACTIVE
    joined_at: datetime = Field(default_factory=utc_now, alias="joinedAt")
    invited_by: Optional[str] = Field(default=None, alias="invitedBy")


class UserMembershipSummary(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    tenant_id: str = Field(alias="tenantId")
    tenant_name: str = Field(alias="tenantName")
    tenant_type: TenantType = Field(alias="tenantType")
    role: TenantRole
    status: MemberStatus


class BootstrapResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    uid: str
    personal_tenant: TenantRecord = Field(alias="personalTenant")
    memberships: List[UserMembershipSummary]
    created_personal_tenant: bool = Field(alias="createdPersonalTenant")


class OrganizationCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)


class MemberAddRequest(BaseModel):
    uid: str = Field(min_length=2, max_length=128)
    email: Optional[str] = None
    display_name: Optional[str] = Field(default=None, max_length=120)
    role: TenantRole = TenantRole.DEVELOPER
    custom_permissions: List[Permission] = Field(default_factory=list)


class MemberRoleUpdateRequest(BaseModel):
    role: TenantRole
    status: Optional[MemberStatus] = None
    custom_permissions: Optional[List[Permission]] = None


class ProjectCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str = Field(default="", max_length=500)
    environment: Literal["development", "staging", "production"] = "production"


class ProjectRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    project_id: str = Field(alias="projectId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    description: str = ""
    environment: Literal["development", "staging", "production"] = "production"
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class ApplicationCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    slug: Optional[str] = Field(default=None, max_length=64)
    project_id: Optional[str] = Field(default=None, alias="projectId")
    description: str = Field(default="", max_length=500)
    default_routing_profile: str = Field(default="balanced", alias="defaultRoutingProfile")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    monthly_budget_usd: Optional[float] = Field(default=None, ge=0, alias="monthlyBudgetUsd")


class ApplicationUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    description: Optional[str] = Field(default=None, max_length=500)
    default_routing_profile: Optional[str] = Field(default=None, alias="defaultRoutingProfile")
    allowed_models: Optional[List[str]] = Field(default=None, alias="allowedModels")
    monthly_budget_usd: Optional[float] = Field(default=None, ge=0, alias="monthlyBudgetUsd")
    status: Optional[Literal["active", "paused"]] = None


class ApplicationRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    application_id: str = Field(alias="applicationId")
    tenant_id: str = Field(alias="tenantId")
    project_id: Optional[str] = Field(default=None, alias="projectId")
    name: str
    slug: str
    description: str = ""
    default_routing_profile: str = Field(default="balanced", alias="defaultRoutingProfile")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    monthly_budget_usd: Optional[float] = Field(default=None, alias="monthlyBudgetUsd")
    status: Literal["active", "paused"] = "active"
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class ApiKeyCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    label: str = Field(min_length=2, max_length=100)
    scopes: List[str] = Field(default_factory=lambda: ["gateway:invoke"])
    project_ids: List[str] = Field(default_factory=list, alias="projectIds")
    application_ids: List[str] = Field(default_factory=list, alias="applicationIds")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    allowed_providers: List[str] = Field(default_factory=list, alias="allowedProviders")
    rate_limit_rpm: Optional[int] = Field(default=None, ge=1, alias="rateLimitRpm")
    budget_limit_usd: Optional[float] = Field(default=None, ge=0, alias="budgetLimitUsd")
    expires_in_days: Optional[Literal[1, 30, 90]] = Field(default=None, alias="expiresInDays")


class ApiKeyRotateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    expires_in_days: Optional[Literal[1, 30, 90]] = Field(default=None, alias="expiresInDays")
    invalidate_previous_immediately: bool = Field(
        default=True, alias="invalidatePreviousImmediately"
    )
    grace_period_minutes: Optional[int] = Field(
        default=None, ge=1, le=10080, alias="gracePeriodMinutes"
    )


class ApiKeyRecord(BaseModel):
    """Metadata stored in Firestore — NEVER includes raw secret value."""

    model_config = ConfigDict(populate_by_name=True)

    key_id: str = Field(alias="keyId")
    tenant_id: str = Field(alias="tenantId")
    label: str
    key_prefix: str = Field(alias="keyPrefix")
    scopes: List[str] = Field(default_factory=list)
    project_ids: List[str] = Field(default_factory=list, alias="projectIds")
    application_ids: List[str] = Field(default_factory=list, alias="applicationIds")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    allowed_providers: List[str] = Field(default_factory=list, alias="allowedProviders")
    rate_limit_rpm: Optional[int] = Field(default=None, alias="rateLimitRpm")
    budget_limit_usd: Optional[float] = Field(default=None, ge=0, alias="budgetLimitUsd")
    status: Literal["active", "revoked", "expired"] = "active"
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    expires_at: Optional[datetime] = Field(default=None, alias="expiresAt")
    last_used_at: Optional[datetime] = Field(default=None, alias="lastUsedAt")
    revoked_at: Optional[datetime] = Field(default=None, alias="revokedAt")
    request_count: int = Field(default=0, alias="requestCount")
    rotated_from_key_id: Optional[str] = Field(default=None, alias="rotatedFromKeyId")
    rotated_to_key_id: Optional[str] = Field(default=None, alias="rotatedToKeyId")
    rotation_history: List[Dict[str, Any]] = Field(default_factory=list, alias="rotationHistory")


class ApiKeyCreateResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    metadata: ApiKeyRecord
    secret_key: str = Field(alias="secretKey")


class ApiKeyContext(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    key_id: str = Field(alias="keyId")
    tenant_id: str = Field(alias="tenantId")
    scopes: List[str]
    project_ids: List[str] = Field(default_factory=list, alias="projectIds")
    application_ids: List[str] = Field(default_factory=list, alias="applicationIds")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    allowed_providers: List[str] = Field(default_factory=list, alias="allowedProviders")
    rate_limit_rpm: Optional[int] = Field(default=None, alias="rateLimitRpm")
    budget_limit_usd: Optional[float] = Field(default=None, alias="budgetLimitUsd")


ALLOWED_STORAGE_CATEGORIES = (
    "uploads",
    "datasets",
    "evaluations",
    "reports",
    "exports",
    "documents",
    "artifacts",
)


class FileRegistrationRequest(BaseModel):
    category: Literal[
        "uploads",
        "datasets",
        "evaluations",
        "reports",
        "exports",
        "documents",
        "artifacts",
    ]
    file_name: str = Field(min_length=1, max_length=200, alias="fileName")
    content_type: str = Field(min_length=3, max_length=120, alias="contentType")
    size_bytes: int = Field(gt=0, le=50 * 1024 * 1024, alias="sizeBytes")
    sha256: Optional[str] = None

    @field_validator("file_name")
    @classmethod
    def validate_safe_filename(cls, v: str) -> str:
        if "/" in v or "\\" in v or ".." in v:
            raise ValueError("fileName must not contain path separators or traversal sequences.")
        return v


class FileMetadataRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    file_id: str = Field(alias="fileId")
    tenant_id: str = Field(alias="tenantId")
    category: str
    file_name: str = Field(alias="fileName")
    storage_path: str = Field(alias="storagePath")
    content_type: str = Field(alias="contentType")
    size_bytes: int = Field(alias="sizeBytes")
    sha256: Optional[str] = None
    owner_uid: str = Field(alias="ownerUid")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class AuditLogRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    event_id: str = Field(alias="eventId")
    tenant_id: str = Field(alias="tenantId")
    actor_uid: str = Field(alias="actorUid")
    action: str
    resource_type: str = Field(alias="resourceType")
    resource_id: str = Field(alias="resourceId")
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class OverviewMetricsResponse(BaseModel):
    """Strictly Firestore-backed real metrics for the authenticated tenant (zero fabrication)."""

    model_config = ConfigDict(populate_by_name=True)

    tenant_id: str = Field(alias="tenantId")
    tenant_name: str = Field(alias="tenantName")
    tenant_type: TenantType = Field(alias="tenantType")
    role: TenantRole
    total_requests: int = Field(alias="totalRequests")
    active_providers: int = Field(alias="activeProviders")
    available_models: int = Field(alias="availableModels")
    total_tokens: int = Field(alias="totalTokens")
    estimated_cost_usd: float = Field(alias="estimatedCostUsd")
    actual_cost_usd: Optional[float] = Field(default=None, alias="actualCostUsd")
    average_latency_ms: Optional[float] = Field(default=None, alias="averageLatencyMs")
    success_rate: Optional[float] = Field(default=None, alias="successRate")
    cache_hit_rate: Optional[float] = Field(default=None, alias="cacheHitRate")
    projects_count: int = Field(alias="projectsCount")
    applications_count: int = Field(alias="applicationsCount")
    active_api_keys_count: int = Field(alias="activeApiKeysCount")
    members_count: int = Field(alias="membersCount")
    files_count: int = Field(alias="filesCount")
    data_source: Literal["firestore"] = Field(default="firestore", alias="dataSource")


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: str
    version: str
    environment: str
    database: Literal["firestore"] = "firestore"
    storage: Literal["firebase_storage"] = "firebase_storage"
    firebase_project_id: Optional[str] = None

