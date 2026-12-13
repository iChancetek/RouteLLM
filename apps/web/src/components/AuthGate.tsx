"use client";

import React, { useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  Columns2,
  Copy,
  Cpu,
  GitFork,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { NeuralRoutingCanvas } from "@/components/NeuralRoutingCanvas";

const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL?.replace(/\/$/, "") ??
  "https://routellm-gateway-508291341550.us-central1.run.app";

const PROVIDERS = [
  { name: "OpenAI", tag: "GPT-4o · o-series" },
  { name: "Anthropic", tag: "Claude Native" },
  { name: "Google Gemini", tag: "Multimodal Native" },
  { name: "DeepSeek", tag: "Reasoning · Chat" },
  { name: "Moonshot AI", tag: "Kimi Global & CN" },
  { name: "Z.ai / Zhipu", tag: "GLM Intl & CN" },
  { name: "Meta Llama", tag: "Groq · Together · Fireworks" },
  { name: "Self-Hosted", tag: "vLLM · SGLang · TensorRT" },
];

export function AuthGate() {
  const { signInEmail, signUpEmail, signInGoogle, gatewayError } = useAuthTenant();
  const [authOpen, setAuthOpen] = useState(false);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [demoMode, setDemoMode] = useState<"auto" | "direct" | "compare">("auto");
  const [codeLang, setCodeLang] = useState<"curl" | "python" | "ts">("curl");
  const [copied, setCopied] = useState(false);

  function openAuth(targetMode: "signin" | "signup") {
    setMode(targetMode);
    setError(null);
    setAuthOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "signin") {
        await signInEmail(email, password);
      } else {
        await signUpEmail(email, password, displayName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogle() {
    setError(null);
    setSubmitting(true);
    try {
      await signInGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
    } finally {
      setSubmitting(false);
    }
  }

  const snippetByModeAndLang = (() => {
    const model =
      demoMode === "auto"
        ? "auto"
        : demoMode === "direct"
          ? "anthropic/claude-3-7-sonnet"
          : "reasoning";

    if (codeLang === "python") {
      return `from openai import OpenAI

client = OpenAI(
    base_url="${GATEWAY_URL}/v1",
    api_key="rllm_live_your_key",
)

resp = client.chat.completions.create(
    model="${model}",
    extra_body={"routing_profile": "${demoMode === "auto" ? "balanced" : "highest_quality"}"},
    messages=[{"role": "user", "content": "Architect a zero-downtime inference failover plan."}],
)
print(resp.choices[0].message.content)`;
    }

    if (codeLang === "ts") {
      return `import { RouteLLMClient } from "@routellm/sdk";

const client = new RouteLLMClient({
  baseUrl: "${GATEWAY_URL}",
  apiKey: process.env.ROUTELLM_API_KEY!,
});

const res = await client.chatCompletions({
  model: "${model}",
  routing_profile: "${demoMode === "auto" ? "lowest_cost" : "balanced"}",
  messages: [{ role: "user", content: "Benchmark latency across providers." }],
});`;
    }

    return `curl ${GATEWAY_URL}/v1/chat/completions \\
  -H "Authorization: Bearer rllm_live_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "routing_profile": "${demoMode === "auto" ? "balanced" : "highest_quality"}",
    "messages": [{"role": "user", "content": "Route intelligently across all connected models."}]
  }'`;
  })();

  function copySnippet() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(snippetByModeAndLang);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  return (
    <div className="min-h-screen bg-[#03050A] text-slate-100 relative overflow-hidden">
      {/* Volumetric Space Aurora & Architectural Micro-Grid */}
      <div className="pointer-events-none fixed inset-0 future-grid-bg opacity-80" />
      <div className="pointer-events-none fixed -top-40 left-1/2 -translate-x-1/2 w-[920px] h-[460px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(99,102,241,0.22),rgba(34,211,238,0.12)_45%,transparent_75%)] blur-3xl" />
      <div className="pointer-events-none fixed bottom-0 right-0 w-[640px] h-[420px] rounded-full bg-[radial-gradient(circle,rgba(168,85,247,0.14),transparent_70%)] blur-3xl" />

      {/* Top Glass Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#03050A]/75 backdrop-blur-2xl">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 via-cyan-400 to-emerald-300 p-[1px] shadow-lg shadow-cyan-500/20">
              <div className="w-full h-full rounded-[11px] bg-[#050811] flex items-center justify-center">
                <Layers className="w-4 h-4 text-cyan-300" />
              </div>
            </div>
            <div>
              <span className="font-display text-base font-semibold tracking-tight text-white">
                Route<span className="text-cyan-400">LLM</span>
              </span>
              <span className="hidden sm:inline-block ml-2.5 px-2 py-0.5 rounded-full text-[10px] font-mono uppercase tracking-wider bg-white/[0.05] border border-white/[0.09] text-slate-300">
                ChanceTEK Cloud
              </span>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-slate-400">
            <a href="#fabric" className="hover:text-white transition">
              Routing Fabric
            </a>
            <a href="#providers" className="hover:text-white transition">
              Providers
            </a>
            <a href="#architecture" className="hover:text-white transition">
              Architecture
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => openAuth("signin")}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => openAuth("signup")}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-500 via-cyan-400 to-cyan-300 hover:brightness-110 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 shadow-lg shadow-cyan-500/25 transition"
            >
              Launch Console
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Futuristic Landing Content */}
      <main className="relative z-10 max-w-7xl mx-auto px-5 sm:px-8 pt-14 pb-24 space-y-24">
        {/* Hero */}
        <section className="space-y-10">
          <div className="max-w-4xl mx-auto text-center space-y-6">
            <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/[0.1] backdrop-blur-md text-[11px] font-mono text-cyan-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Global Multi-Provider AI Gateway · Direct, Auto & Compare Modes</span>
            </div>

            <h1 className="font-display text-4xl sm:text-6xl lg:text-7xl font-semibold tracking-tight leading-[1.04] text-chrome">
              One Neural Gateway.
              <br />
              Every Frontier Model.
            </h1>

            <p className="text-slate-400 text-base sm:text-lg max-w-2xl mx-auto leading-relaxed">
              Route, evaluate, compare, and orchestrate OpenAI, Claude, Gemini, DeepSeek, Kimi,
              GLM, Meta Llama, and self-hosted vLLM/SGLang through one OpenAI-compatible control
              plane—engineered with zero-trust multi-tenant isolation.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => openAuth("signin")}
                className="px-6 py-3 rounded-2xl bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-300 hover:brightness-110 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 shadow-xl shadow-cyan-500/25 transition"
              >
                Enter Command Center
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => openAuth("signup")}
                className="px-6 py-3 rounded-2xl future-glass hover:border-cyan-400/40 text-white font-medium text-sm inline-flex items-center gap-2 transition"
              >
                <Sparkles className="w-4 h-4 text-cyan-300" />
                Create Private Workspace
              </button>
            </div>
          </div>

          {/* Interactive Routing Fabric + Live Code Deck */}
          <div id="fabric" className="grid lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-between gap-4">
              <NeuralRoutingCanvas activeMode={demoMode} />

              <div className="grid grid-cols-3 gap-3">
                {(
                  [
                    {
                      id: "auto",
                      label: "Auto Mode",
                      sub: "3-Layer Intelligent Router",
                      icon: GitFork,
                    },
                    {
                      id: "direct",
                      label: "Direct Mode",
                      sub: "Exact provider/model pin",
                      icon: Zap,
                    },
                    {
                      id: "compare",
                      label: "Compare Mode",
                      sub: "Side-by-side eval diffs",
                      icon: Columns2,
                    },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = demoMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setDemoMode(m.id)}
                      className={`text-left p-3.5 rounded-2xl border transition ${active
                          ? "bg-cyan-500/10 border-cyan-400/50 shadow-lg shadow-cyan-500/10"
                          : "future-card"
                        }`}
                    >
                      <div className="flex items-center gap-2">
                        <Icon
                          className={`w-4 h-4 ${active ? "text-cyan-300" : "text-slate-400"}`}
                        />
                        <span className="text-xs font-semibold text-white">{m.label}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1">{m.sub}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Interactive SDK / Gateway Terminal */}
            <div className="lg:col-span-5 future-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-cyan-400" />
                    <span className="text-xs font-semibold text-white">
                      Drop-In OpenAI Gateway
                    </span>
                  </div>
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08] text-[11px] font-mono">
                    {(
                      [
                        { id: "curl", label: "cURL" },
                        { id: "python", label: "Python" },
                        { id: "ts", label: "TypeScript" },
                      ] as const
                    ).map((lang) => (
                      <button
                        key={lang.id}
                        type="button"
                        onClick={() => setCodeLang(lang.id)}
                        className={`px-2.5 py-1 rounded-lg transition ${codeLang === lang.id
                            ? "bg-cyan-400/20 text-cyan-200 border border-cyan-400/30"
                            : "text-slate-400 hover:text-white"
                          }`}
                      >
                        {lang.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="relative">
                  <pre className="p-4 rounded-xl bg-[#020408]/90 border border-white/[0.07] text-[11.5px] leading-relaxed font-mono text-cyan-100/90 overflow-x-auto min-h-[235px]">
                    {snippetByModeAndLang}
                  </pre>
                  <button
                    type="button"
                    onClick={copySnippet}
                    className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[10px] font-mono text-slate-200 inline-flex items-center gap-1.5"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" /> Copy
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-mono text-emerald-300">SSE Streaming · Tool Calling · JSON</span>
                <button
                  type="button"
                  onClick={() => openAuth("signin")}
                  className="text-cyan-300 hover:text-cyan-200 font-medium inline-flex items-center gap-1"
                >
                  Generate API Key <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Multi-Provider Ecosystem Strip */}
        <section id="providers" className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-cyan-400">
                Provider-Neutral Fabric
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white mt-1">
                Model families decoupled from serving endpoints.
              </h2>
            </div>
            <p className="text-xs text-slate-400 max-w-md">
              Connect one provider for same-provider optimization or combine all providers with
              BYOK Secret Manager vaults and self-hosted GPU clusters.
            </p>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {PROVIDERS.map((p) => (
              <div
                key={p.name}
                className="future-card rounded-2xl p-4 flex items-center justify-between gap-2"
              >
                <div>
                  <p className="text-sm font-semibold text-white">{p.name}</p>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">{p.tag}</p>
                </div>
                <span className="w-2 h-2 rounded-full bg-cyan-400/80 shadow-[0_0_12px_rgba(34,211,238,0.8)]" />
              </div>
            ))}
          </div>
        </section>

        {/* Futuristic Bento Architecture Showcase */}
        <section id="architecture" className="space-y-6">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-indigo-400">
              Enterprise Control Plane
            </p>
            <h2 className="font-display text-2xl sm:text-4xl font-semibold text-white mt-1.5">
              Engineered for high-stakes autonomous systems.
            </h2>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                icon: GitFork,
                accent: "text-cyan-300 bg-cyan-500/15 border-cyan-400/30",
                title: "3-Layer Routing Engine",
                desc: "Deterministic policy authority over zero-LLM task scoring, 4-state circuit breakers, and policy-safe same/cross-provider failover.",
              },
              {
                icon: ShieldCheck,
                accent: "text-emerald-300 bg-emerald-500/15 border-emerald-400/30",
                title: "Strict Tenant Isolation",
                desc: "Private personal & organization workspaces persisted exclusively in Cloud Firestore & Firebase Storage with Secret Manager BYOK.",
              },
              {
                icon: Cpu,
                accent: "text-violet-300 bg-violet-500/15 border-violet-400/30",
                title: "Intelligence & Agents",
                desc: "Side-by-side Compare Lab, deterministic benchmark evaluations, Firestore Vector RAG, Prompt Studio, and HITL multi-agent pipelines.",
              },
              {
                icon: Activity,
                accent: "text-amber-300 bg-amber-500/15 border-amber-400/30",
                title: "Native OTel & WYRES",
                desc: "Built-in OpenTelemetry traces and optional bounded async OTLP export to WYRES, Datadog, or Grafana with 100% outage isolation.",
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.title} className="future-card rounded-2xl p-5 space-y-3.5">
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center ${card.accent}`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-semibold text-white">{card.title}</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">{card.desc}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Bottom CTA Strip */}
        <section className="future-glass rounded-3xl p-8 sm:p-10 flex flex-col md:flex-row items-center justify-between gap-6 border-cyan-500/20">
          <div className="space-y-2 text-center md:text-left">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono text-emerald-300">
              <Lock className="w-3.5 h-3.5" />
              Zero Plaintext Secrets · HMAC-SHA256 API Keys · Firebase Auth
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
              Ready to route at frontier speed?
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 max-w-xl">
              Launch your isolated workspace on ChanceTEK Cloud and connect your first provider in
              under 30 seconds.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <button
              type="button"
              onClick={() => openAuth("signin")}
              className="px-6 py-3 rounded-2xl bg-gradient-to-r from-indigo-500 via-cyan-400 to-cyan-300 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 shadow-lg shadow-cyan-500/25"
            >
              Sign In to Console
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      </main>

      {/* Glassmorphic Authentication Modal */}
      {authOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md">
          <div className="relative w-full max-w-md future-glass rounded-3xl p-7 border-white/[0.12] shadow-2xl">
            <button
              type="button"
              onClick={() => setAuthOpen(false)}
              className="absolute top-4 right-4 p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] transition"
              aria-label="Close sign in dialog"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2.5 mb-5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-400 flex items-center justify-center text-slate-950">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display text-lg font-semibold text-white">
                  {mode === "signin" ? "Sign in to RouteLLM" : "Create Private Workspace"}
                </h2>
                <p className="text-[11px] font-mono text-slate-400">
                  Firebase Auth · Multi-Tenant Isolation
                </p>
              </div>
            </div>

            {(error || gatewayError) && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {error || gatewayError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === "signup" && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Chancellor Minus"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#03050A]/90 border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Work Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#03050A]/90 border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#03050A]/90 border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-300 hover:brightness-110 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                {submitting
                  ? "Authenticating..."
                  : mode === "signin"
                    ? "Enter Command Center"
                    : "Provision Isolated Account"}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="my-4 flex items-center gap-3 text-[11px] text-slate-500">
              <div className="flex-1 h-px bg-white/[0.08]" />
              <span>OR</span>
              <div className="flex-1 h-px bg-white/[0.08]" />
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleGoogle}
              className="w-full py-2.5 px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-slate-100 text-sm font-medium transition disabled:opacity-50"
            >
              Continue with Google
            </button>

            <p className="mt-5 text-center text-xs text-slate-400">
              {mode === "signin" ? "New to RouteLLM? " : "Already have a workspace? "}
              <button
                type="button"
                onClick={() => {
                  setMode(mode === "signin" ? "signup" : "signin");
                  setError(null);
                }}
                className="text-cyan-400 hover:text-cyan-300 font-medium"
              >
                {mode === "signin" ? "Create an account" : "Sign in"}
              </button>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
