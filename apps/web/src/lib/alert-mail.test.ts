import { describe, expect, it, vi } from "vitest";
import { saveAlertMail } from "./alert-mail";
import type { AuthDeps } from "./auth-routes";

vi.mock("./auth-routes", () => ({
  loadSession: (sessionId: string | undefined) =>
    Promise.resolve(
      sessionId === "s1" ? { accessToken: "jwt", activeOrganizationId: "org-1" } : undefined,
    ),
}));

const deps = { config: { apiUrl: "http://api.test" }, log: () => undefined } as unknown as AuthDeps;
const input = { recipient: "dispatch@example.com", enabled: true };

function respond(status: number, body: unknown): typeof fetch {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
}

describe("saveAlertMail", () => {
  it("saves and maps every failure to a state the page can show", async () => {
    const saved = respond(200, { recipient: input.recipient, enabled: true, mailConfigured: true });
    expect(await saveAlertMail("s1", input, deps, saved)).toEqual({ status: "saved" });
    for (const [status, expected] of [
      [401, "signed_out"],
      [403, "forbidden"],
      [400, "invalid"],
      [500, "unavailable"],
    ] as const) {
      const result = await saveAlertMail("s1", input, deps, respond(status, { code: "x" }));
      expect(result.status).toBe(expected);
    }
  });

  it("needs a session", async () => {
    const result = await saveAlertMail(undefined, input, deps, respond(200, {}));
    expect(result.status).toBe("signed_out");
  });

  it("sends the address with PUT and nothing else", async () => {
    let seen: { method?: string; body?: unknown } = {};
    const spy: typeof fetch = (_url, init) => {
      seen = { ...(init?.method ? { method: init.method } : {}), body: init?.body };
      return respond(200, { recipient: input.recipient, enabled: true, mailConfigured: false })(
        _url,
        init,
      );
    };
    await saveAlertMail("s1", input, deps, spy);
    expect(seen.method).toBe("PUT");
    expect(JSON.parse(String(seen.body))).toEqual(input);
  });
});
