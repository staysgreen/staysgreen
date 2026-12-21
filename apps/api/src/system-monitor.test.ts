import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pino from "pino";
import {
  WORKER_LIVENESS_ALERT_KEY,
  type NewUserEvent,
  type SystemAlertStateRecord,
} from "@staysgreen/db";
import type { Mailer } from "@staysgreen/mailer";
import type { WorkspaceAdminContact } from "./repositories";
import {
  WORKER_RECOVERED_EVENT,
  WORKER_STALE_EVENT,
  runSystemHealthCheck,
  startSystemMonitor,
  workerAlertEmailMessage,
  type SystemMonitorDeps,
  type SystemMonitorRepos,
} from "./system-monitor";

const NOW = new Date("2026-12-01T10:00:00.000Z");
const silentLogger = pino({ level: "silent" });

function state(overrides: Partial<SystemAlertStateRecord> = {}): SystemAlertStateRecord {
  return {
    key: WORKER_LIVENESS_ALERT_KEY,
    status: "healthy",
    since: new Date(NOW.getTime() - 600_000),
    updatedAt: new Date(NOW.getTime() - 600_000),
    lastNotifiedAt: null,
    ...overrides,
  };
}

function heartbeat(id: string, lastSeenAt: Date) {
  return {
    workerId: id,
    startedAt: new Date(lastSeenAt.getTime() - 60_000),
    lastSeenAt,
    version: "0.3.0",
    region: "eu",
  };
}

const CONTACTS: WorkspaceAdminContact[] = [
  {
    workspaceId: "00000000-0000-0000-0000-000000000001",
    workspaceName: "Acme",
    userId: "00000000-0000-0000-0000-00000000000a",
    email: "Owner@Example.com",
    name: "Olive",
    role: "owner",
  },
  {
    workspaceId: "00000000-0000-0000-0000-000000000002",
    workspaceName: "Beta",
    userId: "00000000-0000-0000-0000-00000000000a",
    email: "owner@example.com",
    name: "Olive",
    role: "admin",
  },
  {
    workspaceId: "00000000-0000-0000-0000-000000000001",
    workspaceName: "Acme",
    userId: "00000000-0000-0000-0000-00000000000b",
    email: "admin@example.com",
    name: "Ada",
    role: "admin",
  },
];

function makeDeps(
  overrides: Partial<SystemMonitorRepos> = {},
  opts: Partial<SystemMonitorDeps> = {},
): {
  deps: SystemMonitorDeps;
  repos: SystemMonitorRepos;
  mailer: { send: ReturnType<typeof vi.fn> };
} {
  const mailer = { send: vi.fn().mockResolvedValue(true) };
  const repos: SystemMonitorRepos = {
    listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
    ensureSystemAlertState: vi.fn().mockResolvedValue(state()),
    transitionSystemAlertStatus: vi.fn().mockResolvedValue(null),
    markSystemAlertNotified: vi.fn().mockResolvedValue(undefined),
    listWorkspaceAdminContacts: vi.fn().mockResolvedValue(CONTACTS),
    insertUserEvents: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as SystemMonitorRepos;
  return {
    deps: {
      repos,
      mailer: mailer as unknown as Mailer,
      staleThresholdSeconds: 120,
      dashboardUrl: "https://app.example.com/",
      logger: silentLogger,
      now: () => NOW,
      ...opts,
    },
    repos,
    mailer,
  };
}

describe("workerAlertEmailMessage", () => {
  it("builds the stale-worker e-mail with threshold, workspaces and dashboard link", () => {
    const message = workerAlertEmailMessage({
      status: "stale",
      staleThresholdSeconds: 120,
      workspaceNames: ["Acme", "Beta"],
      dashboardUrl: "https://app.example.com/",
    });
    expect(message.subject).toContain("worker is stale");
    expect(message.text).toContain("more than 120 seconds");
    expect(message.text).toContain("- Acme\n- Beta");
    expect(message.text).toContain("https://app.example.com/settings/health");
    expect(message.text).toContain("logs monitor");
  });

  it("builds the recovery e-mail", () => {
    const message = workerAlertEmailMessage({
      status: "healthy",
      staleThresholdSeconds: 90,
      workspaceNames: ["Acme"],
      dashboardUrl: null,
    });
    expect(message.subject).toContain("recovered");
    expect(message.text).toContain("reporting heartbeats again");
    expect(message.text).toContain("Open Settings → System health");
    expect(message.text).not.toContain("logs monitor");
  });

  it("normalizes invalid thresholds in the message", () => {
    const message = workerAlertEmailMessage({
      status: "stale",
      staleThresholdSeconds: -1,
      workspaceNames: [],
    });
    expect(message.text).toContain("more than 120 seconds");
    expect(message.text).not.toContain("Workspaces where you are an owner or admin");
  });
});

describe("runSystemHealthCheck", () => {
  it("transitions healthy→stale once and notifies owners/admins in-app and by email", async () => {
    const staleState = state({ status: "stale", since: NOW });
    const { deps, repos, mailer } = makeDeps(
      {
        listWorkerHeartbeats: vi
          .fn()
          .mockResolvedValue([heartbeat("old-worker", new Date(NOW.getTime() - 300_000))]),
        transitionSystemAlertStatus: vi.fn().mockResolvedValue(staleState),
      },
    );
    const result = await runSystemHealthCheck(deps);
    expect(result).toEqual({ status: "stale", transitioned: true });
    expect(repos.transitionSystemAlertStatus).toHaveBeenCalledWith(
      WORKER_LIVENESS_ALERT_KEY,
      "stale",
      NOW,
    );
    expect(repos.insertUserEvents).toHaveBeenCalledTimes(1);
    const events = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as NewUserEvent[];
    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({
      userId: CONTACTS[0]!.userId,
      workspaceId: CONTACTS[0]!.workspaceId,
      type: WORKER_STALE_EVENT,
      title: "Monitoring worker is not responding",
      link: "/settings/health",
    });
    expect(events[0]!.body).toContain("120 seconds");
    // two unique e-mail addresses (owner@example.com deduped across workspaces)
    expect(mailer.send).toHaveBeenCalledTimes(2);
    const subjects = mailer.send.mock.calls.map((call) => call[1] as string);
    expect(subjects.every((s) => s.includes("worker is stale"))).toBe(true);
    const ownerCall = mailer.send.mock.calls.find((call) => call[0] === "Owner@Example.com");
    expect(ownerCall).toBeDefined();
    expect(ownerCall![2]).toContain("- Acme\n- Beta");
    expect(repos.markSystemAlertNotified).toHaveBeenCalledWith(WORKER_LIVENESS_ALERT_KEY, NOW);
  });

  it("transitions stale→healthy and sends a recovery notification", async () => {
    const recoveredState = state({ status: "healthy", since: NOW });
    const { deps, repos, mailer } = makeDeps(
      {
        ensureSystemAlertState: vi
          .fn()
          .mockResolvedValue(state({ status: "stale", since: new Date(NOW.getTime() - 300_000) })),
        listWorkerHeartbeats: vi
          .fn()
          .mockResolvedValue([heartbeat("fresh", new Date(NOW.getTime() - 2_000))]),
        transitionSystemAlertStatus: vi.fn().mockResolvedValue(recoveredState),
      },
    );
    const result = await runSystemHealthCheck(deps);
    expect(result).toEqual({ status: "healthy", transitioned: true });
    const events = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as NewUserEvent[];
    expect(events[0]!.type).toBe(WORKER_RECOVERED_EVENT);
    expect(events[0]!.title).toBe("Monitoring worker recovered");
    const subjects = mailer.send.mock.calls.map((call) => call[1] as string);
    expect(subjects.every((s) => s.includes("recovered"))).toBe(true);
  });

  it("does nothing when the observed status matches the persisted state", async () => {
    const { deps, repos } = makeDeps(
      {
        ensureSystemAlertState: vi.fn().mockResolvedValue(state({ status: "healthy" })),
        listWorkerHeartbeats: vi
          .fn()
          .mockResolvedValue([heartbeat("fresh", new Date(NOW.getTime() - 1_000))]),
      },
    );
    const result = await runSystemHealthCheck(deps);
    expect(result).toEqual({ status: "healthy", transitioned: false });
    expect(repos.transitionSystemAlertStatus).not.toHaveBeenCalled();
    expect(repos.insertUserEvents).not.toHaveBeenCalled();
    expect(repos.markSystemAlertNotified).not.toHaveBeenCalled();
  });

  it("does not notify when another API instance already claimed the transition", async () => {
    const { deps, repos, mailer } = makeDeps(
      {
        ensureSystemAlertState: vi.fn().mockResolvedValue(state({ status: "healthy" })),
        listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
        transitionSystemAlertStatus: vi.fn().mockResolvedValue(null),
      },
    );
    const result = await runSystemHealthCheck(deps);
    expect(result).toEqual({ status: "stale", transitioned: false });
    expect(repos.listWorkspaceAdminContacts).not.toHaveBeenCalled();
    expect(repos.insertUserEvents).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
    expect(repos.markSystemAlertNotified).not.toHaveBeenCalled();
  });

  it("honours the initial grace window on a fresh install", async () => {
    const { deps, repos } = makeDeps({
      ensureSystemAlertState: vi
        .fn()
        .mockResolvedValue(state({ status: "healthy", since: new Date(NOW.getTime() - 30_000) })),
      listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
    });
    const result = await runSystemHealthCheck(deps);
    expect(result).toEqual({ status: "healthy", transitioned: false });
    expect(repos.transitionSystemAlertStatus).not.toHaveBeenCalled();
  });

  it("flags stale with zero workers after the initial grace expires", async () => {
    const staleState = state({ status: "stale", since: NOW });
    const { deps, repos } = makeDeps({
      ensureSystemAlertState: vi
        .fn()
        .mockResolvedValue(state({ status: "healthy", since: new Date(NOW.getTime() - 300_000) })),
      listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
      transitionSystemAlertStatus: vi.fn().mockResolvedValue(staleState),
    });
    const result = await runSystemHealthCheck(deps);
    expect(result).toEqual({ status: "stale", transitioned: true });
    expect(repos.transitionSystemAlertStatus).toHaveBeenCalledWith(
      WORKER_LIVENESS_ALERT_KEY,
      "stale",
      NOW,
    );
  });

  it("still records in-app events when SMTP is not configured", async () => {
    const staleState = state({ status: "stale", since: NOW });
    const { deps, repos, mailer } = makeDeps(
      {
        listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
        transitionSystemAlertStatus: vi.fn().mockResolvedValue(staleState),
      },
      { mailer: null },
    );
    const result = await runSystemHealthCheck(deps);
    expect(result.transitioned).toBe(true);
    expect(repos.insertUserEvents).toHaveBeenCalledTimes(1);
    expect(mailer.send).not.toHaveBeenCalled();
    expect(repos.markSystemAlertNotified).toHaveBeenCalled();
  });

  it("keeps going and records the notification when fan-out fails", async () => {
    const staleState = state({ status: "stale", since: NOW });
    const mailer = {
      send: vi
        .fn()
        .mockResolvedValueOnce(false)
        .mockRejectedValueOnce(new Error("smtp down")),
    };
    const { deps, repos } = makeDeps(
      {
        listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
        transitionSystemAlertStatus: vi.fn().mockResolvedValue(staleState),
        insertUserEvents: vi.fn().mockRejectedValue(new Error("db blip")),
      },
      { mailer: mailer as unknown as Mailer },
    );
    const result = await runSystemHealthCheck(deps);
    expect(result).toEqual({ status: "stale", transitioned: true });
    expect(mailer.send).toHaveBeenCalledTimes(2);
    expect(repos.markSystemAlertNotified).toHaveBeenCalled();
  });

  it("does not fail the check when markSystemAlertNotified rejects", async () => {
    const staleState = state({ status: "stale", since: NOW });
    const { deps } = makeDeps({
      listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
      transitionSystemAlertStatus: vi.fn().mockResolvedValue(staleState),
      markSystemAlertNotified: vi.fn().mockRejectedValue(new Error("db down")),
    });
    const result = await runSystemHealthCheck(deps);
    expect(result).toEqual({ status: "stale", transitioned: true });
  });

  it("caps the fan-out recipient list", async () => {
    const many: WorkspaceAdminContact[] = Array.from({ length: 600 }, (_, i) => ({
      workspaceId: `ws-${i}`,
      workspaceName: `Workspace ${i}`,
      userId: `user-${i}`,
      email: `user-${i}@example.com`,
      name: null,
      role: "owner",
    }));
    const staleState = state({ status: "stale", since: NOW });
    const { deps, repos, mailer } = makeDeps(
      {
        listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
        listWorkspaceAdminContacts: vi.fn().mockResolvedValue(many),
        transitionSystemAlertStatus: vi.fn().mockResolvedValue(staleState),
      },
      { mailer: null },
    );
    await runSystemHealthCheck(deps);
    const events = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as NewUserEvent[];
    expect(events).toHaveLength(500);
    expect(mailer.send).not.toHaveBeenCalled();
  });
});

describe("startSystemMonitor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("runs immediately, repeats on the interval, and stops cleanly", async () => {
    const staleState = state({ status: "stale", since: NOW });
    const transition = vi.fn().mockResolvedValue(staleState);
    const { deps, repos } = makeDeps({
      listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
      transitionSystemAlertStatus: transition,
    });
    const monitor = startSystemMonitor({ ...deps, intervalMs: 5_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(repos.listWorkerHeartbeats).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(repos.listWorkerHeartbeats).toHaveBeenCalledTimes(2);

    monitor.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(repos.listWorkerHeartbeats).toHaveBeenCalledTimes(2);
    expect(transition).toHaveBeenCalledTimes(2);
  });

  it("does not overlap checks when the previous check is still running", async () => {
    let resolveFirst: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const list = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValue([]);
    const { deps } = makeDeps({ listWorkerHeartbeats: list });
    const monitor = startSystemMonitor({ ...deps, intervalMs: 5_000 });
    // let the initial tick reach the pending promise
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(list).toHaveBeenCalledTimes(1);

    resolveFirst([]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(list).toHaveBeenCalledTimes(2);
    monitor.stop();
  });

  it("survives a failing check and keeps the timer alive", async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValue([]);
    const { deps } = makeDeps({ listWorkerHeartbeats: list });
    const monitor = startSystemMonitor({ ...deps, intervalMs: 1_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(list).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(list).toHaveBeenCalledTimes(2);
    monitor.stop();
  });

  it("falls back to the 30s default interval for invalid values", async () => {
    const { deps, repos } = makeDeps();
    const monitor = startSystemMonitor({ ...deps, intervalMs: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(repos.listWorkerHeartbeats).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(repos.listWorkerHeartbeats).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(repos.listWorkerHeartbeats).toHaveBeenCalledTimes(2);
    monitor.stop();
  });
});
