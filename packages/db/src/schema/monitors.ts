import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { workspaces } from "./workspaces";
import { checks } from "./checks";
import { incidents } from "./incidents";
import { notificationChannels } from "./notification-channels";
import type { HttpAssertion } from "../http-assertions";

export const monitorType = pgEnum("monitor_type", [
  "http",
  "tcp",
  "ping",
  "ssl",
  "dns",
  // dead-man's-switch monitor: the target reports in via GET/POST /v1/push/:token;
  // the worker never actively checks it, it only flags silence past the grace period
  "push",
  "grpc",
  "websocket",
  "whois",
  "smtp",
]);
export const monitorStatus = pgEnum("monitor_status", [
  "up",
  // reachable target whose responses are consistently slower than the
  // monitor's responseTimeThresholdMs (availability is still OK)
  "degraded",
  "down",
  "paused",
  "pending",
]);

export const monitors = pgTable(
  "monitors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // creator (nullable; ownership is via workspace)
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: monitorType("type").notNull().default("http"),
    target: text("target").notNull(), // URL for http, host for tcp/ping
    port: integer("port"),
    intervalSeconds: integer("interval_seconds").notNull().default(60),
    timeoutSeconds: integer("timeout_seconds").notNull().default(30),
    status: monitorStatus("status").notNull().default("pending"),
    // consecutive failures required before the monitor flips to "down" and an
    // incident opens (1 = old immediate behavior; flaky targets use 2-10)
    failureThreshold: integer("failure_threshold").notNull().default(1),
    // consecutive failed checks so far; persisted on the monitor row so worker
    // restarts (and multiple workers) don't lose the count
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    // response-time degradation: slow-but-successful check threshold in ms;
    // null = disabled. Only checks that report responseTimeMs participate.
    responseTimeThresholdMs: integer("response_time_threshold_ms"),
    // consecutive slow checks required before flipping to "degraded" (1–10)
    responseTimeThresholdConsecutive: integer("response_time_threshold_consecutive").notNull().default(3),
    // consecutive slow-but-successful checks so far; persisted like
    // consecutiveFailures so worker restarts do not lose the streak
    consecutiveSlow: integer("consecutive_slow").notNull().default(0),
    // regional consensus: how many distinct fresh regions must be failing
    // before the monitor flips down / opens an incident (1 = any region;
    // push monitors are region-less and keep the default 1)
    minFailedRegions: integer("min_failed_regions").notNull().default(1),
    notifyEmail: text("notify_email"), // optional: incident open/close e-mail recipient
    slackWebhookUrl: text("slack_webhook_url"), // optional: Slack incoming-webhook notifications
    telegramChatId: text("telegram_chat_id"), // optional: Telegram chat id (token comes from env)
    // ssl + whois options (other types leave them at their defaults)
    expiryReminderDays: integer("expiry_reminder_days"), // ssl cert or whois domain expiry warning window (days); null = disabled
    ignoreTlsErrors: boolean("ignore_tls_errors").notNull().default(false), // accept self-signed/invalid certs (ssl/grpc/websocket/smtp TLS)
    // last known certificate expiry, mirrored by the worker after each ssl check
    sslExpiresAt: timestamp("ssl_expires_at", { withTimezone: true }),
    // last known domain expiry, mirrored by the worker after each whois check
    domainExpiresAt: timestamp("domain_expires_at", { withTimezone: true }),
    // http-only: assert the response body contains (or does not contain) a
    // keyword. Matching is case-sensitive (documented in checks/http.ts).
    keyword: text("keyword"),
    invertKeyword: boolean("invert_keyword").default(false),
    // push-only (dead-man's switch): secret path segment of the public push URL.
    // Generated on create, rotatable via POST /v1/monitors/:id/regenerate-token.
    pushToken: uuid("push_token"),
    // push-only: last accepted heartbeat; null until the first ping arrives
    lastPushedAt: timestamp("last_pushed_at", { withTimezone: true }),
    // push-only: extra tolerance on top of interval_seconds. A push monitor is
    // flagged down when now - coalesce(last_pushed_at, created_at) exceeds
    // interval_seconds + grace_seconds; null = grace defaults to interval
    // (i.e. total allowed silence = 2 × interval). With a cron schedule this is
    // the tolerance after each expected run before it is considered missed.
    graceSeconds: integer("grace_seconds"),
    // push-only: optional 5-field cron schedule (minute hour day-of-month month
    // day-of-week). Null = the interval + grace silence rule above; non-null =
    // the worker only marks the monitor down after an expected run is missed
    // by grace_seconds. The schedule timezone is an IANA name (defaults UTC).
    cronExpression: text("cron_expression"),
    cronTimezone: text("cron_timezone"),
    // push-only: max seconds a started run may stay unfinished before the
    // monitor is flagged down. Null = interval_seconds + grace (the same
    // tolerated-silence window used for simple heartbeats).
    maxRunSeconds: integer("max_run_seconds"),
    // push-only: most recent start event (?event=start) and finish event
    // (?event=finish or the legacy single ping). A run is in progress when
    // last_started_at is newer than last_finished_at.
    lastStartedAt: timestamp("last_started_at", { withTimezone: true }),
    lastFinishedAt: timestamp("last_finished_at", { withTimezone: true }),
    // duration of the last completed start→finish run, in milliseconds
    lastDurationMs: integer("last_duration_ms"),
    // dns-only options. The record type is constrained to A/AAAA/CNAME/MX/TXT/NS
    // at the API validation layer (zod) rather than a pg enum, so adding new
    // record types never needs a migration.
    dnsRecordType: text("dns_record_type"),
    // optional assertion: the record value(s) the check must see to stay up
    // (see apps/monitor/src/checks/dns.ts for the matching semantics)
    dnsExpectedValue: text("dns_expected_value"),
    // grpc-only options
    // optional grpc.health.v1.Health/Check service name; null/empty = overall server health
    grpcService: text("grpc_service"),
    // true = TLS (https:// authority); false = plaintext h2c (http:// authority)
    grpcTls: boolean("grpc_tls").notNull().default(false),
    // whois-only: explicit WHOIS server hostname; null = discover via IANA referral
    whoisServer: text("whois_server"),
    // smtp-only: upgrade the EHLO session with STARTTLS when the server advertises it
    smtpStartTls: boolean("smtp_start_tls").notNull().default(false),
    // http + websocket request options. For websocket, only httpHeaders is used
    // (custom upgrade-request headers); the other http fields stay null.
    // http_method defaults to GET, http_body is forbidden with GET/HEAD,
    // http_expected_status defaults to "2xx" (compact spec grammar in
    // packages/db/src/http-status.ts), http_headers is a name→value object
    httpMethod: text("http_method"),
    httpHeaders: jsonb("http_headers").$type<Record<string, string>>(),
    httpBody: text("http_body"),
    httpExpectedStatus: text("http_expected_status"),
    // http-only structured response assertions (json_path/header/body_regex/
    // body_size), evaluated after the status assertion. null = none; the API
    // validates max 10 entries and per-type size limits (see http-assertions.ts).
    httpAssertions: jsonb("http_assertions").$type<HttpAssertion[]>(),
    // alert snooze: while snoozed_until > now() notifications are suppressed
    // (checks, status and incidents keep running); expired snoozes resume
    // automatically. null = not snoozed.
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    snoozedAt: timestamp("snoozed_at", { withTimezone: true }),
    snoozedBy: uuid("snoozed_by").references(() => users.id, { onDelete: "set null" }),
    snoozeReason: text("snooze_reason"),
    // alert reminder/escalation policy: repeat unacknowledged incident
    // notifications every N minutes (null = off), at most max_reminders
    // times; escalation_channel_id is notified with the first reminder.
    alertReminderMinutes: integer("alert_reminder_minutes"),
    maxReminders: integer("max_reminders").notNull().default(3),
    escalationChannelId: uuid("escalation_channel_id").references(
      (): AnyPgColumn => notificationChannels.id,
      { onDelete: "set null" },
    ),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("monitors_user_id_idx").on(table.userId),
    // push endpoint resolves monitors by token on every heartbeat — indexed unique
    uniqueIndex("monitors_push_token_idx").on(table.pushToken),
    check(
      "monitors_max_reminders_bounds",
      sql`${table.maxReminders} >= 1 and ${table.maxReminders} <= 10`,
    ),
    check(
      "monitors_alert_reminder_minutes_bounds",
      sql`${table.alertReminderMinutes} is null or (${table.alertReminderMinutes} >= 1 and ${table.alertReminderMinutes} <= 1440)`,
    ),
    check(
      "monitors_min_failed_regions_range",
      sql`${table.minFailedRegions} >= 1 AND ${table.minFailedRegions} <= 10`,
    ),
  ],
);

export const monitorsRelations = relations(monitors, ({ one, many }) => ({
  user: one(users, { fields: [monitors.userId], references: [users.id] }),
  incidents: many(incidents),
  checks: many(checks),
}));

export type Monitor = typeof monitors.$inferSelect;
export type NewMonitor = typeof monitors.$inferInsert;
