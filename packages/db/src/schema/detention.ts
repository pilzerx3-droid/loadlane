import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { appUser } from "./app-user.ts";
import { createdAtColumn, idColumn, updatedAtColumn } from "./columns.ts";
import { customer, location } from "./directory.ts";
import { driverLink } from "./driver-link.ts";
import { stop } from "./transport.ts";

// Loadlane Detention (ADR 0026). Values of the text columns mirror packages/shared/src/detention.ts;
// the CHECK constraints below repeat them so the database rejects anything else.

/**
 * What a customer has agreed to pay for waiting, and how it is counted. One row per customer is the
 * default; a row with a location overrides it for that facility.
 */
export const detentionTerms = pgTable(
  "detention_terms",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    /** Null: the customer's default. Set: the terms of this facility only. */
    locationId: uuid("location_id"),
    freeTimeMinutes: integer("free_time_minutes").notNull().default(120),
    /** US cents per hour. */
    hourlyRateCents: integer("hourly_rate_cents").notNull().default(7500),
    billingIncrementMinutes: integer("billing_increment_minutes").notNull().default(15),
    rounding: text("rounding").notNull().default("up"),
    lateArrivalRule: text("late_arrival_rule").notNull().default("clock_from_arrival"),
    appointmentAnchor: text("appointment_anchor").notNull().default("window_start"),
    /** Where detention claims and warnings for this customer are mailed. */
    billingEmail: text("billing_email"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("detention_terms_id_org_key").on(t.id, t.organizationId),
    uniqueIndex("detention_terms_customer_default_key")
      .on(t.organizationId, t.customerId)
      .where(sql`${t.locationId} IS NULL`),
    uniqueIndex("detention_terms_customer_location_key")
      .on(t.organizationId, t.customerId, t.locationId)
      .where(sql`${t.locationId} IS NOT NULL`),
    foreignKey({
      name: "detention_terms_customer_org_fk",
      columns: [t.customerId, t.organizationId],
      foreignColumns: [customer.id, customer.organizationId],
    }),
    foreignKey({
      name: "detention_terms_location_org_fk",
      columns: [t.locationId, t.organizationId],
      foreignColumns: [location.id, location.organizationId],
    }),
    check("detention_terms_free_time", sql`${t.freeTimeMinutes} BETWEEN 0 AND 1440`),
    check("detention_terms_rate", sql`${t.hourlyRateCents} BETWEEN 0 AND 1000000`),
    check("detention_terms_increment", sql`${t.billingIncrementMinutes} IN (1, 5, 10, 15, 30, 60)`),
    check("detention_terms_rounding", sql`${t.rounding} IN ('up', 'down', 'nearest')`),
    check(
      "detention_terms_late_rule",
      sql`${t.lateArrivalRule} IN ('clock_from_arrival', 'forfeit')`,
    ),
    check("detention_terms_anchor", sql`${t.appointmentAnchor} IN ('window_start', 'window_end')`),
    check(
      "detention_terms_billing_email",
      sql`${t.billingEmail} IS NULL OR (char_length(${t.billingEmail}) BETWEEN 3 AND 254 AND ${t.billingEmail} LIKE '%@%')`,
    ),
  ],
);

/**
 * What happened at a stop: the truck arrived, checked in, docked, was loaded or unloaded, departed.
 * Append only. `occurredAt` is the time the event is about (the device's clock for driver and geofence
 * events); `recordedAt` is when the server stored it. Both are kept so the difference stays visible.
 */
export const stopEvent = pgTable(
  "stop_event",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    stopId: uuid("stop_id").notNull(),
    type: text("type").notNull(),
    source: text("source").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "date" }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    /** GPS accuracy in meters, when the event carries a position. */
    accuracyM: real("accuracy_m"),
    /** Driver and geofence events come through a driver link; dispatcher events from a person. */
    driverLinkId: uuid("driver_link_id"),
    recordedByUserId: uuid("recorded_by_user_id").references(() => appUser.id),
    note: text("note"),
    /**
     * Tamper evidence (ADR 0028): SHA-256 over this event's content and the previous event's hash of the
     * same stop. Changing or removing any stored event breaks every hash after it. Null on events made
     * before the chain existed.
     */
    eventHash: text("event_hash"),
    previousHash: text("previous_hash"),
  },
  (t) => [
    foreignKey({
      name: "stop_event_stop_org_fk",
      columns: [t.stopId, t.organizationId],
      foreignColumns: [stop.id, stop.organizationId],
    }),
    foreignKey({
      name: "stop_event_driver_link_org_fk",
      columns: [t.driverLinkId, t.organizationId],
      foreignColumns: [driverLink.id, driverLink.organizationId],
    }),
    check(
      "stop_event_type",
      sql`${t.type} IN ('arrived', 'checked_in', 'docked', 'loaded_unloaded', 'departed')`,
    ),
    check("stop_event_source", sql`${t.source} IN ('geofence', 'driver', 'dispatcher')`),
    check(
      "stop_event_actor",
      sql`(${t.source} = 'dispatcher' AND ${t.recordedByUserId} IS NOT NULL)
        OR (${t.source} <> 'dispatcher' AND ${t.driverLinkId} IS NOT NULL)`,
    ),
    check(
      "stop_event_position",
      sql`(${t.latitude} IS NULL) = (${t.longitude} IS NULL)
        AND (${t.latitude} IS NULL OR (${t.latitude} BETWEEN -90 AND 90 AND ${t.longitude} BETWEEN -180 AND 180))
        AND (${t.accuracyM} IS NULL OR ${t.accuracyM} >= 0)`,
    ),
    check("stop_event_note", sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`),
    check(
      "stop_event_hash_format",
      sql`(${t.eventHash} IS NULL OR ${t.eventHash} ~ '^[0-9a-f]{64}$')
        AND (${t.previousHash} IS NULL OR ${t.previousHash} ~ '^[0-9a-f]{64}$')`,
    ),
    index("stop_event_stop_idx").on(t.organizationId, t.stopId, t.occurredAt),
  ],
);

/**
 * A claim for waiting time at one stop. The amounts and the snapshot (events used, terms, engine
 * version and result) never change after the claim is made; only the status and the PDF reference do.
 */
export const detentionClaim = pgTable(
  "detention_claim",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    stopId: uuid("stop_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    status: text("status").notNull().default("draft"),
    engineVersion: integer("engine_version").notNull(),
    billableMinutes: integer("billable_minutes").notNull(),
    hourlyRateCents: integer("hourly_rate_cents").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    /** The inputs and the result of the calculation, as they were when the claim was made. */
    snapshot: jsonb("snapshot").notNull(),
    pdfStorageKey: text("pdf_storage_key"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("detention_claim_id_org_key").on(t.id, t.organizationId),
    // One live claim per stop. A written-off claim does not block a new one.
    uniqueIndex("detention_claim_stop_live_key")
      .on(t.organizationId, t.stopId)
      .where(sql`${t.status} <> 'written_off'`),
    foreignKey({
      name: "detention_claim_stop_org_fk",
      columns: [t.stopId, t.organizationId],
      foreignColumns: [stop.id, stop.organizationId],
    }),
    foreignKey({
      name: "detention_claim_customer_org_fk",
      columns: [t.customerId, t.organizationId],
      foreignColumns: [customer.id, customer.organizationId],
    }),
    check(
      "detention_claim_status",
      sql`${t.status} IN ('draft', 'sent', 'approved', 'disputed', 'paid', 'written_off')`,
    ),
    check(
      "detention_claim_amounts",
      sql`${t.billableMinutes} >= 0 AND ${t.hourlyRateCents} >= 0 AND ${t.amountCents} >= 0`,
    ),
    index("detention_claim_org_status_idx").on(t.organizationId, t.status),
  ],
);

/** What happened to a claim: created, status changes, PDF made, mail sent or failed. Append only. */
export const detentionClaimEvent = pgTable(
  "detention_claim_event",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    claimId: uuid("claim_id").notNull(),
    kind: text("kind").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    recipient: text("recipient"),
    actorUserId: uuid("actor_user_id").references(() => appUser.id),
    note: text("note"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      name: "detention_claim_event_claim_org_fk",
      columns: [t.claimId, t.organizationId],
      foreignColumns: [detentionClaim.id, detentionClaim.organizationId],
    }),
    check(
      "detention_claim_event_kind",
      sql`${t.kind} IN ('created', 'status_changed', 'pdf_generated', 'email_sent', 'email_failed')`,
    ),
    check("detention_claim_event_note", sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`),
    index("detention_claim_event_claim_idx").on(t.organizationId, t.claimId, t.createdAt),
  ],
);

/**
 * Which warning mail was already sent for which stop, so each one goes out once (approaching, started,
 * summary). Append only.
 */
export const detentionNoticeSent = pgTable(
  "detention_notice_sent",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    stopId: uuid("stop_id").notNull(),
    kind: text("kind").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("detention_notice_sent_stop_kind_key").on(t.stopId, t.kind),
    foreignKey({
      name: "detention_notice_sent_stop_org_fk",
      columns: [t.stopId, t.organizationId],
      foreignColumns: [stop.id, stop.organizationId],
    }),
    check("detention_notice_sent_kind", sql`${t.kind} IN ('approaching', 'started', 'summary')`),
  ],
);
