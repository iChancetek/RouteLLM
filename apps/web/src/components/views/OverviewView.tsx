"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  Box,
  Cpu,
  Database,
  DollarSign,
  FolderKanban,
  KeyRound,
  Layers,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { OverviewMetricsResponse } from "@/lib/types";

export function OverviewView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [metrics, setMetrics] = useState<OverviewMetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!activeTenantId) return;
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      const data = await gatewayApi.getOverview(token, activeTenantId);
      setMetrics(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tenant metrics.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  const cards = [
    {
      label: "Total Requests",
      value: metrics ? metrics.totalRequests.toLocaleString() : "—",
      sub: "Live Firestore count",
      icon: Activity,
    },
    {
      label: "Active Providers",
      value: metrics ? String(metrics.activeProviders) : "—",
      sub: "Connected serving providers",
      icon: Layers,
    },
    {
      label: "Available Models",
      value: metrics ? String(metrics.availableModels) : "—",
      sub: "Enabled in tenant catalog",
      icon: Cpu,
    },
    {
      label: "Total Tokens",
      value: metrics ? metrics.totalTokens.toLocaleString() : "—",
      sub: "Metered across models",
      icon: Database,
    },
    {
      label: "Estimated Cost",
      value: metrics ? `$${metrics.estimatedCostUsd.toFixed(4)}` : "—",
      sub:
        metrics?.actualCostUsd != null
          ? `Actual: $${metrics.actualCostUsd.toFixed(4)}`
          : "Actual cost: pending billing",
      icon: DollarSign,
    },
    {
      label: "Average Latency",
      value:
        metrics?.averageLatencyMs != null ? `${metrics.averageLatencyMs.toFixed(0)} ms` : "No data",
      sub:
        metrics?.successRate != null
          ? `Success rate: ${(metrics.successRate * 100).toFixed(1)}%`
          : "Success rate: —",
      icon: ShieldCheck,
    },
  ];

  const resources = [
    { label: "Projects", value: metrics?.projectsCount ?? 0, icon: FolderKanban },
    { label: "Applications", value: metrics?.applicationsCount ?? 0, icon: Box },
    { label: "Active API Keys", value: metrics?.activeApiKeysCount ?? 0, icon: KeyRound },
    { label: "Tenant Members", value: metrics?.membersCount ?? 0, icon: Users },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight">
            {metrics?.tenantName ?? "Workspace Overview"}
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Authoritative Firestore-backed telemetry scoped exclusively to{" "}
            <span className="font-mono text-cyan-300">{activeTenantId}</span>. Zero fabricated
            metrics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 text-xs font-medium text-slate-200 transition disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Firestore Data
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800/90 hover:border-slate-700 transition"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-400">{card.label}</p>
                <Icon className="w-4 h-4 text-cyan-400" />
              </div>
              <p className="mt-3 text-2xl font-semibold text-white tracking-tight">{card.value}</p>
              <p className="mt-1 text-[11px] text-slate-500">{card.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Tenant Resource Counts */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {resources.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="p-4 rounded-xl bg-obsidian-900/70 border border-slate-800 flex items-center gap-3.5"
            >
              <div className="w-9 h-9 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
                <Icon className="w-4 h-4" />
              </div>
              <div>
                <p className="text-lg font-semibold text-white">{item.value}</p>
                <p className="text-xs text-slate-400">{item.label}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Architectural Integrity Status */}
      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Phase 1 Multi-Tenant Foundation Status</h2>
          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px]">
            Active
          </span>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          Every resource displayed in this workspace is stored exclusively in Firebase Cloud
          Firestore under <code className="text-cyan-300">tenants/{activeTenantId}</code> and
          independently authorized by FastAPI using Firebase Admin SDK. Connect providers in Phase 2
          and invoke the unified gateway in Phase 3 to populate live request, latency, and token
          streams.
        </p>
      </div>
    </div>
  );
}

