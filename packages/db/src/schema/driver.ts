import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "./columns.ts";
import { organization } from "./organization.ts";
/** A driver of the organization. Not a user: a driver signs in with nothing, only with a link. */
export const driver = pgTable(
  "driver",
  {
    id: idColumn(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    name: text("name").notNull(),
    phone: text("phone"),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("driver_id_org_key").on(t.id, t.organizationId),
    index("driver_org_name_idx").on(t.organizationId, t.name),
    check("driver_name_length", sql`char_length(${t.name}) BETWEEN 1 AND 120`),
  ],
);
