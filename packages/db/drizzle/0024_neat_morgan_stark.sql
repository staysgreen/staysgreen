ALTER TABLE "status_pages" ADD COLUMN "announcement" text;--> statement-breakpoint
ALTER TABLE "status_pages" ADD COLUMN "show_upcoming_maintenance" boolean DEFAULT false NOT NULL;