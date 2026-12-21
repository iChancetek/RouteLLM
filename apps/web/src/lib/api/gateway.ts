import {
  AdaptiveRecommendation,
  AgentRecord,
  ApiKeyCreateResponse,
  ApiKeyIntrospectResponse,
  ApiKeyRecord,
  ApplicationRecord,
  AuditLogRecord,
  BenchmarkCase,
  BenchmarkRecord,
  BillingLedgerEntry,
  BootstrapResponse,
  BudgetRecord,
  CircuitBreakerSnapshot,
  ComparisonSessionRecord,
  ConversationMessageItem,
  ConversationRecord,
  CostIntelligenceSummary,
  DiscoverySyncResponse,
  EvaluationRunRecord,
  GatewayChatResponse,
  GovernancePolicyRecord,
  KnowledgeCollectionRecord,
  MarketplaceModelDetail,
  McpServerRecord,
  McpToolInvokeResponse,
  ModelFamily,
  ModelPromotionRecord,
  ModelRegistryEntry,
  ObservabilityIntegrationRecord,
  OverviewMetricsResponse,
  PiiInspectResponse,
  PipelineExecutionRecord,
  PipelineRecord,
  PipelineStepDefinition,
  ProjectRecord,
  PromptRecord,
  PromptVersionRecord,
  ProviderConnectionRecord,
  ProviderHealthCheckResult,
  ProviderModelTelemetrySummary,
  ProviderPresetDescriptor,
  RequestTraceRecord,
  RoutingDecisionRecord,
  RoutingPolicyRecord,
  RoutingProfile,
  RoutingRule,
  RoutingStrategy,
  SemanticCacheStats,
  ServingProvider,
  TenantContextResponse,
  TenantMemberRecord,
  TenantRecord,
  TenantRole,
  UsageMeteringRecord,
  UserMembershipSummary,
  VectorSearchResponse,
} from "@/lib/types";

const GATEWAY_BASE_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:8000";

export class GatewayError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: string;
    token: string;
    tenantId?: string | null;
    body?: unknown;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.token}`,
  };
  if (options.tenantId) {
    headers["X-Tenant-Id"] = options.tenantId;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${GATEWAY_BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });

  if (!res.ok) {
    let detail = `Gateway error (${res.status})`;
    try {
      const errJson = await res.json();
      if (typeof errJson?.detail === "string") {
        detail = errJson.detail;
      } else if (typeof errJson?.detail?.error?.message === "string") {
        detail = errJson.detail.error.message;
      } else if (typeof errJson?.detail?.message === "string") {
        detail = errJson.detail.message;
      } else if (typeof errJson?.error?.message === "string") {
        detail = errJson.error.message;
      }
    } catch {
      // ignore non-json error body
    }
    throw new GatewayError(detail, res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const gatewayApi = {
  bootstrapUser(token: string) {
    return request<BootstrapResponse>("/v1/tenants/bootstrap", {
      method: "POST",
      token,
    });
  },
  listTenants(token: string) {
    return request<UserMembershipSummary[]>("/v1/tenants", { token });
  },
  createOrganization(token: string, name: string) {
    return request<TenantRecord>("/v1/tenants/organizations", {
      method: "POST",
      token,
      body: { name },
    });
  },
  getCurrentTenantContext(token: string, tenantId: string) {
    return request<TenantContextResponse>("/v1/tenants/current", {
      token,
      tenantId,
    });
  },
  listMembers(token: string, tenantId: string) {
    return request<TenantMemberRecord[]>("/v1/tenants/current/members", {
      token,
      tenantId,
    });
  },
  addMember(
    token: string,
    tenantId: string,
    payload: { uid: string; email?: string; display_name?: string; role: TenantRole }
  ) {
    return request<TenantMemberRecord>("/v1/tenants/current/members", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  getOverview(token: string, tenantId: string) {
    return request<OverviewMetricsResponse>("/v1/overview", { token, tenantId });
  },
  listProjects(token: string, tenantId: string) {
    return request<ProjectRecord[]>("/v1/projects", { token, tenantId });
  },
  createProject(
    token: string,
    tenantId: string,
    payload: { name: string; description: string; environment: "development" | "staging" | "production" }
  ) {
    return request<ProjectRecord>("/v1/projects", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  deleteProject(token: string, tenantId: string, projectId: string) {
    return request<void>(`/v1/projects/${projectId}`, {
      method: "DELETE",
      token,
      tenantId,
    });
  },
  listApplications(token: string, tenantId: string, limit = 100) {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    return request<ApplicationRecord[]>(`/v1/applications?limit=${safeLimit}`, {
      token,
      tenantId,
    });
  },
  createApplication(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      description: string;
      projectId?: string;
      defaultRoutingProfile: string;
      allowedModels?: string[];
      monthlyBudgetUsd?: number;
    }
  ) {
    return request<ApplicationRecord>("/v1/applications", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  updateApplication(
    token: string,
    tenantId: string,
    applicationId: string,
    payload: {
      name?: string;
      description?: string;
      defaultRoutingProfile?: string;
      allowedModels?: string[];
      monthlyBudgetUsd?: number;
      status?: "active" | "paused";
    }
  ) {
    return request<ApplicationRecord>(`/v1/applications/${applicationId}`, {
      method: "PATCH",
      token,
      tenantId,
      body: payload,
    });
  },
  deleteApplication(token: string, tenantId: string, applicationId: string) {
    return request<void>(`/v1/applications/${applicationId}`, {
      method: "DELETE",
      token,
      tenantId,
    });
  },
  listApiKeys(token: string, tenantId: string) {
    return request<ApiKeyRecord[]>("/v1/api-keys", { token, tenantId });
  },
  createApiKey(
    token: string,
    tenantId: string,
    payload: {
      label: string;
      projectIds?: string[];
      applicationIds?: string[];
      allowedModels?: string[];
      allowedProviders: string[];
      rateLimitRpm?: number;
      budgetLimitUsd?: number;
      expiresInDays?: 1 | 30 | 90 | null;
    }
  ) {
    return request<ApiKeyCreateResponse>("/v1/api-keys", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  rotateApiKey(
    token: string,
    tenantId: string,
    keyId: string,
    payload?: {
      expiresInDays?: 1 | 30 | 90 | null;
      invalidatePreviousImmediately?: boolean;
      gracePeriodMinutes?: number;
    }
  ) {
    return request<ApiKeyCreateResponse>(`/v1/api-keys/${keyId}/rotate`, {
      method: "POST",
      token,
      tenantId,
      body: payload ?? {},
    });
  },
  deleteApiKey(token: string, tenantId: string, keyId: string) {
    return request<void>(`/v1/api-keys/${keyId}`, {
      method: "DELETE",
      token,
      tenantId,
    });
  },
  introspectVirtualKey(secretKey: string) {
    return request<ApiKeyIntrospectResponse>("/v1/api-keys/introspect", {
      token: secretKey,
    });
  },
  invokeChatWithVirtualKey(
    secretKey: string,
    payload: {
      model: string;
      messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
      max_tokens?: number;
      routing_profile?: RoutingProfile;
      routing_strategy?: RoutingStrategy;
    }
  ) {
    return request<GatewayChatResponse>("/v1/chat/completions", {
      method: "POST",
      token: secretKey,
      body: { ...payload, stream: false },
    });
  },
  revokeApiKey(token: string, tenantId: string, keyId: string) {
    return request<ApiKeyRecord>(`/v1/api-keys/${keyId}/revoke`, {
      method: "POST",
      token,
      tenantId,
    });
  },
  listAuditLogs(token: string, tenantId: string) {
    return request<AuditLogRecord[]>("/v1/audit-logs", { token, tenantId });
  },
  listProviderPresets(token: string) {
    return request<ProviderPresetDescriptor[]>("/v1/providers/presets", { token });
  },
  listProviders(token: string, tenantId: string, applicationId?: string) {
    const qs = applicationId ? `?application_id=${encodeURIComponent(applicationId)}` : "";
    return request<ProviderConnectionRecord[]>(`/v1/providers${qs}`, { token, tenantId });
  },
  verifyProviderCredentials(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      servingProvider: ServingProvider;
      applicationId?: string;
      baseUrl?: string;
      region?: string;
      apiKey?: string;
      priority?: number;
    }
  ) {
    return request<ProviderHealthCheckResult>("/v1/providers/verify", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  createProvider(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      servingProvider: ServingProvider;
      applicationId?: string;
      baseUrl?: string;
      region?: string;
      apiKey?: string;
      priority?: number;
      verifyOnCreate?: boolean;
      notes?: string;
    }
  ) {
    return request<ProviderConnectionRecord>("/v1/providers", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  updateProvider(
    token: string,
    tenantId: string,
    connectionId: string,
    payload: { enabled?: boolean; priority?: number; name?: string; applicationId?: string }
  ) {
    return request<ProviderConnectionRecord>(`/v1/providers/${connectionId}`, {
      method: "PATCH",
      token,
      tenantId,
      body: payload,
    });
  },
  rotateProviderSecret(
    token: string,
    tenantId: string,
    connectionId: string,
    apiKey: string
  ) {
    return request<ProviderConnectionRecord>(`/v1/providers/${connectionId}/rotate-secret`, {
      method: "POST",
      token,
      tenantId,
      body: { apiKey },
    });
  },
  deleteProvider(token: string, tenantId: string, connectionId: string) {
    return request<void>(`/v1/providers/${connectionId}`, {
      method: "DELETE",
      token,
      tenantId,
    });
  },
  testProvider(token: string, tenantId: string, connectionId: string) {
    return request<ProviderHealthCheckResult>(`/v1/providers/${connectionId}/test`, {
      method: "POST",
      token,
      tenantId,
    });
  },
  discoverProviderModels(token: string, tenantId: string, connectionId: string) {
    return request<DiscoverySyncResponse>(`/v1/providers/${connectionId}/discover`, {
      method: "POST",
      token,
      tenantId,
    });
  },
  listModels(
    token: string,
    tenantId: string,
    filters?: {
      servingProvider?: ServingProvider | "";
      modelFamily?: ModelFamily | "";
      modality?: string;
      applicationId?: string;
    }
  ) {
    const params = new URLSearchParams();
    if (filters?.servingProvider) params.set("serving_provider", filters.servingProvider);
    if (filters?.modelFamily) params.set("model_family", filters.modelFamily);
    if (filters?.modality) params.set("modality", filters.modality);
    if (filters?.applicationId) params.set("application_id", filters.applicationId);
    const qs = params.toString() ? `?${params.toString()}` : "";
    return request<ModelRegistryEntry[]>(`/v1/models${qs}`, { token, tenantId });
  },
  registerManualModel(
    token: string,
    tenantId: string,
    payload: {
      connectionId: string;
      modelId: string;
      displayName?: string;
      modelFamily?: ModelFamily;
      modalities: string[];
      contextWindow?: number;
      inputPricePerMillionUsd?: number;
      outputPricePerMillionUsd?: number;
    }
  ) {
    return request<ModelRegistryEntry>("/v1/models/manual", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  updateModelEntry(
    token: string,
    tenantId: string,
    entryId: string,
    payload: { enabled?: boolean }
  ) {
    return request<ModelRegistryEntry>(`/v1/models/${entryId}`, {
      method: "PATCH",
      token,
      tenantId,
      body: payload,
    });
  },
  invokeChatCompletion(
    token: string,
    tenantId: string,
    payload: {
      model: string;
      messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
      temperature?: number;
      max_tokens?: number;
      provider_connection_id?: string;
      application_id?: string;
      routing_profile?: RoutingProfile;
      routing_strategy?: RoutingStrategy;
      policy_id?: string;
    }
  ) {
    return request<GatewayChatResponse>("/v1/chat/completions", {
      method: "POST",
      token,
      tenantId,
      body: { ...payload, stream: false },
    });
  },
  async *streamChatCompletion(
    token: string,
    tenantId: string,
    payload: {
      model: string;
      messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
      temperature?: number;
      max_tokens?: number;
      provider_connection_id?: string;
      application_id?: string;
    }
  ): AsyncGenerator<Record<string, unknown>, void, unknown> {
    const res = await fetch(`${GATEWAY_BASE_URL}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Tenant-Id": tenantId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...payload, stream: true }),
    });
    if (!res.ok) {
      let detail = `Gateway error (${res.status})`;
      try {
        const j = await res.json();
        detail = j?.detail?.error?.message ?? j?.detail ?? detail;
      } catch {
        // ignore
      }
      throw new GatewayError(String(detail), res.status);
    }
    if (!res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === "[DONE]") return;
        if (dataStr) yield JSON.parse(dataStr) as Record<string, unknown>;
      }
    }
  },
  listUsage(token: string, tenantId: string, limit = 100) {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    return request<UsageMeteringRecord[]>(`/v1/usage?limit=${safeLimit}`, { token, tenantId });
  },
  listRequestTraces(token: string, tenantId: string, limit = 100) {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    return request<RequestTraceRecord[]>(`/v1/requests?limit=${safeLimit}`, {
      token,
      tenantId,
    });
  },
  getRequestTrace(token: string, tenantId: string, requestId: string) {
    return request<RequestTraceRecord>(`/v1/requests/${requestId}`, { token, tenantId });
  },
  listRoutingPolicies(token: string, tenantId: string) {
    return request<RoutingPolicyRecord[]>("/v1/routing/policies", { token, tenantId });
  },
  createRoutingPolicy(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      description?: string;
      isDefault: boolean;
      defaultProfile: RoutingProfile;
      defaultStrategy?: RoutingStrategy;
      routingRules?: RoutingRule[];
      blockExternalOnSensitiveData?: boolean;
      cascadeMinQualityScore?: number;
      enableLoadBalancing?: boolean;
      allowedProviders: ServingProvider[];
      blockedProviders: ServingProvider[];
      allowSameProviderFallback: boolean;
      allowCrossProviderFallback: boolean;
      maxCostPerMillionInputUsd?: number;
      monthlyBudgetUsd?: number;
    }
  ) {
    return request<RoutingPolicyRecord>("/v1/routing/policies", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  deleteRoutingPolicy(token: string, tenantId: string, policyId: string) {
    return request<void>(`/v1/routing/policies/${policyId}`, {
      method: "DELETE",
      token,
      tenantId,
    });
  },
  evaluateRouting(
    token: string,
    tenantId: string,
    payload: {
      model: string;
      messages: Array<{ role: string; content: string }>;
      routingProfile?: RoutingProfile;
      routingStrategy?: RoutingStrategy;
      policyId?: string;
    }
  ) {
    return request<RoutingDecisionRecord>("/v1/routing/evaluate", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  listCircuits(token: string, tenantId: string) {
    return request<CircuitBreakerSnapshot[]>("/v1/routing/circuits", { token, tenantId });
  },
  getProviderTelemetry(token: string, tenantId: string) {
    return request<ProviderModelTelemetrySummary[]>("/v1/telemetry/providers", { token, tenantId });
  },
  searchMarketplace(
    token: string,
    tenantId: string,
    filters?: {
      search?: string;
      modelFamily?: ModelFamily | "";
      modality?: string;
      supportsTools?: boolean;
      supportsVision?: boolean;
      supportsReasoning?: boolean;
    }
  ) {
    const p = new URLSearchParams();
    if (filters?.search) p.set("search", filters.search);
    if (filters?.modelFamily) p.set("model_family", filters.modelFamily);
    if (filters?.modality) p.set("modality", filters.modality);
    if (filters?.supportsTools) p.set("supports_tools", "true");
    if (filters?.supportsVision) p.set("supports_vision", "true");
    if (filters?.supportsReasoning) p.set("supports_reasoning", "true");
    const qs = p.toString() ? `?${p.toString()}` : "";
    return request<ModelRegistryEntry[]>(`/v1/marketplace/models${qs}`, { token, tenantId });
  },
  getMarketplaceDetail(token: string, tenantId: string, entryId: string) {
    return request<MarketplaceModelDetail>(`/v1/marketplace/models/${entryId}`, {
      token,
      tenantId,
    });
  },
  runCompare(
    token: string,
    tenantId: string,
    payload: {
      title: string;
      models: string[];
      systemPrompt?: string;
      prompt: string;
      temperature?: number;
      maxTokens?: number;
      maxConcurrency: number;
      maxBudgetUsd?: number;
    }
  ) {
    return request<ComparisonSessionRecord>("/v1/compare", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  listComparisons(token: string, tenantId: string) {
    return request<ComparisonSessionRecord[]>("/v1/compare", { token, tenantId });
  },
  listBenchmarks(token: string, tenantId: string) {
    return request<BenchmarkRecord[]>("/v1/benchmarks", { token, tenantId });
  },
  createBenchmark(
    token: string,
    tenantId: string,
    payload: { name: string; description?: string; domain: string; cases: BenchmarkCase[] }
  ) {
    return request<BenchmarkRecord>("/v1/benchmarks", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  runEvaluation(
    token: string,
    tenantId: string,
    payload: { benchmarkId: string; models: string[]; baselineEvaluationId?: string }
  ) {
    return request<EvaluationRunRecord>("/v1/evaluations/run", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  listEvaluations(token: string, tenantId: string) {
    return request<EvaluationRunRecord[]>("/v1/evaluations", { token, tenantId });
  },
  submitHumanReview(
    token: string,
    tenantId: string,
    evaluationId: string,
    payload: { humanScore: number; notes: string; verdict: "approved" | "rejected" | "needs_review" }
  ) {
    return request<EvaluationRunRecord>(`/v1/evaluations/${evaluationId}/human-review`, {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  listPromotions(token: string, tenantId: string) {
    return request<ModelPromotionRecord[]>("/v1/promotions", { token, tenantId });
  },
  createPromotion(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      candidateModel: string;
      baselineModel: string;
      evaluationId: string;
      minEvalScore: number;
      stage: "shadow" | "canary";
      canaryPercentage: number;
    }
  ) {
    return request<ModelPromotionRecord>("/v1/promotions", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  approvePromotion(token: string, tenantId: string, promotionId: string) {
    return request<ModelPromotionRecord>(`/v1/promotions/${promotionId}/approve`, {
      method: "POST",
      token,
      tenantId,
    });
  },
  rollbackPromotion(token: string, tenantId: string, promotionId: string) {
    return request<ModelPromotionRecord>(`/v1/promotions/${promotionId}/rollback`, {
      method: "POST",
      token,
      tenantId,
    });
  },
  listConversations(token: string, tenantId: string) {
    return request<ConversationRecord[]>("/v1/conversations", { token, tenantId });
  },
  saveConversation(
    token: string,
    tenantId: string,
    payload: {
      title: string;
      mode: "direct" | "auto";
      modelOrAlias: string;
      systemPrompt?: string;
      messages: ConversationMessageItem[];
    }
  ) {
    return request<ConversationRecord>("/v1/conversations", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  deleteConversation(token: string, tenantId: string, conversationId: string) {
    return request<void>(`/v1/conversations/${conversationId}`, {
      method: "DELETE",
      token,
      tenantId,
    });
  },
  listBillingLedger(token: string, tenantId: string) {
    return request<BillingLedgerEntry[]>("/v1/billing/ledger", { token, tenantId });
  },
  appendBillingEntry(
    token: string,
    tenantId: string,
    payload: {
      entryType: BillingLedgerEntry["entryType"];
      amountUsd: number;
      costStatus: BillingLedgerEntry["costStatus"];
      notes?: string;
    }
  ) {
    return request<BillingLedgerEntry>("/v1/billing/ledger", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  getCostIntelligence(token: string, tenantId: string) {
    return request<CostIntelligenceSummary>("/v1/billing/cost-intelligence", { token, tenantId });
  },
  listBudgets(token: string, tenantId: string) {
    return request<BudgetRecord[]>("/v1/billing/budgets", { token, tenantId });
  },
  createBudget(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      scope: BudgetRecord["scope"];
      period: "daily" | "monthly";
      limitUsd: number;
      hardStop: boolean;
      webhookUrl?: string;
    }
  ) {
    return request<BudgetRecord>("/v1/billing/budgets", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  testBudgetWebhook(token: string, tenantId: string, budgetId: string) {
    return request<{ delivered: boolean; statusCode: number }>(
      `/v1/billing/budgets/${budgetId}/test-webhook`,
      {
        method: "POST",
        token,
        tenantId,
      }
    );
  },
  createCreditCheckout(
    token: string,
    tenantId: string,
    payload: { amountUsd: number; successUrl?: string; cancelUrl?: string }
  ) {
    return request<{
      configured: boolean;
      checkoutUrl?: string | null;
      sessionId?: string | null;
      amountUsd: number;
      message: string;
    }>("/v1/billing/credits/checkout", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  getCacheStats(token: string, tenantId: string) {
    return request<SemanticCacheStats>("/v1/cache/stats", { token, tenantId });
  },
  invalidateCache(token: string, tenantId: string) {
    return request<{ invalidatedCount: number }>("/v1/cache/invalidate", {
      method: "POST",
      token,
      tenantId,
    });
  },
  listKnowledgeCollections(token: string, tenantId: string) {
    return request<KnowledgeCollectionRecord[]>("/v1/knowledge/collections", { token, tenantId });
  },
  createKnowledgeCollection(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      description?: string;
      embeddingProvider: string;
      embeddingModel: string;
      embeddingDimensions: number;
    }
  ) {
    return request<KnowledgeCollectionRecord>("/v1/knowledge/collections", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  ingestDocument(
    token: string,
    tenantId: string,
    collectionId: string,
    payload: { title: string; fileName: string; contentType: string; contentText: string }
  ) {
    return request<{ chunksCreated: number; embeddingModel: string }>(
      `/v1/knowledge/collections/${collectionId}/ingest`,
      { method: "POST", token, tenantId, body: payload }
    );
  },
  vectorSearch(token: string, tenantId: string, collectionId: string, query: string, topK = 5) {
    return request<VectorSearchResponse>(`/v1/knowledge/collections/${collectionId}/search`, {
      method: "POST",
      token,
      tenantId,
      body: { query, topK, maxContextTokens: 2000 },
    });
  },
  listPrompts(token: string, tenantId: string) {
    return request<PromptRecord[]>("/v1/prompts", { token, tenantId });
  },
  createPrompt(
    token: string,
    tenantId: string,
    payload: { name: string; description?: string; template: string; systemPrompt?: string }
  ) {
    return request<{ prompt: PromptRecord; version: PromptVersionRecord }>("/v1/prompts", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  listPromptVersions(token: string, tenantId: string, promptId: string) {
    return request<PromptVersionRecord[]>(`/v1/prompts/${promptId}/versions`, {
      token,
      tenantId,
    });
  },
  addPromptVersion(
    token: string,
    tenantId: string,
    promptId: string,
    payload: { template: string; changeNote: string }
  ) {
    return request<{ prompt: PromptRecord; version: PromptVersionRecord }>(
      `/v1/prompts/${promptId}/versions`,
      { method: "POST", token, tenantId, body: payload }
    );
  },
  rollbackPrompt(token: string, tenantId: string, promptId: string, targetVersion: number) {
    return request<PromptRecord>(`/v1/prompts/${promptId}/rollback`, {
      method: "POST",
      token,
      tenantId,
      body: { targetVersion },
    });
  },
  getMultimodalCapabilities(token: string, tenantId: string) {
    return request<Record<string, Array<{ entryId: string; servingProvider: string; modelId: string; modelFamily: string }>>>(
      "/v1/multimodal/capabilities",
      { token, tenantId }
    );
  },
  analyzeMultimodal(
    token: string,
    tenantId: string,
    payload: { modality: "image" | "audio" | "video" | "document"; model: string; prompt: string; mediaUrl: string }
  ) {
    return request<GatewayChatResponse>("/v1/multimodal/analyze", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  // Phase 12: Agents & Multi-Agent Pipelines
  listAgents(token: string, tenantId: string) {
    return request<AgentRecord[]>("/v1/agents", { token, tenantId });
  },
  createAgent(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      roleDescription?: string;
      preferredModelOrAlias?: string;
      routingProfile?: RoutingProfile;
      systemPrompt?: string;
      allowedModels?: string[];
      allowedTools?: string[];
      monthlyBudgetUsd?: number | null;
    }
  ) {
    return request<AgentRecord>("/v1/agents", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  deleteAgent(token: string, tenantId: string, agentId: string) {
    return request<void>(`/v1/agents/${agentId}`, { method: "DELETE", token, tenantId });
  },
  listPipelines(token: string, tenantId: string) {
    return request<PipelineRecord[]>("/v1/pipelines", { token, tenantId });
  },
  createPipeline(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      description?: string;
      topology: PipelineRecord["topology"];
      steps: PipelineStepDefinition[];
      maxConcurrency?: number;
    }
  ) {
    return request<PipelineRecord>("/v1/pipelines", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  executePipeline(
    token: string,
    tenantId: string,
    pipelineId: string,
    payload: { inputText: string; maxTokensPerStep?: number }
  ) {
    return request<PipelineExecutionRecord>(`/v1/pipelines/${pipelineId}/execute`, {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  listPipelineExecutions(token: string, tenantId: string) {
    return request<PipelineExecutionRecord[]>("/v1/pipelines/executions", { token, tenantId });
  },
  approvePipelineExecution(token: string, tenantId: string, executionId: string) {
    return request<PipelineExecutionRecord>(`/v1/pipelines/executions/${executionId}/approve`, {
      method: "POST",
      token,
      tenantId,
    });
  },
  rejectPipelineExecution(token: string, tenantId: string, executionId: string) {
    return request<PipelineExecutionRecord>(`/v1/pipelines/executions/${executionId}/reject`, {
      method: "POST",
      token,
      tenantId,
    });
  },
  // Phase 13 & 16: Governance, PII & Adaptive Intelligence
  getGovernancePolicy(token: string, tenantId: string) {
    return request<GovernancePolicyRecord>("/v1/governance/policy", { token, tenantId });
  },
  updateGovernancePolicy(
    token: string,
    tenantId: string,
    payload: Omit<GovernancePolicyRecord, "tenantId" | "updatedBy" | "updatedAt">
  ) {
    return request<GovernancePolicyRecord>("/v1/governance/policy", {
      method: "PUT",
      token,
      tenantId,
      body: payload,
    });
  },
  inspectPii(token: string, tenantId: string, text: string, categories?: string[]) {
    return request<PiiInspectResponse>("/v1/governance/pii/inspect", {
      method: "POST",
      token,
      tenantId,
      body: { text, categories },
    });
  },
  exportTenantData(token: string, tenantId: string) {
    return request<Record<string, unknown>>("/v1/governance/export", {
      method: "POST",
      token,
      tenantId,
    });
  },
  listAdaptiveRecommendations(token: string, tenantId: string) {
    return request<AdaptiveRecommendation[]>("/v1/adaptive/recommendations", {
      token,
      tenantId,
    });
  },
  // Phase 15: WYRES & Multi-Destination OTLP Integrations
  getGlobalWyresStatus(token: string, tenantId: string) {
    return request<{
      tracingEnabled: boolean;
      wyresTracingFlag: boolean;
      project: string;
      environment: string;
      endpointUrl?: string | null;
      maskedKey?: string | null;
      directDeliveredTotal: number;
      directFailedTotal: number;
      lastDeliveryAt?: string | null;
      lastError?: string | null;
    }>("/v1/integrations/wyres/status", { token, tenantId });
  },
  testGlobalWyres(token: string, tenantId: string) {
    return request<{
      ok: boolean;
      error?: string | null;
      project: string;
      environment: string;
      endpointUrl?: string | null;
      directDeliveredTotal: number;
    }>("/v1/integrations/wyres/test", { method: "POST", token, tenantId });
  },
  listIntegrations(token: string, tenantId: string) {
    return request<ObservabilityIntegrationRecord[]>("/v1/integrations", { token, tenantId });
  },
  upsertIntegration(
    token: string,
    tenantId: string,
    payload: {
      integrationId?: string;
      destinationType: ObservabilityIntegrationRecord["destinationType"];
      name: string;
      endpointUrl: string;
      authHeaderName?: string;
      authSchemePrefix?: string;
      apiKey?: string;
      enabled?: boolean;
      exportTraces?: boolean;
      exportMetrics?: boolean;
      capturePrompts?: boolean;
      redactPii?: boolean;
    }
  ) {
    return request<ObservabilityIntegrationRecord>("/v1/integrations", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  updateIntegration(
    token: string,
    tenantId: string,
    integrationId: string,
    patch: Partial<{
      name: string;
      endpointUrl: string;
      enabled: boolean;
      exportTraces: boolean;
      exportMetrics: boolean;
      capturePrompts: boolean;
      redactPii: boolean;
    }>
  ) {
    return request<ObservabilityIntegrationRecord>(`/v1/integrations/${integrationId}`, {
      method: "PATCH",
      token,
      tenantId,
      body: patch,
    });
  },
  rotateIntegrationSecret(token: string, tenantId: string, integrationId: string, apiKey: string) {
    return request<ObservabilityIntegrationRecord>(
      `/v1/integrations/${integrationId}/rotate-secret`,
      { method: "POST", token, tenantId, body: { apiKey } }
    );
  },
  testIntegration(token: string, tenantId: string, integrationId: string) {
    return request<{ ok: boolean; error?: string | null; integration?: ObservabilityIntegrationRecord }>(
      `/v1/integrations/${integrationId}/test`,
      { method: "POST", token, tenantId }
    );
  },
  flushIntegration(token: string, tenantId: string, integrationId: string) {
    return request<{ pendingQueueCount: number; deadLetterCount: number }>(
      `/v1/integrations/${integrationId}/flush`,
      { method: "POST", token, tenantId }
    );
  },
  retryFailedIntegration(token: string, tenantId: string, integrationId: string) {
    return request<{ requeued: number; delivered: number; failed: number; lastError?: string | null }>(
      `/v1/integrations/${integrationId}/retry-failed`,
      { method: "POST", token, tenantId }
    );
  },
  deleteIntegration(token: string, tenantId: string, integrationId: string) {
    return request<void>(`/v1/integrations/${integrationId}`, {
      method: "DELETE",
      token,
      tenantId,
    });
  },
  // Central MCP Tool Gateway
  listMcpServers(token: string, tenantId: string) {
    return request<McpServerRecord[]>("/v1/mcp/servers", { token, tenantId });
  },
  registerMcpServer(
    token: string,
    tenantId: string,
    payload: {
      name: string;
      description?: string;
      endpointUrl: string;
      transport?: "http_jsonrpc" | "sse";
      apiKey?: string;
      allowedTools?: string[];
      allowedAgentIds?: string[];
      rateLimitRpm?: number;
    }
  ) {
    return request<McpServerRecord>("/v1/mcp/servers", {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  discoverMcpTools(token: string, tenantId: string, serverId: string) {
    return request<McpServerRecord>(`/v1/mcp/servers/${serverId}/discover`, {
      method: "POST",
      token,
      tenantId,
    });
  },
  invokeMcpTool(
    token: string,
    tenantId: string,
    serverId: string,
    payload: { toolName: string; arguments?: Record<string, unknown>; agentId?: string }
  ) {
    return request<McpToolInvokeResponse>(`/v1/mcp/servers/${serverId}/invoke`, {
      method: "POST",
      token,
      tenantId,
      body: payload,
    });
  },
  deleteMcpServer(token: string, tenantId: string, serverId: string) {
    return request<void>(`/v1/mcp/servers/${serverId}`, {
      method: "DELETE",
      token,
      tenantId,
    });
  },
};

