ALTER TABLE "requests" DROP COLUMN "billing_street";--> statement-breakpoint
ALTER TABLE "requests" DROP COLUMN "billing_postal_code";--> statement-breakpoint
ALTER TABLE "requests" DROP COLUMN "billing_city";--> statement-breakpoint
ALTER TABLE "requests" DROP COLUMN "billing_country";--> statement-breakpoint
ALTER TABLE "requests" DROP COLUMN "payment_reference";--> statement-breakpoint
ALTER TABLE "requests" DROP COLUMN "payment_status";--> statement-breakpoint
DROP TYPE "public"."payment_status";