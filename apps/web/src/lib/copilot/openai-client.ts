import OpenAI from "openai";

let cachedClient: OpenAI | null = null;
let cachedKey: string | null = null;

export function getOpenAiApiKey(): string {
  return process.env.OPENAI_API_KEY?.trim() || "";
}

export function hasLiveOpenAiKey(): boolean {
  const key = getOpenAiApiKey();
  return Boolean(key && key !== "build-time-placeholder");
}

/**
 * Lazily returns a singleton OpenAI client.
 * Uses a safe placeholder during Next.js static build-time page data collection
 * so `next build` never throws missing-key errors.
 */
export function getOpenAiClient(): OpenAI {
  const apiKey = getOpenAiApiKey() || "build-time-placeholder";
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new OpenAI({ apiKey });
    cachedKey = apiKey;
  }
  return cachedClient;
}

