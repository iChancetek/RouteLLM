"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  GitFork,
  Inbox,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  XCircle,
} from "lucide-react";
import { RequestTraceRecord } from "@/lib/types";
import { formatUsdCost, resolveRecordCostUsd } from "@/lib/live-telemetry";

export type LifecycleStageState =
  | "pending"
  | "processing"
  | "completed"
  | "warning"
  | "failed"
  | "retried"
  | "blocked";

interface LifecycleStageView {
  stage: number;
  title: string;
  state: LifecycleStageState;
  summary: string;
  icon: React.ComponentType<{ className?: string }>;
  details: Array<{ label: string; value: string }>;
  extraListTitle?: string;
  extraList?: Array<{ label: string; status: string; detail: string }>;
}

interface RequestLifecyclePanelProps {
  trace: RequestTraceRecord | null;
  liveProcessingStage?: number | null;
  sourcePlatformName?: string;
}

const STATE_STYLES: Record<
  LifecycleStageState,
  { badge: string; border: string; dot: string; label: string }
> = {
  pending: {
    badge: "bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/[0.1]",
    border: "border-slate-200 dark:border-white/[0.08]",
    dot: "bg-slate-400",
    label: "Pending",
  },
  processing: {
    badge: "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-400/35",
    border: "border-blue-400 dark:border-blue-400/60",
    dot: "bg-blue-600 animate-pulse",
    label: "Processing",
  },
  completed: {
    badge: "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-400/35",
    border: "border-emerald-200 dark:border-emerald-500/25",
    dot: "bg-emerald-500",
    label: "Completed",
  },
  warning: {
    badge: "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-400/40",
    border: "border-amber-300 dark:border-amber-400/40",
    dot: "bg-yellow-500",
    label: "Warning",
  },
  retried: {
    badge: "bg-yellow-50 dark:bg-yellow-500/15 text-yellow-800 dark:text-yellow-300 border-yellow-300 dark:border-yellow-400/40",
    border: "border-yellow-400 dark:border-yellow-400/45",
    dot: "bg-yellow-500",
    label: "Retried",
  },
  failed: {
    badge: "bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-300 dark:border-red-400/40",
    border: "border-red-300 dark:border-red-500/40",
    dot: "bg-red-600",
    label: "Failed",
  },
  blocked: {
    badge: "bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-300 dark:border-red-400/40",
    border: "border-red-400 dark:border-red-500/50",
    dot: "bg-red-600",
    label: "Blocked",
  },
};

function StateIcon({ state }: { state: LifecycleStageState }) {
  if (state === "processing") return <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />;
  if (state === "completed") return <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />;
  if (state === "retried") return <RefreshCw className="w-4 h-4 text-yellow-600 dark:text-yellow-400" />;
  if (state === "warning") return <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
  if (state === "blocked") return <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />;
  if (state === "failed") return <XCircle className="w-4 h-4 text-red-600 dark:text-red-400" />;
  return <Clock className="w-4 h-4 text-slate-400" />;
}

/**
 * Comprehensive 8-Stage Real-Time Gateway Request Lifecycle Visualizer (Section 3A).
 * Renders exclusively from actual persisted RequestTraceRecord telemetry — never fabricates savings or values.
 */
export function RequestLifecyclePanel({
  trace,
  liveProcessingStage = null,
  sourcePlatformName,
}: RequestLifecyclePanelProps) {
  const [expandedStages, setExpandedStages] = useState<Record<number, boolean>>({
    1: false,
    2: false,
    3: true,
    4: true,
    5: false,
    6: false,
    7: false,
    8: true,
  });

  const stages = useMemo<LifecycleStageView[]>(() => {
    const rd = trace?.routingDecision ?? null;
    const analysis = rd?.promptAnalysis ?? null;
    const fallbacks = rd?.fallbackEvents ?? [];
    const cascades = rd?.cascadeEvents ?? [];
    const candidates = rd?.candidatesEvaluated ?? [];
    const eligibleCands = candidates.filter((c) => c.eligible);
    const excludedCands = candidates.filter((c) => !c.eligible);

    const isLive = liveProcessingStage !== null && trace === null;
    const stageState = (n: number, defaultDone: LifecycleStageState = "completed"): LifecycleStageState => {
      if (isLive) {
        if (n < liveProcessingStage!) return "completed";
        if (n === liveProcessingStage) return "processing";
        return "pending";
      }
      if (!trace) return "pending";
      return defaultDone;
    };

    const isFailed = trace?.status === "failed";
    const isBlocked = Boolean(
      trace?.errorKind &&
        ["policy_blocked", "auth_error", "budget_exceeded", "rate_limit"].includes(trace.errorKind)
    );
    const hadRetryOrFallback =
      fallbacks.length > 0 ||
      cascades.some((c) => c.escalated) ||
      Boolean(rd?.pipelineStages?.some((s) => s.summary.includes("retry")));

    const piiDetected = (analysis?.detectedPiiCategories ?? []).length > 0;
    const resolvedCostUsd = trace
      ? resolveRecordCostUsd({
          servingProvider: trace.servingProvider,
          modelId: trace.resolvedModelId,
          inputTokens: trace.inputTokens,
          outputTokens: trace.outputTokens,
          estimatedCostUsd: trace.estimatedCostUsd,
        })
      : null;
    const estCostText =
      resolvedCostUsd != null
        ? `${formatUsdCost(resolvedCostUsd)} (Estimated from verified pricing)`
        : "Not Available (Provider pricing unconfigured)";

    const selectionRationale = rd
      ? `Evaluated ${candidates.length} candidate(s) (${eligibleCands.length} eligible, ${excludedCands.length} excluded) under "${rd.strategy ?? "predictive"}" strategy & "${rd.resolvedProfile}" profile for ${rd.detectedTaskCategory.replace(/_/g, " ")} (${rd.routingScope.replace(/_/g, " ")} scope). Selected ${rd.selectedServingProvider}/${rd.selectedModelId}.`
      : trace
        ? `Direct execution dispatched to ${trace.servingProvider}/${trace.resolvedModelId}.`
        : "Awaiting request execution.";

    return [
      {
        stage: 1,
        title: "1. Request Received",
        icon: Inbox,
        state: stageState(1, "completed"),
        summary: trace
          ? `${trace.endpoint} · ${sourcePlatformName || trace.applicationId || "Console / Direct API"} · ${trace.inputTokens > 0 ? `${trace.inputTokens.toLocaleString()} input tok` : "Input tokens pending"}`
          : isLive
            ? "Ingress received at RouteLLM Gateway..."
            : "Select a request from the Live Activity Feed or execute a prompt to inspect.",
        details: [
          { label: "Request ID", value: trace?.requestId ?? "Not Available" },
          {
            label: "Timestamp",
            value: trace?.createdAt ? new Date(trace.createdAt).toLocaleString() : "Not Available",
          },
          {
            label: "Source Platform / App",
            value: sourcePlatformName || trace?.applicationId || "Direct Workspace / SDK",
          },
          { label: "Tenant Scope", value: trace?.tenantId ?? "Not Available" },
          { label: "Requested Operation", value: trace?.endpoint ?? "Not Available" },
          {
            label: "Input Tokens",
            value:
              trace != null
                ? trace.inputTokens > 0
                  ? trace.inputTokens.toLocaleString()
                  : rd?.estimatedInputTokens
                    ? `~${rd.estimatedInputTokens.toLocaleString()} (estimated)`
                    : "Not Available"
                : "Not Available",
          },
          { label: "Status", value: trace?.status ?? (isLive ? "processing" : "pending") },
        ],
      },
      {
        stage: 2,
        title: "2. Authentication & Security",
        icon: ShieldCheck,
        state: stageState(2, isBlocked ? "blocked" : piiDetected ? "warning" : "completed"),
        summary: trace
          ? `${trace.authMode === "api_key" ? `Virtual Key (${trace.apiKeyId ?? "verified"})` : "Firebase ID Token"} · Tenant Verified · ${piiDetected ? `PII detected (${analysis?.detectedPiiCategories.join(", ")})` : "Policy & Rate Limits Passed"}`
          : "Verifying credentials, tenant ownership, rate limits, and security guardrails.",
        details: [
          {
            label: "Authentication Mode",
            value: trace
              ? trace.authMode === "api_key"
                ? `Scoped Virtual API Key (${trace.apiKeyId ?? "verified"})`
                : `Firebase Authenticated User (${trace.actorUid ?? "verified"})`
              : "Not Available",
          },
          { label: "Tenant Isolation", value: trace ? `Verified (${trace.tenantId})` : "Pending" },
          {
            label: "Authorization & Rate Limits",
            value: isBlocked ? `Blocked (${trace?.errorKind})` : trace ? "Authorized & Within Limits" : "Pending",
          },
          {
            label: "Security & PII Scan",
            value: analysis
              ? piiDetected
                ? `Sensitive PII detected: ${analysis.detectedPiiCategories.join(", ")}`
                : `Data sensitivity: ${analysis.dataSensitivity}`
              : "Not Available",
          },
        ],
      },
      {
        stage: 3,
        title: "3. Input Analysis",
        icon: Brain,
        state: stageState(3, "completed"),
        summary: analysis
          ? `Intent: ${analysis.intent.replace(/_/g, " ")} · Complexity: ${analysis.complexityTier} (${analysis.complexityScore}) · Domain: ${analysis.domain.replace(/_/g, " ")}`
          : rd
            ? `Task: ${rd.detectedTaskCategory.replace(/_/g, " ")} · Est. ${rd.estimatedInputTokens} input tok`
            : "Zero-LLM sub-millisecond prompt intent, complexity, and capability inspection.",
        details: [
          {
            label: "Detected Intent / Task",
            value: (analysis?.intent ?? rd?.detectedTaskCategory ?? "Not Available").replace(/_/g, " "),
          },
          {
            label: "Task Complexity",
            value: analysis
              ? `${analysis.complexityTier} (score ${analysis.complexityScore})`
              : "Not Available",
          },
          {
            label: "Domain & Latency Need",
            value: analysis
              ? `${analysis.domain.replace(/_/g, " ")} · ${analysis.latencyNeed}`
              : "Not Available",
          },
          {
            label: "Required Capabilities",
            value: rd
              ? [
                  ...rd.requiredModalities,
                  ...(rd.requiresTools ? ["tools"] : []),
                  ...(rd.requiresStructuredOutputs ? ["structured_json"] : []),
                ].join(", ") || "text"
              : "Not Available",
          },
          {
            label: "Estimated Input Context",
            value: rd
              ? `${rd.estimatedInputTokens.toLocaleString()} tokens${
                  analysis ? ` (${analysis.promptLengthChars.toLocaleString()} chars)` : ""
                }`
              : "Not Available",
          },
        ],
      },
      {
        stage: 4,
        title: "4. Intelligent Model Selection",
        icon: GitFork,
        state: stageState(4, "completed"),
        summary: rd
          ? `Selected ${rd.selectedServingProvider}/${rd.selectedModelId} via ${rd.strategy ?? "predictive"} (${eligibleCands.length} eligible, ${excludedCands.length} excluded)`
          : trace
            ? `Selected ${trace.servingProvider}/${trace.resolvedModelId}`
            : "Scoring eligible provider & model candidates by cost, capability, latency, and policy.",
        details: [
          { label: "Routing Strategy", value: rd?.strategy ?? (trace ? "direct" : "Not Available") },
          { label: "Routing Profile", value: rd?.resolvedProfile ?? "Not Available" },
          {
            label: "Selected Provider & Model",
            value: trace ? `${trace.servingProvider}/${trace.resolvedModelId}` : "Not Available",
          },
          { label: "Selection Rationale", value: selectionRationale },
          { label: "Estimated Cost", value: estCostText },
        ],
        extraListTitle:
          candidates.length > 0
            ? `Candidates Evaluated (${eligibleCands.length} Eligible · ${excludedCands.length} Excluded)`
            : undefined,
        extraList: candidates.slice(0, 10).map((c) => ({
          label: `${c.servingProvider}/${c.modelId}`,
          status: c.eligible ? `Eligible · score ${c.totalScore?.toFixed(3) ?? "—"}` : "Excluded",
          detail: c.eligible
            ? c.scoreBreakdown
              ? `cost ${c.scoreBreakdown.cost ?? "—"} · quality ${c.scoreBreakdown.quality_fit ?? "—"} · latency ${c.scoreBreakdown.latency ?? "—"} · reliability ${c.scoreBreakdown.reliability ?? "—"}`
              : "Passed Layer-1 deterministic policy"
            : c.exclusionReasons.join(", ") || "Excluded by policy",
        })),
      },
      {
        stage: 5,
        title: "5. Token Optimization",
        icon: Sliders,
        state: stageState(5, "completed"),
        summary: trace
          ? piiDetected
            ? `Governance PII inspection executed · Measured input: ${trace.inputTokens.toLocaleString()} tokens (no synthetic savings claimed)`
            : `Pass-through payload integrity preserved · Measured input: ${trace.inputTokens.toLocaleString()} tokens (0 artificial savings claimed)`
          : "Evaluating actual token optimization or governance transformations.",
        details: [
          {
            label: "Input Tokens Before",
            value:
              rd?.estimatedInputTokens != null
                ? `~${rd.estimatedInputTokens.toLocaleString()} estimated`
                : trace
                  ? `${trace.inputTokens.toLocaleString()} measured`
                  : "Not Available",
          },
          {
            label: "Input Tokens Dispatched",
            value: trace ? `${trace.inputTokens.toLocaleString()} measured by provider` : "Not Available",
          },
          {
            label: "Optimization Techniques Applied",
            value: piiDetected
              ? "Tenant Governance PII Scanner (pre-provider policy check)"
              : "Direct Pass-Through (No prompt mutation or truncation applied)",
          },
          {
            label: "Measured Token Savings",
            value: "0 tokens (No compression performed — actual measurements only)",
          },
        ],
      },
      {
        stage: 6,
        title: "6. Provider Dispatch",
        icon: Send,
        state: stageState(6, isFailed ? "failed" : hadRetryOrFallback ? "retried" : "completed"),
        summary: trace
          ? `Dispatched to ${trace.servingProvider} → ${trace.resolvedModelId} · ${Math.round(trace.latencyMs)} ms${trace.ttftMs != null ? ` (TTFT ${Math.round(trace.ttftMs)} ms)` : ""}`
          : "Normalizing provider payload and dispatching to serving endpoint.",
        details: [
          { label: "Serving Provider", value: trace?.servingProvider ?? "Not Available" },
          { label: "Exact Model ID", value: trace?.resolvedModelId ?? "Not Available" },
          { label: "Connection ID", value: trace?.connectionId ?? "Not Available" },
          { label: "Streaming Mode", value: trace ? (trace.stream ? "SSE Streaming" : "Standard JSON") : "Not Available" },
          {
            label: "Response Latency / TTFT",
            value: trace
              ? `${Math.round(trace.latencyMs)} ms${trace.ttftMs != null ? ` · TTFT ${Math.round(trace.ttftMs)} ms` : ""}`
              : "Not Available",
          },
        ],
      },
      {
        stage: 7,
        title: "7. Response Processing",
        icon: Cpu,
        state: stageState(
          7,
          isFailed ? "failed" : hadRetryOrFallback ? "retried" : "completed"
        ),
        summary: trace
          ? isFailed
            ? `Provider error (${trace.errorKind ?? "error"}): ${trace.errorMessage ?? "Execution failed"}`
            : `Response validated · ${trace.outputTokens.toLocaleString()} output tok${
                fallbacks.length > 0 ? ` · ${fallbacks.length} fallback(s)` : ""
              }${cascades.some((c) => c.escalated) ? " · Cascade escalated" : ""}`
          : "Validating output schema, cascade quality, safety, and fallback telemetry.",
        details: [
          {
            label: "Response Receipt Status",
            value: trace ? (isFailed ? `Failed (${trace.errorKind ?? "provider_error"})` : "Received & Normalized") : "Not Available",
          },
          {
            label: "Output Token Count",
            value: trace ? trace.outputTokens.toLocaleString() : "Not Available",
          },
          {
            label: "Cascade Quality Check",
            value:
              cascades.length > 0
                ? cascades
                    .map(
                      (c) =>
                        `score ${c.qualityScore} (${c.qualityPassed ? "passed" : "escalated"} -> ${
                          c.escalatedToModelId ?? c.initialModelId
                        })`
                    )
                    .join("; ")
                : "Not Applicable (Non-cascade strategy)",
          },
          {
            label: "Retries & Fallbacks",
            value:
              fallbacks.length > 0
                ? fallbacks
                    .map(
                      (f) =>
                        `${f.fromProvider}/${f.fromModelId} -> ${f.toProvider}/${f.toModelId} (${f.errorKind})`
                    )
                    .join("; ")
                : "None required",
          },
        ],
      },
      {
        stage: 8,
        title: "8. Request Completed",
        icon: Sparkles,
        state: stageState(8, isFailed ? "failed" : "completed"),
        summary: trace
          ? `${trace.status.toUpperCase()} · ${trace.servingProvider}/${trace.resolvedModelId} · ${trace.totalTokens.toLocaleString()} total tok · ${Math.round(trace.latencyMs)} ms`
          : "Awaiting final Firestore metering & completion record.",
        details: [
          { label: "Final Status", value: trace ? trace.status.toUpperCase() : "Pending" },
          {
            label: "Actual Provider & Model",
            value: trace ? `${trace.servingProvider}/${trace.resolvedModelId}` : "Not Available",
          },
          {
            label: "Token Accounting",
            value: trace
              ? `${trace.inputTokens.toLocaleString()} input + ${trace.outputTokens.toLocaleString()} output = ${trace.totalTokens.toLocaleString()} total`
              : "Not Available",
          },
          { label: "Cost", value: estCostText },
          {
            label: "Total Processing Duration",
            value: trace ? `${Math.round(trace.latencyMs)} ms` : "Not Available",
          },
        ],
      },
    ];
  }, [trace, liveProcessingStage, sourcePlatformName]);

  const allExpanded = Object.values(expandedStages).every(Boolean);

  function toggleAll() {
    const next = !allExpanded;
    setExpandedStages({
      1: next,
      2: next,
      3: next,
      4: next,
      5: next,
      6: next,
      7: next,
      8: next,
    });
  }

  return (
    <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-mono uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400 font-semibold">
            Real-Time Operational Request Lifecycle
          </p>
          <h2 className="font-display font-semibold text-slate-950 dark:text-white mt-0.5">
            {trace
              ? `8-Stage Execution Trace · ${trace.servingProvider}/${trace.resolvedModelId}`
              : "8-Stage Gateway Request Lifecycle"}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            {trace
              ? `Request ${trace.requestId} · Click any stage to expand real Firestore telemetry.`
              : "Invoke a request above or select any row in the Live Activity Feed below to trace all 8 stages."}
          </p>
        </div>

        <button
          type="button"
          onClick={toggleAll}
          className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-800 dark:text-slate-200 transition"
        >
          {allExpanded ? "Collapse All Stages" : "Expand All 8 Stages"}
        </button>
      </div>

      {/* Horizontal Visual Stage Stepper Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
        {stages.map((st) => {
          const style = STATE_STYLES[st.state];
          const isExp = Boolean(expandedStages[st.stage]);
          return (
            <button
              key={`pill-${st.stage}`}
              type="button"
              onClick={() =>
                setExpandedStages((prev) => ({ ...prev, [st.stage]: !prev[st.stage] }))
              }
              className={`p-2.5 rounded-xl border text-left transition ${style.border} ${
                isExp
                  ? "bg-blue-50/70 dark:bg-blue-500/10 shadow-sm"
                  : "bg-white/75 dark:bg-white/[0.025] hover:bg-slate-50 dark:hover:bg-white/[0.05]"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 mb-1">
                <span className="font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
                  S{st.stage}
                </span>
                <span className={`w-2 h-2 rounded-full ${style.dot}`} />
              </div>
              <p className="text-[12.5px] font-semibold text-slate-900 dark:text-white leading-tight line-clamp-2">
                {st.title.replace(/^\d+\.\s*/, "")}
              </p>
            </button>
          );
        })}
      </div>

      {/* Expandable 8-Stage Detailed Cards */}
      <div className="grid lg:grid-cols-2 gap-3.5">
        {stages.map((st) => {
          const style = STATE_STYLES[st.state];
          const isExp = Boolean(expandedStages[st.stage]);
          const Icon = st.icon;
          return (
            <div
              key={st.stage}
              className={`rounded-2xl border bg-white/90 dark:bg-white/[0.025] overflow-hidden transition ${style.border}`}
            >
              <button
                type="button"
                onClick={() =>
                  setExpandedStages((prev) => ({ ...prev, [st.stage]: !prev[st.stage] }))
                }
                className="w-full text-left p-4 flex items-start justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-white/[0.03] transition"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] flex items-center justify-center shrink-0 mt-0.5 text-blue-600 dark:text-blue-400">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display font-semibold text-slate-950 dark:text-white">
                        {st.title}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-xs font-semibold inline-flex items-center gap-1 ${style.badge}`}
                      >
                        <StateIcon state={st.state} />
                        {style.label}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-snug">
                      {st.summary}
                    </p>
                  </div>
                </div>
                {isExp ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                )}
              </button>

              {isExp && (
                <div className="px-4 pb-4 pt-3 border-t border-slate-200/80 dark:border-white/[0.07] bg-slate-50/60 dark:bg-black/20 space-y-3">
                  <dl className="grid sm:grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
                    {st.details.map((d) => (
                      <div key={d.label} className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {d.label}
                        </dt>
                        <dd className="font-mono text-[13px] font-medium text-slate-900 dark:text-slate-100 break-words mt-0.5">
                          {d.value}
                        </dd>
                      </div>
                    ))}
                  </dl>

                  {st.extraList && st.extraList.length > 0 && (
                    <div className="pt-2.5 border-t border-slate-200 dark:border-white/[0.07] space-y-1.5">
                      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {st.extraListTitle}
                      </p>
                      <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                        {st.extraList.map((item) => (
                          <div
                            key={`${item.label}-${item.status}`}
                            className="p-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-white/[0.08] text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                {item.label}
                              </span>
                              <span
                                className={`font-mono font-semibold ${
                                  item.status.startsWith("Eligible")
                                    ? "text-emerald-700 dark:text-emerald-300"
                                    : "text-red-600 dark:text-red-300"
                                }`}
                              >
                                {item.status}
                              </span>
                            </div>
                            <p className="text-slate-600 dark:text-slate-400 mt-0.5 font-mono">
                              {item.detail}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

