ALTER TABLE "mail_log" DROP CONSTRAINT "mail_log_kind";--> statement-breakpoint
ALTER TABLE "spot_tender" ADD COLUMN "carrier_notes" text;--> statement-breakpoint
ALTER TABLE "mail_log" ADD CONSTRAINT "mail_log_kind" CHECK ("mail_log"."kind" IN ('tracking_link', 'spot_invitation', 'spot_bid_received', 'spot_award', 'quote', 'alert', 'detention_notice', 'detention_claim'));