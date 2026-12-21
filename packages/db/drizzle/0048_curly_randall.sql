ALTER TABLE "status_pages" ADD COLUMN "theme" text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
ALTER TABLE "status_pages" ADD COLUMN "theme_mode" text DEFAULT 'system' NOT NULL;