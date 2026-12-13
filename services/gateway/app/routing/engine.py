"""Unified 3-Layer Intelligent Routing Coordinator (Direct Mode, Auto Mode, Same-Provider & Cross-Provider)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Tuple

from fastapi import HTTPException, status

from app.domain.gateway import GatewayPrincipal
from app.domain.providers import (
    CanonicalRequest,
    ModelRegistryEntry,
    ProviderConnectionRecord,
    ServingProvider,
)
from app.domain.routing import (
    CandidateEvaluation,
    RoutingDecisionRecord,
    RoutingPolicyRecord,
    RoutingProfile,
)
from app.routing.circuit_breaker import CircuitBreakerRegistry
from app.routing.intelligence import (
    PROFILE_WEIGHTS,
    classify_request_task,
    is_routing_alias,
    resolve_alias_profile,
    score_candidate,
)
from app.routing.policy_engine import (
    evaluate_policy_eligibility,
    extract_request_requirements,
)


@dataclass
class RoutingPlan:
    ordered_candidates: List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]]
    decision: RoutingDecisionRecord
    policy: Optional[RoutingPolicyRecord]


class IntelligentRoutingEngine:
    """Provider-neutral router executing Layer 1 (Policy) -> Layer 2 (Intelligence) -> Ranked Plan."""

    def __init__(self, circuit_breakers: CircuitBreakerRegistry) -> None:
        self._circuits = circuit_breakers

    def plan_route(
        self,
        *,
        principal: GatewayPrincipal,
        request: CanonicalRequest,
        requested_model_or_alias: str,
        connections: List[ProviderConnectionRecord],
        models: List[ModelRegistryEntry],
        policy: Optional[RoutingPolicyRecord],
        explicit_profile: Optional[RoutingProfile] = None,
        explicit_connection_id: Optional[str] = None,
        explicit_serving_provider: Optional[ServingProvider] = None,
        parsed_model_id: Optional[str] = None,
        tenant_spent_usd: float = 0.0,
        require_embedding: bool = False,
    ) -> RoutingPlan:
        auto_mode = is_routing_alias(requested_model_or_alias) or explicit_profile is not None
        conn_by_id = {c.connection_id: c for c in connections}

        # Build candidate pool strictly within caller's tenant connections
        pool: List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]] = []
        for m in models:
            conn = conn_by_id.get(m.connection_id)
            if conn is None:
                continue
            if not auto_mode:
                if explicit_connection_id and conn.connection_id != explicit_connection_id:
                    continue
                if explicit_serving_provider and conn.serving_provider != explicit_serving_provider:
                    continue
                target_id = parsed_model_id or requested_model_or_alias
                if m.model_id != target_id:
                    continue
            pool.append((conn, m))

        requirements = extract_request_requirements(
            request,
            requested_alias=requested_model_or_alias if auto_mode else "",
            require_embedding=require_embedding,
        )
        task_category = classify_request_task(request, requirements.required_modalities)

        resolved_profile = (
            explicit_profile
            or (
                resolve_alias_profile(requested_model_or_alias)
                if is_routing_alias(requested_model_or_alias)
                else (policy.default_profile if policy else RoutingProfile.BALANCED)
            )
        )

        # Layer 1: Deterministic Policy Engine (Final Authority)
        eligible_pairs, evaluations = evaluate_policy_eligibility(
            principal=principal,
            requirements=requirements,
            candidates=pool,
            policy=policy,
            circuit_breakers=self._circuits,
            tenant_spent_usd=tenant_spent_usd,
        )

        if not eligible_pairs:
            exclusion_summary = [
                {
                    "provider": ev.serving_provider.value,
                    "model": ev.model_id,
                    "reasons": ev.exclusion_reasons,
                }
                for ev in evaluations
            ]
            # Differentiate budget exhaustion (402) from policy/capability rejection (403/400)
            all_reasons = {r for ev in evaluations for r in ev.exclusion_reasons}
            if all_reasons & {"policy_monthly_budget_exceeded", "api_key_budget_exceeded"}:
                err_status = status.HTTP_402_PAYMENT_REQUIRED
            elif all_reasons & {
                "api_key_provider_restricted",
                "api_key_model_restricted",
                "provider_not_in_policy_allowlist",
                "provider_blocked_by_policy",
                "model_not_in_policy_allowlist",
                "model_blocked_by_policy",
                "region_not_allowed_by_policy",
            }:
                err_status = status.HTTP_403_FORBIDDEN
            else:
                err_status = status.HTTP_400_BAD_REQUEST

            raise HTTPException(
                status_code=err_status,
                detail={
                    "message": f"No eligible model candidates satisfied policy and capability requirements for '{requested_model_or_alias}'.",
                    "task_category": task_category.value,
                    "required_modalities": requirements.required_modalities,
                    "excluded_candidates": exclusion_summary,
                },
            )

        # Layer 2: Multi-Factor Intelligence Scoring
        weights = (
            policy.custom_weights
            if (
                policy is not None
                and resolved_profile == RoutingProfile.CUSTOM
                and policy.custom_weights is not None
            )
            else PROFILE_WEIGHTS.get(resolved_profile, PROFILE_WEIGHTS[RoutingProfile.BALANCED])
        )

        max_price = max(
            (
                float(m.input_price_per_million_usd)
                + float(m.output_price_per_million_usd or m.input_price_per_million_usd)
                for _, m in eligible_pairs
                if m.input_price_per_million_usd is not None
            ),
            default=0.0,
        )
        max_latency = max(
            (
                (
                    self._circuits.get_avg_latency_ms(
                        principal.tenant_id, c.connection_id, m.model_id
                    )
                    or c.last_latency_ms
                    or 0.0
                )
                for c, m in eligible_pairs
            ),
            default=0.0,
        )
        max_ctx = max((m.context_window or 0 for _, m in eligible_pairs), default=0)

        eval_by_entry = {ev.entry_id: ev for ev in evaluations}
        scored: List[Tuple[float, ProviderConnectionRecord, ModelRegistryEntry]] = []

        for conn, model in eligible_pairs:
            ev = eval_by_entry[model.entry_id]
            avg_lat = self._circuits.get_avg_latency_ms(
                principal.tenant_id, conn.connection_id, model.model_id
            )
            total, breakdown = score_candidate(
                connection=conn,
                model=model,
                profile=resolved_profile,
                task=task_category,
                circuit_state=ev.circuit_state,
                avg_latency_ms=avg_lat,
                max_verified_price=max_price,
                max_observed_latency=max_latency,
                max_context_window=max_ctx,
                weights=weights,
            )
            ev.total_score = total
            ev.score_breakdown = breakdown
            scored.append((total, conn, model))

        scored.sort(key=lambda item: (-item[0], item[1].priority, item[2].model_id))
        ordered = [(c, m) for _, c, m in scored]
        primary_conn, primary_model = ordered[0]

        distinct_providers = {c.serving_provider for c, _ in eligible_pairs}
        if len(eligible_pairs) == 1:
            scope = "single_provider"
        elif len(distinct_providers) == 1:
            scope = "same_provider"
        else:
            scope = "cross_provider"

        decision = RoutingDecisionRecord(
            mode="auto" if auto_mode else "direct",
            requestedModelOrAlias=requested_model_or_alias,
            resolvedProfile=resolved_profile,
            detectedTaskCategory=task_category,
            estimatedInputTokens=requirements.estimated_input_tokens,
            requiredModalities=requirements.required_modalities,
            requiresTools=requirements.requires_tools,
            requiresStructuredOutputs=requirements.requires_structured_outputs,
            policyId=policy.policy_id if policy else None,
            policyVersion=policy.version if policy else None,
            routingScope=scope,
            selectedConnectionId=primary_conn.connection_id,
            selectedServingProvider=primary_conn.serving_provider,
            selectedModelId=primary_model.model_id,
            selectedModelFamily=primary_model.model_family,
            candidatesEvaluated=evaluations,
            fallbackEvents=[],
        )
        return RoutingPlan(ordered_candidates=ordered, decision=decision, policy=policy)
