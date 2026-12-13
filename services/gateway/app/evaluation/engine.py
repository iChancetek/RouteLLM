"""Telemetry aggregation, bounded-concurrency Compare Mode runner, and deterministic benchmark evaluator."""

from __future__ import annotations

import asyncio
import json
import re
import uuid
from collections import defaultdict
from typing import Dict, List, Optional, Tuple

from fastapi import HTTPException

from app.domain.gateway import (
    ChatCompletionRequest,
    GatewayPrincipal,
    OpenAIChatMessage,
)
from app.domain.intelligence import (
    BenchmarkCase,
    BenchmarkRecord,
    CompareModelOutput,
    CompareRunRequest,
    ComparisonSessionRecord,
    EvaluationCaseOutcome,
    EvaluationRunRecord,
    EvaluationRunRequest,
    ModelEvaluationScorecard,
    ProviderModelTelemetrySummary,
    TelemetryEventRecord,
)
from app.gateway.service import UnifiedGatewayService


def aggregate_provider_telemetry(
    events: List[TelemetryEventRecord],
) -> List[ProviderModelTelemetrySummary]:
    """Compute real measured telemetry summaries per (connectionId, modelId); never fabricate data."""
    grouped: Dict[Tuple[str, str], List[TelemetryEventRecord]] = defaultdict(list)
    for ev in events:
        grouped[(ev.provider_connection_id, ev.model_id)].append(ev)

    summaries: List[ProviderModelTelemetrySummary] = []
    for (conn_id, model_id), bucket in grouped.items():
        first = bucket[0]
        count = len(bucket)
        succeeded = sum(1 for e in bucket if e.status == "succeeded")
        avg_lat = round(sum(e.latency_ms for e in bucket) / count, 2)
        ttfts = [e.ttft_ms for e in bucket if e.ttft_ms is not None]
        tps_vals = [e.tokens_per_second for e in bucket if e.tokens_per_second is not None]
        summaries.append(
            ProviderModelTelemetrySummary(
                connectionId=conn_id,
                servingProvider=first.serving_provider,
                modelId=model_id,
                modelFamily=first.model_family,
                sampleCount=count,
                successRate=round(succeeded / count, 4),
                avgLatencyMs=avg_lat,
                avgTtftMs=round(sum(ttfts) / len(ttfts), 2) if ttfts else None,
                avgTps=round(sum(tps_vals) / len(tps_vals), 2) if tps_vals else None,
                rateLimit429Count=sum(1 for e in bucket if e.http_status == 429),
                server5xxCount=sum(
                    1 for e in bucket if e.http_status is not None and 500 <= e.http_status < 600
                ),
                failoverCount=sum(e.fallback_count for e in bucket),
            )
        )
    summaries.sort(key=lambda s: (-s.sample_count, s.avg_latency_ms))
    return summaries


def evaluate_deterministic_case(
    case: BenchmarkCase, output_text: str, latency_ms: float
) -> Tuple[bool, float, Dict[str, bool]]:
    """Run deterministic, rule-based quality and latency checks on a model output."""
    checks: Dict[str, bool] = {}

    if case.expected_exact is not None:
        checks["exact_match"] = output_text.strip() == case.expected_exact.strip()

    for idx, needle in enumerate(case.expected_contains):
        checks[f"contains_{idx}"] = needle.lower() in output_text.lower()

    if case.expected_regex is not None:
        checks["regex_match"] = bool(re.search(case.expected_regex, output_text, re.DOTALL))

    if case.require_valid_json or case.required_json_keys:
        parsed_obj = None
        try:
            # Allow JSON wrapped in ```json fences
            cleaned = output_text.strip()
            if cleaned.startswith("```"):
                cleaned = re.sub(r"^```[a-zA-Z]*\n?", "", cleaned)
                cleaned = re.sub(r"\n?```$", "", cleaned).strip()
            parsed_obj = json.loads(cleaned)
            checks["valid_json"] = True
        except Exception:
            checks["valid_json"] = False

        if case.required_json_keys:
            has_keys = isinstance(parsed_obj, dict) and all(
                k in parsed_obj for k in case.required_json_keys
            )
            checks["required_json_keys"] = has_keys

    if case.max_latency_ms is not None:
        checks["latency_sla"] = latency_ms <= case.max_latency_ms

    if not checks:
        # Non-empty output check when no explicit assertion rule is specified
        checks["non_empty"] = bool(output_text.strip())

    passed_count = sum(1 for ok in checks.values() if ok)
    score = round(passed_count / len(checks), 4)
    return all(checks.values()), score, checks


async def execute_compare_session(
    *,
    principal: GatewayPrincipal,
    owner_uid: str,
    req: CompareRunRequest,
    gateway_service: UnifiedGatewayService,
) -> ComparisonSessionRecord:
    """Run Compare Mode concurrently across selected models under strict concurrency & budget caps."""
    sem = asyncio.Semaphore(req.max_concurrency)
    budget_lock = asyncio.Lock()
    running_cost = {"usd": 0.0}

    messages: List[OpenAIChatMessage] = []
    if req.system_prompt:
        messages.append(OpenAIChatMessage(role="system", content=req.system_prompt))
    messages.append(OpenAIChatMessage(role="user", content=req.prompt))

    async def _run_single(model_spec: str) -> CompareModelOutput:
        async with sem:
            if req.max_budget_usd is not None:
                async with budget_lock:
                    if running_cost["usd"] >= req.max_budget_usd:
                        return CompareModelOutput(
                            requestedModel=model_spec,
                            status="skipped_budget",
                            errorMessage="Skipped: comparison maxBudgetUsd ceiling reached.",
                        )

            chat_req = ChatCompletionRequest(
                model=model_spec,
                messages=messages,
                temperature=req.temperature,
                max_tokens=req.max_tokens,
                stream=False,
            )
            try:
                res = await gateway_service.execute_chat_completion(principal, chat_req)
                cost = float(res.routellm.estimated_cost_usd or 0.0)
                async with budget_lock:
                    running_cost["usd"] += cost
                return CompareModelOutput(
                    requestedModel=model_spec,
                    resolvedModelId=res.model,
                    servingProvider=res.routellm.serving_provider,
                    modelFamily=res.routellm.model_family,
                    status="succeeded",
                    content=res.choices[0].message.content or "",
                    reasoningContent=res.choices[0].message.reasoning_content,
                    latencyMs=res.routellm.latency_ms,
                    inputTokens=res.usage.prompt_tokens,
                    outputTokens=res.usage.completion_tokens,
                    totalTokens=res.usage.total_tokens,
                    estimatedCostUsd=res.routellm.estimated_cost_usd,
                    pricingProvenance=res.routellm.pricing_provenance,
                    requestId=res.routellm.request_id,
                )
            except HTTPException as exc:
                detail = exc.detail if isinstance(exc.detail, str) else json.dumps(exc.detail)
                return CompareModelOutput(
                    requestedModel=model_spec,
                    status="failed",
                    errorMessage=detail[:400],
                )
            except Exception as exc:
                return CompareModelOutput(
                    requestedModel=model_spec,
                    status="failed",
                    errorMessage=str(exc)[:400],
                )

    outputs = list(await asyncio.gather(*(_run_single(m) for m in req.models)))
    return ComparisonSessionRecord(
        comparisonId=f"cmp_{uuid.uuid4().hex[:14]}",
        tenantId=principal.tenant_id,
        ownerUid=owner_uid,
        title=req.title.strip(),
        systemPrompt=req.system_prompt,
        prompt=req.prompt,
        maxConcurrency=req.max_concurrency,
        maxBudgetUsd=req.max_budget_usd,
        totalEstimatedCostUsd=round(running_cost["usd"], 6),
        results=outputs,
    )


async def execute_benchmark_evaluation(
    *,
    principal: GatewayPrincipal,
    actor_uid: str,
    benchmark: BenchmarkRecord,
    req: EvaluationRunRequest,
    baseline: Optional[EvaluationRunRecord],
    gateway_service: UnifiedGatewayService,
) -> EvaluationRunRecord:
    """Execute repeatable deterministic benchmark evaluation across 1+ models with regression tracking."""
    baseline_scores: Dict[str, float] = {}
    if baseline is not None:
        for sc in baseline.scorecards:
            baseline_scores[sc.requested_model] = sc.avg_score

    scorecards: List[ModelEvaluationScorecard] = []

    for model_spec in req.models:
        outcomes: List[EvaluationCaseOutcome] = []
        serving_provider = None
        resolved_model_id = None
        total_latency = 0.0
        total_tokens = 0
        total_cost = 0.0

        for case in benchmark.cases:
            msgs: List[OpenAIChatMessage] = []
            if case.system_prompt:
                msgs.append(OpenAIChatMessage(role="system", content=case.system_prompt))
            msgs.append(OpenAIChatMessage(role="user", content=case.prompt))

            chat_req = ChatCompletionRequest(
                model=model_spec,
                messages=msgs,
                temperature=req.temperature,
                max_tokens=req.max_tokens,
                stream=False,
            )
            try:
                resp = await gateway_service.execute_chat_completion(principal, chat_req)
                serving_provider = resp.routellm.serving_provider
                resolved_model_id = resp.model
                text = resp.choices[0].message.content or ""
                passed, score, checks = evaluate_deterministic_case(
                    case, text, resp.routellm.latency_ms
                )
                total_latency += resp.routellm.latency_ms
                total_tokens += resp.usage.total_tokens
                total_cost += float(resp.routellm.estimated_cost_usd or 0.0)
                outcomes.append(
                    EvaluationCaseOutcome(
                        caseId=case.case_id,
                        passed=passed,
                        score=score,
                        checks=checks,
                        outputPreview=text[:500],
                        latencyMs=resp.routellm.latency_ms,
                        totalTokens=resp.usage.total_tokens,
                        estimatedCostUsd=resp.routellm.estimated_cost_usd,
                    )
                )
            except HTTPException as exc:
                detail = exc.detail if isinstance(exc.detail, str) else json.dumps(exc.detail)
                outcomes.append(
                    EvaluationCaseOutcome(
                        caseId=case.case_id,
                        passed=False,
                        score=0.0,
                        checks={"execution_succeeded": False},
                        errorMessage=detail[:300],
                    )
                )

        n = max(1, len(outcomes))
        pass_rate = round(sum(1 for o in outcomes if o.passed) / n, 4)
        avg_score = round(sum(o.score for o in outcomes) / n, 4)
        delta = (
            round(avg_score - baseline_scores[model_spec], 4)
            if model_spec in baseline_scores
            else None
        )
        scorecards.append(
            ModelEvaluationScorecard(
                requestedModel=model_spec,
                servingProvider=serving_provider,
                modelId=resolved_model_id,
                passRate=pass_rate,
                avgScore=avg_score,
                avgLatencyMs=round(total_latency / n, 2),
                totalTokens=total_tokens,
                totalEstimatedCostUsd=round(total_cost, 6),
                regressionDelta=delta,
                outcomes=outcomes,
            )
        )

    return EvaluationRunRecord(
        evaluationId=f"eval_{uuid.uuid4().hex[:14]}",
        tenantId=principal.tenant_id,
        benchmarkId=benchmark.benchmark_id,
        benchmarkName=benchmark.name,
        baselineEvaluationId=req.baseline_evaluation_id,
        evaluationMethod="deterministic_rules",
        scorecards=scorecards,
        createdBy=actor_uid,
    )

