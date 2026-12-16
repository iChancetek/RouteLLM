"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Check,
  Code2,
  Copy,
  Cpu,
  Database,
  Gauge,
  GitFork,
  Layers,
  Loader2,
  Pause,
  PieChart,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  ModelRegistryEntry,
  ProviderConnectionRecord,
  ProviderModelTelemetrySummary,
  RoutingProfile,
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
  buildModelPerformanceBars,
  buildModelShareDonut,
  buildProviderDistribution,
  getProviderPalette,
} from "@/lib/live-telemetry";

const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:8000";

const QUICK_PROMPTS = [
  {
    label: "Gateway Health Check",
    text: "Reply in one concise sentence confirming the active model and provider serving this RouteLLM Gateway call.",
  },
  {
    label: "Architect Summary",
    text: "Explain in 3 crisp bullet points how an AI Gateway improves multi-provider reliability and cost governance.",
  },
  {
    label: "Code Generation",
    text: "Write a clean TypeScript helper function with retry backoff for an OpenAI-compatible chat client.",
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
  const [telemetry, setTelemetry] = useState<ProviderModelTelemetrySummary[]>([]);

  const [routingMode, setRoutingMode] = useState<"auto" | "direct">("auto");
  const [routingProfile, setRoutingProfile] = useState<RoutingProfile>("balanced");
  const [selectedModel, setSelectedModel] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("You are a precise enterprise assistant.");
  const [userPrompt, setUserPrompt] = useState("");
  const [streamMode, setStreamMode] = useState(true);
  const [temperature, setTemperature] = useState("0.2");
  const [maxTokens, setMaxTokens] = useState("512");

  const [outputText, setOutputText] = useState("");
  const [reasoningText, setReasoningText] = useState("");
  const [metaSummary, setMetaSummary] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<1 | 2 | 3 | 4 | null>(null);

  const [livePolling, setLivePolling] = useState(true);
  const [loading, setLoading] = useState(true);
  const [sdkTab, setSdkTab] = useState<"openai" | "python" | "ts" | "curl">("openai");
  const [barMetric, setBarMetric] = useState<"latency" | "tokens" | "requests">("latency");
  const [donutMode, setDonutMode] = useState<"provider" | "model">("provider");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deepDive, setDeepDive] = useState<DeepDiveContent | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!activeTenantId) return;
      if (!silent) setLoading(true);
      try {
        const token = await getIdToken();
        const [pList, mList, uList, tList] = await Promise.all([
          gatewayApi.listProviders(token, activeTenantId).catch(() => [] as ProviderConnectionRecord[]),
          gatewayApi.listModels(token, activeTenantId),
          gatewayApi.listUsage(token, activeTenantId),
          gatewayApi.getProviderTelemetry(token, activeTenantId).catch(() => [] as ProviderModelTelemetrySummary[]),
        ]);
        const enabled = mList.filter((m) => m.enabled);
        setProviders(pList);
        setModels(enabled);
        setUsageList(uList);
        setTelemetry(tList);
        setSelectedModel((prev) =>
          prev || (enabled.length > 0 ? `${enabled[0].servingProvider}/${enabled[0].modelId}` : "")
        );
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "Failed to load gateway catalog.");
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

  useEffect(() => {
    if (!livePolling || !activeTenantId) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible" && !running) {
        void load(true);
      }
    }, 8000);
    return () => window.clearInterval(id);
  }, [livePolling, activeTenantId, running, load]);

  function copyValue(id: string, value: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  }

  async function openRequestTrace(record: UsageMeteringRecord) {
    if (!activeTenantId) return;
    setDeepDive({
      eyebrow: "AI Gateway Request Trace",
      title: `${record.servingProvider}/${record.modelId}`,
      subtitle: `Request ID: ${record.requestId}`,
      accentColor: getProviderPalette(record.servingProvider).hex,
      traceLoading: true,
      kpis: [
        { label: "Latency", value: `${Math.round(record.latencyMs)} ms` },
        { label: "Tokens", value: record.totalTokens.toLocaleString() },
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
            itemsTitle: "Metered Usage Summary",
            items: [
              {
                id: record.usageId,
                title: `${record.servingProvider}/${record.modelId}`,
                subtitle: `${record.inputTokens} in / ${record.outputTokens} out · ${record.latencyMs} ms`,
                badge: record.status,
                badgeTone: record.status === "succeeded" ? "emerald" : "rose",
              },
            ],
          }
          : null
      );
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
    setActiveStage(1);

    const t2 = window.setTimeout(() => setActiveStage(2), 180);
    const t3 = window.setTimeout(() => setActiveStage(3), 380);
    const t4 = window.setTimeout(() => setActiveStage(4), 620);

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
          if (rllm?.serving_provider) {
            providerLabel = `${rllm.serving_provider} (${rllm.model_family}) · ${rllm.request_id}`;
          }
        }
        setMetaSummary(
          `SSE Stream Complete · ${providerLabel || targetModel} · ${totalTokens} tokens`
        );
      } else {
        const res = await gatewayApi.invokeChatCompletion(token, activeTenantId, basePayload);
        setOutputText(res.choices[0]?.message?.content ?? "");
        setReasoningText(res.choices[0]?.message?.reasoning_content ?? "");
        const costText =
          res.routellm.estimated_cost_usd != null
            ? `$${res.routellm.estimated_cost_usd.toFixed(6)}`
            : "cost unverified";
        setMetaSummary(
          `${res.routellm.serving_provider}/${res.model} · ${res.routellm.latency_ms} ms · ${res.usage.total_tokens} tokens · ${costText}`
        );
      }
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gateway invocation failed.");
    } finally {
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(t4);
      setRunning(false);
      window.setTimeout(() => setActiveStage(null), 1200);
    }
  }

  const totalTokens = useMemo(
    () => usageList.reduce((acc, u) => acc + (u.totalTokens || 0), 0),
    [usageList]
  );
  const avgLatency = useMemo(() => {
    const valid = usageList.map((u) => u.latencyMs).filter((n) => n > 0);
    if (valid.length === 0) return null;
    return Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
  }, [usageList]);
  const successRate = useMemo(() => {
    if (usageList.length === 0) return null;
    const ok = usageList.filter((u) => u.status === "succeeded").length;
    return Math.round((ok / usageList.length) * 100);
  }, [usageList]);

  const providerDist = useMemo(() => buildProviderDistribution(usageList, models), [usageList, models]);
  const modelDist = useMemo(() => buildModelShareDonut(usageList), [usageList]);
  const barData = useMemo(
    () => buildModelPerformanceBars(usageList, telemetry, barMetric),
    [usageList, telemetry, barMetric]
  );
  const providerRequestCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const u of usageList) {
      out[u.servingProvider] = (out[u.servingProvider] ?? 0) + 1;
    }
    return out;
  }, [usageList]);

  const exampleModel =
    routingMode === "auto" ? "auto" : selectedModel || "openai/gpt-4o-mini";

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

  function handleNodeSelect(node: TopologyNodeSelection) {
    if (node.kind === "provider") {
      const matched = models.filter((m) => m.servingProvider === node.id);
      setDeepDive({
        eyebrow: "Gateway Target Provider",
        title: node.label,
        subtitle: `${matched.length} enabled models available on this gateway route`,
        accentColor: getProviderPalette(node.id).hex,
        itemsTitle: "Routable Models",
        items: matched.slice(0, 30).map((m) => ({
          id: m.entryId,
          title: `${m.servingProvider}/${m.modelId}`,
          subtitle: `Modalities: ${m.modalities.join(", ")} · Family: ${m.modelFamily}`,
          badge: "ready",
          badgeTone: "emerald",
          onClick: () => {
            setRoutingMode("direct");
            setSelectedModel(`${m.servingProvider}/${m.modelId}`);
            setDeepDive(null);
          },
        })),
        actionLabel: "Manage Providers",
        actionSection: "providers",
      });
    } else {
      setDeepDive({
        eyebrow: "AI Gateway Pipeline Stage",
        title: node.label,
        subtitle: "Click Invoke Unified Gateway to watch requests illuminate each stage live.",
        accentColor: "#4f46e5",
        kpis: [
          { label: "Recent Calls", value: String(usageList.length) },
          { label: "Active Models", value: String(models.length) },
          { label: "Avg Latency", value: avgLatency != null ? `${avgLatency} ms` : "—" },
        ],
        actionLabel: "Tune Intelligent Router",
        actionSection: "intelligent-router",
      });
    }
  }

  return (
    <div className="space-y-6">
      {/* Modern Command Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-[0.16em] text-indigo-600 dark:text-cyan-400 font-semibold">
            <Radio className="w-3.5 h-3.5" />
            Unified AI &amp; MCP Gateway Hub
            <button
              type="button"
              onClick={() => setLivePolling((v) => !v)}
              className={`px-2 py-0.5 rounded-full border text-[10px] inline-flex items-center gap-1 ${livePolling
                  ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                  : "bg-slate-100 dark:bg-white/[0.05] border-slate-300 dark:border-white/[0.1] text-slate-600 dark:text-slate-400"
                }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${livePolling ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                  }`}
              />
              {livePolling ? "LIVE · 8s" : "PAUSED"}
              {livePolling ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
            </button>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-chrome">
            Unified AI Gateway
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            One OpenAI-compatible &amp; provider-neutral gateway (<code className="font-mono">/v1/chat/completions</code>,{" "}
            <code className="font-mono">/v1/responses</code>, <code className="font-mono">/v1/embeddings</code>,{" "}
            <code className="font-mono">/v1/mcp</code>) with real-time pipeline telemetry and Firestore metering.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => copyValue("gw-url", `${GATEWAY_URL}/v1`)}
            className="px-3 py-2 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-[11px] font-mono text-indigo-700 dark:text-cyan-300 inline-flex items-center gap-1.5 shadow-sm dark:shadow-none"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span className="truncate max-w-[200px]">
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
            className="px-3 py-2 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shadow-sm dark:shadow-none"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* 4 Clickable Live Gateway KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          {
            id: "calls",
            label: "Recent Metered Calls",
            value: usageList.length.toLocaleString(),
            sub: successRate != null ? `${successRate}% success rate` : "Ready for traffic",
            icon: Activity,
            grad: "from-indigo-500 to-cyan-400",
            badge: "text-indigo-700 dark:text-cyan-300 bg-indigo-50 dark:bg-cyan-500/15 border-indigo-200 dark:border-cyan-400/25",
          },
          {
            id: "models",
            label: "Routable Models",
            value: models.length.toLocaleString(),
            sub: `${providers.filter((p) => p.enabled).length} connected provider(s)`,
            icon: Cpu,
            grad: "from-violet-500 to-pink-500",
            badge: "text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-400/25",
          },
          {
            id: "latency",
            label: "Avg Gateway Latency",
            value: avgLatency != null ? `${avgLatency} ms` : "—",
            sub: "Measured end-to-end",
            icon: Gauge,
            grad: "from-amber-500 to-orange-500",
            badge: "text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-400/25",
          },
          {
            id: "tokens",
            label: "Metered Tokens",
            value: totalTokens.toLocaleString(),
            sub: "Recent 50 executions",
            icon: Database,
            grad: "from-emerald-500 to-teal-400",
            badge: "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/25",
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() =>
                setDeepDive({
                  eyebrow: "AI Gateway Deep Dive",
                  title: `${card.label}: ${card.value}`,
                  subtitle: card.sub,
                  accentColor: card.id === "latency" ? "#f59e0b" : card.id === "tokens" ? "#10b981" : "#4f46e5",
                  donut: {
                    title: "Gateway Provider Distribution",
                    centerLabel: providerDist.mode === "traffic" ? "Calls" : "Models",
                    data: providerDist.data,
                  },
                  itemsTitle:
                    card.id === "models"
                      ? "Click any model to load it into the Gateway Console"
                      : "Recent Metered Executions (Click for Trace)",
                  items:
                    card.id === "models"
                      ? models.slice(0, 30).map((m) => ({
                        id: m.entryId,
                        title: `${m.servingProvider}/${m.modelId}`,
                        subtitle: `Family: ${m.modelFamily} · Modalities: ${m.modalities.join(", ")}`,
                        badge: "select",
                        badgeTone: "cyan",
                        onClick: () => {
                          setRoutingMode("direct");
                          setSelectedModel(`${m.servingProvider}/${m.modelId}`);
                          setDeepDive(null);
                        },
                      }))
                      : usageList.slice(0, 15).map((u) => ({
                        id: u.usageId,
                        title: `${u.servingProvider}/${u.modelId}`,
                        subtitle: `${u.totalTokens} tokens · req ${u.requestId}`,
                        badge: u.status,
                        badgeTone: u.status === "succeeded" ? "emerald" : "rose",
                        metric: `${Math.round(u.latencyMs)} ms`,
                        onClick: () => void openRequestTrace(u),
                      })),
                  actionLabel: card.id === "models" ? "Open Model Registry" : "Open Observability",
                  actionSection: card.id === "models" ? "model-registry" : "observability",
                })
              }
              className="future-card future-card-interactive rounded-2xl p-4 text-left space-y-2.5 group"
            >
              <div className={`absolute top-0 inset-x-0 h-1 bg-gradient-to-r ${card.grad}`} />
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {card.label}
                </span>
                <div className={`w-7 h-7 rounded-lg border flex items-center justify-center ${card.badge}`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
              </div>
              <p className="font-display text-2xl font-bold text-slate-950 dark:text-white tabular-nums">
                {card.value}
              </p>
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="text-slate-500">{card.sub}</span>
                <span className="text-indigo-600 dark:text-cyan-300 font-semibold opacity-0 group-hover:opacity-100 transition">
                  Inspect →
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Live Interactive 4-Stage Gateway Pipeline Illustration */}
      <NeuralRoutingCanvas
        compact
        activeMode={routingMode}
        activeProvidersCount={providers.filter((p) => p.enabled).length}
        availableModelsCount={models.length}
        connectedProviders={providers}
        providerRequestCounts={providerRequestCounts}
        activePipelineStage={activeStage}
        liveStreaming={livePolling || running}
        onNodeSelect={handleNodeSelect}
      />

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* Enhanced Live Execution Console + Output & SDK Dock */}
      <div className="grid xl:grid-cols-12 gap-5">
        <form
          onSubmit={handleInvoke}
          className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
              <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                Live Gateway Invocation Console
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.08] text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => setRoutingMode("auto")}
                  className={`px-2.5 py-1 rounded-md transition ${routingMode === "auto"
                      ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 font-semibold shadow-sm"
                      : "text-slate-600 dark:text-slate-400"
                    }`}
                >
                  Auto Route
                </button>
                <button
                  type="button"
                  onClick={() => setRoutingMode("direct")}
                  className={`px-2.5 py-1 rounded-md transition ${routingMode === "direct"
                      ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 font-semibold shadow-sm"
                      : "text-slate-600 dark:text-slate-400"
                    }`}
                >
                  Direct Model
                </button>
              </div>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-2.5">
            {routingMode === "auto" ? (
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Auto Routing Profile (<code className="font-mono">model: &quot;auto&quot;</code>)
                </label>
                <select
                  value={routingProfile}
                  onChange={(e) => setRoutingProfile(e.target.value as RoutingProfile)}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                >
                  <option value="balanced">Balanced (Recommended)</option>
                  <option value="lowest_cost">Lowest Cost</option>
                  <option value="highest_quality">Highest Quality</option>
                  <option value="lowest_latency">Lowest Latency</option>
                  <option value="coding">Coding</option>
                  <option value="reasoning">Reasoning</option>
                </select>
              </div>
            ) : (
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Target Model (<code className="font-mono">provider/model</code>)
                </label>
                <input
                  list="tenant-models-gw"
                  required
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  placeholder="openai/gpt-4o-mini"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono"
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
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Temp
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={temperature}
                  onChange={(e) => setTemperature(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Max Tok
                </label>
                <input
                  type="number"
                  min="1"
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              System Instruction
            </label>
            <input
              type="text"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                User Prompt
              </label>
              <div className="flex flex-wrap gap-1">
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    onClick={() => setUserPrompt(qp.text)}
                    className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-indigo-50 dark:bg-white/[0.05] dark:hover:bg-cyan-500/15 border border-slate-200 dark:border-white/[0.08] text-[10px] text-slate-700 dark:text-slate-300 transition"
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
              placeholder="Send a live prompt through your RouteLLM Gateway..."
              className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {routingMode === "direct" ? (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={streamMode}
                  onChange={(e) => setStreamMode(e.target.checked)}
                  className="accent-indigo-600"
                />
                SSE Real-Time Stream
              </label>
            ) : (
              <span className="text-[11px] font-mono text-indigo-600 dark:text-cyan-300 inline-flex items-center gap-1">
                <GitFork className="w-3.5 h-3.5" />
                4-stage auto selection + retries + failover
              </span>
            )}

            <button
              type="submit"
              disabled={running}
              className="keep-white px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-cyan-500 hover:brightness-110 text-white font-semibold text-xs inline-flex items-center gap-2 shadow-lg shadow-indigo-500/20 disabled:opacity-50 transition"
            >
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {running ? "Routing & Executing..." : "Invoke Unified Gateway"}
            </button>
          </div>
        </form>

        {/* Right: Normalized Response + Live SDK Integration */}
        <div className="xl:col-span-6 space-y-4">
          <div className="future-glass rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
                <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Normalized Gateway Response
                </h2>
              </div>
              {outputText && (
                <button
                  type="button"
                  onClick={() => copyValue("gw-out", outputText)}
                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] text-[10.5px] font-mono text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                >
                  {copiedId === "gw-out" ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-500" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" /> Copy
                    </>
                  )}
                </button>
              )}
            </div>

            {metaSummary && (
              <p className="text-[11px] font-mono text-emerald-800 dark:text-cyan-300 bg-emerald-50 dark:bg-cyan-500/10 border border-emerald-200 dark:border-cyan-500/25 px-3 py-1.5 rounded-xl">
                {metaSummary}
              </p>
            )}

            {reasoningText && (
              <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-400/25 text-[11px] text-indigo-900 dark:text-indigo-200 whitespace-pre-wrap">
                <span className="font-mono uppercase text-[10px] text-indigo-600 dark:text-indigo-400 block mb-1">
                  Reasoning Trace
                </span>
                {reasoningText}
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap min-h-[126px] max-h-[240px] overflow-y-auto font-mono leading-relaxed">
              {outputText || "Live normalized output will stream here as soon as you invoke a model."}
            </div>
          </div>

          {/* SDK Quickstart with Production URL */}
          <div className="future-glass rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Drop-In Gateway Integration
                </h2>
              </div>
              <div className="flex gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[10.5px] font-mono">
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
                    className={`px-2 py-0.5 rounded-md transition ${sdkTab === t.id
                        ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 font-semibold shadow-sm"
                        : "text-slate-600 dark:text-slate-400"
                      }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative">
              <pre className="code-terminal p-3.5 pr-20 rounded-xl text-[11px] text-cyan-100 font-mono overflow-x-auto leading-relaxed">
                {snippets[sdkTab]}
              </pre>
              <button
                type="button"
                onClick={() => copyValue("gw-sdk", snippets[sdkTab])}
                className="keep-white absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-white/20 text-[10px] font-mono text-white inline-flex items-center gap-1"
              >
                {copiedId === "gw-sdk" ? (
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
        </div>
      </div>

      {/* Colorful Interactive Charts Dock inside AI Gateway */}
      <div className="grid xl:grid-cols-12 gap-5">
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <PieChart className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
              Gateway Traffic Share
            </h2>
            <div className="flex gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[10.5px] font-mono">
              {(["provider", "model"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDonutMode(m)}
                  className={`px-2 py-0.5 rounded-md capitalize ${donutMode === m
                      ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 font-semibold shadow-sm"
                      : "text-slate-600 dark:text-slate-400"
                    }`}
                >
                  {m}s
                </button>
              ))}
            </div>
          </div>
          <InteractiveDonutChart
            data={donutMode === "model" && modelDist.length > 0 ? modelDist : providerDist.data}
            centerLabel={providerDist.mode === "traffic" ? "Calls" : "Models"}
            onSliceClick={(slice) =>
              handleNodeSelect({ kind: "provider", id: slice.id, label: slice.label })
            }
          />
        </div>

        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              Model Performance Bars
            </h2>
            <div className="flex gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-[10.5px] font-mono">
              {(["latency", "tokens", "requests"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setBarMetric(m)}
                  className={`px-2 py-0.5 rounded-md capitalize ${barMetric === m
                      ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 font-semibold shadow-sm"
                      : "text-slate-600 dark:text-slate-400"
                    }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <InteractiveBarChart
            data={barData}
            unit={barMetric === "latency" ? "ms" : barMetric === "tokens" ? "tok" : "req"}
          />
        </div>
      </div>

      {/* Real-Time Spark-Bars + Clickable Metered Executions */}
      <div className="future-glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Live Firestore Metered Executions ({usageList.length})
          </h2>
          <span className="text-[11px] text-slate-500">
            Click any bar or row for the persisted 4-stage routing trace
          </span>
        </div>

        <RealtimeLatencySparkBars
          records={usageList}
          onSelectRequest={(r) => void openRequestTrace(r)}
        />

        {usageList.length === 0 ? (
          <p className="text-xs text-slate-500">
            No metered gateway executions yet for this tenant. Run a prompt above to see real-time
            telemetry.
          </p>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
            {usageList.slice(0, 12).map((u) => {
              const pal = getProviderPalette(u.servingProvider);
              return (
                <button
                  key={u.usageId}
                  type="button"
                  onClick={() => void openRequestTrace(u)}
                  className="w-full text-left py-2.5 px-2 rounded-xl hover:bg-slate-100/80 dark:hover:bg-white/[0.04] transition flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: pal.hex }}
                    />
                    <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                      {u.servingProvider}/{u.modelId}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono uppercase ${u.status === "succeeded"
                          ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        }`}
                    >
                      {u.status}
                    </span>
                    <span className="hidden sm:inline text-[11px] font-mono text-slate-400">
                      {u.requestId}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-mono text-slate-600 dark:text-slate-300 shrink-0">
                    <span>
                      {u.inputTokens} in / {u.outputTokens} out ({u.totalTokens} tok)
                    </span>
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

      <DeepDiveDrawer
        content={deepDive}
        onClose={() => setDeepDive(null)}
        onNavigate={onNavigate}
      />
    </div>
  );
}
