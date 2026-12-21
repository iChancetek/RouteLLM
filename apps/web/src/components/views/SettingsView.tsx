"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Plug,
  RefreshCw,
  RotateCw,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { ObservabilityIntegrationRecord } from "@/lib/types";

export function SettingsView() {
  const { activeTenantId, activeMembership, permissions, getIdToken } = useAuthTenant();
  const [integrations, setIntegrations] = useState<ObservabilityIntegrationRecord[]>([]);
  const [globalWyres, setGlobalWyres] = useState<{
    tracingEnabled: boolean;
    project: string;
    environment: string;
    endpointUrl?: string | null;
    maskedKey?: string | null;
    directDeliveredTotal: number;
    directFailedTotal: number;
    lastDeliveryAt?: string | null;
    lastError?: string | null;
  } | null>(null);
  const [destType, setDestType] =
    useState<ObservabilityIntegrationRecord["destinationType"]>("wyres");
  const [name, setName] = useState("WYRES AI Observability");
  const [endpointUrl, setEndpointUrl] = useState("https://wyres.us/v1/traces");
  const [authHeaderName, setAuthHeaderName] = useState("Authorization");
  const [authSchemePrefix, setAuthSchemePrefix] = useState("Bearer ");
  const [apiKey, setApiKey] = useState("");
  const [redactPii, setRedactPii] = useState(true);
  const [capturePrompts, setCapturePrompts] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("policies:write");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const [list, wyresStatus] = await Promise.all([
        gatewayApi.listIntegrations(token, activeTenantId),
        gatewayApi.getGlobalWyresStatus(token, activeTenantId).catch(() => null),
      ]);
      setIntegrations(list);
      setGlobalWyres(wyresStatus);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load observability integrations.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  function selectDestinationPreset(
    preset: ObservabilityIntegrationRecord["destinationType"]
  ) {
    setDestType(preset);
    if (preset === "wyres") {
      setName("WYRES AI Observability");
      setEndpointUrl("https://wyres.us/v1/traces");
      setAuthHeaderName("Authorization");
      setAuthSchemePrefix("Bearer ");
    } else if (preset === "datadog") {
      setName("Datadog OTLP Collector");
      setAuthHeaderName("DD-API-KEY");
      setAuthSchemePrefix("");
    } else if (preset === "grafana") {
      setName("Grafana Cloud OTLP");
      setAuthHeaderName("Authorization");
      setAuthSchemePrefix("Basic ");
    } else {
      setName("Custom OTLP/HTTP Collector");
      setAuthHeaderName("Authorization");
      setAuthSchemePrefix("Bearer ");
    }
  }

  async function handleAddIntegration(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getIdToken();
      await gatewayApi.upsertIntegration(token, activeTenantId, {
        destinationType: destType,
        name,
        endpointUrl,
        authHeaderName,
        authSchemePrefix,
        apiKey: apiKey.trim() || undefined,
        enabled: true,
        exportTraces: true,
        exportMetrics: true,
        capturePrompts,
        redactPii,
      });
      setEndpointUrl("");
      setApiKey("");
      setNotice("Observability integration saved (credentials stored exclusively in Secret Store).");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save integration.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTestGlobalWyres() {
    if (!activeTenantId) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.testGlobalWyres(token, activeTenantId);
      if (res.ok) {
        setNotice(
          `Live WYRES verification span delivered to ${res.endpointUrl} (project: ${res.project} · ${res.directDeliveredTotal} total delivered).`
        );
      } else {
        setError(`WYRES test delivery failed (core routing unaffected): ${res.error}`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to test WYRES live telemetry.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTest(integrationId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.testIntegration(token, activeTenantId, integrationId);
      if (res.ok) {
        setNotice("Test OTLP trace span delivered successfully.");
      } else {
        setError(`Test delivery failed (RouteLLM core routing unaffected): ${res.error}`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connectivity test failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(integ: ObservabilityIntegrationRecord) {
    if (!activeTenantId) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      await gatewayApi.updateIntegration(token, activeTenantId, integ.integrationId, {
        enabled: !integ.enabled,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update integration.");
    } finally {
      setBusy(false);
    }
  }

  async function handleFlush(integrationId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.flushIntegration(token, activeTenantId, integrationId);
      setNotice(
        `Flushed queue. Pending: ${res.pendingQueueCount}, Dead-letter: ${res.deadLetterCount}.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Flush failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryFailed(integrationId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.retryFailedIntegration(token, activeTenantId, integrationId);
      setNotice(
        `Requeued ${res.requeued} dead-letter spans → delivered ${res.delivered}, failed ${res.failed}.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(integrationId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      await gatewayApi.deleteIntegration(token, activeTenantId, integrationId);
      setNotice("Disconnected observability destination and destroyed secret reference.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Disconnect failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Settings & Integrations</h1>
        <p className="text-xs text-slate-400 mt-1">
          Workspace configuration and optional, failure-isolated observability destinations for{" "}
          <span className="font-mono text-cyan-300">{activeTenantId}</span>.
        </p>
      </div>

      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2">
        <h2 className="text-sm font-semibold text-white">Tenant Identity</h2>
        <div className="grid sm:grid-cols-3 gap-4 pt-2 text-xs">
          <div>
            <p className="text-slate-500">Workspace Name</p>
            <p className="text-white font-medium mt-0.5">{activeMembership?.tenantName ?? "—"}</p>
          </div>
          <div>
            <p className="text-slate-500">Tenant ID</p>
            <p className="text-cyan-300 font-mono mt-0.5">{activeTenantId ?? "—"}</p>
          </div>
          <div>
            <p className="text-slate-500">Isolation Type</p>
            <p className="text-white capitalize mt-0.5">{activeMembership?.tenantType ?? "—"}</p>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
          {notice}
        </div>
      )}

      {/* Settings -> Integrations -> WYRES & Multi-Destination OTLP */}
      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Plug className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">
              Integrations → WYRES & OTLP Observability
            </h2>
          </div>
          <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-mono">
            Optional · Strictly Failure-Isolated
          </span>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          RouteLLM provides native OpenTelemetry instrumentation out of the box. Connect{" "}
          <strong className="text-white">WYRES</strong>, Datadog, Grafana, or any OTLP/HTTP
          collector below using your organization&apos;s verified endpoint URL and credentials.
          Telemetry export runs asynchronously with bounded memory—if WYRES or any collector is
          offline or returning errors, routing, streaming, metering, billing, and Firestore
          persistence continue uninterrupted.
        </p>

        {globalWyres && (
          <div
            className={`p-4 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 ${globalWyres.tracingEnabled
                ? "bg-emerald-500/10 border-emerald-500/35"
                : "bg-obsidian-950 border-slate-800"
              }`}
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Activity
                  className={`w-4 h-4 ${globalWyres.tracingEnabled ? "text-emerald-400" : "text-slate-400"
                    }`}
                />
                <span className="font-semibold text-white">
                  Global WYRES Live Telemetry (Gateway + All Agentic Agents)
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full font-mono text-[10.5px] uppercase ${globalWyres.tracingEnabled
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                      : "bg-slate-800 text-slate-400"
                    }`}
                >
                  {globalWyres.tracingEnabled ? "LIVE STREAMING" : "ENV NOT ATTACHED"}
                </span>
              </div>
              <p className="font-mono text-[11px] text-slate-300">
                Project: {globalWyres.project} · Env: {globalWyres.environment}
                {globalWyres.endpointUrl ? ` · ${globalWyres.endpointUrl}` : ""}
                {globalWyres.maskedKey ? ` · key: ${globalWyres.maskedKey}` : ""}
              </p>
              <p className="font-mono text-[11px] text-slate-400">
                Delivered spans: {globalWyres.directDeliveredTotal} · Failed:{" "}
                {globalWyres.directFailedTotal}
                {globalWyres.lastError ? ` · Last error: ${globalWyres.lastError}` : ""}
              </p>
            </div>
            {canWrite && globalWyres.tracingEnabled && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTestGlobalWyres()}
                className="keep-white px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                Send Test Span to WYRES
              </button>
            )}
          </div>
        )}

        {canWrite && (
          <form
            onSubmit={handleAddIntegration}
            className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-3 text-xs"
          >
            <div className="flex flex-wrap gap-2">
              {(["wyres", "datadog", "grafana", "otlp_custom"] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => selectDestinationPreset(d)}
                  className={`px-3 py-1.5 rounded-lg border uppercase font-mono text-[11px] ${destType === d
                      ? "bg-indigo-500/20 border-indigo-400 text-white"
                      : "bg-obsidian-900 border-slate-700 text-slate-400"
                    }`}
                >
                  {d}
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Integration label"
                className="px-3 py-2 rounded-lg bg-obsidian-900 border border-slate-700 text-white"
              />
              <input
                type="url"
                required
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="Your verified OTLP/HTTP endpoint (https://.../v1/traces)"
                className="px-3 py-2 rounded-lg bg-obsidian-900 border border-slate-700 text-white font-mono"
              />
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={authHeaderName}
                onChange={(e) => setAuthHeaderName(e.target.value)}
                placeholder="Auth header (Authorization)"
                className="px-3 py-2 rounded-lg bg-obsidian-900 border border-slate-700 text-white font-mono"
              />
              <input
                type="text"
                value={authSchemePrefix}
                onChange={(e) => setAuthSchemePrefix(e.target.value)}
                placeholder="Auth prefix (Bearer )"
                className="px-3 py-2 rounded-lg bg-obsidian-900 border border-slate-700 text-white font-mono"
              />
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Collector API Key / Token (Secret Store)"
                className="px-3 py-2 rounded-lg bg-obsidian-900 border border-slate-700 text-white font-mono"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap gap-4 text-slate-300">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={redactPii}
                    onChange={(e) => setRedactPii(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  Scrub PII before export
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={capturePrompts}
                    onChange={(e) => setCapturePrompts(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  Include prompt metadata
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 font-semibold"
              >
                Connect Destination
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
            Configured Destinations ({integrations.length})
          </h3>
          {integrations.length === 0 ? (
            <div className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 text-xs text-slate-400 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              Native RouteLLM OpenTelemetry & Firestore telemetry are active. No external OTLP
              destinations connected yet.
            </div>
          ) : (
            integrations.map((integ) => (
              <div
                key={integ.integrationId}
                className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Activity className="w-3.5 h-3.5 text-cyan-400" />
                      <span className="text-white font-semibold">{integ.name}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-800 font-mono text-[10px] uppercase text-cyan-300">
                        {integ.destinationType}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] ${integ.status === "connected"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : integ.status === "error"
                              ? "bg-rose-500/15 text-rose-300"
                              : "bg-slate-800 text-slate-300"
                          }`}
                      >
                        {integ.status}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-slate-400 mt-1">
                      {integ.endpointUrl} · secret: {integ.maskedKey} · delivered:{" "}
                      {integ.deliveredSpansCount} · failed: {integ.failedExportsCount} · dropped:{" "}
                      {integ.droppedOverflowCount}
                    </p>
                    {integ.lastError && (
                      <p className="text-[11px] text-rose-300 mt-1">Last error: {integ.lastError}</p>
                    )}
                  </div>

                  {canWrite && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTest(integ.integrationId)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Test
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleFlush(integ.integrationId)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center gap-1"
                      >
                        <Send className="w-3 h-3" />
                        Flush
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRetryFailed(integ.integrationId)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 inline-flex items-center gap-1"
                      >
                        <RotateCw className="w-3 h-3" />
                        Retry
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggle(integ)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        {integ.enabled ? "Disable" : "Enable"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(integ.integrationId)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:text-rose-400 text-slate-400"
                        title="Disconnect"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
