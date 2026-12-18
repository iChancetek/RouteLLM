"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  FolderKanban,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  CONSOLE_UNSCOPED_APP_ID,
  TimeIntervalId,
  UNSCOPED_API_KEY_SCOPE_ID,
  computePlatformAnalytics,
  computeYearlyMetricsBreakdown,
  enrichUsageWithTraces,
  filterByTimeInterval,
  filterRecordsByAppScope,
  formatCompactDateTimeStamp,
  formatTimeWindowLabel,
  formatUsdCost,
  getTelemetryTimeSpan,
  resolveRecordAppScopeId,
} from "@/lib/live-telemetry";
import {
  ApiKeyRecord,
  ApplicationRecord,
  ProjectRecord,
  RequestTraceRecord,
  UsageMeteringRecord,
} from "@/lib/types";

const PRESET_TIME_WINDOWS: Array<{ id: TimeIntervalId; label: string }> = [
  { id: "realtime", label: "All Time" },
  { id: "1h", label: "1 Hour" },
  { id: "24h", label: "1 Day" },
  { id: "30d", label: "30 Days" },
  { id: "3m", label: "3 Months" },
  { id: "6m", label: "6 Months" },
  { id: "1y", label: "1 Year" },
];

export interface MetricsScopeFilterBarProps {
  applications: ApplicationRecord[];
  projects?: ProjectRecord[];
  apiKeys?: ApiKeyRecord[];
  allUsage: UsageMeteringRecord[];
  allTraces?: RequestTraceRecord[];
  selectedAppIds: string[] | null;
  onChangeAppIds: (ids: string[] | null) => void;
  timeInterval: TimeIntervalId;
  onChangeTimeInterval: (interval: TimeIntervalId) => void;
  selectedYear: number;
  onChangeSelectedYear: (year: number) => void;
  filteredRequestsCount: number;
  totalWorkspaceRequestsCount: number;
  onAddNewApp?: () => void;
}

/**
 * Shared Dynamic Application Dropdown + Multi-Horizon Time & By-Year Filter Bar:
 * - Automatically stays in sync with Firestore `tenants/{tid}/applications` as new apps are added
 * - Supports All Applications (Combined), single-app "Only", multi-app checkboxes, Projects & Console
 * - Supports All Time, 1 Hour, 1 Day, 30 Days, 3 Months, 6 Months, 1 Year & By-Year breakdown
 */
export function MetricsScopeFilterBar({
  applications,
  projects = [],
  apiKeys = [],
  allUsage,
  allTraces = [],
  selectedAppIds,
  onChangeAppIds,
  timeInterval,
  onChangeTimeInterval,
  selectedYear,
  onChangeSelectedYear,
  filteredRequestsCount,
  totalWorkspaceRequestsCount,
  onAddNewApp,
}: MetricsScopeFilterBarProps) {
  const [appDropdownOpen, setAppDropdownOpen] = useState(false);
  const [appSearch, setAppSearch] = useState("");
  const [showYearsPanel, setShowYearsPanel] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!appDropdownOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setAppDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAppDropdownOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [appDropdownOpen]);

  // Reconciled records for accurate per-app & per-year counts
  const reconciledAll = useMemo(
    () => enrichUsageWithTraces(allUsage, allTraces),
    [allUsage, allTraces]
  );

  // Records filtered by active time window (used for per-app counts inside the dropdown)
  const timeFilteredAll = useMemo(
    () => filterByTimeInterval(reconciledAll, timeInterval, undefined, undefined, undefined, selectedYear),
    [reconciledAll, timeInterval, selectedYear]
  );

  // Records filtered by selected app(s) ONLY (used for Year-by-Year breakdown)
  const appScopedAllTime = useMemo(
    () => filterRecordsByAppScope(reconciledAll, selectedAppIds, applications, apiKeys),
    [reconciledAll, selectedAppIds, applications, apiKeys]
  );

  const yearlyRows = useMemo(
    () => computeYearlyMetricsBreakdown(appScopedAllTime, selectedYear),
    [appScopedAllTime, selectedYear]
  );

  const activeTimeSpan = useMemo(() => {
    const scopedInWindow = filterRecordsByAppScope(
      timeFilteredAll,
      selectedAppIds,
      applications,
      apiKeys
    );
    return getTelemetryTimeSpan(scopedInWindow);
  }, [timeFilteredAll, selectedAppIds, applications, apiKeys]);

  const platformStatsById = useMemo(
    () => computePlatformAnalytics(applications, timeFilteredAll, [], apiKeys),
    [applications, timeFilteredAll, apiKeys]
  );

  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.projectId, p])),
    [projects]
  );

  const { consoleRequestsCount, unboundApiKeyRequestsCount } = useMemo(() => {
    let consoleCount = 0;
    let unboundCount = 0;
    for (const r of timeFilteredAll) {
      const scope = resolveRecordAppScopeId(r, applications, apiKeys);
      if (scope === CONSOLE_UNSCOPED_APP_ID) consoleCount += 1;
      else if (scope === UNSCOPED_API_KEY_SCOPE_ID) unboundCount += 1;
    }
    return { consoleRequestsCount: consoleCount, unboundApiKeyRequestsCount: unboundCount };
  }, [timeFilteredAll, applications, apiKeys]);

  const activeScopeSummary = useMemo(() => {
    if (selectedAppIds === null) {
      return `All Applications (${applications.length} combined)`;
    }
    const labels = selectedAppIds.map((id) => {
      if (id === CONSOLE_UNSCOPED_APP_ID) return "Console / Playground";
      if (id === UNSCOPED_API_KEY_SCOPE_ID) return "Unbound API Keys";
      return applications.find((a) => a.applicationId === id)?.name ?? id;
    });
    if (labels.length === 1) return labels[0];
    if (labels.length <= 2) return `${labels.join(" + ")} (Combined)`;
    return `${labels.slice(0, 2).join(", ")} +${labels.length - 2} more`;
  }, [selectedAppIds, applications]);

  function toggleAppScope(appId: string) {
    if (selectedAppIds === null) {
      onChangeAppIds([appId]);
      return;
    }
    const exists = selectedAppIds.includes(appId);
    const next = exists
      ? selectedAppIds.filter((id) => id !== appId)
      : [...selectedAppIds, appId];
    onChangeAppIds(next.length === 0 ? null : next);
  }

  function selectAllRegisteredApps() {
    const allIds = applications.map((a) => a.applicationId);
    onChangeAppIds(allIds.length > 0 ? allIds : null);
  }

  const isFiltered = selectedAppIds !== null || timeInterval !== "realtime";

  return (
    <div className="relative z-30 space-y-3">
      <div className="future-glass rounded-2xl px-4 py-3.5 sm:px-5 border border-indigo-200/75 dark:border-white/[0.1] space-y-3">
        {/* Top Row: Dynamic Application Dropdown + Status Summary */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5">
              <Box className="w-4 h-4 text-indigo-600 dark:text-cyan-400 shrink-0" />
              <span className="text-xs font-semibold uppercase tracking-[0.13em] text-slate-800 dark:text-slate-100">
                Application
              </span>
            </div>

            <div ref={dropdownRef} className="relative">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={appDropdownOpen}
                onClick={() => setAppDropdownOpen((v) => !v)}
                className="min-w-[240px] sm:min-w-[310px] px-3.5 py-2 rounded-xl bg-white dark:bg-obsidian-950 hover:bg-slate-50 dark:hover:bg-white/[0.06] border border-slate-300 dark:border-white/[0.15] hover:border-indigo-500 dark:hover:border-cyan-400/60 text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-3 shadow-sm dark:shadow-none transition cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0 truncate">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${selectedAppIds === null ? "bg-indigo-600 dark:bg-cyan-400" : "bg-emerald-500"
                      }`}
                  />
                  <span className="truncate">{activeScopeSummary}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.08] font-mono text-[10.5px] text-slate-600 dark:text-slate-300">
                    {filteredRequestsCount.toLocaleString()} req
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 transition-transform ${appDropdownOpen ? "rotate-180" : ""
                      }`}
                  />
                </span>
              </button>

              {appDropdownOpen && (
                <div
                  role="listbox"
                  aria-multiselectable="true"
                  className="absolute left-0 mt-2 w-[320px] sm:w-[410px] max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-[#0B1020] border border-slate-200 dark:border-white/[0.14] shadow-2xl overflow-hidden z-50"
                >
                  {/* Search box */}
                  <div className="p-2.5 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50/80 dark:bg-white/[0.02]">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={appSearch}
                        onChange={(e) => setAppSearch(e.target.value)}
                        placeholder="Search applications or projects..."
                        className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-white dark:bg-obsidian-950 border border-slate-200 dark:border-white/[0.1] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 dark:focus:border-cyan-400"
                      />
                      {appSearch && (
                        <button
                          type="button"
                          onClick={() => setAppSearch("")}
                          aria-label="Clear search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-200/80 dark:divide-white/[0.07]">
                    {/* Combined Views */}
                    <div className="p-2 space-y-1">
                      <p className="px-2 pt-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Combined Views
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeAppIds(null);
                          setAppDropdownOpen(false);
                        }}
                        className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${selectedAppIds === null
                            ? "bg-indigo-50 dark:bg-cyan-500/15 text-indigo-800 dark:text-cyan-200 font-semibold"
                            : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                          }`}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className={`w-4 h-4 rounded-md border flex items-center justify-center ${selectedAppIds === null
                                ? "keep-white bg-indigo-600 dark:bg-cyan-500 border-indigo-600 dark:border-cyan-400 text-white"
                                : "border-slate-300 dark:border-slate-600"
                              }`}
                          >
                            {selectedAppIds === null && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <span>All Applications (Combined Workspace)</span>
                        </span>
                        <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                          {timeFilteredAll.length.toLocaleString()} req
                        </span>
                      </button>

                      {applications.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            selectAllRegisteredApps();
                            setAppDropdownOpen(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${selectedAppIds !== null &&
                              selectedAppIds.length === applications.length &&
                              applications.every((a) => selectedAppIds.includes(a.applicationId))
                              ? "bg-blue-50 dark:bg-blue-500/15 text-blue-800 dark:text-blue-200 font-semibold"
                              : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                            }`}
                        >
                          <span className="flex items-center gap-2">
                            <span
                              className={`w-4 h-4 rounded-md border flex items-center justify-center ${selectedAppIds !== null &&
                                  selectedAppIds.length === applications.length &&
                                  applications.every((a) => selectedAppIds.includes(a.applicationId))
                                  ? "keep-white bg-blue-600 border-blue-600 text-white"
                                  : "border-slate-300 dark:border-slate-600"
                                }`}
                            >
                              {selectedAppIds !== null &&
                                selectedAppIds.length === applications.length &&
                                applications.every((a) =>
                                  selectedAppIds.includes(a.applicationId)
                                ) && <Check className="w-3 h-3 stroke-[3]" />}
                            </span>
                            <span>All Registered Apps ({applications.length})</span>
                          </span>
                          <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                            Apps only
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Projects */}
                    {projects.length > 0 && (
                      <div className="p-2 space-y-1">
                        <p className="px-2 pt-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                          Projects
                        </p>
                        {projects
                          .filter((p) => {
                            const q = appSearch.trim().toLowerCase();
                            if (!q) return true;
                            const linked = applications.filter((a) => a.projectId === p.projectId);
                            return (
                              p.name.toLowerCase().includes(q) ||
                              linked.some((a) => a.name.toLowerCase().includes(q))
                            );
                          })
                          .map((proj) => {
                            const linked = applications.filter((a) => a.projectId === proj.projectId);
                            const linkedIds = linked.map((a) => a.applicationId);
                            const isProjSelected =
                              selectedAppIds !== null &&
                              linkedIds.length > 0 &&
                              linkedIds.length === selectedAppIds.length &&
                              linkedIds.every((id) => selectedAppIds.includes(id));
                            return (
                              <button
                                key={`mf-proj-${proj.projectId}`}
                                type="button"
                                disabled={linkedIds.length === 0}
                                onClick={() => {
                                  if (linkedIds.length > 0) {
                                    onChangeAppIds(linkedIds);
                                    setAppDropdownOpen(false);
                                  }
                                }}
                                className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition disabled:opacity-45 cursor-pointer ${isProjSelected
                                    ? "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 font-semibold"
                                    : "text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                                  }`}
                              >
                                <div className="min-w-0">
                                  <span className="inline-flex items-center gap-1.5 font-medium">
                                    <FolderKanban className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                    <span className="truncate">{proj.name}</span>
                                  </span>
                                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate pl-5">
                                    {linked.length > 0
                                      ? linked.map((a) => a.name).join(", ")
                                      : "No linked apps"}
                                  </p>
                                </div>
                                <span className="font-mono text-[10.5px] text-slate-500 shrink-0">
                                  {linked.length} app{linked.length === 1 ? "" : "s"}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    )}

                    {/* Individual Registered Applications (Live Synced from Firestore) */}
                    <div className="p-2 space-y-1">
                      <div className="px-2 pt-0.5 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        <span>Applications ({applications.length} live)</span>
                        <span>Click &ldquo;Only&rdquo; or multi-select</span>
                      </div>
                      {applications.length === 0 ? (
                        <p className="px-2.5 py-2 text-xs text-slate-500">
                          No applications registered yet. Add one to see it here automatically.
                        </p>
                      ) : (
                        applications
                          .filter((app) => {
                            const q = appSearch.trim().toLowerCase();
                            if (!q) return true;
                            const projName = app.projectId
                              ? projectById.get(app.projectId)?.name ?? ""
                              : "";
                            return (
                              app.name.toLowerCase().includes(q) ||
                              app.applicationId.toLowerCase().includes(q) ||
                              projName.toLowerCase().includes(q)
                            );
                          })
                          .map((app) => {
                            const isSelected = selectedAppIds?.includes(app.applicationId) ?? false;
                            const stats = platformStatsById.get(app.applicationId);
                            const proj = app.projectId ? projectById.get(app.projectId) : null;
                            return (
                              <div
                                key={`mf-app-${app.applicationId}`}
                                className={`px-2 py-1.5 rounded-xl flex items-center justify-between gap-2 transition group ${isSelected
                                    ? "bg-indigo-50/90 dark:bg-cyan-500/15"
                                    : "hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                                  }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleAppScope(app.applicationId)}
                                  className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                                >
                                  <span
                                    className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${isSelected
                                        ? "keep-white bg-indigo-600 dark:bg-cyan-500 border-indigo-600 dark:border-cyan-400 text-white"
                                        : "border-slate-300 dark:border-slate-600 bg-white dark:bg-obsidian-950"
                                      }`}
                                  >
                                    {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                  </span>
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                      {app.name}
                                    </p>
                                    <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                      {proj ? `${proj.name} · ` : ""}
                                      {(stats?.requests ?? 0).toLocaleString()} req ·{" "}
                                      {formatUsdCost(stats?.costUsd ?? 0)}
                                    </p>
                                  </div>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    onChangeAppIds([app.applicationId]);
                                    setAppDropdownOpen(false);
                                  }}
                                  className="px-2 py-0.5 rounded-md bg-white dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-[10px] font-semibold text-indigo-600 dark:text-cyan-300 hover:bg-indigo-50 dark:hover:bg-cyan-500/20 opacity-85 group-hover:opacity-100 transition shrink-0 cursor-pointer"
                                >
                                  Only
                                </button>
                              </div>
                            );
                          })
                      )}

                      {unboundApiKeyRequestsCount > 0 && (
                        <div
                          className={`px-2 py-1.5 rounded-xl flex items-center justify-between gap-2 transition ${selectedAppIds?.includes(UNSCOPED_API_KEY_SCOPE_ID)
                              ? "bg-violet-50/90 dark:bg-violet-500/15"
                              : "hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                            }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleAppScope(UNSCOPED_API_KEY_SCOPE_ID)}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                          >
                            <span
                              className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${selectedAppIds?.includes(UNSCOPED_API_KEY_SCOPE_ID)
                                  ? "keep-white bg-violet-600 border-violet-600 text-white"
                                  : "border-slate-300 dark:border-slate-600 bg-white dark:bg-obsidian-950"
                                }`}
                            >
                              {selectedAppIds?.includes(UNSCOPED_API_KEY_SCOPE_ID) && (
                                <Check className="w-3 h-3 stroke-[3]" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                Unbound / External API Keys
                              </p>
                              <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                                {unboundApiKeyRequestsCount} external key req
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onChangeAppIds([UNSCOPED_API_KEY_SCOPE_ID]);
                              setAppDropdownOpen(false);
                            }}
                            className="px-2 py-0.5 rounded-md bg-white dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-[10px] font-semibold text-violet-700 dark:text-violet-300 shrink-0 cursor-pointer"
                          >
                            Only
                          </button>
                        </div>
                      )}

                      {consoleRequestsCount > 0 && (
                        <div
                          className={`px-2 py-1.5 rounded-xl flex items-center justify-between gap-2 transition ${selectedAppIds?.includes(CONSOLE_UNSCOPED_APP_ID)
                              ? "bg-amber-50/90 dark:bg-amber-500/15"
                              : "hover:bg-slate-100 dark:hover:bg-white/[0.05]"
                            }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleAppScope(CONSOLE_UNSCOPED_APP_ID)}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                          >
                            <span
                              className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${selectedAppIds?.includes(CONSOLE_UNSCOPED_APP_ID)
                                  ? "keep-white bg-amber-500 border-amber-500 text-white"
                                  : "border-slate-300 dark:border-slate-600 bg-white dark:bg-obsidian-950"
                                }`}
                            >
                              {selectedAppIds?.includes(CONSOLE_UNSCOPED_APP_ID) && (
                                <Check className="w-3 h-3 stroke-[3]" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                Console / Playground
                              </p>
                              <p className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                                {consoleRequestsCount} direct console req
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onChangeAppIds([CONSOLE_UNSCOPED_APP_ID]);
                              setAppDropdownOpen(false);
                            }}
                            className="px-2 py-0.5 rounded-md bg-white dark:bg-white/[0.08] border border-slate-200 dark:border-white/[0.1] text-[10px] font-semibold text-amber-700 dark:text-amber-300 shrink-0 cursor-pointer"
                          >
                            Only
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Footer with Quick "+ Add New App" link */}
                  <div className="px-3 py-2 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50/80 dark:bg-white/[0.02] flex items-center justify-between gap-2 text-[11px]">
                    {onAddNewApp ? (
                      <button
                        type="button"
                        onClick={() => {
                          setAppDropdownOpen(false);
                          onAddNewApp();
                        }}
                        className="inline-flex items-center gap-1 font-semibold text-indigo-600 dark:text-cyan-300 hover:underline cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add New App
                      </button>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">
                        Auto-syncs new apps live
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setAppDropdownOpen(false)}
                      className="keep-white px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Summary & Reset */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.09] font-mono text-[11px] text-slate-700 dark:text-slate-300">
              Window:{" "}
              <strong className="text-slate-950 dark:text-white">
                {formatTimeWindowLabel(timeInterval, selectedYear)}
              </strong>{" "}
              · {filteredRequestsCount.toLocaleString()} /{" "}
              {totalWorkspaceRequestsCount.toLocaleString()} req
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-blue-50/80 dark:bg-cyan-500/10 border border-blue-200/80 dark:border-cyan-400/25 font-mono text-[10.5px] text-blue-800 dark:text-cyan-200">
              Data Span: {activeTimeSpan.spanLabel}
            </span>
            {isFiltered && (
              <button
                type="button"
                onClick={() => {
                  onChangeAppIds(null);
                  onChangeTimeInterval("realtime");
                  setShowYearsPanel(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-cyan-500/15 dark:hover:bg-cyan-500/25 border border-indigo-200 dark:border-cyan-400/35 text-indigo-700 dark:text-cyan-200 font-semibold text-[11px] transition cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>

        {/* Second Row: Time Period Selector (All Time, 1 Hour, 1 Day, 30 Days, 3 Months, 6 Months, 1 Year, By Year) */}
        <div className="pt-2.5 border-t border-slate-200/80 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 mr-1">
              <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
              Time Range:
            </span>

            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.09] text-[11px] font-mono">
              {PRESET_TIME_WINDOWS.map((win) => {
                const active = timeInterval === win.id;
                return (
                  <button
                    key={win.id}
                    type="button"
                    onClick={() => onChangeTimeInterval(win.id)}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${active
                        ? "keep-white bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm"
                        : "text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
                      }`}
                  >
                    {win.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* By Year Selector + Compare All Years Button */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border transition ${timeInterval === "year"
                  ? "bg-violet-50 dark:bg-violet-500/20 border-violet-300 dark:border-violet-400/45 text-violet-800 dark:text-violet-200"
                  : "bg-white dark:bg-obsidian-950 border-slate-200 dark:border-white/[0.12] text-slate-700 dark:text-slate-300"
                }`}
            >
              <Calendar className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              <span className="text-[11px] font-semibold">By Year:</span>
              <select
                aria-label="Filter metrics by year"
                value={timeInterval === "year" ? String(selectedYear) : ""}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    onChangeTimeInterval("realtime");
                  } else {
                    onChangeSelectedYear(Number(val));
                    onChangeTimeInterval("year");
                  }
                }}
                className="bg-transparent text-xs font-mono font-bold text-slate-950 dark:text-white focus:outline-none cursor-pointer pr-1"
              >
                <option value="" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                  Select Year…
                </option>
                {yearlyRows.map((yr) => (
                  <option
                    key={`yr-opt-${yr.year}`}
                    value={String(yr.year)}
                    className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  >
                    {yr.year} ({yr.requests.toLocaleString()} req)
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowYearsPanel((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition cursor-pointer ${showYearsPanel
                  ? "keep-white bg-violet-600 border-violet-600 text-white shadow-sm"
                  : "bg-white dark:bg-white/[0.04] hover:bg-slate-50 dark:hover:bg-white/[0.08] border-slate-200 dark:border-white/[0.12] text-slate-700 dark:text-slate-200"
                }`}
            >
              {showYearsPanel ? "Hide Yearly View" : "View By Years"}
            </button>
          </div>
        </div>
      </div>

      {/* Expandable Year-by-Year Annual Metrics Breakdown Strip */}
      {(showYearsPanel || timeInterval === "year") && (
        <div className="future-glass rounded-2xl p-4 border border-violet-200/80 dark:border-violet-400/25 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-violet-700 dark:text-violet-300 font-bold flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                Metrics By Year — {activeScopeSummary}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Click any year card below to scope all dashboard &amp; gateway metrics to that
                calendar year.
              </p>
            </div>
            {timeInterval === "year" && (
              <button
                type="button"
                onClick={() => onChangeTimeInterval("realtime")}
                className="text-xs font-semibold text-blue-600 dark:text-cyan-300 hover:underline cursor-pointer"
              >
                Show All Years
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {yearlyRows.map((yr) => {
              const isSelectedYear = timeInterval === "year" && selectedYear === yr.year;
              return (
                <button
                  key={`yr-card-${yr.year}`}
                  type="button"
                  onClick={() => {
                    onChangeSelectedYear(yr.year);
                    onChangeTimeInterval("year");
                  }}
                  className={`text-left p-3.5 rounded-xl border transition space-y-2 cursor-pointer ${isSelectedYear
                      ? "bg-violet-50/90 dark:bg-violet-500/18 border-violet-500 dark:border-violet-400 ring-1 ring-violet-500/30 shadow-sm"
                      : "bg-white/90 dark:bg-obsidian-950/75 border-slate-200 dark:border-white/[0.1] hover:border-violet-400 dark:hover:border-violet-400/50"
                    }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-lg font-bold text-slate-950 dark:text-white">
                      {yr.year}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${isSelectedYear
                          ? "keep-white bg-violet-600 text-white"
                          : yr.requests > 0
                            ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-400/30"
                            : "bg-slate-100 dark:bg-white/[0.06] text-slate-500"
                        }`}
                    >
                      {isSelectedYear ? "ACTIVE YEAR" : `${yr.requests.toLocaleString()} req`}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono">
                    <div>
                      <span className="block text-[9.5px] text-slate-500">Requests</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {yr.requests.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] text-slate-500">Tokens</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {yr.totalTokens.toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] text-slate-500">Est. Cost</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {yr.requests > 0 ? formatUsdCost(yr.costUsd) : "$0.00"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10.5px] font-mono pt-1 border-t border-slate-200/70 dark:border-white/[0.07] text-slate-500 dark:text-slate-400">
                    <span>
                      {yr.avgLatencyMs != null ? `${yr.avgLatencyMs} ms` : "—"} ·{" "}
                      {yr.successRatePct != null ? `${yr.successRatePct}% ok` : "No calls"}
                    </span>
                    <span>
                      {yr.activeModelsCount} model{yr.activeModelsCount === 1 ? "" : "s"}
                    </span>
                  </div>
                  <p className="text-[9.5px] font-mono text-slate-400 dark:text-slate-500 truncate">
                    {yr.lastActivityAt
                      ? `Latest: ${formatCompactDateTimeStamp(yr.lastActivityAt)}`
                      : `No activity in ${yr.year}`}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
