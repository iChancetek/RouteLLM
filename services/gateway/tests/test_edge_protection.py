"""Phase 4 Global Edge Gateway & Traffic Protection verification tests."""

from __future__ import annotations

from typing import Any, Dict

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository

USERS = {
    "tok-a": {"uid": "edge_alice", "email": "a@chancetek.com"},
    "tok-b": {"uid": "edge_bob", "email": "b@external.dev"},
}


def verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("bad token")
    return USERS[tok]


def test_rate_limiting_is_tenant_isolated_and_idempotency_prevents_double_execution():
    upstream_calls = {"count": 0}

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path.endswith("/chat/completions"):
            upstream_calls["count"] += 1
            return httpx.Response(
                200,
                json={
                    "id": f"cmpl-{upstream_calls['count']}",
                    "model": "gpt-4o-mini",
                    "choices": [{"message": {"role": "assistant", "content": f"Reply #{upstream_calls['count']}"}, "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 5, "completion_tokens": 3, "total_tokens": 8},
                },
            )
        return httpx.Response(200, json={"data": [{"id": "gpt-4o-mini"}]})

    repo = InMemoryRouteLLMRepository()
    app = create_app(
        repository=repo,
        token_verifier=verifier,
        secret_store=LocalEncryptedSecretStore("edge-secret"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(handler)),
        settings=Settings(
            ROUTELLM_ENV="test",
            FIREBASE_PROJECT_ID="routellm221",
            ROUTELLM_API_KEY_PEPPER="edge-pep",
        ),
    )
    c = TestClient(app)

    # Setup Alice (2 RPM API key) and Bob (10 RPM API key)
    ta = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-a"}).json()["personalTenant"]["tenantId"]
    tb = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-b"}).json()["personalTenant"]["tenantId"]

    for tok, tid in (("tok-a", ta), ("tok-b", tb)):
        c.post(
            "/v1/providers",
            headers={"Authorization": f"Bearer {tok}", "X-Tenant-Id": tid},
            json={"name": "OpenAI", "servingProvider": "openai", "apiKey": "sk-test-123"},
        )

    key_a = c.post(
        "/v1/api-keys",
        headers={"Authorization": "Bearer tok-a", "X-Tenant-Id": ta},
        json={"label": "A-2RPM", "scopes": ["gateway:invoke"], "rateLimitRpm": 2},
    ).json()["secretKey"]
    key_b = c.post(
        "/v1/api-keys",
        headers={"Authorization": "Bearer tok-b", "X-Tenant-Id": tb},
        json={"label": "B-10RPM", "scopes": ["gateway:invoke"], "rateLimitRpm": 10},
    ).json()["secretKey"]

    payload = {"model": "openai/gpt-4o-mini", "messages": [{"role": "user", "content": "Idempotent ping"}]}

    # 1. Idempotency replay: second call returns cached response without incrementing upstream_calls
    r1 = c.post(
        "/v1/chat/completions",
        headers={"Authorization": f"Bearer {key_a}", "Idempotency-Key": "idem-001"},
        json=payload,
    )
    assert r1.status_code == 200
    assert upstream_calls["count"] == 1

    r2 = c.post(
        "/v1/chat/completions",
        headers={"Authorization": f"Bearer {key_a}", "Idempotency-Key": "idem-001"},
        json=payload,
    )
    assert r2.status_code == 200
    assert r2.headers.get("X-Idempotency-Replayed") == "true"
    assert r2.json()["choices"][0]["message"]["content"] == "Reply #1"
    assert upstream_calls["count"] == 1  # No duplicate upstream execution!

    # 2. Alice's 3rd request within 60s hits 2 RPM rate limit -> 429
    r3 = c.post(
        "/v1/chat/completions",
        headers={"Authorization": f"Bearer {key_a}"},
        json=payload,
    )
    assert r3.status_code == 429
    assert "Retry-After" in r3.headers

    # 3. Bob is 100% unaffected by Alice's rate limit AND same Idempotency-Key string is tenant-isolated!
    rb1 = c.post(
        "/v1/chat/completions",
        headers={"Authorization": f"Bearer {key_b}", "Idempotency-Key": "idem-001"},
        json=payload,
    )
    assert rb1.status_code == 200
    assert rb1.headers.get("X-Idempotency-Replayed") is None
    assert upstream_calls["count"] == 2

    # 4. Reusing Idempotency-Key with a different payload returns 409 Conflict
    rb_conflict = c.post(
        "/v1/chat/completions",
        headers={"Authorization": f"Bearer {key_b}", "Idempotency-Key": "idem-001"},
        json={"model": "openai/gpt-4o-mini", "messages": [{"role": "user", "content": "Different body"}]},
    )
    assert rb_conflict.status_code == 409


def test_edge_origin_secret_and_payload_size_guards():
    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=verifier,
        secret_store=LocalEncryptedSecretStore("edge-secret-2"),
        settings=Settings(
            ROUTELLM_ENV="production",
            FIREBASE_PROJECT_ID="routellm221",
            ROUTELLM_EDGE_SHARED_SECRET="cf-top-secret-header",
            ROUTELLM_MAX_REQUEST_BODY_BYTES=256,
        ),
    )
    c = TestClient(app)

    # Health probe remains reachable without Cloudflare edge header
    assert c.get("/v1/health").status_code == 200

    # Non-health route without edge header -> 403
    assert c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-a"}).status_code == 403

    # Valid edge header -> passes middleware
    assert (
        c.post(
            "/v1/tenants/bootstrap",
            headers={
                "Authorization": "Bearer tok-a",
                "X-RouteLLM-Edge-Secret": "cf-top-secret-header",
            },
        ).status_code
        == 200
    )

    # Oversized body (>256 bytes) -> 413 Payload Too Large
    oversized = c.post(
        "/v1/tenants/organizations",
        headers={
            "Authorization": "Bearer tok-a",
            "X-RouteLLM-Edge-Secret": "cf-top-secret-header",
        },
        json={"name": "X" * 400},
    )
    assert oversized.status_code == 413


def test_cors_allows_ichancetek_and_routellm_origins():
    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=verifier,
        secret_store=LocalEncryptedSecretStore("edge-cors-test"),
        settings=Settings(ROUTELLM_ENV="production", FIREBASE_PROJECT_ID="routellm221"),
    )
    c = TestClient(app)

    for origin in (
        "https://ichancetek.com",
        "https://www.ichancetek.com",
        "https://app.ichancetek.com",
        "https://routellm.us",
    ):
        res = c.options(
            "/v1/chat/completions",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
        assert res.status_code == 200
        assert res.headers.get("access-control-allow-origin") == origin

    blocked = c.options(
        "/v1/chat/completions",
        headers={
            "Origin": "https://evil-domain.example",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert blocked.headers.get("access-control-allow-origin") is None


