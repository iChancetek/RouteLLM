"""Domain contracts for the 3-Layer Intelligent Routing Engine, Routing Policies, and Circuit Breakers."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.domain.models import utc_now
from app.domain.providers import ModelFamily, ServingProvider


class RoutingStrategy(str, Enum):
    RULE_BASED = "rule_based"
    PREDICTIVE = "predictive"
    CASCADING = "cascading"
    RELIABILITY_POLICY = "reliability_policy"


class RoutingProfile(str, Enum):
    LOWEST_COST = "lowest_cost"
    HIGHEST_QUALITY = "highest_quality"
    LOWEST_LATENCY = "lowest_latency"
    BALANCED = "balanced"
    REASONING = "reasoning"
    CODING = "coding"
    RESEARCH = "research"
    LONG_CONTEXT = "long_context"
    MULTIMODAL = "multimodal"
    VISION = "vision"
    AUDIO = "audio"
    CUSTOM = "custom"


class TaskCategory(str, Enum):
    GENERAL_CONVERSATION = "general_conversation"
    CODING = "coding"
    COMPLEX_REASONING = "complex_reasoning"
    MATHEMATICS = "mathematics"
    RESEARCH = "research"
    CREATIVE_WRITING = "creative_writing"
    SUMMARIZATION = "summarization"
    DOCUMENT_ANALYSIS = "document_analysis"
    DATA_EXTRACTION = "data_extraction"
    CLASSIFICATION = "classification"
    TRANSLATION = "translation"
    IMAGE_UNDERSTANDING = "image_understanding"
    AUDIO_TRANSCRIPTION = "audio_transcription"
    VIDEO_UNDERSTANDING = "video_understanding"
    EMBEDDING_GENERATION = "embedding_generation"
    AGENT_TOOL_EXECUTION = "agent_tool_execution"


class CircuitState(str, Enum):
    HEALTHY = "healthy"
    DEGRADED = "degraded"
    OPEN = "open"
    HALF_OPEN = "half_open"


class ScoringWeights(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    cost_weight: float = Field(default=0.25, ge=0.0, le=1.0, alias="costWeight")
    latency_weight: float = Field(default=0.25, ge=0.0, le=1.0, alias="latencyWeight")
    quality_weight: float = Field(default=0.30, ge=0.0, le=1.0, alias="qualityWeight")
    reliability_weight: float = Field(default=0.20, ge=0.0, le=1.0, alias="reliabilityWeight")


class PromptAnalysis(BaseModel):
    """Stage 2 prompt signal inspection: complexity, intent, length, domain, latency, sensitivity."""

    model_config = ConfigDict(populate_by_name=True)

    intent: TaskCategory
    complexity_tier: Literal["simple", "moderate", "complex"] = Field(alias="complexityTier")
    complexity_score: float = Field(ge=0.0, le=1.0, alias="complexityScore")
    prompt_length_chars: int = Field(ge=0, alias="promptLengthChars")
    estimated_input_tokens: int = Field(ge=1, alias="estimatedInputTokens")
    domain: Literal[
        "software_engineering",
        "mathematics_science",
        "finance_legal",
        "data_analytics",
        "creative_content",
        "general",
    ] = "general"
    latency_need: Literal["ultra_low", "standard", "relaxed"] = Field(
        default="standard", alias="latencyNeed"
    )
    data_sensitivity: Literal["public", "internal", "sensitive_pii"] = Field(
        default="public", alias="dataSensitivity"
    )
    detected_pii_categories: List[str] = Field(
        default_factory=list, alias="detectedPiiCategories"
    )


class RoutingRule(BaseModel):
    """Deterministic condition -> model/endpoint rule for Rule-Based & Privacy-Locked routing."""

    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=1, max_length=80)
    match_tasks: List[TaskCategory] = Field(default_factory=list, alias="matchTasks")
    match_complexity: Optional[Literal["simple", "moderate", "complex"]] = Field(
        default=None, alias="matchComplexity"
    )
    match_data_sensitivity: Optional[Literal["public", "internal", "sensitive_pii"]] = Field(
        default=None, alias="matchDataSensitivity"
    )
    target_models: List[str] = Field(default_factory=list, alias="targetModels")
    require_private_endpoint: bool = Field(default=False, alias="requirePrivateEndpoint")


class CascadeEvent(BaseModel):
    """Audit record for Cascading Routing (cheap/fast first -> quality check -> optional escalation)."""

    model_config = ConfigDict(populate_by_name=True)

    initial_connection_id: str = Field(alias="initialConnectionId")
    initial_provider: ServingProvider = Field(alias="initialProvider")
    initial_model_id: str = Field(alias="initialModelId")
    escalated: bool = False
    escalated_to_connection_id: Optional[str] = Field(default=None, alias="escalatedToConnectionId")
    escalated_to_provider: Optional[ServingProvider] = Field(
        default=None, alias="escalatedToProvider"
    )
    escalated_to_model_id: Optional[str] = Field(default=None, alias="escalatedToModelId")
    quality_score: float = Field(alias="qualityScore")
    quality_passed: bool = Field(alias="qualityPassed")
    validation_reasons: List[str] = Field(default_factory=list, alias="validationReasons")


class RoutingPolicyCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=100)
    description: str = Field(default="", max_length=500)
    enabled: bool = True
    is_default: bool = Field(default=False, alias="isDefault")
    default_profile: RoutingProfile = Field(default=RoutingProfile.BALANCED, alias="defaultProfile")
    default_strategy: RoutingStrategy = Field(
        default=RoutingStrategy.PREDICTIVE, alias="defaultStrategy"
    )
    routing_rules: List[RoutingRule] = Field(default_factory=list, alias="routingRules")
    block_external_on_sensitive_data: bool = Field(
        default=False, alias="blockExternalOnSensitiveData"
    )
    cascade_min_quality_score: float = Field(
        default=0.70, ge=0.1, le=1.0, alias="cascadeMinQualityScore"
    )
    enable_load_balancing: bool = Field(default=True, alias="enableLoadBalancing")
    allowed_providers: List[ServingProvider] = Field(default_factory=list, alias="allowedProviders")
    blocked_providers: List[ServingProvider] = Field(default_factory=list, alias="blockedProviders")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    blocked_models: List[str] = Field(default_factory=list, alias="blockedModels")
    allowed_regions: List[str] = Field(default_factory=list, alias="allowedRegions")
    allow_same_provider_fallback: bool = Field(default=True, alias="allowSameProviderFallback")
    allow_cross_provider_fallback: bool = Field(default=True, alias="allowCrossProviderFallback")
    max_fallback_attempts: int = Field(default=2, ge=0, le=5, alias="maxFallbackAttempts")
    max_cost_per_million_input_usd: Optional[float] = Field(
        default=None, ge=0.0, alias="maxCostPerMillionInputUsd"
    )
    monthly_budget_usd: Optional[float] = Field(default=None, ge=0.0, alias="monthlyBudgetUsd")
    custom_weights: Optional[ScoringWeights] = Field(default=None, alias="customWeights")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    agent_id: Optional[str] = Field(default=None, alias="agentId")


class RoutingPolicyUpdateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    description: Optional[str] = Field(default=None, max_length=500)
    enabled: Optional[bool] = None
    is_default: Optional[bool] = Field(default=None, alias="isDefault")
    default_profile: Optional[RoutingProfile] = Field(default=None, alias="defaultProfile")
    default_strategy: Optional[RoutingStrategy] = Field(default=None, alias="defaultStrategy")
    routing_rules: Optional[List[RoutingRule]] = Field(default=None, alias="routingRules")
    block_external_on_sensitive_data: Optional[bool] = Field(
        default=None, alias="blockExternalOnSensitiveData"
    )
    cascade_min_quality_score: Optional[float] = Field(
        default=None, ge=0.1, le=1.0, alias="cascadeMinQualityScore"
    )
    enable_load_balancing: Optional[bool] = Field(default=None, alias="enableLoadBalancing")
    allowed_providers: Optional[List[ServingProvider]] = Field(
        default=None, alias="allowedProviders"
    )
    blocked_providers: Optional[List[ServingProvider]] = Field(
        default=None, alias="blockedProviders"
    )
    allowed_models: Optional[List[str]] = Field(default=None, alias="allowedModels")
    blocked_models: Optional[List[str]] = Field(default=None, alias="blockedModels")
    allowed_regions: Optional[List[str]] = Field(default=None, alias="allowedRegions")
    allow_same_provider_fallback: Optional[bool] = Field(
        default=None, alias="allowSameProviderFallback"
    )
    allow_cross_provider_fallback: Optional[bool] = Field(
        default=None, alias="allowCrossProviderFallback"
    )
    max_fallback_attempts: Optional[int] = Field(
        default=None, ge=0, le=5, alias="maxFallbackAttempts"
    )
    max_cost_per_million_input_usd: Optional[float] = Field(
        default=None, ge=0.0, alias="maxCostPerMillionInputUsd"
    )
    monthly_budget_usd: Optional[float] = Field(default=None, ge=0.0, alias="monthlyBudgetUsd")
    custom_weights: Optional[ScoringWeights] = Field(default=None, alias="customWeights")


class RoutingPolicyRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    policy_id: str = Field(alias="policyId")
    tenant_id: str = Field(alias="tenantId")
    version: int = 1
    name: str
    description: str = ""
    enabled: bool = True
    is_default: bool = Field(default=False, alias="isDefault")
    default_profile: RoutingProfile = Field(default=RoutingProfile.BALANCED, alias="defaultProfile")
    default_strategy: RoutingStrategy = Field(
        default=RoutingStrategy.PREDICTIVE, alias="defaultStrategy"
    )
    routing_rules: List[RoutingRule] = Field(default_factory=list, alias="routingRules")
    block_external_on_sensitive_data: bool = Field(
        default=False, alias="blockExternalOnSensitiveData"
    )
    cascade_min_quality_score: float = Field(
        default=0.70, ge=0.1, le=1.0, alias="cascadeMinQualityScore"
    )
    enable_load_balancing: bool = Field(default=True, alias="enableLoadBalancing")
    allowed_providers: List[ServingProvider] = Field(default_factory=list, alias="allowedProviders")
    blocked_providers: List[ServingProvider] = Field(default_factory=list, alias="blockedProviders")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    blocked_models: List[str] = Field(default_factory=list, alias="blockedModels")
    allowed_regions: List[str] = Field(default_factory=list, alias="allowedRegions")
    allow_same_provider_fallback: bool = Field(default=True, alias="allowSameProviderFallback")
    allow_cross_provider_fallback: bool = Field(default=True, alias="allowCrossProviderFallback")
    max_fallback_attempts: int = Field(default=2, alias="maxFallbackAttempts")
    max_cost_per_million_input_usd: Optional[float] = Field(
        default=None, alias="maxCostPerMillionInputUsd"
    )
    monthly_budget_usd: Optional[float] = Field(default=None, alias="monthlyBudgetUsd")
    custom_weights: Optional[ScoringWeights] = Field(default=None, alias="customWeights")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    agent_id: Optional[str] = Field(default=None, alias="agentId")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class CandidateEvaluation(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    entry_id: str = Field(alias="entryId")
    connection_id: str = Field(alias="connectionId")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    model_id: str = Field(alias="modelId")
    model_family: ModelFamily = Field(alias="modelFamily")
    eligible: bool
    exclusion_reasons: List[str] = Field(default_factory=list, alias="exclusionReasons")
    total_score: Optional[float] = Field(default=None, alias="totalScore")
    score_breakdown: Dict[str, float] = Field(default_factory=dict, alias="scoreBreakdown")
    circuit_state: CircuitState = Field(default=CircuitState.HEALTHY, alias="circuitState")


class FallbackEvent(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    from_connection_id: str = Field(alias="fromConnectionId")
    from_provider: ServingProvider = Field(alias="fromProvider")
    from_model_id: str = Field(alias="fromModelId")
    to_connection_id: str = Field(alias="toConnectionId")
    to_provider: ServingProvider = Field(alias="toProvider")
    to_model_id: str = Field(alias="toModelId")
    fallback_scope: Literal["same_provider", "cross_provider"] = Field(alias="fallbackScope")
    error_kind: str = Field(alias="errorKind")
    reason: str


class RoutingDecisionRecord(BaseModel):
    """Explainable, auditable routing record persisted with every gateway execution."""

    model_config = ConfigDict(populate_by_name=True)

    mode: Literal["direct", "auto"]
    strategy: RoutingStrategy = Field(default=RoutingStrategy.PREDICTIVE)
    matched_rule_name: Optional[str] = Field(default=None, alias="matchedRuleName")
    requested_model_or_alias: str = Field(alias="requestedModelOrAlias")
    resolved_profile: RoutingProfile = Field(alias="resolvedProfile")
    detected_task_category: TaskCategory = Field(alias="detectedTaskCategory")
    prompt_analysis: Optional[PromptAnalysis] = Field(default=None, alias="promptAnalysis")
    estimated_input_tokens: int = Field(alias="estimatedInputTokens")
    required_modalities: List[str] = Field(default_factory=list, alias="requiredModalities")
    requires_tools: bool = Field(default=False, alias="requiresTools")
    requires_structured_outputs: bool = Field(default=False, alias="requiresStructuredOutputs")
    policy_id: Optional[str] = Field(default=None, alias="policyId")
    policy_version: Optional[int] = Field(default=None, alias="policyVersion")
    routing_scope: Literal["single_provider", "same_provider", "cross_provider"] = Field(
        alias="routingScope"
    )
    selected_connection_id: str = Field(alias="selectedConnectionId")
    selected_serving_provider: ServingProvider = Field(alias="selectedServingProvider")
    selected_model_id: str = Field(alias="selectedModelId")
    selected_model_family: ModelFamily = Field(alias="selectedModelFamily")
    candidates_evaluated: List[CandidateEvaluation] = Field(
        default_factory=list, alias="candidatesEvaluated"
    )
    fallback_events: List[FallbackEvent] = Field(default_factory=list, alias="fallbackEvents")
    cascade_events: List[CascadeEvent] = Field(default_factory=list, alias="cascadeEvents")
    pipeline_stages: List[Dict[str, Any]] = Field(default_factory=list, alias="pipelineStages")


class CircuitBreakerSnapshot(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    tenant_id: str = Field(alias="tenantId")
    connection_id: str = Field(alias="connectionId")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    model_id: str = Field(alias="modelId")
    state: CircuitState
    consecutive_failures: int = Field(alias="consecutiveFailures")
    total_requests: int = Field(alias="totalRequests")
    error_rate: float = Field(alias="errorRate")
    avg_latency_ms: Optional[float] = Field(default=None, alias="avgLatencyMs")
    last_error_kind: Optional[str] = Field(default=None, alias="lastErrorKind")


class RoutingEvaluateRequest(BaseModel):
    """Dry-run explainable routing simulation payload for /v1/routing/evaluate & /v1/models/route."""

    model_config = ConfigDict(populate_by_name=True)

    model: str = "auto"
    messages: List[Dict[str, Any]] = Field(min_length=1)
    routing_profile: Optional[RoutingProfile] = Field(default=None, alias="routingProfile")
    routing_strategy: Optional[RoutingStrategy] = Field(default=None, alias="routingStrategy")
    policy_id: Optional[str] = Field(default=None, alias="policyId")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    agent_id: Optional[str] = Field(default=None, alias="agentId")
    tools: Optional[List[Dict[str, Any]]] = None
    response_format: Optional[Dict[str, Any]] = Field(default=None, alias="responseFormat")
    stream: bool = False

