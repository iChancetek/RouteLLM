"""Domain contracts for Phase 6 Telemetry, Phase 7 Marketplace, and Phase 8 Playground / Compare / Evaluations / Promotions."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.domain.models import utc_now
from app.domain.providers import (
    MetadataProvenance,
    ModelFamily,
    ModelRegistryEntry,
    ServingProvider,
)


# =============================================================================
# Phase 6 — Historical Firestore Telemetry & Provider Intelligence
# =============================================================================


class TelemetryEventRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    event_id: str = Field(alias="eventId")
    tenant_id: str = Field(alias="tenantId")
    request_id: str = Field(alias="requestId")
    provider_connection_id: str = Field(alias="providerConnectionId")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    model_id: str = Field(alias="modelId")
    model_family: ModelFamily = Field(alias="modelFamily")
    status: Literal["succeeded", "failed", "cancelled"]
    latency_ms: float = Field(alias="latencyMs")
    ttft_ms: Optional[float] = Field(default=None, alias="ttftMs")
    tokens_per_second: Optional[float] = Field(default=None, alias="tokensPerSecond")
    input_tokens: int = Field(default=0, alias="inputTokens")
    output_tokens: int = Field(default=0, alias="outputTokens")
    http_status: Optional[int] = Field(default=None, alias="httpStatus")
    error_kind: Optional[str] = Field(default=None, alias="errorKind")
    fallback_count: int = Field(default=0, alias="fallbackCount")
    recorded_at: datetime = Field(default_factory=utc_now, alias="recordedAt")
    expires_at: datetime = Field(alias="expiresAt")


class ProviderModelTelemetrySummary(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    connection_id: str = Field(alias="connectionId")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    model_id: str = Field(alias="modelId")
    model_family: ModelFamily = Field(alias="modelFamily")
    sample_count: int = Field(alias="sampleCount")
    success_rate: float = Field(alias="successRate")
    avg_latency_ms: float = Field(alias="avgLatencyMs")
    avg_ttft_ms: Optional[float] = Field(default=None, alias="avgTtftMs")
    avg_tps: Optional[float] = Field(default=None, alias="avgTps")
    rate_limit_429_count: int = Field(alias="rateLimit429Count")
    server_5xx_count: int = Field(alias="server5xxCount")
    failover_count: int = Field(alias="failoverCount")


# =============================================================================
# Phase 7 — Model Marketplace Detail Enrichment
# =============================================================================


class MarketplaceModelDetail(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    model: ModelRegistryEntry
    telemetry: Optional[ProviderModelTelemetrySummary] = None
    eval_runs_count: int = Field(default=0, alias="evalRunsCount")
    avg_eval_score: Optional[float] = Field(default=None, alias="avgEvalScore")


# =============================================================================
# Phase 8 — Compare Mode, Private Playground Conversations, Benchmarks, Evals, Promotions
# =============================================================================


class CompareRunRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    title: str = Field(default="Model Comparison", min_length=1, max_length=140)
    models: List[str] = Field(min_length=2, max_length=6)
    system_prompt: Optional[str] = Field(default=None, alias="systemPrompt")
    prompt: str = Field(min_length=1)
    temperature: Optional[float] = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: Optional[int] = Field(default=512, ge=1, alias="maxTokens")
    max_concurrency: int = Field(default=3, ge=1, le=4, alias="maxConcurrency")
    max_budget_usd: Optional[float] = Field(default=None, ge=0.0, alias="maxBudgetUsd")


class CompareModelOutput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    requested_model: str = Field(alias="requestedModel")
    resolved_model_id: Optional[str] = Field(default=None, alias="resolvedModelId")
    serving_provider: Optional[ServingProvider] = Field(default=None, alias="servingProvider")
    model_family: Optional[ModelFamily] = Field(default=None, alias="modelFamily")
    status: Literal["succeeded", "failed", "skipped_budget"]
    content: str = ""
    reasoning_content: Optional[str] = Field(default=None, alias="reasoningContent")
    error_message: Optional[str] = Field(default=None, alias="errorMessage")
    latency_ms: float = Field(default=0.0, alias="latencyMs")
    input_tokens: int = Field(default=0, alias="inputTokens")
    output_tokens: int = Field(default=0, alias="outputTokens")
    total_tokens: int = Field(default=0, alias="totalTokens")
    estimated_cost_usd: Optional[float] = Field(default=None, alias="estimatedCostUsd")
    pricing_provenance: MetadataProvenance = Field(
        default=MetadataProvenance.UNKNOWN, alias="pricingProvenance"
    )
    request_id: Optional[str] = Field(default=None, alias="requestId")


class ComparisonSessionRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    comparison_id: str = Field(alias="comparisonId")
    tenant_id: str = Field(alias="tenantId")
    owner_uid: str = Field(alias="ownerUid")
    title: str
    system_prompt: Optional[str] = Field(default=None, alias="systemPrompt")
    prompt: str
    max_concurrency: int = Field(alias="maxConcurrency")
    max_budget_usd: Optional[float] = Field(default=None, alias="maxBudgetUsd")
    total_estimated_cost_usd: float = Field(default=0.0, alias="totalEstimatedCostUsd")
    results: List[CompareModelOutput] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class BenchmarkCase(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    case_id: str = Field(min_length=1, max_length=64, alias="caseId")
    prompt: str = Field(min_length=1)
    system_prompt: Optional[str] = Field(default=None, alias="systemPrompt")
    expected_contains: List[str] = Field(default_factory=list, alias="expectedContains")
    expected_exact: Optional[str] = Field(default=None, alias="expectedExact")
    expected_regex: Optional[str] = Field(default=None, alias="expectedRegex")
    require_valid_json: bool = Field(default=False, alias="requireValidJson")
    required_json_keys: List[str] = Field(default_factory=list, alias="requiredJsonKeys")
    max_latency_ms: Optional[float] = Field(default=None, ge=1.0, alias="maxLatencyMs")


class BenchmarkCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    domain: str = Field(default="general", max_length=64)
    cases: List[BenchmarkCase] = Field(min_length=1, max_length=50)


class BenchmarkRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    benchmark_id: str = Field(alias="benchmarkId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    description: str = ""
    domain: str = "general"
    cases: List[BenchmarkCase]
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class EvaluationRunRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    benchmark_id: str = Field(alias="benchmarkId")
    models: List[str] = Field(min_length=1, max_length=5)
    baseline_evaluation_id: Optional[str] = Field(default=None, alias="baselineEvaluationId")
    max_tokens: int = Field(default=512, ge=1, alias="maxTokens")
    temperature: float = Field(default=0.0, ge=0.0, le=2.0)


class EvaluationCaseOutcome(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    case_id: str = Field(alias="caseId")
    passed: bool
    score: float
    checks: Dict[str, bool] = Field(default_factory=dict)
    output_preview: str = Field(default="", alias="outputPreview")
    latency_ms: float = Field(default=0.0, alias="latencyMs")
    total_tokens: int = Field(default=0, alias="totalTokens")
    estimated_cost_usd: Optional[float] = Field(default=None, alias="estimatedCostUsd")
    error_message: Optional[str] = Field(default=None, alias="errorMessage")


class ModelEvaluationScorecard(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    requested_model: str = Field(alias="requestedModel")
    serving_provider: Optional[ServingProvider] = Field(default=None, alias="servingProvider")
    model_id: Optional[str] = Field(default=None, alias="modelId")
    pass_rate: float = Field(alias="passRate")
    avg_score: float = Field(alias="avgScore")
    avg_latency_ms: float = Field(alias="avgLatencyMs")
    total_tokens: int = Field(alias="totalTokens")
    total_estimated_cost_usd: float = Field(alias="totalEstimatedCostUsd")
    regression_delta: Optional[float] = Field(default=None, alias="regressionDelta")
    outcomes: List[EvaluationCaseOutcome] = Field(default_factory=list)


class HumanReviewRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    human_score: float = Field(ge=0.0, le=1.0, alias="humanScore")
    notes: str = Field(default="", max_length=1000)
    verdict: Literal["approved", "rejected", "needs_review"] = "approved"


class EvaluationRunRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    evaluation_id: str = Field(alias="evaluationId")
    tenant_id: str = Field(alias="tenantId")
    benchmark_id: str = Field(alias="benchmarkId")
    benchmark_name: str = Field(alias="benchmarkName")
    baseline_evaluation_id: Optional[str] = Field(default=None, alias="baselineEvaluationId")
    evaluation_method: Literal["deterministic_rules", "human_reviewed"] = Field(
        default="deterministic_rules", alias="evaluationMethod"
    )
    scorecards: List[ModelEvaluationScorecard] = Field(default_factory=list)
    human_score: Optional[float] = Field(default=None, alias="humanScore")
    human_notes: Optional[str] = Field(default=None, alias="humanNotes")
    human_verdict: Optional[Literal["approved", "rejected", "needs_review"]] = Field(
        default=None, alias="humanVerdict"
    )
    reviewed_by: Optional[str] = Field(default=None, alias="reviewedBy")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class PromotionCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=100)
    candidate_model: str = Field(min_length=1, alias="candidateModel")
    baseline_model: str = Field(min_length=1, alias="baselineModel")
    evaluation_id: str = Field(alias="evaluationId")
    min_eval_score: float = Field(default=0.80, ge=0.0, le=1.0, alias="minEvalScore")
    stage: Literal["shadow", "canary"] = "shadow"
    canary_percentage: int = Field(default=10, ge=0, le=100, alias="canaryPercentage")


class ModelPromotionRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    promotion_id: str = Field(alias="promotionId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    candidate_model: str = Field(alias="candidateModel")
    baseline_model: str = Field(alias="baselineModel")
    evaluation_id: str = Field(alias="evaluationId")
    observed_eval_score: float = Field(alias="observedEvalScore")
    min_eval_score: float = Field(alias="minEvalScore")
    stage: Literal["shadow", "canary", "promoted", "rolled_back"]
    canary_percentage: int = Field(alias="canaryPercentage")
    approved_by: Optional[str] = Field(default=None, alias="approvedBy")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class ConversationMessageItem(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str
    model: Optional[str] = None
    serving_provider: Optional[str] = None
    latency_ms: Optional[float] = None
    total_tokens: Optional[int] = None
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class ConversationSaveRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    title: str = Field(min_length=1, max_length=120)
    mode: Literal["direct", "auto"] = "direct"
    model_or_alias: str = Field(alias="modelOrAlias")
    system_prompt: Optional[str] = Field(default=None, alias="systemPrompt")
    messages: List[ConversationMessageItem] = Field(default_factory=list)


class ConversationRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    conversation_id: str = Field(alias="conversationId")
    tenant_id: str = Field(alias="tenantId")
    owner_uid: str = Field(alias="ownerUid")
    title: str
    mode: Literal["direct", "auto"] = "direct"
    model_or_alias: str = Field(alias="modelOrAlias")
    system_prompt: Optional[str] = Field(default=None, alias="systemPrompt")
    messages: List[ConversationMessageItem] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")

