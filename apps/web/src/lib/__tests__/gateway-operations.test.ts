import { describe, expect, it } from "vitest";
import {
  GatewaySubsystemId,
  buildGatewayActiveModelDeepDive,
  buildGatewaySubsystemDeepDive,
  buildLoadBalancerEndpointDeepDive,
  buildRoutingModeDeepDive,
  buildRoutingSelectionDeepDive,
  computeGatewayOperationsSnapshot,
} from "../gateway-operations";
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
} from "../types";

const NOW = Date.parse("2026-12-17T12:00:00.000Z");

const PROVIDERS: ProviderConnectionRecord[] = [
  {
    connectionId: "prov_openai_primary",
    tenantId: "tenant_1",
    name: "OpenAI Primary",
    servingProvider: "openai",
    protocol: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    authType: "bearer",
    maskedKey: "••••_t8A",
    enabled: true,
    priority: 100,
    notes: "",
    healthStatus: "healthy",
    lastLatencyMs: 820,
    discoveredModelsCount: 94,
    createdBy: "uid_1",
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-17T11:55:00.000Z",
  },
  {
    connectionId: "prov_openai_backup",
    tenantId: "tenant_1",
    name: "OpenAI EU Backup",
    servingProvider: "openai",
    protocol: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    authType: "bearer",
    maskedKey: "••••_k2B",
    enabled: true,
    priority: 100,
    notes: "",
    healthStatus: "healthy",
    lastLatencyMs: 910,
    discoveredModelsCount: 94,
    createdBy: "uid_1",
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-17T11:55:00.000Z",
  },
  {
    connectionId: "prov_openai_badkey",
    tenantId: "tenant_1",
    name: "OpenAI Stale Key",
    servingProvider: "openai",
    protocol: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    authType: "bearer",
    maskedKey: "••••_bad",
    enabled: true,
    priority: 100,
    notes: "",
    healthStatus: "unhealthy",
    lastLatencyMs: 540,
    lastError: "Authentication/authorization failed (401): Incorrect API key",
    discoveredModelsCount: 0,
    createdBy: "uid_1",
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-17T11:55:00.000Z",
  },
];

const APPLICATIONS: ApplicationRecord[] = [
  {
    applicationId: "app_famio",
    tenantId: "tenant_1",
    name: "famio.us",
    slug: "famio-us",
    description: "Famio production app",
    defaultRoutingProfile: "balanced",
    allowedModels: [],
    status: "active",
    createdBy: "uid_1",
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  },
  {
    applicationId: "app_ichancetek",
    tenantId: "tenant_1",
    name: "ichancetek.com",
    slug: "ichancetek-com",
    description: "iChanceTEK Copilot",
    defaultRoutingProfile: "balanced",
    allowedModels: [],
    status: "active",
    createdBy: "uid_1",
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  },
];

const API_KEYS: ApiKeyRecord[] = [
  {
    keyId: "key_famio",
    tenantId: "tenant_1",
    applicationIds: ["app_famio"],
    label: "famio.us live key",
    keyPrefix: "rllm_live_11111111",
    scopes: ["gateway:invoke"],
    allowedModels: [],
    allowedProviders: [],
    rateLimitRpm: 120,
    status: "active",
    createdBy: "uid_1",
    createdAt: "2026-12-10T00:00:00.000Z",
  },
  {
    keyId: "key_ichancetek",
    tenantId: "tenant_1",
    applicationIds: ["app_ichancetek"],
    label: "ichancetek.com copilot",
    keyPrefix: "rllm_live_22222222",
    scopes: ["gateway:invoke"],
    allowedModels: [],
    allowedProviders: [],
    rateLimitRpm: 240,
    status: "active",
    createdBy: "uid_1",
    createdAt: "2026-12-10T00:00:00.000Z",
  },
];

const POLICIES: RoutingPolicyRecord[] = [
  {
    policyId: "pol_default",
    tenantId: "tenant_1",
    version: 1,
    name: "Production Default",
    description: "Default enterprise routing policy",
    isDefault: true,
    defaultProfile: "balanced",
    defaultStrategy: "predictive",
    enableLoadBalancing: true,
    blockExternalOnSensitiveData: true,
    allowedProviders: [],
    blockedProviders: [],
    allowedModels: [],
    blockedModels: [],
    allowedRegions: [],
    allowSameProviderFallback: true,
    allowCrossProviderFallback: true,
    maxFallbackAttempts: 2,
    enabled: true,
    createdBy: "uid_1",
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  },
];

const CIRCUITS: CircuitBreakerSnapshot[] = [
  {
    tenantId: "tenant_1",
    connectionId: "prov_openai_primary",
    servingProvider: "openai",
    modelId: "gpt-4o-mini",
    state: "healthy",
    totalRequests: 14,
    errorRate: 0,
    consecutiveFailures: 0,
    avgLatencyMs: 640,
  },
  {
    tenantId: "tenant_1",
    connectionId: "prov_openai_badkey",
    servingProvider: "openai",
    modelId: "gpt-4o",
    state: "open",
    totalRequests: 3,
    errorRate: 1,
    consecutiveFailures: 3,
    avgLatencyMs: 540,
  },
];

const BUDGETS: BudgetRecord[] = [
  {
    budgetId: "bud_1",
    tenantId: "tenant_1",
    name: "Monthly Production Cap",
    scope: "tenant",
    period: "monthly",
    limitUsd: 100,
    spentUsd: 12.5,
    reservedUsd: 0,
    softAlertThresholdPct: 80,
    hardStop: true,
    softAlertTriggered: false,
  },
];

const CACHE_STATS: SemanticCacheStats = {
  tenantId: "tenant_1",
  entriesCount: 18,
  cacheHits: 6,
  cacheMisses: 14,
  hitRate: 0.3,
};

const USAGE: UsageMeteringRecord[] = [
  {
    usageId: "u1",
    requestId: "req_1",
    tenantId: "tenant_1",
    applicationId: "app_famio",
    apiKeyId: "key_famio",
    authMode: "api_key",
    servingProvider: "openai",
    connectionId: "prov_openai_primary",
    modelId: "gpt-5-mini",
    modelFamily: "openai",
    inputTokens: 400,
    outputTokens: 200,
    totalTokens: 600,
    estimatedCostUsd: 0.0005,
    latencyMs: 700,
    status: "succeeded",
    createdAt: "2026-12-17T11:58:00.000Z",
  },
  {
    usageId: "u2",
    requestId: "req_2",
    tenantId: "tenant_1",
    applicationId: "app_ichancetek",
    apiKeyId: "key_ichancetek",
    authMode: "api_key",
    servingProvider: "openai",
    connectionId: "prov_openai_backup",
    modelId: "gpt-6.1-terra",
    modelFamily: "openai",
    inputTokens: 800,
    outputTokens: 400,
    totalTokens: 1200,
    estimatedCostUsd: 0.0021,
    latencyMs: 1100,
    status: "succeeded",
    createdAt: "2026-12-17T11:45:00.000Z",
  },
  {
    usageId: "u3",
    requestId: "req_3",
    tenantId: "tenant_1",
    applicationId: "app_famio",
    apiKeyId: "key_famio",
    authMode: "api_key",
    servingProvider: "openai",
    connectionId: "prov_openai_primary",
    modelId: "text-embedding-3-small",
    modelFamily: "openai",
    inputTokens: 150,
    outputTokens: 0,
    totalTokens: 150,
    estimatedCostUsd: 0.000003,
    latencyMs: 220,
    status: "succeeded",
    createdAt: "2026-12-17T11:59:00.000Z",
  },
  {
    usageId: "u4",
    requestId: "req_4",
    tenantId: "tenant_1",
    authMode: "firebase_jwt",
    servingProvider: "openai",
    connectionId: "prov_openai_primary",
    modelId: "gpt-4o-mini",
    modelFamily: "openai",
    inputTokens: 100,
    outputTokens: 0,
    totalTokens: 100,
    estimatedCostUsd: 0,
    latencyMs: 320,
    status: "failed",
    createdAt: "2026-12-17T10:00:00.000Z",
  },
];

const TRACES: RequestTraceRecord[] = [
  {
    requestId: "req_1",
    tenantId: "tenant_1",
    applicationId: "app_famio",
    apiKeyId: "key_famio",
    authMode: "api_key",
    endpoint: "/v1/chat/completions",
    requestedModel: "auto",
    resolvedModelId: "gpt-5-mini",
    servingProvider: "openai",
    modelFamily: "openai",
    connectionId: "prov_openai_primary",
    stream: true,
    status: "succeeded",
    inputTokens: 400,
    outputTokens: 200,
    totalTokens: 600,
    estimatedCostUsd: 0.0005,
    latencyMs: 700,
    ttftMs: 210,
    routingDecision: {
      mode: "auto",
      strategy: "predictive",
      requestedModelOrAlias: "auto",
      resolvedProfile: "balanced",
      detectedTaskCategory: "code_generation",
      estimatedInputTokens: 400,
      requiredModalities: ["text"],
      requiresTools: false,
      requiresStructuredOutputs: false,
      routingScope: "same_provider",
      selectedConnectionId: "prov_openai_primary",
      selectedServingProvider: "openai",
      selectedModelId: "gpt-5-mini",
      selectedModelFamily: "openai",
      promptAnalysis: {
        intent: "code_generation",
        complexityTier: "moderate",
        complexityScore: 0.62,
        promptLengthChars: 1600,
        estimatedInputTokens: 400,
        domain: "software_engineering",
        latencyNeed: "standard",
        dataSensitivity: "sensitive_pii",
        detectedPiiCategories: ["email"],
      },
      candidatesEvaluated: [
        {
          entryId: "ent_1",
          connectionId: "prov_openai_primary",
          servingProvider: "openai",
          modelId: "gpt-5-mini",
          modelFamily: "openai",
          eligible: true,
          exclusionReasons: [],
          totalScore: 0.91,
          scoreBreakdown: { quality: 0.88, cost: 0.94, latency: 0.92 },
          circuitState: "healthy",
        },
        {
          entryId: "ent_2",
          connectionId: "prov_openai_badkey",
          servingProvider: "openai",
          modelId: "gpt-4o",
          modelFamily: "openai",
          eligible: false,
          exclusionReasons: ["circuit_open"],
          totalScore: 0,
          scoreBreakdown: {},
          circuitState: "open",
        },
      ],
      fallbackEvents: [
        {
          fromConnectionId: "prov_openai_badkey",
          fromProvider: "openai",
          fromModelId: "gpt-4o",
          toConnectionId: "prov_openai_primary",
          toProvider: "openai",
          toModelId: "gpt-5-mini",
          fallbackScope: "same_provider",
          errorKind: "auth_error",
          reason: "HTTP 401 on stale connection",
        },
      ],
      cascadeEvents: [
        {
          initialConnectionId: "prov_openai_primary",
          initialProvider: "openai",
          initialModelId: "gpt-4o-mini",
          escalated: true,
          escalatedToConnectionId: "prov_openai_primary",
          escalatedToProvider: "openai",
          escalatedToModelId: "gpt-5-mini",
          qualityScore: 0.42,
          qualityPassed: false,
          validationReasons: ["Below quality bar"],
        },
      ],
    },
    createdAt: "2026-12-17T11:58:00.000Z",
  },
  {
    requestId: "req_2",
    tenantId: "tenant_1",
    applicationId: "app_ichancetek",
    apiKeyId: "key_ichancetek",
    authMode: "api_key",
    endpoint: "/v1/responses",
    requestedModel: "openai/gpt-6.1-terra",
    resolvedModelId: "gpt-6.1-terra",
    servingProvider: "openai",
    modelFamily: "openai",
    connectionId: "prov_openai_backup",
    stream: false,
    status: "succeeded",
    inputTokens: 800,
    outputTokens: 400,
    totalTokens: 1200,
    estimatedCostUsd: 0.0021,
    latencyMs: 1100,
    ttftMs: 420,
    routingDecision: {
      mode: "direct",
      strategy: "rule_based",
      requestedModelOrAlias: "openai/gpt-6.1-terra",
      resolvedProfile: "balanced",
      detectedTaskCategory: "general_chat",
      estimatedInputTokens: 800,
      requiredModalities: ["text"],
      requiresTools: false,
      requiresStructuredOutputs: false,
      routingScope: "single_provider",
      selectedConnectionId: "prov_openai_backup",
      selectedServingProvider: "openai",
      selectedModelId: "gpt-6.1-terra",
      selectedModelFamily: "openai",
      candidatesEvaluated: [],
      fallbackEvents: [],
    },
    createdAt: "2026-12-17T11:45:00.000Z",
  },
  {
    requestId: "req_4",
    tenantId: "tenant_1",
    authMode: "firebase_jwt",
    endpoint: "/v1/chat/completions",
    requestedModel: "openai/gpt-4o-mini",
    resolvedModelId: "gpt-4o-mini",
    servingProvider: "openai",
    modelFamily: "openai",
    connectionId: "prov_openai_primary",
    stream: false,
    status: "failed",
    errorMessage: "429 Rate limit exceeded",
    inputTokens: 100,
    outputTokens: 0,
    totalTokens: 100,
    estimatedCostUsd: 0,
    latencyMs: 320,
    createdAt: "2026-12-17T10:00:00.000Z",
  },
];

describe("computeGatewayOperationsSnapshot", () => {
  it("computes accurate Load Balancer pool shares, bypassed endpoints, velocity, and percentiles", () => {
    const snap = computeGatewayOperationsSnapshot({
      providers: PROVIDERS,
      usage: USAGE,
      requestTraces: TRACES,
      applications: APPLICATIONS,
      apiKeys: API_KEYS,
      routingPolicies: POLICIES,
      circuits: CIRCUITS,
      budgets: BUDGETS,
      cacheStats: CACHE_STATS,
      nowMs: NOW,
    });

    expect(snap.totalRequests).toBe(4);
    expect(snap.loadBalancer.enabled).toBe(true);
    expect(snap.loadBalancer.activeEndpointsCount).toBe(2);
    expect(snap.loadBalancer.bypassedEndpointsCount).toBe(1);
    expect(snap.loadBalancer.requestsLast5m).toBe(2);
    expect(snap.loadBalancer.requestsLast60m).toBe(3);
    expect(snap.loadBalancer.p50LatencyMs).toBe(320);
    expect(snap.loadBalancer.p95LatencyMs).toBe(700);
    expect(snap.loadBalancer.avgTtftMs).toBe(315);

    const primary = snap.loadBalancer.endpoints.find((e) => e.connectionId === "prov_openai_primary")!;
    const backup = snap.loadBalancer.endpoints.find((e) => e.connectionId === "prov_openai_backup")!;
    const bad = snap.loadBalancer.endpoints.find((e) => e.connectionId === "prov_openai_badkey")!;

    expect(primary.poolState).toBe("serving");
    expect(primary.weightPct).toBe(50);
    expect(primary.requests).toBe(3);
    expect(primary.loadSharePct).toBe(75);
    expect(primary.successRatePct).toBe(66.7);

    expect(backup.poolState).toBe("serving");
    expect(backup.weightPct).toBe(50);
    expect(backup.requests).toBe(1);
    expect(backup.loadSharePct).toBe(25);

    expect(bad.poolState).toBe("bypassed");
    expect(bad.weightPct).toBe(0);
    expect(bad.circuitState).toBe("open");
    expect(bad.lastError).toContain("401");
  });

  it("tracks circuit breakers, routing decisions, protocol adaptations, guardrails, and semantic cache", () => {
    const snap = computeGatewayOperationsSnapshot({
      providers: PROVIDERS,
      usage: USAGE,
      requestTraces: TRACES,
      applications: APPLICATIONS,
      apiKeys: API_KEYS,
      routingPolicies: POLICIES,
      circuits: CIRCUITS,
      budgets: BUDGETS,
      cacheStats: CACHE_STATS,
      nowMs: NOW,
    });

    // Circuit breakers & failover
    expect(snap.circuitBreaker.healthyCircuits).toBe(1);
    expect(snap.circuitBreaker.openCircuits).toBe(1);
    expect(snap.circuitBreaker.failoverRecoveries).toBe(1);
    expect(snap.circuitBreaker.cascadeEscalations).toBe(1);

    // Routing engine
    expect(snap.routingEngine.autoCount).toBe(1);
    expect(snap.routingEngine.directCount).toBe(3);
    expect(snap.routingEngine.autoSharePct).toBe(25);
    expect(snap.routingEngine.avgCandidatesScored).toBe(2);
    expect(snap.routingEngine.totalExcludedByPolicy).toBe(1);
    expect(snap.routingEngine.privacyLockEnabled).toBe(true);
    expect(snap.routingEngine.piiFlaggedCount).toBe(1);

    // Protocol translator
    expect(snap.protocolTranslation.chatCount).toBe(2);
    expect(snap.protocolTranslation.responsesCount).toBe(1);
    expect(snap.protocolTranslation.embeddingsCount).toBe(1);
    expect(snap.protocolTranslation.streamingCount).toBe(1);
    expect(snap.protocolTranslation.maxCompletionTokenAdaptations).toBe(2);

    // Guardrails & budgets
    expect(snap.guardrails.apiKeyAuthCount).toBe(3);
    expect(snap.guardrails.firebaseAuthCount).toBe(1);
    expect(snap.guardrails.activeVirtualKeysCount).toBe(2);
    expect(snap.guardrails.minRpmCap).toBe(120);
    expect(snap.guardrails.maxRpmCap).toBe(240);
    expect(snap.guardrails.rateLimitedOrBlockedCount).toBe(1);
    expect(snap.guardrails.totalBudgetLimitUsd).toBe(100);
    expect(snap.guardrails.totalBudgetSpentUsd).toBe(12.5);
    expect(snap.guardrails.budgetUtilizationPct).toBe(12.5);

    // Semantic cache
    expect(snap.semanticCache.entriesCount).toBe(18);
    expect(snap.semanticCache.cacheHits).toBe(6);
    expect(snap.semanticCache.cacheMisses).toBe(14);
    expect(snap.semanticCache.hitRatePct).toBe(30);

    // Action tape carries human-readable badges for every request
    expect(snap.recentActions).toHaveLength(4);
    const req1Action = snap.recentActions.find((a) => a.requestId === "req_1")!;
    expect(req1Action.sourceLabel).toBe("famio.us");
    expect(req1Action.authBadge).toBe("Virtual Key");
    expect(req1Action.protocolNote).toBe("max_completion_tokens translated");
    expect(req1Action.hadFailover).toBe(true);
    expect(req1Action.hadCascade).toBe(true);
    expect(req1Action.stream).toBe(true);
  });

  it("builds distinct clickable DeepDiveContent for all 6 subsystems and individual endpoints", () => {
    const snap = computeGatewayOperationsSnapshot({
      providers: PROVIDERS,
      usage: USAGE,
      requestTraces: TRACES,
      applications: APPLICATIONS,
      apiKeys: API_KEYS,
      routingPolicies: POLICIES,
      circuits: CIRCUITS,
      budgets: BUDGETS,
      cacheStats: CACHE_STATS,
      nowMs: NOW,
    });

    const ids: GatewaySubsystemId[] = [
      "load_balancer",
      "circuit_breakers",
      "routing_engine",
      "protocol_translation",
      "guardrails",
      "semantic_cache",
    ];
    const titles = new Set<string>();
    for (const id of ids) {
      const dd = buildGatewaySubsystemDeepDive(id, snap);
      expect(dd.title.length).toBeGreaterThan(0);
      expect(dd.kpis && dd.kpis.length).toBeGreaterThanOrEqual(3);
      expect(dd.items && dd.items.length).toBeGreaterThan(0);
      expect(dd.donut && dd.donut.data.length).toBeGreaterThan(0);
      expect(dd.bars && dd.bars.data.length).toBeGreaterThan(0);
      titles.add(dd.title);
    }
    expect(titles.size).toBe(6);

    const epDeepDive = buildLoadBalancerEndpointDeepDive(snap.loadBalancer.endpoints[0], snap);
    expect(epDeepDive.title).toContain("OpenAI Primary");
    expect(epDeepDive.kpis && epDeepDive.kpis.length).toBe(3);
    expect(epDeepDive.donut && epDeepDive.donut.data.length).toBeGreaterThan(0);
    expect(epDeepDive.bars && epDeepDive.bars.data.length).toBeGreaterThan(0);
    expect(epDeepDive.items && epDeepDive.items.length).toBeGreaterThan(0);

    // Real-time active models in Load Balancing & Gateway
    expect(snap.activeModels.length).toBe(4);
    const gpt5Model = snap.activeModels.find((m) => m.modelId === "gpt-5-mini")!;
    expect(gpt5Model.routingMode).toBe("auto");
    expect(gpt5Model.isRecentLive).toBe(true);
    expect(gpt5Model.loadBalancerTargets[0].connectionId).toBe("prov_openai_primary");
    expect(gpt5Model.sourceApps[0].name).toBe("famio.us");
    expect(gpt5Model.gatewayEndpoints).toContain("/v1/chat/completions");

    const primaryEp = snap.loadBalancer.endpoints.find((e) => e.connectionId === "prov_openai_primary")!;
    expect(primaryEp.activeModelStats.length).toBe(3);

    const modelDeepDive = buildGatewayActiveModelDeepDive(gpt5Model, snap);
    expect(modelDeepDive.title).toBe("openai/gpt-5-mini");
    expect(modelDeepDive.kpis && modelDeepDive.kpis.length).toBe(3);
    expect(modelDeepDive.donut && modelDeepDive.donut.data.length).toBeGreaterThan(0);
    expect(modelDeepDive.bars && modelDeepDive.bars.data.length).toBeGreaterThan(0);
    expect(modelDeepDive.items && modelDeepDive.items.length).toBeGreaterThan(0);
  });

  it("computes real-time model selection, verified cost savings without fabrication, mode comparison, and selection deep dives", () => {
    const snap = computeGatewayOperationsSnapshot({
      providers: PROVIDERS,
      usage: USAGE,
      requestTraces: TRACES,
      applications: APPLICATIONS,
      apiKeys: API_KEYS,
      routingPolicies: POLICIES,
      circuits: CIRCUITS,
      budgets: BUDGETS,
      cacheStats: CACHE_STATS,
      nowMs: NOW,
    });

    const rs = snap.routingSavings;
    // Ordered newest-first: req_3 (11:59) -> req_1 (11:58) -> req_2 (11:45) -> req_4 (10:00)
    expect(rs.latestDecision?.requestId).toBe("req_3");
    expect(rs.latestDecision?.baselineSource).toBe("unavailable");
    expect(rs.latestDecision?.savedUsd).toBeNull();

    // Auto-routed call (req_1): gpt-5-mini ($0.0005) vs openai/gpt-4o flagship baseline ($0.003) -> saves $0.0025 (83.3%)
    const autoDec = rs.recentDecisions.find((d) => d.requestId === "req_1")!;
    expect(autoDec.mode).toBe("auto");
    expect(autoDec.requestedModel).toBe("auto");
    expect(autoDec.selectedModelKey).toBe("openai/gpt-5-mini");
    expect(autoDec.baselineModelKey).toBe("openai/gpt-4o");
    expect(autoDec.baselineCostUsd).toBeCloseTo(0.003, 6);
    expect(autoDec.savedUsd).toBeCloseTo(0.0025, 6);
    expect(autoDec.savingsPct).toBeCloseTo(83.3, 1);
    expect(autoDec.costMultiplier).toBe(6);
    expect(autoDec.tps).toBeCloseTo(285.7, 1);
    expect(autoDec.modeReason).toContain("Auto Mode");
    expect(autoDec.modelReason).toContain("saving");
    expect(autoDec.topCandidates.some((c) => c.roleLabel === "selected")).toBe(true);
    expect(autoDec.topCandidates.some((c) => c.roleLabel === "baseline")).toBe(true);
    expect(autoDec.excludedSummary.some((s) => s.includes("circuit open"))).toBe(true);

    // Direct pinned call (req_2): zero fabricated savings!
    const directDec = rs.recentDecisions.find((d) => d.requestId === "req_2")!;
    expect(directDec.mode).toBe("direct");
    expect(directDec.baselineSource).toBe("pinned_direct");
    expect(directDec.savedUsd).toBe(0);
    expect(directDec.savingsPct).toBe(0);
    expect(directDec.modeReason).toContain("Direct Mode");

    // Cumulative savings strictly reflects verified Auto savings only (req_1 = $0.0025)
    expect(rs.autoRoutedWithSavingsCount).toBe(1);
    expect(rs.cumulativeSavedUsd).toBeCloseTo(0.0025, 6);
    expect(rs.cumulativeSavingsPct).toBeCloseTo(83.3, 1);

    // All 5 RouteLLM modes included with rationale & metrics
    expect(rs.modeBreakdown).toHaveLength(5);
    const predRow = rs.modeBreakdown.find((m) => m.modeKey === "auto_predictive")!;
    const directRow = rs.modeBreakdown.find((m) => m.modeKey === "direct")!;
    expect(predRow.requests).toBe(1);
    expect(predRow.savingsPct).toBeCloseTo(83.3, 1);
    expect(predRow.whenChosen.length).toBeGreaterThan(10);
    expect(directRow.requests).toBe(3);

    // Colorful selection & mode deep dives
    const selDd = buildRoutingSelectionDeepDive(autoDec, snap);
    expect(selDd.title).toContain("openai/gpt-5-mini");
    expect(selDd.kpis && selDd.kpis.length).toBe(3);
    expect(selDd.donut && selDd.donut.data.length).toBeGreaterThan(0);
    expect(selDd.bars && selDd.bars.data.length).toBeGreaterThan(0);
    expect(selDd.items && selDd.items.length).toBeGreaterThan(1);

    const modeDd = buildRoutingModeDeepDive(predRow, snap);
    expect(modeDd.title).toContain("Auto · Predictive Scoring");
    expect(modeDd.donut && modeDd.donut.data.length).toBeGreaterThan(0);
    expect(modeDd.bars && modeDd.bars.data.length).toBeGreaterThan(0);
    expect(modeDd.items && modeDd.items.length).toBeGreaterThan(0);
  });
});
