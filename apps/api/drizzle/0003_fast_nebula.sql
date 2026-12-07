ALTER TABLE "calendar_sources" ADD COLUMN "count_tentative" boolean;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "count_all_day" boolean;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "count_free_marked" boolean;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "count_declined" boolean;