"use client";

import React, { useEffect, useState } from "react";
import { Box, FolderKanban, Plus, Trash2 } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { ApplicationRecord, ProjectRecord } from "@/lib/types";

const CHANCETEK_SUGGESTED_APPS = [
  "iSydney",
  "iHailey",
  "iCareOS",
  "MRIIQ",
  "Evolvable",
  "ModelIQ",
  "Wyres",
  "ChancellorOS",
  "EliteBooks",
  "ChancellorHR",
  "WorkSpaceIQ",
];

export function ApplicationsView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [apps, setApps] = useState<ApplicationRecord[]>([]);
  const [projectName, setProjectName] = useState("");
  const [appName, setAppName] = useState("");
  const [routingProfile, setRoutingProfile] = useState("balanced");
  const [budget, setBudget] = useState("");
  const [error, setError] = useState<string | null>(null);

  const canWriteProjects = permissions.includes("projects:write");
  const canWriteApps = permissions.includes("applications:write");
  const canDeleteApps = permissions.includes("applications:delete");

  async function load() {
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const [pList, aList] = await Promise.all([
        gatewayApi.listProjects(token, activeTenantId),
        gatewayApi.listApplications(token, activeTenantId),
      ]);
      setProjects(pList);
      setApps(aList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load applications.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.createProject(token, activeTenantId, {
        name: projectName,
        description: "",
        environment: "production",
      });
      setProjectName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project.");
    }
  }

  async function handleCreateApp(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.createApplication(token, activeTenantId, {
        name: appName,
        description: "",
        defaultRoutingProfile: routingProfile,
        monthlyBudgetUsd: budget ? Number(budget) : undefined,
      });
      setAppName("");
      setBudget("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register application.");
    }
  }

  async function handleDeleteApp(appId: string) {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      await gatewayApi.deleteApplication(token, activeTenantId, appId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete application.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Projects & Applications</h1>
        <p className="text-xs text-slate-400 mt-1">
          Dynamically register ChanceTEK or external customer applications in Firestore—each with
          isolated routing profiles, model allowlists, and monthly budgets.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Projects */}
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">Projects ({projects.length})</h2>
          </div>
          {canWriteProjects && (
            <form onSubmit={handleCreateProject} className="flex gap-2">
              <input
                type="text"
                required
                minLength={2}
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="New project name"
                className="flex-1 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>
          )}
          <div className="space-y-2">
            {projects.length === 0 ? (
              <p className="text-xs text-slate-500">No projects registered in this tenant yet.</p>
            ) : (
              projects.map((p) => (
                <div
                  key={p.projectId}
                  className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="text-white font-medium">{p.name}</p>
                    <p className="text-[11px] font-mono text-slate-500">
                      {p.projectId} · {p.environment}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Dynamic Application Registration */}
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4">
          <div className="flex items-center gap-2">
            <Box className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">
              Registered Applications ({apps.length})
            </h2>
          </div>

          {canWriteApps && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {CHANCETEK_SUGGESTED_APPS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAppName(preset)}
                    className="px-2 py-0.5 rounded-md bg-obsidian-950 hover:bg-obsidian-800 border border-slate-700/80 text-[11px] text-slate-300"
                  >
                    + {preset}
                  </button>
                ))}
              </div>
              <form onSubmit={handleCreateApp} className="grid sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  placeholder="Application name"
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                />
                <select
                  value={routingProfile}
                  onChange={(e) => setRoutingProfile(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                >
                  <option value="balanced">Balanced</option>
                  <option value="lowest_cost">Lowest Cost</option>
                  <option value="highest_quality">Highest Quality</option>
                  <option value="lowest_latency">Lowest Latency</option>
                  <option value="coding">Coding</option>
                  <option value="reasoning">Reasoning</option>
                </select>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="Budget $"
                    className="w-full px-2.5 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold shrink-0"
                  >
                    Register
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="space-y-2">
            {apps.length === 0 ? (
              <p className="text-xs text-slate-500">
                No applications registered yet. Use the quick-fill chips or enter any custom app.
              </p>
            ) : (
              apps.map((app) => (
                <div
                  key={app.applicationId}
                  className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="text-white font-medium">{app.name}</p>
                    <p className="text-[11px] font-mono text-slate-500">
                      {app.applicationId} · profile: {app.defaultRoutingProfile}
                      {app.monthlyBudgetUsd != null ? ` · cap: $${app.monthlyBudgetUsd}/mo` : ""}
                    </p>
                  </div>
                  {canDeleteApps && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteApp(app.applicationId)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

