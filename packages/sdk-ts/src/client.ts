export interface RouteLLMClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | Array<Record<string, unknown>>;
  name?: string;
  tool_call_id?: string;
}

export interface ChatCompletionParams {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  routing_profile?: string;
  routing_strategy?: "rule_based" | "predictive" | "cascading" | "reliability_policy";
  policy_id?: string;
  provider_connection_id?: string;
  application_id?: string;
  metadata?: Record<string, unknown>;
}

export interface ChatCompletionChunk {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      content?: string;
      reasoning_content?: string;
      tool_calls?: Array<Record<string, unknown>>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  routellm?: {
    request_id: string;
    serving_provider: string;
    model_family: string;
  };
}

export class RouteLLMAPIError extends Error {
  status: number;
  retryable: boolean;
  requestId?: string;

  constructor(
    message: string,
    options: { status: number; retryable?: boolean; requestId?: string }
  ) {
    super(message);
    this.name = "RouteLLMAPIError";
    this.status = options.status;
    this.retryable = Boolean(options.retryable);
    this.requestId = options.requestId;
  }
}

export class RouteLLMClient {
  private apiKey: string;
  private baseUrl: string;
  private fetchImpl: typeof fetch;

  constructor(options: RouteLLMClientOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "http://127.0.0.1:8000").replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  private async handleError(res: Response): Promise<never> {
    const requestId =
      res.headers.get("x-request-id") ?? res.headers.get("x-routellm-request-id") ?? undefined;
    let message = `RouteLLM API error (${res.status})`;
    let retryable = [408, 429, 500, 502, 503, 504].includes(res.status);
    try {
      const data = (await res.json()) as Record<string, unknown>;
      const detail = data?.detail;
      if (typeof detail === "string") {
        message = detail;
      } else if (detail && typeof detail === "object" && "error" in detail) {
        const errObj = (detail as { error?: Record<string, unknown> }).error;
        if (errObj?.message) message = String(errObj.message);
        if (typeof errObj?.retryable === "boolean") retryable = errObj.retryable;
      }
    } catch {
      // ignore non-json error response
    }
    throw new RouteLLMAPIError(message, { status: res.status, retryable, requestId });
  }

  async listModels(): Promise<Array<Record<string, unknown>>> {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/models`, {
      method: "GET",
      headers: this.headers(),
    });
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as Array<Record<string, unknown>>;
  }

  async chatCompletions(params: ChatCompletionParams): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ ...params, stream: false }),
    });
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as Record<string, unknown>;
  }

  async *streamChatCompletions(
    params: ChatCompletionParams
  ): AsyncGenerator<ChatCompletionChunk, void, unknown> {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ ...params, stream: true }),
    });
    if (!res.ok) await this.handleError(res);
    if (!res.body) return;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("data:")) continue;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === "[DONE]") return;
        if (dataStr) {
          yield JSON.parse(dataStr) as ChatCompletionChunk;
        }
      }
    }
  }

  async createResponse(params: {
    model: string;
    input: string | Array<Record<string, unknown>>;
    instructions?: string;
    max_output_tokens?: number;
  }): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/responses`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(params),
    });
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as Record<string, unknown>;
  }

  async createEmbeddings(params: {
    model: string;
    input: string | string[];
    dimensions?: number;
  }): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/embeddings`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(params),
    });
    if (!res.ok) await this.handleError(res);
    return (await res.json()) as Record<string, unknown>;
  }
}

