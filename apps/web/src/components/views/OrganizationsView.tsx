"use client";

import React, { useEffect, useState } from "react";
import { Building2, Plus, UserPlus, Shield } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { TenantMemberRecord, TenantRole } from "@/lib/types";

export function OrganizationsView() {
  const {
    activeTenantId,
    activeMembership,
    memberships,
    permissions,
    getIdToken,
    createOrganization,
    switchTenant,
  } = useAuthTenant();

  const [orgName, setOrgName] = useState("");
  const [members, setMembers] = useState<TenantMemberRecord[]>([]);
  const [memberUid, setMemberUid] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState<TenantRole>("developer");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canManageMembers =
    permissions.includes("members:manage") &&
    activeMembership?.tenantType === "organization";

  async function loadMembers() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      setMembers(await gatewayApi.listMembers(token, activeTenantId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load members.");
    }
  }

  useEffect(() => {
    void loadMembers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await createOrganization(orgName);
      setOrgName("");
      setFeedback("Isolated organization tenant created and activated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create organization.");
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setError(null);
    setFeedback(null);
    try {
      const token = await getIdToken();
      await gatewayApi.addMember(token, activeTenantId, {
        uid: memberUid.trim(),
        email: memberEmail.trim() || undefined,
        role: memberRole,
      });
      setMemberUid("");
      setMemberEmail("");
      setFeedback("Member added to organization with RBAC role enforcement.");
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add member.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Organizations & Tenants</h1>
        <p className="text-xs text-slate-400 mt-1">
          Personal workspaces are strictly private to one Firebase UID. Create organization tenants
          to collaborate with least-privilege RBAC roles.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
          {feedback}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Create New Organization */}
        <form
          onSubmit={handleCreateOrg}
          className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Create Organization Tenant</h2>
          </div>
          <input
            type="text"
            required
            minLength={2}
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            placeholder="e.g. ChanceTEK Enterprise"
            className="w-full px-3.5 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold transition"
          >
            <Plus className="w-3.5 h-3.5" />
            Provision Isolated Organization
          </button>
        </form>

        {/* Your Authorized Tenants */}
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3">
          <h2 className="text-sm font-semibold text-white">Your Authorized Tenants</h2>
          <div className="space-y-2">
            {memberships.map((m) => (
              <div
                key={m.tenantId}
                className={`p-3 rounded-xl border flex items-center justify-between ${m.tenantId === activeTenantId
                    ? "bg-indigo-500/10 border-indigo-400/40"
                    : "bg-obsidian-950 border-slate-800"
                  }`}
              >
                <div>
                  <p className="text-xs font-medium text-white">{m.tenantName}</p>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {m.tenantId} · {m.tenantType} · role: {m.role}
                  </p>
                </div>
                {m.tenantId !== activeTenantId && (
                  <button
                    type="button"
                    onClick={() => void switchTenant(m.tenantId)}
                    className="px-2.5 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 text-xs text-cyan-300"
                  >
                    Switch
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Active Tenant Members */}
      <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">
              Active Tenant Members ({members.length})
            </h2>
          </div>
          <span className="text-[11px] font-mono text-slate-400">{activeTenantId}</span>
        </div>

        {canManageMembers ? (
          <form onSubmit={handleAddMember} className="grid sm:grid-cols-4 gap-3 pt-1">
            <input
              type="text"
              required
              value={memberUid}
              onChange={(e) => setMemberUid(e.target.value)}
              placeholder="Firebase UID"
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
            <input
              type="email"
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              placeholder="Member email (optional)"
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as TenantRole)}
              className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            >
              <option value="developer">Developer</option>
              <option value="analyst">Analyst</option>
              <option value="billing_manager">Billing Manager</option>
              <option value="viewer">Viewer</option>
              <option value="admin">Administrator</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add Member
            </button>
          </form>
        ) : (
          <p className="text-xs text-slate-500">
            {activeMembership?.tenantType === "personal"
              ? "Personal tenants are strictly single-user private accounts. Switch to an Organization tenant to manage team roles."
              : "Owner or Administrator role is required to invite or change members."}
          </p>
        )}

        <div className="divide-y divide-slate-800/80">
          {members.map((member) => (
            <div key={member.uid} className="py-2.5 flex items-center justify-between text-xs">
              <div>
                <p className="text-white font-medium">
                  {member.displayName || member.email || member.uid}
                </p>
                <p className="text-[11px] font-mono text-slate-500">{member.uid}</p>
              </div>
              <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 uppercase font-mono text-[10px]">
                {member.role} · {member.status}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

