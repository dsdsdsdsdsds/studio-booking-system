CREATE TYPE "public"."submitter" AS ENUM('person', 'assistant');--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "submitted_by" "submitter" DEFAULT 'person' NOT NULL;