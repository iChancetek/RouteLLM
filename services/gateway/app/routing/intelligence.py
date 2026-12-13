"""Layer 2 Intelligence Engine: zero-LLM task classification, model aliases, and multi-factor scoring."""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

from app.domain.providers import (
    CanonicalRequest,
    ModelRegistryEntry,
    ProviderConnectionRecord,
)
from app.domain.routing import (
    CircuitState,
    RoutingProfile,
    ScoringWeights,
    TaskCategory,
)
from app.routing.circuit_breaker import CircuitBreakerRegistry

MODEL_ALIAS_MAP: Dict[str, RoutingProfile] = {
    "auto": RoutingProfile.BALANCED,
    "fast": RoutingProfile.LOWEST_LATENCY,
    "balanced": RoutingProfile.BALANCED,
    "cheap": RoutingProfile.LOWEST_COST,
    "lowest-cost": RoutingProfile.LOWEST_COST,
    "quality": RoutingProfile.HIGHEST_QUALITY,
    "reasoning": RoutingProfile.REASONING,
    "coding": RoutingProfile.CODING,
    "research": RoutingProfile.RESEARCH,
    "long-context": RoutingProfile.LONG_CONTEXT,
    "multimodal": RoutingProfile.MULTIMODAL,
    "vision": RoutingProfile.VISION,
    "audio": RoutingProfile.AUDIO,
    "embedding": RoutingProfile.BALANCED,
}

PROFILE_WEIGHTS: Dict[RoutingProfile, ScoringWeights] = {
    RoutingProfile.LOWEST_COST: ScoringWeights(
        costWeight=0.60, latencyWeight=0.15, qualityWeight=0.10, reliabilityWeight=0.15
    ),
    RoutingProfile.LOWEST_LATENCY: ScoringWeights(
        costWeight=0.15, latencyWeight=0.55, qualityWeight=0.10, reliabilityWeight=0.20
    ),
    RoutingProfile.HIGHEST_QUALITY: ScoringWeights(
        costWeight=0.05, latencyWeight=0.10, qualityWeight=0.65, reliabilityWeight=0.20
    ),
    RoutingProfile.BALANCED: ScoringWeights(
        costWeight=0.25, latencyWeight=0.25, qualityWeight=0.30, reliabilityWeight=0.20
    ),
    RoutingProfile.REASONING: ScoringWeights(
        costWeight=0.05, latencyWeight=0.10, qualityWeight=0.70, reliabilityWeight=0.15
    ),
    RoutingProfile.CODING: ScoringWeights(
        costWeight=0.10, latencyWeight=0.20, qualityWeight=0.55, reliabilityWeight=0.15
    ),
    RoutingProfile.RESEARCH: ScoringWeights(
        costWeight=0.10, latencyWeight=0.10, qualityWeight=0.65, reliabilityWeight=0.15
    ),
    RoutingProfile.LONG_CONTEXT: ScoringWeights(
        costWeight=0.15, latencyWeight=0.15, qualityWeight=0.55, reliabilityWeight=0.15
    ),
    RoutingProfile.MULTIMODAL: ScoringWeights(
        costWeight=0.15, latencyWeight=0.20, qualityWeight=0.45, reliabilityWeight=0.20
    ),
    RoutingProfile.VISION: ScoringWeights(
        costWeight=0.15, latencyWeight=0.20, qualityWeight=0.45, reliabilityWeight=0.20
    ),
    RoutingProfile.AUDIO: ScoringWeights(
        costWeight=0.15, latencyWeight=0.25, qualityWeight=0.40, reliabilityWeight=0.20
    ),
    RoutingProfile.CUSTOM: ScoringWeights(
        costWeight=0.25, latencyWeight=0.25, qualityWeight=0.30, reliabilityWeight=0.20
    ),
}

_CODING_PATTERNS = re.compile(
    r"(```|def\s+\w+\(|function\s+\w+\(|class\s+\w+|SELECT\s+.+\s+FROM|import\s+\w+|refactor|debug|typescript|python|fastapi|sql|stack\s*trace)",
    re.IGNORECASE,
)
_MATH_PATTERNS = re.compile(
    r"(\bintegral\b|\bderivative\b|\bproof\b|\btheorem\b|\bmatrix\b|\bequation\b|\bsolve for\b|\bprobability\b)",
    re.IGNORECASE,
)
_REASONING_PATTERNS = re.compile(
    r"(\bstep[- ]by[- ]step\b|\barchitect\b|\btrade[- ]?off\b|\banalyze\b|\bcompare and contrast\b|\broot cause\b|\bstrategy\b)",
    re.IGNORECASE,
)
_SUMMARY_PATTERNS = re.compile(r"(\bsummarize\b|\btl;?dr\b|\bexecutive summary\b)", re.IGNORECASE)
_EXTRACT_PATTERNS = re.compile(r"(\bextract\b|\bjson\b|\bparse\b|\bstructured\b|\bschema\b)", re.IGNORECASE)
_TRANSLATE_PATTERNS = re.compile(r"(\btranslate\b|\btranslation\b)", re.IGNORECASE)


def is_routing_alias(model_or_alias: str) -> bool:
    return model_or_alias.strip().lower() in MODEL_ALIAS_MAP


def resolve_alias_profile(
    model_or_alias: str, explicit_profile: Optional[RoutingProfile] = None
) -> RoutingProfile:
    if explicit_profile is not None:
        return explicit_profile
    return MODEL_ALIAS_MAP.get(model_or_alias.strip().lower(), RoutingProfile.BALANCED)


def _concat_text(request: CanonicalRequest) -> str:
    chunks: List[str] = []
    for msg in request.messages:
        if isinstance(msg.content, str):
            chunks.append(msg.content)
        else:
            for part in msg.content:
                if part.text:
                    chunks.append(part.text)
    return "\n".join(chunks)


def estimate_input_tokens(request: CanonicalRequest) -> int:
    text = _concat_text(request)
    # Conservative ~4 chars/token estimate plus message framing overhead
    return max(1, (len(text) // 4) + len(request.messages) * 4)


def classify_request_task(
    request: CanonicalRequest, required_modalities: List[str]
) -> TaskCategory:
    """Zero-LLM deterministic task classifier running in sub-millisecond latency."""
    if "video" in required_modalities:
        return TaskCategory.VIDEO_UNDERSTANDING
    if "audio" in required_modalities:
        return TaskCategory.AUDIO_TRANSCRIPTION
    if "image" in required_modalities:
        return TaskCategory.IMAGE_UNDERSTANDING
    if "embedding" in required_modalities:
        return TaskCategory.EMBEDDING_GENERATION
    if request.tools:
        return TaskCategory.AGENT_TOOL_EXECUTION
    if request.response_format and request.response_format.type in ("json_object", "json_schema"):
        return TaskCategory.DATA_EXTRACTION

    text = _concat_text(request)
    est_tokens = estimate_input_tokens(request)

    if est_tokens >= 12000:
        return TaskCategory.DOCUMENT_ANALYSIS
    if _CODING_PATTERNS.search(text):
        return TaskCategory.CODING
    if _MATH_PATTERNS.search(text):
        return TaskCategory.MATHEMATICS
    if _REASONING_PATTERNS.search(text):
        return TaskCategory.COMPLEX_REASONING
    if _EXTRACT_PATTERNS.search(text):
        return TaskCategory.DATA_EXTRACTION
    if _SUMMARY_PATTERNS.search(text):
        return TaskCategory.SUMMARIZATION
    if _TRANSLATE_PATTERNS.search(text):
        return TaskCategory.TRANSLATION
    return TaskCategory.GENERAL_CONVERSATION


def score_candidate(
    *,
    connection: ProviderConnectionRecord,
    model: ModelRegistryEntry,
    profile: RoutingProfile,
    task: TaskCategory,
    circuit_state: CircuitState,
    avg_latency_ms: Optional[float],
    max_verified_price: float,
    max_observed_latency: float,
    max_context_window: int,
    weights: ScoringWeights,
) -> Tuple[float, Dict[str, float]]:
    """Compute explainable [0.0, 1.0] multi-factor score for a policy-eligible candidate."""
    # 1. Cost score: lower verified input+output price scores closer to 1.0; unknown -> neutral 0.5
    if model.input_price_per_million_usd is not None:
        blended_price = float(model.input_price_per_million_usd) + float(
            model.output_price_per_million_usd or model.input_price_per_million_usd
        )
        if max_verified_price > 0:
            cost_score = max(0.0, 1.0 - (blended_price / (max_verified_price * 1.05)))
        else:
            cost_score = 1.0
    else:
        cost_score = 0.5

    # 2. Latency score: lower observed latency (circuit tracker or health check) scores closer to 1.0
    lat = avg_latency_ms if avg_latency_ms is not None else connection.last_latency_ms
    if lat is not None and max_observed_latency > 0:
        latency_score = max(0.0, 1.0 - (lat / (max_observed_latency * 1.15)))
    else:
        latency_score = 0.5

    # 3. Quality & Task Suitability score (based ONLY on verifiable model capabilities & explicit tier signals)
    quality_score = 0.55
    if task in (TaskCategory.COMPLEX_REASONING, TaskCategory.MATHEMATICS) or profile == RoutingProfile.REASONING:
        if model.supports_reasoning:
            quality_score += 0.35
    if task == TaskCategory.DOCUMENT_ANALYSIS or profile == RoutingProfile.LONG_CONTEXT:
        if model.context_window and max_context_window > 0:
            quality_score += 0.35 * min(1.0, model.context_window / max_context_window)
    if task == TaskCategory.AGENT_TOOL_EXECUTION and model.supports_tools:
        quality_score += 0.25
    if task == TaskCategory.IMAGE_UNDERSTANDING and model.supports_vision:
        quality_score += 0.25
    # Higher verified capability richness + priority tie-breaker for quality profile
    if profile == RoutingProfile.HIGHEST_QUALITY:
        if model.supports_reasoning:
            quality_score += 0.15
        if model.supports_tools:
            quality_score += 0.10
        if model.context_window and max_context_window > 0:
            quality_score += 0.15 * (model.context_window / max_context_window)
    # Connection priority tie-breaker (priority 1 is highest, 1000 lowest)
    priority_bonus = max(0.0, (1000 - connection.priority) / 10000.0)
    quality_score = min(1.0, quality_score + priority_bonus)

    # 4. Reliability score from real circuit breaker & health status
    reliability_map = {
        CircuitState.HEALTHY: 1.0,
        CircuitState.DEGRADED: 0.45,
        CircuitState.HALF_OPEN: 0.30,
        CircuitState.OPEN: 0.0,
    }
    reliability_score = reliability_map.get(circuit_state, 0.7)

    total_weight = (
        weights.cost_weight
        + weights.latency_weight
        + weights.quality_weight
        + weights.reliability_weight
    )
    if total_weight <= 0:
        total_weight = 1.0

    total = (
        cost_score * weights.cost_weight
        + latency_score * weights.latency_weight
        + quality_score * weights.quality_weight
        + reliability_score * weights.reliability_weight
    ) / total_weight

    breakdown = {
        "cost": round(cost_score, 4),
        "latency": round(latency_score, 4),
        "quality_fit": round(quality_score, 4),
        "reliability": round(reliability_score, 4),
    }
    return round(total, 4), breakdown

