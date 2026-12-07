ALTER TYPE "public"."monitor_type" ADD VALUE 'push';--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "push_token" uuid;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "last_pushed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "grace_seconds" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "monitors_push_token_idx" ON "monitors" USING btree ("push_token");