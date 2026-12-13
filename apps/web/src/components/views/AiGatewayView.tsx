"use client";

import React, { useEffect, useState } from "react";
import { Code2, Play, Radio, Terminal } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { ModelRegistryEntry, UsageMeteringRecord } from "@/lib/types";

export function AiGatewayView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [usageList, setUsageList] = useState<UsageMeteringRecord[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("You are a precise enterprise assistant.");
  const [userPrompt, setUserPrompt] = useState("");
  const [streamMode, setStreamMode] = useState(true);
  const [temperature, setTemperature] = useState("0.2");
  const [maxTokens, setMaxTokens] = useState("512");
  const [outputText, setOutputText] = useState("");
  const [reasoningText, setReasoningText] = useState("");
  const [metaSummary, setMetaSummary] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [sdkTab, setSdkTab] = useState<"curl" | "python" | "ts">("python");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const [mList, uList] = await Promise.all([
        gatewayApi.listModels(token, activeTenantId),
        gatewayApi.listUsage(token, activeTenantId),
      ]);
      const enabled = mList.filter((m) => m.enabled);
      setModels(enabled);
      setUsageList(uList);
      if (!selectedModel && enabled.length > 0) {
        setSelectedModel(`${enabled[0].servingProvider}/${enabled[0].modelId}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load gateway catalog.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleInvoke(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !selectedModel.trim() || !userPrompt.trim()) return;
    setRunning(true);
    setError(null);
    setOutputText("");
    setReasoningText("");
    setMetaSummary(null);

    try {
      const token = await getIdToken();
      const messages: Array<{ role: "system" | "user"; content: string }> = [];
      if (systemPrompt.trim()) messages.push({ role: "system", content: systemPrompt.trim() });
      messages.push({ role: "user", content: userPrompt.trim() });

      const basePayload = {
        model: selectedModel.trim(),
        messages,
        temperature: Number(temperature),
        max_tokens: Number(maxTokens) || undefined,
      };

      if (streamMode) {
        let acc = "";
        let accReasoning = "";
        let totalTokens = 0;
        let providerLabel = "";
        for await (const chunk of gatewayApi.streamChatCompletion(token, activeTenantId, basePayload)) {
          const choices = (chunk.choices as Array<{ delta?: { content?: string; reasoning_content?: string } }>) ?? [];
          const delta = choices[0]?.delta;
          if (delta?.content) {
            acc += delta.content;
            setOutputText(acc);
          }
          if (delta?.reasoning_content) {
            accReasoning += delta.reasoning_content;
            setReasoningText(accReasoning);
          }
          const usage = chunk.usage as { total_tokens?: number } | undefined;
          if (usage?.total_tokens) totalTokens = usage.total_tokens;
          const rllm = chunk.routellm as { serving_provider?: string; model_family?: string; request_id?: string } | undefined;
          if (rllm?.serving_provider) {
            providerLabel = `${rllm.serving_provider} (${rllm.model_family}) · ${rllm.request_id}`;
          }
        }
        setMetaSummary(
          `SSE Stream Complete · ${providerLabel || selectedModel} · ${totalTokens} tokens`
        );
      } else {
        const res = await gatewayApi.invokeChatCompletion(token, activeTenantId, basePayload);
        setOutputText(res.choices[0]?.message?.content ?? "");
        setReasoningText(res.choices[0]?.message?.reasoning_content ?? "");
        const costText =
          res.routellm.estimated_cost_usd != null
            ? `$${res.routellm.estimated_cost_usd.toFixed(6)}`
            : "cost unverified";
        setMetaSummary(
          `${res.routellm.serving_provider} (${res.routellm.model_family}) · ${res.routellm.latency_ms} ms · ${res.usage.total_tokens} tokens · ${costText}`
        );
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gateway invocation failed.");
    } finally {
      setRunning(false);
    }
  }

  const exampleModel = selectedModel || "openai/gpt-4o-mini";
  const snippets = {
    curl: `curl -X POST "$ROUTELLM_URL/v1/chat/completions" \\
  -H "Authorization: Bearer rllm_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${exampleModel}","stream":true,"messages":[{"role":"user","content":"Hello RouteLLM"}]}'`,
    python: `from routellm_sdk import RouteLLMClient

client = RouteLLMClient(api_key="rllm_live_YOUR_KEY", base_url="http://127.0.0.1:8000")
resp = client.chat.completions.create(
    model="${exampleModel}",
    messages=[{"role": "user", "content": "Hello RouteLLM"}],
)
print(resp["choices"][0]["message"]["content"])`,
    ts: `import { RouteLLMClient } from "@routellm/sdk";

const client = new RouteLLMClient({ apiKey: "rllm_live_YOUR_KEY", baseUrl: "http://127.0.0.1:8000" });
for await (const chunk of client.streamChatCompletions({
  model: "${exampleModel}",
  messages: [{ role: "user", content: "Hello RouteLLM" }],
})) {
  process.stdout.write(chunk.choices?.[0]?.delta?.content ?? "");
}`,
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Unified AI Gateway</h1>
        <p className="text-xs text-slate-400 mt-1">
          Invoke any authorized provider and model through one OpenAI-compatible & provider-neutral
          endpoint (<code className="text-cyan-300">/v1/chat/completions</code>,{" "}
          <code className="text-cyan-300">/v1/responses</code>,{" "}
          <code className="text-cyan-300">/v1/embeddings</code>) with real Firestore metering.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Live Direct-Mode Test Console */}
        <form
          onSubmit={handleInvoke}
          className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">Direct Mode Gateway Console</h2>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={streamMode}
                onChange={(e) => setStreamMode(e.target.checked)}
                className="accent-cyan-400"
              />
              SSE Stream
            </label>
          </div>

          <div className="grid sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">
                Model (`provider/model` or discovered ID)
              </label>
              <input
                list="tenant-models"
                required
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                placeholder="openai/gpt-4o-mini"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
              />
              <datalist id="tenant-models">
                {models.map((m) => (
                  <option
                    key={m.entryId}
                    value={`${m.servingProvider}/${m.modelId}`}
                  />
                ))}
              </datalist>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Temp</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={temperature}
                  onChange={(e) => setTemperature(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Max Tok</label>
                <input
                  type="number"
                  min="1"
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(e.target.value)}
                  className="w-full px-2 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">System Instruction</label>
            <input
              type="text"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">User Prompt</label>
            <textarea
              required
              rows={4}
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              placeholder="Send a prompt through your RouteLLM Gateway..."
              className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
          </div>

          <button
            type="submit"
            disabled={running}
            className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? "Streaming / Executing..." : "Invoke Unified Gateway"}
          </button>
        </form>

        {/* Normalized Output & SDK Code */}
        <div className="space-y-4">
          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3 min-h-[220px]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-indigo-400" />
                <h2 className="text-sm font-semibold text-white">Normalized Response Output</h2>
              </div>
            </div>
            {metaSummary && (
              <p className="text-[11px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 px-2.5 py-1.5 rounded-lg">
                {metaSummary}
              </p>
            )}
            {reasoningText && (
              <div className="p-2.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-[11px] text-indigo-200 whitespace-pre-wrap">
                <span className="font-mono uppercase text-[10px] text-indigo-400 block mb-1">
                  Reasoning Trace
                </span>
                {reasoningText}
              </div>
            )}
            <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 text-xs text-slate-200 whitespace-pre-wrap min-h-[120px] font-mono">
              {outputText || "Response output will appear here once you invoke a connected model."}
            </div>
          </div>

          {/* SDK Quickstart Snippets */}
          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">Developer SDK Integration</h2>
              </div>
              <div className="flex gap-1 text-[11px]">
                {(["python", "ts", "curl"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setSdkTab(tab)}
                    className={`px-2 py-0.5 rounded font-mono uppercase ${sdkTab === tab
                        ? "bg-indigo-500 text-white"
                        : "bg-obsidian-950 text-slate-400"
                      }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>
            <pre className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 text-[11px] text-slate-300 font-mono overflow-x-auto">
              {snippets[sdkTab]}
            </pre>
          </div>
        </div>
      </div>

      {/* Recent Metered Requests from Firestore */}
      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
        <h2 className="text-sm font-semibold text-white">
          Recent Firestore Usage Metering ({usageList.length})
        </h2>
        {usageList.length === 0 ? (
          <p className="text-xs text-slate-500">
            No metered gateway executions yet for this tenant.
          </p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {usageList.slice(0, 10).map((u) => (
              <div key={u.usageId} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-mono text-white">{u.servingProvider}/{u.modelId}</span>
                  <span className="ml-2 text-[11px] text-slate-400 font-mono">
                    {u.requestId} · {u.status}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-300">
                  {u.inputTokens} in / {u.outputTokens} out ({u.totalTokens} tok) · {u.latencyMs} ms
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

