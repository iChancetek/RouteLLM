"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Box,
  Check,
  Clock,
  Copy,
  History,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { subscribeTenantRealtimeTelemetry } from "@/lib/firebase/realtime";
import { ApiKeyRecord, ApplicationRecord } from "@/lib/types";

type ExpirationChoice = "1" | "30" | "90" | "never";
type StatusFilter = "all" | "active" | "expired" | "revoked";

function toExpiresInDays(choice: ExpirationChoice): 1 | 30 | 90 | null {
  if (choice === "1") return 1;
  if (choice === "30") return 30;
  if (choice === "90") return 90;
  return null;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function ApiManagementView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [apps, setApps] = useState<ApplicationRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Create form state
  const [label, setLabel] = useState("");
  const [selectedAppId, setSelectedAppId] = useState("");
  const [expiration, setExpiration] = useState<ExpirationChoice>("90");
  const [rateLimit, setRateLimit] = useState("");
  const [budgetLimit, setBudgetLimit] = useState("");
  const [creating, setCreating] = useState(false);

  // One-time secret banner
  const [createdSecret, setCreatedSecret] = useState<{
    secret: string;
    label: string;
    mode: "created" | "rotated";
    expiresAt?: string | null;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Rotate / Revoke / Delete inline state
  const [rotatingKeyId, setRotatingKeyId] = useState<string | null>(null);
  const [rotateExpiration, setRotateExpiration] = useState<ExpirationChoice>("90");
  const [rotateImmediate, setRotateImmediate] = useState(true);
  const [rotateGraceMinutes, setRotateGraceMinutes] = useState("60");
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canWrite = permissions.includes("api_keys:write");

  const appNameById = useMemo(
    () => new Map(apps.map((a) => [a.applicationId, a.name])),
    [apps]
  );

  async function load() {
    if (!activeTenantId) return;
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      const [keyList, appList] = await Promise.all([
        gatewayApi.listApiKeys(token, activeTenantId),
        gatewayApi.listApplications(token, activeTenantId, 100).catch(() => [] as ApplicationRecord[]),
      ]);
      setKeys(keyList);
      setApps(appList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load API keys.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  useEffect(() => {
    if (!activeTenantId) return;
    return subscribeTenantRealtimeTelemetry(activeTenantId, {
      onApiKeys: (items) => setKeys(items),
      onApplications: (items) => setApps(items),
    });
  }, [activeTenantId]);

  const counts = useMemo(() => {
    let active = 0;
    let expired = 0;
    let revoked = 0;
    let totalRequests = 0;
    for (const k of keys) {
      if (k.status === "active") active += 1;
      else if (k.status === "expired") expired += 1;
      else if (k.status === "revoked") revoked += 1;
      totalRequests += k.requestCount ?? 0;
    }
    return { total: keys.length, active, expired, revoked, totalRequests };
  }, [keys]);

  const filteredKeys = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return keys.filter((k) => {
      if (statusFilter !== "all" && k.status !== statusFilter) return false;
      if (!q) return true;
      const platformNames = (k.applicationIds ?? [])
        .map((id) => appNameById.get(id) ?? id)
        .join(" ");
      return (
        k.label.toLowerCase().includes(q) ||
        k.keyPrefix.toLowerCase().includes(q) ||
        k.keyId.toLowerCase().includes(q) ||
        platformNames.toLowerCase().includes(q)
      );
    });
  }, [keys, statusFilter, searchQuery, appNameById]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setCreating(true);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.createApiKey(token, activeTenantId, {
        label: label.trim(),
        applicationIds: selectedAppId ? [selectedAppId] : [],
        allowedProviders: [],
        rateLimitRpm: rateLimit ? Number(rateLimit) : undefined,
        budgetLimitUsd: budgetLimit ? Number(budgetLimit) : undefined,
        expiresInDays: toExpiresInDays(expiration),
      });
      setCreatedSecret({
        secret: res.secretKey,
        label: res.metadata.label,
        mode: "created",
        expiresAt: res.metadata.expiresAt,
      });
      setCopied(false);
      setLabel("");
      setSelectedAppId("");
      setRateLimit("");
      setBudgetLimit("");
      setFeedback(`API key "${res.metadata.label}" created and hashed securely in Firestore.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create API key.");
    } finally {
      setCreating(false);
    }
  }

  async function handleRotate(key: ApiKeyRecord) {
    if (!activeTenantId) return;
    setBusyKeyId(key.keyId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.rotateApiKey(token, activeTenantId, key.keyId, {
        expiresInDays: toExpiresInDays(rotateExpiration),
        invalidatePreviousImmediately: rotateImmediate,
        gracePeriodMinutes: rotateImmediate ? 0 : Math.max(1, Number(rotateGraceMinutes) || 60),
      });
      setCreatedSecret({
        secret: res.secretKey,
        label: res.metadata.label,
        mode: "rotated",
        expiresAt: res.metadata.expiresAt,
      });
      setCopied(false);
      setRotatingKeyId(null);
      setFeedback(
        rotateImmediate
          ? `Key "${key.label}" rotated. Previous key was revoked immediately and audit history recorded.`
          : `Key "${key.label}" rotated with a ${rotateGraceMinutes}-minute grace period on the previous key.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rotate API key.");
    } finally {
      setBusyKeyId(null);
    }
  }

  async function handleRevoke(keyId: string) {
    if (!activeTenantId) return;
    setBusyKeyId(keyId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      await gatewayApi.revokeApiKey(token, activeTenantId, keyId);
      setConfirmRevokeId(null);
      setFeedback("API key revoked immediately. Any further requests using it will be rejected.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke API key.");
    } finally {
      setBusyKeyId(null);
    }
  }

  async function handleDelete(keyId: string) {
    if (!activeTenantId) return;
    setBusyKeyId(keyId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      await gatewayApi.deleteApiKey(token, activeTenantId, keyId);
      setConfirmDeleteId(null);
      setFeedback("Revoked/expired API key permanently deleted from Firestore.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete API key.");
    } finally {
      setBusyKeyId(null);
    }
  }

  async function copySecret() {
    if (!createdSecret) return;
    await navigator.clipboard.writeText(createdSecret.secret);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const statusBadge = (status: ApiKeyRecord["status"]) => {
    if (status === "active") {
      return "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30";
    }
    if (status === "expired") {
      return "bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30";
    }
    return "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30";
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-blue-600 dark:text-cyan-400 font-semibold">
            <KeyRound className="w-4 h-4" />
            Virtual Key Governance & Lifecycle
          </div>
          <h1 className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1">
            API Key Management
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
            Issue tenant-scoped virtual keys with configurable expiration (1d, 30d, 90d, or Never),
            platform attribution, zero-downtime rotation, immediate revocation, and audited
            deletion. Secrets are stored exclusively as HMAC-SHA256 hashes in Firestore.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="px-4 py-2 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-2 self-start md:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="future-card rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Virtual Keys</p>
          <p className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1">
            {counts.total}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Tenant-isolated HMAC hashes
          </p>
        </div>
        <div className="future-card rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Keys</p>
          <p className="font-display text-3xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {counts.active}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Authorized for Gateway</p>
        </div>
        <div className="future-card rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Expired / Revoked
          </p>
          <p className="font-display text-3xl font-bold text-amber-600 dark:text-amber-400 mt-1">
            {counts.expired + counts.revoked}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {counts.expired} expired · {counts.revoked} revoked
          </p>
        </div>
        <div className="future-card rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Metered Key Requests
          </p>
          <p className="font-display text-3xl font-bold text-blue-600 dark:text-cyan-400 mt-1">
            {counts.totalRequests.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Verified gateway invocations
          </p>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-sm flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* One-time Secret Display Banner */}
      {createdSecret && (
        <div className="p-5 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border-2 border-amber-400/70 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 text-sm font-semibold">
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              <span>
                {createdSecret.mode === "rotated"
                  ? `Replacement key for "${createdSecret.label}" — save now, shown once.`
                  : `New key "${createdSecret.label}" — save now, it will never be shown again.`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setCreatedSecret(null)}
              className="text-xs font-medium text-amber-800 dark:text-amber-300 hover:underline"
            >
              Dismiss
            </button>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <code className="flex-1 p-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-cyan-300 font-mono break-all">
              {createdSecret.secret}
            </code>
            <button
              type="button"
              onClick={() => void copySecret()}
              className="px-4 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? "Copied Secret" : "Copy Secret"}
            </button>
          </div>
          <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
            Expiration:{" "}
            <strong>
              {createdSecret.expiresAt ? formatDateTime(createdSecret.expiresAt) : "Never expires"}
            </strong>
          </p>
        </div>
      )}

      {/* Create Key Form */}
      {canWrite && (
        <form
          onSubmit={handleCreate}
          className="future-card rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Plus className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Create Virtual API Key
            </h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-3.5">
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Key Name *
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. ichancetek.com Copilot Prod"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Associated Platform
              </label>
              <select
                value={selectedAppId}
                onChange={(e) => setSelectedAppId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
              >
                <option value="">All Tenant Platforms</option>
                {apps.map((app) => (
                  <option key={app.applicationId} value={app.applicationId}>
                    {app.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Key Expiration
              </label>
              <select
                value={expiration}
                onChange={(e) => setExpiration(e.target.value as ExpirationChoice)}
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
              >
                <option value="1">1 Day</option>
                <option value="30">30 Days</option>
                <option value="90">90 Days (Recommended)</option>
                <option value="never">Never</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Rate Limit (RPM)
              </label>
              <input
                type="number"
                min="1"
                value={rateLimit}
                onChange={(e) => setRateLimit(e.target.value)}
                placeholder="e.g. 120"
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Budget Cap (USD)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={budgetLimit}
                onChange={(e) => setBudgetLimit(e.target.value)}
                placeholder="e.g. 250"
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creating}
              className="keep-white px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:brightness-110 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-md disabled:opacity-60"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Generate Virtual API Key
            </button>
          </div>
        </form>
      )}

      {/* API Keys Lifecycle Dashboard */}
      <div className="future-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Tenant API Keys ({filteredKeys.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search key, prefix, platform..."
                className="pl-9 pr-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
              />
            </div>
            {(["all", "active", "expired", "revoked"] as StatusFilter[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize border transition ${
                  statusFilter === st
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-white dark:bg-obsidian-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {loading && keys.length === 0 ? (
          <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading tenant API keys from Firestore...
          </div>
        ) : filteredKeys.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
            No API keys match the selected filter.
          </p>
        ) : (
          <div className="space-y-3">
            {filteredKeys.map((key) => {
              const platforms = (key.applicationIds ?? []).map(
                (id) => appNameById.get(id) ?? id
              );
              const history = key.rotationHistory ?? [];
              const hasRotationMeta =
                history.length > 0 || Boolean(key.rotatedFromKeyId) || Boolean(key.rotatedToKeyId);
              const isBusy = busyKeyId === key.keyId;

              return (
                <div
                  key={key.keyId}
                  className="p-4 rounded-xl bg-slate-50/70 dark:bg-obsidian-950/90 border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold text-slate-950 dark:text-white">
                          {key.label}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full border text-xs font-mono font-semibold uppercase ${statusBadge(
                            key.status
                          )}`}
                        >
                          {key.status}
                        </span>
                        <code className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-white/[0.06] text-xs font-mono text-slate-800 dark:text-cyan-300">
                          {key.keyPrefix}_••••••••
                        </code>
                        {platforms.length > 0 ? (
                          platforms.map((pName) => (
                            <span
                              key={pName}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 text-blue-700 dark:text-blue-300 text-xs font-medium"
                            >
                              <Box className="w-3 h-3" />
                              {pName}
                            </span>
                          ))
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-slate-400 text-xs">
                            Tenant-wide
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                        <div>
                          <span className="block text-slate-500 dark:text-slate-400">Created</span>
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {formatDateTime(key.createdAt)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500 dark:text-slate-400">Expires</span>
                          <span
                            className={`font-medium inline-flex items-center gap-1 ${
                              key.status === "expired"
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-slate-800 dark:text-slate-200"
                            }`}
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            {key.expiresAt ? formatDateTime(key.expiresAt) : "Never"}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500 dark:text-slate-400">Last Used</span>
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {key.lastUsedAt ? formatDateTime(key.lastUsedAt) : "Not used yet"}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500 dark:text-slate-400">
                            Request Count / Limits
                          </span>
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {(key.requestCount ?? 0).toLocaleString()} req
                            {key.rateLimitRpm ? ` · ${key.rateLimitRpm} RPM` : ""}
                            {key.budgetLimitUsd != null ? ` · $${key.budgetLimitUsd}` : ""}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Lifecycle Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {hasRotationMeta && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHistoryId(
                              expandedHistoryId === key.keyId ? null : key.keyId
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.1] border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                        >
                          <History className="w-3.5 h-3.5" />
                          History ({history.length})
                        </button>
                      )}

                      {canWrite && key.status === "active" && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRotatingKeyId(rotatingKeyId === key.keyId ? null : key.keyId);
                              setConfirmRevokeId(null);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-500/15 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/30 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Rotate
                          </button>

                          {confirmRevokeId === key.keyId ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRevoke(key.keyId)}
                                className="keep-white px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
                              >
                                {isBusy ? "Revoking..." : "Confirm Revoke"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeId(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setConfirmRevokeId(key.keyId);
                                setRotatingKeyId(null);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Revoke
                            </button>
                          )}
                        </>
                      )}

                      {canWrite && (key.status === "revoked" || key.status === "expired") && (
                        <>
                          {confirmDeleteId === key.keyId ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDelete(key.keyId)}
                                className="keep-white px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
                              >
                                {isBusy ? "Deleting..." : "Confirm Delete"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(key.keyId)}
                              className="px-3 py-1.5 rounded-lg bg-white dark:bg-white/[0.04] hover:bg-rose-50 dark:hover:bg-rose-500/15 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Inline Rotation Panel */}
                  {rotatingKeyId === key.keyId && (
                    <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-blue-950 dark:text-blue-200">
                          Rotate Virtual API Key — {key.label}
                        </p>
                        <button
                          type="button"
                          onClick={() => setRotatingKeyId(null)}
                          className="text-xs text-slate-600 dark:text-slate-400 hover:underline"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="grid sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Replacement Expiration
                          </label>
                          <select
                            value={rotateExpiration}
                            onChange={(e) =>
                              setRotateExpiration(e.target.value as ExpirationChoice)
                            }
                            className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                          >
                            <option value="1">1 Day</option>
                            <option value="30">30 Days</option>
                            <option value="90">90 Days</option>
                            <option value="never">Never</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Previous Key Policy
                          </label>
                          <select
                            value={rotateImmediate ? "immediate" : "grace"}
                            onChange={(e) => setRotateImmediate(e.target.value === "immediate")}
                            className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                          >
                            <option value="immediate">Invalidate Immediately (Most Secure)</option>
                            <option value="grace">Controlled Grace Period</option>
                          </select>
                        </div>
                        {!rotateImmediate ? (
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Grace Period (Minutes)
                            </label>
                            <select
                              value={rotateGraceMinutes}
                              onChange={(e) => setRotateGraceMinutes(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                            >
                              <option value="15">15 Minutes</option>
                              <option value="60">60 Minutes (1 Hour)</option>
                              <option value="360">6 Hours</option>
                              <option value="1440">24 Hours</option>
                            </select>
                          </div>
                        ) : (
                          <div className="flex items-end">
                            <p className="text-xs text-slate-600 dark:text-slate-400">
                              Previous key will be revoked immediately and audit history preserved.
                            </p>
                          </div>
                        )}
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRotate(key)}
                          className="keep-white px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          Mint Replacement Secret
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Rotation Audit History Drawer */}
                  {expandedHistoryId === key.keyId && hasRotationMeta && (
                    <div className="p-3.5 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                      <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                        Rotation & Audit Lineage
                      </p>
                      <div className="flex flex-wrap gap-3 font-mono text-slate-600 dark:text-slate-400">
                        <span>Key ID: {key.keyId}</span>
                        {key.rotatedFromKeyId && <span>Rotated From: {key.rotatedFromKeyId}</span>}
                        {key.rotatedToKeyId && <span>Replaced By: {key.rotatedToKeyId}</span>}
                      </div>
                      {history.length > 0 && (
                        <div className="divide-y divide-slate-200 dark:divide-slate-800">
                          {history.map((ev, idx) => (
                            <div
                              key={`${ev.rotatedAt}-${idx}`}
                              className="py-1.5 flex flex-wrap items-center justify-between gap-2"
                            >
                              <span className="font-mono text-slate-800 dark:text-slate-200">
                                {ev.previousKeyId} → {ev.newKeyId} ({ev.policy})
                              </span>
                              <span className="text-slate-500">
                                {formatDateTime(ev.rotatedAt)} · actor: {ev.actorUid}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
