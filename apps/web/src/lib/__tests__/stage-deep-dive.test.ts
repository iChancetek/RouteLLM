import { describe, expect, it } from "vitest";
import {
  buildApplicationDeepDive,
  buildCoreStageDeepDive,
  buildModelDeepDive,
  buildProjectDeepDive,
} from "../stage-deep-dive";
import {
  CONSOLE_UNSCOPED_APP_ID,
  UNSCOPED_API_KEY_SCOPE_ID,
  computePlatformAnalytics,
  enrichUsageWithTraces,
  filterRecordsByAppScope,
  getKeysForApplication,
  resolveRecordAppScopeId,
} from "../live-telemetry";
import {
  ApiKeyRecord,
  ApplicationRecord,
  ModelRegistryEntry,
  ProjectRecord,
  ProviderConnectionRecord,
  RequestTraceRecord,
  RoutingPolicyRecord,
  UsageMeteringRecord,
} from "../types";

const SAMPLE_PROVIDERS: ProviderConnectionRecord[] = [
  {
    connectionId: "prov_ok",
    tenantId: "t1",
    name: "OpenAI",
    servingProvider: "openai",
    protocol: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    authType: "bearer",
    maskedKey: "••••_t8A",
    enabled: true,
    priority: 100,
    healthStatus: "healthy",
    lastLatencyMs: 920,
    discoveredModelsCount: 94,
    notes: "",
    createdBy: "u1",
    createdAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
  },
];

const SAMPLE_MODELS: ModelRegistryEntry[] = [
  {
    entryId: "m1",
    tenantId: "t1",
    connectionId: "prov_ok",
    connectionName: "OpenAI",
    servingProvider: "openai",
    endpointUrl: "https://api.openai.com/v1",
    modelId: "gpt-4.1",
    displayName: "GPT-4.1",
    modelFamily: "openai",
    modalities: ["text", "image"],
    contextWindow: 1000000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    supportsReasoning: false,
    supportsEmbeddings: false,
    pricingProvenance: "provider_documented",
    capabilityProvenance: "discovered_live",
    deprecationStatus: "active",
    enabled: true,
    discoveredAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
  },
];

const SAMPLE_APPS: ApplicationRecord[] = [
  {
    applicationId: "app_ichancetek",
    tenantId: "t1",
    name: "ichancetek.com",
    slug: "ichancetek-com",
    description: "Production Copilot",
    defaultRoutingProfile: "balanced",
    allowedModels: [],
    monthlyBudgetUsd: 50,
    status: "active",
    createdBy: "u1",
    createdAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
  },
];

const SAMPLE_KEYS: ApiKeyRecord[] = [
  {
    keyId: "key_1",
    tenantId: "t1",
    label: "iChanceTEK.com",
    keyPrefix: "rllm_live_64ca6e9b",
    scopes: ["gateway:invoke"],
    applicationIds: ["app_ichancetek"],
    allowedModels: [],
    allowedProviders: [],
    rateLimitRpm: 120,
    budgetLimitUsd: 50,
    status: "active",
    requestCount: 11,
    createdBy: "u1",
    createdAt: "2026-12-16T00:00:00Z",
  },
];

const SAMPLE_POLICIES: RoutingPolicyRecord[] = [
  {
    policyId: "pol_default",
    tenantId: "t1",
    version: 1,
    name: "Enterprise Cost-Balanced",
    description: "Balances quality & cost",
    enabled: true,
    isDefault: true,
    defaultProfile: "balanced",
    defaultStrategy: "predictive",
    blockExternalOnSensitiveData: true,
    enableLoadBalancing: true,
    allowedProviders: ["openai"],
    blockedProviders: [],
    allowedModels: [],
    blockedModels: [],
    allowedRegions: [],
    allowSameProviderFallback: true,
    allowCrossProviderFallback: true,
    maxFallbackAttempts: 2,
    createdBy: "u1",
    createdAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
  },
];

const SAMPLE_USAGE: UsageMeteringRecord[] = [
  {
    usageId: "u1",
    requestId: "req_1",
    tenantId: "t1",
    connectionId: "prov_ok",
    applicationId: "app_ichancetek",
    servingProvider: "openai",
    modelId: "gpt-4.1",
    modelFamily: "openai",
    inputTokens: 1200,
    outputTokens: 600,
    totalTokens: 1800,
    estimatedCostUsd: null,
    latencyMs: 940,
    status: "succeeded",
    createdAt: "2026-12-16T12:00:00Z",
  },
  {
    usageId: "u2",
    requestId: "req_2",
    tenantId: "t1",
    connectionId: "prov_ok",
    servingProvider: "openai",
    modelId: "gpt-6.1-terra",
    modelFamily: "openai",
    inputTokens: 400,
    outputTokens: 200,
    totalTokens: 600,
    estimatedCostUsd: null,
    latencyMs: 1420,
    status: "succeeded",
    createdAt: "2026-12-16T12:05:00Z",
  },
];

const SAMPLE_TRACES: RequestTraceRecord[] = [
  {
    requestId: "req_1",
    tenantId: "t1",
    endpoint: "/v1/chat/completions",
    authMode: "api_key",
    applicationId: "app_ichancetek",
    requestedModel: "auto",
    resolvedModelId: "gpt-4.1",
    connectionId: "prov_ok",
    servingProvider: "openai",
    modelFamily: "openai",
    stream: false,
    status: "succeeded",
    latencyMs: 940,
    inputTokens: 1200,
    outputTokens: 600,
    totalTokens: 1800,
    routingDecision: {
      mode: "auto",
      strategy: "predictive",
      requestedModelOrAlias: "auto",
      resolvedProfile: "balanced",
      detectedTaskCategory: "coding",
      promptAnalysis: {
        intent: "coding",
        complexityTier: "complex",
        complexityScore: 0.84,
        promptLengthChars: 420,
        estimatedInputTokens: 1200,
        domain: "software_engineering",
        latencyNeed: "standard",
        dataSensitivity: "internal",
        detectedPiiCategories: [],
      },
      estimatedInputTokens: 1200,
      requiredModalities: ["text"],
      requiresTools: false,
      requiresStructuredOutputs: false,
      routingScope: "same_provider",
      selectedConnectionId: "prov_ok",
      selectedServingProvider: "openai",
      selectedModelId: "gpt-4.1",
      selectedModelFamily: "openai",
      candidatesEvaluated: [
        {
          entryId: "m1",
          connectionId: "prov_ok",
          servingProvider: "openai",
          modelId: "gpt-4.1",
          modelFamily: "openai",
          eligible: true,
          exclusionReasons: [],
          totalScore: 0.91,
          scoreBreakdown: { cost: 0.8 },
          circuitState: "healthy",
        },
      ],
      fallbackEvents: [],
      cascadeEvents: [],
    },
    createdAt: "2026-12-16T12:00:00Z",
  },
];

describe("buildCoreStageDeepDive", () => {
  it("produces 4 completely distinct stage deep dives with unique KPIs, charts, and items", () => {
    const baseCtx = {
      providers: SAMPLE_PROVIDERS,
      models: SAMPLE_MODELS,
      usage: SAMPLE_USAGE,
      requestTraces: SAMPLE_TRACES,
      applications: SAMPLE_APPS,
      apiKeys: SAMPLE_KEYS,
      routingPolicies: SAMPLE_POLICIES,
    };

    const s1 = buildCoreStageDeepDive({ ...baseCtx, stageId: "stage-1" });
    const s2 = buildCoreStageDeepDive({ ...baseCtx, stageId: "stage-2" });
    const s3 = buildCoreStageDeepDive({ ...baseCtx, stageId: "stage-3" });
    const s4 = buildCoreStageDeepDive({ ...baseCtx, stageId: "stage-4" });

    // Every stage has a unique title and distinct KPI labels (never duplicated 3-KPI boilerplate)
    const titles = new Set([s1.title, s2.title, s3.title, s4.title]);
    expect(titles.size).toBe(4);

    const kpiSets = [s1, s2, s3, s4].map((s) =>
      (s.kpis ?? []).map((k) => k.label).join("|")
    );
    expect(new Set(kpiSets).size).toBe(4);

    // Stage 1: Auth, Virtual Keys & Connected Platforms — AND every KPI card drills deeper!
    expect(s1.kpis?.[0].label).toBe("Active Virtual Keys");
    expect(s1.kpis?.[0].value).toBe("1");
    expect(s1.kpis?.[0].detail?.title).toContain("Tenant Virtual Keys");
    expect(s1.kpis?.[0].detail?.items?.length).toBeGreaterThan(0);

    expect(s1.kpis?.[1].label).toBe("Connected Platforms");
    expect(s1.kpis?.[1].value).toBe("1");
    expect(s1.kpis?.[1].detail?.title).toContain("Connected Platforms");
    expect(s1.kpis?.[1].detail?.items?.some((i) => i.title.includes("ichancetek.com"))).toBe(true);

    expect(s1.kpis?.[2].label).toBe("Verified Ingress Calls");
    expect(s1.kpis?.[2].detail?.title).toContain("Verified Ingress Calls");
    expect(s1.kpis?.[2].detail?.kpis?.[0].detail?.title).toContain("Virtual API Key Calls");

    expect(s1.donut?.data.length).toBeGreaterThan(0);
    expect(Object.keys(s1.donut?.detailById ?? {}).length).toBeGreaterThan(0);
    expect(s1.items?.some((i) => i.title.includes("iChanceTEK.com"))).toBe(true);

    // Every single KPI card across Stages 1-4 supports nested deep-dive drill-down
    for (const stage of [s1, s2, s3, s4]) {
      for (const kpi of stage.kpis ?? []) {
        expect(kpi.detail, `Missing nested detail on ${stage.title} -> ${kpi.label}`).toBeDefined();
        expect(kpi.detail?.title.length).toBeGreaterThan(0);
      }
    }

    // Stage 2: Prompt, Complexity & Modality Analysis
    expect(s2.kpis?.[0].label).toBe("Avg Prompt / Output");
    expect(s2.kpis?.[2].value).toContain("1 Complex");
    expect(s2.donut?.title).toContain("Task Intent");
    expect(s2.bars?.data.length).toBe(2);

    // Stage 3: Strategy, Policies & Candidate Scoring
    expect(s3.kpis?.[0].label).toBe("Active Routing Policies");
    expect(s3.kpis?.[0].value).toBe("1");
    expect(s3.kpis?.[1].value).toContain("1 Auto");
    expect(s3.items?.some((i) => i.title.includes("Enterprise Cost-Balanced"))).toBe(true);

    // Stage 4: Execution, Failover & Circuit Health
    expect(s4.kpis?.[0].label).toBe("Success Rate");
    expect(s4.kpis?.[0].value).toBe("100.0%");
    expect(s4.donut?.title).toContain("Outcome");
    expect(s4.bars?.title).toContain("Latency");
    expect(s4.items?.some((i) => i.title.includes("Endpoint · OpenAI"))).toBe(true);
  });

  it("builds a dedicated model deep dive scoped strictly to the clicked model", () => {
    const dive = buildModelDeepDive({
      modelKey: "openai/gpt-4.1",
      models: SAMPLE_MODELS,
      usage: SAMPLE_USAGE,
      applications: SAMPLE_APPS,
    });

    expect(dive.title).toBe("openai/gpt-4.1");
    expect(dive.kpis?.[0].value).toBe("1");
    expect(dive.kpis?.[1].value).toBe("1,800");
    // Reconciles documented pricing for gpt-4.1 (1200 in * $2/M + 600 out * $8/M = $0.0072)
    expect(dive.kpis?.[1].hint).toContain("$0.0072");
    expect(dive.items).toHaveLength(1);
    expect(dive.items?.[0].title).toContain("ichancetek.com");
    for (const kpi of dive.kpis ?? []) {
      expect(kpi.detail).toBeDefined();
    }
  });

  it("filters records by individual app, multi-app subset, console, or combined workspace scope", () => {
    const records = [
      { ...SAMPLE_USAGE[0], applicationId: "app_famio" },
      { ...SAMPLE_USAGE[1], applicationId: "app_elitebooks" },
      { ...SAMPLE_USAGE[1], usageId: "u3", requestId: "req_3", applicationId: null },
    ];

    expect(filterRecordsByAppScope(records, null)).toHaveLength(3);
    expect(filterRecordsByAppScope(records, ["app_famio"])).toHaveLength(1);
    expect(filterRecordsByAppScope(records, ["app_famio", "app_elitebooks"])).toHaveLength(2);
    expect(filterRecordsByAppScope(records, [CONSOLE_UNSCOPED_APP_ID])).toHaveLength(1);
  });

  it("builds a Project Deep Dive listing every linked app (famio.us & elitebooks) with individual metrics and nested app drill-downs", () => {
    const project: ProjectRecord = {
      projectId: "proj_431d81115b3a42",
      tenantId: "t1",
      name: "ChanceTEK Web",
      description: "Production web portfolio",
      environment: "production",
      createdBy: "u1",
      createdAt: "2026-12-16T00:00:00Z",
    };

    const projectApps: ApplicationRecord[] = [
      {
        ...SAMPLE_APPS[0],
        applicationId: "app_famio",
        projectId: project.projectId,
        name: "famio.us",
        slug: "famio-us",
      },
      {
        ...SAMPLE_APPS[0],
        applicationId: "app_elitebooks",
        projectId: project.projectId,
        name: "elitebooks",
        slug: "elitebooks",
      },
    ];

    const appUsage: UsageMeteringRecord[] = [
      {
        ...SAMPLE_USAGE[0],
        applicationId: "app_famio",
        projectId: project.projectId,
      },
    ];

    const projDive = buildProjectDeepDive({
      project,
      applications: projectApps,
      usage: appUsage,
      requestTraces: [],
      apiKeys: SAMPLE_KEYS,
      models: SAMPLE_MODELS,
    });

    expect(projDive.title).toBe("ChanceTEK Web");
    expect(projDive.kpis?.[0].value).toBe("2");
    expect(projDive.items?.some((i) => i.title === "famio.us")).toBe(true);
    expect(projDive.items?.some((i) => i.title === "elitebooks")).toBe(true);

    const famioItem = projDive.items?.find((i) => i.title === "famio.us");
    expect(famioItem?.subtitle).toContain("1 req");
    expect(famioItem?.detail?.title).toBe("famio.us");
    expect(famioItem?.detail?.kpis?.every((k) => Boolean(k.detail))).toBe(true);

    const eliteItem = projDive.items?.find((i) => i.title === "elitebooks");
    expect(eliteItem?.subtitle).toContain("0 req");
    expect(eliteItem?.detail?.title).toBe("elitebooks");

    const singleAppDive = buildApplicationDeepDive({
      app: projectApps[0],
      project,
      usage: appUsage,
      requestTraces: [],
      apiKeys: SAMPLE_KEYS,
      models: SAMPLE_MODELS,
    });
    expect(singleAppDive.title).toBe("famio.us");
    expect(singleAppDive.kpis?.[0].value).toBe("1");
    expect(singleAppDive.kpis?.[1].value).toBe("1,800");
  });

  it("reconciles 100% of requests across apps, key-label matches, unbound API keys, and console with zero drift", () => {
    const apps: ApplicationRecord[] = [
      {
        ...SAMPLE_APPS[0],
        applicationId: "app_famio",
        name: "famio.us",
        slug: "famio-us",
      },
      {
        ...SAMPLE_APPS[0],
        applicationId: "app_ichance_new",
        name: "ichancetek.com",
        slug: "ichancetek-com",
      },
    ];

    const keys: ApiKeyRecord[] = [
      {
        ...SAMPLE_KEYS[0],
        keyId: "key_famio",
        label: "famio.us Virtual Key",
        applicationIds: ["app_famio"],
      },
      {
        ...SAMPLE_KEYS[0],
        keyId: "key_ichance_legacy",
        label: "iChanceTEK.com",
        // Simulates key created before app was moved/recreated under ChanceTEK Web
        applicationIds: ["app_deleted_old"],
      },
      {
        ...SAMPLE_KEYS[0],
        keyId: "key_temp",
        label: "Ad-hoc Script Key",
        applicationIds: [],
      },
    ];

    const rawUsage: UsageMeteringRecord[] = [
      { ...SAMPLE_USAGE[0], usageId: "u_f1", requestId: "r_f1", applicationId: "app_famio", apiKeyId: "key_famio" },
      { ...SAMPLE_USAGE[0], usageId: "u_ic1", requestId: "r_ic1", applicationId: null, apiKeyId: "key_ichance_legacy", authMode: "api_key" },
      { ...SAMPLE_USAGE[0], usageId: "u_ic2", requestId: "r_ic2", applicationId: "app_deleted_old", apiKeyId: "key_ichance_legacy", authMode: "api_key" },
      { ...SAMPLE_USAGE[0], usageId: "u_tmp", requestId: "r_tmp", applicationId: null, apiKeyId: "key_temp", authMode: "api_key" },
      { ...SAMPLE_USAGE[0], usageId: "u_con", requestId: "r_con", applicationId: null, apiKeyId: null, authMode: "firebase_user" },
    ];

    const reconciled = enrichUsageWithTraces(rawUsage, []);
    const stats = computePlatformAnalytics(apps, reconciled, [], keys);

    // famio.us gets 1, ichancetek.com recovers BOTH of its iChanceTEK.com key calls (2)!
    expect(stats.get("app_famio")?.requests).toBe(1);
    expect(stats.get("app_ichance_new")?.requests).toBe(2);
    expect(getKeysForApplication(apps[1], keys, apps).map((k) => k.keyId)).toEqual([
      "key_ichance_legacy",
    ]);

    // Unbound API key & Console are strictly separated and sum to 100% of total requests
    const unboundCount = reconciled.filter(
      (u) => resolveRecordAppScopeId(u, apps, keys) === UNSCOPED_API_KEY_SCOPE_ID
    ).length;
    const consoleCount = reconciled.filter(
      (u) => resolveRecordAppScopeId(u, apps, keys) === CONSOLE_UNSCOPED_APP_ID
    ).length;
    expect(unboundCount).toBe(1);
    expect(consoleCount).toBe(1);
    expect(
      (stats.get("app_famio")?.requests ?? 0) +
        (stats.get("app_ichance_new")?.requests ?? 0) +
        unboundCount +
        consoleCount
    ).toBe(reconciled.length);

    // Filtering by Select All Apps (famio.us + ichancetek.com) returns exactly 3 (1 + 2)
    expect(
      filterRecordsByAppScope(reconciled, ["app_famio", "app_ichance_new"], apps, keys)
    ).toHaveLength(3);
  });
});
