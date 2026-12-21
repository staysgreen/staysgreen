import { describe, expect, it } from "vitest";
import type {
  IncidentTemplate,
  MaintenanceWindow,
  Monitor,
  NotificationChannel,
  StatusPage,
  StatusPageGroup,
} from "@staysgreen/db";
import {
  WORKSPACE_CONFIG_VERSION,
  buildWorkspaceConfig,
  parseWorkspaceConfig,
  planWorkspaceConfigImport,
  type WorkspaceConfigExportSource,
  type WorkspaceConfigImportContext,
} from "./config-transfer";

const WS_ID = "66666666-6666-6666-6666-666666666666";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const HTTP_MONITOR_ID = "33333333-3333-3333-3333-333333333331";
const PUSH_MONITOR_ID = "33333333-3333-3333-3333-333333333332";
const SLACK_CHANNEL_ID = "99999999-9999-9999-9999-999999999991";
const WEBHOOK_CHANNEL_ID = "99999999-9999-9999-9999-999999999992";
const EMAIL_CHANNEL_ID = "99999999-9999-9999-9999-999999999993";
const PAGE_ID = "44444444-4444-4444-4444-444444444441";
const GROUP_INFRA_ID = "77777777-7777-7777-7777-777777777771";
const GROUP_JOBS_ID = "77777777-7777-7777-7777-777777777772";
const WINDOW_SCOPED_ID = "88888888-8888-8888-8888-888888888881";
const WINDOW_ALL_ID = "88888888-8888-8888-8888-888888888882";
const PUSH_TOKEN = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const SLACK_URL = "https://hooks.slack.com/services/T000/B000/SECRET";
const WEBHOOK_URL = "https://hooks.example.com/internal/events";
const WEBHOOK_SECRET = "super-secret-hmac";
const API_HEADER_SECRET = "Bearer super-secret-token";

function makeMonitor(overrides: Record<string, unknown> = {}): Monitor {
  return {
    id: HTTP_MONITOR_ID,
    userId: USER_ID,
    workspaceId: WS_ID,
    name: "API",
    type: "http",
    target: "https://api.example.com/health",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 30,
    status: "up",
    failureThreshold: 3,
    consecutiveFailures: 2,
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
    notifyEmail: "oncall@example.com",
    slackWebhookUrl: null,
    telegramChatId: null,
    expiryReminderDays: 14,
    ignoreTlsErrors: false,
    sslExpiresAt: new Date("2026-05-01T00:00:00Z"),
    domainExpiresAt: null,
    keyword: "healthy",
    invertKeyword: true,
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
    httpMethod: "POST",
    httpHeaders: { Authorization: API_HEADER_SECRET, Accept: "application/json" },
    httpBody: '{"token":"body-secret"}',
    httpExpectedStatus: "200-299",
    httpAssertions: [
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
    ],
    lastCheckedAt: new Date("2026-01-02T00:00:00Z"),
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as Monitor;
}

function makeChannel(overrides: Record<string, unknown> = {}): NotificationChannel {
  return {
    id: SLACK_CHANNEL_ID,
    workspaceId: WS_ID,
    name: "Ops Slack",
    type: "slack",
    slackWebhookUrl: SLACK_URL,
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
  } as NotificationChannel;
}

function makePage(overrides: Record<string, unknown> = {}): StatusPage {
  return {
    id: PAGE_ID,
    userId: USER_ID,
    workspaceId: WS_ID,
    slug: "acme-status",
    name: "Acme Status",
    logoUrl: "https://assets.example.com/logo.png",
    accentColor: "#1a7f4b",
    backgroundColor: "#0b0f19",
    announcement: "All systems operational",
    showUpcomingMaintenance: true,
    autoAnnounceMaintenance: true,
    theme: "classic",
    themeMode: "system",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as StatusPage;
}

function makeGroup(id: string, name: string, position: number): StatusPageGroup {
  return {
    id,
    statusPageId: PAGE_ID,
    name,
    position,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function makeWindow(overrides: Record<string, unknown> = {}): MaintenanceWindow {
  return {
    id: WINDOW_SCOPED_ID,
    workspaceId: WS_ID,
    name: "Database upgrade",
    startsAt: new Date("2026-06-01T02:00:00Z"),
    endsAt: new Date("2026-06-01T03:00:00Z"),
    recurrence: "none",
    monitorIds: [HTTP_MONITOR_ID],
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as MaintenanceWindow;
}

function makeSource(): WorkspaceConfigExportSource {
  const httpMonitor = makeMonitor();
  const pushMonitor = makeMonitor({
    id: PUSH_MONITOR_ID,
    name: "Cron",
    type: "push",
    target: "push",
    port: null,
    keyword: null,
    invertKeyword: false,
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    httpAssertions: null,
    notifyEmail: null,
    slackWebhookUrl: SLACK_URL,
    pushToken: PUSH_TOKEN,
    graceSeconds: 120,
    cronExpression: "0 2 * * *",
    cronTimezone: "Europe/Berlin",
    maxRunSeconds: 600,
    status: "paused",
    createdAt: new Date("2026-01-02T00:00:00Z"),
  });
  const slack = makeChannel();
  const webhook = makeChannel({
    id: WEBHOOK_CHANNEL_ID,
    name: "Ops Webhook",
    type: "webhook",
    slackWebhookUrl: null,
    webhookUrl: WEBHOOK_URL,
    webhookSecret: WEBHOOK_SECRET,
    notifyOn: "down_only",
  });
  const email = makeChannel({
    id: EMAIL_CHANNEL_ID,
    name: "On-call e-mail",
    type: "email",
    slackWebhookUrl: null,
    emailTo: "oncall@example.com",
    notifyOn: "recovery_only",
  });
  const page = makePage();
  const infra = makeGroup(GROUP_INFRA_ID, "Infrastructure", 0);
  const jobs = makeGroup(GROUP_JOBS_ID, "Background jobs", 2);
  const scopedWindow = makeWindow();
  const allWindow = makeWindow({
    id: WINDOW_ALL_ID,
    name: "Global freeze",
    startsAt: new Date("2026-07-01T00:00:00Z"),
    endsAt: new Date("2026-07-01T04:00:00Z"),
    recurrence: "weekly",
    monitorIds: null,
  });
  return {
    workspace: {
      name: "Acme",
      retentionDays: 30,
      digestEnabled: true,
      digestDay: 3,
    },
    monitors: [pushMonitor, httpMonitor],
    notificationChannels: [webhook, email, slack],
    monitorChannelMap: new Map([
      [HTTP_MONITOR_ID, [SLACK_CHANNEL_ID]],
      [PUSH_MONITOR_ID, [WEBHOOK_CHANNEL_ID, SLACK_CHANNEL_ID]],
    ]),
    statusPages: [
      {
        page,
        groups: [jobs, infra],
        monitorAssignments: [
          { monitorId: PUSH_MONITOR_ID, groupId: GROUP_JOBS_ID, position: 3 },
          { monitorId: HTTP_MONITOR_ID, groupId: GROUP_INFRA_ID, position: 1 },
        ],
      },
    ],
    maintenanceWindows: [allWindow, scopedWindow],
    incidentTemplates: [],
  };
}

function emptyContext(overrides: Partial<WorkspaceConfigImportContext> = {}): WorkspaceConfigImportContext {
  return {
    workspaceId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
    currentSettings: { retentionDays: null, digestEnabled: false, digestDay: 1 },
    monitors: [],
    notificationChannels: [],
    monitorChannelMap: new Map(),
    statusPages: [],
    maintenanceWindows: [],
    incidentTemplates: [],
    ...overrides,
  };
}

/** Context mirroring a workspace that already contains `source`. */
function contextFromSource(source: WorkspaceConfigExportSource): WorkspaceConfigImportContext {
  const [pageSource] = source.statusPages;
  return {
    workspaceId: WS_ID,
    currentSettings: {
      retentionDays: source.workspace.retentionDays,
      digestEnabled: source.workspace.digestEnabled,
      digestDay: source.workspace.digestDay,
    },
    monitors: source.monitors,
    notificationChannels: source.notificationChannels,
    monitorChannelMap: source.monitorChannelMap,
    statusPages: source.statusPages,
    maintenanceWindows: source.maintenanceWindows,
    incidentTemplates: source.incidentTemplates,
  };
}

describe("buildWorkspaceConfig", () => {
  it("serializes deterministic keys, workspace settings and all portable sections", () => {
    const payload = buildWorkspaceConfig(makeSource(), {
      includeSecrets: false,
      now: new Date("2026-03-04T05:06:07Z"),
    });
    expect(payload.version).toBe(WORKSPACE_CONFIG_VERSION);
    expect(payload.exportedAt).toBe("2026-03-04T05:06:07.000Z");
    expect(payload.secretsIncluded).toBe(false);
    expect(payload.workspace).toEqual({
      name: "Acme",
      settings: { retentionDays: 30, digestEnabled: true, digestDay: 3 },
    });
    // sorted by name: API < Cron; Ops Slack < Ops Webhook < On-call e-mail (code-point order)
    expect(payload.monitors.map((m) => [m.key, m.name])).toEqual([
      ["monitor-1", "API"],
      ["monitor-2", "Cron"],
    ]);
    expect(payload.monitors[0]!.paused).toBe(false);
    expect(payload.monitors[1]!.paused).toBe(true);
    expect(payload.monitors[1]!.graceSeconds).toBe(120);
    expect(payload.monitors[1]!.cronExpression).toBe("0 2 * * *");
    expect(payload.monitors[1]!.cronTimezone).toBe("Europe/Berlin");
    expect(payload.monitors[1]!.maxRunSeconds).toBe(600);
    expect(payload.notificationChannels.map((c) => [c.key, c.name])).toEqual([
      ["channel-1", "On-call e-mail"],
      ["channel-2", "Ops Slack"],
      ["channel-3", "Ops Webhook"],
    ]);
    expect(payload.monitorChannels).toEqual([
      { monitorKey: "monitor-1", channelKey: "channel-2" },
      { monitorKey: "monitor-2", channelKey: "channel-2" },
      { monitorKey: "monitor-2", channelKey: "channel-3" },
    ]);
    expect(payload.statusPages).toHaveLength(1);
    expect(payload.statusPages[0]!.groups).toEqual([
      { key: "group-1", name: "Infrastructure", position: 0 },
      { key: "group-2", name: "Background jobs", position: 2 },
    ]);
    expect(payload.statusPages[0]!.monitors).toEqual([
      { monitorKey: "monitor-1", groupKey: "group-1", position: 1 },
      { monitorKey: "monitor-2", groupKey: "group-2", position: 3 },
    ]);
    expect(payload.maintenanceWindows).toEqual([
      {
        name: "Database upgrade",
        startsAt: "2026-06-01T02:00:00.000Z",
        endsAt: "2026-06-01T03:00:00.000Z",
        recurrence: "none",
        monitorKeys: ["monitor-1"],
      },
      {
        name: "Global freeze",
        startsAt: "2026-07-01T00:00:00.000Z",
        endsAt: "2026-07-01T04:00:00.000Z",
        recurrence: "weekly",
        monitorKeys: null,
      },
    ]);
  });

  it("round-trips structured HTTP response assertions through export and import planning", () => {
    const source = makeSource();
    const exported = buildWorkspaceConfig(source, { includeSecrets: true });
    expect(exported.monitors[0]!.httpAssertions).toEqual([
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
    ]);
    const parsed = parseWorkspaceConfig(exported);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const plan = planWorkspaceConfigImport(parsed.data, emptyContext());
    expect(plan.ok).toBe(true);
    expect(plan.apply.monitors[0]!.values?.httpAssertions).toEqual([
      { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
    ]);
  });

  it("excludes runtime data and internal identifiers", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const text = JSON.stringify(payload);
    expect(text).not.toContain(HTTP_MONITOR_ID);
    expect(text).not.toContain(PUSH_MONITOR_ID);
    expect(text).not.toContain(SLACK_CHANNEL_ID);
    expect(text).not.toContain(PAGE_ID);
    expect(text).not.toContain(WS_ID);
    expect(payload).not.toHaveProperty("checks");
    expect(payload).not.toHaveProperty("incidents");
    expect(payload).not.toHaveProperty("subscribers");
    expect(payload).not.toHaveProperty("invites");
    expect(payload.statusPages[0]).not.toHaveProperty("domains");
    expect(payload.monitors[0]).not.toHaveProperty("status");
    expect(payload.monitors[0]).not.toHaveProperty("lastCheckedAt");
    expect(payload.monitors[0]).not.toHaveProperty("consecutiveFailures");
  });

  it("redacts secrets, webhook URLs, push tokens and sensitive HTTP data by default", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: false });
    const http = payload.monitors.find((m) => m.name === "API")!;
    expect(http.httpBody).toBeNull();
    expect(http.httpHeaders).toEqual({ Accept: "application/json" });
    expect(http.redactedFields).toEqual(["httpHeaders", "httpBody"]);
    // non-secret legacy notify e-mail stays useful configuration
    expect(http.notifyEmail).toBe("oncall@example.com");

    const push = payload.monitors.find((m) => m.name === "Cron")!;
    expect(push.pushToken).toBeNull();
    expect(push.slackWebhookUrl).toBeNull();
    expect(push.redactedFields).toEqual(["pushToken", "slackWebhookUrl"]);

    const slack = payload.notificationChannels.find((c) => c.type === "slack")!;
    expect(slack.slackWebhookUrl).toBeNull();
    expect(slack.redactedFields).toEqual(["slackWebhookUrl"]);
    const webhook = payload.notificationChannels.find((c) => c.type === "webhook")!;
    expect(webhook.webhookUrl).toBeNull();
    expect(webhook.webhookSecret).toBeNull();
    expect(webhook.redactedFields).toEqual(["webhookUrl", "webhookSecret"]);
    const email = payload.notificationChannels.find((c) => c.type === "email")!;
    expect(email.emailTo).toBe("oncall@example.com");
    expect(email.redactedFields).toEqual([]);

    const text = JSON.stringify(payload);
    expect(text).not.toContain(SLACK_URL);
    expect(text).not.toContain(WEBHOOK_URL);
    expect(text).not.toContain(WEBHOOK_SECRET);
    expect(text).not.toContain(API_HEADER_SECRET);
    expect(text).not.toContain("body-secret");
    expect(text).not.toContain(PUSH_TOKEN);
  });

  it("includes secrets, URLs, tokens and sensitive HTTP data when explicitly requested", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    expect(payload.secretsIncluded).toBe(true);
    const http = payload.monitors.find((m) => m.name === "API")!;
    expect(http.httpHeaders).toEqual({
      Authorization: API_HEADER_SECRET,
      Accept: "application/json",
    });
    expect(http.httpBody).toBe('{"token":"body-secret"}');
    expect(http.redactedFields).toEqual([]);
    const push = payload.monitors.find((m) => m.name === "Cron")!;
    expect(push.pushToken).toBe(PUSH_TOKEN);
    expect(push.slackWebhookUrl).toBe(SLACK_URL);
    const slack = payload.notificationChannels.find((c) => c.type === "slack")!;
    expect(slack.slackWebhookUrl).toBe(SLACK_URL);
    const webhook = payload.notificationChannels.find((c) => c.type === "webhook")!;
    expect(webhook.webhookUrl).toBe(WEBHOOK_URL);
    expect(webhook.webhookSecret).toBe(WEBHOOK_SECRET);
  });
});

describe("parseWorkspaceConfig", () => {
  it("accepts a full secrets-included export and round-trips it", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const parsed = parseWorkspaceConfig(payload);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual(payload);
    }
  });

  it("reports a clear per-field error for a redacted required channel URL", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: false });
    const parsed = parseWorkspaceConfig(payload);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const slackError = parsed.errors.find((e) => e.path.endsWith(".slackWebhookUrl"));
      expect(slackError?.message).toContain("redacted");
      expect(slackError?.message).toContain("includeSecrets");
    }
  });

  it("accepts a redacted export when no channel requires a redacted secret", () => {
    const source = makeSource();
    source.notificationChannels = [
      makeChannel({
        id: EMAIL_CHANNEL_ID,
        name: "On-call e-mail",
        type: "email",
        slackWebhookUrl: null,
        emailTo: "oncall@example.com",
      }),
    ];
    source.monitorChannelMap = new Map([[HTTP_MONITOR_ID, [EMAIL_CHANNEL_ID]]]);
    const payload = buildWorkspaceConfig(source, { includeSecrets: false });
    const parsed = parseWorkspaceConfig(payload);
    expect(parsed.success).toBe(true);
  });

  it("rejects unknown fields and unsupported versions strictly", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const withExtra = { ...payload, unexpected: true };
    const extra = parseWorkspaceConfig(withExtra);
    expect(extra.success).toBe(false);
    if (!extra.success) {
      expect(extra.errors.some((e) => e.path === "(root)")).toBe(true);
    }
    const unsupported = parseWorkspaceConfig({ ...payload, version: 2 });
    expect(unsupported.success).toBe(false);
    if (!unsupported.success) {
      expect(unsupported.errors.some((e) => e.path === "version")).toBe(true);
      expect(unsupported.errors[0]!.message).toContain("unsupported workspace configuration version 2");
    }
    const extraMonitorField = parseWorkspaceConfig({
      ...payload,
      monitors: [{ ...payload.monitors[0], clientId: "trust-me" }, ...payload.monitors.slice(1)],
    });
    expect(extraMonitorField.success).toBe(false);
  });

  it("rejects duplicate keys, duplicate assignments, invalid dates and cross-type fields", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const dupMonitorKey = parseWorkspaceConfig({
      ...payload,
      monitors: [payload.monitors[0], { ...payload.monitors[1], key: payload.monitors[0]!.key }],
    });
    expect(dupMonitorKey.success).toBe(false);
    if (!dupMonitorKey.success) {
      expect(dupMonitorKey.errors.some((e) => e.path === "monitors.1.key")).toBe(true);
    }

    const dupLink = parseWorkspaceConfig({
      ...payload,
      monitorChannels: [
        { monitorKey: "monitor-1", channelKey: "channel-1" },
        { monitorKey: "monitor-1", channelKey: "channel-1" },
      ],
    });
    expect(dupLink.success).toBe(false);
    if (!dupLink.success) {
      expect(dupLink.errors.some((e) => e.message.includes("duplicate assignment"))).toBe(true);
    }

    const badWindow = parseWorkspaceConfig({
      ...payload,
      maintenanceWindows: [
        {
          name: "Bad",
          startsAt: "2026-06-01T03:00:00Z",
          endsAt: "2026-06-01T02:00:00Z",
          recurrence: "none",
          monitorKeys: null,
        },
      ],
    });
    expect(badWindow.success).toBe(false);
    if (!badWindow.success) {
      expect(badWindow.errors.some((e) => e.path.endsWith("endsAt"))).toBe(true);
    }

    const strayPushToken = parseWorkspaceConfig({
      ...payload,
      monitors: [
        { ...payload.monitors[0], pushToken: PUSH_TOKEN },
        ...payload.monitors.slice(1),
      ],
    });
    expect(strayPushToken.success).toBe(false);
    if (!strayPushToken.success) {
      expect(strayPushToken.errors.some((e) => e.message.includes("pushToken is only valid for push"))).toBe(true);
    }
  });
});

describe("planWorkspaceConfigImport", () => {
  it("creates everything on an empty workspace and remaps keys deterministically", () => {
    const config = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const plan = planWorkspaceConfigImport(config, emptyContext());
    expect(plan.ok).toBe(true);
    expect(plan.errors).toEqual([]);
    expect(plan.summary).toEqual({
      settings: { updated: true },
      monitors: { created: 2, updated: 0, skipped: 0 },
      channels: { created: 3, updated: 0, skipped: 0 },
      monitorChannels: { created: 3, updated: 0, skipped: 0 },
      statusPages: { created: 1, updated: 0, skipped: 0 },
      maintenanceWindows: { created: 2, updated: 0, skipped: 0 },
      incidentTemplates: { created: 0, updated: 0, skipped: 0 },
      totals: { created: 11, updated: 1, skipped: 0 },
    });
    expect(plan.apply.settingsPatch).toEqual({
      retentionDays: 30,
      digestEnabled: true,
      digestDay: 3,
    });
    expect(plan.apply.monitors.map((m) => [m.key, m.existingId])).toEqual([
      ["monitor-1", null],
      ["monitor-2", null],
    ]);
    expect(plan.apply.monitors[1]!.paused).toBe(true);
    expect(plan.apply.monitors[1]!.pushToken).toBe(PUSH_TOKEN);
    expect(plan.apply.channels.map((c) => c.key)).toEqual([
      "channel-1",
      "channel-2",
      "channel-3",
    ]);
    expect(plan.apply.monitorChannels).toEqual([
      { monitorKey: "monitor-1", channelKey: "channel-2" },
      { monitorKey: "monitor-2", channelKey: "channel-2" },
      { monitorKey: "monitor-2", channelKey: "channel-3" },
    ]);
    expect(plan.apply.statusPages[0]).toMatchObject({
      existingId: null,
      slug: "acme-status",
      groups: [
        { key: "group-1", name: "Infrastructure", position: 0 },
        { key: "group-2", name: "Background jobs", position: 2 },
      ],
      monitors: [
        { monitorKey: "monitor-1", groupKey: "group-1", position: 1 },
        { monitorKey: "monitor-2", groupKey: "group-2", position: 3 },
      ],
    });
    expect(plan.apply.maintenanceWindows.map((w) => [w.name, w.recurrence, w.monitorKeys])).toEqual([
      ["Database upgrade", "none", ["monitor-1"]],
      ["Global freeze", "weekly", null],
    ]);
    expect(plan.warnings).toEqual([]);
  });

  it("is idempotent when re-imported into the same workspace (all skipped, no writes)", () => {
    const source = makeSource();
    const config = buildWorkspaceConfig(source, { includeSecrets: true });
    const plan = planWorkspaceConfigImport(config, contextFromSource(source));
    expect(plan.ok).toBe(true);
    expect(plan.summary).toEqual({
      settings: { updated: false },
      monitors: { created: 0, updated: 0, skipped: 2 },
      channels: { created: 0, updated: 0, skipped: 3 },
      monitorChannels: { created: 0, updated: 0, skipped: 3 },
      statusPages: { created: 0, updated: 0, skipped: 1 },
      maintenanceWindows: { created: 0, updated: 0, skipped: 2 },
      incidentTemplates: { created: 0, updated: 0, skipped: 0 },
      totals: { created: 0, updated: 0, skipped: 11 },
    });
    expect(plan.apply.settingsPatch).toBeNull();
    expect(plan.apply.monitors.every((m) => m.existingId !== null && m.values === null)).toBe(true);
    expect(plan.apply.channels.every((c) => c.existingId !== null && c.values === null)).toBe(true);
    expect(plan.apply.monitorChannels).toEqual([]);
    expect(plan.apply.statusPages).toEqual([]);
    expect(plan.apply.maintenanceWindows).toEqual([]);
    expect(plan.warnings).toEqual([]);
  });

  it("reuses existing monitors/channels by name and skips duplicate assignments", () => {
    const source = makeSource();
    const config = buildWorkspaceConfig(source, { includeSecrets: true });
    const existingMonitor = makeMonitor({ id: HTTP_MONITOR_ID, name: "API" });
    const existingSlack = makeChannel();
    const context = emptyContext({
      currentSettings: source.workspace,
      monitors: [existingMonitor],
      notificationChannels: [existingSlack],
      monitorChannelMap: new Map([[HTTP_MONITOR_ID, [SLACK_CHANNEL_ID]]]),
    });
    const plan = planWorkspaceConfigImport(config, context);
    expect(plan.ok).toBe(true);
    expect(plan.summary.monitors).toEqual({ created: 1, updated: 0, skipped: 1 });
    expect(plan.summary.channels).toEqual({ created: 2, updated: 0, skipped: 1 });
    expect(plan.summary.monitorChannels).toEqual({ created: 2, updated: 0, skipped: 1 });
    // API maps to existing row; Cron is created
    expect(plan.apply.monitors.find((m) => m.key === "monitor-1")).toMatchObject({
      existingId: HTTP_MONITOR_ID,
      values: null,
    });
    expect(plan.apply.monitors.find((m) => m.key === "monitor-2")).toMatchObject({
      existingId: null,
      values: expect.objectContaining({ name: "Cron" }),
    });
    // existing link API→Slack is skipped; Cron→Slack/Webhook are created
    expect(plan.apply.monitorChannels).toEqual([
      { monitorKey: "monitor-2", channelKey: "channel-2" },
      { monitorKey: "monitor-2", channelKey: "channel-3" },
    ]);
  });

  it("skips existing channels of the same name but errors on a type conflict", () => {
    const source = makeSource();
    source.notificationChannels = [makeChannel()];
    source.monitorChannelMap = new Map();
    const config = buildWorkspaceConfig(source, { includeSecrets: true });
    const sameType = planWorkspaceConfigImport(
      config,
      emptyContext({ notificationChannels: [makeChannel({ notifyOn: "recovery_only" })] }),
    );
    expect(sameType.ok).toBe(true);
    expect(sameType.summary.channels).toEqual({ created: 0, updated: 0, skipped: 1 });
    expect(sameType.warnings.some((w) => w.message.includes("different settings"))).toBe(true);

    const typeConflict = planWorkspaceConfigImport(
      config,
      emptyContext({
        notificationChannels: [makeChannel({ type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" })],
      }),
    );
    expect(typeConflict.ok).toBe(false);
    expect(typeConflict.errors[0]).toMatchObject({ path: "notificationChannels.0" });
    expect(typeConflict.errors[0]!.message).toContain("different type");
  });

  it("updates an existing status page when branding, groups or ordering change", () => {
    const source = makeSource();
    const config = buildWorkspaceConfig(source, { includeSecrets: true });
    const changed = {
      ...config,
      statusPages: [
        {
          ...config.statusPages[0]!,
          name: "Acme Status v2",
          groups: [{ key: "group-1", name: "Platform", position: 0 }],
          monitors: [{ monitorKey: "monitor-1", groupKey: "group-1", position: 0 }],
        },
      ],
    };
    const plan = planWorkspaceConfigImport(changed, contextFromSource(source));
    expect(plan.ok).toBe(true);
    expect(plan.summary.statusPages).toEqual({ created: 0, updated: 1, skipped: 0 });
    expect(plan.apply.statusPages[0]).toMatchObject({
      existingId: PAGE_ID,
      slug: "acme-status",
      values: expect.objectContaining({ name: "Acme Status v2" }),
    });
  });

  it("errors when a status page slug belongs to another workspace", () => {
    const config = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const plan = planWorkspaceConfigImport(
      config,
      emptyContext({ foreignStatusPageSlugs: ["acme-status"] }),
    );
    expect(plan.ok).toBe(false);
    expect(plan.errors[0]).toMatchObject({ path: "statusPages.0.slug" });
    expect(plan.errors[0]!.message).toContain("another workspace");
  });

  it("validates every cross-reference and reports clear per-item errors", () => {
    const config = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const broken = {
      ...config,
      monitorChannels: [
        { monitorKey: "monitor-404", channelKey: "channel-1" },
        { monitorKey: "monitor-1", channelKey: "channel-404" },
      ],
      statusPages: [
        {
          ...config.statusPages[0]!,
          groups: [{ key: "group-1", name: "Infra", position: 0 }],
          monitors: [
            { monitorKey: "monitor-1", groupKey: "group-404", position: 0 },
            { monitorKey: "monitor-404", groupKey: null, position: 1 },
          ],
        },
      ],
      maintenanceWindows: [
        {
          name: "Broken",
          startsAt: "2026-06-01T02:00:00Z",
          endsAt: "2026-06-01T03:00:00Z",
          recurrence: "none",
          monitorKeys: ["monitor-404"],
        },
      ],
    };
    const parsed = parseWorkspaceConfig(broken);
    // duplicate monitor on page? no — unknown refs pass structural validation.
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const plan = planWorkspaceConfigImport(parsed.data, emptyContext());
    expect(plan.ok).toBe(false);
    const messages = plan.errors.map((e) => `${e.path}: ${e.message}`).join("\n");
    expect(messages).toContain("monitorChannels.0.monitorKey: Unknown monitor key \"monitor-404\"");
    expect(messages).toContain("monitorChannels.1.channelKey: Unknown channel key \"channel-404\"");
    expect(messages).toContain("statusPages.0.monitors.0.groupKey: Unknown group key \"group-404\"");
    expect(messages).toContain("statusPages.0.monitors.1.monitorKey: Unknown monitor key \"monitor-404\"");
    expect(messages).toContain("maintenanceWindows.0.monitorKeys.0: Unknown monitor key \"monitor-404\"");
  });

  it("updates changed maintenance windows and skips identical ones", () => {
    const source = makeSource();
    const config = buildWorkspaceConfig(source, { includeSecrets: true });
    const changed = {
      ...config,
      maintenanceWindows: [
        { ...config.maintenanceWindows[0]!, name: "Database upgrade moved", endsAt: "2026-06-01T04:00:00Z" },
        { ...config.maintenanceWindows[1]!, recurrence: "none" as const },
      ],
    };
    const plan = planWorkspaceConfigImport(changed, contextFromSource(source));
    expect(plan.ok).toBe(true);
    // both names exist; first changed name doesn't match -> created; second name matches all-scope window but recurrence changed -> updated
    expect(plan.summary.maintenanceWindows).toEqual({ created: 1, updated: 1, skipped: 0 });
    expect(plan.apply.maintenanceWindows).toHaveLength(2);
  });

  it("respects a locked retention policy with a warning instead of patching it", () => {
    const config = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const plan = planWorkspaceConfigImport(
      config,
      emptyContext({
        retentionPolicy: { editable: false, hint: "Retention is managed centrally." },
      }),
    );
    expect(plan.ok).toBe(true);
    expect(plan.apply.settingsPatch).toEqual({ digestEnabled: true, digestDay: 3 });
    expect(plan.warnings).toEqual([
      { path: "workspace.settings.retentionDays", message: "Retention is managed centrally." },
    ]);
  });

  it("refuses to claim a push token already owned by another monitor", () => {
    const config = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const ownerMonitor = makeMonitor({ id: "other-monitor-id", name: "Someone else" });
    const plan = planWorkspaceConfigImport(
      config,
      emptyContext({ pushTokenOwners: new Map([[PUSH_TOKEN, ownerMonitor.id]]) }),
    );
    expect(plan.ok).toBe(true);
    const pushEntry = plan.apply.monitors.find((m) => m.key === "monitor-2")!;
    expect(pushEntry.pushToken).toBeNull();
    expect(plan.warnings.some((w) => w.path === "monitors.1.pushToken")).toBe(true);
  });

  it("warns about redacted optional monitor fields and generates fresh push tokens", () => {
    const source = makeSource();
    source.notificationChannels = [
      makeChannel({
        id: EMAIL_CHANNEL_ID,
        name: "On-call e-mail",
        type: "email",
        slackWebhookUrl: null,
        emailTo: "oncall@example.com",
      }),
    ];
    source.monitorChannelMap = new Map([[HTTP_MONITOR_ID, [EMAIL_CHANNEL_ID]]]);
    const config = buildWorkspaceConfig(source, { includeSecrets: false });
    const plan = planWorkspaceConfigImport(config, emptyContext());
    expect(plan.ok).toBe(true);
    const pushEntry = plan.apply.monitors.find((m) => m.key === "monitor-2")!;
    expect(pushEntry.pushToken).toBeNull();
    expect(
      plan.warnings.some(
        (w) => w.path === "monitors.1" && w.message.includes("redacted fields"),
      ),
    ).toBe(true);
  });
});

describe("workspace config — current schema fields (degraded/alerting/channel types)", () => {
  const NTFY_CHANNEL_ID = "99999999-9999-9999-9999-999999999994";
  const GOTIFY_CHANNEL_ID = "99999999-9999-9999-9999-999999999995";
  const TEAMS_CHANNEL_ID = "99999999-9999-9999-9999-999999999996";
  const PAGERDUTY_CHANNEL_ID = "99999999-9999-9999-9999-999999999997";
  const NTFY_TOKEN = "tk_ntfy_secret_value";
  const GOTIFY_TOKEN = "gotify-app-secret";
  const TEAMS_URL = "https://example.webhook.office.com/webhookb2/abc/IncomingWebhook/def/ghi";
  const PAGERDUTY_KEY = "AbCdEfGh12345678";

  function sourceWithChannels(
    channels: NotificationChannel[],
    monitors: Monitor[] = [],
  ): WorkspaceConfigExportSource {
    return {
      workspace: {
        name: "Acme",
        retentionDays: null,
        digestEnabled: false,
        digestDay: 1,
      },
      monitors,
      notificationChannels: channels,
      monitorChannelMap: new Map(),
      statusPages: [],
      maintenanceWindows: [],
      incidentTemplates: [],
    };
  }

  function newTypeChannels(): NotificationChannel[] {
    return [
      makeChannel({
        id: NTFY_CHANNEL_ID,
        name: "Ntfy ops",
        type: "ntfy",
        slackWebhookUrl: null,
        ntfyServerUrl: "https://ntfy.example.com",
        ntfyTopic: "alerts",
        ntfyToken: NTFY_TOKEN,
        ntfyPriority: 4,
        ntfyTags: "warning,rotating_light",
      }),
      makeChannel({
        id: GOTIFY_CHANNEL_ID,
        name: "Gotify ops",
        type: "gotify",
        slackWebhookUrl: null,
        gotifyServerUrl: "https://gotify.example.com",
        gotifyAppToken: GOTIFY_TOKEN,
        gotifyPriority: 7,
      }),
      makeChannel({
        id: TEAMS_CHANNEL_ID,
        name: "Teams ops",
        type: "teams",
        slackWebhookUrl: null,
        teamsWebhookUrl: TEAMS_URL,
      }),
      makeChannel({
        id: PAGERDUTY_CHANNEL_ID,
        name: "PagerDuty ops",
        type: "pagerduty",
        slackWebhookUrl: null,
        pagerdutyRoutingKey: PAGERDUTY_KEY,
      }),
    ];
  }

  it("exports and remaps response-time, alert-reminder and escalation-channel settings", () => {
    const email = makeChannel({
      id: EMAIL_CHANNEL_ID,
      name: "On-call e-mail",
      type: "email",
      slackWebhookUrl: null,
      emailTo: "oncall@example.com",
    });
    const monitor = makeMonitor({
      responseTimeThresholdMs: 750,
      responseTimeThresholdConsecutive: 4,
      alertReminderMinutes: 15,
      maxReminders: 5,
      escalationChannelId: EMAIL_CHANNEL_ID,
    });
    const source = sourceWithChannels([email], [monitor]);
    const exported = buildWorkspaceConfig(source, { includeSecrets: true });
    expect(exported.monitors[0]).toMatchObject({
      responseTimeThresholdMs: 750,
      responseTimeThresholdConsecutive: 4,
      alertReminderMinutes: 15,
      maxReminders: 5,
      escalationChannelKey: "channel-1",
    });
    const text = JSON.stringify(exported);
    expect(text).not.toContain(EMAIL_CHANNEL_ID);
    expect(text).not.toContain("escalationChannelId");

    const parsed = parseWorkspaceConfig(exported);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const plan = planWorkspaceConfigImport(parsed.data, emptyContext());
    expect(plan.ok).toBe(true);
    expect(plan.apply.monitors[0]).toMatchObject({
      escalationChannelKey: "channel-1",
      values: expect.objectContaining({
        responseTimeThresholdMs: 750,
        responseTimeThresholdConsecutive: 4,
        alertReminderMinutes: 15,
        maxReminders: 5,
      }),
    });
  });

  it("rejects an unknown escalationChannelKey reference", () => {
    const config = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const broken = {
      ...config,
      monitors: [
        { ...config.monitors[0]!, escalationChannelKey: "channel-404" },
        ...config.monitors.slice(1),
      ],
    };
    const parsed = parseWorkspaceConfig(broken);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const plan = planWorkspaceConfigImport(parsed.data, emptyContext());
    expect(plan.ok).toBe(false);
    expect(plan.errors[0]).toMatchObject({ path: "monitors.0.escalationChannelKey" });
    expect(plan.errors[0]!.message).toContain('Unknown channel key "channel-404"');
  });

  it("exports all new channel types and redacts required/optional secrets by default", () => {
    const redacted = buildWorkspaceConfig(sourceWithChannels(newTypeChannels()), {
      includeSecrets: false,
    });
    const byName = new Map(redacted.notificationChannels.map((c) => [c.name, c]));
    const ntfy = byName.get("Ntfy ops")!;
    expect(ntfy).toMatchObject({
      ntfyServerUrl: "https://ntfy.example.com",
      ntfyTopic: "alerts",
      ntfyToken: null,
      ntfyPriority: 4,
      ntfyTags: "warning,rotating_light",
      redactedFields: ["ntfyToken"],
    });
    const gotify = byName.get("Gotify ops")!;
    expect(gotify).toMatchObject({
      gotifyServerUrl: "https://gotify.example.com",
      gotifyAppToken: null,
      gotifyPriority: 7,
      redactedFields: ["gotifyAppToken"],
    });
    const teams = byName.get("Teams ops")!;
    expect(teams.teamsWebhookUrl).toBeNull();
    expect(teams.redactedFields).toEqual(["teamsWebhookUrl"]);
    const pagerduty = byName.get("PagerDuty ops")!;
    expect(pagerduty.pagerdutyRoutingKey).toBeNull();
    expect(pagerduty.redactedFields).toEqual(["pagerdutyRoutingKey"]);
    const text = JSON.stringify(redacted);
    for (const secret of [NTFY_TOKEN, GOTIFY_TOKEN, TEAMS_URL, PAGERDUTY_KEY]) {
      expect(text).not.toContain(secret);
    }

    // Required secret fields that were redacted produce clear per-field errors.
    expect(redacted.notificationChannels.map((c) => c.name)).toEqual([
      "Gotify ops",
      "Ntfy ops",
      "PagerDuty ops",
      "Teams ops",
    ]);
    const parsed = parseWorkspaceConfig(redacted);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const paths = parsed.errors.map((e) => e.path);
      expect(paths).toContain("notificationChannels.0.gotifyAppToken");
      expect(paths).toContain("notificationChannels.2.pagerdutyRoutingKey");
      expect(paths).toContain("notificationChannels.3.teamsWebhookUrl");
      expect(paths.some((p) => p.includes("ntfyToken"))).toBe(false);
      expect(
        parsed.errors.find((e) => e.path === "notificationChannels.0.gotifyAppToken")!.message,
      ).toContain("redacted on export");
    }
  });

  it("accepts a redacted optional-secret channel (ntfy) and warns on import", () => {
    const ntfyOnly = newTypeChannels().filter((c) => c.type === "ntfy");
    const exported = buildWorkspaceConfig(sourceWithChannels(ntfyOnly), {
      includeSecrets: false,
    });
    const parsed = parseWorkspaceConfig(exported);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const plan = planWorkspaceConfigImport(parsed.data, emptyContext());
    expect(plan.ok).toBe(true);
    expect(plan.summary.channels).toEqual({ created: 1, updated: 0, skipped: 0 });
    expect(plan.apply.channels[0]!.values).toMatchObject({
      type: "ntfy",
      ntfyServerUrl: "https://ntfy.example.com",
      ntfyTopic: "alerts",
      ntfyToken: null,
      ntfyPriority: 4,
      ntfyTags: "warning,rotating_light",
    });
    expect(
      plan.warnings.some(
        (w) => w.path === "notificationChannels.0" && w.message.includes("ntfyToken"),
      ),
    ).toBe(true);
  });

  it("round-trips all new channel types with secrets and is idempotent on re-import", () => {
    const channels = newTypeChannels();
    const source = sourceWithChannels(channels);
    const exported = buildWorkspaceConfig(source, { includeSecrets: true });
    const byName = new Map(exported.notificationChannels.map((c) => [c.name, c]));
    expect(byName.get("Ntfy ops")).toMatchObject({
      ntfyToken: NTFY_TOKEN,
      redactedFields: [],
    });
    expect(byName.get("Gotify ops")).toMatchObject({
      gotifyAppToken: GOTIFY_TOKEN,
      redactedFields: [],
    });
    expect(byName.get("Teams ops")).toMatchObject({
      teamsWebhookUrl: TEAMS_URL,
      redactedFields: [],
    });
    expect(byName.get("PagerDuty ops")).toMatchObject({
      pagerdutyRoutingKey: PAGERDUTY_KEY,
      redactedFields: [],
    });

    const parsed = parseWorkspaceConfig(exported);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const created = planWorkspaceConfigImport(parsed.data, emptyContext());
    expect(created.ok).toBe(true);
    expect(created.summary.channels).toEqual({ created: 4, updated: 0, skipped: 0 });
    const createdByName = new Map(
      created.apply.channels.map((entry) => [entry.values!.name, entry.values!]),
    );
    expect(createdByName.get("Ntfy ops")).toMatchObject({
      ntfyServerUrl: "https://ntfy.example.com",
      ntfyTopic: "alerts",
      ntfyToken: NTFY_TOKEN,
      ntfyPriority: 4,
      ntfyTags: "warning,rotating_light",
    });
    expect(createdByName.get("Gotify ops")).toMatchObject({
      gotifyAppToken: GOTIFY_TOKEN,
      gotifyPriority: 7,
    });
    expect(createdByName.get("Teams ops")).toMatchObject({ teamsWebhookUrl: TEAMS_URL });
    expect(createdByName.get("PagerDuty ops")).toMatchObject({
      pagerdutyRoutingKey: PAGERDUTY_KEY,
    });

    const context = contextFromSource(source);
    const reimport = planWorkspaceConfigImport(parsed.data, context);
    expect(reimport.ok).toBe(true);
    expect(reimport.summary.channels).toEqual({ created: 0, updated: 0, skipped: 4 });
    expect(reimport.warnings).toEqual([]);
  });
});

describe("workspace config — new monitor types (grpc, websocket, whois, smtp)", () => {
  function sourceWithNewTypes(): WorkspaceConfigExportSource {
    return {
      workspace: { name: "Acme", retentionDays: null, digestEnabled: false, digestDay: 1 },
      notificationChannels: [],
      monitorChannelMap: new Map(),
      statusPages: [],
      maintenanceWindows: [],
      incidentTemplates: [],
      monitors: [
        makeMonitor({
          id: "33333333-3333-3333-3333-333333333341",
          name: "gRPC",
          type: "grpc",
          target: "grpc.example.com",
          port: 443,
          keyword: null,
          invertKeyword: false,
          httpMethod: null,
          httpHeaders: null,
          httpBody: null,
          httpExpectedStatus: null,
          httpAssertions: null,
          dnsRecordType: null,
          dnsExpectedValue: null,
          grpcService: "my.Service",
          grpcTls: true,
          notifyEmail: null,
          expiryReminderDays: null,
          status: "up",
        }),
        makeMonitor({
          id: "33333333-3333-3333-3333-333333333342",
          name: "WebSocket",
          type: "websocket",
          target: "wss://ws.example.com/live",
          port: null,
          keyword: null,
          invertKeyword: false,
          httpMethod: null,
          httpHeaders: { Authorization: "Bearer secret", "X-Trace": "trace-1" },
          httpBody: null,
          httpExpectedStatus: null,
          httpAssertions: null,
          dnsRecordType: null,
          dnsExpectedValue: null,
          notifyEmail: null,
          expiryReminderDays: null,
          status: "up",
        }),
        makeMonitor({
          id: "33333333-3333-3333-3333-333333333343",
          name: "WHOIS",
          type: "whois",
          target: "example.com",
          port: 43,
          keyword: null,
          invertKeyword: false,
          httpMethod: null,
          httpHeaders: null,
          httpBody: null,
          httpExpectedStatus: null,
          httpAssertions: null,
          dnsRecordType: null,
          dnsExpectedValue: null,
          whoisServer: "whois.example.com",
          expiryReminderDays: 30,
          notifyEmail: null,
          status: "up",
        }),
        makeMonitor({
          id: "33333333-3333-3333-3333-333333333344",
          name: "SMTP",
          type: "smtp",
          target: "smtp.example.com",
          port: 2525,
          keyword: null,
          invertKeyword: false,
          httpMethod: null,
          httpHeaders: null,
          httpBody: null,
          httpExpectedStatus: null,
          httpAssertions: null,
          dnsRecordType: null,
          dnsExpectedValue: null,
          smtpStartTls: true,
          notifyEmail: null,
          expiryReminderDays: null,
          status: "up",
        }),
      ],
    };
  }

  it("exports, redacts websocket headers and round-trips new type fields", () => {
    const exported = buildWorkspaceConfig(sourceWithNewTypes(), { includeSecrets: false });
    const byName = new Map(exported.monitors.map((m) => [m.name, m]));
    expect(byName.get("gRPC")).toMatchObject({
      grpcService: "my.Service",
      grpcTls: true,
      httpHeaders: null,
    });
    expect(byName.get("WebSocket")).toMatchObject({
      type: "websocket",
      httpHeaders: { "X-Trace": "trace-1" },
      redactedFields: ["httpHeaders"],
    });
    expect(JSON.stringify(exported.monitors[1])).not.toContain("Bearer secret");
    expect(byName.get("WHOIS")).toMatchObject({
      whoisServer: "whois.example.com",
      expiryReminderDays: 30,
      port: 43,
    });
    expect(byName.get("SMTP")).toMatchObject({ smtpStartTls: true, port: 2525 });

    const parsed = parseWorkspaceConfig(exported);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const plan = planWorkspaceConfigImport(parsed.data, {
      workspaceId: WS_ID,
      currentSettings: { retentionDays: null, digestEnabled: false, digestDay: 1 },
      monitors: [],
      notificationChannels: [],
      monitorChannelMap: new Map(),
      statusPages: [],
      maintenanceWindows: [],
      incidentTemplates: [],
    });
    expect(plan.ok).toBe(true);
    const values = new Map(plan.apply.monitors.map((m) => [m.values?.name, m.values]));
    expect(values.get("gRPC")).toMatchObject({ grpcService: "my.Service", grpcTls: true });
    expect(values.get("WebSocket")).toMatchObject({ httpHeaders: { "X-Trace": "trace-1" } });
    expect(values.get("WHOIS")).toMatchObject({
      whoisServer: "whois.example.com",
      expiryReminderDays: 30,
    });
    expect(values.get("SMTP")).toMatchObject({ smtpStartTls: true, port: 2525 });
  });
});


describe("workspace config — status page theme preferences", () => {
  it("exports theme/themeMode, defaults missing fields and plans theme updates", () => {
    const source = makeSource();
    source.statusPages[0]!.page = makePage({ theme: "terminal", themeMode: "dark" });
    const payload = buildWorkspaceConfig(source, { includeSecrets: true });
    expect(payload.statusPages[0]).toMatchObject({ theme: "terminal", themeMode: "dark" });

    // Older v1 documents without theme fields default to classic/system.
    const legacyPage = { ...payload.statusPages[0]! } as Record<string, unknown>;
    delete legacyPage.theme;
    delete legacyPage.themeMode;
    const legacyParsed = parseWorkspaceConfig({ ...payload, statusPages: [legacyPage] });
    expect(legacyParsed.success).toBe(true);
    if (!legacyParsed.success) return;
    expect(legacyParsed.data.statusPages[0]).toMatchObject({ theme: "classic", themeMode: "system" });

    // Invalid theme ids are rejected.
    expect(parseWorkspaceConfig({
      ...payload,
      statusPages: [{ ...payload.statusPages[0]!, theme: "neon" }],
    }).success).toBe(false);

    const created = planWorkspaceConfigImport(payload, emptyContext());
    expect(created.ok).toBe(true);
    expect(created.apply.statusPages[0]!.values).toMatchObject({
      theme: "terminal",
      themeMode: "dark",
    });

    // Existing page with different theme/mode is updated; matching page is skipped.
    const existing = contextFromSource(source);
    existing.statusPages = [
      { ...existing.statusPages[0]!, page: makePage({ theme: "classic", themeMode: "system" }) },
    ];
    expect(planWorkspaceConfigImport(payload, existing).summary.statusPages).toEqual({
      created: 0,
      updated: 1,
      skipped: 0,
    });
    const matching = contextFromSource(source);
    matching.statusPages = [
      { ...matching.statusPages[0]!, page: makePage({ theme: "terminal", themeMode: "dark" }) },
    ];
    expect(planWorkspaceConfigImport(payload, matching).summary.statusPages).toEqual({
      created: 0,
      updated: 0,
      skipped: 1,
    });
  });
});

describe("workspace config — incident templates & maintenance auto-announce", () => {
  function template(overrides: Partial<IncidentTemplate> = {}): IncidentTemplate {
    return {
      id: "abababab-abab-abab-abab-abababababab",
      workspaceId: WS_ID,
      name: "Triage",
      defaultStatus: "investigating",
      message: "We are investigating.",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
      ...overrides,
    };
  }

  it("exports templates and the status-page autoAnnounceMaintenance flag", () => {
    const source = makeSource();
    source.statusPages[0]!.page = makePage({ autoAnnounceMaintenance: false });
    source.incidentTemplates = [
      template({ name: "Resolved", defaultStatus: "resolved", message: "All clear." }),
      template(),
    ];
    const payload = buildWorkspaceConfig(source, { includeSecrets: true });
    expect(payload.statusPages[0]!.autoAnnounceMaintenance).toBe(false);
    expect(payload.incidentTemplates).toEqual([
      { name: "Resolved", defaultStatus: "resolved", message: "All clear." },
      { name: "Triage", defaultStatus: "investigating", message: "We are investigating." },
    ]);
    const parsed = parseWorkspaceConfig(payload);
    expect(parsed.success).toBe(true);
  });

  it("defaults missing template/auto-announce fields in older v1 documents", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: true });
    const statusPage = { ...payload.statusPages[0]! } as Record<string, unknown>;
    delete statusPage.autoAnnounceMaintenance;
    const legacy = { ...payload, statusPages: [statusPage] } as Record<string, unknown>;
    delete legacy.incidentTemplates;
    const parsed = parseWorkspaceConfig(legacy);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.statusPages[0]!.autoAnnounceMaintenance).toBe(true);
    expect(parsed.data.incidentTemplates).toEqual([]);
  });

  it("plans create/update/skip for templates and updates status page opt-out", () => {
    const source = makeSource();
    source.statusPages[0]!.page = makePage({ autoAnnounceMaintenance: false });
    source.incidentTemplates = [
      template(),
      template({
        id: "cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd",
        name: "Monitoring",
        defaultStatus: "monitoring",
        message: "Watching.",
      }),
    ];
    const config = buildWorkspaceConfig(source, { includeSecrets: false });

    const created = planWorkspaceConfigImport(config, emptyContext());
    expect(created.ok).toBe(true);
    expect(created.summary.incidentTemplates).toEqual({ created: 2, updated: 0, skipped: 0 });
    expect(created.apply.incidentTemplates).toEqual([
      {
        existingId: null,
        name: "Monitoring",
        defaultStatus: "monitoring",
        message: "Watching.",
      },
      {
        existingId: null,
        name: "Triage",
        defaultStatus: "investigating",
        message: "We are investigating.",
      },
    ]);
    expect(created.apply.statusPages[0]!.values.autoAnnounceMaintenance).toBe(false);

    const existing = contextFromSource(source);
    existing.statusPages = [
      { ...existing.statusPages[0]!, page: makePage({ autoAnnounceMaintenance: true }) },
    ];
    existing.incidentTemplates = [
      template(),
      template({
        id: "cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd",
        name: "Monitoring",
        defaultStatus: "investigating",
        message: "Old copy.",
      }),
    ];
    const updated = planWorkspaceConfigImport(config, existing);
    expect(updated.summary.statusPages).toEqual({ created: 0, updated: 1, skipped: 0 });
    expect(updated.summary.incidentTemplates).toEqual({ created: 0, updated: 1, skipped: 1 });
    expect(updated.apply.incidentTemplates).toEqual([
      {
        existingId: "cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd",
        name: "Monitoring",
        defaultStatus: "monitoring",
        message: "Watching.",
      },
    ]);

    const reimport = planWorkspaceConfigImport(config, contextFromSource(source));
    expect(reimport.summary.incidentTemplates).toEqual({ created: 0, updated: 0, skipped: 2 });
    expect(reimport.summary.statusPages).toEqual({ created: 0, updated: 0, skipped: 1 });
  });

  it("rejects duplicate template names and invalid template fields", () => {
    const payload = buildWorkspaceConfig(makeSource(), { includeSecrets: false });
    const duplicate = {
      ...payload,
      incidentTemplates: [
        { name: "Triage", defaultStatus: "investigating", message: "A" },
        { name: "Triage", defaultStatus: "resolved", message: "B" },
      ],
    };
    const parsed = parseWorkspaceConfig(duplicate);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.errors.some((e) => e.path === "incidentTemplates.1.name")).toBe(true);

    const bad = {
      ...payload,
      incidentTemplates: [{ name: "X", defaultStatus: "outage", message: "" }],
    };
    expect(parseWorkspaceConfig(bad).success).toBe(false);
  });
});
