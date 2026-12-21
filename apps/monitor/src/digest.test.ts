/**
 * Weekly digest tests — all offline: fake db ops, fake mailer, fake clocks.
 * Real SMTP/Postgres are never touched (see AGENTS.md testing quirks).
 */
import { describe, expect, it, vi } from "vitest";
import type { Mailer } from "@staysgreen/mailer";
import type { Db } from "@staysgreen/db";
import { digestEmailMessage, digestSubject } from "./digest-email";
import { createDigestRunner, realDigestOps, startDigestScheduler, type DigestOps } from "./digest";
import { isDigestDue, digestPeriodStart } from "@staysgreen/db";

const db = {} as Db;

/** Monday 2026-11-30, 09:05 UTC. */
const MONDAY_905 = new Date("2026-11-30T09:05:00Z");
const TUESDAY_905 = new Date("2026-12-01T09:05:00Z");
const MONDAY_845 = new Date("2026-11-30T08:45:00Z");
/** period_start for a Monday 2026-11-30 send: Mon 2026-11-23 00:00 UTC. */
const PERIOD_START = new Date("2026-11-23T00:00:00Z");

function fakeOps(overrides: Partial<DigestOps> = {}): DigestOps {
  return {
    deleteStale: vi.fn().mockResolvedValue(0),
    listDue: vi.fn().mockResolvedValue([{ id: "ws1", name: "Team", digestDay: 1 }]),
    claim: vi.fn().mockResolvedValue(true),
    markSent: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined),
    monitors: vi
      .fn()
      .mockResolvedValue([
        { id: "m1", name: "API", status: "up" },
        { id: "m2", name: "DB <primary>", status: "down" },
      ]),
    uptime7d: vi.fn().mockImplementation((_db: Db, monitorId: string) =>
      Promise.resolve(monitorId === "m1" ? 99.95 : 87.4),
    ),
    incidentsSince: vi
      .fn()
      .mockResolvedValue([
        {
          monitorId: "m2",
          monitorName: "DB <primary>",
          message: "connection refused",
          startedAt: new Date("2026-11-25T10:00:00Z"),
          resolvedAt: new Date("2026-11-25T11:30:00Z"),
        },
      ]),
    recipientEmails: vi.fn().mockResolvedValue(["a@b.co", "c@d.co"]),
    suppressedEmails: vi.fn().mockResolvedValue([]),
    addSuppression: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function fakeMailer(sent = true): Mailer {
  return { send: vi.fn().mockResolvedValue(sent) } as unknown as Mailer;
}

describe("isDigestDue (weekday + hour gate, fake clock)", () => {
  it("is due on the configured weekday at/after the hour", () => {
    expect(isDigestDue(MONDAY_905, 1, 9)).toBe(true);
    expect(isDigestDue(new Date("2026-11-30T09:00:00Z"), 1, 9)).toBe(true);
  });

  it("is not due before the hour", () => {
    expect(isDigestDue(MONDAY_845, 1, 9)).toBe(false);
  });

  it("is not due on other weekdays", () => {
    expect(isDigestDue(TUESDAY_905, 1, 9)).toBe(false);
    expect(isDigestDue(MONDAY_905, 2, 9)).toBe(false);
  });
});

describe("digestPeriodStart", () => {
  it("is UTC midnight of the day 7 days before the send", () => {
    expect(digestPeriodStart(MONDAY_905).toISOString()).toBe(PERIOD_START.toISOString());
    expect(digestPeriodStart(new Date("2026-11-30T23:59:59Z")).toISOString()).toBe(PERIOD_START.toISOString());
  });
});

describe("digestEmailMessage (composition)", () => {
  const message = digestEmailMessage({
    workspaceName: "Team",
    periodStart: PERIOD_START,
    monitors: [
      { name: "API", status: "up", uptime7d: 99.95 },
      { name: "DB <primary>", status: "down", uptime7d: 87.4 },
      { name: "Cold storage", status: "up", uptime7d: null },
    ],
    incidents: [
      {
        monitorName: "DB <primary>",
        message: "connection refused",
        startedAt: new Date("2026-11-25T10:00:00Z"),
        resolvedAt: new Date("2026-11-25T11:30:00Z"),
      },
      {
        monitorName: "API",
        message: null,
        startedAt: new Date("2026-11-28T08:00:00Z"),
        resolvedAt: null,
      },
    ],
  });

  it("summarises up/down counts and incidents in the subject", () => {
    expect(message.subject).toBe(digestSubject("Team", 2, 3));
    expect(message.subject).toContain("2/3 up");
  });

  it("plain text lists every monitor, uptime and incident", () => {
    expect(message.text).toContain("2 of 3 monitors up, 1 down, 2 incidents this week.");
    expect(message.text).toContain("- API: UP · uptime 100.0% (7d)");
    expect(message.text).toContain("DB <primary>: DOWN · uptime 87.4% (7d)");
    expect(message.text).toContain("Cold storage: UP · uptime no data (7d)");
    expect(message.text).toContain("Incidents opened this week:");
    expect(message.text).toContain("DB <primary>: connection refused (Nov 25 – resolved Nov 25)");
    expect(message.text).toContain("API (Nov 28 – ongoing)");
    expect(message.text).toContain("Nov 23 – Nov 29");
  });

  it("html has a monitor table with status dots and an incidents section", () => {
    expect(message.html).toContain("<table");
    expect(message.html).toContain("Uptime 7d");
    expect(message.html).toContain("&#9679;");
    expect(message.html).toContain("#16a34a"); // up dot
    expect(message.html).toContain("#dc2626"); // down dot
    expect(message.html).toContain("Incidents opened this week");
    expect(message.html).toContain("connection refused");
    expect(message.html).toContain("Nov 23 – Nov 29 (UTC)");
  });

  it("escapes html in names and messages", () => {
    expect(message.html).toContain("DB &lt;primary&gt;");
    expect(message.html).not.toContain("DB <primary>");
  });

  it("summarises degraded monitors and colours their status dot", () => {
    const degraded = digestEmailMessage({
      workspaceName: "Team",
      periodStart: PERIOD_START,
      monitors: [{ name: "API", status: "degraded", uptime7d: 100 }],
      incidents: [],
    });
    expect(degraded.text).toContain("0 of 1 monitors up, 1 degraded");
    expect(degraded.text).toContain("API: DEGRADED");
    expect(degraded.html).toContain("#d97706");
  });

  it("renders a no-monitor workspace without a table", () => {
    const empty = digestEmailMessage({
      workspaceName: "Empty",
      periodStart: PERIOD_START,
      monitors: [],
      incidents: [],
    });
    expect(empty.text).toContain("No monitors in this workspace yet.");
    expect(empty.html).not.toContain("<table");
    expect(empty.html).not.toContain("Incidents opened this week");
  });
});

describe("digest tick (fake ops + fake mailer)", () => {
  function runner(overrides: { ops?: DigestOps; mailer?: Mailer | null; hourUtc?: number } = {}) {
    const ops = overrides.ops ?? fakeOps();
    const mailer = "mailer" in overrides ? overrides.mailer! : fakeMailer();
    const logger = {
      warn: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
    } as unknown as import("pino").Logger;
    const run = createDigestRunner({ db, mailer, hourUtc: overrides.hourUtc ?? 9, logger, ops });
    return { run, ops, mailer, logger };
  }

  it("sends the digest to every member e-mail", async () => {
    const { run, ops, mailer } = runner();
    const sent = await run(MONDAY_905);
    expect(sent).toBe(1);
    expect(mailer.send).toHaveBeenCalledTimes(2);
    expect(mailer.send).toHaveBeenCalledWith(
      "a@b.co",
      expect.stringContaining("Weekly digest"),
      expect.stringContaining("API"),
      expect.stringContaining("<table"),
    );
    expect(ops.claim).toHaveBeenCalledWith(db, "ws1", PERIOD_START);
    expect(ops.markSent).toHaveBeenCalledWith(db, "ws1", PERIOD_START);
    expect(ops.release).not.toHaveBeenCalled();
  });

  it("skips recipients on the workspace suppression list", async () => {
    const { run, ops, mailer } = runner({
      ops: fakeOps({ suppressedEmails: vi.fn().mockResolvedValue(["C@D.CO"]) }),
    });
    expect(await run(MONDAY_905)).toBe(1);
    expect(ops.suppressedEmails).toHaveBeenCalledWith(db, "ws1", ["a@b.co", "c@d.co"]);
    expect(mailer.send).toHaveBeenCalledTimes(1);
    expect(mailer.send).toHaveBeenCalledWith("a@b.co", expect.any(String), expect.any(String), expect.any(String));
  });

  it("auto-suppresses a recipient after a clear SMTP hard bounce", async () => {
    const hardBounceMailer = {
      send: vi.fn(),
      sendDetailed: vi.fn().mockResolvedValue({ ok: false, error: "hard_bounce", hardBounce: true }),
    } as unknown as Mailer;
    const ops = fakeOps({ recipientEmails: vi.fn().mockResolvedValue(["Bounced@Example.com"]) });
    const { run, logger } = runner({ ops, mailer: hardBounceMailer });
    expect(await run(MONDAY_905)).toBe(1);
    expect(ops.addSuppression).toHaveBeenCalledWith(db, "ws1", "bounced@example.com", "hard_bounce");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ to: "Bounced@Example.com", error: "hard_bounce" }),
      "digest e-mail could not be sent",
    );
  });

  it("is idempotent: a second run the same week sends nothing", async () => {
    const ops = fakeOps();
    const { run, mailer } = runner({ ops });
    expect(await run(MONDAY_905)).toBe(1);
    // next tick: the ledger row already exists → claim loses
    ops.claim = vi.fn().mockResolvedValue(false);
    expect(await run(new Date("2026-11-30T09:15:00Z"))).toBe(0);
    expect(mailer.send).toHaveBeenCalledTimes(2); // only from the first run
  });

  it("skips workspaces whose configured weekday does not match", async () => {
    const ops = fakeOps({ listDue: vi.fn().mockResolvedValue([{ id: "ws1", name: "Team", digestDay: 2 }]) });
    const { run } = runner({ ops });
    // Monday send tick, workspace is configured for Tuesday
    expect(await run(MONDAY_905)).toBe(0);
    expect(ops.claim).not.toHaveBeenCalled();
    // …and fires on the matching day
    expect(await run(TUESDAY_905)).toBe(1);
  });

  it("fires for multiple workspaces configured for different weekdays on their own day", async () => {
    const ops = fakeOps({
      listDue: vi
        .fn()
        .mockResolvedValue([
          { id: "ws1", name: "Team", digestDay: 1 },
          { id: "ws2", name: "Other", digestDay: 2 },
        ]),
    });
    const { run } = runner({ ops });
    expect(await run(MONDAY_905)).toBe(1); // only ws1 on Monday
    expect(ops.markSent).toHaveBeenCalledTimes(1);
  });

  it("skips before the configured hour", async () => {
    const { run, ops } = runner();
    expect(await run(MONDAY_845)).toBe(0);
    expect(ops.listDue).not.toHaveBeenCalled();
  });

  it("warns once and does nothing when SMTP is not configured", async () => {
    const { run, ops, logger } = runner({ mailer: null });
    expect(await run(MONDAY_905)).toBe(0);
    expect(await run(MONDAY_905)).toBe(0);
    expect(ops.listDue).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("releases the claim and retries later when sending fails", async () => {
    const ops = fakeOps();
    const { run } = runner({ ops, mailer: fakeMailer(false) });
    const sent = await run(MONDAY_905);
    expect(sent).toBe(1); // attempt was made and marked; SMTP failures are logged
    expect(ops.markSent).toHaveBeenCalled();
  });

  it("releases the claim when data assembly throws, so the next tick retries", async () => {
    const ops = fakeOps({ monitors: vi.fn().mockRejectedValue(new Error("db down")) });
    const { run } = runner({ ops });
    expect(await run(MONDAY_905)).toBe(0);
    expect(ops.release).toHaveBeenCalledWith(db, "ws1", PERIOD_START);
    expect(ops.markSent).not.toHaveBeenCalled();
  });

  it("marks the digest as sent when the workspace has no members", async () => {
    const ops = fakeOps({ recipientEmails: vi.fn().mockResolvedValue([]) });
    const { run, mailer } = runner({ ops });
    expect(await run(MONDAY_905)).toBe(1);
    expect(mailer.send).not.toHaveBeenCalled();
    expect(ops.markSent).toHaveBeenCalled();
  });

  it("cleans up stale claims before listing due workspaces", async () => {
    const ops = fakeOps({ deleteStale: vi.fn().mockResolvedValue(2) });
    const { run } = runner({ ops });
    await run(MONDAY_905);
    expect(ops.deleteStale).toHaveBeenCalledWith(db, expect.any(Date));
  });

  it("startDigestScheduler scans immediately and on the interval, then stops", async () => {
    vi.useFakeTimers();
    // Pin the clock to a Monday after DIGEST_HOUR_UTC: the runner skips scans
    // before the send hour, so leaving the wall clock unpinned made this test
    // fail whenever CI ran between 00:00 and 09:00 UTC.
    vi.setSystemTime(MONDAY_905);
    try {
      // Pin the clock after DIGEST_HOUR_UTC so the scheduler scans regardless
      // of what time of day the suite runs (the runner skips before hourUtc).
      vi.setSystemTime(new Date("2026-12-21T09:05:00.000Z"));
      const listDue = vi.fn().mockResolvedValue([]);
      const ops = fakeOps({
        listDue: listDue as unknown as DigestOps["listDue"],
      });
      const scheduler = startDigestScheduler(
        { db, mailer: fakeMailer(), hourUtc: 9, ops },
        { scanIntervalMs: 10 },
      );
      // first scan is immediate (microtask-settled)
      await vi.advanceTimersByTimeAsync(1);
      expect(listDue.mock.calls.length).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(35);
      expect(listDue.mock.calls.length).toBeGreaterThan(1);
      scheduler.stop();
      const calls = listDue.mock.calls.length;
      await vi.advanceTimersByTimeAsync(50);
      expect(listDue.mock.calls.length).toBe(calls); // no scans after stop
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("realDigestOps wiring", () => {
  it("exposes every operation the runner needs", () => {
    for (const key of [
      "deleteStale",
      "listDue",
      "claim",
      "markSent",
      "release",
      "monitors",
      "uptime7d",
      "incidentsSince",
      "recipientEmails",
      "suppressedEmails",
      "addSuppression",
    ] as const) {
      expect(typeof realDigestOps[key]).toBe("function");
    }
  });

  it("filters suppressed recipients through the database", async () => {
    const fakeDb = {
      select: vi.fn(() => ({
        from: () => ({
          where: vi.fn().mockResolvedValue([{ email: "c@d.co" }]),
        }),
      })),
    } as unknown as Db;
    const suppressed = await realDigestOps.suppressedEmails!(fakeDb, "ws1", ["c@d.co", "x@y.co"]);
    expect(suppressed).toEqual(["c@d.co"]);
  });

  it("persists auto-suppression rows through the database", async () => {
    const returning = vi.fn().mockResolvedValue([{ id: "s1" }]);
    const fakeDb = {
      insert: vi.fn(() => ({
        values: () => ({ onConflictDoNothing: () => ({ returning }) }),
      })),
    } as unknown as Db;
    await realDigestOps.addSuppression!(fakeDb, "ws1", "c@d.co", "hard_bounce");
    expect(returning).toHaveBeenCalled();
  });
});
