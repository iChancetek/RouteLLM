"""In-memory Firestore-semantics repository double exclusively for automated test suites."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import re
import uuid
from typing import Any, Dict, List, Optional, Tuple

from app.domain.enterprise import (
    AgentCreateRequest,
    AgentRecord,
    GovernancePolicyRecord,
    GovernancePolicyUpdateRequest,
    McpServerRecord,
    McpToolDescriptor,
    ObservabilityIntegrationRecord,
    PipelineCreateRequest,
    PipelineExecutionRecord,
    PipelineRecord,
)
from app.domain.intelligence import (
    BenchmarkCreateRequest,
    BenchmarkRecord,
    ComparisonSessionRecord,
    ConversationRecord,
    ConversationSaveRequest,
    EvaluationRunRecord,
    HumanReviewRequest,
    ModelPromotionRecord,
    TelemetryEventRecord,
)
from app.domain.models import (
    ApiKeyContext,
    ApiKeyCreateRequest,
    ApiKeyRecord,
    ApiKeyRotateRequest,
    ApplicationCreateRequest,
    ApplicationRecord,
    ApplicationUpdateRequest,
    AuditLogRecord,
    AuthenticatedUser,
    BootstrapResponse,
    FileMetadataRecord,
    FileRegistrationRequest,
    MemberAddRequest,
    MemberRoleUpdateRequest,
    MemberStatus,
    OverviewMetricsResponse,
    ProjectCreateRequest,
    ProjectRecord,
    TenantMemberRecord,
    TenantRecord,
    TenantRole,
    TenantType,
    UserMembershipSummary,
    utc_now,
)
from app.domain.gateway import (
    RequestExecutionRecord,
    UsageMeteringRecord,
)
from app.domain.platform import (
    BillingLedgerCreateRequest,
    BillingLedgerEntry,
    BudgetCreateRequest,
    BudgetRecord,
    CostIntelligenceSummary,
    KnowledgeChunkRecord,
    KnowledgeCollectionCreateRequest,
    KnowledgeCollectionRecord,
    PromptCreateRequest,
    PromptRecord,
    PromptVersionCreateRequest,
    PromptVersionRecord,
    SemanticCacheEntry,
    SemanticCacheStats,
    VectorSearchHit,
)
from app.domain.providers import (
    DiscoveredModel,
    ManualModelRegisterRequest,
    MetadataProvenance,
    ModelArchitectureMetadata,
    ModelEntryUpdateRequest,
    ModelFamily,
    ModelRegistryEntry,
    ProviderConnectionRecord,
    ProviderHealthCheckResult,
    ServingProvider,
)
from app.domain.routing import (
    RoutingPolicyCreateRequest,
    RoutingPolicyRecord,
    RoutingPolicyUpdateRequest,
)
from app.providers.model_metadata import enrich_model_registry_entry
from app.providers.presets import infer_model_family
from app.providers.pricing import estimate_cost_from_token_counts
from app.rag.embeddings import cosine_similarity
from app.rag.processor import extract_prompt_variables
from app.repositories.base import RouteLLMRepository


def _model_entry_id(connection_id: str, model_id: str) -> str:
    safe_model = re.sub(r"[^a-zA-Z0-9._-]", "_", model_id)[:120]
    return f"{connection_id}__{safe_model}"


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug[:48] or "workspace"


class InMemoryRouteLLMRepository(RouteLLMRepository):
    """Deterministic tenant-isolated test repository mirroring Firestore collection hierarchy."""

    def __init__(self) -> None:
        self.tenants: Dict[str, TenantRecord] = {}
        self.members: Dict[str, Dict[str, TenantMemberRecord]] = {}
        self.user_memberships: Dict[str, Dict[str, UserMembershipSummary]] = {}
        self.projects: Dict[str, Dict[str, ProjectRecord]] = {}
        self.applications: Dict[str, Dict[str, ApplicationRecord]] = {}
        self.api_keys: Dict[str, Dict[str, Dict[str, Any]]] = {}
        self.api_key_lookup: Dict[str, Dict[str, Any]] = {}
        self.files: Dict[str, Dict[str, FileMetadataRecord]] = {}
        self.audit_logs: Dict[str, List[AuditLogRecord]] = {}
        self.providers: Dict[str, Dict[str, ProviderConnectionRecord]] = {}
        self.models: Dict[str, Dict[str, ModelRegistryEntry]] = {}
        self.requests: Dict[str, Dict[str, RequestExecutionRecord]] = {}
        self.usage: Dict[str, Dict[str, UsageMeteringRecord]] = {}
        self.routing_policies: Dict[str, Dict[str, RoutingPolicyRecord]] = {}
        self.telemetry: Dict[str, List[TelemetryEventRecord]] = {}
        self.comparisons: Dict[str, Dict[str, ComparisonSessionRecord]] = {}
        self.benchmarks: Dict[str, Dict[str, BenchmarkRecord]] = {}
        self.evaluations: Dict[str, Dict[str, EvaluationRunRecord]] = {}
        self.promotions: Dict[str, Dict[str, ModelPromotionRecord]] = {}
        self.conversations: Dict[str, Dict[str, ConversationRecord]] = {}
        self.billing_ledger: Dict[str, List[BillingLedgerEntry]] = {}
        self.budgets: Dict[str, Dict[str, BudgetRecord]] = {}
        self.budget_reservations: Dict[str, Dict[str, Dict[str, Any]]] = {}
        self.semantic_cache: Dict[str, Dict[str, SemanticCacheEntry]] = {}
        self.cache_counters: Dict[str, Dict[str, int]] = {}
        self.knowledge_collections: Dict[str, Dict[str, KnowledgeCollectionRecord]] = {}
        self.knowledge_chunks: Dict[str, Dict[str, List[KnowledgeChunkRecord]]] = {}
        self.prompts: Dict[str, Dict[str, PromptRecord]] = {}
        self.prompt_versions: Dict[str, Dict[str, Dict[int, PromptVersionRecord]]] = {}
        self.agents: Dict[str, Dict[str, AgentRecord]] = {}
        self.pipelines: Dict[str, Dict[str, PipelineRecord]] = {}
        self.pipeline_executions: Dict[str, Dict[str, PipelineExecutionRecord]] = {}
        self.governance_policies: Dict[str, GovernancePolicyRecord] = {}
        self.integrations: Dict[str, Dict[str, ObservabilityIntegrationRecord]] = {}
        self.mcp_servers: Dict[str, Dict[str, McpServerRecord]] = {}

    def bootstrap_user(self, user: AuthenticatedUser) -> BootstrapResponse:
        personal_id = f"personal_{user.uid}"
        created = personal_id not in self.tenants
        if created:
            now = utc_now()
            label = user.display_name or (user.email.split("@")[0] if user.email else "Personal")
            tenant = TenantRecord(
                tenantId=personal_id,
                type=TenantType.PERSONAL,
                name=f"{label}'s Workspace",
                slug=_slugify(f"personal-{label}"),
                ownerUid=user.uid,
                plan="starter",
                status="active",
                createdAt=now,
                updatedAt=now,
            )
            member = TenantMemberRecord(
                uid=user.uid,
                tenantId=personal_id,
                email=user.email,
                displayName=user.display_name,
                role=TenantRole.OWNER,
                status=MemberStatus.ACTIVE,
                joinedAt=now,
            )
            summary = UserMembershipSummary(
                tenantId=personal_id,
                tenantName=tenant.name,
                tenantType=TenantType.PERSONAL,
                role=TenantRole.OWNER,
                status=MemberStatus.ACTIVE,
            )
            self.tenants[personal_id] = tenant
            self.members.setdefault(personal_id, {})[user.uid] = member
            self.user_memberships.setdefault(user.uid, {})[personal_id] = summary
            self.write_audit_log(
                personal_id, user.uid, "tenant.personal.bootstrapped", "tenant", personal_id
            )
        return BootstrapResponse(
            uid=user.uid,
            personalTenant=self.tenants[personal_id],
            memberships=self.list_user_memberships(user.uid),
            createdPersonalTenant=created,
        )

    def get_tenant(self, tenant_id: str) -> Optional[TenantRecord]:
        return self.tenants.get(tenant_id)

    def list_user_memberships(self, uid: str) -> List[UserMembershipSummary]:
        return list(self.user_memberships.get(uid, {}).values())

    def create_organization(self, owner: AuthenticatedUser, name: str) -> TenantRecord:
        tenant_id = f"org_{uuid.uuid4().hex[:16]}"
        now = utc_now()
        tenant = TenantRecord(
            tenantId=tenant_id,
            type=TenantType.ORGANIZATION,
            name=name.strip(),
            slug=_slugify(name),
            ownerUid=owner.uid,
            plan="enterprise_trial",
            status="active",
            createdAt=now,
            updatedAt=now,
        )
        member = TenantMemberRecord(
            uid=owner.uid,
            tenantId=tenant_id,
            email=owner.email,
            displayName=owner.display_name,
            role=TenantRole.OWNER,
            status=MemberStatus.ACTIVE,
            joinedAt=now,
        )
        summary = UserMembershipSummary(
            tenantId=tenant_id,
            tenantName=tenant.name,
            tenantType=TenantType.ORGANIZATION,
            role=TenantRole.OWNER,
            status=MemberStatus.ACTIVE,
        )
        self.tenants[tenant_id] = tenant
        self.members.setdefault(tenant_id, {})[owner.uid] = member
        self.user_memberships.setdefault(owner.uid, {})[tenant_id] = summary
        self.write_audit_log(
            tenant_id, owner.uid, "tenant.organization.created", "tenant", tenant_id, {"name": tenant.name}
        )
        return tenant

    def get_member(self, tenant_id: str, uid: str) -> Optional[TenantMemberRecord]:
        return self.members.get(tenant_id, {}).get(uid)

    def list_members(self, tenant_id: str, limit: int = 50) -> List[TenantMemberRecord]:
        return list(self.members.get(tenant_id, {}).values())[:limit]

    def add_member(
        self, tenant_id: str, actor_uid: str, req: MemberAddRequest
    ) -> TenantMemberRecord:
        tenant = self.tenants.get(tenant_id)
        if tenant is None:
            raise ValueError("Tenant does not exist.")
        if tenant.type == TenantType.PERSONAL:
            raise ValueError("Cannot add additional members to a private personal tenant.")
        member = TenantMemberRecord(
            uid=req.uid,
            tenantId=tenant_id,
            email=req.email,
            displayName=req.display_name,
            role=req.role,
            customPermissions=req.custom_permissions,
            status=MemberStatus.ACTIVE,
            joinedAt=utc_now(),
            invitedBy=actor_uid,
        )
        summary = UserMembershipSummary(
            tenantId=tenant_id,
            tenantName=tenant.name,
            tenantType=tenant.type,
            role=req.role,
            status=MemberStatus.ACTIVE,
        )
        self.members.setdefault(tenant_id, {})[req.uid] = member
        self.user_memberships.setdefault(req.uid, {})[tenant_id] = summary
        self.write_audit_log(
            tenant_id, actor_uid, "member.added", "member", req.uid, {"role": req.role.value}
        )
        return member

    def update_member(
        self, tenant_id: str, actor_uid: str, member_uid: str, req: MemberRoleUpdateRequest
    ) -> Optional[TenantMemberRecord]:
        existing = self.members.get(tenant_id, {}).get(member_uid)
        if existing is None:
            return None
        updated = existing.model_copy(
            update={
                "role": req.role,
                "status": req.status or existing.status,
                "custom_permissions": (
                    req.custom_permissions
                    if req.custom_permissions is not None
                    else existing.custom_permissions
                ),
            }
        )
        self.members[tenant_id][member_uid] = updated
        tenant = self.tenants[tenant_id]
        self.user_memberships.setdefault(member_uid, {})[tenant_id] = UserMembershipSummary(
            tenantId=tenant_id,
            tenantName=tenant.name,
            tenantType=tenant.type,
            role=updated.role,
            status=updated.status,
        )
        self.write_audit_log(
            tenant_id, actor_uid, "member.updated", "member", member_uid, {"role": updated.role.value}
        )
        return updated

    def list_projects(self, tenant_id: str, limit: int = 50) -> List[ProjectRecord]:
        items = list(self.projects.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def create_project(
        self, tenant_id: str, actor_uid: str, req: ProjectCreateRequest
    ) -> ProjectRecord:
        pid = f"proj_{uuid.uuid4().hex[:14]}"
        rec = ProjectRecord(
            projectId=pid,
            tenantId=tenant_id,
            name=req.name.strip(),
            description=req.description.strip(),
            environment=req.environment,
            createdBy=actor_uid,
            createdAt=utc_now(),
        )
        self.projects.setdefault(tenant_id, {})[pid] = rec
        self.write_audit_log(tenant_id, actor_uid, "project.created", "project", pid)
        return rec

    def delete_project(self, tenant_id: str, actor_uid: str, project_id: str) -> bool:
        bucket = self.projects.get(tenant_id, {})
        if project_id not in bucket:
            return False
        del bucket[project_id]
        self.write_audit_log(tenant_id, actor_uid, "project.deleted", "project", project_id)
        return True

    def list_applications(self, tenant_id: str, limit: int = 50) -> List[ApplicationRecord]:
        items = list(self.applications.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_application(
        self, tenant_id: str, application_id: str
    ) -> Optional[ApplicationRecord]:
        return self.applications.get(tenant_id, {}).get(application_id)

    def create_application(
        self, tenant_id: str, actor_uid: str, req: ApplicationCreateRequest
    ) -> ApplicationRecord:
        aid = f"app_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        rec = ApplicationRecord(
            applicationId=aid,
            tenantId=tenant_id,
            projectId=req.project_id,
            name=req.name.strip(),
            slug=_slugify(req.slug or req.name),
            description=req.description.strip(),
            defaultRoutingProfile=req.default_routing_profile,
            allowedModels=req.allowed_models,
            monthlyBudgetUsd=req.monthly_budget_usd,
            status="active",
            createdBy=actor_uid,
            createdAt=now,
            updatedAt=now,
        )
        self.applications.setdefault(tenant_id, {})[aid] = rec
        self.write_audit_log(tenant_id, actor_uid, "application.created", "application", aid)
        return rec

    def update_application(
        self,
        tenant_id: str,
        actor_uid: str,
        application_id: str,
        req: ApplicationUpdateRequest,
    ) -> Optional[ApplicationRecord]:
        existing = self.applications.get(tenant_id, {}).get(application_id)
        if existing is None:
            return None
        patch = req.model_dump(exclude_none=True)
        patch["updated_at"] = utc_now()
        updated = existing.model_copy(update=patch)
        self.applications[tenant_id][application_id] = updated
        self.write_audit_log(tenant_id, actor_uid, "application.updated", "application", application_id)
        return updated

    def delete_application(
        self, tenant_id: str, actor_uid: str, application_id: str
    ) -> bool:
        bucket = self.applications.get(tenant_id, {})
        if application_id not in bucket:
            return False
        del bucket[application_id]
        self.write_audit_log(tenant_id, actor_uid, "application.deleted", "application", application_id)
        return True

    def list_api_keys(self, tenant_id: str, limit: int = 50) -> List[ApiKeyRecord]:
        now = utc_now()
        items: List[ApiKeyRecord] = []
        for raw in self.api_keys.get(tenant_id, {}).values():
            rec = ApiKeyRecord.model_validate(raw)
            if rec.status == "active" and rec.expires_at is not None and rec.expires_at <= now:
                raw["status"] = "expired"
                kh = raw.get("keyHash")
                if kh and kh in self.api_key_lookup:
                    self.api_key_lookup[kh]["status"] = "expired"
                rec = rec.model_copy(update={"status": "expired"})
            items.append(rec)
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def create_api_key(
        self,
        tenant_id: str,
        actor_uid: str,
        req: ApiKeyCreateRequest,
        key_prefix: str,
        key_hash: str,
    ) -> ApiKeyRecord:
        kid = f"key_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        expires_at = (
            now + timedelta(days=int(req.expires_in_days))
            if req.expires_in_days is not None
            else None
        )
        rec = ApiKeyRecord(
            keyId=kid,
            tenantId=tenant_id,
            label=req.label.strip(),
            keyPrefix=key_prefix,
            scopes=req.scopes,
            projectIds=req.project_ids,
            applicationIds=req.application_ids,
            allowedModels=req.allowed_models,
            allowedProviders=req.allowed_providers,
            rateLimitRpm=req.rate_limit_rpm,
            budgetLimitUsd=req.budget_limit_usd,
            status="active",
            createdBy=actor_uid,
            createdAt=now,
            expiresAt=expires_at,
            requestCount=0,
        )
        stored = rec.model_dump(by_alias=True)
        stored["keyHash"] = key_hash
        self.api_keys.setdefault(tenant_id, {})[kid] = stored
        self.api_key_lookup[key_hash] = {
            "keyId": kid,
            "tenantId": tenant_id,
            "status": "active",
            "expiresAt": expires_at,
        }
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "api_key.created",
            "api_key",
            kid,
            metadata={"expiresInDays": req.expires_in_days},
        )
        return rec

    def revoke_api_key(
        self, tenant_id: str, actor_uid: str, key_id: str
    ) -> Optional[ApiKeyRecord]:
        stored = self.api_keys.get(tenant_id, {}).get(key_id)
        if stored is None:
            return None
        now = utc_now()
        stored["status"] = "revoked"
        stored["revokedAt"] = now
        kh = stored.get("keyHash")
        if kh and kh in self.api_key_lookup:
            self.api_key_lookup[kh]["status"] = "revoked"
        self.write_audit_log(tenant_id, actor_uid, "api_key.revoked", "api_key", key_id)
        return ApiKeyRecord.model_validate(stored)

    def rotate_api_key(
        self,
        tenant_id: str,
        actor_uid: str,
        key_id: str,
        req: ApiKeyRotateRequest,
        new_key_prefix: str,
        new_key_hash: str,
    ) -> Optional[ApiKeyRecord]:
        old_stored = self.api_keys.get(tenant_id, {}).get(key_id)
        if old_stored is None:
            return None
        old_rec = ApiKeyRecord.model_validate(old_stored)
        now = utc_now()
        new_kid = f"key_{uuid.uuid4().hex[:14]}"
        new_expires_at = (
            now + timedelta(days=int(req.expires_in_days))
            if req.expires_in_days is not None
            else None
        )
        policy_label = (
            "immediate_invalidation"
            if req.invalidate_previous_immediately
            else f"grace_{req.grace_period_minutes or 60}m"
        )
        rotation_entry = {
            "rotatedAt": now.isoformat(),
            "actorUid": actor_uid,
            "previousKeyId": key_id,
            "newKeyId": new_kid,
            "policy": policy_label,
        }
        new_history = list(old_rec.rotation_history) + [rotation_entry]
        new_rec = ApiKeyRecord(
            keyId=new_kid,
            tenantId=tenant_id,
            label=old_rec.label,
            keyPrefix=new_key_prefix,
            scopes=list(old_rec.scopes),
            projectIds=list(old_rec.project_ids),
            applicationIds=list(old_rec.application_ids),
            allowedModels=list(old_rec.allowed_models),
            allowedProviders=list(old_rec.allowed_providers),
            rateLimitRpm=old_rec.rate_limit_rpm,
            budgetLimitUsd=old_rec.budget_limit_usd,
            status="active",
            createdBy=actor_uid,
            createdAt=now,
            expiresAt=new_expires_at,
            requestCount=0,
            rotatedFromKeyId=key_id,
            rotationHistory=new_history,
        )
        new_stored = new_rec.model_dump(by_alias=True)
        new_stored["keyHash"] = new_key_hash
        self.api_keys.setdefault(tenant_id, {})[new_kid] = new_stored
        self.api_key_lookup[new_key_hash] = {
            "keyId": new_kid,
            "tenantId": tenant_id,
            "status": "active",
            "expiresAt": new_expires_at,
        }

        old_stored["rotatedToKeyId"] = new_kid
        old_stored["rotationHistory"] = list(old_rec.rotation_history) + [rotation_entry]
        old_kh = old_stored.get("keyHash")
        if req.invalidate_previous_immediately:
            old_stored["status"] = "revoked"
            old_stored["revokedAt"] = now
            if old_kh and old_kh in self.api_key_lookup:
                self.api_key_lookup[old_kh]["status"] = "revoked"
        else:
            grace_until = now + timedelta(minutes=int(req.grace_period_minutes or 60))
            old_stored["expiresAt"] = grace_until
            if old_kh and old_kh in self.api_key_lookup:
                self.api_key_lookup[old_kh]["expiresAt"] = grace_until

        self.write_audit_log(
            tenant_id,
            actor_uid,
            "api_key.rotated",
            "api_key",
            new_kid,
            metadata={"previousKeyId": key_id, "policy": policy_label},
        )
        return new_rec

    def delete_api_key(self, tenant_id: str, actor_uid: str, key_id: str) -> str:
        bucket = self.api_keys.get(tenant_id, {})
        stored = bucket.get(key_id)
        if stored is None:
            return "not_found"
        rec = ApiKeyRecord.model_validate(stored)
        now = utc_now()
        is_expired = rec.expires_at is not None and rec.expires_at <= now
        if rec.status == "active" and not is_expired:
            return "active_must_revoke"
        kh = stored.get("keyHash")
        if kh and kh in self.api_key_lookup:
            del self.api_key_lookup[kh]
        del bucket[key_id]
        self.write_audit_log(tenant_id, actor_uid, "api_key.deleted", "api_key", key_id)
        return "deleted"

    def resolve_api_key_by_hash(self, key_hash: str) -> Optional[ApiKeyContext]:
        lookup = self.api_key_lookup.get(key_hash)
        if not lookup or lookup.get("status") != "active":
            return None
        stored = self.api_keys.get(lookup["tenantId"], {}).get(lookup["keyId"])
        if not stored or stored.get("status") != "active":
            return None
        now = utc_now()
        exp = stored.get("expiresAt")
        if isinstance(exp, str):
            exp = datetime.fromisoformat(exp.replace("Z", "+00:00"))
        if isinstance(exp, datetime):
            exp_utc = exp if exp.tzinfo else exp.replace(tzinfo=timezone.utc)
            if exp_utc <= now:
                stored["status"] = "expired"
                lookup["status"] = "expired"
                return None
        stored["lastUsedAt"] = now
        stored["requestCount"] = int(stored.get("requestCount", 0) or 0) + 1
        rec = ApiKeyRecord.model_validate(stored)
        return ApiKeyContext(
            keyId=rec.key_id,
            tenantId=rec.tenant_id,
            scopes=rec.scopes,
            projectIds=rec.project_ids,
            applicationIds=rec.application_ids,
            allowedModels=rec.allowed_models,
            allowedProviders=rec.allowed_providers,
            rateLimitRpm=rec.rate_limit_rpm,
            budgetLimitUsd=rec.budget_limit_usd,
        )

    def list_files(self, tenant_id: str, limit: int = 50) -> List[FileMetadataRecord]:
        items = list(self.files.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def register_file(
        self, tenant_id: str, actor_uid: str, req: FileRegistrationRequest
    ) -> FileMetadataRecord:
        fid = f"file_{uuid.uuid4().hex[:14]}"
        path = f"tenants/{tenant_id}/{req.category}/{fid}/{req.file_name}"
        rec = FileMetadataRecord(
            fileId=fid,
            tenantId=tenant_id,
            category=req.category,
            fileName=req.file_name,
            storagePath=path,
            contentType=req.content_type,
            sizeBytes=req.size_bytes,
            sha256=req.sha256,
            ownerUid=actor_uid,
            createdAt=utc_now(),
        )
        self.files.setdefault(tenant_id, {})[fid] = rec
        self.write_audit_log(tenant_id, actor_uid, "file.registered", "file", fid)
        return rec

    def get_file(self, tenant_id: str, file_id: str) -> Optional[FileMetadataRecord]:
        return self.files.get(tenant_id, {}).get(file_id)

    def delete_file(self, tenant_id: str, actor_uid: str, file_id: str) -> bool:
        bucket = self.files.get(tenant_id, {})
        if file_id not in bucket:
            return False
        del bucket[file_id]
        self.write_audit_log(tenant_id, actor_uid, "file.deleted", "file", file_id)
        return True

    def write_audit_log(
        self,
        tenant_id: str,
        actor_uid: str,
        action: str,
        resource_type: str,
        resource_id: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> AuditLogRecord:
        rec = AuditLogRecord(
            eventId=f"aud_{uuid.uuid4().hex[:16]}",
            tenantId=tenant_id,
            actorUid=actor_uid,
            action=action,
            resourceType=resource_type,
            resourceId=resource_id,
            metadata=metadata or {},
            createdAt=utc_now(),
        )
        self.audit_logs.setdefault(tenant_id, []).insert(0, rec)
        return rec

    def list_audit_logs(self, tenant_id: str, limit: int = 50) -> List[AuditLogRecord]:
        return self.audit_logs.get(tenant_id, [])[:limit]

    def get_overview_metrics(
        self, tenant_id: str, role: TenantRole
    ) -> OverviewMetricsResponse:
        tenant = self.tenants[tenant_id]
        active_keys = sum(
            1
            for k in self.api_keys.get(tenant_id, {}).values()
            if k.get("status") == "active"
        )
        active_providers = sum(
            1 for p in self.providers.get(tenant_id, {}).values() if p.enabled
        )
        available_models = sum(
            1 for m in self.models.get(tenant_id, {}).values() if m.enabled
        )
        req_items = list(self.requests.get(tenant_id, {}).values())
        usage_items = list(self.usage.get(tenant_id, {}).values())
        total_reqs = len(req_items)
        succeeded = sum(1 for r in req_items if r.status == "succeeded")
        total_tokens = sum(u.total_tokens for u in usage_items)
        est_cost = round(sum(float(u.estimated_cost_usd or 0.0) for u in usage_items), 6)
        avg_lat = (
            round(sum(r.latency_ms for r in req_items) / total_reqs, 2)
            if total_reqs > 0
            else None
        )
        success_rate = round(succeeded / total_reqs, 4) if total_reqs > 0 else None

        cache_stats = self.get_cache_stats(tenant_id)
        return OverviewMetricsResponse(
            tenantId=tenant.tenant_id,
            tenantName=tenant.name,
            tenantType=tenant.type,
            role=role,
            totalRequests=total_reqs,
            activeProviders=active_providers,
            availableModels=available_models,
            totalTokens=total_tokens,
            estimatedCostUsd=est_cost,
            actualCostUsd=None,
            averageLatencyMs=avg_lat,
            successRate=success_rate,
            cacheHitRate=cache_stats.hit_rate,
            projectsCount=len(self.projects.get(tenant_id, {})),
            applicationsCount=len(self.applications.get(tenant_id, {})),
            activeApiKeysCount=active_keys,
            membersCount=len(self.members.get(tenant_id, {})),
            filesCount=len(self.files.get(tenant_id, {})),
            dataSource="firestore",
        )

    # --- Provider Connections & Model Registry ---

    def list_provider_connections(
        self, tenant_id: str, limit: int = 50, *, application_id: Optional[str] = None
    ) -> List[ProviderConnectionRecord]:
        items = list(self.providers.get(tenant_id, {}).values())
        if application_id is not None:
            items = [c for c in items if c.application_id == application_id]
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_provider_connection(
        self, tenant_id: str, connection_id: str
    ) -> Optional[ProviderConnectionRecord]:
        return self.providers.get(tenant_id, {}).get(connection_id)

    def create_provider_connection(
        self, tenant_id: str, actor_uid: str, record: ProviderConnectionRecord
    ) -> ProviderConnectionRecord:
        self.providers.setdefault(tenant_id, {})[record.connection_id] = record
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "provider.connection.created",
            "provider",
            record.connection_id,
            {"servingProvider": record.serving_provider.value},
        )
        return record

    def update_provider_connection(
        self, tenant_id: str, actor_uid: str, connection_id: str, patch: Dict[str, Any]
    ) -> Optional[ProviderConnectionRecord]:
        existing = self.providers.get(tenant_id, {}).get(connection_id)
        if existing is None:
            return None
        upd = dict(patch)
        upd["updated_at"] = utc_now()
        updated = existing.model_copy(update=upd)
        self.providers[tenant_id][connection_id] = updated
        if "application_id" in patch:
            model_bucket = self.models.get(tenant_id, {})
            for eid, m in list(model_bucket.items()):
                if m.connection_id == connection_id:
                    model_bucket[eid] = m.model_copy(
                        update={"application_id": updated.application_id, "updated_at": upd["updated_at"]}
                    )
        self.write_audit_log(
            tenant_id, actor_uid, "provider.connection.updated", "provider", connection_id
        )
        return updated

    def delete_provider_connection(
        self, tenant_id: str, actor_uid: str, connection_id: str
    ) -> Optional[ProviderConnectionRecord]:
        bucket = self.providers.get(tenant_id, {})
        existing = bucket.pop(connection_id, None)
        if existing is None:
            return None
        model_bucket = self.models.get(tenant_id, {})
        for eid in [k for k, v in model_bucket.items() if v.connection_id == connection_id]:
            del model_bucket[eid]
        self.write_audit_log(
            tenant_id, actor_uid, "provider.connection.deleted", "provider", connection_id
        )
        return existing

    def record_provider_health(
        self, tenant_id: str, connection_id: str, result: ProviderHealthCheckResult
    ) -> Optional[ProviderConnectionRecord]:
        existing = self.providers.get(tenant_id, {}).get(connection_id)
        if existing is None:
            return None
        updated = existing.model_copy(
            update={
                "health_status": result.status,
                "last_health_check_at": result.checked_at,
                "last_latency_ms": result.latency_ms,
                "last_error": result.error_message,
                "updated_at": utc_now(),
            }
        )
        self.providers[tenant_id][connection_id] = updated
        return updated

    def upsert_discovered_models(
        self,
        tenant_id: str,
        actor_uid: str,
        connection: ProviderConnectionRecord,
        discovered: List[DiscoveredModel],
    ) -> List[ModelRegistryEntry]:
        now = utc_now()
        bucket = self.models.setdefault(tenant_id, {})
        entries: List[ModelRegistryEntry] = []
        for item in discovered:
            eid = _model_entry_id(connection.connection_id, item.model_id)
            prev = bucket.get(eid)
            if prev and prev.pricing_provenance == MetadataProvenance.ADMIN_VERIFIED:
                in_price = prev.input_price_per_million_usd
                out_price = prev.output_price_per_million_usd
                pricing_prov = MetadataProvenance.ADMIN_VERIFIED
            elif item.input_price_per_million_usd is not None:
                in_price = item.input_price_per_million_usd
                out_price = item.output_price_per_million_usd
                pricing_prov = (
                    MetadataProvenance.PROVIDER_DOCUMENTED
                    if item.metadata_provenance == MetadataProvenance.PROVIDER_DOCUMENTED
                    else MetadataProvenance.DISCOVERED_LIVE
                )
            else:
                in_price = prev.input_price_per_million_usd if prev else None
                out_price = prev.output_price_per_million_usd if prev else None
                pricing_prov = prev.pricing_provenance if prev else MetadataProvenance.UNKNOWN
            entry = ModelRegistryEntry(
                entryId=eid,
                tenantId=tenant_id,
                applicationId=connection.application_id,
                connectionId=connection.connection_id,
                connectionName=connection.name,
                servingProvider=connection.serving_provider,
                endpointUrl=connection.base_url,
                modelId=item.model_id,
                displayName=prev.display_name if prev else item.display_name,
                modelFamily=item.model_family,
                enabled=prev.enabled if prev else True,
                modalities=item.modalities,
                contextWindow=item.context_window or (prev.context_window if prev else None),
                maxOutputTokens=item.max_output_tokens or (prev.max_output_tokens if prev else None),
                supportsStreaming=item.supports_streaming,
                supportsTools=item.supports_tools,
                supportsStructuredOutputs=item.supports_structured_outputs,
                supportsVision=item.supports_vision,
                supportsAudio=item.supports_audio,
                supportsVideo=item.supports_video,
                supportsReasoning=item.supports_reasoning,
                supportsEmbeddings=item.supports_embeddings,
                inputPricePerMillionUsd=in_price,
                outputPricePerMillionUsd=out_price,
                pricingProvenance=pricing_prov,
                capabilityProvenance=MetadataProvenance.DISCOVERED_LIVE,
                region=connection.region,
                discoveredAt=now,
                updatedAt=now,
            )
            entry = enrich_model_registry_entry(entry)
            bucket[eid] = entry
            entries.append(entry)

        if connection.connection_id in self.providers.get(tenant_id, {}):
            self.providers[tenant_id][connection.connection_id] = self.providers[tenant_id][
                connection.connection_id
            ].model_copy(
                update={
                    "last_discovery_at": now,
                    "discovered_models_count": len(entries),
                    "updated_at": now,
                }
            )
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "provider.models.discovered",
            "provider",
            connection.connection_id,
            {"discoveredCount": len(entries)},
        )
        return entries

    def _enrich_model_pricing(self, entry: ModelRegistryEntry) -> ModelRegistryEntry:
        return enrich_model_registry_entry(entry)

    def list_models(
        self,
        tenant_id: str,
        *,
        serving_provider: Optional[ServingProvider] = None,
        model_family: Optional[ModelFamily] = None,
        modality: Optional[str] = None,
        connection_id: Optional[str] = None,
        application_id: Optional[str] = None,
        enabled_only: bool = False,
        limit: int = 100,
    ) -> List[ModelRegistryEntry]:
        items = [self._enrich_model_pricing(m) for m in self.models.get(tenant_id, {}).values()]
        if serving_provider is not None:
            items = [m for m in items if m.serving_provider == serving_provider]
        if model_family is not None:
            items = [m for m in items if m.model_family == model_family]
        if modality is not None:
            items = [m for m in items if modality in m.modalities]
        if connection_id is not None:
            items = [m for m in items if m.connection_id == connection_id]
        if application_id is not None:
            conn_map = self.providers.get(tenant_id, {})
            items = [
                m
                for m in items
                if (m.application_id or (conn_map.get(m.connection_id).application_id if m.connection_id in conn_map else None))
                == application_id
            ]
        if enabled_only:
            items = [m for m in items if m.enabled]
        return items[:limit]

    def register_manual_model(
        self,
        tenant_id: str,
        actor_uid: str,
        connection: ProviderConnectionRecord,
        req: ManualModelRegisterRequest,
    ) -> ModelRegistryEntry:
        now = utc_now()
        eid = _model_entry_id(connection.connection_id, req.model_id)
        family = req.model_family or infer_model_family(req.model_id, connection.serving_provider)
        pricing_prov = (
            MetadataProvenance.ADMIN_VERIFIED
            if (
                req.input_price_per_million_usd is not None
                or req.output_price_per_million_usd is not None
            )
            else MetadataProvenance.UNKNOWN
        )
        entry = ModelRegistryEntry(
            entryId=eid,
            tenantId=tenant_id,
            applicationId=connection.application_id,
            connectionId=connection.connection_id,
            connectionName=connection.name,
            servingProvider=connection.serving_provider,
            endpointUrl=connection.base_url,
            modelId=req.model_id,
            displayName=req.display_name or req.model_id,
            modelFamily=family,
            enabled=True,
            modalities=req.modalities,
            contextWindow=req.context_window,
            maxOutputTokens=req.max_output_tokens,
            supportsStreaming=req.supports_streaming,
            supportsTools=req.supports_tools,
            supportsStructuredOutputs=req.supports_structured_outputs,
            supportsVision=req.supports_vision,
            supportsAudio=req.supports_audio,
            supportsVideo=req.supports_video,
            supportsReasoning=req.supports_reasoning,
            supportsEmbeddings=req.supports_embeddings,
            inputPricePerMillionUsd=req.input_price_per_million_usd,
            outputPricePerMillionUsd=req.output_price_per_million_usd,
            pricingProvenance=pricing_prov,
            capabilityProvenance=MetadataProvenance.ADMIN_VERIFIED,
            architecture=req.architecture or ModelArchitectureMetadata(),
            region=connection.region,
            discoveredAt=now,
            updatedAt=now,
        )
        self.models.setdefault(tenant_id, {})[eid] = entry
        self.write_audit_log(tenant_id, actor_uid, "model.registered_manual", "model", eid)
        return entry

    def update_model_entry(
        self,
        tenant_id: str,
        actor_uid: str,
        entry_id: str,
        req: ModelEntryUpdateRequest,
    ) -> Optional[ModelRegistryEntry]:
        existing = self.models.get(tenant_id, {}).get(entry_id)
        if existing is None:
            return None
        patch = req.model_dump(exclude_none=True)
        if "input_price_per_million_usd" in patch or "output_price_per_million_usd" in patch:
            patch["pricing_provenance"] = MetadataProvenance.ADMIN_VERIFIED
        patch["updated_at"] = utc_now()
        updated = existing.model_copy(update=patch)
        self.models[tenant_id][entry_id] = updated
        self.write_audit_log(tenant_id, actor_uid, "model.updated", "model", entry_id)
        return updated

    def delete_model_entry(self, tenant_id: str, actor_uid: str, entry_id: str) -> bool:
        bucket = self.models.get(tenant_id, {})
        if entry_id not in bucket:
            return False
        del bucket[entry_id]
        self.write_audit_log(tenant_id, actor_uid, "model.deleted", "model", entry_id)
        return True

    def record_gateway_execution(
        self,
        tenant_id: str,
        request_record: RequestExecutionRecord,
        usage_record: UsageMeteringRecord,
    ) -> None:
        usage_bucket = self.usage.setdefault(tenant_id, {})
        if usage_record.usage_id in usage_bucket:
            return  # Idempotent guard
        self.requests.setdefault(tenant_id, {})[request_record.request_id] = request_record
        usage_bucket[usage_record.usage_id] = usage_record

    def _enrich_request_cost(self, rec: RequestExecutionRecord) -> RequestExecutionRecord:
        if rec.estimated_cost_usd is None:
            est = estimate_cost_from_token_counts(
                rec.serving_provider,
                rec.resolved_model_id,
                rec.input_tokens,
                rec.output_tokens,
            )
            if est is not None:
                return rec.model_copy(update={"estimated_cost_usd": est})
        return rec

    def _enrich_usage_cost(self, rec: UsageMeteringRecord) -> UsageMeteringRecord:
        if rec.estimated_cost_usd is None:
            est = estimate_cost_from_token_counts(
                rec.serving_provider,
                rec.model_id,
                rec.input_tokens,
                rec.output_tokens,
                cached_tokens=rec.cached_tokens,
            )
            if est is not None:
                return rec.model_copy(
                    update={
                        "estimated_cost_usd": est,
                        "pricing_provenance": (
                            MetadataProvenance.PROVIDER_DOCUMENTED
                            if rec.total_tokens > 0
                            else rec.pricing_provenance
                        ),
                    }
                )
        return rec

    def get_request_record(
        self, tenant_id: str, request_id: str
    ) -> Optional[RequestExecutionRecord]:
        rec = self.requests.get(tenant_id, {}).get(request_id)
        return self._enrich_request_cost(rec) if rec else None

    def list_request_records(
        self, tenant_id: str, limit: int = 100
    ) -> List[RequestExecutionRecord]:
        items = [self._enrich_request_cost(r) for r in self.requests.get(tenant_id, {}).values()]
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def list_usage_records(
        self, tenant_id: str, limit: int = 50
    ) -> List[UsageMeteringRecord]:
        items = [self._enrich_usage_cost(u) for u in self.usage.get(tenant_id, {}).values()]
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_tenant_spent_usd(self, tenant_id: str) -> float:
        return round(
            sum(float(u.estimated_cost_usd or 0.0) for u in self.usage.get(tenant_id, {}).values()),
            6,
        )

    def list_routing_policies(
        self, tenant_id: str, limit: int = 50
    ) -> List[RoutingPolicyRecord]:
        items = list(self.routing_policies.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_routing_policy(
        self, tenant_id: str, policy_id: str
    ) -> Optional[RoutingPolicyRecord]:
        return self.routing_policies.get(tenant_id, {}).get(policy_id)

    def create_routing_policy(
        self, tenant_id: str, actor_uid: str, req: RoutingPolicyCreateRequest
    ) -> RoutingPolicyRecord:
        pid = f"pol_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        rec = RoutingPolicyRecord(
            policyId=pid,
            tenantId=tenant_id,
            version=1,
            name=req.name.strip(),
            description=req.description.strip(),
            enabled=req.enabled,
            isDefault=req.is_default,
            defaultProfile=req.default_profile,
            defaultStrategy=req.default_strategy,
            routingRules=req.routing_rules,
            blockExternalOnSensitiveData=req.block_external_on_sensitive_data,
            cascadeMinQualityScore=req.cascade_min_quality_score,
            enableLoadBalancing=req.enable_load_balancing,
            allowedProviders=req.allowed_providers,
            blockedProviders=req.blocked_providers,
            allowedModels=req.allowed_models,
            blockedModels=req.blocked_models,
            allowedRegions=req.allowed_regions,
            allowSameProviderFallback=req.allow_same_provider_fallback,
            allowCrossProviderFallback=req.allow_cross_provider_fallback,
            maxFallbackAttempts=req.max_fallback_attempts,
            maxCostPerMillionInputUsd=req.max_cost_per_million_input_usd,
            monthlyBudgetUsd=req.monthly_budget_usd,
            customWeights=req.custom_weights,
            applicationId=req.application_id,
            agentId=req.agent_id,
            createdBy=actor_uid,
            createdAt=now,
            updatedAt=now,
        )
        self.routing_policies.setdefault(tenant_id, {})[pid] = rec
        self.write_audit_log(tenant_id, actor_uid, "routing_policy.created", "routing_policy", pid)
        return rec

    def update_routing_policy(
        self,
        tenant_id: str,
        actor_uid: str,
        policy_id: str,
        req: RoutingPolicyUpdateRequest,
    ) -> Optional[RoutingPolicyRecord]:
        existing = self.routing_policies.get(tenant_id, {}).get(policy_id)
        if existing is None:
            return None
        patch = req.model_dump(exclude_none=True)
        patch["version"] = existing.version + 1
        patch["updated_at"] = utc_now()
        updated = existing.model_copy(update=patch)
        self.routing_policies[tenant_id][policy_id] = updated
        self.write_audit_log(tenant_id, actor_uid, "routing_policy.updated", "routing_policy", policy_id)
        return updated

    def delete_routing_policy(
        self, tenant_id: str, actor_uid: str, policy_id: str
    ) -> bool:
        bucket = self.routing_policies.get(tenant_id, {})
        if policy_id not in bucket:
            return False
        del bucket[policy_id]
        self.write_audit_log(tenant_id, actor_uid, "routing_policy.deleted", "routing_policy", policy_id)
        return True

    def record_telemetry_event(self, tenant_id: str, event: TelemetryEventRecord) -> None:
        self.telemetry.setdefault(tenant_id, []).insert(0, event)

    def list_telemetry_events(
        self, tenant_id: str, limit: int = 200
    ) -> List[TelemetryEventRecord]:
        return self.telemetry.get(tenant_id, [])[:limit]

    def save_comparison(
        self, tenant_id: str, record: ComparisonSessionRecord
    ) -> ComparisonSessionRecord:
        self.comparisons.setdefault(tenant_id, {})[record.comparison_id] = record
        return record

    def list_comparisons(
        self, tenant_id: str, limit: int = 50
    ) -> List[ComparisonSessionRecord]:
        items = list(self.comparisons.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_comparison(
        self, tenant_id: str, comparison_id: str
    ) -> Optional[ComparisonSessionRecord]:
        return self.comparisons.get(tenant_id, {}).get(comparison_id)

    def create_benchmark(
        self, tenant_id: str, actor_uid: str, req: BenchmarkCreateRequest
    ) -> BenchmarkRecord:
        bid = f"bench_{uuid.uuid4().hex[:14]}"
        rec = BenchmarkRecord(
            benchmarkId=bid,
            tenantId=tenant_id,
            name=req.name.strip(),
            description=req.description.strip(),
            domain=req.domain.strip(),
            cases=req.cases,
            createdBy=actor_uid,
            createdAt=utc_now(),
        )
        self.benchmarks.setdefault(tenant_id, {})[bid] = rec
        self.write_audit_log(tenant_id, actor_uid, "benchmark.created", "benchmark", bid)
        return rec

    def list_benchmarks(self, tenant_id: str, limit: int = 50) -> List[BenchmarkRecord]:
        items = list(self.benchmarks.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_benchmark(self, tenant_id: str, benchmark_id: str) -> Optional[BenchmarkRecord]:
        return self.benchmarks.get(tenant_id, {}).get(benchmark_id)

    def delete_benchmark(self, tenant_id: str, actor_uid: str, benchmark_id: str) -> bool:
        bucket = self.benchmarks.get(tenant_id, {})
        if benchmark_id not in bucket:
            return False
        del bucket[benchmark_id]
        self.write_audit_log(tenant_id, actor_uid, "benchmark.deleted", "benchmark", benchmark_id)
        return True

    def save_evaluation(
        self, tenant_id: str, record: EvaluationRunRecord
    ) -> EvaluationRunRecord:
        self.evaluations.setdefault(tenant_id, {})[record.evaluation_id] = record
        return record

    def list_evaluations(
        self, tenant_id: str, limit: int = 50
    ) -> List[EvaluationRunRecord]:
        items = list(self.evaluations.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_evaluation(
        self, tenant_id: str, evaluation_id: str
    ) -> Optional[EvaluationRunRecord]:
        return self.evaluations.get(tenant_id, {}).get(evaluation_id)

    def add_evaluation_human_review(
        self,
        tenant_id: str,
        reviewer_uid: str,
        evaluation_id: str,
        req: HumanReviewRequest,
    ) -> Optional[EvaluationRunRecord]:
        existing = self.evaluations.get(tenant_id, {}).get(evaluation_id)
        if existing is None:
            return None
        updated = existing.model_copy(
            update={
                "evaluation_method": "human_reviewed",
                "human_score": req.human_score,
                "human_notes": req.notes.strip(),
                "human_verdict": req.verdict,
                "reviewed_by": reviewer_uid,
            }
        )
        self.evaluations[tenant_id][evaluation_id] = updated
        self.write_audit_log(tenant_id, reviewer_uid, "evaluation.human_reviewed", "evaluation", evaluation_id)
        return updated

    def save_promotion(
        self, tenant_id: str, actor_uid: str, record: ModelPromotionRecord
    ) -> ModelPromotionRecord:
        self.promotions.setdefault(tenant_id, {})[record.promotion_id] = record
        self.write_audit_log(tenant_id, actor_uid, "model.promotion.created", "promotion", record.promotion_id)
        return record

    def list_promotions(
        self, tenant_id: str, limit: int = 50
    ) -> List[ModelPromotionRecord]:
        items = list(self.promotions.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_promotion(
        self, tenant_id: str, promotion_id: str
    ) -> Optional[ModelPromotionRecord]:
        return self.promotions.get(tenant_id, {}).get(promotion_id)

    def update_promotion(
        self, tenant_id: str, actor_uid: str, promotion_id: str, patch: Dict[str, Any]
    ) -> Optional[ModelPromotionRecord]:
        existing = self.promotions.get(tenant_id, {}).get(promotion_id)
        if existing is None:
            return None
        upd = dict(patch)
        upd["updated_at"] = utc_now()
        updated = existing.model_copy(update=upd)
        self.promotions[tenant_id][promotion_id] = updated
        self.write_audit_log(tenant_id, actor_uid, f"model.promotion.{updated.stage}", "promotion", promotion_id)
        return updated

    def save_conversation(
        self, tenant_id: str, owner_uid: str, req: ConversationSaveRequest
    ) -> ConversationRecord:
        cid = f"conv_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        rec = ConversationRecord(
            conversationId=cid,
            tenantId=tenant_id,
            ownerUid=owner_uid,
            title=req.title.strip(),
            mode=req.mode,
            modelOrAlias=req.model_or_alias,
            systemPrompt=req.system_prompt,
            messages=req.messages,
            createdAt=now,
            updatedAt=now,
        )
        self.conversations.setdefault(tenant_id, {})[cid] = rec
        return rec

    def list_conversations(
        self, tenant_id: str, owner_uid: str, *, include_all_for_admin: bool = False, limit: int = 50
    ) -> List[ConversationRecord]:
        items = list(self.conversations.get(tenant_id, {}).values())
        if not include_all_for_admin:
            items = [c for c in items if c.owner_uid == owner_uid]
        items.sort(key=lambda x: x.updated_at, reverse=True)
        return items[:limit]

    def get_conversation(
        self, tenant_id: str, conversation_id: str
    ) -> Optional[ConversationRecord]:
        return self.conversations.get(tenant_id, {}).get(conversation_id)

    def delete_conversation(
        self, tenant_id: str, actor_uid: str, conversation_id: str
    ) -> bool:
        bucket = self.conversations.get(tenant_id, {})
        if conversation_id not in bucket:
            return False
        del bucket[conversation_id]
        return True

    # --- Phase 9 Billing, Budgets & Semantic Cache ---

    def append_billing_ledger(
        self, tenant_id: str, actor_uid: Optional[str], req: BillingLedgerCreateRequest
    ) -> BillingLedgerEntry:
        eid = f"led_{uuid.uuid4().hex[:16]}"
        entry = BillingLedgerEntry(
            entryId=eid,
            tenantId=tenant_id,
            entryType=req.entry_type,
            amountUsd=round(req.amount_usd, 6),
            costStatus=req.cost_status,
            requestId=req.request_id,
            servingProvider=req.serving_provider,
            modelId=req.model_id,
            applicationId=req.application_id,
            isByok=req.is_byok,
            notes=req.notes.strip(),
            actorUid=actor_uid,
            createdAt=utc_now(),
        )
        self.billing_ledger.setdefault(tenant_id, []).insert(0, entry)
        return entry

    def list_billing_ledger(
        self, tenant_id: str, limit: int = 100
    ) -> List[BillingLedgerEntry]:
        return self.billing_ledger.get(tenant_id, [])[:limit]

    def create_budget(
        self, tenant_id: str, actor_uid: str, req: BudgetCreateRequest
    ) -> BudgetRecord:
        bid = f"bud_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        reset_delta = timedelta(days=1 if req.period == "daily" else 30)
        rec = BudgetRecord(
            budgetId=bid,
            tenantId=tenant_id,
            name=req.name.strip(),
            scope=req.scope,
            scopeId=req.scope_id,
            period=req.period,
            limitUsd=req.limit_usd,
            softAlertThresholdPct=req.soft_alert_threshold_pct,
            hardStop=req.hard_stop,
            webhookUrl=req.webhook_url.strip() if req.webhook_url else None,
            resetAt=now + reset_delta,
            createdBy=actor_uid,
            createdAt=now,
            updatedAt=now,
        )
        self.budgets.setdefault(tenant_id, {})[bid] = rec
        self.write_audit_log(tenant_id, actor_uid, "budget.created", "budget", bid)
        return rec

    def list_budgets(self, tenant_id: str, limit: int = 50) -> List[BudgetRecord]:
        items = list(self.budgets.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def reserve_budget(
        self, tenant_id: str, budget_id: str, request_id: str, amount_usd: float
    ) -> BudgetRecord:
        budget = self.budgets.get(tenant_id, {}).get(budget_id)
        if budget is None:
            raise KeyError("Budget not found.")
        res_key = f"{budget_id}__{request_id}"
        res_bucket = self.budget_reservations.setdefault(tenant_id, {})
        if res_key in res_bucket:
            return budget
        projected = round(budget.spent_usd + budget.reserved_usd + amount_usd, 6)
        if budget.hard_stop and projected > budget.limit_usd:
            raise PermissionError(
                f"Budget hard stop exceeded ({projected} > {budget.limit_usd} USD)."
            )
        soft_hit = (projected / budget.limit_usd * 100.0) >= budget.soft_alert_threshold_pct
        updated = budget.model_copy(
            update={
                "reserved_usd": round(budget.reserved_usd + amount_usd, 6),
                "soft_alert_triggered": budget.soft_alert_triggered or soft_hit,
                "updated_at": utc_now(),
            }
        )
        self.budgets[tenant_id][budget_id] = updated
        res_bucket[res_key] = {"reservedUsd": amount_usd, "status": "reserved"}
        return updated

    def reconcile_budget(
        self, tenant_id: str, budget_id: str, request_id: str, actual_cost_usd: float
    ) -> BudgetRecord:
        budget = self.budgets.get(tenant_id, {}).get(budget_id)
        if budget is None:
            raise KeyError("Budget not found.")
        res_key = f"{budget_id}__{request_id}"
        res = self.budget_reservations.get(tenant_id, {}).get(res_key)
        if res is None:
            raise KeyError("Budget reservation not found.")
        if res["status"] == "reconciled":
            return budget
        new_reserved = max(0.0, round(budget.reserved_usd - float(res["reservedUsd"]), 6))
        new_spent = round(budget.spent_usd + actual_cost_usd, 6)
        soft_hit = (new_spent / budget.limit_usd * 100.0) >= budget.soft_alert_threshold_pct
        updated = budget.model_copy(
            update={
                "reserved_usd": new_reserved,
                "spent_usd": new_spent,
                "soft_alert_triggered": budget.soft_alert_triggered or soft_hit,
                "updated_at": utc_now(),
            }
        )
        self.budgets[tenant_id][budget_id] = updated
        res["status"] = "reconciled"
        return updated

    def get_cost_intelligence(self, tenant_id: str) -> CostIntelligenceSummary:
        ledger = self.list_billing_ledger(tenant_id, limit=200)
        usage = self.list_usage_records(tenant_id, limit=200)
        budgets = self.list_budgets(tenant_id, limit=50)

        provider_cost = sum(e.amount_usd for e in ledger if e.entry_type == "provider_cost")
        customer_charge = sum(
            e.amount_usd for e in ledger if e.entry_type in ("customer_charge", "subscription")
        )
        credits = sum(e.amount_usd for e in ledger if e.entry_type == "credit")
        refunds = sum(e.amount_usd for e in ledger if e.entry_type == "refund")
        adjustments = sum(e.amount_usd for e in ledger if e.entry_type == "adjustment")
        credit_balance = round(credits + adjustments - customer_charge + refunds, 6)

        by_provider: Dict[str, float] = {}
        by_model: Dict[str, float] = {}
        by_app: Dict[str, float] = {}
        usage_est = 0.0
        for u in usage:
            c = float(u.estimated_cost_usd or 0.0)
            usage_est += c
            by_provider[u.serving_provider.value] = round(
                by_provider.get(u.serving_provider.value, 0.0) + c, 6
            )
            by_model[u.model_id] = round(by_model.get(u.model_id, 0.0) + c, 6)
            if u.application_id:
                by_app[u.application_id] = round(by_app.get(u.application_id, 0.0) + c, 6)

        return CostIntelligenceSummary(
            tenantId=tenant_id,
            totalProviderCostUsd=round(provider_cost, 6),
            totalCustomerChargeUsd=round(customer_charge, 6),
            grossMarginUsd=round(customer_charge - provider_cost, 6),
            creditBalanceUsd=credit_balance,
            usageEstimatedCostUsd=round(usage_est, 6),
            byProvider=by_provider,
            byModel=by_model,
            byApplication=by_app,
            ledgerEntriesCount=len(ledger),
            activeBudgetsCount=len(budgets),
        )

    def store_cache_entry(self, tenant_id: str, entry: SemanticCacheEntry) -> SemanticCacheEntry:
        self.semantic_cache.setdefault(tenant_id, {})[entry.cache_id] = entry
        return entry

    def lookup_cache_entry(
        self,
        tenant_id: str,
        *,
        application_id: str,
        model_id: str,
        prompt_version: str,
        exact_hash: str,
        query_embedding: Optional[List[float]] = None,
        similarity_threshold: float = 0.92,
    ) -> Optional[Tuple[SemanticCacheEntry, str, float]]:
        now = utc_now()
        counters = self.cache_counters.setdefault(tenant_id, {"hits": 0, "misses": 0})
        valid = [
            c
            for c in self.semantic_cache.get(tenant_id, {}).values()
            if c.application_id == application_id
            and c.model_id == model_id
            and c.prompt_version == prompt_version
            and c.expires_at > now
        ]

        for c in valid:
            if c.exact_hash == exact_hash:
                c.hit_count += 1
                counters["hits"] += 1
                return c, "exact", 1.0

        if query_embedding:
            best = None
            best_sim = 0.0
            for c in valid:
                if c.embedding:
                    sim = cosine_similarity(query_embedding, c.embedding)
                    if sim >= similarity_threshold and sim > best_sim:
                        best_sim = sim
                        best = c
            if best is not None:
                best.hit_count += 1
                counters["hits"] += 1
                return best, "semantic", round(best_sim, 4)

        counters["misses"] += 1
        return None

    def get_cache_stats(self, tenant_id: str) -> SemanticCacheStats:
        counters = self.cache_counters.get(tenant_id, {"hits": 0, "misses": 0})
        hits = counters["hits"]
        misses = counters["misses"]
        total = hits + misses
        return SemanticCacheStats(
            tenantId=tenant_id,
            entriesCount=len(self.semantic_cache.get(tenant_id, {})),
            cacheHits=hits,
            cacheMisses=misses,
            hitRate=round(hits / total, 4) if total > 0 else None,
        )

    def invalidate_cache(self, tenant_id: str, actor_uid: str) -> int:
        deleted = len(self.semantic_cache.get(tenant_id, {}))
        self.semantic_cache[tenant_id] = {}
        self.write_audit_log(tenant_id, actor_uid, "cache.invalidated", "semantic_cache", tenant_id)
        return deleted

    # --- Phase 10 Knowledge Collections & Vector Search ---

    def create_knowledge_collection(
        self, tenant_id: str, actor_uid: str, req: KnowledgeCollectionCreateRequest
    ) -> KnowledgeCollectionRecord:
        cid = f"kcol_{uuid.uuid4().hex[:14]}"
        rec = KnowledgeCollectionRecord(
            collectionId=cid,
            tenantId=tenant_id,
            name=req.name.strip(),
            description=req.description.strip(),
            applicationId=req.application_id,
            embeddingProvider=req.embedding_provider,
            embeddingModel=req.embedding_model,
            embeddingDimensions=req.embedding_dimensions,
            createdBy=actor_uid,
            createdAt=utc_now(),
        )
        self.knowledge_collections.setdefault(tenant_id, {})[cid] = rec
        self.write_audit_log(tenant_id, actor_uid, "knowledge_collection.created", "knowledge", cid)
        return rec

    def list_knowledge_collections(
        self, tenant_id: str, limit: int = 50
    ) -> List[KnowledgeCollectionRecord]:
        items = list(self.knowledge_collections.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_knowledge_collection(
        self, tenant_id: str, collection_id: str
    ) -> Optional[KnowledgeCollectionRecord]:
        return self.knowledge_collections.get(tenant_id, {}).get(collection_id)

    def delete_knowledge_collection(
        self, tenant_id: str, actor_uid: str, collection_id: str
    ) -> bool:
        bucket = self.knowledge_collections.get(tenant_id, {})
        if collection_id not in bucket:
            return False
        del bucket[collection_id]
        self.knowledge_chunks.get(tenant_id, {}).pop(collection_id, None)
        self.write_audit_log(tenant_id, actor_uid, "knowledge_collection.deleted", "knowledge", collection_id)
        return True

    def store_knowledge_chunks(
        self,
        tenant_id: str,
        collection_id: str,
        document_id: str,
        document_meta: Dict[str, Any],
        chunks: List[KnowledgeChunkRecord],
    ) -> int:
        self.knowledge_chunks.setdefault(tenant_id, {}).setdefault(collection_id, []).extend(chunks)
        col = self.knowledge_collections.get(tenant_id, {}).get(collection_id)
        if col:
            self.knowledge_collections[tenant_id][collection_id] = col.model_copy(
                update={
                    "documents_count": col.documents_count + 1,
                    "chunks_count": col.chunks_count + len(chunks),
                }
            )
        return len(chunks)

    def vector_search_chunks(
        self,
        tenant_id: str,
        collection_id: str,
        query_vector: List[float],
        *,
        top_k: int = 5,
    ) -> List[VectorSearchHit]:
        chunks = self.knowledge_chunks.get(tenant_id, {}).get(collection_id, [])
        scored = [
            (round(cosine_similarity(query_vector, c.embedding), 4), c)
            for c in chunks
        ]
        scored.sort(key=lambda item: item[0], reverse=True)
        hits: List[VectorSearchHit] = []
        for idx, (sim, c) in enumerate(scored[:top_k], start=1):
            hits.append(
                VectorSearchHit(
                    citationIndex=idx,
                    chunkId=c.chunk_id,
                    documentId=c.document_id,
                    documentTitle=c.document_title,
                    fileName=c.file_name,
                    storagePath=c.storage_path,
                    chunkIndex=c.chunk_index,
                    similarityScore=sim,
                    tokenEstimate=c.token_estimate,
                    text=c.text,
                )
            )
        return hits

    # --- Phase 11 Prompt Studio ---

    def create_prompt(
        self, tenant_id: str, actor_uid: str, req: PromptCreateRequest
    ) -> Tuple[PromptRecord, PromptVersionRecord]:
        pid = f"prmpt_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        vars_detected = req.variables or extract_prompt_variables(req.template)
        prompt = PromptRecord(
            promptId=pid,
            tenantId=tenant_id,
            name=req.name.strip(),
            description=req.description.strip(),
            activeVersion=1,
            latestVersion=1,
            applicationId=req.application_id,
            agentId=req.agent_id,
            tags=req.tags,
            createdBy=actor_uid,
            createdAt=now,
            updatedAt=now,
        )
        ver = PromptVersionRecord(
            promptId=pid,
            version=1,
            template=req.template,
            systemPrompt=req.system_prompt,
            variables=vars_detected,
            changeNote="Initial version",
            createdBy=actor_uid,
            createdAt=now,
        )
        self.prompts.setdefault(tenant_id, {})[pid] = prompt
        self.prompt_versions.setdefault(tenant_id, {}).setdefault(pid, {})[1] = ver
        self.write_audit_log(tenant_id, actor_uid, "prompt.created", "prompt", pid)
        return prompt, ver

    def list_prompts(self, tenant_id: str, limit: int = 50) -> List[PromptRecord]:
        items = list(self.prompts.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.updated_at, reverse=True)
        return items[:limit]

    def get_prompt(self, tenant_id: str, prompt_id: str) -> Optional[PromptRecord]:
        return self.prompts.get(tenant_id, {}).get(prompt_id)

    def list_prompt_versions(
        self, tenant_id: str, prompt_id: str, limit: int = 50
    ) -> List[PromptVersionRecord]:
        vers = list(self.prompt_versions.get(tenant_id, {}).get(prompt_id, {}).values())
        vers.sort(key=lambda x: x.version, reverse=True)
        return vers[:limit]

    def add_prompt_version(
        self,
        tenant_id: str,
        actor_uid: str,
        prompt_id: str,
        req: PromptVersionCreateRequest,
    ) -> Optional[Tuple[PromptRecord, PromptVersionRecord]]:
        existing = self.prompts.get(tenant_id, {}).get(prompt_id)
        if existing is None:
            return None
        next_ver = existing.latest_version + 1
        now = utc_now()
        vars_detected = req.variables or extract_prompt_variables(req.template)
        ver = PromptVersionRecord(
            promptId=prompt_id,
            version=next_ver,
            template=req.template,
            systemPrompt=req.system_prompt,
            variables=vars_detected,
            changeNote=req.change_note.strip(),
            createdBy=actor_uid,
            createdAt=now,
        )
        updated = existing.model_copy(
            update={"active_version": next_ver, "latest_version": next_ver, "updated_at": now}
        )
        self.prompts[tenant_id][prompt_id] = updated
        self.prompt_versions.setdefault(tenant_id, {}).setdefault(prompt_id, {})[next_ver] = ver
        self.write_audit_log(tenant_id, actor_uid, "prompt.version.created", "prompt", prompt_id)
        return updated, ver

    def rollback_prompt(
        self, tenant_id: str, actor_uid: str, prompt_id: str, target_version: int
    ) -> Optional[PromptRecord]:
        existing = self.prompts.get(tenant_id, {}).get(prompt_id)
        if existing is None:
            return None
        if target_version not in self.prompt_versions.get(tenant_id, {}).get(prompt_id, {}):
            return None
        updated = existing.model_copy(
            update={"active_version": target_version, "updated_at": utc_now()}
        )
        self.prompts[tenant_id][prompt_id] = updated
        self.write_audit_log(tenant_id, actor_uid, "prompt.rolled_back", "prompt", prompt_id)
        return updated

    # --- Phase 12 Agents & Multi-Agent Pipelines ---

    def create_agent(
        self, tenant_id: str, actor_uid: str, req: AgentCreateRequest
    ) -> AgentRecord:
        aid = f"agt_{uuid.uuid4().hex[:14]}"
        rec = AgentRecord(
            agentId=aid,
            tenantId=tenant_id,
            name=req.name.strip(),
            roleDescription=req.role_description.strip(),
            preferredModelOrAlias=req.preferred_model_or_alias.strip() or "auto",
            routingProfile=req.routing_profile,
            systemPrompt=req.system_prompt,
            allowedTools=req.allowed_tools,
            allowedModels=req.allowed_models,
            monthlyBudgetUsd=req.monthly_budget_usd,
            rateLimitRpm=req.rate_limit_rpm,
            createdBy=actor_uid,
            createdAt=utc_now(),
        )
        self.agents.setdefault(tenant_id, {})[aid] = rec
        self.write_audit_log(tenant_id, actor_uid, "agent.created", "agent", aid)
        return rec

    def list_agents(self, tenant_id: str, limit: int = 50) -> List[AgentRecord]:
        items = list(self.agents.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_agent(self, tenant_id: str, agent_id: str) -> Optional[AgentRecord]:
        return self.agents.get(tenant_id, {}).get(agent_id)

    def delete_agent(self, tenant_id: str, actor_uid: str, agent_id: str) -> bool:
        bucket = self.agents.get(tenant_id, {})
        if agent_id not in bucket:
            return False
        del bucket[agent_id]
        self.write_audit_log(tenant_id, actor_uid, "agent.deleted", "agent", agent_id)
        return True

    def create_pipeline(
        self, tenant_id: str, actor_uid: str, req: PipelineCreateRequest
    ) -> PipelineRecord:
        pid = f"pipe_{uuid.uuid4().hex[:14]}"
        rec = PipelineRecord(
            pipelineId=pid,
            tenantId=tenant_id,
            name=req.name.strip(),
            description=req.description.strip(),
            topology=req.topology,
            steps=req.steps,
            maxConcurrency=req.max_concurrency,
            createdBy=actor_uid,
            createdAt=utc_now(),
        )
        self.pipelines.setdefault(tenant_id, {})[pid] = rec
        self.write_audit_log(tenant_id, actor_uid, "pipeline.created", "pipeline", pid)
        return rec

    def list_pipelines(self, tenant_id: str, limit: int = 50) -> List[PipelineRecord]:
        items = list(self.pipelines.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items[:limit]

    def get_pipeline(self, tenant_id: str, pipeline_id: str) -> Optional[PipelineRecord]:
        return self.pipelines.get(tenant_id, {}).get(pipeline_id)

    def save_pipeline_execution(
        self, tenant_id: str, record: PipelineExecutionRecord
    ) -> PipelineExecutionRecord:
        self.pipeline_executions.setdefault(tenant_id, {})[record.execution_id] = record
        return record

    def list_pipeline_executions(
        self, tenant_id: str, limit: int = 50
    ) -> List[PipelineExecutionRecord]:
        items = list(self.pipeline_executions.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.updated_at, reverse=True)
        return items[:limit]

    def get_pipeline_execution(
        self, tenant_id: str, execution_id: str
    ) -> Optional[PipelineExecutionRecord]:
        return self.pipeline_executions.get(tenant_id, {}).get(execution_id)

    # --- Phase 13 Governance & PII Policies ---

    def get_governance_policy(self, tenant_id: str) -> GovernancePolicyRecord:
        existing = self.governance_policies.get(tenant_id)
        if existing is not None:
            return existing
        return GovernancePolicyRecord(tenantId=tenant_id)

    def upsert_governance_policy(
        self, tenant_id: str, actor_uid: str, req: GovernancePolicyUpdateRequest
    ) -> GovernancePolicyRecord:
        rec = GovernancePolicyRecord(
            tenantId=tenant_id,
            piiRedactionEnabled=req.pii_redaction_enabled,
            redactBeforeProvider=req.redact_before_provider,
            redactInTelemetry=req.redact_in_telemetry,
            capturePromptsInTelemetry=req.capture_prompts_in_telemetry,
            redactCategories=req.redact_categories,
            allowedRegions=req.allowed_regions,
            dataRetentionDays=req.data_retention_days,
            updatedBy=actor_uid,
            updatedAt=utc_now(),
        )
        self.governance_policies[tenant_id] = rec
        self.write_audit_log(tenant_id, actor_uid, "governance.policy.updated", "governance", "policy")
        return rec

    # --- Phase 15 WYRES & Multi-Destination OTLP Integrations ---

    def upsert_integration(
        self, tenant_id: str, actor_uid: str, record: ObservabilityIntegrationRecord
    ) -> ObservabilityIntegrationRecord:
        self.integrations.setdefault(tenant_id, {})[record.integration_id] = record
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "integration.upserted",
            "integration",
            record.integration_id,
            {"destinationType": record.destination_type, "enabled": record.enabled},
        )
        return record

    def list_integrations(
        self, tenant_id: str, limit: int = 50
    ) -> List[ObservabilityIntegrationRecord]:
        items = list(self.integrations.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.updated_at, reverse=True)
        return items[:limit]

    def get_integration(
        self, tenant_id: str, integration_id: str
    ) -> Optional[ObservabilityIntegrationRecord]:
        return self.integrations.get(tenant_id, {}).get(integration_id)

    def delete_integration(
        self, tenant_id: str, actor_uid: str, integration_id: str
    ) -> Optional[ObservabilityIntegrationRecord]:
        bucket = self.integrations.get(tenant_id, {})
        existing = bucket.pop(integration_id, None)
        if existing is None:
            return None
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "integration.deleted",
            "integration",
            integration_id,
            {"destinationType": existing.destination_type},
        )
        return existing

    def record_integration_delivery(
        self,
        tenant_id: str,
        integration_id: str,
        *,
        delivered_delta: int = 0,
        failed_delta: int = 0,
        dropped_delta: int = 0,
        status: Optional[str] = None,
        last_error: Optional[str] = None,
        clear_error: bool = False,
    ) -> Optional[ObservabilityIntegrationRecord]:
        existing = self.integrations.get(tenant_id, {}).get(integration_id)
        if existing is None:
            return None
        now = utc_now()
        upd: Dict[str, Any] = {
            "delivered_spans_count": existing.delivered_spans_count + delivered_delta,
            "failed_exports_count": existing.failed_exports_count + failed_delta,
            "dropped_overflow_count": existing.dropped_overflow_count + dropped_delta,
            "updated_at": now,
        }
        if delivered_delta > 0:
            upd["last_delivery_at"] = now
        if status is not None:
            upd["status"] = status
        if clear_error:
            upd["last_error"] = None
        elif last_error is not None:
            upd["last_error"] = last_error
        updated = existing.model_copy(update=upd)
        self.integrations[tenant_id][integration_id] = updated
        return updated

    # --- Central MCP Tool Gateway ---

    def upsert_mcp_server(
        self, tenant_id: str, actor_uid: str, record: McpServerRecord
    ) -> McpServerRecord:
        self.mcp_servers.setdefault(tenant_id, {})[record.server_id] = record
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "mcp_server.upserted",
            "mcp_server",
            record.server_id,
            {"name": record.name, "endpointUrl": record.endpoint_url},
        )
        return record

    def list_mcp_servers(self, tenant_id: str, limit: int = 50) -> List[McpServerRecord]:
        items = list(self.mcp_servers.get(tenant_id, {}).values())
        items.sort(key=lambda x: x.updated_at, reverse=True)
        return items[:limit]

    def get_mcp_server(self, tenant_id: str, server_id: str) -> Optional[McpServerRecord]:
        return self.mcp_servers.get(tenant_id, {}).get(server_id)

    def delete_mcp_server(
        self, tenant_id: str, actor_uid: str, server_id: str
    ) -> Optional[McpServerRecord]:
        bucket = self.mcp_servers.get(tenant_id, {})
        existing = bucket.pop(server_id, None)
        if existing is None:
            return None
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "mcp_server.deleted",
            "mcp_server",
            server_id,
            {"name": existing.name},
        )
        return existing

    def record_mcp_invocation(
        self,
        tenant_id: str,
        server_id: str,
        *,
        discovered_tools: Optional[List[McpToolDescriptor]] = None,
        increment_invocations: bool = False,
    ) -> Optional[McpServerRecord]:
        existing = self.mcp_servers.get(tenant_id, {}).get(server_id)
        if existing is None:
            return None
        upd: Dict[str, Any] = {"updated_at": utc_now()}
        if discovered_tools is not None:
            upd["discovered_tools"] = discovered_tools
        if increment_invocations:
            upd["invocations_count"] = existing.invocations_count + 1
        updated = existing.model_copy(update=upd)
        self.mcp_servers[tenant_id][server_id] = updated
        return updated

