"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowDownUp,
  ArrowUpRight,
  BarChart3,
  Calendar,
  Cpu,
  Layers,
  PieChart,
} from "lucide-react";
import {
  InteractiveBarChart,
  InteractiveDonutChart,
} from "@/components/charts/TelemetryCharts";
import {
  PRIMARY_RBY_PALETTE,
  TimeIntervalId,
  computeTrafficShareAnalytics,
  extractAvailableYears,
  filterByTimeInterval,
  formatCompactDateTimeStamp,
  formatUsdCost,
} from "@/lib/live-telemetry";
import { UsageMeteringRecord } from "@/lib/types";

type ModelSortBy =
  | "highest_volume"
  | "highest_tokens"
  | "highest_cost"
  | "lowest_cost"
  | "fastest_response"
  | "highest_latency";

const TIME_INTERVALS: Array<{ id: TimeIntervalId; label: string }> = [
  { id: "realtime", label: "All Time" },
  { id: "1h", label: "1 Hour" },
  { id: "24h", label: "1 Day" },
  { id: "30d", label: "30 Days" },
  { id: "3m", label: "3 Months" },
  { id: "6m", label: "6 Months" },
  { id: "1y", label: "1 Year" },
  { id: "year", label: "By Year" },
  { id: "custom", label: "Custom" },
];

export type TrafficMetricId = "requests" | "tokens" | "cost" | "latency" | "footprint";

interface TrafficShareSectionProps {
  usageRecords: UsageMeteringRecord[];
  onInspectProvider?: (provider: string) => void;
  onInspectModel?: (modelKey: string) => void;
  onInspectMetric?: (metricId: TrafficMetricId) => void;
}

/**
 * Reconciled Gateway Traffic Share, Provider Analytics & Active Models Analytics (Sections 5, 6, 7).
 * Every chart, KPI total, and table cell derives from the exact same deduplicated dataset.
 */
export function TrafficShareSection({
  usageRecords,
  onInspectProvider,
  onInspectModel,
  onInspectMetric,
}: TrafficShareSectionProps) {
  const [interval, setInterval] = useState<TimeIntervalId>("realtime");
  const [selectedYear, setSelectedYear] = useState<number>(() => new Date().getFullYear());
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [donutMode, setDonutMode] = useState<"provider" | "model">("provider");
  const [barMetric, setBarMetric] = useState<"requests" | "tokens" | "latency" | "cost">("requests");
  const [modelSort, setModelSort] = useState<ModelSortBy>("highest_volume");

  const availableYears = useMemo(
    () => extractAvailableYears(usageRecords, selectedYear),
    [usageRecords, selectedYear]
  );

  const filteredRecords = useMemo(
    () =>
      filterByTimeInterval(usageRecords, interval, customStart, customEnd, undefined, selectedYear),
    [usageRecords, interval, customStart, customEnd, selectedYear]
  );

  const analytics = useMemo(
    () => computeTrafficShareAnalytics(filteredRecords),
    [filteredRecords]
  );

  const donutData = useMemo(() => {
    if (donutMode === "model") {
      return analytics.models.slice(0, 7).map((m, idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        return {
          id: m.key,
          label: m.modelId,
          sublabel: `${m.provider} · ${m.totalTokens.toLocaleString()} tok · ${m.costUsd != null ? `${formatUsdCost(m.costUsd)} est.` : "Cost N/A"
            }`,
          value: m.requests,
          requests: m.requests,
          inputTokens: m.inputTokens,
          outputTokens: m.outputTokens,
          totalTokens: m.totalTokens,
          costUsd: m.costUsd,
          avgLatencyMs: m.avgLatencyMs,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
        };
      });
    }
    return analytics.providers.map((p, idx) => {
      const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
      return {
        id: p.provider,
        label: p.displayName,
        sublabel: `${p.totalTokens.toLocaleString()} tok · ${p.costUsd != null ? `${formatUsdCost(p.costUsd)} est.` : "Cost N/A"
          }`,
        value: p.requests,
        requests: p.requests,
        inputTokens: p.inputTokens,
        outputTokens: p.outputTokens,
        totalTokens: p.totalTokens,
        costUsd: p.costUsd,
        avgLatencyMs: p.avgLatencyMs,
        color: pal.hex,
        gradientTo: pal.to,
        depthColor: pal.depth,
      };
    });
  }, [analytics, donutMode]);

  const barData = useMemo(() => {
    return analytics.models
      .map((m, idx) => {
        const pal = PRIMARY_RBY_PALETTE[idx % PRIMARY_RBY_PALETTE.length];
        const val =
          barMetric === "requests"
            ? m.requests
            : barMetric === "tokens"
              ? m.totalTokens
              : barMetric === "latency"
                ? (m.avgLatencyMs ?? 0)
                : Number(((m.costUsd ?? 0) * 1000).toFixed(4));
        return {
          id: m.key,
          label: m.modelId,
          sublabel: `${m.provider} · ${m.requests} req · ${m.inputTokens.toLocaleString()} in / ${m.outputTokens.toLocaleString()} out`,
          value: val,
          requests: m.requests,
          inputTokens: m.inputTokens,
          outputTokens: m.outputTokens,
          totalTokens: m.totalTokens,
          costUsd: m.costUsd,
          avgLatencyMs: m.avgLatencyMs,
          color: pal.hex,
          gradientTo: pal.to,
          depthColor: pal.depth,
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [analytics, barMetric]);

  const sortedModels = useMemo(() => {
    const copy = [...analytics.models];
    copy.sort((a, b) => {
      if (modelSort === "highest_tokens") return b.totalTokens - a.totalTokens;
      if (modelSort === "highest_cost") return (b.costUsd ?? -1) - (a.costUsd ?? -1);
      if (modelSort === "lowest_cost")
        return (a.costUsd ?? Number.POSITIVE_INFINITY) - (b.costUsd ?? Number.POSITIVE_INFINITY);
      if (modelSort === "fastest_response")
        return (
          (a.avgLatencyMs ?? Number.POSITIVE_INFINITY) -
          (b.avgLatencyMs ?? Number.POSITIVE_INFINITY)
        );
      if (modelSort === "highest_latency") return (b.avgLatencyMs ?? -1) - (a.avgLatencyMs ?? -1);
      return b.requests - a.requests;
    });
    return copy;
  }, [analytics.models, modelSort]);

  return (
    <div className="space-y-6">
      {/* Section Header + Time Interval Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-mono uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400 font-semibold">
            Reconciled Active Traffic Analytics
          </p>
          <h2 className="font-display font-semibold text-slate-950 dark:text-white mt-0.5">
            Gateway Traffic Share, Active Providers &amp; Active Models
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Shows only providers and models actively processing requests in the selected window —
            zero speculative or idle clutter.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-xs font-mono">
            {TIME_INTERVALS.map((ti) => (
              <button
                key={ti.id}
                type="button"
                onClick={() => setInterval(ti.id)}
                className={`px-2.5 py-1.5 rounded-lg transition font-semibold ${interval === ti.id
                  ? "keep-white bg-blue-600 text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
                  }`}
              >
                {ti.label}
              </button>
            ))}
          </div>

          {interval === "year" && (
            <div className="flex items-center gap-1.5 text-xs font-mono">
              <Calendar className="w-4 h-4 text-violet-500" />
              <select
                aria-label="Select calendar year for Traffic Share"
                value={String(selectedYear)}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 font-semibold text-slate-900 dark:text-white cursor-pointer"
              >
                {availableYears.map((yr) => (
                  <option key={`ts-yr-${yr}`} value={String(yr)}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
          )}

          {interval === "custom" && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Calendar className="w-4 h-4 text-slate-500" />
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                aria-label="Start date"
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                aria-label="End date"
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700"
              />
            </div>
          )}
        </div>
      </div>

      {/* Reconciled Traffic Totals Strip (All Cards Clickable for Deep Dive) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <button
          type="button"
          onClick={() => onInspectMetric?.("requests")}
          className="future-card future-card-interactive rounded-2xl p-4 border-t-4 border-t-blue-600 text-left group"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Requests</p>
            <span className="text-[10px] font-semibold text-blue-600 dark:text-cyan-300 opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-0.5">
              Inspect <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
          <p className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1 tabular-nums">
            {analytics.totalRequests.toLocaleString()}
          </p>
          <p className="text-xs font-mono text-slate-600 dark:text-slate-300 mt-1">
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
              {analytics.succeededRequests} ok
            </span>{" "}
            ·{" "}
            <span className="text-red-600 dark:text-red-400 font-semibold">
              {analytics.failedRequests} failed
            </span>
          </p>
          <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] truncate">
            {analytics.lastActivityAt
              ? `As of ${formatCompactDateTimeStamp(analytics.lastActivityAt)}`
              : "No activity in window"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onInspectMetric?.("tokens")}
          className="future-card future-card-interactive rounded-2xl p-4 border-t-4 border-t-red-600 text-left group"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Tokens</p>
            <span className="text-[10px] font-semibold text-red-600 dark:text-rose-300 opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-0.5">
              Inspect <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
          <p className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1 tabular-nums">
            {analytics.totalTokens.toLocaleString()}
          </p>
          <p className="text-xs font-mono text-slate-600 dark:text-slate-300 mt-1">
            {analytics.totalInputTokens.toLocaleString()} in ·{" "}
            {analytics.totalOutputTokens.toLocaleString()} out
          </p>
          <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] truncate">
            {analytics.lastActivityAt
              ? `As of ${formatCompactDateTimeStamp(analytics.lastActivityAt)}`
              : "No activity in window"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onInspectMetric?.("cost")}
          className="future-card future-card-interactive rounded-2xl p-4 border-t-4 border-t-yellow-500 text-left group"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Est. Cost (Verified Pricing)
            </p>
            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-0.5 shrink-0">
              Inspect <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
          <p className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1 tabular-nums">
            {analytics.totalCostUsd != null ? formatUsdCost(analytics.totalCostUsd) : "N/A"}
          </p>
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1">
            {analytics.avgCostPerRequestUsd != null
              ? `Avg ${formatUsdCost(analytics.avgCostPerRequestUsd)} / req`
              : "Pending provider rates"}
          </p>
          <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] truncate">
            {analytics.lastActivityAt
              ? `As of ${formatCompactDateTimeStamp(analytics.lastActivityAt)}`
              : "No activity in window"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onInspectMetric?.("latency")}
          className="future-card future-card-interactive rounded-2xl p-4 border-t-4 border-t-blue-500 text-left group"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Avg Latency</p>
            <span className="text-[10px] font-semibold text-blue-600 dark:text-cyan-300 opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-0.5">
              Inspect <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
          <p className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1 tabular-nums">
            {analytics.avgLatencyMs != null ? `${analytics.avgLatencyMs} ms` : "—"}
          </p>
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1">
            Measured gateway RTT
          </p>
          <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] truncate">
            {analytics.lastActivityAt
              ? `As of ${formatCompactDateTimeStamp(analytics.lastActivityAt)}`
              : "No activity in window"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onInspectMetric?.("footprint")}
          className="future-card future-card-interactive rounded-2xl p-4 border-t-4 border-t-red-500 col-span-2 lg:col-span-1 text-left group"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Active Footprint
            </p>
            <span className="text-[10px] font-semibold text-red-600 dark:text-rose-300 opacity-0 group-hover:opacity-100 transition inline-flex items-center gap-0.5">
              Inspect <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
          <p className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1 tabular-nums">
            {analytics.models.length}
          </p>
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1">
            active model{analytics.models.length === 1 ? "" : "s"} · {analytics.providers.length}{" "}
            provider{analytics.providers.length === 1 ? "" : "s"}
          </p>
          <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06] truncate">
            {analytics.lastActivityAt
              ? `As of ${formatCompactDateTimeStamp(analytics.lastActivityAt)}`
              : "No activity in window"}
          </p>
        </button>
      </div>

      {/* 3D Red / Blue / Yellow Pie & Bar Visualizations */}
      <div className="grid xl:grid-cols-12 gap-5">
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <PieChart className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              3D Traffic Share Distribution
            </h3>
            <div className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-xs font-mono">
              {(
                [
                  { id: "provider", label: "Active Providers" },
                  { id: "model", label: "Active Models" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDonutMode(t.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition ${donutMode === t.id
                    ? "keep-white bg-blue-600 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-300"
                    }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <InteractiveDonutChart
            data={donutData}
            centerLabel="Requests"
            emptyText="No active requests recorded in this time interval."
            onSliceClick={(d) => {
              if (donutMode === "provider") onInspectProvider?.(d.id);
              else onInspectModel?.(d.id);
            }}
          />
        </div>

        <div className="xl:col-span-6 future-glass rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-red-600 dark:text-red-400" />
              3D Active Model Comparison
            </h3>
            <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] text-xs font-mono">
              {(
                [
                  { id: "requests", label: "Requests" },
                  { id: "tokens", label: "Tokens" },
                  { id: "latency", label: "Latency" },
                  { id: "cost", label: "Cost (m$)" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setBarMetric(m.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition ${barMetric === m.id
                    ? "keep-white bg-red-600 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-300"
                    }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <InteractiveBarChart
            data={barData}
            unit={
              barMetric === "requests"
                ? "req"
                : barMetric === "tokens"
                  ? "tok"
                  : barMetric === "latency"
                    ? "ms"
                    : "m$"
            }
            emptyText="Invoke any model via Gateway or connected platforms to populate 3D comparison bars."
            onBarClick={(b) => onInspectModel?.(b.id)}
          />
        </div>
      </div>

      {/* Active Provider Analytics Table */}
      <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display font-semibold text-slate-950 dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            Active Provider Analytics ({analytics.providers.length})
          </h3>
          <span className="text-xs text-slate-500">Only providers actively handling traffic</span>
        </div>

        {analytics.providers.length === 0 ? (
          <p className="text-sm text-slate-500">
            No active provider traffic in the selected interval.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono">
              <thead className="uppercase text-slate-500 border-b border-slate-200 dark:border-white/[0.08]">
                <tr>
                  <th className="pr-4">Provider</th>
                  <th className="pr-4">Requests</th>
                  <th className="pr-4">Share</th>
                  <th className="pr-4">Input / Output</th>
                  <th className="pr-4">Total Tokens</th>
                  <th className="pr-4">Est. Cost</th>
                  <th className="pr-4">Avg Cost/Req</th>
                  <th className="pr-4">Avg Latency</th>
                  <th className="pr-4">Success / Fail</th>
                  <th>Last Activity (Date &amp; Time)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
                {analytics.providers.map((p) => (
                  <tr
                    key={p.provider}
                    onClick={() => onInspectProvider?.(p.provider)}
                    className="hover:bg-blue-50/60 dark:hover:bg-white/[0.04] cursor-pointer transition"
                  >
                    <td className="pr-4 font-semibold text-slate-950 dark:text-white">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded"
                          style={{ backgroundColor: p.color }}
                        />
                        {p.displayName}
                      </span>
                    </td>
                    <td className="pr-4 font-bold text-slate-950 dark:text-white">
                      {p.requests.toLocaleString()}
                    </td>
                    <td className="pr-4 text-blue-700 dark:text-blue-300 font-semibold">
                      {p.trafficSharePct.toFixed(1)}%
                    </td>
                    <td className="pr-4 text-slate-600 dark:text-slate-300">
                      {p.inputTokens.toLocaleString()} / {p.outputTokens.toLocaleString()}
                    </td>
                    <td className="pr-4 font-semibold text-slate-900 dark:text-white">
                      {p.totalTokens.toLocaleString()}
                    </td>
                    <td className="pr-4 text-slate-900 dark:text-white">
                      {formatUsdCost(p.costUsd)}
                    </td>
                    <td className="pr-4 text-slate-600 dark:text-slate-300">
                      {p.avgCostPerRequestUsd != null
                        ? formatUsdCost(p.avgCostPerRequestUsd)
                        : "—"}
                    </td>
                    <td className="pr-4 text-slate-900 dark:text-white">
                      {p.avgLatencyMs != null ? `${p.avgLatencyMs} ms` : "—"}
                    </td>
                    <td className="pr-4">
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                        {p.successRatePct.toFixed(0)}%
                      </span>{" "}
                      /{" "}
                      <span className="text-red-600 dark:text-red-300">
                        {p.failureRatePct.toFixed(0)}%
                      </span>
                    </td>
                    <td className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatCompactDateTimeStamp(p.lastActivityAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Active Models Analytics Table with Enterprise Sorting */}
      <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-red-600 dark:text-red-400" />
              Active Model Analytics ({sortedModels.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Actively used models only — click any row to inspect live traces.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <ArrowDownUp className="w-4 h-4 text-slate-500" />
            <select
              aria-label="Sort active models"
              value={modelSort}
              onChange={(e) => setModelSort(e.target.value as ModelSortBy)}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            >
              <option value="highest_volume">Sort: Highest Request Volume</option>
              <option value="highest_tokens">Sort: Highest Token Consumption</option>
              <option value="highest_cost">Sort: Highest Cost</option>
              <option value="lowest_cost">Sort: Lowest Cost</option>
              <option value="fastest_response">Sort: Fastest Response</option>
              <option value="highest_latency">Sort: Highest Latency</option>
            </select>
          </div>
        </div>

        {sortedModels.length === 0 ? (
          <p className="text-sm text-slate-500">
            No models have processed requests in this interval yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono">
              <thead className="uppercase text-slate-500 border-b border-slate-200 dark:border-white/[0.08]">
                <tr>
                  <th className="pr-4">Provider</th>
                  <th className="pr-4">Model ID</th>
                  <th className="pr-4">Requests</th>
                  <th className="pr-4">Share</th>
                  <th className="pr-4">Input / Output</th>
                  <th className="pr-4">Total Tokens</th>
                  <th className="pr-4">Est. Cost</th>
                  <th className="pr-4">Avg Latency</th>
                  <th className="pr-4">Success</th>
                  <th>Last Used (Date &amp; Time)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
                {sortedModels.map((m) => (
                  <tr
                    key={m.key}
                    onClick={() => onInspectModel?.(m.key)}
                    className="hover:bg-blue-50/60 dark:hover:bg-white/[0.04] cursor-pointer transition"
                  >
                    <td className="pr-4 text-slate-600 dark:text-slate-300">{m.provider}</td>
                    <td className="pr-4 font-semibold text-slate-950 dark:text-white">
                      {m.modelId}
                    </td>
                    <td className="pr-4 font-bold text-slate-950 dark:text-white">
                      {m.requests.toLocaleString()}
                    </td>
                    <td className="pr-4 text-blue-700 dark:text-blue-300 font-semibold">
                      {m.trafficSharePct.toFixed(1)}%
                    </td>
                    <td className="pr-4 text-slate-600 dark:text-slate-300">
                      {m.inputTokens.toLocaleString()} / {m.outputTokens.toLocaleString()}
                    </td>
                    <td className="pr-4 font-semibold text-slate-900 dark:text-white">
                      {m.totalTokens.toLocaleString()}
                    </td>
                    <td className="pr-4 text-slate-900 dark:text-white">
                      {formatUsdCost(m.costUsd)}
                    </td>
                    <td className="pr-4 text-slate-900 dark:text-white">
                      {m.avgLatencyMs != null ? `${m.avgLatencyMs} ms` : "—"}
                    </td>
                    <td className="pr-4 text-emerald-700 dark:text-emerald-300 font-semibold">
                      {m.successRatePct.toFixed(0)}%
                    </td>
                    <td className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatCompactDateTimeStamp(m.lastActivityAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

