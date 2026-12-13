"""Comprehensive automated acceptance suite for Phases 12, 13, 14, 15 (WYRES/OTLP), 16, and 17."""

from __future__ import annotations

import asyncio
import json
from typing import Any, Dict, List

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.domain.intelligence import (
    EvaluationRunRecord,
    ModelEvaluationScorecard,
    TelemetryEventRecord,
)
from app.domain.providers import (
    CanonicalMessage,
    CanonicalRequest,
    CanonicalResponseFormat,
    ModelFamily,
    ServingProvider,
)
from app.main import create_app
from app.observability.exporter import BoundedAsyncOTLPExporter
from app.observability.telemetry import telemetry_ttl_timestamp
from app.providers.registry import ProviderAdapterFactory
from app.providers.self_hosted import build_self_hosted_engine_extensions
from app.repositories.memory_repo import InMemoryRouteLLMRepository

USERS = {
    "tok-alice": {"uid": "uid_alice", "email": "alice@chancetek.com", "name": "Alice"},
    "tok-bob": {"uid": "uid_bob", "email": "bob@othercorp.com", "name": "Bob"},
    "tok-platform": {
        "uid": "uid_ops",
        "email": "ops@chancetek.com",
        "name": "RouteLLM Ops",
        "routellm_platform_admin": True,
    },
    "tok-chancellor": {
        "uid": "uid_chancellor",
        "email": "chancellor@ichancetek.com",
        "name": "Chancellor Minus",
    },
}


def verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid token")
    return USERS[tok]


def _setup_app(
    *,
    otlp_handler=None,
    otlp_max_queue: int = 50,
    provider_capture: List[Dict[str, Any]] | None = None,
):
    captured = provider_capture if provider_capture is not None else []

    def provider_transport(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/chat/completions"):
            body = json.loads(request.content.decode())
            captured.append({"host": request.url.host, "body": body})
            model = body.get("model", "gpt-4o-mini")
            user_text = ""
            for m in body.get("messages", []):
                if m.get("role") == "user":
                    user_text = str(m.get("content", ""))
            if body.get("stream"):
                sse = (
                    'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"StreamOK "},"finish_reason":null}]}\n\n'
                    'data: {"id":"c1","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n'
                    "data: [DONE]\n\n"
                )
                return httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"})
            return httpx.Response(
                200,
                json={
                    "id": f"cmpl-{model}",
                    "model": model,
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": f"[{model}] echo: {user_text[:80]}",
                            },
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 20, "completion_tokens": 10, "total_tokens": 30},
                },
            )
        return httpx.Response(200, json={"data": []})

    otlp_transport = httpx.MockTransport(otlp_handler) if otlp_handler else None
    exporter = BoundedAsyncOTLPExporter(
        max_queue_size=otlp_max_queue,
        timeout_seconds=1.5,
        transport=otlp_transport,
    )
    repo = InMemoryRouteLLMRepository()
    app = create_app(
        repository=repo,
        token_verifier=verifier,
        secret_store=LocalEncryptedSecretStore("enterprise-final-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(provider_transport)),
        otlp_exporter=exporter,
        settings=Settings(
            ROUTELLM_ENV="test",
            FIREBASE_PROJECT_ID="routellm221",
            ROUTELLM_API_KEY_PEPPER="ent-pepper",
        ),
    )
    client = TestClient(app)

    tid_a = client.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-alice"}).json()[
        "personalTenant"
    ]["tenantId"]
    tid_b = client.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-bob"}).json()[
        "personalTenant"
    ]["tenantId"]
    h_a = {"Authorization": "Bearer tok-alice", "X-Tenant-Id": tid_a}
    h_b = {"Authorization": "Bearer tok-bob", "X-Tenant-Id": tid_b}

    # Connect OpenAI + register two priced models in Tenant A & Tenant B
    for h, key in ((h_a, "sk-alice-test"), (h_b, "sk-bob-test")):
        conn = client.post(
            "/v1/providers",
            headers=h,
            json={"name": "OpenAI", "servingProvider": "openai", "apiKey": key},
        ).json()
        m1 = client.post(
            "/v1/models/manual",
            headers=h,
            json={
                "connectionId": conn["connectionId"],
                "modelId": "gpt-4o-mini",
                "displayName": "GPT-4o mini",
                "modalities": ["text"],
                "inputPricePerMillionUsd": 0.15,
                "outputPricePerMillionUsd": 0.60,
            },
        )
        assert m1.status_code == 201
        m2 = client.post(
            "/v1/models/manual",
            headers=h,
            json={
                "connectionId": conn["connectionId"],
                "modelId": "gpt-4o",
                "displayName": "GPT-4o",
                "modalities": ["text"],
                "inputPricePerMillionUsd": 2.50,
                "outputPricePerMillionUsd": 10.00,
            },
        )
        assert m2.status_code == 201

    return app, client, repo, exporter, tid_a, tid_b, h_a, h_b, captured


# =============================================================================
# Phase 12 — Agent-Aware Routing & Multi-Agent Pipelines (All Topologies + HITL)
# =============================================================================


def test_phase12_agents_pipelines_hitl_and_isolation():
    _, client, _, _, _, _, h_a, h_b, _ = _setup_app()

    # 1. Register an agent restricted exclusively to gpt-4o-mini
    ag = client.post(
        "/v1/agents",
        headers=h_a,
        json={
            "name": "Security Planner",
            "roleDescription": "Plans security tasks",
            "preferredModelOrAlias": "gpt-4o-mini",
            "allowedModels": ["gpt-4o-mini"],
            "systemPrompt": "You are a strict planner.",
            "monthlyBudgetUsd": 50.0,
        },
    )
    assert ag.status_code == 201
    agent_id = ag.json()["agentId"]

    # Agent-aware Direct gateway call: permitted model succeeds, disallowed model blocked by Layer 1!
    ok_chat = client.post(
        "/v1/chat/completions",
        headers=h_a,
        json={
            "model": "gpt-4o-mini",
            "agent_id": agent_id,
            "messages": [{"role": "user", "content": "Plan Phase 12"}],
        },
    )
    assert ok_chat.status_code == 200

    blocked_chat = client.post(
        "/v1/chat/completions",
        headers=h_a,
        json={
            "model": "gpt-4o",
            "agent_id": agent_id,
            "messages": [{"role": "user", "content": "Try disallowed model"}],
        },
    )
    assert blocked_chat.status_code in (400, 403)

    # 2. Sequential pipeline with conditional step + Human Approval Gate (HITL)
    pipe = client.post(
        "/v1/pipelines",
        headers=h_a,
        json={
            "name": "Gated Release Pipeline",
            "topology": "sequential",
            "steps": [
                {
                    "stepId": "s1",
                    "name": "Draft",
                    "agentId": agent_id,
                    "modelOrAlias": "auto",
                    "promptTemplate": "Draft for: {{input}}",
                },
                {
                    "stepId": "s_skip",
                    "name": "Optional Skip Step",
                    "modelOrAlias": "gpt-4o-mini",
                    "promptTemplate": "Should not run",
                    "conditionContains": "NEVER_PRESENT_TOKEN",
                },
                {
                    "stepId": "s2",
                    "name": "Deploy Step",
                    "modelOrAlias": "gpt-4o-mini",
                    "promptTemplate": "Finalize: {{previous_output}}",
                    "requiresHumanApproval": True,
                },
            ],
        },
    )
    assert pipe.status_code == 201
    pipe_id = pipe.json()["pipelineId"]

    exec_res = client.post(
        f"/v1/pipelines/{pipe_id}/execute",
        headers=h_a,
        json={"inputText": "Ship RouteLLM v1.0"},
    )
    assert exec_res.status_code == 200
    ex = exec_res.json()
    assert ex["status"] == "awaiting_approval"
    assert ex["pausedAtStepIndex"] == 2
    assert ex["stepResults"][0]["status"] == "succeeded"
    assert ex["stepResults"][1]["status"] == "skipped_condition"
    assert ex["stepResults"][2]["status"] == "awaiting_approval"

    # Cross-tenant isolation: Tenant B cannot inspect, execute, or approve Tenant A's pipeline/execution
    assert client.get(f"/v1/pipelines/{ex['executionId']}", headers=h_b).status_code == 404
    assert (
        client.post(f"/v1/pipelines/executions/{ex['executionId']}/approve", headers=h_b).status_code
        == 404
    )
    assert client.delete(f"/v1/agents/{agent_id}", headers=h_b).status_code == 404

    # Approve and resume in Tenant A
    resumed = client.post(
        f"/v1/pipelines/executions/{ex['executionId']}/approve",
        headers=h_a,
    )
    assert resumed.status_code == 200
    assert resumed.json()["status"] == "completed"
    assert resumed.json()["approvedBy"] == "uid_alice"
    assert len(resumed.json()["stepResults"]) == 3
    assert resumed.json()["stepResults"][2]["status"] == "succeeded"

    # 3. Parallel & Consensus topologies
    cons_pipe = client.post(
        "/v1/pipelines",
        headers=h_a,
        json={
            "name": "Multi-Model Consensus",
            "topology": "consensus",
            "steps": [
                {"stepId": "c1", "name": "Model A", "modelOrAlias": "gpt-4o-mini", "promptTemplate": "{{input}}"},
                {"stepId": "c2", "name": "Model B", "modelOrAlias": "gpt-4o", "promptTemplate": "{{input}}"},
                {
                    "stepId": "synth",
                    "name": "Synthesizer",
                    "modelOrAlias": "gpt-4o-mini",
                    "promptTemplate": "Synthesize:\n{{previous_output}}",
                },
            ],
        },
    ).json()
    cons_run = client.post(
        f"/v1/pipelines/{cons_pipe['pipelineId']}/execute",
        headers=h_a,
        json={"inputText": "Evaluate consensus"},
    )
    assert cons_run.status_code == 200
    assert cons_run.json()["status"] == "completed"
    assert len(cons_run.json()["stepResults"]) == 3


# =============================================================================
# Phase 13 — Enterprise Governance, PII Redaction, Compliance Export & Platform Admin
# =============================================================================


def test_phase13_governance_pii_export_and_platform_admin():
    _, client, _, _, _, _, h_a, _, captured = _setup_app()

    # Deterministic PII redaction inspect
    insp = client.post(
        "/v1/governance/pii/inspect",
        headers=h_a,
        json={
            "text": "Email alice@chancetek.com SSN 123-45-6789 phone 555-234-5678 key rllm_live_exampletoken1234567890"
        },
    )
    assert insp.status_code == 200
    data = insp.json()
    assert data["totalFindings"] >= 4
    assert "alice@chancetek.com" not in data["redactedText"]
    assert "123-45-6789" not in data["redactedText"]
    assert "rllm_live_exampletoken1234567890" not in data["redactedText"]

    # Enable pre-provider PII redaction and verify upstream provider never receives raw SSN/email
    upd = client.put(
        "/v1/governance/policy",
        headers=h_a,
        json={
            "piiRedactionEnabled": True,
            "redactBeforeProvider": True,
            "redactInTelemetry": True,
            "capturePromptsInTelemetry": False,
            "redactCategories": ["email", "ssn", "api_key"],
            "allowedRegions": ["us"],
            "dataRetentionDays": 180,
        },
    )
    assert upd.status_code == 200
    assert upd.json()["redactBeforeProvider"] is True

    chat = client.post(
        "/v1/chat/completions",
        headers=h_a,
        json={
            "model": "gpt-4o-mini",
            "messages": [{"role": "user", "content": "My SSN is 123-45-6789 and email is secret@corp.io"}],
        },
    )
    assert chat.status_code == 200
    sent_content = captured[-1]["body"]["messages"][-1]["content"]
    assert "123-45-6789" not in sent_content
    assert "secret@corp.io" not in sent_content
    assert "[REDACTED_SSN]" in sent_content

    # Tenant compliance export contains metadata and ZERO plaintext secrets
    exp = client.post("/v1/governance/export", headers=h_a)
    assert exp.status_code == 200
    bundle_str = json.dumps(exp.json())
    assert exp.json()["secretsIncluded"] is False
    assert "sk-alice-test" not in bundle_str

    # Platform Admin RBAC boundary (claim OR configured platform admin email chancellor@ichancetek.com)
    ordinary = client.get("/v1/platform-admin/status", headers={"Authorization": "Bearer tok-alice"})
    assert ordinary.status_code == 403
    operator = client.get("/v1/platform-admin/status", headers={"Authorization": "Bearer tok-platform"})
    assert operator.status_code == 200
    assert operator.json()["persistenceBackend"] == "firebase_cloud_firestore_only"
    assert operator.json()["customerSecretsAccessible"] is False

    chancellor = client.get(
        "/v1/platform-admin/status", headers={"Authorization": "Bearer tok-chancellor"}
    )
    assert chancellor.status_code == 200

    # Production CORS preflight verification for https://routellm.us
    preflight = client.options(
        "/v1/tenants/bootstrap",
        headers={
            "Origin": "https://routellm.us",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "https://routellm.us"


# =============================================================================
# Phase 14 — Self-Hosted Open-Weight Engine Extensions (vLLM, SGLang, TensorRT-LLM)
# =============================================================================


def test_phase14_self_hosted_engine_extensions():
    schema_req = CanonicalRequest(
        model="meta-llama/Llama-3.3-70B-Instruct",
        messages=[CanonicalMessage(role="user", content="Return JSON")],
        response_format=CanonicalResponseFormat(
            type="json_schema",
            json_schema={"name": "out", "schema": {"type": "object"}},
        ),
    )
    vllm_ext = build_self_hosted_engine_extensions(ServingProvider.SELF_HOSTED_VLLM, schema_req)
    assert "guided_json" in vllm_ext

    sglang_ext = build_self_hosted_engine_extensions(ServingProvider.SELF_HOSTED_SGLANG, schema_req)
    assert sglang_ext.get("sglang_structured_output") is True

    trt_ext = build_self_hosted_engine_extensions(
        ServingProvider.SELF_HOSTED_TENSORRT, schema_req, quantization_hint="fp8"
    )
    assert trt_ext.get("tensorrt_quantization") == "fp8"


# =============================================================================
# Phase 15 — WYRES & Multi-Destination OTLP Acceptance Tests (Outage Isolation!)
# =============================================================================


def test_phase15_wyres_otlp_outage_isolation_redaction_and_recovery():
    collector_state: Dict[str, Any] = {"mode": "ok", "received": []}

    def wyres_mock(request: httpx.Request) -> httpx.Response:
        if collector_state["mode"] == "auth_401":
            return httpx.Response(401, text="invalid wyres token")
        if collector_state["mode"] == "outage_500":
            return httpx.Response(500, text="wyres collector unavailable")
        if collector_state["mode"] == "timeout":
            raise httpx.ReadTimeout("simulated wyres timeout")
        payload = json.loads(request.content.decode())
        collector_state["received"].append(
            {"url": str(request.url), "auth": request.headers.get("authorization"), "payload": payload}
        )
        return httpx.Response(200, json={"partialSuccess": {}})

    _, client, _, exporter, tid_a, _, h_a, h_b, _ = _setup_app(
        otlp_handler=wyres_mock, otlp_max_queue=5
    )

    # 1. Native OTel + Firestore telemetry work completely with WYRES disconnected
    r0 = client.post(
        "/v1/chat/completions",
        headers=h_a,
        json={"model": "gpt-4o-mini", "messages": [{"role": "user", "content": "No WYRES yet"}]},
    )
    assert r0.status_code == 200
    assert len(client.get("/v1/telemetry/events", headers=h_a).json()) >= 1

    # 2. Configure WYRES + Datadog (multi-destination OTLP, no hardcoded endpoints)
    wyres = client.post(
        "/v1/integrations",
        headers=h_a,
        json={
            "destinationType": "wyres",
            "name": "WYRES Prod",
            "endpointUrl": "https://wyres.example.test/v1/traces",
            "apiKey": "wyres-secret-key-9999",
            "redactPii": True,
        },
    )
    assert wyres.status_code == 201
    wyres_id = wyres.json()["integrationId"]
    assert "wyres-secret-key-9999" not in json.dumps(wyres.json())  # Never plaintext

    datadog = client.post(
        "/v1/integrations",
        headers=h_a,
        json={
            "destinationType": "datadog",
            "name": "Datadog OTLP",
            "endpointUrl": "https://otlp.datadog.example.test/v1/traces",
            "authHeaderName": "DD-API-KEY",
            "authSchemePrefix": "",
            "apiKey": "dd-secret-key-1111",
        },
    )
    assert datadog.status_code == 201

    # Cross-tenant isolation: Tenant B cannot view, test, or delete Tenant A's WYRES integration
    assert client.post(f"/v1/integrations/{wyres_id}/test", headers=h_b).status_code == 404
    assert client.delete(f"/v1/integrations/{wyres_id}", headers=h_b).status_code == 404

    # 3. Connectivity test succeeds & delivers tenant-attributed OTLP trace
    test_ok = client.post(f"/v1/integrations/{wyres_id}/test", headers=h_a)
    assert test_ok.status_code == 200
    assert test_ok.json()["ok"] is True
    assert collector_state["received"][-1]["auth"] == "Bearer wyres-secret-key-9999"
    res_attrs = collector_state["received"][-1]["payload"]["resourceSpans"][0]["resource"]["attributes"]
    assert any(a["key"] == "routellm.tenant.id" and a["value"]["stringValue"] == tid_a for a in res_attrs)

    # 4. Simulate WYRES outage (401, 500, timeout) — RouteLLM routing, streaming, usage & Firestore MUST continue!
    for outage_mode in ("auth_401", "outage_500", "timeout"):
        collector_state["mode"] = outage_mode
        chat = client.post(
            "/v1/chat/completions",
            headers=h_a,
            json={"model": "auto", "messages": [{"role": "user", "content": f"During {outage_mode}"}]},
        )
        assert chat.status_code == 200
        # Streaming also continues uninterrupted during WYRES outage
        stream_res = client.post(
            "/v1/chat/completions",
            headers=h_a,
            json={
                "model": "gpt-4o-mini",
                "stream": True,
                "messages": [{"role": "user", "content": "Stream during outage"}],
            },
        )
        assert stream_res.status_code == 200
        assert "[DONE]" in stream_res.text

    # Bounded queue NEVER grows beyond max_queue_size=5 (strict memory protection)
    assert exporter.pending_count <= 5
    assert exporter.dropped_overflow_total > 0

    # Flush during outage records failed exports cleanly into dead-letter without crashing RouteLLM
    collector_state["mode"] = "outage_500"
    flush_fail = client.post(f"/v1/integrations/{wyres_id}/flush", headers=h_a)
    assert flush_fail.status_code == 200
    assert exporter.dead_letter_count > 0

    # 5. WYRES recovers — retry-failed delivers dead-letter spans and flips integration back to connected!
    collector_state["mode"] = "ok"
    retry_ok = client.post(f"/v1/integrations/{wyres_id}/retry-failed", headers=h_a)
    assert retry_ok.status_code == 200
    assert retry_ok.json()["delivered"] >= 1
    assert retry_ok.json()["integration"]["status"] == "connected"


# =============================================================================
# Phase 16 — Adaptive Intelligence (Advisory-Only, Evidence-Backed)
# =============================================================================


def test_phase16_adaptive_recommendations_advisory_only():
    _, client, repo, _, tid_a, _, h_a, _, _ = _setup_app()

    # Seed degraded provider telemetry + a regression evaluation in Tenant A
    for i in range(3):
        repo.record_telemetry_event(
            tid_a,
            TelemetryEventRecord(
                eventId=f"tel_deg_{i}",
                tenantId=tid_a,
                requestId=f"req_deg_{i}",
                providerConnectionId="conn_1",
                servingProvider=ServingProvider.OPENAI,
                modelId="gpt-4o",
                modelFamily=ModelFamily.OPENAI,
                status="failed",
                latencyMs=1200.0,
                httpStatus=503,
                errorKind="server_error",
                expiresAt=telemetry_ttl_timestamp(30),
            ),
        )
    repo.save_evaluation(
        tid_a,
        EvaluationRunRecord(
            evaluationId="eval_reg_1",
            tenantId=tid_a,
            benchmarkId="b1",
            benchmarkName="Core Regression",
            evaluationMethod="deterministic_rules",
            scorecards=[
                ModelEvaluationScorecard(
                    requestedModel="openai/gpt-4o",
                    passRate=0.5,
                    avgScore=0.5,
                    avgLatencyMs=300.0,
                    totalTokens=60,
                    totalEstimatedCostUsd=0.001,
                    regressionDelta=-0.25,
                )
            ],
            createdBy="uid_alice",
        ),
    )

    recs = client.get("/v1/adaptive/recommendations", headers=h_a)
    assert recs.status_code == 200
    items = recs.json()
    categories = {r["category"] for r in items}
    assert "provider_reliability" in categories
    assert "quality_regression" in categories
    assert "cost_optimization" in categories
    # Non-negotiable: EVERY recommendation requires human approval and never mutates policies
    assert all(r["requiresHumanApproval"] is True for r in items)


# =============================================================================
# Phase 17 — Concurrent Multi-Tenant Load & Zero-Leakage Isolation Verification
# =============================================================================


def test_phase17_concurrent_multi_tenant_load_and_zero_leakage():
    app, _, repo, _, tid_a, tid_b, h_a, h_b, _ = _setup_app()

    async def _run_concurrent():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            tasks = []
            for i in range(10):
                tasks.append(
                    ac.post(
                        "/v1/chat/completions",
                        headers=h_a,
                        json={
                            "model": "gpt-4o-mini",
                            "messages": [{"role": "user", "content": f"TENANT_A_PAYLOAD_{i}"}],
                        },
                    )
                )
                tasks.append(
                    ac.post(
                        "/v1/chat/completions",
                        headers=h_b,
                        json={
                            "model": "gpt-4o-mini",
                            "messages": [{"role": "user", "content": f"TENANT_B_PAYLOAD_{i}"}],
                        },
                    )
                )
            return await asyncio.gather(*tasks)

    responses = asyncio.run(_run_concurrent())
    assert len(responses) == 20
    assert all(r.status_code == 200 for r in responses)

    # Verify strict tenant attribution in every response and zero cross-tenant Firestore leakage
    a_reqs = repo.list_usage_records(tid_a, limit=100)
    b_reqs = repo.list_usage_records(tid_b, limit=100)
    assert len(a_reqs) == 10
    assert len(b_reqs) == 10
    assert all(u.tenant_id == tid_a for u in a_reqs)
    assert all(u.tenant_id == tid_b for u in b_reqs)
    assert set(u.request_id for u in a_reqs).isdisjoint(set(u.request_id for u in b_reqs))
