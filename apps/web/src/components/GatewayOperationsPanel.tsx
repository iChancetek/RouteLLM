"use client";

import React, { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Cpu,
  Database,
  GitFork,
  Layers,
  PieChart,
  Scale,
  Server,
  ShieldCheck,
  Shuffle,
  Zap,
} from "lucide-react";
import {
  InteractiveBarChart,
  InteractiveDonutChart,
} from "@/components/charts/TelemetryCharts";
import {
  GatewayActiveModelMetric,
  GatewayOperationsSnapshot,
  GatewaySubsystemId,
  LoadBalancerEndpointMetric,
  getVibrantGatewayColor,
} from "@/lib/gateway-operations";
import { ChartDatum, formatUsdCost } from "@/lib/live-telemetry";

interface GatewayOperationsPanelProps {
  snapshot: GatewayOperationsSnapshot;
  compact?: boolean;
  onInspectSubsystem: (id: GatewaySubsystemId) => void;
  onInspectEndpoint?: (ep: LoadBalancerEndpointMetric) => void;
  onInspectModel?: (model: GatewayActiveModelMetric) => void;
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
  onInspectModel,
  onInspectRequestId,
  onNavigate,
}: GatewayOperationsPanelProps) {
  const { loadBalancer: lb, circuitBreaker: cb, routingEngine: rt, protocolTranslation: pt, guardrails: gr, semanticCache: sc } =
    snapshot;
  const [modelFilter, setModelFilter] = useState<"all" | "auto" | "direct" | "embeddings">("all");
  const [pieLens, setPieLens] = useState<"endpoints" | "models" | "routing" | "apis">("models");
  const [barLens, setBarLens] = useState<"model_load" | "model_latency" | "model_tokens" | "lb_hubs">(
    "model_load"
  );

  const activeModelByKey = useMemo(
    () => new Map(snapshot.activeModels.map((m) => [m.modelKey, m])),
    [snapshot.activeModels]
  );

  const endpointById = useMemo(
    () => new Map(lb.endpoints.map((ep) => [ep.connectionId, ep])),
    [lb.endpoints]
  );

  // Live Interactive Pie / Donut Chart Dataset (4 Real-Time Lenses)
  const pieChartConfig = useMemo((): {
    title: string;
    centerLabel: string;
    data: ChartDatum[];
    onClick: (item: ChartDatum) => void;
  } => {
    if (pieLens === "endpoints") {
      const data: ChartDatum[] = lb.endpoints
        .filter((e) => e.requests > 0 || lb.endpoints.length <= 4)
        .map((e, idx) => {
          const pal = getVibrantGatewayColor(idx);
          const isByp = e.poolState === "bypassed";
          return {
            id: e.connectionId,
            label: `${e.name} (${e.connectionId.slice(0, 8)})`,
            sublabel: `${e.poolState.toUpperCase()} · ${e.activeModelStats.length} models · P${e.priority}`,
            value: e.requests,
            requests: e.requests,
            totalTokens: e.totalTokens,
            costUsd: e.costUsd,
            avgLatencyMs: e.avgLatencyMs,
            color: isByp ? "#f43f5e" : pal.hex,
            gradientTo: isByp ? "#fb7185" : pal.to,
            depthColor: isByp ? "#be123c" : pal.depth,
          };
        })
        .filter((d) => d.value > 0);
      return {
        title: "Load Balancer Endpoint Share",
        centerLabel: "Routed",
        data,
        onClick: (item) => {
          const ep = endpointById.get(item.id);
          if (ep && onInspectEndpoint) onInspectEndpoint(ep);
          else onInspectSubsystem("load_balancer");
        },
      };
    }

    if (pieLens === "routing") {
      const entries = Object.entries(rt.strategyCounts);
      const data: ChartDatum[] =
        entries.length > 0
          ? entries.map(([strat, count], idx) => {
              const pal = getVibrantGatewayColor(idx);
              return {
                id: strat,
                label: strat.replace(/_/g, " ").toUpperCase(),
                sublabel: `${count} routed decision${count === 1 ? "" : "s"}`,
                value: count,
                requests: count,
                color: pal.hex,
                gradientTo: pal.to,
                depthColor: pal.depth,
              };
            })
          : [
              ...(rt.autoCount > 0
                ? [
                    {
                      id: "auto",
                      label: "Auto Intelligent Mode",
                      value: rt.autoCount,
                      color: "#f59e0b",
                      gradientTo: "#fbbf24",
                      depthColor: "#b45309",
                    },
                  ]
                : []),
              ...(rt.directCount > 0
                ? [
                    {
                      id: "direct",
                      label: "Direct Model Mode",
                      value: rt.directCount,
                      color: "#2563eb",
                      gradientTo: "#60a5fa",
                      depthColor: "#1d4ed8",
                    },
                  ]
                : []),
            ];
      return {
        title: "Intelligent Routing Strategy Mix",
        centerLabel: "Decisions",
        data,
        onClick: () => onInspectSubsystem("routing_engine"),
      };
    }

    if (pieLens === "apis") {
      const data: ChartDatum[] = pt.endpointBreakdown.map((ep, idx) => {
        const pal = getVibrantGatewayColor(idx);
        return {
          id: ep.endpoint,
          label: ep.endpoint,
          sublabel: `${ep.pct}% of gateway calls`,
          value: ep.count,
          requests: ep.count,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
        };
      });
      return {
        title: "Unified Gateway API Traffic Split",
        centerLabel: "API Calls",
        data,
        onClick: () => onInspectSubsystem("protocol_translation"),
      };
    }

    // Default: "models" — Live Active Models Share
    const data: ChartDatum[] = snapshot.activeModels.slice(0, 8).map((m, idx) => {
      const pal = getVibrantGatewayColor(idx);
      return {
        id: m.modelKey,
        label: m.modelId,
        sublabel: `${m.servingProvider} · ${m.routingMode.toUpperCase()} · ${formatUsdCost(m.costUsd)}`,
        value: m.requests,
        requests: m.requests,
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        totalTokens: m.totalTokens,
        costUsd: m.costUsd,
        avgLatencyMs: m.avgLatencyMs,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });
    return {
      title: "Real-Time Active Models Share",
      centerLabel: "Calls",
      data,
      onClick: (item) => {
        const mod = activeModelByKey.get(item.id);
        if (mod && onInspectModel) onInspectModel(mod);
        else onInspectSubsystem("load_balancer");
      },
    };
  }, [
    pieLens,
    lb.endpoints,
    rt.strategyCounts,
    rt.autoCount,
    rt.directCount,
    pt.endpointBreakdown,
    snapshot.activeModels,
    endpointById,
    activeModelByKey,
    onInspectEndpoint,
    onInspectModel,
    onInspectSubsystem,
  ]);

  // Live Interactive 3D Bar Chart Dataset (4 Real-Time Lenses)
  const barChartConfig = useMemo((): {
    title: string;
    unit: string;
    data: ChartDatum[];
    onClick: (item: ChartDatum) => void;
  } => {
    if (barLens === "lb_hubs") {
      const data: ChartDatum[] = lb.endpoints.map((ep, idx) => {
        const pal = getVibrantGatewayColor(idx);
        const isByp = ep.poolState === "bypassed";
        return {
          id: ep.connectionId,
          label: `${ep.name} (${ep.connectionId.slice(0, 8)})`,
          sublabel: `${ep.poolState.toUpperCase()} · ${ep.activeModelStats.length} models · weight ${ep.weightPct}%`,
          value: ep.requests,
          requests: ep.requests,
          totalTokens: ep.totalTokens,
          costUsd: ep.costUsd,
          avgLatencyMs: ep.avgLatencyMs,
          color: isByp ? "#f43f5e" : pal.hex,
          gradientTo: isByp ? "#fb7185" : pal.to,
          depthColor: isByp ? "#be123c" : pal.depth,
        };
      });
      return {
        title: "Load Balancer Hubs — Routed Volume",
        unit: "req",
        data,
        onClick: (item) => {
          const ep = endpointById.get(item.id);
          if (ep && onInspectEndpoint) onInspectEndpoint(ep);
          else onInspectSubsystem("load_balancer");
        },
      };
    }

    if (barLens === "model_latency") {
      const data: ChartDatum[] = [...snapshot.activeModels]
        .filter((m) => m.avgLatencyMs != null)
        .sort((a, b) => (b.avgLatencyMs ?? 0) - (a.avgLatencyMs ?? 0))
        .slice(0, 8)
        .map((m, idx) => {
          const pal = getVibrantGatewayColor(idx);
          return {
            id: m.modelKey,
            label: m.modelId,
            sublabel: `${m.servingProvider} · ${m.requests} req · ${m.successRatePct}% ok`,
            value: m.avgLatencyMs ?? 0,
            requests: m.requests,
            inputTokens: m.inputTokens,
            outputTokens: m.outputTokens,
            totalTokens: m.totalTokens,
            costUsd: m.costUsd,
            avgLatencyMs: m.avgLatencyMs,
            color: pal.hex,
            gradientTo: pal.to,
            depthColor: pal.depth,
          };
        });
      return {
        title: "Active Model Latency Comparison",
        unit: "ms",
        data,
        onClick: (item) => {
          const mod = activeModelByKey.get(item.id);
          if (mod && onInspectModel) onInspectModel(mod);
          else onInspectSubsystem("load_balancer");
        },
      };
    }

    if (barLens === "model_tokens") {
      const data: ChartDatum[] = [...snapshot.activeModels]
        .sort((a, b) => b.totalTokens - a.totalTokens)
        .slice(0, 8)
        .map((m, idx) => {
          const pal = getVibrantGatewayColor(idx);
          return {
            id: m.modelKey,
            label: m.modelId,
            sublabel: `${m.inputTokens.toLocaleString()} in / ${m.outputTokens.toLocaleString()} out · ${formatUsdCost(m.costUsd)}`,
            value: m.totalTokens,
            requests: m.requests,
            inputTokens: m.inputTokens,
            outputTokens: m.outputTokens,
            totalTokens: m.totalTokens,
            costUsd: m.costUsd,
            avgLatencyMs: m.avgLatencyMs,
            color: pal.hex,
            gradientTo: pal.to,
            depthColor: pal.depth,
          };
        });
      return {
        title: "Active Model Token Consumption",
        unit: "tok",
        data,
        onClick: (item) => {
          const mod = activeModelByKey.get(item.id);
          if (mod && onInspectModel) onInspectModel(mod);
          else onInspectSubsystem("protocol_translation");
        },
      };
    }

    // Default: "model_load"
    const data: ChartDatum[] = snapshot.activeModels.slice(0, 8).map((m, idx) => {
      const pal = getVibrantGatewayColor(idx);
      return {
        id: m.modelKey,
        label: m.modelId,
        sublabel: `${m.servingProvider} · ${m.loadSharePct}% share · ${m.routingMode.toUpperCase()} · ${formatUsdCost(m.costUsd)}`,
        value: m.requests,
        requests: m.requests,
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        totalTokens: m.totalTokens,
        costUsd: m.costUsd,
        avgLatencyMs: m.avgLatencyMs,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });
    return {
      title: "Load-Balanced Models — Request Volume",
      unit: "req",
      data,
      onClick: (item) => {
        const mod = activeModelByKey.get(item.id);
        if (mod && onInspectModel) onInspectModel(mod);
        else onInspectSubsystem("load_balancer");
      },
    };
  }, [
    barLens,
    lb.endpoints,
    snapshot.activeModels,
    endpointById,
    activeModelByKey,
    onInspectEndpoint,
    onInspectModel,
    onInspectSubsystem,
  ]);

  const filteredActiveModels = useMemo(() => {
    if (modelFilter === "all") return snapshot.activeModels;
    if (modelFilter === "auto") return snapshot.activeModels.filter((m) => m.autoCount > 0);
    if (modelFilter === "direct") return snapshot.activeModels.filter((m) => m.directCount > 0);
    return snapshot.activeModels.filter((m) =>
      m.gatewayEndpoints.some((e) => e.includes("embeddings"))
    );
  }, [snapshot.activeModels, modelFilter]);

  const topActiveModelNames = snapshot.activeModels.slice(0, 3).map((m) => m.modelId);
  const autoModelsAll = snapshot.activeModels.filter((m) => m.autoCount > 0);
  const formatModelStrip = (names: string[], total: number) =>
    names.length > 0
      ? `Models: ${names.join(" · ")}${total > names.length ? ` +${total - names.length}` : ""}`
      : "No active models yet";

  const subsystemCards: Array<{
    id: GatewaySubsystemId;
    title: string;
    metric: string;
    detail: string;
    modelsLine?: string;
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
        modelsLine: formatModelStrip(topActiveModelNames, snapshot.activeModels.length),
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
        modelsLine:
          cb.snapshots.length > 0
            ? `Tracked: ${cb.snapshots
                .slice(0, 3)
                .map((c) => c.modelId)
                .join(" · ")}${cb.snapshots.length > 3 ? ` +${cb.snapshots.length - 3}` : ""}`
            : formatModelStrip(topActiveModelNames, snapshot.activeModels.length),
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
        modelsLine:
          autoModelsAll.length > 0
            ? `Auto Picks: ${autoModelsAll
                .slice(0, 3)
                .map((m) => m.modelId)
                .join(" · ")}${autoModelsAll.length > 3 ? ` +${autoModelsAll.length - 3}` : ""}`
            : formatModelStrip(topActiveModelNames, snapshot.activeModels.length),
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
        modelsLine: formatModelStrip(topActiveModelNames, snapshot.activeModels.length),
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
        modelsLine: `${snapshot.activeModels.length} live model${snapshot.activeModels.length === 1 ? "" : "s"} governed`,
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
        modelsLine: sc.entriesCount > 0 ? "Serving cached tenant vectors" : "Ready to cache live prompts",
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
              {card.modelsLine && (
                <p className="text-[11px] font-mono text-blue-700 dark:text-cyan-300/90 bg-blue-50/70 dark:bg-cyan-500/10 border border-blue-200/70 dark:border-cyan-400/20 rounded-lg px-2 py-1 truncate">
                  {card.modelsLine}
                </p>
              )}
            </button>
          );
        })}
      </div>

      {/* Live Colorful Pie & Bar Visual Telemetry Deck ("Inside the Load Balancers & Gateways") */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Colorful Interactive 3D Pie / Donut Chart */}
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                <PieChart className="w-4 h-4 text-violet-600 dark:text-cyan-400" />
                {pieChartConfig.title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Real-time proportional share — hover for details or click any slice to deep dive.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[11px] font-mono">
              {(
                [
                  { id: "models", label: "Models" },
                  { id: "endpoints", label: "LB Hubs" },
                  { id: "routing", label: "Routing" },
                  { id: "apis", label: "APIs" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPieLens(tab.id)}
                  className={`px-2.5 py-1 rounded-lg transition font-semibold ${
                    pieLens === tab.id
                      ? "keep-white bg-gradient-to-r from-blue-600 to-violet-600 text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <InteractiveDonutChart
            data={pieChartConfig.data}
            centerLabel={pieChartConfig.centerLabel}
            size={212}
            emptyText="Live pie metrics will populate automatically as requests route through the gateway."
            onSliceClick={pieChartConfig.onClick}
          />
        </div>

        {/* Right: Colorful Interactive 3D Bar Chart */}
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                {barChartConfig.title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live ranked performance bars — click any bar to inspect its full deep dive.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[11px] font-mono">
              {(
                [
                  { id: "model_load", label: "Calls" },
                  { id: "model_latency", label: "Latency" },
                  { id: "model_tokens", label: "Tokens" },
                  { id: "lb_hubs", label: "LB Hubs" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBarLens(tab.id)}
                  className={`px-2.5 py-1 rounded-lg transition font-semibold ${
                    barLens === tab.id
                      ? "keep-white bg-gradient-to-r from-emerald-600 to-cyan-600 text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <InteractiveBarChart
            data={barChartConfig.data}
            unit={barChartConfig.unit}
            emptyText="Live bar metrics will populate automatically as requests flow through the load balancer."
            onBarClick={barChartConfig.onClick}
          />
        </div>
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
                <div
                  key={`lb-card-${ep.connectionId}`}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    onInspectEndpoint
                      ? onInspectEndpoint(ep)
                      : onInspectSubsystem("load_balancer")
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      if (onInspectEndpoint) onInspectEndpoint(ep);
                      else onInspectSubsystem("load_balancer");
                    }
                  }}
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

                  {/* Live Models Being Served on This Load Balancer Endpoint */}
                  <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.07] space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <span>Models Served ({ep.activeModelStats.length})</span>
                      <span>{ep.discoveredModelsCount} eligible</span>
                    </div>
                    {ep.activeModelStats.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {ep.activeModelStats.slice(0, 4).map((ms) => {
                          const fullModel = activeModelByKey.get(ms.modelKey);
                          return (
                            <button
                              key={`ep-mod-${ep.connectionId}-${ms.modelId}`}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (fullModel && onInspectModel) {
                                  onInspectModel(fullModel);
                                } else if (onInspectEndpoint) {
                                  onInspectEndpoint(ep);
                                }
                              }}
                              className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 dark:bg-cyan-500/12 dark:hover:bg-cyan-500/20 border border-blue-200/80 dark:border-cyan-400/25 text-[10.5px] font-mono font-medium text-blue-800 dark:text-cyan-200 inline-flex items-center gap-1 transition"
                            >
                              <Cpu className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate max-w-[140px]">{ms.modelId}</span>
                              <span className="text-blue-600 dark:text-cyan-300 font-bold">
                                ({ms.requests})
                              </span>
                            </button>
                          );
                        })}
                        {ep.activeModelStats.length > 4 && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] text-[10.5px] font-mono text-slate-600 dark:text-slate-300">
                            +{ep.activeModelStats.length - 4} more
                          </span>
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] font-mono text-slate-400">
                        {ep.poolState === "bypassed"
                          ? "0 models active — bypassed by router"
                          : "Ready — awaiting routed traffic"}
                      </p>
                    )}
                  </div>

                  {ep.lastError && ep.poolState === "bypassed" && (
                    <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5 line-clamp-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>Bypassed: {ep.lastError}</span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Real-Time Active Models in Load Balancing & Gateway */}
      <div className="future-glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
              Real-Time Active Models in Load Balancing &amp; Gateway ({snapshot.activeModels.length})
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Live breakdown of every model actively receiving load-balanced &amp; gateway traffic,
              which endpoint hub serves it, Auto vs. Direct routing mode, and connected apps. Click
              any model for a full deep dive.
            </p>
          </div>

          {/* Interactive Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            {(
              [
                { id: "all", label: `All (${snapshot.activeModels.length})` },
                {
                  id: "auto",
                  label: `Auto (${snapshot.activeModels.filter((m) => m.autoCount > 0).length})`,
                },
                {
                  id: "direct",
                  label: `Direct (${snapshot.activeModels.filter((m) => m.directCount > 0).length})`,
                },
                {
                  id: "embeddings",
                  label: `Embed (${
                    snapshot.activeModels.filter((m) =>
                      m.gatewayEndpoints.some((e) => e.includes("embeddings"))
                    ).length
                  })`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setModelFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg border transition font-semibold ${
                  modelFilter === tab.id
                    ? "keep-white bg-blue-600 border-blue-600 text-white"
                    : "bg-white dark:bg-white/[0.04] border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 hover:border-blue-400"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Segmented Model Load Share Bar */}
        {snapshot.activeModels.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>Live Load Distribution by Active Model</span>
              <span>
                {snapshot.activeModels.filter((m) => m.isRecentLive).length} active in last 15m ·{" "}
                {snapshot.totalRequests.toLocaleString()} total req
              </span>
            </div>
            <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.08] overflow-hidden flex">
              {snapshot.activeModels.map((m) => (
                <div
                  key={`mod-bar-${m.modelKey}`}
                  style={{ width: `${Math.max(3, m.loadSharePct)}%`, backgroundColor: m.color }}
                  title={`${m.modelKey}: ${m.loadSharePct}% (${m.requests} req)`}
                  className="h-full transition-all duration-500"
                />
              ))}
            </div>
          </div>
        )}

        {filteredActiveModels.length === 0 ? (
          <p className="text-xs text-slate-500">
            No active models match this filter yet. Send a live request through any connected app or
            the AI Gateway to watch models appear in real time.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredActiveModels.map((m) => (
              <button
                key={`live-mod-${m.modelKey}`}
                type="button"
                onClick={() =>
                  onInspectModel
                    ? onInspectModel(m)
                    : onInspectSubsystem("load_balancer")
                }
                className="text-left p-4 rounded-xl bg-white/85 dark:bg-obsidian-950/75 hover:bg-blue-50/40 dark:hover:bg-white/[0.04] border border-slate-200 dark:border-white/[0.09] hover:border-blue-500 dark:hover:border-cyan-400/60 transition space-y-2.5 group cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold font-mono text-slate-950 dark:text-white truncate flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          m.isRecentLive ? "bg-emerald-500 animate-pulse" : ""
                        }`}
                        style={!m.isRecentLive ? { backgroundColor: m.color } : undefined}
                      />
                      <span className="truncate">{m.modelId}</span>
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {m.servingProvider} · {m.gatewayEndpoints.join(", ")}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {m.isRecentLive && (
                      <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-400/35 text-[9.5px] font-mono font-bold text-emerald-700 dark:text-emerald-300">
                        LIVE
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[9.5px] font-mono font-semibold uppercase ${
                        m.routingMode === "auto"
                          ? "bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-400/35 text-amber-800 dark:text-amber-300"
                          : m.routingMode === "mixed"
                            ? "bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-400/35 text-indigo-700 dark:text-indigo-300"
                            : "bg-slate-100 dark:bg-white/[0.06] border-slate-200 dark:border-white/[0.12] text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      {m.routingMode}
                    </span>
                  </div>
                </div>

                {/* Load Share Bar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {m.loadSharePct}% share · {m.requests} req
                    </span>
                    <span className="text-slate-500">
                      {m.avgLatencyMs != null ? `${m.avgLatencyMs} ms` : "—"}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden">
                    <div
                      style={{ width: `${Math.max(4, m.loadSharePct)}%`, backgroundColor: m.color }}
                      className="h-full rounded-full transition-all duration-500"
                    />
                  </div>
                </div>

                {/* Metrics Row */}
                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                  <div>
                    <span className="block text-[10px] text-slate-500">Success</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {m.successRatePct}%
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">Tokens</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {m.totalTokens.toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">Est. Cost</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatUsdCost(m.costUsd)}
                    </span>
                  </div>
                </div>

                {/* Load Balancer Hub & Source Apps Chips */}
                <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono pt-1 border-t border-slate-200/70 dark:border-white/[0.07]">
                  {m.loadBalancerTargets.slice(0, 2).map((t) => (
                    <span
                      key={`t-${m.modelKey}-${t.connectionId}`}
                      className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/12 border border-indigo-200/80 dark:border-indigo-400/25 text-indigo-700 dark:text-indigo-300 truncate max-w-[165px]"
                    >
                      LB: {t.name} ({t.connectionId.slice(0, 8)})
                    </span>
                  ))}
                  {m.sourceApps.slice(0, 2).map((a) => (
                    <span
                      key={`a-${m.modelKey}-${a.name}`}
                      className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/12 border border-emerald-200/80 dark:border-emerald-400/25 text-emerald-700 dark:text-emerald-300 truncate max-w-[140px]"
                    >
                      {a.name} ({a.requests})
                    </span>
                  ))}
                  <span
                    className={`ml-auto px-1.5 py-0.5 rounded border ${
                      m.circuitState === "healthy"
                        ? "bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-400/25 text-emerald-700 dark:text-emerald-300"
                        : "bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-400/30 text-rose-700 dark:text-rose-300"
                    }`}
                  >
                    {m.circuitState}
                  </span>
                </div>
              </button>
            ))}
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

