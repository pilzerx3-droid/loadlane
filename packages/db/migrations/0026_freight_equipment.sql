ALTER TABLE "transport" ADD COLUMN "equipment" text;--> statement-breakpoint
ALTER TABLE "transport" ADD COLUMN "transport_mode" text;--> statement-breakpoint
ALTER TABLE "transport" ADD COLUMN "freight_code" text;--> statement-breakpoint
ALTER TABLE "transport" ADD CONSTRAINT "transport_equipment_known" CHECK ("transport"."equipment" IS NULL OR "transport"."equipment" IN ('tank_container', 'tank_truck', 'packaged_truck', 'container', 'air_cargo'));--> statement-breakpoint
ALTER TABLE "transport" ADD CONSTRAINT "transport_mode_known" CHECK ("transport"."transport_mode" IS NULL OR "transport"."transport_mode" IN ('rail', 'road', 'combined', 'air'));--> statement-breakpoint
ALTER TABLE "transport" ADD CONSTRAINT "transport_freight_code_format" CHECK ("transport"."freight_code" IS NULL OR "transport"."freight_code" ~ '^[A-Z]{2}[A-Z]{2}[0-9]{2}$');