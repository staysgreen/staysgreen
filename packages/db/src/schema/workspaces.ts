import { boolean, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { users } from "./users";

export const workspaces = pgTable("workspaces", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  /**
   * Weekly uptime digest e-mail, workspace-level opt-in. Off by default so
   * self-host instances never send mail without an explicit choice.
   */
  digestEnabled: boolean("digest_enabled").notNull().default(false),
  /**
   * Send day, 0–6 following the JS getUTCDay() convention (0 = Sunday …
   * 6 = Saturday), default 1 = Monday. 0–6 (not ISO 1–7) so the worker can
   * compare it directly against `new Date().getUTCDay()` with no mapping.
   */
  digestDay: integer("digest_day").notNull().default(1),
  /**
   * Raw check-history retention in days. Null means "use the instance
   * default" (`CHECKS_RETENTION_DAYS`), so existing workspaces keep their
   * current behaviour until someone explicitly overrides it.
   */
  retentionDays: integer("retention_days"),
});

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"), // owner | admin | member | viewer
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("workspace_member_unique").on(table.workspaceId, table.userId)],
);

export const workspaceInvites = pgTable("workspace_invites", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role").notNull().default("member"),
  token: text("token").notNull().unique(),
  status: text("status").notNull().default("pending"), // pending | accepted | revoked
  invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type Workspace = typeof workspaces.$inferSelect;
export type WorkspaceMember = typeof workspaceMembers.$inferSelect;
export type WorkspaceInvite = typeof workspaceInvites.$inferSelect;
