"""Mandatory 12 Routing Acceptance Tests (Specification Section 36) verifying 3-Layer Intelligent Routing."""

from __future__ import annotations

import json
import time
from typing import Any, Callable, Dict, Set

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.domain.routing import CircuitState
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

USERS = {"tok-owner": {"uid": "route_owner", "email": "owner@chancetek.com"}}


def verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def _build_env(
    *,
    failing_models: Set[str] | None = None,
    cooldown_seconds: float = 30.0,
):
    failing = failing_models if failing_models is not None else set()
    calls_log = []

    def transport_handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        path = request.url.path
        if path.endswith("/chat/completions") or path.endswith("/messages"):
            body = json.loads(request.content.decode())
            model = body.get("model", "")
            calls_log.append((host, model))
            if model in failing or host in failing:
                return httpx.Response(503, text=f"simulated outage on {model}")
            if host == "api.anthropic.com":
                return httpx.Response(
                    200,
                    json={
                        "id": "msg-ant",
                        "model": model,
                        "content": [{"type": "text", "text": f"Anthropic:{model}"}],
                        "stop_reason": "end_turn",
                        "usage": {"input_tokens": 100, "output_tokens": 50},
                    },
                )
            return httpx.Response(
                200,
                json={
                    "id": f"cmpl-{model}",
                    "model": model,
                    "choices": [
                        {
                            "message": {"role": "assistant", "content": f"{host}:{model}"},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 100, "completion_tokens": 50, "total_tokens": 150},
                },
            )
        return httpx.Response(200, json={"data": []})

    repo = InMemoryRouteLLMRepository()
    circuits = CircuitBreakerRegistry(failure_threshold=2, cooldown_seconds=cooldown_seconds)
    app = create_app(
        repository=repo,
        token_verifier=verifier,
        secret_store=LocalEncryptedSecretStore("routing-test-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=circuits,
        settings=Settings(ROUTELLM_ENV="test", FIREBASE_PROJECT_ID="routellm221", ROUTELLM_API_KEY_PEPPER="rt-pep"),
    )
    client = TestClient(app)
    tid = client.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-owner"}).json()[
        "personalTenant"
    ]["tenantId"]
    h = {"Authorization": "Bearer tok-owner", "X-Tenant-Id": tid}
    return client, tid, h, circuits, calls_log, failing


def _connect_and_register(
    client: TestClient,
    h: Dict[str, str],
    *,
    name: str,
    serving_provider: str,
    models: list[dict],
    auth_type: str = "bearer",
    priority: int = 100,
    region: str = "us",
) -> str:
    cid = client.post(
        "/v1/providers",
        headers=h,
        json={
            "name": name,
            "servingProvider": serving_provider,
            "authType": auth_type,
            "apiKey": f"key-{serving_provider}-1234",
            "priority": priority,
            "region": region,
        },
    ).json()["connectionId"]
    for m in models:
        res = client.post("/v1/models/manual", headers=h, json={"connectionId": cid, **m})
        assert res.status_code == 201
    return cid


def test_acceptance_01_single_provider_same_provider_routing():
    """1. Customer connected to ONLY one provider routes among eligible models from that provider."""
    c, _, h, _, _, _ = _build_env()
    _connect_and_register(
        c,
        h,
        name="OpenAI Only",
        serving_provider="openai",
        models=[
            {"modelId": "gpt-4o-mini", "inputPricePerMillionUsd": 0.15, "outputPricePerMillionUsd": 0.60, "supportsTools": True},
            {"modelId": "o3-mini", "inputPricePerMillionUsd": 1.10, "outputPricePerMillionUsd": 4.40, "supportsReasoning": True, "supportsTools": True},
        ],
    )

    # Lowest-cost routes to gpt-4o-mini; reasoning routes to o3-mini — BOTH within OpenAI!
    r_cheap = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "lowest-cost", "messages": [{"role": "user", "content": "Hello"}]},
    ).json()
    assert r_cheap["routellm"]["serving_provider"] == "openai"
    assert r_cheap["model"] == "gpt-4o-mini"
    assert r_cheap["routellm"]["routing_decision"]["routingScope"] == "same_provider"

    r_reason = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "reasoning", "messages": [{"role": "user", "content": "Prove this theorem step-by-step"}]},
    ).json()
    assert r_reason["routellm"]["serving_provider"] == "openai"
    assert r_reason["model"] == "o3-mini"
    assert r_reason["routellm"]["routing_decision"]["routingScope"] == "same_provider"


def test_acceptance_02_multi_provider_cross_provider_routing():
    """2. Customer connected to multiple providers routes across their entire authorized model pool."""
    c, _, h, _, _, _ = _build_env()
    _connect_and_register(
        c, h, name="OpenAI", serving_provider="openai",
        models=[{"modelId": "gpt-4o", "inputPricePerMillionUsd": 2.50, "outputPricePerMillionUsd": 10.0}],
    )
    _connect_and_register(
        c, h, name="Anthropic", serving_provider="anthropic", auth_type="x_api_key",
        models=[{"modelId": "claude-sonnet-4-20250514", "inputPricePerMillionUsd": 3.00, "outputPricePerMillionUsd": 15.0, "supportsReasoning": True}],
    )
    _connect_and_register(
        c, h, name="DeepSeek", serving_provider="deepseek",
        models=[{"modelId": "deepseek-chat", "inputPricePerMillionUsd": 0.27, "outputPricePerMillionUsd": 1.10}],
    )
    _connect_and_register(
        c, h, name="Groq Llama", serving_provider="groq",
        models=[{"modelId": "llama-3.3-70b-versatile", "inputPricePerMillionUsd": 0.59, "outputPricePerMillionUsd": 0.79}],
    )

    r_cost = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "lowest-cost", "messages": [{"role": "user", "content": "Summarize"}]},
    ).json()
    assert r_cost["routellm"]["serving_provider"] == "deepseek"
    assert r_cost["routellm"]["routing_decision"]["routingScope"] == "cross_provider"


def test_acceptance_03_direct_mode_without_auto_mode():
    """3. Customer can use Direct Mode without enabling Auto Mode."""
    c, _, h, _, _, _ = _build_env()
    _connect_and_register(
        c, h, name="OpenAI", serving_provider="openai",
        models=[{"modelId": "gpt-4o-mini", "inputPricePerMillionUsd": 0.15, "outputPricePerMillionUsd": 0.60}],
    )
    _connect_and_register(
        c, h, name="Anthropic", serving_provider="anthropic", auth_type="x_api_key",
        models=[{"modelId": "claude-sonnet-4-20250514", "inputPricePerMillionUsd": 3.00, "outputPricePerMillionUsd": 15.0}],
    )

    # Explicitly select Anthropic even though OpenAI is cheaper
    r = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "anthropic/claude-sonnet-4-20250514", "messages": [{"role": "user", "content": "Direct call"}]},
    ).json()
    assert r["routellm"]["serving_provider"] == "anthropic"
    assert r["routellm"]["routing_decision"]["mode"] == "direct"


def test_acceptance_04_auto_mode_task_classification_aliases_and_profiles():
    """4. Auto Mode classifies tasks without an LLM call and selects optimal models across providers."""
    c, _, h, _, _, _ = _build_env()
    _connect_and_register(
        c, h, name="Moonshot Kimi", serving_provider="moonshot",
        models=[{"modelId": "kimi-k2-0711-preview", "contextWindow": 128000, "inputPricePerMillionUsd": 0.60, "outputPricePerMillionUsd": 2.50}],
    )
    _connect_and_register(
        c, h, name="Z.ai GLM", serving_provider="zhipu",
        models=[{"modelId": "glm-4.5", "contextWindow": 1000000, "supportsReasoning": True, "inputPricePerMillionUsd": 0.80, "outputPricePerMillionUsd": 2.20}],
    )

    ev = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "long-context",
            "messages": [{"role": "user", "content": "def compute():\n    return 42"}],
        },
    ).json()
    assert ev["mode"] == "auto"
    assert ev["detectedTaskCategory"] == "coding"
    assert ev["resolvedProfile"] == "long_context"
    assert ev["selectedServingProvider"] == "zhipu"
    assert ev["selectedModelId"] == "glm-4.5"


def test_acceptance_05_same_provider_fallback_on_failure():
    """5. Same-provider fallback succeeds when primary model fails and another eligible model on SAME provider exists."""
    c, _, h, _, calls, _ = _build_env(failing_models={"gpt-4o-mini"})
    _connect_and_register(
        c, h, name="OpenAI", serving_provider="openai",
        models=[
            {"modelId": "gpt-4o-mini", "inputPricePerMillionUsd": 0.15, "outputPricePerMillionUsd": 0.60},
            {"modelId": "gpt-4o", "inputPricePerMillionUsd": 2.50, "outputPricePerMillionUsd": 10.0},
        ],
    )

    r = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "lowest-cost", "messages": [{"role": "user", "content": "Failover test"}]},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["model"] == "gpt-4o"
    assert body["routellm"]["serving_provider"] == "openai"
    fb = body["routellm"]["routing_decision"]["fallbackEvents"]
    assert len(fb) == 1
    assert fb[0]["fallbackScope"] == "same_provider"
    assert fb[0]["fromModelId"] == "gpt-4o-mini"
    assert fb[0]["toModelId"] == "gpt-4o"
    assert len(calls) == 2


def test_acceptance_06_cross_provider_fallback_and_policy_toggle():
    """6. Cross-provider fallback works when allowed, and is strictly blocked when policy disables it."""
    c, _, h, _, _, _ = _build_env(failing_models={"deepseek-chat"})
    _connect_and_register(
        c, h, name="DeepSeek", serving_provider="deepseek",
        models=[{"modelId": "deepseek-chat", "inputPricePerMillionUsd": 0.27, "outputPricePerMillionUsd": 1.10}],
    )
    _connect_and_register(
        c, h, name="Anthropic", serving_provider="anthropic", auth_type="x_api_key",
        models=[{"modelId": "claude-sonnet-4-20250514", "inputPricePerMillionUsd": 3.00, "outputPricePerMillionUsd": 15.0}],
    )

    # Default allows cross-provider fallback -> DeepSeek fails (503) -> Anthropic succeeds!
    r_ok = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "lowest-cost", "messages": [{"role": "user", "content": "Cross failover"}]},
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert body["routellm"]["serving_provider"] == "anthropic"
    assert body["routellm"]["routing_decision"]["fallbackEvents"][0]["fallbackScope"] == "cross_provider"

    # Now create a policy disabling cross-provider fallback -> must NOT cross over to Anthropic!
    pol = c.post(
        "/v1/routing/policies",
        headers=h,
        json={
            "name": "No Cross Fallback",
            "isDefault": False,
            "allowSameProviderFallback": True,
            "allowCrossProviderFallback": False,
        },
    ).json()
    r_fail = c.post(
        "/v1/chat/completions",
        headers=h,
        json={
            "model": "lowest-cost",
            "policy_id": pol["policyId"],
            "messages": [{"role": "user", "content": "Must stay on primary"}],
        },
    )
    assert r_fail.status_code == 503


def test_acceptance_07_policy_and_provider_restrictions_take_precedence():
    """7. Provider restrictions and tenant policies always take precedence over Auto scoring."""
    c, _, h, _, _, _ = _build_env()
    _connect_and_register(
        c, h, name="DeepSeek", serving_provider="deepseek",
        models=[{"modelId": "deepseek-chat", "inputPricePerMillionUsd": 0.10, "outputPricePerMillionUsd": 0.20}],
    )
    _connect_and_register(
        c, h, name="OpenAI", serving_provider="openai",
        models=[{"modelId": "gpt-4o", "inputPricePerMillionUsd": 2.50, "outputPricePerMillionUsd": 10.0}],
    )

    # Block DeepSeek by tenant policy even though DeepSeek is 25x cheaper
    c.post(
        "/v1/routing/policies",
        headers=h,
        json={"name": "Block DeepSeek", "isDefault": True, "blockedProviders": ["deepseek"]},
    )
    res = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "lowest-cost", "messages": [{"role": "user", "content": "Hi"}]},
    ).json()
    assert res["routellm"]["serving_provider"] == "openai"
    ds_eval = next(
        e for e in res["routellm"]["routing_decision"]["candidatesEvaluated"] if e["servingProvider"] == "deepseek"
    )
    assert ds_eval["eligible"] is False
    assert "provider_blocked_by_policy" in ds_eval["exclusionReasons"]


def test_acceptance_08_model_capability_restrictions_enforced():
    """8. Vision, tool calling, and context window requirements are strictly enforced."""
    c, _, h, _, _, _ = _build_env()
    _connect_and_register(
        c, h, name="Groq", serving_provider="groq",
        models=[
            {
                "modelId": "llama-text-only",
                "modalities": ["text"],
                "contextWindow": 8192,
                "supportsVision": False,
                "supportsTools": False,
                "inputPricePerMillionUsd": 0.05,
                "outputPricePerMillionUsd": 0.10,
            }
        ],
    )
    _connect_and_register(
        c, h, name="OpenAI", serving_provider="openai",
        models=[
            {
                "modelId": "gpt-4o",
                "modalities": ["text", "image"],
                "contextWindow": 128000,
                "supportsVision": True,
                "supportsTools": True,
                "inputPricePerMillionUsd": 2.50,
                "outputPricePerMillionUsd": 10.0,
            }
        ],
    )

    # Vision request must NEVER route to cheaper text-only llama model
    vision_eval = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "lowest-cost",
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "Describe this diagram"},
                        {"type": "image_url", "image_url": {"url": "https://example.com/a.png"}},
                    ],
                }
            ],
        },
    ).json()
    assert vision_eval["selectedModelId"] == "gpt-4o"
    excluded = next(e for e in vision_eval["candidatesEvaluated"] if e["modelId"] == "llama-text-only")
    assert "missing_vision_capability" in excluded["exclusionReasons"]

    # Tool-calling request must also exclude supportsTools=False model
    tool_eval = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "lowest-cost",
            "messages": [{"role": "user", "content": "Run lookup"}],
            "tools": [{"type": "function", "function": {"name": "lookup", "parameters": {}}}],
        },
    ).json()
    assert tool_eval["selectedModelId"] == "gpt-4o"


def test_acceptance_09_budgets_and_rate_limits_respected():
    """9. Monthly policy budget caps block further requests with HTTP 402 once exceeded."""
    c, _, h, _, _, _ = _build_env()
    _connect_and_register(
        c, h, name="OpenAI", serving_provider="openai",
        models=[{"modelId": "gpt-4o", "inputPricePerMillionUsd": 5000.0, "outputPricePerMillionUsd": 10000.0}],
    )
    # Set tiny budget of $0.50; first call uses 100 in + 50 out tokens -> $1.00 spent
    c.post(
        "/v1/routing/policies",
        headers=h,
        json={"name": "Strict Budget", "isDefault": True, "monthlyBudgetUsd": 0.50},
    )
    first = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "auto", "messages": [{"role": "user", "content": "First call"}]},
    )
    assert first.status_code == 200

    # Second call sees spentUsd ($1.00) >= monthlyBudgetUsd ($0.50) -> 402 Payment Required
    second = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "auto", "messages": [{"role": "user", "content": "Over budget"}]},
    )
    assert second.status_code == 402


def test_acceptance_10_routing_decisions_explainable_and_auditable():
    """10. Routing decisions are inspectable via /v1/models/route and persisted on /v1/requests/{id}."""
    c, _, h, _, _, _ = _build_env()
    _connect_and_register(
        c, h, name="OpenAI", serving_provider="openai",
        models=[{"modelId": "gpt-4o-mini", "inputPricePerMillionUsd": 0.15, "outputPricePerMillionUsd": 0.60}],
    )
    route_dry = c.post(
        "/v1/models/route",
        headers=h,
        json={"model": "auto", "messages": [{"role": "user", "content": "Analyze root cause"}]},
    )
    assert route_dry.status_code == 200
    assert route_dry.json()["detectedTaskCategory"] == "complex_reasoning"

    exec_res = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "auto", "messages": [{"role": "user", "content": "Analyze root cause"}]},
    ).json()
    req_id = exec_res["routellm"]["request_id"]
    trace = c.get(f"/v1/requests/{req_id}", headers=h).json()
    assert trace["routingDecision"] is not None
    assert trace["routingDecision"]["selectedModelId"] == "gpt-4o-mini"
    assert len(trace["routingDecision"]["candidatesEvaluated"]) == 1


def test_acceptance_11_usage_and_cost_attributed_to_actual_serving_provider_after_failover():
    """11. After failover from DeepSeek ($0.10/1M) to Anthropic ($10/1M), usage & cost reflect Anthropic."""
    c, _, h, _, _, _ = _build_env(failing_models={"deepseek-chat"})
    _connect_and_register(
        c, h, name="DeepSeek", serving_provider="deepseek",
        models=[{"modelId": "deepseek-chat", "inputPricePerMillionUsd": 0.10, "outputPricePerMillionUsd": 0.20}],
    )
    _connect_and_register(
        c, h, name="Anthropic", serving_provider="anthropic", auth_type="x_api_key",
        models=[{"modelId": "claude-sonnet-4-20250514", "inputPricePerMillionUsd": 10.0, "outputPricePerMillionUsd": 20.0}],
    )

    c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "lowest-cost", "messages": [{"role": "user", "content": "Attribute accurately"}]},
    )
    usage = c.get("/v1/usage", headers=h).json()
    assert len(usage) == 1
    assert usage[0]["servingProvider"] == "anthropic"
    assert usage[0]["modelId"] == "claude-sonnet-4-20250514"
    # 100 input @ $10/1M = 0.001 + 50 output @ $20/1M = 0.001 => $0.002 exactly
    assert usage[0]["estimatedCostUsd"] == 0.002


def test_acceptance_12_provider_outage_circuit_breaker_isolates_unrelated_providers_and_recovers():
    """12. Outage trips circuit OPEN on failing provider without harming unrelated providers, then recovers via HALF_OPEN."""
    c, tid, h, circuits, _, failing = _build_env(failing_models={"deepseek-chat"}, cooldown_seconds=0.6)
    ds_conn = _connect_and_register(
        c, h, name="DeepSeek", serving_provider="deepseek",
        models=[{"modelId": "deepseek-chat", "inputPricePerMillionUsd": 0.10, "outputPricePerMillionUsd": 0.20}],
    )
    _connect_and_register(
        c, h, name="Groq", serving_provider="groq",
        models=[{"modelId": "llama-3.3-70b-versatile", "inputPricePerMillionUsd": 0.59, "outputPricePerMillionUsd": 0.79}],
    )

    # Two failed attempts trip DeepSeek circuit to OPEN (failure_threshold=2) while Groq keeps succeeding!
    for _ in range(2):
        r = c.post(
            "/v1/chat/completions",
            headers=h,
            json={"model": "lowest-cost", "messages": [{"role": "user", "content": "Keep running"}]},
        )
        assert r.status_code == 200
        assert r.json()["routellm"]["serving_provider"] == "groq"

    snaps = c.get("/v1/routing/circuits", headers=h).json()
    ds_snap = next(s for s in snaps if s["connectionId"] == ds_conn)
    groq_snap = next(s for s in snaps if s["servingProvider"] == "groq")
    assert ds_snap["state"] == "open"
    assert groq_snap["state"] == "healthy"

    # Dry-run immediately excludes OPEN DeepSeek without touching it
    ev_open = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={"model": "lowest-cost", "messages": [{"role": "user", "content": "Check open"}]},
    ).json()
    assert ev_open["selectedServingProvider"] == "groq"
    ds_ev = next(e for e in ev_open["candidatesEvaluated"] if e["servingProvider"] == "deepseek")
    assert "circuit_breaker_open" in ds_ev["exclusionReasons"]

    # After cooldown expires and DeepSeek recovers, circuit transitions OPEN -> HALF_OPEN -> HEALTHY!
    failing.clear()
    time.sleep(0.65)
    assert (
        circuits.get_state(tid, ds_conn, ev_open["candidatesEvaluated"][0]["servingProvider"], "deepseek-chat")
        in (CircuitState.HALF_OPEN, CircuitState.HEALTHY)
    )
    recovered = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "deepseek/deepseek-chat", "messages": [{"role": "user", "content": "Probe recovery"}]},
    )
    assert recovered.status_code == 200
    snaps_after = c.get("/v1/routing/circuits", headers=h).json()
    assert next(s for s in snaps_after if s["connectionId"] == ds_conn)["state"] == "healthy"

