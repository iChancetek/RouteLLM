import { NextResponse } from "next/server";
import {
  type ContextCandidateChunk,
  enforceInputSecurity,
  rerankInputContext,
} from "@/lib/copilot/input-safety";
import { retrieveHybridKnowledge } from "@/lib/copilot/knowledge";
import {
  extractWorkspaceAuthFromRequest,
  fetchLiveWorkspaceSnapshot,
} from "@/lib/copilot/live-workspace";
import { withWyresSpan } from "@/lib/copilot/observability";
import {
  CONTENT_SAFETY_REJECTION_VOICE,
  enforceOutputSafety,
} from "@/lib/copilot/output-safety";
import { checkRateLimit } from "@/lib/copilot/security";
import { runCopilotSupervisor } from "@/lib/copilot/supervisor";
import { runLiveWebSearch } from "@/lib/copilot/web-search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface VoiceToolRequestBody {
  name?: string;
  arguments?: Record<string, unknown> | string;
  tenantId?: string | null;
}

export async function POST(request: Request) {
  const rl = checkRateLimit(request, "copilot_voice_tool");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Voice tool rate limit exceeded." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "no-store",
        },
      }
    );
  }

  let body: VoiceToolRequestBody;
  try {
    body = (await request.json()) as VoiceToolRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const toolName = typeof body.name === "string" ? body.name.trim() : "";
  let args: Record<string, unknown> = {};
  if (typeof body.arguments === "string") {
    try {
      args = JSON.parse(body.arguments) as Record<string, unknown>;
    } catch {
      args = {};
    }
  } else if (body.arguments && typeof body.arguments === "object") {
    args = body.arguments;
  }

  const query = String(args.question || args.query || "").trim();
  const focus = typeof args.focus === "string" ? args.focus.slice(0, 180) : undefined;
  const pageContext =
    typeof args.pageContext === "string" ? args.pageContext.slice(0, 180) : undefined;
  const workspaceAuth = extractWorkspaceAuthFromRequest(request, body.tenantId);

  if (toolName !== "get_live_workspace_telemetry" && !query) {
    return NextResponse.json(
      { error: "Tool call requires a non-empty question or query argument." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  return withWyresSpan("copilot.realtime.tool", { tool: toolName }, async () => {
    try {
      // Mandatory Pre-Execution Input Security Gate on all Voice Tool arguments
      const combinedToolInput = [query, focus].filter(Boolean).join(" ").trim();
      let safeQuery = query;
      let safeFocus = focus;

      if (combinedToolInput) {
        const inputGate = await enforceInputSecurity({
          rawInput: combinedToolInput,
          source: toolName || "realtime_voice_tool",
          modality: "voice_tool_args",
          tenantId: workspaceAuth?.tenantId ?? null,
        });
        if (!inputGate.allowed) {
          return NextResponse.json(
            {
              summary: inputGate.rejectionVoiceText || CONTENT_SAFETY_REJECTION_VOICE,
              sources: [],
              agentsUsed: [],
              usedWebSearch: false,
              blocked: true,
            },
            {
              headers: {
                "Cache-Control": "no-store",
                "X-Copilot-Input-Decision": inputGate.decision,
              },
            }
          );
        }
        if (query) {
          const qGate = await enforceInputSecurity({
            rawInput: query,
            source: toolName || "realtime_voice_tool",
            modality: "voice_tool_args",
            tenantId: workspaceAuth?.tenantId ?? null,
          });
          safeQuery = qGate.sanitizedInput || query;
        }
        if (focus) {
          safeFocus = inputGate.sanitizedInput.slice(0, 180) || focus;
        }
      }

      if (toolName === "get_live_workspace_telemetry") {
        const live = await fetchLiveWorkspaceSnapshot(workspaceAuth, {
          focus: safeFocus || safeQuery || undefined,
          timeoutMs: 4500,
        });
        if (!live) {
          return NextResponse.json(
            {
              summary:
                "Live tenant telemetry is unavailable because the visitor is either signed out or the workspace session expired. Ask them to sign in to RouteLLM to inspect live app and gateway metrics.",
              sources: [],
              agentsUsed: ["billing_observability"],
              usedWebSearch: false,
              usedLiveTelemetry: false,
            },
            { headers: { "Cache-Control": "no-store" } }
          );
        }
        const safeLive = await enforceOutputSafety({
          candidateText: live.promptContextText.slice(0, 5500),
          source: "get_live_workspace_telemetry",
          modality: "voice_tool",
          userQuery: safeFocus || safeQuery || undefined,
          tenantId: workspaceAuth?.tenantId ?? null,
          allowMildProfanityRedaction: true,
          maxRegenerations: 0,
        });
        return NextResponse.json(
          {
            summary: safeLive.outputText,
            sources: [
              {
                id: `live-workspace-${live.tenantId}`,
                title: `Live Workspace (${live.tenantName})`,
                url: "https://routellm.us",
                domain: "live_telemetry",
                sourceType: "live_telemetry",
              },
            ],
            agentsUsed: ["billing_observability", "routing_architect"],
            usedWebSearch: false,
            usedLiveTelemetry: true,
          },
          { headers: { "Cache-Control": "no-store" } }
        );
      }

      if (toolName === "search_platform_knowledge") {
        const rag = await retrieveHybridKnowledge(safeQuery, { topK: 5 });
        const ragChunks: ContextCandidateChunk[] = rag.evidenceText
          .split(/\n{2,}/)
          .map((c, idx) => ({
            id: `vrag-${idx}`,
            sourceType: c.startsWith("[Firestore Vector RAG")
              ? ("firestore_vector" as const)
              : ("catalog" as const),
            content: c.trim(),
          }))
          .filter((c) => c.content.length > 0);
        const reranked = rerankInputContext(safeQuery, ragChunks, { maxTotalChars: 3200 });
        const safeRag = await enforceOutputSafety({
          candidateText: reranked.combinedText.slice(0, 3200),
          source: "search_platform_knowledge",
          modality: "voice_tool",
          userQuery: safeQuery,
          tenantId: workspaceAuth?.tenantId ?? null,
          allowMildProfanityRedaction: true,
          maxRegenerations: 0,
        });
        return NextResponse.json(
          {
            summary: safeRag.outputText,
            sources: rag.sources,
            agentsUsed: ["onboarding_support"],
            usedWebSearch: false,
            usedFirestoreVector: rag.usedFirestoreVector,
          },
          { headers: { "Cache-Control": "no-store" } }
        );
      }

      if (toolName === "search_live_web") {
        const web = await runLiveWebSearch(safeQuery);
        const webChunks: ContextCandidateChunk[] = (web.summaryText || "")
          .split(/\n{2,}/)
          .map((c, idx) => ({
            id: `vweb-${idx}`,
            sourceType: "live_web" as const,
            content: c.trim(),
          }))
          .filter((c) => c.content.length > 0);
        const rerankedWeb = rerankInputContext(safeQuery, webChunks, { maxTotalChars: 3200 });
        const rawWebSummary =
          rerankedWeb.combinedText ||
          "Live web search is not configured with BRAVE_API_KEY or SERPAPI_API_KEY on this server. Answer using RouteLLM's verified knowledge where possible.";
        const safeWeb = await enforceOutputSafety({
          candidateText: rawWebSummary,
          source: "search_live_web",
          modality: "voice_tool",
          userQuery: safeQuery,
          tenantId: workspaceAuth?.tenantId ?? null,
          allowMildProfanityRedaction: true,
          maxRegenerations: 0,
        });
        return NextResponse.json(
          {
            summary: safeWeb.outputText,
            sources: web.sources,
            agentsUsed: ["gateway_sdk"],
            usedWebSearch: web.usedWebSearch,
          },
          { headers: { "Cache-Control": "no-store" } }
        );
      }

      // `consult_copilot_supervisor` or `run_technical_analyst`
      const prompt =
        toolName === "run_technical_analyst"
          ? `Technical deep-dive requested (keep spoken summary concise yet accurate): ${safeQuery}`
          : safeQuery;

      const res = await runCopilotSupervisor({
        message: prompt,
        pageContext,
        forceWebSearch: false,
        workspaceAuth,
      });

      const safeSummary = await enforceOutputSafety({
        candidateText: res.summary.slice(0, 3800),
        source: toolName || "consult_copilot_supervisor",
        modality: "voice_tool",
        userQuery: safeQuery,
        tenantId: workspaceAuth?.tenantId ?? null,
        allowMildProfanityRedaction: false,
        maxRegenerations: 0,
      });

      return NextResponse.json(
        {
          summary: safeSummary.outputText,
          sources: res.sources,
          agentsUsed: res.agentsUsed,
          usedWebSearch: res.usedWebSearch,
          usedFirestoreVector: res.usedFirestoreVector,
          usedLiveTelemetry: res.usedLiveTelemetry,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error ? err.message : "Failed to execute Realtime voice tool.",
        },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }
  });
}

