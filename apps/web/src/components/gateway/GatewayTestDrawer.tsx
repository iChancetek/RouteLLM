"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Loader2,
  Play,
  Terminal,
  X,
} from "lucide-react";
import { ApplicationRecord, ModelRegistryEntry, RoutingProfile } from "@/lib/types";

const QUICK_PROMPTS = [
  {
    label: "Simple Classification",
    text: "Classify the sentiment of this customer review as Positive, Neutral, or Negative: 'RouteLLM made switching between AI providers effortless.'",
  },
  {
    label: "Architecture Analysis",
    text: "Analyze step-by-step the architectural trade-offs between cascading model routing and predictive learned routing at 500 RPS.",
  },
  {
    label: "TypeScript Utility",
    text: "Write a concise TypeScript function with exponential backoff retry for an OpenAI-compatible client.",
  },
];

export interface GatewayTestDrawerProps {
  open: boolean;
  gatewayUrl: string;
  models: ModelRegistryEntry[];
  applications?: ApplicationRecord[];
  testApplicationId?: string;
  onTestApplicationIdChange?: (appId: string) => void;
  routingMode: "auto" | "direct";
  onRoutingModeChange: (mode: "auto" | "direct") => void;
  routingProfile: RoutingProfile;
  onRoutingProfileChange: (profile: RoutingProfile) => void;
  selectedModel: string;
  onSelectedModelChange: (model: string) => void;
  systemPrompt: string;
  onSystemPromptChange: (val: string) => void;
  userPrompt: string;
  onUserPromptChange: (val: string) => void;
  streamMode: boolean;
  onStreamModeChange: (val: boolean) => void;
  temperature: string;
  onTemperatureChange: (val: string) => void;
  maxTokens: string;
  onMaxTokensChange: (val: string) => void;
  running: boolean;
  outputText: string;
  reasoningText: string;
  metaSummary: string | null;
  lastExecutedRequestId: string | null;
  error: string | null;
  onInvoke: (e: React.FormEvent) => void;
  onInspectLastRequest: (requestId: string) => void;
  onClose: () => void;
}

/**
 * On-demand slide-over developer test console & SDK integration snippets.
 * Preserves 100% of existing Gateway invocation, SSE streaming, Auto/Direct routing,
 * and SDK code generation while keeping the primary Operations Center clean.
 */
export function GatewayTestDrawer({
  open,
  gatewayUrl,
  models,
  applications = [],
  testApplicationId = "",
  onTestApplicationIdChange,
  routingMode,
  onRoutingModeChange,
  routingProfile,
  onRoutingProfileChange,
  selectedModel,
  onSelectedModelChange,
  systemPrompt,
  onSystemPromptChange,
  userPrompt,
  onUserPromptChange,
  streamMode,
  onStreamModeChange,
  temperature,
  onTemperatureChange,
  maxTokens,
  onMaxTokensChange,
  running,
  outputText,
  reasoningText,
  metaSummary,
  lastExecutedRequestId,
  error,
  onInvoke,
  onInspectLastRequest,
  onClose,
}: GatewayTestDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<"console" | "sdk">("console");
  const [sdkTab, setSdkTab] = useState<
    "openai" | "python" | "langchain" | "llamaindex" | "vercel" | "agents" | "cursor" | "ts" | "curl"
  >("openai");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const exampleModel =
    routingMode === "auto" ? "auto" : selectedModel || "openai/gpt-4o-mini";

  const snippets: Record<
    "openai" | "python" | "langchain" | "llamaindex" | "vercel" | "agents" | "cursor" | "ts" | "curl",
    string
  > = {
    openai: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${gatewayUrl}/v1",
  apiKey: process.env.ROUTELLM_API_KEY, // rllm_live_...
});

// Supports canonical slugs (anthropic/claude-sonnet-4-6, google/gemini-2.5-pro, xai/grok-3)
// and OpenRouter-style routing suffixes: "auto:floor" (cheapest), "auto:nitro" (fastest)
const res = await client.chat.completions.create({
  model: "${exampleModel}",
  messages: [{ role: "user", content: "Hello RouteLLM Gateway" }],
});`,
    python: `from openai import OpenAI

client = OpenAI(
    base_url="${gatewayUrl}/v1",
    api_key="rllm_live_YOUR_KEY",
)
# Try "auto:floor" (cheapest), "auto:nitro" (fastest), or "google/gemini-2.5-pro"
resp = client.chat.completions.create(
    model="${exampleModel}",
    messages=[{"role": "user", "content": "Hello RouteLLM Gateway"}],
)
print(resp.choices[0].message.content)`,
    langchain: `import { ChatOpenAI } from "@langchain/openai";

// 1-line baseURL swap for LangChain.js (or openai_api_base in Python langchain-openai)
const llm = new ChatOpenAI({
  model: "${exampleModel}", // or "auto:floor", "anthropic/claude-sonnet-4-6"
  apiKey: process.env.ROUTELLM_API_KEY,
  configuration: {
    baseURL: "${gatewayUrl}/v1",
  },
});

const reply = await llm.invoke("Summarize our multi-provider failover posture.");`,
    llamaindex: `from llama_index.llms.openai_like import OpenAILike

# 1-line drop-in for LlamaIndex RAG & Agent workflows
llm = OpenAILike(
    model="${exampleModel}",  # or "auto:nitro", "deepseek/deepseek-chat"
    api_base="${gatewayUrl}/v1",
    api_key="rllm_live_YOUR_KEY",
    is_chat_model=True,
)
print(llm.complete("Compare semantic caching vs prompt caching."))`,
    vercel: `import { createOpenAI } from "@ai-sdk/openai";
import { streamText } from "ai";

// 1-line drop-in for Vercel AI SDK (Next.js App Router)
const routellm = createOpenAI({
  baseURL: "${gatewayUrl}/v1",
  apiKey: process.env.ROUTELLM_API_KEY,
});

const result = streamText({
  model: routellm("${exampleModel}"), // or "auto:floor", "openai:nitro"
  prompt: "Draft a concise release summary.",
});`,
    agents: `import OpenAI from "openai";
import { Agent, run, setDefaultOpenAIClient } from "@openai/agents";

// Route every OpenAI Agents SDK turn through RouteLLM Gateway
setDefaultOpenAIClient(
  new OpenAI({
    baseURL: "${gatewayUrl}/v1",
    apiKey: process.env.ROUTELLM_API_KEY,
  })
);

const opsAgent = new Agent({
  name: "OpsRouterAgent",
  model: "${exampleModel}",
  instructions: "You are a production reliability assistant.",
});
const out = await run(opsAgent, "Audit provider latencies.");`,
    cursor: `// Cursor / Cline / Continue.dev — 1-line OpenAI-Compatible Base URL swap
// 1. Settings → Models → Override OpenAI Base URL:
//    ${gatewayUrl}/v1
// 2. API Key:
//    rllm_live_YOUR_KEY
// 3. Add custom model slug(s):
//    "auto:coding"  |  "auto:nitro"  |  "auto:floor"
//    "anthropic/claude-sonnet-4-6"  |  "google/gemini-2.5-pro"  |  "xai/grok-3"`,
    ts: `import { RouteLLMClient } from "@routellm/sdk";

const client = new RouteLLMClient({
  apiKey: process.env.ROUTELLM_API_KEY!,
  baseUrl: "${gatewayUrl}",
});

const res = await client.chatCompletions({
  model: "${exampleModel}",
  routing_profile: "${routingProfile}",
  messages: [{ role: "user", content: "Hello RouteLLM Gateway" }],
});`,
    curl: `curl -X POST "${gatewayUrl}/v1/chat/completions" \\
  -H "Authorization: Bearer rllm_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${exampleModel}","routing_profile":"${routingProfile}","messages":[{"role":"user","content":"Hello RouteLLM"}]}'`,
  };

  function handleCopy(id: string, value: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Test Gateway and SDK Integration"
        className="w-full max-w-2xl h-full bg-white dark:bg-[#0B0F1A] border-l border-slate-200 dark:border-white/[0.08] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              Test Gateway &amp; SDK Integration
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Send a live request through the production pipeline or copy client snippets
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close test console"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 dark:border-white/[0.08] flex items-center gap-6">
          <button
            type="button"
            onClick={() => setDrawerTab("console")}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors inline-flex items-center gap-2 ${
              drawerTab === "console"
                ? "border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-400"
                : "border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Terminal className="w-4 h-4" />
            Live Invocation Console
          </button>
          <button
            type="button"
            onClick={() => setDrawerTab("sdk")}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors inline-flex items-center gap-2 ${
              drawerTab === "sdk"
                ? "border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-400"
                : "border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Code2 className="w-4 h-4" />
            OpenAI SDK &amp; cURL
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {drawerTab === "console" ? (
            <>
              <form onSubmit={onInvoke} className="space-y-4">
                {/* Target Application (Strict Per-App Provider Key Isolation) */}
                {applications.length > 0 && onTestApplicationIdChange && (
                  <label className="block">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Target Application (Uses That App&apos;s Own AI Provider Keys)
                    </span>
                    <select
                      value={testApplicationId}
                      onChange={(e) => onTestApplicationIdChange(e.target.value)}
                      className="mt-1.5 w-full h-10 px-3 rounded-lg border border-indigo-300 dark:border-cyan-500/35 bg-white dark:bg-[#0D121F] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    >
                      <option value="">Workspace / Console Playground Keys</option>
                      {applications.map((a) => (
                        <option key={a.applicationId} value={a.applicationId}>
                          {a.name} ({a.applicationId})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {/* Auto vs Direct Toggle */}
                <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.06]">
                  {(
                    [
                      { id: "auto", label: "Auto Intelligent Routing" },
                      { id: "direct", label: "Direct Model Pin" },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onRoutingModeChange(mode.id)}
                      className={`py-2 px-3 rounded-md text-xs font-medium transition-colors ${
                        routingMode === mode.id
                          ? "bg-white dark:bg-white/[0.1] text-slate-900 dark:text-white shadow-xs"
                          : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {/* Routing Profile or Target Model */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {routingMode === "auto" ? (
                    <label className="block">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Routing Profile
                      </span>
                      <select
                        value={routingProfile}
                        onChange={(e) => onRoutingProfileChange(e.target.value as RoutingProfile)}
                        className="mt-1.5 w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      >
                        <option value="balanced">Balanced (Cost + Quality + Speed)</option>
                        <option value="lowest_cost">Lowest Cost</option>
                        <option value="lowest_latency">Lowest Latency</option>
                        <option value="highest_quality">Highest Quality</option>
                        <option value="coding">Coding Specialist</option>
                        <option value="reasoning">Deep Reasoning</option>
                      </select>
                    </label>
                  ) : (
                    <label className="block">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Target Model (provider/model)
                      </span>
                      <input
                        list="gateway-test-models"
                        value={selectedModel}
                        onChange={(e) => onSelectedModelChange(e.target.value)}
                        placeholder="openai/gpt-4o-mini"
                        className="mt-1.5 w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                      <datalist id="gateway-test-models">
                        {models.map((m) => (
                          <option
                            key={`${m.servingProvider}/${m.modelId}`}
                            value={`${m.servingProvider}/${m.modelId}`}
                          />
                        ))}
                      </datalist>
                    </label>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="block">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Temperature
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="2"
                        value={temperature}
                        onChange={(e) => onTemperatureChange(e.target.value)}
                        className="mt-1.5 w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Max Tokens
                      </span>
                      <input
                        type="number"
                        min="16"
                        max="16384"
                        value={maxTokens}
                        onChange={(e) => onMaxTokensChange(e.target.value)}
                        className="mt-1.5 w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </label>
                  </div>
                </div>

                <label className="block">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    System Prompt
                  </span>
                  <input
                    type="text"
                    value={systemPrompt}
                    onChange={(e) => onSystemPromptChange(e.target.value)}
                    className="mt-1.5 w-full h-10 px-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </label>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      User Prompt
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_PROMPTS.map((qp) => (
                        <button
                          key={qp.label}
                          type="button"
                          onClick={() => onUserPromptChange(qp.text)}
                          className="px-2 py-0.5 rounded-md text-xs font-medium border border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
                        >
                          {qp.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={4}
                    value={userPrompt}
                    onChange={(e) => onUserPromptChange(e.target.value)}
                    placeholder="Enter a prompt to route through the live gateway..."
                    className="w-full p-3 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D121F] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  {routingMode === "direct" ? (
                    <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={streamMode}
                        onChange={(e) => onStreamModeChange(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      Stream Server-Sent Events (SSE)
                    </label>
                  ) : (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Auto mode runs full prompt analysis, candidate scoring &amp; failover.
                    </span>
                  )}

                  <button
                    type="submit"
                    disabled={running || !userPrompt.trim()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium transition-colors"
                  >
                    {running ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Routing Request...
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4" />
                        Send Live Request
                      </>
                    )}
                  </button>
                </div>
              </form>

              {error && (
                <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-500/25 bg-red-50 dark:bg-red-500/10 text-sm text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              {(outputText || reasoningText || metaSummary) && (
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.02] p-4 space-y-3">
                  {metaSummary && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-white/[0.06]">
                      <span className="text-xs font-mono text-slate-700 dark:text-slate-300">
                        {metaSummary}
                      </span>
                      {lastExecutedRequestId && (
                        <button
                          type="button"
                          onClick={() => onInspectLastRequest(lastExecutedRequestId)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Inspect 8-Stage Lifecycle
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  {reasoningText && (
                    <div className="p-3 rounded-lg bg-white dark:bg-[#0D121F] border border-slate-200/80 dark:border-white/[0.06]">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Reasoning Trace
                      </div>
                      <pre className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-mono leading-relaxed">
                        {reasoningText}
                      </pre>
                    </div>
                  )}
                  {outputText && (
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                        Normalized Response
                      </div>
                      <div className="text-sm text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                        {outputText}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.02] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Unified OpenAI-Compatible Base URL
                  </div>
                  <div className="text-sm font-mono text-slate-900 dark:text-slate-100 truncate mt-0.5">
                    {gatewayUrl}/v1
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy("endpoint", `${gatewayUrl}/v1`)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] shrink-0"
                >
                  {copiedId === "endpoint" ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy URL
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] p-0.5 gap-0.5">
                  {(
                    [
                      { id: "openai", label: "OpenAI JS/TS" },
                      { id: "python", label: "Python" },
                      { id: "langchain", label: "LangChain" },
                      { id: "llamaindex", label: "LlamaIndex" },
                      { id: "vercel", label: "Vercel AI" },
                      { id: "agents", label: "Agents SDK" },
                      { id: "cursor", label: "Cursor / Cline" },
                      { id: "ts", label: "RouteLLM SDK" },
                      { id: "curl", label: "cURL" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSdkTab(t.id)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                        sdkTab === t.id
                          ? "bg-white dark:bg-white/[0.1] text-slate-900 dark:text-white shadow-xs"
                          : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => handleCopy(sdkTab, snippets[sdkTab])}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06]"
                >
                  {copiedId === sdkTab ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Code
                    </>
                  )}
                </button>
              </div>

              <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto border border-slate-800">
                {snippets[sdkTab]}
              </pre>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

