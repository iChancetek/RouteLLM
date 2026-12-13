"""Provider-independent Embedding abstraction (OpenAI default) + cosine math utilities."""

from __future__ import annotations

import hashlib
import math
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import List, Optional

from app.core.secrets import SecretStore
from app.domain.providers import ProviderConnectionRecord, ServingProvider
from app.providers.registry import ProviderAdapterFactory


def cosine_similarity(a: List[float], b: List[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def deterministic_local_vector(text: str, dimensions: int = 64) -> List[float]:
    """Deterministic lexical bag-of-trigrams vector used strictly for offline tests / local cache similarity."""
    dims = max(16, min(dimensions, 2048))
    vec = [0.0] * dims
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    if not tokens:
        vec[0] = 1.0
        return vec
    for tok in tokens:
        h = int(hashlib.sha256(tok.encode("utf-8")).hexdigest()[:8], 16)
        vec[h % dims] += 1.0
        if len(tok) >= 3:
            for i in range(len(tok) - 2):
                tri = tok[i : i + 3]
                th = int(hashlib.sha256(tri.encode("utf-8")).hexdigest()[:8], 16)
                vec[th % dims] += 0.35
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


@dataclass
class EmbeddingBatchResult:
    provider: str
    model: str
    dimensions: int
    vectors: List[List[float]]


class EmbeddingProvider(ABC):
    """Provider-independent embedding interface (defaults to OpenAI, configurable per collection)."""

    @abstractmethod
    async def embed_texts(
        self,
        texts: List[str],
        *,
        model: str,
        dimensions: Optional[int] = None,
    ) -> EmbeddingBatchResult:
        ...


class ProviderBackedEmbeddingService(EmbeddingProvider):
    """Calls a tenant's authorized embedding provider (OpenAI by default, or any configured OpenAI-compat host)."""

    def __init__(
        self,
        *,
        connection: ProviderConnectionRecord,
        secret_store: SecretStore,
        adapter_factory: ProviderAdapterFactory,
    ) -> None:
        self._conn = connection
        self._secret_store = secret_store
        self._adapter_factory = adapter_factory

    async def embed_texts(
        self,
        texts: List[str],
        *,
        model: str,
        dimensions: Optional[int] = None,
    ) -> EmbeddingBatchResult:
        secret = (
            self._secret_store.resolve_secret(self._conn.secret_ref)
            if self._conn.secret_ref
            else None
        )
        adapter = self._adapter_factory.get_adapter(self._conn)
        resp = await adapter.embed(
            self._conn,
            secret,
            model=model,
            inputs=texts,
            dimensions=dimensions,
        )
        return EmbeddingBatchResult(
            provider=self._conn.serving_provider.value,
            model=resp.model,
            dimensions=resp.dimensions,
            vectors=resp.embeddings,
        )


class LocalLexicalEmbeddingProvider(EmbeddingProvider):
    """Explicit offline/fallback embedding provider when no live remote embedding connection is specified."""

    async def embed_texts(
        self,
        texts: List[str],
        *,
        model: str = "local-lexical-v1",
        dimensions: Optional[int] = None,
    ) -> EmbeddingBatchResult:
        dims = dimensions or 64
        vectors = [deterministic_local_vector(t, dims) for t in texts]
        return EmbeddingBatchResult(
            provider="local_lexical",
            model=model,
            dimensions=dims,
            vectors=vectors,
        )


def resolve_embedding_provider(
    *,
    connections: List[ProviderConnectionRecord],
    preferred_provider: str,
    secret_store: SecretStore,
    adapter_factory: ProviderAdapterFactory,
) -> EmbeddingProvider:
    """Resolve OpenAI (default) or requested provider from tenant connections; fall back only if explicit local."""
    enabled = [c for c in connections if c.enabled]
    for conn in enabled:
        if conn.serving_provider.value == preferred_provider.lower():
            return ProviderBackedEmbeddingService(
                connection=conn, secret_store=secret_store, adapter_factory=adapter_factory
            )
    # Default fallback to tenant's OpenAI connection when available
    for conn in enabled:
        if conn.serving_provider == ServingProvider.OPENAI:
            return ProviderBackedEmbeddingService(
                connection=conn, secret_store=secret_store, adapter_factory=adapter_factory
            )
    return LocalLexicalEmbeddingProvider()

