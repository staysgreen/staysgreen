import { pgTable, text, timestamp, uuid, unique, integer, boolean } from "drizzle-orm/pg-core";
import { users } from "./users";
import { workspaces } from "./workspaces";
import { monitors } from "./monitors";

export const statusPages = pgTable("status_pages", {
  id: uuid("id").defaultRandom().primaryKey(),
  // creator (nullable; ownership is via workspace)
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  // branding: uploaded logo URL (R2 object URL or API proxy path) + theme colors
  logoUrl: text("logo_url"),
  accentColor: text("accent_color"),
  backgroundColor: text("background_color"),
  // optional announcement banner text shown on the public page (plain text, max 500 chars)
  announcement: text("announcement"),
  // when true, the public page lists upcoming maintenance windows for its monitors
  showUpcomingMaintenance: boolean("show_upcoming_maintenance").notNull().default(false),
  /**
   * Publish maintenance-window announcements (start/end timeline entries,
   * RSS feed items and subscriber e-mails) automatically. Default true keeps
   * existing pages announcing maintenance without any configuration.
   */
  autoAnnounceMaintenance: boolean("auto_announce_maintenance").notNull().default(true),
  // visual theme id (classic | minimal | terminal | cards | warm; validated by the API)
  theme: text("theme").notNull().default("classic"),
  // appearance override: system (follow prefers-color-scheme) | light | dark
  themeMode: text("theme_mode").notNull().default("system"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Component groups on a status page: a titled section ("Infrastructure",
 * "Databases") that renders above its member monitors. Ordering is the
 * 0-based `position` (set via the groups reorder endpoint).
 */
export const statusPageGroups = pgTable("status_page_groups", {
  id: uuid("id").defaultRandom().primaryKey(),
  statusPageId: uuid("status_page_id")
    .notNull()
    .references(() => statusPages.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const statusPageMonitors = pgTable(
  "status_page_monitors",
  {
    statusPageId: uuid("status_page_id")
      .notNull()
      .references(() => statusPages.id, { onDelete: "cascade" }),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    // display order on the public page (0-based; set on every save)
    position: integer("position").notNull().default(0),
    // optional component group this monitor renders under (null = ungrouped);
    // deleting the group detaches its monitors via ON DELETE SET NULL
    groupId: uuid("group_id").references(() => statusPageGroups.id, {
      onDelete: "set null",
    }),
    // optional per-page overrides: a friendlier public label and a short
    // description; null/empty falls back to monitors.name / no description
    displayName: text("display_name"),
    description: text("description"),
  },
  (table) => [unique("status_page_monitor_unique").on(table.statusPageId, table.monitorId)],
);

/**
 * Custom domains attached to a status page. Ownership is proven via a DNS
 * TXT record at `_monitoring-verify.<domain>` containing the token.
 */
export const statusPageDomains = pgTable("status_page_domains", {
  id: uuid("id").defaultRandom().primaryKey(),
  statusPageId: uuid("status_page_id")
    .notNull()
    .references(() => statusPages.id, { onDelete: "cascade" }),
  domain: text("domain").notNull().unique(), // normalized: lowercase, no scheme/port/trailing dot
  status: text("status").notNull().default("pending"), // pending | verified | failed
  verificationToken: text("verification_token").notNull(),
  lastError: text("last_error"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type StatusPageDomain = typeof statusPageDomains.$inferSelect;
export type NewStatusPageDomain = typeof statusPageDomains.$inferInsert;

/**
 * Public "Subscribe to updates" subscribers (double opt-in). One row per
 * (page, e-mail); `token` is the secret bearer credential for the confirm
 * and unsubscribe links, regenerated on every resubscribe so old links die.
 */
export const statusPageSubscribers = pgTable(
  "status_page_subscribers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    statusPageId: uuid("status_page_id")
      .notNull()
      .references(() => statusPages.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    token: uuid("token").notNull().unique(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("status_page_subscriber_unique").on(table.statusPageId, table.email)],
);

export type StatusPageSubscriber = typeof statusPageSubscribers.$inferSelect;
export type NewStatusPageSubscriber = typeof statusPageSubscribers.$inferInsert;

export type StatusPage = typeof statusPages.$inferSelect;
export type NewStatusPage = typeof statusPages.$inferInsert;
export type StatusPageMonitor = typeof statusPageMonitors.$inferSelect;
export type StatusPageGroup = typeof statusPageGroups.$inferSelect;
export type NewStatusPageGroup = typeof statusPageGroups.$inferInsert;
