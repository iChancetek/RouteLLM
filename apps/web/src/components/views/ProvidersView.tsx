"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Box,
  CheckCircle2,
  Cpu,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { subscribeTenantRealtimeTelemetry } from "@/lib/firebase/realtime";
import {
  detectProviderUrlMismatch,
  sanitizeProviderApiKey,
} from "@/lib/app-setup";
import {
  buildProviderConnectionLinks,
  computeTrafficShareAnalytics,
} from "@/lib/live-telemetry";
import {
  AgentRecord,
  ApiKeyRecord,
  ApplicationRecord,
  ProviderConnectionRecord,
  ProviderPresetDescriptor,
  ServingProvider,
  UsageMeteringRecord,
} from "@/lib/types";

type ConnectionFilter = "active_healthy" | "all" | "attention";

export function ProvidersView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [presets, setPresets] = useState<ProviderPresetDescriptor[]>([]);
  const [connections, setConnections] = useState<ProviderConnectionRecord[]>([]);
  const [usageRecords, setUsageRecords] = useState<UsageMeteringRecord[]>([]);
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<ServingProvider>("openai");
  const [selectedAppId, setSelectedAppId] = useState<string>("");
  const [appFilterId, setAppFilterId] = useState<string>("");
  const [assignDraftByConn, setAssignDraftByConn] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [priority, setPriority] = useState("100");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newRotateKey, setNewRotateKey] = useState("");
  const [keyCleanNote, setKeyCleanNote] = useState<string | null>(null);
  const [verifyOnCreate, setVerifyOnCreate] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [preflightResult, setPreflightResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [removingUnhealthy, setRemovingUnhealthy] = useState(false);
  const [confirmRemoveUnhealthy, setConfirmRemoveUnhealthy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [filterMode, setFilterMode] = useState<ConnectionFilter>("all");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("providers:write");
  const activePreset = presets.find((p) => p.servingProvider === selectedProvider);
  const urlWarning = detectProviderUrlMismatch(baseUrl, activePreset);

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const [presetList, connList, usageList, appList, keyList, agentList] = await Promise.all([
        gatewayApi.listProviderPresets(token),
        gatewayApi.listProviders(token, activeTenantId),
        gatewayApi.listUsage(token, activeTenantId, 100).catch(() => [] as UsageMeteringRecord[]),
        gatewayApi.listApplications(token, activeTenantId, 100).catch(() => [] as ApplicationRecord[]),
        gatewayApi.listApiKeys(token, activeTenantId).catch(() => [] as ApiKeyRecord[]),
        gatewayApi.listAgents(token, activeTenantId).catch(() => [] as AgentRecord[]),
      ]);
      setPresets(presetList);
      setConnections(connList);
      setUsageRecords(usageList);
      setApplications(appList);
      setApiKeys(keyList);
      setAgents(agentList);
      if (!selectedAppId && appList.length > 0) {
        setSelectedAppId(appList[0].applicationId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load providers.");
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
      onUsage: (items) => setUsageRecords(items),
      onProviders: (items) => setConnections(items),
      onApplications: (items) => setApplications(items),
      onApiKeys: (items) => setApiKeys(items),
    });
  }, [activeTenantId]);

  const trafficAnalytics = useMemo(
    () => computeTrafficShareAnalytics(usageRecords),
    [usageRecords]
  );

  const providerAnalyticsMap = useMemo(
    () => new Map(trafficAnalytics.providers.map((p) => [p.provider, p])),
    [trafficAnalytics.providers]
  );

  const healthyActiveConnections = useMemo(
    () => connections.filter((c) => c.enabled && c.healthStatus === "healthy"),
    [connections]
  );

  const attentionConnections = useMemo(
    () => connections.filter((c) => !c.enabled || c.healthStatus !== "healthy"),
    [connections]
  );

  const unhealthyConnections = useMemo(
    () => connections.filter((c) => c.healthStatus === "unhealthy"),
    [connections]
  );

  const displayedConnections = useMemo(() => {
    let base = connections;
    if (filterMode === "active_healthy") base = healthyActiveConnections;
    else if (filterMode === "attention") base = attentionConnections;

    if (appFilterId === "__unassigned__") {
      return base.filter((c) => !c.applicationId);
    }
    if (appFilterId) {
      return base.filter((c) => c.applicationId === appFilterId);
    }
    return base;
  }, [connections, healthyActiveConnections, attentionConnections, filterMode, appFilterId]);

  const appNameById = useMemo(
    () => new Map(applications.map((a) => [a.applicationId, a.name])),
    [applications]
  );

  async function handleAssignApplication(connectionId: string, targetAppId: string) {
    if (!activeTenantId) return;
    setBusyId(connectionId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      await gatewayApi.updateProvider(token, activeTenantId, connectionId, {
        applicationId: targetAppId,
      });
      const targetName = targetAppId
        ? (appNameById.get(targetAppId) ?? targetAppId)
        : "Unassigned (Workspace / Playground Only)";
      setFeedback(
        `Provider connection assigned exclusively to ${targetName}. Applications never share provider API keys.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign provider to application.");
    } finally {
      setBusyId(null);
    }
  }

  function handleSelectPreset(provider: ServingProvider) {
    setSelectedProvider(provider);
    const p = presets.find((x) => x.servingProvider === provider);
    setBaseUrl(p?.defaultBaseUrl ?? "");
    const firstRegion = p ? Object.keys(p.regionalEndpoints)[0] ?? "" : "";
    setRegion(firstRegion);
    setPreflightResult(null);
    if (p) {
      setVerifyOnCreate(!p.isSelfHosted);
    }
    if (!name.trim() && p) {
      setName(p.displayName);
    }
  }

  async function handlePreflightVerify() {
    if (!activeTenantId) return;
    setError(null);
    setFeedback(null);
    setPreflightResult(null);
    setVerifying(true);
    try {
      const token = await getIdToken();
      const sanitized = sanitizeProviderApiKey(apiKey);
      const resolvedAppId =
        selectedAppId && selectedAppId !== "__workspace__" ? selectedAppId : undefined;
      const res = await gatewayApi.verifyProviderCredentials(token, activeTenantId, {
        name: name.trim() || activePreset?.displayName || selectedProvider,
        servingProvider: selectedProvider,
        applicationId: resolvedAppId,
        baseUrl: baseUrl.trim() || undefined,
        region: region.trim() || undefined,
        apiKey: sanitized.cleaned || undefined,
        priority: Number(priority) || 100,
      });
      if (res.status === "healthy") {
        setPreflightResult({
          ok: true,
          message: `Pre-flight verified healthy (${res.latencyMs ?? 0} ms · ${res.modelsAccessible ?? 0} models accessible). Ready to connect.`,
        });
      } else {
        setPreflightResult({
          ok: false,
          message: `Pre-flight check failed (${res.status}): ${res.errorMessage ?? "Verify your API key and provider endpoint URL."}`,
        });
      }
    } catch (err) {
      setPreflightResult({
        ok: false,
        message: err instanceof Error ? err.message : "Pre-flight verification failed.",
      });
    } finally {
      setVerifying(false);
    }
  }

  async function handleRemoveUnhealthyHubs() {
    if (!activeTenantId || unhealthyConnections.length === 0) return;
    setRemovingUnhealthy(true);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      let removed = 0;
      for (const conn of unhealthyConnections) {
        await gatewayApi.deleteProvider(token, activeTenantId, conn.connectionId);
        removed += 1;
      }
      setConfirmRemoveUnhealthy(false);
      setFeedback(
        `Removed ${removed} unhealthy provider hub${removed === 1 ? "" : "s"} and purged associated secrets from the load-balancer pool.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove unhealthy hubs.");
    } finally {
      setRemovingUnhealthy(false);
    }
  }

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setError(null);
    setFeedback(null);
    setPreflightResult(null);
    setSubmitting(true);
    try {
      const token = await getIdToken();
      const sanitized = sanitizeProviderApiKey(apiKey);
      const shouldVerifyBeforeSave = verifyOnCreate && !activePreset?.isSelfHosted;
      const resolvedAppId =
        selectedAppId && selectedAppId !== "__workspace__" ? selectedAppId : undefined;
      const ownerAppLabel = resolvedAppId ? appNameById.get(resolvedAppId) : null;
      const defaultConnName = ownerAppLabel
        ? `${ownerAppLabel} — ${activePreset?.displayName || selectedProvider}`
        : activePreset?.displayName || selectedProvider;
      const created = await gatewayApi.createProvider(token, activeTenantId, {
        name: name.trim() || defaultConnName,
        servingProvider: selectedProvider,
        applicationId: resolvedAppId,
        baseUrl: baseUrl.trim() || undefined,
        region: region.trim() || undefined,
        apiKey: sanitized.cleaned || undefined,
        priority: Number(priority) || 100,
        verifyOnCreate: shouldVerifyBeforeSave,
      });

      let healthStatus = created.healthStatus;
      let latencyMs = created.lastLatencyMs ?? 0;
      let errorMsg = created.lastError;
      let discoveredCount = created.discoveredModelsCount ?? 0;

      if (!shouldVerifyBeforeSave || healthStatus === "unverified") {
        const testRes = await gatewayApi.testProvider(token, activeTenantId, created.connectionId);
        healthStatus = testRes.status;
        latencyMs = testRes.latencyMs ?? 0;
        errorMsg = testRes.errorMessage;
      }
      if (healthStatus === "healthy" && discoveredCount === 0) {
        try {
          const disc = await gatewayApi.discoverProviderModels(
            token,
            activeTenantId,
            created.connectionId
          );
          discoveredCount = disc.discoveredCount;
        } catch {
          // provider is healthy even if model listing differs
        }
      }

      setName("");
      setApiKey("");
      setKeyCleanNote(null);
      setFeedback(
        healthStatus === "healthy"
          ? `${created.name} pre-flight verified healthy (${Math.round(latencyMs)} ms), saved in Secret Store, and synced ${discoveredCount} live models into Firestore.`
          : `${created.name} saved in Secret Store, but health check returned "${healthStatus}": ${errorMsg ?? "check endpoint URL or API key."}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to connect provider.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTest(connectionId: string) {
    if (!activeTenantId) return;
    setBusyId(connectionId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.testProvider(token, activeTenantId, connectionId);
      setFeedback(
        res.status === "healthy"
          ? `Health check passed (${res.latencyMs} ms, ${res.modelsAccessible ?? 0} models accessible).`
          : `Health check status: ${res.status} — ${res.errorMessage ?? "check endpoint/credentials"}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Health check failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDiscover(connectionId: string) {
    if (!activeTenantId) return;
    setBusyId(connectionId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.discoverProviderModels(token, activeTenantId, connectionId);
      setFeedback(
        `Discovered and synced ${res.discoveredCount} live models into Firestore Model Registry.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Model discovery failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggle(conn: ProviderConnectionRecord) {
    if (!activeTenantId) return;
    setBusyId(conn.connectionId);
    try {
      const token = await getIdToken();
      await gatewayApi.updateProvider(token, activeTenantId, conn.connectionId, {
        enabled: !conn.enabled,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update provider.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleRotate(connectionId: string) {
    if (!activeTenantId || !newRotateKey.trim()) return;
    setBusyId(connectionId);
    setError(null);
    try {
      const token = await getIdToken();
      const sanitized = sanitizeProviderApiKey(newRotateKey);
      await gatewayApi.rotateProviderSecret(token, activeTenantId, connectionId, sanitized.cleaned);
      const testRes = await gatewayApi.testProvider(token, activeTenantId, connectionId);
      setRotatingId(null);
      setNewRotateKey("");
      setFeedback(
        testRes.status === "healthy"
          ? `Provider credential rotated & verified healthy (${testRes.latencyMs ?? 0} ms).`
          : `Provider credential rotated, health status: ${testRes.status} — ${testRes.errorMessage ?? "verify key."}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Credential rotation failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(connectionId: string) {
    if (!activeTenantId) return;
    setBusyId(connectionId);
    try {
      const token = await getIdToken();
      await gatewayApi.deleteProvider(token, activeTenantId, connectionId);
      setConfirmDeleteId(null);
      setFeedback("Provider connection and associated secret removed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete provider.");
    } finally {
      setBusyId(null);
    }
  }

  const healthColor = (status: string) => {
    if (status === "healthy")
      return "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30";
    if (status === "degraded")
      return "bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30";
    if (status === "unhealthy")
      return "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30";
    return "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700";
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-blue-600 dark:text-cyan-400 font-semibold">
          <Layers className="w-4 h-4" />
          Active Serving Providers & BYOK Vault
        </div>
        <h1 className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1">
          Providers & Inference Endpoints
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
          Operational views highlight active providers actively serving requests. Connect OpenAI,
          Anthropic Claude, Google Gemini, DeepSeek, xAI Grok, Kimi, GLM, Llama hosts, or self-hosted
          vLLM/SGLang endpoints. Pre-flight verification blocks invalid keys before entering the live
          load balancer, and credentials are stored encrypted in Secret Manager.
        </p>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-sm">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-sm">
          {feedback}
        </div>
      )}

      {/* Active Providers Live Telemetry Summary (Section 5 & 6) */}
      <div className="future-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-500" />
              Active Providers Processing Traffic ({trafficAnalytics.providers.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Only providers with verified live requests appear here — reconciled directly from
              Firestore telemetry.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
            {healthyActiveConnections.length} healthy endpoint
            {healthyActiveConnections.length === 1 ? "" : "s"} ·{" "}
            {trafficAnalytics.totalRequests.toLocaleString()} metered requests
          </span>
        </div>

        {trafficAnalytics.providers.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No live traffic recorded yet. Once an application or playground sends a request, active
            provider share, token volume, latency, and cost appear here automatically.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4">Provider</th>
                  <th className="py-2.5 px-3 text-right">Requests</th>
                  <th className="py-2.5 px-3 text-right">Traffic Share</th>
                  <th className="py-2.5 px-3 text-right">Input / Output / Total</th>
                  <th className="py-2.5 px-3 text-right">Cost</th>
                  <th className="py-2.5 px-3 text-right">Avg Latency</th>
                  <th className="py-2.5 pl-3 text-right">Success Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-sm">
                {trafficAnalytics.providers.map((p) => (
                  <tr key={p.provider}>
                    <td className="py-3 pr-4 font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: p.color }}
                      />
                      {p.displayName}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900 dark:text-white">
                      {p.requests.toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-blue-600 dark:text-cyan-400">
                      {p.trafficSharePct.toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-700 dark:text-slate-300">
                      {p.inputTokens.toLocaleString()} / {p.outputTokens.toLocaleString()} /{" "}
                      <strong className="text-slate-950 dark:text-white">
                        {p.totalTokens.toLocaleString()}
                      </strong>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
                      {p.costUsd != null ? `$${p.costUsd.toFixed(4)}` : "Not Available"}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
                      {p.avgLatencyMs != null ? `${p.avgLatencyMs} ms` : "Not Available"}
                    </td>
                    <td className="py-3 pl-3 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {p.successRatePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Connect New Provider Form */}
      {canWrite && (
        <form
          onSubmit={handleConnect}
          className="future-card rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Plus className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Connect Serving Provider or Endpoint
            </h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-semibold text-indigo-700 dark:text-cyan-300 mb-1.5">
                Owner Application (Strict Key Isolation — Never Shared Across Apps)
              </label>
              <select
                value={selectedAppId}
                onChange={(e) => setSelectedAppId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-indigo-300 dark:border-cyan-500/40 text-sm text-slate-950 dark:text-white font-medium"
              >
                {applications.map((app) => (
                  <option key={app.applicationId} value={app.applicationId}>
                    Dedicated to Application: {app.name} ({app.applicationId})
                  </option>
                ))}
                <option value="__workspace__">
                  Workspace / Console Playground Only (Not accessible to applications)
                </option>
              </select>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Every application uses strictly its own OpenAI, Anthropic Claude, Gemini, DeepSeek, or xAI API keys. RouteLLM blocks cross-application provider key sharing at the gateway layer.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Serving Provider
              </label>
              <select
                value={selectedProvider}
                onChange={(e) => handleSelectPreset(e.target.value as ServingProvider)}
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
              >
                {presets.map((p) => (
                  <option key={p.servingProvider} value={p.servingProvider}>
                    {p.displayName} ({p.protocol})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Connection Label
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. OpenAI Prod or Groq Llama"
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Region / Endpoint Variant
              </label>
              {activePreset && Object.keys(activePreset.regionalEndpoints).length > 0 ? (
                <select
                  value={region}
                  onChange={(e) => {
                    setRegion(e.target.value);
                    const url = activePreset.regionalEndpoints[e.target.value];
                    if (url) setBaseUrl(url);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
                >
                  {Object.entries(activePreset.regionalEndpoints).map(([reg, url]) => (
                    <option key={reg} value={reg}>
                      {reg} — {url}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="us-central1 / self-hosted"
                  className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
                />
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                AI Provider API Base URL{" "}
                <span className="text-slate-500">
                  (leave default for OpenAI/Anthropic/Gemini — do not enter your app domain)
                </span>
              </label>
              <input
                type="url"
                required={Boolean(activePreset?.isSelfHosted)}
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={activePreset?.defaultBaseUrl ?? "https://vllm.internal.example.com/v1"}
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white font-mono"
              />
              {urlWarning && (
                <div className="mt-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/35 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-start gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    {urlWarning.message}
                  </span>
                  <button
                    type="button"
                    onClick={() => setBaseUrl(urlWarning.expectedUrl)}
                    className="px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-semibold shrink-0"
                  >
                    Reset to Default
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                API Key (BYOK → Secret Store)
              </label>
              <input
                type="password"
                required={Boolean(activePreset?.requiresApiKey)}
                value={apiKey}
                onChange={(e) => {
                  const res = sanitizeProviderApiKey(e.target.value);
                  setApiKey(res.cleaned);
                  setKeyCleanNote(res.wasSanitized ? (res.note ?? null) : null);
                }}
                placeholder={
                  activePreset?.requiresApiKey ? "sk-... (paste raw key)" : "Optional for self-hosted"
                }
                className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white font-mono"
              />
              {keyCleanNote && (
                <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">{keyCleanNote}</p>
              )}
            </div>
          </div>

          {preflightResult && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                preflightResult.ok
                  ? "bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300"
                  : "bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300"
              }`}
            >
              {preflightResult.ok ? (
                <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <span>{preflightResult.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <span>Priority:</span>
                <input
                  type="number"
                  min="1"
                  max="1000"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-20 px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white"
                />
              </div>
              {!activePreset?.isSelfHosted && (
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={verifyOnCreate}
                    onChange={(e) => setVerifyOnCreate(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Pre-flight verify API key before saving (blocks 401 keys)</span>
                </label>
              )}
              {activePreset?.typicalModelFamilies && (
                <span className="hidden xl:inline text-slate-500">
                  Families: {activePreset.typicalModelFamilies.join(", ")}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={verifying || submitting}
                onClick={() => void handlePreflightVerify()}
                className="px-4 py-2.5 rounded-xl bg-white dark:bg-obsidian-950 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
              >
                {verifying ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                )}
                Test Key (Pre-Flight)
              </button>
              <button
                type="submit"
                disabled={submitting || verifying}
                className="keep-white px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:brightness-110 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                Connect, Test &amp; Discover Models
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Connected Provider Endpoints */}
      <div className="future-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600 dark:text-indigo-400" />
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Configured Provider Connections ({displayedConnections.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={appFilterId}
              onChange={(e) => setAppFilterId(e.target.value)}
              aria-label="Filter provider connections by application"
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border bg-white dark:bg-obsidian-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700"
            >
              <option value="">All Applications ({connections.length})</option>
              {applications.map((app) => {
                const count = connections.filter((c) => c.applicationId === app.applicationId).length;
                return (
                  <option key={app.applicationId} value={app.applicationId}>
                    App: {app.name} ({count})
                  </option>
                );
              })}
              <option value="__unassigned__">
                Unassigned / Legacy ({connections.filter((c) => !c.applicationId).length})
              </option>
            </select>
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                filterMode === "all"
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white dark:bg-obsidian-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
              }`}
            >
              All ({connections.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("active_healthy")}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                filterMode === "active_healthy"
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white dark:bg-obsidian-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
              }`}
            >
              Healthy & Active ({healthyActiveConnections.length})
            </button>
            {attentionConnections.length > 0 && (
              <button
                type="button"
                onClick={() => setFilterMode("attention")}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                  filterMode === "attention"
                    ? "bg-rose-600 text-white border-rose-600"
                    : "bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30"
                }`}
              >
                Needs Attention ({attentionConnections.length})
              </button>
            )}
            {canWrite && unhealthyConnections.length > 0 && (
              confirmRemoveUnhealthy ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={removingUnhealthy}
                    onClick={() => void handleRemoveUnhealthyHubs()}
                    className="keep-white px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {removingUnhealthy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Confirm Remove {unhealthyConnections.length} Unhealthy
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveUnhealthy(false)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRemoveUnhealthy(true)}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold border bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/35 inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Unhealthy Hubs ({unhealthyConnections.length})
                </button>
              )
            )}
          </div>
        </div>

        {displayedConnections.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No provider connections match this view.
          </p>
        ) : (
          <div className="space-y-3">
            {displayedConnections.map((conn) => {
              const liveStats = providerAnalyticsMap.get(conn.servingProvider);
              const link = buildProviderConnectionLinks(conn, {
                applications,
                apiKeys,
                agents,
                usage: usageRecords,
              });
              return (
                <div
                  key={conn.connectionId}
                  className="p-4 rounded-xl bg-slate-50/70 dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold text-slate-950 dark:text-white">
                          {conn.name}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 text-blue-700 dark:text-blue-300 font-mono text-xs uppercase">
                          {conn.servingProvider}
                        </span>
                        {conn.applicationId ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-400/35 text-indigo-700 dark:text-indigo-200 text-xs font-semibold inline-flex items-center gap-1">
                            <Box className="w-3 h-3" />
                            Dedicated App: {appNameById.get(conn.applicationId) ?? conn.applicationName ?? conn.applicationId}
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/40 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                            Unassigned (Not Used By Apps)
                          </span>
                        )}
                        <span
                          className={`px-2.5 py-0.5 rounded-full border font-mono text-xs uppercase ${healthColor(
                            conn.healthStatus
                          )}`}
                        >
                          {conn.healthStatus}
                        </span>
                        {!conn.enabled && (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-xs uppercase">
                            Disabled
                          </span>
                        )}
                        {link.routedRequestsCount > 0 ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-mono">
                            {link.routedRequestsCount} routed req
                            {liveStats ? ` · ${liveStats.trafficSharePct.toFixed(1)}% provider share` : ""}
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 text-xs font-mono">
                            0 routed req on this endpoint
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-mono text-slate-600 dark:text-slate-400 break-all">
                        Upstream: {conn.baseUrl} · key: {conn.maskedKey} · id: {conn.connectionId} ·
                        models: {conn.discoveredModelsCount}
                        {conn.lastLatencyMs != null ? ` · ${conn.lastLatencyMs} ms` : ""}
                      </p>
                      {conn.lastError && (
                        <p className="text-xs text-rose-600 dark:text-rose-400">
                          Last error: {conn.lastError}
                        </p>
                      )}
                      {canWrite && !conn.applicationId && applications.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 p-2 rounded-lg bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30">
                          <span className="text-xs text-amber-900 dark:text-amber-200 font-medium">
                            Assign this key exclusively to an application:
                          </span>
                          <select
                            value={assignDraftByConn[conn.connectionId] ?? applications[0].applicationId}
                            onChange={(e) =>
                              setAssignDraftByConn((prev) => ({
                                ...prev,
                                [conn.connectionId]: e.target.value,
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-obsidian-950 border border-amber-300 dark:border-amber-500/40 text-xs text-slate-900 dark:text-white"
                          >
                            {applications.map((a) => (
                              <option key={a.applicationId} value={a.applicationId}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={busyId === conn.connectionId}
                            onClick={() =>
                              void handleAssignApplication(
                                conn.connectionId,
                                assignDraftByConn[conn.connectionId] ?? applications[0].applicationId
                              )
                            }
                            className="keep-white px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-60"
                          >
                            Assign to App
                          </button>
                        </div>
                      )}
                    </div>

                    {canWrite && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === conn.connectionId}
                          onClick={() => void handleTest(conn.connectionId)}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-850 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5"
                        >
                          <Activity className="w-3.5 h-3.5 text-emerald-500" />
                          Test
                        </button>
                        <button
                          type="button"
                          disabled={busyId === conn.connectionId}
                          onClick={() => void handleDiscover(conn.connectionId)}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-850 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-blue-700 dark:text-cyan-300 inline-flex items-center gap-1.5"
                        >
                          <Search className="w-3.5 h-3.5" />
                          Discover Models
                        </button>
                        <button
                          type="button"
                          disabled={busyId === conn.connectionId}
                          onClick={() =>
                            setRotatingId(
                              rotatingId === conn.connectionId ? null : conn.connectionId
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-850 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                          Rotate
                        </button>
                        <button
                          type="button"
                          disabled={busyId === conn.connectionId}
                          onClick={() => void handleToggle(conn)}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-850 hover:bg-slate-100 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          {conn.enabled ? "Disable" : "Enable"}
                        </button>

                        {confirmDeleteId === conn.connectionId ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyId === conn.connectionId}
                              onClick={() => void handleDelete(conn.connectionId)}
                              className="keep-white px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === conn.connectionId}
                            onClick={() => setConfirmDeleteId(conn.connectionId)}
                            title="Delete provider connection"
                            className="p-2 rounded-lg text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Connected To: Platforms, Virtual Keys, Active Models & Agents */}
                  <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                        <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                        Connected To:
                      </span>
                      <span className="text-slate-600 dark:text-slate-400">
                        {link.connectionSummary}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {link.livePlatforms.map((lp) => (
                        <span
                          key={`live-${lp.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-medium"
                        >
                          <Box className="w-3 h-3" />
                          {lp.name} ({lp.requests} live req)
                        </span>
                      ))}
                      {link.authorizedPlatforms.map((ap) => (
                        <span
                          key={`auth-${ap.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 text-blue-700 dark:text-blue-300 text-xs font-medium"
                        >
                          <Box className="w-3 h-3" />
                          {ap.name} (ready)
                        </span>
                      ))}
                      {link.boundApiKeys.slice(0, 4).map((k) => (
                        <span
                          key={k.keyId}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-cyan-50 dark:bg-cyan-500/15 border border-cyan-200 dark:border-cyan-500/30 text-cyan-800 dark:text-cyan-300 text-xs font-mono"
                        >
                          <KeyRound className="w-3 h-3" />
                          {k.label} ({k.keyPrefix}_••)
                        </span>
                      ))}
                      {link.activeModels.slice(0, 5).map((m) => (
                        <span
                          key={m.modelId}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-mono"
                        >
                          <Cpu className="w-3 h-3" />
                          {m.modelId} ({m.requests})
                        </span>
                      ))}
                      {!link.isServing && link.livePlatforms.length === 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-medium">
                          Orphaned / Bypassed — no active platforms connected (safe to delete or rotate key)
                        </span>
                      )}
                    </div>
                  </div>

                  {rotatingId === conn.connectionId && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                      <input
                        type="password"
                        value={newRotateKey}
                        onChange={(e) => setNewRotateKey(e.target.value)}
                        placeholder="Enter new provider API key"
                        className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-slate-700 text-sm text-slate-950 dark:text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRotate(conn.connectionId)}
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold"
                      >
                        Save Rotated Secret
                      </button>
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
