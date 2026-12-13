"""Provider adapter registry resolving any connection protocol to its modular adapter."""

from __future__ import annotations

from typing import Optional

import httpx

from app.domain.providers import ProviderConnectionRecord, ProviderProtocol
from app.providers.anthropic_adapter import AnthropicAdapter
from app.providers.base import BaseProviderAdapter
from app.providers.gemini_adapter import GeminiNativeAdapter
from app.providers.openai_compat import OpenAICompatibleAdapter


class ProviderAdapterFactory:
    """Resolves serving endpoints to protocol-specific adapters without hardcoded vendor hierarchy."""

    def __init__(
        self,
        *,
        timeout_seconds: float = 60.0,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self._timeout_seconds = timeout_seconds
        self._transport = transport

    def get_adapter(self, connection: ProviderConnectionRecord) -> BaseProviderAdapter:
        if connection.protocol == ProviderProtocol.ANTHROPIC_MESSAGES:
            return AnthropicAdapter(
                timeout_seconds=self._timeout_seconds, transport=self._transport
            )
        if connection.protocol == ProviderProtocol.GEMINI_NATIVE:
            return GeminiNativeAdapter(
                timeout_seconds=self._timeout_seconds, transport=self._transport
            )
        return OpenAICompatibleAdapter(
            timeout_seconds=self._timeout_seconds, transport=self._transport
        )

