import { getDocumentedModelRates } from "@/lib/live-telemetry";
import { ModelRegistryEntry } from "@/lib/types";

export interface ParsedModelSnapshot {
  canonicalBase: string;
  snapshotTag: string | null;
  isSnapshot: boolean;
}

export interface CanonicalModelGroup {
  groupKey: string;
  canonicalBase: string;
  servingProvider: string;
  primary: ModelRegistryEntry;
  snapshots: ModelRegistryEntry[];
  totalVariants: number;
}

const SNAPSHOT_SUFFIX_RE =
  /-(20\d{2}-\d{2}-\d{2}|20\d{6}|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))$/;

const DOCUMENTED_CONTEXT_SPECS: Array<[string, { contextWindow: number; maxOutputTokens: number | null }]> = [
  ["gpt-6-pro", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-6-mini", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-6-nano", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["gpt-6.1-terra", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-6", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-5.6-terra", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-5.6", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-5.5", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-5.4-pro", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-5.4-mini", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["gpt-5.4-nano", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["gpt-5.4-codex", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["gpt-5.4", { contextWindow: 1_000_000, maxOutputTokens: 128_000 }],
  ["gpt-5.3", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["gpt-5.2", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["gpt-5.1", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["gpt-5", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["chat-latest", { contextWindow: 400_000, maxOutputTokens: 128_000 }],
  ["gpt-4.1", { contextWindow: 1_047_576, maxOutputTokens: 32_768 }],
  ["gpt-4o-mini-tts", { contextWindow: 16_000, maxOutputTokens: null }],
  ["gpt-4o-mini-transcribe", { contextWindow: 16_000, maxOutputTokens: null }],
  ["gpt-4o-transcribe", { contextWindow: 16_000, maxOutputTokens: null }],
  ["gpt-4o-mini-realtime", { contextWindow: 128_000, maxOutputTokens: 4_096 }],
  ["gpt-4o-realtime", { contextWindow: 128_000, maxOutputTokens: 4_096 }],
  ["gpt-4o-mini-audio", { contextWindow: 128_000, maxOutputTokens: 16_384 }],
  ["gpt-4o-audio", { contextWindow: 128_000, maxOutputTokens: 16_384 }],
  ["gpt-4o", { contextWindow: 128_000, maxOutputTokens: 16_384 }],
  ["chatgpt-4o-latest", { contextWindow: 128_000, maxOutputTokens: 16_384 }],
  ["gpt-realtime", { contextWindow: 128_000, maxOutputTokens: 4_096 }],
  ["gpt-live", { contextWindow: 128_000, maxOutputTokens: 4_096 }],
  ["gpt-audio", { contextWindow: 128_000, maxOutputTokens: 16_384 }],
  ["gpt-transcribe", { contextWindow: 16_000, maxOutputTokens: null }],
  ["gpt-image", { contextWindow: 32_000, maxOutputTokens: null }],
  ["chatgpt-image", { contextWindow: 32_000, maxOutputTokens: null }],
  ["dall-e", { contextWindow: 4_000, maxOutputTokens: null }],
  ["tts-1", { contextWindow: 4_096, maxOutputTokens: null }],
  ["whisper-1", { contextWindow: 16_000, maxOutputTokens: null }],
  ["sora", { contextWindow: 32_000, maxOutputTokens: null }],
  ["o4-mini", { contextWindow: 200_000, maxOutputTokens: 100_000 }],
  ["o3-pro", { contextWindow: 200_000, maxOutputTokens: 100_000 }],
  ["o3-mini", { contextWindow: 200_000, maxOutputTokens: 100_000 }],
  ["o3", { contextWindow: 200_000, maxOutputTokens: 100_000 }],
  ["o1-pro", { contextWindow: 200_000, maxOutputTokens: 100_000 }],
  ["o1-mini", { contextWindow: 128_000, maxOutputTokens: 65_536 }],
  ["o1", { contextWindow: 200_000, maxOutputTokens: 100_000 }],
  ["codex-mini", { contextWindow: 200_000, maxOutputTokens: 100_000 }],
  ["computer-use-preview", { contextWindow: 128_000, maxOutputTokens: 16_384 }],
  ["gpt-4-turbo", { contextWindow: 128_000, maxOutputTokens: 4_096 }],
  ["gpt-4-32k", { contextWindow: 32_768, maxOutputTokens: 8_192 }],
  ["gpt-4", { contextWindow: 8_192, maxOutputTokens: 8_192 }],
  ["gpt-3.5-turbo-instruct", { contextWindow: 4_096, maxOutputTokens: 4_096 }],
  ["gpt-3.5-turbo", { contextWindow: 16_385, maxOutputTokens: 4_096 }],
  ["text-embedding-3", { contextWindow: 8_191, maxOutputTokens: null }],
  ["text-embedding-ada-002", { contextWindow: 8_191, maxOutputTokens: null }],
  ["omni-moderation", { contextWindow: 32_768, maxOutputTokens: null }],
  ["text-moderation", { contextWindow: 32_768, maxOutputTokens: null }],
  ["babbage-002", { contextWindow: 16_384, maxOutputTokens: null }],
  ["davinci-002", { contextWindow: 16_384, maxOutputTokens: null }],
  ["claude-opus-4", { contextWindow: 200_000, maxOutputTokens: 32_000 }],
  ["claude-4-opus", { contextWindow: 200_000, maxOutputTokens: 32_000 }],
  ["claude-sonnet-4", { contextWindow: 200_000, maxOutputTokens: 64_000 }],
  ["claude-4-sonnet", { contextWindow: 200_000, maxOutputTokens: 64_000 }],
  ["claude-haiku-4", { contextWindow: 200_000, maxOutputTokens: 64_000 }],
  ["claude-3-7-sonnet", { contextWindow: 200_000, maxOutputTokens: 64_000 }],
  ["claude-3.7-sonnet", { contextWindow: 200_000, maxOutputTokens: 64_000 }],
  ["claude-3-5-sonnet", { contextWindow: 200_000, maxOutputTokens: 8_192 }],
  ["claude-3.5-sonnet", { contextWindow: 200_000, maxOutputTokens: 8_192 }],
  ["claude-3-5-haiku", { contextWindow: 200_000, maxOutputTokens: 8_192 }],
  ["claude-3.5-haiku", { contextWindow: 200_000, maxOutputTokens: 8_192 }],
  ["claude-3", { contextWindow: 200_000, maxOutputTokens: 4_096 }],
  ["gemini-3", { contextWindow: 1_048_576, maxOutputTokens: 65_536 }],
  ["gemini-2.5", { contextWindow: 1_048_576, maxOutputTokens: 65_536 }],
  ["gemini-2.0", { contextWindow: 1_048_576, maxOutputTokens: 8_192 }],
  ["gemini-1.5-pro", { contextWindow: 2_097_152, maxOutputTokens: 8_192 }],
  ["gemini-1.5-flash", { contextWindow: 1_048_576, maxOutputTokens: 8_192 }],
  ["gemini-embedding", { contextWindow: 2_048, maxOutputTokens: null }],
  ["text-embedding-004", { contextWindow: 2_048, maxOutputTokens: null }],
  ["deepseek-reasoner", { contextWindow: 128_000, maxOutputTokens: 64_000 }],
  ["deepseek-r1", { contextWindow: 128_000, maxOutputTokens: 64_000 }],
  ["deepseek-chat", { contextWindow: 128_000, maxOutputTokens: 8_192 }],
  ["deepseek-v3", { contextWindow: 128_000, maxOutputTokens: 8_192 }],
  ["grok-3", { contextWindow: 131_072, maxOutputTokens: 16_384 }],
  ["grok-2", { contextWindow: 131_072, maxOutputTokens: 16_384 }],
  ["kimi-k2", { contextWindow: 131_072, maxOutputTokens: 16_384 }],
  ["kimi-latest", { contextWindow: 131_072, maxOutputTokens: 16_384 }],
  ["moonshot-v1-128k", { contextWindow: 128_000, maxOutputTokens: 8_192 }],
  ["moonshot-v1-32k", { contextWindow: 32_768, maxOutputTokens: 8_192 }],
  ["moonshot-v1-8k", { contextWindow: 8_192, maxOutputTokens: 4_096 }],
  ["glm-4.6", { contextWindow: 128_000, maxOutputTokens: 16_384 }],
  ["glm-4.5", { contextWindow: 128_000, maxOutputTokens: 16_384 }],
  ["glm-4", { contextWindow: 128_000, maxOutputTokens: 4_096 }],
  ["llama-4", { contextWindow: 1_000_000, maxOutputTokens: 16_384 }],
  ["llama-3.3", { contextWindow: 128_000, maxOutputTokens: 8_192 }],
  ["llama-3.2", { contextWindow: 128_000, maxOutputTokens: 8_192 }],
  ["llama-3.1", { contextWindow: 128_000, maxOutputTokens: 8_192 }],
  ["llama-3", { contextWindow: 8_192, maxOutputTokens: 4_096 }],
];

const FIRST_PARTY_PROVIDERS = new Set([
  "openai",
  "anthropic",
  "gemini",
  "deepseek",
  "xai",
  "moonshot",
  "zhipu",
]);

function stripProviderPrefix(modelId: string): string {
  const lower = modelId.trim().toLowerCase();
  if (lower.includes("/")) {
    const [prefix, rest] = lower.split("/", 2);
    if (
      FIRST_PARTY_PROVIDERS.has(prefix) ||
      ["google", "x-ai", "z.ai", "meta-llama", "meta"].includes(prefix)
    ) {
      return rest.trim();
    }
  }
  if (lower.startsWith("ft:")) {
    const parts = lower.split(":");
    if (parts.length >= 2 && parts[1].trim()) return parts[1].trim();
  }
  return lower;
}

export function parseModelSnapshot(modelId: string): ParsedModelSnapshot {
  const cleaned = modelId.trim();
  const match = SNAPSHOT_SUFFIX_RE.exec(cleaned);
  if (!match) {
    return { canonicalBase: cleaned, snapshotTag: null, isSnapshot: false };
  }
  const tag = match[1];
  const base = cleaned.slice(0, match.index).replace(/-+$/, "");
  if (!base) {
    return { canonicalBase: cleaned, snapshotTag: null, isSnapshot: false };
  }
  return { canonicalBase: base, snapshotTag: tag, isSnapshot: true };
}

export function lookupClientContextSpec(
  modelId: string
): { contextWindow: number; maxOutputTokens: number | null } | null {
  const norm = stripProviderPrefix(modelId);
  const { canonicalBase } = parseModelSnapshot(norm);

  for (const [prefix, spec] of DOCUMENTED_CONTEXT_SPECS) {
    if (norm === prefix || canonicalBase === prefix) return spec;
  }
  for (const [prefix, spec] of DOCUMENTED_CONTEXT_SPECS) {
    for (const candidate of [norm, canonicalBase]) {
      if (
        candidate.startsWith(prefix) &&
        (candidate.length === prefix.length ||
          ["-", ".", ":", "_"].includes(candidate[prefix.length]))
      ) {
        return spec;
      }
    }
  }
  return null;
}

export function formatContextWindow(contextWindow?: number | null): string {
  if (!contextWindow || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return "Unknown";
  }
  if (contextWindow >= 1_000_000) {
    const m = contextWindow / 1_000_000;
    return m >= 1.9 ? `${Math.round(m)}M` : `${Number(m.toFixed(1)).toString().replace(/\.0$/, "")}M`;
  }
  if (contextWindow >= 1_000) {
    return `${Math.round(contextWindow / 1_000)}K`;
  }
  return contextWindow.toLocaleString();
}

/**
 * Mirrors backend `enrich_model_registry_entry` so UI views always display clean
 * modalities, vision/audio/tts/stt/image tags, context windows, and documented pricing
 * while preserving explicit `admin_verified` overrides.
 */
export function normalizeClientModelEntry(model: ModelRegistryEntry): ModelRegistryEntry {
  const docRate =
    model.inputPricePerMillionUsd == null && model.pricingProvenance !== "admin_verified"
      ? getDocumentedModelRates(model.servingProvider, model.modelId)
      : null;

  const ctxSpec =
    model.contextWindow == null || model.maxOutputTokens == null
      ? lookupClientContextSpec(model.modelId)
      : null;

  const baseEnriched: ModelRegistryEntry = {
    ...model,
    contextWindow: model.contextWindow ?? ctxSpec?.contextWindow ?? null,
    maxOutputTokens: model.maxOutputTokens ?? ctxSpec?.maxOutputTokens ?? null,
    inputPricePerMillionUsd:
      model.inputPricePerMillionUsd ?? docRate?.inputPerMillionUsd ?? null,
    outputPricePerMillionUsd:
      model.outputPricePerMillionUsd ?? docRate?.outputPerMillionUsd ?? null,
    pricingProvenance:
      model.pricingProvenance !== "unknown"
        ? model.pricingProvenance
        : docRate
          ? "provider_documented"
          : "unknown",
  };

  if (
    model.capabilityProvenance === "admin_verified" ||
    !FIRST_PARTY_PROVIDERS.has(model.servingProvider.toLowerCase())
  ) {
    return baseEnriched;
  }

  const lower = stripProviderPrefix(model.modelId);

  if (lower.includes("embed")) {
    return {
      ...baseEnriched,
      modalities: ["embedding"],
      supportsVision: false,
      supportsAudio: false,
      supportsVideo: false,
      supportsTools: false,
      supportsReasoning: false,
      supportsEmbeddings: true,
      supportsStreaming: false,
    };
  }
  if (lower.startsWith("tts-") || lower.includes("-tts")) {
    return {
      ...baseEnriched,
      modalities: ["audio", "tts"],
      supportsVision: false,
      supportsAudio: true,
      supportsVideo: false,
      supportsTools: false,
      supportsReasoning: false,
      supportsEmbeddings: false,
      supportsStreaming: false,
    };
  }
  if (lower.includes("transcribe") || lower.includes("whisper")) {
    return {
      ...baseEnriched,
      modalities: ["audio", "stt"],
      supportsVision: false,
      supportsAudio: true,
      supportsVideo: false,
      supportsTools: false,
      supportsReasoning: false,
      supportsEmbeddings: false,
      supportsStreaming: false,
    };
  }
  if (
    lower.includes("realtime") ||
    lower.startsWith("gpt-live") ||
    lower.startsWith("gpt-audio") ||
    lower.includes("-audio-") ||
    lower.endsWith("-audio")
  ) {
    return {
      ...baseEnriched,
      modalities: ["audio", "realtime"],
      supportsVision: false,
      supportsAudio: true,
      supportsVideo: false,
      supportsTools: true,
      supportsReasoning: false,
      supportsEmbeddings: false,
      supportsStreaming: true,
    };
  }
  if (
    lower.startsWith("gpt-image") ||
    lower.startsWith("chatgpt-image") ||
    lower.startsWith("dall-e")
  ) {
    return {
      ...baseEnriched,
      modalities: ["image"],
      supportsVision: false,
      supportsAudio: false,
      supportsVideo: false,
      supportsTools: false,
      supportsReasoning: false,
      supportsEmbeddings: false,
      supportsStreaming: false,
    };
  }
  if (lower.startsWith("sora")) {
    return {
      ...baseEnriched,
      modalities: ["video"],
      supportsVision: false,
      supportsAudio: false,
      supportsVideo: true,
      supportsTools: false,
      supportsReasoning: false,
      supportsEmbeddings: false,
      supportsStreaming: false,
    };
  }
  if (lower.includes("moderation")) {
    return {
      ...baseEnriched,
      modalities: ["moderation"],
      supportsVision: false,
      supportsAudio: false,
      supportsTools: false,
      supportsReasoning: false,
      supportsStreaming: false,
    };
  }
  if (
    ["babbage-", "davinci-", "text-davinci-", "gpt-3.5-turbo-instruct"].some((p) =>
      lower.startsWith(p)
    )
  ) {
    return {
      ...baseEnriched,
      modalities: ["completions_legacy"],
      supportsVision: false,
      supportsAudio: false,
      supportsTools: false,
      supportsReasoning: false,
      supportsStreaming: false,
    };
  }
  if (lower.includes("codex") || lower.includes("computer-use")) {
    const hasVision = lower.includes("computer-use");
    return {
      ...baseEnriched,
      modalities: hasVision ? ["text", "vision"] : ["text"],
      supportsVision: hasVision,
      supportsAudio: false,
      supportsTools: true,
      supportsReasoning: true,
      supportsStreaming: true,
    };
  }

  const isSearch = lower.includes("search");
  const supportsVision =
    !isSearch &&
    (["gpt-4o", "gpt-4.1", "gpt-5", "gpt-6", "chatgpt-4o", "chat-latest", "o4-mini", "claude-3", "claude-4", "claude-sonnet", "claude-opus", "claude-haiku", "gemini-1.5", "gemini-2", "gemini-3"].some((p) =>
      lower.startsWith(p)
    ) ||
      ((lower.startsWith("o1") || lower.startsWith("o3")) && !lower.includes("mini")) ||
      ["vision", "-vl", "pixtral", "llava"].some((t) => lower.includes(t)));

  const supportsReasoning =
    ["o1", "o3", "o4", "claude-3-7", "claude-3.7", "claude-sonnet-4", "claude-opus-4", "claude-4", "gemini-2.5", "gemini-3"].some((p) =>
      lower.startsWith(p)
    ) ||
    ((lower.startsWith("gpt-5") || lower.startsWith("gpt-6")) &&
      !lower.includes("nano") &&
      !lower.includes("mini")) ||
    lower.includes("reasoner") ||
    lower.includes("thinking") ||
    lower.includes("-r1");

  const supportsTools =
    !isSearch &&
    ["gpt-4", "gpt-5", "gpt-6", "chat-latest", "o3", "o4", "claude", "gemini", "deepseek", "kimi", "glm-4", "llama-3", "llama-4"].some((t) =>
      lower.includes(t)
    );

  return {
    ...baseEnriched,
    modalities: supportsVision ? ["text", "vision"] : ["text"],
    supportsVision,
    supportsAudio: false,
    supportsVideo: false,
    supportsTools,
    supportsStructuredOutputs: supportsTools,
    supportsReasoning,
    supportsEmbeddings: false,
    supportsStreaming: true,
  };
}

/**
 * Groups dated model snapshots (e.g. `gpt-4o-mini-2024-07-18`, `gpt-5.4-mini-2026-03-17`)
 * underneath their canonical alias card (`gpt-4o-mini`, `gpt-5.4-mini`) per serving provider.
 */
export function groupModelsByCanonicalAlias(
  models: ModelRegistryEntry[]
): CanonicalModelGroup[] {
  const buckets = new Map<
    string,
    {
      canonicalBase: string;
      servingProvider: string;
      aliases: ModelRegistryEntry[];
      snapshots: Array<{ entry: ModelRegistryEntry; tag: string }>;
    }
  >();

  for (const m of models) {
    const { canonicalBase, snapshotTag } = parseModelSnapshot(m.modelId);
    const key = `${m.servingProvider.toLowerCase()}::${canonicalBase.toLowerCase()}`;
    const bucket = buckets.get(key) ?? {
      canonicalBase,
      servingProvider: m.servingProvider,
      aliases: [],
      snapshots: [],
    };
    if (snapshotTag) {
      bucket.snapshots.push({ entry: m, tag: snapshotTag });
    } else {
      bucket.aliases.push(m);
    }
    buckets.set(key, bucket);
  }

  const groups: CanonicalModelGroup[] = [];
  for (const [groupKey, b] of buckets.entries()) {
    b.snapshots.sort((a, c) => c.tag.localeCompare(a.tag));
    let primary: ModelRegistryEntry;
    let snapshots: ModelRegistryEntry[];

    if (b.aliases.length > 0) {
      primary = b.aliases[0];
      snapshots = [...b.aliases.slice(1), ...b.snapshots.map((s) => s.entry)];
    } else {
      primary = b.snapshots[0].entry;
      snapshots = b.snapshots.slice(1).map((s) => s.entry);
    }

    groups.push({
      groupKey,
      canonicalBase: b.canonicalBase,
      servingProvider: b.servingProvider,
      primary,
      snapshots,
      totalVariants: 1 + snapshots.length,
    });
  }

  groups.sort((a, b) => {
    if (a.servingProvider !== b.servingProvider) {
      return a.servingProvider.localeCompare(b.servingProvider);
    }
    return a.canonicalBase.localeCompare(b.canonicalBase);
  });

  return groups;
}

