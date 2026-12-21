import { describe, expect, it, vi } from "vitest";
import {
  AUTO_RESOLVE_PERFORMANCE_UPDATE_MESSAGE,
  AUTO_RESOLVE_UPDATE_MESSAGE,
  auditRetentionCutoff,
  applyRegionalCheck,
  bucketizeDays,
  bucketizeWindow,
  claimDueMonitors,
  claimDueMonitorsForRegion,
  claimDueReminders,
  claimLatePushMonitors,
  getMonitorDailyUptime,
  getMonitorUptimeWindows,
  getUptimeBuckets,
  listHoursToRollup,
  listMonitorRegionStates,
  recordCheck,
  recordPushPing,
  recordPushEvent,
  pruneOldAuditLogs,
  pruneOldChecks,
  pruneOldMcpToolCalls,
  pruneOldNotificationDeliveries,
  resolveOpenIncidents,
  upsertMonitorRegionState,
} from "./ops";
import { incidents, incidentUpdates } from "./schema";
import type { Database } from "./index";

const HOUR = 3_600_000;
const DAY = 86_400_000;

describe("listHoursToRollup", () => {
  const now = new Date("2026-03-01T14:23:45Z"); // current hour: 14:00

  it("returns the last complete hour when nothing was rolled up yet", () => {
    const hours = listHoursToRollup(null, now, 48);
    expect(hours).toHaveLength(48);
    expect(hours[hours.length - 1]!.toISOString()).toBe("2026-03-01T13:00:00.000Z");
  });

  it("continues right after the watermark", () => {
    const lastHour = new Date("2026-03-01T11:00:00Z");
    const hours = listHoursToRollup(lastHour, now);
    expect(hours).toEqual([
      new Date("2026-03-01T12:00:00Z"),
      new Date("2026-03-01T13:00:00Z"),
    ]);
  });

  it("is empty when up to date (current hour is never rolled up)", () => {
    const lastHour = new Date("2026-03-01T13:00:00Z");
    expect(listHoursToRollup(lastHour, now)).toEqual([]);
  });

  it("never rolls the current (incomplete) hour", () => {
    const hours = listHoursToRollup(null, now, 3);
    for (const h of hours) {
      expect(h.getTime()).toBeLessThan(new Date("2026-03-01T14:00:00Z").getTime());
    }
  });
});

describe("auditRetentionCutoff", () => {
  const now = new Date("2026-12-02T12:00:00.000Z");

  it("is exactly now minus the retention window", () => {
    expect(auditRetentionCutoff(90, now).toISOString()).toBe("2026-09-03T12:00:00.000Z");
  });

  it("handles other windows (30/7/1 days)", () => {
    expect(auditRetentionCutoff(30, now).toISOString()).toBe("2026-11-02T12:00:00.000Z");
    expect(auditRetentionCutoff(7, now).toISOString()).toBe("2026-11-25T12:00:00.000Z");
    expect(auditRetentionCutoff(1, now).toISOString()).toBe("2026-12-01T12:00:00.000Z");
  });

  it("0 days keeps nothing older than now", () => {
    expect(auditRetentionCutoff(0, now).getTime()).toBe(now.getTime());
  });

  it("survives DST-ish month boundaries (Feb → Mar)", () => {
    const feb = new Date("2026-02-20T00:00:00.000Z");
    expect(auditRetentionCutoff(28, feb).toISOString()).toBe("2026-01-23T00:00:00.000Z");
  });
});

describe("pruneOldChecks", () => {
  it("uses each workspace's retention with the instance default as fallback", async () => {
    const db = {
      execute: vi.fn().mockResolvedValue({ rowCount: 12 }),
    } as unknown as Database["db"];
    const deleted = await pruneOldChecks(db, 21);
    expect(deleted).toBe(12);

    const query = (db.execute as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    const sqlText = sqlChunksToString(query);
    expect(sqlText).toContain("DELETE FROM checks c");
    expect(sqlText).toContain("workspaces");
    expect(sqlText).toContain("retention_days");
    expect(sqlText).toContain("make_interval");
    expect(JSON.stringify(query)).toContain("21");
  });

  it("falls back to 14 days when the default is invalid", async () => {
    const db = {
      execute: vi.fn().mockResolvedValue({ rowCount: 0 }),
    } as unknown as Database["db"];
    await pruneOldChecks(db, 0);

    const query = (db.execute as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(JSON.stringify(query)).toContain("14");
  });

  it("returns 0 when the driver reports no rowCount", async () => {
    const db = { execute: vi.fn().mockResolvedValue({}) } as unknown as Database["db"];
    expect(await pruneOldChecks(db, 14)).toBe(0);
  });
});

describe("pruneOldAuditLogs", () => {
  it("deletes with the computed cutoff and returns rowCount", async () => {
    const db = {
      execute: vi.fn().mockResolvedValue({ rowCount: 7 }),
    } as unknown as Database["db"];
    const deleted = await pruneOldAuditLogs(db, 90, new Date("2026-12-02T12:00:00.000Z"));
    expect(deleted).toBe(7);
    // the DELETE must target audit_logs with the fake-clock cutoff baked in
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("audit_logs");
    expect(call).toContain("2026-09-03T12:00:00.000Z");
  });

  it("returns 0 when the driver reports no rowCount", async () => {
    const db = { execute: vi.fn().mockResolvedValue({}) } as unknown as Database["db"];
    expect(await pruneOldAuditLogs(db, 90)).toBe(0);
  });
});

describe("pruneOldMcpToolCalls", () => {
  it("deletes old MCP tool-call rows with the computed cutoff", async () => {
    const db = { execute: vi.fn().mockResolvedValue({ rowCount: 3 }) } as unknown as Database["db"];
    const deleted = await pruneOldMcpToolCalls(db, 90, new Date("2026-12-02T12:00:00.000Z"));
    expect(deleted).toBe(3);
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("mcp_tool_calls");
    expect(call).toContain("2026-09-03T12:00:00.000Z");
  });

  it("returns 0 when rowCount is missing", async () => {
    const db = { execute: vi.fn().mockResolvedValue({}) } as unknown as Database["db"];
    expect(await pruneOldMcpToolCalls(db, 90)).toBe(0);
  });
});

describe("pruneOldNotificationDeliveries", () => {
  it("deletes old delivery rows with the computed cutoff", async () => {
    const db = { execute: vi.fn().mockResolvedValue({ rowCount: 9 }) } as unknown as Database["db"];
    const deleted = await pruneOldNotificationDeliveries(db, 30, new Date("2026-12-02T12:00:00.000Z"));
    expect(deleted).toBe(9);
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("notification_deliveries");
    expect(call).toContain("2026-11-02T12:00:00.000Z");
  });

  it("returns 0 when rowCount is missing", async () => {
    const db = { execute: vi.fn().mockResolvedValue({}) } as unknown as Database["db"];
    expect(await pruneOldNotificationDeliveries(db, 30)).toBe(0);
  });
});

function fakeDbWithRows(rows: Record<string, unknown>[]) {
  return {
    execute: vi.fn().mockResolvedValue({ rows }),
  } as unknown as Database["db"];
}

const MONITOR_ID = "11111111-1111-1111-1111-111111111111";
const USER_ID = "22222222-2222-2222-2222-222222222222";

/** Raw SQL RETURNING m.* yields snake_case columns — exactly as pg does. */
const snakeRow = {
  id: MONITOR_ID,
  user_id: USER_ID,
  name: "site",
  type: "http",
  target: "https://example.com",
  port: null,
  interval_seconds: 60,
  timeout_seconds: 30,
  status: "up",
  failure_threshold: 3,
  consecutive_failures: 2,
  response_time_threshold_ms: 750,
  response_time_threshold_consecutive: 4,
  consecutive_slow: 2,
  notify_email: null,
  slack_webhook_url: null,
  telegram_chat_id: null,
  http_assertions: [{ type: "header", name: "content-type", operator: "contains", value: "json" }],
  last_checked_at: new Date("2026-01-01T00:00:00Z"),
  created_at: new Date("2026-01-01T00:00:00Z"),
};

describe("claimDueMonitors", () => {
  it("maps snake_case SQL rows to camelCase Monitor objects", async () => {
    const monitors = await claimDueMonitors(fakeDbWithRows([snakeRow]));
    expect(monitors).toHaveLength(1);
    const m = monitors[0]!;
    expect(m.id).toBe(MONITOR_ID);
    expect(m.userId).toBe(USER_ID);
    expect(m.intervalSeconds).toBe(60);
    // critical: a NaN or undefined timeout would abort every check instantly
    expect(m.timeoutSeconds).toBe(30);
    expect(Number.isFinite(m.timeoutSeconds * 1000)).toBe(true);
    // threshold/counter survive the raw-SQL → camelCase hop (worker restarts rely on this)
    expect(m.failureThreshold).toBe(3);
    expect(m.consecutiveFailures).toBe(2);
    expect(m.responseTimeThresholdMs).toBe(750);
    expect(m.responseTimeThresholdConsecutive).toBe(4);
    expect(m.consecutiveSlow).toBe(2);
    expect(m.httpAssertions).toEqual([
      { type: "header", name: "content-type", operator: "contains", value: "json" },
    ]);
  });

  it("never yields a NaN timeout even when a column is missing", async () => {
    const brokenRow = { ...snakeRow, timeout_seconds: undefined };
    const monitors = await claimDueMonitors(fakeDbWithRows([brokenRow]));
    const timeoutMs = monitors[0]!.timeoutSeconds * 1000;
    expect(Number.isFinite(timeoutMs)).toBe(true);
  });

  it("defaults disabled response-time settings when legacy rows lack the columns", async () => {
    const legacyRow = {
      ...snakeRow,
      response_time_threshold_ms: undefined,
      response_time_threshold_consecutive: undefined,
      consecutive_slow: undefined,
    };
    const [m] = await claimDueMonitors(fakeDbWithRows([legacyRow]));
    expect(m!.responseTimeThresholdMs).toBeNull();
    expect(m!.responseTimeThresholdConsecutive).toBe(3);
    expect(m!.consecutiveSlow).toBe(0);
  });

  it("maps response-time settings on late push monitors too", async () => {
    const pushRow = {
      ...snakeRow,
      type: "push",
      push_token: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      response_time_threshold_ms: null,
      response_time_threshold_consecutive: 5,
      consecutive_slow: 0,
    };
    const [m] = await claimLatePushMonitors(fakeDbWithRows([pushRow]));
    expect(m!.responseTimeThresholdMs).toBeNull();
    expect(m!.responseTimeThresholdConsecutive).toBe(5);
    expect(m!.consecutiveSlow).toBe(0);
  });

  it("passes the batch limit as a parameter", async () => {
    const db = fakeDbWithRows([]);
    await claimDueMonitors(db, 17);
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("17");
  });

  it("maps grpc/websocket/whois/smtp fields and domain expiry from snake_case rows", async () => {
    const row = {
      ...snakeRow,
      type: "grpc",
      grpc_service: "my.Service",
      grpc_tls: true,
      whois_server: "whois.example.com",
      smtp_start_tls: true,
      http_headers: { "X-Api-Key": "secret" },
      domain_expires_at: "2027-05-06T07:08:09.000Z",
    };
    const monitors = await claimDueMonitors(fakeDbWithRows([row]));
    const m = monitors[0]!;
    expect(m.type).toBe("grpc");
    expect(m.grpcService).toBe("my.Service");
    expect(m.grpcTls).toBe(true);
    expect(m.whoisServer).toBe("whois.example.com");
    expect(m.smtpStartTls).toBe(true);
    expect(m.httpHeaders).toEqual({ "X-Api-Key": "secret" });
    expect(m.domainExpiresAt).toEqual(new Date("2027-05-06T07:08:09.000Z"));
  });

  it("excludes push monitors from the due-claim (they are never executed)", async () => {
    const db = fakeDbWithRows([]);
    await claimDueMonitors(db);
    const sqlText = sqlChunksToString((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(sqlText).toContain("type <> 'push'");
  });
});

/** Drizzle sql`` objects aren't strings; join the query chunks for assertions. */
function sqlChunksToString(query: unknown): string {
  const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
  return chunks
    .map((c) => {
      if (c == null) return "";
      if (typeof c === "string") return c;
      const value = (c as { value?: unknown }).value;
      if (typeof value === "string") return value;
      if (Array.isArray(value)) return value.filter((v) => typeof v === "string").join("");
      return "";
    })
    .join("");
}

describe("claimLatePushMonitors", () => {
  /** Same snake_case shape as claimDueMonitors' rows. */
  const pushRow = {
    ...snakeRow,
    type: "push",
    push_token: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    last_pushed_at: new Date("2026-01-01T00:05:00Z"),
    grace_seconds: null,
    cron_expression: "0 2 * * *",
    cron_timezone: "Europe/Berlin",
    max_run_seconds: 300,
    last_started_at: new Date("2026-01-01T00:04:00Z"),
    last_finished_at: new Date("2026-01-01T00:05:00Z"),
    last_duration_ms: "60000",
  };

  it("maps snake_case SQL rows to camelCase Monitor objects (including schedule/lifecycle)", async () => {
    const monitors = await claimLatePushMonitors(fakeDbWithRows([pushRow]));
    expect(monitors).toHaveLength(1);
    const m = monitors[0]!;
    expect(m.type).toBe("push");
    expect(m.pushToken).toBe("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    expect(m.lastPushedAt).toEqual(new Date("2026-01-01T00:05:00Z"));
    expect(m.graceSeconds).toBeNull();
    expect(m.cronExpression).toBe("0 2 * * *");
    expect(m.cronTimezone).toBe("Europe/Berlin");
    expect(m.maxRunSeconds).toBe(300);
    expect(m.lastStartedAt).toEqual(new Date("2026-01-01T00:04:00Z"));
    expect(m.lastFinishedAt).toEqual(new Date("2026-01-01T00:05:00Z"));
    // pg returns integers/bigints as strings in raw rows
    expect(m.lastDurationMs).toBe(60000);
    expect(m.intervalSeconds).toBe(60);
    expect(Number.isFinite(m.timeoutSeconds * 1000)).toBe(true);
  });

  it("defaults missing schedule/lifecycle columns to null", async () => {
    const monitors = await claimLatePushMonitors(fakeDbWithRows([{ ...snakeRow, type: "push" }]));
    const m = monitors[0]!;
    expect(m.cronExpression).toBeNull();
    expect(m.cronTimezone).toBeNull();
    expect(m.maxRunSeconds).toBeNull();
    expect(m.lastStartedAt).toBeNull();
    expect(m.lastFinishedAt).toBeNull();
    expect(m.lastDurationMs).toBeNull();
  });

  it("claims only push monitors and tolerates silence via interval + grace", async () => {
    const db = fakeDbWithRows([]);
    await claimLatePushMonitors(db);
    const sqlText = sqlChunksToString((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(sqlText).toContain("type = 'push'");
    expect(sqlText).toContain("coalesce(last_pushed_at, created_at)");
    expect(sqlText).toContain("coalesce(grace_seconds, interval_seconds)");
    // schedule + running + event claim branches
    expect(sqlText).toContain("cron_expression IS NOT NULL");
    expect(sqlText).toContain("cron_expression IS NULL");
    expect(sqlText).toContain("last_started_at");
    expect(sqlText).toContain("last_finished_at");
    expect(sqlText).toContain("max_run_seconds");
  });

  it("passes the batch limit as a parameter", async () => {
    const db = fakeDbWithRows([]);
    await claimLatePushMonitors(db, 3);
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("3");
  });
});

describe("claimDueReminders", () => {
  const dueRow = {
    ...snakeRow,
    workspace_id: "44444444-4444-4444-4444-444444444444",
    alert_reminder_minutes: 15,
    max_reminders: 3,
    snoozed_until: "2026-01-01T00:00:00Z",
    snoozed_at: "2025-12-31T23:00:00Z",
    snoozed_by: USER_ID,
    snooze_reason: "maintenance",
    escalation_channel_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    incident_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    reminder_number: "2",
    incident_started_at: "2026-01-01T00:00:00Z",
    incident_message: "HTTP 500",
    next_reminder_at: "2026-01-01T00:30:00Z",
  };

  it("maps snake_case incident + monitor fields to camelCase due reminders", async () => {
    const rows = await claimDueReminders(fakeDbWithRows([dueRow]));
    expect(rows).toHaveLength(1);
    const due = rows[0]!;
    expect(due.incidentId).toBe("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    expect(due.reminderNumber).toBe(2); // string numeric coerced
    expect(due.incidentMessage).toBe("HTTP 500");
    expect(due.incidentStartedAt).toEqual(new Date("2026-01-01T00:00:00Z"));
    expect(due.nextReminderAt).toEqual(new Date("2026-01-01T00:30:00Z"));
    expect(due.monitor.id).toBe(MONITOR_ID);
    expect(due.monitor.intervalSeconds).toBe(60);
    expect(due.monitor.alertReminderMinutes).toBe(15);
    expect(due.monitor.maxReminders).toBe(3);
    expect(due.monitor.snoozedUntil).toEqual(new Date("2026-01-01T00:00:00Z"));
    expect(due.monitor.snoozedBy).toBe(USER_ID);
    expect(due.monitor.snoozeReason).toBe("maintenance");
    expect(due.monitor.escalationChannelId).toBe("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  });

  it("defaults omitted reminder columns defensively", async () => {
    const rows = await claimDueReminders(fakeDbWithRows([{ ...dueRow, reminder_number: undefined }]));
    expect(rows[0]!.reminderNumber).toBe(1);
    expect(rows[0]!.monitor.maxReminders).toBe(3);
    expect(rows[0]!.monitor.alertReminderMinutes).toBe(15);
  });

  it("claims with FOR UPDATE SKIP LOCKED, stops on ack/resolve/snooze and advances the schedule", async () => {
    const db = fakeDbWithRows([]);
    await claimDueReminders(db, 7);
    const query = (db.execute as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    const sqlText = sqlChunksToString(query);
    expect(sqlText).toContain("FOR UPDATE OF i SKIP LOCKED");
    expect(sqlText).toContain("i.resolved_at IS NULL");
    expect(sqlText).toContain("i.acknowledged_at IS NULL");
    expect(sqlText).toContain("m.snoozed_until IS NULL OR m.snoozed_until <= now()");
    expect(sqlText).toContain("i.reminders_sent < m.max_reminders");
    expect(sqlText).toContain("reminders_sent = i.reminders_sent + 1");
    expect(sqlText).toContain("next_reminder_at");
    expect(JSON.stringify(query)).toContain("7");
  });

  it("maps new monitor fields in claimDueMonitors / claimLatePushMonitors", async () => {
    const extra = {
      ...snakeRow,
      snoozed_until: "2026-01-01T01:00:00Z",
      alert_reminder_minutes: 30,
      max_reminders: 5,
      escalation_channel_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
    };
    const [m] = await claimDueMonitors(fakeDbWithRows([extra]));
    expect(m!.snoozedUntil).toEqual(new Date("2026-01-01T01:00:00Z"));
    expect(m!.alertReminderMinutes).toBe(30);
    expect(m!.maxReminders).toBe(5);
    expect(m!.escalationChannelId).toBe("cccccccc-cccc-cccc-cccc-cccccccccccc");
  });
});

describe("recordPushEvent / recordPushPing", () => {
  function fakePingDb() {
    const values = vi.fn().mockResolvedValue(undefined);
    const set = vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) }));
    const insert = vi.fn(() => ({ values }));
    const update = vi.fn(() => ({ set }));
    return {
      db: { insert, update } as unknown as Database["db"],
      insert,
      update,
      values,
      set,
    };
  }

  it("records an ok check row plus the event timestamp patch", async () => {
    const fake = fakePingDb();
    const startedAt = new Date("2026-06-01T01:00:00Z");
    await recordPushEvent(fake.db, MONITOR_ID, "starting import", { lastStartedAt: startedAt });

    expect(fake.insert).toHaveBeenCalledTimes(1);
    expect(fake.values).toHaveBeenCalledWith(
      expect.objectContaining({ monitorId: MONITOR_ID, ok: true, responseTimeMs: null, message: "starting import" }),
    );
    expect(fake.update).toHaveBeenCalledTimes(1);
    expect(fake.set).toHaveBeenCalledWith({ lastStartedAt: startedAt });
  });

  it("recordPushPing (legacy single ping) stamps pushed + finished timestamps", async () => {
    const fake = fakePingDb();
    const pushedAt = new Date("2026-06-01T01:00:00Z");
    await recordPushPing(fake.db, MONITOR_ID, "nightly import done", pushedAt);

    expect(fake.insert).toHaveBeenCalledTimes(1);
    expect(fake.values).toHaveBeenCalledWith(
      expect.objectContaining({ monitorId: MONITOR_ID, ok: true, responseTimeMs: null, message: "nightly import done" }),
    );
    expect(fake.update).toHaveBeenCalledTimes(1);
    expect(fake.set).toHaveBeenCalledWith({ lastPushedAt: pushedAt, lastFinishedAt: pushedAt });
  });

  it("stores a null message when no ?msg= was supplied", async () => {
    const fake = fakePingDb();
    await recordPushPing(fake.db, MONITOR_ID, null);
    expect(fake.values).toHaveBeenCalledWith(
      expect.objectContaining({ monitorId: MONITOR_ID, ok: true, message: null }),
    );
  });
});

describe("recordCheck", () => {
  function fakeRecordDb() {
    const values = vi.fn().mockResolvedValue(undefined);
    const insert = vi.fn(() => ({ values }));
    return { db: { insert } as unknown as Database["db"], insert, values };
  }

  it("stores the failure reason in message for failed checks", async () => {
    const fake = fakeRecordDb();
    await recordCheck(fake.db, MONITOR_ID, {
      ok: false,
      responseTimeMs: 123,
      error: 'assertion 1 (json_path $.status): expected value "ok", got "down"',
      message: null,
    });
    expect(fake.values).toHaveBeenCalledWith({
      monitorId: MONITOR_ID,
      ok: false,
      responseTimeMs: 123,
      slow: false,
      message: 'assertion 1 (json_path $.status): expected value "ok", got "down"',
    });
  });

  it("keeps the optional message for successful checks and never stores error", async () => {
    const fake = fakeRecordDb();
    await recordCheck(fake.db, MONITOR_ID, {
      ok: true,
      responseTimeMs: 12,
      slow: true,
      error: "ignored",
      message: "certificate expires in 12 days",
    });
    expect(fake.values).toHaveBeenCalledWith({
      monitorId: MONITOR_ID,
      ok: true,
      responseTimeMs: 12,
      slow: true,
      message: "certificate expires in 12 days",
    });
  });

  it("falls back to error only when the failed check has no message", async () => {
    const fake = fakeRecordDb();
    await recordCheck(fake.db, MONITOR_ID, {
      ok: false,
      responseTimeMs: null,
      error: "expected 2xx, got 500",
    });
    expect(fake.values).toHaveBeenCalledWith(
      expect.objectContaining({ message: "expected 2xx, got 500" }),
    );
  });

  it("stores null when a successful check has no message", async () => {
    const fake = fakeRecordDb();
    await recordCheck(fake.db, MONITOR_ID, { ok: true, responseTimeMs: 5 });
    expect(fake.values).toHaveBeenCalledWith(
      expect.objectContaining({ message: null }),
    );
  });
});

describe("bucketizeWindow", () => {
  const now = new Date("2026-03-01T14:23:45Z");

  it("returns 24 hourly buckets ending at the current hour for 24h", () => {
    const buckets = bucketizeWindow("24h", now);
    expect(buckets).toHaveLength(24);
    expect(buckets[buckets.length - 1]!.toISOString()).toBe("2026-03-01T14:00:00.000Z");
    expect(buckets[0]!.toISOString()).toBe("2026-02-28T15:00:00.000Z");
    for (let i = 1; i < buckets.length; i++) {
      expect(buckets[i]!.getTime() - buckets[i - 1]!.getTime()).toBe(HOUR);
    }
  });

  it("returns 7 daily buckets ending at UTC midnight for 7d", () => {
    const buckets = bucketizeWindow("7d", now);
    expect(buckets).toHaveLength(7);
    expect(buckets[buckets.length - 1]!.toISOString()).toBe("2026-03-01T00:00:00.000Z");
    expect(buckets[0]!.toISOString()).toBe("2026-02-23T00:00:00.000Z");
    for (let i = 1; i < buckets.length; i++) {
      expect(buckets[i]!.getTime() - buckets[i - 1]!.getTime()).toBe(DAY);
    }
  });

  it("returns 30 daily buckets for 30d", () => {
    const buckets = bucketizeWindow("30d", now);
    expect(buckets).toHaveLength(30);
    expect(buckets[0]!.toISOString()).toBe("2026-01-31T00:00:00.000Z");
    expect(buckets[buckets.length - 1]!.toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });

  it("never produces NaN or a bucket after the current one", () => {
    for (const window of ["24h", "7d", "30d"] as const) {
      for (const b of bucketizeWindow(window, now)) {
        expect(Number.isFinite(b.getTime())).toBe(true);
        expect(b.getTime()).toBeLessThanOrEqual(now.getTime());
      }
    }
  });
});

function fakeDbWithSequentialRows(rowSets: Record<string, unknown>[][]) {
  const execute = vi.fn();
  for (const rows of rowSets) execute.mockResolvedValueOnce({ rows });
  return { execute } as unknown as Database["db"];
}

describe("getUptimeBuckets", () => {
  const now = new Date("2026-03-01T14:23:45Z");

  it("fills empty buckets, maps rollup rows and merges raw checks (24h)", async () => {
    const db = fakeDbWithSequentialRows([
      [
        { bucket: new Date("2026-02-28T15:00:00Z"), total: 3, ok: 2 }, // 67%
        { bucket: new Date("2026-02-28T16:00:00Z"), total: 4, ok: 4 }, // 100%
      ],
      [{ total: 2, ok: 1 }], // partial current hour from raw checks
    ]);
    const buckets = await getUptimeBuckets(db, MONITOR_ID, "24h", now);

    expect(buckets).toHaveLength(24);
    expect(buckets[0]).toEqual({ start: "2026-02-28T15:00:00.000Z", total: 3, ok: 2, uptime: 67 });
    expect(buckets[1]!.uptime).toBe(100);
    // bucket without rollups: zero checks, null uptime (never NaN)
    expect(buckets[2]).toEqual({ start: "2026-02-28T17:00:00.000Z", total: 0, ok: 0, uptime: null });
    // last bucket is the current hour, fed by raw checks
    expect(buckets[buckets.length - 1]).toEqual({
      start: "2026-03-01T14:00:00.000Z",
      total: 2,
      ok: 1,
      uptime: 50,
    });
    for (const b of buckets) {
      expect(Number.isFinite(b.total)).toBe(true);
      expect(b.uptime === null || Number.isFinite(b.uptime)).toBe(true);
    }
  });

  it("groups hourly rollups into daily buckets via day_index (7d)", async () => {
    const dayIndex = Math.floor(new Date("2026-02-23T00:00:00Z").getTime() / DAY);
    const db = fakeDbWithSequentialRows([
      [{ day_index: dayIndex, total: 10, ok: 9 }],
      [{ total: 5, ok: 5 }],
    ]);
    const buckets = await getUptimeBuckets(db, MONITOR_ID, "7d", now);

    expect(buckets).toHaveLength(7);
    expect(buckets[0]).toEqual({ start: "2026-02-23T00:00:00.000Z", total: 10, ok: 9, uptime: 90 });
    expect(buckets[buckets.length - 1]).toEqual({
      start: "2026-03-01T00:00:00.000Z",
      total: 5,
      ok: 5,
      uptime: 100,
    });
  });

  it("returns all-null buckets when there is no data at all (30d)", async () => {
    const db = fakeDbWithSequentialRows([[], [{ total: 0, ok: 0 }]]);
    const buckets = await getUptimeBuckets(db, MONITOR_ID, "30d", now);
    expect(buckets).toHaveLength(30);
    for (const b of buckets) expect(b.uptime).toBeNull();
  });

  // pg hands timestamptz back as a string in raw queries — this is what
  // production actually returns (a Date cast here crashed the endpoint).
  it("parses bucket values that arrive as ISO strings from pg (24h)", async () => {
    const db = fakeDbWithSequentialRows([
      [{ bucket: "2026-02-28T15:00:00.000Z", total: 2, ok: 1 }],
      [{ total: 4, ok: 4 }],
    ]);
    const buckets = await getUptimeBuckets(db, MONITOR_ID, "24h", now);
    expect(buckets[0]).toEqual({ start: "2026-02-28T15:00:00.000Z", total: 2, ok: 1, uptime: 50 });
  });
});

describe("getMonitorUptimeWindows", () => {
  it("aggregates bucket totals into window percentages", async () => {
    const execute = vi
      .fn()
      // rollup queries run first for all three windows (Promise.all),
      // then the raw-check queries for the partial current buckets
      .mockResolvedValueOnce({ rows: [{ bucket: new Date("2026-02-28T15:00:00Z"), total: 3, ok: 3 }] }) // h24 rollups
      .mockResolvedValueOnce({ rows: [] }) // d7 rollups
      .mockResolvedValueOnce({ rows: [] }) // d30 rollups
      .mockResolvedValueOnce({ rows: [{ total: 1, ok: 0 }] }) // h24 raw
      .mockResolvedValueOnce({ rows: [{ total: 0, ok: 0 }] }) // d7 raw
      .mockResolvedValueOnce({ rows: [{ total: 0, ok: 0 }] }); // d30 raw
    const db = { execute } as unknown as Database["db"];

    const windows = await getMonitorUptimeWindows(db, MONITOR_ID, new Date("2026-03-01T14:23:45Z"));
    expect(windows).toEqual({ h24: 75, d7: null, d30: null });
  });
});

describe("bucketizeDays", () => {
  const now = new Date("2026-03-01T14:23:45Z"); // current day: 2026-03-01 UTC

  it("returns UTC-midnight-aligned days ending at the current day", () => {
    const days = bucketizeDays(3, now);
    expect(days.map((d) => d.toISOString())).toEqual([
      "2026-02-27T00:00:00.000Z",
      "2026-02-28T00:00:00.000Z",
      "2026-03-01T00:00:00.000Z",
    ]);
  });

  it("includes the current (incomplete) day as the last bucket", () => {
    const days = bucketizeDays(90, now);
    expect(days).toHaveLength(90);
    expect(days[days.length - 1]!.toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });
});

describe("getMonitorDailyUptime", () => {
  const now = new Date("2026-03-01T14:23:45Z");

  function fakeMonitorDb(rowSets: Record<string, unknown>[][]) {
    const execute = vi.fn();
    for (const rows of rowSets) execute.mockResolvedValueOnce({ rows });
    return {
      execute,
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve([{ id: MONITOR_ID, name: "site" }]),
          }),
        }),
      }),
    } as unknown as Database["db"];
  }

  it("groups rollups into daily buckets and merges the partial current day", async () => {
    const dayIndex = Math.floor(new Date("2026-02-28T00:00:00Z").getTime() / DAY);
    const db = fakeMonitorDb([
      [{ day_index: dayIndex, total: 10, ok: 9 }],
      [{ total: 2, ok: 1 }],
    ]);
    const { name, daily } = await getMonitorDailyUptime(db, MONITOR_ID, 90, now);

    expect(name).toBe("site");
    expect(daily).toHaveLength(90);
    expect(daily[0]).toEqual({ date: "2025-12-02T00:00:00.000Z", total: 0, ok: 0, uptime: null });
    // 2026-02-28 comes from hourly rollups grouped by day index
    expect(daily[daily.length - 2]).toEqual({ date: "2026-02-28T00:00:00.000Z", total: 10, ok: 9, uptime: 90 });
    // current day comes from raw checks
    expect(daily[daily.length - 1]).toEqual({ date: "2026-03-01T00:00:00.000Z", total: 2, ok: 1, uptime: 50 });
  });

  it("coerces string day_index/counts exactly as pg returns them", async () => {
    const dayIndex = Math.floor(new Date("2026-02-28T00:00:00Z").getTime() / DAY);
    const db = fakeMonitorDb([
      [{ day_index: String(dayIndex), total: "24", ok: "23" }],
      [{ total: "3", ok: "3" }],
    ]);
    const { daily } = await getMonitorDailyUptime(db, MONITOR_ID, 2, now);
    expect(daily[0]).toEqual({ date: "2026-02-28T00:00:00.000Z", total: 24, ok: 23, uptime: 96 });
    expect(daily[1]).toEqual({ date: "2026-03-01T00:00:00.000Z", total: 3, ok: 3, uptime: 100 });
  });

  it("returns all-null buckets for an unknown monitor", async () => {
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([]) }),
        }),
      }),
    } as unknown as Database["db"];
    const { name, daily } = await getMonitorDailyUptime(db, MONITOR_ID, 3, now);
    expect(name).toBe("unknown");
    expect(daily).toHaveLength(3);
    for (const d of daily) expect(d.uptime).toBeNull();
  });
});

describe("resolveOpenIncidents", () => {
  const INC_ID = "33333333-3333-3333-3333-333333333333";

  /**
   * Chainable fake db for resolveOpenIncidents' drizzle calls:
   * select({id}).from(incidents).where()  → openRows (thenable)
   * select({status}).from(incidentUpdates).where().orderBy().limit(1) → lastUpdateRows
   */
  function fakeResolveDb(openRows: { id: string }[], lastUpdateRows: { status: string }[]) {
    const inserted: Record<string, unknown>[] = [];
    let updated = 0;
    const db = {
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            const rows = table === incidents ? openRows : lastUpdateRows;
            return Object.assign(Promise.resolve(rows), {
              orderBy: () => ({ limit: async () => rows }),
            });
          },
        }),
      }),
      insert: () => ({
        values: (v: Record<string, unknown>) => {
          inserted.push(v);
          return { returning: async () => [{ id: "44444444-4444-4444-4444-444444444444" }] };
        },
      }),
      update: () => ({
        set: () => ({
          where: async () => {
            updated += 1;
          },
        }),
      }),
    } as unknown as Database["db"];
    return { db, inserted, wasUpdated: () => updated };
  }

  it("appends a synthetic resolved update (user null) when a timeline exists", async () => {
    const { db, inserted, wasUpdated } = fakeResolveDb([{ id: INC_ID }], [{ status: "investigating" }]);
    await resolveOpenIncidents(db, MONITOR_ID);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toEqual({
      incidentId: INC_ID,
      userId: null,
      status: "resolved",
      message: AUTO_RESOLVE_UPDATE_MESSAGE,
    });
    expect(wasUpdated()).toBe(1);
  });

  it("adds no noise for incidents without updates", async () => {
    const { db, inserted, wasUpdated } = fakeResolveDb([{ id: INC_ID }], []);
    await resolveOpenIncidents(db, MONITOR_ID);
    expect(inserted).toHaveLength(0);
    expect(wasUpdated()).toBe(1);
  });

  it("does not duplicate when the latest update is already resolved", async () => {
    const { db, inserted, wasUpdated } = fakeResolveDb([{ id: INC_ID }], [{ status: "resolved" }]);
    await resolveOpenIncidents(db, MONITOR_ID);
    expect(inserted).toHaveLength(0);
    expect(wasUpdated()).toBe(1);
  });

  it("only resolves (no insert) when there are no open incidents", async () => {
    const { db, inserted, wasUpdated } = fakeResolveDb([], []);
    await resolveOpenIncidents(db, MONITOR_ID);
    expect(inserted).toHaveLength(0);
    expect(wasUpdated()).toBe(1);
  });

  it("uses a custom synthetic message for performance incident resolution", async () => {
    const { db, inserted, wasUpdated } = fakeResolveDb([{ id: INC_ID }], [{ status: "investigating" }]);
    await resolveOpenIncidents(db, MONITOR_ID, {
      kind: "performance",
      message: AUTO_RESOLVE_PERFORMANCE_UPDATE_MESSAGE,
    });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toEqual({
      incidentId: INC_ID,
      userId: null,
      status: "resolved",
      message: AUTO_RESOLVE_PERFORMANCE_UPDATE_MESSAGE,
    });
    expect(wasUpdated()).toBe(1);
  });
});

// ---- regional multi-probe ops ----

describe("claimDueMonitorsForRegion", () => {
  it("maps snake_case rows and passes region + limit parameters", async () => {
    const regionRow = { ...snakeRow, min_failed_regions: 2 };
    const db = fakeDbWithRows([regionRow]);
    const monitors = await claimDueMonitorsForRegion(db, "eu-west", 7);

    expect(monitors).toHaveLength(1);
    expect(monitors[0]).toMatchObject({
      id: MONITOR_ID,
      intervalSeconds: 60,
      timeoutSeconds: 30,
      minFailedRegions: 2,
      failureThreshold: 3,
      responseTimeThresholdMs: 750,
      consecutiveSlow: 2,
    });

    const sqlText = sqlChunksToString((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(sqlText).toContain("monitor_probe_schedules");
    expect(sqlText).toContain("FOR UPDATE OF m SKIP LOCKED");
    expect(sqlText).toContain("ON CONFLICT (monitor_id, region) DO UPDATE");
    expect(sqlText).toContain("type <> 'push'");
    expect(sqlText).toContain("status <> 'paused'");
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("eu-west");
    expect(call).toContain("7");
  });

  it("defaults minFailedRegions to 1 when a legacy row lacks the column", async () => {
    const db = fakeDbWithRows([snakeRow]);
    const [m] = await claimDueMonitorsForRegion(db, "eu");
    expect(m!.minFailedRegions).toBe(1);
  });

  it("maps minFailedRegions on claimDueMonitors rows too", async () => {
    const db = fakeDbWithRows([{ ...snakeRow, min_failed_regions: 3 }]);
    const [m] = await claimDueMonitors(db);
    expect(m!.minFailedRegions).toBe(3);
  });
});

describe("upsertMonitorRegionState / listMonitorRegionStates", () => {
  const lastCheckedAt = new Date("2026-06-01T12:00:00.000Z");

  it("upserts and maps the returning snake_case row field-by-field", async () => {
    const db = fakeDbWithRows([
      {
        region: "eu-west",
        status: "degraded",
        consecutive_failures: "0",
        consecutive_slow: "3",
        last_checked_at: "2026-06-01T12:00:00.000Z",
        last_ok: true,
        last_response_time_ms: "900",
        last_error: null,
      },
    ]);
    const saved = await upsertMonitorRegionState(db, {
      monitorId: MONITOR_ID,
      region: "eu-west",
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 3,
      lastCheckedAt,
      lastOk: true,
      lastResponseTimeMs: 900,
      lastError: null,
    });
    expect(saved).toEqual({
      region: "eu-west",
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 3,
      lastCheckedAt,
      lastOk: true,
      lastResponseTimeMs: 900,
      lastError: null,
    });

    const sqlText = sqlChunksToString((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(sqlText).toContain("INSERT INTO monitor_region_states");
    expect(sqlText).toContain("consecutive_slow");
    expect(sqlText).toContain("ON CONFLICT (monitor_id, region) DO UPDATE");
    expect(sqlText).toContain("RETURNING region, status, consecutive_failures, consecutive_slow");
    const call = JSON.stringify((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(call).toContain("eu-west");
    expect(call).toContain("2026-06-01T12:00:00.000Z");
  });

  it("falls back to the input snapshot when RETURNING yields no rows", async () => {
    const db = fakeDbWithRows([]);
    const saved = await upsertMonitorRegionState(db, {
      monitorId: MONITOR_ID,
      region: "us",
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      lastCheckedAt,
      lastOk: true,
      lastResponseTimeMs: 18,
      lastError: null,
    });
    expect(saved).toMatchObject({
      region: "us",
      status: "up",
      consecutiveSlow: 0,
      lastOk: true,
      lastResponseTimeMs: 18,
    });
  });

  it("lists and maps stored region states ordered by region", async () => {
    const db = fakeDbWithRows([
      {
        region: "ap",
        status: "pending",
        consecutive_failures: 1,
        consecutive_slow: 0,
        last_checked_at: "2026-06-01T11:59:00.000Z",
        last_ok: false,
        last_response_time_ms: "0",
        last_error: "timeout",
      },
      {
        region: "eu",
        status: "degraded",
        consecutive_failures: 0,
        consecutive_slow: "2",
        last_checked_at: "2026-06-01T12:00:00.000Z",
        last_ok: true,
        last_response_time_ms: "900",
        last_error: null,
      },
    ]);
    const states = await listMonitorRegionStates(db, MONITOR_ID);
    expect(states).toEqual([
      {
        region: "ap",
        status: "pending",
        consecutiveFailures: 1,
        consecutiveSlow: 0,
        lastCheckedAt: new Date("2026-06-01T11:59:00.000Z"),
        lastOk: false,
        lastResponseTimeMs: 0,
        lastError: "timeout",
      },
      {
        region: "eu",
        status: "degraded",
        consecutiveFailures: 0,
        consecutiveSlow: 2,
        lastCheckedAt: new Date("2026-06-01T12:00:00.000Z"),
        lastOk: true,
        lastResponseTimeMs: 900,
        lastError: null,
      },
    ]);
    const sqlText = sqlChunksToString((db.execute as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(sqlText).toContain("FROM monitor_region_states");
    expect(sqlText).toContain("ORDER BY region ASC");
  });
});

describe("recordCheck region field", () => {
  it("omits region for legacy checks and records it for regional checks", async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    const db = { insert: vi.fn(() => ({ values })) } as unknown as Database["db"];

    await recordCheck(db, MONITOR_ID, { ok: true, responseTimeMs: 5 });
    expect(values).toHaveBeenLastCalledWith({
      monitorId: MONITOR_ID,
      ok: true,
      responseTimeMs: 5,
      slow: false,
      message: null,
    });

    await recordCheck(
      db,
      MONITOR_ID,
      { ok: false, responseTimeMs: null, error: "boom", slow: false },
      "eu-west",
    );
    expect(values).toHaveBeenLastCalledWith({
      monitorId: MONITOR_ID,
      ok: false,
      responseTimeMs: null,
      slow: false,
      message: "boom",
      region: "eu-west",
    });
  });
});

describe("applyRegionalCheck", () => {
  const NOW = new Date("2026-06-01T12:00:00.000Z");

  function snakeRegion(overrides: Record<string, unknown> = {}) {
    return {
      region: "eu",
      status: "down",
      consecutive_failures: 1,
      consecutive_slow: 0,
      last_checked_at: NOW,
      last_ok: false,
      last_response_time_ms: null,
      last_error: "HTTP 500",
      ...overrides,
    };
  }

  interface FakeOptions {
    monitor?: Record<string, unknown> | null;
    existingStates?: Record<string, unknown>[];
    returningState?: Record<string, unknown>;
  }

  function fakeRegionalDb(opts: FakeOptions = {}) {
    const monitorRow =
      opts.monitor !== undefined
        ? opts.monitor
        : {
            id: MONITOR_ID,
            status: "up",
            consecutive_failures: 0,
            consecutive_slow: 0,
            failure_threshold: 1,
            min_failed_regions: 1,
            interval_seconds: 60,
            timeout_seconds: 30,
            response_time_threshold_ms: null,
            response_time_threshold_consecutive: 3,
          };
    const executeCalls: unknown[] = [];
    const execute = vi.fn(async (query: unknown) => {
      executeCalls.push(query);
      const text = sqlChunksToString(query);
      if (text.includes("FROM monitors") && text.includes("FOR UPDATE")) {
        return { rows: monitorRow ? [monitorRow] : [] };
      }
      if (text.includes("FROM monitor_region_states")) {
        return { rows: opts.existingStates ?? [] };
      }
      if (text.includes("INSERT INTO monitor_region_states")) {
        return {
          rows: [
            opts.returningState ??
              snakeRegion({
                region: "us",
                status: "down",
                consecutive_failures: 1,
                consecutive_slow: 0,
                last_ok: false,
                last_error: "HTTP 500",
              }),
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    });
    const tx = { execute };
    const db = {
      transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as Database["db"];
    return { db, execute, executeCalls };
  }

  it("returns null when the monitor row no longer exists", async () => {
    const fake = fakeRegionalDb({ monitor: null });
    const result = await applyRegionalCheck(fake.db, {
      monitorId: MONITOR_ID,
      region: "us",
      outcome: { ok: false, responseTimeMs: null, error: "boom" },
      now: NOW,
    });
    expect(result).toBeNull();
    expect(fake.execute).toHaveBeenCalledTimes(1);
  });

  it("opens availability once enough distinct regions fail and persists monitor state", async () => {
    const fake = fakeRegionalDb({
      monitor: {
        id: MONITOR_ID,
        status: "up",
        consecutive_failures: 0,
        consecutive_slow: 0,
        failure_threshold: 1,
        min_failed_regions: 2,
        interval_seconds: 60,
        timeout_seconds: 30,
        response_time_threshold_ms: null,
        response_time_threshold_consecutive: 3,
      },
      existingStates: [
        snakeRegion({
          region: "eu",
          status: "down",
          consecutive_failures: 1,
          last_checked_at: new Date(NOW.getTime() - 30_000),
        }),
      ],
    });
    const result = await applyRegionalCheck(fake.db, {
      monitorId: MONITOR_ID,
      region: "us",
      outcome: { ok: false, responseTimeMs: null, error: "HTTP 500" },
      now: NOW,
    });

    expect(result).toMatchObject({
      region: "us",
      regionStatus: "down",
      status: "down",
      incident: "open",
      incidentKind: "availability",
      incidents: [{ action: "open", kind: "availability" }],
      failedRegions: ["eu", "us"],
      degradedRegions: [],
      activeRegions: ["eu", "us"],
    });
    const updateCall = JSON.stringify(
      fake.executeCalls.find((c) => sqlChunksToString(c).includes("UPDATE monitors")),
    );
    expect(updateCall).toContain("down");
    expect(updateCall).toContain("consecutive_failures");
    expect(updateCall).toContain("consecutive_slow");
  });

  it("does not return an opening directive when the monitor is already down", async () => {
    const fake = fakeRegionalDb({
      monitor: {
        id: MONITOR_ID,
        status: "down",
        consecutive_failures: 2,
        consecutive_slow: 0,
        failure_threshold: 1,
        min_failed_regions: 2,
        interval_seconds: 60,
        timeout_seconds: 30,
        response_time_threshold_ms: null,
        response_time_threshold_consecutive: 3,
      },
      existingStates: [
        snakeRegion({ region: "eu", status: "down", consecutive_failures: 2 }),
      ],
    });
    const result = await applyRegionalCheck(fake.db, {
      monitorId: MONITOR_ID,
      region: "us",
      outcome: { ok: false, responseTimeMs: null, error: "HTTP 500" },
      now: NOW,
    });
    expect(result).toMatchObject({ status: "down", incidents: [], incident: null });
  });

  it("stays up below minFailedRegions and persists region failure/slow counters", async () => {
    const fake = fakeRegionalDb({
      monitor: {
        id: MONITOR_ID,
        status: "up",
        consecutive_failures: 0,
        consecutive_slow: 0,
        failure_threshold: 2,
        min_failed_regions: 2,
        interval_seconds: 60,
        timeout_seconds: 30,
        response_time_threshold_ms: null,
        response_time_threshold_consecutive: 3,
      },
      existingStates: [
        snakeRegion({
          region: "eu",
          status: "up",
          consecutive_failures: 0,
          consecutive_slow: 0,
          last_ok: false,
          last_error: "HTTP 503",
        }),
      ],
      returningState: snakeRegion({
        region: "eu",
        status: "up",
        consecutive_failures: 1,
        consecutive_slow: 0,
        last_ok: false,
        last_error: "HTTP 503",
      }),
    });
    const result = await applyRegionalCheck(fake.db, {
      monitorId: MONITOR_ID,
      region: "eu",
      outcome: { ok: false, responseTimeMs: null, error: "HTTP 503" },
      now: NOW,
    });
    expect(result).toMatchObject({
      regionStatus: "up",
      regionConsecutiveFailures: 1,
      status: "up",
      incident: null,
      incidents: [],
    });
    expect(fake.executeCalls.some((c) => sqlChunksToString(c).includes("UPDATE monitors"))).toBe(true);
  });

  it("computes per-region response-time degradation and returns a performance open", async () => {
    const fake = fakeRegionalDb({
      monitor: {
        id: MONITOR_ID,
        status: "up",
        consecutive_failures: 0,
        consecutive_slow: 0,
        failure_threshold: 1,
        min_failed_regions: 1,
        interval_seconds: 60,
        timeout_seconds: 30,
        response_time_threshold_ms: 500,
        response_time_threshold_consecutive: 2,
      },
      existingStates: [
        snakeRegion({
          region: "eu",
          status: "up",
          consecutive_failures: 0,
          consecutive_slow: 1,
          last_ok: true,
          last_error: null,
        }),
      ],
      returningState: snakeRegion({
        region: "eu",
        status: "degraded",
        consecutive_failures: 0,
        consecutive_slow: 2,
        last_ok: true,
        last_error: null,
      }),
    });
    const result = await applyRegionalCheck(fake.db, {
      monitorId: MONITOR_ID,
      region: "eu",
      outcome: { ok: true, responseTimeMs: 900 },
      now: NOW,
    });
    expect(result).toMatchObject({
      regionStatus: "degraded",
      regionConsecutiveSlow: 2,
      status: "degraded",
      incident: "open",
      incidentKind: "performance",
      incidents: [{ action: "open", kind: "performance" }],
      degradedRegions: ["eu"],
      consecutiveSlow: 2,
    });
    expect(result?.consecutiveFailures).toBe(0);
  });

  it("closes the availability incident on fast recovery and resets aggregate counters", async () => {
    const fake = fakeRegionalDb({
      monitor: {
        id: MONITOR_ID,
        status: "down",
        consecutive_failures: 1,
        consecutive_slow: 0,
        failure_threshold: 1,
        min_failed_regions: 1,
        interval_seconds: 60,
        timeout_seconds: 30,
        response_time_threshold_ms: null,
        response_time_threshold_consecutive: 3,
      },
      existingStates: [],
      returningState: snakeRegion({
        region: "us",
        status: "up",
        consecutive_failures: 0,
        consecutive_slow: 0,
        last_ok: true,
        last_response_time_ms: 22,
        last_error: null,
      }),
    });
    const result = await applyRegionalCheck(fake.db, {
      monitorId: MONITOR_ID,
      region: "us",
      outcome: { ok: true, responseTimeMs: 22 },
      now: NOW,
    });
    expect(result).toMatchObject({
      status: "up",
      incident: "close",
      incidentKind: "availability",
      incidents: [{ action: "close", kind: "availability" }],
      consecutiveFailures: 0,
      consecutiveSlow: 0,
    });
  });

  it("escalates degraded -> down with close performance then open availability", async () => {
    const fake = fakeRegionalDb({
      monitor: {
        id: MONITOR_ID,
        status: "degraded",
        consecutive_failures: 0,
        consecutive_slow: 2,
        failure_threshold: 1,
        min_failed_regions: 1,
        interval_seconds: 60,
        timeout_seconds: 30,
        response_time_threshold_ms: 500,
        response_time_threshold_consecutive: 2,
      },
      existingStates: [
        snakeRegion({
          region: "eu",
          status: "degraded",
          consecutive_failures: 0,
          consecutive_slow: 2,
          last_ok: true,
          last_error: null,
        }),
      ],
      returningState: snakeRegion({
        region: "eu",
        status: "down",
        consecutive_failures: 1,
        consecutive_slow: 0,
      }),
    });
    const result = await applyRegionalCheck(fake.db, {
      monitorId: MONITOR_ID,
      region: "eu",
      outcome: { ok: false, responseTimeMs: null, error: "HTTP 503" },
      now: NOW,
    });
    expect(result).toMatchObject({
      status: "down",
      incident: "close",
      incidentKind: "performance",
      incidents: [
        { action: "close", kind: "performance" },
        { action: "open", kind: "availability" },
      ],
    });
  });

  it("leaves paused monitors untouched (no monitor update, no incidents)", async () => {
    const fake = fakeRegionalDb({
      monitor: {
        id: MONITOR_ID,
        status: "paused",
        consecutive_failures: 0,
        consecutive_slow: 0,
        failure_threshold: 1,
        min_failed_regions: 1,
        interval_seconds: 60,
        timeout_seconds: 30,
        response_time_threshold_ms: null,
        response_time_threshold_consecutive: 3,
      },
    });
    const result = await applyRegionalCheck(fake.db, {
      monitorId: MONITOR_ID,
      region: "us",
      outcome: { ok: false, responseTimeMs: null, error: "HTTP 500" },
      now: NOW,
    });
    expect(result).toMatchObject({ status: "paused", incident: null, incidents: [] });
    expect(fake.executeCalls.some((c) => sqlChunksToString(c).includes("UPDATE monitors"))).toBe(false);
  });
});

describe("projectPublicIncident — bodies stay out of public lists", () => {
  it("exposes root cause and public postmortem timestamp without the body", async () => {
    const { projectPublicIncident } = await import("./ops");
    const published = projectPublicIncident(
      {
        id: "i1",
        monitorId: "m1",
        monitorName: "API",
        kind: "availability",
        message: "HTTP 500",
        startedAt: new Date("2026-03-01T08:00:00Z"),
        resolvedAt: new Date("2026-03-01T09:00:00Z"),
        rootCause: "Bad deploy",
        postmortemPublishedAt: new Date("2026-03-01T10:00:00Z"),
      },
      [],
    );
    expect(published.rootCause).toBe("Bad deploy");
    expect(published.postmortemPublishedAt).toBe("2026-03-01T10:00:00.000Z");
    expect("postmortem" in published).toBe(false);
    expect(JSON.stringify(published)).not.toContain("Postmortem body");
  });

  it("keeps private postmortems marked absent (null timestamp, no body)", async () => {
    const { projectPublicIncident } = await import("./ops");
    const draft = projectPublicIncident(
      {
        id: "i2",
        monitorId: "m1",
        monitorName: "API",
        kind: "availability",
        message: null,
        startedAt: new Date("2026-03-01T08:00:00Z"),
        resolvedAt: null,
        rootCause: null,
        postmortemPublishedAt: null,
      },
      [],
    );
    expect(draft.postmortemPublishedAt).toBeNull();
    expect("postmortem" in draft).toBe(false);
  });
});

describe("projectPublicPostmortem — public/private gate", () => {
  const base = {
    id: "i1",
    monitorId: "m1",
    monitorName: "API",
    message: "HTTP 500",
    rootCause: "Bad deploy",
    startedAt: new Date("2026-03-01T08:00:00Z"),
    resolvedAt: new Date("2026-03-01T09:00:00Z"),
    postmortem: "# Postmortem\n\nDetails.",
    postmortemPublishedAt: new Date("2026-03-01T10:00:00Z"),
  };

  it("serves a public non-empty postmortem with incident context", async () => {
    const { projectPublicPostmortem } = await import("./ops");
    expect(projectPublicPostmortem(base)).toEqual({
      incidentId: "i1",
      monitorId: "m1",
      monitorName: "API",
      message: "HTTP 500",
      rootCause: "Bad deploy",
      startedAt: "2026-03-01T08:00:00.000Z",
      resolvedAt: "2026-03-01T09:00:00.000Z",
      postmortem: "# Postmortem\n\nDetails.",
      postmortemPublishedAt: "2026-03-01T10:00:00.000Z",
    });
  });

  it("returns null for a private postmortem", async () => {
    const { projectPublicPostmortem } = await import("./ops");
    expect(projectPublicPostmortem({ ...base, postmortemPublishedAt: null })).toBeNull();
  });

  it("returns null for an empty public postmortem body", async () => {
    const { projectPublicPostmortem } = await import("./ops");
    expect(projectPublicPostmortem({ ...base, postmortem: "   " })).toBeNull();
    expect(projectPublicPostmortem({ ...base, postmortem: null })).toBeNull();
  });
});
