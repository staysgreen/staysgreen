CREATE TYPE "public"."incident_kind" AS ENUM('availability', 'performance');--> statement-breakpoint
ALTER TYPE "public"."monitor_status" ADD VALUE 'degraded' BEFORE 'down';--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "response_time_threshold_ms" integer;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "response_time_threshold_consecutive" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "consecutive_slow" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "slow" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "kind" "incident_kind" DEFAULT 'availability' NOT NULL;
