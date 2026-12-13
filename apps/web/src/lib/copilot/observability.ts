/**
 * Lightweight OpenTelemetry / WYRES span wrapper for RouteLLM Copilot operations.
 * Safe no-op telemetry wrapper when no external OTLP collector is attached.
 */
export interface SpanContext {
  name: string;
  attributes: Record<string, string | number | boolean | undefined>;
  startedAt: number;
}

export async function withWyresSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean | undefined>,
  fn: (span: SpanContext) => Promise<T>
): Promise<T> {
  const span: SpanContext = {
    name,
    attributes: { ...attributes, "service.name": "routellm-copilot" },
    startedAt: Date.now(),
  };
  try {
    return await fn(span);
  } finally {
    span.attributes["duration_ms"] = Date.now() - span.startedAt;
  }
}

