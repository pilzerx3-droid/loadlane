CREATE TABLE "telematics_connection" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"region" text NOT NULL,
	"token_encrypted" text NOT NULL,
	"cursor" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_polled_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "telematics_connection_id_org_key" UNIQUE("id","organization_id"),
	CONSTRAINT "telematics_connection_provider_key" UNIQUE("organization_id","provider"),
	CONSTRAINT "telematics_connection_provider" CHECK ("telematics_connection"."provider" IN ('samsara')),
	CONSTRAINT "telematics_connection_region" CHECK ("telematics_connection"."region" IN ('us', 'eu', 'ca')),
	CONSTRAINT "telematics_connection_error" CHECK ("telematics_connection"."last_error" IS NULL OR char_length("telematics_connection"."last_error") <= 300)
);
--> statement-breakpoint
ALTER TABLE "telematics_position" ALTER COLUMN "api_key_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "telematics_position" ADD COLUMN "connection_id" uuid;--> statement-breakpoint
ALTER TABLE "telematics_connection" ADD CONSTRAINT "telematics_connection_created_by_user_id_app_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telematics_connection" ADD CONSTRAINT "telematics_connection_organization_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telematics_position" ADD CONSTRAINT "telematics_position_connection_org_fk" FOREIGN KEY ("connection_id","organization_id") REFERENCES "public"."telematics_connection"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telematics_position" ADD CONSTRAINT "telematics_position_one_source" CHECK (("telematics_position"."api_key_id" IS NULL) <> ("telematics_position"."connection_id" IS NULL));
--> statement-breakpoint

-- Hand-written addition: privileges and tenant isolation (ADR 0002, ADR 0029).
-- A connection can be created and changed, never deleted (switch it off instead).
GRANT SELECT, INSERT ON "telematics_connection" TO loadlane_app;--> statement-breakpoint
GRANT UPDATE (region, token_encrypted, cursor, enabled, last_polled_at, last_error, last_error_at, updated_at) ON "telematics_connection" TO loadlane_app;--> statement-breakpoint
ALTER TABLE "telematics_connection" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "telematics_connection" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY telematics_connection_select ON "telematics_connection" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY telematics_connection_insert ON "telematics_connection" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY telematics_connection_update ON "telematics_connection" FOR UPDATE TO loadlane_app USING (organization_id = app_organization_id()) WITH CHECK (organization_id = app_organization_id());