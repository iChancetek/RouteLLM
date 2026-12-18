"""Unified 4-Stage, 4-Strategy Intelligent Routing Coordinator.

Stages:
  1. Intercept (Auth, Tenant Isolation, Rate Limits, Budgets)
  2. Analyze Prompt (Complexity, Intent, Length, Domain, Latency Need, Data Sensitivity/PII)
  3. Score & Select (Rule-Based | Predictive | Cascading | Reliability & Policy + Load Balancing)
  4. Execute, Validate & Handle Fallbacks (Failover, Circuit Breakers, Cascade Quality Escalation)
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from fastapi import HTTPException, status

from app.domain.gateway import GatewayPrincipal
from app.domain.providers import (
    CanonicalRequest,
    ModelRegistryEntry,
    ProviderConnectionRecord,
    ServingProvider,
)
from app.domain.routing import (
    PromptAnalysis,
    RoutingDecisionRecord,
    RoutingPolicyRecord,
    RoutingProfile,
    RoutingRule,
    RoutingStrategy,
    ScoringWeights,
    TaskCategory,
)
from app.providers.model_metadata import canonicalize_snapshot_model_id
from app.routing.circuit_breaker import CircuitBreakerRegistry
from app.routing.intelligence import (
    PROFILE_WEIGHTS,
    analyze_prompt,
    is_routing_alias,
    predictive_weights_for_analysis,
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
    prompt_analysis: PromptAnalysis


def _deduplicate_auto_snapshots(
    pool: List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]],
    *,
    principal: GatewayPrincipal,
    policy: Optional[RoutingPolicyRecord],
) -> List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]]:
    """Collapse redundant dated snapshots (e.g. gpt-4o-mini-2024-07-18) into their canonical alias
    during Auto Mode so the router doesn't score duplicate copies of the same model per connection.

    Preserves:
      - Multi-connection load balancing (dedupes strictly per `connection_id`).
      - Any snapshot explicitly pinned in API key or policy allowlists / routing rules.
      - Newest dated snapshot when no unversioned canonical alias exists on that connection.
    """
    explicitly_pinned: set[str] = set()
    for mid in principal.allowed_models or []:
        explicitly_pinned.add(mid.strip().lower())
    if policy is not None and policy.enabled:
        for mid in policy.allowed_models or []:
            explicitly_pinned.add(mid.strip().lower())
        for rule in policy.routing_rules or []:
            for mid in rule.target_models or []:
                explicitly_pinned.add(mid.strip().lower())

    groups: Dict[Tuple[str, str], List[Tuple[ProviderConnectionRecord, ModelRegistryEntry, Optional[str]]]] = {}
    group_order: List[Tuple[str, str]] = []
    for conn, m in pool:
        base, snap = canonicalize_snapshot_model_id(m.model_id)
        key = (conn.connection_id, base.lower())
        if key not in groups:
            groups[key] = []
            group_order.append(key)
        groups[key].append((conn, m, snap))

    deduped: List[Tuple[ProviderConnectionRecord, ModelRegistryEntry]] = []
    for key in group_order:
        entries = groups[key]
        if len(entries) == 1:
            deduped.append((entries[0][0], entries[0][1]))
            continue

        # Always keep any explicitly pinned snapshot
        pinned_entries = [
            (c, m)
            for c, m, _ in entries
            if m.model_id.lower() in explicitly_pinned
            or f"{c.serving_provider.value}/{m.model_id}".lower() in explicitly_pinned
        ]
        if pinned_entries:
            deduped.extend(pinned_entries)
            continue

        # Prefer enabled unversioned canonical alias if available
        aliases = [(c, m) for c, m, snap in entries if snap is None]
        enabled_aliases = [(c, m) for c, m in aliases if m.enabled]
        if enabled_aliases:
            deduped.append(enabled_aliases[0])
            continue
        if aliases:
            deduped.append(aliases[0])
            continue

        # Otherwise keep only the newest dated snapshot (preferring enabled ones)
        enabled_snaps = [(c, m, snap or "") for c, m, snap in entries if m.enabled]
        target_list = enabled_snaps if enabled_snaps else [(c, m, snap or "") for c, m, snap in entries]
        target_list.sort(key=lambda t: t[2], reverse=True)
        deduped.append((target_list[0][0], target_list[0][1]))

    return deduped


def _match_first_rule(
    rules: List[RoutingRule], analysis: PromptAnalysis
) -> Optional[RoutingRule]:
    for rule in rules:
        if rule.match_tasks and analysis.intent not in rule.match_tasks:
            continue
        if rule.match_complexity and analysis.complexity_tier != rule.match_complexity:
            continue
        if rule.match_data_sensitivity and analysis.data_sensitivity != rule.match_data_sensitivity:
            continue
        return rule
    return None


class IntelligentRoutingEngine:
    """Provider-neutral 4-stage router supporting Rule-Based, Predictive, Cascading, and Reliability/Policy strategies."""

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
        explicit_strategy: Optional[RoutingStrategy] = None,
        explicit_connection_id: Optional[str] = None,
        explicit_serving_provider: Optional[ServingProvider] = None,
        parsed_model_id: Optional[str] = None,
        tenant_spent_usd: float = 0.0,
        require_embedding: bool = False,
    ) -> RoutingPlan:
        auto_mode = (
            is_routing_alias(requested_model_or_alias)
            or explicit_profile is not None
            or explicit_strategy is not None
        )
        conn_by_id = {c.connection_id: c for c in connections}

        # Stage 1: Candidate pool strictly scoped to authenticated tenant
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

        if auto_mode and len(pool) > 1:
            pool = _deduplicate_auto_snapshots(pool, principal=principal, policy=policy)

        requirements = extract_request_requirements(
            request,
            requested_alias=requested_model_or_alias if auto_mode else "",
            require_embedding=require_embedding,
        )

        alias_is_specific = (
            is_routing_alias(requested_model_or_alias)
            and requested_model_or_alias.strip().lower() != "auto"
        )
        resolved_profile = (
            explicit_profile
            or (
                resolve_alias_profile(requested_model_or_alias)
                if is_routing_alias(requested_model_or_alias)
                else (policy.default_profile if policy else RoutingProfile.BALANCED)
            )
        )
        strategy = (
            explicit_strategy
            or (policy.default_strategy if policy else RoutingStrategy.PREDICTIVE)
        )

        # Stage 2: Deep Prompt Analysis (complexity, intent, length, domain, latency, data sensitivity/PII)
        analysis = analyze_prompt(request, requirements.required_modalities, resolved_profile)
        task_category = analysis.intent

        # Check explicit deterministic rules (Rule-Based or Privacy-Locked rules on policy)
        matched_rule: Optional[RoutingRule] = None
        if policy and policy.routing_rules:
            matched_rule = _match_first_rule(policy.routing_rules, analysis)

        require_private = bool(matched_rule and matched_rule.require_private_endpoint)

        # Layer 1: Deterministic Policy Engine (Final Authority including Privacy Lock)
        eligible_pairs, evaluations = evaluate_policy_eligibility(
            principal=principal,
            requirements=requirements,
            candidates=pool,
            policy=policy,
            circuit_breakers=self._circuits,
            tenant_spent_usd=tenant_spent_usd,
            prompt_analysis=analysis,
            require_private_endpoint=require_private,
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
                "external_provider_blocked_sensitive_data",
            }:
                err_status = status.HTTP_403_FORBIDDEN
            else:
                err_status = status.HTTP_400_BAD_REQUEST

            raise HTTPException(
                status_code=err_status,
                detail={
                    "message": f"No eligible model candidates satisfied policy and capability requirements for '{requested_model_or_alias}'.",
                    "task_category": task_category.value,
                    "data_sensitivity": analysis.data_sensitivity,
                    "required_modalities": requirements.required_modalities,
                    "excluded_candidates": exclusion_summary,
                },
            )

        # Stage 3: Strategy-Driven Multi-Factor Scoring
        matched_rule_name: Optional[str] = None

        if policy is not None and resolved_profile == RoutingProfile.CUSTOM and policy.custom_weights is not None:
            weights = policy.custom_weights
        elif explicit_profile is not None or alias_is_specific:
            weights = PROFILE_WEIGHTS.get(resolved_profile, PROFILE_WEIGHTS[RoutingProfile.BALANCED])
        elif strategy == RoutingStrategy.RULE_BASED:
            if matched_rule:
                matched_rule_name = matched_rule.name
                weights = PROFILE_WEIGHTS[RoutingProfile.BALANCED]
            elif task_category in (
                TaskCategory.CLASSIFICATION,
                TaskCategory.SUMMARIZATION,
                TaskCategory.TRANSLATION,
            ) or analysis.complexity_tier == "simple":
                matched_rule_name = "builtin:simple_task_to_fast_low_cost_model"
                weights = ScoringWeights(
                    costWeight=0.55, latencyWeight=0.25, qualityWeight=0.05, reliabilityWeight=0.15
                )
            elif task_category in (
                TaskCategory.CODING,
                TaskCategory.COMPLEX_REASONING,
                TaskCategory.MATHEMATICS,
            ) or analysis.complexity_tier == "complex":
                matched_rule_name = "builtin:complex_task_to_frontier_model"
                weights = ScoringWeights(
                    costWeight=0.05, latencyWeight=0.10, qualityWeight=0.65, reliabilityWeight=0.20
                )
            else:
                matched_rule_name = "builtin:moderate_task_balanced"
                weights = PROFILE_WEIGHTS[RoutingProfile.BALANCED]
        elif strategy == RoutingStrategy.RELIABILITY_POLICY:
            weights = ScoringWeights(
                costWeight=0.10, latencyWeight=0.25, qualityWeight=0.10, reliabilityWeight=0.55
            )
            if matched_rule:
                matched_rule_name = matched_rule.name
        elif strategy == RoutingStrategy.CASCADING:
            # Score quality for escalation chain ordering; first attempt will pick cheapest/fastest below
            weights = ScoringWeights(
                costWeight=0.10, latencyWeight=0.15, qualityWeight=0.55, reliabilityWeight=0.20
            )
        else:
            # PREDICTIVE: dynamically interpolate cost/latency vs quality from prompt difficulty
            if policy is not None and policy.default_profile != RoutingProfile.BALANCED:
                weights = PROFILE_WEIGHTS.get(policy.default_profile, PROFILE_WEIGHTS[RoutingProfile.BALANCED])
            else:
                weights = predictive_weights_for_analysis(analysis)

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

        rule_targets = set(matched_rule.target_models) if matched_rule else set()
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
            # Rule-based target pin boost when custom rule matches this candidate
            qualified = f"{conn.serving_provider.value}/{model.model_id}"
            if rule_targets and (model.model_id in rule_targets or qualified in rule_targets):
                total = round(min(1.5, total + 0.5), 4)
                breakdown["rule_match_boost"] = 0.5

            ev.total_score = total
            ev.score_breakdown = breakdown
            scored.append((total, conn, model))

        if strategy == RoutingStrategy.CASCADING and len(scored) >= 2:
            # Cascading order: [cheapest/fastest first, then highest-quality escalation models]
            def _fast_cheap_key(item: Tuple[float, ProviderConnectionRecord, ModelRegistryEntry]):
                _, c, m = item
                ev = eval_by_entry[m.entry_id]
                cost_s = ev.score_breakdown.get("cost", 0.5)
                lat_s = ev.score_breakdown.get("latency", 0.5)
                rel_s = ev.score_breakdown.get("reliability", 0.5)
                return (-(cost_s * 0.6 + lat_s * 0.25 + rel_s * 0.15), c.priority, m.model_id)

            cheap_ranked = sorted(scored, key=_fast_cheap_key)
            starter = cheap_ranked[0]
            remaining = [s for s in scored if s[2].entry_id != starter[2].entry_id]
            # Sort escalations by highest quality score descending
            remaining.sort(
                key=lambda item: (
                    -eval_by_entry[item[2].entry_id].score_breakdown.get("quality_fit", 0.5),
                    -item[0],
                    item[1].priority,
                )
            )
            ordered = [(starter[1], starter[2])] + [(c, m) for _, c, m in remaining]
        else:
            scored.sort(key=lambda item: (-item[0], item[1].priority, item[2].model_id))
            # Reliability & Policy Round-Robin Load Balancing across tied top-score healthy connections
            load_balance_enabled = (
                strategy == RoutingStrategy.RELIABILITY_POLICY
                or (policy is not None and policy.enable_load_balancing and len(scored) > 1)
            )
            if load_balance_enabled and len(scored) >= 2:
                top_score = scored[0][0]
                tied = [item for item in scored if abs(item[0] - top_score) <= 0.005]
                if len(tied) > 1:
                    rr_key = f"{principal.tenant_id}:{strategy.value}:{requested_model_or_alias}"
                    offset = self._circuits.next_round_robin_offset(rr_key, len(tied))
                    rotated_tied = tied[offset:] + tied[:offset]
                    scored = rotated_tied + scored[len(tied) :]
            ordered = [(c, m) for _, c, m in scored]

        primary_conn, primary_model = ordered[0]

        distinct_providers = {c.serving_provider for c, _ in eligible_pairs}
        if len(eligible_pairs) == 1:
            scope = "single_provider"
        elif len(distinct_providers) == 1:
            scope = "same_provider"
        else:
            scope = "cross_provider"

        pipeline_stages = [
            {
                "stage": 1,
                "name": "Intercept Request",
                "status": "completed",
                "summary": f"Authenticated {principal.auth_mode} in tenant {principal.tenant_id}; {len(pool)} candidate routes inspected.",
            },
            {
                "stage": 2,
                "name": "Analyze Prompt",
                "status": "completed",
                "summary": (
                    f"Intent={analysis.intent.value}, complexity={analysis.complexity_tier} "
                    f"({analysis.complexity_score}), domain={analysis.domain}, "
                    f"latency={analysis.latency_need}, sensitivity={analysis.data_sensitivity}."
                ),
            },
            {
                "stage": 3,
                "name": "Score & Select Model",
                "status": "completed",
                "summary": (
                    f"Strategy={strategy.value}"
                    + (f" (rule: {matched_rule_name})" if matched_rule_name else "")
                    + f" -> selected {primary_conn.serving_provider.value}/{primary_model.model_id} "
                    f"from {len(eligible_pairs)} policy-eligible candidates."
                ),
            },
            {
                "stage": 4,
                "name": "Execute, Validate & Fallback",
                "status": "ready",
                "summary": (
                    f"Cascade chain armed ({len(ordered)} models: cheap/fast -> frontier escalation)"
                    if strategy == RoutingStrategy.CASCADING and len(ordered) >= 2
                    else f"Failover chain armed ({len(ordered)} eligible candidates, circuit breakers active)."
                ),
            },
        ]

        decision = RoutingDecisionRecord(
            mode="auto" if auto_mode else "direct",
            strategy=strategy,
            matchedRuleName=matched_rule_name,
            requestedModelOrAlias=requested_model_or_alias,
            resolvedProfile=resolved_profile,
            detectedTaskCategory=task_category,
            promptAnalysis=analysis,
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
            cascadeEvents=[],
            pipelineStages=pipeline_stages,
        )
        return RoutingPlan(
            ordered_candidates=ordered,
            decision=decision,
            policy=policy,
            prompt_analysis=analysis,
        )
