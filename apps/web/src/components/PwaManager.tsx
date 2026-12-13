"use client";

import React, { useEffect, useState } from "react";
import { Download } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferredPromptGlobal: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) fn();
}

/**
 * Registers the RouteLLM PWA Service Worker and captures installability events.
 */
export function PwaManager() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        // Silent fallback if SW registration is blocked by browser privacy settings
      });
    }

    function onBeforeInstallPrompt(e: Event) {
      e.preventDefault();
      deferredPromptGlobal = e as BeforeInstallPromptEvent;
      notifyListeners();
    }

    function onAppInstalled() {
      deferredPromptGlobal = null;
      notifyListeners();
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  return null;
}

export function InstallAppButton({ compact = false }: { compact?: boolean }) {
  const [canInstall, setCanInstall] = useState(false);

  useEffect(() => {
    function sync() {
      setCanInstall(Boolean(deferredPromptGlobal));
    }
    sync();
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  if (!canInstall) return null;

  async function handleInstall() {
    if (!deferredPromptGlobal) return;
    await deferredPromptGlobal.prompt();
    await deferredPromptGlobal.userChoice;
    deferredPromptGlobal = null;
    notifyListeners();
  }

  return (
    <button
      type="button"
      onClick={() => void handleInstall()}
      title="Install RouteLLM as a desktop/mobile app"
      className={`inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 dark:border-cyan-400/30 bg-indigo-50/80 hover:bg-indigo-100/90 dark:bg-cyan-500/10 dark:hover:bg-cyan-500/20 text-indigo-700 dark:text-cyan-300 font-medium transition ${
        compact ? "px-2.5 py-1.5 text-[11px]" : "px-3.5 py-2 text-xs"
      }`}
    >
      <Download className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">Install App</span>
    </button>
  );
}

