"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  computeTrafficShareAnalytics,
  formatUsdCost,
} from "@/lib/live-telemetry";
import {
  formatContextWindow,
  groupModelsByCanonicalAlias,
  normalizeClientModelEntry,
} from "@/lib/model-catalog";
import {
  ModelFamily,
  ModelRegistryEntry,
  ProviderConnectionRecord,
  ServingProvider,
  UsageMeteringRecord,
} from "@/lib/types";

const FAMILIES: Array<{ value: ModelFamily | ""; label: string }> = [
  { value: "", label: "All Model Families" },
  { value: "openai", label: "OpenAI" },
  { value: "claude", label: "Claude (Anthropic)" },
  { value: "gemini", label: "Gemini (Google)" },
  { value: "deepseek", label: "DeepSeek" },
  { value: "grok", label: "Grok (xAI)" },
  { value: "kimi", label: "Kimi (Moonshot)" },
  { value: "glm", label: "GLM (Z.ai / Zhipu)" },
  { value: "llama", label: "Llama (Meta / Hosts)" },
  { value: "other", label: "Other / Open-Weight" },
];

type VisibilityTier = "active" | "configured" | "available";

export function ModelRegistryView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [connections, setConnections] = useState<ProviderConnectionRecord[]>([]);
  const [usage, setUsage] = useState<UsageMeteringRecord[]>([]);
  const [tier, setTier] = useState<VisibilityTier>("active");
  const [tierInitialized, setTierInitialized] = useState(false);

  const [familyFilter, setFamilyFilter] = useState<ModelFamily | "">("");
  const [providerFilter, setProviderFilter] = useState<ServingProvider | "">("");
  const [search, setSearch] = useState("");
  const [groupSnapshots, setGroupSnapshots] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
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
      const [mList, cList, uList] = await Promise.all([
        gatewayApi.listModels(token, activeTenantId, {
          modelFamily: familyFilter,
          servingProvider: providerFilter,
        }),
        gatewayApi.listProviders(token, activeTenantId),
        gatewayApi.listUsage(token, activeTenantId, 100).catch(() => [] as UsageMeteringRecord[]),
      ]);
      setModels(mList);
      setConnections(cList);
      setUsage(uList);
      if (!manualConnId && cList.length > 0) {
        setManualConnId(cList[0].connectionId);
      }
      if (!tierInitialized) {
        const activeCount = computeTrafficShareAnalytics(uList).models.length;
        setTier(activeCount > 0 ? "active" : "configured");
        setTierInitialized(true);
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

  const analytics = useMemo(() => computeTrafficShareAnalytics(usage), [usage]);
  const statsByKey = useMemo(
    () => new Map(analytics.models.map((m) => [m.key, m])),
    [analytics.models]
  );

  const normalizedModels = useMemo(
    () => models.map((m) => normalizeClientModelEntry(m)),
    [models]
  );
  const configuredModels = useMemo(
    () => normalizedModels.filter((m) => m.enabled),
    [normalizedModels]
  );
  const activeModels = useMemo(
    () =>
      normalizedModels.filter((m) =>
        analytics.activeModelKeys.has(`${m.servingProvider}/${m.modelId}`)
      ),
    [normalizedModels, analytics.activeModelKeys]
  );

  const tierList =
    tier === "active"
      ? activeModels
      : tier === "configured"
        ? configuredModels
        : normalizedModels;

  const visible = tierList.filter((m) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      m.modelId.toLowerCase().includes(q) ||
      m.displayName.toLowerCase().includes(q) ||
      m.servingProvider.toLowerCase().includes(q) ||
      m.modelFamily.toLowerCase().includes(q)
    );
  });

  const visibleGroups = useMemo(() => groupModelsByCanonicalAlias(visible), [visible]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-mono uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400 font-semibold">
            3-Tier Operational Model Visibility
          </p>
          <h1 className="font-display font-semibold text-chrome mt-0.5">
            Models &amp; Routing Catalog
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Clear separation between <strong>Active Models</strong> (currently handling live
            requests), <strong>Configured Models</strong> (enabled for routing), and{" "}
            <strong>Available Models</strong> (discovered from connected providers).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-700 dark:text-slate-200 self-start shadow-sm dark:shadow-none"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
      </div>

      {/* Section 5: 3-Tier Visibility Selector Cards */}
      <div className="grid sm:grid-cols-3 gap-4">
        {[
          {
            id: "active" as const,
            label: "1. Active Models",
            desc: "Models actively processing live requests",
            count: analytics.models.length,
            icon: Activity,
            accent: "border-t-blue-600",
          },
          {
            id: "configured" as const,
            label: "2. Configured Models",
            desc: "Models enabled for tenant routing policies",
            count: configuredModels.length,
            icon: CheckCircle2,
            accent: "border-t-yellow-500",
          },
          {
            id: "available" as const,
            label: "3. Available Models",
            desc: "All models discovered from connected providers",
            count: models.length,
            icon: Layers,
            accent: "border-t-red-600",
          },
        ].map((card) => {
          const Icon = card.icon;
          const selected = tier === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setTier(card.id)}
              className={`future-card future-card-interactive rounded-2xl p-5 text-left border-t-4 ${card.accent} ${
                selected ? "ring-2 ring-blue-600 dark:ring-blue-400" : ""
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  {card.label}
                </span>
                <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              </div>
              <p className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1.5 tabular-nums">
                {card.count}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{card.desc}</p>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 text-sm">
          {error}
        </div>
      )}

      {/* Active Models Live Usage Table when on Tier 1 */}
      {tier === "active" && (
        <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Activity className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              Actively Processing Models ({analytics.models.length})
            </h2>
            <span className="text-xs text-slate-500">
              Only models backed by real Firestore request events
            </span>
          </div>

          {analytics.models.length === 0 ? (
            <div className="p-5 rounded-xl bg-slate-50 dark:bg-white/[0.025] border border-dashed border-slate-300 dark:border-white/[0.1] text-sm text-slate-600 dark:text-slate-400">
              No models have handled requests yet. Switch to{" "}
              <button
                type="button"
                onClick={() => setTier("configured")}
                className="font-semibold text-blue-600 dark:text-blue-400 underline"
              >
                Configured Models
              </button>{" "}
              to inspect enabled models or invoke a request in AI Gateway.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono">
                <thead className="uppercase text-slate-500 border-b border-slate-200 dark:border-white/[0.08]">
                  <tr>
                    <th className="pr-4">Provider / Model</th>
                    <th className="pr-4">Requests</th>
                    <th className="pr-4">Traffic Share</th>
                    <th className="pr-4">Input / Output</th>
                    <th className="pr-4">Total Tokens</th>
                    <th className="pr-4">Est. Cost</th>
                    <th className="pr-4">Avg Latency</th>
                    <th>Success</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
                  {analytics.models.map((m) => (
                    <tr key={m.key}>
                      <td className="pr-4 font-semibold text-slate-950 dark:text-white">
                        {m.provider}/{m.modelId}
                      </td>
                      <td className="pr-4 font-bold">{m.requests.toLocaleString()}</td>
                      <td className="pr-4 text-blue-700 dark:text-blue-300 font-semibold">
                        {m.trafficSharePct.toFixed(1)}%
                      </td>
                      <td className="pr-4 text-slate-600 dark:text-slate-300">
                        {m.inputTokens.toLocaleString()} / {m.outputTokens.toLocaleString()}
                      </td>
                      <td className="pr-4 font-semibold">{m.totalTokens.toLocaleString()}</td>
                      <td className="pr-4">
                        {formatUsdCost(m.costUsd)}
                      </td>
                      <td className="pr-4">
                        {m.avgLatencyMs != null ? `${m.avgLatencyMs} ms` : "—"}
                      </td>
                      <td className="text-emerald-700 dark:text-emerald-300 font-semibold">
                        {m.successRatePct.toFixed(0)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Optional Configuration & Available Models Area (Tier 2 & 3) */}
      {tier !== "active" && (
        <>
          {canWrite && connections.length > 0 && (
            <form
              onSubmit={handleManualRegister}
              className="future-glass p-5 rounded-2xl space-y-3"
            >
              <h3 className="font-display font-semibold text-slate-950 dark:text-white">
                Register Custom or Self-Hosted Model
              </h3>
              <div className="grid sm:grid-cols-6 gap-2.5">
                <select
                  value={manualConnId}
                  onChange={(e) => setManualConnId(e.target.value)}
                  className="sm:col-span-2 px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm"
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
                  className="px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm font-mono"
                />
                <input
                  type="number"
                  min="1"
                  value={manualContext}
                  onChange={(e) => setManualContext(e.target.value)}
                  placeholder="Context tokens"
                  className="px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={manualInPrice}
                  onChange={(e) => setManualInPrice(e.target.value)}
                  placeholder="In $/1M"
                  className="px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm"
                />
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={manualOutPrice}
                    onChange={(e) => setManualOutPrice(e.target.value)}
                    placeholder="Out $/1M"
                    className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm"
                  />
                  <button
                    type="submit"
                    className="keep-white px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    Add
                  </button>
                </div>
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
              className="px-3.5 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-slate-800 text-sm"
            />
            <select
              value={familyFilter}
              onChange={(e) => setFamilyFilter(e.target.value as ModelFamily | "")}
              className="px-3 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-slate-800 text-sm"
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
              className="px-3 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-slate-800 text-sm"
            >
              <option value="">All Serving Providers</option>
              {Array.from(new Set(connections.map((c) => c.servingProvider))).map((sp) => (
                <option key={sp} value={sp}>
                  {sp}
                </option>
              ))}
            </select>
          </div>

          {/* Configured / Available Registry List */}
          <div className="future-glass p-5 sm:p-6 rounded-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display font-semibold text-slate-950 dark:text-white">
                  {tier === "configured" ? "Configured Models for Routing" : "All Discovered Provider Models"}{" "}
                  ({groupSnapshots ? visibleGroups.length : visible.length}
                  {groupSnapshots && visible.length > visibleGroups.length
                    ? ` canonical · ${visible.length} total`
                    : ""}
                  )
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setGroupSnapshots((g) => !g)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                  groupSnapshots
                    ? "bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-400/35 text-blue-700 dark:text-blue-300"
                    : "bg-white dark:bg-white/[0.04] border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300"
                }`}
              >
                <GitBranch className="w-3.5 h-3.5" />
                {groupSnapshots ? "Snapshots Grouped" : "Show All Snapshots"}
              </button>
            </div>

            {visible.length === 0 ? (
              <p className="text-sm text-slate-500">
                No models match the current filter. Connect a provider in Providers and click
                Discover Models.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/80 dark:divide-white/[0.07]">
                {(groupSnapshots
                  ? visibleGroups.map((g) => ({ primary: g.primary, snapshots: g.snapshots, key: g.groupKey }))
                  : visible.map((m) => ({ primary: m, snapshots: [] as ModelRegistryEntry[], key: m.entryId }))
                ).map(({ primary: m, snapshots, key }) => {
                  const liveStat = statsByKey.get(`${m.servingProvider}/${m.modelId}`);
                  const isExpanded = Boolean(expandedGroups[key]);
                  return (
                    <div key={key} className="py-3.5 space-y-2.5">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-mono font-semibold text-slate-950 dark:text-white">
                              {m.modelId}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-400/30 text-xs font-mono uppercase">
                              {m.servingProvider}
                            </span>
                            {liveStat && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-400/30 text-xs font-mono font-semibold">
                                Active · {liveStat.requests} req
                              </span>
                            )}
                            {snapshots.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 text-xs font-medium hover:text-blue-600 dark:hover:text-blue-300 transition"
                              >
                                <GitBranch className="w-3 h-3" />
                                {snapshots.length} snapshot{snapshots.length === 1 ? "" : "s"}
                                {isExpanded ? (
                                  <ChevronDown className="w-3 h-3" />
                                ) : (
                                  <ChevronRight className="w-3 h-3" />
                                )}
                              </button>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Modalities: {m.modalities.join(", ")} · Context:{" "}
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {formatContextWindow(m.contextWindow)}
                            </span>{" "}
                            · Pricing:{" "}
                            {m.inputPricePerMillionUsd != null
                              ? `$${m.inputPricePerMillionUsd}/1M in · $${m.outputPricePerMillionUsd ?? 0}/1M out`
                              : "Unverified"}
                          </p>
                        </div>

                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => void toggleEnabled(m)}
                            className={`px-3.5 py-1.5 rounded-xl border text-xs font-semibold self-start lg:self-auto ${
                              m.enabled
                                ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                                : "bg-slate-100 dark:bg-white/[0.06] border-slate-300 dark:border-white/[0.1] text-slate-600 dark:text-slate-400"
                            }`}
                          >
                            {m.enabled ? "Enabled for Routing" : "Disabled"}
                          </button>
                        )}
                      </div>

                      {isExpanded && snapshots.length > 0 && (
                        <div className="pl-4 ml-2 border-l-2 border-slate-200 dark:border-white/[0.08] space-y-2">
                          {snapshots.map((snap) => (
                            <div
                              key={snap.entryId}
                              className="flex flex-wrap items-center justify-between gap-2 py-1 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-2 font-mono">
                                <span className="text-slate-800 dark:text-slate-200 font-medium">
                                  {snap.modelId}
                                </span>
                                <span className="text-slate-400">
                                  Ctx: {formatContextWindow(snap.contextWindow)}
                                </span>
                              </div>
                              {canWrite && (
                                <button
                                  type="button"
                                  onClick={() => void toggleEnabled(snap)}
                                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                                    snap.enabled
                                      ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                                      : "bg-slate-100 dark:bg-white/[0.06] border-slate-300 dark:border-white/[0.1] text-slate-600 dark:text-slate-400"
                                  }`}
                                >
                                  {snap.enabled ? "Enabled" : "Disabled"}
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
