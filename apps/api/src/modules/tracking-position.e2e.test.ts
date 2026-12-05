// End-to-end tests of the last position on a customer tracking link (ADR 0017, addendum): it is shown
// only when staff switched it on for that link, only while the transport is on the road, only for a
// driver whose consent text says the customer can see it, always with its time, and never across
// organizations.
import { CONSENT_TEXT_VERSION } from "@loadlane/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApi, type TestApi } from "../testing/harness.ts";

let api: TestApi;

beforeAll(async () => {
  api = await startTestApi();
});

afterAll(async () => {
  await api.close();
});

type Json = Record<string, unknown>;
const body = async (response: Response): Promise<Json> => (await response.json()) as Json;

async function scenario() {
  const person = await api.person("trackpos");
  const organizationId = await api.seedOrganization({
    creatorUserId: person.id,
    members: [{ userId: person.id, roles: ["admin"] }],
  });
  const as = { token: person.token, organizationId };
  const post = async (path: string, json: unknown) => body(await api.call(path, { ...as, json }));
  const place = (name: string, city: string) =>
    post("/v1/locations", {
      name,
      addressLine1: "1 Private Rd",
      city,
      state: "TX",
      postalCode: "75001",
      timezone: "America/Chicago",
    });
  const origin = await place("Origin", "Dallas");
  const destination = await place("Destination", "Houston");
  const customer = await post("/v1/customers", { name: "Secret Customer Inc" });
  const carrier = await post("/v1/carriers", { name: "Hidden Carrier" });
  const stop = (type: string, location: Json) => ({
    type,
    locationId: location["id"],
    windowStart: "2030-12-01T14:00:00-06:00",
    windowEnd: "2030-12-01T16:00:00-06:00",
  });
  const transport = await post("/v1/transports", {
    customerId: customer["id"],
    carrierId: carrier["id"],
    stops: [stop("pickup", origin), stop("delivery", destination)],
  });
  const transportId = String(transport["id"]);
  const status = (next: string) => post(`/v1/transports/${transportId}/status`, { status: next });
  for (const step of ["planned", "assigned", "confirmed", "in_transit"]) await status(step);
  const driverLink = await post(`/v1/transports/${transportId}/driver-links`, {});
  const asDriver = (path: string, json: unknown) =>
    fetch(`${api.baseUrl}/v1/driver/${path}`, {
      method: "POST",
      headers: {
        "x-driver-token": String(driverLink["token"]),
        "content-type": "application/json",
      },
      body: JSON.stringify(json),
    });
  const share = async (recordedAt = new Date().toISOString()) => {
    expect((await asDriver("consent", { textVersion: CONSENT_TEXT_VERSION })).ok).toBe(true);
    expect(
      (
        await asDriver("position", {
          latitude: 32.7767,
          longitude: -96.797,
          accuracyM: 12,
          recordedAt,
        })
      ).ok,
    ).toBe(true);
  };
  const link = async (showPosition?: boolean) => {
    const made = await post(`/v1/transports/${transportId}/tracking-links`, {
      ...(showPosition === undefined ? {} : { showPosition }),
    });
    return { token: String(made["token"]), made };
  };
  const view = async (token: string) =>
    body(
      await fetch(`${api.baseUrl}/v1/tracking/view`, { headers: { "x-tracking-token": token } }),
    );
  return { as, organizationId, transportId, post, status, asDriver, share, link, view };
}

describe("the position on a customer tracking link", () => {
  it("is off unless staff switch it on for that link", async () => {
    const s = await scenario();
    await s.share();
    const off = await s.link();
    expect(off.made["showsPosition"]).toBe(false);
    const page = await s.view(off.token);
    expect(page["positionShared"]).toBe(false);
    expect(page["position"]).toBeNull();
    expect(JSON.stringify(page)).not.toContain("32.77");

    const on = await s.link(true);
    expect(on.made["showsPosition"]).toBe(true);
    const shown = await s.view(on.token);
    expect(shown["positionShared"]).toBe(true);
    expect(shown["position"]).toMatchObject({
      latitude: 32.7767,
      longitude: -96.797,
      accuracyM: 12,
    });
  });

  it("carries the time the phone took the position, so the page can mark it as old", async () => {
    const s = await scenario();
    const old = new Date(Date.now() - 3 * 3_600_000).toISOString();
    await s.share(old);
    const page = await s.view((await s.link(true)).token);
    expect((page["position"] as Json)["recordedAt"]).toBe(old);
  });

  it("shows nothing before a driver shared a position and says the option is on", async () => {
    const s = await scenario();
    const page = await s.view((await s.link(true)).token);
    expect(page["positionShared"]).toBe(true);
    expect(page["position"]).toBeNull();
  });

  it("shows nothing when the driver's consent is withdrawn or came from an older text", async () => {
    const s = await scenario();
    await s.share();
    const token = (await s.link(true)).token;
    expect((await s.view(token))["position"]).not.toBeNull();

    await s.asDriver("consent/withdraw", {});
    expect((await s.view(token))["position"]).toBeNull();

    // A consent from a text that did not tell the driver about the customer does not count.
    await api.asOwner(
      "UPDATE driver_consent SET withdrawn_at = NULL, text_version = 2 WHERE driver_link_id IN (SELECT id FROM driver_link WHERE transport_id = $1)",
      [s.transportId],
    );
    expect((await s.view(token))["position"]).toBeNull();
    await api.asOwner(
      "UPDATE driver_consent SET text_version = 3 WHERE driver_link_id IN (SELECT id FROM driver_link WHERE transport_id = $1)",
      [s.transportId],
    );
    expect((await s.view(token))["position"]).not.toBeNull();
  });

  it("is shown only while the transport is on the road", async () => {
    const s = await scenario();
    await s.share();
    const token = (await s.link(true)).token;
    expect((await s.view(token))["position"]).not.toBeNull();
    await s.status("at_destination");
    expect((await s.view(token))["position"]).not.toBeNull();
    await s.status("unloading");
    await s.status("delivered");
    const done = await s.view(token);
    expect(done["position"]).toBeNull();
    expect(done["status"]).toBe("delivered");
  });

  it("never mixes organizations and never shows who the driver is", async () => {
    const a = await scenario();
    const b = await scenario();
    await a.share();
    const tokenB = (await b.link(true)).token;
    expect((await b.view(tokenB))["position"]).toBeNull();
    const text = JSON.stringify(await a.view((await a.link(true)).token));
    for (const secret of ["Secret Customer", "Hidden Carrier", "1 Private Rd", "driver"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("is a manager choice: an invalid value is refused", async () => {
    const s = await scenario();
    const bad = await api.call(`/v1/transports/${s.transportId}/tracking-links`, {
      ...s.as,
      json: { showPosition: "yes" },
    });
    expect(bad.status).toBe(400);
  });
});
