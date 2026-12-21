"""Phase 12: Agent registration and multi-agent pipeline orchestration API."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import (
    get_adapter_factory,
    get_app_settings,
    get_circuit_breakers,
    get_otlp_exporter,
    get_repository,
    get_secret_store,
    require_permission,
)
from app.core.config import Settings
from app.core.secrets import SecretStore
from app.domain.enterprise import (
    AgentCreateRequest,
    AgentRecord,
    PipelineCreateRequest,
    PipelineExecuteRequest,
    PipelineExecutionRecord,
    PipelineRecord,
)
from app.domain.gateway import GatewayPrincipal
from app.domain.models import Permission, TenantContext, utc_now
from app.gateway.service import UnifiedGatewayService
from app.observability.exporter import BoundedAsyncOTLPExporter
from app.orchestration.runner import execute_pipeline, resume_pipeline_execution
from app.providers.registry import ProviderAdapterFactory
from app.repositories.base import RouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

router = APIRouter(tags=["Agents & Pipelines"])


def _gateway_for_ctx(
    repo: RouteLLMRepository,
    secret_store: SecretStore,
    adapter_factory: ProviderAdapterFactory,
    circuit_breakers: CircuitBreakerRegistry,
    otlp_exporter: BoundedAsyncOTLPExporter,
    settings: Settings,
) -> UnifiedGatewayService:
    return UnifiedGatewayService(
        repo=repo,
        secret_store=secret_store,
        adapter_factory=adapter_factory,
        circuit_breakers=circuit_breakers,
        otlp_exporter=otlp_exporter,
        settings=settings,
    )


def _principal_from_ctx(ctx: TenantContext) -> GatewayPrincipal:
    return GatewayPrincipal(
        tenant_id=ctx.tenant_id,
        auth_mode="firebase_user",
        actor_uid=ctx.user.uid,
        scopes=[p.value for p in ctx.permissions],
    )


# --- Agents ---


@router.get("/agents", response_model=List[AgentRecord])
def list_agents(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[AgentRecord]:
    return repo.list_agents(ctx.tenant_id, limit=limit)


@router.post("/agents", response_model=AgentRecord, status_code=status.HTTP_201_CREATED)
def create_agent(
    req: AgentCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> AgentRecord:
    return repo.create_agent(ctx.tenant_id, ctx.user.uid, req)


@router.delete("/agents/{agent_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_agent(
    agent_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    if not repo.delete_agent(ctx.tenant_id, ctx.user.uid, agent_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Multi-Agent Pipelines ---


@router.get("/pipelines", response_model=List[PipelineRecord])
def list_pipelines(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[PipelineRecord]:
    return repo.list_pipelines(ctx.tenant_id, limit=limit)


@router.post("/pipelines", response_model=PipelineRecord, status_code=status.HTTP_201_CREATED)
def create_pipeline(
    req: PipelineCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> PipelineRecord:
    return repo.create_pipeline(ctx.tenant_id, ctx.user.uid, req)


@router.get("/pipelines/executions", response_model=List[PipelineExecutionRecord])
def list_pipeline_executions(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[PipelineExecutionRecord]:
    return repo.list_pipeline_executions(ctx.tenant_id, limit=limit)


@router.get("/pipelines/{execution_id}", response_model=PipelineExecutionRecord)
def get_pipeline_execution(
    execution_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> PipelineExecutionRecord:
    rec = repo.get_pipeline_execution(ctx.tenant_id, execution_id)
    if rec is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline execution not found."
        )
    return rec


@router.post("/pipelines/{pipeline_id}/execute", response_model=PipelineExecutionRecord)
async def run_pipeline(
    pipeline_id: str,
    req: PipelineExecuteRequest,
    ctx: TenantContext = Depends(require_permission(Permission.GATEWAY_INVOKE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
    circuit_breakers: CircuitBreakerRegistry = Depends(get_circuit_breakers),
    otlp_exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
    settings: Settings = Depends(get_app_settings),
) -> PipelineExecutionRecord:
    pipeline = repo.get_pipeline(ctx.tenant_id, pipeline_id)
    if pipeline is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found.")

    gw = _gateway_for_ctx(repo, secret_store, adapter_factory, circuit_breakers, otlp_exporter, settings)
    rec = await execute_pipeline(
        pipeline=pipeline,
        principal=_principal_from_ctx(ctx),
        actor_uid=ctx.user.uid,
        repo=repo,
        gateway=gw,
        input_text=req.input_text,
        max_tokens_per_step=req.max_tokens_per_step,
    )
    repo.write_audit_log(
        ctx.tenant_id,
        ctx.user.uid,
        f"pipeline.execution.{rec.status}",
        "pipeline_execution",
        rec.execution_id,
        {"pipelineId": pipeline_id, "topology": pipeline.topology},
    )
    return rec


@router.post(
    "/pipelines/executions/{execution_id}/approve",
    response_model=PipelineExecutionRecord,
)
async def approve_pipeline_execution(
    execution_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
    circuit_breakers: CircuitBreakerRegistry = Depends(get_circuit_breakers),
    otlp_exporter: BoundedAsyncOTLPExporter = Depends(get_otlp_exporter),
    settings: Settings = Depends(get_app_settings),
) -> PipelineExecutionRecord:
    rec = repo.get_pipeline_execution(ctx.tenant_id, execution_id)
    if rec is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline execution not found."
        )
    pipeline = repo.get_pipeline(ctx.tenant_id, rec.pipeline_id)
    if pipeline is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline not found.")

    gw = _gateway_for_ctx(repo, secret_store, adapter_factory, circuit_breakers, otlp_exporter, settings)
    resumed = await resume_pipeline_execution(
        pipeline=pipeline,
        record=rec,
        approver_uid=ctx.user.uid,
        principal=_principal_from_ctx(ctx),
        repo=repo,
        gateway=gw,
    )
    repo.write_audit_log(
        ctx.tenant_id,
        ctx.user.uid,
        "pipeline.execution.approved",
        "pipeline_execution",
        execution_id,
    )
    return resumed


@router.post(
    "/pipelines/executions/{execution_id}/reject",
    response_model=PipelineExecutionRecord,
)
def reject_pipeline_execution(
    execution_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.APPLICATIONS_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> PipelineExecutionRecord:
    rec = repo.get_pipeline_execution(ctx.tenant_id, execution_id)
    if rec is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pipeline execution not found."
        )
    if rec.status != "awaiting_approval":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Pipeline execution is not awaiting approval.",
        )
    rejected = rec.model_copy(
        update={
            "status": "rejected",
            "paused_at_step_index": None,
            "approved_by": ctx.user.uid,
            "updated_at": utc_now(),
        }
    )
    saved = repo.save_pipeline_execution(ctx.tenant_id, rejected)
    repo.write_audit_log(
        ctx.tenant_id,
        ctx.user.uid,
        "pipeline.execution.rejected",
        "pipeline_execution",
        execution_id,
    )
    return saved

