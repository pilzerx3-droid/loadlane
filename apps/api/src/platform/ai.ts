import { ServiceUnavailableException } from "@nestjs/common";

// Language-model access behind an interface (ADR 0027). Loadlane uses a model only to READ text a person
// handed over (an order e-mail, for example) and to return structured fields. The answer is always
// checked by code and by a person before anything is saved; a model never decides, sends or awards.
// Without a configured provider every call answers 503 with a stable code and nothing is simulated.

export interface StructuredRequest {
  /** What the model is, and what it must never do (for example: never invent a value). */
  system: string;
  /** The text to read. */
  text: string;
  /** Name of the single tool the model must call; its input is the answer. */
  schemaName: string;
  schemaDescription: string;
  /** JSON Schema of the answer. */
  jsonSchema: Record<string, unknown>;
}

export interface AiProvider {
  readonly configured: boolean;
  /** Returns the model's structured answer as plain data. The caller must validate it. */
  extract(request: StructuredRequest): Promise<unknown>;
}

export class AiProviderError extends Error {
  constructor(
    readonly code: "ai_unavailable" | "ai_bad_answer",
    message: string,
  ) {
    super(message);
  }
}

/** Used until a key is configured. */
export class UnconfiguredAiProvider implements AiProvider {
  readonly configured = false;
  extract(): Promise<unknown> {
    return Promise.reject(
      new ServiceUnavailableException({
        statusCode: 503,
        code: "ai_not_configured",
        message: "AI reading is not set up on this server.",
      }),
    );
  }
}

export interface AnthropicSettings {
  apiKey: string;
  model: string;
  /** Default https://api.anthropic.com. Tests point it at a local stub. */
  baseUrl?: string;
  timeoutMs?: number;
}

/**
 * Anthropic Messages API with one forced tool call, so the answer arrives as structured JSON.
 * Tested against a local stub that answers in the documented shape (anthropic-provider.test.ts);
 * not yet run against the live service. Never logs the text it reads or the key.
 */
export class AnthropicAiProvider implements AiProvider {
  readonly configured = true;

  constructor(private readonly settings: AnthropicSettings) {}

  async extract(request: StructuredRequest): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(
        `${this.settings.baseUrl ?? "https://api.anthropic.com"}/v1/messages`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": this.settings.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: this.settings.model,
            max_tokens: 2048,
            // This model does not accept a forced tool choice, so the system text says to use the tool.
            system: `${request.system} Always answer by calling the tool ${request.schemaName}; never answer in plain text.`,
            messages: [{ role: "user", content: request.text }],
            tools: [
              {
                name: request.schemaName,
                description: request.schemaDescription,
                input_schema: request.jsonSchema,
              },
            ],
          }),
          signal: AbortSignal.timeout(this.settings.timeoutMs ?? 45_000),
        },
      );
    } catch {
      throw new AiProviderError("ai_unavailable", "The AI service could not be reached.");
    }
    if (!response.ok) {
      throw new AiProviderError(
        "ai_unavailable",
        `The AI service answered HTTP ${response.status}.`,
      );
    }
    const body = (await response.json().catch(() => undefined)) as
      { content?: { type?: string; name?: string; input?: unknown }[] } | undefined;
    const call = body?.content?.find(
      (block) => block.type === "tool_use" && block.name === request.schemaName,
    );
    if (!call || call.input === undefined) {
      throw new AiProviderError("ai_bad_answer", "The AI service gave no structured answer.");
    }
    return call.input;
  }
}

/** MOCK for tests: returns what it was given, never calls a service. */
export class MemoryAiProvider implements AiProvider {
  readonly configured = true;
  readonly requests: StructuredRequest[] = [];
  constructor(public answer: unknown = {}) {}
  extract(request: StructuredRequest): Promise<unknown> {
    this.requests.push(request);
    return Promise.resolve(this.answer);
  }
}
