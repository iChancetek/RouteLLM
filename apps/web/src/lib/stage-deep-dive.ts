import { DeepDiveContent, DeepDiveItem, DeepDiveTag } from "@/components/DeepDiveDrawer";
import {
  PRIMARY_RBY_PALETTE,
  buildModelPerformanceBars,
  buildProviderConnectionLinks,
  classifyUsageRecordToWorkload,
  computeTrafficShareAnalytics,
  formatCompactDateTimeStamp,
  formatDateTimeStamp,
  formatUsdCost,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";
import {
  AgentRecord,
  ApiKeyRecord,
  ApplicationRecord,
  ModelRegistryEntry,
  ProjectRecord,
  ProviderConnectionRecord,
  ProviderModelTelemetrySummary,
  RequestTraceRecord,
  RoutingPolicyRecord,
  UsageMeteringRecord,
} from "@/lib/types";
import { parseApplicationTypesFromDescription } from "@/lib/app-setup";
import {
  computePlatformAnalytics,
  enrichUsageWithTraces,
  getKeysForApplication,
  resolveRecordAppScopeId,
} from "@/lib/live-telemetry";

export interface StageDeepDiveContext {
  stageId: string;
  providers: ProviderConnectionRecord[];
  models: ModelRegistryEntry[];
  usage: UsageMeteringRecord[];
  requestTraces: RequestTraceRecord[];
  applications: ApplicationRecord[];
  apiKeys: ApiKeyRecord[];
  agents?: AgentRecord[];
  routingPolicies?: RoutingPolicyRecord[];
  telemetry?: ProviderModelTelemetrySummary[];
  onInspectUsage?: (u: UsageMeteringRecord) => void;
  onInspectRequestId?: (requestId: string) => void;
  onNavigate?: (sectionId: string) => void;
}

/**
 * Produces a genuinely distinct, multi-level DeepDiveContent for each of the
 * 4 RouteLLM Core Engine stages (Stage 1 Auth & Budgets, Stage 2 Prompt & Modality,
 * Stage 3 Strategy & Scoring, Stage 4 Execute, Failover & OTel) using authoritative
 * Firestore records only. Every KPI card, chart slice, bar, and row supports deeper drill-down.
 */
export function buildCoreStageDeepDive(ctx: StageDeepDiveContext): DeepDiveContent {
  const {
    stageId,
    providers,
    models,
    usage,
    requestTraces,
    applications,
    apiKeys,
    agents = [],
    routingPolicies = [],
    telemetry = [],
    onInspectUsage,
    onInspectRequestId,
    onNavigate,
  } = ctx;

  const analytics = computeTrafficShareAnalytics(usage);
  const appNameById = new Map(applications.map((a) => [a.applicationId, a.name]));
  const usageByReqId = new Map(usage.map((u) => [u.requestId, u]));
  const keyById = new Map(apiKeys.map((k) => [k.keyId, k]));

  const handleTraceClick = (requestId: string) => {
    if (onInspectRequestId) {
      onInspectRequestId(requestId);
      return;
    }
    const matchUsage = usageByReqId.get(requestId);
    if (matchUsage && onInspectUsage) {
      onInspectUsage(matchUsage);
    }
  };

  const makeModelDetail = (modelKey: string): DeepDiveContent =>
    buildModelDeepDive({
      modelKey,
      models,
      usage,
      applications,
      onInspectUsage,
      onInspectRequestId,
    });

  // ===========================================================================
  // STAGE 1: INTERCEPT, AUTHENTICATION, RATE LIMITS & BUDGETS
  // ===========================================================================
  if (stageId === "stage-1") {
    const activeKeys = apiKeys.filter((k) => k.status === "active");
    const inactiveKeys = apiKeys.filter((k) => k.status !== "active");
    const activeApps = applications.filter((a) => a.status === "active");
    const pausedApps = applications.filter((a) => a.status !== "active");

    const apiKeyTraces = requestTraces.filter((r) => r.authMode === "api_key");
    const consoleTraces = requestTraces.filter((r) => r.authMode !== "api_key");
    const apiKeyCalls = apiKeyTraces.length;
    const consoleCalls = consoleTraces.length;
    const totalTracked = requestTraces.length || usage.length;

    const toKeyItem = (k: ApiKeyRecord): DeepDiveItem => {
      const linkedApps = (k.applicationIds ?? []).map((id) => appNameById.get(id) ?? id);
      const keyTraces = requestTraces.filter((r) => r.apiKeyId === k.keyId);
      const keyReqCount = Math.max(k.requestCount ?? 0, keyTraces.length);
      const tags: DeepDiveTag[] = [
        ...linkedApps.map((name) => ({ label: `Platform: ${name}`, tone: "indigo" as const })),
        ...(k.rateLimitRpm ? [{ label: `${k.rateLimitRpm} RPM`, tone: "cyan" as const }] : []),
        ...(k.budgetLimitUsd != null
          ? [{ label: `$${k.budgetLimitUsd} cap`, tone: "amber" as const }]
          : []),
        ...(k.allowedProviders.length > 0
          ? [{ label: `Providers: ${k.allowedProviders.join(", ")}`, tone: "slate" as const }]
          : [{ label: "All tenant providers", tone: "slate" as const }]),
        {
          label: k.expiresAt
            ? `Expires ${formatCompactDateTimeStamp(k.expiresAt)}`
            : "Never expires",
          tone: "slate",
        },
      ];
      return {
        id: `key-${k.keyId}`,
        title: `${k.label} (${k.keyPrefix}_••••)`,
        subtitle: `HMAC-SHA256 Virtual Key · Scopes: ${k.scopes.join(", ")}`,
        badge: k.status,
        badgeTone: k.status === "active" ? "emerald" : "rose",
        metric: `${keyReqCount} req`,
        detailLines: [
          `Key ID: ${k.keyId} · Created: ${formatCompactDateTimeStamp(k.createdAt)} · Last used: ${
            k.lastUsedAt ? formatCompactDateTimeStamp(k.lastUsedAt) : "Never"
          }`,
          ...(k.rotationHistory && k.rotationHistory.length > 0
            ? [`Rotations logged: ${k.rotationHistory.length}`]
            : []),
        ],
        tags,
        detail: {
          eyebrow: "Virtual API Key Deep Dive",
          title: `${k.label} (${k.keyPrefix}_••••)`,
          subtitle: `Status: ${k.status.toUpperCase()} · Tenant-isolated HMAC-SHA256 gateway credential.`,
          accentColor: k.status === "active" ? "#10b981" : "#dc2626",
          kpis: [
            {
              label: "Metered Calls",
              value: String(keyReqCount),
              hint: k.lastUsedAt ? `Last used ${formatCompactDateTimeStamp(k.lastUsedAt)}` : "Awaiting traffic",
            },
            {
              label: "Rate Limit",
              value: k.rateLimitRpm ? `${k.rateLimitRpm} RPM` : "Default",
              hint: k.budgetLimitUsd != null ? `Cap: $${k.budgetLimitUsd}` : "No budget cap",
            },
            {
              label: "Expiration",
              value: k.expiresAt ? formatCompactDateTimeStamp(k.expiresAt) : "Never",
              hint: `${k.scopes.length} scope(s)`,
            },
          ],
          itemsTitle: `Requests Authenticated by ${k.label} (${keyTraces.length})`,
          items: keyTraces.slice(0, 20).map((tr) => ({
            id: `k-tr-${tr.requestId}`,
            title: `${tr.servingProvider}/${tr.resolvedModelId}`,
            subtitle: `${tr.endpoint} · ${tr.inputTokens} in / ${tr.outputTokens} out · ${formatCompactDateTimeStamp(tr.createdAt)}`,
            badge: tr.status,
            badgeTone: tr.status === "succeeded" ? "emerald" : "rose",
            metric: `${Math.round(tr.latencyMs)} ms`,
            onClick: () => handleTraceClick(tr.requestId),
          })),
          actionLabel: "Rotate / Manage API Keys",
          actionSection: "api-management",
        },
      };
    };

    const toAppItem = (app: ApplicationRecord): DeepDiveItem => {
      const appUsage = usage.filter((u) => u.applicationId === app.applicationId);
      const appTraces = requestTraces.filter((r) => r.applicationId === app.applicationId);
      const appStats = computeTrafficShareAnalytics(appUsage);
      const boundKeys = apiKeys.filter((k) => (k.applicationIds ?? []).includes(app.applicationId));
      return {
        id: `app-${app.applicationId}`,
        title: `Platform · ${app.name}`,
        subtitle: `ID: ${app.applicationId} · Default profile: ${app.defaultRoutingProfile}`,
        badge: app.status,
        badgeTone: app.status === "active" ? "indigo" : "amber",
        metric: `${Math.max(appUsage.length, appTraces.length)} live req`,
        detailLines: [
          app.description || "Registered external platform / copilot routing via RouteLLM Gateway.",
          `Bound Keys: ${boundKeys.length} · Tokens: ${appStats.totalTokens.toLocaleString()} · Est. Cost: ${formatUsdCost(appStats.totalCostUsd)}`,
        ],
        tags: [
          ...(app.monthlyBudgetUsd != null
            ? [{ label: `Monthly Cap: $${app.monthlyBudgetUsd}`, tone: "amber" as const }]
            : [{ label: "No monthly cap", tone: "slate" as const }]),
          ...boundKeys.slice(0, 3).map((k) => ({
            label: `Key: ${k.label} (${k.keyPrefix}_••)`,
            tone: "cyan" as const,
          })),
        ],
        detail: {
          eyebrow: "Connected Platform Deep Dive",
          title: app.name,
          subtitle: `Application ID: ${app.applicationId} · Default profile: ${app.defaultRoutingProfile}`,
          accentColor: "#2563eb",
          kpis: [
            {
              label: "Routed Calls",
              value: String(Math.max(appUsage.length, appTraces.length)),
              hint: `${appStats.succeededRequests} ok · ${appStats.failedRequests} failed`,
            },
            {
              label: "Tokens & Cost",
              value: appStats.totalTokens.toLocaleString(),
              hint: `Est. ${formatUsdCost(appStats.totalCostUsd)}`,
            },
            {
              label: "Bound Keys",
              value: String(boundKeys.length),
              hint: `${boundKeys.filter((k) => k.status === "active").length} active`,
            },
          ],
          itemsTitle: `Live Traffic & Keys for ${app.name}`,
          items: [
            ...boundKeys.map((k) => ({
              id: `app-k-${k.keyId}`,
              title: `Key · ${k.label} (${k.keyPrefix}_••••)`,
              subtitle: `Scopes: ${k.scopes.join(", ")} · ${k.requestCount ?? 0} req`,
              badge: k.status,
              badgeTone: (k.status === "active" ? "emerald" : "rose") as "emerald" | "rose",
              onClick: onNavigate ? () => onNavigate("api-management") : undefined,
            })),
            ...appUsage.slice(0, 15).map((u) => ({
              id: `app-u-${u.usageId}`,
              title: `${u.servingProvider}/${u.modelId}`,
              subtitle: `${u.inputTokens} in / ${u.outputTokens} out · Cost: ${formatUsdCost(resolveRecordCostUsd(u))} · ${formatCompactDateTimeStamp(u.createdAt)}`,
              badge: u.status,
              badgeTone: (u.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
              metric: `${Math.round(u.latencyMs)} ms`,
              onClick: () => handleTraceClick(u.requestId),
            })),
          ],
          actionLabel: "Manage Connected Platform",
          actionSection: "applications",
        },
      };
    };

    const toInterceptedTraceItem = (r: RequestTraceRecord): DeepDiveItem => {
      const sourceName = r.applicationId
        ? appNameById.get(r.applicationId) ?? r.applicationId
        : r.authMode === "api_key"
          ? "Virtual API Key"
          : "RouteLLM Console / Playground";
      const keyLabel = r.apiKeyId ? keyById.get(r.apiKeyId)?.label ?? r.apiKeyId : null;
      return {
        id: `s1-req-${r.requestId}`,
        title: `${r.endpoint} · ${r.servingProvider}/${r.resolvedModelId}`,
        subtitle: `${sourceName}${keyLabel ? ` (${keyLabel})` : ""} · auth: ${r.authMode} · ${formatCompactDateTimeStamp(r.createdAt)}`,
        badge: r.status,
        badgeTone: r.status === "succeeded" ? "emerald" : "rose",
        metric: `${r.totalTokens} tok · ${Math.round(r.latencyMs)} ms`,
        onClick: () => handleTraceClick(r.requestId),
      };
    };

    // Nested Deep Dive 1A: Active & All Virtual Keys
    const keysTotalCalls = apiKeys.reduce((acc, k) => acc + (k.requestCount ?? 0), 0);
    const keysStatusDonut = [
      ...(activeKeys.length > 0
        ? [
            {
              id: "active-keys",
              label: "Active Keys",
              value: activeKeys.length,
              color: "#2563eb",
              gradientTo: "#60a5fa",
              depthColor: "#1e40af",
            },
          ]
        : []),
      ...(inactiveKeys.length > 0
        ? [
            {
              id: "inactive-keys",
              label: "Revoked / Expired",
              value: inactiveKeys.length,
              color: "#dc2626",
              gradientTo: "#f87171",
              depthColor: "#991b1b",
            },
          ]
        : []),
    ];

    const virtualKeysDeepDive: DeepDiveContent = {
      eyebrow: "Stage 1 Deep Dive · Virtual Key Governance",
      title: `Tenant Virtual Keys (${activeKeys.length} active · ${apiKeys.length} total)`,
      subtitle:
        "Complete inventory of active, rotated, revoked, and expired HMAC-SHA256 virtual keys scoped to this tenant. Click any key to inspect its traffic.",
      accentColor: "#2563eb",
      kpis: [
        {
          label: "Active Keys",
          value: String(activeKeys.length),
          hint: "Authorized for gateway calls",
          onClick: onNavigate ? () => onNavigate("api-management") : undefined,
        },
        {
          label: "Revoked / Expired",
          value: String(inactiveKeys.length),
          hint: "Blocked at Stage 1",
          onClick: onNavigate ? () => onNavigate("api-management") : undefined,
        },
        {
          label: "API Key Calls",
          value: String(Math.max(keysTotalCalls, apiKeyCalls)),
          hint: "Authenticated via rllm_live_*",
        },
      ],
      donut:
        keysStatusDonut.length > 0
          ? {
              title: "Virtual Key Lifecycle Status",
              centerLabel: "Keys",
              data: keysStatusDonut,
            }
          : undefined,
      itemsTitle: `All Tenant Virtual Keys (${apiKeys.length})`,
      items: apiKeys.map(toKeyItem),
      actionLabel: "Manage & Rotate API Keys",
      actionSection: "api-management",
    };

    // Nested Deep Dive 1B: Connected Platforms & Applications
    const platformTrafficCount = usage.filter((u) => Boolean(u.applicationId)).length;
    const platformsDeepDive: DeepDiveContent = {
      eyebrow: "Stage 1 Deep Dive · Connected Platforms",
      title: `Connected Platforms (${activeApps.length} active · ${applications.length} total)`,
      subtitle:
        "External apps, websites, and copilots registered with RouteLLM. Click any platform to inspect its bound keys, traffic, tokens, and cost.",
      accentColor: "#0284c7",
      kpis: [
        {
          label: "Active Platforms",
          value: String(activeApps.length),
          hint: `${pausedApps.length} paused`,
          onClick: onNavigate ? () => onNavigate("applications") : undefined,
        },
        {
          label: "Platform Calls",
          value: String(platformTrafficCount),
          hint: "Attributed via app-scoped keys",
        },
        {
          label: "Bound Keys",
          value: String(apiKeys.filter((k) => (k.applicationIds ?? []).length > 0).length),
          hint: "Virtual keys linked to apps",
          detail: virtualKeysDeepDive,
        },
      ],
      itemsTitle: `Registered Platforms & Applications (${applications.length})`,
      items: applications.map(toAppItem),
      actionLabel: "Open Applications & Setup Wizard",
      actionSection: "applications",
    };

    // Nested Deep Dive 1C: Verified Ingress Calls (API Key vs Console Split)
    const authSplitDonut = [
      ...(apiKeyCalls > 0
        ? [
            {
              id: "api_key",
              label: "Virtual API Key (rllm_live_*)",
              sublabel: "External apps & copilots",
              value: apiKeyCalls,
              requests: apiKeyCalls,
              color: "#2563eb",
              gradientTo: "#60a5fa",
              depthColor: "#1e40af",
            },
          ]
        : []),
      ...(consoleCalls > 0
        ? [
            {
              id: "firebase_user",
              label: "Console / Firebase Auth",
              sublabel: "Playground, Compare & Gateway UI",
              value: consoleCalls,
              requests: consoleCalls,
              color: "#eab308",
              gradientTo: "#fde047",
              depthColor: "#a16207",
            },
          ]
        : []),
    ];

    const makeAuthFilterDetail = (mode: "api_key" | "firebase_user"): DeepDiveContent => {
      const subset = mode === "api_key" ? apiKeyTraces : consoleTraces;
      return {
        eyebrow: "Stage 1 Deep Dive · Authentication Channel",
        title:
          mode === "api_key"
            ? `Virtual API Key Calls (${subset.length})`
            : `Console / Firebase Calls (${subset.length})`,
        subtitle:
          mode === "api_key"
            ? "Requests authenticated via HMAC-SHA256 rllm_live_* keys from external platforms and SDKs."
            : "Requests authenticated via verified Firebase Auth ID tokens from the RouteLLM web console.",
        accentColor: mode === "api_key" ? "#2563eb" : "#eab308",
        itemsTitle: `Matching Intercepted Requests (${subset.length})`,
        items: subset.slice(0, 25).map(toInterceptedTraceItem),
        actionLabel: mode === "api_key" ? "Manage API Keys" : "Open AI Gateway",
        actionSection: mode === "api_key" ? "api-management" : "ai-gateway",
      };
    };

    const ingressCallsDeepDive: DeepDiveContent = {
      eyebrow: "Stage 1 Deep Dive · Verified Ingress Audit",
      title: `Verified Ingress Calls (${totalTracked.toLocaleString()})`,
      subtitle:
        "Every authenticated request verified at the gateway perimeter. Click either auth channel card or any call below to inspect its full trace.",
      accentColor: "#2563eb",
      kpis: [
        {
          label: "API Key Auth",
          value: String(apiKeyCalls),
          hint: "rllm_live_* virtual keys",
          detail: makeAuthFilterDetail("api_key"),
        },
        {
          label: "Console Auth",
          value: String(consoleCalls),
          hint: "Firebase Auth ID tokens",
          detail: makeAuthFilterDetail("firebase_user"),
        },
        {
          label: "Success Rate",
          value:
            analytics.totalRequests > 0
              ? `${((analytics.succeededRequests / analytics.totalRequests) * 100).toFixed(1)}%`
              : "100%",
          hint: `${analytics.succeededRequests} ok · ${analytics.failedRequests} failed`,
        },
      ],
      donut:
        authSplitDonut.length > 0
          ? {
              title: "Authentication Mode Distribution",
              centerLabel: "Calls",
              data: authSplitDonut,
              detailById: {
                api_key: makeAuthFilterDetail("api_key"),
                firebase_user: makeAuthFilterDetail("firebase_user"),
              },
            }
          : undefined,
      itemsTitle: `All Recent Intercepted Calls (${requestTraces.length || usage.length})`,
      items:
        requestTraces.length > 0
          ? requestTraces.slice(0, 25).map(toInterceptedTraceItem)
          : usage.slice(0, 25).map((u) => ({
              id: `s1-u-${u.usageId}`,
              title: `${u.servingProvider}/${u.modelId}`,
              subtitle: `${u.applicationId ? appNameById.get(u.applicationId) ?? u.applicationId : "Console"} · ${u.totalTokens} tok · ${formatCompactDateTimeStamp(u.createdAt)}`,
              badge: u.status,
              badgeTone: u.status === "succeeded" ? "emerald" : "rose",
              metric: `${Math.round(u.latencyMs)} ms`,
              onClick: () => handleTraceClick(u.requestId),
            })),
      actionLabel: "Open Observability & Logs",
      actionSection: "observability",
    };

    // Ingress Source Breakdown (Connected Platforms vs Console) + Clickable Slices
    const sourceMap = new Map<string, RequestTraceRecord[]>();
    const fallbackSourceCounts = new Map<string, number>();
    if (requestTraces.length > 0) {
      for (const r of requestTraces) {
        const label = r.applicationId
          ? appNameById.get(r.applicationId) ?? r.applicationId
          : r.authMode === "api_key"
            ? "Virtual API Key (Unscoped)"
            : "RouteLLM Console / Playground";
        const arr = sourceMap.get(label) ?? [];
        arr.push(r);
        sourceMap.set(label, arr);
      }
    } else {
      for (const u of usage) {
        const label = u.applicationId
          ? appNameById.get(u.applicationId) ?? u.applicationId
          : "RouteLLM Console / Playground";
        fallbackSourceCounts.set(label, (fallbackSourceCounts.get(label) ?? 0) + 1);
      }
    }

    const sourceEntries: Array<[string, number]> =
      sourceMap.size > 0
        ? Array.from(sourceMap.entries()).map(([k, list]) => [k, list.length])
        : Array.from(fallbackSourceCounts.entries());

    const ingressDetailById: Record<string, DeepDiveContent> = {};
    const ingressDonut = sourceEntries
      .sort((a, b) => b[1] - a[1])
      .map(([label, count], idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        const matchingTraces = sourceMap.get(label) ?? [];
        ingressDetailById[label] = {
          eyebrow: "Stage 1 · Inbound Source Breakdown",
          title: `${label} (${count} calls)`,
          subtitle: "Filtered live gateway requests originating from this source.",
          accentColor: pal.hex,
          itemsTitle: `Requests from ${label}`,
          items: matchingTraces.slice(0, 20).map(toInterceptedTraceItem),
          actionLabel: "Manage Applications",
          actionSection: "applications",
        };
        return {
          id: label,
          label,
          sublabel: "verified requests",
          value: count,
          requests: count,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
        };
      });

    const items: DeepDiveItem[] = [
      ...activeKeys.map(toKeyItem),
      ...activeApps.map(toAppItem),
      ...requestTraces.slice(0, 6).map(toInterceptedTraceItem),
    ];

    return {
      eyebrow: "Stage 1 · Intercept, Authentication & Guardrails",
      title: "Stage 1 · Intercept, Auth & Budgets",
      subtitle:
        "Every inbound request is verified via Firebase ID token or HMAC-SHA256 virtual key, scoped to one tenant, and checked against RPM and budget caps before any provider call. Click any KPI card or chart slice to drill deeper.",
      accentColor: "#2563eb",
      kpis: [
        {
          label: "Active Virtual Keys",
          value: String(activeKeys.length),
          hint: `${apiKeys.length} total tenant keys`,
          detail: virtualKeysDeepDive,
        },
        {
          label: "Connected Platforms",
          value: String(activeApps.length),
          hint: `${applications.length} registered apps`,
          detail: platformsDeepDive,
        },
        {
          label: "Verified Ingress Calls",
          value: totalTracked.toLocaleString(),
          hint:
            requestTraces.length > 0
              ? `${apiKeyCalls} API key · ${consoleCalls} console`
              : "100% tenant-authenticated",
          detail: ingressCallsDeepDive,
        },
      ],
      donut:
        ingressDonut.length > 0
          ? {
              title: "Inbound Traffic by Connected Platform / Source",
              centerLabel: "Calls",
              data: ingressDonut,
              detailById: ingressDetailById,
            }
          : undefined,
      itemsTitle: "Active Virtual Keys, Connected Platforms & Intercepted Calls",
      items,
      actionLabel: "Manage API Keys & Guardrails",
      actionSection: "api-management",
    };
  }

  // ===========================================================================
  // STAGE 2: PROMPT, INTENT, COMPLEXITY & MODALITY ANALYSIS
  // ===========================================================================
  if (stageId === "stage-2") {
    const avgInputTokens =
      analytics.totalRequests > 0
        ? Math.round(analytics.totalInputTokens / analytics.totalRequests)
        : 0;
    const avgOutputTokens =
      analytics.totalRequests > 0
        ? Math.round(analytics.totalOutputTokens / analytics.totalRequests)
        : 0;

    // Group enabled models by modality
    const modalityMap = new Map<string, ModelRegistryEntry[]>();
    for (const m of models) {
      if (!m.enabled) continue;
      for (const mod of m.modalities ?? ["text"]) {
        const list = modalityMap.get(mod) ?? [];
        list.push(m);
        modalityMap.set(mod, list);
      }
    }

    // Aggregate detected task categories / complexity from real traces
    const taskTracesMap = new Map<string, RequestTraceRecord[]>();
    const fallbackTaskCounts = new Map<string, number>();
    let piiFlaggedCount = 0;
    let complexCount = 0;
    let moderateCount = 0;
    let simpleCount = 0;

    for (const tr of requestTraces) {
      const cat =
        tr.routingDecision?.detectedTaskCategory ||
        tr.routingDecision?.promptAnalysis?.intent ||
        "general_chat";
      const list = taskTracesMap.get(cat) ?? [];
      list.push(tr);
      taskTracesMap.set(cat, list);
      if (tr.routingDecision?.promptAnalysis?.dataSensitivity === "sensitive_pii") {
        piiFlaggedCount += 1;
      }
      const tier = tr.routingDecision?.promptAnalysis?.complexityTier;
      if (tier === "complex") complexCount += 1;
      else if (tier === "moderate") moderateCount += 1;
      else simpleCount += 1;
    }
    if (taskTracesMap.size === 0) {
      for (const u of usage) {
        const ch = classifyUsageRecordToWorkload(u, appNameById);
        fallbackTaskCounts.set(ch, (fallbackTaskCounts.get(ch) ?? 0) + 1);
      }
    }

    const toStage2TraceItem = (tr: RequestTraceRecord): DeepDiveItem => {
      const pa = tr.routingDecision?.promptAnalysis;
      const cat = tr.routingDecision?.detectedTaskCategory ?? "direct_pass_through";
      const tags: DeepDiveTag[] = [
        { label: `Intent: ${cat.replace(/_/g, " ")}`, tone: "indigo" },
        ...(pa?.complexityTier
          ? [
              {
                label: `Complexity: ${pa.complexityTier}`,
                tone:
                  pa.complexityTier === "complex"
                    ? ("rose" as const)
                    : pa.complexityTier === "moderate"
                      ? ("amber" as const)
                      : ("emerald" as const),
              },
            ]
          : []),
        ...(pa?.domain ? [{ label: pa.domain.replace(/_/g, " "), tone: "cyan" as const }] : []),
        {
          label: `Sensitivity: ${pa?.dataSensitivity ?? "standard"}`,
          tone: pa?.dataSensitivity === "sensitive_pii" ? "rose" : "slate",
        },
      ];
      return {
        id: `s2-${tr.requestId}`,
        title: `${tr.servingProvider}/${tr.resolvedModelId}`,
        subtitle: `Prompt: ${tr.inputTokens.toLocaleString()} in · Output: ${tr.outputTokens.toLocaleString()} out · Req ${tr.requestId}`,
        badge: pa?.complexityTier ?? (tr.routingDecision?.mode ?? "direct"),
        badgeTone: "cyan",
        metric: `${tr.totalTokens.toLocaleString()} tok`,
        tags,
        onClick: () => handleTraceClick(tr.requestId),
      };
    };

    const taskDetailById: Record<string, DeepDiveContent> = {};
    const taskEntries: Array<[string, number]> =
      taskTracesMap.size > 0
        ? Array.from(taskTracesMap.entries()).map(([k, list]) => [k, list.length])
        : Array.from(fallbackTaskCounts.entries());

    const taskDonut = taskEntries
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([cat, count], idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        const subset = taskTracesMap.get(cat) ?? [];
        taskDetailById[cat] = {
          eyebrow: "Stage 2 · Task Intent Classification",
          title: `Intent: ${cat.replace(/_/g, " ")} (${count})`,
          subtitle: "Prompts classified into this intent category by Stage 2 inspection.",
          accentColor: pal.hex,
          itemsTitle: `Classified Prompts (${subset.length})`,
          items: subset.slice(0, 20).map(toStage2TraceItem),
          actionLabel: "Open Intelligent Router",
          actionSection: "intelligent-router",
        };
        return {
          id: cat,
          label: cat.replace(/_/g, " "),
          sublabel: "classified prompts",
          value: count,
          requests: count,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
        };
      });

    const inputBarDetailById: Record<string, DeepDiveContent> = {};
    const inputBars = analytics.models.slice(0, 6).map((m, idx) => {
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      const avgIn = m.requests > 0 ? Math.round(m.inputTokens / m.requests) : 0;
      inputBarDetailById[m.key] = makeModelDetail(m.key);
      return {
        id: m.key,
        label: m.modelId,
        sublabel: `${m.inputTokens.toLocaleString()} total in · ${m.outputTokens.toLocaleString()} out`,
        value: avgIn,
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

    // Nested Deep Dive 2A: Token Distribution & Prompt Sizing
    const largestPrompts = [...usage].sort((a, b) => b.inputTokens - a.inputTokens).slice(0, 20);
    const tokenSizingDeepDive: DeepDiveContent = {
      eyebrow: "Stage 2 Deep Dive · Token Sizing & Context Budget",
      title: `Prompt & Output Token Profile (${analytics.totalTokens.toLocaleString()} total)`,
      subtitle:
        "Largest prompt contexts and input-to-output expansion ratios across live tenant requests.",
      accentColor: "#0284c7",
      kpis: [
        {
          label: "Total Input Tokens",
          value: analytics.totalInputTokens.toLocaleString(),
          hint: `Avg ${avgInputTokens.toLocaleString()} / req`,
        },
        {
          label: "Total Output Tokens",
          value: analytics.totalOutputTokens.toLocaleString(),
          hint: `Avg ${avgOutputTokens.toLocaleString()} / req`,
        },
        {
          label: "Output / Input Ratio",
          value:
            analytics.totalInputTokens > 0
              ? `${(analytics.totalOutputTokens / analytics.totalInputTokens).toFixed(2)}x`
              : "—",
          hint: "Completion expansion",
        },
      ],
      bars:
        inputBars.length > 0
          ? {
              title: "Average Input Tokens by Active Model",
              unit: "in tok",
              data: inputBars,
              detailById: inputBarDetailById,
            }
          : undefined,
      itemsTitle: "Largest Prompt Contexts (Sorted by Input Tokens)",
      items: largestPrompts.map((u) => ({
        id: `s2-tok-${u.usageId}`,
        title: `${u.servingProvider}/${u.modelId}`,
        subtitle: `${u.inputTokens.toLocaleString()} input · ${u.outputTokens.toLocaleString()} output · Cost: ${formatUsdCost(resolveRecordCostUsd(u))}`,
        badge: u.status,
        badgeTone: u.status === "succeeded" ? "emerald" : "rose",
        metric: `${u.totalTokens.toLocaleString()} tok`,
        onClick: () => handleTraceClick(u.requestId),
      })),
      actionLabel: "Open Cost & Usage Intelligence",
      actionSection: "cost-intelligence",
    };

    // Nested Deep Dive 2B: Enabled Modalities Catalog
    const modalityDonut = Array.from(modalityMap.entries())
      .sort((a, b) => b[1].length - a[1].length)
      .map(([mod, list], idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        return {
          id: mod,
          label: mod.replace(/_/g, " "),
          sublabel: "enabled models",
          value: list.length,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
        };
      });

    const modalitiesDeepDive: DeepDiveContent = {
      eyebrow: "Stage 2 Deep Dive · Modality & Capability Matrix",
      title: `Enabled Modalities (${modalityMap.size || 1})`,
      subtitle:
        "Modality capabilities discovered across your enabled tenant catalog used to filter eligible routes.",
      accentColor: "#2563eb",
      kpis: [
        {
          label: "Vision Models",
          value: String(models.filter((m) => m.enabled && m.supportsVision).length),
          hint: "Image input capable",
        },
        {
          label: "Tool-Calling",
          value: String(models.filter((m) => m.enabled && m.supportsTools).length),
          hint: "Function & MCP ready",
        },
        {
          label: "Reasoning Models",
          value: String(models.filter((m) => m.enabled && m.supportsReasoning).length),
          hint: "Deep multi-step reasoning",
        },
      ],
      donut:
        modalityDonut.length > 0
          ? {
              title: "Enabled Models by Modality",
              centerLabel: "Models",
              data: modalityDonut,
            }
          : undefined,
      itemsTitle: "Modality Groups in Tenant Catalog",
      items: Array.from(modalityMap.entries()).map(([mod, list]) => ({
        id: `mod-${mod}`,
        title: `Modality · ${mod.replace(/_/g, " ")}`,
        subtitle: `Sample models: ${list
          .slice(0, 4)
          .map((m) => m.modelId)
          .join(", ")}${list.length > 4 ? ` +${list.length - 4} more` : ""}`,
        badge: `${list.length} models`,
        badgeTone: "indigo",
        onClick: onNavigate ? () => onNavigate("model-marketplace") : undefined,
      })),
      actionLabel: "Browse Model Marketplace",
      actionSection: "model-marketplace",
    };

    // Nested Deep Dive 2C: Complexity & PII Sensitivity Audit
    const complexityDonut = [
      ...(simpleCount > 0
        ? [{ id: "simple", label: "Simple", value: simpleCount, color: "#2563eb", gradientTo: "#60a5fa", depthColor: "#1e40af" }]
        : []),
      ...(moderateCount > 0
        ? [{ id: "moderate", label: "Moderate", value: moderateCount, color: "#eab308", gradientTo: "#fde047", depthColor: "#a16207" }]
        : []),
      ...(complexCount > 0
        ? [{ id: "complex", label: "Complex", value: complexCount, color: "#dc2626", gradientTo: "#f87171", depthColor: "#991b1b" }]
        : []),
    ];

    const complexityAuditDeepDive: DeepDiveContent = {
      eyebrow: "Stage 2 Deep Dive · Complexity & PII Sensitivity Audit",
      title: `Prompt Complexity & Data Sensitivity (${requestTraces.length} inspected)`,
      subtitle:
        "Zero-LLM complexity scoring and PII detection powering cost-efficient routing and Privacy Lock enforcement.",
      accentColor: "#dc2626",
      kpis: [
        { label: "Complex Prompts", value: String(complexCount), hint: "High-reasoning tier" },
        { label: "Moderate / Simple", value: `${moderateCount} / ${simpleCount}`, hint: "Economical candidates" },
        { label: "PII Flagged", value: String(piiFlaggedCount), hint: "Triggers Privacy Lock" },
      ],
      donut:
        complexityDonut.length > 0
          ? {
              title: "Prompt Complexity Tier Distribution",
              centerLabel: "Prompts",
              data: complexityDonut,
            }
          : undefined,
      itemsTitle: "Inspected Prompts (Complex & PII First)",
      items: [...requestTraces]
        .sort((a, b) => {
          const aScore = a.routingDecision?.promptAnalysis?.complexityScore ?? 0;
          const bScore = b.routingDecision?.promptAnalysis?.complexityScore ?? 0;
          return bScore - aScore;
        })
        .slice(0, 20)
        .map(toStage2TraceItem),
      actionLabel: "Open Privacy & Governance",
      actionSection: "governance",
    };

    const items: DeepDiveItem[] =
      requestTraces.length > 0
        ? requestTraces.slice(0, 12).map(toStage2TraceItem)
        : usage.slice(0, 12).map((u) => ({
            id: `s2-u-${u.usageId}`,
            title: `${u.servingProvider}/${u.modelId}`,
            subtitle: `Input: ${u.inputTokens.toLocaleString()} tok · Output: ${u.outputTokens.toLocaleString()} tok · Ratio ${u.inputTokens > 0 ? (u.outputTokens / u.inputTokens).toFixed(1) : "—"}x`,
            badge: classifyUsageRecordToWorkload(u, appNameById),
            badgeTone: "indigo" as const,
            metric: `${u.totalTokens.toLocaleString()} tok`,
            onClick: onInspectUsage ? () => onInspectUsage(u) : undefined,
          }));

    return {
      eyebrow: "Stage 2 · Zero-LLM Prompt & Modality Analysis",
      title: "Stage 2 · Prompt & Modality Analysis",
      subtitle:
        "Sub-millisecond inspection extracting task intent, complexity tier, context token length, required modalities (text, vision, voice, tools), and PII sensitivity before model selection.",
      accentColor: "#0284c7",
      kpis: [
        {
          label: "Avg Prompt / Output",
          value: `${avgInputTokens.toLocaleString()} / ${avgOutputTokens.toLocaleString()}`,
          hint: "tokens per request",
          detail: tokenSizingDeepDive,
        },
        {
          label: "Enabled Modalities",
          value: String(modalityMap.size || 1),
          hint: Array.from(modalityMap.keys()).slice(0, 3).join(", ") || "text",
          detail: modalitiesDeepDive,
        },
        {
          label: "PII & Complex Flags",
          value: `${piiFlaggedCount} PII · ${complexCount} Complex`,
          hint:
            requestTraces.length > 0
              ? `Across ${requestTraces.length} inspected prompts`
              : "Live inspection armed",
          detail: complexityAuditDeepDive,
        },
      ],
      donut:
        taskDonut.length > 0
          ? {
              title: "Classified Task Intent / Workload Breakdown",
              centerLabel: "Prompts",
              data: taskDonut,
              detailById: taskDetailById,
            }
          : undefined,
      bars:
        inputBars.length > 0
          ? {
              title: "Average Input Tokens by Active Model",
              unit: "in tok",
              data: inputBars,
              detailById: inputBarDetailById,
            }
          : undefined,
      itemsTitle: "Recent Prompt & Token Inspections (Click for Full Trace)",
      items,
      actionLabel: "Open Intelligent Router",
      actionSection: "intelligent-router",
    };
  }

  // ===========================================================================
  // STAGE 3: STRATEGY, POLICY FILTERING & MULTI-FACTOR SCORING
  // ===========================================================================
  if (stageId === "stage-3") {
    const autoTraces = requestTraces.filter((r) => r.routingDecision?.mode === "auto");
    const directTraces = requestTraces.filter((r) => r.routingDecision?.mode !== "auto");
    const autoCount = autoTraces.length;
    const directCount = directTraces.length;
    const candCounts = requestTraces
      .map((r) => r.routingDecision?.candidatesEvaluated?.length ?? 0)
      .filter((n) => n > 0);
    const avgCandidates =
      candCounts.length > 0
        ? Math.round(candCounts.reduce((a, b) => a + b, 0) / candCounts.length)
        : analytics.models.length;

    const toPolicyItem = (pol: RoutingPolicyRecord): DeepDiveItem => ({
      id: `pol-${pol.policyId}`,
      title: `Policy · ${pol.name}${pol.isDefault ? " (Default)" : ""}`,
      subtitle: `Strategy: ${pol.defaultStrategy ?? "predictive"} · Profile: ${pol.defaultProfile} · Fallback: ${pol.allowCrossProviderFallback ? "Cross-Provider" : "Same-Provider"}`,
      badge: pol.enabled ? "active" : "disabled",
      badgeTone: pol.enabled ? "emerald" : "slate",
      detailLines: [
        `Max fallback attempts: ${pol.maxFallbackAttempts} · Allowed providers: ${
          pol.allowedProviders.length > 0 ? pol.allowedProviders.join(", ") : "All connected"
        }`,
      ],
      tags: [
        ...(pol.blockExternalOnSensitiveData
          ? [{ label: "Privacy Lock ON", tone: "rose" as const }]
          : []),
        ...(pol.enableLoadBalancing ? [{ label: "Load Balancing ON", tone: "cyan" as const }] : []),
        ...(pol.monthlyBudgetUsd != null
          ? [{ label: `Monthly Cap: $${pol.monthlyBudgetUsd}`, tone: "amber" as const }]
          : []),
      ],
      onClick: onNavigate ? () => onNavigate("routing-policies") : undefined,
    });

    const toDecisionItem = (tr: RequestTraceRecord): DeepDiveItem => {
      const rd = tr.routingDecision;
      const cands = rd?.candidatesEvaluated ?? [];
      const elig = cands.filter((c) => c.eligible).length;
      const excl = cands.length - elig;
      return {
        id: `s3-dec-${tr.requestId}`,
        title: `Selected ${tr.servingProvider}/${tr.resolvedModelId}`,
        subtitle: `Requested: "${tr.requestedModel}" · Strategy: ${rd?.strategy ?? "direct"} · Profile: ${rd?.resolvedProfile ?? "direct"}`,
        badge: rd?.mode ?? "direct",
        badgeTone: rd?.mode === "auto" ? "indigo" : "cyan",
        metric: cands.length > 0 ? `${elig}/${cands.length} eligible` : `${Math.round(tr.latencyMs)} ms`,
        detailLines:
          cands.length > 0
            ? [`Candidates scored: ${elig} eligible, ${excl} excluded by policy/capability filter.`]
            : undefined,
        onClick: () => handleTraceClick(tr.requestId),
      };
    };

    // Nested Deep Dive 3A: Routing Policies
    const policiesDeepDive: DeepDiveContent = {
      eyebrow: "Stage 3 Deep Dive · Deterministic Policy Authority",
      title: `Tenant Routing Policies (${routingPolicies.filter((p) => p.enabled).length} active · ${routingPolicies.length} total)`,
      subtitle:
        "Deterministic guardrails evaluated before multi-factor scoring (allowlists, Privacy Lock, fallback scope, and cost ceilings).",
      accentColor: "#eab308",
      kpis: [
        {
          label: "Active Policies",
          value: String(routingPolicies.filter((p) => p.enabled).length),
          hint: "Evaluated in Stage 3",
        },
        {
          label: "Privacy Lock",
          value: String(routingPolicies.filter((p) => p.blockExternalOnSensitiveData).length),
          hint: "Block external on PII",
        },
        {
          label: "Cross-Provider",
          value: String(routingPolicies.filter((p) => p.allowCrossProviderFallback).length),
          hint: "Multi-provider failover",
        },
      ],
      itemsTitle: `Configured Routing Policies (${routingPolicies.length})`,
      items: routingPolicies.map(toPolicyItem),
      actionLabel: "Edit Routing Policies",
      actionSection: "routing-policies",
    };

    // Nested Deep Dive 3B: Auto vs Direct Decisions
    const modeSplitDonut = [
      ...(autoCount > 0
        ? [{ id: "auto", label: "Auto Intelligent Route", value: autoCount, color: "#2563eb", gradientTo: "#60a5fa", depthColor: "#1e40af" }]
        : []),
      ...(directCount > 0
        ? [{ id: "direct", label: "Direct Model Pinning", value: directCount, color: "#eab308", gradientTo: "#fde047", depthColor: "#a16207" }]
        : []),
    ];

    const autoDirectDeepDive: DeepDiveContent = {
      eyebrow: "Stage 3 Deep Dive · Routing Mode Breakdown",
      title: `Auto vs Direct Routing (${autoCount} Auto · ${directCount} Direct)`,
      subtitle:
        "Compare requests routed automatically by RouteLLM against requests pinned directly to a specific provider/model.",
      accentColor: "#2563eb",
      kpis: [
        {
          label: "Auto Routed",
          value: String(autoCount),
          hint: "Dynamic model selection",
          detail: {
            eyebrow: "Stage 3 · Auto Intelligent Decisions",
            title: `Auto Routed Requests (${autoCount})`,
            subtitle: "Requests where RouteLLM evaluated candidates and chose the optimal model.",
            accentColor: "#2563eb",
            itemsTitle: "Auto Routed Calls",
            items: autoTraces.slice(0, 20).map(toDecisionItem),
            actionLabel: "Open Intelligent Router",
            actionSection: "intelligent-router",
          },
        },
        {
          label: "Direct Pinned",
          value: String(directCount),
          hint: "Exact model specified",
          detail: {
            eyebrow: "Stage 3 · Direct Pass-Through",
            title: `Direct Pinned Requests (${directCount})`,
            subtitle: "Requests targeting an exact provider/model identifier.",
            accentColor: "#eab308",
            itemsTitle: "Direct Model Calls",
            items: directTraces.slice(0, 20).map(toDecisionItem),
            actionLabel: "Open AI Gateway",
            actionSection: "ai-gateway",
          },
        },
        {
          label: "Active Models",
          value: String(analytics.models.length),
          hint: "Unique winners",
        },
      ],
      donut:
        modeSplitDonut.length > 0
          ? {
              title: "Auto vs Direct Execution Split",
              centerLabel: "Calls",
              data: modeSplitDonut,
            }
          : undefined,
      itemsTitle: "Recent Routing Decisions (Click for Full Candidate Trace)",
      items: requestTraces.slice(0, 20).map(toDecisionItem),
      actionLabel: "Open Intelligent Router",
      actionSection: "intelligent-router",
    };

    // Nested Deep Dive 3C: Candidate Scoring & Exclusion Telemetry
    const totalEligible = requestTraces.reduce(
      (acc, tr) => acc + (tr.routingDecision?.candidatesEvaluated?.filter((c) => c.eligible).length ?? 0),
      0
    );
    const totalExcluded = requestTraces.reduce(
      (acc, tr) => acc + (tr.routingDecision?.candidatesEvaluated?.filter((c) => !c.eligible).length ?? 0),
      0
    );
    const candidatesDeepDive: DeepDiveContent = {
      eyebrow: "Stage 3 Deep Dive · Multi-Factor Candidate Scoring",
      title: `Candidate Scoring Telemetry (Avg ${avgCandidates} / decision)`,
      subtitle:
        "Inspect every eligible vs policy-excluded model candidate evaluated during live routing decisions.",
      accentColor: "#dc2626",
      kpis: [
        { label: "Total Eligible", value: String(totalEligible), hint: "Passed policy & capability checks" },
        { label: "Policy Excluded", value: String(totalExcluded), hint: "Filtered by guardrails" },
        { label: "Winning Models", value: String(analytics.models.length), hint: "Selected for dispatch" },
      ],
      itemsTitle: "Winning Models & Scored Decisions",
      items: [
        ...analytics.models.map((m) => ({
          id: `s3-cand-m-${m.key}`,
          title: `${m.provider}/${m.modelId}`,
          subtitle: `Won ${m.requests} call(s) (${m.trafficSharePct.toFixed(1)}% share) · Est. Cost: ${formatUsdCost(m.costUsd)}`,
          badge: `${m.successRatePct.toFixed(0)}% ok`,
          badgeTone: "emerald" as const,
          metric: m.avgLatencyMs != null ? `${m.avgLatencyMs} ms` : undefined,
          detail: makeModelDetail(m.key),
        })),
        ...requestTraces.slice(0, 10).map(toDecisionItem),
      ],
      actionLabel: "Configure Scoring Profiles",
      actionSection: "intelligent-router",
    };

    const modelWinDetailById: Record<string, DeepDiveContent> = {};
    const modelWinDonut = analytics.models.slice(0, 6).map((m, idx) => {
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      modelWinDetailById[m.key] = makeModelDetail(m.key);
      return {
        id: m.key,
        label: m.modelId,
        sublabel: `${m.provider} · ${m.trafficSharePct.toFixed(1)}% won`,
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

    const items: DeepDiveItem[] = [
      ...routingPolicies.map(toPolicyItem),
      ...(requestTraces.length > 0
        ? requestTraces.slice(0, 10).map(toDecisionItem)
        : analytics.models.map((m) => ({
            id: `s3-mod-${m.key}`,
            title: `${m.provider}/${m.modelId}`,
            subtitle: `Won ${m.requests} request${m.requests === 1 ? "" : "s"} (${m.trafficSharePct.toFixed(1)}% share) · Est. Cost: ${formatUsdCost(m.costUsd)}`,
            badge: `${m.successRatePct.toFixed(0)}% ok`,
            badgeTone: "emerald" as const,
            metric: m.avgLatencyMs != null ? `${m.avgLatencyMs} ms` : undefined,
            detail: makeModelDetail(m.key),
          }))),
    ];

    return {
      eyebrow: "Stage 3 · Strategy Selection & Multi-Factor Scoring",
      title: "Stage 3 · Strategy & Multi-Factor Scoring",
      subtitle:
        "Evaluates deterministic tenant policies first, then ranks eligible models across Rule-Based, Predictive, Cascading, and Reliability strategies to select the optimal cost/quality fit.",
      accentColor: "#eab308",
      kpis: [
        {
          label: "Active Routing Policies",
          value: String(routingPolicies.filter((p) => p.enabled).length),
          hint: routingPolicies.find((p) => p.isDefault)?.name ?? "Default balanced engine",
          detail: policiesDeepDive,
        },
        {
          label: "Auto vs Direct Split",
          value:
            requestTraces.length > 0
              ? `${autoCount} Auto · ${directCount} Direct`
              : `${analytics.models.length} Active Models`,
          hint: "Live routed decisions",
          detail: autoDirectDeepDive,
        },
        {
          label: "Candidates Scored",
          value: String(avgCandidates),
          hint: "Avg evaluated per decision",
          detail: candidatesDeepDive,
        },
      ],
      donut:
        modelWinDonut.length > 0
          ? {
              title: "Winning Model Selection Share",
              centerLabel: "Selections",
              data: modelWinDonut,
              detailById: modelWinDetailById,
            }
          : undefined,
      itemsTitle: "Live Routing Decisions & Active Policies (Click for Candidate Breakdown)",
      items,
      actionLabel: "Configure Routing Policies",
      actionSection: "routing-policies",
    };
  }

  // ===========================================================================
  // STAGE 4: EXECUTE, RETRY, CIRCUIT BREAKERS, FAILOVER & OTEL
  // ===========================================================================
  const fallbackEventsTotal = requestTraces.reduce(
    (acc, tr) => acc + (tr.routingDecision?.fallbackEvents?.length ?? 0),
    0
  );
  const cascadeEventsTotal = requestTraces.reduce(
    (acc, tr) =>
      acc +
      (tr.routingDecision?.cascadeEvents?.filter((c) => c.escalated).length ?? 0),
    0
  );
  const successRatePct =
    analytics.totalRequests > 0
      ? (analytics.succeededRequests / analytics.totalRequests) * 100
      : null;

  const toExecUsageItem = (u: UsageMeteringRecord): DeepDiveItem => {
    const cost = resolveRecordCostUsd(u);
    return {
      id: `s4-exec-${u.usageId}`,
      title: `${u.servingProvider}/${u.modelId}`,
      subtitle: `${u.inputTokens} in / ${u.outputTokens} out · Cost: ${formatUsdCost(cost)} · Req ${u.requestId}`,
      badge: u.status,
      badgeTone: u.status === "succeeded" ? "emerald" : "rose",
      metric: `${Math.round(u.latencyMs)} ms`,
      onClick: onInspectUsage ? () => onInspectUsage(u) : () => handleTraceClick(u.requestId),
    };
  };

  const toProviderEndpointItem = (p: ProviderConnectionRecord): DeepDiveItem => {
    const link = buildProviderConnectionLinks(p, {
      applications,
      apiKeys,
      agents,
      usage,
    });
    return {
      id: `s4-prov-${p.connectionId}`,
      title: `Endpoint · ${p.name} (${p.servingProvider})`,
      subtitle: link.upstreamSummary,
      badge: p.enabled ? p.healthStatus : "disabled",
      badgeTone: !p.enabled
        ? "slate"
        : p.healthStatus === "healthy"
          ? "emerald"
          : p.healthStatus === "unhealthy"
            ? "rose"
            : "amber",
      metric:
        p.lastLatencyMs != null
          ? `${Math.round(p.lastLatencyMs)} ms · ${link.routedRequestsCount} req`
          : `${link.routedRequestsCount} req`,
      detailLines: [`Connected To: ${link.connectionSummary}`],
      errorNote: link.errorSummary ? `Upstream Error: ${link.errorSummary}` : null,
      onClick: onNavigate ? () => onNavigate("providers") : undefined,
    };
  };

  const failedUsage = usage.filter((u) => u.status !== "succeeded");
  const succeededUsage = usage.filter((u) => u.status === "succeeded");

  // Nested Deep Dive 4A: Execution Outcomes & Error Diagnostics
  const outcomeDetailById: Record<string, DeepDiveContent> = {
    succeeded: {
      eyebrow: "Stage 4 · Succeeded Executions",
      title: `Succeeded Requests (${succeededUsage.length})`,
      subtitle: "Requests delivered 200 OK with verified usage metering.",
      accentColor: "#2563eb",
      itemsTitle: "Successful Executions",
      items: succeededUsage.slice(0, 20).map(toExecUsageItem),
      actionLabel: "Open Observability",
      actionSection: "observability",
    },
    failed: {
      eyebrow: "Stage 4 · Failed Execution Diagnostics",
      title: `Failed Requests (${failedUsage.length})`,
      subtitle: "Upstream 4xx / 5xx / timeout failures captured with error context.",
      accentColor: "#dc2626",
      itemsTitle: "Failed Executions",
      items: failedUsage.slice(0, 20).map(toExecUsageItem),
      actionLabel: "Check Provider Health",
      actionSection: "providers",
    },
  };

  const outcomesDeepDive: DeepDiveContent = {
    eyebrow: "Stage 4 Deep Dive · Execution Outcomes & Reliability",
    title: `Execution Success Rate (${successRatePct != null ? `${successRatePct.toFixed(1)}%` : "Ready"})`,
    subtitle:
      "Breakdown of delivered vs failed upstream invocations. Failed requests appear first for immediate root-cause inspection.",
    accentColor: failedUsage.length > 0 ? "#dc2626" : "#2563eb",
    kpis: [
      {
        label: "Succeeded",
        value: String(analytics.succeededRequests),
        hint: "200 OK delivered",
        detail: outcomeDetailById.succeeded,
      },
      {
        label: "Failed",
        value: String(analytics.failedRequests),
        hint: "4xx / 5xx / timeout",
        detail: outcomeDetailById.failed,
      },
      {
        label: "Healthy Hubs",
        value: `${providers.filter((p) => p.healthStatus === "healthy").length}/${providers.length}`,
        hint: "Provider circuit status",
      },
    ],
    itemsTitle: "Recent Outcomes (Failures Highlighted First)",
    items: [...failedUsage, ...succeededUsage].slice(0, 20).map(toExecUsageItem),
    actionLabel: "Open Observability & Traces",
    actionSection: "observability",
  };

  // Nested Deep Dive 4B: Latency & Spend Breakdown
  const sortedLatencies = usage
    .map((u) => u.latencyMs)
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  const p95Latency =
    sortedLatencies.length > 0
      ? Math.round(sortedLatencies[Math.min(sortedLatencies.length - 1, Math.floor(sortedLatencies.length * 0.95))])
      : null;

  const latencyBars = buildModelPerformanceBars(usage, telemetry, "latency");
  const latencyBarDetailById: Record<string, DeepDiveContent> = {};
  for (const b of latencyBars) {
    latencyBarDetailById[b.id] = makeModelDetail(b.id);
  }

  const latencyCostDeepDive: DeepDiveContent = {
    eyebrow: "Stage 4 Deep Dive · Latency & Verified Spend",
    title: `End-to-End RTT (${analytics.avgLatencyMs != null ? `${analytics.avgLatencyMs} ms` : "—"}) & Spend (${formatUsdCost(analytics.totalCostUsd)})`,
    subtitle:
      "Slowest executions sorted first alongside verified provider-documented cost per call.",
    accentColor: "#eab308",
    kpis: [
      {
        label: "Average RTT",
        value: analytics.avgLatencyMs != null ? `${analytics.avgLatencyMs} ms` : "—",
        hint: "Mean gateway latency",
      },
      {
        label: "P95 Latency",
        value: p95Latency != null ? `${p95Latency} ms` : "—",
        hint: "95th percentile tail",
      },
      {
        label: "Estimated Cost",
        value: formatUsdCost(analytics.totalCostUsd),
        hint:
          analytics.avgCostPerRequestUsd != null
            ? `Avg ${formatUsdCost(analytics.avgCostPerRequestUsd)} / req`
            : "Verified pricing",
      },
    ],
    bars:
      latencyBars.length > 0
        ? {
            title: "Average Latency by Active Model (ms)",
            unit: "ms",
            data: latencyBars,
            detailById: latencyBarDetailById,
          }
        : undefined,
    itemsTitle: "Slowest Executions First (Click for Trace)",
    items: [...usage].sort((a, b) => b.latencyMs - a.latencyMs).slice(0, 20).map(toExecUsageItem),
    actionLabel: "Open Cost Intelligence",
    actionSection: "cost-intelligence",
  };

  // Nested Deep Dive 4C: Failovers, Cascades & Endpoint Circuits
  const healthyProvidersCount = providers.filter((p) => p.healthStatus === "healthy").length;
  const unhealthyProvidersCount = providers.filter((p) => p.healthStatus === "unhealthy").length;
  const failoverCircuitsDeepDive: DeepDiveContent = {
    eyebrow: "Stage 4 Deep Dive · Circuit Breakers & Failover",
    title: `Failovers (${fallbackEventsTotal}) · Cascades (${cascadeEventsTotal}) · Endpoints (${providers.length})`,
    subtitle:
      "Live health and circuit status across every connected provider endpoint. Unhealthy endpoints are automatically bypassed by the router.",
    accentColor: unhealthyProvidersCount > 0 ? "#dc2626" : "#10b981",
    kpis: [
      { label: "Healthy Endpoints", value: String(healthyProvidersCount), hint: "Serving live traffic" },
      { label: "Bypassed / Unhealthy", value: String(unhealthyProvidersCount), hint: "Circuit protected" },
      { label: "Failovers / Cascades", value: `${fallbackEventsTotal} / ${cascadeEventsTotal}`, hint: "Automatic recoveries" },
    ],
    itemsTitle: `Provider Endpoint Circuit Diagnostics (${providers.length})`,
    items: providers.map(toProviderEndpointItem),
    actionLabel: "Fix / Manage Provider Endpoints",
    actionSection: "providers",
  };

  const outcomeDonut = [
    ...(analytics.succeededRequests > 0
      ? [
          {
            id: "succeeded",
            label: "Succeeded",
            sublabel: "200 OK delivered",
            value: analytics.succeededRequests,
            requests: analytics.succeededRequests,
            color: "#2563eb",
            gradientTo: "#60a5fa",
            depthColor: "#1e40af",
          },
        ]
      : []),
    ...(analytics.failedRequests > 0
      ? [
          {
            id: "failed",
            label: "Failed / Upstream Error",
            sublabel: "4xx / 5xx / timeout",
            value: analytics.failedRequests,
            requests: analytics.failedRequests,
            color: "#dc2626",
            gradientTo: "#f87171",
            depthColor: "#991b1b",
          },
        ]
      : []),
    ...(fallbackEventsTotal > 0
      ? [
          {
            id: "failover",
            label: "Failover Recoveries",
            sublabel: "Auto-switched provider",
            value: fallbackEventsTotal,
            requests: fallbackEventsTotal,
            color: "#eab308",
            gradientTo: "#fde047",
            depthColor: "#a16207",
          },
        ]
      : []),
  ];

  const stage4Items: DeepDiveItem[] = [
    ...providers.map(toProviderEndpointItem),
    ...usage.slice(0, 10).map(toExecUsageItem),
  ];

  return {
    eyebrow: "Stage 4 · Execution, Failover, Circuit Breakers & OTel",
    title: "Stage 4 · Execute, Retry, Failover & OTel",
    subtitle:
      "Translates payloads to provider protocol (including automatic max_completion_tokens adaptation), runs transient retries & failover, protects endpoints with circuit breakers, and meters latency, tokens, cost & OTel spans.",
    accentColor: "#dc2626",
    kpis: [
      {
        label: "Success Rate",
        value: successRatePct != null ? `${successRatePct.toFixed(1)}%` : "Ready",
        hint: `${analytics.succeededRequests} ok · ${analytics.failedRequests} failed`,
        detail: outcomesDeepDive,
      },
      {
        label: "Avg End-to-End RTT",
        value: analytics.avgLatencyMs != null ? `${analytics.avgLatencyMs} ms` : "—",
        hint: `Est. Cost: ${formatUsdCost(analytics.totalCostUsd)}`,
        detail: latencyCostDeepDive,
      },
      {
        label: "Failovers & Cascades",
        value: `${fallbackEventsTotal} / ${cascadeEventsTotal}`,
        hint: `${unhealthyProvidersCount} unhealthy endpoint(s)`,
        detail: failoverCircuitsDeepDive,
      },
    ],
    donut:
      outcomeDonut.length > 0
        ? {
            title: "Execution Outcome & Reliability Split",
            centerLabel: "Calls",
            data: outcomeDonut,
            detailById: {
              ...outcomeDetailById,
              failover: failoverCircuitsDeepDive,
            },
          }
        : undefined,
    bars:
      latencyBars.length > 0
        ? {
            title: "Average Execution Latency by Active Model (ms)",
            unit: "ms",
            data: latencyBars,
            detailById: latencyBarDetailById,
          }
        : undefined,
    itemsTitle: "Endpoint Circuit Health & Recent Executions (Click Any Row to Inspect)",
    items: stage4Items,
    actionLabel: "Open Observability & Traces",
    actionSection: "observability",
  };
}

export interface ModelDeepDiveContext {
  modelKey: string;
  models: ModelRegistryEntry[];
  usage: UsageMeteringRecord[];
  applications: ApplicationRecord[];
  onInspectUsage?: (u: UsageMeteringRecord) => void;
  onInspectRequestId?: (requestId: string) => void;
}

/**
 * Produces a dedicated DeepDiveContent for a specific model (`provider/modelId` or bare `modelId`)
 * with its live request count, token breakdown, cost, latency, capabilities, and clickable traces.
 */
export function buildModelDeepDive(ctx: ModelDeepDiveContext): DeepDiveContent {
  const { modelKey, models, usage, applications, onInspectUsage, onInspectRequestId } = ctx;
  const [provPart, ...rest] = modelKey.includes("/") ? modelKey.split("/") : ["", modelKey];
  const bareModelId = rest.join("/") || modelKey;
  const appNameById = new Map(applications.map((a) => [a.applicationId, a.name]));

  const matchedUsage = usage.filter((u) => {
    const full = `${u.servingProvider}/${u.modelId}`;
    return (
      full === modelKey ||
      u.modelId === modelKey ||
      (provPart ? u.servingProvider === provPart && u.modelId === bareModelId : false)
    );
  });

  const modelEntry = models.find(
    (m) =>
      `${m.servingProvider}/${m.modelId}` === modelKey ||
      m.modelId === bareModelId
  );

  const analytics = computeTrafficShareAnalytics(matchedUsage);
  const providerLabel =
    provPart || modelEntry?.servingProvider || matchedUsage[0]?.servingProvider || "provider";
  const displayModel = bareModelId || modelEntry?.modelId || modelKey;

  const toModelExecItem = (u: UsageMeteringRecord): DeepDiveItem => {
    const cost = resolveRecordCostUsd(u);
    const sourceName = u.applicationId
      ? appNameById.get(u.applicationId) ?? u.applicationId
      : "RouteLLM Console / Playground";
    return {
      id: `m-exec-${u.usageId}`,
      title: `${sourceName} · ${formatCompactDateTimeStamp(u.createdAt)}`,
      subtitle: `${u.inputTokens.toLocaleString()} in / ${u.outputTokens.toLocaleString()} out · Cost: ${formatUsdCost(cost)} · Req ${u.requestId}`,
      badge: u.status,
      badgeTone: u.status === "succeeded" ? "emerald" : "rose",
      metric: `${Math.round(u.latencyMs)} ms`,
      onClick: onInspectUsage
        ? () => onInspectUsage(u)
        : onInspectRequestId
          ? () => onInspectRequestId(u.requestId)
          : undefined,
    };
  };

  const sourceGroups = new Map<string, UsageMeteringRecord[]>();
  for (const u of matchedUsage) {
    const appLabel = u.applicationId
      ? appNameById.get(u.applicationId) ?? u.applicationId
      : "RouteLLM Console / Playground";
    const list = sourceGroups.get(appLabel) ?? [];
    list.push(u);
    sourceGroups.set(appLabel, list);
  }
  const sourceDetailById: Record<string, DeepDiveContent> = {};
  const sourceDonut = Array.from(sourceGroups.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([label, list], idx) => {
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      sourceDetailById[label] = {
        eyebrow: `Model Source Filter · ${displayModel}`,
        title: `${label} → ${displayModel} (${list.length})`,
        subtitle: "Executions of this model triggered by this source platform.",
        accentColor: pal.hex,
        itemsTitle: `Calls from ${label}`,
        items: list.slice(0, 20).map(toModelExecItem),
      };
      return {
        id: label,
        label,
        sublabel: "model calls",
        value: list.length,
        requests: list.length,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });

  const capTags: string[] = [];
  if (modelEntry) {
    if (modelEntry.contextWindow) capTags.push(`${Math.round(modelEntry.contextWindow / 1000)}k context`);
    if (modelEntry.supportsVision) capTags.push("Vision");
    if (modelEntry.supportsTools) capTags.push("Tool Calling");
    if (modelEntry.supportsReasoning) capTags.push("Reasoning");
    if (modelEntry.supportsStreaming) capTags.push("SSE Streaming");
  }

  return {
    eyebrow: `Active Model Deep Dive · ${providerLabel}`,
    title: `${providerLabel}/${displayModel}`,
    subtitle:
      capTags.length > 0
        ? `Capabilities: ${capTags.join(" · ")} — click any KPI card, slice, or execution row below to drill deeper.`
        : "Live Firestore telemetry & execution traces for this exact model.",
    accentColor: "#dc2626",
    kpis: [
      {
        label: "Routed Requests",
        value: analytics.totalRequests.toLocaleString(),
        hint: `${analytics.succeededRequests} ok · ${analytics.failedRequests} failed`,
        detail: {
          eyebrow: `Model Outcomes · ${displayModel}`,
          title: `Execution History (${matchedUsage.length})`,
          subtitle: `${analytics.succeededRequests} succeeded · ${analytics.failedRequests} failed`,
          accentColor: "#2563eb",
          itemsTitle: `All Executions for ${displayModel}`,
          items: matchedUsage.slice(0, 25).map(toModelExecItem),
        },
      },
      {
        label: "Tokens & Cost",
        value: analytics.totalTokens.toLocaleString(),
        hint: `Est. ${formatUsdCost(analytics.totalCostUsd)} (${analytics.totalInputTokens.toLocaleString()} in / ${analytics.totalOutputTokens.toLocaleString()} out)`,
        detail: {
          eyebrow: `Token & Spend Ranking · ${displayModel}`,
          title: `Largest Token Calls (${analytics.totalTokens.toLocaleString()} tok)`,
          subtitle: `Verified Est. Spend: ${formatUsdCost(analytics.totalCostUsd)}`,
          accentColor: "#eab308",
          itemsTitle: "Sorted by Highest Token Volume",
          items: [...matchedUsage]
            .sort((a, b) => b.totalTokens - a.totalTokens)
            .slice(0, 25)
            .map(toModelExecItem),
          actionLabel: "Open Cost Intelligence",
          actionSection: "cost-intelligence",
        },
      },
      {
        label: "Avg Latency",
        value: analytics.avgLatencyMs != null ? `${analytics.avgLatencyMs} ms` : "—",
        hint:
          analytics.avgCostPerRequestUsd != null
            ? `Avg ${formatUsdCost(analytics.avgCostPerRequestUsd)} / req`
            : "Measured RTT",
        detail: {
          eyebrow: `Latency Profile · ${displayModel}`,
          title: `Slowest Calls First (${analytics.avgLatencyMs != null ? `${analytics.avgLatencyMs} ms avg` : "—"})`,
          subtitle: "Ranked by measured end-to-end response time.",
          accentColor: "#dc2626",
          itemsTitle: "Sorted by Highest Latency",
          items: [...matchedUsage]
            .sort((a, b) => b.latencyMs - a.latencyMs)
            .slice(0, 25)
            .map(toModelExecItem),
          actionLabel: "Open Observability",
          actionSection: "observability",
        },
      },
    ],
    donut:
      sourceDonut.length > 0
        ? {
            title: "Traffic by Connected Platform / Source",
            centerLabel: "Calls",
            data: sourceDonut,
            detailById: sourceDetailById,
          }
        : undefined,
    itemsTitle: `Recent Executions for ${displayModel} (${matchedUsage.length})`,
    items: matchedUsage.slice(0, 20).map(toModelExecItem),
    actionLabel: "Browse Model Marketplace",
    actionSection: "model-marketplace",
  };
}

export interface ApplicationDeepDiveContext {
  app: ApplicationRecord;
  project?: ProjectRecord | null;
  usage: UsageMeteringRecord[];
  requestTraces: RequestTraceRecord[];
  apiKeys: ApiKeyRecord[];
  models?: ModelRegistryEntry[];
  onInspectUsage?: (u: UsageMeteringRecord) => void;
  onInspectRequestId?: (requestId: string) => void;
  onSelectAppScope?: (applicationId: string) => void;
  onNavigate?: (sectionId: string) => void;
}

/**
 * Produces a comprehensive per-application DeepDiveContent displaying all individual metrics
 * for one application (requests, ok/fail, input/output/total tokens, verified cost, avg latency,
 * active models donut, scoped virtual keys, and clickable live executions).
 */
export function buildApplicationDeepDive(ctx: ApplicationDeepDiveContext): DeepDiveContent {
  const {
    app,
    project,
    usage,
    requestTraces,
    apiKeys,
    models = [],
    onInspectUsage,
    onInspectRequestId,
    onSelectAppScope,
    onNavigate,
  } = ctx;

  const reconciledAll = enrichUsageWithTraces(usage, requestTraces);
  const appUsage = reconciledAll.filter(
    (u) => resolveRecordAppScopeId(u, [app], apiKeys) === app.applicationId
  );
  const appTraces = requestTraces.filter(
    (r) => resolveRecordAppScopeId(r, [app], apiKeys) === app.applicationId
  );
  const boundKeys = getKeysForApplication(app, apiKeys, [app]);
  const activeBoundKeys = boundKeys.filter((k) => k.status === "active");
  const stats = computePlatformAnalytics([app], reconciledAll, [], apiKeys).get(app.applicationId);
  const appAnalytics = computeTrafficShareAnalytics(appUsage);
  const parsedTypes = parseApplicationTypesFromDescription(app.description);

  const totalReqs = stats?.requests ?? appAnalytics.totalRequests;
  const totalTokens = stats?.totalTokens ?? appAnalytics.totalTokens;
  const totalIn = stats?.inputTokens ?? appAnalytics.totalInputTokens;
  const totalOut = stats?.outputTokens ?? appAnalytics.totalOutputTokens;
  const totalCost = stats?.costUsd ?? appAnalytics.totalCostUsd;
  const avgLatency = stats?.avgLatencyMs ?? appAnalytics.avgLatencyMs;
  const succeeded = stats?.succeeded ?? appAnalytics.succeededRequests;
  const failed = stats?.failed ?? appAnalytics.failedRequests;

  const handleTrace = (reqId: string) => {
    if (onInspectRequestId) {
      onInspectRequestId(reqId);
      return;
    }
    const foundUsage = appUsage.find((u) => u.requestId === reqId);
    if (foundUsage && onInspectUsage) {
      onInspectUsage(foundUsage);
    }
  };

  const toExecItem = (u: UsageMeteringRecord): DeepDiveItem => ({
    id: `app-dd-u-${u.usageId}`,
    title: `${u.servingProvider}/${u.modelId}`,
    subtitle: `${u.inputTokens.toLocaleString()} in / ${u.outputTokens.toLocaleString()} out · Cost: ${formatUsdCost(resolveRecordCostUsd(u))} · ${formatDateTimeStamp(u.createdAt)}`,
    badge: u.status,
    badgeTone: u.status === "succeeded" ? "emerald" : "rose",
    metric: `${Math.round(u.latencyMs)} ms`,
    onClick: onInspectUsage ? () => onInspectUsage(u) : () => handleTrace(u.requestId),
  });

  const modelDetailById: Record<string, DeepDiveContent> = {};
  const modelDonut = appAnalytics.models.slice(0, 6).map((m, idx) => {
    const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
    modelDetailById[m.key] = buildModelDeepDive({
      modelKey: m.key,
      models,
      usage: appUsage,
      applications: [app],
      onInspectUsage,
      onInspectRequestId,
    });
    return {
      id: m.key,
      label: m.modelId,
      sublabel: `${m.provider} · ${formatUsdCost(m.costUsd)}`,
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

  const items: DeepDiveItem[] = [
    ...(onSelectAppScope
      ? [
          {
            id: `app-dd-scope-${app.applicationId}`,
            title: `Focus Overview Dashboard on ${app.name}`,
            subtitle: `Filter all Overview KPIs, 3D charts, workloads & traffic streams exclusively to ${app.name}.`,
            badge: "filter scope",
            badgeTone: "indigo" as const,
            onClick: () => onSelectAppScope(app.applicationId),
          },
        ]
      : []),
    ...boundKeys.map((k) => ({
      id: `app-dd-key-${k.keyId}`,
      title: `Virtual Key · ${k.label} (${k.keyPrefix}_••••)`,
      subtitle: `Scopes: ${k.scopes.join(", ")} · Last used: ${
        k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : "Never"
      }`,
      badge: k.status,
      badgeTone: (k.status === "active" ? "emerald" : "rose") as "emerald" | "rose",
      metric: `${k.requestCount ?? 0} req`,
      tags: [
        ...(k.rateLimitRpm ? [{ label: `${k.rateLimitRpm} RPM`, tone: "cyan" as const }] : []),
        ...(k.budgetLimitUsd != null
          ? [{ label: `$${k.budgetLimitUsd} cap`, tone: "amber" as const }]
          : []),
      ],
      onClick: onNavigate ? () => onNavigate("api-management") : undefined,
    })),
    ...(appUsage.length > 0
      ? appUsage.slice(0, 15).map(toExecItem)
      : appTraces.slice(0, 15).map((tr) => ({
          id: `app-dd-tr-${tr.requestId}`,
          title: `${tr.servingProvider}/${tr.resolvedModelId}`,
          subtitle: `${tr.inputTokens.toLocaleString()} in / ${tr.outputTokens.toLocaleString()} out · ${formatDateTimeStamp(tr.createdAt)}`,
          badge: tr.status,
          badgeTone: (tr.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
          metric: `${Math.round(tr.latencyMs)} ms`,
          onClick: () => handleTrace(tr.requestId),
        }))),
  ];

  const subtitleParts = [
    `ID: ${app.applicationId}`,
    `Profile: ${app.defaultRoutingProfile}`,
    ...(project ? [`Project: ${project.name} (${project.environment})`] : []),
    ...(parsedTypes.labels.length > 0 ? [`Types: ${parsedTypes.labels.join(", ")}`] : []),
  ];

  return {
    eyebrow: `Individual Application Metrics · ${app.status === "active" ? "Connected" : "Paused"}`,
    title: app.name,
    subtitle: subtitleParts.join(" · "),
    accentColor: "#2563eb",
    kpis: [
      {
        label: "Routed Requests",
        value: totalReqs.toLocaleString(),
        hint: `${succeeded} ok · ${failed} failed`,
        detail: {
          eyebrow: `${app.name} · Execution History`,
          title: `All Requests for ${app.name} (${totalReqs})`,
          subtitle: `${succeeded} succeeded · ${failed} failed`,
          accentColor: "#2563eb",
          itemsTitle: `Live Executions (${appUsage.length})`,
          items: appUsage.slice(0, 25).map(toExecItem),
          actionLabel: "Open Applications Studio",
          actionSection: "applications",
        },
      },
      {
        label: "Tokens & Est. Cost",
        value: totalTokens.toLocaleString(),
        hint: `${formatUsdCost(totalCost)} (${totalIn.toLocaleString()} in / ${totalOut.toLocaleString()} out)`,
        detail: {
          eyebrow: `${app.name} · Token & Spend Breakdown`,
          title: `${app.name} Spend: ${formatUsdCost(totalCost)}`,
          subtitle: `${totalIn.toLocaleString()} prompt tokens · ${totalOut.toLocaleString()} completion tokens`,
          accentColor: "#eab308",
          itemsTitle: "Highest Token Calls",
          items: [...appUsage]
            .sort((a, b) => b.totalTokens - a.totalTokens)
            .slice(0, 25)
            .map(toExecItem),
          actionLabel: "Open Cost Intelligence",
          actionSection: "cost-intelligence",
        },
      },
      {
        label: "Avg Latency & Keys",
        value: avgLatency != null ? `${avgLatency} ms` : "Ready",
        hint: `${activeBoundKeys.length} active key(s) · ${stats?.activeModels.length ?? 0} model(s)`,
        detail: {
          eyebrow: `${app.name} · Latency Ranking`,
          title: `${app.name} Latency (${avgLatency != null ? `${avgLatency} ms avg` : "Standby"})`,
          subtitle: `${activeBoundKeys.length} active virtual key(s) bound to ${app.name}.`,
          accentColor: "#dc2626",
          itemsTitle: "Slowest Requests First",
          items: [...appUsage]
            .sort((a, b) => b.latencyMs - a.latencyMs)
            .slice(0, 25)
            .map(toExecItem),
          actionLabel: "Open Observability",
          actionSection: "observability",
        },
      },
    ],
    donut:
      modelDonut.length > 0
        ? {
            title: `Active Models Serving ${app.name}`,
            centerLabel: "Calls",
            data: modelDonut,
            detailById: modelDetailById,
          }
        : undefined,
    itemsTitle: `Scoped Keys & Recent Executions for ${app.name}`,
    items,
    actionLabel: "Open Connected Platforms Studio",
    actionSection: "applications",
  };
}

export interface ProjectDeepDiveContext {
  project: ProjectRecord;
  applications: ApplicationRecord[];
  usage: UsageMeteringRecord[];
  requestTraces: RequestTraceRecord[];
  apiKeys: ApiKeyRecord[];
  models?: ModelRegistryEntry[];
  onInspectUsage?: (u: UsageMeteringRecord) => void;
  onInspectRequestId?: (requestId: string) => void;
  onSelectAppScope?: (applicationId: string) => void;
  onSelectProjectApps?: (applicationIds: string[]) => void;
  onNavigate?: (sectionId: string) => void;
}

/**
 * Produces a Project DeepDiveContent (e.g. "ChanceTEK Web" with `famio.us` and `elitebooks`)
 * showing combined project KPIs AND every individual linked application with its live metrics.
 * Clicking any linked app drills directly into `buildApplicationDeepDive`.
 */
export function buildProjectDeepDive(ctx: ProjectDeepDiveContext): DeepDiveContent {
  const {
    project,
    applications,
    usage,
    requestTraces,
    apiKeys,
    models = [],
    onInspectUsage,
    onInspectRequestId,
    onSelectAppScope,
    onSelectProjectApps,
    onNavigate,
  } = ctx;

  const linkedApps = applications.filter((a) => a.projectId === project.projectId);
  const linkedAppIds = new Set(linkedApps.map((a) => a.applicationId));
  const reconciledAll = enrichUsageWithTraces(usage, requestTraces);
  const statsByApp = computePlatformAnalytics(applications, reconciledAll, [], apiKeys);

  const projectUsage = reconciledAll.filter((u) => {
    const resolvedApp = resolveRecordAppScopeId(u, applications, apiKeys);
    return u.projectId === project.projectId || linkedAppIds.has(resolvedApp);
  });
  const projectAnalytics = computeTrafficShareAnalytics(projectUsage);

  const appDetailById: Record<string, DeepDiveContent> = {};
  const appItems: DeepDiveItem[] = linkedApps.map((app) => {
    const s = statsByApp.get(app.applicationId);
    const boundKeys = getKeysForApplication(app, apiKeys, applications);
    const parsedTypes = parseApplicationTypesFromDescription(app.description);
    const appDetail = buildApplicationDeepDive({
      app,
      project,
      usage,
      requestTraces,
      apiKeys,
      models,
      onInspectUsage,
      onInspectRequestId,
      onSelectAppScope,
      onNavigate,
    });
    appDetailById[app.applicationId] = appDetail;

    const tags: DeepDiveTag[] = [
      { label: `Profile: ${app.defaultRoutingProfile}`, tone: "indigo" },
      { label: `${boundKeys.filter((k) => k.status === "active").length} active key(s)`, tone: "cyan" },
      ...(app.monthlyBudgetUsd != null
        ? [{ label: `Budget: $${app.monthlyBudgetUsd}/mo`, tone: "amber" as const }]
        : []),
      ...parsedTypes.labels.slice(0, 2).map((lbl) => ({ label: lbl, tone: "slate" as const })),
      ...(s && s.activeModels.length > 0
        ? [{ label: `Models: ${s.activeModels.slice(0, 2).join(", ")}`, tone: "emerald" as const }]
        : []),
    ];

    return {
      id: `proj-app-${app.applicationId}`,
      title: app.name,
      subtitle: `ID: ${app.applicationId} · ${
        s?.requests ?? 0
      } req (${s?.succeeded ?? 0} ok / ${s?.failed ?? 0} failed) · ${(
        s?.totalTokens ?? 0
      ).toLocaleString()} tok · Est. ${formatUsdCost(s?.costUsd)}`,
      badge: app.status === "active" ? "connected" : "paused",
      badgeTone: app.status === "active" ? "emerald" : "amber",
      metric:
        s?.avgLatencyMs != null
          ? `${s.avgLatencyMs} ms · ${s.requests} req`
          : `${s?.requests ?? 0} req`,
      detailLines: [
        `Input / Output Tokens: ${(s?.inputTokens ?? 0).toLocaleString()} in · ${(
          s?.outputTokens ?? 0
        ).toLocaleString()} out · Last Activity: ${
          s?.lastActivityAt ? new Date(s.lastActivityAt).toLocaleString() : "No traffic yet"
        }`,
      ],
      tags,
      detail: appDetail,
    };
  });

  const appTrafficDonut = linkedApps
    .map((app, idx) => {
      const s = statsByApp.get(app.applicationId);
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      return {
        id: app.applicationId,
        label: app.name,
        sublabel: `${(s?.totalTokens ?? 0).toLocaleString()} tok · ${formatUsdCost(s?.costUsd)}`,
        value: s?.requests ?? 0,
        requests: s?.requests ?? 0,
        totalTokens: s?.totalTokens ?? 0,
        costUsd: s?.costUsd ?? null,
        avgLatencyMs: s?.avgLatencyMs ?? null,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    })
    .filter((d) => d.value > 0);

  return {
    eyebrow: `Project Portfolio · ${project.environment.toUpperCase()}`,
    title: project.name,
    subtitle: `Project ID: ${project.projectId} · ${linkedApps.length} linked app${
      linkedApps.length === 1 ? "" : "s"
    }${linkedApps.length > 0 ? ` (${linkedApps.map((a) => a.name).join(", ")})` : ""}. Click any application below for its individual metrics & traces.`,
    accentColor: "#4f46e5",
    kpis: [
      {
        label: "Linked Apps",
        value: String(linkedApps.length),
        hint: linkedApps.map((a) => a.name).join(", ") || "No apps assigned",
        onClick:
          onSelectProjectApps && linkedApps.length > 0
            ? () => onSelectProjectApps(linkedApps.map((a) => a.applicationId))
            : onNavigate
              ? () => onNavigate("applications")
              : undefined,
      },
      {
        label: "Combined Requests",
        value: projectAnalytics.totalRequests.toLocaleString(),
        hint: `${projectAnalytics.succeededRequests} ok · ${projectAnalytics.failedRequests} failed`,
      },
      {
        label: "Tokens & Est. Cost",
        value: projectAnalytics.totalTokens.toLocaleString(),
        hint: `Est. ${formatUsdCost(projectAnalytics.totalCostUsd)}`,
      },
    ],
    donut:
      appTrafficDonut.length > 0
        ? {
            title: `Request Share Across Apps in ${project.name}`,
            centerLabel: "Calls",
            data: appTrafficDonut,
            detailById: appDetailById,
          }
        : undefined,
    itemsTitle: `Applications in ${project.name} — Click Any App for Individual Deep Dive`,
    items: [
      ...(onSelectProjectApps && linkedApps.length > 0
        ? [
            {
              id: `proj-focus-${project.projectId}`,
              title: `Filter Overview to ${project.name} (${linkedApps.length} apps combined)`,
              subtitle: `View combined metrics exclusively for ${linkedApps.map((a) => a.name).join(" + ")}.`,
              badge: "filter scope",
              badgeTone: "indigo" as const,
              onClick: () => onSelectProjectApps(linkedApps.map((a) => a.applicationId)),
            },
          ]
        : []),
      ...appItems,
    ],
    actionLabel: "Manage Projects & Apps",
    actionSection: "applications",
  };
}
