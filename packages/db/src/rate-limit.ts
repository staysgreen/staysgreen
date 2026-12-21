import { inArray, lt, sql } from "drizzle-orm";
import type { Db } from "./ops";
import { authEvents, rateLimitBuckets } from "./schema/rate-limits";

/**
 * Fixed-window rate-limit counters shared across API replicas.
 *
 * The increment is a single atomic upsert on (bucket_key, window_start): two
 * concurrent requests can never lose a count, even across processes. The
 * window boundary is computed from PostgreSQL's clock (`now()`) so replicas
 * with skewed clocks still share the same bucket.
 */
export interface RateLimitIncrementResult {
  /** Attempts counted in this window, including the current one. */
  count: number;
  /** Start of the fixed window (UTC). */
  windowStart: Date;
  /** Whole seconds until the current window resets (at least 1). */
  retryAfterSeconds: number;
}

export async function incrementRateLimitBucket(
  db: Db,
  key: string,
  windowSeconds: number,
): Promise<RateLimitIncrementResult> {
  const safeWindow = Number.isFinite(windowSeconds) ? Math.max(1, Math.floor(windowSeconds)) : 60;
  const result = await db.execute(sql`
    INSERT INTO rate_limit_buckets (bucket_key, window_start, count)
    VALUES (
      ${key},
      to_timestamp(floor(extract(epoch from now()) / ${safeWindow}::int) * ${safeWindow}::int),
      1
    )
    ON CONFLICT (bucket_key, window_start)
    DO UPDATE SET count = rate_limit_buckets.count + 1
    RETURNING
      count,
      window_start,
      GREATEST(
        1,
        CEIL(EXTRACT(EPOCH FROM (
          window_start + make_interval(secs => ${safeWindow}::int) - now()
        )))
      )::int AS retry_after_seconds
  `);
  const rows = ((result.rows ?? result) as Record<string, unknown>[]);
  const row = rows[0];
  if (!row) throw new Error("rate limit increment returned no row");
  // Raw SQL returns snake_case columns and pg timestamps as strings/Date —
  // map field-by-field (see claimDueMonitors in ops.ts).
  return {
    count: Number(row.count ?? 0),
    windowStart: new Date(row.window_start as string | Date),
    retryAfterSeconds: Number(row.retry_after_seconds ?? safeWindow),
  };
}

/** Gives back one slot in the current window (never below zero). */
export async function decrementRateLimitBucket(db: Db, key: string, windowSeconds: number): Promise<void> {
  const safeWindow = Number.isFinite(windowSeconds) ? Math.max(1, Math.floor(windowSeconds)) : 60;
  await db.execute(sql`
    UPDATE rate_limit_buckets
    SET count = GREATEST(count - 1, 0)
    WHERE bucket_key = ${key}
      AND window_start = to_timestamp(floor(extract(epoch from now()) / ${safeWindow}::int) * ${safeWindow}::int)
  `);
}

/** Clears counters for the given keys (successful login resets account signals). */
export async function resetRateLimitBuckets(db: Db, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await db.delete(rateLimitBuckets).where(inArray(rateLimitBuckets.bucketKey, keys));
}

/** Pure: oldest bucket timestamp kept for a retention window in hours. */
export function rateLimitRetentionCutoff(retentionHours: number, now: Date = new Date()): Date {
  return new Date(now.getTime() - retentionHours * 3_600_000);
}

/**
 * Deletes buckets whose window started before the retention cutoff. Returns
 * the number of rows removed (0 when disabled with hours <= 0).
 */
export async function pruneRateLimitBuckets(
  db: Db,
  retentionHours: number,
  now: Date = new Date(),
): Promise<number> {
  if (!Number.isFinite(retentionHours) || retentionHours <= 0) return 0;
  const cutoff = rateLimitRetentionCutoff(retentionHours, now);
  const result = await db.delete(rateLimitBuckets).where(lt(rateLimitBuckets.windowStart, cutoff));
  return (result as { rowCount?: number }).rowCount ?? 0;
}

/**
 * Deletes authentication audit events older than the retention window.
 * Same retention as workspace audit logs; `authEventsRetention` is passed by
 * the worker so self-hosters configure one knob (AUDIT_LOG_RETENTION_DAYS).
 */
export async function pruneOldAuthEvents(db: Db, days: number, now: Date = new Date()): Promise<number> {
  if (!Number.isFinite(days) || days <= 0) return 0;
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const result = await db.delete(authEvents).where(lt(authEvents.createdAt, cutoff));
  return (result as { rowCount?: number }).rowCount ?? 0;
}
