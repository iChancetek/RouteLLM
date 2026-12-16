import OpenAI from "openai";

let cachedDirectClient: OpenAI | null = null;
let cachedDirectKey: string | null = null;

let cachedGatewayClient: OpenAI | null = null;
let cachedGatewaySig: string | null = null;

export function getOpenAiApiKey(): string {
  return process.env.OPENAI_API_KEY?.trim() || "";
}

export function getRouteLlmApiKey(): string {
  return process.env.ROUTELLM_API_KEY?.trim() || "";
}

export function getRouteLlmBaseUrl(): string {
  const raw =
    process.env.ROUTELLM_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_GATEWAY_URL?.trim() ||
    "https://routellm-gateway-508291341550.us-central1.run.app";
  const clean = raw.replace(/\/$/, "");
  return clean.endsWith("/v1") ? clean : `${clean}/v1`;
}

export function isRoutedViaRouteLlmGateway(): boolean {
  const key = getRouteLlmApiKey();
  return Boolean(key && key !== "build-time-placeholder");
}

export function hasLiveOpenAiKey(): boolean {
  const key = getOpenAiApiKey();
  return Boolean(key && key !== "build-time-placeholder");
}

export function hasLiveInferenceKey(): boolean {
  return isRoutedViaRouteLlmGateway() || hasLiveOpenAiKey();
}

/**
 * Primary Inference Client for Chat, Responses, Vision & Embeddings.
 * Uses RouteLLM Gateway (`ROUTELLM_BASE_URL` + `ROUTELLM_API_KEY`) when configured,
 * falling back cleanly to direct OpenAI (`OPENAI_API_KEY`).
 * Build-time safe: uses placeholder during Next.js static page-data collection.
 */
export function getCopilotGatewayClient(): OpenAI {
  if (isRoutedViaRouteLlmGateway()) {
    const apiKey = getRouteLlmApiKey();
    const baseURL = getRouteLlmBaseUrl();
    const sig = `${baseURL}|${apiKey}`;
    if (!cachedGatewayClient || cachedGatewaySig !== sig) {
      cachedGatewayClient = new OpenAI({ baseURL, apiKey });
      cachedGatewaySig = sig;
    }
    return cachedGatewayClient;
  }
  return getDirectOpenAiAudioClient();
}

/**
 * Direct OpenAI Client reserved for Realtime WebRTC client_secrets, TTS, and STT.
 * Uses a safe placeholder during `next build` so static collection never throws.
 */
export function getDirectOpenAiAudioClient(): OpenAI {
  const apiKey = getOpenAiApiKey() || "build-time-placeholder";
  if (!cachedDirectClient || cachedDirectKey !== apiKey) {
    cachedDirectClient = new OpenAI({ apiKey });
    cachedDirectKey = apiKey;
  }
  return cachedDirectClient;
}

/** Backward-compatible alias for direct OpenAI Audio/Realtime callers. */
export const getOpenAiClient = getDirectOpenAiAudioClient;
