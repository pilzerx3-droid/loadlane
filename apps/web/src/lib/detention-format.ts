import { STOP_EVENT_LABELS, formatInZone, formatUsd, type StopEventType } from "@loadlane/shared";

/** 135 becomes "2 h 15 min"; 45 becomes "45 min". */
export function formatMinutes(minutes: number): string {
  const whole = Math.round(Math.abs(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  const text = hours === 0 ? `${rest} min` : rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  return minutes < 0 ? `-${text}` : text;
}

export function eventLabel(type: string): string {
  return STOP_EVENT_LABELS[type as StopEventType] ?? type;
}

export const SOURCE_LABELS: Record<string, string> = {
  geofence: "Detected by position",
  driver: "Driver tapped",
  dispatcher: "Dispatcher",
};

export const PHASE_LABELS = {
  waiting: "Waiting",
  expected: "Expected",
  departed: "Left",
} as const;

export const CLAIM_BADGES: Record<string, "neutral" | "warning" | "positive" | "danger"> = {
  draft: "neutral",
  sent: "warning",
  approved: "positive",
  disputed: "danger",
  paid: "positive",
  written_off: "neutral",
};

export const ROUNDING_LABELS: Record<string, string> = {
  up: "Round up",
  down: "Round down",
  nearest: "Round to nearest",
};

export const LATE_RULE_LABELS: Record<string, string> = {
  clock_from_arrival: "Clock starts at arrival",
  forfeit: "Claim is forfeited",
};

export const ANCHOR_LABELS: Record<string, string> = {
  window_start: "Start of the appointment window",
  window_end: "End of the appointment window",
};

export const RULE_SOURCE_LABELS: Record<string, string> = {
  facility: "Facility terms",
  customer: "Customer terms",
  default: "Default terms (not set for this customer)",
};

export { formatInZone, formatUsd };

/** Basis points as a percent with one decimal: 8333 becomes "83.3%". */
export function percentOf(bp: number | null): string {
  return bp === null ? "n/a" : `${(bp / 100).toFixed(1)}%`;
}
