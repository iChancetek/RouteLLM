"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  AudioLines,
  BarChart3,
  Bot,
  Box,
  Check,
  CheckCircle2,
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
  PieChart,
  Play,
  Plug,
  Radio,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
  Store,
  Terminal,
  Users,
  Volume2,
  Workflow,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  AgentRecord,
  ApplicationRecord,
  McpServerRecord,
  ModelRegistryEntry,
  OverviewMetricsResponse,
  PipelineExecutionRecord,
  PipelineRecord,
  ProviderConnectionRecord,
  ProviderModelTelemetrySummary,
  UsageMeteringRecord,
} from "@/lib/types";
import {
  NeuralRoutingCanvas,
  TopologyNodeSelection,
} from "@/components/NeuralRoutingCanvas";
import {
  InteractiveBarChart,
  InteractiveDonutChart,
  RealtimeLatencySparkBars,
} from "@/components/charts/TelemetryCharts";
import { DeepDiveContent, DeepDiveDrawer } from "@/components/DeepDiveDrawer";
import {
  CopilotCapabilitiesSnapshot,
  WorkloadChannelId,
  WorkloadChannelSummary,
  buildModelPerformanceBars,
  buildModelShareDonut,
  buildProviderDistribution,
  buildWorkloadChannels,
  classifyUsageRecordToWorkload,
  getProviderPalette,
} from "@/lib/live-telemetry";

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
  const [telemetry, setTelemetry] = useState<ProviderModelTelemetrySummary[]>([]);
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [pipelines, setPipelines] = useState<PipelineRecord[]>([]);
  const [pipelineExecutions, setPipelineExecutions] = useState<PipelineExecutionRecord[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerRecord[]>([]);
  const [copilotCaps, setCopilotCaps] = useState<CopilotCapabilitiesSnapshot | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [livePolling, setLivePolling] = useState(true);
  const [lastSyncedLabel, setLastSyncedLabel] = useState<string>("");

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [codeTab, setCodeTab] = useState<"curl" | "python" | "ts" | "openai">("ts");
  const [donutTab, setDonutTab] = useState<"provider" | "model" | "workload">("provider");
  const [barTab, setBarTab] = useState<"latency" | "tokens" | "requests">("latency");
  const [deepDive, setDeepDive] = useState<DeepDiveContent | null>(null);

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
          telList,
          appList,
          agentList,
          pipeList,
          pipeExecs,
          mcpList,
          capsRes,
        ] = await Promise.all([
          gatewayApi.getOverview(token, activeTenantId),
          gatewayApi.listProviders(token, activeTenantId).catch(() => [] as ProviderConnectionRecord[]),
          gatewayApi.listModels(token, activeTenantId).catch(() => [] as ModelRegistryEntry[]),
          gatewayApi.listUsage(token, activeTenantId).catch(() => [] as UsageMeteringRecord[]),
          gatewayApi.getProviderTelemetry(token, activeTenantId).catch(() => [] as ProviderModelTelemetrySummary[]),
          gatewayApi.listApplications(token, activeTenantId).catch(() => [] as ApplicationRecord[]),
          gatewayApi.listAgents(token, activeTenantId).catch(() => [] as AgentRecord[]),
          gatewayApi.listPipelines(token, activeTenantId).catch(() => [] as PipelineRecord[]),
          gatewayApi.listPipelineExecutions(token, activeTenantId).catch(() => [] as PipelineExecutionRecord[]),
          gatewayApi.listMcpServers(token, activeTenantId).catch(() => [] as McpServerRecord[]),
          fetch("/api/copilot/capabilities", { cache: "no-store" })
            .then((r) => (r.ok ? (r.json() as Promise<CopilotCapabilitiesSnapshot>) : null))
            .catch(() => null),
        ]);

        setMetrics(ov);
        setProviders(provList);
        setModels(modelList);
        setUsage(usageList);
        setTelemetry(telList);
        setApplications(appList);
        setAgents(agentList);
        setPipelines(pipeList);
        setPipelineExecutions(pipeExecs);
        setMcpServers(mcpList);
        if (capsRes) setCopilotCaps(capsRes);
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

  // Real-time live polling every 8 seconds when enabled
  useEffect(() => {
    if (!livePolling || !activeTenantId) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void load(true);
      }
    }, 8000);
    return () => window.clearInterval(id);
  }, [livePolling, activeTenantId, load]);

  function copyText(id: string, value: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  }

  const workloadChannels = useMemo(
    () =>
      buildWorkloadChannels({
        providers,
        models,
        usage,
        telemetry,
        applications,
        agents,
        pipelines,
        pipelineExecutions,
        mcpServers,
        copilotCaps,
      }),
    [
      providers,
      models,
      usage,
      telemetry,
      applications,
      agents,
      pipelines,
      pipelineExecutions,
      mcpServers,
      copilotCaps,
    ]
  );

  const providerDist = useMemo(() => buildProviderDistribution(usage, models), [usage, models]);
  const modelShareDonut = useMemo(() => buildModelShareDonut(usage), [usage]);
  const workloadDonut = useMemo(
    () =>
      workloadChannels
        .map((c) => ({
          id: c.id,
          label: c.title,
          sublabel:
            c.routedRequestsCount > 0
              ? `${c.routedRequestsCount} routed · ${c.activeAssetsCount} ${c.activeAssetsUnit}`
              : `${c.activeAssetsCount} ${c.activeAssetsUnit} ready`,
          value:
            usage.length > 0 && c.routedRequestsCount > 0
              ? c.routedRequestsCount
              : c.activeAssetsCount,
          color: c.color,
        }))
        .filter((d) => d.value > 0),
    [workloadChannels, usage.length]
  );

  const activeDonutData =
    donutTab === "provider"
      ? providerDist.data
      : donutTab === "model"
        ? modelShareDonut.length > 0
          ? modelShareDonut
          : providerDist.data
        : workloadDonut;

  const activeDonutCenter =
    donutTab === "provider"
      ? providerDist.mode === "traffic"
        ? "Routed Calls"
        : "Enabled Models"
      : donutTab === "model"
        ? modelShareDonut.length > 0
          ? "Routed Calls"
          : "Enabled Models"
        : usage.length > 0
          ? "Active Units"
          : "Ready Assets";

  const barData = useMemo(
    () => buildModelPerformanceBars(usage, telemetry, barTab),
    [usage, telemetry, barTab]
  );

  const providerRequestCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const u of usage) {
      out[u.servingProvider] = (out[u.servingProvider] ?? 0) + 1;
    }
    return out;
  }, [usage]);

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
          value:
            record.estimatedCostUsd != null
              ? `$${record.estimatedCostUsd.toFixed(6)}`
              : "Unverified",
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
        },
        {
          label: "Routed Executions",
          value: String(ch.routedRequestsCount),
          hint: "Recent metered calls",
        },
        {
          label: "Avg Latency",
          value: ch.avgLatencyMs != null ? `${ch.avgLatencyMs} ms` : "Ready",
          hint: ch.totalTokens > 0 ? `${ch.totalTokens.toLocaleString()} tokens` : "Standby",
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

  function openKpiDeepDive(kpiId: string) {
    if (kpiId === "providers") {
      setDeepDive({
        eyebrow: "Connected Serving Infrastructure",
        title: `Active Providers (${providers.length})`,
        subtitle: "Live BYOK & self-hosted endpoints connected to your isolated tenant.",
        accentColor: "#4f46e5",
        kpis: [
          {
            label: "Healthy",
            value: String(providers.filter((p) => p.healthStatus === "healthy").length),
          },
          {
            label: "Total Models",
            value: String(models.filter((m) => m.enabled).length),
          },
          {
            label: "Total Traffic",
            value: String(metrics?.totalRequests ?? 0),
          },
        ],
        donut: {
          title: "Provider Model & Traffic Share",
          centerLabel: providerDist.mode === "traffic" ? "Calls" : "Models",
          data: providerDist.data,
        },
        itemsTitle: "Connected Tenant Providers",
        items: providers.map((p) => ({
          id: p.connectionId,
          title: `${p.name} (${p.servingProvider})`,
          subtitle: `${p.baseUrl} · ${p.discoveredModelsCount} discovered models`,
          badge: p.healthStatus,
          badgeTone:
            p.healthStatus === "healthy"
              ? "emerald"
              : p.healthStatus === "unhealthy"
                ? "rose"
                : "amber",
          metric: p.lastLatencyMs != null ? `${Math.round(p.lastLatencyMs)} ms` : undefined,
        })),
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
        itemsTitle: "Enabled Models (Showing top 40)",
        items: enabledModels.slice(0, 40).map((m) => ({
          id: m.entryId,
          title: `${m.servingProvider}/${m.modelId}`,
          subtitle: `Family: ${m.modelFamily} · Modalities: ${m.modalities.join(", ")}`,
          badge: m.modelFamily,
          badgeTone: "cyan",
          metric: m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k ctx` : undefined,
        })),
        actionLabel: "Browse Model Marketplace",
        actionSection: "model-marketplace",
      });
      return;
    }

    if (kpiId === "requests" || kpiId === "latency" || kpiId === "tokens" || kpiId === "cost") {
      setDeepDive({
        eyebrow: "Real-Time Gateway Telemetry",
        title:
          kpiId === "requests"
            ? `Total Routed Requests (${(metrics?.totalRequests ?? 0).toLocaleString()})`
            : kpiId === "latency"
              ? `Latency & Reliability (${metrics?.averageLatencyMs != null ? `${Math.round(metrics.averageLatencyMs)} ms` : "Ready"})`
              : kpiId === "tokens"
                ? `Metered Token Volume (${(metrics?.totalTokens ?? 0).toLocaleString()})`
                : `Estimated Spend ($${(metrics?.estimatedCostUsd ?? 0).toFixed(4)})`,
        subtitle: "Click any execution row below to inspect its persisted 4-stage routing trace.",
        accentColor: kpiId === "cost" ? "#10b981" : kpiId === "latency" ? "#f59e0b" : "#06b6d4",
        kpis: [
          { label: "Total Requests", value: (metrics?.totalRequests ?? 0).toLocaleString() },
          { label: "Total Tokens", value: (metrics?.totalTokens ?? 0).toLocaleString() },
          {
            label: "Success Rate",
            value:
              metrics?.successRate != null
                ? `${(metrics.successRate * 100).toFixed(1)}%`
                : "100%",
          },
        ],
        bars: {
          title:
            kpiId === "tokens"
              ? "Token Consumption by Model"
              : "Average Latency by Model (ms)",
          unit: kpiId === "tokens" ? "tok" : "ms",
          data: buildModelPerformanceBars(
            usage,
            telemetry,
            kpiId === "tokens" ? "tokens" : "latency"
          ),
        },
        itemsTitle: "Recent Live Gateway Executions",
        items: usage.slice(0, 20).map((u) => ({
          id: u.usageId,
          title: `${u.servingProvider}/${u.modelId}`,
          subtitle: `${u.inputTokens} in / ${u.outputTokens} out · req ${u.requestId}`,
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
            ? `${matchedProviders.length} connected endpoint(s) · ${matchedModels.length} enabled models`
            : "Supported RouteLLM provider — connect your BYOK key to activate.",
        accentColor: pal.hex,
        kpis: [
          { label: "Connections", value: String(matchedProviders.length) },
          { label: "Enabled Models", value: String(matchedModels.length) },
          { label: "Recent Calls", value: String(matchedUsage.length) },
        ],
        itemsTitle: matchedModels.length > 0 ? "Active Models on Provider" : "Provider Status",
        items: matchedModels.slice(0, 25).map((m) => ({
          id: m.entryId,
          title: m.modelId,
          subtitle: `Modalities: ${m.modalities.join(", ")} · Family: ${m.modelFamily}`,
          badge: m.enabled ? "enabled" : "disabled",
          badgeTone: "emerald",
        })),
        actionLabel: "Configure Providers",
        actionSection: "providers",
      });
      return;
    }
    if (node.kind === "stage") {
      const stageMeta: Record<string, { title: string; desc: string; section: string }> = {
        "stage-1": {
          title: "Stage 1 · Intercept, Auth & Budgets",
          desc: "Validates Firebase ID tokens or HMAC-SHA256 virtual keys (rllm_live_*), enforces multi-tenant isolation, RPM limits, concurrency, and hard-stop budgets before inference.",
          section: "api-management",
        },
        "stage-2": {
          title: "Stage 2 · Prompt & Modality Analysis",
          desc: "Zero-LLM sub-millisecond inspection detecting task intent (16 categories), complexity tier, token length, required modalities (text, vision, audio/TTS/STT), and PII sensitivity.",
          section: "intelligent-router",
        },
        "stage-3": {
          title: "Stage 3 · Strategy & Multi-Factor Scoring",
          desc: "Scores policy-eligible models across Rule-Based, Predictive, Cascading, and Reliability/Policy strategies with round-robin load balancing and Privacy Lock enforcement.",
          section: "routing-policies",
        },
        "stage-4": {
          title: "Stage 4 · Execute, Retry, Failover & OTel",
          desc: "Normalizes provider payloads (including automatic OpenAI max_completion_tokens translation), runs bounded transient retries, trips circuit breakers, fails over across backups, and emits OpenTelemetry/WYRES spans.",
          section: "observability",
        },
      };
      const meta = stageMeta[node.id] ?? stageMeta["stage-1"];
      setDeepDive({
        eyebrow: "RouteLLM 4-Stage Core Engine",
        title: meta.title,
        subtitle: meta.desc,
        accentColor: "#4f46e5",
        kpis: [
          { label: "Active Providers", value: String(metrics?.activeProviders ?? 0) },
          { label: "Available Models", value: String(metrics?.availableModels ?? 0) },
          { label: "Routed Requests", value: String(metrics?.totalRequests ?? 0) },
        ],
        actionLabel: "Open Intelligent Router",
        actionSection: meta.section,
      });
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

  const kpiCards = [
    {
      id: "requests",
      label: "Total Requests",
      value: metrics ? metrics.totalRequests.toLocaleString() : "—",
      sub: "Firestore authoritative",
      icon: Activity,
      barGradient: "from-sky-500 to-cyan-400",
      accent:
        "text-sky-700 dark:text-cyan-300 bg-sky-50 dark:bg-cyan-500/12 border-sky-200 dark:border-cyan-400/25",
    },
    {
      id: "providers",
      label: "Active Providers",
      value: metrics ? String(metrics.activeProviders) : "—",
      sub: "Connected inference hubs",
      icon: Layers,
      barGradient: "from-indigo-500 to-violet-500",
      accent:
        "text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/12 border-indigo-200 dark:border-indigo-400/25",
    },
    {
      id: "models",
      label: "Available Models",
      value: metrics ? String(metrics.availableModels) : "—",
      sub: "Enabled route candidates",
      icon: Cpu,
      barGradient: "from-violet-500 to-fuchsia-500",
      accent:
        "text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/12 border-violet-200 dark:border-violet-400/25",
    },
    {
      id: "tokens",
      label: "Total Tokens",
      value: metrics ? metrics.totalTokens.toLocaleString() : "—",
      sub: "Prompt + completion",
      icon: Database,
      barGradient: "from-cyan-500 to-teal-400",
      accent:
        "text-cyan-700 dark:text-sky-300 bg-cyan-50 dark:bg-sky-500/12 border-cyan-200 dark:border-sky-400/25",
    },
    {
      id: "cost",
      label: "Estimated Cost",
      value: metrics ? `$${metrics.estimatedCostUsd.toFixed(4)}` : "—",
      sub:
        metrics?.actualCostUsd != null
          ? `Actual: $${metrics.actualCostUsd.toFixed(4)}`
          : "Verified pricing only",
      icon: DollarSign,
      barGradient: "from-emerald-500 to-teal-400",
      accent:
        "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/12 border-emerald-200 dark:border-emerald-400/25",
    },
    {
      id: "latency",
      label: "Average Latency",
      value:
        metrics?.averageLatencyMs != null ? `${metrics.averageLatencyMs.toFixed(0)} ms` : "No data",
      sub:
        metrics?.successRate != null
          ? `Success ${(metrics.successRate * 100).toFixed(1)}%`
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

  const resources = [
    { label: "Projects", value: metrics?.projectsCount ?? 0, icon: FolderKanban, section: "applications", color: "text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-400/25" },
    { label: "Applications", value: metrics?.applicationsCount ?? 0, icon: Box, section: "applications", color: "text-cyan-600 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-500/15 border-cyan-200 dark:border-cyan-400/25" },
    { label: "Active API Keys", value: metrics?.activeApiKeysCount ?? 0, icon: KeyRound, section: "api-management", color: "text-emerald-600 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/25" },
    { label: "Tenant Members", value: metrics?.membersCount ?? 0, icon: Users, section: "organizations", color: "text-violet-600 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-400/25" },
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
              className={`px-2.5 py-0.5 rounded-full border text-[10px] inline-flex items-center gap-1.5 transition ${
                livePolling
                  ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                  : "bg-slate-100 dark:bg-white/[0.05] border-slate-300 dark:border-white/[0.1] text-slate-600 dark:text-slate-400"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  livePolling ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                }`}
              />
              {livePolling ? "LIVE · 8s" : "PAUSED"}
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
                className={`text-left p-3.5 rounded-xl border transition flex items-start justify-between gap-3 ${
                  s.done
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

      {/* Hero Split: Interactive Real-Time Pipeline Diagram + Unified Gateway Code Dock */}
      <div className="grid xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7">
          <NeuralRoutingCanvas
            compact
            activeMode="auto"
            activeProvidersCount={metrics?.activeProviders ?? providers.length}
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
            onNodeSelect={handleTopologyNodeSelect}
          />
        </div>

        <div className="xl:col-span-5 future-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
                <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Unified Gateway Endpoint
                </h2>
              </div>
              <button
                type="button"
                onClick={() => copyText("endpoint", `${GATEWAY_URL}/v1`)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.04] dark:hover:bg-white/[0.09] border border-slate-200 dark:border-white/[0.1] text-[10.5px] font-mono text-indigo-700 dark:text-cyan-300 inline-flex items-center gap-1.5 transition"
              >
                <span className="truncate max-w-[180px]">
                  {GATEWAY_URL.replace(/^https?:\/\//, "")}/v1
                </span>
                {copiedKey === "endpoint" ? (
                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Copy className="w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0" />
                )}
              </button>
            </div>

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
                  className={`flex-1 py-1 px-2 rounded-lg transition ${
                    codeTab === t.id
                      ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 shadow-sm dark:shadow-none border border-slate-200 dark:border-cyan-400/30 font-semibold"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <pre className="code-terminal p-3.5 pr-20 rounded-xl text-[11px] text-cyan-100 font-mono overflow-x-auto leading-relaxed min-h-[168px]">
                {activeSnippet}
              </pre>
              <button
                type="button"
                onClick={() => copyText("snippet", activeSnippet)}
                className="keep-white absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-white/20 text-[10.5px] font-mono text-white inline-flex items-center gap-1 shadow-sm"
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
      </div>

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

      {/* Colorful Interactive Bar & Pie/Donut Charts Section */}
      <div className="grid xl:grid-cols-12 gap-5">
        {/* Pie / Donut Chart Card */}
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                <PieChart className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
                Live Traffic &amp; Catalog Share
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any slice or legend row to drill down into real Firestore records.
              </p>
            </div>
            <div className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[10.5px] font-mono">
              {(
                [
                  { id: "provider", label: "Providers" },
                  { id: "model", label: "Models" },
                  { id: "workload", label: "Workloads" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDonutTab(t.id)}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    donutTab === t.id
                      ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 shadow-sm font-semibold"
                      : "text-slate-600 dark:text-slate-400"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <InteractiveDonutChart
            data={activeDonutData}
            centerLabel={activeDonutCenter}
            emptyText="Connect a provider or invoke a model to see live distribution charts."
            onSliceClick={(slice) => {
              if (donutTab === "workload") {
                const ch = workloadChannels.find((c) => c.id === slice.id);
                if (ch) openWorkloadDeepDive(ch);
              } else if (donutTab === "provider") {
                handleTopologyNodeSelect({ kind: "provider", id: slice.id, label: slice.label });
              } else {
                openKpiDeepDive("models");
              }
            }}
          />
        </div>

        {/* Colorful Gradient Bar Chart Card */}
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                Model Performance &amp; Throughput Bars
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Measured Firestore latency, token volume, and call counts per routed model.
              </p>
            </div>
            <div className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[10.5px] font-mono">
              {(
                [
                  { id: "latency", label: "Latency (ms)" },
                  { id: "tokens", label: "Tokens" },
                  { id: "requests", label: "Requests" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBarTab(t.id)}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    barTab === t.id
                      ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 shadow-sm font-semibold"
                      : "text-slate-600 dark:text-slate-400"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <InteractiveBarChart
            data={barData}
            unit={barTab === "latency" ? "ms" : barTab === "tokens" ? "tok" : "req"}
            emptyText="Invoke any model via AI Gateway, Playground, or your connected app to populate live performance bars."
            onBarClick={(bar) => {
              const matched = usage.filter(
                (u) => `${u.servingProvider}/${u.modelId}` === bar.id
              );
              setDeepDive({
                eyebrow: "Model Performance Deep Dive",
                title: bar.id,
                subtitle: bar.sublabel,
                accentColor: bar.color,
                kpis: [
                  {
                    label:
                      barTab === "latency"
                        ? "Avg Latency"
                        : barTab === "tokens"
                          ? "Total Tokens"
                          : "Requests",
                    value: `${bar.value.toLocaleString()}${barTab === "latency" ? " ms" : ""}`,
                  },
                  { label: "Sampled Calls", value: String(matched.length) },
                  {
                    label: "Success Rate",
                    value:
                      matched.length > 0
                        ? `${Math.round(
                            (matched.filter((m) => m.status === "succeeded").length /
                              matched.length) *
                              100
                          )}%`
                        : "—",
                  },
                ],
                itemsTitle: "Recent Calls on This Model (Click for 4-Stage Trace)",
                items: matched.slice(0, 12).map((u) => ({
                  id: u.usageId,
                  title: u.requestId,
                  subtitle: `${u.inputTokens} in / ${u.outputTokens} out · ${u.status}`,
                  badge: u.status,
                  badgeTone: u.status === "succeeded" ? "emerald" : "rose",
                  metric: `${Math.round(u.latencyMs)} ms`,
                  onClick: () => void openRequestTrace(u),
                })),
                actionLabel: "Open Observability",
                actionSection: "observability",
              });
            }}
          />
        </div>
      </div>

      {/* Real-Time Routed Traffic Stream + Latency Pulse Bars */}
      <div className="future-glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Real-Time Routed Traffic Stream ({usage.length})
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Live Firestore executions across all models, apps, copilots &amp; agents. Click any
              bar or row to inspect its full 4-stage routing trace.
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

        <RealtimeLatencySparkBars records={usage} onSelectRequest={(r) => void openRequestTrace(r)} />

        {usage.length > 0 && (
          <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
            {usage.slice(0, 8).map((u) => {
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
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono uppercase ${
                        u.status === "succeeded"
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
              key={item.label}
              type="button"
              onClick={() => onNavigate?.(item.section)}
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
                  <p className="text-[10px] text-slate-400">Open →</p>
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
