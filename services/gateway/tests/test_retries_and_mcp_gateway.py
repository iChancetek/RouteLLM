"""Tests for automatic transient retries and the governed Central MCP Tool Gateway."""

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
from app.routing.circuit_breaker import CircuitBreakerRegistry

USERS = {
    "tok-a": {"uid": "uid_mcp_a", "email": "alice@chancetek.com"},
    "tok-b": {"uid": "uid_mcp_b", "email": "bob@other.example"},
}


def _verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def test_automatic_retry_recovers_transient_rate_limit_on_single_deployment():
    """Single deployment hitting transient HTTP 429 automatically retries and succeeds transparently."""
    attempts = {"count": 0}

    def transport_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/chat/completions"):
            attempts["count"] += 1
            if attempts["count"] == 1:
                return httpx.Response(429, text="Rate limit hit transiently")
            return httpx.Response(
                200,
                json={
                    "id": "cmpl-recovered",
                    "model": "gpt-4o-mini",
                    "choices": [
                        {
                            "message": {"role": "assistant", "content": "Recovered after automatic retry!"},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 20, "completion_tokens": 10, "total_tokens": 30},
                },
            )
        return httpx.Response(200, json={"data": []})

    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("retry-test-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(ROUTELLM_ENV="test", FIREBASE_PROJECT_ID="routellm221", ROUTELLM_API_KEY_PEPPER="rp"),
    )
    c = TestClient(app)
    tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-a"}).json()["personalTenant"]["tenantId"]
    h = {"Authorization": "Bearer tok-a", "X-Tenant-Id": tid}

    cid = c.post(
        "/v1/providers",
        headers=h,
        json={"name": "OpenAI Sole", "servingProvider": "openai", "apiKey": "rllm_test_retry_key"},
    ).json()["connectionId"]
    c.post(
        "/v1/models/manual",
        headers=h,
        json={"connectionId": cid, "modelId": "gpt-4o-mini", "inputPricePerMillionUsd": 0.15, "outputPricePerMillionUsd": 0.60},
    )

    res = c.post(
        "/v1/chat/completions",
        headers=h,
        json={"model": "openai/gpt-4o-mini", "messages": [{"role": "user", "content": "Hello"}]},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert attempts["count"] == 2
    assert body["choices"][0]["message"]["content"] == "Recovered after automatic retry!"
    assert "1 retry" in body["routellm"]["routing_decision"]["pipelineStages"][3]["summary"]


def test_central_mcp_gateway_virtual_keys_allowlists_and_tenant_isolation(monkeypatch):
    """Verify MCP registration, secret masking, tools/list discovery, virtual-key tool invocation, allowlists & cross-tenant isolation."""
    received_headers: Dict[str, str] = {}

    class _MockAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url: str, headers: Dict[str, str] | None = None, json: Dict[str, Any] | None = None):
            if headers:
                received_headers.update(headers)
            method = (json or {}).get("method")
            if method == "tools/list":
                return httpx.Response(
                    200,
                    request=httpx.Request("POST", url),
                    json={
                        "jsonrpc": "2.0",
                        "id": (json or {}).get("id"),
                        "result": {
                            "tools": [
                                {"name": "search_crm", "description": "Search CRM accounts"},
                                {"name": "delete_database", "description": "Dangerous destructive tool"},
                            ]
                        },
                    },
                )
            if method == "tools/call":
                params = (json or {}).get("params") or {}
                return httpx.Response(
                    200,
                    request=httpx.Request("POST", url),
                    json={
                        "jsonrpc": "2.0",
                        "id": (json or {}).get("id"),
                        "result": {"tool": params.get("name"), "matches": ["ChanceTEK LLC"]},
                    },
                )
            return httpx.Response(400, request=httpx.Request("POST", url), json={"error": "unknown"})

    import app.api.v1.mcp as mcp_mod

    monkeypatch.setattr(mcp_mod.httpx, "AsyncClient", _MockAsyncClient)

    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("mcp-test-vault"),
        settings=Settings(ROUTELLM_ENV="test", FIREBASE_PROJECT_ID="routellm221", ROUTELLM_API_KEY_PEPPER="mp"),
    )
    c = TestClient(app)

    tid_a = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-a"}).json()["personalTenant"]["tenantId"]
    tid_b = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-b"}).json()["personalTenant"]["tenantId"]
    ha = {"Authorization": "Bearer tok-a", "X-Tenant-Id": tid_a}
    hb = {"Authorization": "Bearer tok-b", "X-Tenant-Id": tid_b}

    # 1. Alice registers a governed MCP server behind RouteLLM (only `search_crm` allowed, secret masked)
    reg = c.post(
        "/v1/mcp/servers",
        headers=ha,
        json={
            "name": "Internal CRM MCP",
            "endpointUrl": "https://crm-mcp.internal.chancetek.com/rpc",
            "apiKey": "rllm_mcp_secret_token_9876",
            "allowedTools": ["search_crm"],
            "allowedAgentIds": ["agent_sales_1"],
            "rateLimitRpm": 30,
        },
    )
    assert reg.status_code == 201, reg.text
    srv = reg.json()
    server_id = srv["serverId"]
    assert "9876" in srv["maskedKey"]
    assert "rllm_mcp_secret_token_9876" not in json.dumps(srv)

    # 2. Discover tools via MCP JSON-RPC `tools/list`
    disc = c.post(f"/v1/mcp/servers/{server_id}/discover", headers=ha)
    assert disc.status_code == 200, disc.text
    tool_names = [t["name"] for t in disc.json()["discoveredTools"]]
    assert tool_names == ["search_crm", "delete_database"]

    # 3. Mint a virtual API key for Alice's agent and invoke allowed MCP tool through central gateway
    vkey = c.post(
        "/v1/api-keys",
        headers=ha,
        json={"label": "Agent Virtual Key", "scopes": ["gateway:invoke", "models:read"]},
    ).json()["secretKey"]
    kh = {"Authorization": f"Bearer {vkey}"}

    inv_ok = c.post(
        f"/v1/mcp/servers/{server_id}/invoke",
        headers=kh,
        json={"toolName": "search_crm", "arguments": {"q": "ChanceTEK"}, "agentId": "agent_sales_1"},
    )
    assert inv_ok.status_code == 200, inv_ok.text
    assert inv_ok.json()["status"] == "succeeded"
    assert inv_ok.json()["result"]["matches"] == ["ChanceTEK LLC"]
    assert received_headers.get("Authorization") == "Bearer rllm_mcp_secret_token_9876"

    # 4. Disallowed tool (`delete_database`) -> 403 Forbidden
    inv_denied_tool = c.post(
        f"/v1/mcp/servers/{server_id}/invoke",
        headers=kh,
        json={"toolName": "delete_database", "arguments": {}, "agentId": "agent_sales_1"},
    )
    assert inv_denied_tool.status_code == 403

    # 5. Unauthorized agent -> 403 Forbidden
    inv_denied_agent = c.post(
        f"/v1/mcp/servers/{server_id}/invoke",
        headers=kh,
        json={"toolName": "search_crm", "arguments": {}, "agentId": "rogue_agent"},
    )
    assert inv_denied_agent.status_code == 403

    # 6. Strict cross-tenant isolation: Bob cannot see or invoke Alice's MCP server
    assert c.get("/v1/mcp/servers", headers=hb).json() == []
    assert c.post(
        f"/v1/mcp/servers/{server_id}/invoke",
        headers=hb,
        json={"toolName": "search_crm", "arguments": {}, "agentId": "agent_sales_1"},
    ).status_code == 404

