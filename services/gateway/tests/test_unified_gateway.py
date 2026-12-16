"""End-to-end tests for Unified AI Gateway (/v1/chat/completions, /v1/responses, /v1/embeddings, SSE streaming, isolation & metering)."""

from __future__ import annotations

import json
from typing import Any, Dict

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository

MOCK_USERS: Dict[str, Dict[str, Any]] = {
    "tok-alice": {"uid": "alice_gw", "email": "alice@chancetek.com", "name": "Alice"},
    "tok-bob": {"uid": "bob_gw", "email": "bob@external.dev", "name": "Bob"},
}


def fake_verifier(token: str) -> Dict[str, Any]:
    if token not in MOCK_USERS:
        raise ValueError("Invalid token")
    return MOCK_USERS[token]


def _upstream_router(request: httpx.Request) -> httpx.Response:
    host = request.url.host
    path = request.url.path

    # OpenAI mock
    if host == "api.openai.com":
        if path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "gpt-4o-mini"}, {"id": "text-embedding-3-small"}]})
        if path.endswith("/embeddings"):
            return httpx.Response(
                200,
                json={
                    "model": "text-embedding-3-small",
                    "data": [{"embedding": [0.25, 0.5, 0.75]}],
                    "usage": {"prompt_tokens": 6, "total_tokens": 6},
                },
            )
        if path.endswith("/chat/completions"):
            body = json.loads(request.content.decode())
            if body.get("stream"):
                sse = (
                    'data: {"choices":[{"delta":{"content":"Streamed "}}]}\n\n'
                    'data: {"choices":[{"delta":{"content":"OpenAI"},"finish_reason":"stop"}]}\n\n'
                    'data: {"choices":[],"usage":{"prompt_tokens":8,"completion_tokens":4,"total_tokens":12}}\n\n'
                    "data: [DONE]\n\n"
                )
                return httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"})
            return httpx.Response(
                200,
                json={
                    "id": "cmpl-openai-1",
                    "model": "gpt-4o-mini",
                    "choices": [{"message": {"role": "assistant", "content": "Hello from OpenAI"}, "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
                },
            )

    # Anthropic native mock
    if host == "api.anthropic.com":
        if path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "claude-sonnet-4-20250514"}]})
        if path.endswith("/messages"):
            body = json.loads(request.content.decode())
            if body.get("stream"):
                sse = (
                    'data: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n'
                    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Claude SSE"}}\n\n'
                    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}\n\n'
                    'data: {"type":"message_stop"}\n\n'
                )
                return httpx.Response(200, text=sse)
            return httpx.Response(
                200,
                json={
                    "id": "msg-ant-1",
                    "model": "claude-sonnet-4-20250514",
                    "content": [{"type": "text", "text": "Hello from Claude"}],
                    "stop_reason": "end_turn",
                    "usage": {"input_tokens": 11, "output_tokens": 6},
                },
            )

    # Together Llama HF-path mock
    if host == "api.together.ai":
        if path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "meta-llama/Llama-3.3-70B-Instruct-Turbo"}]})
        if path.endswith("/chat/completions"):
            return httpx.Response(
                200,
                json={
                    "id": "cmpl-tog-1",
                    "model": "meta-llama/Llama-3.3-70B-Instruct-Turbo",
                    "choices": [{"message": {"role": "assistant", "content": "Hello from Together Llama"}, "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 9, "completion_tokens": 7, "total_tokens": 16},
                },
            )

    return httpx.Response(404, text="not found")


def hdr(token: str, tenant_id: str | None = None) -> Dict[str, str]:
    out = {"Authorization": f"Bearer {token}"}
    if tenant_id:
        out["X-Tenant-Id"] = tenant_id
    return out


@pytest.fixture()
def gateway_env():
    repo = InMemoryRouteLLMRepository()
    secrets = LocalEncryptedSecretStore("gw-test-key")
    factory = ProviderAdapterFactory(transport=httpx.MockTransport(_upstream_router))
    settings = Settings(ROUTELLM_ENV="test", FIREBASE_PROJECT_ID="routellm221", ROUTELLM_API_KEY_PEPPER="gw-pepper")
    app = create_app(
        repository=repo,
        token_verifier=fake_verifier,
        secret_store=secrets,
        adapter_factory=factory,
        settings=settings,
    )
    client = TestClient(app)

    alice_tenant = client.post("/v1/tenants/bootstrap", headers=hdr("tok-alice")).json()["personalTenant"]["tenantId"]
    bob_tenant = client.post("/v1/tenants/bootstrap", headers=hdr("tok-bob")).json()["personalTenant"]["tenantId"]

    # Connect OpenAI, Anthropic, Together for Alice
    oa = client.post(
        "/v1/providers",
        headers=hdr("tok-alice", alice_tenant),
        json={"name": "OpenAI", "servingProvider": "openai", "apiKey": "sk-oa-test"},
    ).json()
    ant = client.post(
        "/v1/providers",
        headers=hdr("tok-alice", alice_tenant),
        json={"name": "Anthropic", "servingProvider": "anthropic", "authType": "x_api_key", "apiKey": "sk-ant-test"},
    ).json()
    tog = client.post(
        "/v1/providers",
        headers=hdr("tok-alice", alice_tenant),
        json={"name": "Together", "servingProvider": "together", "apiKey": "sk-tog-test"},
    ).json()

    for c in (oa, ant, tog):
        client.post(f"/v1/providers/{c['connectionId']}/discover", headers=hdr("tok-alice", alice_tenant))

    # Add verified admin pricing on OpenAI gpt-4o-mini ONLY to prove verified vs unknown cost
    models = client.get("/v1/models", headers=hdr("tok-alice", alice_tenant)).json()
    gpt_entry = next(m for m in models if m["modelId"] == "gpt-4o-mini")
    client.patch(
        f"/v1/models/{gpt_entry['entryId']}",
        headers=hdr("tok-alice", alice_tenant),
        json={"inputPricePerMillionUsd": 0.15, "outputPricePerMillionUsd": 0.60},
    )

    alice_key = client.post(
        "/v1/api-keys",
        headers=hdr("tok-alice", alice_tenant),
        json={"label": "Full Key", "scopes": ["gateway:invoke"]},
    ).json()["secretKey"]

    alice_restricted_key = client.post(
        "/v1/api-keys",
        headers=hdr("tok-alice", alice_tenant),
        json={
            "label": "OpenAI Only Key",
            "scopes": ["gateway:invoke"],
            "allowedProviders": ["openai"],
        },
    ).json()["secretKey"]

    bob_key = client.post(
        "/v1/api-keys",
        headers=hdr("tok-bob", bob_tenant),
        json={"label": "Bob Key", "scopes": ["gateway:invoke"]},
    ).json()["secretKey"]

    return {
        "client": client,
        "alice_tenant": alice_tenant,
        "bob_tenant": bob_tenant,
        "alice_key": alice_key,
        "alice_restricted_key": alice_restricted_key,
        "bob_key": bob_key,
    }


def test_unified_chat_responses_embeddings_sse_and_hf_paths(gateway_env):
    c: TestClient = gateway_env["client"]
    akey: str = gateway_env["alice_key"]

    # 1. OpenAI chat completion via API key with verified cost calculation
    r_oa = c.post(
        "/v1/chat/completions",
        headers=hdr(akey),
        json={"model": "openai/gpt-4o-mini", "messages": [{"role": "user", "content": "Hi"}]},
    )
    assert r_oa.status_code == 200
    body_oa = r_oa.json()
    assert body_oa["choices"][0]["message"]["content"] == "Hello from OpenAI"
    assert body_oa["routellm"]["serving_provider"] == "openai"
    assert body_oa["routellm"]["estimated_cost_usd"] is not None
    assert body_oa["routellm"]["pricing_provenance"] == "admin_verified"
    req_id_oa = body_oa["routellm"]["request_id"]

    # 2. Anthropic native translation via same unified endpoint (provider-documented pricing)
    r_ant = c.post(
        "/v1/chat/completions",
        headers=hdr(akey),
        json={
            "model": "anthropic/claude-sonnet-4-20250514",
            "messages": [{"role": "user", "content": "Hi Claude"}],
        },
    )
    assert r_ant.status_code == 200
    body_ant = r_ant.json()
    assert body_ant["choices"][0]["message"]["content"] == "Hello from Claude"
    assert body_ant["routellm"]["serving_provider"] == "anthropic"
    assert body_ant["routellm"]["model_family"] == "claude"
    assert body_ant["routellm"]["estimated_cost_usd"] is not None
    assert body_ant["routellm"]["estimated_cost_usd"] > 0
    assert body_ant["routellm"]["pricing_provenance"] == "provider_documented"

    # 3. Together HuggingFace-style model ID preserved without prefix mangling (third-party host -> unknown pricing)
    r_tog = c.post(
        "/v1/chat/completions",
        headers=hdr(akey),
        json={
            "model": "meta-llama/Llama-3.3-70B-Instruct-Turbo",
            "messages": [{"role": "user", "content": "Hi Llama"}],
        },
    )
    assert r_tog.status_code == 200
    assert r_tog.json()["choices"][0]["message"]["content"] == "Hello from Together Llama"
    assert r_tog.json()["routellm"]["serving_provider"] == "together"
    assert r_tog.json()["routellm"]["model_family"] == "llama"
    assert r_tog.json()["routellm"]["estimated_cost_usd"] is None
    assert r_tog.json()["routellm"]["pricing_provenance"] == "unknown"

    # 4. Normalized SSE streaming across native Anthropic Messages API
    with c.stream(
        "POST",
        "/v1/chat/completions",
        headers=hdr(akey),
        json={
            "model": "anthropic/claude-sonnet-4-20250514",
            "stream": True,
            "messages": [{"role": "user", "content": "Stream"}],
        },
    ) as stream_res:
        assert stream_res.status_code == 200
        assert "text/event-stream" in stream_res.headers["content-type"]
        raw_sse = "".join(stream_res.iter_text())
    assert "Claude SSE" in raw_sse
    assert "data: [DONE]" in raw_sse

    # 5. /v1/responses endpoint
    r_resp = c.post(
        "/v1/responses",
        headers=hdr(akey),
        json={"model": "openai/gpt-4o-mini", "input": "Quick answer", "instructions": "Be brief"},
    )
    assert r_resp.status_code == 200
    assert r_resp.json()["output_text"] == "Hello from OpenAI"

    # 6. /v1/embeddings endpoint
    r_emb = c.post(
        "/v1/embeddings",
        headers=hdr(akey),
        json={"model": "openai/text-embedding-3-small", "input": "embed me", "dimensions": 3},
    )
    assert r_emb.status_code == 200
    assert r_emb.json()["data"][0]["embedding"] == [0.25, 0.5, 0.75]

    # 7. Request trace & Firestore usage metering reflected in /v1/overview
    trace = c.get(f"/v1/requests/{req_id_oa}", headers=hdr(akey))
    assert trace.status_code == 200
    assert trace.json()["status"] == "succeeded"

    usage = c.get("/v1/usage", headers=hdr(akey)).json()
    assert len(usage) == 6

    overview = c.get("/v1/overview", headers=hdr("tok-alice", gateway_env["alice_tenant"])).json()
    assert overview["totalRequests"] == 6
    assert overview["totalTokens"] > 0
    assert overview["successRate"] == 1.0


def test_gateway_api_key_restrictions_and_cross_tenant_isolation(gateway_env):
    c: TestClient = gateway_env["client"]
    restricted_key = gateway_env["alice_restricted_key"]
    bob_key = gateway_env["bob_key"]
    alice_tenant = gateway_env["alice_tenant"]

    # Restricted OpenAI-only key blocked from invoking Anthropic
    denied = c.post(
        "/v1/chat/completions",
        headers=hdr(restricted_key),
        json={
            "model": "anthropic/claude-sonnet-4-20250514",
            "messages": [{"role": "user", "content": "Sneak into Claude"}],
        },
    )
    assert denied.status_code == 403

    # Restricted key sees ONLY OpenAI models in /v1/models
    models_visible = c.get("/v1/models", headers=hdr(restricted_key)).json()
    assert all(m["servingProvider"] == "openai" for m in models_visible)

    # Alice creates a request; Bob CANNOT inspect it or spoof X-Tenant-Id with Bob's API key
    ok = c.post(
        "/v1/chat/completions",
        headers=hdr(restricted_key),
        json={"model": "openai/gpt-4o-mini", "messages": [{"role": "user", "content": "Private"}]},
    ).json()
    alice_req_id = ok["routellm"]["request_id"]

    # Bob's API key cannot spoof Alice's X-Tenant-Id
    assert c.post(
        "/v1/chat/completions",
        headers=hdr(bob_key, alice_tenant),
        json={"model": "openai/gpt-4o-mini", "messages": [{"role": "user", "content": "Hijack"}]},
    ).status_code == 403

    # Bob's API key has no providers in Bob's tenant -> 400 (never falls back to Alice's providers!)
    assert c.post(
        "/v1/chat/completions",
        headers=hdr(bob_key),
        json={"model": "openai/gpt-4o-mini", "messages": [{"role": "user", "content": "Leak?"}]},
    ).status_code == 400

    # Bob cannot inspect Alice's request trace or usage
    assert c.get(f"/v1/requests/{alice_req_id}", headers=hdr(bob_key)).status_code == 404
    assert c.get("/v1/usage", headers=hdr(bob_key)).json() == []


def test_responses_sse_streaming_vision_and_json_format(gateway_env):
    c: TestClient = gateway_env["client"]
    akey = gateway_env["alice_key"]

    # 1. /v1/responses SSE streaming emits OpenAI Responses API events (response.output_text.delta + response.completed)
    with c.stream(
        "POST",
        "/v1/responses",
        headers=hdr(akey),
        json={
            "model": "anthropic/claude-sonnet-4-20250514",
            "stream": True,
            "instructions": "Be helpful.",
            "input": "Stream via Responses API",
        },
    ) as stream_res:
        assert stream_res.status_code == 200
        assert "text/event-stream" in stream_res.headers["content-type"]
        raw_sse = "".join(stream_res.iter_text())
    assert "event: response.created" in raw_sse
    assert "event: response.output_text.delta" in raw_sse
    assert "Claude SSE" in raw_sse
    assert "event: response.completed" in raw_sse

    # 2. /v1/responses Vision input_image + text.format JSON mode translation
    r_json_vis = c.post(
        "/v1/responses",
        headers=hdr(akey),
        json={
            "model": "openai/gpt-4o-mini",
            "instructions": "Return JSON describing the screenshot.",
            "text": {"format": {"type": "json_object"}},
            "input": [
                {
                    "role": "user",
                    "content": [
                        {"type": "input_text", "text": "Inspect this JSON payload"},
                        {
                            "type": "input_image",
                            "image_url": "data:image/jpeg;base64,ZmFrZQ==",
                            "detail": "high",
                        },
                    ],
                }
            ],
        },
    )
    assert r_json_vis.status_code == 200, r_json_vis.text
    body = r_json_vis.json()
    assert body["output_text"] == "Hello from OpenAI"
    assert "image" in body["routellm"]["routing_decision"]["requiredModalities"]
    assert body["routellm"]["routing_decision"]["requiresStructuredOutputs"] is True


