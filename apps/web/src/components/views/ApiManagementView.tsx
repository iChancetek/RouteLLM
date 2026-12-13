"use client";

import React, { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Plus, ShieldAlert } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { ApiKeyRecord } from "@/lib/types";

export function ApiManagementView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [label, setLabel] = useState("");
  const [rateLimit, setRateLimit] = useState("");
  const [budgetLimit, setBudgetLimit] = useState("");
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("api_keys:write");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      setKeys(await gatewayApi.listApiKeys(token, activeTenantId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load API keys.");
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
      const res = await gatewayApi.createApiKey(token, activeTenantId, {
        label,
        allowedProviders: [],
        rateLimitRpm: rateLimit ? Number(rateLimit) : undefined,
        budgetLimitUsd: budgetLimit ? Number(budgetLimit) : undefined,
      });
      setCreatedSecret(res.secretKey);
      setCopied(false);
      setLabel("");
      setRateLimit("");
      setBudgetLimit("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create API key.");
    }
  }

  async function handleRevoke(keyId: string) {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.revokeApiKey(token, activeTenantId, keyId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke API key.");
    }
  }

  async function copySecret() {
    if (!createdSecret) return;
    await navigator.clipboard.writeText(createdSecret);
    setCopied(true);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">API Management</h1>
        <p className="text-xs text-slate-400 mt-1">
          Tenant-scoped API keys are cryptographically generated and stored exclusively as
          HMAC-SHA256 hashes in Firestore. Secrets are displayed once upon creation.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {createdSecret && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/40 space-y-2">
          <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold">
            <ShieldAlert className="w-4 h-4" />
            Save this secret key now — it will never be shown again.
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 p-2.5 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-cyan-300 font-mono break-all">
              {createdSecret}
            </code>
            <button
              type="button"
              onClick={() => void copySecret()}
              className="px-3 py-2 rounded-lg bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}

      {canWrite && (
        <form
          onSubmit={handleCreate}
          className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 grid sm:grid-cols-4 gap-3"
        >
          <input
            type="text"
            required
            minLength={2}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Key label (e.g. Prod SDK)"
            className="sm:col-span-2 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          />
          <input
            type="number"
            min="1"
            value={rateLimit}
            onChange={(e) => setRateLimit(e.target.value)}
            placeholder="Rate limit RPM"
            className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min="0"
              value={budgetLimit}
              onChange={(e) => setBudgetLimit(e.target.value)}
              placeholder="Budget $"
              className="w-full px-2.5 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Create
            </button>
          </div>
        </form>
      )}

      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">Tenant API Keys ({keys.length})</h2>
        </div>

        {keys.length === 0 ? (
          <p className="text-xs text-slate-500">No API keys created for this tenant yet.</p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {keys.map((key) => (
              <div
                key={key.keyId}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="text-white font-medium flex items-center gap-2">
                    {key.label}
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono uppercase ${
                        key.status === "active"
                          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                          : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                      }`}
                    >
                      {key.status}
                    </span>
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {key.keyPrefix}_•••••••• · scopes: {key.scopes.join(", ")}
                    {key.rateLimitRpm ? ` · ${key.rateLimitRpm} RPM` : ""}
                  </p>
                </div>
                {canWrite && key.status === "active" && (
                  <button
                    type="button"
                    onClick={() => void handleRevoke(key.keyId)}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-medium self-start sm:self-auto"
                  >
                    Revoke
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

