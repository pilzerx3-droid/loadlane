import type pg from "pg";
import { DirectoryRepository } from "../platform/directory-repository.ts";
import { CalculationService } from "../modules/freight-calculator/calculation-service.ts";
import { QuoteService } from "../modules/quotes-offers/quote-service.ts";
import { SpotService } from "../modules/spot-freight/spot-service.ts";
import { TransportService } from "../modules/transport-orders/transport-service.ts";
import type { TransportStatus } from "@loadlane/shared";

// MOCK: everything this file creates is sample data for demonstrations. Every name starts with
// "[Demo]" so it can never be mistaken for real business data. It creates no driver positions, no
// estimated arrivals and no integration results: those only exist when real sources send them.

/** A mix of equipment and modes so the demo shows the freight codes (ADR 0025). */
const DEMO_FREIGHT_CODES = ["DVTX02", "ITIL02", "TKOH02", "ICCA03"] as const;

export const DEMO_PREFIX = "[Demo] ";

export interface DemoTarget {
  organizationId: string;
  userId: string;
}

export interface DemoSummary {
  customers: number;
  carriers: number;
  locations: number;
  transports: number;
  calculations: number;
  quotes: number;
  tenders: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The statuses a transport walks through to reach a target status, in order. */
const PATHS: Readonly<Record<string, readonly TransportStatus[]>> = {
  created: [],
  planned: ["planned"],
  assigned: ["planned", "assigned"],
  confirmed: ["planned", "assigned", "confirmed"],
  loading: ["planned", "assigned", "confirmed", "loading"],
  in_transit: ["planned", "assigned", "confirmed", "loading", "in_transit"],
  completed: [
    "planned",
    "assigned",
    "confirmed",
    "loading",
    "in_transit",
    "at_destination",
    "unloading",
    "delivered",
    "completed",
  ],
  cancelled: ["cancelled"],
};

const LOCATIONS = [
  {
    key: "chi",
    name: "Chicago distribution center",
    city: "Chicago",
    state: "IL",
    zip: "60607",
    tz: "America/Chicago",
  },
  {
    key: "dal",
    name: "Dallas cross dock",
    city: "Dallas",
    state: "TX",
    zip: "75207",
    tz: "America/Chicago",
  },
  {
    key: "atl",
    name: "Atlanta warehouse",
    city: "Atlanta",
    state: "GA",
    zip: "30318",
    tz: "America/New_York",
  },
  {
    key: "lax",
    name: "Los Angeles port yard",
    city: "Los Angeles",
    state: "CA",
    zip: "90021",
    tz: "America/Los_Angeles",
  },
  {
    key: "den",
    name: "Denver plant",
    city: "Denver",
    state: "CO",
    zip: "80216",
    tz: "America/Denver",
  },
  {
    key: "col",
    name: "Columbus retail DC",
    city: "Columbus",
    state: "OH",
    zip: "43215",
    tz: "America/New_York",
  },
] as const;

type LocationKey = (typeof LOCATIONS)[number]["key"];

/** Fills one organization with labeled sample data. Never run it against production data. */
export async function seedDemo(pool: pg.Pool, target: DemoTarget): Promise<DemoSummary> {
  const context = { organizationId: target.organizationId, userId: target.userId };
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
  const transports = new TransportService(pool);
  const calculations = new CalculationService(pool);
  const quotes = new QuoteService(pool);
  const spot = new SpotService(pool);

  const existing = await customers.list(context, {
    limit: 1,
    offset: 0,
    q: DEMO_PREFIX,
    includeArchived: true,
  });
  if (existing.total > 0) throw new Error("This organization already has demo data.");

  const note = "Sample data for demonstrations. Not a real business partner.";
  const customerNames = ["Northwind Foods", "Summit Building Supply", "Harbor Electronics"];
  const customerIds: string[] = [];
  for (const name of customerNames) {
    const row = await customers.create(context, {
      name: `${DEMO_PREFIX}${name}`,
      contactName: "Demo Contact",
      notes: note,
    });
    customerIds.push(row.id);
  }
  const carrierNames = ["Prairie Freight", "Blue Ridge Haulers", "Lone Star Logistics"];
  const carrierIds: string[] = [];
  for (const name of carrierNames) {
    const row = await carriers.create(context, {
      name: `${DEMO_PREFIX}${name}`,
      contactName: "Demo Dispatcher",
      notes: note,
    });
    carrierIds.push(row.id);
  }
  const locationIds = new Map<LocationKey, string>();
  for (const place of LOCATIONS) {
    const row = await locations.create(context, {
      name: `${DEMO_PREFIX}${place.name}`,
      addressLine1: "100 Demo Dock Road",
      city: place.city,
      state: place.state,
      postalCode: place.zip,
      timezone: place.tz,
      notes: note,
    });
    locationIds.set(place.key, row.id);
  }
  const customer = (index: number): string => customerIds[index % customerIds.length] ?? "";
  const carrier = (index: number): string => carrierIds[index % carrierIds.length] ?? "";
  const place = (key: LocationKey): string => locationIds.get(key) ?? "";

  const now = Date.now();
  const stops = (from: LocationKey, to: LocationKey, pickupInHours: number, driveHours: number) => {
    const pickup = now + pickupInHours * HOUR;
    const delivery = pickup + driveHours * HOUR;
    return [
      {
        type: "pickup" as const,
        locationId: place(from),
        windowStart: new Date(pickup).toISOString(),
        windowEnd: new Date(pickup + 2 * HOUR).toISOString(),
      },
      {
        type: "delivery" as const,
        locationId: place(to),
        windowStart: new Date(delivery).toISOString(),
        windowEnd: new Date(delivery + 3 * HOUR).toISOString(),
      },
    ];
  };

  const plan: {
    from: LocationKey;
    to: LocationKey;
    pickupInHours: number;
    driveHours: number;
    target: keyof typeof PATHS;
    withCarrier: boolean;
    weightLb: number;
    pieces: number;
  }[] = [
    {
      from: "chi",
      to: "dal",
      pickupInHours: 30,
      driveHours: 14,
      target: "created",
      withCarrier: false,
      weightLb: 38000,
      pieces: 22,
    },
    {
      from: "atl",
      to: "col",
      pickupInHours: 20,
      driveHours: 9,
      target: "planned",
      withCarrier: false,
      weightLb: 24000,
      pieces: 14,
    },
    {
      from: "den",
      to: "lax",
      pickupInHours: 12,
      driveHours: 17,
      target: "assigned",
      withCarrier: true,
      weightLb: 41500,
      pieces: 26,
    },
    {
      from: "dal",
      to: "atl",
      pickupInHours: 8,
      driveHours: 12,
      target: "confirmed",
      withCarrier: true,
      weightLb: 33000,
      pieces: 18,
    },
    {
      from: "col",
      to: "chi",
      pickupInHours: -1,
      driveHours: 6,
      target: "loading",
      withCarrier: true,
      weightLb: 28500,
      pieces: 20,
    },
    {
      from: "lax",
      to: "den",
      pickupInHours: -10,
      driveHours: 17,
      target: "in_transit",
      withCarrier: true,
      weightLb: 40200,
      pieces: 24,
    },
    {
      from: "chi",
      to: "atl",
      pickupInHours: -80,
      driveHours: 14,
      target: "completed",
      withCarrier: true,
      weightLb: 36000,
      pieces: 21,
    },
    {
      from: "atl",
      to: "dal",
      pickupInHours: -120,
      driveHours: 13,
      target: "completed",
      withCarrier: true,
      weightLb: 22000,
      pieces: 12,
    },
    {
      from: "den",
      to: "chi",
      pickupInHours: -50,
      driveHours: 15,
      target: "cancelled",
      withCarrier: false,
      weightLb: 30000,
      pieces: 16,
    },
    {
      from: "col",
      to: "dal",
      pickupInHours: 40,
      driveHours: 15,
      target: "planned",
      withCarrier: false,
      weightLb: 35000,
      pieces: 19,
    },
    {
      from: "lax",
      to: "chi",
      pickupInHours: 50,
      driveHours: 30,
      target: "planned",
      withCarrier: false,
      weightLb: 42000,
      pieces: 28,
    },
  ];
  const transportIds: string[] = [];
  let index = 0;
  for (const item of plan) {
    const created = await transports.create(context, {
      customerId: customer(index),
      carrierId: item.withCarrier ? carrier(index) : null,
      customerReference: `DEMO-${String(index + 1).padStart(3, "0")}`,
      weightLb: item.weightLb,
      pieces: item.pieces,
      notes: `${DEMO_PREFIX}sample transport`,
      freightCode: DEMO_FREIGHT_CODES[index % DEMO_FREIGHT_CODES.length] ?? null,
      stops: stops(item.from, item.to, item.pickupInHours, item.driveHours),
    });
    transportIds.push(created.id);
    for (const status of PATHS[item.target] ?? []) {
      await transports.changeStatus(context, created.id, status, null);
    }
    index += 1;
  }

  // Calculations and quotes: money in cents, rates in basis points, one pricing mode each.
  const lane = (name: string, customerIndex: number, miles: number, rateCents: number) =>
    calculations.create(context, {
      name: `${DEMO_PREFIX}${name}`,
      customerId: customer(customerIndex),
      lines: [
        {
          kind: "mileage",
          label: "Linehaul",
          rateCents,
          quantityThousandths: miles * 1000,
          unit: "mi",
        },
        { kind: "fuel_surcharge", label: "Fuel surcharge", amountCents: Math.round(miles * 31) },
        { kind: "loading", label: "Dock handling", amountCents: 7500 },
      ],
      pricing: { mode: "margin", rateBp: 1500 },
    });
  const calcOne = await lane("Chicago to Dallas, 53 ft dry van", 0, 925, 215);
  const calcTwo = await lane("Atlanta to Columbus, 53 ft dry van", 1, 570, 230);
  const calcThree = await calculations.create(context, {
    name: `${DEMO_PREFIX}Denver to Los Angeles, markup variant`,
    customerId: customer(2),
    lines: [
      {
        kind: "mileage",
        label: "Linehaul",
        rateCents: 205,
        quantityThousandths: 1015_000,
        unit: "mi",
      },
      { kind: "toll", label: "Tolls", amountCents: 6200 },
    ],
    pricing: { mode: "markup", rateBp: 1800 },
  });
  const validUntil = new Date(now + 14 * DAY).toISOString().slice(0, 10);
  const quoteDraft = await quotes.create(context, { calculationId: calcOne.id, validUntil });
  const quoteSent = await quotes.create(context, { calculationId: calcTwo.id, validUntil });
  await quotes.changeStatus(context, quoteSent.id, "sent");
  const quoteAccepted = await quotes.create(context, { calculationId: calcThree.id, validUntil });
  await quotes.changeStatus(context, quoteAccepted.id, "sent");
  await quotes.changeStatus(context, quoteAccepted.id, "accepted");
  const quoteRejected = await quotes.create(context, { calculationId: calcTwo.id, validUntil });
  await quotes.changeStatus(context, quoteRejected.id, "sent");
  await quotes.changeStatus(context, quoteRejected.id, "rejected");
  void quoteDraft;

  // Spot freight: one offer collecting bids, one already awarded by a person.
  const deadline = new Date(now + 2 * DAY).toISOString();
  const openTransport = transportIds[9] ?? "";
  const awardedTransport = transportIds[10] ?? "";
  const open = await spot.create(context, {
    transportId: openTransport,
    responseDeadline: deadline,
    targetPriceCents: 285000,
    carrierIds,
    newCarriers: [],
    notes: `${DEMO_PREFIX}open offer`,
  });
  await spot.enterBid(context, open.id, carrier(0), 301500, "Demo bid");
  await spot.enterBid(context, open.id, carrier(1), 289000, "Demo bid");
  const second = await spot.create(context, {
    transportId: awardedTransport,
    responseDeadline: deadline,
    targetPriceCents: 520000,
    carrierIds: [carrier(0), carrier(2)],
    newCarriers: [],
    notes: `${DEMO_PREFIX}awarded offer`,
  });
  await spot.enterBid(context, second.id, carrier(0), 545000, "Demo bid");
  const afterBids = await spot.enterBid(context, second.id, carrier(2), 531000, "Demo bid");
  const winning = afterBids.bids.find(
    (bid) => bid.carrier.id === carrier(2) && bid.status === "submitted",
  );
  if (winning) await spot.award(context, second.id, winning.id, "Demo: person chose this bid");

  return {
    customers: customerIds.length,
    carriers: carrierIds.length,
    locations: LOCATIONS.length,
    transports: transportIds.length,
    calculations: 3,
    quotes: 4,
    tenders: 2,
  };
}
