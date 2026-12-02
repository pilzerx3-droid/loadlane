ALTER TABLE "document" ADD COLUMN "shared_with_customer_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "shared_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_shared_by_user_id_app_user_id_fk" FOREIGN KEY ("shared_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_shared_consistent" CHECK (("document"."shared_with_customer_at" IS NULL) = ("document"."shared_by_user_id" IS NULL));