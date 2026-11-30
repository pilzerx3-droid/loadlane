CREATE TABLE "automation_setting" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"auto_detention_claims" boolean DEFAULT false NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "automation_setting" ADD CONSTRAINT "automation_setting_updated_by_user_id_app_user_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_setting" ADD CONSTRAINT "automation_setting_organization_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint

-- Hand-written addition: privileges and tenant isolation (ADR 0002, ADR 0027).
-- The setting can be created and changed, never deleted (switch things off instead).
GRANT SELECT, INSERT ON "automation_setting" TO loadlane_app;--> statement-breakpoint
GRANT UPDATE (auto_detention_claims, updated_by_user_id, updated_at) ON "automation_setting" TO loadlane_app;--> statement-breakpoint
ALTER TABLE "automation_setting" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "automation_setting" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY automation_setting_select ON "automation_setting" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY automation_setting_insert ON "automation_setting" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY automation_setting_update ON "automation_setting" FOR UPDATE TO loadlane_app USING (organization_id = app_organization_id()) WITH CHECK (organization_id = app_organization_id());