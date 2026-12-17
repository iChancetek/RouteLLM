import { NextResponse } from "next/server";
import {
  getCopilotModels,
  mapVoiceForLegacyTts1,
  normalizeVoice,
} from "@/lib/copilot/model-router";
import { withWyresSpan } from "@/lib/copilot/observability";
import { getOpenAiClient, hasLiveOpenAiKey } from "@/lib/copilot/openai-client";
import {
  CONTENT_SAFETY_REJECTION_VOICE,
  enforceVoiceSegmentsSafety,
} from "@/lib/copilot/output-safety";
import { checkRateLimit } from "@/lib/copilot/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface TtsRequestBody {
  text?: string;
  voice?: string;
  speed?: number;
}

/**
 * Converts markdown responses (code blocks, tables, raw URLs, headings) into clean
 * natural spoken prose capped cleanly at a sentence boundary <= 3200 chars.
 */
function sanitizeMarkdownForSpeech(raw: string): string {
  let text = raw || "";

  // Replace fenced code blocks with concise spoken cue
  text = text.replace(/```[\s\S]*?```/g, " Code snippet available in the chat transcript. ");

  // Remove markdown table divider rows and pipes
  text = text.replace(/^\s*\|?[-:\s|]+\|?\s*$/gm, " ");
  text = text.replace(/\|/g, ", ");

  // Replace markdown links [label](url) with just label
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1");

  // Strip bare URLs
  text = text.replace(/https?:\/\/\S+/g, "");

  // Strip inline markdown formatting (*, _, #, `, >)
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/[*_~>#]+/g, " ");

  // Collapse whitespace
  text = text.replace(/\s+/g, " ").trim();

  // Cap cleanly at a sentence boundary <= 3200 chars
  const MAX_LEN = 3200;
  if (text.length > MAX_LEN) {
    const sliced = text.slice(0, MAX_LEN);
    const lastBoundary = Math.max(
      sliced.lastIndexOf(". "),
      sliced.lastIndexOf("! "),
      sliced.lastIndexOf("? ")
    );
    text =
      lastBoundary > 600
        ? sliced.slice(0, lastBoundary + 1).trim()
        : `${sliced.trim()}...`;
  }

  return text;
}

export async function POST(request: Request) {
  const rl = checkRateLimit(request, "copilot_tts");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Text-to-speech rate limit exceeded." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "no-store",
        },
      }
    );
  }

  if (!hasLiveOpenAiKey()) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY is not configured on the server for TTS." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: TtsRequestBody;
  try {
    body = (await request.json()) as TtsRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const spokenText = sanitizeMarkdownForSpeech(body.text || "");
  if (!spokenText) {
    return NextResponse.json(
      { error: "No speakable text provided." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const voice = normalizeVoice(body.voice);
  const speed = typeof body.speed === "number" && body.speed >= 0.5 && body.speed <= 2.0 ? body.speed : 1.0;
  const models = getCopilotModels();
  const client = getOpenAiClient();
  const tenantId = request.headers.get("x-tenant-id")?.trim() || null;

  // Mandatory Voice Output Safety Gate (Section 6): validate complete text & segments before TTS
  const voiceSafety = await enforceVoiceSegmentsSafety({
    rawText: body.text || "",
    spokenText,
    source: models.tts,
    tenantId,
  });
  const approvedSpokenText = voiceSafety.approved
    ? voiceSafety.outputText
    : CONTENT_SAFETY_REJECTION_VOICE;

  return withWyresSpan(
    "copilot.tts.synthesize",
    {
      voice,
      chars: approvedSpokenText.length,
      safety_decision: voiceSafety.decision,
    },
    async () => {
    // Primary: gpt-4o-mini-tts (omit `speed` if default 1.0 to avoid parameter rejection)
    try {
      const primaryParams: Record<string, unknown> = {
        model: models.tts,
        voice,
        input: approvedSpokenText,
        response_format: "mp3",
        instructions:
          "Speak clearly, warmly, and naturally like a helpful senior AI solutions architect explaining RouteLLM.",
      };
      if (speed !== 1.0) {
        primaryParams.speed = speed;
      }

      const audioRes = await (client.audio.speech.create as Function)(primaryParams);
      const arrayBuf = await audioRes.arrayBuffer();
      return new Response(arrayBuf, {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "no-store",
          "X-Copilot-TTS-Model": models.tts,
          "X-Copilot-Safety-Decision": voiceSafety.decision,
          "X-Copilot-Safety-Correlation-Id": voiceSafety.correlationId,
        },
      });
    } catch {
      // Automatic fallback to tts-1 mapping newer voices (marin/cedar/coral/sage/verse) -> nova
      try {
        const legacyVoice = mapVoiceForLegacyTts1(voice);
        const fallbackRes = await client.audio.speech.create({
          model: models.tts_fallback,
          voice: legacyVoice as "alloy" | "echo" | "fable" | "onyx" | "nova" | "shimmer",
          input: approvedSpokenText,
          response_format: "mp3",
          ...(speed !== 1.0 ? { speed } : {}),
        });
        const arrayBuf = await fallbackRes.arrayBuffer();
        return new Response(arrayBuf, {
          status: 200,
          headers: {
            "Content-Type": "audio/mpeg",
            "Cache-Control": "no-store",
            "X-Copilot-TTS-Model": models.tts_fallback,
            "X-Copilot-Safety-Decision": voiceSafety.decision,
            "X-Copilot-Safety-Correlation-Id": voiceSafety.correlationId,
          },
        });
      } catch (fallbackErr) {
        return NextResponse.json(
          {
            error:
              fallbackErr instanceof Error
                ? fallbackErr.message
                : "Text-to-speech synthesis failed.",
          },
          { status: 502, headers: { "Cache-Control": "no-store" } }
        );
      }
    }
  });
}

