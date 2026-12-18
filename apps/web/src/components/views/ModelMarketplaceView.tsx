"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Eye,
  GitBranch,
  Image as ImageIcon,
  Layers,
  Mic,
  Search,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { MarketplaceModelDetail, ModelFamily, ModelRegistryEntry } from "@/lib/types";
import {
  formatContextWindow,
  groupModelsByCanonicalAlias,
  normalizeClientModelEntry,
  parseModelSnapshot,
} from "@/lib/model-catalog";

const FAMILIES: Array<{ value: ModelFamily | ""; label: string }> = [
  { value: "", label: "All Families" },
  { value: "openai", label: "OpenAI" },
  { value: "claude", label: "Claude" },
  { value: "gemini", label: "Gemini" },
  { value: "deepseek", label: "DeepSeek" },
  { value: "grok", label: "Grok (xAI)" },
  { value: "kimi", label: "Kimi" },
  { value: "glm", label: "GLM" },
  { value: "llama", label: "Llama" },
];

type ModalityFilter = "" | "text" | "vision" | "audio" | "image" | "embedding";

const MODALITY_FILTERS: Array<{ id: ModalityFilter; label: string }> = [
  { id: "", label: "All Modalities" },
  { id: "text", label: "Chat / Text" },
  { id: "vision", label: "Vision" },
  { id: "audio", label: "Audio · TTS · STT" },
  { id: "image", label: "Image Gen" },
  { id: "embedding", label: "Embeddings" },
];

function modalityBadgeClass(mod: string): string {
  switch (mod) {
    case "vision":
      return "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-400/30";
    case "audio":
    case "tts":
    case "stt":
    case "realtime":
      return "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-400/30";
    case "image":
    case "video":
      return "bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-400/30";
    case "embedding":
      return "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-400/30";
    default:
      return "bg-slate-100 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.08]";
  }
}

export function ModelMarketplaceView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [rawModels, setRawModels] = useState<ModelRegistryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState<ModelFamily | "">("");
  const [modalityFilter, setModalityFilter] = useState<ModalityFilter>("");
  const [toolsOnly, setToolsOnly] = useState(false);
  const [visionOnly, setVisionOnly] = useState(false);
  const [reasoningOnly, setReasoningOnly] = useState(false);
  const [groupSnapshots, setGroupSnapshots] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [detail, setDetail] = useState<MarketplaceModelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!activeTenantId) return;
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      // Fetch full authorized tenant catalog so normalized client-side modality/capability
      // filters and snapshot grouping stay 100% accurate and responsive.
      const items = await gatewayApi.searchMarketplace(token, activeTenantId, {});
      setRawModels(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load marketplace.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  const normalizedModels = useMemo(
    () => rawModels.map((m) => normalizeClientModelEntry(m)),
    [rawModels]
  );

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return normalizedModels.filter((m) => {
      if (family && m.modelFamily !== family) return false;
      if (toolsOnly && !m.supportsTools) return false;
      if (visionOnly && !m.supportsVision) return false;
      if (reasoningOnly && !m.supportsReasoning) return false;

      if (modalityFilter === "text" && !m.modalities.includes("text")) return false;
      if (modalityFilter === "vision" && !(m.supportsVision || m.modalities.includes("vision")))
        return false;
      if (
        modalityFilter === "audio" &&
        !(
          m.supportsAudio ||
          m.modalities.some((mod) => ["audio", "tts", "stt", "realtime"].includes(mod))
        )
      ) {
        return false;
      }
      if (
        modalityFilter === "image" &&
        !(m.modalities.includes("image") || m.modalities.includes("image_generation"))
      ) {
        return false;
      }
      if (
        modalityFilter === "embedding" &&
        !(m.supportsEmbeddings || m.modalities.includes("embedding"))
      ) {
        return false;
      }

      if (q) {
        const hay = `${m.modelId} ${m.displayName} ${m.servingProvider} ${m.modelFamily} ${m.modalities.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [normalizedModels, search, family, modalityFilter, toolsOnly, visionOnly, reasoningOnly]);

  const canonicalGroups = useMemo(
    () => groupModelsByCanonicalAlias(filteredModels),
    [filteredModels]
  );

  const groupedSnapshotCount = useMemo(
    () => canonicalGroups.reduce((acc, g) => acc + g.snapshots.length, 0),
    [canonicalGroups]
  );

  const normalizedDetail = useMemo(() => {
    if (!detail) return null;
    return {
      ...detail,
      model: normalizeClientModelEntry(detail.model),
    };
  }, [detail]);

  const detailSiblingVersions = useMemo(() => {
    if (!normalizedDetail) return [];
    const { canonicalBase } = parseModelSnapshot(normalizedDetail.model.modelId);
    const prov = normalizedDetail.model.servingProvider.toLowerCase();
    return normalizedModels
      .filter(
        (m) =>
          m.servingProvider.toLowerCase() === prov &&
          parseModelSnapshot(m.modelId).canonicalBase.toLowerCase() === canonicalBase.toLowerCase()
      )
      .sort((a, b) => {
        const sa = parseModelSnapshot(a.modelId);
        const sb = parseModelSnapshot(b.modelId);
        if (!sa.isSnapshot && sb.isSnapshot) return -1;
        if (sa.isSnapshot && !sb.isSnapshot) return 1;
        return (sb.snapshotTag ?? "").localeCompare(sa.snapshotTag ?? "");
      });
  }, [normalizedDetail, normalizedModels]);

  async function openDetail(entryId: string) {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      setDetail(await gatewayApi.getMarketplaceDetail(token, activeTenantId, entryId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load model details.");
    }
  }

  function toggleGroupExpand(groupKey: string) {
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  }

  return (
    <div className="max-w-[1520px] mx-auto space-y-6 pb-10">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-[30px] sm:text-[34px] font-semibold tracking-tight text-slate-950 dark:text-white leading-tight">
            Model Marketplace
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Discover authorized models across your connected providers with verified context
            windows, accurate modalities, documented pricing, and grouped dated snapshots.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] text-slate-600 dark:text-slate-300 tabular-nums">
            <strong className="font-semibold text-slate-900 dark:text-white">
              {groupSnapshots ? canonicalGroups.length : filteredModels.length}
            </strong>{" "}
            {groupSnapshots ? "canonical models" : "models"}
            {groupSnapshots && groupedSnapshotCount > 0 && (
              <span className="text-slate-400"> · {groupedSnapshotCount} snapshots grouped</span>
            )}
          </span>

          <button
            type="button"
            onClick={() => setGroupSnapshots((g) => !g)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
              groupSnapshots
                ? "bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-400/35 text-blue-700 dark:text-blue-300"
                : "bg-white dark:bg-[#0D121F] border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300"
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            {groupSnapshots ? "Snapshots Grouped" : "Show All Snapshots"}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25 text-red-700 dark:text-red-300 text-sm">
          {error}
        </div>
      )}

      {/* Search, Family & Modality Filters */}
      <div className="p-4 sm:p-5 rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] space-y-3.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search models (gpt-6, gpt-5.4, gpt-4o, claude, gemini, deepseek, tts, whisper, image)..."
              className="w-full h-10 pl-9 pr-3 rounded-lg bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.1] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            />
          </div>
          {(search || family || modalityFilter || toolsOnly || visionOnly || reasoningOnly) && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFamily("");
                setModalityFilter("");
                setToolsOnly(false);
                setVisionOnly(false);
                setReasoningOnly(false);
              }}
              className="px-3.5 h-10 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.05]"
            >
              Reset Filters
            </button>
          )}
        </div>

        {/* Modality & Family Row */}
        <div className="flex flex-wrap items-center gap-2">
          {MODALITY_FILTERS.map((mf) => (
            <button
              key={mf.id || "all-mod"}
              type="button"
              onClick={() => setModalityFilter(mf.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                modalityFilter === mf.id
                  ? "bg-blue-600 border-blue-600 text-white"
                  : "bg-slate-50 dark:bg-white/[0.03] border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
              }`}
            >
              {mf.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-white/[0.06]">
          <div className="flex flex-wrap items-center gap-1.5">
            {FAMILIES.map((f) => (
              <button
                key={f.value || "all"}
                type="button"
                onClick={() => setFamily(f.value)}
                className={`px-2.5 py-1 rounded-full font-mono text-[11px] uppercase border transition-colors ${
                  family === f.value
                    ? "bg-blue-50 dark:bg-blue-500/15 border-blue-300 dark:border-blue-400/40 text-blue-700 dark:text-blue-300 font-semibold"
                    : "bg-white dark:bg-white/[0.02] border-slate-200 dark:border-white/[0.08] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:ml-auto text-xs text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={toolsOnly}
                onChange={(e) => setToolsOnly(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <Wrench className="w-3.5 h-3.5 text-slate-400" />
              Tools
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={visionOnly}
                onChange={(e) => setVisionOnly(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <Eye className="w-3.5 h-3.5 text-slate-400" />
              Vision
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={reasoningOnly}
                onChange={(e) => setReasoningOnly(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <Sparkles className="w-3.5 h-3.5 text-slate-400" />
              Reasoning
            </label>
          </div>
        </div>
      </div>

      {/* Main Grid + Detail Panel */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 grid sm:grid-cols-2 gap-3.5 content-start">
          {loading ? (
            Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-36 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-4 animate-pulse"
              >
                <div className="h-4 w-36 rounded bg-slate-200 dark:bg-white/[0.08]" />
                <div className="h-3 w-48 rounded bg-slate-100 dark:bg-white/[0.05] mt-3" />
                <div className="h-6 w-28 rounded bg-slate-100 dark:bg-white/[0.05] mt-4" />
              </div>
            ))
          ) : (groupSnapshots ? canonicalGroups.length : filteredModels.length) === 0 ? (
            <div className="sm:col-span-2 p-8 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] text-center">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                No matching models found
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Try clearing a modality or family filter, or connect additional providers (Claude,
                Gemini, DeepSeek) in Providers.
              </p>
            </div>
          ) : groupSnapshots ? (
            canonicalGroups.map((group) => {
              const m = group.primary;
              const isSelected =
                normalizedDetail?.model.entryId === m.entryId ||
                group.snapshots.some((s) => s.entryId === normalizedDetail?.model.entryId);
              const isExpanded = Boolean(expandedGroups[group.groupKey]);

              return (
                <div
                  key={group.groupKey}
                  className={`rounded-xl border transition-colors bg-white dark:bg-[#0D121F] flex flex-col justify-between ${
                    isSelected
                      ? "border-blue-500 ring-1 ring-blue-500/25"
                      : "border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void openDetail(m.entryId)}
                    className="w-full text-left p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-mono font-semibold text-slate-950 dark:text-white break-all">
                          {m.modelId}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 tabular-nums">
                          {m.servingProvider} · Ctx:{" "}
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {formatContextWindow(m.contextWindow)}
                          </span>
                          {m.inputPricePerMillionUsd != null && (
                            <span>
                              {" "}
                              · ${m.inputPricePerMillionUsd} / ${m.outputPricePerMillionUsd ?? 0} per
                              1M
                            </span>
                          )}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 font-mono text-[10px] uppercase shrink-0">
                        {m.modelFamily}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {m.modalities.map((mod) => (
                        <span
                          key={mod}
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${modalityBadgeClass(
                            mod
                          )}`}
                        >
                          {mod}
                        </span>
                      ))}
                      {m.supportsTools && (
                        <span className="px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-400/25 bg-indigo-50 dark:bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium">
                          tools
                        </span>
                      )}
                      {m.supportsReasoning && (
                        <span className="px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-400/25 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300 text-[11px] font-medium">
                          reasoning
                        </span>
                      )}
                    </div>
                  </button>

                  {group.snapshots.length > 0 && (
                    <div className="border-t border-slate-100 dark:border-white/[0.06] px-4 py-2 bg-slate-50/70 dark:bg-white/[0.015] rounded-b-xl">
                      <button
                        type="button"
                        onClick={() => toggleGroupExpand(group.groupKey)}
                        className="w-full flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <GitBranch className="w-3.5 h-3.5 text-slate-400" />
                          {group.snapshots.length} dated snapshot
                          {group.snapshots.length === 1 ? "" : "s"}
                        </span>
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {isExpanded && (
                        <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-white/[0.06] space-y-1">
                          {group.snapshots.map((snap) => {
                            const { snapshotTag } = parseModelSnapshot(snap.modelId);
                            const snapSelected = normalizedDetail?.model.entryId === snap.entryId;
                            return (
                              <button
                                key={snap.entryId}
                                type="button"
                                onClick={() => void openDetail(snap.entryId)}
                                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-mono transition-colors ${
                                  snapSelected
                                    ? "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold"
                                    : "text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/[0.05]"
                                }`}
                              >
                                <span className="truncate">{snap.modelId}</span>
                                <span className="text-[11px] text-slate-400 shrink-0">
                                  {snapshotTag ?? "variant"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            filteredModels.map((m) => (
              <button
                key={m.entryId}
                type="button"
                onClick={() => void openDetail(m.entryId)}
                className={`text-left p-4 rounded-xl border transition-colors bg-white dark:bg-[#0D121F] space-y-2.5 ${
                  normalizedDetail?.model.entryId === m.entryId
                    ? "border-blue-500 ring-1 ring-blue-500/25"
                    : "border-slate-200/90 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/[0.16]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-mono font-semibold text-slate-950 dark:text-white break-all">
                    {m.modelId}
                  </p>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 font-mono text-[10px] uppercase shrink-0">
                    {m.modelFamily}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {m.servingProvider} · Ctx: {formatContextWindow(m.contextWindow)}
                  {m.inputPricePerMillionUsd != null && (
                    <span>
                      {" "}
                      · ${m.inputPricePerMillionUsd} / ${m.outputPricePerMillionUsd ?? 0} per 1M
                    </span>
                  )}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {m.modalities.map((mod) => (
                    <span
                      key={mod}
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${modalityBadgeClass(
                        mod
                      )}`}
                    >
                      {mod}
                    </span>
                  ))}
                  {m.supportsTools && (
                    <span className="px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-400/25 bg-indigo-50 dark:bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium">
                      tools
                    </span>
                  )}
                  {m.supportsReasoning && (
                    <span className="px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-400/25 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300 text-[11px] font-medium">
                      reasoning
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Enriched Model Intelligence Detail Sidebar */}
        <aside className="lg:col-span-4 rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-5 space-y-4 lg:sticky lg:top-6">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-950 dark:text-white">
              Model Intelligence Detail
            </h2>
          </div>

          {!normalizedDetail ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              Select any model card (or dated snapshot inside a card) to inspect verified context
              windows, capability tags, documented pricing, live telemetry, and evaluation history.
            </p>
          ) : (
            <div className="space-y-4 text-sm">
              <div>
                <p className="font-mono text-base font-semibold text-slate-950 dark:text-white break-all">
                  {normalizedDetail.model.modelId}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-1">
                  Family: {normalizedDetail.model.modelFamily} · Serving Host:{" "}
                  {normalizedDetail.model.servingProvider}
                </p>
                <p className="text-xs text-slate-400 font-mono break-all mt-0.5">
                  {normalizedDetail.model.endpointUrl}
                </p>
              </div>

              {/* Context & Capabilities */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.06] space-y-2">
                <p className="text-[11px] uppercase font-mono font-semibold text-slate-500 dark:text-slate-400">
                  Context Window &amp; Capabilities
                </p>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Context Window</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {normalizedDetail.model.contextWindow
                        ? `${formatContextWindow(normalizedDetail.model.contextWindow)} (${normalizedDetail.model.contextWindow.toLocaleString()})`
                        : "Unknown"}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Max Output</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {normalizedDetail.model.maxOutputTokens
                        ? formatContextWindow(normalizedDetail.model.maxOutputTokens)
                        : "Provider default"}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {normalizedDetail.model.modalities.map((mod) => (
                    <span
                      key={mod}
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${modalityBadgeClass(
                        mod
                      )}`}
                    >
                      {mod}
                    </span>
                  ))}
                  {normalizedDetail.model.supportsTools && (
                    <span className="px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-400/25 bg-indigo-50 dark:bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium">
                      tools
                    </span>
                  )}
                  {normalizedDetail.model.supportsReasoning && (
                    <span className="px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-400/25 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300 text-[11px] font-medium">
                      reasoning
                    </span>
                  )}
                </div>
              </div>

              {/* Pricing */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.06] space-y-1">
                <p className="text-[11px] uppercase font-mono font-semibold text-slate-500 dark:text-slate-400">
                  Documented Pricing
                </p>
                <p className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
                  Input:{" "}
                  {normalizedDetail.model.inputPricePerMillionUsd != null
                    ? `$${normalizedDetail.model.inputPricePerMillionUsd}/1M`
                    : "Unverified"}
                  {" · "}Output:{" "}
                  {normalizedDetail.model.outputPricePerMillionUsd != null
                    ? `$${normalizedDetail.model.outputPricePerMillionUsd}/1M`
                    : "Unverified"}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Provenance: {normalizedDetail.model.pricingProvenance.replace(/_/g, " ")}
                </p>
              </div>

              {/* Live Telemetry */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.06] space-y-1">
                <p className="text-[11px] uppercase font-mono font-semibold text-slate-500 dark:text-slate-400">
                  Real Observed Telemetry
                </p>
                {normalizedDetail.telemetry ? (
                  <p className="text-xs text-slate-800 dark:text-slate-200 font-mono">
                    {normalizedDetail.telemetry.sampleCount} runs ·{" "}
                    {normalizedDetail.telemetry.avgLatencyMs} ms avg ·{" "}
                    {normalizedDetail.telemetry.avgTps != null
                      ? `${normalizedDetail.telemetry.avgTps} tok/s`
                      : "—"}{" "}
                    · {(normalizedDetail.telemetry.successRate * 100).toFixed(1)}% ok
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No live executions recorded for this exact model ID yet.
                  </p>
                )}
              </div>

              {/* Evaluation History */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.06] space-y-1">
                <p className="text-[11px] uppercase font-mono font-semibold text-slate-500 dark:text-slate-400">
                  Evaluation History
                </p>
                {normalizedDetail.evalRunsCount > 0 ? (
                  <p className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                    {normalizedDetail.evalRunsCount} eval runs · avg score{" "}
                    {((normalizedDetail.avgEvalScore ?? 0) * 100).toFixed(1)}%
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Run benchmarks in Compare Models or Evaluations to record scored runs.
                  </p>
                )}
              </div>

              {/* Available Snapshots */}
              {detailSiblingVersions.length > 1 && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.06] space-y-2">
                  <p className="text-[11px] uppercase font-mono font-semibold text-slate-500 dark:text-slate-400">
                    Available Versions ({detailSiblingVersions.length})
                  </p>
                  <div className="space-y-1">
                    {detailSiblingVersions.map((ver) => {
                      const active = ver.entryId === normalizedDetail.model.entryId;
                      const { isSnapshot } = parseModelSnapshot(ver.modelId);
                      return (
                        <button
                          key={ver.entryId}
                          type="button"
                          onClick={() => void openDetail(ver.entryId)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-mono transition-colors ${
                            active
                              ? "bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold"
                              : "text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/[0.05]"
                          }`}
                        >
                          <span className="truncate">{ver.modelId}</span>
                          <span className="text-[10px] uppercase text-slate-400 shrink-0">
                            {isSnapshot ? "snapshot" : "canonical"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
