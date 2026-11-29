import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { appUser } from "./app-user.ts";
import { createdAtColumn, idColumn } from "./columns.ts";
import { organization } from "./organization.ts";
import { transport } from "./transport.ts";

/**
 * Where an organization wants alert mail sent (ADR 0023). One row per organization: a single
 * address, for example a dispatch inbox, and a switch. Mail goes out as a digest of new alerts.
 */
export const alertMailSetting = pgTable(
  "alert_mail_setting",
  {
    organizationId: uuid("organization_id").primaryKey(),
    recipient: text("recipient").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** The person who last changed it. Alert mail is logged on their behalf. */
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => appUser.id),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "alert_mail_setting_organization_fk",
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    check(
      "alert_mail_setting_recipient",
      sql`char_length(${t.recipient}) BETWEEN 3 AND 254 AND ${t.recipient} LIKE '%@%'`,
    ),
  ],
);

/**
 * Which alert was already mailed for which transport, so the same condition is mentioned once.
 * Append only. A condition that clears and comes back is not mailed a second time.
 */
export const alertMailSent = pgTable(
  "alert_mail_sent",
  {
    id: idColumn(),
    organizationId: uuid("organization_id").notNull(),
    transportId: uuid("transport_id").notNull(),
    condition: text("condition").notNull(),
    sentAt: createdAtColumn(),
  },
  (t) => [
    unique("alert_mail_sent_transport_condition_key").on(t.transportId, t.condition),
    foreignKey({
      name: "alert_mail_sent_transport_org_fk",
      columns: [t.transportId, t.organizationId],
      foreignColumns: [transport.id, transport.organizationId],
    }),
    check(
      "alert_mail_sent_condition",
      sql`${t.condition} IN ('overdue_pickup', 'overdue_delivery', 'position_stale', 'no_position', 'eta_late')`,
    ),
  ],
);
