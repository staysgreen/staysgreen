ALTER TYPE "public"."notification_delivery_event" ADD VALUE 'incident_reminder' BEFORE 'test';--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "snoozed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "snoozed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "snoozed_by" uuid;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "snooze_reason" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "alert_reminder_minutes" integer;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "max_reminders" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "escalation_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "reminders_sent" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "next_reminder_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "last_reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_snoozed_by_users_id_fk" FOREIGN KEY ("snoozed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_escalation_channel_id_notification_channels_id_fk" FOREIGN KEY ("escalation_channel_id") REFERENCES "public"."notification_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "incidents_next_reminder_at_idx" ON "incidents" USING btree ("next_reminder_at");--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_max_reminders_bounds" CHECK ("monitors"."max_reminders" >= 1 and "monitors"."max_reminders" <= 10);--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_alert_reminder_minutes_bounds" CHECK ("monitors"."alert_reminder_minutes" is null or ("monitors"."alert_reminder_minutes" >= 1 and "monitors"."alert_reminder_minutes" <= 1440));