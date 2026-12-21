import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { notificationChannelType } from "./notification-channels";
import { workspaces } from "./workspaces";

/**
 * One row per notification send attempt (worker incident open/resolve, legacy
 * flat-field sends, API channel test-send and manual retries). The delivery
 * log is workspace-scoped and doubles as an operational audit trail.
 *
 * Snapshot semantics: channel id/name/type, monitor id and incident id are
 * stored as values (channel_type still uses the shared enum for typing) so
 * history survives channel/monitor deletion. channelId is cleared only for
 * legacy per-monitor flat-field sends (null). Retrying a row whose channel no
 * longer exists returns a clear `channel_deleted` error.
 *
 * `payload` is a sanitized, retryable snapshot (no channel secrets, redacted
 * URLs/tokens) built by @staysgreen/notifications. Retention is controlled by
 * NOTIFICATION_DELIVERY_RETENTION_DAYS (worker daily prune; 0 disables).
 */
export const notificationDeliveryEvent = pgEnum("notification_delivery_event", [
  "incident_opened",
  "incident_resolved",
  "incident_reminder",
  "test",
]);

export const notificationDeliveryStatus = pgEnum("notification_delivery_status", [
  "success",
  "failed",
]);

export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** Snapshot of the channel id; null for legacy flat-field sends. */
    channelId: uuid("channel_id"),
    channelName: text("channel_name").notNull(),
    channelType: notificationChannelType("channel_type").notNull(),
    monitorId: uuid("monitor_id"),
    incidentId: uuid("incident_id"),
    eventType: notificationDeliveryEvent("event_type").notNull(),
    status: notificationDeliveryStatus("status").notNull(),
    /** HTTP status of the final attempt when the channel made an HTTP request. */
    httpStatus: integer("http_status"),
    /** Sanitized, bounded error excerpt (never secrets/URLs with tokens). */
    errorMessage: text("error_message"),
    /** 1/2 for HTTP senders (single retry), 1 for e-mail, 0 if skipped/misconfigured. */
    attemptCount: integer("attempt_count").notNull().default(1),
    durationMs: integer("duration_ms").notNull().default(0),
    /** Sanitized retryable payload snapshot (see packages/notifications). */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** Original delivery id when this row came from a manual retry. */
    retriedFromId: uuid("retried_from_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("notification_deliveries_workspace_created_idx").on(table.workspaceId, table.createdAt),
    index("notification_deliveries_monitor_created_idx").on(table.monitorId, table.createdAt),
    index("notification_deliveries_incident_idx").on(table.incidentId),
    index("notification_deliveries_channel_created_idx").on(table.channelId, table.createdAt),
    index("notification_deliveries_retried_from_idx").on(table.retriedFromId),
  ],
);

export type NotificationDelivery = typeof notificationDeliveries.$inferSelect;
export type NewNotificationDelivery = typeof notificationDeliveries.$inferInsert;
