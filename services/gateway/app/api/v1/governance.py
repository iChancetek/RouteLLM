"""Phase 13 (Enterprise Governance, PII Redaction, Compliance Export, Platform Admin) & Phase 16 (Adaptive Intelligence)."""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, status

from app.auth.dependencies import (
    get_current_user,
    get_otlp_exporter,
    get_repository,
    require_permission,
)
from app.core.config import Settings, get_settings
from app.domain.enterprise import (
    AdaptiveRecommendation,
    GovernancePolicyRecord,
    GovernancePolicyUpdateRequest,
    PiiInspectRequest,
)
from app.domain.models import AuthenticatedUser, Permission, TenantContext, utc_now
from app.governance.pii import detect_and_redact_pii
from app.observability.exporter import BoundedAsyncOTLPExporter
from app.repositories.base import RouteLLMRepository
from app.routing.adaptive import generate_adaptive_recommendations

router = APIRouter(tags=["Governance, Platform Admin & Adaptive Intelligence"])


@router.get("/governance/policy", response_model=GovernancePolicyRecord)
def get_governance_policy(
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> GovernancePolicyRecord:
    return repo.get_governance_policy(ctx.tenant_id)


@router.put("/governance/policy", response_model=GovernancePolicyRecord)
def update_governance_policy(
    req: GovernancePolicyUpdateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> GovernancePolicyRecord:
    return repo.upsert_governance_policy(ctx.tenant_id, ctx.user.uid, req)


@router.post("/governance/pii/inspect")
def inspect_and_redact_pii(
    req: PiiInspectRequest,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, Any]:
    """Deterministically detect and redact PII/secrets according to tenant governance categories."""
    policy = repo.get_governance_policy(ctx.tenant_id)
    categories = req.categories if req.categories is not None else policy.redact_categories
    redacted, counts = detect_and_redact_pii(req.text, categories)
    return {
        "redactedText": redacted,
        "findings": counts,
        "totalFindings": sum(counts.values()),
        "categoriesEvaluated": categories,
    }


@router.post("/governance/export")
def export_tenant_compliance_bundle(
    ctx: TenantContext = Depends(require_permission(Permission.AUDIT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, Any]:
    """Export tenant-scoped governance and metadata records strictly excluding credentials/secrets."""
    tenant = repo.get_tenant(ctx.tenant_id)
    providers = repo.list_provider_connections(ctx.tenant_id, limit=100)
    integrations = repo.list_integrations(ctx.tenant_id, limit=50)

    bundle: Dict[str, Any] = {
        "exportedAt": utc_now().isoformat(),
        "exportedByUid": ctx.user.uid,
        "tenantId": ctx.tenant_id,
        "secretsIncluded": False,
        "tenant": tenant.model_dump(by_alias=True, mode="json") if tenant else None,
        "governancePolicy": repo.get_governance_policy(ctx.tenant_id).model_dump(
            by_alias=True, mode="json"
        ),
        "projects": [
            p.model_dump(by_alias=True, mode="json")
            for p in repo.list_projects(ctx.tenant_id, limit=100)
        ],
        "applications": [
            a.model_dump(by_alias=True, mode="json")
            for a in repo.list_applications(ctx.tenant_id, limit=100)
        ],
        "providers": [
            {
                "connectionId": p.connection_id,
                "name": p.name,
                "servingProvider": p.serving_provider.value,
                "baseUrl": p.base_url,
                "region": p.region,
                "enabled": p.enabled,
                "maskedKey": p.masked_key,
            }
            for p in providers
        ],
        "routingPolicies": [
            rp.model_dump(by_alias=True, mode="json")
            for rp in repo.list_routing_policies(ctx.tenant_id, limit=100)
        ],
        "agents": [
            ag.model_dump(by_alias=True, mode="json")
            for ag in repo.list_agents(ctx.tenant_id, limit=100)
        ],
        "pipelines": [
            pl.model_dump(by_alias=True, mode="json")
            for pl in repo.list_pipelines(ctx.tenant_id, limit=100)
        ],
        "prompts": [
            pr.model_dump(by_alias=True, mode="json")
            for pr in repo.list_prompts(ctx.tenant_id, limit=100)
        ],
        "budgets": [
            b.model_dump(by_alias=True, mode="json")
            for b in repo.list_budgets(ctx.tenant_id, limit=100)
        ],
        "integrations": [
            {
                "integrationId": i.integration_id,
                "destinationType": i.destination_type,
                "name": i.name,
                "endpointUrl": i.endpoint_url,
                "enabled": i.enabled,
                "status": i.status,
                "maskedKey": i.masked_key,
            }
            for i in integrations
        ],
        "auditLogsCount": len(repo.list_audit_logs(ctx.tenant_id, limit=200)),
    }
    repo.write_audit_log(
        ctx.tenant_id,
        ctx.user.uid,
        "governance.tenant_data.exported",
        "tenant",
        ctx.tenant_id,
    )
    return bundle


@router.get("/platform-admin/status")
def get_platform_admin_status(
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
) -> Dict[str, Any]:
    """Privileged operator-only platform diagnostics. Never exposes customer secrets or private content."""
    if not user.is_platform_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Platform administrator claim ('routellm_platform_admin') is required.",
        )
    return {
        "service": settings.service_name,
        "version": settings.service_version,
        "environment": settings.environment,
        "persistenceBackend": "firebase_cloud_firestore_only",
        "objectStorageBackend": "cloud_storage_for_firebase",
        "secretBackend": (
            "google_cloud_secret_manager"
            if settings.use_gcp_secret_manager
            else "local_encrypted_vault"
        ),
        "otlpExporterPendingSpans": exporter.pending_count,
        "otlpExporterDeadLetterSpans": exporter.dead_letter_count,
        "otlpExporterDroppedOverflow": exporter.dropped_overflow_total,
        "operatorUid": user.uid,
        "customerSecretsAccessible": False,
        "checkedAt": utc_now().isoformat(),
    }


@router.get("/adaptive/recommendations", response_model=List[AdaptiveRecommendation])
def list_adaptive_recommendations(
    ctx: TenantContext = Depends(require_permission(Permission.USAGE_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[AdaptiveRecommendation]:
    """Phase 16: Advisory-only routing, cost, reliability, and regression insights from real Firestore data."""
    models = repo.list_models(ctx.tenant_id, limit=250)
    telemetry = repo.list_telemetry_events(ctx.tenant_id, limit=250)
    evaluations = repo.list_evaluations(ctx.tenant_id, limit=50)
    return generate_adaptive_recommendations(
        models=models,
        telemetry_events=telemetry,
        evaluations=evaluations,
    )

