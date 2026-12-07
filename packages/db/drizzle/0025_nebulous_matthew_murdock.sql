ALTER TABLE "monitors" ADD COLUMN "http_method" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "http_headers" jsonb;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "http_body" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "http_expected_status" text;