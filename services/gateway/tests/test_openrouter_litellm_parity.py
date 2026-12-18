"""Regression tests for OpenRouter & LiteLLM parity upgrades:
- Pre-flight provider API key validation (format guard + live 401 blocking + auto-discovery)
- Standardized provider slugs (google/, anthropic/, xai/, x-ai/, z.ai/) & routing suffixes (:floor, :nitro, etc.)
- Live tenant-isolated Semantic Caching on /v1/chat/completions & /v1/responses ($0.00 hit cost)
- Budget reset windows, alert webhooks, and Stripe prepaid credit checkout readiness
"""

from __future__ import annotations

import json
from typing import Any, Dict, List

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.domain.providers import ServingProvider
from app.domain.routing import RoutingProfile
from app.gateway.service import parse_model_selector_with_suffix
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

USERS = {
    "tok-owner": {"uid": "uid_parity_owner", "email": "owner@chancetek.com"},
}


def _verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def test_parse_model_selector_with_suffix_and_provider_aliases():
    # OpenRouter-style auto routing suffixes
    assert parse_model_selector_with_suffix("auto:floor") == (
        None,
        "auto",
        RoutingProfile.LOWEST_COST,
    )
    assert parse_model_selector_with_suffix("auto:nitro") == (
        None,
        "auto",
        RoutingProfile.LOWEST_LATENCY,
    )
    assert parse_model_selector_with_suffix("auto:exacto") == (
        None,
        "auto",
        RoutingProfile.HIGHEST_QUALITY,
    )
    assert parse_model_selector_with_suffix("auto:thinking") == (
        None,
        "auto",
        RoutingProfile.REASONING,
    )

    # Provider-scoped auto shorthands
    assert parse_model_selector_with_suffix("openai:floor") == (
        ServingProvider.OPENAI,
        "auto",
        RoutingProfile.LOWEST_COST,
    )
    assert parse_model_selector_with_suffix("anthropic:nitro") == (
        ServingProvider.ANTHROPIC,
        "auto",
        RoutingProfile.LOWEST_LATENCY,
    )
    assert parse_model_selector_with_suffix("google:floor") == (
        ServingProvider.GEMINI,
        "auto",
        RoutingProfile.LOWEST_COST,
    )

    # Canonical provider-prefixed slugs + aliases
    assert parse_model_selector_with_suffix("google/gemini-2.5-pro") == (
        ServingProvider.GEMINI,
        "gemini-2.5-pro",
        None,
    )
    assert parse_model_selector_with_suffix("anthropic/claude-sonnet-4-6:nitro") == (
        ServingProvider.ANTHROPIC,
        "claude-sonnet-4-6",
        RoutingProfile.LOWEST_LATENCY,
    )
    assert parse_model_selector_with_suffix("xai/grok-3") == (
        ServingProvider.XAI,
        "grok-3",
        None,
    )
    assert parse_model_selector_with_suffix("x-ai/grok-3-mini:floor") == (
        ServingProvider.XAI,
        "grok-3-mini",
        RoutingProfile.LOWEST_COST,
    )
    assert parse_model_selector_with_suffix("z.ai/glm-4.5") == (
        ServingProvider.ZHIPU,
        "glm-4.5",
        None,
    )

    # Preserve HuggingFace namespace models intact
    assert parse_model_selector_with_suffix("meta-llama/Llama-3.3-70B-Instruct-Turbo") == (
        None,
        "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        None,
    )


def test_preflight_blocks_placeholder_and_401_keys_and_auto_discovers_healthy():
    def transport_handler(request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("authorization", "")
        if "bad-401-key" in auth:
            return httpx.Response(
                401,
                json={"error": {"message": "Incorrect API key provided."}},
            )
        if request.url.path.endswith("/models"):
            if "api.x.ai" in str(request.url):
                return httpx.Response(
                    200,
                    json={"data": [{"id": "grok-3"}, {"id": "grok-3-mini"}]},
                )
            return httpx.Response(
                200,
                json={"data": [{"id": "gpt-4o-mini"}, {"id": "gpt-5.4-mini"}]},
            )
        return httpx.Response(200, json={"data": []})

    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("parity-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="parity-pepper"),
    )

    with TestClient(app) as c:
        tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-owner"}).json()[
            "personalTenant"
        ]["tenantId"]
        h = {"Authorization": "Bearer tok-owner", "X-Tenant-Id": tid}

        # 0. Verify xAI Grok preset is published
        presets = c.get("/v1/providers/presets", headers=h).json()
        xai_presets = [p for p in presets if p["servingProvider"] == "xai"]
        assert len(xai_presets) == 1
        assert xai_presets[0]["defaultBaseUrl"] == "https://api.x.ai/v1"

        # 1. Placeholder / env-assignment key blocked immediately with 400
        bad_fmt = c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "Bad OpenAI",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "OPENAI_API_KEY=demo-invalid-placeholder",
                "verifyOnCreate": True,
            },
        )
        assert bad_fmt.status_code == 400
        assert "assignment" in bad_fmt.text.lower()

        # 2. Pre-flight verify endpoint reports unhealthy on 401 without persisting
        verify_bad = c.post(
            "/v1/providers/verify",
            headers=h,
            json={
                "name": "OpenAI Test",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-bad-401-key-123456",
            },
        )
        assert verify_bad.status_code == 200
        assert verify_bad.json()["status"] == "unhealthy"

        # 3. Creating with verifyOnCreate=True blocks 401 key from entering live LB pool
        blocked_401 = c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "Invalid OpenAI",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-bad-401-key-123456",
                "verifyOnCreate": True,
            },
        )
        assert blocked_401.status_code == 400
        assert c.get("/v1/providers", headers=h).json() == []

        # 4. Healthy xAI Grok key passes pre-flight, saves healthy, and auto-discovers models
        created_xai = c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "xAI Grok Prod",
                "servingProvider": "xai",
                "baseUrl": "https://api.x.ai/v1",
                "apiKey": "xai-live-valid-secret-key",
                "verifyOnCreate": True,
            },
        )
        assert created_xai.status_code == 201, created_xai.text
        data = created_xai.json()
        assert data["healthStatus"] == "healthy"
        assert data["discoveredModelsCount"] == 2

        # Verify discovered Grok models were enriched with context window & pricing
        models = c.get("/v1/models?serving_provider=xai", headers=h).json()
        assert len(models) == 2
        grok3 = next(m for m in models if m["modelId"] == "grok-3")
        assert grok3["modelFamily"] == "grok"
        assert grok3["contextWindow"] == 131072
        assert grok3["inputPricePerMillionUsd"] == 3.0


def test_live_semantic_cache_hits_return_zero_cost_and_skip_upstream():
    upstream_calls: List[str] = []

    def transport_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={"data": [{"id": "gpt-4o-mini"}, {"id": "gpt-4o"}]},
            )
        if request.url.path.endswith("/chat/completions"):
            body = json.loads(request.content.decode("utf-8"))
            upstream_calls.append(body["model"])
            return httpx.Response(
                200,
                json={
                    "id": f"cmpl-{len(upstream_calls)}",
                    "model": body["model"],
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "Semantic cache answer from upstream.",
                            },
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 50, "completion_tokens": 20, "total_tokens": 70},
                },
            )
        return httpx.Response(200, json={"data": []})

    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("cache-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="cache-pepper"),
    )

    with TestClient(app) as c:
        tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-owner"}).json()[
            "personalTenant"
        ]["tenantId"]
        h = {"Authorization": "Bearer tok-owner", "X-Tenant-Id": tid}

        c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "OpenAI Primary",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-live-cache-test-key",
                "verifyOnCreate": True,
            },
        )

        # 1. Chat completions: first request misses cache and calls upstream
        r1 = c.post(
            "/v1/chat/completions",
            headers=h,
            json={
                "model": "auto:floor",
                "cache": True,
                "temperature": 0.1,
                "messages": [{"role": "user", "content": "Explain circuit breakers in 1 sentence."}],
            },
        )
        assert r1.status_code == 200, r1.text
        j1 = r1.json()
        assert j1["routellm"]["cache_hit"] is False
        assert j1["routellm"]["routing_decision"]["resolvedProfile"] == "lowest_cost"
        assert len(upstream_calls) == 1

        # 2. Second identical request hits tenant semantic cache at $0.00 without calling upstream
        r2 = c.post(
            "/v1/chat/completions",
            headers=h,
            json={
                "model": "auto:floor",
                "cache": True,
                "temperature": 0.1,
                "messages": [{"role": "user", "content": "Explain circuit breakers in 1 sentence."}],
            },
        )
        assert r2.status_code == 200, r2.text
        j2 = r2.json()
        assert j2["routellm"]["cache_hit"] is True
        assert j2["routellm"]["cache_match_type"] == "exact"
        assert j2["routellm"]["estimated_cost_usd"] == 0.0
        assert j2["usage"]["total_tokens"] == 0
        assert j2["choices"][0]["message"]["content"] == "Semantic cache answer from upstream."
        assert len(upstream_calls) == 1

        # 3. /v1/responses endpoint also caches cleanly
        resp1 = c.post(
            "/v1/responses",
            headers=h,
            json={
                "model": "openai/gpt-4o-mini",
                "cache": True,
                "temperature": 0.0,
                "input": "Summarize RouteLLM semantic cache.",
            },
        )
        assert resp1.status_code == 200, resp1.text
        assert resp1.json()["routellm"]["cache_hit"] is False
        assert len(upstream_calls) == 2

        resp2 = c.post(
            "/v1/responses",
            headers=h,
            json={
                "model": "openai/gpt-4o-mini",
                "cache": True,
                "temperature": 0.0,
                "input": "Summarize RouteLLM semantic cache.",
            },
        )
        assert resp2.status_code == 200, resp2.text
        assert resp2.json()["routellm"]["cache_hit"] is True
        assert resp2.json()["routellm"]["estimated_cost_usd"] == 0.0
        assert resp2.json()["output_text"] == "Semantic cache answer from upstream."
        assert len(upstream_calls) == 2

        # 4. Cache stats reflect live entries & hits
        stats = c.get("/v1/cache/stats", headers=h).json()
        assert stats["entriesCount"] == 2
        assert stats["cacheHits"] == 2
        assert stats["cacheMisses"] == 2
        assert stats["hitRate"] == 0.5


def test_budget_webhook_reset_window_and_stripe_checkout_graceful():
    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("billing-vault"),
        adapter_factory=ProviderAdapterFactory(),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="billing-pepper"),
    )

    with TestClient(app) as c:
        tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-owner"}).json()[
            "personalTenant"
        ]["tenantId"]
        h = {"Authorization": "Bearer tok-owner", "X-Tenant-Id": tid}

        # 1. Create budget with daily reset window + Slack alert webhook URL
        bud = c.post(
            "/v1/billing/budgets",
            headers=h,
            json={
                "name": "Engineering Daily Cap",
                "scope": "tenant",
                "period": "daily",
                "limitUsd": 50.0,
                "hardStop": True,
                "webhookUrl": "https://hooks.slack.com/services/T000/B000/DEMO",
            },
        )
        assert bud.status_code == 201, bud.text
        bdata = bud.json()
        assert bdata["webhookUrl"] == "https://hooks.slack.com/services/T000/B000/DEMO"
        assert bdata["resetAt"] is not None

        # 2. Stripe prepaid credit checkout returns clear unconfigured state when key unset
        checkout = c.post(
            "/v1/billing/credits/checkout",
            headers=h,
            json={"amountUsd": 25.0},
        )
        assert checkout.status_code == 200, checkout.text
        cdata = checkout.json()
        assert cdata["configured"] is False
        assert cdata["amountUsd"] == 25.0
        assert "STRIPE_SECRET_KEY" in cdata["message"]
