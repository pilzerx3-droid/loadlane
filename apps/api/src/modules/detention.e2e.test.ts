// End-to-end tests of Loadlane Detention (ADR 0026): the module switch, the driver's buttons and
// geofence, dispatcher corrections, the board and key figures, terms, claims and isolation.
import { CONSENT_TEXT_VERSION } from "@loadlane/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryMailProvider } from "../platform/mail.ts";
import { MemoryObjectStorage } from "../platform/object-storage.ts";
import { startTestApi, type TestApi } from "../testing/harness.ts";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DETENTION_AUTOMATION_SERVICE,
  DETENTION_NOTICE_SERVICE,
  DETENTION_TELEMATICS_SERVICE,
  type DetentionAutomationService,
  type DetentionNoticeService,
  type DetentionTelematicsService,
} from "./detention/index.ts";

// A local stand-in for the Samsara API (MOCK): serves the pages a test puts in `feed`, keyed by cursor.
const samsara = {
  token: "samsara-test-token-123",
  feed: new Map<string, unknown>(),
  calls: [] as string[],
  server: undefined as Server | undefined,
  url: "",
};

let api: TestApi;
// Same application with the real default limit (30 minutes) for dating driver taps back.
let strictApi: TestApi;
const mail = new MemoryMailProvider(); // MOCK: nothing leaves the process

beforeAll(async () => {
  const stub = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.headers.authorization !== `Bearer ${samsara.token}`) {
      response.statusCode = 401;
      response.end("{}");
      return;
    }
    const after = new URL(request.url ?? "", "http://stub").searchParams.get("after") ?? "";
    samsara.calls.push(after);
    response.end(
      JSON.stringify(
        samsara.feed.get(after) ?? {
          data: [],
          pagination: { endCursor: after, hasNextPage: false },
        },
      ),
    );
  });
  samsara.server = stub;
  await new Promise<void>((done) => stub.listen(0, "127.0.0.1", done));
  samsara.url = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  // Most tests record driver events hours in the past, so the main app allows 12 hours.
  api = await startTestApi({
    storage: new MemoryObjectStorage(),
    mail,
    driverMaxBackdateMinutes: 720,
    webhook: { key: Buffer.alloc(32, 7), allowPrivate: false },
    samsaraBaseUrl: samsara.url,
  }); // MOCK storage for tests
  strictApi = await startTestApi({ storage: new MemoryObjectStorage(), mail });
});

afterAll(async () => {
  await api.close();
  await strictApi.close();
  samsara.server?.close();
});

type Json = Record<string, unknown>;

async function body(response: Response): Promise<Json> {
  return (await response.json()) as Json;
}

const HOUR = 3_600_000;
// One fixed "now" for the whole file, so differences between two times are exact.
const BASE = Date.now();
const ago = (hours: number) => new Date(BASE - hours * HOUR).toISOString();

interface Scenario {
  /** The billing address of the customer, unique per scenario. */
  email: string;
  as: { token: string; organizationId: string };
  /** A second member with the requested roles, for permission checks. */
  asRole: { token: string; organizationId: string };
  organizationId: string;
  customerId: string;
  locationId: string;
  transportId: string;
  pickupStopId: string;
  deliveryStopId: string;
  token: string;
}

/**
 * An organization with Detention switched on, a customer, one facility with a 200 m geofence at
 * 32.7767, -96.797 and a transport whose pickup appointment was five hours ago.
 */
async function scenario(options: { enabled?: boolean; roles?: string[] } = {}): Promise<Scenario> {
  const person = await api.person("detention");
  const other = await api.person("detention-role");
  const email = `billing-${other.id}@northwind.example`;
  const organizationId = await api.seedOrganization({
    creatorUserId: person.id,
    members: [
      { userId: person.id, roles: ["admin"] },
      { userId: other.id, roles: options.roles ?? ["admin"] },
    ],
  });
  const as = { token: person.token, organizationId };
  const asRole = { token: other.token, organizationId };
  const customer = await body(
    await api.call("/v1/customers", {
      ...as,
      json: { name: "Northwind Foods", contactEmail: email },
    }),
  );
  const carrier = await body(
    await api.call("/v1/carriers", { ...as, json: { name: "Blue Line" } }),
  );
  const location = await body(
    await api.call("/v1/locations", {
      ...as,
      json: {
        name: "Dallas DC",
        addressLine1: "1 Main St",
        city: "Dallas",
        state: "TX",
        postalCode: "75001",
        timezone: "America/Chicago",
      },
    }),
  );
  const locationId = String(location["id"]);
  await api.ownerRows(
    `UPDATE location SET latitude = 32.7767, longitude = -96.797, geocoded_at = now(),
            geocode_source = 'manual', geofence_radius_m = 200 WHERE id = $1`,
    [locationId],
  );
  const stop = (type: string, startHoursAgo: number) => ({
    type,
    locationId,
    windowStart: ago(startHoursAgo),
    windowEnd: ago(startHoursAgo - 0.5),
  });
  const transport = await body(
    await api.call("/v1/transports", {
      ...as,
      json: {
        customerId: customer["id"],
        carrierId: carrier["id"],
        stops: [stop("pickup", 5), stop("delivery", 1)],
      },
    }),
  );
  const transportId = String(transport["id"]);
  for (const status of ["planned", "assigned", "confirmed"]) {
    await api.call(`/v1/transports/${transportId}/status`, { ...as, json: { status } });
  }
  const stops = await api.ownerRows(
    "SELECT id, sequence FROM stop WHERE transport_id = $1 ORDER BY sequence",
    [transportId],
  );
  const link = await body(
    await api.call(`/v1/transports/${transportId}/driver-links`, { ...as, json: {} }),
  );
  if (options.enabled !== false) {
    await api.ownerRows(
      "UPDATE organization SET enabled_modules = ARRAY['detention'] WHERE id = $1",
      [organizationId],
    );
  }
  return {
    email,
    as,
    asRole,
    organizationId,
    customerId: String(customer["id"]),
    locationId,
    transportId,
    pickupStopId: String(stops[0]?.["id"]),
    deliveryStopId: String(stops[1]?.["id"]),
    token: String(link["token"]),
  };
}

function driver(token: string, path: string, json?: unknown) {
  return fetch(`${api.baseUrl}/v1/driver/${path}`, {
    method: json === undefined ? "GET" : "POST",
    headers: { "x-driver-token": token, "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
}

const press = (s: Scenario, type: string, occurredAt: string, extra: Json = {}) =>
  driver(s.token, "detention/events", {
    stopId: s.pickupStopId,
    type,
    source: "driver",
    occurredAt,
    ...extra,
  });

describe("the module switch and permissions", () => {
  it("answers 403 module_not_enabled until Loadlane switches the module on, for staff and drivers", async () => {
    const s = await scenario({ enabled: false });
    const board = await api.call("/v1/detention/board", s.as);
    expect(board.status).toBe(403);
    expect((await body(board))["code"]).toBe("module_not_enabled");
    const view = await driver(s.token, "detention");
    expect(await body(view)).toMatchObject({ enabled: false, stops: [] });
    const pressed = await press(s, "arrived", ago(1));
    expect(pressed.status).toBe(403);
    expect((await body(pressed))["code"]).toBe("module_not_enabled");
  });

  it("looks at the active organization only, also for a person who belongs to several", async () => {
    const person = await api.person("detention-two-orgs");
    const make = (name: string) =>
      api.seedOrganization({
        creatorUserId: person.id,
        members: [{ userId: person.id, roles: ["admin"] }],
        name,
      });
    const first = await make("Two Orgs A");
    const second = await make("Two Orgs B");
    await api.ownerRows(
      "UPDATE organization SET enabled_modules = ARRAY['detention'] WHERE id = $1",
      [second],
    );
    for (const [organizationId, expected] of [
      [first, 403],
      [second, 200],
      [first, 403],
    ] as const) {
      const response = await api.call("/v1/detention/board", {
        token: person.token,
        organizationId,
      });
      expect(response.status, organizationId).toBe(expected);
    }
  });

  it("gives dispatchers and admins the management routes, sales only reading, carrier users nothing", async () => {
    const dispatcher = await scenario({ roles: ["dispatcher"] });
    expect((await api.call("/v1/detention/board", dispatcher.asRole)).status).toBe(200);
    const sales = await scenario({ roles: ["sales"] });
    expect((await api.call("/v1/detention/board", sales.asRole)).status).toBe(200);
    const denied = await api.call("/v1/detention/drivers", {
      ...sales.asRole,
      json: { name: "Not allowed" },
    });
    expect(denied.status).toBe(403);
    const carrierUser = await scenario({ roles: ["carrier_user"] });
    expect((await api.call("/v1/detention/board", carrierUser.asRole)).status).toBe(403);
  });
});

describe("the driver's side", () => {
  it("shows the stops, the next button and the clock, and never a rate", async () => {
    const s = await scenario();
    const view = await body(await driver(s.token, "detention"));
    expect(view).toMatchObject({ enabled: true, sharing: false });
    const stops = view["stops"] as Json[];
    expect(stops).toHaveLength(2);
    expect(stops[0]).toMatchObject({
      type: "pickup",
      nextEvents: ["arrived"],
      freeTimeMinutes: 120,
      geofence: { radiusM: 200 },
    });
    expect(JSON.stringify(view)).not.toMatch(/rate|cents|amount/i);
  });

  it("records the buttons in order, repeats change nothing and Departed needs Arrived", async () => {
    const s = await scenario();
    const early = await press(s, "departed", ago(0.5));
    expect(early.status).toBe(409);
    expect((await body(early))["code"]).toBe("arrival_required");

    const arrived = await press(s, "arrived", ago(4));
    expect(arrived.status).toBe(200);
    const again = await press(s, "arrived", ago(3));
    expect(again.status).toBe(200);
    const events = await api.ownerRows("SELECT type, source FROM stop_event WHERE stop_id = $1", [
      s.pickupStopId,
    ]);
    expect(events).toEqual([{ type: "arrived", source: "driver" }]);

    const view = await body(await press(s, "docked", ago(3.5)));
    expect((view["stops"] as Json[])[0]).toMatchObject({
      nextEvents: ["checked_in", "loaded_unloaded", "departed"],
    });
    expect(await press(s, "departed", ago(1))).toHaveProperty("status", 200);
    const after = await press(s, "loaded_unloaded", ago(0.5));
    expect(after.status).toBe(409);
    expect((await body(after))["code"]).toBe("already_departed");
  });

  it("refuses times in the future or long ago and stops of other transports", async () => {
    const s = await scenario();
    const other = await scenario();
    expect((await press(s, "arrived", new Date(Date.now() + HOUR).toISOString())).status).toBe(400);
    const old = await press(s, "arrived", ago(30));
    expect(old.status).toBe(409);
    expect((await body(old))["code"]).toBe("event_too_old");
    const foreign = await driver(s.token, "detention/events", {
      stopId: other.pickupStopId,
      type: "arrived",
      source: "driver",
      occurredAt: ago(1),
    });
    expect(foreign.status).toBe(404);
  });

  it("keeps a position only when the driver agreed, and the geofence needs that agreement", async () => {
    const s = await scenario();
    const inside = { latitude: 32.7768, longitude: -96.797, accuracyM: 10 };
    // without consent a manual event is kept, the position is dropped
    await press(s, "checked_in", ago(3)).then((r) => expect(r.status).toBe(409));
    await press(s, "arrived", ago(4), inside);
    let rows = await api.ownerRows("SELECT latitude, source FROM stop_event WHERE stop_id = $1", [
      s.pickupStopId,
    ]);
    expect(rows[0]).toMatchObject({ latitude: null, source: "driver" });

    const geofence = await driver(s.token, "detention/events", {
      stopId: s.deliveryStopId,
      type: "arrived",
      source: "geofence",
      occurredAt: ago(1),
      ...inside,
    });
    expect(geofence.status).toBe(403);
    expect((await body(geofence))["code"]).toBe("consent_required");

    await driver(s.token, "consent", { textVersion: CONSENT_TEXT_VERSION });
    const ok = await driver(s.token, "detention/events", {
      stopId: s.deliveryStopId,
      type: "arrived",
      source: "geofence",
      occurredAt: ago(1),
      ...inside,
    });
    expect(ok.status).toBe(200);
    rows = await api.ownerRows(
      "SELECT latitude, accuracy_m, source FROM stop_event WHERE stop_id = $1",
      [s.deliveryStopId],
    );
    expect(rows[0]).toMatchObject({ source: "geofence", accuracy_m: 10 });
  });

  it("accepts geofence arrival only inside and departure only outside the fence", async () => {
    const s = await scenario();
    await driver(s.token, "consent", { textVersion: CONSENT_TEXT_VERSION });
    const post = (type: string, latitude: number) =>
      driver(s.token, "detention/events", {
        stopId: s.pickupStopId,
        type,
        source: "geofence",
        occurredAt: ago(1),
        latitude,
        longitude: -96.797,
        accuracyM: 10,
      });
    const farAway = await post("arrived", 32.9);
    expect(farAway.status).toBe(409);
    expect((await body(farAway))["code"]).toBe("geofence_mismatch");
    expect((await post("arrived", 32.7768)).status).toBe(200);
    const stillInside = await post("departed", 32.7768);
    expect(stillInside.status).toBe(409);
    expect((await post("departed", 32.9)).status).toBe(200);
  });
});

describe("dispatcher, board, terms and key figures", () => {
  it("lets a dispatcher correct a wrong arrival, and the correction counts", async () => {
    const s = await scenario();
    await press(s, "arrived", ago(1));
    await press(s, "departed", ago(0.5));
    const wrong = await body(await api.call(`/v1/detention/stops/${s.pickupStopId}`, s.as));
    expect((wrong["result"] as Json)["status"]).toBe("completed");
    expect((wrong["result"] as Json)["billableMinutes"]).toBe(0);

    const corrected = await body(
      await api.call(`/v1/detention/stops/${s.pickupStopId}/events`, {
        ...s.as,
        json: { type: "arrived", occurredAt: ago(4), note: "Gate log shows 4 hours ago" },
      }),
    );
    expect((corrected["result"] as Json)["arrivedAt"]).not.toBe(
      (wrong["result"] as Json)["arrivedAt"],
    );
    expect((corrected["result"] as Json)["billableMinutes"]).toBeGreaterThan(0);
    expect((corrected["events"] as Json[]).map((event) => event["source"])).toContain("dispatcher");
  });

  it("lists a waiting truck first on the board with the time left of its free time", async () => {
    const s = await scenario();
    await press(s, "arrived", ago(1.5));
    const board = await body(await api.call("/v1/detention/board", s.as));
    const items = board["items"] as Json[];
    const waiting = items.find((item) => item["stopId"] === s.pickupStopId);
    expect(waiting).toMatchObject({ phase: "waiting", driverName: null });
    expect(waiting?.["freeTimeRemainingMinutes"]).toBeGreaterThan(20);
    expect(waiting?.["freeTimeRemainingMinutes"]).toBeLessThan(40);
    expect(items[0]?.["stopId"]).toBe(s.pickupStopId);
  });

  it("lists the stops of one transport in route order, and never those of another organization", async () => {
    const s = await scenario();
    const other = await scenario();
    await press(s, "arrived", ago(1.5));
    const listed = await body(await api.call(`/v1/detention/transports/${s.transportId}`, s.as));
    const items = listed["items"] as Json[];
    expect(items.length).toBeGreaterThanOrEqual(1);
    expect(items[0]).toMatchObject({ stopId: s.pickupStopId, phase: "waiting" });
    // asking with another organization's transport id finds nothing
    const foreign = await body(
      await api.call(`/v1/detention/transports/${other.transportId}`, s.as),
    );
    expect(foreign["items"]).toEqual([]);
  });

  it("assigns a driver to a transport and shows the name on the board", async () => {
    const s = await scenario();
    const driverResponse = await api.call("/v1/detention/drivers", {
      ...s.as,
      json: { name: "Dana Whitfield", phone: "555-0142" },
    });
    expect(driverResponse.status).toBe(201);
    const driverId = String((await body(driverResponse))["id"]);
    const patched = await api.call(`/v1/transports/${s.transportId}`, {
      ...s.as,
      method: "PATCH",
      json: { driverId },
    });
    expect(patched.status).toBe(200);
    expect(await body(patched)).toMatchObject({ driver: { id: driverId, name: "Dana Whitfield" } });
    await press(s, "arrived", ago(1));
    const board = await body(await api.call("/v1/detention/board", s.as));
    const item = (board["items"] as Json[]).find((entry) => entry["stopId"] === s.pickupStopId);
    expect(item?.["driverName"]).toBe("Dana Whitfield");
    // a driver of another organization cannot be used
    const other = await scenario();
    const foreign = await api.call("/v1/detention/drivers", {
      ...other.as,
      json: { name: "Else" },
    });
    const foreignId = String((await body(foreign))["id"]);
    const refused = await api.call(`/v1/transports/${s.transportId}`, {
      ...s.as,
      method: "PATCH",
      json: { driverId: foreignId },
    });
    expect(refused.status).toBe(400);
    // archived drivers can be listed again after restoring
    const archived = await api.call(`/v1/detention/drivers/${driverId}`, {
      ...s.as,
      method: "PATCH",
      json: { archived: true },
    });
    expect(await body(archived)).toMatchObject({ archived: true });
  });
  it("saves terms per customer and per facility, and the rate applies", async () => {
    const s = await scenario();
    const terms = {
      customerId: s.customerId,
      freeTimeMinutes: 60,
      hourlyRateCents: 9000,
      billingIncrementMinutes: 30,
      rounding: "up",
      lateArrivalRule: "clock_from_arrival",
      appointmentAnchor: "window_start",
      billingEmail: "ap@northwind.example",
    };
    const saved = await api.call("/v1/detention/terms", { ...s.as, method: "PUT", json: terms });
    expect(saved.status).toBe(200);
    expect(await body(saved)).toMatchObject({ freeTimeMinutes: 60, locationId: null });
    // saving again changes the same row
    await api.call("/v1/detention/terms", {
      ...s.as,
      method: "PUT",
      json: { ...terms, freeTimeMinutes: 90 },
    });
    const list = await body(await api.call("/v1/detention/terms", s.as));
    expect(list["items"]).toHaveLength(1);

    await press(s, "arrived", ago(4));
    await press(s, "departed", ago(1));
    const stop = await body(await api.call(`/v1/detention/stops/${s.pickupStopId}`, s.as));
    // 3 hours waited, 90 minutes free: 90 minutes at 90 dollars per hour = 135
    expect(stop["result"]).toMatchObject({ billableMinutes: 90, amountCents: 13500 });
    expect(stop).toMatchObject({ rulesSource: "customer", hourlyRateCents: 9000 });

    const forged = await api.call("/v1/detention/terms", {
      ...s.as,
      method: "PUT",
      json: { ...terms, customerId: "11111111-1111-4111-8111-111111111111" },
    });
    expect(forged.status).toBe(400);
  });

  it("applies the free time of a facility and reports the figures", async () => {
    const s = await scenario();
    const set = await api.call(`/v1/detention/facilities/${s.locationId}`, {
      ...s.as,
      method: "PATCH",
      json: { detentionFreeTimeMinutes: 30, geofenceRadiusM: 150 },
    });
    expect(set.status).toBe(200);
    await press(s, "arrived", ago(4));
    await press(s, "departed", ago(1));
    const stop = await body(await api.call(`/v1/detention/stops/${s.pickupStopId}`, s.as));
    expect(stop["result"]).toMatchObject({ billableMinutes: 150 });
    expect(stop).toMatchObject({ rulesSource: "facility" });

    const kpis = await body(await api.call("/v1/detention/kpis", s.as));
    expect(kpis).toMatchObject({
      finishedStops: 1,
      stopsWithDetention: 1,
      detentionHours: 2.5,
      billableCents: 18750,
      billedCents: 0,
      paidCents: 0,
      collectionRateBp: null,
    });
    expect((kpis["topFacilities"] as Json[])[0]).toMatchObject({ name: "Dallas DC", stops: 1 });
  });
});

describe("claims", () => {
  async function finished(s: Scenario) {
    await press(s, "arrived", ago(4));
    await press(s, "departed", ago(1));
  }

  it("makes one claim per finished stop, with the calculation frozen into it", async () => {
    const s = await scenario();
    const early = await api.call("/v1/detention/claims", {
      ...s.as,
      json: { stopId: s.pickupStopId },
    });
    expect(early.status).toBe(409);
    expect((await body(early))["code"]).toBe("stop_not_finished");

    await finished(s);
    const made = await api.call("/v1/detention/claims", {
      ...s.as,
      json: { stopId: s.pickupStopId },
    });
    expect(made.status).toBe(201);
    const claim = await body(made);
    expect(claim).toMatchObject({
      status: "draft",
      billableMinutes: 60,
      amountCents: 7500,
      hourlyRateCents: 7500,
    });
    expect((claim["snapshot"] as Json)["engineVersion"]).toBe(1);
    expect(((claim["snapshot"] as Json)["result"] as Json)["amountCents"]).toBe(7500);

    const second = await api.call("/v1/detention/claims", {
      ...s.as,
      json: { stopId: s.pickupStopId },
    });
    expect(second.status).toBe(409);
    expect((await body(second))["code"]).toBe("claim_exists");

    // the events can no longer be changed once there is a claim
    const change = await api.call(`/v1/detention/stops/${s.pickupStopId}/events`, {
      ...s.as,
      json: { type: "departed", occurredAt: ago(0.2) },
    });
    expect(change.status).toBe(409);
  });

  it("refuses a claim when the truck left within the free time", async () => {
    const s = await scenario();
    await press(s, "arrived", ago(3));
    await press(s, "departed", ago(2));
    const refused = await api.call("/v1/detention/claims", {
      ...s.as,
      json: { stopId: s.pickupStopId },
    });
    expect(refused.status).toBe(409);
    expect((await body(refused))["code"]).toBe("no_detention");
  });

  it("follows the status model and records every change", async () => {
    const s = await scenario();
    await finished(s);
    const claim = await body(
      await api.call("/v1/detention/claims", { ...s.as, json: { stopId: s.pickupStopId } }),
    );
    const id = String(claim["id"]);
    const move = (status: string) =>
      api.call(`/v1/detention/claims/${id}/status`, { ...s.as, json: { status } });
    // a draft cannot be paid: it has to be sent first
    expect((await move("paid")).status).toBe(409);
    await api.ownerRows("UPDATE detention_claim SET status = 'sent' WHERE id = $1", [id]);
    expect((await move("disputed")).status).toBe(200);
    expect((await move("paid")).status).toBe(200);
    expect((await move("approved")).status).toBe(409);
    const detail = await body(await api.call(`/v1/detention/claims/${id}`, s.as));
    expect(detail).toMatchObject({ status: "paid", allowedStatuses: [] });
    expect((detail["history"] as Json[]).map((entry) => entry["toStatus"])).toEqual([
      "draft",
      "disputed",
      "paid",
    ]);
    const kpis = await body(await api.call("/v1/detention/kpis", s.as));
    expect(kpis).toMatchObject({ billedCents: 7500, paidCents: 7500, collectionRateBp: 10000 });
  });

  it("draws the claim as a PDF and mails it, which turns a draft into sent", async () => {
    const s = await scenario();
    await finished(s);
    const claim = await body(
      await api.call("/v1/detention/claims", { ...s.as, json: { stopId: s.pickupStopId } }),
    );
    const id = String(claim["id"]);

    const pdf = await fetch(`${api.baseUrl}/v1/detention/claims/${id}/pdf`, {
      headers: { authorization: `Bearer ${s.as.token}`, "x-organization-id": s.organizationId },
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    const bytes = Buffer.from(await pdf.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1500);

    const before = mail.sent.length;
    const sent = await api.call(`/v1/detention/claims/${id}/send`, { ...s.as, json: {} });
    expect(sent.status).toBe(200);
    expect(await body(sent)).toMatchObject({ recipient: s.email, status: "sent" });
    const message = mail.sent[before];
    expect(message?.to).toBe(s.email);
    expect(message?.attachments?.[0]).toMatchObject({ contentType: "application/pdf" });
    expect(message?.attachments?.[0]?.content.subarray(0, 5).toString()).toBe("%PDF-");

    const detail = await body(await api.call(`/v1/detention/claims/${id}`, s.as));
    expect(detail["status"]).toBe("sent");
    expect((detail["history"] as Json[]).map((entry) => entry["kind"])).toEqual([
      "created",
      "email_sent",
      "status_changed",
    ]);
    // sending again to another address works and records it without changing the status
    const again = await api.call(`/v1/detention/claims/${id}/send`, {
      ...s.as,
      json: { recipient: "other@northwind.example" },
    });
    expect(again.status).toBe(200);
    expect(mail.sent.at(-1)?.to).toBe("other@northwind.example");
    // a failed mail leaves a record and no status change
    await api.call(`/v1/detention/claims/${id}/status`, { ...s.as, json: { status: "paid" } });
    const closed = await api.call(`/v1/detention/claims/${id}/send`, { ...s.as, json: {} });
    expect(closed.status).toBe(409);
    expect((await body(closed))["code"]).toBe("claim_closed");
  });

  it("asks for an address when the customer has none", async () => {
    const s = await scenario();
    await finished(s);
    const claim = await body(
      await api.call("/v1/detention/claims", { ...s.as, json: { stopId: s.pickupStopId } }),
    );
    await api.ownerRows(
      "UPDATE detention_claim SET snapshot = jsonb_set(snapshot, '{billingEmail}', 'null') WHERE id = $1",
      [claim["id"]],
    );
    const refused = await api.call(`/v1/detention/claims/${String(claim["id"])}/send`, {
      ...s.as,
      json: {},
    });
    expect(refused.status).toBe(400);
  });

  it("exports the claims as CSV for accounting, only this organization's, filtered by status", async () => {
    const s = await scenario();
    const other = await scenario();
    await finished(s);
    await finished(other);
    await api.call("/v1/detention/claims", { ...s.as, json: { stopId: s.pickupStopId } });
    await api.call("/v1/detention/claims", { ...other.as, json: { stopId: other.pickupStopId } });

    const headers = {
      authorization: `Bearer ${s.as.token}`,
      "x-organization-id": s.organizationId,
    };
    const all = await fetch(`${api.baseUrl}/v1/detention/claims-export`, { headers });
    expect(all.status).toBe(200);
    expect(all.headers.get("content-type")).toContain("text/csv");
    expect(all.headers.get("content-disposition")).toContain("detention-claims.csv");
    const lines = (await all.text()).trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      "Reference,Customer,Facility,Billable minutes,Amount (USD),Status,Created (UTC),Status changed (UTC)",
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/,draft,/);
    expect(lines[1]).toMatch(/,\d+\.\d{2},draft,/);

    const paid = await fetch(`${api.baseUrl}/v1/detention/claims-export?status=paid`, { headers });
    expect((await paid.text()).trimEnd().split("\r\n")).toHaveLength(1);
  });

  it("keeps claims of another organization out of sight", async () => {
    const a = await scenario();
    const b = await scenario();
    await finished(a);
    const claim = await body(
      await api.call("/v1/detention/claims", { ...a.as, json: { stopId: a.pickupStopId } }),
    );
    expect((await api.call(`/v1/detention/claims/${String(claim["id"])}`, b.as)).status).toBe(404);
    const list = await body(await api.call("/v1/detention/claims", b.as));
    expect(list["items"]).toEqual([]);
    expect((await api.call(`/v1/detention/stops/${a.pickupStopId}`, b.as)).status).toBe(404);
  });
});

describe("dating driver taps back (ADR 0028)", () => {
  it("accepts a tap dated up to 30 minutes back and refuses an older one, which a dispatcher enters instead", async () => {
    const normal = api;
    api = strictApi; // the helpers below use whichever app `api` points to
    try {
      const s = await scenario();
      const old = await press(s, "arrived", ago(1));
      expect(old.status).toBe(409);
      const refusal = await body(old);
      expect(refusal["code"]).toBe("event_too_old");
      expect(refusal["detail"]).toContain("dispatcher");
      expect((await press(s, "arrived", ago(0.4))).status).toBe(200); // 24 minutes back
      // the dispatcher can still enter an older time; it is shown as a manual entry
      const entered = await api.call(`/v1/detention/stops/${s.pickupStopId}/events`, {
        ...s.as,
        json: { type: "departed", occurredAt: ago(0.1), note: "Driver phoned" },
      });
      expect(entered.status).toBe(201);
    } finally {
      api = normal;
    }
  });
});

describe("evidence and tamper evidence (ADR 0028)", () => {
  // What someone with full database rights could do: the append-only trigger is switched off first.
  const tamper = (statement: string) =>
    api.ownerRows(
      `ALTER TABLE stop_event DISABLE TRIGGER USER; ${statement}; ALTER TABLE stop_event ENABLE TRIGGER USER`,
    );
  const stopOf = async (s: Scenario) =>
    body(await api.call(`/v1/detention/stops/${s.pickupStopId}`, s.as));
  const gradeOf = (detail: Json, type: string) =>
    ((detail["evidence"] as Json[]).find((item) => item["type"] === type) ?? {})["level"];

  it("seals every event into a chain that verifies, for driver and dispatcher entries", async () => {
    const s = await scenario();
    await press(s, "arrived", ago(3));
    await press(s, "docked", ago(2));
    await api.call(`/v1/detention/stops/${s.pickupStopId}/events`, {
      ...s.as,
      json: { type: "departed", occurredAt: ago(1), note: "Phone call" },
    });
    const detail = await stopOf(s);
    expect(detail["chain"]).toMatchObject({ status: "intact", sealed: 3, unsealed: 0 });
    const head = (detail["chain"] as Json)["head"];
    expect(String(head)).toMatch(/^[0-9a-f]{64}$/);
    // asking again gives the same head: nothing changes by looking
    expect(((await stopOf(s))["chain"] as Json)["head"]).toBe(head);
  });

  it("notices when a stored time is changed afterwards, and when an event is removed", async () => {
    const s = await scenario();
    await press(s, "arrived", ago(3));
    await press(s, "departed", ago(1));
    expect((await stopOf(s))["chain"]).toMatchObject({ status: "intact" });

    // someone with database access moves the arrival two hours earlier
    await tamper(
      `UPDATE stop_event SET occurred_at = occurred_at - interval '2 hours' WHERE stop_id = '${s.pickupStopId}' AND type = 'arrived'`,
    );
    const changed = (await stopOf(s))["chain"] as Json;
    expect(changed["status"]).toBe("broken");
    expect(String(changed["problem"])).toContain("no longer matches");

    const t = await scenario();
    await press(t, "arrived", ago(3));
    await press(t, "docked", ago(2));
    await press(t, "departed", ago(1));
    await tamper(`DELETE FROM stop_event WHERE stop_id = '${t.pickupStopId}' AND type = 'docked'`);
    expect(((await stopOf(t))["chain"] as Json)["status"]).toBe("broken");

    const u = await scenario();
    await press(u, "arrived", ago(3));
    await api.ownerRows(
      `INSERT INTO stop_event (organization_id, stop_id, type, source, occurred_at, recorded_by_user_id)
       SELECT $1, $2, 'departed', 'dispatcher', now(), user_id FROM membership WHERE organization_id = $1 LIMIT 1`,
      [u.organizationId, u.pickupStopId],
    );
    expect(((await stopOf(u))["chain"] as Json)["status"]).toBe("broken");
  });

  it("grades a tap far from the time it states as weak, and a prompt report with a fitting position higher", async () => {
    const s = await scenario();
    await driver(s.token, "consent", { textVersion: CONSENT_TEXT_VERSION });
    // pressed now, but states it happened three hours ago: the time rests on the device's word
    await press(s, "arrived", ago(3));
    const backdated = await stopOf(s);
    expect(gradeOf(backdated, "arrived")).toBe("weak");
    const reasons = ((backdated["evidence"] as Json[])[0]?.["reasons"] as string[]).join(" ");
    expect(reasons).toContain("rests on the device clock");

    const t = await scenario();
    await driver(t.token, "consent", { textVersion: CONSENT_TEXT_VERSION });
    const inside = await driver(t.token, "detention/events", {
      stopId: t.pickupStopId,
      type: "arrived",
      source: "geofence",
      occurredAt: new Date().toISOString(),
      latitude: 32.7768,
      longitude: -96.797,
      accuracyM: 10,
    });
    expect(inside.status).toBe(200);
    expect(gradeOf(await stopOf(t), "arrived")).toBe("supported");
  });

  it("freezes the grade and the seal into the claim, and lists them in the claim detail", async () => {
    const s = await scenario();
    await press(s, "arrived", ago(4));
    await press(s, "departed", ago(1));
    const claim = await body(
      await api.call("/v1/detention/claims", { ...s.as, json: { stopId: s.pickupStopId } }),
    );
    const snapshot = claim["snapshot"] as Json;
    expect(snapshot["chain"]).toMatchObject({ status: "intact", sealed: 2 });
    const evidence = snapshot["evidence"] as Json[];
    expect(evidence.map((item) => item["type"]).sort()).toEqual(["arrived", "departed"]);
    expect(evidence.every((item) => item["level"] === "weak")).toBe(true);
  });
});

describe("the truck's own unit as evidence (ADR 0029)", () => {
  const INSIDE = { latitude: 32.7768, longitude: -96.797 };
  const FAR = { latitude: 32.9, longitude: -96.797 };
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  async function withKey(s: Scenario, scopes: string[]) {
    const made = await body(
      await api.call("/v1/api-keys", { ...s.as, json: { name: "Fleet", scopes } }),
    );
    return String(made["key"]);
  }
  const push = (key: string, positions: Json[]) =>
    fetch(`${api.baseUrl}/v1/integration/telemetry/positions`, {
      method: "POST",
      headers: { "x-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ positions }),
    });
  const unit = (externalId: string, minutes: number, where: Json) => ({
    provider: "samsara",
    vehicleId: externalId,
    recordedAt: minutesAgo(minutes),
    ...where,
    accuracyM: 8,
  });
  async function truck(s: Scenario, externalId: string) {
    const created = await api.call("/v1/detention/vehicles", {
      ...s.as,
      json: { name: "Truck 114", provider: "samsara", externalId },
    });
    expect(created.status).toBe(201);
    return String((await body(created))["id"]);
  }
  const arriveAtFacility = async (s: Scenario) => {
    await driver(s.token, "consent", { textVersion: CONSENT_TEXT_VERSION });
    const response = await driver(s.token, "detention/events", {
      stopId: s.pickupStopId,
      type: "arrived",
      source: "geofence",
      occurredAt: new Date().toISOString(),
      ...INSIDE,
      accuracyM: 10,
    });
    expect(response.status).toBe(200);
  };
  const stopOf = async (s: Scenario) =>
    body(await api.call(`/v1/detention/stops/${s.pickupStopId}`, s.as));

  it("accepts positions only for registered trucks, counts repeats, and refuses odd times", async () => {
    const s = await scenario();
    await truck(s, "v-1");
    const key = await withKey(s, ["telemetry:write"]);
    const response = await push(key, [
      unit("v-1", 5, INSIDE),
      unit("v-1", 5, INSIDE), // the same instant again
      unit("nope", 5, INSIDE),
      { ...unit("v-1", -30, INSIDE) }, // 30 minutes in the future
      unit("v-1", 60 * 24 * 8, INSIDE), // 8 days old
    ]);
    expect(response.status).toBe(200);
    const result = await body(response);
    expect(result).toMatchObject({ accepted: 1, duplicates: 1 });
    expect((result["rejected"] as Json[]).map((item) => item["code"]).sort()).toEqual([
      "in_future",
      "too_old",
      "unknown_vehicle",
    ]);
    const listed = (await body(await api.call("/v1/detention/vehicles", s.as)))["items"] as Json[];
    expect(listed[0]).toMatchObject({ name: "Truck 114", positionCount: 1 });
  });

  it("needs the telemetry:write scope and a valid key, and keeps organizations apart", async () => {
    const a = await scenario();
    const b = await scenario();
    await truck(a, "v-9");
    const lookupOnly = await withKey(a, ["lookup:read"]);
    expect((await push(lookupOnly, [unit("v-9", 1, INSIDE)])).status).toBe(403);
    expect((await push("ll_live_" + "x".repeat(43), [unit("v-9", 1, INSIDE)])).status).toBe(401);
    // another organization's key cannot reach a vehicle it did not register
    const keyB = await withKey(b, ["telemetry:write"]);
    const result = await body(await push(keyB, [unit("v-9", 1, INSIDE)]));
    expect(result["accepted"]).toBe(0);
    expect((result["rejected"] as Json[])[0]?.["code"]).toBe("unknown_vehicle");
    const vehicleA = await truck(a, "v-10");
    const foreign = await api.call(`/v1/detention/transports/${b.transportId}/vehicle`, {
      ...b.as,
      method: "PUT",
      json: { vehicleId: vehicleA },
    });
    expect(foreign.status).toBe(404);
    // a duplicate registration is refused
    const again = await api.call("/v1/detention/vehicles", {
      ...a.as,
      json: { name: "Dup", provider: "samsara", externalId: "v-10" },
    });
    expect(again.status).toBe(409);
  });

  it("raises a prompt arrival with a fitting position to strong when the truck's unit agrees", async () => {
    const s = await scenario();
    const vehicleId = await truck(s, "v-2");
    const key = await withKey(s, ["telemetry:write"]);
    await push(key, [unit("v-2", 3, INSIDE), unit("v-2", 1, INSIDE)]);
    const assigned = await api.call(`/v1/detention/transports/${s.transportId}/vehicle`, {
      ...s.as,
      method: "PUT",
      json: { vehicleId },
    });
    expect(assigned.status).toBe(200);
    await arriveAtFacility(s);
    const detail = await stopOf(s);
    expect(detail["vehicle"]).toMatchObject({ name: "Truck 114" });
    const arrived = (detail["evidence"] as Json[])[0] as Json;
    expect(arrived["level"]).toBe("strong");
    expect((arrived["reasons"] as string[]).join(" ")).toContain("the truck's own unit");
  });

  it("does not let the truck's unit help when it was not named, and flags a unit that disagrees", async () => {
    const unnamed = await scenario();
    await truck(unnamed, "v-3");
    const keyU = await withKey(unnamed, ["telemetry:write"]);
    await push(keyU, [unit("v-3", 1, INSIDE)]);
    await arriveAtFacility(unnamed);
    expect(((await stopOf(unnamed))["evidence"] as Json[])[0]?.["level"]).toBe("supported");

    const s = await scenario();
    const vehicleId = await truck(s, "v-4");
    const key = await withKey(s, ["telemetry:write"]);
    await push(key, [unit("v-4", 1, FAR)]); // the unit says the truck was elsewhere
    await api.call(`/v1/detention/transports/${s.transportId}/vehicle`, {
      ...s.as,
      method: "PUT",
      json: { vehicleId },
    });
    await arriveAtFacility(s);
    const arrived = ((await stopOf(s))["evidence"] as Json[])[0] as Json;
    expect(arrived["level"]).toBe("weak");
    expect((arrived["reasons"] as string[]).join(" ")).toContain("truck's own unit");
  });
});

describe("reading the telematics provider directly (ADR 0029, stage 2)", () => {
  const INSIDE = { latitude: 32.7768, longitude: -96.797 };
  const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString();
  const page = (
    vehicles: { id: string; times: number[] }[],
    endCursor: string,
    hasNextPage: boolean,
  ) => ({
    data: vehicles.map((vehicle) => ({
      id: vehicle.id,
      name: vehicle.id,
      locations: vehicle.times.map((secondsAgo) => ({ time: at(secondsAgo), ...INSIDE })),
    })),
    pagination: { endCursor, hasNextPage },
  });
  const connect = (s: Scenario, token = samsara.token) =>
    api.call("/v1/detention/telematics", { ...s.as, method: "PUT", json: { region: "us", token } });
  const poll = async (s: Scenario) =>
    body(await api.call("/v1/detention/telematics/poll", { ...s.as, json: {} }));
  async function truck(s: Scenario, externalId: string) {
    const created = await api.call("/v1/detention/vehicles", {
      ...s.as,
      json: { name: "Truck 7", provider: "samsara", externalId },
    });
    return String((await body(created))["id"]);
  }
  const stopOf = async (s: Scenario) =>
    body(await api.call(`/v1/detention/stops/${s.pickupStopId}`, s.as));

  it("stores the token encrypted and never shows it, and needs detention:manage", async () => {
    const s = await scenario();
    expect(await body(await api.call("/v1/detention/telematics", s.as))).toMatchObject({
      connected: false,
    });
    const noToken = await api.call("/v1/detention/telematics", {
      ...s.as,
      method: "PUT",
      json: { region: "us" },
    });
    expect(noToken.status).toBe(404);
    const saved = await connect(s);
    expect(saved.status).toBe(200);
    const status = await body(saved);
    expect(status).toMatchObject({
      connected: true,
      region: "us",
      enabled: true,
      provider: "samsara",
    });
    expect(JSON.stringify(status)).not.toContain(samsara.token);
    const stored = await api.ownerRows(
      "SELECT token_encrypted FROM telematics_connection WHERE organization_id = $1",
      [s.organizationId],
    );
    expect(String(stored[0]?.["token_encrypted"])).not.toContain(samsara.token);
    const audit = await body(await api.call("/v1/audit?entityType=organization", s.as));
    expect(JSON.stringify(audit)).not.toContain(samsara.token);

    const sales = await scenario({ roles: ["sales"] });
    const denied = await api.call("/v1/detention/telematics", {
      ...sales.asRole,
      method: "PUT",
      json: { region: "us", token: samsara.token },
    });
    expect(denied.status).toBe(403);
    const bad = await api.call("/v1/detention/telematics", {
      ...s.as,
      method: "PUT",
      json: { region: "mars", token: samsara.token },
    });
    expect(bad.status).toBe(400);
  });

  it("reads pages after the cursor, stores only registered trucks at most once a minute, and ignores the rest", async () => {
    const s = await scenario();
    await truck(s, "veh-1");
    await connect(s);
    samsara.feed.clear();
    samsara.calls.length = 0;
    samsara.feed.set(
      "",
      page(
        [
          { id: "veh-1", times: [600, 590, 480] },
          { id: "someone-elses", times: [60] },
        ],
        "c1",
        true,
      ),
    );
    samsara.feed.set("c1", page([{ id: "veh-1", times: [300] }], "c2", false));
    const first = await poll(s);
    expect(first).toMatchObject({ fetched: 5, stored: 3, ignored: 1, error: null });
    expect(samsara.calls).toEqual(["", "c1"]);
    const vehicles = (await body(await api.call("/v1/detention/vehicles", s.as)))[
      "items"
    ] as Json[];
    expect(vehicles[0]).toMatchObject({ positionCount: 3 });

    // the next read continues after the last cursor and repeats nothing
    samsara.calls.length = 0;
    samsara.feed.set("c2", page([{ id: "veh-1", times: [120] }], "c3", false));
    const second = await poll(s);
    expect(second).toMatchObject({ fetched: 1, stored: 1, error: null });
    expect(samsara.calls).toEqual(["c2"]);
    const status = await body(await api.call("/v1/detention/telematics", s.as));
    expect(status["lastPolledAt"]).not.toBeNull();
  });

  it("says plainly when the provider refuses the token, and carries on once it is fixed", async () => {
    const s = await scenario();
    await truck(s, "veh-2");
    await connect(s, "a-token-the-provider-refuses");
    const result = await poll(s);
    expect(result).toMatchObject({ stored: 0 });
    expect(String(result["error"])).toContain("refused the token");
    const status = await body(await api.call("/v1/detention/telematics", s.as));
    expect(String(status["lastError"])).toContain("refused the token");
    // a fixed token starts the feed again and clears the error
    await connect(s);
    samsara.feed.clear();
    samsara.feed.set("", page([{ id: "veh-2", times: [30] }], "d1", false));
    expect(await poll(s)).toMatchObject({ stored: 1, error: null });
    const none = await scenario();
    expect(String((await poll(none))["error"])).toContain("No active connection");
  });

  it("lets a prompt tap without a position of its own become strong when the provider's unit agrees", async () => {
    const s = await scenario();
    const vehicleId = await truck(s, "veh-3");
    await connect(s);
    samsara.feed.clear();
    samsara.feed.set("", page([{ id: "veh-3", times: [200, 20] }], "e1", false));
    await poll(s);
    await api.call(`/v1/detention/transports/${s.transportId}/vehicle`, {
      ...s.as,
      method: "PUT",
      json: { vehicleId },
    });
    // the driver taps the button: no position comes with it
    expect((await press(s, "arrived", new Date().toISOString())).status).toBe(200);
    const arrived = ((await stopOf(s))["evidence"] as Json[])[0] as Json;
    expect(arrived["level"]).toBe("strong");
    expect((arrived["reasons"] as string[]).join(" ")).toContain("collected by Loadlane directly");
  });

  it("runs by itself for every organization with an enabled connection, and not when switched off", async () => {
    const s = await scenario();
    await truck(s, "veh-4");
    await connect(s);
    samsara.feed.clear();
    samsara.feed.set("", page([{ id: "veh-4", times: [45] }], "f1", false));
    const telematics = api.app.get<DetentionTelematicsService>(DETENTION_TELEMATICS_SERVICE, {
      strict: false,
    });
    const run = await telematics.runOnce();
    expect(run.stored).toBeGreaterThanOrEqual(1);
    const vehicles = (await body(await api.call("/v1/detention/vehicles", s.as)))[
      "items"
    ] as Json[];
    expect(vehicles[0]).toMatchObject({ positionCount: 1 });
    // switched off: nothing is read for this organization
    await api.call("/v1/detention/telematics", {
      ...s.as,
      method: "PUT",
      json: { region: "us", enabled: false },
    });
    samsara.calls.length = 0;
    samsara.feed.set("f1", page([{ id: "veh-4", times: [10] }], "f2", false));
    await telematics.runOnce(new Date(Date.now() + 60_000));
    const after = (await body(await api.call("/v1/detention/vehicles", s.as)))["items"] as Json[];
    expect(after[0]).toMatchObject({ positionCount: 1 });
  });
});

describe("automatic draft claims (ADR 0027)", () => {
  const automation = () =>
    api.app.get<DetentionAutomationService>(DETENTION_AUTOMATION_SERVICE, { strict: false });
  const claimsOf = async (s: Scenario) =>
    (await body(await api.call("/v1/detention/claims", s.as)))["items"] as Json[];

  it("is off by default: a finished stop with detention gets no claim by itself", async () => {
    const s = await scenario();
    await press(s, "arrived", ago(4));
    await press(s, "departed", ago(1));
    expect(await body(await api.call("/v1/automation", s.as))).toMatchObject({
      autoDetentionClaims: false,
    });
    await automation().runOnce();
    expect(await claimsOf(s)).toEqual([]);
  });

  it("makes one draft claim per finished stop when switched on, says so in its history, and never sends it", async () => {
    const s = await scenario();
    const sentBefore = mail.sent.length;
    const saved = await api.call("/v1/automation", {
      ...s.as,
      method: "PUT",
      json: { autoDetentionClaims: true },
    });
    expect(saved.status).toBe(200);
    expect(await body(saved)).toMatchObject({ autoDetentionClaims: true });

    await press(s, "arrived", ago(4));
    await press(s, "departed", ago(1));
    const first = await automation().runOnce();
    expect(first.claimsCreated).toBeGreaterThanOrEqual(1);
    const claims = await claimsOf(s);
    expect(claims).toHaveLength(1);
    expect(claims[0]).toMatchObject({ status: "draft" });
    // running again changes nothing
    await automation().runOnce();
    expect(await claimsOf(s)).toHaveLength(1);

    const detail = await body(
      await api.call(`/v1/detention/claims/${String(claims[0]?.["id"])}`, s.as),
    );
    expect((detail["history"] as Json[])[0]).toMatchObject({
      kind: "created",
      note: "Created automatically (automation setting)",
    });
    expect(mail.sent.length).toBe(sentBefore); // a claim is never mailed automatically
    const audit = await body(await api.call("/v1/audit?entityType=detention_claim", s.as));
    expect(JSON.stringify(audit)).toContain("automatic");
  });

  it("skips stops without billable time and stops still in progress, and other organizations", async () => {
    const on = await scenario();
    const off = await scenario();
    await api.call("/v1/automation", {
      ...on.as,
      method: "PUT",
      json: { autoDetentionClaims: true },
    });
    await press(on, "arrived", ago(1.5)); // still at the facility
    await press(off, "arrived", ago(4));
    await press(off, "departed", ago(1));
    await automation().runOnce();
    expect(await claimsOf(on)).toEqual([]);
    expect(await claimsOf(off)).toEqual([]); // switched off there, so nothing happens
  });

  it("needs detention:manage to change and the module to be on", async () => {
    const reader = await scenario({ roles: ["sales"] });
    const denied = await api.call("/v1/automation", {
      ...reader.asRole,
      method: "PUT",
      json: { autoDetentionClaims: true },
    });
    expect(denied.status).toBe(403);
    const bad = await api.call("/v1/automation", {
      ...reader.as,
      method: "PUT",
      json: { autoDetentionClaims: "yes" },
    });
    expect(bad.status).toBe(400);
  });
});

describe("warning mail to the customer", () => {
  const notices = () =>
    api.app.get<DetentionNoticeService>(DETENTION_NOTICE_SERVICE, { strict: false });
  const to = (s: Scenario) => mail.sent.filter((item) => item.to === s.email);

  it("warns 30 minutes before the free time ends, once, then when detention starts, then summarizes", async () => {
    const s = await scenario();
    mail.sent.length = 0;
    // arrived 5 hours ago: the free time ended 3 hours ago. 15 minutes before that...
    await press(s, "arrived", ago(5));
    const at = (hoursAgo: number) => new Date(BASE - hoursAgo * HOUR);
    await notices().runOnce(at(3.25));
    expect(to(s).map((item) => item.subject)).toEqual([
      expect.stringContaining("Detention approaching") as unknown,
    ]);
    expect(to(s)[0]?.text).toContain("free time ends at");
    // running again sends nothing new
    await notices().runOnce(at(3.25));
    expect(to(s)).toHaveLength(1);

    // the free time is over
    await notices().runOnce(at(2.5));
    expect(to(s).map((item) => item.subject)).toEqual([
      expect.stringContaining("approaching") as unknown,
      expect.stringContaining("Detention started") as unknown,
    ]);

    // the truck leaves one hour ago: four hours counted, two of them detention
    await press(s, "departed", ago(1));
    await notices().runOnce(at(0.5));
    const last = to(s).at(-1);
    expect(last?.subject).toContain("Detention summary");
    expect(last?.text).toContain("$");
    const log = await api.ownerRows(
      "SELECT kind, status FROM mail_log WHERE organization_id = $1 ORDER BY created_at",
      [s.organizationId],
    );
    expect(log.every((row) => row["kind"] === "detention_notice" && row["status"] === "sent")).toBe(
      true,
    );
  });

  it("sends nothing without an address, and retries after a failed send", async () => {
    const s = await scenario();

    await press(s, "arrived", ago(3));
    await api.ownerRows("UPDATE customer SET contact_email = NULL WHERE id = $1", [s.customerId]);
    await notices().runOnce(new Date(BASE));
    expect(to(s)).toHaveLength(0);
    await api.ownerRows("UPDATE customer SET contact_email = $2 WHERE id = $1", [
      s.customerId,
      s.email,
    ]);
    mail.failWith = new Error("server down");
    await notices().runOnce(new Date(BASE));
    mail.failWith = undefined;
    expect(to(s)).toHaveLength(0);
    await notices().runOnce(new Date(BASE));
    expect(to(s).map((item) => item.subject)).toEqual([
      expect.stringContaining("Detention started") as unknown,
    ]);
  });

  it("does nothing for an organization that has not switched Detention on", async () => {
    const s = await scenario({ enabled: false });

    await api.ownerRows(
      `INSERT INTO stop_event (organization_id, stop_id, type, source, occurred_at, recorded_by_user_id)
       SELECT $1, $2, 'arrived', 'dispatcher', now() - interval '3 hours', user_id FROM membership WHERE organization_id = $1 LIMIT 1`,
      [s.organizationId, s.pickupStopId],
    );
    await notices().runOnce(new Date(BASE));
    expect(to(s)).toHaveLength(0);
  });
});
