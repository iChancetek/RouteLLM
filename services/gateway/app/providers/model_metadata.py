"""Authoritative Model Metadata Normalizer, Context Window Registry & Snapshot Canonicalizer.

Enriches raw `/v1/models` payloads (such as OpenAI's `/v1/models`, which omits context windows,
pricing, and modality tags) at both discovery time and Firestore read time:
  1. Fixes inverted modalities (`*-tts*` -> audio/tts, `*transcribe*`/`whisper` -> audio/stt,
     `*realtime*`/`live`/`audio` -> audio/realtime, `gpt-image-*` -> image, multimodal
     `gpt-4o*`/`gpt-5*`/`gpt-6*`/`claude-*`/`gemini-*` -> text + vision).
  2. Populates documented context windows & max output tokens when endpoints omit them.
  3. Parses dated snapshot suffixes (`gpt-4o-mini-2024-07-18`, `gpt-5.4-mini-2026-03-17`,
     `claude-sonnet-4-20250514`, `gpt-4-0613`) so Auto Mode doesn't score redundant snapshots
     alongside canonical aliases, while Direct Mode can still pin any exact snapshot.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from app.domain.providers import (
    MetadataProvenance,
    ModelRegistryEntry,
    ServingProvider,
)
from app.providers.pricing import lookup_documented_pricing


@dataclass(frozen=True)
class ModelContextSpec:
    context_window: int
    max_output_tokens: Optional[int] = None


@dataclass(frozen=True)
class NormalizedModelCapabilities:
    modalities: List[str]
    supports_streaming: bool
    supports_tools: bool
    supports_structured_outputs: bool
    supports_vision: bool
    supports_audio: bool
    supports_video: bool
    supports_reasoning: bool
    supports_embeddings: bool
    context_window: Optional[int]
    max_output_tokens: Optional[int]


# Snapshot patterns matched at the end of a model ID:
#   -YYYY-MM-DD (e.g. gpt-4o-mini-2024-07-18, gpt-5.4-mini-2026-03-17)
#   -YYYYMMDD   (e.g. claude-sonnet-4-20250514, claude-3-5-sonnet-20241022)
#   -MMDD       (e.g. gpt-4-0613, gpt-3.5-turbo-0125, gpt-4-1106-preview handled below)
_SNAPSHOT_SUFFIX_RE = re.compile(
    r"-(20\d{2}-\d{2}-\d{2}|20\d{6}|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))$"
)

# Prefix-ordered documented context window specs (longest / most specific first).
_CONTEXT_SPECS: Tuple[Tuple[str, ModelContextSpec], ...] = (
    # OpenAI GPT-6 / GPT-5 series
    ("gpt-6-pro", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-6-mini", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-6-nano", ModelContextSpec(400_000, 128_000)),
    ("gpt-6.1-terra", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-6", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-5.6-terra", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-5.6", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-5.5", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-5.4-pro", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-5.4-mini", ModelContextSpec(400_000, 128_000)),
    ("gpt-5.4-nano", ModelContextSpec(400_000, 128_000)),
    ("gpt-5.4-codex", ModelContextSpec(400_000, 128_000)),
    ("gpt-5.4", ModelContextSpec(1_000_000, 128_000)),
    ("gpt-5.3", ModelContextSpec(400_000, 128_000)),
    ("gpt-5.2", ModelContextSpec(400_000, 128_000)),
    ("gpt-5.1", ModelContextSpec(400_000, 128_000)),
    ("gpt-5", ModelContextSpec(400_000, 128_000)),
    ("chat-latest", ModelContextSpec(400_000, 128_000)),
    # OpenAI GPT-4.1 / GPT-4o / Realtime / Audio / Image
    ("gpt-4.1", ModelContextSpec(1_047_576, 32_768)),
    ("gpt-4o-mini-tts", ModelContextSpec(16_000, None)),
    ("gpt-4o-mini-transcribe", ModelContextSpec(16_000, None)),
    ("gpt-4o-transcribe", ModelContextSpec(16_000, None)),
    ("gpt-4o-mini-realtime", ModelContextSpec(128_000, 4_096)),
    ("gpt-4o-realtime", ModelContextSpec(128_000, 4_096)),
    ("gpt-4o-mini-audio", ModelContextSpec(128_000, 16_384)),
    ("gpt-4o-audio", ModelContextSpec(128_000, 16_384)),
    ("gpt-4o", ModelContextSpec(128_000, 16_384)),
    ("chatgpt-4o-latest", ModelContextSpec(128_000, 16_384)),
    ("gpt-realtime", ModelContextSpec(128_000, 4_096)),
    ("gpt-live", ModelContextSpec(128_000, 4_096)),
    ("gpt-audio", ModelContextSpec(128_000, 16_384)),
    ("gpt-transcribe", ModelContextSpec(16_000, None)),
    ("gpt-image", ModelContextSpec(32_000, None)),
    ("chatgpt-image", ModelContextSpec(32_000, None)),
    ("dall-e", ModelContextSpec(4_000, None)),
    ("tts-1", ModelContextSpec(4_096, None)),
    ("whisper-1", ModelContextSpec(16_000, None)),
    ("sora", ModelContextSpec(32_000, None)),
    # OpenAI Reasoning & Legacy
    ("o4-mini", ModelContextSpec(200_000, 100_000)),
    ("o3-pro", ModelContextSpec(200_000, 100_000)),
    ("o3-mini", ModelContextSpec(200_000, 100_000)),
    ("o3", ModelContextSpec(200_000, 100_000)),
    ("o1-pro", ModelContextSpec(200_000, 100_000)),
    ("o1-mini", ModelContextSpec(128_000, 65_536)),
    ("o1", ModelContextSpec(200_000, 100_000)),
    ("codex-mini", ModelContextSpec(200_000, 100_000)),
    ("computer-use-preview", ModelContextSpec(128_000, 16_384)),
    ("gpt-4-turbo", ModelContextSpec(128_000, 4_096)),
    ("gpt-4-32k", ModelContextSpec(32_768, 8_192)),
    ("gpt-4", ModelContextSpec(8_192, 8_192)),
    ("gpt-3.5-turbo-instruct", ModelContextSpec(4_096, 4_096)),
    ("gpt-3.5-turbo", ModelContextSpec(16_385, 4_096)),
    ("text-embedding-3", ModelContextSpec(8_191, None)),
    ("text-embedding-ada-002", ModelContextSpec(8_191, None)),
    ("omni-moderation", ModelContextSpec(32_768, None)),
    ("text-moderation", ModelContextSpec(32_768, None)),
    ("babbage-002", ModelContextSpec(16_384, None)),
    ("davinci-002", ModelContextSpec(16_384, None)),
    # Anthropic Claude
    ("claude-opus-4", ModelContextSpec(200_000, 32_000)),
    ("claude-4-opus", ModelContextSpec(200_000, 32_000)),
    ("claude-sonnet-4", ModelContextSpec(200_000, 64_000)),
    ("claude-4-sonnet", ModelContextSpec(200_000, 64_000)),
    ("claude-haiku-4", ModelContextSpec(200_000, 64_000)),
    ("claude-3-7-sonnet", ModelContextSpec(200_000, 64_000)),
    ("claude-3.7-sonnet", ModelContextSpec(200_000, 64_000)),
    ("claude-3-5-sonnet", ModelContextSpec(200_000, 8_192)),
    ("claude-3.5-sonnet", ModelContextSpec(200_000, 8_192)),
    ("claude-3-5-haiku", ModelContextSpec(200_000, 8_192)),
    ("claude-3.5-haiku", ModelContextSpec(200_000, 8_192)),
    ("claude-3", ModelContextSpec(200_000, 4_096)),
    # Google Gemini
    ("gemini-3", ModelContextSpec(1_048_576, 65_536)),
    ("gemini-2.5", ModelContextSpec(1_048_576, 65_536)),
    ("gemini-2.0", ModelContextSpec(1_048_576, 8_192)),
    ("gemini-1.5-pro", ModelContextSpec(2_097_152, 8_192)),
    ("gemini-1.5-flash", ModelContextSpec(1_048_576, 8_192)),
    ("gemini-embedding", ModelContextSpec(2_048, None)),
    ("text-embedding-004", ModelContextSpec(2_048, None)),
    # DeepSeek
    ("deepseek-reasoner", ModelContextSpec(128_000, 64_000)),
    ("deepseek-r1", ModelContextSpec(128_000, 64_000)),
    ("deepseek-chat", ModelContextSpec(128_000, 8_192)),
    ("deepseek-v3", ModelContextSpec(128_000, 8_192)),
    # xAI Grok
    ("grok-3", ModelContextSpec(131_072, 16_384)),
    ("grok-2", ModelContextSpec(131_072, 16_384)),
    # Moonshot Kimi
    ("kimi-k2", ModelContextSpec(131_072, 16_384)),
    ("kimi-latest", ModelContextSpec(131_072, 16_384)),
    ("moonshot-v1-128k", ModelContextSpec(128_000, 8_192)),
    ("moonshot-v1-32k", ModelContextSpec(32_768, 8_192)),
    ("moonshot-v1-8k", ModelContextSpec(8_192, 4_096)),
    # Zhipu / Z.ai GLM
    ("glm-4.6", ModelContextSpec(128_000, 16_384)),
    ("glm-4.5", ModelContextSpec(128_000, 16_384)),
    ("glm-4", ModelContextSpec(128_000, 4_096)),
    # Meta Llama
    ("llama-4", ModelContextSpec(1_000_000, 16_384)),
    ("llama-3.3", ModelContextSpec(128_000, 8_192)),
    ("llama-3.2", ModelContextSpec(128_000, 8_192)),
    ("llama-3.1", ModelContextSpec(128_000, 8_192)),
    ("llama-3", ModelContextSpec(8_192, 4_096)),
)


def _strip_provider_prefix(model_id: str) -> str:
    lower = model_id.strip().lower()
    if "/" in lower:
        prefix, rest = lower.split("/", 1)
        if prefix in (
            "openai",
            "anthropic",
            "gemini",
            "google",
            "deepseek",
            "xai",
            "x-ai",
            "moonshot",
            "zhipu",
            "z.ai",
            "meta-llama",
            "meta",
        ):
            return rest.strip()
    if lower.startswith("ft:"):
        parts = lower.split(":")
        if len(parts) >= 2 and parts[1].strip():
            return parts[1].strip()
    return lower


def canonicalize_snapshot_model_id(model_id: str) -> Tuple[str, Optional[str]]:
    """Split a model ID into `(canonical_base, snapshot_tag)` if it ends with a dated snapshot.

    Examples:
        `gpt-4o-mini-2024-07-18` -> (`gpt-4o-mini`, `2024-07-18`)
        `gpt-5.4-mini-2026-03-17` -> (`gpt-5.4-mini`, `2026-03-17`)
        `claude-sonnet-4-20250514` -> (`claude-sonnet-4`, `20250514`)
        `gpt-4-0613` -> (`gpt-4`, `0613`)
        `gpt-5.4-mini` -> (`gpt-5.4-mini`, None)
    """
    cleaned = model_id.strip()
    match = _SNAPSHOT_SUFFIX_RE.search(cleaned)
    if not match:
        return cleaned, None
    tag = match.group(1)
    base = cleaned[: match.start()].rstrip("-")
    if not base:
        return cleaned, None
    return base, tag


def lookup_documented_context_spec(model_id: str) -> Optional[ModelContextSpec]:
    """Return documented `(context_window, max_output_tokens)` for known model families."""
    norm = _strip_provider_prefix(model_id)
    base, _ = canonicalize_snapshot_model_id(norm)

    for prefix, spec in _CONTEXT_SPECS:
        if norm == prefix or base == prefix:
            return spec

    for prefix, spec in _CONTEXT_SPECS:
        for candidate in (norm, base):
            if candidate.startswith(prefix) and (
                len(candidate) == len(prefix)
                or candidate[len(prefix)] in ("-", ".", ":", "_")
            ):
                return spec

    return None


def normalize_model_capabilities(
    model_id: str,
    *,
    explicit_context_window: Optional[int] = None,
    explicit_max_output_tokens: Optional[int] = None,
    item_type: Optional[str] = None,
) -> NormalizedModelCapabilities:
    """Apply authoritative pattern rules for modalities, capabilities, and context windows."""
    lower = _strip_provider_prefix(model_id)
    ctx_spec = lookup_documented_context_spec(model_id)
    ctx_window = explicit_context_window or (ctx_spec.context_window if ctx_spec else None)
    max_out = explicit_max_output_tokens or (ctx_spec.max_output_tokens if ctx_spec else None)

    # 1. Embeddings
    if "embed" in lower or item_type == "embedding":
        return NormalizedModelCapabilities(
            modalities=["embedding"],
            supports_streaming=False,
            supports_tools=False,
            supports_structured_outputs=False,
            supports_vision=False,
            supports_audio=False,
            supports_video=False,
            supports_reasoning=False,
            supports_embeddings=True,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 2. Text-to-Speech (*-tts* / tts-*)
    if lower.startswith("tts-") or "-tts" in lower:
        return NormalizedModelCapabilities(
            modalities=["audio", "tts"],
            supports_streaming=False,
            supports_tools=False,
            supports_structured_outputs=False,
            supports_vision=False,
            supports_audio=True,
            supports_video=False,
            supports_reasoning=False,
            supports_embeddings=False,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 3. Speech-to-Text (*transcribe* / *whisper*)
    if "transcribe" in lower or "whisper" in lower:
        return NormalizedModelCapabilities(
            modalities=["audio", "stt"],
            supports_streaming=False,
            supports_tools=False,
            supports_structured_outputs=False,
            supports_vision=False,
            supports_audio=True,
            supports_video=False,
            supports_reasoning=False,
            supports_embeddings=False,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 4. Realtime / Live / Audio-only models
    if (
        "realtime" in lower
        or lower.startswith(("gpt-live", "gpt-audio"))
        or "-audio-" in lower
        or lower.endswith("-audio")
    ):
        return NormalizedModelCapabilities(
            modalities=["audio", "realtime"],
            supports_streaming=True,
            supports_tools=True,
            supports_structured_outputs=False,
            supports_vision=False,
            supports_audio=True,
            supports_video=False,
            supports_reasoning=False,
            supports_embeddings=False,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 5. Image Generation (gpt-image-*, chatgpt-image-*, dall-e-*)
    if lower.startswith(("gpt-image", "chatgpt-image", "dall-e")):
        return NormalizedModelCapabilities(
            modalities=["image"],
            supports_streaming=False,
            supports_tools=False,
            supports_structured_outputs=False,
            supports_vision=False,
            supports_audio=False,
            supports_video=False,
            supports_reasoning=False,
            supports_embeddings=False,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 6. Video Generation (sora*)
    if lower.startswith("sora"):
        return NormalizedModelCapabilities(
            modalities=["video"],
            supports_streaming=False,
            supports_tools=False,
            supports_structured_outputs=False,
            supports_vision=False,
            supports_audio=False,
            supports_video=True,
            supports_reasoning=False,
            supports_embeddings=False,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 7. Moderation
    if "moderation" in lower:
        return NormalizedModelCapabilities(
            modalities=["moderation"],
            supports_streaming=False,
            supports_tools=False,
            supports_structured_outputs=False,
            supports_vision=False,
            supports_audio=False,
            supports_video=False,
            supports_reasoning=False,
            supports_embeddings=False,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 8. Legacy non-chat completions
    if lower.startswith(
        (
            "babbage-",
            "davinci-",
            "text-davinci-",
            "text-curie-",
            "text-babbage-",
            "text-ada-",
            "gpt-3.5-turbo-instruct",
        )
    ):
        return NormalizedModelCapabilities(
            modalities=["completions_legacy"],
            supports_streaming=False,
            supports_tools=False,
            supports_structured_outputs=False,
            supports_vision=False,
            supports_audio=False,
            supports_video=False,
            supports_reasoning=False,
            supports_embeddings=False,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 9. Responses-only models (codex / computer-use)
    if "codex" in lower or "computer-use" in lower:
        has_vision = "computer-use" in lower
        return NormalizedModelCapabilities(
            modalities=["text", "vision"] if has_vision else ["text"],
            supports_streaming=True,
            supports_tools=True,
            supports_structured_outputs=True,
            supports_vision=has_vision,
            supports_audio=False,
            supports_video=False,
            supports_reasoning=True,
            supports_embeddings=False,
            context_window=ctx_window,
            max_output_tokens=max_out,
        )

    # 10. Standard Chat & Multimodal Frontier LLMs
    is_search_model = "search" in lower
    supports_vision = (
        not is_search_model
        and (
            lower.startswith(("gpt-4o", "gpt-4.1", "gpt-5", "gpt-6", "chatgpt-4o", "chat-latest"))
            or lower.startswith(("o4-mini", "claude-3", "claude-4", "claude-sonnet", "claude-opus", "claude-haiku"))
            or lower.startswith(("gemini-1.5", "gemini-2", "gemini-3"))
            or (lower.startswith(("o1", "o3")) and "mini" not in lower)
            or any(tok in lower for tok in ("vision", "-vl", "pixtral", "llava"))
        )
    )

    supports_reasoning = (
        lower.startswith(("o1", "o3", "o4"))
        or (
            lower.startswith(("gpt-5", "gpt-6"))
            and not any(tok in lower for tok in ("nano", "mini"))
        )
        or "reasoner" in lower
        or "thinking" in lower
        or "-r1" in lower
        or lower.startswith(("claude-3-7", "claude-3.7", "claude-sonnet-4", "claude-opus-4", "claude-4"))
        or lower.startswith(("gemini-2.5", "gemini-3"))
    )

    supports_tools = (
        not is_search_model
        and any(
            tok in lower
            for tok in (
                "gpt-4",
                "gpt-5",
                "gpt-6",
                "chat-latest",
                "o3",
                "o4",
                "claude",
                "gemini",
                "deepseek",
                "kimi",
                "glm-4",
                "llama-3",
                "llama-4",
            )
        )
    )

    modalities = ["text", "vision"] if supports_vision else ["text"]

    return NormalizedModelCapabilities(
        modalities=modalities,
        supports_streaming=True,
        supports_tools=supports_tools,
        supports_structured_outputs=supports_tools,
        supports_vision=supports_vision,
        supports_audio=False,
        supports_video=False,
        supports_reasoning=supports_reasoning,
        supports_embeddings=False,
        context_window=ctx_window,
        max_output_tokens=max_out,
    )


def enrich_model_registry_entry(entry: ModelRegistryEntry) -> ModelRegistryEntry:
    """Enrich an existing ModelRegistryEntry on read with accurate pricing, context window, and modalities.

    Strictly preserves `ADMIN_VERIFIED` capability and pricing overrides so manual tenant
    configurations (such as test fixtures or custom model caps) are never overwritten.
    """
    updates: Dict[str, object] = {}

    # 1. Enrich missing pricing for first-party documented providers
    if (
        entry.input_price_per_million_usd is None
        and entry.output_price_per_million_usd is None
        and entry.pricing_provenance != MetadataProvenance.ADMIN_VERIFIED
    ):
        rate = lookup_documented_pricing(entry.serving_provider, entry.model_id)
        if rate is not None:
            updates["input_price_per_million_usd"] = rate.input_per_million_usd
            updates["output_price_per_million_usd"] = rate.output_per_million_usd
            updates["pricing_provenance"] = MetadataProvenance.PROVIDER_DOCUMENTED

    # 2. Enrich discovered/unverified capabilities & missing context windows
    if entry.capability_provenance != MetadataProvenance.ADMIN_VERIFIED:
        norm = normalize_model_capabilities(
            entry.model_id,
            explicit_context_window=entry.context_window,
            explicit_max_output_tokens=entry.max_output_tokens,
        )
        if entry.context_window is None and norm.context_window is not None:
            updates["context_window"] = norm.context_window
        if entry.max_output_tokens is None and norm.max_output_tokens is not None:
            updates["max_output_tokens"] = norm.max_output_tokens

        # Fix stale/inverted modality and capability tags on discovered first-party models
        if entry.serving_provider in (
            ServingProvider.OPENAI,
            ServingProvider.ANTHROPIC,
            ServingProvider.GEMINI,
            ServingProvider.DEEPSEEK,
            ServingProvider.XAI,
            ServingProvider.MOONSHOT,
            ServingProvider.ZHIPU,
        ):
            if entry.modalities != norm.modalities:
                updates["modalities"] = norm.modalities
            if entry.supports_vision != norm.supports_vision:
                updates["supports_vision"] = norm.supports_vision
            if entry.supports_audio != norm.supports_audio:
                updates["supports_audio"] = norm.supports_audio
            if entry.supports_video != norm.supports_video:
                updates["supports_video"] = norm.supports_video
            if entry.supports_tools != norm.supports_tools:
                updates["supports_tools"] = norm.supports_tools
            if entry.supports_structured_outputs != norm.supports_structured_outputs:
                updates["supports_structured_outputs"] = norm.supports_structured_outputs
            if entry.supports_reasoning != norm.supports_reasoning:
                updates["supports_reasoning"] = norm.supports_reasoning
            if entry.supports_embeddings != norm.supports_embeddings:
                updates["supports_embeddings"] = norm.supports_embeddings
            if entry.supports_streaming != norm.supports_streaming:
                updates["supports_streaming"] = norm.supports_streaming

    if not updates:
        return entry
    return entry.model_copy(update=updates)

