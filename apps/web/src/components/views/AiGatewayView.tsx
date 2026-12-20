"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pause,
  Play,
  RefreshCw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { subscribeTenantRealtimeTelemetry } from "@/lib/firebase/realtime";
import {
  ApiKeyRecord,
  ApplicationRecord,
  BudgetRecord,
  CircuitBreakerSnapshot,
  ModelRegistryEntry,
  ProjectRecord,
  ProviderConnectionRecord,
  RequestTraceRecord,
  RoutingPolicyRecord,
  RoutingProfile,
  SemanticCacheStats,
  UsageMeteringRecord,
} from "@/lib/types";
import {
  CONSOLE_UNSCOPED_APP_ID,
  TimeIntervalId,
  UNSCOPED_API_KEY_SCOPE_ID,
  buildProviderConnectionLinks,
  computeTrafficShareAnalytics,
  computeYearlyMetricsBreakdown,
  enrichUsageWithTraces,
  extractAvailableYears,
  filterByTimeInterval,
  filterRecordsByAppScope,
  formatCompactDateTimeStamp,
  formatTimeWindowLabel,
  formatUsdCost,
  getProviderPalette,
  getTelemetryTimeSpan,
  resolveRecordAppScopeId,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";
import {
  buildGatewayActiveModelDeepDive,
  computeGatewayOperationsSnapshot,
} from "@/lib/gateway-operations";
import { buildCoreStageDeepDive } from "@/lib/stage-deep-dive";
import {
  NeuralRoutingCanvas,
  TopologyNodeSelection,
} from "@/components/NeuralRoutingCanvas";
import { DeepDiveContent, DeepDiveDrawer, DeepDiveTag } from "@/components/DeepDiveDrawer";
import { RequestLifecycleDrawer } from "@/components/gateway/RequestLifecycleDrawer";
import { GatewayAnalyticsPanel } from "@/components/gateway/GatewayAnalyticsPanel";
import { GatewayTestDrawer } from "@/components/gateway/GatewayTestDrawer";

const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:8000";

type GatewaySectionTab = "overview" | "requests" | "routing" | "analytics";
type RequestSortKey =
  | "createdAt"
  | "inputTokens"
  | "outputTokens"
  | "costUsd"
  | "latencyMs"
  | "status";
type ModelSortKey =
  | "requests"
  | "inputTokens"
  | "outputTokens"
  | "totalTokens"
  | "costUsd"
  | "avgLatencyMs"
  | "successRatePct"
  | "lastActivityAt";

const TIME_RANGE_OPTIONS: Array<{ id: TimeIntervalId; label: string }> = [
  { id: "realtime", label: "All Time" },
  { id: "1h", label: "1H" },
  { id: "24h", label: "1D" },
  { id: "30d", label: "30D" },
  { id: "3m", label: "3M" },
  { id: "6m", label: "6M" },
  { id: "1y", label: "1Y" },
  { id: "year", label: "By Year" },
];

interface GatewayRequestRow {
  id: string;
  createdAt: string;
  createdTs: number;
  platformId: string;
  platformLabel: string;
  provider: string;
  model: string;
  modelKey: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
  latencyMs: number;
  mode: "auto" | "direct";
  strategy: string;
  status: string;
  errorKind?: string | null;
  hadRetry: boolean;
  trace: RequestTraceRecord | null;
  usage: UsageMeteringRecord | null;
}

interface AiGatewayViewProps {
  onNavigate?: (sectionId: string) => void;
}

function StatusPill({
  status,
  errorKind,
  hadRetry,
}: {
  status: string;
  errorKind?: string | null;
  hadRetry?: boolean;
}) {
  const isBlocked =
    status !== "succeeded" &&
    Boolean(
      errorKind &&
      ["policy_blocked", "auth_error", "budget_exceeded", "rate_limit"].includes(errorKind)
    );

  if (status === "succeeded" && hadRetry) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/25 whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
        Retried
      </span>
    );
  }
  if (status === "succeeded") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25 whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
        Succeeded
      </span>
    );
  }
  if (isBlocked) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border border-red-200/80 dark:border-red-500/25 whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
        Blocked
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border border-red-200/80 dark:border-red-500/25 whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
      Failed
    </span>
  );
}

function SortIcon({
  active,
  dir,
}: {
  active: boolean;
  dir: "asc" | "desc";
}) {
  if (!active) return <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />;
  return dir === "asc" ? (
    <ArrowUp className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
  ) : (
    <ArrowDown className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
  );
}

export function AiGatewayView({ onNavigate }: AiGatewayViewProps) {
  const { activeTenantId, getIdToken } = useAuthTenant();

  // Authoritative tenant state (unchanged contracts)
  const [providers, setProviders] = useState<ProviderConnectionRecord[]>([]);
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [usageList, setUsageList] = useState<UsageMeteringRecord[]>([]);
  const [requestTraces, setRequestTraces] = useState<RequestTraceRecord[]>([]);
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [routingPolicies, setRoutingPolicies] = useState<RoutingPolicyRecord[]>([]);
  const [circuits, setCircuits] = useState<CircuitBreakerSnapshot[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [cacheStats, setCacheStats] = useState<SemanticCacheStats | null>(null);

  // Scope & navigation
  const [activeTab, setActiveTab] = useState<GatewaySectionTab>("overview");
  const [selectedAppIds, setSelectedAppIds] = useState<string[] | null>(null);
  const [testApplicationId, setTestApplicationId] = useState<string>("");
  const [appDropdownOpen, setAppDropdownOpen] = useState(false);
  const [appSearch, setAppSearch] = useState("");
  const appDropdownRef = useRef<HTMLDivElement | null>(null);

  const [timeInterval, setTimeInterval] = useState<TimeIntervalId>("realtime");
  const [selectedYear, setSelectedYear] = useState<number>(2026);
  const hasLiveUsageRef = useRef(false);
  const hasLiveTracesRef = useRef(false);

  // Realtime connection status
  const [feedPaused, setFeedPaused] = useState(false);
  const [realtimeMode, setRealtimeMode] = useState<"live_push" | "fallback">("fallback");
  const [lastUpdatedStamp, setLastUpdatedStamp] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Request Lifecycle Slide-Over Drawer (opens ONLY on explicit selection)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [inspectedRequestId, setInspectedRequestId] = useState<string | null>(null);
  const [fetchedTrace, setFetchedTrace] = useState<RequestTraceRecord | null>(null);
  const [deepDive, setDeepDive] = useState<DeepDiveContent | null>(null);
  const [activePipelineStage, setActivePipelineStage] = useState<1 | 2 | 3 | 4 | null>(null);

  // Live Request Table filters, sorting & pagination
  const [searchQuery, setSearchQuery] = useState("");
  const [filterProvider, setFilterProvider] = useState("");
  const [filterModel, setFilterModel] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [requestSortKey, setRequestSortKey] = useState<RequestSortKey>("createdAt");
  const [requestSortDir, setRequestSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Model Routing table sorting
  const [modelSortKey, setModelSortKey] = useState<ModelSortKey>("requests");
  const [modelSortDir, setModelSortDir] = useState<"asc" | "desc">("desc");

  // On-demand Test Gateway Slide-Over Drawer (preserves 100% of existing invocation & SDK functionality)
  const [testDrawerOpen, setTestDrawerOpen] = useState(false);
  const [routingMode, setRoutingMode] = useState<"auto" | "direct">("auto");
  const [routingProfile, setRoutingProfile] = useState<RoutingProfile>("balanced");
  const [selectedModel, setSelectedModel] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("You are a precise enterprise assistant.");
  const [userPrompt, setUserPrompt] = useState("");
  const [streamMode, setStreamMode] = useState(false);
  const [temperature, setTemperature] = useState("0.2");
  const [maxTokens, setMaxTokens] = useState("512");
  const [outputText, setOutputText] = useState("");
  const [reasoningText, setReasoningText] = useState("");
  const [metaSummary, setMetaSummary] = useState<string | null>(null);
  const [lastExecutedRequestId, setLastExecutedRequestId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [invokeError, setInvokeError] = useState<string | null>(null);

  // Hydrate initial year & timestamp client-side safely (zero React #418 mismatch)
  useEffect(() => {
    setSelectedYear(new Date().getFullYear());
  }, []);

  // Close Application dropdown on outside click / Escape
  useEffect(() => {
    if (!appDropdownOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (appDropdownRef.current && !appDropdownRef.current.contains(e.target as Node)) {
        setAppDropdownOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAppDropdownOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [appDropdownOpen]);

  const load = useCallback(
    async (silent = false) => {
      if (!activeTenantId) return;
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const token = await getIdToken();
        const [
          pList,
          mList,
          uList,
          rList,
          aList,
          projList,
          kList,
          polList,
          cList,
          bList,
          cacheRes,
        ] = await Promise.all([
          gatewayApi.listProviders(token, activeTenantId).catch(() => [] as ProviderConnectionRecord[]),
          gatewayApi.listModels(token, activeTenantId),
          gatewayApi.listUsage(token, activeTenantId, 100),
          gatewayApi.listRequestTraces(token, activeTenantId, 100).catch(() => [] as RequestTraceRecord[]),
          gatewayApi.listApplications(token, activeTenantId, 100).catch(() => [] as ApplicationRecord[]),
          gatewayApi.listProjects(token, activeTenantId).catch(() => [] as ProjectRecord[]),
          gatewayApi.listApiKeys(token, activeTenantId).catch(() => [] as ApiKeyRecord[]),
          gatewayApi.listRoutingPolicies(token, activeTenantId).catch(() => [] as RoutingPolicyRecord[]),
          gatewayApi.listCircuits(token, activeTenantId).catch(() => [] as CircuitBreakerSnapshot[]),
          gatewayApi.listBudgets(token, activeTenantId).catch(() => [] as BudgetRecord[]),
          gatewayApi.getCacheStats(token, activeTenantId).catch(() => null as SemanticCacheStats | null),
        ]);

        const enabled = mList.filter((m) => m.enabled);
        setProviders(pList);
        setModels(enabled);
        if (!silent || !hasLiveUsageRef.current) {
          setUsageList((prev) =>
            hasLiveUsageRef.current && prev.length > uList.length ? prev : uList
          );
        }
        if (!silent || !hasLiveTracesRef.current) {
          setRequestTraces((prev) =>
            hasLiveTracesRef.current && prev.length > rList.length ? prev : rList
          );
        }
        setApplications(aList);
        setProjects(projList);
        setApiKeys(kList);
        setRoutingPolicies(polList);
        setCircuits(cList);
        setBudgets(bList);
        setCacheStats(cacheRes);
        setSelectedModel((prev) =>
          prev || (enabled.length > 0 ? `${enabled[0].servingProvider}/${enabled[0].modelId}` : "")
        );
        setError(null);
        setLastUpdatedStamp(formatCompactDateTimeStamp(new Date()));
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "Failed to load gateway telemetry.");
        }
      } finally {
        if (!silent) setLoading(false);
        setRefreshing(false);
      }
    },
    [activeTenantId, getIdToken]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // Sub-second Firestore push + resilient background backup
  useEffect(() => {
    if (feedPaused || !activeTenantId) return;

    const markTick = () => setLastUpdatedStamp(formatCompactDateTimeStamp(new Date()));

    const unsubscribe = subscribeTenantRealtimeTelemetry(activeTenantId, {
      usageLimit: 1000,
      requestsLimit: 500,
      onStatusChange: (status) => setRealtimeMode(status),
      onLiveEvent: () => markTick(),
      onUsage: (items) => {
        hasLiveUsageRef.current = true;
        setUsageList(items);
      },
      onRequests: (items) => {
        hasLiveTracesRef.current = true;
        setRequestTraces(items);
      },
      onProviders: (items) => setProviders(items),
      onApplications: (items) => setApplications(items),
      onProjects: (items) => setProjects(items),
      onApiKeys: (items) => setApiKeys(items),
    });

    const onWake = () => {
      if (document.visibilityState === "visible" && !running) {
        void load(true);
      }
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);

    const backupMs = realtimeMode === "live_push" ? 15000 : 3500;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible" && !running) {
        void load(true);
      }
    }, backupMs);

    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.clearInterval(id);
    };
  }, [feedPaused, activeTenantId, running, load, realtimeMode]);

  function copyValue(id: string, value: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  }

  // Reconciled datasets
  const appNameById = useMemo(
    () => new Map(applications.map((a) => [a.applicationId, a.name])),
    [applications]
  );

  const projectNameById = useMemo(
    () => new Map(projects.map((p) => [p.projectId, p.name])),
    [projects]
  );

  const reconciledUsage = useMemo(
    () => enrichUsageWithTraces(usageList, requestTraces),
    [usageList, requestTraces]
  );

  const availableYears = useMemo(
    () => extractAvailableYears(reconciledUsage),
    [reconciledUsage]
  );

  const timeFilteredUsage = useMemo(
    () =>
      filterByTimeInterval(
        reconciledUsage,
        timeInterval,
        undefined,
        undefined,
        undefined,
        selectedYear
      ),
    [reconciledUsage, timeInterval, selectedYear]
  );

  const timeFilteredTraces = useMemo(
    () =>
      filterByTimeInterval(
        requestTraces,
        timeInterval,
        undefined,
        undefined,
        undefined,
        selectedYear
      ),
    [requestTraces, timeInterval, selectedYear]
  );

  const scopedUsage = useMemo(
    () => filterRecordsByAppScope(timeFilteredUsage, selectedAppIds, applications, apiKeys),
    [timeFilteredUsage, selectedAppIds, applications, apiKeys]
  );

  const scopedTraces = useMemo(
    () => filterRecordsByAppScope(timeFilteredTraces, selectedAppIds, applications, apiKeys),
    [timeFilteredTraces, selectedAppIds, applications, apiKeys]
  );

  const appScopedAllTimeUsage = useMemo(
    () => filterRecordsByAppScope(reconciledUsage, selectedAppIds, applications, apiKeys),
    [reconciledUsage, selectedAppIds, applications, apiKeys]
  );

  const yearlyBreakdown = useMemo(
    () => computeYearlyMetricsBreakdown(appScopedAllTimeUsage),
    [appScopedAllTimeUsage]
  );

  const analytics = useMemo(() => computeTrafficShareAnalytics(scopedUsage), [scopedUsage]);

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

  const timeWindowLabel = useMemo(
    () => formatTimeWindowLabel(timeInterval, selectedYear),
    [timeInterval, selectedYear]
  );

  const timeSpanLabel = useMemo(
    () => getTelemetryTimeSpan(scopedUsage).spanLabel,
    [scopedUsage]
  );

  // Dynamic Application Dropdown options & request counts
  const appScopeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of timeFilteredUsage) {
      const scopeId = resolveRecordAppScopeId(u, applications, apiKeys);
      counts.set(scopeId, (counts.get(scopeId) ?? 0) + 1);
    }
    return counts;
  }, [timeFilteredUsage, applications, apiKeys]);

  const appOptions = useMemo(() => {
    const registered = applications.map((app) => ({
      id: app.applicationId,
      label: app.name,
      sublabel: (app.projectId ? projectNameById.get(app.projectId) : undefined) ?? "Application",
      count: appScopeCounts.get(app.applicationId) ?? 0,
    }));
    const consoleCount = appScopeCounts.get(CONSOLE_UNSCOPED_APP_ID) ?? 0;
    const unscopedKeyCount = appScopeCounts.get(UNSCOPED_API_KEY_SCOPE_ID) ?? 0;
    const extras = [
      ...(consoleCount > 0
        ? [
          {
            id: CONSOLE_UNSCOPED_APP_ID,
            label: "Console / Playground",
            sublabel: "Direct Console",
            count: consoleCount,
          },
        ]
        : []),
      ...(unscopedKeyCount > 0
        ? [
          {
            id: UNSCOPED_API_KEY_SCOPE_ID,
            label: "Unassigned API Keys",
            sublabel: "Virtual Key",
            count: unscopedKeyCount,
          },
        ]
        : []),
    ];
    return [...registered, ...extras];
  }, [applications, projectNameById, appScopeCounts]);

  const filteredAppOptions = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    if (!q) return appOptions;
    return appOptions.filter(
      (o) => o.label.toLowerCase().includes(q) || o.sublabel.toLowerCase().includes(q)
    );
  }, [appOptions, appSearch]);

  const activeAppLabel = useMemo(() => {
    if (selectedAppIds === null) return "All Applications";
    if (selectedAppIds.length === 1) {
      return appOptions.find((o) => o.id === selectedAppIds[0])?.label ?? "1 Application";
    }
    return `${selectedAppIds.length} Applications`;
  }, [selectedAppIds, appOptions]);

  function toggleAppSelection(appId: string) {
    setPage(1);
    setSelectedAppIds((prev) => {
      if (prev === null) return [appId];
      if (prev.includes(appId)) {
        const next = prev.filter((id) => id !== appId);
        return next.length === 0 ? null : next;
      }
      return [...prev, appId];
    });
  }

  // Merge scoped traces + usage into unified 10-column Live Request rows (deduplicated by requestId)
  const allRequestRows = useMemo<GatewayRequestRow[]>(() => {
    const traceById = new Map<string, RequestTraceRecord>();
    for (const t of scopedTraces) {
      if (t.requestId) traceById.set(t.requestId, t);
    }
    const usageById = new Map<string, UsageMeteringRecord>();
    for (const u of scopedUsage) {
      if (u.requestId) usageById.set(u.requestId, u);
    }

    const seen = new Set<string>();
    const rows: GatewayRequestRow[] = [];

    const pushRow = (
      id: string,
      trace: RequestTraceRecord | null,
      usage: UsageMeteringRecord | null
    ) => {
      if (!id || seen.has(id)) return;
      seen.add(id);

      const createdAt = trace?.createdAt ?? usage?.createdAt ?? "";
      const createdTs = Date.parse(createdAt) || 0;
      const scopeId = resolveRecordAppScopeId(
        usage ?? {
          applicationId: trace?.applicationId,
          apiKeyId: trace?.apiKeyId,
          authMode: trace?.authMode,
        },
        applications,
        apiKeys
      );
      const platformLabel =
        scopeId === CONSOLE_UNSCOPED_APP_ID
          ? "Console / Playground"
          : scopeId === UNSCOPED_API_KEY_SCOPE_ID
            ? "Unassigned API Key"
            : appNameById.get(scopeId) ?? trace?.applicationId ?? "Console / Playground";

      const provider = trace?.servingProvider ?? usage?.servingProvider ?? "unknown";
      const model = trace?.resolvedModelId ?? usage?.modelId ?? "unknown";
      const inputTokens = trace?.inputTokens ?? usage?.inputTokens ?? 0;
      const outputTokens = trace?.outputTokens ?? usage?.outputTokens ?? 0;
      const totalTokens = trace?.totalTokens ?? usage?.totalTokens ?? inputTokens + outputTokens;
      const costUsd = resolveRecordCostUsd({
        servingProvider: provider,
        modelId: model,
        inputTokens,
        outputTokens,
        estimatedCostUsd: trace?.estimatedCostUsd ?? usage?.estimatedCostUsd,
      });
      const latencyMs = trace?.latencyMs ?? usage?.latencyMs ?? 0;
      const rd = trace?.routingDecision;
      const mode: "auto" | "direct" =
        rd?.mode === "direct"
          ? "direct"
          : rd?.mode === "auto" || trace?.requestedModel === "auto"
            ? "auto"
            : "direct";
      const strategy = rd?.strategy ?? mode;
      const status = trace?.status ?? usage?.status ?? "succeeded";
      const hadRetry = Boolean(
        (rd?.fallbackEvents?.length ?? 0) > 0 ||
        rd?.cascadeEvents?.some((c) => c.escalated)
      );

      rows.push({
        id,
        createdAt,
        createdTs,
        platformId: scopeId,
        platformLabel,
        provider,
        model,
        modelKey: `${provider}/${model}`,
        inputTokens,
        outputTokens,
        totalTokens,
        costUsd,
        latencyMs,
        mode,
        strategy,
        status,
        errorKind: trace?.errorKind ?? null,
        hadRetry,
        trace,
        usage,
      });
    };

    for (const t of scopedTraces) {
      pushRow(t.requestId, t, usageById.get(t.requestId) ?? null);
    }
    for (const u of scopedUsage) {
      pushRow(u.requestId || u.usageId, traceById.get(u.requestId) ?? null, u);
    }

    return rows;
  }, [scopedTraces, scopedUsage, applications, apiKeys, appNameById]);

  const distinctProviders = useMemo(
    () => Array.from(new Set(allRequestRows.map((r) => r.provider))).sort(),
    [allRequestRows]
  );

  const distinctModels = useMemo(
    () => Array.from(new Set(allRequestRows.map((r) => r.modelKey))).sort(),
    [allRequestRows]
  );

  // Filtered & sorted Live Request rows
  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allRequestRows.filter((row) => {
      if (filterProvider && row.provider !== filterProvider) return false;
      if (filterModel && row.modelKey !== filterModel) return false;
      if (filterStatus) {
        if (filterStatus === "succeeded" && row.status !== "succeeded") return false;
        if (filterStatus === "failed" && row.status === "succeeded") return false;
      }
      if (q) {
        const hay = `${row.id} ${row.platformLabel} ${row.provider} ${row.model} ${row.strategy}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = requestSortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      switch (requestSortKey) {
        case "createdAt":
          return (a.createdTs - b.createdTs) * dir;
        case "inputTokens":
          return (a.inputTokens - b.inputTokens) * dir;
        case "outputTokens":
          return (a.outputTokens - b.outputTokens) * dir;
        case "costUsd":
          return ((a.costUsd ?? -1) - (b.costUsd ?? -1)) * dir;
        case "latencyMs":
          return (a.latencyMs - b.latencyMs) * dir;
        case "status":
          return a.status.localeCompare(b.status) * dir;
      }
    });
    return list;
  }, [
    allRequestRows,
    searchQuery,
    filterProvider,
    filterModel,
    filterStatus,
    requestSortKey,
    requestSortDir,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredRequests.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRequests = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRequests.slice(start, start + pageSize);
  }, [filteredRequests, safePage, pageSize]);

  // Sorted Active Models for Model Routing tab (ONLY models with actual traffic!)
  const sortedActiveModels = useMemo(() => {
    const list = [...analytics.models];
    const dir = modelSortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      switch (modelSortKey) {
        case "requests":
          return (a.requests - b.requests) * dir;
        case "inputTokens":
          return (a.inputTokens - b.inputTokens) * dir;
        case "outputTokens":
          return (a.outputTokens - b.outputTokens) * dir;
        case "totalTokens":
          return (a.totalTokens - b.totalTokens) * dir;
        case "costUsd":
          return ((a.costUsd ?? -1) - (b.costUsd ?? -1)) * dir;
        case "avgLatencyMs":
          return ((a.avgLatencyMs ?? -1) - (b.avgLatencyMs ?? -1)) * dir;
        case "successRatePct":
          return (a.successRatePct - b.successRatePct) * dir;
        case "lastActivityAt":
          return (
            ((a.lastActivityAt ? Date.parse(a.lastActivityAt) : 0) -
              (b.lastActivityAt ? Date.parse(b.lastActivityAt) : 0)) *
            dir
          );
      }
    });
    return list;
  }, [analytics.models, modelSortKey, modelSortDir]);

  // Operational Status calculation
  const operationalStatus = useMemo(() => {
    const enabledProviders = providers.filter((p) => p.enabled);
    if (enabledProviders.length === 0) {
      return { label: "No Active Providers", tone: "neutral" as const };
    }
    const healthyCount = enabledProviders.filter((p) => p.healthStatus === "healthy").length;
    if (healthyCount === 0) {
      return { label: "Degraded", tone: "red" as const };
    }
    if (healthyCount < enabledProviders.length) {
      return { label: "Operational (Failover Armed)", tone: "amber" as const };
    }
    return { label: "Operational", tone: "emerald" as const };
  }, [providers]);

  const successRatePct =
    analytics.totalRequests > 0
      ? (analytics.succeededRequests / analytics.totalRequests) * 100
      : null;

  // Open dedicated Request Lifecycle slide-over drawer
  async function openRequestLifecycle(requestId: string) {
    setInspectedRequestId(requestId);
    setDrawerOpen(true);

    const localMatch = requestTraces.find((r) => r.requestId === requestId) ?? null;
    if (localMatch) {
      setFetchedTrace(localMatch);
      setDrawerLoading(false);
      return;
    }

    if (!activeTenantId) return;
    setFetchedTrace(null);
    setDrawerLoading(true);
    try {
      const token = await getIdToken();
      const trace = await gatewayApi.getRequestTrace(token, activeTenantId, requestId);
      setFetchedTrace(trace);
    } catch {
      setFetchedTrace(null);
    } finally {
      setDrawerLoading(false);
    }
  }

  const inspectedTrace = useMemo(() => {
    if (!inspectedRequestId) return null;
    return (
      requestTraces.find((r) => r.requestId === inspectedRequestId) ??
      (fetchedTrace?.requestId === inspectedRequestId ? fetchedTrace : null)
    );
  }, [inspectedRequestId, requestTraces, fetchedTrace]);

  const inspectedUsage = useMemo(() => {
    if (!inspectedRequestId) return null;
    return (
      reconciledUsage.find(
        (u) => u.requestId === inspectedRequestId || u.usageId === inspectedRequestId
      ) ?? null
    );
  }, [inspectedRequestId, reconciledUsage]);

  const inspectedSelectionEvent = useMemo(() => {
    if (!inspectedRequestId) return null;
    return (
      gatewayOps.routingSavings.recentDecisions.find(
        (d) => d.requestId === inspectedRequestId
      ) ?? null
    );
  }, [inspectedRequestId, gatewayOps.routingSavings.recentDecisions]);

  const inspectedPlatformName = useMemo(() => {
    if (!inspectedRequestId) return undefined;
    return allRequestRows.find((r) => r.id === inspectedRequestId)?.platformLabel;
  }, [inspectedRequestId, allRequestRows]);

  function toggleRequestSort(key: RequestSortKey) {
    setPage(1);
    if (requestSortKey === key) {
      setRequestSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setRequestSortKey(key);
      setRequestSortDir("desc");
    }
  }

  function toggleModelSort(key: ModelSortKey) {
    if (modelSortKey === key) {
      setModelSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setModelSortKey(key);
      setModelSortDir("desc");
    }
  }

  function clearTableFilters() {
    setSearchQuery("");
    setFilterProvider("");
    setFilterModel("");
    setFilterStatus("");
    setPage(1);
  }

  const hasActiveTableFilters = Boolean(
    searchQuery.trim() || filterProvider || filterModel || filterStatus
  );

  // Live provider & workload counts for NeuralRoutingCanvas
  const providerRequestCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const p of analytics.providers) out[p.provider] = p.requests;
    return out;
  }, [analytics.providers]);

  const pipelineWorkloadCounts = useMemo(() => {
    const voiceTtsStt = models.filter((m) => {
      const id = m.modelId.toLowerCase();
      return (
        id.includes("realtime") ||
        id.includes("audio") ||
        id.includes("tts") ||
        id.includes("whisper") ||
        id.includes("transcribe")
      );
    }).length;
    const apiMcp = models.filter(
      (m) => m.supportsVision || m.modelId.toLowerCase().includes("embed")
    ).length;
    return {
      appsCopilots: applications.length,
      agentsPipelines: scopedUsage.filter((u) => Boolean(u.agentId)).length,
      voiceTtsStt,
      apiMcp,
    };
  }, [applications.length, models, scopedUsage]);

  function handleTopologyNodeSelect(node: TopologyNodeSelection) {
    if (node.kind === "stage") {
      setDeepDive(
        buildCoreStageDeepDive({
          stageId: node.id,
          providers,
          models,
          usage: scopedUsage,
          requestTraces: scopedTraces,
          applications,
          apiKeys,
          routingPolicies,
          onInspectRequestId: (reqId) => {
            setDeepDive(null);
            void openRequestLifecycle(reqId);
          },
          onNavigate: (section) => {
            setDeepDive(null);
            onNavigate?.(section);
          },
        })
      );
      return;
    }

    if (node.kind === "provider") {
      const matchedProviders = providers.filter(
        (p) => node.id === "all" || p.servingProvider === node.id
      );
      const activeForProv = analytics.models.filter(
        (m) => node.id === "all" || m.provider === node.id
      );
      setDeepDive({
        eyebrow: "Live Routing Pipeline · Provider Hub",
        title: node.label,
        subtitle: `${matchedProviders.length} provider endpoint(s) · ${activeForProv.length} active model(s) in ${timeWindowLabel.toLowerCase()}`,
        accentColor: getProviderPalette(node.id).hex,
        itemsTitle: "Connected Provider Endpoints & Active Sources",
        items: matchedProviders.map((p) => {
          const link = buildProviderConnectionLinks(p, {
            applications,
            apiKeys,
            usage: scopedUsage,
          });
          const tags: DeepDiveTag[] = [
            ...link.livePlatforms.slice(0, 4).map((lp) => ({
              label: `Live App: ${lp.name} (${lp.requests} req)`,
              tone: "emerald" as const,
            })),
            ...link.authorizedPlatforms.slice(0, 3).map((ap) => ({
              label: `Connected App: ${ap.name}`,
              tone: "indigo" as const,
            })),
            ...link.activeModels.slice(0, 4).map((m) => ({
              label: `Active Model: ${m.modelId} (${m.requests})`,
              tone: "amber" as const,
            })),
          ];
          return {
            id: p.connectionId,
            title: `${p.name} (${p.servingProvider})`,
            subtitle: link.upstreamSummary,
            badge: p.enabled ? p.healthStatus : "disabled",
            badgeTone: !p.enabled
              ? "slate"
              : p.healthStatus === "healthy"
                ? "emerald"
                : p.healthStatus === "unhealthy"
                  ? "rose"
                  : "amber",
            metric:
              p.lastLatencyMs != null
                ? `${Math.round(p.lastLatencyMs)} ms · ${link.routedRequestsCount} req`
                : `${link.routedRequestsCount} req`,
            detailLines: [
              `Connected To: ${link.connectionSummary}`,
              `Connection ID: ${p.connectionId}`,
            ],
            tags:
              tags.length > 0
                ? tags
                : [
                  {
                    label: link.isServing
                      ? "Ready for live traffic"
                      : "Bypassed (unhealthy)",
                    tone: link.isServing ? "slate" : "rose",
                  },
                ],
            errorNote: link.errorSummary ? `Last Error: ${link.errorSummary}` : null,
          };
        }),
        actionLabel: "Manage Providers",
        actionSection: "providers",
      });
      return;
    }

    // Ingress workload channel inspection
    setDeepDive({
      eyebrow: "Live Routing Pipeline · Ingress Channel",
      title: node.label,
      subtitle: `${allRequestRows.length.toLocaleString()} routed request(s) across ${applications.length} registered platform(s) in ${timeWindowLabel.toLowerCase()}`,
      accentColor: "#2563eb",
      itemsTitle: "Recent Routed Requests (Click to Inspect 8-Stage Lifecycle)",
      items: allRequestRows.slice(0, 12).map((r) => ({
        id: r.id,
        title: `${r.provider}/${r.model}`,
        subtitle: `${r.platformLabel} · ${r.totalTokens.toLocaleString()} tok · ${formatUsdCost(r.costUsd)} · ${formatCompactDateTimeStamp(r.createdAt)}`,
        badge: r.status,
        badgeTone: r.status === "succeeded" ? "emerald" : "rose",
        metric: `${Math.round(r.latencyMs)} ms`,
        onClick: () => {
          setDeepDive(null);
          void openRequestLifecycle(r.id);
        },
      })),
      actionLabel: "Manage Applications",
      actionSection: "applications",
    });
  }

  // Live invocation handler (unchanged contract, hosted in Test Gateway drawer)
  async function handleInvoke(e: React.FormEvent) {
    e.preventDefault();
    const targetModel = routingMode === "auto" ? "auto" : selectedModel.trim();
    if (!activeTenantId || !targetModel || !userPrompt.trim()) return;
    setRunning(true);
    setInvokeError(null);
    setOutputText("");
    setReasoningText("");
    setMetaSummary(null);
    setLastExecutedRequestId(null);
    setActivePipelineStage(1);

    const stageTimers = [
      window.setTimeout(() => setActivePipelineStage(2), 180),
      window.setTimeout(() => setActivePipelineStage(3), 380),
      window.setTimeout(() => setActivePipelineStage(4), 620),
    ];

    try {
      const token = await getIdToken();
      const messages: Array<{ role: "system" | "user"; content: string }> = [];
      if (systemPrompt.trim()) messages.push({ role: "system", content: systemPrompt.trim() });
      messages.push({ role: "user", content: userPrompt.trim() });

      const basePayload = {
        model: targetModel,
        messages,
        application_id: testApplicationId || undefined,
        temperature: temperature ? Number(temperature) : undefined,
        max_tokens: Number(maxTokens) || undefined,
        ...(routingMode === "auto" ? { routing_profile: routingProfile } : {}),
      };

      let executedRequestId: string | null = null;

      if (streamMode && routingMode === "direct") {
        let acc = "";
        let accReasoning = "";
        let totalTokens = 0;
        let providerLabel = "";
        for await (const chunk of gatewayApi.streamChatCompletion(
          token,
          activeTenantId,
          basePayload
        )) {
          const choices =
            (chunk.choices as Array<{ delta?: { content?: string; reasoning_content?: string } }>) ??
            [];
          const delta = choices[0]?.delta;
          if (delta?.content) {
            acc += delta.content;
            setOutputText(acc);
          }
          if (delta?.reasoning_content) {
            accReasoning += delta.reasoning_content;
            setReasoningText(accReasoning);
          }
          const usage = chunk.usage as { total_tokens?: number } | undefined;
          if (usage?.total_tokens) totalTokens = usage.total_tokens;
          const rllm = chunk.routellm as
            | { serving_provider?: string; model_family?: string; request_id?: string }
            | undefined;
          if (rllm?.request_id) executedRequestId = rllm.request_id;
          if (rllm?.serving_provider) {
            providerLabel = `${rllm.serving_provider} · ${rllm.request_id}`;
          }
        }
        setMetaSummary(
          `SSE Complete · ${providerLabel || targetModel} · ${totalTokens.toLocaleString()} tokens`
        );
      } else {
        const res = await gatewayApi.invokeChatCompletion(token, activeTenantId, basePayload);
        executedRequestId = res.routellm.request_id;
        setOutputText(res.choices[0]?.message?.content ?? "");
        setReasoningText(res.choices[0]?.message?.reasoning_content ?? "");
        const costText =
          res.routellm.estimated_cost_usd != null
            ? formatUsdCost(res.routellm.estimated_cost_usd)
            : "Cost Pending";
        setMetaSummary(
          `${res.routellm.serving_provider}/${res.model} · ${res.routellm.latency_ms} ms · ${res.usage.total_tokens.toLocaleString()} tok · ${costText}`
        );
      }

      if (executedRequestId) {
        setLastExecutedRequestId(executedRequestId);
      }
      await load(true);
    } catch (err) {
      setInvokeError(err instanceof Error ? err.message : "Gateway invocation failed.");
    } finally {
      stageTimers.forEach((t) => window.clearTimeout(t));
      setRunning(false);
      window.setTimeout(() => setActivePipelineStage(null), 900);
    }
  }

  // Reusable Live Request Activity Table component (used in Overview & Live Requests tabs)
  function renderLiveRequestsTable(expandedMode: boolean) {
    return (
      <div className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] overflow-hidden">
        {/* Table Header & Controls */}
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-white/[0.06] flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                Live Request Activity
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {filteredRequests.length.toLocaleString()} request
                {filteredRequests.length === 1 ? "" : "s"} in scope · Click any row to inspect its
                8-stage lifecycle
              </p>
            </div>
            {!expandedMode && filteredRequests.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab("requests")}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Full-width log
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search request ID, platform, model..."
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50/70 dark:bg-white/[0.03] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:bg-white dark:focus:bg-[#0D121F]"
              />
            </div>

            <select
              aria-label="Filter by provider"
              value={filterProvider}
              onChange={(e) => {
                setFilterProvider(e.target.value);
                setPage(1);
              }}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            >
              <option value="">All Providers</option>
              {distinctProviders.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            {expandedMode && (
              <select
                aria-label="Filter by model"
                value={filterModel}
                onChange={(e) => {
                  setFilterModel(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm text-slate-700 dark:text-slate-200 max-w-[220px] focus:outline-none focus:ring-2 focus:ring-blue-500/25"
              >
                <option value="">All Active Models</option>
                {distinctModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter by status"
              value={filterStatus}
              onChange={(e) => {
                setFilterStatus(e.target.value);
                setPage(1);
              }}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            >
              <option value="">All Statuses</option>
              <option value="succeeded">Succeeded</option>
              <option value="failed">Failed / Blocked</option>
            </select>

            {hasActiveTableFilters && (
              <button
                type="button"
                onClick={clearTableFilters}
                className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Table Content */}
        {paginatedRequests.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-base font-medium text-slate-800 dark:text-slate-200">
              {hasActiveTableFilters
                ? "No requests match your active filters"
                : "No gateway requests recorded in this scope"}
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
              {hasActiveTableFilters
                ? "Clear one or more table filters or widen the active time window."
                : "Requests sent from connected applications, copilots, or the Test Gateway console appear here automatically in real time."}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2.5">
              {hasActiveTableFilters ? (
                <button
                  type="button"
                  onClick={clearTableFilters}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05]"
                >
                  Reset Filters
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTestDrawerOpen(true)}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                >
                  Send Test Request
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[920px]">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.02] text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleRequestSort("createdAt")}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        Time
                        <SortIcon active={requestSortKey === "createdAt"} dir={requestSortDir} />
                      </button>
                    </th>
                    <th className="py-3 px-3 whitespace-nowrap">Request ID</th>
                    <th className="py-3 px-3 whitespace-nowrap">Source Platform</th>
                    <th className="py-3 px-3 whitespace-nowrap">Provider</th>
                    <th className="py-3 px-3 whitespace-nowrap">Selected Model</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleRequestSort("inputTokens")}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        Input Tokens
                        <SortIcon active={requestSortKey === "inputTokens"} dir={requestSortDir} />
                      </button>
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleRequestSort("outputTokens")}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        Output Tokens
                        <SortIcon active={requestSortKey === "outputTokens"} dir={requestSortDir} />
                      </button>
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleRequestSort("costUsd")}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        Cost
                        <SortIcon active={requestSortKey === "costUsd"} dir={requestSortDir} />
                      </button>
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleRequestSort("latencyMs")}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        Latency
                        <SortIcon active={requestSortKey === "latencyMs"} dir={requestSortDir} />
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleRequestSort("status")}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                      >
                        Status
                        <SortIcon active={requestSortKey === "status"} dir={requestSortDir} />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05] text-sm">
                  {paginatedRequests.map((row) => {
                    const isSelected = drawerOpen && inspectedRequestId === row.id;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => void openRequestLifecycle(row.id)}
                        className={`cursor-pointer transition-colors ${isSelected
                          ? "bg-blue-50/70 dark:bg-blue-500/12"
                          : "hover:bg-slate-50/90 dark:hover:bg-white/[0.025]"
                          }`}
                      >
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {formatCompactDateTimeStamp(row.createdAt)}
                        </td>
                        <td className="py-3.5 px-3 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          <span title={row.id}>
                            {row.id.length > 14 ? `${row.id.slice(0, 14)}…` : row.id}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-slate-900 dark:text-slate-100 font-medium whitespace-nowrap max-w-[170px] truncate">
                          {row.platformLabel}
                        </td>
                        <td className="py-3.5 px-3 text-slate-600 dark:text-slate-300 capitalize whitespace-nowrap">
                          {row.provider}
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[13px] font-medium text-slate-900 dark:text-white">
                              {row.model}
                            </span>
                            <span
                              className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${row.mode === "auto"
                                ? "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300"
                                : "bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-400"
                                }`}
                            >
                              {row.mode === "auto" ? "Auto" : "Direct"}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {row.inputTokens.toLocaleString()}
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {row.outputTokens.toLocaleString()}
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                          {row.costUsd != null ? formatUsdCost(row.costUsd) : "—"}
                        </td>
                        <td className="py-3.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {row.latencyMs > 0 ? `${Math.round(row.latencyMs).toLocaleString()} ms` : "—"}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <StatusPill
                            status={row.status}
                            errorKind={row.errorKind}
                            hadRetry={row.hadRetry}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="px-5 py-3 border-t border-slate-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
              <div className="tabular-nums">
                Showing{" "}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {(safePage - 1) * pageSize + 1}–
                  {Math.min(safePage * pageSize, filteredRequests.length)}
                </span>{" "}
                of{" "}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {filteredRequests.length.toLocaleString()}
                </span>
              </div>

              <div className="flex items-center gap-3">
                {expandedMode && (
                  <label className="inline-flex items-center gap-1.5">
                    <span>Rows</span>
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(1);
                      }}
                      className="h-7 px-2 rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-xs text-slate-700 dark:text-slate-200"
                    >
                      <option value={15}>15</option>
                      <option value={30}>30</option>
                      <option value={50}>50</option>
                    </select>
                  </label>
                )}

                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous page"
                    className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.05] disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-2 tabular-nums text-slate-700 dark:text-slate-200">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    aria-label="Next page"
                    className="h-7 w-7 inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.05] disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-[1520px] mx-auto space-y-6 pb-12 min-w-0">
      {/* ================================================================
          A. GATEWAY PAGE HEADER
         ================================================================ */}
      <header className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
              {/* Operational Status */}
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                <span
                  className={`w-2 h-2 rounded-full ${operationalStatus.tone === "emerald"
                    ? "bg-emerald-500"
                    : operationalStatus.tone === "amber"
                      ? "bg-amber-500"
                      : operationalStatus.tone === "red"
                        ? "bg-red-500"
                        : "bg-slate-400"
                    }`}
                />
                {operationalStatus.label}
              </span>

              <span className="text-slate-300 dark:text-slate-700">·</span>

              {/* Real-time Connection Status */}
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${feedPaused
                    ? "bg-amber-500"
                    : realtimeMode === "live_push"
                      ? "bg-blue-500"
                      : "bg-slate-400"
                    }`}
                />
                {feedPaused
                  ? "Stream Paused"
                  : realtimeMode === "live_push"
                    ? "Connected · Live Push"
                    : "Connected · Polling"}
              </span>

              {lastUpdatedStamp && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="tabular-nums">Updated {lastUpdatedStamp}</span>
                </>
              )}
            </div>

            <h1 className="text-[30px] sm:text-[34px] font-semibold tracking-tight text-slate-950 dark:text-white leading-tight">
              Real-Time Gateway
            </h1>
            <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400 max-w-2xl">
              Live visibility into AI requests, intelligent model routing, and gateway performance.
            </p>
          </div>

          {/* Compact Action Controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => copyValue("gw-endpoint", `${GATEWAY_URL}/v1`)}
              title={`${GATEWAY_URL}/v1`}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors"
            >
              {copiedId === "gw-endpoint" ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Endpoint Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-400" />
                  Copy Endpoint
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setFeedPaused((p) => !p)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors"
            >
              {feedPaused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Resume
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-slate-400" />
                  Pause
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void load(true)}
              disabled={refreshing}
              aria-label="Refresh telemetry"
              className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => setTestDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors"
            >
              <Terminal className="w-3.5 h-3.5" />
              Test Gateway
            </button>
          </div>
        </div>

        {/* Compact Scope & Time Range Bar */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pt-1">
          {/* Dynamic Application Dropdown */}
          <div className="relative" ref={appDropdownRef}>
            <button
              type="button"
              onClick={() => setAppDropdownOpen((o) => !o)}
              className="inline-flex items-center justify-between gap-3 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors min-w-[210px]"
            >
              <span className="truncate">
                <span className="text-slate-400 dark:text-slate-500 mr-1.5 font-normal">App:</span>
                <span className="font-medium">{activeAppLabel}</span>
              </span>
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            {appDropdownOpen && (
              <div className="absolute left-0 mt-1.5 w-80 max-w-[calc(100vw-2rem)] z-40 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] shadow-xl p-2 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={appSearch}
                    onChange={(e) => setAppSearch(e.target.value)}
                    placeholder="Filter applications..."
                    className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                  />
                </div>

                <div className="max-h-64 overflow-y-auto space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedAppIds(null);
                      setPage(1);
                      setAppDropdownOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${selectedAppIds === null
                      ? "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-medium"
                      : "text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                      }`}
                  >
                    <span>All Applications (Combined)</span>
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">
                      {timeFilteredUsage.length.toLocaleString()}
                    </span>
                  </button>

                  {filteredAppOptions.map((opt) => {
                    const checked = selectedAppIds?.includes(opt.id) ?? false;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleAppSelection(opt.id)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${checked
                          ? "bg-blue-50/70 dark:bg-blue-500/12 text-slate-900 dark:text-white"
                          : "text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                          }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${checked
                              ? "bg-blue-600 border-blue-600 text-white"
                              : "border-slate-300 dark:border-white/[0.2]"
                              }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <div className="min-w-0">
                            <div className="font-medium truncate">{opt.label}</div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {opt.sublabel}
                            </div>
                          </div>
                        </div>
                        <span className="tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                          {opt.count.toLocaleString()}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Clean Time-Range Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50/80 dark:bg-white/[0.03] p-0.5">
              {TIME_RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setTimeInterval(opt.id);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${timeInterval === opt.id
                    ? "bg-white dark:bg-white/[0.1] text-slate-950 dark:text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {timeInterval === "year" && (
              <select
                aria-label="Select year"
                value={selectedYear}
                onChange={(e) => {
                  setSelectedYear(Number(e.target.value));
                  setPage(1);
                }}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-xs font-medium text-slate-800 dark:text-slate-100 tabular-nums"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Clean Horizontal Section Tabs */}
        <nav
          aria-label="Gateway sections"
          className="border-b border-slate-200 dark:border-white/[0.08] flex items-center gap-6 overflow-x-auto"
        >
          {(
            [
              { id: "overview", label: "Overview" },
              {
                id: "requests",
                label: "Live Requests",
                count: allRequestRows.length,
              },
              {
                id: "routing",
                label: "Model Routing",
                count: analytics.models.length,
              },
              { id: "analytics", label: "Analytics" },
            ] as Array<{ id: GatewaySectionTab; label: string; count?: number }>
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-2 ${active
                  ? "border-blue-600 text-slate-950 dark:text-white dark:border-blue-400"
                  : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ${active
                      ? "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300"
                      : "bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400"
                      }`}
                  >
                    {tab.count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Restrained Error & Paused Notices */}
      {error && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-red-200 dark:border-red-500/25 bg-red-50 dark:bg-red-500/10 text-sm text-red-700 dark:text-red-300">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void load(false)}
            className="px-3 py-1 rounded-md bg-white dark:bg-red-500/20 border border-red-200 dark:border-red-500/30 text-xs font-medium shrink-0 hover:bg-red-50"
          >
            Retry
          </button>
        </div>
      )}

      {feedPaused && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-amber-200 dark:border-amber-500/25 bg-amber-50/80 dark:bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200">
          <span>Real-time updates are paused. Displaying the last synchronized snapshot.</span>
          <button
            type="button"
            onClick={() => setFeedPaused(false)}
            className="font-semibold underline underline-offset-2 shrink-0"
          >
            Resume live stream
          </button>
        </div>
      )}

      {/* ================================================================
          B. GATEWAY PERFORMANCE OVERVIEW (Uniform 6-Card Row)
         ================================================================ */}
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-[116px] rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-white dark:bg-[#0D121F] p-4 animate-pulse"
            >
              <div className="h-3.5 w-24 rounded bg-slate-200 dark:bg-white/[0.08]" />
              <div className="h-8 w-20 rounded bg-slate-200 dark:bg-white/[0.08] mt-3" />
              <div className="h-3 w-28 rounded bg-slate-100 dark:bg-white/[0.05] mt-2.5" />
            </div>
          ))}
        </div>
      ) : (
        <section
          aria-label="Gateway Performance Overview"
          className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4"
        >
          {/* 1. Total Requests */}
          <div
            title={`Total gateway requests in ${timeWindowLabel}`}
            className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4 flex flex-col justify-between min-h-[116px]"
          >
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Requests
            </span>
            <div className="text-[28px] sm:text-[32px] font-semibold tracking-tight tabular-nums text-slate-950 dark:text-white leading-none my-2">
              {analytics.totalRequests.toLocaleString()}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {analytics.failedRequests > 0
                ? `${analytics.failedRequests.toLocaleString()} failed · ${timeWindowLabel}`
                : timeWindowLabel}
            </span>
          </div>

          {/* 2. Successful Requests */}
          <div
            title="Requests that completed without gateway or upstream failure"
            className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4 flex flex-col justify-between min-h-[116px]"
          >
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Successful Requests
            </span>
            <div className="text-[28px] sm:text-[32px] font-semibold tracking-tight tabular-nums text-slate-950 dark:text-white leading-none my-2">
              {analytics.succeededRequests.toLocaleString()}
            </div>
            <span
              className={`text-xs font-medium tabular-nums truncate ${successRatePct == null
                ? "text-slate-400"
                : successRatePct >= 95
                  ? "text-emerald-600 dark:text-emerald-400"
                  : successRatePct >= 80
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-red-600 dark:text-red-400"
                }`}
            >
              {successRatePct != null ? `${successRatePct.toFixed(1)}% success rate` : "No completed calls"}
            </span>
          </div>

          {/* 3. Average Latency */}
          <div
            title="Mean end-to-end gateway latency across metered requests"
            className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4 flex flex-col justify-between min-h-[116px]"
          >
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Average Latency
            </span>
            <div className="text-[28px] sm:text-[32px] font-semibold tracking-tight tabular-nums text-slate-950 dark:text-white leading-none my-2">
              {analytics.avgLatencyMs != null ? (
                <>
                  {analytics.avgLatencyMs.toLocaleString()}
                  <span className="text-sm font-normal text-slate-500 dark:text-slate-400 ml-1">
                    ms
                  </span>
                </>
              ) : (
                "—"
              )}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {gatewayOps.loadBalancer.p50LatencyMs != null &&
                gatewayOps.loadBalancer.p95LatencyMs != null
                ? `P50 ${gatewayOps.loadBalancer.p50LatencyMs} · P95 ${gatewayOps.loadBalancer.p95LatencyMs} ms`
                : "End-to-end response"}
            </span>
          </div>

          {/* 4. Total Tokens */}
          <div
            title="Combined prompt (input) and completion (output) tokens metered"
            className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4 flex flex-col justify-between min-h-[116px]"
          >
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Tokens
            </span>
            <div className="text-[28px] sm:text-[32px] font-semibold tracking-tight tabular-nums text-slate-950 dark:text-white leading-none my-2">
              {analytics.totalTokens.toLocaleString()}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {analytics.totalInputTokens.toLocaleString()} in ·{" "}
              {analytics.totalOutputTokens.toLocaleString()} out
            </span>
          </div>

          {/* 5. Total Cost */}
          <div
            title="Verified spend computed strictly from provider-documented pricing"
            className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4 flex flex-col justify-between min-h-[116px]"
          >
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Cost
            </span>
            <div className="text-[28px] sm:text-[32px] font-semibold tracking-tight tabular-nums text-slate-950 dark:text-white leading-none my-2 truncate">
              {analytics.totalCostUsd != null ? formatUsdCost(analytics.totalCostUsd) : "—"}
            </div>
            <span className="text-xs tabular-nums truncate">
              {gatewayOps.routingSavings.cumulativeSavingsPct != null &&
                gatewayOps.routingSavings.cumulativeSavedUsd > 0 ? (
                <span className="font-medium text-emerald-600 dark:text-emerald-400">
                  Auto saved {gatewayOps.routingSavings.cumulativeSavingsPct.toFixed(1)}%
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  {analytics.avgCostPerRequestUsd != null
                    ? `${formatUsdCost(analytics.avgCostPerRequestUsd)} / req`
                    : "Verified pricing"}
                </span>
              )}
            </span>
          </div>

          {/* 6. Active Models */}
          <div
            title="Distinct models that have processed live requests in the active scope"
            className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4 flex flex-col justify-between min-h-[116px]"
          >
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Active Models
            </span>
            <div className="text-[28px] sm:text-[32px] font-semibold tracking-tight tabular-nums text-slate-950 dark:text-white leading-none my-2">
              {analytics.models.length}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
              Across {analytics.providers.length} active provider
              {analytics.providers.length === 1 ? "" : "s"}
            </span>
          </div>
        </section>
      )}

      {/* ================================================================
          C. MAIN TAB WORKSPACE (Progressive Disclosure, Zero Duplication)
         ================================================================ */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          {/* Interactive 3D Live Routing Pipeline · AUTO MODE */}
          <NeuralRoutingCanvas
            activeMode={routingMode}
            activeProvidersCount={
              analytics.providers.length || providers.filter((p) => p.enabled).length
            }
            activeModelsCount={analytics.models.length}
            availableModelsCount={models.length}
            connectedProviders={providers}
            providerRequestCounts={providerRequestCounts}
            workloadCounts={pipelineWorkloadCounts}
            activePipelineStage={activePipelineStage}
            liveStreaming={!feedPaused}
            latestDecision={gatewayOps.routingSavings.latestDecision}
            activeModels={gatewayOps.activeModels}
            cumulativeSavedUsd={gatewayOps.routingSavings.cumulativeSavedUsd}
            cumulativeSavingsPct={gatewayOps.routingSavings.cumulativeSavingsPct}
            onInspectLatestDecision={(event) => void openRequestLifecycle(event.requestId)}
            onInspectActiveModel={(model) =>
              setDeepDive(
                buildGatewayActiveModelDeepDive(model, gatewayOps, {
                  onInspectRequestId: (reqId) => {
                    setDeepDive(null);
                    void openRequestLifecycle(reqId);
                  },
                  onNavigate: (section) => {
                    setDeepDive(null);
                    onNavigate?.(section);
                  },
                })
              )
            }
            onNodeSelect={handleTopologyNodeSelect}
          />

          {/* Primary + Secondary Workspace Split */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Primary Area: Live Request Activity */}
            <div className="xl:col-span-9 min-w-0">{renderLiveRequestsTable(false)}</div>

            {/* Secondary Area: Compact Gateway Activity Summary */}
            <aside className="xl:col-span-3 space-y-4 min-w-0">
              <div className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-5 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Gateway Activity Summary
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Live operational pulse for {timeWindowLabel.toLowerCase()}
                  </p>
                </div>

                {/* Live Operational Counters */}
                <dl className="space-y-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">Requests Processing</dt>
                    <dd className="font-semibold tabular-nums text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                      {running && (
                        <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                      )}
                      {running ? 1 : 0}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">Completed (5m / 1h)</dt>
                    <dd className="font-semibold tabular-nums text-slate-900 dark:text-white">
                      {gatewayOps.loadBalancer.requestsLast5m} /{" "}
                      {gatewayOps.loadBalancer.requestsLast60m}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">Failed Requests</dt>
                    <dd>
                      {analytics.failedRequests > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setFilterStatus(filterStatus === "failed" ? "" : "failed");
                            setPage(1);
                          }}
                          className="font-semibold tabular-nums text-red-600 dark:text-red-400 hover:underline"
                        >
                          {analytics.failedRequests.toLocaleString()}
                        </button>
                      ) : (
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                          0
                        </span>
                      )}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">Auto-Routed Share</dt>
                    <dd className="font-semibold tabular-nums text-slate-900 dark:text-white">
                      {gatewayOps.totalRequests > 0
                        ? `${gatewayOps.routingEngine.autoSharePct.toFixed(1)}%`
                        : "—"}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">Failover Recoveries</dt>
                    <dd className="font-semibold tabular-nums text-slate-900 dark:text-white">
                      {gatewayOps.circuitBreaker.failoverRecoveries}
                    </dd>
                  </div>
                </dl>

                {/* Active Providers */}
                <div className="pt-4 border-t border-slate-100 dark:border-white/[0.06] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Active Providers
                    </span>
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate("providers")}
                        className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Manage
                      </button>
                    )}
                  </div>

                  {analytics.providers.length === 0 ? (
                    <p className="text-xs text-slate-400">No active provider traffic yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {analytics.providers.map((p) => {
                        const healthyConn = providers.some(
                          (conn) =>
                            conn.servingProvider === p.provider &&
                            conn.enabled &&
                            conn.healthStatus === "healthy"
                        );
                        return (
                          <button
                            key={p.provider}
                            type="button"
                            onClick={() => {
                              setFilterProvider(filterProvider === p.provider ? "" : p.provider);
                              setPage(1);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${filterProvider === p.provider
                              ? "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300"
                              : "hover:bg-slate-50 dark:hover:bg-white/[0.04] text-slate-700 dark:text-slate-200"
                              }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${healthyConn ? "bg-emerald-500" : "bg-amber-500"
                                  }`}
                              />
                              <span className="font-medium truncate">{p.displayName}</span>
                            </span>
                            <span className="tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                              {p.trafficSharePct.toFixed(0)}% · {p.requests}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Top Active Models */}
                <div className="pt-4 border-t border-slate-100 dark:border-white/[0.06] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Top Active Models
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("routing")}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      All ({analytics.models.length})
                    </button>
                  </div>

                  {analytics.models.length === 0 ? (
                    <p className="text-xs text-slate-400">No active models in window.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {analytics.models.slice(0, 4).map((m) => (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => {
                            setFilterModel(filterModel === m.key ? "" : m.key);
                            setPage(1);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${filterModel === m.key
                            ? "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300"
                            : "hover:bg-slate-50 dark:hover:bg-white/[0.04] text-slate-700 dark:text-slate-200"
                            }`}
                        >
                          <span className="font-mono truncate">{m.modelId}</span>
                          <span className="tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            {m.trafficSharePct.toFixed(0)}%
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </aside>
          </div>

          {/* Concise Progressive-Disclosure Navigation Cards (Zero Duplication) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => setActiveTab("routing")}
              className="group text-left rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-5 hover:border-blue-300 dark:hover:border-blue-500/40 transition-colors flex items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Intelligent Model Routing
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {analytics.models.length} active model
                  {analytics.models.length === 1 ? "" : "s"} serving traffic ·{" "}
                  {gatewayOps.routingEngine.autoCount} Auto /{" "}
                  {gatewayOps.routingEngine.directCount} Direct
                  {gatewayOps.routingSavings.cumulativeSavedUsd > 0
                    ? ` · ${formatUsdCost(gatewayOps.routingSavings.cumulativeSavedUsd)} saved`
                    : ""}
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 shrink-0 group-hover:translate-x-0.5 transition-transform">
                Inspect Models
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("analytics")}
              className="group text-left rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-5 hover:border-blue-300 dark:hover:border-blue-500/40 transition-colors flex items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Provider &amp; Traffic Analytics
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Traffic distribution, volume &amp; latency comparisons, token consumption, and
                  cost breakdown for {timeWindowLabel.toLowerCase()}.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 shrink-0 group-hover:translate-x-0.5 transition-transform">
                View Charts
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>
        </div>
      )}

      {/* ================================================================
          LIVE REQUESTS TAB (Full-Width Dedicated Log)
         ================================================================ */}
      {activeTab === "requests" && renderLiveRequestsTable(true)}

      {/* ================================================================
          E. INTELLIGENT MODEL ROUTING TAB (Active Models ONLY)
         ================================================================ */}
      {activeTab === "routing" && (
        <div className="space-y-6">
          {/* Concise Routing Intelligence Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Auto Routing Share
              </div>
              <div className="text-2xl font-semibold tabular-nums text-slate-950 dark:text-white mt-1.5">
                {gatewayOps.totalRequests > 0
                  ? `${gatewayOps.routingEngine.autoSharePct.toFixed(1)}%`
                  : "—"}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {gatewayOps.routingEngine.autoCount} auto · {gatewayOps.routingEngine.directCount}{" "}
                direct
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Verified Auto Cost Savings
              </div>
              <div className="text-2xl font-semibold tabular-nums text-slate-950 dark:text-white mt-1.5">
                {gatewayOps.routingSavings.cumulativeSavedUsd > 0
                  ? formatUsdCost(gatewayOps.routingSavings.cumulativeSavedUsd)
                  : "—"}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {gatewayOps.routingSavings.cumulativeSavingsPct != null &&
                  gatewayOps.routingSavings.cumulativeSavedUsd > 0
                  ? `-${gatewayOps.routingSavings.cumulativeSavingsPct.toFixed(1)}% vs. evaluated baseline`
                  : `${gatewayOps.routingSavings.autoRoutedComparableCount} comparable auto calls`}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Avg Candidates Evaluated
              </div>
              <div className="text-2xl font-semibold tabular-nums text-slate-950 dark:text-white mt-1.5">
                {gatewayOps.routingEngine.avgCandidatesScored > 0
                  ? gatewayOps.routingEngine.avgCandidatesScored
                  : "—"}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Per auto-routed request
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Failovers &amp; Escalations
              </div>
              <div className="text-2xl font-semibold tabular-nums text-slate-950 dark:text-white mt-1.5">
                {gatewayOps.circuitBreaker.failoverRecoveries +
                  gatewayOps.circuitBreaker.cascadeEscalations}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                {gatewayOps.circuitBreaker.failoverRecoveries} failovers ·{" "}
                {gatewayOps.circuitBreaker.cascadeEscalations} cascades
              </div>
            </div>
          </div>

          {/* Active Models Currently Serving Gateway Traffic (NEVER full catalog) */}
          <section className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200/80 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                  Active Models in Gateway Traffic
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Showing only the {sortedActiveModels.length} model
                  {sortedActiveModels.length === 1 ? "" : "s"} actively handling requests in{" "}
                  {timeWindowLabel.toLowerCase()}
                </p>
              </div>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate("model-registry")}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Open Full Model Registry →
                </button>
              )}
            </div>

            {sortedActiveModels.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <p className="text-base font-medium text-slate-800 dark:text-slate-200">
                  No active models in the selected window
                </p>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                  Models appear here automatically once they serve live requests through RouteLLM.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[960px]">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.02] text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Provider</th>
                      <th className="py-3 px-3">Model Identifier</th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleModelSort("requests")}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        >
                          Requests
                          <SortIcon active={modelSortKey === "requests"} dir={modelSortDir} />
                        </button>
                      </th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleModelSort("inputTokens")}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        >
                          Input Tokens
                          <SortIcon active={modelSortKey === "inputTokens"} dir={modelSortDir} />
                        </button>
                      </th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleModelSort("outputTokens")}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        >
                          Output Tokens
                          <SortIcon active={modelSortKey === "outputTokens"} dir={modelSortDir} />
                        </button>
                      </th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleModelSort("totalTokens")}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        >
                          Total Tokens
                          <SortIcon active={modelSortKey === "totalTokens"} dir={modelSortDir} />
                        </button>
                      </th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleModelSort("costUsd")}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        >
                          Cost
                          <SortIcon active={modelSortKey === "costUsd"} dir={modelSortDir} />
                        </button>
                      </th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleModelSort("avgLatencyMs")}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        >
                          Avg Latency
                          <SortIcon active={modelSortKey === "avgLatencyMs"} dir={modelSortDir} />
                        </button>
                      </th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleModelSort("successRatePct")}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        >
                          Success Rate
                          <SortIcon active={modelSortKey === "successRatePct"} dir={modelSortDir} />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleModelSort("lastActivityAt")}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        >
                          Last Activity
                          <SortIcon active={modelSortKey === "lastActivityAt"} dir={modelSortDir} />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05] text-sm">
                    {sortedActiveModels.map((m) => {
                      const latestForModel = allRequestRows.find((r) => r.modelKey === m.key);
                      return (
                        <tr
                          key={m.key}
                          onClick={() => {
                            if (latestForModel) {
                              void openRequestLifecycle(latestForModel.id);
                            }
                          }}
                          className="cursor-pointer hover:bg-slate-50/90 dark:hover:bg-white/[0.025] transition-colors"
                        >
                          <td className="py-3.5 px-4 capitalize text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {m.provider}
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[13px] font-semibold text-slate-900 dark:text-white">
                                {m.modelId}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFilterModel(m.key);
                                  setActiveTab("requests");
                                  setPage(1);
                                }}
                                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                Filter log
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums whitespace-nowrap">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {m.requests.toLocaleString()}
                            </span>
                            <span className="text-xs text-slate-400 ml-1.5">
                              ({m.trafficSharePct.toFixed(1)}%)
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {m.inputTokens.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {m.outputTokens.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {m.totalTokens.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                            {m.costUsd != null ? formatUsdCost(m.costUsd) : "—"}
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {m.avgLatencyMs != null ? `${m.avgLatencyMs.toLocaleString()} ms` : "—"}
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums whitespace-nowrap">
                            <span
                              className={`font-medium ${m.successRatePct >= 95
                                ? "text-emerald-600 dark:text-emerald-400"
                                : m.successRatePct >= 80
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-red-600 dark:text-red-400"
                                }`}
                            >
                              {m.successRatePct.toFixed(1)}%
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                            {m.lastActivityAt
                              ? formatCompactDateTimeStamp(m.lastActivityAt)
                              : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Recent Routing Decisions & Rationale (Clean compact list) */}
          {gatewayOps.routingSavings.recentDecisions.length > 0 && (
            <section className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200/80 dark:border-white/[0.06]">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Recent Routing Decisions
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Actual model selection rationales recorded by the routing engine · Click any row
                  for full candidate scoring
                </p>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                {gatewayOps.routingSavings.recentDecisions.slice(0, 6).map((dec) => (
                  <button
                    key={dec.requestId}
                    type="button"
                    onClick={() => void openRequestLifecycle(dec.requestId)}
                    className="w-full px-5 py-3.5 text-left hover:bg-slate-50/90 dark:hover:bg-white/[0.025] transition-colors flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium text-slate-900 dark:text-white">
                          {dec.sourceLabel}
                        </span>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {dec.requestedModel}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                        <span className="font-mono text-[13px] font-semibold text-blue-700 dark:text-blue-300">
                          {dec.selectedModelKey}
                        </span>
                        {dec.savedUsd != null && dec.savedUsd > 0 && dec.savingsPct != null && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25 tabular-nums">
                            -{dec.savingsPct.toFixed(1)}% ({formatUsdCost(dec.savedUsd)} saved)
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                        {dec.modelReason}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      <span>{Math.round(dec.selectedLatencyMs)} ms</span>
                      <span>{formatCompactDateTimeStamp(dec.createdAt)}</span>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ================================================================
          F. PROVIDER & TRAFFIC ANALYTICS TAB
         ================================================================ */}
      {activeTab === "analytics" && (
        <GatewayAnalyticsPanel
          analytics={analytics}
          timeWindowLabel={timeWindowLabel}
          timeSpanLabel={timeSpanLabel}
          yearlyBreakdown={yearlyBreakdown}
          selectedYear={selectedYear}
          showYearlyBreakdown={timeInterval === "year"}
          onSelectYear={(yr) => {
            setSelectedYear(yr);
            setTimeInterval("year");
          }}
          onSelectModel={(modelKey) => {
            setFilterModel(modelKey);
            setActiveTab("requests");
            setPage(1);
          }}
          onSelectProvider={(provider) => {
            setFilterProvider(provider);
            setActiveTab("requests");
            setPage(1);
          }}
        />
      )}

      {/* ================================================================
          D. REQUEST LIFECYCLE INSPECTION DRAWER (On-Demand Only)
         ================================================================ */}
      <RequestLifecycleDrawer
        open={drawerOpen}
        loading={drawerLoading}
        trace={inspectedTrace}
        fallbackUsage={inspectedUsage}
        selectionEvent={inspectedSelectionEvent}
        sourcePlatformName={inspectedPlatformName}
        onClose={() => setDrawerOpen(false)}
      />

      {/* Pipeline Node & Active Model Deep-Dive Drawer */}
      <DeepDiveDrawer
        content={deepDive}
        onClose={() => setDeepDive(null)}
        onNavigate={(section) => {
          setDeepDive(null);
          onNavigate?.(section);
        }}
      />

      {/* ================================================================
          TEST GATEWAY & SDK DRAWER (On-Demand Only)
         ================================================================ */}
      <GatewayTestDrawer
        open={testDrawerOpen}
        gatewayUrl={GATEWAY_URL}
        models={
          testApplicationId
            ? models.filter((m) => m.applicationId === testApplicationId)
            : models
        }
        applications={applications}
        testApplicationId={testApplicationId}
        onTestApplicationIdChange={setTestApplicationId}
        routingMode={routingMode}
        onRoutingModeChange={setRoutingMode}
        routingProfile={routingProfile}
        onRoutingProfileChange={setRoutingProfile}
        selectedModel={selectedModel}
        onSelectedModelChange={setSelectedModel}
        systemPrompt={systemPrompt}
        onSystemPromptChange={setSystemPrompt}
        userPrompt={userPrompt}
        onUserPromptChange={setUserPrompt}
        streamMode={streamMode}
        onStreamModeChange={setStreamMode}
        temperature={temperature}
        onTemperatureChange={setTemperature}
        maxTokens={maxTokens}
        onMaxTokensChange={setMaxTokens}
        running={running}
        outputText={outputText}
        reasoningText={reasoningText}
        metaSummary={metaSummary}
        lastExecutedRequestId={lastExecutedRequestId}
        error={invokeError}
        onInvoke={handleInvoke}
        onInspectLastRequest={(reqId) => {
          setTestDrawerOpen(false);
          void openRequestLifecycle(reqId);
        }}
        onClose={() => setTestDrawerOpen(false)}
      />
    </div>
  );
}
