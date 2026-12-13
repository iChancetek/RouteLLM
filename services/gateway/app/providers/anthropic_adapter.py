"""Native Anthropic Messages API adapter (Claude model family)."""

from __future__ import annotations

import json
import time
import uuid
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import httpx

from app.domain.providers import (
    CanonicalMessage,
    CanonicalRequest,
    CanonicalResponse,
    CanonicalStreamEvent,
    CanonicalToolCall,
    CanonicalUsage,
    DiscoveredModel,
    MetadataProvenance,
    ModelFamily,
    ProviderConnectionRecord,
    ProviderErrorKind,
    ProviderExecutionError,
    ProviderHealthCheckResult,
    ProviderHealthStatus,
)
from app.providers.base import BaseProviderAdapter, classify_http_error

ANTHROPIC_VERSION = "2023-06-01"


class AnthropicAdapter(BaseProviderAdapter):
    """Native Anthropic Messages API translator with custom SSE and tool_use block support."""

    def _headers(self, secret: Optional[str]) -> Dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "anthropic-version": ANTHROPIC_VERSION,
        }
        if secret:
            headers["x-api-key"] = secret
        return headers

    def _endpoint(self, connection: ProviderConnectionRecord, suffix: str) -> str:
        return f"{connection.base_url.rstrip('/')}/{suffix.lstrip('/')}"

    def _translate_messages(
        self, messages: List[CanonicalMessage]
    ) -> Tuple[Optional[str], List[Dict[str, Any]]]:
        system_chunks: List[str] = []
        translated: List[Dict[str, Any]] = []

        for msg in messages:
            if msg.role == "system":
                if isinstance(msg.content, str) and msg.content:
                    system_chunks.append(msg.content)
                continue

            if msg.role == "tool":
                translated.append(
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "tool_result",
                                "tool_use_id": msg.tool_call_id or "",
                                "content": msg.content if isinstance(msg.content, str) else "",
                            }
                        ],
                    }
                )
                continue

            blocks: List[Dict[str, Any]] = []
            if isinstance(msg.content, str) and msg.content:
                blocks.append({"type": "text", "text": msg.content})
            elif isinstance(msg.content, list):
                for part in msg.content:
                    if part.type == "text" and part.text:
                        blocks.append({"type": "text", "text": part.text})
                    elif part.type == "image_url" and part.base64_data:
                        blocks.append(
                            {
                                "type": "image",
                                "source": {
                                    "type": "base64",
                                    "media_type": part.mime_type or "image/png",
                                    "data": part.base64_data,
                                },
                            }
                        )
                    elif part.type == "image_url" and part.url:
                        blocks.append(
                            {"type": "image", "source": {"type": "url", "url": part.url}}
                        )

            for tc in msg.tool_calls:
                try:
                    parsed_input = json.loads(tc.arguments_json)
                except json.JSONDecodeError:
                    parsed_input = {}
                blocks.append(
                    {
                        "type": "tool_use",
                        "id": tc.id,
                        "name": tc.name,
                        "input": parsed_input,
                    }
                )

            translated.append({"role": msg.role, "content": blocks or [{"type": "text", "text": ""}]})

        system_prompt = "\n\n".join(system_chunks) if system_chunks else None
        return system_prompt, translated

    def _build_payload(self, request: CanonicalRequest, *, stream: bool) -> Dict[str, Any]:
        system_prompt, messages = self._translate_messages(request.messages)
        payload: Dict[str, Any] = {
            "model": request.model,
            "messages": messages,
            "max_tokens": request.max_tokens or 4096,
            "stream": stream,
        }
        if system_prompt:
            payload["system"] = system_prompt
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.top_p is not None:
            payload["top_p"] = request.top_p
        if request.stop:
            payload["stop_sequences"] = request.stop
        if request.tools:
            payload["tools"] = [
                {
                    "name": t.name,
                    "description": t.description,
                    "input_schema": t.parameters or {"type": "object", "properties": {}},
                }
                for t in request.tools
            ]
        if request.provider_extensions:
            payload.update(request.provider_extensions)
        return payload

    async def discover_models(
        self, connection: ProviderConnectionRecord, secret: Optional[str]
    ) -> List[DiscoveredModel]:
        url = self._endpoint(connection, "/models")
        try:
            async with self._build_client() as client:
                res = await client.get(url, headers=self._headers(secret))
        except httpx.TimeoutException as exc:
            raise ProviderExecutionError(
                "Anthropic model discovery timed out.",
                kind=ProviderErrorKind.TIMEOUT,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderExecutionError(
                f"Anthropic network error: {exc}",
                kind=ProviderErrorKind.NETWORK_ERROR,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc

        if res.status_code >= 400:
            raise classify_http_error(
                res.status_code, res.text, connection.serving_provider.value, res.headers
            )

        data = res.json()
        models: List[DiscoveredModel] = []
        for item in data.get("data", []):
            model_id = str(item.get("id") or "").strip()
            if not model_id:
                continue
            models.append(
                DiscoveredModel(
                    model_id=model_id,
                    display_name=str(item.get("display_name") or model_id),
                    model_family=ModelFamily.CLAUDE,
                    modalities=["text", "image"],
                    supports_streaming=True,
                    supports_tools=True,
                    supports_vision=True,
                    metadata_provenance=MetadataProvenance.DISCOVERED_LIVE,
                    raw_provider_metadata=item,
                )
            )
        return models

    async def health_check(
        self, connection: ProviderConnectionRecord, secret: Optional[str]
    ) -> ProviderHealthCheckResult:
        started = time.perf_counter()
        try:
            models = await self.discover_models(connection, secret)
            return ProviderHealthCheckResult(
                connectionId=connection.connection_id,
                servingProvider=connection.serving_provider,
                status=ProviderHealthStatus.HEALTHY,
                latencyMs=round((time.perf_counter() - started) * 1000.0, 2),
                modelsAccessible=len(models),
            )
        except ProviderExecutionError as exc:
            return ProviderHealthCheckResult(
                connectionId=connection.connection_id,
                servingProvider=connection.serving_provider,
                status=(
                    ProviderHealthStatus.DEGRADED
                    if exc.kind == ProviderErrorKind.RATE_LIMIT
                    else ProviderHealthStatus.UNHEALTHY
                ),
                latencyMs=round((time.perf_counter() - started) * 1000.0, 2),
                errorMessage=exc.message,
            )

    async def invoke(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        request: CanonicalRequest,
    ) -> CanonicalResponse:
        url = self._endpoint(connection, "/messages")
        payload = self._build_payload(request, stream=False)
        started = time.perf_counter()
        async with self._build_client() as client:
            res = await client.post(url, headers=self._headers(secret), json=payload)

        if res.status_code >= 400:
            raise classify_http_error(
                res.status_code, res.text, connection.serving_provider.value, res.headers
            )

        data = res.json()
        text_parts: List[str] = []
        thinking_parts: List[str] = []
        tool_calls: List[CanonicalToolCall] = []

        for block in data.get("content") or []:
            btype = block.get("type")
            if btype == "text":
                text_parts.append(str(block.get("text") or ""))
            elif btype == "thinking":
                thinking_parts.append(str(block.get("thinking") or ""))
            elif btype == "tool_use":
                tool_calls.append(
                    CanonicalToolCall(
                        id=str(block.get("id") or f"toolu_{uuid.uuid4().hex[:8]}"),
                        name=str(block.get("name") or ""),
                        arguments_json=json.dumps(block.get("input") or {}),
                    )
                )

        usage_raw = data.get("usage") or {}
        in_tok = int(usage_raw.get("input_tokens", 0) or 0)
        out_tok = int(usage_raw.get("output_tokens", 0) or 0)
        cached_tok = usage_raw.get("cache_read_input_tokens")

        return CanonicalResponse(
            id=str(data.get("id") or f"msg_{uuid.uuid4().hex[:12]}"),
            model=str(data.get("model") or request.model),
            serving_provider=connection.serving_provider,
            model_family=ModelFamily.CLAUDE,
            content="".join(text_parts),
            reasoning_content="".join(thinking_parts) if thinking_parts else None,
            tool_calls=tool_calls,
            finish_reason=data.get("stop_reason"),
            usage=CanonicalUsage(
                input_tokens=in_tok,
                output_tokens=out_tok,
                total_tokens=in_tok + out_tok,
                cached_tokens=int(cached_tok) if cached_tok is not None else None,
            ),
            latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
            provider_metadata={"stop_sequence": data.get("stop_sequence")},
        )

    async def stream(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        request: CanonicalRequest,
    ) -> AsyncIterator[CanonicalStreamEvent]:
        url = self._endpoint(connection, "/messages")
        payload = self._build_payload(request, stream=True)
        input_tokens = 0

        async with self._build_client() as client:
            async with client.stream(
                "POST", url, headers=self._headers(secret), json=payload
            ) as res:
                if res.status_code >= 400:
                    raw = (await res.aread()).decode("utf-8", errors="replace")
                    raise classify_http_error(
                        res.status_code, raw, connection.serving_provider.value, res.headers
                    )

                async for line in res.aiter_lines():
                    stripped = line.strip()
                    if not stripped.startswith("data:"):
                        continue
                    data_str = stripped.removeprefix("data:").strip()
                    if not data_str:
                        continue
                    event = json.loads(data_str)
                    etype = event.get("type")

                    if etype == "message_start":
                        usage = (event.get("message") or {}).get("usage") or {}
                        input_tokens = int(usage.get("input_tokens", 0) or 0)
                    elif etype == "content_block_start":
                        cb = event.get("content_block") or {}
                        if cb.get("type") == "tool_use":
                            yield CanonicalStreamEvent(
                                event_type="tool_call_delta",
                                tool_call_index=event.get("index", 0),
                                tool_call_id=cb.get("id"),
                                tool_call_name=cb.get("name"),
                            )
                    elif etype == "content_block_delta":
                        delta = event.get("delta") or {}
                        dtype = delta.get("type")
                        if dtype == "text_delta":
                            yield CanonicalStreamEvent(
                                event_type="text_delta",
                                delta_text=str(delta.get("text") or ""),
                            )
                        elif dtype == "thinking_delta":
                            yield CanonicalStreamEvent(
                                event_type="reasoning_delta",
                                reasoning_delta=str(delta.get("thinking") or ""),
                            )
                        elif dtype == "input_json_delta":
                            yield CanonicalStreamEvent(
                                event_type="tool_call_delta",
                                tool_call_index=event.get("index", 0),
                                tool_call_arguments_delta=str(delta.get("partial_json") or ""),
                            )
                    elif etype == "message_delta":
                        usage = event.get("usage") or {}
                        out_tok = int(usage.get("output_tokens", 0) or 0)
                        yield CanonicalStreamEvent(
                            event_type="usage",
                            usage=CanonicalUsage(
                                input_tokens=input_tokens,
                                output_tokens=out_tok,
                                total_tokens=input_tokens + out_tok,
                            ),
                        )
                        stop_reason = (event.get("delta") or {}).get("stop_reason")
                        if stop_reason:
                            yield CanonicalStreamEvent(
                                event_type="done", finish_reason=str(stop_reason)
                            )
                    elif etype == "message_stop":
                        yield CanonicalStreamEvent(event_type="done")
                        return

