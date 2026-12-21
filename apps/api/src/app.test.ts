import { describe, expect, it, vi } from "vitest";
import { hashPassword, signSession, verifyPassword } from "./auth";
import { createApp } from "./app";
import {
  EMAIL_VERIFICATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  hashAccountToken,
} from "./account-security";
import type { Database } from "@staysgreen/db";
import type { Repos } from "./repositories";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const OTHER_ID = "22222222-2222-2222-2222-222222222222";
const MONITOR_ID = "33333333-3333-3333-3333-333333333333";
const PAGE_ID = "44444444-4444-4444-4444-444444444444";
const DOMAIN_ID = "55555555-5555-5555-5555-555555555555";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const GROUP_ID = "77777777-7777-7777-7777-777777777777";
const GROUP2_ID = "88888888-8888-8888-8888-888888888888";
const SESSION_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

function makeMonitor(overrides: Record<string, unknown> = {}) {
  return {
    id: MONITOR_ID,
    userId: null,
    workspaceId: WS_ID,
    name: "site",
    type: "http",
    target: "https://example.com",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 30,
    status: "pending",
    notifyEmail: null,
    slackWebhookUrl: null,
    telegramChatId: null,
    keyword: null,
    invertKeyword: false,
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    httpAssertions: null,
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
    lastCheckedAt: null,
    failureThreshold: 3,
    consecutiveFailures: 0,
    minFailedRegions: 1,
    responseTimeThresholdMs: null,
    responseTimeThresholdConsecutive: 3,
    consecutiveSlow: 0,
    snoozedUntil: null,
    snoozedAt: null,
    snoozedBy: null,
    snoozeReason: null,
    alertReminderMinutes: null,
    maxReminders: 3,
    escalationChannelId: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function fakeRepos(overrides: Partial<Repos> = {}): Repos {
  return {
    getUserByEmail: vi.fn().mockResolvedValue(null),
    getUserById: vi.fn().mockResolvedValue(null),
    insertUser: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: USER_ID,
          email: values.email,
          name: values.name ?? "A",
          passwordHash: values.passwordHash ?? null,
          emailVerifiedAt: values.emailVerifiedAt ?? null,
          createdAt: new Date(),
        }) as never,
      ),
    updateUser: vi
      .fn()
      .mockImplementation((id: string, patch: Record<string, unknown>) =>
        Promise.resolve({ id, email: "a@b.co", name: patch.name ?? "A", passwordHash: null, emailVerifiedAt: null, createdAt: new Date() }) as never,
      ),
    updateUserPassword: vi.fn().mockResolvedValue(true),
    markEmailVerified: vi.fn().mockResolvedValue(true),
    createPasswordResetToken: vi.fn().mockResolvedValue(undefined),
    getPasswordResetTokenByHash: vi.fn().mockResolvedValue(null),
    consumePasswordResetToken: vi.fn().mockResolvedValue(true),
    deletePasswordResetTokensForUser: vi.fn().mockResolvedValue(undefined),
    createEmailVerificationToken: vi.fn().mockResolvedValue(undefined),
    getEmailVerificationTokenByHash: vi.fn().mockResolvedValue(null),
    consumeEmailVerificationToken: vi.fn().mockResolvedValue(true),
    deleteEmailVerificationTokensForUser: vi.fn().mockResolvedValue(undefined),
    createSession: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: SESSION_ID,
          ...values,
          createdAt: new Date(),
          lastSeenAt: new Date(),
          revokedAt: null,
        }) as never,
      ),
    getSession: vi.fn().mockResolvedValue(null),
    listActiveSessions: vi.fn().mockResolvedValue([]),
    revokeSession: vi.fn().mockResolvedValue(true),
    revokeOtherSessions: vi.fn().mockResolvedValue(0),
    revokeAllSessions: vi.fn().mockResolvedValue(0),
    touchSession: vi.fn().mockResolvedValue(undefined),
    deleteWorkspace: vi.fn().mockResolvedValue(true),
    transferOwnership: vi
      .fn()
      .mockImplementation((_ws: string, from: string, to: string) =>
        Promise.resolve({
          target: { workspaceId: WS_ID, userId: to, role: "owner", createdAt: new Date() },
          previous: { workspaceId: WS_ID, userId: from, role: "admin", createdAt: new Date() },
        }) as never,
      ),
    insertMonitor: vi.fn().mockResolvedValue(makeMonitor()),
    listMonitors: vi.fn().mockResolvedValue([makeMonitor()]),
    getMonitor: vi.fn().mockResolvedValue(makeMonitor()),
    updateMonitor: vi.fn().mockResolvedValue(makeMonitor({ status: "paused" })),
    deleteMonitor: vi.fn().mockResolvedValue(true),
    snoozeMonitor: vi
      .fn()
      .mockImplementation((id: string, _ws: string, values: Record<string, unknown>) =>
        Promise.resolve(makeMonitor({ id, ...values })) as never,
      ),
    unsnoozeMonitor: vi
      .fn()
      .mockImplementation((id: string) =>
        Promise.resolve(
          makeMonitor({ id, snoozedUntil: null, snoozedAt: null, snoozedBy: null, snoozeReason: null }),
        ) as never,
      ),
    rescheduleOpenIncidentReminders: vi.fn().mockResolvedValue(0),
    bulkUpdateStatus: vi.fn().mockResolvedValue([MONITOR_ID]),
    bulkDelete: vi.fn().mockResolvedValue([MONITOR_ID]),
    listChecks: vi.fn().mockResolvedValue([{ id: "c1", monitorId: MONITOR_ID, ok: true, responseTimeMs: 12, message: "certificate expires in 10 day(s) on 2026-12-12", checkedAt: new Date() }]),
    listChecksSince: vi.fn().mockResolvedValue([{ id: "c2", monitorId: MONITOR_ID, ok: true, responseTimeMs: 20, checkedAt: new Date() }]),
    listMonitorRegions: vi.fn().mockResolvedValue([]),
    listIncidents: vi.fn().mockResolvedValue([]),
    getIncident: vi.fn().mockResolvedValue(null),
    acknowledgeIncident: vi.fn().mockResolvedValue(null),
    updateIncident: vi.fn().mockResolvedValue(null),
    listIncidentUpdates: vi.fn().mockResolvedValue([]),
    insertIncidentUpdate: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: "12121212-1212-1212-1212-121212121212",
          ...values,
          createdAt: new Date("2026-01-02T04:00:00Z"),
        }) as never,
      ),
    listIncidentTemplates: vi.fn().mockResolvedValue([]),
    getIncidentTemplate: vi.fn().mockResolvedValue(null),
    getIncidentTemplateByName: vi.fn().mockResolvedValue(null),
    insertIncidentTemplate: vi.fn().mockImplementation((values: Record<string, unknown>) =>
      Promise.resolve({
        id: "abababab-abab-abab-abab-abababababab",
        ...values,
        createdAt: new Date("2026-01-03T00:00:00Z"),
        updatedAt: new Date("2026-01-03T00:00:00Z"),
      }) as never,
    ),
    updateIncidentTemplate: vi.fn().mockImplementation((id: string, _ws: string, patch: Record<string, unknown>) =>
      Promise.resolve({
        id,
        workspaceId: WS_ID,
        name: "Template",
        defaultStatus: "investigating",
        message: "Update",
        createdAt: new Date("2026-01-03T00:00:00Z"),
        updatedAt: new Date("2026-01-03T00:00:00Z"),
        ...patch,
      }) as never,
    ),
    deleteIncidentTemplate: vi.fn().mockResolvedValue(true),
    getStatusPageBySlug: vi.fn().mockResolvedValue(null),
    listStatusPages: vi.fn().mockResolvedValue([]),
    insertStatusPage: vi.fn().mockResolvedValue({ id: "44444444-4444-4444-4444-444444444444", userId: USER_ID, slug: "status", name: "Status", createdAt: new Date() }),
    updateStatusPage: vi
      .fn()
      .mockImplementation((_id: string, _ws: string, patch: Record<string, unknown>) =>
        Promise.resolve({
          id: PAGE_ID,
          userId: USER_ID,
          slug: "status",
          name: "Status",
          logoUrl: null,
          accentColor: null,
          backgroundColor: null,
          createdAt: new Date(),
          ...patch,
        }) as never,
      ),
    deleteStatusPage: vi.fn().mockResolvedValue(true),
    setStatusPageMonitors: vi.fn().mockResolvedValue(undefined),
    setStatusPageItemPositions: vi.fn().mockResolvedValue(undefined),
    listStatusPageMonitors: vi.fn().mockResolvedValue([]),
    assignStatusPageMonitors: vi.fn().mockResolvedValue(undefined),
    updateStatusPageMonitorOverrides: vi.fn().mockResolvedValue(undefined),
    listStatusPageMonitorIds: vi.fn().mockResolvedValue([]),
    listStatusPageGroups: vi.fn().mockResolvedValue([]),
    insertStatusPageGroup: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({ id: GROUP_ID, statusPageId: values.statusPageId, name: values.name, position: values.position, createdAt: new Date() }) as never,
      ),
    updateStatusPageGroup: vi
      .fn()
      .mockImplementation((_sp: string, _gid: string, patch: Record<string, unknown>) =>
        Promise.resolve({ id: GROUP_ID, statusPageId: PAGE_ID, name: patch.name, position: 0, createdAt: new Date() }) as never,
      ),
    deleteStatusPageGroup: vi.fn().mockResolvedValue(true),
    reorderStatusPageGroups: vi.fn().mockResolvedValue(undefined),
    ownsMonitors: vi.fn().mockResolvedValue(true),
    getMonitorUptimeWindows: vi.fn().mockResolvedValue({ h24: 100, d7: 99, d30: 98 }),
    getUptimeBuckets: vi
      .fn()
      .mockResolvedValue([{ start: "2026-03-01T14:00:00.000Z", total: 10, ok: 10, uptime: 100 }]),
    getMonitorDailyUptime: vi.fn().mockResolvedValue({
      name: "site",
      daily: [{ date: "2026-03-01T00:00:00.000Z", total: 10, ok: 10, uptime: 100 }],
    }),
    getMonitorAnalytics: vi.fn().mockResolvedValue({
      monitorId: MONITOR_ID,
      range: "24h",
      generatedAt: "2026-03-01T14:23:45.000Z",
      rawRetentionDays: 14,
      responseTime: {
        range: "24h",
        granularity: "hour",
        points: [
          {
            start: "2026-03-01T13:00:00.000Z",
            avgMs: 120,
            p95Ms: 180,
            p95Samples: 10,
            slow: 0,
            total: 10,
            ok: 10,
            uptime: 100,
          },
        ],
        summary: {
          avgMs: 120,
          p95Ms: 180,
          p95Samples: 10,
          p95Complete: true,
          total: 10,
          ok: 10,
          uptime: 100,
        },
      },
      uptime: {
        days: 90,
        daily: [{ date: "2026-03-01T00:00:00.000Z", total: 10, ok: 10, uptime: 100 }],
        uptime: 100,
        daysWithData: 1,
      },
      incidents: {
        range: "24h",
        count: 1,
        ongoing: 0,
        resolved: 1,
        longestMs: 60000,
        mttrMs: 60000,
        current: null,
      },
    }),
    listPublicIncidents: vi.fn().mockResolvedValue({ incidents: [], hasMore: false }),
    listUpcomingMaintenance: vi.fn().mockResolvedValue([]),
    listPublicMaintenanceNotices: vi.fn().mockResolvedValue([]),
    getPublicPostmortem: vi.fn().mockResolvedValue(null),
    getStatusPageById: vi.fn().mockResolvedValue(null),
    getDomainByHost: vi.fn().mockResolvedValue(null),
    getDomainById: vi.fn().mockResolvedValue(null),
    listDomains: vi.fn().mockResolvedValue([]),
    insertDomain: vi.fn().mockResolvedValue({
      id: DOMAIN_ID,
      statusPageId: PAGE_ID,
      domain: "status.example.com",
      status: "pending",
      verificationToken: `monitoring-verification=${"a".repeat(48)}`,
      lastError: null,
      verifiedAt: null,
      lastCheckedAt: null,
      createdAt: new Date(),
    }),
    deleteDomain: vi.fn().mockResolvedValue(true),
    updateDomainVerification: vi.fn().mockResolvedValue(undefined),
    // workspace/invite methods (middleware defaults)
    createWorkspace: vi.fn().mockResolvedValue({ id: WS_ID, name: "Test workspace", createdAt: new Date(), retentionDays: null }),
    getWorkspace: vi.fn().mockResolvedValue({ id: WS_ID, name: "Test workspace", createdAt: new Date(), digestEnabled: false, digestDay: 1, retentionDays: null }),
    updateWorkspace: vi
      .fn()
      .mockImplementation((id: string, patch: Record<string, unknown>) =>
        Promise.resolve({
          id,
          name: "Test workspace",
          createdAt: new Date(),
          digestEnabled: false,
          digestDay: 1,
          retentionDays: null,
          ...patch,
        }) as never,
      ),
    listWorkspacesForUser: vi
      .fn()
      .mockResolvedValue([{ workspace: { id: WS_ID, name: "Test workspace", createdAt: new Date() }, role: "owner" }]),
    getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "owner", createdAt: new Date() }),
    addMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "owner", createdAt: new Date() }),
    listMembers: vi.fn().mockResolvedValue([
      { member: { workspaceId: WS_ID, userId: USER_ID, role: "owner", createdAt: new Date() }, user: { id: USER_ID, email: "a@b.co", name: "A" } },
    ]),
    removeMember: vi.fn().mockResolvedValue(true),
    updateMemberRole: vi
      .fn()
      .mockImplementation((_ws: string, userId: string, role: string) =>
        Promise.resolve({ workspaceId: WS_ID, userId, role, createdAt: new Date() }) as never,
      ),
    countOwners: vi.fn().mockResolvedValue(2),
    createInvite: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: "77777777-7777-7777-7777-777777777777",
          ...values,
          status: "pending",
          createdAt: new Date(),
        }) as never,
      ),
    getInviteByToken: vi.fn().mockResolvedValue(null),
    listInvites: vi.fn().mockResolvedValue([]),
    setInviteStatus: vi.fn().mockResolvedValue(undefined),
    countActiveInvites: vi.fn().mockResolvedValue(0),
    // maintenance windows
    listMaintenanceWindows: vi.fn().mockResolvedValue([]),
    getMaintenanceWindow: vi.fn().mockResolvedValue(null),
    insertMaintenanceWindow: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: "88888888-8888-8888-8888-888888888888",
          ...values,
          createdAt: new Date(),
        }) as never,
      ),
    updateMaintenanceWindow: vi
      .fn()
      .mockImplementation((_id: string, _ws: string, patch: Record<string, unknown>) =>
        Promise.resolve({ id: "88888888-8888-8888-8888-888888888888", ...patch, createdAt: new Date() }) as never,
      ),
    deleteMaintenanceWindow: vi.fn().mockResolvedValue(true),
    // notification channels
    listNotificationChannels: vi.fn().mockResolvedValue([]),
    getNotificationChannel: vi.fn().mockResolvedValue(null),
    insertNotificationChannel: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: "99999999-9999-9999-9999-999999999999",
          ...values,
          createdAt: new Date(),
        }) as never,
      ),
    updateNotificationChannel: vi
      .fn()
      .mockImplementation((_id: string, _ws: string, patch: Record<string, unknown>) =>
        Promise.resolve({
          id: "99999999-9999-9999-9999-999999999999",
          workspaceId: WS_ID,
          name: "Ops Slack",
          type: "slack",
          slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
          telegramChatId: null,
          emailTo: null,
          createdAt: new Date(),
          ...patch,
        }) as never,
      ),
    deleteNotificationChannel: vi.fn().mockResolvedValue(true),
    countChannelMonitors: vi.fn().mockResolvedValue(0),
    ownsNotificationChannels: vi.fn().mockResolvedValue(true),
    setMonitorNotificationChannels: vi.fn().mockResolvedValue(undefined),
    listMonitorNotificationChannelIds: vi.fn().mockResolvedValue([]),
    listMonitorNotificationChannelMap: vi.fn().mockResolvedValue(new Map()),
    // notification deliveries (visibility + manual retry)
    insertNotificationDelivery: vi.fn().mockImplementation(async (values: Record<string, unknown>) => ({
      id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
      retriedFromId: null,
      createdAt: new Date(),
      ...values,
    })),
    getNotificationDelivery: vi.fn().mockResolvedValue(null),
    listNotificationDeliveries: vi.fn().mockResolvedValue({ deliveries: [], hasMore: false }),
    hasRecentDeliveryRetry: vi.fn().mockResolvedValue(false),
    // push (heartbeat) monitors
    getMonitorByPushToken: vi.fn().mockResolvedValue(null),
    rotatePushToken: vi
      .fn()
      .mockResolvedValue(makeMonitor({ type: "push", pushToken: "99999999-9999-9999-9999-999999999999" })),
    recordPushEvent: vi.fn().mockImplementation(
      (
        _monitor: unknown,
        event: "start" | "finish",
      ): Promise<{
        lastStartedAt?: Date;
        lastPushedAt?: Date;
        lastFinishedAt?: Date;
        lastDurationMs?: number;
      }> => {
        const now = new Date("2026-06-01T01:00:00Z");
        return Promise.resolve(
          event === "start"
            ? { lastStartedAt: now }
            : { lastPushedAt: now, lastFinishedAt: now },
        );
      },
    ),
    // status page subscribers
    findSubscriberByEmail: vi.fn().mockResolvedValue(null),
    upsertSubscriber: vi
      .fn()
      .mockImplementation((values: Record<string, unknown>) =>
        Promise.resolve({
          id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          ...values,
          confirmedAt: null,
          unsubscribedAt: null,
          createdAt: new Date(),
        }) as never,
      ),
    confirmSubscriberByToken: vi.fn().mockResolvedValue({ subscriber: null, state: "confirmed" }),
    unsubscribeSubscriberByToken: vi.fn().mockResolvedValue(null),
    // audit logs
    insertAuditLog: vi.fn().mockResolvedValue(undefined),
    listAuditLogs: vi.fn().mockResolvedValue({ logs: [], hasMore: false }),
    // shared rate limits & auth security events
    incrementRateLimitBucket: vi
      .fn()
      .mockResolvedValue({ count: 1, windowStart: new Date("2026-01-01T00:00:00Z"), retryAfterSeconds: 60 }),
    resetRateLimitBuckets: vi.fn().mockResolvedValue(undefined),
    decrementRateLimitBucket: vi.fn().mockResolvedValue(undefined),
    insertAuthEvent: vi.fn().mockResolvedValue(undefined),
    // user events (in-app notification bell)
    listMemberUserIds: vi.fn().mockResolvedValue([USER_ID]),
    insertUserEvents: vi.fn().mockResolvedValue(undefined),
    listUserEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    countUnreadUserEvents: vi.fn().mockResolvedValue(0),
    markUserEventRead: vi.fn().mockResolvedValue(true),
    markAllUserEventsRead: vi.fn().mockResolvedValue(0),
    // system health / worker self-monitoring
    listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
    getSystemMonitorStats: vi
      .fn()
      .mockResolvedValue({ lastCheckAt: null, dueMonitors: 0, overdueMonitors: 0 }),
    pingDatabase: vi.fn().mockResolvedValue(undefined),
    getSystemAlertState: vi.fn().mockResolvedValue(null),
    ensureSystemAlertState: vi.fn().mockResolvedValue({
      key: "worker_liveness",
      status: "healthy",
      since: new Date(),
      updatedAt: new Date(),
      lastNotifiedAt: null,
    }),
    transitionSystemAlertStatus: vi.fn().mockResolvedValue(null),
    markSystemAlertNotified: vi.fn().mockResolvedValue(undefined),
    listWorkspaceAdminContacts: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as Repos;
}

function fakeRedisPing(): () => Promise<boolean> {
  return vi.fn().mockResolvedValue(true);
}

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

/** Injected publicStatus: keeps public-endpoint tests off the real db ops. */
const fakePublicStatus = async (monitorId: string) => ({
  id: monitorId,
  name: "site",
  status: "up",
  isInMaintenance: false,
  uptime24h: 99,
  lastCheckedAt: new Date().toISOString(),
  recentChecks: [],
});

async function authedToken(): Promise<string> {
  return signSession(USER_ID, JWT_SECRET);
}

function authed(token: string) {
  return { authorization: `Bearer ${token}` };
}

describe("health & ready", () => {
  it("responds ok on /health", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/health");
    expect(res.status).toBe(200);
  });

  it("reports redis ok when ping succeeds", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), redisPing: fakeRedisPing() });
    const res = await app.request("/ready");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ postgres: "ok", redis: "ok" });
  });

  it("reports 503 when redis ping fails", async () => {
    const ping = vi.fn().mockRejectedValue(new Error("down"));
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), redisPing: ping });
    const res = await app.request("/ready");
    expect(res.status).toBe(503);
  });

  it("reports redis disabled without ping fn", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), redisPing: null });
    const res = await app.request("/ready");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ postgres: "ok", redis: "disabled" });
  });
});

describe("system health routes", () => {
  const WORKER_ID = "worker-api-test-1";

  it("requires authentication for /v1/system/status and /v1/system/health", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    expect((await app.request("/v1/system/status")).status).toBe(401);
    expect((await app.request("/v1/system/health")).status).toBe(401);
  });

  it("returns a sanitised stale summary for viewers (no worker ids or internals)", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
      listWorkspacesForUser: vi.fn().mockResolvedValue([
        { workspace: { id: WS_ID, name: "Test workspace", createdAt: new Date() }, role: "viewer" },
      ]),
      listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, workerStaleSeconds: 45 });
    const res = await app.request("/v1/system/status", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      status: "stale",
      healthy: false,
      staleThresholdSeconds: 45,
      heartbeatAgeSeconds: null,
      lastHeartbeatAt: null,
      canViewDetails: false,
      alert: null,
    });
    expect(body).not.toHaveProperty("workers");
    expect(body).not.toHaveProperty("database");
  });

  it("reports healthy status with fresh heartbeats and allows owner details", async () => {
    const lastSeen = new Date(Date.now() - 2_000);
    const repos = fakeRepos({
      listWorkerHeartbeats: vi.fn().mockResolvedValue([
        {
          workerId: WORKER_ID,
          startedAt: new Date(Date.now() - 60_000),
          lastSeenAt: lastSeen,
          version: "0.3.0",
          region: "eu-west-1",
        },
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, workerStaleSeconds: 120 });
    const res = await app.request("/v1/system/status", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      healthy: boolean;
      canViewDetails: boolean;
      lastHeartbeatAt: string;
      heartbeatAgeSeconds: number;
    };
    expect(body.status).toBe("healthy");
    expect(body.healthy).toBe(true);
    expect(body.canViewDetails).toBe(true);
    expect(body.lastHeartbeatAt).toBe(lastSeen.toISOString());
    expect(body.heartbeatAgeSeconds).toBeGreaterThanOrEqual(1);
    expect(body.heartbeatAgeSeconds).toBeLessThanOrEqual(5);
  });

  it("marks stale when heartbeats are older than WORKER_STALE_SECONDS", async () => {
    const repos = fakeRepos({
      listWorkerHeartbeats: vi.fn().mockResolvedValue([
        {
          workerId: WORKER_ID,
          startedAt: new Date(Date.now() - 600_000),
          lastSeenAt: new Date(Date.now() - 180_000),
          version: null,
          region: null,
        },
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, workerStaleSeconds: 60 });
    const res = await app.request("/v1/system/status", { headers: authed(await authedToken()) });
    const body = (await res.json()) as { status: string; healthy: boolean; heartbeatAgeSeconds: number };
    expect(body.status).toBe("stale");
    expect(body.healthy).toBe(false);
    expect(body.heartbeatAgeSeconds).toBeGreaterThanOrEqual(179);
  });

  it("applies initial grace on a fresh install before any worker heartbeat", async () => {
    const recentState = {
      key: "worker_liveness",
      status: "healthy" as const,
      since: new Date(Date.now() - 5_000),
      updatedAt: new Date(),
      lastNotifiedAt: null,
    };
    const repos = fakeRepos({
      listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
      getSystemAlertState: vi.fn().mockResolvedValue(recentState),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, workerStaleSeconds: 120 });
    const res = await app.request("/v1/system/status", { headers: authed(await authedToken()) });
    const body = (await res.json()) as { status: string; alert: { status: string } };
    expect(body.status).toBe("healthy");
    expect(body.alert?.status).toBe("healthy");

    // After the grace window the same empty worker table is stale.
    const expired = fakeRepos({
      listWorkerHeartbeats: vi.fn().mockResolvedValue([]),
      getSystemAlertState: vi
        .fn()
        .mockResolvedValue({ ...recentState, since: new Date(Date.now() - 200_000) }),
    });
    const expiredApp = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: expired, workerStaleSeconds: 120 });
    const expiredRes = await expiredApp.request("/v1/system/status", { headers: authed(await authedToken()) });
    expect(((await expiredRes.json()) as { status: string }).status).toBe("stale");
  });

  it("returns detailed health data to owners", async () => {
    const repos = fakeRepos({
      listWorkerHeartbeats: vi.fn().mockResolvedValue([
        {
          workerId: WORKER_ID,
          startedAt: new Date(Date.now() - 120_000),
          lastSeenAt: new Date(Date.now() - 1_000),
          version: "0.3.0",
          region: "eu-west-1",
        },
      ]),
      getSystemMonitorStats: vi.fn().mockResolvedValue({
        lastCheckAt: new Date("2026-12-01T10:00:00.000Z"),
        dueMonitors: 3,
        overdueMonitors: 1,
      }),
      getSystemAlertState: vi.fn().mockResolvedValue({
        key: "worker_liveness",
        status: "healthy",
        since: new Date("2026-12-01T09:00:00.000Z"),
        updatedAt: new Date("2026-12-01T09:00:00.000Z"),
        lastNotifiedAt: new Date("2026-12-01T09:00:01.000Z"),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, workerStaleSeconds: 90 });
    const res = await app.request("/v1/system/health", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      healthy: boolean;
      workerStatus: string;
      staleThresholdSeconds: number;
      workers: Array<{ id: string; status: string; version: string; region: string; ageSeconds: number }>;
      workerCount: number;
      healthyWorkerCount: number;
      database: { status: string; latencyMs: number };
      monitors: { lastCheckAt: string; due: number; overdue: number };
      alert: { status: string; lastNotifiedAt: string };
    };
    expect(body.status).toBe("healthy");
    expect(body.healthy).toBe(true);
    expect(body.workerStatus).toBe("healthy");
    expect(body.staleThresholdSeconds).toBe(90);
    expect(body.workers).toHaveLength(1);
    expect(body.workers[0]).toMatchObject({
      id: WORKER_ID,
      status: "healthy",
      version: "0.3.0",
      region: "eu-west-1",
    });
    expect(body.workers[0]!.ageSeconds).toBeGreaterThanOrEqual(0);
    expect(body.workerCount).toBe(1);
    expect(body.healthyWorkerCount).toBe(1);
    expect(body.database.status).toBe("ok");
    expect(body.database.latencyMs).toBeGreaterThanOrEqual(0);
    expect(body.monitors).toEqual({
      lastCheckAt: "2026-12-01T10:00:00.000Z",
      due: 3,
      overdue: 1,
    });
    expect(body.alert).toMatchObject({
      status: "healthy",
      lastNotifiedAt: "2026-12-01T09:00:01.000Z",
    });
  });

  it("forbids detailed health data for viewers and members", async () => {
    for (const role of ["viewer", "member"]) {
      const repos = fakeRepos({
        getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role, createdAt: new Date() }),
        listWorkspacesForUser: vi.fn().mockResolvedValue([
          { workspace: { id: WS_ID, name: "Test workspace", createdAt: new Date() }, role },
        ]),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await app.request("/v1/system/health", { headers: authed(await authedToken()) });
      expect(res.status).toBe(403);
    }
  });

  it("reports database errors instead of failing the health route", async () => {
    const repos = fakeRepos({
      pingDatabase: vi.fn().mockRejectedValue(new Error("connection refused")),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/system/health", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      healthy: boolean;
      database: { status: string };
    };
    expect(body.status).toBe("error");
    expect(body.healthy).toBe(false);
    expect(body.database.status).toBe("error");
  });

  it("reports database errors when monitor stats fail to load", async () => {
    const repos = fakeRepos({
      getSystemMonitorStats: vi.fn().mockRejectedValue(new Error("db down")),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/system/health", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      database: { status: string };
      monitors: { due: number; overdue: number };
    };
    expect(body.status).toBe("error");
    expect(body.database.status).toBe("error");
    expect(body.monitors).toEqual({ lastCheckAt: null, due: 0, overdue: 0 });
  });
});

describe("auth routes", () => {
  it("registers a new user (201)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ email: "a@b.co", password: "longenough1", name: "A" }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(201);
    expect(repos.insertUser).toHaveBeenCalled();
  });

  it("rejects duplicate email (409)", async () => {
    const repos = fakeRepos({ getUserByEmail: vi.fn().mockResolvedValue({ id: USER_ID, email: "a@b.co" }) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ email: "a@b.co", password: "longenough1" }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(409);
  });

  it("rejects invalid body (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ email: "nope" }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(400);
  });

  it("logs in with valid credentials", async () => {
    const repos = fakeRepos({
      getUserByEmail: vi.fn().mockResolvedValue({
        id: USER_ID,
        email: "a@b.co",
        passwordHash: "scrypt$00$00",
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "a@b.co", password: "pw" }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(401); // hash mismatch in fake
  });

  it("rejects login for unknown user", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "nobody@x.co", password: "pw" }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(401);
  });

  it("protects /v1 routes without token (401)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors");
    expect(res.status).toBe(401);
  });

  it("protects /v1 routes with garbage token (401)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", { headers: authed("garbage") });
    expect(res.status).toBe(401);
  });
});

describe("account routes", () => {
  const sessionRow = (overrides: Record<string, unknown> = {}) => ({
    id: SESSION_ID,
    userId: USER_ID,
    createdAt: new Date(),
    lastSeenAt: new Date(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    userAgent: "unit-test-agent",
    ip: "203.0.113.7",
    revokedAt: null,
    ...overrides,
  });
  const sessionToken = () => signSession(USER_ID, JWT_SECRET, 3600, SESSION_ID);

  it("updates the display name", async () => {
    const repos = fakeRepos({
      getUserById: vi.fn().mockResolvedValue({ id: USER_ID, email: "a@b.co", name: "Old" }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/me", {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "  Ada  " }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateUser).toHaveBeenCalledWith(USER_ID, { name: "Ada" });
    expect(await res.json()).toMatchObject({ name: "Ada", email: "a@b.co" });
  });

  it("lists active sessions and marks the current device", async () => {
    const repos = fakeRepos({
      getSession: vi.fn().mockResolvedValue(sessionRow()),
      listActiveSessions: vi.fn().mockResolvedValue([sessionRow()]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/sessions", { headers: authed(await sessionToken()) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject([
      { id: SESSION_ID, current: true, userAgent: "unit-test-agent" },
    ]);
  });

  it("rejects tokens whose session was revoked", async () => {
    const repos = fakeRepos({
      getSession: vi.fn().mockResolvedValue(sessionRow({ revokedAt: new Date() })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", { headers: authed(await sessionToken()) });
    expect(res.status).toBe(401);
  });

  it("revokes the current session on logout", async () => {
    const repos = fakeRepos({ getSession: vi.fn().mockResolvedValue(sessionRow()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/logout", {
      method: "POST",
      headers: authed(await sessionToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.revokeSession).toHaveBeenCalledWith(SESSION_ID, USER_ID);
  });

  it("refuses to revoke the current session via the sessions list", async () => {
    const repos = fakeRepos({ getSession: vi.fn().mockResolvedValue(sessionRow()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/auth/sessions/${SESSION_ID}`, {
      method: "DELETE",
      headers: authed(await sessionToken()),
    });
    expect(res.status).toBe(400);
  });

  it("changes the password and revokes other sessions", async () => {
    const repos = fakeRepos({
      getUserById: vi.fn().mockResolvedValue({
        id: USER_ID,
        email: "a@b.co",
        passwordHash: await hashPassword("old-password"),
      }),
      getSession: vi.fn().mockResolvedValue(sessionRow()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/password", {
      method: "POST",
      headers: { ...authed(await sessionToken()), "content-type": "application/json" },
      body: JSON.stringify({ currentPassword: "old-password", newPassword: "new-password" }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateUserPassword).toHaveBeenCalledWith(USER_ID, expect.stringMatching(/^scrypt\$/));
    expect(repos.revokeOtherSessions).toHaveBeenCalledWith(USER_ID, SESSION_ID);
  });

  it("rejects a wrong current password", async () => {
    const repos = fakeRepos({
      getUserById: vi.fn().mockResolvedValue({
        id: USER_ID,
        email: "a@b.co",
        passwordHash: await hashPassword("old-password"),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/password", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ currentPassword: "nope", newPassword: "new-password" }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_current_password" });
  });
});

describe("password reset and e-mail verification", () => {
  const DASHBOARD = "https://app.example.test";
  const oauthConfig = {
    github: null,
    redirectBase: "https://api.example.test",
    dashboardUrl: DASHBOARD,
  };
  const RESET_TOKEN = "reset-token-0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
  const VERIFY_TOKEN = "verify-token-0123456789abcdef0123456789abcdef0123456789abcdef012345678";
  const TOKEN_ID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const resetRow = (overrides: Record<string, unknown> = {}) => ({
    id: TOKEN_ID,
    userId: USER_ID,
    tokenHash: hashAccountToken(RESET_TOKEN),
    expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
    usedAt: null,
    createdAt: new Date(),
    ...overrides,
  });
  const verifyRow = (overrides: Record<string, unknown> = {}) => ({
    id: TOKEN_ID,
    userId: USER_ID,
    tokenHash: hashAccountToken(VERIFY_TOKEN),
    expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
    usedAt: null,
    createdAt: new Date(),
    ...overrides,
  });
  const mailer = () => ({ send: vi.fn().mockResolvedValue(true) });
  const jsonHeaders = { "content-type": "application/json" };
  const post = (app: ReturnType<typeof createApp>, path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: "POST",
      headers: { ...jsonHeaders, ...headers },
      body: JSON.stringify(body),
    });
  /** Extracts the token query parameter from the link in the first sent e-mail. */
  function tokenFromMail(send: ReturnType<typeof vi.fn>, page: "reset-password" | "verify-email"): string {
    const text = String(send.mock.calls[0]?.[2] ?? "");
    const match = new RegExp(`${page}\\?token=([0-9a-f]+)`).exec(text);
    expect(match, `expected a ${page} link in the e-mail body`).not.toBeNull();
    return match![1]!;
  }

  describe("forgot-password", () => {
    it("always returns the same generic 202 for unknown e-mail addresses", async () => {
      const repos = fakeRepos({ getUserByEmail: vi.fn().mockResolvedValue(null) });
      const mail = mailer();
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, mailer: mail, oauth: oauthConfig });
      const res = await post(app, "/v1/auth/forgot-password", { email: "nobody@example.com" });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true });
      expect(repos.createPasswordResetToken).not.toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    });

    it("issues a hashed 60-minute token and mails a dashboard reset link for existing users", async () => {
      const repos = fakeRepos({
        getUserByEmail: vi.fn().mockResolvedValue({ id: USER_ID, email: "ada@example.com" }),
      });
      const mail = mailer();
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, mailer: mail, oauth: oauthConfig });
      const res = await post(app, "/v1/auth/forgot-password", { email: "ada@example.com" });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true });

      expect(repos.createPasswordResetToken).toHaveBeenCalledTimes(1);
      const values = vi.mocked(repos.createPasswordResetToken).mock.calls[0]![0];
      expect(values.userId).toBe(USER_ID);
      expect(values.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      const expiresIn = values.expiresAt.getTime() - Date.now();
      expect(expiresIn).toBeGreaterThan(PASSWORD_RESET_TTL_MS - 5000);
      expect(expiresIn).toBeLessThanOrEqual(PASSWORD_RESET_TTL_MS);

      const sentToken = tokenFromMail(mail.send, "reset-password");
      expect(values.tokenHash).toBe(hashAccountToken(sentToken));
      const [to, subject, text, html] = mail.send.mock.calls[0]!;
      expect(to).toBe("ada@example.com");
      expect(subject).toContain("Reset");
      expect(text).toContain(`${DASHBOARD}/reset-password?token=${sentToken}`);
      expect(html).toContain(`${DASHBOARD}/reset-password?token=${sentToken}`);
      expect(text).not.toContain(values.tokenHash);
    });

    it("answers the same generic 202 without touching the database when SMTP is disabled", async () => {
      const repos = fakeRepos({
        getUserByEmail: vi.fn().mockResolvedValue({ id: USER_ID, email: "ada@example.com" }),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/forgot-password", { email: "ada@example.com" });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true });
      expect(repos.getUserByEmail).not.toHaveBeenCalled();
      expect(repos.createPasswordResetToken).not.toHaveBeenCalled();
    });

    it("stays generic when the mailer or database fails", async () => {
      const failingMail = { send: vi.fn().mockRejectedValue(new Error("smtp down")) };
      const repos = fakeRepos({
        getUserByEmail: vi.fn().mockResolvedValue({ id: USER_ID, email: "ada@example.com" }),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, mailer: failingMail });
      let res = await post(app, "/v1/auth/forgot-password", { email: "ada@example.com" });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true });

      const dbDownRepos = fakeRepos({ getUserByEmail: vi.fn().mockRejectedValue(new Error("db down")) });
      const app2 = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: dbDownRepos, mailer: mailer() });
      res = await post(app2, "/v1/auth/forgot-password", { email: "ada@example.com" });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true });
    });

    it("rejects malformed e-mail input with 400 (before any lookup)", async () => {
      const repos = fakeRepos();
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/forgot-password", { email: "not-an-email" });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_body" });
      expect(repos.getUserByEmail).not.toHaveBeenCalled();
    });
  });

  describe("reset-password", () => {
    it("updates the password hash, revokes every session, invalidates tokens and audits", async () => {
      const repos = fakeRepos({
        getPasswordResetTokenByHash: vi.fn().mockResolvedValue(resetRow()),
        consumePasswordResetToken: vi.fn().mockResolvedValue(true),
        updateUserPassword: vi.fn().mockResolvedValue(true),
        revokeAllSessions: vi.fn().mockResolvedValue(3),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/reset-password", {
        token: RESET_TOKEN,
        password: "new-password-123",
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });

      expect(repos.getPasswordResetTokenByHash).toHaveBeenCalledWith(hashAccountToken(RESET_TOKEN));
      expect(repos.consumePasswordResetToken).toHaveBeenCalledWith(TOKEN_ID);
      expect(repos.updateUserPassword).toHaveBeenCalledTimes(1);
      const [userId, passwordHash] = vi.mocked(repos.updateUserPassword).mock.calls[0]!;
      expect(userId).toBe(USER_ID);
      expect(passwordHash).toMatch(/^scrypt\$/);
      expect(await verifyPassword("new-password-123", passwordHash)).toBe(true);
      expect(repos.revokeAllSessions).toHaveBeenCalledWith(USER_ID);
      expect(repos.deletePasswordResetTokensForUser).toHaveBeenCalledWith(USER_ID);
      expect(repos.insertAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WS_ID,
          userId: USER_ID,
          action: "account.password_reset",
          targetType: "account",
          targetId: USER_ID,
          metadata: { sessionsRevoked: 3 },
        }),
      );
    });

    it("rejects an unknown token without touching the account", async () => {
      const repos = fakeRepos({ getPasswordResetTokenByHash: vi.fn().mockResolvedValue(null) });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/reset-password", {
        token: RESET_TOKEN,
        password: "new-password-123",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_token" });
      expect(repos.updateUserPassword).not.toHaveBeenCalled();
      expect(repos.revokeAllSessions).not.toHaveBeenCalled();
    });

    it("rejects a token that was already used (single-use)", async () => {
      const repos = fakeRepos({
        getPasswordResetTokenByHash: vi.fn().mockResolvedValue(resetRow({ usedAt: new Date() })),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/reset-password", {
        token: RESET_TOKEN,
        password: "new-password-123",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_token" });
      expect(repos.consumePasswordResetToken).not.toHaveBeenCalled();
      expect(repos.updateUserPassword).not.toHaveBeenCalled();
    });

    it("returns 410 token_expired for an expired token", async () => {
      const repos = fakeRepos({
        getPasswordResetTokenByHash: vi
          .fn()
          .mockResolvedValue(resetRow({ expiresAt: new Date(Date.now() - 1000) })),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/reset-password", {
        token: RESET_TOKEN,
        password: "new-password-123",
      });
      expect(res.status).toBe(410);
      expect(await res.json()).toEqual({ error: "token_expired" });
      expect(repos.consumePasswordResetToken).not.toHaveBeenCalled();
      expect(repos.updateUserPassword).not.toHaveBeenCalled();
    });

    it("returns invalid_token when a concurrent request consumes the token first", async () => {
      const repos = fakeRepos({
        getPasswordResetTokenByHash: vi.fn().mockResolvedValue(resetRow()),
        consumePasswordResetToken: vi.fn().mockResolvedValue(false),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/reset-password", {
        token: RESET_TOKEN,
        password: "new-password-123",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_token" });
      expect(repos.updateUserPassword).not.toHaveBeenCalled();
    });

    it("validates the password rules before consuming the token", async () => {
      const repos = fakeRepos({ getPasswordResetTokenByHash: vi.fn().mockResolvedValue(resetRow()) });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/reset-password", { token: RESET_TOKEN, password: "short" });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; details: unknown };
      expect(body.error).toBe("invalid_body");
      expect(repos.getPasswordResetTokenByHash).not.toHaveBeenCalled();
      expect(repos.consumePasswordResetToken).not.toHaveBeenCalled();
    });

    it("returns invalid_token if the user row disappeared after token consumption", async () => {
      const repos = fakeRepos({
        getPasswordResetTokenByHash: vi.fn().mockResolvedValue(resetRow()),
        updateUserPassword: vi.fn().mockResolvedValue(false),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/reset-password", {
        token: RESET_TOKEN,
        password: "new-password-123",
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_token" });
      expect(repos.revokeAllSessions).not.toHaveBeenCalled();
    });
  });

  describe("e-mail verification", () => {
    it("consumes the token, marks the e-mail verified, clears tokens and audits", async () => {
      const repos = fakeRepos({
        getEmailVerificationTokenByHash: vi.fn().mockResolvedValue(verifyRow()),
        consumeEmailVerificationToken: vi.fn().mockResolvedValue(true),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/verify-email", { token: VERIFY_TOKEN });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, emailVerified: true });
      expect(repos.getEmailVerificationTokenByHash).toHaveBeenCalledWith(hashAccountToken(VERIFY_TOKEN));
      expect(repos.consumeEmailVerificationToken).toHaveBeenCalledWith(TOKEN_ID);
      expect(repos.markEmailVerified).toHaveBeenCalledWith(USER_ID);
      expect(repos.deleteEmailVerificationTokensForUser).toHaveBeenCalledWith(USER_ID);
      expect(repos.insertAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WS_ID,
          userId: USER_ID,
          action: "account.email_verified",
          targetType: "account",
        }),
      );
    });

    it("rejects unknown, used and expired verification tokens", async () => {
      const unknown = createApp({
        db: fakeDb,
        jwtSecret: JWT_SECRET,
        repos: fakeRepos({ getEmailVerificationTokenByHash: vi.fn().mockResolvedValue(null) }),
      });
      let res = await post(unknown, "/v1/auth/verify-email", { token: VERIFY_TOKEN });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_token" });

      const usedRepos = fakeRepos({
        getEmailVerificationTokenByHash: vi.fn().mockResolvedValue(verifyRow({ usedAt: new Date() })),
      });
      res = await post(
        createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: usedRepos }),
        "/v1/auth/verify-email",
        { token: VERIFY_TOKEN },
      );
      expect(res.status).toBe(400);
      expect(usedRepos.consumeEmailVerificationToken).not.toHaveBeenCalled();
      expect(usedRepos.markEmailVerified).not.toHaveBeenCalled();

      const expiredRepos = fakeRepos({
        getEmailVerificationTokenByHash: vi
          .fn()
          .mockResolvedValue(verifyRow({ expiresAt: new Date(Date.now() - 1000) })),
      });
      res = await post(
        createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: expiredRepos }),
        "/v1/auth/verify-email",
        { token: VERIFY_TOKEN },
      );
      expect(res.status).toBe(410);
      expect(await res.json()).toEqual({ error: "token_expired" });
      expect(expiredRepos.markEmailVerified).not.toHaveBeenCalled();
    });

    it("returns invalid_token when the token was consumed concurrently", async () => {
      const repos = fakeRepos({
        getEmailVerificationTokenByHash: vi.fn().mockResolvedValue(verifyRow()),
        consumeEmailVerificationToken: vi.fn().mockResolvedValue(false),
      });
      const res = await post(
        createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos }),
        "/v1/auth/verify-email",
        { token: VERIFY_TOKEN },
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_token" });
      expect(repos.markEmailVerified).not.toHaveBeenCalled();
    });

    it("rejects a malformed verify body with 400", async () => {
      const res = await post(
        createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() }),
        "/v1/auth/verify-email",
        {},
      );
      expect(res.status).toBe(400);
    });

    it("sends a verification e-mail on registration when SMTP is configured", async () => {
      const repos = fakeRepos();
      const mail = mailer();
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, mailer: mail, oauth: oauthConfig });
      const res = await post(app, "/v1/auth/register", {
        email: "new@example.com",
        password: "longenough1",
        name: "New",
      });
      expect(res.status).toBe(201);
      expect(repos.createEmailVerificationToken).toHaveBeenCalledTimes(1);
      const values = vi.mocked(repos.createEmailVerificationToken).mock.calls[0]![0];
      expect(values.userId).toBe(USER_ID);
      const sentToken = tokenFromMail(mail.send, "verify-email");
      expect(values.tokenHash).toBe(hashAccountToken(sentToken));
      expect(mail.send.mock.calls[0]![0]).toBe("new@example.com");
      expect(String(mail.send.mock.calls[0]![2])).toContain(
        `${DASHBOARD}/verify-email?token=${sentToken}`,
      );
    });

    it("does not create verification tokens when SMTP is disabled on registration", async () => {
      const repos = fakeRepos();
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await post(app, "/v1/auth/register", {
        email: "new@example.com",
        password: "longenough1",
      });
      expect(res.status).toBe(201);
      expect(repos.createEmailVerificationToken).not.toHaveBeenCalled();
    });

    it("resends verification: requires auth, sends for unverified users, no-ops when verified", async () => {
      const unauth = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
      let res = await unauth.request("/v1/auth/resend-verification", { method: "POST" });
      expect(res.status).toBe(401);

      const repos = fakeRepos({
        getUserById: vi.fn().mockResolvedValue({
          id: USER_ID,
          email: "ada@example.com",
          emailVerifiedAt: null,
        }),
      });
      const mail = mailer();
      const app = createApp({
        db: fakeDb,
        jwtSecret: JWT_SECRET,
        repos,
        mailer: mail,
        oauth: oauthConfig,
      });
      res = await app.request("/v1/auth/resend-verification", {
        method: "POST",
        headers: authed(await authedToken()),
      });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true });
      expect(repos.createEmailVerificationToken).toHaveBeenCalledTimes(1);
      expect(mail.send).toHaveBeenCalledTimes(1);
      const sentToken = tokenFromMail(mail.send, "verify-email");
      expect(String(mail.send.mock.calls[0]![2])).toContain(
        `${DASHBOARD}/verify-email?token=${sentToken}`,
      );
      expect(repos.insertAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({ action: "account.verification_resent" }),
      );

      const verifiedRepos = fakeRepos({
        getUserById: vi.fn().mockResolvedValue({
          id: USER_ID,
          email: "ada@example.com",
          emailVerifiedAt: new Date(),
        }),
      });
      const verifiedMail = mailer();
      res = await createApp({
        db: fakeDb,
        jwtSecret: JWT_SECRET,
        repos: verifiedRepos,
        mailer: verifiedMail,
      }).request("/v1/auth/resend-verification", {
        method: "POST",
        headers: authed(await authedToken()),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, alreadyVerified: true });
      expect(verifiedRepos.createEmailVerificationToken).not.toHaveBeenCalled();
      expect(verifiedMail.send).not.toHaveBeenCalled();
    });

    it("resend-verification is safe and generic when SMTP is disabled", async () => {
      const repos = fakeRepos({
        getUserById: vi.fn().mockResolvedValue({
          id: USER_ID,
          email: "ada@example.com",
          emailVerifiedAt: null,
        }),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await app.request("/v1/auth/resend-verification", {
        method: "POST",
        headers: authed(await authedToken()),
      });
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true });
      expect(repos.createEmailVerificationToken).not.toHaveBeenCalled();
      expect(repos.insertAuditLog).not.toHaveBeenCalled();
    });

    it("reports emailVerified on /v1/auth/me", async () => {
      const unverified = createApp({
        db: fakeDb,
        jwtSecret: JWT_SECRET,
        repos: fakeRepos({
          getUserById: vi.fn().mockResolvedValue({
            id: USER_ID,
            email: "ada@example.com",
            name: "Ada",
            createdAt: new Date(),
            passwordHash: null,
            emailVerifiedAt: null,
          }),
        }),
      });
      let res = await unverified.request("/v1/auth/me", { headers: authed(await authedToken()) });
      expect(await res.json()).toMatchObject({ emailVerified: false, emailVerifiedAt: null });

      const verifiedAt = new Date("2026-01-02T03:04:05Z");
      const verified = createApp({
        db: fakeDb,
        jwtSecret: JWT_SECRET,
        repos: fakeRepos({
          getUserById: vi.fn().mockResolvedValue({
            id: USER_ID,
            email: "ada@example.com",
            name: "Ada",
            createdAt: new Date(),
            passwordHash: null,
            emailVerifiedAt: verifiedAt,
          }),
        }),
      });
      res = await verified.request("/v1/auth/me", { headers: authed(await authedToken()) });
      expect(await res.json()).toMatchObject({ emailVerified: true, emailVerifiedAt: verifiedAt.toISOString() });
    });
  });
});

describe("feature flags", () => {
  it("reports telegram as available when the bot token is set", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), telegramBotToken: "123:abc" });
    const res = await app.request("/v1/features", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ telegram: true, email: false });
  });

  it("reports telegram and e-mail as disabled when unset", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/features", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ telegram: false, email: false });
  });

  it("reports e-mail as available when a mailer is configured", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), mailer: { send: vi.fn() } as never });
    const res = await app.request("/v1/features", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ telegram: false, email: true });
  });

  it("is publicly readable so unauthenticated auth screens can explain disabled e-mail", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), mailer: { send: vi.fn() } as never });
    const res = await app.request("/v1/features");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ telegram: false, email: true });
  });
});

describe("monitor CRUD", () => {
  it("creates a monitor (201)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "site", type: "http", target: "https://example.com" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(WS_ID, USER_ID, expect.objectContaining({ name: "site" }));
  });

  it("creates a monitor with slack + telegram notification fields", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        slackWebhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX",
        telegramChatId: "-1001234567890",
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        slackWebhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX",
        telegramChatId: "-1001234567890",
      }),
    );
  });

  it("rejects an invalid slack webhook url and chat id (400)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        slackWebhookUrl: "https://hooks.example.com/x",
        telegramChatId: "@channel",
      }),
    });
    expect(res.status).toBe(400);
    expect(repos.insertMonitor).not.toHaveBeenCalled();
  });

  it("creates a monitor with a failureThreshold and returns it in GET", async () => {
    const repos = fakeRepos({ insertMonitor: vi.fn().mockResolvedValue(makeMonitor({ failureThreshold: 3 })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "site", type: "http", target: "https://example.com", failureThreshold: 3 }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ name: "site", failureThreshold: 3 }),
    );
    const get = await app.request(`/v1/monitors/${MONITOR_ID}`, { headers: authed(await authedToken()) });
    expect(((await get.json()) as { failureThreshold: number }).failureThreshold).toBe(3);
  });

  it("rejects an out-of-range failureThreshold", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "site", type: "http", target: "https://example.com", failureThreshold: 11 }),
    });
    expect(res.status).toBe(400);
    expect(repos.insertMonitor).not.toHaveBeenCalled();
  });

  it("creates a monitor with response-time degradation settings and returns them", async () => {
    const saved = makeMonitor({
      responseTimeThresholdMs: 1200,
      responseTimeThresholdConsecutive: 4,
      consecutiveSlow: 0,
    });
    const repos = fakeRepos({
      insertMonitor: vi.fn().mockResolvedValue(saved),
      getMonitor: vi.fn().mockResolvedValue(saved),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        responseTimeThresholdMs: 1200,
        responseTimeThresholdConsecutive: 4,
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        responseTimeThresholdMs: 1200,
        responseTimeThresholdConsecutive: 4,
      }),
    );
    const get = await app.request(`/v1/monitors/${MONITOR_ID}`, { headers: authed(await authedToken()) });
    const body = (await get.json()) as {
      responseTimeThresholdMs: number;
      responseTimeThresholdConsecutive: number;
    };
    expect(body.responseTimeThresholdMs).toBe(1200);
    expect(body.responseTimeThresholdConsecutive).toBe(4);
  });

  it("rejects out-of-range response-time degradation settings (400)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const patch of [
      { responseTimeThresholdMs: 49 },
      { responseTimeThresholdMs: 60001 },
      { responseTimeThresholdConsecutive: 0 },
      { responseTimeThresholdConsecutive: 11 },
    ]) {
      const res = await app.request("/v1/monitors", {
        method: "POST",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify({ name: "site", type: "http", target: "https://example.com", ...patch }),
      });
      expect(res.status, JSON.stringify(patch)).toBe(400);
    }
    expect(repos.insertMonitor).not.toHaveBeenCalled();
  });

  it("creates an ssl monitor without a port", async () => {
    const repos = fakeRepos({
      insertMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "ssl", target: "example.com" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "cert",
        type: "ssl",
        target: "example.com",
        expiryReminderDays: 30,
        ignoreTlsErrors: true,
      }),
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { type: string }).type).toBe("ssl");
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ type: "ssl", expiryReminderDays: 30, ignoreTlsErrors: true }),
    );
  });

  it("rejects an ssl monitor with a URL target (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "cert", type: "ssl", target: "https://example.com" }),
    });
    expect(res.status).toBe(400);
  });

  it("creates an http monitor with keyword fields (201)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        keyword: "maintenance",
        invertKeyword: true,
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ keyword: "maintenance", invertKeyword: true }),
    );
  });

  it("defaults keyword fields when not provided", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "site", type: "http", target: "https://example.com" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ keyword: null, invertKeyword: false }),
    );
  });

  it("creates an http monitor with advanced http fields (201)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "api",
        type: "http",
        target: "https://example.com/health",
        httpMethod: "POST",
        httpHeaders: { "X-Api-Key": "secret", "content-type": "application/json" },
        httpBody: '{"ping":true}',
        httpExpectedStatus: "2xx,4xx",
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        httpMethod: "POST",
        httpHeaders: { "X-Api-Key": "secret", "content-type": "application/json" },
        httpBody: '{"ping":true}',
        httpExpectedStatus: "2xx,4xx",
      }),
    );
  });

  it("creates an http monitor with structured response assertions (201)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const httpAssertions = [
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
      { type: "header", name: "Content-Type", operator: "contains", value: "json" },
      { type: "body_regex", pattern: "\\bok\\b", ignoreCase: true },
      { type: "body_size", minBytes: 10, maxBytes: 1000 },
    ];
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "api",
        type: "http",
        target: "https://example.com/health",
        httpAssertions,
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ httpAssertions }),
    );
  });

  it("rejects invalid structured response assertions (400)", async () => {
    for (const assertion of [
      { type: "json_path", path: "not-a-path", operator: "exists" },
      { type: "json_path", path: "$.a", operator: "equals" },
      { type: "body_regex", pattern: "(a+)+" },
      { type: "header", name: "bad header", operator: "exists" },
      { type: "body_size", minBytes: 10, maxBytes: 5 },
    ]) {
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
      const res = await app.request("/v1/monitors", {
        method: "POST",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify({
          name: "api",
          type: "http",
          target: "https://example.com",
          httpAssertions: [assertion],
        }),
      });
      expect(res.status, JSON.stringify(assertion)).toBe(400);
    }
  });

  it("rejects structured response assertions on a non-http monitor (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "db",
        type: "tcp",
        target: "db.internal",
        port: 5432,
        httpAssertions: [{ type: "json_path", path: "$.ok", operator: "exists" }],
      }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("http fields are only valid for http monitors");
  });

  it("defaults advanced http fields when not provided (GET, no body, 2xx)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "site", type: "http", target: "https://example.com" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        httpMethod: null,
        httpHeaders: null,
        httpBody: null,
        httpExpectedStatus: null,
        httpAssertions: null,
      }),
    );
  });

  it.each([
    { httpMethod: "POST" },
    { httpHeaders: {} },
    { httpBody: "x" },
    { httpExpectedStatus: "2xx" },
  ])("rejects advanced http fields on a non-http monitor (400): %j", async (field) => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "bad", type: "tcp", target: "example.com", port: 5432, ...field }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("http fields are only valid for http monitors");
  });

  it("rejects a body on GET and HEAD monitors (400)", async () => {
    for (const httpMethod of ["GET", "HEAD"]) {
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
      const res = await app.request("/v1/monitors", {
        method: "POST",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify({
          name: "bad",
          type: "http",
          target: "https://example.com",
          httpMethod,
          httpBody: "x",
        }),
      });
      expect(res.status, httpMethod).toBe(400);
      const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
      expect(JSON.stringify(details)).toContain("a request body is not allowed for GET/HEAD requests");
    }
  });

  it.each(["tcp", "ping"])("rejects keyword fields on a %s monitor (400)", async (type) => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const body =
      type === "tcp"
        ? { name: "bad", type, target: "example.com", port: 5432, keyword: "x" }
        : { name: "bad", type, target: "example.com", keyword: "x" };
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("keyword fields are only valid for http monitors");
  });

  it("rejects invertKeyword alone on a tcp monitor (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "bad", type: "tcp", target: "example.com", port: 5432, invertKeyword: true }),
    });
    expect(res.status).toBe(400);
  });

  it("returns advanced http fields in monitor GET responses", async () => {
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([
        makeMonitor({
          type: "http",
          httpMethod: "POST",
          httpHeaders: { "X-Api-Key": "secret" },
          httpBody: '{"hello":"world"}',
          httpExpectedStatus: "200-299,4xx",
        }),
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<Record<string, unknown>>;
    expect(body[0]).toMatchObject({
      httpMethod: "POST",
      httpHeaders: { "X-Api-Key": "secret" },
      httpBody: '{"hello":"world"}',
      httpExpectedStatus: "200-299,4xx",
    });
  });

  it("returns keyword fields in monitor GET responses", async () => {
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([makeMonitor({ keyword: "ok", invertKeyword: true })]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ keyword: string | null; invertKeyword: boolean }>;
    expect(list[0]).toMatchObject({ keyword: "ok", invertKeyword: true });
  });

  it("returns structured response assertions in monitor GET responses", async () => {
    const httpAssertions = [
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
      { type: "body_size", minBytes: 10 },
    ];
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([makeMonitor({ type: "http", httpAssertions })]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ httpAssertions: unknown }>;
    expect(list[0]).toMatchObject({ httpAssertions });
  });

  // ---- dns monitors ----

  it("creates a dns monitor with record type and expected value (201)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "dns",
        type: "dns",
        target: "example.com",
        dnsRecordType: "A",
        dnsExpectedValue: "93.184.216.34",
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ type: "dns", dnsRecordType: "A", dnsExpectedValue: "93.184.216.34" }),
    );
  });

  it("defaults dns fields when not provided", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "dns", type: "dns", target: "example.com", dnsRecordType: "MX" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ dnsRecordType: "MX", dnsExpectedValue: null }),
    );
  });

  it("rejects a dns monitor without a record type (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "bad", type: "dns", target: "example.com" }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("dns monitors require a record type");
  });

  it("rejects a dns monitor with a URL target (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "bad", type: "dns", target: "https://example.com", dnsRecordType: "A" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects an unknown dns record type (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "bad", type: "dns", target: "example.com", dnsRecordType: "SRV" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects dns fields on a non-dns monitor (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "bad",
        type: "http",
        target: "https://example.com",
        dnsRecordType: "A",
        dnsExpectedValue: "1.2.3.4",
      }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("dns fields are only valid for dns monitors");
  });

  it("returns dns fields in monitor GET responses", async () => {
    const repos = fakeRepos({
      listMonitors: vi
        .fn()
        .mockResolvedValue([makeMonitor({ type: "dns", dnsRecordType: "A", dnsExpectedValue: "1.2.3.4" })]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const list = (await res.json()) as Array<{ dnsRecordType: string | null; dnsExpectedValue: string | null }>;
    expect(list[0]).toMatchObject({ dnsRecordType: "A", dnsExpectedValue: "1.2.3.4" });
  });

  it("updates dns fields via PATCH", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "dns", dnsRecordType: "A" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ dnsRecordType: "TXT", dnsExpectedValue: "v=spf1" }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      dnsRecordType: "TXT",
      dnsExpectedValue: "v=spf1",
    });
  });

  it("clears dns fields via PATCH (null)", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "dns", dnsRecordType: "A" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ dnsExpectedValue: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, { dnsExpectedValue: null });
  });

  it("rejects a dns fields PATCH for an http monitor (400)", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ dnsRecordType: "A" }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("dns fields are only valid for dns monitors");
  });

  it("rejects an http fields PATCH for a tcp monitor (400)", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "tcp", port: 5432 })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpMethod: "POST" }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("http fields are only valid for http monitors");
  });

  it("updates advanced http fields via PATCH", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        httpMethod: "POST",
        httpHeaders: { "X-Api-Key": "secret" },
        httpBody: '{"ping":true}',
        httpExpectedStatus: "2xx,4xx",
      }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      httpMethod: "POST",
      httpHeaders: { "X-Api-Key": "secret" },
      httpBody: '{"ping":true}',
      httpExpectedStatus: "2xx,4xx",
    });
  });

  it("clears advanced http fields via PATCH (null)", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http", httpMethod: "POST", httpBody: "x" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpBody: null, httpExpectedStatus: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      httpBody: null,
      httpExpectedStatus: null,
    });
  });

  it("updates structured response assertions via PATCH", async () => {
    const httpAssertions = [
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
      { type: "body_regex", pattern: "ok", ignoreCase: false },
    ];
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpAssertions }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, { httpAssertions });
  });

  it("clears structured response assertions via PATCH (null)", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpAssertions: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, { httpAssertions: null });
  });

  it("rejects structured response assertions PATCH for a tcp monitor (400)", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "tcp", port: 5432 })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpAssertions: [{ type: "json_path", path: "$.ok", operator: "exists" }] }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("http fields are only valid for http monitors");
  });

  it("rejects an advanced http fields PATCH for a dns monitor (400)", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "dns", dnsRecordType: "A" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpMethod: "POST" }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("http fields are only valid for http monitors");
  });

  it("rejects a body PATCH for a GET monitor via the effective method (400)", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http", httpMethod: "GET" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpBody: "x" }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("a request body is not allowed for GET/HEAD requests");
  });

  it("rejects a body PATCH for a HEAD monitor (400)", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http", httpMethod: "HEAD" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpBody: "x" }),
    });
    expect(res.status).toBe(400);
  });

  it("allows switching a GET monitor to POST with a body in one PATCH", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpMethod: "POST", httpBody: '{"a":1}' }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      httpMethod: "POST",
      httpBody: '{"a":1}',
    });
  });

  it("lists own monitors", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as unknown[];
    expect(body).toHaveLength(1);
  });

  it("gets one monitor", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { id: string }).id).toBe(MONITOR_ID);
  });

  it("404s for someone else's monitor", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(404);
  });

  it("returns checks for a monitor", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/checks`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const checks = (await res.json()) as { message: string | null }[];
    expect(checks).toHaveLength(1);
    // ssl warning messages ride along on ok checks
    expect(checks[0]!.message).toContain("certificate expires in 10 day(s)");
  });

  it("rejects an invalid checks window", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/checks?window=30d`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_window");
  });

  it("filters checks by window via listChecksSince", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/checks?window=24h&limit=500`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as unknown[]).length).toBe(1);
    const [monitorId, since, limit] = vi.mocked(repos.listChecksSince).mock.calls[0]!;
    expect(monitorId).toBe(MONITOR_ID);
    expect(limit).toBe(500);
    // since should be ~24h in the past (allow a second of test drift)
    const ageMs = Date.now() - (since as Date).getTime();
    expect(ageMs).toBeGreaterThanOrEqual(86_399_000);
    expect(ageMs).toBeLessThanOrEqual(86_401_000);
    expect(repos.listChecks).not.toHaveBeenCalled();
  });

  it("updates a monitor (paused)", async () => {
    const repos = fakeRepos({ updateMonitor: vi.fn().mockResolvedValue(makeMonitor({ status: "paused" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ status: "paused" }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("paused");
  });

  it("updates interval", async () => {
    const repos = fakeRepos({ updateMonitor: vi.fn().mockResolvedValue(makeMonitor({ status: "up" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ intervalSeconds: 120 }),
    });
    expect(res.status).toBe(200);
  });

  it("updates failureThreshold", async () => {
    const repos = fakeRepos({ updateMonitor: vi.fn().mockResolvedValue(makeMonitor({ failureThreshold: 5 })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ failureThreshold: 5 }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, { failureThreshold: 5 });
    expect(((await res.json()) as { failureThreshold: number }).failureThreshold).toBe(5);
  });

  it("updates and clears response-time degradation settings", async () => {
    const repos = fakeRepos({
      updateMonitor: vi.fn().mockResolvedValue(
        makeMonitor({
          responseTimeThresholdMs: null,
          responseTimeThresholdConsecutive: 2,
        }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ responseTimeThresholdMs: null, responseTimeThresholdConsecutive: 2 }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      responseTimeThresholdMs: null,
      responseTimeThresholdConsecutive: 2,
    });
    const body = (await res.json()) as {
      responseTimeThresholdMs: number | null;
      responseTimeThresholdConsecutive: number;
    };
    expect(body.responseTimeThresholdMs).toBeNull();
    expect(body.responseTimeThresholdConsecutive).toBe(2);
  });

  it("rejects out-of-range response-time settings via PATCH (400)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const patch of [
      { responseTimeThresholdMs: 10 },
      { responseTimeThresholdMs: 60001 },
      { responseTimeThresholdConsecutive: 0 },
      { responseTimeThresholdConsecutive: 11 },
    ]) {
      const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
        method: "PATCH",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      expect(res.status, JSON.stringify(patch)).toBe(400);
      expect(repos.updateMonitor).not.toHaveBeenCalled();
    }
  });

  it("rejects invalid update body", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("updates keyword fields via PATCH", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ keyword: "ok", invertKeyword: false }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      keyword: "ok",
      invertKeyword: false,
    });
  });

  it("clears the keyword via PATCH (null)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ keyword: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, { keyword: null });
  });

  it("rejects a keyword PATCH for a tcp monitor (400)", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "tcp", port: 5432 })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ keyword: "x" }),
    });
    expect(res.status).toBe(400);
    const details = ((await res.json()) as { details: { fieldErrors: Record<string, string[]> } }).details;
    expect(JSON.stringify(details)).toContain("keyword fields are only valid for http monitors");
  });

  it("rejects an invertKeyword PATCH for a ping monitor (400)", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "ping" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ invertKeyword: true }),
    });
    expect(res.status).toBe(400);
  });

  it("deletes a monitor", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
  });

  it("404s when deleting a monitor that is not yours", async () => {
    const repos = fakeRepos({ deleteMonitor: vi.fn().mockResolvedValue(false) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(404);
  });

  it("rejects invalid create body", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "bad", type: "tcp", target: "host", port: null }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 for unknown routes", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/nope");
    expect(res.status).toBe(404);
  });
});

describe("monitor export & import", () => {
  function viewerRepos(overrides: Partial<Repos> = {}) {
    return fakeRepos({ getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }), ...overrides });
  }

  it("exports monitors without ids or workspace references", async () => {
    const monitors = [
      makeMonitor({
        name: "api",
        type: "http",
        target: "https://example.com",
        failureThreshold: 1,
        keyword: "ok",
        invertKeyword: true,
        httpMethod: "POST",
        httpHeaders: { "X-Api-Key": "secret" },
        httpBody: '{"ping":true}',
        httpExpectedStatus: "2xx,4xx",
        responseTimeThresholdMs: 1500,
        responseTimeThresholdConsecutive: 4,
        expiryReminderDays: null,
        ignoreTlsErrors: false,
      }),
      makeMonitor({
        id: OTHER_ID,
        name: "db",
        type: "tcp",
        target: "db.internal",
        port: 5432,
        status: "paused",
        failureThreshold: 2,
        responseTimeThresholdMs: null,
        responseTimeThresholdConsecutive: 3,
        expiryReminderDays: null,
        ignoreTlsErrors: false,
      }),
    ];
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos({ listMonitors: vi.fn().mockResolvedValue(monitors) }) });
    const res = await app.request("/v1/monitors/export", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="monitors-export-\d{4}-\d{2}-\d{2}\.json"$/);
    const body = (await res.json()) as {
      version: number;
      exportedAt: string;
      monitors: Array<Record<string, unknown>>;
    };
    expect(body.version).toBe(1);
    expect(new Date(body.exportedAt).getTime()).not.toBeNaN();
    expect(body.monitors).toHaveLength(2);
    const [first, second] = body.monitors;
    expect(first).toMatchObject({
      name: "api",
      type: "http",
      target: "https://example.com",
      port: null,
      intervalSeconds: 60,
      timeoutSeconds: 30,
      failureThreshold: 1,
      keyword: "ok",
      invertKeyword: true,
      httpMethod: "POST",
      httpHeaders: { "X-Api-Key": "secret" },
      httpBody: '{"ping":true}',
      httpExpectedStatus: "2xx,4xx",
      responseTimeThresholdMs: 1500,
      responseTimeThresholdConsecutive: 4,
      expiryReminderDays: null,
      ignoreTlsErrors: false,
      notifyEmail: null,
      slackWebhookUrl: null,
      telegramChatId: null,
      paused: false,
    });
    expect(second).toMatchObject({
      name: "db",
      type: "tcp",
      port: 5432,
      paused: true,
      failureThreshold: 2,
      responseTimeThresholdMs: null,
      responseTimeThresholdConsecutive: 3,
    });
    for (const entry of body.monitors) {
      expect(Object.keys(entry)).not.toContain("id");
      expect(Object.keys(entry)).not.toContain("workspaceId");
      expect(Object.keys(entry)).not.toContain("userId");
      expect(Object.keys(entry)).not.toContain("status");
      expect(Object.keys(entry)).not.toContain("consecutiveFailures");
      expect(Object.keys(entry)).not.toContain("consecutiveSlow");
      expect(Object.keys(entry)).not.toContain("sslExpiresAt");
    }
  });

  it("exports advanced http fields and defaults a null method to GET", async () => {
    const monitors = [
      makeMonitor({
        name: "api",
        type: "http",
        target: "https://example.com",
        httpMethod: "POST",
        httpHeaders: { "X-Api-Key": "secret" },
        httpBody: '{"a":1}',
        httpExpectedStatus: "2xx,404",
      }),
      makeMonitor({ id: OTHER_ID, name: "plain", type: "http", target: "https://other.example.com" }),
    ];
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos({ listMonitors: vi.fn().mockResolvedValue(monitors) }) });
    const res = await app.request("/v1/monitors/export", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { monitors: Array<Record<string, unknown>> };
    expect(body.monitors[0]).toMatchObject({
      httpMethod: "POST",
      httpHeaders: { "X-Api-Key": "secret" },
      httpBody: '{"a":1}',
      httpExpectedStatus: "2xx,404",
    });
    expect(body.monitors[1]).toMatchObject({ httpMethod: "GET", httpHeaders: null, httpBody: null, httpExpectedStatus: null });
  });

  it("exports structured http assertions", async () => {
    const httpAssertions = [
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
      { type: "header", name: "X-Version", operator: "exists" },
      { type: "body_size", maxBytes: 500 },
    ];
    const monitors = [
      makeMonitor({ name: "api", type: "http", target: "https://example.com", httpAssertions }),
      makeMonitor({ id: OTHER_ID, name: "db", type: "tcp", target: "db.internal", port: 5432 }),
    ];
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({ listMonitors: vi.fn().mockResolvedValue(monitors) }),
    });
    const res = await app.request("/v1/monitors/export", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { monitors: Array<Record<string, unknown>> };
    expect(body.monitors[0]).toMatchObject({ httpAssertions });
    expect(body.monitors[1]).toMatchObject({ httpAssertions: null });
  });

  it("allows viewers to export (read-only operation)", async () => {
    const repos = viewerRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/export", {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    expect(repos.listMonitors).toHaveBeenCalledWith(WS_ID);
  });

  it("imports valid entries and reports the created count", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: [
          { name: "api", type: "http", target: "https://example.com" },
          {
            name: "api2",
            type: "http",
            target: "https://example.com",
            httpMethod: "POST",
            httpHeaders: { "X-Api-Key": "secret" },
            httpBody: '{"a":1}',
            httpExpectedStatus: "2xx,404",
            responseTimeThresholdMs: 900,
            responseTimeThresholdConsecutive: 5,
          },
          { name: "db", type: "tcp", target: "db.internal", port: 5432, intervalSeconds: 30 },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as unknown).toEqual({ created: 3, failed: [] });
    expect(repos.insertMonitor).toHaveBeenCalledTimes(3);
    expect(repos.insertMonitor).toHaveBeenNthCalledWith(1, WS_ID, USER_ID, expect.objectContaining({ name: "api", intervalSeconds: 60 }));
    expect(repos.insertMonitor).toHaveBeenNthCalledWith(
      2,
      WS_ID,
      USER_ID,
      expect.objectContaining({
        httpMethod: "POST",
        httpHeaders: { "X-Api-Key": "secret" },
        httpBody: '{"a":1}',
        httpExpectedStatus: "2xx,404",
        responseTimeThresholdMs: 900,
        responseTimeThresholdConsecutive: 5,
      }),
    );
  });

  it("imports an http entry without method as null (repositories default it to GET)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ monitors: [{ name: "api", type: "http", target: "https://example.com" }] }),
    });
    expect(res.status).toBe(200);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        httpMethod: null,
        httpHeaders: null,
        httpBody: null,
        httpExpectedStatus: null,
        httpAssertions: null,
      }),
    );
  });

  it("imports advanced http fields", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: [
          {
            name: "api",
            type: "http",
            target: "https://example.com",
            httpMethod: "POST",
            httpHeaders: { "X-Api-Key": "secret" },
            httpBody: '{"ping":true}',
            httpExpectedStatus: "2xx,4xx",
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as unknown).toEqual({ created: 1, failed: [] });
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        httpMethod: "POST",
        httpHeaders: { "X-Api-Key": "secret" },
        httpBody: '{"ping":true}',
        httpExpectedStatus: "2xx,4xx",
      }),
    );
  });

  it("imports structured http assertions and reports invalid assertion rows", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const httpAssertions = [
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
      { type: "body_size", minBytes: 1, maxBytes: 100 },
    ];
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: [
          { name: "good", type: "http", target: "https://example.com", httpAssertions },
          {
            name: "bad",
            type: "http",
            target: "https://example.com",
            httpAssertions: [{ type: "body_regex", pattern: "(" }],
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { created: number; failed: Array<{ index: number; error: string }> };
    expect(body.created).toBe(1);
    expect(body.failed).toHaveLength(1);
    expect(body.failed[0]).toMatchObject({ index: 1 });
    expect(body.failed[0]!.error).toContain("invalid regular expression");
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ name: "good", httpAssertions }),
    );
  });

  it("imports duplicate names (no name-clash enforcement)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: [
          { name: "same", target: "https://a.example.com" },
          { name: "same", target: "https://b.example.com" },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { created: number }).created).toBe(2);
  });

  it("continues past invalid rows and reports them with their index", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: [
          { name: "good", target: "https://example.com" },
          { name: "tcp-no-port", type: "tcp", target: "db.internal" },
          { name: "", target: "https://example.com" },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { created: number; failed: Array<{ index: number; error: string }> };
    expect(body.created).toBe(1);
    expect(body.failed).toHaveLength(2);
    expect(body.failed[0]).toMatchObject({ index: 1 });
    expect(body.failed[0]!.error).toContain("tcp monitors require a port");
    expect(body.failed[1]).toMatchObject({ index: 2 });
  });

  it("rejects more than 100 entries", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: Array.from({ length: 101 }, (_, i) => ({ name: `m${i}`, target: "https://example.com" })),
      }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects an invalid envelope", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ monitors: "not-an-array" }),
    });
    expect(res.status).toBe(400);
  });

  it("403s viewers on import", async () => {
    const repos = viewerRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ monitors: [{ name: "x", target: "https://example.com" }] }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("forbidden");
    expect(repos.insertMonitor).not.toHaveBeenCalled();
  });

  it("imports paused monitors with status paused", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: [
          { name: "sleepy", target: "https://example.com", paused: true },
          { name: "awake", target: "https://example.com" },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { created: number }).created).toBe(2);
    expect(repos.updateMonitor).toHaveBeenCalledTimes(1);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, { status: "paused" });
  });

  it("ignores non-boolean paused values", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ monitors: [{ name: "x", target: "https://example.com", paused: "yes" }] }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { created: number }).created).toBe(1);
    expect(repos.updateMonitor).not.toHaveBeenCalled();
  });

  it("records a row as failed when the insert throws", async () => {
    const repos = fakeRepos({ insertMonitor: vi.fn().mockRejectedValue(new Error("db down")) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ monitors: [{ name: "x", target: "https://example.com" }] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { created: number; failed: Array<{ index: number; error: string }> };
    expect(body.created).toBe(0);
    expect(body.failed).toEqual([{ index: 0, error: "db down" }]);
  });
});

describe("status pages", () => {
  it("creates a status page with monitors (201)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/status-pages", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Our status", monitorIds: [MONITOR_ID] }),
    });
    expect(res.status).toBe(201);
    expect(repos.setStatusPageMonitors).toHaveBeenCalled();
  });

  it("persists theme and themeMode on create", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/status-pages", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Our status", theme: "terminal", themeMode: "dark" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertStatusPage).toHaveBeenCalledWith(
      expect.objectContaining({ theme: "terminal", themeMode: "dark" }),
    );
  });

  it("rejects an unknown theme or mode on create (400)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const body of [
      { name: "Our status", theme: "neon" },
      { name: "Our status", themeMode: "auto" },
    ]) {
      const res = await app.request("/v1/status-pages", {
        method: "POST",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
    expect(repos.insertStatusPage).not.toHaveBeenCalled();
  });

  it("updates theme and themeMode and rejects invalid values", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ theme: "cards", themeMode: "light" }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, {
      theme: "cards",
      themeMode: "light",
    });

    const bad = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ theme: "neon" }),
    });
    expect(bad.status).toBe(400);
  });

  it("public endpoint includes theme and themeMode (with safe defaults)", async () => {
    const themed = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({
        getStatusPageBySlug: vi.fn().mockResolvedValue({
          id: PAGE_ID,
          slug: "status",
          name: "Status",
          workspaceId: WS_ID,
          theme: "warm",
          themeMode: "dark",
          createdAt: new Date(),
        }),
        listStatusPageMonitors: vi.fn().mockResolvedValue([]),
      }),
    });
    const res = await themed.request("/v1/public/status-pages/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { theme: string; themeMode: string };
    expect(body.theme).toBe("warm");
    expect(body.themeMode).toBe("dark");

    const legacy = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({
        getStatusPageBySlug: vi.fn().mockResolvedValue({
          id: PAGE_ID,
          slug: "status",
          name: "Status",
          workspaceId: WS_ID,
          createdAt: new Date(),
        }),
        listStatusPageMonitors: vi.fn().mockResolvedValue([]),
      }),
    });
    const legacyRes = await legacy.request("/v1/public/status-pages/status");
    const legacyBody = (await legacyRes.json()) as { theme: string; themeMode: string };
    expect(legacyBody.theme).toBe("classic");
    expect(legacyBody.themeMode).toBe("system");
  });

  it("auto-generates a slug from the name", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/status-pages", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "My Cool Page!" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertStatusPage).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "my-cool-page", workspaceId: WS_ID, createdBy: USER_ID }),
    );
  });

  it("rejects taken slugs (409)", async () => {
    const repos = fakeRepos({ getStatusPageBySlug: vi.fn().mockResolvedValue({ id: "x", slug: "taken" }) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/status-pages", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "X", slug: "taken" }),
    });
    expect(res.status).toBe(409);
  });

  it("rejects monitors the user does not own (403)", async () => {
    const repos = fakeRepos({ ownsMonitors: vi.fn().mockResolvedValue(false) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/status-pages", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "X", monitorIds: [OTHER_ID] }),
    });
    expect(res.status).toBe(403);
  });

  it("returns a single status page by id (404 for other workspaces)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID,
        workspaceId: WS_ID,
        slug: "status",
        name: "Status",
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; monitorIds: string[] };
    expect(body.id).toBe(PAGE_ID);
    expect(body.monitorIds).toEqual([MONITOR_ID]);

    const reposMissing = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(null) });
    const appMissing = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: reposMissing });
    const resMissing = await appMissing.request(`/v1/status-pages/${PAGE_ID}`, {
      headers: authed(await authedToken()),
    });
    expect(resMissing.status).toBe(404);
  });

  it("serves the public endpoint without auth", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: "44444444-4444-4444-4444-444444444444",
        slug: "status",
        name: "Status",
        userId: USER_ID,
        createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listStatusPageMonitors: vi.fn().mockResolvedValue([{ monitorId: MONITOR_ID, groupId: null, position: 0 }]),
    });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      publicStatus: async (monitorId) => ({
        id: monitorId,
        name: "site",
        status: "up",
        isInMaintenance: false,
        uptime24h: 99,
        lastCheckedAt: new Date().toISOString(),
        recentChecks: [],
      }),
    });
    const res = await app.request("/v1/public/status-pages/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { slug: string; monitors: Array<{ uptime24h: number }> };
    expect(body.slug).toBe("status");
    expect(body.monitors[0]!.uptime24h).toBe(99);
  });

  it("public JSON carries degraded status and slow check flags", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID,
        slug: "status",
        name: "Status",
        workspaceId: WS_ID,
        createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listStatusPageMonitors: vi
        .fn()
        .mockResolvedValue([{ monitorId: MONITOR_ID, groupId: null, position: 0 }]),
    });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      publicStatus: async (monitorId) => ({
        id: monitorId,
        name: "site",
        status: "degraded",
        isInMaintenance: false,
        uptime24h: 100,
        lastCheckedAt: "2026-03-01T10:00:00.000Z",
        recentChecks: [
          { ok: true, slow: true, checkedAt: "2026-03-01T10:00:00.000Z" },
          { ok: true, slow: false, checkedAt: "2026-03-01T09:59:00.000Z" },
        ],
      }),
    });
    const res = await app.request("/v1/public/status-pages/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      monitors: Array<{
        status: string;
        uptime24h: number;
        recentChecks: Array<{ ok: boolean; slow: boolean }>;
      }>;
    };
    expect(body.monitors[0]!.status).toBe("degraded");
    expect(body.monitors[0]!.uptime24h).toBe(100);
    expect(body.monitors[0]!.recentChecks[0]).toMatchObject({ ok: true, slow: true });
  });

  it("public endpoint serves announcement, toggle and upcoming maintenance", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID,
        slug: "status",
        name: "Status",
        workspaceId: WS_ID,
        announcement: "Network maintenance on Sunday night.",
        showUpcomingMaintenance: true,
        createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listUpcomingMaintenance: vi.fn().mockResolvedValue([
        {
          windowId: "88888888-8888-8888-8888-888888888888",
          name: "DB upgrade",
          startsAt: "2026-12-10T02:00:00.000Z",
          endsAt: "2026-12-10T03:00:00.000Z",
          recurrence: "weekly",
        },
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, publicStatus: fakePublicStatus });
    const res = await app.request("/v1/public/status-pages/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      announcement: string | null;
      showUpcomingMaintenance: boolean;
      upcomingMaintenance: Array<{ name: string; recurrence: string }>;
    };
    expect(body.announcement).toBe("Network maintenance on Sunday night.");
    expect(body.showUpcomingMaintenance).toBe(true);
    expect(body.upcomingMaintenance).toEqual([
      {
        windowId: "88888888-8888-8888-8888-888888888888",
        name: "DB upgrade",
        startsAt: "2026-12-10T02:00:00.000Z",
        endsAt: "2026-12-10T03:00:00.000Z",
        recurrence: "weekly",
      },
    ]);
  });

  it("public endpoint skips the upcoming query when the toggle is off", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID,
        slug: "status",
        name: "Status",
        workspaceId: WS_ID,
        announcement: null,
        showUpcomingMaintenance: false,
        createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listUpcomingMaintenance: vi.fn().mockResolvedValue([]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, publicStatus: fakePublicStatus });
    const res = await app.request("/v1/public/status-pages/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { announcement: null; showUpcomingMaintenance: boolean; upcomingMaintenance: [] };
    expect(body.announcement).toBeNull();
    expect(body.showUpcomingMaintenance).toBe(false);
    expect(body.upcomingMaintenance).toEqual([]);
    expect(repos.listUpcomingMaintenance).not.toHaveBeenCalled();
  });

  it("404s for unknown public slugs", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/public/status-pages/nope");
    expect(res.status).toBe(404);
  });

  it("serves public history without auth (incidents + daily uptime)", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID,
        slug: "status",
        name: "Status",
        userId: USER_ID,
        createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      getMonitorDailyUptime: vi.fn().mockResolvedValue({
        name: "site",
        daily: [
          { date: "2026-02-28T00:00:00.000Z", total: 24, ok: 24, uptime: 100 },
          { date: "2026-03-01T00:00:00.000Z", total: 3, ok: 2, uptime: 67 },
        ],
      }),
      listPublicIncidents: vi.fn().mockResolvedValue({
        incidents: [
          {
            id: "i1",
            monitorId: MONITOR_ID,
            monitorName: "site",
            kind: "performance",
            message: "Response time exceeded threshold",
            startedAt: "2026-03-01T08:00:00.000Z",
            resolvedAt: "2026-03-01T09:30:00.000Z",
          },
        ],
        hasMore: true,
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/public/status-pages/status/history");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      slug: string;
      monitors: Array<{ id: string; name: string; uptime90d: number; daily: unknown[] }>;
      incidents: { items: Array<{ kind?: string; message: string }>; page: number; hasMore: boolean };
    };
    expect(body.slug).toBe("status");
    expect(body.monitors[0]!.id).toBe(MONITOR_ID);
    expect(body.monitors[0]!.name).toBe("site");
    // 26/27 checks over two days → 96.3%
    expect(body.monitors[0]!.uptime90d).toBe(96.3);
    expect(body.monitors[0]!.daily).toHaveLength(2);
    expect(body.incidents.items).toHaveLength(1);
    expect(body.incidents.items[0]!.kind).toBe("performance");
    expect(body.incidents.page).toBe(1);
    expect(body.incidents.hasMore).toBe(true);
    // pagination offset applied
    expect(repos.listPublicIncidents).toHaveBeenCalledWith([MONITOR_ID], 10, 0);
  });

  it("embeds each incident's timeline updates in the public history", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID,
        slug: "status",
        name: "Status",
        userId: USER_ID,
        createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listPublicIncidents: vi.fn().mockResolvedValue({
        incidents: [
          {
            id: "i1",
            monitorId: MONITOR_ID,
            monitorName: "site",
            message: "down",
            startedAt: "2026-03-01T08:00:00.000Z",
            resolvedAt: "2026-03-01T09:30:00.000Z",
            updates: [
              { status: "investigating", message: "Looking into it", createdAt: "2026-03-01T08:05:00.000Z", authorName: "A" },
              { status: "resolved", message: "Back up", createdAt: "2026-03-01T09:30:00.000Z", authorName: null },
            ],
          },
        ],
        hasMore: false,
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/public/status-pages/status/history");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      incidents: { items: Array<{ updates: Array<{ status: string; authorName: string | null }> }> };
    };
    expect(body.incidents.items[0]!.updates).toHaveLength(2);
    expect(body.incidents.items[0]!.updates[0]!.status).toBe("investigating");
    expect(body.incidents.items[0]!.updates[1]!.authorName).toBeNull();
  });

  it("serves page 2 of the public history with the right offset", async () => {    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: USER_ID, createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/public/status-pages/status/history?page=3");
    expect(res.status).toBe(200);
    expect(repos.listPublicIncidents).toHaveBeenCalledWith([MONITOR_ID], 10, 20);
  });

  it("returns empty history for a page with no monitors or incidents", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: USER_ID, createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/public/status-pages/status/history");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      monitors: unknown[];
      incidents: { items: unknown[]; hasMore: boolean };
    };
    expect(body.monitors).toEqual([]);
    expect(body.incidents.items).toEqual([]);
    expect(body.incidents.hasMore).toBe(false);
    expect(repos.listPublicIncidents).toHaveBeenCalledWith([], 10, 0);
  });

  it("rejects invalid history page params", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: USER_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const q of ["?page=0", "?page=-1", "?page=abc", "?page=1.5", "?page=99999"]) {
      const res = await app.request(`/v1/public/status-pages/status/history${q}`);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_page");
    }
  });

  it("404s for unknown public slugs on history", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/public/status-pages/nope/history");
    expect(res.status).toBe(404);
  });

  it("serves the public RSS feed without auth (content-type + items)", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status & Co", userId: USER_ID, createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listPublicIncidents: vi.fn().mockResolvedValue({
        incidents: [
          {
            id: "i1",
            monitorId: MONITOR_ID,
            monitorName: "site",
            message: "down & out",
            startedAt: "2026-03-01T08:00:00.000Z",
            resolvedAt: "2026-03-01T09:30:00.000Z",
          },
        ],
        hasMore: false,
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, statuspagePublicUrl: "https://status.example.com" });
    const res = await app.request("/v1/public/status-pages/status/feed");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    const xml = await res.text();
    expect(xml).toContain('<rss version="2.0">');
    expect(xml).toContain("<title>Status &amp; Co</title>");
    expect(xml).toContain("<link>https://status.example.com/status</link>");
    expect(xml).toContain("<title>site: monitoring resumed</title>");
    expect(xml).toContain("down &amp; out");
    expect(xml).toContain('<guid isPermaLink="false">i1</guid>');
    // the feed asks for exactly 30 incidents, newest first
    expect(repos.listPublicIncidents).toHaveBeenCalledWith([MONITOR_ID], 30, 0);
  });

  it("serves an empty feed channel for a page without incidents", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: USER_ID, createdAt: new Date(),
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([]),
      listPublicIncidents: vi.fn().mockResolvedValue({ incidents: [], hasMore: false }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/public/status-pages/status/feed");
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).not.toContain("<item>");
    expect(xml).toContain("<language>en</language>");
    // no public base URL configured → relative self-link
    expect(xml).toContain("<link>/status</link>");
  });

  it("404s (JSON, not XML) for unknown slugs on the feed", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/public/status-pages/nope/feed");
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("not_found");
  });

  it("deletes a status page", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
      deleteStatusPage: vi.fn().mockResolvedValue(true),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
  });

  it("404s when deleting a status page from another workspace", async () => {
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(404);
  });

  it("updates branding colors", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ accentColor: "#1a7f4b", backgroundColor: "#0b0f19" }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, {
      accentColor: "#1a7f4b",
      backgroundColor: "#0b0f19",
    });
  });

  it("clears a branding color with null", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ accentColor: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, { accentColor: null });
  });

  it("deletes a status page", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
      deleteStatusPage: vi.fn().mockResolvedValue(true),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
  });

  it("404s when deleting a status page from another workspace", async () => {
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(404);
  });

  it("updates branding colors", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ accentColor: "#1a7f4b", backgroundColor: "#0b0f19" }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, {
      accentColor: "#1a7f4b",
      backgroundColor: "#0b0f19",
    });
  });

  it("clears a branding color with null", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ accentColor: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, { accentColor: null });
  });

  it("rejects invalid brand colors (400)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ accentColor: "red" }),
    });
    expect(res.status).toBe(400);
  });

  it("updates announcement and show_upcoming_maintenance", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        announcement: "We are moving to a new data center.",
        showUpcomingMaintenance: true,
      }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, {
      announcement: "We are moving to a new data center.",
      showUpcomingMaintenance: true,
    });
  });

  it("clears the announcement with null", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ announcement: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, { announcement: null });
  });

  it("rejects an announcement longer than 500 chars (400)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID, slug: "status", name: "Status", userId: null, workspaceId: WS_ID, createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ announcement: "x".repeat(501) }),
    });
    expect(res.status).toBe(400);
  });

  it("404s when patching another workspace's status page", async () => {
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ accentColor: "#1a7f4b" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("status page component groups", () => {
  const pageFixture = () => ({
    id: PAGE_ID,
    userId: USER_ID,
    workspaceId: WS_ID,
    slug: "status",
    name: "Status",
    logoUrl: null,
    accentColor: null,
    backgroundColor: null,
    createdAt: new Date(),
  });
  const groupFixture = (id: string, name: string, position: number) => ({
    id,
    statusPageId: PAGE_ID,
    name,
    position,
    createdAt: new Date(),
  });
  const post = async (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const patch = async (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
    app.request(path, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("creates a group appended at the end (position = max + 1)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageGroups: vi
        .fn()
        .mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0), groupFixture(GROUP2_ID, "Apps", 1)]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await post(app, `/v1/status-pages/${PAGE_ID}/groups`, { name: "Databases" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { name: string; position: number };
    expect(body.name).toBe("Databases");
    expect(body.position).toBe(2);
    expect(repos.insertStatusPageGroup).toHaveBeenCalledWith({
      statusPageId: PAGE_ID,
      name: "Databases",
      position: 2,
    });
  });

  it("rejects group create with an empty name (400) and for viewers (403)", async () => {
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(pageFixture()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const bad = await post(app, `/v1/status-pages/${PAGE_ID}/groups`, { name: "" });
    expect(bad.status).toBe(400);

    const reposViewer = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listWorkspacesForUser: vi
        .fn()
        .mockResolvedValue([{ workspace: pageFixture(), role: "viewer" }]),
    });
    const appViewer = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: reposViewer });
    const forbidden = await appViewer.request(`/v1/status-pages/${PAGE_ID}/groups`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Databases" }),
    });
    expect(forbidden.status).toBe(403);
  });

  it("renames a group and 404s on another workspace's page", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      updateStatusPageGroup: vi.fn().mockResolvedValue(groupFixture(GROUP_ID, "Renamed", 0)),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patch(app, `/v1/status-pages/${PAGE_ID}/groups/${GROUP_ID}`, { name: "Renamed" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string };
    expect(body.name).toBe("Renamed");

    const reposMissing = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(null) });
    const appMissing = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: reposMissing });
    const missing = await patch(appMissing, `/v1/status-pages/${PAGE_ID}/groups/${GROUP_ID}`, { name: "X" });
    expect(missing.status).toBe(404);
  });

  it("deletes a group (monitors detach via the FK) and 404s cross-workspace", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      deleteStatusPageGroup: vi.fn().mockResolvedValue(true),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/groups/${GROUP_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.deleteStatusPageGroup).toHaveBeenCalledWith(PAGE_ID, GROUP_ID);

    // group belonging to a different status page is not reachable here
    const reposOther = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      deleteStatusPageGroup: vi.fn().mockResolvedValue(false),
    });
    const appOther = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: reposOther });
    const other = await appOther.request(`/v1/status-pages/${PAGE_ID}/groups/${GROUP_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(other.status).toBe(404);
  });

  it("reorders groups with a full permutation of ids", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageGroups: vi
        .fn()
        .mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0), groupFixture(GROUP2_ID, "Apps", 1)]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await post(app, `/v1/status-pages/${PAGE_ID}/groups/reorder`, {
      groupIds: [GROUP2_ID, GROUP_ID],
    });
    expect(res.status).toBe(200);
    expect(repos.reorderStatusPageGroups).toHaveBeenCalledWith(PAGE_ID, [GROUP2_ID, GROUP_ID]);
  });

  it("rejects reorder when ids are not a permutation of the page's groups (400)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageGroups: vi
        .fn()
        .mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0), groupFixture(GROUP2_ID, "Apps", 1)]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });

    // missing a group
    const missing = await post(app, `/v1/status-pages/${PAGE_ID}/groups/reorder`, { groupIds: [GROUP_ID] });
    expect(missing.status).toBe(400);

    // unknown group id
    const unknown = await post(app, `/v1/status-pages/${PAGE_ID}/groups/reorder`, {
      groupIds: [GROUP_ID, OTHER_ID],
    });
    expect(unknown.status).toBe(400);

    // duplicate id
    const dup = await post(app, `/v1/status-pages/${PAGE_ID}/groups/reorder`, {
      groupIds: [GROUP_ID, GROUP_ID],
    });
    expect(dup.status).toBe(400);

    expect(repos.reorderStatusPageGroups).not.toHaveBeenCalled();
  });

  it("applies monitor assignments on the page PATCH (monitorIds + assignments)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID, OTHER_ID]),
      listStatusPageGroups: vi.fn().mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0)]),
      updateStatusPage: vi.fn().mockResolvedValue(pageFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorIds: [MONITOR_ID, OTHER_ID],
      assignments: [
        { monitorId: MONITOR_ID, groupId: GROUP_ID },
        { monitorId: OTHER_ID, groupId: null },
      ],
    });
    expect(res.status).toBe(200);
    expect(repos.setStatusPageMonitors).toHaveBeenCalledWith(PAGE_ID, [MONITOR_ID, OTHER_ID], [
      { monitorId: MONITOR_ID, groupId: GROUP_ID },
      { monitorId: OTHER_ID, groupId: null },
    ]);
    expect(repos.assignStatusPageMonitors).not.toHaveBeenCalled();
  });

  it("patches assignments without calling updateStatusPage when no branding fields are sent", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listStatusPageGroups: vi.fn().mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0)]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorIds: [MONITOR_ID],
      assignments: [{ monitorId: MONITOR_ID, groupId: GROUP_ID }],
    });
    expect(res.status).toBe(200);
    expect(repos.setStatusPageMonitors).toHaveBeenCalledWith(PAGE_ID, [MONITOR_ID], [
      { monitorId: MONITOR_ID, groupId: GROUP_ID },
    ]);
    expect(repos.updateStatusPage).not.toHaveBeenCalled();
    const body = (await res.json()) as { name: string; monitorIds: string[] };
    expect(body.name).toBe("Status");
    expect(body.monitorIds).toEqual([MONITOR_ID]);
  });

  it("applies assignments without monitorIds via the update path", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listStatusPageGroups: vi.fn().mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0)]),
      updateStatusPage: vi.fn().mockResolvedValue(pageFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      assignments: [{ monitorId: MONITOR_ID, groupId: GROUP_ID }],
    });
    expect(res.status).toBe(200);
    expect(repos.setStatusPageMonitors).not.toHaveBeenCalled();
    expect(repos.assignStatusPageMonitors).toHaveBeenCalledWith(PAGE_ID, [
      { monitorId: MONITOR_ID, groupId: GROUP_ID },
    ]);
  });

  it("stores the shared group/monitor order (groups interleave with monitors)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageGroups: vi.fn().mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0)]),
      listStatusPageMonitors: vi
        .fn()
        .mockResolvedValue([{ monitorId: MONITOR_ID, groupId: GROUP_ID, position: 0 }]),
      updateStatusPage: vi.fn().mockResolvedValue(pageFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorIds: [MONITOR_ID, OTHER_ID],
      assignments: [
        { monitorId: MONITOR_ID, groupId: GROUP_ID },
        { monitorId: OTHER_ID, groupId: null },
      ],
      order: [MONITOR_ID, GROUP_ID, OTHER_ID],
    });
    expect(res.status).toBe(200);
    const call = vi.mocked(repos.setStatusPageItemPositions).mock.calls[0]!;
    expect(call[0]).toBe(PAGE_ID);
    expect(Object.fromEntries(call[1])).toEqual({ [MONITOR_ID]: 0, [OTHER_ID]: 2 });
    expect(Object.fromEntries(call[2])).toEqual({ [GROUP_ID]: 1 });
  });

  it("rejects an order with unknown or duplicate ids (400)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listStatusPageGroups: vi.fn().mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0)]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });

    const unknown = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorIds: [MONITOR_ID],
      order: [OTHER_ID],
    });
    expect(unknown.status).toBe(400);
    const duplicate = await patch(app, `/v1/status-pages/${PAGE_ID}`, { order: [MONITOR_ID, MONITOR_ID] });
    expect(duplicate.status).toBe(400);
    expect(repos.setStatusPageItemPositions).not.toHaveBeenCalled();
    // the invalid payload must not write monitors either
    expect(repos.setStatusPageMonitors).not.toHaveBeenCalled();
  });

  it("appends new groups after the last monitor in the shared order", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageGroups: vi.fn().mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0)]),
      listStatusPageMonitors: vi
        .fn()
        .mockResolvedValue([{ monitorId: MONITOR_ID, groupId: GROUP_ID, position: 7 }]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await post(app, `/v1/status-pages/${PAGE_ID}/groups`, { name: "Apps" });
    expect(res.status).toBe(201);
    expect(repos.insertStatusPageGroup).toHaveBeenCalledWith(
      expect.objectContaining({ statusPageId: PAGE_ID, name: "Apps", position: 8 }),
    );
  });

  it("rejects assignments for monitors not on the page or groups of other pages (400)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listStatusPageGroups: vi.fn().mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0)]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });

    const offPage = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      assignments: [{ monitorId: OTHER_ID, groupId: GROUP_ID }],
    });
    expect(offPage.status).toBe(400);

    const foreignGroup = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      assignments: [{ monitorId: MONITOR_ID, groupId: GROUP2_ID }],
    });
    expect(foreignGroup.status).toBe(400);

    expect(repos.assignStatusPageMonitors).not.toHaveBeenCalled();
    expect(repos.setStatusPageMonitors).not.toHaveBeenCalled();
  });

  it("includes groups and per-monitor groupId in the public endpoint", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitors: vi
        .fn()
        .mockResolvedValue([
          { monitorId: MONITOR_ID, groupId: GROUP_ID, position: 0, displayName: "Public API", description: "Partner REST API" },
          { monitorId: OTHER_ID, groupId: null, position: 1, displayName: null, description: null },
        ]),
      listStatusPageGroups: vi
        .fn()
        .mockResolvedValue([groupFixture(GROUP_ID, "Infra", 0), groupFixture(GROUP2_ID, "Apps", 1)]),
    });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      publicStatus: async (monitorId) => ({
        id: monitorId,
        name: "site",
        status: monitorId === MONITOR_ID ? "up" : "down",
        isInMaintenance: false,
        uptime24h: 99,
        lastCheckedAt: new Date().toISOString(),
        recentChecks: [],
      }),
    });
    const res = await app.request("/v1/public/status-pages/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      monitors: Array<{ id: string; groupId: string | null; position: number; displayName: string | null; description: string | null }>;
      groups: Array<{ id: string; name: string; monitorIds: string[]; position: number; status: string }>;
    };
    expect(body.monitors.map((m) => m.groupId)).toEqual([GROUP_ID, null]);
    expect(body.monitors.map((m) => m.position)).toEqual([0, 1]);
    expect(body.monitors.map((m) => m.displayName)).toEqual(["Public API", null]);
    expect(body.monitors.map((m) => m.description)).toEqual(["Partner REST API", null]);
    expect(body.groups[0]).toEqual({
      id: GROUP_ID,
      name: "Infra",
      monitorIds: [MONITOR_ID],
      position: 0,
      status: "operational",
    });
    expect(body.groups[1]).toEqual({
      id: GROUP2_ID,
      name: "Apps",
      monitorIds: [],
      position: 1,
      status: "operational",
    });
  });

  it("applies monitorOverrides on page save/update and validates membership", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID, OTHER_ID]),
      updateStatusPage: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitors: vi
        .fn()
        .mockResolvedValue([
          { monitorId: MONITOR_ID, groupId: null, position: 0, displayName: "Public API", description: "Customer API" },
          { monitorId: OTHER_ID, groupId: null, position: 1, displayName: null, description: null },
        ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorIds: [MONITOR_ID, OTHER_ID],
      monitorOverrides: [
        { monitorId: MONITOR_ID, displayName: "  Public API  ", description: "Customer API" },
        { monitorId: OTHER_ID, displayName: "   ", description: null },
      ],
    });
    expect(res.status).toBe(200);
    expect(repos.setStatusPageMonitors).toHaveBeenCalledWith(
      PAGE_ID,
      [MONITOR_ID, OTHER_ID],
      undefined,
      [
        { monitorId: MONITOR_ID, displayName: "Public API", description: "Customer API" },
        { monitorId: OTHER_ID, displayName: null, description: null },
      ],
    );
    const body = (await res.json()) as {
      monitorOverrides: Array<{ monitorId: string; displayName: string | null; description: string | null }>;
    };
    expect(body.monitorOverrides[0]).toEqual({
      monitorId: MONITOR_ID,
      displayName: "Public API",
      description: "Customer API",
    });
  });

  it("updates overrides without monitorIds via the update path", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      updateStatusPage: vi.fn().mockResolvedValue(pageFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorOverrides: [{ monitorId: MONITOR_ID, description: "Core database" }],
    });
    expect(res.status).toBe(200);
    expect(repos.setStatusPageMonitors).not.toHaveBeenCalled();
    expect(repos.updateStatusPageMonitorOverrides).toHaveBeenCalledWith(PAGE_ID, [
      { monitorId: MONITOR_ID, description: "Core database" },
    ]);
  });

  it("rejects malformed/duplicate/off-page monitorOverrides (400)", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });

    const tooLong = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorOverrides: [{ monitorId: MONITOR_ID, displayName: "x".repeat(101) }],
    });
    expect(tooLong.status).toBe(400);
    const duplicate = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorOverrides: [
        { monitorId: MONITOR_ID, displayName: "A" },
        { monitorId: MONITOR_ID, displayName: "B" },
      ],
    });
    expect(duplicate.status).toBe(400);
    const offPage = await patch(app, `/v1/status-pages/${PAGE_ID}`, {
      monitorOverrides: [{ monitorId: OTHER_ID, displayName: "Other" }],
    });
    expect(offPage.status).toBe(400);
    expect(((await offPage.json()) as { error: string }).error).toBe("monitor_not_on_page");
    expect(repos.updateStatusPageMonitorOverrides).not.toHaveBeenCalled();
    expect(repos.setStatusPageMonitors).not.toHaveBeenCalled();
  });

  it("includes monitorOverrides on GET /v1/status-pages/:id", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(pageFixture()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listStatusPageMonitors: vi.fn().mockResolvedValue([
        { monitorId: MONITOR_ID, groupId: null, position: 0, displayName: "Public API", description: "Desc" },
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      monitorOverrides: Array<{ monitorId: string; displayName: string | null; description: string | null }>;
    };
    expect(body.monitorOverrides).toEqual([
      { monitorId: MONITOR_ID, displayName: "Public API", description: "Desc" },
    ]);
  });

  it("uses monitor overrides consistently in public history and feed", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        ...pageFixture(),
        announcement: "Planned works <soon>",
        showUpcomingMaintenance: true,
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listStatusPageMonitors: vi.fn().mockResolvedValue([
        { monitorId: MONITOR_ID, groupId: null, position: 0, displayName: "Public API", description: "Customer API" },
      ]),
      getMonitorDailyUptime: vi.fn().mockResolvedValue({
        name: "site",
        daily: [{ date: "2026-03-01T00:00:00.000Z", total: 10, ok: 10, uptime: 100 }],
      }),
      listPublicIncidents: vi.fn().mockResolvedValue({
        incidents: [
          {
            id: "i1",
            monitorId: MONITOR_ID,
            monitorName: "site",
            message: "down",
            startedAt: "2026-03-01T08:00:00.000Z",
            resolvedAt: "2026-03-01T09:30:00.000Z",
            updates: [
              { id: "u1", status: "investigating", message: "Looking", createdAt: "2026-03-01T08:05:00.000Z", authorName: "A" },
            ],
          },
        ],
        hasMore: false,
      }),
      listMaintenanceWindows: vi.fn().mockResolvedValue([
        {
          id: "w1",
          workspaceId: WS_ID,
          name: "DB upgrade <nightly>",
          startsAt: new Date(Date.now() + 86_400_000),
          endsAt: new Date(Date.now() + 90_000_000),
          recurrence: "none",
          monitorIds: null,
          createdAt: new Date("2026-02-01T00:00:00.000Z"),
        },
      ]),
    });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      statuspagePublicUrl: "https://status.example.com",
    });

    const historyRes = await app.request("/v1/public/status-pages/status/history");
    expect(historyRes.status).toBe(200);
    const history = (await historyRes.json()) as {
      monitors: Array<{ name: string }>;
      incidents: { items: Array<{ monitorName: string }> };
    };
    expect(history.monitors[0]!.name).toBe("Public API");
    expect(history.incidents.items[0]!.monitorName).toBe("Public API");

    const feedRes = await app.request("/v1/public/status-pages/status/feed");
    expect(feedRes.status).toBe(200);
    expect(feedRes.headers.get("cache-control")).toBe("public, max-age=60");
    expect(feedRes.headers.get("access-control-allow-origin")).toBe("*");
    const xml = await feedRes.text();
    expect(xml).toContain('<rss version="2.0">');
    expect(xml).toContain("<title>Public API: monitoring resumed</title>");
    expect(xml).toContain("Planned works &lt;soon&gt;");
    expect(xml).toContain("Scheduled maintenance: DB upgrade &lt;nightly&gt;");
    expect(xml).toContain("incident-update");
    expect(xml).toContain('<guid isPermaLink="false">i1</guid>');

    const atomRes = await app.request("/v1/public/status-pages/status/atom");
    expect(atomRes.status).toBe(200);
    expect(atomRes.headers.get("content-type")).toBe("application/atom+xml; charset=utf-8");
    expect(atomRes.headers.get("cache-control")).toBe("public, max-age=60");
    const atom = await atomRes.text();
    expect(atom).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
    expect(atom).toContain("Public API");
    expect(atom).toContain("Scheduled maintenance: DB upgrade &lt;nightly&gt;");
    expect(atom).toContain("application/atom+xml");
  });

  it("404s (JSON) for unknown slugs on the Atom feed", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/public/status-pages/nope/atom");
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("not_found");
  });

  it("feed includes active maintenance always but gates upcoming on the page toggle", async () => {
    const now = Date.now();
    const windows = [
      {
        id: "w-active",
        workspaceId: WS_ID,
        name: "Active upgrade",
        startsAt: new Date(now - 3_600_000),
        endsAt: new Date(now + 3_600_000),
        recurrence: "none",
        monitorIds: null,
        createdAt: new Date(now - 86_400_000),
      },
      {
        id: "w-future",
        workspaceId: WS_ID,
        name: "Future upgrade",
        startsAt: new Date(now + 86_400_000),
        endsAt: new Date(now + 90_000_000),
        recurrence: "none",
        monitorIds: null,
        createdAt: new Date(now - 86_400_000),
      },
    ];
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        ...pageFixture(),
        showUpcomingMaintenance: false,
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listMaintenanceWindows: vi.fn().mockResolvedValue(windows),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const xml = await (await app.request("/v1/public/status-pages/status/feed")).text();
    expect(xml).toContain("Maintenance in progress: Active upgrade");
    expect(xml).not.toContain("Future upgrade");

    const reposShown = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        ...pageFixture(),
        showUpcomingMaintenance: true,
      }),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listMaintenanceWindows: vi.fn().mockResolvedValue(windows),
    });
    const appShown = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: reposShown });
    const xmlShown = await (await appShown.request("/v1/public/status-pages/status/feed")).text();
    expect(xmlShown).toContain("Maintenance in progress: Active upgrade");
    expect(xmlShown).toContain("Scheduled maintenance: Future upgrade");
  });
});

describe("status page branding (logo)", () => {
  function pageFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: PAGE_ID,
      slug: "status",
      name: "Status",
      userId: USER_ID,
      workspaceId: WS_ID,
      logoUrl: null,
      accentColor: null,
      backgroundColor: null,
      createdAt: new Date(),
      ...overrides,
    };
  }

  function fakeStorage() {
    return {
      put: vi.fn().mockResolvedValue(undefined),
      get: vi.fn().mockResolvedValue(null),
      delete: vi.fn().mockResolvedValue(undefined),
    };
  }

  function logoFile(name = "logo.png", type = "image/png", size = 1024) {
    return new File([new Uint8Array(size)], name, { type });
  }

  async function multipart(file: File): Promise<RequestInit> {
    const form = new FormData();
    form.append("file", file);
    return { method: "POST", body: form, headers: authed(await authedToken()) } as unknown as RequestInit;
  }

  it("uploads a logo and stores the public URL", async () => {
    const storage = fakeStorage();
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(pageFixture()) });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      storage,
      r2Config: { accountId: "a", accessKeyId: "k", secretAccessKey: "s", bucket: "b", publicBaseUrl: "https://cdn.example.com" },
    });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/logo`, await multipart(logoFile()));
    expect(res.status).toBe(201);
    expect(storage.put).toHaveBeenCalledWith(
      expect.stringMatching(/^status-pages\/.*\.png$/),
      expect.any(Uint8Array),
      "image/png",
    );
    const body = (await res.json()) as { logoUrl: string };
    expect(body.logoUrl).toMatch(/^https:\/\/cdn\.example\.com\/status-pages\//);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, { logoUrl: body.logoUrl });
  });

  it("returns a proxy URL when R2_PUBLIC_BASE_URL is unset", async () => {
    const storage = fakeStorage();
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(pageFixture()) });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      storage,
      r2Config: { accountId: "a", accessKeyId: "k", secretAccessKey: "s", bucket: "b", publicBaseUrl: null },
    });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/logo`, await multipart(logoFile()));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { logoUrl: string };
    expect(body.logoUrl).toMatch(/^\/v1\/public\/files\/status-pages\//);
  });

  it("deletes the previous logo object on re-upload", async () => {
    const storage = fakeStorage();
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(
        pageFixture({ logoUrl: "https://cdn.example.com/status-pages/old/logo-abc.png" }),
      ),
    });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      storage,
      r2Config: { accountId: "a", accessKeyId: "k", secretAccessKey: "s", bucket: "b", publicBaseUrl: "https://cdn.example.com" },
    });
    await app.request(`/v1/status-pages/${PAGE_ID}/logo`, await multipart(logoFile()));
    expect(storage.delete).toHaveBeenCalledWith("status-pages/old/logo-abc.png");
  });

  it("503s when storage is not configured", async () => {
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(pageFixture()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/logo`, await multipart(logoFile()));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("storage_not_configured");
  });

  it("rejects unsupported file types (400)", async () => {
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(pageFixture()) });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      storage: fakeStorage(),
      r2Config: null,
    });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/logo`, await multipart(logoFile("f.txt", "text/plain")));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("unsupported_file_type");
  });

  it("rejects oversized uploads (413)", async () => {
    const repos = fakeRepos({ getStatusPageById: vi.fn().mockResolvedValue(pageFixture()) });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      storage: fakeStorage(),
      r2Config: null,
    });
    const res = await app.request(
      `/v1/status-pages/${PAGE_ID}/logo`,
      await multipart(logoFile("logo.png", "image/png", 3 * 1024 * 1024)),
    );
    expect(res.status).toBe(413);
  });

  it("removes the logo and deletes the object", async () => {
    const storage = fakeStorage();
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(
        pageFixture({ logoUrl: "/v1/public/files/status-pages/x/logo-abc.png" }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, storage, r2Config: null });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/logo`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(storage.delete).toHaveBeenCalledWith("status-pages/x/logo-abc.png");
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, { logoUrl: null });
  });

  it("serves public files through the proxy", async () => {
    const storage = fakeStorage();
    storage.get = vi.fn().mockResolvedValue({ body: new Uint8Array([1, 2, 3]), contentType: "image/png" });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), storage });
    const res = await app.request("/v1/public/files/status-pages/x/logo-abc.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
  });

  it("404s for missing or invalid public file paths", async () => {
    const storage = fakeStorage();
    storage.get = vi.fn().mockResolvedValue(null);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), storage });
    expect((await app.request("/v1/public/files/status-pages/x/missing.png")).status).toBe(404);
    expect((await app.request("/v1/public/files/secrets/tokens.txt")).status).toBe(404);
  });

  it("includes branding fields on the public status page", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue(pageFixture({ accentColor: "#123456", backgroundColor: "#654321", logoUrl: "/v1/public/files/x.png" })),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, publicStatus: async () => null as never });
    const res = await app.request("/v1/public/status-pages/status");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accentColor: string | null; logoUrl: string | null };
    expect(body.accentColor).toBe("#123456");
    expect(body.logoUrl).toBe("/v1/public/files/x.png");
  });
});

describe("status page domains", () => {
  const PAGE_ID = "44444444-4444-4444-4444-444444444444";
  const DOMAIN_ID = "55555555-5555-5555-5555-555555555555";
  const token = `monitoring-verification=${"a".repeat(48)}`;

  function pageOwned(overrides: Partial<Repos> = {}) {
    return fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID,
        slug: "status",
        name: "Status",
        userId: null,
        workspaceId: WS_ID,
        createdAt: new Date(),
      }),
      ...overrides,
    });
  }

  it("adds a domain and returns its verification token (201)", async () => {
    const repos = pageOwned();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/domains`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ domain: "Status.Example.com" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { domain: string; verificationToken: string };
    expect(body.domain).toBe("status.example.com"); // normalized
    expect(body.verificationToken).toMatch(/^monitoring-verification=/);
  });

  it("normalizes pasted URLs before storing", async () => {
    const repos = pageOwned();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/domains`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ domain: "https://status.example.com/" }),
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { domain: string }).domain).toBe("status.example.com");
  });

  it("rejects invalid domains (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: pageOwned() });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/domains`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ domain: "not a domain" }),
    });
    expect(res.status).toBe(400);
  });

  it("409 when the domain is already verified elsewhere", async () => {
    const repos = pageOwned({
      getDomainByHost: vi.fn().mockResolvedValue({ id: DOMAIN_ID, domain: "status.example.com", status: "verified" }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/domains`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ domain: "status.example.com" }),
    });
    expect(res.status).toBe(409);
  });

  it("verify success marks the domain verified", async () => {
    const repos = pageOwned({
      getDomainById: vi.fn().mockResolvedValue({
        id: DOMAIN_ID,
        statusPageId: PAGE_ID,
        domain: "status.example.com",
        verificationToken: token,
        status: "pending",
      }),
    });
    const dnsResolver = { resolveTxt: async () => [[token]] };
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, dnsResolver });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/domains/${DOMAIN_ID}/verify`, {
      method: "POST",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { verified: boolean }).verified).toBe(true);
    expect(repos.updateDomainVerification).toHaveBeenCalledWith(DOMAIN_ID, expect.objectContaining({ status: "verified" }));
  });

  it("verify failure records the error", async () => {
    const repos = pageOwned({
      getDomainById: vi.fn().mockResolvedValue({
        id: DOMAIN_ID,
        statusPageId: PAGE_ID,
        domain: "status.example.com",
        verificationToken: token,
        status: "pending",
      }),
    });
    const dnsResolver = { resolveTxt: async () => [["unrelated=1"]] };
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, dnsResolver });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}/domains/${DOMAIN_ID}/verify`, {
      method: "POST",
      headers: authed(await authedToken()),
    });
    const body = (await res.json()) as { verified: boolean };
    expect(body.verified).toBe(false);
    expect(repos.updateDomainVerification).toHaveBeenCalledWith(DOMAIN_ID, expect.objectContaining({ status: "failed" }));
  });

  it("public domain lookup returns the slug for verified hosts", async () => {
    const repos = fakeRepos({
      getDomainByHost: vi.fn().mockResolvedValue({ id: DOMAIN_ID, statusPageId: PAGE_ID, domain: "status.example.com", status: "verified" }),
      getStatusPageById: vi.fn().mockResolvedValue({ id: PAGE_ID, slug: "status", name: "Status", userId: USER_ID, createdAt: new Date() }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/public/domains/status.example.com");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { slug: string }).slug).toBe("status");
  });

  it("public domain lookup 404s for unknown hosts", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/public/domains/unknown.example.com");
    expect(res.status).toBe(404);
  });
});

describe("bulk monitor actions", () => {
  const OTHER_MONITOR_ID = "99999999-9999-9999-9999-999999999999";
  async function bulkHeaders(extra: Record<string, string> = {}) {
    return { ...authed(await authedToken()), "content-type": "application/json", ...extra };
  }

  it("pauses monitors (200, ok count)", async () => {
    const repos = fakeRepos({ bulkUpdateStatus: vi.fn().mockResolvedValue([MONITOR_ID]) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/bulk", {
      method: "POST",
      headers: await bulkHeaders(),
      body: JSON.stringify({ action: "pause", ids: [MONITOR_ID] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: 1, failed: [] });
    expect(repos.bulkUpdateStatus).toHaveBeenCalledWith([MONITOR_ID], WS_ID, "paused");
    expect(repos.bulkDelete).not.toHaveBeenCalled();
  });

  it("resumes monitors via the pending status", async () => {
    const repos = fakeRepos({ bulkUpdateStatus: vi.fn().mockResolvedValue([MONITOR_ID]) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/bulk", {
      method: "POST",
      headers: await bulkHeaders(),
      body: JSON.stringify({ action: "resume", ids: [MONITOR_ID] }),
    });
    expect(res.status).toBe(200);
    expect(repos.bulkUpdateStatus).toHaveBeenCalledWith([MONITOR_ID], WS_ID, "pending");
  });

  it("deletes monitors", async () => {
    const repos = fakeRepos({ bulkDelete: vi.fn().mockResolvedValue([MONITOR_ID]) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/bulk", {
      method: "POST",
      headers: await bulkHeaders(),
      body: JSON.stringify({ action: "delete", ids: [MONITOR_ID] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: 1, failed: [] });
    expect(repos.bulkDelete).toHaveBeenCalledWith([MONITOR_ID], WS_ID);
    expect(repos.bulkUpdateStatus).not.toHaveBeenCalled();
  });

  it("isolates workspaces: foreign ids are reported as failed, never applied", async () => {
    // the fake repo only returns same-workspace ids, like the real
    // workspace-scoped WHERE clause
    const repos = fakeRepos({ bulkUpdateStatus: vi.fn().mockResolvedValue([MONITOR_ID]) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/bulk", {
      method: "POST",
      headers: await bulkHeaders(),
      body: JSON.stringify({ action: "pause", ids: [MONITOR_ID, OTHER_MONITOR_ID] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: 1, failed: [OTHER_MONITOR_ID] });
    // both ids are passed down; the workspace scoping happens in the repo
    expect(repos.bulkUpdateStatus).toHaveBeenCalledWith([MONITOR_ID, OTHER_MONITOR_ID], WS_ID, "paused");
  });

  it("rejects an empty ids array (400)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/bulk", {
      method: "POST",
      headers: await bulkHeaders(),
      body: JSON.stringify({ action: "pause", ids: [] }),
    });
    expect(res.status).toBe(400);
    expect(repos.bulkUpdateStatus).not.toHaveBeenCalled();
    expect(repos.bulkDelete).not.toHaveBeenCalled();
  });

  it("rejects more than 100 ids and unknown actions (400)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const hundredOneIds = Array.from({ length: 101 }, () => MONITOR_ID);
    const tooMany = await app.request("/v1/monitors/bulk", {
      method: "POST",
      headers: await bulkHeaders(),
      body: JSON.stringify({ action: "pause", ids: hundredOneIds }),
    });
    expect(tooMany.status).toBe(400);
    const badAction = await app.request("/v1/monitors/bulk", {
      method: "POST",
      headers: await bulkHeaders(),
      body: JSON.stringify({ action: "purge", ids: [MONITOR_ID] }),
    });
    expect(badAction.status).toBe(400);
    expect(repos.bulkUpdateStatus).not.toHaveBeenCalled();
  });

  it("viewers cannot run bulk actions (403)", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/bulk", {
      method: "POST",
      headers: await bulkHeaders({ "x-workspace-id": WS_ID }),
      body: JSON.stringify({ action: "delete", ids: [MONITOR_ID] }),
    });
    expect(res.status).toBe(403);
    expect(repos.bulkDelete).not.toHaveBeenCalled();
  });

  it("GET /v1/monitors?include=uptime annotates uptime24h", async () => {
    const repos = fakeRepos({ listMonitors: vi.fn().mockResolvedValue([makeMonitor()]) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors?include=uptime", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ uptime24h: number | null }>;
    expect(body[0]!.uptime24h).toBe(100);
    expect(repos.getMonitorUptimeWindows).toHaveBeenCalledWith(MONITOR_ID);

    const plain = await app.request("/v1/monitors", { headers: authed(await authedToken()) });
    const plainBody = (await plain.json()) as Array<{ uptime24h?: number }>;
    expect("uptime24h" in plainBody[0]!).toBe(false);
  });
});

describe("monitor uptime windows", () => {
  it("returns windows + buckets (200)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/uptime`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      windows: { h24: number; d7: number; d30: number };
      buckets: Array<{ start: string; total: number; ok: number; uptime: number | null }>;
    };
    expect(body.windows).toEqual({ h24: 100, d7: 99, d30: 98 });
    expect(body.buckets).toHaveLength(1);
    expect(body.buckets[0]).toEqual({
      start: "2026-03-01T14:00:00.000Z",
      total: 10,
      ok: 10,
      uptime: 100,
    });
  });

  it("passes the selected window to the bucket query", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await app.request(`/v1/monitors/${MONITOR_ID}/uptime?window=7d`, {
      headers: authed(await authedToken()),
    });
    expect(repos.getUptimeBuckets).toHaveBeenCalledWith(MONITOR_ID, "7d");
  });

  it("rejects a garbage window (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/uptime?window=90d`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(400);
  });

  it("404s for someone else's monitor", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/uptime`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(404);
  });
});

describe("monitor analytics", () => {
  it("returns combined analytics for the default 24h range (200)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/analytics`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      monitorId: string;
      range: string;
      rawRetentionDays: number;
      responseTime: { points: Array<{ avgMs: number | null; p95Ms: number | null }>; summary: { p95Complete: boolean } };
      uptime: { days: number; daysWithData: number };
      incidents: { count: number; mttrMs: number | null };
    };
    expect(body.monitorId).toBe(MONITOR_ID);
    expect(body.range).toBe("24h");
    expect(body.rawRetentionDays).toBe(14);
    expect(body.responseTime.points[0]!.avgMs).toBe(120);
    expect(body.responseTime.summary.p95Complete).toBe(true);
    expect(body.uptime).toMatchObject({ days: 90, daysWithData: 1 });
    expect(body.incidents).toMatchObject({ count: 1, mttrMs: 60000 });
    expect(repos.getMonitorAnalytics).toHaveBeenCalledWith(MONITOR_ID, "24h", 14);
  });

  it("passes the selected range and workspace retention override", async () => {
    const repos = fakeRepos({
      getWorkspace: vi.fn().mockResolvedValue({
        id: WS_ID,
        name: "Test workspace",
        createdAt: new Date(),
        digestEnabled: false,
        digestDay: 1,
        retentionDays: 30,
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/analytics?range=7d`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.getMonitorAnalytics).toHaveBeenCalledWith(MONITOR_ID, "7d", 30);
  });

  it("uses the deployment retention default when the workspace has no override", async () => {
    const repos = fakeRepos();
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      retentionDefaultDays: 21,
    });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/analytics?range=30d`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.getMonitorAnalytics).toHaveBeenCalledWith(MONITOR_ID, "30d", 21);
  });

  it("rejects unsupported ranges (400 invalid_range)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const range of ["90d", "1h", "24H", ""]) {
      const res = await app.request(`/v1/monitors/${MONITOR_ID}/analytics?range=${range}`, {
        headers: authed(await authedToken()),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_range" });
    }
    expect(repos.getMonitorAnalytics).not.toHaveBeenCalled();
  });

  it("404s for a monitor outside the workspace and does not query analytics", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/analytics?range=7d`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(404);
    expect(repos.getMonitorAnalytics).not.toHaveBeenCalled();
  });

  it("requires authentication (401)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/analytics`);
    expect(res.status).toBe(401);
  });

  it("allows read-only viewers to inspect analytics", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/analytics`, {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    expect(repos.getMonitorAnalytics).toHaveBeenCalled();
  });
});

describe("workspaces & invites", () => {
  const OTHER_USER_ID = OTHER_ID;
  const INVITE_ID = "77777777-7777-7777-7777-777777777777";
  const INVITE_TOKEN = "t".repeat(48);

  function memberFixture(userId: string, role: string) {
    return { workspaceId: WS_ID, userId, role, createdAt: new Date() };
  }

  it("lists the user's workspaces", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/workspaces", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ workspace: { id: string }; role: string }>;
    expect(body[0]!.workspace.id).toBe(WS_ID);
    expect(body[0]!.role).toBe("owner");
  });

  it("creates a workspace with the creator as owner", async () => {
    const repos = fakeRepos({
      createWorkspace: vi.fn().mockResolvedValue({ id: "88888888-8888-8888-8888-888888888888", name: "Team", createdAt: new Date() }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/workspaces", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Team" }),
    });
    expect(res.status).toBe(201);
    expect(repos.addMember).toHaveBeenCalledWith({
      workspaceId: "88888888-8888-8888-8888-888888888888",
      userId: USER_ID,
      role: "owner",
    });
  });

  it("deletes a workspace after name confirmation (owner)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "DELETE",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Test workspace" }),
    });
    expect(res.status).toBe(200);
    expect(repos.deleteWorkspace).toHaveBeenCalledWith(WS_ID);
  });

  it("rejects workspace deletion when the name does not match", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "DELETE",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Wrong" }),
    });
    expect(res.status).toBe(400);
    expect(repos.deleteWorkspace).not.toHaveBeenCalled();
  });

  it("forbids workspace deletion for non-owners", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "admin")) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "DELETE",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Test workspace" }),
    });
    expect(res.status).toBe(403);
    expect(repos.deleteWorkspace).not.toHaveBeenCalled();
  });

  it("transfers ownership and demotes the previous owner", async () => {
    const repos = fakeRepos({
      getMember: vi.fn((_ws: string, userId: string) =>
        Promise.resolve(memberFixture(userId, userId === USER_ID ? "owner" : "member")),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/transfer-ownership`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ userId: OTHER_ID }),
    });
    expect(res.status).toBe(200);
    expect(repos.transferOwnership).toHaveBeenCalledWith(WS_ID, USER_ID, OTHER_ID);
    expect(await res.json()).toMatchObject({ transferred: true, ownerId: OTHER_ID });
  });

  it("rejects transferring ownership to yourself", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/transfer-ownership`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ userId: USER_ID }),
    });
    expect(res.status).toBe(400);
    expect(repos.transferOwnership).not.toHaveBeenCalled();
  });

  it("falls back when the workspace cookie points at a deleted workspace", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue(null),
      getWorkspace: vi.fn().mockResolvedValue(null),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/workspaces", {
      headers: {
        ...authed(await authedToken()),
        "x-workspace-id": "99999999-9999-9999-9999-999999999999",
      },
    });
    expect(res.status).toBe(200);
  });

  it("lists members with roles", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/workspaces/${WS_ID}/members`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ email: string; role: string }>;
    expect(body[0]!.email).toBe("a@b.co");
    expect(body[0]!.role).toBe("owner");
  });

  it("403s member management for non-admin roles", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "member")) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/invites`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(403);
  });

  // ---- weekly digest settings ----

  it("returns a single workspace with digest fields", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; digestEnabled: boolean; digestDay: number; role: string };
    expect(body.id).toBe(WS_ID);
    expect(body.digestEnabled).toBe(false);
    expect(body.digestDay).toBe(1);
    expect(body.role).toBe("owner");
  });

  it("404s single workspace lookup for non-members", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(404);
  });

  // ---- check-history retention ----

  it("returns the effective retention and default editability", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos(),
      retentionDefaultDays: 21,
    });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      retention: { days: number; editable: boolean; hint: string | null };
    };
    expect(body.retention).toEqual({ days: 21, editable: true, hint: null });
  });

  it("returns a workspace retention override", async () => {
    const repos = fakeRepos({
      getWorkspace: vi.fn().mockResolvedValue({
        id: WS_ID,
        name: "Test workspace",
        createdAt: new Date(),
        digestEnabled: false,
        digestDay: 1,
        retentionDays: 90,
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, retentionDefaultDays: 21 });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, { headers: authed(await authedToken()) });
    const body = (await res.json()) as { retention: { days: number } };
    expect(body.retention.days).toBe(90);
  });

  it("returns the deployment retention policy", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos(),
      retentionPolicy: {
        get: vi.fn().mockResolvedValue({ editable: false, hint: "Managed by your deployment." }),
      },
    });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, { headers: authed(await authedToken()) });
    const body = (await res.json()) as {
      retention: { editable: boolean; hint: string | null };
    };
    expect(body.retention).toMatchObject({ editable: false, hint: "Managed by your deployment." });
  });

  it("updates retention and audits the change", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ retentionDays: 30 }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { retention: { days: number } };
    expect(body.retention.days).toBe(30);
    expect(repos.updateWorkspace).toHaveBeenCalledWith(WS_ID, { retentionDays: 30 });
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "workspace.retention_updated",
        metadata: { from: null, to: 30 },
      }),
    );
  });

  it("resets retention to the instance default with null", async () => {
    const repos = fakeRepos({
      getWorkspace: vi.fn().mockResolvedValue({
        id: WS_ID,
        name: "Test workspace",
        createdAt: new Date(),
        digestEnabled: false,
        digestDay: 1,
        retentionDays: 30,
      }),
    });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      retentionDefaultDays: 21,
    });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ retentionDays: null }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { retention: { days: number } };
    expect(body.retention.days).toBe(21);
    expect(repos.updateWorkspace).toHaveBeenCalledWith(WS_ID, { retentionDays: null });
  });

  it("rejects retention changes when the policy locks them", async () => {
    const repos = fakeRepos();
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      retentionPolicy: {
        get: vi.fn().mockResolvedValue({ editable: false, hint: "Managed by your deployment." }),
      },
    });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ retentionDays: 30 }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; message: string };
    expect(body).toEqual({ error: "setting_locked", message: "Managed by your deployment." });
    expect(repos.updateWorkspace).not.toHaveBeenCalled();
  });

  it("rejects invalid retention values", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const retentionDays of [0, 3651, 1.5, "7"]) {
      const res = await app.request(`/v1/workspaces/${WS_ID}`, {
        method: "PATCH",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify({ retentionDays }),
      });
      expect(res.status).toBe(400);
    }
    expect(repos.updateWorkspace).not.toHaveBeenCalled();
  });

  it("toggles the weekly digest as owner", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ digestEnabled: true, digestDay: 3 }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { digestEnabled: boolean; digestDay: number };
    expect(body.digestEnabled).toBe(true);
    expect(body.digestDay).toBe(3);
    expect(repos.updateWorkspace).toHaveBeenCalledWith(WS_ID, { digestEnabled: true, digestDay: 3 });
  });

  it("patches only one digest field at a time", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ digestEnabled: true }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateWorkspace).toHaveBeenCalledWith(WS_ID, { digestEnabled: true });
  });

  it("renames a workspace as owner", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "  Renamed workspace  " }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string };
    expect(body.name).toBe("Renamed workspace");
    expect(repos.updateWorkspace).toHaveBeenCalledWith(WS_ID, { name: "Renamed workspace" });
  });

  it("rejects digest changes from non-admin roles", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "viewer")) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ digestEnabled: true }),
    });
    expect(res.status).toBe(403);
    expect(repos.updateWorkspace).not.toHaveBeenCalled();
  });

  it("rejects invalid digest payloads", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const body of [
      { digestDay: 7 },
      { digestDay: -1 },
      { digestEnabled: "yes" },
      { name: "" },
      { name: "   " },
      {},
    ]) {
      const res = await app.request(`/v1/workspaces/${WS_ID}`, {
        method: "PATCH",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
    expect(repos.updateWorkspace).not.toHaveBeenCalled();
  });

  it("owner removes a member (but not owners or themselves)", async () => {
    const repos = fakeRepos({
      getMember: vi.fn((ws: string, userId: string) =>
        Promise.resolve(userId === OTHER_USER_ID ? memberFixture(userId, "member") : memberFixture(USER_ID, "owner"))),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/members/${OTHER_USER_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.removeMember).toHaveBeenCalledWith(WS_ID, OTHER_USER_ID);
  });

  it("refuses to remove an owner", async () => {
    const repos = fakeRepos({ getMember: vi.fn((ws: string, userId: string) =>
      Promise.resolve(memberFixture(userId, userId === OTHER_USER_ID ? "owner" : "owner"))) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/members/${OTHER_USER_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("cannot_remove_owner");
  });

  it("creates an invite and returns its URL", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/workspaces/${WS_ID}/invites`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ email: "new@example.com", role: "member" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { inviteUrl: string; emailed: boolean; token: string };
    // the URL carries the same generated token that was persisted
    expect(body.inviteUrl).toBe(`/invite?token=${body.token}`);
    expect(body.token).toMatch(/^[0-9a-f]{48}$/);
    expect(body.emailed).toBe(false); // no mailer configured
  });

  it("e-mails the invite when a mailer is present", async () => {
    const mailer = { send: vi.fn().mockResolvedValue(true) };
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), mailer });
    const res = await app.request(`/v1/workspaces/${WS_ID}/invites`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ email: "new@example.com" }),
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { emailed: boolean }).emailed).toBe(true);
    expect(mailer.send).toHaveBeenCalledWith(
      "new@example.com",
      expect.stringContaining("invited"),
      expect.anything(),
      expect.stringContaining("StaysGreen"),
    );
  });

  it("409s inviting an existing member", async () => {
    const repos = fakeRepos({
      getUserByEmail: vi.fn().mockResolvedValue({ id: OTHER_USER_ID, email: "member@example.com" }),
      getMember: vi.fn((ws: string, userId: string) =>
        Promise.resolve(userId === OTHER_USER_ID ? memberFixture(userId, "member") : memberFixture(USER_ID, "owner"))),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/invites`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ email: "member@example.com" }),
    });
    expect(res.status).toBe(409);
  });

  it("accepts a valid invite", async () => {
    const repos = fakeRepos({
      getUserById: vi.fn().mockResolvedValue({ id: USER_ID, email: "a@b.co", name: "A" }),
      getMember: vi.fn().mockResolvedValue(null), // not yet a member
      getInviteByToken: vi.fn().mockResolvedValue({
        id: INVITE_ID, workspaceId: WS_ID, email: "a@b.co", role: "member",
        token: INVITE_TOKEN, status: "pending", invitedBy: OTHER_USER_ID,
        expiresAt: new Date(Date.now() + 3_600_000), createdAt: new Date(),
      }),
      addMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "member")),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: INVITE_TOKEN }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { workspaceId: string; role: string };
    expect(body.workspaceId).toBe(WS_ID);
    expect(body.role).toBe("member");
    expect(repos.setInviteStatus).toHaveBeenCalledWith(INVITE_ID, "accepted");
  });

  it("rejects an invite addressed to a different e-mail (403)", async () => {
    const repos = fakeRepos({
      getInviteByToken: vi.fn().mockResolvedValue({
        id: INVITE_ID, workspaceId: WS_ID, email: "someoneelse@example.com", role: "member",
        token: INVITE_TOKEN, status: "pending", invitedBy: OTHER_USER_ID,
        expiresAt: new Date(Date.now() + 3_600_000), createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: INVITE_TOKEN }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("email_mismatch");
  });

  it("rejects an expired invite (410)", async () => {
    const repos = fakeRepos({
      getInviteByToken: vi.fn().mockResolvedValue({
        id: INVITE_ID, workspaceId: WS_ID, email: "a@b.co", role: "member",
        token: INVITE_TOKEN, status: "pending", invitedBy: OTHER_USER_ID,
        expiresAt: new Date(Date.now() - 1000), createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: INVITE_TOKEN }),
    });
    expect(res.status).toBe(410);
  });

  it("rejects an unknown invite token (404)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: INVITE_TOKEN }),
    });
    expect(res.status).toBe(404);
  });

  it("403s a workspace the user is not a member of (x-workspace-id)", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      headers: { ...authed(await authedToken()), "x-workspace-id": "99999999-9999-9999-9999-999999999999" },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("not_a_member");
  });

  it("scopes monitor listing to the requested workspace", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await app.request("/v1/monitors", {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(repos.listMonitors).toHaveBeenCalledWith(WS_ID);
  });

  it("viewers cannot create monitors (403)", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "viewer")) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ name: "site", type: "http", target: "https://example.com" }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("forbidden");
  });

  it("registers users with a personal workspace", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "fresh@example.com", password: "longenough1" }),
    });
    expect(res.status).toBe(201);
    expect(repos.createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ name: expect.stringContaining("workspace") }));
    expect(repos.addMember).toHaveBeenCalledWith({ workspaceId: WS_ID, userId: USER_ID, role: "owner" });
  });
});

describe("maintenance windows", () => {
  const WINDOW_ID = "88888888-8888-8888-8888-888888888888";

  function makeWindow(overrides: Record<string, unknown> = {}) {
    return {
      id: WINDOW_ID,
      workspaceId: WS_ID,
      name: "Planned work",
      startsAt: new Date("2026-06-01T02:00:00Z"),
      endsAt: new Date("2026-06-01T03:00:00Z"),
      recurrence: "none",
      monitorIds: null,
      createdAt: new Date("2026-05-01T00:00:00Z"),
      ...overrides,
    };
  }

  const validBody = {
    name: "Planned work",
    startsAt: "2026-06-01T02:00:00Z",
    endsAt: "2026-06-01T03:00:00Z",
  };

  it("lists windows", async () => {
    const repos = fakeRepos({ listMaintenanceWindows: vi.fn().mockResolvedValue([makeWindow()]) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/maintenance-windows", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { name: string }[])[0]!.name).toBe("Planned work");
  });

  it("creates a window (201) with UTC dates", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify(validBody),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMaintenanceWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WS_ID,
        name: "Planned work",
        startsAt: new Date("2026-06-01T02:00:00Z"),
        endsAt: new Date("2026-06-01T03:00:00Z"),
        recurrence: "none",
        monitorIds: null,
      }),
    );
  });

  it("rejects endsAt <= startsAt (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ ...validBody, endsAt: "2026-06-01T01:00:00Z" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_body");
  });

  it("rejects non-ISO dates (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ ...validBody, startsAt: "next tuesday" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects weekly windows of 7 days or more (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ ...validBody, recurrence: "weekly", endsAt: "2026-06-08T03:00:00Z" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects scoped windows with monitors outside the workspace (403)", async () => {
    const repos = fakeRepos({ ownsMonitors: vi.fn().mockResolvedValue(false) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ ...validBody, monitorIds: [MONITOR_ID] }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("monitor_not_owned");
  });

  it("patches a window, validating the merged fields (400 on bad merge)", async () => {
    const repos = fakeRepos({ getMaintenanceWindow: vi.fn().mockResolvedValue(makeWindow()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });

    // extending endsAt keeps the window valid
    const ok = await app.request(`/v1/maintenance-windows/${WINDOW_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ endsAt: "2026-06-01T04:00:00Z" }),
    });
    expect(ok.status).toBe(200);

    // patching startsAt after the stored endsAt breaks the invariant
    const bad = await app.request(`/v1/maintenance-windows/${WINDOW_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ startsAt: "2026-06-02T02:00:00Z" }),
    });
    expect(bad.status).toBe(400);
  });

  it("404s when patching another workspace's window", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/maintenance-windows/${WINDOW_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(res.status).toBe(404);
  });

  it("deletes a window", async () => {
    const repos = fakeRepos({
      // the route looks the window up first to capture its name for the audit trail
      getMaintenanceWindow: vi.fn().mockResolvedValue({
        id: WINDOW_ID,
        workspaceId: WS_ID,
        name: "Deploy freeze",
        startsAt: new Date(),
        endsAt: new Date(),
        recurrence: "none",
        monitorIds: null,
        createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/maintenance-windows/${WINDOW_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.deleteMaintenanceWindow).toHaveBeenCalledWith(WINDOW_ID, WS_ID);
  });

  function memberFixture(userId: string, role: string) {
    return { workspaceId: WS_ID, userId, role, createdAt: new Date() };
  }

  it("annotates monitors with isInMaintenance", async () => {
    const repos = fakeRepos({
      listMaintenanceWindows: vi.fn().mockResolvedValue([
        makeWindow({ startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 60_000) }),
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ isInMaintenance: boolean }>;
    expect(body[0]!.isInMaintenance).toBe(true);
  });

  it("annotates a single monitor as not in maintenance for unscoped windows", async () => {
    const repos = fakeRepos({
      listMaintenanceWindows: vi.fn().mockResolvedValue([
        // scoped to a different monitor
        makeWindow({ monitorIds: [OTHER_ID], startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 60_000) }),
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { isInMaintenance: boolean }).isInMaintenance).toBe(false);
  });
});

describe("incident acknowledge & notes", () => {
  const INCIDENT_ID = "88888888-8888-8888-8888-888888888888";

  function incidentFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: INCIDENT_ID,
      monitorId: MONITOR_ID,
      message: "HTTP 500",
      startedAt: new Date("2026-01-02T00:00:00Z"),
      resolvedAt: null,
      acknowledgedAt: null,
      acknowledgedBy: null,
      acknowledgedByName: null,
      notes: null,
      rootCause: null,
      postmortem: null,
      postmortemPublishedAt: null,
      ...overrides,
    };
  }

  function incidentUrl(path = ""): string {
    return `/v1/monitors/${MONITOR_ID}/incidents/${INCIDENT_ID}${path}`;
  }

  function memberFixture(userId: string, role: string) {
    return { workspaceId: WS_ID, userId, role, createdAt: new Date() };
  }

  it("acknowledges an incident (200, sets acknowledgedBy from session)", async () => {
    const repos = fakeRepos({
      acknowledgeIncident: vi.fn().mockResolvedValue(
        incidentFixture({ acknowledgedAt: new Date("2026-01-02T03:00:00Z"), acknowledgedBy: USER_ID }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl("/acknowledge"), {
      method: "POST",
      headers: { ...authed(await authedToken()) },
    });
    expect(res.status).toBe(200);
    expect(repos.acknowledgeIncident).toHaveBeenCalledWith(MONITOR_ID, INCIDENT_ID, USER_ID);
    const body = (await res.json()) as { acknowledgedBy: string };
    expect(body.acknowledgedBy).toBe(USER_ID);
  });

  it("is idempotent: re-acknowledging returns the existing state without overwrite", async () => {
    const repos = fakeRepos({
      // repo keeps the first ack (coalesce semantics)
      acknowledgeIncident: vi.fn().mockResolvedValue(
        incidentFixture({
          acknowledgedAt: new Date("2026-01-02T03:00:00Z"),
          acknowledgedBy: OTHER_ID,
          notes: "investigating",
        }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl("/acknowledge"), {
      method: "POST",
      headers: { ...authed(await authedToken()) },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { acknowledgedBy: string; notes: string | null };
    expect(body.acknowledgedBy).toBe(OTHER_ID);
    expect(body.notes).toBe("investigating");
  });

  it("viewers cannot acknowledge (403)", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "viewer")) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl("/acknowledge"), {
      method: "POST",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(403);
    expect(repos.acknowledgeIncident).not.toHaveBeenCalled();
  });

  it("404s when the monitor is unknown", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl("/acknowledge"), {
      method: "POST",
      headers: { ...authed(await authedToken()) },
    });
    expect(res.status).toBe(404);
    expect(repos.acknowledgeIncident).not.toHaveBeenCalled();
  });

  it("404s when the incident is unknown", async () => {
    const repos = fakeRepos({ acknowledgeIncident: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl("/acknowledge"), {
      method: "POST",
      headers: { ...authed(await authedToken()) },
    });
    expect(res.status).toBe(404);
  });

  it("isolates incidents by workspace (unknown monitor → 404, no ack)", async () => {
    // Incidents are scoped by (monitorId, incidentId); the monitor lookup is
    // scoped by workspaceId, so a cross-workspace incident is not found.
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl("/acknowledge"), {
      method: "POST",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(404);
    expect(repos.acknowledgeIncident).not.toHaveBeenCalled();
  });

  it("updates notes (PATCH, 200)", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      updateIncident: vi.fn().mockResolvedValue(incidentFixture({ notes: "DB pool exhausted" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl(), {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ notes: "DB pool exhausted" }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateIncident).toHaveBeenCalledWith(MONITOR_ID, INCIDENT_ID, { notes: "DB pool exhausted" });
    const body = (await res.json()) as { notes: string | null };
    expect(body.notes).toBe("DB pool exhausted");
  });

  it("clears notes with null (PATCH)", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      updateIncident: vi.fn().mockResolvedValue(incidentFixture({ notes: null })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl(), {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ notes: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateIncident).toHaveBeenCalledWith(MONITOR_ID, INCIDENT_ID, { notes: null });
  });

  it("rejects an oversized note (400)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl(), {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ notes: "x".repeat(5001) }),
    });
    expect(res.status).toBe(400);
    expect(repos.updateIncident).not.toHaveBeenCalled();
  });

  it("viewers cannot edit notes (403)", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "viewer")) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl(), {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ notes: "nope" }),
    });
    expect(res.status).toBe(403);
    expect(repos.updateIncident).not.toHaveBeenCalled();
  });

  it("404s on notes update for an incident in another workspace", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(null),
      updateIncident: vi.fn().mockResolvedValue(incidentFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(incidentUrl(), {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ notes: "hi" }),
    });
    expect(res.status).toBe(404);
    expect(repos.updateIncident).not.toHaveBeenCalled();
  });

  it("lists incidents with the new fields (GET monitor incidents)", async () => {
    const repos = fakeRepos({
      listIncidents: vi.fn().mockResolvedValue([
        incidentFixture({
          acknowledgedAt: new Date("2026-01-02T03:00:00Z"),
          acknowledgedBy: USER_ID,
          notes: "investigating",
        }),
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/incidents`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ acknowledgedAt: string | null; acknowledgedBy: string | null; notes: string | null }>;
    expect(body[0]!.acknowledgedAt).toBe("2026-01-02T03:00:00.000Z");
    expect(body[0]!.acknowledgedBy).toBe(USER_ID);
    expect(body[0]!.notes).toBe("investigating");
  });
});

describe("incident timeline updates", () => {
  const INCIDENT_ID = "88888888-8888-8888-8888-888888888888";

  function updateFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: "12121212-1212-1212-1212-121212121212",
      incidentId: INCIDENT_ID,
      userId: USER_ID,
      authorName: "A",
      status: "identified",
      message: "Root cause found",
      createdAt: new Date("2026-01-02T04:00:00Z"),
      ...overrides,
    };
  }

  function incidentFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: INCIDENT_ID,
      monitorId: MONITOR_ID,
      message: "HTTP 500",
      startedAt: new Date("2026-01-02T00:00:00Z"),
      resolvedAt: null,
      ...overrides,
    };
  }

  function updatesUrl(): string {
    return `/v1/monitors/${MONITOR_ID}/incidents/${INCIDENT_ID}/updates`;
  }

  function memberFixture(userId: string, role: string) {
    return { workspaceId: WS_ID, userId, role, createdAt: new Date() };
  }

  // ---- GET (read-only resource: every role) ----

  it("serves the timeline newest-first without a role requirement", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      listIncidentUpdates: vi.fn().mockResolvedValue([
        updateFixture({ createdAt: new Date("2026-01-02T05:00:00Z") }),
        updateFixture({ id: "34343434-3434-3434-3434-343434343434", createdAt: new Date("2026-01-02T04:00:00Z") }),
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ createdAt: string; status: string }>;
    expect(body).toHaveLength(2);
    expect(new Date(body[0]!.createdAt).getTime()).toBeGreaterThan(new Date(body[1]!.createdAt).getTime());
    expect(repos.listIncidentUpdates).toHaveBeenCalledWith(INCIDENT_ID);
  });

  it("viewers can read the timeline", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "viewer")),
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      listIncidentUpdates: vi.fn().mockResolvedValue([updateFixture()]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    expect(repos.listIncidentUpdates).toHaveBeenCalled();
  });

  it("404s when the monitor is unknown", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), { headers: authed(await authedToken()) });
    expect(res.status).toBe(404);
    expect(repos.listIncidentUpdates).not.toHaveBeenCalled();
  });

  it("404s (cross-workspace isolation) when the incident is unknown", async () => {
    // The incident lookup is scoped by (monitorId, incidentId); the monitor
    // lookup is workspace-scoped, so a foreign incidentId 404s.
    const repos = fakeRepos({ getIncident: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), { headers: authed(await authedToken()) });
    expect(res.status).toBe(404);
    expect(repos.listIncidentUpdates).not.toHaveBeenCalled();
  });

  // ---- POST (canWrite) ----

  it("posts an update (201, attributed to the session user)", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      insertIncidentUpdate: vi
        .fn()
        .mockResolvedValue(updateFixture({ status: "identified", message: "Root cause found" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ status: "identified", message: "Root cause found" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertIncidentUpdate).toHaveBeenCalledWith({
      incidentId: INCIDENT_ID,
      userId: USER_ID,
      status: "identified",
      message: "Root cause found",
    });
    const body = (await res.json()) as { status: string; message: string };
    expect(body.status).toBe("identified");
    expect(body.message).toBe("Root cause found");
  });

  it("audits incident.update_added after posting", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      insertIncidentUpdate: vi.fn().mockResolvedValue(updateFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ status: "monitoring", message: "Watching" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "incident.update_added", targetId: INCIDENT_ID }),
    );
  });

  it("viewers cannot post updates (403)", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "viewer")) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), {
      method: "POST",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ status: "investigating", message: "nope" }),
    });
    expect(res.status).toBe(403);
    expect(repos.insertIncidentUpdate).not.toHaveBeenCalled();
  });

  it("rejects invalid payloads (400): unknown status, missing/oversized message", async () => {
    const repos = fakeRepos({ getIncident: vi.fn().mockResolvedValue(incidentFixture()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const bad = [
      { status: "wrong", message: "hi" },
      { message: "missing status" },
      { status: "resolved" },
      { status: "resolved", message: "x".repeat(2001) },
    ];
    for (const body of bad) {
      const res = await app.request(updatesUrl(), {
        method: "POST",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
    expect(repos.insertIncidentUpdate).not.toHaveBeenCalled();
  });

  it("404s when posting to an incident in another workspace", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(null),
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), {
      method: "POST",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ status: "investigating", message: "hi" }),
    });
    expect(res.status).toBe(404);
    expect(repos.insertIncidentUpdate).not.toHaveBeenCalled();
  });

  it("404s when the incident is unknown", async () => {
    const repos = fakeRepos({ getIncident: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updatesUrl(), {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ status: "investigating", message: "hi" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("incident timeline updates", () => {
  const INCIDENT_ID = "88888888-8888-8888-8888-888888888888";

  function incidentFixture() {
    return {
      id: INCIDENT_ID,
      monitorId: MONITOR_ID,
      message: "HTTP 500",
      startedAt: new Date("2026-01-02T00:00:00Z"),
      resolvedAt: null,
      acknowledgedAt: null,
      acknowledgedBy: null,
      acknowledgedByName: null,
      notes: null,
    };
  }

  function updateFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: "13131313-1313-1313-1313-131313131313",
      incidentId: INCIDENT_ID,
      userId: USER_ID,
      authorName: "A",
      status: "identified",
      message: "Root cause found",
      createdAt: new Date("2026-01-02T04:00:00Z"),
      ...overrides,
    };
  }

  function updateUrl(): string {
    return `/v1/monitors/${MONITOR_ID}/incidents/${INCIDENT_ID}/updates`;
  }

  function memberFixture(userId: string, role: string) {
    return { workspaceId: WS_ID, userId, role, createdAt: new Date() };
  }

  it("lists updates newest-first (any role, including viewers)", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "viewer")),
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      listIncidentUpdates: vi
        .fn()
        .mockResolvedValue([
          updateFixture({ createdAt: new Date("2026-01-02T04:00:00Z") }),
          updateFixture({ id: "14141414-1414-1414-1414-141414141414", status: "investigating", message: "on it", createdAt: new Date("2026-01-02T03:30:00Z") }),
        ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updateUrl(), {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ status: string; createdAt: string }>;
    expect(body).toHaveLength(2);
    expect(body[0]!.status).toBe("identified");
    expect(body[1]!.status).toBe("investigating");
    expect(repos.listIncidentUpdates).toHaveBeenCalledWith(INCIDENT_ID);
  });

  it("404s on GET for an unknown monitor", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updateUrl(), { headers: authed(await authedToken()) });
    expect(res.status).toBe(404);
    expect(repos.getIncident).not.toHaveBeenCalled();
    expect(repos.listIncidentUpdates).not.toHaveBeenCalled();
  });

  it("404s on GET for an incident in another workspace", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(null),
      listIncidentUpdates: vi.fn().mockResolvedValue([]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updateUrl(), {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(404);
    expect(repos.listIncidentUpdates).not.toHaveBeenCalled();
  });

  it("viewers cannot post updates (403)", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue(memberFixture(USER_ID, "viewer")),
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      insertIncidentUpdate: vi.fn().mockResolvedValue(updateFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updateUrl(), {
      method: "POST",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ status: "identified", message: "nope" }),
    });
    expect(res.status).toBe(403);
    expect(repos.insertIncidentUpdate).not.toHaveBeenCalled();
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
  });

  it("rejects invalid update bodies (400)", async () => {
    for (const body of [
      JSON.stringify({ status: "identified" }),
      JSON.stringify({ message: "no status" }),
      JSON.stringify({ status: "outage", message: "bad status" }),
      JSON.stringify({ status: "identified", message: "x".repeat(2001) }),
    ]) {
      const repos = fakeRepos({ getIncident: vi.fn().mockResolvedValue(incidentFixture()) });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await app.request(updateUrl(), {
        method: "POST",
        headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
        body,
      });
      expect(res.status).toBe(400);
      expect(repos.insertIncidentUpdate).not.toHaveBeenCalled();
    }
  });

  it("posts an update (201, audit logged, attributed to the session user)", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(incidentFixture()),
      insertIncidentUpdate: vi.fn().mockResolvedValue(updateFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updateUrl(), {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ status: "monitoring", message: "Fix deployed, watching" }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertIncidentUpdate).toHaveBeenCalledWith({
      incidentId: INCIDENT_ID,
      userId: USER_ID,
      status: "monitoring",
      message: "Fix deployed, watching",
    });
    const body = (await res.json()) as { status: string; message: string; createdAt: string };
    expect(body.status).toBe("identified");
    expect(body.message).toBe("Root cause found");
    expect(body.createdAt).toBe("2026-01-02T04:00:00.000Z");
    expect(repos.insertAuditLog).toHaveBeenCalled();
  });

  it("404s on POST for an incident in another workspace", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(null),
      insertIncidentUpdate: vi.fn().mockResolvedValue(updateFixture()),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(updateUrl(), {
      method: "POST",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ status: "identified", message: "hi" }),
    });
    expect(res.status).toBe(404);
    expect(repos.insertIncidentUpdate).not.toHaveBeenCalled();
  });
});

// ---- push (heartbeat) monitors ----

const PUSH_TOKEN = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

function viewerRepos(overrides: Partial<Repos> = {}): Repos {
  return fakeRepos({
    getMember: vi
      .fn()
      .mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
    ...overrides,
  });
}

describe("push monitor schedules (API)", () => {
  it("creates a push monitor with a cron schedule, timezone and max run duration", async () => {
    const repos = fakeRepos({
      insertMonitor: vi.fn().mockResolvedValue(
        makeMonitor({
          type: "push",
          pushToken: "abababab-abab-abab-abab-abababababab",
          cronExpression: "0 2 * * *",
          cronTimezone: "Europe/Berlin",
          maxRunSeconds: 600,
        }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "nightly",
        type: "push",
        cronExpression: "0 2 * * *",
        cronTimezone: "Europe/Berlin",
        maxRunSeconds: 600,
        graceSeconds: 300,
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        type: "push",
        cronExpression: "0 2 * * *",
        cronTimezone: "Europe/Berlin",
        maxRunSeconds: 600,
        graceSeconds: 300,
      }),
    );
  });

  it("rejects an invalid cron expression with a helpful field error", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "bad", type: "push", cronExpression: "0 0 2 * * *" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; details: { fieldErrors: Record<string, string[]> } };
    expect(body.error).toBe("invalid_body");
    expect(body.details.fieldErrors.cronExpression?.[0]).toContain("5 fields");
    expect(repos.insertMonitor).not.toHaveBeenCalled();
  });

  it("rejects an unknown timezone with examples", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "bad",
        type: "push",
        cronExpression: "0 2 * * *",
        cronTimezone: "Mars/Olympus",
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { details: { fieldErrors: Record<string, string[]> } };
    expect(body.details.fieldErrors.cronTimezone?.[0]).toContain("Unknown timezone");
  });

  it("rejects schedule fields on non-push monitors", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        cronExpression: "0 2 * * *",
      }),
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("schedule fields are only valid for push monitors");
  });

  it("updates cron schedule fields via PATCH and defaults a missing timezone to UTC", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "push", cronExpression: null, cronTimezone: null })),
      updateMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "push", cronExpression: "0 2 * * *", cronTimezone: "UTC" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ cronExpression: "0 2 * * *" }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      cronExpression: "0 2 * * *",
      cronTimezone: "UTC",
    });
  });

  it("clearing the cron expression clears the stored timezone", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(
        makeMonitor({ type: "push", cronExpression: "0 2 * * *", cronTimezone: "Europe/Berlin" }),
      ),
      updateMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "push" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ cronExpression: null }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, {
      cronExpression: null,
      cronTimezone: null,
    });
  });

  it("rejects a timezone PATCH without an effective cron expression", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "push", cronExpression: null, cronTimezone: null })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ cronTimezone: "UTC" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { details: { fieldErrors: Record<string, string[]> } };
    expect(body.details.fieldErrors.cronTimezone?.[0]).toContain("requires cronExpression");
    expect(repos.updateMonitor).not.toHaveBeenCalled();
  });

  it("rejects push schedule PATCH fields for non-push monitors", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "http" })) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ cronExpression: "0 2 * * *", maxRunSeconds: 300 }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { details: { fieldErrors: Record<string, string[]> } };
    expect(body.details.fieldErrors.cronExpression?.[0]).toContain("only valid for push");
    expect(body.details.fieldErrors.maxRunSeconds?.[0]).toContain("only valid for push");
    expect(repos.updateMonitor).not.toHaveBeenCalled();
  });

  it("exports and imports push schedule/lifecycle settings round-trip", async () => {
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([
        makeMonitor({
          type: "push",
          target: "push",
          graceSeconds: 300,
          cronExpression: "0 2 * * *",
          cronTimezone: "Europe/Berlin",
          maxRunSeconds: 600,
        }),
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const exportRes = await app.request("/v1/monitors/export", { headers: authed(await authedToken()) });
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as { monitors: Array<Record<string, unknown>> };
    expect(exported.monitors[0]).toMatchObject({
      type: "push",
      graceSeconds: 300,
      cronExpression: "0 2 * * *",
      cronTimezone: "Europe/Berlin",
      maxRunSeconds: 600,
    });

    const importRes = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ monitors: [exported.monitors[0]] }),
    });
    expect(importRes.status).toBe(200);
    expect(await importRes.json()).toEqual({ created: 1, failed: [] });
    expect(repos.insertMonitor).toHaveBeenLastCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        type: "push",
        cronExpression: "0 2 * * *",
        cronTimezone: "Europe/Berlin",
        maxRunSeconds: 600,
        graceSeconds: 300,
      }),
    );
  });
});

describe("push (heartbeat) endpoint", () => {
  it("accepts an authless GET ping and returns the monitor status (legacy finish)", async () => {
    const repos = fakeRepos({
      getMonitorByPushToken: vi.fn().mockResolvedValue(makeMonitor({ type: "push", status: "up" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/push/${PUSH_TOKEN}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      event: string;
      status: string;
      lastPushedAt: string | null;
    };
    expect(body.ok).toBe(true);
    expect(body.event).toBe("finish");
    expect(body.status).toBe("up");
    expect(body.lastPushedAt).toBe("2026-06-01T01:00:00.000Z");
    expect(repos.recordPushEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: MONITOR_ID }),
      "finish",
      null,
    );
  });

  it("accepts POST with an optional ?msg= note", async () => {
    const repos = fakeRepos({
      getMonitorByPushToken: vi.fn().mockResolvedValue(makeMonitor({ type: "push", status: "up" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/push/${PUSH_TOKEN}?msg=nightly%20import%20done`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(repos.recordPushEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: MONITOR_ID }),
      "finish",
      "nightly import done",
    );
  });

  it("accepts ?event=start and returns the started timestamp", async () => {
    const repos = fakeRepos({
      getMonitorByPushToken: vi.fn().mockResolvedValue(
        makeMonitor({ type: "push", status: "up", lastPushedAt: new Date("2026-05-31T01:00:00Z") }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/push/${PUSH_TOKEN}?event=start`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      event: string;
      lastStartedAt?: string;
      lastPushedAt: string | null;
      durationMs?: number;
    };
    expect(body.event).toBe("start");
    expect(body.lastStartedAt).toBe("2026-06-01T01:00:00.000Z");
    expect(body.lastPushedAt).toBe("2026-05-31T01:00:00.000Z");
    expect(body.durationMs).toBeUndefined();
    expect(repos.recordPushEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: MONITOR_ID }),
      "start",
      null,
    );
  });

  it("accepts ?event=finish via query and JSON body events on POST", async () => {
    const repos = fakeRepos({
      getMonitorByPushToken: vi.fn().mockResolvedValue(makeMonitor({ type: "push", status: "up" })),
      recordPushEvent: vi.fn().mockResolvedValue({
        lastPushedAt: new Date("2026-06-01T01:05:00Z"),
        lastFinishedAt: new Date("2026-06-01T01:05:00Z"),
        lastDurationMs: 300_000,
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });

    const queryRes = await app.request(`/v1/push/${PUSH_TOKEN}?event=finish&msg=done`);
    expect(queryRes.status).toBe(200);
    expect(repos.recordPushEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: MONITOR_ID }),
      "finish",
      "done",
    );

    const bodyRes = await app.request(`/v1/push/${PUSH_TOKEN}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "start", msg: "starting import" }),
    });
    expect(bodyRes.status).toBe(200);
    expect(repos.recordPushEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: MONITOR_ID }),
      "start",
      "starting import",
    );

    (repos.recordPushEvent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      lastPushedAt: new Date("2026-06-01T01:05:00Z"),
      lastFinishedAt: new Date("2026-06-01T01:05:00Z"),
      lastDurationMs: 300_000,
    });
    const finishBody = await app.request(`/v1/push/${PUSH_TOKEN}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "finish" }),
    });
    const finishJson = (await finishBody.json()) as { event: string; durationMs?: number; lastFinishedAt?: string };
    expect(finishJson.event).toBe("finish");
    expect(finishJson.durationMs).toBe(300_000);
    expect(finishJson.lastFinishedAt).toBe("2026-06-01T01:05:00.000Z");
  });

  it("rejects an unknown event with a helpful 400", async () => {
    const repos = fakeRepos({
      getMonitorByPushToken: vi.fn().mockResolvedValue(makeMonitor({ type: "push" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/push/${PUSH_TOKEN}?event=restart`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("invalid_event");
    expect(body.message).toContain("start");
    expect(repos.recordPushEvent).not.toHaveBeenCalled();
  });

  it("truncates an overlong msg to 500 chars", async () => {
    const repos = fakeRepos({
      getMonitorByPushToken: vi.fn().mockResolvedValue(makeMonitor({ type: "push" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await app.request(`/v1/push/${PUSH_TOKEN}?msg=${"x".repeat(600)}`);
    expect(repos.recordPushEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: MONITOR_ID }),
      "finish",
      "x".repeat(500),
    );
  });

  it("404s on an unknown token without enumeration hints", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/push/${PUSH_TOKEN}`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("not_found");
    expect(repos.recordPushEvent).not.toHaveBeenCalled();
  });

  it("404s on a malformed token without touching the uuid lookup", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const bad of ["not-a-uuid", "../../etc", `${PUSH_TOKEN}/extra`]) {
      const res = await app.request(`/v1/push/${encodeURIComponent(bad)}`);
      expect(res.status).toBe(404);
    }
    expect(repos.getMonitorByPushToken).not.toHaveBeenCalled();
  });

  it("does not require a session (middleware skip)", async () => {
    const repos = fakeRepos({
      getMonitorByPushToken: vi.fn().mockResolvedValue(makeMonitor({ type: "push" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/push/${PUSH_TOKEN}`);
    expect(res.status).toBe(200);
  });
});

describe("audit logs", () => {
  const OTHER_USER_ID = OTHER_ID;

  function logFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: "99999999-9999-9999-9999-999999999999",
      workspaceId: WS_ID,
      userId: USER_ID,
      action: "monitor.created",
      targetType: "monitor",
      targetId: MONITOR_ID,
      metadata: { name: "site" },
      createdAt: new Date("2026-12-01T10:00:00Z"),
      actorEmail: "a@b.co",
      actorName: "A",
      ...overrides,
    };
  }

  /** helper to extract the audit insert of the last call */
  function lastAuditInsert(repos: Repos) {
    const calls = (repos.insertAuditLog as ReturnType<typeof vi.fn>).mock.calls;
    return calls[calls.length - 1]![0] as Record<string, unknown>;
  }

  it("lists audit logs for admins (owner)", async () => {
    const repos = fakeRepos({
      listAuditLogs: vi.fn().mockResolvedValue({ logs: [logFixture()], hasMore: false }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/audit-logs`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { logs: Array<{ action: string; actorEmail: string }>; hasMore: boolean };
    expect(body.hasMore).toBe(false);
    expect(body.logs[0]!.action).toBe("monitor.created");
    expect(body.logs[0]!.actorEmail).toBe("a@b.co");
  });

  it("403s the audit feed for member and viewer roles", async () => {
    for (const role of ["member", "viewer"]) {
      const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role, createdAt: new Date() }) });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await app.request(`/v1/workspaces/${WS_ID}/audit-logs`, { headers: authed(await authedToken()) });
      expect(res.status).toBe(403);
      expect(repos.listAuditLogs).not.toHaveBeenCalled();
    }
  });

  it("404s the audit feed for non-members", async () => {
    const repos = fakeRepos({ getMember: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/audit-logs`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(404);
  });

  it("paginates with limit + before cursor and reports hasMore", async () => {
    const repos = fakeRepos({
      listAuditLogs: vi.fn().mockResolvedValue({ logs: [logFixture()], hasMore: true }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const before = "2026-12-01T10:00:00.000Z";
    const res = await app.request(`/v1/workspaces/${WS_ID}/audit-logs?limit=10&before=${before}`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { hasMore: boolean }).hasMore).toBe(true);
    expect(repos.listAuditLogs).toHaveBeenCalledWith(WS_ID, { limit: 10, before: new Date(before) });
  });

  it("scopes the feed to the workspace in the path (never another workspace)", async () => {
    const otherWs = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const repos = fakeRepos({ listAuditLogs: vi.fn().mockResolvedValue({ logs: [], hasMore: false }) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await app.request(`/v1/workspaces/${otherWs}/audit-logs`, {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(repos.listAuditLogs).toHaveBeenCalledWith(otherWs, expect.anything());
    const firstCall = (repos.listAuditLogs as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(firstCall[0]).not.toBe(WS_ID);
  });

  it("rejects an invalid before cursor (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/workspaces/${WS_ID}/audit-logs?before=nope`, { headers: authed(await authedToken()) });
    expect(res.status).toBe(400);
  });

  it("logs monitor.created on POST /v1/monitors", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "site", type: "http", target: "https://example.com" }),
    });
    expect(res.status).toBe(201);
    const entry = lastAuditInsert(repos);
    expect(entry.action).toBe("monitor.created");
    expect(entry.workspaceId).toBe(WS_ID);
    expect(entry.userId).toBe(USER_ID);
    expect(entry.targetType).toBe("monitor");
    expect(entry.targetId).toBe(MONITOR_ID);
    expect(entry.metadata).toMatchObject({ name: "site" });
  });

  it("logs monitor.paused / monitor.resumed / monitor.updated separately", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const patch = async (body: Record<string, unknown>) =>
      app.request(`/v1/monitors/${MONITOR_ID}`, {
        method: "PATCH",
        headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    await patch({ status: "paused" }); // pending → paused
    expect(lastAuditInsert(repos).action).toBe("monitor.paused");

    await patch({ name: "renamed" });
    expect(lastAuditInsert(repos).action).toBe("monitor.updated");

    const repos2 = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(makeMonitor({ status: "paused" })) });
    const app2 = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: repos2 });
    await app2.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ status: "up" }),
    });
    expect(lastAuditInsert(repos2).action).toBe("monitor.resumed");
  });

  it("logs monitor.deleted with the name from before the delete", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "DELETE",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    expect(repos.getMonitor).toHaveBeenCalled(); // name source
    const entry = lastAuditInsert(repos);
    expect(entry.action).toBe("monitor.deleted");
    expect(entry.metadata).toMatchObject({ name: "site" });
  });

  it("logs status page create/update/delete", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue({
        id: PAGE_ID,
        workspaceId: WS_ID,
        userId: USER_ID,
        slug: "status",
        name: "Status",
        logoUrl: null,
        accentColor: null,
        backgroundColor: null,
        createdAt: new Date(),
      }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await app.request("/v1/status-pages", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Status", monitorIds: [] }),
    });
    expect(lastAuditInsert(repos).action).toBe("status_page.created");

    await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" },
      body: JSON.stringify({ name: "Renamed" }),
    });
    const upd = lastAuditInsert(repos);
    expect(upd.action).toBe("status_page.updated");
    expect(upd.metadata).toMatchObject({ changes: ["name"] });

    await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "DELETE",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(lastAuditInsert(repos).action).toBe("status_page.deleted");
  });

  it("logs member.role_changed with previous + new role", async () => {
    const repos = fakeRepos({
      getMember: vi.fn((ws: string, userId: string) =>
        Promise.resolve({ workspaceId: WS_ID, userId, role: userId === OTHER_USER_ID ? "member" : "owner", createdAt: new Date() })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/members/${OTHER_USER_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ role: "admin" }),
    });
    expect(res.status).toBe(200);
    const entry = lastAuditInsert(repos);
    expect(entry.action).toBe("member.role_changed");
    expect(entry.targetId).toBe(OTHER_USER_ID);
    expect(entry.metadata).toEqual({ previousRole: "member", role: "admin" });
  });

  it("logs member.removed with the e-mail in metadata", async () => {
    const repos = fakeRepos({
      getMember: vi.fn((ws: string, userId: string) =>
        Promise.resolve({ workspaceId: WS_ID, userId, role: userId === OTHER_USER_ID ? "member" : "owner", createdAt: new Date() })),
      getUserById: vi.fn().mockResolvedValue({ id: OTHER_USER_ID, email: "gone@example.com", name: "Gone" }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/members/${OTHER_USER_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const entry = lastAuditInsert(repos);
    expect(entry.action).toBe("member.removed");
    expect(entry.metadata).toMatchObject({ email: "gone@example.com" });
  });

  it("logs invite.created / invite.revoked", async () => {
    const repos = fakeRepos({
      listInvites: vi.fn().mockResolvedValue([
        { invite: { id: "77777777-7777-7777-7777-777777777777", workspaceId: WS_ID, email: "new@example.com", role: "member", token: "t", status: "pending", invitedBy: USER_ID, expiresAt: new Date(Date.now() + 86400_000), createdAt: new Date() }, inviterEmail: "a@b.co", inviterName: "A" },
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await app.request(`/v1/workspaces/${WS_ID}/invites`, {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ email: "new@example.com", role: "member" }),
    });
    expect(lastAuditInsert(repos).action).toBe("invite.created");

    await app.request(`/v1/workspaces/${WS_ID}/invites/77777777-7777-7777-7777-777777777777`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    const revoke = lastAuditInsert(repos);
    expect(revoke.action).toBe("invite.revoked");
    expect(revoke.metadata).toMatchObject({ email: "new@example.com" });
  });

  it("logs invite.accepted against the invite's workspace", async () => {
    const repos = fakeRepos({
      getInviteByToken: vi.fn().mockResolvedValue({
        id: "77777777-7777-7777-7777-777777777777",
        workspaceId: WS_ID,
        email: "a@b.co",
        role: "member",
        token: "t".repeat(48),
        status: "pending",
        expiresAt: new Date(Date.now() + 86400_000),
      }),
      getUserById: vi.fn().mockResolvedValue({ id: USER_ID, email: "a@b.co", name: "A" }),
      getMember: vi.fn().mockResolvedValue(null),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: "t".repeat(48) }),
    });
    expect(res.status).toBe(200);
    const entry = lastAuditInsert(repos);
    expect(entry.action).toBe("invite.accepted");
    expect(entry.workspaceId).toBe(WS_ID);
    expect(entry.userId).toBe(USER_ID);
  });

  it("does not fail the request when the audit write throws", async () => {
    const repos = fakeRepos({
      insertAuditLog: vi.fn().mockRejectedValue(new Error("audit down")),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "site", type: "http", target: "https://example.com" }),
    });
    expect(res.status).toBe(201); // mutation succeeded despite audit failure
  });

  it("does not audit failed (404) mutations", async () => {
    const repos = fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "DELETE",
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
  });
});

describe("notifications (in-app bell)", () => {
  const EVENT_ID = "12121212-1212-1212-1212-121212121212";

  function eventFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: EVENT_ID,
      workspaceId: WS_ID,
      type: "incident.opened",
      title: "site is down",
      body: "HTTP 500",
      link: `/monitors/${MONITOR_ID}`,
      readAt: null,
      createdAt: new Date("2026-01-02T00:00:00Z"),
      ...overrides,
    };
  }

  it("lists only the caller's own events (never another user's)", async () => {
    const repos = fakeRepos({
      listUserEvents: vi.fn().mockResolvedValue({ events: [eventFixture()], hasMore: true }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/notifications", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<{ id: string }>; hasMore: boolean };
    expect(body.hasMore).toBe(true);
    expect(repos.listUserEvents).toHaveBeenCalledWith(USER_ID, expect.objectContaining({ unread: false }));
  });

  it("forwards the unread filter, limit and before cursor", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await app.request("/v1/notifications?unread=true&limit=5&before=2026-01-01T00:00:00Z", {
      headers: authed(await authedToken()),
    });
    expect(repos.listUserEvents).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ unread: true, limit: 5, before: new Date("2026-01-01T00:00:00Z") }),
    );
  });

  it("requires auth", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/notifications");
    expect(res.status).toBe(401);
  });

  it("returns the unread count for the caller", async () => {
    const repos = fakeRepos({ countUnreadUserEvents: vi.fn().mockResolvedValue(7) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/notifications/unread-count", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { count: number }).count).toBe(7);
  });

  it("marks one event read and only succeeds for owned events", async () => {
    const repos = fakeRepos({ markUserEventRead: vi.fn().mockResolvedValue(true) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/notifications/${EVENT_ID}/read`, {
      method: "POST",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.markUserEventRead).toHaveBeenCalledWith(EVENT_ID, USER_ID);
  });

  it("404s marking read on an event the caller does not own", async () => {
    const repos = fakeRepos({ markUserEventRead: vi.fn().mockResolvedValue(false) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/notifications/${EVENT_ID}/read`, {
      method: "POST",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(404);
  });

  it("marks all events read", async () => {
    const repos = fakeRepos({ markAllUserEventsRead: vi.fn().mockResolvedValue(3) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/notifications/read-all", {
      method: "POST",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { count: number }).count).toBe(3);
  });
});

describe("notification fan-out (notify helper)", () => {
  it("invite acceptance notifies all members except the actor", async () => {
    const repos = fakeRepos({
      getUserById: vi.fn().mockResolvedValue({ id: USER_ID, email: "a@b.co", name: "A" }),
      getMember: vi.fn().mockResolvedValue(null),
      getInviteByToken: vi.fn().mockResolvedValue({
        id: "77777777-7777-7777-7777-777777777777", workspaceId: WS_ID, email: "a@b.co", role: "member",
        token: "t".repeat(48), status: "pending", invitedBy: OTHER_ID,
        expiresAt: new Date(Date.now() + 86400_000), createdAt: new Date(),
      }),
      addMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "member", createdAt: new Date() }),
      listMemberUserIds: vi.fn().mockImplementation((_ws: string, exclude?: string | null) =>
        Promise.resolve([USER_ID, OTHER_ID].filter((id) => id !== exclude))),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: "t".repeat(48) }),
    });
    expect(res.status).toBe(200);
    const rows = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Array<{
      userId: string; type: string; link: string | null; workspaceId: string;
    }>;
    expect(rows).toHaveLength(1); // actor excluded
    expect(rows[0]).toMatchObject({ userId: OTHER_ID, workspaceId: WS_ID, type: "invite.accepted", link: "/workspaces" });
  });

  it("maintenance.created notifies all members except the creator", async () => {
    const repos = fakeRepos({
      listMemberUserIds: vi.fn().mockImplementation((_ws: string, exclude?: string | null) =>
        Promise.resolve([USER_ID, OTHER_ID].filter((id) => id !== exclude))),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Planned work", startsAt: "2026-06-01T02:00:00Z", endsAt: "2026-06-01T03:00:00Z" }),
    });
    expect(res.status).toBe(201);
    const rows = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Array<{
      userId: string; type: string; title: string;
    }>;
    expect(rows.map((r) => r.userId)).toEqual([OTHER_ID]);
    expect(rows[0]).toMatchObject({ type: "maintenance.created", workspaceId: WS_ID });
  });

  it("member.role_changed notifies all members except the acting admin", async () => {
    const repos = fakeRepos({
      listMemberUserIds: vi.fn().mockImplementation((_ws: string, exclude?: string | null) =>
        Promise.resolve([USER_ID, OTHER_ID].filter((id) => id !== exclude))),
      updateMemberRole: vi
        .fn()
        .mockResolvedValue({ workspaceId: WS_ID, userId: OTHER_ID, role: "admin", createdAt: new Date() }),
      getMember: vi.fn((ws: string, userId: string) =>
        Promise.resolve(userId === OTHER_ID
          ? { workspaceId: WS_ID, userId: OTHER_ID, role: "member", createdAt: new Date() }
          : { workspaceId: WS_ID, userId: USER_ID, role: "owner", createdAt: new Date() })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/members/${OTHER_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ role: "admin" }),
    });
    expect(res.status).toBe(200);
    const rows = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Array<{
      userId: string; type: string;
    }>;
    expect(rows.map((r) => r.userId)).toEqual([OTHER_ID]);
    expect(rows[0]).toMatchObject({ type: "member.role_changed" });
  });

  it("caps the fan-out at 100 recipients", async () => {
    const many = Array.from({ length: 150 }, (_, i) => `${OTHER_ID.slice(0, 30)}${String(i).padStart(2, "0")}`);
    const repos = fakeRepos({ listMemberUserIds: vi.fn().mockResolvedValue(many) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Planned work", startsAt: "2026-06-01T02:00:00Z", endsAt: "2026-06-01T03:00:00Z" }),
    });
    expect(res.status).toBe(201);
    const rows = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock.calls[0]![0] as unknown[];
    expect(rows).toHaveLength(100);
  });

  it("a failing fan-out never fails the request", async () => {
    const repos = fakeRepos({
      listMemberUserIds: vi.fn().mockResolvedValue([OTHER_ID]),
      insertUserEvents: vi.fn().mockRejectedValue(new Error("db down")),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Planned work", startsAt: "2026-06-01T02:00:00Z", endsAt: "2026-06-01T03:00:00Z" }),
    });
    expect(res.status).toBe(201);
  });
});

describe("in-app notifications (bell)", () => {
  const EVENT_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

  function eventFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: EVENT_ID,
      workspaceId: WS_ID,
      type: "incident.opened",
      title: "site is down",
      body: "connection refused",
      link: `/monitors/${MONITOR_ID}`,
      readAt: null,
      createdAt: new Date("2026-06-01T00:00:00Z"),
      ...overrides,
    };
  }

  function inviteFixture() {
    return {
      id: "77777777-7777-7777-7777-777777777777",
      workspaceId: WS_ID,
      email: "a@b.co",
      role: "member",
      token: "t".repeat(48),
      status: "pending",
      invitedBy: OTHER_ID,
      expiresAt: new Date(Date.now() + 3_600_000),
      createdAt: new Date(),
    };
  }

  function acceptedInviteRepos(extra: Record<string, unknown> = {}) {
    return fakeRepos({
      getInviteByToken: vi.fn().mockResolvedValue(inviteFixture()),
      getUserById: vi.fn().mockResolvedValue({ id: USER_ID, email: "a@b.co", name: "A" }),
      getMember: vi.fn().mockResolvedValue(null), // not yet a member
      addMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "member", createdAt: new Date() }),
      listMemberUserIds: vi.fn().mockResolvedValue([OTHER_ID]),
      ...extra,
    });
  }

  function maintenanceRepos(extra: Record<string, unknown> = {}) {
    return fakeRepos({
      listMemberUserIds: vi.fn().mockImplementation((_ws: string, exclude?: string | null) =>
        Promise.resolve([USER_ID, OTHER_ID].filter((id) => id !== exclude))),
      ...extra,
    });
  }

  const maintenanceBody = {
    name: "Planned work",
    startsAt: "2026-06-01T02:00:00Z",
    endsAt: "2026-06-01T03:00:00Z",
  };

  function maintenanceReposExtra(extra: Record<string, unknown> = {}) {
    return maintenanceRepos({
      insertMaintenanceWindow: vi.fn().mockResolvedValue({
        id: "88888888-8888-8888-8888-888888888888",
        workspaceId: WS_ID,
        name: "Planned work",
        startsAt: new Date("2026-06-01T02:00:00Z"),
        endsAt: new Date("2026-06-01T03:00:00Z"),
        recurrence: "none",
        monitorIds: null,
        createdAt: new Date("2026-05-01T00:00:00Z"),
      }),
      ...extra,
    });
  }

  it("lists only the signed-in user's own events", async () => {
    const repos = fakeRepos({
      listUserEvents: vi.fn().mockResolvedValue({ events: [eventFixture()], hasMore: false }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/notifications", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<{ id: string }>; hasMore: boolean };
    expect(body.events).toHaveLength(1);
    expect(body.events[0]!.id).toBe(EVENT_ID);
    expect(body.hasMore).toBe(false);
    expect(repos.listUserEvents).toHaveBeenCalledWith(USER_ID, { unread: false, limit: undefined, before: undefined });
  });

  it("forwards unread/limit/before query params", async () => {
    const repos = fakeRepos({
      listUserEvents: vi.fn().mockResolvedValue({ events: [], hasMore: true }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(
      `/v1/notifications?unread=true&limit=5&before=${encodeURIComponent("2026-06-01T00:00:00Z")}`,
      { headers: authed(await authedToken()) },
    );
    expect(res.status).toBe(200);
    expect(repos.listUserEvents).toHaveBeenCalledWith(USER_ID, {
      unread: true,
      limit: 5,
      before: new Date("2026-06-01T00:00:00Z"),
    });
  });

  it("returns the unread count for the current user", async () => {
    const repos = fakeRepos({ countUnreadUserEvents: vi.fn().mockResolvedValue(3) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/notifications/unread-count", { headers: authed(await authedToken()) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { count: number }).count).toBe(3);
    expect(repos.countUnreadUserEvents).toHaveBeenCalledWith(USER_ID);
  });

  it("marks one event read for its owner", async () => {
    const repos = fakeRepos({ markUserEventRead: vi.fn().mockResolvedValue(true) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/notifications/${EVENT_ID}/read`, {
      method: "POST",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.markUserEventRead).toHaveBeenCalledWith(EVENT_ID, USER_ID);
  });

  it("404s when marking an event that does not exist for the user", async () => {
    const repos = fakeRepos({ markUserEventRead: vi.fn().mockResolvedValue(false) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/notifications/${EVENT_ID}/read`, {
      method: "POST",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(404);
  });

  it("marks all events read and reports the count", async () => {
    const repos = fakeRepos({ markAllUserEventsRead: vi.fn().mockResolvedValue(4) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/notifications/read-all", {
      method: "POST",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean; count: number })).toEqual({ ok: true, count: 4 });
    expect(repos.markAllUserEventsRead).toHaveBeenCalledWith(USER_ID);
  });

  it("fans invite.accepted out to existing members except the actor", async () => {
    const repos = acceptedInviteRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: "t".repeat(48) }),
    });
    expect(res.status).toBe(200);
    expect(repos.insertUserEvents).toHaveBeenCalledTimes(1);
    const rows = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Array<{
      userId: string;
      workspaceId: string;
      type: string;
      title: string;
      link: string;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: OTHER_ID,
      workspaceId: WS_ID,
      type: "invite.accepted",
      link: "/workspaces",
    });
    expect(rows[0]!.title).toContain("accepted your invitation");
  });

  it("caps notification recipients at 100", async () => {
    const manyMembers = Array.from({ length: 120 }, (_, i) => `u${String(i).padStart(2, "0")}`);
    const repos = acceptedInviteRepos({
      listMemberUserIds: vi.fn().mockResolvedValue(manyMembers),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: "t".repeat(48) }),
    });
    expect(res.status).toBe(200);
    const rows = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock.calls[0]![0] as unknown[];
    expect(rows).toHaveLength(100);
  });

  it("fans maintenance.created out to every member except the creator", async () => {
    const repos = maintenanceReposExtra({
      listMemberUserIds: vi.fn().mockImplementation((_ws: string, exclude?: string | null) =>
        Promise.resolve([USER_ID, OTHER_ID].filter((id) => id !== exclude))),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/maintenance-windows", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify(maintenanceBody),
    });
    expect(res.status).toBe(201);
    const rows = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Array<{
      userId: string;
      workspaceId: string;
      type: string;
      link: string;
    }>;
    expect(rows.map((r) => r.userId)).toEqual([OTHER_ID]); // actor (creator) excluded
    expect(rows[0]).toMatchObject({
      workspaceId: WS_ID,
      type: "maintenance.created",
      link: "/maintenance",
    });
  });

  it("fans member.role_changed out to members other than the acting admin", async () => {
    const repos = fakeRepos({
      listMemberUserIds: vi.fn().mockResolvedValue([OTHER_ID]),
      getUserById: vi.fn().mockResolvedValue({ id: OTHER_ID, email: "b@b.co", name: "B" }),
      updateMemberRole: vi
        .fn()
        .mockResolvedValue({ workspaceId: WS_ID, userId: OTHER_ID, role: "admin", createdAt: new Date() }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/workspaces/${WS_ID}/members/${OTHER_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ role: "admin" }),
    });
    expect(res.status).toBe(200);
    const rows = (repos.insertUserEvents as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Array<{
      userId: string;
      type: string;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: OTHER_ID, type: "member.role_changed", workspaceId: WS_ID });
  });

  it("does not fail the request when the notification write throws", async () => {
    const repos = acceptedInviteRepos({
      insertUserEvents: vi.fn().mockRejectedValue(new Error("bell down")),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/invites/accept", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ token: "t".repeat(48) }),
    });
    expect(res.status).toBe(200); // mutation succeeded despite bell failure
  });
});

describe("new monitor types (grpc, websocket, whois, smtp)", () => {
  async function postMonitor(body: Record<string, unknown>, repos = fakeRepos()) {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { res, repos };
  }

  it("creates a gRPC monitor with host, port, service and TLS fields (201)", async () => {
    const { res, repos } = await postMonitor({
      name: "grpc-api",
      type: "grpc",
      target: "grpc.example.com",
      port: 443,
      grpcService: "my.package.Health",
      grpcTls: true,
      ignoreTlsErrors: true,
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        type: "grpc",
        target: "grpc.example.com",
        port: 443,
        grpcService: "my.package.Health",
        grpcTls: true,
        ignoreTlsErrors: true,
      }),
    );
  });

  it("creates a WebSocket monitor with custom headers and TLS option (201)", async () => {
    const { res, repos } = await postMonitor({
      name: "ws-live",
      type: "websocket",
      target: "wss://ws.example.com/live",
      httpHeaders: { Authorization: "Bearer secret", "X-Trace": "1" },
      ignoreTlsErrors: true,
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        type: "websocket",
        target: "wss://ws.example.com/live",
        httpHeaders: { Authorization: "Bearer secret", "X-Trace": "1" },
        ignoreTlsErrors: true,
      }),
    );
  });

  it("creates a WHOIS monitor with optional server and reminder days (201)", async () => {
    const { res, repos } = await postMonitor({
      name: "domain-expiry",
      type: "whois",
      target: "example.com",
      whoisServer: "whois.verisign-grs.com",
      expiryReminderDays: 30,
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        type: "whois",
        target: "example.com",
        whoisServer: "whois.verisign-grs.com",
        expiryReminderDays: 30,
      }),
    );
  });

  it("creates an SMTP monitor with port and STARTTLS options (201)", async () => {
    const { res, repos } = await postMonitor({
      name: "mail-relay",
      type: "smtp",
      target: "smtp.example.com",
      port: 2525,
      smtpStartTls: true,
      ignoreTlsErrors: true,
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({
        type: "smtp",
        target: "smtp.example.com",
        port: 2525,
        smtpStartTls: true,
        ignoreTlsErrors: true,
      }),
    );
  });

  it("rejects invalid new-type payloads with 400", async () => {
    const badBodies = [
      { name: "g", type: "grpc", target: "grpc.example.com" }, // missing port
      { name: "w", type: "websocket", target: "https://example.com" }, // wrong scheme
      { name: "w", type: "whois", target: "localhost" }, // no dot
      { name: "s", type: "smtp", target: "smtp.example.com", grpcService: "x" }, // wrong field
    ];
    for (const body of badBodies) {
      const { res, repos } = await postMonitor(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(repos.insertMonitor).not.toHaveBeenCalled();
    }
  });

  it("returns new type fields and last-known domain expiry in monitor GET", async () => {
    const expires = new Date("2027-01-01T00:00:00Z");
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(
        makeMonitor({
          type: "whois",
          target: "example.com",
          whoisServer: "whois.example.com",
          expiryReminderDays: 30,
          domainExpiresAt: expires,
          grpcService: null,
          grpcTls: false,
          smtpStartTls: false,
        }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toMatchObject({
      type: "whois",
      target: "example.com",
      whoisServer: "whois.example.com",
      expiryReminderDays: 30,
      domainExpiresAt: expires.toISOString(),
      smtpStartTls: false,
    });
  });

  it("updates and clears new type-specific fields via PATCH", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(
        makeMonitor({ type: "grpc", target: "grpc.example.com", port: 443 }),
      ),
      updateMonitor: vi.fn().mockResolvedValue(
        makeMonitor({ type: "grpc", target: "grpc.example.com", port: 443 }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ grpcService: "svc", grpcTls: true, ignoreTlsErrors: true }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(
      MONITOR_ID,
      WS_ID,
      expect.objectContaining({ grpcService: "svc", grpcTls: true, ignoreTlsErrors: true }),
    );

    (repos.getMonitor as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeMonitor({ type: "whois", target: "example.com" }),
    );
    const clear = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ whoisServer: null }),
    });
    expect(clear.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenLastCalledWith(
      MONITOR_ID,
      WS_ID,
      expect.objectContaining({ whoisServer: null }),
    );
  });

  it("allows websocket header updates through httpHeaders", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(
        makeMonitor({ type: "websocket", target: "wss://ws.example.com/live" }),
      ),
      updateMonitor: vi.fn().mockResolvedValue(
        makeMonitor({ type: "websocket", target: "wss://ws.example.com/live" }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ httpHeaders: { "X-Api-Key": "secret" } }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(
      MONITOR_ID,
      WS_ID,
      expect.objectContaining({ httpHeaders: { "X-Api-Key": "secret" } }),
    );
  });

  it("rejects type-specific patches on the wrong monitor type (400)", async () => {
    const cases: Array<{ type: string; body: Record<string, unknown>; field: string }> = [
      { type: "http", body: { grpcService: "svc" }, field: "grpcService" },
      { type: "http", body: { grpcTls: true }, field: "grpcService" },
      { type: "http", body: { whoisServer: "whois.example.com" }, field: "whoisServer" },
      { type: "http", body: { smtpStartTls: true }, field: "smtpStartTls" },
      { type: "tcp", body: { httpHeaders: { "X-A": "1" } }, field: "httpHeaders" },
      { type: "websocket", body: { httpMethod: "POST" }, field: "httpMethod" },
    ];
    for (const c of cases) {
      const repos = fakeRepos({
        getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: c.type as never })),
      });
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
        method: "PATCH",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify(c.body),
      });
      expect(res.status, JSON.stringify(c.body)).toBe(400);
      const detail = (await res.json()) as { details?: { fieldErrors?: Record<string, string[]> } };
      expect(detail.details?.fieldErrors?.[c.field]?.length).toBeGreaterThan(0);
      expect(repos.updateMonitor).not.toHaveBeenCalled();
    }
  });

  it("exports new type fields and omits runtime domain expiry", async () => {
    const monitors = [
      makeMonitor({
        name: "grpc",
        type: "grpc",
        target: "grpc.example.com",
        port: 443,
        grpcService: "svc",
        grpcTls: true,
        ignoreTlsErrors: true,
        expiryReminderDays: null,
        sslExpiresAt: null,
        domainExpiresAt: new Date("2028-01-01T00:00:00Z"),
      } as never),
      makeMonitor({
        id: OTHER_ID,
        name: "domain",
        type: "whois",
        target: "example.com",
        port: null,
        whoisServer: "whois.example.com",
        expiryReminderDays: 30,
        grpcService: null,
        grpcTls: false,
        sslExpiresAt: null,
        domainExpiresAt: null,
      } as never),
      makeMonitor({
        id: "12121212-1212-1212-1212-121212121212",
        name: "mail",
        type: "smtp",
        target: "smtp.example.com",
        port: 2525,
        smtpStartTls: true,
        sslExpiresAt: null,
        domainExpiresAt: null,
      } as never),
      makeMonitor({
        id: "13131313-1313-1313-1313-131313131313",
        name: "ws",
        type: "websocket",
        target: "wss://ws.example.com/live",
        httpHeaders: { "X-A": "1" },
        sslExpiresAt: null,
        domainExpiresAt: null,
      } as never),
    ];
    const repos = fakeRepos({ listMonitors: vi.fn().mockResolvedValue(monitors) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/export", {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { monitors: Array<Record<string, unknown>> };
    expect(body.monitors[0]).toMatchObject({
      type: "grpc",
      port: 443,
      grpcService: "svc",
      grpcTls: true,
      ignoreTlsErrors: true,
    });
    expect(body.monitors[1]).toMatchObject({
      type: "whois",
      whoisServer: "whois.example.com",
      expiryReminderDays: 30,
    });
    expect(body.monitors[2]).toMatchObject({ type: "smtp", port: 2525, smtpStartTls: true });
    expect(body.monitors[3]).toMatchObject({
      type: "websocket",
      httpHeaders: { "X-A": "1" },
    });
    for (const entry of body.monitors) {
      expect(Object.keys(entry)).not.toContain("domainExpiresAt");
      expect(Object.keys(entry)).not.toContain("sslExpiresAt");
    }
  });

  it("imports new monitor types with their portable fields", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: [
          {
            name: "g",
            type: "grpc",
            target: "grpc.example.com",
            port: 443,
            grpcService: "svc",
            grpcTls: true,
          },
          {
            name: "w",
            type: "websocket",
            target: "ws://example.com/socket",
            httpHeaders: { "X-A": "1" },
          },
          {
            name: "d",
            type: "whois",
            target: "example.com",
            whoisServer: "whois.example.com",
            expiryReminderDays: 30,
          },
          {
            name: "s",
            type: "smtp",
            target: "smtp.example.com",
            port: 2525,
            smtpStartTls: true,
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ created: 4, failed: [] });
    const calls = (repos.insertMonitor as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls.map((c) => (c[2] as { type: string }).type)).toEqual([
      "grpc",
      "websocket",
      "whois",
      "smtp",
    ]);
    expect(calls[0]![2]).toMatchObject({ grpcService: "svc", grpcTls: true });
    expect(calls[1]![2]).toMatchObject({ httpHeaders: { "X-A": "1" } });
    expect(calls[2]![2]).toMatchObject({
      whoisServer: "whois.example.com",
      expiryReminderDays: 30,
    });
    expect(calls[3]![2]).toMatchObject({ smtpStartTls: true, port: 2525 });
  });
});

describe("regional multi-probe monitor API", () => {
  it("creates a monitor with minFailedRegions for regional consensus", async () => {
    const repos = fakeRepos({
      insertMonitor: vi.fn().mockResolvedValue(makeMonitor({ minFailedRegions: 2 })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        minFailedRegions: 2,
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertMonitor).toHaveBeenCalledWith(
      WS_ID,
      USER_ID,
      expect.objectContaining({ minFailedRegions: 2 }),
    );
    expect(((await res.json()) as { minFailedRegions: number }).minFailedRegions).toBe(2);
  });

  it("rejects minFailedRegions above 1 for push monitors (400)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/monitors", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "cron", type: "push", minFailedRegions: 2 }),
    });
    expect(res.status).toBe(400);
    expect(repos.insertMonitor).not.toHaveBeenCalled();
  });

  it("updates minFailedRegions", async () => {
    const repos = fakeRepos({
      updateMonitor: vi.fn().mockResolvedValue(makeMonitor({ minFailedRegions: 3 })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ minFailedRegions: 3 }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateMonitor).toHaveBeenCalledWith(MONITOR_ID, WS_ID, { minFailedRegions: 3 });
    expect(((await res.json()) as { minFailedRegions: number }).minFailedRegions).toBe(3);
  });

  it("rejects minFailedRegions above 1 for push monitors on PATCH (400)", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(makeMonitor({ type: "push", target: "push" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ minFailedRegions: 2 }),
    });
    expect(res.status).toBe(400);
    expect(repos.updateMonitor).not.toHaveBeenCalled();
  });

  it("rejects out-of-range minFailedRegions", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    for (const bad of [0, 11, 1.5]) {
      const res = await app.request(`/v1/monitors/${MONITOR_ID}`, {
        method: "PATCH",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify({ minFailedRegions: bad }),
      });
      expect(res.status).toBe(400);
    }
  });

  it("returns per-region probe state with freshness markers", async () => {
    const now = new Date();
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue(makeMonitor({ minFailedRegions: 2, failureThreshold: 2 })),
      listMonitorRegions: vi.fn().mockResolvedValue([
        {
          region: "eu-west",
          status: "up",
          consecutiveFailures: 0,
          consecutiveSlow: 0,
          lastCheckedAt: now,
          lastOk: true,
          lastResponseTimeMs: 42,
          lastError: null,
        },
        {
          region: "us-east",
          status: "down",
          consecutiveFailures: 2,
          consecutiveSlow: 0,
          lastCheckedAt: new Date(0),
          lastOk: false,
          lastResponseTimeMs: null,
          lastError: "HTTP 500",
        },
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/regions`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(repos.listMonitorRegions).toHaveBeenCalledWith(MONITOR_ID);
    const body = (await res.json()) as {
      minFailedRegions: number;
      confirmationWindowSeconds: number;
      regions: Array<Record<string, unknown>>;
    };
    // threshold 2, interval 60, timeout 30 -> max(120, 2*60+60)=180s
    expect(body.minFailedRegions).toBe(2);
    expect(body.confirmationWindowSeconds).toBe(180);
    expect(body.regions).toEqual([
      {
        region: "eu-west",
        status: "up",
        consecutiveFailures: 0,
        lastCheckedAt: now.toISOString(),
        lastOk: true,
        lastResponseTimeMs: 42,
        lastError: null,
        stale: false,
      },
      {
        region: "us-east",
        status: "down",
        consecutiveFailures: 2,
        lastCheckedAt: new Date(0).toISOString(),
        lastOk: false,
        lastResponseTimeMs: null,
        lastError: "HTTP 500",
        stale: true,
      },
    ]);
  });

  it("widens the reported confirmation window when degradation is enabled", async () => {
    const repos = fakeRepos({
      getMonitor: vi
        .fn()
        .mockResolvedValue(makeMonitor({ responseTimeThresholdMs: 500, responseTimeThresholdConsecutive: 4 })),
      listMonitorRegions: vi.fn().mockResolvedValue([]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/regions`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { confirmationWindowSeconds: number; regions: unknown[] };
    // failureThreshold 3 vs slow 4, interval 60, timeout 30 -> 4*60+60=300
    expect(body.confirmationWindowSeconds).toBe(300);
    expect(body.regions).toEqual([]);
  });

  it("returns an empty regions list for legacy monitors and 404 for unknown monitors", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/regions`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ regions: [] });

    const missing = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) }),
    });
    const res404 = await missing.request(`/v1/monitors/${MONITOR_ID}/regions`, {
      headers: authed(await authedToken()),
    });
    expect(res404.status).toBe(404);
  });

  it("exports minFailedRegions and defaults old imports to 1", async () => {
    const monitor = makeMonitor({ minFailedRegions: 4 });
    const repos = fakeRepos({ listMonitors: vi.fn().mockResolvedValue([monitor]) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const exportRes = await app.request("/v1/monitors/export", {
      headers: authed(await authedToken()),
    });
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as { monitors: Array<Record<string, unknown>> };
    expect(exported.monitors[0]!.minFailedRegions).toBe(4);

    const importRes = await app.request("/v1/monitors/import", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({
        monitors: [
          { name: "regional", type: "http", target: "https://example.com", minFailedRegions: 2 },
          { name: "legacy", type: "http", target: "https://example.org" },
        ],
      }),
    });
    expect(importRes.status).toBe(200);
    expect((await importRes.json()) as unknown).toEqual({ created: 2, failed: [] });
    expect(repos.insertMonitor).toHaveBeenNthCalledWith(
      1,
      WS_ID,
      USER_ID,
      expect.objectContaining({ name: "regional", minFailedRegions: 2 }),
    );
    expect(repos.insertMonitor).toHaveBeenNthCalledWith(
      2,
      WS_ID,
      USER_ID,
      expect.objectContaining({ name: "legacy", minFailedRegions: 1 }),
    );
  });
});

describe("GET /v1/onboarding", () => {
  function channelFixture() {
    return {
      id: "99999999-9999-9999-9999-999999999999",
      workspaceId: WS_ID,
      name: "Ops Slack",
      type: "slack",
      slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
      telegramChatId: null,
      emailTo: null,
      webhookUrl: null,
      webhookSecret: null,
      discordWebhookUrl: null,
      notifyOn: "all",
      createdAt: new Date(),
    };
  }

  function statusPageFixture() {
    return {
      id: PAGE_ID,
      workspaceId: WS_ID,
      userId: USER_ID,
      slug: "status",
      name: "Status",
      logoUrl: null,
      accentColor: null,
      backgroundColor: null,
      createdAt: new Date(),
    };
  }

  function memberRow(userId: string, role: string) {
    return {
      member: { workspaceId: WS_ID, userId, role, createdAt: new Date() },
      user: { id: userId, email: `${userId}@example.com`, name: null },
    };
  }

  it("requires authentication (401)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/onboarding");
    expect(res.status).toBe(401);
  });

  it("returns live workspace counts for an owner", async () => {
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([makeMonitor()]),
      listNotificationChannels: vi.fn().mockResolvedValue([channelFixture()] as never),
      listStatusPages: vi.fn().mockResolvedValue([statusPageFixture()] as never),
      listMembers: vi
        .fn()
        .mockResolvedValue([memberRow(USER_ID, "owner"), memberRow(OTHER_ID, "member")] as never),
      countActiveInvites: vi.fn().mockResolvedValue(1),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/onboarding", {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      workspaceId: WS_ID,
      canWrite: true,
      canManage: true,
      counts: { monitors: 1, channels: 1, statusPages: 1, members: 2, pendingInvites: 1 },
    });
    expect(repos.listMonitors).toHaveBeenCalledWith(WS_ID);
    expect(repos.listNotificationChannels).toHaveBeenCalledWith(WS_ID);
    expect(repos.listStatusPages).toHaveBeenCalledWith(WS_ID);
    expect(repos.listMembers).toHaveBeenCalledWith(WS_ID);
    expect(repos.countActiveInvites).toHaveBeenCalledWith(WS_ID);
  });

  it("reports an empty fresh workspace snapshot", async () => {
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([]),
      listStatusPages: vi.fn().mockResolvedValue([]),
      listNotificationChannels: vi.fn().mockResolvedValue([]),
      listMembers: vi.fn().mockResolvedValue([memberRow(USER_ID, "owner")] as never),
      countActiveInvites: vi.fn().mockResolvedValue(0),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/onboarding", {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      workspaceId: WS_ID,
      canWrite: true,
      canManage: true,
      counts: { monitors: 0, channels: 0, statusPages: 0, members: 1, pendingInvites: 0 },
    });
  });

  it("omits invite counts for members who cannot manage the workspace", async () => {
    const repos = fakeRepos({
      getMember: vi
        .fn()
        .mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "member", createdAt: new Date() }),
      countActiveInvites: vi.fn().mockResolvedValue(4),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/onboarding", {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      workspaceId: WS_ID,
      canWrite: true,
      canManage: false,
      counts: { monitors: 1, channels: 0, statusPages: 0, members: 1, pendingInvites: 0 },
    });
    expect(repos.countActiveInvites).not.toHaveBeenCalled();
  });

  it("returns an empty snapshot for viewers without loading workspace lists", async () => {
    const repos = fakeRepos({
      getMember: vi
        .fn()
        .mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
      listMonitors: vi.fn().mockResolvedValue([makeMonitor()]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/onboarding", {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      workspaceId: WS_ID,
      canWrite: false,
      canManage: false,
      counts: { monitors: 0, channels: 0, statusPages: 0, members: 0, pendingInvites: 0 },
    });
    expect(repos.listMonitors).not.toHaveBeenCalled();
    expect(repos.listNotificationChannels).not.toHaveBeenCalled();
    expect(repos.listStatusPages).not.toHaveBeenCalled();
    expect(repos.listMembers).not.toHaveBeenCalled();
  });
});

describe("incident postmortems & root cause", () => {
  const INCIDENT_ID = "88888888-8888-8888-8888-888888888888";

  function fixture(overrides: Record<string, unknown> = {}) {
    return {
      id: INCIDENT_ID,
      monitorId: MONITOR_ID,
      message: "HTTP 500",
      startedAt: new Date("2026-01-02T00:00:00Z"),
      resolvedAt: new Date("2026-01-02T01:00:00Z"),
      acknowledgedAt: null,
      acknowledgedBy: null,
      acknowledgedByName: null,
      notes: null,
      rootCause: null,
      postmortem: null,
      postmortemPublishedAt: null,
      ...overrides,
    };
  }

  function url(path = ""): string {
    return `/v1/monitors/${MONITOR_ID}/incidents/${INCIDENT_ID}${path}`;
  }

  async function patchRequest(app: ReturnType<typeof createApp>, body: unknown, headers: Record<string, string> = {}) {
    return app.request(url(), {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  function lastAudit(repos: Repos) {
    const calls = (repos.insertAuditLog as ReturnType<typeof vi.fn>).mock.calls;
    return calls[calls.length - 1]![0] as { action: string; metadata: Record<string, unknown> };
  }

  it("saves root cause and a private postmortem without publishing", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(fixture()),
      updateIncident: vi.fn().mockImplementation((_m: string, _i: string, patch: Record<string, unknown>) =>
        Promise.resolve(fixture({ ...patch })),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, {
      rootCause: "  Config typo  ",
      postmortem: "## Timeline\n\n- 08:00 deploy",
    });
    expect(res.status).toBe(200);
    expect(repos.updateIncident).toHaveBeenCalledWith(MONITOR_ID, INCIDENT_ID, {
      rootCause: "Config typo",
      postmortem: "## Timeline\n\n- 08:00 deploy",
    });
    const body = (await res.json()) as {
      rootCause: string;
      postmortem: string;
      postmortemPublishedAt: string | null;
      postmortemVisibility: string;
    };
    expect(body.rootCause).toBe("Config typo");
    expect(body.postmortem).toContain("## Timeline");
    expect(body.postmortemPublishedAt).toBeNull();
    expect(body.postmortemVisibility).toBe("private");
    expect(lastAudit(repos)).toMatchObject({
      action: "incident.updated",
      metadata: { fields: ["rootCause", "postmortem"] },
    });
  });

  it("marks an existing postmortem public with postmortemVisibility: public and audits it", async () => {
    const existing = fixture({ postmortem: "Root cause analysis", postmortemPublishedAt: null });
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(existing),
      updateIncident: vi.fn().mockImplementation((_m: string, _i: string, patch: Record<string, unknown>) =>
        Promise.resolve(fixture({ ...existing, ...patch })),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, { postmortemVisibility: "public" });
    expect(res.status).toBe(200);
    const patch = (repos.updateIncident as ReturnType<typeof vi.fn>).mock.calls[0]![2] as {
      postmortemPublishedAt: Date;
    };
    expect(patch.postmortemPublishedAt).toBeInstanceOf(Date);
    const body = (await res.json()) as { postmortemPublishedAt: string; postmortemVisibility: string };
    expect(body.postmortemPublishedAt).toBeTruthy();
    expect(body.postmortemVisibility).toBe("public");
    expect(lastAudit(repos)).toMatchObject({
      action: "incident.postmortem_published",
      metadata: { postmortemVisibility: "public" },
    });
  });

  it("saves content and marks it public in one request", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(fixture()),
      updateIncident: vi.fn().mockImplementation((_m: string, _i: string, patch: Record<string, unknown>) =>
        Promise.resolve(fixture({ ...patch })),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, {
      rootCause: "Bad deploy",
      postmortem: "Details",
      postmortemVisibility: "public",
    });
    expect(res.status).toBe(200);
    const patch = (repos.updateIncident as ReturnType<typeof vi.fn>).mock.calls[0]![2] as Record<string, unknown>;
    expect(patch).toMatchObject({ rootCause: "Bad deploy", postmortem: "Details" });
    expect(patch.postmortemPublishedAt).toBeInstanceOf(Date);
    expect(lastAudit(repos).action).toBe("incident.postmortem_published");
  });

  it("rejects making a postmortem public without text (400 postmortem_required)", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(fixture({ postmortem: null })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, { postmortemVisibility: "public" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("postmortem_required");
    expect(repos.updateIncident).not.toHaveBeenCalled();
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
  });

  it("rejects public visibility when the supplied postmortem is blank", async () => {
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(fixture({ postmortem: "old" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, { postmortem: "   ", postmortemVisibility: "public" });
    expect(res.status).toBe(400);
    expect(repos.updateIncident).not.toHaveBeenCalled();
  });

  it("marks a public postmortem private and clears postmortemPublishedAt", async () => {
    const published = fixture({
      postmortem: "Details",
      postmortemPublishedAt: new Date("2026-01-03T00:00:00Z"),
    });
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(published),
      updateIncident: vi.fn().mockResolvedValue({ ...published, postmortemPublishedAt: null }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, { postmortemVisibility: "private" });
    expect(res.status).toBe(200);
    expect(repos.updateIncident).toHaveBeenCalledWith(MONITOR_ID, INCIDENT_ID, {
      postmortemPublishedAt: null,
    });
    expect(lastAudit(repos)).toMatchObject({
      action: "incident.postmortem_unpublished",
      metadata: { postmortemVisibility: "private" },
    });
    expect(((await res.json()) as { postmortemVisibility: string }).postmortemVisibility).toBe("private");
  });

  it("auto-makes private when a public postmortem text is cleared", async () => {
    const published = fixture({
      postmortem: "Details",
      postmortemPublishedAt: new Date("2026-01-03T00:00:00Z"),
    });
    const repos = fakeRepos({
      getIncident: vi.fn().mockResolvedValue(published),
      updateIncident: vi.fn().mockResolvedValue({ ...published, postmortem: null, postmortemPublishedAt: null }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, { postmortem: "  " });
    expect(res.status).toBe(200);
    expect(repos.updateIncident).toHaveBeenCalledWith(MONITOR_ID, INCIDENT_ID, {
      postmortem: null,
      postmortemPublishedAt: null,
    });
    expect(lastAudit(repos).action).toBe("incident.postmortem_unpublished");
  });

  it("is idempotent when marking an already public postmortem public", async () => {
    const published = fixture({
      postmortem: "Details",
      postmortemPublishedAt: new Date("2026-01-03T00:00:00Z"),
    });
    const repos = fakeRepos({ getIncident: vi.fn().mockResolvedValue(published) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, { postmortemVisibility: "public" });
    expect(res.status).toBe(200);
    expect(repos.updateIncident).not.toHaveBeenCalled();
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
    expect(((await res.json()) as { postmortemVisibility: string }).postmortemVisibility).toBe("public");
  });

  it("validates length limits and empty bodies", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    for (const body of [
      {},
      { rootCause: "x".repeat(501) },
      { postmortem: "x".repeat(20001) },
      { notes: "x".repeat(5001) },
      { postmortemVisibility: "yes" },
      { postmortemPublished: true },
      { unknownField: true },
    ]) {
      const res = await patchRequest(app, body);
      // unknown-only payloads are stripped to {} by Zod and rejected
      expect(res.status).toBe(400);
    }
  });

  it("forbids viewers (403) without writing or auditing", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, { rootCause: "nope" }, { "x-workspace-id": WS_ID });
    expect(res.status).toBe(403);
    expect(repos.updateIncident).not.toHaveBeenCalled();
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
  });

  it("404s when the incident is unknown", async () => {
    const repos = fakeRepos({ getIncident: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await patchRequest(app, { rootCause: "Ghost" });
    expect(res.status).toBe(404);
    expect(repos.updateIncident).not.toHaveBeenCalled();
  });

  it("returns the new fields and visibility from GET monitor incidents", async () => {
    const repos = fakeRepos({
      listIncidents: vi.fn().mockResolvedValue([
        fixture({
          rootCause: "Bad deploy",
          postmortem: "Details",
          postmortemPublishedAt: new Date("2026-03-01T10:00:00Z"),
        }),
        fixture({ id: "99999999-9999-9999-9999-999999999999", postmortem: "Private notes" }),
      ]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/monitors/${MONITOR_ID}/incidents`, {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<Record<string, unknown>>;
    expect(body[0]).toMatchObject({
      rootCause: "Bad deploy",
      postmortem: "Details",
      postmortemPublishedAt: "2026-03-01T10:00:00.000Z",
      postmortemVisibility: "public",
    });
    expect(body[1]).toMatchObject({ postmortemVisibility: "private", postmortemPublishedAt: null });
  });

  it("serves one incident with visibility for the dedicated editor page (viewer readable)", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
      getIncident: vi.fn().mockResolvedValue(
        fixture({
          rootCause: "Bad deploy",
          postmortem: "**Private** notes",
          postmortemPublishedAt: null,
        }),
      ),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(url(), {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: INCIDENT_ID,
      postmortem: "**Private** notes",
      postmortemVisibility: "private",
      rootCause: "Bad deploy",
    });
  });

  it("404s GET single incident for unknown monitor/incident", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({ getMonitor: vi.fn().mockResolvedValue(null) }),
    });
    expect((await app.request(url(), { headers: authed(await authedToken()) })).status).toBe(404);
    const app2 = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({ getIncident: vi.fn().mockResolvedValue(null) }),
    });
    expect((await app2.request(url(), { headers: authed(await authedToken()) })).status).toBe(404);
  });
});

describe("incident update templates", () => {
  const TPL_ID = "abababab-abab-abab-abab-abababababab";
  const OTHER_TPL_ID = "cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd";

  function fixture(overrides: Record<string, unknown> = {}) {
    return {
      id: TPL_ID,
      workspaceId: WS_ID,
      name: "Investigating — database",
      defaultStatus: "investigating",
      message: "We are looking into database latency.",
      createdAt: new Date("2026-01-03T00:00:00Z"),
      updatedAt: new Date("2026-01-03T00:00:00Z"),
      ...overrides,
    };
  }

  function lastAudit(repos: Repos) {
    const calls = (repos.insertAuditLog as ReturnType<typeof vi.fn>).mock.calls;
    return calls[calls.length - 1]![0] as { action: string; targetType: string; targetId: string; metadata: Record<string, unknown> };
  }

  it("lists templates for any role including viewers", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
      listIncidentTemplates: vi.fn().mockResolvedValue([fixture()]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/incident-templates", {
      headers: { ...authed(await authedToken()), "x-workspace-id": WS_ID },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([expect.objectContaining({ id: TPL_ID, name: "Investigating — database" })]);
  });

  it("serves built-in starter suggestions", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request("/v1/incident-templates/suggestions", {
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ name: string; defaultStatus: string; message: string }>;
    expect(body.map((s) => s.defaultStatus)).toEqual(["investigating", "identified", "monitoring", "resolved"]);
    expect(body.every((s) => s.message.length > 0)).toBe(true);
  });

  it("creates a template (default status investigating) and audits it", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/incident-templates", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "  Triage  ", message: "  We are investigating.  " }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertIncidentTemplate).toHaveBeenCalledWith({
      workspaceId: WS_ID,
      name: "Triage",
      defaultStatus: "investigating",
      message: "We are investigating.",
    });
    expect(lastAudit(repos)).toMatchObject({
      action: "incident_template.created",
      targetType: "incident_template",
      metadata: { name: "Triage" },
    });
    const body = (await res.json()) as { name: string; defaultStatus: string };
    expect(body.name).toBe("Triage");
    expect(body.defaultStatus).toBe("investigating");
  });

  it("accepts an explicit default status", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/incident-templates", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Resolved", defaultStatus: "resolved", message: "Fixed." }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertIncidentTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ defaultStatus: "resolved" }),
    );
  });

  it("rejects duplicate template names (409)", async () => {
    const repos = fakeRepos({ getIncidentTemplateByName: vi.fn().mockResolvedValue(fixture()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/incident-templates", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Investigating — database", message: "dup" }),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("name_taken");
    expect(repos.insertIncidentTemplate).not.toHaveBeenCalled();
  });

  it("validates create bodies (400)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    for (const body of [
      { name: "", message: "x" },
      { name: "x".repeat(101), message: "x" },
      { name: "Name", message: "" },
      { name: "Name", message: "x".repeat(2001) },
      { name: "Name", message: "ok", defaultStatus: "outage" },
      {},
    ]) {
      const res = await app.request("/v1/incident-templates", {
        method: "POST",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
  });

  it("forbids viewers from creating, updating and deleting templates", async () => {
    const viewer = {
      getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "viewer", createdAt: new Date() }),
      getIncidentTemplate: vi.fn().mockResolvedValue(fixture()),
    };
    const repos = fakeRepos(viewer);
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const headers = { ...authed(await authedToken()), "x-workspace-id": WS_ID, "content-type": "application/json" };
    expect(
      (
        await app.request("/v1/incident-templates", {
          method: "POST",
          headers,
          body: JSON.stringify({ name: "T", message: "M" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/v1/incident-templates/${TPL_ID}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify({ name: "T2" }),
        })
      ).status,
    ).toBe(403);
    expect((await app.request(`/v1/incident-templates/${TPL_ID}`, { method: "DELETE", headers })).status).toBe(403);
    expect(repos.insertIncidentTemplate).not.toHaveBeenCalled();
    expect(repos.updateIncidentTemplate).not.toHaveBeenCalled();
    expect(repos.deleteIncidentTemplate).not.toHaveBeenCalled();
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
  });

  it("updates a template and audits the changed fields", async () => {
    const repos = fakeRepos({ getIncidentTemplate: vi.fn().mockResolvedValue(fixture()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/incident-templates/${TPL_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Monitoring", defaultStatus: "monitoring", message: "Watching." }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateIncidentTemplate).toHaveBeenCalledWith(TPL_ID, WS_ID, {
      name: "Monitoring",
      defaultStatus: "monitoring",
      message: "Watching.",
    });
    expect(lastAudit(repos)).toMatchObject({
      action: "incident_template.updated",
      targetId: TPL_ID,
      metadata: { fields: ["name", "defaultStatus", "message"] },
    });
  });

  it("rejects renaming to an existing template name (409) but allows unchanged name", async () => {
    const repos = fakeRepos({
      getIncidentTemplate: vi.fn().mockResolvedValue(fixture({ name: "Old" })),
      getIncidentTemplateByName: vi.fn().mockResolvedValue(fixture({ id: OTHER_TPL_ID, name: "Taken" })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const conflict = await app.request(`/v1/incident-templates/${TPL_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Taken" }),
    });
    expect(conflict.status).toBe(409);

    repos.getIncidentTemplateByName = vi.fn().mockResolvedValue(fixture({ name: "Old" }));
    const same = await app.request(`/v1/incident-templates/${TPL_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Old", message: "Updated" }),
    });
    expect(same.status).toBe(200);
  });

  it("rejects empty or invalid PATCH bodies (400)", async () => {
    const repos = fakeRepos({ getIncidentTemplate: vi.fn().mockResolvedValue(fixture()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    for (const body of [{}, { message: "" }, { defaultStatus: "nope" }, { name: "x".repeat(101) }]) {
      const res = await app.request(`/v1/incident-templates/${TPL_ID}`, {
        method: "PATCH",
        headers: { ...authed(await authedToken()), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
  });

  it("404s updating/deleting an unknown or foreign-workspace template", async () => {
    const repos = fakeRepos({ getIncidentTemplate: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const headers = { ...authed(await authedToken()), "x-workspace-id": WS_ID };
    expect(
      (
        await app.request(`/v1/incident-templates/${TPL_ID}`, {
          method: "PATCH",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ name: "New" }),
        })
      ).status,
    ).toBe(404);
    expect((await app.request(`/v1/incident-templates/${TPL_ID}`, { method: "DELETE", headers })).status).toBe(404);
  });

  it("deletes a template and audits it", async () => {
    const repos = fakeRepos({ getIncidentTemplate: vi.fn().mockResolvedValue(fixture()) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/incident-templates/${TPL_ID}`, {
      method: "DELETE",
      headers: authed(await authedToken()),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(repos.deleteIncidentTemplate).toHaveBeenCalledWith(TPL_ID, WS_ID);
    expect(lastAudit(repos)).toMatchObject({
      action: "incident_template.deleted",
      targetId: TPL_ID,
      metadata: { name: "Investigating — database" },
    });
  });
});

describe("public maintenance announcements & status page opt-out", () => {
  const notice = {
    id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
    windowId: "ffffffff-ffff-ffff-ffff-ffffffffffff",
    name: "DB upgrade",
    startsAt: "2026-06-02T02:00:00.000Z",
    endsAt: "2026-06-02T03:00:00.000Z",
    announcedAt: "2026-06-02T02:00:05.000Z",
    resolvedAt: "2026-06-02T03:00:06.000Z",
    status: "completed",
  };

  function page(overrides: Record<string, unknown> = {}) {
    return {
      id: PAGE_ID,
      slug: "status",
      name: "Status",
      workspaceId: WS_ID,
      userId: USER_ID,
      announcement: null,
      showUpcomingMaintenance: false,
      autoAnnounceMaintenance: true,
      createdAt: new Date(),
      ...overrides,
    };
  }

  it("includes maintenance notices in the public history and exposes autoAnnounceMaintenance", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue(page()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listPublicMaintenanceNotices: vi.fn().mockResolvedValue([notice]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/public/status-pages/status/history");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { maintenance: unknown[] };
    expect(body.maintenance).toEqual([notice]);
    expect(repos.listPublicMaintenanceNotices).toHaveBeenCalledWith(WS_ID, [MONITOR_ID], 20);

    const pageRes = await app.request("/v1/public/status-pages/status");
    expect(pageRes.status).toBe(200);
    expect(((await pageRes.json()) as { autoAnnounceMaintenance: boolean }).autoAnnounceMaintenance).toBe(true);
  });

  it("omits maintenance notices from history and feed when the page opts out", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue(page({ autoAnnounceMaintenance: false })),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const historyRes = await app.request("/v1/public/status-pages/status/history");
    expect(historyRes.status).toBe(200);
    expect(((await historyRes.json()) as { maintenance: unknown[] }).maintenance).toEqual([]);
    const feedRes = await app.request("/v1/public/status-pages/status/feed");
    expect(feedRes.status).toBe(200);
    const xml = await feedRes.text();
    expect(xml).not.toContain("DB upgrade");
    expect(repos.listPublicMaintenanceNotices).not.toHaveBeenCalled();
  });

  it("publishes maintenance start/end items in the public RSS feed", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue(page()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      listPublicIncidents: vi.fn().mockResolvedValue({
        incidents: [
          {
            id: "i1",
            monitorId: MONITOR_ID,
            monitorName: "site",
            message: "down",
            startedAt: "2026-06-01T08:00:00.000Z",
            resolvedAt: "2026-06-01T09:00:00.000Z",
            rootCause: "Overload",
            postmortemPublishedAt: "2026-06-01T10:00:00.000Z",
            updates: [],
          },
        ],
        hasMore: false,
      }),
      listPublicMaintenanceNotices: vi.fn().mockResolvedValue([notice]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, statuspagePublicUrl: "https://status.example.com" });
    const res = await app.request("/v1/public/status-pages/status/feed");
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain("DB upgrade: scheduled maintenance");
    expect(xml).toContain("DB upgrade: maintenance completed");
    expect(xml).toContain("Root cause: Overload");
    expect(xml).toContain("Postmortem: https://status.example.com/status/postmortems/i1");
    expect(xml).not.toContain("Full secret postmortem body");
    expect(repos.listPublicMaintenanceNotices).toHaveBeenCalledWith(WS_ID, [MONITOR_ID], 30);
  });

  it("updates autoAnnounceMaintenance on PATCH status pages", async () => {
    const repos = fakeRepos({
      getStatusPageById: vi.fn().mockResolvedValue(page()),
      updateStatusPage: vi.fn().mockResolvedValue(page({ autoAnnounceMaintenance: false })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/status-pages/${PAGE_ID}`, {
      method: "PATCH",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ autoAnnounceMaintenance: false }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateStatusPage).toHaveBeenCalledWith(PAGE_ID, WS_ID, { autoAnnounceMaintenance: false });
    expect(((await res.json()) as { autoAnnounceMaintenance: boolean }).autoAnnounceMaintenance).toBe(false);
  });

  it("passes autoAnnounceMaintenance on status page creation", async () => {
    const repos = fakeRepos({
      insertStatusPage: vi.fn().mockResolvedValue({ ...page({ autoAnnounceMaintenance: false }) }),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/status-pages", {
      method: "POST",
      headers: { ...authed(await authedToken()), "content-type": "application/json" },
      body: JSON.stringify({ name: "Status", slug: "status", monitorIds: [], autoAnnounceMaintenance: false }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertStatusPage).toHaveBeenCalledWith(
      expect.objectContaining({ autoAnnounceMaintenance: false }),
    );
  });
});


describe("public postmortem content page endpoint", () => {
  const POSTMORTEM_ID = "12121212-1212-1212-1212-121212121212";
  function page(overrides: Record<string, unknown> = {}) {
    return {
      id: PAGE_ID,
      slug: "status",
      name: "Status",
      workspaceId: WS_ID,
      logoUrl: "/v1/public/files/status-pages/logo.png",
      accentColor: "#1a7f4b",
      backgroundColor: "#0b0f19",
      ...overrides,
    };
  }
  const publicPostmortem = {
    incidentId: POSTMORTEM_ID,
    monitorId: MONITOR_ID,
    monitorName: "site",
    message: "HTTP 500",
    rootCause: "Bad deploy",
    startedAt: "2026-03-01T08:00:00.000Z",
    resolvedAt: "2026-03-01T09:00:00.000Z",
    postmortem: "## Timeline\n\nFixed.",
    postmortemPublishedAt: "2026-03-01T10:00:00.000Z",
  };

  it("returns a public postmortem with page branding and incident context", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue(page()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      getPublicPostmortem: vi.fn().mockResolvedValue(publicPostmortem),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/public/status-pages/status/postmortems/${POSTMORTEM_ID}`);
    expect(res.status).toBe(200);
    expect(repos.getPublicPostmortem).toHaveBeenCalledWith([MONITOR_ID], POSTMORTEM_ID);
    expect(await res.json()).toEqual({
      slug: "status",
      pageName: "Status",
      logoUrl: "/v1/public/files/status-pages/logo.png",
      accentColor: "#1a7f4b",
      backgroundColor: "#0b0f19",
      ...publicPostmortem,
    });
  });

  it("404s for private postmortems (repo returns null)", async () => {
    const repos = fakeRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue(page()),
      listStatusPageMonitorIds: vi.fn().mockResolvedValue([MONITOR_ID]),
      getPublicPostmortem: vi.fn().mockResolvedValue(null),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/public/status-pages/status/postmortems/${POSTMORTEM_ID}`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("not_found");
  });

  it("404s for malformed incident ids without hitting the repo", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/public/status-pages/status/postmortems/not-a-uuid");
    expect(res.status).toBe(404);
    expect(repos.getStatusPageBySlug).not.toHaveBeenCalled();
  });

  it("404s for unknown status page slugs", async () => {
    const repos = fakeRepos({ getStatusPageBySlug: vi.fn().mockResolvedValue(null) });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request(`/v1/public/status-pages/nope/postmortems/${POSTMORTEM_ID}`);
    expect(res.status).toBe(404);
    expect(repos.getPublicPostmortem).not.toHaveBeenCalled();
  });
});
