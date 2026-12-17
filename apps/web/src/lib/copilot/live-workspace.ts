import { computeGatewayOperationsSnapshot } from "@/lib/gateway-operations";
import {
  CONSOLE_UNSCOPED_APP_ID,
  UNSCOPED_API_KEY_SCOPE_ID,
  computePlatformAnalytics,
  computeTrafficShareAnalytics,
  enrichUsageWithTraces,
  formatUsdCost,
  getKeysForApplication,
  resolveRecordAppScopeId,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";
import type {
  AgentRecord,
  ApiKeyRecord,
  ApplicationRecord,
  BudgetRecord,
  CircuitBreakerSnapshot,
  CostIntelligenceSummary,
  McpServerRecord,
  ModelRegistryEntry,
  OverviewMetricsResponse,
  PipelineRecord,
  ProjectRecord,
  ProviderConnectionRecord,
  RequestTraceRecord,
  RoutingPolicyRecord,
  SemanticCacheStats,
  UsageMeteringRecord,
} from "@/lib/types";

export interface WorkspaceAuthContext {
  token: string;
  tenantId: string;
}

export interface LiveWorkspaceRawData {
  tenantId: string;
  overview: OverviewMetricsResponse | null;
  providers: ProviderConnectionRecord[];
  models: ModelRegistryEntry[];
  usage: UsageMeteringRecord[];
  requestTraces: RequestTraceRecord[];
  applications: ApplicationRecord[];
  projects: ProjectRecord[];
  apiKeys: ApiKeyRecord[];
  routingPolicies: RoutingPolicyRecord[];
  circuits: CircuitBreakerSnapshot[];
  budgets: BudgetRecord[];
  costIntelligence: CostIntelligenceSummary | null;
  cacheStats: SemanticCacheStats | null;
  agents: AgentRecord[];
  pipelines: PipelineRecord[];
  mcpServers: McpServerRecord[];
}

export interface LiveWorkspaceBrief {
  tenantId: string;
  tenantName: string;
  fetchedAtIso: string;
  promptContextText: string;
  voiceSummaryText: string;
  summaryMeta: {
    tenantName: string;
    totalRequests: number;
    appsCount: number;
    activeProvidersCount: number;
    bypassedProvidersCount: number;
    activeModelsCount: number;
  };
}

const DEFAULT_GATEWAY_URL =
  "https://routellm-gateway-508291341550.us-central1.run.app";

function getServerGatewayBaseUrl(): string {
  const raw =
    process.env.ROUTELLM_GATEWAY_URL?.trim() ||
    process.env.NEXT_PUBLIC_GATEWAY_URL?.trim() ||
    DEFAULT_GATEWAY_URL;
  return raw.replace(/\/$/, "");
}

/**
 * Redacts any accidental secret key substrings inside upstream error payloads
 * before passing diagnostics to LLM context.
 */
function scrubPotentialSecrets(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|rllm_live_[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{12,})\b/g, "[REDACTED_KEY]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

/**
 * Safely extracts authenticated Firebase ID token + active tenantId from an incoming
 * Next.js API route request. FastAPI independently verifies the Firebase ID token and
 * tenant RBAC membership on every upstream gateway call (zero client trust).
 */
export function extractWorkspaceAuthFromRequest(
  request: Request,
  bodyTenantId?: string | null
): WorkspaceAuthContext | null {
  const authHeader = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const token = match?.[1]?.trim() || "";
  const tenantId = (
    request.headers.get("x-tenant-id") ||
    bodyTenantId ||
    ""
  ).trim();

  if (!token || !tenantId) return null;
  if (token.length > 8192 || tenantId.length > 160) return null;
  return { token, tenantId };
}

async function fetchGatewayJson<T>(
  baseUrl: string,
  path: string,
  auth: WorkspaceAuthContext,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${auth.token}`,
        "X-Tenant-Id": auth.tenantId,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const json = (await res.json()) as T;
    return { ok: true, status: res.status, data: json };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

function summarizeBucketRouting(
  records: UsageMeteringRecord[],
  traceByReqId: Map<string, RequestTraceRecord>
) {
  let autoCount = 0;
  let directCount = 0;
  let candidatesSum = 0;
  let candidatesDecisions = 0;
  let failoverCount = 0;
  let cascadeCount = 0;
  const strategyCounts = new Map<string, number>();
  const profileCounts = new Map<string, number>();
  const intentCounts = new Map<string, number>();
  const modelMap = new Map<
    string,
    {
      modelKey: string;
      requests: number;
      succeeded: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      costSum: number;
      hasCost: boolean;
      latSum: number;
    }
  >();

  for (const u of records) {
    const tr = traceByReqId.get(u.requestId);
    const rd = tr?.routingDecision;
    if (rd?.mode === "auto") autoCount += 1;
    else directCount += 1;

    const strat = rd?.strategy ?? (rd?.mode === "auto" ? "predictive" : "direct");
    strategyCounts.set(strat, (strategyCounts.get(strat) ?? 0) + 1);
    if (rd?.resolvedProfile) {
      profileCounts.set(rd.resolvedProfile, (profileCounts.get(rd.resolvedProfile) ?? 0) + 1);
    }
    const intent = rd?.promptAnalysis?.intent
      ? `${rd.promptAnalysis.intent.replace(/_/g, " ")} (${rd.promptAnalysis.complexityTier})`
      : rd?.detectedTaskCategory
        ? rd.detectedTaskCategory.replace(/_/g, " ")
        : null;
    if (intent) intentCounts.set(intent, (intentCounts.get(intent) ?? 0) + 1);

    const cands = rd?.candidatesEvaluated?.length ?? 0;
    if (cands > 0) {
      candidatesSum += cands;
      candidatesDecisions += 1;
    }
    failoverCount += rd?.fallbackEvents?.length ?? 0;
    cascadeCount += rd?.cascadeEvents?.filter((c) => c.escalated).length ?? 0;

    const modelKey = `${u.servingProvider}/${u.modelId}`;
    const m = modelMap.get(modelKey) ?? {
      modelKey,
      requests: 0,
      succeeded: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costSum: 0,
      hasCost: false,
      latSum: 0,
    };
    m.requests += 1;
    if (u.status === "succeeded") m.succeeded += 1;
    m.inputTokens += u.inputTokens || 0;
    m.outputTokens += u.outputTokens || 0;
    m.totalTokens += u.totalTokens || 0;
    m.latSum += u.latencyMs || 0;
    const c = resolveRecordCostUsd(u);
    if (c != null) {
      m.costSum += c;
      m.hasCost = true;
    }
    modelMap.set(modelKey, m);
  }

  const total = records.length;
  const models = Array.from(modelMap.values()).sort((a, b) => b.requests - a.requests);
  const strategies = Array.from(strategyCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} (${v})`);
  const profiles = Array.from(profileCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} (${v})`);
  const intents = Array.from(intentCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${v}`);

  return {
    total,
    autoCount,
    directCount,
    autoPct: total > 0 ? Number(((autoCount / total) * 100).toFixed(1)) : 0,
    avgCandidates:
      candidatesDecisions > 0 ? Math.round(candidatesSum / candidatesDecisions) : 0,
    failoverCount,
    cascadeCount,
    strategies,
    profiles,
    intents,
    models,
  };
}

/**
 * Pure deterministic builder that transforms live tenant Gateway/Firestore records into
 * structured authoritative briefings for the Copilot Supervisor, Specialists, and Live Voice.
 */
export function buildLiveWorkspaceBrief(
  raw: LiveWorkspaceRawData,
  options?: { focus?: string; nowMs?: number }
): LiveWorkspaceBrief {
  const nowMs = options?.nowMs ?? Date.now();
  const fetchedAtIso = new Date(nowMs).toISOString();
  const tenantName = raw.overview?.tenantName || raw.tenantId;

  const reconciled = enrichUsageWithTraces(raw.usage, raw.requestTraces);
  const traceByReqId = new Map(raw.requestTraces.map((tr) => [tr.requestId, tr]));
  const projectById = new Map(raw.projects.map((p) => [p.projectId, p]));

  const traffic = computeTrafficShareAnalytics(reconciled);
  const appStatsById = computePlatformAnalytics(
    raw.applications,
    reconciled,
    [],
    raw.apiKeys
  );
  const ops = computeGatewayOperationsSnapshot({
    providers: raw.providers,
    usage: reconciled,
    requestTraces: raw.requestTraces,
    applications: raw.applications,
    apiKeys: raw.apiKeys,
    routingPolicies: raw.routingPolicies,
    circuits: raw.circuits,
    budgets: raw.budgets,
    cacheStats: raw.cacheStats,
    nowMs,
  });

  // Group reconciled usage by resolved app scope bucket
  const usageByScope = new Map<string, UsageMeteringRecord[]>();
  for (const u of reconciled) {
    const bucket = resolveRecordAppScopeId(u, raw.applications, raw.apiKeys);
    const list = usageByScope.get(bucket) ?? [];
    list.push(u);
    usageByScope.set(bucket, list);
  }

  const totalRequests = Math.max(traffic.totalRequests, raw.overview?.totalRequests ?? 0);
  const totalTokens = Math.max(traffic.totalTokens, raw.overview?.totalTokens ?? 0);
  const estCost =
    traffic.totalCostUsd != null
      ? traffic.totalCostUsd
      : raw.overview?.estimatedCostUsd ?? null;
  const enabledModelsCount =
    raw.overview?.availableModels ?? raw.models.filter((m) => m.enabled).length;

  // Identify highest vs lowest avg-cost active models to help explain cost savings factually
  const pricedActiveModels = traffic.models
    .filter((m) => m.costUsd != null && m.requests > 0)
    .map((m) => ({
      key: m.key,
      requests: m.requests,
      totalCost: m.costUsd as number,
      avgCostPerReq: (m.costUsd as number) / m.requests,
      avgTokensPerReq: Math.round(m.totalTokens / m.requests),
      avgLatencyMs: m.avgLatencyMs,
    }))
    .sort((a, b) => a.avgCostPerReq - b.avgCostPerReq);

  const lines: string[] = [];

  lines.push(`# LIVE TENANT WORKSPACE TELEMETRY (Authoritative Firestore + Cloud Run Gateway)`);
  lines.push(
    `- Workspace: ${tenantName} (tenantId: ${raw.tenantId}, role: ${raw.overview?.role ?? "member"}, snapshot: ${fetchedAtIso})`
  );
  lines.push(
    `- Combined Workspace Totals: ${totalRequests} total requests (${traffic.succeededRequests} succeeded / ${traffic.failedRequests} failed, ${
      traffic.totalRequests > 0
        ? `${((traffic.succeededRequests / traffic.totalRequests) * 100).toFixed(1)}% success`
        : "no calls yet"
    }) | ${totalTokens.toLocaleString()} total tokens (${traffic.totalInputTokens.toLocaleString()} in / ${traffic.totalOutputTokens.toLocaleString()} out) | Verified Est. Cost: ${formatUsdCost(estCost)}${
      raw.overview?.actualCostUsd != null
        ? ` (Actual billed: ${formatUsdCost(raw.overview.actualCostUsd)})`
        : ""
    } | Avg Latency: ${traffic.avgLatencyMs != null ? `${traffic.avgLatencyMs} ms` : "—"} (P50 ${
      ops.loadBalancer.p50LatencyMs != null ? `${ops.loadBalancer.p50LatencyMs} ms` : "—"
    }, P95 ${ops.loadBalancer.p95LatencyMs != null ? `${ops.loadBalancer.p95LatencyMs} ms` : "—"})`
  );
  lines.push(
    `- Workspace Inventory: ${raw.projects.length} project(s), ${raw.applications.length} registered app(s), ${raw.apiKeys.filter((k) => k.status === "active").length} active virtual key(s) (${raw.apiKeys.length} total), ${ops.loadBalancer.activeEndpointsCount}/${ops.loadBalancer.totalEndpointsCount} active provider endpoint(s) (${ops.loadBalancer.bypassedEndpointsCount} bypassed), ${enabledModelsCount} enabled model(s) (${traffic.models.length} actively serving traffic), ${raw.routingPolicies.length} routing policy(ies), ${raw.agents.length} agent(s), ${raw.pipelines.length} pipeline(s), ${raw.mcpServers.length} MCP server(s).`
  );

  // Projects
  if (raw.projects.length > 0) {
    lines.push("");
    lines.push(`## PROJECTS (${raw.projects.length})`);
    for (const p of raw.projects) {
      const linkedApps = raw.applications
        .filter((a) => a.projectId === p.projectId)
        .map((a) => a.name);
      lines.push(
        `- ${p.name} (${p.projectId}, env: ${p.environment}): ${linkedApps.length} app(s) [${linkedApps.join(", ") || "none"}]`
      );
    }
  }

  // Per-Application Detailed Metrics & Intelligent Routing Breakdown
  lines.push("");
  lines.push(`## REGISTERED APPLICATIONS & PER-APP METRICS (${raw.applications.length})`);
  if (raw.applications.length === 0) {
    lines.push("- No applications registered yet.");
  } else {
    for (const app of raw.applications) {
      const s = appStatsById.get(app.applicationId);
      const appRecords = usageByScope.get(app.applicationId) ?? [];
      const rt = summarizeBucketRouting(appRecords, traceByReqId);
      const proj = app.projectId ? projectById.get(app.projectId) : null;
      const keys = getKeysForApplication(app, raw.apiKeys, raw.applications);
      const activeKeys = keys.filter((k) => k.status === "active");

      lines.push(
        `### App: ${app.name} (id: ${app.applicationId}, status: ${app.status}, project: ${proj?.name ?? "Unassigned"}, defaultProfile: ${app.defaultRoutingProfile}${
          app.monthlyBudgetUsd != null ? `, monthlyBudget: $${app.monthlyBudgetUsd}` : ""
        })`
      );
      lines.push(
        `- Traffic & Cost: ${s?.requests ?? 0} requests (${s?.succeeded ?? 0} ok / ${s?.failed ?? 0} failed${
          (s?.requests ?? 0) > 0 ? `, ${(s?.successRatePct ?? 0).toFixed(1)}% success` : ""
        }) | Tokens: ${(s?.totalTokens ?? 0).toLocaleString()} (${(s?.inputTokens ?? 0).toLocaleString()} in / ${(s?.outputTokens ?? 0).toLocaleString()} out) | Est. Cost: ${formatUsdCost(s?.costUsd)} | Avg Latency: ${
          s?.avgLatencyMs != null ? `${s.avgLatencyMs} ms` : "—"
        }`
      );
      lines.push(
        `- Bound Virtual Keys (${activeKeys.length} active / ${keys.length} total): ${
          keys.length > 0
            ? keys
                .map(
                  (k) =>
                    `"${k.label}" (${k.keyPrefix}_••, status: ${k.status}${
                      k.rateLimitRpm ? `, ${k.rateLimitRpm} RPM` : ""
                    })`
                )
                .join("; ")
            : "NONE bound yet — traffic for this app cannot authenticate via a scoped key until a virtual key is bound to this application."
        }`
      );
      if (rt.total > 0) {
        lines.push(
          `- Gateway Routing Behavior: ${
            rt.autoCount > 0
              ? `YES — Intelligent Auto Mode routed ${rt.autoCount}/${rt.total} requests (${rt.autoPct}% Auto, ${rt.directCount} Direct)`
              : `Direct Mode only (${rt.directCount}/${rt.total} requests; Auto Mode not invoked yet)`
          } | Strategies: ${rt.strategies.join(", ") || "direct"} | Profiles: ${rt.profiles.join(", ") || app.defaultRoutingProfile} | Avg Candidates Evaluated: ${rt.avgCandidates} | Failovers: ${rt.failoverCount} | Cascades: ${rt.cascadeCount}${
            rt.intents.length > 0 ? ` | Detected Intents: ${rt.intents.join(", ")}` : ""
          }`
        );
        lines.push(
          `- Models Selected for ${app.name} (${rt.models.length}): ${rt.models
            .map((m) => {
              const avgCost =
                m.hasCost && m.requests > 0 ? formatUsdCost(m.costSum / m.requests) : "N/A";
              return `${m.modelKey} (${m.requests} req, ${m.totalTokens.toLocaleString()} tok, total ${formatUsdCost(m.hasCost ? m.costSum : null)}, avg ${avgCost}/req, avg ${Math.round(m.latSum / m.requests)} ms)`;
            })
            .join(" | ")}`
        );
      } else {
        lines.push(
          `- Gateway Routing Behavior: 0 metered requests recorded for ${app.name} so far (configured defaultRoutingProfile: ${app.defaultRoutingProfile}; once ${app.name} sends requests with model="auto" using a virtual key scoped to this app, RouteLLM's Intelligent Router will automatically select economical/optimal models).`
        );
      }
    }
  }

  // Console / Playground & Unbound API Key Traffic Buckets
  const consoleRecords = usageByScope.get(CONSOLE_UNSCOPED_APP_ID) ?? [];
  const unboundRecords = usageByScope.get(UNSCOPED_API_KEY_SCOPE_ID) ?? [];
  if (consoleRecords.length > 0 || unboundRecords.length > 0) {
    lines.push("");
    lines.push(`## NON-APP WORKSPACE TRAFFIC BUCKETS`);
    if (consoleRecords.length > 0) {
      const cAnalytics = computeTrafficShareAnalytics(consoleRecords);
      const cRt = summarizeBucketRouting(consoleRecords, traceByReqId);
      lines.push(
        `- Console / Playground (direct admin UI testing): ${cAnalytics.totalRequests} req (${cAnalytics.succeededRequests} ok / ${cAnalytics.failedRequests} failed), ${cAnalytics.totalTokens.toLocaleString()} tok, Est. Cost ${formatUsdCost(cAnalytics.totalCostUsd)}, Avg ${cAnalytics.avgLatencyMs ?? "—"} ms | Auto: ${cRt.autoCount} / Direct: ${cRt.directCount} | Top Models: ${cRt.models
          .slice(0, 5)
          .map((m) => `${m.modelKey} (${m.requests})`)
          .join(", ")}`
      );
    }
    if (unboundRecords.length > 0) {
      const uAnalytics = computeTrafficShareAnalytics(unboundRecords);
      const uRt = summarizeBucketRouting(unboundRecords, traceByReqId);
      lines.push(
        `- Unbound / Archived API Keys (external calls not bound to a named app): ${uAnalytics.totalRequests} req (${uAnalytics.succeededRequests} ok / ${uAnalytics.failedRequests} failed), ${uAnalytics.totalTokens.toLocaleString()} tok, Est. Cost ${formatUsdCost(uAnalytics.totalCostUsd)} | Auto: ${uRt.autoCount} / Direct: ${uRt.directCount} | Top Models: ${uRt.models
          .slice(0, 5)
          .map((m) => `${m.modelKey} (${m.requests})`)
          .join(", ")}`
      );
    }
  }

  // Live Gateway Runtime Engines & Load Balancer Pool
  lines.push("");
  lines.push(`## LIVE AI GATEWAY RUNTIME ENGINES & LOAD BALANCER POOL`);
  lines.push(
    `- Load Balancer: ${ops.loadBalancer.algorithm} (${ops.loadBalancer.enabled ? "ROUND-ROBIN ON" : "PRIORITY ORDER"}) | ${ops.loadBalancer.activeEndpointsCount}/${ops.loadBalancer.totalEndpointsCount} active endpoints (${ops.loadBalancer.bypassedEndpointsCount} bypassed) | Throughput: ${ops.loadBalancer.requestsLast5m} req (5m) / ${ops.loadBalancer.requestsLast60m} req (1h) | P50: ${ops.loadBalancer.p50LatencyMs ?? "—"} ms, P95: ${ops.loadBalancer.p95LatencyMs ?? "—"} ms`
  );
  for (const ep of ops.loadBalancer.endpoints) {
    lines.push(
      `  * Endpoint ${ep.name} (${ep.servingProvider}, ${ep.connectionId}): state=${ep.poolState.toUpperCase()} | P${ep.priority} | weight=${ep.weightPct}% | loadShare=${ep.loadSharePct}% (${ep.requests} req) | success=${
        ep.successRatePct != null ? `${ep.successRatePct}%` : "—"
      } | avgLatency=${ep.avgLatencyMs != null ? `${ep.avgLatencyMs} ms` : "—"} | tokens=${ep.totalTokens.toLocaleString()} | cost=${formatUsdCost(ep.costUsd)} | discoveredModels=${ep.discoveredModelsCount} | circuit=${ep.circuitState}${
        ep.lastError ? ` | error="${scrubPotentialSecrets(ep.lastError)}"` : ""
      }`
    );
  }
  lines.push(
    `- Circuit Breakers & Failover: ${ops.circuitBreaker.healthyCircuits} healthy, ${ops.circuitBreaker.degradedCircuits} degraded, ${ops.circuitBreaker.openCircuits} open, ${ops.circuitBreaker.halfOpenCircuits} half-open | ${ops.circuitBreaker.failoverRecoveries} failover recoveries | ${ops.circuitBreaker.cascadeEscalations} cascade escalations | ${ops.circuitBreaker.bypassedEndpointsCount} unhealthy hub(s) bypassed`
  );
  lines.push(
    `- Intelligent Router Engine: ${ops.routingEngine.autoSharePct}% Auto (${ops.routingEngine.autoCount} auto / ${ops.routingEngine.directCount} direct) | avg ${ops.routingEngine.avgCandidatesScored} candidates evaluated | ${ops.routingEngine.totalExcludedByPolicy} policy exclusions | ${ops.routingEngine.activePoliciesCount} active policies | Privacy Lock: ${ops.routingEngine.privacyLockEnabled ? "ON" : "OFF"} | PII flagged: ${ops.routingEngine.piiFlaggedCount}`
  );
  lines.push(
    `- Unified API Translator: ${ops.protocolTranslation.chatCount} chat (/v1/chat/completions), ${ops.protocolTranslation.responsesCount} responses (/v1/responses), ${ops.protocolTranslation.embeddingsCount} embeddings (/v1/embeddings) | ${ops.protocolTranslation.streamingCount} SSE streaming / ${ops.protocolTranslation.syncCount} sync JSON | ${ops.protocolTranslation.maxCompletionTokenAdaptations} automatic max_completion_tokens parameter rewrites`
  );
  lines.push(
    `- Auth, Rate Limits & Budgets: ${ops.guardrails.apiKeyAuthCount} virtual-key calls / ${ops.guardrails.firebaseAuthCount} web-console calls | ${ops.guardrails.activeVirtualKeysCount} active virtual keys (${
      ops.guardrails.maxRpmCap ? `up to ${ops.guardrails.maxRpmCap} RPM` : "default RPM"
    }) | ${ops.guardrails.rateLimitedOrBlockedCount} blocked/auth-failed | ${ops.guardrails.budgetsCount} budget(s) (${
      ops.guardrails.budgetsCount > 0
        ? `$${ops.guardrails.totalBudgetSpentUsd.toFixed(4)} / $${ops.guardrails.totalBudgetLimitUsd.toFixed(2)}`
        : "none configured"
    })`
  );
  lines.push(
    `- Semantic Cache: ${ops.semanticCache.entriesCount} cached entries | ${ops.semanticCache.cacheHits} hits / ${ops.semanticCache.cacheMisses} misses (${
      ops.semanticCache.hitRatePct != null ? `${ops.semanticCache.hitRatePct}% hit rate` : "Standby"
    })`
  );

  // Active Models Ranked Table + Cost Savings Benchmark
  if (traffic.models.length > 0) {
    lines.push("");
    lines.push(`## ACTIVE MODELS SERVING LIVE TRAFFIC (${traffic.models.length})`);
    for (const m of traffic.models.slice(0, 15)) {
      lines.push(
        `- ${m.key}: ${m.requests} req (${m.trafficSharePct.toFixed(1)}% share) | ${m.inputTokens.toLocaleString()} in / ${m.outputTokens.toLocaleString()} out (${m.totalTokens.toLocaleString()} tok) | Est. Cost ${formatUsdCost(m.costUsd)} | Avg ${m.avgLatencyMs ?? "—"} ms | ${m.successRatePct.toFixed(0)}% success`
      );
    }
    if (pricedActiveModels.length >= 2) {
      const cheapest = pricedActiveModels[0];
      const priciest = pricedActiveModels[pricedActiveModels.length - 1];
      lines.push(
        `- Cost Optimization Observation: Lowest measured cost/req is ${cheapest.key} (${formatUsdCost(cheapest.avgCostPerReq)}/req, ${cheapest.requests} req) vs highest measured cost/req ${priciest.key} (${formatUsdCost(priciest.avgCostPerReq)}/req, ${priciest.requests} req).`
      );
    }
  }

  // Recent Live Action Tape
  if (ops.recentActions.length > 0) {
    lines.push("");
    lines.push(`## RECENT LIVE GATEWAY ACTION TAPE (Latest ${Math.min(10, ops.recentActions.length)})`);
    for (const act of ops.recentActions.slice(0, 10)) {
      lines.push(
        `- [${act.createdAt}] ${act.sourceLabel} -> ${act.modelKey} (${act.status}) | ${act.authBadge} | Analyze: ${act.analysisBadge} | Route: ${act.routingBadge} | LB: ${act.loadBalancerTarget} | ${act.endpoint}${act.stream ? " SSE" : ""} | ${act.totalTokens} tok | ${formatUsdCost(act.costUsd)} | ${Math.round(act.latencyMs)} ms${
          act.hadFailover ? " | FAILOVER_RECOVERED" : ""
        }${act.hadCascade ? " | CASCADE_ESCALATED" : ""}${
          act.errorMessage ? ` | err="${scrubPotentialSecrets(act.errorMessage)}"` : ""
        }`
      );
    }
  }

  // Optional focus emphasis for voice tool queries
  if (options?.focus?.trim()) {
    lines.unshift(`Requested Telemetry Focus: ${options.focus.trim()}`);
  }

  // Compact Voice Summary (<= 2600 chars) so Realtime Voice knows live stats immediately
  const appOneLiners = raw.applications.map((app) => {
    const s = appStatsById.get(app.applicationId);
    const appRecords = usageByScope.get(app.applicationId) ?? [];
    const rt = summarizeBucketRouting(appRecords, traceByReqId);
    const topModels = rt.models
      .slice(0, 3)
      .map((m) => `${m.modelKey} (${m.requests})`)
      .join(", ");
    return `${app.name}: ${s?.requests ?? 0} req, ${(s?.totalTokens ?? 0).toLocaleString()} tok, ${formatUsdCost(s?.costUsd)}, ${
      rt.total > 0 ? `${rt.autoPct}% Auto, models: ${topModels}` : `0 req yet (default ${app.defaultRoutingProfile})`
    }`;
  });

  const voiceLines = [
    `LIVE WORKSPACE SNAPSHOT (${tenantName}, ${fetchedAtIso}):`,
    `Totals: ${totalRequests} requests (${traffic.succeededRequests} ok, ${traffic.failedRequests} failed), ${totalTokens.toLocaleString()} tokens, verified est. cost ${formatUsdCost(estCost)}, avg latency ${traffic.avgLatencyMs ?? "—"} ms (P50 ${ops.loadBalancer.p50LatencyMs ?? "—"} ms, P95 ${ops.loadBalancer.p95LatencyMs ?? "—"} ms).`,
    `Load Balancer: ${ops.loadBalancer.algorithm}, ${ops.loadBalancer.activeEndpointsCount}/${ops.loadBalancer.totalEndpointsCount} active (${ops.loadBalancer.bypassedEndpointsCount} bypassed), ${ops.circuitBreaker.failoverRecoveries} failovers, ${ops.routingEngine.autoSharePct}% Auto (${ops.routingEngine.autoCount} auto / ${ops.routingEngine.directCount} direct).`,
    `Apps (${raw.applications.length}): ${appOneLiners.join(" | ") || "none"}.`,
    `Top Active Models: ${traffic.models
      .slice(0, 6)
      .map((m) => `${m.key} (${m.requests} req, ${formatUsdCost(m.costUsd)})`)
      .join("; ") || "none"}.`,
    `Bypassed Endpoints: ${
      ops.loadBalancer.endpoints
        .filter((e) => e.poolState === "bypassed")
        .map((e) => `${e.name} ${e.connectionId} (${scrubPotentialSecrets(e.lastError) || "unhealthy"})`)
        .join("; ") || "none"
    }.`,
  ];

  return {
    tenantId: raw.tenantId,
    tenantName,
    fetchedAtIso,
    promptContextText: lines.join("\n").slice(0, 12_000),
    voiceSummaryText: voiceLines.join("\n").slice(0, 2600),
    summaryMeta: {
      tenantName,
      totalRequests,
      appsCount: raw.applications.length,
      activeProvidersCount: ops.loadBalancer.activeEndpointsCount,
      bypassedProvidersCount: ops.loadBalancer.bypassedEndpointsCount,
      activeModelsCount: traffic.models.length,
    },
  };
}

/**
 * Fetches live, authoritative, tenant-isolated workspace telemetry from RouteLLM Gateway
 * using the signed-in user's own Firebase ID token + active tenantId.
 * Returns null gracefully when unauthenticated, unauthorized, or gateway is unreachable.
 */
export async function fetchLiveWorkspaceSnapshot(
  auth: WorkspaceAuthContext | null | undefined,
  options?: { focus?: string; timeoutMs?: number }
): Promise<LiveWorkspaceBrief | null> {
  if (!auth?.token || !auth?.tenantId) return null;

  const baseUrl = getServerGatewayBaseUrl();
  const timeoutMs = options?.timeoutMs ?? 4500;

  // Fetch core overview + telemetry endpoints in parallel (each independently fault-tolerant)
  const [
    overviewRes,
    providersRes,
    modelsRes,
    usageRes,
    tracesRes,
    appsRes,
    projectsRes,
    keysRes,
    policiesRes,
    circuitsRes,
    budgetsRes,
    costIntelRes,
    cacheRes,
    agentsRes,
    pipelinesRes,
    mcpRes,
  ] = await Promise.all([
    fetchGatewayJson<OverviewMetricsResponse>(baseUrl, "/v1/metrics/overview", auth, timeoutMs),
    fetchGatewayJson<ProviderConnectionRecord[]>(baseUrl, "/v1/providers", auth, timeoutMs),
    fetchGatewayJson<ModelRegistryEntry[]>(baseUrl, "/v1/models", auth, timeoutMs),
    fetchGatewayJson<UsageMeteringRecord[]>(baseUrl, "/v1/usage?limit=100", auth, timeoutMs),
    fetchGatewayJson<RequestTraceRecord[]>(baseUrl, "/v1/requests?limit=100", auth, timeoutMs),
    fetchGatewayJson<ApplicationRecord[]>(baseUrl, "/v1/applications?limit=100", auth, timeoutMs),
    fetchGatewayJson<ProjectRecord[]>(baseUrl, "/v1/projects", auth, timeoutMs),
    fetchGatewayJson<ApiKeyRecord[]>(baseUrl, "/v1/api-keys", auth, timeoutMs),
    fetchGatewayJson<RoutingPolicyRecord[]>(baseUrl, "/v1/routing/policies", auth, timeoutMs),
    fetchGatewayJson<CircuitBreakerSnapshot[]>(baseUrl, "/v1/routing/circuits", auth, timeoutMs),
    fetchGatewayJson<BudgetRecord[]>(baseUrl, "/v1/billing/budgets", auth, timeoutMs),
    fetchGatewayJson<CostIntelligenceSummary>(baseUrl, "/v1/billing/cost-intelligence", auth, timeoutMs),
    fetchGatewayJson<SemanticCacheStats>(baseUrl, "/v1/cache/stats", auth, timeoutMs),
    fetchGatewayJson<AgentRecord[]>(baseUrl, "/v1/agents", auth, timeoutMs),
    fetchGatewayJson<PipelineRecord[]>(baseUrl, "/v1/pipelines", auth, timeoutMs),
    fetchGatewayJson<McpServerRecord[]>(baseUrl, "/v1/mcp/servers", auth, timeoutMs),
  ]);

  // If authentication failed or none of the core tenant endpoints returned data, abort gracefully
  const hasAnyAuthData =
    overviewRes.ok ||
    usageRes.ok ||
    appsRes.ok ||
    providersRes.ok ||
    tracesRes.ok;

  if (!hasAnyAuthData) return null;

  return buildLiveWorkspaceBrief(
    {
      tenantId: auth.tenantId,
      overview: overviewRes.data,
      providers: providersRes.data ?? [],
      models: modelsRes.data ?? [],
      usage: usageRes.data ?? [],
      requestTraces: tracesRes.data ?? [],
      applications: appsRes.data ?? [],
      projects: projectsRes.data ?? [],
      apiKeys: keysRes.data ?? [],
      routingPolicies: policiesRes.data ?? [],
      circuits: circuitsRes.data ?? [],
      budgets: budgetsRes.data ?? [],
      costIntelligence: costIntelRes.data,
      cacheStats: cacheRes.data,
      agents: agentsRes.data ?? [],
      pipelines: pipelinesRes.data ?? [],
      mcpServers: mcpRes.data ?? [],
    },
    { focus: options?.focus }
  );
}

