"use client";

import React, { useMemo, useState } from "react";
import { useTheme } from "@/context/ThemeContext";
import { PRIMARY_RBY_PALETTE, getProviderPalette } from "@/lib/live-telemetry";
import { ProviderConnectionRecord } from "@/lib/types";

export interface TopologyNodeSelection {
  kind: "ingress" | "stage" | "provider";
  id: string;
  label: string;
}

interface NeuralRoutingCanvasProps {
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
  onNodeSelect?: (node: TopologyNodeSelection) => void;
}

const FALLBACK_PREVIEW_PROVIDERS = [
  { id: "openai", label: "OpenAI", sub: "Connect BYOK to activate" },
  { id: "anthropic", label: "Anthropic", sub: "Connect BYOK to activate" },
  { id: "gemini", label: "Google Gemini", sub: "Connect BYOK to activate" },
];

/**
 * Upgraded Enterprise Live Pipeline Topology:
 * - Zero text clipping (generous 940x390 viewBox + larger 13-14px labels)
 * - Active & Connected providers ONLY (deduplicated by servingProvider — never shows unconfigured clutter)
 * - Red / Blue / Yellow primary enterprise accents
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
  onNodeSelect,
}: NeuralRoutingCanvasProps) {
  const { isLight } = useTheme();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const ingressNodes = useMemo(
    () => [
      {
        id: "copilot",
        label: "Platforms & Copilots",
        sub:
          workloadCounts?.appsCopilots != null
            ? `${workloadCounts.appsCopilots} active · OpenAI API`
            : "Connected Apps & Copilots",
        y: 36,
        color: "#2563eb",
      },
      {
        id: "agent",
        label: "Agents & Agentic",
        sub:
          workloadCounts?.agentsPipelines != null
            ? `${workloadCounts.agentsPipelines} agents & pipelines`
            : "Autonomous & HITL Runs",
        y: 124,
        color: "#dc2626",
      },
      {
        id: "voice",
        label: "Voice · TTS · STT",
        sub:
          workloadCounts?.voiceTtsStt != null
            ? `${workloadCounts.voiceTtsStt} voice/audio routes`
            : "WebRTC · Speech · Whisper",
        y: 212,
        color: "#eab308",
      },
      {
        id: "multimodal_mcp",
        label: "Gateway · Vision · MCP",
        sub:
          workloadCounts?.apiMcp != null
            ? `${workloadCounts.apiMcp} vision & MCP tools`
            : "/v1/chat · /v1/responses",
        y: 300,
        color: "#2563eb",
      },
    ],
    [workloadCounts]
  );

  // Deduplicate connected providers cleanly and prioritize healthy/active ones (Section 5: Active Only!)
  const targetNodes = useMemo(() => {
    const connected = (connectedProviders ?? []).filter((p) => p.enabled);
    const grouped = new Map<
      string,
      {
        id: string;
        label: string;
        healthyCount: number;
        totalCount: number;
        models: number;
        reqs: number;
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
      };
      cur.totalCount += 1;
      if (conn.healthStatus === "healthy") cur.healthyCount += 1;
      cur.models = Math.max(cur.models, conn.discoveredModelsCount);
      grouped.set(key, cur);
    }

    const activeEntries = Array.from(grouped.values()).sort(
      (a, b) => b.reqs - a.reqs || b.healthyCount - a.healthyCount || b.models - a.models
    );

    const rows =
      activeEntries.length > 0
        ? activeEntries.slice(0, 5).map((e, idx) => {
            const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
            const statusText =
              e.healthyCount > 0 ? "healthy" : "needs key check";
            return {
              id: e.id,
              label: e.label,
              sub: `${e.reqs} req · ${e.models} cfg · ${statusText}`,
              color: pal.hex,
              connected: true,
              healthy: e.healthyCount > 0,
              reqs: e.reqs,
            };
          })
        : FALLBACK_PREVIEW_PROVIDERS.map((f, idx) => ({
            id: f.id,
            label: f.label,
            sub: f.sub,
            color: PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length].hex,
            connected: false,
            healthy: true,
            reqs: 0,
          }));

    const spacing = rows.length <= 1 ? 0 : Math.min(82, Math.floor(276 / (rows.length - 1)));
    const startY = rows.length <= 1 ? 195 : Math.round(195 - ((rows.length - 1) * spacing) / 2);

    return rows.map((row, idx) => ({
      ...row,
      y: startY + idx * spacing,
    }));
  }, [connectedProviders, providerRequestCounts]);

  const stages = [
    { stage: 1 as const, id: "stage-1", label: "1 · Auth & Security", color: "#2563eb", y: 66 },
    { stage: 2 as const, id: "stage-2", label: "2 · Input Analysis", color: "#eab308", y: 112 },
    { stage: 3 as const, id: "stage-3", label: "3 · Model Selection", color: "#dc2626", y: 158 },
    { stage: 4 as const, id: "stage-4", label: "4 · Dispatch & OTel", color: "#2563eb", y: 204 },
  ];

  const nodeBg = isLight ? "rgba(255,255,255,0.98)" : "rgba(10,16,30,0.92)";
  const nodeStroke = isLight ? "rgba(15,23,42,0.14)" : "rgba(255,255,255,0.12)";
  const titleFill = isLight ? "#0f172a" : "#f8fafc";
  const subFill = isLight ? "#475569" : "#94a3b8";
  const trackStroke = isLight ? "rgba(15,23,42,0.12)" : "rgba(148,163,184,0.18)";
  const hubInnerBg = isLight ? "rgba(255,255,255,0.97)" : "rgba(6,10,20,0.92)";
  const hubStroke = isLight ? "rgba(37,99,235,0.45)" : "rgba(59,130,246,0.55)";
  const hubPillBg = isLight ? "rgba(241,245,249,0.96)" : "rgba(255,255,255,0.05)";
  const hubPillStroke = isLight ? "rgba(15,23,42,0.10)" : "rgba(255,255,255,0.10)";
  const hubText = isLight ? "#0f172a" : "#f1f5f9";
  const hubHeading = isLight ? "#2563eb" : "#60a5fa";

  return (
    <div className="relative rounded-2xl future-glass overflow-hidden p-5 sm:p-6 h-full flex flex-col justify-between">
      <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-52 rounded-full bg-gradient-to-r from-blue-500/12 via-yellow-400/10 to-red-500/12 blur-3xl" />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 mb-4">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-2.5 w-2.5">
            {liveStreaming && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
            )}
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
          </span>
          <span className="text-[13px] font-mono uppercase tracking-[0.14em] text-blue-700 dark:text-blue-300 font-bold">
            Live Routing Pipeline · {activeMode.toUpperCase()} MODE
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          {activeProvidersCount !== undefined && (
            <button
              type="button"
              onClick={() =>
                onNodeSelect?.({ kind: "provider", id: "all", label: "Active Providers" })
              }
              className="px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-400/35 text-blue-700 dark:text-blue-200 font-semibold hover:brightness-95 transition"
            >
              {activeProvidersCount} active provider{activeProvidersCount === 1 ? "" : "s"}
            </button>
          )}
          {activeModelsCount !== undefined ? (
            <button
              type="button"
              onClick={() => onNodeSelect?.({ kind: "ingress", id: "llm", label: "Active Models" })}
              className="px-2.5 py-1 rounded-full bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-400/35 text-red-700 dark:text-red-200 font-semibold hover:brightness-95 transition"
            >
              {activeModelsCount} active model{activeModelsCount === 1 ? "" : "s"}
            </button>
          ) : (
            availableModelsCount !== undefined && (
              <button
                type="button"
                onClick={() =>
                  onNodeSelect?.({ kind: "ingress", id: "llm", label: "Configured Models" })
                }
                className="px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-400/35 text-amber-800 dark:text-amber-200 font-semibold hover:brightness-95 transition"
              >
                {availableModelsCount} configured
              </button>
            )
          )}
          <span className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300">
            Click any node to inspect
          </span>
        </div>
      </div>

      <svg
        viewBox="0 0 940 390"
        className={`w-full ${compact ? "max-h-[300px]" : "max-h-[380px]"} h-auto select-none`}
        role="img"
        aria-label="Interactive RouteLLM live model and pipeline flow topology diagram"
      >
        <defs>
          <linearGradient id="hubGradRBY" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2563eb" stopOpacity={isLight ? "0.26" : "0.42"} />
            <stop offset="50%" stopColor="#eab308" stopOpacity={isLight ? "0.20" : "0.28"} />
            <stop offset="100%" stopColor="#dc2626" stopOpacity={isLight ? "0.22" : "0.34"} />
          </linearGradient>
          <filter id="glowRBY" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={isLight ? "2.5" : "4"} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Incoming Fibers */}
        {ingressNodes.map((src, idx) => {
          const sy = src.y + 30;
          const isHot = hoveredKey === `in:${src.id}` || hoveredKey === null;
          const pathD = `M 250 ${sy} C 300 ${sy}, 310 195, 354 195`;
          return (
            <g key={src.id}>
              <path d={pathD} fill="none" stroke={trackStroke} strokeWidth="2" />
              <path
                d={pathD}
                fill="none"
                stroke={src.color}
                strokeOpacity={isHot ? 0.92 : 0.2}
                strokeWidth={hoveredKey === `in:${src.id}` ? 3.4 : 2.5}
                className={
                  liveStreaming ? (idx % 2 === 0 ? "animate-packet" : "animate-packet-slow") : ""
                }
              />
            </g>
          );
        })}

        {/* Outgoing Fibers to Active Providers ONLY */}
        {targetNodes.map((node, idx) => {
          const pathD = `M 594 195 C 638 195, 648 ${node.y}, 688 ${node.y}`;
          const isHot =
            hoveredKey === `out:${node.id}` || (hoveredKey === null && node.connected);
          return (
            <g key={node.id}>
              <path d={pathD} fill="none" stroke={trackStroke} strokeWidth="2" />
              {isHot && (
                <path
                  d={pathD}
                  fill="none"
                  stroke={node.color}
                  strokeOpacity={node.connected || hoveredKey === `out:${node.id}` ? 0.95 : 0.45}
                  strokeWidth={hoveredKey === `out:${node.id}` ? 3.5 : 2.8}
                  className={
                    liveStreaming
                      ? idx % 2 === 0
                        ? "animate-packet"
                        : "animate-packet-slow"
                      : ""
                  }
                />
              )}
            </g>
          );
        })}

        {/* Left Ingress Workload Cards (240px wide, zero clipping) */}
        {ingressNodes.map((src) => {
          const isHov = hoveredKey === `in:${src.id}`;
          return (
            <g
              key={src.id}
              transform={`translate(10, ${src.y})`}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredKey(`in:${src.id}`)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() => onNodeSelect?.({ kind: "ingress", id: src.id, label: src.label })}
            >
              <rect
                width="240"
                height="60"
                rx="14"
                fill={nodeBg}
                stroke={isHov ? src.color : nodeStroke}
                strokeWidth={isHov ? 2 : 1.2}
              />
              <rect x="0" y="10" width="5" height="40" rx="2.5" fill={src.color} />
              <text
                x="18"
                y="26"
                fill={titleFill}
                fontSize="14"
                fontWeight="700"
                fontFamily="var(--font-space-grotesk), sans-serif"
              >
                {src.label}
              </text>
              <text
                x="18"
                y="45"
                fill={subFill}
                fontSize="11.5"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                {src.sub}
              </text>
            </g>
          );
        })}

        {/* Center RouteLLM Core Engine (240x252, spacious pills, zero clipping) */}
        <g transform="translate(354, 69)">
          <rect
            width="240"
            height="252"
            rx="24"
            fill="url(#hubGradRBY)"
            stroke={hubStroke}
            strokeWidth="1.8"
            filter="url(#glowRBY)"
          />
          <rect
            x="7"
            y="7"
            width="226"
            height="238"
            rx="18"
            fill={hubInnerBg}
            stroke={hubPillStroke}
          />
          <text
            x="120"
            y="38"
            textAnchor="middle"
            fill={hubHeading}
            fontSize="12.5"
            fontWeight="700"
            letterSpacing="1.6"
            fontFamily="var(--font-jetbrains-mono), monospace"
          >
            ROUTELLM ENGINE
          </text>

          {stages.map((st) => {
            const isActiveStage = activePipelineStage === st.stage;
            const isHov = hoveredKey === `st:${st.id}`;
            return (
              <g
                key={st.id}
                transform={`translate(18, ${st.y - 12})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredKey(`st:${st.id}`)}
                onMouseLeave={() => setHoveredKey(null)}
                onClick={() => onNodeSelect?.({ kind: "stage", id: st.id, label: st.label })}
              >
                <rect
                  width="204"
                  height="34"
                  rx="10"
                  fill={isActiveStage ? st.color : hubPillBg}
                  fillOpacity={isActiveStage ? 0.22 : 1}
                  stroke={isActiveStage || isHov ? st.color : hubPillStroke}
                  strokeWidth={isActiveStage || isHov ? 1.8 : 1}
                />
                <circle cx="15" cy="17" r="4.5" fill={st.color} />
                <text
                  x="28"
                  y="21.5"
                  fill={hubText}
                  fontSize="12"
                  fontWeight={isActiveStage ? "700" : "600"}
                  fontFamily="var(--font-jetbrains-mono), monospace"
                >
                  {st.label}
                </text>
              </g>
            );
          })}
        </g>

        {/* Right Active Provider Nodes (242px wide, zero clipping) */}
        {targetNodes.map((node) => {
          const isHov = hoveredKey === `out:${node.id}`;
          return (
            <g
              key={node.id}
              transform={`translate(688, ${node.y - 30})`}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredKey(`out:${node.id}`)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() => onNodeSelect?.({ kind: "provider", id: node.id, label: node.label })}
            >
              <rect
                width="242"
                height="60"
                rx="14"
                fill={nodeBg}
                stroke={isHov || node.connected ? node.color : nodeStroke}
                strokeWidth={isHov ? 2.2 : node.connected ? 1.6 : 1.1}
              />
              <circle
                cx="19"
                cy="30"
                r="5.5"
                fill={node.connected ? (node.healthy ? "#10b981" : "#dc2626") : node.color}
              />
              <text
                x="34"
                y="26"
                fill={titleFill}
                fontSize="14"
                fontWeight="700"
                fontFamily="var(--font-space-grotesk), sans-serif"
              >
                {node.label}
              </text>
              <text
                x="34"
                y="45"
                fill={subFill}
                fontSize="11.5"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                {node.sub}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
