"""Abstract repository contract enforcing strict tenant-scoped Firestore persistence."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional, Tuple

from app.domain.enterprise import (
    AgentCreateRequest,
    AgentRecord,
    GovernancePolicyRecord,
    GovernancePolicyUpdateRequest,
    McpServerRecord,
    McpToolDescriptor,
    ObservabilityIntegrationRecord,
    PipelineCreateRequest,
    PipelineExecutionRecord,
    PipelineRecord,
)
from app.domain.intelligence import (
    BenchmarkCreateRequest,
    BenchmarkRecord,
    ComparisonSessionRecord,
    ConversationRecord,
    ConversationSaveRequest,
    EvaluationRunRecord,
    HumanReviewRequest,
    ModelPromotionRecord,
    TelemetryEventRecord,
)
from app.domain.models import (
    ApiKeyContext,
    ApiKeyCreateRequest,
    ApiKeyRecord,
    ApiKeyRotateRequest,
    ApplicationCreateRequest,
    ApplicationRecord,
    ApplicationUpdateRequest,
    AuditLogRecord,
    AuthenticatedUser,
    BootstrapResponse,
    FileMetadataRecord,
    FileRegistrationRequest,
    MemberAddRequest,
    MemberRoleUpdateRequest,
    OverviewMetricsResponse,
    ProjectCreateRequest,
    ProjectRecord,
    TenantMemberRecord,
    TenantRecord,
    TenantRole,
    UserMembershipSummary,
)
from app.domain.gateway import (
    RequestExecutionRecord,
    UsageMeteringRecord,
)
from app.domain.platform import (
    BillingLedgerCreateRequest,
    BillingLedgerEntry,
    BudgetCreateRequest,
    BudgetRecord,
    CostIntelligenceSummary,
    KnowledgeChunkRecord,
    KnowledgeCollectionCreateRequest,
    KnowledgeCollectionRecord,
    PromptCreateRequest,
    PromptRecord,
    PromptVersionCreateRequest,
    PromptVersionRecord,
    SemanticCacheEntry,
    SemanticCacheStats,
    VectorSearchHit,
)
from app.domain.providers import (
    DiscoveredModel,
    ManualModelRegisterRequest,
    ModelEntryUpdateRequest,
    ModelFamily,
    ModelRegistryEntry,
    ProviderConnectionRecord,
    ProviderHealthCheckResult,
    ServingProvider,
)
from app.domain.routing import (
    RoutingPolicyCreateRequest,
    RoutingPolicyRecord,
    RoutingPolicyUpdateRequest,
)


class RouteLLMRepository(ABC):
    """Exclusive application persistence interface backed by Cloud Firestore."""

    # --- Users, Tenants & Memberships ---

    @abstractmethod
    def bootstrap_user(self, user: AuthenticatedUser) -> BootstrapResponse:
        """Atomically ensure user profile and isolated personal tenant exist."""

    @abstractmethod
    def get_tenant(self, tenant_id: str) -> Optional[TenantRecord]:
        ...

    @abstractmethod
    def list_user_memberships(self, uid: str) -> List[UserMembershipSummary]:
        ...

    @abstractmethod
    def create_organization(
        self, owner: AuthenticatedUser, name: str
    ) -> TenantRecord:
        ...

    @abstractmethod
    def get_member(self, tenant_id: str, uid: str) -> Optional[TenantMemberRecord]:
        ...

    @abstractmethod
    def list_members(self, tenant_id: str, limit: int = 50) -> List[TenantMemberRecord]:
        ...

    @abstractmethod
    def add_member(
        self, tenant_id: str, actor_uid: str, req: MemberAddRequest
    ) -> TenantMemberRecord:
        ...

    @abstractmethod
    def update_member(
        self, tenant_id: str, actor_uid: str, member_uid: str, req: MemberRoleUpdateRequest
    ) -> Optional[TenantMemberRecord]:
        ...

    # --- Projects ---

    @abstractmethod
    def list_projects(self, tenant_id: str, limit: int = 50) -> List[ProjectRecord]:
        ...

    @abstractmethod
    def create_project(
        self, tenant_id: str, actor_uid: str, req: ProjectCreateRequest
    ) -> ProjectRecord:
        ...

    @abstractmethod
    def delete_project(self, tenant_id: str, actor_uid: str, project_id: str) -> bool:
        ...

    # --- Applications ---

    @abstractmethod
    def list_applications(self, tenant_id: str, limit: int = 50) -> List[ApplicationRecord]:
        ...

    @abstractmethod
    def get_application(
        self, tenant_id: str, application_id: str
    ) -> Optional[ApplicationRecord]:
        ...

    @abstractmethod
    def create_application(
        self, tenant_id: str, actor_uid: str, req: ApplicationCreateRequest
    ) -> ApplicationRecord:
        ...

    @abstractmethod
    def update_application(
        self,
        tenant_id: str,
        actor_uid: str,
        application_id: str,
        req: ApplicationUpdateRequest,
    ) -> Optional[ApplicationRecord]:
        ...

    @abstractmethod
    def delete_application(
        self, tenant_id: str, actor_uid: str, application_id: str
    ) -> bool:
        ...

    # --- API Keys (Hash-Only Storage + O(1) Lookup) ---

    @abstractmethod
    def list_api_keys(self, tenant_id: str, limit: int = 50) -> List[ApiKeyRecord]:
        ...

    @abstractmethod
    def create_api_key(
        self,
        tenant_id: str,
        actor_uid: str,
        req: ApiKeyCreateRequest,
        key_prefix: str,
        key_hash: str,
    ) -> ApiKeyRecord:
        ...

    @abstractmethod
    def revoke_api_key(self, tenant_id: str, actor_uid: str, key_id: str) -> Optional[ApiKeyRecord]:
        ...

    @abstractmethod
    def rotate_api_key(
        self,
        tenant_id: str,
        actor_uid: str,
        key_id: str,
        req: ApiKeyRotateRequest,
        new_key_prefix: str,
        new_key_hash: str,
    ) -> Optional[ApiKeyRecord]:
        ...

    @abstractmethod
    def delete_api_key(self, tenant_id: str, actor_uid: str, key_id: str) -> str:
        """Delete a revoked or expired key record. Returns 'deleted', 'not_found', or 'active_must_revoke'."""

    @abstractmethod
    def resolve_api_key_by_hash(self, key_hash: str) -> Optional[ApiKeyContext]:
        ...

    # --- Tenant-Isolated Storage File Metadata ---

    @abstractmethod
    def list_files(self, tenant_id: str, limit: int = 50) -> List[FileMetadataRecord]:
        ...

    @abstractmethod
    def register_file(
        self, tenant_id: str, actor_uid: str, req: FileRegistrationRequest
    ) -> FileMetadataRecord:
        ...

    @abstractmethod
    def get_file(self, tenant_id: str, file_id: str) -> Optional[FileMetadataRecord]:
        ...

    @abstractmethod
    def delete_file(self, tenant_id: str, actor_uid: str, file_id: str) -> bool:
        ...

    # --- Audit Logs & Real Overview Metrics ---

    @abstractmethod
    def write_audit_log(
        self,
        tenant_id: str,
        actor_uid: str,
        action: str,
        resource_type: str,
        resource_id: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> AuditLogRecord:
        ...

    @abstractmethod
    def list_audit_logs(self, tenant_id: str, limit: int = 50) -> List[AuditLogRecord]:
        ...

    @abstractmethod
    def get_overview_metrics(
        self, tenant_id: str, role: TenantRole
    ) -> OverviewMetricsResponse:
        ...

    # --- Provider Connections & Serving-Endpoint-Aware Model Registry ---

    @abstractmethod
    def list_provider_connections(
        self, tenant_id: str, limit: int = 50, *, application_id: Optional[str] = None
    ) -> List[ProviderConnectionRecord]:
        ...

    @abstractmethod
    def get_provider_connection(
        self, tenant_id: str, connection_id: str
    ) -> Optional[ProviderConnectionRecord]:
        ...

    @abstractmethod
    def create_provider_connection(
        self, tenant_id: str, actor_uid: str, record: ProviderConnectionRecord
    ) -> ProviderConnectionRecord:
        ...

    @abstractmethod
    def update_provider_connection(
        self, tenant_id: str, actor_uid: str, connection_id: str, patch: Dict[str, Any]
    ) -> Optional[ProviderConnectionRecord]:
        ...

    @abstractmethod
    def delete_provider_connection(
        self, tenant_id: str, actor_uid: str, connection_id: str
    ) -> Optional[ProviderConnectionRecord]:
        ...

    @abstractmethod
    def record_provider_health(
        self, tenant_id: str, connection_id: str, result: ProviderHealthCheckResult
    ) -> Optional[ProviderConnectionRecord]:
        ...

    @abstractmethod
    def upsert_discovered_models(
        self,
        tenant_id: str,
        actor_uid: str,
        connection: ProviderConnectionRecord,
        discovered: List[DiscoveredModel],
    ) -> List[ModelRegistryEntry]:
        ...

    @abstractmethod
    def list_models(
        self,
        tenant_id: str,
        *,
        serving_provider: Optional[ServingProvider] = None,
        model_family: Optional[ModelFamily] = None,
        modality: Optional[str] = None,
        connection_id: Optional[str] = None,
        application_id: Optional[str] = None,
        enabled_only: bool = False,
        limit: int = 100,
    ) -> List[ModelRegistryEntry]:
        ...

    @abstractmethod
    def register_manual_model(
        self,
        tenant_id: str,
        actor_uid: str,
        connection: ProviderConnectionRecord,
        req: ManualModelRegisterRequest,
    ) -> ModelRegistryEntry:
        ...

    @abstractmethod
    def update_model_entry(
        self,
        tenant_id: str,
        actor_uid: str,
        entry_id: str,
        req: ModelEntryUpdateRequest,
    ) -> Optional[ModelRegistryEntry]:
        ...

    @abstractmethod
    def delete_model_entry(
        self, tenant_id: str, actor_uid: str, entry_id: str
    ) -> bool:
        ...

    # --- Gateway Requests & Idempotent Usage Metering ---

    @abstractmethod
    def record_gateway_execution(
        self,
        tenant_id: str,
        request_record: RequestExecutionRecord,
        usage_record: UsageMeteringRecord,
    ) -> None:
        """Persist request metadata, idempotent usage record, and update lifetime aggregates."""

    @abstractmethod
    def get_request_record(
        self, tenant_id: str, request_id: str
    ) -> Optional[RequestExecutionRecord]:
        ...

    @abstractmethod
    def list_request_records(
        self, tenant_id: str, limit: int = 100
    ) -> List[RequestExecutionRecord]:
        ...

    @abstractmethod
    def list_usage_records(
        self, tenant_id: str, limit: int = 50
    ) -> List[UsageMeteringRecord]:
        ...

    @abstractmethod
    def get_tenant_spent_usd(self, tenant_id: str) -> float:
        ...

    # --- Routing Policies ---

    @abstractmethod
    def list_routing_policies(
        self, tenant_id: str, limit: int = 50
    ) -> List[RoutingPolicyRecord]:
        ...

    @abstractmethod
    def get_routing_policy(
        self, tenant_id: str, policy_id: str
    ) -> Optional[RoutingPolicyRecord]:
        ...

    @abstractmethod
    def create_routing_policy(
        self, tenant_id: str, actor_uid: str, req: RoutingPolicyCreateRequest
    ) -> RoutingPolicyRecord:
        ...

    @abstractmethod
    def update_routing_policy(
        self,
        tenant_id: str,
        actor_uid: str,
        policy_id: str,
        req: RoutingPolicyUpdateRequest,
    ) -> Optional[RoutingPolicyRecord]:
        ...

    @abstractmethod
    def delete_routing_policy(
        self, tenant_id: str, actor_uid: str, policy_id: str
    ) -> bool:
        ...

    # --- Phase 6 Telemetry ---

    @abstractmethod
    def record_telemetry_event(self, tenant_id: str, event: TelemetryEventRecord) -> None:
        ...

    @abstractmethod
    def list_telemetry_events(
        self, tenant_id: str, limit: int = 200
    ) -> List[TelemetryEventRecord]:
        ...

    # --- Phase 8 Compare Mode, Benchmarks, Evaluations, Promotions, Private Conversations ---

    @abstractmethod
    def save_comparison(
        self, tenant_id: str, record: ComparisonSessionRecord
    ) -> ComparisonSessionRecord:
        ...

    @abstractmethod
    def list_comparisons(
        self, tenant_id: str, limit: int = 50
    ) -> List[ComparisonSessionRecord]:
        ...

    @abstractmethod
    def get_comparison(
        self, tenant_id: str, comparison_id: str
    ) -> Optional[ComparisonSessionRecord]:
        ...

    @abstractmethod
    def create_benchmark(
        self, tenant_id: str, actor_uid: str, req: BenchmarkCreateRequest
    ) -> BenchmarkRecord:
        ...

    @abstractmethod
    def list_benchmarks(self, tenant_id: str, limit: int = 50) -> List[BenchmarkRecord]:
        ...

    @abstractmethod
    def get_benchmark(self, tenant_id: str, benchmark_id: str) -> Optional[BenchmarkRecord]:
        ...

    @abstractmethod
    def delete_benchmark(self, tenant_id: str, actor_uid: str, benchmark_id: str) -> bool:
        ...

    @abstractmethod
    def save_evaluation(
        self, tenant_id: str, record: EvaluationRunRecord
    ) -> EvaluationRunRecord:
        ...

    @abstractmethod
    def list_evaluations(
        self, tenant_id: str, limit: int = 50
    ) -> List[EvaluationRunRecord]:
        ...

    @abstractmethod
    def get_evaluation(
        self, tenant_id: str, evaluation_id: str
    ) -> Optional[EvaluationRunRecord]:
        ...

    @abstractmethod
    def add_evaluation_human_review(
        self,
        tenant_id: str,
        reviewer_uid: str,
        evaluation_id: str,
        req: HumanReviewRequest,
    ) -> Optional[EvaluationRunRecord]:
        ...

    @abstractmethod
    def save_promotion(
        self, tenant_id: str, actor_uid: str, record: ModelPromotionRecord
    ) -> ModelPromotionRecord:
        ...

    @abstractmethod
    def list_promotions(
        self, tenant_id: str, limit: int = 50
    ) -> List[ModelPromotionRecord]:
        ...

    @abstractmethod
    def get_promotion(
        self, tenant_id: str, promotion_id: str
    ) -> Optional[ModelPromotionRecord]:
        ...

    @abstractmethod
    def update_promotion(
        self, tenant_id: str, actor_uid: str, promotion_id: str, patch: Dict[str, Any]
    ) -> Optional[ModelPromotionRecord]:
        ...

    @abstractmethod
    def save_conversation(
        self, tenant_id: str, owner_uid: str, req: ConversationSaveRequest
    ) -> ConversationRecord:
        ...

    @abstractmethod
    def list_conversations(
        self, tenant_id: str, owner_uid: str, *, include_all_for_admin: bool = False, limit: int = 50
    ) -> List[ConversationRecord]:
        ...

    @abstractmethod
    def get_conversation(
        self, tenant_id: str, conversation_id: str
    ) -> Optional[ConversationRecord]:
        ...

    @abstractmethod
    def delete_conversation(
        self, tenant_id: str, actor_uid: str, conversation_id: str
    ) -> bool:
        ...

    # --- Phase 9 Billing Ledger, Atomic Budgets & Semantic Cache ---

    @abstractmethod
    def append_billing_ledger(
        self, tenant_id: str, actor_uid: Optional[str], req: BillingLedgerCreateRequest
    ) -> BillingLedgerEntry:
        ...

    @abstractmethod
    def list_billing_ledger(
        self, tenant_id: str, limit: int = 100
    ) -> List[BillingLedgerEntry]:
        ...

    @abstractmethod
    def create_budget(
        self, tenant_id: str, actor_uid: str, req: BudgetCreateRequest
    ) -> BudgetRecord:
        ...

    @abstractmethod
    def list_budgets(self, tenant_id: str, limit: int = 50) -> List[BudgetRecord]:
        ...

    @abstractmethod
    def reserve_budget(
        self, tenant_id: str, budget_id: str, request_id: str, amount_usd: float
    ) -> BudgetRecord:
        ...

    @abstractmethod
    def reconcile_budget(
        self, tenant_id: str, budget_id: str, request_id: str, actual_cost_usd: float
    ) -> BudgetRecord:
        ...

    @abstractmethod
    def get_cost_intelligence(self, tenant_id: str) -> CostIntelligenceSummary:
        ...

    @abstractmethod
    def store_cache_entry(self, tenant_id: str, entry: SemanticCacheEntry) -> SemanticCacheEntry:
        ...

    @abstractmethod
    def lookup_cache_entry(
        self,
        tenant_id: str,
        *,
        application_id: str,
        model_id: str,
        prompt_version: str,
        exact_hash: str,
        query_embedding: Optional[List[float]] = None,
        similarity_threshold: float = 0.92,
    ) -> Optional[Tuple[SemanticCacheEntry, str, float]]:
        ...

    @abstractmethod
    def get_cache_stats(self, tenant_id: str) -> SemanticCacheStats:
        ...

    @abstractmethod
    def invalidate_cache(self, tenant_id: str, actor_uid: str) -> int:
        ...

    # --- Phase 10 Context Intelligence & Firestore Vector Search ---

    @abstractmethod
    def create_knowledge_collection(
        self, tenant_id: str, actor_uid: str, req: KnowledgeCollectionCreateRequest
    ) -> KnowledgeCollectionRecord:
        ...

    @abstractmethod
    def list_knowledge_collections(
        self, tenant_id: str, limit: int = 50
    ) -> List[KnowledgeCollectionRecord]:
        ...

    @abstractmethod
    def get_knowledge_collection(
        self, tenant_id: str, collection_id: str
    ) -> Optional[KnowledgeCollectionRecord]:
        ...

    @abstractmethod
    def delete_knowledge_collection(
        self, tenant_id: str, actor_uid: str, collection_id: str
    ) -> bool:
        ...

    @abstractmethod
    def store_knowledge_chunks(
        self,
        tenant_id: str,
        collection_id: str,
        document_id: str,
        document_meta: Dict[str, Any],
        chunks: List[KnowledgeChunkRecord],
    ) -> int:
        ...

    @abstractmethod
    def vector_search_chunks(
        self,
        tenant_id: str,
        collection_id: str,
        query_vector: List[float],
        *,
        top_k: int = 5,
    ) -> List[VectorSearchHit]:
        ...

    # --- Phase 11 Prompt Studio ---

    @abstractmethod
    def create_prompt(
        self, tenant_id: str, actor_uid: str, req: PromptCreateRequest
    ) -> Tuple[PromptRecord, PromptVersionRecord]:
        ...

    @abstractmethod
    def list_prompts(self, tenant_id: str, limit: int = 50) -> List[PromptRecord]:
        ...

    @abstractmethod
    def get_prompt(self, tenant_id: str, prompt_id: str) -> Optional[PromptRecord]:
        ...

    @abstractmethod
    def list_prompt_versions(
        self, tenant_id: str, prompt_id: str, limit: int = 50
    ) -> List[PromptVersionRecord]:
        ...

    @abstractmethod
    def add_prompt_version(
        self,
        tenant_id: str,
        actor_uid: str,
        prompt_id: str,
        req: PromptVersionCreateRequest,
    ) -> Optional[Tuple[PromptRecord, PromptVersionRecord]]:
        ...

    @abstractmethod
    def rollback_prompt(
        self, tenant_id: str, actor_uid: str, prompt_id: str, target_version: int
    ) -> Optional[PromptRecord]:
        ...

    # --- Phase 12 Agents & Multi-Agent Pipelines ---

    @abstractmethod
    def create_agent(
        self, tenant_id: str, actor_uid: str, req: AgentCreateRequest
    ) -> AgentRecord:
        ...

    @abstractmethod
    def list_agents(self, tenant_id: str, limit: int = 50) -> List[AgentRecord]:
        ...

    @abstractmethod
    def get_agent(self, tenant_id: str, agent_id: str) -> Optional[AgentRecord]:
        ...

    @abstractmethod
    def delete_agent(self, tenant_id: str, actor_uid: str, agent_id: str) -> bool:
        ...

    @abstractmethod
    def create_pipeline(
        self, tenant_id: str, actor_uid: str, req: PipelineCreateRequest
    ) -> PipelineRecord:
        ...

    @abstractmethod
    def list_pipelines(self, tenant_id: str, limit: int = 50) -> List[PipelineRecord]:
        ...

    @abstractmethod
    def get_pipeline(self, tenant_id: str, pipeline_id: str) -> Optional[PipelineRecord]:
        ...

    @abstractmethod
    def save_pipeline_execution(
        self, tenant_id: str, record: PipelineExecutionRecord
    ) -> PipelineExecutionRecord:
        ...

    @abstractmethod
    def list_pipeline_executions(
        self, tenant_id: str, limit: int = 50
    ) -> List[PipelineExecutionRecord]:
        ...

    @abstractmethod
    def get_pipeline_execution(
        self, tenant_id: str, execution_id: str
    ) -> Optional[PipelineExecutionRecord]:
        ...

    # --- Phase 13 Governance & PII Policies ---

    @abstractmethod
    def get_governance_policy(self, tenant_id: str) -> GovernancePolicyRecord:
        ...

    @abstractmethod
    def upsert_governance_policy(
        self, tenant_id: str, actor_uid: str, req: GovernancePolicyUpdateRequest
    ) -> GovernancePolicyRecord:
        ...

    # --- Phase 15 WYRES & Multi-Destination OTLP Integrations ---

    @abstractmethod
    def upsert_integration(
        self, tenant_id: str, actor_uid: str, record: ObservabilityIntegrationRecord
    ) -> ObservabilityIntegrationRecord:
        ...

    @abstractmethod
    def list_integrations(
        self, tenant_id: str, limit: int = 50
    ) -> List[ObservabilityIntegrationRecord]:
        ...

    @abstractmethod
    def get_integration(
        self, tenant_id: str, integration_id: str
    ) -> Optional[ObservabilityIntegrationRecord]:
        ...

    @abstractmethod
    def delete_integration(
        self, tenant_id: str, actor_uid: str, integration_id: str
    ) -> Optional[ObservabilityIntegrationRecord]:
        ...

    @abstractmethod
    def record_integration_delivery(
        self,
        tenant_id: str,
        integration_id: str,
        *,
        delivered_delta: int = 0,
        failed_delta: int = 0,
        dropped_delta: int = 0,
        status: Optional[str] = None,
        last_error: Optional[str] = None,
        clear_error: bool = False,
    ) -> Optional[ObservabilityIntegrationRecord]:
        ...

    # --- Central MCP Tool Gateway ---

    @abstractmethod
    def upsert_mcp_server(
        self, tenant_id: str, actor_uid: str, record: McpServerRecord
    ) -> McpServerRecord:
        ...

    @abstractmethod
    def list_mcp_servers(self, tenant_id: str, limit: int = 50) -> List[McpServerRecord]:
        ...

    @abstractmethod
    def get_mcp_server(self, tenant_id: str, server_id: str) -> Optional[McpServerRecord]:
        ...

    @abstractmethod
    def delete_mcp_server(
        self, tenant_id: str, actor_uid: str, server_id: str
    ) -> Optional[McpServerRecord]:
        ...

    @abstractmethod
    def record_mcp_invocation(
        self,
        tenant_id: str,
        server_id: str,
        *,
        discovered_tools: Optional[List[McpToolDescriptor]] = None,
        increment_invocations: bool = False,
    ) -> Optional[McpServerRecord]:
        ...

