-- The stop table needs a key on (id, organization_id) before other tables can reference it that way.
ALTER TABLE "stop" ADD CONSTRAINT "stop_id_org_key" UNIQUE("id","organization_id");--> statement-breakpoint
CREATE TABLE "driver" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_id_org_key" UNIQUE("id","organization_id"),
	CONSTRAINT "driver_name_length" CHECK (char_length("driver"."name") BETWEEN 1 AND 120)
);
--> statement-breakpoint
CREATE TABLE "detention_claim" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"stop_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"engine_version" integer NOT NULL,
	"billable_minutes" integer NOT NULL,
	"hourly_rate_cents" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"snapshot" jsonb NOT NULL,
	"pdf_storage_key" text,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "detention_claim_id_org_key" UNIQUE("id","organization_id"),
	CONSTRAINT "detention_claim_status" CHECK ("detention_claim"."status" IN ('draft', 'sent', 'approved', 'disputed', 'paid', 'written_off')),
	CONSTRAINT "detention_claim_amounts" CHECK ("detention_claim"."billable_minutes" >= 0 AND "detention_claim"."hourly_rate_cents" >= 0 AND "detention_claim"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "detention_claim_event" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"recipient" text,
	"actor_user_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "detention_claim_event_kind" CHECK ("detention_claim_event"."kind" IN ('created', 'status_changed', 'pdf_generated', 'email_sent', 'email_failed')),
	CONSTRAINT "detention_claim_event_note" CHECK ("detention_claim_event"."note" IS NULL OR char_length("detention_claim_event"."note") <= 500)
);
--> statement-breakpoint
CREATE TABLE "detention_terms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"location_id" uuid,
	"free_time_minutes" integer DEFAULT 120 NOT NULL,
	"hourly_rate_cents" integer DEFAULT 7500 NOT NULL,
	"billing_increment_minutes" integer DEFAULT 15 NOT NULL,
	"rounding" text DEFAULT 'up' NOT NULL,
	"late_arrival_rule" text DEFAULT 'clock_from_arrival' NOT NULL,
	"appointment_anchor" text DEFAULT 'window_start' NOT NULL,
	"billing_email" text,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "detention_terms_id_org_key" UNIQUE("id","organization_id"),
	CONSTRAINT "detention_terms_free_time" CHECK ("detention_terms"."free_time_minutes" BETWEEN 0 AND 1440),
	CONSTRAINT "detention_terms_rate" CHECK ("detention_terms"."hourly_rate_cents" BETWEEN 0 AND 1000000),
	CONSTRAINT "detention_terms_increment" CHECK ("detention_terms"."billing_increment_minutes" IN (1, 5, 10, 15, 30, 60)),
	CONSTRAINT "detention_terms_rounding" CHECK ("detention_terms"."rounding" IN ('up', 'down', 'nearest')),
	CONSTRAINT "detention_terms_late_rule" CHECK ("detention_terms"."late_arrival_rule" IN ('clock_from_arrival', 'forfeit')),
	CONSTRAINT "detention_terms_anchor" CHECK ("detention_terms"."appointment_anchor" IN ('window_start', 'window_end')),
	CONSTRAINT "detention_terms_billing_email" CHECK ("detention_terms"."billing_email" IS NULL OR (char_length("detention_terms"."billing_email") BETWEEN 3 AND 254 AND "detention_terms"."billing_email" LIKE '%@%'))
);
--> statement-breakpoint
CREATE TABLE "stop_event" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"stop_id" uuid NOT NULL,
	"type" text NOT NULL,
	"source" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"latitude" double precision,
	"longitude" double precision,
	"accuracy_m" real,
	"driver_link_id" uuid,
	"recorded_by_user_id" uuid,
	"note" text,
	CONSTRAINT "stop_event_type" CHECK ("stop_event"."type" IN ('arrived', 'checked_in', 'docked', 'loaded_unloaded', 'departed')),
	CONSTRAINT "stop_event_source" CHECK ("stop_event"."source" IN ('geofence', 'driver', 'dispatcher')),
	CONSTRAINT "stop_event_actor" CHECK (("stop_event"."source" = 'dispatcher' AND "stop_event"."recorded_by_user_id" IS NOT NULL)
        OR ("stop_event"."source" <> 'dispatcher' AND "stop_event"."driver_link_id" IS NOT NULL)),
	CONSTRAINT "stop_event_position" CHECK (("stop_event"."latitude" IS NULL) = ("stop_event"."longitude" IS NULL)
        AND ("stop_event"."latitude" IS NULL OR ("stop_event"."latitude" BETWEEN -90 AND 90 AND "stop_event"."longitude" BETWEEN -180 AND 180))
        AND ("stop_event"."accuracy_m" IS NULL OR "stop_event"."accuracy_m" >= 0)),
	CONSTRAINT "stop_event_note" CHECK ("stop_event"."note" IS NULL OR char_length("stop_event"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "enabled_modules" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "location" ADD COLUMN "geofence_radius_m" integer;--> statement-breakpoint
ALTER TABLE "location" ADD COLUMN "detention_free_time_minutes" integer;--> statement-breakpoint
ALTER TABLE "transport" ADD COLUMN "driver_id" uuid;--> statement-breakpoint
ALTER TABLE "driver" ADD CONSTRAINT "driver_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detention_claim" ADD CONSTRAINT "detention_claim_created_by_user_id_app_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detention_claim" ADD CONSTRAINT "detention_claim_stop_org_fk" FOREIGN KEY ("stop_id","organization_id") REFERENCES "public"."stop"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detention_claim" ADD CONSTRAINT "detention_claim_customer_org_fk" FOREIGN KEY ("customer_id","organization_id") REFERENCES "public"."customer"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detention_claim_event" ADD CONSTRAINT "detention_claim_event_actor_user_id_app_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detention_claim_event" ADD CONSTRAINT "detention_claim_event_claim_org_fk" FOREIGN KEY ("claim_id","organization_id") REFERENCES "public"."detention_claim"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detention_terms" ADD CONSTRAINT "detention_terms_created_by_user_id_app_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detention_terms" ADD CONSTRAINT "detention_terms_customer_org_fk" FOREIGN KEY ("customer_id","organization_id") REFERENCES "public"."customer"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detention_terms" ADD CONSTRAINT "detention_terms_location_org_fk" FOREIGN KEY ("location_id","organization_id") REFERENCES "public"."location"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stop_event" ADD CONSTRAINT "stop_event_recorded_by_user_id_app_user_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stop_event" ADD CONSTRAINT "stop_event_stop_org_fk" FOREIGN KEY ("stop_id","organization_id") REFERENCES "public"."stop"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stop_event" ADD CONSTRAINT "stop_event_driver_link_org_fk" FOREIGN KEY ("driver_link_id","organization_id") REFERENCES "public"."driver_link"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_org_name_idx" ON "driver" USING btree ("organization_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "detention_claim_stop_live_key" ON "detention_claim" USING btree ("organization_id","stop_id") WHERE "detention_claim"."status" <> 'written_off';--> statement-breakpoint
CREATE INDEX "detention_claim_org_status_idx" ON "detention_claim" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "detention_claim_event_claim_idx" ON "detention_claim_event" USING btree ("organization_id","claim_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "detention_terms_customer_default_key" ON "detention_terms" USING btree ("organization_id","customer_id") WHERE "detention_terms"."location_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "detention_terms_customer_location_key" ON "detention_terms" USING btree ("organization_id","customer_id","location_id") WHERE "detention_terms"."location_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "stop_event_stop_idx" ON "stop_event" USING btree ("organization_id","stop_id","occurred_at");--> statement-breakpoint
ALTER TABLE "transport" ADD CONSTRAINT "transport_driver_org_fk" FOREIGN KEY ("driver_id","organization_id") REFERENCES "public"."driver"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_modules_known" CHECK ("organization"."enabled_modules" <@ ARRAY['detention']::text[]);--> statement-breakpoint
ALTER TABLE "location" ADD CONSTRAINT "location_geofence_radius" CHECK ("location"."geofence_radius_m" IS NULL OR "location"."geofence_radius_m" BETWEEN 30 AND 5000);--> statement-breakpoint
ALTER TABLE "location" ADD CONSTRAINT "location_detention_free_time" CHECK ("location"."detention_free_time_minutes" IS NULL OR "location"."detention_free_time_minutes" BETWEEN 0 AND 1440);

--> statement-breakpoint

-- Hand-written addition: triggers, privileges and tenant isolation (ADR 0002, ADR 0026).
-- Drivers, terms and claims can be changed only in the columns granted below. Stop events and claim
-- events are append only: no UPDATE or DELETE privilege, and a trigger as a second line of defense.
-- A tenant cannot switch modules on for itself: only a role other than loadlane_app can change them.
CREATE TRIGGER driver_set_updated_at BEFORE UPDATE ON "driver" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER detention_terms_set_updated_at BEFORE UPDATE ON "detention_terms" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER detention_claim_set_updated_at BEFORE UPDATE ON "detention_claim" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION reject_detention_row_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '% rows cannot be changed or deleted', TG_TABLE_NAME USING ERRCODE = '42501'; END $$;--> statement-breakpoint
CREATE TRIGGER stop_event_reject_row_change BEFORE UPDATE OR DELETE ON "stop_event" FOR EACH ROW EXECUTE FUNCTION reject_detention_row_change();--> statement-breakpoint
CREATE TRIGGER detention_claim_event_reject_row_change BEFORE UPDATE OR DELETE ON "detention_claim_event" FOR EACH ROW EXECUTE FUNCTION reject_detention_row_change();--> statement-breakpoint
CREATE FUNCTION organization_protect_modules() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF current_user = 'loadlane_app' AND (TG_OP = 'INSERT' AND NEW.enabled_modules <> '{}'::text[] OR TG_OP = 'UPDATE' AND NEW.enabled_modules IS DISTINCT FROM OLD.enabled_modules) THEN RAISE EXCEPTION 'modules are switched on by Loadlane, not by the organization' USING ERRCODE = '42501'; END IF; RETURN NEW; END $$;--> statement-breakpoint
CREATE TRIGGER organization_protect_modules BEFORE INSERT OR UPDATE ON "organization" FOR EACH ROW EXECUTE FUNCTION organization_protect_modules();--> statement-breakpoint
GRANT SELECT, INSERT ON "driver", "stop_event", "detention_claim", "detention_claim_event" TO loadlane_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "detention_terms" TO loadlane_app;--> statement-breakpoint
GRANT UPDATE (name, phone, archived_at, updated_at) ON "driver" TO loadlane_app;--> statement-breakpoint
GRANT UPDATE (free_time_minutes, hourly_rate_cents, billing_increment_minutes, rounding, late_arrival_rule, appointment_anchor, billing_email, updated_at) ON "detention_terms" TO loadlane_app;--> statement-breakpoint
GRANT UPDATE (status, pdf_storage_key, status_changed_at, updated_at) ON "detention_claim" TO loadlane_app;--> statement-breakpoint
ALTER TABLE "driver" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "driver" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "detention_terms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "detention_terms" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stop_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stop_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "detention_claim" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "detention_claim" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "detention_claim_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "detention_claim_event" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY driver_select ON "driver" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY driver_insert ON "driver" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY driver_update ON "driver" FOR UPDATE TO loadlane_app USING (organization_id = app_organization_id()) WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_terms_select ON "detention_terms" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_terms_insert ON "detention_terms" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_terms_update ON "detention_terms" FOR UPDATE TO loadlane_app USING (organization_id = app_organization_id()) WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_terms_delete ON "detention_terms" FOR DELETE TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY stop_event_select ON "stop_event" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY stop_event_insert ON "stop_event" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_claim_select ON "detention_claim" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_claim_insert ON "detention_claim" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_claim_update ON "detention_claim" FOR UPDATE TO loadlane_app USING (organization_id = app_organization_id()) WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_claim_event_select ON "detention_claim_event" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_claim_event_insert ON "detention_claim_event" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());
