"use client";

import React, { useEffect, useState } from "react";
import { Cpu, Plus, RefreshCw } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  ModelFamily,
  ModelRegistryEntry,
  ProviderConnectionRecord,
  ServingProvider,
} from "@/lib/types";

const FAMILIES: Array<{ value: ModelFamily | ""; label: string }> = [
  { value: "", label: "All Model Families" },
  { value: "openai", label: "OpenAI" },
  { value: "claude", label: "Claude (Anthropic)" },
  { value: "gemini", label: "Gemini (Google)" },
  { value: "deepseek", label: "DeepSeek" },
  { value: "kimi", label: "Kimi (Moonshot)" },
  { value: "glm", label: "GLM (Z.ai / Zhipu)" },
  { value: "llama", label: "Llama (Meta / Hosts)" },
  { value: "other", label: "Other / Open-Weight" },
];

export function ModelRegistryView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [connections, setConnections] = useState<ProviderConnectionRecord[]>([]);
  const [familyFilter, setFamilyFilter] = useState<ModelFamily | "">("");
  const [providerFilter, setProviderFilter] = useState<ServingProvider | "">("");
  const [search, setSearch] = useState("");
  const [manualConnId, setManualConnId] = useState("");
  const [manualModelId, setManualModelId] = useState("");
  const [manualContext, setManualContext] = useState("");
  const [manualInPrice, setManualInPrice] = useState("");
  const [manualOutPrice, setManualOutPrice] = useState("");
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("providers:write");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const [mList, cList] = await Promise.all([
        gatewayApi.listModels(token, activeTenantId, {
          modelFamily: familyFilter,
          servingProvider: providerFilter,
        }),
        gatewayApi.listProviders(token, activeTenantId),
      ]);
      setModels(mList);
      setConnections(cList);
      if (!manualConnId && cList.length > 0) {
        setManualConnId(cList[0].connectionId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load model registry.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId, familyFilter, providerFilter]);

  async function handleManualRegister(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !manualConnId) return;
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.registerManualModel(token, activeTenantId, {
        connectionId: manualConnId,
        modelId: manualModelId.trim(),
        modalities: ["text"],
        contextWindow: manualContext ? Number(manualContext) : undefined,
        inputPricePerMillionUsd: manualInPrice ? Number(manualInPrice) : undefined,
        outputPricePerMillionUsd: manualOutPrice ? Number(manualOutPrice) : undefined,
      });
      setManualModelId("");
      setManualContext("");
      setManualInPrice("");
      setManualOutPrice("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register model.");
    }
  }

  async function toggleEnabled(entry: ModelRegistryEntry) {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.updateModelEntry(token, activeTenantId, entry.entryId, {
        enabled: !entry.enabled,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update model.");
    }
  }

  const visible = models.filter((m) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      m.modelId.toLowerCase().includes(q) ||
      m.displayName.toLowerCase().includes(q) ||
      m.servingProvider.toLowerCase().includes(q) ||
      m.modelFamily.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Model Registry</h1>
          <p className="text-xs text-slate-400 mt-1">
            Each <code className="text-cyan-300">(servingProvider, endpoint, modelId)</code> is a
            distinct route candidate decoupled from model family. Unverified pricing and context
            limits are explicitly shown as unknown.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-obsidian-850 border border-slate-700 text-xs text-slate-200 self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* Manual / Self-Hosted Model Registration */}
      {canWrite && connections.length > 0 && (
        <form
          onSubmit={handleManualRegister}
          className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 grid sm:grid-cols-6 gap-2.5"
        >
          <select
            value={manualConnId}
            onChange={(e) => setManualConnId(e.target.value)}
            className="sm:col-span-2 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          >
            {connections.map((c) => (
              <option key={c.connectionId} value={c.connectionId}>
                {c.name} ({c.servingProvider})
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            value={manualModelId}
            onChange={(e) => setManualModelId(e.target.value)}
            placeholder="Model ID (e.g. llama-3.3-70b)"
            className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
          />
          <input
            type="number"
            min="1"
            value={manualContext}
            onChange={(e) => setManualContext(e.target.value)}
            placeholder="Context tokens"
            className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          />
          <input
            type="number"
            min="0"
            step="0.01"
            value={manualInPrice}
            onChange={(e) => setManualInPrice(e.target.value)}
            placeholder="In $/1M"
            className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          />
          <div className="flex gap-1.5">
            <input
              type="number"
              min="0"
              step="0.01"
              value={manualOutPrice}
              onChange={(e) => setManualOutPrice(e.target.value)}
              placeholder="Out $/1M"
              className="w-full px-2.5 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
            <button
              type="submit"
              className="px-3 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="grid sm:grid-cols-3 gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search model ID, family, serving host..."
          className="px-3.5 py-2 rounded-lg bg-obsidian-900 border border-slate-800 text-xs text-white"
        />
        <select
          value={familyFilter}
          onChange={(e) => setFamilyFilter(e.target.value as ModelFamily | "")}
          className="px-3 py-2 rounded-lg bg-obsidian-900 border border-slate-800 text-xs text-white"
        >
          {FAMILIES.map((f) => (
            <option key={f.label} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
        <select
          value={providerFilter}
          onChange={(e) => setProviderFilter(e.target.value as ServingProvider | "")}
          className="px-3 py-2 rounded-lg bg-obsidian-900 border border-slate-800 text-xs text-white"
        >
          <option value="">All Serving Providers</option>
          {Array.from(new Set(connections.map((c) => c.servingProvider))).map((sp) => (
            <option key={sp} value={sp}>
              {sp}
            </option>
          ))}
        </select>
      </div>

      {/* Registry Table */}
      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">
            Registered Route Candidates ({visible.length})
          </h2>
        </div>

        {visible.length === 0 ? (
          <p className="text-xs text-slate-500">
            No models registered yet. Connect a provider in the Providers section and click Discover
            Models, or register a custom/self-hosted model above.
          </p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {visible.map((m) => (
              <div
                key={m.entryId}
                className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-white font-mono font-medium">{m.modelId}</span>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[10px] font-mono uppercase">
                      family: {m.modelFamily}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-mono uppercase">
                      host: {m.servingProvider}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                      {m.capabilityProvenance}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Endpoint: <span className="font-mono">{m.endpointUrl}</span> · Modalities:{" "}
                    {m.modalities.join(", ")} · Context:{" "}
                    {m.contextWindow ? m.contextWindow.toLocaleString() : "Unknown"} · Pricing:{" "}
                    {m.inputPricePerMillionUsd != null
                      ? `$${m.inputPricePerMillionUsd}/1M in · $${m.outputPricePerMillionUsd ?? "?"}/1M out (${m.pricingProvenance})`
                      : "Unknown (unverified)"}
                  </p>
                </div>

                {canWrite && (
                  <button
                    type="button"
                    onClick={() => void toggleEnabled(m)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium self-start lg:self-auto ${
                      m.enabled
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                        : "bg-slate-800 border-slate-700 text-slate-400"
                    }`}
                  >
                    {m.enabled ? "Enabled" : "Disabled"}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

