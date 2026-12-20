"""Enterprise Loop 6-8 tests: API key expiration/rotation/deletion, platform auto-attribution, request listing, and economical OpenAI selection."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any, Dict, List

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.domain.models import utc_now
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

USERS = {
    "tok-alice": {"uid": "uid_ent_alice", "email": "alice@chancetek.com"},
    "tok-bob": {"uid": "uid_ent_bob", "email": "bob@other.example"},
}


def _verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def test_api_key_expiration_rotation_deletion_and_cross_tenant_isolation():
    repo = InMemoryRouteLLMRepository()
    app = create_app(
        repository=repo,
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("ent-key-vault"),
        adapter_factory=ProviderAdapterFactory(),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="ent-pepper"),
    )

    with TestClient(app) as c:
        alice_tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-alice"}).json()[
            "personalTenant"
        ]["tenantId"]
        bob_tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-bob"}).json()[
            "personalTenant"
        ]["tenantId"]
        ha = {"Authorization": "Bearer tok-alice", "X-Tenant-Id": alice_tid}
        hb = {"Authorization": "Bearer tok-bob", "X-Tenant-Id": bob_tid}

        # 1. Create keys with 1d, 30d, 90d, and never expiration
        for days in (1, 30, 90, None):
            payload: Dict[str, Any] = {"label": f"Key-{days}", "allowedProviders": []}
            if days is not None:
                payload["expiresInDays"] = days
            r = c.post("/v1/api-keys", headers=ha, json=payload)
            assert r.status_code == 201, r.text
            meta = r.json()["metadata"]
            if days is None:
                assert meta["expiresAt"] is None
            else:
                assert meta["expiresAt"] is not None

        # 2. Create key for rotation & verify introspect increments requestCount
        created = c.post(
            "/v1/api-keys",
            headers=ha,
            json={"label": "Prod Platform Key", "allowedProviders": [], "expiresInDays": 30},
        ).json()
        old_key_id = created["metadata"]["keyId"]
        old_secret = created["secretKey"]

        intro1 = c.get("/v1/api-keys/introspect", headers={"Authorization": f"Bearer {old_secret}"})
        assert intro1.status_code == 200

        # Active key cannot be deleted before revocation
        del_active = c.delete(f"/v1/api-keys/{old_key_id}", headers=ha)
        assert del_active.status_code == 400

        # Bob cannot rotate or delete Alice's key
        assert c.post(f"/v1/api-keys/{old_key_id}/rotate", headers=hb).status_code == 404
        assert c.delete(f"/v1/api-keys/{old_key_id}", headers=hb).status_code == 404

        # 3. Rotate key with immediate invalidation
        rot = c.post(
            f"/v1/api-keys/{old_key_id}/rotate",
            headers=ha,
            json={"expiresInDays": 90, "invalidatePreviousImmediately": True},
        )
        assert rot.status_code == 201, rot.text
        new_secret = rot.json()["secretKey"]
        new_meta = rot.json()["metadata"]
        assert new_meta["rotatedFromKeyId"] == old_key_id
        assert len(new_meta["rotationHistory"]) == 1

        # Old key immediately rejected, new key accepted
        assert (
            c.get("/v1/api-keys/introspect", headers={"Authorization": f"Bearer {old_secret}"}).status_code
            == 401
        )
        assert (
            c.get("/v1/api-keys/introspect", headers={"Authorization": f"Bearer {new_secret}"}).status_code
            == 200
        )

        # Now revoked old key can be permanently deleted
        assert c.delete(f"/v1/api-keys/{old_key_id}", headers=ha).status_code == 204
        listed = c.get("/v1/api-keys", headers=ha).json()
        assert all(k["keyId"] != old_key_id for k in listed)

        # 4. Expired key is automatically rejected
        exp_created = c.post(
            "/v1/api-keys",
            headers=ha,
            json={"label": "Expiring Key", "allowedProviders": [], "expiresInDays": 1},
        ).json()
        exp_id = exp_created["metadata"]["keyId"]
        exp_secret = exp_created["secretKey"]
        repo.api_keys[alice_tid][exp_id]["expiresAt"] = utc_now() - timedelta(minutes=5)
        assert (
            c.get("/v1/api-keys/introspect", headers={"Authorization": f"Bearer {exp_secret}"}).status_code
            == 401
        )
        # Expired key can be deleted directly
        assert c.delete(f"/v1/api-keys/{exp_id}", headers=ha).status_code == 204


def test_economical_openai_selection_and_multiple_platform_request_attribution():
    invoked: List[str] = []

    def transport_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "gpt-5-nano"},
                        {"id": "gpt-4o-mini"},
                        {"id": "gpt-4o"},
                        {"id": "o3"},
                    ]
                },
            )
        if request.url.path.endswith("/chat/completions"):
            body = json.loads(request.content.decode("utf-8"))
            invoked.append(body["model"])
            return httpx.Response(
                200,
                json={
                    "id": "cmpl-ent",
                    "model": body["model"],
                    "choices": [
                        {
                            "message": {"role": "assistant", "content": "Processed cleanly."},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 25, "completion_tokens": 12, "total_tokens": 37},
                },
            )
        return httpx.Response(200, json={"data": []})

    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("ent-route-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="ent-route-pepper"),
    )

    with TestClient(app) as c:
        tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-alice"}).json()[
            "personalTenant"
        ]["tenantId"]
        bob_tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-bob"}).json()[
            "personalTenant"
        ]["tenantId"]
        ha = {"Authorization": "Bearer tok-alice", "X-Tenant-Id": tid}
        hb = {"Authorization": "Bearer tok-bob", "X-Tenant-Id": bob_tid}

        # Register multiple independent connected platforms, each with its own dedicated AI provider key
        p1 = c.post(
            "/v1/applications",
            headers=ha,
            json={"name": "ichancetek.com Copilot", "defaultRoutingProfile": "balanced"},
        ).json()
        p2 = c.post(
            "/v1/applications",
            headers=ha,
            json={"name": "EliteBooks Finance", "defaultRoutingProfile": "lowest_cost"},
        ).json()

        conn_p1 = c.post(
            "/v1/providers",
            headers=ha,
            json={
                "name": "ichancetek OpenAI",
                "servingProvider": "openai",
                "applicationId": p1["applicationId"],
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-test-openai-p1",
            },
        ).json()["connectionId"]
        c.post(f"/v1/providers/{conn_p1}/discover", headers=ha)

        conn_p2 = c.post(
            "/v1/providers",
            headers=ha,
            json={
                "name": "EliteBooks OpenAI",
                "servingProvider": "openai",
                "applicationId": p2["applicationId"],
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-test-openai-p2",
            },
        ).json()["connectionId"]
        c.post(f"/v1/providers/{conn_p2}/discover", headers=ha)

        k1 = c.post(
            "/v1/api-keys",
            headers=ha,
            json={"label": "iChanceTEK Key", "applicationIds": [p1["applicationId"]], "allowedProviders": []},
        ).json()["secretKey"]
        k2 = c.post(
            "/v1/api-keys",
            headers=ha,
            json={"label": "EliteBooks Key", "applicationIds": [p2["applicationId"]], "allowedProviders": []},
        ).json()["secretKey"]

        # Simple classification -> must pick an economical model (gpt-5-nano / gpt-4o-mini), NOT o3
        r_simple = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {k1}"},
            json={
                "model": "auto",
                "messages": [{"role": "user", "content": "Classify this sentiment: Great service!"}],
            },
        )
        assert r_simple.status_code == 200, r_simple.text
        assert invoked[-1] in ("gpt-5-nano", "gpt-4o-mini")

        # Complex mathematics/reasoning -> must pick reasoning model (o3)
        r_complex = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {k2}"},
            json={
                "model": "auto",
                "routing_profile": "reasoning",
                "messages": [
                    {
                        "role": "user",
                        "content": "Prove step-by-step the theorem on eigenvalue convergence for this matrix.",
                    }
                ],
            },
        )
        assert r_complex.status_code == 200, r_complex.text
        assert invoked[-1] == "o3"

        # List full persisted request records -> verifies auto platform attribution & isolation
        reqs_a = c.get("/v1/requests", headers=ha).json()
        assert len(reqs_a) == 2
        app_ids = {r["applicationId"] for r in reqs_a}
        assert p1["applicationId"] in app_ids
        assert p2["applicationId"] in app_ids

        # Cross-tenant isolation: Bob sees zero of Alice's requests or platforms
        assert c.get("/v1/requests", headers=hb).json() == []
        assert c.get("/v1/applications", headers=hb).json() == []


def test_responses_api_flat_tools_vision_and_healthy_connection_priority(monkeypatch):
    """External Copilots (like ichancetek.com) calling /v1/responses with flat tools + input_image
    must succeed and always prefer healthy connections over unhealthy duplicates."""
    from app.domain.providers import CanonicalResponse, CanonicalUsage, ModelFamily
    from app.providers.openai_compat import OpenAICompatibleAdapter

    repo = InMemoryRouteLLMRepository()
    app = create_app(
        repository=repo,
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("ent-resp-vault"),
        adapter_factory=ProviderAdapterFactory(),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="ent-resp-pepper"),
    )

    with TestClient(app) as c:
        alice_tid = c.post(
            "/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-alice"}
        ).json()["personalTenant"]["tenantId"]
        ha = {"Authorization": "Bearer tok-alice", "X-Tenant-Id": alice_tid}
        used_conn_ids: List[str] = []

        # Create an unhealthy OpenAI connection first (same priority 100) AND a healthy one second
        bad_conn = c.post(
            "/v1/providers",
            headers=ha,
            json={
                "name": "OpenAI Broken",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-bad-key",
                "priority": 100,
            },
        ).json()
        good_conn = c.post(
            "/v1/providers",
            headers=ha,
            json={
                "name": "OpenAI Healthy",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-good-key",
                "priority": 100,
            },
        ).json()

        # Mark first connection unhealthy, second healthy
        repo.update_provider_connection(
            alice_tid, "uid_ent_alice", bad_conn["connectionId"], {"health_status": "unhealthy"}
        )
        repo.update_provider_connection(
            alice_tid, "uid_ent_alice", good_conn["connectionId"], {"health_status": "healthy"}
        )

        async def fake_invoke(self, connection, secret, request):
            used_conn_ids.append(connection.connection_id)
            return CanonicalResponse(
                id="resp_ok",
                model=request.model,
                serving_provider=connection.serving_provider,
                model_family=ModelFamily.OPENAI,
                content="Responses API OK",
                usage=CanonicalUsage(input_tokens=45, output_tokens=15, total_tokens=60),
                latency_ms=110.0,
            )

        monkeypatch.setattr(OpenAICompatibleAdapter, "invoke", fake_invoke)

        # Call /v1/responses with flat Responses API tool definition + input_image + explicit model
        resp = c.post(
            "/v1/responses",
            headers=ha,
            json={
                "model": "gpt-5.4-mini",
                "instructions": "Be concise.",
                "input": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "input_text", "text": "Inspect this screenshot"},
                            {"type": "input_image", "image_url": "data:image/png;base64,AAAA"},
                        ],
                    }
                ],
                "tools": [
                    {
                        "type": "function",
                        "name": "search_platform_knowledge",
                        "description": "Search RouteLLM knowledge",
                        "parameters": {"type": "object", "properties": {"q": {"type": "string"}}},
                    }
                ],
            },
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["output_text"] == "Responses API OK"
        # Must route to the HEALTHY connection, not the unhealthy duplicate!
        assert used_conn_ids == [good_conn["connectionId"]]
        # And must automatically compute provider-documented cost for gpt-5.4-mini (45 in / 15 out)
        assert data["routellm"]["estimated_cost_usd"] is not None
        assert data["routellm"]["estimated_cost_usd"] > 0
        assert data["routellm"]["pricing_provenance"] == "provider_documented"

        # Overview metrics must immediately show non-zero estimatedCostUsd
        ov = c.get("/v1/overview", headers=ha).json()
        assert ov["estimatedCostUsd"] > 0


def test_documented_pricing_and_historical_cost_reconciliation():
    """Verify official documented rates for OpenAI/Anthropic/Gemini/DeepSeek,
    strict UNKNOWN for self-hosted/third-party, and automatic historical record reconciliation."""
    from app.domain.gateway import RequestExecutionRecord, UsageMeteringRecord
    from app.domain.providers import CanonicalUsage, MetadataProvenance, ModelFamily, ServingProvider
    from app.providers.pricing import compute_documented_cost_usd

    cost_4o, prov_4o = compute_documented_cost_usd(
        ServingProvider.OPENAI,
        "gpt-4o-mini-2024-07-18",
        CanonicalUsage(input_tokens=4000, output_tokens=2000, total_tokens=6000),
    )
    assert prov_4o == MetadataProvenance.PROVIDER_DOCUMENTED
    assert cost_4o == round((4000 / 1_000_000) * 0.15 + (2000 / 1_000_000) * 0.60, 8)

    cost_chat_latest, prov_cl = compute_documented_cost_usd(
        ServingProvider.OPENAI,
        "chat-latest",
        CanonicalUsage(input_tokens=1000, output_tokens=500, total_tokens=1500),
    )
    assert prov_cl == MetadataProvenance.PROVIDER_DOCUMENTED
    assert cost_chat_latest is not None and cost_chat_latest > 0

    cost_vllm, prov_vllm = compute_documented_cost_usd(
        ServingProvider.SELF_HOSTED_VLLM,
        "meta-llama/Llama-3.3-70B-Instruct",
        CanonicalUsage(input_tokens=1000, output_tokens=500, total_tokens=1500),
    )
    assert cost_vllm is None
    assert prov_vllm == MetadataProvenance.UNKNOWN

    # Historical usage record stored with estimatedCostUsd=None reconciles on read
    repo = InMemoryRouteLLMRepository()
    req_rec = RequestExecutionRecord(
        requestId="req_hist_1",
        tenantId="t_hist",
        endpoint="/v1/chat/completions",
        authMode="api_key",
        requestedModel="openai/chat-latest",
        resolvedModelId="chat-latest",
        connectionId="conn_1",
        servingProvider=ServingProvider.OPENAI,
        modelFamily=ModelFamily.OPENAI,
        inputTokens=2000,
        outputTokens=1000,
        totalTokens=3000,
        estimatedCostUsd=None,
    )
    usage_rec = UsageMeteringRecord(
        usageId="req_hist_1",
        requestId="req_hist_1",
        tenantId="t_hist",
        connectionId="conn_1",
        servingProvider=ServingProvider.OPENAI,
        modelId="chat-latest",
        modelFamily=ModelFamily.OPENAI,
        inputTokens=2000,
        outputTokens=1000,
        totalTokens=3000,
        estimatedCostUsd=None,
    )
    repo.record_gateway_execution("t_hist", req_rec, usage_rec)
    reconciled_usage = repo.list_usage_records("t_hist")
    assert reconciled_usage[0].estimated_cost_usd is not None
    assert reconciled_usage[0].estimated_cost_usd > 0
    assert reconciled_usage[0].pricing_provenance == MetadataProvenance.PROVIDER_DOCUMENTED

    # Extended commercial models (gpt-6.1-terra, realtime, claude-sonnet-4.5) & zero-token failed call -> 0.0
    cost_gpt6, prov_gpt6 = compute_documented_cost_usd(
        ServingProvider.OPENAI,
        "gpt-6.1-terra",
        CanonicalUsage(input_tokens=1000, output_tokens=500, total_tokens=1500),
    )
    assert prov_gpt6 == MetadataProvenance.PROVIDER_DOCUMENTED
    assert cost_gpt6 == round((1000 / 1_000_000) * 2.50 + (500 / 1_000_000) * 15.00, 8)

    cost_rt, prov_rt = compute_documented_cost_usd(
        ServingProvider.OPENAI,
        "gpt-realtime-2.1-mini",
        CanonicalUsage(input_tokens=1000, output_tokens=1000, total_tokens=2000),
    )
    assert prov_rt == MetadataProvenance.PROVIDER_DOCUMENTED
    assert cost_rt is not None and cost_rt > 0

    zero_req = RequestExecutionRecord(
        requestId="req_zero_1",
        tenantId="t_hist",
        endpoint="/v1/chat/completions",
        authMode="api_key",
        requestedModel="openai/gpt-4o",
        resolvedModelId="gpt-4o",
        connectionId="conn_1",
        servingProvider=ServingProvider.OPENAI,
        modelFamily=ModelFamily.OPENAI,
        inputTokens=0,
        outputTokens=0,
        totalTokens=0,
        estimatedCostUsd=None,
        status="failed",
    )
    zero_usage = UsageMeteringRecord(
        usageId="req_zero_1",
        requestId="req_zero_1",
        tenantId="t_hist",
        connectionId="conn_1",
        servingProvider=ServingProvider.OPENAI,
        modelId="gpt-4o",
        modelFamily=ModelFamily.OPENAI,
        inputTokens=0,
        outputTokens=0,
        totalTokens=0,
        estimatedCostUsd=None,
        status="failed",
    )
    repo.record_gateway_execution("t_hist", zero_req, zero_usage)
    zero_reconciled = next(u for u in repo.list_usage_records("t_hist") if u.request_id == "req_zero_1")
    assert zero_reconciled.estimated_cost_usd == 0.0




