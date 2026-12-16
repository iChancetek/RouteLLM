"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  detectProviderUrlMismatch,
  sanitizeProviderApiKey,
} from "@/lib/app-setup";
import {
  ProviderConnectionRecord,
  ProviderPresetDescriptor,
  ServingProvider,
} from "@/lib/types";

export function ProvidersView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [presets, setPresets] = useState<ProviderPresetDescriptor[]>([]);
  const [connections, setConnections] = useState<ProviderConnectionRecord[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<ServingProvider>("openai");
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [priority, setPriority] = useState("100");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [newRotateKey, setNewRotateKey] = useState("");
  const [keyCleanNote, setKeyCleanNote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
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
      const [presetList, connList] = await Promise.all([
        gatewayApi.listProviderPresets(token),
        gatewayApi.listProviders(token, activeTenantId),
      ]);
      setPresets(presetList);
      setConnections(connList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load providers.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  function handleSelectPreset(provider: ServingProvider) {
    setSelectedProvider(provider);
    const p = presets.find((x) => x.servingProvider === provider);
    setBaseUrl(p?.defaultBaseUrl ?? "");
    const firstRegion = p ? Object.keys(p.regionalEndpoints)[0] ?? "" : "";
    setRegion(firstRegion);
    if (!name.trim() && p) {
      setName(p.displayName);
    }
  }

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      const token = await getIdToken();
      const sanitized = sanitizeProviderApiKey(apiKey);
      const created = await gatewayApi.createProvider(token, activeTenantId, {
        name: name.trim() || activePreset?.displayName || selectedProvider,
        servingProvider: selectedProvider,
        baseUrl: baseUrl.trim() || undefined,
        region: region.trim() || undefined,
        apiKey: sanitized.cleaned || undefined,
        priority: Number(priority) || 100,
      });

      const testRes = await gatewayApi.testProvider(token, activeTenantId, created.connectionId);
      let discoveredCount = 0;
      if (testRes.status === "healthy") {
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
        testRes.status === "healthy"
          ? `${created.name} connected securely, verified healthy (${testRes.latencyMs ?? 0} ms), and synced ${discoveredCount} live models into Firestore.`
          : `${created.name} saved in Secret Store, but health check returned "${testRes.status}": ${testRes.errorMessage ?? "check endpoint URL or API key."}`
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
      setFeedback(`Discovered and synced ${res.discoveredCount} live models into Firestore Model Registry.`);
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
      setFeedback("Provider connection and associated secret removed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete provider.");
    } finally {
      setBusyId(null);
    }
  }

  const healthColor = (status: string) => {
    if (status === "healthy") return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
    if (status === "degraded") return "bg-amber-500/15 text-amber-300 border-amber-500/30";
    if (status === "unhealthy") return "bg-rose-500/15 text-rose-300 border-rose-500/30";
    return "bg-slate-800 text-slate-300 border-slate-700";
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Providers & Inference Endpoints</h1>
        <p className="text-xs text-slate-400 mt-1">
          Connect one provider for same-provider routing or multiple providers (OpenAI, Claude,
          Gemini, DeepSeek, Kimi, GLM, Llama hosts, and self-hosted vLLM/SGLang/TensorRT-LLM) for
          cross-provider routing. Credentials are never stored in plaintext in Firestore.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
          {feedback}
        </div>
      )}

      {canWrite && (
        <form
          onSubmit={handleConnect}
          className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Connect Serving Provider or Endpoint</h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Serving Provider</label>
              <select
                value={selectedProvider}
                onChange={(e) => handleSelectPreset(e.target.value as ServingProvider)}
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              >
                {presets.map((p) => (
                  <option key={p.servingProvider} value={p.servingProvider}>
                    {p.displayName} ({p.protocol})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Connection Label</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. OpenAI Prod or Groq Llama"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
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
                  className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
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
                  className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">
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
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
              />
              {urlWarning && (
                <div className="mt-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                    {urlWarning.message}
                  </span>
                  <button
                    type="button"
                    onClick={() => setBaseUrl(urlWarning.expectedUrl)}
                    className="px-2.5 py-1 rounded bg-amber-400 text-slate-950 font-semibold shrink-0"
                  >
                    Reset to Default
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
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
                placeholder={activePreset?.requiresApiKey ? "sk-... (paste raw key)" : "Optional for self-hosted"}
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
              />
              {keyCleanNote && (
                <p className="mt-1 text-[10.5px] text-emerald-400">{keyCleanNote}</p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>Priority:</span>
              <input
                type="number"
                min="1"
                max="1000"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-20 px-2 py-1 rounded bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              {activePreset?.typicalModelFamilies && (
                <span className="hidden sm:inline text-slate-500">
                  Typical families: {activePreset.typicalModelFamilies.join(", ")}
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Connect, Test & Discover Models
            </button>
          </div>
        </form>
      )}

      {/* Connected Providers List */}
      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">
              Connected Tenant Providers ({connections.length})
            </h2>
          </div>
        </div>

        {connections.length === 0 ? (
          <p className="text-xs text-slate-500">
            No providers connected yet. Connect any commercial provider, third-party Llama/Kimi/GLM
            inference host, or self-hosted endpoint above.
          </p>
        ) : (
          <div className="space-y-3">
            {connections.map((conn) => (
              <div
                key={conn.connectionId}
                className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-white">{conn.name}</span>
                      <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-mono text-[10px] uppercase">
                        {conn.servingProvider}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border font-mono text-[10px] uppercase ${healthColor(
                          conn.healthStatus
                        )}`}
                      >
                        {conn.healthStatus}
                      </span>
                      {!conn.enabled && (
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] uppercase">
                          Disabled
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-slate-400 break-all">
                      {conn.baseUrl} · key: {conn.maskedKey} · models: {conn.discoveredModelsCount}
                      {conn.lastLatencyMs != null ? ` · ${conn.lastLatencyMs} ms` : ""}
                    </p>
                    {conn.lastError && (
                      <p className="text-[11px] text-rose-400">Last error: {conn.lastError}</p>
                    )}
                  </div>

                  {canWrite && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === conn.connectionId}
                        onClick={() => void handleTest(conn.connectionId)}
                        className="px-2.5 py-1.5 rounded-lg bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1"
                      >
                        <Activity className="w-3.5 h-3.5 text-emerald-400" />
                        Test
                      </button>
                      <button
                        type="button"
                        disabled={busyId === conn.connectionId}
                        onClick={() => void handleDiscover(conn.connectionId)}
                        className="px-2.5 py-1.5 rounded-lg bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 text-xs text-cyan-300 inline-flex items-center gap-1"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Discover Models
                      </button>
                      <button
                        type="button"
                        disabled={busyId === conn.connectionId}
                        onClick={() =>
                          setRotatingId(rotatingId === conn.connectionId ? null : conn.connectionId)
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                        Rotate
                      </button>
                      <button
                        type="button"
                        disabled={busyId === conn.connectionId}
                        onClick={() => void handleToggle(conn)}
                        className="px-2.5 py-1.5 rounded-lg bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 text-xs text-slate-300 inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {conn.enabled ? "Disable" : "Enable"}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === conn.connectionId}
                        onClick={() => void handleDelete(conn.connectionId)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {rotatingId === conn.connectionId && (
                  <div className="flex gap-2 pt-2 border-t border-slate-800">
                    <input
                      type="password"
                      value={newRotateKey}
                      onChange={(e) => setNewRotateKey(e.target.value)}
                      placeholder="Enter new provider API key"
                      className="flex-1 px-3 py-1.5 rounded-lg bg-obsidian-900 border border-slate-700 text-xs text-white font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRotate(conn.connectionId)}
                      className="px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 text-xs font-semibold"
                    >
                      Save Rotated Secret
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

