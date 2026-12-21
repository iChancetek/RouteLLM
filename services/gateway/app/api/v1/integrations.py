"""Phase 15: WYRES & Multi-Destination OTLP Observability Integration Settings API.

WYRES is a first-class, OPTIONAL, failure-isolated OTLP/HTTP observability destination.
No WYRES endpoints or proprietary credentials are hardcoded.
"""

from __future__ import annotations

import time
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, ConfigDict, Field

from app.auth.dependencies import (
    get_app_settings,
    get_otlp_exporter,
    get_repository,
    get_secret_store,
    require_permission,
)
from app.core.config import Settings
from app.core.secrets import SecretStore, mask_secret
from app.domain.enterprise import (
    ObservabilityIntegrationCreateRequest,
    ObservabilityIntegrationRecord,
)
from app.domain.models import Permission, TenantContext, utc_now
from app.observability.exporter import BoundedAsyncOTLPExporter, build_otlp_trace_payload
from app.repositories.base import RouteLLMRepository

router = APIRouter(prefix="/integrations", tags=["Observability & WYRES Integrations"])


class IntegrationPatchRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    endpoint_url: Optional[str] = Field(default=None, min_length=8, max_length=500, alias="endpointUrl")
    auth_header_name: Optional[str] = Field(default=None, alias="authHeaderName")
    auth_scheme_prefix: Optional[str] = Field(default=None, alias="authSchemePrefix")
    enabled: Optional[bool] = None
    export_traces: Optional[bool] = Field(default=None, alias="exportTraces")
    export_metrics: Optional[bool] = Field(default=None, alias="exportMetrics")
    capture_prompts: Optional[bool] = Field(default=None, alias="capturePrompts")
    redact_pii: Optional[bool] = Field(default=None, alias="redactPii")


class IntegrationSecretRotateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    api_key: str = Field(min_length=1, alias="apiKey")


def _validate_endpoint_url(url: str) -> str:
    cleaned = url.strip()
    if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="endpointUrl must start with https:// or http://.",
        )
    return cleaned


@router.get("/wyres/status")
def get_global_wyres_status(
    _: TenantContext = Depends(require_permission(Permission.POLICIES_READ)),
    exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
    settings: Settings = Depends(get_app_settings),
) -> Dict[str, Any]:
    """Return status of global environment-configured WYRES live telemetry (never exposes secrets)."""
    key = settings.resolved_wyres_api_key
    return {
        "tracingEnabled": settings.wyres_live_enabled,
        "wyresTracingFlag": settings.wyres_tracing,
        "project": settings.resolved_wyres_project,
        "environment": settings.resolved_wyres_environment,
        "endpointUrl": settings.resolved_wyres_endpoint,
        "maskedKey": mask_secret(key) if key else None,
        "directDeliveredTotal": exporter.direct_delivered_total,
        "directFailedTotal": exporter.direct_failed_total,
        "lastDeliveryAt": exporter.last_direct_delivery_at,
        "lastError": exporter.last_direct_error,
    }


@router.post("/wyres/test")
async def test_global_wyres_connection(
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
    settings: Settings = Depends(get_app_settings),
) -> Dict[str, Any]:
    """Send a live OTLP verification span directly to the configured WYRES endpoint."""
    if not settings.wyres_live_enabled or not settings.resolved_wyres_endpoint:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Global WYRES live tracing is not enabled. Set WYRES_TRACING=true, WYRES_API_KEY, and WYRES_ENDPOINT.",
        )
    now_ns = time.time_ns()
    payload = build_otlp_trace_payload(
        service_name="routellm-gateway",
        tenant_id=ctx.tenant_id,
        request_id=f"wyres_test_{uuid.uuid4().hex[:10]}",
        span_name="routellm.wyres.connectivity_test",
        attributes={
            "gen_ai.operation.name": "connectivity_test",
            "routellm.test": True,
            "wyres.project": settings.resolved_wyres_project,
            "deployment.environment": settings.resolved_wyres_environment,
        },
        start_time_unix_nano=now_ns - 1_000_000,
        end_time_unix_nano=now_ns,
        status_ok=True,
        redact_pii=True,
        wyres_project=settings.resolved_wyres_project,
        deployment_environment=settings.resolved_wyres_environment,
    )
    ok, err = await exporter.deliver_direct(
        endpoint_url=settings.resolved_wyres_endpoint,
        api_key=settings.resolved_wyres_api_key,
        payload=payload,
        project=settings.resolved_wyres_project,
        environment=settings.resolved_wyres_environment,
    )
    return {
        "ok": ok,
        "error": err,
        "project": settings.resolved_wyres_project,
        "environment": settings.resolved_wyres_environment,
        "endpointUrl": settings.resolved_wyres_endpoint,
        "directDeliveredTotal": exporter.direct_delivered_total,
    }


@router.get("", response_model=List[ObservabilityIntegrationRecord])
def list_integrations(
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ObservabilityIntegrationRecord]:
    return repo.list_integrations(ctx.tenant_id, limit=50)


@router.post("", response_model=ObservabilityIntegrationRecord, status_code=status.HTTP_201_CREATED)
def upsert_integration(
    req: ObservabilityIntegrationCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> ObservabilityIntegrationRecord:
    """Create or update a tenant-scoped WYRES / Datadog / Grafana / OTLP integration."""
    endpoint = _validate_endpoint_url(req.endpoint_url)
    integration_id = (req.integration_id or "").strip() or f"int_{req.destination_type}_{uuid.uuid4().hex[:10]}"
    existing = repo.get_integration(ctx.tenant_id, integration_id)

    secret_ref = existing.secret_ref if existing else None
    masked = existing.masked_key if existing else "none"
    if req.api_key and req.api_key.strip():
        raw_key = req.api_key.strip()
        if secret_ref and not secret_ref.startswith("env://"):
            secret_ref = secret_store.rotate_secret(secret_ref, raw_key)
        else:
            secret_ref = secret_store.store_secret(ctx.tenant_id, integration_id, raw_key)
        masked = mask_secret(raw_key)

    now = utc_now()
    rec = ObservabilityIntegrationRecord(
        integrationId=integration_id,
        tenantId=ctx.tenant_id,
        destinationType=req.destination_type,
        name=req.name.strip(),
        endpointUrl=endpoint,
        authHeaderName=req.auth_header_name.strip() or "Authorization",
        authSchemePrefix=req.auth_scheme_prefix,
        secretRef=secret_ref,
        maskedKey=masked,
        enabled=req.enabled,
        exportTraces=req.export_traces,
        exportMetrics=req.export_metrics,
        capturePrompts=req.capture_prompts,
        redactPii=req.redact_pii,
        status="disabled" if not req.enabled else (existing.status if existing else "unverified"),
        deliveredSpansCount=existing.delivered_spans_count if existing else 0,
        failedExportsCount=existing.failed_exports_count if existing else 0,
        droppedOverflowCount=existing.dropped_overflow_count if existing else 0,
        lastDeliveryAt=existing.last_delivery_at if existing else None,
        lastError=existing.last_error if existing else None,
        createdBy=existing.created_by if existing else ctx.user.uid,
        createdAt=existing.created_at if existing else now,
        updatedAt=now,
    )
    return repo.upsert_integration(ctx.tenant_id, ctx.user.uid, rec)


@router.patch("/{integration_id}", response_model=ObservabilityIntegrationRecord)
def update_integration(
    integration_id: str,
    req: IntegrationPatchRequest,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ObservabilityIntegrationRecord:
    existing = repo.get_integration(ctx.tenant_id, integration_id)
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Integration not found.")

    patch = req.model_dump(exclude_none=True)
    if "endpoint_url" in patch:
        patch["endpoint_url"] = _validate_endpoint_url(patch["endpoint_url"])
    if "enabled" in patch:
        patch["status"] = "disabled" if not patch["enabled"] else "unverified"
    patch["updated_at"] = utc_now()
    updated = existing.model_copy(update=patch)
    return repo.upsert_integration(ctx.tenant_id, ctx.user.uid, updated)


@router.post("/{integration_id}/rotate-secret", response_model=ObservabilityIntegrationRecord)
def rotate_integration_secret(
    integration_id: str,
    req: IntegrationSecretRotateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> ObservabilityIntegrationRecord:
    existing = repo.get_integration(ctx.tenant_id, integration_id)
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Integration not found.")

    raw_key = req.api_key.strip()
    if existing.secret_ref and not existing.secret_ref.startswith("env://"):
        new_ref = secret_store.rotate_secret(existing.secret_ref, raw_key)
    else:
        new_ref = secret_store.store_secret(ctx.tenant_id, integration_id, raw_key)

    updated = existing.model_copy(
        update={
            "secret_ref": new_ref,
            "masked_key": mask_secret(raw_key),
            "status": "unverified",
            "updated_at": utc_now(),
        }
    )
    saved = repo.upsert_integration(ctx.tenant_id, ctx.user.uid, updated)
    repo.write_audit_log(
        ctx.tenant_id,
        ctx.user.uid,
        "integration.secret.rotated",
        "integration",
        integration_id,
    )
    return saved


@router.post("/{integration_id}/test")
async def test_integration_connectivity(
    integration_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
) -> Dict[str, Any]:
    """Validate OTLP/HTTP connectivity and send one standards-compliant verification span."""
    integ = repo.get_integration(ctx.tenant_id, integration_id)
    if integ is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Integration not found.")

    now_ns = time.time_ns()
    test_payload = build_otlp_trace_payload(
        service_name="routellm-gateway",
        tenant_id=ctx.tenant_id,
        request_id=f"test_{uuid.uuid4().hex[:10]}",
        span_name="routellm.integration.connectivity_test",
        attributes={
            "routellm.destination": integ.destination_type,
            "routellm.test": True,
        },
        start_time_unix_nano=now_ns - 1_000_000,
        end_time_unix_nano=now_ns,
        status_ok=True,
        redact_pii=integ.redact_pii,
    )
    ok, err = await exporter.deliver_once(integ, secret_store, test_payload)
    updated = repo.record_integration_delivery(
        ctx.tenant_id,
        integration_id,
        delivered_delta=1 if ok else 0,
        failed_delta=0 if ok else 1,
        status="connected" if ok else "error",
        last_error=err,
        clear_error=ok,
    )
    return {
        "ok": ok,
        "error": err,
        "integration": updated.model_dump(by_alias=True, mode="json") if updated else None,
    }


@router.post("/{integration_id}/flush")
async def flush_integration_queue(
    integration_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
) -> Dict[str, Any]:
    """Flush queued OTLP spans for this tenant and update persisted Firestore delivery metrics."""
    integ = repo.get_integration(ctx.tenant_id, integration_id)
    if integ is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Integration not found.")

    all_integs = {i.integration_id: i for i in repo.list_integrations(ctx.tenant_id, limit=50)}
    stats = await exporter.flush_for_tenant(
        tenant_id=ctx.tenant_id,
        integrations_by_id=all_integs,
        secret_store=secret_store,
    )
    for iid, s in stats.items():
        delivered = int(s["delivered"])
        failed = int(s["failed"])
        new_status = "connected" if delivered > 0 and failed == 0 else ("degraded" if delivered > 0 else "error")
        repo.record_integration_delivery(
            ctx.tenant_id,
            iid,
            delivered_delta=delivered,
            failed_delta=failed,
            status=new_status,
            last_error=s["last_error"],
            clear_error=(failed == 0 and delivered > 0),
        )
    refreshed = repo.get_integration(ctx.tenant_id, integration_id)
    return {
        "stats": stats,
        "pendingQueueCount": exporter.pending_count,
        "deadLetterCount": exporter.dead_letter_count,
        "integration": refreshed.model_dump(by_alias=True, mode="json") if refreshed else None,
    }


@router.post("/{integration_id}/retry-failed")
async def retry_failed_exports(
    integration_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
) -> Dict[str, Any]:
    """Requeue dead-letter OTLP spans for this integration and immediately attempt delivery."""
    integ = repo.get_integration(ctx.tenant_id, integration_id)
    if integ is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Integration not found.")

    requeued = exporter.requeue_dead_letters(ctx.tenant_id, integration_id)
    stats = await exporter.flush_for_tenant(
        tenant_id=ctx.tenant_id,
        integrations_by_id={integration_id: integ},
        secret_store=secret_store,
    )
    entry = stats.get(integration_id, {"delivered": 0, "failed": 0, "last_error": None})
    if entry["delivered"] > 0 or entry["failed"] > 0:
        new_status = "connected" if entry["delivered"] > 0 and entry["failed"] == 0 else "error"
        repo.record_integration_delivery(
            ctx.tenant_id,
            integration_id,
            delivered_delta=entry["delivered"],
            failed_delta=entry["failed"],
            status=new_status,
            last_error=entry["last_error"],
            clear_error=(entry["failed"] == 0 and entry["delivered"] > 0),
        )
    refreshed = repo.get_integration(ctx.tenant_id, integration_id)
    return {
        "requeued": requeued,
        "delivered": entry["delivered"],
        "failed": entry["failed"],
        "lastError": entry["last_error"],
        "integration": refreshed.model_dump(by_alias=True, mode="json") if refreshed else None,
    }


@router.delete("/{integration_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_integration(
    integration_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
) -> Response:
    deleted = repo.delete_integration(ctx.tenant_id, ctx.user.uid, integration_id)
    if deleted is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Integration not found.")
    if deleted.secret_ref:
        secret_store.delete_secret(deleted.secret_ref)
    return Response(status_code=status.HTTP_204_NO_CONTENT)

