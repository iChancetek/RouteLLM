"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Bot,
  Box,
  Building2,
  ChevronDown,
  Columns2,
  Command,
  Cpu,
  CreditCard,
  Crown,
  Database,
  DollarSign,
  FileCode2,
  FileSearch,
  FlaskConical,
  Gauge,
  GitBranch,
  GitFork,
  KeyRound,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Plug,
  Radar,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Store,
  Terminal,
  User as UserIcon,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { ThemeToggle } from "@/context/ThemeContext";
import {
  NAV_GROUPS,
  NavItem,
  filterNavigationByPermissions,
  getNavItemById,
} from "@/lib/navigation";

const SECTION_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  overview: LayoutDashboard,
  "ai-gateway": Terminal,
  "model-marketplace": Store,
  "model-registry": Cpu,
  providers: Plug,
  "intelligent-router": GitFork,
  "routing-policies": SlidersHorizontal,
  "model-intelligence": Sparkles,
  "compare-models": Columns2,
  "ai-playground": Wand2,
  "prompt-studio": FileCode2,
  "context-intelligence": FileSearch,
  "vector-search": Database,
  "multimodal-engine": Zap,
  agents: Bot,
  pipelines: GitBranch,
  applications: Box,
  organizations: Building2,
  "api-management": KeyRound,
  usage: BarChart3,
  "cost-intelligence": DollarSign,
  billing: CreditCard,
  evaluations: FlaskConical,
  benchmarks: Gauge,
  "cache-management": Radar,
  security: Lock,
  governance: ShieldAlert,
  observability: Activity,
  "audit-logs": ScrollText,
  settings: Settings,
};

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
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");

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

  const paletteMatches = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return allowedNav.slice(0, 10);
    return allowedNav
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [allowedNav, paletteQuery]);

  const groupedNav = useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const group of NAV_GROUPS) {
      const items = filteredNav.filter((n) => n.group === group);
      if (items.length > 0) map.set(group, items);
    }
    return map;
  }, [filteredNav]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        setPaletteQuery("");
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const currentNav = getNavItemById(activeSectionId);
  const initials = (user?.displayName || user?.email || "RL")
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? "")
    .join("");

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white/90 dark:bg-[#050811]/90 backdrop-blur-2xl border-r border-slate-900/[0.08] dark:border-white/[0.06] transition-colors duration-200">
      {/* Brand Header */}
      <div className="px-4 h-16 border-b border-slate-900/[0.07] dark:border-white/[0.06] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 via-cyan-500 to-emerald-400 p-[1px] shadow-md shadow-indigo-500/20">
            <div className="w-full h-full rounded-[10px] bg-white dark:bg-[#050811] flex items-center justify-center">
              <Layers className="w-4 h-4 text-indigo-600 dark:text-cyan-300" />
            </div>
          </div>
          <div>
            <p className="font-display text-sm font-semibold text-slate-950 dark:text-white tracking-tight">
              Route<span className="text-indigo-600 dark:text-cyan-400">LLM</span>
            </p>
            <p className="text-[9.5px] font-mono uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
              ChanceTEK Cloud
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tenant Isolation Switcher */}
      <div className="p-3.5 border-b border-slate-900/[0.07] dark:border-white/[0.06] shrink-0">
        <label className="block text-[9.5px] font-mono font-semibold uppercase tracking-[0.16em] text-slate-500 mb-1.5">
          Tenant Isolation Scope
        </label>
        <div className="relative">
          <select
            aria-label="Active Tenant"
            value={activeTenantId ?? ""}
            onChange={(e) => void switchTenant(e.target.value)}
            className="w-full appearance-none pl-3 pr-8 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-white/[0.03] dark:hover:bg-white/[0.05] border border-slate-200 dark:border-white/[0.09] text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 dark:focus:border-cyan-400/70 transition"
          >
            {memberships.map((m) => (
              <option
                key={m.tenantId}
                value={m.tenantId}
                className="bg-white dark:bg-[#070B14] text-slate-900 dark:text-white"
              >
                {m.tenantType === "personal" ? "Personal: " : "Org: "}
                {m.tenantName} ({m.role})
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            {activeMembership?.tenantType === "organization" ? (
              <Building2 className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
            ) : (
              <UserIcon className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
            )}
            <span className="capitalize text-slate-700 dark:text-slate-300 font-medium">
              {activeMembership?.tenantType ?? "personal"}
            </span>
          </span>
          <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-400/25 font-mono text-[9.5px] uppercase tracking-wider font-semibold">
            {activeRole ?? "syncing"}
          </span>
        </div>
      </div>

      {/* Inline Sidebar Filter */}
      <div className="px-3.5 pt-3 pb-2 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
            placeholder={
              allowedNav.length > 0 ? `Filter ${allowedNav.length} modules...` : "Syncing modules..."
            }
            className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.07] text-xs text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500 dark:focus:border-cyan-400/50 transition"
          />
        </div>
      </div>

      {/* Role-Filtered 30-Section Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-5">
        {allowedNav.length === 0 ? (
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] space-y-2.5 text-xs text-slate-600 dark:text-slate-400">
            <p className="text-slate-900 dark:text-slate-200 font-medium">
              {gatewayError ? "Gateway unreachable" : "Syncing control plane..."}
            </p>
            <p className="text-[11px] leading-relaxed">
              {gatewayError
                ? "Check gateway connectivity and retry to load your 30 control plane modules."
                : "Resolving tenant membership and RBAC permissions from Firestore."}
            </p>
            <button
              type="button"
              onClick={() => void refreshTenants()}
              className="w-full py-1.5 px-3 rounded-xl bg-indigo-50 dark:bg-cyan-500/15 border border-indigo-200 dark:border-cyan-400/35 text-indigo-700 dark:text-cyan-200 hover:bg-indigo-100 dark:hover:bg-cyan-500/25 font-medium inline-flex items-center justify-center gap-1.5 transition"
            >
              <RefreshCw className="w-3 h-3" />
              Retry Connection
            </button>
          </div>
        ) : (
          Array.from(groupedNav.entries()).map(([group, items]) => (
            <div key={group}>
              <p className="px-2.5 mb-1.5 text-[9.5px] font-mono font-semibold uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">
                {group}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const isActive = item.id === activeSectionId;
                  const Icon = SECTION_ICONS[item.id] ?? Layers;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSection(item.id);
                          setMobileOpen(false);
                        }}
                        className={`relative w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center gap-2.5 transition ${isActive
                            ? "bg-gradient-to-r from-indigo-50 via-sky-50/70 to-transparent dark:from-indigo-500/20 dark:via-cyan-500/10 dark:to-transparent text-indigo-950 dark:text-white border border-indigo-200/90 dark:border-cyan-400/30 font-semibold shadow-sm dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                            : "text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-white/[0.04] hover:text-slate-950 dark:hover:text-slate-100 border border-transparent"
                          }`}
                      >
                        {isActive && (
                          <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-r-full bg-indigo-600 dark:bg-cyan-400 shadow-[0_0_10px_rgba(79,70,229,0.5)] dark:shadow-[0_0_10px_rgba(34,211,238,0.9)]" />
                        )}
                        <Icon
                          className={`w-3.5 h-3.5 shrink-0 ${isActive
                              ? "text-indigo-600 dark:text-cyan-300"
                              : "text-slate-400 dark:text-slate-500"
                            }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </nav>

      {/* User Identity Dock */}
      <div className="p-3.5 border-t border-slate-900/[0.07] dark:border-white/[0.06] flex items-center justify-between gap-2.5 shrink-0 bg-slate-50/80 dark:bg-white/[0.015]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-100 to-cyan-100 dark:from-indigo-500/30 dark:to-cyan-500/30 border border-indigo-200 dark:border-white/[0.12] flex items-center justify-center text-[11px] font-display font-bold text-indigo-800 dark:text-cyan-200 shrink-0">
            {initials || "U"}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {user?.displayName || user?.email || "Authenticated User"}
              </p>
              {isPlatformAdmin && (
                <Crown className="w-3 h-3 text-amber-500 dark:text-amber-400 shrink-0" aria-label="Platform Admin" />
              )}
            </div>
            <p className="text-[10px] text-slate-500 font-mono truncate">{user?.email}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          title="Sign out"
          className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition shrink-0"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#03050A] text-slate-900 dark:text-slate-100 flex relative transition-colors duration-200">
      {/* Subtle Ambient Daylight / Space Backdrop */}
      <div className="pointer-events-none fixed inset-0 future-grid-bg opacity-70" />
      <div className="pointer-events-none fixed top-0 left-1/3 w-[680px] h-[300px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(99,102,241,0.1),rgba(6,182,212,0.06)_50%,transparent_75%)] dark:bg-[radial-gradient(ellipse_at_center,rgba(99,102,241,0.12),rgba(34,211,238,0.06)_50%,transparent_75%)] blur-3xl" />

      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0 z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-950/40 dark:bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        <header className="h-16 px-4 lg:px-7 border-b border-slate-900/[0.07] dark:border-white/[0.06] bg-white/80 dark:bg-[#040710]/75 backdrop-blur-2xl sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline">
                {currentNav?.group ?? "Control Plane"}
              </span>
              <span className="text-slate-300 dark:text-slate-600 hidden sm:inline">/</span>
              <span className="font-display font-semibold text-slate-950 dark:text-white truncate">
                {currentNav?.label ?? "Overview"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 text-[11px]">
            {/* Cmd+K Command Palette Trigger */}
            <button
              type="button"
              onClick={() => {
                setPaletteOpen(true);
                setPaletteQuery("");
              }}
              className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100/90 hover:bg-slate-200/80 dark:bg-white/[0.03] dark:hover:bg-white/[0.07] border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-200 transition"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Quick Jump...</span>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] font-mono text-[10px] text-slate-600 dark:text-slate-300 inline-flex items-center gap-0.5 shadow-sm dark:shadow-none">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>

            <ThemeToggle compact />

            {isPlatformAdmin && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-500/12 border border-amber-300/80 dark:border-amber-400/35 text-amber-800 dark:text-amber-300 font-semibold">
                <Crown className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                Platform Admin
              </span>
            )}
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-400/25 text-emerald-700 dark:text-emerald-300 font-mono text-[10.5px] font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400 animate-pulse" />
              Gateway Live
            </span>
            <span
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-400 font-mono text-[10px]"
              title={activeTenantId ?? undefined}
            >
              <Shield className="w-3 h-3 text-indigo-600 dark:text-cyan-400" />
              {activeTenantId ? `${activeTenantId.slice(0, 18)}…` : "syncing"}
            </span>
          </div>
        </header>

        {gatewayError && (
          <div className="mx-4 lg:mx-7 mt-4 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-400/30 text-amber-900 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2 backdrop-blur-md">
            <span>Gateway notice: {gatewayError}</span>
            <button
              type="button"
              onClick={() => void refreshTenants()}
              className="px-3 py-1 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-500/20 dark:hover:bg-amber-500/30 border border-amber-300 dark:border-amber-400/40 text-amber-900 dark:text-amber-100 font-medium inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3 h-3" />
              Retry
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1380px] w-full mx-auto">{children}</main>
      </div>

      {/* Futuristic Cmd+K Command Palette Modal */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] p-4 bg-slate-950/35 dark:bg-black/70 backdrop-blur-md"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="w-full max-w-xl future-glass rounded-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] flex items-center gap-3">
              <Search className="w-4 h-4 text-indigo-600 dark:text-cyan-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && paletteMatches[0]) {
                    onSelectSection(paletteMatches[0].id);
                    setPaletteOpen(false);
                  }
                }}
                placeholder="Jump to any module (Providers, Marketplace, Playground, Compare, WYRES...)"
                className="flex-1 bg-transparent text-sm text-slate-950 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none"
              />
              <kbd className="px-2 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-[10px] font-mono text-slate-500 dark:text-slate-400">
                ESC
              </kbd>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-0.5">
              {paletteMatches.length === 0 ? (
                <p className="p-4 text-center text-xs text-slate-500">No matching modules.</p>
              ) : (
                paletteMatches.map((item) => {
                  const Icon = SECTION_ICONS[item.id] ?? Layers;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectSection(item.id);
                        setPaletteOpen(false);
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-white/[0.06] flex items-center justify-between gap-3 transition group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] group-hover:border-indigo-400 dark:group-hover:border-cyan-400/40 flex items-center justify-center text-indigo-600 dark:text-cyan-300 shrink-0">
                          <Icon className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {item.label}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.description}
                          </p>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                        {item.group}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
