"""Routing Policies, Explainable Dry-Run Evaluation (/v1/routing/evaluate, /v1/models/route), and Circuit Breakers."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.auth.dependencies import (
    get_adapter_factory,
    get_circuit_breakers,
    get_readable_principal,
    get_repository,
    get_secret_store,
    require_permission,
)
from app.core.secrets import SecretStore
from app.domain.gateway import (
    ChatCompletionRequest,
    GatewayPrincipal,
    OpenAIChatMessage,
    OpenAITool,
    OpenAIToolFunction,
)
from app.domain.models import Permission, TenantContext
from app.domain.routing import (
    CircuitBreakerSnapshot,
    RoutingDecisionRecord,
    RoutingEvaluateRequest,
    RoutingPolicyCreateRequest,
    RoutingPolicyRecord,
    RoutingPolicyUpdateRequest,
)
from app.gateway.service import UnifiedGatewayService, translate_chat_request
from app.providers.registry import ProviderAdapterFactory
from app.repositories.base import RouteLLMRepository
from app.routing.circuit_breaker import CircuitBreakerRegistry

router = APIRouter(tags=["Intelligent Routing"])


@router.get("/routing/policies", response_model=List[RoutingPolicyRecord])
def list_routing_policies(
    limit: int = Query(default=50, ge=1, le=100),
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_READ)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> List[RoutingPolicyRecord]:
    return repo.list_routing_policies(ctx.tenant_id, limit=limit)


@router.post(
    "/routing/policies",
    response_model=RoutingPolicyRecord,
    status_code=status.HTTP_201_CREATED,
)
def create_routing_policy(
    req: RoutingPolicyCreateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> RoutingPolicyRecord:
    return repo.create_routing_policy(ctx.tenant_id, ctx.user.uid, req)


@router.patch("/routing/policies/{policy_id}", response_model=RoutingPolicyRecord)
def update_routing_policy(
    policy_id: str,
    req: RoutingPolicyUpdateRequest,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> RoutingPolicyRecord:
    updated = repo.update_routing_policy(ctx.tenant_id, ctx.user.uid, policy_id, req)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Routing policy not found.")
    return updated


@router.delete("/routing/policies/{policy_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_routing_policy(
    policy_id: str,
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_WRITE)),
    repo: RouteLLMRepository = Depends(get_repository),
) -> Response:
    deleted = repo.delete_routing_policy(ctx.tenant_id, ctx.user.uid, policy_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Routing policy not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _run_dry_run_routing(
    req: RoutingEvaluateRequest,
    principal: GatewayPrincipal,
    repo: RouteLLMRepository,
    secret_store: SecretStore,
    adapter_factory: ProviderAdapterFactory,
    circuit_breakers: CircuitBreakerRegistry,
) -> RoutingDecisionRecord:
    messages = [
        OpenAIChatMessage(
            role=m.get("role", "user"),
            content=m.get("content", ""),
            name=m.get("name"),
            tool_call_id=m.get("tool_call_id"),
        )
        for m in req.messages
    ]
    tools = None
    if req.tools:
        tools = [
            OpenAITool(
                function=OpenAIToolFunction(
                    name=str((t.get("function") or t).get("name", "tool")),
                    description=str((t.get("function") or t).get("description", "")),
                    parameters=(t.get("function") or t).get("parameters", {}),
                )
            )
            for t in req.tools
        ]
    chat_req = ChatCompletionRequest(
        model=req.model,
        messages=messages,
        stream=req.stream,
        tools=tools,
        response_format=req.response_format,
        routing_profile=req.routing_profile,
        routing_strategy=req.routing_strategy,
        policy_id=req.policy_id,
        application_id=req.application_id,
        agent_id=req.agent_id,
    )
    canonical = translate_chat_request(chat_req, req.model)
    svc = UnifiedGatewayService(
        repo=repo,
        secret_store=secret_store,
        adapter_factory=adapter_factory,
        circuit_breakers=circuit_breakers,
    )
    plan = svc.build_routing_plan(
        principal,
        canonical_request=canonical,
        requested_model=req.model,
        routing_profile=req.routing_profile,
        routing_strategy=req.routing_strategy,
        policy_id=req.policy_id,
        application_id=req.application_id,
        agent_id=req.agent_id,
    )
    return plan.decision


@router.post("/routing/evaluate", response_model=RoutingDecisionRecord)
def evaluate_routing_decision(
    req: RoutingEvaluateRequest,
    principal: GatewayPrincipal = Depends(get_readable_principal),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
    circuit_breakers: CircuitBreakerRegistry = Depends(get_circuit_breakers),
) -> RoutingDecisionRecord:
    """Explainable dry-run routing evaluation without invoking any upstream provider."""
    return _run_dry_run_routing(
        req, principal, repo, secret_store, adapter_factory, circuit_breakers
    )


@router.post("/models/route", response_model=RoutingDecisionRecord)
def route_model_alias(
    req: RoutingEvaluateRequest,
    principal: GatewayPrincipal = Depends(get_readable_principal),
    repo: RouteLLMRepository = Depends(get_repository),
    secret_store: SecretStore = Depends(get_secret_store),
    adapter_factory: ProviderAdapterFactory = Depends(get_adapter_factory),
    circuit_breakers: CircuitBreakerRegistry = Depends(get_circuit_breakers),
) -> RoutingDecisionRecord:
    """Resolve an alias or auto-route request into an explainable RoutingDecisionRecord."""
    return _run_dry_run_routing(
        req, principal, repo, secret_store, adapter_factory, circuit_breakers
    )


@router.get("/routing/circuits", response_model=List[CircuitBreakerSnapshot])
def list_tenant_circuits(
    ctx: TenantContext = Depends(require_permission(Permission.POLICIES_READ)),
    circuit_breakers: CircuitBreakerRegistry = Depends(get_circuit_breakers),
) -> List[CircuitBreakerSnapshot]:
    """List live per-model circuit breaker states strictly for the authenticated tenant."""
    return circuit_breakers.list_snapshots(ctx.tenant_id)

