"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FolderKanban,
  KeyRound,
  Loader2,
  PauseCircle,
  Play,
  PlayCircle,
  Plug,
  Plus,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wand2,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { subscribeTenantRealtimeTelemetry } from "@/lib/firebase/realtime";
import {
  APP_SETUP_TEMPLATES,
  IntegrationStackId,
  buildAppIntegrationKit,
  detectProviderUrlMismatch,
  formatAppDescriptionWithTypes,
  parseApplicationTypesFromDescription,
  resolveMultiAppSetupDefaults,
  sanitizeProviderApiKey,
} from "@/lib/app-setup";
import {
  computePlatformAnalytics,
  formatCompactDateTimeStamp,
  formatUsdCost,
  getKeysForApplication,
  resolveRecordAppScopeId,
  resolveRecordCostUsd,
} from "@/lib/live-telemetry";
import { DeepDiveContent, DeepDiveDrawer } from "@/components/DeepDiveDrawer";
import { buildProjectDeepDive } from "@/lib/stage-deep-dive";
import {
  ApiKeyRecord,
  ApplicationRecord,
  ProjectRecord,
  ProviderConnectionRecord,
  ProviderPresetDescriptor,
  RequestTraceRecord,
  RoutingProfile,
  ServingProvider,
  UsageMeteringRecord,
} from "@/lib/types";

const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") ?? "http://127.0.0.1:8000";

const CHANCETEK_SUGGESTED_APPS = [
  "ichancetek.com",
  "iSydney",
  "iHailey",
  "iCareOS",
  "MRIIQ",
  "Evolvable",
  "ModelIQ",
  "Wyres",
  "ChancellorOS",
  "EliteBooks",
  "ChancellorHR",
  "WorkSpaceIQ",
];

const ROUTING_PROFILES: Array<{ value: RoutingProfile; label: string; hint: string }> = [
  { value: "balanced", label: "Balanced (Recommended)", hint: "Optimal quality, speed & cost" },
  { value: "lowest_cost", label: "Lowest Cost", hint: "Minimize token spend first" },
  { value: "highest_quality", label: "Highest Quality", hint: "Frontier reasoning & accuracy" },
  { value: "lowest_latency", label: "Lowest Latency", hint: "Fastest time-to-first-token" },
  { value: "coding", label: "Coding", hint: "Code generation & debugging" },
  { value: "reasoning", label: "Reasoning", hint: "Complex multi-step analysis" },
];

interface LiveVerifyResult {
  keyVerified: boolean;
  keyId?: string;
  tenantId?: string;
  model?: string;
  provider?: string;
  latencyMs?: number;
  tokens?: number;
  replyPreview?: string;
  error?: string;
}

interface ApplicationsViewProps {
  onNavigate?: (sectionId: string) => void;
}

export function ApplicationsView({ onNavigate }: ApplicationsViewProps) {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [apps, setApps] = useState<ApplicationRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [providers, setProviders] = useState<ProviderConnectionRecord[]>([]);
  const [providerPresets, setProviderPresets] = useState<ProviderPresetDescriptor[]>([]);
  const [usageRecords, setUsageRecords] = useState<UsageMeteringRecord[]>([]);
  const [requestTraces, setRequestTraces] = useState<RequestTraceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Guided Setup Wizard state (multi-select application types)
  const [wizardOpen, setWizardOpen] = useState(true);
  const [wizardInitialized, setWizardInitialized] = useState(false);
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>([
    APP_SETUP_TEMPLATES[0].id,
  ]);
  const [appName, setAppName] = useState("");
  const [appDescription, setAppDescription] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [routingProfile, setRoutingProfile] = useState<RoutingProfile>("balanced");
  const [budget, setBudget] = useState("100");
  const [rateLimitRpm, setRateLimitRpm] = useState("120");
  const [keyExpiration, setKeyExpiration] = useState<"1" | "30" | "90" | "never">("90");
  const [autoIssueKey, setAutoIssueKey] = useState(true);
  const [allowedProviders, setAllowedProviders] = useState<string[]>([]);
  const [provisioning, setProvisioning] = useState(false);

  // Connected Platform Management state (Edit / Pause-Connect / Delete Guard / Filter)
  const [platformSearch, setPlatformSearch] = useState("");
  const [platformStatusFilter, setPlatformStatusFilter] = useState<"all" | "active" | "paused">("all");
  const [filterProjectId, setFilterProjectId] = useState<string>("");
  const [deepDive, setDeepDive] = useState<DeepDiveContent | null>(null);
  const [editingAppId, setEditingAppId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editTemplateIds, setEditTemplateIds] = useState<string[]>([]);
  const [editProfile, setEditProfile] = useState<RoutingProfile>("balanced");
  const [editBudget, setEditBudget] = useState("");
  const [savingEditAppId, setSavingEditAppId] = useState<string | null>(null);
  const [togglingStatusAppId, setTogglingStatusAppId] = useState<string | null>(null);
  const [confirmDeleteAppId, setConfirmDeleteAppId] = useState<string | null>(null);

  // Dedicated Per-Application AI Provider Keys during Wizard Setup (strictly isolated, never shared)
  const [wizardProviders, setWizardProviders] = useState<
    Array<{
      rowId: string;
      servingProvider: ServingProvider;
      baseUrl: string;
      apiKey: string;
      keyNote: string | null;
    }>
  >([
    {
      rowId: "wprov_0",
      servingProvider: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      keyNote: null,
    },
  ]);
  const [wizardVerifyKeys, setWizardVerifyKeys] = useState(true);

  // Per-Application Dedicated Provider Key Management inside each Application Card
  const [addProviderForAppId, setAddProviderForAppId] = useState<string | null>(null);
  const [appProvType, setAppProvType] = useState<ServingProvider>("openai");
  const [appProvUrl, setAppProvUrl] = useState("https://api.openai.com/v1");
  const [appProvKey, setAppProvKey] = useState("");
  const [appProvKeyNote, setAppProvKeyNote] = useState<string | null>(null);
  const [appProvVerifyOnCreate, setAppProvVerifyOnCreate] = useState(true);
  const [savingAppProvider, setSavingAppProvider] = useState(false);
  const [busyProviderId, setBusyProviderId] = useState<string | null>(null);

  // Provisioned / Active App Integration Studio state
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [mintedSecretsByApp, setMintedSecretsByApp] = useState<Record<string, string>>({});
  const [revealSecretByApp, setRevealSecretByApp] = useState<Record<string, boolean>>({});
  const [activeCodeTab, setActiveCodeTab] = useState<IntegrationStackId>("openai_ts");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mintingAppId, setMintingAppId] = useState<string | null>(null);
  const [verifyingAppId, setVerifyingAppId] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, LiveVerifyResult>>({});

  // Projects inline creation
  const [projectName, setProjectName] = useState("");
  const [projectEnv, setProjectEnv] = useState<"production" | "staging" | "development">(
    "production"
  );
  const [showInlineProjectForm, setShowInlineProjectForm] = useState(false);

  const canWriteProjects = permissions.includes("projects:write");
  const canWriteApps = permissions.includes("applications:write");
  const canDeleteApps = permissions.includes("applications:delete");
  const canWriteKeys = permissions.includes("api_keys:write");
  const canWriteProviders = permissions.includes("providers:write");

  const unassignedProviders = useMemo(
    () => providers.filter((p) => !p.applicationId && p.healthStatus !== "unhealthy"),
    [providers]
  );

  const dedicatedHealthyProviders = useMemo(
    () => providers.filter((p) => Boolean(p.applicationId) && p.enabled && p.healthStatus !== "unhealthy"),
    [providers]
  );

  const appsWithOwnProvidersCount = useMemo(
    () => new Set(dedicatedHealthyProviders.map((p) => p.applicationId)).size,
    [dedicatedHealthyProviders]
  );

  const activeAppProvPreset = useMemo(
    () => providerPresets.find((p) => p.servingProvider === appProvType) ?? null,
    [providerPresets, appProvType]
  );

  const appProvUrlWarning = useMemo(
    () => detectProviderUrlMismatch(appProvUrl, activeAppProvPreset),
    [appProvUrl, activeAppProvPreset]
  );

  async function load() {
    if (!activeTenantId) return;
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      const [pList, aList, kList, provList, presetList, usageList, traceList] = await Promise.all([
        gatewayApi.listProjects(token, activeTenantId),
        gatewayApi.listApplications(token, activeTenantId, 100),
        gatewayApi.listApiKeys(token, activeTenantId).catch(() => [] as ApiKeyRecord[]),
        gatewayApi.listProviders(token, activeTenantId).catch(() => [] as ProviderConnectionRecord[]),
        gatewayApi.listProviderPresets(token).catch(() => [] as ProviderPresetDescriptor[]),
        gatewayApi.listUsage(token, activeTenantId, 100).catch(() => [] as UsageMeteringRecord[]),
        gatewayApi.listRequestTraces(token, activeTenantId, 100).catch(() => [] as RequestTraceRecord[]),
      ]);
      setProjects(pList);
      setApps(aList);
      setApiKeys(kList);
      setProviders(provList);
      setProviderPresets(presetList);
      setUsageRecords(usageList);
      setRequestTraces(traceList);

      if (!wizardInitialized) {
        setWizardOpen(aList.length === 0);
        if (aList.length > 0 && !expandedAppId) {
          setExpandedAppId(aList[0].applicationId);
        }
        setWizardInitialized(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load applications.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setWizardInitialized(false);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  // Sub-second real-time Firestore push for per-platform live requests, tokens, cost & active models
  useEffect(() => {
    if (!activeTenantId) return;
    const unsubscribe = subscribeTenantRealtimeTelemetry(activeTenantId, {
      usageLimit: 500,
      requestsLimit: 250,
      onUsage: (items) => setUsageRecords(items),
      onRequests: (items) => setRequestTraces(items),
      onApplications: (items) => setApps(items),
      onProjects: (items) => setProjects(items),
      onApiKeys: (items) => setApiKeys(items),
      onProviders: (items) => setProviders(items),
    });
    return () => unsubscribe();
  }, [activeTenantId]);

  function copyValue(id: string, value: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  }

  function downloadEnvFile(appSlug: string, envContent: string) {
    if (typeof window === "undefined") return;
    const blob = new Blob([envContent + "\n"], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `.env.${appSlug || "routellm"}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const multiAppDefaults = useMemo(
    () => resolveMultiAppSetupDefaults(selectedTemplateIds),
    [selectedTemplateIds]
  );

  function applySelectedTemplates(nextIds: string[]) {
    const safeIds = nextIds.length > 0 ? nextIds : [APP_SETUP_TEMPLATES[0].id];
    const resolved = resolveMultiAppSetupDefaults(safeIds);
    setSelectedTemplateIds(safeIds);
    setRoutingProfile(resolved.recommendedProfile);
    setActiveCodeTab(resolved.recommendedStack);
    setRateLimitRpm(String(resolved.recommendedRpm));
    setBudget(String(resolved.recommendedBudgetUsd));
  }

  function toggleTemplateType(templateId: string) {
    const exists = selectedTemplateIds.includes(templateId);
    if (exists) {
      // Keep at least one application type selected
      if (selectedTemplateIds.length === 1) return;
      applySelectedTemplates(selectedTemplateIds.filter((id) => id !== templateId));
    } else {
      applySelectedTemplates([...selectedTemplateIds, templateId]);
    }
  }

  function defaultBaseUrlFor(provider: ServingProvider): string {
    const preset = providerPresets.find((p) => p.servingProvider === provider);
    if (preset?.defaultBaseUrl) return preset.defaultBaseUrl;
    const fallbacks: Partial<Record<ServingProvider, string>> = {
      openai: "https://api.openai.com/v1",
      anthropic: "https://api.anthropic.com/v1",
      gemini: "https://generativelanguage.googleapis.com/v1beta",
      deepseek: "https://api.deepseek.com/v1",
      xai: "https://api.x.ai/v1",
      groq: "https://api.groq.com/openai/v1",
      together: "https://api.together.xyz/v1",
      fireworks: "https://api.fireworks.ai/inference/v1",
      moonshot: "https://api.moonshot.ai/v1",
      zhipu: "https://api.z.ai/api/paas/v4",
    };
    return fallbacks[provider] ?? "";
  }

  function handleSelectAppProvType(provider: ServingProvider) {
    setAppProvType(provider);
    setAppProvUrl(defaultBaseUrlFor(provider));
    const preset = providerPresets.find((p) => p.servingProvider === provider);
    if (preset) setAppProvVerifyOnCreate(!preset.isSelfHosted);
  }

  function addWizardProviderRow() {
    const used = new Set(wizardProviders.map((r) => r.servingProvider));
    const nextProv: ServingProvider = !used.has("anthropic")
      ? "anthropic"
      : !used.has("gemini")
        ? "gemini"
        : !used.has("deepseek")
          ? "deepseek"
          : !used.has("xai")
            ? "xai"
            : "openai";
    setWizardProviders((prev) => [
      ...prev,
      {
        rowId: `wprov_${Date.now()}_${prev.length}`,
        servingProvider: nextProv,
        baseUrl: defaultBaseUrlFor(nextProv),
        apiKey: "",
        keyNote: null,
      },
    ]);
  }

  function updateWizardProviderRow(
    rowId: string,
    patch: Partial<{
      servingProvider: ServingProvider;
      baseUrl: string;
      apiKey: string;
      keyNote: string | null;
    }>
  ) {
    setWizardProviders((prev) =>
      prev.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row))
    );
  }

  function removeWizardProviderRow(rowId: string) {
    setWizardProviders((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.rowId !== rowId)));
  }

  async function handleAddDedicatedProviderForApp(e: React.FormEvent, app: ApplicationRecord) {
    e.preventDefault();
    if (!activeTenantId) return;
    setError(null);
    setFeedback(null);
    setSavingAppProvider(true);
    try {
      const token = await getIdToken();
      const sanitized = sanitizeProviderApiKey(appProvKey);
      const preset = providerPresets.find((p) => p.servingProvider === appProvType);
      const shouldVerify = appProvVerifyOnCreate && !preset?.isSelfHosted;
      const created = await gatewayApi.createProvider(token, activeTenantId, {
        name: `${app.name} — ${preset?.displayName ?? appProvType}`,
        servingProvider: appProvType,
        applicationId: app.applicationId,
        baseUrl: appProvUrl.trim() || preset?.defaultBaseUrl || undefined,
        apiKey: sanitized.cleaned || undefined,
        priority: 100,
        verifyOnCreate: shouldVerify,
      });

      let healthStatus = created.healthStatus;
      let latencyMs = created.lastLatencyMs ?? 0;
      let discovered = created.discoveredModelsCount ?? 0;
      if (!shouldVerify || healthStatus === "unverified") {
        const testRes = await gatewayApi.testProvider(token, activeTenantId, created.connectionId);
        healthStatus = testRes.status;
        latencyMs = testRes.latencyMs ?? 0;
      }
      if (healthStatus === "healthy" && discovered === 0) {
        try {
          const disc = await gatewayApi.discoverProviderModels(
            token,
            activeTenantId,
            created.connectionId
          );
          discovered = disc.discoveredCount;
        } catch {
          // healthy even if model listing differs
        }
      }

      setAppProvKey("");
      setAppProvKeyNote(null);
      setAddProviderForAppId(null);
      setFeedback(
        healthStatus === "healthy"
          ? `Connected ${preset?.displayName ?? appProvType} exclusively to "${app.name}" (${Math.round(latencyMs)} ms · ${discovered} models discovered).`
          : `Saved ${preset?.displayName ?? appProvType} for "${app.name}" (status: ${healthStatus}).`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to connect dedicated provider key.");
    } finally {
      setSavingAppProvider(false);
    }
  }

  async function handleAssignExistingProviderToApp(
    connectionId: string,
    connName: string,
    app: ApplicationRecord
  ) {
    if (!activeTenantId) return;
    setBusyProviderId(connectionId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      await gatewayApi.updateProvider(token, activeTenantId, connectionId, {
        applicationId: app.applicationId,
      });
      setFeedback(
        `Assigned "${connName}" exclusively to "${app.name}". Other applications can no longer access this key.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign provider key.");
    } finally {
      setBusyProviderId(null);
    }
  }

  async function handleDeleteAppProvider(connectionId: string, connName: string) {
    if (!activeTenantId) return;
    setBusyProviderId(connectionId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      await gatewayApi.deleteProvider(token, activeTenantId, connectionId);
      setFeedback(`Removed dedicated provider key "${connName}" and purged its secret.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove provider key.");
    } finally {
      setBusyProviderId(null);
    }
  }

  async function handleTestAppProvider(connectionId: string) {
    if (!activeTenantId) return;
    setBusyProviderId(connectionId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.testProvider(token, activeTenantId, connectionId);
      setFeedback(
        res.status === "healthy"
          ? `Dedicated provider key verified healthy (${res.latencyMs ?? 0} ms · ${res.modelsAccessible ?? 0} models accessible).`
          : `Health check status: ${res.status} — ${res.errorMessage ?? "verify API key."}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to test provider key.");
    } finally {
      setBusyProviderId(null);
    }
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !projectName.trim()) return;
    setError(null);
    try {
      const token = await getIdToken();
      const created = await gatewayApi.createProject(token, activeTenantId, {
        name: projectName.trim(),
        description: "",
        environment: projectEnv,
      });
      setProjectName("");
      setSelectedProjectId(created.projectId);
      setShowInlineProjectForm(false);
      setFeedback(`Project "${created.name}" created.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project.");
    }
  }

  async function handleWizardProvision(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !appName.trim()) return;
    setError(null);
    setFeedback(null);
    setProvisioning(true);
    try {
      const token = await getIdToken();
      const createdApp = await gatewayApi.createApplication(token, activeTenantId, {
        name: appName.trim(),
        description: formatAppDescriptionWithTypes(selectedTemplateIds, appDescription),
        projectId: selectedProjectId || undefined,
        defaultRoutingProfile: routingProfile,
        monthlyBudgetUsd: budget ? Number(budget) : undefined,
      });

      // Connect each dedicated AI provider API key strictly bound to THIS new application
      const configuredRows = wizardProviders.filter((r) => r.apiKey.trim().length > 0);
      let connectedProvidersCount = 0;
      let totalDiscoveredModels = 0;
      const providerErrors: string[] = [];
      if (canWriteProviders && configuredRows.length > 0) {
        for (const row of configuredRows) {
          const preset = providerPresets.find((p) => p.servingProvider === row.servingProvider);
          const sanitized = sanitizeProviderApiKey(row.apiKey);
          const shouldVerify = wizardVerifyKeys && !preset?.isSelfHosted;
          try {
            const createdConn = await gatewayApi.createProvider(token, activeTenantId, {
              name: `${createdApp.name} — ${preset?.displayName ?? row.servingProvider}`,
              servingProvider: row.servingProvider,
              applicationId: createdApp.applicationId,
              baseUrl: row.baseUrl.trim() || preset?.defaultBaseUrl || undefined,
              apiKey: sanitized.cleaned,
              priority: 100,
              verifyOnCreate: shouldVerify,
            });
            connectedProvidersCount += 1;
            let discCount = createdConn.discoveredModelsCount ?? 0;
            if (createdConn.healthStatus === "healthy" && discCount === 0) {
              try {
                const disc = await gatewayApi.discoverProviderModels(
                  token,
                  activeTenantId,
                  createdConn.connectionId
                );
                discCount = disc.discoveredCount;
              } catch {
                // healthy even if model listing differs
              }
            }
            totalDiscoveredModels += discCount;
          } catch (provErr) {
            providerErrors.push(
              `${preset?.displayName ?? row.servingProvider}: ${
                provErr instanceof Error ? provErr.message : "failed to connect"
              }`
            );
          }
        }
      }

      let issuedSecret: string | null = null;
      if (autoIssueKey && canWriteKeys) {
        const expDays: 1 | 30 | 90 | null =
          keyExpiration === "1"
            ? 1
            : keyExpiration === "30"
              ? 30
              : keyExpiration === "90"
                ? 90
                : null;
        const keyRes = await gatewayApi.createApiKey(token, activeTenantId, {
          label: `${createdApp.name} Virtual Key`,
          applicationIds: [createdApp.applicationId],
          projectIds: selectedProjectId ? [selectedProjectId] : [],
          allowedProviders,
          rateLimitRpm: rateLimitRpm ? Number(rateLimitRpm) : undefined,
          budgetLimitUsd: budget ? Number(budget) : undefined,
          expiresInDays: expDays,
        });
        issuedSecret = keyRes.secretKey;
        setMintedSecretsByApp((prev) => ({
          ...prev,
          [createdApp.applicationId]: keyRes.secretKey,
        }));
      }

      setAppName("");
      setAppDescription("");
      setWizardProviders([
        {
          rowId: `wprov_${Date.now()}`,
          servingProvider: "openai",
          baseUrl: defaultBaseUrlFor("openai") || "https://api.openai.com/v1",
          apiKey: "",
          keyNote: null,
        },
      ]);
      setExpandedAppId(createdApp.applicationId);
      setWizardOpen(false);
      if (providerErrors.length > 0) {
        setError(
          `Application "${createdApp.name}" was created, but some provider keys failed verification: ${providerErrors.join(" | ")}. Add or fix them inside the application's Studio below.`
        );
      }
      setFeedback(
        issuedSecret
          ? `Application "${createdApp.name}" registered with ${connectedProvidersCount} dedicated AI provider key${connectedProvidersCount === 1 ? "" : "s"} (${totalDiscoveredModels} models) and scoped virtual API key minted!`
          : `Application "${createdApp.name}" registered with ${connectedProvidersCount} dedicated AI provider key${connectedProvidersCount === 1 ? "" : "s"}.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to setup application.");
    } finally {
      setProvisioning(false);
    }
  }

  async function handleMintKeyForApp(app: ApplicationRecord) {
    if (!activeTenantId) return;
    setMintingAppId(app.applicationId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const expDays: 1 | 30 | 90 | null =
        keyExpiration === "1"
          ? 1
          : keyExpiration === "30"
            ? 30
            : keyExpiration === "90"
              ? 90
              : null;
      const keyRes = await gatewayApi.createApiKey(token, activeTenantId, {
        label: `${app.name} Virtual Key`,
        applicationIds: [app.applicationId],
        projectIds: app.projectId ? [app.projectId] : [],
        allowedProviders: [],
        rateLimitRpm: 120,
        budgetLimitUsd: app.monthlyBudgetUsd ?? undefined,
        expiresInDays: expDays,
      });
      setMintedSecretsByApp((prev) => ({
        ...prev,
        [app.applicationId]: keyRes.secretKey,
      }));
      setExpandedAppId(app.applicationId);
      setFeedback(
        `Minted new scoped virtual API key (${keyRes.metadata.keyPrefix}_••••) for "${app.name}". Save it now — it is shown once.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to mint virtual API key.");
    } finally {
      setMintingAppId(null);
    }
  }

  function startEditApp(app: ApplicationRecord) {
    const parsed = parseApplicationTypesFromDescription(app.description);
    setEditingAppId(app.applicationId);
    setEditName(app.name);
    setEditDescription(parsed.note);
    setEditTemplateIds(parsed.templateIds);
    setEditProfile((app.defaultRoutingProfile as RoutingProfile) || "balanced");
    setEditBudget(app.monthlyBudgetUsd != null ? String(app.monthlyBudgetUsd) : "");
  }

  async function handleSaveEditApp(appId: string) {
    if (!activeTenantId || !editName.trim()) return;
    setSavingEditAppId(appId);
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      const serializedDescription =
        editTemplateIds.length > 0
          ? formatAppDescriptionWithTypes(editTemplateIds, editDescription)
          : editDescription.trim();
      await gatewayApi.updateApplication(token, activeTenantId, appId, {
        name: editName.trim(),
        description: serializedDescription,
        defaultRoutingProfile: editProfile,
        monthlyBudgetUsd: editBudget !== "" ? Number(editBudget) : undefined,
      });
      setEditingAppId(null);
      setFeedback(`Updated platform "${editName.trim()}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update platform.");
    } finally {
      setSavingEditAppId(null);
    }
  }

  async function handleToggleAppStatus(app: ApplicationRecord) {
    if (!activeTenantId) return;
    setTogglingStatusAppId(app.applicationId);
    setError(null);
    setFeedback(null);
    const nextStatus = app.status === "active" ? "paused" : "active";
    try {
      const token = await getIdToken();
      await gatewayApi.updateApplication(token, activeTenantId, app.applicationId, {
        status: nextStatus,
      });
      setFeedback(
        nextStatus === "active"
          ? `Platform "${app.name}" connected and enabled for gateway traffic.`
          : `Platform "${app.name}" paused / disconnected from active routing.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change platform status.");
    } finally {
      setTogglingStatusAppId(null);
    }
  }

  async function handleRevokeKey(keyId: string) {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.revokeApiKey(token, activeTenantId, keyId);
      setFeedback("Virtual API key revoked.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke API key.");
    }
  }

  async function handleDeleteApp(appId: string) {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.deleteApplication(token, activeTenantId, appId);
      if (expandedAppId === appId) setExpandedAppId(null);
      setConfirmDeleteAppId(null);
      setFeedback("Connected platform removed from Firestore.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete application.");
    }
  }

  async function handleVerifyConnection(app: ApplicationRecord) {
    if (!activeTenantId) return;
    setVerifyingAppId(app.applicationId);
    setError(null);

    const mintedKey = mintedSecretsByApp[app.applicationId];
    const started = performance.now();

    try {
      let keyId: string | undefined;
      let tenantId: string | undefined;
      let keyVerified = false;

      if (mintedKey) {
        const introspect = await gatewayApi.introspectVirtualKey(mintedKey);
        keyVerified = true;
        keyId = introspect.keyId;
        tenantId = introspect.tenantId;

        const chatRes = await gatewayApi.invokeChatWithVirtualKey(mintedKey, {
          model: "auto",
          routing_profile: (app.defaultRoutingProfile as RoutingProfile) || "balanced",
          messages: [
            {
              role: "user",
              content: `Reply in 6 words or fewer confirming "${app.name}" is live on RouteLLM Gateway.`,
            },
          ],
        });

        setVerifyResults((prev) => ({
          ...prev,
          [app.applicationId]: {
            keyVerified,
            keyId,
            tenantId,
            model: chatRes.model,
            provider: chatRes.routellm?.serving_provider,
            latencyMs: Math.round(chatRes.routellm?.latency_ms ?? performance.now() - started),
            tokens: chatRes.usage?.total_tokens,
            replyPreview: chatRes.choices?.[0]?.message?.content?.slice(0, 180) ?? "OK",
          },
        }));
      } else {
        const token = await getIdToken();
        const chatRes = await gatewayApi.invokeChatCompletion(token, activeTenantId, {
          model: "auto",
          application_id: app.applicationId,
          routing_profile: (app.defaultRoutingProfile as RoutingProfile) || "balanced",
          messages: [
            {
              role: "user",
              content: `Reply in 6 words or fewer confirming "${app.name}" is ready on RouteLLM Gateway.`,
            },
          ],
        });
        setVerifyResults((prev) => ({
          ...prev,
          [app.applicationId]: {
            keyVerified: false,
            tenantId: activeTenantId,
            model: chatRes.model,
            provider: chatRes.routellm?.serving_provider,
            latencyMs: Math.round(chatRes.routellm?.latency_ms ?? performance.now() - started),
            tokens: chatRes.usage?.total_tokens,
            replyPreview: chatRes.choices?.[0]?.message?.content?.slice(0, 180) ?? "OK",
          },
        }));
      }
    } catch (err) {
      setVerifyResults((prev) => ({
        ...prev,
        [app.applicationId]: {
          keyVerified: Boolean(mintedKey),
          error:
            err instanceof Error
              ? err.message
              : "Gateway test failed. Verify you have a healthy provider with discovered models.",
        },
      }));
    } finally {
      setVerifyingAppId(null);
    }
  }

  function keysForApp(appId: string) {
    const appObj = apps.find((a) => a.applicationId === appId);
    if (!appObj) {
      return apiKeys.filter(
        (k) => Array.isArray(k.applicationIds) && k.applicationIds.includes(appId)
      );
    }
    return getKeysForApplication(appObj, apiKeys, apps);
  }

  const platformStatsById = useMemo(
    () => computePlatformAnalytics(apps, usageRecords, requestTraces, apiKeys),
    [apps, usageRecords, requestTraces, apiKeys]
  );

  const tracesByAppId = useMemo(() => {
    const map = new Map<string, RequestTraceRecord[]>();
    for (const tr of requestTraces) {
      const resolvedAppId = resolveRecordAppScopeId(tr, apps, apiKeys);
      if (!apps.some((a) => a.applicationId === resolvedAppId)) continue;
      const arr = map.get(resolvedAppId) ?? [];
      arr.push(tr);
      map.set(resolvedAppId, arr);
    }
    return map;
  }, [requestTraces, apps, apiKeys]);

  const filteredApps = useMemo(() => {
    const q = platformSearch.trim().toLowerCase();
    return apps.filter((a) => {
      if (filterProjectId && a.projectId !== filterProjectId) return false;
      if (platformStatusFilter !== "all" && a.status !== platformStatusFilter) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.applicationId.toLowerCase().includes(q) ||
        (a.description || "").toLowerCase().includes(q) ||
        a.defaultRoutingProfile.toLowerCase().includes(q)
      );
    });
  }, [apps, platformSearch, platformStatusFilter, filterProjectId]);

  function openProjectInspector(project: ProjectRecord) {
    setDeepDive(
      buildProjectDeepDive({
        project,
        applications: apps,
        usage: usageRecords,
        requestTraces,
        apiKeys,
        onSelectAppScope: (appId) => {
          setExpandedAppId(appId);
          setFilterProjectId(project.projectId);
          setDeepDive(null);
        },
        onSelectProjectApps: () => {
          setFilterProjectId(project.projectId);
          setDeepDive(null);
        },
        onNavigate: (sec) => {
          onNavigate?.(sec);
          setDeepDive(null);
        },
      })
    );
  }

  const activeKeysCount = apiKeys.filter((k) => k.status === "active").length;
  const connectedPlatformsCount = apps.filter((a) => a.status === "active").length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.16em] text-indigo-600 dark:text-cyan-400 font-semibold">
            <Rocket className="w-3.5 h-3.5" />
            60-Second Application Onboarding
          </div>
          <h1 className="font-display text-3xl font-bold text-slate-950 dark:text-white mt-1">
            Connected Platforms &amp; Integration Studio
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
            Register and manage unlimited external websites, SaaS products, Copilots, and internal
            tools. Assign scoped virtual API keys with custom expiration, toggle connect/disconnect,
            and monitor per-platform request volume, tokens, active models, and cost in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => copyValue("gateway-base", `${GATEWAY_URL}/v1`)}
            className="px-3 py-2 rounded-xl bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-[11px] font-mono text-indigo-700 dark:text-cyan-300 inline-flex items-center gap-1.5 shadow-sm dark:shadow-none"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span className="truncate max-w-[200px]">
              {GATEWAY_URL.replace(/^https?:\/\//, "")}/v1
            </span>
            {copiedId === "gateway-base" ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>

          {canWriteApps && (
            <button
              type="button"
              onClick={() => setWizardOpen((v) => !v)}
              className="keep-white px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-cyan-500 hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-lg shadow-indigo-500/20 transition"
            >
              <Wand2 className="w-3.5 h-3.5" />
              {wizardOpen ? "Hide Setup Wizard" : "Setup New Application"}
            </button>
          )}
        </div>
      </div>

      {/* Live Readiness Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="future-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-xl border flex items-center justify-center ${dedicatedHealthyProviders.length > 0
                ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30 text-emerald-600 dark:text-emerald-300"
                : "bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-400/30 text-amber-600 dark:text-amber-300"
                }`}
            >
              <Plug className="w-4 h-4" />
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-900 dark:text-white">
                1. Dedicated App AI Keys
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {dedicatedHealthyProviders.length > 0
                  ? `${dedicatedHealthyProviders.length} isolated key${dedicatedHealthyProviders.length === 1 ? "" : "s"} across ${appsWithOwnProvidersCount}/${apps.length || 1} app${apps.length === 1 ? "" : "s"}`
                  : "Each app uses its own AI keys (never shared)"}
              </p>
            </div>
          </div>
          {dedicatedHealthyProviders.length > 0 ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          ) : (
            <button
              type="button"
              onClick={() => onNavigate?.("providers")}
              className="text-[11px] font-semibold text-indigo-600 dark:text-cyan-300 hover:underline shrink-0"
            >
              Manage →
            </button>
          )}
        </div>

        <div className="future-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-xl border flex items-center justify-center ${apps.length > 0
                ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30 text-emerald-600 dark:text-emerald-300"
                : "bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-400/30 text-indigo-600 dark:text-indigo-300"
                }`}
            >
              <Box className="w-4 h-4" />
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-900 dark:text-white">
                2. Registered Apps
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {apps.length} app{apps.length === 1 ? "" : "s"} · {projects.length} project
                {projects.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>
          {apps.length > 0 && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
        </div>

        <div className="future-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-xl border flex items-center justify-center ${activeKeysCount > 0
                ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30 text-emerald-600 dark:text-emerald-300"
                : "bg-cyan-50 dark:bg-cyan-500/15 border-cyan-200 dark:border-cyan-400/30 text-cyan-600 dark:text-cyan-300"
                }`}
            >
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-900 dark:text-white">
                3. Virtual API Keys
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeKeysCount} active <code className="font-mono">rllm_live_*</code> key
                {activeKeysCount === 1 ? "" : "s"}
              </p>
            </div>
          </div>
          {activeKeysCount > 0 && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Guided 3-Step Application Setup Wizard */}
      {canWriteApps && wizardOpen && (
        <div className="future-glass rounded-2xl p-5 sm:p-6 space-y-6 border border-indigo-200/80 dark:border-cyan-400/20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-white/[0.08]">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
                Guided Application Setup Wizard
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Select all application types that apply to your workload, name your application, and
                we will register it + mint a scoped virtual key + generate ready-to-paste code in
                one click.
              </p>
            </div>
          </div>

          {/* Step 1: Pick All Application Types That Apply */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center">
                  1
                </span>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Choose Your Application Types
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-cyan-500/15 border border-indigo-200 dark:border-cyan-400/30 text-[11px] font-medium text-indigo-700 dark:text-cyan-300">
                  Select all that apply · {selectedTemplateIds.length} selected
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() =>
                    applySelectedTemplates(APP_SETUP_TEMPLATES.map((t) => t.id))
                  }
                  className="text-indigo-600 dark:text-cyan-300 hover:underline font-medium"
                >
                  Select All
                </button>
                {selectedTemplateIds.length > 1 && (
                  <>
                    <span className="text-slate-400">·</span>
                    <button
                      type="button"
                      onClick={() => applySelectedTemplates([APP_SETUP_TEMPLATES[0].id])}
                      className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:underline"
                    >
                      Reset
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {APP_SETUP_TEMPLATES.map((tpl) => {
                const selected = selectedTemplateIds.includes(tpl.id);
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleTemplateType(tpl.id)}
                    className={`relative text-left p-3.5 rounded-xl border transition ${selected
                      ? "bg-indigo-50 dark:bg-cyan-500/15 border-indigo-500 dark:border-cyan-400/70 shadow-sm ring-1 ring-indigo-500/30 dark:ring-cyan-400/30"
                      : "bg-white/70 dark:bg-obsidian-950/70 border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-slate-600"
                      }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white leading-snug">
                        {tpl.label}
                      </p>
                      <span
                        className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 mt-0.5 transition ${selected
                          ? "keep-white bg-indigo-600 dark:bg-cyan-500 border-indigo-600 dark:border-cyan-400 text-white"
                          : "border-slate-300 dark:border-slate-600 bg-white/80 dark:bg-obsidian-900"
                          }`}
                      >
                        {selected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {tpl.tagline}
                    </p>
                    <span className="inline-block mt-2 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-[10px] font-mono text-indigo-700 dark:text-cyan-300">
                      {tpl.defaultProfile}
                    </span>
                  </button>
                );
              })}
            </div>
            {selectedTemplateIds.length > 1 && (
              <div className="px-3.5 py-2 rounded-xl bg-indigo-50/70 dark:bg-cyan-500/10 border border-indigo-200/80 dark:border-cyan-400/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-indigo-900 dark:text-cyan-200 font-medium">
                  Multi-type workload: {multiAppDefaults.typeLabels.join(" + ")}
                </span>
                <span className="font-mono text-[11px] text-indigo-700 dark:text-cyan-300">
                  Auto-sized → profile: {multiAppDefaults.recommendedProfile} ·{" "}
                  {multiAppDefaults.recommendedRpm} RPM · ${multiAppDefaults.recommendedBudgetUsd}/mo
                </span>
              </div>
            )}
          </div>

          {/* Step 2: Dedicated Per-Application AI Provider API Keys (Strictly Isolated — Never Shared) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center">
                  2
                </span>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  This Application&apos;s Own AI Provider API Keys (Strictly Isolated · Never Shared)
                </h3>
              </div>
              {canWriteProviders && (
                <button
                  type="button"
                  onClick={addWizardProviderRow}
                  className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-cyan-500/15 dark:hover:bg-cyan-500/25 border border-indigo-200 dark:border-cyan-400/30 text-[11px] font-semibold text-indigo-700 dark:text-cyan-200 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Another Provider (Claude, Gemini, Grok...)
                </button>
              )}
            </div>

            <div className="p-4 rounded-xl bg-indigo-50/50 dark:bg-indigo-500/10 border border-indigo-200/80 dark:border-indigo-400/25 space-y-3">
              <div className="flex items-start gap-2 text-xs text-indigo-950 dark:text-indigo-200">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-indigo-600 dark:text-cyan-400" />
                <div>
                  <p className="font-semibold">
                    Every application uses strictly its own AI API keys (OpenAI, Claude, Gemini, DeepSeek, xAI...)
                  </p>
                  <p className="text-[11px] opacity-85 mt-0.5">
                    Keys entered here are stored encrypted in Secret Manager and bound exclusively to
                    this application. Other applications in your workspace can never use or share
                    these keys.
                  </p>
                </div>
              </div>

              {canWriteProviders ? (
                <div className="space-y-2.5">
                  {wizardProviders.map((row, idx) => {
                    const rowPreset =
                      providerPresets.find((p) => p.servingProvider === row.servingProvider) ?? null;
                    const rowUrlWarn = detectProviderUrlMismatch(row.baseUrl, rowPreset);
                    return (
                      <div
                        key={row.rowId}
                        className="p-3 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 space-y-2"
                      >
                        <div className="grid sm:grid-cols-12 gap-2.5 items-end">
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                              AI Provider #{idx + 1}
                            </label>
                            <select
                              value={row.servingProvider}
                              onChange={(e) => {
                                const prov = e.target.value as ServingProvider;
                                updateWizardProviderRow(row.rowId, {
                                  servingProvider: prov,
                                  baseUrl: defaultBaseUrlFor(prov),
                                });
                              }}
                              className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-obsidian-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                            >
                              {(providerPresets.length > 0
                                ? providerPresets
                                : [
                                    { servingProvider: "openai" as ServingProvider, displayName: "OpenAI" },
                                    { servingProvider: "anthropic" as ServingProvider, displayName: "Anthropic Claude" },
                                    { servingProvider: "gemini" as ServingProvider, displayName: "Google Gemini" },
                                    { servingProvider: "deepseek" as ServingProvider, displayName: "DeepSeek" },
                                    { servingProvider: "xai" as ServingProvider, displayName: "xAI (Grok)" },
                                  ]
                              ).map((p) => (
                                <option key={p.servingProvider} value={p.servingProvider}>
                                  {p.displayName}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-4">
                            <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Provider API URL (Keep Default)
                            </label>
                            <input
                              type="url"
                              value={row.baseUrl}
                              onChange={(e) =>
                                updateWizardProviderRow(row.rowId, { baseUrl: e.target.value })
                              }
                              placeholder="https://api.openai.com/v1"
                              className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-obsidian-900 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white"
                            />
                          </div>

                          <div className={wizardProviders.length > 1 ? "sm:col-span-4" : "sm:col-span-5"}>
                            <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                              App&apos;s {rowPreset?.displayName ?? row.servingProvider} API Key (BYOK)
                            </label>
                            <input
                              type="password"
                              value={row.apiKey}
                              onChange={(e) => {
                                const res = sanitizeProviderApiKey(e.target.value);
                                updateWizardProviderRow(row.rowId, {
                                  apiKey: res.cleaned,
                                  keyNote: res.wasSanitized ? (res.note ?? null) : null,
                                });
                              }}
                              placeholder="sk-... / sk-ant-... (paste raw key)"
                              className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-obsidian-900 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white"
                            />
                          </div>

                          {wizardProviders.length > 1 && (
                            <div className="sm:col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() => removeWizardProviderRow(row.rowId)}
                                title="Remove provider row"
                                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </div>

                        {row.keyNote && (
                          <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                            {row.keyNote}
                          </p>
                        )}
                        {rowUrlWarn && (
                          <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-200 flex items-center justify-between gap-2">
                            <span>{rowUrlWarn.message}</span>
                            <button
                              type="button"
                              onClick={() =>
                                updateWizardProviderRow(row.rowId, { baseUrl: rowUrlWarn.expectedUrl })
                              }
                              className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold shrink-0"
                            >
                              Reset URL
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={wizardVerifyKeys}
                        onChange={(e) => setWizardVerifyKeys(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>Pre-flight verify each API key live before saving (blocks 401 keys)</span>
                    </label>
                    <span className="text-slate-500 dark:text-slate-400">
                      You can also add or rotate this app&apos;s AI keys anytime inside its Studio card.
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Ask a workspace admin with provider permissions to attach this application&apos;s
                  dedicated OpenAI / Claude / Gemini keys.
                </p>
              )}
            </div>
          </div>

          {/* Step 3: Name App, Policies & Provision */}
          <form onSubmit={handleWizardProvision} className="space-y-4">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center">
                3
              </span>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Configure Application & Generate Virtual Key
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                Quick fill:
              </span>
              {CHANCETEK_SUGGESTED_APPS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAppName(preset)}
                  className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-obsidian-950 dark:hover:bg-obsidian-800 border border-slate-200 dark:border-slate-700/80 text-[11px] text-slate-700 dark:text-slate-300 transition"
                >
                  + {preset}
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Application Name / Domain *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  placeholder="e.g. my-saas.com or Support Copilot"
                  className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    Project (Optional)
                  </label>
                  {canWriteProjects && (
                    <button
                      type="button"
                      onClick={() => setShowInlineProjectForm((v) => !v)}
                      className="text-[10.5px] font-semibold text-indigo-600 dark:text-cyan-300 hover:underline"
                    >
                      + New Project
                    </button>
                  )}
                </div>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Standalone (No Project)</option>
                  {projects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.name} ({p.environment})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default Routing Profile
                </label>
                <select
                  value={routingProfile}
                  onChange={(e) => setRoutingProfile(e.target.value as RoutingProfile)}
                  className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                >
                  {ROUTING_PROFILES.map((rp) => (
                    <option key={rp.value} value={rp.value}>
                      {rp.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Budget ($/mo)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="100"
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Rate (RPM)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={rateLimitRpm}
                    onChange={(e) => setRateLimitRpm(e.target.value)}
                    placeholder="120"
                    className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            </div>

            {showInlineProjectForm && canWriteProjects && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <FolderKanban className="w-4 h-4 text-indigo-500 shrink-0" />
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="New project name (e.g. Customer Web Suite)"
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
                <select
                  value={projectEnv}
                  onChange={(e) =>
                    setProjectEnv(e.target.value as "production" | "staging" | "development")
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                >
                  <option value="production">production</option>
                  <option value="staging">staging</option>
                  <option value="development">development</option>
                </select>
                <button
                  type="button"
                  onClick={(e) => void handleCreateProject(e)}
                  className="keep-white px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                >
                  Save Project
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-white/[0.08]">
              {canWriteKeys ? (
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoIssueKey}
                      onChange={(e) => setAutoIssueKey(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>
                      Auto-mint scoped <code className="font-mono">rllm_live_*</code> key &amp;{" "}
                      <code className="font-mono">.env.local</code>
                    </span>
                  </label>
                  {autoIssueKey && (
                    <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Expiry:</span>
                      <select
                        value={keyExpiration}
                        onChange={(e) =>
                          setKeyExpiration(e.target.value as "1" | "30" | "90" | "never")
                        }
                        className="px-2 py-1 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="1">1 Day</option>
                        <option value="30">30 Days</option>
                        <option value="90">90 Days</option>
                        <option value="never">Never</option>
                      </select>
                    </div>
                  )}
                </div>
              ) : (
                <span className="text-xs text-slate-500">
                  Your role can register apps (ask an admin for API key permissions).
                </span>
              )}

              <button
                type="submit"
                disabled={provisioning}
                className="keep-white px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-cyan-500 hover:brightness-110 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/20 disabled:opacity-60 transition"
              >
                {provisioning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Rocket className="w-4 h-4" />
                )}
                {autoIssueKey && canWriteKeys
                  ? "Create App & Generate Integration Kit"
                  : "Register Application"}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Registered Connected Platforms & Per-Platform Integration Studio */}
      <div className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Box className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              Connected Platforms ({filteredApps.length} of {apps.length} ·{" "}
              {connectedPlatformsCount} active)
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {filterProjectId && (
              <button
                type="button"
                onClick={() => setFilterProjectId("")}
                className="px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-400/35 text-xs font-medium text-indigo-700 dark:text-indigo-200 inline-flex items-center gap-1.5"
              >
                <FolderKanban className="w-3.5 h-3.5" />
                Project: {projects.find((p) => p.projectId === filterProjectId)?.name ?? filterProjectId}
                <span className="font-bold">×</span>
              </button>
            )}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={platformSearch}
                onChange={(e) => setPlatformSearch(e.target.value)}
                placeholder="Search platform name or ID..."
                className="pl-9 pr-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
            </div>
            {(["all", "active", "paused"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setPlatformStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize border transition ${platformStatusFilter === st
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white dark:bg-obsidian-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
              >
                {st === "active" ? "Connected" : st === "paused" ? "Paused" : "All"}
              </button>
            ))}
          </div>
        </div>

        {loading && apps.length === 0 ? (
          <div className="future-card rounded-2xl p-6 text-sm text-slate-500 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading your connected platforms from Firestore...
          </div>
        ) : filteredApps.length === 0 ? (
          <div className="future-card rounded-2xl p-6 text-center space-y-2">
            <p className="text-base font-semibold text-slate-900 dark:text-white">
              {apps.length === 0
                ? "No external platforms connected yet"
                : "No platforms match the current search filter"}
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {apps.length === 0
                ? "Use the 3-step Guided Application Setup Wizard above to register your first platform and generate a working .env + SDK kit in under 60 seconds."
                : "Clear your search or status filter to view all connected platforms."}
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            {filteredApps.map((app) => {
              const isExpanded = expandedAppId === app.applicationId;
              const isEditing = editingAppId === app.applicationId;
              const appScopedKeys = keysForApp(app.applicationId);
              const activeScopedCount = appScopedKeys.filter((k) => k.status === "active").length;
              const appProviders = providers.filter((p) => p.applicationId === app.applicationId);
              const healthyAppProviders = appProviders.filter(
                (p) => p.enabled && p.healthStatus !== "unhealthy"
              );
              const mintedSecret = mintedSecretsByApp[app.applicationId] ?? null;
              const showSecret = Boolean(revealSecretByApp[app.applicationId]);
              const projectObj = projects.find((p) => p.projectId === app.projectId);
              const verify = verifyResults[app.applicationId];
              const stats = platformStatsById.get(app.applicationId);
              const appTraces = tracesByAppId.get(app.applicationId) ?? [];

              const parsedAppMeta = parseApplicationTypesFromDescription(app.description);
              const kit = buildAppIntegrationKit({
                gatewayUrl: GATEWAY_URL,
                appName: app.name,
                applicationId: app.applicationId,
                apiKey: mintedSecret,
                routingProfile: app.defaultRoutingProfile,
                applicationTypes: parsedAppMeta.labels,
              });

              const activeSnippet = kit.snippets[activeCodeTab];

              return (
                <div
                  key={app.applicationId}
                  className={`future-card rounded-2xl overflow-hidden border transition ${isExpanded
                    ? "border-blue-500/70 dark:border-cyan-400/40"
                    : "border-slate-200 dark:border-white/[0.08]"
                    }`}
                >
                  {/* Card Summary Header */}
                  <div className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setExpandedAppId(isExpanded ? null : app.applicationId)}
                        className="text-left flex-1 space-y-1.5 group"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-lg font-semibold text-slate-950 dark:text-white group-hover:text-blue-600 dark:group-hover:text-cyan-300 transition">
                            {app.name}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full border text-xs font-mono font-semibold uppercase ${app.status === "active"
                              ? "bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30 text-emerald-700 dark:text-emerald-300"
                              : "bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-400/30 text-amber-700 dark:text-amber-300"
                              }`}
                          >
                            {app.status === "active" ? "connected" : "paused"}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-400/30 text-blue-700 dark:text-blue-300 text-xs font-mono">
                            profile: {app.defaultRoutingProfile}
                          </span>
                          {healthyAppProviders.length > 0 ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-400/35 text-indigo-700 dark:text-indigo-200 text-xs font-mono font-semibold inline-flex items-center gap-1">
                              <Plug className="w-3 h-3" />
                              {healthyAppProviders.length} own AI key
                              {healthyAppProviders.length === 1 ? "" : "s"} (
                              {Array.from(
                                new Set(healthyAppProviders.map((p) => p.servingProvider))
                              ).join(", ")}
                              )
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/40 text-amber-800 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              No own AI keys yet
                            </span>
                          )}
                          {projectObj && (
                            <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 text-xs font-mono">
                              {projectObj.name}
                            </span>
                          )}
                        </div>
                        {parsedAppMeta.labels.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {parsedAppMeta.labels.map((lbl) => (
                              <span
                                key={`${app.applicationId}-type-${lbl}`}
                                className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-cyan-500/12 border border-indigo-200/80 dark:border-cyan-400/25 text-[11px] font-medium text-indigo-700 dark:text-cyan-300"
                              >
                                {lbl}
                              </span>
                            ))}
                          </div>
                        )}
                        {parsedAppMeta.note && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1">
                            {parsedAppMeta.note}
                          </p>
                        )}
                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {app.applicationId}
                          {app.monthlyBudgetUsd != null ? ` · cap: $${app.monthlyBudgetUsd}/mo` : ""}
                          {` · ${activeScopedCount} active key${activeScopedCount === 1 ? "" : "s"}`}
                        </p>
                      </button>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canWriteApps && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                isEditing ? setEditingAppId(null) : startEditApp(app)
                              }
                              className="px-3 py-1.5 rounded-lg bg-white dark:bg-white/[0.05] hover:bg-slate-100 dark:hover:bg-white/[0.1] border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={togglingStatusAppId === app.applicationId}
                              onClick={() => void handleToggleAppStatus(app)}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${app.status === "active"
                                ? "bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300"
                                : "bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                                }`}
                            >
                              {app.status === "active" ? (
                                <>
                                  <PauseCircle className="w-3.5 h-3.5" /> Disconnect
                                </>
                              ) : (
                                <>
                                  <PlayCircle className="w-3.5 h-3.5" /> Reconnect
                                </>
                              )}
                            </button>
                          </>
                        )}

                        {canWriteKeys && (
                          <button
                            type="button"
                            disabled={mintingAppId === app.applicationId}
                            onClick={() => void handleMintKeyForApp(app)}
                            className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-500/15 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-400/30 text-blue-700 dark:text-blue-200 text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            {mintingAppId === app.applicationId ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <KeyRound className="w-3.5 h-3.5" />
                            )}
                            Mint Key
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setExpandedAppId(isExpanded ? null : app.applicationId)}
                          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] border border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <Code2 className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                          Studio &amp; Telemetry
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {canDeleteApps &&
                          (confirmDeleteAppId === app.applicationId ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleDeleteApp(app.applicationId)}
                                className="keep-white px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAppId(null)}
                                className="px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAppId(app.applicationId)}
                              title="Delete platform"
                              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ))}
                      </div>
                    </div>

                    {/* Per-Platform Live Metrics Strip (Section 9) */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.06] text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/70 dark:border-white/[0.05]">
                        <span className="block text-slate-500 dark:text-slate-400">Requests</span>
                        <span className="font-mono text-base font-bold text-slate-950 dark:text-white">
                          {(stats?.requests ?? 0).toLocaleString()}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/70 dark:border-white/[0.05]">
                        <span className="block text-slate-500 dark:text-slate-400">
                          Tokens (In / Out)
                        </span>
                        <span className="font-mono text-sm font-semibold text-slate-950 dark:text-white">
                          {(stats?.totalTokens ?? 0).toLocaleString()}
                          <span className="block text-[11px] font-normal text-slate-500">
                            {(stats?.inputTokens ?? 0).toLocaleString()} in ·{" "}
                            {(stats?.outputTokens ?? 0).toLocaleString()} out
                          </span>
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/70 dark:border-white/[0.05]">
                        <span className="block text-slate-500 dark:text-slate-400">Cost</span>
                        <span className="font-mono text-base font-bold text-slate-950 dark:text-white">
                          {formatUsdCost(stats?.costUsd)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/70 dark:border-white/[0.05]">
                        <span className="block text-slate-500 dark:text-slate-400">
                          Active Models
                        </span>
                        <span className="font-mono text-sm font-semibold text-blue-600 dark:text-cyan-400 truncate block">
                          {stats && stats.activeModels.length > 0
                            ? `${stats.activeModels.length} (${stats.activeModels[0]})`
                            : "None yet"}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-slate-200/70 dark:border-white/[0.05]">
                        <span className="block text-slate-500 dark:text-slate-400">
                          Last Activity
                        </span>
                        <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                          {stats?.lastActivityAt
                            ? new Date(stats.lastActivityAt).toLocaleString(undefined, {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                            : "No traffic yet"}
                        </span>
                      </div>
                    </div>

                    {/* Inline Edit Platform Panel */}
                    {isEditing && (
                      <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-semibold text-blue-950 dark:text-blue-200">
                            Edit Connected Platform Settings
                          </p>
                          <button
                            type="button"
                            onClick={() => setEditingAppId(null)}
                            className="text-xs text-slate-600 dark:text-slate-400 hover:underline"
                          >
                            Cancel
                          </button>
                        </div>
                        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Platform Name
                            </label>
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Routing Profile
                            </label>
                            <select
                              value={editProfile}
                              onChange={(e) => setEditProfile(e.target.value as RoutingProfile)}
                              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                            >
                              {ROUTING_PROFILES.map((rp) => (
                                <option key={rp.value} value={rp.value}>
                                  {rp.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Monthly Budget (USD)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={editBudget}
                              onChange={(e) => setEditBudget(e.target.value)}
                              placeholder="Optional"
                              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Description
                            </label>
                            <input
                              type="text"
                              value={editDescription}
                              onChange={(e) => setEditDescription(e.target.value)}
                              placeholder="Platform purpose or domain"
                              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Application Types (Select all that apply)
                          </label>
                          <div className="flex flex-wrap gap-1.5">
                            {APP_SETUP_TEMPLATES.map((tpl) => {
                              const checked = editTemplateIds.includes(tpl.id);
                              return (
                                <button
                                  key={`edit-type-${tpl.id}`}
                                  type="button"
                                  aria-pressed={checked}
                                  onClick={() =>
                                    setEditTemplateIds((prev) =>
                                      prev.includes(tpl.id)
                                        ? prev.filter((id) => id !== tpl.id)
                                        : [...prev, tpl.id]
                                    )
                                  }
                                  className={`px-2.5 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition ${checked
                                    ? "keep-white bg-indigo-600 dark:bg-cyan-600 text-white border-indigo-600 dark:border-cyan-500"
                                    : "bg-white dark:bg-obsidian-950 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-indigo-400"
                                    }`}
                                >
                                  {checked && <Check className="w-3 h-3 stroke-[3]" />}
                                  {tpl.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={savingEditAppId === app.applicationId}
                            onClick={() => void handleSaveEditApp(app.applicationId)}
                            className="keep-white px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            {savingEditAppId === app.applicationId && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            )}
                            Save Platform Changes
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Expanded Integration & Verification Studio */}
                  {isExpanded && (
                    <div className="px-4 sm:px-5 pb-5 pt-4 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-black/20 space-y-5">
                      {/* Dedicated Per-Application AI Provider Keys (Strict Isolation — Never Shared) */}
                      <div className="p-4 rounded-xl bg-white dark:bg-obsidian-950 border border-indigo-200/80 dark:border-indigo-500/30 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold text-slate-950 dark:text-white flex items-center gap-1.5">
                              <Plug className="w-4 h-4 text-indigo-600 dark:text-cyan-400" />
                              Dedicated AI Provider API Keys for {app.name} ({appProviders.length})
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              Strictly isolated to {app.name}. This application routes exclusively
                              through its own provider API keys (OpenAI, Claude, Gemini, DeepSeek,
                              xAI...) and never shares keys with other applications.
                            </p>
                          </div>
                          {canWriteProviders && (
                            <button
                              type="button"
                              onClick={() =>
                                setAddProviderForAppId(
                                  addProviderForAppId === app.applicationId
                                    ? null
                                    : app.applicationId
                                )
                              }
                              className="keep-white px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              {addProviderForAppId === app.applicationId
                                ? "Cancel"
                                : "Add AI Provider Key"}
                            </button>
                          )}
                        </div>

                        {appProviders.length === 0 ? (
                          <div className="p-3 rounded-lg bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                            <p className="font-medium">
                              No dedicated AI provider API keys are attached to {app.name} yet. Add
                              this app&apos;s own OpenAI, Anthropic Claude, Gemini, DeepSeek, or xAI
                              key to enable routing.
                            </p>
                            {canWriteProviders && unassignedProviders.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <span className="text-[11px] font-semibold">
                                  Or assign an existing unassigned workspace key exclusively to{" "}
                                  {app.name}:
                                </span>
                                {unassignedProviders.map((up) => (
                                  <button
                                    key={`assign-${app.applicationId}-${up.connectionId}`}
                                    type="button"
                                    disabled={busyProviderId === up.connectionId}
                                    onClick={() =>
                                      void handleAssignExistingProviderToApp(
                                        up.connectionId,
                                        up.name,
                                        app
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-md bg-white dark:bg-obsidian-950 hover:bg-indigo-50 dark:hover:bg-indigo-500/20 border border-amber-300 dark:border-amber-400/40 text-indigo-700 dark:text-cyan-300 text-[11px] font-semibold"
                                  >
                                    Assign {up.name} ({up.servingProvider} · {up.maskedKey})
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="grid sm:grid-cols-2 gap-2.5">
                            {appProviders.map((prov) => (
                              <div
                                key={prov.connectionId}
                                className="p-3 rounded-xl bg-slate-50 dark:bg-obsidian-900/70 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-slate-950 dark:text-white truncate">
                                      {prov.name}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-mono text-[10px] uppercase">
                                      {prov.servingProvider}
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] uppercase ${
                                        prov.healthStatus === "healthy"
                                          ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                          : prov.healthStatus === "unhealthy"
                                            ? "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                            : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                                      }`}
                                    >
                                      {prov.healthStatus}
                                    </span>
                                  </div>
                                  <p className="text-[11px] font-mono text-slate-500 truncate">
                                    key: {prov.maskedKey} · {prov.discoveredModelsCount} models
                                    {prov.lastLatencyMs != null
                                      ? ` · ${Math.round(prov.lastLatencyMs)} ms`
                                      : ""}
                                  </p>
                                </div>
                                {canWriteProviders && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      disabled={busyProviderId === prov.connectionId}
                                      onClick={() => void handleTestAppProvider(prov.connectionId)}
                                      className="px-2 py-1 rounded-md bg-white dark:bg-obsidian-950 hover:bg-slate-100 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                                    >
                                      Test
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyProviderId === prov.connectionId}
                                      onClick={() =>
                                        void handleDeleteAppProvider(prov.connectionId, prov.name)
                                      }
                                      title="Remove dedicated provider key"
                                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {canWriteProviders && addProviderForAppId === app.applicationId && (
                          <form
                            onSubmit={(e) => void handleAddDedicatedProviderForApp(e, app)}
                            className="p-3.5 rounded-xl bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-400/30 space-y-3"
                          >
                            <div className="grid sm:grid-cols-3 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                                  AI Provider
                                </label>
                                <select
                                  value={appProvType}
                                  onChange={(e) =>
                                    handleSelectAppProvType(e.target.value as ServingProvider)
                                  }
                                  className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                                >
                                  {(providerPresets.length > 0
                                    ? providerPresets
                                    : [
                                        { servingProvider: "openai" as ServingProvider, displayName: "OpenAI" },
                                        { servingProvider: "anthropic" as ServingProvider, displayName: "Anthropic Claude" },
                                        { servingProvider: "gemini" as ServingProvider, displayName: "Google Gemini" },
                                        { servingProvider: "deepseek" as ServingProvider, displayName: "DeepSeek" },
                                        { servingProvider: "xai" as ServingProvider, displayName: "xAI (Grok)" },
                                      ]
                                  ).map((p) => (
                                    <option key={p.servingProvider} value={p.servingProvider}>
                                      {p.displayName}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                                  Provider API Base URL (Keep Default)
                                </label>
                                <input
                                  type="url"
                                  value={appProvUrl}
                                  onChange={(e) => setAppProvUrl(e.target.value)}
                                  placeholder="https://api.openai.com/v1"
                                  className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                                  {app.name}&apos;s API Key (BYOK → Secret Store)
                                </label>
                                <input
                                  type="password"
                                  required={Boolean(activeAppProvPreset?.requiresApiKey ?? true)}
                                  value={appProvKey}
                                  onChange={(e) => {
                                    const res = sanitizeProviderApiKey(e.target.value);
                                    setAppProvKey(res.cleaned);
                                    setAppProvKeyNote(res.wasSanitized ? (res.note ?? null) : null);
                                  }}
                                  placeholder="sk-... / sk-ant-... (paste raw key)"
                                  className="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white"
                                />
                              </div>
                            </div>
                            {appProvKeyNote && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                                {appProvKeyNote}
                              </p>
                            )}
                            {appProvUrlWarning && (
                              <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-200 flex items-center justify-between gap-2">
                                <span>{appProvUrlWarning.message}</span>
                                <button
                                  type="button"
                                  onClick={() => setAppProvUrl(appProvUrlWarning.expectedUrl)}
                                  className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold"
                                >
                                  Reset URL
                                </button>
                              </div>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="inline-flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={appProvVerifyOnCreate}
                                  onChange={(e) => setAppProvVerifyOnCreate(e.target.checked)}
                                  className="rounded border-slate-300 text-indigo-600"
                                />
                                <span>Pre-flight verify API key before saving</span>
                              </label>
                              <button
                                type="submit"
                                disabled={savingAppProvider}
                                className="keep-white px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                              >
                                {savingAppProvider ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                )}
                                Save &amp; Verify for {app.name}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>

                      {/* One-Time Newly Minted Secret Banner */}
                      {mintedSecret && (
                        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-400/40 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-300">
                              <ShieldCheck className="w-4 h-4" />
                              Save your new Virtual API Key now — it is displayed once and
                              pre-filled in your snippets below.
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealSecretByApp((prev) => ({
                                  ...prev,
                                  [app.applicationId]: !prev[app.applicationId],
                                }))
                              }
                              className="text-[11px] font-medium text-amber-800 dark:text-amber-200 inline-flex items-center gap-1 hover:underline"
                            >
                              {showSecret ? (
                                <>
                                  <EyeOff className="w-3.5 h-3.5" /> Hide
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3.5 h-3.5" /> Reveal
                                </>
                              )}
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <code className="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-slate-950 text-cyan-300 text-xs font-mono break-all">
                              {showSecret
                                ? mintedSecret
                                : `${mintedSecret.slice(0, 18)}••••••••••••••••••••••••${mintedSecret.slice(-4)}`}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyValue(`secret-${app.applicationId}`, mintedSecret)}
                              className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              {copiedId === `secret-${app.applicationId}` ? (
                                <>
                                  <Check className="w-3.5 h-3.5" /> Copied Key
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" /> Copy Key
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Two-Column Integration Kit: .env.local + Drop-in SDK Code */}
                      <div className="grid xl:grid-cols-12 gap-4">
                        {/* Left: .env.local + 1-Click Live Verification */}
                        <div className="xl:col-span-5 space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <Terminal className="w-3.5 h-3.5 text-indigo-600 dark:text-cyan-400" />
                              1. Environment Variables (.env.local)
                            </p>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  copyValue(`env-${app.applicationId}`, kit.envSnippet)
                                }
                                className="px-2 py-1 rounded-md bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-[10.5px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                              >
                                {copiedId === `env-${app.applicationId}` ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-500" /> Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" /> Copy
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => downloadEnvFile(app.slug, kit.envSnippet)}
                                className="px-2 py-1 rounded-md bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-[10.5px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                              >
                                <Download className="w-3 h-3" /> .env
                              </button>
                            </div>
                          </div>

                          <pre className="code-terminal p-3.5 rounded-xl text-[11px] text-cyan-100 font-mono overflow-x-auto leading-relaxed">
                            {kit.envSnippet}
                          </pre>

                          {/* 1-Click Live Connection Verification */}
                          <div className="p-3.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                                  <Activity className="w-3.5 h-3.5 text-emerald-500" />
                                  3. Verify End-to-End Connection
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {mintedSecret
                                    ? "Tests your new virtual API key + live auto-routed LLM completion."
                                    : "Sends a live auto-routed test request through RouteLLM Gateway."}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={verifyingAppId === app.applicationId}
                                onClick={() => void handleVerifyConnection(app)}
                                className="keep-white px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                              >
                                {verifyingAppId === app.applicationId ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Play className="w-3.5 h-3.5" />
                                )}
                                Verify Live
                              </button>
                            </div>

                            {verify && (
                              <div
                                className={`p-3 rounded-lg text-[11px] space-y-1 border ${verify.error
                                  ? "bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300"
                                  : "bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200"
                                  }`}
                              >
                                {verify.error ? (
                                  <div className="space-y-2">
                                    <p>{verify.error}</p>
                                    {providers.some((p) => p.enabled && p.discoveredModelsCount === 0) &&
                                      canWriteProviders && (
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            if (!activeTenantId) return;
                                            const token = await getIdToken();
                                            const unSynced = providers.filter(
                                              (p) => p.enabled && p.discoveredModelsCount === 0
                                            );
                                            for (const p of unSynced) {
                                              await gatewayApi
                                                .discoverProviderModels(
                                                  token,
                                                  activeTenantId,
                                                  p.connectionId
                                                )
                                                .catch(() => null);
                                            }
                                            await load();
                                            await handleVerifyConnection(app);
                                          }}
                                          className="keep-white px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                                        >
                                          Sync Provider Models &amp; Retry
                                        </button>
                                      )}
                                  </div>
                                ) : (
                                  <>
                                    <div className="flex flex-wrap items-center gap-2 font-mono font-semibold">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                      <span>Verified Live</span>
                                      {verify.model && <span>· {verify.model}</span>}
                                      {verify.latencyMs != null && <span>· {verify.latencyMs} ms</span>}
                                      {verify.tokens != null && <span>· {verify.tokens} tok</span>}
                                    </div>
                                    {verify.keyVerified && verify.keyId && (
                                      <p className="font-mono text-[10.5px] opacity-85">
                                        Virtual key auth passed ({verify.keyId})
                                      </p>
                                    )}
                                    {verify.replyPreview && (
                                      <p className="italic opacity-95">&ldquo;{verify.replyPreview}&rdquo;</p>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Right: Drop-In Framework Code Snippets */}
                        <div className="xl:col-span-7 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <Code2 className="w-3.5 h-3.5 text-indigo-600 dark:text-cyan-400" />
                              2. Drop-In Code (Point Your SDK to RouteLLM)
                            </p>
                            <button
                              type="button"
                              onClick={() =>
                                copyValue(`code-${app.applicationId}-${activeCodeTab}`, activeSnippet.code)
                              }
                              className="px-2.5 py-1 rounded-md bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-[10.5px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                            >
                              {copiedId === `code-${app.applicationId}-${activeCodeTab}` ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-500" /> Copied Code
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" /> Copy Snippet
                                </>
                              )}
                            </button>
                          </div>

                          <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.07] text-[11px] font-mono">
                            {(Object.keys(kit.snippets) as IntegrationStackId[]).map((tabId) => (
                              <button
                                key={tabId}
                                type="button"
                                onClick={() => setActiveCodeTab(tabId)}
                                className={`px-2.5 py-1 rounded-lg transition ${activeCodeTab === tabId
                                  ? "bg-white dark:bg-cyan-400/20 text-indigo-700 dark:text-cyan-200 shadow-sm dark:shadow-none border border-slate-200 dark:border-cyan-400/30 font-semibold"
                                  : "text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white"
                                  }`}
                              >
                                {kit.snippets[tabId].label}
                              </button>
                            ))}
                          </div>

                          <pre className="code-terminal p-4 rounded-xl text-[11px] text-cyan-100 font-mono overflow-x-auto leading-relaxed min-h-[215px]">
                            {activeSnippet.code}
                          </pre>
                        </div>
                      </div>

                      {/* Scoped Virtual Keys for this App */}
                      <div className="pt-3 border-t border-slate-200 dark:border-white/[0.07] space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <KeyRound className="w-3.5 h-3.5 text-indigo-600 dark:text-cyan-400" />
                            Virtual API Keys Scoped to {app.name} ({appScopedKeys.length})
                          </p>
                          <button
                            type="button"
                            onClick={() => onNavigate?.("api-management")}
                            className="text-[11px] text-indigo-600 dark:text-cyan-300 hover:underline font-medium"
                          >
                            All Tenant Keys →
                          </button>
                        </div>

                        {appScopedKeys.length === 0 ? (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            No keys scoped specifically to this app yet. Click{" "}
                            <strong className="text-slate-700 dark:text-slate-200">
                              Mint Virtual Key
                            </strong>{" "}
                            above to issue a dedicated key with automatic budget & RPM guardrails.
                          </p>
                        ) : (
                          <div className="grid sm:grid-cols-2 gap-2">
                            {appScopedKeys.map((k) => (
                              <div
                                key={k.keyId}
                                className="p-2.5 rounded-xl bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-medium text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                    {k.label}
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono uppercase ${k.status === "active"
                                        ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                        : "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                        }`}
                                    >
                                      {k.status}
                                    </span>
                                  </p>
                                  <p className="text-xs font-mono text-slate-500 truncate">
                                    {k.keyPrefix}_••••
                                    {k.rateLimitRpm ? ` · ${k.rateLimitRpm} RPM` : ""}
                                    {k.budgetLimitUsd != null ? ` · $${k.budgetLimitUsd} cap` : ""}
                                    {` · ${k.requestCount ?? 0} req`}
                                  </p>
                                </div>
                                {canWriteKeys && k.status === "active" && (
                                  <button
                                    type="button"
                                    onClick={() => void handleRevokeKey(k.keyId)}
                                    className="px-2.5 py-1 rounded-md bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-medium shrink-0"
                                  >
                                    Revoke
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Per-Platform Live Request History (Section 9) */}
                      <div className="pt-3 border-t border-slate-200 dark:border-white/[0.07] space-y-2.5">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Activity className="w-4 h-4 text-emerald-500" />
                            Recent Gateway Requests for {app.name} ({appTraces.length})
                          </p>
                          <button
                            type="button"
                            onClick={() => onNavigate?.("ai-gateway")}
                            className="text-xs text-blue-600 dark:text-cyan-300 hover:underline font-medium"
                          >
                            Inspect Full 8-Stage Lifecycle →
                          </button>
                        </div>

                        {appTraces.length === 0 ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            No requests attributed to this platform yet. Use this platform&apos;s
                            scoped <code className="font-mono">rllm_live_*</code> virtual key or
                            pass <code className="font-mono">application_id</code> to automatically
                            track requests, tokens, active models, and cost here.
                          </p>
                        ) : (
                          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-obsidian-950">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                                  <th className="py-2 px-3">Date &amp; Time</th>
                                  <th className="py-2 px-3">Provider / Model</th>
                                  <th className="py-2 px-3 text-right">Tokens (In/Out)</th>
                                  <th className="py-2 px-3 text-right">Latency</th>
                                  <th className="py-2 px-3 text-right">Cost</th>
                                  <th className="py-2 px-3 text-right">Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                                {appTraces.slice(0, 8).map((tr) => (
                                  <tr key={tr.requestId}>
                                    <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                      {formatCompactDateTimeStamp(tr.createdAt)}
                                    </td>
                                    <td className="py-2 px-3 font-mono text-slate-900 dark:text-white">
                                      {tr.servingProvider}/{tr.resolvedModelId}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                                      {tr.inputTokens} / {tr.outputTokens} ({tr.totalTokens})
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                                      {Math.round(tr.latencyMs)} ms
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                                      {formatUsdCost(
                                        resolveRecordCostUsd({
                                          servingProvider: tr.servingProvider,
                                          modelId: tr.resolvedModelId,
                                          inputTokens: tr.inputTokens,
                                          outputTokens: tr.outputTokens,
                                          estimatedCostUsd: tr.estimatedCostUsd,
                                        })
                                      )}
                                    </td>
                                    <td className="py-2 px-3 text-right">
                                      <span
                                        className={`px-2 py-0.5 rounded-full font-mono uppercase text-[11px] ${tr.status === "succeeded"
                                          ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                          : "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                          }`}
                                      >
                                        {tr.status}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Projects Organizer */}
      <div className="future-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Projects ({projects.length})
            </h2>
          </div>
          {canWriteProjects && (
            <form onSubmit={handleCreateProject} className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                minLength={2}
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="New project name"
                className="px-3 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <select
                value={projectEnv}
                onChange={(e) =>
                  setProjectEnv(e.target.value as "production" | "staging" | "development")
                }
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              >
                <option value="production">production</option>
                <option value="staging">staging</option>
                <option value="development">development</option>
              </select>
              <button
                type="submit"
                className="keep-white px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Project
              </button>
            </form>
          )}
        </div>

        {projects.length === 0 ? (
          <p className="text-xs text-slate-500">
            No projects registered yet. Projects are optional — use them to group staging and
            production applications cleanly.
          </p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {projects.map((p) => {
              const linkedApps = apps.filter((a) => a.projectId === p.projectId);
              const projReqs = linkedApps.reduce(
                (acc, a) => acc + (platformStatsById.get(a.applicationId)?.requests ?? 0),
                0
              );
              const projTokens = linkedApps.reduce(
                (acc, a) => acc + (platformStatsById.get(a.applicationId)?.totalTokens ?? 0),
                0
              );
              const projCost = linkedApps.reduce((acc, a) => {
                const c = platformStatsById.get(a.applicationId)?.costUsd;
                return c != null ? acc + c : acc;
              }, 0);
              const isFiltered = filterProjectId === p.projectId;
              return (
                <button
                  key={p.projectId}
                  type="button"
                  onClick={() => openProjectInspector(p)}
                  className={`text-left p-4 rounded-xl border transition space-y-2.5 group cursor-pointer ${isFiltered
                      ? "bg-indigo-50/70 dark:bg-cyan-500/15 border-indigo-500 dark:border-cyan-400/70 shadow-sm"
                      : "bg-slate-50 hover:bg-indigo-50/50 dark:bg-obsidian-950 dark:hover:bg-white/[0.04] border-slate-200 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-cyan-400/50"
                    }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm text-slate-950 dark:text-white font-semibold group-hover:text-indigo-600 dark:group-hover:text-cyan-300 transition">
                        {p.name}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                        {p.environment} · {linkedApps.length} app{linkedApps.length === 1 ? "" : "s"} ·{" "}
                        {projReqs.toLocaleString()} req · {projTokens.toLocaleString()} tok
                        {projCost > 0 ? ` · ${formatUsdCost(projCost)}` : ""}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono text-indigo-600 dark:text-cyan-300 inline-flex items-center gap-0.5 shrink-0 font-semibold">
                      Inspect <ArrowUpRight className="w-3 h-3" />
                    </span>
                  </div>

                  {linkedApps.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {linkedApps.map((la) => {
                        const laStats = platformStatsById.get(la.applicationId);
                        return (
                          <span
                            key={`pchip-${la.applicationId}`}
                            className="px-2 py-0.5 rounded-md bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-[11px] font-medium text-slate-800 dark:text-slate-200"
                          >
                            {la.name}{" "}
                            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                              ({laStats?.requests ?? 0} req)
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">No applications assigned yet</p>
                  )}

                  <p className="text-[10px] font-mono text-slate-400">{p.projectId}</p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <DeepDiveDrawer
        content={deepDive}
        onClose={() => setDeepDive(null)}
        onNavigate={onNavigate}
      />
    </div>
  );
}
