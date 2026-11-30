import { ForbiddenException } from "@nestjs/common";
import {
  DEFAULT_DETENTION_RULES,
  calculateDetention,
  type DetentionEvent,
  type DetentionResult,
  type DetentionRules,
  type StopEventSource,
  type StopEventType,
} from "@loadlane/shared";
import type pg from "pg";

type Row = Record<string, unknown>;

export const DETENTION_MODULE = "detention";

/** One recorded event of a stop, as stored. */
export interface StoredStopEvent {
  type: StopEventType;
  source: StopEventSource;
  occurredAt: string;
  recordedAt: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  note: string | null;
}

export interface FacilityInfo {
  id: string;
  name: string;
  addressLine1: string;
  city: string;
  state: string;
  timezone: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number | null;
}

/** Where the rules of a stop came from, so a person can see why a rate applies. */
export type RulesSource = "facility" | "customer" | "default";

/** Everything needed to calculate detention for one stop. */
export interface StopContext {
  stopId: string;
  sequence: number;
  type: "pickup" | "delivery";
  appointmentStart: string;
  appointmentEnd: string;
  transport: { id: string; number: number; status: string; driverId: string | null };
  driverName: string | null;
  customer: { id: string; name: string };
  facility: FacilityInfo;
  events: StoredStopEvent[];
  rules: DetentionRules;
  rulesSource: RulesSource;
  billingEmail: string | null;
}

/** Throws unless Loadlane Detention is switched on for the organization of the current transaction. */
export async function assertDetentionEnabled(client: pg.PoolClient): Promise<void> {
  const result = await client.query<{ enabled_modules: string[] }>(
    "SELECT enabled_modules FROM organization WHERE id = current_setting('app.organization_id', true)::uuid",
  );
  if (!result.rows[0]?.enabled_modules.includes(DETENTION_MODULE)) {
    throw new ForbiddenException({
      statusCode: 403,
      code: "module_not_enabled",
      message: "Loadlane Detention is not switched on for this organization.",
    });
  }
}

/**
 * The events the calculation uses. A dispatcher's entry is a correction and wins: for each type the
 * newest dispatcher event counts if there is one, otherwise the first event of that type (ADR 0026).
 */
export function effectiveEvents(events: readonly StoredStopEvent[]): DetentionEvent[] {
  const chosen = new Map<StopEventType, StoredStopEvent>();
  for (const event of events) {
    const current = chosen.get(event.type);
    if (!current) {
      chosen.set(event.type, event);
      continue;
    }
    const currentIsStaff = current.source === "dispatcher";
    const eventIsStaff = event.source === "dispatcher";
    if (eventIsStaff && (!currentIsStaff || event.recordedAt > current.recordedAt)) {
      chosen.set(event.type, event);
    } else if (!eventIsStaff && !currentIsStaff && event.occurredAt < current.occurredAt) {
      chosen.set(event.type, event);
    }
  }
  return [...chosen.values()].map((event) => ({ type: event.type, occurredAt: event.occurredAt }));
}

export function evaluateStop(context: StopContext, now?: Date): DetentionResult {
  return calculateDetention(
    { appointmentStart: context.appointmentStart, appointmentEnd: context.appointmentEnd },
    effectiveEvents(context.events),
    context.rules,
    now,
  );
}

function iso(value: unknown): string {
  return (value as Date).toISOString();
}

/** Loads the contexts of the given stops (those that exist in this organization), in one round of queries. */
export async function loadStopContexts(
  client: pg.PoolClient,
  stopIds: readonly string[],
): Promise<StopContext[]> {
  if (stopIds.length === 0) return [];
  const stops = await client.query<Row>(
    `SELECT s.id AS stop_id, s.sequence, s.type, s.window_start, s.window_end,
            t.id AS transport_id, t.number, t.status, t.driver_id, t.customer_id,
            c.name AS customer_name, c.contact_email AS customer_email,
            d.name AS driver_name,
            l.id AS location_id, l.name AS location_name, l.address_line1, l.city, l.state, l.timezone,
            l.latitude, l.longitude, l.geofence_radius_m, l.detention_free_time_minutes
     FROM stop s
     JOIN transport t ON t.id = s.transport_id
     JOIN customer c ON c.id = t.customer_id
     JOIN location l ON l.id = s.location_id
     LEFT JOIN driver d ON d.id = t.driver_id
     WHERE s.id = ANY($1::uuid[])`,
    [stopIds],
  );
  if (stops.rows.length === 0) return [];
  const events = await client.query<Row>(
    `SELECT stop_id, type, source, occurred_at, recorded_at, latitude, longitude, accuracy_m, note
     FROM stop_event WHERE stop_id = ANY($1::uuid[]) ORDER BY occurred_at, id`,
    [stopIds],
  );
  const customerIds = [...new Set(stops.rows.map((row) => row["customer_id"] as string))];
  const terms = await client.query<Row>(
    `SELECT customer_id, location_id, free_time_minutes, hourly_rate_cents, billing_increment_minutes,
            rounding, late_arrival_rule, appointment_anchor, billing_email
     FROM detention_terms WHERE customer_id = ANY($1::uuid[])`,
    [customerIds],
  );

  const eventsByStop = new Map<string, StoredStopEvent[]>();
  for (const row of events.rows) {
    const list = eventsByStop.get(row["stop_id"] as string) ?? [];
    list.push({
      type: row["type"] as StopEventType,
      source: row["source"] as StopEventSource,
      occurredAt: iso(row["occurred_at"]),
      recordedAt: iso(row["recorded_at"]),
      latitude: (row["latitude"] as number | null) ?? null,
      longitude: (row["longitude"] as number | null) ?? null,
      accuracyM: (row["accuracy_m"] as number | null) ?? null,
      note: (row["note"] as string | null) ?? null,
    });
    eventsByStop.set(row["stop_id"] as string, list);
  }

  return stops.rows.map((row) => {
    const customerId = row["customer_id"] as string;
    const locationId = row["location_id"] as string;
    const facilityFreeTime = (row["detention_free_time_minutes"] as number | null) ?? null;
    const own = terms.rows.filter((term) => term["customer_id"] === customerId);
    const atFacility = own.find((term) => term["location_id"] === locationId);
    const atCustomer = own.find((term) => term["location_id"] === null);
    const chosen = atFacility ?? atCustomer;
    let rules: DetentionRules = { ...DEFAULT_DETENTION_RULES };
    if (chosen) {
      rules = {
        freeTimeMinutes: chosen["free_time_minutes"] as number,
        hourlyRateCents: chosen["hourly_rate_cents"] as number,
        billingIncrementMinutes: chosen["billing_increment_minutes"] as number,
        rounding: chosen["rounding"] as DetentionRules["rounding"],
        lateArrivalRule: chosen["late_arrival_rule"] as DetentionRules["lateArrivalRule"],
        appointmentAnchor: chosen["appointment_anchor"] as DetentionRules["appointmentAnchor"],
      };
    }
    // The free time of the facility applies unless the customer has terms for exactly this facility.
    let rulesSource: RulesSource = atFacility ? "facility" : atCustomer ? "customer" : "default";
    if (!atFacility && facilityFreeTime !== null) {
      rules = { ...rules, freeTimeMinutes: facilityFreeTime };
      rulesSource = "facility";
    }
    return {
      stopId: row["stop_id"] as string,
      sequence: row["sequence"] as number,
      type: row["type"] as "pickup" | "delivery",
      appointmentStart: iso(row["window_start"]),
      appointmentEnd: iso(row["window_end"]),
      transport: {
        id: row["transport_id"] as string,
        number: row["number"] as number,
        status: row["status"] as string,
        driverId: (row["driver_id"] as string | null) ?? null,
      },
      driverName: (row["driver_name"] as string | null) ?? null,
      customer: { id: customerId, name: row["customer_name"] as string },
      facility: {
        id: locationId,
        name: row["location_name"] as string,
        addressLine1: row["address_line1"] as string,
        city: row["city"] as string,
        state: row["state"] as string,
        timezone: row["timezone"] as string,
        latitude: (row["latitude"] as number | null) ?? null,
        longitude: (row["longitude"] as number | null) ?? null,
        geofenceRadiusM: (row["geofence_radius_m"] as number | null) ?? null,
      },
      events: eventsByStop.get(row["stop_id"] as string) ?? [],
      rules,
      rulesSource,
      billingEmail:
        ((chosen?.["billing_email"] as string | null) ??
          (row["customer_email"] as string | null)) ||
        null,
    };
  });
}

export function transportReference(number: number): string {
  return `LL-${String(number).padStart(6, "0")}`;
}
