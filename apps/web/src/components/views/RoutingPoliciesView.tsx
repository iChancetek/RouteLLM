"use client";

import React, { useEffect, useState } from "react";
import { Lock, Plus, Scale, Shield, Trash2 } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  RoutingPolicyRecord,
  RoutingProfile,
  RoutingStrategy,
  ServingProvider,
} from "@/lib/types";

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

const STRATEGY_LABELS: Record<RoutingStrategy, string> = {
  rule_based: "Rule-Based Routing",
  predictive: "Predictive / Learned",
  cascading: "Cascading (Cheap -> Frontier)",
  reliability_policy: "Reliability & Privacy Policy",
};

export function RoutingPoliciesView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [policies, setPolicies] = useState<RoutingPolicyRecord[]>([]);
  const [name, setName] = useState("");
  const [strategy, setStrategy] = useState<RoutingStrategy>("predictive");
  const [profile, setProfile] = useState<RoutingProfile>("balanced");
  const [isDefault, setIsDefault] = useState(true);
  const [allowSame, setAllowSame] = useState(true);
  const [allowCross, setAllowCross] = useState(true);
  const [blockExternalOnSensitiveData, setBlockExternalOnSensitiveData] = useState(false);
  const [enableLoadBalancing, setEnableLoadBalancing] = useState(true);
  const [cascadeMinQualityScore, setCascadeMinQualityScore] = useState("0.70");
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
        defaultStrategy: strategy,
        blockExternalOnSensitiveData,
        enableLoadBalancing,
        cascadeMinQualityScore: cascadeMinQualityScore
          ? Math.max(0.1, Math.min(1.0, Number(cascadeMinQualityScore)))
          : 0.7,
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
        <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-[10px] font-mono uppercase tracking-[0.14em] text-indigo-600 dark:text-indigo-300 mb-2">
          <Scale className="w-3 h-3" />
          Layer 1 Deterministic Policy Authority
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          Routing Policies
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
          Enforce default routing strategies, PII privacy locks, cascading quality gates, endpoint
          load balancing, budget caps, and failover rules before any model scoring runs.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}

      {canWrite && (
        <form
          onSubmit={handleCreate}
          className="p-5 rounded-2xl bg-white dark:bg-[#0B101D]/85 border border-slate-200/90 dark:border-white/[0.08] shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Create Deterministic Routing Policy
            </h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Policy name (e.g. Zero-Leakage Prod)"
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            />
            <select
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as RoutingStrategy)}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            >
              <option value="predictive">Strategy: Predictive / Learned</option>
              <option value="rule_based">Strategy: Rule-Based</option>
              <option value="cascading">Strategy: Cascading (Cheap -&gt; Frontier)</option>
              <option value="reliability_policy">Strategy: Reliability &amp; Policy</option>
            </select>
            <select
              value={profile}
              onChange={(e) => setProfile(e.target.value as RoutingProfile)}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            >
              <option value="balanced">Profile: Balanced</option>
              <option value="lowest_cost">Profile: Lowest Cost</option>
              <option value="lowest_latency">Profile: Lowest Latency</option>
              <option value="highest_quality">Profile: Highest Quality</option>
              <option value="coding">Profile: Coding</option>
              <option value="reasoning">Profile: Reasoning</option>
            </select>
            <select
              value={blockedProvider}
              onChange={(e) => setBlockedProvider(e.target.value as ServingProvider | "")}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
            >
              <option value="">No Blocked Provider</option>
              {PROVIDER_OPTIONS.map((p) => (
                <option key={p} value={p}>
                  Block: {p}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="number"
                min="0"
                step="0.01"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                placeholder="Max $/1M"
                title="Max input price per million tokens (USD)"
                className="px-2 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="number"
                min="0"
                step="1"
                value={monthlyBudget}
                onChange={(e) => setMonthlyBudget(e.target.value)}
                placeholder="Budget $"
                title="Monthly spend budget (USD)"
                className="px-2 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="number"
                min="0.1"
                max="1.0"
                step="0.05"
                value={cascadeMinQualityScore}
                onChange={(e) => setCascadeMinQualityScore(e.target.value)}
                placeholder="Q>=0.70"
                title="Cascading min quality score (0.1 to 1.0)"
                className="px-2 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="accent-indigo-600"
                />
                Default tenant policy
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-rose-700 dark:text-rose-300">
                <input
                  type="checkbox"
                  checked={blockExternalOnSensitiveData}
                  onChange={(e) => setBlockExternalOnSensitiveData(e.target.checked)}
                  className="accent-rose-600"
                />
                <Lock className="w-3.5 h-3.5" />
                Privacy Lock (block external providers on PII)
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableLoadBalancing}
                  onChange={(e) => setEnableLoadBalancing(e.target.checked)}
                  className="accent-indigo-600"
                />
                Round-robin load balancing
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowSame}
                  onChange={(e) => setAllowSame(e.target.checked)}
                  className="accent-indigo-600"
                />
                Same-provider fallback
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowCross}
                  onChange={(e) => setAllowCross(e.target.checked)}
                  className="accent-indigo-600"
                />
                Cross-provider fallback
              </label>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-500 hover:brightness-110 text-white text-xs font-semibold shadow-sm"
            >
              Save Policy
            </button>
          </div>
        </form>
      )}

      <div className="p-5 rounded-2xl bg-white dark:bg-[#0B101D]/85 border border-slate-200/90 dark:border-white/[0.08] shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Tenant Routing Policies ({policies.length})
          </h2>
        </div>

        {policies.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No routing policies defined yet. Create a default policy above to govern strategies,
            PII privacy locking, and failover thresholds.
          </p>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
            {policies.map((p) => (
              <div
                key={p.policyId}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <p className="text-slate-900 dark:text-white font-semibold flex flex-wrap items-center gap-2">
                    {p.name}
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      v{p.version}
                    </span>
                    {p.isDefault && (
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30">
                        default
                      </span>
                    )}
                    {p.defaultStrategy && (
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25">
                        {STRATEGY_LABELS[p.defaultStrategy] ?? p.defaultStrategy}
                      </span>
                    )}
                    {p.blockExternalOnSensitiveData && (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                        <Lock className="w-2.5 h-2.5" />
                        PII Privacy Lock
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                    profile: {p.defaultProfile} · cascade Q&ge;
                    {(p.cascadeMinQualityScore ?? 0.7).toFixed(2)} · load-balance:{" "}
                    {String(p.enableLoadBalancing ?? true)} · fallback same/cross:{" "}
                    {String(p.allowSameProviderFallback)}/{String(p.allowCrossProviderFallback)}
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
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 self-start sm:self-auto"
                    title="Delete routing policy"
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
