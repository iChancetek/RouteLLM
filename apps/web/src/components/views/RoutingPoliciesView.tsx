"use client";

import React, { useEffect, useState } from "react";
import { Plus, Shield, Trash2 } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { RoutingPolicyRecord, RoutingProfile, ServingProvider } from "@/lib/types";

const PROVIDER_OPTIONS: ServingProvider[] = [
  "openai",
  "anthropic",
  "gemini",
  "deepseek",
  "moonshot",
  "zhipu",
  "groq",
  "together",
  "fireworks",
  "deepinfra",
];

export function RoutingPoliciesView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [policies, setPolicies] = useState<RoutingPolicyRecord[]>([]);
  const [name, setName] = useState("");
  const [profile, setProfile] = useState<RoutingProfile>("balanced");
  const [isDefault, setIsDefault] = useState(true);
  const [allowSame, setAllowSame] = useState(true);
  const [allowCross, setAllowCross] = useState(true);
  const [blockedProvider, setBlockedProvider] = useState<ServingProvider | "">("");
  const [maxPrice, setMaxPrice] = useState("");
  const [monthlyBudget, setMonthlyBudget] = useState("");
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("policies:write");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      setPolicies(await gatewayApi.listRoutingPolicies(token, activeTenantId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load routing policies.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.createRoutingPolicy(token, activeTenantId, {
        name,
        isDefault,
        defaultProfile: profile,
        allowedProviders: [],
        blockedProviders: blockedProvider ? [blockedProvider] : [],
        allowSameProviderFallback: allowSame,
        allowCrossProviderFallback: allowCross,
        maxCostPerMillionInputUsd: maxPrice ? Number(maxPrice) : undefined,
        monthlyBudgetUsd: monthlyBudget ? Number(monthlyBudget) : undefined,
      });
      setName("");
      setBlockedProvider("");
      setMaxPrice("");
      setMonthlyBudget("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create routing policy.");
    }
  }

  async function handleDelete(policyId: string) {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.deleteRoutingPolicy(token, activeTenantId, policyId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete routing policy.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Routing Policies (Layer 1 Authority)</h1>
        <p className="text-xs text-slate-400 mt-1">
          Deterministic tenant governance policies enforced before AI scoring. Policies always take
          precedence over adaptive optimization and failover.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {canWrite && (
        <form
          onSubmit={handleCreate}
          className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Create Deterministic Routing Policy</h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Policy name (e.g. Prod Cost Guard)"
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
            <select
              value={profile}
              onChange={(e) => setProfile(e.target.value as RoutingProfile)}
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            >
              <option value="balanced">Balanced</option>
              <option value="lowest_cost">Lowest Cost</option>
              <option value="lowest_latency">Lowest Latency</option>
              <option value="highest_quality">Highest Quality</option>
              <option value="coding">Coding</option>
              <option value="reasoning">Reasoning</option>
            </select>
            <select
              value={blockedProvider}
              onChange={(e) => setBlockedProvider(e.target.value as ServingProvider | "")}
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            >
              <option value="">No Blocked Provider</option>
              {PROVIDER_OPTIONS.map((p) => (
                <option key={p} value={p}>
                  Block: {p}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min="0"
                step="0.01"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                placeholder="Max $/1M"
                className="px-2.5 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <input
                type="number"
                min="0"
                step="1"
                value={monthlyBudget}
                onChange={(e) => setMonthlyBudget(e.target.value)}
                placeholder="Budget $"
                className="px-2.5 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="accent-cyan-400"
                />
                Default tenant policy
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={allowSame}
                  onChange={(e) => setAllowSame(e.target.checked)}
                  className="accent-cyan-400"
                />
                Same-provider fallback
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={allowCross}
                  onChange={(e) => setAllowCross(e.target.checked)}
                  className="accent-cyan-400"
                />
                Cross-provider fallback
              </label>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold"
            >
              Save Policy
            </button>
          </div>
        </form>
      )}

      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-indigo-400" />
          <h2 className="text-sm font-semibold text-white">
            Tenant Routing Policies ({policies.length})
          </h2>
        </div>

        {policies.length === 0 ? (
          <p className="text-xs text-slate-500">No routing policies defined yet.</p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {policies.map((p) => (
              <div
                key={p.policyId}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <p className="text-white font-medium flex items-center gap-2">
                    {p.name}
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                      v{p.version}
                    </span>
                    {p.isDefault && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                        default
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    profile: {p.defaultProfile} · same-provider fallback:{" "}
                    {String(p.allowSameProviderFallback)} · cross-provider fallback:{" "}
                    {String(p.allowCrossProviderFallback)}
                    {p.blockedProviders.length > 0
                      ? ` · blocked: ${p.blockedProviders.join(",")}`
                      : ""}
                    {p.monthlyBudgetUsd != null ? ` · budget: $${p.monthlyBudgetUsd}/mo` : ""}
                  </p>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(p.policyId)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 self-start sm:self-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

