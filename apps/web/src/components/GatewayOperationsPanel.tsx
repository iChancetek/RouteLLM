"use client";

import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Database,
  GitFork,
  Layers,
  Scale,
  Server,
  ShieldCheck,
  Shuffle,
  Zap,
} from "lucide-react";
import {
  GatewayOperationsSnapshot,
  GatewaySubsystemId,
  LoadBalancerEndpointMetric,
} from "@/lib/gateway-operations";
import { formatUsdCost } from "@/lib/live-telemetry";

interface GatewayOperationsPanelProps {
  snapshot: GatewayOperationsSnapshot;
  compact?: boolean;
  onInspectSubsystem: (id: GatewaySubsystemId) => void;
  onInspectEndpoint?: (ep: LoadBalancerEndpointMetric) => void;
  onInspectRequestId?: (requestId: string) => void;
  onNavigate?: (sectionId: string) => void;
}

const POOL_STATE_BADGE: Record<
  LoadBalancerEndpointMetric["poolState"],
  { label: string; cls: string; dot: string }
> = {
  serving: {
    label: "SERVING LOAD",
    cls: "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300",
    dot: "bg-emerald-500",
  },
  standby: {
    label: "HEALTHY · STANDBY",
    cls: "bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-400/35 text-blue-700 dark:text-blue-300",
    dot: "bg-blue-500",
  },
  degraded: {
    label: "DEGRADED",
    cls: "bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-400/35 text-amber-800 dark:text-amber-300",
    dot: "bg-amber-500",
  },
  bypassed: {
    label: "BYPASSED (UNHEALTHY)",
    cls: "bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-400/35 text-rose-700 dark:text-rose-300",
    dot: "bg-rose-500",
  },
  disabled: {
    label: "DISABLED",
    cls: "bg-slate-100 dark:bg-white/[0.06] border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-400",
    dot: "bg-slate-400",
  },
};

/**
 * Live AI Gateway Control Plane & Load Balancer Operations Panel:
 * Visually surfaces every active gateway engine — Load Balancer pool & distribution,
 * Circuit Breakers & failover, Routing Strategy Engine, Unified API Translator,
 * Auth/Rate/Budget Guardrails, Semantic Cache, and the live step-by-step Action Tape.
 */
export function GatewayOperationsPanel({
  snapshot,
  compact = false,
  onInspectSubsystem,
  onInspectEndpoint,
  onInspectRequestId,
  onNavigate,
}: GatewayOperationsPanelProps) {
  const { loadBalancer: lb, circuitBreaker: cb, routingEngine: rt, protocolTranslation: pt, guardrails: gr, semanticCache: sc } =
    snapshot;

  const subsystemCards: Array<{
    id: GatewaySubsystemId;
    title: string;
    metric: string;
    detail: string;
    status: string;
    statusTone: "emerald" | "blue" | "amber" | "rose";
    icon: React.ComponentType<{ className?: string }>;
    barColor: string;
  }> = [
      {
        id: "load_balancer",
        title: "Load Balancer Pool",
        metric: `${lb.activeEndpointsCount}/${lb.totalEndpointsCount} active`,
        detail: `${lb.requestsLast60m} req/hr · P50 ${lb.p50LatencyMs != null ? `${lb.p50LatencyMs} ms` : "—"} · P95 ${lb.p95LatencyMs != null ? `${lb.p95LatencyMs} ms` : "—"}`,
        status: lb.enabled ? "ROUND-ROBIN ON" : "PRIORITY ORDER",
        statusTone: lb.activeEndpointsCount > 0 ? "emerald" : "rose",
        icon: Scale,
        barColor: "from-blue-600 to-cyan-500",
      },
      {
        id: "circuit_breakers",
        title: "Circuit Breakers & Failover",
        metric: `${cb.healthyCircuits} ok · ${cb.openCircuits} open`,
        detail: `${cb.failoverRecoveries} failovers · ${cb.cascadeEscalations} cascades · ${cb.bypassedEndpointsCount} hub bypassed`,
        status: cb.openCircuits > 0 || cb.bypassedEndpointsCount > 0 ? "PROTECTING" : "ALL CLOSED",
        statusTone: cb.openCircuits > 0 || cb.bypassedEndpointsCount > 0 ? "amber" : "emerald",
        icon: ShieldCheck,
        barColor: "from-red-600 to-rose-500",
      },
      {
        id: "routing_engine",
        title: "Intelligent Router Engine",
        metric: `${rt.autoSharePct}% Auto`,
        detail: `${rt.autoCount} auto · ${rt.directCount} direct · avg ${rt.avgCandidatesScored} cands · ${rt.activePoliciesCount} policies`,
        status: rt.privacyLockEnabled ? "PRIVACY LOCK ON" : "SCORING LIVE",
        statusTone: "blue",
        icon: GitFork,
        barColor: "from-yellow-500 to-amber-500",
      },
      {
        id: "protocol_translation",
        title: "Unified API Translator",
        metric: `${pt.chatCount} chat · ${pt.responsesCount} resp`,
        detail: `${pt.embeddingsCount} embed · ${pt.streamingCount} SSE · ${pt.maxCompletionTokenAdaptations} param rewrites`,
        status: "OPENAI ↔ MULTI",
        statusTone: "blue",
        icon: Shuffle,
        barColor: "from-indigo-600 to-blue-500",
      },
      {
        id: "guardrails",
        title: "Auth, Rate Limits & Budgets",
        metric: `${gr.apiKeyAuthCount} key · ${gr.firebaseAuthCount} web`,
        detail: `${gr.activeVirtualKeysCount} keys · ${gr.maxRpmCap ? `up to ${gr.maxRpmCap} RPM` : "default RPM"} · ${gr.rateLimitedOrBlockedCount} blocked`,
        status: gr.rateLimitedOrBlockedCount > 0 ? "ENFORCED" : "ALL VERIFIED",
        statusTone: gr.rateLimitedOrBlockedCount > 0 ? "amber" : "emerald",
        icon: Zap,
        barColor: "from-emerald-600 to-teal-500",
      },
      {
        id: "semantic_cache",
        title: "Semantic Cache & Speed",
        metric: sc.hitRatePct != null ? `${sc.hitRatePct}% hit rate` : `${sc.entriesCount} cached`,
        detail: `${sc.cacheHits} hits · ${sc.cacheMisses} misses · TTFT ${lb.avgTtftMs != null ? `${lb.avgTtftMs} ms` : "—"}`,
        status: sc.entriesCount > 0 ? "VECTOR ACTIVE" : "STANDBY",
        statusTone: sc.entriesCount > 0 ? "emerald" : "blue",
        icon: Database,
        barColor: "from-violet-600 to-fuchsia-500",
      },
    ];

  const toneBadge = {
    emerald:
      "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30 text-emerald-700 dark:text-emerald-300",
    blue: "bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-400/30 text-blue-700 dark:text-blue-300",
    amber:
      "bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-400/30 text-amber-800 dark:text-amber-300",
    rose: "bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-400/30 text-rose-700 dark:text-rose-300",
  };

  return (
    <div className="space-y-5">
      {/* Section Heading */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-2">
        <div>
          <p className="text-xs font-mono uppercase tracking-[0.14em] text-blue-600 dark:text-cyan-400 font-semibold flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5" />
            Live AI Gateway Runtime Engines
          </p>
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-slate-950 dark:text-white mt-0.5">
            Load Balancer, Circuit Breakers &amp; Gateway Telemetry
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Real-time visibility into everything RouteLLM executes between your applications and AI
            providers. Click any engine or endpoint card to inspect deeper.
          </p>
        </div>
        {onNavigate && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate("routing-policies")}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
            >
              Tune Load Balancer <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate("providers")}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
            >
              Manage Endpoints <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 6 Clickable Gateway Subsystem Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
        {subsystemCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => onInspectSubsystem(card.id)}
              className="future-card future-card-interactive rounded-2xl p-4 text-left space-y-2.5 group"
            >
              <div className={`absolute top-0 inset-x-0 h-1 bg-gradient-to-r ${card.barColor}`} />
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                  </div>
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {card.title}
                  </span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-semibold shrink-0 ${toneBadge[card.statusTone]}`}
                >
                  {card.status}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <p className="font-display text-2xl font-bold text-slate-950 dark:text-white tabular-nums">
                  {card.metric}
                </p>
                <span className="text-[11px] font-semibold text-blue-600 dark:text-cyan-300 opacity-75 group-hover:opacity-100 inline-flex items-center gap-0.5 transition">
                  Inspect <ArrowUpRight className="w-3 h-3" />
                </span>
              </div>

              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                {card.detail}
              </p>
            </button>
          );
        })}
      </div>

      {/* Live Load Balancer Pool & Endpoint Distribution Visualizer */}
      <div className="future-glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
              Live Load Balancer Endpoint Pool ({lb.activeEndpointsCount} Active ·{" "}
              {lb.bypassedEndpointsCount} Bypassed)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Strategy: <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{lb.algorithm}</span>{" "}
              · Throughput: <span className="font-mono">{lb.requestsLast5m} req (5m)</span> /{" "}
              <span className="font-mono">{lb.requestsLast60m} req (1h)</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onInspectSubsystem("load_balancer")}
            className="text-xs font-semibold text-blue-600 dark:text-cyan-300 hover:underline inline-flex items-center gap-1"
          >
            Full Pool Deep Dive <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Segmented Load Share Bar */}
        {lb.endpoints.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>Live Traffic Load Distribution Across Provider Connections</span>
              <span>
                {snapshot.totalRequests > 0
                  ? `${snapshot.totalRequests.toLocaleString()} routed calls`
                  : "Pool armed · awaiting traffic"}
              </span>
            </div>
            <div className="h-3.5 w-full rounded-full bg-slate-100 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.08] overflow-hidden flex">
              {lb.endpoints.some((e) => e.loadSharePct > 0) ? (
                lb.endpoints
                  .filter((e) => e.loadSharePct > 0)
                  .map((ep) => (
                    <div
                      key={`lb-bar-${ep.connectionId}`}
                      style={{ width: `${Math.max(4, ep.loadSharePct)}%`, backgroundColor: ep.color }}
                      title={`${ep.name} (${ep.connectionId}): ${ep.loadSharePct}% (${ep.requests} req)`}
                      className="h-full transition-all duration-500"
                    />
                  ))
              ) : (
                <div className="h-full w-full bg-gradient-to-r from-blue-500/30 via-cyan-400/30 to-emerald-400/30" />
              )}
            </div>
          </div>
        )}

        {/* Per-Endpoint Load Balancer Cards */}
        {lb.endpoints.length === 0 ? (
          <p className="text-xs text-slate-500">
            No provider endpoints connected yet. Connect one or more providers to activate the load
            balancer pool.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
            {lb.endpoints.map((ep) => {
              const badge = POOL_STATE_BADGE[ep.poolState];
              return (
                <button
                  key={`lb-card-${ep.connectionId}`}
                  type="button"
                  onClick={() =>
                    onInspectEndpoint
                      ? onInspectEndpoint(ep)
                      : onInspectSubsystem("load_balancer")
                  }
                  className={`text-left p-4 rounded-xl border transition space-y-2.5 group cursor-pointer ${ep.poolState === "bypassed"
                      ? "bg-rose-50/40 dark:bg-rose-500/[0.05] border-rose-200 dark:border-rose-500/30 hover:border-rose-400"
                      : "bg-white/80 dark:bg-obsidian-950/70 border-slate-200 dark:border-white/[0.09] hover:border-blue-500 dark:hover:border-cyan-400/60"
                    }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-950 dark:text-white truncate flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: ep.color }}
                        />
                        {ep.name}
                        <span className="text-[11px] font-mono font-normal text-slate-500">
                          ({ep.servingProvider})
                        </span>
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {ep.connectionId} · P{ep.priority} · weight {ep.weightPct}%
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-semibold inline-flex items-center gap-1 shrink-0 ${badge.cls}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
                      {badge.label}
                    </span>
                  </div>

                  {/* Per-endpoint load share progress bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-slate-600 dark:text-slate-300 font-semibold">
                        Load Share: {ep.loadSharePct}% ({ep.requests} req)
                      </span>
                      <span className="text-slate-500">
                        {ep.avgLatencyMs != null ? `${ep.avgLatencyMs} ms` : "—"}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        style={{
                          width: `${ep.loadSharePct}%`,
                          backgroundColor: ep.poolState === "bypassed" ? "#dc2626" : ep.color,
                        }}
                        className="h-full rounded-full transition-all duration-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono pt-1">
                    <div>
                      <span className="block text-[10px] text-slate-500">Success</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {ep.successRatePct != null ? `${ep.successRatePct}%` : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-slate-500">Tokens</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {ep.totalTokens.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-slate-500">Est. Cost</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {formatUsdCost(ep.costUsd)}
                      </span>
                    </div>
                  </div>

                  {ep.lastError && ep.poolState === "bypassed" && (
                    <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5 line-clamp-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>Bypassed: {ep.lastError}</span>
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Gateway Action Tape ("What the Gateway Just Did") */}
      {!compact && (
        <div className="future-glass rounded-2xl p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
                Live Gateway Action Tape — Step-by-Step Operations ({snapshot.recentActions.length})
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Every request shows the exact pipeline actions RouteLLM performed (Auth → Analysis →
                Router → Load Balancer Target → Protocol Translation → Metering). Click any row to
                inspect its full trace.
              </p>
            </div>
          </div>

          {snapshot.recentActions.length === 0 ? (
            <p className="text-xs text-slate-500">
              Send a request from any connected application or the Gateway Console below to watch
              live gateway operations stream here.
            </p>
          ) : (
            <div className="space-y-2">
              {snapshot.recentActions.slice(0, 8).map((act) => (
                <button
                  key={`tape-${act.requestId}`}
                  type="button"
                  onClick={() => onInspectRequestId?.(act.requestId)}
                  className="w-full text-left p-3 rounded-xl bg-white/85 dark:bg-obsidian-950/75 hover:bg-blue-50/60 dark:hover:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] hover:border-blue-400 dark:hover:border-cyan-400/50 transition space-y-2 cursor-pointer"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {act.status === "succeeded" ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                      )}
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        {new Date(act.createdAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </span>
                      <span className="font-semibold text-slate-950 dark:text-white">
                        {act.sourceLabel}
                      </span>
                      <ArrowRight className="w-3 h-3 text-slate-400" />
                      <span className="font-mono font-semibold text-blue-700 dark:text-cyan-300">
                        {act.modelKey}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 text-[11px] font-mono">
                      <span className="text-slate-600 dark:text-slate-300">
                        {act.totalTokens.toLocaleString()} tok
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {formatUsdCost(act.costUsd)}
                      </span>
                      <span className="font-bold text-indigo-700 dark:text-cyan-300">
                        {Math.round(act.latencyMs)} ms
                      </span>
                    </div>
                  </div>

                  {/* Pipeline Operations Action Chips */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/12 border border-emerald-200 dark:border-emerald-400/25 text-emerald-700 dark:text-emerald-300">
                      AUTH: {act.authBadge}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-500/12 border border-sky-200 dark:border-sky-400/25 text-sky-700 dark:text-sky-300">
                      ANALYZE: {act.analysisBadge}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/12 border border-amber-200 dark:border-amber-400/25 text-amber-800 dark:text-amber-300">
                      ROUTE: {act.routingBadge}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/12 border border-indigo-200 dark:border-indigo-400/25 text-indigo-700 dark:text-indigo-300">
                      LB: {act.loadBalancerTarget}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300">
                      API: {act.endpoint}
                      {act.stream ? " (SSE)" : ""}
                    </span>
                    {act.protocolNote && (
                      <span className="px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-500/12 border border-violet-200 dark:border-violet-400/25 text-violet-700 dark:text-violet-300 inline-flex items-center gap-1">
                        <Cpu className="w-3 h-3" />
                        {act.protocolNote}
                      </span>
                    )}
                    {act.hadFailover && (
                      <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-400/30 text-rose-700 dark:text-rose-300 font-semibold">
                        AUTO-FAILOVER RECOVERED
                      </span>
                    )}
                    {act.hadCascade && (
                      <span className="px-2 py-0.5 rounded-md bg-yellow-50 dark:bg-yellow-500/15 border border-yellow-300 dark:border-yellow-400/30 text-yellow-800 dark:text-yellow-300 font-semibold">
                        CASCADE ESCALATED
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

