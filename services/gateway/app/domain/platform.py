"""Domain contracts for Phase 9 (Billing, Budgets, Cache), Phase 10 (Context & Vector RAG), and Phase 11 (Prompt Studio & Multimodal)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.domain.models import utc_now
from app.domain.providers import ModelFamily, ServingProvider


# =============================================================================
# Phase 9 — Immutable Billing Ledger, Atomic Budgets, Cost Intelligence & Semantic Cache
# =============================================================================


class BillingLedgerCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    entry_type: Literal[
        "provider_cost", "customer_charge", "credit", "adjustment", "refund", "subscription"
    ] = Field(alias="entryType")
    amount_usd: float = Field(alias="amountUsd")
    cost_status: Literal["estimated", "verified_provider", "reconciled"] = Field(
        default="reconciled", alias="costStatus"
    )
    request_id: Optional[str] = Field(default=None, alias="requestId")
    serving_provider: Optional[ServingProvider] = Field(default=None, alias="servingProvider")
    model_id: Optional[str] = Field(default=None, alias="modelId")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    is_byok: bool = Field(default=False, alias="isByok")
    notes: str = Field(default="", max_length=400)


class BillingLedgerEntry(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    entry_id: str = Field(alias="entryId")
    tenant_id: str = Field(alias="tenantId")
    entry_type: Literal[
        "provider_cost", "customer_charge", "credit", "adjustment", "refund", "subscription"
    ] = Field(alias="entryType")
    amount_usd: float = Field(alias="amountUsd")
    currency: Literal["USD"] = "USD"
    cost_status: Literal["estimated", "verified_provider", "reconciled"] = Field(
        alias="costStatus"
    )
    request_id: Optional[str] = Field(default=None, alias="requestId")
    serving_provider: Optional[ServingProvider] = Field(default=None, alias="servingProvider")
    model_id: Optional[str] = Field(default=None, alias="modelId")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    is_byok: bool = Field(default=False, alias="isByok")
    notes: str = ""
    actor_uid: Optional[str] = Field(default=None, alias="actorUid")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class BudgetCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=100)
    scope: Literal["tenant", "project", "application", "agent"] = "tenant"
    scope_id: Optional[str] = Field(default=None, alias="scopeId")
    period: Literal["daily", "monthly"] = "monthly"
    limit_usd: float = Field(gt=0.0, alias="limitUsd")
    soft_alert_threshold_pct: int = Field(default=80, ge=1, le=100, alias="softAlertThresholdPct")
    hard_stop: bool = Field(default=True, alias="hardStop")
    webhook_url: Optional[str] = Field(default=None, alias="webhookUrl")


class BudgetRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    budget_id: str = Field(alias="budgetId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    scope: Literal["tenant", "project", "application", "agent"]
    scope_id: Optional[str] = Field(default=None, alias="scopeId")
    period: Literal["daily", "monthly"]
    limit_usd: float = Field(alias="limitUsd")
    spent_usd: float = Field(default=0.0, alias="spentUsd")
    reserved_usd: float = Field(default=0.0, alias="reservedUsd")
    soft_alert_threshold_pct: int = Field(default=80, alias="softAlertThresholdPct")
    hard_stop: bool = Field(default=True, alias="hardStop")
    soft_alert_triggered: bool = Field(default=False, alias="softAlertTriggered")
    webhook_url: Optional[str] = Field(default=None, alias="webhookUrl")
    reset_at: Optional[datetime] = Field(default=None, alias="resetAt")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class CreditCheckoutRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    amount_usd: float = Field(ge=5.0, le=10000.0, alias="amountUsd")
    success_url: str = Field(default="https://routellm.us/?billing=success", alias="successUrl")
    cancel_url: str = Field(default="https://routellm.us/?billing=cancelled", alias="cancelUrl")


class CreditCheckoutResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    configured: bool
    checkout_url: Optional[str] = Field(default=None, alias="checkoutUrl")
    session_id: Optional[str] = Field(default=None, alias="sessionId")
    amount_usd: float = Field(alias="amountUsd")
    message: str


class BudgetReserveRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    request_id: str = Field(min_length=2, alias="requestId")
    amount_usd: float = Field(gt=0.0, alias="amountUsd")


class BudgetReconcileRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    request_id: str = Field(min_length=2, alias="requestId")
    actual_cost_usd: float = Field(ge=0.0, alias="actualCostUsd")


class CostIntelligenceSummary(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    tenant_id: str = Field(alias="tenantId")
    total_provider_cost_usd: float = Field(alias="totalProviderCostUsd")
    total_customer_charge_usd: float = Field(alias="totalCustomerChargeUsd")
    gross_margin_usd: float = Field(alias="grossMarginUsd")
    credit_balance_usd: float = Field(alias="creditBalanceUsd")
    usage_estimated_cost_usd: float = Field(alias="usageEstimatedCostUsd")
    by_provider: Dict[str, float] = Field(default_factory=dict, alias="byProvider")
    by_model: Dict[str, float] = Field(default_factory=dict, alias="byModel")
    by_application: Dict[str, float] = Field(default_factory=dict, alias="byApplication")
    ledger_entries_count: int = Field(alias="ledgerEntriesCount")
    active_budgets_count: int = Field(alias="activeBudgetsCount")


class SemanticCacheEntry(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    cache_id: str = Field(alias="cacheId")
    tenant_id: str = Field(alias="tenantId")
    application_id: str = Field(default="default", alias="applicationId")
    model_id: str = Field(alias="modelId")
    prompt_version: str = Field(default="none", alias="promptVersion")
    exact_hash: str = Field(alias="exactHash")
    query_text: str = Field(alias="queryText")
    response_text: str = Field(alias="responseText")
    embedding: Optional[List[float]] = None
    hit_count: int = Field(default=0, alias="hitCount")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    expires_at: datetime = Field(alias="expiresAt")


class SemanticCacheStats(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    tenant_id: str = Field(alias="tenantId")
    entries_count: int = Field(alias="entriesCount")
    cache_hits: int = Field(alias="cacheHits")
    cache_misses: int = Field(alias="cacheMisses")
    hit_rate: Optional[float] = Field(default=None, alias="hitRate")


class CacheLookupRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    model_id: str = Field(alias="modelId")
    query_text: str = Field(min_length=1, alias="queryText")
    application_id: str = Field(default="default", alias="applicationId")
    prompt_version: str = Field(default="none", alias="promptVersion")
    similarity_threshold: float = Field(default=0.92, ge=0.5, le=1.0, alias="similarityThreshold")


class CacheStoreRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    model_id: str = Field(alias="modelId")
    query_text: str = Field(min_length=1, alias="queryText")
    response_text: str = Field(min_length=1, alias="responseText")
    application_id: str = Field(default="default", alias="applicationId")
    prompt_version: str = Field(default="none", alias="promptVersion")
    ttl_seconds: int = Field(default=3600, ge=60, le=86400 * 7, alias="ttlSeconds")


# =============================================================================
# Phase 10 — Context Intelligence, Embeddings & Firestore Vector Search RAG
# =============================================================================


class KnowledgeCollectionCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=100)
    description: str = Field(default="", max_length=500)
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    embedding_provider: str = Field(default="openai", alias="embeddingProvider")
    embedding_model: str = Field(default="text-embedding-3-small", alias="embeddingModel")
    embedding_dimensions: int = Field(default=1536, ge=16, le=2048, alias="embeddingDimensions")


class KnowledgeCollectionRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    collection_id: str = Field(alias="collectionId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    description: str = ""
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    embedding_provider: str = Field(default="openai", alias="embeddingProvider")
    embedding_model: str = Field(default="text-embedding-3-small", alias="embeddingModel")
    embedding_dimensions: int = Field(default=1536, alias="embeddingDimensions")
    documents_count: int = Field(default=0, alias="documentsCount")
    chunks_count: int = Field(default=0, alias="chunksCount")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class DocumentIngestRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    title: str = Field(min_length=1, max_length=200)
    file_name: str = Field(default="document.txt", alias="fileName")
    content_type: str = Field(default="text/plain", alias="contentType")
    content_text: str = Field(min_length=1, alias="contentText")
    storage_path: Optional[str] = Field(default=None, alias="storagePath")
    chunk_size_chars: int = Field(default=800, ge=100, le=4000, alias="chunkSizeChars")
    chunk_overlap_chars: int = Field(default=120, ge=0, le=800, alias="chunkOverlapChars")
    metadata: Dict[str, Any] = Field(default_factory=dict)


class KnowledgeChunkRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    chunk_id: str = Field(alias="chunkId")
    tenant_id: str = Field(alias="tenantId")
    collection_id: str = Field(alias="collectionId")
    document_id: str = Field(alias="documentId")
    document_title: str = Field(alias="documentTitle")
    file_name: str = Field(alias="fileName")
    storage_path: Optional[str] = Field(default=None, alias="storagePath")
    chunk_index: int = Field(alias="chunkIndex")
    text: str
    token_estimate: int = Field(alias="tokenEstimate")
    embedding: List[float]
    embedding_model: str = Field(alias="embeddingModel")
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class DocumentIngestResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    document_id: str = Field(alias="documentId")
    collection_id: str = Field(alias="collectionId")
    chunks_created: int = Field(alias="chunksCreated")
    embedding_provider: str = Field(alias="embeddingProvider")
    embedding_model: str = Field(alias="embeddingModel")
    embedding_dimensions: int = Field(alias="embeddingDimensions")


class VectorSearchRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    query: str = Field(min_length=1)
    top_k: int = Field(default=5, ge=1, le=20, alias="topK")
    max_context_tokens: int = Field(default=2000, ge=100, le=128000, alias="maxContextTokens")
    deduplicate: bool = True


class VectorSearchHit(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    citation_index: int = Field(alias="citationIndex")
    chunk_id: str = Field(alias="chunkId")
    document_id: str = Field(alias="documentId")
    document_title: str = Field(alias="documentTitle")
    file_name: str = Field(alias="fileName")
    storage_path: Optional[str] = Field(default=None, alias="storagePath")
    chunk_index: int = Field(alias="chunkIndex")
    similarity_score: float = Field(alias="similarityScore")
    token_estimate: int = Field(alias="tokenEstimate")
    text: str


class VectorSearchResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    collection_id: str = Field(alias="collectionId")
    query: str
    hits: List[VectorSearchHit]
    assembled_context: str = Field(alias="assembledContext")
    total_context_tokens: int = Field(alias="totalContextTokens")


# =============================================================================
# Phase 11 — Prompt Studio & Multimodal Engine
# =============================================================================


class PromptCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    template: str = Field(min_length=1)
    system_prompt: Optional[str] = Field(default=None, alias="systemPrompt")
    variables: List[str] = Field(default_factory=list)
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    agent_id: Optional[str] = Field(default=None, alias="agentId")
    tags: List[str] = Field(default_factory=list)


class PromptVersionCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    template: str = Field(min_length=1)
    system_prompt: Optional[str] = Field(default=None, alias="systemPrompt")
    variables: List[str] = Field(default_factory=list)
    change_note: str = Field(default="", max_length=300, alias="changeNote")


class PromptVersionRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    prompt_id: str = Field(alias="promptId")
    version: int
    template: str
    system_prompt: Optional[str] = Field(default=None, alias="systemPrompt")
    variables: List[str] = Field(default_factory=list)
    change_note: str = Field(default="", alias="changeNote")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class PromptRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    prompt_id: str = Field(alias="promptId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    description: str = ""
    active_version: int = Field(default=1, alias="activeVersion")
    latest_version: int = Field(default=1, alias="latestVersion")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    agent_id: Optional[str] = Field(default=None, alias="agentId")
    tags: List[str] = Field(default_factory=list)
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class PromptRenderRequest(BaseModel):
    variables: Dict[str, str] = Field(default_factory=dict)
    version: Optional[int] = None


class PromptRollbackRequest(BaseModel):
    target_version: int = Field(ge=1, alias="targetVersion")


class MultimodalAnalyzeRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    modality: Literal["image", "audio", "video", "document"]
    model: str = "auto"
    prompt: str = Field(min_length=1)
    media_url: Optional[str] = Field(default=None, alias="mediaUrl")
    base64_data: Optional[str] = Field(default=None, alias="base64Data")
    mime_type: Optional[str] = Field(default=None, alias="mimeType")
    max_tokens: int = Field(default=512, ge=1, alias="maxTokens")

