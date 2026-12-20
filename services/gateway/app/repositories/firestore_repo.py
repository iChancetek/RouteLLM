"""Exclusive Firebase Cloud Firestore implementation of RouteLLMRepository."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import re
import uuid
from typing import Any, Dict, List, Optional, Tuple

from google.cloud import firestore
from google.cloud.firestore_v1.base_vector_query import DistanceMeasure
from google.cloud.firestore_v1.vector import Vector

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


def _clamp_limit(limit: int, max_limit: int = 100) -> int:
    return max(1, min(limit, max_limit))


class FirestoreRouteLLMRepository(RouteLLMRepository):
    """Production repository using Cloud Firestore as the sole application database."""

    def __init__(self, db: firestore.Client) -> None:
        self._db = db

    def _tenant_ref(self, tenant_id: str):
        return self._db.collection("tenants").document(tenant_id)

    def _safe_count(self, query) -> int:
        agg = query.count().get()
        if agg and agg[0]:
            return int(agg[0][0].value)
        return 0

    def bootstrap_user(self, user: AuthenticatedUser) -> BootstrapResponse:
        personal_tenant_id = f"personal_{user.uid}"
        user_ref = self._db.collection("users").document(user.uid)
        tenant_ref = self._tenant_ref(personal_tenant_id)
        member_ref = tenant_ref.collection("members").document(user.uid)
        user_mem_ref = user_ref.collection("memberships").document(personal_tenant_id)

        now = utc_now()
        display_label = user.display_name or (user.email.split("@")[0] if user.email else "Personal")

        @firestore.transactional
        def _txn(transaction):
            tenant_snap = tenant_ref.get(transaction=transaction)
            created = False

            user_payload = {
                "uid": user.uid,
                "email": user.email,
                "displayName": user.display_name,
                "emailVerified": user.email_verified,
                "updatedAt": now,
            }
            user_snap = user_ref.get(transaction=transaction)
            if not user_snap.exists:
                user_payload["createdAt"] = now
                user_payload["defaultTenantId"] = personal_tenant_id
            transaction.set(user_ref, user_payload, merge=True)

            if not tenant_snap.exists:
                created = True
                tenant_doc = TenantRecord(
                    tenantId=personal_tenant_id,
                    type=TenantType.PERSONAL,
                    name=f"{display_label}'s Workspace",
                    slug=_slugify(f"personal-{display_label}"),
                    ownerUid=user.uid,
                    plan="starter",
                    status="active",
                    createdAt=now,
                    updatedAt=now,
                )
                member_doc = TenantMemberRecord(
                    uid=user.uid,
                    tenantId=personal_tenant_id,
                    email=user.email,
                    displayName=user.display_name,
                    role=TenantRole.OWNER,
                    status=MemberStatus.ACTIVE,
                    joinedAt=now,
                )
                membership_summary = UserMembershipSummary(
                    tenantId=personal_tenant_id,
                    tenantName=tenant_doc.name,
                    tenantType=TenantType.PERSONAL,
                    role=TenantRole.OWNER,
                    status=MemberStatus.ACTIVE,
                )
                transaction.set(tenant_ref, tenant_doc.model_dump(by_alias=True))
                transaction.set(member_ref, member_doc.model_dump(by_alias=True))
                transaction.set(user_mem_ref, membership_summary.model_dump(by_alias=True))
                return tenant_doc, created

            return TenantRecord.model_validate(tenant_snap.to_dict()), created

        tenant_record, created_personal = _txn(self._db.transaction())

        if created_personal:
            self.write_audit_log(
                tenant_id=personal_tenant_id,
                actor_uid=user.uid,
                action="tenant.personal.bootstrapped",
                resource_type="tenant",
                resource_id=personal_tenant_id,
            )

        memberships = self.list_user_memberships(user.uid)
        return BootstrapResponse(
            uid=user.uid,
            personalTenant=tenant_record,
            memberships=memberships,
            createdPersonalTenant=created_personal,
        )

    def get_tenant(self, tenant_id: str) -> Optional[TenantRecord]:
        snap = self._tenant_ref(tenant_id).get()
        if not snap.exists:
            return None
        return TenantRecord.model_validate(snap.to_dict())

    def list_user_memberships(self, uid: str) -> List[UserMembershipSummary]:
        docs = (
            self._db.collection("users")
            .document(uid)
            .collection("memberships")
            .limit(100)
            .stream()
        )
        return [
            UserMembershipSummary.model_validate(d.to_dict())
            for d in docs
            if d.to_dict()
        ]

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

        batch = self._db.batch()
        t_ref = self._tenant_ref(tenant_id)
        batch.set(t_ref, tenant.model_dump(by_alias=True))
        batch.set(t_ref.collection("members").document(owner.uid), member.model_dump(by_alias=True))
        batch.set(
            self._db.collection("users")
            .document(owner.uid)
            .collection("memberships")
            .document(tenant_id),
            summary.model_dump(by_alias=True),
        )
        batch.commit()

        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=owner.uid,
            action="tenant.organization.created",
            resource_type="tenant",
            resource_id=tenant_id,
            metadata={"name": tenant.name},
        )
        return tenant

    def get_member(self, tenant_id: str, uid: str) -> Optional[TenantMemberRecord]:
        snap = self._tenant_ref(tenant_id).collection("members").document(uid).get()
        if not snap.exists:
            return None
        return TenantMemberRecord.model_validate(snap.to_dict())

    def list_members(self, tenant_id: str, limit: int = 50) -> List[TenantMemberRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("members")
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [TenantMemberRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def add_member(
        self, tenant_id: str, actor_uid: str, req: MemberAddRequest
    ) -> TenantMemberRecord:
        tenant = self.get_tenant(tenant_id)
        if tenant is None:
            raise ValueError("Tenant does not exist.")
        if tenant.type == TenantType.PERSONAL:
            raise ValueError("Cannot add additional members to a private personal tenant.")

        now = utc_now()
        member = TenantMemberRecord(
            uid=req.uid,
            tenantId=tenant_id,
            email=req.email,
            displayName=req.display_name,
            role=req.role,
            customPermissions=req.custom_permissions,
            status=MemberStatus.ACTIVE,
            joinedAt=now,
            invitedBy=actor_uid,
        )
        summary = UserMembershipSummary(
            tenantId=tenant_id,
            tenantName=tenant.name,
            tenantType=tenant.type,
            role=req.role,
            status=MemberStatus.ACTIVE,
        )

        batch = self._db.batch()
        batch.set(
            self._tenant_ref(tenant_id).collection("members").document(req.uid),
            member.model_dump(by_alias=True),
        )
        batch.set(
            self._db.collection("users")
            .document(req.uid)
            .collection("memberships")
            .document(tenant_id),
            summary.model_dump(by_alias=True),
        )
        batch.commit()

        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="member.added",
            resource_type="member",
            resource_id=req.uid,
            metadata={"role": req.role.value},
        )
        return member

    def update_member(
        self, tenant_id: str, actor_uid: str, member_uid: str, req: MemberRoleUpdateRequest
    ) -> Optional[TenantMemberRecord]:
        ref = self._tenant_ref(tenant_id).collection("members").document(member_uid)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = TenantMemberRecord.model_validate(snap.to_dict())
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
        tenant = self.get_tenant(tenant_id)
        summary = UserMembershipSummary(
            tenantId=tenant_id,
            tenantName=tenant.name if tenant else tenant_id,
            tenantType=tenant.type if tenant else TenantType.ORGANIZATION,
            role=updated.role,
            status=updated.status,
        )
        batch = self._db.batch()
        batch.set(ref, updated.model_dump(by_alias=True))
        batch.set(
            self._db.collection("users")
            .document(member_uid)
            .collection("memberships")
            .document(tenant_id),
            summary.model_dump(by_alias=True),
        )
        batch.commit()

        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="member.updated",
            resource_type="member",
            resource_id=member_uid,
            metadata={"role": updated.role.value, "status": updated.status.value},
        )
        return updated

    # --- Projects ---

    def list_projects(self, tenant_id: str, limit: int = 50) -> List[ProjectRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("projects")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [ProjectRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def create_project(
        self, tenant_id: str, actor_uid: str, req: ProjectCreateRequest
    ) -> ProjectRecord:
        project_id = f"proj_{uuid.uuid4().hex[:14]}"
        record = ProjectRecord(
            projectId=project_id,
            tenantId=tenant_id,
            name=req.name.strip(),
            description=req.description.strip(),
            environment=req.environment,
            createdBy=actor_uid,
            createdAt=utc_now(),
        )
        self._tenant_ref(tenant_id).collection("projects").document(project_id).set(
            record.model_dump(by_alias=True)
        )
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="project.created",
            resource_type="project",
            resource_id=project_id,
            metadata={"name": record.name},
        )
        return record

    def delete_project(self, tenant_id: str, actor_uid: str, project_id: str) -> bool:
        ref = self._tenant_ref(tenant_id).collection("projects").document(project_id)
        if not ref.get().exists:
            return False
        ref.delete()
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="project.deleted",
            resource_type="project",
            resource_id=project_id,
        )
        return True

    # --- Applications ---

    def list_applications(self, tenant_id: str, limit: int = 200) -> List[ApplicationRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("applications")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit, max_limit=500))
            .stream()
        )
        return [ApplicationRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_application(
        self, tenant_id: str, application_id: str
    ) -> Optional[ApplicationRecord]:
        snap = (
            self._tenant_ref(tenant_id)
            .collection("applications")
            .document(application_id)
            .get()
        )
        if not snap.exists:
            return None
        return ApplicationRecord.model_validate(snap.to_dict())

    def create_application(
        self, tenant_id: str, actor_uid: str, req: ApplicationCreateRequest
    ) -> ApplicationRecord:
        app_id = f"app_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        record = ApplicationRecord(
            applicationId=app_id,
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
        self._tenant_ref(tenant_id).collection("applications").document(app_id).set(
            record.model_dump(by_alias=True)
        )
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="application.created",
            resource_type="application",
            resource_id=app_id,
            metadata={"name": record.name, "slug": record.slug},
        )
        return record

    def update_application(
        self,
        tenant_id: str,
        actor_uid: str,
        application_id: str,
        req: ApplicationUpdateRequest,
    ) -> Optional[ApplicationRecord]:
        ref = self._tenant_ref(tenant_id).collection("applications").document(application_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = ApplicationRecord.model_validate(snap.to_dict())
        patch = req.model_dump(exclude_none=True)
        patch["updated_at"] = utc_now()
        updated = existing.model_copy(update=patch)
        ref.set(updated.model_dump(by_alias=True))
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="application.updated",
            resource_type="application",
            resource_id=application_id,
            metadata={"fields": list(req.model_dump(exclude_none=True).keys())},
        )
        return updated

    def delete_application(
        self, tenant_id: str, actor_uid: str, application_id: str
    ) -> bool:
        ref = self._tenant_ref(tenant_id).collection("applications").document(application_id)
        if not ref.get().exists:
            return False
        ref.delete()
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="application.deleted",
            resource_type="application",
            resource_id=application_id,
        )
        return True

    # --- API Keys ---

    def list_api_keys(self, tenant_id: str, limit: int = 50) -> List[ApiKeyRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("apiKeys")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit, max_limit=200))
            .stream()
        )
        now = utc_now()
        results: List[ApiKeyRecord] = []
        for d in docs:
            raw = d.to_dict()
            if not raw:
                continue
            rec = ApiKeyRecord.model_validate(raw)
            if rec.status == "active" and rec.expires_at is not None:
                exp = rec.expires_at if rec.expires_at.tzinfo else rec.expires_at.replace(tzinfo=timezone.utc)
                if exp <= now:
                    rec = rec.model_copy(update={"status": "expired"})
            results.append(rec)
        return results

    def create_api_key(
        self,
        tenant_id: str,
        actor_uid: str,
        req: ApiKeyCreateRequest,
        key_prefix: str,
        key_hash: str,
    ) -> ApiKeyRecord:
        key_id = f"key_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        expires_at = (
            now + timedelta(days=int(req.expires_in_days))
            if req.expires_in_days is not None
            else None
        )
        record = ApiKeyRecord(
            keyId=key_id,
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

        # Store metadata under tenant + O(1) lookup index under apiKeyLookup/{keyHash}.
        # Raw secret key is NEVER persisted in Firestore.
        stored_doc = record.model_dump(by_alias=True)
        stored_doc["keyHash"] = key_hash

        lookup_doc = {
            "keyId": key_id,
            "tenantId": tenant_id,
            "status": "active",
            "expiresAt": expires_at,
            "createdAt": now,
        }

        batch = self._db.batch()
        batch.set(self._tenant_ref(tenant_id).collection("apiKeys").document(key_id), stored_doc)
        batch.set(self._db.collection("apiKeyLookup").document(key_hash), lookup_doc)
        batch.commit()

        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="api_key.created",
            resource_type="api_key",
            resource_id=key_id,
            metadata={"label": record.label, "prefix": key_prefix, "expiresInDays": req.expires_in_days},
        )
        return record

    def revoke_api_key(
        self, tenant_id: str, actor_uid: str, key_id: str
    ) -> Optional[ApiKeyRecord]:
        ref = self._tenant_ref(tenant_id).collection("apiKeys").document(key_id)
        snap = ref.get()
        if not snap.exists:
            return None
        raw = snap.to_dict() or {}
        key_hash = raw.get("keyHash")
        now = utc_now()

        batch = self._db.batch()
        batch.update(ref, {"status": "revoked", "revokedAt": now})
        if key_hash:
            batch.set(
                self._db.collection("apiKeyLookup").document(key_hash),
                {"status": "revoked", "revokedAt": now},
                merge=True,
            )
        batch.commit()

        raw["status"] = "revoked"
        raw["revokedAt"] = now
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="api_key.revoked",
            resource_type="api_key",
            resource_id=key_id,
        )
        return ApiKeyRecord.model_validate(raw)

    def rotate_api_key(
        self,
        tenant_id: str,
        actor_uid: str,
        key_id: str,
        req: ApiKeyRotateRequest,
        new_key_prefix: str,
        new_key_hash: str,
    ) -> Optional[ApiKeyRecord]:
        old_ref = self._tenant_ref(tenant_id).collection("apiKeys").document(key_id)
        old_snap = old_ref.get()
        if not old_snap.exists:
            return None
        old_raw = old_snap.to_dict() or {}
        old_rec = ApiKeyRecord.model_validate(old_raw)
        old_kh = old_raw.get("keyHash")

        now = utc_now()
        new_key_id = f"key_{uuid.uuid4().hex[:14]}"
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
            "newKeyId": new_key_id,
            "policy": policy_label,
        }
        new_history = list(old_rec.rotation_history) + [rotation_entry]

        new_rec = ApiKeyRecord(
            keyId=new_key_id,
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

        batch = self._db.batch()
        batch.set(
            self._tenant_ref(tenant_id).collection("apiKeys").document(new_key_id),
            new_stored,
        )
        batch.set(
            self._db.collection("apiKeyLookup").document(new_key_hash),
            {
                "keyId": new_key_id,
                "tenantId": tenant_id,
                "status": "active",
                "expiresAt": new_expires_at,
                "createdAt": now,
            },
        )
        if req.invalidate_previous_immediately:
            batch.update(
                old_ref,
                {
                    "status": "revoked",
                    "revokedAt": now,
                    "rotatedToKeyId": new_key_id,
                    "rotationHistory": new_history,
                },
            )
            if old_kh:
                batch.set(
                    self._db.collection("apiKeyLookup").document(old_kh),
                    {"status": "revoked", "revokedAt": now},
                    merge=True,
                )
        else:
            grace_until = now + timedelta(minutes=int(req.grace_period_minutes or 60))
            batch.update(
                old_ref,
                {
                    "expiresAt": grace_until,
                    "rotatedToKeyId": new_key_id,
                    "rotationHistory": new_history,
                },
            )
            if old_kh:
                batch.set(
                    self._db.collection("apiKeyLookup").document(old_kh),
                    {"expiresAt": grace_until},
                    merge=True,
                )
        batch.commit()

        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="api_key.rotated",
            resource_type="api_key",
            resource_id=new_key_id,
            metadata={"previousKeyId": key_id, "policy": policy_label},
        )
        return new_rec

    def delete_api_key(self, tenant_id: str, actor_uid: str, key_id: str) -> str:
        ref = self._tenant_ref(tenant_id).collection("apiKeys").document(key_id)
        snap = ref.get()
        if not snap.exists:
            return "not_found"
        raw = snap.to_dict() or {}
        rec = ApiKeyRecord.model_validate(raw)
        now = utc_now()
        exp = rec.expires_at
        is_expired = False
        if exp is not None:
            exp_utc = exp if exp.tzinfo else exp.replace(tzinfo=timezone.utc)
            is_expired = exp_utc <= now
        if rec.status == "active" and not is_expired:
            return "active_must_revoke"

        batch = self._db.batch()
        batch.delete(ref)
        kh = raw.get("keyHash")
        if kh:
            batch.delete(self._db.collection("apiKeyLookup").document(kh))
        batch.commit()

        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="api_key.deleted",
            resource_type="api_key",
            resource_id=key_id,
        )
        return "deleted"

    def resolve_api_key_by_hash(self, key_hash: str) -> Optional[ApiKeyContext]:
        lookup_snap = self._db.collection("apiKeyLookup").document(key_hash).get()
        if not lookup_snap.exists:
            return None
        lookup = lookup_snap.to_dict() or {}
        if lookup.get("status") != "active":
            return None

        tenant_id = lookup.get("tenantId")
        key_id = lookup.get("keyId")
        if not tenant_id or not key_id:
            return None

        key_ref = self._tenant_ref(tenant_id).collection("apiKeys").document(key_id)
        key_snap = key_ref.get()
        if not key_snap.exists:
            return None
        key_data = key_snap.to_dict() or {}
        if key_data.get("status") != "active":
            return None

        now = utc_now()
        exp = key_data.get("expiresAt")
        if isinstance(exp, str):
            exp = datetime.fromisoformat(exp.replace("Z", "+00:00"))
        if isinstance(exp, datetime):
            exp_utc = exp if exp.tzinfo else exp.replace(tzinfo=timezone.utc)
            if exp_utc <= now:
                try:
                    key_ref.update({"status": "expired"})
                    self._db.collection("apiKeyLookup").document(key_hash).set(
                        {"status": "expired"}, merge=True
                    )
                except Exception:
                    pass
                return None

        # Record lastUsedAt and requestCount atomically without failing lookup if contended
        try:
            key_ref.update({"lastUsedAt": now, "requestCount": firestore.Increment(1)})
        except Exception:
            pass

        rec = ApiKeyRecord.model_validate(key_data)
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

    # --- Storage Files Metadata ---

    def list_files(self, tenant_id: str, limit: int = 50) -> List[FileMetadataRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("files")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [FileMetadataRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def register_file(
        self, tenant_id: str, actor_uid: str, req: FileRegistrationRequest
    ) -> FileMetadataRecord:
        file_id = f"file_{uuid.uuid4().hex[:14]}"
        storage_path = f"tenants/{tenant_id}/{req.category}/{file_id}/{req.file_name}"
        record = FileMetadataRecord(
            fileId=file_id,
            tenantId=tenant_id,
            category=req.category,
            fileName=req.file_name,
            storagePath=storage_path,
            contentType=req.content_type,
            sizeBytes=req.size_bytes,
            sha256=req.sha256,
            ownerUid=actor_uid,
            createdAt=utc_now(),
        )
        self._tenant_ref(tenant_id).collection("files").document(file_id).set(
            record.model_dump(by_alias=True)
        )
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="file.registered",
            resource_type="file",
            resource_id=file_id,
            metadata={"storagePath": storage_path, "sizeBytes": req.size_bytes},
        )
        return record

    def get_file(self, tenant_id: str, file_id: str) -> Optional[FileMetadataRecord]:
        snap = self._tenant_ref(tenant_id).collection("files").document(file_id).get()
        if not snap.exists:
            return None
        return FileMetadataRecord.model_validate(snap.to_dict())

    def delete_file(self, tenant_id: str, actor_uid: str, file_id: str) -> bool:
        ref = self._tenant_ref(tenant_id).collection("files").document(file_id)
        if not ref.get().exists:
            return False
        ref.delete()
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="file.deleted",
            resource_type="file",
            resource_id=file_id,
        )
        return True

    # --- Audit Logs & Real Overview ---

    def write_audit_log(
        self,
        tenant_id: str,
        actor_uid: str,
        action: str,
        resource_type: str,
        resource_id: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> AuditLogRecord:
        event_id = f"aud_{uuid.uuid4().hex[:16]}"
        record = AuditLogRecord(
            eventId=event_id,
            tenantId=tenant_id,
            actorUid=actor_uid,
            action=action,
            resourceType=resource_type,
            resourceId=resource_id,
            metadata=metadata or {},
            createdAt=utc_now(),
        )
        self._tenant_ref(tenant_id).collection("auditLogs").document(event_id).set(
            record.model_dump(by_alias=True)
        )
        return record

    def list_audit_logs(self, tenant_id: str, limit: int = 50) -> List[AuditLogRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("auditLogs")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [AuditLogRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_overview_metrics(
        self, tenant_id: str, role: TenantRole
    ) -> OverviewMetricsResponse:
        tenant = self.get_tenant(tenant_id)
        if tenant is None:
            raise ValueError("Tenant not found.")
        t_ref = self._tenant_ref(tenant_id)

        projects_count = self._safe_count(t_ref.collection("projects"))
        apps_count = self._safe_count(t_ref.collection("applications"))
        active_keys_count = self._safe_count(
            t_ref.collection("apiKeys").where(
                filter=firestore.FieldFilter("status", "==", "active")
            )
        )
        active_providers = self._safe_count(
            t_ref.collection("providers").where(
                filter=firestore.FieldFilter("enabled", "==", True)
            )
        )
        available_models = self._safe_count(t_ref.collection("modelConfigurations"))
        members_count = self._safe_count(t_ref.collection("members"))
        files_count = self._safe_count(t_ref.collection("files"))
        total_requests = self._safe_count(t_ref.collection("requests"))

        # Aggregate lifetime summary doc if present (never fabricated)
        agg_snap = t_ref.collection("usageAggregates").document("lifetime").get()
        agg = agg_snap.to_dict() if agg_snap.exists else {}
        lifetime_requests = int(agg.get("totalRequests", total_requests))
        succeeded_requests = int(agg.get("succeededRequests", 0))
        total_latency = float(agg.get("totalLatencyMs", 0.0))
        avg_latency = (
            round(total_latency / lifetime_requests, 2) if lifetime_requests > 0 and total_latency > 0 else None
        )
        success_rate = (
            round(succeeded_requests / lifetime_requests, 4) if lifetime_requests > 0 else None
        )
        est_cost = float(agg.get("estimatedCostUsd", 0.0))
        if est_cost == 0.0 and lifetime_requests > 0:
            recent_usage = self.list_usage_records(tenant_id, limit=250)
            est_cost = sum(float(u.estimated_cost_usd or 0.0) for u in recent_usage)

        return OverviewMetricsResponse(
            tenantId=tenant.tenant_id,
            tenantName=tenant.name,
            tenantType=tenant.type,
            role=role,
            totalRequests=lifetime_requests,
            activeProviders=active_providers,
            availableModels=available_models,
            totalTokens=int(agg.get("totalTokens", 0)),
            estimatedCostUsd=round(est_cost, 6),
            actualCostUsd=agg.get("actualCostUsd"),
            averageLatencyMs=avg_latency,
            successRate=success_rate,
            cacheHitRate=agg.get("cacheHitRate"),
            projectsCount=projects_count,
            applicationsCount=apps_count,
            activeApiKeysCount=active_keys_count,
            membersCount=members_count,
            filesCount=files_count,
            dataSource="firestore",
        )

    # --- Provider Connections & Model Registry ---

    def list_provider_connections(
        self, tenant_id: str, limit: int = 50, *, application_id: Optional[str] = None
    ) -> List[ProviderConnectionRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("providers")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(100 if application_id is not None else limit))
            .stream()
        )
        items = [
            ProviderConnectionRecord.model_validate(d.to_dict())
            for d in docs
            if d.to_dict()
        ]
        if application_id is not None:
            items = [c for c in items if c.application_id == application_id]
        return items[: _clamp_limit(limit)]

    def get_provider_connection(
        self, tenant_id: str, connection_id: str
    ) -> Optional[ProviderConnectionRecord]:
        snap = self._tenant_ref(tenant_id).collection("providers").document(connection_id).get()
        if not snap.exists:
            return None
        return ProviderConnectionRecord.model_validate(snap.to_dict())

    def create_provider_connection(
        self, tenant_id: str, actor_uid: str, record: ProviderConnectionRecord
    ) -> ProviderConnectionRecord:
        self._tenant_ref(tenant_id).collection("providers").document(record.connection_id).set(
            record.model_dump(by_alias=True)
        )
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="provider.connection.created",
            resource_type="provider",
            resource_id=record.connection_id,
            metadata={
                "servingProvider": record.serving_provider.value,
                "baseUrl": record.base_url,
            },
        )
        return record

    def update_provider_connection(
        self, tenant_id: str, actor_uid: str, connection_id: str, patch: Dict[str, Any]
    ) -> Optional[ProviderConnectionRecord]:
        ref = self._tenant_ref(tenant_id).collection("providers").document(connection_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = ProviderConnectionRecord.model_validate(snap.to_dict())
        now = utc_now()
        patch_with_ts = dict(patch)
        patch_with_ts["updated_at"] = now
        updated = existing.model_copy(update=patch_with_ts)
        ref.set(updated.model_dump(by_alias=True))
        if "application_id" in patch:
            dep_models = (
                self._tenant_ref(tenant_id)
                .collection("modelConfigurations")
                .where(filter=firestore.FieldFilter("connectionId", "==", connection_id))
                .limit(450)
                .stream()
            )
            batch = self._db.batch()
            count = 0
            for doc in dep_models:
                batch.update(
                    doc.reference,
                    {"applicationId": updated.application_id, "updatedAt": now},
                )
                count += 1
            if count > 0:
                batch.commit()
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="provider.connection.updated",
            resource_type="provider",
            resource_id=connection_id,
            metadata={"fields": list(patch.keys())},
        )
        return updated

    def delete_provider_connection(
        self, tenant_id: str, actor_uid: str, connection_id: str
    ) -> Optional[ProviderConnectionRecord]:
        ref = self._tenant_ref(tenant_id).collection("providers").document(connection_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = ProviderConnectionRecord.model_validate(snap.to_dict())

        # Cascade-delete dependent model registry entries in bounded batches
        dep_models = (
            self._tenant_ref(tenant_id)
            .collection("modelConfigurations")
            .where(filter=firestore.FieldFilter("connectionId", "==", connection_id))
            .limit(450)
            .stream()
        )
        batch = self._db.batch()
        batch.delete(ref)
        for doc in dep_models:
            batch.delete(doc.reference)
        batch.commit()

        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="provider.connection.deleted",
            resource_type="provider",
            resource_id=connection_id,
            metadata={"servingProvider": existing.serving_provider.value},
        )
        return existing

    def record_provider_health(
        self, tenant_id: str, connection_id: str, result: ProviderHealthCheckResult
    ) -> Optional[ProviderConnectionRecord]:
        ref = self._tenant_ref(tenant_id).collection("providers").document(connection_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = ProviderConnectionRecord.model_validate(snap.to_dict())
        updated = existing.model_copy(
            update={
                "health_status": result.status,
                "last_health_check_at": result.checked_at,
                "last_latency_ms": result.latency_ms,
                "last_error": result.error_message,
                "updated_at": utc_now(),
            }
        )
        ref.set(updated.model_dump(by_alias=True))
        return updated

    def upsert_discovered_models(
        self,
        tenant_id: str,
        actor_uid: str,
        connection: ProviderConnectionRecord,
        discovered: List[DiscoveredModel],
    ) -> List[ModelRegistryEntry]:
        now = utc_now()
        col = self._tenant_ref(tenant_id).collection("modelConfigurations")
        entries: List[ModelRegistryEntry] = []

        # Batch commits in chunks of 400 (Firestore batch limit is 500)
        for offset in range(0, len(discovered), 400):
            batch = self._db.batch()
            for item in discovered[offset : offset + 400]:
                entry_id = _model_entry_id(connection.connection_id, item.model_id)
                doc_ref = col.document(entry_id)
                existing_snap = doc_ref.get()
                existing_data = existing_snap.to_dict() if existing_snap.exists else {}

                existing_prov = MetadataProvenance(existing_data.get("pricingProvenance", "unknown"))
                if existing_prov == MetadataProvenance.ADMIN_VERIFIED:
                    in_price = existing_data.get("inputPricePerMillionUsd")
                    out_price = existing_data.get("outputPricePerMillionUsd")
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
                    in_price = existing_data.get("inputPricePerMillionUsd")
                    out_price = existing_data.get("outputPricePerMillionUsd")
                    pricing_prov = existing_prov
                entry = ModelRegistryEntry(
                    entryId=entry_id,
                    tenantId=tenant_id,
                    applicationId=connection.application_id,
                    connectionId=connection.connection_id,
                    connectionName=connection.name,
                    servingProvider=connection.serving_provider,
                    endpointUrl=connection.base_url,
                    modelId=item.model_id,
                    displayName=existing_data.get("displayName") or item.display_name,
                    modelFamily=item.model_family,
                    enabled=existing_data.get("enabled", True),
                    modalities=item.modalities,
                    contextWindow=item.context_window or existing_data.get("contextWindow"),
                    maxOutputTokens=item.max_output_tokens or existing_data.get("maxOutputTokens"),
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
                batch.set(doc_ref, entry.model_dump(by_alias=True))
                entries.append(entry)
            batch.commit()

        self._tenant_ref(tenant_id).collection("providers").document(
            connection.connection_id
        ).update(
            {
                "lastDiscoveryAt": now,
                "discoveredModelsCount": len(entries),
                "updatedAt": now,
            }
        )
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="provider.models.discovered",
            resource_type="provider",
            resource_id=connection.connection_id,
            metadata={"discoveredCount": len(entries)},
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
        query = self._tenant_ref(tenant_id).collection("modelConfigurations")
        if serving_provider is not None:
            query = query.where(
                filter=firestore.FieldFilter("servingProvider", "==", serving_provider.value)
            )
        if model_family is not None:
            query = query.where(
                filter=firestore.FieldFilter("modelFamily", "==", model_family.value)
            )
        if connection_id is not None:
            query = query.where(
                filter=firestore.FieldFilter("connectionId", "==", connection_id)
            )
        if enabled_only:
            query = query.where(filter=firestore.FieldFilter("enabled", "==", True))

        docs = query.limit(_clamp_limit(limit, max_limit=250)).stream()
        results = [
            self._enrich_model_pricing(ModelRegistryEntry.model_validate(d.to_dict()))
            for d in docs
            if d.to_dict()
        ]
        if modality:
            results = [m for m in results if modality in m.modalities]
        if application_id is not None:
            results = [m for m in results if m.application_id == application_id]
        return results

    def register_manual_model(
        self,
        tenant_id: str,
        actor_uid: str,
        connection: ProviderConnectionRecord,
        req: ManualModelRegisterRequest,
    ) -> ModelRegistryEntry:
        now = utc_now()
        entry_id = _model_entry_id(connection.connection_id, req.model_id)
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
            entryId=entry_id,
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
        self._tenant_ref(tenant_id).collection("modelConfigurations").document(entry_id).set(
            entry.model_dump(by_alias=True)
        )
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="model.registered_manual",
            resource_type="model",
            resource_id=entry_id,
            metadata={"modelId": req.model_id, "servingProvider": connection.serving_provider.value},
        )
        return entry

    def update_model_entry(
        self,
        tenant_id: str,
        actor_uid: str,
        entry_id: str,
        req: ModelEntryUpdateRequest,
    ) -> Optional[ModelRegistryEntry]:
        ref = self._tenant_ref(tenant_id).collection("modelConfigurations").document(entry_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = ModelRegistryEntry.model_validate(snap.to_dict())
        patch = req.model_dump(exclude_none=True)
        if "input_price_per_million_usd" in patch or "output_price_per_million_usd" in patch:
            patch["pricing_provenance"] = MetadataProvenance.ADMIN_VERIFIED
        patch["updated_at"] = utc_now()
        updated = existing.model_copy(update=patch)
        ref.set(updated.model_dump(by_alias=True))
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="model.updated",
            resource_type="model",
            resource_id=entry_id,
            metadata={"fields": list(req.model_dump(exclude_none=True).keys())},
        )
        return updated

    def delete_model_entry(self, tenant_id: str, actor_uid: str, entry_id: str) -> bool:
        ref = self._tenant_ref(tenant_id).collection("modelConfigurations").document(entry_id)
        if not ref.get().exists:
            return False
        ref.delete()
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="model.deleted",
            resource_type="model",
            resource_id=entry_id,
        )
        return True

    # --- Gateway Requests & Idempotent Usage Metering ---

    def record_gateway_execution(
        self,
        tenant_id: str,
        request_record: RequestExecutionRecord,
        usage_record: UsageMeteringRecord,
    ) -> None:
        t_ref = self._tenant_ref(tenant_id)
        req_ref = t_ref.collection("requests").document(request_record.request_id)
        usage_ref = t_ref.collection("usage").document(usage_record.usage_id)
        agg_ref = t_ref.collection("usageAggregates").document("lifetime")

        @firestore.transactional
        def _txn(transaction):
            # Idempotency guard: never double-count if same requestId was already metered
            if usage_ref.get(transaction=transaction).exists:
                return
            transaction.set(req_ref, request_record.model_dump(by_alias=True))
            transaction.set(usage_ref, usage_record.model_dump(by_alias=True))
            transaction.set(
                agg_ref,
                {
                    "totalRequests": firestore.Increment(1),
                    "succeededRequests": firestore.Increment(
                        1 if request_record.status == "succeeded" else 0
                    ),
                    "totalTokens": firestore.Increment(usage_record.total_tokens),
                    "estimatedCostUsd": firestore.Increment(
                        float(usage_record.estimated_cost_usd or 0.0)
                    ),
                    "totalLatencyMs": firestore.Increment(float(request_record.latency_ms)),
                    "updatedAt": utc_now(),
                },
                merge=True,
            )

        _txn(self._db.transaction())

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
        snap = self._tenant_ref(tenant_id).collection("requests").document(request_id).get()
        if not snap.exists:
            return None
        return self._enrich_request_cost(RequestExecutionRecord.model_validate(snap.to_dict()))

    def list_request_records(
        self, tenant_id: str, limit: int = 100
    ) -> List[RequestExecutionRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("requests")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit, max_limit=500))
            .stream()
        )
        return [
            self._enrich_request_cost(RequestExecutionRecord.model_validate(d.to_dict()))
            for d in docs
            if d.to_dict()
        ]

    def list_usage_records(
        self, tenant_id: str, limit: int = 100
    ) -> List[UsageMeteringRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("usage")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit, max_limit=500))
            .stream()
        )
        return [
            self._enrich_usage_cost(UsageMeteringRecord.model_validate(d.to_dict()))
            for d in docs
            if d.to_dict()
        ]

    def get_tenant_spent_usd(self, tenant_id: str) -> float:
        snap = self._tenant_ref(tenant_id).collection("usageAggregates").document("lifetime").get()
        if not snap.exists:
            return 0.0
        return float((snap.to_dict() or {}).get("estimatedCostUsd", 0.0))

    # --- Routing Policies ---

    def list_routing_policies(
        self, tenant_id: str, limit: int = 50
    ) -> List[RoutingPolicyRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("routingPolicies")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [RoutingPolicyRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_routing_policy(
        self, tenant_id: str, policy_id: str
    ) -> Optional[RoutingPolicyRecord]:
        snap = self._tenant_ref(tenant_id).collection("routingPolicies").document(policy_id).get()
        if not snap.exists:
            return None
        return RoutingPolicyRecord.model_validate(snap.to_dict())

    def create_routing_policy(
        self, tenant_id: str, actor_uid: str, req: RoutingPolicyCreateRequest
    ) -> RoutingPolicyRecord:
        policy_id = f"pol_{uuid.uuid4().hex[:14]}"
        now = utc_now()
        rec = RoutingPolicyRecord(
            policyId=policy_id,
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
        self._tenant_ref(tenant_id).collection("routingPolicies").document(policy_id).set(
            rec.model_dump(by_alias=True)
        )
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="routing_policy.created",
            resource_type="routing_policy",
            resource_id=policy_id,
            metadata={"name": rec.name},
        )
        return rec

    def update_routing_policy(
        self,
        tenant_id: str,
        actor_uid: str,
        policy_id: str,
        req: RoutingPolicyUpdateRequest,
    ) -> Optional[RoutingPolicyRecord]:
        ref = self._tenant_ref(tenant_id).collection("routingPolicies").document(policy_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = RoutingPolicyRecord.model_validate(snap.to_dict())
        patch = req.model_dump(exclude_none=True)
        patch["version"] = existing.version + 1
        patch["updated_at"] = utc_now()
        updated = existing.model_copy(update=patch)
        ref.set(updated.model_dump(by_alias=True))
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="routing_policy.updated",
            resource_type="routing_policy",
            resource_id=policy_id,
            metadata={"version": updated.version},
        )
        return updated

    def delete_routing_policy(
        self, tenant_id: str, actor_uid: str, policy_id: str
    ) -> bool:
        ref = self._tenant_ref(tenant_id).collection("routingPolicies").document(policy_id)
        if not ref.get().exists:
            return False
        ref.delete()
        self.write_audit_log(
            tenant_id=tenant_id,
            actor_uid=actor_uid,
            action="routing_policy.deleted",
            resource_type="routing_policy",
            resource_id=policy_id,
        )
        return True

    # --- Phase 6 Telemetry ---

    def record_telemetry_event(self, tenant_id: str, event: TelemetryEventRecord) -> None:
        self._tenant_ref(tenant_id).collection("telemetry").document(event.event_id).set(
            event.model_dump(by_alias=True)
        )

    def list_telemetry_events(
        self, tenant_id: str, limit: int = 200
    ) -> List[TelemetryEventRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("telemetry")
            .order_by("recordedAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit, max_limit=300))
            .stream()
        )
        return [TelemetryEventRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    # --- Phase 8 Compare, Benchmarks, Evaluations, Promotions, Conversations ---

    def save_comparison(
        self, tenant_id: str, record: ComparisonSessionRecord
    ) -> ComparisonSessionRecord:
        self._tenant_ref(tenant_id).collection("comparisons").document(record.comparison_id).set(
            record.model_dump(by_alias=True)
        )
        return record

    def list_comparisons(
        self, tenant_id: str, limit: int = 50
    ) -> List[ComparisonSessionRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("comparisons")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [ComparisonSessionRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_comparison(
        self, tenant_id: str, comparison_id: str
    ) -> Optional[ComparisonSessionRecord]:
        snap = self._tenant_ref(tenant_id).collection("comparisons").document(comparison_id).get()
        if not snap.exists:
            return None
        return ComparisonSessionRecord.model_validate(snap.to_dict())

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
        self._tenant_ref(tenant_id).collection("benchmarks").document(bid).set(
            rec.model_dump(by_alias=True)
        )
        self.write_audit_log(tenant_id, actor_uid, "benchmark.created", "benchmark", bid)
        return rec

    def list_benchmarks(self, tenant_id: str, limit: int = 50) -> List[BenchmarkRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("benchmarks")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [BenchmarkRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_benchmark(self, tenant_id: str, benchmark_id: str) -> Optional[BenchmarkRecord]:
        snap = self._tenant_ref(tenant_id).collection("benchmarks").document(benchmark_id).get()
        if not snap.exists:
            return None
        return BenchmarkRecord.model_validate(snap.to_dict())

    def delete_benchmark(self, tenant_id: str, actor_uid: str, benchmark_id: str) -> bool:
        ref = self._tenant_ref(tenant_id).collection("benchmarks").document(benchmark_id)
        if not ref.get().exists:
            return False
        ref.delete()
        self.write_audit_log(tenant_id, actor_uid, "benchmark.deleted", "benchmark", benchmark_id)
        return True

    def save_evaluation(
        self, tenant_id: str, record: EvaluationRunRecord
    ) -> EvaluationRunRecord:
        self._tenant_ref(tenant_id).collection("evaluations").document(record.evaluation_id).set(
            record.model_dump(by_alias=True)
        )
        return record

    def list_evaluations(
        self, tenant_id: str, limit: int = 50
    ) -> List[EvaluationRunRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("evaluations")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [EvaluationRunRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_evaluation(
        self, tenant_id: str, evaluation_id: str
    ) -> Optional[EvaluationRunRecord]:
        snap = self._tenant_ref(tenant_id).collection("evaluations").document(evaluation_id).get()
        if not snap.exists:
            return None
        return EvaluationRunRecord.model_validate(snap.to_dict())

    def add_evaluation_human_review(
        self,
        tenant_id: str,
        reviewer_uid: str,
        evaluation_id: str,
        req: HumanReviewRequest,
    ) -> Optional[EvaluationRunRecord]:
        ref = self._tenant_ref(tenant_id).collection("evaluations").document(evaluation_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = EvaluationRunRecord.model_validate(snap.to_dict())
        updated = existing.model_copy(
            update={
                "evaluation_method": "human_reviewed",
                "human_score": req.human_score,
                "human_notes": req.notes.strip(),
                "human_verdict": req.verdict,
                "reviewed_by": reviewer_uid,
            }
        )
        ref.set(updated.model_dump(by_alias=True))
        self.write_audit_log(
            tenant_id,
            reviewer_uid,
            "evaluation.human_reviewed",
            "evaluation",
            evaluation_id,
            {"verdict": req.verdict, "humanScore": req.human_score},
        )
        return updated

    def save_promotion(
        self, tenant_id: str, actor_uid: str, record: ModelPromotionRecord
    ) -> ModelPromotionRecord:
        self._tenant_ref(tenant_id).collection("promotions").document(record.promotion_id).set(
            record.model_dump(by_alias=True)
        )
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "model.promotion.created",
            "promotion",
            record.promotion_id,
            {"stage": record.stage, "candidateModel": record.candidate_model},
        )
        return record

    def list_promotions(
        self, tenant_id: str, limit: int = 50
    ) -> List[ModelPromotionRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("promotions")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [ModelPromotionRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_promotion(
        self, tenant_id: str, promotion_id: str
    ) -> Optional[ModelPromotionRecord]:
        snap = self._tenant_ref(tenant_id).collection("promotions").document(promotion_id).get()
        if not snap.exists:
            return None
        return ModelPromotionRecord.model_validate(snap.to_dict())

    def update_promotion(
        self, tenant_id: str, actor_uid: str, promotion_id: str, patch: Dict[str, Any]
    ) -> Optional[ModelPromotionRecord]:
        ref = self._tenant_ref(tenant_id).collection("promotions").document(promotion_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = ModelPromotionRecord.model_validate(snap.to_dict())
        upd = dict(patch)
        upd["updated_at"] = utc_now()
        updated = existing.model_copy(update=upd)
        ref.set(updated.model_dump(by_alias=True))
        self.write_audit_log(
            tenant_id,
            actor_uid,
            f"model.promotion.{updated.stage}",
            "promotion",
            promotion_id,
        )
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
        self._tenant_ref(tenant_id).collection("conversations").document(cid).set(
            rec.model_dump(by_alias=True)
        )
        return rec

    def list_conversations(
        self, tenant_id: str, owner_uid: str, *, include_all_for_admin: bool = False, limit: int = 50
    ) -> List[ConversationRecord]:
        query = self._tenant_ref(tenant_id).collection("conversations")
        if not include_all_for_admin:
            query = query.where(filter=firestore.FieldFilter("ownerUid", "==", owner_uid))
        docs = query.limit(_clamp_limit(limit)).stream()
        items = [ConversationRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]
        items.sort(key=lambda x: x.updated_at, reverse=True)
        return items

    def get_conversation(
        self, tenant_id: str, conversation_id: str
    ) -> Optional[ConversationRecord]:
        snap = self._tenant_ref(tenant_id).collection("conversations").document(conversation_id).get()
        if not snap.exists:
            return None
        return ConversationRecord.model_validate(snap.to_dict())

    def delete_conversation(
        self, tenant_id: str, actor_uid: str, conversation_id: str
    ) -> bool:
        ref = self._tenant_ref(tenant_id).collection("conversations").document(conversation_id)
        if not ref.get().exists:
            return False
        ref.delete()
        return True

    # --- Phase 9 Billing Ledger, Atomic Budgets & Semantic Cache ---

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
        self._tenant_ref(tenant_id).collection("billingLedger").document(eid).set(
            entry.model_dump(by_alias=True)
        )
        return entry

    def list_billing_ledger(
        self, tenant_id: str, limit: int = 100
    ) -> List[BillingLedgerEntry]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("billingLedger")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [BillingLedgerEntry.model_validate(d.to_dict()) for d in docs if d.to_dict()]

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
        self._tenant_ref(tenant_id).collection("budgets").document(bid).set(
            rec.model_dump(by_alias=True)
        )
        self.write_audit_log(tenant_id, actor_uid, "budget.created", "budget", bid)
        return rec

    def list_budgets(self, tenant_id: str, limit: int = 50) -> List[BudgetRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("budgets")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [BudgetRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def reserve_budget(
        self, tenant_id: str, budget_id: str, request_id: str, amount_usd: float
    ) -> BudgetRecord:
        t_ref = self._tenant_ref(tenant_id)
        b_ref = t_ref.collection("budgets").document(budget_id)
        r_ref = t_ref.collection("budgetReservations").document(f"{budget_id}__{request_id}")

        @firestore.transactional
        def _txn(transaction):
            b_snap = b_ref.get(transaction=transaction)
            if not b_snap.exists:
                raise KeyError("Budget not found.")
            budget = BudgetRecord.model_validate(b_snap.to_dict())
            if r_ref.get(transaction=transaction).exists:
                return budget  # Idempotent reservation
            projected = round(budget.spent_usd + budget.reserved_usd + amount_usd, 6)
            if budget.hard_stop and projected > budget.limit_usd:
                raise PermissionError(
                    f"Budget hard stop exceeded ({projected} > {budget.limit_usd} USD)."
                )
            new_reserved = round(budget.reserved_usd + amount_usd, 6)
            soft_hit = (projected / budget.limit_usd * 100.0) >= budget.soft_alert_threshold_pct
            updated = budget.model_copy(
                update={
                    "reserved_usd": new_reserved,
                    "soft_alert_triggered": budget.soft_alert_triggered or soft_hit,
                    "updated_at": utc_now(),
                }
            )
            transaction.set(b_ref, updated.model_dump(by_alias=True))
            transaction.set(
                r_ref,
                {
                    "budgetId": budget_id,
                    "requestId": request_id,
                    "reservedUsd": amount_usd,
                    "status": "reserved",
                    "createdAt": utc_now(),
                },
            )
            return updated

        return _txn(self._db.transaction())

    def reconcile_budget(
        self, tenant_id: str, budget_id: str, request_id: str, actual_cost_usd: float
    ) -> BudgetRecord:
        t_ref = self._tenant_ref(tenant_id)
        b_ref = t_ref.collection("budgets").document(budget_id)
        r_ref = t_ref.collection("budgetReservations").document(f"{budget_id}__{request_id}")

        @firestore.transactional
        def _txn(transaction):
            b_snap = b_ref.get(transaction=transaction)
            if not b_snap.exists:
                raise KeyError("Budget not found.")
            budget = BudgetRecord.model_validate(b_snap.to_dict())
            r_snap = r_ref.get(transaction=transaction)
            if not r_snap.exists:
                raise KeyError("Budget reservation not found.")
            r_data = r_snap.to_dict() or {}
            if r_data.get("status") == "reconciled":
                return budget
            reserved_amt = float(r_data.get("reservedUsd", 0.0))
            new_reserved = max(0.0, round(budget.reserved_usd - reserved_amt, 6))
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
            transaction.set(b_ref, updated.model_dump(by_alias=True))
            transaction.update(
                r_ref,
                {"status": "reconciled", "actualCostUsd": actual_cost_usd, "reconciledAt": utc_now()},
            )
            return updated

        return _txn(self._db.transaction())

    def get_cost_intelligence(self, tenant_id: str) -> CostIntelligenceSummary:
        ledger = self.list_billing_ledger(tenant_id, limit=100)
        usage = self.list_usage_records(tenant_id, limit=100)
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
        self._tenant_ref(tenant_id).collection("semanticCache").document(entry.cache_id).set(
            entry.model_dump(by_alias=True)
        )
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
        t_ref = self._tenant_ref(tenant_id)
        docs = (
            t_ref.collection("semanticCache")
            .where(filter=firestore.FieldFilter("applicationId", "==", application_id))
            .where(filter=firestore.FieldFilter("modelId", "==", model_id))
            .limit(100)
            .stream()
        )
        candidates = [
            SemanticCacheEntry.model_validate(d.to_dict())
            for d in docs
            if d.to_dict()
        ]
        # Filter strictly by prompt_version & non-expired TTL
        valid = [
            c for c in candidates if c.prompt_version == prompt_version and c.expires_at > now
        ]

        match_entry: Optional[SemanticCacheEntry] = None
        match_type = "miss"
        match_score = 0.0

        for c in valid:
            if c.exact_hash == exact_hash:
                match_entry = c
                match_type = "exact"
                match_score = 1.0
                break

        if match_entry is None and query_embedding:
            best_sim = 0.0
            for c in valid:
                if c.embedding:
                    sim = cosine_similarity(query_embedding, c.embedding)
                    if sim >= similarity_threshold and sim > best_sim:
                        best_sim = sim
                        match_entry = c
                        match_type = "semantic"
                        match_score = round(sim, 4)

        stats_ref = t_ref.collection("usageAggregates").document("cacheStats")
        if match_entry is not None:
            t_ref.collection("semanticCache").document(match_entry.cache_id).update(
                {"hitCount": firestore.Increment(1)}
            )
            stats_ref.set({"cacheHits": firestore.Increment(1)}, merge=True)
            return match_entry, match_type, match_score

        stats_ref.set({"cacheMisses": firestore.Increment(1)}, merge=True)
        return None

    def get_cache_stats(self, tenant_id: str) -> SemanticCacheStats:
        t_ref = self._tenant_ref(tenant_id)
        count = self._safe_count(t_ref.collection("semanticCache"))
        snap = t_ref.collection("usageAggregates").document("cacheStats").get()
        data = snap.to_dict() if snap.exists else {}
        hits = int(data.get("cacheHits", 0))
        misses = int(data.get("cacheMisses", 0))
        total = hits + misses
        return SemanticCacheStats(
            tenantId=tenant_id,
            entriesCount=count,
            cacheHits=hits,
            cacheMisses=misses,
            hitRate=round(hits / total, 4) if total > 0 else None,
        )

    def invalidate_cache(self, tenant_id: str, actor_uid: str) -> int:
        docs = list(self._tenant_ref(tenant_id).collection("semanticCache").limit(450).stream())
        batch = self._db.batch()
        for d in docs:
            batch.delete(d.reference)
        if docs:
            batch.commit()
        self.write_audit_log(
            tenant_id, actor_uid, "cache.invalidated", "semantic_cache", tenant_id, {"deleted": len(docs)}
        )
        return len(docs)

    # --- Phase 10 Context Intelligence & Native Firestore Vector Search ---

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
        self._tenant_ref(tenant_id).collection("knowledgeCollections").document(cid).set(
            rec.model_dump(by_alias=True)
        )
        self.write_audit_log(tenant_id, actor_uid, "knowledge_collection.created", "knowledge", cid)
        return rec

    def list_knowledge_collections(
        self, tenant_id: str, limit: int = 50
    ) -> List[KnowledgeCollectionRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("knowledgeCollections")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [KnowledgeCollectionRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_knowledge_collection(
        self, tenant_id: str, collection_id: str
    ) -> Optional[KnowledgeCollectionRecord]:
        snap = (
            self._tenant_ref(tenant_id)
            .collection("knowledgeCollections")
            .document(collection_id)
            .get()
        )
        if not snap.exists:
            return None
        return KnowledgeCollectionRecord.model_validate(snap.to_dict())

    def delete_knowledge_collection(
        self, tenant_id: str, actor_uid: str, collection_id: str
    ) -> bool:
        ref = (
            self._tenant_ref(tenant_id)
            .collection("knowledgeCollections")
            .document(collection_id)
        )
        if not ref.get().exists:
            return False
        ref.delete()
        self.write_audit_log(
            tenant_id, actor_uid, "knowledge_collection.deleted", "knowledge", collection_id
        )
        return True

    def store_knowledge_chunks(
        self,
        tenant_id: str,
        collection_id: str,
        document_id: str,
        document_meta: Dict[str, Any],
        chunks: List[KnowledgeChunkRecord],
    ) -> int:
        col_ref = (
            self._tenant_ref(tenant_id)
            .collection("knowledgeCollections")
            .document(collection_id)
        )
        doc_ref = col_ref.collection("documents").document(document_id)
        doc_ref.set({**document_meta, "documentId": document_id, "createdAt": utc_now()})

        chunks_col = doc_ref.collection("chunks")
        for offset in range(0, len(chunks), 400):
            batch = self._db.batch()
            for chunk in chunks[offset : offset + 400]:
                payload = chunk.model_dump(by_alias=True)
                # Store using Firestore native Vector type for Firestore Vector Search
                payload["embedding"] = Vector(chunk.embedding)
                batch.set(chunks_col.document(chunk.chunk_id), payload)
            batch.commit()

        col_ref.update(
            {
                "documentsCount": firestore.Increment(1),
                "chunksCount": firestore.Increment(len(chunks)),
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
        # Native Firestore Vector Search on collection_group("chunks") strictly filtered by tenantId & collectionId
        base_query = (
            self._db.collection_group("chunks")
            .where(filter=firestore.FieldFilter("tenantId", "==", tenant_id))
            .where(filter=firestore.FieldFilter("collectionId", "==", collection_id))
        )
        vector_query = base_query.find_nearest(
            vector_field="embedding",
            query_vector=Vector(query_vector),
            distance_measure=DistanceMeasure.COSINE,
            limit=top_k,
            distance_result_field="vectorDistance",
        )
        hits: List[VectorSearchHit] = []
        for idx, snap in enumerate(vector_query.stream(), start=1):
            d = snap.to_dict() or {}
            dist = float(d.get("vectorDistance", 0.0))
            sim = round(max(0.0, 1.0 - dist), 4)
            hits.append(
                VectorSearchHit(
                    citationIndex=idx,
                    chunkId=d["chunkId"],
                    documentId=d["documentId"],
                    documentTitle=d["documentTitle"],
                    fileName=d["fileName"],
                    storagePath=d.get("storagePath"),
                    chunkIndex=int(d.get("chunkIndex", 0)),
                    similarityScore=sim,
                    tokenEstimate=int(d.get("tokenEstimate", 1)),
                    text=d["text"],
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
        p_ref = self._tenant_ref(tenant_id).collection("prompts").document(pid)
        batch = self._db.batch()
        batch.set(p_ref, prompt.model_dump(by_alias=True))
        batch.set(p_ref.collection("versions").document("v1"), ver.model_dump(by_alias=True))
        batch.commit()
        self.write_audit_log(tenant_id, actor_uid, "prompt.created", "prompt", pid)
        return prompt, ver

    def list_prompts(self, tenant_id: str, limit: int = 50) -> List[PromptRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("prompts")
            .order_by("updatedAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [PromptRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_prompt(self, tenant_id: str, prompt_id: str) -> Optional[PromptRecord]:
        snap = self._tenant_ref(tenant_id).collection("prompts").document(prompt_id).get()
        if not snap.exists:
            return None
        return PromptRecord.model_validate(snap.to_dict())

    def list_prompt_versions(
        self, tenant_id: str, prompt_id: str, limit: int = 50
    ) -> List[PromptVersionRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("prompts")
            .document(prompt_id)
            .collection("versions")
            .order_by("version", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [PromptVersionRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def add_prompt_version(
        self,
        tenant_id: str,
        actor_uid: str,
        prompt_id: str,
        req: PromptVersionCreateRequest,
    ) -> Optional[Tuple[PromptRecord, PromptVersionRecord]]:
        p_ref = self._tenant_ref(tenant_id).collection("prompts").document(prompt_id)
        snap = p_ref.get()
        if not snap.exists:
            return None
        existing = PromptRecord.model_validate(snap.to_dict())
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
        batch = self._db.batch()
        batch.set(p_ref, updated.model_dump(by_alias=True))
        batch.set(
            p_ref.collection("versions").document(f"v{next_ver}"), ver.model_dump(by_alias=True)
        )
        batch.commit()
        self.write_audit_log(
            tenant_id, actor_uid, "prompt.version.created", "prompt", prompt_id, {"version": next_ver}
        )
        return updated, ver

    def rollback_prompt(
        self, tenant_id: str, actor_uid: str, prompt_id: str, target_version: int
    ) -> Optional[PromptRecord]:
        p_ref = self._tenant_ref(tenant_id).collection("prompts").document(prompt_id)
        snap = p_ref.get()
        if not snap.exists:
            return None
        if not p_ref.collection("versions").document(f"v{target_version}").get().exists:
            return None
        existing = PromptRecord.model_validate(snap.to_dict())
        updated = existing.model_copy(
            update={"active_version": target_version, "updated_at": utc_now()}
        )
        p_ref.set(updated.model_dump(by_alias=True))
        self.write_audit_log(
            tenant_id,
            actor_uid,
            "prompt.rolled_back",
            "prompt",
            prompt_id,
            {"targetVersion": target_version},
        )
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
        self._tenant_ref(tenant_id).collection("agents").document(aid).set(
            rec.model_dump(by_alias=True)
        )
        self.write_audit_log(tenant_id, actor_uid, "agent.created", "agent", aid)
        return rec

    def list_agents(self, tenant_id: str, limit: int = 50) -> List[AgentRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("agents")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [AgentRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_agent(self, tenant_id: str, agent_id: str) -> Optional[AgentRecord]:
        snap = self._tenant_ref(tenant_id).collection("agents").document(agent_id).get()
        if not snap.exists:
            return None
        return AgentRecord.model_validate(snap.to_dict())

    def delete_agent(self, tenant_id: str, actor_uid: str, agent_id: str) -> bool:
        ref = self._tenant_ref(tenant_id).collection("agents").document(agent_id)
        if not ref.get().exists:
            return False
        ref.delete()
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
        self._tenant_ref(tenant_id).collection("pipelines").document(pid).set(
            rec.model_dump(by_alias=True)
        )
        self.write_audit_log(tenant_id, actor_uid, "pipeline.created", "pipeline", pid)
        return rec

    def list_pipelines(self, tenant_id: str, limit: int = 50) -> List[PipelineRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("pipelines")
            .order_by("createdAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [PipelineRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_pipeline(self, tenant_id: str, pipeline_id: str) -> Optional[PipelineRecord]:
        snap = self._tenant_ref(tenant_id).collection("pipelines").document(pipeline_id).get()
        if not snap.exists:
            return None
        return PipelineRecord.model_validate(snap.to_dict())

    def save_pipeline_execution(
        self, tenant_id: str, record: PipelineExecutionRecord
    ) -> PipelineExecutionRecord:
        self._tenant_ref(tenant_id).collection("pipelineExecutions").document(
            record.execution_id
        ).set(record.model_dump(by_alias=True))
        return record

    def list_pipeline_executions(
        self, tenant_id: str, limit: int = 50
    ) -> List[PipelineExecutionRecord]:
        docs = (
            self._tenant_ref(tenant_id)
            .collection("pipelineExecutions")
            .order_by("updatedAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [PipelineExecutionRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_pipeline_execution(
        self, tenant_id: str, execution_id: str
    ) -> Optional[PipelineExecutionRecord]:
        snap = (
            self._tenant_ref(tenant_id)
            .collection("pipelineExecutions")
            .document(execution_id)
            .get()
        )
        if not snap.exists:
            return None
        return PipelineExecutionRecord.model_validate(snap.to_dict())

    # --- Phase 13 Governance & PII Policies ---

    def get_governance_policy(self, tenant_id: str) -> GovernancePolicyRecord:
        snap = self._tenant_ref(tenant_id).collection("governance").document("policy").get()
        if not snap.exists:
            return GovernancePolicyRecord(tenantId=tenant_id)
        return GovernancePolicyRecord.model_validate(snap.to_dict())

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
        self._tenant_ref(tenant_id).collection("governance").document("policy").set(
            rec.model_dump(by_alias=True)
        )
        self.write_audit_log(
            tenant_id, actor_uid, "governance.policy.updated", "governance", "policy"
        )
        return rec

    # --- Phase 15 WYRES & Multi-Destination OTLP Integrations ---

    def upsert_integration(
        self, tenant_id: str, actor_uid: str, record: ObservabilityIntegrationRecord
    ) -> ObservabilityIntegrationRecord:
        self._tenant_ref(tenant_id).collection("integrations").document(
            record.integration_id
        ).set(record.model_dump(by_alias=True))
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
        docs = (
            self._tenant_ref(tenant_id)
            .collection("integrations")
            .order_by("updatedAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [
            ObservabilityIntegrationRecord.model_validate(d.to_dict())
            for d in docs
            if d.to_dict()
        ]

    def get_integration(
        self, tenant_id: str, integration_id: str
    ) -> Optional[ObservabilityIntegrationRecord]:
        snap = (
            self._tenant_ref(tenant_id)
            .collection("integrations")
            .document(integration_id)
            .get()
        )
        if not snap.exists:
            return None
        return ObservabilityIntegrationRecord.model_validate(snap.to_dict())

    def delete_integration(
        self, tenant_id: str, actor_uid: str, integration_id: str
    ) -> Optional[ObservabilityIntegrationRecord]:
        ref = self._tenant_ref(tenant_id).collection("integrations").document(integration_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = ObservabilityIntegrationRecord.model_validate(snap.to_dict())
        ref.delete()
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
        ref = self._tenant_ref(tenant_id).collection("integrations").document(integration_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = ObservabilityIntegrationRecord.model_validate(snap.to_dict())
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
        ref.set(updated.model_dump(by_alias=True))
        return updated

    # --- Central MCP Tool Gateway ---

    def upsert_mcp_server(
        self, tenant_id: str, actor_uid: str, record: McpServerRecord
    ) -> McpServerRecord:
        self._tenant_ref(tenant_id).collection("mcpServers").document(record.server_id).set(
            record.model_dump(by_alias=True)
        )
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
        docs = (
            self._tenant_ref(tenant_id)
            .collection("mcpServers")
            .order_by("updatedAt", direction=firestore.Query.DESCENDING)
            .limit(_clamp_limit(limit))
            .stream()
        )
        return [McpServerRecord.model_validate(d.to_dict()) for d in docs if d.to_dict()]

    def get_mcp_server(self, tenant_id: str, server_id: str) -> Optional[McpServerRecord]:
        snap = self._tenant_ref(tenant_id).collection("mcpServers").document(server_id).get()
        if not snap.exists:
            return None
        return McpServerRecord.model_validate(snap.to_dict())

    def delete_mcp_server(
        self, tenant_id: str, actor_uid: str, server_id: str
    ) -> Optional[McpServerRecord]:
        ref = self._tenant_ref(tenant_id).collection("mcpServers").document(server_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = McpServerRecord.model_validate(snap.to_dict())
        ref.delete()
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
        ref = self._tenant_ref(tenant_id).collection("mcpServers").document(server_id)
        snap = ref.get()
        if not snap.exists:
            return None
        existing = McpServerRecord.model_validate(snap.to_dict())
        upd: Dict[str, Any] = {"updated_at": utc_now()}
        if discovered_tools is not None:
            upd["discovered_tools"] = discovered_tools
        if increment_invocations:
            upd["invocations_count"] = existing.invocations_count + 1
        updated = existing.model_copy(update=upd)
        ref.set(updated.model_dump(by_alias=True))
        return updated

