import { describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_RANGES,
  analyticsRangeStart,
  getIncidentSummary,
  getMonitorAnalytics,
  getResponseTimeTrend,
  parseAnalyticsRange,
  percentile,
  rangeDays,
  rangeDurationMs,
  summarizeDailyUptime,
  summarizeResponsePoints,
  trendGranularity,
} from "./analytics";
import type { Database } from "./index";

const HOUR = 3_600_000;
const DAY = 86_400_000;
const MONITOR_ID = "11111111-1111-1111-1111-111111111111";
const NOW = new Date("2026-03-01T14:23:45Z");

/** Drizzle sql`` objects aren't strings; join the query chunks for assertions. */
function sqlChunksToString(query: unknown): string {
  const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
  return chunks
    .map((c) => {
      if (typeof c === "string") return c;
      const value = (c as { value?: unknown }).value;
      if (typeof value === "string") return value;
      if (Array.isArray(value)) return value.filter((v) => typeof v === "string").join("");
      return "";
    })
    .join("");
}

function fakeDbWithSequentialRows(rowSets: Record<string, unknown>[][]) {
  const execute = vi.fn();
  for (const rows of rowSets) execute.mockResolvedValueOnce({ rows });
  return { db: { execute } as unknown as Database["db"], execute };
}

describe("parseAnalyticsRange", () => {
  it("accepts the supported ranges", () => {
    for (const range of ANALYTICS_RANGES) {
      expect(parseAnalyticsRange(range)).toBe(range);
    }
  });

  it("rejects unsupported or malformed values", () => {
    for (const raw of [undefined, null, "", "1h", "90d", "24H", "7d ", " 24h", "30", 24, {}, []]) {
      expect(parseAnalyticsRange(raw)).toBeNull();
    }
  });
});

describe("range helpers", () => {
  it("computes rolling starts, durations and day spans", () => {
    expect(rangeDurationMs("24h")).toBe(DAY);
    expect(rangeDurationMs("7d")).toBe(7 * DAY);
    expect(rangeDurationMs("30d")).toBe(30 * DAY);
    expect(analyticsRangeStart("24h", NOW).toISOString()).toBe("2026-02-28T14:23:45.000Z");
    expect(analyticsRangeStart("7d", NOW).toISOString()).toBe("2026-02-22T14:23:45.000Z");
    expect(analyticsRangeStart("30d", NOW).toISOString()).toBe("2026-01-30T14:23:45.000Z");
    expect(rangeDays("24h")).toBe(1);
    expect(rangeDays("7d")).toBe(7);
    expect(rangeDays("30d")).toBe(30);
    expect(trendGranularity("24h")).toBe("hour");
    expect(trendGranularity("7d")).toBe("day");
    expect(trendGranularity("30d")).toBe("day");
  });
});

describe("percentile", () => {
  it("returns null for empty or non-finite-only input", () => {
    expect(percentile([], 0.95)).toBeNull();
    expect(percentile([Number.NaN, Number.POSITIVE_INFINITY], 0.5)).toBeNull();
  });

  it("returns the only value for single-element input", () => {
    expect(percentile([42], 0)).toBe(42);
    expect(percentile([42], 0.95)).toBe(42);
    expect(percentile([42], 1)).toBe(42);
  });

  it("uses linear interpolation matching percentile_cont", () => {
    // sorted: [10, 20, 30, 40]; p=0.95 -> pos 2.85 -> 38.5
    expect(percentile([40, 10, 30, 20], 0.95)).toBeCloseTo(38.5, 10);
    // p=0.5 -> 25; p=0.25 -> 17.5
    expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(percentile([10, 20, 30, 40], 0.25)).toBe(17.5);
    // endpoints
    expect(percentile([10, 20, 30, 40], 0)).toBe(10);
    expect(percentile([10, 20, 30, 40], 1)).toBe(40);
    // odd count: index lands exactly
    expect(percentile([5, 15, 25], 0.5)).toBe(15);
  });

  it("ignores non-finite values and clamps p outside [0, 1]", () => {
    expect(percentile([10, Number.NaN, 20, 30], 0.5)).toBe(20);
    expect(percentile([10, 20], -1)).toBe(10);
    expect(percentile([10, 20], 2)).toBe(20);
  });
});

describe("summarizeResponsePoints", () => {
  it("computes weighted average, totals and uptime", () => {
    const summary = summarizeResponsePoints(
      [
        { start: "a", avgMs: 100, p95Ms: null, p95Samples: 0, slow: 0, total: 3, ok: 3, uptime: 100 },
        { start: "b", avgMs: 200, p95Ms: null, p95Samples: 0, slow: 0, total: 1, ok: 0, uptime: 0 },
        { start: "c", avgMs: null, p95Ms: null, p95Samples: 0, slow: null, total: 2, ok: 1, uptime: 50 },
      ],
      { ms: 250, samples: 4, complete: false },
    );
    // weighted avg = (100*3 + 200*1) / 4 = 125
    expect(summary).toEqual({
      avgMs: 125,
      p95Ms: 250,
      p95Samples: 4,
      p95Complete: false,
      total: 6,
      ok: 4,
      uptime: 67,
    });
  });

  it("returns nulls when there are no points", () => {
    expect(
      summarizeResponsePoints([], { ms: null, samples: 0, complete: true }),
    ).toEqual({
      avgMs: null,
      p95Ms: null,
      p95Samples: 0,
      p95Complete: true,
      total: 0,
      ok: 0,
      uptime: null,
    });
  });
});

describe("summarizeDailyUptime", () => {
  it("aggregates totals across days with data using one decimal", () => {
    expect(
      summarizeDailyUptime([
        { date: "a", total: 3, ok: 3, uptime: 100 },
        { date: "b", total: 0, ok: 0, uptime: null },
        { date: "c", total: 2, ok: 1, uptime: 50 },
      ]),
    ).toEqual({ uptime: 80, daysWithData: 2 });
    expect(
      summarizeDailyUptime([
        { date: "a", total: 300, ok: 299, uptime: 100 },
        { date: "b", total: 0, ok: 0, uptime: null },
      ]),
    ).toEqual({ uptime: 99.7, daysWithData: 1 });
  });

  it("returns null uptime and zero days for no data", () => {
    expect(
      summarizeDailyUptime([{ date: "a", total: 0, ok: 0, uptime: null }]),
    ).toEqual({ uptime: null, daysWithData: 0 });
  });
});

describe("getResponseTimeTrend", () => {
  it("maps hourly rollups + raw current bucket + raw p95 for 24h", async () => {
    const hour15 = new Date("2026-02-28T15:00:00Z").getTime();
    const hour16 = new Date("2026-02-28T16:00:00Z").getTime();
    const hour14 = new Date("2026-03-01T14:00:00Z").getTime();
    const { db, execute } = fakeDbWithSequentialRows([
      [
        { bucket: "2026-02-28T15:00:00.000Z", total: 4, ok: 4, avg_response_ms: 120 },
        { bucket: "2026-02-28T16:00:00.000Z", total: "2", ok: "1", avg_response_ms: "300" },
      ],
      [
        {
          bucket_index: String(Math.floor(hour15 / HOUR)),
          total: "4",
          ok: "4",
          avg_response_ms: "120",
          p95_response_ms: "150.6",
          p95_samples: "4",
          slow_count: "1",
        },
        {
          bucket_index: String(Math.floor(hour14 / HOUR)),
          total: "2",
          ok: "1",
          avg_response_ms: "80",
          p95_response_ms: "95",
          p95_samples: "2",
          slow_count: "0",
        },
      ],
      [{ p95_response_ms: "140.4", p95_samples: "6" }],
    ]);

    const trend = await getResponseTimeTrend(db, MONITOR_ID, "24h", NOW, 14);
    expect(trend.range).toBe("24h");
    expect(trend.granularity).toBe("hour");
    expect(trend.points).toHaveLength(24);

    expect(trend.points[0]).toEqual({
      start: "2026-02-28T15:00:00.000Z",
      avgMs: 120,
      p95Ms: 151,
      p95Samples: 4,
      slow: 1,
      total: 4,
      ok: 4,
      uptime: 100,
    });
    // complete bucket from rollup; no raw rows -> p95 and slow null (honest after pruning)
    expect(trend.points[1]).toEqual({
      start: "2026-02-28T16:00:00.000Z",
      avgMs: 300,
      p95Ms: null,
      p95Samples: 0,
      slow: null,
      total: 2,
      ok: 1,
      uptime: 50,
    });
    // current partial hour from raw checks
    expect(trend.points[23]).toEqual({
      start: "2026-03-01T14:00:00.000Z",
      avgMs: 80,
      p95Ms: 95,
      p95Samples: 2,
      slow: 0,
      total: 2,
      ok: 1,
      uptime: 50,
    });
    // empty middle buckets are zero/null, never NaN
    expect(trend.points[2]).toEqual({
      start: "2026-02-28T17:00:00.000Z",
      avgMs: null,
      p95Ms: null,
      p95Samples: 0,
      slow: null,
      total: 0,
      ok: 0,
      uptime: null,
    });
    // weighted avg = (120*4 + 300*2 + 80*2) / 8 = 155; 6/8 = 75%
    expect(trend.summary).toEqual({
      avgMs: 155,
      p95Ms: 140,
      p95Samples: 6,
      p95Complete: true,
      total: 8,
      ok: 6,
      uptime: 75,
    });

    const rollupSql = sqlChunksToString(execute.mock.calls[0]![0]);
    expect(rollupSql).toContain("check_rollups_hourly");
    expect(rollupSql).toContain("avg_response_ms");
    const rawSql = sqlChunksToString(execute.mock.calls[1]![0]);
    expect(rawSql).toContain("percentile_cont(0.95)");
    expect(rawSql).toContain("slow_count");
    expect(rawSql).toContain("FROM checks");
    expect(rawSql).toContain("checked_at >=");
    expect(rawSql).toContain("checked_at <");
    expect(JSON.stringify(execute.mock.calls[1]![0])).toContain("3600");
  });

  it("groups daily buckets from rollups and marks p95 incomplete when retention < range", async () => {
    const dayIndex = Math.floor(new Date("2026-02-23T00:00:00Z").getTime() / DAY);
    const currentDayIndex = Math.floor(new Date("2026-03-01T00:00:00Z").getTime() / DAY);
    const { db, execute } = fakeDbWithSequentialRows([
      [{ day_index: String(dayIndex), total: "10", ok: "9", avg_response_ms: "250" }],
      [
        {
          bucket_index: String(currentDayIndex),
          total: "3",
          ok: "3",
          avg_response_ms: "90",
          p95_response_ms: "100.2",
          p95_samples: "3",
          slow_count: "1",
        },
      ],
      [{ p95_response_ms: 110, p95_samples: "3" }],
    ]);

    const trend = await getResponseTimeTrend(db, MONITOR_ID, "7d", NOW, 7);
    expect(trend.granularity).toBe("day");
    expect(trend.points).toHaveLength(7);
    expect(trend.points[0]).toEqual({
      start: "2026-02-23T00:00:00.000Z",
      avgMs: 250,
      p95Ms: null,
      p95Samples: 0,
      slow: null,
      total: 10,
      ok: 9,
      uptime: 90,
    });
    expect(trend.points[6]).toEqual({
      start: "2026-03-01T00:00:00.000Z",
      avgMs: 90,
      p95Ms: 100,
      p95Samples: 3,
      slow: 1,
      total: 3,
      ok: 3,
      uptime: 100,
    });
    expect(trend.summary.p95Complete).toBe(true);
    expect(trend.summary.avgMs).toBe(Math.round((250 * 10 + 90 * 3) / 13));

    const dailyRollupSql = sqlChunksToString(execute.mock.calls[0]![0]);
    expect(dailyRollupSql).toContain("day_index");
    expect(dailyRollupSql).toContain("avg_response_ms::numeric * total");

    // 30d with 14-day raw retention: p95 is explicitly incomplete
    const thirty = fakeDbWithSequentialRows([[], [], []]);
    const trend30 = await getResponseTimeTrend(thirty.db, MONITOR_ID, "30d", NOW, 14);
    expect(trend30.points).toHaveLength(30);
    expect(trend30.summary.p95Complete).toBe(false);
    expect(trend30.summary.p95Ms).toBeNull();
    expect(trend30.summary.avgMs).toBeNull();
  });

  it("falls back to raw stats when a complete bucket has no rollup yet", async () => {
    const firstDayIndex = Math.floor(new Date("2026-02-23T00:00:00Z").getTime() / DAY);
    const { db } = fakeDbWithSequentialRows([
      [],
      [
        {
          bucket_index: String(firstDayIndex),
          total: 4,
          ok: 3,
          avg_response_ms: 55,
          p95_response_ms: 75,
          p95_samples: 4,
          slow_count: 2,
        },
      ],
      [{ p95_response_ms: 75, p95_samples: 4 }],
    ]);
    const trend = await getResponseTimeTrend(db, MONITOR_ID, "7d", NOW, 14);
    expect(trend.points[0]).toEqual({
      start: "2026-02-23T00:00:00.000Z",
      avgMs: 55,
      p95Ms: 75,
      p95Samples: 4,
      slow: 2,
      total: 4,
      ok: 3,
      uptime: 75,
    });
  });

  it("returns empty all-null points when no data exists", async () => {
    const { db } = fakeDbWithSequentialRows([[], [], []]);
    const trend = await getResponseTimeTrend(db, MONITOR_ID, "24h", NOW, 14);
    expect(trend.points).toHaveLength(24);
    for (const p of trend.points) {
      expect(p).toMatchObject({ avgMs: null, p95Ms: null, slow: null, total: 0, uptime: null });
    }
    expect(trend.summary).toMatchObject({
      avgMs: null,
      p95Ms: null,
      p95Samples: 0,
      total: 0,
      ok: 0,
      uptime: null,
    });
  });

  it("ignores malformed rows without producing NaN", async () => {
    const { db } = fakeDbWithSequentialRows([
      [{ bucket: "not-a-date", total: 1, ok: 1, avg_response_ms: 5 }],
      [{ bucket_index: "not-a-number", total: 1, ok: 1 }],
      [{ p95_response_ms: "NaN", p95_samples: "0" }],
    ]);
    const trend = await getResponseTimeTrend(db, MONITOR_ID, "24h", NOW, 14);
    for (const p of trend.points) {
      expect(Number.isFinite(p.total)).toBe(true);
      expect(p.avgMs === null || Number.isFinite(p.avgMs)).toBe(true);
      expect(p.p95Ms === null || Number.isFinite(p.p95Ms)).toBe(true);
    }
    expect(trend.summary.p95Ms).toBeNull();
  });
});

describe("getIncidentSummary", () => {
  it("maps snake_case aggregates and the earliest unresolved incident", async () => {
    const { db, execute } = fakeDbWithSequentialRows([
      [
        {
          incident_count: "3",
          ongoing_count: "1",
          resolved_count: "2",
          longest_ms: "3600000.4",
          mttr_ms: "1800000.2",
        },
      ],
      [{ id: "inc-1", started_at: "2026-03-01T12:00:00.000Z" }],
    ]);

    const summary = await getIncidentSummary(db, MONITOR_ID, "24h", NOW);
    expect(summary).toEqual({
      range: "24h",
      count: 3,
      ongoing: 1,
      resolved: 2,
      longestMs: 3600000,
      mttrMs: 1800000,
      current: {
        id: "inc-1",
        startedAt: "2026-03-01T12:00:00.000Z",
        durationMs: 2 * HOUR + 23 * 60_000 + 45_000,
      },
    });

    const aggSql = sqlChunksToString(execute.mock.calls[0]![0]);
    expect(aggSql).toContain("FROM incidents");
    expect(aggSql).toContain("resolved_at IS NULL");
    expect(JSON.stringify(execute.mock.calls[0]![0])).toContain("2026-02-28T14:23:45.000Z");
    const currentSql = sqlChunksToString(execute.mock.calls[1]![0]);
    expect(currentSql).toContain("ORDER BY started_at ASC");
    expect(currentSql).toContain("LIMIT 1");
  });

  it("returns zero/null metrics when there are no incidents", async () => {
    const { db } = fakeDbWithSequentialRows([[{}], []]);
    const summary = await getIncidentSummary(db, MONITOR_ID, "7d", NOW);
    expect(summary).toEqual({
      range: "7d",
      count: 0,
      ongoing: 0,
      resolved: 0,
      longestMs: null,
      mttrMs: null,
      current: null,
    });
  });

  it("ignores malformed current incident timestamps", async () => {
    const { db } = fakeDbWithSequentialRows([
      [{ incident_count: 0, ongoing_count: 0, resolved_count: 0, longest_ms: null, mttr_ms: null }],
      [{ id: "inc-1", started_at: "not-a-date" }],
    ]);
    const summary = await getIncidentSummary(db, MONITOR_ID, "30d", NOW);
    expect(summary.current).toBeNull();
    expect(summary.longestMs).toBeNull();
  });
});

describe("getMonitorAnalytics", () => {
  function fakeAnalyticsDb() {
    const execute = vi.fn(async (query: unknown) => {
      const text = sqlChunksToString(query);
      if (text.includes("FROM check_rollups_hourly") && text.includes("avg_response_ms")) {
        return {
          rows: [
            {
              bucket: "2026-03-01T13:00:00.000Z",
              total: 6,
              ok: 6,
              avg_response_ms: 100,
            },
          ],
        };
      }
      if (text.includes("FROM check_rollups_hourly")) {
        const dayIndex = Math.floor(new Date("2026-02-28T00:00:00Z").getTime() / DAY);
        return { rows: [{ day_index: dayIndex, total: 12, ok: 11 }] };
      }
      if (text.includes("percentile_cont") && text.includes("GROUP BY 1")) {
        return {
          rows: [
            {
              bucket_index: Math.floor(new Date("2026-03-01T13:00:00Z").getTime() / HOUR),
              total: 6,
              ok: 6,
              avg_response_ms: 100,
              p95_response_ms: 180,
              p95_samples: 6,
            },
          ],
        };
      }
      if (text.includes("percentile_cont")) {
        return { rows: [{ p95_response_ms: 180, p95_samples: 6 }] };
      }
      if (text.includes("FROM checks")) {
        return { rows: [{ total: 2, ok: 2 }] };
      }
      if (text.includes("FROM incidents") && text.includes("count(*)")) {
        return {
          rows: [
            {
              incident_count: 1,
              ongoing_count: 0,
              resolved_count: 1,
              longest_ms: 60000,
              mttr_ms: 60000,
            },
          ],
        };
      }
      if (text.includes("FROM incidents")) {
        return { rows: [] };
      }
      return { rows: [] };
    });
    return { db: { execute } as unknown as Database["db"], execute };
  }

  it("combines trend, 90-day uptime and incident summary", async () => {
    const { db } = fakeAnalyticsDb();
    const analytics = await getMonitorAnalytics(db, MONITOR_ID, "24h", {
      now: NOW,
      rawRetentionDays: 14,
    });

    expect(analytics.monitorId).toBe(MONITOR_ID);
    expect(analytics.range).toBe("24h");
    expect(analytics.generatedAt).toBe(NOW.toISOString());
    expect(analytics.rawRetentionDays).toBe(14);
    expect(analytics.responseTime.points).toHaveLength(24);
    expect(analytics.responseTime.summary).toMatchObject({
      p95Ms: 180,
      p95Samples: 6,
      p95Complete: true,
    });
    expect(analytics.uptime.days).toBe(90);
    expect(analytics.uptime.daily).toHaveLength(90);
    expect(analytics.uptime.daysWithData).toBe(2);
    // 13/14 = 92.9%
    expect(analytics.uptime.uptime).toBe(92.9);
    expect(analytics.incidents).toMatchObject({ count: 1, resolved: 1, longestMs: 60000 });
  });

  it("normalizes invalid retention values to the 14-day fallback", async () => {
    const { db } = fakeAnalyticsDb();
    const analytics = await getMonitorAnalytics(db, MONITOR_ID, "30d", {
      now: NOW,
      rawRetentionDays: 0,
    });
    expect(analytics.rawRetentionDays).toBe(14);
    expect(analytics.responseTime.summary.p95Complete).toBe(false);
  });
});
