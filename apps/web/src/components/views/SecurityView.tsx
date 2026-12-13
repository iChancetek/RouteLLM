"use client";

import React from "react";
import { Lock, ShieldCheck, Database, HardDrive } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";

export function SecurityView() {
  const { activeTenantId, activeRole, permissions } = useAuthTenant();

  const controls = [
    {
      title: "Firebase Authentication & Token Verification",
      detail: "FastAPI verifies Firebase ID tokens with revocation checks on every control-plane request.",
      icon: Lock,
    },
    {
      title: "Dual-Layer Multi-Tenant Enforcement",
      detail: `Firestore Security Rules and independent FastAPI TenantContext enforce strict isolation for ${activeTenantId}.`,
      icon: ShieldCheck,
    },
    {
      title: "Exclusive Firestore Persistence",
      detail: "All tenant metadata, hashed API keys, usage, billing ledgers, and audit trails are stored exclusively in Firestore.",
      icon: Database,
    },
    {
      title: "Tenant-Scoped Firebase Storage",
      detail: `Binary artifacts are strictly isolated under tenants/${activeTenantId}/{category}/{fileId}/{filename} with size and MIME validation.`,
      icon: HardDrive,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Security Posture</h1>
        <p className="text-xs text-slate-400 mt-1">
          Verified tenant security controls and active RBAC permission set for your current role (
          <span className="font-mono uppercase text-indigo-300">{activeRole}</span>).
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        {controls.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.title} className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2">
              <div className="flex items-center gap-2 text-cyan-400">
                <Icon className="w-4 h-4" />
                <h2 className="text-sm font-semibold text-white">{c.title}</h2>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">{c.detail}</p>
            </div>
          );
        })}
      </div>

      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <h2 className="text-sm font-semibold text-white">
          Verified Effective Permissions ({permissions.length})
        </h2>
        <div className="flex flex-wrap gap-1.5">
          {permissions.map((p) => (
            <span
              key={p}
              className="px-2 py-1 rounded-md bg-obsidian-950 border border-slate-800 text-[11px] font-mono text-slate-300"
            >
              {p}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

