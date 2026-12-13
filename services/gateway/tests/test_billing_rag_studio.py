"""Automated tests for Phase 9 (Billing, Budgets, Semantic Cache), Phase 10 (OpenAI Embeddings & Vector RAG), and Phase 11 (Prompt Studio & Multimodal)."""

from __future__ import annotations

import json
from typing import Any, Dict

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.main import create_app
from app.providers.registry import ProviderAdapterFactory
from app.rag.embeddings import deterministic_local_vector
from app.repositories.memory_repo import InMemoryRouteLLMRepository

USERS = {
    "tok-alice": {"uid": "p9_alice", "email": "alice@chancetek.com"},
    "tok-bob": {"uid": "p9_bob", "email": "bob@external.dev"},
}


def verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def _mock_transport(request: httpx.Request) -> httpx.Response:
    if request.url.path.endswith("/embeddings"):
        body = json.loads(request.content.decode())
        inputs = body.get("input", [])
        if isinstance(inputs, str):
            inputs = [inputs]
        dims = int(body.get("dimensions") or 32)
        return httpx.Response(
            200,
            json={
                "model": body.get("model", "text-embedding-3-small"),
                "data": [
                    {"index": i, "embedding": deterministic_local_vector(text, dims)}
                    for i, text in enumerate(inputs)
                ],
                "usage": {"prompt_tokens": 10 * len(inputs), "total_tokens": 10 * len(inputs)},
            },
        )
    if request.url.path.endswith("/chat/completions"):
        body = json.loads(request.content.decode())
        return httpx.Response(
            200,
            json={
                "id": "mm-1",
                "model": body.get("model", "gpt-4o"),
                "choices": [
                    {
                        "message": {"role": "assistant", "content": "Vision analysis: architecture diagram detected."},
                        "finish_reason": "stop",
                    }
                ],
                "usage": {"prompt_tokens": 50, "completion_tokens": 12, "total_tokens": 62},
            },
        )
    return httpx.Response(200, json={"data": []})


def _setup():
    repo = InMemoryRouteLLMRepository()
    app = create_app(
        repository=repo,
        token_verifier=verifier,
        secret_store=LocalEncryptedSecretStore("p9-11-secret"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(_mock_transport)),
        settings=Settings(ROUTELLM_ENV="test", FIREBASE_PROJECT_ID="routellm221", ROUTELLM_API_KEY_PEPPER="p9-pep"),
    )
    c = TestClient(app)
    ta = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-alice"}).json()["personalTenant"]["tenantId"]
    tb = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-bob"}).json()["personalTenant"]["tenantId"]
    ha = {"Authorization": "Bearer tok-alice", "X-Tenant-Id": ta}
    hb = {"Authorization": "Bearer tok-bob", "X-Tenant-Id": tb}

    # Connect OpenAI for Alice with text-only model AND vision-capable model
    oa = c.post(
        "/v1/providers", headers=ha, json={"name": "OpenAI", "servingProvider": "openai", "apiKey": "sk-oa-9"}
    ).json()["connectionId"]
    c.post(
        "/v1/models/manual",
        headers=ha,
        json={
            "connectionId": oa,
            "modelId": "gpt-text-only",
            "modalities": ["text"],
            "supportsVision": False,
            "inputPricePerMillionUsd": 0.05,
            "outputPricePerMillionUsd": 0.10,
        },
    )
    c.post(
        "/v1/models/manual",
        headers=ha,
        json={
            "connectionId": oa,
            "modelId": "gpt-4o",
            "modalities": ["text", "image"],
            "supportsVision": True,
            "inputPricePerMillionUsd": 2.50,
            "outputPricePerMillionUsd": 10.0,
        },
    )
    return c, ta, tb, ha, hb


def test_phase9_billing_ledger_atomic_budgets_and_semantic_cache_isolation():
    c, ta, tb, ha, hb = _setup()

    # 1. Ledger separates provider_cost, customer_charge, and credit cleanly
    c.post(
        "/v1/billing/ledger",
        headers=ha,
        json={"entryType": "credit", "amountUsd": 100.0, "costStatus": "reconciled", "notes": "Starter grant"},
    )
    c.post(
        "/v1/billing/ledger",
        headers=ha,
        json={"entryType": "provider_cost", "amountUsd": 12.50, "costStatus": "verified_provider", "servingProvider": "openai"},
    )
    c.post(
        "/v1/billing/ledger",
        headers=ha,
        json={"entryType": "customer_charge", "amountUsd": 20.00, "costStatus": "reconciled"},
    )
    ci = c.get("/v1/billing/cost-intelligence", headers=ha).json()
    assert ci["totalProviderCostUsd"] == 12.5
    assert ci["totalCustomerChargeUsd"] == 20.0
    assert ci["grossMarginUsd"] == 7.5
    assert ci["creditBalanceUsd"] == 80.0

    # Cross-tenant billing isolation
    assert c.get("/v1/billing/ledger", headers=hb).json() == []
    assert c.get("/v1/billing/cost-intelligence", headers=hb).json()["creditBalanceUsd"] == 0.0

    # 2. Atomic budget reservations & hard stop
    bud = c.post(
        "/v1/billing/budgets",
        headers=ha,
        json={"name": "Monthly Cap", "scope": "tenant", "period": "monthly", "limitUsd": 10.0, "softAlertThresholdPct": 80, "hardStop": True},
    ).json()
    bid = bud["budgetId"]

    res1 = c.post(f"/v1/billing/budgets/{bid}/reserve", headers=ha, json={"requestId": "req_1", "amountUsd": 8.5})
    assert res1.status_code == 200
    assert res1.json()["reservedUsd"] == 8.5
    assert res1.json()["softAlertTriggered"] is True

    # Exceeding hardStop (8.5 + 3.0 > 10.0) returns 402
    over = c.post(f"/v1/billing/budgets/{bid}/reserve", headers=ha, json={"requestId": "req_2", "amountUsd": 3.0})
    assert over.status_code == 402

    # Reconciling actual cost ($2.25) frees reservation ($8.50) and records spent ($2.25)
    rec = c.post(f"/v1/billing/budgets/{bid}/reconcile", headers=ha, json={"requestId": "req_1", "actualCostUsd": 2.25})
    assert rec.status_code == 200
    assert rec.json()["reservedUsd"] == 0.0
    assert rec.json()["spentUsd"] == 2.25

    # 3. Tenant-isolated exact & semantic caching
    c.post(
        "/v1/cache/store",
        headers=ha,
        json={
            "modelId": "gpt-4o",
            "applicationId": "app_isydney",
            "promptVersion": "v2",
            "queryText": "What is RouteLLM multi tenant isolation policy?",
            "responseText": "Every user gets a private tenant isolated in Firestore.",
        },
    )
    # Exact hit for Alice
    hit = c.post(
        "/v1/cache/lookup",
        headers=ha,
        json={
            "modelId": "gpt-4o",
            "applicationId": "app_isydney",
            "promptVersion": "v2",
            "queryText": "What is RouteLLM multi tenant isolation policy?",
        },
    ).json()
    assert hit["hit"] is True and hit["matchType"] == "exact"

    # Prompt version mismatch MUST NOT hit stale cache
    stale_ver = c.post(
        "/v1/cache/lookup",
        headers=ha,
        json={
            "modelId": "gpt-4o",
            "applicationId": "app_isydney",
            "promptVersion": "v3",
            "queryText": "What is RouteLLM multi tenant isolation policy?",
        },
    ).json()
    assert stale_ver["hit"] is False

    # Cross-tenant cache isolation: Bob querying identical prompt MUST MISS
    bob_lookup = c.post(
        "/v1/cache/lookup",
        headers=hb,
        json={
            "modelId": "gpt-4o",
            "applicationId": "app_isydney",
            "promptVersion": "v2",
            "queryText": "What is RouteLLM multi tenant isolation policy?",
        },
    ).json()
    assert bob_lookup["hit"] is False

    # Invalidation clears Alice's cache cleanly
    inv = c.post("/v1/cache/invalidate", headers=ha).json()
    assert inv["invalidatedCount"] == 1


def test_phase10_context_intelligence_openai_embeddings_and_vector_isolation():
    c, ta, tb, ha, hb = _setup()

    col = c.post(
        "/v1/knowledge/collections",
        headers=ha,
        json={
            "name": "Architecture Docs",
            "embeddingProvider": "openai",
            "embeddingModel": "text-embedding-3-small",
            "embeddingDimensions": 32,
        },
    ).json()
    col_id = col["collectionId"]

    # Reject cross-tenant storagePath spoofing
    bad_storage = c.post(
        f"/v1/knowledge/collections/{col_id}/ingest",
        headers=ha,
        json={
            "title": "Spoofed Path",
            "contentText": "Should be rejected",
            "storagePath": f"tenants/{tb}/documents/doc1/secret.txt",
        },
    )
    assert bad_storage.status_code == 403

    # Ingest legitimate document using OpenAI embedding provider
    ing = c.post(
        f"/v1/knowledge/collections/{col_id}/ingest",
        headers=ha,
        json={
            "title": "Firebase Exclusivity Guide",
            "fileName": "firebase-guide.md",
            "contentType": "text/markdown",
            "storagePath": f"tenants/{ta}/documents/doc1/firebase-guide.md",
            "contentText": (
                "RouteLLM uses Firebase Cloud Firestore as its exclusive operational database. "
                "Cloud Storage for Firebase stores all binary uploads under tenant prefixes. "
                "Cloud SQL and BigQuery are strictly prohibited."
            ),
            "chunkSizeChars": 120,
            "chunkOverlapChars": 20,
        },
    )
    assert ing.status_code == 201
    assert ing.json()["embeddingProvider"] == "openai"
    assert ing.json()["chunksCreated"] >= 2

    # Vector similarity search returns cited, context-budgeted chunks
    search = c.post(
        f"/v1/knowledge/collections/{col_id}/search",
        headers=ha,
        json={"query": "Firestore exclusive database", "topK": 3, "maxContextTokens": 500},
    )
    assert search.status_code == 200
    body = search.json()
    assert len(body["hits"]) >= 1
    assert "[1]" in body["assembledContext"]
    assert "Firestore" in body["assembledContext"]

    # Cross-tenant search isolation: Bob CANNOT search Alice's knowledge collection
    assert (
        c.post(
            f"/v1/knowledge/collections/{col_id}/search",
            headers=hb,
            json={"query": "Firestore"},
        ).status_code
        == 404
    )


def test_phase11_prompt_studio_versioning_rollback_and_multimodal_enforcement():
    c, _, _, ha, hb = _setup()

    # 1. Prompt Studio: create v1 -> publish immutable v2 -> render -> rollback to v1
    created = c.post(
        "/v1/prompts",
        headers=ha,
        json={
            "name": "Executive Brief",
            "template": "Summarize {{topic}} for {{role}}.",
            "systemPrompt": "Be concise.",
        },
    ).json()
    pid = created["prompt"]["promptId"]
    assert created["version"]["variables"] == ["role", "topic"]

    v2 = c.post(
        f"/v1/prompts/{pid}/versions",
        headers=ha,
        json={"template": "Deep analysis of {{topic}} for {{role}} in {{region}}.", "changeNote": "Add region"},
    ).json()
    assert v2["prompt"]["activeVersion"] == 2
    assert v2["version"]["version"] == 2

    rendered = c.post(
        f"/v1/prompts/{pid}/render",
        headers=ha,
        json={"variables": {"topic": "RouteLLM", "role": "CEO"}},
    ).json()
    assert "RouteLLM" in rendered["renderedText"]
    assert rendered["missingVariables"] == ["region"]

    rolled = c.post(f"/v1/prompts/{pid}/rollback", headers=ha, json={"targetVersion": 1}).json()
    assert rolled["activeVersion"] == 1
    assert rolled["latestVersion"] == 2  # Immutable history preserved

    # Cross-tenant prompt isolation
    assert c.get(f"/v1/prompts/{pid}/versions", headers=hb).status_code == 404

    # 2. Multimodal Engine: routes image ONLY to vision-capable gpt-4o, rejects unsupported video modality
    caps = c.get("/v1/multimodal/capabilities", headers=ha).json()
    assert len(caps["image"]) == 1
    assert caps["image"][0]["modelId"] == "gpt-4o"
    assert len(caps["video"]) == 0

    mm_ok = c.post(
        "/v1/multimodal/analyze",
        headers=ha,
        json={
            "modality": "image",
            "model": "lowest-cost",
            "prompt": "Describe architecture",
            "mediaUrl": "https://example.com/arch.png",
        },
    )
    assert mm_ok.status_code == 200
    assert mm_ok.json()["model"] == "gpt-4o"

    mm_unsupported = c.post(
        "/v1/multimodal/analyze",
        headers=ha,
        json={
            "modality": "video",
            "model": "auto",
            "prompt": "Summarize video",
            "mediaUrl": "https://example.com/clip.mp4",
        },
    )
    assert mm_unsupported.status_code == 400

