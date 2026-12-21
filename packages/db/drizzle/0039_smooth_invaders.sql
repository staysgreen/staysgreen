CREATE TYPE "public"."notification_delivery_event" AS ENUM('incident_opened', 'incident_resolved', 'test');--> statement-breakpoint
CREATE TYPE "public"."notification_delivery_status" AS ENUM('success', 'failed');--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"channel_id" uuid,
	"channel_name" text NOT NULL,
	"channel_type" "notification_channel_type" NOT NULL,
	"monitor_id" uuid,
	"incident_id" uuid,
	"event_type" "notification_delivery_event" NOT NULL,
	"status" "notification_delivery_status" NOT NULL,
	"http_status" integer,
	"error_message" text,
	"attempt_count" integer DEFAULT 1 NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"payload" jsonb NOT NULL,
	"retried_from_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_deliveries_workspace_created_idx" ON "notification_deliveries" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_deliveries_monitor_created_idx" ON "notification_deliveries" USING btree ("monitor_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_deliveries_incident_idx" ON "notification_deliveries" USING btree ("incident_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_channel_created_idx" ON "notification_deliveries" USING btree ("channel_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_deliveries_retried_from_idx" ON "notification_deliveries" USING btree ("retried_from_id");