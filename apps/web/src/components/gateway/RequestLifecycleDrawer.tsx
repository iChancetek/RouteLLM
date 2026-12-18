"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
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
  X,
  XCircle,
} from "lucide-react";
import { LiveModelSelectionEvent } from "@/lib/gateway-operations";
import {
  formatCompactDateTimeStamp,
  formatDateTimeStamp,
  formatUsdCost,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";
import { RequestTraceRecord, UsageMeteringRecord } from "@/lib/types";

type StageStatus =
  | "completed"
  | "processing"
  | "warning"
  | "retried"
  | "failed"
  | "blocked"
  | "pending";

interface TimelineStage {
  stage: number;
  title: string;
  status: StageStatus;
  timestamp: string;
  durationLabel?: string;
  summary: string;
  icon: React.ComponentType<{ className?: string }>;
  details: Array<{ label: string; value: string }>;
  candidates?: Array<{
    model: string;
    eligible: boolean;
    score?: number | null;
    circuitState: string;
    reasons: string[];
    isSelected: boolean;
  }>;
  events?: Array<{ label: string; detail: string; tone: "amber" | "red" }>;
}

export interface RequestLifecycleDrawerProps {
  open: boolean;
  loading?: boolean;
  trace: RequestTraceRecord | null;
  fallbackUsage?: UsageMeteringRecord | null;
  selectionEvent?: LiveModelSelectionEvent | null;
  sourcePlatformName?: string;
  onClose: () => void;
}

const STATUS_BADGE: Record<StageStatus, { text: string; dot: string; cls: string }> = {
  completed: {
    text: "Completed",
    dot: "bg-emerald-500",
    cls: "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25",
  },
  processing: {
    text: "Processing",
    dot: "bg-blue-500",
    cls: "bg-blue-50 dark:bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-200/80 dark:border-blue-500/25",
  },
  warning: {
    text: "Warning",
    dot: "bg-amber-500",
    cls: "bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25",
  },
  retried: {
    text: "Retried",
    dot: "bg-amber-500",
    cls: "bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25",
  },
  failed: {
    text: "Failed",
    dot: "bg-red-500",
    cls: "bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border-red-200/80 dark:border-red-500/25",
  },
  blocked: {
    text: "Blocked",
    dot: "bg-red-500",
    cls: "bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border-red-200/80 dark:border-red-500/25",
  },
  pending: {
    text: "Not Recorded",
    dot: "bg-slate-400",
    cls: "bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/[0.1]",
  },
};

function StageGlyph({ status }: { status: StageStatus }) {
  if (status === "processing") return <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />;
  if (status === "completed") return <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />;
  if (status === "retried") return <RefreshCw className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
  if (status === "warning") return <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />;
  if (status === "blocked") return <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />;
  if (status === "failed") return <XCircle className="w-4 h-4 text-red-600 dark:text-red-400" />;
  return <Clock className="w-4 h-4 text-slate-400" />;
}

/**
 * Dedicated Slide-Over Request Lifecycle Inspection Drawer (Section 4D).
 * Organizes actual persisted gateway telemetry into a clean 8-stage vertical timeline
 * with transparent model-selection rationale and expandable developer metadata.
 */
export function RequestLifecycleDrawer({
  open,
  loading = false,
  trace,
  fallbackUsage = null,
  selectionEvent = null,
  sourcePlatformName,
  onClose,
}: RequestLifecycleDrawerProps) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({
    1: false,
    2: false,
    3: false,
    4: true,
    5: false,
    6: false,
    7: false,
    8: true,
  });
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const effectiveRequestId = trace?.requestId ?? fallbackUsage?.requestId ?? "";
  const effectiveCreatedAt = trace?.createdAt ?? fallbackUsage?.createdAt ?? null;
  const effectiveProvider = trace?.servingProvider ?? fallbackUsage?.servingProvider ?? "";
  const effectiveModel = trace?.resolvedModelId ?? fallbackUsage?.modelId ?? "";
  const effectiveStatus = trace?.status ?? fallbackUsage?.status ?? "succeeded";
  const effectiveInputTokens = trace?.inputTokens ?? fallbackUsage?.inputTokens ?? 0;
  const effectiveOutputTokens = trace?.outputTokens ?? fallbackUsage?.outputTokens ?? 0;
  const effectiveTotalTokens = trace?.totalTokens ?? fallbackUsage?.totalTokens ?? 0;
  const effectiveLatencyMs = trace?.latencyMs ?? fallbackUsage?.latencyMs ?? 0;
  const effectiveCostUsd = useMemo(() => {
    if (trace) {
      return resolveRecordCostUsd({
        servingProvider: trace.servingProvider,
        modelId: trace.resolvedModelId,
        inputTokens: trace.inputTokens,
        outputTokens: trace.outputTokens,
        estimatedCostUsd: trace.estimatedCostUsd,
      });
    }
    if (fallbackUsage) return resolveRecordCostUsd(fallbackUsage);
    return null;
  }, [trace, fallbackUsage]);

  const stages = useMemo<TimelineStage[]>(() => {
    const rd = trace?.routingDecision ?? null;
    const pa = rd?.promptAnalysis ?? null;
    const candidates = rd?.candidatesEvaluated ?? [];
    const eligible = candidates.filter((c) => c.eligible);
    const excluded = candidates.filter((c) => !c.eligible);
    const fallbacks = rd?.fallbackEvents ?? [];
    const cascades = rd?.cascadeEvents ?? [];
    const isFailed = effectiveStatus === "failed";
    const isBlocked = Boolean(
      trace?.errorKind &&
        ["policy_blocked", "auth_error", "budget_exceeded", "rate_limit"].includes(trace.errorKind)
    );
    const piiDetected = (pa?.detectedPiiCategories ?? []).length > 0;
    const hasRetryOrFallback =
      fallbacks.length > 0 || cascades.some((c) => c.escalated);
    const tsLabel = effectiveCreatedAt
      ? formatCompactDateTimeStamp(effectiveCreatedAt)
      : "Not recorded";
    const endpoint =
      trace?.endpoint ??
      (effectiveModel.toLowerCase().includes("embed")
        ? "/v1/embeddings"
        : "/v1/chat/completions");
    const authMode = trace?.authMode ?? fallbackUsage?.authMode ?? null;
    const tps =
      effectiveOutputTokens > 0 && effectiveLatencyMs > 0
        ? `${(effectiveOutputTokens / (effectiveLatencyMs / 1000)).toFixed(1)} tok/s`
        : "Not available";

    return [
      {
        stage: 1,
        title: "1. Request Received",
        status: effectiveRequestId ? "completed" : "pending",
        timestamp: tsLabel,
        summary: `${endpoint} from ${sourcePlatformName || trace?.applicationId || "Direct Console / SDK"} (${effectiveInputTokens.toLocaleString()} input tokens)`,
        icon: Inbox,
        details: [
          { label: "Request ID", value: effectiveRequestId || "Not available" },
          { label: "Received At", value: formatDateTimeStamp(effectiveCreatedAt, "Not available") },
          {
            label: "Source Platform",
            value: sourcePlatformName || trace?.applicationId || "Direct Console / SDK",
          },
          { label: "Endpoint", value: `${endpoint}${trace?.stream ? " (SSE Stream)" : " (JSON)"}` },
          { label: "Requested Model / Alias", value: trace?.requestedModel ?? rd?.requestedModelOrAlias ?? effectiveModel },
          { label: "Tenant Scope", value: trace?.tenantId ?? fallbackUsage?.tenantId ?? "Not available" },
        ],
      },
      {
        stage: 2,
        title: "2. Authentication & Authorization",
        status: isBlocked ? "blocked" : piiDetected ? "warning" : "completed",
        timestamp: tsLabel,
        summary: isBlocked
          ? `Request blocked (${trace?.errorKind})`
          : `${authMode === "api_key" || fallbackUsage?.apiKeyId ? "Virtual API Key verified" : "Firebase ID Token verified"} · Tenant isolation & rate limits passed`,
        icon: ShieldCheck,
        details: [
          {
            label: "Auth Method",
            value:
              authMode === "api_key" || fallbackUsage?.apiKeyId
                ? `Scoped Virtual Key (${trace?.apiKeyId ?? fallbackUsage?.apiKeyId ?? "verified"})`
                : `Firebase Auth (${trace?.actorUid ?? "verified"})`,
          },
          {
            label: "Authorization Result",
            value: isBlocked ? `Denied (${trace?.errorKind})` : "Authorized",
          },
          {
            label: "Data Sensitivity Scan",
            value: pa
              ? piiDetected
                ? `Sensitive PII detected (${pa.detectedPiiCategories.join(", ")})`
                : `${pa.dataSensitivity} (no PII flagged)`
              : "Not recorded on this trace",
          },
        ],
      },
      {
        stage: 3,
        title: "3. Input Analysis",
        status: pa || rd ? "completed" : "pending",
        timestamp: tsLabel,
        summary: pa
          ? `Intent: ${pa.intent.replace(/_/g, " ")} · Complexity: ${pa.complexityTier} (${pa.complexityScore}) · Domain: ${pa.domain.replace(/_/g, " ")}`
          : rd
            ? `Task category: ${rd.detectedTaskCategory.replace(/_/g, " ")} · Est. ${rd.estimatedInputTokens.toLocaleString()} tokens`
            : "Direct execution without prompt complexity classification.",
        icon: Brain,
        details: [
          {
            label: "Detected Intent",
            value: (pa?.intent ?? rd?.detectedTaskCategory ?? "Not recorded").replace(/_/g, " "),
          },
          {
            label: "Complexity Tier",
            value: pa ? `${pa.complexityTier} (score ${pa.complexityScore})` : "Not recorded",
          },
          {
            label: "Domain & Latency Target",
            value: pa
              ? `${pa.domain.replace(/_/g, " ")} · ${pa.latencyNeed.replace(/_/g, " ")}`
              : "Not recorded",
          },
          {
            label: "Required Capabilities",
            value: rd
              ? [
                  ...rd.requiredModalities,
                  ...(rd.requiresTools ? ["tools"] : []),
                  ...(rd.requiresStructuredOutputs ? ["structured_json"] : []),
                ].join(", ") || "text"
              : "text",
          },
          {
            label: "Estimated Context",
            value: rd
              ? `${rd.estimatedInputTokens.toLocaleString()} tokens${pa ? ` (${pa.promptLengthChars.toLocaleString()} chars)` : ""}`
              : `${effectiveInputTokens.toLocaleString()} measured input tokens`,
          },
        ],
      },
      {
        stage: 4,
        title: "4. Intelligent Model Selection",
        status: effectiveModel ? "completed" : "pending",
        timestamp: tsLabel,
        summary: rd
          ? `${rd.mode === "auto" ? `Auto (${(rd.strategy ?? "predictive").replace(/_/g, " ")} · ${rd.resolvedProfile})` : "Direct pin"} → ${effectiveProvider}/${effectiveModel}${candidates.length > 0 ? ` (${eligible.length}/${candidates.length} eligible)` : ""}`
          : `Selected ${effectiveProvider}/${effectiveModel}`,
        icon: GitFork,
        details: [
          { label: "Routing Mode", value: rd ? rd.mode.toUpperCase() : "Direct" },
          {
            label: "Routing Strategy",
            value: rd?.strategy ? rd.strategy.replace(/_/g, " ") : "Direct execution",
          },
          { label: "Routing Profile", value: rd?.resolvedProfile ?? "Not applicable" },
          { label: "Selected Model", value: `${effectiveProvider}/${effectiveModel}` },
          { label: "Routing Scope", value: rd?.routingScope?.replace(/_/g, " ") ?? "Single provider" },
          ...(rd?.matchedRuleName
            ? [{ label: "Matched Rule", value: rd.matchedRuleName }]
            : []),
          ...(selectionEvent && selectionEvent.savedUsd != null && selectionEvent.savedUsd > 0
            ? [
                {
                  label: "Verified Cost Savings",
                  value: `${formatUsdCost(selectionEvent.savedUsd)} (-${selectionEvent.savingsPct != null ? selectionEvent.savingsPct.toFixed(1) : "0.0"}%) vs ${selectionEvent.baselineModelKey}`,
                },
              ]
            : []),
        ],
        candidates:
          candidates.length > 0
            ? [
                ...eligible.sort((a, b) => (b.totalScore ?? 0) - (a.totalScore ?? 0)).slice(0, 5),
                ...excluded.slice(0, 3),
              ].map((c) => ({
                model: `${c.servingProvider}/${c.modelId}`,
                eligible: c.eligible,
                score: c.totalScore,
                circuitState: c.circuitState,
                reasons: c.exclusionReasons ?? [],
                isSelected:
                  c.servingProvider === effectiveProvider && c.modelId === effectiveModel,
              }))
            : undefined,
      },
      {
        stage: 5,
        title: "5. Token Optimization & Guardrails",
        status: piiDetected ? "warning" : "completed",
        timestamp: tsLabel,
        summary: `${effectiveInputTokens.toLocaleString()} input tokens validated · ${piiDetected ? "PII governance enforced" : "Pass-through payload preserved"}`,
        icon: Sliders,
        details: [
          { label: "Measured Input Tokens", value: effectiveInputTokens.toLocaleString() },
          {
            label: "Pre-Flight Estimate",
            value: rd?.estimatedInputTokens
              ? `${rd.estimatedInputTokens.toLocaleString()} tokens`
              : "Not recorded",
          },
          {
            label: "Payload Integrity",
            value: piiDetected
              ? `PII policy evaluated (${pa?.detectedPiiCategories.join(", ")})`
              : "Standard pass-through (zero prompt mutation)",
          },
        ],
      },
      {
        stage: 6,
        title: "6. Provider Dispatch",
        status: isFailed ? "failed" : hasRetryOrFallback ? "retried" : "completed",
        timestamp: tsLabel,
        durationLabel: trace?.ttftMs != null ? `TTFT ${Math.round(trace.ttftMs)} ms` : undefined,
        summary: isFailed
          ? `Upstream dispatch failed on ${effectiveProvider}/${effectiveModel}${trace?.errorKind ? ` (${trace.errorKind})` : ""}`
          : hasRetryOrFallback
            ? `Dispatched to ${effectiveProvider}/${effectiveModel} after ${fallbacks.length} failover(s) / ${cascades.filter((c) => c.escalated).length} cascade(s)`
            : `Dispatched to ${effectiveProvider} (${trace?.connectionId ?? fallbackUsage?.connectionId ?? "primary"})`,
        icon: Send,
        details: [
          { label: "Target Provider", value: effectiveProvider || "Not available" },
          { label: "Target Model", value: effectiveModel || "Not available" },
          {
            label: "Connection Hub ID",
            value: trace?.connectionId ?? fallbackUsage?.connectionId ?? "Primary healthy hub",
          },
          {
            label: "Time to First Token (TTFT)",
            value: trace?.ttftMs != null ? `${Math.round(trace.ttftMs)} ms` : "Not recorded",
          },
          ...(trace?.errorMessage ? [{ label: "Upstream Error", value: trace.errorMessage }] : []),
        ],
        events:
          fallbacks.length > 0 || cascades.length > 0
            ? [
                ...fallbacks.map((fb) => ({
                  label: `Failover (${fb.fallbackScope.replace(/_/g, " ")})`,
                  detail: `${fb.fromProvider}/${fb.fromModelId} → ${fb.toProvider}/${fb.toModelId} (${fb.errorKind}: ${fb.reason})`,
                  tone: "red" as const,
                })),
                ...cascades.map((ce) => ({
                  label: ce.escalated ? "Cascade Escalation" : "Cascade Quality Passed",
                  detail: `${ce.initialProvider}/${ce.initialModelId} (quality ${ce.qualityScore.toFixed(2)})${
                    ce.escalated && ce.escalatedToModelId
                      ? ` → ${ce.escalatedToProvider}/${ce.escalatedToModelId}`
                      : ""
                  }`,
                  tone: "amber" as const,
                })),
              ]
            : undefined,
      },
      {
        stage: 7,
        title: "7. Response Processing",
        status: isFailed ? "failed" : "completed",
        timestamp: tsLabel,
        summary: isFailed
          ? `Upstream returned error (${trace?.errorKind ?? "request_failed"})`
          : `Normalized ${effectiveOutputTokens.toLocaleString()} output tokens (${tps})`,
        icon: Cpu,
        details: [
          { label: "Output Tokens", value: effectiveOutputTokens.toLocaleString() },
          { label: "Output Throughput", value: tps },
          {
            label: "Delivery Format",
            value: trace?.stream ? "Server-Sent Events (SSE)" : "Normalized OpenAI JSON",
          },
        ],
      },
      {
        stage: 8,
        title: "8. Request Completion & Metering",
        status: isFailed ? "failed" : "completed",
        timestamp: tsLabel,
        durationLabel: `${Math.round(effectiveLatencyMs)} ms total`,
        summary: `${effectiveStatus.toUpperCase()} · ${effectiveTotalTokens.toLocaleString()} total tokens · ${formatUsdCost(effectiveCostUsd)} · ${Math.round(effectiveLatencyMs)} ms`,
        icon: Sparkles,
        details: [
          { label: "Final Status", value: effectiveStatus.toUpperCase() },
          { label: "Total Latency", value: `${Math.round(effectiveLatencyMs)} ms` },
          {
            label: "Token Accounting",
            value: `${effectiveInputTokens.toLocaleString()} in + ${effectiveOutputTokens.toLocaleString()} out = ${effectiveTotalTokens.toLocaleString()} total`,
          },
          { label: "Cost", value: formatUsdCost(effectiveCostUsd) },
          { label: "Persisted At", value: formatDateTimeStamp(effectiveCreatedAt, "Not available") },
        ],
      },
    ];
  }, [
    trace,
    fallbackUsage,
    selectionEvent,
    sourcePlatformName,
    effectiveRequestId,
    effectiveCreatedAt,
    effectiveProvider,
    effectiveModel,
    effectiveStatus,
    effectiveInputTokens,
    effectiveOutputTokens,
    effectiveTotalTokens,
    effectiveLatencyMs,
    effectiveCostUsd,
  ]);

  if (!open) return null;

  const allExpanded = Object.values(expanded).every(Boolean);

  function copyRequestId() {
    if (!effectiveRequestId || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(effectiveRequestId);
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1600);
  }

  const rd = trace?.routingDecision ?? null;
  const rationaleText =
    selectionEvent?.modelReason ||
    (rd
      ? rd.mode === "auto"
        ? `RouteLLM evaluated ${rd.candidatesEvaluated.length} candidate model(s) under the "${(rd.strategy ?? "predictive").replace(/_/g, " ")}" strategy and "${rd.resolvedProfile}" profile for ${rd.detectedTaskCategory.replace(/_/g, " ")}, selecting ${effectiveProvider}/${effectiveModel}.`
        : `Caller explicitly specified ${effectiveProvider}/${effectiveModel} in Direct mode; the gateway enforced authentication, load balancing, protocol normalization, and metering.`
      : `Executed on ${effectiveProvider}/${effectiveModel} via the RouteLLM Unified Gateway.`);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 dark:bg-black/70 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Request Lifecycle Inspection"
    >
      <div
        className="w-full max-w-2xl h-full bg-white dark:bg-[#0B0F1A] border-l border-slate-200 dark:border-white/[0.1] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="px-6 py-5 border-b border-slate-200 dark:border-white/[0.08] flex items-start justify-between gap-4 shrink-0 bg-slate-50/70 dark:bg-white/[0.02]">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400 font-semibold">
                Request Lifecycle
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                  effectiveStatus === "succeeded"
                    ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/25"
                    : "bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/25"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    effectiveStatus === "succeeded" ? "bg-emerald-500" : "bg-red-500"
                  }`}
                />
                {effectiveStatus === "succeeded" ? "Succeeded" : "Failed"}
              </span>
            </div>

            <h2 className="font-display text-xl font-semibold text-slate-950 dark:text-white truncate">
              {effectiveProvider}/{effectiveModel}
            </h2>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-500 dark:text-slate-400">
              <span>{formatDateTimeStamp(effectiveCreatedAt)}</span>
              {effectiveRequestId && (
                <button
                  type="button"
                  onClick={copyRequestId}
                  className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition"
                  title="Copy full Request ID"
                >
                  <span>ID: {effectiveRequestId}</span>
                  {copiedId ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close request inspector"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.08] transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2.5 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              Loading persisted 8-stage execution trace...
            </div>
          ) : (
            <>
              {/* Key Request Metrics Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Source</p>
                  <p className="text-sm font-semibold text-slate-950 dark:text-white truncate mt-1">
                    {sourcePlatformName || trace?.applicationId || "Console / SDK"}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Latency</p>
                  <p className="text-sm font-mono font-semibold text-slate-950 dark:text-white mt-1 tabular-nums">
                    {Math.round(effectiveLatencyMs)} ms
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Tokens</p>
                  <p className="text-sm font-mono font-semibold text-slate-950 dark:text-white mt-1 tabular-nums">
                    {effectiveTotalTokens.toLocaleString()}
                    <span className="block text-[11px] font-normal text-slate-500">
                      {effectiveInputTokens.toLocaleString()} in / {effectiveOutputTokens.toLocaleString()} out
                    </span>
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Cost</p>
                  <p className="text-sm font-mono font-semibold text-slate-950 dark:text-white mt-1 tabular-nums">
                    {formatUsdCost(effectiveCostUsd)}
                  </p>
                </div>
              </div>

              {/* Model Selection Explanation Box */}
              <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-blue-500/[0.08] border border-blue-200/80 dark:border-blue-400/20 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                    Model Selection Rationale
                  </span>
                  {selectionEvent &&
                    selectionEvent.savedUsd != null &&
                    selectionEvent.savedUsd > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-xs font-mono font-semibold">
                        Saved {formatUsdCost(selectionEvent.savedUsd)} (-{selectionEvent.savingsPct != null ? selectionEvent.savingsPct.toFixed(1) : "0.0"}%)
                      </span>
                    )}
                </div>
                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  {rationaleText}
                </p>
              </div>

              {/* 8-Stage Clean Vertical Timeline */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
                    Execution Timeline (8 Stages)
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !allExpanded;
                      setExpanded({
                        1: next,
                        2: next,
                        3: next,
                        4: next,
                        5: next,
                        6: next,
                        7: next,
                        8: next,
                      });
                    }}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {allExpanded ? "Collapse all details" : "Expand all details"}
                  </button>
                </div>

                <div className="relative pl-6 space-y-3 before:content-[''] before:absolute before:left-[11px] before:top-3 before:bottom-3 before:w-px before:bg-slate-200 dark:before:bg-white/[0.1]">
                  {stages.map((st) => {
                    const isOpen = Boolean(expanded[st.stage]);
                    const style = STATUS_BADGE[st.status];
                    const Icon = st.icon;
                    return (
                      <div key={st.stage} className="relative">
                        {/* Vertical Timeline Node Marker */}
                        <span
                          className={`absolute -left-6 top-4 w-[22px] h-[22px] rounded-full bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-white/[0.15] flex items-center justify-center`}
                        >
                          <span className={`w-2.5 h-2.5 rounded-full ${style.dot}`} />
                        </span>

                        <div className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-white/[0.02] overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              setExpanded((prev) => ({ ...prev, [st.stage]: !prev[st.stage] }))
                            }
                            className="w-full px-4 py-3.5 text-left flex items-start justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-white/[0.03] transition"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                                <span className="text-sm font-semibold text-slate-950 dark:text-white">
                                  {st.title}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium ${style.cls}`}
                                >
                                  <StageGlyph status={st.status} />
                                  {style.text}
                                </span>
                                {st.durationLabel && (
                                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                    {st.durationLabel}
                                  </span>
                                )}
                              </div>
                              <p className="text-sm text-slate-600 dark:text-slate-300">
                                {st.summary}
                              </p>
                            </div>

                            <span className="text-slate-400 mt-1 shrink-0">
                              {isOpen ? (
                                <ChevronDown className="w-4 h-4" />
                              ) : (
                                <ChevronRight className="w-4 h-4" />
                              )}
                            </span>
                          </button>

                          {isOpen && (
                            <div className="px-4 pb-4 pt-3 border-t border-slate-100 dark:border-white/[0.06] bg-slate-50/60 dark:bg-white/[0.015] space-y-3">
                              <dl className="grid sm:grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                                {st.details.map((d) => (
                                  <div key={d.label} className="min-w-0">
                                    <dt className="text-slate-500 dark:text-slate-400 font-medium">
                                      {d.label}
                                    </dt>
                                    <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5 break-words">
                                      {d.value}
                                    </dd>
                                  </div>
                                ))}
                              </dl>

                              {st.candidates && st.candidates.length > 0 && (
                                <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.06] space-y-1.5">
                                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                    Evaluated Model Candidates
                                  </p>
                                  <div className="space-y-1.5">
                                    {st.candidates.map((c) => (
                                      <div
                                        key={`${st.stage}-${c.model}`}
                                        className={`px-3 py-2 rounded-lg border text-xs font-mono flex flex-wrap items-center justify-between gap-2 ${
                                          c.isSelected
                                            ? "bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200"
                                            : "bg-white dark:bg-white/[0.03] border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-300"
                                        }`}
                                      >
                                        <span className="font-semibold">
                                          {c.model}
                                          {c.isSelected ? " (Selected)" : ""}
                                        </span>
                                        <span className="text-slate-500 dark:text-slate-400">
                                          {c.eligible
                                            ? `${c.score != null ? `score ${c.score.toFixed(3)} · ` : ""}${c.circuitState}`
                                            : `excluded: ${c.reasons.join(", ").replace(/_/g, " ")}`}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {st.events && st.events.length > 0 && (
                                <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.06] space-y-1.5">
                                  {st.events.map((ev, idx) => (
                                    <div
                                      key={`${st.stage}-ev-${idx}`}
                                      className={`px-3 py-2 rounded-lg border text-xs ${
                                        ev.tone === "red"
                                          ? "bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/25 text-red-800 dark:text-red-200"
                                          : "bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/25 text-amber-900 dark:text-amber-200"
                                      }`}
                                    >
                                      <span className="font-semibold">{ev.label}: </span>
                                      <span className="font-mono">{ev.detail}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
