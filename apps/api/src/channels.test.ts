import { describe, expect, it, vi } from "vitest";
import { signSession } from "./auth";
import { createApp, createChannelTestSender } from "./app";
import type { Database, NotificationChannel } from "@staysgreen/db";
import type { Repos } from "./repositories";

// Hoisted by Vitest: must stay at module top level (see Vitest 5 mock rules).
vi.mock("@staysgreen/notifications", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@staysgreen/notifications")>();
  return {
    ...mod,
    deliverWithRetry: vi.fn().mockResolvedValue(true),
    sendNtfyTest: vi.fn().mockResolvedValue(true),
    sendGotifyTest: vi.fn().mockResolvedValue(true),
    sendTeamsTest: vi.fn().mockResolvedValue(true),
    sendPagerDutyTest: vi.fn().mockResolvedValue(true),
  };
});

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const MONITOR_ID = "33333333-3333-3333-3333-333333333333";
const CHANNEL_ID = "99999999-9999-9999-9999-999999999999";
const OTHER_CHANNEL_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const WS_ID = "66666666-6666-6666-6666-666666666666";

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

/** Minimal fake repos: only the methods the middleware + these routes touch. */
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
    listMaintenanceWindows: vi.fn().mockResolvedValue([]),
    listMonitors: vi
      .fn()
      .mockResolvedValue([
        {
          id: MONITOR_ID,
          workspaceId: WS_ID,
          name: "site",
          type: "http",
          target: "https://example.com",
          status: "up",
        },
      ]),
    insertMonitor: vi
      .fn()
      .mockResolvedValue({
        id: MONITOR_ID,
        userId: USER_ID,
        workspaceId: WS_ID,
        name: "site",
        type: "http",
        target: "https://example.com",
        port: null,
        intervalSeconds: 60,
        timeoutSeconds: 30,
        status: "pending",
        failureThreshold: 1,
        consecutiveFailures: 0,
        minFailedRegions: 1,
        webhookUrl: null,
        notifyEmail: null,
        slackWebhookUrl: null,
        telegramChatId: null,
        expiryReminderDays: null,
        ignoreTlsErrors: false,
        sslExpiresAt: null,
        keyword: null,
        invertKeyword: false,
        lastCheckedAt: null,
        createdAt: new Date(),
      }),
    getMonitor: vi.fn().mockResolvedValue(null),
    updateMonitor: vi.fn().mockResolvedValue(null),
    listNotificationChannels: vi.fn().mockResolvedValue([makeChannel()]),
    getNotificationChannel: vi.fn().mockImplementation(async (id: string) =>
      id === CHANNEL_ID ? makeChannel() : null,
    ),
    insertNotificationChannel: vi
      .fn()
      .mockImplementation(async (values: Record<string, unknown>) => makeChannel(values as never)),
    updateNotificationChannel: vi
      .fn()
      .mockImplementation(async (_id: string, _ws: string, patch: Record<string, unknown>) =>
        makeChannel(patch),
      ),
    deleteNotificationChannel: vi.fn().mockResolvedValue(true),
    countChannelMonitors: vi.fn().mockResolvedValue(3),
    ownsNotificationChannels: vi.fn().mockResolvedValue(true),
    setMonitorNotificationChannels: vi.fn().mockResolvedValue(undefined),
    listMonitorNotificationChannelIds: vi.fn().mockResolvedValue([CHANNEL_ID]),
    listMonitorNotificationChannelMap: vi
      .fn()
      .mockResolvedValue(new Map([[MONITOR_ID, [CHANNEL_ID]]])),
    insertAuditLog: vi.fn().mockResolvedValue(undefined),
    insertNotificationDelivery: vi.fn().mockImplementation(async (values: Record<string, unknown>) => ({
      id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
      retriedFromId: null,
      createdAt: new Date(),
      ...values,
    })),
    getNotificationDelivery: vi.fn().mockResolvedValue(null),
    listNotificationDeliveries: vi.fn().mockResolvedValue({ deliveries: [], hasMore: false }),
    hasRecentDeliveryRetry: vi.fn().mockResolvedValue(false),
    ...overrides,
  } as unknown as Repos;
}

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function app(repos: Repos = fakeRepos(), sender?: never) {
  return createApp({
    db: fakeDb,
    jwtSecret: JWT_SECRET,
    repos,
    ...(sender !== undefined ? { channelTestSender: sender } : {}),
  });
}

const TOKEN = await signSession(USER_ID, JWT_SECRET);

function headers() {
  return {
    authorization: `Bearer ${TOKEN}`,
    "x-workspace-id": WS_ID,
  };
}

describe("notification channels CRUD", () => {
  it("creates a slack channel (201) and returns it with monitorCount", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Ops Slack", type: "slack", slackWebhookUrl: "https://hooks.slack.com/services/T/B/X" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; name: string; monitorCount: number };
    expect(body.name).toBe("Ops Slack");
    expect(body.monitorCount).toBe(0);
    expect(repos.insertNotificationChannel).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WS_ID, name: "Ops Slack", type: "slack" }),
    );
  });

  it("creates a webhook channel with secret and notify_on (201)", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Ops hook",
        type: "webhook",
        webhookUrl: "https://hooks.example.com/monitor",
        webhookSecret: "s3cret",
        notifyOn: "down_only",
      }),
    });
    expect(res.status).toBe(201);
    expect(repos.insertNotificationChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "webhook",
        webhookUrl: "https://hooks.example.com/monitor",
        webhookSecret: "s3cret",
        notifyOn: "down_only",
      }),
    );
  });

  it("creates a discord channel (201) and rejects a wrong Discord URL", async () => {
    const repos = fakeRepos();
    const good = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Discord ops",
        type: "discord",
        discordWebhookUrl: "https://discord.com/api/webhooks/123/abc",
      }),
    });
    expect(good.status).toBe(201);
    const bad = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Discord ops", type: "discord", discordWebhookUrl: "https://hooks.slack.com/x" }),
    });
    expect(bad.status).toBe(400);
  });

  it("defaults notify_on to 'all' when omitted", async () => {
    const repos = fakeRepos();
    await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Ops hook", type: "webhook", webhookUrl: "https://hooks.example.com/monitor" }),
    });
    expect(repos.insertNotificationChannel).toHaveBeenCalledWith(
      expect.objectContaining({ notifyOn: "all" }),
    );
  });

  it("rejects invalid notify_on and a plain-http webhook URL", async () => {
    const badNotify = await app().request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Ops hook",
        type: "webhook",
        webhookUrl: "https://hooks.example.com/monitor",
        notifyOn: "sometimes",
      }),
    });
    expect(badNotify.status).toBe(400);
    const badUrl = await app().request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Ops hook", type: "webhook", webhookUrl: "http://hooks.example.com/monitor" }),
    });
    expect(badUrl.status).toBe(400);
  });

  it("rejects an empty name", async () => {
    const res = await app().request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "", type: "email", emailTo: "ops@example.com" }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_body");
  });

  it("requires the per-type config: slack needs a hooks.slack.com URL", async () => {
    const res = await app().request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Slack", type: "slack", slackWebhookUrl: "https://evil.example.com/hook" }),
    });
    expect(res.status).toBe(400);
  });

  it("requires the per-type config: telegram needs a numeric chat id", async () => {
    const res = await app().request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "TG", type: "telegram", telegramChatId: "not-numeric" }),
    });
    expect(res.status).toBe(400);
  });

  it("requires the per-type config: email needs an address", async () => {
    const res = await app().request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Mail", type: "email" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects config fields of other types", async () => {
    const res = await app().request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Slack",
        type: "slack",
        slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
        emailTo: "ops@example.com",
      }),
    });
    expect(res.status).toBe(400);
  });

  it("lists channels of the workspace with monitor counts", async () => {
    const res = await app().request("/v1/notification-channels", { headers: headers() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ id: string; monitorCount: number }>;
    expect(body).toHaveLength(1);
    expect(body[0]!.monitorCount).toBe(3);
  });

  it("updates the name and per-type config via PATCH (merged validation)", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Renamed" }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { name: string }).name).toBe("Renamed");
    expect(repos.updateNotificationChannel).toHaveBeenCalledWith(
      CHANNEL_ID,
      WS_ID,
      expect.objectContaining({ name: "Renamed" }),
    );
  });

  it("rejects a PATCH that would remove the required per-type config", async () => {
    const res = await app().request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ slackWebhookUrl: null }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects a PATCH with another type's config field", async () => {
    const res = await app().request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ telegramChatId: "12345" }),
    });
    expect(res.status).toBe(400);
  });

  it("updates notify_on via PATCH and validates its value", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ notifyOn: "recovery_only" }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateNotificationChannel).toHaveBeenCalledWith(
      CHANNEL_ID,
      WS_ID,
      expect.objectContaining({ notifyOn: "recovery_only" }),
    );
    const bad = await app(repos).request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ notifyOn: "sometimes" }),
    });
    expect(bad.status).toBe(400);
  });

  it("returns 404 for a channel of another workspace (cross-tenant isolation)", async () => {
    const repos = fakeRepos({
      getNotificationChannel: vi.fn().mockResolvedValue(null),
    });
    const res = await app(repos).request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(res.status).toBe(404);
  });

  it("deletes a channel", async () => {
    const res = await app().request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "DELETE",
      headers: headers(),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { deleted: boolean }).deleted).toBe(true);
  });

  it("returns 404 when deleting an unknown channel", async () => {
    const repos = fakeRepos({ deleteNotificationChannel: vi.fn().mockResolvedValue(false) });
    const res = await app(repos).request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "DELETE",
      headers: headers(),
    });
    expect(res.status).toBe(404);
  });

  it("creates an ntfy channel and redacts its token in the response", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Ops ntfy",
        type: "ntfy",
        ntfyServerUrl: "https://ntfy.example.com",
        ntfyTopic: "staysgreen_alerts",
        ntfyToken: "tk_super_secret",
        ntfyPriority: 4,
        ntfyTags: "warning,rotating_light",
        notifyOn: "down_only",
      }),
    });
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain("tk_super_secret");
    expect(text).toContain("[redacted]");
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(body).toMatchObject({
      name: "Ops ntfy",
      type: "ntfy",
      ntfyServerUrl: "https://ntfy.example.com",
      ntfyTopic: "staysgreen_alerts",
      ntfyPriority: 4,
      ntfyTags: "warning,rotating_light",
      ntfyToken: "[redacted]",
      notifyOn: "down_only",
      monitorCount: 0,
    });
    expect(repos.insertNotificationChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "ntfy",
        ntfyServerUrl: "https://ntfy.example.com",
        ntfyTopic: "staysgreen_alerts",
        ntfyToken: "tk_super_secret",
        ntfyPriority: 4,
        ntfyTags: "warning,rotating_light",
        notifyOn: "down_only",
      }),
    );
  });

  it("creates Gotify, Microsoft Teams and PagerDuty channels and persists their config", async () => {
    const repos = fakeRepos();
    const gotify = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Ops Gotify",
        type: "gotify",
        gotifyServerUrl: "https://gotify.example.com",
        gotifyAppToken: "A.gotify_secret",
        gotifyPriority: 8,
      }),
    });
    expect(gotify.status).toBe(201);
    const gotifyText = await gotify.text();
    expect(gotifyText).not.toContain("A.gotify_secret");
    expect(gotifyText).toContain("[redacted]");
    expect(repos.insertNotificationChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "gotify",
        gotifyServerUrl: "https://gotify.example.com",
        gotifyAppToken: "A.gotify_secret",
        gotifyPriority: 8,
      }),
    );

    const teams = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Ops Teams",
        type: "teams",
        teamsWebhookUrl: "https://contoso.webhook.office.com/webhookb2/abc",
      }),
    });
    expect(teams.status).toBe(201);
    const teamsText = await teams.text();
    expect(teamsText).not.toContain("webhookb2/abc");
    expect(teamsText).toContain("[redacted]");
    expect(repos.insertNotificationChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "teams",
        teamsWebhookUrl: "https://contoso.webhook.office.com/webhookb2/abc",
      }),
    );

    const pagerduty = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Ops PagerDuty",
        type: "pagerduty",
        pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
      }),
    });
    expect(pagerduty.status).toBe(201);
    const pdText = await pagerduty.text();
    expect(pdText).not.toContain("0123456789abcdef0123456789abcdef");
    expect(pdText).toContain("[redacted]");
    expect(repos.insertNotificationChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "pagerduty",
        pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
      }),
    );
  });

  it("rejects invalid per-type config for the new channel types", async () => {
    const cases: Array<Record<string, unknown>> = [
      { name: "N", type: "ntfy", ntfyServerUrl: "https://ntfy.sh" }, // missing topic
      { name: "N", type: "ntfy", ntfyServerUrl: "https://ntfy.sh", ntfyTopic: "bad topic" },
      { name: "N", type: "ntfy", ntfyServerUrl: "https://ntfy.sh", ntfyTopic: "ok", ntfyPriority: 9 },
      { name: "N", type: "ntfy", ntfyServerUrl: "https://ntfy.sh", ntfyTopic: "ok", gotifyAppToken: "x" },
      { name: "G", type: "gotify", gotifyServerUrl: "https://gotify.example.com" }, // missing token
      { name: "G", type: "gotify", gotifyServerUrl: "https://gotify.example.com", gotifyAppToken: "A.x", gotifyPriority: 11 },
      { name: "T", type: "teams", teamsWebhookUrl: "https://evil.example.com/hook" },
      { name: "T", type: "teams", teamsWebhookUrl: "http://contoso.webhook.office.com/x" },
      { name: "P", type: "pagerduty", pagerdutyRoutingKey: "short" },
      { name: "P", type: "pagerduty" },
    ];
    for (const payload of cases) {
      const res = await app().request("/v1/notification-channels", {
        method: "POST",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      expect(res.status, JSON.stringify(payload)).toBe(400);
    }
  });

  it("redacts saved secrets in list responses and supports signed internal reveal", async () => {
    const secretChannel = makeChannel({
      type: "gotify",
      slackWebhookUrl: null,
      gotifyServerUrl: "https://gotify.example.com",
      gotifyAppToken: "A.secret_token",
      gotifyPriority: 5,
    });
    const repos = fakeRepos({ listNotificationChannels: vi.fn().mockResolvedValue([secretChannel]) });
    const res = await app(repos).request("/v1/notification-channels", { headers: headers() });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("A.secret_token");
    expect(text).toContain("[redacted]");
    expect(JSON.parse(text)[0].gotifyServerUrl).toBe("https://gotify.example.com");

    const { signInternalSecretsHeader, INTERNAL_SECRETS_HEADER } = await import("./channel-secrets");
    const internal = await app(repos).request("/v1/notification-channels", {
      headers: { ...headers(), [INTERNAL_SECRETS_HEADER]: signInternalSecretsHeader(JWT_SECRET) },
    });
    const internalText = await internal.text();
    expect(internalText).toContain("A.secret_token");
  });

  it("PATCH preserves stored secrets when omitted or sent as the redaction sentinel", async () => {
    const existing = makeChannel({
      type: "ntfy",
      slackWebhookUrl: null,
      ntfyServerUrl: "https://ntfy.example.com",
      ntfyTopic: "ops",
      ntfyToken: "tk_stored",
      ntfyPriority: 3,
      ntfyTags: "warning",
    });
    const repos = fakeRepos({ getNotificationChannel: vi.fn().mockResolvedValue(existing) });
    const res = await app(repos).request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Renamed ntfy",
        ntfyTopic: "ops2",
        ntfyToken: "[redacted]",
        ntfyPriority: 5,
        ntfyTags: "skull",
      }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("tk_stored");
    expect(repos.updateNotificationChannel).toHaveBeenCalledWith(
      CHANNEL_ID,
      WS_ID,
      expect.objectContaining({
        name: "Renamed ntfy",
        ntfyTopic: "ops2",
        ntfyToken: "tk_stored",
        ntfyPriority: 5,
        ntfyTags: "skull",
      }),
    );

    const replaced = fakeRepos({ getNotificationChannel: vi.fn().mockResolvedValue(existing) });
    const res2 = await app(replaced).request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ ntfyToken: "tk_new" }),
    });
    expect(res2.status).toBe(200);
    expect(replaced.updateNotificationChannel).toHaveBeenCalledWith(
      CHANNEL_ID,
      WS_ID,
      expect.objectContaining({ ntfyToken: "tk_new" }),
    );
    expect(await res2.text()).not.toContain("tk_new");
  });

  it("PATCH accepts redacted sentinels on URL/token secret fields and keeps stored values", async () => {
    const existing = makeChannel({
      type: "webhook",
      slackWebhookUrl: null,
      webhookUrl: "https://hooks.example.com/secret-path",
      webhookSecret: "whsec_stored",
    });
    const repos = fakeRepos({ getNotificationChannel: vi.fn().mockResolvedValue(existing) });
    const res = await app(repos).request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Renamed hook",
        webhookUrl: "[redacted]",
        webhookSecret: "[redacted]",
      }),
    });
    expect(res.status).toBe(200);
    expect(repos.updateNotificationChannel).toHaveBeenCalledWith(
      CHANNEL_ID,
      WS_ID,
      expect.objectContaining({
        webhookUrl: "https://hooks.example.com/secret-path",
        webhookSecret: "whsec_stored",
      }),
    );
    const text = await res.text();
    expect(text).not.toContain("secret-path");
    expect(text).not.toContain("whsec_stored");
  });

  it("audit entries for channel mutations never include secret values", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "Secret hook",
        type: "webhook",
        webhookUrl: "https://hooks.example.com/top-secret-path",
        webhookSecret: "whsec_top_secret",
      }),
    });
    expect(res.status).toBe(201);
    const auditMock = repos.insertAuditLog as ReturnType<typeof vi.fn>;
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "notification_channel.created",
        targetType: "notification_channel",
      }),
    );
    const metadata = JSON.stringify(auditMock.mock.calls.at(-1)![0].metadata);
    expect(metadata).not.toContain("top-secret-path");
    expect(metadata).not.toContain("whsec_top_secret");
    expect(metadata).toContain("Secret hook");
  });
});

describe("notification channels role gates", () => {
  function withRole(r: string) {
    const repos = fakeRepos({
      getMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: r, createdAt: new Date() }),
    });
    return repos;
  }

  it("viewer can read but not create", async () => {
    const repos = withRole("viewer");
    const read = await app(repos).request("/v1/notification-channels", { headers: headers() });
    expect(read.status).toBe(200);
    const create = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "X", type: "email", emailTo: "x@example.com" }),
    });
    expect(create.status).toBe(403);
    expect(repos.insertNotificationChannel).not.toHaveBeenCalled();
  });

  it("viewer cannot patch, delete or test-send", async () => {
    const repos = withRole("viewer");
    const sender = vi.fn().mockResolvedValue({ ok: true });
    const a = app(repos, sender as never);
    const patch = await a.request(`/v1/notification-channels/${CHANNEL_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "X" }),
    });
    expect(patch.status).toBe(403);
    const del = await a.request(`/v1/notification-channels/${CHANNEL_ID}`, { method: "DELETE", headers: headers() });
    expect(del.status).toBe(403);
    const test = await a.request(`/v1/notification-channels/${CHANNEL_ID}/test`, { method: "POST", headers: headers() });
    expect(test.status).toBe(403);
    expect(sender).not.toHaveBeenCalled();
  });

  it("member (non-viewer) can create", async () => {
    const repos = withRole("member");
    const res = await app(repos).request("/v1/notification-channels", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ name: "X", type: "email", emailTo: "x@example.com" }),
    });
    expect(res.status).toBe(201);
  });

  it("unauthenticated requests are rejected", async () => {
    const res = await app().request("/v1/notification-channels");
    expect(res.status).toBe(401);
  });
});

describe("channel test-send", () => {
  it("sends a test message through the channel and returns ok", async () => {
    const sender = vi.fn().mockResolvedValue({ ok: true });
    const res = await app(fakeRepos(), sender as never).request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
    const channel = sender.mock.calls[0]![0] as NotificationChannel;
    expect(channel.id).toBe(CHANNEL_ID);
    expect(channel.type).toBe("slack");
  });

  it("maps telegram_not_configured to 503 (clear UI error)", async () => {
    const sender = vi.fn().mockResolvedValue({ ok: false, error: "telegram_not_configured" });
    const res = await app(fakeRepos(), sender as never).request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("telegram_not_configured");
  });

  it("maps smtp_not_configured to 503", async () => {
    const sender = vi.fn().mockResolvedValue({ ok: false, error: "smtp_not_configured" });
    const res = await app(fakeRepos(), sender as never).request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(res.status).toBe(503);
  });

  it("maps delivery failures to 502", async () => {
    const sender = vi.fn().mockResolvedValue({ ok: false, error: "delivery_failed" });
    const res = await app(fakeRepos(), sender as never).request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(res.status).toBe(502);
  });

  it("returns 404 for a channel of another workspace", async () => {
    const repos = fakeRepos({ getNotificationChannel: vi.fn().mockResolvedValue(null) });
    const sender = vi.fn().mockResolvedValue({ ok: true });
    const res = await app(repos, sender as never).request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(res.status).toBe(404);
    expect(sender).not.toHaveBeenCalled();
  });

  it("does not leak the test sender without a session", async () => {
    const sender = vi.fn().mockResolvedValue({ ok: true });
    const res = await app(fakeRepos(), sender as never).request(`/v1/notification-channels/${CHANNEL_ID}/test`, {
      method: "POST",
    });
    expect(res.status).toBe(401);
    expect(sender).not.toHaveBeenCalled();
  });
});

describe("default channel test sender", () => {
  it("posts to the slack webhook via deliverWithRetry", async () => {
    const { deliverWithRetry } = await import("@staysgreen/notifications");
    const sender = createChannelTestSender(null, null);
    const result = await sender(makeChannel());
    expect(result).toEqual({ ok: true });
    expect(deliverWithRetry).toHaveBeenCalledWith("https://hooks.slack.com/services/T000/B000/XXXX", expect.anything());
  });

  it("reports telegram_not_configured without a bot token", async () => {
    const sender = createChannelTestSender(null, null);
    const result = await sender(makeChannel({ type: "telegram", slackWebhookUrl: null, telegramChatId: "12345" }));
    expect(result).toEqual({ ok: false, error: "telegram_not_configured" });
  });

  it("sends a telegram test message with a token", async () => {
    const { deliverWithRetry } = await import("@staysgreen/notifications");
    const sender = createChannelTestSender(null, "bot-token");
    const result = await sender(makeChannel({ type: "telegram", slackWebhookUrl: null, telegramChatId: "12345" }));
    expect(result).toEqual({ ok: true });
    // last call: earlier tests in this file also go through the mocked core
    const [url] = (deliverWithRetry as ReturnType<typeof vi.fn>).mock.calls.at(-1) as [string, unknown];
    expect(url).toBe("https://api.telegram.org/botbot-token/sendMessage");
  });

  it("reports smtp_not_configured for email channels without a mailer", async () => {
    const sender = createChannelTestSender(null, null);
    const result = await sender(makeChannel({ type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" }));
    expect(result).toEqual({ ok: false, error: "smtp_not_configured" });
  });

  it("sends an email test through the mailer", async () => {
    const mailer = { send: vi.fn().mockResolvedValue(true) };
    const sender = createChannelTestSender(mailer as never, null);
    const result = await sender(makeChannel({ type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" }));
    expect(result).toEqual({ ok: true });
    expect(mailer.send).toHaveBeenCalledWith(
      "ops@example.com",
      expect.any(String),
      expect.any(String),
      expect.stringContaining("StaysGreen"),
    );
  });

  it("posts a signed test payload for webhook channels", async () => {
    const { deliverWithRetry } = await import("@staysgreen/notifications");
    const sender = createChannelTestSender(null, null);
    const channel = makeChannel({
      type: "webhook",
      slackWebhookUrl: null,
      webhookUrl: "https://hooks.example.com/x",
      webhookSecret: "s3cret",
    });
    const result = await sender(channel);
    expect(result).toEqual({ ok: true });
    const [url, payload, options] = (deliverWithRetry as ReturnType<typeof vi.fn>).mock.calls.at(-1) as unknown as [
      string,
      unknown,
      { headers: Record<string, string> },
    ];
    expect(url).toBe("https://hooks.example.com/x");
    expect((payload as { event: string }).event).toBe("test");
    expect(options.headers["x-monitoring-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it("reports missing_config for webhook channels without a URL", async () => {
    const sender = createChannelTestSender(null, null);
    const result = await sender(makeChannel({ type: "webhook", slackWebhookUrl: null, webhookUrl: null }));
    expect(result).toEqual({ ok: false, error: "missing_config" });
  });

  it("posts a Discord test payload ({ content })", async () => {
    const { deliverWithRetry } = await import("@staysgreen/notifications");
    const sender = createChannelTestSender(null, null);
    const result = await sender(
      makeChannel({
        type: "discord",
        slackWebhookUrl: null,
        discordWebhookUrl: "https://discord.com/api/webhooks/123/abc",
      }),
    );
    expect(result).toEqual({ ok: true });
    const [url, payload] = (deliverWithRetry as ReturnType<typeof vi.fn>).mock.calls.at(-1) as unknown as [
      string,
      { content: string },
    ];
    expect(url).toBe("https://discord.com/api/webhooks/123/abc");
    expect(payload.content).toContain("is working");
  });

  it("reports missing_config for discord channels without a URL", async () => {
    const sender = createChannelTestSender(null, null);
    const result = await sender(makeChannel({ type: "discord", slackWebhookUrl: null, discordWebhookUrl: null }));
    expect(result).toEqual({ ok: false, error: "missing_config" });
  });

  it("sends ntfy test messages with the shared sender and channel config", async () => {
    const { sendNtfyTest } = await import("@staysgreen/notifications");
    const sender = createChannelTestSender(null, null);
    const channel = makeChannel({
      type: "ntfy",
      slackWebhookUrl: null,
      ntfyServerUrl: "https://ntfy.example.com",
      ntfyTopic: "ops_alerts",
      ntfyToken: "tk_secret",
      ntfyPriority: 4,
      ntfyTags: "warning",
    });
    const result = await sender(channel);
    expect(result).toEqual({ ok: true });
    expect(sendNtfyTest).toHaveBeenCalledWith(
      {
        serverUrl: "https://ntfy.example.com",
        topic: "ops_alerts",
        token: "tk_secret",
        priority: 4,
        tags: "warning",
      },
      "Ops Slack",
    );
    (sendNtfyTest as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    expect(await sender(channel)).toEqual({ ok: false, error: "delivery_failed" });
    expect(
      await sender(makeChannel({ type: "ntfy", slackWebhookUrl: null, ntfyServerUrl: "https://ntfy.sh" })),
    ).toEqual({ ok: false, error: "missing_config" });
  });

  it("sends Gotify test messages with the shared sender and channel config", async () => {
    const { sendGotifyTest } = await import("@staysgreen/notifications");
    const sender = createChannelTestSender(null, null);
    const channel = makeChannel({
      type: "gotify",
      slackWebhookUrl: null,
      gotifyServerUrl: "https://gotify.example.com",
      gotifyAppToken: "A.secret",
      gotifyPriority: 8,
    });
    const result = await sender(channel);
    expect(result).toEqual({ ok: true });
    expect(sendGotifyTest).toHaveBeenCalledWith(
      { serverUrl: "https://gotify.example.com", appToken: "A.secret", priority: 8 },
      "Ops Slack",
    );
    (sendGotifyTest as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    expect(await sender(channel)).toEqual({ ok: false, error: "delivery_failed" });
    expect(
      await sender(makeChannel({ type: "gotify", slackWebhookUrl: null, gotifyServerUrl: "https://gotify.example.com" })),
    ).toEqual({ ok: false, error: "missing_config" });
  });

  it("sends Microsoft Teams test messages with the shared sender", async () => {
    const { sendTeamsTest } = await import("@staysgreen/notifications");
    const sender = createChannelTestSender(null, null);
    const channel = makeChannel({
      type: "teams",
      slackWebhookUrl: null,
      teamsWebhookUrl: "https://contoso.webhook.office.com/webhookb2/abc",
    });
    expect(await sender(channel)).toEqual({ ok: true });
    expect(sendTeamsTest).toHaveBeenCalledWith(
      "https://contoso.webhook.office.com/webhookb2/abc",
      "Ops Slack",
    );
    (sendTeamsTest as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    expect(await sender(channel)).toEqual({ ok: false, error: "delivery_failed" });
    expect(await sender(makeChannel({ type: "teams", slackWebhookUrl: null }))).toEqual({
      ok: false,
      error: "missing_config",
    });
  });

  it("sends PagerDuty test events with the shared sender", async () => {
    const { sendPagerDutyTest } = await import("@staysgreen/notifications");
    const sender = createChannelTestSender(null, null);
    const channel = makeChannel({
      type: "pagerduty",
      slackWebhookUrl: null,
      pagerdutyRoutingKey: "0123456789abcdef0123456789abcdef",
    });
    expect(await sender(channel)).toEqual({ ok: true });
    expect(sendPagerDutyTest).toHaveBeenCalledWith(
      { routingKey: "0123456789abcdef0123456789abcdef" },
      "Ops Slack",
    );
    (sendPagerDutyTest as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    expect(await sender(channel)).toEqual({ ok: false, error: "delivery_failed" });
    expect(await sender(makeChannel({ type: "pagerduty", slackWebhookUrl: null }))).toEqual({
      ok: false,
      error: "missing_config",
    });
  });
});

describe("monitor ↔ notification channel links", () => {
  it("creates a monitor with channels and links them", async () => {
    const repos = fakeRepos();
    const res = await app(repos).request("/v1/monitors", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        notificationChannelIds: [CHANNEL_ID],
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { notificationChannelIds: string[] };
    expect(body.notificationChannelIds).toEqual([CHANNEL_ID]);
    expect(repos.setMonitorNotificationChannels).toHaveBeenCalledWith(MONITOR_ID, [CHANNEL_ID]);
  });

  it("rejects monitors linked to channels of another workspace", async () => {
    const repos = fakeRepos({ ownsNotificationChannels: vi.fn().mockResolvedValue(false) });
    const res = await app(repos).request("/v1/monitors", {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        name: "site",
        type: "http",
        target: "https://example.com",
        notificationChannelIds: [OTHER_CHANNEL_ID],
      }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("channel_not_owned");
    expect(repos.insertMonitor).not.toHaveBeenCalled();
    expect(repos.setMonitorNotificationChannels).not.toHaveBeenCalled();
  });

  it("replaces the channel selection on PATCH (empty array clears)", async () => {
    const repos = fakeRepos({
      updateMonitor: vi.fn().mockResolvedValue({
        id: MONITOR_ID,
        workspaceId: WS_ID,
        name: "site",
        type: "http",
        target: "https://example.com",
        status: "up",
      }),
    });
    const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ notificationChannelIds: [] }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { notificationChannelIds: string[] }).notificationChannelIds).toEqual([CHANNEL_ID]);
    expect(repos.setMonitorNotificationChannels).toHaveBeenCalledWith(MONITOR_ID, []);
  });

  it("rejects PATCH with unowned channel ids", async () => {
    const repos = fakeRepos({
      getMonitor: vi.fn().mockResolvedValue({ id: MONITOR_ID, workspaceId: WS_ID, type: "http" }),
      ownsNotificationChannels: vi.fn().mockResolvedValue(false),
    });
    const res = await app(repos).request(`/v1/monitors/${MONITOR_ID}`, {
      method: "PATCH",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ notificationChannelIds: [OTHER_CHANNEL_ID] }),
    });
    expect(res.status).toBe(403);
    expect(repos.updateMonitor).not.toHaveBeenCalled();
  });

  it("includes notificationChannelIds in the monitor list", async () => {
    const res = await app().request("/v1/monitors", { headers: headers() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ id: string; notificationChannelIds: string[] }>;
    expect(body[0]!.notificationChannelIds).toEqual([CHANNEL_ID]);
  });
});
