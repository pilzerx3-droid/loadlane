// End-to-end tests of reading a carrier's reply with AI (ADR 0027), with a MOCK AI provider: only
// invited carriers match, only a clear total in US dollars becomes a price, nothing is saved, and
// entering the bid and awarding stay human steps.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryAiProvider } from "../platform/ai.ts";
import { startTestApi, type TestApi } from "../testing/harness.ts";

let api: TestApi;
let plain: TestApi;
const ai = new MemoryAiProvider();

beforeAll(async () => {
  api = await startTestApi({ ai });
  plain = await startTestApi();
});
afterAll(async () => {
  await api.close();
  await plain.close();
});

type Json = Record<string, unknown>;
const body = async (response: Response): Promise<Json> => (await response.json()) as Json;
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const REPLY = "Hi, Blue Line can do this for $1,850 all in, truck ready Tuesday morning.";

async function workspace(target: TestApi, role = "admin") {
  const person = await target.person("reply");
  const organizationId = await target.seedOrganization({
    creatorUserId: person.id,
    members: [{ userId: person.id, roles: [role] }],
  });
  const as = { token: person.token, organizationId };
  const post = async (path: string, json: unknown) =>
    body(await target.call(path, { ...as, json }));
  const customer = await post("/v1/customers", { name: "Acme" });
  const place = (name: string, city: string) =>
    post("/v1/locations", {
      name,
      addressLine1: "1 Main St",
      city,
      state: "TX",
      postalCode: "75001",
      timezone: "America/Chicago",
    });
  const a = await place("Dock A", "Dallas");
  const b = await place("Dock B", "Houston");
  const stop = (type: string, l: Json) => ({
    type,
    locationId: l["id"],
    windowStart: "2030-12-01T14:00:00-06:00",
    windowEnd: "2030-12-01T16:00:00-06:00",
  });
  const transport = await post("/v1/transports", {
    customerId: customer["id"],
    stops: [stop("pickup", a), stop("delivery", b)],
  });
  const blue = await post("/v1/carriers", { name: "Blue Line Freight" });
  const red = await post("/v1/carriers", { name: "Red Road Carriers" });
  const outsider = await post("/v1/carriers", { name: "Not Invited LLC" });
  const tender = await post("/v1/spot-tenders", {
    transportId: transport["id"],
    responseDeadline: inHours(24),
    carrierIds: [blue["id"], red["id"]],
  });
  return { as, blue, red, outsider, tender, tenderId: String(tender["id"]) };
}

const read = (w: Awaited<ReturnType<typeof workspace>>, text = REPLY) =>
  api.call(`/v1/spot-tenders/${w.tenderId}/read-reply`, { ...w.as, json: { text } });

describe("Read a carrier reply", () => {
  it("answers 503 ai_not_configured without an AI provider", async () => {
    const w = await workspace(plain);
    const response = await plain.call(`/v1/spot-tenders/${w.tenderId}/read-reply`, {
      ...w.as,
      json: { text: REPLY },
    });
    expect(response.status).toBe(503);
    expect((await body(response))["code"]).toBe("ai_not_configured");
  });

  it("turns a clear reply into a ready bid draft for the invited carrier and saves nothing", async () => {
    const w = await workspace(api);
    ai.answer = {
      carrierName: "Blue Line",
      amount: 1850,
      currency: "USD",
      priceBasis: "total",
      note: "ready Tuesday",
    };
    const draft = await body(await read(w));
    expect(draft).toMatchObject({
      ready: true,
      carrierId: w.blue["id"],
      carrierName: "Blue Line Freight",
      priceCents: 185000,
      note: "ready Tuesday",
      declined: false,
      warnings: [],
    });
    const detail = await body(await api.call(`/v1/spot-tenders/${w.tenderId}`, w.as));
    expect(detail["bids"]).toEqual([]);
    // the same price can then be entered by a person with the existing endpoint
    const entered = await api.call(`/v1/spot-tenders/${w.tenderId}/bids`, {
      ...w.as,
      json: { carrierId: draft["carrierId"], priceCents: draft["priceCents"], note: draft["note"] },
    });
    expect(entered.status).toBe(201);
  });

  it("does not turn rates, unknown currencies, missing prices or unknown carriers into a bid", async () => {
    const w = await workspace(api);
    const cases: [unknown, string][] = [
      [{ carrierName: "Blue Line", amount: 3.1, currency: "USD", priceBasis: "per_mile" }, "rate"],
      [{ carrierName: "Blue Line", amount: 1700, currency: "EUR", priceBasis: "total" }, "EUR"],
      [
        { carrierName: "Blue Line", amount: 1700, currency: "USD", priceBasis: "unclear" },
        "not clear",
      ],
      [{ carrierName: "Blue Line", amount: null }, "No price"],
      [
        { carrierName: "Not Invited LLC", amount: 900, currency: "USD", priceBasis: "total" },
        "not among",
      ],
      [{ amount: 900, currency: "USD", priceBasis: "total" }, "does not say which carrier"],
    ];
    for (const [answer, fragment] of cases) {
      ai.answer = answer;
      const draft = await body(await read(w));
      expect(draft["ready"], fragment).toBe(false);
      expect((draft["warnings"] as string[]).join(" "), fragment).toContain(fragment);
      expect(draft["priceCents"] === null || draft["carrierId"] === null, fragment).toBe(true);
    }
  });

  it("reports a decline without a bid", async () => {
    const w = await workspace(api);
    ai.answer = { carrierName: "Red Road", declined: true };
    const draft = await body(await read(w, "Sorry, no trucks free this week."));
    expect(draft).toMatchObject({ declined: true, ready: false, priceCents: null });
  });

  it("refuses a closed offer, an unknown offer, a bad answer and a role without spot:manage", async () => {
    const w = await workspace(api);
    ai.answer = { carrierName: "Blue Line", amount: 1, currency: "USD", priceBasis: "total" };
    await api.call(`/v1/spot-tenders/${w.tenderId}/cancel`, { ...w.as, json: {} });
    const closed = await read(w);
    expect(closed.status).toBe(409);
    expect((await body(closed))["code"]).toBe("tender_not_open");

    const other = await workspace(api);
    const foreign = await api.call(`/v1/spot-tenders/${w.tenderId}/read-reply`, {
      ...other.as,
      json: { text: REPLY },
    });
    expect(foreign.status).toBe(404);

    ai.answer = { amount: "lots" };
    const bad = await read(other);
    expect(bad.status).toBe(502);
    expect((await body(bad))["code"]).toBe("ai_bad_answer");

    const sales = await workspace(api, "sales");
    expect((await read(sales)).status).toBe(403);
  });
});
