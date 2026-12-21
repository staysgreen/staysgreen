import { describe, expect, it, vi } from "vitest";
import { signSession } from "./auth";
import { createApp } from "./app";
import type { Database } from "@staysgreen/db";
import type { Repos } from "./repositories";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const MONITOR_ID = "33333333-3333-3333-3333-333333333333";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const CHANNEL_ID = "99999999-9999-9999-9999-999999999999";
const OTHER_CHANNEL_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

function makeMonitor(overrides: Record<string, unknown> = {}) {
  return {
    id: MONITOR_ID,
    userId: USER_ID,
    workspaceId: WS_ID,
    name: "site",
    type: "http",
    target: "https://example.com",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 30,
    status: "up",
    failureThreshold: 1,
    minFailedRegions: 1,
    consecutiveFailures: 0,
    notifyEmail: null,
    slackWebhookUrl: null,
    telegramChatId: null,
    expiryReminderDays: null,
    ignoreTlsErrors: false,
    sslExpiresAt: null,
    domainExpiresAt: null,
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
    grpcService: null,
    grpcTls: false,
    whoisServer: null,
    smtpStartTls: false,
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    httpAssertions: null,
    snoozedUntil: null,
    snoozedAt: null,
    snoozedBy: null,
    snoozeReason: null,
    alertReminderMinutes: null,
    maxReminders: 3,
    escalationChannelId: null,
    lastCheckedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function fakeRepos(overrides: Partial<Repos> = {}): Repos {
  return {
    getMember: vi
      .fn()
      .mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "owner", createdAt: new Date() }),
    getWorkspace: vi
      .fn()
      .mockResolvedValue({ id: WS_ID, name: "Test workspace", createdAt: new Date() }),
    listWorkspacesForUser: vi
      .fn()
      .mockResolvedValue([
        { workspace: { id: WS_ID, name: "Test workspace", createdAt: new Date() }, role: "owner" },
      ]),
    getMonitor: vi.fn().mockResolvedValue(makeMonitor()),
    listMonitors: vi.fn().mockResolvedValue([makeMonitor()]),
    insertMonitor: vi
      .fn()
      .mockImplementation((_ws: string, _user: string, body: Record<string, unknown>) =>
        Promise.resolve(makeMonitor({ ...body })) as never,
      ),
    updateMonitor: vi
      .fn()
      .mockImplementation((_id: string, _ws: string, patch: Record<string, unknown>) =>
        Promise.resolve(makeMonitor({ ...patch })) as never,
      ),
    snoozeMonitor: vi
      .fn()
      .mockImplementation((id: string, _ws: string, values: Record<string, unknown>) =>
        Promise.resolve(makeMonitor({ id, ...values })) as never,
      ),
    unsnoozeMonitor: vi.fn().mockImplementation((id: string) =>
      Promise.resolve(
        makeMonitor({ id, snoozedUntil: null, snoozedAt: null, snoozedBy: null, snoozeReason: null }),
      ) as never,
    ),
    rescheduleOpenIncidentReminders: vi.fn().mockResolvedValue(0),
    listMaintenanceWindows: vi.fn().mockResolvedValue([]),
    ownsNotificationChannels: vi.fn().mockImplementation(async (_ws: string, ids: string[]) =>
      ids.every((id) => id === CHANNEL_ID),
    ),
    setMonitorNotificationChannels: vi.fn().mockResolvedValue(undefined),
    listMonitorNotificationChannelIds: vi.fn().mockResolvedValue([CHANNEL_ID]),
    listMonitorNotificationChannelMap: vi.fn().mockResolvedValue(new Map([[MONITOR_ID, [CHANNEL_ID]]])),
    insertAuditLog: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as Repos;
}

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;
const TOKEN = await signSession(USER_ID, JWT_SECRET);

function app(repos: Repos) {
  return createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
}

function authedHeaders() {
  return {
    authorization: `Bearer ${TOKEN}`,
    "x-workspace-id": WS_ID,
    "content-type": "application/json",
  };
}

// helper to switch the middleware role per test
function reposWithRole(role: string, overrides: Partial<Repos> = {}): Repos {
  return fakeRepos({
    getMember: vi
      .fn()
      .mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role, createdAt: new Date() }),
    ...overrides,
  });
}

describe("monitor snooze routes", () => {
  it("snoozes for a duration with a trimmed reason and audits the action", async () => {
    const repos = fakeRepos();
    const before = Date.now();
    const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}/snooze`, {
      method: "POST",
      headers: authedHeaders(),
      body: JSON.stringify({ durationMinutes: 60, reason: "  planned deploy  " }),
    });
    const after = Date.now();
    expect(res.status).toBe(200);
    expect(repos.snoozeMonitor).toHaveBeenCalledTimes(1);
    const [, , values] = (repos.snoozeMonitor as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(values.snoozedBy).toBe(USER_ID);
    expect(values.snoozeReason).toBe("planned deploy");
    expect(values.snoozedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(values.snoozedUntil.getTime() - values.snoozedAt.getTime()).toBe(60 * 60_000);
    expect(values.snoozedUntil.getTime()).toBeLessThanOrEqual(after + 60 * 60_000);
    const body = (await res.json()) as { snoozedUntil: string; snoozeReason: string; notificationChannelIds: string[] };
    expect(body.snoozeReason).toBe("planned deploy");
    expect(body.notificationChannelIds).toEqual([CHANNEL_ID]);
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "monitor.snoozed",
        targetType: "monitor",
        targetId: MONITOR_ID,
        metadata: expect.objectContaining({ durationMinutes: 60, reason: "planned deploy" }),
      }),
    );
  });

  it("treats a blank/absent reason as null", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}/snooze`, {
      method: "POST",
      headers: authedHeaders(),
      body: JSON.stringify({ durationMinutes: 15 }),
    });
    expect(res.status).toBe(200);
    const [, , values] = (repos.snoozeMonitor as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(values.snoozeReason).toBeNull();

    const blank = await app(repos).request(`/v1/monitors/${MONITOR_ID}/snooze`, {
      method: "POST",
      headers: authedHeaders(),
      body: JSON.stringify({ durationMinutes: 15, reason: "   " }),
    });
    expect(blank.status).toBe(200);
    const [, , values2] = (repos.snoozeMonitor as ReturnType<typeof vi.fn>).mock.calls[1]!;
    expect(values2.snoozeReason).toBeNull();
  });

  it("rejects durations outside 15m..30d and overlong reasons (400)", async () => {
    const repos = fakeRepos();
    for (const payload of [
      { durationMinutes: 14 },
      { durationMinutes: 43201 },
      { durationMinutes: 60.5 },
      { durationMinutes: "60" },
      { durationMinutes: 60, reason: "x".repeat(501) },
    ]) {
      const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}/snooze`, {
        method: "POST",
        headers: authedHeaders(),
        body: JSON.stringify(payload),
      });
      expect(res.status, JSON.stringify(payload)).toBe(400);
    }
    expect(repos.snoozeMonitor).not.toHaveBeenCalled();
  });

  it("accepts the exact bounds 15 and 43200", async () => {
    const repos = fakeRepos();
    for (const durationMinutes of [15, 43200]) {
      const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}/snooze`, {
        method: "POST",
        headers: authedHeaders(),
        body: JSON.stringify({ durationMinutes }),
      });
      expect(res.status).toBe(200);
    }
  });

  it("404s for a missing/foreign monitor and 403s viewers", async () => {
    const missing = await app(fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) })).request(
      `/v1/monitors/${MONITOR_ID}/snooze`,
      { method: "POST", headers: authedHeaders(), body: JSON.stringify({ durationMinutes: 60 }) },
    );
    expect(missing.status).toBe(404);

    const viewerRepos = reposWithRole("viewer");
    const forbidden = await app(viewerRepos).request(`/v1/monitors/${MONITOR_ID}/snooze`, {
      method: "POST",
      headers: authedHeaders(),
      body: JSON.stringify({ durationMinutes: 60 }),
    });
    expect(forbidden.status).toBe(403);
    expect(viewerRepos.snoozeMonitor).not.toHaveBeenCalled();
  });

  it("unsnoozes and records an audit event", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(
        makeMonitor({
          snoozedUntil: new Date("2026-06-02T00:00:00Z"),
          snoozedAt: new Date("2026-06-01T00:00:00Z"),
          snoozedBy: USER_ID,
          snoozeReason: "deploy",
        }),
      ),
    });
    const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}/snooze`, {
      method: "DELETE",
      headers: authedHeaders(),
    });
    expect(res.status).toBe(200);
    expect(repos.unsnoozeMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID);
    const body = (await res.json()) as { snoozedUntil: string | null; notificationChannelIds: string[] };
    expect(body.snoozedUntil).toBeNull();
    expect(body.notificationChannelIds).toEqual([CHANNEL_ID]);
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "monitor.unsnoozed", targetId: MONITOR_ID }),
    );
  });

  it("unsnooze 404s missing monitors and 403s viewers", async () => {
    const missing = await app(fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) })).request(
      `/v1/monitors/${MONITOR_ID}/snooze`,
      { method: "DELETE", headers: authedHeaders() },
    );
    expect(missing.status).toBe(404);

    const viewerRepos = reposWithRole("viewer");
    const forbidden = await app(viewerRepos).request(`/v1/monitors/${MONITOR_ID}/snooze`, {
      method: "DELETE",
      headers: authedHeaders(),
    });
    expect(forbidden.status).toBe(403);
    expect(viewerRepos.unsnoozeMonitor).not.toHaveBeenCalled();
  });
});

describe("monitor reminder + escalation policy", () => {
  it("creates a monitor with reminder policy and escalation channel", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request("/v1/monitors", {
      method: "POST",
      headers: authedHeaders(),
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        alertReminderMinutes: 15,
        maxReminders: 4,
        escalationChannelId: CHANNEL_ID,
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.ownsNotificationChannels).toHaveBeenCalledWith(WS_ID, [CHANNEL_ID]);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        alertReminderMinutes: 15,
        maxReminders: 4,
        escalationChannelId: CHANNEL_ID,
      }),
    );
  });

  it("rejects a non-owned escalation channel on create (403)", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request("/v1/monitors", {
      method: "POST",
      headers: authedHeaders(),
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        escalationChannelId: OTHER_CHANNEL_ID,
      }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("channel_not_owned");
    expect(repos.insertMonitor).not.toHaveBeenCalled();
  });

  it("updates reminder policy via PATCH and reschedules open incidents", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: authedHeaders(),
      body: JSON.stringify({
        alertReminderMinutes: 30,
        maxReminders: 2,
        escalationChannelId: CHANNEL_ID,
      }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      alertReminderMinutes: 30,
      maxReminders: 2,
      escalationChannelId: CHANNEL_ID,
    });
    expect(repos.rescheduleOpenIncidentReminders).toHaveBeenCalledWith(MONITOR_ID, {
      alertReminderMinutes: 30,
      maxReminders: 2,
    });
  });

  it("clears reminder policy (null) and reschedules", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: authedHeaders(),
      body: JSON.stringify({ alertReminderMinutes: null, escalationChannelId: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      alertReminderMinutes: null,
      escalationChannelId: null,
    });
    expect(repos.rescheduleOpenIncidentReminders).toHaveBeenCalledWith(MONITOR_ID, {
      alertReminderMinutes: null,
      maxReminders: 3,
    });
  });

  it("rejects out-of-range reminder fields and a non-owned escalation channel on PATCH", async () => {
    const repos = fakeRepos();
    for (const payload of [
      { alertReminderMinutes: 0 },
      { alertReminderMinutes: 1441 },
      { maxReminders: 0 },
      { maxReminders: 11 },
      { escalationChannelId: "not-a-guid" },
    ]) {
      const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}`, {
        method: "PATCH",
        headers: authedHeaders(),
        body: JSON.stringify(payload),
      });
      expect(res.status, JSON.stringify(payload)).toBe(400);
    }
    const forbidden = await app(repos).request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: authedHeaders(),
      body: JSON.stringify({ escalationChannelId: OTHER_CHANNEL_ID }),
    });
    expect(forbidden.status).toBe(403);
    expect(repos.updateMonitor).not.toHaveBeenCalled();
  });

  it("rejects non-owned escalation channels during import without aborting other rows", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request("/v1/monitors/import", {
      method: "POST",
      headers: authedHeaders(),
      body: JSON.stringify({
        monitors: [
          { name: "bad", type: "http", target: "https://example.com", escalationChannelId: OTHER_CHANNEL_ID },
          { name: "good", type: "http", target: "https://example.com", escalationChannelId: CHANNEL_ID },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { created: number; failed: Array<{ index: number; error: string }> };
    expect(body.created).toBe(1);
    expect(body.failed).toEqual([{ index: 0, error: "channel_not_owned" }]);
    expect(repos.insertMonitor).toHaveBeenCalledTimes(1);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ name: "good", escalationChannelId: CHANNEL_ID }),
    );
  });

  it("exports reminder policy fields but not workspace-scoped escalation id", async () => {
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([
        makeMonitor({
          alertReminderMinutes: 15,
          maxReminders: 4,
          escalationChannelId: CHANNEL_ID,
        }),
      ]),
    });
    const res = await app(repos).request("/v1/monitors/export", {
      method: "GET",
      headers: authedHeaders(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { monitors: Array<Record<string, unknown>> };
    expect(body.monitors[0]).toMatchObject({ alertReminderMinutes: 15, maxReminders: 4 });
    expect(body.monitors[0]).not.toHaveProperty("escalationChannelId");
  });

  it("includes reminder policy fields in monitor responses", async () => {
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([
        makeMonitor({
          alertReminderMinutes: 15,
          maxReminders: 4,
          escalationChannelId: CHANNEL_ID,
          snoozedUntil: new Date("2026-06-01T13:00:00Z"),
          snoozeReason: "deploy",
        }),
      ]),
    });
    const res = await app(repos).request("/v1/monitors", { headers: authedHeaders() });
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<Record<string, unknown>>;
    expect(list[0]).toMatchObject({
      alertReminderMinutes: 15,
      maxReminders: 4,
      escalationChannelId: CHANNEL_ID,
      snoozedUntil: "2026-06-01T13:00:00.000Z",
      snoozeReason: "deploy",
    });
  });
});
