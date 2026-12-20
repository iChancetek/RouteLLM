export type TenantType = "personal" | "organization";

export type TenantRole =
  | "owner"
  | "admin"
  | "developer"
  | "analyst"
  | "billing_manager"
  | "viewer";

export type Permission =
  | "tenant:read"
  | "tenant:manage"
  | "members:read"
  | "members:manage"
  | "projects:read"
  | "projects:write"
  | "projects:delete"
  | "applications:read"
  | "applications:write"
  | "applications:delete"
  | "api_keys:read"
  | "api_keys:write"
  | "providers:read"
  | "providers:write"
  | "policies:read"
  | "policies:write"
  | "usage:read"
  | "billing:read"
  | "billing:write"
  | "evaluations:read"
  | "evaluations:write"
  | "files:read"
  | "files:write"
  | "files:delete"
  | "integrations:read"
  | "integrations:write"
  | "audit:read"
  | "gateway:invoke";

export interface TenantRecord {
  tenantId: string;
  type: TenantType;
  name: string;
  slug: string;
  ownerUid: string;
  plan: string;
  status: "active" | "suspended";
  createdAt: string;
  updatedAt: string;
}

export interface UserMembershipSummary {
  tenantId: string;
  tenantName: string;
  tenantType: TenantType;
  role: TenantRole;
  status: "active" | "invited" | "suspended";
}

export interface BootstrapResponse {
  uid: string;
  personalTenant: TenantRecord;
  memberships: UserMembershipSummary[];
  createdPersonalTenant: boolean;
}

export interface TenantContextResponse {
  tenant_id: string;
  tenant_type: TenantType;
  role: TenantRole;
  permissions: Permission[];
  user?: {
    uid: string;
    email?: string | null;
    display_name?: string | null;
    is_platform_admin?: boolean;
  };
}

export interface TenantMemberRecord {
  uid: string;
  tenantId: string;
  email?: string | null;
  displayName?: string | null;
  role: TenantRole;
  status: "active" | "invited" | "suspended";
  joinedAt: string;
}

export interface ProjectRecord {
  projectId: string;
  tenantId: string;
  name: string;
  description: string;
  environment: "development" | "staging" | "production";
  createdBy: string;
  createdAt: string;
}

export interface ApplicationRecord {
  applicationId: string;
  tenantId: string;
  projectId?: string | null;
  name: string;
  slug: string;
  description: string;
  defaultRoutingProfile: string;
  allowedModels: string[];
  monthlyBudgetUsd?: number | null;
  status: "active" | "paused";
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApiKeyRotationEvent {
  rotatedAt: string;
  actorUid: string;
  previousKeyId: string;
  newKeyId: string;
  policy: string;
}

export interface ApiKeyRecord {
  keyId: string;
  tenantId: string;
  label: string;
  keyPrefix: string;
  scopes: string[];
  projectIds?: string[];
  applicationIds?: string[];
  allowedModels: string[];
  allowedProviders: string[];
  rateLimitRpm?: number | null;
  budgetLimitUsd?: number | null;
  status: "active" | "revoked" | "expired";
  createdBy: string;
  createdAt: string;
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  requestCount?: number;
  rotatedFromKeyId?: string | null;
  rotatedToKeyId?: string | null;
  rotationHistory?: ApiKeyRotationEvent[];
}

export interface ApiKeyIntrospectResponse {
  keyId: string;
  tenantId: string;
  scopes: string[];
  projectIds: string[];
  applicationIds: string[];
  allowedModels: string[];
  allowedProviders: string[];
  rateLimitRpm?: number | null;
  budgetLimitUsd?: number | null;
}

export interface ApiKeyCreateResponse {
  metadata: ApiKeyRecord;
  secretKey: string;
}

export interface AuditLogRecord {
  eventId: string;
  tenantId: string;
  actorUid: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface OverviewMetricsResponse {
  tenantId: string;
  tenantName: string;
  tenantType: TenantType;
  role: TenantRole;
  totalRequests: number;
  activeProviders: number;
  availableModels: number;
  totalTokens: number;
  estimatedCostUsd: number;
  actualCostUsd: number | null;
  averageLatencyMs: number | null;
  successRate: number | null;
  cacheHitRate: number | null;
  projectsCount: number;
  applicationsCount: number;
  activeApiKeysCount: number;
  membersCount: number;
  filesCount: number;
  dataSource: "firestore";
}

export type ModelFamily =
  | "openai"
  | "claude"
  | "gemini"
  | "deepseek"
  | "kimi"
  | "glm"
  | "grok"
  | "llama"
  | "other";

export type ServingProvider =
  | "openai"
  | "anthropic"
  | "gemini"
  | "deepseek"
  | "xai"
  | "moonshot"
  | "zhipu"
  | "groq"
  | "together"
  | "fireworks"
  | "deepinfra"
  | "meta_llama"
  | "self_hosted_vllm"
  | "self_hosted_sglang"
  | "self_hosted_tensorrt_llm"
  | "openai_compatible";

export type ProviderHealthStatus = "healthy" | "degraded" | "unhealthy" | "unverified";

export type MetadataProvenance =
  | "provider_documented"
  | "discovered_live"
  | "admin_verified"
  | "publicly_reported"
  | "unknown";

export interface ProviderPresetDescriptor {
  servingProvider: ServingProvider;
  displayName: string;
  protocol: "openai_compatible" | "anthropic_messages" | "gemini_native";
  defaultBaseUrl?: string | null;
  regionalEndpoints: Record<string, string>;
  typicalModelFamilies: ModelFamily[];
  discoveryPath: string;
  requiresApiKey: boolean;
  isSelfHosted: boolean;
  docsUrl?: string | null;
}

export interface ProviderConnectionRecord {
  connectionId: string;
  tenantId: string;
  applicationId?: string | null;
  applicationName?: string | null;
  name: string;
  servingProvider: ServingProvider;
  protocol: string;
  baseUrl: string;
  region?: string | null;
  authType: string;
  secretRef?: string | null;
  maskedKey: string;
  enabled: boolean;
  priority: number;
  notes: string;
  healthStatus: ProviderHealthStatus;
  lastHealthCheckAt?: string | null;
  lastDiscoveryAt?: string | null;
  lastLatencyMs?: number | null;
  lastError?: string | null;
  discoveredModelsCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderHealthCheckResult {
  connectionId: string;
  servingProvider: ServingProvider;
  status: ProviderHealthStatus;
  latencyMs: number;
  modelsAccessible?: number | null;
  errorMessage?: string | null;
  checkedAt: string;
}

export interface ModelRegistryEntry {
  entryId: string;
  tenantId: string;
  applicationId?: string | null;
  connectionId: string;
  connectionName: string;
  servingProvider: ServingProvider;
  endpointUrl: string;
  modelId: string;
  displayName: string;
  modelFamily: ModelFamily;
  enabled: boolean;
  modalities: string[];
  contextWindow?: number | null;
  maxOutputTokens?: number | null;
  supportsStreaming?: boolean | null;
  supportsTools?: boolean | null;
  supportsStructuredOutputs?: boolean | null;
  supportsVision?: boolean | null;
  supportsAudio?: boolean | null;
  supportsVideo?: boolean | null;
  supportsReasoning?: boolean | null;
  supportsEmbeddings?: boolean | null;
  inputPricePerMillionUsd?: number | null;
  outputPricePerMillionUsd?: number | null;
  pricingProvenance: MetadataProvenance;
  capabilityProvenance: MetadataProvenance;
  region?: string | null;
  deprecationStatus: "active" | "deprecated" | "sunset";
  discoveredAt: string;
  updatedAt: string;
}

export interface DiscoverySyncResponse {
  connectionId: string;
  servingProvider: ServingProvider;
  discoveredCount: number;
  models: ModelRegistryEntry[];
}

export interface GatewayChatResponse {
  id: string;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string | null;
      reasoning_content?: string | null;
    };
    finish_reason?: string | null;
  }>;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  routellm: {
    request_id: string;
    tenant_id: string;
    connection_id: string;
    serving_provider: ServingProvider;
    model_family: ModelFamily;
    endpoint_url: string;
    latency_ms: number;
    estimated_cost_usd: number | null;
    pricing_provenance: MetadataProvenance;
    reasoning_content?: string | null;
    routing_decision?: RoutingDecisionRecord | null;
  };
}

export interface RequestTraceRecord {
  requestId: string;
  tenantId: string;
  endpoint: string;
  authMode: string;
  actorUid?: string | null;
  apiKeyId?: string | null;
  applicationId?: string | null;
  projectId?: string | null;
  agentId?: string | null;
  requestedModel: string;
  resolvedModelId: string;
  connectionId: string;
  servingProvider: ServingProvider;
  modelFamily: ModelFamily;
  stream: boolean;
  status: "succeeded" | "failed";
  errorKind?: string | null;
  errorMessage?: string | null;
  latencyMs: number;
  ttftMs?: number | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd?: number | null;
  routingDecision?: RoutingDecisionRecord | null;
  createdAt: string;
}

export interface UsageMeteringRecord {
  usageId: string;
  requestId: string;
  tenantId: string;
  actorUid?: string | null;
  apiKeyId?: string | null;
  authMode?: string | null;
  applicationId?: string | null;
  projectId?: string | null;
  agentId?: string | null;
  connectionId?: string;
  servingProvider: ServingProvider;
  modelId: string;
  modelFamily: ModelFamily;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  pricingProvenance?: MetadataProvenance;
  latencyMs: number;
  status: "succeeded" | "failed" | "cancelled";
  createdAt: string;
}

export type RoutingStrategy =
  | "rule_based"
  | "predictive"
  | "cascading"
  | "reliability_policy";

export type RoutingProfile =
  | "lowest_cost"
  | "highest_quality"
  | "lowest_latency"
  | "balanced"
  | "reasoning"
  | "coding"
  | "research"
  | "long_context"
  | "multimodal"
  | "vision"
  | "audio"
  | "custom";

export interface PromptAnalysis {
  intent: string;
  complexityTier: "simple" | "moderate" | "complex";
  complexityScore: number;
  promptLengthChars: number;
  estimatedInputTokens: number;
  domain:
    | "software_engineering"
    | "mathematics_science"
    | "finance_legal"
    | "data_analytics"
    | "creative_content"
    | "general";
  latencyNeed: "ultra_low" | "standard" | "relaxed";
  dataSensitivity: "public" | "internal" | "sensitive_pii";
  detectedPiiCategories: string[];
}

export interface RoutingRule {
  name: string;
  matchTasks: string[];
  matchComplexity?: "simple" | "moderate" | "complex" | null;
  matchDataSensitivity?: "public" | "internal" | "sensitive_pii" | null;
  targetModels: string[];
  requirePrivateEndpoint: boolean;
}

export interface CascadeEvent {
  initialConnectionId: string;
  initialProvider: ServingProvider;
  initialModelId: string;
  escalated: boolean;
  escalatedToConnectionId?: string | null;
  escalatedToProvider?: ServingProvider | null;
  escalatedToModelId?: string | null;
  qualityScore: number;
  qualityPassed: boolean;
  validationReasons: string[];
}

export interface FallbackEvent {
  fromConnectionId: string;
  fromProvider: ServingProvider;
  fromModelId: string;
  toConnectionId: string;
  toProvider: ServingProvider;
  toModelId: string;
  fallbackScope: "same_provider" | "cross_provider";
  errorKind: string;
  reason: string;
}

export interface PipelineStageTrace {
  stage: number;
  name: string;
  status: "completed" | "ready" | "failed" | string;
  summary: string;
}

export interface RoutingPolicyRecord {
  policyId: string;
  tenantId: string;
  version: number;
  name: string;
  description: string;
  enabled: boolean;
  isDefault: boolean;
  defaultProfile: RoutingProfile;
  defaultStrategy?: RoutingStrategy;
  routingRules?: RoutingRule[];
  blockExternalOnSensitiveData?: boolean;
  cascadeMinQualityScore?: number;
  enableLoadBalancing?: boolean;
  allowedProviders: ServingProvider[];
  blockedProviders: ServingProvider[];
  allowedModels: string[];
  blockedModels: string[];
  allowedRegions: string[];
  allowSameProviderFallback: boolean;
  allowCrossProviderFallback: boolean;
  maxFallbackAttempts: number;
  maxCostPerMillionInputUsd?: number | null;
  monthlyBudgetUsd?: number | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CandidateEvaluation {
  entryId: string;
  connectionId: string;
  servingProvider: ServingProvider;
  modelId: string;
  modelFamily: ModelFamily;
  eligible: boolean;
  exclusionReasons: string[];
  totalScore?: number | null;
  scoreBreakdown: Record<string, number>;
  circuitState: "healthy" | "degraded" | "open" | "half_open";
}

export interface RoutingDecisionRecord {
  mode: "direct" | "auto";
  strategy?: RoutingStrategy;
  matchedRuleName?: string | null;
  requestedModelOrAlias: string;
  resolvedProfile: RoutingProfile;
  detectedTaskCategory: string;
  promptAnalysis?: PromptAnalysis | null;
  estimatedInputTokens: number;
  requiredModalities: string[];
  requiresTools: boolean;
  requiresStructuredOutputs: boolean;
  policyId?: string | null;
  policyVersion?: number | null;
  routingScope: "single_provider" | "same_provider" | "cross_provider";
  selectedConnectionId: string;
  selectedServingProvider: ServingProvider;
  selectedModelId: string;
  selectedModelFamily: ModelFamily;
  candidatesEvaluated: CandidateEvaluation[];
  fallbackEvents?: FallbackEvent[];
  cascadeEvents?: CascadeEvent[];
  pipelineStages?: PipelineStageTrace[];
}

export interface CircuitBreakerSnapshot {
  tenantId: string;
  connectionId: string;
  servingProvider: ServingProvider;
  modelId: string;
  state: "healthy" | "degraded" | "open" | "half_open";
  consecutiveFailures: number;
  totalRequests: number;
  errorRate: number;
  avgLatencyMs?: number | null;
  lastErrorKind?: string | null;
}

export interface ProviderModelTelemetrySummary {
  connectionId: string;
  servingProvider: ServingProvider;
  modelId: string;
  modelFamily: ModelFamily;
  sampleCount: number;
  successRate: number;
  avgLatencyMs: number;
  avgTtftMs?: number | null;
  avgTps?: number | null;
  rateLimit429Count: number;
  server5xxCount: number;
  failoverCount: number;
}

export interface MarketplaceModelDetail {
  model: ModelRegistryEntry;
  telemetry?: ProviderModelTelemetrySummary | null;
  evalRunsCount: number;
  avgEvalScore?: number | null;
}

export interface CompareModelOutput {
  requestedModel: string;
  resolvedModelId?: string | null;
  servingProvider?: ServingProvider | null;
  modelFamily?: ModelFamily | null;
  status: "succeeded" | "failed" | "skipped_budget";
  content: string;
  reasoningContent?: string | null;
  errorMessage?: string | null;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd?: number | null;
  pricingProvenance: MetadataProvenance;
  requestId?: string | null;
}

export interface ComparisonSessionRecord {
  comparisonId: string;
  tenantId: string;
  ownerUid: string;
  title: string;
  systemPrompt?: string | null;
  prompt: string;
  maxConcurrency: number;
  maxBudgetUsd?: number | null;
  totalEstimatedCostUsd: number;
  results: CompareModelOutput[];
  createdAt: string;
}

export interface BenchmarkCase {
  caseId: string;
  prompt: string;
  systemPrompt?: string | null;
  expectedContains: string[];
  expectedExact?: string | null;
  requireValidJson: boolean;
  requiredJsonKeys: string[];
  maxLatencyMs?: number | null;
}

export interface BenchmarkRecord {
  benchmarkId: string;
  tenantId: string;
  name: string;
  description: string;
  domain: string;
  cases: BenchmarkCase[];
  createdBy: string;
  createdAt: string;
}

export interface ModelEvaluationScorecard {
  requestedModel: string;
  servingProvider?: ServingProvider | null;
  modelId?: string | null;
  passRate: number;
  avgScore: number;
  avgLatencyMs: number;
  totalTokens: number;
  totalEstimatedCostUsd: number;
  regressionDelta?: number | null;
}

export interface EvaluationRunRecord {
  evaluationId: string;
  tenantId: string;
  benchmarkId: string;
  benchmarkName: string;
  evaluationMethod: "deterministic_rules" | "human_reviewed";
  scorecards: ModelEvaluationScorecard[];
  humanScore?: number | null;
  humanNotes?: string | null;
  humanVerdict?: "approved" | "rejected" | "needs_review" | null;
  reviewedBy?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ModelPromotionRecord {
  promotionId: string;
  tenantId: string;
  name: string;
  candidateModel: string;
  baselineModel: string;
  evaluationId: string;
  observedEvalScore: number;
  minEvalScore: number;
  stage: "shadow" | "canary" | "promoted" | "rolled_back";
  canaryPercentage: number;
  approvedBy?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationMessageItem {
  role: "system" | "user" | "assistant";
  content: string;
  model?: string | null;
  servingProvider?: string | null;
  latencyMs?: number | null;
  totalTokens?: number | null;
  createdAt?: string;
}

export interface ConversationRecord {
  conversationId: string;
  tenantId: string;
  ownerUid: string;
  title: string;
  mode: "direct" | "auto";
  modelOrAlias: string;
  systemPrompt?: string | null;
  messages: ConversationMessageItem[];
  createdAt: string;
  updatedAt: string;
}


export interface BillingLedgerEntry {
  entryId: string;
  tenantId: string;
  entryType: "provider_cost" | "customer_charge" | "credit" | "adjustment" | "refund" | "subscription";
  amountUsd: number;
  currency: "USD";
  costStatus: "estimated" | "verified_provider" | "reconciled";
  servingProvider?: ServingProvider | null;
  modelId?: string | null;
  isByok: boolean;
  notes: string;
  createdAt: string;
}

export interface BudgetRecord {
  budgetId: string;
  tenantId: string;
  name: string;
  scope: "tenant" | "project" | "application" | "agent";
  period: "daily" | "monthly";
  limitUsd: number;
  spentUsd: number;
  reservedUsd: number;
  softAlertThresholdPct: number;
  hardStop: boolean;
  softAlertTriggered: boolean;
  webhookUrl?: string | null;
  resetAt?: string | null;
}

export interface CostIntelligenceSummary {
  tenantId: string;
  totalProviderCostUsd: number;
  totalCustomerChargeUsd: number;
  grossMarginUsd: number;
  creditBalanceUsd: number;
  usageEstimatedCostUsd: number;
  byProvider: Record<string, number>;
  byModel: Record<string, number>;
  byApplication: Record<string, number>;
  ledgerEntriesCount: number;
  activeBudgetsCount: number;
}

export interface SemanticCacheStats {
  tenantId: string;
  entriesCount: number;
  cacheHits: number;
  cacheMisses: number;
  hitRate?: number | null;
}

export interface KnowledgeCollectionRecord {
  collectionId: string;
  tenantId: string;
  name: string;
  description: string;
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDimensions: number;
  documentsCount: number;
  chunksCount: number;
  createdAt: string;
}

export interface VectorSearchHit {
  citationIndex: number;
  chunkId: string;
  documentTitle: string;
  fileName: string;
  chunkIndex: number;
  similarityScore: number;
  tokenEstimate: number;
  text: string;
}

export interface VectorSearchResponse {
  collectionId: string;
  query: string;
  hits: VectorSearchHit[];
  assembledContext: string;
  totalContextTokens: number;
}

export interface PromptRecord {
  promptId: string;
  tenantId: string;
  name: string;
  description: string;
  activeVersion: number;
  latestVersion: number;
  updatedAt: string;
}

export interface PromptVersionRecord {
  promptId: string;
  version: number;
  template: string;
  systemPrompt?: string | null;
  variables: string[];
  changeNote: string;
  createdAt: string;
}


// =============================================================================
// Phases 12-16: Agents, Pipelines, Governance, WYRES/OTLP & Adaptive Intelligence
// =============================================================================

export interface AgentRecord {
  agentId: string;
  tenantId: string;
  name: string;
  roleDescription: string;
  preferredModelOrAlias: string;
  routingProfile: RoutingProfile;
  systemPrompt: string;
  allowedTools: string[];
  allowedModels: string[];
  monthlyBudgetUsd?: number | null;
  rateLimitRpm?: number | null;
  status: "active" | "paused";
  createdBy: string;
  createdAt: string;
}

export interface PipelineStepDefinition {
  stepId: string;
  name: string;
  agentId?: string | null;
  modelOrAlias: string;
  promptTemplate: string;
  conditionContains?: string | null;
  requiresHumanApproval: boolean;
}

export interface PipelineRecord {
  pipelineId: string;
  tenantId: string;
  name: string;
  description: string;
  topology: "sequential" | "parallel" | "conditional" | "consensus";
  steps: PipelineStepDefinition[];
  maxConcurrency: number;
  createdBy: string;
  createdAt: string;
}

export interface PipelineStepResult {
  stepId: string;
  name: string;
  status: "succeeded" | "skipped_condition" | "awaiting_approval" | "failed";
  resolvedModel?: string | null;
  servingProvider?: string | null;
  output: string;
  latencyMs: number;
  totalTokens: number;
  errorMessage?: string | null;
}

export interface PipelineExecutionRecord {
  executionId: string;
  pipelineId: string;
  pipelineName: string;
  tenantId: string;
  topology: string;
  inputText: string;
  status: "running" | "awaiting_approval" | "completed" | "failed" | "rejected";
  pausedAtStepIndex?: number | null;
  stepResults: PipelineStepResult[];
  finalOutput: string;
  totalTokens: number;
  approvedBy?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface GovernancePolicyRecord {
  tenantId: string;
  piiRedactionEnabled: boolean;
  redactBeforeProvider: boolean;
  redactInTelemetry: boolean;
  capturePromptsInTelemetry: boolean;
  redactCategories: string[];
  allowedRegions: string[];
  dataRetentionDays: number;
  updatedBy?: string | null;
  updatedAt: string;
}

export interface PiiInspectResponse {
  redactedText: string;
  findings: Record<string, number>;
  totalFindings: number;
  categoriesEvaluated: string[];
}

export interface ObservabilityIntegrationRecord {
  integrationId: string;
  tenantId: string;
  destinationType: "wyres" | "datadog" | "grafana" | "otlp_custom";
  name: string;
  endpointUrl: string;
  authHeaderName: string;
  authSchemePrefix: string;
  secretRef?: string | null;
  maskedKey: string;
  enabled: boolean;
  exportTraces: boolean;
  exportMetrics: boolean;
  capturePrompts: boolean;
  redactPii: boolean;
  status: "connected" | "degraded" | "error" | "disabled" | "unverified";
  deliveredSpansCount: number;
  failedExportsCount: number;
  droppedOverflowCount: number;
  lastDeliveryAt?: string | null;
  lastError?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdaptiveRecommendation {
  recommendationId: string;
  category: "cost_optimization" | "quality_regression" | "provider_reliability" | "routing_policy";
  severity: "info" | "warning" | "critical";
  title: string;
  summary: string;
  evidence: Record<string, unknown>;
  requiresHumanApproval: boolean;
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerRecord {
  serverId: string;
  tenantId: string;
  name: string;
  description: string;
  endpointUrl: string;
  transport: "http_jsonrpc" | "sse";
  authHeaderName: string;
  authSchemePrefix: string;
  secretRef?: string | null;
  maskedKey: string;
  allowedTools: string[];
  allowedAgentIds: string[];
  discoveredTools: McpToolDescriptor[];
  rateLimitRpm?: number | null;
  enabled: boolean;
  invocationsCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpToolInvokeResponse {
  serverId: string;
  serverName: string;
  toolName: string;
  status: "succeeded" | "failed";
  latencyMs: number;
  result?: unknown;
  error?: string | null;
}
