# RouteLLM — Provider Connectivity, Routing & WYRES Assessments

## 1. Provider Connectivity Assessment (Phase 2 Verified Update)

Each `(serving_provider, endpoint, model_id)` tuple is stored and routed as an independent route candidate decoupled from `model_family`.

| Model Family | Serving Provider(s) | Status | Verified Official Base URL(s) | Discovery Endpoint | Protocol |
|---|---|---|---|---|---|
| OpenAI (`openai`) | OpenAI | **Adapter Implemented & Live-Verified** (94 live models discovered, `2136.4 ms`) | `https://api.openai.com/v1` | `GET /v1/models` | Native / OpenAI-compat |
| Claude (`claude`) | Anthropic | **Native Adapter Implemented & Contract-Tested** (awaiting BYOK key for live call) | `https://api.anthropic.com/v1` | `GET /v1/models` | Native Anthropic Messages API |
| Gemini (`gemini`) | Google Gemini | **Native Adapter Implemented & Contract-Tested** (awaiting BYOK key for live call) | `https://generativelanguage.googleapis.com/v1beta` | `GET /v1beta/models` | Native Gemini API |
| DeepSeek (`deepseek`) | DeepSeek | **Adapter Implemented & Contract-Tested** (incl. `reasoning_content`) | `https://api.deepseek.com/v1` | `GET /v1/models` | OpenAI-compat |
| Kimi (`kimi`) | Moonshot AI (+ verified 3rd-party hosts) | **Adapter Implemented & Contract-Tested** (Global & CN regions) | `https://api.moonshot.ai/v1` (CN: `https://api.moonshot.cn/v1`) | `GET /v1/models` | OpenAI-compat |
| GLM (`glm`) | Z.ai / Zhipu AI (+ verified 3rd-party hosts) | **Adapter Implemented & Contract-Tested** (Intl & CN regions) | `https://api.z.ai/api/paas/v4` (CN: `https://open.bigmodel.cn/api/paas/v4`) | `GET /models` / manual registry | OpenAI-compat |
| Llama (`llama`) | Groq, Together AI, Fireworks AI, DeepInfra, Meta Llama API | **Adapters Implemented & Contract-Tested** (multi-host distinct route candidates verified) | Groq: `https://api.groq.com/openai/v1`<br>Together: `https://api.together.ai/v1`<br>Fireworks: `https://api.fireworks.ai/inference/v1`<br>DeepInfra: `https://api.deepinfra.com/v1/openai` | `GET .../models` per host | OpenAI-compat per host |
| Open-Weight Self-Hosted | vLLM, SGLang, TensorRT-LLM, Custom OpenAI-compat | **Adapter Implemented & Contract-Tested** (`max_model_len` discovery + custom auth) | Customer-configured HTTP(S) endpoint | `GET {baseUrl}/models` | OpenAI-compat |

## 2. Routing Architecture Assessment (Phase 5 Verified Update)

- **Current Status:** `Implemented & Tested` (**12 / 12 Section 36 Routing Acceptance Tests Passing**).
- **Three-Layer Architecture (`services/gateway/app/routing/`):**
  1. **Layer 1 — Deterministic Policy Engine (`policy_engine.py`, Final Authority):** Enforces tenant/app/key/agent allowlists & blocklists, regional restrictions, hard capability checks (vision, audio, video, embedding, tools, structured outputs, streaming, context window), policy/key budgets (`402`), and `OPEN` circuit-breaker exclusion.
  2. **Layer 2 — Intelligence Engine (`intelligence.py`):** Sub-millisecond deterministic zero-LLM task classifier, dynamic model alias resolver (`auto`, `fast`, `balanced`, `lowest-cost`, `quality`, `reasoning`, `coding`, `research`, `long-context`, `multimodal`, `vision`, `audio`, `embedding`), and weighted multi-factor scoring (cost, observed latency, capability fit, reliability).
  3. **Layer 3 — Execution Engine (`gateway/service.py` + `circuit_breaker.py`):** Unified workflow for Direct Mode, Auto Mode, **same-provider routing & failover**, **cross-provider routing & failover** (policy-toggleable), 4-state circuit breakers (`healthy`/`degraded`/`open`/`half_open`), and accurate serving-provider cost attribution.
- **Explainability:** Persisted in Firestore on every `RequestExecutionRecord.routingDecision` and dry-run testable via `POST /v1/routing/evaluate` and `POST /v1/models/route`.

## 3. WYRES Integration Assessment

- **Native OpenTelemetry:** `Not Implemented` (Planned Phase 6 & 15). Will instrument all 13 lifecycle spans unconditionally.
- **WYRES Proprietary API Contract:** `Blocked / Unverified` — No WYRES codebase, SDK, or OpenAPI specification exists inside `d:\chancellor\routellm`. RouteLLM will not fabricate proprietary WYRES endpoints or headers.
- **Standards-First Design:** `RouteLLM -> Settings -> Integrations -> WYRES` will ship with destination-independent, standards-compliant OTLP/HTTP export, Secret Manager credential storage, tenant attribution, default prompt/response redaction, bounded async buffering, and strict runtime failure isolation so WYRES outages never impact routing, streaming, metering, billing, or Firestore persistence.

