ALTER TABLE "settings" DROP COLUMN "payee_name";--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "payee_iban";--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "payee_street";--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "payee_building_number";--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "payee_postal_code";--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "payee_city";--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "payee_country";--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "vat_number";--> statement-breakpoint
ALTER TABLE "settings" DROP COLUMN "vat_rate_basis_points";--> statement-breakpoint
ALTER TABLE "studios" DROP COLUMN "payment_route";--> statement-breakpoint
DROP TYPE "public"."payment_route";