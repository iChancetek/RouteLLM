"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

export type ThemeMode = "light" | "dark";

const STORAGE_KEY = "routellm-theme";

interface ThemeContextValue {
  theme: ThemeMode;
  isLight: boolean;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function applyThemeToDocument(next: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (next === "dark") {
    root.classList.add("dark");
    root.classList.remove("light");
  } else {
    root.classList.add("light");
    root.classList.remove("dark");
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>("light");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "dark" || saved === "light") {
        setThemeState(saved);
        applyThemeToDocument(saved);
        return;
      }
    } catch {
      // ignore storage errors
    }
    applyThemeToDocument("light");
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    applyThemeToDocument(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "light" ? "dark" : "light");
  }, [theme, setTheme]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        isLight: theme === "light",
        setTheme,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      theme: "light" as ThemeMode,
      isLight: true,
      setTheme: () => {},
      toggleTheme: () => {},
    };
  }
  return ctx;
}

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();

  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex items-center p-0.5 rounded-xl bg-slate-200/80 dark:bg-white/[0.05] border border-slate-300/80 dark:border-white/[0.1] backdrop-blur-md"
    >
      <button
        type="button"
        onClick={() => setTheme("light")}
        title="Switch to Light Mode"
        className={`inline-flex items-center gap-1.5 rounded-[10px] transition ${
          compact ? "px-2 py-1" : "px-2.5 py-1"
        } text-[11px] font-medium ${
          theme === "light"
            ? "bg-white text-slate-900 shadow-sm"
            : "text-slate-400 hover:text-slate-200"
        }`}
      >
        <Sun className="w-3.5 h-3.5 text-amber-500" />
        {!compact && <span>Light</span>}
      </button>
      <button
        type="button"
        onClick={() => setTheme("dark")}
        title="Switch to Dark Mode"
        className={`inline-flex items-center gap-1.5 rounded-[10px] transition ${
          compact ? "px-2 py-1" : "px-2.5 py-1"
        } text-[11px] font-medium ${
          theme === "dark"
            ? "bg-slate-900 text-cyan-300 shadow-sm border border-white/[0.08]"
            : "text-slate-600 hover:text-slate-900"
        }`}
      >
        <Moon className="w-3.5 h-3.5" />
        {!compact && <span>Dark</span>}
      </button>
    </div>
  );
}

