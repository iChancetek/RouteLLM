"""Multi-tenant provider credential isolation, Secret Store, RBAC, and multi-host Model Registry tests."""

from __future__ import annotations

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
    "tok-alice": {"uid": "alice_01", "email": "alice@chancetek.com", "name": "Alice"},
    "tok-bob": {"uid": "bob_02", "email": "bob@external.io", "name": "Bob"},
}


def fake_verifier(token: str) -> Dict[str, Any]:
    if token not in MOCK_USERS:
        raise ValueError("Invalid token")
    return MOCK_USERS[token]


def _mock_multi_provider_transport(request: httpx.Request) -> httpx.Response:
    host = request.url.host
    if host == "api.groq.com":
        return httpx.Response(
            200,
            json={"data": [{"id": "llama-3.3-70b-versatile", "context_window": 131072}]},
        )
    if host == "api.together.ai":
        return httpx.Response(
            200,
            json={"data": [{"id": "meta-llama/Llama-3.3-70B-Instruct-Turbo", "context_length": 131072}]},
        )
    if host == "api.moonshot.ai":
        return httpx.Response(200, json={"data": [{"id": "kimi-k2-0711-preview"}]})
    if host == "api.z.ai":
        return httpx.Response(200, json={"data": [{"id": "glm-4.5"}]})
    return httpx.Response(200, json={"data": [{"id": "gpt-4o-mini"}]})


def headers(tok: str, tenant_id: str | None = None) -> Dict[str, str]:
    h = {"Authorization": f"Bearer {tok}"}
    if tenant_id:
        h["X-Tenant-Id"] = tenant_id
    return h


@pytest.fixture()
def env():
    repo = InMemoryRouteLLMRepository()
    secrets = LocalEncryptedSecretStore("unit-test-secret-key")
    factory = ProviderAdapterFactory(transport=httpx.MockTransport(_mock_multi_provider_transport))
    settings = Settings(ROUTELLM_ENV="test", FIREBASE_PROJECT_ID="routellm221")
    app = create_app(
        repository=repo,
        token_verifier=fake_verifier,
        secret_store=secrets,
        adapter_factory=factory,
        settings=settings,
    )
    return TestClient(app), repo, secrets


def test_plaintext_provider_secrets_never_stored_or_leaked_and_rotation_works(env):
    client, repo, secrets = env
    alice_tenant = client.post("/v1/tenants/bootstrap", headers=headers("tok-alice")).json()[
        "personalTenant"
    ]["tenantId"]

    raw_secret = "sk-super-sensitive-openai-key-9988"
    res = client.post(
        "/v1/providers",
        headers=headers("tok-alice", alice_tenant),
        json={"name": "OpenAI Primary", "servingProvider": "openai", "apiKey": raw_secret},
    )
    assert res.status_code == 201
    conn = res.json()
    conn_id = conn["connectionId"]
    assert raw_secret not in str(conn)
    assert conn["maskedKey"] == "••••9988"
    assert conn["secretRef"].startswith("local-vault://")

    # Verify stored Firestore document has ZERO plaintext key
    stored = repo.providers[alice_tenant][conn_id]
    assert raw_secret not in str(stored.model_dump())
    assert secrets.resolve_secret(stored.secret_ref) == raw_secret  # type: ignore[arg-type]

    # Rotate secret
    new_secret = "sk-rotated-openai-key-4455"
    rot = client.post(
        f"/v1/providers/{conn_id}/rotate-secret",
        headers=headers("tok-alice", alice_tenant),
        json={"apiKey": new_secret},
    )
    assert rot.status_code == 200
    assert rot.json()["maskedKey"] == "••••4455"
    assert new_secret not in str(rot.json())
    assert secrets.resolve_secret(rot.json()["secretRef"]) == new_secret


def test_cross_tenant_provider_and_model_isolation_and_rbac(env):
    client, _, _ = env
    alice_tenant = client.post("/v1/tenants/bootstrap", headers=headers("tok-alice")).json()[
        "personalTenant"
    ]["tenantId"]
    bob_tenant = client.post("/v1/tenants/bootstrap", headers=headers("tok-bob")).json()[
        "personalTenant"
    ]["tenantId"]

    # Alice connects Groq + Together + Moonshot Kimi + Z.ai GLM
    groq = client.post(
        "/v1/providers",
        headers=headers("tok-alice", alice_tenant),
        json={"name": "Groq Llama", "servingProvider": "groq", "apiKey": "gsk_123456"},
    ).json()
    together = client.post(
        "/v1/providers",
        headers=headers("tok-alice", alice_tenant),
        json={"name": "Together Llama", "servingProvider": "together", "apiKey": "tog_123456"},
    ).json()
    kimi = client.post(
        "/v1/providers",
        headers=headers("tok-alice", alice_tenant),
        json={"name": "Moonshot Global", "servingProvider": "moonshot", "region": "global", "apiKey": "mk_123456"},
    ).json()
    glm = client.post(
        "/v1/providers",
        headers=headers("tok-alice", alice_tenant),
        json={"name": "Z.ai Intl", "servingProvider": "zhipu", "region": "international", "apiKey": "zk_123456"},
    ).json()

    # Live discovery on all 4 connections
    for c in (groq, together, kimi, glm):
        t_res = client.post(f"/v1/providers/{c['connectionId']}/test", headers=headers("tok-alice", alice_tenant))
        assert t_res.status_code == 200 and t_res.json()["status"] == "healthy"
        d_res = client.post(f"/v1/providers/{c['connectionId']}/discover", headers=headers("tok-alice", alice_tenant))
        assert d_res.status_code == 200 and d_res.json()["discoveredCount"] == 1

    # Multiple endpoints for Llama coexist as distinct route candidates
    llama_models = client.get(
        "/v1/models?model_family=llama", headers=headers("tok-alice", alice_tenant)
    ).json()
    assert len(llama_models) == 2
    hosts = {m["servingProvider"] for m in llama_models}
    assert hosts == {"groq", "together"}
    assert all(m["pricingProvenance"] == "unknown" for m in llama_models)

    # Disabling Groq does not affect Together, Kimi, or GLM
    client.patch(
        f"/v1/providers/{groq['connectionId']}",
        headers=headers("tok-alice", alice_tenant),
        json={"enabled": False},
    )
    overview = client.get("/v1/overview", headers=headers("tok-alice", alice_tenant)).json()
    assert overview["activeProviders"] == 3
    assert overview["availableModels"] == 4

    # Bob CANNOT inspect, test, discover, rotate, or delete Alice's providers or models
    assert client.get("/v1/providers", headers=headers("tok-bob", alice_tenant)).status_code == 403
    assert client.get("/v1/models", headers=headers("tok-bob", alice_tenant)).status_code == 403
    assert client.post(
        f"/v1/providers/{groq['connectionId']}/test", headers=headers("tok-bob", bob_tenant)
    ).status_code == 404
    assert client.delete(
        f"/v1/providers/{groq['connectionId']}", headers=headers("tok-bob", bob_tenant)
    ).status_code == 404
    assert client.get("/v1/models", headers=headers("tok-bob", bob_tenant)).json() == []

    # Org RBAC: viewer denied /v1/providers, developer can read but cannot write
    org_id = client.post(
        "/v1/tenants/organizations",
        headers=headers("tok-alice"),
        json={"name": "ChanceTEK Labs"},
    ).json()["tenantId"]
    client.post(
        "/v1/tenants/current/members",
        headers=headers("tok-alice", org_id),
        json={"uid": "bob_02", "role": "viewer"},
    )
    assert client.get("/v1/providers", headers=headers("tok-bob", org_id)).status_code == 403

    client.patch(
        "/v1/tenants/current/members/bob_02",
        headers=headers("tok-alice", org_id),
        json={"role": "developer"},
    )
    assert client.get("/v1/providers", headers=headers("tok-bob", org_id)).status_code == 200
    assert client.post(
        "/v1/providers",
        headers=headers("tok-bob", org_id),
        json={"name": "Unauth", "servingProvider": "openai", "apiKey": "sk-123456"},
    ).status_code == 403

