ALTER TABLE "stop_event" ADD COLUMN "event_hash" text;--> statement-breakpoint
ALTER TABLE "stop_event" ADD COLUMN "previous_hash" text;--> statement-breakpoint
ALTER TABLE "stop_event" ADD CONSTRAINT "stop_event_hash_format" CHECK (("stop_event"."event_hash" IS NULL OR "stop_event"."event_hash" ~ '^[0-9a-f]{64}$')
        AND ("stop_event"."previous_hash" IS NULL OR "stop_event"."previous_hash" ~ '^[0-9a-f]{64}$'));