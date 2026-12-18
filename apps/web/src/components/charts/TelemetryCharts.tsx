"use client";

import React, { useMemo, useState } from "react";
import {
  ChartDatum,
  PRIMARY_RBY_PALETTE,
  formatCompactDateTimeStamp,
} from "@/lib/live-telemetry";
import { UsageMeteringRecord } from "@/lib/types";

interface InteractiveDonutChartProps {
  data: ChartDatum[];
  centerLabel?: string;
  centerUnit?: string;
  emptyText?: string;
  size?: number;
  onSliceClick?: (item: ChartDatum) => void;
}

/**
 * 3D-Inspired Dimensional Donut Visualization using Enterprise Red, Blue, and Yellow styling.
 * Synchronizes identically with underlying reconciled analytics and renders clear 13-15px legends.
 */
export function InteractiveDonutChart({
  data,
  centerLabel = "Total",
  centerUnit = "",
  emptyText = "Awaiting live Firestore traffic.",
  size = 224,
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
      <div className="flex flex-col items-center justify-center py-10 px-5 text-center rounded-2xl bg-slate-50/80 dark:bg-white/[0.025] border border-dashed border-slate-300 dark:border-white/[0.1]">
        <div className="w-14 h-14 rounded-full border-4 border-slate-200 dark:border-slate-800 border-t-blue-600 border-r-red-500 border-b-yellow-400 mb-3" />
        <p className="text-sm text-slate-600 dark:text-slate-400">{emptyText}</p>
      </div>
    );
  }

  const strokeWidth = 30;
  const radius = (size - strokeWidth - 20) / 2;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;
  const slices = data.map((d, idx) => {
    const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
    const pct = d.value / total;
    const dashLen = Math.max(3, pct * circumference - 2.5);
    const dashOffset = -cumulative * circumference;
    cumulative += pct;
    return {
      item: d,
      pct,
      dashLen,
      dashOffset,
      fillColor: d.color || pal.hex,
      depthColor: d.depthColor || pal.depth,
      gradId: `donut3d-${idx}-${d.id.replace(/[^a-zA-Z0-9]/g, "")}`,
      toColor: d.gradientTo || pal.to,
    };
  });

  const displayValue = hovered ? hovered.value.toLocaleString() : total.toLocaleString();
  const displayCaption = hovered
    ? `${((hovered.value / total) * 100).toFixed(1)}% · ${hovered.label}`
    : `${centerLabel}${centerUnit ? ` (${centerUnit})` : ""}`;

  return (
    <div className="flex flex-col lg:flex-row items-center gap-6 chart-3d-stage">
      {/* 3D Extruded Dimensional Donut */}
      <div
        className="relative shrink-0 chart-3d-donut"
        style={{ width: size, height: size + 10 }}
      >
        <svg
          width={size}
          height={size + 10}
          viewBox={`0 0 ${size} ${size + 10}`}
          className="overflow-visible"
          role="img"
          aria-label="3D-inspired interactive traffic distribution chart"
        >
          <defs>
            {slices.map((s) => (
              <linearGradient key={s.gradId} id={s.gradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={s.toColor} />
                <stop offset="100%" stopColor={s.fillColor} />
              </linearGradient>
            ))}
          </defs>

          {/* 3D Lower Extrusion Depth Layer */}
          <g transform={`translate(0, 8) rotate(-90 ${size / 2} ${size / 2})`}>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="currentColor"
              className="text-slate-200 dark:text-slate-900"
              strokeWidth={strokeWidth}
            />
            {slices.map((s) => {
              const isActive = hoveredId === s.item.id;
              const dimmed = hoveredId !== null && !isActive;
              return (
                <circle
                  key={`depth-${s.item.id}`}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={s.depthColor}
                  strokeWidth={isActive ? strokeWidth + 5 : strokeWidth}
                  strokeDasharray={`${s.dashLen} ${circumference}`}
                  strokeDashoffset={s.dashOffset}
                  strokeLinecap="butt"
                  opacity={dimmed ? 0.3 : 0.92}
                  className="transition-all duration-300"
                />
              );
            })}
          </g>

          {/* Top Illuminated Face Layer */}
          <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
            {slices.map((s) => {
              const isActive = hoveredId === s.item.id;
              const dimmed = hoveredId !== null && !isActive;
              return (
                <circle
                  key={`face-${s.item.id}`}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={`url(#${s.gradId})`}
                  strokeWidth={isActive ? strokeWidth + 5 : strokeWidth}
                  strokeDasharray={`${s.dashLen} ${circumference}`}
                  strokeDashoffset={s.dashOffset}
                  strokeLinecap="butt"
                  opacity={dimmed ? 0.35 : 1}
                  className="transition-all duration-300 cursor-pointer"
                  onMouseEnter={() => setHoveredId(s.item.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onSliceClick?.(s.item)}
                />
              );
            })}
            {/* Subtle specular bevel rim */}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius + strokeWidth / 2 - 2}
              fill="none"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1.5"
              className="pointer-events-none"
            />
          </g>
        </svg>

        {/* Center Readout */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center justify-center px-6 text-center"
          style={{ height: size }}
        >
          <span className="font-display text-3xl font-bold text-slate-950 dark:text-white tabular-nums leading-none">
            {displayValue}
          </span>
          <span className="mt-1.5 text-[13px] font-semibold text-slate-600 dark:text-slate-300 line-clamp-2 max-w-[130px] leading-snug">
            {displayCaption}
          </span>
        </div>
      </div>

      {/* Interactive Dynamic Legend (13-15px Readable) */}
      <div className="flex-1 w-full space-y-2 min-w-0">
        {hovered && (hovered.totalTokens != null || hovered.costUsd !== undefined) && (
          <div className="p-3 rounded-xl bg-blue-50/80 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-400/30 text-[13px] flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-950 dark:text-white">{hovered.label}</span>
            <div className="flex flex-wrap items-center gap-3 font-mono text-slate-700 dark:text-slate-200">
              {hovered.requests != null && <span>{hovered.requests} req</span>}
              {hovered.totalTokens != null && (
                <span>{hovered.totalTokens.toLocaleString()} tok</span>
              )}
              <span>
                {hovered.costUsd != null ? `$${hovered.costUsd.toFixed(5)}` : "Cost N/A"}
              </span>
            </div>
          </div>
        )}

        {slices.map(({ item, pct, fillColor, depthColor }) => {
          const isActive = hoveredId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onMouseEnter={() => setHoveredId(item.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => onSliceClick?.(item)}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition flex items-center justify-between gap-3 ${
                isActive
                  ? "bg-blue-50/90 dark:bg-white/[0.08] border-blue-400 dark:border-blue-400/60 shadow-sm"
                  : "bg-slate-50/80 dark:bg-white/[0.025] border-slate-200/80 dark:border-white/[0.07] hover:border-slate-300 dark:hover:border-white/[0.18]"
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="w-3.5 h-3.5 rounded-md shrink-0"
                  style={{
                    backgroundColor: fillColor,
                    boxShadow: `0 3px 0 ${depthColor}`,
                  }}
                />
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-slate-900 dark:text-white truncate">
                    {item.label}
                  </p>
                  {item.sublabel && (
                    <p className="text-[12.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {item.sublabel}
                    </p>
                  )}
                </div>
              </div>
              <div className="text-right shrink-0 font-mono">
                <span className="text-[14px] font-bold text-slate-950 dark:text-white tabular-nums">
                  {item.value.toLocaleString()}
                </span>
                <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-white/[0.08] text-[12px] font-semibold text-slate-700 dark:text-slate-200">
                  {(pct * 100).toFixed(1)}%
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

/**
 * 3D-Inspired Dimensional Bar Chart using Enterprise Red, Blue, and Yellow series.
 */
export function InteractiveBarChart({
  data,
  unit = "",
  emptyText = "Execute a request to populate live bar metrics.",
  onBarClick,
}: InteractiveBarChartProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const maxVal = useMemo(() => Math.max(1, ...data.map((d) => d.value)), [data]);
  const hovered = useMemo(
    () => data.find((d) => d.id === hoveredId) ?? null,
    [data, hoveredId]
  );

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 px-5 text-center rounded-2xl bg-slate-50/80 dark:bg-white/[0.025] border border-dashed border-slate-300 dark:border-white/[0.1]">
        <p className="text-sm text-slate-600 dark:text-slate-400">{emptyText}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {hovered && (hovered.totalTokens != null || hovered.avgLatencyMs != null) && (
        <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-500/10 border border-amber-300/80 dark:border-amber-400/30 text-[13px] flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono font-semibold text-slate-950 dark:text-white">
            {hovered.label}
          </span>
          <div className="flex flex-wrap items-center gap-3 font-mono text-slate-700 dark:text-slate-200">
            {hovered.requests != null && <span>{hovered.requests} req</span>}
            {hovered.inputTokens != null && hovered.outputTokens != null && (
              <span>
                {hovered.inputTokens.toLocaleString()} in / {hovered.outputTokens.toLocaleString()}{" "}
                out
              </span>
            )}
            {hovered.avgLatencyMs != null && <span>{hovered.avgLatencyMs} ms avg</span>}
            <span>
              {hovered.costUsd != null ? `$${hovered.costUsd.toFixed(5)}` : "Cost N/A"}
            </span>
          </div>
        </div>
      )}

      {data.map((item, idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        const fill = item.color || pal.hex;
        const to = item.gradientTo || pal.to;
        const depth = item.depthColor || pal.depth;
        const pct = Math.max(8, Math.round((item.value / maxVal) * 100));
        const isActive = hoveredId === item.id;

        return (
          <button
            key={item.id}
            type="button"
            onMouseEnter={() => setHoveredId(item.id)}
            onMouseLeave={() => setHoveredId(null)}
            onClick={() => onBarClick?.(item)}
            className={`w-full text-left p-2.5 rounded-xl border transition space-y-2 ${
              isActive
                ? "bg-blue-50/80 dark:bg-white/[0.06] border-blue-400 dark:border-blue-400/50 shadow-sm"
                : "bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-white/[0.03]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2.5">
                <span
                  className="w-3 h-3 rounded shrink-0"
                  style={{ backgroundColor: fill, boxShadow: `0 2px 0 ${depth}` }}
                />
                <span className="text-[14px] font-semibold text-slate-950 dark:text-white truncate font-mono">
                  {item.label}
                </span>
                {item.sublabel && (
                  <span className="hidden md:inline text-[12.5px] text-slate-500 dark:text-slate-400 truncate">
                    {item.sublabel}
                  </span>
                )}
              </div>
              <span className="text-[14px] font-mono font-bold text-slate-950 dark:text-white tabular-nums shrink-0">
                {item.value.toLocaleString()}
                {unit ? ` ${unit}` : ""}
              </span>
            </div>

            {/* 3D Extruded Beveled Bar */}
            <div className="h-4 w-full rounded-lg bg-slate-100 dark:bg-white/[0.06] bar-3d-track overflow-hidden p-0.5">
              <div
                className="h-full rounded-md transition-all duration-500 relative"
                style={{
                  width: `${pct}%`,
                  background: `linear-gradient(180deg, ${to} 0%, ${fill} 70%, ${depth} 100%)`,
                  boxShadow: isActive
                    ? `0 3px 10px ${fill}77, inset 0 1px 0 rgba(255,255,255,0.45)`
                    : `inset 0 1px 0 rgba(255,255,255,0.38)`,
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

/**
 * 3D-Styled Live Execution Pulse Bars (Blue = Fast <800ms, Yellow = Moderate 800-2000ms, Red = Slow >2000ms or Failed).
 */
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
      <div className="h-28 rounded-2xl bg-slate-50/80 dark:bg-white/[0.025] border border-dashed border-slate-300 dark:border-white/[0.1] flex items-center justify-center text-sm text-slate-500">
        Live latency pulse bars will appear here as real requests flow through the gateway.
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-mono text-slate-600 dark:text-slate-300 min-h-[22px]">
        {hovered ? (
          <span className="text-blue-700 dark:text-blue-300 font-semibold truncate">
            {formatCompactDateTimeStamp(hovered.createdAt)} · {hovered.servingProvider}/
            {hovered.modelId} · {Math.round(hovered.latencyMs)} ms ·{" "}
            {hovered.totalTokens.toLocaleString()} tok · {hovered.status}
          </span>
        ) : (
          <span>
            Last {recent.length} live executions (
            {formatCompactDateTimeStamp(recent[0].createdAt, { includeSeconds: false })} →{" "}
            {formatCompactDateTimeStamp(recent[recent.length - 1].createdAt, {
              includeSeconds: false,
            })}
            )
          </span>
        )}
        <div className="flex items-center gap-3 text-[12px]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" /> Fast (&lt;800ms)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-yellow-400" /> Moderate
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-red-600" /> Slow / Error
          </span>
          <span className="font-semibold">Peak {Math.round(maxLatency)} ms</span>
        </div>
      </div>

      <div className="h-28 px-3 pt-4 pb-1.5 rounded-2xl bg-slate-100/80 dark:bg-black/35 border border-slate-200 dark:border-white/[0.08] flex items-end gap-1.5 bar-3d-track">
        {recent.map((rec) => {
          const pct = Math.max(14, Math.round(((rec.latencyMs || 0) / maxLatency) * 100));
          const isFailed = rec.status !== "succeeded";
          const isSlow = rec.latencyMs >= 2000;
          const isMod = rec.latencyMs >= 800 && rec.latencyMs < 2000;
          const isHov = hovered?.usageId === rec.usageId;

          const grad =
            isFailed || isSlow
              ? "linear-gradient(180deg, #ef4444 0%, #dc2626 75%, #991b1b 100%)"
              : isMod
                ? "linear-gradient(180deg, #facc15 0%, #eab308 75%, #a16207 100%)"
                : "linear-gradient(180deg, #3b82f6 0%, #2563eb 75%, #1d4ed8 100%)";

          return (
            <button
              key={rec.usageId}
              type="button"
              onMouseEnter={() => setHovered(rec)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectRequest?.(rec)}
              title={`${formatCompactDateTimeStamp(rec.createdAt)} · ${rec.servingProvider}/${rec.modelId} — ${Math.round(rec.latencyMs)} ms`}
              className="flex-1 h-full flex items-end group focus:outline-none"
            >
              <span
                className="w-full rounded-t-md transition-all duration-300"
                style={{
                  height: `${pct}%`,
                  background: grad,
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.45)",
                  opacity: hovered && !isHov ? 0.42 : 1,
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
