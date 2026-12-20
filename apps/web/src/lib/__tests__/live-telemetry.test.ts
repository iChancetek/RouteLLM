import { describe, expect, it } from "vitest";
import {
  buildModelPerformanceBars,
  buildProviderConnectionLinks,
  buildProviderDistribution,
  buildWorkloadChannels,
  classifyModelIdToWorkload,
  computePlatformAnalytics,
  computeTrafficShareAnalytics,
  computeYearlyMetricsBreakdown,
  estimateDocumentedCostUsd,
  extractAvailableYears,
  filterByTimeInterval,
  formatCompactDateTimeStamp,
  formatDateTimeStamp,
  formatTimeWindowLabel,
  formatUsdCost,
  getDocumentedModelRates,
  getTelemetryTimeSpan,
  resolveRecordCostUsd,
} from "../live-telemetry";
import {
  ApiKeyRecord,
  ApplicationRecord,
  ModelRegistryEntry,
  ProviderConnectionRecord,
  UsageMeteringRecord,
} from "../types";

const SAMPLE_MODELS: ModelRegistryEntry[] = [
  {
    entryId: "m1",
    tenantId: "t1",
    connectionId: "c1",
    connectionName: "OpenAI",
    servingProvider: "openai",
    endpointUrl: "https://api.openai.com/v1",
    modelId: "gpt-4o-mini",
    displayName: "gpt-4o-mini",
    modelFamily: "openai",
    enabled: true,
    modalities: ["text", "image"],
    supportsVision: true,
    pricingProvenance: "unknown",
    capabilityProvenance: "discovered_live",
    deprecationStatus: "active",
    discoveredAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
  },
  {
    entryId: "m2",
    tenantId: "t1",
    connectionId: "c1",
    connectionName: "OpenAI",
    servingProvider: "openai",
    endpointUrl: "https://api.openai.com/v1",
    modelId: "gpt-realtime-2.1-mini",
    displayName: "gpt-realtime-2.1-mini",
    modelFamily: "openai",
    enabled: true,
    modalities: ["audio_realtime"],
    pricingProvenance: "unknown",
    capabilityProvenance: "discovered_live",
    deprecationStatus: "active",
    discoveredAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
  },
  {
    entryId: "m3",
    tenantId: "t1",
    connectionId: "c1",
    connectionName: "OpenAI",
    servingProvider: "openai",
    endpointUrl: "https://api.openai.com/v1",
    modelId: "gpt-4o-mini-tts",
    displayName: "gpt-4o-mini-tts",
    modelFamily: "openai",
    enabled: true,
    modalities: ["audio_tts"],
    pricingProvenance: "unknown",
    capabilityProvenance: "discovered_live",
    deprecationStatus: "active",
    discoveredAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
  },
  {
    entryId: "m4",
    tenantId: "t1",
    connectionId: "c1",
    connectionName: "OpenAI",
    servingProvider: "openai",
    endpointUrl: "https://api.openai.com/v1",
    modelId: "whisper-1",
    displayName: "whisper-1",
    modelFamily: "openai",
    enabled: true,
    modalities: ["audio_stt"],
    pricingProvenance: "unknown",
    capabilityProvenance: "discovered_live",
    deprecationStatus: "active",
    discoveredAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
  },
];

const SAMPLE_USAGE: UsageMeteringRecord[] = [
  {
    usageId: "u1",
    requestId: "req1",
    tenantId: "t1",
    connectionId: "c1",
    servingProvider: "openai",
    modelId: "gpt-4o-mini",
    modelFamily: "openai",
    inputTokens: 120,
    outputTokens: 60,
    totalTokens: 180,
    estimatedCostUsd: 0.0002,
    pricingProvenance: "admin_verified",
    latencyMs: 420,
    status: "succeeded",
    createdAt: "2026-12-16T00:00:00Z",
  },
  {
    usageId: "u2",
    requestId: "req2",
    tenantId: "t1",
    agentId: "agent_1",
    connectionId: "c2",
    servingProvider: "anthropic",
    modelId: "claude-sonnet-4-20250514",
    modelFamily: "claude",
    inputTokens: 300,
    outputTokens: 150,
    totalTokens: 450,
    estimatedCostUsd: 0.001,
    pricingProvenance: "admin_verified",
    latencyMs: 850,
    status: "succeeded",
    createdAt: "2026-12-16T00:01:00Z",
  },
];

describe("live-telemetry analytics", () => {
  it("classifies models accurately across LLM, Voice, TTS, STT, and Multimodal", () => {
    expect(classifyModelIdToWorkload("gpt-4o-mini", ["text"])).toBe("llm");
    expect(classifyModelIdToWorkload("gpt-realtime-2.1-mini")).toBe("voice");
    expect(classifyModelIdToWorkload("gpt-live-1.1")).toBe("voice");
    expect(classifyModelIdToWorkload("gpt-4o-mini-tts")).toBe("tts");
    expect(classifyModelIdToWorkload("tts-1")).toBe("tts");
    expect(classifyModelIdToWorkload("whisper-1")).toBe("stt");
    expect(classifyModelIdToWorkload("gpt-4o-mini-transcribe")).toBe("stt");
    expect(classifyModelIdToWorkload("text-embedding-3-small")).toBe("multimodal_mcp");
  });

  it("builds all 8 live workload channels and colorful provider/model chart datasets", () => {
    const channels = buildWorkloadChannels({
      providers: [],
      models: SAMPLE_MODELS,
      usage: SAMPLE_USAGE,
      telemetry: [],
      applications: [],
      agents: [],
      pipelines: [],
      pipelineExecutions: [],
      mcpServers: [],
      copilotCaps: {
        models: {
          realtime_voice_primary: "gpt-realtime-2.1-mini",
          tts: "gpt-4o-mini-tts",
          recorded_stt: "gpt-transcribe",
        },
        agents: [{ id: "architect", name: "RouteLLM Architect" }],
      },
    });

    expect(channels).toHaveLength(8);
    expect(channels.find((c) => c.id === "llm")?.routedRequestsCount).toBe(1);
    expect(channels.find((c) => c.id === "agent")?.routedRequestsCount).toBe(1);
    expect(channels.find((c) => c.id === "voice")?.activeAssetsCount).toBeGreaterThanOrEqual(1);
    expect(channels.find((c) => c.id === "tts")?.activeAssetsCount).toBeGreaterThanOrEqual(1);
    expect(channels.find((c) => c.id === "stt")?.activeAssetsCount).toBeGreaterThanOrEqual(2);

    const dist = buildProviderDistribution(SAMPLE_USAGE, SAMPLE_MODELS);
    expect(dist.mode).toBe("traffic");
    expect(dist.data).toHaveLength(2);

    const bars = buildModelPerformanceBars(SAMPLE_USAGE, [], "latency");
    expect(bars[0].id).toBe("anthropic/claude-sonnet-4-20250514");
    expect(bars[0].value).toBe(850);
  });

  it("filters telemetry records accurately across time windows and custom date ranges", () => {
    const nowMs = Date.parse("2026-12-16T12:00:00Z");
    const items = [
      { id: "recent", createdAt: "2026-12-16T11:57:00Z" },
      { id: "hour", createdAt: "2026-12-16T11:20:00Z" },
      { id: "day", createdAt: "2026-12-15T18:00:00Z" },
      { id: "old", createdAt: "2026-11-01T00:00:00Z" },
    ];

    expect(filterByTimeInterval(items, "realtime", undefined, undefined, nowMs)).toHaveLength(4);
    expect(filterByTimeInterval(items, "5m", undefined, undefined, nowMs).map((i) => i.id)).toEqual(
      ["recent"]
    );
    expect(filterByTimeInterval(items, "1h", undefined, undefined, nowMs).map((i) => i.id)).toEqual(
      ["recent", "hour"]
    );
    expect(
      filterByTimeInterval(items, "24h", undefined, undefined, nowMs).map((i) => i.id)
    ).toEqual(["recent", "hour", "day"]);
    expect(
      filterByTimeInterval(items, "custom", "2026-12-15", "2026-12-15", nowMs).map((i) => i.id)
    ).toEqual(["day"]);
  });

  it("reconciles deduplicated traffic share, documented OpenAI cost, and honest null cost for self-hosted models", () => {
    const duplicate = { ...SAMPLE_USAGE[0] };
    const unpricedSelfHosted: UsageMeteringRecord = {
      ...SAMPLE_USAGE[0],
      usageId: "u3",
      requestId: "req3",
      servingProvider: "self_hosted_vllm",
      modelId: "custom-local-llama-70b",
      modelFamily: "llama",
      inputTokens: 80,
      outputTokens: 20,
      totalTokens: 100,
      estimatedCostUsd: null,
      pricingProvenance: "unknown",
      latencyMs: 200,
      status: "failed",
      createdAt: "2026-12-16T00:02:00Z",
    };

    const summary = computeTrafficShareAnalytics([...SAMPLE_USAGE, duplicate, unpricedSelfHosted]);
    // Deduplication removes duplicate req1 -> exactly 3 requests
    expect(summary.totalRequests).toBe(3);
    expect(summary.succeededRequests).toBe(2);
    expect(summary.failedRequests).toBe(1);
    expect(summary.totalInputTokens).toBe(120 + 300 + 80);
    expect(summary.totalOutputTokens).toBe(60 + 150 + 20);
    expect(summary.totalTokens).toBe(180 + 450 + 100);
    expect(summary.totalCostUsd).toBeCloseTo(0.0012, 6);

    // Provider traffic share sums strictly to 100%
    const provSum = summary.providers.reduce((acc, p) => acc + p.trafficSharePct, 0);
    expect(provSum).toBeCloseTo(100, 4);
    expect(summary.models.find((m) => m.modelId === "custom-local-llama-70b")?.costUsd).toBeNull();

    // Documented commercial provider cost calculation for historical records with null stored cost
    const documented = estimateDocumentedCostUsd("openai", "gpt-4o-mini-2024-07-18", 2000, 1000);
    expect(documented).toBeCloseTo(0.0009, 6);
    expect(formatUsdCost(documented)).toBe("$0.000900");
    expect(estimateDocumentedCostUsd("self_hosted_vllm", "custom-local-llama-70b", 2000, 1000)).toBeNull();
  });

  it("aggregates per-platform requests, tokens, active models, and last activity", () => {
    const apps: ApplicationRecord[] = [
      {
        applicationId: "app_ichancetek",
        tenantId: "t1",
        name: "ichancetek.com",
        slug: "ichancetek-com",
        description: "Primary website copilot",
        defaultRoutingProfile: "balanced",
        allowedModels: [],
        status: "active",
        createdBy: "u1",
        createdAt: "2026-12-16T00:00:00Z",
        updatedAt: "2026-12-16T00:00:00Z",
      },
      {
        applicationId: "app_elitebooks",
        tenantId: "t1",
        name: "EliteBooks",
        slug: "elitebooks",
        description: "Accounting assistant",
        defaultRoutingProfile: "lowest_cost",
        allowedModels: [],
        status: "paused",
        createdBy: "u1",
        createdAt: "2026-12-16T00:00:00Z",
        updatedAt: "2026-12-16T00:00:00Z",
      },
    ];

    const appUsage: UsageMeteringRecord[] = [
      { ...SAMPLE_USAGE[0], applicationId: "app_ichancetek" },
      { ...SAMPLE_USAGE[1], applicationId: "app_ichancetek" },
    ];

    const stats = computePlatformAnalytics(apps, appUsage);
    const ichance = stats.get("app_ichancetek")!;
    const elite = stats.get("app_elitebooks")!;

    expect(ichance.requests).toBe(2);
    expect(ichance.totalTokens).toBe(630);
    expect(ichance.activeModels).toEqual([
      "openai/gpt-4o-mini",
      "anthropic/claude-sonnet-4-20250514",
    ]);
    expect(ichance.lastActivityAt).toBe("2026-12-16T00:01:00Z");
    expect(elite.requests).toBe(0);
    expect(elite.costUsd).toBe(0);
  });

  it("maps each provider connection to its live platforms, ready apps, virtual keys, and unhealthy state", () => {
    const healthyConn: ProviderConnectionRecord = {
      connectionId: "conn_live",
      tenantId: "t1",
      name: "OpenAI",
      servingProvider: "openai",
      protocol: "openai_compatible",
      baseUrl: "https://api.openai.com/v1",
      authType: "bearer",
      maskedKey: "••••_live",
      enabled: true,
      priority: 100,
      healthStatus: "healthy",
      lastLatencyMs: 1098,
      discoveredModelsCount: 94,
      notes: "",
      createdBy: "u1",
      createdAt: "2026-12-16T00:00:00Z",
      updatedAt: "2026-12-16T00:00:00Z",
    };
    const unhealthyConn: ProviderConnectionRecord = {
      ...healthyConn,
      connectionId: "conn_broken",
      maskedKey: "••••_bad1",
      healthStatus: "unhealthy",
      discoveredModelsCount: 0,
      lastError: "401 Incorrect API key provided",
    };

    const apps: ApplicationRecord[] = [
      {
        applicationId: "app_ichancetek",
        tenantId: "t1",
        name: "ichancetek.com",
        slug: "ichancetek-com",
        description: "Primary website copilot",
        defaultRoutingProfile: "balanced",
        allowedModels: [],
        status: "active",
        createdBy: "u1",
        createdAt: "2026-12-16T00:00:00Z",
        updatedAt: "2026-12-16T00:00:00Z",
      },
      {
        applicationId: "app_sydney",
        tenantId: "t1",
        name: "iSydney",
        slug: "isydney",
        description: "Ready platform",
        defaultRoutingProfile: "balanced",
        allowedModels: [],
        status: "active",
        createdBy: "u1",
        createdAt: "2026-12-16T00:00:00Z",
        updatedAt: "2026-12-16T00:00:00Z",
      },
    ];

    const keys: ApiKeyRecord[] = [
      {
        keyId: "key_1",
        tenantId: "t1",
        label: "ichancetek.com Virtual Key",
        keyPrefix: "rllm_live_8375da52",
        scopes: ["gateway:invoke"],
        applicationIds: ["app_ichancetek"],
        allowedModels: [],
        allowedProviders: [],
        status: "active",
        createdBy: "u1",
        createdAt: "2026-12-16T00:00:00Z",
      },
    ];

    const liveUsage: UsageMeteringRecord[] = [
      {
        ...SAMPLE_USAGE[0],
        connectionId: "conn_live",
        applicationId: "app_ichancetek",
      },
    ];

    const liveLink = buildProviderConnectionLinks(healthyConn, {
      applications: apps,
      apiKeys: keys,
      usage: liveUsage,
    });
    expect(liveLink.isServing).toBe(true);
    expect(liveLink.routedRequestsCount).toBe(1);
    expect(liveLink.livePlatforms).toEqual([
      { id: "app_ichancetek", name: "ichancetek.com", requests: 1 },
    ]);
    expect(liveLink.authorizedPlatforms).toEqual([{ id: "app_sydney", name: "iSydney" }]);
    expect(liveLink.boundApiKeys).toHaveLength(1);
    expect(liveLink.activeModels).toEqual([{ modelId: "gpt-4o-mini", requests: 1 }]);

    const brokenLink = buildProviderConnectionLinks(unhealthyConn, {
      applications: apps,
      apiKeys: keys,
      usage: liveUsage,
    });
    expect(brokenLink.isServing).toBe(false);
    expect(brokenLink.routedRequestsCount).toBe(0);
    expect(brokenLink.livePlatforms).toHaveLength(0);
    expect(brokenLink.authorizedPlatforms).toHaveLength(0);
    expect(brokenLink.boundApiKeys).toHaveLength(0);
    expect(brokenLink.errorSummary).toContain("401");

    // Dedicated per-application provider connection must NEVER show other apps as authorized
    const dedicatedConn: ProviderConnectionRecord = {
      ...healthyConn,
      connectionId: "conn_dedicated_ichance",
      applicationId: "app_ichancetek",
      applicationName: "ichancetek.com",
    };
    const dedicatedLink = buildProviderConnectionLinks(dedicatedConn, {
      applications: apps,
      apiKeys: keys,
      usage: [],
    });
    expect(dedicatedLink.authorizedPlatforms).toEqual([
      { id: "app_ichancetek", name: "ichancetek.com" },
    ]);
    expect(dedicatedLink.boundApiKeys).toHaveLength(1);
    expect(dedicatedLink.connectionSummary).toContain("Dedicated exclusively to ichancetek.com");
  });

  it("filters 1h, 1d, 30d, 3m, 6m, 1y, and specific calendar years and computes annual breakdowns", () => {
    const nowMs = Date.parse("2026-12-17T12:00:00Z");
    const multiYearUsage: UsageMeteringRecord[] = [
      { ...SAMPLE_USAGE[0], usageId: "y1", requestId: "ry1", createdAt: "2026-12-17T11:30:00Z" }, // within 1h
      { ...SAMPLE_USAGE[0], usageId: "y2", requestId: "ry2", createdAt: "2026-12-16T20:00:00Z" }, // within 1d
      { ...SAMPLE_USAGE[0], usageId: "y3", requestId: "ry3", createdAt: "2026-11-25T12:00:00Z" }, // within 30d
      { ...SAMPLE_USAGE[0], usageId: "y4", requestId: "ry4", createdAt: "2026-10-05T12:00:00Z" }, // within 3m (90d)
      { ...SAMPLE_USAGE[0], usageId: "y5", requestId: "ry5", createdAt: "2026-07-15T12:00:00Z" }, // within 6m (180d)
      { ...SAMPLE_USAGE[1], usageId: "y6", requestId: "ry6", createdAt: "2026-02-01T12:00:00Z" }, // within 1y (365d)
      { ...SAMPLE_USAGE[1], usageId: "y7", requestId: "ry7", createdAt: "2025-06-10T12:00:00Z" }, // 2025
      { ...SAMPLE_USAGE[0], usageId: "y8", requestId: "ry8", createdAt: "2024-03-15T12:00:00Z" }, // 2024
    ];

    expect(filterByTimeInterval(multiYearUsage, "1h", undefined, undefined, nowMs)).toHaveLength(1);
    expect(filterByTimeInterval(multiYearUsage, "24h", undefined, undefined, nowMs)).toHaveLength(2);
    expect(filterByTimeInterval(multiYearUsage, "30d", undefined, undefined, nowMs)).toHaveLength(3);
    expect(filterByTimeInterval(multiYearUsage, "3m", undefined, undefined, nowMs)).toHaveLength(4);
    expect(filterByTimeInterval(multiYearUsage, "6m", undefined, undefined, nowMs)).toHaveLength(5);
    expect(filterByTimeInterval(multiYearUsage, "1y", undefined, undefined, nowMs)).toHaveLength(6);
    expect(
      filterByTimeInterval(multiYearUsage, "year", undefined, undefined, nowMs, 2026)
    ).toHaveLength(6);
    expect(
      filterByTimeInterval(multiYearUsage, "year", undefined, undefined, nowMs, 2025)
    ).toHaveLength(1);
    expect(
      filterByTimeInterval(multiYearUsage, "year", undefined, undefined, nowMs, 2024)
    ).toHaveLength(1);

    const years = extractAvailableYears(multiYearUsage, 2026);
    expect(years).toEqual([2026, 2025, 2024]);

    const yearly = computeYearlyMetricsBreakdown(multiYearUsage, 2026);
    expect(yearly.find((r) => r.year === 2026)?.requests).toBe(6);
    expect(yearly.find((r) => r.year === 2025)?.requests).toBe(1);
    expect(yearly.find((r) => r.year === 2024)?.requests).toBe(1);
    expect(formatTimeWindowLabel("3m")).toBe("Last 3 Months");
    expect(formatTimeWindowLabel("6m")).toBe("Last 6 Months");
    expect(formatTimeWindowLabel("1y")).toBe("Last 1 Year");
    expect(formatTimeWindowLabel("year", 2025)).toBe("Year 2025");

    // Date & time stamp helpers include both calendar date (year) and time
    const fullStamp = formatDateTimeStamp("2026-12-17T11:30:00Z");
    const compactStamp = formatCompactDateTimeStamp("2026-12-17T11:30:00Z");
    expect(fullStamp).toContain("2026");
    expect(compactStamp).toContain("2026");
    expect(compactStamp).toContain("·");
    expect(formatDateTimeStamp(null)).toBe("No activity yet");

    const span = getTelemetryTimeSpan(multiYearUsage);
    expect(span.firstAt).toBe("2024-03-15T12:00:00Z");
    expect(span.lastAt).toBe("2026-12-17T11:30:00Z");
    expect(span.spanLabel).toContain("→");
    expect(yearly.find((r) => r.year === 2026)?.lastActivityAt).toBe("2026-12-17T11:30:00Z");
  });

  it("resolves documented pricing for gpt-6/5.6/realtime/audio/claude-4.5/gemini-3 and returns $0.0000 for 0-token & idle apps", () => {
    // Extended commercial models discovered on live accounts
    expect(getDocumentedModelRates("openai", "gpt-6.1-terra")).not.toBeNull();
    expect(getDocumentedModelRates("openai", "gpt-5.6-terra")).not.toBeNull();
    expect(getDocumentedModelRates("openai", "gpt-realtime-2.1-mini")).not.toBeNull();
    expect(getDocumentedModelRates("openai", "gpt-4o-mini-tts")).not.toBeNull();
    expect(getDocumentedModelRates("openai", "whisper-1")).not.toBeNull();
    expect(getDocumentedModelRates("anthropic", "claude-sonnet-4.5")).not.toBeNull();
    expect(getDocumentedModelRates("google", "gemini-3-flash")).not.toBeNull();

    // Real token cost resolved for gpt-6.1-terra when stored cost was null
    const gpt6Cost = resolveRecordCostUsd({
      servingProvider: "openai",
      modelId: "gpt-6.1-terra",
      inputTokens: 1000,
      outputTokens: 500,
      estimatedCostUsd: null,
    });
    expect(gpt6Cost).toBeCloseTo(0.01, 6);

    // Zero-token failed/blocked call resolves to 0 ($0.0000), never "Not Available"
    const zeroTokenCost = resolveRecordCostUsd({
      servingProvider: "openai",
      modelId: "gpt-4o",
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: null,
    });
    expect(zeroTokenCost).toBe(0);
    expect(formatUsdCost(zeroTokenCost)).toBe("$0.0000");

    // Idle application with 0 requests resolves to costUsd = 0 ($0.0000), never "Not Available"
    const idleApps: ApplicationRecord[] = [
      {
        applicationId: "app_idle",
        tenantId: "t1",
        projectId: "proj_1",
        name: "ichancetek.com",
        slug: "ichancetek-com",
        description: "Primary web platform",
        defaultRoutingProfile: "balanced",
        allowedModels: [],
        status: "active",
        createdBy: "uid_1",
        createdAt: "2026-12-16T00:00:00Z",
        updatedAt: "2026-12-16T00:00:00Z",
      },
    ];
    const platMap = computePlatformAnalytics(idleApps, [], [], []);
    expect(platMap.get("app_idle")?.costUsd).toBe(0);
    expect(formatUsdCost(platMap.get("app_idle")?.costUsd)).toBe("$0.0000");
  });
});

