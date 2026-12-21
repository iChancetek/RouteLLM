import { afterEach, describe, expect, it } from "vitest";
import {
  __setWyresExporterHookForTests,
  getWyresRuntimeConfig,
  withWyresSpan,
} from "../copilot/observability";

describe("WYRES Copilot live trace exporter", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    __setWyresExporterHookForTests(null);
    process.env = { ...originalEnv };
  });

  it("propagates shared traceId and parentSpanId across nested agentic spans", async () => {
    process.env.WYRES_TRACING = "true";
    process.env.WYRES_API_KEY = "wyr_test_demo_key_1234";
    process.env.WYRES_PROJECT = "routellm-us";
    process.env.WYRES_ENVIRONMENT = "production";
    process.env.WYRES_ENDPOINT = "https://wyres.us/v1/traces";

    const emitted: Array<{ payload: Record<string, unknown>; project: string }> = [];
    __setWyresExporterHookForTests((payload, cfg) => {
      emitted.push({ payload, project: cfg.project });
    });

    const cfg = getWyresRuntimeConfig();
    expect(cfg.enabled).toBe(true);
    expect(cfg.project).toBe("routellm-us");
    expect(cfg.endpoint).toBe("https://wyres.us/v1/traces");

    await withWyresSpan("copilot.chat.turn", { tenant_id: "t1" }, async () => {
      await withWyresSpan("copilot.specialist", { agent_id: "routing_architect" }, async () => {
        return "ok";
      });
    });

    expect(emitted).toHaveLength(2);
    const childSpan = (
      emitted[0].payload.resourceSpans as Array<{
        scopeSpans: Array<{ spans: Array<Record<string, unknown>> }>;
      }>
    )[0].scopeSpans[0].spans[0];
    const rootSpan = (
      emitted[1].payload.resourceSpans as Array<{
        scopeSpans: Array<{ spans: Array<Record<string, unknown>> }>;
      }>
    )[0].scopeSpans[0].spans[0];

    expect(rootSpan.name).toBe("copilot.chat.turn");
    expect(childSpan.name).toBe("copilot.specialist");
    expect(childSpan.traceId).toBe(rootSpan.traceId);
    expect(childSpan.parentSpanId).toBe(rootSpan.spanId);
    expect(emitted[0].project).toBe("routellm-us");
  });

  it("supports CHANCETEK_IQ_* backward-compatibility env aliases", () => {
    delete process.env.WYRES_API_KEY;
    delete process.env.WYRES_PROJECT;
    delete process.env.WYRES_ENDPOINT;
    process.env.WYRES_TRACING = "true";
    process.env.CHANCETEK_IQ_API_KEY = "wyr_alias_test_5678";
    process.env.CHANCETEK_IQ_PROJECT = "routellm-us";
    process.env.CHANCETEK_IQ_ENDPOINT = "https://wyres.us/v1/traces";

    __setWyresExporterHookForTests(() => {});
    const cfg = getWyresRuntimeConfig();
    expect(cfg.enabled).toBe(true);
    expect(cfg.apiKey).toBe("wyr_alias_test_5678");
    expect(cfg.project).toBe("routellm-us");
    expect(cfg.endpoint).toBe("https://wyres.us/v1/traces");
  });
});

