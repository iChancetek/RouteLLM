/**
 * Dynamic Model Routing Registry for RouteLLM Multimodal AI Copilot.
 * Every route is environment-overridable with safe automatic fallback chains.
 */

export const SUPPORTED_VOICES = [
  "marin",
  "cedar",
  "alloy",
  "coral",
  "sage",
  "nova",
  "shimmer",
  "verse",
] as const;

export type CopilotVoice = (typeof SUPPORTED_VOICES)[number];

export const DEFAULT_VOICE: CopilotVoice = "marin";

export type VoiceProfileKey = "realtime_voice_primary" | "realtime_voice_full" | "gpt_live_voice";

export interface CopilotModelRegistry {
  realtime_voice_primary: string;
  realtime_voice_full: string;
  gpt_live_voice: string;
  realtime_transcription: string;
  realtime_transcription_fallbacks: string[];
  recorded_stt: string;
  recorded_stt_fallbacks: string[];
  tts: string;
  tts_fallback: string;
  nlp_router: string;
  supervisor_chat: string;
  vision_multimodal: string;
  technical_analyst: string;
  embeddings: string;
  embedding_dimensions: number;
}

export function getCopilotModels(): CopilotModelRegistry {
  return {
    realtime_voice_primary:
      process.env.COPILOT_REALTIME_MODEL?.trim() || "gpt-realtime-2.1-mini",
    realtime_voice_full:
      process.env.COPILOT_REALTIME_PRO_MODEL?.trim() || "gpt-realtime-2.1",
    gpt_live_voice:
      process.env.COPILOT_GPT_LIVE_MODEL?.trim() || "gpt-live-1.1",
    realtime_transcription:
      process.env.COPILOT_REALTIME_STT_MODEL?.trim() || "gpt-4o-mini-transcribe",
    realtime_transcription_fallbacks: ["gpt-live-transcribe", "whisper-1"],
    recorded_stt:
      process.env.COPILOT_STT_MODEL?.trim() || "gpt-transcribe",
    recorded_stt_fallbacks: ["gpt-4o-mini-transcribe", "whisper-1"],
    tts: process.env.COPILOT_TTS_MODEL?.trim() || "gpt-4o-mini-tts",
    tts_fallback: "tts-1",
    nlp_router: process.env.COPILOT_ROUTER_MODEL?.trim() || "gpt-5.4-nano",
    supervisor_chat: process.env.COPILOT_SUPERVISOR_MODEL?.trim() || "gpt-5.4-mini",
    vision_multimodal: process.env.COPILOT_VISION_MODEL?.trim() || "gpt-5.4-mini",
    technical_analyst: process.env.COPILOT_ANALYST_MODEL?.trim() || "gpt-5.4",
    embeddings: "text-embedding-3-small",
    embedding_dimensions: 1536,
  };
}

export function resolveVoiceModelCandidates(profile?: string): string[] {
  const m = getCopilotModels();
  if (profile === "realtime_voice_full") {
    return [m.realtime_voice_full, m.realtime_voice_primary, "gpt-realtime", "gpt-4o-realtime-preview"];
  }
  if (profile === "gpt_live_voice") {
    return [m.gpt_live_voice, m.realtime_voice_primary, "gpt-realtime-mini", "gpt-4o-mini-realtime-preview"];
  }
  return [m.realtime_voice_primary, "gpt-realtime-mini", "gpt-4o-mini-realtime-preview"];
}

export function resolveResponsesFallbackChain(primaryModel: string): string[] {
  const fallbacks: string[] = [primaryModel];
  if (primaryModel.startsWith("gpt-5.4-nano")) {
    fallbacks.push("gpt-4.1-nano", "gpt-4o-mini");
  } else if (primaryModel.startsWith("gpt-5.4-mini")) {
    fallbacks.push("gpt-4.1-mini", "gpt-4o-mini");
  } else if (primaryModel.startsWith("gpt-5.4")) {
    fallbacks.push("gpt-4.1", "gpt-4o", "gpt-4o-mini");
  } else if (!fallbacks.includes("gpt-4o-mini")) {
    fallbacks.push("gpt-4o-mini");
  }
  return Array.from(new Set(fallbacks));
}

export function normalizeVoice(voice?: string | null): CopilotVoice {
  if (!voice) return DEFAULT_VOICE;
  const v = voice.trim().toLowerCase() as CopilotVoice;
  return SUPPORTED_VOICES.includes(v) ? v : DEFAULT_VOICE;
}

/**
 * Maps newer voices unsupported by legacy `tts-1` to `'nova'`.
 */
export function mapVoiceForLegacyTts1(voice: CopilotVoice): string {
  const legacySupported = new Set(["alloy", "echo", "fable", "onyx", "nova", "shimmer"]);
  return legacySupported.has(voice) ? voice : "nova";
}

