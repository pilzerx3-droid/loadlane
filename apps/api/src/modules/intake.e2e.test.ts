// End-to-end tests of "Create from text" (ADR 0027) with a MOCK AI provider: the model's answer is
// checked and matched by code, missing values stay empty and are listed as warnings, nothing is saved,
// and the text itself is never stored.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localTimeToIso } from "@loadlane/shared";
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

const TEXT =
  "Please pick up 20 pallets at Houston Plant on 2030-12-03 between 8:00 and 10:00 and deliver to Dallas Cross Dock on 2030-12-04 by 14:00. Ref PO-77.";

async function workspace(target: TestApi, role = "admin") {
  const person = await target.person("intake");
  const organizationId = await target.seedOrganization({
    creatorUserId: person.id,
    members: [{ userId: person.id, roles: [role] }],
  });
  const as = { token: person.token, organizationId };
  const post = async (path: string, json: unknown) =>
    body(await target.call(path, { ...as, json }));
  const customer = await post("/v1/customers", { name: "Acme Chemicals" });
  const place = (name: string, addressLine1: string, city: string) =>
    post("/v1/locations", {
      name,
      addressLine1,
      city,
      state: "TX",
      postalCode: "75001",
      timezone: "America/Chicago",
    });
  const houston = await place("Houston Plant", "1 Refinery Rd", "Houston");
  const dallas = await place("Dallas Cross Dock", "2 Dock St", "Dallas");
  return { as, customer, houston, dallas, organizationId };
}

const answer = {
  customerName: "Acme Chemicals",
  purchaseOrder: "PO-77",
  pieces: 20,
  equipment: "packaged_truck",
  stops: [
    {
      type: "pickup",
      placeName: "Houston Plant",
      windowStartLocal: "2030-12-03T08:00",
      windowEndLocal: "2030-12-03T10:00",
    },
    {
      type: "delivery",
      placeName: "Dallas Cross Dock",
      windowStartLocal: "2030-12-04T14:00",
      windowEndLocal: "2030-12-04T14:00",
    },
  ],
};

describe("Create from text", () => {
  it("reads the text by rules without an AI provider: saved places and times found, the rest left for a person", async () => {
    const w = await workspace(plain);
    const response = await plain.call("/v1/intake/transport", { ...w.as, json: { text: TEXT } });
    expect(response.status).toBe(200);
    const draft = await body(response);
    expect(draft["source"]).toBe("rules");
    const stops = draft["stops"] as Json[];
    expect(stops.map((stop) => stop["locationName"])).toEqual([
      "Houston Plant",
      "Dallas Cross Dock",
    ]);
    expect(stops[0]?.["windowStart"]).toBe(localTimeToIso("2030-12-03T08:00", "America/Chicago"));
    expect(draft["pieces"]).toBe(20);
    // The customer is not named in this text, so the draft is not complete and says so.
    expect(draft["customerId"]).toBeNull();
    expect(draft["complete"]).toBe(false);
    expect((draft["warnings"] as string[]).join(" ")).toContain("names no customer");
  });

  it("completes the draft by rules when the text names the saved customer", async () => {
    const w = await workspace(plain);
    const response = await plain.call("/v1/intake/transport", {
      ...w.as,
      json: { text: `Acme Chemicals here. ${TEXT}` },
    });
    const draft = await body(response);
    expect(draft["source"]).toBe("rules");
    expect(draft["customerName"]).toBe("Acme Chemicals");
    expect(draft["complete"]).toBe(true);
  });

  it("turns a clear order into a complete draft, matched to saved customer and places, times in the place's zone", async () => {
    const w = await workspace(api);
    ai.answer = answer;
    const response = await api.call("/v1/intake/transport", { ...w.as, json: { text: TEXT } });
    expect(response.status).toBe(200);
    const draft = await body(response);
    expect(draft).toMatchObject({
      complete: true,
      warnings: [],
      customerId: w.customer["id"],
      purchaseOrder: "PO-77",
      pieces: 20,
      equipment: "packaged_truck",
    });
    const stops = draft["stops"] as Json[];
    expect(stops[0]).toMatchObject({
      type: "pickup",
      locationId: w.houston["id"],
      windowStart: localTimeToIso("2030-12-03T08:00", "America/Chicago"),
    });
    expect(stops[1]).toMatchObject({ locationId: w.dallas["id"] });
    // the model is told to read, not to guess, and the text goes to it unchanged
    const last = ai.requests.at(-1);
    expect(last?.text).toBe(TEXT);
    expect(last?.system).toContain("Never guess");
    // nothing was saved
    const list = await body(await api.call("/v1/transports", w.as));
    expect((list["items"] as Json[]).length).toBe(0);
  });

  it("leaves unknown names and missing times empty and says what to fix", async () => {
    const w = await workspace(api);
    ai.answer = {
      customerName: "Unknown Corp",
      stops: [
        { type: "pickup", placeName: "Nowhere Yard", windowStartLocal: null },
        { type: "delivery", placeName: "Dallas Cross Dock", windowStartLocal: "2030-12-04T14:00" },
      ],
    };
    const draft = await body(
      await api.call("/v1/intake/transport", { ...w.as, json: { text: TEXT } }),
    );
    expect(draft["complete"]).toBe(false);
    expect(draft["customerId"]).toBeNull();
    const stops = draft["stops"] as Json[];
    expect(stops[0]).toMatchObject({ locationId: null, windowStart: null, windowEnd: null });
    expect(stops[1]).toMatchObject({ locationId: w.dallas["id"] });
    const warnings = (draft["warnings"] as string[]).join("\n");
    expect(warnings).toContain("Unknown Corp");
    expect(warnings).toContain("Nowhere Yard");
    expect(warnings).toContain("no window start");
  });

  it("does not match another organization's customers or places", async () => {
    const mine = await workspace(api);
    await workspace(api); // another organization with the same names
    ai.answer = answer;
    const draft = await body(
      await api.call("/v1/intake/transport", { ...mine.as, json: { text: TEXT } }),
    );
    expect(draft["customerId"]).toBe(mine.customer["id"]);
    expect((draft["stops"] as Json[])[0]?.["locationId"]).toBe(mine.houston["id"]);
  });

  it("refuses an answer of the wrong shape and a text that is too short, and needs transport:manage", async () => {
    const w = await workspace(api);
    ai.answer = { stops: "not a list" };
    const bad = await api.call("/v1/intake/transport", { ...w.as, json: { text: TEXT } });
    expect(bad.status).toBe(502);
    expect((await body(bad))["code"]).toBe("ai_bad_answer");

    const short = await api.call("/v1/intake/transport", { ...w.as, json: { text: "hi" } });
    expect(short.status).toBe(400);

    const sales = await workspace(api, "sales");
    const denied = await api.call("/v1/intake/transport", { ...sales.as, json: { text: TEXT } });
    expect(denied.status).toBe(403);
  });

  it("audits that a reading happened without storing the text", async () => {
    const w = await workspace(api);
    ai.answer = answer;
    await api.call("/v1/intake/transport", { ...w.as, json: { text: TEXT } });
    const audit = await body(await api.call("/v1/audit?entityType=transport_intake", w.as));
    const items = audit["items"] as Json[];
    expect(items.length).toBe(1);
    expect(JSON.stringify(items)).not.toContain("Houston Plant on 2030");
    expect(items[0]).toMatchObject({ action: "intake.read" });
  });
});
