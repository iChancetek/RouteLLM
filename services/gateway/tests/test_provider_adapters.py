"""Independent contract tests for all modular provider adapters (OpenAI, Anthropic, Gemini, DeepSeek, Kimi, GLM, Llama hosts, self-hosted)."""

from __future__ import annotations

import json
from typing import Any, Dict, List

import httpx
import pytest

from app.domain.providers import (
    CanonicalMessage,
    CanonicalRequest,
    CanonicalToolDefinition,
    ModelFamily,
    ProviderConnectionRecord,
    ProviderErrorKind,
    ProviderExecutionError,
    ProviderHealthStatus,
    ProviderProtocol,
    ServingProvider,
)
from app.providers.presets import get_provider_preset, infer_model_family
from app.providers.registry import ProviderAdapterFactory


def _make_connection(
    serving_provider: ServingProvider,
    *,
    base_url: str | None = None,
    region: str | None = None,
    auth_type: str = "bearer",
    custom_auth_header: str | None = None,
) -> ProviderConnectionRecord:
    preset = get_provider_preset(serving_provider)
    resolved_url = base_url or preset.default_base_url or "https://selfhosted.local/v1"
    return ProviderConnectionRecord(
        connectionId=f"prov_{serving_provider.value}",
        tenantId="personal_test",
        name=preset.display_name,
        servingProvider=serving_provider,
        protocol=preset.protocol,
        baseUrl=resolved_url,
        region=region,
        authType=auth_type,  # type: ignore[arg-type]
        customAuthHeader=custom_auth_header,
        secretRef="local-vault://test/versions/1",
        maskedKey="••••1234",
        createdBy="uid_test",
    )


@pytest.mark.asyncio
async def test_openai_adapter_discovery_invoke_stream_embed_and_errors():
    captured_requests: List[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "gpt-4o-mini"},
                        {"id": "text-embedding-3-small"},
                    ]
                },
            )
        if request.url.path.endswith("/embeddings"):
            return httpx.Response(
                200,
                json={
                    "model": "text-embedding-3-small",
                    "data": [{"embedding": [0.1, 0.2, 0.3]}],
                    "usage": {"prompt_tokens": 5, "total_tokens": 5},
                },
            )
        if request.url.path.endswith("/chat/completions"):
            body = json.loads(request.content.decode())
            if body.get("stream"):
                sse = (
                    'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n'
                    'data: {"choices":[{"delta":{"content":"RouteLLM"},"finish_reason":"stop"}]}\n\n'
                    'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":4,"total_tokens":14}}\n\n'
                    "data: [DONE]\n\n"
                )
                return httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"})
            return httpx.Response(
                200,
                json={
                    "id": "chatcmpl-123",
                    "model": "gpt-4o-mini",
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "OK",
                                "tool_calls": [
                                    {
                                        "id": "call_1",
                                        "type": "function",
                                        "function": {
                                            "name": "get_weather",
                                            "arguments": '{"city":"Atlanta"}',
                                        },
                                    }
                                ],
                            },
                            "finish_reason": "tool_calls",
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 12,
                        "completion_tokens": 8,
                        "total_tokens": 20,
                        "prompt_tokens_details": {"cached_tokens": 4},
                    },
                },
            )
        return httpx.Response(404)

    factory = ProviderAdapterFactory(transport=httpx.MockTransport(handler))
    conn = _make_connection(ServingProvider.OPENAI)
    adapter = factory.get_adapter(conn)

    # Discovery
    models = await adapter.discover_models(conn, "sk-test")
    assert len(models) == 2
    assert models[0].model_family == ModelFamily.OPENAI
    assert models[1].supports_embeddings is True
    assert models[0].input_price_per_million_usd is None  # Never fabricated

    # Invoke with tools
    req = CanonicalRequest(
        model="gpt-4o-mini",
        messages=[CanonicalMessage(role="user", content="Weather in Atlanta?")],
        tools=[
            CanonicalToolDefinition(
                name="get_weather",
                description="Fetch weather",
                parameters={"type": "object", "properties": {"city": {"type": "string"}}},
            )
        ],
    )
    resp = await adapter.invoke(conn, "sk-test", req)
    assert resp.serving_provider == ServingProvider.OPENAI
    assert resp.model_family == ModelFamily.OPENAI
    assert resp.usage.cached_tokens == 4
    assert len(resp.tool_calls) == 1
    assert resp.tool_calls[0].name == "get_weather"
    assert captured_requests[-1].headers["authorization"] == "Bearer sk-test"

    # Stream
    events = [ev async for ev in adapter.stream(conn, "sk-test", req)]
    text = "".join(e.delta_text or "" for e in events if e.event_type == "text_delta")
    assert text == "Hello RouteLLM"
    usage_events = [e for e in events if e.event_type == "usage"]
    assert usage_events and usage_events[0].usage and usage_events[0].usage.total_tokens == 14

    # Embeddings
    emb = await adapter.embed(conn, "sk-test", model="text-embedding-3-small", inputs=["hello"], dimensions=3)
    assert emb.dimensions == 3
    assert emb.embeddings == [[0.1, 0.2, 0.3]]

    # Normalized error classification: 429 rate limit with Retry-After
    def rate_limit_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(429, text="rate limited", headers={"retry-after": "15"})

    rl_adapter = ProviderAdapterFactory(transport=httpx.MockTransport(rate_limit_handler)).get_adapter(conn)
    with pytest.raises(ProviderExecutionError) as exc_info:
        await rl_adapter.invoke(conn, "sk-test", req)
    assert exc_info.value.kind == ProviderErrorKind.RATE_LIMIT
    assert exc_info.value.retryable is True
    assert exc_info.value.retry_after_seconds == 15.0

    # 401 auth error is non-retryable
    def auth_fail_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="invalid api key")

    auth_adapter = ProviderAdapterFactory(transport=httpx.MockTransport(auth_fail_handler)).get_adapter(conn)
    health = await auth_adapter.health_check(conn, "sk-bad")
    assert health.status == ProviderHealthStatus.UNHEALTHY


@pytest.mark.asyncio
async def test_anthropic_native_messages_adapter_protocol_and_sse():
    seen_payload: Dict[str, Any] = {}
    seen_headers: Dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.update(dict(request.headers))
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={"data": [{"id": "claude-sonnet-4-20250514", "display_name": "Claude Sonnet 4"}]},
            )
        if request.url.path.endswith("/messages"):
            body = json.loads(request.content.decode())
            seen_payload.clear()
            seen_payload.update(body)
            if body.get("stream"):
                sse = (
                    'data: {"type":"message_start","message":{"usage":{"input_tokens":20}}}\n\n'
                    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Claude "}}\n\n'
                    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Native"}}\n\n'
                    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}\n\n'
                    'data: {"type":"message_stop"}\n\n'
                )
                return httpx.Response(200, text=sse)
            return httpx.Response(
                200,
                json={
                    "id": "msg_01",
                    "model": "claude-sonnet-4-20250514",
                    "content": [
                        {"type": "text", "text": "Checking tool"},
                        {"type": "tool_use", "id": "toolu_1", "name": "lookup", "input": {"q": "docs"}},
                    ],
                    "stop_reason": "tool_use",
                    "usage": {
                        "input_tokens": 25,
                        "output_tokens": 15,
                        "cache_read_input_tokens": 10,
                    },
                },
            )
        return httpx.Response(404)

    factory = ProviderAdapterFactory(transport=httpx.MockTransport(handler))
    conn = _make_connection(ServingProvider.ANTHROPIC, auth_type="x_api_key")
    adapter = factory.get_adapter(conn)

    models = await adapter.discover_models(conn, "sk-ant-test")
    assert len(models) == 1
    assert models[0].model_family == ModelFamily.CLAUDE
    assert seen_headers.get("x-api-key") == "sk-ant-test"
    assert seen_headers.get("anthropic-version") == "2023-06-01"

    req = CanonicalRequest(
        model="claude-sonnet-4-20250514",
        messages=[
            CanonicalMessage(role="system", content="You are terse."),
            CanonicalMessage(role="user", content="Search docs"),
        ],
        tools=[CanonicalToolDefinition(name="lookup", description="Search", parameters={"type": "object"})],
    )
    resp = await adapter.invoke(conn, "sk-ant-test", req)
    assert seen_payload["system"] == "You are terse."
    assert seen_payload["tools"][0]["input_schema"] == {"type": "object"}
    assert resp.content == "Checking tool"
    assert resp.tool_calls[0].name == "lookup"
    assert resp.usage.cached_tokens == 10

    stream_events = [e async for e in adapter.stream(conn, "sk-ant-test", req)]
    assert "".join(e.delta_text or "" for e in stream_events if e.event_type == "text_delta") == "Claude Native"


@pytest.mark.asyncio
async def test_gemini_native_adapter_discovery_invoke_and_sse():
    seen_headers: Dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.update(dict(request.headers))
        if request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={
                    "models": [
                        {
                            "name": "models/gemini-2.5-pro",
                            "displayName": "Gemini 2.5 Pro",
                            "inputTokenLimit": 1048576,
                            "outputTokenLimit": 65536,
                            "supportedGenerationMethods": ["generateContent"],
                        }
                    ]
                },
            )
        if ":streamGenerateContent" in str(request.url):
            sse = (
                'data: {"candidates":[{"content":{"parts":[{"text":"Gemini "}]},"finishReason":null}]}\n\n'
                'data: {"candidates":[{"content":{"parts":[{"text":"SSE"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":3,"totalTokenCount":12}}\n\n'
            )
            return httpx.Response(200, text=sse)
        if ":generateContent" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"text": "Hello from Gemini"},
                                    {"functionCall": {"name": "calc", "args": {"x": 2}}},
                                ]
                            },
                            "finishReason": "STOP",
                        }
                    ],
                    "usageMetadata": {
                        "promptTokenCount": 14,
                        "candidatesTokenCount": 6,
                        "totalTokenCount": 20,
                    },
                },
            )
        return httpx.Response(404)

    factory = ProviderAdapterFactory(transport=httpx.MockTransport(handler))
    conn = _make_connection(ServingProvider.GEMINI)
    adapter = factory.get_adapter(conn)

    models = await adapter.discover_models(conn, "gem-key")
    assert len(models) == 1
    assert models[0].model_id == "gemini-2.5-pro"
    assert models[0].model_family == ModelFamily.GEMINI
    assert models[0].context_window == 1048576
    assert models[0].max_output_tokens == 65536
    assert seen_headers.get("x-goog-api-key") == "gem-key"

    req = CanonicalRequest(
        model="gemini-2.5-pro",
        messages=[
            CanonicalMessage(role="system", content="System instruction"),
            CanonicalMessage(role="user", content="Hi"),
        ],
    )
    resp = await adapter.invoke(conn, "gem-key", req)
    assert resp.content == "Hello from Gemini"
    assert resp.tool_calls[0].name == "calc"
    assert resp.usage.total_tokens == 20

    stream_events = [e async for e in adapter.stream(conn, "gem-key", req)]
    assert "".join(e.delta_text or "" for e in stream_events if e.event_type == "text_delta") == "Gemini SSE"


@pytest.mark.asyncio
async def test_deepseek_kimi_glm_llama_hosts_and_self_hosted_distinction():
    """Verify DeepSeek reasoning, Kimi, GLM, multi-host Llama, and self-hosted vLLM/SGLang/TensorRT-LLM."""
    # DeepSeek preserves reasoning_content
    def deepseek_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/chat/completions"):
            return httpx.Response(
                200,
                json={
                    "id": "ds-1",
                    "model": "deepseek-reasoner",
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "42",
                                "reasoning_content": "Step 1: compute answer.",
                            },
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 5, "completion_tokens": 10, "total_tokens": 15},
                },
            )
        return httpx.Response(200, json={"data": [{"id": "deepseek-reasoner"}, {"id": "deepseek-chat"}]})

    ds_conn = _make_connection(ServingProvider.DEEPSEEK)
    ds_adapter = ProviderAdapterFactory(transport=httpx.MockTransport(deepseek_handler)).get_adapter(ds_conn)
    ds_resp = await ds_adapter.invoke(
        ds_conn,
        "ds-key",
        CanonicalRequest(model="deepseek-reasoner", messages=[CanonicalMessage(role="user", content="Answer?")]),
    )
    assert ds_resp.model_family == ModelFamily.DEEPSEEK
    assert ds_resp.reasoning_content == "Step 1: compute answer."
    assert ds_resp.content == "42"

    # Kimi (Moonshot AI), GLM (Z.ai / Zhipu), Groq/Together/Fireworks/DeepInfra (Llama), vLLM (self-hosted)
    cases = [
        (ServingProvider.MOONSHOT, "kimi-k2-0711-preview", ModelFamily.KIMI, None),
        (ServingProvider.ZHIPU, "glm-4.5", ModelFamily.GLM, None),
        (ServingProvider.GROQ, "llama-3.3-70b-versatile", ModelFamily.LLAMA, 131072),
        (ServingProvider.TOGETHER, "meta-llama/Llama-3.3-70B-Instruct-Turbo", ModelFamily.LLAMA, 131072),
        (ServingProvider.FIREWORKS, "accounts/fireworks/models/llama-v3p3-70b-instruct", ModelFamily.LLAMA, 131072),
        (ServingProvider.DEEPINFRA, "meta-llama/Llama-3.3-70B-Instruct", ModelFamily.LLAMA, 131072),
        (ServingProvider.SELF_HOSTED_VLLM, "meta-llama/Llama-3.1-8B-Instruct", ModelFamily.LLAMA, 65536),
        (ServingProvider.SELF_HOSTED_SGLANG, "zai-org/GLM-4.5-Air", ModelFamily.GLM, 128000),
        (ServingProvider.SELF_HOSTED_TENSORRT, "deepseek-ai/DeepSeek-R1-Distill-Llama-70B", ModelFamily.DEEPSEEK, 32768),
    ]

    for serving_provider, model_id, expected_family, ctx_len in cases:
        def make_handler(mid: str, ctx: int | None):
            def _h(_: httpx.Request) -> httpx.Response:
                item: Dict[str, Any] = {"id": mid}
                if ctx is not None:
                    item["max_model_len"] = ctx
                return httpx.Response(200, json={"data": [item]})
            return _h

        conn = _make_connection(
            serving_provider,
            base_url=get_provider_preset(serving_provider).default_base_url or "https://gpu.internal/v1",
            auth_type="none" if get_provider_preset(serving_provider).is_self_hosted else "bearer",
        )
        adapter = ProviderAdapterFactory(
            transport=httpx.MockTransport(make_handler(model_id, ctx_len))
        ).get_adapter(conn)
        discovered = await adapter.discover_models(conn, None if conn.auth_type == "none" else "test-key")
        assert len(discovered) == 1
        assert discovered[0].model_id == model_id
        assert discovered[0].model_family == expected_family
        assert discovered[0].context_window == ctx_len
        assert infer_model_family(model_id, serving_provider) == expected_family

