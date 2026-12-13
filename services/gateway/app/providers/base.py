"""Base provider adapter contract and normalized HTTP error classifier."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, AsyncIterator, List, Optional

import httpx

from app.domain.providers import (
    CanonicalEmbeddingResponse,
    CanonicalRequest,
    CanonicalResponse,
    CanonicalStreamEvent,
    DiscoveredModel,
    ProviderConnectionRecord,
    ProviderErrorKind,
    ProviderExecutionError,
    ProviderHealthCheckResult,
)


def classify_http_error(
    status_code: int,
    body_text: str,
    serving_provider: str,
    headers: Optional[httpx.Headers] = None,
) -> ProviderExecutionError:
    """Normalize upstream HTTP errors into structured, retry-classified ProviderExecutionError."""
    retry_after: Optional[float] = None
    if headers:
        raw_ra = headers.get("retry-after")
        if raw_ra:
            try:
                retry_after = float(raw_ra)
            except ValueError:
                pass

    snippet = body_text[:400] if body_text else f"HTTP {status_code}"

    if status_code in (401, 403):
        return ProviderExecutionError(
            f"Authentication/authorization failed ({status_code}): {snippet}",
            kind=ProviderErrorKind.AUTH_ERROR,
            serving_provider=serving_provider,
            status_code=status_code,
            retryable=False,
        )
    if status_code == 404:
        return ProviderExecutionError(
            f"Model or endpoint not found (404): {snippet}",
            kind=ProviderErrorKind.MODEL_NOT_FOUND,
            serving_provider=serving_provider,
            status_code=404,
            retryable=False,
        )
    if status_code == 429:
        return ProviderExecutionError(
            f"Provider rate limit exceeded (429): {snippet}",
            kind=ProviderErrorKind.RATE_LIMIT,
            serving_provider=serving_provider,
            status_code=429,
            retryable=True,
            retry_after_seconds=retry_after,
        )
    if status_code in (408, 504):
        return ProviderExecutionError(
            f"Provider request timed out ({status_code}): {snippet}",
            kind=ProviderErrorKind.TIMEOUT,
            serving_provider=serving_provider,
            status_code=status_code,
            retryable=True,
        )
    if 500 <= status_code < 600:
        return ProviderExecutionError(
            f"Upstream provider server error ({status_code}): {snippet}",
            kind=ProviderErrorKind.SERVER_ERROR,
            serving_provider=serving_provider,
            status_code=status_code,
            retryable=True,
        )
    return ProviderExecutionError(
        f"Provider rejected request ({status_code}): {snippet}",
        kind=ProviderErrorKind.BAD_REQUEST,
        serving_provider=serving_provider,
        status_code=status_code,
        retryable=False,
    )


class BaseProviderAdapter(ABC):
    """Modular adapter contract implemented independently per protocol/provider."""

    def __init__(
        self,
        *,
        timeout_seconds: float = 60.0,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self._timeout_seconds = timeout_seconds
        self._transport = transport

    def _build_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=httpx.Timeout(self._timeout_seconds, connect=10.0),
            transport=self._transport,
        )

    @abstractmethod
    async def discover_models(
        self, connection: ProviderConnectionRecord, secret: Optional[str]
    ) -> List[DiscoveredModel]:
        """Discover models available on the configured serving endpoint."""

    @abstractmethod
    async def health_check(
        self, connection: ProviderConnectionRecord, secret: Optional[str]
    ) -> ProviderHealthCheckResult:
        """Validate connectivity, credentials, and endpoint latency."""

    @abstractmethod
    async def invoke(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        request: CanonicalRequest,
    ) -> CanonicalResponse:
        """Execute a non-streaming canonical inference request."""

    @abstractmethod
    async def stream(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        request: CanonicalRequest,
    ) -> AsyncIterator[CanonicalStreamEvent]:
        """Execute a streaming canonical inference request yielding normalized events."""

    async def embed(
        self,
        connection: ProviderConnectionRecord,
        secret: Optional[str],
        *,
        model: str,
        inputs: List[str],
        dimensions: Optional[int] = None,
    ) -> CanonicalEmbeddingResponse:
        raise ProviderExecutionError(
            f"Serving provider '{connection.serving_provider.value}' does not implement embeddings via this adapter.",
            kind=ProviderErrorKind.UNSUPPORTED_CAPABILITY,
            serving_provider=connection.serving_provider.value,
            retryable=False,
        )

