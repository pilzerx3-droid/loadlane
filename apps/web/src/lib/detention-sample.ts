import {
  DEFAULT_DETENTION_RULES,
  calculateDetention,
  type DetentionRules,
  type StopEventType,
} from "@loadlane/shared";
import type { BoardItem, Kpis } from "./detention-api";

// SAMPLE DATA for the Detention landing page. Invented companies and loads; nothing here belongs to a
// real organization. The numbers are computed by the same engine the product uses, from fixed times.

/** The moment the sample screen shows. */
export const SAMPLE_NOW = new Date("2026-12-01T19:10:00.000Z");

interface SampleStop {
  id: string;
  reference: string;
  customer: string;
  facility: string;
  city: string;
  state: string;
  timezone: string;
  type: "pickup" | "delivery";
  driver: string;
  appointment: string;
  events: { type: StopEventType; occurredAt: string }[];
  rules?: Partial<DetentionRules>;
}

const at = (time: string) => `2026-12-01T${time}:00.000Z`;

const STOPS: SampleStop[] = [
  {
    id: "sample-1",
    reference: "LL-000412",
    customer: "Redwood Foods",
    facility: "Redwood DC",
    city: "Dallas",
    state: "TX",
    timezone: "America/Chicago",
    type: "pickup",
    driver: "Dana W.",
    appointment: at("14:00"),
    events: [
      { type: "arrived", occurredAt: at("14:20") },
      { type: "docked", occurredAt: at("16:45") },
    ],
  },
  {
    id: "sample-2",
    reference: "LL-000415",
    customer: "Summit Building Supply",
    facility: "Summit Yard 3",
    city: "Atlanta",
    state: "GA",
    timezone: "America/New_York",
    type: "delivery",
    driver: "Marcus T.",
    appointment: at("15:00"),
    events: [{ type: "arrived", occurredAt: at("17:15") }],
  },
  {
    id: "sample-3",
    reference: "LL-000417",
    customer: "Harbor Electronics",
    facility: "Harbor Fulfillment",
    city: "Phoenix",
    state: "AZ",
    timezone: "America/Phoenix",
    type: "pickup",
    driver: "Lena R.",
    appointment: at("18:00"),
    events: [{ type: "arrived", occurredAt: at("18:05") }],
  },
  {
    id: "sample-4",
    reference: "LL-000419",
    customer: "Northwind Foods",
    facility: "Northwind Cold Storage",
    city: "Chicago",
    state: "IL",
    timezone: "America/Chicago",
    type: "delivery",
    driver: "Omar S.",
    appointment: at("21:00"),
    events: [],
  },
  {
    id: "sample-5",
    reference: "LL-000408",
    customer: "Redwood Foods",
    facility: "Redwood DC",
    city: "Dallas",
    state: "TX",
    timezone: "America/Chicago",
    type: "delivery",
    driver: "Dana W.",
    appointment: at("11:00"),
    events: [
      { type: "arrived", occurredAt: at("10:40") },
      { type: "departed", occurredAt: at("15:35") },
    ],
  },
  {
    id: "sample-6",
    reference: "LL-000405",
    customer: "Summit Building Supply",
    facility: "Summit Yard 3",
    city: "Atlanta",
    state: "GA",
    timezone: "America/New_York",
    type: "pickup",
    driver: "Marcus T.",
    appointment: at("12:00"),
    events: [
      { type: "arrived", occurredAt: at("12:10") },
      { type: "departed", occurredAt: at("13:50") },
    ],
  },
];

function toItem(stop: SampleStop): BoardItem {
  const rules: DetentionRules = { ...DEFAULT_DETENTION_RULES, ...stop.rules };
  const result = calculateDetention(
    { appointmentStart: stop.appointment, appointmentEnd: stop.appointment },
    stop.events,
    rules,
    SAMPLE_NOW,
  );
  const phase = result.departedAt ? "departed" : result.arrivedAt ? "waiting" : "expected";
  const last = stop.events.at(-1);
  return {
    stopId: stop.id,
    transportId: stop.id,
    reference: stop.reference,
    phase,
    stopType: stop.type,
    customer: { id: stop.customer, name: stop.customer },
    facility: {
      id: stop.facility,
      name: stop.facility,
      addressLine1: "",
      city: stop.city,
      state: stop.state,
      timezone: stop.timezone,
      latitude: null,
      longitude: null,
      geofenceRadiusM: null,
    },
    driverName: stop.driver,
    appointmentStart: stop.appointment,
    appointmentEnd: stop.appointment,
    result,
    freeTimeRemainingMinutes:
      phase === "waiting" && result.freeTimeEndsAt
        ? Math.round(
            ((new Date(result.freeTimeEndsAt).getTime() - SAMPLE_NOW.getTime()) / 60_000) * 10,
          ) / 10
        : null,
    rulesSource: "customer",
    hourlyRateCents: rules.hourlyRateCents,
    lastEvent: last ? { type: last.type, source: "driver", occurredAt: last.occurredAt } : null,
    claimId: null,
  };
}

export const SAMPLE_BOARD: BoardItem[] = STOPS.map(toItem);

const finished = SAMPLE_BOARD.filter((item) => item.result.status === "completed");

export const SAMPLE_KPIS: Kpis = {
  from: "2026-11-01T00:00:00.000Z",
  to: "2026-12-01T19:10:00.000Z",
  stopsWithDetention: 23,
  finishedStops: 61,
  detentionHours: 41.5,
  billableCents: 311_250,
  billedCents: 262_500,
  paidCents: 168_750,
  collectionRateBp: 6429,
  topFacilities: [
    {
      facilityId: "a",
      name: "Redwood DC",
      city: "Dallas",
      state: "TX",
      stops: 14,
      averageWaitMinutes: 236,
      detentionMinutes: 1305,
    },
    {
      facilityId: "b",
      name: "Summit Yard 3",
      city: "Atlanta",
      state: "GA",
      stops: 9,
      averageWaitMinutes: 171,
      detentionMinutes: 640,
    },
    {
      facilityId: "c",
      name: "Harbor Fulfillment",
      city: "Phoenix",
      state: "AZ",
      stops: 11,
      averageWaitMinutes: 118,
      detentionMinutes: 95,
    },
  ],
  perCustomer: [
    {
      customerId: "r",
      name: "Redwood Foods",
      stops: 17,
      detentionMinutes: 1500,
      billableCents: 187_500,
      billedCents: 150_000,
      paidCents: 112_500,
    },
    {
      customerId: "s",
      name: "Summit Building Supply",
      stops: 12,
      detentionMinutes: 690,
      billableCents: 86_250,
      billedCents: 75_000,
      paidCents: 37_500,
    },
    {
      customerId: "h",
      name: "Harbor Electronics",
      stops: 8,
      detentionMinutes: 300,
      billableCents: 37_500,
      billedCents: 37_500,
      paidCents: 18_750,
    },
  ],
};

/** How many of the sample stops are finished, for the page text. */
export const SAMPLE_FINISHED = finished.length;
