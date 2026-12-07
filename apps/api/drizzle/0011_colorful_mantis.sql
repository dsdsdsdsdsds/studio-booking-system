ALTER TYPE "public"."mail_kind" ADD VALUE 'invoice_customer';--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "billing_street" text;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "billing_postal_code" text;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "billing_city" text;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "billing_country" text;