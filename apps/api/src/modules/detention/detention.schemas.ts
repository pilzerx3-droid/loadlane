import {
  APPOINTMENT_ANCHORS,
  BILLING_INCREMENTS,
  CLAIM_STATUSES,
  DETENTION_ROUNDINGS,
  LATE_ARRIVAL_RULES,
  STOP_EVENT_TYPES,
} from "@loadlane/shared";
import { z } from "zod";
import { optionalText } from "../../platform/directory-http.ts";

/** Responses are documented loosely: the web app validates what it reads. */
export const looseResponse = z.looseObject({});

const dateTime = z.iso.datetime({ offset: true });

export const eventBodySchema = z.strictObject({
  type: z.enum(STOP_EVENT_TYPES),
  occurredAt: dateTime.describe("When it happened (ISO 8601 with offset)"),
  note: optionalText(500),
});

export const driverBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  phone: optionalText(40),
});

export const driverPatchSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  phone: optionalText(40),
  archived: z.boolean().optional(),
});

export const termsBodySchema = z.strictObject({
  customerId: z.uuid(),
  locationId: z.uuid().nullable().optional().describe("Empty: the customer's default terms"),
  freeTimeMinutes: z.number().int().min(0).max(1440),
  hourlyRateCents: z.number().int().min(0).max(1_000_000).describe("US cents per hour"),
  billingIncrementMinutes: z
    .number()
    .int()
    .refine((value) => (BILLING_INCREMENTS as readonly number[]).includes(value), {
      message: `must be one of ${BILLING_INCREMENTS.join(", ")}`,
    }),
  rounding: z.enum(DETENTION_ROUNDINGS),
  lateArrivalRule: z.enum(LATE_ARRIVAL_RULES),
  appointmentAnchor: z.enum(APPOINTMENT_ANCHORS),
  billingEmail: z.email().max(254).nullable().optional(),
});

export const facilityPatchSchema = z.strictObject({
  geofenceRadiusM: z.number().int().min(30).max(5000).nullable().optional(),
  detentionFreeTimeMinutes: z.number().int().min(0).max(1440).nullable().optional(),
});

export const kpiQuerySchema = z.object({
  from: dateTime.optional().describe("Start of the period (default: 30 days ago)"),
  to: dateTime.optional().describe("End of the period, exclusive (default: now)"),
});

export const claimCreateSchema = z.strictObject({ stopId: z.uuid() });

export const claimListQuerySchema = z.object({
  status: z.enum(CLAIM_STATUSES).optional(),
});

export const claimStatusSchema = z.strictObject({
  status: z.enum(CLAIM_STATUSES),
  note: optionalText(500),
});

export const claimSendSchema = z.strictObject({
  recipient: z.email().max(254).optional().describe("Defaults to the customer's billing address"),
});

export const driverEventBodySchema = z.strictObject({
  stopId: z.uuid(),
  type: z.enum(STOP_EVENT_TYPES),
  source: z.enum(["driver", "geofence"]),
  occurredAt: dateTime.describe("When the device saw it"),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  accuracyM: z.number().min(0).max(100_000).nullable().optional(),
});
