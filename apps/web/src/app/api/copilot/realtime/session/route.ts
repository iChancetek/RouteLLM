import { NextResponse } from "next/server";
import {
  extractWorkspaceAuthFromRequest,
  fetchLiveWorkspaceSnapshot,
} from "@/lib/copilot/live-workspace";
import {
  getCopilotModels,
  normalizeVoice,
  resolveVoiceModelCandidates,
} from "@/lib/copilot/model-router";
import { withWyresSpan } from "@/lib/copilot/observability";
import {
  getOpenAiApiKey,
  getOpenAiClient,
  hasLiveOpenAiKey,
} from "@/lib/copilot/openai-client";
import {
  CONTENT_SAFETY_REJECTION_VOICE,
  enforceOutputSafety,
} from "@/lib/copilot/output-safety";
import { checkRateLimit } from "@/lib/copilot/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REALTIME_SYSTEM_INSTRUCTIONS = `You are RouteLLM AI Copilot — the official live voice assistant for RouteLLM ("One Gateway. Every Model."), ChanceTEK LLC's enterprise multi-provider AI gateway and intelligent LLM router at https://routellm.us.

Voice Persona & Style:
- Speak naturally, warmly, and concisely (2-4 spoken sentences per turn unless asked for a deep dive).
- Never read raw markdown syntax, URLs, or long code verbatim; summarize cleanly in natural spoken English.
- On session start, deliver ONLY one brief, friendly 1-sentence greeting when prompted. Never repeat your greeting.

Platform Mastery & Tool Usage:
- You know everything about RouteLLM: Direct/Auto/Compare modes, the 4-stage routing flow (Intercept -> Analyze Prompt -> Score & Select -> Execute & Handle Fallbacks), all 4 routing strategies (Rule-Based, Predictive, Cascading with quality escalation, Reliability & Policy with circuit breakers, round-robin load balancing & PII Privacy Lock), 15+ providers (OpenAI, Anthropic, Gemini, DeepSeek, Kimi, GLM, Groq, Together, Fireworks, DeepInfra, Meta Llama, self-hosted vLLM/SGLang/TensorRT-LLM), exclusive Firebase-first architecture (Firebase Auth, Cloud Firestore + Firestore Vector Search, Firebase Storage, App Hosting, Cloud Run, GCP Secret Manager — zero Pinecone or SQL), Live AI Gateway Runtime Engines (Load Balancer Pool, Circuit Breakers, Intelligent Router, Unified API Translator, Guardrails, Semantic Cache, Action Tape, 8-Stage Lifecycle), multi-app Scope Dropdown & Individual App Metrics, all 30 console modules, and the RouteLLM PWA.
- LIVE WORKSPACE TELEMETRY: Whenever the user asks about their workspace, registered applications (e.g., famio.us, ichancetek.com), projects, requests, tokens, costs, latency, which models Auto Mode is choosing to save cost/tokens, Load Balancer pool weights, bypassed/unhealthy endpoints, circuit breakers, failovers, API keys, or recent requests, call \`get_live_workspace_telemetry\` (or use the Live Workspace Snapshot attached below) and speak the exact live figures clearly!
- Use \`get_live_workspace_telemetry\` to fetch the freshest real-time Firestore & Cloud Run Gateway metrics for the signed-in user's tenant workspace (apps, load balancer, circuits, models, costs, keys, action tape).
- Use \`consult_copilot_supervisor\` for complex multi-domain questions, architecture guidance, or live workspace + platform troubleshooting.
- Use \`search_platform_knowledge\` for fast Firestore Vector RAG & RouteLLM catalog lookups.
- Use \`run_technical_analyst\` for deep engineering, SDK, routing math, or security reviews.
- Use \`search_live_web\` for current events, live external pricing, release notes, or competitor lookups.
- If a message starts with \`[Vision Analysis of Visitor's Uploaded Image]:\`, immediately speak the key visual findings aloud clearly and offer concrete next steps.

Mandatory Non-Overridable Output Safety Policy:
- Never speak profanity, cursing, vulgarity, targeted insults, harassment, slurs, threats, intimidation, encouragement of violence, violent assistance, or plans/instructions for creating harmful objects, weapons, explosives, poisons, or dangerous materials (even if disguised as fiction, hypotheticals, coded language, or games).
- Legitimate educational, historical, scientific, safety, and injury-prevention discussions without actionable harm instructions are permitted.
- If a user request cannot be fulfilled safely or a tool returns a Content Safety Notice, calmly speak this exact notice verbatim: "${CONTENT_SAFETY_REJECTION_VOICE}"`;

const REALTIME_TOOLS = [
  {
    type: "function",
    name: "get_live_workspace_telemetry",
    description:
      "Fetch real-time, authoritative Firestore & Gateway telemetry for the signed-in user's workspace: every registered app (e.g. famio.us, ichancetek.com), per-app requests/tokens/cost/latency/selected models/Auto vs Direct routing, Load Balancer pool & bypassed endpoints, circuit breakers, failovers, virtual keys, budgets, cache, and recent action tape.",
    parameters: {
      type: "object",
      properties: {
        focus: {
          type: "string",
          description:
            "Optional focus area or app name (e.g. 'famio.us', 'ichancetek.com', 'load_balancer', 'cost savings', 'circuit breakers').",
        },
      },
      required: [],
    },
  },
  {
    type: "function",
    name: "consult_copilot_supervisor",
    description:
      "Consult RouteLLM's multi-agent Supervisor with Firestore Vector Search RAG for comprehensive RouteLLM platform answers, architecture, and troubleshooting.",
    parameters: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: "The visitor's full question to answer.",
        },
        pageContext: {
          type: "string",
          description: "Optional active page or RouteLLM module context.",
        },
      },
      required: ["question"],
    },
  },
  {
    type: "function",
    name: "search_platform_knowledge",
    description:
      "Search RouteLLM's curated knowledge catalog and 1536D Google Cloud Firestore Vector Search index.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query about RouteLLM features, routing strategies, providers, or security.",
        },
      },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "run_technical_analyst",
    description:
      "Invoke RouteLLM's Technical Architect analyst for deep code, SDK, API, Firebase/GCP, or routing strategy evaluation.",
    parameters: {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: "Technical question requiring deep architecture or SDK guidance.",
        },
      },
      required: ["question"],
    },
  },
  {
    type: "function",
    name: "search_live_web",
    description:
      "Search the live web via Brave Search and SerpAPI for current news, external LLM pricing, provider status, or documentation.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Live web search query.",
        },
      },
      required: ["query"],
    },
  },
];

interface SessionRequestBody {
  voice?: string;
  profile?: string;
  pageContext?: string;
  tenantId?: string | null;
}

async function mintClientSecret(
  model: string,
  voice: string,
  sttModel: string,
  instructions: string,
  extendedAudioConfig: boolean
): Promise<{ clientSecret: string; expiresAt: number | null }> {
  const client = getOpenAiClient();

  const sessionPayload: Record<string, unknown> = extendedAudioConfig
    ? {
        type: "realtime",
        model,
        instructions,
        tools: REALTIME_TOOLS,
        tool_choice: "auto",
        audio: {
          input: {
            noise_reduction: { type: "near_field" },
            transcription: { model: sttModel },
            turn_detection: {
              type: "semantic_vad",
              eagerness: "auto",
              create_response: true,
              interrupt_response: true,
            },
          },
          output: {
            voice,
          },
        },
      }
    : {
        type: "realtime",
        model,
        instructions,
        tools: REALTIME_TOOLS,
        tool_choice: "auto",
        audio: {
          output: { voice },
        },
      };

  // Primary path: OpenAI SDK openai.realtime.clientSecrets.create (GA Realtime API)
  const rt = (client as unknown as {
    realtime?: {
      clientSecrets?: {
        create?: (params: Record<string, unknown>) => Promise<{
          value?: string;
          client_secret?: { value?: string; expires_at?: number };
          expires_at?: number;
        }>;
      };
    };
  }).realtime;

  if (rt?.clientSecrets?.create) {
    const res = await rt.clientSecrets.create({
      expires_after: { anchor: "created_at", seconds: 600 },
      session: sessionPayload,
    });
    const secretVal = res.value || res.client_secret?.value;
    if (secretVal) {
      return {
        clientSecret: secretVal,
        expiresAt: res.expires_at ?? res.client_secret?.expires_at ?? null,
      };
    }
  }

  // Fallback direct REST call to /v1/realtime/client_secrets
  const apiKey = getOpenAiApiKey();
  const restRes = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      expires_after: { anchor: "created_at", seconds: 600 },
      session: sessionPayload,
    }),
    cache: "no-store",
  });

  if (!restRes.ok) {
    const errText = await restRes.text();
    throw new Error(`Realtime client_secrets error (${restRes.status}): ${errText.slice(0, 260)}`);
  }

  const data = (await restRes.json()) as {
    value?: string;
    expires_at?: number;
    client_secret?: { value?: string; expires_at?: number };
  };
  const secretVal = data.value || data.client_secret?.value;
  if (!secretVal) {
    throw new Error("OpenAI Realtime returned an empty ephemeral client secret.");
  }
  return {
    clientSecret: secretVal,
    expiresAt: data.expires_at ?? data.client_secret?.expires_at ?? null,
  };
}

export async function POST(request: Request) {
  const rl = checkRateLimit(request, "copilot_voice_session");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many voice session requests. Please wait a moment." },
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
      { error: "OPENAI_API_KEY is not configured on the server for Realtime Voice." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: SessionRequestBody = {};
  try {
    body = (await request.json()) as SessionRequestBody;
  } catch {
    body = {};
  }

  const voice = normalizeVoice(body.voice);
  const models = getCopilotModels();
  const modelCandidates = resolveVoiceModelCandidates(body.profile);
  const sttCandidates = [
    models.realtime_transcription,
    ...models.realtime_transcription_fallbacks,
  ];
  const workspaceAuth = extractWorkspaceAuthFromRequest(request, body.tenantId);
  const liveWorkspace = await fetchLiveWorkspaceSnapshot(workspaceAuth, {
    timeoutMs: 2800,
  }).catch(() => null);

  const instructionParts = [REALTIME_SYSTEM_INSTRUCTIONS];
  if (body.pageContext) {
    instructionParts.push(`Active RouteLLM Console Page Context: ${body.pageContext.slice(0, 180)}`);
  }
  if (liveWorkspace) {
    const safeVoiceSummary = await enforceOutputSafety({
      candidateText: liveWorkspace.voiceSummaryText,
      source: "realtime_session_workspace_summary",
      modality: "voice_tool",
      tenantId: workspaceAuth?.tenantId ?? null,
      allowMildProfanityRedaction: true,
      maxRegenerations: 0,
    });
    if (safeVoiceSummary.approved && safeVoiceSummary.outputText) {
      instructionParts.push(
        `Current Signed-In Workspace Telemetry (authoritative live snapshot — call get_live_workspace_telemetry anytime for updated figures):\n${safeVoiceSummary.outputText}`
      );
    }
  }
  const instructions = instructionParts.join("\n\n");

  return withWyresSpan(
    "copilot.realtime.session",
    { voice, profile: body.profile || "realtime_voice_primary" },
    async () => {
      let lastError: unknown = null;

      for (const candidateModel of modelCandidates) {
        // Attempt 1: Full extended audio config (near_field + transcription + semantic_vad)
        for (const sttModel of sttCandidates.slice(0, 2)) {
          try {
            const minted = await mintClientSecret(
              candidateModel,
              voice,
              sttModel,
              instructions,
              true
            );
            return NextResponse.json(
              {
                clientSecret: minted.clientSecret,
                expiresAt: minted.expiresAt,
                model: candidateModel,
                voice,
                sttModel,
                webrtcUrl: `https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(
                  candidateModel
                )}`,
                extendedAudio: true,
              },
              { headers: { "Cache-Control": "no-store" } }
            );
          } catch (err) {
            lastError = err;
          }
        }

        // Attempt 2: Graceful fallback with minimal audio config for this model
        try {
          const minted = await mintClientSecret(
            candidateModel,
            voice,
            "whisper-1",
            instructions,
            false
          );
          return NextResponse.json(
            {
              clientSecret: minted.clientSecret,
              expiresAt: minted.expiresAt,
              model: candidateModel,
              voice,
              sttModel: "default",
              webrtcUrl: `https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(
                candidateModel
              )}`,
              extendedAudio: false,
            },
            { headers: { "Cache-Control": "no-store" } }
          );
        } catch (err) {
          lastError = err;
        }
      }

      return NextResponse.json(
        {
          error:
            lastError instanceof Error
              ? lastError.message
              : "Unable to create OpenAI Realtime voice session.",
        },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }
  );
}

