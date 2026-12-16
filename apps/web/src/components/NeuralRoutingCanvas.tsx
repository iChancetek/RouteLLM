"use client";

import React, { useMemo, useState } from "react";
import { useTheme } from "@/context/ThemeContext";
import { getProviderPalette } from "@/lib/live-telemetry";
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

const DEFAULT_TARGET_NODES = [
  { id: "openai", label: "OpenAI", sub: "GPT-5 / 4o / o-series", darkColor: "#34d399", lightColor: "#059669" },
  { id: "anthropic", label: "Anthropic", sub: "Claude Native", darkColor: "#f59e0b", lightColor: "#d97706" },
  { id: "gemini", label: "Google Gemini", sub: "Gemini Native", darkColor: "#38bdf8", lightColor: "#0284c7" },
  { id: "deepseek", label: "DeepSeek", sub: "Reasoner / Chat", darkColor: "#818cf8", lightColor: "#4f46e5" },
  { id: "moonshot", label: "Moonshot", sub: "Kimi Global/CN", darkColor: "#22d3ee", lightColor: "#0891b2" },
  { id: "zhipu", label: "Z.ai / GLM", sub: "GLM Intl/CN", darkColor: "#c084fc", lightColor: "#7c3aed" },
  { id: "self_hosted_vllm", label: "Llama / vLLM", sub: "Groq · Together · Self", darkColor: "#fb7185", lightColor: "#e11d48" },
];

export function NeuralRoutingCanvas({
  compact = false,
  activeMode = "auto",
  activeProvidersCount,
  availableModelsCount,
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
        label: "Apps & Copilots",
        sub:
          workloadCounts?.appsCopilots != null
            ? `${workloadCounts.appsCopilots} active · OpenAI SDK`
            : "Apps · Copilots · SDK",
        y: 44,
        color: isLight ? "#4f46e5" : "#818cf8",
      },
      {
        id: "agent",
        label: "Agents & Agentic",
        sub:
          workloadCounts?.agentsPipelines != null
            ? `${workloadCounts.agentsPipelines} agents & pipelines`
            : "Agents · Pipelines · HITL",
        y: 120,
        color: isLight ? "#7c3aed" : "#c084fc",
      },
      {
        id: "voice",
        label: "Voice · TTS · STT",
        sub:
          workloadCounts?.voiceTtsStt != null
            ? `${workloadCounts.voiceTtsStt} realtime/audio models`
            : "WebRTC · TTS · Whisper",
        y: 196,
        color: isLight ? "#059669" : "#34d399",
      },
      {
        id: "multimodal_mcp",
        label: "Gateway · Vision · MCP",
        sub:
          workloadCounts?.apiMcp != null
            ? `${workloadCounts.apiMcp} vision/vector/MCP`
            : "/v1/chat · /v1/responses",
        y: 272,
        color: isLight ? "#0284c7" : "#38bdf8",
      },
    ],
    [isLight, workloadCounts]
  );

  const targetNodes = useMemo(() => {
    const yPositions = [32, 76, 120, 164, 208, 252, 296];
    const connectedList = connectedProviders ?? [];
    const seen = new Set<string>();
    const combined: Array<{
      id: string;
      label: string;
      sub: string;
      color: string;
      connected: boolean;
      healthy: boolean;
      reqs: number;
      y: number;
    }> = [];

    for (const conn of connectedList) {
      if (combined.length >= 7) break;
      const pal = getProviderPalette(conn.servingProvider, combined.length);
      const reqs = providerRequestCounts?.[conn.servingProvider] ?? 0;
      seen.add(conn.servingProvider);
      combined.push({
        id: conn.servingProvider,
        label: conn.name.length > 16 ? `${conn.name.slice(0, 15)}…` : conn.name,
        sub: `${conn.discoveredModelsCount} models · ${conn.healthStatus}${reqs > 0 ? ` · ${reqs} req` : ""}`,
        color: pal.hex,
        connected: conn.enabled,
        healthy: conn.healthStatus !== "unhealthy",
        reqs,
        y: yPositions[combined.length],
      });
    }

    for (const def of DEFAULT_TARGET_NODES) {
      if (combined.length >= 7) break;
      if (seen.has(def.id)) continue;
      combined.push({
        id: def.id,
        label: def.label,
        sub: def.sub,
        color: isLight ? def.lightColor : def.darkColor,
        connected: false,
        healthy: true,
        reqs: providerRequestCounts?.[def.id] ?? 0,
        y: yPositions[combined.length],
      });
    }
    return combined;
  }, [connectedProviders, providerRequestCounts, isLight]);

  const stages = [
    {
      stage: 1 as const,
      id: "stage-1",
      label: "1 · Intercept & Auth",
      color: isLight ? "#4f46e5" : "#818cf8",
      y: 54,
    },
    {
      stage: 2 as const,
      id: "stage-2",
      label: "2 · Prompt & Modality",
      color: isLight ? "#0284c7" : "#38bdf8",
      y: 86,
    },
    {
      stage: 3 as const,
      id: "stage-3",
      label: "3 · Score & Strategy",
      color: isLight ? "#059669" : "#34d399",
      y: 118,
    },
    {
      stage: 4 as const,
      id: "stage-4",
      label: "4 · Retry, Failover & OTel",
      color: isLight ? "#9333ea" : "#c084fc",
      y: 150,
    },
  ];

  const nodeBg = isLight ? "rgba(255,255,255,0.97)" : "rgba(10,15,28,0.9)";
  const nodeStroke = isLight ? "rgba(15,23,42,0.12)" : "rgba(255,255,255,0.11)";
  const titleFill = isLight ? "#0f172a" : "#f8fafc";
  const subFill = isLight ? "#64748b" : "#94a3b8";
  const trackStroke = isLight ? "rgba(15,23,42,0.10)" : "rgba(148,163,184,0.15)";
  const hubInnerBg = isLight ? "rgba(255,255,255,0.96)" : "rgba(5,9,18,0.9)";
  const hubStroke = isLight ? "rgba(79,70,229,0.45)" : "rgba(34,211,238,0.48)";
  const hubPillBg = isLight ? "rgba(241,245,249,0.96)" : "rgba(255,255,255,0.045)";
  const hubPillStroke = isLight ? "rgba(15,23,42,0.09)" : "rgba(255,255,255,0.08)";
  const hubText = isLight ? "#1e293b" : "#e2e8f0";
  const hubHeading = isLight ? "#4f46e5" : "#22d3ee";

  return (
    <div className="relative rounded-2xl future-glass overflow-hidden p-4 sm:p-5 h-full flex flex-col justify-between">
      <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-52 rounded-full bg-gradient-to-r from-indigo-500/12 via-cyan-500/12 to-pink-500/10 blur-3xl" />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            {liveStreaming && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 dark:bg-cyan-400 opacity-75" />
            )}
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 dark:bg-cyan-400" />
          </span>
          <span className="text-[11px] font-mono uppercase tracking-widest text-indigo-700 dark:text-cyan-300 font-semibold">
            Live Routing Pipeline · {activeMode.toUpperCase()} MODE
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-600 dark:text-slate-400">
          {activeProvidersCount !== undefined && (
            <button
              type="button"
              onClick={() => onNodeSelect?.({ kind: "provider", id: "all", label: "Connected Providers" })}
              className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-400/30 text-indigo-700 dark:text-indigo-200 hover:brightness-95 transition"
            >
              {activeProvidersCount} providers
            </button>
          )}
          {availableModelsCount !== undefined && (
            <button
              type="button"
              onClick={() => onNodeSelect?.({ kind: "ingress", id: "llm", label: "Available Models" })}
              className="px-2 py-0.5 rounded-full bg-sky-50 dark:bg-cyan-500/15 border border-sky-200 dark:border-cyan-400/30 text-sky-700 dark:text-cyan-200 hover:brightness-95 transition"
            >
              {availableModelsCount} models
            </button>
          )}
          <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-400/25 text-emerald-700 dark:text-emerald-300">
            Click any node to inspect
          </span>
        </div>
      </div>

      <svg
        viewBox="0 0 760 334"
        className={`w-full ${compact ? "max-h-[268px]" : "max-h-[340px]"} h-auto select-none`}
        role="img"
        aria-label="Interactive RouteLLM live model and pipeline flow topology diagram"
      >
        <defs>
          <linearGradient id="hubGradV2" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#6366f1" stopOpacity={isLight ? "0.26" : "0.38"} />
            <stop offset="50%" stopColor="#06b6d4" stopOpacity={isLight ? "0.22" : "0.28"} />
            <stop offset="100%" stopColor="#ec4899" stopOpacity={isLight ? "0.18" : "0.24"} />
          </linearGradient>
          <filter id="glowV2" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={isLight ? "2.5" : "4"} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Incoming Fibers: 4 Workload Channels -> 4-Stage Router Core */}
        {ingressNodes.map((src, idx) => {
          const sy = src.y + 22;
          const isHot = hoveredKey === `in:${src.id}` || hoveredKey === null;
          const pathD = `M 178 ${sy} C 228 ${sy}, 238 166, 286 166`;
          return (
            <g key={src.id}>
              <path d={pathD} fill="none" stroke={trackStroke} strokeWidth="1.5" />
              <path
                d={pathD}
                fill="none"
                stroke={src.color}
                strokeOpacity={isHot ? 0.9 : 0.2}
                strokeWidth={hoveredKey === `in:${src.id}` ? 3 : 2.1}
                className={liveStreaming ? (idx % 2 === 0 ? "animate-packet" : "animate-packet-slow") : ""}
              />
            </g>
          );
        })}

        {/* Outgoing Fibers: 4-Stage Router Core -> 7 Live Provider Targets */}
        {targetNodes.map((node, idx) => {
          const pathD = `M 476 166 C 524 166, 536 ${node.y}, 582 ${node.y}`;
          const isHot =
            hoveredKey === `out:${node.id}` ||
            (hoveredKey === null && (node.connected || activeMode === "auto" || activeMode === "compare"));
          return (
            <g key={node.id}>
              <path d={pathD} fill="none" stroke={trackStroke} strokeWidth="1.4" />
              {isHot && (
                <path
                  d={pathD}
                  fill="none"
                  stroke={node.color}
                  strokeOpacity={node.connected || hoveredKey === `out:${node.id}` ? 0.95 : 0.45}
                  strokeWidth={hoveredKey === `out:${node.id}` ? 3 : node.connected ? 2.4 : 1.8}
                  className={liveStreaming ? (idx % 2 === 0 ? "animate-packet" : "animate-packet-slow") : ""}
                />
              )}
            </g>
          );
        })}

        {/* Left Interactive Ingress Workload Nodes */}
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
                width="168"
                height="44"
                rx="12"
                fill={nodeBg}
                stroke={isHov ? src.color : nodeStroke}
                strokeWidth={isHov ? 1.8 : 1}
              />
              <rect x="0" y="8" width="3.5" height="28" rx="2" fill={src.color} />
              <text
                x="14"
                y="19"
                fill={titleFill}
                fontSize="11.2"
                fontWeight="600"
                fontFamily="var(--font-space-grotesk), sans-serif"
              >
                {src.label}
              </text>
              <text
                x="14"
                y="33.5"
                fill={subFill}
                fontSize="9"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                {src.sub}
              </text>
            </g>
          );
        })}

        {/* Center Interactive 4-Stage Router Core */}
        <g transform="translate(286, 68)">
          <rect
            width="190"
            height="196"
            rx="22"
            fill="url(#hubGradV2)"
            stroke={hubStroke}
            strokeWidth="1.5"
            filter="url(#glowV2)"
          />
          <rect
            x="6"
            y="6"
            width="178"
            height="184"
            rx="17"
            fill={hubInnerBg}
            stroke={hubPillStroke}
          />
          <g transform="translate(24, 15) scale(0.30)">
            <path d="M9 38.5 C4.5 31.5 16.5 19.5 34 15 C49 11.2 59.5 15.8 56.8 24.5" stroke="#2563EB" strokeWidth="2.6" strokeLinecap="round" opacity="0.5" fill="none" />
            <path d="M18.5 12 H37.5 C45.2 12 49.5 16.2 49.5 22.5 C49.5 27.6 46.2 31.3 40.6 32.8 L51 51.5 H40.8 L30.8 33.4 C29.8 31.6 30.8 29.5 32.8 29.1 L36.6 28.4 C39.3 27.9 40.8 26.2 40.8 23.6 C40.8 21 39.1 19.4 36.2 19.4 H18.5 C16.6 19.4 15.5 17.8 15.5 15.7 C15.5 13.6 16.6 12 18.5 12 Z" fill={isLight ? "#1D4ED8" : "#38BDF8"} />
            <rect x="16" y="23.5" width="9.8" height="28" rx="4.9" fill={isLight ? "#7C3AED" : "#A855F7"} />
            <path d="M7.5 33.5 C5.2 42.5 19.5 48.2 37.5 42.6 C51.5 38.2 59.5 29.8 56.8 23.5" stroke={isLight ? "#4F46E5" : "#22D3EE"} strokeWidth="3.6" strokeLinecap="round" fill="none" />
          </g>
          <text
            x="105"
            y="29"
            textAnchor="middle"
            fill={hubHeading}
            fontSize="9.5"
            fontWeight="700"
            letterSpacing="1.3"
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
                transform={`translate(16, ${st.y - 11})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredKey(`st:${st.id}`)}
                onMouseLeave={() => setHoveredKey(null)}
                onClick={() => onNodeSelect?.({ kind: "stage", id: st.id, label: st.label })}
              >
                <rect
                  width="158"
                  height="25"
                  rx="8"
                  fill={isActiveStage ? st.color : hubPillBg}
                  fillOpacity={isActiveStage ? 0.2 : 1}
                  stroke={isActiveStage || isHov ? st.color : hubPillStroke}
                  strokeWidth={isActiveStage || isHov ? 1.5 : 1}
                />
                <circle cx="11" cy="12.5" r="3.4" fill={st.color} />
                <text
                  x="21"
                  y="16"
                  fill={hubText}
                  fontSize="9.2"
                  fontWeight={isActiveStage ? "700" : "500"}
                  fontFamily="var(--font-jetbrains-mono), monospace"
                >
                  {st.label}
                </text>
              </g>
            );
          })}
        </g>

        {/* Right Interactive Live Provider Target Nodes */}
        {targetNodes.map((node) => {
          const isHov = hoveredKey === `out:${node.id}`;
          return (
            <g
              key={node.id}
              transform={`translate(582, ${node.y - 18})`}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredKey(`out:${node.id}`)}
              onMouseLeave={() => setHoveredKey(null)}
              onClick={() => onNodeSelect?.({ kind: "provider", id: node.id, label: node.label })}
            >
              <rect
                width="168"
                height="36"
                rx="10"
                fill={nodeBg}
                stroke={isHov || node.connected ? node.color : nodeStroke}
                strokeWidth={isHov ? 1.8 : node.connected ? 1.3 : 1}
              />
              <circle
                cx="14"
                cy="18"
                r="4"
                fill={node.connected ? (node.healthy ? "#10b981" : "#f43f5e") : node.color}
              />
              <text
                x="25"
                y="15.5"
                fill={titleFill}
                fontSize="10.8"
                fontWeight="600"
                fontFamily="var(--font-space-grotesk), sans-serif"
              >
                {node.label}
              </text>
              <text
                x="25"
                y="28"
                fill={subFill}
                fontSize="8.5"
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
