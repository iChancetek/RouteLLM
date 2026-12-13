"""Phase 16: Adaptive Intelligence & Advisory Optimization Engine (strictly non-mutating)."""

from __future__ import annotations

import uuid
from typing import List

from app.domain.enterprise import AdaptiveRecommendation
from app.domain.intelligence import EvaluationRunRecord, TelemetryEventRecord
from app.domain.providers import ModelRegistryEntry
from app.evaluation.engine import aggregate_provider_telemetry


def generate_adaptive_recommendations(
    *,
    models: List[ModelRegistryEntry],
    telemetry_events: List[TelemetryEventRecord],
    evaluations: List[EvaluationRunRecord],
) -> List[AdaptiveRecommendation]:
    """Analyze real Firestore telemetry, evaluations, and verified pricing to emit advisory recommendations.

    NEVER autonomously modifies routing policies, permissions, budgets, or security settings.
    """
    recs: List[AdaptiveRecommendation] = []
    summaries = aggregate_provider_telemetry(telemetry_events)

    # 1. Provider Reliability / Degraded Health Alerts from Real Telemetry
    for s in summaries:
        if s.sample_count >= 2 and s.success_rate < 0.85:
            recs.append(
                AdaptiveRecommendation(
                    recommendationId=f"rec_{uuid.uuid4().hex[:12]}",
                    category="provider_reliability",
                    severity="critical" if s.success_rate < 0.5 else "warning",
                    title=f"Elevated error rate on {s.serving_provider.value}/{s.model_id}",
                    summary=(
                        f"Observed success rate is {s.success_rate * 100:.1f}% across {s.sample_count} "
                        f"recent requests ({s.rate_limit_429_count} HTTP 429, {s.server_5xx_count} HTTP 5xx). "
                        "Consider lowering priority or enabling cross-provider failover."
                    ),
                    evidence={
                        "servingProvider": s.serving_provider.value,
                        "modelId": s.model_id,
                        "successRate": s.success_rate,
                        "sampleCount": s.sample_count,
                    },
                    requiresHumanApproval=True,
                )
            )

    # 2. Model Regression Detection from Real Evaluations
    for ev in evaluations[:10]:
        for sc in ev.scorecards:
            if sc.regression_delta is not None and sc.regression_delta <= -0.05:
                recs.append(
                    AdaptiveRecommendation(
                        recommendationId=f"rec_{uuid.uuid4().hex[:12]}",
                        category="quality_regression",
                        severity="critical" if sc.regression_delta <= -0.15 else "warning",
                        title=f"Evaluation regression detected on {sc.requested_model}",
                        summary=(
                            f"Benchmark '{ev.benchmark_name}' dropped by {abs(sc.regression_delta) * 100:.1f}% "
                            f"(current score {sc.avg_score * 100:.1f}%). Review before promoting."
                        ),
                        evidence={
                            "evaluationId": ev.evaluation_id,
                            "benchmarkName": ev.benchmark_name,
                            "model": sc.requested_model,
                            "regressionDelta": sc.regression_delta,
                        },
                        requiresHumanApproval=True,
                    )
                )

    # 3. Verified Cost Optimization Suggestions (ONLY when verified pricing exists on >=2 enabled models)
    priced = [
        m
        for m in models
        if m.enabled and m.input_price_per_million_usd is not None and "text" in m.modalities
    ]
    if len(priced) >= 2:
        priced.sort(key=lambda m: float(m.input_price_per_million_usd or 0.0))
        cheapest = priced[0]
        priciest = priced[-1]
        c_in = float(cheapest.input_price_per_million_usd or 0.0)
        p_in = float(priciest.input_price_per_million_usd or 0.0)
        if p_in > 0 and c_in < p_in * 0.5:
            savings_pct = round((1.0 - (c_in / p_in)) * 100.0, 1)
            recs.append(
                AdaptiveRecommendation(
                    recommendationId=f"rec_{uuid.uuid4().hex[:12]}",
                    category="cost_optimization",
                    severity="info",
                    title=f"Potential {savings_pct}% input cost reduction via Auto lowest_cost routing",
                    summary=(
                        f"{cheapest.serving_provider.value}/{cheapest.model_id} (${c_in}/1M in) is "
                        f"{savings_pct}% less expensive than {priciest.serving_provider.value}/{priciest.model_id} "
                        f"(${p_in}/1M in) for routine text workloads. Validate with a benchmark before switching."
                    ),
                    evidence={
                        "lowerCostModel": f"{cheapest.serving_provider.value}/{cheapest.model_id}",
                        "higherCostModel": f"{priciest.serving_provider.value}/{priciest.model_id}",
                        "estimatedInputSavingsPct": savings_pct,
                    },
                    requiresHumanApproval=True,
                )
            )

    return recs

