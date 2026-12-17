"""OpenAI-compatible provider adapter serving OpenAI, DeepSeek, Kimi, GLM, Llama hosts, and self-hosted engines."""

from __future__ import annotations

import json
import time
import uuid
from typing import Any, AsyncIterator, Dict, List, Optional

import httpx

from app.domain.providers import (
    CanonicalEmbeddingResponse,
    CanonicalMessage,
    CanonicalRequest,
    CanonicalResponse,
    CanonicalStreamEvent,
    CanonicalToolCall,
    CanonicalUsage,
    DiscoveredModel,
    MetadataProvenance,
    ProviderConnectionRecord,
    ProviderErrorKind,
    ProviderExecutionError,
    ProviderHealthCheckResult,
    ProviderHealthStatus,
)
from app.providers.base import BaseProviderAdapter, classify_http_error
from app.providers.presets import infer_model_family
from app.providers.self_hosted import build_self_hosted_engine_extensions


_MAX_COMPLETION_TOKEN_PREFIXES = (
    "gpt-5",
    "gpt-6",
    "o1",
    "o3",
    "o4",
    "chatgpt-",
    "chat-latest",
)


def uses_max_completion_tokens(
    model_id: str, connection: Optional[ProviderConnectionRecord] = None
) -> bool:
    """Return True for OpenAI models that require `max_completion_tokens` instead of `max_tokens`."""
    if connection is not None and connection.serving_provider.value != "openai":
        return False
    lower = model_id.strip().lower()
    if "/" in lower:
        lower = lower.split("/", 1)[1]
    return lower.startswith(_MAX_COMPLETION_TOKEN_PREFIXES) or "-chat-latest" in lower


def classify_non_chat_model_modality(model_id: str) -> Optional[str]:
    """Identify models returned by /v1/models that do NOT support /v1/chat/completions."""
    lower = model_id.strip().lower()
    if "/" in lower:
        lower = lower.split("/", 1)[1]
    if "embed" in lower:
        return "embedding"
    if lower.startswith("tts-") or "-tts" in lower:
        return "audio_tts"
    if "whisper" in lower or "transcribe" in lower:
        return "audio_stt"
    if lower.startswith(("dall-e", "gpt-image", "chatgpt-image")):
        return "image_generation"
    if lower.startswith("sora"):
        return "video_generation"
    if "realtime" in lower or lower.startswith(("gpt-live", "gpt-audio")) or "-audio-preview" in lower:
        return "audio_realtime"
    if "moderation" in lower:
        return "moderation"
    if (
        lower.startswith(
            (
                "babbage-",
                "davinci-",
                "text-davinci-",
                "text-curie-",
                "text-babbage-",
                "text-ada-",
                "gpt-3.5-turbo-instruct",
            )
        )
    ):
        return "completions_legacy"
    if "codex" in lower or "computer-use" in lower:
        return "responses_only"
    return None


def _adapt_payload_after_400(payload: Dict[str, Any], error_text: str) -> Optional[Dict[str, Any]]:
    """Transparently adapt legacy OpenAI parameters when a newer model rejects them with 400."""
    lower = (error_text or "").lower()
    updated = dict(payload)
    changed = False

    if "max_tokens" in updated and (
        "max_completion_tokens" in lower
        or ("max_tokens" in lower and "not supported" in lower)
    ):
        updated["max_completion_tokens"] = updated.pop("max_tokens")
        changed = True

    if "temperature" in updated and "temperature" in lower and (
        "not supported" in lower or "only the default" in lower or "unsupported" in lower
    ):
        updated.pop("temperature", None)
        changed = True

    if "top_p" in updated and "top_p" in lower and (
        "not supported" in lower or "unsupported" in lower
    ):
        updated.pop("top_p", None)
        changed = True

    return updated if changed else None


class OpenAICompatibleAdapter(BaseProviderAdapter):
    """Protocol adapter for OpenAI and verified OpenAI-compatible inference providers."""

    def _headers(
        self, connection: ProviderConnectionRecord, secret: Optional[str]
    ) -> Dict[str, str]:
        headers: Dict[str, str] = {"Content-Type": "application/json"}
        if secret:
            if connection.auth_type == "custom_header" and connection.custom_auth_header:
                headers[connection.custom_auth_header] = secret
            elif connection.auth_type != "none":
                headers["Authorization"] = f"Bearer {secret}"
        return headers

    def _endpoint(self, connection: ProviderConnectionRecord, suffix: str) -> str:
        return f"{connection.base_url.rstrip('/')}/{suffix.lstrip('/')}"

    def _translate_messages(self, messages: List[CanonicalMessage]) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for msg in messages:
            item: Dict[str, Any] = {"role": msg.role}
            if isinstance(msg.content, str):
                item["content"] = msg.content
            else:
                parts: List[Dict[str, Any]] = []
                for part in msg.content:
                    if part.type == "text" and part.text is not None:
                        parts.append({"type": "text", "text": part.text})
                    elif part.type == "image_url":
                        url = part.url
                        if not url and part.base64_data:
                            mime = part.mime_type or "image/png"
                            url = f"data:{mime};base64,{part.base64_data}"
                        if url:
                            parts.append({"type": "image_url", "image_url": {"url": url}})
                item["content"] = parts

            if msg.name:
                item["name"] = msg.name
            if msg.tool_call_id:
                item["tool_call_id"] = msg.tool_call_id
            if msg.tool_calls:
                item["tool_calls"] = [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {"name": tc.name, "arguments": tc.arguments_json},
                    }
                    for tc in msg.tool_calls
                ]
            out.append(item)
        return out

    def _build_chat_payload(
        self,
        request: CanonicalRequest,
        *,
        stream: bool,
        connection: Optional[ProviderConnectionRecord] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "model": request.model,
            "messages": self._translate_messages(request.messages),
            "stream": stream,
        }
        if stream:
            payload["stream_options"] = {"include_usage": True}
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.top_p is not None:
            payload["top_p"] = request.top_p
        if request.max_tokens is not None:
            if uses_max_completion_tokens(request.model, connection):
                payload["max_completion_tokens"] = request.max_tokens
            else:
                payload["max_tokens"] = request.max_tokens
        if request.stop:
            payload["stop"] = request.stop
        if request.tools:
            payload["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.parameters,
                    },
                }
                for t in request.tools
            ]
        if request.tool_choice is not None:
            payload["tool_choice"] = request.tool_choice
        if request.response_format is not None:
            if request.response_format.type == "json_schema" and request.response_format.json_schema:
                payload["response_format"] = {
                    "type": "json_schema",
                    "json_schema": request.response_format.json_schema,
                }
            elif request.response_format.type != "text":
                payload["response_format"] = {"type": request.response_format.type}
        if request.reasoning_effort:
            payload["reasoning_effort"] = request.reasoning_effort
        if connection is not None:
            sh_ext = build_self_hosted_engine_extensions(
                connection.serving_provider,
                request,
                quantization_hint=request.metadata.get("quantization_hint"),
            )
            if sh_ext:
                payload.update(sh_ext)
        if request.provider_extensions:
            payload.update(request.provider_extensions)
        return payload

    def _parse_usage(self, raw_usage: Optional[Dict[str, Any]]) -> CanonicalUsage:
        if not raw_usage:
            return CanonicalUsage()
        prompt_tokens = int(
            raw_usage.get("prompt_tokens") or raw_usage.get("input_tokens") or 0
        )
        completion_tokens = int(
            raw_usage.get("completion_tokens") or raw_usage.get("output_tokens") or 0
        )
        total_tokens = int(
            raw_usage.get("total_tokens") or (prompt_tokens + completion_tokens) or 0
        )
        cached = None
        if isinstance(raw_usage.get("prompt_tokens_details"), dict):
            cached = raw_usage["prompt_tokens_details"].get("cached_tokens")
        reasoning = None
        if isinstance(raw_usage.get("completion_tokens_details"), dict):
            reasoning = raw_usage["completion_tokens_details"].get("reasoning_tokens")
        return CanonicalUsage(
            input_tokens=prompt_tokens,
            output_tokens=completion_tokens,
            total_tokens=total_tokens,
            cached_tokens=cached,
            reasoning_tokens=reasoning,
        )

    async def discover_models(
        self, connection: ProviderConnectionRecord, secret: Optional[str]
    ) -> List[DiscoveredModel]:
        url = self._endpoint(connection, "/models")
        try:
            async with self._build_client() as client:
                res = await client.get(url, headers=self._headers(connection, secret))
        except httpx.TimeoutException as exc:
            raise ProviderExecutionError(
                f"Model discovery timed out for {connection.serving_provider.value}.",
                kind=ProviderErrorKind.TIMEOUT,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderExecutionError(
                f"Network error during model discovery: {exc}",
                kind=ProviderErrorKind.NETWORK_ERROR,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc

        if res.status_code >= 400:
            raise classify_http_error(
                res.status_code, res.text, connection.serving_provider.value, res.headers
            )

        body = res.json()
        raw_items = body.get("data", []) if isinstance(body, dict) else body
        if not isinstance(raw_items, list):
            return []

        discovered: List[DiscoveredModel] = []
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            model_id = str(item.get("id") or "").strip()
            if not model_id:
                continue

            lower = model_id.lower()
            non_chat_modality = classify_non_chat_model_modality(model_id)
            is_embed = non_chat_modality == "embedding" or item.get("type") == "embedding"
            if is_embed:
                modalities = ["embedding"]
            elif non_chat_modality is not None:
                modalities = [non_chat_modality]
            else:
                modalities = ["text"]
                if any(tok in lower for tok in ("vision", "-vl", "4o", "gpt-4.1", "gpt-5", "gpt-6", "pixtral", "llava")):
                    if "image" not in modalities:
                        modalities.append("image")

            # Use ONLY context_length/max_model_len explicitly returned by the endpoint
            ctx_window = (
                item.get("context_length")
                or item.get("context_window")
                or item.get("max_model_len")
            )
            pricing = item.get("pricing") if isinstance(item.get("pricing"), dict) else {}
            in_price = pricing.get("input") if isinstance(pricing.get("input"), (int, float)) else None
            out_price = pricing.get("output") if isinstance(pricing.get("output"), (int, float)) else None

            discovered.append(
                DiscoveredModel(
                    model_id=model_id,
                    display_name=str(item.get("display_name") or item.get("name") or model_id),
                    model_family=infer_model_family(model_id, connection.serving_provider),
                    modalities=modalities,
                    context_window=int(ctx_window) if isinstance(ctx_window, (int, float)) else None,
                    max_output_tokens=(
                        int(item["max_output_tokens"])
                        if isinstance(item.get("max_output_tokens"), (int, float))
                        else None
                    ),
                    supports_streaming=(not is_embed and non_chat_modality is None),
                    supports_embeddings=is_embed,
                    supports_vision="image" in modalities,
                    supports_reasoning=(
                        non_chat_modality is None
                        and (
                            lower.startswith(("o1", "o3", "o4"))
                            or "reasoner" in lower
                            or "thinking" in lower
                            or "-r1" in lower
                            or (
                                lower.startswith(("gpt-5", "gpt-6"))
                                and not any(tok in lower for tok in ("nano", "mini"))
                            )
                        )
                    ),
                    supports_tools=(
                        non_chat_modality is None
                        and not is_embed
                        and any(
                            tok in lower
                            for tok in ("gpt-4", "gpt-5", "gpt-6", "o3", "o4", "claude", "gemini", "deepseek", "llama-3")
                        )
                    ),
                    input_price_per_million_usd=float(in_price) if in_price is not None else None,
                    output_price_per_million_usd=float(out_price) if out_price is not None else None,
                    metadata_provenance=MetadataProvenance.DISCOVERED_LIVE,
                    raw_provider_metadata=item,
                )
            )
        return discovered

    async def health_check(
        self, connection: ProviderConnectionRecord, secret: Optional[str]
    ) -> ProviderHealthCheckResult:
        started = time.perf_counter()
        try:
            models = await self.discover_models(connection, secret)
            latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
            return ProviderHealthCheckResult(
                connectionId=connection.connection_id,
                servingProvider=connection.serving_provider,
                status=ProviderHealthStatus.HEALTHY,
                latencyMs=latency_ms,
                modelsAccessible=len(models),
            )
        except ProviderExecutionError as exc:
            latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
            status = (
                ProviderHealthStatus.DEGRADED
                if exc.kind == ProviderErrorKind.RATE_LIMIT
                else ProviderHealthStatus.UNHEALTHY
            )
            return ProviderHealthCheckResult(
                connectionId=connection.connection_id,
                servingProvider=connection.serving_provider,
                status=status,
                latencyMs=latency_ms,
                errorMessage=exc.message,
            )

    async def invoke(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        request: CanonicalRequest,
    ) -> CanonicalResponse:
        url = self._endpoint(connection, "/chat/completions")
        payload = self._build_chat_payload(request, stream=False, connection=connection)
        started = time.perf_counter()
        try:
            async with self._build_client() as client:
                headers = self._headers(connection, secret)
                res = await client.post(url, headers=headers, json=payload)
                if res.status_code == 400:
                    adapted = _adapt_payload_after_400(payload, res.text)
                    if adapted is not None:
                        res = await client.post(url, headers=headers, json=adapted)
        except httpx.TimeoutException as exc:
            raise ProviderExecutionError(
                "Upstream inference request timed out.",
                kind=ProviderErrorKind.TIMEOUT,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderExecutionError(
                f"Upstream network error: {exc}",
                kind=ProviderErrorKind.NETWORK_ERROR,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc

        if res.status_code >= 400:
            raise classify_http_error(
                res.status_code, res.text, connection.serving_provider.value, res.headers
            )

        data = res.json()
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        choice = (data.get("choices") or [{}])[0]
        msg = choice.get("message") or {}
        tool_calls: List[CanonicalToolCall] = []
        for tc in msg.get("tool_calls") or []:
            fn = tc.get("function") or {}
            tool_calls.append(
                CanonicalToolCall(
                    id=str(tc.get("id") or f"call_{uuid.uuid4().hex[:8]}"),
                    name=str(fn.get("name") or ""),
                    arguments_json=str(fn.get("arguments") or "{}"),
                )
            )

        model_id = str(data.get("model") or request.model)
        return CanonicalResponse(
            id=str(data.get("id") or f"resp_{uuid.uuid4().hex[:12]}"),
            model=model_id,
            serving_provider=connection.serving_provider,
            model_family=infer_model_family(model_id, connection.serving_provider),
            content=str(msg.get("content") or ""),
            reasoning_content=msg.get("reasoning_content"),
            tool_calls=tool_calls,
            finish_reason=choice.get("finish_reason"),
            usage=self._parse_usage(data.get("usage")),
            latency_ms=latency_ms,
            provider_metadata={
                "system_fingerprint": data.get("system_fingerprint"),
                "endpoint": connection.base_url,
            },
        )

    async def stream(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        request: CanonicalRequest,
    ) -> AsyncIterator[CanonicalStreamEvent]:
        url = self._endpoint(connection, "/chat/completions")
        payload = self._build_chat_payload(request, stream=True, connection=connection)
        try:
            async with self._build_client() as client:
                headers = self._headers(connection, secret)
                active_payload = payload
                for attempt in range(2):
                    async with client.stream(
                        "POST", url, headers=headers, json=active_payload
                    ) as res:
                        if res.status_code >= 400:
                            raw_body = (await res.aread()).decode("utf-8", errors="replace")
                            if res.status_code == 400 and attempt == 0:
                                adapted = _adapt_payload_after_400(active_payload, raw_body)
                                if adapted is not None:
                                    active_payload = adapted
                                    continue
                            raise classify_http_error(
                                res.status_code,
                                raw_body,
                                connection.serving_provider.value,
                                res.headers,
                            )

                        async for line in res.aiter_lines():
                            stripped = line.strip()
                            if not stripped or not stripped.startswith("data:"):
                                continue
                            data_str = stripped.removeprefix("data:").strip()
                            if data_str == "[DONE]":
                                yield CanonicalStreamEvent(event_type="done")
                                return

                            chunk = json.loads(data_str)
                            if chunk.get("usage"):
                                yield CanonicalStreamEvent(
                                    event_type="usage",
                                    usage=self._parse_usage(chunk["usage"]),
                                )
                            choices = chunk.get("choices") or []
                            if not choices:
                                continue
                            choice = choices[0]
                            delta = choice.get("delta") or {}

                            if delta.get("reasoning_content"):
                                yield CanonicalStreamEvent(
                                    event_type="reasoning_delta",
                                    reasoning_delta=str(delta["reasoning_content"]),
                                )
                            if delta.get("content"):
                                yield CanonicalStreamEvent(
                                    event_type="text_delta",
                                    delta_text=str(delta["content"]),
                                )
                            for tc in delta.get("tool_calls") or []:
                                fn = tc.get("function") or {}
                                yield CanonicalStreamEvent(
                                    event_type="tool_call_delta",
                                    tool_call_index=tc.get("index", 0),
                                    tool_call_id=tc.get("id"),
                                    tool_call_name=fn.get("name"),
                                    tool_call_arguments_delta=fn.get("arguments"),
                                )
                            if choice.get("finish_reason"):
                                yield CanonicalStreamEvent(
                                    event_type="done",
                                    finish_reason=str(choice["finish_reason"]),
                                )
                        return
        except httpx.TimeoutException as exc:
            raise ProviderExecutionError(
                "Upstream stream timed out.",
                kind=ProviderErrorKind.TIMEOUT,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderExecutionError(
                f"Upstream stream network error: {exc}",
                kind=ProviderErrorKind.NETWORK_ERROR,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc

    async def embed(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        *,
        model: str,
        inputs: List[str],
        dimensions: Optional[int] = None,
    ) -> CanonicalEmbeddingResponse:
        url = self._endpoint(connection, "/embeddings")
        payload: Dict[str, Any] = {"model": model, "input": inputs}
        if dimensions is not None:
            payload["dimensions"] = dimensions

        async with self._build_client() as client:
            res = await client.post(
                url, headers=self._headers(connection, secret), json=payload
            )
        if res.status_code >= 400:
            raise classify_http_error(
                res.status_code, res.text, connection.serving_provider.value, res.headers
            )

        data = res.json()
        vectors = [item["embedding"] for item in data.get("data", [])]
        dims = len(vectors[0]) if vectors else 0
        return CanonicalEmbeddingResponse(
            model=str(data.get("model") or model),
            serving_provider=connection.serving_provider,
            embeddings=vectors,
            dimensions=dims,
            usage=self._parse_usage(data.get("usage")),
        )

