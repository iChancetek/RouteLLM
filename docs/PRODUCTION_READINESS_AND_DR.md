# RouteLLM Production Readiness, Security & Disaster Recovery Guide (Phase 17)

**Product:** RouteLLM (v1.0.0) — ChanceTEK LLC  
**Architecture Attestation:** Firebase-First (`Firebase Auth`, `Cloud Firestore` exclusive operational + vector DB, `Cloud Storage for Firebase`, `Firebase App Hosting`) + `Google Cloud Run` (FastAPI Gateway).  
**Prohibited Infrastructure Attestation:** Zero Cloud SQL, BigQuery, PostgreSQL, MySQL, MongoDB, external data warehouses, or alternative vector databases exist anywhere in code, dependencies, or deployment manifests.

---

## 1. Multi-Tenant Isolation & Security Verification Matrix

| Security Boundary | Primary Enforcement | Defense-in-Depth | Automated Verification |
|---|---|---|---|
| **Firebase ID Tokens** | FastAPI `get_current_user` via Admin SDK | Firebase App Check + HTTPS/TLS | `tests/test_tenant_isolation.py` |
| **Tenant Membership & RBAC** | FastAPI `get_tenant_context` (`tenants/{tid}/members/{uid}`) | `firebase/firestore.rules` | `tests/test_tenant_isolation.py` |
| **API Keys (`rllm_live_*`)** | HMAC-SHA256 hash-only lookup; tenant-bound scopes | Key prefix display only; 1-time secret reveal | `tests/test_gateway_unified.py` |
| **Provider & OTLP Secrets** | Google Cloud Secret Manager (`secretRef` only in Firestore) | Masked display (`••••xxxx`); zero plaintext export | `tests/test_providers.py`, `tests/test_enterprise_final.py` |
| **Storage Objects** | Tenant-prefixed paths `tenants/{tid}/...` | `firebase/storage.rules` + backend path validation | `tests/test_tenant_isolation.py` |
| **Semantic Cache & Vector RAG** | Tenant + Application + Model + Prompt version scoped | Firestore Vector Search filtered by `tenantId` & `collectionId` | `tests/test_platform_services.py` |
| **Platform Administration** | Explicit `routellm_platform_admin` Firebase custom claim | Never exposes customer secrets or private prompts | `tests/test_enterprise_final.py` |
| **WYRES / OTLP Failure Isolation** | Bounded async queue (`max_queue_size`), timeout & dead-letter | Native OTel + Firestore telemetry run independently | `tests/test_enterprise_final.py` |

---

## 2. Backup, Point-in-Time Recovery (PITR) & Disaster Recovery (DR)

Because **Cloud Firestore** and **Cloud Storage for Firebase** are the exclusive durable application stores, DR procedures are concise and deterministic:

### A. Cloud Firestore (Primary Database & Vector Store)
1. **Enable Point-in-Time Recovery (PITR):**
   ```bash
   gcloud firestore databases update --database="(default)" --enable-pitr --project=routellm221
   ```
2. **Scheduled Managed Exports (Daily + Weekly Retention):**
   ```bash
   gcloud firestore backups schedules create \
     --database="(default)" \
     --recurrence=daily \
     --retention=14d \
     --project=routellm221
   ```
3. **TTL Lifecycle Policies (Already Declared in `firebase/firestore.indexes.json`):**
   - `telemetry.expiresAt` (30-day default TTL)
   - `semanticCache.expiresAt` (per-entry TTL)
4. **Recovery Objective Targets:**
   - **RPO:** <= 1 minute (Firestore PITR)
   - **RTO:** <= 30 minutes (Cloud Run revision rollback + Firestore PITR restore to staging/new DB)

### B. Cloud Storage for Firebase (Datasets, Uploads, Artifacts)
1. Enable **Object Versioning** and a 30-day noncurrent version lifecycle rule on `routellm221.firebasestorage.app`:
   ```bash
   gcloud storage buckets update gs://routellm221.firebasestorage.app --versioning
   ```

### C. Google Cloud Secret Manager
- All BYOK provider keys and WYRES/OTLP tokens are stored with `automatic` multi-region replication and version history enabled so mistaken rotations can be rolled back immediately without touching Firestore.

---

## 3. Production Deployment Runbook

> **Note:** Local Windows workstation verification verified code builds, live Firebase Admin SDK initialization (`routellm221`), live OpenAI gateway execution, and all automated test suites. Run the commands below from an authenticated CI/CD or operator terminal with `gcloud` and `firebase` CLIs installed.

1. **Deploy Firestore Rules, Storage Rules, Composite & Vector Indexes:**
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes,storage --project routellm221
   ```
2. **Provision Runtime Secrets in Google Cloud Secret Manager:**
   - `routellm-api-key-pepper` (high-entropy 64-byte random string)
   - `routellm-edge-shared-secret` (optional Cloudflare Origin Lock header secret)
3. **Build & Deploy FastAPI Gateway to Google Cloud Run:**
   ```bash
   gcloud builds submit --config infra/cloudbuild.yaml --project routellm221
   ```
4. **Deploy Next.js Console to Firebase App Hosting:**
   - Connect the `iChancetek/RouteLLM` repository (`apps/web`) in Firebase App Hosting (`apphosting.yaml`).
   - Set `NEXT_PUBLIC_GATEWAY_URL` to the Cloud Run / Cloudflare custom API origin.

---

## 4. Load Testing & Baseline Verification Protocol

1. **Automated Concurrency Verification:** `test_phase17_concurrent_multi_tenant_load_and_zero_leakage` executes 20 simultaneous interleaved requests across two independent tenants and asserts zero cross-tenant Firestore metering leakage.
2. **Production Staging Load Baseline:** Before public launch, run `locust` or `k6` against staging Cloud Run with `--concurrency=80 --min-instances=1` while monitoring:
   - Gateway overhead latency (P50 / P95 / P99 excluding upstream provider TTFT)
   - Cloud Run CPU & memory headroom
   - Firestore write contention (verify `usageAggregates` throughput and enable distributed `usageShards` if a single tenant exceeds 500 writes/sec)
   - OTLP exporter bounded queue utilization (`otlpExporterDroppedOverflow == 0` under nominal load)

---

## 5. Pre-Launch Checklist

- [x] Exclusive Firebase persistence (`Firestore` + `Firebase Storage`) enforced; zero prohibited DBs.
- [x] All 30 enterprise dashboard sections implemented and RBAC-gated.
- [x] All 12 mandatory Routing Acceptance Tests passing.
- [x] WYRES & Multi-Destination OTLP outage isolation, bounded queue, PII scrubbing, and dead-letter recovery passing.
- [x] `.env.local` verified ignored by `.gitignore`; zero plaintext secrets committed to Git.
- [ ] Operator CLI execution: `firebase deploy` rules/indexes + `gcloud builds submit` to Cloud Run + App Hosting live rollout (requires authenticated `gcloud` / `firebase` CLI in operator environment).

