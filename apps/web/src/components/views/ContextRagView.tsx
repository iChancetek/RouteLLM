"use client";

import React, { useEffect, useState } from "react";
import { BookOpen, Plus, Search, Upload } from "lucide-react";
import { useAuthTenant } from "@/context/AuthTenantContext";
import { gatewayApi } from "@/lib/api/gateway";
import { KnowledgeCollectionRecord, VectorSearchResponse } from "@/lib/types";

export function ContextRagView() {
  const { activeTenantId, permissions, getIdToken } = useAuthTenant();
  const [collections, setCollections] = useState<KnowledgeCollectionRecord[]>([]);
  const [activeColId, setActiveColId] = useState("");
  const [colName, setColName] = useState("");
  const [docTitle, setDocTitle] = useState("");
  const [docText, setDocText] = useState("");
  const [query, setQuery] = useState("");
  const [searchResult, setSearchResult] = useState<VectorSearchResponse | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canWrite = permissions.includes("files:write");

  async function load() {
    if (!activeTenantId) return;
    try {
      const token = await getIdToken();
      const cols = await gatewayApi.listKnowledgeCollections(token, activeTenantId);
      setCollections(cols);
      if (!activeColId && cols[0]) setActiveColId(cols[0].collectionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load knowledge collections.");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenantId]);

  async function handleCreateCol(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const col = await gatewayApi.createKnowledgeCollection(token, activeTenantId, {
        name: colName,
        embeddingProvider: "openai",
        embeddingModel: "text-embedding-3-small",
        embeddingDimensions: 1536,
      });
      setColName("");
      setActiveColId(col.collectionId);
      setFeedback("Knowledge collection created with OpenAI default embedding configuration.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create collection.");
    }
  }

  async function handleIngest(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !activeColId) return;
    setError(null);
    try {
      const token = await getIdToken();
      const res = await gatewayApi.ingestDocument(token, activeTenantId, activeColId, {
        title: docTitle,
        fileName: `${docTitle.toLowerCase().replace(/\s+/g, "_")}.txt`,
        contentType: "text/plain",
        contentText: docText,
      });
      setDocTitle("");
      setDocText("");
      setFeedback(`Indexed ${res.chunksCreated} vector chunks in Firestore (${res.embeddingModel}).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Document ingestion failed.");
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTenantId || !activeColId || !query.trim()) return;
    setError(null);
    try {
      const token = await getIdToken();
      setSearchResult(await gatewayApi.vectorSearch(token, activeTenantId, activeColId, query));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Vector search failed.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Context Intelligence & Firestore Vector Search</h1>
        <p className="text-xs text-slate-400 mt-1">
          Tenant-isolated knowledge collections using OpenAI embeddings by default behind a
          provider-neutral interface, persisted and searched natively via Firestore Vector Search.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
          {feedback}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Create Collection & Ingest */}
        <div className="space-y-4">
          {canWrite && (
            <form
              onSubmit={handleCreateCol}
              className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 flex gap-2"
            >
              <input
                type="text"
                required
                minLength={2}
                value={colName}
                onChange={(e) => setColName(e.target.value)}
                placeholder="New knowledge collection name..."
                className="flex-1 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Create
              </button>
            </form>
          )}

          <div className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">
                Collections ({collections.length})
              </h2>
            </div>
            {collections.map((c) => (
              <button
                key={c.collectionId}
                type="button"
                onClick={() => setActiveColId(c.collectionId)}
                className={`w-full text-left p-3 rounded-xl border text-xs ${
                  activeColId === c.collectionId
                    ? "bg-indigo-500/15 border-indigo-400/50 text-white"
                    : "bg-obsidian-950 border-slate-800 text-slate-300"
                }`}
              >
                <p className="font-medium">{c.name}</p>
                <p className="text-[11px] font-mono text-slate-400">
                  {c.embeddingProvider}/{c.embeddingModel} ({c.embeddingDimensions}d) ·{" "}
                  {c.documentsCount} docs · {c.chunksCount} chunks
                </p>
              </button>
            ))}
          </div>

          {canWrite && activeColId && (
            <form
              onSubmit={handleIngest}
              className="p-4 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-3"
            >
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-indigo-400" />
                <h2 className="text-sm font-semibold text-white">Ingest & Embed Document</h2>
              </div>
              <input
                type="text"
                required
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="Document title"
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <textarea
                rows={4}
                required
                value={docText}
                onChange={(e) => setDocText(e.target.value)}
                placeholder="Paste document text, Markdown, CSV, or JSON to chunk & vector-index..."
                className="w-full px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold"
              >
                Chunk & Index in Firestore
              </button>
            </form>
          )}
        </div>

        {/* Live Vector Similarity Search */}
        <div className="p-5 rounded-2xl bg-obsidian-900 border border-slate-800 space-y-4">
          <div className="flex items-center gap-2">
            <Search className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Vector Similarity Retrieval</h2>
          </div>

          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              type="text"
              required
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Semantic search query..."
              className="flex-1 px-3 py-2 rounded-lg bg-obsidian-950 border border-slate-700 text-xs text-white"
            />
            <button
              type="submit"
              disabled={!activeColId}
              className="px-4 py-2 rounded-lg bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              Search
            </button>
          </form>

          {searchResult && (
            <div className="space-y-3 text-xs">
              <p className="font-mono text-[11px] text-cyan-300">
                {searchResult.hits.length} cited chunks · {searchResult.totalContextTokens} tokens
                packed
              </p>
              {searchResult.hits.map((hit) => (
                <div
                  key={hit.chunkId}
                  className="p-3 rounded-xl bg-obsidian-950 border border-slate-800 space-y-1"
                >
                  <div className="flex justify-between font-mono text-[11px] text-slate-400">
                    <span>
                      [{hit.citationIndex}] {hit.documentTitle} (#{hit.chunkIndex})
                    </span>
                    <span className="text-emerald-300">sim: {hit.similarityScore}</span>
                  </div>
                  <p className="text-slate-200 whitespace-pre-wrap">{hit.text}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

