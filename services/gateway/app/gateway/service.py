"""Unified AI Gateway execution service with 3-layer intelligent routing, policy-safe failover, SSE streaming, and Firestore metering."""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
import uuid
from datetime import timedelta
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

from fastapi import HTTPException, status

from app.core.config import Settings, get_settings
from app.core.secrets import SecretStore
from app.domain.gateway import (
    ChatCompletionChoice,
    ChatCompletionChoiceMessage,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatCompletionUsage,
    EmbeddingCreateRequest,
    EmbeddingCreateResponse,
    EmbeddingDataItem,
    GatewayPrincipal,
    RequestExecutionRecord,
    ResponsesCreateRequest,
    ResponsesCreateResponse,
    RouteLLMMetadataEnvelope,
    UsageMeteringRecord,
)
from app.domain.intelligence import TelemetryEventRecord
from app.domain.platform import SemanticCacheEntry
from app.domain.providers import (
    CanonicalContentPart,
    CanonicalMessage,
    CanonicalRequest,
    CanonicalResponseFormat,
    CanonicalToolCall,
    CanonicalToolDefinition,
    CanonicalUsage,
    MetadataProvenance,
    ModelRegistryEntry,
    ProviderConnectionRecord,
    ProviderExecutionError,
    ServingProvider,
)
from app.domain.routing import (
    CascadeEvent,
    FallbackEvent,
    RoutingDecisionRecord,
    RoutingPolicyRecord,
    RoutingProfile,
    RoutingStrategy,
)
from app.routing.intelligence import evaluate_response_quality, is_routing_alias
from app.governance.pii import detect_and_redact_pii
from app.observability.exporter import BoundedAsyncOTLPExporter, build_otlp_trace_payload
from app.observability.telemetry import (
    compute_tps,
    start_genai_span,
    telemetry_ttl_timestamp,
)
from app.providers.openai_compat import classify_non_chat_model_modality
from app.providers.presets import infer_model_family
from app.providers.pricing import compute_documented_cost_usd
from app.providers.registry import ProviderAdapterFactory
from app.rag.embeddings import deterministic_local_vector
from app.repositories.base import RouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry
from app.routing.engine import IntelligentRoutingEngine, RoutingPlan

_SERVING_PROVIDER_VALUES = {p.value for p in ServingProvider}

_PROVIDER_SLUG_ALIASES: Dict[str, ServingProvider] = {
    "google": ServingProvider.GEMINI,
    "x-ai": ServingProvider.XAI,
    "xai": ServingProvider.XAI,
    "z.ai": ServingProvider.ZHIPU,
    "zai": ServingProvider.ZHIPU,
}

# OpenRouter-compatible routing suffixes mapped cleanly to RouteLLM routing profiles.
_ROUTING_SUFFIX_PROFILES: Dict[str, RoutingProfile] = {
    ":floor": RoutingProfile.LOWEST_COST,
    ":nitro": RoutingProfile.LOWEST_LATENCY,
    ":quality": RoutingProfile.HIGHEST_QUALITY,
    ":exacto": RoutingProfile.HIGHEST_QUALITY,
    ":reasoning": RoutingProfile.REASONING,
    ":thinking": RoutingProfile.REASONING,
    ":coding": RoutingProfile.CODING,
    ":balanced": RoutingProfile.BALANCED,
}

# Verified baseline chat models used ONLY when a tenant has enabled a provider
# connection and invokes `model="auto"` before running model discovery (`models: 0`).
# Pricing provenance stays strictly UNKNOWN (zero fabricated prices).
_AUTO_BOOTSTRAP_CHAT_MODELS: Dict[ServingProvider, List[str]] = {
    ServingProvider.OPENAI: ["gpt-4o-mini", "gpt-4o"],
    ServingProvider.ANTHROPIC: ["claude-sonnet-4-20250514", "claude-3-5-haiku-20241022"],
    ServingProvider.GEMINI: ["gemini-2.5-flash", "gemini-2.5-pro"],
    ServingProvider.DEEPSEEK: ["deepseek-chat"],
    ServingProvider.XAI: ["grok-3-mini", "grok-3"],
    ServingProvider.MOONSHOT: ["moonshot-v1-8k"],
    ServingProvider.ZHIPU: ["glm-4-plus"],
    ServingProvider.GROQ: ["llama-3.3-70b-versatile"],
}


def parse_model_selector_with_suffix(
    raw_model: str, explicit_serving_provider: Optional[ServingProvider] = None
) -> Tuple[Optional[ServingProvider], str, Optional[RoutingProfile]]:
    """Parse canonical provider-prefixed slugs (`google/gemini-2.5-pro`, `anthropic/claude-sonnet-4-6`,
    `xai/grok-3`) plus OpenRouter-style routing suffixes (`:floor`, `:nitro`, `:reasoning`, `:coding`).

    Preserves HuggingFace model IDs (`meta-llama/Llama-3.3-70B-Instruct-Turbo`) verbatim.
    """
    cleaned = raw_model.strip()
    suffix_profile: Optional[RoutingProfile] = None

    lower_cleaned = cleaned.lower()
    for suffix, profile in _ROUTING_SUFFIX_PROFILES.items():
        if lower_cleaned.endswith(suffix) and len(cleaned) > len(suffix):
            cleaned = cleaned[: -len(suffix)].strip()
            suffix_profile = profile
            break

    if explicit_serving_provider is not None:
        return explicit_serving_provider, cleaned, suffix_profile

    # Provider-only routing shorthand (e.g. `openai:floor`, `anthropic:nitro`, `google:floor`)
    low = cleaned.lower()
    if low in _SERVING_PROVIDER_VALUES:
        return ServingProvider(low), "auto", suffix_profile
    if low in _PROVIDER_SLUG_ALIASES:
        return _PROVIDER_SLUG_ALIASES[low], "auto", suffix_profile

    if "/" in cleaned:
        prefix, rest = cleaned.split("/", 1)
        pref_low = prefix.lower()
        if pref_low in _SERVING_PROVIDER_VALUES and rest.strip():
            return ServingProvider(pref_low), rest.strip(), suffix_profile
        if pref_low in _PROVIDER_SLUG_ALIASES and rest.strip():
            return _PROVIDER_SLUG_ALIASES[pref_low], rest.strip(), suffix_profile

    return None, cleaned, suffix_profile


def parse_model_selector(
    raw_model: str, explicit_serving_provider: Optional[ServingProvider] = None
) -> Tuple[Optional[ServingProvider], str]:
    """Parse optional `serving_provider/model_id` syntax without mangling HF model paths."""
    prov, model_id, _ = parse_model_selector_with_suffix(raw_model, explicit_serving_provider)
    return prov, model_id


def calculate_verified_cost(
    model_entry: Optional[ModelRegistryEntry],
    usage: CanonicalUsage,
    *,
    serving_provider: Optional[ServingProvider] = None,
    resolved_model_id: Optional[str] = None,
) -> Tuple[Optional[float], MetadataProvenance]:
    """Compute cost from admin-verified/live pricing first, then official provider-documented rates.

    Never fabricates prices for self-hosted, third-party host, or uncataloged models.
    """
    if model_entry is not None and (
        model_entry.input_price_per_million_usd is not None
        or model_entry.output_price_per_million_usd is not None
    ):
        in_rate = float(model_entry.input_price_per_million_usd or 0.0)
        out_rate = float(model_entry.output_price_per_million_usd or 0.0)
        cost = (usage.input_tokens / 1_000_000.0) * in_rate + (
            usage.output_tokens / 1_000_000.0
        ) * out_rate
        return round(cost, 8), model_entry.pricing_provenance

    eff_provider = serving_provider or (model_entry.serving_provider if model_entry else None)
    eff_model = resolved_model_id or (model_entry.model_id if model_entry else None)
    if eff_provider is not None and eff_model:
        return compute_documented_cost_usd(eff_provider, eff_model, usage)

    return None, MetadataProvenance.UNKNOWN


def translate_chat_request(
    req: ChatCompletionRequest, resolved_model_id: str
) -> CanonicalRequest:
    canonical_messages: List[CanonicalMessage] = []
    for msg in req.messages:
        content: Any = ""
        if isinstance(msg.content, str):
            content = msg.content
        elif isinstance(msg.content, list):
            parts: List[CanonicalContentPart] = []
            for p in msg.content:
                ptype = p.get("type")
                if ptype == "text":
                    parts.append(CanonicalContentPart(type="text", text=str(p.get("text", ""))))
                elif ptype == "image_url":
                    img = p.get("image_url")
                    url = img.get("url") if isinstance(img, dict) else str(img or "")
                    parts.append(CanonicalContentPart(type="image_url", url=url))
                elif ptype in ("audio", "video", "document"):
                    parts.append(
                        CanonicalContentPart(
                            type=ptype,
                            url=p.get("url"),
                            base64_data=p.get("base64_data"),
                            mime_type=p.get("mime_type"),
                        )
                    )
            content = parts

        tool_calls: List[CanonicalToolCall] = []
        for tc in msg.tool_calls or []:
            fn = tc.get("function") or {}
            tool_calls.append(
                CanonicalToolCall(
                    id=str(tc.get("id") or f"call_{uuid.uuid4().hex[:8]}"),
                    name=str(fn.get("name") or ""),
                    arguments_json=str(fn.get("arguments") or "{}"),
                )
            )

        canonical_messages.append(
            CanonicalMessage(
                role=msg.role,
                content=content,
                name=msg.name,
                tool_call_id=msg.tool_call_id,
                tool_calls=tool_calls,
            )
        )

    tools = [
        CanonicalToolDefinition(
            name=t.function.name,
            description=t.function.description,
            parameters=t.function.parameters,
        )
        for t in (req.tools or [])
    ]

    resp_fmt = None
    if req.response_format:
        rf_type = req.response_format.get("type", "text")
        if rf_type in ("text", "json_object", "json_schema"):
            resp_fmt = CanonicalResponseFormat(
                type=rf_type,
                json_schema=req.response_format.get("json_schema"),
            )

    stop_list = [req.stop] if isinstance(req.stop, str) else req.stop

    return CanonicalRequest(
        model=resolved_model_id,
        messages=canonical_messages,
        temperature=req.temperature,
        top_p=req.top_p,
        max_tokens=req.max_tokens,
        stop=stop_list,
        stream=req.stream,
        tools=tools,
        tool_choice=req.tool_choice,
        response_format=resp_fmt,
        reasoning_effort=req.reasoning_effort,
        provider_extensions=req.provider_extensions,
        metadata=req.metadata,
    )


def translate_responses_request(
    req: ResponsesCreateRequest, resolved_model_id: str
) -> CanonicalRequest:
    messages: List[CanonicalMessage] = []
    if req.instructions:
        messages.append(CanonicalMessage(role="system", content=req.instructions))

    if isinstance(req.input, str):
        messages.append(CanonicalMessage(role="user", content=req.input))
    else:
        for item in req.input:
            role = item.get("role", "user")
            if role not in ("system", "user", "assistant", "tool"):
                role = "user"
            raw_content = item.get("content", "")
            if isinstance(raw_content, str):
                messages.append(CanonicalMessage(role=role, content=raw_content))
            elif isinstance(raw_content, list):
                parts: List[CanonicalContentPart] = []
                for p in raw_content:
                    if not isinstance(p, dict):
                        continue
                    p_type = p.get("type", "")
                    if p_type in ("input_text", "text") and p.get("text"):
                        parts.append(CanonicalContentPart(type="text", text=str(p["text"])))
                    elif p_type in ("input_image", "image_url") and p.get("image_url"):
                        img_val = p["image_url"]
                        img_url = (
                            img_val.get("url")
                            if isinstance(img_val, dict)
                            else str(img_val)
                        )
                        if img_url:
                            parts.append(CanonicalContentPart(type="image_url", url=img_url))
                    elif p.get("text"):
                        parts.append(CanonicalContentPart(type="text", text=str(p["text"])))
                messages.append(CanonicalMessage(role=role, content=parts or ""))

    tools: List[CanonicalToolDefinition] = []
    for raw_t in (req.tools or []):
        if not isinstance(raw_t, dict):
            continue
        # Support both Chat Completions nested {type:"function", function:{name,...}}
        # and OpenAI Responses API flat {type:"function", name, description, parameters}
        if isinstance(raw_t.get("function"), dict):
            fn = raw_t["function"]
            fn_name = str(fn.get("name") or "").strip()
            if fn_name:
                tools.append(
                    CanonicalToolDefinition(
                        name=fn_name,
                        description=fn.get("description"),
                        parameters=fn.get("parameters") or {},
                    )
                )
        elif raw_t.get("type") == "function" and raw_t.get("name"):
            tools.append(
                CanonicalToolDefinition(
                    name=str(raw_t["name"]).strip(),
                    description=raw_t.get("description"),
                    parameters=raw_t.get("parameters") or {},
                )
            )

    resp_fmt = None
    if isinstance(req.text, dict) and isinstance(req.text.get("format"), dict):
        fmt = req.text["format"]
        rf_type = fmt.get("type", "text")
        if rf_type in ("text", "json_object", "json_schema"):
            resp_fmt = CanonicalResponseFormat(
                type=rf_type,
                json_schema=fmt.get("schema") or fmt.get("json_schema"),
            )

    return CanonicalRequest(
        model=resolved_model_id,
        messages=messages,
        temperature=req.temperature,
        max_tokens=req.max_output_tokens,
        stream=req.stream,
        tools=tools,
        response_format=resp_fmt,
        metadata=req.metadata,
    )


class UnifiedGatewayService:
    """Executes Direct & Auto routed requests with policy-safe same-provider & cross-provider failover."""

    def __init__(
        self,
        *,
        repo: RouteLLMRepository,
        secret_store: SecretStore,
        adapter_factory: ProviderAdapterFactory,
        circuit_breakers: Optional[CircuitBreakerRegistry] = None,
        otlp_exporter: Optional[BoundedAsyncOTLPExporter] = None,
        settings: Optional[Settings] = None,
    ) -> None:
        self._repo = repo
        self._secret_store = secret_store
        self._adapter_factory = adapter_factory
        self._circuits = circuit_breakers or CircuitBreakerRegistry()
        self._router = IntelligentRoutingEngine(self._circuits)
        self._otlp_exporter = otlp_exporter
        self._settings = settings

    def _resolve_active_policy(
        self,
        tenant_id: str,
        *,
        policy_id: Optional[str] = None,
        application_id: Optional[str] = None,
        agent_id: Optional[str] = None,
    ) -> Optional[RoutingPolicyRecord]:
        if policy_id:
            pol = self._repo.get_routing_policy(tenant_id, policy_id)
            if pol is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Requested routing policy_id not found in this tenant.",
                )
            return pol

        policies = [p for p in self._repo.list_routing_policies(tenant_id, limit=50) if p.enabled]
        if agent_id:
            for p in policies:
                if p.agent_id == agent_id:
                    return p
        if application_id:
            for p in policies:
                if p.application_id == application_id:
                    return p
        for p in policies:
            if p.is_default:
                return p
        return None

    def build_routing_plan(
        self,
        principal: GatewayPrincipal,
        *,
        canonical_request: CanonicalRequest,
        requested_model: str,
        routing_profile: Optional[RoutingProfile] = None,
        routing_strategy: Optional[RoutingStrategy] = None,
        policy_id: Optional[str] = None,
        provider_connection_id: Optional[str] = None,
        explicit_serving_provider: Optional[ServingProvider] = None,
        application_id: Optional[str] = None,
        project_id: Optional[str] = None,
        agent_id: Optional[str] = None,
        require_embedding: bool = False,
    ) -> RoutingPlan:
        """Resolve an explainable, Layer-1-verified routing plan for Direct or Auto mode."""
        if principal.application_ids and application_id and application_id not in principal.application_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="API key is not authorized for the requested application.",
            )
        if principal.project_ids and project_id and project_id not in principal.project_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="API key is not authorized for the requested project.",
            )

        # Phase 12: Agent-aware routing permissions, model allowlists, budgets, and preferences
        effective_principal = principal
        effective_model = requested_model
        effective_profile = routing_profile
        if agent_id:
            agent = self._repo.get_agent(principal.tenant_id, agent_id)
            if agent is not None:
                if agent.status != "active":
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=f"Agent '{agent.name}' is paused and cannot invoke models.",
                    )
                updates: Dict[str, Any] = {}
                if agent.allowed_models:
                    if effective_principal.allowed_models:
                        intersected = [
                            m
                            for m in effective_principal.allowed_models
                            if m in agent.allowed_models
                        ]
                        updates["allowed_models"] = intersected or ["__no_permitted_model__"]
                    else:
                        updates["allowed_models"] = list(agent.allowed_models)
                if agent.monthly_budget_usd is not None:
                    cap = (
                        min(effective_principal.budget_limit_usd, agent.monthly_budget_usd)
                        if effective_principal.budget_limit_usd is not None
                        else agent.monthly_budget_usd
                    )
                    updates["budget_limit_usd"] = cap
                if updates:
                    effective_principal = effective_principal.model_copy(update=updates)
                if effective_model == "auto" and agent.preferred_model_or_alias:
                    effective_model = agent.preferred_model_or_alias
                if effective_profile is None and effective_model == "auto":
                    effective_profile = agent.routing_profile

        all_connections = self._repo.list_provider_connections(principal.tenant_id, limit=100)
        effective_app_id = application_id or (
            principal.application_ids[0] if len(principal.application_ids) == 1 else None
        )
        effective_proj_id = project_id or (
            principal.project_ids[0] if len(principal.project_ids) == 1 else None
        )

        # Strict per-application provider API key isolation:
        # Applications NEVER share provider API keys with other applications or a shared pool.
        if effective_app_id is not None:
            if provider_connection_id:
                explicit_conn = next(
                    (c for c in all_connections if c.connection_id == provider_connection_id),
                    None,
                )
                if explicit_conn is not None and explicit_conn.application_id != effective_app_id:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=(
                            "Requested provider connection does not belong to this application. "
                            "RouteLLM enforces strict per-application provider API key isolation."
                        ),
                    )
            connections = [c for c in all_connections if c.application_id == effective_app_id]
            enabled_connections = [c for c in connections if c.enabled]
            if not enabled_connections:
                app_rec = self._repo.get_application(principal.tenant_id, effective_app_id)
                app_label = app_rec.name if app_rec is not None else effective_app_id
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Application '{app_label}' has no dedicated AI provider API keys configured. "
                        "Each application must use its own provider API keys (OpenAI, Anthropic, Gemini, etc.) — "
                        "applications never share provider keys. Add this application's API keys in Applications or Providers."
                    ),
                )
        else:
            if len(principal.application_ids) > 1:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "This virtual API key is scoped to multiple applications. "
                        "Pass 'application_id' in your request so RouteLLM routes strictly through that application's dedicated AI provider keys."
                    ),
                )
            # Console / workspace admin call without an application_id:
            # Never silently borrow an application's dedicated key unless explicitly targeted by admin connectionId.
            if provider_connection_id and principal.auth_mode == "firebase":
                connections = [c for c in all_connections if c.connection_id == provider_connection_id]
            else:
                connections = [c for c in all_connections if c.application_id is None]
            enabled_connections = [c for c in connections if c.enabled]
            if not enabled_connections:
                if any(c.enabled and c.application_id is not None for c in all_connections):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=(
                            "All enabled AI provider keys are dedicated to specific applications. "
                            "Select an Application (or pass application_id) to route using that application's own provider keys, "
                            "or connect a separate Workspace/Playground key."
                        ),
                    )
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No enabled provider connections exist in this tenant. Connect a provider first.",
                )

        allowed_conn_ids = {c.connection_id for c in enabled_connections}
        models = [
            m
            for m in self._repo.list_models(principal.tenant_id, limit=250)
            if m.connection_id in allowed_conn_ids
        ]
        policy = self._resolve_active_policy(
            principal.tenant_id,
            policy_id=policy_id,
            application_id=effective_app_id,
            agent_id=agent_id,
        )
        spent_usd = self._repo.get_tenant_spent_usd(principal.tenant_id)

        parsed_provider, model_id, suffix_profile = parse_model_selector_with_suffix(
            effective_model, explicit_serving_provider
        )
        # If caller supplied an OpenRouter-style suffix like `:floor` or `:nitro`,
        # apply that routing profile while still respecting explicit `routing_profile`.
        if suffix_profile is not None and effective_profile is None:
            effective_profile = suffix_profile

        # If a specific model was suffixed (e.g. `anthropic/claude-sonnet-4-6:nitro`),
        # route directly to that model unless the stripped base is itself a routing alias.
        is_explicit_model_with_suffix = (
            suffix_profile is not None
            and not is_routing_alias(model_id)
            and routing_profile is None
            and routing_strategy is None
        )
        auto_mode = (
            not is_explicit_model_with_suffix
            and (
                is_routing_alias(model_id)
                or effective_profile is not None
                or routing_strategy is not None
            )
        )
        if is_routing_alias(model_id):
            effective_model = model_id

        # In Auto Mode, if an enabled commercial provider has zero chat models discovered yet
        # (e.g. a customer just connected OpenAI and immediately ran `Verify Live` before clicking
        # Discover Models), synthesize safe baseline chat candidates so Auto Mode works out of the box.
        if auto_mode and not require_embedding:
            existing_chat_conns = {
                m.connection_id
                for m in models
                if m.enabled and classify_non_chat_model_modality(m.model_id) is None
            }
            synthesized_auto: List[ModelRegistryEntry] = []
            for conn in enabled_connections:
                if conn.connection_id in existing_chat_conns:
                    continue
                if provider_connection_id and conn.connection_id != provider_connection_id:
                    continue
                if parsed_provider and conn.serving_provider != parsed_provider:
                    continue
                for boot_model in _AUTO_BOOTSTRAP_CHAT_MODELS.get(conn.serving_provider, []):
                    synthesized_auto.append(
                        ModelRegistryEntry(
                            entryId=f"autoboot__{conn.connection_id}__{boot_model}",
                            tenantId=principal.tenant_id,
                            applicationId=conn.application_id,
                            connectionId=conn.connection_id,
                            connectionName=conn.name,
                            servingProvider=conn.serving_provider,
                            endpointUrl=conn.base_url,
                            modelId=boot_model,
                            displayName=boot_model,
                            modelFamily=infer_model_family(boot_model, conn.serving_provider),
                            enabled=True,
                            modalities=["text", "image"] if "4o" in boot_model or "gemini" in boot_model else ["text"],
                            supportsStreaming=True,
                            supportsVision=("4o" in boot_model or "gemini" in boot_model),
                            supportsEmbeddings=False,
                            region=conn.region,
                        )
                    )
            if synthesized_auto:
                models = list(models) + synthesized_auto

        # In Direct Mode, if the user invokes an explicit model ID directly on an enabled connection
        # before running model discovery, synthesize an ephemeral candidate entry so Layer 1 still runs.
        if not auto_mode:
            has_registered_match = any(
                m.model_id == model_id
                and (provider_connection_id is None or m.connection_id == provider_connection_id)
                and (parsed_provider is None or m.serving_provider == parsed_provider)
                for m in models
            )
            if not has_registered_match:
                synth_conns = [
                    c
                    for c in enabled_connections
                    if (provider_connection_id is None or c.connection_id == provider_connection_id)
                    and (parsed_provider is None or c.serving_provider == parsed_provider)
                ]
                if not synth_conns and parsed_provider is None and provider_connection_id is None:
                    fam = infer_model_family(model_id)
                    fam_map = {
                        "openai": ServingProvider.OPENAI,
                        "claude": ServingProvider.ANTHROPIC,
                        "gemini": ServingProvider.GEMINI,
                        "deepseek": ServingProvider.DEEPSEEK,
                        "grok": ServingProvider.XAI,
                        "kimi": ServingProvider.MOONSHOT,
                        "glm": ServingProvider.ZHIPU,
                    }
                    mapped = fam_map.get(fam.value)
                    if mapped:
                        synth_conns = [c for c in enabled_connections if c.serving_provider == mapped]

                # Prefer healthy connections over degraded/unknown/unhealthy when synthesizing
                # direct-mode candidates (prevents picking a broken duplicate OpenAI connection!).
                health_rank = {"healthy": 0, "degraded": 1, "unknown": 2, "unhealthy": 3}

                def _health_str(conn: ProviderConnectionRecord) -> str:
                    return (
                        conn.health_status.value
                        if hasattr(conn.health_status, "value")
                        else str(conn.health_status)
                    )

                healthy_or_ok = [
                    c for c in synth_conns if _health_str(c) != "unhealthy"
                ]
                ordered_synth = healthy_or_ok or synth_conns
                ordered_synth.sort(
                    key=lambda c: (health_rank.get(_health_str(c), 2), c.priority)
                )
                if ordered_synth:
                    is_embed = "embed" in model_id.lower()
                    synthesized_direct: List[ModelRegistryEntry] = []
                    for cand_c in ordered_synth:
                        synthesized_direct.append(
                            ModelRegistryEntry(
                                entryId=f"direct__{cand_c.connection_id}__{model_id}",
                                tenantId=principal.tenant_id,
                                applicationId=cand_c.application_id,
                                connectionId=cand_c.connection_id,
                                connectionName=cand_c.name,
                                servingProvider=cand_c.serving_provider,
                                endpointUrl=cand_c.base_url,
                                modelId=model_id,
                                displayName=model_id,
                                modelFamily=infer_model_family(model_id, cand_c.serving_provider),
                                enabled=True,
                                modalities=["embedding"] if is_embed else ["text", "image"],
                                supportsStreaming=not is_embed,
                                supportsVision=not is_embed,
                                supportsTools=not is_embed,
                                supportsEmbeddings=is_embed,
                                region=cand_c.region,
                            )
                        )
                    models = list(models) + synthesized_direct

        return self._router.plan_route(
            principal=effective_principal,
            request=canonical_request,
            requested_model_or_alias=effective_model,
            connections=connections,
            models=models,
            policy=policy,
            explicit_profile=effective_profile,
            explicit_strategy=routing_strategy,
            explicit_connection_id=provider_connection_id,
            explicit_serving_provider=parsed_provider,
            parsed_model_id=model_id,
            tenant_spent_usd=spent_usd,
            require_embedding=require_embedding,
        )

    def _resolve_secret(self, connection: ProviderConnectionRecord) -> Optional[str]:
        if not connection.secret_ref:
            return None
        try:
            return self._secret_store.resolve_secret(connection.secret_ref)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Unable to resolve provider credential from Secret Store: {exc}",
            ) from exc

    def _select_failover_candidates(
        self, plan: RoutingPlan
    ) -> List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]]:
        """Filter ranked eligible candidates according to policy same-provider/cross-provider fallback rules."""
        if not plan.ordered_candidates:
            return []
        primary_conn, primary_model = plan.ordered_candidates[0]
        allow_same = plan.policy.allow_same_provider_fallback if plan.policy else True
        allow_cross = plan.policy.allow_cross_provider_fallback if plan.policy else True
        max_fallbacks = plan.policy.max_fallback_attempts if plan.policy else 2

        chain: List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]] = [
            (primary_conn, primary_model)
        ]
        for cand_conn, cand_model in plan.ordered_candidates[1:]:
            if len(chain) - 1 >= max_fallbacks:
                break
            is_same = cand_conn.serving_provider == primary_conn.serving_provider
            if is_same and not allow_same:
                continue
            if not is_same and not allow_cross:
                continue
            chain.append((cand_conn, cand_model))
        return chain

    def _persist_execution(
        self,
        *,
        request_id: str,
        principal: GatewayPrincipal,
        endpoint: str,
        requested_model: str,
        resolved_model_id: str,
        connection: ProviderConnectionRecord,
        model_entry: Optional[ModelRegistryEntry],
        stream: bool,
        status_value: str,
        latency_ms: float,
        usage: CanonicalUsage,
        routing_decision: Optional[RoutingDecisionRecord] = None,
        ttft_ms: Optional[float] = None,
        error_kind: Optional[str] = None,
        error_message: Optional[str] = None,
        application_id: Optional[str] = None,
        project_id: Optional[str] = None,
        agent_id: Optional[str] = None,
        cache_hit: bool = False,
        cache_match_type: Optional[str] = None,
        trace_id: Optional[str] = None,
        parent_span_id: Optional[str] = None,
    ) -> Tuple[Optional[float], MetadataProvenance]:
        cost_usd, pricing_prov = calculate_verified_cost(
            model_entry,
            usage,
            serving_provider=connection.serving_provider,
            resolved_model_id=resolved_model_id,
        )
        family = (
            model_entry.model_family
            if model_entry
            else infer_model_family(resolved_model_id, connection.serving_provider)
        )

        effective_application_id = application_id or (
            principal.application_ids[0] if len(principal.application_ids) == 1 else None
        )
        effective_project_id = project_id or (
            principal.project_ids[0] if len(principal.project_ids) == 1 else None
        )

        req_rec = RequestExecutionRecord(
            requestId=request_id,
            tenantId=principal.tenant_id,
            endpoint=endpoint,  # type: ignore[arg-type]
            authMode=principal.auth_mode,
            actorUid=principal.actor_uid,
            apiKeyId=principal.api_key_id,
            applicationId=effective_application_id,
            projectId=effective_project_id,
            agentId=agent_id,
            requestedModel=requested_model,
            resolvedModelId=resolved_model_id,
            connectionId=connection.connection_id,
            servingProvider=connection.serving_provider,
            modelFamily=family,
            stream=stream,
            status=status_value,  # type: ignore[arg-type]
            errorKind=error_kind,
            errorMessage=error_message,
            latencyMs=round(latency_ms, 2),
            ttftMs=round(ttft_ms, 2) if ttft_ms is not None else None,
            inputTokens=usage.input_tokens,
            outputTokens=usage.output_tokens,
            totalTokens=usage.total_tokens,
            estimatedCostUsd=cost_usd,
            routingDecision=routing_decision,
        )
        usage_rec = UsageMeteringRecord(
            usageId=request_id,
            requestId=request_id,
            tenantId=principal.tenant_id,
            actorUid=principal.actor_uid,
            apiKeyId=principal.api_key_id,
            applicationId=effective_application_id,
            projectId=effective_project_id,
            agentId=agent_id,
            connectionId=connection.connection_id,
            servingProvider=connection.serving_provider,
            modelId=resolved_model_id,
            modelFamily=family,
            inputTokens=usage.input_tokens,
            outputTokens=usage.output_tokens,
            totalTokens=usage.total_tokens,
            cachedTokens=usage.cached_tokens,
            reasoningTokens=usage.reasoning_tokens,
            estimatedCostUsd=cost_usd,
            pricingProvenance=pricing_prov,
            latencyMs=round(latency_ms, 2),
            status=status_value,  # type: ignore[arg-type]
        )
        self._repo.record_gateway_execution(principal.tenant_id, req_rec, usage_rec)
        # Phase 6: Persist real TTL-governed provider telemetry event (TTFT, latency, TPS, errors)
        http_code = None
        if error_kind == "rate_limit":
            http_code = 429
        elif error_kind == "server_error":
            http_code = 503
        elif error_kind == "timeout":
            http_code = 504
        elif error_kind == "auth_error":
            http_code = 401
        tel_event = TelemetryEventRecord(
            eventId=f"tel_{request_id}",
            tenantId=principal.tenant_id,
            requestId=request_id,
            providerConnectionId=connection.connection_id,
            servingProvider=connection.serving_provider,
            modelId=resolved_model_id,
            modelFamily=family,
            status=status_value,  # type: ignore[arg-type]
            latencyMs=round(latency_ms, 2),
            ttftMs=round(ttft_ms, 2) if ttft_ms is not None else None,
            tokensPerSecond=compute_tps(usage.output_tokens, latency_ms) if status_value == "succeeded" else None,
            inputTokens=usage.input_tokens,
            outputTokens=usage.output_tokens,
            httpStatus=http_code,
            errorKind=error_kind,
            fallbackCount=len(routing_decision.fallback_events) if routing_decision else 0,
            expiresAt=telemetry_ttl_timestamp(days=30),
        )
        self._repo.record_telemetry_event(principal.tenant_id, tel_event)

        # Phase 15: Strictly asynchronous, bounded, failure-isolated OTLP/WYRES span export.
        # An integration outage or error NEVER affects routing, streaming, metering, or Firestore persistence.
        if self._otlp_exporter is not None:
            try:
                settings = self._settings or get_settings()
                integrations = self._repo.list_integrations(principal.tenant_id, limit=25)
                enabled_targets = [i for i in integrations if i.enabled and i.export_traces]
                should_direct_wyres = settings.wyres_live_enabled
                if enabled_targets or should_direct_wyres:
                    end_ns = time.time_ns()
                    start_ns = max(0, end_ns - int(latency_ms * 1_000_000))
                    op_name = (
                        "embeddings"
                        if "embed" in endpoint
                        else "responses"
                        if "responses" in endpoint
                        else "chat"
                    )
                    tps = (
                        compute_tps(usage.output_tokens, latency_ms)
                        if status_value == "succeeded"
                        else None
                    )
                    base_attrs: Dict[str, Any] = {
                        "gen_ai.operation.name": op_name,
                        "gen_ai.system": connection.serving_provider.value,
                        "gen_ai.request.model": requested_model,
                        "gen_ai.response.model": resolved_model_id,
                        "routellm.requested_model": requested_model,
                        "routellm.resolved_model": resolved_model_id,
                        "routellm.model_family": family.value,
                        "routellm.connection_id": connection.connection_id,
                        "routellm.connection_name": connection.name,
                        "routellm.endpoint": endpoint,
                        "routellm.auth_mode": principal.auth_mode,
                        "routellm.stream": stream,
                        "routellm.status": status_value,
                        "routellm.latency_ms": round(latency_ms, 2),
                        "gen_ai.usage.input_tokens": usage.input_tokens,
                        "gen_ai.usage.output_tokens": usage.output_tokens,
                        "routellm.total_tokens": usage.total_tokens,
                        "routellm.estimated_cost_usd": cost_usd,
                        "routellm.pricing_provenance": pricing_prov.value,
                        "routellm.application_id": effective_application_id,
                        "routellm.project_id": effective_project_id,
                        "routellm.agent_id": agent_id,
                        "routellm.cache_hit": cache_hit,
                        "routellm.cache_match_type": cache_match_type,
                        "routellm.fallback_count": (
                            len(routing_decision.fallback_events) if routing_decision else 0
                        ),
                    }
                    if tps is not None:
                        base_attrs["routellm.tokens_per_second"] = round(tps, 2)
                    if http_code is not None:
                        base_attrs["routellm.http_status"] = http_code
                    if ttft_ms is not None:
                        base_attrs["routellm.ttft_ms"] = round(ttft_ms, 2)
                    if error_kind:
                        base_attrs["routellm.error_kind"] = error_kind
                    if routing_decision is not None:
                        base_attrs["routellm.routing.mode"] = routing_decision.mode
                        base_attrs["routellm.routing.strategy"] = (
                            routing_decision.strategy.value
                            if hasattr(routing_decision.strategy, "value")
                            else str(routing_decision.strategy)
                        )
                        base_attrs["routellm.routing.profile"] = (
                            routing_decision.resolved_profile.value
                            if hasattr(routing_decision.resolved_profile, "value")
                            else str(routing_decision.resolved_profile)
                        )
                        base_attrs["routellm.routing.scope"] = routing_decision.routing_scope
                        base_attrs["routellm.routing.task_category"] = (
                            routing_decision.detected_task_category.value
                            if hasattr(routing_decision.detected_task_category, "value")
                            else str(routing_decision.detected_task_category)
                        )
                        base_attrs["routellm.routing.candidates_evaluated"] = len(
                            routing_decision.candidates_evaluated
                        )
                        base_attrs["routellm.routing.cascade_escalated"] = any(
                            c.escalated for c in routing_decision.cascade_events
                        )
                        base_attrs["routellm.routing.requires_tools"] = bool(
                            routing_decision.requires_tools
                        )
                        base_attrs["routellm.routing.requires_structured_outputs"] = bool(
                            routing_decision.requires_structured_outputs
                        )
                        if routing_decision.matched_rule_name:
                            base_attrs["routellm.routing.matched_rule"] = (
                                routing_decision.matched_rule_name
                            )
                        pa = routing_decision.prompt_analysis
                        if pa is not None:
                            base_attrs["routellm.prompt.intent"] = (
                                pa.intent.value if hasattr(pa.intent, "value") else str(pa.intent)
                            )
                            base_attrs["routellm.prompt.complexity_tier"] = pa.complexity_tier
                            base_attrs["routellm.prompt.complexity_score"] = pa.complexity_score
                            base_attrs["routellm.prompt.domain"] = pa.domain
                            base_attrs["routellm.prompt.data_sensitivity"] = pa.data_sensitivity
                            base_attrs["routellm.prompt.pii_detected"] = bool(
                                pa.data_sensitivity == "sensitive_pii"
                                or pa.detected_pii_categories
                            )

                    span_name = f"routellm.gateway.{endpoint.strip('/').replace('/', '.')}"

                    # 1. Tenant-configured OTLP / WYRES integrations
                    for integ in enabled_targets:
                        payload = build_otlp_trace_payload(
                            service_name="routellm-gateway",
                            tenant_id=principal.tenant_id,
                            request_id=request_id,
                            span_name=span_name,
                            attributes=base_attrs,
                            start_time_unix_nano=start_ns,
                            end_time_unix_nano=end_ns,
                            status_ok=(status_value == "succeeded"),
                            error_message=error_message,
                            redact_pii=integ.redact_pii,
                            wyres_project=settings.resolved_wyres_project,
                            deployment_environment=settings.resolved_wyres_environment,
                            trace_id=trace_id,
                            parent_span_id=parent_span_id,
                        )
                        ok_enq = self._otlp_exporter.enqueue(
                            tenant_id=principal.tenant_id,
                            integration_id=integ.integration_id,
                            span_payload=payload,
                        )
                        if not ok_enq:
                            self._repo.record_integration_delivery(
                                principal.tenant_id,
                                integ.integration_id,
                                dropped_delta=1,
                            )

                    # 2. Global environment-configured WYRES live telemetry (WYRES_TRACING=true)
                    if should_direct_wyres and settings.resolved_wyres_endpoint:
                        wyres_payload = build_otlp_trace_payload(
                            service_name="routellm-gateway",
                            tenant_id=principal.tenant_id,
                            request_id=request_id,
                            span_name=span_name,
                            attributes=base_attrs,
                            start_time_unix_nano=start_ns,
                            end_time_unix_nano=end_ns,
                            status_ok=(status_value == "succeeded"),
                            error_message=error_message,
                            redact_pii=True,
                            wyres_project=settings.resolved_wyres_project,
                            deployment_environment=settings.resolved_wyres_environment,
                            trace_id=trace_id,
                            parent_span_id=parent_span_id,
                        )
                        self._otlp_exporter.schedule_direct_export(
                            endpoint_url=settings.resolved_wyres_endpoint,
                            api_key=settings.resolved_wyres_api_key,
                            payload=wyres_payload,
                            project=settings.resolved_wyres_project,
                            environment=settings.resolved_wyres_environment,
                        )
            except Exception:
                pass

        return cost_usd, pricing_prov

    async def _invoke_with_failover(
        self,
        *,
        principal: GatewayPrincipal,
        plan: RoutingPlan,
        canonical_template: CanonicalRequest,
    ) -> Tuple[Any, ProviderConnectionRecord, ModelRegistryEntry, RoutingDecisionRecord]:
        """Layer 3 execution loop with circuit breakers and policy-safe same/cross-provider failover."""
        chain = self._select_failover_candidates(plan)
        decision = plan.decision
        last_exc: Optional[ProviderExecutionError] = None
        last_conn, last_entry = chain[0]

        for idx, (conn, entry) in enumerate(chain):
            last_conn, last_entry = conn, entry
            req_for_candidate = canonical_template.model_copy(update={"model": entry.model_id})
            secret = self._resolve_secret(conn)
            adapter = self._adapter_factory.get_adapter(conn)
            retries_used = 0
            # Automatic bounded retry on transient 429/timeout/5xx hiccups on sole or last deployment
            max_local_retries = 1 if idx == len(chain) - 1 else 0
            resp = None

            while True:
                try:
                    with start_genai_span(
                        "routellm.provider.invoke",
                        tenant_id=principal.tenant_id,
                        request_id=canonical_template.metadata.get("request_id", "invoke"),
                        attributes={
                            "gen_ai.system": conn.serving_provider.value,
                            "gen_ai.request.model": entry.model_id,
                            "routellm.model_family": entry.model_family.value,
                            "routellm.routing.mode": decision.mode,
                            "routellm.retry_attempt": retries_used,
                        },
                    ) as span:
                        resp = await adapter.invoke(conn, secret, req_for_candidate)
                        span.set_attribute("gen_ai.usage.input_tokens", resp.usage.input_tokens)
                        span.set_attribute("gen_ai.usage.output_tokens", resp.usage.output_tokens)
                        tps = compute_tps(resp.usage.output_tokens, resp.latency_ms)
                        if tps is not None:
                            span.set_attribute("routellm.tps", tps)
                    break
                except ProviderExecutionError as exc:
                    is_transient = exc.retryable or exc.kind.value in (
                        "rate_limit",
                        "timeout",
                        "server_error",
                        "network_error",
                    )
                    if is_transient and retries_used < max_local_retries:
                        retries_used += 1
                        backoff = (
                            0.0
                            if get_settings().environment == "test"
                            else min(exc.retry_after_seconds or (0.25 * retries_used), 1.5)
                        )
                        if backoff > 0:
                            await asyncio.sleep(backoff)
                        continue
                    last_exc = exc
                    self._circuits.record_failure(
                        principal.tenant_id,
                        conn.connection_id,
                        conn.serving_provider,
                        entry.model_id,
                        error_kind=exc.kind.value,
                        retryable=exc.retryable,
                    )
                    can_failover = (
                        exc.retryable
                        or exc.kind.value
                        in ("auth_error", "network_error", "timeout", "server_error", "rate_limit")
                        or (decision.mode == "auto" and exc.kind.value == "invalid_request")
                    ) and (idx + 1 < len(chain))
                    if not can_failover:
                        raise last_exc
                    next_conn, next_entry = chain[idx + 1]
                    scope = (
                        "same_provider"
                        if next_conn.serving_provider == conn.serving_provider
                        else "cross_provider"
                    )
                    decision.fallback_events.append(
                        FallbackEvent(
                            fromConnectionId=conn.connection_id,
                            fromProvider=conn.serving_provider,
                            fromModelId=entry.model_id,
                            toConnectionId=next_conn.connection_id,
                            toProvider=next_conn.serving_provider,
                            toModelId=next_entry.model_id,
                            fallbackScope=scope,
                            errorKind=exc.kind.value,
                            reason=exc.message,
                        )
                    )
                    resp = None
                    break

            if resp is None:
                continue

            self._circuits.record_success(
                principal.tenant_id,
                conn.connection_id,
                conn.serving_provider,
                entry.model_id,
                latency_ms=resp.latency_ms,
            )

            # Stage 4 Cascading Routing: validate cheap/fast model quality and escalate if weak/uncertain
            if (
                decision.strategy == RoutingStrategy.CASCADING
                and idx == 0
                and len(chain) >= 2
            ):
                min_q = plan.policy.cascade_min_quality_score if plan.policy else 0.70
                passed, q_score, q_reasons = evaluate_response_quality(
                    request=req_for_candidate,
                    response_text=resp.content,
                    finish_reason=resp.finish_reason,
                    analysis=plan.prompt_analysis,
                    min_quality_score=min_q,
                )
                if not passed:
                    next_conn, next_entry = chain[1]
                    decision.cascade_events.append(
                        CascadeEvent(
                            initialConnectionId=conn.connection_id,
                            initialProvider=conn.serving_provider,
                            initialModelId=entry.model_id,
                            escalated=True,
                            escalatedToConnectionId=next_conn.connection_id,
                            escalatedToProvider=next_conn.serving_provider,
                            escalatedToModelId=next_entry.model_id,
                            qualityScore=q_score,
                            qualityPassed=False,
                            validationReasons=q_reasons,
                        )
                    )
                    continue
                decision.cascade_events.append(
                    CascadeEvent(
                        initialConnectionId=conn.connection_id,
                        initialProvider=conn.serving_provider,
                        initialModelId=entry.model_id,
                        escalated=False,
                        qualityScore=q_score,
                        qualityPassed=True,
                        validationReasons=[],
                    )
                )

            decision.selected_connection_id = conn.connection_id
            decision.selected_serving_provider = conn.serving_provider
            decision.selected_model_id = entry.model_id
            decision.selected_model_family = entry.model_family
            if decision.pipeline_stages:
                decision.pipeline_stages[-1] = {
                    "stage": 4,
                    "name": "Execute, Validate & Fallback",
                    "status": "completed",
                    "summary": (
                        f"Served by {conn.serving_provider.value}/{entry.model_id} in {resp.latency_ms:.0f} ms"
                        + (f" ({retries_used} retry)" if retries_used else "")
                        + (
                            f" (escalated from {decision.cascade_events[0].initial_model_id})"
                            if decision.cascade_events and decision.cascade_events[0].escalated
                            else ""
                        )
                        + (
                            f" ({len(decision.fallback_events)} fallback(s))"
                            if decision.fallback_events
                            else ""
                        )
                    ),
                }
            return resp, conn, entry, decision

        assert last_exc is not None
        raise last_exc

    async def execute_chat_completion(
        self, principal: GatewayPrincipal, req: ChatCompletionRequest
    ) -> ChatCompletionResponse:
        request_id = f"req_{uuid.uuid4().hex[:16]}"
        canonical_preview = translate_chat_request(req, req.model)
        # Phase 13: Optional tenant governance pre-provider PII redaction
        try:
            gov = self._repo.get_governance_policy(principal.tenant_id)
            if gov.pii_redaction_enabled and gov.redact_before_provider:
                redacted_msgs: List[CanonicalMessage] = []
                for m in canonical_preview.messages:
                    if isinstance(m.content, str):
                        clean_text, _ = detect_and_redact_pii(m.content, gov.redact_categories)
                        redacted_msgs.append(m.model_copy(update={"content": clean_text}))
                    else:
                        redacted_msgs.append(m)
                canonical_preview = canonical_preview.model_copy(update={"messages": redacted_msgs})
        except Exception:
            pass
        plan = self.build_routing_plan(
            principal,
            canonical_request=canonical_preview,
            requested_model=req.model,
            routing_profile=req.routing_profile,
            routing_strategy=req.routing_strategy,
            policy_id=req.policy_id,
            provider_connection_id=req.provider_connection_id,
            explicit_serving_provider=req.serving_provider,
            application_id=req.application_id,
            project_id=req.project_id,
            agent_id=req.agent_id,
        )

        # Active Tenant-Isolated Semantic Cache for /v1/chat/completions
        settings = self._settings or get_settings()
        cache_enabled = (
            req.cache is True
            if req.cache is not None
            else (settings.semantic_cache_enabled and settings.environment != "test")
        )
        cacheable_request = (
            cache_enabled
            and not req.tools
            and not req.response_format
            and (req.temperature is None or req.temperature <= 0.3)
        )
        primary_conn, primary_entry = plan.ordered_candidates[0]
        cache_app_scope = (
            req.application_id
            or (principal.application_ids[0] if len(principal.application_ids) == 1 else "default")
        )
        cache_model_key = f"{primary_conn.serving_provider.value}/{primary_entry.model_id}"
        cache_query_text = "\n".join(
            f"{m.role}: {m.content if isinstance(m.content, str) else json.dumps([p.model_dump() for p in m.content])}"
            for m in canonical_preview.messages
        ).strip()
        cache_exact_hash = (
            hashlib.sha256(
                f"{cache_app_scope}::{cache_model_key}::none::{cache_query_text}".encode("utf-8")
            ).hexdigest()
            if cacheable_request and cache_query_text
            else None
        )
        cache_query_vec = (
            deterministic_local_vector(cache_query_text, 64)
            if cache_exact_hash
            else None
        )

        started = time.perf_counter()
        if cache_exact_hash and cache_query_vec is not None:
            try:
                cached_hit = self._repo.lookup_cache_entry(
                    principal.tenant_id,
                    application_id=cache_app_scope,
                    model_id=cache_model_key,
                    prompt_version="none",
                    exact_hash=cache_exact_hash,
                    query_embedding=cache_query_vec,
                    similarity_threshold=settings.semantic_cache_min_similarity,
                )
            except Exception:
                cached_hit = None
            if cached_hit is not None:
                cached_entry, match_type, _sim = cached_hit
                hit_latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
                self._persist_execution(
                    request_id=request_id,
                    principal=principal,
                    endpoint="/v1/chat/completions",
                    requested_model=req.model,
                    resolved_model_id=primary_entry.model_id,
                    connection=primary_conn,
                    model_entry=primary_entry,
                    stream=False,
                    status_value="succeeded",
                    latency_ms=hit_latency_ms,
                    usage=CanonicalUsage(input_tokens=0, output_tokens=0, total_tokens=0),
                    routing_decision=plan.decision,
                    application_id=req.application_id,
                    project_id=req.project_id,
                    agent_id=req.agent_id,
                    cache_hit=True,
                    cache_match_type=match_type,
                    trace_id=str(req.metadata.get("wyres_trace_id")) if req.metadata.get("wyres_trace_id") else None,
                    parent_span_id=str(req.metadata.get("wyres_parent_span_id")) if req.metadata.get("wyres_parent_span_id") else None,
                )
                return ChatCompletionResponse(
                    id=f"chatcmpl-{request_id}",
                    created=int(time.time()),
                    model=primary_entry.model_id,
                    choices=[
                        ChatCompletionChoice(
                            index=0,
                            message=ChatCompletionChoiceMessage(content=cached_entry.response_text),
                            finish_reason="stop",
                        )
                    ],
                    usage=ChatCompletionUsage(
                        prompt_tokens=0,
                        completion_tokens=0,
                        total_tokens=0,
                    ),
                    routellm=RouteLLMMetadataEnvelope(
                        request_id=request_id,
                        tenant_id=principal.tenant_id,
                        connection_id=primary_conn.connection_id,
                        serving_provider=primary_conn.serving_provider,
                        model_family=primary_entry.model_family,
                        endpoint_url=primary_conn.base_url,
                        latency_ms=hit_latency_ms,
                        estimated_cost_usd=0.0,
                        pricing_provenance=MetadataProvenance.PROVIDER_DOCUMENTED,
                        routing_decision=plan.decision,
                        cache_hit=True,
                        cache_match_type=match_type,
                    ),
                )

        try:
            resp, conn, entry, decision = await self._invoke_with_failover(
                principal=principal,
                plan=plan,
                canonical_template=canonical_preview,
            )
        except ProviderExecutionError as exc:
            primary_conn, primary_entry = plan.ordered_candidates[0]
            self._persist_execution(
                request_id=request_id,
                principal=principal,
                endpoint="/v1/chat/completions",
                requested_model=req.model,
                resolved_model_id=primary_entry.model_id,
                connection=primary_conn,
                model_entry=primary_entry,
                stream=False,
                status_value="failed",
                latency_ms=(time.perf_counter() - started) * 1000.0,
                usage=CanonicalUsage(),
                routing_decision=plan.decision,
                error_kind=exc.kind.value,
                error_message=exc.message,
                application_id=req.application_id,
                project_id=req.project_id,
                agent_id=req.agent_id,
            )
            raise HTTPException(
                status_code=exc.status_code or status.HTTP_502_BAD_GATEWAY,
                detail={
                    "error": {
                        "message": exc.message,
                        "type": exc.kind.value,
                        "provider": exc.serving_provider,
                        "retryable": exc.retryable,
                        "request_id": request_id,
                    }
                },
            ) from exc

        cost_usd, pricing_prov = self._persist_execution(
            request_id=request_id,
            principal=principal,
            endpoint="/v1/chat/completions",
            requested_model=req.model,
            resolved_model_id=entry.model_id,
            connection=conn,
            model_entry=entry,
            stream=False,
            status_value="succeeded",
            latency_ms=resp.latency_ms,
            usage=resp.usage,
            routing_decision=decision,
            application_id=req.application_id,
            project_id=req.project_id,
            agent_id=req.agent_id,
            trace_id=str(req.metadata.get("wyres_trace_id")) if req.metadata.get("wyres_trace_id") else None,
            parent_span_id=str(req.metadata.get("wyres_parent_span_id")) if req.metadata.get("wyres_parent_span_id") else None,
        )

        # Store succeeded cacheable text completions in tenant-isolated Semantic Cache
        if (
            cache_exact_hash
            and cache_query_vec is not None
            and resp.content
            and not resp.tool_calls
        ):
            try:
                from app.domain.models import utc_now as _utc_now

                created_now = _utc_now()
                actual_model_key = f"{conn.serving_provider.value}/{entry.model_id}"
                actual_hash = hashlib.sha256(
                    f"{cache_app_scope}::{actual_model_key}::none::{cache_query_text}".encode("utf-8")
                ).hexdigest()
                self._repo.store_cache_entry(
                    principal.tenant_id,
                    SemanticCacheEntry(
                        cacheId=f"cch_{uuid.uuid4().hex[:14]}",
                        tenantId=principal.tenant_id,
                        applicationId=cache_app_scope,
                        modelId=actual_model_key,
                        promptVersion="none",
                        exactHash=actual_hash,
                        queryText=cache_query_text[:4000],
                        responseText=resp.content,
                        embedding=cache_query_vec,
                        createdAt=created_now,
                        expiresAt=created_now + timedelta(seconds=settings.semantic_cache_ttl_seconds),
                    ),
                )
            except Exception:
                pass

        formatted_tool_calls = (
            [
                {
                    "id": tc.id,
                    "type": "function",
                    "function": {"name": tc.name, "arguments": tc.arguments_json},
                }
                for tc in resp.tool_calls
            ]
            if resp.tool_calls
            else None
        )

        return ChatCompletionResponse(
            id=f"chatcmpl-{request_id}",
            created=int(time.time()),
            model=resp.model,
            choices=[
                ChatCompletionChoice(
                    index=0,
                    message=ChatCompletionChoiceMessage(
                        content=resp.content,
                        reasoning_content=resp.reasoning_content,
                        tool_calls=formatted_tool_calls,
                    ),
                    finish_reason=resp.finish_reason or "stop",
                )
            ],
            usage=ChatCompletionUsage(
                prompt_tokens=resp.usage.input_tokens,
                completion_tokens=resp.usage.output_tokens,
                total_tokens=resp.usage.total_tokens,
                cached_tokens=resp.usage.cached_tokens,
                reasoning_tokens=resp.usage.reasoning_tokens,
            ),
            routellm=RouteLLMMetadataEnvelope(
                request_id=request_id,
                tenant_id=principal.tenant_id,
                connection_id=conn.connection_id,
                serving_provider=conn.serving_provider,
                model_family=entry.model_family,
                endpoint_url=conn.base_url,
                latency_ms=resp.latency_ms,
                estimated_cost_usd=cost_usd,
                pricing_provenance=pricing_prov,
                reasoning_content=resp.reasoning_content,
                routing_decision=decision,
            ),
        )

    def stream_chat_completion(
        self, principal: GatewayPrincipal, req: ChatCompletionRequest
    ) -> Tuple[str, AsyncIterator[str]]:
        request_id = f"req_{uuid.uuid4().hex[:16]}"
        canonical_preview = translate_chat_request(req, req.model)
        plan = self.build_routing_plan(
            principal,
            canonical_request=canonical_preview,
            requested_model=req.model,
            routing_profile=req.routing_profile,
            routing_strategy=req.routing_strategy,
            policy_id=req.policy_id,
            provider_connection_id=req.provider_connection_id,
            explicit_serving_provider=req.serving_provider,
            application_id=req.application_id,
            project_id=req.project_id,
            agent_id=req.agent_id,
        )
        conn, entry = plan.ordered_candidates[0]
        canonical = canonical_preview.model_copy(update={"model": entry.model_id})
        secret = self._resolve_secret(conn)
        adapter = self._adapter_factory.get_adapter(conn)

        async def _sse_generator() -> AsyncIterator[str]:
            started = time.perf_counter()
            ttft_ms: Optional[float] = None
            usage = CanonicalUsage()
            created = int(time.time())
            status_value = "succeeded"
            err_kind: Optional[str] = None
            err_msg: Optional[str] = None

            try:
                async for ev in adapter.stream(conn, secret, canonical):
                    if ev.event_type in ("text_delta", "reasoning_delta", "tool_call_delta"):
                        if ttft_ms is None:
                            ttft_ms = (time.perf_counter() - started) * 1000.0
                        delta: Dict[str, Any] = {}
                        if ev.delta_text is not None:
                            delta["content"] = ev.delta_text
                        if ev.reasoning_delta is not None:
                            delta["reasoning_content"] = ev.reasoning_delta
                        if ev.event_type == "tool_call_delta":
                            delta["tool_calls"] = [
                                {
                                    "index": ev.tool_call_index or 0,
                                    "id": ev.tool_call_id,
                                    "type": "function",
                                    "function": {
                                        "name": ev.tool_call_name,
                                        "arguments": ev.tool_call_arguments_delta or "",
                                    },
                                }
                            ]
                        chunk_payload = {
                            "id": f"chatcmpl-{request_id}",
                            "object": "chat.completion.chunk",
                            "created": created,
                            "model": entry.model_id,
                            "choices": [{"index": 0, "delta": delta, "finish_reason": None}],
                            "routellm": {
                                "request_id": request_id,
                                "serving_provider": conn.serving_provider.value,
                                "model_family": entry.model_family.value,
                                "routing_mode": plan.decision.mode,
                            },
                        }
                        yield f"data: {json.dumps(chunk_payload)}\n\n"
                    elif ev.event_type == "usage" and ev.usage is not None:
                        usage = ev.usage
                    elif ev.event_type == "done" and ev.finish_reason:
                        done_chunk = {
                            "id": f"chatcmpl-{request_id}",
                            "object": "chat.completion.chunk",
                            "created": created,
                            "model": entry.model_id,
                            "choices": [
                                {"index": 0, "delta": {}, "finish_reason": ev.finish_reason}
                            ],
                        }
                        yield f"data: {json.dumps(done_chunk)}\n\n"

                self._circuits.record_success(
                    principal.tenant_id,
                    conn.connection_id,
                    conn.serving_provider,
                    entry.model_id,
                    latency_ms=(time.perf_counter() - started) * 1000.0,
                )
                usage_chunk = {
                    "id": f"chatcmpl-{request_id}",
                    "object": "chat.completion.chunk",
                    "created": created,
                    "model": entry.model_id,
                    "choices": [],
                    "usage": {
                        "prompt_tokens": usage.input_tokens,
                        "completion_tokens": usage.output_tokens,
                        "total_tokens": usage.total_tokens,
                    },
                }
                yield f"data: {json.dumps(usage_chunk)}\n\n"
                yield "data: [DONE]\n\n"

            except asyncio.CancelledError:
                status_value = "cancelled"
                raise
            except ProviderExecutionError as exc:
                status_value = "failed"
                err_kind = exc.kind.value
                err_msg = exc.message
                self._circuits.record_failure(
                    principal.tenant_id,
                    conn.connection_id,
                    conn.serving_provider,
                    entry.model_id,
                    error_kind=exc.kind.value,
                    retryable=exc.retryable,
                )
                err_payload = {
                    "error": {
                        "message": exc.message,
                        "type": exc.kind.value,
                        "provider": exc.serving_provider,
                        "request_id": request_id,
                    }
                }
                yield f"data: {json.dumps(err_payload)}\n\n"
                yield "data: [DONE]\n\n"
            finally:
                self._persist_execution(
                    request_id=request_id,
                    principal=principal,
                    endpoint="/v1/chat/completions",
                    requested_model=req.model,
                    resolved_model_id=entry.model_id,
                    connection=conn,
                    model_entry=entry,
                    stream=True,
                    status_value=status_value,
                    latency_ms=(time.perf_counter() - started) * 1000.0,
                    ttft_ms=ttft_ms,
                    usage=usage,
                    routing_decision=plan.decision,
                    error_kind=err_kind,
                    error_message=err_msg,
                    application_id=req.application_id,
                    project_id=req.project_id,
                    agent_id=req.agent_id,
                    trace_id=str(req.metadata.get("wyres_trace_id")) if req.metadata.get("wyres_trace_id") else None,
                    parent_span_id=str(req.metadata.get("wyres_parent_span_id")) if req.metadata.get("wyres_parent_span_id") else None,
                )

        return request_id, _sse_generator()

    async def execute_responses(
        self, principal: GatewayPrincipal, req: ResponsesCreateRequest
    ) -> ResponsesCreateResponse:
        request_id = f"req_{uuid.uuid4().hex[:16]}"
        canonical_preview = translate_responses_request(req, req.model)
        plan = self.build_routing_plan(
            principal,
            canonical_request=canonical_preview,
            requested_model=req.model,
            routing_profile=req.routing_profile,
            routing_strategy=req.routing_strategy,
            policy_id=req.policy_id,
            provider_connection_id=req.provider_connection_id,
            explicit_serving_provider=req.serving_provider,
            application_id=req.application_id,
            project_id=req.project_id,
            agent_id=req.agent_id,
        )

        # Active Tenant-Isolated Semantic Cache for /v1/responses
        settings = self._settings or get_settings()
        cache_enabled = (
            req.cache is True
            if req.cache is not None
            else (settings.semantic_cache_enabled and settings.environment != "test")
        )
        cacheable_request = (
            cache_enabled
            and not req.tools
            and not req.text
            and (req.temperature is None or req.temperature <= 0.3)
        )
        primary_conn, primary_entry = plan.ordered_candidates[0]
        cache_app_scope = (
            req.application_id
            or (principal.application_ids[0] if len(principal.application_ids) == 1 else "default")
        )
        cache_model_key = f"{primary_conn.serving_provider.value}/{primary_entry.model_id}"
        cache_query_text = "\n".join(
            f"{m.role}: {m.content if isinstance(m.content, str) else json.dumps([p.model_dump() for p in m.content])}"
            for m in canonical_preview.messages
        ).strip()
        cache_exact_hash = (
            hashlib.sha256(
                f"{cache_app_scope}::{cache_model_key}::responses::{cache_query_text}".encode("utf-8")
            ).hexdigest()
            if cacheable_request and cache_query_text
            else None
        )
        cache_query_vec = (
            deterministic_local_vector(cache_query_text, 64)
            if cache_exact_hash
            else None
        )

        started = time.perf_counter()
        if cache_exact_hash and cache_query_vec is not None:
            try:
                cached_hit = self._repo.lookup_cache_entry(
                    principal.tenant_id,
                    application_id=cache_app_scope,
                    model_id=cache_model_key,
                    prompt_version="responses",
                    exact_hash=cache_exact_hash,
                    query_embedding=cache_query_vec,
                    similarity_threshold=settings.semantic_cache_min_similarity,
                )
            except Exception:
                cached_hit = None
            if cached_hit is not None:
                cached_entry, match_type, _sim = cached_hit
                hit_latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
                self._persist_execution(
                    request_id=request_id,
                    principal=principal,
                    endpoint="/v1/responses",
                    requested_model=req.model,
                    resolved_model_id=primary_entry.model_id,
                    connection=primary_conn,
                    model_entry=primary_entry,
                    stream=False,
                    status_value="succeeded",
                    latency_ms=hit_latency_ms,
                    usage=CanonicalUsage(input_tokens=0, output_tokens=0, total_tokens=0),
                    routing_decision=plan.decision,
                    application_id=req.application_id,
                    project_id=req.project_id,
                    agent_id=req.agent_id,
                )
                return ResponsesCreateResponse(
                    id=f"resp_{request_id}",
                    created_at=int(time.time()),
                    status="completed",
                    model=primary_entry.model_id,
                    output=[
                        {
                            "type": "message",
                            "role": "assistant",
                            "content": [{"type": "output_text", "text": cached_entry.response_text}],
                        }
                    ],
                    output_text=cached_entry.response_text,
                    usage={"input_tokens": 0, "output_tokens": 0, "total_tokens": 0},
                    routellm=RouteLLMMetadataEnvelope(
                        request_id=request_id,
                        tenant_id=principal.tenant_id,
                        connection_id=primary_conn.connection_id,
                        serving_provider=primary_conn.serving_provider,
                        model_family=primary_entry.model_family,
                        endpoint_url=primary_conn.base_url,
                        latency_ms=hit_latency_ms,
                        estimated_cost_usd=0.0,
                        pricing_provenance=MetadataProvenance.PROVIDER_DOCUMENTED,
                        routing_decision=plan.decision,
                        cache_hit=True,
                        cache_match_type=match_type,
                    ),
                )

        try:
            resp, conn, entry, decision = await self._invoke_with_failover(
                principal=principal,
                plan=plan,
                canonical_template=canonical_preview,
            )
        except ProviderExecutionError as exc:
            primary_conn, primary_entry = plan.ordered_candidates[0]
            self._persist_execution(
                request_id=request_id,
                principal=principal,
                endpoint="/v1/responses",
                requested_model=req.model,
                resolved_model_id=primary_entry.model_id,
                connection=primary_conn,
                model_entry=primary_entry,
                stream=False,
                status_value="failed",
                latency_ms=(time.perf_counter() - started) * 1000.0,
                usage=CanonicalUsage(),
                routing_decision=plan.decision,
                error_kind=exc.kind.value,
                error_message=exc.message,
                application_id=req.application_id,
                project_id=req.project_id,
                agent_id=req.agent_id,
            )
            raise HTTPException(
                status_code=exc.status_code or status.HTTP_502_BAD_GATEWAY,
                detail=exc.message,
            ) from exc

        cost_usd, pricing_prov = self._persist_execution(
            request_id=request_id,
            principal=principal,
            endpoint="/v1/responses",
            requested_model=req.model,
            resolved_model_id=entry.model_id,
            connection=conn,
            model_entry=entry,
            stream=False,
            status_value="succeeded",
            latency_ms=resp.latency_ms,
            usage=resp.usage,
            routing_decision=decision,
            application_id=req.application_id,
            project_id=req.project_id,
            agent_id=req.agent_id,
            trace_id=str(req.metadata.get("wyres_trace_id")) if req.metadata.get("wyres_trace_id") else None,
            parent_span_id=str(req.metadata.get("wyres_parent_span_id")) if req.metadata.get("wyres_parent_span_id") else None,
        )

        if (
            cache_exact_hash
            and cache_query_vec is not None
            and resp.content
            and not resp.tool_calls
        ):
            try:
                from app.domain.models import utc_now as _utc_now

                created_now = _utc_now()
                actual_model_key = f"{conn.serving_provider.value}/{entry.model_id}"
                actual_hash = hashlib.sha256(
                    f"{cache_app_scope}::{actual_model_key}::responses::{cache_query_text}".encode("utf-8")
                ).hexdigest()
                self._repo.store_cache_entry(
                    principal.tenant_id,
                    SemanticCacheEntry(
                        cacheId=f"cch_{uuid.uuid4().hex[:14]}",
                        tenantId=principal.tenant_id,
                        applicationId=cache_app_scope,
                        modelId=actual_model_key,
                        promptVersion="responses",
                        exactHash=actual_hash,
                        queryText=cache_query_text[:4000],
                        responseText=resp.content,
                        embedding=cache_query_vec,
                        createdAt=created_now,
                        expiresAt=created_now + timedelta(seconds=settings.semantic_cache_ttl_seconds),
                    ),
                )
            except Exception:
                pass

        output_items: List[Dict[str, Any]] = [
            {
                "type": "message",
                "role": "assistant",
                "content": [{"type": "output_text", "text": resp.content}],
            }
        ]
        for tc in resp.tool_calls:
            output_items.append(
                {
                    "type": "function_call",
                    "call_id": tc.id,
                    "name": tc.name,
                    "arguments": tc.arguments_json,
                }
            )

        return ResponsesCreateResponse(
            id=f"resp_{request_id}",
            created_at=int(time.time()),
            status="completed",
            model=resp.model,
            output=output_items,
            output_text=resp.content,
            usage={
                "input_tokens": resp.usage.input_tokens,
                "output_tokens": resp.usage.output_tokens,
                "total_tokens": resp.usage.total_tokens,
            },
            routellm=RouteLLMMetadataEnvelope(
                request_id=request_id,
                tenant_id=principal.tenant_id,
                connection_id=conn.connection_id,
                serving_provider=conn.serving_provider,
                model_family=entry.model_family,
                endpoint_url=conn.base_url,
                latency_ms=resp.latency_ms,
                estimated_cost_usd=cost_usd,
                pricing_provenance=pricing_prov,
                reasoning_content=resp.reasoning_content,
                routing_decision=decision,
            ),
        )

    def stream_responses(
        self, principal: GatewayPrincipal, req: ResponsesCreateRequest
    ) -> Tuple[str, AsyncIterator[str]]:
        """OpenAI Responses API SSE streaming endpoint (`response.output_text.delta` + `response.completed`)."""
        request_id = f"req_{uuid.uuid4().hex[:16]}"
        canonical_preview = translate_responses_request(req, req.model)
        canonical_preview = canonical_preview.model_copy(update={"stream": True})
        plan = self.build_routing_plan(
            principal,
            canonical_request=canonical_preview,
            requested_model=req.model,
            routing_profile=req.routing_profile,
            routing_strategy=req.routing_strategy,
            policy_id=req.policy_id,
            provider_connection_id=req.provider_connection_id,
            explicit_serving_provider=req.serving_provider,
            application_id=req.application_id,
            project_id=req.project_id,
            agent_id=req.agent_id,
        )
        conn, entry = plan.ordered_candidates[0]
        canonical = canonical_preview.model_copy(update={"model": entry.model_id, "stream": True})
        secret = self._resolve_secret(conn)
        adapter = self._adapter_factory.get_adapter(conn)

        async def _sse_generator() -> AsyncIterator[str]:
            started = time.perf_counter()
            ttft_ms: Optional[float] = None
            usage = CanonicalUsage()
            status_value = "succeeded"
            err_kind: Optional[str] = None
            err_msg: Optional[str] = None
            full_text = ""
            created_at = int(time.time())
            resp_id = f"resp_{request_id}"

            created_ev = {
                "type": "response.created",
                "response": {
                    "id": resp_id,
                    "object": "response",
                    "created_at": created_at,
                    "status": "in_progress",
                    "model": entry.model_id,
                },
            }
            yield f"event: response.created\ndata: {json.dumps(created_ev)}\n\n"

            try:
                async for ev in adapter.stream(conn, secret, canonical):
                    if ev.event_type == "usage" and ev.usage:
                        usage = ev.usage
                        continue
                    if ev.event_type == "text_delta" and ev.delta_text:
                        if ttft_ms is None:
                            ttft_ms = (time.perf_counter() - started) * 1000.0
                        full_text += ev.delta_text
                        delta_ev = {
                            "type": "response.output_text.delta",
                            "item_id": f"msg_{request_id}",
                            "output_index": 0,
                            "content_index": 0,
                            "delta": ev.delta_text,
                        }
                        yield f"event: response.output_text.delta\ndata: {json.dumps(delta_ev)}\n\n"

                self._circuits.record_success(
                    principal.tenant_id,
                    conn.connection_id,
                    conn.serving_provider,
                    entry.model_id,
                    latency_ms=(time.perf_counter() - started) * 1000.0,
                )
                done_text_ev = {
                    "type": "response.output_text.done",
                    "item_id": f"msg_{request_id}",
                    "output_index": 0,
                    "content_index": 0,
                    "text": full_text,
                }
                yield f"event: response.output_text.done\ndata: {json.dumps(done_text_ev)}\n\n"

                completed_ev = {
                    "type": "response.completed",
                    "response": {
                        "id": resp_id,
                        "object": "response",
                        "created_at": created_at,
                        "status": "completed",
                        "model": entry.model_id,
                        "output_text": full_text,
                        "output": [
                            {
                                "type": "message",
                                "role": "assistant",
                                "content": [{"type": "output_text", "text": full_text}],
                            }
                        ],
                        "usage": {
                            "input_tokens": usage.input_tokens,
                            "output_tokens": usage.output_tokens,
                            "total_tokens": usage.total_tokens,
                        },
                        "routellm": {
                            "request_id": request_id,
                            "tenant_id": principal.tenant_id,
                            "serving_provider": conn.serving_provider.value,
                            "model_family": entry.model_family.value,
                        },
                    },
                }
                yield f"event: response.completed\ndata: {json.dumps(completed_ev)}\n\n"
            except asyncio.CancelledError:
                status_value = "cancelled"
                raise
            except ProviderExecutionError as exc:
                status_value = "failed"
                err_kind = exc.kind.value
                err_msg = exc.message
                self._circuits.record_failure(
                    principal.tenant_id,
                    conn.connection_id,
                    conn.serving_provider,
                    entry.model_id,
                    error_kind=exc.kind.value,
                    retryable=exc.retryable,
                )
                err_ev = {
                    "type": "error",
                    "error": {
                        "message": exc.message,
                        "type": exc.kind.value,
                        "provider": exc.serving_provider,
                        "request_id": request_id,
                    },
                }
                yield f"event: error\ndata: {json.dumps(err_ev)}\n\n"
            finally:
                self._persist_execution(
                    request_id=request_id,
                    principal=principal,
                    endpoint="/v1/responses",
                    requested_model=req.model,
                    resolved_model_id=entry.model_id,
                    connection=conn,
                    model_entry=entry,
                    stream=True,
                    status_value=status_value,
                    latency_ms=(time.perf_counter() - started) * 1000.0,
                    ttft_ms=ttft_ms,
                    usage=usage,
                    routing_decision=plan.decision,
                    error_kind=err_kind,
                    error_message=err_msg,
                    application_id=req.application_id,
                    project_id=req.project_id,
                    agent_id=req.agent_id,
                    trace_id=str(req.metadata.get("wyres_trace_id")) if req.metadata.get("wyres_trace_id") else None,
                    parent_span_id=str(req.metadata.get("wyres_parent_span_id")) if req.metadata.get("wyres_parent_span_id") else None,
                )

        return request_id, _sse_generator()

    async def execute_embeddings(
        self, principal: GatewayPrincipal, req: EmbeddingCreateRequest
    ) -> EmbeddingCreateResponse:
        request_id = f"req_{uuid.uuid4().hex[:16]}"
        inputs = [req.input] if isinstance(req.input, str) else req.input
        canonical_preview = CanonicalRequest(
            model=req.model,
            messages=[CanonicalMessage(role="user", content=" ".join(inputs))],
            stream=False,
        )
        plan = self.build_routing_plan(
            principal,
            canonical_request=canonical_preview,
            requested_model=req.model,
            provider_connection_id=req.provider_connection_id,
            explicit_serving_provider=req.serving_provider,
            application_id=req.application_id,
            project_id=req.project_id,
            require_embedding=True,
        )
        conn, entry = plan.ordered_candidates[0]
        secret = self._resolve_secret(conn)
        adapter = self._adapter_factory.get_adapter(conn)

        started = time.perf_counter()
        try:
            emb_resp = await adapter.embed(
                conn,
                secret,
                model=entry.model_id,
                inputs=inputs,
                dimensions=req.dimensions,
            )
        except ProviderExecutionError as exc:
            self._persist_execution(
                request_id=request_id,
                principal=principal,
                endpoint="/v1/embeddings",
                requested_model=req.model,
                resolved_model_id=entry.model_id,
                connection=conn,
                model_entry=entry,
                stream=False,
                status_value="failed",
                latency_ms=(time.perf_counter() - started) * 1000.0,
                usage=CanonicalUsage(),
                routing_decision=plan.decision,
                error_kind=exc.kind.value,
                error_message=exc.message,
                application_id=req.application_id,
                project_id=req.project_id,
            )
            raise HTTPException(
                status_code=exc.status_code or status.HTTP_502_BAD_GATEWAY,
                detail=exc.message,
            ) from exc

        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        cost_usd, pricing_prov = self._persist_execution(
            request_id=request_id,
            principal=principal,
            endpoint="/v1/embeddings",
            requested_model=req.model,
            resolved_model_id=emb_resp.model,
            connection=conn,
            model_entry=entry,
            stream=False,
            status_value="succeeded",
            latency_ms=latency_ms,
            usage=emb_resp.usage,
            routing_decision=plan.decision,
            application_id=req.application_id,
            project_id=req.project_id,
        )

        return EmbeddingCreateResponse(
            data=[
                EmbeddingDataItem(index=idx, embedding=vec)
                for idx, vec in enumerate(emb_resp.embeddings)
            ],
            model=emb_resp.model,
            usage={
                "prompt_tokens": emb_resp.usage.input_tokens,
                "total_tokens": emb_resp.usage.total_tokens,
            },
            routellm=RouteLLMMetadataEnvelope(
                request_id=request_id,
                tenant_id=principal.tenant_id,
                connection_id=conn.connection_id,
                serving_provider=conn.serving_provider,
                model_family=infer_model_family(emb_resp.model, conn.serving_provider),
                endpoint_url=conn.base_url,
                latency_ms=latency_ms,
                estimated_cost_usd=cost_usd,
                pricing_provenance=pricing_prov,
                routing_decision=plan.decision,
            ),
        )
