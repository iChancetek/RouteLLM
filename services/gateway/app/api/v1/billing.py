"""Phase 9 Cost Intelligence, Immutable Firestore Billing Ledger, Atomic Budgets, and Tenant-Isolated Semantic Cache APIs."""

from __future__ import annotations

import hashlib
import uuid
from datetime import timedelta
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.auth.dependencies import get_repository, require_permission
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

