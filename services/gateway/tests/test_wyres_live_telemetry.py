"""Regression tests for WYRES live telemetry across RouteLLM Gateway & Multi-Agent Pipelines."""

from __future__ import annotations

import json
from typing import Any, Dict, List

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.main import create_app
from app.observability.exporter import BoundedAsyncOTLPExporter
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

USERS = {
    "tok-owner": {"uid": "uid_wyres_owner", "email": "owner@chancetek.com"},
}


def _verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def test_wyres_live_telemetry_exports_gateway_and_agentic_pipeline_spans():
    wyres_received: List[Dict[str, Any]] = []

    def wyres_transport(request: httpx.Request) -> httpx.Response:
        wyres_received.append(
            {
                "url": str(request.url),
                "auth": request.headers.get("authorization"),
                "project": request.headers.get("x-wyres-project"),
                "env": request.headers.get("x-wyres-environment"),
                "payload": json.loads(request.content.decode("utf-8")),
            }
        )
        return httpx.Response(200, json={"partialSuccess": {}})

    def llm_transport(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "gpt-4o-mini"}]})
        if request.url.path.endswith("/chat/completions"):
            body = json.loads(request.content.decode("utf-8"))
            return httpx.Response(
                200,
                json={
                    "id": "cmpl-wyres",
                    "model": body["model"],
                    "choices": [
                        {
                            "message": {"role": "assistant", "content": "Agent step complete."},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 30, "completion_tokens": 12, "total_tokens": 42},
                },
            )
        return httpx.Response(200, json={"data": []})

    live_settings = Settings(
        ROUTELLM_ENV="production",
        ROUTELLM_API_KEY_PEPPER="wyres-test-pepper",
        WYRES_TRACING=True,
        WYRES_API_KEY="wyr_test_demo_000000000000",
        WYRES_PROJECT="routellm-us",
        WYRES_ENVIRONMENT="production",
        WYRES_ENDPOINT="https://wyres.us/v1/traces",
    )

    exporter = BoundedAsyncOTLPExporter(transport=httpx.MockTransport(wyres_transport))
    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("wyres-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(llm_transport)),
        circuit_breakers=CircuitBreakerRegistry(),
        otlp_exporter=exporter,
        settings=live_settings,
    )

    with TestClient(app) as c:
        tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-owner"}).json()[
            "personalTenant"
        ]["tenantId"]
        h = {"Authorization": "Bearer tok-owner", "X-Tenant-Id": tid}

        # 1. Status endpoint reports live WYRES config without leaking plaintext key
        status_res = c.get("/v1/integrations/wyres/status", headers=h)
        assert status_res.status_code == 200, status_res.text
        st = status_res.json()
        assert st["tracingEnabled"] is True
        assert st["project"] == "routellm-us"
        assert st["endpointUrl"] == "https://wyres.us/v1/traces"
        assert "wyr_test_demo_000000000000" not in json.dumps(st)

        # 2. Direct live connectivity test delivers span to WYRES
        test_res = c.post("/v1/integrations/wyres/test", headers=h)
        assert test_res.status_code == 200, test_res.text
        assert test_res.json()["ok"] is True
        assert wyres_received[-1]["url"] == "https://wyres.us/v1/traces"
        assert wyres_received[-1]["auth"] == "Bearer wyr_test_demo_000000000000"
        assert wyres_received[-1]["project"] == "routellm-us"

        # 3. Register provider + agent + multi-agent pipeline and execute
        c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "Workspace OpenAI",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-test-wyres-openai",
                "verifyOnCreate": True,
            },
        )
        ag = c.post(
            "/v1/agents",
            headers=h,
            json={
                "name": "FinOps Analyst Agent",
                "roleDescription": "Analyzes routing telemetry",
                "preferredModelOrAlias": "auto",
            },
        ).json()
        pipe = c.post(
            "/v1/pipelines",
            headers=h,
            json={
                "name": "FinOps Multi-Agent Pipeline",
                "topology": "sequential",
                "steps": [
                    {
                        "stepId": "step_analyze",
                        "name": "Analyze Spend",
                        "agentId": ag["agentId"],
                        "promptTemplate": "Analyze: {{input}}",
                    }
                ],
            },
        ).json()

        exec_res = c.post(
            f"/v1/pipelines/{pipe['pipelineId']}/execute",
            headers=h,
            json={"inputText": "Summarize Q4 inference savings"},
        )
        assert exec_res.status_code == 200, exec_res.text
        assert exec_res.json()["status"] == "completed"

        # Verify spans received include gateway chat, agent step, and parent pipeline spans
        span_names = [
            item["payload"]["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["name"]
            for item in wyres_received
        ]
        assert "routellm.wyres.connectivity_test" in span_names
        assert "routellm.gateway.v1.chat.completions" in span_names
        assert "routellm.agent.step.step_analyze" in span_names
        assert "routellm.pipeline.sequential" in span_names

        # Verify correlated traceId links parent pipeline -> child agent step -> gateway LLM call
        spans_by_name = {
            item["payload"]["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["name"]: item[
                "payload"
            ]["resourceSpans"][0]["scopeSpans"][0]["spans"][0]
            for item in wyres_received
        }
        pipe_span = spans_by_name["routellm.pipeline.sequential"]
        step_span = spans_by_name["routellm.agent.step.step_analyze"]
        gw_span = spans_by_name["routellm.gateway.v1.chat.completions"]

        assert step_span["traceId"] == pipe_span["traceId"]
        assert step_span["parentSpanId"] == pipe_span["spanId"]
        assert gw_span["traceId"] == pipe_span["traceId"]
        assert gw_span["parentSpanId"] == step_span["spanId"]
