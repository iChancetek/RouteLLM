"""Unified AI Gateway OpenAI-compatible & provider-neutral contracts and Firestore metering records."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field

from app.domain.models import utc_now
from app.domain.providers import (
    MetadataProvenance,
    ModelFamily,
    ServingProvider,
)
from app.domain.routing import RoutingDecisionRecord, RoutingProfile, RoutingStrategy


class GatewayPrincipal(BaseModel):
    """Unified authenticated identity resolved from either a RouteLLM API key or Firebase ID token."""

    tenant_id: str
    auth_mode: Literal["api_key", "firebase_user"]
    actor_uid: Optional[str] = None
    api_key_id: Optional[str] = None
    scopes: List[str] = Field(default_factory=list)
    allowed_models: List[str] = Field(default_factory=list)
    allowed_providers: List[str] = Field(default_factory=list)
    application_ids: List[str] = Field(default_factory=list)
    project_ids: List[str] = Field(default_factory=list)
    rate_limit_rpm: Optional[int] = None
    budget_limit_usd: Optional[float] = None


# =============================================================================
# /v1/chat/completions (OpenAI-Compatible + RouteLLM Extensions)
# =============================================================================


class OpenAIToolFunction(BaseModel):
    name: str
    description: str = ""
    parameters: Dict[str, Any] = Field(default_factory=dict)


class OpenAITool(BaseModel):
    type: Literal["function"] = "function"
    function: OpenAIToolFunction


class OpenAIChatMessage(BaseModel):
    role: Literal["system", "user", "assistant", "tool"]
    content: Union[str, List[Dict[str, Any]], None] = ""
    name: Optional[str] = None
    tool_call_id: Optional[str] = None
    tool_calls: Optional[List[Dict[str, Any]]] = None


class ChatCompletionRequest(BaseModel):
    model: str = Field(min_length=1, max_length=250)
    messages: List[OpenAIChatMessage] = Field(min_length=1)
    temperature: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    top_p: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    max_tokens: Optional[int] = Field(default=None, ge=1)
    stop: Optional[Union[str, List[str]]] = None
    stream: bool = False
    tools: Optional[List[OpenAITool]] = None
    tool_choice: Optional[Union[str, Dict[str, Any]]] = None
    response_format: Optional[Dict[str, Any]] = None
    reasoning_effort: Optional[str] = None
    # RouteLLM provider-neutral extensions
    routing_profile: Optional[RoutingProfile] = None
    routing_strategy: Optional[RoutingStrategy] = None
    policy_id: Optional[str] = None
    provider_connection_id: Optional[str] = None
    serving_provider: Optional[ServingProvider] = None
    application_id: Optional[str] = None
    project_id: Optional[str] = None
    agent_id: Optional[str] = None
    cache: Optional[bool] = None
    provider_extensions: Dict[str, Any] = Field(default_factory=dict)
    metadata: Dict[str, Any] = Field(default_factory=dict)


class RouteLLMMetadataEnvelope(BaseModel):
    request_id: str
    tenant_id: str
    connection_id: str
    serving_provider: ServingProvider
    model_family: ModelFamily
    endpoint_url: str
    latency_ms: float
    estimated_cost_usd: Optional[float] = None
    pricing_provenance: MetadataProvenance = MetadataProvenance.UNKNOWN
    reasoning_content: Optional[str] = None
    routing_decision: Optional[RoutingDecisionRecord] = None
    cache_hit: bool = False
    cache_match_type: Optional[str] = None


class ChatCompletionUsage(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    cached_tokens: Optional[int] = None
    reasoning_tokens: Optional[int] = None


class ChatCompletionChoiceMessage(BaseModel):
    role: Literal["assistant"] = "assistant"
    content: Optional[str] = ""
    reasoning_content: Optional[str] = None
    tool_calls: Optional[List[Dict[str, Any]]] = None


class ChatCompletionChoice(BaseModel):
    index: int = 0
    message: ChatCompletionChoiceMessage
    finish_reason: Optional[str] = "stop"


class ChatCompletionResponse(BaseModel):
    id: str
    object: Literal["chat.completion"] = "chat.completion"
    created: int
    model: str
    choices: List[ChatCompletionChoice]
    usage: ChatCompletionUsage
    routellm: RouteLLMMetadataEnvelope


# =============================================================================
# /v1/responses (Responses API Style)
# =============================================================================


class ResponsesCreateRequest(BaseModel):
    model: str = Field(min_length=1, max_length=250)
    input: Union[str, List[Dict[str, Any]]]
    instructions: Optional[str] = None
    temperature: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    max_output_tokens: Optional[int] = Field(default=None, ge=1)
    tools: Optional[List[Dict[str, Any]]] = None
    text: Optional[Dict[str, Any]] = None
    stream: bool = False
    routing_profile: Optional[RoutingProfile] = None
    routing_strategy: Optional[RoutingStrategy] = None
    policy_id: Optional[str] = None
    provider_connection_id: Optional[str] = None
    serving_provider: Optional[ServingProvider] = None
    application_id: Optional[str] = None
    project_id: Optional[str] = None
    agent_id: Optional[str] = None
    cache: Optional[bool] = None
    metadata: Dict[str, Any] = Field(default_factory=dict)


class ResponsesCreateResponse(BaseModel):
    id: str
    object: Literal["response"] = "response"
    created_at: int
    status: Literal["completed", "failed"] = "completed"
    model: str
    output: List[Dict[str, Any]]
    output_text: str
    usage: Dict[str, Any]
    routellm: RouteLLMMetadataEnvelope


# =============================================================================
# /v1/embeddings
# =============================================================================


class EmbeddingCreateRequest(BaseModel):
    model: str = Field(min_length=1, max_length=250)
    input: Union[str, List[str]]
    dimensions: Optional[int] = Field(default=None, ge=1, le=4096)
    encoding_format: Literal["float"] = "float"
    provider_connection_id: Optional[str] = None
    serving_provider: Optional[ServingProvider] = None
    application_id: Optional[str] = None
    project_id: Optional[str] = None


class EmbeddingDataItem(BaseModel):
    object: Literal["embedding"] = "embedding"
    index: int
    embedding: List[float]


class EmbeddingCreateResponse(BaseModel):
    object: Literal["list"] = "list"
    data: List[EmbeddingDataItem]
    model: str
    usage: Dict[str, int]
    routellm: RouteLLMMetadataEnvelope


# =============================================================================
# Authoritative Firestore Request & Usage Metering Records
# =============================================================================


class RequestExecutionRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    request_id: str = Field(alias="requestId")
    tenant_id: str = Field(alias="tenantId")
    endpoint: Literal["/v1/chat/completions", "/v1/responses", "/v1/embeddings"]
    auth_mode: Literal["api_key", "firebase_user"] = Field(alias="authMode")
    actor_uid: Optional[str] = Field(default=None, alias="actorUid")
    api_key_id: Optional[str] = Field(default=None, alias="apiKeyId")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    project_id: Optional[str] = Field(default=None, alias="projectId")
    agent_id: Optional[str] = Field(default=None, alias="agentId")
    requested_model: str = Field(alias="requestedModel")
    resolved_model_id: str = Field(alias="resolvedModelId")
    connection_id: str = Field(alias="connectionId")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    model_family: ModelFamily = Field(alias="modelFamily")
    stream: bool = False
    status: Literal["succeeded", "failed", "cancelled"] = "succeeded"
    error_kind: Optional[str] = Field(default=None, alias="errorKind")
    error_message: Optional[str] = Field(default=None, alias="errorMessage")
    latency_ms: float = Field(default=0.0, alias="latencyMs")
    ttft_ms: Optional[float] = Field(default=None, alias="ttftMs")
    input_tokens: int = Field(default=0, alias="inputTokens")
    output_tokens: int = Field(default=0, alias="outputTokens")
    total_tokens: int = Field(default=0, alias="totalTokens")
    estimated_cost_usd: Optional[float] = Field(default=None, alias="estimatedCostUsd")
    routing_decision: Optional[RoutingDecisionRecord] = Field(
        default=None, alias="routingDecision"
    )
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class UsageMeteringRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    usage_id: str = Field(alias="usageId")
    request_id: str = Field(alias="requestId")
    tenant_id: str = Field(alias="tenantId")
    actor_uid: Optional[str] = Field(default=None, alias="actorUid")
    api_key_id: Optional[str] = Field(default=None, alias="apiKeyId")
    application_id: Optional[str] = Field(default=None, alias="applicationId")
    project_id: Optional[str] = Field(default=None, alias="projectId")
    agent_id: Optional[str] = Field(default=None, alias="agentId")
    connection_id: str = Field(alias="connectionId")
    serving_provider: ServingProvider = Field(alias="servingProvider")
    model_id: str = Field(alias="modelId")
    model_family: ModelFamily = Field(alias="modelFamily")
    input_tokens: int = Field(default=0, alias="inputTokens")
    output_tokens: int = Field(default=0, alias="outputTokens")
    total_tokens: int = Field(default=0, alias="totalTokens")
    cached_tokens: Optional[int] = Field(default=None, alias="cachedTokens")
    reasoning_tokens: Optional[int] = Field(default=None, alias="reasoningTokens")
    estimated_cost_usd: Optional[float] = Field(default=None, alias="estimatedCostUsd")
    actual_cost_usd: Optional[float] = Field(default=None, alias="actualCostUsd")
    pricing_provenance: MetadataProvenance = Field(
        default=MetadataProvenance.UNKNOWN, alias="pricingProvenance"
    )
    latency_ms: float = Field(default=0.0, alias="latencyMs")
    status: Literal["succeeded", "failed", "cancelled"] = "succeeded"
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")

