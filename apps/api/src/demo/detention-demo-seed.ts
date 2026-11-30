import { withTenant } from "@loadlane/db";
import type { StopEventType } from "@loadlane/shared";
import type pg from "pg";
import { appendStopEvent } from "../modules/detention/evidence-chain.ts";
import { DetentionService } from "../modules/detention/detention-service.ts";
import { TransportService } from "../modules/transport-orders/transport-service.ts";
import { DirectoryRepository } from "../platform/directory-repository.ts";
import type { TermsInput } from "../modules/detention/detention-service.ts";

// MOCK: sample data for demonstrations of Loadlane Detention (ADR 0026). Every name starts with
// "[Demo]". The events are entered as dispatcher entries with the note "Demo data": nothing here
// pretends to come from a driver's phone or a geofence. Coordinates are city centers, not real
// facilities. No e-mail is sent: the billing addresses use example.com.

export const DETENTION_DEMO_PREFIX = "[Demo] ";

export interface DetentionDemoSummary {
  customers: number;
  facilities: number;
  drivers: number;
  transports: number;
  claims: number;
}

const HOUR = 3_600_000;

const CUSTOMERS: { name: string; email: string; terms: Omit<TermsInput, "customerId"> }[] = [
  {
    name: "Prairie Logistics",
    email: "ap@prairie-logistics.example.com",
    terms: {
      freeTimeMinutes: 120,
      hourlyRateCents: 7500,
      billingIncrementMinutes: 15,
      rounding: "up",
      lateArrivalRule: "clock_from_arrival",
      appointmentAnchor: "window_start",
      billingEmail: "ap@prairie-logistics.example.com",
    },
  },
  {
    name: "Keystone Brokerage",
    email: "billing@keystone-brokerage.example.com",
    terms: {
      freeTimeMinutes: 120,
      hourlyRateCents: 8500,
      billingIncrementMinutes: 30,
      rounding: "up",
      lateArrivalRule: "forfeit",
      appointmentAnchor: "window_start",
      billingEmail: "billing@keystone-brokerage.example.com",
    },
  },
  {
    name: "Lakeshore Foods",
    email: "freight-ap@lakeshore-foods.example.com",
    terms: {
      freeTimeMinutes: 90,
      hourlyRateCents: 7000,
      billingIncrementMinutes: 15,
      rounding: "nearest",
      lateArrivalRule: "clock_from_arrival",
      appointmentAnchor: "window_end",
      billingEmail: "freight-ap@lakeshore-foods.example.com",
    },
  },
];

const FACILITIES = [
  {
    key: "dal",
    name: "Dallas cross dock",
    city: "Dallas",
    state: "TX",
    zip: "75207",
    tz: "America/Chicago",
    lat: 32.7767,
    lng: -96.797,
    radius: 250,
  },
  {
    key: "atl",
    name: "Atlanta warehouse",
    city: "Atlanta",
    state: "GA",
    zip: "30318",
    tz: "America/New_York",
    lat: 33.749,
    lng: -84.388,
    radius: 300,
  },
  {
    key: "den",
    name: "Denver plant",
    city: "Denver",
    state: "CO",
    zip: "80216",
    tz: "America/Denver",
    lat: 39.7392,
    lng: -104.9903,
    radius: 200,
  },
  {
    key: "phx",
    name: "Phoenix fulfillment center",
    city: "Phoenix",
    state: "AZ",
    zip: "85009",
    tz: "America/Phoenix",
    lat: 33.4484,
    lng: -112.074,
    radius: 350,
  },
  {
    key: "chi",
    name: "Chicago distribution center",
    city: "Chicago",
    state: "IL",
    zip: "60607",
    tz: "America/Chicago",
    lat: 41.8781,
    lng: -87.6298,
    radius: 250,
  },
  {
    key: "lax",
    name: "Los Angeles port yard",
    city: "Los Angeles",
    state: "CA",
    zip: "90021",
    tz: "America/Los_Angeles",
    lat: 34.0522,
    lng: -118.2437,
    radius: 400,
  },
] as const;

type FacilityKey = (typeof FACILITIES)[number]["key"];

const DRIVERS = [
  { name: "Dana Whitfield", phone: "555-0142" },
  { name: "Marcus Tate", phone: "555-0177" },
  { name: "Lena Ruiz", phone: "555-0119" },
  { name: "Omar Siddiq", phone: "555-0163" },
];

interface Scenario {
  customer: number;
  facility: FacilityKey;
  driver: number;
  /** Hours before now that the appointment was (negative: still ahead). */
  appointment: number;
  /** Hours before now of arrival and departure; leave out what has not happened. */
  arrived?: number;
  docked?: number;
  departed?: number;
  /** Claim to make once the truck has left, and the status to move it to. */
  claim?: "draft" | "sent" | "approved" | "disputed" | "paid" | "written_off";
}

// What the sample shows: trucks waiting inside the free time, close to its end and in detention; one
// still to come; finished stops with and without detention; one early, one late (forfeited); claims
// in every status.
const SCENARIOS: Scenario[] = [
  { customer: 0, facility: "dal", driver: 0, appointment: 1.2, arrived: 1.0 },
  { customer: 0, facility: "atl", driver: 1, appointment: 1.75, arrived: 1.6 },
  { customer: 0, facility: "dal", driver: 2, appointment: 4.2, arrived: 3.7, docked: 1.5 },
  { customer: 2, facility: "chi", driver: 3, appointment: -3 },
  {
    customer: 0,
    facility: "dal",
    driver: 0,
    appointment: 30,
    arrived: 29.8,
    docked: 26,
    departed: 24.4,
    claim: "paid",
  },
  {
    customer: 0,
    facility: "atl",
    driver: 1,
    appointment: 28,
    arrived: 27.9,
    departed: 23.4,
    claim: "sent",
  },
  {
    customer: 2,
    facility: "chi",
    driver: 2,
    appointment: 52,
    arrived: 51.5,
    departed: 47.2,
    claim: "disputed",
  },
  { customer: 0, facility: "phx", driver: 3, appointment: 9, arrived: 8.8, departed: 5.2 },
  {
    customer: 2,
    facility: "den",
    driver: 1,
    appointment: 76,
    arrived: 79,
    departed: 72.3,
    claim: "approved",
  },
  {
    customer: 1,
    facility: "lax",
    driver: 3,
    appointment: 56,
    arrived: 54.5,
    departed: 49,
    claim: undefined,
  },
  { customer: 0, facility: "den", driver: 0, appointment: 100, arrived: 99.9, departed: 98.7 },
  {
    customer: 1,
    facility: "dal",
    driver: 2,
    appointment: 120,
    arrived: 120.1,
    departed: 113.5,
    claim: "paid",
  },
  {
    customer: 0,
    facility: "chi",
    driver: 1,
    appointment: 200,
    arrived: 199.8,
    departed: 194.8,
    claim: "paid",
  },
  {
    customer: 2,
    facility: "atl",
    driver: 3,
    appointment: 260,
    arrived: 259,
    departed: 254.5,
    claim: "written_off",
  },
];

/** Fills one organization with labeled Detention sample data. Never run it against production data. */
export async function seedDetentionDemo(
  pool: pg.Pool,
  target: { organizationId: string; userId: string },
): Promise<DetentionDemoSummary> {
  const context = { organizationId: target.organizationId, userId: target.userId };
  const detention = new DetentionService(pool);
  const transports = new TransportService(pool);
  const customers = new DirectoryRepository(pool, {
    table: "customer",
    fields: ["name", "contactName", "contactEmail", "contactPhone", "notes"],
    searchFields: ["name"],
  });
  const carriers = new DirectoryRepository(pool, {
    table: "carrier",
    fields: [
      "name",
      "mcNumber",
      "dotNumber",
      "contactName",
      "contactEmail",
      "contactPhone",
      "notes",
    ],
    searchFields: ["name"],
  });
  const locations = new DirectoryRepository(pool, {
    table: "location",
    fields: [
      "name",
      "addressLine1",
      "addressLine2",
      "city",
      "state",
      "postalCode",
      "timezone",
      "notes",
    ],
    readOnlyFields: ["country", "latitude", "longitude", "geocodedAt", "geocodeSource"],
    searchFields: ["name"],
  });

  const existing = await customers.list(context, {
    q: `${DETENTION_DEMO_PREFIX}${CUSTOMERS[0]?.name ?? ""}`,
    limit: 1,
    offset: 0,
    includeArchived: true,
  });
  if (existing.total > 0) throw new Error("This organization already has Detention demo data.");

  const note = "Sample data for demonstrations. Not a real business partner.";
  const customerIds: string[] = [];
  for (const customer of CUSTOMERS) {
    const row = await customers.create(context, {
      name: `${DETENTION_DEMO_PREFIX}${customer.name}`,
      contactName: "Demo Billing",
      contactEmail: customer.email,
      notes: note,
    });
    customerIds.push(row.id);
    await detention.putTerms(context, { customerId: row.id, ...customer.terms });
  }
  const carrier = await carriers.create(context, {
    name: `${DETENTION_DEMO_PREFIX}Ridgeline Carrier`,
    contactName: "Demo Dispatcher",
    notes: note,
  });
  const facilityIds = new Map<FacilityKey, string>();
  for (const facility of FACILITIES) {
    const row = await locations.create(context, {
      name: `${DETENTION_DEMO_PREFIX}${facility.name}`,
      addressLine1: "100 Demo Dock Road",
      city: facility.city,
      state: facility.state,
      postalCode: facility.zip,
      timezone: facility.tz,
      notes: "Sample coordinates: the center of the city, not a real facility.",
    });
    facilityIds.set(facility.key, row.id);
    await withTenant(pool, context, ({ client }) =>
      client.query(
        `UPDATE location SET latitude = $2, longitude = $3, geocoded_at = now(), geocode_source = 'manual',
                geofence_radius_m = $4 WHERE id = $1`,
        [row.id, facility.lat, facility.lng, facility.radius],
      ),
    );
  }
  const driverIds: string[] = [];
  for (const driver of DRIVERS) {
    const row = await detention.createDriver(context, {
      name: `${DETENTION_DEMO_PREFIX}${driver.name}`,
      phone: driver.phone,
    });
    driverIds.push(row.id);
  }

  const now = Date.now();
  const ago = (hours: number) => new Date(now - hours * HOUR);
  let claims = 0;
  for (const [index, scenario] of SCENARIOS.entries()) {
    const place = facilityIds.get(scenario.facility) ?? "";
    const stop = (type: "pickup" | "delivery", startHoursAgo: number) => ({
      type,
      locationId: place,
      windowStart: ago(startHoursAgo).toISOString(),
      windowEnd: ago(startHoursAgo).toISOString(),
    });
    const created = await transports.create(context, {
      customerId: customerIds[scenario.customer] ?? "",
      carrierId: carrier.id,
      driverId: driverIds[scenario.driver] ?? null,
      customerReference: `DEMO-DET-${String(index + 1).padStart(3, "0")}`,
      notes: `${DETENTION_DEMO_PREFIX}detention sample`,
      stops: [stop("pickup", scenario.appointment), stop("delivery", scenario.appointment - 6)],
    });
    for (const status of ["planned", "assigned", "confirmed"] as const) {
      await transports.changeStatus(context, created.id, status, null);
    }
    const pickup = created.stops[0];
    if (!pickup) continue;
    const events: [string, number | undefined][] = [
      ["arrived", scenario.arrived],
      ["docked", scenario.docked],
      ["departed", scenario.departed],
    ];
    await withTenant(pool, context, async ({ client }) => {
      for (const [type, hours] of events) {
        if (hours === undefined) continue;
        await appendStopEvent(client, {
          organizationId: context.organizationId,
          stopId: pickup.id,
          type: type as StopEventType,
          source: "dispatcher",
          occurredAt: ago(hours),
          latitude: null,
          longitude: null,
          accuracyM: null,
          driverLinkId: null,
          recordedByUserId: context.userId,
          note: "Demo data",
        });
      }
    });
    if (scenario.claim && scenario.departed !== undefined) {
      const claim = await detention.createClaim(context, pickup.id);
      claims += 1;
      const path: Record<string, string[]> = {
        draft: [],
        sent: ["sent"],
        approved: ["sent", "approved"],
        disputed: ["sent", "disputed"],
        paid: ["sent", "paid"],
        written_off: ["written_off"],
      };
      for (const next of path[scenario.claim] ?? []) {
        await detention.setClaimStatus(context, claim.id, next as "sent", "Demo data");
      }
    }
  }
  return {
    customers: CUSTOMERS.length,
    facilities: FACILITIES.length,
    drivers: DRIVERS.length,
    transports: SCENARIOS.length,
    claims,
  };
}
