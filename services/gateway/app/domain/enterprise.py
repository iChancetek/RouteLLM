"""Domain contracts for Phase 12 (Agents & Pipelines), Phase 13 (Governance & Platform Admin), Phase 15 (WYRES/OTLP Integrations), and Phase 16 (Adaptive Intelligence)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.domain.models import utc_now
from app.domain.routing import RoutingProfile


# =============================================================================
# Phase 12 — Agent-Aware Routing & Multi-Agent Pipelines
# =============================================================================


class AgentCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=100)
    role_description: str = Field(default="", max_length=500, alias="roleDescription")
    preferred_model_or_alias: str = Field(default="auto", alias="preferredModelOrAlias")
    routing_profile: RoutingProfile = Field(default=RoutingProfile.BALANCED, alias="routingProfile")
    system_prompt: str = Field(default="", max_length=4000, alias="systemPrompt")
    allowed_tools: List[str] = Field(default_factory=list, alias="allowedTools")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    monthly_budget_usd: Optional[float] = Field(default=None, ge=0.0, alias="monthlyBudgetUsd")
    rate_limit_rpm: Optional[int] = Field(default=None, ge=1, alias="rateLimitRpm")


class AgentRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    agent_id: str = Field(alias="agentId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    role_description: str = Field(default="", alias="roleDescription")
    preferred_model_or_alias: str = Field(default="auto", alias="preferredModelOrAlias")
    routing_profile: RoutingProfile = Field(default=RoutingProfile.BALANCED, alias="routingProfile")
    system_prompt: str = Field(default="", alias="systemPrompt")
    allowed_tools: List[str] = Field(default_factory=list, alias="allowedTools")
    allowed_models: List[str] = Field(default_factory=list, alias="allowedModels")
    monthly_budget_usd: Optional[float] = Field(default=None, alias="monthlyBudgetUsd")
    rate_limit_rpm: Optional[int] = Field(default=None, alias="rateLimitRpm")
    status: Literal["active", "paused"] = "active"
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class PipelineStepDefinition(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    step_id: str = Field(min_length=1, max_length=64, alias="stepId")
    name: str = Field(min_length=1, max_length=100)
    agent_id: Optional[str] = Field(default=None, alias="agentId")
    model_or_alias: str = Field(default="auto", alias="modelOrAlias")
    prompt_template: str = Field(min_length=1, alias="promptTemplate")
    condition_contains: Optional[str] = Field(default=None, alias="conditionContains")
    requires_human_approval: bool = Field(default=False, alias="requiresHumanApproval")


class PipelineCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    topology: Literal["sequential", "parallel", "conditional", "consensus"] = "sequential"
    steps: List[PipelineStepDefinition] = Field(min_length=1, max_length=10)
    max_concurrency: int = Field(default=3, ge=1, le=5, alias="maxConcurrency")


class PipelineRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    pipeline_id: str = Field(alias="pipelineId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    description: str = ""
    topology: Literal["sequential", "parallel", "conditional", "consensus"]
    steps: List[PipelineStepDefinition]
    max_concurrency: int = Field(default=3, alias="maxConcurrency")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")


class PipelineExecuteRequest(BaseModel):
    input_text: str = Field(min_length=1, alias="inputText")
    max_tokens_per_step: int = Field(default=512, ge=1, alias="maxTokensPerStep")


class PipelineStepResult(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    step_id: str = Field(alias="stepId")
    name: str
    status: Literal["succeeded", "skipped_condition", "awaiting_approval", "failed"]
    resolved_model: Optional[str] = Field(default=None, alias="resolvedModel")
    serving_provider: Optional[str] = Field(default=None, alias="servingProvider")
    output: str = ""
    latency_ms: float = Field(default=0.0, alias="latencyMs")
    total_tokens: int = Field(default=0, alias="totalTokens")
    error_message: Optional[str] = Field(default=None, alias="errorMessage")


class PipelineExecutionRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    execution_id: str = Field(alias="executionId")
    pipeline_id: str = Field(alias="pipelineId")
    pipeline_name: str = Field(alias="pipelineName")
    tenant_id: str = Field(alias="tenantId")
    topology: str
    input_text: str = Field(alias="inputText")
    status: Literal["running", "awaiting_approval", "completed", "failed", "rejected"]
    paused_at_step_index: Optional[int] = Field(default=None, alias="pausedAtStepIndex")
    step_results: List[PipelineStepResult] = Field(default_factory=list, alias="stepResults")
    final_output: str = Field(default="", alias="finalOutput")
    total_tokens: int = Field(default=0, alias="totalTokens")
    approved_by: Optional[str] = Field(default=None, alias="approvedBy")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


# =============================================================================
# Phase 13 — Governance & PII Redaction
# =============================================================================


class GovernancePolicyUpdateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    pii_redaction_enabled: bool = Field(default=True, alias="piiRedactionEnabled")
    redact_before_provider: bool = Field(default=False, alias="redactBeforeProvider")
    redact_in_telemetry: bool = Field(default=True, alias="redactInTelemetry")
    capture_prompts_in_telemetry: bool = Field(default=False, alias="capturePromptsInTelemetry")
    redact_categories: List[str] = Field(
        default_factory=lambda: ["email", "ssn", "phone", "credit_card", "api_key"],
        alias="redactCategories",
    )
    allowed_regions: List[str] = Field(default_factory=list, alias="allowedRegions")
    data_retention_days: int = Field(default=90, ge=7, le=3650, alias="dataRetentionDays")


class GovernancePolicyRecord(GovernancePolicyUpdateRequest):
    tenant_id: str = Field(alias="tenantId")
    updated_by: Optional[str] = Field(default=None, alias="updatedBy")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class PiiInspectRequest(BaseModel):
    text: str = Field(min_length=1)
    categories: Optional[List[str]] = None


# =============================================================================
# Phase 15 — WYRES & Multi-Destination OTLP Integrations (Optional & Failure-Isolated)
# =============================================================================


class ObservabilityIntegrationCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    integration_id: Optional[str] = Field(default=None, alias="integrationId")
    destination_type: Literal["wyres", "datadog", "grafana", "otlp_custom"] = Field(
        alias="destinationType"
    )
    name: str = Field(min_length=2, max_length=100)
    endpoint_url: str = Field(min_length=8, max_length=500, alias="endpointUrl")
    auth_header_name: str = Field(default="Authorization", alias="authHeaderName")
    auth_scheme_prefix: str = Field(default="Bearer ", alias="authSchemePrefix")
    api_key: Optional[str] = Field(default=None, alias="apiKey")
    enabled: bool = True
    export_traces: bool = Field(default=True, alias="exportTraces")
    export_metrics: bool = Field(default=True, alias="exportMetrics")
    capture_prompts: bool = Field(default=False, alias="capturePrompts")
    redact_pii: bool = Field(default=True, alias="redactPii")


class ObservabilityIntegrationRecord(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    integration_id: str = Field(alias="integrationId")
    tenant_id: str = Field(alias="tenantId")
    destination_type: Literal["wyres", "datadog", "grafana", "otlp_custom"] = Field(
        alias="destinationType"
    )
    name: str
    endpoint_url: str = Field(alias="endpointUrl")
    auth_header_name: str = Field(default="Authorization", alias="authHeaderName")
    auth_scheme_prefix: str = Field(default="Bearer ", alias="authSchemePrefix")
    secret_ref: Optional[str] = Field(default=None, alias="secretRef")
    masked_key: str = Field(default="none", alias="maskedKey")
    enabled: bool = True
    export_traces: bool = Field(default=True, alias="exportTraces")
    export_metrics: bool = Field(default=True, alias="exportMetrics")
    capture_prompts: bool = Field(default=False, alias="capturePrompts")
    redact_pii: bool = Field(default=True, alias="redactPii")
    status: Literal["connected", "degraded", "error", "disabled", "unverified"] = "unverified"
    delivered_spans_count: int = Field(default=0, alias="deliveredSpansCount")
    failed_exports_count: int = Field(default=0, alias="failedExportsCount")
    dropped_overflow_count: int = Field(default=0, alias="droppedOverflowCount")
    last_delivery_at: Optional[datetime] = Field(default=None, alias="lastDeliveryAt")
    last_error: Optional[str] = Field(default=None, alias="lastError")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


# =============================================================================
# Phase 16 — Adaptive Intelligence & Advisory Optimization
# =============================================================================


class AdaptiveRecommendation(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    recommendation_id: str = Field(alias="recommendationId")
    category: Literal["cost_optimization", "quality_regression", "provider_reliability", "routing_policy"]
    severity: Literal["info", "warning", "critical"]
    title: str
    summary: str
    evidence: Dict[str, Any] = Field(default_factory=dict)
    requires_human_approval: bool = Field(default=True, alias="requiresHumanApproval")


# =============================================================================
# Central MCP Tool Gateway — Governed Model Context Protocol Routing
# =============================================================================


class McpToolDescriptor(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str
    description: str = ""
    input_schema: Dict[str, Any] = Field(default_factory=dict, alias="inputSchema")


class McpServerCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=2, max_length=100)
    description: str = Field(default="", max_length=500)
    endpoint_url: str = Field(min_length=8, max_length=500, alias="endpointUrl")
    transport: Literal["http_jsonrpc", "sse"] = "http_jsonrpc"
    auth_header_name: str = Field(default="Authorization", alias="authHeaderName")
    auth_scheme_prefix: str = Field(default="Bearer ", alias="authSchemePrefix")
    api_key: Optional[str] = Field(default=None, alias="apiKey")
    allowed_tools: List[str] = Field(default_factory=list, alias="allowedTools")
    allowed_agent_ids: List[str] = Field(default_factory=list, alias="allowedAgentIds")
    rate_limit_rpm: Optional[int] = Field(default=60, ge=1, le=6000, alias="rateLimitRpm")
    enabled: bool = True


class McpServerRecord(BaseModel):
    """Firestore record for a governed MCP server behind the central RouteLLM gateway."""

    model_config = ConfigDict(populate_by_name=True)

    server_id: str = Field(alias="serverId")
    tenant_id: str = Field(alias="tenantId")
    name: str
    description: str = ""
    endpoint_url: str = Field(alias="endpointUrl")
    transport: Literal["http_jsonrpc", "sse"] = "http_jsonrpc"
    auth_header_name: str = Field(default="Authorization", alias="authHeaderName")
    auth_scheme_prefix: str = Field(default="Bearer ", alias="authSchemePrefix")
    secret_ref: Optional[str] = Field(default=None, alias="secretRef")
    masked_key: str = Field(default="none", alias="maskedKey")
    allowed_tools: List[str] = Field(default_factory=list, alias="allowedTools")
    allowed_agent_ids: List[str] = Field(default_factory=list, alias="allowedAgentIds")
    discovered_tools: List[McpToolDescriptor] = Field(default_factory=list, alias="discoveredTools")
    rate_limit_rpm: Optional[int] = Field(default=60, alias="rateLimitRpm")
    enabled: bool = True
    invocations_count: int = Field(default=0, alias="invocationsCount")
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(default_factory=utc_now, alias="createdAt")
    updated_at: datetime = Field(default_factory=utc_now, alias="updatedAt")


class McpToolInvokeRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    tool_name: str = Field(min_length=1, max_length=150, alias="toolName")
    arguments: Dict[str, Any] = Field(default_factory=dict)
    agent_id: Optional[str] = Field(default=None, alias="agentId")


class McpToolInvokeResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    server_id: str = Field(alias="serverId")
    server_name: str = Field(alias="serverName")
    tool_name: str = Field(alias="toolName")
    status: Literal["succeeded", "failed"] = "succeeded"
    latency_ms: float = Field(alias="latencyMs")
    result: Any = None
    error: Optional[str] = None


