"use client";

import React, { useEffect, useState } from "react";
import { DollarSign, Plus, Wallet } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  BillingLedgerEntry,
  BudgetRecord,
  CostIntelligenceSummary,
  UsageMeteringRecord,
} from "@/lib/types";

export function BillingCostView({
  initialTab = "cost",
}: {
  initialTab?: "usage" | "cost" | "billing";
}) {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [tab, setTab] = useState<"usage" | "cost" | "billing">(initialTab);
  const [usage, setUsage] = useState<UsageMeteringRecord[]>([]);
  const [summary, setSummary] = useState<CostIntelligenceSummary | null>(null);
  const [ledger, setLedger] = useState<BillingLedgerEntry[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);

  const [budgetName, setBudgetName] = useState("");
  const [budgetLimit, setBudgetLimit] = useState("100");
  const [creditAmount, setCreditAmount] = useState("50");
  const [creditNotes, setCreditNotes] = useState("Initial credit allocation");
  const [error, setError] = useState<string | null>(null);

  const canBillingRead = permissions.includes("billing:read");
  const canBillingWrite = permissions.includes("billing:write");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      setUsage(await gatewayApi.listUsage(token, activeTenantId));
      if (canBillingRead) {
        const [ci, led, bud] = await Promise.all([
          gatewayApi.getCostIntelligence(token, activeTenantId),
          gatewayApi.listBillingLedger(token, activeTenantId),
          gatewayApi.listBudgets(token, activeTenantId),
        ]);
        setSummary(ci);
        setLedger(led);
        setBudgets(bud);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load billing/usage data.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleCreateBudget(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.createBudget(token, activeTenantId, {
        name: budgetName,
        scope: "tenant",
        period: "monthly",
        limitUsd: Number(budgetLimit),
        hardStop: true,
      });
      setBudgetName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create budget.");
    }
  }

  async function handleAddCredit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.appendBillingEntry(token, activeTenantId, {
        entryType: "credit",
        amountUsd: Number(creditAmount),
        costStatus: "reconciled",
        notes: creditNotes,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record billing credit.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Usage, Cost Intelligence & Billing</h1>
          <p className="text-xs text-slate-400 mt-1">
            Exclusive Firestore-backed usage metering, immutable billing ledger separating provider
            cost from customer charges, and atomic transactional budgets.
          </p>
        </div>
        <div className="flex gap-1.5 bg-obsidian-900 p-1 rounded-xl border border-slate-800 text-xs">
          {(["usage", "cost", "billing"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-lg capitalize font-medium ${
                tab === t ? "bg-indigo-500 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {t === "cost" ? "Cost Intelligence" : t}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800">
            <p className="text-xs text-slate-400">Provider Cost (Ledger)</p>
            <p className="text-xl font-semibold text-white mt-1 font-mono">
              ${summary.totalProviderCostUsd.toFixed(4)}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800">
            <p className="text-xs text-slate-400">Customer Charge</p>
            <p className="text-xl font-semibold text-cyan-300 mt-1 font-mono">
              ${summary.totalCustomerChargeUsd.toFixed(4)}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800">
            <p className="text-xs text-slate-400">Credit Balance</p>
            <p className="text-xl font-semibold text-emerald-300 mt-1 font-mono">
              ${summary.creditBalanceUsd.toFixed(4)}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800">
            <p className="text-xs text-slate-400">Verified Usage Est.</p>
            <p className="text-xl font-semibold text-white mt-1 font-mono">
              ${summary.usageEstimatedCostUsd.toFixed(4)}
            </p>
          </div>
        </div>
      )}

      {tab === "usage" && (
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
          <h2 className="text-sm font-semibold text-white">
            Firestore Usage Records ({usage.length})
          </h2>
          {usage.length === 0 ? (
            <p className="text-xs text-slate-500">No metered usage records yet.</p>
          ) : (
            <div className="divide-y divide-slate-800/80 text-xs font-mono">
              {usage.map((u) => (
                <div key={u.usageId} className="py-2.5 flex flex-wrap justify-between gap-2">
                  <span className="text-white">
                    {u.servingProvider}/{u.modelId} ({u.status})
                  </span>
                  <span className="text-slate-300">
                    {u.inputTokens} in / {u.outputTokens} out ·{" "}
                    {u.estimatedCostUsd != null ? `$${u.estimatedCostUsd.toFixed(6)}` : "cost unknown"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "cost" && summary && (
        <div className="grid md:grid-cols-2 gap-5">
          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5">
            <div className="flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">Spend by Serving Provider</h2>
            </div>
            {Object.keys(summary.byProvider).length === 0 ? (
              <p className="text-xs text-slate-500">No provider spend recorded yet.</p>
            ) : (
              Object.entries(summary.byProvider).map(([p, amt]) => (
                <div key={p} className="flex justify-between text-xs font-mono">
                  <span className="text-slate-300">{p}</span>
                  <span className="text-white">${amt.toFixed(6)}</span>
                </div>
              ))
            )}
          </div>
          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5">
            <h2 className="text-sm font-semibold text-white">Spend by Model</h2>
            {Object.keys(summary.byModel).length === 0 ? (
              <p className="text-xs text-slate-500">No model spend recorded yet.</p>
            ) : (
              Object.entries(summary.byModel).map(([m, amt]) => (
                <div key={m} className="flex justify-between text-xs font-mono">
                  <span className="text-slate-300">{m}</span>
                  <span className="text-white">${amt.toFixed(6)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "billing" && (
        <div className="space-y-5">
          {canBillingWrite && (
            <div className="grid lg:grid-cols-2 gap-4">
              <form
                onSubmit={handleCreateBudget}
                className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-indigo-400" />
                  <h2 className="text-sm font-semibold text-white">Create Hard-Stop Budget</h2>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={budgetName}
                    onChange={(e) => setBudgetName(e.target.value)}
                    placeholder="Monthly AI Spend Cap"
                    className="flex-1 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                  />
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={budgetLimit}
                    onChange={(e) => setBudgetLimit(e.target.value)}
                    className="w-24 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleAddCredit}
                className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3"
              >
                <h2 className="text-sm font-semibold text-white">Append Ledger Credit</h2>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={creditAmount}
                    onChange={(e) => setCreditAmount(e.target.value)}
                    className="w-24 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={creditNotes}
                    onChange={(e) => setCreditNotes(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold"
                  >
                    Credit
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5">
            <h2 className="text-sm font-semibold text-white">Active Budgets ({budgets.length})</h2>
            {budgets.length === 0 ? (
              <p className="text-xs text-slate-500">No budgets configured yet.</p>
            ) : (
              budgets.map((b) => (
                <div
                  key={b.budgetId}
                  className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 flex justify-between text-xs font-mono"
                >
                  <span className="text-white">
                    {b.name} ({b.scope} · {b.period})
                  </span>
                  <span className="text-cyan-300">
                    spent ${b.spentUsd.toFixed(2)} + reserved ${b.reservedUsd.toFixed(2)} / $
                    {b.limitUsd.toFixed(2)}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5">
            <h2 className="text-sm font-semibold text-white">
              Immutable Billing Ledger ({ledger.length})
            </h2>
            {ledger.length === 0 ? (
              <p className="text-xs text-slate-500">No ledger entries yet.</p>
            ) : (
              <div className="divide-y divide-slate-800/80 text-xs font-mono">
                {ledger.map((e) => (
                  <div key={e.entryId} className="py-2 flex justify-between gap-2">
                    <span className="text-white">
                      {e.entryType} · {e.costStatus} · {e.notes || e.entryId}
                    </span>
                    <span className="text-emerald-300">${e.amountUsd.toFixed(4)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

