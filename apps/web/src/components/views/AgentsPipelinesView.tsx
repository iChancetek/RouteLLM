"use client";

import React, { useEffect, useState } from "react";
import {
  Bot,
  CheckCircle2,
  GitBranch,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import {
  AgentRecord,
  McpServerRecord,
  McpToolInvokeResponse,
  PipelineExecutionRecord,
  PipelineRecord,
  RoutingProfile,
} from "@/lib/types";

export function AgentsPipelinesView({
  initialTab = "agents",
}: {
  initialTab?: "agents" | "pipelines" | "mcp";
}) {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [tab, setTab] = useState<"agents" | "pipelines" | "mcp">(initialTab);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [pipelines, setPipelines] = useState<PipelineRecord[]>([]);
  const [executions, setExecutions] = useState<PipelineExecutionRecord[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerRecord[]>([]);
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpKey, setMcpKey] = useState("");
  const [mcpAllowedTools, setMcpAllowedTools] = useState("");
  const [mcpRpm, setMcpRpm] = useState("60");
  const [mcpInvokeToolName, setMcpInvokeToolName] = useState("");
  const [mcpInvokeArgs, setMcpInvokeArgs] = useState("{}");
  const [mcpLastResult, setMcpLastResult] = useState<McpToolInvokeResponse | null>(null);

  // Agent form
  const [agentName, setAgentName] = useState("");
  const [agentRole, setAgentRole] = useState("");
  const [agentModel, setAgentModel] = useState("auto");
  const [agentProfile, setAgentProfile] = useState<RoutingProfile>("balanced");
  const [agentSystemPrompt, setAgentSystemPrompt] = useState("");
  const [agentAllowedModels, setAgentAllowedModels] = useState("");
  const [agentBudget, setAgentBudget] = useState("");

  // Pipeline form
  const [pipeName, setPipeName] = useState("");
  const [pipeTopology, setPipeTopology] = useState<PipelineRecord["topology"]>("sequential");
  const [step1Name, setStep1Name] = useState("Planner");
  const [step1Prompt, setStep1Prompt] = useState("Draft an action plan for: {{input}}");
  const [step2Name, setStep2Name] = useState("Reviewer");
  const [step2Prompt, setStep2Prompt] = useState("Review and refine:\n{{previous_output}}");
  const [step2Approval, setStep2Approval] = useState(false);

  // Execution form
  const [runInput, setRunInput] = useState("Summarize multi-tenant isolation requirements.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("applications:write");
  const canInvoke = permissions.includes("gateway:invoke");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const [aList, pList, eList, mList] = await Promise.all([
        gatewayApi.listAgents(token, activeTenantId),
        gatewayApi.listPipelines(token, activeTenantId),
        gatewayApi.listPipelineExecutions(token, activeTenantId),
        gatewayApi.listMcpServers(token, activeTenantId).catch(() => [] as McpServerRecord[]),
      ]);
      setAgents(aList);
      setPipelines(pList);
      setExecutions(eList);
      setMcpServers(mList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load orchestration state.");
    }
  }

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleCreateAgent(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.createAgent(token, activeTenantId, {
        name: agentName,
        roleDescription: agentRole,
        preferredModelOrAlias: agentModel || "auto",
        routingProfile: agentProfile,
        systemPrompt: agentSystemPrompt,
        allowedModels: agentAllowedModels
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        monthlyBudgetUsd: agentBudget ? Number(agentBudget) : null,
      });
      setAgentName("");
      setAgentRole("");
      setAgentSystemPrompt("");
      setAgentAllowedModels("");
      setAgentBudget("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register agent.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAgent(agentId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      await gatewayApi.deleteAgent(token, activeTenantId, agentId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete agent.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatePipeline(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.createPipeline(token, activeTenantId, {
        name: pipeName,
        topology: pipeTopology,
        steps: [
          {
            stepId: "step_1",
            name: step1Name || "Step 1",
            modelOrAlias: "auto",
            promptTemplate: step1Prompt,
            requiresHumanApproval: false,
          },
          {
            stepId: "step_2",
            name: step2Name || "Step 2",
            modelOrAlias: "auto",
            promptTemplate: step2Prompt,
            requiresHumanApproval: step2Approval,
          },
        ],
        maxConcurrency: 3,
      });
      setPipeName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create pipeline.");
    } finally {
      setBusy(false);
    }
  }

  async function handleExecutePipeline(pipelineId: string) {
    if (!activeTenantId || !runInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.executePipeline(token, activeTenantId, pipelineId, {
        inputText: runInput,
        maxTokensPerStep: 512,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pipeline execution failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(executionId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.approvePipelineExecution(token, activeTenantId, executionId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to approve execution.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReject(executionId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.rejectPipelineExecution(token, activeTenantId, executionId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reject execution.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRegisterMcp(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.registerMcpServer(token, activeTenantId, {
        name: mcpName,
        endpointUrl: mcpUrl,
        apiKey: mcpKey.trim() || undefined,
        allowedTools: mcpAllowedTools
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        rateLimitRpm: Number(mcpRpm) || 60,
      });
      setMcpName("");
      setMcpUrl("");
      setMcpKey("");
      setMcpAllowedTools("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register MCP server.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDiscoverMcp(serverId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getIdToken();
      await gatewayApi.discoverMcpTools(token, activeTenantId, serverId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "MCP tools/list discovery failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleInvokeMcp(serverId: string) {
    if (!activeTenantId || !mcpInvokeToolName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const parsedArgs = JSON.parse(mcpInvokeArgs || "{}") as Record<string, unknown>;
      const token = await getIdToken();
      const res = await gatewayApi.invokeMcpTool(token, activeTenantId, serverId, {
        toolName: mcpInvokeToolName.trim(),
        arguments: parsedArgs,
      });
      setMcpLastResult(res);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "MCP tool invocation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteMcp(serverId: string) {
    if (!activeTenantId) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      await gatewayApi.deleteMcpServer(token, activeTenantId, serverId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete MCP server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">
            Agents, Pipelines &amp; Central MCP Gateway
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Register isolated agent identities, multi-agent HITL pipelines, and governed MCP tool
            servers with virtual-key permissions, tool allowlists, and audit trails.
          </p>
        </div>
        <div className="flex gap-1.5 bg-obsidian-900 p-1 rounded-xl border border-slate-800 text-xs">
          {(
            [
              { id: "agents", label: "Agents" },
              { id: "pipelines", label: "Pipelines" },
              { id: "mcp", label: "MCP Gateway" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-lg font-medium ${
                tab === t.id ? "bg-indigo-500 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {tab === "agents" && (
        <div className="space-y-4">
          {canWrite && (
            <form
              onSubmit={handleCreateAgent}
              className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3"
            >
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">Register Tenant Agent</h2>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder="Agent name (e.g. Code Auditor)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
                <input
                  type="text"
                  value={agentModel}
                  onChange={(e) => setAgentModel(e.target.value)}
                  placeholder="Preferred model or alias (auto, coding)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
                />
                <select
                  value={agentProfile}
                  onChange={(e) => setAgentProfile(e.target.value as RoutingProfile)}
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                >
                  <option value="balanced">Balanced</option>
                  <option value="lowest_cost">Lowest Cost</option>
                  <option value="highest_quality">Highest Quality</option>
                  <option value="lowest_latency">Lowest Latency</option>
                  <option value="coding">Coding</option>
                  <option value="reasoning">Reasoning</option>
                </select>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={agentAllowedModels}
                  onChange={(e) => setAgentAllowedModels(e.target.value)}
                  placeholder="Allowed models CSV (optional hard Layer-1 restrict)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={agentBudget}
                  onChange={(e) => setAgentBudget(e.target.value)}
                  placeholder="Monthly budget cap USD (optional)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
              </div>
              <input
                type="text"
                value={agentRole}
                onChange={(e) => setAgentRole(e.target.value)}
                placeholder="Role description"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <textarea
                rows={2}
                value={agentSystemPrompt}
                onChange={(e) => setAgentSystemPrompt(e.target.value)}
                placeholder="Agent system prompt (prepended automatically on pipeline/agent runs)"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Register Agent
                </button>
              </div>
            </form>
          )}

          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2.5">
            <h2 className="text-sm font-semibold text-white">Registered Agents ({agents.length})</h2>
            {agents.length === 0 ? (
              <p className="text-xs text-slate-500">
                No tenant agents registered yet. Create an agent above to bind model allowlists,
                budgets, and routing profiles.
              </p>
            ) : (
              agents.map((ag) => (
                <div
                  key={ag.agentId}
                  className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <p className="text-white font-semibold">{ag.name}</p>
                    <p className="font-mono text-[11px] text-slate-400">
                      {ag.agentId} · pref: {ag.preferredModelOrAlias} · profile: {ag.routingProfile}
                      {ag.allowedModels.length > 0
                        ? ` · allowed: [${ag.allowedModels.join(", ")}]`
                        : ""}
                      {ag.monthlyBudgetUsd != null ? ` · cap: $${ag.monthlyBudgetUsd}/mo` : ""}
                    </p>
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteAgent(ag.agentId)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400"
                      title="Delete agent"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "pipelines" && (
        <div className="space-y-4">
          {canWrite && (
            <form
              onSubmit={handleCreatePipeline}
              className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3"
            >
              <div className="flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">Create Multi-Agent Pipeline</h2>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={pipeName}
                  onChange={(e) => setPipeName(e.target.value)}
                  placeholder="Pipeline name (e.g. Plan & Review Workflow)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
                <select
                  value={pipeTopology}
                  onChange={(e) => setPipeTopology(e.target.value as PipelineRecord["topology"])}
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                >
                  <option value="sequential">Sequential Pipeline</option>
                  <option value="parallel">Parallel Fan-Out (Bounded)</option>
                  <option value="conditional">Conditional Pipeline</option>
                  <option value="consensus">Multi-Model Consensus + Synthesizer</option>
                </select>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={step1Name}
                    onChange={(e) => setStep1Name(e.target.value)}
                    placeholder="Step 1 Name"
                    className="w-full px-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                  />
                  <textarea
                    rows={2}
                    value={step1Prompt}
                    onChange={(e) => setStep1Prompt(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={step2Name}
                    onChange={(e) => setStep2Name(e.target.value)}
                    placeholder="Step 2 Name"
                    className="w-full px-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                  />
                  <textarea
                    rows={2}
                    value={step2Prompt}
                    onChange={(e) => setStep2Prompt(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={step2Approval}
                    onChange={(e) => setStep2Approval(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  Require human approval gate before Step 2
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-indigo-500 text-white font-semibold"
                >
                  Save Pipeline
                </button>
              </div>
            </form>
          )}

          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
            <h2 className="text-sm font-semibold text-white">
              Tenant Pipelines ({pipelines.length})
            </h2>
            {pipelines.length > 0 && canInvoke && (
              <input
                type="text"
                value={runInput}
                onChange={(e) => setRunInput(e.target.value)}
                placeholder="Pipeline task input..."
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
            )}
            {pipelines.length === 0 ? (
              <p className="text-xs text-slate-500">No pipelines created yet.</p>
            ) : (
              pipelines.map((p) => (
                <div
                  key={p.pipelineId}
                  className="p-3.5 rounded-xl bg-obsidian-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <p className="text-white font-semibold">{p.name}</p>
                    <p className="font-mono text-[11px] text-slate-400">
                      {p.pipelineId} · topology: {p.topology} · {p.steps.length} steps
                    </p>
                  </div>
                  {canInvoke && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleExecutePipeline(p.pipelineId)}
                      className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 font-semibold inline-flex items-center gap-1"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Execute
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
            <h2 className="text-sm font-semibold text-white">
              Execution History & Approval Gates ({executions.length})
            </h2>
            {executions.length === 0 ? (
              <p className="text-xs text-slate-500">No pipeline executions yet.</p>
            ) : (
              executions.map((ex) => (
                <div
                  key={ex.executionId}
                  className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-white font-semibold">{ex.pipelineName}</p>
                      <p className="font-mono text-[11px] text-slate-400">
                        {ex.executionId} · {ex.topology} · status:{" "}
                        <span className="text-cyan-300">{ex.status}</span> · {ex.totalTokens} tokens
                      </p>
                    </div>
                    {ex.status === "awaiting_approval" && canWrite && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApprove(ex.executionId)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve & Resume
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReject(ex.executionId)}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 inline-flex items-center gap-1"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                  {ex.finalOutput && (
                    <pre className="p-2.5 rounded-lg bg-obsidian-900 text-slate-300 whitespace-pre-wrap text-[11px]">
                      {ex.finalOutput}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "mcp" && (
        <div className="space-y-4">
          {canWrite && (
            <form
              onSubmit={handleRegisterMcp}
              className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3"
            >
              <div className="flex items-center gap-2">
                <Plug className="w-4 h-4 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">
                  Register MCP Server Behind Central Gateway
                </h2>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder="Server name (e.g. Stripe MCP or Internal CRM)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
                <input
                  type="url"
                  required
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                  placeholder="https://mcp.internal.example.com/rpc"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
                />
                <input
                  type="password"
                  value={mcpKey}
                  onChange={(e) => setMcpKey(e.target.value)}
                  placeholder="Optional MCP auth token (stored in Secret Store)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
                />
                <input
                  type="text"
                  value={mcpAllowedTools}
                  onChange={(e) => setMcpAllowedTools(e.target.value)}
                  placeholder="Allowed tool names (comma-separated, blank = all)"
                  className="sm:col-span-2 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
                />
                <input
                  type="number"
                  min="1"
                  value={mcpRpm}
                  onChange={(e) => setMcpRpm(e.target.value)}
                  placeholder="Rate limit RPM (60)"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Governed MCP Server
              </button>
            </form>
          )}

          <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
            <h2 className="text-sm font-semibold text-white">
              Registered MCP Tool Servers ({mcpServers.length})
            </h2>
            {mcpServers.length === 0 ? (
              <p className="text-xs text-slate-500">
                No MCP servers registered yet. Add any remote or private MCP JSON-RPC endpoint above
                to enforce virtual-key permissions, tool allowlists, RPM limits, and Firestore audit
                trails via <code className="text-cyan-300">POST /v1/mcp/servers/:id/invoke</code>.
              </p>
            ) : (
              <div className="space-y-3">
                {mcpServers.map((srv) => (
                  <div
                    key={srv.serverId}
                    className="p-4 rounded-xl bg-obsidian-950 border border-slate-800 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-white font-semibold">
                          {srv.name}{" "}
                          <span className="font-mono text-[10px] text-cyan-400">
                            ({srv.serverId})
                          </span>
                        </p>
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                          {srv.endpointUrl} · auth: {srv.maskedKey} · RPM: {srv.rateLimitRpm ?? 60} ·
                          calls: {srv.invocationsCount}
                          {srv.allowedTools.length > 0
                            ? ` · allowed tools: ${srv.allowedTools.join(", ")}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {canWrite && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDiscoverMcp(srv.serverId)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center gap-1"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Discover Tools
                          </button>
                        )}
                        {canWrite && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteMcp(srv.serverId)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {srv.discoveredTools.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {srv.discoveredTools.map((t) => (
                          <button
                            key={t.name}
                            type="button"
                            onClick={() => setMcpInvokeToolName(t.name)}
                            className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-mono text-[10.5px]"
                            title={t.description}
                          >
                            {t.name}
                          </button>
                        ))}
                      </div>
                    )}

                    {canInvoke && (
                      <div className="grid sm:grid-cols-3 gap-2 pt-2 border-t border-slate-800">
                        <input
                          type="text"
                          value={mcpInvokeToolName}
                          onChange={(e) => setMcpInvokeToolName(e.target.value)}
                          placeholder="Tool name (e.g. search_docs)"
                          className="px-2.5 py-1.5 rounded-lg bg-obsidian-900 border border-slate-700 text-xs text-white font-mono"
                        />
                        <input
                          type="text"
                          value={mcpInvokeArgs}
                          onChange={(e) => setMcpInvokeArgs(e.target.value)}
                          placeholder='{"query": "routellm"}'
                          className="px-2.5 py-1.5 rounded-lg bg-obsidian-900 border border-slate-700 text-xs text-white font-mono"
                        />
                        <button
                          type="button"
                          disabled={busy || !mcpInvokeToolName.trim()}
                          onClick={() => void handleInvokeMcp(srv.serverId)}
                          className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <Play className="w-3 h-3" />
                          Invoke MCP Tool
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {mcpLastResult && (
              <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 text-xs font-mono">
                <p className="text-emerald-300 mb-1">
                  MCP Result ({mcpLastResult.serverName} / {mcpLastResult.toolName} ·{" "}
                  {mcpLastResult.latencyMs} ms · {mcpLastResult.status})
                </p>
                <pre className="text-slate-300 whitespace-pre-wrap overflow-x-auto text-[11px]">
                  {JSON.stringify(mcpLastResult.result ?? mcpLastResult.error, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

