"use client";

import React, { useId } from "react";

interface RouteLLMMarkProps {
  className?: string;
}

/**
 * Seamless, transparent-background vectorized RouteLLM "R + Orbital Ring" mark.
 * Blends naturally into both Porcelain Light Mode and Obsidian Dark Mode surfaces.
 */
export function RouteLLMMark({ className = "w-8 h-8" }: RouteLLMMarkProps) {
  const uid = useId().replace(/:/g, "");
  const topGradId = `rTop-${uid}`;
  const stemGradId = `rStem-${uid}`;
  const orbitGradId = `rOrbit-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={topGradId} x1="14" y1="10" x2="50" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22D3EE" />
          <stop offset="48%" stopColor="#1D4ED8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id={stemGradId} x1="16" y1="24" x2="28" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366F1" />
          <stop offset="55%" stopColor="#A855F7" />
          <stop offset="100%" stopColor="#E879F9" />
        </linearGradient>
        <linearGradient id={orbitGradId} x1="4" y1="42" x2="60" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7C3AED" />
          <stop offset="50%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
      </defs>
      {/* Back orbital arc */}
      <path
        d="M9 38.5 C4.5 31.5 16.5 19.5 34 15 C49 11.2 59.5 15.8 56.8 24.5"
        stroke={`url(#${orbitGradId})`}
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.45"
      />
      {/* Upper R + sweeping diagonal leg */}
      <path
        d="M18.5 12 H37.5 C45.2 12 49.5 16.2 49.5 22.5 C49.5 27.6 46.2 31.3 40.6 32.8 L51 51.5 H40.8 L30.8 33.4 C29.8 31.6 30.8 29.5 32.8 29.1 L36.6 28.4 C39.3 27.9 40.8 26.2 40.8 23.6 C40.8 21 39.1 19.4 36.2 19.4 H18.5 C16.6 19.4 15.5 17.8 15.5 15.7 C15.5 13.6 16.6 12 18.5 12 Z"
        fill={`url(#${topGradId})`}
      />
      {/* Split rounded left stem */}
      <rect x="16" y="23.5" width="9.8" height="28" rx="4.9" fill={`url(#${stemGradId})`} />
      {/* Front orbital swoosh */}
      <path
        d="M7.5 33.5 C5.2 42.5 19.5 48.2 37.5 42.6 C51.5 38.2 59.5 29.8 56.8 23.5"
        stroke={`url(#${orbitGradId})`}
        strokeWidth="3.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface RouteLLMLogoProps {
  subtitle?: string;
  size?: "sm" | "md" | "lg";
  showTagline?: boolean;
}

/**
 * Blended native brand lockup (transparent, zero sticker box/border).
 */
export function RouteLLMLogo({
  subtitle,
  size = "md",
  showTagline = false,
}: RouteLLMLogoProps) {
  const markSize =
    size === "lg" ? "w-10 h-10" : size === "sm" ? "w-7 h-7" : "w-8 h-8";
  const textSize =
    size === "lg"
      ? "text-xl"
      : size === "sm"
      ? "text-[15px]"
      : "text-lg";

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <RouteLLMMark className={`${markSize} shrink-0 drop-shadow-[0_2px_10px_rgba(37,99,235,0.22)]`} />
      <div className="leading-none">
        <span
          className={`font-display ${textSize} font-bold tracking-tight text-[#0A1342] dark:text-white`}
        >
          Route<span className="font-semibold text-[#3B28CC] dark:text-cyan-400">LLM</span>
        </span>
        {showTagline ? (
          <p className="mt-0.5 text-[8.5px] font-mono font-medium uppercase tracking-[0.2em] text-slate-600 dark:text-slate-400">
            One Gateway. Every Model.
          </p>
        ) : subtitle ? (
          <p className="mt-0.5 text-[9px] font-mono uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
            {subtitle}
          </p>
        ) : null}
      </div>
    </div>
  );
}
