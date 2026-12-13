"""Phase 6 Telemetry, Phase 7 Marketplace, and Phase 8 Compare / Benchmarks / Evaluations / Promotions / Playground Conversations API."""

from __future__ import annotations

import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import (
    get_adapter_factory,
    get_circuit_breakers,
    get_repository,
    get_secret_store,
    require_permission,
)
from app.core.secrets import SecretStore
from app.domain.gateway import GatewayPrincipal
from app.domain.intelligence import (
    BenchmarkCreateRequest,
    BenchmarkRecord,
    CompareRunRequest,
    ComparisonSessionRecord,
    ConversationRecord,
    ConversationSaveRequest,
    EvaluationRunRecord,
    EvaluationRunRequest,
    HumanReviewRequest,
    MarketplaceModelDetail,
    ModelPromotionRecord,
    PromotionCreateRequest,
    ProviderModelTelemetrySummary,
    TelemetryEventRecord,
)
from app.domain.models import Permission, TenantContext, TenantRole
from app.domain.providers import ModelFamily, ModelRegistryEntry, ServingProvider
from app.evaluation.engine import (
    aggregate_provider_telemetry,
    execute_benchmark_evaluation,
    execute_compare_session,
)
from app.gateway.service import UnifiedGatewayService
from app.providers.registry import ProviderAdapterFactory
from app.repositories.base import RouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

router = APIRouter(tags=["Telemetry, Marketplace & Model Intelligence"])


def _principal_from_ctx(ctx: TenantContext) -> GatewayPrincipal:
    return GatewayPrincipal(
        tenant_id=ctx.tenant_id,
        auth_mode="firebase_user",
        actor_uid=ctx.user.uid,
        scopes=[p.value for p in ctx.permissions],
    )


def _gateway_service(
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
    circuit_breakers: CircuitBreakerRegistry = Depends(get_circuit_breakers),
) -> UnifiedGatewayService:
    return UnifiedGatewayService(
        repo=repo,
        secret_store=secret_store,
        adapter_factory=adapter_factory,
        circuit_breakers=circuit_breakers,
    )


# =============================================================================
# Phase 6 — Real Firestore Telemetry & Provider Intelligence
# =============================================================================


@router.get("/telemetry/providers", response_model=List[ProviderModelTelemetrySummary])
def get_provider_telemetry_summary(
    limit: int = Query(default=200, ge=1, le=300),
    ctx: TenantContext = Depends(require_permission(Permission.USAGE_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ProviderModelTelemetrySummary]:
    events = repo.list_telemetry_events(ctx.tenant_id, limit=limit)
    return aggregate_provider_telemetry(events)


@router.get("/telemetry/events", response_model=List[TelemetryEventRecord])
def list_telemetry_events(
    limit: int = Query(default=100, ge=1, le=300),
    ctx: TenantContext = Depends(require_permission(Permission.USAGE_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[TelemetryEventRecord]:
    return repo.list_telemetry_events(ctx.tenant_id, limit=limit)


# =============================================================================
# Phase 7 — Model Marketplace & Discovery
# =============================================================================


@router.get("/marketplace/models", response_model=List[ModelRegistryEntry])
def search_marketplace_models(
    search: Optional[str] = Query(default=None),
    serving_provider: Optional[ServingProvider] = Query(default=None),
    model_family: Optional[ModelFamily] = Query(default=None),
    modality: Optional[str] = Query(default=None),
    max_input_price_usd: Optional[float] = Query(default=None, ge=0.0),
    min_context_window: Optional[int] = Query(default=None, ge=1),
    supports_tools: Optional[bool] = Query(default=None),
    supports_vision: Optional[bool] = Query(default=None),
    supports_reasoning: Optional[bool] = Query(default=None),
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ModelRegistryEntry]:
    items = repo.list_models(
        ctx.tenant_id,
        serving_provider=serving_provider,
        model_family=model_family,
        modality=modality,
        enabled_only=True,
        limit=250,
    )
    if search:
        q = search.strip().lower()
        items = [
            m
            for m in items
            if q in m.model_id.lower()
            or q in m.display_name.lower()
            or q in m.model_family.value.lower()
            or q in m.serving_provider.value.lower()
        ]
    if max_input_price_usd is not None:
        items = [
            m
            for m in items
            if m.input_price_per_million_usd is not None
            and m.input_price_per_million_usd <= max_input_price_usd
        ]
    if min_context_window is not None:
        items = [
            m for m in items if m.context_window is not None and m.context_window >= min_context_window
        ]
    if supports_tools is True:
        items = [m for m in items if m.supports_tools is True]
    if supports_vision is True:
        items = [m for m in items if m.supports_vision is True or "image" in m.modalities]
    if supports_reasoning is True:
        items = [m for m in items if m.supports_reasoning is True]
    return items


@router.get("/marketplace/models/{entry_id}", response_model=MarketplaceModelDetail)
def get_marketplace_model_detail(
    entry_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> MarketplaceModelDetail:
    models = repo.list_models(ctx.tenant_id, limit=250)
    target = next((m for m in models if m.entry_id == entry_id), None)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model not found.")

    events = repo.list_telemetry_events(ctx.tenant_id, limit=200)
    summaries = aggregate_provider_telemetry(events)
    tel = next(
        (
            s
            for s in summaries
            if s.connection_id == target.connection_id and s.model_id == target.model_id
        ),
        None,
    )

    evals = repo.list_evaluations(ctx.tenant_id, limit=50)
    matching_scores: List[float] = []
    for ev in evals:
        for sc in ev.scorecards:
            if sc.model_id == target.model_id and sc.serving_provider == target.serving_provider:
                matching_scores.append(sc.avg_score)

    return MarketplaceModelDetail(
        model=target,
        telemetry=tel,
        evalRunsCount=len(matching_scores),
        avgEvalScore=(
            round(sum(matching_scores) / len(matching_scores), 4) if matching_scores else None
        ),
    )


# =============================================================================
# Phase 8 — Compare Mode (Concurrency + Budget Guarded, Tenant-Isolated)
# =============================================================================


@router.post("/compare", response_model=ComparisonSessionRecord, status_code=status.HTTP_201_CREATED)
async def run_model_comparison(
    req: CompareRunRequest,
    ctx: TenantContext = Depends(require_permission(Permission.GATEWAY_INVOKE)),
    repo: RouteLLMRepository = Depends(get_repository),
    svc: UnifiedGatewayService = Depends(_gateway_service),
) -> ComparisonSessionRecord:
    session = await execute_compare_session(
        principal=_principal_from_ctx(ctx),
        owner_uid=ctx.user.uid,
        req=req,
        gateway_service=svc,
    )
    return repo.save_comparison(ctx.tenant_id, session)


@router.get("/compare", response_model=List[ComparisonSessionRecord])
def list_comparisons(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ComparisonSessionRecord]:
    return repo.list_comparisons(ctx.tenant_id, limit=limit)


@router.get("/compare/{comparison_id}", response_model=ComparisonSessionRecord)
def get_comparison_detail(
    comparison_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ComparisonSessionRecord:
    rec = repo.get_comparison(ctx.tenant_id, comparison_id)
    if rec is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comparison not found.")
    return rec


# =============================================================================
# Phase 8 — Benchmarks, Evaluations, Human Review & Model Promotions
# =============================================================================


@router.post("/benchmarks", response_model=BenchmarkRecord, status_code=status.HTTP_201_CREATED)
def create_benchmark(
    req: BenchmarkCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.EVALUATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> BenchmarkRecord:
    return repo.create_benchmark(ctx.tenant_id, ctx.user.uid, req)


@router.get("/benchmarks", response_model=List[BenchmarkRecord])
def list_benchmarks(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.EVALUATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[BenchmarkRecord]:
    return repo.list_benchmarks(ctx.tenant_id, limit=limit)


@router.delete("/benchmarks/{benchmark_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_benchmark(
    benchmark_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.EVALUATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    if not repo.delete_benchmark(ctx.tenant_id, ctx.user.uid, benchmark_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Benchmark not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/evaluations/run", response_model=EvaluationRunRecord, status_code=status.HTTP_201_CREATED
)
async def run_evaluation(
    req: EvaluationRunRequest,
    ctx: TenantContext = Depends(require_permission(Permission.EVALUATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    svc: UnifiedGatewayService = Depends(_gateway_service),
) -> EvaluationRunRecord:
    benchmark = repo.get_benchmark(ctx.tenant_id, req.benchmark_id)
    if benchmark is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Benchmark not found.")
    baseline = (
        repo.get_evaluation(ctx.tenant_id, req.baseline_evaluation_id)
        if req.baseline_evaluation_id
        else None
    )
    record = await execute_benchmark_evaluation(
        principal=_principal_from_ctx(ctx),
        actor_uid=ctx.user.uid,
        benchmark=benchmark,
        req=req,
        baseline=baseline,
        gateway_service=svc,
    )
    return repo.save_evaluation(ctx.tenant_id, record)


@router.get("/evaluations", response_model=List[EvaluationRunRecord])
def list_evaluations(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.EVALUATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[EvaluationRunRecord]:
    return repo.list_evaluations(ctx.tenant_id, limit=limit)


@router.get("/evaluations/{evaluation_id}", response_model=EvaluationRunRecord)
def get_evaluation(
    evaluation_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.EVALUATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> EvaluationRunRecord:
    rec = repo.get_evaluation(ctx.tenant_id, evaluation_id)
    if rec is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evaluation not found.")
    return rec


@router.post("/evaluations/{evaluation_id}/human-review", response_model=EvaluationRunRecord)
def submit_human_review(
    evaluation_id: str,
    req: HumanReviewRequest,
    ctx: TenantContext = Depends(require_permission(Permission.EVALUATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> EvaluationRunRecord:
    updated = repo.add_evaluation_human_review(ctx.tenant_id, ctx.user.uid, evaluation_id, req)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evaluation not found.")
    return updated


@router.post("/promotions", response_model=ModelPromotionRecord, status_code=status.HTTP_201_CREATED)
def create_model_promotion(
    req: PromotionCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ModelPromotionRecord:
    """Create a controlled shadow/canary rollout ONLY when backed by verified evaluation evidence."""
    ev = repo.get_evaluation(ctx.tenant_id, req.evaluation_id)
    if ev is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Referenced evaluationId not found in this tenant.",
        )
    sc = next((s for s in ev.scorecards if s.requested_model == req.candidate_model), None)
    if sc is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Candidate model '{req.candidate_model}' was not evaluated in '{req.evaluation_id}'.",
        )
    if sc.avg_score < req.min_eval_score:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Promotion blocked: observed evaluation score ({sc.avg_score}) is below "
                f"required threshold ({req.min_eval_score})."
            ),
        )
    rec = ModelPromotionRecord(
        promotionId=f"prm_{uuid.uuid4().hex[:14]}",
        tenantId=ctx.tenant_id,
        name=req.name.strip(),
        candidateModel=req.candidate_model,
        baselineModel=req.baseline_model,
        evaluationId=req.evaluation_id,
        observedEvalScore=sc.avg_score,
        minEvalScore=req.min_eval_score,
        stage=req.stage,
        canaryPercentage=0 if req.stage == "shadow" else req.canary_percentage,
        createdBy=ctx.user.uid,
    )
    return repo.save_promotion(ctx.tenant_id, ctx.user.uid, rec)


@router.get("/promotions", response_model=List[ModelPromotionRecord])
def list_model_promotions(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.EVALUATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ModelPromotionRecord]:
    return repo.list_promotions(ctx.tenant_id, limit=limit)


@router.post("/promotions/{promotion_id}/approve", response_model=ModelPromotionRecord)
def approve_model_promotion(
    promotion_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ModelPromotionRecord:
    updated = repo.update_promotion(
        ctx.tenant_id,
        ctx.user.uid,
        promotion_id,
        {"stage": "promoted", "canary_percentage": 100, "approved_by": ctx.user.uid},
    )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Promotion not found.")
    return updated


@router.post("/promotions/{promotion_id}/rollback", response_model=ModelPromotionRecord)
def rollback_model_promotion(
    promotion_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ModelPromotionRecord:
    updated = repo.update_promotion(
        ctx.tenant_id,
        ctx.user.uid,
        promotion_id,
        {"stage": "rolled_back", "canary_percentage": 0},
    )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Promotion not found.")
    return updated


# =============================================================================
# Phase 8 — Strictly Private Playground Conversations
# =============================================================================


@router.get("/conversations", response_model=List[ConversationRecord])
def list_private_conversations(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[ConversationRecord]:
    return repo.list_conversations(ctx.tenant_id, ctx.user.uid, include_all_for_admin=False, limit=limit)


@router.post(
    "/conversations", response_model=ConversationRecord, status_code=status.HTTP_201_CREATED
)
def save_private_conversation(
    req: ConversationSaveRequest,
    ctx: TenantContext = Depends(require_permission(Permission.GATEWAY_INVOKE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ConversationRecord:
    return repo.save_conversation(ctx.tenant_id, ctx.user.uid, req)


@router.get("/conversations/{conversation_id}", response_model=ConversationRecord)
def get_private_conversation(
    conversation_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> ConversationRecord:
    rec = repo.get_conversation(ctx.tenant_id, conversation_id)
    is_admin = ctx.role in (TenantRole.OWNER, TenantRole.ADMIN)
    if rec is None or (rec.owner_uid != ctx.user.uid and not is_admin):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
    return rec


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_private_conversation(
    conversation_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.TENANT_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    rec = repo.get_conversation(ctx.tenant_id, conversation_id)
    is_admin = ctx.role in (TenantRole.OWNER, TenantRole.ADMIN)
    if rec is None or (rec.owner_uid != ctx.user.uid and not is_admin):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
    repo.delete_conversation(ctx.tenant_id, ctx.user.uid, conversation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)

