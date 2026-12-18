import { ProviderPresetDescriptor, RoutingProfile } from "@/lib/types";

export interface SanitizedKeyResult {
  cleaned: string;
  wasSanitized: boolean;
  note?: string;
}

/**
 * Strips accidental env-var prefixes (e.g. `OPENAI_API_KEY=sk-...`),
 * `export ...=`, `Bearer `, surrounding quotes, and whitespace when
 * customers paste a full `.env` line into a provider API key field.
 */
export function sanitizeProviderApiKey(raw: string): SanitizedKeyResult {
  const original = raw;
  let value = raw.trim();
  const reasons: string[] = [];

  if (/^export\s+/i.test(value)) {
    value = value.replace(/^export\s+/i, "").trim();
    reasons.push("removed `export` prefix");
  }

  const envAssignMatch = value.match(/^[A-Z][A-Z0-9_]{2,60}\s*=\s*(.+)$/);
  if (envAssignMatch) {
    value = envAssignMatch[1].trim();
    reasons.push("stripped env variable name prefix");
  }

  if (/^Bearer\s+/i.test(value)) {
    value = value.replace(/^Bearer\s+/i, "").trim();
    reasons.push("removed `Bearer` header prefix");
  }

  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    value = value.slice(1, -1).trim();
    reasons.push("trimmed surrounding quotes");
  }

  const wasSanitized = value !== original.trim() || reasons.length > 0;
  return {
    cleaned: value,
    wasSanitized,
    note:
      reasons.length > 0
        ? `Auto-cleaned pasted key (${reasons.join(", ")}).`
        : undefined,
  };
}

export interface ProviderUrlWarning {
  hostname: string;
  expectedUrl: string;
  message: string;
}

/**
 * Detects when a customer mistakenly types their own website/app URL
 * (for example `https://ichancetek.com`) into a commercial AI provider's
 * Endpoint Base URL instead of the provider's official API endpoint.
 */
export function detectProviderUrlMismatch(
  url: string,
  preset?: ProviderPresetDescriptor | null
): ProviderUrlWarning | null {
  const trimmed = url.trim();
  if (!trimmed || !preset || preset.isSelfHosted) {
    return null;
  }

  let parsedHost = "";
  try {
    parsedHost = new URL(trimmed).hostname.toLowerCase();
  } catch {
    return null;
  }

  const allowedHosts = new Set<string>();
  const candidateUrls = [
    preset.defaultBaseUrl,
    ...Object.values(preset.regionalEndpoints ?? {}),
  ].filter(Boolean) as string[];

  for (const candidate of candidateUrls) {
    try {
      allowedHosts.add(new URL(candidate).hostname.toLowerCase());
    } catch {
      // ignore invalid template url
    }
  }

  if (allowedHosts.size === 0) return null;

  const matchesKnownHost = Array.from(allowedHosts).some((known) => {
    if (parsedHost === known) return true;
    const knownParts = known.split(".");
    const rootDomain =
      knownParts.length >= 2 ? knownParts.slice(-2).join(".") : known;
    return parsedHost.endsWith(`.${rootDomain}`) || parsedHost === rootDomain;
  });

  if (matchesKnownHost) return null;

  const expectedUrl = preset.defaultBaseUrl ?? candidateUrls[0] ?? "";
  return {
    hostname: parsedHost,
    expectedUrl,
    message: `"${parsedHost}" looks like an application or custom domain rather than ${preset.displayName}'s API endpoint (${expectedUrl}). Keep ${preset.displayName}'s API URL here and register your app under Applications.`,
  };
}

export type IntegrationStackId =
  | "openai_ts"
  | "openai_py"
  | "vercel_ai"
  | "langchain"
  | "llamaindex"
  | "openai_agents"
  | "cursor_cline"
  | "copilot_dual"
  | "curl";

export interface AppSetupTemplate {
  id: string;
  label: string;
  tagline: string;
  defaultProfile: RoutingProfile;
  defaultStack: IntegrationStackId;
  suggestedRpm: number;
  suggestedBudgetUsd: number;
  description: string;
}

export const APP_SETUP_TEMPLATES: AppSetupTemplate[] = [
  {
    id: "web_nextjs",
    label: "Web / Next.js App",
    tagline: "OpenAI JS/TS SDK drop-in",
    defaultProfile: "balanced",
    defaultStack: "openai_ts",
    suggestedRpm: 120,
    suggestedBudgetUsd: 100,
    description: "Balanced quality & latency for customer-facing SaaS and web apps.",
  },
  {
    id: "ai_copilot",
    label: "AI Copilot (Chat + Voice)",
    tagline: "Dual-client Gateway + Realtime audio",
    defaultProfile: "balanced",
    defaultStack: "copilot_dual",
    suggestedRpm: 180,
    suggestedBudgetUsd: 150,
    description: "Routes chat, Responses API, vision & embeddings via RouteLLM with optional WebRTC voice.",
  },
  {
    id: "coding_assistant",
    label: "Coding & Dev Assistant",
    tagline: "Frontier coding models + failover",
    defaultProfile: "coding",
    defaultStack: "openai_py",
    suggestedRpm: 60,
    suggestedBudgetUsd: 200,
    description: "Prioritizes high-accuracy code generation, diff reasoning, and tool calling.",
  },
  {
    id: "backend_agent",
    label: "Agent / Workflow Pipeline",
    tagline: "LangChain + MCP Tool Gateway",
    defaultProfile: "highest_quality",
    defaultStack: "langchain",
    suggestedRpm: 90,
    suggestedBudgetUsd: 250,
    description: "Multi-step autonomous agents with automatic retries, fallbacks, and tool governance.",
  },
  {
    id: "high_volume_api",
    label: "High-Volume / Cost-Optimized",
    tagline: "Lowest cost per token + caching",
    defaultProfile: "lowest_cost",
    defaultStack: "curl",
    suggestedRpm: 300,
    suggestedBudgetUsd: 50,
    description: "Routes classification, extraction, and summaries to fast, economical models first.",
  },
];

export interface MultiAppSetupResolution {
  selectedTemplates: AppSetupTemplate[];
  typeLabels: string[];
  recommendedProfile: RoutingProfile;
  recommendedStack: IntegrationStackId;
  recommendedRpm: number;
  recommendedBudgetUsd: number;
  combinedDescription: string;
}

/**
 * Merges 1 or more selected application types into unified routing profile,
 * primary code-snippet stack, RPM, budget, and description recommendations.
 */
export function resolveMultiAppSetupDefaults(
  selectedIds: string[]
): MultiAppSetupResolution {
  const idSet = new Set(selectedIds);
  const selected = APP_SETUP_TEMPLATES.filter((t) => idSet.has(t.id));
  const effective = selected.length > 0 ? selected : [APP_SETUP_TEMPLATES[0]];
  const effectiveIds = new Set(effective.map((t) => t.id));

  let recommendedProfile: RoutingProfile;
  if (effective.length === 1) {
    recommendedProfile = effective[0].defaultProfile;
  } else if (effectiveIds.has("web_nextjs") || effectiveIds.has("ai_copilot")) {
    recommendedProfile = "balanced";
  } else if (
    effectiveIds.has("high_volume_api") &&
    (effectiveIds.has("coding_assistant") || effectiveIds.has("backend_agent"))
  ) {
    recommendedProfile = "balanced";
  } else if (effectiveIds.has("backend_agent")) {
    recommendedProfile = "highest_quality";
  } else {
    recommendedProfile = effective[0].defaultProfile;
  }

  let recommendedStack: IntegrationStackId;
  if (effective.length === 1) {
    recommendedStack = effective[0].defaultStack;
  } else if (effectiveIds.has("ai_copilot")) {
    recommendedStack = "copilot_dual";
  } else if (effectiveIds.has("backend_agent")) {
    recommendedStack = "langchain";
  } else if (effectiveIds.has("web_nextjs")) {
    recommendedStack = "openai_ts";
  } else {
    recommendedStack = effective[0].defaultStack;
  }

  const recommendedRpm = Math.max(...effective.map((t) => t.suggestedRpm));
  const recommendedBudgetUsd = Math.max(...effective.map((t) => t.suggestedBudgetUsd));
  const typeLabels = effective.map((t) => t.label);
  const combinedDescription =
    effective.length === 1
      ? effective[0].description
      : `Combined workload (${typeLabels.join(" + ")}) routing across RouteLLM Gateway.`;

  return {
    selectedTemplates: effective,
    typeLabels,
    recommendedProfile,
    recommendedStack,
    recommendedRpm,
    recommendedBudgetUsd,
    combinedDescription,
  };
}

const APP_TYPES_PREFIX_RE = /^\[Types:\s*([^\]]+)\]\s*/i;

/**
 * Persists multi-select application types cleanly inside the existing Firestore
 * `description` string without altering backend schemas.
 */
export function formatAppDescriptionWithTypes(
  selectedIds: string[],
  customNote?: string
): string {
  const resolved = resolveMultiAppSetupDefaults(selectedIds);
  const note = (customNote ?? "").trim();
  const strippedNote = note.replace(APP_TYPES_PREFIX_RE, "").trim();
  const prefix = `[Types: ${resolved.typeLabels.join(", ")}]`;
  return strippedNote ? `${prefix} ${strippedNote}` : `${prefix} ${resolved.combinedDescription}`;
}

export function parseApplicationTypesFromDescription(description?: string | null): {
  templateIds: string[];
  labels: string[];
  note: string;
} {
  const raw = (description ?? "").trim();
  const match = raw.match(APP_TYPES_PREFIX_RE);
  if (!match) {
    return { templateIds: [], labels: [], note: raw };
  }
  const parsedLabels = match[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const labelToId = new Map(APP_SETUP_TEMPLATES.map((t) => [t.label.toLowerCase(), t.id]));
  const templateIds = parsedLabels
    .map((lbl) => labelToId.get(lbl.toLowerCase()))
    .filter((id): id is string => Boolean(id));
  const note = raw.replace(APP_TYPES_PREFIX_RE, "").trim();
  return { templateIds, labels: parsedLabels, note };
}

export interface AppIntegrationKitInput {
  gatewayUrl: string;
  appName: string;
  applicationId?: string;
  apiKey?: string | null;
  routingProfile?: string;
  applicationTypes?: string[];
}

export interface AppIntegrationKit {
  baseUrlV1: string;
  envSnippet: string;
  snippets: Record<IntegrationStackId, { label: string; language: string; code: string }>;
}

export function buildAppIntegrationKit(
  input: AppIntegrationKitInput
): AppIntegrationKit {
  const cleanGateway = input.gatewayUrl.replace(/\/+$/, "");
  const baseUrlV1 = cleanGateway.endsWith("/v1")
    ? cleanGateway
    : `${cleanGateway}/v1`;
  const keyPlaceholder = input.apiKey?.trim() || "rllm_live_YOUR_VIRTUAL_API_KEY";
  const profile = input.routingProfile || "balanced";
  const appIdLine = input.applicationId
    ? `ROUTELLM_APPLICATION_ID=${input.applicationId}\n`
    : "";
  const typesComment =
    input.applicationTypes && input.applicationTypes.length > 0
      ? `# Application Types: ${input.applicationTypes.join(", ")}\n`
      : "";

  const envSnippet = `# RouteLLM Gateway — ${input.appName}
${typesComment}ROUTELLM_BASE_URL=${baseUrlV1}
ROUTELLM_API_KEY=${keyPlaceholder}
${appIdLine}ROUTELLM_ROUTING_PROFILE=${profile}
# Optional: only required if your app also uses direct OpenAI WebRTC Realtime voice / TTS / STT
# OPENAI_API_KEY=<your-openai-key>`;

  const openaiTs = `// Drop-in replacement for OpenAI SDK in Next.js / Node.js (${input.appName})
import OpenAI from "openai";

export const routellm = new OpenAI({
  baseURL: process.env.ROUTELLM_BASE_URL, // ${baseUrlV1}
  apiKey: process.env.ROUTELLM_API_KEY,
});

const completion = await routellm.chat.completions.create({
  model: "auto", // or an exact model like "openai/gpt-4o-mini"
  messages: [{ role: "user", content: "Hello from ${input.appName}!" }],
  // @ts-expect-error RouteLLM extension field supported by the gateway
  routing_profile: "${profile}",
});

console.log(completion.choices[0]?.message?.content);`;

  const openaiPy = `# Drop-in replacement for OpenAI Python SDK (${input.appName})
import os
from openai import OpenAI

client = OpenAI(
    base_url=os.environ["ROUTELLM_BASE_URL"],  # ${baseUrlV1}
    api_key=os.environ["ROUTELLM_API_KEY"],
)

response = client.chat.completions.create(
    model="auto",  # or an exact model like "openai/gpt-4o-mini"
    messages=[{"role": "user", "content": "Hello from ${input.appName}!"}],
    extra_body={"routing_profile": "${profile}"},
)

print(response.choices[0].message.content)`;

  const vercelAi = `// Vercel AI SDK (@ai-sdk/openai + ai) wired to RouteLLM (${input.appName})
import { createOpenAI } from "@ai-sdk/openai";
import { streamText } from "ai";

const routellm = createOpenAI({
  baseURL: process.env.ROUTELLM_BASE_URL, // ${baseUrlV1}
  apiKey: process.env.ROUTELLM_API_KEY,
});

export async function POST(req: Request) {
  const { messages } = await req.json();
  const result = streamText({
    model: routellm.chat("auto"),
    messages,
  });
  return result.toDataStreamResponse();
}`;

  const langchain = `# LangChain ChatOpenAI — 1-line base_url swap (${input.appName})
import os
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    base_url=os.environ["ROUTELLM_BASE_URL"],  # ${baseUrlV1}
    api_key=os.environ["ROUTELLM_API_KEY"],
    model="auto:floor",  # or "auto:nitro", "anthropic/claude-sonnet-4-6", "google/gemini-2.5-pro"
    extra_body={"routing_profile": "${profile}"},
)

reply = llm.invoke("Summarize our active customer onboarding workflow.")
print(reply.content)`;

  const llamaindex = `# LlamaIndex — 1-line api_base swap (${input.appName})
import os
from llama_index.llms.openai_like import OpenAILike

llm = OpenAILike(
    api_base=os.environ["ROUTELLM_BASE_URL"],  # ${baseUrlV1}
    api_key=os.environ["ROUTELLM_API_KEY"],
    model="auto",  # supports :floor (cheapest), :nitro (fastest), or provider/model slugs
    is_chat_model=True,
)

resp = llm.complete("Explain RouteLLM intelligent model routing in 3 bullets.")
print(resp.text)`;

  const openaiAgents = `# OpenAI Agents SDK — point default client at RouteLLM (${input.appName})
import os
from openai import AsyncOpenAI
from agents import Agent, Runner, set_default_openai_client

set_default_openai_client(
    AsyncOpenAI(
        base_url=os.environ["ROUTELLM_BASE_URL"],  # ${baseUrlV1}
        api_key=os.environ["ROUTELLM_API_KEY"],
    )
)

agent = Agent(
    name="${input.appName} Agent",
    model="auto:nitro",  # fast multi-provider routing with automatic failover
    instructions="You are a concise, accurate enterprise assistant.",
)
result = Runner.run_sync(agent, "Check our production routing status.")
print(result.final_output)`;

  const cursorCline = `// Cursor / Cline / Continue.dev Custom OpenAI-Compatible Provider (${input.appName})
// Settings -> Models -> OpenAI API Key -> Override OpenAI Base URL:
{
  "baseURL": "${baseUrlV1}",
  "apiKey": "${keyPlaceholder}",
  "models": [
    "auto",
    "auto:floor",
    "auto:nitro",
    "auto:coding",
    "anthropic/claude-sonnet-4-6",
    "google/gemini-2.5-pro",
    "deepseek/deepseek-chat"
  ]
}`;

  const copilotDual = `// Recommended for AI Copilots with Chat, Vision, Embeddings + WebRTC Voice (${input.appName})
import OpenAI from "openai";

// 1. Route Chat, Responses API (SSE/Vision/JSON), and Embeddings through RouteLLM
export const routellmClient = new OpenAI({
  baseURL: process.env.ROUTELLM_BASE_URL, // ${baseUrlV1}
  apiKey: process.env.ROUTELLM_API_KEY,
});

// 2. Keep direct OpenAI ONLY for WebRTC Realtime voice / TTS / STT
export const directAudioClient = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});`;

  const curl = `curl ${baseUrlV1}/chat/completions \\
  -H "Authorization: Bearer ${keyPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "auto",
    "routing_profile": "${profile}",
    "messages": [{"role": "user", "content": "Reply with OK if ${input.appName} is connected to RouteLLM."}]
  }'`;

  return {
    baseUrlV1,
    envSnippet,
    snippets: {
      openai_ts: { label: "Next.js / TS", language: "typescript", code: openaiTs },
      openai_py: { label: "Python SDK", language: "python", code: openaiPy },
      vercel_ai: { label: "Vercel AI SDK", language: "typescript", code: vercelAi },
      langchain: { label: "LangChain", language: "python", code: langchain },
      llamaindex: { label: "LlamaIndex", language: "python", code: llamaindex },
      openai_agents: { label: "OpenAI Agents", language: "python", code: openaiAgents },
      cursor_cline: { label: "Cursor / Cline", language: "json", code: cursorCline },
      copilot_dual: { label: "AI Copilot", language: "typescript", code: copilotDual },
      curl: { label: "cURL", language: "bash", code: curl },
    },
  };
}
