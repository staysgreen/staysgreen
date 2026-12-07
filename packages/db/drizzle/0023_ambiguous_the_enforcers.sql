ALTER TYPE "public"."notification_channel_type" ADD VALUE 'webhook';--> statement-breakpoint
ALTER TYPE "public"."notification_channel_type" ADD VALUE 'discord';--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "webhook_url" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "webhook_secret" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "discord_webhook_url" text;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD COLUMN "notify_on" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_webhook_config" CHECK ("notification_channels"."type" <> 'webhook' OR "notification_channels"."webhook_url" is not null);--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_discord_config" CHECK ("notification_channels"."type" <> 'discord' OR "notification_channels"."discord_webhook_url" is not null);--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_notify_on_valid" CHECK ("notification_channels"."notify_on" in ('all', 'down_only', 'recovery_only'));