import type { CopilotSourceCitation } from "./knowledge";

export interface LiveWebSearchResult {
  usedWebSearch: boolean;
  providersUsed: string[];
  summaryText: string;
  sources: CopilotSourceCitation[];
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

interface RawWebSnippet {
  title: string;
  url: string;
  snippet: string;
  provider: string;
}

async function searchBrave(query: string): Promise<RawWebSnippet[]> {
  const braveKey = process.env.BRAVE_API_KEY?.trim();
  const braveMcpUrl = process.env.BRAVE_MCP_URL?.trim();

  // Optional Brave MCP HTTP bridge if configured
  if (braveMcpUrl) {
    try {
      const res = await fetchWithTimeout(
        braveMcpUrl,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(braveKey ? { "X-Subscription-Token": braveKey } : {}),
          },
          body: JSON.stringify({ query, count: 5 }),
        },
        10_000
      );
      if (res.ok) {
        const data = (await res.json()) as {
          results?: Array<{ title?: string; url?: string; description?: string; snippet?: string }>;
        };
        if (Array.isArray(data.results) && data.results.length > 0) {
          return data.results.slice(0, 5).map((r) => ({
            title: String(r.title || "Web Result"),
            url: String(r.url || ""),
            snippet: String(r.description || r.snippet || ""),
            provider: "brave_mcp",
          }));
        }
      }
    } catch {
      // Fall through to Brave REST API
    }
  }

  if (!braveKey) return [];
  try {
    const endpoint = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(
      query
    )}&count=5`;
    const res = await fetchWithTimeout(
      endpoint,
      {
        headers: {
          Accept: "application/json",
          "X-Subscription-Token": braveKey,
        },
      },
      10_000
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
    };
    return (data.web?.results ?? []).slice(0, 5).map((r) => ({
      title: String(r.title || "Brave Result"),
      url: String(r.url || ""),
      snippet: String(r.description || ""),
      provider: "brave",
    }));
  } catch {
    return [];
  }
}

async function searchSerpApi(query: string): Promise<RawWebSnippet[]> {
  const serpKey = process.env.SERPAPI_API_KEY?.trim();
  if (!serpKey) return [];
  try {
    const endpoint = `https://serpapi.com/search.json?engine=google&q=${encodeURIComponent(
      query
    )}&num=5&api_key=${encodeURIComponent(serpKey)}`;
    const res = await fetchWithTimeout(endpoint, { headers: { Accept: "application/json" } }, 10_000);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      answer_box?: { title?: string; answer?: string; snippet?: string; link?: string };
      knowledge_graph?: { title?: string; description?: string; website?: string };
      organic_results?: Array<{ title?: string; link?: string; snippet?: string }>;
    };

    const items: RawWebSnippet[] = [];
    if (data.answer_box) {
      const ab = data.answer_box;
      const text = ab.answer || ab.snippet || "";
      if (text) {
        items.push({
          title: ab.title || "Google Answer Box",
          url: ab.link || "https://google.com",
          snippet: text,
          provider: "serpapi_answer_box",
        });
      }
    }
    if (data.knowledge_graph?.description) {
      items.push({
        title: data.knowledge_graph.title || "Knowledge Graph",
        url: data.knowledge_graph.website || "https://google.com",
        snippet: data.knowledge_graph.description,
        provider: "serpapi_kg",
      });
    }
    for (const r of (data.organic_results ?? []).slice(0, 5)) {
      if (!r.link) continue;
      items.push({
        title: String(r.title || "Search Result"),
        url: String(r.link),
        snippet: String(r.snippet || ""),
        provider: "serpapi",
      });
    }
    return items;
  } catch {
    return [];
  }
}

export function isLiveWebSearchConfigured(): boolean {
  return Boolean(
    process.env.BRAVE_API_KEY?.trim() ||
      process.env.BRAVE_MCP_URL?.trim() ||
      process.env.SERPAPI_API_KEY?.trim()
  );
}

/**
 * Queries Brave Search REST/MCP and SerpAPI in parallel with 10s timeouts,
 * extracting answer boxes, knowledge graph entries, and organic snippets.
 */
export async function runLiveWebSearch(query: string): Promise<LiveWebSearchResult> {
  if (!isLiveWebSearchConfigured()) {
    return {
      usedWebSearch: false,
      providersUsed: [],
      summaryText: "",
      sources: [],
    };
  }

  const [braveRes, serpRes] = await Promise.allSettled([
    searchBrave(query),
    searchSerpApi(query),
  ]);

  const combined: RawWebSnippet[] = [];
  const providers = new Set<string>();

  if (braveRes.status === "fulfilled" && braveRes.value.length > 0) {
    providers.add("brave");
    combined.push(...braveRes.value);
  }
  if (serpRes.status === "fulfilled" && serpRes.value.length > 0) {
    providers.add("serpapi");
    combined.push(...serpRes.value);
  }

  const seenUrls = new Set<string>();
  const deduped: RawWebSnippet[] = [];
  for (const item of combined) {
    const key = item.url.toLowerCase();
    if (!key || seenUrls.has(key)) continue;
    seenUrls.add(key);
    deduped.push(item);
    if (deduped.length >= 6) break;
  }

  if (deduped.length === 0) {
    return {
      usedWebSearch: false,
      providersUsed: Array.from(providers),
      summaryText: "",
      sources: [],
    };
  }

  const sources: CopilotSourceCitation[] = deduped.map((d, idx) => {
    let host = "web";
    try {
      host = new URL(d.url).hostname.replace(/^www\./, "");
    } catch {
      host = "web";
    }
    return {
      id: `web-${idx + 1}`,
      title: d.title,
      url: d.url,
      domain: host,
      sourceType: "live_web",
      snippet: d.snippet.slice(0, 180),
    };
  });

  const summaryText = deduped
    .map((d, i) => `[Web ${i + 1} | ${d.title} (${d.url})]\n${d.snippet}`)
    .join("\n\n");

  return {
    usedWebSearch: true,
    providersUsed: Array.from(providers),
    summaryText,
    sources,
  };
}

