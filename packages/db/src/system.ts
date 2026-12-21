import { sql } from "drizzle-orm";
import type { Database } from "./index";
import { systemAlertStatuses, type SystemAlertState } from "./schema";

type Db = Database["db"];

/** Singleton key for the worker-liveness meta-monitoring state row. */
export const WORKER_LIVENESS_ALERT_KEY = "worker_liveness";

/** Default retention for worker heartbeat rows (rows are upserted, not appended). */
export const WORKER_HEARTBEAT_RETENTION_DAYS = 7;

export type SystemAlertStatus = (typeof systemAlertStatuses)[number];

/** CamelCase worker heartbeat as returned by the DB helpers. */
export interface WorkerHeartbeatRecord {
  workerId: string;
  startedAt: Date;
  lastSeenAt: Date;
  version: string | null;
  region: string | null;
}

export interface WorkerHeartbeatInput {
  workerId: string;
  startedAt: Date;
  lastSeenAt: Date;
  version?: string | null;
  region?: string | null;
}

export interface SystemMonitorStats {
  lastCheckAt: Date | null;
  dueMonitors: number;
  overdueMonitors: number;
}

export interface SystemAlertStateRecord {
  key: string;
  status: SystemAlertStatus;
  since: Date;
  updatedAt: Date;
  lastNotifiedAt: Date | null;
}

function parseDate(value: unknown): Date {
  if (value instanceof Date) return new Date(value.getTime());
  return new Date(String(value));
}

function mapWorkerHeartbeatRow(row: Record<string, unknown>): WorkerHeartbeatRecord {
  return {
    workerId: String(row.worker_id),
    startedAt: parseDate(row.started_at),
    lastSeenAt: parseDate(row.last_seen_at),
    version: typeof row.version === "string" ? row.version : null,
    region: typeof row.region === "string" ? row.region : null,
  };
}

function mapAlertStateRow(row: Record<string, unknown>): SystemAlertStateRecord {
  const rawStatus = row.status;
  const status: SystemAlertStatus = rawStatus === "stale" ? "stale" : "healthy";
  return {
    key: String(row.key),
    status,
    since: parseDate(row.since),
    updatedAt: parseDate(row.updated_at),
    lastNotifiedAt: row.last_notified_at ? parseDate(row.last_notified_at) : null,
  };
}

/**
 * Last-write-wins upsert of one worker's heartbeat. Keyed by worker_id, so
 * repeated beats update the same row instead of growing the table.
 */
export async function upsertWorkerHeartbeat(db: Db, heartbeat: WorkerHeartbeatInput): Promise<void> {
  const startedAt = heartbeat.startedAt.toISOString();
  const lastSeenAt = heartbeat.lastSeenAt.toISOString();
  await db.execute(sql`
    INSERT INTO worker_heartbeats (worker_id, started_at, last_seen_at, version, region)
    VALUES (
      ${heartbeat.workerId},
      ${startedAt}::timestamptz,
      ${lastSeenAt}::timestamptz,
      ${heartbeat.version ?? null},
      ${heartbeat.region ?? null}
    )
    ON CONFLICT (worker_id) DO UPDATE SET
      started_at = EXCLUDED.started_at,
      last_seen_at = EXCLUDED.last_seen_at,
      version = EXCLUDED.version,
      region = EXCLUDED.region
  `);
}

/**
 * All known workers, most recently seen first. Raw pg rows are snake_case and
 * timestamps may arrive as ISO strings — map field-by-field (see AGENTS.md).
 */
export async function listWorkerHeartbeats(db: Db): Promise<WorkerHeartbeatRecord[]> {
  const result = await db.execute(sql`
    SELECT worker_id, started_at, last_seen_at, version, region
    FROM worker_heartbeats
    ORDER BY last_seen_at DESC, worker_id ASC
  `);
  const rows = ((result as { rows?: unknown }).rows ?? result) as Record<string, unknown>[];
  return rows.map(mapWorkerHeartbeatRow);
}

/** Pure: oldest last_seen_at still kept for the given retention window. */
export function workerHeartbeatRetentionCutoff(
  days: number,
  now: Date = new Date(),
  fallbackDays: number = WORKER_HEARTBEAT_RETENTION_DAYS,
): Date {
  const safeFallback =
    Number.isInteger(fallbackDays) && fallbackDays >= 1 && fallbackDays <= 3650
      ? fallbackDays
      : WORKER_HEARTBEAT_RETENTION_DAYS;
  const safeDays = Number.isInteger(days) && days >= 1 && days <= 3650 ? days : safeFallback;
  return new Date(now.getTime() - safeDays * 86_400_000);
}

/** Deletes heartbeat rows not seen for `days` (bounded growth across recreated workers). */
export async function pruneOldWorkerHeartbeats(
  db: Db,
  days: number = WORKER_HEARTBEAT_RETENTION_DAYS,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = workerHeartbeatRetentionCutoff(days, now).toISOString();
  const result = await db.execute(
    sql`DELETE FROM worker_heartbeats WHERE last_seen_at < ${cutoff}::timestamptz`,
  );
  return (result as { rowCount?: number }).rowCount ?? 0;
}

/**
 * Cheap meta-monitoring counters for the system health endpoint:
 * - lastCheckAt: newest claim timestamp among non-paused monitors
 * - dueMonitors: monitors eligible for a check right now (same predicate as
 *   claimDueMonitors, excluding paused and push monitors)
 * - overdueMonitors: due monitors whose last check (or creation, when never
 *   checked) is more than one extra interval behind — a missed schedule
 */
export async function getSystemMonitorStats(db: Db): Promise<SystemMonitorStats> {
  const result = await db.execute(sql`
    SELECT
      max(last_checked_at) FILTER (WHERE status <> 'paused') AS last_check_at,
      count(*) FILTER (
        WHERE status <> 'paused'
          AND type <> 'push'
          AND (
            last_checked_at IS NULL
            OR last_checked_at + make_interval(secs => interval_seconds) <= now()
          )
      )::int AS due_monitors,
      count(*) FILTER (
        WHERE status <> 'paused'
          AND type <> 'push'
          AND (
            (last_checked_at IS NULL
              AND created_at + make_interval(secs => interval_seconds) < now())
            OR (last_checked_at IS NOT NULL
              AND last_checked_at + make_interval(secs => interval_seconds * 2) < now())
          )
      )::int AS overdue_monitors
    FROM monitors
  `);
  const rows = ((result as { rows?: unknown }).rows ?? result) as Record<string, unknown>[];
  const row = rows[0] ?? {};
  return {
    lastCheckAt: row.last_check_at ? parseDate(row.last_check_at) : null,
    dueMonitors: Number(row.due_monitors ?? 0),
    overdueMonitors: Number(row.overdue_monitors ?? 0),
  };
}

/** Current persisted alert state row, or null when not initialised yet. */
export async function getSystemAlertState(
  db: Db,
  key: string = WORKER_LIVENESS_ALERT_KEY,
): Promise<SystemAlertStateRecord | null> {
  const result = await db.execute(sql`
    SELECT key, status, since, updated_at, last_notified_at
    FROM system_alert_state
    WHERE key = ${key}
    LIMIT 1
  `);
  const rows = ((result as { rows?: unknown }).rows ?? result) as Record<string, unknown>[];
  const row = rows[0];
  return row ? mapAlertStateRow(row) : null;
}

/**
 * Returns the alert state row, creating it in the healthy state (with the
 * given `since` timestamp) when absent. Migrations seed the worker_liveness
 * row; this keeps the helper safe for tests and custom keys.
 */
export async function ensureSystemAlertState(
  db: Db,
  key: string = WORKER_LIVENESS_ALERT_KEY,
  now: Date = new Date(),
): Promise<SystemAlertStateRecord> {
  const existing = await getSystemAlertState(db, key);
  if (existing) return existing;
  const iso = now.toISOString();
  await db.execute(sql`
    INSERT INTO system_alert_state (key, status, since, updated_at)
    VALUES (${key}, 'healthy', ${iso}::timestamptz, ${iso}::timestamptz)
    ON CONFLICT (key) DO NOTHING
  `);
  const created = await getSystemAlertState(db, key);
  return (
    created ?? {
      key,
      status: "healthy",
      since: now,
      updatedAt: now,
      lastNotifiedAt: null,
    }
  );
}

/**
 * Atomically flips the persisted alert state when the observed status differs.
 * Conditional on `status <> next`, so concurrent API instances racing on the
 * same transition yield exactly one winner (the row is returned only to it).
 */
export async function transitionSystemAlertStatus(
  db: Db,
  key: string,
  status: SystemAlertStatus,
  now: Date = new Date(),
): Promise<SystemAlertStateRecord | null> {
  const iso = now.toISOString();
  const result = await db.execute(sql`
    UPDATE system_alert_state
    SET status = ${status},
        since = ${iso}::timestamptz,
        updated_at = ${iso}::timestamptz
    WHERE key = ${key} AND status <> ${status}
    RETURNING key, status, since, updated_at, last_notified_at
  `);
  const rows = ((result as { rows?: unknown }).rows ?? result) as Record<string, unknown>[];
  const row = rows[0];
  return row ? mapAlertStateRow(row) : null;
}

/** Records when the transition notification was dispatched (best-effort). */
export async function markSystemAlertNotified(
  db: Db,
  key: string = WORKER_LIVENESS_ALERT_KEY,
  now: Date = new Date(),
): Promise<void> {
  const iso = now.toISOString();
  await db.execute(sql`
    UPDATE system_alert_state
    SET last_notified_at = ${iso}::timestamptz
    WHERE key = ${key}
  `);
}

export type { SystemAlertState };
