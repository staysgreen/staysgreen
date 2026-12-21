ALTER TABLE "monitors" ADD COLUMN "cron_expression" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "cron_timezone" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "max_run_seconds" integer;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "last_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "last_finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "last_duration_ms" integer;