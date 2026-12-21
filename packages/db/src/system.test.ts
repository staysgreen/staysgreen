import { describe, expect, it, vi } from "vitest";
import {
  WORKER_LIVENESS_ALERT_KEY,
  ensureSystemAlertState,
  getSystemAlertState,
  getSystemMonitorStats,
  listWorkerHeartbeats,
  markSystemAlertNotified,
  pruneOldWorkerHeartbeats,
  transitionSystemAlertStatus,
  upsertWorkerHeartbeat,
  workerHeartbeatRetentionCutoff,
} from "./system";
import type { Database } from "./index";

type FakeDb = Database["db"];

function fakeDbWithRows(rows: Record<string, unknown>[]) {
  const execute = vi.fn().mockResolvedValue({ rows });
  return { db: { execute } as unknown as FakeDb, execute };
}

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

describe("upsertWorkerHeartbeat", () => {
  it("upserts by worker_id with last-write-wins timestamps and metadata", async () => {
    const { db, execute } = fakeDbWithRows([]);
    await upsertWorkerHeartbeat(db, {
      workerId: "worker-1",
      startedAt: new Date("2026-12-01T10:00:00Z"),
      lastSeenAt: new Date("2026-12-01T10:05:00Z"),
      version: "0.3.0",
      region: "eu-west-1",
    });
    expect(execute).toHaveBeenCalledTimes(1);
    const query = execute.mock.calls[0]![0];
    const text = sqlChunksToString(query);
    expect(text).toContain("INSERT INTO worker_heartbeats");
    expect(text).toContain("ON CONFLICT (worker_id) DO UPDATE SET");
    expect(text).toContain("last_seen_at = EXCLUDED.last_seen_at");
    expect(text).toContain("started_at = EXCLUDED.started_at");
    const serialized = JSON.stringify(query);
    expect(serialized).toContain("worker-1");
    expect(serialized).toContain("2026-12-01T10:00:00.000Z");
    expect(serialized).toContain("2026-12-01T10:05:00.000Z");
    expect(serialized).toContain("0.3.0");
    expect(serialized).toContain("eu-west-1");
  });

  it("writes NULL metadata when version/region are omitted", async () => {
    const { db, execute } = fakeDbWithRows([]);
    await upsertWorkerHeartbeat(db, {
      workerId: "worker-2",
      startedAt: new Date("2026-12-01T10:00:00Z"),
      lastSeenAt: new Date("2026-12-01T10:00:05Z"),
    });
    const query = execute.mock.calls[0]![0];
    expect(JSON.stringify(query)).toContain("null");
  });
});

describe("listWorkerHeartbeats", () => {
  it("maps snake_case rows (with string timestamps) field-by-field", async () => {
    const { db, execute } = fakeDbWithRows([
      {
        worker_id: "alpha-1",
        started_at: "2026-12-01T09:00:00.000Z",
        last_seen_at: "2026-12-01T10:00:00.000Z",
        version: "0.3.0",
        region: "eu",
      },
      {
        worker_id: "beta-2",
        started_at: new Date("2026-12-01T09:30:00Z"),
        last_seen_at: "2026-12-01T09:59:00.000Z",
        version: null,
        region: null,
      },
    ]);
    const workers = await listWorkerHeartbeats(db);
    expect(workers).toEqual([
      {
        workerId: "alpha-1",
        startedAt: new Date("2026-12-01T09:00:00.000Z"),
        lastSeenAt: new Date("2026-12-01T10:00:00.000Z"),
        version: "0.3.0",
        region: "eu",
      },
      {
        workerId: "beta-2",
        startedAt: new Date("2026-12-01T09:30:00.000Z"),
        lastSeenAt: new Date("2026-12-01T09:59:00.000Z"),
        version: null,
        region: null,
      },
    ]);
    const text = sqlChunksToString(execute.mock.calls[0]![0]);
    expect(text).toContain("FROM worker_heartbeats");
    expect(text).toContain("ORDER BY last_seen_at DESC");
  });

  it("returns [] when no worker has reported", async () => {
    const { db } = fakeDbWithRows([]);
    expect(await listWorkerHeartbeats(db)).toEqual([]);
  });
});

describe("workerHeartbeatRetentionCutoff / pruneOldWorkerHeartbeats", () => {
  const now = new Date("2026-12-10T12:00:00.000Z");

  it("computes the cutoff from the retention days", () => {
    expect(workerHeartbeatRetentionCutoff(7, now).toISOString()).toBe("2026-12-03T12:00:00.000Z");
    expect(workerHeartbeatRetentionCutoff(1, now).toISOString()).toBe("2026-12-09T12:00:00.000Z");
  });

  it("falls back to 7 days (or the supplied fallback) for invalid values", () => {
    expect(workerHeartbeatRetentionCutoff(0, now).toISOString()).toBe("2026-12-03T12:00:00.000Z");
    expect(workerHeartbeatRetentionCutoff(Number.NaN, now).toISOString()).toBe("2026-12-03T12:00:00.000Z");
    expect(workerHeartbeatRetentionCutoff(30, now, 14).toISOString()).toBe("2026-11-10T12:00:00.000Z");
    expect(workerHeartbeatRetentionCutoff(0, now, 0).toISOString()).toBe("2026-12-03T12:00:00.000Z");
  });

  it("deletes rows older than the cutoff and returns rowCount", async () => {
    const db = { execute: vi.fn().mockResolvedValue({ rowCount: 3 }) } as unknown as FakeDb;
    const deleted = await pruneOldWorkerHeartbeats(db, 7, now);
    expect(deleted).toBe(3);
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("DELETE FROM worker_heartbeats");
    expect(call).toContain("2026-12-03T12:00:00.000Z");
  });

  it("returns 0 when the driver has no rowCount", async () => {
    const db = { execute: vi.fn().mockResolvedValue({}) } as unknown as FakeDb;
    expect(await pruneOldWorkerHeartbeats(db)).toBe(0);
  });
});

describe("getSystemMonitorStats", () => {
  it("maps snake_case counts and string timestamps", async () => {
    const { db } = fakeDbWithRows([
      {
        last_check_at: "2026-12-01T10:00:00.000Z",
        due_monitors: "4",
        overdue_monitors: "1",
      },
    ]);
    const stats = await getSystemMonitorStats(db);
    expect(stats).toEqual({
      lastCheckAt: new Date("2026-12-01T10:00:00.000Z"),
      dueMonitors: 4,
      overdueMonitors: 1,
    });
  });

  it("returns zero counts and a null last check when empty", async () => {
    const { db } = fakeDbWithRows([{ last_check_at: null, due_monitors: null, overdue_monitors: null }]);
    expect(await getSystemMonitorStats(db)).toEqual({
      lastCheckAt: null,
      dueMonitors: 0,
      overdueMonitors: 0,
    });
    const empty = fakeDbWithRows([]);
    expect(await getSystemMonitorStats(empty.db)).toEqual({
      lastCheckAt: null,
      dueMonitors: 0,
      overdueMonitors: 0,
    });
  });

  it("uses the scheduler due predicate and counts overdue monitors", async () => {
    const { db, execute } = fakeDbWithRows([]);
    await getSystemMonitorStats(db);
    const text = sqlChunksToString(execute.mock.calls[0]![0]);
    expect(text).toContain("FROM monitors");
    expect(text).toContain("type <> 'push'");
    expect(text).toContain("interval_seconds * 2");
    expect(text).toContain("max(last_checked_at) FILTER");
  });
});

describe("system alert state", () => {
  const stateRow = {
    key: WORKER_LIVENESS_ALERT_KEY,
    status: "stale",
    since: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
    last_notified_at: "2026-12-01T10:00:05.000Z",
  };

  it("maps the persisted row field-by-field", async () => {
    const { db } = fakeDbWithRows([stateRow]);
    expect(await getSystemAlertState(db)).toEqual({
      key: WORKER_LIVENESS_ALERT_KEY,
      status: "stale",
      since: new Date("2026-12-01T10:00:00.000Z"),
      updatedAt: new Date("2026-12-01T10:00:00.000Z"),
      lastNotifiedAt: new Date("2026-12-01T10:00:05.000Z"),
    });
  });

  it("handles null last_notified_at and missing rows", async () => {
    const { db } = fakeDbWithRows([{ ...stateRow, last_notified_at: null }]);
    expect((await getSystemAlertState(db))?.lastNotifiedAt).toBeNull();
    const missing = fakeDbWithRows([]);
    expect(await getSystemAlertState(missing.db)).toBeNull();
  });

  it("ensureSystemAlertState returns an existing row without inserting", async () => {
    const { db, execute } = fakeDbWithRows([stateRow]);
    const state = await ensureSystemAlertState(db, WORKER_LIVENESS_ALERT_KEY, new Date());
    expect(state.status).toBe("stale");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("ensureSystemAlertState inserts a healthy row when absent then rereads", async () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [
          {
            key: WORKER_LIVENESS_ALERT_KEY,
            status: "healthy",
            since: now.toISOString(),
            updated_at: now.toISOString(),
            last_notified_at: null,
          },
        ],
      });
    const db = { execute } as unknown as FakeDb;
    const state = await ensureSystemAlertState(db, WORKER_LIVENESS_ALERT_KEY, now);
    expect(state).toEqual({
      key: WORKER_LIVENESS_ALERT_KEY,
      status: "healthy",
      since: now,
      updatedAt: now,
      lastNotifiedAt: null,
    });
    const insertSql = sqlChunksToString(execute.mock.calls[1]![0]);
    expect(insertSql).toContain("INSERT INTO system_alert_state");
    expect(insertSql).toContain("ON CONFLICT (key) DO NOTHING");
  });

  it("falls back to an in-memory healthy state when insert still returns nothing", async () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rowCount: 0 })
      .mockResolvedValueOnce({ rows: [] });
    const db = { execute } as unknown as FakeDb;
    const state = await ensureSystemAlertState(db, WORKER_LIVENESS_ALERT_KEY, now);
    expect(state.status).toBe("healthy");
    expect(state.since).toBe(now);
  });

  it("transitionSystemAlertStatus returns the claimed row only on change", async () => {
    const { db, execute } = fakeDbWithRows([stateRow]);
    const claimed = await transitionSystemAlertStatus(db, WORKER_LIVENESS_ALERT_KEY, "stale", new Date());
    expect(claimed?.status).toBe("stale");
    const text = sqlChunksToString(execute.mock.calls[0]![0]);
    expect(text).toContain("UPDATE system_alert_state");
    expect(text).toContain("WHERE key =");
    expect(text).toContain("status <>");
    expect(text).toContain("RETURNING");

    const loser = fakeDbWithRows([]);
    expect(await transitionSystemAlertStatus(loser.db, WORKER_LIVENESS_ALERT_KEY, "stale")).toBeNull();
  });

  it("markSystemAlertNotified stamps last_notified_at", async () => {
    const db = { execute: vi.fn().mockResolvedValue({ rowCount: 1 }) } as unknown as FakeDb;
    const now = new Date("2026-12-01T12:34:56.000Z");
    await markSystemAlertNotified(db, WORKER_LIVENESS_ALERT_KEY, now);
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("UPDATE system_alert_state");
    expect(call).toContain("last_notified_at");
    expect(call).toContain("2026-12-01T12:34:56.000Z");
  });
});
