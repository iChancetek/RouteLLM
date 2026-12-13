"use client";

import React, { useId } from "react";

interface RouteLLMMarkProps {
  className?: string;
}

/**
 * Vectorized RouteLLM "R + Orbital Ring" brand mark.
 * Smooth gradient geometry engineered for 16px-64px sharpness in Light & Dark modes.
 */
export function RouteLLMMark({ className = "w-8 h-8" }: RouteLLMMarkProps) {
  const uid = useId().replace(/:/g, "");
  const rGradId = `routellm-r-${uid}`;
  const orbitGradId = `routellm-orbit-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={rGradId} x1="16" y1="12" x2="50" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22D3EE" />
          <stop offset="50%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient id={orbitGradId} x1="6" y1="42" x2="58" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9333EA" />
          <stop offset="50%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
      </defs>
      {/* Back orbital arc */}
      <path
        d="M9 39.5 C5.5 33 17 21 33.5 16.5 C47.5 12.8 57.5 17 55.5 25"
        stroke={`url(#${orbitGradId})`}
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.45"
      />
      {/* Stylized RouteLLM R */}
      <path
        d="M20.5 13.5 H37 C44.5 13.5 48.8 17.6 48.8 23.6 C48.8 28.8 45.6 32.3 40.2 33.6 L49.5 50.5 H39.6 L31.6 35 H27.2 V50.5 H18 V31.8 C18 27.6 21.4 26 25.6 26 H36 C38.4 26 39.7 24.9 39.7 23.2 C39.7 21.5 38.4 20.4 36 20.4 H18.8 V15.4 C18.8 14.3 19.5 13.5 20.5 13.5 Z"
        fill={`url(#${rGradId})`}
      />
      {/* Front orbital swoosh */}
      <path
        d="M8.5 34.5 C6.5 43.2 20 48.5 37.2 43.2 C50.5 39 58.2 30.6 55.5 24"
        stroke={`url(#${orbitGradId})`}
        strokeWidth="3.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface RouteLLMLogoProps {
  subtitle?: string;
  size?: "sm" | "md";
}

export function RouteLLMLogo({ subtitle, size = "md" }: RouteLLMLogoProps) {
  const boxSize = size === "sm" ? "w-8 h-8 rounded-xl" : "w-9 h-9 rounded-xl";
  const innerRadius = size === "sm" ? "rounded-[11px]" : "rounded-[11px]";
  const markSize = size === "sm" ? "w-5 h-5" : "w-6 h-6";
  const textSize = size === "sm" ? "text-sm" : "text-base";

  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`${boxSize} bg-gradient-to-br from-indigo-500/35 via-cyan-400/35 to-violet-500/35 p-[1px] shadow-md shadow-indigo-500/15 shrink-0`}
      >
        <div
          className={`w-full h-full ${innerRadius} bg-white dark:bg-[#070B14] flex items-center justify-center`}
        >
          <RouteLLMMark className={markSize} />
        </div>
      </div>
      <div className="leading-tight">
        <span
          className={`font-display ${textSize} font-bold tracking-tight text-slate-950 dark:text-white`}
        >
          Route<span className="font-semibold text-indigo-600 dark:text-cyan-400">LLM</span>
        </span>
        {subtitle && (
          <p className="text-[9.5px] font-mono uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}

