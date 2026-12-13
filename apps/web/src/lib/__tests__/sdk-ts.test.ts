import { describe, expect, it } from "vitest";
import { RouteLLMAPIError, RouteLLMClient } from "../../../../../packages/sdk-ts/src";

describe("RouteLLM TypeScript SDK (@routellm/sdk)", () => {
  it("executes chat completions, SSE streaming, responses, embeddings, and structured errors", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      expect(auth).toBe("Bearer rllm_live_ts_key");

      if (url.endsWith("/v1/models")) {
        return new Response(JSON.stringify([{ modelId: "gpt-4o-mini" }]), { status: 200 });
      }
      if (url.endsWith("/v1/chat/completions")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        if (body.model === "fail/403") {
          return new Response(JSON.stringify({ detail: "Model not allowed" }), { status: 403 });
        }
        if (body.stream) {
          const encoder = new TextEncoder();
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  'data: {"id":"1","object":"chat.completion.chunk","created":1,"model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":"TS "}}]}\n\n'
                )
              );
              controller.enqueue(
                encoder.encode(
                  'data: {"id":"1","object":"chat.completion.chunk","created":1,"model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":"SDK"}}]}\n\n'
                )
              );
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }
        return new Response(
          JSON.stringify({ id: "cmpl-ts", choices: [{ message: { content: "Hello TS" } }] }),
          { status: 200 }
        );
      }
      if (url.endsWith("/v1/responses")) {
        return new Response(JSON.stringify({ output_text: "Resp TS" }), { status: 200 });
      }
      if (url.endsWith("/v1/embeddings")) {
        return new Response(JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.9] }] }), {
          status: 200,
        });
      }
      return new Response("not found", { status: 404 });
    };

    const client = new RouteLLMClient({
      apiKey: "rllm_live_ts_key",
      baseUrl: "https://gateway.test",
      fetchImpl: mockFetch,
    });

    expect(await client.listModels()).toHaveLength(1);

    const chat = await client.chatCompletions({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hi" }],
    });
    expect(chat.id).toBe("cmpl-ts");

    let streamed = "";
    for await (const chunk of client.streamChatCompletions({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Stream" }],
    })) {
      streamed += chunk.choices?.[0]?.delta?.content ?? "";
    }
    expect(streamed).toBe("TS SDK");

    const resp = await client.createResponse({ model: "openai/gpt-4o-mini", input: "Hi" });
    expect(resp.output_text).toBe("Resp TS");

    const emb = await client.createEmbeddings({
      model: "openai/text-embedding-3-small",
      input: "text",
    });
    expect((emb.data as Array<{ embedding: number[] }>)[0].embedding).toEqual([0.1, 0.9]);

    await expect(
      client.chatCompletions({
        model: "fail/403",
        messages: [{ role: "user", content: "Blocked" }],
      })
    ).rejects.toThrow(RouteLLMAPIError);
  });
});

