"""Native Google Gemini API adapter with multimodal, function calling, and SSE support."""

from __future__ import annotations

import json
import time
import uuid
from typing import Any, AsyncIterator, Dict, List, Optional

import httpx

from app.domain.providers import (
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


class GeminiNativeAdapter(BaseProviderAdapter):
    """Native Google Gemini API adapter (generativelanguage.googleapis.com/v1beta)."""

    def _headers(self, secret: Optional[str]) -> Dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if secret:
            headers["x-goog-api-key"] = secret
        return headers

    def _endpoint(self, connection: ProviderConnectionRecord, suffix: str) -> str:
        return f"{connection.base_url.rstrip('/')}/{suffix.lstrip('/')}"

    def _normalize_model_path(self, model_id: str) -> str:
        return model_id if model_id.startswith("models/") else f"models/{model_id}"

    def _build_payload(self, request: CanonicalRequest) -> Dict[str, Any]:
        system_parts: List[Dict[str, str]] = []
        contents: List[Dict[str, Any]] = []

        for msg in request.messages:
            if msg.role == "system":
                if isinstance(msg.content, str) and msg.content:
                    system_parts.append({"text": msg.content})
                continue

            if msg.role == "tool":
                contents.append(
                    {
                        "role": "user",
                        "parts": [
                            {
                                "functionResponse": {
                                    "name": msg.name or "tool",
                                    "response": {"result": msg.content},
                                }
                            }
                        ],
                    }
                )
                continue

            gemini_role = "model" if msg.role == "assistant" else "user"
            parts: List[Dict[str, Any]] = []
            if isinstance(msg.content, str) and msg.content:
                parts.append({"text": msg.content})
            elif isinstance(msg.content, list):
                for part in msg.content:
                    if part.type == "text" and part.text:
                        parts.append({"text": part.text})
                    elif part.base64_data and part.mime_type:
                        parts.append(
                            {
                                "inlineData": {
                                    "mimeType": part.mime_type,
                                    "data": part.base64_data,
                                }
                            }
                        )
                    elif part.url and part.mime_type:
                        parts.append(
                            {"fileData": {"mimeType": part.mime_type, "fileUri": part.url}}
                        )

            for tc in msg.tool_calls:
                try:
                    args = json.loads(tc.arguments_json)
                except json.JSONDecodeError:
                    args = {}
                parts.append({"functionCall": {"name": tc.name, "args": args}})

            contents.append({"role": gemini_role, "parts": parts or [{"text": ""}]})

        payload: Dict[str, Any] = {"contents": contents}
        if system_parts:
            payload["systemInstruction"] = {"parts": system_parts}

        gen_config: Dict[str, Any] = {}
        if request.temperature is not None:
            gen_config["temperature"] = request.temperature
        if request.top_p is not None:
            gen_config["topP"] = request.top_p
        if request.max_tokens is not None:
            gen_config["maxOutputTokens"] = request.max_tokens
        if request.stop:
            gen_config["stopSequences"] = request.stop
        if request.response_format and request.response_format.type in ("json_object", "json_schema"):
            gen_config["responseMimeType"] = "application/json"
            if request.response_format.json_schema:
                gen_config["responseSchema"] = request.response_format.json_schema
        if gen_config:
            payload["generationConfig"] = gen_config

        if request.tools:
            payload["tools"] = [
                {
                    "functionDeclarations": [
                        {
                            "name": t.name,
                            "description": t.description,
                            "parameters": t.parameters or {"type": "OBJECT", "properties": {}},
                        }
                        for t in request.tools
                    ]
                }
            ]
        if request.provider_extensions:
            payload.update(request.provider_extensions)
        return payload

    def _parse_usage(self, meta: Optional[Dict[str, Any]]) -> CanonicalUsage:
        if not meta:
            return CanonicalUsage()
        in_tok = int(meta.get("promptTokenCount", 0) or 0)
        out_tok = int(meta.get("candidatesTokenCount", 0) or 0)
        total_tok = int(meta.get("totalTokenCount", in_tok + out_tok) or 0)
        cached = meta.get("cachedContentTokenCount")
        return CanonicalUsage(
            input_tokens=in_tok,
            output_tokens=out_tok,
            total_tokens=total_tok,
            cached_tokens=int(cached) if cached is not None else None,
        )

    async def discover_models(
        self, connection: ProviderConnectionRecord, secret: Optional[str]
    ) -> List[DiscoveredModel]:
        url = self._endpoint(connection, "/models")
        try:
            async with self._build_client() as client:
                res = await client.get(url, headers=self._headers(secret))
        except httpx.TimeoutException as exc:
            raise ProviderExecutionError(
                "Gemini model discovery timed out.",
                kind=ProviderErrorKind.TIMEOUT,
                serving_provider=connection.serving_provider.value,
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise ProviderExecutionError(
                f"Gemini network error: {exc}",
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
        for item in data.get("models", []):
            raw_name = str(item.get("name") or "").strip()
            if not raw_name:
                continue
            model_id = raw_name.removeprefix("models/")
            methods = item.get("supportedGenerationMethods") or []
            is_embed = "embedContent" in methods and "generateContent" not in methods
            modalities = ["embedding"] if is_embed else ["text", "image", "audio", "video"]

            models.append(
                DiscoveredModel(
                    model_id=model_id,
                    display_name=str(item.get("displayName") or model_id),
                    model_family=ModelFamily.GEMINI,
                    modalities=modalities,
                    context_window=item.get("inputTokenLimit"),
                    max_output_tokens=item.get("outputTokenLimit"),
                    supports_streaming="generateContent" in methods,
                    supports_tools="generateContent" in methods,
                    supports_structured_outputs="generateContent" in methods,
                    supports_vision=not is_embed,
                    supports_audio=not is_embed,
                    supports_video=not is_embed,
                    supports_embeddings="embedContent" in methods,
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
        model_path = self._normalize_model_path(request.model)
        url = self._endpoint(connection, f"/{model_path}:generateContent")
        payload = self._build_payload(request)
        started = time.perf_counter()

        async with self._build_client() as client:
            res = await client.post(url, headers=self._headers(secret), json=payload)

        if res.status_code >= 400:
            raise classify_http_error(
                res.status_code, res.text, connection.serving_provider.value, res.headers
            )

        data = res.json()
        candidate = (data.get("candidates") or [{}])[0]
        parts = (candidate.get("content") or {}).get("parts") or []

        text_chunks: List[str] = []
        tool_calls: List[CanonicalToolCall] = []
        for part in parts:
            if "text" in part:
                text_chunks.append(str(part["text"]))
            elif "functionCall" in part:
                fc = part["functionCall"]
                tool_calls.append(
                    CanonicalToolCall(
                        id=f"call_{uuid.uuid4().hex[:8]}",
                        name=str(fc.get("name") or ""),
                        arguments_json=json.dumps(fc.get("args") or {}),
                    )
                )

        return CanonicalResponse(
            id=f"gem_{uuid.uuid4().hex[:12]}",
            model=request.model,
            serving_provider=connection.serving_provider,
            model_family=ModelFamily.GEMINI,
            content="".join(text_chunks),
            tool_calls=tool_calls,
            finish_reason=candidate.get("finishReason"),
            usage=self._parse_usage(data.get("usageMetadata")),
            latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
        )

    async def stream(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        request: CanonicalRequest,
    ) -> AsyncIterator[CanonicalStreamEvent]:
        model_path = self._normalize_model_path(request.model)
        url = self._endpoint(connection, f"/{model_path}:streamGenerateContent?alt=sse")
        payload = self._build_payload(request)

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
                    chunk = json.loads(data_str)
                    if chunk.get("usageMetadata"):
                        yield CanonicalStreamEvent(
                            event_type="usage",
                            usage=self._parse_usage(chunk["usageMetadata"]),
                        )
                    candidates = chunk.get("candidates") or []
                    if not candidates:
                        continue
                    cand = candidates[0]
                    for part in (cand.get("content") or {}).get("parts") or []:
                        if "text" in part:
                            yield CanonicalStreamEvent(
                                event_type="text_delta",
                                delta_text=str(part["text"]),
                            )
                        elif "functionCall" in part:
                            fc = part["functionCall"]
                            yield CanonicalStreamEvent(
                                event_type="tool_call_delta",
                                tool_call_index=0,
                                tool_call_id=f"call_{uuid.uuid4().hex[:8]}",
                                tool_call_name=str(fc.get("name") or ""),
                                tool_call_arguments_delta=json.dumps(fc.get("args") or {}),
                            )
                    if cand.get("finishReason"):
                        yield CanonicalStreamEvent(
                            event_type="done", finish_reason=str(cand["finishReason"])
                        )

