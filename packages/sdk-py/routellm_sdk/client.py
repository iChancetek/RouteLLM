"""Sync and Async Python SDK clients for the RouteLLM Unified AI Gateway."""

from __future__ import annotations

import json
from typing import Any, AsyncIterator, Dict, Iterator, List, Optional, Union

import httpx


class RouteLLMAPIError(Exception):
    """Structured error raised when RouteLLM Gateway returns a non-2xx response."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        retryable: bool = False,
        request_id: Optional[str] = None,
        payload: Optional[Any] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.retryable = retryable
        self.request_id = request_id
        self.payload = payload


def _parse_api_error(res: httpx.Response) -> RouteLLMAPIError:
    request_id = res.headers.get("x-request-id") or res.headers.get("x-routellm-request-id")
    message = f"RouteLLM API error ({res.status_code})"
    retryable = res.status_code in (408, 429, 500, 502, 503, 504)
    payload: Any = None
    try:
        payload = res.json()
        detail = payload.get("detail") if isinstance(payload, dict) else None
        if isinstance(detail, dict) and isinstance(detail.get("error"), dict):
            err = detail["error"]
            message = str(err.get("message") or message)
            retryable = bool(err.get("retryable", retryable))
            request_id = str(err.get("request_id") or request_id or "")
        elif isinstance(detail, str):
            message = detail
    except Exception:
        if res.text:
            message = res.text[:300]
    return RouteLLMAPIError(
        message,
        status_code=res.status_code,
        retryable=retryable,
        request_id=request_id or None,
        payload=payload,
    )


class _SyncChatCompletions:
    def __init__(self, parent: "RouteLLMClient") -> None:
        self._parent = parent

    def create(
        self,
        *,
        model: str,
        messages: List[Dict[str, Any]],
        stream: bool = False,
        **kwargs: Any,
    ) -> Union[Dict[str, Any], Iterator[Dict[str, Any]]]:
        payload = {"model": model, "messages": messages, "stream": stream, **kwargs}
        if stream:
            return self._parent._stream_post("/v1/chat/completions", payload)
        return self._parent._post("/v1/chat/completions", payload)


class _SyncChatNamespace:
    def __init__(self, parent: "RouteLLMClient") -> None:
        self.completions = _SyncChatCompletions(parent)


class _SyncResponsesNamespace:
    def __init__(self, parent: "RouteLLMClient") -> None:
        self._parent = parent

    def create(
        self,
        *,
        model: str,
        input: Union[str, List[Dict[str, Any]]],
        instructions: Optional[str] = None,
        **kwargs: Any,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"model": model, "input": input, **kwargs}
        if instructions is not None:
            payload["instructions"] = instructions
        return self._parent._post("/v1/responses", payload)


class _SyncEmbeddingsNamespace:
    def __init__(self, parent: "RouteLLMClient") -> None:
        self._parent = parent

    def create(
        self,
        *,
        model: str,
        input: Union[str, List[str]],
        dimensions: Optional[int] = None,
        **kwargs: Any,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"model": model, "input": input, **kwargs}
        if dimensions is not None:
            payload["dimensions"] = dimensions
        return self._parent._post("/v1/embeddings", payload)


class _SyncModelsNamespace:
    def __init__(self, parent: "RouteLLMClient") -> None:
        self._parent = parent

    def list(self, **params: Any) -> List[Dict[str, Any]]:
        return self._parent._get("/v1/models", params=params)


class RouteLLMClient:
    """Synchronous Python client for RouteLLM Unified AI Gateway."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str = "http://127.0.0.1:8000",
        timeout: float = 60.0,
        transport: Optional[httpx.BaseTransport] = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        self._client = httpx.Client(
            base_url=self._base_url,
            headers=self._headers,
            timeout=timeout,
            transport=transport,
        )
        self.chat = _SyncChatNamespace(self)
        self.responses = _SyncResponsesNamespace(self)
        self.embeddings = _SyncEmbeddingsNamespace(self)
        self.models = _SyncModelsNamespace(self)

    def _get(self, path: str, params: Optional[Dict[str, Any]] = None) -> Any:
        res = self._client.get(path, params=params)
        if res.status_code >= 400:
            raise _parse_api_error(res)
        return res.json()

    def _post(self, path: str, payload: Dict[str, Any]) -> Any:
        res = self._client.post(path, json=payload)
        if res.status_code >= 400:
            raise _parse_api_error(res)
        return res.json()

    def _stream_post(self, path: str, payload: Dict[str, Any]) -> Iterator[Dict[str, Any]]:
        with self._client.stream("POST", path, json=payload) as res:
            if res.status_code >= 400:
                res.read()
                raise _parse_api_error(res)
            for line in res.iter_lines():
                stripped = line.strip()
                if not stripped.startswith("data:"):
                    continue
                data_str = stripped.removeprefix("data:").strip()
                if data_str == "[DONE]":
                    return
                if data_str:
                    yield json.loads(data_str)

    def close(self) -> None:
        self._client.close()


class AsyncRouteLLMClient:
    """Asynchronous Python client for RouteLLM Unified AI Gateway."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str = "http://127.0.0.1:8000",
        timeout: float = 60.0,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self._client = httpx.AsyncClient(
            base_url=base_url.rstrip("/"),
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            timeout=timeout,
            transport=transport,
        )

    async def create_chat_completion(
        self, *, model: str, messages: List[Dict[str, Any]], **kwargs: Any
    ) -> Dict[str, Any]:
        res = await self._client.post(
            "/v1/chat/completions",
            json={"model": model, "messages": messages, "stream": False, **kwargs},
        )
        if res.status_code >= 400:
            raise _parse_api_error(res)
        return res.json()

    async def stream_chat_completion(
        self, *, model: str, messages: List[Dict[str, Any]], **kwargs: Any
    ) -> AsyncIterator[Dict[str, Any]]:
        async with self._client.stream(
            "POST",
            "/v1/chat/completions",
            json={"model": model, "messages": messages, "stream": True, **kwargs},
        ) as res:
            if res.status_code >= 400:
                await res.aread()
                raise _parse_api_error(res)
            async for line in res.aiter_lines():
                stripped = line.strip()
                if not stripped.startswith("data:"):
                    continue
                data_str = stripped.removeprefix("data:").strip()
                if data_str == "[DONE]":
                    return
                if data_str:
                    yield json.loads(data_str)

    async def aclose(self) -> None:
        await self._client.aclose()

