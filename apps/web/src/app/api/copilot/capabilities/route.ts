import { NextResponse } from "next/server";
import { SPECIALIST_AGENT_LIST } from "@/lib/copilot/agents";
import {
  COPILOT_FIRESTORE_COLLECTION,
  COPILOT_FIRESTORE_NAMESPACE,
} from "@/lib/copilot/knowledge";
import {
  DEFAULT_VOICE,
  SUPPORTED_VOICES,
  getCopilotModels,
} from "@/lib/copilot/model-router";
import {
  hasLiveInferenceKey,
  hasLiveOpenAiKey,
  isRoutedViaRouteLlmGateway,
} from "@/lib/copilot/openai-client";
import { isLiveWebSearchConfigured } from "@/lib/copilot/web-search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const models = getCopilotModels();

  return NextResponse.json(
    {
      platform: {
        name: "RouteLLM",
        copilotDisplayName: "RouteLLM AI Copilot",
        slogan: "One Gateway. Every Model.",
        organization: "ChanceTEK LLC",
        domain: "https://routellm.us",
      },
      status: {
        openaiConfigured: hasLiveOpenAiKey(),
        inferenceConfigured: hasLiveInferenceKey(),
        routedViaRouteLlmGateway: isRoutedViaRouteLlmGateway(),
        liveWebSearchConfigured: isLiveWebSearchConfigured(),
        vectorStore: "Google Cloud Firestore Vector Search (1536D)",
        vectorCollection: COPILOT_FIRESTORE_COLLECTION,
        vectorNamespace: COPILOT_FIRESTORE_NAMESPACE,
      },
      modalities: {
        textChat: true,
        streamingSse: true,
        realtimeWebRtcVoice: true,
        pushToTalkStt: true,
        textToSpeech: true,
        visionImageAnalysis: true,
        maxImageMb: 8,
        maxAudioMb: 10,
        acceptedImageTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
      },
      voices: {
        default: DEFAULT_VOICE,
        supported: SUPPORTED_VOICES,
        profiles: [
          {
            id: "realtime_voice_primary",
            label: "Realtime 2.1 Mini",
            model: models.realtime_voice_primary,
          },
          {
            id: "realtime_voice_full",
            label: "Realtime 2.1 Pro",
            model: models.realtime_voice_full,
          },
          {
            id: "gpt_live_voice",
            label: "GPT-Live 1.1",
            model: models.gpt_live_voice,
          },
        ],
      },
      models: {
        nlpRouter: models.nlp_router,
        supervisorChat: models.supervisor_chat,
        visionMultimodal: models.vision_multimodal,
        technicalAnalyst: models.technical_analyst,
        realtimePrimary: models.realtime_voice_primary,
        realtimePro: models.realtime_voice_full,
        gptLive: models.gpt_live_voice,
        realtimeStt: models.realtime_transcription,
        recordedStt: models.recorded_stt,
        tts: models.tts,
        embeddings: models.embeddings,
        embeddingDimensions: models.embedding_dimensions,
      },
      agents: SPECIALIST_AGENT_LIST.map((a) => ({
        id: a.id,
        name: a.name,
        shortLabel: a.shortLabel,
        description: a.description,
      })),
      disclosures: {
        aiDisclosure:
          "RouteLLM AI Copilot uses OpenAI Responses & Realtime APIs grounded in RouteLLM's curated knowledge catalog, Cloud Firestore Vector Search, and optional live web search.",
        privacyNotice:
          "Do not upload confidential credentials, private keys, or unredacted sensitive PII. Audio and screenshots are processed transiently to answer your request.",
      },
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}

