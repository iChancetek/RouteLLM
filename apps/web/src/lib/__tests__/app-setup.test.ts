import { describe, expect, it } from "vitest";
import {
  APP_SETUP_TEMPLATES,
  buildAppIntegrationKit,
  detectProviderUrlMismatch,
  sanitizeProviderApiKey,
} from "../app-setup";
import { ProviderPresetDescriptor } from "../types";

const OPENAI_PRESET: ProviderPresetDescriptor = {
  servingProvider: "openai",
  displayName: "OpenAI",
  protocol: "openai_compatible",
  defaultBaseUrl: "https://api.openai.com/v1",
  regionalEndpoints: { global: "https://api.openai.com/v1" },
  requiresApiKey: true,
  isSelfHosted: false,
  discoveryPath: "/models",
  typicalModelFamilies: ["openai"],
};

const VLLM_PRESET: ProviderPresetDescriptor = {
  servingProvider: "self_hosted_vllm",
  displayName: "vLLM (Self-Hosted)",
  protocol: "openai_compatible",
  defaultBaseUrl: null,
  regionalEndpoints: {},
  requiresApiKey: false,
  isSelfHosted: true,
  discoveryPath: "/models",
  typicalModelFamilies: ["llama", "deepseek"],
};

describe("app-setup helpers", () => {
  it("auto-sanitizes accidental env var assignments, export prefixes, Bearer, and quotes", () => {
    const rawEnv = 'export OPENAI_API_KEY="sk-test-1234567890"';
    const res = sanitizeProviderApiKey(rawEnv);
    expect(res.cleaned).toBe("sk-test-1234567890");
    expect(res.wasSanitized).toBe(true);
    expect(res.note).toContain("Auto-cleaned");

    const rawBearer = "Bearer rllm_live_abc123";
    expect(sanitizeProviderApiKey(rawBearer).cleaned).toBe("rllm_live_abc123");

    const cleanKey = "sk-clean-98765";
    const cleanRes = sanitizeProviderApiKey(cleanKey);
    expect(cleanRes.cleaned).toBe("sk-clean-98765");
    expect(cleanRes.wasSanitized).toBe(false);
  });

  it("warns when a customer enters their own app domain in a commercial provider Base URL", () => {
    const warn = detectProviderUrlMismatch("https://ichancetek.com", OPENAI_PRESET);
    expect(warn).not.toBeNull();
    expect(warn?.hostname).toBe("ichancetek.com");
    expect(warn?.expectedUrl).toBe("https://api.openai.com/v1");

    expect(detectProviderUrlMismatch("https://api.openai.com/v1", OPENAI_PRESET)).toBeNull();
    expect(detectProviderUrlMismatch("https://vllm.ichancetek.com/v1", VLLM_PRESET)).toBeNull();
  });

  it("builds complete .env and multi-framework SDK integration kits", () => {
    expect(APP_SETUP_TEMPLATES.length).toBeGreaterThanOrEqual(5);

    const kit = buildAppIntegrationKit({
      gatewayUrl: "https://routellm-gateway-example.run.app",
      appName: "ichancetek.com",
      applicationId: "app_demo123",
      apiKey: "rllm_live_demo_secret",
      routingProfile: "coding",
    });

    expect(kit.baseUrlV1).toBe("https://routellm-gateway-example.run.app/v1");
    expect(kit.envSnippet).toContain("ROUTELLM_BASE_URL=https://routellm-gateway-example.run.app/v1");
    expect(kit.envSnippet).toContain("ROUTELLM_API_KEY=rllm_live_demo_secret");
    expect(kit.envSnippet).toContain("ROUTELLM_APPLICATION_ID=app_demo123");
    expect(kit.envSnippet).toContain("ROUTELLM_ROUTING_PROFILE=coding");

    expect(kit.snippets.openai_ts.code).toContain("new OpenAI");
    expect(kit.snippets.openai_py.code).toContain("from openai import OpenAI");
    expect(kit.snippets.vercel_ai.code).toContain("createOpenAI");
    expect(kit.snippets.langchain.code).toContain("ChatOpenAI");
    expect(kit.snippets.copilot_dual.code).toContain("directAudioClient");
    expect(kit.snippets.curl.code).toContain("Authorization: Bearer rllm_live_demo_secret");
  });
});

