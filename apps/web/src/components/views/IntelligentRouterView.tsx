"use client";

import React, { useEffect, useState } from "react";
import { Activity, GitBranch, Play, ShieldAlert } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  CircuitBreakerSnapshot,
  RoutingDecisionRecord,
  RoutingPolicyRecord,
  RoutingProfile,
} from "@/lib/types";

const ALIASES = [
  "auto",
  "fast",
  "balanced",
  "lowest-cost",
  "quality",
  "reasoning",
  "coding",
  "research",
  "long-context",
  "vision",
];

export function IntelligentRouterView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [policies, setPolicies] = useState<RoutingPolicyRecord[]>([]);
  const [circuits, setCircuits] = useState<CircuitBreakerSnapshot[]>([]);
  const [aliasOrModel, setAliasOrModel] = useState("auto");
  const [profile, setProfile] = useState<RoutingProfile | "">("");
  const [policyId, setPolicyId] = useState("");
  const [prompt, setPrompt] = useState(
    "Write a FastAPI dependency that validates Firebase Auth tokens and enforces RBAC."
  );
  const [decision, setDecision] = useState<RoutingDecisionRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const [pols, circs] = await Promise.all([
        gatewayApi.listRoutingPolicies(token, activeTenantId),
        gatewayApi.listCircuits(token, activeTenantId),
      ]);
      setPolicies(pols);
      setCircuits(circs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load routing metadata.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleSimulate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setLoading(true);
    setError(null);
    setDecision(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.evaluateRouting(token, activeTenantId, {
        model: aliasOrModel,
        messages: [{ role: "user", content: prompt }],
        routingProfile: profile || undefined,
        policyId: policyId || undefined,
      });
      setDecision(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dry-run routing evaluation failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Intelligent Router (3-Layer Control Plane)</h1>
        <p className="text-xs text-slate-400 mt-1">
          Simulate Layer 1 (Deterministic Policy & Capabilities) → Layer 2 (Zero-LLM Task
          Classification & Multi-Factor Scoring) without invoking any upstream provider. Works
          identically for same-provider and cross-provider routing.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSimulate}
        className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4"
      >
        <div className="flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">Explainable Dry-Run Route Simulator</h2>
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Model or Alias</label>
            <select
              value={aliasOrModel}
              onChange={(e) => setAliasOrModel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
            >
              {ALIASES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Profile Override</label>
            <select
              value={profile}
              onChange={(e) => setProfile(e.target.value as RoutingProfile | "")}
              className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            >
              <option value="">Auto from Alias / Policy</option>
              <option value="balanced">Balanced</option>
              <option value="lowest_cost">Lowest Cost</option>
              <option value="lowest_latency">Lowest Latency</option>
              <option value="highest_quality">Highest Quality</option>
              <option value="coding">Coding</option>
              <option value="reasoning">Reasoning</option>
              <option value="long_context">Long Context</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Routing Policy</label>
            <select
              value={policyId}
              onChange={(e) => setPolicyId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            >
              <option value="">Default Active Policy</option>
              {policies.map((p) => (
                <option key={p.policyId} value={p.policyId}>
                  {p.name} (v{p.version})
                </option>
              ))}
            </select>
          </div>
        </div>

        <textarea
          rows={3}
          required
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
        />

        <button
          type="submit"
          disabled={loading}
          className="px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Play className="w-3.5 h-3.5" />
          {loading ? "Evaluating..." : "Run Explainable Route Simulation"}
        </button>
      </form>

      {decision && (
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-mono uppercase text-cyan-400">
                Selected Route ({decision.mode} · {decision.routingScope})
              </p>
              <h3 className="text-lg font-semibold text-white font-mono">
                {decision.selectedServingProvider}/{decision.selectedModelId}
              </h3>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] font-mono">
              <span className="px-2 py-1 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300">
                task: {decision.detectedTaskCategory}
              </span>
              <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                profile: {decision.resolvedProfile}
              </span>
              <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                ~{decision.estimatedInputTokens} in tokens
              </span>
            </div>
          </div>

          <div className="divide-y divide-slate-800/80">
            {decision.candidatesEvaluated.map((c) => (
              <div
                key={c.entryId}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-mono text-white">
                    {c.servingProvider}/{c.modelId}
                  </span>
                  <span className="ml-2 text-[10px] font-mono uppercase text-slate-400">
                    family: {c.modelFamily} · circuit: {c.circuitState}
                  </span>
                </div>
                {c.eligible ? (
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span className="text-emerald-300 font-semibold">
                      score: {c.totalScore?.toFixed(3)}
                    </span>
                    <span className="text-slate-400">
                      (cost {c.scoreBreakdown.cost} · lat {c.scoreBreakdown.latency} · fit{" "}
                      {c.scoreBreakdown.quality_fit} · rel {c.scoreBreakdown.reliability})
                    </span>
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1 text-rose-300 text-[11px] font-mono">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Excluded: {c.exclusionReasons.join(", ")}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Circuit Breakers */}
      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-white">
            Live Circuit Breakers ({circuits.length})
          </h2>
        </div>
        {circuits.length === 0 ? (
          <p className="text-xs text-slate-500">
            No runtime circuit telemetry recorded yet for this tenant. Invoke models through the AI
            Gateway to observe real sliding-window health.
          </p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {circuits.map((cb) => (
              <div
                key={`${cb.connectionId}-${cb.modelId}`}
                className="py-2.5 flex items-center justify-between text-xs font-mono"
              >
                <span className="text-white">
                  {cb.servingProvider}/{cb.modelId}
                </span>
                <span className="text-slate-300">
                  state: {cb.state} · err: {(cb.errorRate * 100).toFixed(1)}% · avg:{" "}
                  {cb.avgLatencyMs != null ? `${cb.avgLatencyMs} ms` : "—"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

