"use client";

import React, { useEffect, useState } from "react";
import { MessageSquare, Save, Send, Trash2 } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { ApplicationRecord, ConversationMessageItem, ConversationRecord, ModelRegistryEntry } from "@/lib/types";

export function PlaygroundView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [selectedAppId, setSelectedAppId] = useState<string>("");
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [mode, setMode] = useState<"direct" | "auto">("auto");
  const [modelOrAlias, setModelOrAlias] = useState("auto");
  const [systemPrompt, setSystemPrompt] = useState("You are a helpful RouteLLM enterprise assistant.");
  const [title, setTitle] = useState("Untitled Experiment");
  const [messages, setMessages] = useState<ConversationMessageItem[]>([]);
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const [mList, cList, appList] = await Promise.all([
        gatewayApi.listModels(token, activeTenantId, selectedAppId ? { applicationId: selectedAppId } : undefined),
        gatewayApi.listConversations(token, activeTenantId),
        gatewayApi.listApplications(token, activeTenantId, 100).catch(() => [] as ApplicationRecord[]),
      ]);
      setModels(mList.filter((m) => m.enabled));
      setConversations(cList);
      setApplications(appList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load playground.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId, selectedAppId]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !input.trim()) return;
    setRunning(true);
    setError(null);
    const userMsg: ConversationMessageItem = { role: "user", content: input.trim() };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");

    try {
      const token = await getIdToken();
      const wireMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [];
      if (systemPrompt.trim()) wireMessages.push({ role: "system", content: systemPrompt.trim() });
      for (const m of nextHistory) {
        wireMessages.push({ role: m.role, content: m.content });
      }
      const resp = await gatewayApi.invokeChatCompletion(token, activeTenantId, {
        model: modelOrAlias,
        application_id: selectedAppId || undefined,
        messages: wireMessages,
      });
      const assistantMsg: ConversationMessageItem = {
        role: "assistant",
        content: resp.choices[0]?.message?.content ?? "",
        model: resp.model,
        servingProvider: resp.routellm.serving_provider,
        latencyMs: resp.routellm.latency_ms,
        totalTokens: resp.usage.total_tokens,
      };
      setMessages([...nextHistory, assistantMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Playground invocation failed.");
    } finally {
      setRunning(false);
    }
  }

  async function handleSave() {
    if (!activeTenantId || messages.length === 0) return;
    try {
      const token = await getIdToken();
      await gatewayApi.saveConversation(token, activeTenantId, {
        title: title.trim() || "Saved Playground Session",
        mode,
        modelOrAlias,
        systemPrompt,
        messages,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save private conversation.");
    }
  }

  async function handleDelete(id: string) {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.deleteConversation(token, activeTenantId, id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete conversation.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">AI Playground</h1>
          <p className="text-xs text-slate-400 mt-1">
            Interactive multi-turn Direct Mode and Auto Mode experimentation with strictly private
            user-scoped Firestore conversation history.
          </p>
        </div>
        <button
          type="button"
          disabled={messages.length === 0}
          onClick={() => void handleSave()}
          className="px-3.5 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          Save Private Session
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-4 gap-5">
        {/* Private Saved History */}
        <div className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3 h-fit">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-cyan-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Your Private Sessions ({conversations.length})
            </h2>
          </div>
          {conversations.length === 0 ? (
            <p className="text-xs text-slate-500">No saved conversations yet.</p>
          ) : (
            <div className="space-y-1.5">
              {conversations.map((c) => (
                <div
                  key={c.conversationId}
                  className="p-2.5 rounded-lg bg-obsidian-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setTitle(c.title);
                      setMode(c.mode);
                      setModelOrAlias(c.modelOrAlias);
                      setSystemPrompt(c.systemPrompt ?? "");
                      setMessages(c.messages);
                    }}
                    className="text-left min-w-0 flex-1"
                  >
                    <p className="text-white truncate font-medium">{c.title}</p>
                    <p className="text-[10px] font-mono text-slate-500 truncate">
                      {c.mode} · {c.modelOrAlias}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(c.conversationId)}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Interactive Multi-Turn Chat */}
        <div className="lg:col-span-3 p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <select
              value={selectedAppId}
              onChange={(e) => setSelectedAppId(e.target.value)}
              aria-label="Target application for isolated AI provider keys"
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-indigo-500/40 text-xs text-white"
            >
              <option value="">Workspace Playground Keys</option>
              {applications.map((a) => (
                <option key={a.applicationId} value={a.applicationId}>
                  App Keys: {a.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Session title"
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
            <div className="flex rounded-lg bg-obsidian-950 border border-slate-700 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMode("auto");
                  setModelOrAlias("auto");
                }}
                className={`flex-1 py-1.5 rounded-md font-medium ${
                  mode === "auto" ? "bg-indigo-500 text-white" : "text-slate-400"
                }`}
              >
                Auto Mode
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("direct");
                  if (models[0]) setModelOrAlias(`${models[0].servingProvider}/${models[0].modelId}`);
                }}
                className={`flex-1 py-1.5 rounded-md font-medium ${
                  mode === "direct" ? "bg-cyan-500 text-slate-950" : "text-slate-400"
                }`}
              >
                Direct Mode
              </button>
            </div>
            <select
              value={modelOrAlias}
              onChange={(e) => setModelOrAlias(e.target.value)}
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
            >
              {mode === "auto" ? (
                <>
                  <option value="auto">auto (Balanced)</option>
                  <option value="fast">fast (Lowest Latency)</option>
                  <option value="lowest-cost">lowest-cost</option>
                  <option value="quality">quality (Highest)</option>
                  <option value="coding">coding</option>
                  <option value="reasoning">reasoning</option>
                  <option value="long-context">long-context</option>
                </>
              ) : (
                models.map((m) => (
                  <option key={m.entryId} value={`${m.servingProvider}/${m.modelId}`}>
                    {m.servingProvider}/{m.modelId}
                  </option>
                ))
              )}
            </select>
          </div>

          <input
            type="text"
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder="System prompt..."
            className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-800 text-xs text-slate-300"
          />

          <div className="min-h-[260px] max-h-[420px] overflow-y-auto space-y-3 p-3 rounded-xl bg-obsidian-950 border border-slate-800">
            {messages.length === 0 ? (
              <p className="text-xs text-slate-500">
                Start a conversation in Direct Mode or Auto Mode. Every turn logs real Firestore
                usage and native OpenTelemetry traces.
              </p>
            ) : (
              messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-xl text-xs whitespace-pre-wrap ${
                    m.role === "user"
                      ? "bg-indigo-500/15 border border-indigo-500/30 text-white ml-8"
                      : "bg-obsidian-900 border border-slate-800 text-slate-200 mr-8"
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mb-1">
                    <span className="uppercase">{m.role}</span>
                    {m.model && (
                      <span>
                        {m.servingProvider}/{m.model} · {m.latencyMs} ms · {m.totalTokens} tok
                      </span>
                    )}
                  </div>
                  {m.content}
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleSend} className="flex gap-2">
            <input
              type="text"
              required
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask RouteLLM..."
              className="flex-1 px-3.5 py-2.5 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
            <button
              type="submit"
              disabled={running}
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {running ? "Sending..." : "Send"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

