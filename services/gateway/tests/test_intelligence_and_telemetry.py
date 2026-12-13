"""Automated tests for Phase 6 Telemetry, Phase 7 Marketplace, and Phase 8 Compare / Benchmarks / Evals / Promotions / Private Conversations."""

from __future__ import annotations

import json
from typing import Any, Dict

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository

USERS = {
    "tok-alice": {"uid": "intel_alice", "email": "alice@chancetek.com", "name": "Alice"},
    "tok-bob": {"uid": "intel_bob", "email": "bob@chancetek.com", "name": "Bob"},
}


def verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def _mock_transport(request: httpx.Request) -> httpx.Response:
    if request.url.path.endswith("/chat/completions") or request.url.path.endswith("/messages"):
        body = json.loads(request.content.decode())
        model = body.get("model", "")
        if "anthropic" in request.url.host:
            return httpx.Response(
                200,
                json={
                    "id": "msg-ant",
                    "model": model,
                    "content": [{"type": "text", "text": '{"status": "ok", "answer": 42}'}],
                    "stop_reason": "end_turn",
                    "usage": {"input_tokens": 20, "output_tokens": 12},
                },
            )
        # OpenAI mock returns non-JSON on "bad-model" and valid JSON on "gpt-4o-mini"
        content = "not valid json" if model == "gpt-weak" else '{"status": "ok", "answer": 42}'
        return httpx.Response(
            200,
            json={
                "id": "cmpl-oa",
                "model": model,
                "choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 20, "completion_tokens": 12, "total_tokens": 32},
            },
        )
    return httpx.Response(200, json={"data": []})


def _setup():
    repo = InMemoryRouteLLMRepository()
    app = create_app(
        repository=repo,
        token_verifier=verifier,
        secret_store=LocalEncryptedSecretStore("intel-secret"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(_mock_transport)),
        settings=Settings(ROUTELLM_ENV="test", FIREBASE_PROJECT_ID="routellm221", ROUTELLM_API_KEY_PEPPER="intel-pep"),
    )
    c = TestClient(app)
    ta = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-alice"}).json()["personalTenant"]["tenantId"]
    tb = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-bob"}).json()["personalTenant"]["tenantId"]
    ha = {"Authorization": "Bearer tok-alice", "X-Tenant-Id": ta}
    hb = {"Authorization": "Bearer tok-bob", "X-Tenant-Id": tb}

    oa_id = c.post(
        "/v1/providers", headers=ha, json={"name": "OpenAI", "servingProvider": "openai", "apiKey": "sk-oa-1"}
    ).json()["connectionId"]
    ant_id = c.post(
        "/v1/providers",
        headers=ha,
        json={"name": "Anthropic", "servingProvider": "anthropic", "authType": "x_api_key", "apiKey": "sk-ant-1"},
    ).json()["connectionId"]

    e_mini = c.post(
        "/v1/models/manual",
        headers=ha,
        json={
            "connectionId": oa_id,
            "modelId": "gpt-4o-mini",
            "contextWindow": 128000,
            "supportsTools": True,
            "supportsVision": True,
            "inputPricePerMillionUsd": 1000.0,
            "outputPricePerMillionUsd": 2000.0,
        },
    ).json()
    c.post(
        "/v1/models/manual",
        headers=ha,
        json={"connectionId": oa_id, "modelId": "gpt-weak", "inputPricePerMillionUsd": 0.1, "outputPricePerMillionUsd": 0.1},
    )
    c.post(
        "/v1/models/manual",
        headers=ha,
        json={
            "connectionId": ant_id,
            "modelId": "claude-sonnet-4-20250514",
            "contextWindow": 200000,
            "supportsTools": True,
            "supportsReasoning": True,
            "inputPricePerMillionUsd": 3.0,
            "outputPricePerMillionUsd": 15.0,
        },
    )
    return c, ta, tb, ha, hb, e_mini["entryId"]


def test_phase6_telemetry_phase7_marketplace_and_phase8_compare_eval_promotion():
    c, ta, tb, ha, hb, mini_entry_id = _setup()

    # 1. Compare Mode executes concurrently, persists in Firestore, and isolates from Tenant B
    cmp = c.post(
        "/v1/compare",
        headers=ha,
        json={
            "title": "JSON Accuracy Arena",
            "models": ["openai/gpt-4o-mini", "anthropic/claude-sonnet-4-20250514"],
            "prompt": "Return status ok JSON",
            "maxConcurrency": 2,
        },
    )
    assert cmp.status_code == 201
    cmp_body = cmp.json()
    assert len(cmp_body["results"]) == 2
    assert all(r["status"] == "succeeded" for r in cmp_body["results"])
    assert cmp_body["totalEstimatedCostUsd"] > 0

    # Budget protection: maxBudgetUsd=0.0 skips execution cleanly without overspending
    cmp_budget = c.post(
        "/v1/compare",
        headers=ha,
        json={
            "title": "Zero Budget Guard",
            "models": ["openai/gpt-4o-mini", "anthropic/claude-sonnet-4-20250514"],
            "prompt": "Should skip",
            "maxConcurrency": 1,
            "maxBudgetUsd": 0.0,
        },
    ).json()
    assert all(r["status"] == "skipped_budget" for r in cmp_budget["results"])

    # Cross-tenant Compare isolation
    assert c.get(f"/v1/compare/{cmp_body['comparisonId']}", headers=hb).status_code == 404
    assert c.get("/v1/compare", headers=hb).json() == []

    # 2. Benchmarks & Deterministic Evaluations + Human Review + Regression Delta
    bench = c.post(
        "/v1/benchmarks",
        headers=ha,
        json={
            "name": "Strict JSON Suite",
            "domain": "extraction",
            "cases": [
                {
                    "caseId": "json_1",
                    "prompt": "Return JSON with status and answer",
                    "expectedContains": ["ok"],
                    "requireValidJson": True,
                    "requiredJsonKeys": ["status", "answer"],
                    "maxLatencyMs": 5000,
                }
            ],
        },
    )
    assert bench.status_code == 201
    bench_id = bench.json()["benchmarkId"]

    ev1 = c.post(
        "/v1/evaluations/run",
        headers=ha,
        json={
            "benchmarkId": bench_id,
            "models": ["openai/gpt-4o-mini", "openai/gpt-weak"],
        },
    )
    assert ev1.status_code == 201
    ev1_body = ev1.json()
    sc_good = next(s for s in ev1_body["scorecards"] if s["requestedModel"] == "openai/gpt-4o-mini")
    sc_weak = next(s for s in ev1_body["scorecards"] if s["requestedModel"] == "openai/gpt-weak")
    assert sc_good["avgScore"] == 1.0
    assert sc_good["passRate"] == 1.0
    assert sc_weak["avgScore"] < 1.0
    assert sc_weak["passRate"] == 0.0

    # Regression check against baseline evaluation
    ev2 = c.post(
        "/v1/evaluations/run",
        headers=ha,
        json={
            "benchmarkId": bench_id,
            "models": ["openai/gpt-4o-mini"],
            "baselineEvaluationId": ev1_body["evaluationId"],
        },
    ).json()
    assert ev2["scorecards"][0]["regressionDelta"] == 0.0

    # Human review recorded
    reviewed = c.post(
        f"/v1/evaluations/{ev1_body['evaluationId']}/human-review",
        headers=ha,
        json={"humanScore": 0.95, "notes": "Verified schema adherence", "verdict": "approved"},
    )
    assert reviewed.status_code == 200
    assert reviewed.json()["evaluationMethod"] == "human_reviewed"

    # 3. Model Promotion Controls: blocks weak model below threshold, allows passing model, approve + rollback
    blocked_promo = c.post(
        "/v1/promotions",
        headers=ha,
        json={
            "name": "Bad Rollout",
            "candidateModel": "openai/gpt-weak",
            "baselineModel": "openai/gpt-4o-mini",
            "evaluationId": ev1_body["evaluationId"],
            "minEvalScore": 0.85,
            "stage": "shadow",
        },
    )
    assert blocked_promo.status_code == 400

    promo = c.post(
        "/v1/promotions",
        headers=ha,
        json={
            "name": "Canary GPT-4o-mini",
            "candidateModel": "openai/gpt-4o-mini",
            "baselineModel": "anthropic/claude-sonnet-4-20250514",
            "evaluationId": ev1_body["evaluationId"],
            "minEvalScore": 0.90,
            "stage": "canary",
            "canaryPercentage": 15,
        },
    )
    assert promo.status_code == 201
    promo_id = promo.json()["promotionId"]
    assert promo.json()["canaryPercentage"] == 15

    approved = c.post(f"/v1/promotions/{promo_id}/approve", headers=ha).json()
    assert approved["stage"] == "promoted" and approved["canaryPercentage"] == 100

    rolled = c.post(f"/v1/promotions/{promo_id}/rollback", headers=ha).json()
    assert rolled["stage"] == "rolled_back" and rolled["canaryPercentage"] == 0

    # 4. Phase 6 Real Firestore Telemetry & Phase 7 Marketplace Enrichment
    tel = c.get("/v1/telemetry/providers", headers=ha).json()
    assert len(tel) >= 2
    assert all(t["sampleCount"] >= 1 for t in tel)

    mkt_reasoning = c.get("/v1/marketplace/models?supports_reasoning=true", headers=ha).json()
    assert len(mkt_reasoning) == 1
    assert mkt_reasoning[0]["modelFamily"] == "claude"

    detail = c.get(f"/v1/marketplace/models/{mini_entry_id}", headers=ha).json()
    assert detail["telemetry"] is not None
    assert detail["telemetry"]["sampleCount"] >= 2
    assert detail["evalRunsCount"] == 2
    assert detail["avgEvalScore"] == 1.0


def test_phase8_private_playground_conversations_isolated_even_within_same_org():
    c, _, _, ha, hb, _ = _setup()

    # Alice creates a shared Organization and invites Bob as developer
    org_id = c.post(
        "/v1/tenants/organizations",
        headers={"Authorization": "Bearer tok-alice"},
        json={"name": "Shared Org"},
    ).json()["tenantId"]
    ha_org = {"Authorization": "Bearer tok-alice", "X-Tenant-Id": org_id}
    hb_org = {"Authorization": "Bearer tok-bob", "X-Tenant-Id": org_id}

    c.post(
        "/v1/tenants/current/members",
        headers=ha_org,
        json={"uid": "intel_bob", "email": "bob@chancetek.com", "role": "developer"},
    )

    # Alice saves a private Playground conversation
    conv = c.post(
        "/v1/conversations",
        headers=ha_org,
        json={
            "title": "CEO Strategy Scratchpad",
            "mode": "auto",
            "modelOrAlias": "reasoning",
            "messages": [{"role": "user", "content": "Confidential planning notes"}],
        },
    )
    assert conv.status_code == 201
    conv_id = conv.json()["conversationId"]

    # Bob (developer in SAME org) MUST NOT see or fetch Alice's private Playground conversation
    assert c.get("/v1/conversations", headers=hb_org).json() == []
    assert c.get(f"/v1/conversations/{conv_id}", headers=hb_org).status_code == 404
    assert c.delete(f"/v1/conversations/{conv_id}", headers=hb_org).status_code == 404

    # Alice sees and can delete her own conversation
    assert len(c.get("/v1/conversations", headers=ha_org).json()) == 1
    assert c.delete(f"/v1/conversations/{conv_id}", headers=ha_org).status_code == 204

