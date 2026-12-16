"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Box,
  Check,
  CheckCircle2,
  Columns2,
  Copy,
  Cpu,
  Database,
  DollarSign,
  FolderKanban,
  GitFork,
  KeyRound,
  Layers,
  Plug,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
  Store,
  Terminal,
  Users,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { OverviewMetricsResponse } from "@/lib/types";
import { NeuralRoutingCanvas } from "@/components/NeuralRoutingCanvas";

const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:8000";

interface OverviewViewProps {
  onNavigate?: (sectionId: string) => void;
}

export function OverviewView({ onNavigate }: OverviewViewProps) {
  const { activeTenantId, isPlatformAdmin, getIdToken } = useAuthTenant();
  const [metrics, setMetrics] = useState<OverviewMetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [codeTab, setCodeTab] = useState<"curl" | "python" | "ts" | "openai">("curl");

  async function load() {
    if (!activeTenantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      const data = await gatewayApi.getOverview(token, activeTenantId);
      setMetrics(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tenant metrics.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  function copyText(id: string, value: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 1800);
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
    model="openai/gpt-4o-mini",  # or "auto", "reasoning", "coding", "anthropic/..."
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
      label: "Total Requests",
      value: metrics ? metrics.totalRequests.toLocaleString() : "—",
      sub: "Firestore authoritative",
      icon: Activity,
      accent:
        "text-sky-700 dark:text-cyan-300 bg-sky-50 dark:bg-cyan-500/12 border-sky-200 dark:border-cyan-400/25",
    },
    {
      label: "Active Providers",
      value: metrics ? String(metrics.activeProviders) : "—",
      sub: "Connected inference endpoints",
      icon: Layers,
      accent:
        "text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/12 border-indigo-200 dark:border-indigo-400/25",
    },
    {
      label: "Available Models",
      value: metrics ? String(metrics.availableModels) : "—",
      sub: "Enabled route candidates",
      icon: Cpu,
      accent:
        "text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/12 border-violet-200 dark:border-violet-400/25",
    },
    {
      label: "Total Tokens",
      value: metrics ? metrics.totalTokens.toLocaleString() : "—",
      sub: "Prompt + completion",
      icon: Database,
      accent:
        "text-cyan-700 dark:text-sky-300 bg-cyan-50 dark:bg-sky-500/12 border-cyan-200 dark:border-sky-400/25",
    },
    {
      label: "Estimated Cost",
      value: metrics ? `$${metrics.estimatedCostUsd.toFixed(4)}` : "—",
      sub:
        metrics?.actualCostUsd != null
          ? `Actual: $${metrics.actualCostUsd.toFixed(4)}`
          : "Verified pricing only",
      icon: DollarSign,
      accent:
        "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/12 border-emerald-200 dark:border-emerald-400/25",
    },
    {
      label: "Average Latency",
      value:
        metrics?.averageLatencyMs != null ? `${metrics.averageLatencyMs.toFixed(0)} ms` : "No data",
      sub:
        metrics?.successRate != null
          ? `Success ${(metrics.successRate * 100).toFixed(1)}%`
          : "Awaiting live traffic",
      icon: ShieldCheck,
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
      id: "providers",
      title: "Connect AI Providers",
      desc: "OpenAI, Anthropic Claude, Gemini, DeepSeek, Kimi, GLM, Groq/Together/Llama & vLLM/SGLang.",
      icon: Plug,
      cta: "Add Provider",
      accent:
        "text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-400/30",
      hoverBorder: "hover:border-sky-400/60 dark:hover:border-sky-400/50",
    },
    {
      id: "model-marketplace",
      title: "Model Marketplace",
      desc: "Search, filter, and inspect capabilities, verified pricing, and live telemetry across endpoints.",
      icon: Store,
      cta: "Browse Catalog",
      accent:
        "text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-400/30",
      hoverBorder: "hover:border-indigo-400/60 dark:hover:border-indigo-400/50",
    },
    {
      id: "ai-playground",
      title: "AI Playground",
      desc: "Test Direct Mode or Auto Routing with real-time SSE streaming and private session history.",
      icon: Sparkles,
      cta: "Open Playground",
      accent:
        "text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-400/30",
      hoverBorder: "hover:border-violet-400/60 dark:hover:border-violet-400/50",
    },
    {
      id: "compare-models",
      title: "Compare Models",
      desc: "Evaluate multiple frontier models side-by-side with latency, token, and cost diffs.",
      icon: Columns2,
      cta: "Launch Compare",
      accent:
        "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30",
      hoverBorder: "hover:border-emerald-400/60 dark:hover:border-emerald-400/50",
    },
    {
      id: "intelligent-router",
      title: "Intelligent Router",
      desc: "Orchestrate 4-stage policies, automatic retries, circuit breakers, and cross-provider failover.",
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
          : "Click Verify Live in Applications or AI Playground",
      done: (metrics?.totalRequests ?? 0) > 0,
      target: "applications",
      cta: "Verify Connection",
    },
  ];
  const completedOnboarding = onboardingSteps.filter((s) => s.done).length;

  const resources = [
    { label: "Projects", value: metrics?.projectsCount ?? 0, icon: FolderKanban },
    { label: "Applications", value: metrics?.applicationsCount ?? 0, icon: Box },
    { label: "Active API Keys", value: metrics?.activeApiKeysCount ?? 0, icon: KeyRound },
    { label: "Tenant Members", value: metrics?.membersCount ?? 0, icon: Users },
  ];

  return (
    <div className="space-y-7">
      {/* Futuristic Command Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.18em] text-indigo-600 dark:text-cyan-400 font-semibold">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 dark:bg-cyan-400 shadow-[0_0_8px_rgba(79,70,229,0.7)]" />
            Neural Routing Control Plane
            {isPlatformAdmin && (
              <span className="ml-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/35 text-amber-800 dark:text-amber-300 text-[9.5px]">
                Platform Admin
              </span>
            )}
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-chrome">
            {metrics?.tenantName ?? "Command Center"}
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {activeTenantId ? (
              <>
                Real-time Firestore telemetry & multi-provider AI gateway scoped to{" "}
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
            onClick={() => void load()}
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

      {/* Hero Split: Live Neural Routing Topology + Unified Gateway Code Dock */}
      <div className="grid xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7">
          <NeuralRoutingCanvas
            compact
            activeMode="auto"
            activeProvidersCount={metrics?.activeProviders ?? 0}
            availableModelsCount={metrics?.availableModels ?? 0}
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
                <span className="truncate max-w-[190px]">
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
              <pre className="code-terminal p-3.5 rounded-xl text-[11px] text-cyan-100 font-mono overflow-x-auto leading-relaxed min-h-[162px]">
                {activeSnippet}
              </pre>
              <button
                type="button"
                onClick={() => copyText("snippet", activeSnippet)}
                className="keep-white absolute top-2.5 right-2.5 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[10px] font-mono text-slate-100 inline-flex items-center gap-1"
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
              Direct · Auto · Streaming SSE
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

      {/* Live Firestore Telemetry KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="future-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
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
                <p className="font-display text-2xl font-semibold text-slate-950 dark:text-white tabular-nums tracking-tight">
                  {card.value}
                </p>
                <p className="text-[10.5px] text-slate-500 mt-0.5 truncate">{card.sub}</p>
              </div>
            </div>
          );
        })}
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
                className={`text-left p-5 rounded-2xl future-card ${act.hoverBorder} group space-y-3.5`}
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

      {/* Workspace Resource Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {resources.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="future-glass rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-white/[0.04] border border-indigo-200/80 dark:border-white/[0.08] flex items-center justify-center text-indigo-600 dark:text-indigo-300">
                  <Icon className="w-4 h-4" />
                </div>
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {item.label}
                </p>
              </div>
              <p className="font-display text-lg font-semibold text-slate-950 dark:text-white tabular-nums">
                {item.value}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
