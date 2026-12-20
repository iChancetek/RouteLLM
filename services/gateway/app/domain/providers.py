"""Provider-neutral canonical contracts for models, requests, streaming, health, and errors."""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field

from app.domain.models import utc_now


class ModelFamily(str, Enum):
    OPENAI = "openai"
    CLAUDE = "claude"
    GEMINI = "gemini"
    DEEPSEEK = "deepseek"
    KIMI = "kimi"
    GLM = "glm"
    GROK = "grok"
    LLAMA = "llama"
    OTHER = "other"


class ServingProvider(str, Enum):
    OPENAI = "openai"
    ANTHROPIC = "anthropic"
    GEMINI = "gemini"
    DEEPSEEK = "deepseek"
    XAI = "xai"
    MOONSHOT = "moonshot"
    ZHIPU = "zhipu"
    GROQ = "groq"
    TOGETHER = "together"
    FIREWORKS = "fireworks"
    DEEPINFRA = "deepinfra"
    META_LLAMA = "meta_llama"
    SELF_HOSTED_VLLM = "self_hosted_vllm"
    SELF_HOSTED_SGLANG = "self_hosted_sglang"
    SELF_HOSTED_TENSORRT = "self_hosted_tensorrt_llm"
    OPENAI_COMPATIBLE = "openai_compatible"


class ProviderProtocol(str, Enum):
    OPENAI_COMPATIBLE = "openai_compatible"
    ANTHROPIC_MESSAGES = "anthropic_messages"
    GEMINI_NATIVE = "gemini_native"


class MetadataProvenance(str, Enum):
    PROVIDER_DOCUMENTED = "provider_documented"
    DISCOVERED_LIVE = "discovered_live"
    ADMIN_VERIFIED = "admin_verified"
    PUBLICLY_REPORTED = "publicly_reported"
    UNKNOWN = "unknown"


class ProviderHealthStatus(str, Enum):
    HEALTHY = "healthy"
    DEGRADED = "degraded"
    UNHEALTHY = "unhealthy"
    UNVERIFIED = "unverified"


class ProviderErrorKind(str, Enum):
    AUTH_ERROR = "auth_error"
    RATE_LIMIT = "rate_limit"
    TIMEOUT = "timeout"
    SERVER_ERROR = "server_error"
    BAD_REQUEST = "bad_request"
    MODEL_NOT_FOUND = "model_not_found"
    NETWORK_ERROR = "network_error"
    UNSUPPORTED_CAPABILITY = "unsupported_capability"


class ProviderExecutionError(Exception):
    """Normalized provider execution error preserving retryability and upstream metadata."""

    def __init__(
        self,
        message: str,
        *,
        kind: ProviderErrorKind,
        serving_provider: str,
        status_code: Optional[int] = None,
        retryable: bool = False,
        retry_after_seconds: Optional[float] = None,
        raw_error: Optional[Any] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.kind = kind
        self.serving_provider = serving_provider
        self.status_code = status_code
        self.retryable = retryable
        self.retry_after_seconds = retry_after_seconds
        self.raw_error = raw_error


# =============================================================================
# Canonical Inference Request / Response / Stream Contracts
# =============================================================================


class CanonicalContentPart(BaseModel):
    type: Literal["text", "image_url", "audio", "video", "document"]
    text: Optional[str] = None
    url: Optional[str] = None
    base64_data: Optional[str] = None
    mime_type: Optional[str] = None


class CanonicalToolCall(BaseModel):
    id: str
    name: str
    arguments_json: str


class CanonicalMessage(BaseModel):
    role: Literal["system", "user", "assistant", "tool"]
    content: Union[str, List[CanonicalContentPart]] = ""
    name: Optional[str] = None
    tool_call_id: Optional[str] = None
    tool_calls: List[CanonicalToolCall] = Field(default_factory=list)


class CanonicalToolDefinition(BaseModel):
    name: str
    description: str = ""
    parameters: Dict[str, Any] = Field(default_factory=dict)


class CanonicalResponseFormat(BaseModel):
    type: Literal["text", "json_object", "json_schema"] = "text"
    json_schema: Optional[Dict[str, Any]] = None


class CanonicalRequest(BaseModel):
    model: str
    messages: List[CanonicalMessage]
    temperature: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    top_p: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    max_tokens: Optional[int] = Field(default=None, ge=1)
    stop: Optional[List[str]] = None
    stream: bool = False
    tools: List[CanonicalToolDefinition] = Field(default_factory=list)
    tool_choice: Optional[Union[str, Dict[str, Any]]] = None
    response_format: Optional[CanonicalResponseFormat] = None
    reasoning_effort: Optional[str] = None
    provider_extensions: Dict[str, Any] = Field(default_factory=dict)
    metadata: Dict[str, Any] = Field(default_factory=dict)


class CanonicalUsage(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    cached_tokens: Optional[int] = None
    reasoning_tokens: Optional[int] = None


class CanonicalResponse(BaseModel):
    id: str
    model: str
    serving_provider: ServingProvider
    model_family: ModelFamily
    content: str = ""
    reasoning_content: Optional[str] = None
    tool_calls: List[CanonicalToolCall] = Field(default_factory=list)
    finish_reason: Optional[str] = None
    usage: CanonicalUsage = Field(default_factory=CanonicalUsage)
    latency_ms: float = 0.0
    provider_metadata: Dict[str, Any] = Field(default_factory=dict)


class CanonicalStreamEvent(BaseModel):
    event_type: Literal["text_delta", "reasoning_delta", "tool_call_delta", "usage", "done", "error"]
    delta_text: Optional[str] = None
    reasoning_delta: Optional[str] = None
    tool_call_index: Optional[int] = None
    tool_call_id: Optional[str] = None
    tool_call_name: Optional[str] = None
    tool_call_arguments_delta: Optional[str] = None
    usage: Optional[CanonicalUsage] = None
    finish_reason: Optional[str] = None
    error_message: Optional[str] = None
    provider_metadata: Dict[str, Any] = Field(default_factory=dict)


class CanonicalEmbeddingResponse(BaseModel):
    model: str
    serving_provider: ServingProvider
    embeddings: List[List[float]]
    dimensions: int
    usage: CanonicalUsage = Field(default_factory=CanonicalUsage)


# =============================================================================
# Provider Connection, Model Registry & Architecture Intelligence Contracts
# =============================================================================


class ProviderPresetDescriptor(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    serving_provider: ServingProvider = Field(alias="servingProvider")
    display_name: str = Field(alias="displayName")
    protocol: ProviderProtocol
    default_base_url: Optional[str] = Field(default=None, alias="defaultBaseUrl")
    regional_endpoints: Dict[str, str] = Field(default_factory=dict, alias="regionalEndpoints")
    typical_model_families: List[ModelFamily] = Field(default_factory=list, alias="typicalModelFamilies")
    discovery_path: str = Field(default="/models", alias="discoveryPath")
    requires_api_key: bool = Field(default=True, alias="requiresApiKey")
    is_self_hosted: bool = Field(default=False, alias="isSelfHosted")
    docs_url: Optional[str] = Field(default=None, alias="docsUrl")


class ProviderConnectionCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=100)
    serving_provider: ServingProvider = Field(alias="servingProvider")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    base_url: Optional[str] = Field(default=None, alias="baseUrl")
    region: Optional[str] = None
    auth_type: Literal["bearer", "x_api_key", "query_or_header", "custom_header", "none"] = Field(
        default="bearer", alias="authType"
    )
    custom_auth_header: Optional[str] = Field(default=None, alias="customAuthHeader")
    api_key: Optional[str] = Field(default=None, alias="apiKey")
    env_secret_name: Optional[str] = Field(default=None, alias="envSecretName")
    priority: int = Field(default=100, ge=1, le=1000)
    enabled: bool = True
    verify_on_create: bool = Field(default=False, alias="verifyOnCreate")
    notes: str = Field(default="", max_length=500)


class ProviderConnectionUpdateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    base_url: Optional[str] = Field(default=None, alias="baseUrl")
    region: Optional[str] = None
    priority: Optional[int] = Field(default=None, ge=1, le=1000)
    enabled: Optional[bool] = None
    notes: Optional[str] = Field(default=None, max_length=500)


class ProviderSecretRotateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    api_key: str = Field(min_length=4, alias="apiKey")


class ProviderConnectionRecord(BaseModel):
    """Firestore record for a tenant provider connection — NEVER contains plaintext secrets."""

    model_config = ConfigDict(populate_by_name=True)

    connection_id: str = Field(alias="connectionId")
    tenant_id: str = Field(alias="tenantId")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    application_name: Optional[str] = Field(default=None, alias="applicationName")
    name: str
    serving_provider: ServingProvider = Field(alias="servingProvider")
    protocol: ProviderProtocol
    base_url: str = Field(alias="baseUrl")
    region: Optional[str] = None
    auth_type: Literal["bearer", "x_api_key", "query_or_header", "custom_header", "none"] = Field(
        default="bearer", alias="authType"
    )
    custom_auth_header: Optional[str] = Field(default=None, alias="customAuthHeader")
    secret_ref: Optional[str] = Field(default=None, alias="secretRef")
    masked_key: str = Field(default="none", alias="maskedKey")
    enabled: bool = True
    priority: int = 100
    notes: str = ""
    health_status: ProviderHealthStatus = Field(
        default=ProviderHealthStatus.UNVERIFIED, alias="healthStatus"
    )
    last_health_check_at: Optional[datetime] = Field(default=None, alias="lastHealthCheckAt")
    last_discovery_at: Optional[datetime] = Field(default=None, alias="lastDiscoveryAt")
    last_latency_ms: Optional[float] = Field(default=None, alias="lastLatencyMs")
    last_error: Optional[str] = Field(default=None, alias="lastError")
    discovered_models_count: int = Field(default=0, alias="discoveredModelsCount")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class ProviderHealthCheckResult(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    connection_id: str = Field(alias="connectionId")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    status: ProviderHealthStatus
    latency_ms: float = Field(alias="latencyMs")
    models_accessible: Optional[int] = Field(default=None, alias="modelsAccessible")
    error_message: Optional[str] = Field(default=None, alias="errorMessage")
    checked_at: datetime = Field(default_factory=utc_now, alias="checkedAt")


class ModelArchitectureMetadata(BaseModel):
    """Documented model architecture intelligence — explicitly tracks factual provenance."""

    model_config = ConfigDict(populate_by_name=True)

    architecture_family: Optional[str] = Field(default=None, alias="architectureFamily")
    density: Optional[Literal["dense", "sparse_moe", "unknown"]] = None
    attention_type: Optional[str] = Field(default=None, alias="attentionType")
    quantization: Optional[str] = None
    inference_engine: Optional[str] = Field(default=None, alias="inferenceEngine")
    provenance: MetadataProvenance = MetadataProvenance.UNKNOWN


class DiscoveredModel(BaseModel):
    """Raw model entry returned by a provider adapter's discovery method."""

    model_id: str
    display_name: str
    model_family: ModelFamily
    modalities: List[str] = Field(default_factory=lambda: ["text"])
    context_window: Optional[int] = None
    max_output_tokens: Optional[int] = None
    supports_streaming: Optional[bool] = None
    supports_tools: Optional[bool] = None
    supports_structured_outputs: Optional[bool] = None
    supports_vision: Optional[bool] = None
    supports_audio: Optional[bool] = None
    supports_video: Optional[bool] = None
    supports_reasoning: Optional[bool] = None
    supports_embeddings: Optional[bool] = None
    input_price_per_million_usd: Optional[float] = None
    output_price_per_million_usd: Optional[float] = None
    metadata_provenance: MetadataProvenance = MetadataProvenance.DISCOVERED_LIVE
    raw_provider_metadata: Dict[str, Any] = Field(default_factory=dict)


class ModelRegistryEntry(BaseModel):
    """Distinct tenant route candidate decoupling model_family from serving_provider/endpoint."""

    model_config = ConfigDict(populate_by_name=True)

    entry_id: str = Field(alias="entryId")
    tenant_id: str = Field(alias="tenantId")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    connection_id: str = Field(alias="connectionId")
    connection_name: str = Field(alias="connectionName")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    endpoint_url: str = Field(alias="endpointUrl")
    model_id: str = Field(alias="modelId")
    display_name: str = Field(alias="displayName")
    model_family: ModelFamily = Field(alias="modelFamily")
    enabled: bool = True
    modalities: List[str] = Field(default_factory=lambda: ["text"])
    context_window: Optional[int] = Field(default=None, alias="contextWindow")
    max_output_tokens: Optional[int] = Field(default=None, alias="maxOutputTokens")
    supports_streaming: Optional[bool] = Field(default=None, alias="supportsStreaming")
    supports_tools: Optional[bool] = Field(default=None, alias="supportsTools")
    supports_structured_outputs: Optional[bool] = Field(
        default=None, alias="supportsStructuredOutputs"
    )
    supports_vision: Optional[bool] = Field(default=None, alias="supportsVision")
    supports_audio: Optional[bool] = Field(default=None, alias="supportsAudio")
    supports_video: Optional[bool] = Field(default=None, alias="supportsVideo")
    supports_reasoning: Optional[bool] = Field(default=None, alias="supportsReasoning")
    supports_embeddings: Optional[bool] = Field(default=None, alias="supportsEmbeddings")
    input_price_per_million_usd: Optional[float] = Field(
        default=None, alias="inputPricePerMillionUsd"
    )
    output_price_per_million_usd: Optional[float] = Field(
        default=None, alias="outputPricePerMillionUsd"
    )
    pricing_provenance: MetadataProvenance = Field(
        default=MetadataProvenance.UNKNOWN, alias="pricingProvenance"
    )
    capability_provenance: MetadataProvenance = Field(
        default=MetadataProvenance.DISCOVERED_LIVE, alias="capabilityProvenance"
    )
    architecture: ModelArchitectureMetadata = Field(default_factory=ModelArchitectureMetadata)
    region: Optional[str] = None
    deprecation_status: Literal["active", "deprecated", "sunset"] = Field(
        default="active", alias="deprecationStatus"
    )
    discovered_at: datetime = Field(default_factory=utc_now, alias="discoveredAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class ManualModelRegisterRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    connection_id: str = Field(alias="connectionId")
    model_id: str = Field(min_length=1, max_length=200, alias="modelId")
    display_name: Optional[str] = Field(default=None, alias="displayName")
    model_family: Optional[ModelFamily] = Field(default=None, alias="modelFamily")
    modalities: List[str] = Field(default_factory=lambda: ["text"])
    context_window: Optional[int] = Field(default=None, ge=1, alias="contextWindow")
    max_output_tokens: Optional[int] = Field(default=None, ge=1, alias="maxOutputTokens")
    supports_streaming: Optional[bool] = Field(default=True, alias="supportsStreaming")
    supports_tools: Optional[bool] = Field(default=None, alias="supportsTools")
    supports_structured_outputs: Optional[bool] = Field(
        default=None, alias="supportsStructuredOutputs"
    )
    supports_vision: Optional[bool] = Field(default=None, alias="supportsVision")
    supports_audio: Optional[bool] = Field(default=None, alias="supportsAudio")
    supports_video: Optional[bool] = Field(default=None, alias="supportsVideo")
    supports_reasoning: Optional[bool] = Field(default=None, alias="supportsReasoning")
    supports_embeddings: Optional[bool] = Field(default=None, alias="supportsEmbeddings")
    input_price_per_million_usd: Optional[float] = Field(
        default=None, ge=0, alias="inputPricePerMillionUsd"
    )
    output_price_per_million_usd: Optional[float] = Field(
        default=None, ge=0, alias="outputPricePerMillionUsd"
    )
    architecture: Optional[ModelArchitectureMetadata] = None


class ModelEntryUpdateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    enabled: Optional[bool] = None
    display_name: Optional[str] = Field(default=None, alias="displayName")
    context_window: Optional[int] = Field(default=None, ge=1, alias="contextWindow")
    max_output_tokens: Optional[int] = Field(default=None, ge=1, alias="maxOutputTokens")
    input_price_per_million_usd: Optional[float] = Field(
        default=None, ge=0, alias="inputPricePerMillionUsd"
    )
    output_price_per_million_usd: Optional[float] = Field(
        default=None, ge=0, alias="outputPricePerMillionUsd"
    )
    deprecation_status: Optional[Literal["active", "deprecated", "sunset"]] = Field(
        default=None, alias="deprecationStatus"
    )


class DiscoverySyncResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    connection_id: str = Field(alias="connectionId")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    discovered_count: int = Field(alias="discoveredCount")
    models: List[ModelRegistryEntry]

