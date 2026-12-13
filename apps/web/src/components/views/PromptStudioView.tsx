"use client";

import React, { useEffect, useState } from "react";
import { FileCode2, Plus, RotateCcw } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { PromptRecord, PromptVersionRecord } from "@/lib/types";

export function PromptStudioView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [prompts, setPrompts] = useState<PromptRecord[]>([]);
  const [activePrompt, setActivePrompt] = useState<PromptRecord | null>(null);
  const [versions, setVersions] = useState<PromptVersionRecord[]>([]);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("Summarize the following {{topic}} for {{audience}}:");
  const [newVersionTemplate, setNewVersionTemplate] = useState("");
  const [changeNote, setChangeNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("projects:write");

  async function load() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const list = await gatewayApi.listPrompts(token, activeTenantId);
      setPrompts(list);
      if (activePrompt) {
        const refreshed = list.find((p) => p.promptId === activePrompt.promptId) ?? null;
        setActivePrompt(refreshed);
        if (refreshed) {
          setVersions(await gatewayApi.listPromptVersions(token, activeTenantId, refreshed.promptId));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load prompts.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function openPrompt(p: PromptRecord) {
    if (!activeTenantId) return;
    setActivePrompt(p);
    const token = await getIdToken();
    const vers = await gatewayApi.listPromptVersions(token, activeTenantId, p.promptId);
    setVersions(vers);
    if (vers[0]) setNewVersionTemplate(vers[0].template);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const res = await gatewayApi.createPrompt(token, activeTenantId, { name, template });
      setName("");
      await load();
      await openPrompt(res.prompt);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create prompt.");
    }
  }

  async function handleAddVersion(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !activePrompt) return;
    try {
      const token = await getIdToken();
      await gatewayApi.addPromptVersion(token, activeTenantId, activePrompt.promptId, {
        template: newVersionTemplate,
        changeNote,
      });
      setChangeNote("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish new version.");
    }
  }

  async function handleRollback(targetVersion: number) {
    if (!activeTenantId || !activePrompt) return;
    const token = await getIdToken();
    await gatewayApi.rollbackPrompt(token, activeTenantId, activePrompt.promptId, targetVersion);
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Prompt Studio</h1>
        <p className="text-xs text-slate-400 mt-1">
          Tenant-private prompt libraries with immutable version history, automatic{" "}
          <code className="text-cyan-300">{"{{variable}}"}</code> extraction, and instant rollback.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="space-y-4">
          {canWrite && (
            <form
              onSubmit={handleCreate}
              className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3"
            >
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">New Versioned Prompt</h2>
              </div>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Prompt name (e.g. Executive Briefing)"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <textarea
                rows={3}
                required
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-500 text-white text-xs font-semibold"
              >
                Create v1 Prompt
              </button>
            </form>
          )}

          <div className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-indigo-400" />
              <h2 className="text-sm font-semibold text-white">Library ({prompts.length})</h2>
            </div>
            {prompts.map((p) => (
              <button
                key={p.promptId}
                type="button"
                onClick={() => void openPrompt(p)}
                className={`w-full text-left p-3 rounded-xl border text-xs ${
                  activePrompt?.promptId === p.promptId
                    ? "bg-indigo-500/15 border-indigo-400/50 text-white"
                    : "bg-obsidian-950 border-slate-800 text-slate-300"
                }`}
              >
                <p className="font-medium">{p.name}</p>
                <p className="font-mono text-[11px] text-slate-400">
                  active: v{p.activeVersion} · latest: v{p.latestVersion}
                </p>
              </button>
            ))}
          </div>
        </div>

        {/* Immutable Versions & Rollback */}
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4">
          <h2 className="text-sm font-semibold text-white">
            {activePrompt ? `${activePrompt.name} — Version History` : "Select a Prompt"}
          </h2>

          {activePrompt && canWrite && (
            <form onSubmit={handleAddVersion} className="space-y-2.5">
              <textarea
                rows={3}
                required
                value={newVersionTemplate}
                onChange={(e) => setNewVersionTemplate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                  placeholder="Change note..."
                  className="flex-1 px-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold"
                >
                  Publish v{activePrompt.latestVersion + 1}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2.5">
            {versions.map((v) => (
              <div
                key={v.version}
                className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-white font-semibold">
                    v{v.version}
                    {activePrompt?.activeVersion === v.version && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                        ACTIVE
                      </span>
                    )}
                  </span>
                  {canWrite && activePrompt?.activeVersion !== v.version && (
                    <button
                      type="button"
                      onClick={() => void handleRollback(v.version)}
                      className="text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 text-[11px]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Rollback
                    </button>
                  )}
                </div>
                <p className="font-mono text-[11px] text-slate-300 whitespace-pre-wrap">
                  {v.template}
                </p>
                {v.variables.length > 0 && (
                  <p className="text-[10px] font-mono text-cyan-300">
                    variables: {v.variables.join(", ")}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

