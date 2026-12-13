"""Unit tests for the official RouteLLM Python SDK."""

from __future__ import annotations

import json

import httpx
import pytest

from routellm_sdk import RouteLLMAPIError, RouteLLMClient


def _mock_gateway(request: httpx.Request) -> httpx.Response:
    assert request.headers["authorization"] == "Bearer rllm_live_test_key"
    if request.url.path == "/v1/models":
        return httpx.Response(200, json=[{"modelId": "gpt-4o-mini", "servingProvider": "openai"}])
    if request.url.path == "/v1/chat/completions":
        body = json.loads(request.content.decode())
        if body["model"] == "fail/429":
            return httpx.Response(
                429,
                json={"detail": {"error": {"message": "Too many requests", "retryable": True, "request_id": "req_429"}}},
            )
        if body.get("stream"):
            sse = (
                'data: {"choices":[{"delta":{"content":"Py "}}]}\n\n'
                'data: {"choices":[{"delta":{"content":"SDK"}}]}\n\n'
                "data: [DONE]\n\n"
            )
            return httpx.Response(200, text=sse)
        return httpx.Response(
            200,
            json={"id": "chatcmpl-1", "choices": [{"message": {"content": "Hello PySDK"}}]},
        )
    if request.url.path == "/v1/responses":
        return httpx.Response(200, json={"id": "resp-1", "output_text": "Responses OK"})
    if request.url.path == "/v1/embeddings":
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [0.5, 0.5]}]})
    return httpx.Response(404)


def test_python_sdk_chat_stream_responses_embeddings_and_errors():
    client = RouteLLMClient(
        api_key="rllm_live_test_key",
        base_url="https://gateway.test",
        transport=httpx.MockTransport(_mock_gateway),
    )

    assert len(client.models.list()) == 1

    chat = client.chat.completions.create(
        model="openai/gpt-4o-mini",
        messages=[{"role": "user", "content": "Hi"}],
    )
    assert chat["choices"][0]["message"]["content"] == "Hello PySDK"

    chunks = list(
        client.chat.completions.create(
            model="openai/gpt-4o-mini",
            messages=[{"role": "user", "content": "Stream"}],
            stream=True,
        )
    )
    assert "".join(c["choices"][0]["delta"]["content"] for c in chunks) == "Py SDK"

    resp = client.responses.create(model="openai/gpt-4o-mini", input="Test")
    assert resp["output_text"] == "Responses OK"

    emb = client.embeddings.create(model="openai/text-embedding-3-small", input="vec")
    assert emb["data"][0]["embedding"] == [0.5, 0.5]

    with pytest.raises(RouteLLMAPIError) as exc:
        client.chat.completions.create(
            model="fail/429",
            messages=[{"role": "user", "content": "Limit"}],
        )
    assert exc.value.status_code == 429
    assert exc.value.retryable is True
    assert exc.value.request_id == "req_429"
    client.close()

