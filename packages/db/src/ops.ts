import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { Database } from "./index";
import {
  checks,
  incidentUpdates,
  incidents,
  monitorNotificationChannels,
  monitors,
  notificationChannels,
  notificationDeliveries,
  rollupState,
  statusPageMonitors,
  statusPages,
  users,
} from "./schema";
import { isMonitorInMaintenance } from "./maintenance";
import {
  confirmationWindowMs,
  decideRegionalConsensus,
  decideRegionState,
  type RegionIncidentDirective,
  type RegionIncidentKind,
  type RegionStateSnapshot,
  type RegionStatus,
} from "./regions";
import type {
  IncidentUpdate,
  Monitor,
  NewCheck,
  NotificationChannel,
  NotificationDelivery,
} from "./schema";

export interface CheckOutcome {
  ok: boolean;
  responseTimeMs: number | null;
  /**
   * True when the check succeeded but exceeded the monitor's configured
   * response-time threshold. Slow checks remain availability-OK; persisted on
   * the check row for UI clarity and the degraded state machine.
   */
  slow?: boolean;
  error?: string | null;
  /**
   * Warning/info message for successful checks (e.g. "certificate expires in
   * 12 days"); persisted on the check row's `message` column, null otherwise.
   */
  message?: string | null;
  /**
   * Latest known certificate expiry (ssl checks only). When set, the processor
   * mirrors it onto `monitors.ssl_expires_at` so the UI can show a badge
   * without querying checks.
   */
  sslExpiresAt?: Date | null;
  /**
   * Latest known domain registration expiry (whois checks only). Mirrored onto
   * `monitors.domain_expires_at` for the UI badge, same pattern as ssl.
   */
  domainExpiresAt?: Date | null;
}

export type Db = Database["db"];

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Extracts row arrays from raw `db.execute()` results (drizzle `{ rows }` or bare array fakes). */
function resultRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  const rows = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}

/** Maps a stored/in-returning region-state row to the pure snapshot shape. */
function mapRegionRow(r: Record<string, unknown>): RegionStateSnapshot {
  const rawStatus = r.status;
  const status: RegionStatus =
    rawStatus === "up" || rawStatus === "degraded" || rawStatus === "down"
      ? rawStatus
      : "pending";
  return {
    region: String(r.region),
    status,
    consecutiveFailures: Number(r.consecutive_failures ?? 0),
    consecutiveSlow: Number(r.consecutive_slow ?? 0),
    lastCheckedAt: r.last_checked_at ? new Date(r.last_checked_at as string) : null,
    lastOk: typeof r.last_ok === "boolean" ? r.last_ok : null,
    lastResponseTimeMs:
      r.last_response_time_ms == null || r.last_response_time_ms === ""
        ? null
        : Number(r.last_response_time_ms),
    lastError: (r.last_error as string | null) ?? null,
  };
}

// ---- uptime windows (24h / 7d / 30d) ----

export type UptimeWindow = "24h" | "7d" | "30d";

export interface UptimeBucket {
  /** Bucket start as ISO (UTC). */
  start: string;
  total: number;
  ok: number;
  /** null when the bucket has no checks (rendered as an empty slot). */
  uptime: number | null;
}

export interface UptimeWindows {
  h24: number | null;
  d7: number | null;
  d30: number | null;
}

/**
 * Pure: bucket boundaries covering a window, oldest first. The LAST bucket is
 * the current, still-incomplete one (hourly for 24h, UTC-day aligned otherwise)
 * — it gets its counts from raw checks, like getPublicMonitorStatus.
 */
export function bucketizeWindow(window: UptimeWindow, now: Date): Date[] {
  if (window === "24h") {
    const currentHour = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
    const first = currentHour - 23 * HOUR_MS;
    return Array.from({ length: 24 }, (_, i) => new Date(first + i * HOUR_MS));
  }
  const days = window === "7d" ? 7 : 30;
  // UTC midnight of the current day (epoch math; no timezone dependence).
  const currentDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const first = currentDay - (days - 1) * DAY_MS;
  return Array.from({ length: days }, (_, i) => new Date(first + i * DAY_MS));
}

/**
 * Buckets for one window, oldest first. Complete buckets come from
 * check_rollups_hourly; the current partial bucket comes from raw checks.
 * Empty buckets are still returned (total 0, uptime null).
 */
export async function getUptimeBuckets(
  db: Db,
  monitorId: string,
  window: UptimeWindow,
  now: Date = new Date(),
): Promise<UptimeBucket[]> {
  const buckets = bucketizeWindow(window, now);
  if (buckets.length === 0) return [];

  const first = buckets[0]!;
  const currentStart = buckets[buckets.length - 1]!.getTime();
  const currentEnd = currentStart + (window === "24h" ? HOUR_MS : DAY_MS);

  // Complete buckets from rollups. Daily windows group by UTC day index
  // (epoch math) instead of date_trunc, which truncates in the server
  // timezone and would misalign with the UTC bucket boundaries.
  const rollupRows =
    window === "24h"
      ? (((
          await db.execute(sql`
            SELECT hour AS bucket, total, ok
            FROM check_rollups_hourly
            WHERE monitor_id = ${monitorId}
              AND hour >= ${first.toISOString()}::timestamptz
              AND hour < ${new Date(currentStart).toISOString()}::timestamptz
          `)
        ).rows ?? []) as Record<string, unknown>[])
      : (((
          await db.execute(sql`
            SELECT ((extract(epoch FROM hour)::bigint / 86400))::int AS day_index,
                   coalesce(sum(total), 0)::int AS total,
                   coalesce(sum(ok), 0)::int AS ok
            FROM check_rollups_hourly
            WHERE monitor_id = ${monitorId}
              AND hour >= ${first.toISOString()}::timestamptz
              AND hour < ${new Date(currentStart).toISOString()}::timestamptz
            GROUP BY 1
          `)
        ).rows ?? []) as Record<string, unknown>[]);

  // Partial current bucket from raw checks (same pattern as
  // getPublicMonitorStatus); cast ::int — sum() over int returns bigint,
  // which pg hands back as a string.
  const rawResult = await db.execute(sql`
    SELECT count(*)::int AS total,
           coalesce(sum(case when ok then 1 else 0 end), 0)::int AS ok
    FROM checks
    WHERE monitor_id = ${monitorId}
      AND checked_at >= ${new Date(currentStart).toISOString()}::timestamptz
      AND checked_at < ${new Date(currentEnd).toISOString()}::timestamptz
  `);
  const rawRow = ((rawResult.rows ?? rawResult) as Record<string, unknown>[])[0];
  const rawTotal = Number(rawRow?.total ?? 0);
  const rawOk = Number(rawRow?.ok ?? 0);

  // Raw SQL returns snake_case columns; map explicitly (see claimDueMonitors).
  // pg hands timestamptz back as a string — parse with new Date(), never cast.
  const byStart = new Map<number, { total: number; ok: number }>();
  if (window === "24h") {
    for (const r of rollupRows) {
      byStart.set(new Date(r.bucket as string).getTime(), {
        total: Number(r.total ?? 0),
        ok: Number(r.ok ?? 0),
      });
    }
  } else {
    for (const r of rollupRows) {
      byStart.set(Number(r.day_index) * DAY_MS, { total: Number(r.total ?? 0), ok: Number(r.ok ?? 0) });
    }
  }

  return buckets.map((b) => {
    const startMs = b.getTime();
    const isCurrent = startMs === currentStart;
    const agg = isCurrent ? null : byStart.get(startMs);
    const total = isCurrent ? rawTotal : (agg?.total ?? 0);
    const ok = isCurrent ? rawOk : (agg?.ok ?? 0);
    return {
      start: b.toISOString(),
      total,
      ok,
      uptime: total > 0 ? Math.round((ok / total) * 100) : null,
    };
  });
}

function windowUptime(buckets: UptimeBucket[]): number | null {
  let total = 0;
  let ok = 0;
  for (const b of buckets) {
    total += b.total;
    ok += b.ok;
  }
  return total > 0 ? Math.round((ok / total) * 100) : null;
}

/**
 * Uptime percentages for all three windows, from rollups + the partial
 * current bucket (via getUptimeBuckets, so windows always agree with bars).
 */
export async function getMonitorUptimeWindows(
  db: Db,
  monitorId: string,
  now: Date = new Date(),
): Promise<UptimeWindows> {
  const [h24, d7, d30] = await Promise.all([
    getUptimeBuckets(db, monitorId, "24h", now),
    getUptimeBuckets(db, monitorId, "7d", now),
    getUptimeBuckets(db, monitorId, "30d", now),
  ]);
  return { h24: windowUptime(h24), d7: windowUptime(d7), d30: windowUptime(d30) };
}

/** Uptime % over the last 7 days (same rollup/raw split as the windows). */
export async function getMonitorUptime7d(db: Db, monitorId: string, now: Date = new Date()): Promise<number | null> {
  return windowUptime(await getUptimeBuckets(db, monitorId, "7d", now));
}

/**
 * Raw SQL RETURNING m.* yields snake_case columns; map explicitly to the
 * camelCase Monitor shape. Every raw-SQL monitor claim shares this mapper so
 * new columns can never silently go missing (a plain cast once produced NaN
 * timeouts in production).
 */
function mapMonitorRow(r: Record<string, unknown>): Monitor {
  return {
    id: r.id as string,
    userId: (r.user_id as string | null) ?? null,
    workspaceId: r.workspace_id as string,
    name: r.name as string,
    type: r.type as Monitor["type"],
    target: r.target as string,
    port: (r.port as number | null) ?? null,
    // numeric coercions: a NaN timeout/interval would break scheduling
    intervalSeconds: Number(r.interval_seconds ?? 60),
    timeoutSeconds: Number(r.timeout_seconds ?? 30),
    status: r.status as Monitor["status"],
    failureThreshold: Number(r.failure_threshold ?? 1),
    consecutiveFailures: Number(r.consecutive_failures ?? 0),
    minFailedRegions: Number(r.min_failed_regions ?? 1),
    responseTimeThresholdMs:
      r.response_time_threshold_ms == null ? null : Number(r.response_time_threshold_ms),
    responseTimeThresholdConsecutive: Number(r.response_time_threshold_consecutive ?? 3),
    consecutiveSlow: Number(r.consecutive_slow ?? 0),
    notifyEmail: (r.notify_email as string | null) ?? null,
    slackWebhookUrl: (r.slack_webhook_url as string | null) ?? null,
    telegramChatId: (r.telegram_chat_id as string | null) ?? null,
    expiryReminderDays: r.expiry_reminder_days != null ? Number(r.expiry_reminder_days) : null,
    ignoreTlsErrors: r.ignore_tls_errors === true,
    sslExpiresAt: r.ssl_expires_at ? new Date(r.ssl_expires_at as string) : null,
    domainExpiresAt: r.domain_expires_at ? new Date(r.domain_expires_at as string) : null,
    keyword: (r.keyword as string | null) ?? null,
    invertKeyword: (r.invert_keyword as boolean | null) ?? false,
    pushToken: (r.push_token as string | null) ?? null,
    lastPushedAt: r.last_pushed_at ? new Date(r.last_pushed_at as string) : null,
    graceSeconds: r.grace_seconds != null ? Number(r.grace_seconds) : null,
    cronExpression: (r.cron_expression as string | null) ?? null,
    cronTimezone: (r.cron_timezone as string | null) ?? null,
    maxRunSeconds: r.max_run_seconds != null ? Number(r.max_run_seconds) : null,
    lastStartedAt: r.last_started_at ? new Date(r.last_started_at as string) : null,
    lastFinishedAt: r.last_finished_at ? new Date(r.last_finished_at as string) : null,
    lastDurationMs: r.last_duration_ms != null ? Number(r.last_duration_ms) : null,
    dnsRecordType: (r.dns_record_type as string | null) ?? null,
    dnsExpectedValue: (r.dns_expected_value as string | null) ?? null,
    grpcService: (r.grpc_service as string | null) ?? null,
    grpcTls: r.grpc_tls === true,
    whoisServer: (r.whois_server as string | null) ?? null,
    smtpStartTls: r.smtp_start_tls === true,
    // jsonb comes back as a parsed object; defensive cast (validation keeps it
    // a flat string→string map)
    httpMethod: (r.http_method as string | null) ?? null,
    httpHeaders: (r.http_headers as Record<string, string> | null) ?? null,
    httpBody: (r.http_body as string | null) ?? null,
    httpExpectedStatus: (r.http_expected_status as string | null) ?? null,
    httpAssertions: (r.http_assertions as Monitor["httpAssertions"] | null) ?? null,
    snoozedUntil: r.snoozed_until ? new Date(r.snoozed_until as string) : null,
    snoozedAt: r.snoozed_at ? new Date(r.snoozed_at as string) : null,
    snoozedBy: (r.snoozed_by as string | null) ?? null,
    snoozeReason: (r.snooze_reason as string | null) ?? null,
    alertReminderMinutes:
      r.alert_reminder_minutes != null ? Number(r.alert_reminder_minutes) : null,
    maxReminders: Number(r.max_reminders ?? 3),
    escalationChannelId: (r.escalation_channel_id as string | null) ?? null,
    lastCheckedAt: r.last_checked_at ? new Date(r.last_checked_at as string) : null,
    createdAt: r.created_at ? new Date(r.created_at as string) : new Date(0),
  };
}

/**
 * Claims due monitors for check execution.
 *
 * Uses FOR UPDATE SKIP LOCKED so multiple workers can run concurrently
 * without double-checking the same monitor (each claim stamps
 * last_checked_at = now() as the lock).
 */
export async function claimDueMonitors(db: Db, limit = 50): Promise<Monitor[]> {
  const result = await db.execute(sql`
    WITH due AS (
      SELECT id FROM monitors
      WHERE status <> 'paused'
        AND type <> 'push'
        AND (last_checked_at IS NULL
             OR last_checked_at + make_interval(secs => interval_seconds) <= now())
      ORDER BY last_checked_at NULLS FIRST
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE monitors m
    SET last_checked_at = now()
    FROM due
    WHERE m.id = due.id
    RETURNING m.*
  `);
  const rows = (result.rows ?? result) as Record<string, unknown>[];
  return rows.map(mapMonitorRow);
}

/**
 * Claims due monitors for ONE region (`PROBE_REGION`) in regional mode.
 *
 * Each (monitor, region) pair gets its own schedule row in
 * monitor_probe_schedules; a monitor is due in a region when that row is
 * missing or `last_claimed_at + interval_seconds <= now()`. The monitor row is
 * locked with `FOR UPDATE OF m SKIP LOCKED`: two workers in the same region
 * serialize on the monitor row and schedule upsert, while workers in different
 * regions keep independent due times and each check every monitor.
 */
export async function claimDueMonitorsForRegion(
  db: Db,
  region: string,
  limit = 50,
): Promise<Monitor[]> {
  const result = await db.execute(sql`
    WITH due AS (
      SELECT m.id
      FROM monitors m
      LEFT JOIN monitor_probe_schedules s
        ON s.monitor_id = m.id AND s.region = ${region}
      WHERE m.status <> 'paused'
        AND m.type <> 'push'
        AND (
          s.monitor_id IS NULL
          OR s.last_claimed_at + make_interval(secs => m.interval_seconds) <= now()
        )
      ORDER BY s.last_claimed_at NULLS FIRST, m.last_checked_at NULLS FIRST
      LIMIT ${limit}
      FOR UPDATE OF m SKIP LOCKED
    ),
    claimed AS (
      INSERT INTO monitor_probe_schedules (monitor_id, region, last_claimed_at)
      SELECT id, ${region}, now() FROM due
      ON CONFLICT (monitor_id, region) DO UPDATE
        SET last_claimed_at = EXCLUDED.last_claimed_at
      RETURNING monitor_id
    )
    UPDATE monitors m
    SET last_checked_at = now()
    FROM claimed c
    WHERE m.id = c.monitor_id
    RETURNING m.*
  `);
  return resultRows(result).map(mapMonitorRow);
}

/**
 * Claims push (heartbeat) monitors that need a worker-side evaluation:
 *
 * 1. OVERDUE (interval mode, cron_expression IS NULL) — silence exceeded
 *    interval_seconds + grace_seconds (grace defaults to interval, i.e. 2 ×
 *    interval total), or a started run exceeded max_run_seconds (default
 *    interval + grace). Re-evaluated at most once per interval so repeated
 *    evaluations count toward failureThreshold like failed checks of other
 *    monitor types.
 * 2. SCHEDULE (cron_expression IS NOT NULL) — evaluated once per interval;
 *    the pure schedule helper decides whether the latest expected run is
 *    still inside its grace window, missed, or satisfied. Cron expressions
 *    stay out of SQL so timezone/DST semantics live in one tested module.
 * 3. EVENT / RECOVERED — a heartbeat (last_pushed_at), start
 *    (last_started_at) or finish (last_finished_at) arrived since the last
 *    evaluation. The ping endpoint itself only records events; incident
 *    open/close always happen here through the same path as every other type.
 *
 * last_checked_at doubles as the lock stamp (same pattern as claimDueMonitors).
 */
export async function claimLatePushMonitors(db: Db, limit = 50): Promise<Monitor[]> {
  const result = await db.execute(sql`
    WITH due AS (
      SELECT id FROM monitors
      WHERE type = 'push'
        AND status <> 'paused'
        AND (
          (last_pushed_at IS NOT NULL
           AND (last_checked_at IS NULL OR last_pushed_at > last_checked_at))
          OR (last_started_at IS NOT NULL
              AND (last_checked_at IS NULL OR last_started_at > last_checked_at))
          OR (last_finished_at IS NOT NULL
              AND (last_checked_at IS NULL OR last_finished_at > last_checked_at))
          OR (
            cron_expression IS NOT NULL
            AND (last_checked_at IS NULL
                 OR last_checked_at + make_interval(secs => interval_seconds) <= now())
          )
          OR (
            cron_expression IS NULL
            AND (
              (
                (last_started_at IS NULL
                 OR (last_finished_at IS NOT NULL AND last_finished_at >= last_started_at))
                AND now() - coalesce(last_pushed_at, created_at)
                  > make_interval(secs => interval_seconds + coalesce(grace_seconds, interval_seconds))
                AND (last_checked_at IS NULL
                     OR last_checked_at + make_interval(secs => interval_seconds) <= now())
              )
              OR (
                last_started_at IS NOT NULL
                AND (last_finished_at IS NULL OR last_started_at > last_finished_at)
                AND now() - last_started_at
                  > make_interval(secs => coalesce(max_run_seconds, interval_seconds + coalesce(grace_seconds, interval_seconds)))
                AND (last_checked_at IS NULL
                     OR last_checked_at + make_interval(secs => interval_seconds) <= now())
              )
            )
          )
        )
      ORDER BY last_checked_at NULLS FIRST
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE monitors m
    SET last_checked_at = now()
    FROM due
    WHERE m.id = due.id
    RETURNING m.*
  `);
  const rows = (result.rows ?? result) as Record<string, unknown>[];
  // Same explicit snake_case mapping as claimDueMonitors (raw SQL).
  return rows.map(mapMonitorRow);
}

/**
 * A reminder due for delivery, claimed atomically by `claimDueReminders`.
 * `reminderNumber` is 1-based and already persisted in incidents.reminders_sent.
 */
export interface DueReminder {
  incidentId: string;
  monitor: Monitor;
  reminderNumber: number;
  incidentKind: "availability" | "performance";
  incidentMessage: string | null;
  incidentStartedAt: Date;
  nextReminderAt: Date | null;
}

/**
 * Atomically claims due incident reminders.
 *
 * Uses FOR UPDATE OF i SKIP LOCKED so multiple workers never claim the same
 * reminder. The UPDATE both increments `reminders_sent` (at-most-once claim)
 * and advances `next_reminder_at` to now() + the monitor's interval (or null
 * once max_reminders is reached), so a crashed worker skips rather than
 * duplicates. Conditions:
 * - open + unacknowledged incidents only (ack/resolve stops reminders)
 * - monitors with alert_reminder_minutes set and reminders remaining
 * - snoozed monitors are skipped (the due row stays queued and resumes after
 *   the snooze expires)
 * Raw SQL returns snake_case rows; monitor + incident fields are mapped
 * explicitly (see mapMonitorRow).
 */
export async function claimDueReminders(db: Db, limit = 50): Promise<DueReminder[]> {
  const result = await db.execute(sql`
    WITH due AS (
      SELECT i.id
      FROM incidents i
      JOIN monitors m ON m.id = i.monitor_id
      WHERE i.resolved_at IS NULL
        AND i.acknowledged_at IS NULL
        AND i.next_reminder_at IS NOT NULL
        AND i.next_reminder_at <= now()
        AND m.alert_reminder_minutes IS NOT NULL
        AND m.max_reminders > 0
        AND i.reminders_sent < m.max_reminders
        AND (m.snoozed_until IS NULL OR m.snoozed_until <= now())
      ORDER BY i.next_reminder_at ASC
      LIMIT ${limit}
      FOR UPDATE OF i SKIP LOCKED
    )
    UPDATE incidents i
    SET reminders_sent = i.reminders_sent + 1,
        last_reminded_at = now(),
        next_reminder_at = CASE
          WHEN i.reminders_sent + 1 >= m.max_reminders THEN NULL
          ELSE now() + make_interval(mins => m.alert_reminder_minutes)
        END
    FROM due, monitors m
    WHERE i.id = due.id AND m.id = i.monitor_id
    RETURNING i.id AS incident_id,
              i.kind AS incident_kind,
              i.reminders_sent AS reminder_number,
              i.started_at AS incident_started_at,
              i.message AS incident_message,
              i.next_reminder_at,
              m.*
  `);
  const rows = (result.rows ?? result) as Record<string, unknown>[];
  return rows.map((r) => ({
    incidentId: r.incident_id as string,
    monitor: mapMonitorRow(r),
    reminderNumber: Number(r.reminder_number ?? 1),
    incidentKind: r.incident_kind === "performance" ? "performance" : "availability",
    incidentMessage: (r.incident_message as string | null) ?? null,
    incidentStartedAt: r.incident_started_at
      ? new Date(r.incident_started_at as string)
      : new Date(0),
    nextReminderAt: r.next_reminder_at ? new Date(r.next_reminder_at as string) : null,
  }));
}

/** Column patch accepted by recordPushEvent. */
export type PushEventPatch = Partial<
  Pick<Monitor, "lastStartedAt" | "lastFinishedAt" | "lastPushedAt" | "lastDurationMs">
>;

/**
 * Records an accepted push event: an ok check row (response time null;
 * optional operator message from ?msg=) plus the event-specific monitor
 * timestamp patch (start, finish/legacy ping, duration). The ping endpoint
 * only ever records — status/incident transitions belong to the worker's
 * expiry evaluation (see claimLatePushMonitors).
 */
export async function recordPushEvent(
  db: Db,
  monitorId: string,
  message: string | null,
  patch: PushEventPatch,
): Promise<void> {
  await recordCheck(db, monitorId, { ok: true, responseTimeMs: null, message });
  await db.update(monitors).set(patch).where(eq(monitors.id, monitorId));
}

/**
 * Backwards-compatible single-ping helper: records the check and stamps both
 * last_pushed_at and last_finished_at (legacy pings count as a finish).
 */
export async function recordPushPing(
  db: Db,
  monitorId: string,
  message: string | null,
  pushedAt: Date = new Date(),
): Promise<void> {
  await recordPushEvent(db, monitorId, message, {
    lastPushedAt: pushedAt,
    lastFinishedAt: pushedAt,
  });
}

export async function recordCheck(
  db: Db,
  monitorId: string,
  outcome: CheckOutcome,
  region?: string | null,
): Promise<void> {
  // Failed checks persist their human-readable failure reason in `message`
  // (e.g. "expected 2xx, got 500" or an assertion failure) so the dashboard
  // check history can show why the check failed. Successful checks keep their
  // optional info/warning message (e.g. certificate expiry).
  const message = outcome.ok
    ? (outcome.message ?? null)
    : (outcome.error ?? outcome.message ?? null);
  const row: NewCheck = {
    monitorId,
    ok: outcome.ok,
    responseTimeMs: outcome.responseTimeMs,
    slow: outcome.slow ?? false,
    message,
    // Region-less checks (legacy single-worker mode + push heartbeats) omit
    // the column so existing rows/tests keep their original shape.
    ...(region ? { region } : {}),
  };
  await db.insert(checks).values(row);
}

// ---- regional multi-probe state ----

/** One region's state row as inserted/updated by a regional worker. */
export interface RegionStateUpsert {
  monitorId: string;
  region: string;
  status: RegionStatus;
  consecutiveFailures: number;
  consecutiveSlow: number;
  lastCheckedAt: Date;
  lastOk: boolean;
  lastResponseTimeMs: number | null;
  lastError: string | null;
}

/**
 * Inserts or updates one monitor's per-region state row (upsert on the
 * (monitor_id, region) primary key) and maps the returned snake_case row
 * field-by-field. Called inside applyRegionalCheck's transaction.
 */
export async function upsertMonitorRegionState(
  db: Db,
  input: RegionStateUpsert,
): Promise<RegionStateSnapshot> {
  const result = await db.execute(sql`
    INSERT INTO monitor_region_states
      (monitor_id, region, status, consecutive_failures, consecutive_slow,
       last_checked_at, last_ok, last_response_time_ms, last_error)
    VALUES (
      ${input.monitorId}::uuid,
      ${input.region},
      ${input.status}::monitor_status,
      ${input.consecutiveFailures},
      ${input.consecutiveSlow},
      ${input.lastCheckedAt.toISOString()}::timestamptz,
      ${input.lastOk},
      ${input.lastResponseTimeMs},
      ${input.lastError}
    )
    ON CONFLICT (monitor_id, region) DO UPDATE SET
      status = EXCLUDED.status,
      consecutive_failures = EXCLUDED.consecutive_failures,
      consecutive_slow = EXCLUDED.consecutive_slow,
      last_checked_at = EXCLUDED.last_checked_at,
      last_ok = EXCLUDED.last_ok,
      last_response_time_ms = EXCLUDED.last_response_time_ms,
      last_error = EXCLUDED.last_error
    RETURNING region, status, consecutive_failures, consecutive_slow,
              last_checked_at, last_ok, last_response_time_ms, last_error
  `);
  const row = resultRows(result)[0];
  if (!row) {
    return {
      region: input.region,
      status: input.status,
      consecutiveFailures: input.consecutiveFailures,
      consecutiveSlow: input.consecutiveSlow,
      lastCheckedAt: input.lastCheckedAt,
      lastOk: input.lastOk,
      lastResponseTimeMs: input.lastResponseTimeMs,
      lastError: input.lastError,
    };
  }
  return mapRegionRow(row);
}

/** All stored per-region states for a monitor, ordered by region name. */
export async function listMonitorRegionStates(
  db: Db,
  monitorId: string,
): Promise<RegionStateSnapshot[]> {
  const result = await db.execute(sql`
    SELECT region, status, consecutive_failures, consecutive_slow,
           last_checked_at, last_ok, last_response_time_ms, last_error
    FROM monitor_region_states
    WHERE monitor_id = ${monitorId}::uuid
    ORDER BY region ASC
  `);
  return resultRows(result).map(mapRegionRow);
}

export interface RegionalCheckTransition {
  region: string;
  regionStatus: RegionStatus;
  regionConsecutiveFailures: number;
  regionConsecutiveSlow: number;
  /** Global monitor status after consensus. */
  status: Monitor["status"];
  consecutiveFailures: number;
  consecutiveSlow: number;
  incident: "open" | "close" | null;
  incidentKind: RegionIncidentKind | null;
  incidents: RegionIncidentDirective[];
  failedRegions: string[];
  degradedRegions: string[];
  activeRegions: string[];
}

/**
 * Applies one regional check outcome to the per-region state and recomputes
 * global consensus ATOMICALLY in a single transaction:
 *
 * 1. lock the monitor row (`FOR UPDATE`) — serializes every region evaluating
 *    the same monitor, so only one region can observe a status transition and
 *    two regions can never double-open an incident;
 * 2. load that monitor's region states, compute the region's threshold /
 *    degradation transition and upsert its row (counters persist across
 *    worker restarts);
 * 3. compute global consensus (decideRegionalConsensus) over fresh regions;
 * 4. persist monitor status + aggregate failure/slow counts when changed
 *    (paused monitors are left untouched).
 *
 * The returned `incidents` directives mirror the legacy decideWithThreshold
 * shape so the worker processor's shared incident/notification pipeline
 * (reminders, snooze, delivery log, subscribers) handles them identically.
 * Incidents are opened/resolved by the processor only for the directives
 * returned here; the serialized monitor lock guarantees only one region
 * receives an opening directive.
 */
export async function applyRegionalCheck(
  db: Db,
  input: {
    monitorId: string;
    region: string;
    outcome: CheckOutcome;
    now?: Date;
  },
): Promise<RegionalCheckTransition | null> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;

    const monitorResult = await tx.execute(sql`
      SELECT id, status, consecutive_failures, consecutive_slow,
             failure_threshold, min_failed_regions, interval_seconds,
             timeout_seconds, response_time_threshold_ms,
             response_time_threshold_consecutive
      FROM monitors
      WHERE id = ${input.monitorId}::uuid
      FOR UPDATE
    `);
    const mr = resultRows(monitorResult)[0];
    if (!mr) return null;

    const monitorStatus = mr.status as Monitor["status"];
    const previousFailures = Number(mr.consecutive_failures ?? 0);
    const previousSlow = Number(mr.consecutive_slow ?? 0);
    const failureThreshold = Number(mr.failure_threshold ?? 1);
    const minFailedRegions = Number(mr.min_failed_regions ?? 1);
    const intervalSeconds = Number(mr.interval_seconds ?? 60);
    const timeoutSeconds = Number(mr.timeout_seconds ?? 30);
    const responseTimeThresholdMs =
      mr.response_time_threshold_ms == null ? null : Number(mr.response_time_threshold_ms);
    const responseTimeThresholdConsecutive = Number(
      mr.response_time_threshold_consecutive ?? 3,
    );

    const existingStates = await listMonitorRegionStates(txDb, input.monitorId);
    const currentRegion = existingStates.find((s) => s.region === input.region) ?? null;
    const regionDecision = decideRegionState(
      currentRegion
        ? {
            status: currentRegion.status,
            consecutiveFailures: currentRegion.consecutiveFailures,
            consecutiveSlow: currentRegion.consecutiveSlow,
          }
        : null,
      input.outcome.ok,
      failureThreshold,
      input.outcome.responseTimeMs,
      responseTimeThresholdMs,
      responseTimeThresholdConsecutive,
    );
    const savedRegion = await upsertMonitorRegionState(txDb, {
      monitorId: input.monitorId,
      region: input.region,
      status: regionDecision.status,
      consecutiveFailures: regionDecision.consecutiveFailures,
      consecutiveSlow: regionDecision.consecutiveSlow,
      lastCheckedAt: now,
      lastOk: input.outcome.ok,
      lastResponseTimeMs: input.outcome.responseTimeMs,
      lastError: input.outcome.ok ? null : (input.outcome.error ?? "failed"),
    });

    const updatedStates = [
      ...existingStates.filter((s) => s.region !== input.region),
      savedRegion,
    ];
    const consensus = decideRegionalConsensus({
      currentStatus: monitorStatus,
      regionStates: updatedStates,
      now,
      minFailedRegions,
      windowMs: confirmationWindowMs({
        intervalSeconds,
        timeoutSeconds,
        failureThreshold,
        responseTimeThresholdMs,
        responseTimeThresholdConsecutive,
      }),
    });

    if (
      monitorStatus !== "paused" &&
      (consensus.status !== monitorStatus ||
        consensus.consecutiveFailures !== previousFailures ||
        consensus.consecutiveSlow !== previousSlow)
    ) {
      await tx.execute(sql`
        UPDATE monitors
        SET status = ${consensus.status}::monitor_status,
            consecutive_failures = ${consensus.consecutiveFailures},
            consecutive_slow = ${consensus.consecutiveSlow}
        WHERE id = ${input.monitorId}::uuid
      `);
    }

    return {
      region: input.region,
      regionStatus: savedRegion.status,
      regionConsecutiveFailures: savedRegion.consecutiveFailures,
      regionConsecutiveSlow: savedRegion.consecutiveSlow,
      status: consensus.status as Monitor["status"],
      consecutiveFailures: consensus.consecutiveFailures,
      consecutiveSlow: consensus.consecutiveSlow,
      incident: consensus.incident,
      incidentKind: consensus.incidentKind,
      incidents: consensus.incidents,
      failedRegions: consensus.failedRegions,
      degradedRegions: consensus.degradedRegions,
      activeRegions: consensus.activeRegions,
    };
  });
}

/** Mirrors the latest known certificate expiry onto the monitor row (ssl only). */
export async function setMonitorSslExpiry(
  db: Db,
  monitorId: string,
  expiresAt: Date | null,
): Promise<void> {
  await db.update(monitors).set({ sslExpiresAt: expiresAt }).where(eq(monitors.id, monitorId));
}

/** Mirrors the latest known domain expiry onto the monitor row (whois only). */
export async function setMonitorDomainExpiry(
  db: Db,
  monitorId: string,
  expiresAt: Date | null,
): Promise<void> {
  await db.update(monitors).set({ domainExpiresAt: expiresAt }).where(eq(monitors.id, monitorId));
}

export async function listActiveMonitors(db: Db) {
  return db.select().from(monitors).where(ne(monitors.status, "paused"));
}

export async function getMonitorById(db: Db, monitorId: string) {
  const rows = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
  return rows[0] ?? null;
}

export async function setMonitorStatus(
  db: Db,
  monitorId: string,
  status: (typeof monitors.$inferSelect)["status"],
): Promise<void> {
  await db.update(monitors).set({ status }).where(eq(monitors.id, monitorId));
}

/**
 * Persists status + consecutive-failure count in ONE update — the counter must
 * survive worker restarts, and a single UPDATE is atomic without needing an
 * explicit transaction around it.
 */
export async function setMonitorCheckState(
  db: Db,
  monitorId: string,
  patch: {
    status: (typeof monitors.$inferSelect)["status"];
    consecutiveFailures: number;
    consecutiveSlow?: number;
  },
): Promise<void> {
  await db.update(monitors).set(patch).where(eq(monitors.id, monitorId));
}

export async function openIncident(
  db: Db,
  monitorId: string,
  message: string | null,
  kind: (typeof incidents.$inferSelect)["kind"] = "availability",
  options: { nextReminderAt?: Date | null } = {},
): Promise<string | null> {
  const rows = await db
    .insert(incidents)
    .values({
      monitorId,
      kind,
      message,
      nextReminderAt: options.nextReminderAt ?? null,
    })
    .returning({ id: incidents.id });
  return rows[0]?.id ?? null;
}

/**
 * Synthetic "resolved" update appended by the worker when it auto-closes an
 * incident the team has communicated about — system entry (user_id null) so
 * public timelines close cleanly. Incidents with no updates stay silent.
 */
export const AUTO_RESOLVE_UPDATE_MESSAGE =
  "The monitor is up again — incident resolved automatically by the monitoring system.";

/** Synthetic update when a performance (degraded) incident recovers to normal. */
export const AUTO_RESOLVE_PERFORMANCE_UPDATE_MESSAGE =
  "Response times are back to normal — incident resolved automatically by the monitoring system.";

/** Synthetic update when a performance incident is resolved because the monitor went down. */
export const AUTO_RESOLVE_PERFORMANCE_SUPERSEDED_MESSAGE =
  "The monitor is now down — performance incident resolved automatically by the monitoring system.";

export interface ResolveOpenIncidentsOptions {
  /** Only resolve open incidents of this kind (default: all kinds). */
  kind?: (typeof incidents.$inferSelect)["kind"];
  /** Synthetic timeline update appended when a timeline exists (default AUTO_RESOLVE_UPDATE_MESSAGE). */
  message?: string;
}

/**
 * Resolves every open incident of a monitor. Only resolvedAt is set on
 * resolve — operator fields (acknowledgedAt/by, notes) must survive so the
 * incident history stays intact.
 *
 * Timeline tie-in (implemented here, the single resolve path shared by the
 * worker processor and push-expiry handling): an open incident that has at
 * least one timeline update gets a synthetic "resolved" update (user_id
 * null) unless its latest update is already an operator-posted "resolved".
 * Incidents without updates don't get noise added.
 */
export async function resolveOpenIncidents(
  db: Db,
  monitorId: string,
  options: ResolveOpenIncidentsOptions = {},
): Promise<string[]> {
  const conditions = [eq(incidents.monitorId, monitorId), isNull(incidents.resolvedAt)];
  if (options.kind) conditions.push(eq(incidents.kind, options.kind));
  const open = await db
    .select({ id: incidents.id })
    .from(incidents)
    .where(and(...conditions));

  for (const incident of open) {
    const last = await db
      .select({ status: incidentUpdates.status })
      .from(incidentUpdates)
      .where(eq(incidentUpdates.incidentId, incident.id))
      .orderBy(desc(incidentUpdates.createdAt))
      .limit(1);
    // no updates → no noise; latest update already "resolved" → nothing to add
    if (last.length === 0 || last[0]!.status === "resolved") continue;
    await db.insert(incidentUpdates).values({
      incidentId: incident.id,
      userId: null,
      status: "resolved",
      message: options.message ?? AUTO_RESOLVE_UPDATE_MESSAGE,
    });
  }

  await db
    .update(incidents)
    .set({ resolvedAt: new Date(), nextReminderAt: null })
    .where(and(...conditions));
  return open.map((incident) => incident.id);
}

// ---- incident timeline updates ----

export type IncidentUpdateStatus = IncidentUpdate["status"];

/** Timeline update as served to the dashboard and public history. */
export interface IncidentUpdateItem {
  id: string;
  incidentId: string;
  /** Author id; null for system-generated updates (auto-resolve). */
  userId: string | null;
  /** Display name of the author; null for system-generated updates. */
  authorName: string | null;
  status: IncidentUpdateStatus;
  message: string;
  /** ISO (UTC). */
  createdAt: string;
}

function mapUpdateRow(r: {
  id: string;
  incidentId: string;
  userId: string | null;
  authorName: string | null;
  status: IncidentUpdateStatus;
  message: string;
  createdAt: Date;
}): IncidentUpdateItem {
  return {
    id: r.id,
    incidentId: r.incidentId,
    userId: r.userId,
    authorName: r.authorName,
    status: r.status,
    message: r.message,
    createdAt: r.createdAt.toISOString(),
  };
}

function updateSelection() {
  return {
    id: incidentUpdates.id,
    incidentId: incidentUpdates.incidentId,
    userId: incidentUpdates.userId,
    authorName: users.name,
    status: incidentUpdates.status,
    message: incidentUpdates.message,
    createdAt: incidentUpdates.createdAt,
  };
}

/**
 * Timeline of one incident. `order: "desc"` (default) is newest-first for the
 * dashboard; `"asc"` gives the chronological order shown publicly.
 */
export async function listIncidentUpdates(
  db: Db,
  incidentId: string,
  order: "asc" | "desc" = "desc",
): Promise<IncidentUpdateItem[]> {
  const rows = await db
    .select(updateSelection())
    .from(incidentUpdates)
    .leftJoin(users, eq(incidentUpdates.userId, users.id))
    .where(eq(incidentUpdates.incidentId, incidentId))
    .orderBy(order === "asc" ? asc(incidentUpdates.createdAt) : desc(incidentUpdates.createdAt));
  return rows.map(mapUpdateRow);
}

export async function insertIncidentUpdate(
  db: Db,
  input: { incidentId: string; userId: string | null; status: IncidentUpdateStatus; message: string },
): Promise<IncidentUpdateItem> {
  const [inserted] = await db
    .insert(incidentUpdates)
    .values({ incidentId: input.incidentId, userId: input.userId, status: input.status, message: input.message })
    .returning();
  let authorName: string | null = null;
  if (input.userId) {
    const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, input.userId)).limit(1);
    authorName = user?.name ?? null;
  }
  return {
    id: inserted!.id,
    incidentId: inserted!.incidentId,
    userId: inserted!.userId,
    authorName,
    status: inserted!.status,
    message: inserted!.message,
    createdAt: inserted!.createdAt.toISOString(),
  };
}

/** Timeline updates for several incidents, oldest→newest within each incident. */
export async function listIncidentUpdatesForIncidents(
  db: Db,
  incidentIds: string[],
): Promise<IncidentUpdateItem[]> {
  if (incidentIds.length === 0) return [];
  const rows = await db
    .select(updateSelection())
    .from(incidentUpdates)
    .leftJoin(users, eq(incidentUpdates.userId, users.id))
    .where(inArray(incidentUpdates.incidentId, incidentIds))
    .orderBy(asc(incidentUpdates.createdAt));
  return rows.map(mapUpdateRow);
}

export async function listRecentChecks(db: Db, monitorId: string, limit: number) {
  return db
    .select()
    .from(checks)
    .where(eq(checks.monitorId, monitorId))
    .orderBy(desc(checks.checkedAt))
    .limit(limit);
}

export async function listRecentIncidents(db: Db, monitorId: string, limit: number) {
  return db
    .select()
    .from(incidents)
    .where(eq(incidents.monitorId, monitorId))
    .orderBy(desc(incidents.startedAt))
    .limit(limit);
}

// ---- public status page history ----

export interface DailyUptimeBucket {
  /** UTC day start as ISO (UTC midnight). */
  date: string;
  total: number;
  ok: number;
  /** null when the day has no checks (rendered as an empty slot). */
  uptime: number | null;
}

export interface PublicIncidentUpdate {
  /** Timeline entry id (optional for backwards compatibility with older payloads). */
  id?: string;
  status: IncidentUpdateStatus;
  message: string;
  /** ISO (UTC), oldest→newest within the incident. */
  createdAt: string;
  /** Display name of the author; null for system-generated updates. */
  authorName: string | null;
}

export interface PublicIncident {
  id: string;
  monitorId: string;
  monitorName: string;
  kind: (typeof incidents.$inferSelect)["kind"];
  message: string | null;
  /** ISO (UTC). */
  startedAt: string;
  /** ISO (UTC), null while the incident is ongoing. */
  resolvedAt: string | null;
  /** Root-cause summary, public whenever present. */
  rootCause: string | null;
  /**
   * ISO (UTC) timestamp when the postmortem was made public; null when there
   * is no public postmortem (private or absent). The postmortem body itself is
   * never embedded in public history/feed payloads — only its dedicated public
   * page serves the body, so private postmortems can never leak.
   */
  postmortemPublishedAt: string | null;
  /**
   * Timeline updates for this incident, oldest→newest, with author display
   * names. Empty for incidents nobody posted updates on; system-generated
   * auto-resolve entries keep authorName null.
   */
  updates: PublicIncidentUpdate[];
}

/**
 * Pure: `days` UTC-midnight-aligned day boundaries ending on `now`'s day
 * (the last day is the current, still-incomplete one), oldest first.
 */
export function bucketizeDays(days: number, now: Date): Date[] {
  const currentDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const first = currentDay - (days - 1) * DAY_MS;
  return Array.from({ length: days }, (_, i) => new Date(first + i * DAY_MS));
}

/**
 * Daily uptime buckets for one monitor over the last `days` UTC days
 * (oldest first), plus the monitor name for the public bar strip.
 * Complete days come from check_rollups_hourly grouped by UTC day index;
 * the current partial day comes from raw checks — the same split as
 * getUptimeBuckets, so the numbers agree between views.
 * Empty days are still returned (total 0, uptime null).
 */
export async function getMonitorDailyUptime(
  db: Db,
  monitorId: string,
  days: number,
  now: Date = new Date(),
): Promise<{ name: string; daily: DailyUptimeBucket[] }> {
  const monitor = (await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1))[0];
  if (!monitor) {
    return { name: "unknown", daily: bucketizeDays(days, now).map((b) => ({ date: b.toISOString(), total: 0, ok: 0, uptime: null })) };
  }
  const daily = await getDailyUptimeBuckets(db, monitorId, days, now);
  return { name: monitor.name, daily };
}

/** Daily uptime buckets from hourly rollups + the partial current day from raw checks. */
export async function getDailyUptimeBuckets(
  db: Db,
  monitorId: string,
  days: number,
  now: Date = new Date(),
): Promise<DailyUptimeBucket[]> {
  const buckets = bucketizeDays(days, now);
  if (buckets.length === 0) return [];

  const first = buckets[0]!;
  const currentStart = buckets[buckets.length - 1]!.getTime();
  const currentEnd = currentStart + DAY_MS;

  const rollupRows = (((
    await db.execute(sql`
      SELECT ((extract(epoch FROM hour)::bigint / 86400))::int AS day_index,
             coalesce(sum(total), 0)::int AS total,
             coalesce(sum(ok), 0)::int AS ok
      FROM check_rollups_hourly
      WHERE monitor_id = ${monitorId}
        AND hour >= ${first.toISOString()}::timestamptz
        AND hour < ${new Date(currentStart).toISOString()}::timestamptz
      GROUP BY 1
    `)
  ).rows ?? []) as Record<string, unknown>[]);

  // Partial current day from raw checks; sum() over int returns bigint,
  // which pg hands back as a string — cast ::int and Number() anyway.
  const rawResult = await db.execute(sql`
    SELECT count(*)::int AS total,
           coalesce(sum(case when ok then 1 else 0 end), 0)::int AS ok
    FROM checks
    WHERE monitor_id = ${monitorId}
      AND checked_at >= ${new Date(currentStart).toISOString()}::timestamptz
      AND checked_at < ${new Date(currentEnd).toISOString()}::timestamptz
  `);
  const rawRow = ((rawResult.rows ?? rawResult) as Record<string, unknown>[])[0];
  const rawTotal = Number(rawRow?.total ?? 0);
  const rawOk = Number(rawRow?.ok ?? 0);

  // Raw SQL returns snake_case columns; map explicitly (see claimDueMonitors).
  const byDay = new Map<number, { total: number; ok: number }>();
  for (const r of rollupRows) {
    byDay.set(Number(r.day_index) * DAY_MS, { total: Number(r.total ?? 0), ok: Number(r.ok ?? 0) });
  }

  return buckets.map((b) => {
    const dayMs = b.getTime();
    const isCurrent = dayMs === currentStart;
    const agg = isCurrent ? null : byDay.get(dayMs);
    const total = isCurrent ? rawTotal : (agg?.total ?? 0);
    const ok = isCurrent ? rawOk : (agg?.ok ?? 0);
    return {
      date: b.toISOString(),
      total,
      ok,
      uptime: total > 0 ? Math.round((ok / total) * 100) : null,
    };
  });
}

/**
 * Pure public projection for one incident. The postmortem body is never
 * included in list/feed payloads; only the public publish timestamp is exposed
 * so status pages can render a link to the dedicated postmortem page. Private
 * postmortems therefore cannot leak through history or the RSS feed.
 */
export function projectPublicIncident(
  r: {
    id: string;
    monitorId: string;
    monitorName: string;
    kind: (typeof incidents.$inferSelect)["kind"];
    message: string | null;
    startedAt: Date;
    resolvedAt: Date | null;
    rootCause: string | null;
    postmortemPublishedAt: Date | null;
  },
  updates: PublicIncidentUpdate[],
): PublicIncident {
  return {
    id: r.id,
    monitorId: r.monitorId,
    monitorName: r.monitorName,
    kind: r.kind,
    message: r.message,
    startedAt: r.startedAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    rootCause: r.rootCause,
    postmortemPublishedAt: r.postmortemPublishedAt?.toISOString() ?? null,
    updates,
  };
}

/** Public postmortem content for the dedicated status-page content page. */
export interface PublicPostmortemIncident {
  incidentId: string;
  monitorId: string;
  monitorName: string;
  message: string | null;
  rootCause: string | null;
  startedAt: string;
  resolvedAt: string | null;
  postmortem: string;
  postmortemPublishedAt: string;
}

export interface PublicPostmortemRow {
  id: string;
  monitorId: string;
  monitorName: string;
  message: string | null;
  rootCause: string | null;
  startedAt: Date;
  resolvedAt: Date | null;
  postmortem: string | null;
  postmortemPublishedAt: Date | null;
}

/**
 * Pure gate for public postmortem content: only a non-null publish timestamp
 * (public visibility) with a non-empty body may be served. Private/draft rows
 * and empty bodies return null here before any response is built.
 */
export function projectPublicPostmortem(r: PublicPostmortemRow): PublicPostmortemIncident | null {
  if (!r.postmortemPublishedAt) return null;
  if (!r.postmortem || r.postmortem.trim() === "") return null;
  return {
    incidentId: r.id,
    monitorId: r.monitorId,
    monitorName: r.monitorName,
    message: r.message,
    rootCause: r.rootCause,
    startedAt: r.startedAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    postmortem: r.postmortem,
    postmortemPublishedAt: r.postmortemPublishedAt.toISOString(),
  };
}

/**
 * Looks up one public postmortem by incident id, scoped to the monitors
 * published on a status page. Returns null for unknown incidents, incidents of
 * monitors not on the page, private postmortems and empty bodies.
 */
export async function getPublicPostmortem(
  db: Db,
  monitorIds: string[],
  incidentId: string,
): Promise<PublicPostmortemIncident | null> {
  if (monitorIds.length === 0) return null;
  const rows = await db
    .select({
      id: incidents.id,
      monitorId: incidents.monitorId,
      monitorName: monitors.name,
      message: incidents.message,
      rootCause: incidents.rootCause,
      startedAt: incidents.startedAt,
      resolvedAt: incidents.resolvedAt,
      postmortem: incidents.postmortem,
      postmortemPublishedAt: incidents.postmortemPublishedAt,
    })
    .from(incidents)
    .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
    .where(
      and(
        eq(incidents.id, incidentId),
        inArray(incidents.monitorId, monitorIds),
        isNotNull(incidents.postmortemPublishedAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  return row ? projectPublicPostmortem(row) : null;
}

/**
 * Incidents for a status page's monitors, newest first, paginated.
 * Ongoing incidents (resolved_at IS NULL) are included; the view marks them.
 * Fetches limit+1 rows to detect the next page. Each incident embeds its
 * timeline updates (oldest→newest, author display names) via one extra
 * batched query — empty when nobody has posted updates.
 */
export async function listPublicIncidents(
  db: Db,
  monitorIds: string[],
  limit: number,
  offset: number,
): Promise<{ incidents: PublicIncident[]; hasMore: boolean }> {
  if (monitorIds.length === 0) return { incidents: [], hasMore: false };
  const rows = await db
    .select({
      id: incidents.id,
      monitorId: incidents.monitorId,
      monitorName: monitors.name,
      kind: incidents.kind,
      message: incidents.message,
      startedAt: incidents.startedAt,
      resolvedAt: incidents.resolvedAt,
      rootCause: incidents.rootCause,
      postmortemPublishedAt: incidents.postmortemPublishedAt,
    })
    .from(incidents)
    .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
    .where(inArray(incidents.monitorId, monitorIds))
    .orderBy(desc(incidents.startedAt))
    .limit(limit + 1)
    .offset(offset);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  // Batch-load the timelines for exactly the incidents on this page so the
  // public history embeds updates without changing the pagination contract
  // (the RSS feed simply ignores the extra field).
  const updates = page.length
    ? await listIncidentUpdatesForIncidents(
        db,
        page.map((r) => r.id),
      )
    : [];
  const updatesByIncident = new Map<string, PublicIncidentUpdate[]>();
  for (const u of updates) {
    const list = updatesByIncident.get(u.incidentId) ?? [];
    list.push({
      id: u.id,
      status: u.status,
      message: u.message,
      createdAt: u.createdAt,
      authorName: u.authorName,
    });
    updatesByIncident.set(u.incidentId, list);
  }
  return {
    incidents: page.map((r) =>
      projectPublicIncident(r, updatesByIncident.get(r.id) ?? []),
    ),
    hasMore,
  };
}

// ---- status pages ----

export async function getStatusPageBySlug(db: Db, slug: string) {
  const rows = await db.select().from(statusPages).where(eq(statusPages.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function setStatusPageMonitors(
  db: Db,
  statusPageId: string,
  monitorIds: string[],
): Promise<void> {
  await db.delete(statusPageMonitors).where(eq(statusPageMonitors.statusPageId, statusPageId));
  if (monitorIds.length > 0) {
    await db.insert(statusPageMonitors).values(
      monitorIds.map((monitorId, position) => ({ statusPageId, monitorId, position })),
    );
  }
}

export async function listStatusPageMonitors(db: Db, statusPageId: string) {
  return db
    .select({
      monitor: monitors,
      displayName: statusPageMonitors.displayName,
      description: statusPageMonitors.description,
    })
    .from(statusPageMonitors)
    .innerJoin(monitors, eq(statusPageMonitors.monitorId, monitors.id))
    .where(eq(statusPageMonitors.statusPageId, statusPageId))
    .orderBy(asc(statusPageMonitors.position), asc(monitors.name));
}

export interface PublicMonitorStatus {
  id: string;
  name: string;
  status: string;
  /** True when an active maintenance window silences this monitor. */
  isInMaintenance: boolean;
  uptime24h: number | null;
  lastCheckedAt: string | null;
  recentChecks: { ok: boolean; slow: boolean; checkedAt: string }[];
}

/** Public status for one monitor: 24h uptime % + last 30 checks for the bar strip. */
// ---- rollups & retention ----

/**
 * Pure: lists the hours that still need rolling up.
 * - `target` = last *complete* hour (the current hour stays in raw checks)
 * - never returns more than `lookbackHours` entries on first run
 */
export function listHoursToRollup(lastHour: Date | null, now: Date, lookbackHours = 48): Date[] {
  const floorHour = (d: Date): Date => new Date(Math.floor(d.getTime() / 3_600_000) * 3_600_000);
  const target = new Date(floorHour(now).getTime() - 3_600_000);
  const start = lastHour
    ? new Date(lastHour.getTime() + 3_600_000)
    : new Date(target.getTime() - (lookbackHours - 1) * 3_600_000);
  if (start > target) return [];

  const hours: Date[] = [];
  for (let h = start; h <= target; h = new Date(h.getTime() + 3_600_000)) {
    hours.push(new Date(h));
  }
  return hours;
}

/**
 * Aggregates every pending complete hour into check_rollups_hourly.
 * Idempotent: each hour is DELETEd + re-INSERTed before the watermark moves.
 */
export async function runHourlyRollup(db: Db, now = new Date()): Promise<number> {
  const stateRows = await db.select().from(rollupState).where(eq(rollupState.id, 1));
  const lastHour = stateRows[0]?.lastHour ?? null;
  const hours = listHoursToRollup(lastHour, now);

  for (const hour of hours) {
    const hourEnd = new Date(hour.getTime() + 3_600_000);
    await db.execute(sql`DELETE FROM check_rollups_hourly WHERE hour = ${hour.toISOString()}::timestamptz`);
    await db.execute(sql`
      INSERT INTO check_rollups_hourly (monitor_id, hour, total, ok, avg_response_ms)
      SELECT monitor_id, ${hour.toISOString()}::timestamptz, count(*)::int,
             coalesce(sum(case when ok then 1 else 0 end), 0)::int,
             round(avg(response_time_ms))::int
      FROM checks
      WHERE checked_at >= ${hour.toISOString()}::timestamptz
        AND checked_at < ${hourEnd.toISOString()}::timestamptz
      GROUP BY monitor_id
    `);
    await db.execute(sql`
      INSERT INTO rollup_state (id, last_hour) VALUES (1, ${hour.toISOString()}::timestamptz)
      ON CONFLICT (id) DO UPDATE SET last_hour = ${hour.toISOString()}::timestamptz
    `);
  }
  return hours.length;
}

/**
 * Deletes raw check rows older than each workspace's retention window.
 * `defaultDays` applies to workspaces without a `retention_days` override.
 * Hourly rollups are intentionally kept: they power long uptime windows and
 * status-page history independently of raw check retention.
 */
export async function pruneOldChecks(db: Db, defaultDays: number): Promise<number> {
  // Defensive: an invalid fallback must not delete everything (or nothing).
  const fallbackDays =
    Number.isInteger(defaultDays) && defaultDays >= 1 && defaultDays <= 3650 ? defaultDays : 14;
  const result = await db.execute(
    sql`
      DELETE FROM checks c
      USING monitors m, workspaces w
      WHERE c.monitor_id = m.id
        AND m.workspace_id = w.id
        AND c.checked_at < now() - make_interval(days => COALESCE(w.retention_days, ${fallbackDays}::int))
    `,
  );
  return (result as { rowCount?: number }).rowCount ?? 0;
}

// ---- audit log retention ----

/**
 * Pure: oldest audit-log timestamp still kept. Everything strictly older is
 * pruned. Injectable `now` for fake-clock tests.
 */
export function auditRetentionCutoff(days: number, now: Date): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/**
 * Deletes audit-log rows older than the retention window. Returns the number
 * of deleted rows (0 when nothing expired).
 */
export async function pruneOldAuditLogs(db: Db, days: number, now: Date = new Date()): Promise<number> {
  const cutoff = auditRetentionCutoff(days, now).toISOString();
  const result = await db.execute(
    sql`DELETE FROM audit_logs WHERE created_at < ${cutoff}::timestamptz`,
  );
  return (result as { rowCount?: number }).rowCount ?? 0;
}

/**
 * Deletes MCP tool-call audit rows older than the retention window. MCP is
 * opt-in, but rows can accumulate quickly with busy agents; the worker prunes
 * daily alongside the workspace audit trail. `0` disables pruning at the
 * scheduler level.
 */
export async function pruneOldMcpToolCalls(db: Db, days: number, now: Date = new Date()): Promise<number> {
  const cutoff = auditRetentionCutoff(days, now).toISOString();
  const result = await db.execute(
    sql`DELETE FROM mcp_tool_calls WHERE created_at < ${cutoff}::timestamptz`,
  );
  return (result as { rowCount?: number }).rowCount ?? 0;
}

/**
 * Deletes notification-delivery history older than the retention window.
 * Uses the same cutoff helper as audit/MCP logs; the worker prunes daily
 * when NOTIFICATION_DELIVERY_RETENTION_DAYS > 0 (default 30 days).
 */
export async function pruneOldNotificationDeliveries(
  db: Db,
  days: number,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = auditRetentionCutoff(days, now).toISOString();
  const result = await db.execute(
    sql`DELETE FROM notification_deliveries WHERE created_at < ${cutoff}::timestamptz`,
  );
  return (result as { rowCount?: number }).rowCount ?? 0;
}

export async function getPublicMonitorStatus(db: Db, monitorId: string): Promise<PublicMonitorStatus> {
  const monitor = (await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1))[0];
  if (!monitor) {
    return {
      id: monitorId,
      name: "unknown",
      status: "down",
      isInMaintenance: false,
      uptime24h: null,
      lastCheckedAt: null,
      recentChecks: [],
    };
  }

  const maintenance = await isMonitorInMaintenance(db, { id: monitor.id, workspaceId: monitor.workspaceId });

  const recent = await db
    .select({ ok: checks.ok, slow: checks.slow, checkedAt: checks.checkedAt })
    .from(checks)
    .where(eq(checks.monitorId, monitorId))
    .orderBy(desc(checks.checkedAt))
    .limit(30);

  // 24h uptime = complete hours from rollups + the partial current hour
  // from raw checks (keeps the number fresh between rollups).
  const agg = await db.execute(sql`
    SELECT
      (
        (SELECT coalesce(sum(total), 0)::int FROM check_rollups_hourly
          WHERE monitor_id = ${monitorId}
            AND hour >= date_trunc('hour', now() - interval '24 hours'))
        + (SELECT count(*)::int FROM checks
          WHERE monitor_id = ${monitorId}
            AND checked_at >= date_trunc('hour', now()))
      ) AS total,
      (
        (SELECT coalesce(sum(ok), 0)::int FROM check_rollups_hourly
          WHERE monitor_id = ${monitorId}
            AND hour >= date_trunc('hour', now() - interval '24 hours'))
        + (SELECT coalesce(sum(case when ok then 1 else 0 end), 0)::int FROM checks
          WHERE monitor_id = ${monitorId}
            AND checked_at >= date_trunc('hour', now()))
      ) AS ok
  `);
  const aggRow = ((agg.rows ?? agg) as Record<string, unknown>[])[0];
  const total = Number(aggRow?.total ?? 0);
  const okCount = Number(aggRow?.ok ?? 0);

  return {
    id: monitor.id,
    name: monitor.name,
    status: monitor.status,
    isInMaintenance: maintenance,
    uptime24h: total > 0 ? Math.round((okCount / total) * 100) : null,
    lastCheckedAt: recent[0]?.checkedAt?.toISOString() ?? null,
    recentChecks: recent.map((r) => ({ ok: r.ok, slow: r.slow ?? false, checkedAt: r.checkedAt.toISOString() })),
  };
}

// ---- relational notification channels ----

/** The per-type config of a notification channel (see schema/notification-channels.ts). */
export interface ChannelConfig {
  id: string;
  workspaceId: string;
  name: string;
  type: "slack" | "telegram" | "email" | "webhook" | "discord" | "ntfy" | "gotify" | "teams" | "pagerduty";
  slackWebhookUrl: string | null;
  telegramChatId: string | null;
  emailTo: string | null;
  /** webhook: generic JSON endpoint (optional HMAC secret). */
  webhookUrl: string | null;
  webhookSecret: string | null;
  /** discord: Discord incoming-webhook URL ({ content }/{ embeds } payload). */
  discordWebhookUrl: string | null;
  /** ntfy: server base URL + topic (+ optional token/priority/tags). */
  ntfyServerUrl: string | null;
  ntfyTopic: string | null;
  ntfyToken: string | null;
  ntfyPriority: number | null;
  ntfyTags: string | null;
  /** gotify: server URL + application token (+ optional priority). */
  gotifyServerUrl: string | null;
  gotifyAppToken: string | null;
  gotifyPriority: number | null;
  /** teams: Microsoft Teams incoming-webhook / Power Automate workflow URL. */
  teamsWebhookUrl: string | null;
  /** pagerduty: Events API v2 routing key. */
  pagerdutyRoutingKey: string | null;
  /** Which lifecycle events this channel receives: all | down_only | recovery_only. */
  notifyOn: "all" | "down_only" | "recovery_only";
}

/**
 * Resolves every notification channel linked to a monitor in ONE joined
 * query (drizzle select — typed camelCase rows, no raw-SQL mapping needed).
 * Called by the worker before dispatching incident notifications.
 */
export async function listMonitorNotificationChannels(db: Db, monitorId: string): Promise<ChannelConfig[]> {
  return db
    .select(channelConfigSelection())
    .from(monitorNotificationChannels)
    .innerJoin(notificationChannels, eq(monitorNotificationChannels.channelId, notificationChannels.id))
    .where(eq(monitorNotificationChannels.monitorId, monitorId))
    .orderBy(asc(notificationChannels.name));
}

/** Shared column selection for ChannelConfig rows (drizzle select, camelCase). */
function channelConfigSelection() {
  return {
    id: notificationChannels.id,
    workspaceId: notificationChannels.workspaceId,
    name: notificationChannels.name,
    type: notificationChannels.type,
    slackWebhookUrl: notificationChannels.slackWebhookUrl,
    telegramChatId: notificationChannels.telegramChatId,
    emailTo: notificationChannels.emailTo,
    webhookUrl: notificationChannels.webhookUrl,
    webhookSecret: notificationChannels.webhookSecret,
    discordWebhookUrl: notificationChannels.discordWebhookUrl,
    ntfyServerUrl: notificationChannels.ntfyServerUrl,
    ntfyTopic: notificationChannels.ntfyTopic,
    ntfyToken: notificationChannels.ntfyToken,
    ntfyPriority: notificationChannels.ntfyPriority,
    ntfyTags: notificationChannels.ntfyTags,
    gotifyServerUrl: notificationChannels.gotifyServerUrl,
    gotifyAppToken: notificationChannels.gotifyAppToken,
    gotifyPriority: notificationChannels.gotifyPriority,
    teamsWebhookUrl: notificationChannels.teamsWebhookUrl,
    pagerdutyRoutingKey: notificationChannels.pagerdutyRoutingKey,
    notifyOn: notificationChannels.notifyOn,
  };
}

/**
 * Resolves one workspace-scoped notification channel as ChannelConfig.
 * Used by the worker for a monitor's escalation channel (first reminder).
 */
export async function getNotificationChannelConfig(
  db: Db,
  workspaceId: string,
  channelId: string,
): Promise<ChannelConfig | null> {
  const rows = await db
    .select(channelConfigSelection())
    .from(notificationChannels)
    .where(
      and(
        eq(notificationChannels.id, channelId),
        eq(notificationChannels.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Maps used for the "Legacy <type>" backfill channel names. */
const LEGACY_CHANNEL_NAMES: Record<"email" | "slack" | "telegram", string> = {
  email: "Legacy e-mail",
  slack: "Legacy Slack",
  telegram: "Legacy Telegram",
};

/**
 * Idempotent best-effort migration of the legacy per-monitor flat fields
 * (monitors.notify_email / slack_webhook_url / telegram_chat_id) into
 * relational channels. For each workspace and type, ONLY when every monitor
 * in the workspace that uses that type agrees on a single value, one channel
 * ("Legacy e-mail", …) is created and those monitors get linked to it.
 *
 * When a workspace mixes several different values for the same type, nothing
 * is created for that type — the legacy flat fields keep working in the send
 * path, so no notification is silently lost either way. Flat fields are never
 * cleared here. Safe to run on every API bootstrap: existing channels with
 * the same type + config (or the same legacy name) are detected and reused.
 *
 * Returns the number of channels created (for the bootstrap log line).
 */
export async function backfillLegacyNotificationChannels(db: Db): Promise<number> {
  // All monitors with at least one legacy flat field set.
  const rows = await db
    .select({
      id: monitors.id,
      workspaceId: monitors.workspaceId,
      notifyEmail: monitors.notifyEmail,
      slackWebhookUrl: monitors.slackWebhookUrl,
      telegramChatId: monitors.telegramChatId,
    })
    .from(monitors);

  const legacyFields = ["email", "slack", "telegram"] as const;
  type LegacyType = (typeof legacyFields)[number];
  const flatColumn = {
    email: "notifyEmail",
    slack: "slackWebhookUrl",
    telegram: "telegramChatId",
  } as const;

  let created = 0;
  for (const type of legacyFields) {
    // workspace -> set of distinct flat values used for this type
    const byWorkspace = new Map<string, Map<string, string[]>>();
    for (const row of rows) {
      const value = row[flatColumn[type]];
      if (!value) continue;
      let values = byWorkspace.get(row.workspaceId);
      if (!values) byWorkspace.set(row.workspaceId, (values = new Map()));
      const monitorsWithValue = values.get(value) ?? [];
      monitorsWithValue.push(row.id);
      values.set(value, monitorsWithValue);
    }

    for (const [workspaceId, values] of byWorkspace) {
      // "clean" = the workspace agrees on exactly one value for this type
      if (values.size !== 1) continue;
      const [value, monitorIds] = [...values.entries()][0]!;
      const config: Pick<ChannelConfig, "slackWebhookUrl" | "telegramChatId" | "emailTo"> = {
        slackWebhookUrl: type === "slack" ? value : null,
        telegramChatId: type === "telegram" ? value : null,
        emailTo: type === "email" ? value : null,
      };

      // Reuse an identical channel (idempotent across restarts) — match on
      // type + config rather than the name so user-renamed channels survive.
      const existing = await db
        .select({ id: notificationChannels.id })
        .from(notificationChannels)
        .where(
          and(
            eq(notificationChannels.workspaceId, workspaceId),
            eq(notificationChannels.type, type),
            type === "slack"
              ? eq(notificationChannels.slackWebhookUrl, value)
              : type === "telegram"
                ? eq(notificationChannels.telegramChatId, value)
                : eq(notificationChannels.emailTo, value),
          ),
        )
        .limit(1);

      let channelId = existing[0]?.id;
      if (!channelId) {
        const inserted = await db
          .insert(notificationChannels)
          .values({ workspaceId, name: LEGACY_CHANNEL_NAMES[type], type, ...config })
          .onConflictDoNothing()
          .returning({ id: notificationChannels.id });
        channelId = inserted[0]?.id;
        if (channelId) created++;
      }
      if (!channelId) continue;

      await db
        .insert(monitorNotificationChannels)
        .values(monitorIds.map((monitorId) => ({ monitorId, channelId: channelId! })))
        .onConflictDoNothing();
    }
  }
  return created;
}

// ---- notification deliveries (visibility + manual retry) ----

export interface NotificationDeliveryInsert {
  workspaceId: string;
  channelId: string | null;
  channelName: string;
  channelType: NotificationChannel["type"];
  monitorId: string | null;
  incidentId: string | null;
  eventType: NotificationDelivery["eventType"];
  status: NotificationDelivery["status"];
  httpStatus: number | null;
  errorMessage: string | null;
  attemptCount: number;
  durationMs: number;
  payload: Record<string, unknown>;
  retriedFromId?: string | null;
}

/**
 * Persists one delivery row (worker recording sink). Returns the created id
 * when available; callers wrap this in createDeliveryRecorder so DB failures
 * never break notifications.
 */
export async function insertNotificationDelivery(
  db: Db,
  input: NotificationDeliveryInsert,
): Promise<string | null> {
  const rows = await db
    .insert(notificationDeliveries)
    .values({
      workspaceId: input.workspaceId,
      channelId: input.channelId,
      channelName: input.channelName,
      channelType: input.channelType,
      monitorId: input.monitorId,
      incidentId: input.incidentId,
      eventType: input.eventType,
      status: input.status,
      httpStatus: input.httpStatus,
      errorMessage: input.errorMessage,
      attemptCount: input.attemptCount,
      durationMs: input.durationMs,
      payload: input.payload,
      retriedFromId: input.retriedFromId ?? null,
    })
    .returning({ id: notificationDeliveries.id });
  return rows[0]?.id ?? null;
}

// ---- user events (in-app notification bell) ----

/** Recipients cap per fanned-out event; guards huge workspaces from O(n) rows. */
export const USER_EVENT_RECIPIENT_CAP = 100;

/**
 * Fans one event out to a workspace's members in a SINGLE INSERT...SELECT —
 * one row per recipient, optionally excluding the acting user (system actor
 * path: incident open/resolve from the worker). Capped at
 * USER_EVENT_RECIPIENT_CAP rows (oldest members first). Returns the number of
 * rows inserted; throws on DB failure so callers can decide the policy
 * (the worker catches and warn-logs — a bell event must never break a check).
 */
export async function insertUserEventsForWorkspace(
  db: Db,
  event: {
    workspaceId: string;
    type: string;
    title: string;
    body?: string | null;
    link?: string | null;
    excludeUserId?: string | null;
    cap?: number;
  },
): Promise<number> {
  const cap = Math.max(1, event.cap ?? USER_EVENT_RECIPIENT_CAP);
  const result = await db.execute(sql`
    INSERT INTO user_events (user_id, workspace_id, type, title, body, link)
    SELECT user_id, ${event.workspaceId}::uuid, ${event.type}, ${event.title}, ${event.body ?? null}, ${event.link ?? null}
    FROM workspace_members
    WHERE workspace_id = ${event.workspaceId}::uuid
      AND (${event.excludeUserId ?? null}::uuid IS NULL OR user_id <> ${event.excludeUserId ?? null}::uuid)
    ORDER BY created_at ASC
    LIMIT ${cap}
  `);
  return (result as { rowCount?: number }).rowCount ?? 0;
}
