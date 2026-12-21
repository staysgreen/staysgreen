import { sql } from "drizzle-orm";
import {
  bucketizeWindow,
  getDailyUptimeBuckets,
  type DailyUptimeBucket,
  type Db,
} from "./ops";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Response-time trend ranges supported by the monitor analytics endpoint. */
export const ANALYTICS_RANGES = ["24h", "7d", "30d"] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

/** Validates a `range` query value; returns null for anything unsupported. */
export function parseAnalyticsRange(raw: unknown): AnalyticsRange | null {
  if (typeof raw !== "string") return null;
  return (ANALYTICS_RANGES as readonly string[]).includes(raw)
    ? (raw as AnalyticsRange)
    : null;
}

/** Length of a range in milliseconds. */
export function rangeDurationMs(range: AnalyticsRange): number {
  if (range === "24h") return DAY_MS;
  if (range === "7d") return 7 * DAY_MS;
  return 30 * DAY_MS;
}

/** Start of the rolling incident window for a range. */
export function analyticsRangeStart(range: AnalyticsRange, now: Date): Date {
  return new Date(now.getTime() - rangeDurationMs(range));
}

/** Whole days a range spans; used to judge whether raw retention covers it. */
export function rangeDays(range: AnalyticsRange): number {
  if (range === "24h") return 1;
  if (range === "7d") return 7;
  return 30;
}

/** Trend bucket width: hourly for 24h, UTC-day aligned otherwise. */
export function trendGranularity(range: AnalyticsRange): "hour" | "day" {
  return range === "24h" ? "hour" : "day";
}

/**
 * Pure: linear-interpolated percentile, matching PostgreSQL's
 * `percentile_cont` (used for p95 from raw checks in SQL). Finite values only;
 * empty input returns null. `p` is clamped to [0, 1].
 */
export function percentile(values: readonly number[], p: number): number | null {
  const finite = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const q = Math.min(1, Math.max(0, p));
  const pos = (finite.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return finite[lo]!;
  return finite[lo]! + (finite[hi]! - finite[lo]!) * (pos - lo);
}

export interface ResponseTrendPoint {
  /** Bucket start as ISO (UTC). */
  start: string;
  /** Average response time in ms from hourly rollups (or raw checks for the partial bucket). */
  avgMs: number | null;
  /** p95 in ms from retained raw checks; null when no raw response samples exist. */
  p95Ms: number | null;
  /** Number of raw response-time samples that produced p95Ms. */
  p95Samples: number;
  /**
   * Slow-but-successful checks in the bucket from retained raw checks
   * (`checks.slow`); null when raw data is absent/pruned for the bucket.
   */
  slow: number | null;
  total: number;
  ok: number;
  uptime: number | null;
}

export interface ResponseTrendSummary {
  /** Weighted average of bucket averages (weight = checks in bucket). */
  avgMs: number | null;
  /** Overall p95 from retained raw checks in the range. */
  p95Ms: number | null;
  p95Samples: number;
  /** True when raw check retention covers the whole selected range. */
  p95Complete: boolean;
  total: number;
  ok: number;
  uptime: number | null;
}

export interface ResponseTimeAnalytics {
  range: AnalyticsRange;
  granularity: "hour" | "day";
  points: ResponseTrendPoint[];
  summary: ResponseTrendSummary;
}

export interface UptimeAnalytics {
  days: number;
  daily: DailyUptimeBucket[];
  /** Overall uptime % over the days that have data (one decimal). */
  uptime: number | null;
  daysWithData: number;
}

export interface IncidentAnalytics {
  range: AnalyticsRange;
  /** Incidents whose started_at falls inside the rolling range. */
  count: number;
  /** Unresolved incidents among those started in the range. */
  ongoing: number;
  /** Resolved incidents among those started in the range. */
  resolved: number;
  /** Longest incident duration (ms) among incidents started in the range. */
  longestMs: number | null;
  /** Mean time to resolve (ms) across resolved incidents started in the range. */
  mttrMs: number | null;
  /** Earliest unresolved incident (may predate the range), with duration at fetch time. */
  current: { id: string; startedAt: string; durationMs: number } | null;
}

export interface MonitorAnalytics {
  monitorId: string;
  range: AnalyticsRange;
  generatedAt: string;
  /** Effective raw check retention (days) for the monitor's workspace. */
  rawRetentionDays: number;
  responseTime: ResponseTimeAnalytics;
  uptime: UptimeAnalytics;
  incidents: IncidentAnalytics;
}

function rowsOf(result: unknown): Record<string, unknown>[] {
  if (!result) return [];
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  const rows = (result as { rows?: unknown }).rows;
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}

function toNumber(value: unknown, fallback = 0): number {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toNullableRounded(value: unknown): number | null {
  const n = toNullableNumber(value);
  return n === null ? null : Math.round(n);
}

function normalizeRetentionDays(days: number | undefined): number {
  return typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= 3650
    ? days
    : 14;
}

/** Pure: weighted average + totals for trend buckets (p95 comes from SQL over raw checks). */
export function summarizeResponsePoints(
  points: readonly ResponseTrendPoint[],
  p95: { ms: number | null; samples: number; complete: boolean },
): ResponseTrendSummary {
  let total = 0;
  let ok = 0;
  let weighted = 0;
  let weight = 0;
  for (const p of points) {
    total += p.total;
    ok += p.ok;
    if (p.avgMs !== null && p.total > 0) {
      weighted += p.avgMs * p.total;
      weight += p.total;
    }
  }
  return {
    avgMs: weight > 0 ? Math.round(weighted / weight) : null,
    p95Ms: p95.ms,
    p95Samples: p95.samples,
    p95Complete: p95.complete,
    total,
    ok,
    uptime: total > 0 ? Math.round((ok / total) * 100) : null,
  };
}

/** Pure: 90-day uptime rollup from daily buckets (one-decimal percentage). */
export function summarizeDailyUptime(
  daily: readonly DailyUptimeBucket[],
): { uptime: number | null; daysWithData: number } {
  let total = 0;
  let ok = 0;
  let daysWithData = 0;
  for (const d of daily) {
    total += d.total;
    ok += d.ok;
    if (d.total > 0) daysWithData += 1;
  }
  return {
    uptime: total > 0 ? Math.round((ok / total) * 1000) / 10 : null,
    daysWithData,
  };
}

/**
 * Response-time trend for a monitor: complete buckets come from
 * check_rollups_hourly (avg_response_ms + total/ok); the current partial
 * bucket falls back to raw checks. p95 is computed from raw checks only
 * (retained for the workspace's retention window) and is null per bucket when
 * raw data is absent/pruned — never extrapolated from rollups.
 */
export async function getResponseTimeTrend(
  db: Db,
  monitorId: string,
  range: AnalyticsRange,
  now: Date = new Date(),
  rawRetentionDays = 14,
): Promise<ResponseTimeAnalytics> {
  const buckets = bucketizeWindow(range, now);
  const granularity = trendGranularity(range);
  const bucketMs = granularity === "hour" ? HOUR_MS : DAY_MS;
  const bucketSeconds = granularity === "hour" ? 3600 : 86400;
  const first = buckets[0]!;
  const currentStart = buckets[buckets.length - 1]!.getTime();
  const currentEnd = currentStart + bucketMs;
  const firstIso = first.toISOString();
  const currentStartIso = new Date(currentStart).toISOString();
  const currentEndIso = new Date(currentEnd).toISOString();

  const rollupRows =
    granularity === "hour"
      ? rowsOf(
          await db.execute(sql`
            SELECT hour AS bucket, total, ok, avg_response_ms
            FROM check_rollups_hourly
            WHERE monitor_id = ${monitorId}
              AND hour >= ${firstIso}::timestamptz
              AND hour < ${currentStartIso}::timestamptz
          `),
        )
      : rowsOf(
          await db.execute(sql`
            SELECT ((extract(epoch FROM hour)::bigint / 86400))::int AS day_index,
                   coalesce(sum(total), 0)::int AS total,
                   coalesce(sum(ok), 0)::int AS ok,
                   round(
                     sum(avg_response_ms::numeric * total)
                       FILTER (WHERE avg_response_ms IS NOT NULL)
                     / nullif(sum(total) FILTER (WHERE avg_response_ms IS NOT NULL), 0)
                   )::int AS avg_response_ms
            FROM check_rollups_hourly
            WHERE monitor_id = ${monitorId}
              AND hour >= ${firstIso}::timestamptz
              AND hour < ${currentStartIso}::timestamptz
            GROUP BY 1
          `),
        );

  // Raw checks cover the whole requested span (bounded by the range) and feed
  // per-bucket p95 plus the current partial bucket's avg/total/ok.
  const rawRows = rowsOf(
    await db.execute(sql`
      SELECT floor(extract(epoch FROM checked_at) / ${bucketSeconds}::int)::bigint AS bucket_index,
             count(*)::int AS total,
             coalesce(sum(CASE WHEN ok THEN 1 ELSE 0 END), 0)::int AS ok,
             round(avg(response_time_ms))::int AS avg_response_ms,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms::double precision) AS p95_response_ms,
             count(response_time_ms)::int AS p95_samples,
             coalesce(sum(CASE WHEN ok AND slow THEN 1 ELSE 0 END), 0)::int AS slow_count
      FROM checks
      WHERE monitor_id = ${monitorId}
        AND checked_at >= ${firstIso}::timestamptz
        AND checked_at < ${currentEndIso}::timestamptz
      GROUP BY 1
    `),
  );

  const overallRawRows = rowsOf(
    await db.execute(sql`
      SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms::double precision) AS p95_response_ms,
             count(response_time_ms)::int AS p95_samples
      FROM checks
      WHERE monitor_id = ${monitorId}
        AND checked_at >= ${firstIso}::timestamptz
        AND checked_at < ${currentEndIso}::timestamptz
    `),
  );

  // Raw SQL returns snake_case columns and string numeric aggregates — map
  // field-by-field (see claimDueMonitors).
  const rollupByStart = new Map<number, { total: number; ok: number; avgMs: number | null }>();
  for (const r of rollupRows) {
    const startMs =
      granularity === "hour"
        ? new Date(r.bucket as string).getTime()
        : toNumber(r.day_index, Number.NaN) * DAY_MS;
    if (!Number.isFinite(startMs)) continue;
    rollupByStart.set(startMs, {
      total: toNumber(r.total),
      ok: toNumber(r.ok),
      avgMs: toNullableRounded(r.avg_response_ms),
    });
  }

  const rawByStart = new Map<
    number,
    {
      total: number;
      ok: number;
      avgMs: number | null;
      p95Ms: number | null;
      p95Samples: number;
      slow: number;
    }
  >();
  for (const r of rawRows) {
    const index = toNullableNumber(r.bucket_index);
    if (index === null) continue;
    const p95Samples = toNumber(r.p95_samples);
    const p95Raw = toNullableNumber(r.p95_response_ms);
    rawByStart.set(index * bucketMs, {
      total: toNumber(r.total),
      ok: toNumber(r.ok),
      avgMs: toNullableRounded(r.avg_response_ms),
      p95Ms: p95Samples > 0 && p95Raw !== null ? Math.round(p95Raw) : null,
      p95Samples,
      slow: toNumber(r.slow_count),
    });
  }

  const points: ResponseTrendPoint[] = buckets.map((b) => {
    const startMs = b.getTime();
    const isCurrent = startMs === currentStart;
    const rollup = isCurrent ? null : rollupByStart.get(startMs);
    const raw = rawByStart.get(startMs);
    // Complete buckets are authoritative from rollups; if the rollup worker
    // hasn't caught up yet, fall back to raw checks for that bucket.
    const base = rollup ?? raw;
    const total = base?.total ?? 0;
    const ok = base?.ok ?? 0;
    const avgMs = base?.avgMs ?? null;
    const p95Samples = raw?.p95Samples ?? 0;
    return {
      start: b.toISOString(),
      avgMs,
      p95Ms: p95Samples > 0 ? (raw?.p95Ms ?? null) : null,
      p95Samples,
      slow: raw ? raw.slow : null,
      total,
      ok,
      uptime: total > 0 ? Math.round((ok / total) * 100) : null,
    };
  });

  const overallRaw = overallRawRows[0];
  const p95Samples = toNumber(overallRaw?.p95_samples);
  const p95Raw = toNullableNumber(overallRaw?.p95_response_ms);
  const summary = summarizeResponsePoints(points, {
    ms: p95Samples > 0 && p95Raw !== null ? Math.round(p95Raw) : null,
    samples: p95Samples,
    complete: rawRetentionDays >= rangeDays(range),
  });

  return { range, granularity, points, summary };
}

/**
 * Incident summary for a rolling range: count/duration metrics for incidents
 * started inside the range, plus the earliest unresolved incident (which may
 * predate the range) so an ongoing outage is always visible. Incidents are
 * retained independently of raw check pruning.
 */
export async function getIncidentSummary(
  db: Db,
  monitorId: string,
  range: AnalyticsRange,
  now: Date = new Date(),
): Promise<IncidentAnalytics> {
  const rangeStartIso = analyticsRangeStart(range, now).toISOString();
  const nowIso = now.toISOString();

  const aggregateRows = rowsOf(
    await db.execute(sql`
      SELECT count(*)::int AS incident_count,
             (count(*) FILTER (WHERE resolved_at IS NULL))::int AS ongoing_count,
             (count(*) FILTER (WHERE resolved_at IS NOT NULL))::int AS resolved_count,
             max(extract(epoch FROM (coalesce(resolved_at, ${nowIso}::timestamptz) - started_at)) * 1000) AS longest_ms,
             avg(extract(epoch FROM (resolved_at - started_at)) * 1000)
               FILTER (WHERE resolved_at IS NOT NULL) AS mttr_ms
      FROM incidents
      WHERE monitor_id = ${monitorId}
        AND started_at >= ${rangeStartIso}::timestamptz
        AND started_at <= ${nowIso}::timestamptz
    `),
  );

  const currentRows = rowsOf(
    await db.execute(sql`
      SELECT id, started_at
      FROM incidents
      WHERE monitor_id = ${monitorId}
        AND resolved_at IS NULL
      ORDER BY started_at ASC
      LIMIT 1
    `),
  );

  const agg = aggregateRows[0];
  let current: IncidentAnalytics["current"] = null;
  const currentRow = currentRows[0];
  if (currentRow && typeof currentRow.id === "string" && currentRow.started_at != null) {
    const startedAt = new Date(currentRow.started_at as string | Date);
    if (Number.isFinite(startedAt.getTime())) {
      current = {
        id: currentRow.id,
        startedAt: startedAt.toISOString(),
        durationMs: Math.max(0, now.getTime() - startedAt.getTime()),
      };
    }
  }

  return {
    range,
    count: toNumber(agg?.incident_count),
    ongoing: toNumber(agg?.ongoing_count),
    resolved: toNumber(agg?.resolved_count),
    longestMs: toNullableRounded(agg?.longest_ms),
    mttrMs: toNullableRounded(agg?.mttr_ms),
    current,
  };
}

/**
 * Combined authenticated monitor analytics: response-time trend (rollups +
 * raw p95), 90-day daily uptime and incident summary. `rawRetentionDays` is
 * the workspace's effective raw-check retention, reported so the UI can be
 * explicit when p95 only covers the retained portion of a range.
 */
export async function getMonitorAnalytics(
  db: Db,
  monitorId: string,
  range: AnalyticsRange,
  options: { now?: Date; rawRetentionDays?: number } = {},
): Promise<MonitorAnalytics> {
  const now = options.now ?? new Date();
  const rawRetentionDays = normalizeRetentionDays(options.rawRetentionDays);
  const [responseTime, daily, incidents] = await Promise.all([
    getResponseTimeTrend(db, monitorId, range, now, rawRetentionDays),
    getDailyUptimeBuckets(db, monitorId, 90, now),
    getIncidentSummary(db, monitorId, range, now),
  ]);
  const uptimeSummary = summarizeDailyUptime(daily);
  return {
    monitorId,
    range,
    generatedAt: now.toISOString(),
    rawRetentionDays,
    responseTime,
    uptime: {
      days: 90,
      daily,
      uptime: uptimeSummary.uptime,
      daysWithData: uptimeSummary.daysWithData,
    },
    incidents,
  };
}
