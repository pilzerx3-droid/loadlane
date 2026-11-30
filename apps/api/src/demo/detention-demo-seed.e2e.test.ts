// The Detention sample data (ADR 0026): labeled, complete and refused a second time, and the whole
// path of a load: create it, send the driver a link, record the times, claim, draw the PDF.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryObjectStorage } from "../platform/object-storage.ts";
import { startTestApi, type TestApi } from "../testing/harness.ts";
import { DETENTION_DEMO_PREFIX, seedDetentionDemo } from "./detention-demo-seed.ts";

let api: TestApi;

beforeAll(async () => {
  // MOCK storage for tests; the demo path records driver taps hours in the past
  api = await startTestApi({ storage: new MemoryObjectStorage(), driverMaxBackdateMinutes: 720 });
});

afterAll(async () => {
  await api.close();
});

type Json = Record<string, unknown>;

async function organization(name: string) {
  const person = await api.person("detention-demo");
  const organizationId = await api.seedOrganization({
    creatorUserId: person.id,
    members: [{ userId: person.id, roles: ["admin"] }],
    name,
  });
  await api.ownerRows(
    "UPDATE organization SET enabled_modules = ARRAY['detention'] WHERE id = $1",
    [organizationId],
  );
  return { person, organizationId, as: { token: person.token, organizationId } };
}

describe("seedDetentionDemo", () => {
  it("fills an organization with labeled data in every phase and claim status", async () => {
    const o = await organization("Demo Detention Org");
    const summary = await seedDetentionDemo(api.db.appPool, {
      organizationId: o.organizationId,
      userId: o.person.id,
    });
    expect(summary).toMatchObject({ customers: 3, facilities: 6, drivers: 4, transports: 14 });
    const names = await api.ownerRows(
      `SELECT name FROM customer WHERE organization_id = $1 UNION ALL SELECT name FROM location WHERE organization_id = $1
       UNION ALL SELECT name FROM driver WHERE organization_id = $1`,
      [o.organizationId],
    );
    expect(names.every((row) => String(row["name"]).startsWith(DETENTION_DEMO_PREFIX))).toBe(true);
    // every event is a labeled dispatcher entry: nothing pretends to come from a phone
    const events = await api.ownerRows(
      "SELECT DISTINCT source, note FROM stop_event WHERE organization_id = $1",
      [o.organizationId],
    );
    expect(events).toEqual([{ source: "dispatcher", note: "Demo data" }]);
    const statuses = await api.ownerRows(
      "SELECT DISTINCT status FROM detention_claim WHERE organization_id = $1 ORDER BY status",
      [o.organizationId],
    );
    expect(statuses.map((row) => row["status"])).toEqual([
      "approved",
      "disputed",
      "paid",
      "sent",
      "written_off",
    ]);
    // no positions, no estimates, no mail
    for (const table of ["position_event", "eta_estimate", "mail_log"]) {
      const rows = await api.ownerRows(`SELECT 1 FROM ${table} WHERE organization_id = $1`, [
        o.organizationId,
      ]);
      expect(rows, table).toHaveLength(0);
    }

    const board = (await (await api.call("/v1/detention/board", o.as)).json()) as Json;
    const phases = (board["items"] as Json[]).map((item) => item["phase"]);
    expect(phases).toContain("waiting");
    expect(phases).toContain("expected");
    expect(phases).toContain("departed");
    const kpis = (await (await api.call("/v1/detention/kpis", o.as)).json()) as Json;
    expect(Number(kpis["billedCents"])).toBeGreaterThan(0);
    expect(Number(kpis["paidCents"])).toBeGreaterThan(0);
  });

  it("refuses to run twice", async () => {
    const o = await organization("Demo Detention Twice");
    const target = { organizationId: o.organizationId, userId: o.person.id };
    await seedDetentionDemo(api.db.appPool, target);
    await expect(seedDetentionDemo(api.db.appPool, target)).rejects.toThrow(/already has/);
  });
});

describe("the whole path", () => {
  it("load, driver link, taps, claim and PDF", async () => {
    const o = await organization("Whole Path Org");
    const post = async (path: string, json: unknown) =>
      (await (await api.call(path, { ...o.as, json })).json()) as Json;
    const customer = await post("/v1/customers", {
      name: "Whole Path Customer",
      contactEmail: "ap@example.com",
    });
    const carrier = await post("/v1/carriers", { name: "Whole Path Carrier" });
    const location = await post("/v1/locations", {
      name: "Whole Path Dock",
      addressLine1: "1 Main St",
      city: "Houston",
      state: "TX",
      postalCode: "77001",
      timezone: "America/Chicago",
    });
    const base = Date.now(); // one fixed "now", so differences between two times are exact
    const hours = (value: number) => new Date(base - value * 3_600_000).toISOString();
    const stop = (type: string, at: number) => ({
      type,
      locationId: location["id"],
      windowStart: hours(at),
      windowEnd: hours(at),
    });
    const transport = await post("/v1/transports", {
      customerId: customer["id"],
      carrierId: carrier["id"],
      stops: [stop("pickup", 6), stop("delivery", 1)],
    });
    for (const status of ["planned", "assigned", "confirmed"]) {
      await post(`/v1/transports/${String(transport["id"])}/status`, { status });
    }
    const link = await post(`/v1/transports/${String(transport["id"])}/driver-links`, {});
    const token = String(link["token"]);
    const driver = (path: string, json?: unknown) =>
      fetch(`${api.baseUrl}/v1/driver/${path}`, {
        method: json === undefined ? "GET" : "POST",
        headers: { "x-driver-token": token, "content-type": "application/json" },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      });
    const view = (await (await driver("detention")).json()) as Json;
    const pickup = (view["stops"] as Json[])[0] as Json;
    const tap = (type: string, at: number) =>
      driver("detention/events", {
        stopId: pickup["stopId"],
        type,
        source: "driver",
        occurredAt: hours(at),
      });
    expect((await tap("arrived", 5.5)).status).toBe(200);
    expect((await tap("docked", 4)).status).toBe(200);
    expect((await tap("departed", 2)).status).toBe(200);

    const claim = await post("/v1/detention/claims", { stopId: pickup["stopId"] });
    // arrived 5.5 h ago, left 2 h ago: 3.5 h counted, 2 h free: 1.5 h at 75 USD
    expect(claim).toMatchObject({ billableMinutes: 90, amountCents: 11250, status: "draft" });
    const pdf = await fetch(`${api.baseUrl}/v1/detention/claims/${String(claim["id"])}/pdf`, {
      headers: { authorization: `Bearer ${o.person.token}`, "x-organization-id": o.organizationId },
    });
    expect(pdf.status).toBe(200);
    expect(
      Buffer.from(await pdf.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
  });
});
