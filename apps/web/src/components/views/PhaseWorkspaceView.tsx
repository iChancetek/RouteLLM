"use client";

import React from "react";
import { Compass } from "lucide-react";
import { NavItem } from "@/lib/navigation";
import { useAuthTenant } from "@/context/AuthTenantContext";

export function PhaseWorkspaceView({ item }: { item: NavItem }) {
  const { activeTenantId } = useAuthTenant();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[11px] font-mono mb-2">
            Scheduled: {item.phase}
          </span>
          <h1 className="text-2xl font-semibold text-white">{item.label}</h1>
          <p className="text-xs text-slate-400 mt-1">{item.description}</p>
        </div>
      </div>

      <div className="p-6 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center gap-2 text-cyan-400">
          <Compass className="w-4 h-4" />
          <h2 className="text-sm font-semibold text-white">
            Honest Implementation Status — Not Yet Implemented
          </h2>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">
          Per RouteLLM Harness & LOOP Engineering standards, no fabricated metrics or mock provider
          responses are displayed here. This module is scoped for{" "}
          <span className="text-white font-medium">{item.phase}</span> and will persist all data
          exclusively in Cloud Firestore & Firebase Storage under{" "}
          <code className="text-cyan-300">tenants/{activeTenantId}</code>.
        </p>
      </div>
    </div>
  );
}

