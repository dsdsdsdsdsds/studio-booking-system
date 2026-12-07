CREATE TYPE "public"."cancelled_by" AS ENUM('customer', 'operator');--> statement-breakpoint
ALTER TYPE "public"."mail_kind" ADD VALUE 'alternative_proposed_customer';--> statement-breakpoint
ALTER TYPE "public"."mail_kind" ADD VALUE 'alternative_accepted_operator';--> statement-breakpoint
ALTER TYPE "public"."mail_kind" ADD VALUE 'request_cancelled_customer';--> statement-breakpoint
ALTER TYPE "public"."mail_kind" ADD VALUE 'request_cancelled_operator';--> statement-breakpoint
CREATE TABLE "request_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"studio_id" uuid,
	"room_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "cancelled_by" "cancelled_by";--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "cancellation_fee" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "free_cancellation_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "request_proposals" ADD CONSTRAINT "request_proposals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_proposals" ADD CONSTRAINT "request_proposals_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_proposals" ADD CONSTRAINT "request_proposals_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_proposals" ADD CONSTRAINT "request_proposals_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_proposals" ADD CONSTRAINT "request_proposals_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "request_proposals_tenant_request_idx" ON "request_proposals" USING btree ("tenant_id","request_id");