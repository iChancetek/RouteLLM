# RouteLLM Python SDK (`routellm-sdk`)

```python
from routellm_sdk import RouteLLMClient

client = RouteLLMClient(
    api_key="rllm_live_...",
    base_url="https://routellm-gateway.run.app",
)

# Non-streaming chat completion
resp = client.chat.completions.create(
    model="openai/gpt-4o-mini",
    messages=[{"role": "user", "content": "Hello RouteLLM"}],
)
print(resp["choices"][0]["message"]["content"])

# Streaming SSE chat completion
for chunk in client.chat.completions.create(
    model="anthropic/claude-sonnet-4-20250514",
    messages=[{"role": "user", "content": "Stream hello"}],
    stream=True,
):
    print(chunk)
```

