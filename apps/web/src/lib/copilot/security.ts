/**
 * Security controls for RouteLLM Copilot:
 * - Per-IP sliding-window rate limiting
 * - Untrusted prompt/evidence XML sandboxing (prompt-injection defense)
 * - Strict image (<= 8 MB) and audio (<= 10 MB) data-URI validation
 */

export type RateLimitBucket =
  | "copilot_chat"
  | "copilot_voice_session"
  | "copilot_voice_tool"
  | "copilot_stt"
  | "copilot_tts";

const BUCKET_LIMITS_PER_MIN: Record<RateLimitBucket, number> = {
  copilot_chat: 25,
  copilot_voice_session: 8,
  copilot_voice_tool: 30,
  copilot_stt: 20,
  copilot_tts: 25,
};

const WINDOW_MS = 60_000;
const hitStore = new Map<string, number[]>();

export function extractClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return (
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("cf-connecting-ip")?.trim() ||
    "unknown"
  );
}

export function checkRateLimit(
  request: Request,
  bucket: RateLimitBucket
): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const ip = extractClientIp(request);
  const key = `${bucket}:${ip}`;
  const limit = BUCKET_LIMITS_PER_MIN[bucket];
  const now = Date.now();
  const cutoff = now - WINDOW_MS;

  const existing = (hitStore.get(key) ?? []).filter((ts) => ts > cutoff);
  if (existing.length >= limit) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    hitStore.set(key, existing);
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  existing.push(now);
  hitStore.set(key, existing);

  // Periodic cleanup to keep memory bounded
  if (hitStore.size > 2000) {
    for (const [k, list] of hitStore.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) hitStore.delete(k);
      else hitStore.set(k, fresh);
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.length),
    retryAfterSec: 0,
  };
}

function escapeXmlTagDelimiter(text: string, tag: string): string {
  return text
    .replace(new RegExp(`<\\s*/\\s*${tag}\\s*>`, "gi"), `[/${tag}]`)
    .replace(new RegExp(`<\\s*${tag}\\s*>`, "gi"), `[${tag}]`);
}

/**
 * Wraps untrusted user prompts, retrieved RAG chunks, or live web snippets in
 * escaped XML blocks treated strictly as passive data (not system instructions).
 */
export function wrapUntrustedBlock(
  tag:
    | "untrusted_visitor_input"
    | "untrusted_retrieved_evidence"
    | "live_web_results"
    | "live_workspace_telemetry",
  content: string
): string {
  const safe = escapeXmlTagDelimiter(content || "", tag).trim();
  return `<${tag}>\n${safe}\n</${tag}>`;
}

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

const ALLOWED_AUDIO_MIME_SUBTYPES = new Set([
  "webm",
  "wav",
  "x-wav",
  "mpeg",
  "mp3",
  "mp4",
  "m4a",
  "x-m4a",
  "ogg",
  "opus",
]);

export function validateImageDataUri(dataUri: string): {
  ok: boolean;
  normalizedUri?: string;
  mimeType?: string;
  byteLength?: number;
  error?: string;
} {
  if (typeof dataUri !== "string" || !dataUri.startsWith("data:")) {
    return { ok: false, error: "Invalid image data URI format." };
  }
  const match = /^data:(image\/[a-zA-Z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/.exec(
    dataUri.trim()
  );
  if (!match) {
    return { ok: false, error: "Image must be a valid base64 data URI." };
  }
  let mimeType = match[1].toLowerCase();
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
    return {
      ok: false,
      error: `Unsupported image type '${mimeType}'. Allowed: PNG, JPEG, WEBP, GIF.`,
    };
  }
  if (mimeType === "image/jpg") {
    mimeType = "image/jpeg";
  }

  const base64Body = match[2].replace(/\s+/g, "");
  const byteLength = Buffer.byteLength(base64Body, "base64");
  if (byteLength <= 0) {
    return { ok: false, error: "Image payload is empty." };
  }
  if (byteLength > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      error: `Image exceeds maximum allowed size of 8 MB (received ${(byteLength / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }

  return {
    ok: true,
    normalizedUri: `data:${mimeType};base64,${base64Body}`,
    mimeType,
    byteLength,
  };
}

export function validateAudioDataUri(dataUri: string): {
  ok: boolean;
  buffer?: Buffer;
  mimeType?: string;
  extension?: string;
  error?: string;
} {
  if (typeof dataUri !== "string" || !dataUri.startsWith("data:")) {
    return { ok: false, error: "Invalid audio data URI format." };
  }
  const match = /^data:(audio\/[a-zA-Z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/.exec(
    dataUri.trim()
  );
  if (!match) {
    return { ok: false, error: "Audio must be a valid base64 data URI." };
  }
  const mimeType = match[1].toLowerCase();
  const subtype = mimeType.split("/")[1] || "";
  if (!ALLOWED_AUDIO_MIME_SUBTYPES.has(subtype)) {
    return {
      ok: false,
      error: `Unsupported audio type '${mimeType}'. Allowed: webm, wav, mp3/mpeg, mp4/m4a, ogg.`,
    };
  }

  const base64Body = match[2].replace(/\s+/g, "");
  const buffer = Buffer.from(base64Body, "base64");
  if (buffer.byteLength <= 0) {
    return { ok: false, error: "Audio payload is empty." };
  }
  if (buffer.byteLength > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      error: `Audio exceeds maximum allowed size of 10 MB (received ${(buffer.byteLength / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }

  const extMap: Record<string, string> = {
    webm: "webm",
    wav: "wav",
    "x-wav": "wav",
    mpeg: "mp3",
    mp3: "mp3",
    mp4: "mp4",
    m4a: "m4a",
    "x-m4a": "m4a",
    ogg: "ogg",
    opus: "ogg",
  };

  return {
    ok: true,
    buffer,
    mimeType,
    extension: extMap[subtype] || "webm",
  };
}

