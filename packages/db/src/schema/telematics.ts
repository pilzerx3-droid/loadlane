import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { apiKey } from "./integration.ts";
import { appUser } from "./app-user.ts";
import { createdAtColumn, idColumn } from "./columns.ts";
import { organization } from "./organization.ts";
import { transport } from "./transport.ts";

// Positions from a unit in the truck (ADR 0029). Provider-neutral: a vehicle is named by the provider's
// own id; Loadlane never invents a position and never fills gaps.

/** A truck as another system knows it (for example a telematics provider's vehicle id). */
export const telematicsVehicle = pgTable(
  "telematics_vehicle",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    /** What a person calls the truck, for example "Truck 114". */
    name: text("name").notNull(),
    /** Short lowercase name of the source system, for example "samsara" or "carrier-middleware". */
    provider: text("provider").notNull(),
    /** The vehicle id in that system. */
    externalId: text("external_id").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAtColumn(),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    unique("telematics_vehicle_id_org_key").on(t.id, t.organizationId),
    unique("telematics_vehicle_external_key").on(t.organizationId, t.provider, t.externalId),
    foreignKey({
      name: "telematics_vehicle_organization_fk",
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    check("telematics_vehicle_name", sql`char_length(${t.name}) BETWEEN 1 AND 80`),
    check("telematics_vehicle_provider", sql`${t.provider} ~ '^[a-z0-9][a-z0-9_-]{0,39}$'`),
    check("telematics_vehicle_external", sql`char_length(${t.externalId}) BETWEEN 1 AND 120`),
  ],
);

/**
 * A telematics provider account that Loadlane reads directly (ADR 0029, stage 2). The token is stored
 * encrypted and never shown again. `cursor` is where the provider's feed stopped, so nothing is read twice.
 */
export const telematicsConnection = pgTable(
  "telematics_connection",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    provider: text("provider").notNull(),
    region: text("region").notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    cursor: text("cursor"),
    enabled: boolean("enabled").notNull().default(true),
    lastPolledAt: timestamp("last_polled_at", { withTimezone: true, mode: "date" }),
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true, mode: "date" }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => appUser.id),
    createdAt: createdAtColumn(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("telematics_connection_id_org_key").on(t.id, t.organizationId),
    unique("telematics_connection_provider_key").on(t.organizationId, t.provider),
    foreignKey({
      name: "telematics_connection_organization_fk",
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    check("telematics_connection_provider", sql`${t.provider} IN ('samsara')`),
    check("telematics_connection_region", sql`${t.region} IN ('us', 'eu', 'ca')`),
    check(
      "telematics_connection_error",
      sql`${t.lastError} IS NULL OR char_length(${t.lastError}) <= 300`,
    ),
  ],
);

/** Which truck carries a transport. One row per transport; changing it is allowed and audited. */
export const transportVehicle = pgTable(
  "transport_vehicle",
  {
    transportId: uuid("transport_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    vehicleId: uuid("vehicle_id").notNull(),
    assignedByUserId: uuid("assigned_by_user_id")
      .notNull()
      .references(() => appUser.id),
    assignedAt: timestamp("assigned_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "transport_vehicle_transport_org_fk",
      columns: [t.transportId, t.organizationId],
      foreignColumns: [transport.id, transport.organizationId],
    }),
    foreignKey({
      name: "transport_vehicle_vehicle_org_fk",
      columns: [t.vehicleId, t.organizationId],
      foreignColumns: [telematicsVehicle.id, telematicsVehicle.organizationId],
    }),
  ],
);

/**
 * One reading of a truck's position. Append only. `recordedAt` is the time the source states,
 * `receivedAt` is when Loadlane stored it. `apiKeyId` names the key that delivered it, so a claim can say
 * the data was supplied by the carrier's own system.
 */
export const telematicsPosition = pgTable(
  "telematics_position",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    vehicleId: uuid("vehicle_id").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    accuracyM: real("accuracy_m"),
    /** Set when the carrier's own system sent the reading through an API key. */
    apiKeyId: uuid("api_key_id"),
    /** Set when Loadlane collected the reading from the provider itself. */
    connectionId: uuid("connection_id"),
  },
  (t) => [
    uniqueIndex("telematics_position_vehicle_time_key").on(t.vehicleId, t.recordedAt),
    index("telematics_position_vehicle_idx").on(t.organizationId, t.vehicleId, t.recordedAt),
    foreignKey({
      name: "telematics_position_vehicle_org_fk",
      columns: [t.vehicleId, t.organizationId],
      foreignColumns: [telematicsVehicle.id, telematicsVehicle.organizationId],
    }),
    foreignKey({
      name: "telematics_position_key_org_fk",
      columns: [t.apiKeyId, t.organizationId],
      foreignColumns: [apiKey.id, apiKey.organizationId],
    }),
    foreignKey({
      name: "telematics_position_connection_org_fk",
      columns: [t.connectionId, t.organizationId],
      foreignColumns: [telematicsConnection.id, telematicsConnection.organizationId],
    }),
    check(
      "telematics_position_one_source",
      sql`(${t.apiKeyId} IS NULL) <> (${t.connectionId} IS NULL)`,
    ),
    check("telematics_position_latitude", sql`${t.latitude} BETWEEN -90 AND 90`),
    check("telematics_position_longitude", sql`${t.longitude} BETWEEN -180 AND 180`),
    check("telematics_position_accuracy", sql`${t.accuracyM} IS NULL OR ${t.accuracyM} >= 0`),
  ],
);
