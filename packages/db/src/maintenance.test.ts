import { describe, expect, it, vi } from "vitest";
import {
  isWindowActive,
  listMaintenanceOccurrences,
  listUpcomingMaintenance,
  nextMaintenanceOccurrence,
} from "./maintenance";
import type { Db } from "./ops";
import type { MaintenanceWindow } from "./schema";

const WS_MONITOR = "33333333-3333-3333-3333-333333333333";
const OTHER_MONITOR = "44444444-4444-4444-4444-444444444444";

function makeWindow(overrides: Partial<MaintenanceWindow> = {}): MaintenanceWindow {
  return {
    id: "55555555-5555-5555-5555-555555555555",
    workspaceId: "66666666-6666-6666-6666-666666666666",
    name: "Planned work",
    startsAt: new Date("2026-06-01T02:00:00Z"),
    endsAt: new Date("2026-06-01T03:00:00Z"),
    recurrence: "none",
    monitorIds: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  };
}

describe("isWindowActive — one-shot", () => {
  const win = makeWindow();

  it("is active inside the window (inclusive start)", () => {
    expect(isWindowActive(win, WS_MONITOR, new Date("2026-06-01T02:00:00Z"))).toBe(true);
    expect(isWindowActive(win, WS_MONITOR, new Date("2026-06-01T02:59:59Z"))).toBe(true);
  });

  it("is inactive from endsAt on (exclusive end)", () => {
    expect(isWindowActive(win, WS_MONITOR, new Date("2026-06-01T03:00:00Z"))).toBe(false);
  });

  it("is inactive before the window", () => {
    expect(isWindowActive(win, WS_MONITOR, new Date("2026-06-01T01:59:59Z"))).toBe(false);
  });

  it("silences every monitor when unscoped", () => {
    expect(isWindowActive(win, OTHER_MONITOR, new Date("2026-06-01T02:30:00Z"))).toBe(true);
    expect(isWindowActive(win, null, new Date("2026-06-01T02:30:00Z"))).toBe(true);
  });

  it("honors the monitor scoping list", () => {
    const scoped = makeWindow({ monitorIds: [WS_MONITOR] });
    expect(isWindowActive(scoped, WS_MONITOR, new Date("2026-06-01T02:30:00Z"))).toBe(true);
    expect(isWindowActive(scoped, OTHER_MONITOR, new Date("2026-06-01T02:30:00Z"))).toBe(false);
  });

  it("treats an empty monitor list as unscoped", () => {
    const empty = makeWindow({ monitorIds: [] });
    expect(isWindowActive(empty, OTHER_MONITOR, new Date("2026-06-01T02:30:00Z"))).toBe(true);
  });
});

describe("isWindowActive — weekly recurrence", () => {
  // weekly template: every Tuesday 02:00–03:00 UTC starting 2026-06-02
  const weekly = makeWindow({
    startsAt: new Date("2026-06-02T02:00:00Z"),
    endsAt: new Date("2026-06-02T03:00:00Z"),
    recurrence: "weekly",
  });

  it("fires on the first occurrence", () => {
    expect(isWindowActive(weekly, WS_MONITOR, new Date("2026-06-02T02:30:00Z"))).toBe(true);
    expect(isWindowActive(weekly, WS_MONITOR, new Date("2026-06-02T03:00:00Z"))).toBe(false);
  });

  it("repeats exactly 7 days later", () => {
    expect(isWindowActive(weekly, WS_MONITOR, new Date("2026-06-09T02:30:00Z"))).toBe(true);
    expect(isWindowActive(weekly, WS_MONITOR, new Date("2026-06-09T02:00:00Z"))).toBe(true);
    expect(isWindowActive(weekly, WS_MONITOR, new Date("2026-06-09T03:00:01Z"))).toBe(false);
  });

  it("is silent the rest of the week", () => {
    expect(isWindowActive(weekly, WS_MONITOR, new Date("2026-06-05T02:30:00Z"))).toBe(false);
    expect(isWindowActive(weekly, WS_MONITOR, new Date("2026-06-09T01:59:59Z"))).toBe(false);
  });

  it("is inactive before the first occurrence", () => {
    expect(isWindowActive(weekly, WS_MONITOR, new Date("2026-06-01T23:00:00Z"))).toBe(false);
  });

  it("keeps the monitor scoping list", () => {
    const scoped = makeWindow({
      startsAt: new Date("2026-06-02T02:00:00Z"),
      endsAt: new Date("2026-06-02T03:00:00Z"),
      recurrence: "weekly",
      monitorIds: [WS_MONITOR],
    });
    expect(isWindowActive(scoped, WS_MONITOR, new Date("2026-06-16T02:30:00Z"))).toBe(true);
    expect(isWindowActive(scoped, OTHER_MONITOR, new Date("2026-06-16T02:30:00Z"))).toBe(false);
  });
});

describe("nextMaintenanceOccurrence — one-shot", () => {
  const win = makeWindow(); // 2026-06-01 02:00–03:00

  it("returns the window itself when it has not started yet", () => {
    const next = nextMaintenanceOccurrence(win, new Date("2026-05-20T00:00:00Z"));
    expect(next?.startsAt.toISOString()).toBe("2026-06-01T02:00:00.000Z");
    expect(next?.endsAt.toISOString()).toBe("2026-06-01T03:00:00.000Z");
  });

  it("returns null once started (active or finished)", () => {
    expect(nextMaintenanceOccurrence(win, new Date("2026-06-01T02:30:00Z"))).toBeNull();
    expect(nextMaintenanceOccurrence(win, new Date("2026-06-02T00:00:00Z"))).toBeNull();
  });
});

describe("nextMaintenanceOccurrence — weekly recurrence", () => {
  // weekly template: every Tuesday 02:00–03:00 UTC starting 2026-06-02
  const weekly = makeWindow({
    startsAt: new Date("2026-06-02T02:00:00Z"),
    endsAt: new Date("2026-06-02T03:00:00Z"),
    recurrence: "weekly",
  });

  it("returns the template itself before the first occurrence", () => {
    const next = nextMaintenanceOccurrence(weekly, new Date("2026-05-25T00:00:00Z"));
    expect(next?.startsAt.toISOString()).toBe("2026-06-02T02:00:00.000Z");
    expect(next?.endsAt.toISOString()).toBe("2026-06-02T03:00:00.000Z");
  });

  it("projects the next 7-day cycle while a cycle is active", () => {
    const next = nextMaintenanceOccurrence(weekly, new Date("2026-06-09T02:30:00Z"));
    expect(next?.startsAt.toISOString()).toBe("2026-06-16T02:00:00.000Z");
    expect(next?.endsAt.toISOString()).toBe("2026-06-16T03:00:00.000Z");
  });

  it("projects the next cycle after the current one has ended", () => {
    const next = nextMaintenanceOccurrence(weekly, new Date("2026-06-11T00:00:00Z"));
    expect(next?.startsAt.toISOString()).toBe("2026-06-16T02:00:00.000Z");
  });

  it("preserves a longer duration across cycles", () => {
    const long = makeWindow({
      startsAt: new Date("2026-06-02T02:00:00Z"),
      endsAt: new Date("2026-06-02T04:30:00Z"),
      recurrence: "weekly",
    });
    const next = nextMaintenanceOccurrence(long, new Date("2026-06-09T12:00:00Z"));
    expect(next?.startsAt.toISOString()).toBe("2026-06-16T02:00:00.000Z");
    expect(next?.endsAt.toISOString()).toBe("2026-06-16T04:30:00.000Z");
  });
});

describe("listUpcomingMaintenance", () => {
  const NOW = new Date("2026-06-05T12:00:00Z");

  /** Minimal db fake: listMaintenanceWindows only does select/from/where. */
  function fakeDb(windows: MaintenanceWindow[]): Db {
    return {
      select: () => ({
        from: () => ({
          where: () => Promise.resolve(windows),
        }),
      }),
    } as unknown as Db;
  }

  it("returns [] without touching the db when the page has no monitors", async () => {
    const select = vi.fn();
    const db = { select } as unknown as Db;
    expect(await listUpcomingMaintenance(db, "ws", [])).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });

  it("lists future one-off windows and projects weekly templates", async () => {
    const oneShot = makeWindow({
      name: "Deploy freeze",
      startsAt: new Date("2026-06-10T02:00:00Z"),
      endsAt: new Date("2026-06-10T03:00:00Z"),
    });
    const weekly = makeWindow({
      id: "77777777-7777-7777-7777-777777777777",
      name: "DB upgrade",
      startsAt: new Date("2026-06-02T02:00:00Z"),
      endsAt: new Date("2026-06-02T03:00:00Z"),
      recurrence: "weekly",
    });
    const result = await listUpcomingMaintenance(fakeDb([oneShot, weekly]), "ws", [WS_MONITOR], NOW);
    expect(result).toEqual([
      {
        windowId: "77777777-7777-7777-7777-777777777777",
        name: "DB upgrade",
        startsAt: "2026-06-09T02:00:00.000Z",
        endsAt: "2026-06-09T03:00:00.000Z",
        recurrence: "weekly",
      },
      {
        windowId: "55555555-5555-5555-5555-555555555555",
        name: "Deploy freeze",
        startsAt: "2026-06-10T02:00:00.000Z",
        endsAt: "2026-06-10T03:00:00.000Z",
        recurrence: "none",
      },
    ]);
  });

  it("skips windows that are active or already over", async () => {
    const active = makeWindow({ startsAt: new Date("2026-06-05T10:00:00Z") }); // running now
    const past = makeWindow({ id: "66666666-6666-6666-6666-666666666667", startsAt: new Date("2026-06-01T02:00:00Z") });
    const result = await listUpcomingMaintenance(fakeDb([active, past]), "ws", [WS_MONITOR], NOW);
    expect(result).toEqual([]);
  });

  it("honors monitor scoping shared with the page", async () => {
    const shared = makeWindow({
      name: "shared",
      monitorIds: [WS_MONITOR, OTHER_MONITOR],
      startsAt: new Date("2026-06-12T02:00:00Z"),
    });
    const unrelated = makeWindow({
      name: "unrelated",
      monitorIds: [OTHER_MONITOR],
      startsAt: new Date("2026-06-12T02:00:00Z"),
    });
    const result = await listUpcomingMaintenance(fakeDb([shared, unrelated]), "ws", [WS_MONITOR], NOW);
    expect(result).toHaveLength(1);
    expect(result[0]?.name).toBe("shared");
  });

  it("sorts by start time then name and limits the list", async () => {
    const later = makeWindow({ name: "later", startsAt: new Date("2026-06-12T02:00:00Z") });
    const soonerB = makeWindow({ name: "b", startsAt: new Date("2026-06-06T02:00:00Z") });
    const soonerA = makeWindow({
      id: "66666666-6666-6666-6666-666666666668",
      name: "a",
      startsAt: new Date("2026-06-06T02:00:00Z"),
    });
    const result = await listUpcomingMaintenance(fakeDb([later, soonerB, soonerA]), "ws", [WS_MONITOR], NOW);
    expect(result.map((r) => r.name)).toEqual(["a", "b", "later"]);

    const limited = await listUpcomingMaintenance(fakeDb([later, soonerB, soonerA]), "ws", [WS_MONITOR], NOW, 2);
    expect(limited.map((r) => r.name)).toEqual(["a", "b"]);
  });
});

describe("currentMaintenanceOccurrence", () => {
  it("returns the one-off window while active and null outside", async () => {
    const { currentMaintenanceOccurrence } = await import("./maintenance");
    const win = makeWindow(); // 2026-06-01 02:00–03:00
    expect(currentMaintenanceOccurrence(win, new Date("2026-06-01T01:59:59Z"))).toBeNull();
    expect(currentMaintenanceOccurrence(win, new Date("2026-06-01T02:00:00Z"))).toEqual({
      startsAt: win.startsAt,
      endsAt: win.endsAt,
    });
    expect(currentMaintenanceOccurrence(win, new Date("2026-06-01T02:59:59Z"))).not.toBeNull();
    expect(currentMaintenanceOccurrence(win, new Date("2026-06-01T03:00:00Z"))).toBeNull();
  });

  it("projects the concrete weekly occurrence for the current cycle", async () => {
    const { currentMaintenanceOccurrence } = await import("./maintenance");
    const weekly = makeWindow({
      startsAt: new Date("2026-06-02T02:00:00Z"),
      endsAt: new Date("2026-06-02T03:00:00Z"),
      recurrence: "weekly",
    });
    expect(currentMaintenanceOccurrence(weekly, new Date("2026-06-01T23:00:00Z"))).toBeNull();
    expect(currentMaintenanceOccurrence(weekly, new Date("2026-06-02T02:30:00Z"))).toEqual({
      startsAt: new Date("2026-06-02T02:00:00Z"),
      endsAt: new Date("2026-06-02T03:00:00Z"),
    });
    // second occurrence gets a distinct start timestamp (idempotency key)
    expect(currentMaintenanceOccurrence(weekly, new Date("2026-06-09T02:15:00Z"))).toEqual({
      startsAt: new Date("2026-06-09T02:00:00Z"),
      endsAt: new Date("2026-06-09T03:00:00Z"),
    });
    expect(currentMaintenanceOccurrence(weekly, new Date("2026-06-09T03:00:00Z"))).toBeNull();
    expect(currentMaintenanceOccurrence(weekly, new Date("2026-06-05T02:30:00Z"))).toBeNull();
  });

  it("ignores degenerate zero-length windows", async () => {
    const { currentMaintenanceOccurrence } = await import("./maintenance");
    const bad = makeWindow({ startsAt: new Date("2026-06-01T02:00:00Z"), endsAt: new Date("2026-06-01T02:00:00Z") });
    expect(currentMaintenanceOccurrence(bad, new Date("2026-06-01T02:00:00Z"))).toBeNull();
  });
});

describe("isMaintenanceNoticeEndDue", () => {
  it("is true only once the occurrence ended and it is still unresolved", async () => {
    const { isMaintenanceNoticeEndDue } = await import("./maintenance");
    const ends = new Date("2026-06-01T03:00:00Z");
    expect(
      isMaintenanceNoticeEndDue({ occurrenceEndsAt: ends, resolvedAt: null }, new Date("2026-06-01T02:59:59Z")),
    ).toBe(false);
    expect(
      isMaintenanceNoticeEndDue({ occurrenceEndsAt: ends, resolvedAt: null }, new Date("2026-06-01T03:00:00Z")),
    ).toBe(true);
    expect(
      isMaintenanceNoticeEndDue(
        { occurrenceEndsAt: ends, resolvedAt: new Date("2026-06-01T03:00:01Z") },
        new Date("2026-06-01T04:00:00Z"),
      ),
    ).toBe(false);
  });
});

describe("maintenanceWindowAffectsMonitors", () => {
  it("treats NULL/empty window scope as all workspace monitors of a page", async () => {
    const { maintenanceWindowAffectsMonitors } = await import("./maintenance");
    expect(maintenanceWindowAffectsMonitors(null, [WS_MONITOR])).toBe(true);
    expect(maintenanceWindowAffectsMonitors([], [WS_MONITOR])).toBe(true);
    expect(maintenanceWindowAffectsMonitors(null, [])).toBe(false);
  });

  it("requires an intersection for scoped windows", async () => {
    const { maintenanceWindowAffectsMonitors } = await import("./maintenance");
    expect(maintenanceWindowAffectsMonitors([OTHER_MONITOR], [WS_MONITOR])).toBe(false);
    expect(maintenanceWindowAffectsMonitors([OTHER_MONITOR, WS_MONITOR], [WS_MONITOR])).toBe(true);
  });
});

describe("listPublicMaintenanceNotices", () => {
  it("returns [] without querying when the page has no monitors", async () => {
    const { listPublicMaintenanceNotices } = await import("./maintenance");
    const select = vi.fn();
    expect(await listPublicMaintenanceNotices({ select } as unknown as Db, "ws", [])).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });

  it("filters to windows affecting the page monitors and projects notice fields", async () => {
    const { listPublicMaintenanceNotices } = await import("./maintenance");
    const notice = {
      id: "n1",
      windowId: "w1",
      occurrenceStartsAt: new Date("2026-06-02T02:00:00Z"),
      occurrenceEndsAt: new Date("2026-06-02T03:00:00Z"),
      name: "DB upgrade",
      announcedAt: new Date("2026-06-02T02:00:04Z"),
      resolvedAt: new Date("2026-06-02T03:00:05Z"),
    };
    const rows = [
      { notice, windowMonitorIds: null },
      { notice: { ...notice, id: "n2", windowId: "w2" }, windowMonitorIds: [OTHER_MONITOR] },
      { notice: { ...notice, id: "n3", windowId: "w3", resolvedAt: null }, windowMonitorIds: [WS_MONITOR] },
    ];
    const builder: Record<string, unknown> = {};
    builder.from = () => builder;
    builder.innerJoin = () => builder;
    builder.where = () => builder;
    builder.orderBy = () => builder;
    builder.limit = () => Promise.resolve(rows);
    const db = { select: () => builder } as unknown as Db;
    const result = await listPublicMaintenanceNotices(db, "ws", [WS_MONITOR], 20);
    expect(result).toEqual([
      {
        id: "n1",
        windowId: "w1",
        name: "DB upgrade",
        startsAt: "2026-06-02T02:00:00.000Z",
        endsAt: "2026-06-02T03:00:00.000Z",
        announcedAt: "2026-06-02T02:00:04.000Z",
        resolvedAt: "2026-06-02T03:00:05.000Z",
        status: "completed",
      },
      {
        id: "n3",
        windowId: "w3",
        name: "DB upgrade",
        startsAt: "2026-06-02T02:00:00.000Z",
        endsAt: "2026-06-02T03:00:00.000Z",
        announcedAt: "2026-06-02T02:00:04.000Z",
        resolvedAt: null,
        status: "active",
      },
    ]);
  });
});

describe("listMaintenanceOccurrences", () => {
  const NOW = new Date("2026-06-01T02:30:00Z");

  it("includes active and upcoming occurrences scoped to the page monitors", () => {
    const active = makeWindow({ name: "Active work" }); // 02:00-03:00 on NOW
    const upcoming = makeWindow({
      id: "77777777-7777-7777-7777-777777777777",
      name: "Next work",
      startsAt: new Date("2026-06-10T02:00:00Z"),
      endsAt: new Date("2026-06-10T03:00:00Z"),
    });
    const other = makeWindow({
      id: "66666666-6666-6666-6666-666666666666",
      name: "Unrelated",
      monitorIds: [OTHER_MONITOR],
      startsAt: new Date("2026-06-11T02:00:00Z"),
    });
    const result = listMaintenanceOccurrences([active, upcoming, other], [WS_MONITOR], NOW);
    expect(result).toEqual([
      {
        windowId: "55555555-5555-5555-5555-555555555555",
        name: "Active work",
        startsAt: "2026-06-01T02:00:00.000Z",
        endsAt: "2026-06-01T03:00:00.000Z",
        recurrence: "none",
        status: "active",
      },
      {
        windowId: "77777777-7777-7777-7777-777777777777",
        name: "Next work",
        startsAt: "2026-06-10T02:00:00.000Z",
        endsAt: "2026-06-10T03:00:00.000Z",
        recurrence: "none",
        status: "upcoming",
      },
    ]);
  });

  it("includes both active and next-cycle occurrences for weekly windows", () => {
    const weekly = makeWindow({
      startsAt: new Date("2026-06-02T02:00:00Z"),
      endsAt: new Date("2026-06-02T03:00:00Z"),
      recurrence: "weekly",
    });
    const result = listMaintenanceOccurrences(
      [weekly],
      [WS_MONITOR],
      new Date("2026-06-09T02:30:00Z"),
    );
    expect(result.map((r) => [r.status, r.startsAt])).toEqual([
      ["active", "2026-06-09T02:00:00.000Z"],
      ["upcoming", "2026-06-16T02:00:00.000Z"],
    ]);
  });

  it("can omit upcoming windows (public page toggle off) while keeping active ones", () => {
    const active = makeWindow({ name: "Active" });
    const future = makeWindow({
      id: "77777777-7777-7777-7777-777777777777",
      name: "Future",
      startsAt: new Date("2026-06-10T02:00:00Z"),
      endsAt: new Date("2026-06-10T03:00:00Z"),
    });
    const result = listMaintenanceOccurrences([active, future], [WS_MONITOR], NOW, {
      includeUpcoming: false,
    });
    expect(result.map((r) => r.name)).toEqual(["Active"]);
  });

  it("returns [] without monitors and applies limits deterministically", () => {
    expect(listMaintenanceOccurrences([makeWindow()], [], NOW)).toEqual([]);
    const windows = Array.from({ length: 4 }, (_, i) =>
      makeWindow({
        id: `00000000-0000-0000-0000-00000000100${i}`,
        name: `W${i}`,
        startsAt: new Date(`2026-06-${10 + i}T02:00:00Z`),
        endsAt: new Date(`2026-06-${10 + i}T03:00:00Z`),
      }),
    );
    const limited = listMaintenanceOccurrences(windows, [WS_MONITOR], NOW, { upcomingLimit: 2 });
    expect(limited.map((r) => r.name)).toEqual(["W0", "W1"]);
  });
});
