ALTER TYPE "public"."mail_kind" ADD VALUE 'series_confirmed_customer';--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "series_replacement" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "series_cancellation_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
CREATE INDEX "requests_tenant_series_idx" ON "requests" USING btree ("tenant_id","series_id");