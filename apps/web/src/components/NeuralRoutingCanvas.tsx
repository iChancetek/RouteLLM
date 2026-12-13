"use client";

import React from "react";
import { useTheme } from "@/context/ThemeContext";

interface NeuralRoutingCanvasProps {
  compact?: boolean;
  activeMode?: "auto" | "direct" | "compare";
  activeProvidersCount?: number;
  availableModelsCount?: number;
}

const TARGET_NODES = [
  { label: "OpenAI", sub: "GPT / o-series", y: 34, darkColor: "#34d399", lightColor: "#059669" },
  { label: "Anthropic", sub: "Claude Native", y: 78, darkColor: "#f59e0b", lightColor: "#d97706" },
  { label: "Google", sub: "Gemini Native", y: 122, darkColor: "#38bdf8", lightColor: "#0284c7" },
  { label: "DeepSeek", sub: "Reasoner / Chat", y: 166, darkColor: "#818cf8", lightColor: "#4f46e5" },
  { label: "Moonshot", sub: "Kimi Global/CN", y: 210, darkColor: "#22d3ee", lightColor: "#0891b2" },
  { label: "Z.ai / GLM", sub: "GLM Intl/CN", y: 254, darkColor: "#c084fc", lightColor: "#7c3aed" },
  {
    label: "Llama / vLLM",
    sub: "Groq · Together · Self",
    y: 298,
    darkColor: "#fb7185",
    lightColor: "#e11d48",
  },
];

export function NeuralRoutingCanvas({
  compact = false,
  activeMode = "auto",
  activeProvidersCount,
  availableModelsCount,
}: NeuralRoutingCanvasProps) {
  const { isLight } = useTheme();

  const nodeBg = isLight ? "rgba(255,255,255,0.96)" : "rgba(10,15,28,0.88)";
  const nodeStroke = isLight ? "rgba(15,23,42,0.12)" : "rgba(255,255,255,0.11)";
  const titleFill = isLight ? "#0f172a" : "#f8fafc";
  const subFill = isLight ? "#64748b" : "#94a3b8";
  const trackStroke = isLight ? "rgba(15,23,42,0.11)" : "rgba(148,163,184,0.16)";
  const hubInnerBg = isLight ? "rgba(255,255,255,0.94)" : "rgba(5,9,18,0.88)";
  const hubStroke = isLight ? "rgba(79,70,229,0.42)" : "rgba(34,211,238,0.45)";
  const hubPillBg = isLight ? "rgba(241,245,249,0.95)" : "rgba(255,255,255,0.04)";
  const hubPillStroke = isLight ? "rgba(15,23,42,0.09)" : "rgba(255,255,255,0.08)";
  const hubText = isLight ? "#1e293b" : "#e2e8f0";
  const hubHeading = isLight ? "#4f46e5" : "#22d3ee";

  return (
    <div className="relative rounded-2xl future-glass overflow-hidden p-4 sm:p-5">
      <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-48 rounded-full bg-indigo-500/10 dark:bg-cyan-500/15 blur-3xl" />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-500 dark:bg-cyan-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-500 dark:bg-cyan-400" />
          </span>
          <span className="text-[11px] font-mono uppercase tracking-widest text-indigo-600 dark:text-cyan-300 font-semibold">
            Neural Routing Topology · {activeMode.toUpperCase()} MODE
          </span>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono text-slate-600 dark:text-slate-400">
          {activeProvidersCount !== undefined && (
            <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-200">
              {activeProvidersCount} providers
            </span>
          )}
          {availableModelsCount !== undefined && (
            <span className="px-2 py-0.5 rounded-full bg-sky-50 dark:bg-white/[0.04] border border-sky-200 dark:border-white/[0.08] text-sky-700 dark:text-cyan-300">
              {availableModelsCount} models
            </span>
          )}
          <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-400/25 text-emerald-700 dark:text-emerald-300">
            Circuit Breakers Armed
          </span>
        </div>
      </div>

      <svg
        viewBox="0 0 720 332"
        className={`w-full ${compact ? "max-h-[250px]" : "max-h-[320px]"} h-auto select-none`}
        role="img"
        aria-label="RouteLLM multi-provider neural routing fabric diagram"
      >
        <defs>
          <linearGradient id="hubGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#6366f1" stopOpacity={isLight ? "0.24" : "0.35"} />
            <stop offset="100%" stopColor="#06b6d4" stopOpacity={isLight ? "0.2" : "0.25"} />
          </linearGradient>
          <linearGradient id="beamIn" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.25" />
            <stop offset="50%" stopColor={isLight ? "#4f46e5" : "#22d3ee"} stopOpacity="0.95" />
            <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.25" />
          </linearGradient>
          <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={isLight ? "2.5" : "4"} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Incoming Fibers: Client -> 3-Layer Router */}
        {[92, 166, 240].map((sy, idx) => (
          <g key={sy}>
            <path
              d={`M 164 ${sy} C 220 ${sy}, 228 166, 282 166`}
              fill="none"
              stroke={trackStroke}
              strokeWidth="1.5"
            />
            <path
              d={`M 164 ${sy} C 220 ${sy}, 228 166, 282 166`}
              fill="none"
              stroke="url(#beamIn)"
              strokeWidth="2.2"
              className={idx === 1 ? "animate-packet" : "animate-packet-slow"}
            />
          </g>
        ))}

        {/* Outgoing Fibers: 3-Layer Router -> 7 Provider Hubs */}
        {TARGET_NODES.map((node, idx) => {
          const pathD = `M 442 166 C 495 166, 505 ${node.y}, 556 ${node.y}`;
          const highlighted =
            activeMode === "compare" || activeMode === "auto" || idx === 0;
          const color = isLight ? node.lightColor : node.darkColor;
          return (
            <g key={node.label}>
              <path d={pathD} fill="none" stroke={trackStroke} strokeWidth="1.4" />
              {highlighted && (
                <path
                  d={pathD}
                  fill="none"
                  stroke={color}
                  strokeOpacity="0.88"
                  strokeWidth="2.2"
                  className={idx % 2 === 0 ? "animate-packet" : "animate-packet-slow"}
                />
              )}
            </g>
          );
        })}

        {/* Left Ingress Nodes */}
        {[
          { label: "Apps & Agents", sub: "SDK / OpenAI API", y: 68 },
          { label: "Unified Gateway", sub: "/v1/chat · /v1/responses", y: 142 },
          { label: "RAG & Multimodal", sub: "Firestore Vector Search", y: 216 },
        ].map((src) => (
          <g key={src.label} transform={`translate(12, ${src.y})`}>
            <rect width="152" height="48" rx="12" fill={nodeBg} stroke={nodeStroke} />
            <text
              x="14"
              y="21"
              fill={titleFill}
              fontSize="11.5"
              fontWeight="600"
              fontFamily="var(--font-space-grotesk), sans-serif"
            >
              {src.label}
            </text>
            <text
              x="14"
              y="36"
              fill={subFill}
              fontSize="9.5"
              fontFamily="var(--font-jetbrains-mono), monospace"
            >
              {src.sub}
            </text>
          </g>
        ))}

        {/* Center 3-Layer Router Core */}
        <g transform="translate(282, 86)">
          <rect
            width="160"
            height="160"
            rx="20"
            fill="url(#hubGrad)"
            stroke={hubStroke}
            strokeWidth="1.4"
            filter="url(#glow)"
          />
          <rect
            x="6"
            y="6"
            width="148"
            height="148"
            rx="15"
            fill={hubInnerBg}
            stroke={hubPillStroke}
          />
          <g transform="translate(22, 17) scale(0.32)">
            <path d="M9 38.5 C4.5 31.5 16.5 19.5 34 15 C49 11.2 59.5 15.8 56.8 24.5" stroke="#2563EB" strokeWidth="2.6" strokeLinecap="round" opacity="0.5" fill="none" />
            <path d="M18.5 12 H37.5 C45.2 12 49.5 16.2 49.5 22.5 C49.5 27.6 46.2 31.3 40.6 32.8 L51 51.5 H40.8 L30.8 33.4 C29.8 31.6 30.8 29.5 32.8 29.1 L36.6 28.4 C39.3 27.9 40.8 26.2 40.8 23.6 C40.8 21 39.1 19.4 36.2 19.4 H18.5 C16.6 19.4 15.5 17.8 15.5 15.7 C15.5 13.6 16.6 12 18.5 12 Z" fill={isLight ? "#1D4ED8" : "#38BDF8"} />
            <rect x="16" y="23.5" width="9.8" height="28" rx="4.9" fill={isLight ? "#7C3AED" : "#A855F7"} />
            <path d="M7.5 33.5 C5.2 42.5 19.5 48.2 37.5 42.6 C51.5 38.2 59.5 29.8 56.8 23.5" stroke={isLight ? "#4F46E5" : "#22D3EE"} strokeWidth="3.6" strokeLinecap="round" fill="none" />
          </g>
          <text
            x="92"
            y="32"
            textAnchor="middle"
            fill={hubHeading}
            fontSize="9.5"
            fontWeight="700"
            letterSpacing="1.4"
            fontFamily="var(--font-jetbrains-mono), monospace"
          >
            ROUTELLM CORE
          </text>
          {[
            { t: "L1 · Policy Authority", c: isLight ? "#059669" : "#34d399", y: 62 },
            { t: "L2 · Zero-LLM Scoring", c: isLight ? "#0284c7" : "#38bdf8", y: 94 },
            { t: "L3 · Failover & OTel", c: isLight ? "#7c3aed" : "#a855f7", y: 126 },
          ].map((layer) => (
            <g key={layer.t} transform={`translate(16, ${layer.y - 16})`}>
              <rect
                width="128"
                height="24"
                rx="7"
                fill={hubPillBg}
                stroke={hubPillStroke}
              />
              <circle cx="11" cy="12" r="3.2" fill={layer.c} />
              <text
                x="21"
                y="15.5"
                fill={hubText}
                fontSize="9.5"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                {layer.t}
              </text>
            </g>
          ))}
        </g>

        {/* Right Provider Target Nodes */}
        {TARGET_NODES.map((node) => {
          const color = isLight ? node.lightColor : node.darkColor;
          return (
            <g key={node.label} transform={`translate(556, ${node.y - 18})`}>
              <rect width="152" height="36" rx="10" fill={nodeBg} stroke={nodeStroke} />
              <circle cx="14" cy="18" r="4" fill={color} />
              <text
                x="26"
                y="16"
                fill={titleFill}
                fontSize="11"
                fontWeight="600"
                fontFamily="var(--font-space-grotesk), sans-serif"
              >
                {node.label}
              </text>
              <text
                x="26"
                y="28"
                fill={subFill}
                fontSize="8.8"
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
