import { relations, sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { monitors } from "./monitors";
import { workspaces } from "./workspaces";

/**
 * Relational notification channels. A channel is a workspace-scoped, named
 * destination ("Ops Slack", "On-call e-mail") that any number of monitors can
 * reference — replacing the old per-monitor flat columns
 * (notifyEmail/slackWebhookUrl/telegramChatId), which keep working during the
 * transition (see ARCHITECTURE.md §2 and the channels migration notes).
 *
 * Per-type config uses explicit columns (recommended over jsonb: typed,
 * indexable, self-documenting). Only the columns matching `type` are set;
 * CHECK constraints keep the invariant enforceable at the DB level too.
 */
export const notificationChannelType = pgEnum("notification_channel_type", [
  "slack",
  "telegram",
  "email",
  "webhook",
  "discord",
  "ntfy",
  "gotify",
  "teams",
  "pagerduty",
]);

/**
 * Per-channel delivery preference. `all` (default) keeps the previous
 * behavior — every lifecycle event is delivered; `down_only` channels only
 * receive incident openings (pure alerting destinations) and
 * `recovery_only` channels only receive resolutions (postmortem/audit
 * destinations). Enforced by a CHECK constraint; the API validates it as a
 * zod enum, the DB is the last line of defense.
 */
export const notifyOnValues = ["all", "down_only", "recovery_only"] as const;

export const notificationChannels = pgTable(
  "notification_channels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** Required human label, e.g. "Ops Slack". */
    name: text("name").notNull(),
    type: notificationChannelType("type").notNull(),
    /** slack: incoming-webhook URL (https://hooks.slack.com/...). */
    slackWebhookUrl: text("slack_webhook_url"),
    /** telegram: numeric chat id (bot token comes from TELEGRAM_BOT_TOKEN env). */
    telegramChatId: text("telegram_chat_id"),
    /** email: recipient address (SMTP config comes from env). */
    emailTo: text("email_to"),
    /**
     * webhook (generic): arbitrary HTTPS endpoint. Receives a JSON POST of
     * the incident payload (`{ event, monitor, outcome }`). Optionally
     * HMAC-signed via webhook_secret.
     */
    webhookUrl: text("webhook_url"),
    /** webhook: optional HMAC secret — X-Monitoring-Signature: sha256=<hex> over the raw JSON body. */
    webhookSecret: text("webhook_secret"),
    /** discord: Discord incoming-webhook URL (https://discord.com/api/webhooks/...). Payload format differs from Slack ({ content } / { embeds }). */
    discordWebhookUrl: text("discord_webhook_url"),
    /** ntfy: server base URL (https://ntfy.sh or a self-hosted instance). */
    ntfyServerUrl: text("ntfy_server_url"),
    /** ntfy: topic name ([A-Za-z0-9_-], 1-64 chars). Messages POST to {server}/{topic}. */
    ntfyTopic: text("ntfy_topic"),
    /** ntfy: optional access token, sent as Authorization: Bearer. */
    ntfyToken: text("ntfy_token"),
    /** ntfy: optional priority 1-5 (1 min … 5 max). */
    ntfyPriority: integer("ntfy_priority"),
    /** ntfy: optional comma-separated tags / emoji shortcodes (e.g. "warning,rotating_light"). */
    ntfyTags: text("ntfy_tags"),
    /** gotify: server base URL (http/https; self-hosted instances often use http). */
    gotifyServerUrl: text("gotify_server_url"),
    /** gotify: application token, sent as X-Gotify-Key to POST {server}/message. */
    gotifyAppToken: text("gotify_app_token"),
    /** gotify: optional message priority 0-10. */
    gotifyPriority: integer("gotify_priority"),
    /** teams: Microsoft Teams incoming-webhook / Power Automate workflow URL (secret capability URL). */
    teamsWebhookUrl: text("teams_webhook_url"),
    /** pagerduty: Events API v2 routing key (32-char integration key). */
    pagerdutyRoutingKey: text("pagerduty_routing_key"),
    /** Which lifecycle events this channel receives. Default 'all'. */
    notifyOn: text("notify_on", { enum: notifyOnValues }).notNull().default("all"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("notification_channels_workspace_id_idx").on(table.workspaceId),
    check(
      "notification_channels_slack_config",
      sql`${table.type} <> 'slack' OR ${table.slackWebhookUrl} is not null`,
    ),
    check(
      "notification_channels_telegram_config",
      sql`${table.type} <> 'telegram' OR ${table.telegramChatId} is not null`,
    ),
    check(
      "notification_channels_email_config",
      sql`${table.type} <> 'email' OR ${table.emailTo} is not null`,
    ),
    check(
      "notification_channels_webhook_config",
      sql`${table.type} <> 'webhook' OR ${table.webhookUrl} is not null`,
    ),
    check(
      "notification_channels_discord_config",
      sql`${table.type} <> 'discord' OR ${table.discordWebhookUrl} is not null`,
    ),
    // New enum values are added and used by these CHECK constraints in the
    // same migration transaction; casting the column to text lets PostgreSQL
    // validate the constraint before the enum value is committed (using the
    // new value as an enum literal in the same transaction is rejected).
    check(
      "notification_channels_ntfy_config",
      sql`${table.type}::text <> 'ntfy' OR (${table.ntfyServerUrl} is not null AND ${table.ntfyTopic} is not null)`,
    ),
    check(
      "notification_channels_gotify_config",
      sql`${table.type}::text <> 'gotify' OR (${table.gotifyServerUrl} is not null AND ${table.gotifyAppToken} is not null)`,
    ),
    check(
      "notification_channels_teams_config",
      sql`${table.type}::text <> 'teams' OR ${table.teamsWebhookUrl} is not null`,
    ),
    check(
      "notification_channels_pagerduty_config",
      sql`${table.type}::text <> 'pagerduty' OR ${table.pagerdutyRoutingKey} is not null`,
    ),
    check(
      "notification_channels_notify_on_valid",
      sql`${table.notifyOn} in ('all', 'down_only', 'recovery_only')`,
    ),
  ],
);

/**
 * Per-monitor channel selection (join table). Chosen over a
 * `monitors.notification_channel_ids uuid[]` because:
 * - FKs guarantee referential integrity both ways (deleting a channel or a
 *   monitor cannot leave dangling ids in an array);
 * - "which monitors use this channel?" (delete warning UI) is a plain indexed
 *   lookup instead of an array scan;
 * - the codebase already uses this pattern for status_page_monitors.
 */
export const monitorNotificationChannels = pgTable(
  "monitor_notification_channels",
  {
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => notificationChannels.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.monitorId, table.channelId] }),
    index("monitor_notification_channels_channel_id_idx").on(table.channelId),
  ],
);

export const notificationChannelsRelations = relations(notificationChannels, ({ many, one }) => ({
  workspace: one(workspaces, {
    fields: [notificationChannels.workspaceId],
    references: [workspaces.id],
  }),
  monitorLinks: many(monitorNotificationChannels),
}));

export const monitorNotificationChannelsRelations = relations(
  monitorNotificationChannels,
  ({ one }) => ({
    monitor: one(monitors, {
      fields: [monitorNotificationChannels.monitorId],
      references: [monitors.id],
    }),
    channel: one(notificationChannels, {
      fields: [monitorNotificationChannels.channelId],
      references: [notificationChannels.id],
    }),
  }),
);

export type NotificationChannel = typeof notificationChannels.$inferSelect;
export type NewNotificationChannel = typeof notificationChannels.$inferInsert;
