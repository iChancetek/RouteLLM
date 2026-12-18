"""Tests for model metadata normalization, context windows, and Auto snapshot deduplication."""

from __future__ import annotations

from app.domain.gateway import GatewayPrincipal
from app.domain.providers import (
    CanonicalMessage,
    CanonicalRequest,
    MetadataProvenance,
    ModelFamily,
    ModelRegistryEntry,
    ProviderConnectionRecord,
    ProviderHealthStatus,
    ServingProvider,
)
from app.providers.model_metadata import (
    canonicalize_snapshot_model_id,
    enrich_model_registry_entry,
    normalize_model_capabilities,
)
from app.routing.circuit_breaker import CircuitBreakerRegistry
from app.routing.engine import IntelligentRoutingEngine


def _make_entry(
    model_id: str,
    *,
    conn_id: str = "conn_oa",
    provider: ServingProvider = ServingProvider.OPENAI,
    family: ModelFamily = ModelFamily.OPENAI,
    modalities=None,
    context_window=None,
    cap_prov: MetadataProvenance = MetadataProvenance.DISCOVERED_LIVE,
    supports_vision=None,
) -> ModelRegistryEntry:
    return ModelRegistryEntry(
        entryId=f"{conn_id}_{model_id}",
        tenantId="t1",
        connectionId=conn_id,
        connectionName="OpenAI",
        servingProvider=provider,
        endpointUrl="https://api.openai.com/v1",
        modelId=model_id,
        displayName=model_id,
        modelFamily=family,
        enabled=True,
        modalities=modalities if modalities is not None else ["text"],
        contextWindow=context_window,
        supportsVision=supports_vision,
        capabilityProvenance=cap_prov,
    )


def test_normalizer_fixes_inverted_modalities_and_populates_context_windows():
    # Audio TTS / STT / Realtime must NEVER carry text or vision
    tts = normalize_model_capabilities("gpt-4o-mini-tts")
    assert tts.modalities == ["audio", "tts"]
    assert tts.supports_audio is True
    assert tts.supports_vision is False
    assert tts.context_window == 16_000

    stt = normalize_model_capabilities("gpt-4o-transcribe")
    assert stt.modalities == ["audio", "stt"]
    assert stt.supports_audio is True
    assert stt.supports_vision is False

    rt = normalize_model_capabilities("gpt-realtime-2.1-mini")
    assert rt.modalities == ["audio", "realtime"]
    assert rt.supports_audio is True
    assert rt.supports_vision is False
    assert rt.context_window == 128_000

    # Image generation models must be tagged image (not text)
    img = normalize_model_capabilities("gpt-image-2.6-flare")
    assert img.modalities == ["image"]
    assert img.supports_vision is False
    assert img.context_window == 32_000

    # Frontier multimodal models must include vision, tools, reasoning, and verified context
    gpt54 = normalize_model_capabilities("gpt-5.4")
    assert gpt54.modalities == ["text", "vision"]
    assert gpt54.supports_vision is True
    assert gpt54.supports_tools is True
    assert gpt54.supports_reasoning is True
    assert gpt54.context_window == 1_000_000

    gpt61 = normalize_model_capabilities("gpt-6.1-terra")
    assert gpt61.modalities == ["text", "vision"]
    assert gpt61.supports_vision is True
    assert gpt61.supports_tools is True
    assert gpt61.supports_reasoning is True
    assert gpt61.context_window == 1_000_000


def test_read_time_enrichment_heals_stale_firestore_entries_and_respects_admin_overrides():
    stale_tts = _make_entry("gpt-4o-mini-tts", modalities=["text", "image"], supports_vision=True)
    healed_tts = enrich_model_registry_entry(stale_tts)
    assert healed_tts.modalities == ["audio", "tts"]
    assert healed_tts.supports_vision is False
    assert healed_tts.supports_audio is True
    assert healed_tts.context_window == 16_000
    assert healed_tts.input_price_per_million_usd is not None

    stale_gpt6 = _make_entry("gpt-6.1-terra", modalities=["text"], supports_vision=False)
    healed_gpt6 = enrich_model_registry_entry(stale_gpt6)
    assert healed_gpt6.modalities == ["text", "vision"]
    assert healed_gpt6.supports_vision is True
    assert healed_gpt6.context_window == 1_000_000

    # Explicit ADMIN_VERIFIED text-only override must remain untouched
    admin_text_only = _make_entry(
        "gpt-4o",
        modalities=["text"],
        context_window=8192,
        supports_vision=False,
        cap_prov=MetadataProvenance.ADMIN_VERIFIED,
    )
    preserved = enrich_model_registry_entry(admin_text_only)
    assert preserved.modalities == ["text"]
    assert preserved.supports_vision is False
    assert preserved.context_window == 8192


def test_snapshot_canonicalizer_and_auto_router_deduplication():
    assert canonicalize_snapshot_model_id("gpt-4o-mini-2024-07-18") == ("gpt-4o-mini", "2024-07-18")
    assert canonicalize_snapshot_model_id("gpt-5.4-mini-2026-03-17") == ("gpt-5.4-mini", "2026-03-17")
    assert canonicalize_snapshot_model_id("claude-sonnet-4-20250514") == ("claude-sonnet-4", "20250514")
    assert canonicalize_snapshot_model_id("gpt-4-0613") == ("gpt-4", "0613")
    assert canonicalize_snapshot_model_id("gpt-5.4-mini") == ("gpt-5.4-mini", None)

    conn = ProviderConnectionRecord(
        connectionId="conn_oa",
        tenantId="t1",
        name="OpenAI Primary",
        servingProvider=ServingProvider.OPENAI,
        protocol="openai_compatible",
        baseUrl="https://api.openai.com/v1",
        enabled=True,
        healthStatus=ProviderHealthStatus.HEALTHY,
        createdBy="u1",
    )
    models = [
        enrich_model_registry_entry(_make_entry("gpt-4o-mini")),
        enrich_model_registry_entry(_make_entry("gpt-4o-mini-2024-07-18")),
        enrich_model_registry_entry(_make_entry("gpt-5.4-mini")),
        enrich_model_registry_entry(_make_entry("gpt-5.4-mini-2026-03-17")),
    ]
    principal = GatewayPrincipal(
        tenant_id="t1",
        auth_mode="api_key",
        actor_uid="u1",
        scopes=["gateway:invoke"],
    )
    req = CanonicalRequest(
        model="auto",
        messages=[CanonicalMessage(role="user", content="Summarize this paragraph.")],
    )
    engine = IntelligentRoutingEngine(CircuitBreakerRegistry())

    # Auto Mode deduplicates dated snapshots against canonical aliases
    auto_plan = engine.plan_route(
        principal=principal,
        request=req,
        requested_model_or_alias="auto",
        parsed_model_id=None,
        explicit_serving_provider=None,
        explicit_connection_id=None,
        connections=[conn],
        models=models,
        policy=None,
    )
    evaluated_ids = {ev.model_id for ev in auto_plan.decision.candidates_evaluated}
    assert evaluated_ids == {"gpt-4o-mini", "gpt-5.4-mini"}

    # Direct Mode still pins exact dated snapshot cleanly
    direct_plan = engine.plan_route(
        principal=principal,
        request=req,
        requested_model_or_alias="openai/gpt-4o-mini-2024-07-18",
        parsed_model_id="gpt-4o-mini-2024-07-18",
        explicit_serving_provider=ServingProvider.OPENAI,
        explicit_connection_id=None,
        connections=[conn],
        models=models,
        policy=None,
    )
    assert direct_plan.ordered_candidates[0][1].model_id == "gpt-4o-mini-2024-07-18"

