"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Pause,
  PieChart,
  Play,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  CircuitBreakerSnapshot,
  ProviderModelTelemetrySummary,
  UsageMeteringRecord,
} from "@/lib/types";
import {
  InteractiveBarChart,
  InteractiveDonutChart,
  RealtimeLatencySparkBars,
} from "@/components/charts/TelemetryCharts";
import { DeepDiveContent, DeepDiveDrawer } from "@/components/DeepDiveDrawer";
import { formatCompactDateTimeStamp, getProviderPalette } from "@/lib/live-telemetry";

interface ObservabilityViewProps {
  onNavigate?: (sectionId: string) => void;
}

export function ObservabilityView({ onNavigate }: ObservabilityViewProps) {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [summaries, setSummaries] = useState<ProviderModelTelemetrySummary[]>([]);
  const [circuits, setCircuits] = useState<CircuitBreakerSnapshot[]>([]);
  const [usage, setUsage] = useState<UsageMeteringRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [livePolling, setLivePolling] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deepDive, setDeepDive] = useState<DeepDiveContent | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!activeTenantId) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const token = await getIdToken();
        const [tel, cb, uList] = await Promise.all([
          gatewayApi.getProviderTelemetry(token, activeTenantId),
          gatewayApi.listCircuits(token, activeTenantId).catch(() => []),
          gatewayApi.listUsage(token, activeTenantId).catch(() => [] as UsageMeteringRecord[]),
        ]);
        setSummaries(tel);
        setCircuits(cb);
        setUsage(uList);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "Failed to load telemetry.");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [activeTenantId, getIdToken]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!livePolling || !activeTenantId) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 8000);
    return () => window.clearInterval(id);
  }, [livePolling, activeTenantId, load]);

  const sampleDonut = useMemo(
    () =>
      summaries.slice(0, 7).map((s, idx) => {
        const pal = getProviderPalette(s.servingProvider, idx);
        return {
          id: `${s.connectionId}-${s.modelId}`,
          label: s.modelId,
          sublabel: `${s.servingProvider} · ${(s.successRate * 100).toFixed(0)}% ok`,
          value: s.sampleCount,
          color: pal.hex,
          gradientTo: pal.to,
        };
      }),
    [summaries]
  );

  const latencyBars = useMemo(
    () =>
      summaries
        .slice()
        .sort((a, b) => b.avgLatencyMs - a.avgLatencyMs)
        .slice(0, 8)
        .map((s, idx) => {
          const pal = getProviderPalette(s.servingProvider, idx);
          return {
            id: `${s.connectionId}-${s.modelId}`,
            label: s.modelId,
            sublabel: `${s.servingProvider} · ${s.sampleCount} samples`,
            value: Math.round(s.avgLatencyMs),
            color: pal.hex,
            gradientTo: pal.to,
          };
        }),
    [summaries]
  );

  function inspectModelSummary(s: ProviderModelTelemetrySummary) {
    const matchedUsage = usage.filter(
      (u) => u.servingProvider === s.servingProvider && u.modelId === s.modelId
    );
    const failedUsage = matchedUsage.filter((u) => u.status !== "succeeded");
    const slowestUsage = [...matchedUsage].sort((a, b) => b.latencyMs - a.latencyMs);
    const toUsageRow = (u: UsageMeteringRecord) => ({
      id: `obs-u-${u.usageId}`,
      title: `${u.servingProvider}/${u.modelId}`,
      subtitle: `${u.inputTokens} in / ${u.outputTokens} out · Req ${u.requestId} · ${formatCompactDateTimeStamp(u.createdAt)}`,
      badge: u.status,
      badgeTone: (u.status === "succeeded" ? "emerald" : "rose") as "emerald" | "rose",
      metric: `${Math.round(u.latencyMs)} ms`,
    });

    setDeepDive({
      eyebrow: "Telemetry Deep Dive",
      title: `${s.servingProvider}/${s.modelId}`,
      subtitle: `Connection: ${s.connectionId} · ${s.sampleCount} measured samples`,
      accentColor: getProviderPalette(s.servingProvider).hex,
      kpis: [
        {
          label: "Avg Latency",
          value: `${Math.round(s.avgLatencyMs)} ms`,
          hint: "Slowest calls first",
          detail: {
            eyebrow: "Telemetry · Latency Ranking",
            title: `${s.modelId} Slowest Calls`,
            subtitle: `Measured mean RTT: ${Math.round(s.avgLatencyMs)} ms`,
            accentColor: "#2563eb",
            itemsTitle: "Sorted by Highest Latency",
            items: slowestUsage.slice(0, 20).map(toUsageRow),
          },
        },
        {
          label: "Success Rate",
          value: `${(s.successRate * 100).toFixed(1)}%`,
          hint: `${failedUsage.length} failed`,
          detail: {
            eyebrow: "Telemetry · Execution Outcomes",
            title: `${s.modelId} Outcomes (${(s.successRate * 100).toFixed(1)}% ok)`,
            subtitle: "Failed executions listed first for diagnostics.",
            accentColor: failedUsage.length > 0 ? "#dc2626" : "#10b981",
            itemsTitle: "Recent Samples",
            items: [...failedUsage, ...matchedUsage.filter((u) => u.status === "succeeded")]
              .slice(0, 20)
              .map(toUsageRow),
          },
        },
        {
          label: "Avg TPS",
          value: s.avgTps != null ? `${s.avgTps} tok/s` : "—",
          hint: "Output throughput",
          detail: {
            eyebrow: "Telemetry · Token Throughput",
            title: `${s.modelId} Highest Token Calls`,
            subtitle: "Sorted by output token generation volume.",
            accentColor: "#0284c7",
            itemsTitle: "Largest Output Calls",
            items: [...matchedUsage]
              .sort((a, b) => b.outputTokens - a.outputTokens)
              .slice(0, 20)
              .map(toUsageRow),
          },
        },
        {
          label: "Avg TTFT",
          value: s.avgTtftMs != null ? `${s.avgTtftMs} ms` : "—",
          hint: "First-token latency",
          detail: {
            eyebrow: "Telemetry · Time to First Token",
            title: `${s.modelId} Recent Executions`,
            subtitle: `Average TTFT: ${s.avgTtftMs != null ? `${s.avgTtftMs} ms` : "Non-streaming"}`,
            accentColor: "#eab308",
            itemsTitle: "Recent Samples",
            items: matchedUsage.slice(0, 20).map(toUsageRow),
          },
        },
        {
          label: "429 / 5xx",
          value: `${s.rateLimit429Count} / ${s.server5xxCount}`,
          hint: "Upstream error counters",
          detail: {
            eyebrow: "Telemetry · Error Diagnostics",
            title: `${s.modelId} Failed Executions (${failedUsage.length})`,
            subtitle: `HTTP 429: ${s.rateLimit429Count} · HTTP 5xx: ${s.server5xxCount}`,
            accentColor: "#dc2626",
            itemsTitle: "Failed Calls",
            items: failedUsage.slice(0, 20).map(toUsageRow),
          },
        },
        {
          label: "Failovers",
          value: String(s.failoverCount),
          hint: "Automatic switches",
          detail: {
            eyebrow: "Telemetry · Circuit & Failover",
            title: `${s.modelId} Failover Summary (${s.failoverCount})`,
            subtitle: `Connection ID: ${s.connectionId}`,
            accentColor: "#eab308",
            itemsTitle: "Recent Executions",
            items: matchedUsage.slice(0, 20).map(toUsageRow),
          },
        },
      ],
      itemsTitle: `Recent Executions for ${s.modelId} (${matchedUsage.length})`,
      items: matchedUsage.slice(0, 12).map(toUsageRow),
      actionLabel: "Open AI Gateway",
      actionSection: "ai-gateway",
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.16em] text-indigo-600 dark:text-cyan-400 font-semibold">
            <Activity className="w-3.5 h-3.5" />
            OpenTelemetry · WYRES · Native Telemetry
            <button
              type="button"
              onClick={() => setLivePolling((v) => !v)}
              className={`px-2 py-0.5 rounded-full border text-[10px] inline-flex items-center gap-1 ${
                livePolling
                  ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                  : "bg-slate-100 dark:bg-white/[0.05] border-slate-300 text-slate-600"
              }`}
            >
              {livePolling ? "LIVE · 8s" : "PAUSED"}
              {livePolling ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
            </button>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-chrome mt-0.5">
            Native Observability &amp; Telemetry
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Real Firestore-persisted TTFT, latency, throughput (TPS), HTTP 429/5xx, failover counts,
            and native OpenTelemetry instrumentation—operating 100% independently of WYRES.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load(false)}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl bg-white dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shadow-sm dark:shadow-none"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* Colorful Live Bar & Pie Telemetry Charts */}
      <div className="grid xl:grid-cols-12 gap-5">
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
            <PieChart className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
            Sample Volume Share by Model
          </h2>
          <InteractiveDonutChart
            data={sampleDonut}
            centerLabel="Samples"
            emptyText="Execute requests via AI Gateway or Playground to observe live sample distributions."
            onSliceClick={(d) => {
              const found = summaries.find((s) => `${s.connectionId}-${s.modelId}` === d.id);
              if (found) inspectModelSummary(found);
            }}
          />
        </div>

        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            Average Latency by Model (ms)
          </h2>
          <InteractiveBarChart
            data={latencyBars}
            unit="ms"
            emptyText="Measured model latencies will render here once live traffic flows."
            onBarClick={(d) => {
              const found = summaries.find((s) => `${s.connectionId}-${s.modelId}` === d.id);
              if (found) inspectModelSummary(found);
            }}
          />
        </div>
      </div>

      {/* Real-Time Latency Spark Strip */}
      <div className="future-glass rounded-2xl p-5 space-y-3">
        <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
          Live Execution Latency Pulse
        </h2>
        <RealtimeLatencySparkBars records={usage} />
      </div>

      {/* Measured Table (Clickable Rows) */}
      <div className="future-glass rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Measured Provider &amp; Model Performance ({summaries.length})
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">Click any row for deeper dive</span>
        </div>

        {summaries.length === 0 ? (
          <p className="text-xs text-slate-500">
            No real telemetry events recorded yet for this tenant. Execute requests via the AI
            Gateway or Playground to observe live TTFT, latency, and TPS.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="text-[10px] uppercase text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 pr-4">Model</th>
                  <th className="py-2 pr-4">Samples</th>
                  <th className="py-2 pr-4">Success</th>
                  <th className="py-2 pr-4">Avg Latency</th>
                  <th className="py-2 pr-4">Avg TTFT</th>
                  <th className="py-2 pr-4">Avg TPS</th>
                  <th className="py-2 pr-4">429 / 5xx</th>
                  <th className="py-2">Failovers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                {summaries.map((s) => (
                  <tr
                    key={`${s.connectionId}-${s.modelId}`}
                    onClick={() => inspectModelSummary(s)}
                    className="hover:bg-indigo-50/60 dark:hover:bg-white/[0.04] cursor-pointer transition"
                  >
                    <td className="py-2.5 pr-4 font-semibold text-slate-900 dark:text-white">
                      {s.servingProvider}/{s.modelId}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-700 dark:text-slate-200">{s.sampleCount}</td>
                    <td className="py-2.5 pr-4 text-emerald-700 dark:text-emerald-300 font-semibold">
                      {(s.successRate * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 pr-4 text-slate-700 dark:text-slate-200">
                      {Math.round(s.avgLatencyMs)} ms
                    </td>
                    <td className="py-2.5 pr-4 text-slate-700 dark:text-slate-200">
                      {s.avgTtftMs != null ? `${s.avgTtftMs} ms` : "—"}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-700 dark:text-slate-200">
                      {s.avgTps != null ? `${s.avgTps} tok/s` : "—"}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-700 dark:text-slate-200">
                      {s.rateLimit429Count} / {s.server5xxCount}
                    </td>
                    <td className="py-2.5 text-slate-700 dark:text-slate-200">{s.failoverCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {circuits.length > 0 && (
        <div className="future-glass rounded-2xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Sliding-Window Circuit States ({circuits.length})
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs font-mono">
            {circuits.map((c) => (
              <div
                key={`${c.connectionId}-${c.modelId}`}
                className="p-3 rounded-xl bg-slate-50 dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
              >
                <span className="text-slate-900 dark:text-white truncate">
                  {c.servingProvider}/{c.modelId}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] shrink-0">
                  {c.state} · {(c.errorRate * 100).toFixed(0)}% err
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <DeepDiveDrawer
        content={deepDive}
        onClose={() => setDeepDive(null)}
        onNavigate={onNavigate}
      />
    </div>
  );
}
