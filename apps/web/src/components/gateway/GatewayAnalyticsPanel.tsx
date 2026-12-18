"use client";

import React, { useMemo, useState } from "react";
import {
  formatCompactDateTimeStamp,
  formatUsdCost,
  TrafficShareSummary,
  YearlyMetricsRow,
} from "@/lib/live-telemetry";

/**
 * Restrained enterprise chart palette built strictly around Blue, Red, and Yellow/Amber
 * with accessible contrast on both light and dark surfaces.
 */
const ENTERPRISE_RBY_SWATCHES = [
  "#2563eb", // Primary Blue
  "#dc2626", // Primary Red
  "#eab308", // Primary Yellow / Gold
  "#1d4ed8", // Deep Blue
  "#b91c1c", // Deep Red
  "#ca8a04", // Deep Amber
  "#3b82f6", // Soft Blue
  "#ef4444", // Soft Red
  "#f59e0b", // Warm Amber
];

function getChartColor(index: number): string {
  return ENTERPRISE_RBY_SWATCHES[index % ENTERPRISE_RBY_SWATCHES.length];
}

export interface GatewayAnalyticsPanelProps {
  analytics: TrafficShareSummary;
  timeWindowLabel: string;
  timeSpanLabel?: string;
  yearlyBreakdown?: YearlyMetricsRow[];
  selectedYear?: number;
  showYearlyBreakdown?: boolean;
  onSelectYear?: (year: number) => void;
  onSelectModel?: (modelKey: string) => void;
  onSelectProvider?: (provider: string) => void;
}

interface DonutSlice {
  id: string;
  label: string;
  sublabel: string;
  value: number;
  pct: number;
  tokens: number;
  costUsd: number | null;
  avgLatencyMs: number | null;
  lastActivityAt: string | null;
  color: string;
}

function FlatDonutChart({
  slices,
  totalLabel,
  totalValue,
  hoveredId,
  onHover,
  onSelect,
}: {
  slices: DonutSlice[];
  totalLabel: string;
  totalValue: string;
  hoveredId: string | null;
  onHover: (id: string | null) => void;
  onSelect?: (id: string) => void;
}) {
  const size = 184;
  const strokeWidth = 26;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const total = slices.reduce((acc, s) => acc + s.value, 0);
  const activeSlice = hoveredId ? slices.find((s) => s.id === hoveredId) ?? null : null;

  let cumulative = 0;
  const segments = slices.map((slice) => {
    const fraction = total > 0 ? slice.value / total : 0;
    const length = fraction * circumference;
    const offset = cumulative;
    cumulative += length;
    return { slice, length, offset };
  });

  return (
    <div className="relative flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        role="img"
        aria-label="Gateway traffic distribution chart"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-100 dark:text-white/[0.06]"
        />
        {segments.map(({ slice, length, offset }) => {
          const isHovered = hoveredId === slice.id;
          const isDimmed = hoveredId !== null && !isHovered;
          const gap = slices.length > 1 ? Math.min(2, length * 0.15) : 0;
          return (
            <circle
              key={slice.id}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={slice.color}
              strokeWidth={isHovered ? strokeWidth + 3 : strokeWidth}
              strokeDasharray={`${Math.max(0, length - gap)} ${circumference}`}
              strokeDashoffset={-offset}
              opacity={isDimmed ? 0.35 : 1}
              className="transition-all duration-150 cursor-pointer"
              onMouseEnter={() => onHover(slice.id)}
              onMouseLeave={() => onHover(null)}
              onClick={() => onSelect?.(slice.id)}
            />
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-6">
        <span className="text-2xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white leading-none">
          {activeSlice ? `${activeSlice.pct.toFixed(1)}%` : totalValue}
        </span>
        <span className="mt-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 truncate max-w-[116px]">
          {activeSlice ? activeSlice.label : totalLabel}
        </span>
      </div>
    </div>
  );
}

function EmptyChartState({ message }: { message: string }) {
  return (
    <div className="h-52 flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 dark:border-white/[0.08] bg-slate-50/60 dark:bg-white/[0.015] px-6 text-center">
      <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{message}</p>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
        Send requests through the gateway or widen the selected time range.
      </p>
    </div>
  );
}

/**
 * Provider & Traffic Analytics (Section 4F).
 * Flat, restrained enterprise visualizations using Red, Blue, and Yellow with
 * strictly 2 primary cards per desktop row and 1:1 reconciliation with gateway KPIs.
 */
export function GatewayAnalyticsPanel({
  analytics,
  timeWindowLabel,
  timeSpanLabel,
  yearlyBreakdown = [],
  selectedYear,
  showYearlyBreakdown = false,
  onSelectYear,
  onSelectModel,
  onSelectProvider,
}: GatewayAnalyticsPanelProps) {
  const [trafficGroupBy, setTrafficGroupBy] = useState<"model" | "provider">("model");
  const [volumeMetric, setVolumeMetric] = useState<"requests" | "latency">("requests");
  const [costGroupBy, setCostGroupBy] = useState<"model" | "provider">("model");
  const [hoveredTrafficId, setHoveredTrafficId] = useState<string | null>(null);
  const [hoveredVolumeId, setHoveredVolumeId] = useState<string | null>(null);
  const [hoveredTokenId, setHoveredTokenId] = useState<string | null>(null);

  // 1. Traffic Distribution slices (Model or Provider)
  const trafficSlices = useMemo<DonutSlice[]>(() => {
    if (trafficGroupBy === "provider") {
      return analytics.providers.slice(0, 8).map((p, idx) => ({
        id: p.provider,
        label: p.displayName,
        sublabel: p.provider,
        value: p.requests,
        pct: p.trafficSharePct,
        tokens: p.totalTokens,
        costUsd: p.costUsd,
        avgLatencyMs: p.avgLatencyMs,
        lastActivityAt: p.lastActivityAt,
        color: getChartColor(idx),
      }));
    }
    return analytics.models.slice(0, 8).map((m, idx) => ({
      id: m.key,
      label: m.modelId,
      sublabel: m.provider,
      value: m.requests,
      pct: m.trafficSharePct,
      tokens: m.totalTokens,
      costUsd: m.costUsd,
      avgLatencyMs: m.avgLatencyMs,
      lastActivityAt: m.lastActivityAt,
      color: getChartColor(idx),
    }));
  }, [analytics.models, analytics.providers, trafficGroupBy]);

  // 2. Volume / Latency ranked rows (top 7 active models)
  const volumeRows = useMemo(() => {
    const list = [...analytics.models];
    if (volumeMetric === "latency") {
      list.sort((a, b) => (b.avgLatencyMs ?? 0) - (a.avgLatencyMs ?? 0));
    } else {
      list.sort((a, b) => b.requests - a.requests);
    }
    return list.slice(0, 7);
  }, [analytics.models, volumeMetric]);

  const maxVolumeValue = useMemo(() => {
    if (volumeRows.length === 0) return 1;
    return Math.max(
      1,
      ...volumeRows.map((m) =>
        volumeMetric === "latency" ? m.avgLatencyMs ?? 0 : m.requests
      )
    );
  }, [volumeRows, volumeMetric]);

  // 3. Token consumption rows (top 7 models by total tokens)
  const tokenRows = useMemo(() => {
    return [...analytics.models]
      .sort((a, b) => b.totalTokens - a.totalTokens)
      .slice(0, 7);
  }, [analytics.models]);

  const maxTokens = useMemo(() => {
    if (tokenRows.length === 0) return 1;
    return Math.max(1, ...tokenRows.map((m) => m.totalTokens));
  }, [tokenRows]);

  // 4. Cost distribution rows (reconciled 1:1 with analytics.totalCostUsd)
  const costRows = useMemo(() => {
    if (costGroupBy === "provider") {
      return [...analytics.providers]
        .sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1))
        .slice(0, 7)
        .map((p, idx) => ({
          id: p.provider,
          label: p.displayName,
          sublabel: `${p.requests.toLocaleString()} req`,
          costUsd: p.costUsd,
          avgCostPerReq: p.avgCostPerRequestUsd,
          sharePct:
            analytics.totalCostUsd && analytics.totalCostUsd > 0 && p.costUsd != null
              ? (p.costUsd / analytics.totalCostUsd) * 100
              : 0,
          color: getChartColor(idx),
          isProvider: true,
        }));
    }
    return [...analytics.models]
      .sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1))
      .slice(0, 7)
      .map((m, idx) => ({
        id: m.key,
        label: m.modelId,
        sublabel: `${m.provider} · ${m.requests.toLocaleString()} req`,
        costUsd: m.costUsd,
        avgCostPerReq: m.avgCostPerRequestUsd,
        sharePct:
          analytics.totalCostUsd && analytics.totalCostUsd > 0 && m.costUsd != null
            ? (m.costUsd / analytics.totalCostUsd) * 100
            : 0,
        color: getChartColor(idx),
        isProvider: false,
      }));
  }, [analytics.models, analytics.providers, analytics.totalCostUsd, costGroupBy]);

  const maxCost = useMemo(() => {
    const vals = costRows.map((r) => r.costUsd ?? 0);
    return Math.max(0.000001, ...vals);
  }, [costRows]);

  const hoveredTrafficSlice = hoveredTrafficId
    ? trafficSlices.find((s) => s.id === hoveredTrafficId) ?? null
    : null;

  return (
    <div className="space-y-6">
      {/* Subtle Scope & Reconciliation Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Provider &amp; Traffic Analytics
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Window: <span className="font-medium text-slate-800 dark:text-slate-200">{timeWindowLabel}</span>
            {timeSpanLabel ? (
              <span className="text-slate-500 dark:text-slate-400"> · {timeSpanLabel}</span>
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span>
            <strong className="font-semibold text-slate-900 dark:text-white">
              {analytics.totalRequests.toLocaleString()}
            </strong>{" "}
            requests
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span>
            <strong className="font-semibold text-slate-900 dark:text-white">
              {analytics.totalTokens.toLocaleString()}
            </strong>{" "}
            tokens
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span>
            <strong className="font-semibold text-slate-900 dark:text-white">
              {formatUsdCost(analytics.totalCostUsd)}
            </strong>
          </span>
        </div>
      </div>

      {/* Strictly 2 primary visualizations per row on desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Traffic Distribution Donut */}
        <section className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Traffic Distribution
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Share of routed requests by active {trafficGroupBy}
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] p-0.5">
              {(["model", "provider"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setTrafficGroupBy(tab);
                    setHoveredTrafficId(null);
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    trafficGroupBy === tab
                      ? "bg-white dark:bg-white/[0.1] text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab === "model" ? "By Model" : "By Provider"}
                </button>
              ))}
            </div>
          </div>

          {trafficSlices.length === 0 ? (
            <EmptyChartState message="No routed traffic in this period." />
          ) : (
            <div className="flex flex-col sm:flex-row items-center gap-6">
              <FlatDonutChart
                slices={trafficSlices}
                totalLabel="Total Requests"
                totalValue={analytics.totalRequests.toLocaleString()}
                hoveredId={hoveredTrafficId}
                onHover={setHoveredTrafficId}
                onSelect={(id) =>
                  trafficGroupBy === "provider" ? onSelectProvider?.(id) : onSelectModel?.(id)
                }
              />

              <div className="flex-1 w-full min-w-0 space-y-2">
                {trafficSlices.map((s) => {
                  const isHovered = hoveredTrafficId === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onMouseEnter={() => setHoveredTrafficId(s.id)}
                      onMouseLeave={() => setHoveredTrafficId(null)}
                      onClick={() =>
                        trafficGroupBy === "provider"
                          ? onSelectProvider?.(s.id)
                          : onSelectModel?.(s.id)
                      }
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                        isHovered
                          ? "bg-slate-100 dark:bg-white/[0.06]"
                          : "hover:bg-slate-50 dark:hover:bg-white/[0.03]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: s.color }}
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {s.label}
                          </div>
                          {trafficGroupBy === "model" && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {s.sublabel}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">
                          {s.pct.toFixed(1)}%
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {s.value.toLocaleString()} req
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {hoveredTrafficSlice && (
            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span className="font-medium text-slate-900 dark:text-white">
                {hoveredTrafficSlice.label}
              </span>
              <span>
                {hoveredTrafficSlice.tokens.toLocaleString()} tokens ·{" "}
                {formatUsdCost(hoveredTrafficSlice.costUsd)} ·{" "}
                {hoveredTrafficSlice.avgLatencyMs != null
                  ? `${hoveredTrafficSlice.avgLatencyMs} ms avg`
                  : "Latency —"}
              </span>
            </div>
          )}
        </section>

        {/* Card 2: Request Volume & Average Latency Bar Chart */}
        <section className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {volumeMetric === "requests" ? "Request Volume by Model" : "Average Latency by Model"}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {volumeMetric === "requests"
                  ? "Ranked count of completed & failed calls per active model"
                  : "Mean end-to-end response latency (milliseconds)"}
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] p-0.5">
              {(
                [
                  { id: "requests", label: "Volume" },
                  { id: "latency", label: "Latency" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setVolumeMetric(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    volumeMetric === tab.id
                      ? "bg-white dark:bg-white/[0.1] text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {volumeRows.length === 0 ? (
            <EmptyChartState message="No active model volume recorded yet." />
          ) : (
            <div className="space-y-3.5">
              {volumeRows.map((m, idx) => {
                const rawVal =
                  volumeMetric === "latency" ? m.avgLatencyMs ?? 0 : m.requests;
                const widthPct = Math.max(2, (rawVal / maxVolumeValue) * 100);
                const isHovered = hoveredVolumeId === m.key;
                const barColor =
                  volumeMetric === "latency"
                    ? rawVal >= 4000
                      ? "#dc2626"
                      : rawVal >= 2000
                        ? "#eab308"
                        : "#2563eb"
                    : getChartColor(idx);

                return (
                  <button
                    key={m.key}
                    type="button"
                    onMouseEnter={() => setHoveredVolumeId(m.key)}
                    onMouseLeave={() => setHoveredVolumeId(null)}
                    onClick={() => onSelectModel?.(m.key)}
                    className={`w-full text-left rounded-lg p-1.5 -mx-1.5 transition-colors ${
                      isHovered ? "bg-slate-50 dark:bg-white/[0.04]" : ""
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-3 mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {m.modelId}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
                          {m.provider}
                        </span>
                      </div>
                      <div className="text-sm font-semibold tabular-nums text-slate-900 dark:text-white shrink-0">
                        {volumeMetric === "latency"
                          ? m.avgLatencyMs != null
                            ? `${m.avgLatencyMs.toLocaleString()} ms`
                            : "—"
                          : `${m.requests.toLocaleString()} req`}
                      </div>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-200"
                        style={{ width: `${widthPct}%`, backgroundColor: barColor }}
                      />
                    </div>
                    {isHovered && (
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>
                          {m.successRatePct.toFixed(1)}% success · {m.totalTokens.toLocaleString()} tokens ·{" "}
                          {formatUsdCost(m.costUsd)}
                        </span>
                        {m.lastActivityAt && (
                          <span>Last: {formatCompactDateTimeStamp(m.lastActivityAt)}</span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Card 3: Token Consumption (Input vs Output Stacked Bars) */}
        <section className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Token Consumption
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Prompt (input) vs. completion (output) tokens per active model
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#2563eb]" />
                Input ({analytics.totalInputTokens.toLocaleString()})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#eab308]" />
                Output ({analytics.totalOutputTokens.toLocaleString()})
              </span>
            </div>
          </div>

          {tokenRows.length === 0 ? (
            <EmptyChartState message="No metered token consumption in this window." />
          ) : (
            <div className="space-y-3.5">
              {tokenRows.map((m) => {
                const totalWidthPct = Math.max(2, (m.totalTokens / maxTokens) * 100);
                const inputShare = m.totalTokens > 0 ? (m.inputTokens / m.totalTokens) * 100 : 0;
                const outputShare = m.totalTokens > 0 ? (m.outputTokens / m.totalTokens) * 100 : 0;
                const isHovered = hoveredTokenId === m.key;

                return (
                  <button
                    key={m.key}
                    type="button"
                    onMouseEnter={() => setHoveredTokenId(m.key)}
                    onMouseLeave={() => setHoveredTokenId(null)}
                    onClick={() => onSelectModel?.(m.key)}
                    className={`w-full text-left rounded-lg p-1.5 -mx-1.5 transition-colors ${
                      isHovered ? "bg-slate-50 dark:bg-white/[0.04]" : ""
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-3 mb-1.5">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {m.modelId}
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-white shrink-0">
                        {m.totalTokens.toLocaleString()}
                        <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                          ({m.inputTokens.toLocaleString()} in · {m.outputTokens.toLocaleString()} out)
                        </span>
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full flex rounded-full overflow-hidden transition-all duration-200"
                        style={{ width: `${totalWidthPct}%` }}
                      >
                        <div
                          className="h-full bg-[#2563eb]"
                          style={{ width: `${inputShare}%` }}
                        />
                        <div
                          className="h-full bg-[#eab308]"
                          style={{ width: `${outputShare}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Card 4: Cost Distribution */}
        <section className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Cost Distribution
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Verified spend across active {costGroupBy === "model" ? "models" : "providers"} · Total{" "}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {formatUsdCost(analytics.totalCostUsd)}
                </span>
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] p-0.5">
              {(["model", "provider"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setCostGroupBy(tab)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    costGroupBy === tab
                      ? "bg-white dark:bg-white/[0.1] text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab === "model" ? "By Model" : "By Provider"}
                </button>
              ))}
            </div>
          </div>

          {costRows.length === 0 ? (
            <EmptyChartState message="No verified cost telemetry in this window." />
          ) : (
            <div className="space-y-3.5">
              {costRows.map((row) => {
                const costVal = row.costUsd ?? 0;
                const widthPct =
                  row.costUsd != null && row.costUsd > 0
                    ? Math.max(2, (costVal / maxCost) * 100)
                    : 0;
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() =>
                      row.isProvider ? onSelectProvider?.(row.id) : onSelectModel?.(row.id)
                    }
                    className="w-full text-left rounded-lg p-1.5 -mx-1.5 hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors"
                  >
                    <div className="flex items-baseline justify-between gap-3 mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: row.color }}
                        />
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {row.label}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
                          {row.sublabel}
                        </span>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {formatUsdCost(row.costUsd)}
                        </span>
                        {row.costUsd != null && analytics.totalCostUsd && analytics.totalCostUsd > 0 && (
                          <span className="text-xs text-slate-500 dark:text-slate-400 ml-1.5">
                            {row.sharePct.toFixed(1)}%
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-200"
                        style={{
                          width: `${widthPct}%`,
                          backgroundColor: row.color,
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Annual Breakdown (shown cleanly when inspecting By Year) */}
      {showYearlyBreakdown && yearlyBreakdown.length > 0 && (
        <section className="rounded-xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#0D121F] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-white/[0.06] flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Annual Gateway Summary
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Click any year to focus all gateway metrics and charts on that calendar year
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/[0.06] text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-white/[0.02]">
                  <th className="py-3 px-4">Year</th>
                  <th className="py-3 px-4 text-right">Requests</th>
                  <th className="py-3 px-4 text-right">Success</th>
                  <th className="py-3 px-4 text-right">Tokens</th>
                  <th className="py-3 px-4 text-right">Total Cost</th>
                  <th className="py-3 px-4 text-right">Avg Latency</th>
                  <th className="py-3 px-4">Active Window</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05] text-sm">
                {yearlyBreakdown.map((yr) => {
                  const isActive = selectedYear === yr.year;
                  return (
                    <tr
                      key={yr.year}
                      onClick={() => onSelectYear?.(yr.year)}
                      className={`cursor-pointer transition-colors ${
                        isActive
                          ? "bg-blue-50/60 dark:bg-blue-500/10"
                          : "hover:bg-slate-50 dark:hover:bg-white/[0.025]"
                      }`}
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white tabular-nums">
                        {yr.year}
                        {isActive && (
                          <span className="ml-2 text-xs font-medium text-blue-600 dark:text-blue-400">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-800 dark:text-slate-200">
                        {yr.requests.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {yr.successRatePct != null ? `${yr.successRatePct.toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {yr.totalTokens.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums font-medium text-slate-900 dark:text-white">
                        {formatUsdCost(yr.costUsd)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {yr.avgLatencyMs != null ? `${yr.avgLatencyMs} ms` : "—"}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {yr.firstActivityAt && yr.lastActivityAt
                          ? `${formatCompactDateTimeStamp(yr.firstActivityAt, { includeSeconds: false })} → ${formatCompactDateTimeStamp(yr.lastActivityAt, { includeSeconds: false })}`
                          : "No activity"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

