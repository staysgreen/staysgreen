ALTER TYPE "public"."monitor_type" ADD VALUE 'grpc';--> statement-breakpoint
ALTER TYPE "public"."monitor_type" ADD VALUE 'websocket';--> statement-breakpoint
ALTER TYPE "public"."monitor_type" ADD VALUE 'whois';--> statement-breakpoint
ALTER TYPE "public"."monitor_type" ADD VALUE 'smtp';--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "domain_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "grpc_service" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "grpc_tls" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "whois_server" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "smtp_start_tls" boolean DEFAULT false NOT NULL;