import { describe, expect, it, vi } from "vitest";
import type { AuthDeps } from "./auth-routes";
import { createSampleShipment, SAMPLE_PREFIX } from "./sample-shipment";
import { stepsFor, TOUR_STEPS } from "./tour-steps";

vi.mock("./auth-routes", () => ({
  loadSession: (sessionId: string | undefined) =>
    Promise.resolve(
      sessionId === "s1" ? { accessToken: "jwt", activeOrganizationId: "org-1" } : undefined,
    ),
}));

const deps = { config: { apiUrl: "http://api.test" }, log: () => undefined } as unknown as AuthDeps;

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
}

/** A fake API: records calls, answers lists with `customers` and creations with a numbered id. */
function fakeApi(customers: number, failPath?: string) {
  const calls: Call[] = [];
  const fetchFn: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const path = url.replace("http://api.test", "");
    const method = init?.method ?? "GET";
    calls.push({
      method,
      path,
      body:
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined,
    });
    const json = (status: number, body: unknown) =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
      );
    if (path === failPath) return json(500, { code: "x" });
    if (method === "GET") return json(200, { page: { total: customers } });
    return json(201, { id: `id-${calls.length}` });
  };
  return { calls, fetchFn };
}

describe("createSampleShipment", () => {
  it("creates labeled sample records and a transport that is planned and assigned", async () => {
    const api = fakeApi(0);
    const result = await createSampleShipment(
      "s1",
      deps,
      api.fetchFn,
      new Date("2030-01-01T12:00:00Z"),
    );
    expect(result.status).toBe("created");
    const posts = api.calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => call.path)).toEqual([
      "/v1/customers",
      "/v1/carriers",
      "/v1/locations",
      "/v1/locations",
      "/v1/transports",
      expect.stringMatching(/\/status$/),
      expect.stringMatching(/\/status$/),
    ]);
    for (const call of posts.slice(0, 4))
      expect(String(call.body?.["name"])).toContain(SAMPLE_PREFIX);
    expect(posts.slice(5).map((call) => call.body?.["status"])).toEqual(["planned", "assigned"]);
    const transport = posts[4]?.body;
    expect(transport?.["carrierId"]).toBeTruthy();
    expect(transport?.["stops"]).toHaveLength(2);
  });

  it("does nothing in an organization that already has customers", async () => {
    const api = fakeApi(2);
    expect((await createSampleShipment("s1", deps, api.fetchFn)).status).toBe("not_empty");
    expect(api.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("needs a session and reports a refused record as unavailable", async () => {
    expect((await createSampleShipment(undefined, deps, fakeApi(0).fetchFn)).status).toBe(
      "signed_out",
    );
    const broken = fakeApi(0, "/v1/carriers");
    expect((await createSampleShipment("s1", deps, broken.fetchFn)).status).toBe("unavailable");
    expect(broken.calls.some((call) => call.path === "/v1/transports")).toBe(false);
  });
});

describe("tour steps", () => {
  it("keeps the welcome step for everyone and hides steps the person cannot use", () => {
    const none = stepsFor([]);
    expect(none).toHaveLength(1);
    expect(none[0]?.href).toBeUndefined();
    expect(stepsFor(["transport:read"]).map((step) => step.href)).toContain("/map");
    expect(stepsFor(["transport:read"]).map((step) => step.href)).not.toContain("/spot");
  });

  it("links every step to a page that exists in the navigation or the forms", () => {
    const hrefs = TOUR_STEPS.flatMap((step) => (step.href ? [step.href] : []));
    expect(hrefs).toEqual([
      "/customers/new",
      "/carriers/new",
      "/locations/new",
      "/transports/new",
      "/map",
      "/calculations/new",
      "/spot",
    ]);
  });
});
