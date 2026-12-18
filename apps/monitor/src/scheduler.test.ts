/**
 * Audit-log retention in the scheduler: a daily timer prunes entries older
 * than AUDIT_LOG_RETENTION_DAYS (default 90). The cutoff math itself is
 * covered by packages/db (auditRetentionCutoff, fake clock); here we verify
 * the wiring — interval cadence, option plumbing and the disable switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@staysgreen/db", () => ({
  claimDueMonitors: vi.fn().mockResolvedValue([]),
  claimLatePushMonitors: vi.fn().mockResolvedValue([]),
  isMonitorInMaintenance: vi.fn().mockResolvedValue(false),
  runHourlyRollup: vi.fn().mockResolvedValue(0),
  pruneOldChecks: vi.fn().mockResolvedValue(0),
  pruneOldAuditLogs: vi.fn().mockResolvedValue(4),
  pruneOldMcpToolCalls: vi.fn().mockResolvedValue(2),
  openIncident: vi.fn(),
  recordCheck: vi.fn(),
  resolveOpenIncidents: vi.fn(),
  setMonitorCheckState: vi.fn(),
  setMonitorSslExpiry: vi.fn(),
}));

import { claimDueMonitors, pruneOldAuditLogs, pruneOldMcpToolCalls } from "@staysgreen/db";
import { startScheduler } from "./scheduler";

const DAY_MS = 24 * 60 * 60_000;
const db = { execute: vi.fn() } as never;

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
});
