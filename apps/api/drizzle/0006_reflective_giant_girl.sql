CREATE TYPE "public"."locale" AS ENUM('en', 'de');--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "name_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "locale" "locale" DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "operator_locale" "locale" DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "privacy_url" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "terms_url" text;--> statement-breakpoint
ALTER TABLE "studios" ADD COLUMN "area_description_i18n" jsonb DEFAULT '{}'::jsonb NOT NULL;