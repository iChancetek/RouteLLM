"use client";

import React, { useEffect, useState } from "react";
import { Columns, Download, Play } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { ComparisonSessionRecord, ModelRegistryEntry } from "@/lib/types";

export function CompareModelsView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState("Multi-Model Quality & Cost Comparison");
  const [prompt, setPrompt] = useState("");
  const [maxConcurrency, setMaxConcurrency] = useState("3");
  const [maxBudget, setMaxBudget] = useState("");
  const [activeSession, setActiveSession] = useState<ComparisonSessionRecord | null>(null);
  const [history, setHistory] = useState<ComparisonSessionRecord[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const [mList, cmpList] = await Promise.all([
        gatewayApi.listModels(token, activeTenantId),
        gatewayApi.listComparisons(token, activeTenantId),
      ]);
      const enabled = mList.filter((m) => m.enabled);
      setModels(enabled);
      setHistory(cmpList);
      if (selected.length === 0 && enabled.length >= 2) {
        setSelected(enabled.slice(0, 2).map((m) => `${m.servingProvider}/${m.modelId}`));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load compare history.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  function toggleModel(spec: string) {
    setSelected((prev) =>
      prev.includes(spec) ? prev.filter((x) => x !== spec) : prev.length < 6 ? [...prev, spec] : prev
    );
  }

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || selected.length < 2) {
      setError("Select at least 2 models to compare.");
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const token = await getIdToken();
      const session = await gatewayApi.runCompare(token, activeTenantId, {
        title,
        models: selected,
        prompt,
        maxConcurrency: Number(maxConcurrency) || 3,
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

  function exportJson(session: ComparisonSessionRecord) {
    const blob = new Blob([JSON.stringify(session, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${session.comparisonId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Compare Mode</h1>
        <p className="text-xs text-slate-400 mt-1">
          Submit the same prompt concurrently to 2–6 authorized models with bounded concurrency,
          budget caps, real token/latency/cost comparison, and tenant-private saved sessions.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <form
        onSubmit={handleRun}
        className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Columns className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">
            Select Models to Compare ({selected.length} selected)
          </h2>
        </div>

        <div className="flex flex-wrap gap-2">
          {models.length === 0 ? (
            <p className="text-xs text-slate-500">
              Connect at least one provider and register 2+ models first.
            </p>
          ) : (
            models.map((m) => {
              const spec = `${m.servingProvider}/${m.modelId}`;
              const active = selected.includes(spec);
              return (
                <button
                  key={m.entryId}
                  type="button"
                  onClick={() => toggleModel(spec)}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-mono transition ${
                    active
                      ? "bg-indigo-500/20 border-indigo-400 text-white"
                      : "bg-obsidian-950 border-slate-800 text-slate-400 hover:text-white"
                  }`}
                >
                  {spec}
                </button>
              );
            })
          )}
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Session title"
            className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          />
          <input
            type="number"
            min="1"
            max="4"
            value={maxConcurrency}
            onChange={(e) => setMaxConcurrency(e.target.value)}
            placeholder="Max concurrency (1-4)"
            className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          />
          <input
            type="number"
            min="0"
            step="0.01"
            value={maxBudget}
            onChange={(e) => setMaxBudget(e.target.value)}
            placeholder="Budget cap USD (optional)"
            className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          />
        </div>

        <textarea
          rows={3}
          required
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Enter a shared prompt to benchmark across selected models side by side..."
          className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
        />

        <button
          type="submit"
          disabled={running || selected.length < 2}
          className="px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Play className="w-3.5 h-3.5" />
          {running ? "Running Parallel Comparison..." : "Run Side-by-Side Comparison"}
        </button>
      </form>

      {activeSession && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">{activeSession.title}</h2>
              <p className="text-[11px] font-mono text-slate-400">
                {activeSession.comparisonId} · total verified est. cost: $
                {activeSession.totalEstimatedCostUsd.toFixed(6)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => exportJson(activeSession)}
              className="px-3 py-1.5 rounded-lg bg-obsidian-850 border border-slate-700 text-xs text-cyan-300 inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {activeSession.results.map((r) => (
              <div
                key={r.requestedModel}
                className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-semibold text-white">
                    {r.requestedModel}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                      r.status === "succeeded"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    {r.status}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-slate-400">
                  {r.latencyMs} ms · {r.inputTokens} in / {r.outputTokens} out ({r.totalTokens} tok) ·{" "}
                  {r.estimatedCostUsd != null ? `$${r.estimatedCostUsd.toFixed(6)}` : "cost unknown"}
                </p>
                <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 text-xs text-slate-200 whitespace-pre-wrap max-h-72 overflow-y-auto font-mono">
                  {r.status === "succeeded" ? r.content : r.errorMessage}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Saved Comparison History */}
      {history.length > 0 && (
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5">
          <h2 className="text-sm font-semibold text-white">
            Saved Tenant Comparisons ({history.length})
          </h2>
          <div className="divide-y divide-slate-800/80">
            {history.map((h) => (
              <button
                key={h.comparisonId}
                type="button"
                onClick={() => setActiveSession(h)}
                className="w-full text-left py-2.5 flex items-center justify-between text-xs hover:text-cyan-300"
              >
                <span className="font-medium text-white">{h.title}</span>
                <span className="font-mono text-[11px] text-slate-400">
                  {h.results.length} models · {new Date(h.createdAt).toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

