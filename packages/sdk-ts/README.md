# RouteLLM TypeScript SDK (`@routellm/sdk`)

```ts
import { RouteLLMClient } from "@routellm/sdk";

const client = new RouteLLMClient({
  apiKey: "rllm_live_...",
  baseUrl: "https://routellm-gateway.run.app",
});

const resp = await client.chatCompletions({
  model: "openai/gpt-4o-mini",
  messages: [{ role: "user", content: "Hello RouteLLM" }],
});

for await (const chunk of client.streamChatCompletions({
  model: "anthropic/claude-sonnet-4-20250514",
  messages: [{ role: "user", content: "Stream hello" }],
})) {
  process.stdout.write(chunk.choices?.[0]?.delta?.content ?? "");
}
```

