import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { MultimodalCopilot } from "@/components/copilot/MultimodalCopilot";
import { RouteLLMLogo } from "@/components/RouteLLMLogo";
import { ThemeToggle } from "@/context/ThemeContext";

export const metadata = {
  title: "RouteLLM AI Copilot — Voice · Vision · Multi-Agent RAG",
  description:
    "Full-duplex WebRTC Live Voice, high-detail Vision, Firestore Vector Search RAG, and Live Web Search Copilot for RouteLLM.",
};

export default function CopilotPage() {
  return (
    <div className="min-h-screen bg-[#F5F7FB] dark:bg-[#03050A] future-grid-bg text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-14 px-4 sm:px-6 border-b border-slate-900/[0.07] dark:border-white/[0.06] bg-white/80 dark:bg-[#040710]/80 backdrop-blur-xl flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Console</span>
          </Link>
          <span className="text-slate-300 dark:text-slate-700">/</span>
          <RouteLLMLogo size="sm" />
        </div>
        <ThemeToggle compact />
      </header>

      <main className="flex-1 p-3 sm:p-5 flex items-center justify-center">
        <MultimodalCopilot embedded />
      </main>
    </div>
  );
}

