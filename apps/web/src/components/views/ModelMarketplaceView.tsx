"use client";

import React, { useEffect, useState } from "react";
import { Cpu, Search, Sparkles } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { MarketplaceModelDetail, ModelFamily, ModelRegistryEntry } from "@/lib/types";
import { getDocumentedModelRates } from "@/lib/live-telemetry";

const FAMILIES: Array<ModelFamily | ""> = [
  "",
  "openai",
  "claude",
  "gemini",
  "deepseek",
  "kimi",
  "glm",
  "llama",
];

export function ModelMarketplaceView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState<ModelFamily | "">("");
  const [toolsOnly, setToolsOnly] = useState(false);
  const [visionOnly, setVisionOnly] = useState(false);
  const [reasoningOnly, setReasoningOnly] = useState(false);
  const [detail, setDetail] = useState<MarketplaceModelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const items = await gatewayApi.searchMarketplace(token, activeTenantId, {
        search: search.trim() || undefined,
        modelFamily: family,
        supportsTools: toolsOnly,
        supportsVision: visionOnly,
        supportsReasoning: reasoningOnly,
      });
      setModels(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load marketplace.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId, family, toolsOnly, visionOnly, reasoningOnly]);

  async function openDetail(entryId: string) {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      setDetail(await gatewayApi.getMarketplaceDetail(token, activeTenantId, entryId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load model details.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Model Marketplace</h1>
        <p className="text-xs text-slate-400 mt-1">
          Discover authorized models across your connected providers with verified capability
          provenance, real measured latency/TPS telemetry, and evaluation history.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* Search & Capability Filters */}
      <div className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void load()}
              placeholder="Search models (gpt, claude, gemini, deepseek, kimi, glm, llama)..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold"
          >
            Search
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {FAMILIES.map((f) => (
            <button
              key={f || "all"}
              type="button"
              onClick={() => setFamily(f)}
              className={`px-2.5 py-1 rounded-full font-mono text-[11px] uppercase border transition ${family === f
                  ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-200"
                  : "bg-obsidian-950 border-slate-800 text-slate-400 hover:text-white"
                }`}
            >
              {f || "All Families"}
            </button>
          ))}
          <label className="ml-auto inline-flex items-center gap-1.5 text-slate-300">
            <input type="checkbox" checked={toolsOnly} onChange={(e) => setToolsOnly(e.target.checked)} className="accent-cyan-400" />
            Tools
          </label>
          <label className="inline-flex items-center gap-1.5 text-slate-300">
            <input type="checkbox" checked={visionOnly} onChange={(e) => setVisionOnly(e.target.checked)} className="accent-cyan-400" />
            Vision
          </label>
          <label className="inline-flex items-center gap-1.5 text-slate-300">
            <input type="checkbox" checked={reasoningOnly} onChange={(e) => setReasoningOnly(e.target.checked)} className="accent-cyan-400" />
            Reasoning
          </label>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 grid sm:grid-cols-2 gap-3.5 content-start">
          {models.length === 0 ? (
            <div className="sm:col-span-2 p-6 rounded-2xl bg-obsidian-900 border border-slate-800 text-xs text-slate-500">
              No matching enabled models found. Connect a provider and discover or register models in
              the Providers / Model Registry sections.
            </div>
          ) : (
            models.map((m) => (
              <button
                key={m.entryId}
                type="button"
                onClick={() => void openDetail(m.entryId)}
                className={`text-left p-4 rounded-2xl border transition space-y-2 ${detail?.model.entryId === m.entryId
                    ? "bg-indigo-500/10 border-indigo-400/50"
                    : "bg-obsidian-900 border-slate-800 hover:border-slate-700"
                  }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-mono font-semibold text-white break-all">{m.modelId}</p>
                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono text-[10px] uppercase shrink-0">
                    {m.modelFamily}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 font-mono">
                  Host: {m.servingProvider} · Ctx:{" "}
                  {m.contextWindow ? m.contextWindow.toLocaleString() : "Unknown"}
                </p>
                <div className="flex flex-wrap gap-1">
                  {m.modalities.map((mod) => (
                    <span
                      key={mod}
                      className="px-1.5 py-0.5 rounded bg-obsidian-950 border border-slate-800 text-[10px] text-slate-300"
                    >
                      {mod}
                    </span>
                  ))}
                  {m.supportsTools && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 text-[10px]">
                      tools
                    </span>
                  )}
                  {m.supportsReasoning && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">
                      reasoning
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Enriched Model Detail Card */}
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4 h-fit">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Model Intelligence Detail</h2>
          </div>

          {!detail ? (
            <p className="text-xs text-slate-500">
              Select a model card to inspect verified capabilities, pricing provenance, real
              measured latency/TPS, and historical benchmark scores.
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              <div>
                <p className="font-mono text-white font-semibold">{detail.model.modelId}</p>
                <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                  Family: {detail.model.modelFamily} · Serving Host: {detail.model.servingProvider}
                </p>
                <p className="text-[11px] text-slate-500 font-mono break-all">
                  {detail.model.endpointUrl}
                </p>
              </div>

              {(() => {
                const docRate =
                  detail.model.inputPricePerMillionUsd == null
                    ? getDocumentedModelRates(detail.model.servingProvider, detail.model.modelId)
                    : null;
                const inRate =
                  detail.model.inputPricePerMillionUsd ?? docRate?.inputPerMillionUsd ?? null;
                const outRate =
                  detail.model.outputPricePerMillionUsd ?? docRate?.outputPerMillionUsd ?? null;
                const provLabel =
                  detail.model.pricingProvenance !== "unknown"
                    ? detail.model.pricingProvenance
                    : docRate
                      ? "provider_documented"
                      : "unknown";
                return (
                  <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 space-y-1">
                    <p className="text-[10px] uppercase font-mono text-slate-500">Pricing & Limits</p>
                    <p className="text-slate-200">
                      Input: {inRate != null ? `$${inRate}/1M` : "Unknown"}
                      {" · "}Output: {outRate != null ? `$${outRate}/1M` : "Unknown"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Provenance: {provLabel}
                    </p>
                  </div>
                );
              })()}

              <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 space-y-1">
                <p className="text-[10px] uppercase font-mono text-slate-500">
                  Real Observed Telemetry
                </p>
                {detail.telemetry ? (
                  <p className="text-slate-200 font-mono text-[11px]">
                    {detail.telemetry.sampleCount} runs · {detail.telemetry.avgLatencyMs} ms avg ·{" "}
                    {detail.telemetry.avgTps != null ? `${detail.telemetry.avgTps} tok/s` : "—"} ·{" "}
                    {(detail.telemetry.successRate * 100).toFixed(1)}% ok
                  </p>
                ) : (
                  <p className="text-slate-500">No real gateway executions recorded yet.</p>
                )}
              </div>

              <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 space-y-1">
                <p className="text-[10px] uppercase font-mono text-slate-500">Evaluation History</p>
                {detail.evalRunsCount > 0 ? (
                  <p className="text-emerald-300 font-mono text-[11px]">
                    {detail.evalRunsCount} eval runs · avg score{" "}
                    {((detail.avgEvalScore ?? 0) * 100).toFixed(1)}%
                  </p>
                ) : (
                  <p className="text-slate-500">Not evaluated yet in Model Intelligence Lab.</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

