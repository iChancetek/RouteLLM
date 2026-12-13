"use client";

import React, { useEffect, useState } from "react";
import { ScrollText } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { AuditLogRecord } from "@/lib/types";

export function AuditLogsView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      if (!activeTenantId) return;
      setError(null);
      try {
        const token = await getIdToken();
        setLogs(await gatewayApi.listAuditLogs(token, activeTenantId));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load audit logs.");
      }
    }
    void load();
  }, [activeTenantId, getIdToken]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Audit Logs</h1>
        <p className="text-xs text-slate-400 mt-1">
          Immutable, append-only Firestore governance trail for{" "}
          <span className="font-mono text-cyan-300">{activeTenantId}</span>.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center gap-2">
          <ScrollText className="w-4 h-4 text-indigo-400" />
          <h2 className="text-sm font-semibold text-white">Recent Events ({logs.length})</h2>
        </div>

        {logs.length === 0 ? (
          <p className="text-xs text-slate-500">No audit events recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {logs.map((log) => (
              <div key={log.eventId} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                <div>
                  <p className="text-white font-mono">{log.action}</p>
                  <p className="text-[11px] text-slate-500">
                    actor: <span className="font-mono">{log.actorUid}</span> · resource:{" "}
                    <span className="font-mono">
                      {log.resourceType}/{log.resourceId}
                    </span>
                  </p>
                </div>
                <span className="text-[11px] text-slate-500 font-mono shrink-0">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

