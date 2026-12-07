ALTER TYPE "public"."mail_kind" ADD VALUE 'request_expiring_operator';--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "expiry_reminder_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "expiry_reminder_hours" integer DEFAULT 4 NOT NULL;