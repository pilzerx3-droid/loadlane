// Detention: the time a truck waits at a facility beyond the free time (ADR 0026).
//
// The one definition of the rules. It is a pure function: no clock, no database, no time zone
// database. All times are absolute instants (UTC); the time zone of a facility only matters when a
// person's local appointment time is turned into an instant, which happens before this code.
//
// Rules, as given by the product owner:
// - The clock starts at the LATER of the appointment time and the actual arrival.
//   Early arrival: the clock starts at the appointment. Late arrival (after the end of the
//   appointment window): either the claim is forfeited, or the clock starts at arrival (per customer).
// - The free time (default 2 hours) is counted from the start of the clock.
// - The clock stops at departure. Without a departure there is no final amount; a caller can ask for
//   the amount so far by passing `now`.
// - The billable time is the time beyond the free time, rounded to billing increments.
// - Money is whole cents; the rate is cents per hour.

export const DETENTION_ENGINE_VERSION = 1;

export const STOP_EVENT_TYPES = [
  "arrived",
  "checked_in",
  "docked",
  "loaded_unloaded",
  "departed",
] as const;
export type StopEventType = (typeof STOP_EVENT_TYPES)[number];

export const STOP_EVENT_LABELS: Record<StopEventType, string> = {
  arrived: "Arrived",
  checked_in: "Checked in",
  docked: "Docked",
  loaded_unloaded: "Loaded / unloaded",
  departed: "Departed",
};

export const STOP_EVENT_SOURCES = ["geofence", "driver", "dispatcher"] as const;
export type StopEventSource = (typeof STOP_EVENT_SOURCES)[number];

export const LATE_ARRIVAL_RULES = ["clock_from_arrival", "forfeit"] as const;
export type LateArrivalRule = (typeof LATE_ARRIVAL_RULES)[number];

export const APPOINTMENT_ANCHORS = ["window_start", "window_end"] as const;
export type AppointmentAnchor = (typeof APPOINTMENT_ANCHORS)[number];

export const DETENTION_ROUNDINGS = ["up", "down", "nearest"] as const;
export type DetentionRounding = (typeof DETENTION_ROUNDINGS)[number];

/** Billing increments in minutes that are accepted. */
export const BILLING_INCREMENTS = [1, 5, 10, 15, 30, 60] as const;

export interface DetentionRules {
  /** Minutes without charge, counted from the start of the clock. */
  freeTimeMinutes: number;
  /** US cents per hour. */
  hourlyRateCents: number;
  billingIncrementMinutes: number;
  rounding: DetentionRounding;
  lateArrivalRule: LateArrivalRule;
  /** Which end of the appointment window the clock waits for when a truck is early. */
  appointmentAnchor: AppointmentAnchor;
}

/** The defaults of the product: 2 hours free, 75 USD per hour, 15-minute steps rounded up. */
export const DEFAULT_DETENTION_RULES: DetentionRules = {
  freeTimeMinutes: 120,
  hourlyRateCents: 7500,
  billingIncrementMinutes: 15,
  rounding: "up",
  lateArrivalRule: "clock_from_arrival",
  appointmentAnchor: "window_start",
};

export interface DetentionStop {
  /** Start of the appointment window. For a fixed appointment, start and end are equal. */
  appointmentStart: Date | string;
  appointmentEnd: Date | string;
}

export interface DetentionEvent {
  type: StopEventType;
  occurredAt: Date | string;
}

export type DetentionStatus =
  /** No arrival was recorded: there is nothing to calculate. */
  | "no_arrival"
  /** The truck arrived late and the customer's rule says the claim is forfeited. */
  | "forfeited"
  /** Arrived, not departed, and no `now` was given: no amount yet. */
  | "open"
  /** Arrived, not departed, calculated up to `now`. The amount may still grow. */
  | "in_progress"
  /** Arrived and departed: the final result. */
  | "completed";

export interface DetentionResult {
  engineVersion: number;
  status: DetentionStatus;
  /** First recorded arrival, ISO UTC, or null. */
  arrivedAt: string | null;
  departedAt: string | null;
  /** Where the clock starts, or null when it never does. */
  clockStartAt: string | null;
  /** The end of the free time, or null. */
  freeTimeEndsAt: string | null;
  /** The end of the measured time (departure, or `now` while in progress), or null. */
  measuredUntil: string | null;
  earlyArrival: boolean;
  lateArrival: boolean;
  /** Minutes from the start of the clock to the end of the measured time, unrounded. */
  waitedMinutes: number;
  /** Minutes beyond the free time, unrounded. */
  detentionMinutes: number;
  /** Detention rounded to the billing increment. */
  billableMinutes: number;
  amountCents: number;
  /** Problems with the recorded events that a person should look at. */
  issues: DetentionIssue[];
}

export type DetentionIssue = "departure_before_arrival" | "departure_before_clock_start";

export class DetentionRuleError extends RangeError {}

function instant(value: Date | string, label: string): number {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(time)) throw new DetentionRuleError(`${label} is not a valid time`);
  return time;
}

function iso(time: number): string {
  return new Date(time).toISOString();
}

export function validateDetentionRules(rules: DetentionRules): void {
  const whole = (value: number) => Number.isInteger(value);
  if (!whole(rules.freeTimeMinutes) || rules.freeTimeMinutes < 0 || rules.freeTimeMinutes > 1440)
    throw new DetentionRuleError("free time must be a whole number of minutes from 0 to 1440");
  if (!whole(rules.hourlyRateCents) || rules.hourlyRateCents < 0)
    throw new DetentionRuleError("the hourly rate must be a whole number of cents, 0 or more");
  if (!(BILLING_INCREMENTS as readonly number[]).includes(rules.billingIncrementMinutes))
    throw new DetentionRuleError(
      `the billing increment must be one of ${BILLING_INCREMENTS.join(", ")} minutes`,
    );
  if (!DETENTION_ROUNDINGS.includes(rules.rounding))
    throw new DetentionRuleError("unknown rounding");
  if (!LATE_ARRIVAL_RULES.includes(rules.lateArrivalRule))
    throw new DetentionRuleError("unknown late arrival rule");
  if (!APPOINTMENT_ANCHORS.includes(rules.appointmentAnchor))
    throw new DetentionRuleError("unknown appointment anchor");
}

/** The first recorded time of an event type, or undefined. Events are append-only, so the first one stands. */
function firstOf(events: readonly DetentionEvent[], type: StopEventType): number | undefined {
  let best: number | undefined;
  for (const event of events) {
    if (event.type !== type) continue;
    const time = instant(event.occurredAt, `the ${type} time`);
    if (best === undefined || time < best) best = time;
  }
  return best;
}

const MINUTE_MS = 60_000;

function roundToIncrement(minutes: number, increment: number, rounding: DetentionRounding): number {
  if (minutes <= 0) return 0;
  const units = minutes / increment;
  // Work with a tiny tolerance so that 15.000000001 minutes does not become a second increment.
  const rounded =
    rounding === "up"
      ? Math.ceil(units - 1e-9)
      : rounding === "down"
        ? Math.floor(units + 1e-9)
        : Math.round(units);
  return rounded * increment;
}

/**
 * Calculates detention for ONE stop. `events` may contain any number of events of any type; the
 * first arrival and the first departure are used. Pass `now` to get the amount so far for a truck that
 * has not left yet; without it such a stop is `open` with no amount.
 */
export function calculateDetention(
  stop: DetentionStop,
  events: readonly DetentionEvent[],
  rules: DetentionRules,
  now?: Date | string,
): DetentionResult {
  validateDetentionRules(rules);
  const windowStart = instant(stop.appointmentStart, "the appointment start");
  const windowEnd = instant(stop.appointmentEnd, "the appointment end");
  if (windowEnd < windowStart)
    throw new DetentionRuleError("the appointment cannot end before it starts");
  const anchor = rules.appointmentAnchor === "window_start" ? windowStart : windowEnd;

  const arrived = firstOf(events, "arrived");
  const departed = firstOf(events, "departed");

  const base: DetentionResult = {
    engineVersion: DETENTION_ENGINE_VERSION,
    status: "no_arrival",
    arrivedAt: arrived === undefined ? null : iso(arrived),
    departedAt: departed === undefined ? null : iso(departed),
    clockStartAt: null,
    freeTimeEndsAt: null,
    measuredUntil: null,
    earlyArrival: false,
    lateArrival: false,
    waitedMinutes: 0,
    detentionMinutes: 0,
    billableMinutes: 0,
    amountCents: 0,
    issues: [],
  };
  if (arrived === undefined) return base;

  // Late means after the END of the window: inside the window the truck is on time.
  const late = arrived > windowEnd;
  const early = arrived < anchor;
  base.lateArrival = late;
  base.earlyArrival = early;
  if (late && rules.lateArrivalRule === "forfeit") return { ...base, status: "forfeited" };

  const clockStart = Math.max(anchor, arrived);
  base.clockStartAt = iso(clockStart);
  base.freeTimeEndsAt = iso(clockStart + rules.freeTimeMinutes * MINUTE_MS);

  if (departed !== undefined && departed < arrived) base.issues.push("departure_before_arrival");
  else if (departed !== undefined && departed < clockStart)
    base.issues.push("departure_before_clock_start");

  let end: number;
  let status: DetentionStatus;
  if (departed !== undefined) {
    end = departed;
    status = "completed";
  } else if (now !== undefined) {
    end = instant(now, "now");
    status = "in_progress";
  } else {
    return { ...base, status: "open" };
  }
  base.measuredUntil = iso(end);

  const waitedMs = Math.max(0, end - clockStart);
  const waitedMinutes = waitedMs / MINUTE_MS;
  const detentionMinutes = Math.max(0, waitedMinutes - rules.freeTimeMinutes);
  const billableMinutes = roundToIncrement(
    detentionMinutes,
    rules.billingIncrementMinutes,
    rules.rounding,
  );
  // Whole cents, half a cent rounds up. The rate is per hour.
  const amountCents = Math.round((billableMinutes * rules.hourlyRateCents) / 60);
  return { ...base, status, waitedMinutes, detentionMinutes, billableMinutes, amountCents };
}

export interface LoadDetention {
  stops: DetentionResult[];
  billableMinutes: number;
  amountCents: number;
  /** True when every stop is completed or forfeited. A stop that has not been reached is not final. */
  final: boolean;
}

/** Detention of a load with several stops: each stop is calculated on its own and the amounts add up. */
export function calculateLoadDetention(
  stops: readonly {
    stop: DetentionStop;
    events: readonly DetentionEvent[];
    rules: DetentionRules;
  }[],
  now?: Date | string,
): LoadDetention {
  const results = stops.map((item) => calculateDetention(item.stop, item.events, item.rules, now));
  return {
    stops: results,
    billableMinutes: results.reduce((sum, item) => sum + item.billableMinutes, 0),
    amountCents: results.reduce((sum, item) => sum + item.amountCents, 0),
    final: results.every((item) => item.status === "completed" || item.status === "forfeited"),
  };
}
