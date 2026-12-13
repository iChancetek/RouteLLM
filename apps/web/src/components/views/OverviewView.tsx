"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Box,
  Check,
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
  ShieldCheck,
  Sparkles,
  Store,
  Terminal,
  Users,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { OverviewMetricsResponse } from "@/lib/types";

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
  const quickstartSnippet = `curl ${unifiedEndpoint} \\
  -H "Authorization: Bearer rllm_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "auto",
    "routing_profile": "balanced",
    "messages": [{"role": "user", "content": "Compare OpenAI, Claude, Gemini, DeepSeek, Kimi, GLM, and Llama."}]
  }'`;

  const cards = [
    {
      label: "Total Requests",
      value: metrics ? metrics.totalRequests.toLocaleString() : "—",
      sub: "Live Firestore count",
      icon: Activity,
    },
    {
      label: "Active Providers",
      value: metrics ? String(metrics.activeProviders) : "—",
      sub: "Connected serving providers",
      icon: Layers,
    },
    {
      label: "Available Models",
      value: metrics ? String(metrics.availableModels) : "—",
      sub: "Enabled in tenant catalog",
      icon: Cpu,
    },
    {
      label: "Total Tokens",
      value: metrics ? metrics.totalTokens.toLocaleString() : "—",
      sub: "Metered across models",
      icon: Database,
    },
    {
      label: "Estimated Cost",
      value: metrics ? `$${metrics.estimatedCostUsd.toFixed(4)}` : "—",
      sub:
        metrics?.actualCostUsd != null
          ? `Actual: $${metrics.actualCostUsd.toFixed(4)}`
          : "Verified provider pricing",
      icon: DollarSign,
    },
    {
      label: "Average Latency",
      value:
        metrics?.averageLatencyMs != null ? `${metrics.averageLatencyMs.toFixed(0)} ms` : "No data",
      sub:
        metrics?.successRate != null
          ? `Success rate: ${(metrics.successRate * 100).toFixed(1)}%`
          : "Awaiting first request",
      icon: ShieldCheck,
    },
  ];

  const resources = [
    { label: "Projects", value: metrics?.projectsCount ?? 0, icon: FolderKanban },
    { label: "Applications", value: metrics?.applicationsCount ?? 0, icon: Box },
    { label: "Active API Keys", value: metrics?.activeApiKeysCount ?? 0, icon: KeyRound },
    { label: "Tenant Members", value: metrics?.membersCount ?? 0, icon: Users },
  ];

  const quickActions = [
    {
      id: "providers",
      title: "Connect AI Providers",
      desc: "OpenAI, Anthropic Claude, Gemini, DeepSeek, Kimi, GLM, Groq/Together/Llama & vLLM/SGLang.",
      icon: Plug,
      cta: "Add Provider",
    },
    {
      id: "model-marketplace",
      title: "Model Marketplace",
      desc: "Discover, search, and filter models across every connected provider & endpoint.",
      icon: Store,
      cta: "Browse Models",
    },
    {
      id: "ai-playground",
      title: "AI Playground",
      desc: "Test Direct Mode or Auto Intelligent Routing with live streaming and token telemetry.",
      icon: Sparkles,
      cta: "Open Playground",
    },
    {
      id: "compare-models",
      title: "Compare Models",
      desc: "Run the same prompt side-by-side across multiple models with latency, token & cost diffs.",
      icon: Columns2,
      cta: "Compare Now",
    },
    {
      id: "intelligent-router",
      title: "Intelligent Router",
      desc: "Configure 3-layer routing profiles, allowlists, circuit breakers & cross-provider failover.",
      icon: GitFork,
      cta: "Configure Routing",
    },
    {
      id: "api-management",
      title: "Unified API Keys",
      desc: "Issue scoped rllm_live_* keys compatible with OpenAI SDKs, LiteLLM clients, and curl.",
      icon: KeyRound,
      cta: "Create API Key",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold text-white tracking-tight">
              {metrics?.tenantName ?? "RouteLLM AI Gateway Command Center"}
            </h1>
            {isPlatformAdmin && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[10px] font-mono uppercase">
                Platform Admin
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {activeTenantId ? (
              <>
                Unified multi-provider AI gateway & intelligent router scoped to{" "}
                <span className="font-mono text-cyan-300">{activeTenantId}</span>.
              </>
            ) : (
              "Connecting to RouteLLM Gateway & isolated Firestore workspace..."
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 text-xs font-medium text-slate-200 transition disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Live Metrics
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* Unified OpenRouter / LiteLLM-Style API Gateway Quickstart */}
      <div className="p-5 rounded-2xl bg-gradient-to-br from-indigo-950/50 via-obsidian-900 to-obsidian-900 border border-indigo-500/30 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300">
              <Terminal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Unified OpenAI-Compatible AI Gateway Endpoint
              </h2>
              <p className="text-[11px] text-slate-400">
                Route across OpenAI, Anthropic, Gemini, DeepSeek, Kimi, GLM, Llama & self-hosted
                vLLM/SGLang via one endpoint.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => copyText("endpoint", `${GATEWAY_URL}/v1`)}
            className="px-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700 hover:border-cyan-400 text-xs font-mono text-cyan-300 inline-flex items-center gap-2"
          >
            <span>{GATEWAY_URL}/v1</span>
            {copiedKey === "endpoint" ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>
        </div>

        <div className="relative">
          <pre className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 text-[11px] text-slate-200 font-mono overflow-x-auto leading-relaxed">
            {quickstartSnippet}
          </pre>
          <button
            type="button"
            onClick={() => copyText("curl", quickstartSnippet)}
            className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-md bg-obsidian-900 border border-slate-700 hover:border-cyan-400 text-[10px] text-slate-300 inline-flex items-center gap-1"
          >
            {copiedKey === "curl" ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" /> Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" /> Copy curl
              </>
            )}
          </button>
        </div>
      </div>

      {/* Quick-Launch Routing & Gateway Workflows */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {quickActions.map((act) => {
          const Icon = act.icon;
          return (
            <button
              key={act.id}
              type="button"
              onClick={() => onNavigate?.(act.id)}
              className="text-left p-4 rounded-2xl bg-obsidian-900 border border-slate-800 hover:border-cyan-500/50 hover:bg-obsidian-850/80 transition group space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-cyan-300">
                  <Icon className="w-4 h-4" />
                </div>
                <span className="text-[11px] font-medium text-cyan-300 inline-flex items-center gap-1 group-hover:translate-x-0.5 transition">
                  {act.cta} <ArrowRight className="w-3 h-3" />
                </span>
              </div>
              <div>
                <p className="text-sm font-semibold text-white">{act.title}</p>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{act.desc}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800/90 hover:border-slate-700 transition"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-400">{card.label}</p>
                <Icon className="w-4 h-4 text-cyan-400" />
              </div>
              <p className="mt-3 text-2xl font-semibold text-white tracking-tight">{card.value}</p>
              <p className="mt-1 text-[11px] text-slate-500">{card.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Tenant Resource Counts */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {resources.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="p-4 rounded-xl bg-obsidian-900/70 border border-slate-800 flex items-center gap-3.5"
            >
              <div className="w-9 h-9 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
                <Icon className="w-4 h-4" />
              </div>
              <div>
                <p className="text-lg font-semibold text-white">{item.value}</p>
                <p className="text-xs text-slate-400">{item.label}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
