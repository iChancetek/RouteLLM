import { NextResponse } from "next/server";
import { toFile } from "openai";
import { getCopilotModels } from "@/lib/copilot/model-router";
import { enforceInputSecurity } from "@/lib/copilot/input-safety";
import { withWyresSpan } from "@/lib/copilot/observability";
import { getOpenAiClient, hasLiveOpenAiKey } from "@/lib/copilot/openai-client";
import { CONTENT_SAFETY_REJECTION_VOICE } from "@/lib/copilot/output-safety";
import { checkRateLimit, validateAudioDataUri } from "@/lib/copilot/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface TranscribeRequestBody {
  audioDataUri?: string;
  language?: string;
}

export async function POST(request: Request) {
  const rl = checkRateLimit(request, "copilot_stt");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Transcription rate limit exceeded. Please wait briefly." },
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
      { error: "OPENAI_API_KEY is not configured on the server for speech transcription." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: TranscribeRequestBody;
  try {
    body = (await request.json()) as TranscribeRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const check = validateAudioDataUri(body.audioDataUri || "");
  if (!check.ok || !check.buffer) {
    return NextResponse.json(
      { error: check.error || "Invalid audio payload." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const models = getCopilotModels();
  const candidates = Array.from(
    new Set([models.recorded_stt, ...models.recorded_stt_fallbacks])
  );
  const client = getOpenAiClient();
  const tenantId = request.headers.get("x-tenant-id")?.trim() || null;

  return withWyresSpan("copilot.stt.transcribe", { mime: check.mimeType }, async () => {
    let lastError: unknown = null;

    for (const model of candidates) {
      try {
        const file = await toFile(
          check.buffer!,
          `recording.${check.extension || "webm"}`,
          { type: check.mimeType || "audio/webm" }
        );
        const transcription = await client.audio.transcriptions.create({
          file,
          model,
          ...(body.language ? { language: body.language } : {}),
        });
        const rawTranscript = (transcription.text || "").trim();

        // Mandatory STT Input Security Gate (blocks harmful/abusive/injection speech & redacts secrets/PII)
        const inputGate = await enforceInputSecurity({
          rawInput: rawTranscript,
          source: model,
          modality: "voice_stt",
          tenantId,
        });
        if (!inputGate.allowed) {
          return NextResponse.json(
            {
              error: inputGate.rejectionVoiceText || CONTENT_SAFETY_REJECTION_VOICE,
              blocked: true,
              decision: inputGate.decision,
            },
            {
              status: 400,
              headers: {
                "Cache-Control": "no-store",
                "X-Copilot-Input-Decision": inputGate.decision,
              },
            }
          );
        }

        return NextResponse.json(
          {
            text: inputGate.sanitizedInput,
            modelUsed: model,
          },
          {
            headers: {
              "Cache-Control": "no-store",
              "X-Copilot-Input-Decision": inputGate.decision,
            },
          }
        );
      } catch (err) {
        lastError = err;
      }
    }

    return NextResponse.json(
      {
        error:
          lastError instanceof Error ? lastError.message : "Speech transcription failed.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  });
}

