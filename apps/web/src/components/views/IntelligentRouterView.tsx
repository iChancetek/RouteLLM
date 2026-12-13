"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  GitBranch,
  Layers,
  Lock,
  Play,
  RefreshCw,
  Scale,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  CircuitBreakerSnapshot,
  GatewayChatResponse,
  RoutingDecisionRecord,
  RoutingPolicyRecord,
  RoutingProfile,
  RoutingStrategy,
} from "@/lib/types";

const ALIASES = [
  "auto",
  "fast",
  "balanced",
  "lowest-cost",
  "quality",
  "reasoning",
  "coding",
  "research",
  "long-context",
  "vision",
];

const STRATEGY_CARDS: Array<{
  id: RoutingStrategy;
  label: string;
  tagline: string;
  description: string;
  accent: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "rule_based",
    label: "Rule-Based",
    tagline: "Deterministic Conditions",
    description:
      "Routes classification/formatting to fast small models and complex coding or reasoning to frontier models via fixed & custom rules.",
    accent: "indigo",
    icon: Scale,
  },
  {
    id: "predictive",
    label: "Predictive / Learned",
    tagline: "Dynamic Cost vs. Quality",
    description:
      "Estimates prompt difficulty & complexity signals in sub-millisecond latency to interpolate cost, latency, and quality weights on the fly.",
    accent: "cyan",
    icon: Sparkles,
  },
  {
    id: "cascading",
    label: "Cascading",
    tagline: "Cheap-First + Escalation",
    description:
      "Tries a fast, low-cost model first; validates output quality and escalates to a larger frontier model only if weak, uncertain, or truncated.",
    accent: "violet",
    icon: Layers,
  },
  {
    id: "reliability_policy",
    label: "Reliability & Policy",
    tagline: "Failover, LB & Privacy Lock",
    description:
      "Routes around provider outages via circuit breakers, load-balances across endpoints, and blocks external cloud models on sensitive PII.",
    accent: "emerald",
    icon: ShieldCheck,
  },
];

const PROMPT_PRESETS: Array<{
  label: string;
  badge: string;
  strategy: RoutingStrategy;
  prompt: string;
}> = [
  {
    label: "Simple Classification",
    badge: "Fast / Small Model",
    strategy: "rule_based",
    prompt: "Classify the sentiment of this customer ticket into billing, technical, or praise: 'Fast shipping and helpful support!'",
  },
  {
    label: "Complex Architecture & Code",
    badge: "Frontier Model",
    strategy: "predictive",
    prompt: "Design and write a lock-free Python async circuit breaker class with sliding-window latency telemetry and prove how half-open probes prevent thundering herds.",
  },
  {
    label: "Cascading Quality Gate",
    badge: "Cheap -> Escalate",
    strategy: "cascading",
    prompt: "Implement a resilient exponential backoff retry decorator in TypeScript with jitter and AbortSignal cancellation support.",
  },
  {
    label: "Sensitive PII Privacy Lock",
    badge: "Private Endpoint Only",
    strategy: "reliability_policy",
    prompt: "Summarize this confidential customer intake record for compliance review: applicant SSN 123-45-6789, email finance.director@enterprise.example, account audit pending.",
  },
];

const DEFAULT_STAGES = [
  {
    stage: 1,
    name: "Intercept Request",
    summary: "Auth, tenant isolation, API key scopes, rate limits & budget guardrails.",
  },
  {
    stage: 2,
    name: "Analyze Prompt",
    summary: "Complexity, intent, length, domain, latency need & PII data sensitivity.",
  },
  {
    stage: 3,
    name: "Score & Select Model",
    summary: "Rule-Based, Predictive, Cascading, or Reliability & Policy candidate scoring.",
  },
  {
    stage: 4,
    name: "Execute & Handle Fallbacks",
    summary: "Upstream invoke, quality check, cascade escalation & outage failover.",
  },
];

export function IntelligentRouterView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [policies, setPolicies] = useState<RoutingPolicyRecord[]>([]);
  const [circuits, setCircuits] = useState<CircuitBreakerSnapshot[]>([]);
  const [aliasOrModel, setAliasOrModel] = useState("auto");
  const [strategy, setStrategy] = useState<RoutingStrategy>("predictive");
  const [profile, setProfile] = useState<RoutingProfile | "">("");
  const [policyId, setPolicyId] = useState("");
  const [prompt, setPrompt] = useState(
    "Design and write a lock-free Python async circuit breaker class with sliding-window latency telemetry and prove how half-open probes prevent thundering herds."
  );
  const [decision, setDecision] = useState<RoutingDecisionRecord | null>(null);
  const [liveResponse, setLiveResponse] = useState<GatewayChatResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMode, setLoadingMode] = useState<"simulate" | "live" | null>(null);

  async function load() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const [pols, circs] = await Promise.all([
        gatewayApi.listRoutingPolicies(token, activeTenantId),
        gatewayApi.listCircuits(token, activeTenantId),
      ]);
      setPolicies(pols);
      setCircuits(circs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load routing metadata.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleSimulate(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!activeTenantId) return;
    setLoadingMode("simulate");
    setError(null);
    setDecision(null);
    setLiveResponse(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.evaluateRouting(token, activeTenantId, {
        model: aliasOrModel,
        messages: [{ role: "user", content: prompt }],
        routingStrategy: strategy,
        routingProfile: profile || undefined,
        policyId: policyId || undefined,
      });
      setDecision(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dry-run routing evaluation failed.");
    } finally {
      setLoadingMode(null);
    }
  }

  async function handleLiveExecute() {
    if (!activeTenantId) return;
    setLoadingMode("live");
    setError(null);
    setDecision(null);
    setLiveResponse(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.invokeChatCompletion(token, activeTenantId, {
        model: aliasOrModel,
        messages: [{ role: "user", content: prompt }],
        routing_strategy: strategy,
        routing_profile: profile || undefined,
        policy_id: policyId || undefined,
      });
      setLiveResponse(res);
      if (res.routellm.routing_decision) {
        setDecision(res.routellm.routing_decision);
      }
      // Refresh circuits after live call
      const circs = await gatewayApi.listCircuits(token, activeTenantId);
      setCircuits(circs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Live routed execution failed.");
    } finally {
      setLoadingMode(null);
    }
  }

  const pipelineStages =
    decision?.pipelineStages && decision.pipelineStages.length === 4
      ? decision.pipelineStages
      : DEFAULT_STAGES.map((s) => ({ ...s, status: "idle" }));

  const analysis = decision?.promptAnalysis ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-[10px] font-mono uppercase tracking-[0.14em] text-indigo-600 dark:text-indigo-300 mb-2">
            <GitBranch className="w-3 h-3" />
            4-Stage Intelligent Routing Engine
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Intelligent LLM Router
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
            Intercept requests, inspect prompt signals in sub-millisecond latency, score &amp; select
            the optimal model using 4 adaptive strategies, and execute with automatic quality cascades
            and circuit-breaker failover.
          </p>
        </div>

        {/* LLM Router vs AI Gateway Architectural Strip */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#0B101D]/90 border border-slate-200 dark:border-white/[0.08] shadow-sm">
            <span className="font-semibold text-indigo-600 dark:text-indigo-300">LLM Router:</span>{" "}
            <span className="text-slate-600 dark:text-slate-400">
              Which model answers each prompt
            </span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#0B101D]/90 border border-slate-200 dark:border-white/[0.08] shadow-sm">
            <span className="font-semibold text-cyan-600 dark:text-cyan-300">AI Gateway:</span>{" "}
            <span className="text-slate-600 dark:text-slate-400">
              Auth, rate limits, budgets, observability &amp; security
            </span>
          </div>
        </div>
      </div>

      {/* 4-Stage Visual Routing Pipeline */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {pipelineStages.map((st, idx) => {
          const isCompleted = st.status === "completed";
          const isReady = st.status === "ready";
          return (
            <div
              key={st.stage}
              className={`relative p-4 rounded-2xl border transition-all ${
                isCompleted
                  ? "bg-emerald-50/70 dark:bg-emerald-500/[0.08] border-emerald-300/80 dark:border-emerald-500/30 shadow-sm"
                  : isReady
                  ? "bg-indigo-50/70 dark:bg-indigo-500/[0.08] border-indigo-300/80 dark:border-indigo-500/30 shadow-sm"
                  : "bg-white dark:bg-[#0B101D]/80 border-slate-200/90 dark:border-white/[0.08]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.14em] font-semibold text-indigo-600 dark:text-cyan-300">
                  <span className="w-5 h-5 rounded-md bg-indigo-600 dark:bg-indigo-500/25 text-white dark:text-indigo-200 flex items-center justify-center text-[10px]">
                    0{st.stage}
                  </span>
                  {st.name}
                </span>
                {isCompleted ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : isReady ? (
                  <Zap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300 shrink-0" />
                ) : (
                  idx < 3 && (
                    <ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 hidden xl:block" />
                  )
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                {st.summary}
              </p>
            </div>
          );
        })}
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Routing Policy / Execution Notice</p>
            <p className="mt-0.5 opacity-90">{error}</p>
          </div>
        </div>
      )}

      {/* 4 Routing Strategy Selector Cards */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Select Routing Strategy
          </h2>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Active strategy:{" "}
            <strong className="font-mono text-indigo-600 dark:text-cyan-300">{strategy}</strong>
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {STRATEGY_CARDS.map((card) => {
            const Icon = card.icon;
            const active = strategy === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => setStrategy(card.id)}
                className={`text-left p-4 rounded-2xl border transition-all ${
                  active
                    ? "bg-indigo-50/90 dark:bg-indigo-500/15 border-indigo-500 dark:border-indigo-400/60 shadow-md shadow-indigo-500/10 ring-1 ring-indigo-500/30"
                    : "bg-white dark:bg-[#0B101D]/80 border-slate-200/90 dark:border-white/[0.08] hover:border-indigo-300 dark:hover:border-white/20"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                      active
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                      active
                        ? "bg-indigo-600/15 text-indigo-700 dark:text-indigo-200 font-semibold"
                        : "bg-slate-100 dark:bg-white/[0.05] text-slate-500 dark:text-slate-400"
                    }`}
                  >
                    {card.tagline}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{card.label}</p>
                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 mt-1">
                  {card.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive Routing Simulator & Live Executor */}
      <form
        onSubmit={handleSimulate}
        className="p-5 rounded-2xl bg-white dark:bg-[#0B101D]/85 border border-slate-200/90 dark:border-white/[0.08] shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Route Simulator &amp; Live Strategy Tester
            </h2>
          </div>

          {/* 1-Click Scenario Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            {PROMPT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setStrategy(preset.strategy);
                  setAliasOrModel("auto");
                  setProfile("");
                  setPrompt(preset.prompt);
                }}
                className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-indigo-50 dark:bg-white/[0.05] dark:hover:bg-indigo-500/15 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-white/[0.08] transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Model or Routing Alias
            </label>
            <select
              value={aliasOrModel}
              onChange={(e) => setAliasOrModel(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono"
            >
              {ALIASES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Objective Override (Optional)
            </label>
            <select
              value={profile}
              onChange={(e) => setProfile(e.target.value as RoutingProfile | "")}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            >
              <option value="">Let Strategy Decide Automatically</option>
              <option value="balanced">Balanced</option>
              <option value="lowest_cost">Lowest Cost</option>
              <option value="lowest_latency">Lowest Latency</option>
              <option value="highest_quality">Highest Quality</option>
              <option value="coding">Coding</option>
              <option value="reasoning">Reasoning</option>
              <option value="long_context">Long Context</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Governance Policy (Layer 1)
            </label>
            <select
              value={policyId}
              onChange={(e) => setPolicyId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            >
              <option value="">Default Active Policy</option>
              {policies.map((p) => (
                <option key={p.policyId} value={p.policyId}>
                  {p.name} (v{p.version}
                  {p.blockExternalOnSensitiveData ? " · Privacy Lock" : ""})
                </option>
              ))}
            </select>
          </div>
        </div>

        <textarea
          rows={3}
          required
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Enter a prompt to inspect Stage 2 signals, Stage 3 scoring, and Stage 4 execution/cascading..."
          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white leading-relaxed"
        />

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={loadingMode !== null}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-500 hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" />
            {loadingMode === "simulate" ? "Simulating Stages 1–3..." : "Dry-Run Simulate Route"}
          </button>

          <button
            type="button"
            disabled={loadingMode !== null}
            onClick={() => void handleLiveExecute()}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-60"
          >
            <Zap className="w-3.5 h-3.5" />
            {loadingMode === "live"
              ? "Executing Full 4-Stage Pipeline..."
              : "Live Route & Execute (Stages 1–4)"}
          </button>

          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Dry-run incurs $0 provider cost. Live Execute invokes your connected provider(s) and runs
            Cascading &amp; Failover checks.
          </span>
        </div>
      </form>

      {/* Explainable Decision Breakdown */}
      {decision && (
        <div className="space-y-4">
          {/* Stage 2 Prompt Analysis Signal Panel */}
          {analysis && (
            <div className="p-5 rounded-2xl bg-white dark:bg-[#0B101D]/85 border border-slate-200/90 dark:border-white/[0.08] shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Stage 2 · Prompt Signal Inspection
                  </h3>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono font-medium ${
                    analysis.dataSensitivity === "sensitive_pii"
                      ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30"
                      : analysis.dataSensitivity === "internal"
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                  }`}
                >
                  <Lock className="w-3 h-3" />
                  sensitivity: {analysis.dataSensitivity}
                  {analysis.detectedPiiCategories.length > 0 &&
                    ` (${analysis.detectedPiiCategories.join(", ")})`}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                  <p className="text-[10px] font-mono uppercase text-slate-500">Intent</p>
                  <p className="text-xs font-semibold font-mono text-slate-900 dark:text-white mt-0.5">
                    {analysis.intent}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                  <p className="text-[10px] font-mono uppercase text-slate-500">Complexity</p>
                  <p className="text-xs font-semibold font-mono text-indigo-600 dark:text-cyan-300 mt-0.5">
                    {analysis.complexityTier} ({Math.round(analysis.complexityScore * 100)}%)
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                  <p className="text-[10px] font-mono uppercase text-slate-500">Domain</p>
                  <p className="text-xs font-semibold font-mono text-slate-900 dark:text-white mt-0.5">
                    {analysis.domain}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                  <p className="text-[10px] font-mono uppercase text-slate-500">Latency Need</p>
                  <p className="text-xs font-semibold font-mono text-slate-900 dark:text-white mt-0.5">
                    {analysis.latencyNeed}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                  <p className="text-[10px] font-mono uppercase text-slate-500">Prompt Length</p>
                  <p className="text-xs font-semibold font-mono text-slate-900 dark:text-white mt-0.5">
                    {analysis.promptLengthChars} chars
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                  <p className="text-[10px] font-mono uppercase text-slate-500">Est. Input</p>
                  <p className="text-xs font-semibold font-mono text-slate-900 dark:text-white mt-0.5">
                    ~{analysis.estimatedInputTokens} tokens
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Stage 3 Selected Route & Candidate Scoring Leaderboard */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0B101D]/85 border border-slate-200/90 dark:border-white/[0.08] shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono uppercase text-indigo-600 dark:text-cyan-400">
                  Stage 3 · Selected Route ({decision.mode} · {decision.routingScope})
                </p>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white font-mono mt-0.5">
                  {decision.selectedServingProvider}/{decision.selectedModelId}
                </h3>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                {decision.strategy && (
                  <span className="px-2.5 py-1 rounded-lg bg-indigo-500/10 border border-indigo-500/25 text-indigo-700 dark:text-indigo-300 font-semibold">
                    strategy: {decision.strategy}
                  </span>
                )}
                {decision.matchedRuleName && (
                  <span className="px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-700 dark:text-cyan-300">
                    rule: {decision.matchedRuleName}
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  profile: {decision.resolvedProfile}
                </span>
              </div>
            </div>

            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {decision.candidatesEvaluated.map((c) => {
                const isWinner =
                  c.connectionId === decision.selectedConnectionId &&
                  c.modelId === decision.selectedModelId;
                return (
                  <div
                    key={c.entryId}
                    className={`py-3 px-3 -mx-3 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-xs ${
                      isWinner ? "bg-emerald-50/70 dark:bg-emerald-500/[0.06]" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {isWinner && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-mono font-semibold uppercase">
                          Selected
                        </span>
                      )}
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {c.servingProvider}/{c.modelId}
                      </span>
                      <span className="text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400">
                        family: {c.modelFamily} · circuit: {c.circuitState}
                      </span>
                    </div>
                    {c.eligible ? (
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        <span className="text-emerald-700 dark:text-emerald-300 font-bold">
                          score: {c.totalScore?.toFixed(3)}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          (cost {c.scoreBreakdown.cost} · lat {c.scoreBreakdown.latency} · fit{" "}
                          {c.scoreBreakdown.quality_fit} · rel {c.scoreBreakdown.reliability}
                          {c.scoreBreakdown.rule_match_boost
                            ? ` · rule +${c.scoreBreakdown.rule_match_boost}`
                            : ""}
                          )
                        </span>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-300 text-[11px] font-mono">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        Layer-1 Excluded: {c.exclusionReasons.join(", ")}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Stage 4 Cascade / Fallback Audit & Live Response */}
          {(liveResponse ||
            (decision.cascadeEvents && decision.cascadeEvents.length > 0) ||
            (decision.fallbackEvents && decision.fallbackEvents.length > 0)) && (
            <div className="p-5 rounded-2xl bg-white dark:bg-[#0B101D]/85 border border-slate-200/90 dark:border-white/[0.08] shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Stage 4 · Execution, Quality Cascade &amp; Fallback Audit
                  </h3>
                </div>
                {liveResponse && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06]">
                      {liveResponse.routellm.latency_ms.toFixed(0)} ms
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06]">
                      {liveResponse.usage.total_tokens} tokens
                    </span>
                    {liveResponse.routellm.estimated_cost_usd != null && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        ${liveResponse.routellm.estimated_cost_usd.toFixed(6)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {decision.cascadeEvents && decision.cascadeEvents.length > 0 && (
                <div className="space-y-2">
                  {decision.cascadeEvents.map((ev, i) => (
                    <div
                      key={i}
                      className={`p-3 rounded-xl border text-xs font-mono ${
                        ev.escalated
                          ? "bg-amber-50 dark:bg-amber-500/10 border-amber-300/80 dark:border-amber-500/30 text-amber-800 dark:text-amber-200"
                          : "bg-emerald-50 dark:bg-emerald-500/10 border-emerald-300/80 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200"
                      }`}
                    >
                      {ev.escalated ? (
                        <span>
                          Cascade Escalated: {ev.initialProvider}/{ev.initialModelId} (quality{" "}
                          {ev.qualityScore}) → {ev.escalatedToProvider}/{ev.escalatedToModelId} ·
                          reasons: {ev.validationReasons.join(", ")}
                        </span>
                      ) : (
                        <span>
                          Cascade Passed on Fast Tier: {ev.initialProvider}/{ev.initialModelId}{" "}
                          (quality {ev.qualityScore} ≥ threshold) — saved frontier escalation cost.
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {decision.fallbackEvents && decision.fallbackEvents.length > 0 && (
                <div className="space-y-2">
                  {decision.fallbackEvents.map((fb, i) => (
                    <div
                      key={i}
                      className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs font-mono text-rose-700 dark:text-rose-200"
                    >
                      Failover ({fb.fallbackScope}): {fb.fromProvider}/{fb.fromModelId} ({fb.errorKind})
                      → {fb.toProvider}/{fb.toModelId}
                    </div>
                  ))}
                </div>
              )}

              {liveResponse && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-white/[0.08]">
                  <p className="text-[10px] font-mono uppercase text-slate-500 mb-2">
                    Live Model Response ({liveResponse.routellm.serving_provider}/{liveResponse.model})
                  </p>
                  <pre className="whitespace-pre-wrap text-xs text-slate-800 dark:text-slate-200 font-sans leading-relaxed">
                    {liveResponse.choices[0]?.message?.content ?? ""}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Live Circuit Breakers */}
      <div className="p-5 rounded-2xl bg-white dark:bg-[#0B101D]/85 border border-slate-200/90 dark:border-white/[0.08] shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Live Circuit Breakers &amp; Outage Protection ({circuits.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-100 hover:bg-slate-200/70 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-300 inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>
        {circuits.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No runtime circuit telemetry recorded yet for this tenant. Use{" "}
            <strong>Live Route &amp; Execute</strong> above or invoke the AI Gateway API to observe
            real sliding-window latency and provider health.
          </p>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {circuits.map((cb) => (
              <div
                key={`${cb.connectionId}-${cb.modelId}`}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
              >
                <span className="text-slate-900 dark:text-white font-semibold">
                  {cb.servingProvider}/{cb.modelId}
                </span>
                <span className="text-slate-600 dark:text-slate-300">
                  state:{" "}
                  <strong
                    className={
                      cb.state === "healthy"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : cb.state === "open"
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-amber-600 dark:text-amber-400"
                    }
                  >
                    {cb.state}
                  </strong>{" "}
                  · err: {(cb.errorRate * 100).toFixed(1)}% · avg:{" "}
                  {cb.avgLatencyMs != null ? `${cb.avgLatencyMs} ms` : "—"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
