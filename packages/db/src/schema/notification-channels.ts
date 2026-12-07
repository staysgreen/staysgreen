import { relations, sql } from "drizzle-orm";
import {
  check,
  index,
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
 * indexable, self-documenting). Only the column matching `type` is set;
 * CHECK constraints keep the invariant enforceable at the DB level too.
 */
export const notificationChannelType = pgEnum("notification_channel_type", [
  "slack",
  "telegram",
  "email",
  "webhook",
  "discord",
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
     * the incident payload (same shape as the legacy per-monitor webhookUrl
     * field). Optionally HMAC-signed via webhook_secret.
     */
    webhookUrl: text("webhook_url"),
    /** webhook: optional HMAC secret — X-Monitoring-Signature: sha256=<hex> over the raw JSON body. */
    webhookSecret: text("webhook_secret"),
    /** discord: Discord incoming-webhook URL (https://discord.com/api/webhooks/...). Payload format differs from Slack ({ content } / { embeds }). */
    discordWebhookUrl: text("discord_webhook_url"),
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
