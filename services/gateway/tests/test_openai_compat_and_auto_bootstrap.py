"""Regression tests for OpenAI max_completion_tokens translation, non-chat filtering, and Auto bootstrap."""

from __future__ import annotations

import json
from typing import Any, Dict, List

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import LocalEncryptedSecretStore
from app.main import create_app
from app.providers.openai_compat import (
    OpenAICompatibleAdapter,
    classify_non_chat_model_modality,
    uses_max_completion_tokens,
)
from app.providers.registry import ProviderAdapterFactory
from app.repositories.memory_repo import InMemoryRouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

USERS = {
    "tok-owner": {"uid": "uid_auto_owner", "email": "owner@chancetek.com"},
}


def _verifier(tok: str) -> Dict[str, Any]:
    if tok not in USERS:
        raise ValueError("invalid")
    return USERS[tok]


def test_openai_max_completion_tokens_detection_and_non_chat_classification():
    assert uses_max_completion_tokens("gpt-5") is True
    assert uses_max_completion_tokens("gpt-5-mini") is True
    assert uses_max_completion_tokens("gpt-6.1-terra") is True
    assert uses_max_completion_tokens("openai/chat-latest") is True
    assert uses_max_completion_tokens("o3-mini") is True
    assert uses_max_completion_tokens("o4-mini") is True
    assert uses_max_completion_tokens("gpt-4o-mini") is False

    assert classify_non_chat_model_modality("tts-1") == "audio_tts"
    assert classify_non_chat_model_modality("whisper-1") == "audio_stt"
    assert classify_non_chat_model_modality("dall-e-3") == "image_generation"
    assert classify_non_chat_model_modality("gpt-image-1") == "image_generation"
    assert classify_non_chat_model_modality("sora-2") == "video_generation"
    assert classify_non_chat_model_modality("gpt-realtime-2.1-mini") == "audio_realtime"
    assert classify_non_chat_model_modality("omni-moderation-latest") == "moderation"
    assert classify_non_chat_model_modality("babbage-002") == "completions_legacy"
    assert classify_non_chat_model_modality("gpt-3.5-turbo-instruct") == "completions_legacy"
    assert classify_non_chat_model_modality("codex-mini-latest") == "responses_only"
    assert classify_non_chat_model_modality("gpt-4o-mini") is None
    assert classify_non_chat_model_modality("gpt-5.4-mini") is None
    assert classify_non_chat_model_modality("gpt-6.1-terra") is None
    assert classify_non_chat_model_modality("chat-latest") is None
    assert classify_non_chat_model_modality("meta-llama/Llama-3.3-70B-Instruct-Turbo") is None

    adapter = OpenAICompatibleAdapter()
    parsed = adapter._parse_usage({"input_tokens": 50, "output_tokens": 25})
    assert parsed.input_tokens == 50
    assert parsed.output_tokens == 25
    assert parsed.total_tokens == 75


def test_openai_adapter_translates_max_tokens_and_retries_400_parameter_mismatch():
    """Verify proactive max_completion_tokens for chat-latest AND automatic 400 retry for unknown future models."""
    seen_payloads: List[Dict[str, Any]] = []

    def transport_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/chat/completions"):
            body = json.loads(request.content.decode("utf-8"))
            seen_payloads.append(body)
            # Simulate an unrecognised future model that rejects max_tokens + custom temperature
            if body.get("model") == "future-reasoning-x" and (
                "max_tokens" in body or "temperature" in body
            ):
                return httpx.Response(
                    400,
                    json={
                        "error": {
                            "message": "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead. Also 'temperature' is not supported.",
                            "type": "invalid_request_error",
                        }
                    },
                )
            return httpx.Response(
                200,
                json={
                    "id": "cmpl-ok",
                    "model": body["model"],
                    "choices": [
                        {
                            "message": {"role": "assistant", "content": "Connected!"},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 12, "completion_tokens": 4, "total_tokens": 16},
                },
            )
        return httpx.Response(200, json={"data": []})

    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("openai-compat-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="compat-pepper"),
    )

    with TestClient(app) as c:
        tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-owner"}).json()[
            "personalTenant"
        ]["tenantId"]
        h = {"Authorization": "Bearer tok-owner", "X-Tenant-Id": tid}

        c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "OpenAI",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-test-openai-key",
            },
        )

        # 1. Proactive translation on chat-latest
        r1 = c.post(
            "/v1/chat/completions",
            headers=h,
            json={
                "model": "openai/chat-latest",
                "max_tokens": 48,
                "messages": [{"role": "user", "content": "Hello"}],
            },
        )
        assert r1.status_code == 200, r1.text
        assert "max_completion_tokens" in seen_payloads[0]
        assert "max_tokens" not in seen_payloads[0]
        assert seen_payloads[0]["max_completion_tokens"] == 48

        # 2. Automatic transparent 400 retry on future model rejecting max_tokens & temperature
        r2 = c.post(
            "/v1/chat/completions",
            headers=h,
            json={
                "model": "openai/future-reasoning-x",
                "max_tokens": 64,
                "temperature": 0.2,
                "messages": [{"role": "user", "content": "Hello future"}],
            },
        )
        assert r2.status_code == 200, r2.text
        assert len(seen_payloads) == 3
        assert "max_completion_tokens" in seen_payloads[2]
        assert "max_tokens" not in seen_payloads[2]
        assert "temperature" not in seen_payloads[2]


def test_auto_mode_works_with_zero_discovered_models_and_filters_non_chat_models():
    """Auto Mode works out-of-the-box before Discover Models and never picks non-chat OpenAI models."""
    invoked_models: List[str] = []

    def transport_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "babbage-002"},
                        {"id": "tts-1"},
                        {"id": "whisper-1"},
                        {"id": "dall-e-3"},
                        {"id": "gpt-realtime-2.1-mini"},
                        {"id": "omni-moderation-latest"},
                        {"id": "codex-mini-latest"},
                        {"id": "gpt-4o-mini"},
                    ]
                },
            )
        if request.url.path.endswith("/chat/completions"):
            body = json.loads(request.content.decode("utf-8"))
            invoked_models.append(body["model"])
            return httpx.Response(
                200,
                json={
                    "id": "cmpl-auto",
                    "model": body["model"],
                    "choices": [
                        {
                            "message": {"role": "assistant", "content": "Auto mode ready."},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
                },
            )
        return httpx.Response(200, json={"data": []})

    app = create_app(
        repository=InMemoryRouteLLMRepository(),
        token_verifier=_verifier,
        secret_store=LocalEncryptedSecretStore("auto-boot-vault"),
        adapter_factory=ProviderAdapterFactory(transport=httpx.MockTransport(transport_handler)),
        circuit_breakers=CircuitBreakerRegistry(),
        settings=Settings(environment="test", api_key_pepper="boot-pepper"),
    )

    with TestClient(app) as c:
        tid = c.post("/v1/tenants/bootstrap", headers={"Authorization": "Bearer tok-owner"}).json()[
            "personalTenant"
        ]["tenantId"]
        h = {"Authorization": "Bearer tok-owner", "X-Tenant-Id": tid}

        conn_id = c.post(
            "/v1/providers",
            headers=h,
            json={
                "name": "OpenAI",
                "servingProvider": "openai",
                "baseUrl": "https://api.openai.com/v1",
                "apiKey": "sk-test-openai-key",
            },
        ).json()["connectionId"]

        # 1. BEFORE clicking Discover Models (models == 0), Auto Mode still succeeds!
        r_before = c.post(
            "/v1/chat/completions",
            headers=h,
            json={
                "model": "auto",
                "routing_profile": "balanced",
                "max_tokens": 48,
                "messages": [{"role": "user", "content": "Confirm connection."}],
            },
        )
        assert r_before.status_code == 200, r_before.text
        assert invoked_models[-1] in ("gpt-4o-mini", "gpt-4o")

        # 2. AFTER running Discover Models containing non-chat models, Auto Mode ONLY routes to gpt-4o-mini
        disc = c.post(f"/v1/providers/{conn_id}/discover", headers=h)
        assert disc.status_code == 200
        assert disc.json()["discoveredCount"] == 8

        r_after = c.post(
            "/v1/chat/completions",
            headers=h,
            json={
                "model": "auto",
                "routing_profile": "balanced",
                "messages": [{"role": "user", "content": "Confirm chat routing."}],
            },
        )
        assert r_after.status_code == 200, r_after.text
        assert invoked_models[-1] == "gpt-4o-mini"

