import { boolean, foreignKey, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { appUser } from "./app-user.ts";
import { organization } from "./organization.ts";

/**
 * What an organization lets Loadlane do by itself (ADR 0027). One row per organization; no row means
 * everything off. A switch only removes manual work that code can do reliably; every switch is off by
 * default and every automatic action is recorded in the audit log as done by the system.
 */
export const automationSetting = pgTable(
  "automation_setting",
  {
    organizationId: uuid("organization_id").primaryKey(),
    /** Make a draft detention claim as soon as a truck has left a stop with billable waiting time. */
    autoDetentionClaims: boolean("auto_detention_claims").notNull().default(false),
    /** The person who last changed the settings. */
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => appUser.id),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "automation_setting_organization_fk",
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
  ],
);
