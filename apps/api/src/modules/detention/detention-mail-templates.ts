// Plain-text mail of Loadlane Detention (ADR 0026). Pure functions. The wording states facts: times,
// the free time and the rate that applies. It does not argue about what is owed.
import { formatInZone, formatUsd } from "@loadlane/shared";

export interface DetentionMailContent {
  subject: string;
  text: string;
}

interface Facts {
  senderName: string;
  customerName: string;
  reference: string;
  facilityName: string;
  facilityCity: string;
  facilityState: string;
  timeZone: string;
  arrivedAt: string;
  freeTimeEndsAt: string;
  freeTimeMinutes: number;
  hourlyRateCents: number;
}

function hoursAndMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

function place(facts: Facts): string {
  return `${facts.facilityName} in ${facts.facilityCity}, ${facts.facilityState}`;
}

function terms(facts: Facts): string {
  return `${hoursAndMinutes(facts.freeTimeMinutes)} free, then ${formatUsd(facts.hourlyRateCents)} per hour`;
}

/** 30 minutes before the free time ends. */
export function detentionApproachingMail(facts: Facts): DetentionMailContent {
  return {
    subject: `Detention approaching: ${facts.reference} at ${facts.facilityName}`,
    text: [
      `Hello ${facts.customerName},`,
      "",
      `Our truck for load ${facts.reference} arrived at ${place(facts)} at ${formatInZone(facts.arrivedAt, facts.timeZone)} and is still waiting.`,
      `The free time ends at ${formatInZone(facts.freeTimeEndsAt, facts.timeZone)}. After that detention is recorded (${terms(facts)}).`,
      "",
      "If the truck can be loaded or unloaded before then, no detention arises.",
      "",
      "Kind regards",
      facts.senderName,
    ].join("\n"),
  };
}

/** The free time is over and the truck is still there. */
export function detentionStartedMail(facts: Facts): DetentionMailContent {
  return {
    subject: `Detention started: ${facts.reference} at ${facts.facilityName}`,
    text: [
      `Hello ${facts.customerName},`,
      "",
      `Our truck for load ${facts.reference} arrived at ${place(facts)} at ${formatInZone(facts.arrivedAt, facts.timeZone)}.`,
      `The free time ended at ${formatInZone(facts.freeTimeEndsAt, facts.timeZone)} and the truck is still waiting. Detention is now being recorded (${terms(facts)}).`,
      "",
      "We will send a summary when the truck leaves.",
      "",
      "Kind regards",
      facts.senderName,
    ].join("\n"),
  };
}

/** After departure, when there was detention. */
export function detentionSummaryMail(
  facts: Facts & {
    departedAt: string;
    waitedMinutes: number;
    billableMinutes: number;
    amountCents: number;
  },
): DetentionMailContent {
  return {
    subject: `Detention summary: ${facts.reference} at ${facts.facilityName}`,
    text: [
      `Hello ${facts.customerName},`,
      "",
      `Our truck for load ${facts.reference} left ${place(facts)} at ${formatInZone(facts.departedAt, facts.timeZone)}.`,
      `Arrived: ${formatInZone(facts.arrivedAt, facts.timeZone)}. Time counted: ${hoursAndMinutes(facts.waitedMinutes)}. Terms: ${terms(facts)}.`,
      `Detention: ${hoursAndMinutes(facts.billableMinutes)}, ${formatUsd(facts.amountCents)}.`,
      "",
      "A claim with the full record of times will follow.",
      "",
      "Kind regards",
      facts.senderName,
    ].join("\n"),
  };
}

/** The claim itself, with the PDF attached. */
export function detentionClaimMail(input: {
  senderName: string;
  customerName: string;
  reference: string;
  facilityName: string;
  amountCents: number;
}): DetentionMailContent {
  return {
    subject: `Detention claim for load ${input.reference} at ${input.facilityName}`,
    text: [
      `Hello ${input.customerName},`,
      "",
      `Please find attached our detention claim for load ${input.reference} at ${input.facilityName}: ${formatUsd(input.amountCents)}.`,
      "It lists the recorded times, how the time was counted and the terms used.",
      "",
      "If something does not match your records, please reply to this e-mail with the details.",
      "",
      "Kind regards",
      input.senderName,
    ].join("\n"),
  };
}
