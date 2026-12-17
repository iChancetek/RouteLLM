import { getFirestoreAdmin } from "./firestore-admin";
import { getCopilotModels } from "./model-router";
import { getCopilotGatewayClient, hasLiveInferenceKey } from "./openai-client";

export type KnowledgeDomain =
  | "overview"
  | "routing"
  | "gateway_sdk"
  | "providers"
  | "security_firebase"
  | "intelligence_rag"
  | "billing_observability"
  | "console_modules"
  | "onboarding_troubleshooting";

export interface CopilotSourceCitation {
  id: string;
  title: string;
  url: string;
  domain: string;
  sourceType: "catalog" | "firestore_vector" | "live_web" | "live_telemetry";
  snippet?: string;
}

export interface KnowledgeCatalogItem {
  id: string;
  domain: KnowledgeDomain;
  title: string;
  url: string;
  tags: string[];
  content: string;
}

export const COPILOT_FIRESTORE_COLLECTION = "platform_copilot_knowledge";
export const COPILOT_FIRESTORE_NAMESPACE = "platform_routellm";

/**
 * Exhaustive, authoritative RouteLLM knowledge catalog covering every architectural layer,
 * operating mode, 4-stage routing flow, 4 routing strategies, 15+ providers, 30 console modules,
 * Firebase-first persistence, SDKs, observability, security, PWA, and troubleshooting.
 */
export const ROUTELLM_KNOWLEDGE_CATALOG: KnowledgeCatalogItem[] = [
  {
    id: "routellm-overview",
    domain: "overview",
    title: "RouteLLM Platform Vision & Identity",
    url: "https://routellm.us",
    tags: ["routellm", "chancetek", "chancellor", "overview", "slogan", "pwa", "light mode", "dark mode"],
    content:
      "RouteLLM ('One Gateway. Every Model.') is ChanceTEK LLC's enterprise multi-provider AI Model Routing, Global AI Gateway, Model Marketplace, and Orchestration Platform, led by Founder & CEO Chancellor Minus. Official production console: https://routellm.us. Live unified API gateway: https://routellm-gateway-508291341550.us-central1.run.app. RouteLLM ships as a modern installable Progressive Web App (PWA) with both Porcelain Daylight (Light Mode, default) and Obsidian Dark Mode with a 1-click theme switcher.",
  },
  {
    id: "routellm-modes",
    domain: "routing",
    title: "Three Core Operating Modes: Direct, Auto & Compare",
    url: "https://routellm.us/#fabric",
    tags: ["direct mode", "auto mode", "compare mode", "operating modes", "playground"],
    content:
      "RouteLLM supports three primary operating modes: (A) Direct Mode — select an exact serving provider and model (e.g., openai/gpt-4o-mini or anthropic/claude-3-7-sonnet) with full temperature, token limits, streaming, tool calling, and structured outputs. (B) Auto Mode — pass model='auto' (or aliases like 'fast', 'balanced', 'lowest-cost', 'quality', 'reasoning', 'coding', 'research', 'long-context', 'vision') and let the Intelligent Routing Engine choose the optimal policy-eligible model across one or many connected providers. (C) Compare Mode — submit the same prompt side-by-side to multiple models with latency, token usage, cost comparisons, configurable concurrency, budget caps, and private tenant-isolated saved comparison sessions.",
  },
  {
    id: "routellm-4stage-flow",
    domain: "routing",
    title: "Exact 4-Stage LLM Routing Pipeline",
    url: "https://routellm.us/#architecture",
    tags: ["4-stage", "routing flow", "intercept", "analyze prompt", "score", "fallback", "cascade", "pipeline"],
    content:
      "Every RouteLLM request executes a transparent, auditable 4-Stage Routing Flow: Stage 1 (Intercept Request) — incoming prompt or API call hits the AI Gateway for Firebase Auth or HMAC-SHA256 API key validation, tenant isolation, rate limits, budgets, and Layer-1 deterministic policy filtering. Stage 2 (Analyze Prompt) — sub-millisecond deterministic inspection (zero extra LLM hop) measuring intent (16 task categories), complexity tier & score (simple/moderate/complex), prompt length & estimated input tokens, domain, latency need (ultra_low/standard/relaxed), and data sensitivity/PII detection (public/internal/sensitive_pii with SSN/email/phone/secret categories). Stage 3 (Score & Select Model) — ranks policy-eligible models by active strategy and multi-factor scoring (cost, latency, verified capability quality_fit, circuit-breaker reliability). Stage 4 (Execute, Validate & Handle Fallbacks) — dispatches to the selected model, runs <1ms deterministic quality validation for Cascading mode (escalating to a frontier model if empty, truncated, uncertain, invalid JSON, or missing code), and performs policy-safe same-provider or cross-provider failover on timeouts, 429s, or 5xx errors.",
  },
  {
    id: "routellm-4-strategies",
    domain: "routing",
    title: "Four Common Routing Strategies (Rule-Based, Predictive, Cascading, Reliability & Policy)",
    url: "https://routellm.us/#architecture",
    tags: ["rule_based", "predictive", "cascading", "reliability_policy", "strategies", "privacy lock", "load balancing", "circuit breaker"],
    content:
      "RouteLLM natively implements all four enterprise routing strategies selectable per request (`routing_strategy`) or as tenant policy defaults: (1) Rule-Based Routing (`rule_based`) — fixed deterministic rules sending simple classification/summarization/translation to fast small models, complex coding/reasoning/math to frontier models, plus custom tenant `routingRules` targeting exact models or private endpoints. (2) Predictive / Learned Routing (`predictive`) — continuously interpolates cost, latency, quality, and reliability weights on the fly from Stage 2 complexity signals. (3) Cascading Routing (`cascading`) — tries a cheap, fast model first, runs deterministic output quality validation (`cascadeMinQualityScore`, default 0.70), and escalates to a larger frontier model ONLY if the initial answer is weak, uncertain, truncated (`finish_reason='length'`), or fails JSON/code validation, recording an auditable `CascadeEvent`. (4) Reliability & Policy Routing (`reliability_policy`) — routes around provider outages via 4-state circuit breakers (`healthy`, `degraded`, `open`, `half_open`), round-robin load balances across tied healthy endpoints (`enableLoadBalancing`), and enforces Privacy Lock (`blockExternalOnSensitiveData`) to block external cloud providers when sensitive PII is detected and route exclusively to private self-hosted endpoints.",
  },
  {
    id: "routellm-router-vs-gateway",
    domain: "routing",
    title: "LLM Router vs. AI Gateway Architecture",
    url: "https://routellm.us/#architecture",
    tags: ["llm router", "ai gateway", "difference", "control plane"],
    content:
      "RouteLLM unifies both layers cleanly: The LLM Router focuses on WHICH model should answer each prompt (prompt signal analysis, Rule-Based / Predictive / Cascading / Reliability scoring, quality escalation, and explainable candidate decisions). The AI Gateway wraps the router with broader cross-team traffic controls: Firebase Auth + scoped HMAC API keys, multi-tenant isolation, per-key rate limiting, monthly budgets, immutable Firestore usage & billing ledgers, Secret Manager BYOK credential vaults, PII governance, and OpenTelemetry / WYRES observability.",
  },
  {
    id: "routellm-providers",
    domain: "providers",
    title: "15+ Supported AI Providers, Third-Party Hosts & Self-Hosted Inference",
    url: "https://routellm.us",
    tags: ["providers", "openai", "anthropic", "claude", "gemini", "deepseek", "kimi", "moonshot", "glm", "zhipu", "groq", "together", "fireworks", "deepinfra", "llama", "vllm", "sglang", "tensorrt"],
    content:
      "RouteLLM decouples model families (OpenAI, Claude, Gemini, DeepSeek, Kimi, GLM, Llama) from serving endpoints. Supported ServingProviders: OpenAI (`openai`), Anthropic Claude (`anthropic`, native Messages protocol), Google Gemini (`gemini`, native Gemini protocol), DeepSeek (`deepseek`), Moonshot AI Kimi (`moonshot`, Global & China endpoints), Zhipu / Z.ai GLM (`zhipu`, International & China endpoints), Groq (`groq`), Together AI (`together`), Fireworks AI (`fireworks`), DeepInfra (`deepinfra`), Meta Llama (`meta_llama`), plus private self-hosted endpoints: vLLM (`self_hosted_vllm`), SGLang (`self_hosted_sglang`), TensorRT-LLM (`self_hosted_tensorrt_llm`), and custom OpenAI-compatible servers (`openai_compatible`). Works seamlessly with a single connected provider (same-provider routing) or multiple providers (cross-provider routing & failover). Supports live model discovery (`/v1/providers/{id}/discover`), health probes, key rotation, and manual model registration.",
  },
  {
    id: "routellm-gateway-apis-sdks",
    domain: "gateway_sdk",
    title: "Unified Developer APIs, OpenAI Compatibility & Official SDKs",
    url: "https://routellm-gateway-508291341550.us-central1.run.app/v1/health",
    tags: ["api", "sdk", "python", "typescript", "curl", "openai compatible", "chat completions", "responses", "embeddings", "streaming", "sse"],
    content:
      "Base Gateway URL: https://routellm-gateway-508291341550.us-central1.run.app. Core unified endpoints: `POST /v1/chat/completions` (OpenAI-compatible + SSE streaming, tool calling, structured outputs, `routing_profile`, `routing_strategy`, `policy_id`), `POST /v1/responses` (Responses API style), `POST /v1/embeddings` (OpenAI-default provider-neutral embeddings), `POST /v1/routing/evaluate` and `POST /v1/models/route` (explainable $0 dry-run route simulator). Compatible with standard OpenAI Python/Node SDKs (just point `base_url` to `<GATEWAY>/v1` and pass `api_key='rllm_live_...'`) as well as official first-party `routellm_sdk` (Python sync/async) and `@routellm/sdk` (TypeScript).",
  },
  {
    id: "routellm-firebase-architecture",
    domain: "security_firebase",
    title: "Mandatory Firebase-First Architecture & Firestore Vector Search",
    url: "https://routellm.us",
    tags: ["firebase", "firestore", "vector search", "cloud storage", "app hosting", "cloud run", "secret manager", "no sql", "no pinecone"],
    content:
      "RouteLLM is built strictly on an exclusive Firebase-First Google Cloud architecture (GCP Project `routellm221`): Frontend is Next.js 15 + React 19 + TypeScript hosted on Firebase App Hosting (`us-east4`, custom domain `https://routellm.us`). Backend gateway is Python FastAPI on Google Cloud Run (`us-central1`). Authentication uses Firebase Authentication. Primary and exclusive operational database is Firebase Cloud Firestore — including Firestore Vector Search (1536D cosine similarity via `text-embedding-3-small`) for both tenant RAG and this Copilot. Object storage uses Cloud Storage for Firebase (`routellm221.firebasestorage.app` with object versioning). Sensitive provider BYOK keys and API pepper are stored exclusively in Google Cloud Secret Manager (never plaintext in Firestore). Explicitly prohibited databases (NEVER used): Cloud SQL, BigQuery, PostgreSQL, MySQL, MongoDB, Pinecone, or external data warehouses.",
  },
  {
    id: "routellm-multitenancy-security",
    domain: "security_firebase",
    title: "Multi-Tenant SaaS Isolation, RBAC & Enterprise Governance",
    url: "https://routellm.us",
    tags: ["multi-tenant", "isolation", "rbac", "api keys", "hmac", "pii", "security", "organizations", "platform admin"],
    content:
      "Every registered Firebase user gets an isolated Personal Tenant (`personal_{uid}`) and can create or join Organization Tenants (`org_{id}`) with role-based permissions (`owner`, `admin`, `developer`, `analyst`, `billing`, `viewer`). Every Firestore collection and Firebase Storage path is strictly scoped under `tenants/{tenantId}/...`. Because Firebase Admin SDK bypasses Firestore Security Rules, FastAPI independently verifies Firebase ID tokens (`check_revoked=True`), resolves tenant membership server-side, enforces RBAC permissions, and isolates every query and background job. Virtual API keys use `rllm_live_*` prefixes hashed with HMAC-SHA256 + Secret Manager pepper, supporting per-key scopes, allowed providers/models, RPM limits, and budget caps. RouteLLM also includes a Central MCP Tool Gateway (`/v1/mcp/servers`, `/v1/mcp/servers/{id}/discover`, `/v1/mcp/servers/{id}/invoke`) to route virtual-key and agent traffic to MCP tools behind central allowlists, rate limits, and Firestore audit trails, plus 1-command self-hosting via `docker-compose.selfhost.yml` so keys and prompts stay inside your own infrastructure.",
  },
  {
    id: "routellm-30-modules",
    domain: "console_modules",
    title: "All 30 Enterprise Console Navigation Modules",
    url: "https://routellm.us",
    tags: ["console", "modules", "sidebar", "navigation", "30 sections", "command palette", "cmd+k"],
    content:
      "RouteLLM's enterprise console organizes 30 RBAC-filtered modules into 6 groups (searchable via sidebar filter or Cmd+K / Ctrl+K): (1) Core Platform: Overview, AI Gateway, Model Marketplace, Model Registry, Providers. (2) Routing & Intelligence: Intelligent Router (4-stage visual pipeline + 4 strategy cards + dry-run & live tester), Routing Policies (Layer-1 governance, Privacy Lock, cascade threshold, load balancing), Model Intelligence (shadow/canary promotions & adaptive recommendations), Compare Models. (3) Studio & Context: AI Playground (multi-turn Direct/Auto with private history), Prompt Studio (versioned templates & rollback), Context Intelligence, Vector Search (Firestore Vector RAG), Multimodal Engine (text/image/audio/video/document). (4) Orchestration: Agents (identities, budgets, tool allowlists), Pipelines (sequential, parallel, conditional, consensus & human-in-the-loop approval workflows). (5) Multi-Tenant & Billing: Applications, Organizations, API Management, Usage, Cost Intelligence, Billing. (6) Security & Operations: Evaluations, Benchmarks, Cache Management, Security, Governance, Observability, Audit Logs, Settings (WYRES & OTLP integrations).",
  },
  {
    id: "routellm-intelligence-rag-agents",
    domain: "intelligence_rag",
    title: "Model Intelligence, Firestore Vector RAG, Prompt Studio & Multi-Agent Pipelines",
    url: "https://routellm.us",
    tags: ["rag", "vector search", "evaluations", "benchmarks", "promotions", "shadow", "canary", "prompt studio", "agents", "pipelines", "hitl"],
    content:
      "RouteLLM includes an integrated experimentation and orchestration suite: Model Marketplace searches live tenant models with verified pricing, capabilities, and real telemetry (never fabricated metrics). Compare Models runs side-by-side multi-model comparisons with concurrency and budget guards. Evaluations & Benchmarks support deterministic, rule-based, human review, and LLM-judge suites backed by Firebase Storage datasets, gating Shadow and Canary Model Promotions with 1-click approve/rollback. Context Intelligence & Vector Search ingest tenant documents, chunk them, embed via a provider-neutral embedding interface (OpenAI default), and query Firestore Vector Search with strict tenant isolation. Prompt Studio provides versioned prompts and rollbacks. Agents & Pipelines orchestrate sequential, parallel, conditional, consensus, and Human-in-the-Loop (HITL) approval executions.",
  },
  {
    id: "routellm-billing-observability",
    domain: "billing_observability",
    title: "Usage Metering, Immutable Billing Ledger, Semantic Cache & WYRES/OTel Observability",
    url: "https://routellm.us",
    tags: ["billing", "usage", "cost", "budgets", "semantic cache", "opentelemetry", "otel", "wyres", "audit logs", "telemetry"],
    content:
      "Every gateway execution records authoritative token accounting (input, output, cached, reasoning tokens), TTFT, latency, TPS, and verified cost estimates in Firestore. The Billing module maintains an immutable Firestore billing ledger, Cost Intelligence (provider cost vs. customer charge & margin), and daily/monthly hard-stop Budgets. Cache Management provides tenant-isolated exact and semantic caching with invalidation. Observability provides built-in OpenTelemetry GenAI spans (`gen_ai.system`, `gen_ai.request.model`, `routellm.ttft_ms`, `routellm.tps`), real-time provider telemetry & circuit breaker dashboards, and bounded asynchronous OTLP export to WYRES, Datadog, or Grafana under Settings -> Integrations with 100% outage isolation so collector downtime never slows inference.",
  },
  {
    id: "routellm-live-gateway-engines",
    domain: "routing",
    title: "Live AI Gateway Runtime Engines, Load Balancer Pool & 8-Stage Lifecycle",
    url: "https://routellm.us",
    tags: [
      "load balancer",
      "endpoint pool",
      "bypassed",
      "circuit breakers",
      "failover",
      "action tape",
      "8-stage lifecycle",
      "runtime engines",
      "max_completion_tokens",
      "gpt-5",
      "gpt-6",
      "unified api translator",
    ],
    content:
      "Both Overview and AI Gateway surface the Live AI Gateway Runtime Engines panel with 6 clickable engine cards: (1) Load Balancer Pool (Health-Aware Round-Robin / Weighted Priority, active vs bypassed endpoint counts, 5m/1h velocity, P50/P95 RTT), (2) Circuit Breakers & Failover (healthy/degraded/open/half-open states from /v1/routing/circuits, failover recoveries, cascade escalations, bypassed hubs), (3) Intelligent Router Engine (Auto vs Direct %, avg candidates scored, policy exclusions, Privacy Lock, PII flags), (4) Unified API Translator (chat/responses/embeddings counts, SSE vs sync, and automatic max_completion_tokens translation for OpenAI gpt-5*, gpt-6*, o1/o3/o4, and chat-latest models), (5) Auth, Rate Limits & Budgets (Virtual Key vs Console auth split, active key RPM caps, blocked/throttled count, hard-stop budget spend vs limit), and (6) Semantic Cache & Speed (cached vectors, hits/misses, hit rate, TTFT). Below the 6 cards sits the Live Load Balancer Endpoint Pool visualizer with a segmented load-distribution bar and clickable per-endpoint cards distinguishing SERVING LOAD vs BYPASSED (UNHEALTHY) connections with exact error diagnostics, followed by the Live Gateway Action Tape showing step-by-step AUTH -> ANALYZE -> ROUTE -> LB -> API -> METERING chips for each request, plus the 8-Stage Real-Time Request Lifecycle Visualizer on AI Gateway.",
  },
  {
    id: "routellm-realtime-analytics-scope",
    domain: "billing_observability",
    title: "Multi-App Scope Dropdown, Individual App Metrics, 3D Active Traffic & Deep Dives",
    url: "https://routellm.us",
    tags: [
      "overview",
      "application scope",
      "dropdown",
      "combined metrics",
      "individual apps",
      "projects",
      "console playground",
      "3d charts",
      "traffic share",
      "deep dive",
      "compare models",
      "multi-select",
    ],
    content:
      "The Overview Control Plane streams real-time Firestore telemetry via onSnapshot WebSockets (sub-second live push without manual refresh) and includes a searchable multi-select Application Scope dropdown allowing users to view Combined Metrics (All Workspace), All Individual Apps, quick-select any Project, toggle individual registered applications (e.g., famio.us, ichancetek.com), or isolate Console / Playground and Unbound API Keys. Individual Application Metrics cards show per-app requests, tokens, verified estimated cost, average latency, active models, and bound keys. Reconciled Active Traffic Analytics displays only providers and models actively serving traffic using interactive 3D Traffic Share Donut charts, 3D Active Model Comparison bars, and sortable Provider/Model tables. Every KPI card, chart slice, bar, engine card, project badge, and app card opens a nested DeepDiveDrawer with a Back navigation stack. The Guided Application Setup Wizard supports multi-select Application Types ('Select all that apply'), and Compare Models features a sleek side-by-side multi-model evaluation studio.",
  },
  {
    id: "routellm-onboarding-troubleshooting",
    domain: "onboarding_troubleshooting",
    title: "60-Second Guided Application Setup, Onboarding & Troubleshooting Guide",
    url: "https://routellm.us",
    tags: ["quickstart", "onboarding", "setup", "application", "wizard", "env", "troubleshooting", "no eligible model candidates", "connect provider", "api key", "install pwa"],
    content:
      "Setting up an application on RouteLLM takes under 60 seconds using the Guided Application Setup Wizard under `Applications` (or the `Setup Application` button on `Overview`): (1) Choose an application template (`Web / Next.js App`, `AI Copilot`, `Coding Assistant`, `Agent / Workflow`, or `High-Volume API`), name your app, and optionally link a Project, routing profile, monthly budget, and RPM cap. (2) Connect an AI provider if none is connected yet (inline in Step 2 or under `Providers`) — RouteLLM automatically strips accidental `OPENAI_API_KEY=` / `Bearer ` prefixes, warns if an application domain is typed into a commercial provider URL field, and runs 1-click Connect + Health Test + Discover Models. (3) Click `Create App & Generate Integration Kit` to register the app, mint a scoped `rllm_live_*` virtual API key, copy or download `.env.local`, grab drop-in code for Next.js/TS, Python, Vercel AI SDK, LangChain, AI Copilot dual-client, or cURL, and click `Verify Live` to run an end-to-end virtual key auth + live auto-routed completion test. Common troubleshooting: If you see 'No eligible model candidates satisfied policy and capability requirements', check that you have at least 1 enabled provider & discovered model in `Providers` / `Model Registry`, and verify a Privacy Lock policy isn't blocking cloud providers when no self-hosted endpoint is connected. Install RouteLLM as a desktop/mobile PWA via the 'Install App' header button or browser address bar icon.",
  },
];

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

function lexicalScore(query: string, item: KnowledgeCatalogItem, domains: string[]): number {
  const q = query.toLowerCase();
  const tokens = q.split(/[^a-z0-9_+-]+/).filter((t) => t.length >= 2);
  const hay = `${item.title} ${item.tags.join(" ")} ${item.content}`.toLowerCase();

  let score = domains.includes(item.domain) ? 4.0 : 0.0;
  for (const tok of tokens) {
    if (item.tags.some((t) => t.includes(tok))) score += 2.5;
    if (item.title.toLowerCase().includes(tok)) score += 2.0;
    if (hay.includes(tok)) score += 1.0;
  }
  return score;
}

async function embedQuery1536(query: string): Promise<number[] | null> {
  if (!hasLiveInferenceKey()) return null;
  try {
    const models = getCopilotModels();
    const client = getCopilotGatewayClient();
    const res = await client.embeddings.create({
      model: models.embeddings,
      input: query.slice(0, 6000),
      dimensions: models.embedding_dimensions,
    });
    return res.data[0]?.embedding ?? null;
  } catch {
    return null;
  }
}

interface FirestoreVectorHit {
  id: string;
  title: string;
  url: string;
  domain: string;
  content: string;
  score: number;
}

/**
 * Semantic retrieval from Google Cloud Firestore Vector Search (`platform_copilot_knowledge`,
 * 1536D `text-embedding-3-small`, namespace `platform_routellm`).
 * Gracefully falls back to in-collection cosine scan if the vector index is not yet built.
 */
async function queryFirestoreVectorKnowledge(
  query: string,
  topK = 5
): Promise<FirestoreVectorHit[]> {
  if (!hasLiveInferenceKey()) return [];

  const db = await getFirestoreAdmin();
  if (!db) return [];

  const embedding = await embedQuery1536(query);
  if (!embedding) return [];

  try {
    const fsMod = await import("firebase-admin/firestore");
    const colRef = db
      .collection(COPILOT_FIRESTORE_COLLECTION)
      .where("namespace", "==", COPILOT_FIRESTORE_NAMESPACE);

    // Try native Firestore Vector Search findNearest (requires vector index)
    try {
      const vectorQuery = colRef.findNearest({
        vectorField: "embedding",
        queryVector: fsMod.FieldValue.vector(embedding),
        limit: topK,
        distanceMeasure: "COSINE",
      });
      const snap = await vectorQuery.get();
      if (!snap.empty) {
        return snap.docs.map((doc) => {
          const d = doc.data();
          return {
            id: doc.id,
            title: String(d.title || "RouteLLM Knowledge"),
            url: String(d.url || "https://routellm.us"),
            domain: String(d.domain || "overview"),
            content: String(d.content || ""),
            score: 0.9,
          };
        });
      }
    } catch {
      // Fallback: read up to 60 namespace documents and compute cosine similarity cleanly
      const snap = await colRef.limit(60).get();
      if (!snap.empty) {
        const scored: FirestoreVectorHit[] = [];
        for (const doc of snap.docs) {
          const d = doc.data();
          const rawVec =
            typeof d.embedding?.toArray === "function"
              ? (d.embedding.toArray() as number[])
              : Array.isArray(d.embedding)
                ? (d.embedding as number[])
                : null;
          if (!rawVec) continue;
          const sim = cosineSimilarity(embedding, rawVec);
          if (sim >= 0.25) {
            scored.push({
              id: doc.id,
              title: String(d.title || "RouteLLM Knowledge"),
              url: String(d.url || "https://routellm.us"),
              domain: String(d.domain || "overview"),
              content: String(d.content || ""),
              score: sim,
            });
          }
        }
        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, topK);
      }
    }
  } catch {
    return [];
  }
  return [];
}

/**
 * Seeds or refreshes the structured RouteLLM knowledge catalog into Firestore Vector Search
 * as 1536D FieldValue.vector documents under collection `platform_copilot_knowledge`.
 */
export async function seedFirestoreCopilotKnowledge(): Promise<{
  seeded: number;
  skipped: boolean;
}> {
  const db = await getFirestoreAdmin();
  if (!db || !hasLiveInferenceKey()) {
    return { seeded: 0, skipped: true };
  }

  const fsMod = await import("firebase-admin/firestore");
  const models = getCopilotModels();
  const client = getCopilotGatewayClient();

  const embRes = await client.embeddings.create({
    model: models.embeddings,
    input: ROUTELLM_KNOWLEDGE_CATALOG.map((item) => `${item.title}\n${item.content}`),
    dimensions: models.embedding_dimensions,
  });

  const batch = db.batch();
  ROUTELLM_KNOWLEDGE_CATALOG.forEach((item, idx) => {
    const vec = embRes.data[idx]?.embedding;
    if (!vec) return;
    const ref = db.collection(COPILOT_FIRESTORE_COLLECTION).doc(item.id);
    batch.set(
      ref,
      {
        namespace: COPILOT_FIRESTORE_NAMESPACE,
        domain: item.domain,
        title: item.title,
        url: item.url,
        tags: item.tags,
        content: item.content,
        embeddingModel: models.embeddings,
        embeddingDimensions: models.embedding_dimensions,
        embedding: fsMod.FieldValue.vector(vec),
        updatedAt: fsMod.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });

  await batch.commit();
  return { seeded: ROUTELLM_KNOWLEDGE_CATALOG.length, skipped: false };
}

/**
 * Hybrid retrieval combining RouteLLM's curated structured catalog with
 * semantic 1536D Firestore Vector Search (`platform_copilot_knowledge`).
 */
export async function retrieveHybridKnowledge(
  query: string,
  options?: { domains?: string[]; topK?: number }
): Promise<{
  evidenceText: string;
  sources: CopilotSourceCitation[];
  usedFirestoreVector: boolean;
}> {
  const domains = options?.domains ?? [];
  const topK = options?.topK ?? 6;

  // 1. Structured catalog ranking (always instant, zero failure mode)
  const catalogRanked = ROUTELLM_KNOWLEDGE_CATALOG.map((item) => ({
    item,
    score: lexicalScore(query, item, domains),
  }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  // 2. Semantic 1536D Firestore Vector Search (best-effort parallel augmentation with 3.5s guard)
  const vectorHits = await Promise.race([
    queryFirestoreVectorKnowledge(query, Math.min(4, topK)),
    new Promise<FirestoreVectorHit[]>((resolve) => setTimeout(() => resolve([]), 3500)),
  ]);

  const seenIds = new Set<string>();
  const mergedBlocks: string[] = [];
  const sources: CopilotSourceCitation[] = [];

  // Prioritize Firestore Vector Search hits when present
  for (const hit of vectorHits) {
    seenIds.add(hit.id);
    mergedBlocks.push(`[Firestore Vector RAG | ${hit.title} (${hit.url})]\n${hit.content}`);
    sources.push({
      id: hit.id,
      title: hit.title,
      url: hit.url,
      domain: hit.domain,
      sourceType: "firestore_vector",
      snippet: hit.content.slice(0, 180),
    });
  }

  for (const { item } of catalogRanked) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    mergedBlocks.push(`[RouteLLM Platform Catalog | ${item.title} (${item.url})]\n${item.content}`);
    sources.push({
      id: item.id,
      title: item.title,
      url: item.url,
      domain: item.domain,
      sourceType: "catalog",
      snippet: item.content.slice(0, 180),
    });
    if (sources.length >= topK) break;
  }

  return {
    evidenceText: mergedBlocks.join("\n\n"),
    sources,
    usedFirestoreVector: vectorHits.length > 0,
  };
}

