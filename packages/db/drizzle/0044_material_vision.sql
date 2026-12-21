CREATE TABLE "monitor_probe_schedules" (
	"monitor_id" uuid NOT NULL,
	"region" text NOT NULL,
	"last_claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monitor_probe_schedules_monitor_id_region_pk" PRIMARY KEY("monitor_id","region")
);
--> statement-breakpoint
CREATE TABLE "monitor_region_states" (
	"monitor_id" uuid NOT NULL,
	"region" text NOT NULL,
	"status" "monitor_status" DEFAULT 'pending' NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"consecutive_slow" integer DEFAULT 0 NOT NULL,
	"last_checked_at" timestamp with time zone NOT NULL,
	"last_ok" boolean NOT NULL,
	"last_response_time_ms" integer,
	"last_error" text,
	CONSTRAINT "monitor_region_states_monitor_id_region_pk" PRIMARY KEY("monitor_id","region"),
	CONSTRAINT "monitor_region_states_not_paused" CHECK ("monitor_region_states"."status" <> 'paused')
);
--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "min_failed_regions" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "region" text;--> statement-breakpoint
ALTER TABLE "monitor_probe_schedules" ADD CONSTRAINT "monitor_probe_schedules_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitor_region_states" ADD CONSTRAINT "monitor_region_states_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "monitor_probe_schedules_region_claimed_idx" ON "monitor_probe_schedules" USING btree ("region","last_claimed_at");--> statement-breakpoint
CREATE INDEX "checks_monitor_region_checked_at_idx" ON "checks" USING btree ("monitor_id","region","checked_at");--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_min_failed_regions_range" CHECK ("monitors"."min_failed_regions" >= 1 AND "monitors"."min_failed_regions" <= 10);