CREATE TABLE "payment_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payee_name" text,
	"payee_iban" text,
	"payee_street" text,
	"payee_building_number" text,
	"payee_postal_code" text,
	"payee_city" text,
	"payee_country" text DEFAULT 'CH' NOT NULL,
	"vat_number" text,
	"vat_rate_basis_points" integer,
	"studios_collecting" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_settings" ADD CONSTRAINT "payment_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_settings_tenant_key" ON "payment_settings" USING btree ("tenant_id");