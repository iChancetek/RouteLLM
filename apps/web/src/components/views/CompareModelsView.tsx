"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns2,
  Copy,
  Cpu,
  Download,
  FileText,
  History,
  LayoutGrid,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Rows3,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { ComparisonSessionRecord, CompareModelOutput, ModelRegistryEntry } from "@/lib/types";
import { InteractiveBarChart } from "@/components/charts/TelemetryCharts";
import { CopilotMarkdown } from "@/components/copilot/CopilotMarkdown";
import {
  ChartDatum,
  PRIMARY_RBY_PALETTE,
  formatUsdCost,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";

const CONTENDER_ACCENTS = [
  {
    hex: "#2563eb",
    to: "#60a5fa",
    depth: "#1e40af",
    ring: "border-blue-500/40 dark:border-blue-400/40",
    pill: "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-400/30",
    dot: "bg-blue-600",
  },
  {
    hex: "#dc2626",
    to: "#f87171",
    depth: "#991b1b",
    ring: "border-red-500/40 dark:border-red-400/40",
    pill: "bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300 border-red-200 dark:border-red-400/30",
    dot: "bg-red-600",
  },
  {
    hex: "#eab308",
    to: "#fde047",
    depth: "#a16207",
    ring: "border-yellow-500/40 dark:border-yellow-400/40",
    pill: "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-400/30",
    dot: "bg-amber-500",
  },
  {
    hex: "#0284c7",
    to: "#38bdf8",
    depth: "#075985",
    ring: "border-sky-500/40 dark:border-sky-400/40",
    pill: "bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-400/30",
    dot: "bg-sky-500",
  },
  {
    hex: "#059669",
    to: "#34d399",
    depth: "#065f46",
    ring: "border-emerald-500/40 dark:border-emerald-400/40",
    pill: "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-400/30",
    dot: "bg-emerald-500",
  },
  {
    hex: "#7c3aed",
    to: "#a78bfa",
    depth: "#5b21b6",
    ring: "border-violet-500/40 dark:border-violet-400/40",
    pill: "bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-400/30",
    dot: "bg-violet-600",
  },
];

const BENCHMARK_PRESETS = [
  {
    label: "Architecture Trade-offs",
    title: "Architecture & Routing Strategy Comparison",
    prompt:
      "Compare rule-based, predictive, and cascading LLM routing strategies for an enterprise AI gateway handling 500 RPS. Give a concise markdown table of latency, cost, and accuracy trade-offs.",
  },
  {
    label: "Production Code",
    title: "TypeScript Retry & Circuit Breaker Codegen",
    prompt:
      "Write a clean, production-ready TypeScript helper implementing exponential backoff with jitter and an AbortSignal timeout for calling an OpenAI-compatible API.",
  },
  {
    label: "Executive Brief",
    title: "Executive AI Cost Optimization Brief",
    prompt:
      "Write a crisp 150-word executive summary explaining how multi-provider model routing lowers enterprise AI spend by 40%+ without sacrificing answer quality.",
  },
  {
    label: "Structured JSON",
    title: "JSON Extraction & Classification Benchmark",
    prompt:
      'Extract sentiment, urgency (low/medium/high), and 2 action items from this ticket as valid JSON only: "Our checkout API started timing out after deploying v2.4 and enterprise customers cannot complete renewals."',
  },
];

const NON_CHAT_PATTERNS = [
  "embed",
  "whisper",
  "transcribe",
  "realtime",
  "gpt-live",
  "gpt-audio",
  "audio-preview",
  "dall-e",
  "gpt-image",
  "chatgpt-image",
  "sora",
  "moderation",
  "tts-",
  "-tts",
  "babbage-",
  "davinci-",
  "text-davinci",
  "text-curie",
  "text-babbage",
  "text-ada",
  "instruct",
  "codex",
  "computer-use",
  "search-preview",
];

function isChatCompareEligible(entry: ModelRegistryEntry): boolean {
  if (!entry.enabled) return false;
  if (entry.supportsEmbeddings) return false;
  const lower = entry.modelId.toLowerCase();
  if (NON_CHAT_PATTERNS.some((p) => lower.includes(p))) return false;
  const mods = (entry.modalities ?? []).map((m) => m.toLowerCase());
  if (
    mods.length > 0 &&
    !mods.includes("text") &&
    !mods.includes("chat") &&
    !mods.includes("multimodal")
  ) {
    return false;
  }
  return true;
}

const PREFERRED_DEFAULT_MODELS = [
  "gpt-4o-mini",
  "gpt-4o",
  "gpt-4.1-mini",
  "gpt-4.1",
  "gpt-5-nano",
  "gpt-5-mini",
  "gpt-5",
  "claude-sonnet-4-20250514",
  "claude-3-5-haiku-20241022",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "deepseek-chat",
  "llama-3.3-70b-versatile",
];

function pickSmartDefaultModels(chatModels: ModelRegistryEntry[]): string[] {
  if (chatModels.length === 0) return [];
  const byModelId = new Map<string, string>();
  for (const m of chatModels) {
    const spec = `${m.servingProvider}/${m.modelId}`;
    if (!byModelId.has(m.modelId)) byModelId.set(m.modelId, spec);
  }

  // If multiple providers are available, pick best model from 2 different providers
  const providers = Array.from(new Set(chatModels.map((m) => m.servingProvider)));
  if (providers.length >= 2) {
    const picked: string[] = [];
    for (const prov of providers.slice(0, 2)) {
      const provModels = chatModels.filter((m) => m.servingProvider === prov);
      const preferred = PREFERRED_DEFAULT_MODELS.find((id) =>
        provModels.some((pm) => pm.modelId === id)
      );
      picked.push(
        preferred ? `${prov}/${preferred}` : `${prov}/${provModels[0].modelId}`
      );
    }
    return picked;
  }

  // Single provider: pick 2 preferred chat models (e.g., economical + flagship)
  const chosen: string[] = [];
  for (const pref of PREFERRED_DEFAULT_MODELS) {
    const spec = byModelId.get(pref);
    if (spec && !chosen.includes(spec)) {
      chosen.push(spec);
      if (chosen.length === 2) return chosen;
    }
  }
  for (const m of chatModels) {
    const spec = `${m.servingProvider}/${m.modelId}`;
    if (!chosen.includes(spec)) {
      chosen.push(spec);
      if (chosen.length === 2) break;
    }
  }
  return chosen;
}

export function CompareModelsView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState("Side-by-Side Model Comparison");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [prompt, setPrompt] = useState("");
  const [temperature, setTemperature] = useState("0.2");
  const [maxTokens, setMaxTokens] = useState("600");
  const [maxConcurrency, setMaxConcurrency] = useState("3");
  const [maxBudget, setMaxBudget] = useState("");

  // UI polish states
  const [pickerOpen, setPickerOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [showAllCatalog, setShowAllCatalog] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [layoutMode, setLayoutMode] = useState<"grid" | "stack">("grid");
  const [chartMetric, setChartMetric] = useState<"latency" | "tokens">("latency");
  const [winnerModel, setWinnerModel] = useState<string | null>(null);
  const [copiedModel, setCopiedModel] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const [activeSession, setActiveSession] = useState<ComparisonSessionRecord | null>(null);
  const [history, setHistory] = useState<ComparisonSessionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Deduplicate enabled models by provider/modelId so duplicate connections never clutter the picker
  const dedupedModels = useMemo(() => {
    const seen = new Set<string>();
    const out: ModelRegistryEntry[] = [];
    for (const m of models) {
      if (!m.enabled) continue;
      const spec = `${m.servingProvider}/${m.modelId}`;
      if (seen.has(spec)) continue;
      seen.add(spec);
      out.push(m);
    }
    return out;
  }, [models]);

  const chatEligibleModels = useMemo(
    () => dedupedModels.filter(isChatCompareEligible),
    [dedupedModels]
  );

  const availableProviders = useMemo(
    () => Array.from(new Set(chatEligibleModels.map((m) => m.servingProvider))),
    [chatEligibleModels]
  );

  const pickerModels = useMemo(() => {
    const pool = showAllCatalog ? dedupedModels : chatEligibleModels;
    const q = modelSearch.trim().toLowerCase();
    return pool
      .filter((m) => {
        if (providerFilter !== "all" && m.servingProvider !== providerFilter) return false;
        if (!q) return true;
        return (
          m.modelId.toLowerCase().includes(q) ||
          m.servingProvider.toLowerCase().includes(q) ||
          (m.displayName || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aPref = PREFERRED_DEFAULT_MODELS.indexOf(a.modelId);
        const bPref = PREFERRED_DEFAULT_MODELS.indexOf(b.modelId);
        if (aPref !== -1 && bPref !== -1) return aPref - bPref;
        if (aPref !== -1) return -1;
        if (bPref !== -1) return 1;
        return a.modelId.localeCompare(b.modelId);
      });
  }, [showAllCatalog, dedupedModels, chatEligibleModels, providerFilter, modelSearch]);

  async function load() {
    if (!activeTenantId) return;
    setLoading(true);
    try {
      const token = await getIdToken();
      const [mList, cmpList] = await Promise.all([
        gatewayApi.listModels(token, activeTenantId),
        gatewayApi.listComparisons(token, activeTenantId),
      ]);
      setModels(mList);
      setHistory(cmpList);

      // Compute smart default chat-ready pair on initial load
      const seen = new Set<string>();
      const chatOnly = mList.filter((m) => {
        if (!isChatCompareEligible(m)) return false;
        const spec = `${m.servingProvider}/${m.modelId}`;
        if (seen.has(spec)) return false;
        seen.add(spec);
        return true;
      });
      setSelected((prev) => (prev.length >= 2 ? prev : pickSmartDefaultModels(chatOnly)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load models & compare history.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  useEffect(() => {
    if (!running) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Number(((Date.now() - started) / 1000).toFixed(1)));
    }, 100);
    return () => window.clearInterval(id);
  }, [running]);

  function toggleModel(spec: string) {
    setSelected((prev) =>
      prev.includes(spec) ? prev.filter((x) => x !== spec) : prev.length < 6 ? [...prev, spec] : prev
    );
  }

  function applyQuickLineup(kind: "speed_vs_frontier" | "top_three") {
    const defaults = pickSmartDefaultModels(chatEligibleModels);
    if (kind === "speed_vs_frontier") {
      setSelected(defaults);
      return;
    }
    const extra = chatEligibleModels
      .map((m) => `${m.servingProvider}/${m.modelId}`)
      .filter((spec) => !defaults.includes(spec));
    setSelected([...defaults, ...extra].slice(0, 3));
  }

  async function executeComparison() {
    if (!activeTenantId || selected.length < 2) {
      setError("Select at least 2 chat models to compare side-by-side.");
      return;
    }
    if (!prompt.trim()) {
      setError("Enter a prompt or choose one of the quick benchmark prompts below.");
      return;
    }
    setRunning(true);
    setError(null);
    setWinnerModel(null);
    setPickerOpen(false);
    try {
      const token = await getIdToken();
      const session = await gatewayApi.runCompare(token, activeTenantId, {
        title: title.trim() || "Side-by-Side Model Comparison",
        models: selected,
        systemPrompt: systemPrompt.trim() || undefined,
        prompt: prompt.trim(),
        temperature: temperature !== "" ? Number(temperature) : 0.2,
        maxTokens: maxTokens !== "" ? Number(maxTokens) : 600,
        maxConcurrency: Math.min(4, Math.max(1, Number(maxConcurrency) || 3)),
        maxBudgetUsd: maxBudget ? Number(maxBudget) : undefined,
      });
      setActiveSession(session);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Comparison failed.");
    } finally {
      setRunning(false);
    }
  }

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    await executeComparison();
  }

  function copyResponse(modelKey: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      setCopiedModel(modelKey);
      setTimeout(() => setCopiedModel((prev) => (prev === modelKey ? null : prev)), 1800);
    }
  }

  function exportJson(session: ComparisonSessionRecord) {
    const blob = new Blob([JSON.stringify(session, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${session.comparisonId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportMarkdown(session: ComparisonSessionRecord) {
    const lines = [
      `# ${session.title}`,
      ``,
      `- **Comparison ID:** \`${session.comparisonId}\``,
      `- **Created:** ${new Date(session.createdAt).toLocaleString()}`,
      `- **Prompt:** ${session.prompt}`,
      ``,
      `## Benchmark Summary`,
      `| Model | Status | Latency | Tokens (In / Out) | Cost |`,
      `|---|---|---|---|---|`,
      ...session.results.map((r) => {
        const c = resolveRecordCostUsd({
          servingProvider: r.servingProvider ?? r.requestedModel.split("/")[0] ?? "",
          modelId: r.resolvedModelId || r.requestedModel,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          estimatedCostUsd: r.estimatedCostUsd,
        });
        return `| \`${r.requestedModel}\` | ${r.status} | ${Math.round(r.latencyMs)} ms | ${r.inputTokens} / ${r.outputTokens} (${r.totalTokens}) | ${formatUsdCost(c)} |`;
      }),
      ``,
      ...session.results.flatMap((r) => [
        `## ${r.requestedModel}`,
        ``,
        r.status === "succeeded" ? r.content : `> Error: ${r.errorMessage ?? "Failed"}`,
        ``,
      ]),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${session.comparisonId}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Computed Arena Scoreboard Metrics
  const scoreboard = useMemo(() => {
    if (!activeSession) return null;
    const succeeded = activeSession.results.filter((r) => r.status === "succeeded");
    const fastest =
      succeeded.length > 0
        ? [...succeeded].sort((a, b) => a.latencyMs - b.latencyMs)[0]
        : null;
    const mostEfficient =
      succeeded.length > 0
        ? [...succeeded].sort((a, b) => a.totalTokens - b.totalTokens)[0]
        : null;
    const resolvedCostMap = new Map<string, number | null>();
    let totalResolvedCost = 0;
    let resolvedCostCount = 0;
    for (const r of activeSession.results) {
      const c = resolveRecordCostUsd({
        servingProvider: r.servingProvider ?? r.requestedModel.split("/")[0] ?? "",
        modelId: r.resolvedModelId || r.requestedModel,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        estimatedCostUsd: r.estimatedCostUsd,
      });
      resolvedCostMap.set(r.requestedModel, c);
      if (c != null && Number.isFinite(c)) {
        totalResolvedCost += c;
        resolvedCostCount += 1;
      }
    }
    const priced = succeeded.filter((r) => resolvedCostMap.get(r.requestedModel) != null);
    const cheapest =
      priced.length > 0
        ? [...priced].sort(
          (a, b) =>
            (resolvedCostMap.get(a.requestedModel) ?? 0) -
            (resolvedCostMap.get(b.requestedModel) ?? 0)
        )[0]
        : null;
    const totalTokens = activeSession.results.reduce((acc, r) => acc + (r.totalTokens || 0), 0);

    const chartData: ChartDatum[] = activeSession.results.map((r, idx) => {
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      return {
        id: r.requestedModel,
        label: r.resolvedModelId || r.requestedModel,
        sublabel: `${r.servingProvider ?? "provider"} · ${r.status}`,
        value: chartMetric === "latency" ? Math.round(r.latencyMs) : r.totalTokens,
        requests: 1,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        totalTokens: r.totalTokens,
        costUsd: resolvedCostMap.get(r.requestedModel) ?? null,
        avgLatencyMs: Math.round(r.latencyMs),
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });

    return {
      succeededCount: succeeded.length,
      totalCount: activeSession.results.length,
      fastest,
      mostEfficient,
      cheapest,
      totalTokens,
      resolvedCostMap,
      totalResolvedCostUsd: resolvedCostCount > 0 ? totalResolvedCost : null,
      hasVerifiedCost: resolvedCostCount > 0,
      chartData,
    };
  }, [activeSession, chartMetric]);

  const gridColsClass = (count: number) => {
    if (layoutMode === "stack") return "grid-cols-1";
    if (count >= 3) return "grid-cols-1 lg:grid-cols-2 xl:grid-cols-3";
    return "grid-cols-1 lg:grid-cols-2";
  };

  return (
    <div className="space-y-6">
      {/* Sleek Arena Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-blue-600 dark:text-cyan-400 font-semibold">
            <Columns2 className="w-4 h-4" />
            Parallel Multi-Model Arena
          </div>
          <h1 className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1">
            Compare Models
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Benchmark 2–6 chat-ready models side-by-side on the exact same prompt with live
            latency, token efficiency, verified cost, and tenant-private saved sessions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className={`px-3.5 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition ${showHistory
                ? "bg-blue-600 text-white border-blue-600 keep-white"
                : "bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-200"
              }`}
          >
            <History className="w-4 h-4" />
            Saved Sessions ({history.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Collapsible Saved Sessions Drawer */}
      {showHistory && (
        <div className="future-card rounded-2xl p-5 space-y-3 border border-blue-200 dark:border-blue-500/30">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <History className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
              Saved Tenant Comparison Sessions ({history.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              Close
            </button>
          </div>

          {history.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No saved comparisons yet. Run your first side-by-side benchmark below.
            </p>
          ) : (
            <div className="grid md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
              {history.map((h) => (
                <div
                  key={h.comparisonId}
                  className={`p-3.5 rounded-xl border transition flex flex-col justify-between gap-2 ${activeSession?.comparisonId === h.comparisonId
                      ? "bg-blue-50/70 dark:bg-blue-500/10 border-blue-400 dark:border-cyan-400/50"
                      : "bg-slate-50/70 dark:bg-obsidian-950 border-slate-200 dark:border-slate-800 hover:border-blue-300"
                    }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSession(h);
                          setShowHistory(false);
                        }}
                        className="text-left font-semibold text-sm text-slate-950 dark:text-white hover:text-blue-600 dark:hover:text-cyan-300 truncate"
                      >
                        {h.title}
                      </button>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                        {h.results.length} models
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1 mt-0.5">
                      {h.prompt}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>{new Date(h.createdAt).toLocaleString()}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setTitle(h.title);
                          setPrompt(h.prompt);
                          setSystemPrompt(h.systemPrompt || "");
                          setSelected(h.results.map((r) => r.requestedModel).slice(0, 6));
                          setActiveSession(h);
                          setShowHistory(false);
                        }}
                        className="font-semibold text-blue-600 dark:text-cyan-400 hover:underline inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Load &amp; Re-run
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sleek Arena Control Studio (Contenders + Prompt Composer) */}
      <form onSubmit={handleRun} className="future-glass rounded-3xl p-5 sm:p-6 space-y-5">
        {/* Step 1: Compact Selected Contenders Dock */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
              <span className="text-sm font-semibold text-slate-950 dark:text-white">
                Selected Models ({selected.length} / 6)
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
                · Chat-ready models only ({chatEligibleModels.length} eligible)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {chatEligibleModels.length >= 2 && (
                <>
                  <button
                    type="button"
                    onClick={() => applyQuickLineup("speed_vs_frontier")}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-300 transition"
                  >
                    Speed vs Quality
                  </button>
                  {chatEligibleModels.length >= 3 && (
                    <button
                      type="button"
                      onClick={() => applyQuickLineup("top_three")}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-300 transition"
                    >
                      3-Way Race
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => setPickerOpen((v) => !v)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition ${pickerOpen
                    ? "bg-blue-600 text-white border-blue-600 keep-white"
                    : "bg-white dark:bg-obsidian-950 hover:border-blue-400 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
                  }`}
              >
                <Plus className="w-3.5 h-3.5" />
                {pickerOpen ? "Done Choosing" : "Choose Models"}
              </button>
            </div>
          </div>

          {/* Active Contender Pills */}
          {loading && dedupedModels.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading eligible chat models from Firestore...
            </div>
          ) : selected.length === 0 ? (
            <div className="p-3.5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-sm text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>Select 2 to 6 chat models to begin a side-by-side comparison.</span>
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="text-xs font-semibold text-blue-600 dark:text-cyan-400 hover:underline"
              >
                Browse Models →
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {selected.map((spec, idx) => {
                const accent = CONTENDER_ACCENTS[idx % CONTENDER_ACCENTS.length];
                const [prov, ...rest] = spec.split("/");
                const shortModel = rest.join("/") || spec;
                return (
                  <div
                    key={spec}
                    className={`inline-flex items-center gap-2 pl-3 pr-2 py-1.5 rounded-xl border text-xs font-medium shadow-sm dark:shadow-none ${accent.pill}`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${accent.dot}`} />
                    <span className="font-mono font-semibold">{shortModel}</span>
                    <span className="opacity-70 text-[11px] uppercase font-mono">({prov})</span>
                    <button
                      type="button"
                      onClick={() => toggleModel(spec)}
                      aria-label={`Remove ${spec}`}
                      className="p-0.5 rounded-md hover:bg-black/10 dark:hover:bg-white/10 transition"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Clean Searchable Model Picker Popover */}
          {pickerOpen && (
            <div className="p-4 rounded-2xl bg-slate-50/90 dark:bg-obsidian-950/95 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder="Search models (e.g. gpt-4o, gpt-5, claude, gemini, deepseek)..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setProviderFilter("all")}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${providerFilter === "all"
                        ? "bg-blue-600 text-white border-blue-600 keep-white"
                        : "bg-white dark:bg-obsidian-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                      }`}
                  >
                    All ({chatEligibleModels.length})
                  </button>
                  {availableProviders.map((prov) => (
                    <button
                      key={prov}
                      type="button"
                      onClick={() => setProviderFilter(prov)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold uppercase border transition ${providerFilter === prov
                          ? "bg-blue-600 text-white border-blue-600 keep-white"
                          : "bg-white dark:bg-obsidian-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                        }`}
                    >
                      {prov}
                    </button>
                  ))}
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 ml-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showAllCatalog}
                      onChange={(e) => setShowAllCatalog(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700"
                    />
                    Show all ({dedupedModels.length})
                  </label>
                </div>
              </div>

              {pickerModels.length === 0 ? (
                <p className="text-xs text-slate-500 py-3 text-center">
                  No matching chat-eligible models found. Connect a provider in Providers or adjust
                  your search.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                  {pickerModels.map((m) => {
                    const spec = `${m.servingProvider}/${m.modelId}`;
                    const active = selected.includes(spec);
                    const disabled = !active && selected.length >= 6;
                    return (
                      <button
                        key={spec}
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleModel(spec)}
                        className={`text-left px-3 py-2.5 rounded-xl border transition flex items-center justify-between gap-2 disabled:opacity-40 ${active
                            ? "bg-blue-50 dark:bg-blue-500/15 border-blue-500 dark:border-cyan-400 text-slate-950 dark:text-white shadow-sm"
                            : "bg-white dark:bg-obsidian-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-blue-300 dark:hover:border-slate-600"
                          }`}
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-semibold truncate">{m.modelId}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {m.servingProvider}
                            {m.supportsReasoning ? " · reasoning" : ""}
                            {m.supportsVision ? " · vision" : ""}
                          </p>
                        </div>
                        {active ? (
                          <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" />
                        ) : (
                          <Plus className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Step 2: Sleek Prompt Composer */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 mr-1">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                Try a prompt:
              </span>
              {BENCHMARK_PRESETS.map((bp) => (
                <button
                  key={bp.label}
                  type="button"
                  onClick={() => {
                    setTitle(bp.title);
                    setPrompt(bp.prompt);
                  }}
                  className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-50 dark:bg-white/[0.05] dark:hover:bg-blue-500/15 border border-slate-200 dark:border-white/[0.08] hover:border-blue-300 text-xs font-medium text-slate-700 dark:text-slate-300 transition"
                >
                  {bp.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-cyan-300 inline-flex items-center gap-1.5"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Parameters
              {showAdvanced ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <div className="relative">
            <textarea
              rows={3}
              required
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !running && selected.length >= 2) {
                  e.preventDefault();
                  void executeComparison();
                }
              }}
              placeholder="Ask anything to race your selected models side-by-side... (Press Ctrl+Enter to run)"
              className="w-full px-4 py-3.5 rounded-2xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 focus:border-blue-500 dark:focus:border-cyan-400 focus:outline-none text-sm text-slate-950 dark:text-white leading-relaxed shadow-sm"
            />
          </div>

          {/* Collapsible Advanced Controls */}
          {showAdvanced && (
            <div className="p-4 rounded-2xl bg-slate-50/80 dark:bg-obsidian-950/80 border border-slate-200 dark:border-slate-800 grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Session Title
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Side-by-Side Model Comparison"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Temperature ({temperature})
                </label>
                <input
                  type="number"
                  min="0"
                  max="2"
                  step="0.1"
                  value={temperature}
                  onChange={(e) => setTemperature(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Max Tokens
                </label>
                <input
                  type="number"
                  min="32"
                  max="4096"
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Concurrency
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="4"
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Cap ($ USD)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={maxBudget}
                    onChange={(e) => setMaxBudget(e.target.value)}
                    placeholder="None"
                    className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div className="sm:col-span-2 lg:col-span-5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  System Prompt (Optional)
                </label>
                <input
                  type="text"
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder="e.g. You are a principal systems architect. Be clear, accurate, and concise."
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>
          )}

          {/* Action Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selected.length < 2
                ? "Choose at least 2 models above to enable side-by-side comparison."
                : `Ready to race ${selected.length} models in parallel (concurrency ${maxConcurrency}).`}
            </p>
            <button
              type="submit"
              disabled={running || selected.length < 2 || !prompt.trim()}
              className="keep-white px-6 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-500 hover:brightness-110 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-lg shadow-blue-600/20 disabled:opacity-50 transition"
            >
              {running ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Racing {selected.length} Models ({elapsedSec.toFixed(1)}s)...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  Run Side-by-Side Comparison
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      {/* Live Racing Skeleton Cards while executing */}
      {running && (
        <div className={`grid gap-4 ${gridColsClass(selected.length)}`}>
          {selected.map((spec, idx) => {
            const accent = CONTENDER_ACCENTS[idx % CONTENDER_ACCENTS.length];
            return (
              <div
                key={`racing-${spec}`}
                className={`future-card rounded-2xl p-5 space-y-4 border ${accent.ring} relative overflow-hidden`}
              >
                <div
                  className="absolute top-0 inset-x-0 h-1"
                  style={{ background: `linear-gradient(90deg, ${accent.hex}, ${accent.to})` }}
                />
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                    {spec}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-600 dark:text-cyan-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {elapsedSec.toFixed(1)}s
                  </span>
                </div>
                <div className="space-y-2.5 animate-pulse">
                  <div className="h-3 rounded bg-slate-200 dark:bg-white/10 w-11/12" />
                  <div className="h-3 rounded bg-slate-200 dark:bg-white/10 w-4/5" />
                  <div className="h-3 rounded bg-slate-200 dark:bg-white/10 w-9/12" />
                  <div className="h-3 rounded bg-slate-200 dark:bg-white/10 w-2/3" />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Active Comparison Results Arena */}
      {!running && activeSession && scoreboard && (
        <div className="space-y-5">
          {/* Winner Scoreboard + Export Bar */}
          <div className="future-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                    {activeSession.title}
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-400/30 text-emerald-700 dark:text-emerald-300 text-xs font-mono font-semibold">
                    {scoreboard.succeededCount} / {scoreboard.totalCount} Succeeded
                  </span>
                </div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                  {activeSession.comparisonId} ·{" "}
                  {new Date(activeSession.createdAt).toLocaleString()}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setLayoutMode("grid")}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition ${layoutMode === "grid"
                        ? "bg-white dark:bg-obsidian-900 text-blue-600 dark:text-cyan-300 shadow-sm"
                        : "text-slate-600 dark:text-slate-400"
                      }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    Side-by-Side
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("stack")}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition ${layoutMode === "stack"
                        ? "bg-white dark:bg-obsidian-900 text-blue-600 dark:text-cyan-300 shadow-sm"
                        : "text-slate-600 dark:text-slate-400"
                      }`}
                  >
                    <Rows3 className="w-3.5 h-3.5" />
                    Stacked
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => exportMarkdown(activeSession)}
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                  Markdown
                </button>
                <button
                  type="button"
                  onClick={() => exportJson(activeSession)}
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                  JSON
                </button>
              </div>
            </div>

            {/* 4-Card Arena Winner KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.07]">
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-500" />
                  Fastest Model
                </p>
                <p className="font-mono text-sm font-bold text-slate-950 dark:text-white mt-1 truncate">
                  {scoreboard.fastest
                    ? scoreboard.fastest.resolvedModelId || scoreboard.fastest.requestedModel
                    : "—"}
                </p>
                <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {scoreboard.fastest ? `${Math.round(scoreboard.fastest.latencyMs)} ms` : "No winner"}
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.07]">
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                  Most Concise
                </p>
                <p className="font-mono text-sm font-bold text-slate-950 dark:text-white mt-1 truncate">
                  {scoreboard.mostEfficient
                    ? scoreboard.mostEfficient.resolvedModelId ||
                    scoreboard.mostEfficient.requestedModel
                    : "—"}
                </p>
                <p className="text-xs font-mono text-blue-600 dark:text-cyan-400 mt-0.5">
                  {scoreboard.mostEfficient
                    ? `${scoreboard.mostEfficient.totalTokens.toLocaleString()} total tokens`
                    : "—"}
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.07]">
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-red-500" />
                  Combined Tokens
                </p>
                <p className="font-display text-2xl font-bold text-slate-950 dark:text-white mt-0.5 tabular-nums">
                  {scoreboard.totalTokens.toLocaleString()}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Across {scoreboard.totalCount} contenders
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.07]">
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5 text-amber-500" />
                  {winnerModel ? "Your Picked Winner" : "Verified Cost"}
                </p>
                <p className="font-mono text-sm font-bold text-slate-950 dark:text-white mt-1 truncate">
                  {winnerModel
                    ? winnerModel
                    : scoreboard.hasVerifiedCost
                      ? formatUsdCost(
                        scoreboard.totalResolvedCostUsd ?? activeSession.totalEstimatedCostUsd
                      )
                      : "Not Available"}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {winnerModel
                    ? "Selected in arena below"
                    : scoreboard.cheapest
                      ? `Lowest: ${scoreboard.cheapest.resolvedModelId || scoreboard.cheapest.requestedModel}`
                      : "Provider pricing unverified"}
                </p>
              </div>
            </div>

            {/* 3D RBY Visual Comparison Bar Chart */}
            <div className="pt-3 border-t border-slate-200/80 dark:border-white/[0.07] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Head-to-Head Performance Comparison
                </span>
                <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.08] text-xs">
                  <button
                    type="button"
                    onClick={() => setChartMetric("latency")}
                    className={`px-3 py-1 rounded-lg font-semibold transition ${chartMetric === "latency"
                        ? "keep-white bg-blue-600 text-white"
                        : "text-slate-600 dark:text-slate-300"
                      }`}
                  >
                    Latency (ms)
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMetric("tokens")}
                    className={`px-3 py-1 rounded-lg font-semibold transition ${chartMetric === "tokens"
                        ? "keep-white bg-red-600 text-white"
                        : "text-slate-600 dark:text-slate-300"
                      }`}
                  >
                    Total Tokens
                  </button>
                </div>
              </div>
              <InteractiveBarChart
                data={scoreboard.chartData}
                unit={chartMetric === "latency" ? "ms" : "tok"}
              />
            </div>
          </div>

          {/* Side-by-Side Contender Output Cards */}
          <div className={`grid gap-4 ${gridColsClass(activeSession.results.length)}`}>
            {activeSession.results.map((r: CompareModelOutput, idx: number) => {
              const accent = CONTENDER_ACCENTS[idx % CONTENDER_ACCENTS.length];
              const isFastest =
                scoreboard.fastest?.requestedModel === r.requestedModel &&
                r.status === "succeeded";
              const isWinner = winnerModel === r.requestedModel;
              const modelLabel = r.resolvedModelId || r.requestedModel;

              return (
                <div
                  key={r.requestedModel}
                  className={`future-card rounded-2xl overflow-hidden flex flex-col border transition ${isWinner
                      ? "border-amber-400 ring-2 ring-amber-400/25"
                      : "border-slate-200 dark:border-white/[0.08]"
                    }`}
                >
                  {/* Colored Top Chromatic Bar */}
                  <div
                    className="h-1.5 w-full shrink-0"
                    style={{ background: `linear-gradient(90deg, ${accent.hex}, ${accent.to})` }}
                  />

                  {/* Card Header */}
                  <div className="p-4 sm:p-5 border-b border-slate-200/80 dark:border-white/[0.07] space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-base font-bold text-slate-950 dark:text-white truncate">
                            {modelLabel}
                          </span>
                          {r.servingProvider && (
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[11px] font-mono uppercase ${accent.pill}`}
                            >
                              {r.servingProvider}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          {r.status === "succeeded" ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Succeeded
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs font-medium">
                              <XCircle className="w-3.5 h-3.5" />
                              {r.status}
                            </span>
                          )}
                          {isFastest && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-400/30 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                              <Zap className="w-3 h-3" />
                              Fastest
                            </span>
                          )}
                        </div>
                      </div>

                      {r.status === "succeeded" && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setWinnerModel(isWinner ? null : r.requestedModel)
                            }
                            title="Mark as best response"
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition ${isWinner
                                ? "bg-amber-500 text-slate-950 border-amber-500"
                                : "bg-white dark:bg-white/[0.04] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-400"
                              }`}
                          >
                            <Trophy className="w-3.5 h-3.5" />
                            {isWinner ? "Winner" : "Vote"}
                          </button>
                          <button
                            type="button"
                            onClick={() => copyResponse(r.requestedModel, r.content)}
                            title="Copy output"
                            className="p-1.5 rounded-lg bg-white dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.1] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                          >
                            {copiedModel === r.requestedModel ? (
                              <Check className="w-4 h-4 text-emerald-500" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Crisp Telemetry Strip */}
                    <div className="grid grid-cols-3 gap-2 pt-1 text-xs font-mono">
                      <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                        <span className="block text-[10px] uppercase text-slate-500">Latency</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {Math.round(r.latencyMs)} ms
                        </span>
                      </div>
                      <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                        <span className="block text-[10px] uppercase text-slate-500">
                          Tokens (In/Out)
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {r.inputTokens}/{r.outputTokens}
                        </span>
                      </div>
                      <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06]">
                        <span className="block text-[10px] uppercase text-slate-500">Cost</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {formatUsdCost(scoreboard.resolvedCostMap.get(r.requestedModel))}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Formatted Response Body */}
                  <div className="p-4 sm:p-5 flex-1 overflow-y-auto max-h-[460px] bg-white/60 dark:bg-black/20 space-y-3">
                    {r.reasoningContent && (
                      <details className="rounded-xl bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] p-3 text-xs">
                        <summary className="cursor-pointer font-semibold text-slate-700 dark:text-slate-300">
                          Reasoning Trace
                        </summary>
                        <p className="mt-2 whitespace-pre-wrap text-slate-600 dark:text-slate-400 font-mono leading-relaxed">
                          {r.reasoningContent}
                        </p>
                      </details>
                    )}

                    {r.status === "succeeded" ? (
                      <div className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                        <CopilotMarkdown content={r.content} />
                      </div>
                    ) : (
                      <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-300">
                        {r.errorMessage || "Model invocation failed."}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
