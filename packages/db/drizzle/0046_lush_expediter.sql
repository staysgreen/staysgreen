CREATE TABLE "incident_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"default_status" "incident_update_status" DEFAULT 'investigating' NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incident_template_workspace_name_unique" UNIQUE("workspace_id","name")
);
--> statement-breakpoint
CREATE TABLE "maintenance_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"window_id" uuid NOT NULL,
	"occurrence_starts_at" timestamp with time zone NOT NULL,
	"occurrence_ends_at" timestamp with time zone NOT NULL,
	"name" text NOT NULL,
	"announced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "maintenance_notice_occurrence_unique" UNIQUE("window_id","occurrence_starts_at")
);
--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "root_cause" text;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "postmortem" text;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "postmortem_published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "status_pages" ADD COLUMN "auto_announce_maintenance" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "incident_templates" ADD CONSTRAINT "incident_templates_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_notices" ADD CONSTRAINT "maintenance_notices_window_id_maintenance_windows_id_fk" FOREIGN KEY ("window_id") REFERENCES "public"."maintenance_windows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "incident_templates_workspace_idx" ON "incident_templates" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "maintenance_notices_occurrence_idx" ON "maintenance_notices" USING btree ("occurrence_starts_at");