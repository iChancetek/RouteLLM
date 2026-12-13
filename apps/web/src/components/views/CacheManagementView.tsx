"use client";

import React, { useEffect, useState } from "react";
import { Database, Trash2 } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { SemanticCacheStats } from "@/lib/types";

export function CacheManagementView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [stats, setStats] = useState<SemanticCacheStats | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("policies:write");

  async function load() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      setStats(await gatewayApi.getCacheStats(token, activeTenantId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load cache stats.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleInvalidate() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const res = await gatewayApi.invalidateCache(token, activeTenantId);
      setFeedback(`Invalidated ${res.invalidatedCount} tenant cache entries.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cache invalidation failed.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Tenant-Isolated Semantic Cache</h1>
          <p className="text-xs text-slate-400 mt-1">
            Exact-match and semantic vector cache scoped strictly by{" "}
            <code className="text-cyan-300">(tenantId, applicationId, modelId, promptVersion)</code>{" "}
            with Firestore TTL expiration. Cached responses are never shared across tenants.
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => void handleInvalidate()}
            className="px-3.5 py-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Invalidate Tenant Cache
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
          {feedback}
        </div>
      )}

      <div className="grid sm:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Cached Entries</span>
            <Database className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="text-2xl font-semibold text-white mt-2">{stats?.entriesCount ?? 0}</p>
        </div>
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800">
          <p className="text-xs text-slate-400">Cache Hits</p>
          <p className="text-2xl font-semibold text-emerald-300 mt-2">{stats?.cacheHits ?? 0}</p>
        </div>
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800">
          <p className="text-xs text-slate-400">Cache Misses</p>
          <p className="text-2xl font-semibold text-slate-200 mt-2">{stats?.cacheMisses ?? 0}</p>
        </div>
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800">
          <p className="text-xs text-slate-400">Hit Rate</p>
          <p className="text-2xl font-semibold text-cyan-300 mt-2">
            {stats?.hitRate != null ? `${(stats.hitRate * 100).toFixed(1)}%` : "No data"}
          </p>
        </div>
      </div>
    </div>
  );
}

