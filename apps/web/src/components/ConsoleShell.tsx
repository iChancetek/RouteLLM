"use client";

import React, { useMemo, useState } from "react";
import {
  Building2,
  ChevronDown,
  Crown,
  Layers,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  Shield,
  User as UserIcon,
  X,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import {
  NAV_GROUPS,
  NavItem,
  filterNavigationByPermissions,
} from "@/lib/navigation";

interface ConsoleShellProps {
  activeSectionId: string;
  onSelectSection: (sectionId: string) => void;
  children: React.ReactNode;
}

export function ConsoleShell({
  activeSectionId,
  onSelectSection,
  children,
}: ConsoleShellProps) {
  const {
    user,
    memberships,
    activeTenantId,
    activeMembership,
    activeRole,
    permissions,
    isPlatformAdmin,
    gatewayError,
    switchTenant,
    refreshTenants,
    signOut,
  } = useAuthTenant();

  const [navSearch, setNavSearch] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);

  const allowedNav = useMemo(
    () => filterNavigationByPermissions(permissions),
    [permissions]
  );

  const filteredNav = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return allowedNav;
    return allowedNav.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }, [allowedNav, navSearch]);

  const groupedNav = useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const group of NAV_GROUPS) {
      const items = filteredNav.filter((n) => n.group === group);
      if (items.length > 0) map.set(group, items);
    }
    return map;
  }, [filteredNav]);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-obsidian-900 border-r border-slate-800/80">
      {/* Brand Header */}
      <div className="px-4 py-4 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-400 flex items-center justify-center text-slate-950 font-bold">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white tracking-tight">RouteLLM</p>
            <p className="text-[10px] uppercase tracking-widest text-slate-400">
              ChanceTEK Cloud
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden text-slate-400 hover:text-white"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Tenant Isolation Switcher */}
      <div className="p-3 border-b border-slate-800/80">
        <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
          Isolated Tenant Scope
        </label>
        <div className="relative">
          <select
            aria-label="Active Tenant"
            value={activeTenantId ?? ""}
            onChange={(e) => void switchTenant(e.target.value)}
            className="w-full appearance-none pl-3 pr-8 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs font-medium text-white focus:outline-none focus:border-cyan-400"
          >
            {memberships.map((m) => (
              <option key={m.tenantId} value={m.tenantId}>
                {m.tenantType === "personal" ? "Personal: " : "Org: "}
                {m.tenantName} ({m.role})
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1">
            {activeMembership?.tenantType === "organization" ? (
              <Building2 className="w-3 h-3 text-indigo-400" />
            ) : (
              <UserIcon className="w-3 h-3 text-cyan-400" />
            )}
            <span className="capitalize">{activeMembership?.tenantType ?? "personal"}</span>
          </span>
          <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono text-[10px] uppercase">
            {activeRole ?? "loading"}
          </span>
        </div>
      </div>

      {/* Nav Search */}
      <div className="px-3 pt-3 pb-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
            placeholder={`Search ${allowedNav.length} sections...`}
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-obsidian-950 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500/60"
          />
        </div>
      </div>

      {/* Role-Filtered 30-Section Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-4">
        {allowedNav.length === 0 ? (
          <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 space-y-2 text-xs text-slate-400">
            <p className="text-slate-300 font-medium">
              {gatewayError ? "Gateway unreachable" : "Loading workspace sections..."}
            </p>
            <p className="text-[11px]">
              {gatewayError
                ? "Verify RouteLLM Gateway connectivity and CORS configuration, then retry."
                : "Resolving tenant permissions & 30 control plane modules."}
            </p>
            <button
              type="button"
              onClick={() => void refreshTenants()}
              className="w-full py-1.5 px-2.5 rounded-lg bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 hover:bg-indigo-500/30 font-medium inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-3 h-3" />
              Retry Connection
            </button>
          </div>
        ) : (
          Array.from(groupedNav.entries()).map(([group, items]) => (
            <div key={group}>
              <p className="px-2 mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {group}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const isActive = item.id === activeSectionId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSection(item.id);
                          setMobileOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition ${
                          isActive
                            ? "bg-indigo-500/20 text-white border border-indigo-400/40 font-medium"
                            : "text-slate-300 hover:bg-obsidian-800/70 hover:text-white border border-transparent"
                        }`}
                      >
                        <span className="truncate">{item.label}</span>
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" title="Live" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </nav>

      {/* User Footer */}
      <div className="p-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-white truncate">
            {user?.displayName || user?.email || "Authenticated User"}
          </p>
          <p className="text-[10px] text-slate-500 font-mono truncate">{user?.uid}</p>
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          title="Sign out"
          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-obsidian-950 text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 lg:px-6 border-b border-slate-800/80 bg-obsidian-900/70 backdrop-blur sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-lg text-slate-300 hover:bg-obsidian-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-300 min-w-0">
              <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="font-mono text-[11px] text-slate-400 truncate">
                {activeTenantId ?? "resolving-tenant..."}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            {isPlatformAdmin && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-300 font-medium">
                <Crown className="w-3 h-3" />
                Platform Admin
              </span>
            )}
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              Firestore Exclusive
            </span>
            <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300">
              Firebase Auth Verified
            </span>
          </div>
        </header>

        {gatewayError && (
          <div className="mx-4 lg:mx-6 mt-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>Gateway notice: {gatewayError}</span>
            <button
              type="button"
              onClick={() => void refreshTenants()}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 font-medium inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              Retry
            </button>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}

