CREATE TABLE "telematics_position" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"accuracy_m" real,
	"api_key_id" uuid NOT NULL,
	CONSTRAINT "telematics_position_latitude" CHECK ("telematics_position"."latitude" BETWEEN -90 AND 90),
	CONSTRAINT "telematics_position_longitude" CHECK ("telematics_position"."longitude" BETWEEN -180 AND 180),
	CONSTRAINT "telematics_position_accuracy" CHECK ("telematics_position"."accuracy_m" IS NULL OR "telematics_position"."accuracy_m" >= 0)
);
--> statement-breakpoint
CREATE TABLE "telematics_vehicle" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "telematics_vehicle_id_org_key" UNIQUE("id","organization_id"),
	CONSTRAINT "telematics_vehicle_external_key" UNIQUE("organization_id","provider","external_id"),
	CONSTRAINT "telematics_vehicle_name" CHECK (char_length("telematics_vehicle"."name") BETWEEN 1 AND 80),
	CONSTRAINT "telematics_vehicle_provider" CHECK ("telematics_vehicle"."provider" ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
	CONSTRAINT "telematics_vehicle_external" CHECK (char_length("telematics_vehicle"."external_id") BETWEEN 1 AND 120)
);
--> statement-breakpoint
CREATE TABLE "transport_vehicle" (
	"transport_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"assigned_by_user_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "telematics_position" ADD CONSTRAINT "telematics_position_vehicle_org_fk" FOREIGN KEY ("vehicle_id","organization_id") REFERENCES "public"."telematics_vehicle"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telematics_position" ADD CONSTRAINT "telematics_position_key_org_fk" FOREIGN KEY ("api_key_id","organization_id") REFERENCES "public"."api_key"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telematics_vehicle" ADD CONSTRAINT "telematics_vehicle_created_by_user_id_app_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telematics_vehicle" ADD CONSTRAINT "telematics_vehicle_organization_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transport_vehicle" ADD CONSTRAINT "transport_vehicle_assigned_by_user_id_app_user_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transport_vehicle" ADD CONSTRAINT "transport_vehicle_transport_org_fk" FOREIGN KEY ("transport_id","organization_id") REFERENCES "public"."transport"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transport_vehicle" ADD CONSTRAINT "transport_vehicle_vehicle_org_fk" FOREIGN KEY ("vehicle_id","organization_id") REFERENCES "public"."telematics_vehicle"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "telematics_position_vehicle_time_key" ON "telematics_position" USING btree ("vehicle_id","recorded_at");--> statement-breakpoint
CREATE INDEX "telematics_position_vehicle_idx" ON "telematics_position" USING btree ("organization_id","vehicle_id","recorded_at");
--> statement-breakpoint

-- Hand-written addition: privileges and tenant isolation (ADR 0002, ADR 0029).
-- Vehicles and the truck of a transport can be created and changed, never deleted. Positions are
-- append only, except that the retention job deletes old ones (privacy, ADR 0015).
GRANT SELECT, INSERT ON "telematics_vehicle", "transport_vehicle", "telematics_position" TO loadlane_app;--> statement-breakpoint
GRANT UPDATE (name, archived_at) ON "telematics_vehicle" TO loadlane_app;--> statement-breakpoint
GRANT UPDATE (vehicle_id, assigned_by_user_id, assigned_at) ON "transport_vehicle" TO loadlane_app;--> statement-breakpoint
GRANT DELETE ON "telematics_position" TO loadlane_app;--> statement-breakpoint
ALTER TABLE "telematics_vehicle" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "telematics_vehicle" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "transport_vehicle" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "transport_vehicle" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "telematics_position" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "telematics_position" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY telematics_vehicle_select ON "telematics_vehicle" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY telematics_vehicle_insert ON "telematics_vehicle" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY telematics_vehicle_update ON "telematics_vehicle" FOR UPDATE TO loadlane_app USING (organization_id = app_organization_id()) WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY transport_vehicle_select ON "transport_vehicle" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY transport_vehicle_insert ON "transport_vehicle" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY transport_vehicle_update ON "transport_vehicle" FOR UPDATE TO loadlane_app USING (organization_id = app_organization_id()) WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY telematics_position_select ON "telematics_position" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY telematics_position_insert ON "telematics_position" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY telematics_position_delete ON "telematics_position" FOR DELETE TO loadlane_app USING (organization_id = app_organization_id());