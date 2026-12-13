"""Automated multi-tenant isolation, RBAC, API key, and storage boundary test suite."""

from __future__ import annotations

from typing import Any, Dict

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.repositories.memory_repo import InMemoryRouteLLMRepository

MOCK_USERS: Dict[str, Dict[str, Any]] = {
    "token-alice": {
        "uid": "alice_uid_001",
        "email": "alice@chancetek.com",
        "name": "Alice Founder",
        "email_verified": True,
    },
    "token-bob": {
        "uid": "bob_uid_002",
        "email": "bob@external.dev",
        "name": "Bob Developer",
        "email_verified": True,
    },
    "token-carol": {
        "uid": "carol_uid_003",
        "email": "carol@chancetek.com",
        "name": "Carol Billing",
        "email_verified": True,
    },
}


def fake_token_verifier(token: str) -> Dict[str, Any]:
    if token not in MOCK_USERS:
        raise ValueError("Token invalid or revoked")
    return MOCK_USERS[token]


@pytest.fixture()
def repo() -> InMemoryRouteLLMRepository:
    return InMemoryRouteLLMRepository()


@pytest.fixture()
def client(repo: InMemoryRouteLLMRepository) -> TestClient:
    settings = Settings(
        ROUTELLM_ENV="test",
        FIREBASE_PROJECT_ID="routellm221",
        ROUTELLM_API_KEY_PEPPER="test-only-pepper-value",
    )
    app = create_app(repository=repo, token_verifier=fake_token_verifier, settings=settings)
    return TestClient(app)


def auth_headers(token: str, tenant_id: str | None = None) -> Dict[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    if tenant_id:
        headers["X-Tenant-Id"] = tenant_id
    return headers


def test_health_confirms_firebase_exclusive_architecture(client: TestClient):
    res = client.get("/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["database"] == "firestore"
    assert body["storage"] == "firebase_storage"
    assert "X-Request-Id" in res.headers
    assert res.headers["X-Content-Type-Options"] == "nosniff"


def test_rejects_missing_or_invalid_firebase_tokens(client: TestClient):
    assert client.post("/v1/tenants/bootstrap").status_code == 401
    assert client.post("/v1/tenants/bootstrap", headers=auth_headers("invalid-token")).status_code == 401


def test_personal_tenant_bootstrap_is_idempotent_and_isolated(client: TestClient):
    r1 = client.post("/v1/tenants/bootstrap", headers=auth_headers("token-alice"))
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["createdPersonalTenant"] is True
    assert b1["personalTenant"]["tenantId"] == "personal_alice_uid_001"
    assert b1["personalTenant"]["type"] == "personal"

    # Second bootstrap is idempotent
    r2 = client.post("/v1/tenants/bootstrap", headers=auth_headers("token-alice"))
    assert r2.status_code == 200
    assert r2.json()["createdPersonalTenant"] is False

    # Cannot add another user to a private personal tenant
    add_res = client.post(
        "/v1/tenants/current/members",
        headers=auth_headers("token-alice", "personal_alice_uid_001"),
        json={"uid": "bob_uid_002", "role": "viewer"},
    )
    assert add_res.status_code == 400


def test_strict_cross_tenant_isolation_across_all_resources(client: TestClient):
    # Bootstrap both users into independent personal tenants
    alice_tenant = client.post(
        "/v1/tenants/bootstrap", headers=auth_headers("token-alice")
    ).json()["personalTenant"]["tenantId"]
    bob_tenant = client.post(
        "/v1/tenants/bootstrap", headers=auth_headers("token-bob")
    ).json()["personalTenant"]["tenantId"]

    # Alice creates project, ChanceTEK app (iSydney), API key, and file metadata
    proj = client.post(
        "/v1/projects",
        headers=auth_headers("token-alice", alice_tenant),
        json={"name": "ChanceTEK Core", "environment": "production"},
    )
    assert proj.status_code == 201
    proj_id = proj.json()["projectId"]

    app_res = client.post(
        "/v1/applications",
        headers=auth_headers("token-alice", alice_tenant),
        json={
            "name": "iSydney",
            "projectId": proj_id,
            "defaultRoutingProfile": "balanced",
            "monthlyBudgetUsd": 250.0,
        },
    )
    assert app_res.status_code == 201
    app_id = app_res.json()["applicationId"]

    key_res = client.post(
        "/v1/api-keys",
        headers=auth_headers("token-alice", alice_tenant),
        json={"label": "iSydney Prod Key", "scopes": ["gateway:invoke"]},
    )
    assert key_res.status_code == 201
    key_id = key_res.json()["metadata"]["keyId"]

    file_res = client.post(
        "/v1/files/register",
        headers=auth_headers("token-alice", alice_tenant),
        json={
            "category": "datasets",
            "fileName": "eval-suite.jsonl",
            "contentType": "application/json",
            "sizeBytes": 4096,
        },
    )
    assert file_res.status_code == 201
    file_id = file_res.json()["fileId"]
    assert file_res.json()["storagePath"].startswith(f"tenants/{alice_tenant}/datasets/{file_id}/")

    # 1. Bob attempts to spoof X-Tenant-Id = Alice's tenant across every endpoint
    protected_gets = [
        "/v1/tenants/current",
        "/v1/overview",
        "/v1/projects",
        "/v1/applications",
        "/v1/api-keys",
        "/v1/files",
        f"/v1/files/{file_id}",
        "/v1/audit-logs",
        "/v1/tenants/current/members",
    ]
    for path in protected_gets:
        res = client.get(path, headers=auth_headers("token-bob", alice_tenant))
        assert res.status_code == 403, f"Expected 403 for Bob accessing {path} on Alice's tenant"

    # 2. Anti-enumeration: identical 403 on nonexistent tenant
    enum_res = client.get("/v1/overview", headers=auth_headers("token-bob", "org_nonexistent_999"))
    assert enum_res.status_code == 403

    # 3. Bob attempts to delete/revoke Alice's resource IDs while using Bob's own valid tenant
    assert client.delete(f"/v1/projects/{proj_id}", headers=auth_headers("token-bob", bob_tenant)).status_code == 404
    assert client.delete(f"/v1/applications/{app_id}", headers=auth_headers("token-bob", bob_tenant)).status_code == 404
    assert client.post(f"/v1/api-keys/{key_id}/revoke", headers=auth_headers("token-bob", bob_tenant)).status_code == 404
    assert client.delete(f"/v1/files/{file_id}", headers=auth_headers("token-bob", bob_tenant)).status_code == 404

    # 4. Bob's own overview shows strictly 0 resources — zero leakage from Alice
    bob_overview = client.get("/v1/overview", headers=auth_headers("token-bob", bob_tenant)).json()
    assert bob_overview["tenantId"] == bob_tenant
    assert bob_overview["projectsCount"] == 0
    assert bob_overview["applicationsCount"] == 0
    assert bob_overview["activeApiKeysCount"] == 0
    assert bob_overview["filesCount"] == 0

    # 5. Alice's resources remain intact
    alice_overview = client.get("/v1/overview", headers=auth_headers("token-alice", alice_tenant)).json()
    assert alice_overview["projectsCount"] == 1
    assert alice_overview["applicationsCount"] == 1
    assert alice_overview["activeApiKeysCount"] == 1
    assert alice_overview["filesCount"] == 1


def test_organization_rbac_prevents_role_escalation(client: TestClient):
    client.post("/v1/tenants/bootstrap", headers=auth_headers("token-alice"))
    client.post("/v1/tenants/bootstrap", headers=auth_headers("token-bob"))

    org_res = client.post(
        "/v1/tenants/organizations",
        headers=auth_headers("token-alice"),
        json={"name": "ChanceTEK Enterprise"},
    )
    assert org_res.status_code == 201
    org_id = org_res.json()["tenantId"]
    assert org_res.json()["type"] == "organization"

    # Alice invites Bob as viewer
    add_bob = client.post(
        "/v1/tenants/current/members",
        headers=auth_headers("token-alice", org_id),
        json={"uid": "bob_uid_002", "email": "bob@external.dev", "role": "viewer"},
    )
    assert add_bob.status_code == 201

    # Bob (viewer) can read overview & projects
    assert client.get("/v1/overview", headers=auth_headers("token-bob", org_id)).status_code == 200
    assert client.get("/v1/projects", headers=auth_headers("token-bob", org_id)).status_code == 200

    # Bob (viewer) is blocked from mutating projects, creating API keys, reading audit logs, or escalating role
    assert client.post(
        "/v1/projects",
        headers=auth_headers("token-bob", org_id),
        json={"name": "Unauthorized Project"},
    ).status_code == 403
    assert client.post(
        "/v1/api-keys",
        headers=auth_headers("token-bob", org_id),
        json={"label": "Unauthorized Key"},
    ).status_code == 403
    assert client.get("/v1/audit-logs", headers=auth_headers("token-bob", org_id)).status_code == 403
    assert client.patch(
        "/v1/tenants/current/members/bob_uid_002",
        headers=auth_headers("token-bob", org_id),
        json={"role": "owner"},
    ).status_code == 403

    # Alice upgrades Bob to developer
    promote = client.patch(
        "/v1/tenants/current/members/bob_uid_002",
        headers=auth_headers("token-alice", org_id),
        json={"role": "developer"},
    )
    assert promote.status_code == 200

    # Bob (developer) can create project & API key, but still cannot manage members or read audit logs
    p_res = client.post(
        "/v1/projects",
        headers=auth_headers("token-bob", org_id),
        json={"name": "ModelIQ Integration"},
    )
    assert p_res.status_code == 201
    assert client.delete(
        f"/v1/projects/{p_res.json()['projectId']}",
        headers=auth_headers("token-bob", org_id),
    ).status_code == 403
    assert client.get("/v1/audit-logs", headers=auth_headers("token-bob", org_id)).status_code == 403

    # Suspending Bob immediately cuts off access
    client.patch(
        "/v1/tenants/current/members/bob_uid_002",
        headers=auth_headers("token-alice", org_id),
        json={"role": "developer", "status": "suspended"},
    )
    assert client.get("/v1/overview", headers=auth_headers("token-bob", org_id)).status_code == 403


def test_api_key_hashing_introspection_and_revocation(client: TestClient, repo: InMemoryRouteLLMRepository):
    tenant_id = client.post(
        "/v1/tenants/bootstrap", headers=auth_headers("token-alice")
    ).json()["personalTenant"]["tenantId"]

    create_res = client.post(
        "/v1/api-keys",
        headers=auth_headers("token-alice", tenant_id),
        json={
            "label": "CI Gateway Key",
            "scopes": ["gateway:invoke"],
            "allowedProviders": ["openai", "anthropic"],
            "rateLimitRpm": 120,
        },
    )
    assert create_res.status_code == 201
    payload = create_res.json()
    raw_secret = payload["secretKey"]
    key_id = payload["metadata"]["keyId"]
    assert raw_secret.startswith("rllm_live_")

    # Raw secret is never stored in repository or returned by GET /v1/api-keys
    stored_doc = repo.api_keys[tenant_id][key_id]
    assert raw_secret not in str(stored_doc)
    listed = client.get("/v1/api-keys", headers=auth_headers("token-alice", tenant_id)).json()
    assert len(listed) == 1
    assert "secretKey" not in listed[0]
    assert "keyHash" not in listed[0]

    # Gateway introspection resolves strictly to owning tenant
    intro = client.get("/v1/api-keys/introspect", headers=auth_headers(raw_secret))
    assert intro.status_code == 200
    assert intro.json()["tenantId"] == tenant_id
    assert intro.json()["keyId"] == key_id
    assert intro.json()["allowedProviders"] == ["openai", "anthropic"]

    # API key cannot masquerade as Firebase ID token on control-plane routes
    assert client.get("/v1/overview", headers=auth_headers(raw_secret)).status_code == 401

    # Revoking key immediately blocks introspection
    rev = client.post(f"/v1/api-keys/{key_id}/revoke", headers=auth_headers("token-alice", tenant_id))
    assert rev.status_code == 200
    assert rev.json()["status"] == "revoked"
    assert client.get("/v1/api-keys/introspect", headers=auth_headers(raw_secret)).status_code == 401


def test_storage_path_traversal_and_size_validation(client: TestClient):
    tenant_id = client.post(
        "/v1/tenants/bootstrap", headers=auth_headers("token-alice")
    ).json()["personalTenant"]["tenantId"]

    # Path traversal rejected
    bad_name = client.post(
        "/v1/files/register",
        headers=auth_headers("token-alice", tenant_id),
        json={
            "category": "uploads",
            "fileName": "../../other_tenant/secret.json",
            "contentType": "application/json",
            "sizeBytes": 128,
        },
    )
    assert bad_name.status_code == 422

    # Oversized file (>50 MiB) rejected
    oversized = client.post(
        "/v1/files/register",
        headers=auth_headers("token-alice", tenant_id),
        json={
            "category": "uploads",
            "fileName": "huge.bin",
            "contentType": "application/octet-stream",
            "sizeBytes": 60 * 1024 * 1024,
        },
    )
    assert oversized.status_code == 422

