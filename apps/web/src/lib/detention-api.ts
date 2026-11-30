import { z } from "zod";
import { apiRequest } from "./api-client";
import { getAuthDeps } from "./deps";
import type { ActiveViewer } from "./viewer";

// What the web app reads from the Loadlane Detention endpoints (ADR 0026).

const resultSchema = z.object({
  status: z.string(),
  arrivedAt: z.string().nullable(),
  departedAt: z.string().nullable(),
  clockStartAt: z.string().nullable(),
  freeTimeEndsAt: z.string().nullable(),
  measuredUntil: z.string().nullable(),
  earlyArrival: z.boolean(),
  lateArrival: z.boolean(),
  waitedMinutes: z.number(),
  detentionMinutes: z.number(),
  billableMinutes: z.number(),
  amountCents: z.number(),
  issues: z.array(z.string()),
});

const facilitySchema = z.object({
  id: z.string(),
  name: z.string(),
  addressLine1: z.string(),
  city: z.string(),
  state: z.string(),
  timezone: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  geofenceRadiusM: z.number().nullable(),
});

const eventSchema = z.object({
  type: z.string(),
  source: z.string(),
  occurredAt: z.string(),
  recordedAt: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  accuracyM: z.number().nullable(),
  note: z.string().nullable(),
});

const boardItemSchema = z.object({
  stopId: z.string(),
  transportId: z.string(),
  reference: z.string(),
  phase: z.enum(["expected", "waiting", "departed"]),
  stopType: z.enum(["pickup", "delivery"]),
  customer: z.object({ id: z.string(), name: z.string() }),
  facility: facilitySchema,
  driverName: z.string().nullable(),
  appointmentStart: z.string(),
  appointmentEnd: z.string(),
  result: resultSchema,
  freeTimeRemainingMinutes: z.number().nullable(),
  rulesSource: z.string(),
  hourlyRateCents: z.number(),
  lastEvent: z.object({ type: z.string(), source: z.string(), occurredAt: z.string() }).nullable(),
  claimId: z.string().nullable(),
});
export type BoardItem = z.infer<typeof boardItemSchema>;

export const automationSchema = z.object({
  autoDetentionClaims: z.boolean(),
  updatedAt: z.string().nullable(),
});

export const transportStopsSchema = z.object({ items: z.array(boardItemSchema) });

export const boardSchema = z.object({ generatedAt: z.string(), items: z.array(boardItemSchema) });

export const kpiSchema = z.object({
  from: z.string(),
  to: z.string(),
  stopsWithDetention: z.number(),
  finishedStops: z.number(),
  detentionHours: z.number(),
  billableCents: z.number(),
  billedCents: z.number(),
  paidCents: z.number(),
  collectionRateBp: z.number().nullable(),
  topFacilities: z.array(
    z.object({
      facilityId: z.string(),
      name: z.string(),
      city: z.string(),
      state: z.string(),
      stops: z.number(),
      averageWaitMinutes: z.number(),
      detentionMinutes: z.number(),
    }),
  ),
  perCustomer: z.array(
    z.object({
      customerId: z.string(),
      name: z.string(),
      stops: z.number(),
      detentionMinutes: z.number(),
      billableCents: z.number(),
      billedCents: z.number(),
      paidCents: z.number(),
    }),
  ),
});
export type Kpis = z.infer<typeof kpiSchema>;

const rulesSchema = z.object({
  freeTimeMinutes: z.number(),
  hourlyRateCents: z.number(),
  billingIncrementMinutes: z.number(),
  rounding: z.string(),
  lateArrivalRule: z.string(),
  appointmentAnchor: z.string(),
});

export const stopDetailSchema = boardItemSchema
  .omit({ phase: true, freeTimeRemainingMinutes: true })
  .extend({
    sequence: z.number(),
    rules: rulesSchema,
    billingEmail: z.string().nullable(),
    events: z.array(eventSchema),
    /** One entry per event, in the same order. */
    evidence: z.array(
      z.object({
        level: z.enum(["strong", "supported", "weak", "manual"]),
        label: z.string(),
        reportDelaySeconds: z.number(),
        reasons: z.array(z.string()),
      }),
    ),
    chain: z.object({
      status: z.enum(["none", "intact", "broken"]),
      sealed: z.number(),
      unsealed: z.number(),
      head: z.string().nullable(),
      problem: z.string().nullable(),
    }),
    vehicle: z.object({ id: z.string(), name: z.string() }).nullable(),
    claim: z.object({ id: z.string(), status: z.string(), amountCents: z.number() }).nullable(),
  });
export type StopDetail = z.infer<typeof stopDetailSchema>;

const claimSummarySchema = z.object({
  id: z.string(),
  status: z.string(),
  customerName: z.string(),
  reference: z.string(),
  facilityName: z.string(),
  billableMinutes: z.number(),
  amountCents: z.number(),
  createdAt: z.string(),
  statusChangedAt: z.string(),
});
export type ClaimSummary = z.infer<typeof claimSummarySchema>;

export const claimListSchema = z.object({ items: z.array(claimSummarySchema) });

export const claimDetailSchema = claimSummarySchema.extend({
  stopId: z.string(),
  hourlyRateCents: z.number(),
  hasPdf: z.boolean(),
  allowedStatuses: z.array(z.string()),
  snapshot: z.looseObject({
    appointment: z.object({ start: z.string(), end: z.string() }),
    facility: facilitySchema,
    rules: rulesSchema,
    rulesSource: z.string(),
    billingEmail: z.string().nullable(),
    result: resultSchema,
    events: z.array(eventSchema),
    driverName: z.string().nullable(),
  }),
  history: z.array(
    z.object({
      kind: z.string(),
      fromStatus: z.string().nullable(),
      toStatus: z.string().nullable(),
      recipient: z.string().nullable(),
      note: z.string().nullable(),
      at: z.string(),
      by: z.string().nullable(),
    }),
  ),
});
export type ClaimDetail = z.infer<typeof claimDetailSchema>;

export const telematicsStatusSchema = z.object({
  provider: z.string(),
  connected: z.boolean(),
  region: z.enum(["us", "eu", "ca"]).nullable(),
  enabled: z.boolean(),
  lastPolledAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
});

export const vehicleListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      provider: z.string(),
      externalId: z.string(),
      archived: z.boolean(),
      positionCount: z.number(),
      lastPositionAt: z.string().nullable(),
    }),
  ),
});

export const termsListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      customerId: z.string(),
      customerName: z.string(),
      locationId: z.string().nullable(),
      locationName: z.string().nullable(),
      freeTimeMinutes: z.number(),
      hourlyRateCents: z.number(),
      billingIncrementMinutes: z.number(),
      rounding: z.string(),
      lateArrivalRule: z.string(),
      appointmentAnchor: z.string(),
      billingEmail: z.string().nullable(),
    }),
  ),
});

export const driverListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      phone: z.string().nullable(),
      archived: z.boolean(),
    }),
  ),
});

export const facilityListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      state: z.string(),
      hasCoordinates: z.boolean(),
      geofenceRadiusM: z.number().nullable(),
      detentionFreeTimeMinutes: z.number().nullable(),
    }),
  ),
});

export const customerOptionsSchema = z.object({
  items: z.array(z.object({ id: z.string(), name: z.string() })),
});

/** Calls the Detention API for a page, as the signed-in person in their active organization. */
export function callDetention<S extends z.ZodType>(viewer: ActiveViewer, path: string, schema: S) {
  return apiRequest({
    apiUrl: getAuthDeps().config.apiUrl,
    accessToken: viewer.accessToken,
    organizationId: viewer.active.id,
    path,
    schema,
  });
}

/** True when Loadlane Detention is switched on for the active organization. */
export function detentionEnabled(viewer: ActiveViewer): boolean {
  return viewer.active.modules.includes("detention");
}
