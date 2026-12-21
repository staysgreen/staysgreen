import { index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { incidentUpdateStatus } from "./incident-updates";
import { workspaces } from "./workspaces";

/**
 * Workspace-scoped reusable incident update templates ("Investigating",
 * "Identified", "Monitoring", "Resolved", customer-specific wording). The
 * dashboard quick-picks a template to prefill the status + message when
 * posting an incident timeline update; the operator can still edit both
 * before posting.
 */
export const incidentTemplates = pgTable(
  "incident_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    defaultStatus: incidentUpdateStatus("default_status").notNull().default("investigating"),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("incident_template_workspace_name_unique").on(table.workspaceId, table.name),
    index("incident_templates_workspace_idx").on(table.workspaceId),
  ],
);

export type IncidentTemplate = typeof incidentTemplates.$inferSelect;
export type NewIncidentTemplate = typeof incidentTemplates.$inferInsert;
