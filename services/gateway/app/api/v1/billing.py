"""Phase 9 Cost Intelligence, Immutable Firestore Billing Ledger, Atomic Budgets, and Tenant-Isolated Semantic Cache APIs."""

from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from datetime import timedelta
from typing import Any, Dict, List

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status

from app.auth.dependencies import get_repository, require_permission
from app.core.config import get_settings
from app.domain.models import Permission, TenantContext, utc_now
from app.domain.platform import (
    BillingLedgerCreateRequest,
    BillingLedgerEntry,
    BudgetCreateRequest,
    BudgetReconcileRequest,
    BudgetRecord,
    BudgetReserveRequest,
    CacheLookupRequest,
    CacheStoreRequest,
    CostIntelligenceSummary,
    CreditCheckoutRequest,
    CreditCheckoutResponse,
    SemanticCacheEntry,
    SemanticCacheStats,
)
from app.rag.embeddings import deterministic_local_vector
from app.repositories.base import RouteLLMRepository

router = APIRouter(tags=["Billing, Cost Intelligence & Cache"])


def _hash_query(model_id: str, app_id: str, prompt_version: str, query_text: str) -> str:
    raw = f"{app_id}::{model_id}::{prompt_version}::{query_text.strip()}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


# =============================================================================
# Billing Ledger & Cost Intelligence
# =============================================================================


@router.get("/billing/ledger", response_model=List[BillingLedgerEntry])
def list_billing_ledger(
    limit: int = Query(default=100, ge=1, le=200),
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[BillingLedgerEntry]:
    return repo.list_billing_ledger(ctx.tenant_id, limit=limit)


@router.post(
    "/billing/ledger", response_model=BillingLedgerEntry, status_code=status.HTTP_201_CREATED
)
def append_billing_entry(
    req: BillingLedgerCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> BillingLedgerEntry:
    """Append an immutable entry separating provider_cost, customer_charge, credit, refund, adjustment."""
    return repo.append_billing_ledger(ctx.tenant_id, ctx.user.uid, req)


@router.get("/billing/cost-intelligence", response_model=CostIntelligenceSummary)
def get_cost_intelligence(
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> CostIntelligenceSummary:
    return repo.get_cost_intelligence(ctx.tenant_id)


# =============================================================================
# Atomic Budgets & Reservations
# =============================================================================


@router.get("/billing/budgets", response_model=List[BudgetRecord])
def list_budgets(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[BudgetRecord]:
    return repo.list_budgets(ctx.tenant_id, limit=limit)


@router.post("/billing/budgets", response_model=BudgetRecord, status_code=status.HTTP_201_CREATED)
def create_budget(
    req: BudgetCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> BudgetRecord:
    return repo.create_budget(ctx.tenant_id, ctx.user.uid, req)


@router.post("/billing/budgets/{budget_id}/reserve", response_model=BudgetRecord)
def reserve_budget(
    budget_id: str,
    req: BudgetReserveRequest,
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> BudgetRecord:
    try:
        return repo.reserve_budget(ctx.tenant_id, budget_id, req.request_id, req.amount_usd)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail=str(exc)) from exc


@router.post("/billing/budgets/{budget_id}/reconcile", response_model=BudgetRecord)
def reconcile_budget(
    budget_id: str,
    req: BudgetReconcileRequest,
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> BudgetRecord:
    try:
        return repo.reconcile_budget(ctx.tenant_id, budget_id, req.request_id, req.actual_cost_usd)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


# =============================================================================
# Tenant-Isolated Exact & Semantic Cache
# =============================================================================


@router.get("/cache/stats", response_model=SemanticCacheStats)
def get_cache_stats(
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> SemanticCacheStats:
    return repo.get_cache_stats(ctx.tenant_id)


@router.post("/cache/store", response_model=SemanticCacheEntry, status_code=status.HTTP_201_CREATED)
def store_cache_entry(
    req: CacheStoreRequest,
    ctx: TenantContext = Depends(require_permission(Permission.GATEWAY_INVOKE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> SemanticCacheEntry:
    now = utc_now()
    entry = SemanticCacheEntry(
        cacheId=f"cch_{uuid.uuid4().hex[:14]}",
        tenantId=ctx.tenant_id,
        applicationId=req.application_id,
        modelId=req.model_id,
        promptVersion=req.prompt_version,
        exactHash=_hash_query(req.model_id, req.application_id, req.prompt_version, req.query_text),
        queryText=req.query_text,
        responseText=req.response_text,
        embedding=deterministic_local_vector(req.query_text, 64),
        createdAt=now,
        expiresAt=now + timedelta(seconds=req.ttl_seconds),
    )
    return repo.store_cache_entry(ctx.tenant_id, entry)


@router.post("/cache/lookup")
def lookup_cache_entry(
    req: CacheLookupRequest,
    ctx: TenantContext = Depends(require_permission(Permission.GATEWAY_INVOKE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, Any]:
    exact_hash = _hash_query(req.model_id, req.application_id, req.prompt_version, req.query_text)
    query_vec = deterministic_local_vector(req.query_text, 64)
    found = repo.lookup_cache_entry(
        ctx.tenant_id,
        application_id=req.application_id,
        model_id=req.model_id,
        prompt_version=req.prompt_version,
        exact_hash=exact_hash,
        query_embedding=query_vec,
        similarity_threshold=req.similarity_threshold,
    )
    if found is None:
        return {"hit": False, "matchType": "miss", "similarity": 0.0, "entry": None}
    entry, match_type, sim = found
    return {
        "hit": True,
        "matchType": match_type,
        "similarity": sim,
        "entry": entry.model_dump(by_alias=True),
    }


@router.post("/cache/invalidate")
def invalidate_tenant_cache(
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, int]:
    deleted = repo.invalidate_cache(ctx.tenant_id, ctx.user.uid)
    return {"invalidatedCount": deleted}


# =============================================================================
# Budget Alert Webhook Verification & Stripe Prepaid Credit Wallet
# =============================================================================


@router.post("/billing/budgets/{budget_id}/test-webhook")
async def test_budget_webhook(
    budget_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, Any]:
    """Send a test spend/error alert payload to the budget's configured Slack or HTTPS webhook."""
    budgets = repo.list_budgets(ctx.tenant_id, limit=100)
    target = next((b for b in budgets if b.budget_id == budget_id), None)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Budget not found.")
    if not target.webhook_url:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No webhookUrl configured on this budget.",
        )
    if not target.webhook_url.startswith("https://"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Budget webhook URL must use HTTPS.",
        )

    payload = {
        "text": (
            f"[RouteLLM Alert Test] Budget '{target.name}' "
            f"(${target.spent_usd:.4f} / ${target.limit_usd:.2f}, "
            f"alert threshold {target.soft_alert_threshold_pct}%)"
        ),
        "event": "budget.alert.test",
        "tenantId": ctx.tenant_id,
        "budgetId": target.budget_id,
        "spentUsd": target.spent_usd,
        "limitUsd": target.limit_usd,
        "thresholdPct": target.soft_alert_threshold_pct,
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(target.webhook_url, json=payload)
        return {
            "delivered": 200 <= resp.status_code < 300,
            "statusCode": resp.status_code,
        }
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Webhook delivery failed: {exc}",
        ) from exc


@router.post("/billing/credits/checkout", response_model=CreditCheckoutResponse)
async def create_credit_checkout_session(
    req: CreditCheckoutRequest,
    ctx: TenantContext = Depends(require_permission(Permission.BILLING_WRITE)),
) -> CreditCheckoutResponse:
    """Create a Stripe Checkout session to top up the tenant's RouteLLM prepaid credit wallet."""
    settings = get_settings()
    stripe_key = (settings.stripe_secret_key or "").strip()
    if not stripe_key:
        return CreditCheckoutResponse(
            configured=False,
            checkoutUrl=None,
            sessionId=None,
            amountUsd=req.amount_usd,
            message=(
                "Stripe prepaid credits are ready to activate. Configure STRIPE_SECRET_KEY "
                "and STRIPE_WEBHOOK_SECRET in GCP Secret Manager to enable live card top-ups."
            ),
        )

    cents = int(round(req.amount_usd * 100))
    form_data = {
        "mode": "payment",
        "success_url": req.success_url,
        "cancel_url": req.cancel_url,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": str(cents),
        "line_items[0][price_data][product_data][name]": f"RouteLLM Prepaid AI Credits (${req.amount_usd:.2f})",
        "metadata[tenant_id]": ctx.tenant_id,
        "metadata[actor_uid]": ctx.user.uid,
        "metadata[amount_usd]": f"{req.amount_usd:.2f}",
    }
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                "https://api.stripe.com/v1/checkout/sessions",
                data=form_data,
                headers={"Authorization": f"Bearer {stripe_key}"},
            )
        if resp.status_code >= 400:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Stripe Checkout creation failed ({resp.status_code}): {resp.text[:300]}",
            )
        data = resp.json()
        return CreditCheckoutResponse(
            configured=True,
            checkoutUrl=data.get("url"),
            sessionId=data.get("id"),
            amountUsd=req.amount_usd,
            message="Stripe Checkout session created.",
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Unable to reach Stripe Checkout API: {exc}",
        ) from exc


@router.post("/billing/webhooks/stripe")
async def stripe_credit_webhook(
    request: Request,
    stripe_signature: str | None = Header(default=None, alias="Stripe-Signature"),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Dict[str, Any]:
    """Verify Stripe webhook signature and credit the tenant's Firestore billing ledger."""
    settings = get_settings()
    wh_secret = (settings.stripe_webhook_secret or "").strip()
    if not wh_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="STRIPE_WEBHOOK_SECRET is not configured.",
        )
    raw_body = await request.body()
    if not stripe_signature:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing Stripe-Signature.")

    parts: Dict[str, str] = {}
    for item in stripe_signature.split(","):
        if "=" in item:
            k, v = item.split("=", 1)
            parts[k.strip()] = v.strip()
    ts = parts.get("t", "")
    v1 = parts.get("v1", "")
    expected = hmac.new(
        wh_secret.encode("utf-8"),
        f"{ts}.{raw_body.decode('utf-8')}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not v1 or not hmac.compare_digest(expected, v1):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Stripe signature.")

    event = json.loads(raw_body.decode("utf-8"))
    if event.get("type") == "checkout.session.completed":
        obj = event.get("data", {}).get("object", {})
        meta = obj.get("metadata", {}) or {}
        tenant_id = str(meta.get("tenant_id") or "").strip()
        actor_uid = str(meta.get("actor_uid") or "stripe_webhook")
        amount_total_cents = obj.get("amount_total")
        amount_usd = (
            float(amount_total_cents) / 100.0
            if isinstance(amount_total_cents, (int, float))
            else float(meta.get("amount_usd") or 0.0)
        )
        if tenant_id and amount_usd > 0:
            repo.append_billing_ledger(
                tenant_id,
                actor_uid,
                BillingLedgerCreateRequest(
                    entryType="credit",
                    amountUsd=round(amount_usd, 4),
                    costStatus="reconciled",
                    notes=f"Stripe Checkout prepaid credit top-up ({obj.get('id', 'session')})",
                ),
            )
            return {"received": True, "creditedTenantId": tenant_id, "amountUsd": amount_usd}

    return {"received": True}

