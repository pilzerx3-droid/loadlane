// End-to-end tests of the spot freight decision flow: what the carrier's page tells carriers, carriers
// that are invited by e-mail address, the e-mail to the dispatcher when a bid arrives and the e-mail to
// every carrier after the award. Carriers never see another carrier's price.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryMailProvider } from "../platform/mail.ts";
import { startTestApi, type TestApi } from "../testing/harness.ts";

const mail = new MemoryMailProvider();
let api: TestApi;
let plain: TestApi;

beforeAll(async () => {
  api = await startTestApi({ mail });
  plain = await startTestApi();
});

afterAll(async () => {
  await api.close();
  await plain.close();
});

type Json = Record<string, unknown>;
type As = { token: string; organizationId: string };

async function body(response: Response): Promise<Json> {
  return (await response.json()) as Json;
}

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

async function workspace(target: TestApi) {
  const person = await target.person("decide");
  const organizationId = await target.seedOrganization({
    creatorUserId: person.id,
    members: [{ userId: person.id, roles: ["admin"] }],
  });
  const as: As = { token: person.token, organizationId };
  const post = async (path: string, json: unknown) =>
    body(await target.call(path, { ...as, json }));
  const customer = await post("/v1/customers", { name: "Secret Customer Inc" });
  const place = (name: string, city: string) =>
    post("/v1/locations", {
      name,
      addressLine1: "1 Private Rd",
      city,
      state: "TX",
      postalCode: "75001",
      timezone: "America/Chicago",
    });
  const dallas = await place("Private Dock", "Dallas");
  const houston = await place("Other Dock", "Houston");
  const carrier = async (name: string, contactEmail?: string) =>
    String((await post("/v1/carriers", { name, ...(contactEmail ? { contactEmail } : {}) }))["id"]);
  const transport = async () => {
    const stop = (type: string, location: Json) => ({
      type,
      locationId: location["id"],
      windowStart: "2030-12-01T14:00:00-06:00",
      windowEnd: "2030-12-01T16:00:00-06:00",
    });
    const made = await post("/v1/transports", {
      customerId: customer["id"],
      weightLb: 12000,
      equipment: "packaged_truck",
      stops: [stop("pickup", dallas), stop("delivery", houston)],
    });
    return String(made["id"]);
  };
  const tender = (transportId: string, json: Json) =>
    target.call("/v1/spot-tenders", {
      ...as,
      json: { transportId, responseDeadline: inHours(24), ...json },
    });
  /** A transport this carrier delivered, whose last delivery window ended at `windowEnd`. */
  const delivered = async (carrierId: string, windowEnd: string) => {
    const stop = (type: string, location: Json) => ({
      type,
      locationId: location["id"],
      windowStart: "2019-12-01T14:00:00-06:00",
      windowEnd,
    });
    const made = await post("/v1/transports", {
      customerId: customer["id"],
      carrierId,
      stops: [stop("pickup", dallas), stop("delivery", houston)],
    });
    const id = String(made["id"]);
    for (const status of ["planned", "assigned", "confirmed", "in_transit", "delivered"]) {
      await target.call(`/v1/transports/${id}/status`, { ...as, json: { status } });
    }
    return id;
  };
  return { person, as, carrier, transport, tender, delivered };
}

const carrierCall = (token: string, path: string, json?: unknown) =>
  fetch(`${api.baseUrl}/v1/spot/${path}`, {
    method: json === undefined ? "GET" : "POST",
    headers: { "x-spot-token": token, "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

describe("what the carrier's page tells carriers", () => {
  it("shows vehicle needs and the notes written for carriers, never internal notes or the target price", async () => {
    const w = await workspace(api);
    const blue = await w.carrier("Blue Line");
    const made = await body(
      await w.tender(await w.transport(), {
        carrierIds: [blue],
        targetPriceCents: 91_000,
        notes: "internal only: customer is difficult",
        carrierNotes: "Tarp needed. Dock opens at 7 AM, no driver help with loading.",
      }),
    );
    const token = String((made["links"] as { token: string }[])[0]?.token);
    const offer = await body(await carrierCall(token, "offer"));
    expect(offer).toMatchObject({
      equipment: "packaged_truck",
      carrierNotes: "Tarp needed. Dock opens at 7 AM, no driver help with loading.",
      weightLb: 12000,
    });
    const text = JSON.stringify(offer);
    for (const secret of [
      "internal only",
      "91000",
      "Secret Customer",
      "Private Dock",
      "1 Private Rd",
    ]) {
      expect(text).not.toContain(secret);
    }
    // The dispatcher's own view keeps both notes apart.
    const read = await body(await api.call(`/v1/spot-tenders/${String(made["id"])}`, w.as));
    expect(read).toMatchObject({
      notes: "internal only: customer is difficult",
      carrierNotes: "Tarp needed. Dock opens at 7 AM, no driver help with loading.",
    });
  });
});

describe("inviting a carrier by e-mail address", () => {
  it("saves the carrier, invites it and mails its personal link", async () => {
    const w = await workspace(api);
    mail.sent.length = 0;
    const response = await w.tender(await w.transport(), {
      newCarriers: [{ name: "Fresh Haulers", email: "dispatch@fresh.example" }],
      sendEmail: true,
    });
    expect(response.status).toBe(201);
    const made = await body(response);
    expect(made["invited"]).toBe(1);
    const saved = await api.ownerRows(
      "SELECT name, contact_email FROM carrier WHERE name = 'Fresh Haulers'",
    );
    expect(saved).toEqual([{ name: "Fresh Haulers", contact_email: "dispatch@fresh.example" }]);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]?.to).toBe("dispatch@fresh.example");
    const link = /\/s\/([A-Za-z0-9_-]+)/.exec(mail.sent[0]?.text ?? "")?.[1] ?? "";
    expect((await carrierCall(link, "offer")).status).toBe(200);
  });

  it("refuses a name that already exists, a missing carrier list and a bad address", async () => {
    const w = await workspace(api);
    await w.carrier("Blue Line");
    const transportId = await w.transport();
    expect(
      (await w.tender(transportId, { newCarriers: [{ name: "blue line", email: "a@b.example" }] }))
        .status,
    ).toBe(400);
    expect((await w.tender(transportId, {})).status).toBe(400);
    expect(
      (await w.tender(transportId, { newCarriers: [{ name: "X", email: "not-an-address" }] }))
        .status,
    ).toBe(400);
    // nothing was saved by the refused calls
    const left = await api.ownerRows("SELECT 1 FROM spot_tender WHERE transport_id = $1", [
      transportId,
    ]);
    expect(left).toHaveLength(0);
  });
});

describe("telling the dispatcher and the carriers", () => {
  async function twoBids() {
    const w = await workspace(api);
    const blue = await w.carrier("Blue Line", "blue@carrier.example");
    const red = await w.carrier("Red Haul", "red@carrier.example");
    const none = await w.carrier("No Address Co");
    const made = await body(
      await w.tender(await w.transport(), { carrierIds: [blue, red, none], sendEmail: true }),
    );
    const links = made["links"] as { carrierId: string; token: string }[];
    const tokenOf = (id: string) => String(links.find((link) => link.carrierId === id)?.token);
    await carrierCall(tokenOf(blue), "bid", { priceCents: 91_500, note: "ready Monday" });
    await carrierCall(tokenOf(red), "bid", { priceCents: 87_000 });
    return { w, made, blue, red, none, tokenOf };
  }

  it("mails the person who created the offer when a bid arrives, with the price, to nobody else", async () => {
    mail.sent.length = 0;
    const { w } = await twoBids();
    const notices = mail.sent.filter((message) => message.subject.startsWith("New bid on"));
    expect(notices).toHaveLength(2);
    expect(notices.every((message) => message.to === w.person.email)).toBe(true);
    expect(notices[0]?.subject).toContain("$915.00");
    expect(notices[0]?.subject).toContain("Blue Line");
    // The notice for the second bid does not repeat the first carrier's price.
    expect(notices[1]?.text).not.toContain("915");
  });

  it("does not fail a carrier's bid when no mail is set up", async () => {
    const w = await workspace(plain);
    const blue = await w.carrier("Blue Line");
    const made = await body(await w.tender(await w.transport(), { carrierIds: [blue] }));
    const token = String((made["links"] as { token: string }[])[0]?.token);
    const response = await fetch(`${plain.baseUrl}/v1/spot/bid`, {
      method: "POST",
      headers: { "x-spot-token": token, "content-type": "application/json" },
      body: JSON.stringify({ priceCents: 50_000 }),
    });
    expect(response.status).toBe(200);
  });

  it("tells every invited carrier the outcome after the award without any price", async () => {
    const { w, made, blue, red } = await twoBids();
    const read = await body(await api.call(`/v1/spot-tenders/${String(made["id"])}`, w.as));
    const bids = read["bids"] as { id: string; priceCents: number; carrier: { id: string } }[];
    expect(bids[0]?.priceCents).toBe(87_000); // cheapest first
    mail.sent.length = 0;
    const awarded = await body(
      await api.call(`/v1/spot-tenders/${String(made["id"])}/award`, {
        ...w.as,
        json: { bidId: bids[0]?.id, notifyCarriers: true },
      }),
    );
    expect(awarded["status"]).toBe("awarded");
    const outcomes = awarded["mail"] as {
      carrierId: string;
      status: string;
      errorCode: string | null;
    }[];
    expect(outcomes.find((entry) => entry.carrierId === red)?.status).toBe("sent");
    expect(outcomes.find((entry) => entry.carrierId === blue)?.status).toBe("sent");
    expect(outcomes.filter((entry) => entry.status === "skipped")).toHaveLength(1);

    const toRed = mail.sent.find((message) => message.to === "red@carrier.example");
    const toBlue = mail.sent.find((message) => message.to === "blue@carrier.example");
    expect(toRed?.subject).toContain("Your bid was selected");
    expect(toBlue?.subject).toContain("Decision on freight offer");
    for (const message of [toRed, toBlue]) {
      expect(message?.text).not.toMatch(/\$|87000|91500|870|915/);
      expect(message?.text).not.toContain("Red Haul and");
    }
    expect(toBlue?.text).not.toContain("Red Haul");
  });

  it("refuses to notify when mail is not set up, before anything is awarded", async () => {
    const w = await workspace(plain);
    const blue = await w.carrier("Blue Line", "blue@carrier.example");
    const made = await body(await w.tender(await w.transport(), { carrierIds: [blue] }));
    const manual = await body(
      await plain.call(`/v1/spot-tenders/${String(made["id"])}/bids`, {
        ...w.as,
        json: { carrierId: blue, priceCents: 40_000 },
      }),
    );
    const bidId = (manual["bids"] as { id: string }[])[0]?.id;
    const refused = await plain.call(`/v1/spot-tenders/${String(made["id"])}/award`, {
      ...w.as,
      json: { bidId, notifyCarriers: true },
    });
    expect(refused.status).toBe(503);
    const still = await body(await plain.call(`/v1/spot-tenders/${String(made["id"])}`, w.as));
    expect(still["status"]).toBe("open");
  });
});

describe("the carrier record next to a bid", () => {
  it("counts a carrier's deliveries for this shipper, on time or late, and leaves new carriers unrated", async () => {
    const w = await workspace(api);
    const blue = await w.carrier("Blue Line");
    const fresh = await w.carrier("Fresh Haulers");
    // One delivery before its window ended, one after.
    await w.delivered(blue, "2099-01-01T12:00:00-06:00");
    await w.delivered(blue, "2020-01-01T12:00:00-06:00");
    const made = await body(await w.tender(await w.transport(), { carrierIds: [blue, fresh] }));
    const links = made["links"] as { carrierId: string; token: string }[];
    for (const link of links) {
      await carrierCall(link.token, "bid", {
        priceCents: link.carrierId === blue ? 90_000 : 80_000,
      });
    }
    const read = await body(await api.call(`/v1/spot-tenders/${String(made["id"])}`, w.as));
    const bids = read["bids"] as { carrier: { id: string }; carrierRecord: Json }[];
    expect(bids.find((bid) => bid.carrier.id === blue)?.carrierRecord).toEqual({
      delivered: 2,
      withWindow: 2,
      onTime: 1,
    });
    expect(bids.find((bid) => bid.carrier.id === fresh)?.carrierRecord).toEqual({
      delivered: 0,
      withWindow: 0,
      onTime: 0,
    });
  });

  it("never counts another organization's deliveries", async () => {
    const a = await workspace(api);
    const b = await workspace(api);
    const sameName = await a.carrier("Blue Line");
    const other = await b.carrier("Blue Line");
    await b.delivered(other, "2099-01-01T12:00:00-06:00");
    const made = await body(await a.tender(await a.transport(), { carrierIds: [sameName] }));
    const token = String((made["links"] as { token: string }[])[0]?.token);
    await carrierCall(token, "bid", { priceCents: 50_000 });
    const read = await body(await api.call(`/v1/spot-tenders/${String(made["id"])}`, a.as));
    expect((read["bids"] as { carrierRecord: Json }[])[0]?.carrierRecord).toEqual({
      delivered: 0,
      withWindow: 0,
      onTime: 0,
    });
  });
});
