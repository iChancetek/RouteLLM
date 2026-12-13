"use client";

import React, { useState } from "react";
import { ShieldCheck, Lock, Layers, ArrowRight } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";

export function AuthGate() {
  const { signInEmail, signUpEmail, signInGoogle, gatewayError } = useAuthTenant();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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

  return (
    <div className="min-h-screen bg-obsidian-950 text-slate-100 flex items-center justify-center p-6 relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(99,102,241,0.16),transparent_45%),radial-gradient(circle_at_80%_75%,rgba(34,211,238,0.12),transparent_45%)]" />

      <div className="relative z-10 w-full max-w-5xl grid md:grid-cols-2 gap-8 items-center">
        {/* Left brand panel */}
        <div className="space-y-6 pr-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-400/30 text-indigo-300 text-xs font-medium tracking-wide uppercase">
            <Layers className="w-3.5 h-3.5" />
            ChanceTEK Enterprise AI Infrastructure
          </div>
          <h1 className="text-4xl md:text-5xl font-semibold tracking-tight text-white leading-tight">
            Route<span className="text-cyan-400">LLM</span>
          </h1>
          <p className="text-slate-400 text-base leading-relaxed">
            One unified AI gateway. Every frontier and open-weight model. Explainable
            same-provider and cross-provider routing with strict Firebase-first multi-tenant
            account isolation.
          </p>

          <div className="space-y-3 pt-2">
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-obsidian-900/70 border border-slate-800/80">
              <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-white">Isolated Personal & Organization Tenants</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Every account receives an independent Firestore & Storage workspace verified by
                  Firebase Auth and server-side RBAC.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-3.5 rounded-xl bg-obsidian-900/70 border border-slate-800/80">
              <Lock className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-white">Zero Plaintext Secrets in Database</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  API keys are HMAC-SHA256 hashed; BYOK provider credentials are protected via
                  Google Secret Manager.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right auth card */}
        <div className="bg-obsidian-900/90 border border-slate-800 rounded-2xl p-8 shadow-2xl backdrop-blur">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-xl font-semibold text-white">
                {mode === "signin" ? "Sign in to RouteLLM" : "Create your private workspace"}
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Secured by Firebase Authentication (`routellm221`)
              </p>
            </div>
          </div>

          {(error || gatewayError) && (
            <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {error || gatewayError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "signup" && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Chancellor Minus"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-obsidian-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Work Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full px-3.5 py-2.5 rounded-lg bg-obsidian-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full px-3.5 py-2.5 rounded-lg bg-obsidian-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 hover:from-indigo-400 hover:to-cyan-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              {submitting
                ? "Authenticating..."
                : mode === "signin"
                ? "Enter Console"
                : "Create Isolated Account"}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="my-5 flex items-center gap-3 text-xs text-slate-500">
            <div className="flex-1 h-px bg-slate-800" />
            <span>OR</span>
            <div className="flex-1 h-px bg-slate-800" />
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogle}
            className="w-full py-2.5 px-4 rounded-lg bg-obsidian-850 hover:bg-obsidian-800 border border-slate-700 text-slate-200 text-sm font-medium transition disabled:opacity-50"
          >
            Continue with Google
          </button>

          <p className="mt-6 text-center text-xs text-slate-400">
            {mode === "signin" ? "New to RouteLLM? " : "Already have an account? "}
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
    </div>
  );
}

