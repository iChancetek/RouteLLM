"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Check,
  Code2,
  Copy,
  Cpu,
  Database,
  Filter,
  Gauge,
  GitFork,
  Layers,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  Terminal,
  Zap,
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
  NeuralRoutingCanvas,
  TopologyNodeSelection,
} from "@/components/NeuralRoutingCanvas";
import { GatewayOperationsPanel } from "@/components/GatewayOperationsPanel";
import { MetricsScopeFilterBar } from "@/components/MetricsScopeFilterBar";
import { RealtimeLatencySparkBars } from "@/components/charts/TelemetryCharts";
import { RequestLifecyclePanel } from "@/components/RequestLifecyclePanel";
import { TrafficMetricId, TrafficShareSection } from "@/components/TrafficShareSection";
import { DeepDiveContent, DeepDiveDrawer, DeepDiveTag } from "@/components/DeepDiveDrawer";
import {
  TimeIntervalId,
  buildModelPerformanceBars,
  buildProviderConnectionLinks,
  computeTrafficShareAnalytics,
  enrichUsageWithTraces,
  filterByTimeInterval,
  filterRecordsByAppScope,
  formatCompactDateTimeStamp,
  formatTimeWindowLabel,
  formatUsdCost,
  getProviderPalette,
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
import { buildCoreStageDeepDive, buildModelDeepDive } from "@/lib/stage-deep-dive";

const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:8000";

const QUICK_PROMPTS = [
  {
    label: "Simple Classification (Economical)",
    text: "Classify the sentiment of this customer review as Positive, Neutral, or Negative: 'RouteLLM made switching between AI providers effortless.'",
  },
  {
    label: "Complex Reasoning",
    text: "Analyze step-by-step the architectural trade-offs between cascading model routing and predictive learned routing at 500 RPS.",
  },
  {
    label: "Code Generation",
    text: "Write a concise TypeScript function with exponential backoff retry for an OpenAI-compatible client.",
  },
];

interface AiGatewayViewProps {
  onNavigate?: (sectionId: string) => void;
}

export function AiGatewayView({ onNavigate }: AiGatewayViewProps) {
  const { activeTenantId, getIdToken } = useAuthTenant();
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

  // Dynamic Application Dropdown & Multi-Horizon Time Range / By-Year scope
  const [selectedAppIds, setSelectedAppIds] = useState<string[] | null>(null);
  const [timeInterval, setTimeInterval] = useState<TimeIntervalId>("realtime");
  const [selectedYear, setSelectedYear] = useState<number>(() => new Date().getFullYear());
  const hasLiveUsageRef = useRef(false);
  const hasLiveTracesRef = useRef(false);

  const [selectedTrace, setSelectedTrace] = useState<RequestTraceRecord | null>(null);
  const [liveProcessingStage, setLiveProcessingStage] = useState<number | null>(null);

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
  const [running, setRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<1 | 2 | 3 | 4 | null>(null);

  // Live Gateway Activity Feed Filters (Section 3B)
  const [feedPaused, setFeedPaused] = useState(false);
  const [realtimeMode, setRealtimeMode] = useState<"live_push" | "fallback">("fallback");
  const [lastLiveTick, setLastLiveTick] = useState<string>("");
  const [filterProvider, setFilterProvider] = useState("");
  const [filterModel, setFilterModel] = useState("");
  const [filterPlatform, setFilterPlatform] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterFromDate, setFilterFromDate] = useState("");
  const [filterToDate, setFilterToDate] = useState("");

  const [loading, setLoading] = useState(true);
  const [sdkTab, setSdkTab] = useState<"openai" | "python" | "ts" | "curl">("openai");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deepDive, setDeepDive] = useState<DeepDiveContent | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!activeTenantId) return;
      if (!silent) setLoading(true);
      try {
        const token = await getIdToken();
        const [pList, mList, uList, rList, aList, projList, kList, polList, cList, bList, cacheRes] =
          await Promise.all([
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
        setSelectedTrace((prev) => prev ?? (rList.length > 0 ? rList[0] : null));
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "Failed to load gateway data.");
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

  // True sub-second Firestore real-time push for 8-Stage Lifecycle & Live Activity Feed
  useEffect(() => {
    if (feedPaused || !activeTenantId) return;

    const markTick = () => setLastLiveTick(formatCompactDateTimeStamp(new Date()));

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
        if (items.length > 0 && !running) {
          setSelectedTrace((prev) => {
            // Auto-advance selected trace to the newest incoming request unless user is inspecting an older specific one
            if (!prev || prev.requestId === items[0].requestId || items[0].createdAt > prev.createdAt) {
              return items[0];
            }
            return prev;
          });
        }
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
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  }

  const appNameById = useMemo(
    () => new Map(applications.map((a) => [a.applicationId, a.name])),
    [applications]
  );

  const reconciledUsage = useMemo(
    () => enrichUsageWithTraces(usageList, requestTraces),
    [usageList, requestTraces]
  );

  const timeFilteredUsage = useMemo(
    () =>
      filterByTimeInterval(reconciledUsage, timeInterval, undefined, undefined, undefined, selectedYear),
    [reconciledUsage, timeInterval, selectedYear]
  );

  const timeFilteredTraces = useMemo(
    () =>
      filterByTimeInterval(requestTraces, timeInterval, undefined, undefined, undefined, selectedYear),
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
    [providers, scopedUsage, scopedTraces, applications, apiKeys, routingPolicies, circuits, budgets, cacheStats]
  );

  const providerRequestCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const p of analytics.providers) out[p.provider] = p.requests;
    return out;
  }, [analytics.providers]);

  async function inspectRequestById(requestId: string) {
    if (!activeTenantId) return;
    const localMatch = requestTraces.find((r) => r.requestId === requestId);
    if (localMatch) {
      setSelectedTrace(localMatch);
      return;
    }
    try {
      const token = await getIdToken();
      const trace = await gatewayApi.getRequestTrace(token, activeTenantId, requestId);
      setSelectedTrace(trace);
    } catch {
      // keep existing selection
    }
  }

  async function handleInvoke(e: React.FormEvent) {
    e.preventDefault();
    const targetModel = routingMode === "auto" ? "auto" : selectedModel.trim();
    if (!activeTenantId || !targetModel || !userPrompt.trim()) return;
    setRunning(true);
    setError(null);
    setOutputText("");
    setReasoningText("");
    setMetaSummary(null);
    setSelectedTrace(null);
    setActiveStage(1);
    setLiveProcessingStage(1);

    const timers = [
      window.setTimeout(() => {
        setActiveStage(2);
        setLiveProcessingStage(3);
      }, 180),
      window.setTimeout(() => {
        setActiveStage(3);
        setLiveProcessingStage(4);
      }, 380),
      window.setTimeout(() => {
        setActiveStage(4);
        setLiveProcessingStage(6);
      }, 620),
    ];

    try {
      const token = await getIdToken();
      const messages: Array<{ role: "system" | "user"; content: string }> = [];
      if (systemPrompt.trim()) messages.push({ role: "system", content: systemPrompt.trim() });
      messages.push({ role: "user", content: userPrompt.trim() });

      const basePayload = {
        model: targetModel,
        messages,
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
        for await (const chunk of gatewayApi.streamChatCompletion(token, activeTenantId, basePayload)) {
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
            providerLabel = `${rllm.serving_provider} (${rllm.model_family}) · ${rllm.request_id}`;
          }
        }
        setMetaSummary(
          `SSE Stream Complete · ${providerLabel || targetModel} · ${totalTokens} tokens`
        );
      } else {
        const res = await gatewayApi.invokeChatCompletion(token, activeTenantId, basePayload);
        executedRequestId = res.routellm.request_id;
        setOutputText(res.choices[0]?.message?.content ?? "");
        setReasoningText(res.choices[0]?.message?.reasoning_content ?? "");
        const costText =
          res.routellm.estimated_cost_usd != null
            ? `$${res.routellm.estimated_cost_usd.toFixed(6)} est.`
            : "Cost Not Available";
        setMetaSummary(
          `${res.routellm.serving_provider}/${res.model} · ${res.routellm.latency_ms} ms · ${res.usage.total_tokens} tokens · ${costText}`
        );
      }

      setLiveProcessingStage(8);
      await load(true);
      if (executedRequestId) {
        const trace = await gatewayApi
          .getRequestTrace(token, activeTenantId, executedRequestId)
          .catch(() => null);
        if (trace) setSelectedTrace(trace);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gateway invocation failed.");
    } finally {
      timers.forEach((t) => window.clearTimeout(t));
      setRunning(false);
      window.setTimeout(() => {
        setActiveStage(null);
        setLiveProcessingStage(null);
      }, 900);
    }
  }

  // Unified Activity Feed rows (scoped to selected application(s) & time window)
  const activityFeedRows = useMemo(() => {
    const rows =
      scopedTraces.length > 0
        ? scopedTraces.map((r) => ({
            id: r.requestId,
            createdAt: r.createdAt,
            platformId: r.applicationId ?? "",
            platformLabel: r.applicationId
              ? appNameById.get(r.applicationId) ?? r.applicationId
              : "Direct / Console",
            tenantId: r.tenantId,
            provider: r.servingProvider,
            model: r.resolvedModelId,
            inputTokens: r.inputTokens,
            outputTokens: r.outputTokens,
            totalTokens: r.totalTokens,
            costUsd: resolveRecordCostUsd({
              servingProvider: r.servingProvider,
              modelId: r.resolvedModelId,
              inputTokens: r.inputTokens,
              outputTokens: r.outputTokens,
              estimatedCostUsd: r.estimatedCostUsd,
            }),
            latencyMs: r.latencyMs,
            strategy: r.routingDecision?.strategy ?? (r.routingDecision?.mode || "direct"),
            status: r.status,
            trace: r as RequestTraceRecord | null,
          }))
        : scopedUsage.map((u) => ({
            id: u.requestId,
            createdAt: u.createdAt,
            platformId: u.applicationId ?? "",
            platformLabel: u.applicationId
              ? appNameById.get(u.applicationId) ?? u.applicationId
              : "Direct / Console",
            tenantId: u.tenantId,
            provider: u.servingProvider,
            model: u.modelId,
            inputTokens: u.inputTokens,
            outputTokens: u.outputTokens,
            totalTokens: u.totalTokens,
            costUsd: resolveRecordCostUsd(u),
            latencyMs: u.latencyMs,
            strategy: "auto",
            status: u.status,
            trace: null as RequestTraceRecord | null,
          }));

    return rows.filter((row) => {
      if (filterProvider && row.provider !== filterProvider) return false;
      if (filterModel && !row.model.toLowerCase().includes(filterModel.toLowerCase())) return false;
      if (filterPlatform && row.platformId !== filterPlatform) return false;
      if (filterStatus && row.status !== filterStatus) return false;
      if (filterFromDate) {
        const ts = Date.parse(row.createdAt);
        if (Number.isFinite(ts) && ts < Date.parse(filterFromDate)) return false;
      }
      if (filterToDate) {
        const ts = Date.parse(row.createdAt);
        if (Number.isFinite(ts) && ts > Date.parse(filterToDate) + 86_399_999) return false;
      }
      return true;
    });
  }, [
    scopedTraces,
    scopedUsage,
    appNameById,
    filterProvider,
    filterModel,
    filterPlatform,
    filterStatus,
    filterFromDate,
    filterToDate,
  ]);

  const distinctActiveProviders = useMemo(
    () => Array.from(new Set(activityFeedRows.map((r) => r.provider))),
    [activityFeedRows]
  );

  const exampleModel = routingMode === "auto" ? "auto" : selectedModel || "openai/gpt-4o-mini";

  const snippets = {
    openai: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${GATEWAY_URL}/v1",
  apiKey: process.env.ROUTELLM_API_KEY, // rllm_live_...
});

const res = await client.chat.completions.create({
  model: "${exampleModel}",
  messages: [{ role: "user", content: "Hello RouteLLM Gateway" }],
});`,
    python: `from openai import OpenAI

client = OpenAI(
    base_url="${GATEWAY_URL}/v1",
    api_key="rllm_live_YOUR_KEY",
)
resp = client.chat.completions.create(
    model="${exampleModel}",
    messages=[{"role": "user", "content": "Hello RouteLLM Gateway"}],
)
print(resp.choices[0].message.content)`,
    ts: `import { RouteLLMClient } from "@routellm/sdk";

const client = new RouteLLMClient({
  apiKey: process.env.ROUTELLM_API_KEY!,
  baseUrl: "${GATEWAY_URL}",
});

const res = await client.chatCompletions({
  model: "${exampleModel}",
  routing_profile: "${routingProfile}",
  messages: [{ role: "user", content: "Hello RouteLLM Gateway" }],
});`,
    curl: `curl -X POST "${GATEWAY_URL}/v1/chat/completions" \\
  -H "Authorization: Bearer rllm_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${exampleModel}","routing_profile":"${routingProfile}","messages":[{"role":"user","content":"Hello RouteLLM"}]}'`,
  };

  function openGatewayModelDeepDive(modelKey: string) {
    const match = requestTraces.find(
      (r) => `${r.servingProvider}/${r.resolvedModelId}` === modelKey
    );
    if (match) setSelectedTrace(match);
    setDeepDive(
      buildModelDeepDive({
        modelKey,
        models,
        usage: scopedUsage,
        applications,
        onInspectRequestId: (id) => {
          void inspectRequestById(id);
          setDeepDive(null);
        },
      })
    );
  }

  function openGatewayMetricDeepDive(metricId: TrafficMetricId) {
    if (metricId === "footprint") {
      setDeepDive({
        eyebrow: "AI Gateway Active Runtime Footprint",
        title: `Active Models (${analytics.models.length}) & Providers (${analytics.providers.length})`,
        subtitle:
          "Click any active model row below to inspect its dedicated traffic, cost, latency, and live execution traces.",
        accentColor: "#dc2626",
        kpis: [
          {
            label: "Active Models",
            value: String(analytics.models.length),
            hint: "Browse Model Registry",
            onClick: () => {
              onNavigate?.("model-registry");
              setDeepDive(null);
            },
          },
          {
            label: "Active Providers",
            value: String(analytics.providers.length),
            hint: "Inspect providers",
            onClick: () =>
              handleNodeSelect({ kind: "provider", id: "all", label: "Active Providers" }),
          },
          {
            label: "Total Requests",
            value: analytics.totalRequests.toLocaleString(),
            hint: "Inspect live calls",
            onClick: () => openGatewayMetricDeepDive("requests"),
          },
        ],
        itemsTitle: "Active Models Currently Serving Traffic",
        items: analytics.models.map((m) => ({
          id: m.key,
          title: `${m.provider}/${m.modelId}`,
          subtitle: `${m.requests} req (${m.trafficSharePct.toFixed(1)}% share) · ${m.totalTokens.toLocaleString()} tok · Est. ${formatUsdCost(m.costUsd)}`,
          badge: `${m.successRatePct.toFixed(0)}% ok`,
          badgeTone: "emerald",
          metric: m.avgLatencyMs != null ? `${m.avgLatencyMs} ms` : undefined,
          onClick: () => openGatewayModelDeepDive(m.key),
        })),
        actionLabel: "Open Model Registry",
        actionSection: "model-registry",
      });
      return;
    }

    const titleMap: Record<Exclude<TrafficMetricId, "footprint">, string> = {
      requests: `Total Gateway Requests (${analytics.totalRequests.toLocaleString()})`,
      tokens: `Total Metered Tokens (${analytics.totalTokens.toLocaleString()})`,
      cost: `Estimated Spend (${formatUsdCost(analytics.totalCostUsd)})`,
      latency: `Avg Response Latency (${analytics.avgLatencyMs != null ? `${analytics.avgLatencyMs} ms` : "—"})`,
    };

    setDeepDive({
      eyebrow: "AI Gateway Operational Deep Dive",
      title: titleMap[metricId],
      subtitle:
        "Click any request below to load its full 8-stage processing lifecycle directly into the inspector.",
      accentColor: metricId === "cost" ? "#eab308" : metricId === "tokens" ? "#dc2626" : "#2563eb",
      kpis: [
        {
          label: "Total Requests",
          value: analytics.totalRequests.toLocaleString(),
          hint: "Inspect Stage 1 ingress",
          onClick: () =>
            handleNodeSelect({ kind: "stage", id: "stage-1", label: "Stage 1" }),
        },
        {
          label: "Total Tokens",
          value: analytics.totalTokens.toLocaleString(),
          hint: "Inspect Stage 2 tokens",
          onClick: () =>
            handleNodeSelect({ kind: "stage", id: "stage-2", label: "Stage 2" }),
        },
        {
          label: metricId === "cost" ? "Est. Cost" : "Avg Latency",
          value:
            metricId === "cost"
              ? formatUsdCost(analytics.totalCostUsd)
              : analytics.avgLatencyMs != null
                ? `${analytics.avgLatencyMs} ms`
                : "—",
          hint: "Inspect Stage 4 execution",
          onClick: () =>
            handleNodeSelect({ kind: "stage", id: "stage-4", label: "Stage 4" }),
        },
      ],
      bars: {
        title:
          metricId === "tokens" ? "Token Consumption by Model" : "Average Latency by Model (ms)",
        unit: metricId === "tokens" ? "tok" : "ms",
        data: buildModelPerformanceBars(
          scopedUsage,
          [],
          metricId === "tokens" ? "tokens" : "latency"
        ),
        onBarClick: (b) => openGatewayModelDeepDive(b.id),
      },
      itemsTitle: "Recent Requests (Click to Load into 8-Stage Lifecycle)",
      items: activityFeedRows.slice(0, 15).map((r) => ({
        id: r.id,
        title: `${r.provider}/${r.model}`,
        subtitle: `${r.platformLabel} · ${r.totalTokens} tok · Cost: ${formatUsdCost(r.costUsd)} · ${r.strategy}`,
        badge: r.status,
        badgeTone: r.status === "succeeded" ? "emerald" : "rose",
        metric: `${Math.round(r.latencyMs)} ms`,
        onClick: () => {
          void inspectRequestById(r.id);
          setDeepDive(null);
        },
      })),
      actionLabel: metricId === "cost" ? "Open Cost Intelligence" : "Open Observability",
      actionSection: metricId === "cost" ? "cost-intelligence" : "observability",
    });
  }

  function handleNodeSelect(node: TopologyNodeSelection) {
    if (node.kind === "provider") {
      const matchedProviders = providers.filter(
        (p) => node.id === "all" || p.servingProvider === node.id
      );
      const activeForProv = analytics.models.filter(
        (m) => node.id === "all" || m.provider === node.id
      );
      setDeepDive({
        eyebrow: "Active Provider Inspection",
        title: node.label,
        subtitle: `${matchedProviders.length} provider endpoint(s) · ${activeForProv.length} actively used model(s) · showing connected platforms, keys & upstream targets`,
        accentColor: getProviderPalette(node.id).hex,
        itemsTitle: "Connected Tenant Providers & Sources",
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
            ...link.authorizedPlatforms.slice(0, 4).map((ap) => ({
              label: `Connected App: ${ap.name}`,
              tone: "indigo" as const,
            })),
            ...link.boundApiKeys.slice(0, 3).map((k) => ({
              label: `Key: ${k.label} (${k.keyPrefix}_••)`,
              tone: "cyan" as const,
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
                        ? "No apps bound yet"
                        : "0 apps connected (unhealthy/bypassed)",
                      tone: link.isServing ? "slate" : "rose",
                    },
                  ],
            errorNote: link.errorSummary ? `Last Error: ${link.errorSummary}` : null,
          };
        }),
        actionLabel: "Manage Providers",
        actionSection: "providers",
      });
    } else if (node.kind === "stage") {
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
          onInspectRequestId: (id) => {
            void inspectRequestById(id);
            setDeepDive(null);
          },
          onNavigate: (sec) => {
            onNavigate?.(sec);
            setDeepDive(null);
          },
        })
      );
    } else {
      // Ingress channel clicked on topology diagram (Platforms & Copilots, Agents, Voice/TTS/STT, Vision/MCP, or Active Models pill)
      if (node.id === "llm") {
        openGatewayMetricDeepDive("footprint");
        return;
      }
      setDeepDive({
        eyebrow: `Gateway Ingress Channel · ${node.label}`,
        title: node.label,
        subtitle:
          "Connected platforms, virtual keys, and live requests entering RouteLLM through this ingress channel.",
        accentColor: "#2563eb",
        kpis: [
          {
            label: "Connected Platforms",
            value: String(applications.filter((a) => a.status === "active").length),
            hint: "Inspect Stage 1 platforms",
            onClick: () =>
              handleNodeSelect({ kind: "stage", id: "stage-1", label: "Stage 1" }),
          },
          {
            label: "Active Virtual Keys",
            value: String(apiKeys.filter((k) => k.status === "active").length),
            hint: "Manage API keys",
            onClick: () => {
              onNavigate?.("api-management");
              setDeepDive(null);
            },
          },
          {
            label: "Total Requests",
            value: analytics.totalRequests.toLocaleString(),
            hint: "Inspect live calls",
            onClick: () => openGatewayMetricDeepDive("requests"),
          },
        ],
        itemsTitle: "Recent Inbound Requests (Click to Load into 8-Stage Lifecycle)",
        items: [
          ...applications.map((app) => ({
            id: `ing-app-${app.applicationId}`,
            title: `Platform · ${app.name}`,
            subtitle: `ID: ${app.applicationId} · Default profile: ${app.defaultRoutingProfile}`,
            badge: app.status,
            badgeTone: (app.status === "active" ? "emerald" : "amber") as "emerald" | "amber",
            metric: `${timeFilteredUsage.filter((u) => u.applicationId === app.applicationId).length} req`,
            onClick: () => {
              onNavigate?.("applications");
              setDeepDive(null);
            },
          })),
          ...activityFeedRows.slice(0, 10).map((r) => ({
            id: `ing-req-${r.id}`,
            title: `${r.provider}/${r.model}`,
            subtitle: `${r.platformLabel} · ${r.totalTokens} tok · Cost: ${formatUsdCost(r.costUsd)}`,
            badge: r.status,
            badgeTone: (r.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
            metric: `${Math.round(r.latencyMs)} ms`,
            onClick: () => {
              void inspectRequestById(r.id);
              setDeepDive(null);
            },
          })),
        ],
        actionLabel: "Manage Applications",
        actionSection: "applications",
      });
    }
  }

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400 font-semibold">
            <Radio className="w-4 h-4" />
            Real-Time AI Gateway Intelligence
            <button
              type="button"
              onClick={() => setFeedPaused((v) => !v)}
              className={`px-2.5 py-0.5 rounded-full border text-xs inline-flex items-center gap-1.5 ${
                !feedPaused
                  ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                  : "bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-400/35 text-amber-800 dark:text-amber-300"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  !feedPaused ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                }`}
              />
              {feedPaused
                ? "FEED PAUSED"
                : realtimeMode === "live_push"
                  ? `REAL-TIME PUSH${lastLiveTick ? ` · ${lastLiveTick}` : ""}`
                  : "LIVE FEED · 3.5s"}
              {!feedPaused ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            </button>
          </div>
          <h1 className="font-display font-semibold text-chrome">
            Unified AI Gateway &amp; Live Lifecycle Intelligence
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
            Real-time operational observability across every request: 8-stage processing lifecycle,
            transparent OpenAI model selection, reconciled active traffic share, and direct/auto
            execution.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => copyValue("gw-url", `${GATEWAY_URL}/v1`)}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-mono text-blue-700 dark:text-blue-300 inline-flex items-center gap-1.5 shadow-sm dark:shadow-none"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span className="truncate max-w-[220px]">
              {GATEWAY_URL.replace(/^https?:\/\//, "")}/v1
            </span>
            {copiedId === "gw-url" ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void load(false)}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shadow-sm dark:shadow-none"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Dynamic Application Scope Dropdown + Multi-Horizon Time Range & By-Year Controls */}
      <MetricsScopeFilterBar
        applications={applications}
        projects={projects}
        apiKeys={apiKeys}
        allUsage={usageList}
        allTraces={requestTraces}
        selectedAppIds={selectedAppIds}
        onChangeAppIds={setSelectedAppIds}
        timeInterval={timeInterval}
        onChangeTimeInterval={setTimeInterval}
        selectedYear={selectedYear}
        onChangeSelectedYear={setSelectedYear}
        filteredRequestsCount={analytics.totalRequests}
        totalWorkspaceRequestsCount={reconciledUsage.length}
        onAddNewApp={onNavigate ? () => onNavigate("applications") : undefined}
      />

      {/* 4 Clickable Operational KPI Cards (Larger 28-36px Metrics) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            id: "calls",
            label: "Total Gateway Requests",
            value: analytics.totalRequests.toLocaleString(),
            sub: `${analytics.succeededRequests} succeeded · ${analytics.failedRequests} failed`,
            icon: Activity,
            grad: "from-blue-600 to-blue-400",
          },
          {
            id: "models",
            label: "Active Models in Use",
            value: String(analytics.models.length),
            sub: `${models.length} configured · ${analytics.providers.length} active provider(s)`,
            icon: Cpu,
            grad: "from-red-600 to-rose-400",
          },
          {
            id: "latency",
            label: "Avg Response Latency",
            value: analytics.avgLatencyMs != null ? `${analytics.avgLatencyMs} ms` : "—",
            sub: "Measured end-to-end RTT",
            icon: Gauge,
            grad: "from-yellow-500 to-amber-400",
          },
          {
            id: "tokens",
            label: "Total Metered Tokens",
            value: analytics.totalTokens.toLocaleString(),
            sub: `${analytics.totalInputTokens.toLocaleString()} in · ${analytics.totalOutputTokens.toLocaleString()} out`,
            icon: Database,
            grad: "from-blue-600 to-indigo-500",
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() =>
                openGatewayMetricDeepDive(
                  card.id === "calls"
                    ? "requests"
                    : card.id === "models"
                      ? "footprint"
                      : card.id === "latency"
                        ? "latency"
                        : "tokens"
                )
              }
              className="future-card future-card-interactive rounded-2xl p-5 text-left space-y-2.5 group"
            >
              <div className={`absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r ${card.grad}`} />
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {card.label}
                </span>
                <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              </div>
              <p className="font-display text-3xl font-bold text-slate-950 dark:text-white tabular-nums">
                {card.value}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{card.sub}</p>
              <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate pt-1 border-t border-slate-200/70 dark:border-white/[0.06]">
                {analytics.lastActivityAt
                  ? `Updated: ${formatCompactDateTimeStamp(analytics.lastActivityAt)}`
                  : lastLiveTick
                    ? `Synced: ${lastLiveTick}`
                    : "Awaiting activity"}
              </p>
            </button>
          );
        })}
      </div>

      {/* Live Active-Only 3D Interactive Pipeline Topology */}
      <NeuralRoutingCanvas
        activeMode={routingMode}
        activeProvidersCount={analytics.providers.length || providers.filter((p) => p.enabled).length}
        activeModelsCount={analytics.models.length}
        availableModelsCount={models.length}
        connectedProviders={providers}
        providerRequestCounts={providerRequestCounts}
        activePipelineStage={activeStage}
        liveStreaming={!feedPaused || running}
        latestDecision={gatewayOps.routingSavings.latestDecision}
        activeModels={gatewayOps.activeModels}
        cumulativeSavedUsd={gatewayOps.routingSavings.cumulativeSavedUsd}
        cumulativeSavingsPct={gatewayOps.routingSavings.cumulativeSavingsPct}
        onInspectLatestDecision={(event) =>
          setDeepDive(
            buildRoutingSelectionDeepDive(event, gatewayOps, {
              onInspectRequestId: (id) => {
                void inspectRequestById(id);
                setDeepDive(null);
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
                void inspectRequestById(id);
                setDeepDive(null);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onNodeSelect={handleNodeSelect}
      />

      {/* Live Load Balancer, Circuit Breakers, 6 Gateway Subsystems & Step-by-Step Action Tape */}
      <GatewayOperationsPanel
        snapshot={gatewayOps}
        applications={applications}
        selectedAppIds={selectedAppIds}
        onChangeAppIds={setSelectedAppIds}
        timeWindowLabel={formatTimeWindowLabel(timeInterval, selectedYear)}
        onInspectSubsystem={(subsystemId) =>
          setDeepDive(
            buildGatewaySubsystemDeepDive(subsystemId, gatewayOps, {
              onInspectRequestId: (id) => {
                void inspectRequestById(id);
                setDeepDive(null);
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
                void inspectRequestById(id);
                setDeepDive(null);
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
                void inspectRequestById(id);
                setDeepDive(null);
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
                void inspectRequestById(id);
                setDeepDive(null);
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
                void inspectRequestById(id);
                setDeepDive(null);
              },
              onNavigate: (sec) => {
                onNavigate?.(sec);
                setDeepDive(null);
              },
            })
          )
        }
        onInspectRequestId={(id) => {
          void inspectRequestById(id);
        }}
        onNavigate={onNavigate}
      />

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 text-sm">
          {error}
        </div>
      )}

      {/* 8-Stage Real-Time Request Lifecycle Visualizer (Section 3A Priority Feature) */}
      <RequestLifecyclePanel
        trace={selectedTrace}
        liveProcessingStage={liveProcessingStage}
        sourcePlatformName={
          selectedTrace?.applicationId
            ? appNameById.get(selectedTrace.applicationId) ?? selectedTrace.applicationId
            : undefined
        }
      />

      {/* Live Execution Console + Output & SDK Dock */}
      <div className="grid xl:grid-cols-12 gap-5">
        <form
          onSubmit={handleInvoke}
          className="xl:col-span-6 future-glass rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <h2 className="font-display font-semibold text-slate-950 dark:text-white">
                Live Gateway Invocation Console
              </h2>
            </div>

            <div className="flex p-1 rounded-xl bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.08] text-xs font-mono">
              <button
                type="button"
                onClick={() => setRoutingMode("auto")}
                className={`px-3 py-1 rounded-lg transition font-semibold ${
                  routingMode === "auto"
                    ? "keep-white bg-blue-600 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                Auto Intelligent Route
              </button>
              <button
                type="button"
                onClick={() => setRoutingMode("direct")}
                className={`px-3 py-1 rounded-lg transition font-semibold ${
                  routingMode === "direct"
                    ? "keep-white bg-blue-600 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                Direct Model
              </button>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            {routingMode === "auto" ? (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                  Auto Routing Profile (<code className="font-mono">model: &quot;auto&quot;</code>)
                </label>
                <select
                  value={routingProfile}
                  onChange={(e) => setRoutingProfile(e.target.value as RoutingProfile)}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                >
                  <option value="balanced">Balanced (Cost-Efficient Optimal)</option>
                  <option value="lowest_cost">Lowest Cost (Economical First)</option>
                  <option value="highest_quality">Highest Quality</option>
                  <option value="lowest_latency">Lowest Latency</option>
                  <option value="coding">Coding</option>
                  <option value="reasoning">Complex Reasoning</option>
                </select>
              </div>
            ) : (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                  Target Model (<code className="font-mono">provider/model</code>)
                </label>
                <input
                  list="tenant-models-gw"
                  required
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  placeholder="openai/gpt-4o-mini"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white font-mono"
                />
                <datalist id="tenant-models-gw">
                  {models.map((m) => (
                    <option key={m.entryId} value={`${m.servingProvider}/${m.modelId}`} />
                  ))}
                </datalist>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                  Temp
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={temperature}
                  onChange={(e) => setTemperature(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                  Max Tok
                </label>
                <input
                  type="number"
                  min="1"
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              System Instruction
            </label>
            <input
              type="text"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                User Prompt
              </label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    onClick={() => setUserPrompt(qp.text)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 dark:bg-white/[0.06] dark:hover:bg-blue-500/15 border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 transition"
                  >
                    + {qp.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              required
              rows={4}
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              placeholder="Send a prompt to watch all 8 gateway lifecycle stages execute in real time..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {routingMode === "direct" ? (
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={streamMode}
                  onChange={(e) => setStreamMode(e.target.checked)}
                  className="accent-blue-600"
                />
                SSE Real-Time Stream
              </label>
            ) : (
              <span className="text-xs font-mono text-blue-700 dark:text-blue-300 inline-flex items-center gap-1.5 font-medium">
                <GitFork className="w-4 h-4" />
                Selects least-expensive eligible model for task complexity
              </span>
            )}

            <button
              type="submit"
              disabled={running}
              className="keep-white px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-blue-500 to-indigo-600 hover:brightness-110 text-white font-semibold text-sm inline-flex items-center gap-2 shadow-lg shadow-blue-600/20 disabled:opacity-50 transition"
            >
              {running ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              {running ? "Executing 8-Stage Pipeline..." : "Invoke Unified Gateway"}
            </button>
          </div>
        </form>

        {/* Right: Normalized Response + SDK Code */}
        <div className="xl:col-span-6 space-y-4">
          <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display font-semibold text-slate-950 dark:text-white">
                  Normalized Gateway Response
                </h2>
              </div>
              {outputText && (
                <button
                  type="button"
                  onClick={() => copyValue("gw-out", outputText)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] text-xs font-mono text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                >
                  {copiedId === "gw-out" ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> Copy
                    </>
                  )}
                </button>
              )}
            </div>

            {metaSummary && (
              <p className="text-xs font-mono font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 px-3.5 py-2 rounded-xl">
                {metaSummary}
              </p>
            )}

            {reasoningText && (
              <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-400/25 text-xs text-blue-950 dark:text-blue-200 whitespace-pre-wrap">
                <span className="font-mono uppercase text-xs font-bold text-blue-700 dark:text-blue-300 block mb-1">
                  Reasoning Trace
                </span>
                {reasoningText}
              </div>
            )}

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap min-h-[132px] max-h-[240px] overflow-y-auto font-mono leading-relaxed">
              {outputText || "Live normalized output will appear here once you invoke a request."}
            </div>
          </div>

          <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Code2 className="w-5 h-5 text-red-600 dark:text-red-400" />
                <h2 className="font-display font-semibold text-slate-950 dark:text-white">
                  Drop-In Gateway Integration
                </h2>
              </div>
              <div className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-xs font-mono">
                {(
                  [
                    { id: "openai", label: "OpenAI SDK" },
                    { id: "python", label: "Python" },
                    { id: "ts", label: "TS" },
                    { id: "curl", label: "cURL" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSdkTab(t.id)}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                      sdkTab === t.id
                        ? "keep-white bg-blue-600 text-white shadow-sm"
                        : "text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative">
              <pre className="code-terminal p-4 pr-24 rounded-xl text-[12.5px] text-cyan-100 font-mono overflow-x-auto leading-relaxed">
                {snippets[sdkTab]}
              </pre>
              <button
                type="button"
                onClick={() => copyValue("gw-sdk", snippets[sdkTab])}
                className="keep-white absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/20 text-xs font-mono text-white inline-flex items-center gap-1"
              >
                {copiedId === "gw-sdk" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Reconciled Traffic Share, 3D Red/Blue/Yellow Charts, Active Providers & Active Models */}
      <TrafficShareSection
        usageRecords={scopedUsage}
        onInspectProvider={(prov) => handleNodeSelect({ kind: "provider", id: prov, label: prov })}
        onInspectModel={(modelKey) => openGatewayModelDeepDive(modelKey)}
        onInspectMetric={(metricId: TrafficMetricId) => openGatewayMetricDeepDive(metricId)}
      />

      {/* Section 3B: Filterable Live Gateway Activity Feed */}
      <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Layers className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              Live Gateway Activity Feed ({activityFeedRows.length})
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              Click any request row to inspect its complete 8-stage execution lifecycle above.
              Pause pauses visual updates only; gateway traffic continues uninterrupted.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setFeedPaused((v) => !v)}
            className={`px-3.5 py-2 rounded-xl border text-sm font-semibold inline-flex items-center gap-1.5 ${
              !feedPaused
                ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                : "bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-400/35 text-amber-800 dark:text-amber-300"
            }`}
          >
            {!feedPaused ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {!feedPaused ? "Pause Feed" : "Resume Feed"}
          </button>
        </div>

        {/* Multi-Dimensional Filter Bar */}
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.025] border border-slate-200 dark:border-white/[0.08] grid sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-center">
          <div className="flex items-center gap-1.5">
            <Filter className="w-4 h-4 text-slate-400 shrink-0" />
            <select
              aria-label="Filter by provider"
              value={filterProvider}
              onChange={(e) => setFilterProvider(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs"
            >
              <option value="">All Providers</option>
              {distinctActiveProviders.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          <input
            type="text"
            value={filterModel}
            onChange={(e) => setFilterModel(e.target.value)}
            placeholder="Filter model..."
            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs"
          />

          <select
            aria-label="Filter by connected platform"
            value={filterPlatform}
            onChange={(e) => setFilterPlatform(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs"
          >
            <option value="">All Platforms</option>
            {applications.map((a) => (
              <option key={a.applicationId} value={a.applicationId}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs"
          >
            <option value="">All Statuses</option>
            <option value="succeeded">Succeeded</option>
            <option value="failed">Failed</option>
          </select>

          <input
            type="date"
            aria-label="From date"
            value={filterFromDate}
            onChange={(e) => setFilterFromDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs"
          />

          <input
            type="date"
            aria-label="To date"
            value={filterToDate}
            onChange={(e) => setFilterToDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs"
          />
        </div>

        <RealtimeLatencySparkBars
          records={scopedUsage}
          onSelectRequest={(r) => void inspectRequestById(r.requestId)}
        />

        {activityFeedRows.length === 0 ? (
          <p className="text-sm text-slate-500">
            No matching requests found for the current filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono">
              <thead className="uppercase text-slate-500 border-b border-slate-200 dark:border-white/[0.08]">
                <tr>
                  <th className="pr-3">Timestamp</th>
                  <th className="pr-3">Request ID</th>
                  <th className="pr-3">Platform</th>
                  <th className="pr-3">Provider / Model</th>
                  <th className="pr-3">In / Out (Total)</th>
                  <th className="pr-3">Est. Cost</th>
                  <th className="pr-3">Latency</th>
                  <th className="pr-3">Strategy</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
                {activityFeedRows.slice(0, 30).map((row) => {
                  const isSelected = selectedTrace?.requestId === row.id;
                  return (
                    <tr
                      key={row.id}
                      onClick={() => void inspectRequestById(row.id)}
                      className={`cursor-pointer transition ${
                        isSelected
                          ? "bg-blue-50 dark:bg-blue-500/15"
                          : "hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                      }`}
                    >
                      <td className="pr-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatCompactDateTimeStamp(row.createdAt)}
                      </td>
                      <td className="pr-3 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {row.id.slice(0, 14)}
                      </td>
                      <td className="pr-3 font-sans font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {row.platformLabel}
                      </td>
                      <td className="pr-3 font-semibold text-slate-950 dark:text-white whitespace-nowrap">
                        {row.provider}/{row.model}
                      </td>
                      <td className="pr-3 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {row.inputTokens} / {row.outputTokens} ({row.totalTokens})
                      </td>
                      <td className="pr-3 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {formatUsdCost(row.costUsd)}
                      </td>
                      <td className="pr-3 font-semibold text-blue-700 dark:text-blue-300 whitespace-nowrap">
                        {Math.round(row.latencyMs)} ms
                      </td>
                      <td className="pr-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {row.strategy}
                      </td>
                      <td className="whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-semibold uppercase inline-flex items-center gap-1 ${
                            row.status === "succeeded"
                              ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300"
                          }`}
                        >
                          {row.status}
                          <ArrowUpRight className="w-3 h-3" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <DeepDiveDrawer
        content={deepDive}
        onClose={() => setDeepDive(null)}
        onNavigate={onNavigate}
      />
    </div>
  );
}
