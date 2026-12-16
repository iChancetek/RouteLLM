"use client";

import React, { useEffect } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  GitFork,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { InteractiveBarChart, InteractiveDonutChart } from "@/components/charts/TelemetryCharts";
import { ChartDatum } from "@/lib/live-telemetry";
import { RequestTraceRecord } from "@/lib/types";

export interface DeepDiveTag {
  label: string;
  tone?: "emerald" | "indigo" | "amber" | "rose" | "cyan" | "slate";
}

export interface DeepDiveItem {
  id: string;
  title: string;
  subtitle?: string;
  badge?: string;
  badgeTone?: "emerald" | "indigo" | "amber" | "rose" | "cyan" | "slate";
  metric?: string;
  detailLines?: string[];
  tags?: DeepDiveTag[];
  errorNote?: string | null;
  onClick?: () => void;
}

export interface DeepDiveContent {
  title: string;
  eyebrow: string;
  subtitle?: string;
  accentColor?: string;
  kpis?: Array<{ label: string; value: string; hint?: string }>;
  donut?: { title: string; centerLabel: string; data: ChartDatum[] };
  bars?: { title: string; unit?: string; data: ChartDatum[] };
  itemsTitle?: string;
  items?: DeepDiveItem[];
  requestTrace?: RequestTraceRecord | null;
  traceLoading?: boolean;
  actionLabel?: string;
  actionSection?: string;
}

interface DeepDiveDrawerProps {
  content: DeepDiveContent | null;
  onClose: () => void;
  onNavigate?: (sectionId: string) => void;
}

const BADGE_TONE_MAP: Record<NonNullable<DeepDiveItem["badgeTone"]>, string> = {
  emerald:
    "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-400/30",
  indigo:
    "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-400/30",
  amber:
    "bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-400/30",
  rose:
    "bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-400/30",
  cyan:
    "bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-400/30",
  slate:
    "bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.1]",
};

export function DeepDiveDrawer({ content, onClose, onNavigate }: DeepDiveDrawerProps) {
  useEffect(() => {
    if (!content) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [content, onClose]);

  if (!content) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 dark:bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl h-full bg-white/95 dark:bg-[#070B16]/95 backdrop-blur-2xl border-l border-slate-200 dark:border-white/[0.1] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Chromatic Accent Bar */}
        <div
          className="h-1.5 w-full shrink-0"
          style={{
            background: `linear-gradient(90deg, ${content.accentColor ?? "#4f46e5"}, #06b6d4, #ec4899)`,
          }}
        />

        {/* Drawer Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <p className="text-[10.5px] font-mono uppercase tracking-[0.16em] text-indigo-600 dark:text-cyan-400 font-semibold">
              {content.eyebrow}
            </p>
            <h2 className="font-display text-xl font-semibold text-slate-950 dark:text-white mt-0.5 truncate">
              {content.title}
            </h2>
            {content.subtitle && (
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {content.subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-slate-600 dark:text-slate-300 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
          {/* KPI Strip */}
          {content.kpis && content.kpis.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {content.kpis.map((k) => (
                <div
                  key={k.label}
                  className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08]"
                >
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 font-medium">
                    {k.label}
                  </p>
                  <p className="font-display text-lg font-bold text-slate-950 dark:text-white mt-0.5 tabular-nums">
                    {k.value}
                  </p>
                  {k.hint && (
                    <p className="text-[10px] text-slate-500 mt-0.5 truncate">{k.hint}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Live 4-Stage Request Trace Inspector */}
          {content.traceLoading && (
            <div className="p-5 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600 dark:text-cyan-400" />
              Loading persisted 4-stage routing decision trace from Firestore...
            </div>
          )}

          {content.requestTrace && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {content.requestTrace.status === "succeeded" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-500" />
                    )}
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                      {content.requestTrace.servingProvider}/{content.requestTrace.resolvedModelId}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">
                    {content.requestTrace.endpoint} · {content.requestTrace.latencyMs} ms
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 text-[10.5px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                    requested: {content.requestTrace.requestedModel}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300">
                    {content.requestTrace.inputTokens} in / {content.requestTrace.outputTokens} out
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    auth: {content.requestTrace.authMode}
                  </span>
                  {content.requestTrace.stream && (
                    <span className="px-2 py-0.5 rounded bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300">
                      SSE Stream
                    </span>
                  )}
                </div>
                {content.requestTrace.errorMessage && (
                  <p className="text-xs text-rose-600 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 p-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30">
                    {content.requestTrace.errorMessage}
                  </p>
                )}
              </div>

              {content.requestTrace.routingDecision && (
                <div className="p-4 rounded-2xl bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200/80 dark:border-indigo-400/25 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <GitFork className="w-3.5 h-3.5 text-indigo-600 dark:text-cyan-400" />
                      4-Stage Intelligent Routing Decision
                    </span>
                    <span className="text-[10.5px] font-mono uppercase px-2 py-0.5 rounded-full bg-white dark:bg-black/30 text-indigo-700 dark:text-cyan-300 border border-indigo-200 dark:border-cyan-400/30">
                      {content.requestTrace.routingDecision.strategy ?? "predictive"} ·{" "}
                      {content.requestTrace.routingDecision.resolvedProfile}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    Selected{" "}
                    <strong className="font-mono">
                      {content.requestTrace.routingDecision.selectedServingProvider}/
                      {content.requestTrace.routingDecision.selectedModelId}
                    </strong>{" "}
                    for task <code className="font-mono">{content.requestTrace.routingDecision.detectedTaskCategory}</code>{" "}
                    ({content.requestTrace.routingDecision.routingScope.replace(/_/g, " ")} scope,{" "}
                    {content.requestTrace.routingDecision.candidatesEvaluated.length} candidates evaluated).
                  </p>
                  {content.requestTrace.routingDecision.pipelineStages &&
                    content.requestTrace.routingDecision.pipelineStages.length > 0 && (
                      <div className="space-y-1.5">
                        {content.requestTrace.routingDecision.pipelineStages.map((st) => (
                          <div
                            key={`${st.stage}-${st.name}`}
                            className="p-2.5 rounded-xl bg-white/90 dark:bg-obsidian-950/80 border border-slate-200/80 dark:border-white/[0.07] flex items-start gap-2.5 text-xs"
                          >
                            <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                              {st.stage}
                            </span>
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 dark:text-white">
                                {st.name}{" "}
                                <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 ml-1">
                                  ({st.status})
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                                {st.summary}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                </div>
              )}
            </div>
          )}

          {/* Interactive Donut Chart */}
          {content.donut && (
            <div className="p-4 rounded-2xl bg-slate-50/70 dark:bg-white/[0.025] border border-slate-200/80 dark:border-white/[0.08] space-y-3">
              <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-cyan-400" />
                {content.donut.title}
              </p>
              <InteractiveDonutChart
                data={content.donut.data}
                centerLabel={content.donut.centerLabel}
                size={164}
              />
            </div>
          )}

          {/* Interactive Bar Chart */}
          {content.bars && (
            <div className="p-4 rounded-2xl bg-slate-50/70 dark:bg-white/[0.025] border border-slate-200/80 dark:border-white/[0.08] space-y-3">
              <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                {content.bars.title}
              </p>
              <InteractiveBarChart data={content.bars.data} unit={content.bars.unit} />
            </div>
          )}

          {/* Drill-down Live Records */}
          {content.items && (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                <span>
                  {content.itemsTitle ?? "Live Firestore Records"} ({content.items.length})
                </span>
                <span className="text-[10px] font-mono text-slate-400 inline-flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-500" />
                  Tenant Isolated
                </span>
              </p>
              {content.items.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 rounded-xl bg-slate-50 dark:bg-white/[0.02] border border-dashed border-slate-200 dark:border-white/[0.08]">
                  No live items recorded in this category yet.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {content.items.map((item) => {
                    const Comp = item.onClick ? "button" : "div";
                    return (
                      <Comp
                        key={item.id}
                        type={item.onClick ? "button" : undefined}
                        onClick={item.onClick}
                        className={`w-full text-left p-3.5 rounded-xl bg-white dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.07] space-y-2 transition ${item.onClick
                            ? "hover:border-blue-500 dark:hover:border-cyan-400/50 cursor-pointer"
                            : ""
                          }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-slate-900 dark:text-white font-mono">
                                {item.title}
                              </span>
                              {item.badge && (
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-mono uppercase ${BADGE_TONE_MAP[item.badgeTone ?? "slate"]
                                    }`}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            {item.subtitle && (
                              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 break-words">
                                {item.subtitle}
                              </p>
                            )}
                          </div>
                          {item.metric && (
                            <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                              {item.metric}
                            </span>
                          )}
                        </div>

                        {item.detailLines && item.detailLines.length > 0 && (
                          <div className="space-y-0.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.06]">
                            {item.detailLines.map((line, i) => (
                              <p
                                key={`${item.id}-d-${i}`}
                                className="text-xs text-slate-700 dark:text-slate-300 leading-snug break-words"
                              >
                                {line}
                              </p>
                            ))}
                          </div>
                        )}

                        {item.tags && item.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {item.tags.map((tag, i) => (
                              <span
                                key={`${item.id}-t-${i}`}
                                className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${BADGE_TONE_MAP[tag.tone ?? "slate"]}`}
                              >
                                {tag.label}
                              </span>
                            ))}
                          </div>
                        )}

                        {item.errorNote && (
                          <p className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-2.5 py-1.5 break-words">
                            {item.errorNote}
                          </p>
                        )}
                      </Comp>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Drawer Footer CTA */}
        {content.actionSection && onNavigate && (
          <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50/90 dark:bg-white/[0.02] flex items-center justify-between gap-3 shrink-0">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Need full configuration controls?
            </span>
            <button
              type="button"
              onClick={() => {
                onNavigate(content.actionSection!);
                onClose();
              }}
              className="keep-white px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-cyan-500 hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-md shadow-indigo-500/20"
            >
              {content.actionLabel ?? "Open Full Module"}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

