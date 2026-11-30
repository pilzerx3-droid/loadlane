CREATE TABLE "detention_notice_sent" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"stop_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "detention_notice_sent_stop_kind_key" UNIQUE("stop_id","kind"),
	CONSTRAINT "detention_notice_sent_kind" CHECK ("detention_notice_sent"."kind" IN ('approaching', 'started', 'summary'))
);
--> statement-breakpoint
ALTER TABLE "mail_log" DROP CONSTRAINT "mail_log_kind";--> statement-breakpoint
ALTER TABLE "detention_notice_sent" ADD CONSTRAINT "detention_notice_sent_stop_org_fk" FOREIGN KEY ("stop_id","organization_id") REFERENCES "public"."stop"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_log" ADD CONSTRAINT "mail_log_kind" CHECK ("mail_log"."kind" IN ('tracking_link', 'spot_invitation', 'quote', 'alert', 'detention_notice', 'detention_claim'));
--> statement-breakpoint

-- Hand-written addition: privileges and tenant isolation (ADR 0002, ADR 0026). Append only.
GRANT SELECT, INSERT ON "detention_notice_sent" TO loadlane_app;--> statement-breakpoint
ALTER TABLE "detention_notice_sent" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "detention_notice_sent" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY detention_notice_sent_select ON "detention_notice_sent" FOR SELECT TO loadlane_app USING (organization_id = app_organization_id());--> statement-breakpoint
CREATE POLICY detention_notice_sent_insert ON "detention_notice_sent" FOR INSERT TO loadlane_app WITH CHECK (organization_id = app_organization_id());--> statement-breakpoint
CREATE TRIGGER detention_notice_sent_reject_row_change BEFORE UPDATE OR DELETE ON "detention_notice_sent" FOR EACH ROW EXECUTE FUNCTION reject_detention_row_change();
