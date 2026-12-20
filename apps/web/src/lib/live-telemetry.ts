import {
  AgentRecord,
  ApiKeyRecord,
  ApplicationRecord,
  McpServerRecord,
  ModelRegistryEntry,
  PipelineExecutionRecord,
  PipelineRecord,
  ProviderConnectionRecord,
  ProviderModelTelemetrySummary,
  RequestTraceRecord,
  UsageMeteringRecord,
} from "@/lib/types";

export type WorkloadChannelId =
  | "llm"
  | "copilot"
  | "agent"
  | "agentic"
  | "voice"
  | "tts"
  | "stt"
  | "multimodal_mcp";

export type TimeIntervalId =
  | "realtime"
  | "5m"
  | "15m"
  | "1h"
  | "24h"
  | "7d"
  | "30d"
  | "3m"
  | "6m"
  | "1y"
  | "year"
  | "custom";

export interface YearlyMetricsRow {
  year: number;
  requests: number;
  succeeded: number;
  failed: number;
  successRatePct: number | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
  avgLatencyMs: number | null;
  activeModelsCount: number;
  activeProvidersCount: number;
  topModels: string[];
  firstActivityAt: string | null;
  lastActivityAt: string | null;
}

export interface ChartDatum {
  id: string;
  label: string;
  sublabel?: string;
  value: number;
  secondaryValue?: number;
  requests?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number | null;
  avgLatencyMs?: number | null;
  color: string;
  gradientTo?: string;
  depthColor?: string;
  badge?: string;
}

export interface CopilotCapabilitiesSnapshot {
  models?: {
    realtime_voice_primary?: string;
    realtime_voice_full?: string;
    gpt_live_voice?: string;
    realtime_transcription?: string;
    recorded_stt?: string;
    tts?: string;
    nlp_router?: string;
    supervisor_chat?: string;
    vision_multimodal?: string;
    technical_analyst?: string;
    embeddings?: string;
  };
  voices?: string[];
  agents?: Array<{ id: string; name: string; description?: string }>;
}

export interface LiveWorkspaceSnapshot {
  providers: ProviderConnectionRecord[];
  models: ModelRegistryEntry[];
  usage: UsageMeteringRecord[];
  telemetry: ProviderModelTelemetrySummary[];
  applications: ApplicationRecord[];
  agents: AgentRecord[];
  pipelines: PipelineRecord[];
  pipelineExecutions: PipelineExecutionRecord[];
  mcpServers: McpServerRecord[];
  copilotCaps?: CopilotCapabilitiesSnapshot | null;
}

export interface WorkloadChannelSummary {
  id: WorkloadChannelId;
  title: string;
  shortLabel: string;
  subtitle: string;
  color: string;
  gradientClass: string;
  badgeClass: string;
  activeAssetsCount: number;
  activeAssetsUnit: string;
  routedRequestsCount: number;
  totalTokens: number;
  avgLatencyMs: number | null;
  liveItems: Array<{
    id: string;
    name: string;
    provider?: string;
    status: string;
    detail: string;
  }>;
  routedUsage: UsageMeteringRecord[];
  targetSection: string;
}

export interface ProviderAnalyticsRow {
  provider: string;
  displayName: string;
  requests: number;
  trafficSharePct: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
  avgCostPerRequestUsd: number | null;
  avgLatencyMs: number | null;
  succeeded: number;
  failed: number;
  successRatePct: number;
  failureRatePct: number;
  firstActivityAt: string | null;
  lastActivityAt: string | null;
  color: string;
  depthColor: string;
}

export interface ModelAnalyticsRow {
  key: string;
  provider: string;
  modelId: string;
  requests: number;
  trafficSharePct: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
  avgCostPerRequestUsd: number | null;
  avgLatencyMs: number | null;
  succeeded: number;
  failed: number;
  successRatePct: number;
  firstActivityAt: string | null;
  lastActivityAt: string | null;
  color: string;
  depthColor: string;
}

export interface PlatformAnalyticsRow {
  applicationId: string;
  name: string;
  requests: number;
  succeeded: number;
  failed: number;
  successRatePct: number | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
  avgLatencyMs: number | null;
  activeModels: string[];
  lastActivityAt: string | null;
}

export const CONSOLE_UNSCOPED_APP_ID = "__console__";
export const UNSCOPED_API_KEY_SCOPE_ID = "__api_key_unscoped__";

export function normalizeAppIdentifier(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s*(virtual\s+key|api\s+key|gateway\s+key|key)\s*$/i, "")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Returns virtual API keys associated with an application:
 * 1. Keys explicitly scoped via `key.applicationIds.includes(app.applicationId)`
 * 2. Fallback: keys whose `applicationIds` don't match any currently registered app
 *    AND whose normalized label matches `app.name` or `app.slug` (handles apps recreated
 *    under a new project or keys created before app registration).
 */
export function getKeysForApplication(
  app: ApplicationRecord,
  apiKeys: ApiKeyRecord[],
  allApplications: ApplicationRecord[] = []
): ApiKeyRecord[] {
  const validAppIds = new Set(allApplications.map((a) => a.applicationId));
  validAppIds.add(app.applicationId);
  const appNormName = normalizeAppIdentifier(app.name);
  const appNormSlug = normalizeAppIdentifier(app.slug || app.name);

  return apiKeys.filter((k) => {
    const bound = k.applicationIds ?? [];
    if (bound.includes(app.applicationId)) return true;
    const hasValidExplicitBinding = bound.some((id) => validAppIds.has(id));
    if (hasValidExplicitBinding) return false;
    const keyNorm = normalizeAppIdentifier(k.label);
    return (
      keyNorm.length >= 3 &&
      (keyNorm === appNormName || keyNorm === appNormSlug)
    );
  });
}

/**
 * Produces a single deduplicated list of usage records enriched with trace metadata
 * (`apiKeyId`, `authMode`, `applicationId`, `projectId`) so KPIs, app cards,
 * dropdown counters, and charts always add up from the exact same dataset.
 */
export function enrichUsageWithTraces(
  usageRecords: UsageMeteringRecord[],
  requestTraces: RequestTraceRecord[] = []
): UsageMeteringRecord[] {
  const traceByReqId = new Map<string, RequestTraceRecord>();
  for (const tr of requestTraces) {
    if (tr.requestId) traceByReqId.set(tr.requestId, tr);
  }

  const out: UsageMeteringRecord[] = [];
  const seen = new Set<string>();

  for (const u of usageRecords) {
    const key = u.requestId || u.usageId;
    if (seen.has(key)) continue;
    seen.add(key);
    const tr = u.requestId ? traceByReqId.get(u.requestId) : undefined;
    out.push({
      ...u,
      applicationId: u.applicationId ?? tr?.applicationId ?? null,
      projectId: u.projectId ?? tr?.projectId ?? null,
      apiKeyId: u.apiKeyId ?? tr?.apiKeyId ?? null,
      actorUid: u.actorUid ?? tr?.actorUid ?? null,
      authMode: u.authMode ?? tr?.authMode ?? null,
      estimatedCostUsd: u.estimatedCostUsd ?? tr?.estimatedCostUsd ?? null,
    });
  }

  for (const tr of requestTraces) {
    const key = tr.requestId;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      usageId: tr.requestId,
      requestId: tr.requestId,
      tenantId: tr.tenantId,
      actorUid: tr.actorUid ?? null,
      apiKeyId: tr.apiKeyId ?? null,
      authMode: tr.authMode ?? null,
      applicationId: tr.applicationId ?? null,
      projectId: tr.projectId ?? null,
      agentId: tr.agentId ?? null,
      connectionId: tr.connectionId,
      servingProvider: tr.servingProvider,
      modelId: tr.resolvedModelId,
      modelFamily: tr.modelFamily,
      inputTokens: tr.inputTokens,
      outputTokens: tr.outputTokens,
      totalTokens: tr.totalTokens,
      estimatedCostUsd: tr.estimatedCostUsd ?? null,
      latencyMs: tr.latencyMs,
      status: tr.status,
      createdAt: tr.createdAt,
    });
  }

  return out;
}

/**
 * Authoritatively assigns every telemetry record to exactly one mutually exclusive bucket:
 * - A registered `app.applicationId` (explicit binding, key binding, or key-label match)
 * - `UNSCOPED_API_KEY_SCOPE_ID` (external API key or archived app not matching a live app)
 * - `CONSOLE_UNSCOPED_APP_ID` (direct Console / Playground / Firebase Auth request)
 *
 * Guarantee: sum(all apps) + unbound API keys + console === 100% of deduplicated requests.
 */
export function resolveRecordAppScopeId(
  record: {
    applicationId?: string | null;
    apiKeyId?: string | null;
    authMode?: string | null;
  },
  applications: ApplicationRecord[] = [],
  apiKeys: ApiKeyRecord[] = []
): string {
  const validAppIds = new Set(applications.map((a) => a.applicationId));

  // 1. Direct match on a currently registered application
  if (record.applicationId && validAppIds.has(record.applicationId)) {
    return record.applicationId;
  }

  // 2. Match via apiKeyId (explicit single-app binding OR label matching an existing app)
  if (record.apiKeyId && apiKeys.length > 0) {
    const matchedKey = apiKeys.find((k) => k.keyId === record.apiKeyId);
    if (matchedKey) {
      const liveBound = (matchedKey.applicationIds ?? []).filter((id) => validAppIds.has(id));
      if (liveBound.length === 1) {
        return liveBound[0];
      }
      const keyNorm = normalizeAppIdentifier(matchedKey.label);
      if (keyNorm.length >= 3) {
        const byLabel = applications.find(
          (a) =>
            normalizeAppIdentifier(a.name) === keyNorm ||
            normalizeAppIdentifier(a.slug || a.name) === keyNorm
        );
        if (byLabel) return byLabel.applicationId;
      }
    }
    return UNSCOPED_API_KEY_SCOPE_ID;
  }

  // 3. Explicit api_key auth mode or archived/deleted applicationId
  if (record.authMode === "api_key" || record.applicationId) {
    return UNSCOPED_API_KEY_SCOPE_ID;
  }

  // 4. Direct Firebase Console / Playground call
  return CONSOLE_UNSCOPED_APP_ID;
}

/**
 * Filters usage or request trace records to the active Overview application scope.
 * - `selectedAppIds === null` => Combined Workspace mode (returns all records).
 * - `selectedAppIds` array => returns records whose resolved scope bucket is in `selectedAppIds`.
 */
export function filterRecordsByAppScope<
  T extends {
    applicationId?: string | null;
    apiKeyId?: string | null;
    authMode?: string | null;
  },
>(
  records: T[],
  selectedAppIds: string[] | null,
  applications: ApplicationRecord[] = [],
  apiKeys: ApiKeyRecord[] = []
): T[] {
  if (selectedAppIds === null) return records;
  const set = new Set(selectedAppIds);
  return records.filter((r) => {
    const scopeId =
      applications.length > 0 || apiKeys.length > 0
        ? resolveRecordAppScopeId(r, applications, apiKeys)
        : r.applicationId
          ? r.applicationId
          : r.apiKeyId || r.authMode === "api_key"
            ? UNSCOPED_API_KEY_SCOPE_ID
            : CONSOLE_UNSCOPED_APP_ID;
    return set.has(scopeId);
  });
}

export interface TrafficShareSummary {
  totalRequests: number;
  succeededRequests: number;
  failedRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCostUsd: number | null;
  avgCostPerRequestUsd: number | null;
  avgLatencyMs: number | null;
  providers: ProviderAnalyticsRow[];
  models: ModelAnalyticsRow[];
  activeModelKeys: Set<string>;
  activeProviders: Set<string>;
  firstActivityAt: string | null;
  lastActivityAt: string | null;
}

/**
 * Primary Enterprise 3D Visualization Palette — Red, Blue, and Yellow (Section 7)
 * with high-contrast tonal depth layers for accessible 3D-inspired bar and pie charts.
 */
export const PRIMARY_RBY_PALETTE: Array<{ hex: string; to: string; depth: string }> = [
  { hex: "#2563eb", to: "#3b82f6", depth: "#1d4ed8" }, // Enterprise Cobalt Blue
  { hex: "#dc2626", to: "#ef4444", depth: "#991b1b" }, // Crimson Red
  { hex: "#eab308", to: "#facc15", depth: "#a16207" }, // Signal Gold Yellow
  { hex: "#1d4ed8", to: "#60a5fa", depth: "#1e3a8a" }, // Deep Royal Blue
  { hex: "#e11d48", to: "#fb7185", depth: "#9f1239" }, // Ruby Red
  { hex: "#f59e0b", to: "#fde047", depth: "#b45309" }, // Amber Yellow
  { hex: "#0284c7", to: "#38bdf8", depth: "#075985" }, // Cerulean Blue
  { hex: "#b91c1c", to: "#f87171", depth: "#7f1d1d" }, // Scarlet Red
];

export const VIBRANT_PALETTE = PRIMARY_RBY_PALETTE;

export const PROVIDER_COLOR_MAP: Record<
  string,
  { hex: string; to: string; depth: string; label: string }
> = {
  openai: { hex: "#2563eb", to: "#3b82f6", depth: "#1d4ed8", label: "OpenAI" },
  anthropic: { hex: "#dc2626", to: "#ef4444", depth: "#991b1b", label: "Anthropic Claude" },
  gemini: { hex: "#eab308", to: "#facc15", depth: "#a16207", label: "Google Gemini" },
  deepseek: { hex: "#1d4ed8", to: "#60a5fa", depth: "#1e3a8a", label: "DeepSeek" },
  moonshot: { hex: "#f59e0b", to: "#fde047", depth: "#b45309", label: "Moonshot Kimi" },
  zhipu: { hex: "#e11d48", to: "#fb7185", depth: "#9f1239", label: "Z.ai / GLM" },
  groq: { hex: "#b91c1c", to: "#f87171", depth: "#7f1d1d", label: "Groq" },
  together: { hex: "#0284c7", to: "#38bdf8", depth: "#075985", label: "Together AI" },
  fireworks: { hex: "#d97706", to: "#fbbf24", depth: "#92400e", label: "Fireworks AI" },
  deepinfra: { hex: "#3b82f6", to: "#93c5fd", depth: "#1d4ed8", label: "DeepInfra" },
  meta_llama: { hex: "#2563eb", to: "#60a5fa", depth: "#1e40af", label: "Meta Llama" },
  self_hosted_vllm: { hex: "#dc2626", to: "#f87171", depth: "#991b1b", label: "Self-Hosted vLLM" },
  self_hosted_sglang: { hex: "#eab308", to: "#fde047", depth: "#a16207", label: "Self-Hosted SGLang" },
  self_hosted_tensorrt_llm: {
    hex: "#0284c7",
    to: "#38bdf8",
    depth: "#075985",
    label: "TensorRT-LLM",
  },
  openai_compatible: { hex: "#475569", to: "#64748b", depth: "#334155", label: "OpenAI-Compatible" },
};

export function getProviderPalette(provider: string, fallbackIndex = 0) {
  return (
    PROVIDER_COLOR_MAP[provider] ?? {
      hex: PRIMARY_RBY_PALETTE[fallbackIndex % PRIMARY_RBY_PALETTE.length].hex,
      to: PRIMARY_RBY_PALETTE[fallbackIndex % PRIMARY_RBY_PALETTE.length].to,
      depth: PRIMARY_RBY_PALETTE[fallbackIndex % PRIMARY_RBY_PALETTE.length].depth,
      label: provider,
    }
  );
}

export function filterByTimeInterval<T extends { createdAt: string }>(
  records: T[],
  interval: TimeIntervalId,
  customStart?: string,
  customEnd?: string,
  nowMs: number = Date.now(),
  selectedYear?: number | null
): T[] {
  if (interval === "realtime") return records;

  if (interval === "year") {
    const targetYear =
      selectedYear != null && Number.isFinite(selectedYear)
        ? selectedYear
        : new Date(nowMs).getFullYear();
    return records.filter((r) => {
      const ts = Date.parse(r.createdAt);
      if (!Number.isFinite(ts)) return false;
      return new Date(ts).getFullYear() === targetYear;
    });
  }

  if (interval === "custom") {
    const startMs = customStart ? Date.parse(customStart) : Number.NEGATIVE_INFINITY;
    const endMs = customEnd ? Date.parse(customEnd) + 86_399_999 : Number.POSITIVE_INFINITY;
    return records.filter((r) => {
      const ts = Date.parse(r.createdAt);
      if (!Number.isFinite(ts)) return true;
      return ts >= startMs && ts <= endMs;
    });
  }

  const durationMsMap: Record<Exclude<TimeIntervalId, "realtime" | "custom" | "year">, number> = {
    "5m": 5 * 60 * 1000,
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "24h": 24 * 60 * 60 * 1000,
    "7d": 7 * 24 * 60 * 60 * 1000,
    "30d": 30 * 24 * 60 * 60 * 1000,
    "3m": 90 * 24 * 60 * 60 * 1000,
    "6m": 180 * 24 * 60 * 60 * 1000,
    "1y": 365 * 24 * 60 * 60 * 1000,
  };

  const cutoff = nowMs - durationMsMap[interval];
  return records.filter((r) => {
    const ts = Date.parse(r.createdAt);
    if (!Number.isFinite(ts)) return true;
    return ts >= cutoff;
  });
}

/**
 * Extracts all calendar years present in telemetry records (descending),
 * always including the reference/current year and the prior two years so users can inspect by year cleanly.
 */
export function extractAvailableYears(
  records: Array<{ createdAt: string }>,
  referenceYear: number = new Date().getFullYear()
): number[] {
  const years = new Set<number>([referenceYear, referenceYear - 1, referenceYear - 2]);
  for (const r of records) {
    const ts = Date.parse(r.createdAt);
    if (Number.isFinite(ts)) {
      const y = new Date(ts).getFullYear();
      if (y >= 2020 && y <= referenceYear + 1) {
        years.add(y);
      }
    }
  }
  return Array.from(years).sort((a, b) => b - a);
}

/**
 * Computes authoritative year-by-year telemetry breakdown (zero fabricated figures)
 * so operators can compare performance, spend, tokens, and active models across calendar years.
 */
export function computeYearlyMetricsBreakdown(
  usageRecords: UsageMeteringRecord[],
  referenceYear: number = new Date().getFullYear()
): YearlyMetricsRow[] {
  const deduped = new Map<string, UsageMeteringRecord>();
  for (const r of usageRecords) {
    const key = r.requestId || r.usageId;
    if (!deduped.has(key)) deduped.set(key, r);
  }

  const years = extractAvailableYears(Array.from(deduped.values()), referenceYear);
  const byYear = new Map<
    number,
    {
      requests: number;
      succeeded: number;
      failed: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      costSum: number;
      costCount: number;
      latSum: number;
      latCount: number;
      providers: Set<string>;
      modelCounts: Map<string, number>;
      firstAt: string | null;
      lastAt: string | null;
    }
  >();

  for (const y of years) {
    byYear.set(y, {
      requests: 0,
      succeeded: 0,
      failed: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costSum: 0,
      costCount: 0,
      latSum: 0,
      latCount: 0,
      providers: new Set(),
      modelCounts: new Map(),
      firstAt: null,
      lastAt: null,
    });
  }

  for (const r of deduped.values()) {
    const ts = Date.parse(r.createdAt);
    if (!Number.isFinite(ts)) continue;
    const y = new Date(ts).getFullYear();
    const b = byYear.get(y);
    if (!b) continue;
    b.requests += 1;
    if (r.status === "succeeded") b.succeeded += 1;
    else b.failed += 1;
    b.inputTokens += r.inputTokens || 0;
    b.outputTokens += r.outputTokens || 0;
    b.totalTokens += r.totalTokens || 0;
    const cost = resolveRecordCostUsd(r);
    if (cost != null && Number.isFinite(cost)) {
      b.costSum += cost;
      b.costCount += 1;
    }
    if (Number.isFinite(r.latencyMs) && r.latencyMs > 0) {
      b.latSum += r.latencyMs;
      b.latCount += 1;
    }
    b.providers.add(r.servingProvider);
    const mKey = `${r.servingProvider}/${r.modelId}`;
    b.modelCounts.set(mKey, (b.modelCounts.get(mKey) ?? 0) + 1);
    if (!b.firstAt || ts < Date.parse(b.firstAt)) b.firstAt = r.createdAt;
    if (!b.lastAt || ts > Date.parse(b.lastAt)) b.lastAt = r.createdAt;
  }

  return years.map((year) => {
    const b = byYear.get(year)!;
    const topModels = Array.from(b.modelCounts.entries())
      .sort((a, b2) => b2[1] - a[1])
      .slice(0, 3)
      .map(([k]) => k);
    return {
      year,
      requests: b.requests,
      succeeded: b.succeeded,
      failed: b.failed,
      successRatePct:
        b.requests > 0 ? Number(((b.succeeded / b.requests) * 100).toFixed(1)) : null,
      inputTokens: b.inputTokens,
      outputTokens: b.outputTokens,
      totalTokens: b.totalTokens,
      costUsd: b.costCount > 0 ? Number(b.costSum.toFixed(8)) : b.requests === 0 ? 0 : null,
      avgLatencyMs: b.latCount > 0 ? Math.round(b.latSum / b.latCount) : null,
      activeModelsCount: b.modelCounts.size,
      activeProvidersCount: b.providers.size,
      topModels,
      firstActivityAt: b.firstAt,
      lastActivityAt: b.lastAt,
    };
  });
}

export function formatTimeWindowLabel(
  interval: TimeIntervalId,
  selectedYear?: number | null,
  customStart?: string,
  customEnd?: string
): string {
  switch (interval) {
    case "realtime":
      return "All Time (Live)";
    case "5m":
      return "Last 5 Minutes";
    case "15m":
      return "Last 15 Minutes";
    case "1h":
      return "Last 1 Hour";
    case "24h":
      return "Last 1 Day";
    case "7d":
      return "Last 7 Days";
    case "30d":
      return "Last 30 Days";
    case "3m":
      return "Last 3 Months";
    case "6m":
      return "Last 6 Months";
    case "1y":
      return "Last 1 Year";
    case "year":
      return `Year ${selectedYear ?? new Date().getFullYear()}`;
    case "custom":
      return customStart || customEnd
        ? `${customStart || "Start"} → ${customEnd || "Now"}`
        : "Custom Range";
  }
}

export interface DocumentedRate {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

const DOCUMENTED_PROVIDER_RATES: Record<string, Array<[string, DocumentedRate]>> = {
  openai: [
    ["gpt-6-pro", { inputPerMillionUsd: 30.0, outputPerMillionUsd: 180.0 }],
    ["gpt-6-mini", { inputPerMillionUsd: 0.75, outputPerMillionUsd: 4.5 }],
    ["gpt-6-nano", { inputPerMillionUsd: 0.2, outputPerMillionUsd: 1.25 }],
    ["gpt-6.1-terra", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 15.0 }],
    ["gpt-6", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 15.0 }],
    ["gpt-5.6-terra", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 15.0 }],
    ["gpt-5.6", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 15.0 }],
    ["gpt-5.5", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 15.0 }],
    ["gpt-5.4-pro", { inputPerMillionUsd: 30.0, outputPerMillionUsd: 180.0 }],
    ["gpt-5.4-mini", { inputPerMillionUsd: 0.75, outputPerMillionUsd: 4.5 }],
    ["gpt-5.4-nano", { inputPerMillionUsd: 0.2, outputPerMillionUsd: 1.25 }],
    ["gpt-5.4-codex", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 15.0 }],
    ["gpt-5.4", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 15.0 }],
    ["gpt-5.3", { inputPerMillionUsd: 1.75, outputPerMillionUsd: 14.0 }],
    ["gpt-5.2-pro", { inputPerMillionUsd: 21.0, outputPerMillionUsd: 168.0 }],
    ["gpt-5.2-mini", { inputPerMillionUsd: 0.4, outputPerMillionUsd: 2.5 }],
    ["gpt-5.2-nano", { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.6 }],
    ["gpt-5.2-codex", { inputPerMillionUsd: 1.75, outputPerMillionUsd: 14.0 }],
    ["gpt-5.2", { inputPerMillionUsd: 1.75, outputPerMillionUsd: 14.0 }],
    ["gpt-5.1-codex-mini", { inputPerMillionUsd: 0.25, outputPerMillionUsd: 2.0 }],
    ["gpt-5.1-codex", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 }],
    ["gpt-5.1-mini", { inputPerMillionUsd: 0.25, outputPerMillionUsd: 2.0 }],
    ["gpt-5.1", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 }],
    ["gpt-5-pro", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 120.0 }],
    ["gpt-5-codex", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 }],
    ["gpt-5-mini", { inputPerMillionUsd: 0.25, outputPerMillionUsd: 2.0 }],
    ["gpt-5-nano", { inputPerMillionUsd: 0.05, outputPerMillionUsd: 0.4 }],
    ["gpt-5-chat-latest", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 }],
    ["gpt-5", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 }],
    ["gpt-4.1-nano", { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 }],
    ["gpt-4.1-mini", { inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.6 }],
    ["gpt-4.1", { inputPerMillionUsd: 2.0, outputPerMillionUsd: 8.0 }],
    ["gpt-4o-mini-realtime", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.4 }],
    ["gpt-4o-mini-audio", { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6 }],
    ["gpt-4o-mini-transcribe", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 5.0 }],
    ["gpt-4o-mini-tts", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 12.0 }],
    ["gpt-4o-mini-search", { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6 }],
    ["gpt-4o-mini", { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6 }],
    ["gpt-4o-realtime", { inputPerMillionUsd: 5.0, outputPerMillionUsd: 20.0 }],
    ["gpt-4o-audio", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0 }],
    ["gpt-4o-transcribe", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0 }],
    ["gpt-4o-search", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0 }],
    ["gpt-4o", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0 }],
    ["gpt-realtime-2.1-mini", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.4 }],
    ["gpt-realtime-2.1", { inputPerMillionUsd: 4.0, outputPerMillionUsd: 16.0 }],
    ["gpt-realtime-mini", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.4 }],
    ["gpt-realtime", { inputPerMillionUsd: 4.0, outputPerMillionUsd: 16.0 }],
    ["gpt-live-1.1", { inputPerMillionUsd: 4.0, outputPerMillionUsd: 16.0 }],
    ["gpt-live", { inputPerMillionUsd: 4.0, outputPerMillionUsd: 16.0 }],
    ["gpt-audio-mini", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.4 }],
    ["gpt-audio", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0 }],
    ["gpt-transcribe", { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0 }],
    ["chatgpt-4o-latest", { inputPerMillionUsd: 5.0, outputPerMillionUsd: 15.0 }],
    ["chat-latest", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 }],
    ["codex-mini", { inputPerMillionUsd: 1.5, outputPerMillionUsd: 6.0 }],
    ["computer-use-preview", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 12.0 }],
    ["o4-mini-deep-research", { inputPerMillionUsd: 2.0, outputPerMillionUsd: 8.0 }],
    ["o4-mini", { inputPerMillionUsd: 1.1, outputPerMillionUsd: 4.4 }],
    ["o3-deep-research", { inputPerMillionUsd: 10.0, outputPerMillionUsd: 40.0 }],
    ["o3-pro", { inputPerMillionUsd: 20.0, outputPerMillionUsd: 80.0 }],
    ["o3-mini", { inputPerMillionUsd: 1.1, outputPerMillionUsd: 4.4 }],
    ["o3", { inputPerMillionUsd: 2.0, outputPerMillionUsd: 8.0 }],
    ["o1-pro", { inputPerMillionUsd: 150.0, outputPerMillionUsd: 600.0 }],
    ["o1-mini", { inputPerMillionUsd: 1.1, outputPerMillionUsd: 4.4 }],
    ["o1-preview", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 60.0 }],
    ["o1", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 60.0 }],
    ["gpt-4-turbo", { inputPerMillionUsd: 10.0, outputPerMillionUsd: 30.0 }],
    ["gpt-4", { inputPerMillionUsd: 30.0, outputPerMillionUsd: 60.0 }],
    ["gpt-3.5-turbo", { inputPerMillionUsd: 0.5, outputPerMillionUsd: 1.5 }],
    ["text-embedding-3-large", { inputPerMillionUsd: 0.13, outputPerMillionUsd: 0.0 }],
    ["text-embedding-3-small", { inputPerMillionUsd: 0.02, outputPerMillionUsd: 0.0 }],
    ["text-embedding-ada-002", { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.0 }],
    ["tts-1-hd", { inputPerMillionUsd: 30.0, outputPerMillionUsd: 0.0 }],
    ["tts-1", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 0.0 }],
    ["whisper-1", { inputPerMillionUsd: 6.0, outputPerMillionUsd: 0.0 }],
    ["babbage-002", { inputPerMillionUsd: 0.4, outputPerMillionUsd: 0.4 }],
    ["davinci-002", { inputPerMillionUsd: 2.0, outputPerMillionUsd: 2.0 }],
  ],
  anthropic: [
    ["claude-opus-4-6", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0 }],
    ["claude-opus-4.6", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0 }],
    ["claude-opus-4-5", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0 }],
    ["claude-opus-4.5", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0 }],
    ["claude-opus-4", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0 }],
    ["claude-4-opus", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0 }],
    ["claude-sonnet-4-6", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-sonnet-4.6", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-sonnet-4-5", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-sonnet-4.5", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-sonnet-4", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-4-sonnet", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-haiku-4-5", { inputPerMillionUsd: 1.0, outputPerMillionUsd: 5.0 }],
    ["claude-haiku-4.5", { inputPerMillionUsd: 1.0, outputPerMillionUsd: 5.0 }],
    ["claude-3-7-sonnet", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-3.7-sonnet", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-3-5-sonnet", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-3.5-sonnet", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["claude-3-5-haiku", { inputPerMillionUsd: 0.8, outputPerMillionUsd: 4.0 }],
    ["claude-3.5-haiku", { inputPerMillionUsd: 0.8, outputPerMillionUsd: 4.0 }],
    ["claude-3-opus", { inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0 }],
    ["claude-3-haiku", { inputPerMillionUsd: 0.25, outputPerMillionUsd: 1.25 }],
  ],
  gemini: [
    ["gemini-3-pro", { inputPerMillionUsd: 2.0, outputPerMillionUsd: 12.0 }],
    ["gemini-3-flash", { inputPerMillionUsd: 0.5, outputPerMillionUsd: 3.0 }],
    ["gemini-2.5-pro", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 }],
    ["gemini-2.5-flash-lite", { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 }],
    ["gemini-2.5-flash", { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 }],
    ["gemini-2.0-flash-lite", { inputPerMillionUsd: 0.075, outputPerMillionUsd: 0.3 }],
    ["gemini-2.0-flash", { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 }],
    ["gemini-1.5-pro", { inputPerMillionUsd: 1.25, outputPerMillionUsd: 5.0 }],
    ["gemini-1.5-flash", { inputPerMillionUsd: 0.075, outputPerMillionUsd: 0.3 }],
    ["gemini-embedding-001", { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.0 }],
    ["text-embedding-004", { inputPerMillionUsd: 0.0, outputPerMillionUsd: 0.0 }],
  ],
  deepseek: [
    ["deepseek-reasoner", { inputPerMillionUsd: 0.55, outputPerMillionUsd: 2.19 }],
    ["deepseek-r1", { inputPerMillionUsd: 0.55, outputPerMillionUsd: 2.19 }],
    ["deepseek-chat", { inputPerMillionUsd: 0.27, outputPerMillionUsd: 1.1 }],
    ["deepseek-v3", { inputPerMillionUsd: 0.27, outputPerMillionUsd: 1.1 }],
  ],
  xai: [
    ["grok-3-mini", { inputPerMillionUsd: 0.3, outputPerMillionUsd: 0.5 }],
    ["grok-3", { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0 }],
    ["grok-2-vision", { inputPerMillionUsd: 2.0, outputPerMillionUsd: 10.0 }],
    ["grok-2", { inputPerMillionUsd: 2.0, outputPerMillionUsd: 10.0 }],
  ],
  moonshot: [
    ["kimi-k2.5", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.5 }],
    ["kimi-k2", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.5 }],
    ["kimi-latest", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.5 }],
    ["moonshot-v1-128k", { inputPerMillionUsd: 0.84, outputPerMillionUsd: 0.84 }],
    ["moonshot-v1-32k", { inputPerMillionUsd: 0.34, outputPerMillionUsd: 0.34 }],
    ["moonshot-v1-8k", { inputPerMillionUsd: 0.17, outputPerMillionUsd: 0.17 }],
  ],
  zhipu: [
    ["glm-4.6", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.2 }],
    ["glm-4.5-flash", { inputPerMillionUsd: 0.01, outputPerMillionUsd: 0.01 }],
    ["glm-4.5-air", { inputPerMillionUsd: 0.2, outputPerMillionUsd: 1.1 }],
    ["glm-4.5", { inputPerMillionUsd: 0.6, outputPerMillionUsd: 2.2 }],
    ["glm-4-plus", { inputPerMillionUsd: 0.7, outputPerMillionUsd: 0.7 }],
    ["glm-4-air", { inputPerMillionUsd: 0.14, outputPerMillionUsd: 0.14 }],
    ["glm-4-flash", { inputPerMillionUsd: 0.01, outputPerMillionUsd: 0.01 }],
  ],
};

const PROVIDER_RATE_ALIASES: Record<string, string> = {
  google: "gemini",
  "x-ai": "xai",
  "z.ai": "zhipu",
  zai: "zhipu",
};

/**
 * Resolves official first-party documented token pricing ($ per 1M input/output tokens)
 * for a provider and model ID, or null if not officially cataloged.
 */
export function getDocumentedModelRates(
  servingProvider: string,
  modelId: string
): DocumentedRate | null {
  const rawProv = servingProvider.trim().toLowerCase();
  const prov = PROVIDER_RATE_ALIASES[rawProv] ?? rawProv;
  const table = DOCUMENTED_PROVIDER_RATES[prov];
  if (!table) return null;

  let norm = modelId.trim().toLowerCase();
  if (norm.includes("/")) {
    const [prefix, rest] = norm.split("/", 2);
    if (DOCUMENTED_PROVIDER_RATES[prefix] || PROVIDER_RATE_ALIASES[prefix]) norm = rest;
  }
  if (norm.startsWith("ft:")) {
    const parts = norm.split(":");
    if (parts.length >= 2 && parts[1].trim()) norm = parts[1].trim();
  }
  const stripped = norm.replace(/-(?:20\d{2}-\d{2}-\d{2}|20\d{6}|\d{4})$/, "");

  for (const [prefix, r] of table) {
    if (norm === prefix || stripped === prefix) {
      return r;
    }
  }
  for (const [prefix, r] of table) {
    for (const cand of [norm, stripped]) {
      if (
        cand.startsWith(prefix) &&
        (cand.length === prefix.length ||
          ["-", ".", ":", "_"].includes(cand[prefix.length]))
      ) {
        return r;
      }
    }
  }
  return null;
}

/**
 * Computes USD cost from official first-party provider-documented token rates
 * when a historical record has `estimatedCostUsd == null` and real token counts.
 * Returns null for self-hosted, third-party host, or uncataloged models.
 */
export function estimateDocumentedCostUsd(
  servingProvider: string,
  modelId: string,
  inputTokens: number,
  outputTokens: number
): number | null {
  if ((inputTokens || 0) <= 0 && (outputTokens || 0) <= 0) return null;
  const rate = getDocumentedModelRates(servingProvider, modelId);
  if (!rate) return null;

  const cost =
    (Math.max(0, inputTokens || 0) / 1_000_000) * rate.inputPerMillionUsd +
    (Math.max(0, outputTokens || 0) / 1_000_000) * rate.outputPerMillionUsd;
  return Number(cost.toFixed(8));
}

export function resolveRecordCostUsd(record: {
  servingProvider: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd?: number | null;
}): number | null {
  if (record.estimatedCostUsd != null && Number.isFinite(record.estimatedCostUsd)) {
    return record.estimatedCostUsd;
  }
  if ((record.inputTokens || 0) <= 0 && (record.outputTokens || 0) <= 0) {
    return 0;
  }
  return estimateDocumentedCostUsd(
    record.servingProvider,
    record.modelId,
    record.inputTokens,
    record.outputTokens
  );
}

export function formatUsdCost(cost: number | null | undefined): string {
  if (cost == null || !Number.isFinite(cost)) return "Not Available";
  if (cost === 0) return "$0.0000";
  if (cost < 0.001) return `$${cost.toFixed(6)}`;
  if (cost < 1) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}

/**
 * Formats an ISO-8601 timestamp with full calendar date and exact time (with seconds),
 * e.g., "Dec 17, 2026, 07:40:50 PM". Never hides the date across multi-day/yearly metrics.
 */
export function formatDateTimeStamp(
  iso: string | number | Date | null | undefined,
  fallback = "No activity yet"
): string {
  if (iso == null || iso === "") return fallback;
  const d = iso instanceof Date ? iso : new Date(iso);
  if (!Number.isFinite(d.getTime())) return fallback;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/**
 * Compact full Date + Time stamp for badges, switcher pills, KPI footers, and tables,
 * e.g., "Dec 17, 2026 · 07:40:50 PM" (or without seconds when `includeSeconds = false`).
 */
export function formatCompactDateTimeStamp(
  iso: string | number | Date | null | undefined,
  options: { includeSeconds?: boolean; fallback?: string } = {}
): string {
  const { includeSeconds = true, fallback = "—" } = options;
  if (iso == null || iso === "") return fallback;
  const d = iso instanceof Date ? iso : new Date(iso);
  if (!Number.isFinite(d.getTime())) return fallback;
  const datePart = d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const timePart = d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" } : {}),
  });
  return `${datePart} · ${timePart}`;
}

/**
 * Computes the earliest and latest valid timestamps across a metric record set.
 */
export function getTelemetryTimeSpan(
  records: Array<{ createdAt?: string | null }>
): { firstAt: string | null; lastAt: string | null; spanLabel: string } {
  let firstTs = Number.POSITIVE_INFINITY;
  let lastTs = Number.NEGATIVE_INFINITY;
  let firstAt: string | null = null;
  let lastAt: string | null = null;

  for (const r of records) {
    if (!r.createdAt) continue;
    const ts = Date.parse(r.createdAt);
    if (!Number.isFinite(ts)) continue;
    if (ts < firstTs) {
      firstTs = ts;
      firstAt = r.createdAt;
    }
    if (ts > lastTs) {
      lastTs = ts;
      lastAt = r.createdAt;
    }
  }

  if (!firstAt || !lastAt) {
    return { firstAt: null, lastAt: null, spanLabel: "No activity in range" };
  }
  if (firstTs === lastTs) {
    return {
      firstAt,
      lastAt,
      spanLabel: formatCompactDateTimeStamp(lastAt),
    };
  }
  return {
    firstAt,
    lastAt,
    spanLabel: `${formatCompactDateTimeStamp(firstAt, { includeSeconds: false })} → ${formatCompactDateTimeStamp(lastAt, { includeSeconds: false })}`,
  };
}

/**
 * Reconciles Gateway Traffic Share, Provider Analytics, and Model Analytics from a single
 * deduplicated list of actual metered usage records (zero fabricated counts or costs).
 */
export function computeTrafficShareAnalytics(
  usageRecords: UsageMeteringRecord[]
): TrafficShareSummary {
  // Deduplicate strictly by requestId/usageId so charts and totals never double-count
  const dedupedMap = new Map<string, UsageMeteringRecord>();
  for (const r of usageRecords) {
    const key = r.requestId || r.usageId;
    if (!dedupedMap.has(key)) dedupedMap.set(key, r);
  }
  const records = Array.from(dedupedMap.values());

  let succeededRequests = 0;
  let failedRequests = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalTokens = 0;
  let totalLatency = 0;
  let latencySamples = 0;
  let verifiedCostSum = 0;
  let verifiedCostCount = 0;
  let overallFirstAt: string | null = null;
  let overallLastAt: string | null = null;
  let overallFirstTs = Number.POSITIVE_INFINITY;
  let overallLastTs = Number.NEGATIVE_INFINITY;

  const provAgg = new Map<
    string,
    {
      requests: number;
      succeeded: number;
      failed: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      latencySum: number;
      latencyCount: number;
      costSum: number;
      costCount: number;
      firstAt: string | null;
      lastAt: string | null;
    }
  >();

  const modelAgg = new Map<
    string,
    {
      provider: string;
      modelId: string;
      requests: number;
      succeeded: number;
      failed: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      latencySum: number;
      latencyCount: number;
      costSum: number;
      costCount: number;
      firstAt: string | null;
      lastAt: string | null;
    }
  >();

  for (const r of records) {
    const ok = r.status === "succeeded";
    if (ok) succeededRequests += 1;
    else failedRequests += 1;

    totalInputTokens += r.inputTokens || 0;
    totalOutputTokens += r.outputTokens || 0;
    totalTokens += r.totalTokens || 0;

    if (Number.isFinite(r.latencyMs) && r.latencyMs > 0) {
      totalLatency += r.latencyMs;
      latencySamples += 1;
    }
    const resolvedCost = resolveRecordCostUsd(r);
    if (resolvedCost != null && Number.isFinite(resolvedCost)) {
      verifiedCostSum += resolvedCost;
      verifiedCostCount += 1;
    }

    const rTs = Date.parse(r.createdAt);
    if (Number.isFinite(rTs)) {
      if (rTs < overallFirstTs) {
        overallFirstTs = rTs;
        overallFirstAt = r.createdAt;
      }
      if (rTs > overallLastTs) {
        overallLastTs = rTs;
        overallLastAt = r.createdAt;
      }
    }

    const pCur = provAgg.get(r.servingProvider) ?? {
      requests: 0,
      succeeded: 0,
      failed: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      latencySum: 0,
      latencyCount: 0,
      costSum: 0,
      costCount: 0,
      firstAt: null,
      lastAt: null,
    };
    pCur.requests += 1;
    if (ok) pCur.succeeded += 1;
    else pCur.failed += 1;
    pCur.inputTokens += r.inputTokens || 0;
    pCur.outputTokens += r.outputTokens || 0;
    pCur.totalTokens += r.totalTokens || 0;
    if (Number.isFinite(r.latencyMs) && r.latencyMs > 0) {
      pCur.latencySum += r.latencyMs;
      pCur.latencyCount += 1;
    }
    if (resolvedCost != null && Number.isFinite(resolvedCost)) {
      pCur.costSum += resolvedCost;
      pCur.costCount += 1;
    }
    if (Number.isFinite(rTs)) {
      if (!pCur.firstAt || rTs < Date.parse(pCur.firstAt)) pCur.firstAt = r.createdAt;
      if (!pCur.lastAt || rTs > Date.parse(pCur.lastAt)) pCur.lastAt = r.createdAt;
    }
    provAgg.set(r.servingProvider, pCur);

    const mKey = `${r.servingProvider}/${r.modelId}`;
    const mCur = modelAgg.get(mKey) ?? {
      provider: r.servingProvider,
      modelId: r.modelId,
      requests: 0,
      succeeded: 0,
      failed: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      latencySum: 0,
      latencyCount: 0,
      costSum: 0,
      costCount: 0,
      firstAt: null,
      lastAt: null,
    };
    mCur.requests += 1;
    if (ok) mCur.succeeded += 1;
    else mCur.failed += 1;
    mCur.inputTokens += r.inputTokens || 0;
    mCur.outputTokens += r.outputTokens || 0;
    mCur.totalTokens += r.totalTokens || 0;
    if (Number.isFinite(r.latencyMs) && r.latencyMs > 0) {
      mCur.latencySum += r.latencyMs;
      mCur.latencyCount += 1;
    }
    if (resolvedCost != null && Number.isFinite(resolvedCost)) {
      mCur.costSum += resolvedCost;
      mCur.costCount += 1;
    }
    if (Number.isFinite(rTs)) {
      if (!mCur.firstAt || rTs < Date.parse(mCur.firstAt)) mCur.firstAt = r.createdAt;
      if (!mCur.lastAt || rTs > Date.parse(mCur.lastAt)) mCur.lastAt = r.createdAt;
    }
    modelAgg.set(mKey, mCur);
  }

  const totalRequests = records.length;

  const providers: ProviderAnalyticsRow[] = Array.from(provAgg.entries())
    .sort((a, b) => b[1].requests - a[1].requests)
    .map(([prov, s], idx) => {
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      const provMeta = getProviderPalette(prov, idx);
      const costUsd = s.costCount > 0 ? s.costSum : null;
      return {
        provider: prov,
        displayName: provMeta.label,
        requests: s.requests,
        trafficSharePct: totalRequests > 0 ? (s.requests / totalRequests) * 100 : 0,
        inputTokens: s.inputTokens,
        outputTokens: s.outputTokens,
        totalTokens: s.totalTokens,
        costUsd,
        avgCostPerRequestUsd: costUsd != null && s.requests > 0 ? costUsd / s.requests : null,
        avgLatencyMs: s.latencyCount > 0 ? Math.round(s.latencySum / s.latencyCount) : null,
        succeeded: s.succeeded,
        failed: s.failed,
        successRatePct: s.requests > 0 ? (s.succeeded / s.requests) * 100 : 0,
        failureRatePct: s.requests > 0 ? (s.failed / s.requests) * 100 : 0,
        firstActivityAt: s.firstAt,
        lastActivityAt: s.lastAt,
        color: pal.hex,
        depthColor: pal.depth,
      };
    });

  const models: ModelAnalyticsRow[] = Array.from(modelAgg.entries())
    .sort((a, b) => b[1].requests - a[1].requests)
    .map(([key, s], idx) => {
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      const costUsd = s.costCount > 0 ? s.costSum : null;
      return {
        key,
        provider: s.provider,
        modelId: s.modelId,
        requests: s.requests,
        trafficSharePct: totalRequests > 0 ? (s.requests / totalRequests) * 100 : 0,
        inputTokens: s.inputTokens,
        outputTokens: s.outputTokens,
        totalTokens: s.totalTokens,
        costUsd,
        avgCostPerRequestUsd: costUsd != null && s.requests > 0 ? costUsd / s.requests : null,
        avgLatencyMs: s.latencyCount > 0 ? Math.round(s.latencySum / s.latencyCount) : null,
        succeeded: s.succeeded,
        failed: s.failed,
        successRatePct: s.requests > 0 ? (s.succeeded / s.requests) * 100 : 0,
        firstActivityAt: s.firstAt,
        lastActivityAt: s.lastAt,
        color: pal.hex,
        depthColor: pal.depth,
      };
    });

  const totalCostUsd =
    verifiedCostCount > 0 ? verifiedCostSum : totalRequests === 0 ? 0 : null;

  return {
    totalRequests,
    succeededRequests,
    failedRequests,
    totalInputTokens,
    totalOutputTokens,
    totalTokens,
    totalCostUsd,
    avgCostPerRequestUsd:
      totalCostUsd != null && totalRequests > 0 ? totalCostUsd / totalRequests : null,
    avgLatencyMs: latencySamples > 0 ? Math.round(totalLatency / latencySamples) : null,
    providers,
    models,
    activeModelKeys: new Set(models.map((m) => m.key)),
    activeProviders: new Set(providers.map((p) => p.provider)),
    firstActivityAt: overallFirstAt,
    lastActivityAt: overallLastAt,
  };
}

export function computePlatformAnalytics(
  applications: ApplicationRecord[],
  usageRecords: UsageMeteringRecord[],
  requestTraces: RequestTraceRecord[] = [],
  apiKeys: ApiKeyRecord[] = []
): Map<string, PlatformAnalyticsRow> {
  const byApp = new Map<string, PlatformAnalyticsRow>();
  for (const app of applications) {
    byApp.set(app.applicationId, {
      applicationId: app.applicationId,
      name: app.name,
      requests: 0,
      succeeded: 0,
      failed: 0,
      successRatePct: null,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: null,
      avgLatencyMs: null,
      activeModels: [],
      lastActivityAt: null,
    });
  }

  const latSums = new Map<string, { sum: number; count: number }>();
  const costSums = new Map<string, { sum: number; count: number }>();
  const modelSets = new Map<string, Set<string>>();

  const reconciled = enrichUsageWithTraces(usageRecords, requestTraces);

  for (const item of reconciled) {
    const resolvedAppId = resolveRecordAppScopeId(item, applications, apiKeys);
    const row = byApp.get(resolvedAppId);
    if (!row) continue;

    row.requests += 1;
    if (item.status === "succeeded") row.succeeded += 1;
    else row.failed += 1;
    row.inputTokens += item.inputTokens || 0;
    row.outputTokens += item.outputTokens || 0;
    row.totalTokens += item.totalTokens || 0;
    if (!row.lastActivityAt || item.createdAt > row.lastActivityAt) {
      row.lastActivityAt = item.createdAt;
    }
    if (!modelSets.has(resolvedAppId)) modelSets.set(resolvedAppId, new Set());
    modelSets.get(resolvedAppId)!.add(`${item.servingProvider}/${item.modelId}`);

    if (Number.isFinite(item.latencyMs) && item.latencyMs > 0) {
      const l = latSums.get(resolvedAppId) ?? { sum: 0, count: 0 };
      l.sum += item.latencyMs;
      l.count += 1;
      latSums.set(resolvedAppId, l);
    }
    const cost = resolveRecordCostUsd(item);
    if (cost != null && Number.isFinite(cost)) {
      const c = costSums.get(resolvedAppId) ?? { sum: 0, count: 0 };
      c.sum += cost;
      c.count += 1;
      costSums.set(resolvedAppId, c);
    }
  }

  for (const [appId, row] of byApp.entries()) {
    const l = latSums.get(appId);
    const c = costSums.get(appId);
    row.avgLatencyMs = l && l.count > 0 ? Math.round(l.sum / l.count) : null;
    row.costUsd = c && c.count > 0 ? c.sum : row.requests === 0 ? 0 : null;
    row.activeModels = Array.from(modelSets.get(appId) ?? []);
    row.successRatePct = row.requests > 0 ? (row.succeeded / row.requests) * 100 : null;
  }
  return byApp;
}

export function classifyModelIdToWorkload(modelId: string, modalities?: string[]): WorkloadChannelId {
  const lower = modelId.toLowerCase();
  const mods = new Set((modalities ?? []).map((m) => m.toLowerCase()));

  if (
    mods.has("audio_realtime") ||
    lower.includes("realtime") ||
    lower.startsWith("gpt-live") ||
    lower.startsWith("gpt-audio") ||
    lower.includes("audio-preview")
  ) {
    return "voice";
  }
  if (mods.has("audio_tts") || lower.startsWith("tts-") || lower.includes("-tts")) {
    return "tts";
  }
  if (mods.has("audio_stt") || lower.includes("whisper") || lower.includes("transcribe")) {
    return "stt";
  }
  if (
    mods.has("embedding") ||
    mods.has("image_generation") ||
    mods.has("video_generation") ||
    lower.includes("embed") ||
    lower.startsWith("dall-e") ||
    lower.startsWith("gpt-image") ||
    lower.startsWith("sora")
  ) {
    return "multimodal_mcp";
  }
  return "llm";
}

export function classifyUsageRecordToWorkload(
  u: UsageMeteringRecord,
  appNameById?: Map<string, string>
): WorkloadChannelId {
  if (u.agentId) return "agent";
  if (u.applicationId) {
    const appName = (appNameById?.get(u.applicationId) ?? "").toLowerCase();
    if (
      appName.includes("copilot") ||
      appName.includes("ichancetek") ||
      appName.includes("sydney") ||
      appName.includes("hailey")
    ) {
      return "copilot";
    }
  }
  return classifyModelIdToWorkload(u.modelId);
}

function avgLatency(records: UsageMeteringRecord[]): number | null {
  const vals = records.map((r) => r.latencyMs).filter((n) => Number.isFinite(n) && n > 0);
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

export function buildWorkloadChannels(snapshot: LiveWorkspaceSnapshot): WorkloadChannelSummary[] {
  const appNameById = new Map(snapshot.applications.map((a) => [a.applicationId, a.name]));
  const enabledModels = snapshot.models.filter((m) => m.enabled);

  // Active models only (models actually handling requests) vs configured
  const activeModelSet = new Set(snapshot.usage.map((u) => `${u.servingProvider}/${u.modelId}`));
  const activeLlmModels = enabledModels.filter(
    (m) =>
      classifyModelIdToWorkload(m.modelId, m.modalities) === "llm" &&
      (activeModelSet.size === 0 || activeModelSet.has(`${m.servingProvider}/${m.modelId}`))
  );
  const voiceModels = enabledModels.filter(
    (m) => classifyModelIdToWorkload(m.modelId, m.modalities) === "voice"
  );
  const ttsModels = enabledModels.filter(
    (m) => classifyModelIdToWorkload(m.modelId, m.modalities) === "tts"
  );
  const sttModels = enabledModels.filter(
    (m) => classifyModelIdToWorkload(m.modelId, m.modalities) === "stt"
  );
  const mmModels = enabledModels.filter(
    (m) =>
      classifyModelIdToWorkload(m.modelId, m.modalities) === "multimodal_mcp" ||
      m.supportsVision === true
  );

  const copilotModels = snapshot.copilotCaps?.models;
  const copilotSpecialists = snapshot.copilotCaps?.agents ?? [];

  const usageByChannel = new Map<WorkloadChannelId, UsageMeteringRecord[]>();
  for (const id of [
    "llm",
    "copilot",
    "agent",
    "agentic",
    "voice",
    "tts",
    "stt",
    "multimodal_mcp",
  ] as WorkloadChannelId[]) {
    usageByChannel.set(id, []);
  }
  for (const u of snapshot.usage) {
    const ch = classifyUsageRecordToWorkload(u, appNameById);
    usageByChannel.get(ch)?.push(u);
  }

  const voiceLiveItems = [
    ...(copilotModels?.realtime_voice_primary
      ? [
        {
          id: "copilot-rt-primary",
          name: copilotModels.realtime_voice_primary,
          provider: "openai",
          status: "copilot active",
          detail: `Copilot WebRTC Full-Duplex Voice (${snapshot.copilotCaps?.voices?.length ?? 8} voices)`,
        },
      ]
      : []),
    ...voiceModels.slice(0, 8).map((m) => ({
      id: m.entryId,
      name: m.modelId,
      provider: m.servingProvider,
      status: activeModelSet.has(`${m.servingProvider}/${m.modelId}`) ? "active" : "configured",
      detail: `Provider: ${m.servingProvider} · Realtime Audio`,
    })),
  ];

  const ttsLiveItems = [
    ...(copilotModels?.tts
      ? [
        {
          id: "copilot-tts-primary",
          name: copilotModels.tts,
          provider: "openai",
          status: "copilot active",
          detail: "Copilot /api/copilot/tts neural speech output",
        },
      ]
      : []),
    ...ttsModels.slice(0, 8).map((m) => ({
      id: m.entryId,
      name: m.modelId,
      provider: m.servingProvider,
      status: activeModelSet.has(`${m.servingProvider}/${m.modelId}`) ? "active" : "configured",
      detail: `Provider: ${m.servingProvider} · Speech Synthesis`,
    })),
  ];

  const sttLiveItems = [
    ...(copilotModels?.recorded_stt
      ? [
        {
          id: "copilot-stt-recorded",
          name: copilotModels.recorded_stt,
          provider: "openai",
          status: "copilot active",
          detail: "Copilot /api/copilot/transcribe",
        },
      ]
      : []),
    ...sttModels.slice(0, 8).map((m) => ({
      id: m.entryId,
      name: m.modelId,
      provider: m.servingProvider,
      status: activeModelSet.has(`${m.servingProvider}/${m.modelId}`) ? "active" : "configured",
      detail: `Provider: ${m.servingProvider} · Speech-to-Text`,
    })),
  ];

  const copilotItems = [
    ...snapshot.applications.map((a) => ({
      id: a.applicationId,
      name: a.name,
      provider: a.defaultRoutingProfile,
      status: a.status,
      detail: `Platform ${a.applicationId} · profile: ${a.defaultRoutingProfile}${a.monthlyBudgetUsd != null ? ` · $${a.monthlyBudgetUsd}/mo` : ""
        }`,
    })),
    ...copilotSpecialists.map((s) => ({
      id: `copilot-agent-${s.id}`,
      name: s.name,
      provider: "routellm-copilot",
      status: "online",
      detail: s.description ?? "Multimodal Supervisor Specialist Agent",
    })),
  ];

  const llmUsage = usageByChannel.get("llm") ?? [];
  const copilotUsage = usageByChannel.get("copilot") ?? [];
  const agentUsage = usageByChannel.get("agent") ?? [];
  const voiceUsage = usageByChannel.get("voice") ?? [];
  const ttsUsage = usageByChannel.get("tts") ?? [];
  const sttUsage = usageByChannel.get("stt") ?? [];
  const mmUsage = usageByChannel.get("multimodal_mcp") ?? [];

  const totalTokensFor = (list: UsageMeteringRecord[]) =>
    list.reduce((acc, r) => acc + (r.totalTokens || 0), 0);

  return [
    {
      id: "llm",
      title: "Active LLM Models",
      shortLabel: "LLMs",
      subtitle: "Chat · Reasoning · Responses API",
      color: "#2563eb",
      gradientClass: "from-blue-600 to-blue-400",
      badgeClass:
        "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-400/30",
      activeAssetsCount: activeLlmModels.length,
      activeAssetsUnit: activeModelSet.size > 0 ? "active models" : "configured",
      routedRequestsCount: llmUsage.length,
      totalTokens: totalTokensFor(llmUsage),
      avgLatencyMs: avgLatency(llmUsage),
      liveItems: activeLlmModels.slice(0, 20).map((m) => ({
        id: m.entryId,
        name: `${m.servingProvider}/${m.modelId}`,
        provider: m.servingProvider,
        status: activeModelSet.has(`${m.servingProvider}/${m.modelId}`) ? "active" : "configured",
        detail: `Family: ${m.modelFamily} · Modalities: ${m.modalities.join(", ")}`,
      })),
      routedUsage: llmUsage,
      targetSection: "model-registry",
    },
    {
      id: "copilot",
      title: "Connected Platforms & Copilots",
      shortLabel: "Platforms",
      subtitle: "External Apps · Copilots · Specialists",
      color: "#dc2626",
      gradientClass: "from-red-600 to-rose-500",
      badgeClass:
        "bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-400/30",
      activeAssetsCount: copilotItems.length,
      activeAssetsUnit: "platforms",
      routedRequestsCount: copilotUsage.length,
      totalTokens: totalTokensFor(copilotUsage),
      avgLatencyMs: avgLatency(copilotUsage),
      liveItems: copilotItems,
      routedUsage: copilotUsage,
      targetSection: "applications",
    },
    {
      id: "agent",
      title: "AI Agents",
      shortLabel: "Agents",
      subtitle: "Identity-Scoped Autonomous Agents",
      color: "#eab308",
      gradientClass: "from-yellow-500 to-amber-500",
      badgeClass:
        "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-400/30",
      activeAssetsCount: snapshot.agents.length,
      activeAssetsUnit: "agents",
      routedRequestsCount: agentUsage.length,
      totalTokens: totalTokensFor(agentUsage),
      avgLatencyMs: avgLatency(agentUsage),
      liveItems: snapshot.agents.map((a) => ({
        id: a.agentId,
        name: a.name,
        provider: a.routingProfile,
        status: a.status,
        detail: `${a.preferredModelOrAlias || "auto"} · profile: ${a.routingProfile}`,
      })),
      routedUsage: agentUsage,
      targetSection: "agents",
    },
    {
      id: "agentic",
      title: "Agentic Pipelines",
      shortLabel: "Agentic",
      subtitle: "Multi-Step · Consensus · HITL",
      color: "#2563eb",
      gradientClass: "from-blue-600 to-indigo-500",
      badgeClass:
        "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-400/30",
      activeAssetsCount: snapshot.pipelines.length,
      activeAssetsUnit: "pipelines",
      routedRequestsCount: snapshot.pipelineExecutions.length,
      totalTokens: 0,
      avgLatencyMs: null,
      liveItems: [
        ...snapshot.pipelines.map((p) => ({
          id: p.pipelineId,
          name: p.name,
          provider: p.topology,
          status: "ready",
          detail: `Topology: ${p.topology} · ${p.steps.length} orchestrated steps`,
        })),
        ...snapshot.pipelineExecutions.slice(0, 8).map((ex) => {
          const totalMs = Math.round(
            ex.stepResults.reduce((acc, s) => acc + (s.latencyMs || 0), 0)
          );
          return {
            id: ex.executionId,
            name: ex.pipelineName || `Run ${ex.executionId.slice(0, 12)}`,
            provider: ex.topology,
            status: ex.status,
            detail: `${ex.stepResults.length} steps · ${totalMs} ms · ${ex.totalTokens} tok`,
          };
        }),
      ],
      routedUsage: [],
      targetSection: "pipelines",
    },
    {
      id: "voice",
      title: "Voice Agents",
      shortLabel: "Voice",
      subtitle: "WebRTC Full-Duplex Realtime Audio",
      color: "#dc2626",
      gradientClass: "from-red-600 to-red-400",
      badgeClass:
        "bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-400/30",
      activeAssetsCount: voiceLiveItems.length,
      activeAssetsUnit: "voice engines",
      routedRequestsCount: voiceUsage.length,
      totalTokens: totalTokensFor(voiceUsage),
      avgLatencyMs: avgLatency(voiceUsage),
      liveItems: voiceLiveItems,
      routedUsage: voiceUsage,
      targetSection: "multimodal-engine",
    },
    {
      id: "tts",
      title: "TTS · Text-to-Speech",
      shortLabel: "TTS",
      subtitle: "Neural Speech Synthesis & Streaming",
      color: "#eab308",
      gradientClass: "from-yellow-500 to-orange-500",
      badgeClass:
        "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-400/30",
      activeAssetsCount: ttsLiveItems.length,
      activeAssetsUnit: "tts models",
      routedRequestsCount: ttsUsage.length,
      totalTokens: totalTokensFor(ttsUsage),
      avgLatencyMs: avgLatency(ttsUsage),
      liveItems: ttsLiveItems,
      routedUsage: ttsUsage,
      targetSection: "multimodal-engine",
    },
    {
      id: "stt",
      title: "STT · Speech-to-Text",
      shortLabel: "STT",
      subtitle: "Whisper & Realtime Transcription",
      color: "#2563eb",
      gradientClass: "from-blue-600 to-sky-500",
      badgeClass:
        "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-400/30",
      activeAssetsCount: sttLiveItems.length,
      activeAssetsUnit: "stt models",
      routedRequestsCount: sttUsage.length,
      totalTokens: totalTokensFor(sttUsage),
      avgLatencyMs: avgLatency(sttUsage),
      liveItems: sttLiveItems,
      routedUsage: sttUsage,
      targetSection: "multimodal-engine",
    },
    {
      id: "multimodal_mcp",
      title: "Vision · Vector · MCP",
      shortLabel: "Vision & MCP",
      subtitle: "Multimodal, Embeddings & MCP Tools",
      color: "#dc2626",
      gradientClass: "from-rose-600 to-red-500",
      badgeClass:
        "bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-400/30",
      activeAssetsCount: mmModels.length + snapshot.mcpServers.length,
      activeAssetsUnit: "tools & models",
      routedRequestsCount: mmUsage.length,
      totalTokens: totalTokensFor(mmUsage),
      avgLatencyMs: avgLatency(mmUsage),
      liveItems: [
        ...snapshot.mcpServers.map((s) => ({
          id: s.serverId,
          name: `MCP: ${s.name}`,
          provider: s.transport,
          status: s.enabled ? "armed" : "paused",
          detail: `${s.discoveredTools.length} tools · ${s.endpointUrl}`,
        })),
        ...mmModels.slice(0, 12).map((m) => ({
          id: m.entryId,
          name: `${m.servingProvider}/${m.modelId}`,
          provider: m.servingProvider,
          status: activeModelSet.has(`${m.servingProvider}/${m.modelId}`) ? "active" : "configured",
          detail: `Modalities: ${m.modalities.join(", ")}`,
        })),
      ],
      routedUsage: mmUsage,
      targetSection: "agents",
    },
  ];
}

export function buildProviderDistribution(
  usage: UsageMeteringRecord[],
  models: ModelRegistryEntry[]
): { mode: "traffic" | "catalog"; data: ChartDatum[] } {
  const analytics = computeTrafficShareAnalytics(usage);
  if (analytics.providers.length > 0) {
    return {
      mode: "traffic",
      data: analytics.providers.map((p, idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        return {
          id: p.provider,
          label: p.displayName,
          sublabel: `${p.totalTokens.toLocaleString()} tok${p.costUsd != null ? ` · $${p.costUsd.toFixed(4)}` : ""
            }`,
          value: p.requests,
          requests: p.requests,
          inputTokens: p.inputTokens,
          outputTokens: p.outputTokens,
          totalTokens: p.totalTokens,
          costUsd: p.costUsd,
          avgLatencyMs: p.avgLatencyMs,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
          badge: p.provider,
        };
      }),
    };
  }

  const modelCounts = new Map<string, number>();
  for (const m of models.filter((x) => x.enabled)) {
    modelCounts.set(m.servingProvider, (modelCounts.get(m.servingProvider) ?? 0) + 1);
  }
  return {
    mode: "catalog",
    data: Array.from(modelCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([prov, count], idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        return {
          id: prov,
          label: getProviderPalette(prov, idx).label,
          sublabel: "configured models",
          value: count,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
          badge: prov,
        };
      }),
  };
}

export function buildModelPerformanceBars(
  usage: UsageMeteringRecord[],
  telemetry: ProviderModelTelemetrySummary[],
  metric: "latency" | "tokens" | "requests" | "cost"
): ChartDatum[] {
  const analytics = computeTrafficShareAnalytics(usage);

  if (analytics.models.length > 0) {
    return analytics.models
      .map((m, idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        const value =
          metric === "latency"
            ? (m.avgLatencyMs ?? 0)
            : metric === "tokens"
              ? m.totalTokens
              : metric === "cost"
                ? Number(((m.costUsd ?? 0) * 10000).toFixed(2))
                : m.requests;
        return {
          id: m.key,
          label: m.modelId,
          sublabel: `${m.provider} · ${m.requests} req · ${m.totalTokens.toLocaleString()} tok${m.costUsd != null ? ` · $${m.costUsd.toFixed(4)}` : ""
            }`,
          value,
          requests: m.requests,
          inputTokens: m.inputTokens,
          outputTokens: m.outputTokens,
          totalTokens: m.totalTokens,
          costUsd: m.costUsd,
          avgLatencyMs: m.avgLatencyMs,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }

  if (telemetry.length > 0) {
    return telemetry.slice(0, 8).map((t, idx) => {
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      const val =
        metric === "latency"
          ? Math.round(t.avgLatencyMs)
          : metric === "requests"
            ? t.sampleCount
            : Math.round((t.avgTps ?? 0) * 10);
      return {
        id: `${t.servingProvider}/${t.modelId}`,
        label: t.modelId,
        sublabel: `${t.servingProvider} · ${(t.successRate * 100).toFixed(0)}% ok`,
        value: val,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });
  }

  return [];
}

export interface ProviderConnectionLinkage {
  connectionId: string;
  isServing: boolean;
  routedRequestsCount: number;
  routedTokens: number;
  livePlatforms: Array<{ id: string; name: string; requests: number }>;
  authorizedPlatforms: Array<{ id: string; name: string }>;
  boundApiKeys: Array<{ keyId: string; label: string; keyPrefix: string }>;
  boundAgents: Array<{ agentId: string; name: string }>;
  activeModels: Array<{ modelId: string; requests: number }>;
  upstreamSummary: string;
  connectionSummary: string;
  errorSummary?: string | null;
}

/**
 * Resolves exactly what a tenant provider connection is connecting to:
 * upstream endpoint/key identity + incoming platforms, virtual API keys,
 * agents, and active models routing through that specific connectionId.
 */
export function buildProviderConnectionLinks(
  provider: ProviderConnectionRecord,
  ctx: {
    applications?: ApplicationRecord[];
    apiKeys?: ApiKeyRecord[];
    agents?: AgentRecord[];
    usage?: UsageMeteringRecord[];
  }
): ProviderConnectionLinkage {
  const applications = ctx.applications ?? [];
  const apiKeys = ctx.apiKeys ?? [];
  const agents = ctx.agents ?? [];
  const usage = ctx.usage ?? [];

  const appById = new Map(applications.map((a) => [a.applicationId, a]));
  const isServing = provider.enabled && provider.healthStatus !== "unhealthy";

  // 1. Exact usage records routed through THIS connectionId
  const connUsage = usage.filter((u) => u.connectionId === provider.connectionId);
  const platformReqCounts = new Map<string, { id: string; name: string; requests: number }>();
  const modelReqCounts = new Map<string, number>();
  const liveAgentIds = new Set<string>();
  let routedTokens = 0;

  for (const u of connUsage) {
    routedTokens += u.totalTokens || 0;
    const pId = u.applicationId || "__console__";
    const pName = u.applicationId
      ? (appById.get(u.applicationId)?.name ?? u.applicationId)
      : "RouteLLM Console / Playground";
    const cur = platformReqCounts.get(pId) ?? { id: pId, name: pName, requests: 0 };
    cur.requests += 1;
    platformReqCounts.set(pId, cur);

    modelReqCounts.set(u.modelId, (modelReqCounts.get(u.modelId) ?? 0) + 1);
    if (u.agentId) liveAgentIds.add(u.agentId);
  }

  const livePlatforms = Array.from(platformReqCounts.values()).sort(
    (a, b) => b.requests - a.requests
  );
  const activeModels = Array.from(modelReqCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([modelId, requests]) => ({ modelId, requests }));

  // 2. Active virtual keys & platforms authorized to route through this connection
  const ownerAppId = provider.applicationId || null;
  const ownerApp = ownerAppId ? appById.get(ownerAppId) ?? null : null;
  const ownerAppLabel = ownerApp?.name ?? provider.applicationName ?? ownerAppId;

  const boundApiKeys = isServing
    ? apiKeys
      .filter(
        (k) =>
          k.status === "active" &&
          (k.allowedProviders.length === 0 ||
            k.allowedProviders.includes(provider.servingProvider)) &&
          (!ownerAppId || (k.applicationIds ?? []).includes(ownerAppId))
      )
      .map((k) => ({
        keyId: k.keyId,
        label: k.label,
        keyPrefix: k.keyPrefix,
      }))
    : [];

  const livePlatformIds = new Set(livePlatforms.map((p) => p.id));
  const authorizedPlatforms = isServing
    ? ownerAppId
      ? ownerApp && ownerApp.status === "active" && !livePlatformIds.has(ownerApp.applicationId)
        ? [{ id: ownerApp.applicationId, name: ownerApp.name }]
        : []
      : applications
        .filter((a) => a.status === "active" && !livePlatformIds.has(a.applicationId))
        .map((a) => ({ id: a.applicationId, name: a.name }))
    : [];

  // 3. Agents linked via live usage or configured default/preferred provider
  const boundAgents = isServing
    ? agents
      .filter(
        (ag) =>
          liveAgentIds.has(ag.agentId) ||
          (!ownerAppId && ag.status === "active")
      )
      .map((ag) => ({ agentId: ag.agentId, name: ag.name }))
    : agents
      .filter((ag) => liveAgentIds.has(ag.agentId))
      .map((ag) => ({ agentId: ag.agentId, name: ag.name }));

  const upstreamSummary = `${provider.baseUrl} · key ${provider.maskedKey || "none"} · ${provider.discoveredModelsCount} discovered models`;

  let connectionSummary: string;
  if (!provider.enabled) {
    connectionSummary = "Disabled — skipped by router (0 platforms connected)";
  } else if (provider.healthStatus === "unhealthy") {
    connectionSummary =
      connUsage.length > 0
        ? `Unhealthy — ${connUsage.length} historical req, currently bypassed by router`
        : "Unhealthy — 0 platforms or requests connected (safe to fix key or remove)";
  } else if (ownerAppId) {
    const ownerReqs = platformReqCounts.get(ownerAppId)?.requests ?? 0;
    connectionSummary =
      ownerReqs > 0
        ? `Dedicated exclusively to ${ownerAppLabel} (${ownerReqs} live req · never shared)`
        : `Dedicated exclusively to ${ownerAppLabel} (ready · never shared with other apps)`;
  } else if (livePlatforms.length > 0) {
    const names = livePlatforms
      .slice(0, 3)
      .map((p) => `${p.name} (${p.requests} req)`)
      .join(", ");
    connectionSummary = `Serving live traffic from ${names}${authorizedPlatforms.length > 0 ? ` + ${authorizedPlatforms.length} ready platform(s)` : ""
      }`;
  } else if (authorizedPlatforms.length > 0 || boundApiKeys.length > 0) {
    const readyNames = authorizedPlatforms
      .slice(0, 3)
      .map((p) => p.name)
      .join(", ");
    connectionSummary = readyNames
      ? `Connected & ready for ${readyNames}${boundApiKeys.length > 0 ? ` (${boundApiKeys.length} active key${boundApiKeys.length === 1 ? "" : "s"})` : ""
      }`
      : `Connected & ready for ${boundApiKeys.length} active virtual key(s)`;
  } else {
    connectionSummary = "Healthy upstream endpoint · awaiting connected platform traffic";
  }

  return {
    connectionId: provider.connectionId,
    isServing,
    routedRequestsCount: connUsage.length,
    routedTokens,
    livePlatforms,
    authorizedPlatforms,
    boundApiKeys,
    boundAgents,
    activeModels,
    upstreamSummary,
    connectionSummary,
    errorSummary: provider.lastError ?? null,
  };
}

export function buildModelShareDonut(usage: UsageMeteringRecord[]): ChartDatum[] {
  const analytics = computeTrafficShareAnalytics(usage);
  return analytics.models.slice(0, 7).map((m, idx) => {
    const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
    return {
      id: m.key,
      label: m.modelId,
      sublabel: `${m.provider} · ${m.totalTokens.toLocaleString()} tok${m.costUsd != null ? ` · $${m.costUsd.toFixed(4)}` : ""
        }`,
      value: m.requests,
      requests: m.requests,
      inputTokens: m.inputTokens,
      outputTokens: m.outputTokens,
      totalTokens: m.totalTokens,
      costUsd: m.costUsd,
      avgLatencyMs: m.avgLatencyMs,
      color: pal.hex,
      gradientTo: pal.to,
      depthColor: pal.depth,
    };
  });
}
