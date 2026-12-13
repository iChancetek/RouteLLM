# RouteLLM — Firestore & Firebase Storage Data Architecture

Firestore is the exclusive operational database and system of record for RouteLLM.  
Cloud Storage for Firebase is the exclusive object and file storage service.

## Root Collections

| Collection | Access Boundary | Purpose |
|---|---|---|
| `users/{userId}` | Owner (`uid == userId`) | Profile, active tenant, preferences, security state, `memberships/{tenantId}` index. |
| `tenants/{tenantId}` | Tenant Members (RBAC) | Root document for personal (`personal_{uid}`) and organization (`org_{ulid}`) tenants. |
| `apiKeyLookup/{keyHash}` | Backend Admin SDK Only (`allow read, write: if false`) | O(1) gateway API key hash lookup mapping to `{tenantId, keyId, status}`. |
| `publicCatalogProviders/{providerId}` | Authenticated / Public Read; Platform Admin Write | Global catalog of serving providers & endpoints. |
| `publicCatalogModels/{entryId}` | Authenticated / Public Read; Platform Admin Write | Global catalog decoupling `modelFamily` from `servingProvider` & `endpoint`, carrying provenance (`provider_documented`, `discovered_live`, `publicly_reported`, `unknown`). |
| `platformAdmin/{resource}` | RouteLLM Platform Operators Only | Platform health, catalog governance, abuse monitoring, subscriptions (no automatic access to customer secrets or private prompts). |

## Tenant Subcollections (`tenants/{tenantId}/...`)

- `members/{userId}` — Authoritative role, custom permissions, status (`active`, `invited`, `suspended`).
- `projects/{projectId}` — Tenant project isolation units.
- `applications/{applicationId}` — Dynamic app registrations (including ChanceTEK apps & customer apps) with independent budgets, model allowlists, and routing profiles.
- `apiKeys/{keyId}` — Masked prefix, salted SHA-256 hash, scopes, project/app/model/provider restrictions, rate/budget limits, last-used metadata.
- `providers/{connectionId}` — Provider type, base URL, protocol, Google Secret Manager `secretRef`, region, enabled state, health status.
- `modelConfigurations/{configId}` — Tenant private overrides, custom aliases, self-hosted inference endpoints (`vLLM`, `SGLang`, `TensorRT-LLM`).
- `routingPolicies/{policyId}` — Versioned Layer-1 deterministic policy rules + Layer-2 scoring profile weights.
- `requests/{requestId}` — Canonical request metadata, explainable `routingDecision`, trace ID, latency metrics, fallback chain.
- `usage/{usageId}` — Idempotent (`docId == requestId`) billable units, serving provider/model, estimated & verified costs.
- `usageAggregates/{bucketId}` & `usageShards/{bucketId}_{shard}` — Pre-aggregated hourly/daily/monthly rollups preventing unbounded scans and hot-document contention.
- `billingLedger/{entryId}` — Append-only financial ledger separating `provider_cost`, `customer_charge`, `credit`, `adjustment`, `refund`, `subscription`.
- `budgets/{budgetId}` & `budgetReservations/{requestId}` — Transactional pre-request spend reservations and post-request reconciliation.
- `telemetry/{eventId}` — TTL-governed provider TTFT, inter-token latency, TPS, HTTP 429/5xx, timeouts, circuit-breaker transitions.
- `comparisons/{comparisonId}` — Compare Mode sessions and side-by-side results.
- `evaluations/{evaluationId}` & `benchmarks/{benchmarkId}` — Deterministic, rule-based, human, and optional LLM-judge scorecards, regression tests, shadow/canary promotion gates.
- `prompts/{promptId}/versions/{versionId}` — Versioned prompt templates & A/B experiments.
- `conversations/{conversationId}/messages/{messageId}` — Private Playground conversation histories.
- `knowledgeCollections/{collectionId}/documents/{docId}/chunks/{chunkId}` — Document metadata, citations, and Firestore `Vector` embeddings (up to 2048 dims, `COSINE` vector index).
- `semanticCache/{cacheId}` — TTL-governed tenant + app + model + prompt-version scoped exact & semantic cache (never cross-tenant).
- `agents/{agentId}`, `pipelines/{pipelineId}`, `pipelineExecutions/{executionId}` — Agent registrations, permissions, budgets, and multi-agent workflow executions.
- `integrations/{integrationId}` — WYRES and other OTLP/webhook integration configs, Secret Manager refs, redaction policy, delivery health.
- `files/{fileId}` — Authoritative metadata & ownership records for objects stored in Firebase Storage.
- `auditLogs/{eventId}` — Append-only governance and security event trail.
- `reports/{reportId}` — Generated report metadata referencing Firebase Storage exports.

## Firebase Storage Path Layout

```text
tenants/{tenantId}/uploads/{fileId}/{filename}
tenants/{tenantId}/datasets/{fileId}/{filename}
tenants/{tenantId}/evaluations/{fileId}/{filename}
tenants/{tenantId}/reports/{fileId}/{filename}
tenants/{tenantId}/exports/{fileId}/{filename}
tenants/{tenantId}/documents/{fileId}/{filename}
tenants/{tenantId}/artifacts/{fileId}/{filename}
```

Every upload, download, and deletion requires both valid `storage.rules` checks and FastAPI tenant membership verification against `tenants/{tenantId}/files/{fileId}`.

