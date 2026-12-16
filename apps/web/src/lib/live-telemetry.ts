import {
  AgentRecord,
  ApplicationRecord,
  McpServerRecord,
  ModelRegistryEntry,
  PipelineExecutionRecord,
  PipelineRecord,
  ProviderConnectionRecord,
  ProviderModelTelemetrySummary,
  UsageMeteringRecord,
} from "@/lib/types";

export type WorkloadChannelId =
  | "llm"
  | "copilot"
  | "agent"
  | "agentic"
  | "voice"
  | "tts"
  | "stt"
  | "multimodal_mcp";

export interface ChartDatum {
  id: string;
  label: string;
  sublabel?: string;
  value: number;
  secondaryValue?: number;
  color: string;
  gradientTo?: string;
  badge?: string;
}

export interface CopilotCapabilitiesSnapshot {
  models?: {
    realtime_voice_primary?: string;
    realtime_voice_full?: string;
    gpt_live_voice?: string;
    realtime_transcription?: string;
    recorded_stt?: string;
    tts?: string;
    nlp_router?: string;
    supervisor_chat?: string;
    vision_multimodal?: string;
    technical_analyst?: string;
    embeddings?: string;
  };
  voices?: string[];
  agents?: Array<{ id: string; name: string; description?: string }>;
}

export interface LiveWorkspaceSnapshot {
  providers: ProviderConnectionRecord[];
  models: ModelRegistryEntry[];
  usage: UsageMeteringRecord[];
  telemetry: ProviderModelTelemetrySummary[];
  applications: ApplicationRecord[];
  agents: AgentRecord[];
  pipelines: PipelineRecord[];
  pipelineExecutions: PipelineExecutionRecord[];
  mcpServers: McpServerRecord[];
  copilotCaps?: CopilotCapabilitiesSnapshot | null;
}

export interface WorkloadChannelSummary {
  id: WorkloadChannelId;
  title: string;
  shortLabel: string;
  subtitle: string;
  color: string;
  gradientClass: string;
  badgeClass: string;
  activeAssetsCount: number;
  activeAssetsUnit: string;
  routedRequestsCount: number;
  totalTokens: number;
  avgLatencyMs: number | null;
  liveItems: Array<{
    id: string;
    name: string;
    provider?: string;
    status: string;
    detail: string;
  }>;
  routedUsage: UsageMeteringRecord[];
  targetSection: string;
}

export const VIBRANT_PALETTE: Array<{ hex: string; to: string }> = [
  { hex: "#4f46e5", to: "#06b6d4" }, // Indigo -> Cyan
  { hex: "#06b6d4", to: "#10b981" }, // Cyan -> Emerald
  { hex: "#8b5cf6", to: "#ec4899" }, // Violet -> Pink
  { hex: "#f59e0b", to: "#f97316" }, // Amber -> Orange
  { hex: "#10b981", to: "#14b8a6" }, // Emerald -> Teal
  { hex: "#ec4899", to: "#f43f5e" }, // Pink -> Rose
  { hex: "#3b82f6", to: "#6366f1" }, // Blue -> Indigo
  { hex: "#14b8a6", to: "#0ea5e9" }, // Teal -> Sky
];

export const PROVIDER_COLOR_MAP: Record<string, { hex: string; to: string; label: string }> = {
  openai: { hex: "#10b981", to: "#06b6d4", label: "OpenAI" },
  anthropic: { hex: "#f59e0b", to: "#f97316", label: "Anthropic Claude" },
  gemini: { hex: "#3b82f6", to: "#6366f1", label: "Google Gemini" },
  deepseek: { hex: "#6366f1", to: "#8b5cf6", label: "DeepSeek" },
  moonshot: { hex: "#06b6d4", to: "#0ea5e9", label: "Moonshot Kimi" },
  zhipu: { hex: "#a855f7", to: "#ec4899", label: "Z.ai / GLM" },
  groq: { hex: "#f43f5e", to: "#fb7185", label: "Groq" },
  together: { hex: "#14b8a6", to: "#10b981", label: "Together AI" },
  fireworks: { hex: "#f97316", to: "#ef4444", label: "Fireworks AI" },
  deepinfra: { hex: "#0ea5e9", to: "#3b82f6", label: "DeepInfra" },
  meta_llama: { hex: "#2563eb", to: "#7c3aed", label: "Meta Llama" },
  self_hosted_vllm: { hex: "#ec4899", to: "#8b5cf6", label: "Self-Hosted vLLM" },
  self_hosted_sglang: { hex: "#d946ef", to: "#6366f1", label: "Self-Hosted SGLang" },
  self_hosted_tensorrt_llm: { hex: "#84cc16", to: "#10b981", label: "TensorRT-LLM" },
  openai_compatible: { hex: "#64748b", to: "#475569", label: "OpenAI-Compatible" },
};

export function getProviderPalette(provider: string, fallbackIndex = 0) {
  return (
    PROVIDER_COLOR_MAP[provider] ?? {
      hex: VIBRANT_PALETTE[fallbackIndex % VIBRANT_PALETTE.length].hex,
      to: VIBRANT_PALETTE[fallbackIndex % VIBRANT_PALETTE.length].to,
      label: provider,
    }
  );
}

export function classifyModelIdToWorkload(modelId: string, modalities?: string[]): WorkloadChannelId {
  const lower = modelId.toLowerCase();
  const mods = new Set((modalities ?? []).map((m) => m.toLowerCase()));

  if (
    mods.has("audio_realtime") ||
    lower.includes("realtime") ||
    lower.startsWith("gpt-live") ||
    lower.startsWith("gpt-audio") ||
    lower.includes("audio-preview")
  ) {
    return "voice";
  }
  if (mods.has("audio_tts") || lower.startsWith("tts-") || lower.includes("-tts")) {
    return "tts";
  }
  if (
    mods.has("audio_stt") ||
    lower.includes("whisper") ||
    lower.includes("transcribe")
  ) {
    return "stt";
  }
  if (
    mods.has("embedding") ||
    mods.has("image_generation") ||
    mods.has("video_generation") ||
    lower.includes("embed") ||
    lower.startsWith("dall-e") ||
    lower.startsWith("gpt-image") ||
    lower.startsWith("sora")
  ) {
    return "multimodal_mcp";
  }
  return "llm";
}

export function classifyUsageRecordToWorkload(
  u: UsageMeteringRecord,
  appNameById?: Map<string, string>
): WorkloadChannelId {
  if (u.agentId) return "agent";
  if (u.applicationId) {
    const appName = (appNameById?.get(u.applicationId) ?? "").toLowerCase();
    if (appName.includes("copilot") || appName.includes("ichancetek") || appName.includes("sydney") || appName.includes("hailey")) {
      return "copilot";
    }
  }
  return classifyModelIdToWorkload(u.modelId);
}

function avgLatency(records: UsageMeteringRecord[]): number | null {
  const vals = records.map((r) => r.latencyMs).filter((n) => Number.isFinite(n) && n > 0);
  if (vals.length === 0) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

export function buildWorkloadChannels(snapshot: LiveWorkspaceSnapshot): WorkloadChannelSummary[] {
  const appNameById = new Map(snapshot.applications.map((a) => [a.applicationId, a.name]));
  const enabledModels = snapshot.models.filter((m) => m.enabled);

  const llmModels = enabledModels.filter(
    (m) => classifyModelIdToWorkload(m.modelId, m.modalities) === "llm"
  );
  const voiceModels = enabledModels.filter(
    (m) => classifyModelIdToWorkload(m.modelId, m.modalities) === "voice"
  );
  const ttsModels = enabledModels.filter(
    (m) => classifyModelIdToWorkload(m.modelId, m.modalities) === "tts"
  );
  const sttModels = enabledModels.filter(
    (m) => classifyModelIdToWorkload(m.modelId, m.modalities) === "stt"
  );
  const mmModels = enabledModels.filter(
    (m) =>
      classifyModelIdToWorkload(m.modelId, m.modalities) === "multimodal_mcp" ||
      m.supportsVision === true
  );

  const copilotModels = snapshot.copilotCaps?.models;
  const copilotSpecialists = snapshot.copilotCaps?.agents ?? [];

  const usageByChannel = new Map<WorkloadChannelId, UsageMeteringRecord[]>();
  for (const id of [
    "llm",
    "copilot",
    "agent",
    "agentic",
    "voice",
    "tts",
    "stt",
    "multimodal_mcp",
  ] as WorkloadChannelId[]) {
    usageByChannel.set(id, []);
  }
  for (const u of snapshot.usage) {
    const ch = classifyUsageRecordToWorkload(u, appNameById);
    usageByChannel.get(ch)?.push(u);
  }

  // Merge built-in Copilot realtime/TTS/STT routes if present in live capabilities manifest
  const voiceLiveItems = [
    ...voiceModels.map((m) => ({
      id: m.entryId,
      name: m.modelId,
      provider: m.servingProvider,
      status: "discovered",
      detail: `Provider: ${m.servingProvider} · WebRTC / Realtime Audio`,
    })),
    ...(copilotModels?.realtime_voice_primary &&
    !voiceModels.some((m) => m.modelId === copilotModels.realtime_voice_primary)
      ? [
          {
            id: "copilot-rt-primary",
            name: copilotModels.realtime_voice_primary,
            provider: "openai",
            status: "copilot active",
            detail: `Copilot WebRTC Full-Duplex Voice (${snapshot.copilotCaps?.voices?.length ?? 8} voices)`,
          },
        ]
      : []),
    ...(copilotModels?.realtime_voice_full &&
    !voiceModels.some((m) => m.modelId === copilotModels.realtime_voice_full)
      ? [
          {
            id: "copilot-rt-pro",
            name: copilotModels.realtime_voice_full,
            provider: "openai",
            status: "copilot ready",
            detail: "Realtime Pro speech-to-speech engine",
          },
        ]
      : []),
    ...(copilotModels?.gpt_live_voice &&
    !voiceModels.some((m) => m.modelId === copilotModels.gpt_live_voice)
      ? [
          {
            id: "copilot-gpt-live",
            name: copilotModels.gpt_live_voice,
            provider: "openai",
            status: "copilot ready",
            detail: "Low-latency GPT-Live audio profile",
          },
        ]
      : []),
  ];

  const ttsLiveItems = [
    ...ttsModels.map((m) => ({
      id: m.entryId,
      name: m.modelId,
      provider: m.servingProvider,
      status: "discovered",
      detail: `Provider: ${m.servingProvider} · Speech Synthesis (MP3/PCM)`,
    })),
    ...(copilotModels?.tts && !ttsModels.some((m) => m.modelId === copilotModels.tts)
      ? [
          {
            id: "copilot-tts-primary",
            name: copilotModels.tts,
            provider: "openai",
            status: "copilot active",
            detail: "Copilot /api/copilot/tts neural speech output (fallback: tts-1)",
          },
        ]
      : []),
  ];

  const sttLiveItems = [
    ...sttModels.map((m) => ({
      id: m.entryId,
      name: m.modelId,
      provider: m.servingProvider,
      status: "discovered",
      detail: `Provider: ${m.servingProvider} · Speech-to-Text Transcription`,
    })),
    ...(copilotModels?.recorded_stt &&
    !sttModels.some((m) => m.modelId === copilotModels.recorded_stt)
      ? [
          {
            id: "copilot-stt-recorded",
            name: copilotModels.recorded_stt,
            provider: "openai",
            status: "copilot active",
            detail: "Copilot /api/copilot/transcribe (fallback: gpt-4o-mini-transcribe, whisper-1)",
          },
        ]
      : []),
    ...(copilotModels?.realtime_transcription &&
    !sttModels.some((m) => m.modelId === copilotModels.realtime_transcription)
      ? [
          {
            id: "copilot-stt-realtime",
            name: copilotModels.realtime_transcription,
            provider: "openai",
            status: "copilot active",
            detail: "Realtime WebRTC streaming voice transcription",
          },
        ]
      : []),
  ];

  const copilotItems = [
    ...snapshot.applications.map((a) => ({
      id: a.applicationId,
      name: a.name,
      provider: a.defaultRoutingProfile,
      status: a.status,
      detail: `App ${a.applicationId} · profile: ${a.defaultRoutingProfile}${
        a.monthlyBudgetUsd != null ? ` · $${a.monthlyBudgetUsd}/mo` : ""
      }`,
    })),
    ...copilotSpecialists.map((s) => ({
      id: `copilot-agent-${s.id}`,
      name: s.name,
      provider: "routellm-copilot",
      status: "online",
      detail: s.description ?? "Multimodal Supervisor Specialist Agent",
    })),
  ];

  const llmUsage = usageByChannel.get("llm") ?? [];
  const copilotUsage = usageByChannel.get("copilot") ?? [];
  const agentUsage = usageByChannel.get("agent") ?? [];
  const voiceUsage = usageByChannel.get("voice") ?? [];
  const ttsUsage = usageByChannel.get("tts") ?? [];
  const sttUsage = usageByChannel.get("stt") ?? [];
  const mmUsage = usageByChannel.get("multimodal_mcp") ?? [];

  const totalTokensFor = (list: UsageMeteringRecord[]) =>
    list.reduce((acc, r) => acc + (r.totalTokens || 0), 0);

  return [
    {
      id: "llm",
      title: "LLM Models",
      shortLabel: "LLMs",
      subtitle: "Chat · Reasoning · Responses API",
      color: "#4f46e5",
      gradientClass: "from-indigo-500 to-blue-500",
      badgeClass:
        "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-400/30",
      activeAssetsCount: llmModels.length,
      activeAssetsUnit: "models",
      routedRequestsCount: llmUsage.length,
      totalTokens: totalTokensFor(llmUsage),
      avgLatencyMs: avgLatency(llmUsage),
      liveItems: llmModels.slice(0, 25).map((m) => ({
        id: m.entryId,
        name: `${m.servingProvider}/${m.modelId}`,
        provider: m.servingProvider,
        status: m.enabled ? "active" : "disabled",
        detail: `Family: ${m.modelFamily} · Modalities: ${m.modalities.join(", ")}${
          m.contextWindow ? ` · ${m.contextWindow.toLocaleString()} ctx` : ""
        }`,
      })),
      routedUsage: llmUsage,
      targetSection: "model-marketplace",
    },
    {
      id: "copilot",
      title: "AI Copilots & Apps",
      shortLabel: "Copilots",
      subtitle: "Connected Apps · Supervisor Specialists",
      color: "#06b6d4",
      gradientClass: "from-cyan-500 to-sky-500",
      badgeClass:
        "bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-400/30",
      activeAssetsCount: copilotItems.length,
      activeAssetsUnit: "copilots/apps",
      routedRequestsCount: copilotUsage.length,
      totalTokens: totalTokensFor(copilotUsage),
      avgLatencyMs: avgLatency(copilotUsage),
      liveItems: copilotItems,
      routedUsage: copilotUsage,
      targetSection: "applications",
    },
    {
      id: "agent",
      title: "AI Agents",
      shortLabel: "Agents",
      subtitle: "Identity-Scoped Autonomous Agents",
      color: "#8b5cf6",
      gradientClass: "from-violet-500 to-purple-500",
      badgeClass:
        "bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-400/30",
      activeAssetsCount: snapshot.agents.length,
      activeAssetsUnit: "agents",
      routedRequestsCount: agentUsage.length,
      totalTokens: totalTokensFor(agentUsage),
      avgLatencyMs: avgLatency(agentUsage),
      liveItems: snapshot.agents.map((a) => ({
        id: a.agentId,
        name: a.name,
        provider: a.routingProfile,
        status: a.status,
        detail: `${a.preferredModelOrAlias || "auto"} · profile: ${a.routingProfile}${
          a.monthlyBudgetUsd != null ? ` · $${a.monthlyBudgetUsd}/mo` : ""
        }`,
      })),
      routedUsage: agentUsage,
      targetSection: "agents",
    },
    {
      id: "agentic",
      title: "Agentic Pipelines",
      shortLabel: "Agentic",
      subtitle: "Multi-Step · Consensus · HITL",
      color: "#ec4899",
      gradientClass: "from-pink-500 to-rose-500",
      badgeClass:
        "bg-pink-50 dark:bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-400/30",
      activeAssetsCount: snapshot.pipelines.length,
      activeAssetsUnit: "pipelines",
      routedRequestsCount: snapshot.pipelineExecutions.length,
      totalTokens: 0,
      avgLatencyMs: null,
      liveItems: [
        ...snapshot.pipelines.map((p) => ({
          id: p.pipelineId,
          name: p.name,
          provider: p.topology,
          status: "ready",
          detail: `Topology: ${p.topology} · ${p.steps.length} orchestrated steps`,
        })),
        ...snapshot.pipelineExecutions.slice(0, 8).map((ex) => {
          const totalMs = Math.round(
            ex.stepResults.reduce((acc, s) => acc + (s.latencyMs || 0), 0)
          );
          return {
            id: ex.executionId,
            name: ex.pipelineName || `Run ${ex.executionId.slice(0, 12)}`,
            provider: ex.topology,
            status: ex.status,
            detail: `${ex.stepResults.length} steps · ${totalMs} ms · ${ex.totalTokens} tok`,
          };
        }),
      ],
      routedUsage: [],
      targetSection: "pipelines",
    },
    {
      id: "voice",
      title: "Voice Agents",
      shortLabel: "Voice",
      subtitle: "WebRTC Full-Duplex Realtime Audio",
      color: "#10b981",
      gradientClass: "from-emerald-500 to-teal-500",
      badgeClass:
        "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-400/30",
      activeAssetsCount: voiceLiveItems.length,
      activeAssetsUnit: "voice engines",
      routedRequestsCount: voiceUsage.length,
      totalTokens: totalTokensFor(voiceUsage),
      avgLatencyMs: avgLatency(voiceUsage),
      liveItems: voiceLiveItems,
      routedUsage: voiceUsage,
      targetSection: "multimodal-engine",
    },
    {
      id: "tts",
      title: "TTS · Text-to-Speech",
      shortLabel: "TTS",
      subtitle: "Neural Speech Synthesis & Streaming",
      color: "#f59e0b",
      gradientClass: "from-amber-500 to-orange-500",
      badgeClass:
        "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-400/30",
      activeAssetsCount: ttsLiveItems.length,
      activeAssetsUnit: "tts models",
      routedRequestsCount: ttsUsage.length,
      totalTokens: totalTokensFor(ttsUsage),
      avgLatencyMs: avgLatency(ttsUsage),
      liveItems: ttsLiveItems,
      routedUsage: ttsUsage,
      targetSection: "multimodal-engine",
    },
    {
      id: "stt",
      title: "STT · Speech-to-Text",
      shortLabel: "STT",
      subtitle: "Whisper & Realtime Transcription",
      color: "#0ea5e9",
      gradientClass: "from-sky-500 to-indigo-500",
      badgeClass:
        "bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-400/30",
      activeAssetsCount: sttLiveItems.length,
      activeAssetsUnit: "stt models",
      routedRequestsCount: sttUsage.length,
      totalTokens: totalTokensFor(sttUsage),
      avgLatencyMs: avgLatency(sttUsage),
      liveItems: sttLiveItems,
      routedUsage: sttUsage,
      targetSection: "multimodal-engine",
    },
    {
      id: "multimodal_mcp",
      title: "Vision · Vector · MCP",
      shortLabel: "Vision & MCP",
      subtitle: "Multimodal, Embeddings & MCP Tools",
      color: "#14b8a6",
      gradientClass: "from-teal-500 to-emerald-500",
      badgeClass:
        "bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-400/30",
      activeAssetsCount: mmModels.length + snapshot.mcpServers.length,
      activeAssetsUnit: "models/tools",
      routedRequestsCount: mmUsage.length,
      totalTokens: totalTokensFor(mmUsage),
      avgLatencyMs: avgLatency(mmUsage),
      liveItems: [
        ...snapshot.mcpServers.map((s) => ({
          id: s.serverId,
          name: `MCP: ${s.name}`,
          provider: s.transport,
          status: s.enabled ? "armed" : "paused",
          detail: `${s.discoveredTools.length} tools · ${s.endpointUrl}`,
        })),
        ...mmModels.slice(0, 15).map((m) => ({
          id: m.entryId,
          name: `${m.servingProvider}/${m.modelId}`,
          provider: m.servingProvider,
          status: "active",
          detail: `Modalities: ${m.modalities.join(", ")}`,
        })),
      ],
      routedUsage: mmUsage,
      targetSection: "agents",
    },
  ];
}

export function buildProviderDistribution(
  usage: UsageMeteringRecord[],
  models: ModelRegistryEntry[]
): { mode: "traffic" | "catalog"; data: ChartDatum[] } {
  const counts = new Map<string, { reqs: number; tokens: number }>();
  for (const u of usage) {
    const cur = counts.get(u.servingProvider) ?? { reqs: 0, tokens: 0 };
    cur.reqs += 1;
    cur.tokens += u.totalTokens || 0;
    counts.set(u.servingProvider, cur);
  }
  if (counts.size > 0) {
    const entries = Array.from(counts.entries()).sort((a, b) => b[1].reqs - a[1].reqs);
    return {
      mode: "traffic",
      data: entries.map(([prov, stats], idx) => {
        const pal = getProviderPalette(prov, idx);
        return {
          id: prov,
          label: pal.label,
          sublabel: `${stats.tokens.toLocaleString()} tokens`,
          value: stats.reqs,
          secondaryValue: stats.tokens,
          color: pal.hex,
          gradientTo: pal.to,
          badge: prov,
        };
      }),
    };
  }

  // Fallback to live discovered model distribution across connected providers
  const modelCounts = new Map<string, number>();
  for (const m of models.filter((x) => x.enabled)) {
    modelCounts.set(m.servingProvider, (modelCounts.get(m.servingProvider) ?? 0) + 1);
  }
  return {
    mode: "catalog",
    data: Array.from(modelCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([prov, count], idx) => {
        const pal = getProviderPalette(prov, idx);
        return {
          id: prov,
          label: pal.label,
          sublabel: "enabled models",
          value: count,
          color: pal.hex,
          gradientTo: pal.to,
          badge: prov,
        };
      }),
  };
}

export function buildModelPerformanceBars(
  usage: UsageMeteringRecord[],
  telemetry: ProviderModelTelemetrySummary[],
  metric: "latency" | "tokens" | "requests"
): ChartDatum[] {
  const byModel = new Map<
    string,
    { provider: string; modelId: string; count: number; tokens: number; latencySum: number }
  >();

  for (const u of usage) {
    const key = `${u.servingProvider}/${u.modelId}`;
    const cur = byModel.get(key) ?? {
      provider: u.servingProvider,
      modelId: u.modelId,
      count: 0,
      tokens: 0,
      latencySum: 0,
    };
    cur.count += 1;
    cur.tokens += u.totalTokens || 0;
    cur.latencySum += u.latencyMs || 0;
    byModel.set(key, cur);
  }

  if (byModel.size === 0 && telemetry.length > 0) {
    return telemetry.slice(0, 8).map((t, idx) => {
      const pal = getProviderPalette(t.servingProvider, idx);
      const val =
        metric === "latency"
          ? Math.round(t.avgLatencyMs)
          : metric === "requests"
            ? t.sampleCount
            : Math.round((t.avgTps ?? 0) * 10);
      return {
        id: `${t.servingProvider}/${t.modelId}`,
        label: t.modelId,
        sublabel: `${t.servingProvider} · ${(t.successRate * 100).toFixed(0)}% ok`,
        value: val,
        color: pal.hex,
        gradientTo: pal.to,
      };
    });
  }

  return Array.from(byModel.entries())
    .map(([key, stats], idx) => {
      const pal = getProviderPalette(stats.provider, idx);
      const avgLat = stats.count > 0 ? Math.round(stats.latencySum / stats.count) : 0;
      const val =
        metric === "latency" ? avgLat : metric === "tokens" ? stats.tokens : stats.count;
      return {
        id: key,
        label: stats.modelId,
        sublabel: `${stats.provider} · ${stats.count} req · ${avgLat} ms`,
        value: val,
        secondaryValue: stats.tokens,
        color: pal.hex,
        gradientTo: pal.to,
      };
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);
}

export function buildModelShareDonut(usage: UsageMeteringRecord[]): ChartDatum[] {
  const map = new Map<string, { provider: string; modelId: string; reqs: number; tokens: number }>();
  for (const u of usage) {
    const key = `${u.servingProvider}/${u.modelId}`;
    const cur = map.get(key) ?? {
      provider: u.servingProvider,
      modelId: u.modelId,
      reqs: 0,
      tokens: 0,
    };
    cur.reqs += 1;
    cur.tokens += u.totalTokens || 0;
    map.set(key, cur);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1].reqs - a[1].reqs)
    .slice(0, 7)
    .map(([key, s], idx) => {
      const pal = VIBRANT_PALETTE[idx % VIBRANT_PALETTE.length];
      return {
        id: key,
        label: s.modelId,
        sublabel: `${s.provider} · ${s.tokens.toLocaleString()} tok`,
        value: s.reqs,
        secondaryValue: s.tokens,
        color: pal.hex,
        gradientTo: pal.to,
      };
    });
}

