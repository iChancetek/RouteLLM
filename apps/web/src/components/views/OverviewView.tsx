"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  AudioLines,
  Bot,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  Columns2,
  Copy,
  Cpu,
  Database,
  DollarSign,
  Eye,
  FolderKanban,
  GitBranch,
  GitFork,
  Headphones,
  KeyRound,
  Layers,
  Mic,
  Pause,
  Play,
  Plug,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  Terminal,
  Users,
  Volume2,
  Workflow,
  X,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { subscribeTenantRealtimeTelemetry } from "@/lib/firebase/realtime";
import {
  AgentRecord,
  ApiKeyRecord,
  ApplicationRecord,
  BudgetRecord,
  CircuitBreakerSnapshot,
  McpServerRecord,
  ModelRegistryEntry,
  OverviewMetricsResponse,
  PipelineExecutionRecord,
  PipelineRecord,
  ProjectRecord,
  ProviderConnectionRecord,
  ProviderModelTelemetrySummary,
  RequestTraceRecord,
  RoutingPolicyRecord,
  SemanticCacheStats,
  TenantMemberRecord,
  UsageMeteringRecord,
} from "@/lib/types";
import {
  NeuralRoutingCanvas,
  TopologyNodeSelection,
} from "@/components/NeuralRoutingCanvas";
import { GatewayOperationsPanel } from "@/components/GatewayOperationsPanel";
import { RealtimeLatencySparkBars } from "@/components/charts/TelemetryCharts";
import { TrafficMetricId, TrafficShareSection } from "@/components/TrafficShareSection";
import { DeepDiveContent, DeepDiveDrawer, DeepDiveTag } from "@/components/DeepDiveDrawer";
import {
  CONSOLE_UNSCOPED_APP_ID,
  CopilotCapabilitiesSnapshot,
  UNSCOPED_API_KEY_SCOPE_ID,
  WorkloadChannelId,
  WorkloadChannelSummary,
  buildModelPerformanceBars,
  buildProviderConnectionLinks,
  buildProviderDistribution,
  buildWorkloadChannels,
  classifyUsageRecordToWorkload,
  computePlatformAnalytics,
  computeTrafficShareAnalytics,
  enrichUsageWithTraces,
  filterRecordsByAppScope,
  formatUsdCost,
  getKeysForApplication,
  getProviderPalette,
  resolveRecordAppScopeId,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";
import {
  buildGatewayActiveModelDeepDive,
  buildGatewaySubsystemDeepDive,
  buildLoadBalancerEndpointDeepDive,
  buildRoutingModeDeepDive,
  buildRoutingSelectionDeepDive,
  computeGatewayOperationsSnapshot,
} from "@/lib/gateway-operations";
import {
  buildApplicationDeepDive,
  buildCoreStageDeepDive,
  buildModelDeepDive,
  buildProjectDeepDive,
} from "@/lib/stage-deep-dive";

const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:8000";

const WORKLOAD_ICONS: Record<
  WorkloadChannelId,
  React.ComponentType<{ className?: string }>
> = {
  llm: Cpu,
  copilot: Sparkles,
  agent: Bot,
  agentic: Workflow,
  voice: Headphones,
  tts: Volume2,
  stt: Mic,
  multimodal_mcp: Eye,
};

interface OverviewViewProps {
  onNavigate?: (sectionId: string) => void;
}

export function OverviewView({ onNavigate }: OverviewViewProps) {
  const { activeTenantId, isPlatformAdmin, getIdToken } = useAuthTenant();

  const [metrics, setMetrics] = useState<OverviewMetricsResponse | null>(null);
  const [providers, setProviders] = useState<ProviderConnectionRecord[]>([]);
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [usage, setUsage] = useState<UsageMeteringRecord[]>([]);
  const [requestTraces, setRequestTraces] = useState<RequestTraceRecord[]>([]);
  const [routingPolicies, setRoutingPolicies] = useState<RoutingPolicyRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [members, setMembers] = useState<TenantMemberRecord[]>([]);
  const [telemetry, setTelemetry] = useState<ProviderModelTelemetrySummary[]>([]);
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [pipelines, setPipelines] = useState<PipelineRecord[]>([]);
  const [pipelineExecutions, setPipelineExecutions] = useState<PipelineExecutionRecord[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerRecord[]>([]);
  const [copilotCaps, setCopilotCaps] = useState<CopilotCapabilitiesSnapshot | null>(null);
  const [circuits, setCircuits] = useState<CircuitBreakerSnapshot[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [cacheStats, setCacheStats] = useState<SemanticCacheStats | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [livePolling, setLivePolling] = useState(true);
  const [realtimeMode, setRealtimeMode] = useState<"live_push" | "fallback">("fallback");
  const [lastSyncedLabel, setLastSyncedLabel] = useState<string>("");

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [codeTab, setCodeTab] = useState<"curl" | "python" | "ts" | "openai">("ts");
  const [deepDive, setDeepDive] = useState<DeepDiveContent | null>(null);
  // Application telemetry scope: null = Combined All Workspace; string[] = 1+ selected individual apps
  const [selectedAppIds, setSelectedAppIds] = useState<string[] | null>(null);
  const [appDropdownOpen, setAppDropdownOpen] = useState(false);
  const [appDropdownSearch, setAppDropdownSearch] = useState("");
  const appDropdownRef = useRef<HTMLDivElement | null>(null);

  // Close application scope dropdown on outside click or Escape
  useEffect(() => {
    if (!appDropdownOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (appDropdownRef.current && !appDropdownRef.current.contains(e.target as Node)) {
        setAppDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAppDropdownOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [appDropdownOpen]);

  const load = useCallback(
    async (silent = false) => {
      if (!activeTenantId) {
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setError(null);
      try {
        const token = await getIdToken();
        const [
          ov,
          provList,
          modelList,
          usageList,
          traceList,
          policyList,
          projList,
          memberList,
          telList,
          appList,
          keyList,
          agentList,
          pipeList,
          pipeExecs,
          mcpList,
          capsRes,
          circuitList,
          budgetList,
          cacheRes,
        ] = await Promise.all([
          gatewayApi.getOverview(token, activeTenantId),
          gatewayApi.listProviders(token, activeTenantId).catch(() => [] as ProviderConnectionRecord[]),
          gatewayApi.listModels(token, activeTenantId).catch(() => [] as ModelRegistryEntry[]),
          gatewayApi.listUsage(token, activeTenantId, 100).catch(() => [] as UsageMeteringRecord[]),
          gatewayApi.listRequestTraces(token, activeTenantId, 100).catch(() => [] as RequestTraceRecord[]),
          gatewayApi.listRoutingPolicies(token, activeTenantId).catch(() => [] as RoutingPolicyRecord[]),
          gatewayApi.listProjects(token, activeTenantId).catch(() => [] as ProjectRecord[]),
          gatewayApi.listMembers(token, activeTenantId).catch(() => [] as TenantMemberRecord[]),
          gatewayApi.getProviderTelemetry(token, activeTenantId).catch(() => [] as ProviderModelTelemetrySummary[]),
          gatewayApi.listApplications(token, activeTenantId, 100).catch(() => [] as ApplicationRecord[]),
          gatewayApi.listApiKeys(token, activeTenantId).catch(() => [] as ApiKeyRecord[]),
          gatewayApi.listAgents(token, activeTenantId).catch(() => [] as AgentRecord[]),
          gatewayApi.listPipelines(token, activeTenantId).catch(() => [] as PipelineRecord[]),
          gatewayApi.listPipelineExecutions(token, activeTenantId).catch(() => [] as PipelineExecutionRecord[]),
          gatewayApi.listMcpServers(token, activeTenantId).catch(() => [] as McpServerRecord[]),
          fetch("/api/copilot/capabilities", { cache: "no-store" })
            .then((r) => (r.ok ? (r.json() as Promise<CopilotCapabilitiesSnapshot>) : null))
            .catch(() => null),
          gatewayApi.listCircuits(token, activeTenantId).catch(() => [] as CircuitBreakerSnapshot[]),
          gatewayApi.listBudgets(token, activeTenantId).catch(() => [] as BudgetRecord[]),
          gatewayApi.getCacheStats(token, activeTenantId).catch(() => null as SemanticCacheStats | null),
        ]);

        setMetrics(ov);
        setProviders(provList);
        setModels(modelList);
        setUsage(usageList);
        setRequestTraces(traceList);
        setRoutingPolicies(policyList);
        setProjects(projList);
        setMembers(memberList);
        setTelemetry(telList);
        setApplications(appList);
        setApiKeys(keyList);
        setAgents(agentList);
        setPipelines(pipeList);
        setPipelineExecutions(pipeExecs);
        setMcpServers(mcpList);
        if (capsRes) setCopilotCaps(capsRes);
        setCircuits(circuitList);
        setBudgets(budgetList);
        setCacheStats(cacheRes);
        setLastSyncedLabel(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "Failed to load tenant metrics.");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [activeTenantId, getIdToken]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // True sub-second real-time push via Firebase Cloud Firestore onSnapshot WebSockets
  useEffect(() => {
    if (!livePolling || !activeTenantId) return;

    const markTime = () =>
      setLastSyncedLabel(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
      );

    const unsubscribe = subscribeTenantRealtimeTelemetry(activeTenantId, {
      usageLimit: 250,
      requestsLimit: 200,
      onStatusChange: (status) => setRealtimeMode(status),
      onLiveEvent: () => markTime(),
      onRequests: (items) => setRequestTraces(items),
      onAggregate: (agg) => {
        setMetrics((prev) =>
          prev
            ? {
              ...prev,
              totalRequests: agg.totalRequests,
              totalTokens: agg.totalTokens,
              estimatedCostUsd: agg.estimatedCostUsd,
              actualCostUsd: agg.actualCostUsd ?? prev.actualCostUsd,
              averageLatencyMs: agg.averageLatencyMs,
              successRate: agg.successRate,
            }
            : prev
        );
      },
      onUsage: (items) => {
        setUsage(items);
      },
      onProviders: (items) => {
        setProviders(items);
        setMetrics((prev) =>
          prev
            ? {
              ...prev,
              activeProviders: items.filter((p) => p.enabled).length,
            }
            : prev
        );
      },
      onApplications: (items) => {
        setApplications(items);
        setMetrics((prev) =>
          prev
            ? {
              ...prev,
              applicationsCount: items.length,
            }
            : prev
        );
      },
      onProjects: (items) => {
        setProjects(items);
        setMetrics((prev) =>
          prev
            ? {
              ...prev,
              projectsCount: items.length,
            }
            : prev
        );
      },
      onApiKeys: (items) => {
        setApiKeys(items);
        setMetrics((prev) =>
          prev
            ? {
              ...prev,
              activeApiKeysCount: items.filter((k) => k.status === "active").length,
            }
            : prev
        );
      },
    });

    // Immediate sync on tab return / focus + lightweight backup refresh (never requires manual reload)
    const onWakeSync = () => {
      if (document.visibilityState === "visible") {
        void load(true);
      }
    };
    document.addEventListener("visibilitychange", onWakeSync);
    window.addEventListener("focus", onWakeSync);

    const backupMs = realtimeMode === "live_push" ? 15000 : 3500;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void load(true);
      }
    }, backupMs);

    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onWakeSync);
      window.removeEventListener("focus", onWakeSync);
      window.clearInterval(id);
    };
  }, [livePolling, activeTenantId, load, realtimeMode]);

  function copyText(id: string, value: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  }

  const isFilteredScope = selectedAppIds !== null;

  // Single deduplicated, trace-enriched telemetry dataset so KPIs, app cards,
  // dropdown counters, and 3D charts ALWAYS add up to 100% of requests & tokens.
  const reconciledUsage = useMemo(
    () => enrichUsageWithTraces(usage, requestTraces),
    [usage, requestTraces]
  );

  const scopedUsage = useMemo(
    () => filterRecordsByAppScope(reconciledUsage, selectedAppIds, applications, apiKeys),
    [reconciledUsage, selectedAppIds, applications, apiKeys]
  );

  const scopedTraces = useMemo(
    () => filterRecordsByAppScope(requestTraces, selectedAppIds, applications, apiKeys),
    [requestTraces, selectedAppIds, applications, apiKeys]
  );

  const scopedApplications = useMemo(() => {
    if (selectedAppIds === null) return applications;
    const set = new Set(selectedAppIds);
    return applications.filter((a) => set.has(a.applicationId));
  }, [applications, selectedAppIds]);

  const platformStatsById = useMemo(
    () => computePlatformAnalytics(applications, reconciledUsage, [], apiKeys),
    [applications, reconciledUsage, apiKeys]
  );

  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.projectId, p])),
    [projects]
  );

  const { consoleRequestsCount, unboundApiKeyRequestsCount } = useMemo(() => {
    let consoleCount = 0;
    let unboundKeyCount = 0;
    for (const u of reconciledUsage) {
      const bucket = resolveRecordAppScopeId(u, applications, apiKeys);
      if (bucket === CONSOLE_UNSCOPED_APP_ID) consoleCount += 1;
      else if (bucket === UNSCOPED_API_KEY_SCOPE_ID) unboundKeyCount += 1;
    }
    return { consoleRequestsCount: consoleCount, unboundApiKeyRequestsCount: unboundKeyCount };
  }, [reconciledUsage, applications, apiKeys]);

  function toggleOverviewAppScope(appId: string) {
    setSelectedAppIds((prev) => {
      if (prev === null) {
        return [appId];
      }
      if (prev.includes(appId)) {
        const next = prev.filter((id) => id !== appId);
        return next.length === 0 ? null : next;
      }
      return [...prev, appId];
    });
  }

  function selectAllIndividualApps() {
    if (applications.length === 0) {
      setSelectedAppIds(null);
      return;
    }
    setSelectedAppIds(applications.map((a) => a.applicationId));
  }

  const activeScopeSummary = useMemo(() => {
    if (selectedAppIds === null) {
      const extras: string[] = [];
      if (unboundApiKeyRequestsCount > 0) extras.push("API Keys");
      if (consoleRequestsCount > 0) extras.push("Console");
      return `Combined Workspace (${applications.length} app${applications.length === 1 ? "" : "s"}${
        extras.length > 0 ? ` + ${extras.join(" & ")}` : ""
      })`;
    }
    const labels = selectedAppIds.map((id) =>
      id === CONSOLE_UNSCOPED_APP_ID
        ? "Console / Playground"
        : id === UNSCOPED_API_KEY_SCOPE_ID
          ? "Unbound API Keys"
          : applications.find((a) => a.applicationId === id)?.name ?? id
    );
    if (labels.length === 1) return labels[0];
    if (labels.length <= 3) return `${labels.join(" + ")} (Combined)`;
    return `${labels.slice(0, 2).join(" + ")} +${labels.length - 2} more (Combined)`;
  }, [selectedAppIds, applications, consoleRequestsCount, unboundApiKeyRequestsCount]);

  const workloadChannels = useMemo(
    () =>
      buildWorkloadChannels({
        providers,
        models,
        usage: scopedUsage,
        telemetry,
        applications: scopedApplications,
        agents,
        pipelines,
        pipelineExecutions,
        mcpServers,
        copilotCaps,
      }),
    [
      providers,
      models,
      scopedUsage,
      telemetry,
      scopedApplications,
      agents,
      pipelines,
      pipelineExecutions,
      mcpServers,
      copilotCaps,
    ]
  );

  const trafficSummary = useMemo(() => computeTrafficShareAnalytics(scopedUsage), [scopedUsage]);
  const providerDist = useMemo(() => buildProviderDistribution(scopedUsage, models), [scopedUsage, models]);

  const gatewayOps = useMemo(
    () =>
      computeGatewayOperationsSnapshot({
        providers,
        usage: scopedUsage,
        requestTraces: scopedTraces,
        applications,
        apiKeys,
        routingPolicies,
        circuits,
        budgets,
        cacheStats,
      }),
    [
      providers,
      scopedUsage,
      scopedTraces,
      applications,
      apiKeys,
      routingPolicies,
      circuits,
      budgets,
      cacheStats,
    ]
  );

  const providerRequestCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const u of scopedUsage) {
      out[u.servingProvider] = (out[u.servingProvider] ?? 0) + 1;
    }
    return out;
  }, [scopedUsage]);

  const appNameById = useMemo(
    () => new Map(applications.map((a) => [a.applicationId, a.name])),
    [applications]
  );

  // Open full 4-stage persisted trace drawer when clicking any live request
  async function openRequestTrace(record: UsageMeteringRecord) {
    if (!activeTenantId) return;
    setDeepDive({
      eyebrow: "Live Request Execution Trace",
      title: `${record.servingProvider}/${record.modelId}`,
      subtitle: `Request ID: ${record.requestId}`,
      accentColor: getProviderPalette(record.servingProvider).hex,
      traceLoading: true,
      kpis: [
        { label: "Latency", value: `${Math.round(record.latencyMs)} ms` },
        { label: "Total Tokens", value: record.totalTokens.toLocaleString() },
        {
          label: "Est. Cost",
          value: formatUsdCost(resolveRecordCostUsd(record)),
        },
      ],
      actionLabel: "Open Observability",
      actionSection: "observability",
    });

    try {
      const token = await getIdToken();
      const trace = await gatewayApi.getRequestTrace(token, activeTenantId, record.requestId);
      setDeepDive((prev) =>
        prev ? { ...prev, traceLoading: false, requestTrace: trace } : null
      );
    } catch {
      setDeepDive((prev) =>
        prev
          ? {
            ...prev,
            traceLoading: false,
            itemsTitle: "Metered Usage Record",
            items: [
              {
                id: record.usageId,
                title: `${record.servingProvider}/${record.modelId}`,
                subtitle: `${record.inputTokens} prompt / ${record.outputTokens} completion tokens · ${record.latencyMs} ms`,
                badge: record.status,
                badgeTone: record.status === "succeeded" ? "emerald" : "rose",
              },
            ],
          }
          : null
      );
    }
  }

  async function openRequestTraceById(requestId: string) {
    const matchedUsage = reconciledUsage.find((u) => u.requestId === requestId);
    if (matchedUsage) {
      await openRequestTrace(matchedUsage);
      return;
    }
    if (!activeTenantId) return;
    const localTrace = requestTraces.find((t) => t.requestId === requestId);
    if (localTrace) {
      setDeepDive({
        eyebrow: "Live Request Execution Trace",
        title: `${localTrace.servingProvider}/${localTrace.resolvedModelId}`,
        subtitle: `Request ID: ${localTrace.requestId}`,
        accentColor: getProviderPalette(localTrace.servingProvider).hex,
        requestTrace: localTrace,
        actionLabel: "Open AI Gateway",
        actionSection: "ai-gateway",
      });
      return;
    }
    try {
      const token = await getIdToken();
      const trace = await gatewayApi.getRequestTrace(token, activeTenantId, requestId);
      setDeepDive({
        eyebrow: "Live Request Execution Trace",
        title: `${trace.servingProvider}/${trace.resolvedModelId}`,
        subtitle: `Request ID: ${trace.requestId}`,
        accentColor: getProviderPalette(trace.servingProvider).hex,
        requestTrace: trace,
        actionLabel: "Open AI Gateway",
        actionSection: "ai-gateway",
      });
    } catch {
      // ignore unavailable trace
    }
  }

  function openWorkloadDeepDive(ch: WorkloadChannelSummary) {
    const provMap = new Map<string, number>();
    for (const item of ch.liveItems) {
      const p = item.provider || "routellm";
      provMap.set(p, (provMap.get(p) ?? 0) + 1);
    }
    const breakdownDonut = Array.from(provMap.entries()).map(([p, count], idx) => ({
      id: p,
      label: getProviderPalette(p, idx).label,
      value: count,
      color: getProviderPalette(p, idx).hex,
    }));

    setDeepDive({
      eyebrow: `Real-Time Workload Channel · ${ch.shortLabel}`,
      title: ch.title,
      subtitle: ch.subtitle,
      accentColor: ch.color,
      kpis: [
        {
          label: `Active ${ch.activeAssetsUnit}`,
          value: String(ch.activeAssetsCount),
          hint: "Live Firestore / manifest",
          detail: {
            eyebrow: `${ch.title} · Active Assets`,
            title: `Active ${ch.activeAssetsUnit} (${ch.activeAssetsCount})`,
            subtitle: ch.subtitle,
            accentColor: ch.color,
            itemsTitle: `Live ${ch.title} Entities`,
            items: ch.liveItems.map((it) => ({
              id: `sub-${it.id}`,
              title: it.name,
              subtitle: it.detail,
              badge: it.status,
              badgeTone: "indigo" as const,
            })),
            actionLabel: `Manage ${ch.shortLabel}`,
            actionSection: ch.targetSection,
          },
        },
        {
          label: "Routed Executions",
          value: String(ch.routedRequestsCount),
          hint: "Recent metered calls",
          detail: {
            eyebrow: `${ch.title} · Routed Traffic`,
            title: `Routed Executions (${ch.routedUsage.length})`,
            subtitle: "Click any execution below to inspect its 4-stage trace.",
            accentColor: ch.color,
            itemsTitle: `Live ${ch.shortLabel} Calls`,
            items: ch.routedUsage.slice(0, 25).map((u) => ({
              id: `sub-u-${u.usageId}`,
              title: `${u.servingProvider}/${u.modelId}`,
              subtitle: `${u.inputTokens} in / ${u.outputTokens} out · Cost: ${formatUsdCost(resolveRecordCostUsd(u))}`,
              badge: u.status,
              badgeTone: (u.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
              metric: `${Math.round(u.latencyMs)} ms`,
              onClick: () => void openRequestTrace(u),
            })),
            actionLabel: "Open Observability",
            actionSection: "observability",
          },
        },
        {
          label: "Avg Latency",
          value: ch.avgLatencyMs != null ? `${ch.avgLatencyMs} ms` : "Ready",
          hint: ch.totalTokens > 0 ? `${ch.totalTokens.toLocaleString()} tokens` : "Standby",
          detail: {
            eyebrow: `${ch.title} · Latency Profile`,
            title: `Latency Ranking (${ch.avgLatencyMs != null ? `${ch.avgLatencyMs} ms avg` : "Standby"})`,
            subtitle: `Total metered volume: ${ch.totalTokens.toLocaleString()} tokens.`,
            accentColor: ch.color,
            itemsTitle: "Slowest Executions First",
            items: [...ch.routedUsage]
              .sort((a, b) => b.latencyMs - a.latencyMs)
              .slice(0, 25)
              .map((u) => ({
                id: `sub-lat-${u.usageId}`,
                title: `${u.servingProvider}/${u.modelId}`,
                subtitle: `${u.totalTokens.toLocaleString()} tok · Cost: ${formatUsdCost(resolveRecordCostUsd(u))}`,
                badge: u.status,
                badgeTone: (u.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
                metric: `${Math.round(u.latencyMs)} ms`,
                onClick: () => void openRequestTrace(u),
              })),
            actionLabel: "Open Observability",
            actionSection: "observability",
          },
        },
      ],
      donut:
        breakdownDonut.length > 0
          ? {
            title: `${ch.title} Breakdown`,
            centerLabel: ch.activeAssetsUnit,
            data: breakdownDonut,
          }
          : undefined,
      itemsTitle: `Active ${ch.title} Entities & Routes`,
      items: [
        ...ch.routedUsage.slice(0, 6).map((u) => ({
          id: `u-${u.usageId}`,
          title: `${u.servingProvider}/${u.modelId}`,
          subtitle: `Routed call · ${u.totalTokens} tokens · ${Math.round(u.latencyMs)} ms`,
          badge: u.status,
          badgeTone: (u.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
          metric: `${Math.round(u.latencyMs)} ms`,
          onClick: () => void openRequestTrace(u),
        })),
        ...ch.liveItems.map((it) => ({
          id: it.id,
          title: it.name,
          subtitle: it.detail,
          badge: it.status,
          badgeTone: "indigo" as const,
        })),
      ],
      actionLabel: `Manage ${ch.shortLabel}`,
      actionSection: ch.targetSection,
    });
  }

  function buildProviderDeepDiveItem(p: ProviderConnectionRecord) {
    const link = buildProviderConnectionLinks(p, {
      applications,
      apiKeys,
      agents,
      usage,
    });
    const tags: DeepDiveTag[] = [];
    for (const lp of link.livePlatforms.slice(0, 4)) {
      tags.push({ label: `Live App: ${lp.name} (${lp.requests} req)`, tone: "emerald" });
    }
    for (const ap of link.authorizedPlatforms.slice(0, 4)) {
      tags.push({ label: `Connected App: ${ap.name}`, tone: "indigo" });
    }
    for (const k of link.boundApiKeys.slice(0, 3)) {
      tags.push({ label: `Key: ${k.label} (${k.keyPrefix}_••)`, tone: "cyan" });
    }
    for (const m of link.activeModels.slice(0, 4)) {
      tags.push({ label: `Active Model: ${m.modelId} (${m.requests})`, tone: "amber" });
    }
    if (link.boundAgents.length > 0) {
      tags.push({
        label: `Agents: ${link.boundAgents
          .slice(0, 2)
          .map((a) => a.name)
          .join(", ")}`,
        tone: "indigo",
      });
    }
    if (tags.length === 0) {
      tags.push({
        label: link.isServing ? "No apps or keys bound yet" : "0 apps connected (bypassed)",
        tone: link.isServing ? "slate" : "rose",
      });
    }

    return {
      id: p.connectionId,
      title: `${p.name} (${p.servingProvider})`,
      subtitle: link.upstreamSummary,
      badge: p.enabled ? p.healthStatus : "disabled",
      badgeTone: (!p.enabled
        ? "slate"
        : p.healthStatus === "healthy"
          ? "emerald"
          : p.healthStatus === "unhealthy"
            ? "rose"
            : "amber") as "emerald" | "rose" | "amber" | "slate",
      metric:
        p.lastLatencyMs != null
          ? `${Math.round(p.lastLatencyMs)} ms · ${link.routedRequestsCount} req`
          : `${link.routedRequestsCount} req`,
      detailLines: [
        `Connected To: ${link.connectionSummary}`,
        `Connection ID: ${p.connectionId}${p.region ? ` · Region: ${p.region}` : ""} · Priority: ${p.priority}`,
      ],
      tags,
      errorNote: link.errorSummary ? `Last Error: ${link.errorSummary}` : null,
      onClick: onNavigate
        ? () => {
          onNavigate("providers");
          setDeepDive(null);
        }
        : undefined,
    };
  }

  function openModelDeepDive(modelKey: string) {
    setDeepDive(
      buildModelDeepDive({
        modelKey,
        models,
        usage: scopedUsage,
        applications,
        onInspectUsage: (u) => void openRequestTrace(u),
      })
    );
  }

  function openApplicationDeepDive(app: ApplicationRecord) {
    setDeepDive(
      buildApplicationDeepDive({
        app,
        project: app.projectId ? projectById.get(app.projectId) ?? null : null,
        usage,
        requestTraces,
        apiKeys,
        models,
        onInspectUsage: (u) => void openRequestTrace(u),
        onSelectAppScope: (appId) => {
          setSelectedAppIds([appId]);
          setDeepDive(null);
        },
        onNavigate: (sec) => {
          onNavigate?.(sec);
          setDeepDive(null);
        },
      })
    );
  }

  function openProjectDeepDive(project: ProjectRecord) {
    setDeepDive(
      buildProjectDeepDive({
        project,
        applications,
        usage,
        requestTraces,
        apiKeys,
        models,
        onInspectUsage: (u) => void openRequestTrace(u),
        onSelectAppScope: (appId) => {
          setSelectedAppIds([appId]);
          setDeepDive(null);
        },
        onSelectProjectApps: (appIds) => {
          setSelectedAppIds(appIds);
          setDeepDive(null);
        },
        onNavigate: (sec) => {
          onNavigate?.(sec);
          setDeepDive(null);
        },
      })
    );
  }

  function openResourceDeepDive(
    resourceId: "projects" | "applications" | "api-keys" | "members"
  ) {
    if (resourceId === "projects") {
      setDeepDive({
        eyebrow: "Tenant Workspace Resource",
        title: `Projects (${projects.length})`,
        subtitle:
          "Click any project below to inspect all linked applications (e.g. famio.us, elitebooks) and their individual live metrics.",
        accentColor: "#4f46e5",
        kpis: [
          {
            label: "Total Projects",
            value: String(projects.length),
            hint: "All environments",
            onClick: () => {
              onNavigate?.("applications");
              setDeepDive(null);
            },
          },
          {
            label: "Production",
            value: String(projects.filter((p) => p.environment === "production").length),
            hint: "Live production tier",
            detail: {
              eyebrow: "Workspace Resource · Production Filter",
              title: `Production Projects (${projects.filter((p) => p.environment === "production").length})`,
              subtitle: "Click any production project to inspect its linked applications.",
              accentColor: "#10b981",
              itemsTitle: "Production Projects",
              items: projects
                .filter((p) => p.environment === "production")
                .map((p) => {
                  const linked = applications.filter((a) => a.projectId === p.projectId);
                  return {
                    id: `prod-${p.projectId}`,
                    title: p.name,
                    subtitle: `${linked.length} linked app(s): ${linked.map((a) => a.name).join(", ") || "None"
                      }`,
                    badge: p.environment,
                    badgeTone: "emerald" as const,
                    detail: buildProjectDeepDive({
                      project: p,
                      applications,
                      usage,
                      requestTraces,
                      apiKeys,
                      models,
                      onInspectUsage: (u) => void openRequestTrace(u),
                      onSelectAppScope: (appId) => {
                        setSelectedAppIds([appId]);
                        setDeepDive(null);
                      },
                      onSelectProjectApps: (appIds) => {
                        setSelectedAppIds(appIds);
                        setDeepDive(null);
                      },
                      onNavigate: (sec) => {
                        onNavigate?.(sec);
                        setDeepDive(null);
                      },
                    }),
                  };
                }),
              actionLabel: "Manage Projects",
              actionSection: "applications",
            },
          },
          {
            label: "Connected Apps",
            value: String(applications.length),
            hint: "Inspect every app",
            onClick: () => openResourceDeepDive("applications"),
          },
        ],
        itemsTitle: "Registered Projects (Click Any Project for Individual App Metrics)",
        items: projects.map((p) => {
          const linked = applications.filter((a) => a.projectId === p.projectId);
          const projReqs = linked.reduce(
            (acc, a) => acc + (platformStatsById.get(a.applicationId)?.requests ?? 0),
            0
          );
          const projTokens = linked.reduce(
            (acc, a) => acc + (platformStatsById.get(a.applicationId)?.totalTokens ?? 0),
            0
          );
          return {
            id: p.projectId,
            title: p.name,
            subtitle: `${p.environment} · ${linked.length} app${linked.length === 1 ? "" : "s"} · ${projReqs.toLocaleString()} req · ${projTokens.toLocaleString()} tok · ${p.projectId}`,
            badge: p.environment,
            badgeTone: p.environment === "production" ? "emerald" : "indigo",
            metric: `${linked.length} app${linked.length === 1 ? "" : "s"}`,
            tags:
              linked.length > 0
                ? linked.map((a) => ({
                  label: `${a.name} (${platformStatsById.get(a.applicationId)?.requests ?? 0} req)`,
                  tone: "indigo" as const,
                }))
                : [{ label: "No linked apps yet", tone: "slate" as const }],
            detail: buildProjectDeepDive({
              project: p,
              applications,
              usage,
              requestTraces,
              apiKeys,
              models,
              onInspectUsage: (u) => void openRequestTrace(u),
              onSelectAppScope: (appId) => {
                setSelectedAppIds([appId]);
                setDeepDive(null);
              },
              onSelectProjectApps: (appIds) => {
                setSelectedAppIds(appIds);
                setDeepDive(null);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            }),
          };
        }),
        actionLabel: "Manage Projects & Apps",
        actionSection: "applications",
      });
      return;
    }

    if (resourceId === "applications") {
      setDeepDive({
        eyebrow: "Connected Platforms & Applications",
        title: `Applications (${applications.length})`,
        subtitle:
          "Every registered platform with its individual live metrics. Click any app for a complete deep dive or to filter Overview to that app.",
        accentColor: "#06b6d4",
        kpis: [
          {
            label: "Active Platforms",
            value: String(applications.filter((a) => a.status === "active").length),
            hint: `${applications.length} registered`,
            onClick: () => {
              onNavigate?.("applications");
              setDeepDive(null);
            },
          },
          {
            label: "Active Virtual Keys",
            value: String(apiKeys.filter((k) => k.status === "active").length),
            hint: "Inspect keys",
            onClick: () => openResourceDeepDive("api-keys"),
          },
          {
            label: "Routed Calls",
            value: String(metrics?.totalRequests ?? usage.length),
            hint: "Inspect live calls",
            onClick: () => openKpiDeepDive("requests"),
          },
        ],
        itemsTitle: "Registered Applications — Individual Metrics (Click Any App to Drill In)",
        items: applications.map((app) => {
          const s = platformStatsById.get(app.applicationId);
          const proj = app.projectId ? projectById.get(app.projectId) ?? null : null;
          const appKeys = getKeysForApplication(app, apiKeys, applications);
          return {
            id: app.applicationId,
            title: app.name,
            subtitle: `${s?.requests ?? 0} req · ${(s?.totalTokens ?? 0).toLocaleString()} tok · Est. ${formatUsdCost(s?.costUsd)}${s?.avgLatencyMs != null ? ` · ${s.avgLatencyMs} ms avg` : ""
              }`,
            badge: app.status === "active" ? "connected" : "paused",
            badgeTone: app.status === "active" ? "emerald" : "amber",
            metric: `${s?.requests ?? 0} req`,
            detailLines: [
              `ID: ${app.applicationId} · Profile: ${app.defaultRoutingProfile}${proj ? ` · Project: ${proj.name} (${proj.environment})` : ""
              }`,
            ],
            tags: [
              ...(proj ? [{ label: `Project: ${proj.name}`, tone: "indigo" as const }] : []),
              {
                label: `${appKeys.filter((k) => k.status === "active").length} active key(s)`,
                tone: "cyan" as const,
              },
              ...(app.monthlyBudgetUsd != null
                ? [{ label: `Budget $${app.monthlyBudgetUsd}/mo`, tone: "amber" as const }]
                : [{ label: "No monthly cap", tone: "slate" as const }]),
            ],
            detail: buildApplicationDeepDive({
              app,
              project: proj,
              usage,
              requestTraces,
              apiKeys,
              models,
              onInspectUsage: (u) => void openRequestTrace(u),
              onSelectAppScope: (appId) => {
                setSelectedAppIds([appId]);
                setDeepDive(null);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            }),
          };
        }),
        actionLabel: "Open Applications & Setup Wizard",
        actionSection: "applications",
      });
      return;
    }

    if (resourceId === "api-keys") {
      const activeKeys = apiKeys.filter((k) => k.status === "active");
      setDeepDive({
        eyebrow: "Gateway Virtual Key Security",
        title: `Active API Keys (${activeKeys.length})`,
        subtitle:
          "HMAC-SHA256 virtual keys with tenant isolation, per-key rate limits, expiration schedules, and rotation telemetry.",
        accentColor: "#10b981",
        kpis: [
          {
            label: "Active Keys",
            value: String(activeKeys.length),
            hint: "Authorized for gateway",
            detail: {
              eyebrow: "Virtual Keys · Active Filter",
              title: `Active Virtual Keys (${activeKeys.length})`,
              subtitle: "Keys currently permitted to authenticate gateway requests.",
              accentColor: "#10b981",
              itemsTitle: "Active Keys",
              items: activeKeys.map((k) => ({
                id: `ak-${k.keyId}`,
                title: `${k.label} (${k.keyPrefix}_••••)`,
                subtitle: `Scopes: ${k.scopes.join(", ")}`,
                badge: k.status,
                badgeTone: "emerald" as const,
                metric: `${k.requestCount ?? 0} req`,
                onClick: () => {
                  onNavigate?.("api-management");
                  setDeepDive(null);
                },
              })),
              actionLabel: "Manage API Keys",
              actionSection: "api-management",
            },
          },
          {
            label: "Total Issued",
            value: String(apiKeys.length),
            hint: `${apiKeys.length - activeKeys.length} revoked / expired`,
            onClick: () => {
              onNavigate?.("api-management");
              setDeepDive(null);
            },
          },
          {
            label: "Key Requests",
            value: apiKeys.reduce((acc, k) => acc + (k.requestCount ?? 0), 0).toLocaleString(),
            hint: "Inspect ingress calls",
            onClick: () =>
              handleTopologyNodeSelect({ kind: "stage", id: "stage-1", label: "Stage 1" }),
          },
        ],
        itemsTitle: "Tenant Virtual Keys",
        items: apiKeys.map((k) => ({
          id: k.keyId,
          title: `${k.label} (${k.keyPrefix}_••••)`,
          subtitle: `Scopes: ${k.scopes.join(", ")} · Last used: ${k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : "Never"
            }`,
          badge: k.status,
          badgeTone: k.status === "active" ? "emerald" : "rose",
          metric: `${k.requestCount ?? 0} req`,
          tags: [
            ...(k.rateLimitRpm ? [{ label: `${k.rateLimitRpm} RPM`, tone: "cyan" as const }] : []),
            ...(k.budgetLimitUsd != null
              ? [{ label: `$${k.budgetLimitUsd} cap`, tone: "amber" as const }]
              : []),
            {
              label: k.expiresAt
                ? `Expires ${new Date(k.expiresAt).toLocaleDateString()}`
                : "Never expires",
              tone: "slate" as const,
            },
          ],
          onClick: () => {
            onNavigate?.("api-management");
            setDeepDive(null);
          },
        })),
        actionLabel: "Manage API Keys",
        actionSection: "api-management",
      });
      return;
    }

    setDeepDive({
      eyebrow: "Tenant Access Control & RBAC",
      title: `Tenant Members (${members.length || metrics?.membersCount || 0})`,
      subtitle:
        "Firebase-authenticated users authorized inside this isolated tenant workspace and their assigned RBAC roles.",
      accentColor: "#8b5cf6",
      kpis: [
        {
          label: "Members",
          value: String(members.length || metrics?.membersCount || 0),
          hint: "Manage RBAC",
          onClick: () => {
            onNavigate?.("organizations");
            setDeepDive(null);
          },
        },
        {
          label: "Owners & Admins",
          value: String(
            members.filter((m) => m.role === "owner" || m.role === "admin").length
          ),
          hint: "Elevated roles",
          detail: {
            eyebrow: "Tenant RBAC · Elevated Access",
            title: `Owners & Admins (${members.filter((m) => m.role === "owner" || m.role === "admin").length})`,
            subtitle: "Members with tenant configuration and key management authority.",
            accentColor: "#8b5cf6",
            itemsTitle: "Privileged Members",
            items: members
              .filter((m) => m.role === "owner" || m.role === "admin")
              .map((m) => ({
                id: `priv-${m.uid}`,
                title: m.displayName || m.email || m.uid,
                subtitle: m.email ?? m.uid,
                badge: m.role,
                badgeTone: "indigo" as const,
              })),
            actionLabel: "Manage Organization",
            actionSection: "organizations",
          },
        },
        {
          label: "Tenant Type",
          value: metrics?.tenantType ?? "personal",
          hint: "Isolated scope",
          onClick: () => {
            onNavigate?.("organizations");
            setDeepDive(null);
          },
        },
      ],
      itemsTitle: "Authorized Workspace Members",
      items: members.map((m) => ({
        id: m.uid,
        title: m.displayName || m.email || m.uid,
        subtitle: `${m.email ?? "No email"} · UID: ${m.uid}`,
        badge: m.role,
        badgeTone: m.role === "owner" || m.role === "admin" ? "indigo" : "cyan",
        metric: m.status,
        onClick: () => {
          onNavigate?.("organizations");
          setDeepDive(null);
        },
      })),
      actionLabel: "Manage Organization & Members",
      actionSection: "organizations",
    });
  }

  function openKpiDeepDive(kpiId: string) {
    if (kpiId === "providers") {
      setDeepDive({
        eyebrow: "Connected Serving Infrastructure",
        title: `Active Providers (${providers.length})`,
        subtitle:
          "Each card shows its upstream API target, masked key, and exactly which Connected Platforms, Virtual Keys, Agents, and Active Models route through it.",
        accentColor: "#2563eb",
        kpis: [
          {
            label: "Healthy",
            value: String(providers.filter((p) => p.healthStatus === "healthy").length),
            hint: `${providers.filter((p) => p.healthStatus === "unhealthy").length} unhealthy`,
            detail: {
              eyebrow: "Provider Health Filter",
              title: `Healthy Endpoints (${providers.filter((p) => p.healthStatus === "healthy").length})`,
              subtitle: "Verified serving hubs actively eligible for routing.",
              accentColor: "#10b981",
              itemsTitle: "Healthy Provider Connections",
              items: providers
                .filter((p) => p.healthStatus === "healthy")
                .map((p) => buildProviderDeepDiveItem(p)),
              actionLabel: "Manage Providers",
              actionSection: "providers",
            },
          },
          {
            label: "Connected Platforms",
            value: String(applications.filter((a) => a.status === "active").length),
            hint: "Inspect apps",
            onClick: () => openResourceDeepDive("applications"),
          },
          {
            label: "Total Traffic",
            value: String(metrics?.totalRequests ?? 0),
            hint: "Inspect live calls",
            onClick: () => openKpiDeepDive("requests"),
          },
        ],
        donut: {
          title: "Provider Model & Traffic Share",
          centerLabel: providerDist.mode === "traffic" ? "Calls" : "Models",
          data: providerDist.data,
          onSliceClick: (d) =>
            handleTopologyNodeSelect({ kind: "provider", id: d.id, label: d.label }),
        },
        itemsTitle: "Connected Tenant Providers",
        items: providers.map((p) => buildProviderDeepDiveItem(p)),
        actionLabel: "Manage Providers",
        actionSection: "providers",
      });
      return;
    }

    if (kpiId === "models") {
      const enabledModels = models.filter((m) => m.enabled);
      setDeepDive({
        eyebrow: "Live Firestore Model Catalog",
        title: `Available Models (${enabledModels.length})`,
        subtitle: "All enabled LLM, reasoning, vision, voice, TTS, STT, and embedding candidates.",
        accentColor: "#8b5cf6",
        donut: {
          title: "Models by Provider",
          centerLabel: "Models",
          data: buildProviderDistribution([], models).data,
        },
        itemsTitle: "Enabled Models (Click Any Model to Inspect Telemetry)",
        items: enabledModels.slice(0, 40).map((m) => ({
          id: m.entryId,
          title: `${m.servingProvider}/${m.modelId}`,
          subtitle: `Family: ${m.modelFamily} · Modalities: ${m.modalities.join(", ")}`,
          badge: m.modelFamily,
          badgeTone: "cyan",
          metric: m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k ctx` : undefined,
          onClick: () => openModelDeepDive(`${m.servingProvider}/${m.modelId}`),
        })),
        actionLabel: "Browse Model Marketplace",
        actionSection: "model-marketplace",
      });
      return;
    }

    if (kpiId === "footprint") {
      setDeepDive({
        eyebrow: "Active Runtime Footprint",
        title: `Active Models (${trafficSummary.models.length}) & Providers (${trafficSummary.providers.length})`,
        subtitle:
          "Only models and providers that have actively processed live traffic. Click any model row for its dedicated deep dive.",
        accentColor: "#dc2626",
        kpis: [
          {
            label: "Active Models",
            value: String(trafficSummary.models.length),
            hint: "View full catalog",
            onClick: () => openKpiDeepDive("models"),
          },
          {
            label: "Active Providers",
            value: String(trafficSummary.providers.length),
            hint: "Inspect providers",
            onClick: () => openKpiDeepDive("providers"),
          },
          {
            label: "Total Calls",
            value: trafficSummary.totalRequests.toLocaleString(),
            hint: "Inspect live calls",
            onClick: () => openKpiDeepDive("requests"),
          },
        ],
        donut:
          trafficSummary.models.length > 0
            ? {
              title: "Active Model Traffic Distribution",
              centerLabel: "Calls",
              data: trafficSummary.models.slice(0, 6).map((m, idx) => ({
                id: m.key,
                label: m.modelId,
                value: m.requests,
                color: getProviderPalette(m.provider, idx).hex,
              })),
              onSliceClick: (d) => openModelDeepDive(d.id),
            }
            : undefined,
        itemsTitle: "Active Models Currently Serving Traffic (Click to Drill In)",
        items: trafficSummary.models.map((m) => ({
          id: m.key,
          title: `${m.provider}/${m.modelId}`,
          subtitle: `${m.requests} req (${m.trafficSharePct.toFixed(1)}% share) · ${m.totalTokens.toLocaleString()} tok · Est. ${formatUsdCost(m.costUsd)}`,
          badge: `${m.successRatePct.toFixed(0)}% ok`,
          badgeTone: "emerald" as const,
          metric: m.avgLatencyMs != null ? `${m.avgLatencyMs} ms` : undefined,
          onClick: () => openModelDeepDive(m.key),
        })),
        actionLabel: "Open Model Registry",
        actionSection: "model-registry",
      });
      return;
    }

    if (kpiId === "requests" || kpiId === "latency" || kpiId === "tokens" || kpiId === "cost") {
      const scopedReqTotal = isFilteredScope
        ? trafficSummary.totalRequests
        : (metrics?.totalRequests ?? trafficSummary.totalRequests);
      const scopedTokTotal = isFilteredScope
        ? trafficSummary.totalTokens
        : (metrics?.totalTokens ?? trafficSummary.totalTokens);
      const scopedLat = isFilteredScope
        ? trafficSummary.avgLatencyMs
        : (metrics?.averageLatencyMs ?? trafficSummary.avgLatencyMs);
      const scopedSuccPct = isFilteredScope
        ? trafficSummary.totalRequests > 0
          ? (trafficSummary.succeededRequests / trafficSummary.totalRequests) * 100
          : null
        : metrics?.successRate != null
          ? metrics.successRate * 100
          : null;
      const displayCost = isFilteredScope
        ? trafficSummary.totalCostUsd
        : metrics && metrics.estimatedCostUsd > 0
          ? metrics.estimatedCostUsd
          : (trafficSummary.totalCostUsd ?? metrics?.estimatedCostUsd ?? null);
      setDeepDive({
        eyebrow: `Real-Time Gateway Telemetry · ${activeScopeSummary}`,
        title:
          kpiId === "requests"
            ? `Total Routed Requests (${scopedReqTotal.toLocaleString()})`
            : kpiId === "latency"
              ? `Latency & Reliability (${scopedLat != null ? `${Math.round(scopedLat)} ms` : "Ready"})`
              : kpiId === "tokens"
                ? `Metered Token Volume (${scopedTokTotal.toLocaleString()})`
                : `Estimated Spend (${formatUsdCost(displayCost)})`,
        subtitle: "Click any execution row below to inspect its persisted 4-stage routing trace.",
        accentColor: kpiId === "cost" ? "#10b981" : kpiId === "latency" ? "#f59e0b" : "#06b6d4",
        kpis: [
          {
            label: "Total Requests",
            value: scopedReqTotal.toLocaleString(),
            hint: "Inspect Stage 1 ingress",
            onClick: () =>
              handleTopologyNodeSelect({ kind: "stage", id: "stage-1", label: "Stage 1" }),
          },
          {
            label: "Total Tokens",
            value: scopedTokTotal.toLocaleString(),
            hint: "Inspect Stage 2 tokens",
            onClick: () =>
              handleTopologyNodeSelect({ kind: "stage", id: "stage-2", label: "Stage 2" }),
          },
          {
            label: kpiId === "cost" ? "Est. Spend" : "Success Rate",
            value:
              kpiId === "cost"
                ? formatUsdCost(displayCost)
                : scopedSuccPct != null
                  ? `${scopedSuccPct.toFixed(1)}%`
                  : "100%",
            hint: "Inspect Stage 4 outcomes",
            onClick: () =>
              handleTopologyNodeSelect({ kind: "stage", id: "stage-4", label: "Stage 4" }),
          },
        ],
        bars: {
          title:
            kpiId === "tokens"
              ? "Token Consumption by Model"
              : "Average Latency by Model (ms)",
          unit: kpiId === "tokens" ? "tok" : "ms",
          data: buildModelPerformanceBars(
            scopedUsage,
            isFilteredScope ? [] : telemetry,
            kpiId === "tokens" ? "tokens" : "latency"
          ),
          onBarClick: (b) => openModelDeepDive(b.id),
        },
        itemsTitle: `Recent Live Gateway Executions (${scopedUsage.length})`,
        items: scopedUsage.slice(0, 20).map((u) => ({
          id: u.usageId,
          title: `${u.servingProvider}/${u.modelId}`,
          subtitle: `${u.inputTokens} in / ${u.outputTokens} out · Cost: ${formatUsdCost(resolveRecordCostUsd(u))} · req ${u.requestId}`,
          badge: u.status,
          badgeTone: u.status === "succeeded" ? "emerald" : "rose",
          metric: `${Math.round(u.latencyMs)} ms`,
          onClick: () => void openRequestTrace(u),
        })),
        actionLabel:
          kpiId === "cost" || kpiId === "tokens"
            ? "Open Cost & Usage"
            : "Open Observability",
        actionSection: kpiId === "cost" || kpiId === "tokens" ? "cost-intelligence" : "observability",
      });
    }
  }

  function handleTopologyNodeSelect(node: TopologyNodeSelection) {
    if (node.kind === "ingress") {
      const target = workloadChannels.find((c) => c.id === node.id) ?? workloadChannels[0];
      if (target) openWorkloadDeepDive(target);
      return;
    }
    if (node.kind === "provider") {
      if (node.id === "all") {
        openKpiDeepDive("providers");
        return;
      }
      const matchedProviders = providers.filter((p) => p.servingProvider === node.id);
      const matchedModels = models.filter((m) => m.servingProvider === node.id && m.enabled);
      const matchedUsage = usage.filter((u) => u.servingProvider === node.id);
      const pal = getProviderPalette(node.id);
      setDeepDive({
        eyebrow: "Serving Provider Node",
        title: `${node.label} Pipeline Node`,
        subtitle:
          matchedProviders.length > 0
            ? `${matchedProviders.length} connected endpoint(s) · ${matchedModels.length} enabled models · showing connected platforms, keys & active models`
            : "Supported RouteLLM provider — connect your BYOK key to activate.",
        accentColor: pal.hex,
        kpis: [
          {
            label: "Connections",
            value: String(matchedProviders.length),
            hint: "Manage endpoints",
            onClick: () => {
              onNavigate?.("providers");
              setDeepDive(null);
            },
          },
          {
            label: "Enabled Models",
            value: String(matchedModels.length),
            hint: "Browse models",
            detail: {
              eyebrow: `${node.label} · Enabled Models`,
              title: `${node.label} Catalog (${matchedModels.length})`,
              subtitle: "Click any model to inspect its dedicated telemetry.",
              accentColor: pal.hex,
              itemsTitle: "Discovered & Enabled Models (Top 40)",
              items: matchedModels.slice(0, 40).map((m) => ({
                id: `pm-${m.entryId}`,
                title: `${m.servingProvider}/${m.modelId}`,
                subtitle: `Family: ${m.modelFamily} · Modalities: ${m.modalities.join(", ")}`,
                badge: m.modelFamily,
                badgeTone: "cyan" as const,
                onClick: () => openModelDeepDive(`${m.servingProvider}/${m.modelId}`),
              })),
              actionLabel: "Open Model Marketplace",
              actionSection: "model-marketplace",
            },
          },
          {
            label: "Recent Calls",
            value: String(matchedUsage.length),
            hint: "Inspect live traces",
            detail: {
              eyebrow: `${node.label} · Live Executions`,
              title: `Recent ${node.label} Calls (${matchedUsage.length})`,
              subtitle: "Click any request to open its persisted 4-stage trace.",
              accentColor: pal.hex,
              itemsTitle: "Executed Requests",
              items: matchedUsage.slice(0, 25).map((u) => ({
                id: `pu-${u.usageId}`,
                title: `${u.servingProvider}/${u.modelId}`,
                subtitle: `${u.inputTokens} in / ${u.outputTokens} out · Cost: ${formatUsdCost(resolveRecordCostUsd(u))}`,
                badge: u.status,
                badgeTone: (u.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
                metric: `${Math.round(u.latencyMs)} ms`,
                onClick: () => void openRequestTrace(u),
              })),
              actionLabel: "Open Observability",
              actionSection: "observability",
            },
          },
        ],
        itemsTitle:
          matchedProviders.length > 0 ? "Provider Endpoints & Connected Sources" : "Provider Status",
        items: matchedProviders.map((p) => buildProviderDeepDiveItem(p)),
        actionLabel: "Configure Providers",
        actionSection: "providers",
      });
      return;
    }
    if (node.kind === "stage") {
      setDeepDive(
        buildCoreStageDeepDive({
          stageId: node.id,
          providers,
          models,
          usage: scopedUsage,
          requestTraces: scopedTraces,
          applications: scopedApplications,
          apiKeys,
          agents,
          routingPolicies,
          telemetry: isFilteredScope ? [] : telemetry,
          onInspectUsage: (u) => void openRequestTrace(u),
          onNavigate: (sec) => {
            onNavigate?.(sec);
            setDeepDive(null);
          },
        })
      );
    }
  }

  const unifiedEndpoint = `${GATEWAY_URL}/v1/chat/completions`;
  const activeSnippet = (() => {
    if (codeTab === "python") {
      return `from routellm_sdk import RouteLLMClient

client = RouteLLMClient(base_url="${GATEWAY_URL}", api_key="rllm_live_YOUR_KEY")
res = client.chat_completions(
    model="auto",
    routing_profile="balanced",
    messages=[{"role": "user", "content": "Route across my connected providers."}],
)
print(res["choices"][0]["message"]["content"])`;
    }
    if (codeTab === "ts") {
      return `import { RouteLLMClient } from "@routellm/sdk";

const routellm = new RouteLLMClient({
  baseUrl: "${GATEWAY_URL}",
  apiKey: process.env.ROUTELLM_API_KEY!,
});

const out = await routellm.chatCompletions({
  model: "auto",
  routing_profile: "lowest_cost",
  messages: [{ role: "user", content: "Summarize quarterly telemetry." }],
});`;
    }
    if (codeTab === "openai") {
      return `from openai import OpenAI

client = OpenAI(
    base_url="${GATEWAY_URL}/v1",
    api_key="rllm_live_YOUR_KEY",
)

resp = client.chat.completions.create(
    model="auto",  # or "openai/gpt-4o-mini", "anthropic/...", "coding"
    messages=[{"role": "user", "content": "Hello from RouteLLM!"}],
)`;
    }
    return `curl ${unifiedEndpoint} \\
  -H "Authorization: Bearer rllm_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "auto",
    "routing_profile": "balanced",
    "messages": [{"role": "user", "content": "Route across OpenAI, Claude, Gemini, DeepSeek, Kimi, GLM, and Llama."}]
  }'`;
  })();

  const allWorkspaceSummary = useMemo(
    () => computeTrafficShareAnalytics(reconciledUsage),
    [reconciledUsage]
  );
  const useReconciledTotals =
    isFilteredScope || reconciledUsage.length >= (metrics?.totalRequests ?? 0);

  const effectiveEstimatedCostUsd = useReconciledTotals
    ? trafficSummary.totalCostUsd
    : metrics && metrics.estimatedCostUsd > 0
      ? metrics.estimatedCostUsd
      : (trafficSummary.totalCostUsd ?? metrics?.estimatedCostUsd ?? null);

  const effectiveTotalRequests = useReconciledTotals
    ? trafficSummary.totalRequests
    : (metrics?.totalRequests ?? trafficSummary.totalRequests);
  const effectiveTotalTokens = useReconciledTotals
    ? trafficSummary.totalTokens
    : (metrics?.totalTokens ?? trafficSummary.totalTokens);
  const effectiveAvgLatency = useReconciledTotals
    ? trafficSummary.avgLatencyMs
    : (metrics?.averageLatencyMs ?? trafficSummary.avgLatencyMs);
  const effectiveSuccessRate = useReconciledTotals
    ? trafficSummary.totalRequests > 0
      ? trafficSummary.succeededRequests / trafficSummary.totalRequests
      : null
    : (metrics?.successRate ?? null);
  const allWorkspaceTotalRequests = Math.max(
    allWorkspaceSummary.totalRequests,
    metrics?.totalRequests ?? 0
  );

  const kpiCards = [
    {
      id: "requests",
      label: "Total Requests",
      value: metrics || isFilteredScope ? effectiveTotalRequests.toLocaleString() : "—",
      sub: isFilteredScope
        ? `${trafficSummary.succeededRequests} ok · ${trafficSummary.failedRequests} failed`
        : "Firestore authoritative",
      icon: Activity,
      barGradient: "from-sky-500 to-cyan-400",
      accent:
        "text-sky-700 dark:text-cyan-300 bg-sky-50 dark:bg-cyan-500/12 border-sky-200 dark:border-cyan-400/25",
    },
    {
      id: "providers",
      label: "Active Providers",
      value: isFilteredScope
        ? String(trafficSummary.providers.length || (metrics?.activeProviders ?? 0))
        : metrics
          ? String(metrics.activeProviders)
          : "—",
      sub: isFilteredScope ? "Serving selected scope" : "Connected inference hubs",
      icon: Layers,
      barGradient: "from-indigo-500 to-violet-500",
      accent:
        "text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/12 border-indigo-200 dark:border-indigo-400/25",
    },
    {
      id: "models",
      label: isFilteredScope ? "Active Models" : "Available Models",
      value: isFilteredScope
        ? String(trafficSummary.models.length)
        : metrics
          ? String(metrics.availableModels)
          : "—",
      sub: isFilteredScope
        ? `${metrics?.availableModels ?? models.length} tenant enabled`
        : "Enabled route candidates",
      icon: Cpu,
      barGradient: "from-violet-500 to-fuchsia-500",
      accent:
        "text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/12 border-violet-200 dark:border-violet-400/25",
    },
    {
      id: "tokens",
      label: "Total Tokens",
      value: metrics || isFilteredScope ? effectiveTotalTokens.toLocaleString() : "—",
      sub: isFilteredScope
        ? `${trafficSummary.totalInputTokens.toLocaleString()} in · ${trafficSummary.totalOutputTokens.toLocaleString()} out`
        : "Prompt + completion",
      icon: Database,
      barGradient: "from-cyan-500 to-teal-400",
      accent:
        "text-cyan-700 dark:text-sky-300 bg-cyan-50 dark:bg-sky-500/12 border-cyan-200 dark:border-sky-400/25",
    },
    {
      id: "cost",
      label: "Estimated Cost",
      value: metrics || isFilteredScope ? formatUsdCost(effectiveEstimatedCostUsd) : "—",
      sub:
        !isFilteredScope && metrics?.actualCostUsd != null
          ? `Actual: ${formatUsdCost(metrics.actualCostUsd)}`
          : (effectiveEstimatedCostUsd ?? 0) > 0
            ? "Provider-documented est."
            : "Verified pricing only",
      icon: DollarSign,
      barGradient: "from-emerald-500 to-teal-400",
      accent:
        "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/12 border-emerald-200 dark:border-emerald-400/25",
    },
    {
      id: "latency",
      label: "Average Latency",
      value: effectiveAvgLatency != null ? `${effectiveAvgLatency.toFixed(0)} ms` : "No data",
      sub:
        effectiveSuccessRate != null
          ? `Success ${(effectiveSuccessRate * 100).toFixed(1)}%`
          : "Awaiting live traffic",
      icon: ShieldCheck,
      barGradient: "from-amber-500 to-orange-500",
      accent:
        "text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/12 border-amber-200 dark:border-amber-400/25",
    },
  ];

  const quickActions = [
    {
      id: "applications",
      title: "Setup Your Application",
      desc: "60-second wizard: register your app, mint a scoped virtual key, copy .env + SDK code, and test live.",
      icon: Rocket,
      cta: "Launch Wizard",
      accent:
        "text-indigo-700 dark:text-cyan-300 bg-indigo-50 dark:bg-cyan-500/15 border-indigo-200 dark:border-cyan-400/30",
      hoverBorder: "hover:border-indigo-400/60 dark:hover:border-cyan-400/50",
    },
    {
      id: "ai-gateway",
      title: "Unified AI Gateway",
      desc: "Interactive live gateway hub with 4-stage pipeline visuals, charts, direct/auto invocation & SSE.",
      icon: Radio,
      cta: "Open Gateway",
      accent:
        "text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-400/30",
      hoverBorder: "hover:border-sky-400/60 dark:hover:border-sky-400/50",
    },
    {
      id: "agents",
      title: "Agents, Pipelines & MCP",
      desc: "Orchestrate autonomous agents, multi-step consensus pipelines, and governed MCP tool gateways.",
      icon: GitBranch,
      cta: "Orchestrate",
      accent:
        "text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-400/30",
      hoverBorder: "hover:border-violet-400/60 dark:hover:border-violet-400/50",
    },
    {
      id: "model-marketplace",
      title: "Model Marketplace",
      desc: "Search, filter, and inspect capabilities, verified pricing, and live telemetry across endpoints.",
      icon: Store,
      cta: "Browse Catalog",
      accent:
        "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30",
      hoverBorder: "hover:border-emerald-400/60 dark:hover:border-emerald-400/50",
    },
    {
      id: "compare-models",
      title: "Compare Models",
      desc: "Evaluate multiple frontier models side-by-side with latency, token, and cost diffs.",
      icon: Columns2,
      cta: "Launch Compare",
      accent:
        "text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-400/30",
      hoverBorder: "hover:border-amber-400/60 dark:hover:border-amber-400/50",
    },
    {
      id: "intelligent-router",
      title: "Intelligent Router",
      desc: "Tune 4-stage policies, automatic retries, circuit breakers, and cross-provider failover.",
      icon: GitFork,
      cta: "Tune Router",
      accent:
        "text-cyan-700 dark:text-sky-300 bg-cyan-50 dark:bg-sky-500/15 border-cyan-200 dark:border-sky-400/30",
      hoverBorder: "hover:border-cyan-400/60 dark:hover:border-sky-400/50",
    },
  ];

  const onboardingSteps = [
    {
      step: 1,
      title: "Connect an AI Provider",
      detail:
        (metrics?.activeProviders ?? 0) > 0
          ? `${metrics?.activeProviders} active · ${metrics?.availableModels ?? 0} models synced`
          : "Add OpenAI, Claude, Gemini, or self-hosted vLLM",
      done: (metrics?.activeProviders ?? 0) > 0,
      target: "providers",
      cta: "Connect Provider",
    },
    {
      step: 2,
      title: "Register App & Mint Virtual Key",
      detail:
        (metrics?.applicationsCount ?? 0) > 0 && (metrics?.activeApiKeysCount ?? 0) > 0
          ? `${metrics?.applicationsCount} app(s) · ${metrics?.activeApiKeysCount} active key(s)`
          : "Use the 1-click wizard for .env + SDK code",
      done: (metrics?.applicationsCount ?? 0) > 0 && (metrics?.activeApiKeysCount ?? 0) > 0,
      target: "applications",
      cta: "Setup Application",
    },
    {
      step: 3,
      title: "Verify Live Gateway Traffic",
      detail:
        (metrics?.totalRequests ?? 0) > 0
          ? `${metrics?.totalRequests.toLocaleString()} live requests routed`
          : "Click Verify Live in Applications or AI Gateway",
      done: (metrics?.totalRequests ?? 0) > 0,
      target: "applications",
      cta: "Verify Connection",
    },
  ];
  const completedOnboarding = onboardingSteps.filter((s) => s.done).length;

  const resources: Array<{
    id: "projects" | "applications" | "api-keys" | "members";
    label: string;
    value: number;
    icon: React.ComponentType<{ className?: string }>;
    section: string;
    color: string;
  }> = [
      { id: "projects", label: "Projects", value: metrics?.projectsCount ?? projects.length, icon: FolderKanban, section: "applications", color: "text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-400/25" },
      { id: "applications", label: "Applications", value: metrics?.applicationsCount ?? applications.length, icon: Box, section: "applications", color: "text-cyan-600 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-500/15 border-cyan-200 dark:border-cyan-400/25" },
      { id: "api-keys", label: "Active API Keys", value: metrics?.activeApiKeysCount ?? apiKeys.filter((k) => k.status === "active").length, icon: KeyRound, section: "api-management", color: "text-emerald-600 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/25" },
      { id: "members", label: "Tenant Members", value: metrics?.membersCount ?? members.length, icon: Users, section: "organizations", color: "text-violet-600 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-400/25" },
    ];

  const voiceTtsSttTotal = workloadChannels
    .filter((c) => c.id === "voice" || c.id === "tts" || c.id === "stt")
    .reduce((acc, c) => acc + c.activeAssetsCount, 0);

  return (
    <div className="space-y-7">
      {/* Futuristic Command Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-[0.18em] text-indigo-600 dark:text-cyan-400 font-semibold">
            <span className="w-2 h-2 rounded-full bg-indigo-600 dark:bg-cyan-400 shadow-[0_0_8px_rgba(79,70,229,0.7)]" />
            Neural Routing Control Plane
            {isPlatformAdmin && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/35 text-amber-800 dark:text-amber-300 text-[9.5px]">
                Platform Admin
              </span>
            )}
            <button
              type="button"
              onClick={() => setLivePolling((v) => !v)}
              className={`px-2.5 py-0.5 rounded-full border text-[10px] inline-flex items-center gap-1.5 transition ${livePolling
                ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                : "bg-slate-100 dark:bg-white/[0.05] border-slate-300 dark:border-white/[0.1] text-slate-600 dark:text-slate-400"
                }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${livePolling ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                  }`}
              />
              {!livePolling
                ? "PAUSED"
                : realtimeMode === "live_push"
                  ? "REAL-TIME · LIVE PUSH"
                  : "LIVE · 3.5s"}
              {livePolling ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
            </button>
            {lastSyncedLabel && (
              <span className="text-[10px] font-mono normal-case tracking-normal text-slate-400">
                synced {lastSyncedLabel}
              </span>
            )}
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-chrome">
            {metrics?.tenantName ?? "Command Center"}
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {activeTenantId ? (
              <>
                Real-time Firestore telemetry across LLMs, Copilots, Agents, Voice, TTS &amp; STT
                scoped to{" "}
                <span className="font-mono text-indigo-600 dark:text-cyan-300 font-medium">
                  {activeTenantId}
                </span>
                .
              </>
            ) : (
              "Synchronizing isolated tenant workspace..."
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate?.("applications")}
            className="keep-white px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-cyan-500 hover:brightness-110 text-white font-semibold text-xs inline-flex items-center gap-1.5 shadow-lg shadow-indigo-500/20 transition"
          >
            <Rocket className="w-3.5 h-3.5" />
            Setup Application
          </button>
          <button
            type="button"
            onClick={() => onNavigate?.("providers")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-800 dark:text-slate-100 shadow-sm dark:shadow-none transition"
          >
            <Plug className="w-3.5 h-3.5 text-indigo-600 dark:text-cyan-400" />
            Connect Provider
          </button>
          <button
            type="button"
            onClick={() => void load(false)}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 shadow-sm dark:shadow-none transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Centerpiece 3D Interactive Live Routing Pipeline directly beneath Workspace Header */}
      <NeuralRoutingCanvas
        activeMode="auto"
        activeProvidersCount={trafficSummary.providers.length || metrics?.activeProviders || providers.length}
        activeModelsCount={trafficSummary.models.length}
        availableModelsCount={metrics?.availableModels ?? models.filter((m) => m.enabled).length}
        connectedProviders={providers}
        providerRequestCounts={providerRequestCounts}
        workloadCounts={{
          appsCopilots: applications.length + (copilotCaps?.agents?.length ?? 0),
          agentsPipelines: agents.length + pipelines.length,
          voiceTtsStt: voiceTtsSttTotal,
          apiMcp: mcpServers.length + models.filter((m) => m.supportsVision).length,
        }}
        liveStreaming={livePolling}
        latestDecision={gatewayOps.routingSavings.latestDecision}
        activeModels={gatewayOps.activeModels}
        cumulativeSavedUsd={gatewayOps.routingSavings.cumulativeSavedUsd}
        cumulativeSavingsPct={gatewayOps.routingSavings.cumulativeSavingsPct}
        onInspectLatestDecision={(event) =>
          setDeepDive(
            buildRoutingSelectionDeepDive(event, gatewayOps, {
              onInspectRequestId: (id) => {
                void openRequestTraceById(id);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onInspectActiveModel={(model) =>
          setDeepDive(
            buildGatewayActiveModelDeepDive(model, gatewayOps, {
              onInspectRequestId: (id) => {
                void openRequestTraceById(id);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onNodeSelect={handleTopologyNodeSelect}
      />

      {/* Interactive 3-Step Customer Quickstart Bar */}
      {metrics && completedOnboarding < 3 && (
        <div className="future-glass rounded-2xl p-4 sm:p-5 border border-indigo-200/80 dark:border-cyan-400/20 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Rocket className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
              <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                Application Quickstart ({completedOnboarding}/3 complete)
              </h2>
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Go from zero to routed production traffic in 60 seconds
            </span>
          </div>
          <div className="grid md:grid-cols-3 gap-3">
            {onboardingSteps.map((s) => (
              <button
                key={s.step}
                type="button"
                onClick={() => onNavigate?.(s.target)}
                className={`text-left p-3.5 rounded-xl border transition flex items-start justify-between gap-3 ${s.done
                  ? "bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-400/30"
                  : "bg-white/80 dark:bg-obsidian-950/70 border-slate-200 dark:border-white/[0.08] hover:border-indigo-400 dark:hover:border-cyan-400/50"
                  }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    {s.done ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : (
                      <span className="w-4 h-4 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                        {s.step}
                      </span>
                    )}
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      {s.title}
                    </p>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{s.detail}</p>
                </div>
                {!s.done && (
                  <span className="text-[11px] font-semibold text-indigo-600 dark:text-cyan-300 shrink-0">
                    {s.cta} →
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* Application Scope & Combined Metrics Dropdown Selector */}
      <div className="relative z-30 future-glass rounded-2xl px-4 py-3 sm:px-5 sm:py-3.5 border border-indigo-200/70 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <Box className="w-4 h-4 text-indigo-600 dark:text-cyan-400 shrink-0" />
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-800 dark:text-slate-100">
              Application Scope
            </span>
          </div>

          <div ref={appDropdownRef} className="relative">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={appDropdownOpen}
              onClick={() => setAppDropdownOpen((v) => !v)}
              className="min-w-[250px] sm:min-w-[330px] px-3.5 py-2 rounded-xl bg-white dark:bg-obsidian-950 hover:bg-slate-50 dark:hover:bg-white/[0.06] border border-slate-300 dark:border-white/[0.14] hover:border-indigo-500 dark:hover:border-cyan-400/60 text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-3 shadow-sm dark:shadow-none transition"
            >
              <span className="flex items-center gap-2 min-w-0 truncate">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${selectedAppIds === null ? "bg-indigo-600 dark:bg-cyan-400" : "bg-emerald-500"
                    }`}
                />
                <span className="truncate">{activeScopeSummary}</span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.08] font-mono text-[10.5px] text-slate-600 dark:text-slate-300">
                  {effectiveTotalRequests.toLocaleString()} req
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 transition-transform ${appDropdownOpen ? "rotate-180" : ""
                    }`}
                />
              </span>
            </button>

            {appDropdownOpen && (
              <div
                role="listbox"
                aria-multiselectable="true"
                className="absolute left-0 mt-2 w-[320px] sm:w-[400px] max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-[#0B1020] border border-slate-200 dark:border-white/[0.14] shadow-2xl overflow-hidden z-50"
              >
                {/* Search bar inside dropdown */}
                <div className="p-2.5 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50/80 dark:bg-white/[0.02]">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={appDropdownSearch}
                      onChange={(e) => setAppDropdownSearch(e.target.value)}
                      placeholder="Search applications or projects..."
                      className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-white/[0.1] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 dark:focus:border-cyan-400"
                    />
                    {appDropdownSearch && (
                      <button
                        type="button"
                        onClick={() => setAppDropdownSearch("")}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-200/80 dark:divide-white/[0.07]">
                  {/* Combined Workspace & All Apps Presets */}
                  <div className="p-2 space-y-1">
                    <p className="px-2 pt-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Combined Views
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAppIds(null);
                        setAppDropdownOpen(false);
                      }}
                      className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition ${selectedAppIds === null
                          ? "bg-indigo-50 dark:bg-cyan-500/15 text-indigo-800 dark:text-cyan-200 font-semibold"
                          : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                        }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`w-4 h-4 rounded-md border flex items-center justify-center ${selectedAppIds === null
                              ? "keep-white bg-indigo-600 dark:bg-cyan-500 border-indigo-600 dark:border-cyan-400 text-white"
                              : "border-slate-300 dark:border-slate-600"
                            }`}
                        >
                          {selectedAppIds === null && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <span>Combined Metrics (All Workspace)</span>
                      </span>
                      <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                        {allWorkspaceTotalRequests.toLocaleString()} req
                      </span>
                    </button>

                    {applications.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          selectAllIndividualApps();
                          setAppDropdownOpen(false);
                        }}
                        className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition ${selectedAppIds !== null &&
                            selectedAppIds.length === applications.length &&
                            applications.every((a) => selectedAppIds.includes(a.applicationId))
                            ? "bg-blue-50 dark:bg-blue-500/15 text-blue-800 dark:text-blue-200 font-semibold"
                            : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                          }`}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className={`w-4 h-4 rounded-md border flex items-center justify-center ${selectedAppIds !== null &&
                                selectedAppIds.length === applications.length &&
                                applications.every((a) => selectedAppIds.includes(a.applicationId))
                                ? "keep-white bg-blue-600 border-blue-600 text-white"
                                : "border-slate-300 dark:border-slate-600"
                              }`}
                          >
                            {selectedAppIds !== null &&
                              selectedAppIds.length === applications.length &&
                              applications.every((a) => selectedAppIds.includes(a.applicationId)) && (
                                <Check className="w-3 h-3 stroke-[3]" />
                              )}
                          </span>
                          <span>All Individual Apps ({applications.length})</span>
                        </span>
                        <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                          Registered only
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Quick-Select by Project */}
                  {projects.length > 0 && (
                    <div className="p-2 space-y-1">
                      <p className="px-2 pt-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Projects (Select Linked Apps)
                      </p>
                      {projects
                        .filter((p) => {
                          const q = appDropdownSearch.trim().toLowerCase();
                          if (!q) return true;
                          const linked = applications.filter((a) => a.projectId === p.projectId);
                          return (
                            p.name.toLowerCase().includes(q) ||
                            linked.some((a) => a.name.toLowerCase().includes(q))
                          );
                        })
                        .map((proj) => {
                          const linked = applications.filter((a) => a.projectId === proj.projectId);
                          const linkedIds = linked.map((a) => a.applicationId);
                          const isProjSelected =
                            selectedAppIds !== null &&
                            linkedIds.length > 0 &&
                            linkedIds.length === selectedAppIds.length &&
                            linkedIds.every((id) => selectedAppIds.includes(id));
                          return (
                            <button
                              key={`dd-proj-${proj.projectId}`}
                              type="button"
                              disabled={linkedIds.length === 0}
                              onClick={() => {
                                if (linkedIds.length > 0) {
                                  setSelectedAppIds(linkedIds);
                                  setAppDropdownOpen(false);
                                }
                              }}
                              className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition disabled:opacity-45 ${isProjSelected
                                  ? "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 font-semibold"
                                  : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                                }`}
                            >
                              <div className="min-w-0">
                                <span className="inline-flex items-center gap-1.5 font-medium">
                                  <FolderKanban className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                  <span className="truncate">{proj.name}</span>
                                </span>
                                <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate pl-5">
                                  {linked.length > 0
                                    ? linked.map((a) => a.name).join(", ")
                                    : "No linked apps"}
                                </p>
                              </div>
                              <span className="font-mono text-[10.5px] text-slate-500 shrink-0">
                                {linked.length} app{linked.length === 1 ? "" : "s"}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  )}

                  {/* Individual Applications (Multi-Select Checkboxes + One-Click "Only") */}
                  <div className="p-2 space-y-1">
                    <p className="px-2 pt-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Individual Applications (Check One or Multiple)
                    </p>
                    {applications.length === 0 ? (
                      <p className="px-2.5 py-2 text-xs text-slate-500">
                        No applications registered yet.
                      </p>
                    ) : (
                      applications
                        .filter((app) => {
                          const q = appDropdownSearch.trim().toLowerCase();
                          if (!q) return true;
                          const projName = app.projectId
                            ? projectById.get(app.projectId)?.name ?? ""
                            : "";
                          return (
                            app.name.toLowerCase().includes(q) ||
                            app.applicationId.toLowerCase().includes(q) ||
                            projName.toLowerCase().includes(q)
                          );
                        })
                        .map((app) => {
                          const isSelected = selectedAppIds?.includes(app.applicationId) ?? false;
                          const stats = platformStatsById.get(app.applicationId);
                          const proj = app.projectId ? projectById.get(app.projectId) : null;
                          return (
                            <div
                              key={`dd-app-${app.applicationId}`}
                              className={`px-2 py-1.5 rounded-xl flex items-center justify-between gap-2 transition group ${isSelected
                                  ? "bg-indigo-50/90 dark:bg-cyan-500/15"
                                  : "hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                                }`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleOverviewAppScope(app.applicationId)}
                                className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                              >
                                <span
                                  className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${isSelected
                                      ? "keep-white bg-indigo-600 dark:bg-cyan-500 border-indigo-600 dark:border-cyan-400 text-white"
                                      : "border-slate-300 dark:border-slate-600 bg-white dark:bg-obsidian-950"
                                    }`}
                                >
                                  {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                    {app.name}
                                  </p>
                                  <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                    {proj ? `${proj.name} · ` : ""}
                                    {(stats?.requests ?? 0).toLocaleString()} req ·{" "}
                                    {formatUsdCost(stats?.costUsd)}
                                  </p>
                                </div>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedAppIds([app.applicationId]);
                                  setAppDropdownOpen(false);
                                }}
                                className="px-2 py-0.5 rounded-md bg-white dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-[10px] font-semibold text-indigo-600 dark:text-cyan-300 hover:bg-indigo-50 dark:hover:bg-cyan-500/20 opacity-80 group-hover:opacity-100 transition shrink-0"
                              >
                                Only
                              </button>
                            </div>
                          );
                        })
                    )}

                    {unboundApiKeyRequestsCount > 0 && (
                      <div
                        className={`px-2 py-1.5 rounded-xl flex items-center justify-between gap-2 transition group ${
                          selectedAppIds?.includes(UNSCOPED_API_KEY_SCOPE_ID)
                            ? "bg-violet-50/90 dark:bg-violet-500/15"
                            : "hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleOverviewAppScope(UNSCOPED_API_KEY_SCOPE_ID)}
                          className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                        >
                          <span
                            className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                              selectedAppIds?.includes(UNSCOPED_API_KEY_SCOPE_ID)
                                ? "keep-white bg-violet-600 border-violet-600 text-white"
                                : "border-slate-300 dark:border-slate-600 bg-white dark:bg-obsidian-950"
                            }`}
                          >
                            {selectedAppIds?.includes(UNSCOPED_API_KEY_SCOPE_ID) && (
                              <Check className="w-3 h-3 stroke-[3]" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              Unbound / Archived API Keys
                            </p>
                            <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                              {unboundApiKeyRequestsCount} external API key req
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedAppIds([UNSCOPED_API_KEY_SCOPE_ID]);
                            setAppDropdownOpen(false);
                          }}
                          className="px-2 py-0.5 rounded-md bg-white dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-[10px] font-semibold text-violet-700 dark:text-violet-300 shrink-0"
                        >
                          Only
                        </button>
                      </div>
                    )}

                    {consoleRequestsCount > 0 && (
                      <div
                        className={`px-2 py-1.5 rounded-xl flex items-center justify-between gap-2 transition group ${selectedAppIds?.includes(CONSOLE_UNSCOPED_APP_ID)
                            ? "bg-amber-50/90 dark:bg-amber-500/15"
                            : "hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                          }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleOverviewAppScope(CONSOLE_UNSCOPED_APP_ID)}
                          className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                        >
                          <span
                            className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${selectedAppIds?.includes(CONSOLE_UNSCOPED_APP_ID)
                                ? "keep-white bg-amber-500 border-amber-500 text-white"
                                : "border-slate-300 dark:border-slate-600 bg-white dark:bg-obsidian-950"
                              }`}
                          >
                            {selectedAppIds?.includes(CONSOLE_UNSCOPED_APP_ID) && (
                              <Check className="w-3 h-3 stroke-[3]" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              Console / Playground
                            </p>
                            <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                              {consoleRequestsCount} direct console req
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedAppIds([CONSOLE_UNSCOPED_APP_ID]);
                            setAppDropdownOpen(false);
                          }}
                          className="px-2 py-0.5 rounded-md bg-white dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-[10px] font-semibold text-amber-700 dark:text-amber-300 shrink-0"
                        >
                          Only
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Dropdown Footer */}
                <div className="px-3 py-2 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50/80 dark:bg-white/[0.02] flex items-center justify-between text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400">
                    {selectedAppIds === null
                      ? "All workspace metrics combined"
                      : `${selectedAppIds.length} selected`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAppDropdownOpen(false)}
                    className="keep-white px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {selectedAppIds !== null ? (
            <>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {effectiveTotalRequests.toLocaleString()} of{" "}
                {allWorkspaceTotalRequests.toLocaleString()} workspace req
              </span>
              <button
                type="button"
                onClick={() => setSelectedAppIds(null)}
                className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-cyan-500/15 dark:hover:bg-cyan-500/25 border border-indigo-200 dark:border-cyan-400/35 text-indigo-700 dark:text-cyan-200 font-semibold transition"
              >
                Reset to Combined (All)
              </button>
            </>
          ) : (
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {allWorkspaceTotalRequests.toLocaleString()} total req · {applications.length} app
              {applications.length === 1 ? "" : "s"}
              {consoleRequestsCount > 0 ? ` · ${consoleRequestsCount} console` : ""}
              {unboundApiKeyRequestsCount > 0 ? ` · ${unboundApiKeyRequestsCount} unbound key` : ""}
            </span>
          )}
        </div>
      </div>

      {/* Clickable Live Firestore Telemetry KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => openKpiDeepDive(card.id)}
              className="future-card future-card-interactive rounded-2xl p-4 text-left space-y-3 group"
            >
              <div
                className={`absolute top-0 inset-x-0 h-1 bg-gradient-to-r ${card.barGradient} opacity-85`}
              />
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  {card.label}
                </p>
                <div
                  className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${card.accent}`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="font-display text-2xl font-bold text-slate-950 dark:text-white tabular-nums tracking-tight">
                  {card.value}
                </p>
                <div className="flex items-center justify-between gap-1 mt-1">
                  <p className="text-[10.5px] text-slate-500 truncate">{card.sub}</p>
                  <span className="text-[10px] font-semibold text-indigo-600 dark:text-cyan-300 opacity-0 group-hover:opacity-100 transition shrink-0">
                    Inspect →
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Individual Applications Live Metrics Cards (Every Registered App Always Visible & Clickable) */}
      {applications.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-slate-700 dark:text-slate-200 flex items-center gap-2">
                <Box className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                Individual Application Metrics ({applications.length})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Live Firestore metrics per registered application. Click any app card for a full
                deep dive or toggle its scope pill above to filter or combine metrics.
              </p>
            </div>
            {projects.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {projects.map((proj) => {
                  const linked = applications.filter((a) => a.projectId === proj.projectId);
                  return (
                    <button
                      key={`ov-proj-${proj.projectId}`}
                      type="button"
                      onClick={() => openProjectDeepDive(proj)}
                      className="px-2.5 py-1 rounded-full bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-400/30 text-[11px] font-mono text-indigo-700 dark:text-indigo-200 inline-flex items-center gap-1.5 transition"
                    >
                      <FolderKanban className="w-3 h-3" />
                      {proj.name} ({linked.length} app{linked.length === 1 ? "" : "s"})
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {applications.map((app) => {
              const s = platformStatsById.get(app.applicationId);
              const proj = app.projectId ? projectById.get(app.projectId) ?? null : null;
              const scopedKeys = getKeysForApplication(app, apiKeys, applications).filter(
                (k) => k.status === "active"
              );
              const isSelected = selectedAppIds?.includes(app.applicationId) ?? false;
              return (
                <div
                  key={`ov-app-card-${app.applicationId}`}
                  className={`future-card rounded-2xl p-4 space-y-3 border transition ${isSelected
                    ? "border-indigo-500 dark:border-cyan-400/70 ring-1 ring-indigo-500/25 dark:ring-cyan-400/25"
                    : "border-slate-200 dark:border-white/[0.08]"
                    }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openApplicationDeepDive(app)}
                      className="text-left min-w-0 flex-1 group"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-display text-base font-semibold text-slate-950 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-cyan-300 transition truncate">
                          {app.name}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-mono uppercase font-semibold ${app.status === "active"
                            ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300"
                            }`}
                        >
                          {app.status === "active" ? "connected" : "paused"}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {proj ? `${proj.name} · ` : ""}profile: {app.defaultRoutingProfile} ·{" "}
                        {scopedKeys.length} key{scopedKeys.length === 1 ? "" : "s"}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleOverviewAppScope(app.applicationId)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold shrink-0 transition ${isSelected
                        ? "keep-white bg-indigo-600 dark:bg-cyan-600 text-white border-indigo-600 dark:border-cyan-500"
                        : "bg-slate-100 hover:bg-indigo-50 dark:bg-white/[0.06] dark:hover:bg-cyan-500/15 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/[0.1]"
                        }`}
                    >
                      {isSelected ? "Selected ✓" : "Filter"}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => openApplicationDeepDive(app)}
                    className="w-full text-left space-y-2.5 group"
                  >
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="p-2 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                        <span className="block text-[10px] text-slate-500">Requests</span>
                        <span className="font-mono font-bold text-slate-950 dark:text-white">
                          {(s?.requests ?? 0).toLocaleString()}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                        <span className="block text-[10px] text-slate-500">Tokens</span>
                        <span className="font-mono font-bold text-slate-950 dark:text-white">
                          {(s?.totalTokens ?? 0).toLocaleString()}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                        <span className="block text-[10px] text-slate-500">Est. Cost</span>
                        <span className="font-mono font-bold text-slate-950 dark:text-white">
                          {formatUsdCost(s?.costUsd)}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                        <span className="block text-[10px] text-slate-500">Latency</span>
                        <span className="font-mono font-bold text-slate-950 dark:text-white">
                          {s?.avgLatencyMs != null ? `${s.avgLatencyMs} ms` : "—"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono pt-1 border-t border-slate-200/70 dark:border-white/[0.06]">
                      <span className="text-slate-500 dark:text-slate-400 truncate">
                        {s && s.activeModels.length > 0
                          ? `Models (${s.activeModels.length}): ${s.activeModels.slice(0, 2).join(", ")}${
                              s.activeModels.length > 2 ? ` +${s.activeModels.length - 2} more` : ""
                            }`
                          : "Ready for live traffic"}
                      </span>
                      <span className="text-indigo-600 dark:text-cyan-300 font-semibold inline-flex items-center gap-0.5 shrink-0">
                        Inspect <ArrowUpRight className="w-3 h-3" />
                      </span>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Unified Gateway Endpoint & Drop-In SDK Quick Dock */}
      <div className="future-glass rounded-2xl p-5 grid lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-5 flex flex-col justify-between gap-3.5 h-full">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
                <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                  Unified Gateway Endpoint
                </h2>
              </div>
              <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-cyan-500/15 border border-indigo-200 dark:border-cyan-400/30 text-indigo-700 dark:text-cyan-300 font-semibold">
                OpenAI SDK Drop-In
              </span>
            </div>

            <button
              type="button"
              onClick={() => copyText("endpoint", `${GATEWAY_URL}/v1`)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.04] dark:hover:bg-white/[0.09] border border-slate-200 dark:border-white/[0.1] text-xs font-mono text-indigo-700 dark:text-cyan-300 inline-flex items-center justify-between gap-2 transition"
            >
              <span className="truncate">{GATEWAY_URL.replace(/^https?:\/\//, "")}/v1</span>
              {copiedKey === "endpoint" ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
              )}
            </button>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] text-[11px] font-mono">
              {(
                [
                  { id: "curl", label: "cURL" },
                  { id: "openai", label: "OpenAI SDK" },
                  { id: "python", label: "Python" },
                  { id: "ts", label: "TypeScript" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCodeTab(t.id)}
                  className={`flex-1 py-1.5 px-2 rounded-lg transition ${codeTab === t.id
                    ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 shadow-sm dark:shadow-none border border-slate-200 dark:border-cyan-400/30 font-semibold"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white"
                    }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-2.5 border-t border-slate-200 dark:border-white/[0.07] flex items-center justify-between text-[11px]">
            <span className="font-mono text-slate-500 dark:text-slate-400">
              Direct · Auto · Streaming SSE · MCP
            </span>
            <button
              type="button"
              onClick={() => onNavigate?.("ai-gateway")}
              className="text-indigo-600 dark:text-cyan-300 hover:text-indigo-800 dark:hover:text-cyan-200 font-semibold inline-flex items-center gap-1"
            >
              Open Live Gateway <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="lg:col-span-7 relative">
          <pre className="code-terminal p-4 pr-24 rounded-xl text-xs text-cyan-100 font-mono overflow-x-auto leading-relaxed min-h-[168px]">
            {activeSnippet}
          </pre>
          <button
            type="button"
            onClick={() => copyText("snippet", activeSnippet)}
            className="keep-white absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-white/20 text-[10.5px] font-mono text-white inline-flex items-center gap-1 shadow-sm"
          >
            {copiedKey === "snippet" ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" /> Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" /> Copy
              </>
            )}
          </button>
        </div>
      </div>

      {/* Live Load Balancer, Circuit Breakers, 6 Gateway Subsystems & Step-by-Step Action Tape */}
      <GatewayOperationsPanel
        snapshot={gatewayOps}
        onInspectSubsystem={(subsystemId) =>
          setDeepDive(
            buildGatewaySubsystemDeepDive(subsystemId, gatewayOps, {
              onInspectRequestId: (id) => {
                void openRequestTraceById(id);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onInspectEndpoint={(ep) =>
          setDeepDive(
            buildLoadBalancerEndpointDeepDive(ep, gatewayOps, {
              onInspectRequestId: (id) => {
                void openRequestTraceById(id);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onInspectModel={(model) =>
          setDeepDive(
            buildGatewayActiveModelDeepDive(model, gatewayOps, {
              onInspectRequestId: (id) => {
                void openRequestTraceById(id);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onInspectSelection={(event) =>
          setDeepDive(
            buildRoutingSelectionDeepDive(event, gatewayOps, {
              onInspectRequestId: (id) => {
                void openRequestTraceById(id);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onInspectMode={(modeRow) =>
          setDeepDive(
            buildRoutingModeDeepDive(modeRow, gatewayOps, {
              onInspectRequestId: (id) => {
                void openRequestTraceById(id);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onInspectRequestId={(id) => {
          void openRequestTraceById(id);
        }}
        onNavigate={onNavigate}
      />

      {/* Real-Time Routed Workloads Matrix (Models, Copilots, Agents, Agentic, Voice, TTS, STT, Vision/MCP) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <AudioLines className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
              Live Routed Workloads · Models, Copilots, Agents, Voice, TTS &amp; STT
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Click any workload card for a real-time deep dive into active models, routed traffic,
              and provider breakdowns.
            </p>
          </div>
          <span className="text-[10.5px] font-mono px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-400/30 text-indigo-700 dark:text-indigo-200">
            8 Live Routing Channels
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {workloadChannels.map((ch) => {
            const Icon = WORKLOAD_ICONS[ch.id];
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => openWorkloadDeepDive(ch)}
                className="future-card future-card-interactive rounded-2xl p-4 text-left space-y-3 group"
              >
                <div
                  className={`absolute top-0 inset-x-0 h-1 bg-gradient-to-r ${ch.gradientClass}`}
                />
                <div className="flex items-start justify-between gap-2 pt-0.5">
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${ch.badgeClass}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-semibold inline-flex items-center gap-1 ${ch.badgeClass}`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: ch.color }}
                    />
                    {ch.routedRequestsCount > 0
                      ? `${ch.routedRequestsCount} routed`
                      : ch.activeAssetsCount > 0
                        ? "Active"
                        : "Ready"}
                  </span>
                </div>

                <div>
                  <p className="font-display text-sm font-semibold text-slate-950 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-cyan-300 transition">
                    {ch.title}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                    {ch.subtitle}
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-200/80 dark:border-white/[0.06] flex items-center justify-between text-[11px] font-mono">
                  <span className="text-slate-800 dark:text-slate-200 font-semibold">
                    {ch.activeAssetsCount} {ch.activeAssetsUnit}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-cyan-300 inline-flex items-center gap-0.5 transition">
                    {ch.avgLatencyMs != null ? `${ch.avgLatencyMs} ms` : "Deep dive"}
                    <ArrowUpRight className="w-3 h-3" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Reconciled Gateway Traffic Share, 3D Red/Blue/Yellow Charts & Active Providers/Models */}
      <TrafficShareSection
        usageRecords={scopedUsage}
        onInspectProvider={(prov) =>
          handleTopologyNodeSelect({ kind: "provider", id: prov, label: prov })
        }
        onInspectModel={(modelKey) => openModelDeepDive(modelKey)}
        onInspectMetric={(metricId: TrafficMetricId) => openKpiDeepDive(metricId)}
      />

      {/* Real-Time Routed Traffic Stream + Latency Pulse Bars */}
      <div className="future-glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Real-Time Routed Traffic Stream ({scopedUsage.length})
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Live Firestore executions scoped to {activeScopeSummary}. Click any bar or row to
              inspect its full 4-stage routing trace.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate?.("ai-gateway")}
            className="text-xs font-semibold text-indigo-600 dark:text-cyan-300 hover:underline inline-flex items-center gap-1"
          >
            Test in AI Gateway <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <RealtimeLatencySparkBars records={scopedUsage} onSelectRequest={(r) => void openRequestTrace(r)} />

        {scopedUsage.length > 0 && (
          <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
            {scopedUsage.slice(0, 8).map((u) => {
              const chId = classifyUsageRecordToWorkload(u, appNameById);
              const ch = workloadChannels.find((c) => c.id === chId);
              const pal = getProviderPalette(u.servingProvider);
              return (
                <button
                  key={u.usageId}
                  type="button"
                  onClick={() => void openRequestTrace(u)}
                  className="w-full text-left py-2.5 px-2 rounded-xl hover:bg-slate-100/80 dark:hover:bg-white/[0.04] transition flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: pal.hex }}
                    />
                    <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                      {u.servingProvider}/{u.modelId}
                    </span>
                    {ch && (
                      <span
                        className={`px-1.5 py-0.5 rounded-md border text-[9.5px] font-mono uppercase ${ch.badgeClass}`}
                      >
                        {ch.shortLabel}
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono uppercase ${u.status === "succeeded"
                        ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        }`}
                    >
                      {u.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-mono text-slate-600 dark:text-slate-300 shrink-0">
                    <span>{u.totalTokens.toLocaleString()} tok</span>
                    <span className="font-semibold text-indigo-700 dark:text-cyan-300">
                      {Math.round(u.latencyMs)} ms
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Chromatic Bento Workflow Launchpad */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Command Workflows
          </h2>
          <span className="text-[11px] font-mono text-slate-500">Press ⌘K to jump anywhere</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {quickActions.map((act) => {
            const Icon = act.icon;
            return (
              <button
                key={act.id}
                type="button"
                onClick={() => onNavigate?.(act.id)}
                className={`text-left p-5 rounded-2xl future-card future-card-interactive ${act.hoverBorder} group space-y-3.5`}
              >
                <div className="flex items-center justify-between">
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center ${act.accent}`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 group-hover:text-indigo-600 dark:group-hover:text-cyan-300 inline-flex items-center gap-1 transition">
                    {act.cta}
                    <ArrowUpRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition" />
                  </span>
                </div>
                <div>
                  <p className="font-display text-base font-semibold text-slate-950 dark:text-white">
                    {act.title}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                    {act.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Clickable Workspace Resource Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {resources.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => openResourceDeepDive(item.id)}
              className="future-glass future-card-interactive rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 text-left group hover:border-indigo-400/60 dark:hover:border-cyan-400/40 transition"
            >
              <div className="flex items-center gap-3">
                <div
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center ${item.color}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 group-hover:text-indigo-600 dark:group-hover:text-cyan-300 transition">
                    {item.label}
                  </p>
                  <p className="text-[10px] text-slate-400">Inspect →</p>
                </div>
              </div>
              <p className="font-display text-xl font-bold text-slate-950 dark:text-white tabular-nums">
                {item.value}
              </p>
            </button>
          );
        })}
      </div>

      {/* Slide-Over Deep-Dive Inspector Drawer */}
      <DeepDiveDrawer
        content={deepDive}
        onClose={() => setDeepDive(null)}
        onNavigate={onNavigate}
      />
    </div>
  );
}
