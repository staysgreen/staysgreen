ALTER TYPE "public"."notification_channel_type" ADD VALUE 'ntfy';--> statement-breakpoint
ALTER TYPE "public"."notification_channel_type" ADD VALUE 'gotify';--> statement-breakpoint
ALTER TYPE "public"."notification_channel_type" ADD VALUE 'teams';--> statement-breakpoint
ALTER TYPE "public"."notification_channel_type" ADD VALUE 'pagerduty';--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "ntfy_server_url" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "ntfy_topic" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "ntfy_token" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "ntfy_priority" integer;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "ntfy_tags" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "gotify_server_url" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "gotify_app_token" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "gotify_priority" integer;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "teams_webhook_url" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "pagerduty_routing_key" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_ntfy_config" CHECK ("notification_channels"."type"::text <> 'ntfy' OR ("notification_channels"."ntfy_server_url" is not null AND "notification_channels"."ntfy_topic" is not null));--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_gotify_config" CHECK ("notification_channels"."type"::text <> 'gotify' OR ("notification_channels"."gotify_server_url" is not null AND "notification_channels"."gotify_app_token" is not null));--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_teams_config" CHECK ("notification_channels"."type"::text <> 'teams' OR "notification_channels"."teams_webhook_url" is not null);--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_pagerduty_config" CHECK ("notification_channels"."type"::text <> 'pagerduty' OR "notification_channels"."pagerduty_routing_key" is not null);