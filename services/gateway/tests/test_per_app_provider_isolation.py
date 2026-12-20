"""Strict per-application AI provider API key isolation tests.

Guarantees:
1. Each application uses ONLY its own dedicated AI provider API keys (OpenAI, Claude, Gemini, etc.).
2. Applications NEVER share provider API keys with other applications or borrow unassigned workspace keys.
3. Cross-application `provider_connection_id` access is rejected with 403 Forbidden.
4. Model listing (`/v1/models`) is strictly scoped to each application's dedicated connections.
5. Reassigning a legacy unassigned key via `PATCH /v1/providers/{id}` binds both the connection and its models exclusively to the target app.
"""

from __future__ import annotations

import json
from typing import Any, Dict, List, Tuple

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

USERS = {
    "tok-owner": {"uid": "uid_iso_owner", "email": "owner@chancetek.com"},
}


def _verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def test_strict_per_application_provider_api_key_isolation():
    invocations: List[Tuple[str, str, str]] = []  # (url, auth_header, model)

    def transport_handler(request: httpx.Request) -> httpx.Response:
        auth_val = (
            request.headers.get("authorization")
            or request.headers.get("x-api-key")
            or ""
        )
        if request.url.path.endswith("/models"):
            if "api.anthropic.com" in str(request.url):
                return httpx.Response(
                    200,
                    json={"data": [{"id": "claude-sonnet-4-6", "display_name": "Claude Sonnet 4.6"}]},
                )
            return httpx.Response(
                200,
                json={"data": [{"id": "gpt-4o-mini"}, {"id": "gpt-4o"}]},
            )
        if request.url.path.endswith("/chat/completions"):
            body = json.loads(request.content.decode("utf-8"))
            invocations.append((str(request.url), auth_val, body["model"]))
            return httpx.Response(
                200,
                json={
                    "id": f"cmpl-{len(invocations)}",
                    "model": body["model"],
                    "choices": [
                        {
                            "message": {"role": "assistant", "content": f"ok:{auth_val}"},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
                },
            )
        if request.url.path.endswith("/messages"):
            body = json.loads(request.content.decode("utf-8"))
            invocations.append((str(request.url), auth_val, body["model"]))
            return httpx.Response(
                200,
                json={
                    "id": f"msg-{len(invocations)}",
                    "model": body["model"],
                    "content": [{"type": "text", "text": f"claude:{auth_val}"}],
                    "stop_reason": "end_turn",
                    "usage": {"input_tokens": 12, "output_tokens": 6},
                },
            )
        return httpx.Response(200, json={"data": []})

    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("per-app-iso-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="per-app-iso-pepper"),
    )

    with TestClient(app) as c:
        tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-owner"}).json()[
            "personalTenant"
        ]["tenantId"]
        h = {"Authorization": "Bearer tok-owner", "X-Tenant-Id": tid}

        # Create 3 distinct applications in the same tenant
        app_a = c.post(
            "/v1/applications",
            headers=h,
            json={"name": "famio.us", "defaultRoutingProfile": "balanced"},
        ).json()
        app_b = c.post(
            "/v1/applications",
            headers=h,
            json={"name": "ichancetek.com", "defaultRoutingProfile": "balanced"},
        ).json()
        app_c = c.post(
            "/v1/applications",
            headers=h,
            json={"name": "elitebooks.us", "defaultRoutingProfile": "balanced"},
        ).json()

        # Connect dedicated keys for App A (OpenAI + Anthropic Claude)
        conn_a_openai = c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "famio OpenAI",
                "servingProvider": "openai",
                "applicationId": app_a["applicationId"],
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-app-a-openai-secret",
                "verifyOnCreate": True,
            },
        )
        assert conn_a_openai.status_code == 201, conn_a_openai.text
        conn_a_openai_id = conn_a_openai.json()["connectionId"]
        assert conn_a_openai.json()["applicationId"] == app_a["applicationId"]
        assert conn_a_openai.json()["applicationName"] == "famio.us"

        conn_a_claude = c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "famio Claude",
                "servingProvider": "anthropic",
                "applicationId": app_a["applicationId"],
                "baseUrl": "https://api.anthropic.com/v1",
                "apiKey": "sk-ant-app-a-claude-secret",
                "verifyOnCreate": True,
            },
        )
        assert conn_a_claude.status_code == 201, conn_a_claude.text

        # Connect dedicated key for App B (OpenAI ONLY — no Claude)
        conn_b_openai = c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "ichancetek OpenAI",
                "servingProvider": "openai",
                "applicationId": app_b["applicationId"],
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-app-b-openai-secret",
                "verifyOnCreate": True,
            },
        )
        assert conn_b_openai.status_code == 201, conn_b_openai.text

        # Connect an unassigned workspace-only key (must NEVER be borrowed by apps)
        conn_workspace = c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "Workspace Playground OpenAI",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-workspace-only-secret",
                "verifyOnCreate": True,
            },
        )
        assert conn_workspace.status_code == 201, conn_workspace.text
        conn_workspace_id = conn_workspace.json()["connectionId"]

        # Issue scoped virtual API keys for App A, App B, and App C
        key_a = c.post(
            "/v1/api-keys",
            headers=h,
            json={"label": "famio key", "applicationIds": [app_a["applicationId"]], "allowedProviders": []},
        ).json()["secretKey"]
        key_b = c.post(
            "/v1/api-keys",
            headers=h,
            json={"label": "ichancetek key", "applicationIds": [app_b["applicationId"]], "allowedProviders": []},
        ).json()["secretKey"]
        key_c = c.post(
            "/v1/api-keys",
            headers=h,
            json={"label": "elitebooks key", "applicationIds": [app_c["applicationId"]], "allowedProviders": []},
        ).json()["secretKey"]

        # 1. App A uses strictly App A's OpenAI key
        r_a = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key_a}"},
            json={"model": "openai/gpt-4o-mini", "messages": [{"role": "user", "content": "hi A"}]},
        )
        assert r_a.status_code == 200, r_a.text
        assert invocations[-1][1] == "Bearer sk-app-a-openai-secret"

        # 1b. App A can also use its own Anthropic Claude key
        r_a_claude = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key_a}"},
            json={
                "model": "anthropic/claude-sonnet-4-6",
                "messages": [{"role": "user", "content": "hi Claude A"}],
            },
        )
        assert r_a_claude.status_code == 200, r_a_claude.text
        assert invocations[-1][1] == "sk-ant-app-a-claude-secret"

        # 2. App B uses strictly App B's OpenAI key — NEVER App A's or Workspace's key
        r_b = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key_b}"},
            json={"model": "auto", "messages": [{"role": "user", "content": "hi B"}]},
        )
        assert r_b.status_code == 200, r_b.text
        assert invocations[-1][1] == "Bearer sk-app-b-openai-secret"

        # 3. App B CANNOT borrow App A's Anthropic Claude key
        r_b_claude = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key_b}"},
            json={
                "model": "anthropic/claude-sonnet-4-6",
                "messages": [{"role": "user", "content": "try borrowing Claude"}],
            },
        )
        assert r_b_claude.status_code in (400, 403)

        # 4. App B explicitly targeting App A's provider_connection_id -> 403 Forbidden
        r_b_hijack = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key_b}"},
            json={
                "model": "openai/gpt-4o-mini",
                "provider_connection_id": conn_a_openai_id,
                "messages": [{"role": "user", "content": "hijack attempt"}],
            },
        )
        assert r_b_hijack.status_code == 403
        assert "isolation" in r_b_hijack.text.lower() or "does not belong" in r_b_hijack.text.lower()

        # 5. App C (no own keys yet) CANNOT borrow App A's, App B's, or Workspace's key
        r_c_none = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key_c}"},
            json={"model": "auto", "messages": [{"role": "user", "content": "hi C"}]},
        )
        assert r_c_none.status_code == 400
        assert "own provider api keys" in r_c_none.text.lower() or "no dedicated ai provider" in r_c_none.text.lower()

        # 6. Model listing is isolated per application
        models_a = c.get("/v1/models", headers={"Authorization": f"Bearer {key_a}"}).json()
        models_b = c.get("/v1/models", headers={"Authorization": f"Bearer {key_b}"}).json()
        assert all(m["applicationId"] == app_a["applicationId"] for m in models_a)
        assert any(m["servingProvider"] == "anthropic" for m in models_a)
        assert all(m["applicationId"] == app_b["applicationId"] for m in models_b)
        assert all(m["servingProvider"] == "openai" for m in models_b)

        # 7. Reassigning the legacy workspace key exclusively to App C enables App C
        reassigned = c.patch(
            f"/v1/providers/{conn_workspace_id}",
            headers=h,
            json={"applicationId": app_c["applicationId"]},
        )
        assert reassigned.status_code == 200, reassigned.text
        assert reassigned.json()["applicationId"] == app_c["applicationId"]

        r_c_ok = c.post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key_c}"},
            json={"model": "auto", "messages": [{"role": "user", "content": "hi C now"}]},
        )
        assert r_c_ok.status_code == 200, r_c_ok.text
        assert invocations[-1][1] == "Bearer sk-workspace-only-secret"

