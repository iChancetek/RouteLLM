"""Layer 2 Intelligence Engine: zero-LLM task classification, model aliases, and multi-factor scoring."""

from __future__ import annotations

import json
import re
from typing import Dict, List, Optional, Tuple

from app.domain.providers import (
    CanonicalRequest,
    ModelRegistryEntry,
    ProviderConnectionRecord,
)
from app.domain.routing import (
    CircuitState,
    PromptAnalysis,
    RoutingProfile,
    ScoringWeights,
    TaskCategory,
)
from app.governance.pii import detect_and_redact_pii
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
_CLASSIFY_PATTERNS = re.compile(
    r"(\bclassify\b|\bsentiment\b|\bcategorize\b|\blabel\b|\bformat\b|\byes or no\b)",
    re.IGNORECASE,
)
_FINANCE_LEGAL_PATTERNS = re.compile(
    r"(\bcontract\b|\bcompliance\b|\bsec\b|\baudit\b|\bhipaa\b|\bgdpr\b|\bliability\b|\binvoice\b|\bportfolio\b|\bfinancial\b)",
    re.IGNORECASE,
)
_INTERNAL_SENSITIVITY_PATTERNS = re.compile(
    r"(\bconfidential\b|\bproprietary\b|\binternal only\b|\bhipaa\b|\bphi\b|\bpatient record\b|\btrade secret\b)",
    re.IGNORECASE,
)
_UNCERTAINTY_PATTERNS = re.compile(
    r"(i'?m not sure|i cannot (?:answer|verify|complete)|i don'?t know|as an ai(?: language model)?|unable to (?:verify|answer|complete)|insufficient information to answer)",
    re.IGNORECASE,
)
_CODE_IMPLEMENTATION_PATTERNS = re.compile(
    r"(```|\bdef\s+\w+\(|\bfunction\s+\w+\(|\bclass\s+\w+|=>|\bSELECT\s+.+\bFROM\b|\breturn\b|\bconst\s+\w+\s*=)",
    re.IGNORECASE,
)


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
    if _CLASSIFY_PATTERNS.search(text):
        return TaskCategory.CLASSIFICATION
    if _SUMMARY_PATTERNS.search(text):
        return TaskCategory.SUMMARIZATION
    if _TRANSLATE_PATTERNS.search(text):
        return TaskCategory.TRANSLATION
    return TaskCategory.GENERAL_CONVERSATION


def analyze_prompt(
    request: CanonicalRequest,
    required_modalities: List[str],
    resolved_profile: RoutingProfile,
) -> PromptAnalysis:
    """Stage 2 Prompt Analyzer: inspect complexity, intent, length, domain, latency need, and sensitivity."""
    text = _concat_text(request)
    est_tokens = estimate_input_tokens(request)
    intent = classify_request_task(request, required_modalities)

    # 1. Domain inference
    if intent == TaskCategory.CODING or _CODING_PATTERNS.search(text):
        domain = "software_engineering"
    elif intent == TaskCategory.MATHEMATICS or _MATH_PATTERNS.search(text):
        domain = "mathematics_science"
    elif _FINANCE_LEGAL_PATTERNS.search(text):
        domain = "finance_legal"
    elif intent in (TaskCategory.DATA_EXTRACTION, TaskCategory.DOCUMENT_ANALYSIS):
        domain = "data_analytics"
    elif intent == TaskCategory.CREATIVE_WRITING:
        domain = "creative_content"
    else:
        domain = "general"

    # 2. Deterministic complexity scoring [0.0, 1.0]
    score = 0.25
    if intent in (TaskCategory.CLASSIFICATION, TaskCategory.TRANSLATION, TaskCategory.SUMMARIZATION):
        score = 0.20
    elif intent in (TaskCategory.DATA_EXTRACTION, TaskCategory.GENERAL_CONVERSATION):
        score = 0.35
    elif intent in (TaskCategory.CODING, TaskCategory.AGENT_TOOL_EXECUTION, TaskCategory.DOCUMENT_ANALYSIS):
        score = 0.72
    elif intent in (TaskCategory.COMPLEX_REASONING, TaskCategory.MATHEMATICS, TaskCategory.RESEARCH):
        score = 0.82

    if est_tokens > 3000:
        score += 0.15
    elif est_tokens > 600:
        score += 0.08
    elif est_tokens < 40 and intent in (TaskCategory.GENERAL_CONVERSATION, TaskCategory.CLASSIFICATION):
        score -= 0.08

    if request.tools:
        score += 0.10
    if request.response_format and request.response_format.type == "json_schema":
        score += 0.08
    if len(request.messages) >= 6:
        score += 0.06

    score = round(max(0.05, min(1.0, score)), 3)
    if score < 0.38:
        tier = "simple"
    elif score < 0.68:
        tier = "moderate"
    else:
        tier = "complex"

    # 3. Latency need
    if (
        resolved_profile == RoutingProfile.LOWEST_LATENCY
        or intent == TaskCategory.CLASSIFICATION
        or (request.stream and tier == "simple")
    ):
        latency_need = "ultra_low"
    elif resolved_profile in (RoutingProfile.REASONING, RoutingProfile.LONG_CONTEXT) or tier == "complex":
        latency_need = "relaxed"
    else:
        latency_need = "standard"

    # 4. Data sensitivity via deterministic PII/secret scanner
    _, pii_findings = detect_and_redact_pii(text)
    pii_cats = sorted(pii_findings.keys())
    if pii_cats:
        sensitivity = "sensitive_pii"
    elif _INTERNAL_SENSITIVITY_PATTERNS.search(text):
        sensitivity = "internal"
    else:
        sensitivity = "public"

    return PromptAnalysis(
        intent=intent,
        complexityTier=tier,
        complexityScore=score,
        promptLengthChars=len(text),
        estimatedInputTokens=est_tokens,
        domain=domain,
        latencyNeed=latency_need,
        dataSensitivity=sensitivity,
        detectedPiiCategories=pii_cats,
    )


def predictive_weights_for_analysis(analysis: PromptAnalysis) -> ScoringWeights:
    """Dynamically interpolate cost/latency vs quality/reliability weights from prompt difficulty."""
    c = analysis.complexity_score
    cost_w = round(max(0.08, 0.55 - 0.45 * c), 3)
    lat_w = round(0.30 if analysis.latency_need == "ultra_low" else max(0.10, 0.25 - 0.15 * c), 3)
    qual_w = round(min(0.70, 0.12 + 0.58 * c), 3)
    rel_w = 0.20
    return ScoringWeights(
        costWeight=cost_w,
        latencyWeight=lat_w,
        qualityWeight=qual_w,
        reliabilityWeight=rel_w,
    )


def evaluate_response_quality(
    *,
    request: CanonicalRequest,
    response_text: str,
    finish_reason: Optional[str],
    analysis: Optional[PromptAnalysis],
    min_quality_score: float = 0.70,
) -> Tuple[bool, float, List[str]]:
    """Deterministic <1ms quality validator used by Cascading Routing to decide whether to escalate."""
    score = 1.0
    reasons: List[str] = []
    cleaned = (response_text or "").strip()
    intent = analysis.intent if analysis else TaskCategory.GENERAL_CONVERSATION
    tier = analysis.complexity_tier if analysis else "moderate"

    if not cleaned:
        return False, 0.0, ["empty_response"]

    if len(cleaned) < 12 and intent != TaskCategory.CLASSIFICATION:
        score -= 0.55
        reasons.append("response_too_short")

    if finish_reason == "length":
        score -= 0.45
        reasons.append("output_truncated_max_tokens")

    if _UNCERTAINTY_PATTERNS.search(cleaned):
        score -= 0.45
        reasons.append("low_confidence_or_refusal_marker")

    if request.response_format and request.response_format.type in ("json_object", "json_schema"):
        try:
            json.loads(cleaned)
        except Exception:
            score -= 0.60
            reasons.append("invalid_structured_json")

    if (
        intent == TaskCategory.CODING
        and tier == "complex"
        and not _CODE_IMPLEMENTATION_PATTERNS.search(cleaned)
    ):
        score -= 0.35
        reasons.append("missing_code_implementation")

    final_score = round(max(0.0, min(1.0, score)), 3)
    return final_score >= min_quality_score, final_score, reasons


def _infer_efficiency_and_reasoning_tier(model_id: str) -> Tuple[float, float, bool]:
    """Infer relative cost-efficiency, latency-efficiency, and reasoning capability
    from standard model naming tiers when a provider API omits pricing metadata.
    Never fabricates dollar prices; used strictly for relative routing ordering.
    """
    lower = model_id.strip().lower()
    if "/" in lower:
        lower = lower.split("/", 1)[1]

    is_reasoning_heavy = (
        lower.startswith(("o1", "o3", "o4"))
        or "reasoner" in lower
        or "thinking" in lower
        or "-r1" in lower
        or lower.endswith("-pro")
        or "-pro-" in lower
        or "opus" in lower
    )
    is_economical = any(
        tok in lower
        for tok in ("nano", "mini", "flash", "lite", "haiku", "small", "-8b", "-7b", "-3b", "fast")
    )

    if is_economical and is_reasoning_heavy:
        # Compact reasoning models (e.g. o3-mini, o4-mini)
        return 0.72, 0.65, True
    if is_economical:
        # Economical fast models (e.g. gpt-4o-mini, gpt-5-nano, gpt-5-mini, gemini-flash, haiku)
        return 0.90, 0.82, False
    if is_reasoning_heavy:
        # Frontier reasoning / pro models (e.g. o1, o3, gpt-5-pro, claude-opus, deepseek-reasoner)
        return 0.22, 0.30, True
    # Standard general-purpose models (e.g. gpt-4o, gpt-4.1, gpt-5, chat-latest, sonnet)
    return 0.56, 0.58, (lower.startswith("gpt-5") or "sonnet" in lower)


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
    tier_cost_eff, tier_lat_eff, inferred_reasoning = _infer_efficiency_and_reasoning_tier(
        model.model_id
    )
    has_reasoning = bool(model.supports_reasoning) or inferred_reasoning

    # 1. Cost score: lower verified input+output price scores closer to 1.0;
    # when provider omits pricing, fall back to deterministic efficiency tier so simple tasks
    # pick the least expensive eligible model instead of randomly selecting frontier/pro models.
    if model.input_price_per_million_usd is not None:
        blended_price = float(model.input_price_per_million_usd) + float(
            model.output_price_per_million_usd or model.input_price_per_million_usd
        )
        if max_verified_price > 0:
            cost_score = max(0.0, 1.0 - (blended_price / (max_verified_price * 1.05)))
        else:
            cost_score = 1.0
    else:
        cost_score = tier_cost_eff

    # 2. Latency score: lower observed latency (circuit tracker or health check) scores closer to 1.0
    lat = avg_latency_ms if avg_latency_ms is not None else connection.last_latency_ms
    if lat is not None and max_observed_latency > 0:
        latency_score = max(0.0, 1.0 - (lat / (max_observed_latency * 1.15)))
    else:
        latency_score = tier_lat_eff

    # 3. Quality & Task Suitability score (unsaturated [0.35, 1.0])
    quality_score = 0.35
    if task in (
        TaskCategory.COMPLEX_REASONING,
        TaskCategory.MATHEMATICS,
        TaskCategory.CODING,
        TaskCategory.RESEARCH,
    ) or profile in (RoutingProfile.REASONING, RoutingProfile.CODING, RoutingProfile.RESEARCH):
        if has_reasoning:
            quality_score += 0.35
        if model.supports_tools:
            quality_score += 0.08
        if model.context_window and max_context_window > 0:
            quality_score += 0.12 * min(1.0, model.context_window / max_context_window)
    elif task in (
        TaskCategory.CLASSIFICATION,
        TaskCategory.DATA_EXTRACTION,
        TaskCategory.SUMMARIZATION,
        TaskCategory.TRANSLATION,
    ):
        # Simple/structured tasks: economical eligible models satisfy quality without overpaying
        quality_score += 0.25 if tier_cost_eff >= 0.70 else 0.18
    elif task == TaskCategory.DOCUMENT_ANALYSIS or profile == RoutingProfile.LONG_CONTEXT:
        if model.context_window and max_context_window > 0:
            quality_score += 0.45 * min(1.0, model.context_window / max_context_window)
    elif task == TaskCategory.AGENT_TOOL_EXECUTION:
        if model.supports_tools:
            quality_score += 0.35
        if has_reasoning:
            quality_score += 0.12
    elif task == TaskCategory.IMAGE_UNDERSTANDING:
        if model.supports_vision:
            quality_score += 0.35
    elif profile == RoutingProfile.HIGHEST_QUALITY or weights.quality_weight >= 0.50:
        if has_reasoning:
            quality_score += 0.30
        if model.supports_tools:
            quality_score += 0.10
        if model.context_window and max_context_window > 0:
            quality_score += 0.15 * min(1.0, model.context_window / max_context_window)

    # Subtle connection priority tie-breaker (priority 1 highest, 1000 lowest; max 0.01)
    priority_bonus = max(0.0, (1000 - connection.priority) / 100000.0)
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

