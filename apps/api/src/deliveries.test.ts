import { describe, expect, it, vi } from "vitest";
import { signSession } from "./auth";
import { createApp, type AppDeps } from "./app";
import type { Database, NotificationChannel, NotificationDelivery } from "@staysgreen/db";
import type { Repos } from "./repositories";
import type { ChannelSendResult } from "./channel-sender";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const MONITOR_ID = "33333333-3333-3333-3333-333333333333";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const CHANNEL_ID = "99999999-9999-9999-9999-999999999999";
const DELIVERY_ID = "dddddddd-dddd-dddd-dddd-dddddddddddd";

function makeChannel(overrides: Partial<NotificationChannel> = {}): NotificationChannel {
  return {
    id: CHANNEL_ID,
    workspaceId: WS_ID,
    name: "Ops Slack",
    type: "slack",
    slackWebhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX",
    telegramChatId: null,
    emailTo: null,
    webhookUrl: null,
    webhookSecret: null,
    discordWebhookUrl: null,
    ntfyServerUrl: null,
    ntfyTopic: null,
    ntfyToken: null,
    ntfyPriority: null,
    ntfyTags: null,
    gotifyServerUrl: null,
    gotifyAppToken: null,
    gotifyPriority: null,
    teamsWebhookUrl: null,
    pagerdutyRoutingKey: null,
    notifyOn: "all",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeDelivery(overrides: Partial<NotificationDelivery> = {}): NotificationDelivery {
  return {
    id: DELIVERY_ID,
    workspaceId: WS_ID,
    channelId: CHANNEL_ID,
    channelName: "Ops Slack",
    channelType: "slack",
    monitorId: MONITOR_ID,
    incidentId: "55555555-5555-5555-5555-555555555555",
    eventType: "incident_opened",
    status: "failed",
    httpStatus: 502,
    errorMessage: "HTTP 502",
    attemptCount: 2,
    durationMs: 42,
    payload: {
      version: 1,
      kind: "incident",
      event: "incident_opened",
      monitor: { id: MONITOR_ID, name: "site", target: "https://example.com", type: "http" },
      outcome: { responseTimeMs: null, error: "HTTP 500" },
      link: null,
    },
    retriedFromId: null,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    ...overrides,
  };
}

function fakeRepos(overrides: Partial<Repos> = {}): Repos {
  return {
    getMember: vi
      .fn()
      .mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "owner", createdAt: new Date() }),
    getWorkspace: vi.fn().mockResolvedValue({ id: WS_ID, name: "Test workspace", createdAt: new Date() }),
    listWorkspacesForUser: vi.fn().mockResolvedValue([
      { workspace: { id: WS_ID, name: "Test workspace", createdAt: new Date() }, role: "owner" },
    ]),
    getNotificationChannel: vi.fn().mockImplementation(async (id: string) =>
      id === CHANNEL_ID ? makeChannel() : null,
    ),
    getNotificationDelivery: vi.fn().mockImplementation(async (id: string) =>
      id === DELIVERY_ID ? makeDelivery() : null,
    ),
    listNotificationDeliveries: vi
      .fn()
      .mockResolvedValue({ deliveries: [makeDelivery()], hasMore: false }),
    insertNotificationDelivery: vi.fn().mockImplementation(async (values: Record<string, unknown>) => ({
      id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      retriedFromId: null,
      createdAt: new Date("2026-12-01T10:05:00Z"),
      ...values,
    })),
    hasRecentDeliveryRetry: vi.fn().mockResolvedValue(false),
    insertAuditLog: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as Repos;
}

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function app(
  repos: Repos = fakeRepos(),
  deps: Partial<AppDeps> = {},
) {
  return createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos, ...deps });
}

const TOKEN = await signSession(USER_ID, JWT_SECRET);

function headers() {
  return { authorization: `Bearer ${TOKEN}`, "x-workspace-id": WS_ID };
}

describe("GET /v1/notification-deliveries", () => {
  it("lists deliveries with default pagination and is readable by viewers", async () => {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({
        workspaceId: WS_ID,
        userId: USER_ID,
        role: "viewer",
        createdAt: new Date(),
      }),
    });
    const res = await app(repos).request("/v1/notification-deliveries", { headers: headers() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { deliveries: NotificationDelivery[]; hasMore: boolean; limit: number; offset: number };
    expect(body.deliveries).toHaveLength(1);
    expect(body).toMatchObject({ hasMore: false, limit: 50, offset: 0 });
    expect(repos.listNotificationDeliveries).toHaveBeenCalledWith(WS_ID, {
      channelId: undefined,
      monitorId: undefined,
      incidentId: undefined,
      status: undefined,
      eventType: undefined,
      limit: 50,
      offset: 0,
    });
  });

  it("passes channel, monitor, incident, status, event and pagination filters to the repo", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request(
      `/v1/notification-deliveries?channelId=${CHANNEL_ID}&monitorId=${MONITOR_ID}&incidentId=55555555-5555-5555-5555-555555555555&status=failed&event=incident_resolved&limit=10&offset=20`,
      { headers: headers() },
    );
    expect(res.status).toBe(200);
    expect(repos.listNotificationDeliveries).toHaveBeenCalledWith(WS_ID, {
      channelId: CHANNEL_ID,
      monitorId: MONITOR_ID,
      incidentId: "55555555-5555-5555-5555-555555555555",
      status: "failed",
      eventType: "incident_resolved",
      limit: 10,
      offset: 20,
    });
  });

  it("rejects invalid filter values with 400 invalid_query", async () => {
    for (const qs of [
      "status=unknown",
      "event=digest",
      "limit=0",
      "limit=101",
      "offset=-1",
      "channelId=not-a-uuid",
    ]) {
      const repos = fakeRepos();
      const res = await app(repos).request(`/v1/notification-deliveries?${qs}`, { headers: headers() });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_query");
      expect(repos.listNotificationDeliveries).not.toHaveBeenCalled();
    }
  });

  it("requires authentication", async () => {
    const res = await app().request("/v1/notification-deliveries");
    expect(res.status).toBe(401);
  });
});

describe("POST /v1/notification-deliveries/:id/retry", () => {
  it("re-sends via the original channel, records a new row, audits and returns it", async () => {
    const repos = fakeRepos();
    const channelSender = vi.fn().mockResolvedValue({
      ok: true,
      httpStatus: 200,
      attempts: 1,
      errorMessage: null,
      durationMs: 12,
    } satisfies ChannelSendResult);
    const res = await app(repos, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; delivery: NotificationDelivery };
    expect(body.ok).toBe(true);
    expect(body.delivery).toMatchObject({
      id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      retriedFromId: DELIVERY_ID,
      channelId: CHANNEL_ID,
      monitorId: MONITOR_ID,
      incidentId: "55555555-5555-5555-5555-555555555555",
      eventType: "incident_opened",
      status: "success",
      httpStatus: 200,
      attemptCount: 1,
      durationMs: 12,
    });
    expect(channelSender).toHaveBeenCalledTimes(1);
    const [sentChannel, sentPayload] = channelSender.mock.calls[0]!;
    expect(sentChannel).toMatchObject({ id: CHANNEL_ID, type: "slack" });
    expect(sentPayload).toMatchObject({
      version: 1,
      kind: "incident",
      event: "incident_opened",
      monitor: { id: MONITOR_ID, name: "site" },
    });
    expect(repos.hasRecentDeliveryRetry).toHaveBeenCalledWith(WS_ID, DELIVERY_ID, expect.any(Date));
    expect(repos.insertNotificationDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WS_ID,
        channelId: CHANNEL_ID,
        channelName: "Ops Slack",
        monitorId: MONITOR_ID,
        incidentId: "55555555-5555-5555-5555-555555555555",
        eventType: "incident_opened",
        status: "success",
        retriedFromId: DELIVERY_ID,
        errorMessage: null,
      }),
    );
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WS_ID,
        userId: USER_ID,
        action: "notification_delivery.retried",
        targetType: "notification_delivery",
        targetId: DELIVERY_ID,
        metadata: expect.objectContaining({
          channelId: CHANNEL_ID,
          event: "incident_opened",
          status: "success",
          newDeliveryId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
        }),
      }),
    );
  });

  it("is write-role gated (viewer 403, member allowed)", async () => {
    const viewerRepos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({
        workspaceId: WS_ID,
        userId: USER_ID,
        role: "viewer",
        createdAt: new Date(),
      }),
    });
    const channelSender = vi.fn().mockResolvedValue({ ok: true });
    const forbidden = await app(viewerRepos, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(forbidden.status).toBe(403);
    expect(channelSender).not.toHaveBeenCalled();
    expect(viewerRepos.insertNotificationDelivery).not.toHaveBeenCalled();

    const memberRepos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({
        workspaceId: WS_ID,
        userId: USER_ID,
        role: "member",
        createdAt: new Date(),
      }),
    });
    const allowed = await app(memberRepos, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(allowed.status).toBe(200);
  });

  it("returns 404 for an unknown or cross-workspace delivery", async () => {
    const repos = fakeRepos({ getNotificationDelivery: vi.fn().mockResolvedValue(null) });
    const channelSender = vi.fn();
    const res = await app(repos, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(404);
    expect(channelSender).not.toHaveBeenCalled();
  });

  it("returns clear 409 channel_deleted errors for deleted/legacy channels", async () => {
    const legacy = fakeRepos({
      getNotificationDelivery: vi.fn().mockResolvedValue(makeDelivery({ channelId: null })),
    });
    const channelSender = vi.fn();
    const res = await app(legacy, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "channel_deleted",
      message: expect.stringContaining("no longer exists"),
    });

    const deleted = fakeRepos({ getNotificationChannel: vi.fn().mockResolvedValue(null) });
    const res2 = await app(deleted, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(res2.status).toBe(409);
    expect(((await res2.json()) as { error: string }).error).toBe("channel_deleted");
    expect(channelSender).not.toHaveBeenCalled();
  });

  it("rate-limits/deduplicates repeated retries with 429 and Retry-After", async () => {
    const repos = fakeRepos({ hasRecentDeliveryRetry: vi.fn().mockResolvedValue(true) });
    const channelSender = vi.fn();
    const res = await app(repos, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(await res.json()).toEqual({ error: "retry_rate_limited", retryAfterSeconds: 30 });
    expect(channelSender).not.toHaveBeenCalled();
    expect(repos.insertNotificationDelivery).not.toHaveBeenCalled();

    // cooldown 0 disables the dedupe check
    const allowedRepos = fakeRepos({ hasRecentDeliveryRetry: vi.fn().mockResolvedValue(true) });
    const ok = await app(allowedRepos, {
      channelSender: vi.fn().mockResolvedValue({ ok: true }),
      retryCooldownMs: 0,
    }).request(`/v1/notification-deliveries/${DELIVERY_ID}/retry`, {
      method: "POST",
      headers: headers(),
    });
    expect(ok.status).toBe(200);
    expect(allowedRepos.hasRecentDeliveryRetry).not.toHaveBeenCalled();
  });

  it("rejects a corrupted stored payload with 422 invalid_payload", async () => {
    const repos = fakeRepos({
      getNotificationDelivery: vi
        .fn()
        .mockResolvedValue(makeDelivery({ payload: { version: 1, kind: "incident" } })),
    });
    const channelSender = vi.fn();
    const res = await app(repos, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_payload");
    expect(channelSender).not.toHaveBeenCalled();
  });

  it("records failed retries and returns them with ok=false", async () => {
    const repos = fakeRepos();
    const channelSender = vi.fn().mockResolvedValue({
      ok: false,
      error: "delivery_failed",
      httpStatus: 502,
      attempts: 2,
      errorMessage: "HTTP 502",
      durationMs: 30,
    } satisfies ChannelSendResult);
    const res = await app(repos, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; error: string; delivery: NotificationDelivery };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("delivery_failed");
    expect(body.delivery).toMatchObject({
      status: "failed",
      httpStatus: 502,
      errorMessage: "HTTP 502",
      attemptCount: 2,
      durationMs: 30,
    });
    expect(repos.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ status: "failed" }),
      }),
    );
  });

  it("does not fail the retry response when recording or auditing fails", async () => {
    const repos = fakeRepos({
      insertNotificationDelivery: vi.fn().mockRejectedValue(new Error("db down")),
      insertAuditLog: vi.fn().mockRejectedValue(new Error("audit down")),
    });
    const channelSender = vi.fn().mockResolvedValue({ ok: true, httpStatus: 200 });
    const res = await app(repos, { channelSender }).request(
      `/v1/notification-deliveries/${DELIVERY_ID}/retry`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, delivery: null });
  });
});

describe("channel test-send delivery recording", () => {
  it("records successful and failed test sends with details and sanitized payload", async () => {
    const repos = fakeRepos();
    const channelSender = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        httpStatus: 200,
        attempts: 1,
        errorMessage: null,
        durationMs: 9,
      })
      .mockResolvedValueOnce({
        ok: false,
        error: "delivery_failed",
        httpStatus: 502,
        attempts: 2,
        errorMessage: "HTTP 502 at https://hooks.slack.com/services/T/B/SECRET",
        durationMs: 20,
      })
      .mockResolvedValueOnce({
        ok: false,
        error: "smtp_not_configured",
        attempts: 0,
        httpStatus: null,
        errorMessage: "smtp_not_configured",
        durationMs: 0,
      });
    const a = app(repos, { channelSender });

    const ok = await a.request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    const firstRecord = (repos.insertNotificationDelivery as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(firstRecord).toMatchObject({
      workspaceId: WS_ID,
      channelId: CHANNEL_ID,
      channelName: "Ops Slack",
      channelType: "slack",
      monitorId: null,
      incidentId: null,
      eventType: "test",
      status: "success",
      httpStatus: 200,
      attemptCount: 1,
      durationMs: 9,
      errorMessage: null,
      payload: { version: 1, kind: "test", event: "test", channelName: "Ops Slack" },
    });

    const failed = await a.request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(failed.status).toBe(502);
    const secondRecord = (repos.insertNotificationDelivery as ReturnType<typeof vi.fn>).mock.calls[1]![0];
    expect(secondRecord).toMatchObject({
      status: "failed",
      httpStatus: 502,
      attemptCount: 2,
      durationMs: 20,
    });
    expect(secondRecord.errorMessage).toContain("[redacted]");
    expect(secondRecord.errorMessage).not.toContain("SECRET");

    const notConfigured = await a.request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(notConfigured.status).toBe(503);
    const thirdRecord = (repos.insertNotificationDelivery as ReturnType<typeof vi.fn>).mock.calls[2]![0];
    expect(thirdRecord).toMatchObject({
      eventType: "test",
      status: "failed",
      errorMessage: "smtp_not_configured",
      attemptCount: 0,
    });
  });

  it("does not fail the test-send response when recording fails", async () => {
    const repos = fakeRepos({
      insertNotificationDelivery: vi.fn().mockRejectedValue(new Error("db down")),
    });
    const channelSender = vi.fn().mockResolvedValue({ ok: true, httpStatus: 200 });
    const res = await app(repos, { channelSender }).request(
      `/v1/notification-channels/${CHANNEL_ID}/test`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("records test sends when the legacy injected channelTestSender is used", async () => {
    const repos = fakeRepos();
    const channelTestSender = vi.fn().mockResolvedValue({ ok: true });
    const res = await app(repos, { channelTestSender }).request(
      `/v1/notification-channels/${CHANNEL_ID}/test`,
      { method: "POST", headers: headers() },
    );
    expect(res.status).toBe(200);
    expect(repos.insertNotificationDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "test",
        status: "success",
        channelId: CHANNEL_ID,
        payload: expect.objectContaining({ kind: "test", event: "test" }),
      }),
    );
  });
});
