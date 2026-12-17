import { DeepDiveContent, DeepDiveItem, DeepDiveTag } from "@/components/DeepDiveDrawer";
import {
  ChartDatum,
  enrichUsageWithTraces,
  formatUsdCost,
  resolveRecordAppScopeId,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";

/**
 * High-contrast 10-color jewel-tone 3D palette for real-time Load Balancer & Gateway Pie/Bar charts.
 */
export const VIBRANT_GATEWAY_PALETTE: ReadonlyArray<{
  hex: string;
  to: string;
  depth: string;
}> = [
  { hex: "#2563eb", to: "#60a5fa", depth: "#1d4ed8" }, // Electric Blue
  { hex: "#10b981", to: "#34d399", depth: "#047857" }, // Emerald
  { hex: "#7c3aed", to: "#a78bfa", depth: "#5b21b6" }, // Vivid Violet
  { hex: "#f59e0b", to: "#fbbf24", depth: "#b45309" }, // Amber Gold
  { hex: "#f43f5e", to: "#fb7185", depth: "#be123c" }, // Coral Rose
  { hex: "#06b6d4", to: "#22d3ee", depth: "#0e7490" }, // Bright Cyan
  { hex: "#ec4899", to: "#f472b6", depth: "#be185d" }, // Magenta Pink
  { hex: "#4f46e5", to: "#818cf8", depth: "#3730a3" }, // Indigo
  { hex: "#14b8a6", to: "#2dd4bf", depth: "#0f766e" }, // Teal
  { hex: "#f97316", to: "#fb923c", depth: "#c2410c" }, // Vibrant Orange
];

export function getVibrantGatewayColor(index: number) {
  return VIBRANT_GATEWAY_PALETTE[Math.abs(index) % VIBRANT_GATEWAY_PALETTE.length];
}
import {
  ApiKeyRecord,
  ApplicationRecord,
  BudgetRecord,
  CircuitBreakerSnapshot,
  ProviderConnectionRecord,
  RequestTraceRecord,
  RoutingPolicyRecord,
  SemanticCacheStats,
  UsageMeteringRecord,
} from "@/lib/types";

export type GatewaySubsystemId =
  | "load_balancer"
  | "circuit_breakers"
  | "routing_engine"
  | "protocol_translation"
  | "guardrails"
  | "semantic_cache";

export interface EndpointActiveModelStat {
  modelId: string;
  modelKey: string;
  requests: number;
  sharePct: number;
  avgLatencyMs: number | null;
  lastUsedAt: string;
}

export interface GatewayActiveModelMetric {
  modelKey: string;
  servingProvider: string;
  modelId: string;
  requests: number;
  loadSharePct: number;
  succeeded: number;
  failed: number;
  successRatePct: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
  avgLatencyMs: number | null;
  autoCount: number;
  directCount: number;
  routingMode: "auto" | "direct" | "mixed";
  gatewayEndpoints: string[];
  loadBalancerTargets: Array<{
    connectionId: string;
    name: string;
    requests: number;
    poolState: LoadBalancerEndpointMetric["poolState"];
  }>;
  sourceApps: Array<{ name: string; requests: number }>;
  circuitState: "healthy" | "degraded" | "open" | "half_open";
  lastUsedAt: string;
  isRecentLive: boolean;
  color: string;
}

export interface LoadBalancerEndpointMetric {
  connectionId: string;
  name: string;
  servingProvider: string;
  baseUrl: string;
  maskedKey?: string | null;
  priority: number;
  weightPct: number;
  enabled: boolean;
  healthStatus: ProviderConnectionRecord["healthStatus"];
  circuitState: "healthy" | "degraded" | "open" | "half_open";
  poolState: "serving" | "standby" | "degraded" | "bypassed" | "disabled";
  requests: number;
  loadSharePct: number;
  succeeded: number;
  failed: number;
  successRatePct: number | null;
  avgLatencyMs: number | null;
  totalTokens: number;
  costUsd: number | null;
  discoveredModelsCount: number;
  activeModels: string[];
  activeModelStats: EndpointActiveModelStat[];
  lastError?: string | null;
  color: string;
}

export interface GatewayActionTapeItem {
  requestId: string;
  createdAt: string;
  sourceLabel: string;
  authBadge: string;
  analysisBadge: string;
  routingBadge: string;
  loadBalancerTarget: string;
  endpoint: string;
  stream: boolean;
  protocolNote?: string | null;
  modelKey: string;
  status: string;
  latencyMs: number;
  ttftMs?: number | null;
  totalTokens: number;
  costUsd: number | null;
  hadFailover: boolean;
  hadCascade: boolean;
  errorMessage?: string | null;
}

export interface GatewayOperationsSnapshot {
  totalRequests: number;
  loadBalancer: {
    algorithm: string;
    enabled: boolean;
    activeEndpointsCount: number;
    bypassedEndpointsCount: number;
    totalEndpointsCount: number;
    requestsLast5m: number;
    requestsLast60m: number;
    p50LatencyMs: number | null;
    p95LatencyMs: number | null;
    avgTtftMs: number | null;
    endpoints: LoadBalancerEndpointMetric[];
  };
  circuitBreaker: {
    healthyCircuits: number;
    degradedCircuits: number;
    openCircuits: number;
    halfOpenCircuits: number;
    totalTrackedCircuits: number;
    failoverRecoveries: number;
    cascadeEscalations: number;
    bypassedEndpointsCount: number;
    snapshots: CircuitBreakerSnapshot[];
  };
  routingEngine: {
    autoCount: number;
    directCount: number;
    autoSharePct: number;
    avgCandidatesScored: number;
    totalExcludedByPolicy: number;
    strategyCounts: Record<string, number>;
    privacyLockEnabled: boolean;
    piiFlaggedCount: number;
    activePoliciesCount: number;
  };
  protocolTranslation: {
    chatCount: number;
    responsesCount: number;
    embeddingsCount: number;
    streamingCount: number;
    syncCount: number;
    maxCompletionTokenAdaptations: number;
    endpointBreakdown: Array<{ endpoint: string; count: number; pct: number }>;
  };
  guardrails: {
    apiKeyAuthCount: number;
    firebaseAuthCount: number;
    activeVirtualKeysCount: number;
    rateLimitedOrBlockedCount: number;
    minRpmCap: number | null;
    maxRpmCap: number | null;
    budgetsCount: number;
    totalBudgetLimitUsd: number;
    totalBudgetSpentUsd: number;
    budgetUtilizationPct: number | null;
  };
  semanticCache: {
    entriesCount: number;
    cacheHits: number;
    cacheMisses: number;
    hitRatePct: number | null;
  };
  activeModels: GatewayActiveModelMetric[];
  recentActions: GatewayActionTapeItem[];
}

export interface GatewayOperationsInput {
  providers: ProviderConnectionRecord[];
  usage: UsageMeteringRecord[];
  requestTraces: RequestTraceRecord[];
  applications: ApplicationRecord[];
  apiKeys: ApiKeyRecord[];
  routingPolicies?: RoutingPolicyRecord[];
  circuits?: CircuitBreakerSnapshot[];
  budgets?: BudgetRecord[];
  cacheStats?: SemanticCacheStats | null;
  nowMs?: number;
}

const MAX_COMPLETION_TOKEN_PREFIXES = [
  "gpt-5",
  "gpt-6",
  "o1",
  "o3",
  "o4",
  "chatgpt-",
  "chat-latest",
];

function requiresMaxCompletionTokenTranslation(servingProvider: string, modelId: string): boolean {
  if (servingProvider.toLowerCase() !== "openai") return false;
  const lower = modelId.trim().toLowerCase();
  return (
    MAX_COMPLETION_TOKEN_PREFIXES.some((p) => lower.startsWith(p)) ||
    lower.includes("-chat-latest")
  );
}

function percentile(sorted: number[], pct: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * pct)));
  return Math.round(sorted[idx]);
}

/**
 * Computes real-time operational telemetry for all RouteLLM AI Gateway engines:
 * Load Balancer pool & share, Circuit Breakers & failover, Routing Strategy Engine,
 * Unified Protocol Translator, Auth/Rate/Budget Guardrails, Semantic Cache, and live action tape.
 * 100% authoritative Firestore & live Gateway telemetry — zero fabricated values.
 */
export function computeGatewayOperationsSnapshot(
  input: GatewayOperationsInput
): GatewayOperationsSnapshot {
  const {
    providers,
    usage,
    requestTraces,
    applications,
    apiKeys,
    routingPolicies = [],
    circuits = [],
    budgets = [],
    cacheStats = null,
    nowMs = Date.now(),
  } = input;

  const reconciled = enrichUsageWithTraces(usage, requestTraces);
  const traceByReqId = new Map(requestTraces.map((tr) => [tr.requestId, tr]));
  const appNameById = new Map(applications.map((a) => [a.applicationId, a.name]));
  const providerById = new Map(providers.map((p) => [p.connectionId, p]));

  // 1. Load Balancer & Endpoint Pool Telemetry
  const activePolicies = routingPolicies.filter((p) => p.enabled);
  const defaultPolicy = activePolicies.find((p) => p.isDefault) ?? activePolicies[0] ?? null;
  const lbEnabled = defaultPolicy ? defaultPolicy.enableLoadBalancing !== false : true;

  const healthyEnabledProviders = providers.filter(
    (p) => p.enabled && p.healthStatus !== "unhealthy"
  );
  const totalHealthyPriority = healthyEnabledProviders.reduce(
    (acc, p) => acc + Math.max(1, p.priority || 100),
    0
  );

  // Index worst circuit state per connectionId and per modelKey
  const circuitRank: Record<string, number> = {
    healthy: 0,
    half_open: 1,
    degraded: 2,
    open: 3,
  };
  const worstCircuitByConn = new Map<string, "healthy" | "degraded" | "open" | "half_open">();
  const worstCircuitByModel = new Map<string, "healthy" | "degraded" | "open" | "half_open">();
  for (const c of circuits) {
    const cur = worstCircuitByConn.get(c.connectionId);
    if (!cur || circuitRank[c.state] > circuitRank[cur]) {
      worstCircuitByConn.set(c.connectionId, c.state);
    }
    const mKey = `${c.servingProvider}/${c.modelId}`;
    const mCur = worstCircuitByModel.get(mKey);
    if (!mCur || circuitRank[c.state] > circuitRank[mCur]) {
      worstCircuitByModel.set(mKey, c.state);
    }
  }

  // Group reconciled usage by connectionId (fallback to primary healthy provider of same servingProvider if legacy doc omitted connectionId)
  const connStats = new Map<
    string,
    {
      requests: number;
      succeeded: number;
      failed: number;
      latSum: number;
      latCount: number;
      tokens: number;
      costSum: number;
      costCount: number;
      models: Set<string>;
      modelCounts: Map<
        string,
        {
          modelId: string;
          modelKey: string;
          requests: number;
          latSum: number;
          latCount: number;
          lastUsedAt: string;
        }
      >;
    }
  >();

  // Real-time per-model aggregation across Load Balancers & Gateways
  const modelAgg = new Map<
    string,
    {
      modelKey: string;
      servingProvider: string;
      modelId: string;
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
      autoCount: number;
      directCount: number;
      gatewayEndpoints: Set<string>;
      connCounts: Map<string, number>;
      appCounts: Map<string, number>;
      lastUsedAt: string;
    }
  >();

  let requestsLast5m = 0;
  let requestsLast60m = 0;
  const latencies: number[] = [];
  const ttfts: number[] = [];

  for (const u of reconciled) {
    const ts = Date.parse(u.createdAt);
    if (Number.isFinite(ts)) {
      const ageMs = nowMs - ts;
      if (ageMs >= -60_000 && ageMs <= 5 * 60_000) requestsLast5m += 1;
      if (ageMs >= -60_000 && ageMs <= 60 * 60_000) requestsLast60m += 1;
    }
    if (Number.isFinite(u.latencyMs) && u.latencyMs > 0) {
      latencies.push(u.latencyMs);
    }
    const tr = traceByReqId.get(u.requestId);
    if (tr?.ttftMs != null && Number.isFinite(tr.ttftMs) && tr.ttftMs > 0) {
      ttfts.push(tr.ttftMs);
    }

    let cid = u.connectionId || tr?.connectionId || "";
    if (!cid || !providerById.has(cid)) {
      const fallbackConn =
        providers.find(
          (p) => p.servingProvider === u.servingProvider && p.enabled && p.healthStatus === "healthy"
        ) ?? providers.find((p) => p.servingProvider === u.servingProvider);
      if (fallbackConn) cid = fallbackConn.connectionId;
    }

    const modelId = tr?.resolvedModelId || u.modelId;
    const modelKey = `${u.servingProvider}/${modelId}`;
    const cost = resolveRecordCostUsd(u);

    // Update per-model live gateway & load balancer aggregation
    const mEntry = modelAgg.get(modelKey) ?? {
      modelKey,
      servingProvider: u.servingProvider,
      modelId,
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
      autoCount: 0,
      directCount: 0,
      gatewayEndpoints: new Set<string>(),
      connCounts: new Map<string, number>(),
      appCounts: new Map<string, number>(),
      lastUsedAt: u.createdAt,
    };
    mEntry.requests += 1;
    if (u.status === "succeeded") mEntry.succeeded += 1;
    else mEntry.failed += 1;
    mEntry.inputTokens += u.inputTokens || 0;
    mEntry.outputTokens += u.outputTokens || 0;
    mEntry.totalTokens += u.totalTokens || 0;
    if (cost != null && Number.isFinite(cost)) {
      mEntry.costSum += cost;
      mEntry.costCount += 1;
    }
    if (Number.isFinite(u.latencyMs) && u.latencyMs > 0) {
      mEntry.latSum += u.latencyMs;
      mEntry.latCount += 1;
    }
    if (tr?.routingDecision?.mode === "auto") mEntry.autoCount += 1;
    else mEntry.directCount += 1;

    const gwEndpoint =
      tr?.endpoint ||
      (modelId.toLowerCase().includes("embed") ? "/v1/embeddings" : "/v1/chat/completions");
    mEntry.gatewayEndpoints.add(gwEndpoint);
    if (cid) {
      mEntry.connCounts.set(cid, (mEntry.connCounts.get(cid) ?? 0) + 1);
    }
    const resolvedScope = resolveRecordAppScopeId(u, applications, apiKeys);
    const appLabel =
      appNameById.get(resolvedScope) ??
      (resolvedScope === "__api_key_unscoped__"
        ? "External API Key"
        : "Console / Playground");
    mEntry.appCounts.set(appLabel, (mEntry.appCounts.get(appLabel) ?? 0) + 1);
    if (u.createdAt > mEntry.lastUsedAt) {
      mEntry.lastUsedAt = u.createdAt;
    }
    modelAgg.set(modelKey, mEntry);

    if (!cid) continue;

    const bucket = connStats.get(cid) ?? {
      requests: 0,
      succeeded: 0,
      failed: 0,
      latSum: 0,
      latCount: 0,
      tokens: 0,
      costSum: 0,
      costCount: 0,
      models: new Set<string>(),
      modelCounts: new Map(),
    };
    bucket.requests += 1;
    if (u.status === "succeeded") bucket.succeeded += 1;
    else bucket.failed += 1;
    if (Number.isFinite(u.latencyMs) && u.latencyMs > 0) {
      bucket.latSum += u.latencyMs;
      bucket.latCount += 1;
    }
    bucket.tokens += u.totalTokens || 0;
    if (cost != null && Number.isFinite(cost)) {
      bucket.costSum += cost;
      bucket.costCount += 1;
    }
    bucket.models.add(modelId);
    const mc = bucket.modelCounts.get(modelId) ?? {
      modelId,
      modelKey,
      requests: 0,
      latSum: 0,
      latCount: 0,
      lastUsedAt: u.createdAt,
    };
    mc.requests += 1;
    if (Number.isFinite(u.latencyMs) && u.latencyMs > 0) {
      mc.latSum += u.latencyMs;
      mc.latCount += 1;
    }
    if (u.createdAt > mc.lastUsedAt) mc.lastUsedAt = u.createdAt;
    bucket.modelCounts.set(modelId, mc);
    connStats.set(cid, bucket);
  }

  latencies.sort((a, b) => a - b);
  const totalRoutedToEndpoints = Array.from(connStats.values()).reduce(
    (acc, b) => acc + b.requests,
    0
  );

  const endpoints: LoadBalancerEndpointMetric[] = providers
    .map((p, idx) => {
      const st = connStats.get(p.connectionId);
      const cState = worstCircuitByConn.get(p.connectionId) ??
        (p.healthStatus === "unhealthy"
          ? "open"
          : p.healthStatus === "degraded"
            ? "degraded"
            : "healthy");
      let poolState: LoadBalancerEndpointMetric["poolState"];
      if (!p.enabled) poolState = "disabled";
      else if (p.healthStatus === "unhealthy" || cState === "open") poolState = "bypassed";
      else if (p.healthStatus === "degraded" || cState === "degraded") poolState = "degraded";
      else if ((st?.requests ?? 0) > 0) poolState = "serving";
      else poolState = "standby";

      const isActiveInPool = p.enabled && p.healthStatus !== "unhealthy" && cState !== "open";
      const weightPct =
        isActiveInPool && totalHealthyPriority > 0
          ? Number((((Math.max(1, p.priority || 100)) / totalHealthyPriority) * 100).toFixed(1))
          : 0;
      const reqs = st?.requests ?? 0;
      const loadSharePct =
        totalRoutedToEndpoints > 0 ? Number(((reqs / totalRoutedToEndpoints) * 100).toFixed(1)) : 0;

      return {
        connectionId: p.connectionId,
        name: p.name,
        servingProvider: p.servingProvider,
        baseUrl: p.baseUrl,
        maskedKey: p.maskedKey,
        priority: p.priority,
        weightPct,
        enabled: p.enabled,
        healthStatus: p.healthStatus,
        circuitState: cState,
        poolState,
        requests: reqs,
        loadSharePct,
        succeeded: st?.succeeded ?? 0,
        failed: st?.failed ?? 0,
        successRatePct: reqs > 0 ? Number((((st?.succeeded ?? 0) / reqs) * 100).toFixed(1)) : null,
        avgLatencyMs:
          st && st.latCount > 0
            ? Math.round(st.latSum / st.latCount)
            : p.lastLatencyMs != null
              ? Math.round(p.lastLatencyMs)
              : null,
        totalTokens: st?.tokens ?? 0,
        costUsd: st && st.costCount > 0 ? st.costSum : null,
        discoveredModelsCount: p.discoveredModelsCount,
        activeModels: Array.from(st?.models ?? []),
        activeModelStats: Array.from(st?.modelCounts.values() ?? [])
          .sort((a, b) => b.requests - a.requests || b.lastUsedAt.localeCompare(a.lastUsedAt))
          .map((mc) => ({
            modelId: mc.modelId,
            modelKey: mc.modelKey,
            requests: mc.requests,
            sharePct: reqs > 0 ? Number(((mc.requests / reqs) * 100).toFixed(1)) : 0,
            avgLatencyMs: mc.latCount > 0 ? Math.round(mc.latSum / mc.latCount) : null,
            lastUsedAt: mc.lastUsedAt,
          })),
        lastError: p.lastError,
        color: getVibrantGatewayColor(idx).hex,
      };
    })
    .sort((a, b) => {
      const rank = { serving: 0, degraded: 1, standby: 2, bypassed: 3, disabled: 4 };
      return rank[a.poolState] - rank[b.poolState] || b.requests - a.requests;
    });

  const endpointById = new Map(endpoints.map((e) => [e.connectionId, e]));
  const totalModelReqs = reconciled.length;
  const activeModels: GatewayActiveModelMetric[] = Array.from(modelAgg.values())
    .sort((a, b) => b.requests - a.requests || b.lastUsedAt.localeCompare(a.lastUsedAt))
    .map((m, idx) => {
      const lastTs = Date.parse(m.lastUsedAt);
      const isRecentLive =
        Number.isFinite(lastTs) && nowMs - lastTs >= -60_000 && nowMs - lastTs <= 15 * 60_000;
      const routingMode: GatewayActiveModelMetric["routingMode"] =
        m.autoCount > 0 && m.directCount > 0
          ? "mixed"
          : m.autoCount > 0
            ? "auto"
            : "direct";
      const loadBalancerTargets = Array.from(m.connCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([connectionId, requests]) => {
          const ep = endpointById.get(connectionId);
          return {
            connectionId,
            name: ep?.name ?? connectionId.slice(0, 12),
            requests,
            poolState: ep?.poolState ?? "serving",
          };
        });
      const sourceApps = Array.from(m.appCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name, requests]) => ({ name, requests }));

      return {
        modelKey: m.modelKey,
        servingProvider: m.servingProvider,
        modelId: m.modelId,
        requests: m.requests,
        loadSharePct:
          totalModelReqs > 0 ? Number(((m.requests / totalModelReqs) * 100).toFixed(1)) : 0,
        succeeded: m.succeeded,
        failed: m.failed,
        successRatePct: m.requests > 0 ? Number(((m.succeeded / m.requests) * 100).toFixed(1)) : 0,
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        totalTokens: m.totalTokens,
        costUsd: m.costCount > 0 ? m.costSum : null,
        avgLatencyMs: m.latCount > 0 ? Math.round(m.latSum / m.latCount) : null,
        autoCount: m.autoCount,
        directCount: m.directCount,
        routingMode,
        gatewayEndpoints: Array.from(m.gatewayEndpoints),
        loadBalancerTargets,
        sourceApps,
        circuitState: worstCircuitByModel.get(m.modelKey) ?? "healthy",
        lastUsedAt: m.lastUsedAt,
        isRecentLive,
        color: getVibrantGatewayColor(idx).hex,
      };
    });

  const activeEndpointsCount = endpoints.filter(
    (e) => e.poolState === "serving" || e.poolState === "standby" || e.poolState === "degraded"
  ).length;
  const bypassedEndpointsCount = endpoints.filter((e) => e.poolState === "bypassed").length;

  // 2. Circuit Breakers & Auto-Failover
  let healthyCircuits = 0;
  let degradedCircuits = 0;
  let openCircuits = 0;
  let halfOpenCircuits = 0;
  for (const c of circuits) {
    if (c.state === "healthy") healthyCircuits += 1;
    else if (c.state === "degraded") degradedCircuits += 1;
    else if (c.state === "open") openCircuits += 1;
    else if (c.state === "half_open") halfOpenCircuits += 1;
  }
  const failoverRecoveries = requestTraces.reduce(
    (acc, tr) => acc + (tr.routingDecision?.fallbackEvents?.length ?? 0),
    0
  );
  const cascadeEscalations = requestTraces.reduce(
    (acc, tr) =>
      acc + (tr.routingDecision?.cascadeEvents?.filter((ce) => ce.escalated).length ?? 0),
    0
  );

  // 3. Intelligent Routing Engine (reconciled 1:1 across usage + trace records)
  let autoCount = 0;
  let directCount = 0;
  let candidatesSum = 0;
  let candidatesDecisions = 0;
  let totalExcludedByPolicy = 0;
  let piiFlaggedCount = 0;
  const strategyCounts: Record<string, number> = {};

  for (const u of reconciled) {
    const tr = traceByReqId.get(u.requestId);
    const rd = tr?.routingDecision;
    if (rd?.mode === "auto") autoCount += 1;
    else directCount += 1;
    const strat = rd?.strategy ?? (rd?.mode === "auto" ? "predictive" : "direct");
    strategyCounts[strat] = (strategyCounts[strat] ?? 0) + 1;

    const cands = rd?.candidatesEvaluated ?? [];
    if (cands.length > 0) {
      candidatesSum += cands.length;
      candidatesDecisions += 1;
      totalExcludedByPolicy += cands.filter((c) => !c.eligible).length;
    }
    if (rd?.promptAnalysis?.dataSensitivity === "sensitive_pii") {
      piiFlaggedCount += 1;
    }
  }
  const totalDecisionCount = autoCount + directCount;
  const autoSharePct =
    totalDecisionCount > 0 ? Number(((autoCount / totalDecisionCount) * 100).toFixed(1)) : 0;

  // 4. Unified API Protocol Translation (reconciled 1:1 across usage + trace records)
  let chatCount = 0;
  let responsesCount = 0;
  let embeddingsCount = 0;
  let streamingCount = 0;
  let syncCount = 0;
  let maxCompletionTokenAdaptations = 0;
  const endpointCounts = new Map<string, number>();

  for (const u of reconciled) {
    const tr = traceByReqId.get(u.requestId);
    const endpoint =
      tr?.endpoint ||
      (u.modelId.toLowerCase().includes("embed")
        ? "/v1/embeddings"
        : "/v1/chat/completions");
    const isStream = Boolean(tr?.stream);
    const modelId = tr?.resolvedModelId || u.modelId;

    endpointCounts.set(endpoint, (endpointCounts.get(endpoint) ?? 0) + 1);
    if (endpoint.includes("responses")) responsesCount += 1;
    else if (endpoint.includes("embeddings")) embeddingsCount += 1;
    else chatCount += 1;

    if (isStream) streamingCount += 1;
    else syncCount += 1;

    if (requiresMaxCompletionTokenTranslation(u.servingProvider, modelId)) {
      maxCompletionTokenAdaptations += 1;
    }
  }

  const endpointBreakdown = Array.from(endpointCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([endpoint, count]) => ({
      endpoint,
      count,
      pct: reconciled.length > 0 ? Number(((count / reconciled.length) * 100).toFixed(1)) : 0,
    }));

  // 5. Auth, Rate Limiter & Budgets
  const activeKeys = apiKeys.filter((k) => k.status === "active");
  let apiKeyAuthCount = 0;
  let firebaseAuthCount = 0;
  let rateLimitedOrBlockedCount = 0;

  for (const u of reconciled) {
    const tr = traceByReqId.get(u.requestId);
    const mode = u.authMode || tr?.authMode;
    if (mode === "api_key" || u.apiKeyId) apiKeyAuthCount += 1;
    else firebaseAuthCount += 1;
    const blockedByKind =
      tr?.errorKind &&
      ["rate_limit", "budget_exceeded", "policy_blocked", "auth_error"].includes(tr.errorKind);
    const blockedByMessage =
      u.status === "failed" &&
      /429|rate limit|budget|policy|unauthorized|401|403/i.test(tr?.errorMessage ?? "");
    if (blockedByKind || blockedByMessage) {
      rateLimitedOrBlockedCount += 1;
    }
  }

  const rpmCaps = activeKeys
    .map((k) => k.rateLimitRpm)
    .filter((v): v is number => typeof v === "number" && v > 0);
  const totalBudgetLimitUsd = budgets.reduce((acc, b) => acc + (b.limitUsd || 0), 0);
  const totalBudgetSpentUsd = budgets.reduce((acc, b) => acc + (b.spentUsd || 0), 0);
  const budgetUtilizationPct =
    totalBudgetLimitUsd > 0
      ? Number(((totalBudgetSpentUsd / totalBudgetLimitUsd) * 100).toFixed(1))
      : null;

  // 6. Semantic Cache
  const cacheHits = cacheStats?.cacheHits ?? 0;
  const cacheMisses = cacheStats?.cacheMisses ?? 0;
  const computedHitRate =
    cacheStats?.hitRate != null
      ? Number((cacheStats.hitRate * 100).toFixed(1))
      : cacheHits + cacheMisses > 0
        ? Number(((cacheHits / (cacheHits + cacheMisses)) * 100).toFixed(1))
        : null;

  // 7. Live Gateway Action Tape ("What the Gateway Just Did")
  const recentActions: GatewayActionTapeItem[] = reconciled.slice(0, 12).map((u) => {
    const tr = traceByReqId.get(u.requestId);
    const resolvedScope = resolveRecordAppScopeId(u, applications, apiKeys);
    const sourceLabel =
      appNameById.get(resolvedScope) ??
      (resolvedScope === "__api_key_unscoped__"
        ? "External API Key"
        : "Console / Playground");
    const rd = tr?.routingDecision;
    const pa = rd?.promptAnalysis;
    const conn = u.connectionId ? providerById.get(u.connectionId) : undefined;
    const endpoint =
      tr?.endpoint ||
      (u.modelId.toLowerCase().includes("embed") ? "/v1/embeddings" : "/v1/chat/completions");
    const cands = rd?.candidatesEvaluated?.length ?? 0;
    const strategyLabel = rd?.strategy ?? (rd?.mode === "auto" ? "predictive" : "direct");
    const profileLabel = rd?.resolvedProfile ?? "direct";
    const adaptedTokens = requiresMaxCompletionTokenTranslation(u.servingProvider, u.modelId);

    return {
      requestId: u.requestId,
      createdAt: u.createdAt,
      sourceLabel,
      authBadge:
        u.authMode === "api_key" || u.apiKeyId ? "Virtual Key" : "Firebase Auth",
      analysisBadge: pa
        ? `${pa.intent.replace(/_/g, " ")} · ${pa.complexityTier}`
        : rd?.detectedTaskCategory
          ? rd.detectedTaskCategory.replace(/_/g, " ")
          : endpoint.includes("embeddings")
            ? "vector embedding"
            : "direct request",
      routingBadge:
        rd?.mode === "auto"
          ? `auto · ${strategyLabel} (${profileLabel}${cands > 0 ? ` · ${cands} cands` : ""})`
          : `direct · ${profileLabel}`,
      loadBalancerTarget: conn
        ? `${conn.name} (${conn.connectionId.slice(0, 10)} · P${conn.priority})`
        : `${u.servingProvider} primary`,
      endpoint,
      stream: Boolean(tr?.stream),
      protocolNote: adaptedTokens
        ? "max_completion_tokens translated"
        : endpoint.includes("responses")
          ? "Responses API normalized"
          : null,
      modelKey: `${u.servingProvider}/${u.modelId}`,
      status: u.status,
      latencyMs: u.latencyMs,
      ttftMs: tr?.ttftMs ?? null,
      totalTokens: u.totalTokens,
      costUsd: resolveRecordCostUsd(u),
      hadFailover: (rd?.fallbackEvents?.length ?? 0) > 0,
      hadCascade: Boolean(rd?.cascadeEvents?.some((c) => c.escalated)),
      errorMessage: tr?.errorMessage ?? null,
    };
  });

  return {
    totalRequests: reconciled.length,
    loadBalancer: {
      algorithm: lbEnabled ? "Health-Aware Round-Robin (Weighted Priority)" : "Strict Priority Order",
      enabled: lbEnabled,
      activeEndpointsCount,
      bypassedEndpointsCount,
      totalEndpointsCount: endpoints.length,
      requestsLast5m,
      requestsLast60m,
      p50LatencyMs: percentile(latencies, 0.5),
      p95LatencyMs: percentile(latencies, 0.95),
      avgTtftMs:
        ttfts.length > 0
          ? Math.round(ttfts.reduce((a, b) => a + b, 0) / ttfts.length)
          : null,
      endpoints,
    },
    circuitBreaker: {
      healthyCircuits,
      degradedCircuits,
      openCircuits,
      halfOpenCircuits,
      totalTrackedCircuits: circuits.length,
      failoverRecoveries,
      cascadeEscalations,
      bypassedEndpointsCount,
      snapshots: circuits,
    },
    routingEngine: {
      autoCount,
      directCount,
      autoSharePct,
      avgCandidatesScored:
        candidatesDecisions > 0 ? Math.round(candidatesSum / candidatesDecisions) : 0,
      totalExcludedByPolicy,
      strategyCounts,
      privacyLockEnabled: activePolicies.some((p) => Boolean(p.blockExternalOnSensitiveData)),
      piiFlaggedCount,
      activePoliciesCount: activePolicies.length,
    },
    protocolTranslation: {
      chatCount,
      responsesCount,
      embeddingsCount,
      streamingCount,
      syncCount,
      maxCompletionTokenAdaptations,
      endpointBreakdown,
    },
    guardrails: {
      apiKeyAuthCount,
      firebaseAuthCount,
      activeVirtualKeysCount: activeKeys.length,
      rateLimitedOrBlockedCount,
      minRpmCap: rpmCaps.length > 0 ? Math.min(...rpmCaps) : null,
      maxRpmCap: rpmCaps.length > 0 ? Math.max(...rpmCaps) : null,
      budgetsCount: budgets.length,
      totalBudgetLimitUsd,
      totalBudgetSpentUsd,
      budgetUtilizationPct,
    },
    semanticCache: {
      entriesCount: cacheStats?.entriesCount ?? 0,
      cacheHits,
      cacheMisses,
      hitRatePct: computedHitRate,
    },
    activeModels,
    recentActions,
  };
}

/**
 * Produces a rich clickable DeepDiveContent with colorful Pie/Donut & 3D Bar charts
 * for any of the 6 Gateway Subsystems.
 */
export function buildGatewaySubsystemDeepDive(
  subsystemId: GatewaySubsystemId,
  snapshot: GatewayOperationsSnapshot,
  options: {
    onInspectRequestId?: (requestId: string) => void;
    onNavigate?: (sectionId: string) => void;
  } = {}
): DeepDiveContent {
  const { onInspectRequestId, onNavigate } = options;

  const modelDetailByKey: Record<string, DeepDiveContent> = {};
  for (const m of snapshot.activeModels.slice(0, 12)) {
    modelDetailByKey[m.modelKey] = buildGatewayActiveModelDeepDive(m, snapshot, options, 1);
  }

  const endpointDetailById: Record<string, DeepDiveContent> = {};
  for (const ep of snapshot.loadBalancer.endpoints) {
    endpointDetailById[ep.connectionId] = buildLoadBalancerEndpointDeepDive(ep, snapshot, options, 1);
  }

  const topModelsBarData: ChartDatum[] = snapshot.activeModels.slice(0, 8).map((m, idx) => {
    const pal = getVibrantGatewayColor(idx);
    return {
      id: m.modelKey,
      label: m.modelId,
      sublabel: `${m.servingProvider} · ${m.loadSharePct}% share · ${m.avgLatencyMs ?? "—"} ms`,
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

  if (subsystemId === "load_balancer") {
    const lb = snapshot.loadBalancer;
    const donutData: ChartDatum[] = lb.endpoints
      .filter((e) => e.requests > 0)
      .map((e, idx) => {
        const pal = getVibrantGatewayColor(idx);
        return {
          id: e.connectionId,
          label: `${e.name} (${e.connectionId.slice(0, 8)})`,
          sublabel: `${e.loadSharePct}% load · ${e.activeModelStats.length} models · ${e.avgLatencyMs ?? "—"} ms`,
          value: e.requests,
          requests: e.requests,
          totalTokens: e.totalTokens,
          costUsd: e.costUsd,
          avgLatencyMs: e.avgLatencyMs,
          color: e.poolState === "bypassed" ? "#f43f5e" : pal.hex,
          gradientTo: e.poolState === "bypassed" ? "#fb7185" : pal.to,
          depthColor: e.poolState === "bypassed" ? "#be123c" : pal.depth,
        };
      });

    return {
      eyebrow: "AI Gateway Engine · Load Balancer",
      title: `Load Balancer & Endpoint Pool (${lb.activeEndpointsCount}/${lb.totalEndpointsCount} active)`,
      subtitle: `Algorithm: ${lb.algorithm}. Unhealthy endpoints are automatically bypassed without dropping customer traffic.`,
      accentColor: "#2563eb",
      kpis: [
        {
          label: "Active / Bypassed",
          value: `${lb.activeEndpointsCount} / ${lb.bypassedEndpointsCount}`,
          hint: `${lb.totalEndpointsCount} configured endpoints`,
          onClick: onNavigate ? () => onNavigate("providers") : undefined,
        },
        {
          label: "Velocity (5m / 1h)",
          value: `${lb.requestsLast5m} / ${lb.requestsLast60m}`,
          hint: "Requests processed",
        },
        {
          label: "P50 / P95 RTT",
          value:
            lb.p50LatencyMs != null
              ? `${lb.p50LatencyMs} / ${lb.p95LatencyMs ?? lb.p50LatencyMs} ms`
              : "—",
          hint: lb.avgTtftMs != null ? `Avg TTFT ${lb.avgTtftMs} ms` : "Measured gateway RTT",
        },
      ],
      donut:
        donutData.length > 0
          ? {
              title: "Live Load Distribution Across Endpoints (Click Slice to Inspect Hub)",
              centerLabel: "Requests",
              data: donutData,
              detailById: endpointDetailById,
            }
          : undefined,
      bars:
        topModelsBarData.length > 0
          ? {
              title: "Active Models Load-Balanced Right Now (Click Bar to Inspect Model)",
              unit: "req",
              data: topModelsBarData,
              detailById: modelDetailByKey,
            }
          : undefined,
      itemsTitle: `Endpoint Pool Members (${lb.endpoints.length})`,
      items: lb.endpoints.map((ep) => {
        const tags: DeepDiveTag[] = [
          { label: `Load Share: ${ep.loadSharePct}%`, tone: ep.requests > 0 ? "indigo" : "slate" },
          { label: `Pool Weight: ${ep.weightPct}% (P${ep.priority})`, tone: "cyan" },
          { label: `Circuit: ${ep.circuitState}`, tone: ep.circuitState === "healthy" ? "emerald" : "rose" },
          ...ep.activeModelStats.slice(0, 3).map((m) => ({
            label: `${m.modelId} (${m.requests})`,
            tone: "amber" as const,
          })),
        ];
        return {
          id: `lb-ep-${ep.connectionId}`,
          title: `${ep.name} (${ep.servingProvider})`,
          subtitle: `${ep.baseUrl} · ${ep.requests} req · ${ep.totalTokens.toLocaleString()} tok · Est. ${formatUsdCost(ep.costUsd)}`,
          badge: ep.poolState,
          badgeTone:
            ep.poolState === "serving" || ep.poolState === "standby"
              ? "emerald"
              : ep.poolState === "degraded"
                ? "amber"
                : ep.poolState === "bypassed"
                  ? "rose"
                  : "slate",
          metric: ep.avgLatencyMs != null ? `${ep.avgLatencyMs} ms` : `${ep.requests} req`,
          detailLines: [
            `Connection ID: ${ep.connectionId} · Discovered Models: ${ep.discoveredModelsCount} · Success Rate: ${
              ep.successRatePct != null ? `${ep.successRatePct}%` : "—"
            }`,
          ],
          tags,
          errorNote: ep.lastError ? `Bypass Reason: ${ep.lastError}` : null,
          detail: buildLoadBalancerEndpointDeepDive(ep, snapshot, options, 1),
        };
      }),
      actionLabel: "Configure Providers & Priorities",
      actionSection: "providers",
    };
  }

  if (subsystemId === "circuit_breakers") {
    const cb = snapshot.circuitBreaker;
    const cbDonut: ChartDatum[] = [
      ...(cb.healthyCircuits > 0
        ? [
            {
              id: "cb-healthy",
              label: "Healthy Circuits",
              sublabel: "Closed & serving live load",
              value: cb.healthyCircuits,
              color: "#10b981",
              gradientTo: "#34d399",
              depthColor: "#047857",
            },
          ]
        : []),
      ...(cb.degradedCircuits > 0
        ? [
            {
              id: "cb-degraded",
              label: "Degraded Circuits",
              sublabel: "Elevated error rate",
              value: cb.degradedCircuits,
              color: "#f59e0b",
              gradientTo: "#fbbf24",
              depthColor: "#b45309",
            },
          ]
        : []),
      ...(cb.openCircuits > 0
        ? [
            {
              id: "cb-open",
              label: "Open Circuits",
              sublabel: "Tripped — cooling down",
              value: cb.openCircuits,
              color: "#f43f5e",
              gradientTo: "#fb7185",
              depthColor: "#be123c",
            },
          ]
        : []),
      ...(cb.halfOpenCircuits > 0
        ? [
            {
              id: "cb-half-open",
              label: "Half-Open Probes",
              sublabel: "Testing recovery",
              value: cb.halfOpenCircuits,
              color: "#06b6d4",
              gradientTo: "#22d3ee",
              depthColor: "#0e7490",
            },
          ]
        : []),
      ...(cb.bypassedEndpointsCount > 0
        ? [
            {
              id: "cb-bypassed",
              label: "Bypassed Unhealthy Hubs",
              sublabel: "Excluded from LB pool",
              value: cb.bypassedEndpointsCount,
              color: "#7c3aed",
              gradientTo: "#a78bfa",
              depthColor: "#5b21b6",
            },
          ]
        : []),
    ];

    const cbBars: ChartDatum[] =
      cb.snapshots.length > 0
        ? cb.snapshots.slice(0, 8).map((c, idx) => {
            const pal = getVibrantGatewayColor(idx);
            return {
              id: `${c.servingProvider}/${c.modelId}`,
              label: c.modelId,
              sublabel: `${c.servingProvider} · ${c.state} · err ${(c.errorRate * 100).toFixed(0)}%`,
              value: Math.max(1, c.totalRequests),
              avgLatencyMs: c.avgLatencyMs ?? null,
              color: c.state === "open" ? "#f43f5e" : c.state === "degraded" ? "#f59e0b" : pal.hex,
              gradientTo: c.state === "open" ? "#fb7185" : c.state === "degraded" ? "#fbbf24" : pal.to,
              depthColor: c.state === "open" ? "#be123c" : c.state === "degraded" ? "#b45309" : pal.depth,
            };
          })
        : topModelsBarData;

    const cbItems: DeepDiveItem[] = [
      ...cb.snapshots.map((c) => ({
        id: `cb-${c.connectionId}-${c.modelId}`,
        title: `${c.servingProvider}/${c.modelId}`,
        subtitle: `Conn: ${c.connectionId} · ${c.totalRequests} window samples · Error rate: ${(c.errorRate * 100).toFixed(1)}% · Consecutive failures: ${c.consecutiveFailures}`,
        badge: c.state,
        badgeTone: (c.state === "healthy"
          ? "emerald"
          : c.state === "open"
            ? "rose"
            : "amber") as "emerald" | "rose" | "amber",
        metric: c.avgLatencyMs != null ? `${Math.round(c.avgLatencyMs)} ms` : undefined,
        errorNote: c.lastErrorKind ? `Last error kind: ${c.lastErrorKind}` : null,
      })),
      ...snapshot.loadBalancer.endpoints
        .filter((e) => e.poolState === "bypassed")
        .map((e) => ({
          id: `cb-byp-${e.connectionId}`,
          title: `Bypassed Endpoint · ${e.name} (${e.connectionId.slice(0, 12)})`,
          subtitle: `${e.baseUrl} · Automatically skipped by router until healthy`,
          badge: "bypassed",
          badgeTone: "rose" as const,
          errorNote: e.lastError ?? "Unhealthy endpoint",
          detail: buildLoadBalancerEndpointDeepDive(e, snapshot, options, 1),
        })),
    ];

    return {
      eyebrow: "AI Gateway Engine · Reliability & Resilience",
      title: `Circuit Breakers & Auto-Failover (${cb.totalTrackedCircuits} tracked)`,
      subtitle:
        "Sliding-window circuit breakers monitor every (connection, model) pair in real time, opening after 3 consecutive upstream errors and probing half-open recovery after 30s cooldown.",
      accentColor: cb.openCircuits > 0 || cb.bypassedEndpointsCount > 0 ? "#f43f5e" : "#10b981",
      kpis: [
        {
          label: "Healthy / Open",
          value: `${cb.healthyCircuits} / ${cb.openCircuits}`,
          hint: `${cb.degradedCircuits} degraded · ${cb.halfOpenCircuits} half-open`,
        },
        {
          label: "Failover Recoveries",
          value: String(cb.failoverRecoveries),
          hint: `${cb.cascadeEscalations} cascade escalation(s)`,
        },
        {
          label: "Bypassed Hubs",
          value: String(cb.bypassedEndpointsCount),
          hint: "Protected from routing",
          onClick: onNavigate ? () => onNavigate("providers") : undefined,
        },
      ],
      donut:
        cbDonut.length > 0
          ? {
              title: "Circuit Breaker & Hub Health Distribution",
              centerLabel: "Circuits",
              data: cbDonut,
            }
          : undefined,
      bars:
        cbBars.length > 0
          ? {
              title:
                cb.snapshots.length > 0
                  ? "Tracked Model Circuits (Window Samples)"
                  : "Active Models Protected by Failover",
              unit: cb.snapshots.length > 0 ? "samples" : "req",
              data: cbBars,
              detailById: modelDetailByKey,
            }
          : undefined,
      itemsTitle: `Active Circuit States & Bypassed Endpoints (${cbItems.length})`,
      items: cbItems,
      actionLabel: "Open Observability & Circuits",
      actionSection: "observability",
    };
  }

  if (subsystemId === "routing_engine") {
    const rt = snapshot.routingEngine;
    const stratDonut: ChartDatum[] = Object.entries(rt.strategyCounts).map(([strat, count], idx) => {
      const pal = getVibrantGatewayColor(idx);
      return {
        id: strat,
        label: strat.replace(/_/g, " "),
        sublabel: `${snapshot.totalRequests > 0 ? Math.round((count / snapshot.totalRequests) * 100) : 0}% of decisions`,
        value: count,
        requests: count,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });

    const autoRoutedBars: ChartDatum[] = snapshot.activeModels
      .slice(0, 8)
      .map((m, idx) => {
        const pal = getVibrantGatewayColor(idx);
        return {
          id: m.modelKey,
          label: m.modelId,
          sublabel: `${m.autoCount} auto · ${m.directCount} direct · ${formatUsdCost(m.costUsd)}`,
          value: m.requests,
          requests: m.requests,
          totalTokens: m.totalTokens,
          costUsd: m.costUsd,
          avgLatencyMs: m.avgLatencyMs,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
        };
      });

    return {
      eyebrow: "AI Gateway Engine · Intelligent Routing",
      title: `Routing & Policy Engine (${rt.autoSharePct}% Auto)`,
      subtitle:
        "Zero-LLM intent classification, policy allowlist filtering, multi-factor candidate scoring, and Privacy Lock enforcement.",
      accentColor: "#f59e0b",
      kpis: [
        { label: "Auto / Direct", value: `${rt.autoCount} / ${rt.directCount}`, hint: `${rt.autoSharePct}% intelligent auto` },
        { label: "Avg Candidates", value: String(rt.avgCandidatesScored), hint: `${rt.totalExcludedByPolicy} policy-excluded` },
        { label: "Privacy Lock", value: rt.privacyLockEnabled ? "Armed" : "Standard", hint: `${rt.piiFlaggedCount} PII prompts flagged` },
      ],
      donut:
        stratDonut.length > 0
          ? {
              title: "Routing Strategy Distribution",
              centerLabel: "Decisions",
              data: stratDonut,
            }
          : undefined,
      bars:
        autoRoutedBars.length > 0
          ? {
              title: "Models Chosen by Intelligent Router (Click Bar for Deep Dive)",
              unit: "req",
              data: autoRoutedBars,
              detailById: modelDetailByKey,
            }
          : undefined,
      itemsTitle: "Recent Routing Decisions (Click to Inspect Trace)",
      items: snapshot.recentActions.map((a) => ({
        id: `rt-act-${a.requestId}`,
        title: `${a.modelKey} (${a.sourceLabel})`,
        subtitle: `${a.routingBadge} · ${a.analysisBadge} · LB: ${a.loadBalancerTarget}`,
        badge: a.status,
        badgeTone: a.status === "succeeded" ? "emerald" : "rose",
        metric: `${Math.round(a.latencyMs)} ms`,
        onClick: onInspectRequestId ? () => onInspectRequestId(a.requestId) : undefined,
      })),
      actionLabel: "Tune Routing Policies",
      actionSection: "routing-policies",
    };
  }

  if (subsystemId === "protocol_translation") {
    const pt = snapshot.protocolTranslation;
    const epDonut: ChartDatum[] = pt.endpointBreakdown.map((ep, idx) => {
      const pal = getVibrantGatewayColor(idx);
      return {
        id: ep.endpoint,
        label: ep.endpoint,
        sublabel: `${ep.pct}% of traffic`,
        value: ep.count,
        requests: ep.count,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });

    const tokenBars: ChartDatum[] = [...snapshot.activeModels]
      .sort((a, b) => b.totalTokens - a.totalTokens)
      .slice(0, 8)
      .map((m, idx) => {
        const pal = getVibrantGatewayColor(idx);
        return {
          id: m.modelKey,
          label: m.modelId,
          sublabel: `${m.gatewayEndpoints.join(", ")} · ${m.inputTokens} in / ${m.outputTokens} out`,
          value: Math.max(0, m.totalTokens),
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

    return {
      eyebrow: "AI Gateway Engine · Unified API Translator",
      title: `Protocol Normalization & Endpoint Mix (${snapshot.totalRequests} calls)`,
      subtitle:
        "Normalizes OpenAI Chat Completions, OpenAI Responses API, Embeddings, Anthropic Messages, and Gemini Native schemas + automatically adapts max_tokens → max_completion_tokens for GPT-5/GPT-6/o-series models.",
      accentColor: "#06b6d4",
      kpis: [
        { label: "Chat / Responses", value: `${pt.chatCount} / ${pt.responsesCount}`, hint: `${pt.embeddingsCount} embeddings` },
        { label: "Streaming / Sync", value: `${pt.streamingCount} / ${pt.syncCount}`, hint: "SSE vs JSON responses" },
        { label: "Param Adaptations", value: String(pt.maxCompletionTokenAdaptations), hint: "max_completion_tokens auto-translated" },
      ],
      donut:
        epDonut.length > 0
          ? {
              title: "Gateway Endpoint Distribution",
              centerLabel: "Calls",
              data: epDonut,
            }
          : undefined,
      bars:
        tokenBars.length > 0
          ? {
              title: "Translated Token Volume by Model",
              unit: "tok",
              data: tokenBars,
              detailById: modelDetailByKey,
            }
          : undefined,
      itemsTitle: "Recent Translated Executions",
      items: snapshot.recentActions.map((a) => ({
        id: `pt-act-${a.requestId}`,
        title: `${a.endpoint} → ${a.modelKey}`,
        subtitle: `${a.stream ? "SSE Stream" : "Sync JSON"}${a.protocolNote ? ` · ${a.protocolNote}` : ""} · ${a.sourceLabel}`,
        badge: a.status,
        badgeTone: a.status === "succeeded" ? "emerald" : "rose",
        metric: `${a.totalTokens} tok`,
        onClick: onInspectRequestId ? () => onInspectRequestId(a.requestId) : undefined,
      })),
      actionLabel: "Test in AI Gateway",
      actionSection: "ai-gateway",
    };
  }

  if (subsystemId === "guardrails") {
    const gr = snapshot.guardrails;
    const authDonut: ChartDatum[] = [
      ...(gr.apiKeyAuthCount > 0
        ? [
            {
              id: "auth-virtual-key",
              label: "Virtual API Keys (rllm_live_*)",
              sublabel: `${gr.activeVirtualKeysCount} active key(s)`,
              value: gr.apiKeyAuthCount,
              color: "#10b981",
              gradientTo: "#34d399",
              depthColor: "#047857",
            },
          ]
        : []),
      ...(gr.firebaseAuthCount > 0
        ? [
            {
              id: "auth-firebase-web",
              label: "Web Console (Firebase JWT)",
              sublabel: "Authenticated console sessions",
              value: gr.firebaseAuthCount,
              color: "#2563eb",
              gradientTo: "#60a5fa",
              depthColor: "#1d4ed8",
            },
          ]
        : []),
      ...(gr.rateLimitedOrBlockedCount > 0
        ? [
            {
              id: "auth-blocked",
              label: "Blocked / Auth-Failed",
              sublabel: "Enforced by guardrails",
              value: gr.rateLimitedOrBlockedCount,
              color: "#f43f5e",
              gradientTo: "#fb7185",
              depthColor: "#be123c",
            },
          ]
        : []),
    ];

    return {
      eyebrow: "AI Gateway Engine · Auth, Rate Limits & Budgets",
      title: `Access Control & Guardrails (${gr.activeVirtualKeysCount} active keys)`,
      subtitle:
        "Enforces tenant isolation, HMAC-SHA256 virtual key validation, RPM rate limiting, and atomic transactional spend caps before upstream inference.",
      accentColor: "#10b981",
      kpis: [
        { label: "API Key / Console", value: `${gr.apiKeyAuthCount} / ${gr.firebaseAuthCount}`, hint: "Authenticated calls" },
        {
          label: "RPM Caps",
          value:
            gr.minRpmCap != null
              ? gr.minRpmCap === gr.maxRpmCap
                ? `${gr.maxRpmCap} RPM`
                : `${gr.minRpmCap}–${gr.maxRpmCap} RPM`
              : "Default",
          hint: `${gr.rateLimitedOrBlockedCount} blocked/throttled`,
        },
        {
          label: "Budgets",
          value: gr.budgetsCount > 0 ? `$${gr.totalBudgetSpentUsd.toFixed(2)} / $${gr.totalBudgetLimitUsd.toFixed(0)}` : "0 Caps",
          hint: gr.budgetUtilizationPct != null ? `${gr.budgetUtilizationPct}% utilized` : "Configure in Billing",
        },
      ],
      donut:
        authDonut.length > 0
          ? {
              title: "Ingress Authentication & Guardrail Enforcement",
              centerLabel: "Calls",
              data: authDonut,
            }
          : undefined,
      bars:
        topModelsBarData.length > 0
          ? {
              title: "Governed Active Models by Authorized Calls",
              unit: "req",
              data: topModelsBarData,
              detailById: modelDetailByKey,
            }
          : undefined,
      itemsTitle: "Recent Authenticated Gateway Calls",
      items: snapshot.recentActions.map((a) => ({
        id: `gr-act-${a.requestId}`,
        title: `${a.sourceLabel} · ${a.modelKey}`,
        subtitle: `Auth: ${a.authBadge} · Cost: ${formatUsdCost(a.costUsd)} · ${a.endpoint}`,
        badge: a.status,
        badgeTone: a.status === "succeeded" ? "emerald" : "rose",
        metric: `${Math.round(a.latencyMs)} ms`,
        onClick: onInspectRequestId ? () => onInspectRequestId(a.requestId) : undefined,
      })),
      actionLabel: "Manage API Keys & Limits",
      actionSection: "api-management",
    };
  }

  // semantic_cache
  const sc = snapshot.semanticCache;
  let fastCount = 0;
  let modCount = 0;
  let slowCount = 0;
  for (const a of snapshot.recentActions) {
    if (a.latencyMs < 800) fastCount += 1;
    else if (a.latencyMs < 2000) modCount += 1;
    else slowCount += 1;
  }
  const cacheOrSpeedDonut: ChartDatum[] =
    sc.cacheHits + sc.cacheMisses > 0
      ? [
          ...(sc.cacheHits > 0
            ? [
                {
                  id: "cache-hits",
                  label: "Semantic Cache Hits",
                  sublabel: "Zero upstream LLM spend",
                  value: sc.cacheHits,
                  color: "#10b981",
                  gradientTo: "#34d399",
                  depthColor: "#047857",
                },
              ]
            : []),
          ...(sc.cacheMisses > 0
            ? [
                {
                  id: "cache-misses",
                  label: "Cache Misses (Live Routed)",
                  sublabel: "Forwarded to Load Balancer",
                  value: sc.cacheMisses,
                  color: "#7c3aed",
                  gradientTo: "#a78bfa",
                  depthColor: "#5b21b6",
                },
              ]
            : []),
        ]
      : [
          ...(fastCount > 0
            ? [
                {
                  id: "speed-fast",
                  label: "Fast (<800 ms)",
                  value: fastCount,
                  color: "#10b981",
                  gradientTo: "#34d399",
                  depthColor: "#047857",
                },
              ]
            : []),
          ...(modCount > 0
            ? [
                {
                  id: "speed-mod",
                  label: "Moderate (800–2000 ms)",
                  value: modCount,
                  color: "#f59e0b",
                  gradientTo: "#fbbf24",
                  depthColor: "#b45309",
                },
              ]
            : []),
          ...(slowCount > 0
            ? [
                {
                  id: "speed-slow",
                  label: "Slow (>2000 ms)",
                  value: slowCount,
                  color: "#f43f5e",
                  gradientTo: "#fb7185",
                  depthColor: "#be123c",
                },
              ]
            : []),
        ];

  const latencyBars: ChartDatum[] = [...snapshot.activeModels]
    .filter((m) => m.avgLatencyMs != null)
    .sort((a, b) => (a.avgLatencyMs ?? 0) - (b.avgLatencyMs ?? 0))
    .slice(0, 8)
    .map((m, idx) => {
      const pal = getVibrantGatewayColor(idx);
      return {
        id: m.modelKey,
        label: m.modelId,
        sublabel: `${m.servingProvider} · ${m.requests} req`,
        value: m.avgLatencyMs ?? 0,
        requests: m.requests,
        avgLatencyMs: m.avgLatencyMs,
        totalTokens: m.totalTokens,
        costUsd: m.costUsd,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });

  return {
    eyebrow: "AI Gateway Engine · Semantic Cache & Speed",
    title: `Semantic Cache (${sc.entriesCount} entries · ${sc.hitRatePct != null ? `${sc.hitRatePct}% hit rate` : "Standby"})`,
    subtitle:
      "Firestore Vector-backed semantic caching serving matching tenant prompts without redundant upstream LLM spend.",
    accentColor: "#7c3aed",
    kpis: [
      { label: "Cached Entries", value: String(sc.entriesCount), hint: "Tenant-isolated vectors" },
      { label: "Hits / Misses", value: `${sc.cacheHits} / ${sc.cacheMisses}`, hint: sc.hitRatePct != null ? `${sc.hitRatePct}% hit rate` : "Awaiting lookups" },
      {
        label: "P50 / P95 Latency",
        value:
          snapshot.loadBalancer.p50LatencyMs != null
            ? `${snapshot.loadBalancer.p50LatencyMs} / ${snapshot.loadBalancer.p95LatencyMs ?? snapshot.loadBalancer.p50LatencyMs} ms`
            : "—",
        hint: "Gateway response times",
      },
    ],
    donut:
      cacheOrSpeedDonut.length > 0
        ? {
            title:
              sc.cacheHits + sc.cacheMisses > 0
                ? "Semantic Cache Hit vs Miss Ratio"
                : "Recent Gateway Response Speed Tiers",
            centerLabel: sc.cacheHits + sc.cacheMisses > 0 ? "Lookups" : "Calls",
            data: cacheOrSpeedDonut,
          }
        : undefined,
    bars:
      latencyBars.length > 0
        ? {
            title: "Average Latency by Active Model (Fastest First)",
            unit: "ms",
            data: latencyBars,
            detailById: modelDetailByKey,
          }
        : undefined,
    itemsTitle: "Recent Gateway Executions",
    items: snapshot.recentActions.map((a) => ({
      id: `sc-act-${a.requestId}`,
      title: `${a.modelKey} (${a.sourceLabel})`,
      subtitle: `${a.totalTokens} tok · Est. ${formatUsdCost(a.costUsd)} · ${a.endpoint}`,
      badge: a.status,
      badgeTone: a.status === "succeeded" ? "emerald" : "rose",
      metric: `${Math.round(a.latencyMs)} ms`,
      onClick: onInspectRequestId ? () => onInspectRequestId(a.requestId) : undefined,
    })),
    actionLabel: "Configure Semantic Cache",
    actionSection: "semantic-cache",
  };
}

/**
 * Dedicated deep dive for clicking any individual Load Balancer endpoint pool card.
 */
export function buildLoadBalancerEndpointDeepDive(
  ep: LoadBalancerEndpointMetric,
  snapshot: GatewayOperationsSnapshot,
  options: {
    onInspectRequestId?: (requestId: string) => void;
    onNavigate?: (sectionId: string) => void;
  } = {},
  depth = 0
): DeepDiveContent {
  const { onInspectRequestId, onNavigate } = options;
  const endpointCircuits = snapshot.circuitBreaker.snapshots.filter(
    (c) => c.connectionId === ep.connectionId
  );
  const endpointActions = snapshot.recentActions.filter(
    (a) =>
      a.loadBalancerTarget.includes(ep.connectionId.slice(0, 10)) ||
      (ep.poolState === "serving" && a.modelKey.startsWith(`${ep.servingProvider}/`))
  );

  const modelDetailByKey: Record<string, DeepDiveContent> = {};
  if (depth < 1) {
    for (const ms of ep.activeModelStats.slice(0, 10)) {
      const fullModel = snapshot.activeModels.find((m) => m.modelKey === ms.modelKey);
      if (fullModel) {
        modelDetailByKey[ms.modelKey] = buildGatewayActiveModelDeepDive(
          fullModel,
          snapshot,
          options,
          depth + 1
        );
      }
    }
  }

  const epModelDonut: ChartDatum[] = ep.activeModelStats.slice(0, 8).map((ms, idx) => {
    const pal = getVibrantGatewayColor(idx);
    return {
      id: ms.modelKey,
      label: ms.modelId,
      sublabel: `${ms.sharePct}% of hub · ${ms.avgLatencyMs ?? "—"} ms`,
      value: ms.requests,
      requests: ms.requests,
      avgLatencyMs: ms.avgLatencyMs,
      color: pal.hex,
      gradientTo: pal.to,
      depthColor: pal.depth,
    };
  });

  const epLatencyBars: ChartDatum[] = ep.activeModelStats
    .filter((ms) => ms.avgLatencyMs != null)
    .slice(0, 8)
    .map((ms, idx) => {
      const pal = getVibrantGatewayColor(idx);
      return {
        id: ms.modelKey,
        label: ms.modelId,
        sublabel: `${ms.requests} req (${ms.sharePct}%)`,
        value: ms.avgLatencyMs ?? 0,
        requests: ms.requests,
        avgLatencyMs: ms.avgLatencyMs,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });

  const items: DeepDiveItem[] = [
    ...endpointCircuits.map((c) => ({
      id: `ep-cb-${c.connectionId}-${c.modelId}`,
      title: `Circuit · ${c.servingProvider}/${c.modelId}`,
      subtitle: `${c.totalRequests} window samples · Error rate: ${(c.errorRate * 100).toFixed(1)}% · Consecutive failures: ${c.consecutiveFailures}`,
      badge: c.state,
      badgeTone: (c.state === "healthy"
        ? "emerald"
        : c.state === "open"
          ? "rose"
          : "amber") as "emerald" | "rose" | "amber",
      metric: c.avgLatencyMs != null ? `${Math.round(c.avgLatencyMs)} ms` : undefined,
    })),
    ...endpointActions.slice(0, 10).map((a) => ({
      id: `ep-act-${a.requestId}`,
      title: `${a.modelKey} (${a.sourceLabel})`,
      subtitle: `${a.endpoint}${a.stream ? " (SSE)" : ""} · ${a.routingBadge} · ${a.totalTokens.toLocaleString()} tok · Est. ${formatUsdCost(a.costUsd)}`,
      badge: a.status,
      badgeTone: (a.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
      metric: `${Math.round(a.latencyMs)} ms`,
      onClick: onInspectRequestId ? () => onInspectRequestId(a.requestId) : undefined,
    })),
  ];

  if (items.length === 0) {
    items.push({
      id: `ep-diag-${ep.connectionId}`,
      title: ep.poolState === "bypassed" ? "Automatically Bypassed by Load Balancer" : "Pool Member Ready",
      subtitle: `${ep.baseUrl} · Connection ID: ${ep.connectionId} · Discovered Models: ${ep.discoveredModelsCount}`,
      badge: ep.poolState,
      badgeTone: ep.poolState === "bypassed" ? "rose" : "emerald",
      errorNote: ep.lastError ? `Last Upstream Error: ${ep.lastError}` : null,
      onClick: onNavigate ? () => onNavigate("providers") : undefined,
    });
  }

  return {
    eyebrow: `Load Balancer Endpoint · ${ep.servingProvider.toUpperCase()}`,
    title: `${ep.name} (${ep.poolState.toUpperCase()})`,
    subtitle: `${ep.baseUrl} · Connection ${ep.connectionId}${ep.maskedKey ? ` · Key ${ep.maskedKey}` : ""} · Priority P${ep.priority} · Pool Weight ${ep.weightPct}%`,
    accentColor: ep.poolState === "bypassed" ? "#f43f5e" : ep.color,
    kpis: [
      {
        label: "Load Share",
        value: `${ep.loadSharePct}%`,
        hint: `${ep.requests.toLocaleString()} routed calls`,
      },
      {
        label: "Circuit & Health",
        value: `${ep.circuitState} / ${ep.healthStatus}`,
        hint:
          ep.successRatePct != null
            ? `${ep.successRatePct}% success`
            : `${ep.discoveredModelsCount} discovered models`,
      },
      {
        label: "Latency & Spend",
        value: ep.avgLatencyMs != null ? `${ep.avgLatencyMs} ms` : "—",
        hint: `${ep.totalTokens.toLocaleString()} tok · ${formatUsdCost(ep.costUsd)}`,
      },
    ],
    donut:
      epModelDonut.length > 0
        ? {
            title: "Models Served on This Load Balancer Hub",
            centerLabel: "Calls",
            data: epModelDonut,
            detailById: depth < 1 ? modelDetailByKey : undefined,
          }
        : undefined,
    bars:
      epLatencyBars.length > 0
        ? {
            title: "Average Latency by Model on This Hub",
            unit: "ms",
            data: epLatencyBars,
            detailById: depth < 1 ? modelDetailByKey : undefined,
          }
        : undefined,
    itemsTitle:
      ep.activeModels.length > 0
        ? `Circuits & Routed Calls · Active Models: ${ep.activeModels.slice(0, 4).join(", ")}`
        : "Endpoint Circuits & Traffic Diagnostics",
    items,
    actionLabel: "Manage Provider Endpoint",
    actionSection: "providers",
  };
}

/**
 * Dedicated real-time deep dive for clicking any active model in the Load Balancer or Gateway panel.
 */
export function buildGatewayActiveModelDeepDive(
  model: GatewayActiveModelMetric,
  snapshot: GatewayOperationsSnapshot,
  options: {
    onInspectRequestId?: (requestId: string) => void;
    onNavigate?: (sectionId: string) => void;
  } = {},
  depth = 0
): DeepDiveContent {
  const { onInspectRequestId, onNavigate } = options;

  const modelActions = snapshot.recentActions.filter((a) => a.modelKey === model.modelKey);
  const endpointDetailById: Record<string, DeepDiveContent> = {};
  const endpointItems: DeepDiveItem[] = model.loadBalancerTargets.map((t) => {
    const ep = snapshot.loadBalancer.endpoints.find((e) => e.connectionId === t.connectionId);
    const epDetail =
      ep && depth < 1
        ? buildLoadBalancerEndpointDeepDive(ep, snapshot, options, depth + 1)
        : undefined;
    if (epDetail) endpointDetailById[t.connectionId] = epDetail;
    return {
      id: `mod-lb-${model.modelKey}-${t.connectionId}`,
      title: `Load Balancer Hub · ${t.name} (${t.connectionId.slice(0, 12)})`,
      subtitle: `${t.requests} req routed via ${model.gatewayEndpoints.join(", ")}${
        ep ? ` · P${ep.priority} · Weight ${ep.weightPct}%` : ""
      }`,
      badge: t.poolState,
      badgeTone:
        t.poolState === "serving" || t.poolState === "standby"
          ? "emerald"
          : t.poolState === "bypassed"
            ? "rose"
            : "amber",
      metric: `${Math.round((t.requests / Math.max(1, model.requests)) * 100)}%`,
      detail: epDetail,
    };
  });

  const actionItems: DeepDiveItem[] = modelActions.slice(0, 10).map((a) => ({
    id: `mod-act-${a.requestId}`,
    title: `${a.sourceLabel} → ${a.modelKey}`,
    subtitle: `${a.endpoint}${a.stream ? " (SSE)" : ""} · ${a.routingBadge} · LB: ${a.loadBalancerTarget} · ${a.totalTokens.toLocaleString()} tok · Est. ${formatUsdCost(a.costUsd)}`,
    badge: a.status,
    badgeTone: a.status === "succeeded" ? "emerald" : "rose",
    metric: `${Math.round(a.latencyMs)} ms`,
    onClick: onInspectRequestId ? () => onInspectRequestId(a.requestId) : undefined,
  }));

  const lbDonut: ChartDatum[] = model.loadBalancerTargets.map((t, idx) => {
    const pal = getVibrantGatewayColor(idx);
    return {
      id: t.connectionId,
      label: `${t.name} (${t.connectionId.slice(0, 8)})`,
      sublabel: `${t.requests} req · ${t.poolState}`,
      value: t.requests,
      requests: t.requests,
      color: t.poolState === "bypassed" ? "#f43f5e" : pal.hex,
      gradientTo: t.poolState === "bypassed" ? "#fb7185" : pal.to,
      depthColor: t.poolState === "bypassed" ? "#be123c" : pal.depth,
    };
  });

  const sourceAppBars: ChartDatum[] = model.sourceApps.map((a, idx) => {
    const pal = getVibrantGatewayColor(idx + 1);
    return {
      id: `app-${a.name}`,
      label: a.name,
      sublabel: `${Math.round((a.requests / Math.max(1, model.requests)) * 100)}% of model traffic`,
      value: a.requests,
      requests: a.requests,
      color: pal.hex,
      gradientTo: pal.to,
      depthColor: pal.depth,
    };
  });

  return {
    eyebrow: `Real-Time Load-Balanced Model · ${model.servingProvider.toUpperCase()}`,
    title: `${model.modelKey}`,
    subtitle: `Serving ${model.loadSharePct}% of gateway traffic (${model.requests} req) via ${model.gatewayEndpoints.join(", ")} · Apps: ${model.sourceApps.map((a) => `${a.name} (${a.requests})`).join(", ")}`,
    accentColor: model.color,
    kpis: [
      {
        label: "Load Share & Volume",
        value: `${model.loadSharePct}% (${model.requests})`,
        hint: `${model.autoCount} auto · ${model.directCount} direct`,
      },
      {
        label: "Success & Circuit",
        value: `${model.successRatePct}% · ${model.circuitState}`,
        hint: `${model.succeeded} ok · ${model.failed} failed`,
      },
      {
        label: "Latency & Cost",
        value: model.avgLatencyMs != null ? `${model.avgLatencyMs} ms` : "—",
        hint: `${model.totalTokens.toLocaleString()} tok · ${formatUsdCost(model.costUsd)}`,
      },
    ],
    donut:
      lbDonut.length > 0
        ? {
            title: "Load Balancer Endpoint Distribution for This Model",
            centerLabel: "Calls",
            data: lbDonut,
            detailById: depth < 1 ? endpointDetailById : undefined,
          }
        : undefined,
    bars:
      sourceAppBars.length > 0
        ? {
            title: "Connected Applications & Sources Using This Model",
            unit: "req",
            data: sourceAppBars,
          }
        : undefined,
    itemsTitle: `Load Balancer Targets & Live Executions (${endpointItems.length} hub${endpointItems.length === 1 ? "" : "s"}, ${actionItems.length} recent calls)`,
    items: [
      ...endpointItems,
      ...actionItems,
      ...(endpointItems.length === 0 && actionItems.length === 0
        ? [
            {
              id: `mod-empty-${model.modelKey}`,
              title: "Active Gateway Model",
              subtitle: `${model.inputTokens.toLocaleString()} in / ${model.outputTokens.toLocaleString()} out · Est. ${formatUsdCost(model.costUsd)}`,
              badge: model.routingMode,
              badgeTone: "indigo" as const,
              onClick: onNavigate ? () => onNavigate("model-registry") : undefined,
            },
          ]
        : []),
    ],
    actionLabel: "Inspect in Model Registry",
    actionSection: "model-registry",
  };
}
