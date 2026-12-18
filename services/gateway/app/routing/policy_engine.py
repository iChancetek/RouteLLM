"""Layer 1 Deterministic Policy Engine — Final authority over candidate eligibility.

AI scoring can NEVER override policy restrictions, capabilities, budgets, or security controls.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Tuple

from app.domain.gateway import GatewayPrincipal
from app.domain.providers import (
    CanonicalRequest,
    ModelRegistryEntry,
    ProviderConnectionRecord,
    ServingProvider,
)
from app.domain.routing import (
    CandidateEvaluation,
    CircuitState,
    PromptAnalysis,
    RoutingPolicyRecord,
)

from app.providers.openai_compat import classify_non_chat_model_modality
from app.routing.circuit_breaker import CircuitBreakerRegistry
from app.routing.intelligence import estimate_input_tokens

PRIVATE_SERVING_PROVIDERS = {
    ServingProvider.SELF_HOSTED_VLLM,
    ServingProvider.SELF_HOSTED_SGLANG,
    ServingProvider.SELF_HOSTED_TENSORRT,
    ServingProvider.OPENAI_COMPATIBLE,
}


@dataclass
class RequestRequirements:
    estimated_input_tokens: int
    required_modalities: List[str]
    requires_tools: bool
    requires_structured_outputs: bool
    requires_streaming: bool


def extract_request_requirements(
    request: CanonicalRequest,
    *,
    requested_alias: str = "",
    require_embedding: bool = False,
) -> RequestRequirements:
    modalities = {"text"}
    alias_lower = requested_alias.strip().lower()
    if require_embedding or alias_lower == "embedding":
        modalities = {"embedding"}
    elif alias_lower == "vision":
        modalities.add("image")
    elif alias_lower == "audio":
        modalities.add("audio")

    for msg in request.messages:
        if isinstance(msg.content, list):
            for part in msg.content:
                if part.type == "image_url":
                    modalities.add("image")
                elif part.type == "audio":
                    modalities.add("audio")
                elif part.type == "video":
                    modalities.add("video")

    requires_structured = bool(
        request.response_format
        and request.response_format.type in ("json_object", "json_schema")
    )
    return RequestRequirements(
        estimated_input_tokens=estimate_input_tokens(request),
        required_modalities=sorted(modalities),
        requires_tools=bool(request.tools),
        requires_structured_outputs=requires_structured,
        requires_streaming=request.stream,
    )


def evaluate_policy_eligibility(
    *,
    principal: GatewayPrincipal,
    requirements: RequestRequirements,
    candidates: List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]],
    policy: Optional[RoutingPolicyRecord],
    circuit_breakers: CircuitBreakerRegistry,
    tenant_spent_usd: float = 0.0,
    prompt_analysis: Optional[PromptAnalysis] = None,
    require_private_endpoint: bool = False,
) -> Tuple[List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]], List[CandidateEvaluation]]:
    """Deterministically filter every candidate against security, policy, budget, capability, and circuit rules."""
    eligible: List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]] = []
    evaluations: List[CandidateEvaluation] = []

    for conn, model in candidates:
        reasons: List[str] = []
        circuit_state = circuit_breakers.get_state(
            principal.tenant_id, conn.connection_id, conn.serving_provider, model.model_id
        )

        # 1. Connection & model enabled state
        if not conn.enabled:
            reasons.append("provider_connection_disabled")
        if not model.enabled:
            reasons.append("model_disabled_in_registry")
        if model.deprecation_status == "sunset":
            reasons.append("model_sunset")

        # 2. API Key hard allowlists
        if (
            principal.allowed_providers
            and conn.serving_provider.value not in principal.allowed_providers
        ):
            reasons.append("api_key_provider_restricted")

        qualified_id = f"{conn.serving_provider.value}/{model.model_id}"
        if principal.allowed_models:
            if (
                model.model_id not in principal.allowed_models
                and qualified_id not in principal.allowed_models
            ):
                reasons.append("api_key_model_restricted")

        # 3. Tenant Routing Policy deterministic rules
        if policy is not None and policy.enabled:
            if policy.allowed_providers and conn.serving_provider not in policy.allowed_providers:
                reasons.append("provider_not_in_policy_allowlist")
            if conn.serving_provider in policy.blocked_providers:
                reasons.append("provider_blocked_by_policy")
            if policy.allowed_models:
                if (
                    model.model_id not in policy.allowed_models
                    and qualified_id not in policy.allowed_models
                ):
                    reasons.append("model_not_in_policy_allowlist")
            if model.model_id in policy.blocked_models or qualified_id in policy.blocked_models:
                reasons.append("model_blocked_by_policy")
            if policy.allowed_regions:
                if not conn.region or conn.region not in policy.allowed_regions:
                    reasons.append("region_not_allowed_by_policy")
            if (
                policy.max_cost_per_million_input_usd is not None
                and model.input_price_per_million_usd is not None
                and model.input_price_per_million_usd > policy.max_cost_per_million_input_usd
            ):
                reasons.append("exceeds_policy_max_input_price")
            if (
                policy.monthly_budget_usd is not None
                and tenant_spent_usd >= policy.monthly_budget_usd
            ):
                reasons.append("policy_monthly_budget_exceeded")

        # 3b. Privacy Lock: block external commercial providers when sensitive PII must stay private
        privacy_lock_active = require_private_endpoint or bool(
            policy is not None
            and policy.enabled
            and policy.block_external_on_sensitive_data
            and prompt_analysis is not None
            and prompt_analysis.data_sensitivity == "sensitive_pii"
        )
        if privacy_lock_active and conn.serving_provider not in PRIVATE_SERVING_PROVIDERS:
            reasons.append("external_provider_blocked_sensitive_data")

        # 4. API key budget cap
        if (
            principal.budget_limit_usd is not None
            and tenant_spent_usd >= principal.budget_limit_usd
        ):
            reasons.append("api_key_budget_exceeded")

        # 5. Hard capability enforcement (modalities, tools, structured outputs, context window)
        if "image" in requirements.required_modalities:
            if not (
                model.supports_vision is True
                or "image" in model.modalities
                or "vision" in model.modalities
            ):
                reasons.append("missing_vision_capability")
        if "audio" in requirements.required_modalities:
            if not (model.supports_audio is True or "audio" in model.modalities):
                reasons.append("missing_audio_capability")
        if "video" in requirements.required_modalities:
            if not (model.supports_video is True or "video" in model.modalities):
                reasons.append("missing_video_capability")
        if "embedding" in requirements.required_modalities:
            if not (model.supports_embeddings is True or "embedding" in model.modalities):
                reasons.append("missing_embedding_capability")
        else:
            # Do not route chat requests to embedding-only or non-chat models (TTS, STT, image/video gen, legacy completions, realtime)
            non_chat = classify_non_chat_model_modality(model.model_id)
            if model.modalities == ["embedding"] or (
                model.supports_embeddings is True and model.supports_streaming is False
            ):
                reasons.append("embedding_only_model_ineligible_for_chat")
            elif non_chat is not None or (
                model.modalities
                and "text" not in model.modalities
                and any(
                    m in model.modalities
                    for m in (
                        "audio",
                        "tts",
                        "stt",
                        "realtime",
                        "image",
                        "video",
                        "audio_tts",
                        "audio_stt",
                        "audio_realtime",
                        "image_generation",
                        "video_generation",
                        "moderation",
                        "completions_legacy",
                        "responses_only",
                    )
                )
            ):
                reasons.append("non_chat_model_ineligible_for_chat")

        if requirements.requires_tools and model.supports_tools is False:
            reasons.append("missing_tool_calling_capability")
        if (
            requirements.requires_structured_outputs
            and model.supports_structured_outputs is False
        ):
            reasons.append("missing_structured_output_capability")
        if requirements.requires_streaming and model.supports_streaming is False:
            reasons.append("missing_streaming_capability")
        if (
            model.context_window is not None
            and requirements.estimated_input_tokens > model.context_window
        ):
            reasons.append("context_window_exceeded")

        # 6. Circuit Breaker protection (OPEN circuits are strictly excluded until cooldown -> HALF_OPEN)
        if circuit_state == CircuitState.OPEN:
            reasons.append("circuit_breaker_open")

        is_eligible = len(reasons) == 0
        evaluations.append(
            CandidateEvaluation(
                entryId=model.entry_id,
                connectionId=conn.connection_id,
                servingProvider=conn.serving_provider,
                modelId=model.model_id,
                modelFamily=model.model_family,
                eligible=is_eligible,
                exclusionReasons=reasons,
                circuitState=circuit_state,
            )
        )
        if is_eligible:
            eligible.append((conn, model))

    return eligible, evaluations
