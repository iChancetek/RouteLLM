import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";

/**
 * Production OpenTelemetry / WYRES Live Trace Exporter for RouteLLM Copilot & Agentic Turns.
 *
 * Reads configuration exclusively from server environment variables:
 *   WYRES_TRACING=true
 *   WYRES_API_KEY=...          (alias: CHANCETEK_IQ_API_KEY)
 *   WYRES_PROJECT=routellm-us  (alias: CHANCETEK_IQ_PROJECT)
 *   WYRES_ENVIRONMENT=...      (default: NODE_ENV || "production")
 *   WYRES_ENDPOINT=https://wyres.us/v1/traces (alias: CHANCETEK_IQ_ENDPOINT)
 *
 * Guarantees:
 * - Zero secrets hardcoded or exposed to client bundles.
 * - Correlates nested spans (Supervisor -> Input Safety -> NLP Router -> RAG / Live Workspace / Web -> Specialist Agents -> Output Safety) under one shared traceId + parentSpanId via AsyncLocalStorage.
 * - Strictly non-blocking & failure-isolated (3s timeout; errors never break chat, voice, or builds).
 */

export interface SpanContext {
  name: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  attributes: Record<string, string | number | boolean | undefined>;
  startedAt: number;
}

export interface WyresRuntimeConfig {
  enabled: boolean;
  apiKey: string | null;
  project: string;
  environment: string;
  endpoint: string | null;
}

interface ActiveTraceFrame {
  traceId: string;
  spanId: string;
}

const traceStorage = new AsyncLocalStorage<ActiveTraceFrame>();

let customExporterHook: ((payload: Record<string, unknown>, config: WyresRuntimeConfig) => void | Promise<void>) | null =
  null;

/** Test-only hook to inspect emitted OTLP/WYRES trace payloads without making network calls. */
export function __setWyresExporterHookForTests(
  hook: ((payload: Record<string, unknown>, config: WyresRuntimeConfig) => void | Promise<void>) | null
) {
  customExporterHook = hook;
}

export function getWyresRuntimeConfig(): WyresRuntimeConfig {
  const tracingRaw = (process.env.WYRES_TRACING || "").trim().toLowerCase();
  const apiKey =
    (process.env.WYRES_API_KEY || process.env.CHANCETEK_IQ_API_KEY || "").trim() || null;
  const project =
    (process.env.WYRES_PROJECT || process.env.CHANCETEK_IQ_PROJECT || "routellm-us").trim() ||
    "routellm-us";
  const environment =
    (process.env.WYRES_ENVIRONMENT || process.env.NODE_ENV || "production").trim() || "production";
  const endpoint =
    (process.env.WYRES_ENDPOINT || process.env.CHANCETEK_IQ_ENDPOINT || "").trim() || null;

  const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
  const enabled =
    (tracingRaw === "true" || tracingRaw === "1" || tracingRaw === "yes") &&
    Boolean(apiKey) &&
    Boolean(endpoint) &&
    (!isTestEnv || customExporterHook !== null);

  return {
    enabled,
    apiKey,
    project,
    environment,
    endpoint,
  };
}

function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString("hex");
}

function toOtlpAttributes(
  attrs: Record<string, string | number | boolean | undefined>
): Array<{ key: string; value: Record<string, unknown> }> {
  const out: Array<{ key: string; value: Record<string, unknown> }> = [];
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined) continue;
    if (typeof val === "boolean") {
      out.push({ key, value: { boolValue: val } });
    } else if (typeof val === "number") {
      if (Number.isInteger(val)) {
        out.push({ key, value: { intValue: String(val) } });
      } else {
        out.push({ key, value: { doubleValue: val } });
      }
    } else {
      out.push({ key, value: { stringValue: String(val) } });
    }
  }
  return out;
}

export function buildWyresOtlpPayload(params: {
  span: SpanContext;
  startMs: number;
  endMs: number;
  statusOk: boolean;
  errorMessage?: string;
  config: WyresRuntimeConfig;
}): Record<string, unknown> {
  const { span, startMs, endMs, statusOk, errorMessage, config } = params;
  const serviceName = String(span.attributes["service.name"] || "routellm-copilot");

  const spanBody: Record<string, unknown> = {
    traceId: span.traceId,
    spanId: span.spanId,
    name: span.name,
    kind: 1,
    startTimeUnixNano: String(BigInt(Math.max(0, Math.round(startMs))) * BigInt(1_000_000)),
    endTimeUnixNano: String(BigInt(Math.max(0, Math.round(endMs))) * BigInt(1_000_000)),
    attributes: toOtlpAttributes({
      ...span.attributes,
      "wyres.project": config.project,
      "deployment.environment": config.environment,
    }),
    status: {
      code: statusOk ? 1 : 2,
      ...(errorMessage ? { message: errorMessage.slice(0, 500) } : {}),
    },
  };
  if (span.parentSpanId) {
    spanBody.parentSpanId = span.parentSpanId;
  }

  return {
    resourceSpans: [
      {
        resource: {
          attributes: toOtlpAttributes({
            "service.name": serviceName,
            "service.version": "1.0.0",
            "wyres.project": config.project,
            "deployment.environment": config.environment,
          }),
        },
        scopeSpans: [
          {
            scope: { name: "routellm.copilot", version: "1.0.0" },
            spans: [spanBody],
          },
        ],
      },
    ],
  };
}

function dispatchWyresPayload(
  payload: Record<string, unknown>,
  config: WyresRuntimeConfig
): void {
  if (!config.enabled || !config.endpoint) return;

  if (customExporterHook) {
    try {
      void Promise.resolve(customExporterHook(payload, config)).catch(() => {});
    } catch {
      // ignore test hook errors
    }
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Wyres-Project": config.project,
    "X-Wyres-Environment": config.environment,
  };
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  void fetch(config.endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: controller.signal,
  })
    .catch(() => {
      // Strictly failure-isolated: WYRES outages NEVER affect Copilot UX
    })
    .finally(() => {
      clearTimeout(timer);
    });
}

export async function withWyresSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean | undefined>,
  fn: (span: SpanContext) => Promise<T>
): Promise<T> {
  const parent = traceStorage.getStore();
  const traceId = parent?.traceId ?? randomHex(16);
  const spanId = randomHex(8);
  const startedAt = Date.now();

  const span: SpanContext = {
    name,
    traceId,
    spanId,
    parentSpanId: parent?.spanId,
    attributes: {
      "service.name": "routellm-copilot",
      "gen_ai.operation.name": name.startsWith("copilot.specialist")
        ? "invoke_agent"
        : name.startsWith("copilot.realtime")
          ? "realtime_voice"
          : "copilot_step",
      ...attributes,
    },
    startedAt,
  };

  let statusOk = true;
  let errorMessage: string | undefined;

  return traceStorage.run({ traceId, spanId }, async () => {
    try {
      return await fn(span);
    } catch (err) {
      statusOk = false;
      errorMessage = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      const endMs = Date.now();
      span.attributes["duration_ms"] = endMs - startedAt;
      const config = getWyresRuntimeConfig();
      if (config.enabled) {
        const payload = buildWyresOtlpPayload({
          span,
          startMs: startedAt,
          endMs,
          statusOk,
          errorMessage,
          config,
        });
        dispatchWyresPayload(payload, config);
      }
    }
  });
}
