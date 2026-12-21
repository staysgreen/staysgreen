/**
 * Maintenance announcement orchestration tests with mocked DB ops (no
 * PostgreSQL): due-start detection, end detection, idempotency and
 * multi-worker single-owner semantics are encoded by the insert/update return
 * values (ON CONFLICT DO NOTHING / WHERE resolved_at IS NULL RETURNING).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MaintenanceNotice, MaintenanceWindow } from "@staysgreen/db";

vi.mock("@staysgreen/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@staysgreen/db")>();
  return {
    ...actual,
    listActiveMaintenanceWindows: vi.fn(),
    insertMaintenanceNoticeIfNew: vi.fn(),
    listMaintenanceNoticesDueEnd: vi.fn(),
    resolveMaintenanceNotice: vi.fn(),
  };
});

import {
  insertMaintenanceNoticeIfNew,
  listActiveMaintenanceWindows,
  listMaintenanceNoticesDueEnd,
  resolveMaintenanceNotice,
} from "@staysgreen/db";
import { processMaintenanceAnnouncements } from "./maintenance-announcements";

const WINDOW: MaintenanceWindow = {
  id: "11111111-1111-1111-1111-111111111111",
  workspaceId: "22222222-2222-2222-2222-222222222222",
  name: "DB upgrade",
  startsAt: new Date("2026-06-02T02:00:00Z"),
  endsAt: new Date("2026-06-02T03:00:00Z"),
  recurrence: "weekly",
  monitorIds: null,
  createdAt: new Date("2026-05-01T00:00:00Z"),
};

const NOTICE: MaintenanceNotice = {
  id: "33333333-3333-3333-3333-333333333333",
  windowId: WINDOW.id,
  occurrenceStartsAt: new Date("2026-06-09T02:00:00Z"),
  occurrenceEndsAt: new Date("2026-06-09T03:00:00Z"),
  name: "DB upgrade",
  announcedAt: new Date("2026-06-09T02:00:05Z"),
  resolvedAt: null,
};

const NOW = new Date("2026-06-09T02:00:05Z");
const db = {} as never;
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listActiveMaintenanceWindows).mockResolvedValue([]);
  vi.mocked(insertMaintenanceNoticeIfNew).mockResolvedValue(null);
  vi.mocked(listMaintenanceNoticesDueEnd).mockResolvedValue([]);
  vi.mocked(resolveMaintenanceNotice).mockResolvedValue(null);
});

describe("processMaintenanceAnnouncements", () => {
  it("publishes one start notice when a window becomes active", async () => {
    vi.mocked(listActiveMaintenanceWindows).mockResolvedValue([WINDOW]);
    vi.mocked(insertMaintenanceNoticeIfNew).mockResolvedValue(NOTICE);
    const onStarted = vi.fn().mockResolvedValue(undefined);

    const result = await processMaintenanceAnnouncements({ db, logger, now: () => NOW, onStarted });

    expect(result).toEqual({ started: 1, ended: 0 });
    expect(insertMaintenanceNoticeIfNew).toHaveBeenCalledWith(db, {
      windowId: WINDOW.id,
      occurrenceStartsAt: new Date("2026-06-09T02:00:00Z"),
      occurrenceEndsAt: new Date("2026-06-09T03:00:00Z"),
      name: "DB upgrade",
    });
    expect(onStarted).toHaveBeenCalledWith({
      window: { id: WINDOW.id, workspaceId: WINDOW.workspaceId, monitorIds: null },
      notice: NOTICE,
    });
  });

  it("is idempotent: a conflicting insert (another worker/earlier tick) does not notify", async () => {
    vi.mocked(listActiveMaintenanceWindows).mockResolvedValue([WINDOW]);
    vi.mocked(insertMaintenanceNoticeIfNew).mockResolvedValue(null);
    const onStarted = vi.fn();

    const result = await processMaintenanceAnnouncements({ db, logger, now: () => NOW, onStarted });

    expect(result).toEqual({ started: 0, ended: 0 });
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("skips active windows whose occurrence cannot be projected", async () => {
    vi.mocked(listActiveMaintenanceWindows).mockResolvedValue([
      { ...WINDOW, startsAt: new Date("2026-06-09T05:00:00Z"), endsAt: new Date("2026-06-09T06:00:00Z") },
    ]);
    const result = await processMaintenanceAnnouncements({ db, logger, now: () => NOW });
    expect(result.started).toBe(0);
    expect(insertMaintenanceNoticeIfNew).not.toHaveBeenCalled();
  });

  it("publishes the end notice only when this worker wins the atomic resolve", async () => {
    const dueNotice = { ...NOTICE, occurrenceEndsAt: new Date("2026-06-09T03:00:00Z") };
    const resolved = { ...dueNotice, resolvedAt: NOW };
    vi.mocked(listMaintenanceNoticesDueEnd).mockResolvedValue([
      {
        notice: dueNotice,
        window: { id: WINDOW.id, workspaceId: WINDOW.workspaceId, monitorIds: null },
      },
    ]);
    vi.mocked(resolveMaintenanceNotice).mockResolvedValue(resolved);
    const onEnded = vi.fn().mockResolvedValue(undefined);

    const result = await processMaintenanceAnnouncements({ db, logger, now: () => NOW, onEnded });

    expect(result).toEqual({ started: 0, ended: 1 });
    expect(resolveMaintenanceNotice).toHaveBeenCalledWith(db, NOTICE.id, NOW);
    expect(onEnded).toHaveBeenCalledWith({
      window: { id: WINDOW.id, workspaceId: WINDOW.workspaceId, monitorIds: null },
      notice: resolved,
    });
  });

  it("does not double-notify an end when another worker already resolved it", async () => {
    vi.mocked(listMaintenanceNoticesDueEnd).mockResolvedValue([
      {
        notice: NOTICE,
        window: { id: WINDOW.id, workspaceId: WINDOW.workspaceId, monitorIds: null },
      },
    ]);
    vi.mocked(resolveMaintenanceNotice).mockResolvedValue(null);
    const onEnded = vi.fn();

    const result = await processMaintenanceAnnouncements({ db, logger, now: () => NOW, onEnded });

    expect(result).toEqual({ started: 0, ended: 0 });
    expect(onEnded).not.toHaveBeenCalled();
  });

  it("keeps processing when subscriber notification fails", async () => {
    vi.mocked(listActiveMaintenanceWindows).mockResolvedValue([WINDOW]);
    vi.mocked(insertMaintenanceNoticeIfNew).mockResolvedValue(NOTICE);
    vi.mocked(resolveMaintenanceNotice).mockResolvedValue({ ...NOTICE, resolvedAt: NOW });
    vi.mocked(listMaintenanceNoticesDueEnd).mockResolvedValue([
      {
        notice: NOTICE,
        window: { id: WINDOW.id, workspaceId: WINDOW.workspaceId, monitorIds: null },
      },
    ]);
    const onStarted = vi.fn().mockRejectedValue(new Error("smtp down"));
    const onEnded = vi.fn().mockRejectedValue(new Error("smtp down"));

    const result = await processMaintenanceAnnouncements({ db, logger, now: () => NOW, onStarted, onEnded });

    expect(result).toEqual({ started: 1, ended: 1 });
    expect((logger as unknown as { warn: ReturnType<typeof vi.fn> }).warn).toHaveBeenCalled();
  });
});
