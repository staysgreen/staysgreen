CREATE TABLE "system_alert_state" (
	"key" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'healthy' NOT NULL,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_notified_at" timestamp with time zone,
	CONSTRAINT "system_alert_state_status_valid" CHECK ("system_alert_state"."status" in ('healthy', 'stale'))
);
--> statement-breakpoint
CREATE TABLE "worker_heartbeats" (
	"worker_id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"version" text,
	"region" text
);
--> statement-breakpoint
CREATE INDEX "worker_heartbeats_last_seen_idx" ON "worker_heartbeats" USING btree ("last_seen_at");
--> statement-breakpoint
INSERT INTO "system_alert_state" ("key", "status", "since", "updated_at")
VALUES ('worker_liveness', 'healthy', now(), now())
ON CONFLICT ("key") DO NOTHING;