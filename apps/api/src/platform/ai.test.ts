// The Anthropic adapter against a local stub server that answers in the documented shape of the Messages
// API. This is NOT a test against the live service.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiProviderError, AnthropicAiProvider } from "./ai.ts";

let server: Server;
let baseUrl = "";
let mode: "ok" | "error" | "text_only" = "ok";
let lastRequest: { headers: Record<string, unknown>; body: Record<string, unknown> } | undefined;

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk) => (data += String(chunk)));
    request.on("end", () => {
      lastRequest = {
        headers: request.headers,
        body: JSON.parse(data) as Record<string, unknown>,
      };
      response.setHeader("content-type", "application/json");
      if (mode === "error") {
        response.statusCode = 529;
        response.end("{}");
      } else if (mode === "text_only") {
        response.end(JSON.stringify({ content: [{ type: "text", text: "sorry" }] }));
      } else {
        response.end(
          JSON.stringify({
            content: [{ type: "tool_use", name: "record", input: { customerName: "Acme" } }],
          }),
        );
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

const request = {
  system: "read",
  text: "order text",
  schemaName: "record",
  schemaDescription: "d",
  jsonSchema: { type: "object" },
};

describe("AnthropicAiProvider", () => {
  it("sends one tool call with the key in a header and returns the tool input", async () => {
    mode = "ok";
    const provider = new AnthropicAiProvider({ apiKey: "sk-test-key-123", model: "m", baseUrl });
    expect(await provider.extract(request)).toEqual({ customerName: "Acme" });
    expect(lastRequest?.headers["x-api-key"]).toBe("sk-test-key-123");
    expect(lastRequest?.headers["anthropic-version"]).toBe("2023-06-01");
    // The live service refuses a forced tool choice and `temperature` for the current model, so
    // neither is sent; the system text tells the model to use the tool instead.
    expect(lastRequest?.body["tool_choice"]).toBeUndefined();
    expect(lastRequest?.body["temperature"]).toBeUndefined();
    expect(String(lastRequest?.body["system"])).toContain("calling the tool record");
    expect(lastRequest?.body["model"]).toBe("m");
    expect(JSON.stringify(lastRequest?.body)).not.toContain("sk-test-key-123");
  });

  it("reports an unreachable or failing service and an answer without the tool call", async () => {
    const provider = new AnthropicAiProvider({ apiKey: "sk-test-key-123", model: "m", baseUrl });
    mode = "error";
    await expect(provider.extract(request)).rejects.toMatchObject({ code: "ai_unavailable" });
    mode = "text_only";
    await expect(provider.extract(request)).rejects.toMatchObject({ code: "ai_bad_answer" });
    const down = new AnthropicAiProvider({
      apiKey: "sk-test-key-123",
      model: "m",
      baseUrl: "http://127.0.0.1:1",
      timeoutMs: 500,
    });
    await expect(down.extract(request)).rejects.toBeInstanceOf(AiProviderError);
  });
});
