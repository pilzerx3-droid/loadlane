CREATE TABLE "alert_mail_sent" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transport_id" uuid NOT NULL,
	"condition" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_mail_sent_transport_condition_key" UNIQUE("transport_id","condition"),
	CONSTRAINT "alert_mail_sent_condition" CHECK ("alert_mail_sent"."condition" IN ('overdue_pickup', 'overdue_delivery', 'position_stale', 'no_position', 'eta_late'))
);
--> statement-breakpoint
CREATE TABLE "alert_mail_setting" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"recipient" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_mail_setting_recipient" CHECK (char_length("alert_mail_setting"."recipient") BETWEEN 3 AND 254 AND "alert_mail_setting"."recipient" LIKE '%@%')
);
--> statement-breakpoint
ALTER TABLE "mail_log" DROP CONSTRAINT "mail_log_kind";--> statement-breakpoint
ALTER TABLE "alert_mail_sent" ADD CONSTRAINT "alert_mail_sent_transport_org_fk" FOREIGN KEY ("transport_id","organization_id") REFERENCES "public"."transport"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_mail_setting" ADD CONSTRAINT "alert_mail_setting_updated_by_user_id_app_user_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_mail_setting" ADD CONSTRAINT "alert_mail_setting_organization_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_log" ADD CONSTRAINT "mail_log_kind" CHECK ("mail_log"."kind" IN ('tracking_link', 'spot_invitation', 'quote', 'alert'));
--> statement-breakpoint

-- Hand-written addition: privileges and tenant isolation (ADR 0002, ADR 0023).
-- The setting can be created and changed, never deleted (switch it off instead). The record of mailed
-- alerts is append only.
GRANT SELECT, INSERT ON "alert_mail_setting", "alert_mail_sent" TO loadlane_app;--> statement-breakpoint
GRANT UPDATE (recipient, enabled, updated_by_user_id, updated_at) ON "alert_mail_setting" TO loadlane_app;--> statement-breakpoint
ALTER TABLE "alert_mail_setting" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert_mail_setting" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert_mail_sent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert_mail_sent" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY alert_mail_setting_select ON "alert_mail_setting" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY alert_mail_setting_insert ON "alert_mail_setting" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY alert_mail_setting_update ON "alert_mail_setting" FOR UPDATE TO loadlane_app USING (organization_id = app_organization_id()) WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY alert_mail_sent_select ON "alert_mail_sent" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY alert_mail_sent_insert ON "alert_mail_sent" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());