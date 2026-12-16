"use client";

import React, { useMemo, useState } from "react";
import { ChartDatum } from "@/lib/live-telemetry";
import { UsageMeteringRecord } from "@/lib/types";

interface InteractiveDonutChartProps {
  data: ChartDatum[];
  centerLabel?: string;
  centerUnit?: string;
  emptyText?: string;
  size?: number;
  onSliceClick?: (item: ChartDatum) => void;
}

export function InteractiveDonutChart({
  data,
  centerLabel = "Total",
  centerUnit = "",
  emptyText = "Awaiting live Firestore traffic.",
  size = 190,
  onSliceClick,
}: InteractiveDonutChartProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const total = useMemo(() => data.reduce((sum, d) => sum + Math.max(0, d.value), 0), [data]);
  const hovered = useMemo(
    () => data.find((d) => d.id === hoveredId) ?? null,
    [data, hoveredId]
  );

  if (data.length === 0 || total <= 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 px-4 text-center rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-dashed border-slate-200 dark:border-white/[0.08]">
        <div className="w-12 h-12 rounded-full border-4 border-slate-200 dark:border-slate-800 border-t-indigo-500/50 mb-2.5" />
        <p className="text-xs text-slate-500 dark:text-slate-400">{emptyText}</p>
      </div>
    );
  }

  const strokeWidth = 24;
  const radius = (size - strokeWidth - 12) / 2;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;
  const slices = data.map((d) => {
    const pct = d.value / total;
    const dashLen = Math.max(2, pct * circumference - 2);
    const dashOffset = -cumulative * circumference;
    cumulative += pct;
    return { item: d, pct, dashLen, dashOffset };
  });

  const displayValue = hovered ? hovered.value.toLocaleString() : total.toLocaleString();
  const displayCaption = hovered
    ? `${(hovered.value / total * 100).toFixed(0)}% · ${hovered.label}`
    : `${centerLabel}${centerUnit ? ` (${centerUnit})` : ""}`;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90 overflow-visible"
          role="img"
          aria-label="Interactive distribution donut chart"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            className="text-slate-100 dark:text-white/[0.05]"
            strokeWidth={strokeWidth}
          />
          {slices.map(({ item, dashLen, dashOffset }) => {
            const isActive = hoveredId === item.id;
            const dimmed = hoveredId !== null && !isActive;
            return (
              <circle
                key={item.id}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={item.color}
                strokeWidth={isActive ? strokeWidth + 5 : strokeWidth}
                strokeDasharray={`${dashLen} ${circumference}`}
                strokeDashoffset={dashOffset}
                strokeLinecap="round"
                opacity={dimmed ? 0.35 : 0.96}
                className="transition-all duration-300 cursor-pointer"
                onMouseEnter={() => setHoveredId(item.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSliceClick?.(item)}
              />
            );
          })}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-5 text-center">
          <span className="font-display text-2xl font-bold text-slate-950 dark:text-white tabular-nums leading-none">
            {displayValue}
          </span>
          <span className="mt-1 text-[10.5px] font-medium text-slate-500 dark:text-slate-400 line-clamp-2 max-w-[115px]">
            {displayCaption}
          </span>
        </div>
      </div>

      {/* Interactive Clickable Legend */}
      <div className="flex-1 w-full space-y-1.5 min-w-0">
        {slices.map(({ item, pct }) => {
          const isActive = hoveredId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onMouseEnter={() => setHoveredId(item.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => onSliceClick?.(item)}
              className={`w-full text-left px-2.5 py-1.5 rounded-xl border transition flex items-center justify-between gap-2 text-xs ${isActive
                  ? "bg-indigo-50/90 dark:bg-white/[0.08] border-indigo-300 dark:border-cyan-400/40 shadow-sm"
                  : "bg-slate-50/70 dark:bg-white/[0.02] border-slate-200/70 dark:border-white/[0.05] hover:border-slate-300 dark:hover:border-white/[0.15]"
                }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 shadow-sm"
                  style={{ backgroundColor: item.color }}
                />
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 dark:text-white truncate text-[11.5px]">
                    {item.label}
                  </p>
                  {item.sublabel && (
                    <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {item.sublabel}
                    </p>
                  )}
                </div>
              </div>
              <div className="text-right shrink-0 font-mono">
                <span className="text-[11.5px] font-semibold text-slate-900 dark:text-white tabular-nums">
                  {item.value.toLocaleString()}
                </span>
                <span className="ml-1.5 text-[10px] text-slate-500">
                  {(pct * 100).toFixed(0)}%
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface InteractiveBarChartProps {
  data: ChartDatum[];
  unit?: string;
  emptyText?: string;
  onBarClick?: (item: ChartDatum) => void;
}

export function InteractiveBarChart({
  data,
  unit = "",
  emptyText = "Execute a request to populate live bar metrics.",
  onBarClick,
}: InteractiveBarChartProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const maxVal = useMemo(() => Math.max(1, ...data.map((d) => d.value)), [data]);

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 px-4 text-center rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-dashed border-slate-200 dark:border-white/[0.08]">
        <p className="text-xs text-slate-500 dark:text-slate-400">{emptyText}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {data.map((item) => {
        const pct = Math.max(6, Math.round((item.value / maxVal) * 100));
        const isActive = hoveredId === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onMouseEnter={() => setHoveredId(item.id)}
            onMouseLeave={() => setHoveredId(null)}
            onClick={() => onBarClick?.(item)}
            className={`w-full text-left p-2 rounded-xl border transition space-y-1.5 ${isActive
                ? "bg-indigo-50/70 dark:bg-white/[0.06] border-indigo-300 dark:border-cyan-400/40"
                : "bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-white/[0.03]"
              }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              <div className="min-w-0 flex items-center gap-2">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span className="font-semibold text-slate-900 dark:text-white truncate font-mono">
                  {item.label}
                </span>
                {item.sublabel && (
                  <span className="hidden sm:inline text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {item.sublabel}
                  </span>
                )}
              </div>
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums shrink-0">
                {item.value.toLocaleString()}
                {unit ? ` ${unit}` : ""}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${pct}%`,
                  background: `linear-gradient(90deg, ${item.color}, ${item.gradientTo ?? item.color})`,
                  boxShadow: isActive ? `0 0 12px ${item.color}66` : undefined,
                }}
              />
            </div>
          </button>
        );
      })}
    </div>
  );
}

interface RealtimeLatencySparkBarsProps {
  records: UsageMeteringRecord[];
  onSelectRequest?: (record: UsageMeteringRecord) => void;
}

export function RealtimeLatencySparkBars({
  records,
  onSelectRequest,
}: RealtimeLatencySparkBarsProps) {
  const [hovered, setHovered] = useState<UsageMeteringRecord | null>(null);
  const recent = useMemo(() => records.slice(0, 24).reverse(), [records]);
  const maxLatency = useMemo(
    () => Math.max(100, ...recent.map((r) => r.latencyMs || 0)),
    [recent]
  );

  if (recent.length === 0) {
    return (
      <div className="h-24 rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-dashed border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-xs text-slate-500">
        Live latency pulse bars will animate here as requests stream through the gateway.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 min-h-[18px]">
        {hovered ? (
          <span className="text-indigo-700 dark:text-cyan-300 font-semibold truncate">
            {hovered.servingProvider}/{hovered.modelId} · {Math.round(hovered.latencyMs)} ms ·{" "}
            {hovered.totalTokens} tok · {hovered.status}
          </span>
        ) : (
          <span>Last {recent.length} live routed executions (click any bar for trace)</span>
        )}
        <span>Peak {Math.round(maxLatency)} ms</span>
      </div>

      <div className="h-24 px-2 pt-3 pb-1 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200/80 dark:border-white/[0.07] flex items-end gap-1.5">
        {recent.map((rec) => {
          const pct = Math.max(12, Math.round(((rec.latencyMs || 0) / maxLatency) * 100));
          const isFailed = rec.status !== "succeeded";
          const isHov = hovered?.usageId === rec.usageId;
          return (
            <button
              key={rec.usageId}
              type="button"
              onMouseEnter={() => setHovered(rec)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectRequest?.(rec)}
              title={`${rec.servingProvider}/${rec.modelId} — ${Math.round(rec.latencyMs)} ms`}
              className="flex-1 h-full flex items-end group focus:outline-none"
            >
              <span
                className="w-full rounded-t-md transition-all duration-300"
                style={{
                  height: `${pct}%`,
                  background: isFailed
                    ? "linear-gradient(180deg, #f43f5e, #e11d48)"
                    : "linear-gradient(180deg, #06b6d4, #4f46e5)",
                  opacity: hovered && !isHov ? 0.45 : 1,
                  transform: isHov ? "scaleY(1.06)" : undefined,
                }}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

