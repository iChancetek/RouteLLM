"""Official provider-documented token pricing schedules (USD per 1M tokens).

Used strictly as `MetadataProvenance.PROVIDER_DOCUMENTED` fallback when neither an admin
override (`ADMIN_VERIFIED`) nor a live `/models` pricing payload (`DISCOVERED_LIVE`) is set.
Unknown, custom, third-party host, and self-hosted models always return `None` (`UNKNOWN`)
so unverified prices are never fabricated.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

from app.domain.providers import CanonicalUsage, MetadataProvenance, ServingProvider


@dataclass(frozen=True)
class DocumentedModelRate:
    input_per_million_usd: float
    output_per_million_usd: float
    cached_input_per_million_usd: Optional[float] = None


# Prefix-ordered tables (longest / most-specific prefixes first within each provider).
_OPENAI_RATES: Tuple[Tuple[str, DocumentedModelRate], ...] = (
    ("gpt-6-pro", DocumentedModelRate(30.00, 180.00)),
    ("gpt-6-mini", DocumentedModelRate(0.75, 4.50, 0.075)),
    ("gpt-6-nano", DocumentedModelRate(0.20, 1.25, 0.02)),
    ("gpt-6.1-terra", DocumentedModelRate(2.50, 15.00, 0.25)),
    ("gpt-6", DocumentedModelRate(2.50, 15.00, 0.25)),
    ("gpt-5.6-terra", DocumentedModelRate(2.50, 15.00, 0.25)),
    ("gpt-5.6", DocumentedModelRate(2.50, 15.00, 0.25)),
    ("gpt-5.5", DocumentedModelRate(2.50, 15.00, 0.25)),
    ("gpt-5.4-pro", DocumentedModelRate(30.00, 180.00)),
    ("gpt-5.4-mini", DocumentedModelRate(0.75, 4.50, 0.075)),
    ("gpt-5.4-nano", DocumentedModelRate(0.20, 1.25, 0.02)),
    ("gpt-5.4-codex", DocumentedModelRate(2.50, 15.00, 0.25)),
    ("gpt-5.4", DocumentedModelRate(2.50, 15.00, 0.25)),
    ("gpt-5.3", DocumentedModelRate(1.75, 14.00, 0.175)),
    ("gpt-5.2-pro", DocumentedModelRate(21.00, 168.00)),
    ("gpt-5.2-mini", DocumentedModelRate(0.40, 2.50, 0.04)),
    ("gpt-5.2-nano", DocumentedModelRate(0.10, 0.60, 0.01)),
    ("gpt-5.2-codex", DocumentedModelRate(1.75, 14.00, 0.175)),
    ("gpt-5.2", DocumentedModelRate(1.75, 14.00, 0.175)),
    ("gpt-5.1-codex-mini", DocumentedModelRate(0.25, 2.00, 0.025)),
    ("gpt-5.1-codex", DocumentedModelRate(1.25, 10.00, 0.125)),
    ("gpt-5.1-mini", DocumentedModelRate(0.25, 2.00, 0.025)),
    ("gpt-5.1", DocumentedModelRate(1.25, 10.00, 0.125)),
    ("gpt-5-pro", DocumentedModelRate(15.00, 120.00)),
    ("gpt-5-codex", DocumentedModelRate(1.25, 10.00, 0.125)),
    ("gpt-5-mini", DocumentedModelRate(0.25, 2.00, 0.025)),
    ("gpt-5-nano", DocumentedModelRate(0.05, 0.40, 0.005)),
    ("gpt-5-chat-latest", DocumentedModelRate(1.25, 10.00, 0.125)),
    ("gpt-5", DocumentedModelRate(1.25, 10.00, 0.125)),
    ("gpt-4.1-nano", DocumentedModelRate(0.10, 0.40, 0.025)),
    ("gpt-4.1-mini", DocumentedModelRate(0.40, 1.60, 0.10)),
    ("gpt-4.1", DocumentedModelRate(2.00, 8.00, 0.50)),
    ("gpt-4o-mini-realtime", DocumentedModelRate(0.60, 2.40, 0.30)),
    ("gpt-4o-mini-audio", DocumentedModelRate(0.15, 0.60, 0.075)),
    ("gpt-4o-mini-transcribe", DocumentedModelRate(1.25, 5.00)),
    ("gpt-4o-mini-tts", DocumentedModelRate(0.60, 12.00)),
    ("gpt-4o-mini-search", DocumentedModelRate(0.15, 0.60)),
    ("gpt-4o-mini", DocumentedModelRate(0.15, 0.60, 0.075)),
    ("gpt-4o-realtime", DocumentedModelRate(5.00, 20.00, 2.50)),
    ("gpt-4o-audio", DocumentedModelRate(2.50, 10.00, 1.25)),
    ("gpt-4o-transcribe", DocumentedModelRate(2.50, 10.00)),
    ("gpt-4o-search", DocumentedModelRate(2.50, 10.00)),
    ("gpt-4o", DocumentedModelRate(2.50, 10.00, 1.25)),
    ("gpt-realtime-2.1-mini", DocumentedModelRate(0.60, 2.40, 0.30)),
    ("gpt-realtime-2.1", DocumentedModelRate(4.00, 16.00, 0.40)),
    ("gpt-realtime-mini", DocumentedModelRate(0.60, 2.40, 0.30)),
    ("gpt-realtime", DocumentedModelRate(4.00, 16.00, 0.40)),
    ("gpt-live-1.1", DocumentedModelRate(4.00, 16.00, 0.40)),
    ("gpt-live", DocumentedModelRate(4.00, 16.00, 0.40)),
    ("gpt-audio-mini", DocumentedModelRate(0.60, 2.40)),
    ("gpt-audio", DocumentedModelRate(2.50, 10.00)),
    ("gpt-transcribe", DocumentedModelRate(2.50, 10.00)),
    ("chatgpt-4o-latest", DocumentedModelRate(5.00, 15.00)),
    ("chat-latest", DocumentedModelRate(1.25, 10.00, 0.125)),
    ("codex-mini", DocumentedModelRate(1.50, 6.00, 0.375)),
    ("computer-use-preview", DocumentedModelRate(3.00, 12.00)),
    ("o4-mini-deep-research", DocumentedModelRate(2.00, 8.00, 0.50)),
    ("o4-mini", DocumentedModelRate(1.10, 4.40, 0.275)),
    ("o3-deep-research", DocumentedModelRate(10.00, 40.00, 2.50)),
    ("o3-pro", DocumentedModelRate(20.00, 80.00)),
    ("o3-mini", DocumentedModelRate(1.10, 4.40, 0.55)),
    ("o3", DocumentedModelRate(2.00, 8.00, 0.50)),
    ("o1-pro", DocumentedModelRate(150.00, 600.00)),
    ("o1-mini", DocumentedModelRate(1.10, 4.40, 0.55)),
    ("o1-preview", DocumentedModelRate(15.00, 60.00, 7.50)),
    ("o1", DocumentedModelRate(15.00, 60.00, 7.50)),
    ("gpt-4-turbo", DocumentedModelRate(10.00, 30.00)),
    ("gpt-4", DocumentedModelRate(30.00, 60.00)),
    ("gpt-3.5-turbo", DocumentedModelRate(0.50, 1.50)),
    ("text-embedding-3-large", DocumentedModelRate(0.13, 0.00)),
    ("text-embedding-3-small", DocumentedModelRate(0.02, 0.00)),
    ("text-embedding-ada-002", DocumentedModelRate(0.10, 0.00)),
    ("tts-1-hd", DocumentedModelRate(30.00, 0.00)),
    ("tts-1", DocumentedModelRate(15.00, 0.00)),
    ("whisper-1", DocumentedModelRate(6.00, 0.00)),
    ("babbage-002", DocumentedModelRate(0.40, 0.40)),
    ("davinci-002", DocumentedModelRate(2.00, 2.00)),
)

_ANTHROPIC_RATES: Tuple[Tuple[str, DocumentedModelRate], ...] = (
    ("claude-opus-4-6", DocumentedModelRate(15.00, 75.00, 1.50)),
    ("claude-opus-4.6", DocumentedModelRate(15.00, 75.00, 1.50)),
    ("claude-opus-4-5", DocumentedModelRate(15.00, 75.00, 1.50)),
    ("claude-opus-4.5", DocumentedModelRate(15.00, 75.00, 1.50)),
    ("claude-opus-4", DocumentedModelRate(15.00, 75.00, 1.50)),
    ("claude-4-opus", DocumentedModelRate(15.00, 75.00, 1.50)),
    ("claude-sonnet-4-6", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-sonnet-4.6", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-sonnet-4-5", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-sonnet-4.5", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-sonnet-4", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-4-sonnet", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-haiku-4-5", DocumentedModelRate(1.00, 5.00, 0.10)),
    ("claude-haiku-4.5", DocumentedModelRate(1.00, 5.00, 0.10)),
    ("claude-3-7-sonnet", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-3.7-sonnet", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-3-5-sonnet", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-3.5-sonnet", DocumentedModelRate(3.00, 15.00, 0.30)),
    ("claude-3-5-haiku", DocumentedModelRate(0.80, 4.00, 0.08)),
    ("claude-3.5-haiku", DocumentedModelRate(0.80, 4.00, 0.08)),
    ("claude-3-opus", DocumentedModelRate(15.00, 75.00, 1.50)),
    ("claude-3-haiku", DocumentedModelRate(0.25, 1.25, 0.03)),
)

_GEMINI_RATES: Tuple[Tuple[str, DocumentedModelRate], ...] = (
    ("gemini-3-pro", DocumentedModelRate(2.00, 12.00, 0.20)),
    ("gemini-3-flash", DocumentedModelRate(0.50, 3.00, 0.05)),
    ("gemini-2.5-pro", DocumentedModelRate(1.25, 10.00, 0.3125)),
    ("gemini-2.5-flash-lite", DocumentedModelRate(0.10, 0.40, 0.025)),
    ("gemini-2.5-flash", DocumentedModelRate(0.30, 2.50, 0.075)),
    ("gemini-2.0-flash-lite", DocumentedModelRate(0.075, 0.30)),
    ("gemini-2.0-flash", DocumentedModelRate(0.10, 0.40, 0.025)),
    ("gemini-1.5-pro", DocumentedModelRate(1.25, 5.00, 0.3125)),
    ("gemini-1.5-flash", DocumentedModelRate(0.075, 0.30, 0.01875)),
    ("gemini-embedding-001", DocumentedModelRate(0.15, 0.00)),
    ("text-embedding-004", DocumentedModelRate(0.00, 0.00)),
)

_DEEPSEEK_RATES: Tuple[Tuple[str, DocumentedModelRate], ...] = (
    ("deepseek-reasoner", DocumentedModelRate(0.55, 2.19, 0.14)),
    ("deepseek-r1", DocumentedModelRate(0.55, 2.19, 0.14)),
    ("deepseek-chat", DocumentedModelRate(0.27, 1.10, 0.07)),
    ("deepseek-v3", DocumentedModelRate(0.27, 1.10, 0.07)),
)

_MOONSHOT_RATES: Tuple[Tuple[str, DocumentedModelRate], ...] = (
    ("kimi-k2.5", DocumentedModelRate(0.60, 2.50, 0.15)),
    ("kimi-k2", DocumentedModelRate(0.60, 2.50, 0.15)),
    ("kimi-latest", DocumentedModelRate(0.60, 2.50, 0.15)),
    ("moonshot-v1-128k", DocumentedModelRate(0.84, 0.84)),
    ("moonshot-v1-32k", DocumentedModelRate(0.34, 0.34)),
    ("moonshot-v1-8k", DocumentedModelRate(0.17, 0.17)),
)

_ZHIPU_RATES: Tuple[Tuple[str, DocumentedModelRate], ...] = (
    ("glm-4.6", DocumentedModelRate(0.60, 2.20)),
    ("glm-4.5-flash", DocumentedModelRate(0.01, 0.01)),
    ("glm-4.5-air", DocumentedModelRate(0.20, 1.10)),
    ("glm-4.5", DocumentedModelRate(0.60, 2.20)),
    ("glm-4-plus", DocumentedModelRate(0.70, 0.70)),
    ("glm-4-air", DocumentedModelRate(0.14, 0.14)),
    ("glm-4-flash", DocumentedModelRate(0.01, 0.01)),
)

_XAI_RATES: Tuple[Tuple[str, DocumentedModelRate], ...] = (
    ("grok-3-mini", DocumentedModelRate(0.30, 0.50, 0.075)),
    ("grok-3", DocumentedModelRate(3.00, 15.00, 0.75)),
    ("grok-2-vision", DocumentedModelRate(2.00, 10.00)),
    ("grok-2", DocumentedModelRate(2.00, 10.00)),
)

_PROVIDER_TABLES: Dict[str, Tuple[Tuple[str, DocumentedModelRate], ...]] = {
    ServingProvider.OPENAI.value: _OPENAI_RATES,
    ServingProvider.ANTHROPIC.value: _ANTHROPIC_RATES,
    ServingProvider.GEMINI.value: _GEMINI_RATES,
    ServingProvider.DEEPSEEK.value: _DEEPSEEK_RATES,
    ServingProvider.XAI.value: _XAI_RATES,
    ServingProvider.MOONSHOT.value: _MOONSHOT_RATES,
    ServingProvider.ZHIPU.value: _ZHIPU_RATES,
}

_PROVIDER_ALIASES: Dict[str, str] = {
    "google": ServingProvider.GEMINI.value,
    "x-ai": ServingProvider.XAI.value,
    "z.ai": ServingProvider.ZHIPU.value,
    "zai": ServingProvider.ZHIPU.value,
}

_DATE_SUFFIX_RE = re.compile(r"-(?:20\d{2}-\d{2}-\d{2}|20\d{6}|\d{4})$")


def _normalize_model_id(raw_model_id: str) -> str:
    cleaned = raw_model_id.strip().lower()
    if "/" in cleaned:
        prefix, rest = cleaned.split("/", 1)
        if prefix in _PROVIDER_TABLES or prefix in _PROVIDER_ALIASES or prefix == "zhipu":
            cleaned = rest.strip()
    if cleaned.startswith("ft:"):
        parts = cleaned.split(":")
        if len(parts) >= 2 and parts[1].strip():
            cleaned = parts[1].strip()
    return cleaned


def lookup_documented_pricing(
    serving_provider: ServingProvider | str,
    model_id: str,
) -> Optional[DocumentedModelRate]:
    """Look up official first-party provider-documented token rates (USD per 1M tokens).

    Returns None for self-hosted, third-party host (Groq/Together/Fireworks/etc.), or
    uncataloged models so unverified rates are never invented.
    """
    prov_key = (
        serving_provider.value
        if isinstance(serving_provider, ServingProvider)
        else str(serving_provider).strip().lower()
    )
    prov_key = _PROVIDER_ALIASES.get(prov_key, prov_key)
    table = _PROVIDER_TABLES.get(prov_key)
    if not table:
        return None

    norm = _normalize_model_id(model_id)
    stripped = _DATE_SUFFIX_RE.sub("", norm)

    # 1. Exact match (with or without trailing date snapshot)
    for prefix, rate in table:
        if norm == prefix or stripped == prefix:
            return rate

    # 2. Longest prefix match bounded by '-', '.', ':', or end-of-string
    for prefix, rate in table:
        for candidate in (norm, stripped):
            if candidate.startswith(prefix) and (
                len(candidate) == len(prefix)
                or candidate[len(prefix)] in ("-", ".", ":", "_")
            ):
                return rate

    return None


def compute_documented_cost_usd(
    serving_provider: ServingProvider | str,
    model_id: str,
    usage: CanonicalUsage,
) -> Tuple[Optional[float], MetadataProvenance]:
    """Calculate USD cost strictly from official provider-documented rates."""
    rate = lookup_documented_pricing(serving_provider, model_id)
    if rate is None:
        return None, MetadataProvenance.UNKNOWN

    cached = max(0, int(usage.cached_tokens or 0))
    billable_input = max(0, int(usage.input_tokens or 0) - cached)
    output_tokens = max(0, int(usage.output_tokens or 0))

    cached_rate = (
        rate.cached_input_per_million_usd
        if rate.cached_input_per_million_usd is not None
        else rate.input_per_million_usd
    )
    cost = (
        (billable_input / 1_000_000.0) * rate.input_per_million_usd
        + (cached / 1_000_000.0) * cached_rate
        + (output_tokens / 1_000_000.0) * rate.output_per_million_usd
    )
    return round(cost, 8), MetadataProvenance.PROVIDER_DOCUMENTED


def estimate_cost_from_token_counts(
    serving_provider: ServingProvider | str,
    model_id: str,
    input_tokens: int,
    output_tokens: int,
    cached_tokens: Optional[int] = None,
) -> Optional[float]:
    """Convenience helper for read-time historical reconciliation of unpriced token records."""
    if (input_tokens or 0) <= 0 and (output_tokens or 0) <= 0:
        return 0.0
    cost, _ = compute_documented_cost_usd(
        serving_provider,
        model_id,
        CanonicalUsage(
            input_tokens=input_tokens or 0,
            output_tokens=output_tokens or 0,
            total_tokens=(input_tokens or 0) + (output_tokens or 0),
            cached_tokens=cached_tokens,
        ),
    )
    return cost

