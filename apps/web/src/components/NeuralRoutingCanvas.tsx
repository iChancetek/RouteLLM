"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Box,
  Cpu,
  Layers,
  Play,
  Sparkles,
  TrendingDown,
  Zap,
} from "lucide-react";
import { useTheme } from "@/context/ThemeContext";
import {
  GatewayActiveModelMetric,
  LiveModelSelectionEvent,
  getVibrantGatewayColor,
} from "@/lib/gateway-operations";
import {
  formatCompactDateTimeStamp,
  formatUsdCost,
  getProviderPalette,
} from "@/lib/live-telemetry";
import { ProviderConnectionRecord } from "@/lib/types";

export interface TopologyNodeSelection {
  kind: "ingress" | "stage" | "provider";
  id: string;
  label: string;
}

export interface NeuralRoutingCanvasProps {
  compact?: boolean;
  activeMode?: "auto" | "direct" | "compare";
  activeProvidersCount?: number;
  availableModelsCount?: number;
  activeModelsCount?: number;
  connectedProviders?: ProviderConnectionRecord[];
  providerRequestCounts?: Record<string, number>;
  workloadCounts?: {
    appsCopilots?: number;
    agentsPipelines?: number;
    voiceTtsStt?: number;
    apiMcp?: number;
  };
  activePipelineStage?: 1 | 2 | 3 | 4 | null;
  liveStreaming?: boolean;
  latestDecision?: LiveModelSelectionEvent | null;
  activeModels?: GatewayActiveModelMetric[];
  cumulativeSavedUsd?: number;
  cumulativeSavingsPct?: number | null;
  onInspectLatestDecision?: (event: LiveModelSelectionEvent) => void;
  onInspectActiveModel?: (model: GatewayActiveModelMetric) => void;
  onNodeSelect?: (node: TopologyNodeSelection) => void;
}

type CameraMode = "3d_tilt" | "iso_3d" | "flat_2d";

const FALLBACK_PREVIEW_PROVIDERS = [
  { id: "openai", label: "OpenAI", sub: "GPT-5 · GPT-4.1 · Realtime", modelsPreview: ["gpt-5-mini", "gpt-4o-mini"] },
  { id: "anthropic", label: "Anthropic Claude", sub: "Claude 4 Sonnet · Haiku", modelsPreview: ["claude-sonnet-4"] },
  { id: "gemini", label: "Google Gemini", sub: "Gemini 2.5 Pro · Flash", modelsPreview: ["gemini-2.5-flash"] },
];

const PIPELINE_STAGES = [
  {
    stage: 1 as const,
    id: "stage-1",
    label: "1 · Auth & Security",
    detail: "Virtual keys (rllm_live_*), Firebase JWT, tenant isolation, RPM & budget guards",
    color: "#2563eb",
    glow: "#60a5fa",
    depth: "#1e3a8a",
    y: 122,
  },
  {
    stage: 2 as const,
    id: "stage-2",
    label: "2 · Input Analysis",
    detail: "Zero-LLM intent classification, complexity tier, modalities & PII sensitivity scan",
    color: "#f59e0b",
    glow: "#fbbf24",
    depth: "#92400e",
    y: 176,
  },
  {
    stage: 3 as const,
    id: "stage-3",
    label: "3 · Model Selection",
    detail: "Multi-factor scoring (quality, cost, latency, reliability), policies & savings optimization",
    color: "#10b981",
    glow: "#34d399",
    depth: "#065f46",
    y: 230,
  },
  {
    stage: 4 as const,
    id: "stage-4",
    label: "4 · Dispatch & OTel",
    detail: "Weighted load balancing, API normalization, circuit breakers, failover & OTel spans",
    color: "#7c3aed",
    glow: "#a78bfa",
    depth: "#4c1d95",
    y: 284,
  },
];

/**
 * Dynamic Interactive 3D Neural Routing Pipeline:
 * - Real CSS 3D perspective stage with smooth cursor parallax tilt, Iso 3D & 2D modes
 * - Floating holographic floor grid + volumetric ambient backlights + orbital energy rings
 * - 3D extruded glass cards with cast ground shadows, specular rims & hover lift
 * - Luminous fiber-optic conduits with glowing photon orbs traveling along cubic bezier curves
 * - 100% live authoritative telemetry (active providers, live models, verified savings)
 */
export function NeuralRoutingCanvas({
  compact = false,
  activeMode = "auto",
  activeProvidersCount,
  availableModelsCount,
  activeModelsCount,
  connectedProviders,
  providerRequestCounts,
  workloadCounts,
  activePipelineStage = null,
  liveStreaming = true,
  latestDecision = null,
  activeModels = [],
  cumulativeSavedUsd,
  cumulativeSavingsPct,
  onInspectLatestDecision,
  onInspectActiveModel,
  onNodeSelect,
}: NeuralRoutingCanvasProps) {
  const { isLight } = useTheme();
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [cameraMode, setCameraMode] = useState<CameraMode>("3d_tilt");
  const [tilt, setTilt] = useState<{ rx: number; ry: number; gx: number; gy: number }>({
    rx: 3.5,
    ry: -2.2,
    gx: 50,
    gy: 35,
  });
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [autoSweepStage, setAutoSweepStage] = useState<1 | 2 | 3 | 4>(1);
  const [pulseWaveStage, setPulseWaveStage] = useState<1 | 2 | 3 | 4 | null>(null);
  const [flowActive, setFlowActive] = useState(true);

  const isFlowRunning = liveStreaming && flowActive;

  // Hydration-safe live stage scanner sweep
  useEffect(() => {
    if (!isFlowRunning || activePipelineStage != null || pulseWaveStage != null) return;
    const id = window.setInterval(() => {
      setAutoSweepStage((prev) => ((prev % 4) + 1) as 1 | 2 | 3 | 4);
    }, 1850);
    return () => window.clearInterval(id);
  }, [isFlowRunning, activePipelineStage, pulseWaveStage]);

  // Interactive "Pulse Trace" energy wave sweeping Stage 1 -> 2 -> 3 -> 4
  const triggerTracePulse = useCallback(() => {
    setPulseWaveStage(1);
    window.setTimeout(() => setPulseWaveStage(2), 420);
    window.setTimeout(() => setPulseWaveStage(3), 840);
    window.setTimeout(() => setPulseWaveStage(4), 1260);
    window.setTimeout(() => setPulseWaveStage(null), 1850);
  }, []);

  const highlightedStage: 1 | 2 | 3 | 4 | null =
    pulseWaveStage ??
    activePipelineStage ??
    (hoveredKey?.startsWith("st:stage-")
      ? (Number(hoveredKey.replace("st:stage-", "")) as 1 | 2 | 3 | 4)
      : isFlowRunning
        ? autoSweepStage
        : null);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (cameraMode !== "3d_tilt" || !stageRef.current) return;
      const rect = stageRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = (e.clientX - rect.left) / rect.width; // 0..1
      const ny = (e.clientY - rect.top) / rect.height; // 0..1
      const ry = Number(((nx - 0.5) * 10.5).toFixed(2)); // -5.25..5.25 deg
      const rx = Number(((0.5 - ny) * 8.5).toFixed(2)); // -4.25..4.25 deg
      setTilt({
        rx,
        ry,
        gx: Math.round(nx * 100),
        gy: Math.round(ny * 100),
      });
    },
    [cameraMode]
  );

  const handlePointerLeave = useCallback(() => {
    setHoveredKey(null);
    if (cameraMode === "3d_tilt") {
      setTilt({ rx: 3.5, ry: -2.2, gx: 50, gy: 35 });
    }
  }, [cameraMode]);

  const stageTransform = useMemo(() => {
    if (cameraMode === "flat_2d") {
      return "rotateX(0deg) rotateY(0deg) translateZ(0px)";
    }
    if (cameraMode === "iso_3d") {
      return "rotateX(11deg) rotateY(-5.5deg) translateZ(10px)";
    }
    return `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateZ(6px)`;
  }, [cameraMode, tilt.rx, tilt.ry]);

  const ingressNodes = useMemo(
    () => [
      {
        id: "copilot",
        label: "Platforms & Copilots",
        sub:
          workloadCounts?.appsCopilots != null
            ? `${workloadCounts.appsCopilots} active · OpenAI SDK`
            : "Connected Apps & Copilots",
        detail: "Production apps, SaaS copilots & OpenAI-compatible SDK clients hitting /v1.",
        y: 26,
        color: "#2563eb",
        glow: "#60a5fa",
        depth: "#1e3a8a",
      },
      {
        id: "agent",
        label: "Agents & Agentic",
        sub:
          workloadCounts?.agentsPipelines != null
            ? `${workloadCounts.agentsPipelines} agents & pipelines`
            : "Autonomous & HITL Runs",
        detail: "Multi-step reasoning agents, orchestration pipelines & tool-calling loops.",
        y: 122,
        color: "#f43f5e",
        glow: "#fb7185",
        depth: "#9f1239",
      },
      {
        id: "voice",
        label: "Voice · TTS · STT",
        sub:
          workloadCounts?.voiceTtsStt != null
            ? `${workloadCounts.voiceTtsStt} voice/audio routes`
            : "WebRTC · Speech · Whisper",
        detail: "Low-latency speech-to-speech WebRTC, real-time transcription & neural TTS.",
        y: 218,
        color: "#f59e0b",
        glow: "#fbbf24",
        depth: "#92400e",
      },
      {
        id: "multimodal_mcp",
        label: "Gateway · Vision · MCP",
        sub:
          workloadCounts?.apiMcp != null
            ? `${workloadCounts.apiMcp} vision & MCP tools`
            : "/v1/chat · /v1/responses",
        detail: "Unified Chat, Responses, Embeddings, Vision & MCP tool invocation fabric.",
        y: 314,
        color: "#06b6d4",
        glow: "#22d3ee",
        depth: "#0e7490",
      },
    ],
    [workloadCounts]
  );

  // Deduplicate active connected providers & attach their real-time active model chips
  const targetNodes = useMemo(() => {
    const connected = (connectedProviders ?? []).filter((p) => p.enabled);
    const modelsByProvider = new Map<string, string[]>();
    for (const m of activeModels) {
      const list = modelsByProvider.get(m.servingProvider) ?? [];
      if (!list.includes(m.modelId)) list.push(m.modelId);
      modelsByProvider.set(m.servingProvider, list);
    }

    const grouped = new Map<
      string,
      {
        id: string;
        label: string;
        healthyCount: number;
        totalCount: number;
        models: number;
        reqs: number;
        avgLatencyMs: number | null;
      }
    >();

    for (const conn of connected) {
      const key = conn.servingProvider;
      const cur = grouped.get(key) ?? {
        id: key,
        label: getProviderPalette(key).label,
        healthyCount: 0,
        totalCount: 0,
        models: 0,
        reqs: providerRequestCounts?.[key] ?? 0,
        avgLatencyMs: conn.lastLatencyMs ?? null,
      };
      cur.totalCount += 1;
      if (conn.healthStatus === "healthy") cur.healthyCount += 1;
      cur.models = Math.max(cur.models, conn.discoveredModelsCount);
      if (conn.healthStatus === "healthy" && conn.lastLatencyMs != null) {
        cur.avgLatencyMs = Math.round(conn.lastLatencyMs);
      }
      grouped.set(key, cur);
    }

    const activeEntries = Array.from(grouped.values()).sort(
      (a, b) => b.reqs - a.reqs || b.healthyCount - a.healthyCount || b.models - a.models
    );

    const rows =
      activeEntries.length > 0
        ? activeEntries.slice(0, 5).map((e, idx) => {
            const pal = getVibrantGatewayColor(idx);
            const statusText = e.healthyCount > 0 ? "healthy" : "key check";
            const liveProvModels = modelsByProvider.get(e.id) ?? [];
            return {
              id: e.id,
              label: e.label,
              sub: `${e.reqs.toLocaleString()} req · ${e.models} catalog · ${statusText}`,
              detail: `${e.healthyCount}/${e.totalCount} healthy hub(s)${
                e.avgLatencyMs != null ? ` · ${e.avgLatencyMs} ms ping` : ""
              }${liveProvModels.length > 0 ? ` · Live: ${liveProvModels.slice(0, 3).join(", ")}` : ""}`,
              color: pal.hex,
              glow: pal.to,
              depth: pal.depth,
              connected: true,
              healthy: e.healthyCount > 0,
              reqs: e.reqs,
              liveModels: liveProvModels.slice(0, 3),
            };
          })
        : FALLBACK_PREVIEW_PROVIDERS.map((f, idx) => {
            const pal = getVibrantGatewayColor(idx);
            return {
              id: f.id,
              label: f.label,
              sub: f.sub,
              detail: "Connect BYOK credentials in Providers to route live production traffic.",
              color: pal.hex,
              glow: pal.to,
              depth: pal.depth,
              connected: false,
              healthy: true,
              reqs: 0,
              liveModels: f.modelsPreview,
            };
          });

    const isSpacious = rows.length <= 2;
    const cardHeight = isSpacious ? 116 : rows.length === 3 ? 88 : 70;
    const spacing =
      rows.length <= 1
        ? 0
        : Math.min(isSpacious ? 148 : 114, Math.floor(294 / (rows.length - 1)));
    const centerY = 212;
    const startY =
      rows.length <= 1
        ? centerY
        : Math.round(centerY - ((rows.length - 1) * spacing) / 2);

    return rows.map((row, idx) => ({
      ...row,
      y: startY + idx * spacing,
      cardHeight,
    }));
  }, [connectedProviders, providerRequestCounts, activeModels]);

  // Contextual hover insight readout
  const hoveredInsight = useMemo(() => {
    if (!hoveredKey) return null;
    if (hoveredKey.startsWith("in:")) {
      const id = hoveredKey.slice(3);
      const node = ingressNodes.find((n) => n.id === id);
      if (node) return { title: node.label, body: node.detail, color: node.color };
    }
    if (hoveredKey.startsWith("st:")) {
      const id = hoveredKey.slice(3);
      const st = PIPELINE_STAGES.find((s) => s.id === id);
      if (st) return { title: st.label, body: st.detail, color: st.color };
    }
    if (hoveredKey.startsWith("out:")) {
      const id = hoveredKey.slice(4);
      const tn = targetNodes.find((t) => t.id === id);
      if (tn) return { title: tn.label, body: tn.detail, color: tn.color };
    }
    return null;
  }, [hoveredKey, ingressNodes, targetNodes]);

  // Theme-calibrated HIGH-CONTRAST 3D surface palette (Crisp Daylight Studio vs Volumetric Obsidian Dark)
  const cardTopFill = isLight ? "#ffffff" : "rgba(13,20,38,0.96)";
  const cardStroke = isLight ? "rgba(15,23,42,0.28)" : "rgba(148,163,184,0.34)";
  const titleFill = isLight ? "#020617" : "#f8fafc";
  const subFill = isLight ? "#334155" : "#cbd5e1";
  const trackStroke = isLight ? "rgba(15,23,42,0.22)" : "rgba(148,163,184,0.24)";
  const coreChassisBg = isLight ? "#ffffff" : "rgba(8,13,26,0.97)";
  const coreBladeBg = isLight ? "#f1f5f9" : "rgba(255,255,255,0.065)";
  const coreBladeStroke = isLight ? "rgba(15,23,42,0.22)" : "rgba(255,255,255,0.16)";
  const chipBg = isLight ? "#dbeafe" : "rgba(56,189,248,0.18)";
  const chipStroke = isLight ? "#3b82f6" : "rgba(56,189,248,0.45)";
  const chipText = isLight ? "#1e3a8a" : "#bae6fd";

  const modeBadgeLabel =
    activeMode === "auto"
      ? "AUTO · INTELLIGENT ROUTER"
      : activeMode === "direct"
        ? "DIRECT · PINNED ROUTE"
        : "COMPARE · PARALLEL EVAL";

  return (
    <div
      className="relative rounded-3xl overflow-hidden p-5 sm:p-6 h-full flex flex-col justify-between bg-gradient-to-br from-slate-200/95 via-slate-100 to-blue-100/90 dark:from-[#070D1D] dark:via-[#0A1328] dark:to-[#060B18] border border-slate-300 dark:border-cyan-400/35 shadow-xl shadow-slate-900/10 dark:shadow-black/60"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      {/* Volumetric Ambient Aurora Backlights */}
      <div className="pointer-events-none absolute -top-28 left-1/4 w-[420px] h-[240px] rounded-full bg-gradient-to-r from-blue-500/20 via-violet-500/15 to-cyan-400/20 blur-3xl pipeline-aura-pulse" />
      <div className="pointer-events-none absolute -bottom-24 right-1/4 w-[380px] h-[220px] rounded-full bg-gradient-to-r from-emerald-500/15 via-amber-400/15 to-rose-500/15 blur-3xl pipeline-aura-pulse" />

      {/* Recessed 3D Spatial Perspective Floor Grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-44 pipeline-3d-floor opacity-90"
      />

      {/* Interactive Pointer Specular Light Glare (3D Tilt mode) */}
      {cameraMode === "3d_tilt" && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            background: `radial-gradient(480px circle at ${tilt.gx}% ${tilt.gy}%, ${
              isLight ? "rgba(37,99,235,0.09)" : "rgba(56,189,248,0.12)"
            }, transparent 62%)`,
          }}
        />
      )}

      {/* Top Control Header — High-Contrast Bar */}
      <div className="relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-3 mb-3 p-3 rounded-2xl bg-white/95 dark:bg-slate-950/75 border border-slate-300/90 dark:border-white/15 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="relative flex h-3 w-3 shrink-0">
            {isFlowRunning && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            )}
            <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-600 dark:bg-emerald-400 shadow-[0_0_10px_rgba(16,185,129,0.85)]" />
          </span>
          <span className="text-[13px] font-mono uppercase tracking-[0.14em] text-slate-950 dark:text-cyan-200 font-extrabold">
            Live Routing Pipeline · {activeMode.toUpperCase()} MODE
          </span>

          {/* Active Live Pills — WCAG AAA High-Contrast Badges */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            {activeProvidersCount !== undefined && (
              <button
                type="button"
                onClick={() =>
                  onNodeSelect?.({ kind: "provider", id: "all", label: "Active Providers" })
                }
                className="keep-white px-3 py-1 rounded-full bg-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 border border-blue-700 dark:border-blue-400/60 text-white font-bold shadow-sm shadow-blue-600/25 hover:scale-[1.03] transition cursor-pointer"
              >
                {activeProvidersCount} active provider{activeProvidersCount === 1 ? "" : "s"}
              </button>
            )}
            {activeModelsCount !== undefined ? (
              <button
                type="button"
                onClick={() => onNodeSelect?.({ kind: "ingress", id: "llm", label: "Active Models" })}
                className="keep-white px-3 py-1 rounded-full bg-violet-600 hover:bg-violet-700 dark:bg-violet-600 dark:hover:bg-violet-500 border border-violet-700 dark:border-violet-400/60 text-white font-bold shadow-sm shadow-violet-600/25 hover:scale-[1.03] transition cursor-pointer"
              >
                {activeModelsCount} active model{activeModelsCount === 1 ? "" : "s"}
                {activeModelsCount === 0 && availableModelsCount ? ` · ${availableModelsCount} ready` : ""}
              </button>
            ) : (
              availableModelsCount !== undefined && (
                <button
                  type="button"
                  onClick={() =>
                    onNodeSelect?.({ kind: "ingress", id: "llm", label: "Configured Models" })
                  }
                  className="keep-white px-3 py-1 rounded-full bg-amber-600 hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500 border border-amber-700 dark:border-amber-400/60 text-white font-bold shadow-sm hover:scale-[1.03] transition cursor-pointer"
                >
                  {availableModelsCount} configured
                </button>
              )
            )}
            {cumulativeSavedUsd != null && cumulativeSavedUsd > 0 && (
              <button
                type="button"
                onClick={() =>
                  latestDecision && onInspectLatestDecision
                    ? onInspectLatestDecision(latestDecision)
                    : onNodeSelect?.({ kind: "stage", id: "stage-3", label: "3 · Model Selection" })
                }
                className="keep-white px-3 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500 border border-emerald-700 dark:border-emerald-400/60 text-white font-bold inline-flex items-center gap-1 shadow-sm shadow-emerald-600/25 hover:scale-[1.03] transition cursor-pointer"
              >
                <TrendingDown className="w-3.5 h-3.5" />
                {cumulativeSavingsPct != null ? `-${cumulativeSavingsPct}%` : formatUsdCost(cumulativeSavedUsd)}{" "}
                saved
              </button>
            )}
          </div>
        </div>

        {/* Interactive 3D Camera & Trace Pulse Controls */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
          <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-200/90 dark:bg-slate-900 border border-slate-300 dark:border-white/15">
            {(
              [
                { id: "3d_tilt", label: "3D Tilt" },
                { id: "iso_3d", label: "Iso 3D" },
                { id: "flat_2d", label: "2D" },
              ] as const
            ).map((cam) => (
              <button
                key={cam.id}
                type="button"
                onClick={() => setCameraMode(cam.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer inline-flex items-center gap-1 ${
                  cameraMode === cam.id
                    ? "keep-white bg-gradient-to-r from-blue-600 to-violet-600 text-white shadow-sm"
                    : "text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white"
                }`}
              >
                {cam.id === "3d_tilt" && <Box className="w-3 h-3" />}
                {cam.id === "iso_3d" && <Layers className="w-3 h-3" />}
                {cam.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={triggerTracePulse}
            className="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 hover:brightness-110 keep-white text-white font-semibold inline-flex items-center gap-1 shadow-sm transition cursor-pointer"
            title="Animate a real-time 4-stage packet pulse across the 3D routing pipeline"
          >
            <Zap className="w-3 h-3" />
            Pulse Trace
          </button>

          <button
            type="button"
            onClick={() => setFlowActive((v) => !v)}
            className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-white/20 text-slate-900 dark:text-slate-100 font-semibold inline-flex items-center gap-1 transition cursor-pointer"
            title={flowActive ? "Pause packet animations" : "Resume packet animations"}
          >
            <Play className={`w-3 h-3 ${isFlowRunning ? "text-emerald-600 dark:text-emerald-400" : "text-slate-500"}`} />
            {isFlowRunning ? "Flow On" : "Paused"}
          </button>
        </div>
      </div>

      {/* True Interactive 3D Perspective Stage */}
      <div
        ref={stageRef}
        className="relative z-10 pipeline-3d-viewport my-1 rounded-2xl bg-slate-900/[0.045] dark:bg-black/35 border border-slate-300/85 dark:border-white/10 px-2 py-2"
      >
        <div className="pipeline-3d-stage" style={{ transform: stageTransform }}>
          <svg
            viewBox="0 0 1120 426"
            className={`w-full ${compact ? "max-h-[340px]" : "max-h-[430px]"} h-auto select-none overflow-visible`}
            role="img"
            aria-label="Interactive 3D RouteLLM live model and pipeline flow topology diagram"
          >
            <defs>
              {/* Core 3D Iridescent Rim Gradient */}
              <linearGradient id={`coreRim-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#2563eb" stopOpacity={isLight ? "0.95" : "1"} />
                <stop offset="35%" stopColor="#06b6d4" stopOpacity="0.95" />
                <stop offset="70%" stopColor="#7c3aed" stopOpacity="0.95" />
                <stop offset="100%" stopColor="#10b981" stopOpacity="0.95" />
              </linearGradient>

              {/* Core 3D Extruded Base Depth */}
              <linearGradient id={`coreDepth-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={isLight ? "#1e40af" : "#1e3a8a"} stopOpacity={isLight ? "0.62" : "0.88"} />
                <stop offset="50%" stopColor={isLight ? "#4c1d95" : "#312e81"} stopOpacity={isLight ? "0.58" : "0.88"} />
                <stop offset="100%" stopColor={isLight ? "#065f46" : "#064e3b"} stopOpacity={isLight ? "0.62" : "0.88"} />
              </linearGradient>

              {/* Specular Top Glass Sheen */}
              <linearGradient id={`glassSheen-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity={isLight ? "0.65" : "0.14"} />
                <stop offset="45%" stopColor="#ffffff" stopOpacity="0.02" />
                <stop offset="100%" stopColor="#0f172a" stopOpacity={isLight ? "0.03" : "0.22"} />
              </linearGradient>

              {/* Orbital Halo Gradients */}
              <linearGradient id={`orbitA-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#2563eb" />
                <stop offset="50%" stopColor="#06b6d4" />
                <stop offset="100%" stopColor="#7c3aed" />
              </linearGradient>
              <linearGradient id={`orbitB-${uid}`} x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#10b981" />
                <stop offset="50%" stopColor="#f59e0b" />
                <stop offset="100%" stopColor="#f43f5e" />
              </linearGradient>

              {/* 3D Floating Card Cast Shadow */}
              <filter id={`cardShadow-${uid}`} x="-18%" y="-18%" width="140%" height="150%">
                <feDropShadow
                  dx="0"
                  dy={isLight ? "10" : "14"}
                  stdDeviation={isLight ? "8" : "11"}
                  floodColor={isLight ? "#0f172a" : "#000000"}
                  floodOpacity={isLight ? "0.14" : "0.62"}
                />
              </filter>

              {/* Luminous Neon Bloom */}
              <filter id={`neonBloom-${uid}`} x="-35%" y="-35%" width="170%" height="170%">
                <feGaussianBlur stdDeviation={isLight ? "2.6" : "4.2"} result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>

              {/* Core Volumetric Halo */}
              <radialGradient id={`coreHalo-${uid}`} cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity={isLight ? "0.24" : "0.32"} />
                <stop offset="55%" stopColor="#7c3aed" stopOpacity={isLight ? "0.1" : "0.14"} />
                <stop offset="100%" stopColor="#000000" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* Center Volumetric Halo & Back Orbital Rings (Depth Layer 0) */}
            <ellipse cx="560" cy="212" rx="225" ry="188" fill={`url(#coreHalo-${uid})`} />
            <g opacity={isLight ? "0.55" : "0.75"}>
              <ellipse
                cx="560"
                cy="212"
                rx="202"
                ry="62"
                fill="none"
                stroke={`url(#orbitA-${uid})`}
                strokeWidth="2"
                transform="rotate(-14 560 212)"
                className={isFlowRunning ? "pipeline-orbit-cw" : ""}
              />
              <ellipse
                cx="560"
                cy="212"
                rx="214"
                ry="54"
                fill="none"
                stroke={`url(#orbitB-${uid})`}
                strokeWidth="1.6"
                transform="rotate(16 560 212)"
                className={isFlowRunning ? "pipeline-orbit-ccw" : ""}
              />
            </g>

            {/* Incoming Luminous Fiber-Optic Conduits + Real Moving Photons (Left -> Center Core) */}
            {ingressNodes.map((src, idx) => {
              const sy = src.y + 37;
              const isHot =
                hoveredKey === `in:${src.id}` ||
                pulseWaveStage === 1 ||
                hoveredKey === null;
              const isFocused = hoveredKey === `in:${src.id}` || pulseWaveStage === 1;
              const pathD = `M 294 ${sy} C 348 ${sy}, 356 212, 412 212`;
              const dur = `${(2.1 + idx * 0.35).toFixed(2)}s`;
              const dur2 = `${(3.1 + idx * 0.25).toFixed(2)}s`;

              return (
                <g key={`in-fiber-${src.id}`}>
                  {/* Recessed glass channel */}
                  <path d={pathD} fill="none" stroke={trackStroke} strokeWidth="6" strokeLinecap="round" />
                  {/* Glowing outer plasma halo */}
                  <path
                    d={pathD}
                    fill="none"
                    stroke={src.glow}
                    strokeOpacity={isFocused ? 0.55 : isHot ? 0.22 : 0.06}
                    strokeWidth={isFocused ? 7.5 : 4.5}
                    strokeLinecap="round"
                    filter={`url(#neonBloom-${uid})`}
                  />
                  {/* Inner energized optical core */}
                  <path
                    d={pathD}
                    fill="none"
                    stroke={src.color}
                    strokeOpacity={isFocused ? 1 : isHot ? 0.78 : 0.18}
                    strokeWidth={isFocused ? 3.2 : 2.1}
                    strokeLinecap="round"
                  />
                  {/* Animated dashed pulse stream */}
                  {isFlowRunning && isHot && (
                    <path
                      d={pathD}
                      fill="none"
                      stroke={isLight ? src.color : "#ffffff"}
                      strokeOpacity={isLight ? 0.95 : 0.78}
                      strokeWidth="2.1"
                      className={idx % 2 === 0 ? "animate-packet" : "animate-packet-slow"}
                    />
                  )}
                  {/* Real Glowing 3D Photon Spheres traveling along the exact Bezier path */}
                  {isFlowRunning && isHot && (
                    <>
                      <g filter={`url(#neonBloom-${uid})`}>
                        <circle r={isFocused ? "6.2" : "4.8"} fill={src.glow} fillOpacity="0.85">
                          <animateMotion
                            path={pathD}
                            dur={pulseWaveStage === 1 ? "0.75s" : dur}
                            begin={`${(idx * 0.4).toFixed(1)}s`}
                            repeatCount="indefinite"
                          />
                        </circle>
                        <circle r={isFocused ? "2.8" : "2.1"} fill="#ffffff">
                          <animateMotion
                            path={pathD}
                            dur={pulseWaveStage === 1 ? "0.75s" : dur}
                            begin={`${(idx * 0.4).toFixed(1)}s`}
                            repeatCount="indefinite"
                          />
                        </circle>
                      </g>
                      <circle r="3" fill={src.color} fillOpacity="0.75">
                        <animateMotion
                          path={pathD}
                          dur={dur2}
                          begin={`${(idx * 0.6 + 1.0).toFixed(1)}s`}
                          repeatCount="indefinite"
                        />
                      </circle>
                    </>
                  )}
                </g>
              );
            })}

            {/* Outgoing Luminous Fiber-Optic Conduits + Real Moving Photons (Center Core -> Right Providers) */}
            {targetNodes.map((node, idx) => {
              const pathD = `M 708 212 C 760 212, 768 ${node.y}, 816 ${node.y}`;
              const isFocused =
                hoveredKey === `out:${node.id}` || pulseWaveStage === 4;
              const isHot =
                isFocused || (hoveredKey === null && (node.connected || targetNodes.length <= 3));
              const dur = `${(1.95 + idx * 0.3).toFixed(2)}s`;
              const dur2 = `${(2.85 + idx * 0.25).toFixed(2)}s`;

              return (
                <g key={`out-fiber-${node.id}`}>
                  <path d={pathD} fill="none" stroke={trackStroke} strokeWidth="6.5" strokeLinecap="round" />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={node.glow}
                    strokeOpacity={isFocused ? 0.65 : isHot ? 0.28 : 0.08}
                    strokeWidth={isFocused ? 8.5 : 5}
                    strokeLinecap="round"
                    filter={`url(#neonBloom-${uid})`}
                  />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={node.color}
                    strokeOpacity={isFocused ? 1 : isHot ? 0.85 : 0.22}
                    strokeWidth={isFocused ? 3.5 : 2.3}
                    strokeLinecap="round"
                  />
                  {isFlowRunning && isHot && (
                    <>
                      <path
                        d={pathD}
                        fill="none"
                        stroke={isLight ? node.color : "#ffffff"}
                        strokeOpacity={isLight ? 0.95 : 0.8}
                        strokeWidth="2.2"
                        className={idx % 2 === 0 ? "animate-packet" : "animate-packet-slow"}
                      />
                      <g filter={`url(#neonBloom-${uid})`}>
                        <circle r={isFocused ? "6.8" : "5.2"} fill={node.glow} fillOpacity="0.9">
                          <animateMotion
                            path={pathD}
                            dur={pulseWaveStage === 4 ? "0.7s" : dur}
                            begin={`${(idx * 0.35 + 0.2).toFixed(2)}s`}
                            repeatCount="indefinite"
                          />
                        </circle>
                        <circle r={isFocused ? "3" : "2.3"} fill="#ffffff">
                          <animateMotion
                            path={pathD}
                            dur={pulseWaveStage === 4 ? "0.7s" : dur}
                            begin={`${(idx * 0.35 + 0.2).toFixed(2)}s`}
                            repeatCount="indefinite"
                          />
                        </circle>
                      </g>
                      <circle r="3.2" fill={node.color} fillOpacity="0.8">
                        <animateMotion
                          path={pathD}
                          dur={dur2}
                          begin={`${(idx * 0.45 + 1.1).toFixed(2)}s`}
                          repeatCount="indefinite"
                        />
                      </circle>
                    </>
                  )}
                </g>
              );
            })}

            {/* LEFT COLUMN: 4 Floating 3D Extruded Ingress Cards */}
            {ingressNodes.map((src) => {
              const isHov = hoveredKey === `in:${src.id}`;
              const liftY = isHov ? -5 : 0;
              return (
                <g
                  key={src.id}
                  transform={`translate(14, ${src.y + liftY})`}
                  className="cursor-pointer transition-transform duration-200"
                  filter={`url(#cardShadow-${uid})`}
                  onMouseEnter={() => setHoveredKey(`in:${src.id}`)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => onNodeSelect?.({ kind: "ingress", id: src.id, label: src.label })}
                >
                  {/* 3D Physical Extruded Base Block */}
                  <rect
                    x="3"
                    y="6"
                    width="278"
                    height="74"
                    rx="16"
                    fill={src.depth}
                    fillOpacity={isLight ? (isHov ? 0.6 : 0.42) : isHov ? 0.92 : 0.68}
                  />
                  {/* Elevated Glass Face */}
                  <rect
                    width="278"
                    height="74"
                    rx="16"
                    fill={cardTopFill}
                    stroke={isHov ? src.color : cardStroke}
                    strokeWidth={isHov ? 2.2 : 1.25}
                  />
                  {/* Top Specular Glass Reflection */}
                  <rect
                    x="1"
                    y="1"
                    width="276"
                    height="36"
                    rx="15"
                    fill={`url(#glassSheen-${uid})`}
                  />
                  {/* Neon 3D Left Edge Crystal */}
                  <rect
                    x="0"
                    y="12"
                    width="6"
                    height="50"
                    rx="3"
                    fill={src.color}
                    filter={isHov ? `url(#neonBloom-${uid})` : undefined}
                  />
                  {/* Output Fiber Port Socket */}
                  <circle
                    cx="278"
                    cy="37"
                    r={isHov ? "5.5" : "4.2"}
                    fill={src.color}
                    stroke={cardTopFill}
                    strokeWidth="2"
                  />
                  <text
                    x="20"
                    y="32"
                    fill={titleFill}
                    fontSize="14.5"
                    fontWeight="700"
                    fontFamily="var(--font-space-grotesk), sans-serif"
                  >
                    {src.label}
                  </text>
                  <text
                    x="20"
                    y="54"
                    fill={subFill}
                    fontSize="12"
                    fontFamily="var(--font-jetbrains-mono), monospace"
                  >
                    {src.sub}
                  </text>
                </g>
              );
            })}

            {/* CENTER COLUMN: 3D Floating RouteLLM Neural Core Monolith */}
            <g className={isFlowRunning ? "pipeline-core-float" : ""}>
              <g transform="translate(412, 42)" filter={`url(#cardShadow-${uid})`}>
                {/* 3D Deep Extruded Monolith Pedestal */}
                <rect
                  x="5"
                  y="11"
                  width="296"
                  height="334"
                  rx="28"
                  fill={`url(#coreDepth-${uid})`}
                />
                {/* Outer Luminous Bevel Frame */}
                <rect
                  width="296"
                  height="334"
                  rx="28"
                  fill={`url(#coreRim-${uid})`}
                  filter={`url(#neonBloom-${uid})`}
                />
                {/* Recessed Inner Holographic Chamber */}
                <rect
                  x="4"
                  y="4"
                  width="288"
                  height="326"
                  rx="24"
                  fill={coreChassisBg}
                />
                {/* Top Glass Sheen */}
                <rect
                  x="4"
                  y="4"
                  width="288"
                  height="110"
                  rx="24"
                  fill={`url(#glassSheen-${uid})`}
                />

                {/* Left & Right Glowing Port Nodes */}
                <circle cx="0" cy="170" r="7" fill="#38bdf8" stroke={coreChassisBg} strokeWidth="2.5" filter={`url(#neonBloom-${uid})`} />
                <circle cx="296" cy="170" r="7" fill="#10b981" stroke={coreChassisBg} strokeWidth="2.5" filter={`url(#neonBloom-${uid})`} />

                {/* Core Header Badge */}
                <text
                  x="148"
                  y="35"
                  textAnchor="middle"
                  fill={isLight ? "#1d4ed8" : "#67e8f9"}
                  fontSize="12.5"
                  fontWeight="800"
                  letterSpacing="2"
                  fontFamily="var(--font-jetbrains-mono), monospace"
                >
                  ROUTELLM 3D CORE
                </text>

                {/* Active Mode Pill inside Core */}
                <rect
                  x="48"
                  y="45"
                  width="200"
                  height="22"
                  rx="11"
                  fill={isLight ? "rgba(37,99,235,0.1)" : "rgba(56,189,248,0.14)"}
                  stroke={isLight ? "rgba(37,99,235,0.28)" : "rgba(56,189,248,0.38)"}
                />
                <text
                  x="148"
                  y="59.5"
                  textAnchor="middle"
                  fill={isLight ? "#1e40af" : "#bae6fd"}
                  fontSize="10.2"
                  fontWeight="700"
                  letterSpacing="0.8"
                  fontFamily="var(--font-jetbrains-mono), monospace"
                >
                  {modeBadgeLabel}
                </text>

                {/* 4 Interactive 3D Extruded Pipeline Stage Blades */}
                {PIPELINE_STAGES.map((st) => {
                  const isActiveStage = highlightedStage === st.stage;
                  const isHov = hoveredKey === `st:${st.id}`;
                  const bladeOffset = isActiveStage || isHov ? -2.5 : 0;
                  const localY = st.y - 42 + bladeOffset;

                  return (
                    <g
                      key={st.id}
                      transform={`translate(20, ${localY})`}
                      className="cursor-pointer transition-transform duration-200"
                      onMouseEnter={() => setHoveredKey(`st:${st.id}`)}
                      onMouseLeave={() => setHoveredKey(null)}
                      onClick={() => onNodeSelect?.({ kind: "stage", id: st.id, label: st.label })}
                    >
                      {/* 3D Extruded Under-Shadow Blade */}
                      <rect
                        x="2"
                        y="4"
                        width="256"
                        height="42"
                        rx="12"
                        fill={st.depth}
                        fillOpacity={isActiveStage || isHov ? 0.55 : isLight ? 0.14 : 0.45}
                      />
                      {/* Elevated Blade Face */}
                      <rect
                        width="256"
                        height="42"
                        rx="12"
                        fill={isActiveStage ? st.color : coreBladeBg}
                        fillOpacity={isActiveStage ? (isLight ? 0.16 : 0.28) : 1}
                        stroke={isActiveStage || isHov ? st.color : coreBladeStroke}
                        strokeWidth={isActiveStage || isHov ? 2 : 1.1}
                      />
                      {/* Glowing Stage Indicator Orb */}
                      <circle
                        cx="20"
                        cy="21"
                        r={isActiveStage ? "5.5" : "4.5"}
                        fill={st.color}
                        filter={isActiveStage ? `url(#neonBloom-${uid})` : undefined}
                      />
                      <text
                        x="36"
                        y="25.5"
                        fill={titleFill}
                        fontSize="13"
                        fontWeight={isActiveStage || isHov ? "700" : "600"}
                        fontFamily="var(--font-jetbrains-mono), monospace"
                      >
                        {st.label}
                      </text>
                      {/* Active Live Pulse Pill on Right Side of Blade */}
                      {isActiveStage && (
                        <g transform="translate(208, 12)">
                          <rect
                            width="38"
                            height="18"
                            rx="9"
                            fill={st.color}
                          />
                          <text
                            x="19"
                            y="12.5"
                            textAnchor="middle"
                            fill="#ffffff"
                            fontSize="9"
                            fontWeight="800"
                            fontFamily="var(--font-jetbrains-mono), monospace"
                          >
                            LIVE
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Bottom Core Footer Readout */}
                <text
                  x="148"
                  y="314"
                  textAnchor="middle"
                  fill={subFill}
                  fontSize="10.5"
                  fontFamily="var(--font-jetbrains-mono), monospace"
                >
                  Click any stage to inspect engine
                </text>
              </g>
            </g>

            {/* RIGHT COLUMN: 3D Extruded Active Provider & Live Models Cards */}
            {targetNodes.map((node) => {
              const isHov = hoveredKey === `out:${node.id}`;
              const liftY = isHov ? -5 : 0;
              const h = node.cardHeight;
              const topY = Math.round(node.y - h / 2) + liftY;
              const isTall = h >= 100;

              return (
                <g
                  key={node.id}
                  transform={`translate(816, ${topY})`}
                  className="cursor-pointer transition-transform duration-200"
                  filter={`url(#cardShadow-${uid})`}
                  onMouseEnter={() => setHoveredKey(`out:${node.id}`)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => onNodeSelect?.({ kind: "provider", id: node.id, label: node.label })}
                >
                  {/* 3D Extruded Base Pedestal */}
                  <rect
                    x="4"
                    y="7"
                    width="290"
                    height={h}
                    rx="18"
                    fill={node.depth}
                    fillOpacity={isLight ? (isHov ? 0.62 : 0.42) : isHov ? 0.92 : 0.68}
                  />
                  {/* Elevated 3D Top Glass Face */}
                  <rect
                    width="290"
                    height={h}
                    rx="18"
                    fill={cardTopFill}
                    stroke={isHov || node.connected ? node.color : cardStroke}
                    strokeWidth={isHov ? 2.4 : node.connected ? 1.8 : 1.2}
                  />
                  {/* Top Specular Glass Sheen */}
                  <rect
                    x="1"
                    y="1"
                    width="288"
                    height={Math.round(h * 0.48)}
                    rx="17"
                    fill={`url(#glassSheen-${uid})`}
                  />
                  {/* Right Edge Neon Accent Bar */}
                  <rect
                    x="284"
                    y="14"
                    width="6"
                    height={h - 28}
                    rx="3"
                    fill={node.color}
                    filter={isHov ? `url(#neonBloom-${uid})` : undefined}
                  />
                  {/* Incoming Fiber Port Socket */}
                  <circle
                    cx="0"
                    cy={Math.round(h / 2)}
                    r={isHov ? "6" : "4.5"}
                    fill={node.color}
                    stroke={cardTopFill}
                    strokeWidth="2"
                  />

                  {/* Pulsing Health Status Beacon */}
                  <circle
                    cx="22"
                    cy={isTall ? "28" : "26"}
                    r="6"
                    fill={node.connected ? (node.healthy ? "#10b981" : "#f43f5e") : node.color}
                    filter={`url(#neonBloom-${uid})`}
                  />

                  {/* Provider Title */}
                  <text
                    x="38"
                    y={isTall ? "33" : "30"}
                    fill={titleFill}
                    fontSize="15.5"
                    fontWeight="800"
                    fontFamily="var(--font-space-grotesk), sans-serif"
                  >
                    {node.label}
                  </text>

                  {/* Metrics Subline */}
                  <text
                    x="38"
                    y={isTall ? "54" : "51"}
                    fill={subFill}
                    fontSize="12"
                    fontFamily="var(--font-jetbrains-mono), monospace"
                  >
                    {node.sub}
                  </text>

                  {/* Live Active Model Chips Inside Spacious 3D Provider Cards */}
                  {isTall && node.liveModels.length > 0 && (
                    <g transform="translate(18, 72)">
                      {node.liveModels.slice(0, 2).map((modId, mIdx) => {
                        const shortName = modId.length > 16 ? `${modId.slice(0, 15)}…` : modId;
                        const chipX = mIdx * 128;
                        return (
                          <g key={`prov-chip-${node.id}-${modId}`} transform={`translate(${chipX}, 0)`}>
                            <rect
                              width="122"
                              height="24"
                              rx="8"
                              fill={chipBg}
                              stroke={chipStroke}
                              strokeWidth="1"
                            />
                            <text
                              x="61"
                              y="15.5"
                              textAnchor="middle"
                              fill={chipText}
                              fontSize="10.2"
                              fontWeight="700"
                              fontFamily="var(--font-jetbrains-mono), monospace"
                            >
                              {shortName}
                            </text>
                          </g>
                        );
                      })}
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Bottom Interactive Live Route Telemetry & Active Models Bar */}
      <div className="relative z-10 mt-3 p-3 rounded-2xl bg-white/95 dark:bg-slate-950/75 border border-slate-300/90 dark:border-white/15 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
        {hoveredInsight ? (
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: hoveredInsight.color }}
            />
            <span className="font-semibold text-slate-950 dark:text-white shrink-0">
              {hoveredInsight.title}:
            </span>
            <span className="text-slate-700 dark:text-slate-200 truncate">
              {hoveredInsight.body}
            </span>
            <span className="text-[11px] font-mono text-blue-700 dark:text-cyan-300 shrink-0 font-bold">
              · Click to inspect
            </span>
          </div>
        ) : latestDecision ? (
          <button
            type="button"
            onClick={() => onInspectLatestDecision?.(latestDecision)}
            className="flex flex-wrap items-center gap-1.5 text-left group cursor-pointer min-w-0"
          >
            <span className="keep-white px-2 py-0.5 rounded-md bg-emerald-600 border border-emerald-700 text-[10.5px] font-mono font-bold text-white inline-flex items-center gap-1 shrink-0">
              <Sparkles className="w-3 h-3" />
              LIVE ROUTE
            </span>
            <span className="font-semibold text-slate-950 dark:text-white truncate max-w-[140px]">
              {latestDecision.sourceLabel}
            </span>
            <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
            <span className="font-mono text-slate-700 dark:text-slate-200">
              {latestDecision.requestedModel}
            </span>
            <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
            <span className="font-mono font-bold text-blue-700 dark:text-cyan-300 group-hover:underline">
              {latestDecision.selectedModelKey}
            </span>
            {latestDecision.savingsPct != null && latestDecision.savingsPct > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-600 keep-white text-white font-mono text-[10.5px] font-bold">
                -{latestDecision.savingsPct}% ({formatUsdCost(latestDecision.savedUsd)} saved)
              </span>
            )}
            <span className="font-mono text-slate-600 dark:text-slate-300">
              · {Math.round(latestDecision.selectedLatencyMs)} ms ·{" "}
              {formatCompactDateTimeStamp(latestDecision.createdAt)}
            </span>
          </button>
        ) : (
          <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 font-mono text-[11.5px]">
            <Sparkles className="w-3.5 h-3.5 text-blue-700 dark:text-cyan-400 shrink-0" />
            <span>
              Move pointer to tilt 3D neural fabric · Click any ingress node, stage blade, or
              provider hub to deep dive.
            </span>
          </div>
        )}

        {/* Clickable Live Active Model Pills */}
        {activeModels.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto shrink-0">
            <span className="text-[10.5px] font-mono uppercase tracking-wider text-slate-700 dark:text-slate-300 font-semibold shrink-0">
              Active:
            </span>
            {activeModels.slice(0, 4).map((m) => (
              <button
                key={`pipe-mod-${m.modelKey}`}
                type="button"
                onClick={() =>
                  onInspectActiveModel
                    ? onInspectActiveModel(m)
                    : onNodeSelect?.({ kind: "ingress", id: "llm", label: m.modelKey })
                }
                className="px-2.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-blue-100 dark:hover:bg-cyan-500/20 border border-slate-300 dark:border-white/20 hover:border-blue-500 dark:hover:border-cyan-400/60 text-[11px] font-mono text-slate-950 dark:text-slate-100 inline-flex items-center gap-1.5 transition shrink-0 cursor-pointer"
              >
                <Cpu className="w-3 h-3 shrink-0" style={{ color: m.color }} />
                <span className="truncate max-w-[125px]">{m.modelId}</span>
                <span className="text-blue-700 dark:text-cyan-300 font-bold">({m.requests})</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
