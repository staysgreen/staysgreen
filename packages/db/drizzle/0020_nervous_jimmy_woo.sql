CREATE TYPE "public"."notification_channel_type" AS ENUM('slack', 'telegram', 'email');--> statement-breakpoint
CREATE TABLE "monitor_notification_channels" (
	"monitor_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	CONSTRAINT "monitor_notification_channels_monitor_id_channel_id_pk" PRIMARY KEY("monitor_id","channel_id")
);
--> statement-breakpoint
CREATE TABLE "notification_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" "notification_channel_type" NOT NULL,
	"slack_webhook_url" text,
	"telegram_chat_id" text,
	"email_to" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_channels_slack_config" CHECK ("notification_channels"."type" <> 'slack' OR "notification_channels"."slack_webhook_url" is not null),
	CONSTRAINT "notification_channels_telegram_config" CHECK ("notification_channels"."type" <> 'telegram' OR "notification_channels"."telegram_chat_id" is not null),
	CONSTRAINT "notification_channels_email_config" CHECK ("notification_channels"."type" <> 'email' OR "notification_channels"."email_to" is not null)
);
--> statement-breakpoint
ALTER TABLE "monitor_notification_channels" ADD CONSTRAINT "monitor_notification_channels_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitor_notification_channels" ADD CONSTRAINT "monitor_notification_channels_channel_id_notification_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."notification_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "monitor_notification_channels_channel_id_idx" ON "monitor_notification_channels" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "notification_channels_workspace_id_idx" ON "notification_channels" USING btree ("workspace_id");