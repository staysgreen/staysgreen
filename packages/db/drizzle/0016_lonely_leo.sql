ALTER TYPE "public"."monitor_type" ADD VALUE 'dns';--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "dns_record_type" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "dns_expected_value" text;