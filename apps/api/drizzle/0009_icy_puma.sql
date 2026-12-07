ALTER TABLE "settings" ADD COLUMN "payee_name" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payee_iban" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payee_street" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payee_building_number" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payee_postal_code" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payee_city" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payee_country" text DEFAULT 'CH' NOT NULL;