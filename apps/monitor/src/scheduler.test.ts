/**
 * Audit-log retention in the scheduler: a daily timer prunes entries older
 * than AUDIT_LOG_RETENTION_DAYS (default 90). The cutoff math itself is
 * covered by packages/db (auditRetentionCutoff, fake clock); here we verify
 * the wiring — interval cadence, option plumbing and the disable switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@staysgreen/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@staysgreen/db")>();
  return {
    ...actual,
    claimDueMonitors: vi.fn().mockResolvedValue([]),
    claimDueMonitorsForRegion: vi.fn().mockResolvedValue([]),
    claimLatePushMonitors: vi.fn().mockResolvedValue([]),
    claimDueReminders: vi.fn().mockResolvedValue([]),
    isMonitorInMaintenance: vi.fn().mockResolvedValue(false),
    listMonitorNotificationChannels: vi.fn().mockResolvedValue([]),
    getNotificationChannelConfig: vi.fn().mockResolvedValue(null),
    insertNotificationDelivery: vi.fn().mockResolvedValue("delivery-id"),
    insertUserEventsForWorkspace: vi.fn().mockResolvedValue(1),
    runHourlyRollup: vi.fn().mockResolvedValue(0),
    pruneOldChecks: vi.fn().mockResolvedValue(0),
    pruneOldAuditLogs: vi.fn().mockResolvedValue(4),
    pruneOldAuthEvents: vi.fn().mockResolvedValue(1),
    pruneOldMcpToolCalls: vi.fn().mockResolvedValue(2),
    pruneRateLimitBuckets: vi.fn().mockResolvedValue(5),
    pruneOldWorkerHeartbeats: vi.fn().mockResolvedValue(0),
    upsertWorkerHeartbeat: vi.fn().mockResolvedValue(undefined),
    pruneOldNotificationDeliveries: vi.fn().mockResolvedValue(3),
    listActiveMaintenanceWindows: vi.fn().mockResolvedValue([]),
    listMaintenanceNoticesDueEnd: vi.fn().mockResolvedValue([]),
    insertMaintenanceNoticeIfNew: vi.fn().mockResolvedValue(null),
    resolveMaintenanceNotice: vi.fn().mockResolvedValue(null),
    openIncident: vi.fn(),
    recordCheck: vi.fn(),
    resolveOpenIncidents: vi.fn(),
    setMonitorCheckState: vi.fn(),
    setMonitorDomainExpiry: vi.fn(),
    setMonitorSslExpiry: vi.fn(),
  };
});

vi.mock("./maintenance-announcements", () => ({
  processMaintenanceAnnouncements: vi.fn().mockResolvedValue({ started: 0, ended: 0 }),
}));

import {
  claimDueMonitors,
  claimDueMonitorsForRegion,
  claimDueReminders,
  getNotificationChannelConfig,
  insertUserEventsForWorkspace,
  pruneOldAuditLogs,
  pruneOldAuthEvents,
  pruneOldMcpToolCalls,
  pruneOldNotificationDeliveries,
  pruneOldWorkerHeartbeats,
  pruneRateLimitBuckets,
  upsertWorkerHeartbeat,
} from "@staysgreen/db";
import { processMaintenanceAnnouncements } from "./maintenance-announcements";
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_SCAN_INTERVAL_MS,
  loadSchedulerConfig,
  startScheduler,
} from "./scheduler";

const DAY_MS = 24 * 60 * 60_000;
const db = { execute: vi.fn() } as never;

describe("loadSchedulerConfig", () => {
  it("uses defaults when unset or blank", () => {
    expect(loadSchedulerConfig({})).toEqual({
      scanIntervalMs: DEFAULT_SCAN_INTERVAL_MS,
      batchSize: DEFAULT_BATCH_SIZE,
    });
    expect(loadSchedulerConfig({ SCHEDULER_SCAN_INTERVAL_MS: "", SCHEDULER_BATCH_SIZE: "  " })).toEqual({
      scanIntervalMs: DEFAULT_SCAN_INTERVAL_MS,
      batchSize: DEFAULT_BATCH_SIZE,
    });
  });

  it("reads valid bounds", () => {
    expect(loadSchedulerConfig({ SCHEDULER_SCAN_INTERVAL_MS: "1000", SCHEDULER_BATCH_SIZE: "1" })).toEqual({
      scanIntervalMs: 1000,
      batchSize: 1,
    });
    expect(loadSchedulerConfig({ SCHEDULER_SCAN_INTERVAL_MS: "60000", SCHEDULER_BATCH_SIZE: "500" })).toEqual({
      scanIntervalMs: 60000,
      batchSize: 500,
    });
  });

  it("rejects out-of-range or non-integer values", () => {
    for (const value of ["999", "60001", "abc", "5000.5", "-1"]) {
      expect(() => loadSchedulerConfig({ SCHEDULER_SCAN_INTERVAL_MS: value })).toThrow(
        /Invalid SCHEDULER_SCAN_INTERVAL_MS/,
      );
    }
    for (const value of ["0", "501", "abc", "1.5"]) {
      expect(() => loadSchedulerConfig({ SCHEDULER_BATCH_SIZE: value })).toThrow(/Invalid SCHEDULER_BATCH_SIZE/);
    }
  });
});

describe("scheduler audit-log retention", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  it("does not prune on startup, then prunes daily", async () => {
    const scheduler = startScheduler({ db, auditRetentionDays: 90 });
    await vi.advanceTimersByTimeAsync(0); // initial check tick only
    expect(claimDueMonitors).toHaveBeenCalled();
    expect(pruneOldAuditLogs).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldAuditLogs).toHaveBeenCalledTimes(1);
    expect(pruneOldAuditLogs).toHaveBeenCalledWith(db, 90);

    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldAuditLogs).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it("defaults to 90 days when the option is omitted", async () => {
    const scheduler = startScheduler({ db });
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldAuditLogs).toHaveBeenCalledWith(db, 90);
    scheduler.stop();
  });

  it("never schedules pruning when auditRetentionDays is 0", async () => {
    const scheduler = startScheduler({ db, auditRetentionDays: 0 });
    await vi.advanceTimersByTimeAsync(5 * DAY_MS);
    expect(pruneOldAuditLogs).not.toHaveBeenCalled();
    scheduler.stop();
  });

  it("stops pruning after stop()", async () => {
    const scheduler = startScheduler({ db, auditRetentionDays: 90 });
    scheduler.stop();
    await vi.advanceTimersByTimeAsync(3 * DAY_MS);
    expect(pruneOldAuditLogs).not.toHaveBeenCalled();
  });

  it("survives pruning failures (logged, timer keeps running)", async () => {
    (pruneOldAuditLogs as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce(0);
    const scheduler = startScheduler({ db, auditRetentionDays: 30 });
    await vi.advanceTimersByTimeAsync(DAY_MS);
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldAuditLogs).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it("prunes old auth events daily alongside audit logs", async () => {
    const scheduler = startScheduler({ db, auditRetentionDays: 60 });
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldAuthEvents).toHaveBeenCalledWith(db, 60);
    scheduler.stop();
  });

  it("prunes old rate-limit buckets hourly and can be disabled", async () => {
    const scheduler = startScheduler({ db, rateLimitRetentionHours: 24 });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(pruneRateLimitBuckets).toHaveBeenCalledWith(db, 24);
    scheduler.stop();
    vi.clearAllMocks();
    const disabled = startScheduler({ db, rateLimitRetentionHours: 0 });
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
    expect(pruneRateLimitBuckets).not.toHaveBeenCalled();
    disabled.stop();
  });

  it("prunes old MCP tool-call rows daily and can be disabled", async () => {
    const scheduler = startScheduler({ db, mcpLogRetentionDays: 45 });
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldMcpToolCalls).toHaveBeenCalledWith(db, 45);
    scheduler.stop();
    vi.clearAllMocks();
    const disabled = startScheduler({ db, mcpLogRetentionDays: 0 });
    await vi.advanceTimersByTimeAsync(3 * DAY_MS);
    expect(pruneOldMcpToolCalls).not.toHaveBeenCalled();
    disabled.stop();
  });

  it("prunes old notification deliveries daily (default 30 days) and can be disabled", async () => {
    const scheduler = startScheduler({ db });
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldNotificationDeliveries).toHaveBeenCalledWith(db, 30);
    scheduler.stop();
    vi.clearAllMocks();
    const custom = startScheduler({ db, notificationDeliveryRetentionDays: 7 });
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldNotificationDeliveries).toHaveBeenCalledWith(db, 7);
    custom.stop();
    vi.clearAllMocks();
    const disabled = startScheduler({ db, notificationDeliveryRetentionDays: 0 });
    await vi.advanceTimersByTimeAsync(3 * DAY_MS);
    expect(pruneOldNotificationDeliveries).not.toHaveBeenCalled();
    disabled.stop();
  });

  it("survives notification delivery pruning failures", async () => {
    (pruneOldNotificationDeliveries as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("db down"));
    const scheduler = startScheduler({ db, notificationDeliveryRetentionDays: 14 });
    await vi.advanceTimersByTimeAsync(DAY_MS);
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldNotificationDeliveries).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });
});

describe("scheduler worker heartbeat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00.000Z"));
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  const heartbeat = {
    workerId: "worker-test-1",
    startedAt: new Date("2026-12-01T09:59:00.000Z"),
    version: "0.3.0",
    region: "eu-west-1",
  };

  it("writes a heartbeat on start and on every scan tick", async () => {
    const scheduler = startScheduler({ db, heartbeat });
    await vi.advanceTimersByTimeAsync(0);
    expect(upsertWorkerHeartbeat).toHaveBeenCalledTimes(1);
    expect(upsertWorkerHeartbeat).toHaveBeenCalledWith(db, {
      workerId: "worker-test-1",
      startedAt: heartbeat.startedAt,
      lastSeenAt: new Date("2026-12-01T10:00:00.000Z"),
      version: "0.3.0",
      region: "eu-west-1",
    });

    await vi.advanceTimersByTimeAsync(5000);
    expect(upsertWorkerHeartbeat).toHaveBeenCalledTimes(2);
    expect(upsertWorkerHeartbeat).toHaveBeenLastCalledWith(db, {
      workerId: "worker-test-1",
      startedAt: heartbeat.startedAt,
      lastSeenAt: new Date("2026-12-01T10:00:05.000Z"),
      version: "0.3.0",
      region: "eu-west-1",
    });
    scheduler.stop();
  });

  it("defaults startedAt to start-up time and metadata to null", async () => {
    const scheduler = startScheduler({ db, heartbeat: { workerId: "minimal" } });
    await vi.advanceTimersByTimeAsync(0);
    expect(upsertWorkerHeartbeat).toHaveBeenCalledWith(db, {
      workerId: "minimal",
      startedAt: new Date("2026-12-01T10:00:00.000Z"),
      lastSeenAt: new Date("2026-12-01T10:00:00.000Z"),
      version: null,
      region: null,
    });
    scheduler.stop();
  });

  it("does not write heartbeats when no heartbeat identity is configured", async () => {
    const scheduler = startScheduler({ db });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(upsertWorkerHeartbeat).not.toHaveBeenCalled();
    expect(pruneOldWorkerHeartbeats).not.toHaveBeenCalled();
    scheduler.stop();
  });

  it("keeps running scans and heartbeats when one heartbeat write fails", async () => {
    (upsertWorkerHeartbeat as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce(undefined);
    const scheduler = startScheduler({ db, heartbeat });
    await vi.advanceTimersByTimeAsync(0);
    expect(claimDueMonitors).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(upsertWorkerHeartbeat).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });

  it("prunes old worker heartbeats daily and stops all timers on stop()", async () => {
    const scheduler = startScheduler({ db, heartbeat });
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(pruneOldWorkerHeartbeats).toHaveBeenCalledWith(db);
    expect(upsertWorkerHeartbeat).toHaveBeenCalled();

    scheduler.stop();
    vi.clearAllMocks();
    await vi.advanceTimersByTimeAsync(3 * DAY_MS);
    expect(upsertWorkerHeartbeat).not.toHaveBeenCalled();
    expect(pruneOldWorkerHeartbeats).not.toHaveBeenCalled();
  });
});

describe("scheduler alert reminders", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  it("claims due reminders on every tick and processes them", async () => {
    (claimDueReminders as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        incidentId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        reminderNumber: 1,
        incidentKind: "availability",
        incidentMessage: "HTTP 500",
        incidentStartedAt: new Date("2026-01-01T00:00:00Z"),
        nextReminderAt: new Date("2026-01-01T00:15:00Z"),
        monitor: {
          id: "33333333-3333-3333-3333-333333333333",
          userId: null,
          workspaceId: "66666666-6666-6666-6666-666666666666",
          name: "site",
          type: "http",
          target: "https://example.com",
          port: null,
          intervalSeconds: 60,
          timeoutSeconds: 30,
          status: "down",
          failureThreshold: 1,
          consecutiveFailures: 1,
          minFailedRegions: 1,
          responseTimeThresholdMs: null,
          responseTimeThresholdConsecutive: 3,
          consecutiveSlow: 0,
          notifyEmail: null,
          slackWebhookUrl: null,
          telegramChatId: null,
          expiryReminderDays: null,
          ignoreTlsErrors: false,
          sslExpiresAt: null,
          keyword: null,
          invertKeyword: false,
          pushToken: null,
          lastPushedAt: null,
          graceSeconds: null,
          cronExpression: null,
          cronTimezone: null,
          maxRunSeconds: null,
          lastStartedAt: null,
          lastFinishedAt: null,
          lastDurationMs: null,
          dnsRecordType: null,
          dnsExpectedValue: null,
          httpMethod: null,
          httpHeaders: null,
          httpBody: null,
          httpExpectedStatus: null,
          httpAssertions: null,
          snoozedUntil: null,
          snoozedAt: null,
          snoozedBy: null,
          snoozeReason: null,
          alertReminderMinutes: 15,
          maxReminders: 3,
          escalationChannelId: null,
          lastCheckedAt: null,
          createdAt: new Date("2026-01-01T00:00:00Z"),
        },
      },
    ]);
    const scheduler = startScheduler({ db });
    await vi.advanceTimersByTimeAsync(0);
    expect(claimDueReminders).toHaveBeenCalledWith(db, 50);
    expect(insertUserEventsForWorkspace).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ type: "incident.reminder", workspaceId: "66666666-6666-6666-6666-666666666666" }),
    );
    scheduler.stop();
  });

  it("survives a failing reminder claim (logged, next tick continues)", async () => {
    (claimDueReminders as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce([]);
    const scheduler = startScheduler({ db, scanIntervalMs: 5000 });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(claimDueReminders).toHaveBeenCalledTimes(2);
    scheduler.stop();
  });
});

describe("scheduler regional claim mode", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  it("claims due monitors per region when region is set", async () => {
    const scheduler = startScheduler({ db, region: "eu-west", probeId: "worker-eu" });
    await vi.advanceTimersByTimeAsync(0);
    expect(claimDueMonitorsForRegion).toHaveBeenCalledWith(db, "eu-west", 50);
    expect(claimDueMonitors).not.toHaveBeenCalled();
    scheduler.stop();
  });

  it("keeps legacy global claiming when region is unset", async () => {
    const scheduler = startScheduler({ db });
    await vi.advanceTimersByTimeAsync(0);
    expect(claimDueMonitors).toHaveBeenCalledWith(db, 50);
    expect(claimDueMonitorsForRegion).not.toHaveBeenCalled();
    scheduler.stop();
  });
});


describe("scheduler maintenance announcements", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs the maintenance announcement scan on each scheduler tick", async () => {
    vi.clearAllMocks();
    const scheduler = startScheduler({ db });
    await vi.advanceTimersByTimeAsync(1);
    expect(processMaintenanceAnnouncements).toHaveBeenCalled();
    scheduler.stop();
  });
});
