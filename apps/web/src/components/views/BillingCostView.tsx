"use client";

import React, { useEffect, useMemo, useState } from "react";
import { BarChart3, BellRing, CreditCard, DollarSign, Loader2, PieChart, Plus, Wallet } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { subscribeTenantRealtimeTelemetry } from "@/lib/firebase/realtime";
import {
  BillingLedgerEntry,
  BudgetRecord,
  CostIntelligenceSummary,
  UsageMeteringRecord,
} from "@/lib/types";
import { InteractiveBarChart, InteractiveDonutChart } from "@/components/charts/TelemetryCharts";
import { DeepDiveContent, DeepDiveDrawer } from "@/components/DeepDiveDrawer";
import {
  VIBRANT_PALETTE,
  computeTrafficShareAnalytics,
  formatCompactDateTimeStamp,
  formatUsdCost,
  getProviderPalette,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";

export function BillingCostView({
  initialTab = "cost",
  onNavigate,
}: {
  initialTab?: "usage" | "cost" | "billing";
  onNavigate?: (sectionId: string) => void;
}) {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [tab, setTab] = useState<"usage" | "cost" | "billing">(initialTab);
  const [usage, setUsage] = useState<UsageMeteringRecord[]>([]);
  const [summary, setSummary] = useState<CostIntelligenceSummary | null>(null);
  const [ledger, setLedger] = useState<BillingLedgerEntry[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);

  const [budgetName, setBudgetName] = useState("");
  const [budgetLimit, setBudgetLimit] = useState("100");
  const [budgetPeriod, setBudgetPeriod] = useState<"daily" | "monthly">("monthly");
  const [budgetWebhookUrl, setBudgetWebhookUrl] = useState("");
  const [testingWebhookId, setTestingWebhookId] = useState<string | null>(null);
  const [creditAmount, setCreditAmount] = useState("50");
  const [creditNotes, setCreditNotes] = useState("Initial credit allocation");
  const [stripeLoading, setStripeLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deepDive, setDeepDive] = useState<DeepDiveContent | null>(null);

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

  useEffect(() => {
    if (!activeTenantId) return;
    return subscribeTenantRealtimeTelemetry(activeTenantId, {
      usageLimit: 500,
      onUsage: (items) => setUsage(items),
    });
  }, [activeTenantId]);

  const liveTraffic = useMemo(() => computeTrafficShareAnalytics(usage), [usage]);
  const effectiveUsageCostUsd =
    (summary?.usageEstimatedCostUsd ?? 0) > 0
      ? summary!.usageEstimatedCostUsd
      : (liveTraffic.totalCostUsd ?? 0);

  const effectiveByProvider = useMemo(() => {
    const out: Record<string, number> = {};
    for (const p of liveTraffic.providers) {
      if (p.costUsd != null) out[p.provider] = p.costUsd;
    }
    if (Object.keys(out).length === 0 && summary) {
      return summary.byProvider;
    }
    return out;
  }, [liveTraffic.providers, summary]);

  async function handleCreateBudget(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      await gatewayApi.createBudget(token, activeTenantId, {
        name: budgetName,
        scope: "tenant",
        period: budgetPeriod,
        limitUsd: Number(budgetLimit),
        hardStop: true,
        webhookUrl: budgetWebhookUrl.trim() || undefined,
      });
      setBudgetName("");
      setBudgetWebhookUrl("");
      setFeedback("Budget cap created with automatic reset window & alert tracking.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create budget.");
    }
  }

  async function handleTestBudgetWebhook(budgetId: string) {
    if (!activeTenantId) return;
    setTestingWebhookId(budgetId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.testBudgetWebhook(token, activeTenantId, budgetId);
      setFeedback(
        res.delivered
          ? `Webhook test alert delivered (HTTP ${res.statusCode}).`
          : `Webhook responded with HTTP ${res.statusCode} — verify endpoint URL.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to deliver test alert webhook.");
    } finally {
      setTestingWebhookId(null);
    }
  }

  async function handleStripeTopUp() {
    if (!activeTenantId) return;
    setStripeLoading(true);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const origin = typeof window !== "undefined" ? window.location.origin : "https://routellm.us";
      const res = await gatewayApi.createCreditCheckout(token, activeTenantId, {
        amountUsd: Math.max(5, Number(creditAmount) || 25),
        successUrl: `${origin}/dashboard?section=billing&stripe=success`,
        cancelUrl: `${origin}/dashboard?section=billing&stripe=cancelled`,
      });
      if (res.configured && res.checkoutUrl) {
        window.location.assign(res.checkoutUrl);
      } else {
        setFeedback(
          res.message ||
            "Stripe Checkout is ready once STRIPE_SECRET_KEY is configured in Cloud Run Secret Manager."
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initiate Stripe checkout.");
    } finally {
      setStripeLoading(false);
    }
  }

  async function handleAddCredit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      await gatewayApi.appendBillingEntry(token, activeTenantId, {
        entryType: "credit",
        amountUsd: Number(creditAmount),
        costStatus: "reconciled",
        notes: creditNotes,
      });
      setFeedback(`Credited $${Number(creditAmount).toFixed(2)} to tenant billing ledger.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record billing credit.");
    }
  }

  const providerTokenDonut = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of usage) {
      map.set(u.servingProvider, (map.get(u.servingProvider) ?? 0) + (u.totalTokens || 0));
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([prov, tok], idx) => {
        const pal = getProviderPalette(prov, idx);
        return {
          id: prov,
          label: pal.label,
          sublabel: "metered tokens",
          value: tok,
          color: pal.hex,
          gradientTo: pal.to,
        };
      });
  }, [usage]);

  const modelTokenBars = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of usage) {
      const key = `${u.servingProvider}/${u.modelId}`;
      map.set(key, (map.get(key) ?? 0) + (u.totalTokens || 0));
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([key, tok], idx) => {
        const pal = VIBRANT_PALETTE[idx % VIBRANT_PALETTE.length];
        return {
          id: key,
          label: key,
          value: tok,
          color: pal.hex,
          gradientTo: pal.to,
        };
      });
  }, [usage]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-indigo-600 dark:text-cyan-400 font-semibold">
            Firestore Authoritative Ledger &amp; Metering
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-chrome mt-0.5">
            Usage, Cost Intelligence &amp; Billing
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Exclusive Firestore-backed usage metering, immutable billing ledger separating provider
            cost from customer charges, and atomic transactional budgets.
          </p>
        </div>
        <div className="flex gap-1 bg-slate-100 dark:bg-obsidian-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
          {(["usage", "cost", "billing"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 rounded-lg capitalize font-medium transition ${
                tab === t
                  ? "keep-white bg-indigo-600 text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white"
              }`}
            >
              {t === "cost" ? "Cost Intelligence" : t}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs">
          {feedback}
        </div>
      )}

      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: "Provider Cost (Ledger)",
              value: `$${summary.totalProviderCostUsd.toFixed(4)}`,
              grad: "from-indigo-500 to-blue-500",
            },
            {
              label: "Customer Charge",
              value: `$${summary.totalCustomerChargeUsd.toFixed(4)}`,
              grad: "from-cyan-500 to-sky-500",
            },
            {
              label: "Credit Balance",
              value: `$${summary.creditBalanceUsd.toFixed(4)}`,
              grad: "from-emerald-500 to-teal-500",
            },
            {
              label: "Estimated Usage Cost",
              value: formatUsdCost(effectiveUsageCostUsd),
              grad: "from-violet-500 to-pink-500",
            },
          ].map((kpi) => (
            <button
              key={kpi.label}
              type="button"
              onClick={() =>
                setDeepDive({
                  eyebrow: "Cost & Usage Breakdown",
                  title: `${kpi.label}: ${kpi.value}`,
                  subtitle: "Authoritative Firestore ledger & token accounting.",
                  donut: {
                    title: "Token Share by Serving Provider",
                    centerLabel: "Tokens",
                    data: providerTokenDonut,
                  },
                  bars: {
                    title: "Top Models by Token Volume",
                    unit: "tok",
                    data: modelTokenBars,
                  },
                  actionLabel: "Open AI Gateway",
                  actionSection: "ai-gateway",
                })
              }
              className="future-card future-card-interactive p-4 rounded-2xl text-left group"
            >
              <div className={`absolute top-0 inset-x-0 h-1 bg-gradient-to-r ${kpi.grad}`} />
              <p className="text-xs text-slate-500 dark:text-slate-400 pt-0.5">{kpi.label}</p>
              <p className="font-display text-2xl font-bold text-slate-950 dark:text-white mt-1 tabular-nums">
                {kpi.value}
              </p>
              <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-1 truncate">
                {liveTraffic.lastActivityAt
                  ? `As of ${formatCompactDateTimeStamp(liveTraffic.lastActivityAt)}`
                  : "Awaiting activity"}
              </p>
              <p className="text-[10px] text-indigo-600 dark:text-cyan-300 mt-1 opacity-0 group-hover:opacity-100 transition font-semibold">
                Click to inspect →
              </p>
            </button>
          ))}
        </div>
      )}

      {/* Interactive Colorful Bar & Pie Charts for Usage & Cost */}
      <div className="grid xl:grid-cols-12 gap-5">
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
            <PieChart className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
            Token Consumption by Provider
          </h2>
          <InteractiveDonutChart
            data={providerTokenDonut}
            centerLabel="Tokens"
            emptyText="Metered provider token shares will appear as requests execute."
          />
        </div>
        <div className="xl:col-span-6 future-glass rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            Top Models by Token Volume
          </h2>
          <InteractiveBarChart
            data={modelTokenBars}
            unit="tok"
            emptyText="No metered model token usage yet."
          />
        </div>
      </div>

      {tab === "usage" && (
        <div className="future-glass p-5 rounded-2xl space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
            Firestore Usage Records ({usage.length})
          </h2>
          {usage.length === 0 ? (
            <p className="text-xs text-slate-500">No metered usage records yet.</p>
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs font-mono">
              {usage.map((u) => {
                const resolvedCost = resolveRecordCostUsd(u);
                return (
                  <div key={u.usageId} className="py-2.5 flex flex-wrap justify-between gap-2">
                    <span className="text-slate-900 dark:text-white font-medium">
                      <span className="text-slate-500 dark:text-slate-400 mr-2">
                        {formatCompactDateTimeStamp(u.createdAt)}
                      </span>
                      {u.servingProvider}/{u.modelId} ({u.status})
                    </span>
                    <span className="text-slate-600 dark:text-slate-300">
                      {u.inputTokens} in / {u.outputTokens} out ·{" "}
                      {resolvedCost != null ? formatUsdCost(resolvedCost) : "Not Available"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "cost" && summary && (
        <div className="grid md:grid-cols-2 gap-5">
          <div className="future-glass p-5 rounded-2xl space-y-2.5">
            <div className="flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
              <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                Spend by Serving Provider
              </h2>
            </div>
            {Object.keys(effectiveByProvider).length === 0 ? (
              <p className="text-xs text-slate-500">No provider spend recorded yet.</p>
            ) : (
              Object.entries(effectiveByProvider).map(([p, amt]) => (
                <div key={p} className="flex justify-between text-xs font-mono">
                  <span className="text-slate-600 dark:text-slate-300">{p}</span>
                  <span className="text-slate-950 dark:text-white font-semibold">
                    {formatUsdCost(amt)}
                  </span>
                </div>
              ))
            )}
          </div>
          <div className="future-glass p-5 rounded-2xl space-y-2.5">
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Spend by Model
            </h2>
            {Object.keys(summary.byModel).length === 0 ? (
              <p className="text-xs text-slate-500">No model spend recorded yet.</p>
            ) : (
              Object.entries(summary.byModel).map(([m, amt]) => (
                <div key={m} className="flex justify-between text-xs font-mono">
                  <span className="text-slate-600 dark:text-slate-300">{m}</span>
                  <span className="text-slate-950 dark:text-white font-semibold">
                    ${amt.toFixed(6)}
                  </span>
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
                className="future-glass p-4 rounded-2xl space-y-3"
              >
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                    Create Hard-Stop Budget &amp; Alert Webhook
                  </h2>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    required
                    value={budgetName}
                    onChange={(e) => setBudgetName(e.target.value)}
                    placeholder="Monthly AI Spend Cap"
                    className="flex-1 min-w-[140px] px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                  <select
                    value={budgetPeriod}
                    onChange={(e) => setBudgetPeriod(e.target.value as "daily" | "monthly")}
                    className="px-2.5 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="monthly">Monthly reset</option>
                    <option value="daily">Daily reset</option>
                  </select>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={budgetLimit}
                    onChange={(e) => setBudgetLimit(e.target.value)}
                    placeholder="USD"
                    className="w-24 px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={budgetWebhookUrl}
                    onChange={(e) => setBudgetWebhookUrl(e.target.value)}
                    placeholder="Optional Slack / HTTPS alert webhook (fires at 80% spend)"
                    className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono"
                  />
                  <button
                    type="submit"
                    className="keep-white px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Cap
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleAddCredit}
                className="future-glass p-4 rounded-2xl space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                    Prepaid Credit Wallet (Stripe &amp; Ledger)
                  </h2>
                  <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                    Hosted Mode + BYOK
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={creditAmount}
                    onChange={(e) => setCreditAmount(e.target.value)}
                    className="w-24 px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={creditNotes}
                    onChange={(e) => setCreditNotes(e.target.value)}
                    className="flex-1 min-w-[140px] px-3 py-2 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={stripeLoading}
                    onClick={() => void handleStripeTopUp()}
                    className="keep-white px-3.5 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {stripeLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CreditCard className="w-3.5 h-3.5" />
                    )}
                    Top Up via Stripe (${Number(creditAmount) || 50})
                  </button>
                  <button
                    type="submit"
                    className="keep-white px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                  >
                    Record Ledger Credit
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="future-glass p-5 rounded-2xl space-y-2.5">
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Active Budgets ({budgets.length})
            </h2>
            {budgets.length === 0 ? (
              <p className="text-xs text-slate-500">No budgets configured yet.</p>
            ) : (
              budgets.map((b) => (
                <div
                  key={b.budgetId}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
                >
                  <div className="space-y-0.5">
                    <div className="text-slate-900 dark:text-white font-medium">
                      {b.name} ({b.scope} · {b.period})
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {b.resetAt ? `Resets ${formatCompactDateTimeStamp(b.resetAt)}` : "Auto reset"}
                      {b.webhookUrl ? ` · alert webhook configured` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-indigo-700 dark:text-cyan-300 font-semibold">
                      spent ${b.spentUsd.toFixed(2)} + reserved ${b.reservedUsd.toFixed(2)} / $
                      {b.limitUsd.toFixed(2)}
                    </span>
                    {canBillingWrite && b.webhookUrl && (
                      <button
                        type="button"
                        disabled={testingWebhookId === b.budgetId}
                        onClick={() => void handleTestBudgetWebhook(b.budgetId)}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-obsidian-850 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-slate-700 text-[11px] font-sans font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                      >
                        {testingWebhookId === b.budgetId ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <BellRing className="w-3 h-3 text-amber-500" />
                        )}
                        Test Alert
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="future-glass p-5 rounded-2xl space-y-2.5">
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Immutable Billing Ledger ({ledger.length})
            </h2>
            {ledger.length === 0 ? (
              <p className="text-xs text-slate-500">No ledger entries yet.</p>
            ) : (
              <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs font-mono">
                {ledger.map((e) => (
                  <div key={e.entryId} className="py-2 flex justify-between gap-2">
                    <span className="text-slate-900 dark:text-white">
                      {e.entryType} · {e.costStatus} · {e.notes || e.entryId}
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                      ${e.amountUsd.toFixed(4)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <DeepDiveDrawer
        content={deepDive}
        onClose={() => setDeepDive(null)}
        onNavigate={onNavigate}
      />
    </div>
  );
}
