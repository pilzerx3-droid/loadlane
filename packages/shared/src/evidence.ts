// How well a recorded stop event is backed up (ADR 0028). Pure functions, no side effects.
//
// Honest limit: a phone can be made to report a false position or a false clock, and a browser cannot
// prove otherwise. So nothing here claims proof. It grades the evidence from what the SERVER saw (when a
// report arrived, which positions arrived around it) and says plainly why. A claim shows the grade next
// to every time, so the customer can judge it, and a weak or manual time is never dressed up as strong.

import { distanceMeters, geofenceState, type Geofence } from "./geo.ts";

export type EvidenceLevel = "strong" | "supported" | "weak" | "manual";

export const EVIDENCE_LABELS: Record<EvidenceLevel, string> = {
  strong: "Strong",
  supported: "Supported",
  weak: "Weak",
  manual: "Manual entry",
};

/** A report counts as prompt when the server received it this soon after the time it states. */
export const PROMPT_REPORT_MS = 2 * 60_000;
/** Later than this, the stated time rests on the device's word alone. */
export const LATE_REPORT_MS = 10 * 60_000;
/** A position with an accuracy circle wider than this proves little about a facility. */
export const USABLE_ACCURACY_M = 200;
/** A trail point is trusted when its device clock and the server's clock agree this closely. */
export const TRAIL_CLOCK_AGREEMENT_MS = 2 * 60_000;
/** A truck unit's feed passes through other systems and may arrive a little later. */
export const TELEMATICS_CLOCK_AGREEMENT_MS = 15 * 60_000;
/** How close in time a trail point must be to the event to back it up. */
export const TRAIL_WINDOW_MS = 10 * 60_000;
/** Faster than this between two positions is not a truck (about 150 mph). */
export const IMPOSSIBLE_SPEED_MS = 67;

export interface EvidenceEvent {
  type: string;
  source: "geofence" | "driver" | "dispatcher";
  occurredAt: string;
  recordedAt: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
}

/** A position the server received (not made up later): device time and server time are both known. */
export interface TrailPoint {
  /** Where the reading came from. Default: the driver's phone. */
  origin?: "driver_phone" | "carrier_telematics";
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  recordedAt: string;
  receivedAt: string;
}

export interface EvidenceAssessment {
  level: EvidenceLevel;
  /** Seconds between the time the event states and the time the server stored it. */
  reportDelaySeconds: number;
  /** Plain sentences, the good and the bad, for the person and for the claim. */
  reasons: string[];
}

const ms = (iso: string): number => new Date(iso).getTime();

/** Positions the server can rely on for timing: the device clock and the server clock agree. */
export function trustedTrail(trail: readonly TrailPoint[]): TrailPoint[] {
  return trail.filter(
    (point) =>
      Math.abs(ms(point.receivedAt) - ms(point.recordedAt)) <=
      (point.origin === "carrier_telematics"
        ? TELEMATICS_CLOCK_AGREEMENT_MS
        : TRAIL_CLOCK_AGREEMENT_MS),
  );
}

/** True when two consecutive positions imply a speed no truck can drive. */
export function trailHasImpossibleJump(trail: readonly TrailPoint[]): boolean {
  const sorted = [...trail].sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt));
  for (let i = 1; i < sorted.length; i++) {
    const previous = sorted[i - 1];
    const next = sorted[i];
    if (!previous || !next) continue;
    const seconds = (ms(next.receivedAt) - ms(previous.receivedAt)) / 1000;
    if (seconds <= 0) continue;
    const meters = distanceMeters(previous, next);
    const slack = (previous.accuracyM ?? 0) + (next.accuracyM ?? 0);
    if (Math.max(0, meters - slack) / seconds > IMPOSSIBLE_SPEED_MS) return true;
  }
  return false;
}

function minutes(milliseconds: number): number {
  return Math.round(milliseconds / 60_000);
}

export function assessEvidence(
  event: EvidenceEvent,
  facility: Geofence | null,
  trail: readonly TrailPoint[],
): EvidenceAssessment {
  const delayMs = Math.max(0, ms(event.recordedAt) - ms(event.occurredAt));
  const reportDelaySeconds = Math.round(delayMs / 1000);
  if (event.source === "dispatcher") {
    return {
      level: "manual",
      reportDelaySeconds,
      reasons: ["Entered by a dispatcher. No device confirmed the time or the place."],
    };
  }

  const good: string[] = [];
  const bad: string[] = [];
  const expected = event.type === "departed" ? "outside" : "inside";

  if (delayMs <= PROMPT_REPORT_MS) {
    good.push("Reported to the server right when it happened.");
  } else if (delayMs <= LATE_REPORT_MS) {
    good.push(`Reported ${minutes(delayMs)} min after the stated time.`);
  } else {
    bad.push(
      `Reported ${minutes(delayMs)} min after the stated time, so the time rests on the device clock.`,
    );
  }

  let ownPositionConsistent = false;
  if (event.latitude === null || event.longitude === null) {
    bad.push("No position came with this report.");
  } else if (!facility) {
    bad.push("The facility has no map circle, so the position cannot be checked.");
  } else {
    const state = geofenceState(
      facility,
      { latitude: event.latitude, longitude: event.longitude },
      event.accuracyM,
    );
    const accurate = event.accuracyM === null || event.accuracyM <= USABLE_ACCURACY_M;
    if (state === expected && accurate) {
      ownPositionConsistent = true;
      good.push(
        expected === "inside"
          ? "The reported position is inside the facility's circle."
          : "The reported position is outside the facility's circle.",
      );
    } else if (state === expected) {
      bad.push("The position fits, but its accuracy is too coarse to prove much.");
    } else if (state === "unclear") {
      bad.push("The position is too close to the circle's edge to tell.");
    } else {
      bad.push(
        expected === "inside"
          ? "The reported position is OUTSIDE the facility's circle."
          : "The reported position is INSIDE the facility's circle.",
      );
    }
  }

  // Positions the server received around the event, independent of the button the driver pressed.
  let corroborated = false;
  if (facility) {
    const eventTime = ms(event.occurredAt);
    const near = trustedTrail(trail).filter(
      (point) => Math.abs(ms(point.recordedAt) - eventTime) <= TRAIL_WINDOW_MS,
    );
    if (near.length > 0) {
      const matching = near.filter(
        (point) => geofenceState(facility, point, point.accuracyM) === expected,
      );
      const fromTruck = (list: readonly TrailPoint[]) =>
        list.filter((point) => point.origin === "carrier_telematics").length;
      if (matching.length > 0) {
        corroborated = true;
        good.push(
          `${matching.length} separate position report(s) received around that time agree.`,
        );
        if (fromTruck(matching) > 0) {
          good.push(
            `${fromTruck(matching)} of them come from the truck's own unit, supplied by the carrier's system.`,
          );
        }
      } else {
        bad.push("Positions received around that time do NOT agree with this event.");
        if (fromTruck(near) > 0) {
          bad.push("This includes readings from the truck's own unit.");
        }
      }
    } else {
      bad.push("No position reports from around that time back it up.");
    }
    if (trailHasImpossibleJump(trail)) {
      bad.push("The position trail contains a jump no truck can drive. Treat positions with care.");
    }
  }

  const impossible = facility ? trailHasImpossibleJump(trail) : false;
  let level: EvidenceLevel;
  if (delayMs <= PROMPT_REPORT_MS && ownPositionConsistent && corroborated && !impossible) {
    level = "strong";
  } else if (
    delayMs <= LATE_REPORT_MS &&
    (ownPositionConsistent || corroborated) &&
    !bad.some(
      (reason) =>
        reason.includes("OUTSIDE") || reason.includes("INSIDE") || reason.includes("do NOT agree"),
    )
  ) {
    level = "supported";
  } else {
    level = "weak";
  }
  return { level, reportDelaySeconds, reasons: [...good, ...bad] };
}
