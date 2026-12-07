ALTER TABLE "monitors" ADD COLUMN "keyword" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "invert_keyword" boolean DEFAULT false;