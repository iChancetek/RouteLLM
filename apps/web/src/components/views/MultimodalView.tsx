"use client";

import React, { useEffect, useState } from "react";
import { Image as ImageIcon, Play } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";

export function MultimodalView() {
  const { activeTenantId, getIdToken } = useAuthTenant();
  const [caps, setCaps] = useState<
    Record<string, Array<{ entryId: string; servingProvider: string; modelId: string }>>
  >({});
  const [modality, setModality] = useState<"image" | "audio" | "video" | "document">("image");
  const [mediaUrl, setMediaUrl] = useState("");
  const [prompt, setPrompt] = useState("Analyze and extract key details from this media.");
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      if (!activeTenantId) return;
      try {
        const token = await getIdToken();
        setCaps(await gatewayApi.getMultimodalCapabilities(token, activeTenantId));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load multimodal capabilities.");
      }
    }
    void load();
  }, [activeTenantId, getIdToken]);

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setRunning(true);
    setError(null);
    setOutput("");
    try {
      const token = await getIdToken();
      const res = await gatewayApi.analyzeMultimodal(token, activeTenantId, {
        modality,
        model: "auto",
        prompt,
        mediaUrl,
      });
      setOutput(
        `[${res.routellm.serving_provider}/${res.model} · ${res.routellm.latency_ms} ms]\n\n${
          res.choices[0]?.message?.content ?? ""
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Multimodal analysis failed.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Multimodal AI Engine</h1>
        <p className="text-xs text-slate-400 mt-1">
          Capability-enforced routing across text, image, audio, video, and document models. Layer
          1 strictly blocks routing multimodal inputs to models that do not support the required
          modality.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {(["text", "image", "audio", "video", "embedding"] as const).map((mod) => (
          <div key={mod} className="p-4 rounded-xl bg-obsidian-900 border border-slate-800">
            <p className="text-[10px] font-mono uppercase text-slate-400">{mod}</p>
            <p className="text-xl font-semibold text-white mt-1">{caps[mod]?.length ?? 0}</p>
            <p className="text-[11px] text-slate-500">capable models</p>
          </div>
        ))}
      </div>

      <form
        onSubmit={handleAnalyze}
        className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4"
      >
        <div className="flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">
            Auto-Routed Multimodal Analysis
          </h2>
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <select
            value={modality}
            onChange={(e) => setModality(e.target.value as typeof modality)}
            className="px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
          >
            <option value="image">Image Understanding (Vision)</option>
            <option value="audio">Audio Understanding</option>
            <option value="video">Video Understanding</option>
            <option value="document">Document Analysis</option>
          </select>
          <input
            type="url"
            required
            value={mediaUrl}
            onChange={(e) => setMediaUrl(e.target.value)}
            placeholder="https://... (or signed Firebase Storage URL)"
            className="sm:col-span-2 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white font-mono"
          />
        </div>
        <input
          type="text"
          required
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
        />
        <button
          type="submit"
          disabled={running}
          className="px-4 py-2 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Play className="w-3.5 h-3.5" />
          {running ? "Analyzing..." : "Route & Analyze Media"}
        </button>
        {output && (
          <div className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 text-xs text-slate-200 whitespace-pre-wrap font-mono">
            {output}
          </div>
        )}
      </form>
    </div>
  );
}

