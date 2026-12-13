"use client";

import React, { useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { CircuitBreakerSnapshot, ProviderModelTelemetrySummary } from "@/lib/types";

export function ObservabilityView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [summaries, setSummaries] = useState<ProviderModelTelemetrySummary[]>([]);
  const [circuits, setCircuits] = useState<CircuitBreakerSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!activeTenantId) return;
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      const [tel, cb] = await Promise.all([
        gatewayApi.getProviderTelemetry(token, activeTenantId),
        gatewayApi.listCircuits(token, activeTenantId).catch(() => []),
      ]);
      setSummaries(tel);
      setCircuits(cb);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load telemetry.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Native Observability & Telemetry</h1>
          <p className="text-xs text-slate-400 mt-1">
            Real Firestore-persisted TTFT, latency, throughput (TPS), HTTP 429/5xx, failover counts,
            and native OpenTelemetry instrumentation—operating 100% independently of WYRES.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="px-3 py-2 rounded-lg bg-obsidian-850 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">
            Measured Provider & Model Performance ({summaries.length})
          </h2>
        </div>

        {summaries.length === 0 ? (
          <p className="text-xs text-slate-500">
            No real telemetry events recorded yet for this tenant. Execute requests via the AI
            Gateway or Playground to observe live TTFT, latency, and TPS.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="text-[10px] uppercase text-slate-500 border-b border-slate-800">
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
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {summaries.map((s) => (
                  <tr key={`${s.connectionId}-${s.modelId}`}>
                    <td className="py-2.5 pr-4 text-white">
                      {s.servingProvider}/{s.modelId}
                    </td>
                    <td className="py-2.5 pr-4">{s.sampleCount}</td>
                    <td className="py-2.5 pr-4 text-emerald-300">
                      {(s.successRate * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 pr-4">{s.avgLatencyMs} ms</td>
                    <td className="py-2.5 pr-4">
                      {s.avgTtftMs != null ? `${s.avgTtftMs} ms` : "—"}
                    </td>
                    <td className="py-2.5 pr-4">
                      {s.avgTps != null ? `${s.avgTps} tok/s` : "—"}
                    </td>
                    <td className="py-2.5 pr-4">
                      {s.rateLimit429Count} / {s.server5xxCount}
                    </td>
                    <td className="py-2.5">{s.failoverCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {circuits.length > 0 && (
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5">
          <h2 className="text-sm font-semibold text-white">
            Sliding-Window Circuit States ({circuits.length})
          </h2>
          <div className="divide-y divide-slate-800/80 text-xs font-mono">
            {circuits.map((c) => (
              <div key={`${c.connectionId}-${c.modelId}`} className="py-2 flex justify-between">
                <span className="text-white">
                  {c.servingProvider}/{c.modelId}
                </span>
                <span className="text-cyan-300">
                  {c.state} · err {(c.errorRate * 100).toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

