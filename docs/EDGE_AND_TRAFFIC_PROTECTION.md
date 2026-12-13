# RouteLLM — Global Edge Gateway & Traffic Protection Architecture (Phase 4)

## Edge Topology Decision
- **Edge Perimeter:** Cloudflare (Global Anycast DNS, TLS 1.3 Strict, WAF Managed Rules, DDoS Mitigation, Origin Header Lock via `X-RouteLLM-Edge-Secret`). See [cloudflare-waf-policy.json](../infra/edge/cloudflare-waf-policy.json).
- **Primary Compute:** Google Cloud Run running Python FastAPI (`services/gateway`).
- **Envoy Evaluation:** Evaluated and intentionally deferred. Cloud Run's managed Envoy-based ingress combined with Cloudflare Edge and FastAPI's native `TrafficProtectionController` avoids duplicate gateway layers and added latency until measured multi-region mesh routing requires a dedicated sidecar.

## Runtime Traffic Protection Controls (Enforced in FastAPI)
1. **Payload Size Guard:** Rejects bodies exceeding `ROUTELLM_MAX_REQUEST_BODY_BYTES` (default 10 MiB) with `413 Payload Too Large` prior to JSON parsing.
2. **Optional Edge Origin Lock:** When `ROUTELLM_EDGE_SHARED_SECRET` is configured in production Secret Manager, rejects direct non-Cloudflare origin bypasses with `403 Forbidden` (exempting `/v1/health` for Cloud Run probes).
3. **Tenant & API-Key Sliding-Window Rate Limiter:** 60-second sliding window strictly isolated per `(tenantId, apiKeyId | actorUid)`, returning `429 Too Many Requests` with `Retry-After` and `X-RateLimit-*` headers. One tenant's traffic can never throttle another tenant.
4. **Bounded Concurrency & Backpressure:** Per-tenant (`25` default) and global (`250` default) in-flight caps returning `429`/`503` cleanly before memory pressure occurs.
5. **Tenant-Isolated Idempotency Keys:** `Idempotency-Key` header caches non-streaming execution responses strictly within `(tenantId, endpoint, key)` with SHA-256 payload verification (`409 Conflict` on mismatched payload; `X-Idempotency-Replayed: true` on safe replay without double upstream invocation).

