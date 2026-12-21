import { NextResponse } from "next/server";
import { extractWorkspaceAuthFromRequest } from "@/lib/copilot/live-workspace";
import { withWyresSpan } from "@/lib/copilot/observability";
import {
  checkRateLimit,
  validateImageDataUri,
} from "@/lib/copilot/security";
import {
  runCopilotSupervisor,
  runCopilotSupervisorStream,
  type CopilotHistoryTurn,
} from "@/lib/copilot/supervisor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ChatRequestBody {
  message?: string;
  history?: CopilotHistoryTurn[];
  imageDataUri?: string | null;
  pageContext?: string;
  tenantId?: string | null;
  forceWebSearch?: boolean;
  stream?: boolean;
}

export async function POST(request: Request) {
  const rl = checkRateLimit(request, "copilot_chat");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please wait a moment before sending another message." },
      {
        status: 429,
        headers: {
          "Retry-After": String(rl.retryAfterSec),
          "Cache-Control": "no-store",
        },
      }
    );
  }

  let body: ChatRequestBody;
  try {
    body = (await request.json()) as ChatRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rawMessage = typeof body.message === "string" ? body.message.trim() : "";
  const hasImage = typeof body.imageDataUri === "string" && body.imageDataUri.trim().length > 0;

  if (!rawMessage && !hasImage) {
    return NextResponse.json(
      { error: "Provide a text message or attach an image to analyze." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (rawMessage.length > 8000) {
    return NextResponse.json(
      { error: "Message exceeds maximum length of 8,000 characters." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  let normalizedImageUri: string | null = null;
  if (hasImage && body.imageDataUri) {
    const imgCheck = validateImageDataUri(body.imageDataUri);
    if (!imgCheck.ok) {
      return NextResponse.json(
        { error: imgCheck.error || "Invalid image payload." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    normalizedImageUri = imgCheck.normalizedUri ?? null;
  }

  const effectiveMessage =
    rawMessage ||
    "Please carefully analyze this screenshot/diagram, read all visible text or errors, and explain what it means in the context of RouteLLM.";

  const safeHistory: CopilotHistoryTurn[] = Array.isArray(body.history)
    ? body.history
        .filter(
          (t) =>
            t &&
            (t.role === "user" || t.role === "assistant") &&
            typeof t.content === "string"
        )
        .slice(-20)
    : [];

  const wantStream = body.stream !== false;
  const workspaceAuth = extractWorkspaceAuthFromRequest(request, body.tenantId);

  if (!wantStream) {
    return withWyresSpan(
      "copilot.chat.turn",
      {
        "routellm.tenant.id": workspaceAuth?.tenantId,
        has_image: hasImage,
        stream: false,
        page_context: typeof body.pageContext === "string" ? body.pageContext.slice(0, 120) : undefined,
      },
      async (span) => {
        try {
          const result = await runCopilotSupervisor({
            message: effectiveMessage,
            history: safeHistory,
            imageDataUri: normalizedImageUri,
            pageContext: typeof body.pageContext === "string" ? body.pageContext.slice(0, 200) : undefined,
            forceWebSearch: Boolean(body.forceWebSearch),
            workspaceAuth,
          });
          span.attributes["copilot.agents_used"] = result.agentsUsed.join(",");
          span.attributes["copilot.model"] = result.modelUsed;
          span.attributes["copilot.used_web_search"] = result.usedWebSearch;
          span.attributes["copilot.used_firestore_vector"] = result.usedFirestoreVector;
          span.attributes["copilot.used_live_telemetry"] = result.usedLiveTelemetry;
          return NextResponse.json(result, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (err) {
          return NextResponse.json(
            {
              error:
                err instanceof Error ? err.message : "Failed to complete Copilot request.",
            },
            { status: 500, headers: { "Cache-Control": "no-store" } }
          );
        }
      }
    );
  }

  // Server-Sent Events (SSE) Streaming Mode
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (eventType: string, payload: unknown) => {
        const chunk = `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
        controller.enqueue(encoder.encode(chunk));
      };

      await withWyresSpan(
        "copilot.chat.turn",
        {
          "routellm.tenant.id": workspaceAuth?.tenantId,
          has_image: hasImage,
          stream: true,
          page_context: typeof body.pageContext === "string" ? body.pageContext.slice(0, 120) : undefined,
        },
        async (span) => {
          try {
            for await (const ev of runCopilotSupervisorStream({
              message: effectiveMessage,
              history: safeHistory,
              imageDataUri: normalizedImageUri,
              pageContext:
                typeof body.pageContext === "string" ? body.pageContext.slice(0, 200) : undefined,
              forceWebSearch: Boolean(body.forceWebSearch),
              workspaceAuth,
            })) {
              if (ev.type === "done") {
                span.attributes["copilot.agents_used"] = ev.agentsUsed.join(",");
                span.attributes["copilot.model"] = ev.modelUsed;
                span.attributes["copilot.used_web_search"] = ev.usedWebSearch;
                span.attributes["copilot.used_firestore_vector"] = ev.usedFirestoreVector;
                span.attributes["copilot.used_live_telemetry"] = ev.usedLiveTelemetry;
              }
              sendEvent(ev.type, ev);
            }
          } catch (err) {
            sendEvent("error", {
              type: "error",
              message:
                err instanceof Error ? err.message : "Unexpected Copilot streaming error.",
            });
          } finally {
            controller.close();
          }
        }
      );
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

