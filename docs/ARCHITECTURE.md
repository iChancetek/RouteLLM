# RouteLLM — Living System Architecture

**Product:** RouteLLM (ChanceTEK LLC)  
**Owner:** Chancellor Minus, Founder & CEO  
**Firebase Project:** `routellm221`  
**Last Updated:** Phase 0 (Engineering Harness Baseline)

## Non-Negotiable Architecture Pillars

1. **Frontend:** Next.js (App Router) + React + TypeScript (`apps/web`), deployed via **Firebase App Hosting** (`apphosting.yaml`, `output: 'standalone'`).
2. **Backend:** Python + FastAPI + Pydantic v2 + Firebase Admin SDK (`services/gateway`), deployed on **Google Cloud Run**.
3. **Identity:** **Firebase Authentication** (unique Firebase UID per user) + **Firebase App Check**.
4. **Exclusive Application Database:** **Firebase Cloud Firestore** (including **Firestore Vector Search**).
5. **Exclusive Binary/Object Storage:** **Cloud Storage for Firebase** (`tenants/{tenantId}/...`).
6. **Strictly Prohibited Databases:** No Cloud SQL, BigQuery, PostgreSQL, MySQL, MongoDB, external data warehouse, or alternative vector DB.
7. **Default Embedding Provider:** OpenAI behind a provider-independent `EmbeddingProvider` interface.
8. **Observability:** Native OpenTelemetry instrumentation + optional, failure-isolated, asynchronous OTLP export (**WYRES** first-class integration + Datadog/Grafana/custom OTLP).

## Repository Map (Target)

- `apps/web/` — Next.js enterprise console (30-section role-aware navigation, Marketplace, Direct/Auto/Compare Playground, Prompt Studio, Cost Intelligence, Settings → Integrations → WYRES).
- `services/gateway/` — FastAPI unified AI gateway, 3-layer routing engine, modular provider adapters, RAG/vector search, async metering & billing ledger, OTel/WYRES exporter.
- `packages/sdk-py/` & `packages/sdk-ts/` — Official Python & TypeScript developer SDKs.
- `firebase/` — `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `storage.rules`, Emulator Suite security tests.
- `infra/` — `cloudbuild.yaml`, Cloud Run service manifests, Secret Manager & Pub/Sub/Cloud Tasks wiring.
- `docs/` — Living Engineering Harness (Architecture, Schemas, Assessments, Phase Ledger).

## Multi-Tenant Security Boundary

- Every user receives an independent personal tenant (`tenants/personal_{uid}`) upon bootstrap.
- Organizations receive isolated tenants (`tenants/org_{ulid}`) with RBAC (`owner`, `admin`, `developer`, `analyst`, `billing_manager`, `viewer`, custom roles).
- Client-supplied tenant headers are never trusted without server-side membership and permission verification.
- Because Firebase Admin SDK bypasses Firestore Security Rules, FastAPI enforces independent tenant authorization on every request and background job in addition to Firestore/Storage Security Rules.
- All provider API keys and BYOK credentials live in Google Secret Manager; plaintext secrets are never written to Firestore.

