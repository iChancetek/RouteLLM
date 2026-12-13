"use client";

import React from "react";

interface NeuralRoutingCanvasProps {
  compact?: boolean;
  activeMode?: "auto" | "direct" | "compare";
  activeProvidersCount?: number;
  availableModelsCount?: number;
}

const TARGET_NODES = [
  { label: "OpenAI", sub: "GPT / o-series", y: 34, color: "#34d399" },
  { label: "Anthropic", sub: "Claude Native", y: 78, color: "#f59e0b" },
  { label: "Google", sub: "Gemini Native", y: 122, color: "#38bdf8" },
  { label: "DeepSeek", sub: "Reasoner / Chat", y: 166, color: "#818cf8" },
  { label: "Moonshot", sub: "Kimi Global/CN", y: 210, color: "#22d3ee" },
  { label: "Z.ai / GLM", sub: "GLM Intl/CN", y: 254, color: "#c084fc" },
  { label: "Llama / vLLM", sub: "Groq · Together · Self", y: 298, color: "#fb7185" },
];

export function NeuralRoutingCanvas({
  compact = false,
  activeMode = "auto",
  activeProvidersCount,
  availableModelsCount,
}: NeuralRoutingCanvasProps) {
  return (
    <div className="relative rounded-2xl future-glass overflow-hidden p-4 sm:p-5">
      <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-48 rounded-full bg-cyan-500/15 blur-3xl" />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-cyan-400" />
          </span>
          <span className="text-[11px] font-mono uppercase tracking-widest text-cyan-300">
            Neural Routing Topology · {activeMode.toUpperCase()} MODE
          </span>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
          {activeProvidersCount !== undefined && (
            <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-slate-200">
              {activeProvidersCount} providers
            </span>
          )}
          {availableModelsCount !== undefined && (
            <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-cyan-300">
              {availableModelsCount} models
            </span>
          )}
          <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-400/25 text-emerald-300">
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
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.25" />
          </linearGradient>
          <linearGradient id="beamIn" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.2" />
            <stop offset="50%" stopColor="#22d3ee" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0.2" />
          </linearGradient>
          <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="4" result="blur" />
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
              stroke="rgba(148,163,184,0.16)"
              strokeWidth="1.5"
            />
            <path
              d={`M 164 ${sy} C 220 ${sy}, 228 166, 282 166`}
              fill="none"
              stroke="url(#beamIn)"
              strokeWidth="2"
              className={idx === 1 ? "animate-packet" : "animate-packet-slow"}
            />
          </g>
        ))}

        {/* Outgoing Fibers: 3-Layer Router -> 7 Provider Hubs */}
        {TARGET_NODES.map((node, idx) => {
          const pathD = `M 442 166 C 495 166, 505 ${node.y}, 556 ${node.y}`;
          const highlighted =
            activeMode === "compare" || activeMode === "auto" || idx === 0;
          return (
            <g key={node.label}>
              <path
                d={pathD}
                fill="none"
                stroke="rgba(148,163,184,0.14)"
                strokeWidth="1.4"
              />
              {highlighted && (
                <path
                  d={pathD}
                  fill="none"
                  stroke={node.color}
                  strokeOpacity="0.85"
                  strokeWidth="2"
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
            <rect
              width="152"
              height="48"
              rx="12"
              fill="rgba(10,15,28,0.88)"
              stroke="rgba(255,255,255,0.11)"
            />
            <text
              x="14"
              y="21"
              fill="#f8fafc"
              fontSize="11.5"
              fontWeight="600"
              fontFamily="var(--font-space-grotesk), sans-serif"
            >
              {src.label}
            </text>
            <text
              x="14"
              y="36"
              fill="#94a3b8"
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
            stroke="rgba(34,211,238,0.45)"
            strokeWidth="1.4"
            filter="url(#glow)"
          />
          <rect
            x="6"
            y="6"
            width="148"
            height="148"
            rx="15"
            fill="rgba(5,9,18,0.88)"
            stroke="rgba(255,255,255,0.08)"
          />
          <text
            x="80"
            y="34"
            textAnchor="middle"
            fill="#22d3ee"
            fontSize="9.5"
            fontWeight="600"
            letterSpacing="1.6"
            fontFamily="var(--font-jetbrains-mono), monospace"
          >
            ROUTELLM CORE
          </text>
          {[
            { t: "L1 · Policy Authority", c: "#34d399", y: 62 },
            { t: "L2 · Zero-LLM Scoring", c: "#38bdf8", y: 94 },
            { t: "L3 · Failover & OTel", c: "#a855f7", y: 126 },
          ].map((layer) => (
            <g key={layer.t} transform={`translate(16, ${layer.y - 16})`}>
              <rect
                width="128"
                height="24"
                rx="7"
                fill="rgba(255,255,255,0.04)"
                stroke="rgba(255,255,255,0.08)"
              />
              <circle cx="11" cy="12" r="3.2" fill={layer.c} />
              <text
                x="21"
                y="15.5"
                fill="#e2e8f0"
                fontSize="9.5"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                {layer.t}
              </text>
            </g>
          ))}
        </g>

        {/* Right Provider Target Nodes */}
        {TARGET_NODES.map((node) => (
          <g key={node.label} transform={`translate(556, ${node.y - 18})`}>
            <rect
              width="152"
              height="36"
              rx="10"
              fill="rgba(10,15,28,0.9)"
              stroke="rgba(255,255,255,0.1)"
            />
            <circle cx="14" cy="18" r="4" fill={node.color} />
            <text
              x="26"
              y="16"
              fill="#f8fafc"
              fontSize="11"
              fontWeight="600"
              fontFamily="var(--font-space-grotesk), sans-serif"
            >
              {node.label}
            </text>
            <text
              x="26"
              y="28"
              fill="#94a3b8"
              fontSize="8.8"
              fontFamily="var(--font-jetbrains-mono), monospace"
            >
              {node.sub}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

