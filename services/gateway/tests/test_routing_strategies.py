"""Comprehensive tests for the 4-Stage Routing Pipeline and all 4 Routing Strategies:
1. Rule-Based Routing (built-in simple vs complex rules + custom policy routingRules)
2. Predictive / Learned Routing (dynamic complexity-weighted cost vs quality optimization)
3. Cascading Routing (cheap/fast starter -> deterministic quality check -> optional frontier escalation)
4. Reliability & Policy Routing (circuit-breaker outage bypass, round-robin load balancing, PII privacy lock)
"""

from __future__ import annotations

import json
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

USERS = {"tok-strategy": {"uid": "strategy_owner", "email": "owner@chancetek.com"}}


def _verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def _build_env(
    *,
    responder: Optional[Callable[[str, str, Dict[str, Any]], Tuple[int, Dict[str, Any]]]] = None,
):
    calls_log: List[Tuple[str, str]] = []

    def transport_handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        path = request.url.path
        if path.endswith("/chat/completions") or path.endswith("/messages"):
            body = json.loads(request.content.decode())
            model = body.get("model", "")
            calls_log.append((host, model))
            if responder is not None:
                code, payload = responder(host, model, body)
                return httpx.Response(code, json=payload)

            if host == "api.anthropic.com":
                return httpx.Response(
                    200,
                    json={
                        "id": f"msg-{model}",
                        "model": model,
                        "content": [
                            {
                                "type": "text",
                                "text": f"Detailed frontier response from Anthropic {model} with verified architecture and step-by-step analysis.",
                            }
                        ],
                        "stop_reason": "end_turn",
                        "usage": {"input_tokens": 120, "output_tokens": 80},
                    },
                )
            return httpx.Response(
                200,
                json={
                    "id": f"cmpl-{model}",
                    "model": model,
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": f"Complete verified response from {host}/{model} addressing every requirement clearly.",
                            },
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 90, "completion_tokens": 60, "total_tokens": 150},
                },
            )
        return httpx.Response(200, json={"data": []})

    repo = InMemoryRouteLLMRepository()
    circuits = CircuitBreakerRegistry(failure_threshold=2, cooldown_seconds=60.0)
    app = create_app(
        repository=repo,
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("strategy-test-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=circuits,
        settings=Settings(
            ROUTELLM_ENV="test",
            FIREBASE_PROJECT_ID="routellm221",
            ROUTELLM_API_KEY_PEPPER="strategy-pepper",
        ),
    )
    client = TestClient(app)
    tid = client.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-strategy"}).json()[
        "personalTenant"
    ]["tenantId"]
    h = {"Authorization": "Bearer tok-strategy", "X-Tenant-Id": tid}
    return client, tid, h, circuits, calls_log


def _connect(
    client: TestClient,
    h: Dict[str, str],
    *,
    name: str,
    serving_provider: str,
    models: List[Dict[str, Any]],
    base_url: Optional[str] = None,
    auth_type: str = "bearer",
    priority: int = 100,
) -> str:
    payload: Dict[str, Any] = {
        "name": name,
        "servingProvider": serving_provider,
        "authType": auth_type,
        "apiKey": f"rllm_test_cred_{serving_provider}_{name.replace(' ', '_').lower()}",
        "priority": priority,
        "region": "us",
    }
    if base_url:
        payload["baseUrl"] = base_url
    res = client.post("/v1/providers", headers=h, json=payload)
    assert res.status_code == 201, res.text
    cid = res.json()["connectionId"]
    for m in models:
        mres = client.post("/v1/models/manual", headers=h, json={"connectionId": cid, **m})
        assert mres.status_code == 201, mres.text
    return cid


def _setup_tier_models(client: TestClient, h: Dict[str, str]) -> Tuple[str, str]:
    """Register a cheap/fast model on OpenAI and a high-capability frontier model on Anthropic."""
    cid_fast = _connect(
        client,
        h,
        name="OpenAI Fast Tier",
        serving_provider="openai",
        models=[
            {
                "modelId": "gpt-4o-mini",
                "inputPricePerMillionUsd": 0.15,
                "outputPricePerMillionUsd": 0.60,
                "contextWindow": 128000,
                "supportsTools": True,
                "supportsStructuredOutputs": True,
                "supportsReasoning": False,
            }
        ],
    )
    cid_frontier = _connect(
        client,
        h,
        name="Anthropic Frontier",
        serving_provider="anthropic",
        models=[
            {
                "modelId": "claude-3-7-sonnet",
                "inputPricePerMillionUsd": 3.00,
                "outputPricePerMillionUsd": 15.00,
                "contextWindow": 200000,
                "supportsTools": True,
                "supportsStructuredOutputs": True,
                "supportsReasoning": True,
            }
        ],
    )
    return cid_fast, cid_frontier


def test_stage2_prompt_analysis_and_4stage_pipeline():
    """Verify Stage 2 PromptAnalysis extracts intent, complexity, length, domain, latency, and PII signals."""
    c, _, h, _, _ = _build_env()
    _setup_tier_models(c, h)

    # 1. Simple classification prompt
    res_simple = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "auto",
            "routingStrategy": "predictive",
            "messages": [{"role": "user", "content": "Classify the sentiment of this review: Great product!"}],
        },
    )
    assert res_simple.status_code == 200, res_simple.text
    d1 = res_simple.json()
    pa1 = d1["promptAnalysis"]
    assert pa1["intent"] == "classification"
    assert pa1["complexityTier"] == "simple"
    assert pa1["latencyNeed"] == "ultra_low"
    assert pa1["dataSensitivity"] == "public"
    assert pa1["promptLengthChars"] > 10
    assert len(d1["pipelineStages"]) == 4
    assert [s["stage"] for s in d1["pipelineStages"]] == [1, 2, 3, 4]

    # 2. Complex coding + sensitive PII prompt
    res_pii = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "auto",
            "routingStrategy": "predictive",
            "messages": [
                {
                    "role": "user",
                    "content": "Debug this Python function handling customer SSN 123-45-6789 and email alice@example.com for distributed lock contention.",
                }
            ],
        },
    )
    assert res_pii.status_code == 200, res_pii.text
    pa2 = res_pii.json()["promptAnalysis"]
    assert pa2["intent"] == "coding"
    assert pa2["complexityTier"] == "complex"
    assert pa2["domain"] == "software_engineering"
    assert pa2["dataSensitivity"] == "sensitive_pii"
    assert "ssn" in pa2["detectedPiiCategories"]
    assert "email" in pa2["detectedPiiCategories"]


def test_strategy_rule_based_builtin_and_custom_rules():
    """Rule-based routing sends simple classification -> fast small model, complex coding -> frontier, and honors custom rules."""
    c, _, h, _, _ = _build_env()
    _setup_tier_models(c, h)

    # Built-in rule: simple classification -> cheap fast model
    r_simple = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "auto",
            "routingStrategy": "rule_based",
            "messages": [{"role": "user", "content": "Classify this ticket into billing or support."}],
        },
    ).json()
    assert r_simple["strategy"] == "rule_based"
    assert r_simple["matchedRuleName"] == "builtin:simple_task_to_fast_low_cost_model"
    assert r_simple["selectedModelId"] == "gpt-4o-mini"

    # Built-in rule: complex reasoning/coding -> frontier model
    r_complex = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "auto",
            "routingStrategy": "rule_based",
            "messages": [
                {
                    "role": "user",
                    "content": "Write a lock-free Python async circuit breaker class with sliding window telemetry and prove correctness.",
                }
            ],
        },
    ).json()
    assert r_complex["strategy"] == "rule_based"
    assert r_complex["matchedRuleName"] == "builtin:complex_task_to_frontier_model"
    assert r_complex["selectedModelId"] == "claude-3-7-sonnet"

    # Custom policy routingRule pins classification explicitly to claude-3-7-sonnet
    pol = c.post(
        "/v1/routing/policies",
        headers=h,
        json={
            "name": "Custom Pin Rule Policy",
            "defaultStrategy": "rule_based",
            "routingRules": [
                {
                    "name": "pin-classification-to-claude",
                    "matchTasks": ["classification"],
                    "targetModels": ["claude-3-7-sonnet"],
                }
            ],
        },
    ).json()
    r_custom = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "auto",
            "routingStrategy": "rule_based",
            "policyId": pol["policyId"],
            "messages": [{"role": "user", "content": "Classify sentiment: amazing work"}],
        },
    ).json()
    assert r_custom["matchedRuleName"] == "pin-classification-to-claude"
    assert r_custom["selectedModelId"] == "claude-3-7-sonnet"


def test_strategy_predictive_dynamic_cost_vs_quality():
    """Predictive routing dynamically shifts weights based on complexity: simple -> fast/cheap, complex -> frontier."""
    c, _, h, _, _ = _build_env()
    _setup_tier_models(c, h)

    r_easy = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "auto",
            "routingStrategy": "predictive",
            "messages": [{"role": "user", "content": "Translate hello to Spanish."}],
        },
    ).json()
    assert r_easy["strategy"] == "predictive"
    assert r_easy["selectedModelId"] == "gpt-4o-mini"

    r_hard = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "auto",
            "routingStrategy": "predictive",
            "messages": [
                {
                    "role": "user",
                    "content": "Prove step-by-step why a distributed Raft consensus algorithm requires a majority quorum and analyze split-brain failure modes.",
                }
            ],
        },
    ).json()
    assert r_hard["strategy"] == "predictive"
    assert r_hard["selectedModelId"] == "claude-3-7-sonnet"


def test_strategy_cascading_pass_without_escalation_and_escalate_on_weak_answer():
    """Cascading tries cheap/fast model first; stops if strong, escalates to frontier if uncertain/weak."""
    weak_mode = {"active": False}

    def responder(host: str, model: str, body: Dict[str, Any]):
        if host == "api.openai.com" and model == "gpt-4o-mini":
            if weak_mode["active"]:
                # Uncertain + truncated response should fail quality check and trigger cascade escalation
                return 200, {
                    "id": "cmpl-weak",
                    "model": model,
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "I am not sure how to solve this.",
                            },
                            "finish_reason": "length",
                        }
                    ],
                    "usage": {"prompt_tokens": 80, "completion_tokens": 12, "total_tokens": 92},
                }
            return 200, {
                "id": "cmpl-strong",
                "model": model,
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "```python\ndef add(a: int, b: int) -> int:\n    return a + b\n```\nThis handles integer addition cleanly in O(1) time.",
                        },
                        "finish_reason": "stop",
                    }
                ],
                "usage": {"prompt_tokens": 80, "completion_tokens": 45, "total_tokens": 125},
            }
        # Frontier escalation target on Anthropic
        return 200, {
            "id": "msg-frontier",
            "model": model,
            "content": [
                {
                    "type": "text",
                    "text": "```python\nasync def distributed_mutex():\n    return True\n```\nComplete verified frontier solution from Claude 3.7 Sonnet.",
                }
            ],
            "stop_reason": "end_turn",
            "usage": {"input_tokens": 100, "output_tokens": 90},
        }

    c, _, h, _, calls = _build_env(responder=responder)
    _setup_tier_models(c, h)

    # Case A: Strong cheap answer -> NO escalation (single upstream call!)
    weak_mode["active"] = False
    r_ok = c.post(
        "/v1/chat/completions",
        headers=h,
        json={
            "model": "auto",
            "routing_strategy": "cascading",
            "messages": [{"role": "user", "content": "Write a Python function to add two integers."}],
        },
    )
    assert r_ok.status_code == 200, r_ok.text
    body_ok = r_ok.json()
    assert body_ok["model"] == "gpt-4o-mini"
    assert len(calls) == 1
    casc_ok = body_ok["routellm"]["routing_decision"]["cascadeEvents"]
    assert len(casc_ok) == 1
    assert casc_ok[0]["escalated"] is False
    assert casc_ok[0]["qualityPassed"] is True

    # Case B: Weak/uncertain + truncated cheap answer -> AUTOMATIC ESCALATION to Claude 3.7 Sonnet!
    calls.clear()
    weak_mode["active"] = True
    r_esc = c.post(
        "/v1/chat/completions",
        headers=h,
        json={
            "model": "auto",
            "routing_strategy": "cascading",
            "messages": [
                {
                    "role": "user",
                    "content": "Implement an async distributed mutex in Python with fencing tokens.",
                }
            ],
        },
    )
    assert r_esc.status_code == 200, r_esc.text
    body_esc = r_esc.json()
    assert body_esc["model"] == "claude-3-7-sonnet"
    assert body_esc["routellm"]["serving_provider"] == "anthropic"
    assert len(calls) == 2
    assert calls[0] == ("api.openai.com", "gpt-4o-mini")
    assert calls[1] == ("api.anthropic.com", "claude-3-7-sonnet")
    casc_esc = body_esc["routellm"]["routing_decision"]["cascadeEvents"]
    assert len(casc_esc) == 1
    assert casc_esc[0]["escalated"] is True
    assert casc_esc[0]["qualityPassed"] is False
    assert casc_esc[0]["initialModelId"] == "gpt-4o-mini"
    assert casc_esc[0]["escalatedToModelId"] == "claude-3-7-sonnet"
    assert len(casc_esc[0]["validationReasons"]) >= 1
    assert body_esc["routellm"]["routing_decision"]["pipelineStages"][3]["status"] == "completed"

    # Also verify /v1/responses supports routing_strategy seamlessly
    weak_mode["active"] = False
    r_resp = c.post(
        "/v1/responses",
        headers=h,
        json={
            "model": "auto",
            "routing_strategy": "cascading",
            "input": "Write a Python function to add two integers.",
        },
    )
    assert r_resp.status_code == 200, r_resp.text
    assert r_resp.json()["routellm"]["routing_decision"]["strategy"] == "cascading"


def test_strategy_reliability_policy_privacy_lock_load_balancing_and_outage_bypass():
    """Reliability & Policy: blocks external providers on sensitive PII, load-balances tied endpoints, and routes around outages."""
    c, _, h, circuits, calls = _build_env()
    _setup_tier_models(c, h)

    # Create Privacy-Locked policy
    pol = c.post(
        "/v1/routing/policies",
        headers=h,
        json={
            "name": "Zero-Leakage Privacy Policy",
            "defaultStrategy": "reliability_policy",
            "blockExternalOnSensitiveData": True,
            "enableLoadBalancing": True,
        },
    ).json()

    # 1. Sensitive PII with NO private endpoint -> 403 Forbidden (external providers blocked!)
    r_blocked = c.post(
        "/v1/routing/evaluate",
        headers=h,
        json={
            "model": "auto",
            "routingStrategy": "reliability_policy",
            "policyId": pol["policyId"],
            "messages": [{"role": "user", "content": "Review patient SSN 999-12-3456 for coverage eligibility."}],
        },
    )
    assert r_blocked.status_code == 403, r_blocked.text
    detail = r_blocked.json()["detail"]
    assert detail["data_sensitivity"] == "sensitive_pii"
    assert any(
        "external_provider_blocked_sensitive_data" in ex["reasons"]
        for ex in detail["excluded_candidates"]
    )

    # 2. Add two private self-hosted vLLM endpoints (same model & priority) -> routes ONLY to private endpoints + round-robins!
    cid_vllm_a = _connect(
        c,
        h,
        name="Private vLLM Cluster A",
        serving_provider="self_hosted_vllm",
        base_url="https://vllm-a.internal.chancetek.local/v1",
        priority=100,
        models=[{"modelId": "llama-3.3-70b-private", "inputPricePerMillionUsd": 0.20, "outputPricePerMillionUsd": 0.20}],
    )
    cid_vllm_b = _connect(
        c,
        h,
        name="Private vLLM Cluster B",
        serving_provider="self_hosted_vllm",
        base_url="https://vllm-b.internal.chancetek.local/v1",
        priority=100,
        models=[{"modelId": "llama-3.3-70b-private", "inputPricePerMillionUsd": 0.20, "outputPricePerMillionUsd": 0.20}],
    )

    selected_conns = []
    for _ in range(4):
        ev = c.post(
            "/v1/routing/evaluate",
            headers=h,
            json={
                "model": "auto",
                "routingStrategy": "reliability_policy",
                "policyId": pol["policyId"],
                "messages": [{"role": "user", "content": "Review patient SSN 999-12-3456 for coverage eligibility."}],
            },
        )
        assert ev.status_code == 200, ev.text
        body = ev.json()
        assert body["selectedServingProvider"] == "self_hosted_vllm"
        selected_conns.append(body["selectedConnectionId"])
        # Verify external commercial models were explicitly excluded
        excluded_ext = [
            cand for cand in body["candidatesEvaluated"]
            if cand["servingProvider"] in ("openai", "anthropic")
        ]
        assert len(excluded_ext) == 2
        assert all("external_provider_blocked_sensitive_data" in cand["exclusionReasons"] for cand in excluded_ext)

    # Round-robin load balancing must distribute traffic across BOTH Cluster A and Cluster B
    assert set(selected_conns) == {cid_vllm_a, cid_vllm_b}
    assert selected_conns[0] != selected_conns[1]

    # 3. Simulate outage on Cluster A (open circuit breaker) -> routes 100% around outage to Cluster B!
    from app.domain.providers import ServingProvider

    tid = h["X-Tenant-Id"]
    circuits.record_failure(tid, cid_vllm_a, ServingProvider.SELF_HOSTED_VLLM, "llama-3.3-70b-private", error_kind="server_error", retryable=True)
    circuits.record_failure(tid, cid_vllm_a, ServingProvider.SELF_HOSTED_VLLM, "llama-3.3-70b-private", error_kind="server_error", retryable=True)

    for _ in range(3):
        ev_outage = c.post(
            "/v1/routing/evaluate",
            headers=h,
            json={
                "model": "auto",
                "routingStrategy": "reliability_policy",
                "policyId": pol["policyId"],
                "messages": [{"role": "user", "content": "Review patient SSN 999-12-3456 for coverage eligibility."}],
            },
        ).json()
        assert ev_outage["selectedConnectionId"] == cid_vllm_b
