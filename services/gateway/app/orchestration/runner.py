"""Phase 12: Multi-agent pipeline execution engine (sequential, parallel, conditional, consensus + human approval gates)."""

from __future__ import annotations

import asyncio
import time
import uuid
from typing import Dict, List, Optional

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.domain.enterprise import (
    AgentRecord,
    PipelineExecutionRecord,
    PipelineRecord,
    PipelineStepDefinition,
    PipelineStepResult,
)
from app.domain.gateway import (
    ChatCompletionRequest,
    GatewayPrincipal,
    OpenAIChatMessage,
)
from app.domain.models import utc_now
from app.gateway.service import UnifiedGatewayService
from app.observability.exporter import build_otlp_trace_payload
from app.repositories.base import RouteLLMRepository


def _emit_agentic_wyres_span(
    *,
    gateway: UnifiedGatewayService,
    repo: RouteLLMRepository,
    tenant_id: str,
    request_id: str,
    span_name: str,
    attributes: Dict[str, object],
    start_ns: int,
    end_ns: int,
    status_ok: bool,
    error_message: Optional[str] = None,
    trace_id: Optional[str] = None,
    span_id: Optional[str] = None,
    parent_span_id: Optional[str] = None,
) -> None:
    """Export agentic pipeline & agent step spans to WYRES + tenant OTLP collectors (failure-isolated)."""
    exporter = getattr(gateway, "_otlp_exporter", None)
    if exporter is None:
        return
    try:
        settings = getattr(gateway, "_settings", None) or get_settings()
        integrations = repo.list_integrations(tenant_id, limit=25)
        enabled_targets = [i for i in integrations if i.enabled and i.export_traces]
        should_direct = settings.wyres_live_enabled
        if not enabled_targets and not should_direct:
            return

        for integ in enabled_targets:
            payload = build_otlp_trace_payload(
                service_name="routellm-agents",
                tenant_id=tenant_id,
                request_id=request_id,
                span_name=span_name,
                attributes=attributes,
                start_time_unix_nano=start_ns,
                end_time_unix_nano=end_ns,
                status_ok=status_ok,
                error_message=error_message,
                redact_pii=integ.redact_pii,
                wyres_project=settings.resolved_wyres_project,
                deployment_environment=settings.resolved_wyres_environment,
                trace_id=trace_id,
                span_id=span_id,
                parent_span_id=parent_span_id,
                scope_name="routellm.orchestration",
            )
            exporter.enqueue(
                tenant_id=tenant_id,
                integration_id=integ.integration_id,
                span_payload=payload,
            )

        if should_direct and settings.resolved_wyres_endpoint:
            wyres_payload = build_otlp_trace_payload(
                service_name="routellm-agents",
                tenant_id=tenant_id,
                request_id=request_id,
                span_name=span_name,
                attributes=attributes,
                start_time_unix_nano=start_ns,
                end_time_unix_nano=end_ns,
                status_ok=status_ok,
                error_message=error_message,
                redact_pii=True,
                wyres_project=settings.resolved_wyres_project,
                deployment_environment=settings.resolved_wyres_environment,
                trace_id=trace_id,
                span_id=span_id,
                parent_span_id=parent_span_id,
                scope_name="routellm.orchestration",
            )
            exporter.schedule_direct_export(
                endpoint_url=settings.resolved_wyres_endpoint,
                api_key=settings.resolved_wyres_api_key,
                payload=wyres_payload,
                project=settings.resolved_wyres_project,
                environment=settings.resolved_wyres_environment,
            )
    except Exception:
        pass


def _render_step_prompt(
    template: str,
    *,
    input_text: str,
    previous_output: str,
    step_outputs: Dict[str, str],
) -> str:
    rendered = (
        template.replace("{{input}}", input_text)
        .replace("{input}", input_text)
        .replace("{{previous_output}}", previous_output)
        .replace("{previous_output}", previous_output)
        .replace("{{prev}}", previous_output)
    )
    for sid, out in step_outputs.items():
        rendered = rendered.replace(f"{{{{step.{sid}}}}}", out)
    return rendered


async def _run_single_step(
    *,
    step: PipelineStepDefinition,
    principal: GatewayPrincipal,
    repo: RouteLLMRepository,
    gateway: UnifiedGatewayService,
    input_text: str,
    previous_output: str,
    step_outputs: Dict[str, str],
    max_tokens: int,
    pipeline_id: str = "",
    pipeline_name: str = "",
    execution_id: str = "",
    trace_id: Optional[str] = None,
    parent_span_id: Optional[str] = None,
) -> PipelineStepResult:
    step_span_id = uuid.uuid4().hex[:16]
    start_ns = time.time_ns()
    agent: Optional[AgentRecord] = None
    if step.agent_id:
        agent = repo.get_agent(principal.tenant_id, step.agent_id)
        if agent is None:
            res = PipelineStepResult(
                stepId=step.step_id,
                name=step.name,
                status="failed",
                errorMessage=f"Agent '{step.agent_id}' not found in tenant.",
            )
            _emit_agentic_wyres_span(
                gateway=gateway,
                repo=repo,
                tenant_id=principal.tenant_id,
                request_id=execution_id or step_span_id,
                span_name=f"routellm.agent.step.{step.step_id}",
                attributes={
                    "gen_ai.operation.name": "invoke_agent",
                    "routellm.pipeline.id": pipeline_id,
                    "routellm.pipeline.name": pipeline_name,
                    "routellm.pipeline.execution_id": execution_id,
                    "routellm.agent.id": step.agent_id,
                    "routellm.agent.step_id": step.step_id,
                    "routellm.agent.step_name": step.name,
                    "routellm.agent.status": "failed",
                },
                start_ns=start_ns,
                end_ns=time.time_ns(),
                status_ok=False,
                error_message=res.error_message,
                trace_id=trace_id,
                span_id=step_span_id,
                parent_span_id=parent_span_id,
            )
            return res
        if agent.status != "active":
            res = PipelineStepResult(
                stepId=step.step_id,
                name=step.name,
                status="failed",
                errorMessage=f"Agent '{agent.name}' is currently paused.",
            )
            _emit_agentic_wyres_span(
                gateway=gateway,
                repo=repo,
                tenant_id=principal.tenant_id,
                request_id=execution_id or step_span_id,
                span_name=f"routellm.agent.step.{step.step_id}",
                attributes={
                    "gen_ai.operation.name": "invoke_agent",
                    "routellm.pipeline.id": pipeline_id,
                    "routellm.pipeline.name": pipeline_name,
                    "routellm.pipeline.execution_id": execution_id,
                    "routellm.agent.id": agent.agent_id,
                    "routellm.agent.name": agent.name,
                    "routellm.agent.step_id": step.step_id,
                    "routellm.agent.step_name": step.name,
                    "routellm.agent.status": "failed",
                },
                start_ns=start_ns,
                end_ns=time.time_ns(),
                status_ok=False,
                error_message=res.error_message,
                trace_id=trace_id,
                span_id=step_span_id,
                parent_span_id=parent_span_id,
            )
            return res

    prompt_content = _render_step_prompt(
        step.prompt_template,
        input_text=input_text,
        previous_output=previous_output,
        step_outputs=step_outputs,
    )

    messages: List[OpenAIChatMessage] = []
    if agent and agent.system_prompt.strip():
        messages.append(OpenAIChatMessage(role="system", content=agent.system_prompt.strip()))
    messages.append(OpenAIChatMessage(role="user", content=prompt_content))

    model_selector = step.model_or_alias
    if model_selector == "auto" and agent and agent.preferred_model_or_alias:
        model_selector = agent.preferred_model_or_alias

    routing_profile = agent.routing_profile if agent and model_selector == "auto" else None

    chat_req = ChatCompletionRequest(
        model=model_selector,
        messages=messages,
        max_tokens=max_tokens,
        routing_profile=routing_profile,
        agent_id=agent.agent_id if agent else None,
        metadata={
            "pipeline_step_id": step.step_id,
            **({"wyres_trace_id": trace_id} if trace_id else {}),
            "wyres_parent_span_id": step_span_id,
        },
    )

    started = time.perf_counter()
    try:
        resp = await gateway.execute_chat_completion(principal, chat_req)
        content = resp.choices[0].message.content or "" if resp.choices else ""
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        step_res = PipelineStepResult(
            stepId=step.step_id,
            name=step.name,
            status="succeeded",
            resolvedModel=resp.model,
            servingProvider=resp.routellm.serving_provider.value,
            output=content,
            latencyMs=latency_ms,
            totalTokens=resp.usage.total_tokens,
        )
        _emit_agentic_wyres_span(
            gateway=gateway,
            repo=repo,
            tenant_id=principal.tenant_id,
            request_id=resp.routellm.request_id,
            span_name=f"routellm.agent.step.{step.step_id}",
            attributes={
                "gen_ai.operation.name": "invoke_agent",
                "gen_ai.system": resp.routellm.serving_provider.value,
                "gen_ai.response.model": resp.model,
                "gen_ai.usage.input_tokens": resp.usage.prompt_tokens,
                "gen_ai.usage.output_tokens": resp.usage.completion_tokens,
                "routellm.pipeline.id": pipeline_id,
                "routellm.pipeline.name": pipeline_name,
                "routellm.pipeline.execution_id": execution_id,
                "routellm.agent.id": agent.agent_id if agent else None,
                "routellm.agent.name": agent.name if agent else step.name,
                "routellm.agent.step_id": step.step_id,
                "routellm.agent.step_name": step.name,
                "routellm.agent.model_selector": model_selector,
                "routellm.agent.total_tokens": resp.usage.total_tokens,
                "routellm.agent.latency_ms": latency_ms,
                "routellm.agent.estimated_cost_usd": resp.routellm.estimated_cost_usd,
                "routellm.agent.status": "succeeded",
            },
            start_ns=start_ns,
            end_ns=time.time_ns(),
            status_ok=True,
            trace_id=trace_id,
            span_id=step_span_id,
            parent_span_id=parent_span_id,
        )
        return step_res
    except HTTPException as exc:
        detail = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        _emit_agentic_wyres_span(
            gateway=gateway,
            repo=repo,
            tenant_id=principal.tenant_id,
            request_id=execution_id or step_span_id,
            span_name=f"routellm.agent.step.{step.step_id}",
            attributes={
                "gen_ai.operation.name": "invoke_agent",
                "routellm.pipeline.id": pipeline_id,
                "routellm.pipeline.name": pipeline_name,
                "routellm.pipeline.execution_id": execution_id,
                "routellm.agent.id": agent.agent_id if agent else None,
                "routellm.agent.name": agent.name if agent else step.name,
                "routellm.agent.step_id": step.step_id,
                "routellm.agent.step_name": step.name,
                "routellm.agent.model_selector": model_selector,
                "routellm.agent.latency_ms": latency_ms,
                "routellm.agent.status": "failed",
            },
            start_ns=start_ns,
            end_ns=time.time_ns(),
            status_ok=False,
            error_message=detail,
            trace_id=trace_id,
            span_id=step_span_id,
            parent_span_id=parent_span_id,
        )
        return PipelineStepResult(
            stepId=step.step_id,
            name=step.name,
            status="failed",
            latencyMs=latency_ms,
            errorMessage=detail,
        )
    except Exception as exc:
        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
        _emit_agentic_wyres_span(
            gateway=gateway,
            repo=repo,
            tenant_id=principal.tenant_id,
            request_id=execution_id or step_span_id,
            span_name=f"routellm.agent.step.{step.step_id}",
            attributes={
                "gen_ai.operation.name": "invoke_agent",
                "routellm.pipeline.id": pipeline_id,
                "routellm.pipeline.name": pipeline_name,
                "routellm.pipeline.execution_id": execution_id,
                "routellm.agent.id": agent.agent_id if agent else None,
                "routellm.agent.name": agent.name if agent else step.name,
                "routellm.agent.step_id": step.step_id,
                "routellm.agent.step_name": step.name,
                "routellm.agent.model_selector": model_selector,
                "routellm.agent.latency_ms": latency_ms,
                "routellm.agent.status": "failed",
            },
            start_ns=start_ns,
            end_ns=time.time_ns(),
            status_ok=False,
            error_message=str(exc),
            trace_id=trace_id,
            span_id=step_span_id,
            parent_span_id=parent_span_id,
        )
        return PipelineStepResult(
            stepId=step.step_id,
            name=step.name,
            status="failed",
            latencyMs=latency_ms,
            errorMessage=str(exc),
        )


def _validate_pipeline_agents(tenant_id: str, pipeline: PipelineRecord, repo: RouteLLMRepository) -> None:
    """Verify every referenced agent belongs exclusively to the caller's tenant before executing."""
    for step in pipeline.steps:
        if step.agent_id:
            if repo.get_agent(tenant_id, step.agent_id) is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Step '{step.step_id}' references agent '{step.agent_id}' not found in this tenant.",
                )


async def execute_pipeline(
    *,
    pipeline: PipelineRecord,
    principal: GatewayPrincipal,
    actor_uid: str,
    repo: RouteLLMRepository,
    gateway: UnifiedGatewayService,
    input_text: str,
    max_tokens_per_step: int = 512,
) -> PipelineExecutionRecord:
    """Execute sequential, parallel, conditional, or consensus multi-agent pipelines with human approval gates."""
    _validate_pipeline_agents(principal.tenant_id, pipeline, repo)

    execution_id = f"pexec_{uuid.uuid4().hex[:14]}"
    now = utc_now()
    record = PipelineExecutionRecord(
        executionId=execution_id,
        pipelineId=pipeline.pipeline_id,
        pipelineName=pipeline.name,
        tenantId=principal.tenant_id,
        topology=pipeline.topology,
        inputText=input_text,
        status="running",
        createdBy=actor_uid,
        createdAt=now,
        updatedAt=now,
    )
    pipeline_trace_id = uuid.uuid4().hex
    pipeline_span_id = uuid.uuid4().hex[:16]
    pipeline_start_ns = time.time_ns()
    out = await _continue_execution(
        pipeline=pipeline,
        record=record,
        start_index=0,
        approval_granted_at_start=False,
        principal=principal,
        repo=repo,
        gateway=gateway,
        max_tokens_per_step=max_tokens_per_step,
        trace_id=pipeline_trace_id,
        parent_span_id=pipeline_span_id,
    )
    _emit_agentic_wyres_span(
        gateway=gateway,
        repo=repo,
        tenant_id=principal.tenant_id,
        request_id=out.execution_id,
        span_name=f"routellm.pipeline.{pipeline.topology}",
        attributes={
            "gen_ai.operation.name": "agent_pipeline",
            "routellm.pipeline.id": pipeline.pipeline_id,
            "routellm.pipeline.name": pipeline.name,
            "routellm.pipeline.execution_id": out.execution_id,
            "routellm.pipeline.topology": pipeline.topology,
            "routellm.pipeline.steps_total": len(pipeline.steps),
            "routellm.pipeline.steps_completed": sum(
                1 for r in out.step_results if r.status == "succeeded"
            ),
            "routellm.pipeline.steps_failed": sum(
                1 for r in out.step_results if r.status == "failed"
            ),
            "routellm.pipeline.total_tokens": out.total_tokens,
            "routellm.pipeline.status": out.status,
        },
        start_ns=pipeline_start_ns,
        end_ns=time.time_ns(),
        status_ok=(out.status in ("completed", "awaiting_approval")),
        error_message=next((r.error_message for r in out.step_results if r.error_message), None),
        trace_id=pipeline_trace_id,
        span_id=pipeline_span_id,
    )
    return out


async def resume_pipeline_execution(
    *,
    pipeline: PipelineRecord,
    record: PipelineExecutionRecord,
    approver_uid: str,
    principal: GatewayPrincipal,
    repo: RouteLLMRepository,
    gateway: UnifiedGatewayService,
    max_tokens_per_step: int = 512,
) -> PipelineExecutionRecord:
    """Resume a paused human-approval pipeline execution after authorized approval."""
    if record.status != "awaiting_approval" or record.paused_at_step_index is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Pipeline execution is not awaiting human approval.",
        )

    paused_idx = record.paused_at_step_index
    # Drop the awaiting_approval placeholder result for the paused step so it executes cleanly
    trimmed_results = [
        r
        for r in record.step_results
        if not (
            r.status == "awaiting_approval"
            and paused_idx < len(pipeline.steps)
            and r.step_id == pipeline.steps[paused_idx].step_id
        )
    ]
    resumed = record.model_copy(
        update={
            "status": "running",
            "paused_at_step_index": None,
            "approved_by": approver_uid,
            "step_results": trimmed_results,
            "updated_at": utc_now(),
        }
    )
    pipeline_trace_id = uuid.uuid4().hex
    pipeline_span_id = uuid.uuid4().hex[:16]
    pipeline_start_ns = time.time_ns()
    out = await _continue_execution(
        pipeline=pipeline,
        record=resumed,
        start_index=paused_idx,
        approval_granted_at_start=True,
        principal=principal,
        repo=repo,
        gateway=gateway,
        max_tokens_per_step=max_tokens_per_step,
        trace_id=pipeline_trace_id,
        parent_span_id=pipeline_span_id,
    )
    _emit_agentic_wyres_span(
        gateway=gateway,
        repo=repo,
        tenant_id=principal.tenant_id,
        request_id=out.execution_id,
        span_name=f"routellm.pipeline.{pipeline.topology}.resumed",
        attributes={
            "gen_ai.operation.name": "agent_pipeline",
            "routellm.pipeline.id": pipeline.pipeline_id,
            "routellm.pipeline.name": pipeline.name,
            "routellm.pipeline.execution_id": out.execution_id,
            "routellm.pipeline.topology": pipeline.topology,
            "routellm.pipeline.approved_by": approver_uid,
            "routellm.pipeline.total_tokens": out.total_tokens,
            "routellm.pipeline.status": out.status,
        },
        start_ns=pipeline_start_ns,
        end_ns=time.time_ns(),
        status_ok=(out.status in ("completed", "awaiting_approval")),
        error_message=next((r.error_message for r in out.step_results if r.error_message), None),
        trace_id=pipeline_trace_id,
        span_id=pipeline_span_id,
    )
    return out


async def _continue_execution(
    *,
    pipeline: PipelineRecord,
    record: PipelineExecutionRecord,
    start_index: int,
    approval_granted_at_start: bool,
    principal: GatewayPrincipal,
    repo: RouteLLMRepository,
    gateway: UnifiedGatewayService,
    max_tokens_per_step: int,
    trace_id: Optional[str] = None,
    parent_span_id: Optional[str] = None,
) -> PipelineExecutionRecord:
    results: List[PipelineStepResult] = list(record.step_results)
    step_outputs: Dict[str, str] = {r.step_id: r.output for r in results if r.status == "succeeded"}
    previous_output = next(
        (r.output for r in reversed(results) if r.status == "succeeded"),
        record.input_text,
    )

    if pipeline.topology == "parallel":
        # Check approval gates before parallel fan-out
        for idx in range(start_index, len(pipeline.steps)):
            step = pipeline.steps[idx]
            if step.requires_human_approval and not (approval_granted_at_start and idx == start_index):
                results.append(
                    PipelineStepResult(
                        stepId=step.step_id,
                        name=step.name,
                        status="awaiting_approval",
                        output="",
                    )
                )
                paused = record.model_copy(
                    update={
                        "status": "awaiting_approval",
                        "paused_at_step_index": idx,
                        "step_results": results,
                        "total_tokens": sum(r.total_tokens for r in results),
                        "updated_at": utc_now(),
                    }
                )
                return repo.save_pipeline_execution(principal.tenant_id, paused)

        sem = asyncio.Semaphore(pipeline.max_concurrency)

        async def _bounded(step_def: PipelineStepDefinition) -> PipelineStepResult:
            async with sem:
                return await _run_single_step(
                    step=step_def,
                    principal=principal,
                    repo=repo,
                    gateway=gateway,
                    input_text=record.input_text,
                    previous_output=previous_output,
                    step_outputs=step_outputs,
                    max_tokens=max_tokens_per_step,
                    pipeline_id=pipeline.pipeline_id,
                    pipeline_name=pipeline.name,
                    execution_id=record.execution_id,
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                )

        parallel_res = await asyncio.gather(*[_bounded(s) for s in pipeline.steps[start_index:]])
        results.extend(parallel_res)
        failed = any(r.status == "failed" for r in results)
        final_out = "\n\n---\n\n".join(
            f"[{r.name}]\n{r.output}" for r in results if r.status == "succeeded"
        )
        final_rec = record.model_copy(
            update={
                "status": "failed" if failed and not final_out else "completed",
                "step_results": results,
                "final_output": final_out,
                "total_tokens": sum(r.total_tokens for r in results),
                "updated_at": utc_now(),
            }
        )
        return repo.save_pipeline_execution(principal.tenant_id, final_rec)

    if pipeline.topology == "consensus" and len(pipeline.steps) >= 2:
        # Fan-out steps 0..N-2 in parallel (bounded), then synthesize with final step N-1
        worker_steps = pipeline.steps[:-1]
        synth_step = pipeline.steps[-1]
        if start_index < len(worker_steps):
            sem = asyncio.Semaphore(pipeline.max_concurrency)

            async def _bounded_worker(step_def: PipelineStepDefinition) -> PipelineStepResult:
                async with sem:
                    return await _run_single_step(
                        step=step_def,
                        principal=principal,
                        repo=repo,
                        gateway=gateway,
                        input_text=record.input_text,
                        previous_output=previous_output,
                        step_outputs=step_outputs,
                        max_tokens=max_tokens_per_step,
                    )

            worker_results = await asyncio.gather(*[_bounded_worker(s) for s in worker_steps[start_index:]])
            results.extend(worker_results)
            for wr in worker_results:
                if wr.status == "succeeded":
                    step_outputs[wr.step_id] = wr.output

        combined_perspectives = "\n\n".join(
            f"Candidate ({r.name} / {r.resolved_model or 'unknown'}):\n{r.output}"
            for r in results
            if r.status == "succeeded"
        )
        synth_idx = len(pipeline.steps) - 1
        if synth_step.requires_human_approval and not (
            approval_granted_at_start and start_index == synth_idx
        ):
            results.append(
                PipelineStepResult(
                    stepId=synth_step.step_id,
                    name=synth_step.name,
                    status="awaiting_approval",
                )
            )
            paused = record.model_copy(
                update={
                    "status": "awaiting_approval",
                    "paused_at_step_index": synth_idx,
                    "step_results": results,
                    "total_tokens": sum(r.total_tokens for r in results),
                    "updated_at": utc_now(),
                }
            )
            return repo.save_pipeline_execution(principal.tenant_id, paused)

        synth_res = await _run_single_step(
            step=synth_step,
            principal=principal,
            repo=repo,
            gateway=gateway,
            input_text=record.input_text,
            previous_output=combined_perspectives or record.input_text,
            step_outputs=step_outputs,
            max_tokens=max_tokens_per_step,
            pipeline_id=pipeline.pipeline_id,
            pipeline_name=pipeline.name,
            execution_id=record.execution_id,
            trace_id=trace_id,
            parent_span_id=parent_span_id,
        )
        results.append(synth_res)
        final_rec = record.model_copy(
            update={
                "status": "completed" if synth_res.status == "succeeded" else "failed",
                "step_results": results,
                "final_output": synth_res.output or combined_perspectives,
                "total_tokens": sum(r.total_tokens for r in results),
                "updated_at": utc_now(),
            }
        )
        return repo.save_pipeline_execution(principal.tenant_id, final_rec)

    # Sequential or Conditional topology
    for idx in range(start_index, len(pipeline.steps)):
        step = pipeline.steps[idx]

        # Conditional step guard: skip if substring condition is not present in previous_output/input
        if step.condition_contains:
            haystack = f"{previous_output}\n{record.input_text}".lower()
            if step.condition_contains.lower() not in haystack:
                results.append(
                    PipelineStepResult(
                        stepId=step.step_id,
                        name=step.name,
                        status="skipped_condition",
                        output="",
                    )
                )
                continue

        # Human-in-the-loop approval gate
        if step.requires_human_approval and not (approval_granted_at_start and idx == start_index):
            results.append(
                PipelineStepResult(
                    stepId=step.step_id,
                    name=step.name,
                    status="awaiting_approval",
                    output="",
                )
            )
            paused = record.model_copy(
                update={
                    "status": "awaiting_approval",
                    "paused_at_step_index": idx,
                    "step_results": results,
                    "final_output": previous_output if results else "",
                    "total_tokens": sum(r.total_tokens for r in results),
                    "updated_at": utc_now(),
                }
            )
            return repo.save_pipeline_execution(principal.tenant_id, paused)

        step_res = await _run_single_step(
            step=step,
            principal=principal,
            repo=repo,
            gateway=gateway,
            input_text=record.input_text,
            previous_output=previous_output,
            step_outputs=step_outputs,
            max_tokens=max_tokens_per_step,
            pipeline_id=pipeline.pipeline_id,
            pipeline_name=pipeline.name,
            execution_id=record.execution_id,
            trace_id=trace_id,
            parent_span_id=parent_span_id,
        )
        results.append(step_res)
        if step_res.status == "failed":
            failed_rec = record.model_copy(
                update={
                    "status": "failed",
                    "step_results": results,
                    "final_output": previous_output,
                    "total_tokens": sum(r.total_tokens for r in results),
                    "updated_at": utc_now(),
                }
            )
            return repo.save_pipeline_execution(principal.tenant_id, failed_rec)

        previous_output = step_res.output
        step_outputs[step.step_id] = step_res.output

    completed = record.model_copy(
        update={
            "status": "completed",
            "step_results": results,
            "final_output": previous_output,
            "total_tokens": sum(r.total_tokens for r in results),
            "updated_at": utc_now(),
        }
    )
    return repo.save_pipeline_execution(principal.tenant_id, completed)

