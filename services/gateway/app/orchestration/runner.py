"""Phase 12: Multi-agent pipeline execution engine (sequential, parallel, conditional, consensus + human approval gates)."""

from __future__ import annotations

import asyncio
import time
import uuid
from typing import Dict, List, Optional

from fastapi import HTTPException, status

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
from app.repositories.base import RouteLLMRepository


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
) -> PipelineStepResult:
    agent: Optional[AgentRecord] = None
    if step.agent_id:
        agent = repo.get_agent(principal.tenant_id, step.agent_id)
        if agent is None:
            return PipelineStepResult(
                stepId=step.step_id,
                name=step.name,
                status="failed",
                errorMessage=f"Agent '{step.agent_id}' not found in tenant.",
            )
        if agent.status != "active":
            return PipelineStepResult(
                stepId=step.step_id,
                name=step.name,
                status="failed",
                errorMessage=f"Agent '{agent.name}' is currently paused.",
            )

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
        metadata={"pipeline_step_id": step.step_id},
    )

    started = time.perf_counter()
    try:
        resp = await gateway.execute_chat_completion(principal, chat_req)
        content = resp.choices[0].message.content or "" if resp.choices else ""
        return PipelineStepResult(
            stepId=step.step_id,
            name=step.name,
            status="succeeded",
            resolvedModel=resp.model,
            servingProvider=resp.routellm.serving_provider.value,
            output=content,
            latencyMs=round((time.perf_counter() - started) * 1000.0, 2),
            totalTokens=resp.usage.total_tokens,
        )
    except HTTPException as exc:
        detail = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
        return PipelineStepResult(
            stepId=step.step_id,
            name=step.name,
            status="failed",
            latencyMs=round((time.perf_counter() - started) * 1000.0, 2),
            errorMessage=detail,
        )
    except Exception as exc:
        return PipelineStepResult(
            stepId=step.step_id,
            name=step.name,
            status="failed",
            latencyMs=round((time.perf_counter() - started) * 1000.0, 2),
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
    return await _continue_execution(
        pipeline=pipeline,
        record=record,
        start_index=0,
        approval_granted_at_start=False,
        principal=principal,
        repo=repo,
        gateway=gateway,
        max_tokens_per_step=max_tokens_per_step,
    )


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
    return await _continue_execution(
        pipeline=pipeline,
        record=resumed,
        start_index=paused_idx,
        approval_granted_at_start=True,
        principal=principal,
        repo=repo,
        gateway=gateway,
        max_tokens_per_step=max_tokens_per_step,
    )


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

