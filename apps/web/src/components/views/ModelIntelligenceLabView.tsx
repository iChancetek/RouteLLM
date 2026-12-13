"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, FlaskConical, Play, RotateCcw, Sparkles } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  AdaptiveRecommendation,
  BenchmarkRecord,
  EvaluationRunRecord,
  ModelPromotionRecord,
  ModelRegistryEntry,
} from "@/lib/types";

export function ModelIntelligenceLabView({
  initialTab = "evaluations",
}: {
  initialTab?: "benchmarks" | "evaluations" | "promotions" | "adaptive";
}) {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [tab, setTab] = useState<"benchmarks" | "evaluations" | "promotions" | "adaptive">(
    initialTab
  );
  const [benchmarks, setBenchmarks] = useState<BenchmarkRecord[]>([]);
  const [evaluations, setEvaluations] = useState<EvaluationRunRecord[]>([]);
  const [promotions, setPromotions] = useState<ModelPromotionRecord[]>([]);
  const [recommendations, setRecommendations] = useState<AdaptiveRecommendation[]>([]);
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);

  const [benchName, setBenchName] = useState("");
  const [casePrompt, setCasePrompt] = useState('Return valid JSON {"status":"ok"}');
  const [caseContains, setCaseContains] = useState("ok");
  const [requireJson, setRequireJson] = useState(true);

  const [runBenchId, setRunBenchId] = useState("");
  const [runModel, setRunModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canEvalWrite = permissions.includes("evaluations:write");
  const canPolicyWrite = permissions.includes("policies:write");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const [bList, eList, pList, mList, rList] = await Promise.all([
        gatewayApi.listBenchmarks(token, activeTenantId),
        gatewayApi.listEvaluations(token, activeTenantId),
        gatewayApi.listPromotions(token, activeTenantId),
        gatewayApi.listModels(token, activeTenantId),
        gatewayApi.listAdaptiveRecommendations(token, activeTenantId).catch(() => []),
      ]);
      setBenchmarks(bList);
      setEvaluations(eList);
      setPromotions(pList);
      setRecommendations(rList);
      const enabled = mList.filter((m) => m.enabled);
      setModels(enabled);
      if (!runBenchId && bList[0]) setRunBenchId(bList[0].benchmarkId);
      if (!runModel && enabled[0]) setRunModel(`${enabled[0].servingProvider}/${enabled[0].modelId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Model Intelligence Lab.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleCreateBenchmark(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      await gatewayApi.createBenchmark(token, activeTenantId, {
        name: benchName,
        domain: "structured_outputs",
        cases: [
          {
            caseId: "case_1",
            prompt: casePrompt,
            expectedContains: caseContains ? [caseContains] : [],
            requireValidJson: requireJson,
            requiredJsonKeys: [],
          },
        ],
      });
      setBenchName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create benchmark.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRunEval(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !runBenchId || !runModel) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      await gatewayApi.runEvaluation(token, activeTenantId, {
        benchmarkId: runBenchId,
        models: [runModel],
      });
      await load();
      setTab("evaluations");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evaluation run failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(id: string) {
    if (!activeTenantId) return;
    const token = await getIdToken();
    await gatewayApi.approvePromotion(token, activeTenantId, id);
    await load();
  }

  async function handleRollback(id: string) {
    if (!activeTenantId) return;
    const token = await getIdToken();
    await gatewayApi.rollbackPromotion(token, activeTenantId, id);
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Model Intelligence & Evaluation Lab</h1>
          <p className="text-xs text-slate-400 mt-1">
            Repeatable tenant-isolated benchmarks, deterministic rule evaluators, human reviews,
            and gated shadow/canary model promotion controls.
          </p>
        </div>
        <div className="flex gap-1.5 bg-obsidian-900 p-1 rounded-xl border border-slate-800 text-xs">
          {(["benchmarks", "evaluations", "promotions", "adaptive"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-lg capitalize font-medium ${
                tab === t ? "bg-indigo-500 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {tab === "benchmarks" && (
        <div className="space-y-4">
          {canEvalWrite && (
            <form
              onSubmit={handleCreateBenchmark}
              className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3"
            >
              <h2 className="text-sm font-semibold text-white">Create Repeatable Benchmark Suite</h2>
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={benchName}
                  onChange={(e) => setBenchName(e.target.value)}
                  placeholder="Benchmark name (e.g. JSON Extraction Regression)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
                <input
                  type="text"
                  value={caseContains}
                  onChange={(e) => setCaseContains(e.target.value)}
                  placeholder="Expected substring check"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
              </div>
              <textarea
                rows={2}
                required
                value={casePrompt}
                onChange={(e) => setCasePrompt(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <div className="flex items-center justify-between text-xs">
                <label className="inline-flex items-center gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={requireJson}
                    onChange={(e) => setRequireJson(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  Require valid JSON output
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-indigo-500 text-white font-semibold"
                >
                  Save Benchmark
                </button>
              </div>
            </form>
          )}

          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5">
            <h2 className="text-sm font-semibold text-white">
              Tenant Benchmarks ({benchmarks.length})
            </h2>
            {benchmarks.length === 0 ? (
              <p className="text-xs text-slate-500">No benchmarks created yet.</p>
            ) : (
              benchmarks.map((b) => (
                <div
                  key={b.benchmarkId}
                  className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="text-white font-medium">{b.name}</p>
                    <p className="text-[11px] font-mono text-slate-400">
                      {b.benchmarkId} · {b.cases.length} cases · domain: {b.domain}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "evaluations" && (
        <div className="space-y-4">
          {canEvalWrite && benchmarks.length > 0 && models.length > 0 && (
            <form
              onSubmit={handleRunEval}
              className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 grid sm:grid-cols-3 gap-3"
            >
              <select
                value={runBenchId}
                onChange={(e) => setRunBenchId(e.target.value)}
                className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              >
                {benchmarks.map((b) => (
                  <option key={b.benchmarkId} value={b.benchmarkId}>
                    {b.name}
                  </option>
                ))}
              </select>
              <select
                value={runModel}
                onChange={(e) => setRunModel(e.target.value)}
                className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
              >
                {models.map((m) => (
                  <option key={m.entryId} value={`${m.servingProvider}/${m.modelId}`}>
                    {m.servingProvider}/{m.modelId}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                {busy ? "Evaluating..." : "Run Deterministic Evaluation"}
              </button>
            </form>
          )}

          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">
                Evaluation Scorecards ({evaluations.length})
              </h2>
            </div>
            {evaluations.length === 0 ? (
              <p className="text-xs text-slate-500">No evaluation runs recorded yet.</p>
            ) : (
              evaluations.map((ev) => (
                <div
                  key={ev.evaluationId}
                  className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-white font-semibold">{ev.benchmarkName}</p>
                    <span className="font-mono text-[10px] text-slate-400">
                      {ev.evaluationId} · {ev.evaluationMethod}
                    </span>
                  </div>
                  {ev.scorecards.map((sc) => (
                    <div
                      key={sc.requestedModel}
                      className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-300"
                    >
                      <span>{sc.requestedModel}</span>
                      <span className="text-emerald-300">
                        score {(sc.avgScore * 100).toFixed(1)}% · pass{" "}
                        {(sc.passRate * 100).toFixed(0)}% · {sc.avgLatencyMs} ms
                        {sc.regressionDelta != null
                          ? ` · delta ${sc.regressionDelta >= 0 ? "+" : ""}${(sc.regressionDelta * 100).toFixed(1)}%`
                          : ""}
                      </span>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "promotions" && (
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
          <h2 className="text-sm font-semibold text-white">
            Shadow, Canary & Controlled Rollouts ({promotions.length})
          </h2>
          {promotions.length === 0 ? (
            <p className="text-xs text-slate-500">
              No model promotions active. Promotions require a passing tenant evaluation meeting
              your minimum score threshold—models are never auto-promoted without evidence.
            </p>
          ) : (
            promotions.map((pr) => (
              <div
                key={pr.promotionId}
                className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="text-white font-medium">{pr.name}</p>
                  <p className="font-mono text-[11px] text-slate-400">
                    {pr.candidateModel} vs {pr.baselineModel} · stage: {pr.stage} (
                    {pr.canaryPercentage}%) · eval score: {(pr.observedEvalScore * 100).toFixed(1)}%
                  </p>
                </div>
                {canPolicyWrite && pr.stage !== "promoted" && pr.stage !== "rolled_back" && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleApprove(pr.promotionId)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRollback(pr.promotionId)}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Rollback
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === "adaptive" && (
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">
                Adaptive Optimization Recommendations ({recommendations.length})
              </h2>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-mono">
              Advisory Only · Human Approval Required
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Computed strictly from observed Firestore telemetry, evaluations, and verified pricing.
            RouteLLM never autonomously alters policies, permissions, or budgets.
          </p>
          {recommendations.length === 0 ? (
            <p className="text-xs text-slate-500">
              No optimization anomalies or cost-saving shifts detected yet. Run traffic or
              evaluations to populate evidence-backed insights.
            </p>
          ) : (
            recommendations.map((rec) => (
              <div
                key={rec.recommendationId}
                className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-white font-semibold">{rec.title}</p>
                  <span
                    className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase ${
                      rec.severity === "critical"
                        ? "bg-rose-500/15 text-rose-300"
                        : rec.severity === "warning"
                        ? "bg-amber-500/15 text-amber-300"
                        : "bg-cyan-500/15 text-cyan-300"
                    }`}
                  >
                    {rec.category} · {rec.severity}
                  </span>
                </div>
                <p className="text-slate-300">{rec.summary}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

