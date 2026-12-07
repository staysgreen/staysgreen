ALTER TYPE "public"."monitor_type" ADD VALUE 'ssl';--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "expiry_reminder_days" integer;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "ignore_tls_errors" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "ssl_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "message" text;