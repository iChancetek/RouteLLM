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
  DollarSign,
  Gauge,
  GitFork,
  Info,
  Layers,
  PieChart,
  Radio,
  Scale,
  Server,
  ShieldCheck,
  Shuffle,
  Sparkles,
  TrendingDown,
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
  LiveModelSelectionEvent,
  LoadBalancerEndpointMetric,
  RoutingModeComparisonRow,
  getVibrantGatewayColor,
} from "@/lib/gateway-operations";
import {
  CONSOLE_UNSCOPED_APP_ID,
  ChartDatum,
  formatCompactDateTimeStamp,
  formatUsdCost,
} from "@/lib/live-telemetry";
import { ApplicationRecord } from "@/lib/types";

interface GatewayOperationsPanelProps {
  snapshot: GatewayOperationsSnapshot;
  compact?: boolean;
  applications?: ApplicationRecord[];
  selectedAppIds?: string[] | null;
  onChangeAppIds?: (ids: string[] | null) => void;
  timeWindowLabel?: string;
  onInspectSubsystem: (id: GatewaySubsystemId) => void;
  onInspectEndpoint?: (ep: LoadBalancerEndpointMetric) => void;
  onInspectModel?: (model: GatewayActiveModelMetric) => void;
  onInspectSelection?: (event: LiveModelSelectionEvent) => void;
  onInspectMode?: (modeRow: RoutingModeComparisonRow) => void;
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
  applications,
  selectedAppIds,
  onChangeAppIds,
  timeWindowLabel,
  onInspectSubsystem,
  onInspectEndpoint,
  onInspectModel,
  onInspectSelection,
  onInspectMode,
  onInspectRequestId,
  onNavigate,
}: GatewayOperationsPanelProps) {
  const {
    loadBalancer: lb,
    circuitBreaker: cb,
    routingEngine: rt,
    protocolTranslation: pt,
    guardrails: gr,
    semanticCache: sc,
    routingSavings: rs,
  } = snapshot;
  const [modelFilter, setModelFilter] = useState<"all" | "auto" | "direct" | "embeddings">("all");
  const [pieLens, setPieLens] = useState<"endpoints" | "models" | "routing" | "modes" | "apis">(
    "models"
  );
  const [barLens, setBarLens] = useState<
    "model_load" | "savings" | "model_latency" | "model_tokens" | "lb_hubs"
  >("model_load");
  const [selectedDecisionId, setSelectedDecisionId] = useState<string | null>(null);

  const activeDecision = useMemo<LiveModelSelectionEvent | null>(() => {
    if (selectedDecisionId) {
      const found = rs.recentDecisions.find((d) => d.requestId === selectedDecisionId);
      if (found) return found;
    }
    return rs.latestDecision;
  }, [rs.recentDecisions, rs.latestDecision, selectedDecisionId]);

  const modeByKey = useMemo(
    () => new Map(rs.modeBreakdown.map((m) => [m.modeKey, m])),
    [rs.modeBreakdown]
  );

  const decisionById = useMemo(
    () => new Map(rs.recentDecisions.map((d) => [d.requestId, d])),
    [rs.recentDecisions]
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

    if (pieLens === "modes") {
      const data: ChartDatum[] = rs.modeBreakdown
        .filter((m) => m.requests > 0)
        .map((m) => ({
          id: m.modeKey,
          label: m.shortLabel,
          sublabel: `${m.sharePct}% share · ${
            m.savingsPct != null && m.savingsPct > 0
              ? `saved ${m.savingsPct}%`
              : m.mode === "direct"
                ? "pinned model"
                : formatUsdCost(m.costUsd)
          }`,
          value: m.requests,
          requests: m.requests,
          totalTokens: m.totalTokens,
          costUsd: m.costUsd,
          avgLatencyMs: m.avgLatencyMs,
          color: m.color,
          gradientTo: m.gradientTo,
          depthColor: m.depthColor,
        }));
      return {
        title: "Routing Modes & Strategy Share",
        centerLabel: "Modes",
        data,
        onClick: (item) => {
          const row = modeByKey.get(item.id);
          if (row && onInspectMode) onInspectMode(row);
          else onInspectSubsystem("routing_engine");
        },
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
    rs.modeBreakdown,
    endpointById,
    activeModelByKey,
    modeByKey,
    onInspectEndpoint,
    onInspectModel,
    onInspectMode,
    onInspectSubsystem,
  ]);

  // Live Interactive 3D Bar Chart Dataset (4 Real-Time Lenses)
  const barChartConfig = useMemo((): {
    title: string;
    unit: string;
    data: ChartDatum[];
    onClick: (item: ChartDatum) => void;
  } => {
    if (barLens === "savings") {
      const comparable = rs.recentDecisions
        .filter((d) => d.savingsPct != null && d.savingsPct > 0 && d.savedUsd != null)
        .slice(0, 8);
      const data: ChartDatum[] =
        comparable.length > 0
          ? comparable.map((d, idx) => {
              const pal = getVibrantGatewayColor(idx);
              return {
                id: d.requestId,
                label: `${d.selectedModelId}`,
                sublabel: `${d.sourceLabel} · saved ${formatUsdCost(d.savedUsd)} vs ${d.baselineModelId ?? "frontier"}`,
                value: d.savingsPct ?? 0,
                costUsd: d.selectedCostUsd,
                totalTokens: d.totalTokens,
                avgLatencyMs: Math.round(d.selectedLatencyMs),
                color: "#10b981",
                gradientTo: pal.to,
                depthColor: "#047857",
              };
            })
          : rs.recentDecisions
              .filter((d) => d.selectedCostUsd != null && d.selectedCostUsd > 0)
              .slice(0, 8)
              .map((d, idx) => {
                const pal = getVibrantGatewayColor(idx);
                return {
                  id: d.requestId,
                  label: `${d.selectedModelId}`,
                  sublabel: `${d.sourceLabel} · ${d.mode.toUpperCase()} · ${formatUsdCost(d.selectedCostUsd)}`,
                  value: Number(((d.selectedCostUsd ?? 0) * 1000).toFixed(4)),
                  costUsd: d.selectedCostUsd,
                  totalTokens: d.totalTokens,
                  avgLatencyMs: Math.round(d.selectedLatencyMs),
                  color: pal.hex,
                  gradientTo: pal.to,
                  depthColor: pal.depth,
                };
              });
      return {
        title:
          comparable.length > 0
            ? "Verified Cost Savings per Auto-Routed Call (%)"
            : "Recent Execution Cost per Call (m$ = $0.001)",
        unit: comparable.length > 0 ? "%" : "m$",
        data,
        onClick: (item) => {
          const dec = decisionById.get(item.id);
          if (dec && onInspectSelection) onInspectSelection(dec);
          else if (onInspectRequestId) onInspectRequestId(item.id);
          else onInspectSubsystem("routing_engine");
        },
      };
    }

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
    rs.recentDecisions,
    endpointById,
    activeModelByKey,
    decisionById,
    onInspectEndpoint,
    onInspectModel,
    onInspectSelection,
    onInspectRequestId,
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

      {/* Real-Time Active Model Selection, Verified Savings & Mode Comparison Control Card */}
      <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-5 border border-blue-200/80 dark:border-cyan-400/20">
        {/* Top Banner: Live Status + Cumulative Verified Savings */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <p className="text-xs font-mono uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5 animate-pulse" />
              Real-Time Model Selection &amp; Verified Savings Comparator
            </p>
            <h3 className="font-display text-lg sm:text-xl font-bold text-slate-950 dark:text-white mt-0.5">
              Currently Used Model vs. Gateway Selected Model (Live)
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              Watch every incoming request vs. the exact model RouteLLM selects in real time,
              verified dollar &amp; percentage savings against frontier baselines, full side-by-side
              metrics, and why each routing mode was chosen.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {applications && onChangeAppIds && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-white/[0.12] text-xs font-mono">
                <span className="text-[10.5px] uppercase text-slate-500 dark:text-slate-400">
                  App:
                </span>
                <select
                  aria-label="Filter comparator by application"
                  value={
                    selectedAppIds === null
                      ? "__all__"
                      : selectedAppIds && selectedAppIds.length === 1
                        ? selectedAppIds[0]
                        : "__multi__"
                  }
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "__all__") onChangeAppIds(null);
                    else if (v !== "__multi__") onChangeAppIds([v]);
                  }}
                  className="bg-transparent font-semibold text-slate-900 dark:text-white focus:outline-none cursor-pointer pr-1"
                >
                  <option value="__all__" className="bg-white dark:bg-slate-900">
                    All Applications ({applications.length})
                  </option>
                  {selectedAppIds && selectedAppIds.length > 1 && (
                    <option value="__multi__" className="bg-white dark:bg-slate-900">
                      {selectedAppIds.length} Selected Apps
                    </option>
                  )}
                  {applications.map((app) => (
                    <option
                      key={`gop-app-${app.applicationId}`}
                      value={app.applicationId}
                      className="bg-white dark:bg-slate-900"
                    >
                      {app.name}
                    </option>
                  ))}
                  <option value={CONSOLE_UNSCOPED_APP_ID} className="bg-white dark:bg-slate-900">
                    Console / Playground
                  </option>
                </select>
              </div>
            )}

            {timeWindowLabel && (
              <span className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200">
                {timeWindowLabel}
              </span>
            )}

            {rs.cumulativeSavedUsd > 0 ? (
              <div className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 keep-white text-white shadow-sm flex items-center gap-2">
                <TrendingDown className="w-4 h-4 shrink-0" />
                <div className="leading-tight">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-emerald-100">
                    Cumulative Auto Savings ({rs.autoRoutedWithSavingsCount} calls)
                  </p>
                  <p className="text-sm font-mono font-bold tabular-nums">
                    {formatUsdCost(rs.cumulativeSavedUsd)} saved
                    {rs.cumulativeSavingsPct != null ? ` (-${rs.cumulativeSavingsPct}%)` : ""}
                  </p>
                </div>
              </div>
            ) : (
              <div className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] text-xs font-mono text-slate-600 dark:text-slate-300">
                {rs.autoRoutedComparableCount > 0
                  ? `Auto Frontier Priority · $0.00 saved (${rs.autoRoutedComparableCount} calls)`
                  : `Cumulative Savings: $0.00 · Send model: "auto" to optimize`}
              </div>
            )}

            {activeDecision && (
              <button
                type="button"
                onClick={() =>
                  onInspectSelection
                    ? onInspectSelection(activeDecision)
                    : onInspectRequestId?.(activeDecision.requestId)
                }
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 keep-white text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
              >
                Deep Dive Selection <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {!activeDecision ? (
          <div className="p-5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-dashed border-slate-300 dark:border-white/[0.12] text-sm text-slate-600 dark:text-slate-400">
            Awaiting live gateway traffic. Trigger a chat or Copilot call from any connected
            application (such as <span className="font-mono font-semibold">famio.us</span> or{" "}
            <span className="font-mono font-semibold">ichancetek.com</span>) to watch real-time
            model selection, verified cost savings, and full mode metrics appear here automatically.
          </div>
        ) : (
          <div className="space-y-4">
            {/* Live Recent Selection Switcher Strip */}
            {rs.recentDecisions.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedDecisionId(null)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono font-semibold shrink-0 inline-flex items-center gap-1.5 transition cursor-pointer ${
                    selectedDecisionId === null
                      ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/40 text-emerald-800 dark:text-emerald-200"
                      : "bg-white dark:bg-white/[0.04] border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 hover:border-emerald-400"
                  }`}
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  Live Latest
                </button>
                {rs.recentDecisions.slice(0, 8).map((dec) => {
                  const isActive = activeDecision.requestId === dec.requestId;
                  return (
                    <button
                      key={`sel-pill-${dec.requestId}`}
                      type="button"
                      onClick={() => setSelectedDecisionId(dec.requestId)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono shrink-0 inline-flex items-center gap-1.5 transition cursor-pointer ${
                        isActive
                          ? "keep-white bg-gradient-to-r from-blue-600 to-violet-600 border-blue-600 text-white shadow-sm"
                          : "bg-white/85 dark:bg-white/[0.04] border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300 hover:border-blue-400"
                      }`}
                    >
                      <span className="opacity-75">
                        {formatCompactDateTimeStamp(dec.createdAt)}
                      </span>
                      <span className="font-semibold truncate max-w-[110px]">{dec.sourceLabel}</span>
                      <ArrowRight className="w-3 h-3 opacity-70 shrink-0" />
                      <span className="truncate max-w-[130px]">{dec.selectedModelId}</span>
                      {dec.savingsPct != null && dec.savingsPct > 0 ? (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            isActive
                              ? "bg-white/20 text-white"
                              : "bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          -{dec.savingsPct}%
                        </span>
                      ) : (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] uppercase ${
                            isActive
                              ? "bg-white/20 text-white"
                              : "bg-slate-100 dark:bg-white/[0.08] text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {dec.mode}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 3-Column Live Comparison Stage: Requested/Baseline -> Gateway Decision & Savings -> Selected Model */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
              {/* LEFT: Model Currently Requested / Frontier Baseline */}
              <div className="xl:col-span-4 rounded-2xl p-4 bg-white/90 dark:bg-obsidian-950/80 border border-slate-200 dark:border-white/[0.1] flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.12] text-[10.5px] font-mono font-bold uppercase text-slate-700 dark:text-slate-300">
                      1 · Incoming Request / Baseline
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {activeDecision.sourceLabel}
                    </span>
                  </div>

                  <div>
                    <p className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Application Requested
                    </p>
                    <p className="font-mono text-base font-bold text-slate-950 dark:text-white truncate mt-0.5">
                      {activeDecision.requestedModel}
                    </p>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                      {activeDecision.endpoint}
                      {activeDecision.stream ? " · SSE Stream" : " · Sync JSON"}
                    </p>
                  </div>

                  {/* Frontier Comparison Baseline */}
                  <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-500/[0.08] border border-rose-200/80 dark:border-rose-400/25 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-mono uppercase font-bold text-rose-700 dark:text-rose-300">
                        {activeDecision.baselineSource === "pinned_direct"
                          ? "Pinned Direct Reference"
                          : activeDecision.baselineSource === "evaluated_candidate"
                            ? "Evaluated Frontier Candidate"
                            : activeDecision.baselineSource === "provider_flagship"
                              ? "Provider Flagship Baseline"
                              : "Baseline Reference"}
                      </span>
                      {activeDecision.baselineRates && (
                        <span className="text-[10.5px] font-mono text-rose-700/80 dark:text-rose-200/80">
                          ${activeDecision.baselineRates.inputPerMillionUsd}/$
                          {activeDecision.baselineRates.outputPerMillionUsd} per 1M
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-sm font-bold text-slate-900 dark:text-white truncate">
                      {activeDecision.baselineModelKey ?? "Not Applicable"}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {activeDecision.baselineLabel}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/80 dark:border-white/[0.08] text-xs font-mono">
                  <div>
                    <span className="block text-[10px] text-slate-500">Baseline Cost</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {activeDecision.baselineCostUsd != null
                        ? formatUsdCost(activeDecision.baselineCostUsd)
                        : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">Baseline Lat.</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {activeDecision.baselineAvgLatencyMs != null
                        ? `${activeDecision.baselineAvgLatencyMs} ms`
                        : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">Prompt / Out</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {activeDecision.inputTokens}/{activeDecision.outputTokens}
                    </span>
                  </div>
                </div>
              </div>

              {/* CENTER: Gateway Mode Decision & Verified Savings Bridge */}
              <div className="xl:col-span-4 rounded-2xl p-4 bg-gradient-to-br from-blue-50/90 via-indigo-50/70 to-emerald-50/80 dark:from-blue-500/[0.12] dark:via-violet-500/[0.09] dark:to-emerald-500/[0.12] border border-blue-200 dark:border-cyan-400/25 flex flex-col justify-between gap-3">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-blue-600 keep-white text-white text-[10.5px] font-mono font-bold uppercase inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3" />
                      2 · Gateway Decision
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white/90 dark:bg-white/[0.1] border border-slate-200 dark:border-white/[0.12] text-[10.5px] font-mono font-bold uppercase text-indigo-700 dark:text-cyan-300">
                      {activeDecision.mode} · {activeDecision.strategy.replace(/_/g, " ")}
                    </span>
                  </div>

                  {/* Prominent Savings Metric Callout */}
                  {activeDecision.savedUsd != null && activeDecision.savedUsd > 0 ? (
                    <div className="p-3.5 rounded-xl bg-emerald-600 keep-white text-white shadow-sm space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-100 flex items-center gap-1">
                          <DollarSign className="w-3.5 h-3.5" />
                          Verified Cost Savings
                        </span>
                        {activeDecision.costMultiplier != null && activeDecision.costMultiplier > 1 && (
                          <span className="px-2 py-0.5 rounded-full bg-white/20 text-[10.5px] font-mono font-bold">
                            {activeDecision.costMultiplier}× cheaper
                          </span>
                        )}
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="font-display text-2xl sm:text-3xl font-bold tabular-nums">
                          -{activeDecision.savingsPct}%
                        </p>
                        <p className="font-mono text-sm font-bold text-emerald-50">
                          {formatUsdCost(activeDecision.savedUsd)} saved
                        </p>
                      </div>
                      <p className="text-[11px] text-emerald-100">
                        Paid {formatUsdCost(activeDecision.selectedCostUsd)} vs{" "}
                        {formatUsdCost(activeDecision.baselineCostUsd)} on{" "}
                        {activeDecision.baselineModelId}
                      </p>
                    </div>
                  ) : activeDecision.mode === "direct" ? (
                    <div className="p-3.5 rounded-xl bg-white/90 dark:bg-obsidian-950/75 border border-amber-200 dark:border-amber-400/30 space-y-1">
                      <p className="text-xs font-mono font-bold uppercase text-amber-700 dark:text-amber-300">
                        Direct Mode Pinned ($0.00 realized savings)
                      </p>
                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        Caller bypassed Auto selection by pinning exact model{" "}
                        <span className="font-mono font-semibold">{activeDecision.selectedModelId}</span>.
                      </p>
                      {activeDecision.autoPotentialModelKey &&
                        activeDecision.autoPotentialSavingsPct != null && (
                          <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 pt-1">
                            Auto Mode Potential: ~{activeDecision.autoPotentialSavingsPct}% cheaper
                            via {activeDecision.autoPotentialModelKey} (
                            {formatUsdCost(activeDecision.autoPotentialCostUsd)})
                          </p>
                        )}
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-xl bg-white/90 dark:bg-obsidian-950/75 border border-violet-200 dark:border-violet-400/30 space-y-1">
                      <p className="text-xs font-mono font-bold uppercase text-violet-700 dark:text-violet-300">
                        Quality / Precision Priority ($0.00 saved)
                      </p>
                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        Gateway selected frontier-tier{" "}
                        <span className="font-mono font-semibold">{activeDecision.selectedModelId}</span>{" "}
                        to meet task complexity &amp; quality requirements.
                      </p>
                    </div>
                  )}

                  {/* Latency Delta + Prompt Signals */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                    <span className="px-2 py-0.5 rounded-md bg-white/85 dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-200">
                      Profile: {activeDecision.profile}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-500/15 border border-sky-200 dark:border-sky-400/25 text-sky-800 dark:text-sky-200">
                      {activeDecision.promptSignals.intent} · {activeDecision.promptSignals.complexityTier}
                    </span>
                    {activeDecision.candidatesCount > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-500/15 border border-violet-200 dark:border-violet-400/25 text-violet-800 dark:text-violet-200">
                        {activeDecision.eligibleCandidatesCount}/{activeDecision.candidatesCount} cands
                      </span>
                    )}
                    {activeDecision.latencySavedMs != null && (
                      <span
                        className={`px-2 py-0.5 rounded-md border font-semibold ${
                          activeDecision.latencySavedMs >= 0
                            ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30 text-emerald-700 dark:text-emerald-300"
                            : "bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-400/30 text-amber-800 dark:text-amber-300"
                        }`}
                      >
                        {activeDecision.latencySavedMs >= 0
                          ? `⚡ ${activeDecision.latencySavedMs} ms faster`
                          : `+${Math.abs(activeDecision.latencySavedMs)} ms vs base`}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono text-slate-600 dark:text-slate-400 pt-2 border-t border-blue-200/70 dark:border-white/[0.08]">
                  <span>Scope: {activeDecision.routingScope.replace(/_/g, " ")}</span>
                  <button
                    type="button"
                    onClick={() => onInspectRequestId?.(activeDecision.requestId)}
                    className="font-semibold text-blue-700 dark:text-cyan-300 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    Full Trace <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* RIGHT: Model Gateway Selected Right Now (LIVE) */}
              <div className="xl:col-span-4 rounded-2xl p-4 bg-white/95 dark:bg-obsidian-950/85 border-2 border-emerald-400/70 dark:border-emerald-400/45 flex flex-col justify-between gap-3 shadow-sm">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/20 border border-emerald-300 dark:border-emerald-400/40 text-[10.5px] font-mono font-bold uppercase text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      3 · Gateway Selected Live
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {formatCompactDateTimeStamp(activeDecision.createdAt)}
                    </span>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        const mod = activeModelByKey.get(activeDecision.selectedModelKey);
                        if (mod && onInspectModel) onInspectModel(mod);
                        else if (onInspectSelection) onInspectSelection(activeDecision);
                      }}
                      className="text-left group cursor-pointer max-w-full"
                    >
                      <p className="font-mono text-base sm:text-lg font-bold text-emerald-700 dark:text-emerald-300 group-hover:underline truncate">
                        {activeDecision.selectedModelKey}
                      </p>
                    </button>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                      <button
                        type="button"
                        onClick={() => {
                          const ep = endpointById.get(activeDecision.selectedConnectionId);
                          if (ep && onInspectEndpoint) onInspectEndpoint(ep);
                          else onInspectSubsystem("load_balancer");
                        }}
                        className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-400/30 text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                      >
                        LB: {activeDecision.loadBalancerTarget}
                      </button>
                      {activeDecision.selectedRates && (
                        <span>
                          ${activeDecision.selectedRates.inputPerMillionUsd}/$
                          {activeDecision.selectedRates.outputPerMillionUsd} per 1M
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Full Live Execution Metrics Grid */}
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div className="p-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/[0.08] border border-emerald-200/70 dark:border-emerald-400/20">
                      <span className="block text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        Actual Cost
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-300">
                        {formatUsdCost(activeDecision.selectedCostUsd)}
                      </span>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08]">
                      <span className="block text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        Latency / TTFT
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                        {Math.round(activeDecision.selectedLatencyMs)} ms
                      </span>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08]">
                      <span className="block text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        Speed / Tokens
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                        {activeDecision.tps != null
                          ? `${activeDecision.tps} t/s`
                          : `${activeDecision.totalTokens} tok`}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/80 dark:border-white/[0.08] text-xs font-mono">
                  <div>
                    <span className="block text-[10px] text-slate-500">Total Tokens</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {activeDecision.totalTokens.toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">Circuit / Status</span>
                    <span
                      className={`font-bold ${
                        activeDecision.status === "succeeded"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {activeDecision.selectedCircuitState} · {activeDecision.status}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">Router Score</span>
                    <span className="font-bold text-blue-700 dark:text-cyan-300">
                      {activeDecision.selectedScore != null
                        ? activeDecision.selectedScore.toFixed(3)
                        : activeDecision.mode === "direct"
                          ? "Pinned"
                          : "Top Ranked"}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Why the Gateway Chose This Mode & Model — Complete Rationale & Prompt Signals */}
            <div className="rounded-xl p-4 bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-mono font-bold uppercase tracking-wider text-indigo-700 dark:text-cyan-300 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5" />
                  Why RouteLLM Chose This Mode &amp; Model
                </p>
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300">
                    Intent: {activeDecision.promptSignals.intent}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300">
                    Complexity: {activeDecision.promptSignals.complexityTier}
                    {activeDecision.promptSignals.complexityScore != null
                      ? ` (${activeDecision.promptSignals.complexityScore})`
                      : ""}
                  </span>
                  {activeDecision.promptSignals.domain && (
                    <span className="px-2 py-0.5 rounded bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300">
                      Domain: {activeDecision.promptSignals.domain}
                    </span>
                  )}
                  {activeDecision.promptSignals.dataSensitivity && (
                    <span className="px-2 py-0.5 rounded bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300">
                      Data: {activeDecision.promptSignals.dataSensitivity}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-300">
                    Modalities: {activeDecision.promptSignals.requiredModalities.join(", ")}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                <p className="leading-relaxed">
                  <span className="font-semibold text-slate-950 dark:text-white">Mode Reason: </span>
                  {activeDecision.modeReason}
                </p>
                <p className="leading-relaxed">
                  <span className="font-semibold text-slate-950 dark:text-white">Model Reason: </span>
                  {activeDecision.modelReason}
                </p>
              </div>

              {(activeDecision.excludedSummary.length > 0 ||
                activeDecision.failoverSummary ||
                activeDecision.cascadeSummary) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] font-mono">
                  {activeDecision.excludedSummary.map((ex) => (
                    <span
                      key={ex}
                      className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-400/30 text-amber-800 dark:text-amber-300"
                    >
                      Filtered: {ex}
                    </span>
                  ))}
                  {activeDecision.failoverSummary && (
                    <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-400/30 text-rose-700 dark:text-rose-300">
                      Failover: {activeDecision.failoverSummary}
                    </span>
                  )}
                  {activeDecision.cascadeSummary && (
                    <span className="px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-500/15 border border-violet-200 dark:border-violet-400/30 text-violet-700 dark:text-violet-300">
                      Cascade: {activeDecision.cascadeSummary}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Side-by-Side Full Metrics Comparison Table (Selected vs Frontier Baseline vs Runners-Up & Excluded) */}
            {activeDecision.topCandidates.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                    Side-by-Side Model Metrics Comparison ({activeDecision.topCandidates.length} Models)
                  </h4>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Computed for {activeDecision.inputTokens.toLocaleString()} in /{" "}
                    {activeDecision.outputTokens.toLocaleString()} out tokens
                  </span>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.09] bg-white/90 dark:bg-obsidian-950/75">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="bg-slate-100/90 dark:bg-white/[0.04] text-[10.5px] uppercase text-slate-600 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2.5">Model</th>
                        <th className="px-3 py-2.5">Role</th>
                        <th className="px-3 py-2.5">Rate ($/1M in·out)</th>
                        <th className="px-3 py-2.5">Est. Req Cost</th>
                        <th className="px-3 py-2.5">vs. Baseline</th>
                        <th className="px-3 py-2.5">Latency</th>
                        <th className="px-3 py-2.5">Success / Circuit</th>
                        <th className="px-3 py-2.5">Score &amp; Factors</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
                      {activeDecision.topCandidates.map((cand) => {
                        const baseCost = activeDecision.baselineCostUsd;
                        const deltaPct =
                          baseCost != null &&
                          baseCost > 0 &&
                          cand.estimatedCostForRequestUsd != null
                            ? Number(
                                (
                                  ((baseCost - cand.estimatedCostForRequestUsd) / baseCost) *
                                  100
                                ).toFixed(1)
                              )
                            : null;
                        const factorEntries = Object.entries(cand.scoreBreakdown).slice(0, 3);
                        return (
                          <tr
                            key={`cmp-${activeDecision.requestId}-${cand.modelKey}`}
                            onClick={() => {
                              const mod = activeModelByKey.get(cand.modelKey);
                              if (mod && onInspectModel) onInspectModel(mod);
                              else if (onInspectSelection) onInspectSelection(activeDecision);
                            }}
                            className={`cursor-pointer transition ${
                              cand.isSelected
                                ? "bg-emerald-50/70 dark:bg-emerald-500/[0.09] hover:bg-emerald-50 dark:hover:bg-emerald-500/[0.14]"
                                : cand.isBaseline
                                  ? "bg-rose-50/40 dark:bg-rose-500/[0.05] hover:bg-rose-50/80 dark:hover:bg-rose-500/[0.1]"
                                  : "hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                            }`}
                          >
                            <td className="px-3 py-2.5 font-semibold text-slate-950 dark:text-white whitespace-nowrap">
                              {cand.modelKey}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${
                                  cand.roleLabel === "selected"
                                    ? "bg-emerald-100 dark:bg-emerald-500/20 border-emerald-300 dark:border-emerald-400/40 text-emerald-800 dark:text-emerald-200"
                                    : cand.roleLabel === "baseline"
                                      ? "bg-rose-100 dark:bg-rose-500/20 border-rose-300 dark:border-rose-400/40 text-rose-800 dark:text-rose-200"
                                      : cand.roleLabel === "excluded"
                                        ? "bg-amber-100 dark:bg-amber-500/20 border-amber-300 dark:border-amber-400/40 text-amber-800 dark:text-amber-200"
                                        : "bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-400/30 text-blue-700 dark:text-blue-300"
                                }`}
                              >
                                {cand.roleLabel === "selected"
                                  ? "Selected ★"
                                  : cand.roleLabel === "baseline"
                                    ? "Baseline"
                                    : cand.roleLabel === "excluded"
                                      ? "Excluded"
                                      : "Runner-Up"}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {cand.rates
                                ? `$${cand.rates.inputPerMillionUsd} / $${cand.rates.outputPerMillionUsd}`
                                : "—"}
                            </td>
                            <td className="px-3 py-2.5 font-bold text-slate-950 dark:text-white whitespace-nowrap">
                              {cand.estimatedCostForRequestUsd != null
                                ? formatUsdCost(cand.estimatedCostForRequestUsd)
                                : "—"}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {cand.isBaseline ? (
                                <span className="text-slate-500">Reference (0%)</span>
                              ) : deltaPct != null && deltaPct > 0 ? (
                                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                  -{deltaPct}% saved
                                </span>
                              ) : deltaPct != null && deltaPct < 0 ? (
                                <span className="font-semibold text-rose-600 dark:text-rose-400">
                                  +{Math.abs(deltaPct)}% cost
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {cand.avgObservedLatencyMs != null
                                ? `${cand.avgObservedLatencyMs} ms`
                                : "—"}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className="text-slate-700 dark:text-slate-300">
                                {cand.observedSuccessRatePct != null
                                  ? `${cand.observedSuccessRatePct}% · `
                                  : ""}
                                {cand.circuitState}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                              {cand.exclusionReasons.length > 0 ? (
                                <span className="text-rose-600 dark:text-rose-300">
                                  {cand.exclusionReasons.join(", ").replace(/_/g, " ")}
                                </span>
                              ) : cand.totalScore != null ? (
                                <span>
                                  <strong className="text-blue-700 dark:text-cyan-300">
                                    {cand.totalScore.toFixed(3)}
                                  </strong>
                                  {factorEntries.length > 0 && (
                                    <span className="text-[10.5px] text-slate-500 ml-1.5">
                                      (
                                      {factorEntries
                                        .map(([k, v]) => `${k}:${v.toFixed(2)}`)
                                        .join(" ")}
                                      )
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Complete Routing Modes Comparison Matrix — Reasons & All Metrics Across Every Mode */}
            <div className="space-y-2.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <GitFork className="w-3.5 h-3.5 text-violet-600 dark:text-cyan-400" />
                    Routing Modes &amp; Strategies Comparison — Reasons &amp; Full Metrics
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Click any mode card to inspect its colorful pie &amp; bar charts, models used,
                    and filtered live requests.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
                {rs.modeBreakdown.map((mRow) => {
                  const isActiveMode = mRow.requests > 0;
                  return (
                    <button
                      key={`mode-card-${mRow.modeKey}`}
                      type="button"
                      onClick={() =>
                        onInspectMode
                          ? onInspectMode(mRow)
                          : onInspectSubsystem("routing_engine")
                      }
                      className={`text-left p-3.5 rounded-xl border transition space-y-2.5 group cursor-pointer flex flex-col justify-between ${
                        isActiveMode
                          ? "bg-white/95 dark:bg-obsidian-950/85 border-slate-200 dark:border-white/[0.12] hover:border-blue-500 dark:hover:border-cyan-400/60 shadow-sm"
                          : "bg-slate-50/70 dark:bg-white/[0.02] border-slate-200/70 dark:border-white/[0.06] hover:border-slate-300 dark:hover:border-white/[0.15] opacity-85 hover:opacity-100"
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: mRow.color }}
                            />
                            <span className="text-xs font-bold text-slate-950 dark:text-white leading-tight">
                              {mRow.shortLabel}
                            </span>
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold uppercase shrink-0 ${
                              isActiveMode
                                ? "bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-400/35"
                                : "bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {isActiveMode ? `${mRow.sharePct}%` : "ARMED"}
                          </span>
                        </div>

                        {/* Primary Volume & Savings Row */}
                        <div className="flex items-baseline justify-between gap-2 font-mono">
                          <span className="text-lg font-bold text-slate-950 dark:text-white tabular-nums">
                            {mRow.requests} req
                          </span>
                          {mRow.savingsPct != null && mRow.savingsPct > 0 ? (
                            <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                              -{mRow.savingsPct}% saved
                            </span>
                          ) : mRow.mode === "direct" && isActiveMode ? (
                            <span className="text-[10.5px] text-slate-500">Pinned</span>
                          ) : (
                            <span className="text-[10.5px] text-slate-400">—</span>
                          )}
                        </div>

                        {/* Full Metrics Mini Grid */}
                        <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10.5px] font-mono pt-1 border-t border-slate-200/70 dark:border-white/[0.07]">
                          <div>
                            <span className="text-slate-500 block text-[9.5px]">Spend / Saved</span>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {formatUsdCost(mRow.costUsd)}
                              {mRow.savedUsd != null && mRow.savedUsd > 0 && (
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  {" "}
                                  ({formatUsdCost(mRow.savedUsd)})
                                </span>
                              )}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block text-[9.5px]">Avg Latency</span>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {mRow.avgLatencyMs != null ? `${mRow.avgLatencyMs} ms` : "—"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block text-[9.5px]">Tokens / TPS</span>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {mRow.totalTokens.toLocaleString()}
                              {mRow.avgTps != null ? ` · ${mRow.avgTps}t/s` : ""}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block text-[9.5px]">Success / Cands</span>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {mRow.successRatePct != null ? `${mRow.successRatePct}%` : "—"}
                              {mRow.avgCandidatesScored > 0 ? ` · ${mRow.avgCandidatesScored}` : ""}
                            </span>
                          </div>
                        </div>

                        {mRow.topModels.length > 0 && (
                          <p className="text-[10px] font-mono text-blue-700 dark:text-cyan-300 truncate bg-blue-50/70 dark:bg-cyan-500/10 rounded px-1.5 py-0.5">
                            Models: {mRow.topModels.slice(0, 2).map((tm) => tm.modelId).join(", ")}
                          </p>
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.07] space-y-1">
                        <p className="text-[10.5px] leading-snug text-slate-600 dark:text-slate-400">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            Why chosen:{" "}
                          </span>
                          {mRow.whenChosen}
                        </p>
                        <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400 line-clamp-2">
                          {mRow.reasonSummary}
                        </p>
                        <p className="text-[9.5px] font-mono text-slate-400 dark:text-slate-500 truncate pt-0.5">
                          {mRow.lastActivityAt
                            ? `Last: ${formatCompactDateTimeStamp(mRow.lastActivityAt)}`
                            : "No calls yet"}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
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
              <p className="text-[9.5px] font-mono text-slate-400 dark:text-slate-500 truncate">
                {snapshot.lastActivityAt
                  ? `Last event: ${formatCompactDateTimeStamp(snapshot.lastActivityAt)}`
                  : "Awaiting telemetry"}
              </p>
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
                  { id: "modes", label: "Modes" },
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
                  { id: "savings", label: "Savings" },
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

                  <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate">
                    {ep.lastActivityAt
                      ? `Last activity: ${formatCompactDateTimeStamp(ep.lastActivityAt)}`
                      : "No activity recorded"}
                  </p>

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
                <p className="text-[9.5px] font-mono text-slate-400 dark:text-slate-500 truncate">
                  Last used: {formatCompactDateTimeStamp(m.lastUsedAt)}
                </p>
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
                        {formatCompactDateTimeStamp(act.createdAt)}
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

