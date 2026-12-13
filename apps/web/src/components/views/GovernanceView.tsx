"use client";

import React, { useEffect, useState } from "react";
import { Download, EyeOff, Save, ShieldAlert } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { GovernancePolicyRecord, PiiInspectResponse } from "@/lib/types";

const ALL_PII_CATEGORIES = ["email", "ssn", "phone", "credit_card", "api_key"] as const;

export function GovernanceView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [policy, setPolicy] = useState<GovernancePolicyRecord | null>(null);
  const [sampleText, setSampleText] = useState(
    "Contact alice@example.com or 555-123-4567 with SSN 123-45-6789 and key rllm_live_exampletoken1234567890."
  );
  const [inspectResult, setInspectResult] = useState<PiiInspectResponse | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("policies:write");
  const canAudit = permissions.includes("audit:read");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const pol = await gatewayApi.getGovernancePolicy(token, activeTenantId);
      setPolicy(pol);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load governance policy.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  function toggleCategory(cat: string) {
    if (!policy) return;
    const exists = policy.redactCategories.includes(cat);
    setPolicy({
      ...policy,
      redactCategories: exists
        ? policy.redactCategories.filter((c) => c !== cat)
        : [...policy.redactCategories, cat],
    });
  }

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !policy) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      const saved = await gatewayApi.updateGovernancePolicy(token, activeTenantId, {
        piiRedactionEnabled: policy.piiRedactionEnabled,
        redactBeforeProvider: policy.redactBeforeProvider,
        redactInTelemetry: policy.redactInTelemetry,
        capturePromptsInTelemetry: policy.capturePromptsInTelemetry,
        redactCategories: policy.redactCategories,
        allowedRegions: policy.allowedRegions,
        dataRetentionDays: policy.dataRetentionDays,
      });
      setPolicy(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update governance policy.");
    } finally {
      setBusy(false);
    }
  }

  async function handleInspect() {
    if (!activeTenantId || !sampleText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.inspectPii(
        token,
        activeTenantId,
        sampleText,
        policy?.redactCategories
      );
      setInspectResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "PII inspection failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleExportBundle() {
    if (!activeTenantId) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      const bundle = await gatewayApi.exportTenantData(token, activeTenantId);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `routellm-governance-export-${activeTenantId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setExportStatus("Exported tenant compliance bundle (zero secrets included; audit-logged).");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Compliance export failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Enterprise Governance & PII Controls</h1>
          <p className="text-xs text-slate-400 mt-1">
            Deterministic PII & secret redaction, regional processing controls, retention policies,
            and secret-free tenant compliance exports persisted in Firestore.
          </p>
        </div>
        {canAudit && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportBundle()}
            className="px-4 py-2 rounded-xl bg-obsidian-900 border border-slate-700 hover:border-cyan-500 text-xs text-cyan-300 font-semibold inline-flex items-center gap-2"
          >
            <Download className="w-3.5 h-3.5" />
            Export Tenant Bundle (JSON)
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}
      {exportStatus && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
          {exportStatus}
        </div>
      )}

      {policy && (
        <form
          onSubmit={handleSavePolicy}
          className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4 text-xs"
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Tenant Data-Handling Policy</h2>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <label className="flex items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={policy.piiRedactionEnabled}
                onChange={(e) => setPolicy({ ...policy, piiRedactionEnabled: e.target.checked })}
                className="accent-cyan-400"
              />
              Enable deterministic PII & secret redaction
            </label>
            <label className="flex items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={policy.redactBeforeProvider}
                onChange={(e) => setPolicy({ ...policy, redactBeforeProvider: e.target.checked })}
                className="accent-cyan-400"
              />
              Redact user messages before sending to upstream LLM providers
            </label>
            <label className="flex items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={policy.redactInTelemetry}
                onChange={(e) => setPolicy({ ...policy, redactInTelemetry: e.target.checked })}
                className="accent-cyan-400"
              />
              Always scrub PII from OpenTelemetry & WYRES/OTLP exports
            </label>
            <label className="flex items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={policy.capturePromptsInTelemetry}
                onChange={(e) =>
                  setPolicy({ ...policy, capturePromptsInTelemetry: e.target.checked })
                }
                className="accent-cyan-400"
              />
              Permit prompt metadata capture in telemetry (opt-in)
            </label>
          </div>

          <div className="space-y-1.5">
            <p className="text-slate-400 font-medium">Redacted Entity Categories</p>
            <div className="flex flex-wrap gap-2">
              {ALL_PII_CATEGORIES.map((cat) => {
                const active = policy.redactCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleCategory(cat)}
                    className={`px-3 py-1 rounded-lg border font-mono ${
                      active
                        ? "bg-cyan-500/15 border-cyan-500/40 text-cyan-300"
                        : "bg-obsidian-950 border-slate-700 text-slate-400"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-slate-300">
              <span>Telemetry & Audit Retention (days):</span>
              <input
                type="number"
                min={7}
                max={3650}
                value={policy.dataRetentionDays}
                onChange={(e) =>
                  setPolicy({ ...policy, dataRetentionDays: Number(e.target.value) || 90 })
                }
                className="w-24 px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700 text-white font-mono"
              />
            </label>
            {canWrite && (
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-indigo-500 text-white font-semibold inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                Save Governance Policy
              </button>
            )}
          </div>
        </form>
      )}

      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3 text-xs">
        <div className="flex items-center gap-2">
          <EyeOff className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">Live Deterministic PII Redaction Tester</h2>
        </div>
        <textarea
          rows={3}
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-white font-mono"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleInspect()}
          className="px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 font-semibold"
        >
          Inspect & Redact Text
        </button>
        {inspectResult && (
          <div className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2">
            <p className="text-emerald-300 font-mono">
              Findings: {inspectResult.totalFindings} ({JSON.stringify(inspectResult.findings)})
            </p>
            <p className="text-slate-200 font-mono">{inspectResult.redactedText}</p>
          </div>
        )}
      </div>
    </div>
  );
}

