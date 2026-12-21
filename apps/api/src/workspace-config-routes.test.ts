import { describe, expect, it, vi } from "vitest";
import type {
  IncidentTemplate,
  MaintenanceWindow,
  Monitor,
  NotificationChannel,
  StatusPage,
  StatusPageGroup,
} from "@staysgreen/db";
import { signSession } from "./auth";
import { createApp } from "./app";
import type { Repos } from "./repositories";
import type { Database } from "@staysgreen/db";
import {
  WORKSPACE_CONFIG_MAX_BYTES,
  buildWorkspaceConfig,
  type WorkspaceConfigExportSource,
} from "./config-transfer";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const HTTP_ID = "33333333-3333-3333-3333-333333333331";
const PUSH_ID = "33333333-3333-3333-3333-333333333332";
const CHANNEL_ID = "99999999-9999-9999-9999-999999999991";
const GROUP_ID = "77777777-7777-7777-7777-777777777771";
const PAGE_ID = "44444444-4444-4444-4444-444444444441";
const WINDOW_ID = "88888888-8888-8888-8888-888888888881";
const PUSH_TOKEN = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const SLACK_URL = "https://hooks.slack.com/services/T/B/X";

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function workspaceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: WS_ID,
    name: "Acme",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    digestEnabled: true,
    digestDay: 3,
    retentionDays: 30,
    ...overrides,
  };
}

function monitorRow(overrides: Record<string, unknown> = {}): Monitor {
  return {
    id: HTTP_ID,
    userId: USER_ID,
    workspaceId: WS_ID,
    name: "API",
    type: "http",
    target: "https://api.example.com",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 30,
    status: "up",
    failureThreshold: 1,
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
    httpMethod: "POST",
    httpHeaders: { Authorization: "Bearer secret", Accept: "application/json" },
    httpBody: '{"secret":"body"}',
    httpExpectedStatus: "2xx",
    httpAssertions: null,
    lastCheckedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as Monitor;
}

function channelRow(overrides: Record<string, unknown> = {}): NotificationChannel {
  return {
    id: CHANNEL_ID,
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

function pageRow(): StatusPage {
  return {
    id: PAGE_ID,
    userId: USER_ID,
    workspaceId: WS_ID,
    slug: "acme-status",
    name: "Acme Status",
    logoUrl: null,
    accentColor: "#1a7f4b",
    backgroundColor: null,
    announcement: null,
    showUpcomingMaintenance: false,
    autoAnnounceMaintenance: true,
    theme: "classic",
    themeMode: "system",
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function groupRow(): StatusPageGroup {
  return {
    id: GROUP_ID,
    statusPageId: PAGE_ID,
    name: "Core",
    position: 0,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function windowRow(): MaintenanceWindow {
  return {
    id: WINDOW_ID,
    workspaceId: WS_ID,
    name: "Nightly maintenance",
    startsAt: new Date("2026-06-01T02:00:00Z"),
    endsAt: new Date("2026-06-01T03:00:00Z"),
    recurrence: "none",
    monitorIds: [HTTP_ID],
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function templateRow(overrides: Partial<IncidentTemplate> = {}): IncidentTemplate {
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

function fixtureSource(): WorkspaceConfigExportSource {
  const http = monitorRow();
  const push = monitorRow({
    id: PUSH_ID,
    name: "Cron",
    type: "push",
    target: "push",
    pushToken: PUSH_TOKEN,
    httpMethod: null,
    httpHeaders: null,
    httpBody: null,
    httpExpectedStatus: null,
    httpAssertions: null,
    createdAt: new Date("2026-01-02T00:00:00Z"),
  });
  const channel = channelRow();
  const page = pageRow();
  const group = groupRow();
  const window = windowRow();
  return {
    workspace: {
      name: "Acme",
      retentionDays: 30,
      digestEnabled: true,
      digestDay: 3,
    },
    monitors: [http, push],
    notificationChannels: [channel],
    monitorChannelMap: new Map([[HTTP_ID, [CHANNEL_ID]]]),
    statusPages: [
      {
        page,
        groups: [group],
        monitorAssignments: [{ monitorId: HTTP_ID, groupId: GROUP_ID, position: 1 }],
      },
    ],
    maintenanceWindows: [window],
    incidentTemplates: [],
  };
}

function emptySource(): WorkspaceConfigExportSource {
  return {
    workspace: {
      name: "Target",
      retentionDays: null,
      digestEnabled: false,
      digestDay: 1,
    },
    monitors: [],
    notificationChannels: [],
    monitorChannelMap: new Map(),
    statusPages: [],
    maintenanceWindows: [],
    incidentTemplates: [],
  };
}

function exportPayload(includeSecrets: boolean, source = fixtureSource()) {
  return buildWorkspaceConfig(source, {
    includeSecrets,
    now: new Date("2026-03-04T00:00:00Z"),
  });
}

function fakeRepos(overrides: Partial<Repos> = {}): Repos {
  const source = fixtureSource();
  const [pageSource] = source.statusPages;
  return {
    getMember: vi.fn().mockResolvedValue({
      workspaceId: WS_ID,
      userId: USER_ID,
      role: "owner",
      createdAt: new Date(),
    }),
    getWorkspace: vi.fn().mockResolvedValue(workspaceRow()),
    listMonitors: vi.fn().mockResolvedValue(source.monitors),
    listNotificationChannels: vi.fn().mockResolvedValue(source.notificationChannels),
    listMonitorNotificationChannelMap: vi.fn().mockResolvedValue(source.monitorChannelMap),
    listStatusPages: vi.fn().mockResolvedValue([pageSource!.page]),
    listStatusPageGroups: vi.fn().mockResolvedValue(pageSource!.groups),
    listStatusPageMonitors: vi.fn().mockResolvedValue(pageSource!.monitorAssignments),
    listMaintenanceWindows: vi.fn().mockResolvedValue(source.maintenanceWindows),
    listIncidentTemplates: vi.fn().mockResolvedValue(source.incidentTemplates),
    getStatusPageBySlug: vi.fn().mockResolvedValue(null),
    getMonitorByPushToken: vi.fn().mockResolvedValue(null),
    applyWorkspaceConfigImport: vi.fn().mockResolvedValue(undefined),
    insertAuditLog: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as Repos;
}

/** Repos with no existing configuration in the target workspace. */
function emptyRepos(overrides: Partial<Repos> = {}): Repos {
  return fakeRepos({
    getWorkspace: vi.fn().mockResolvedValue(
      workspaceRow({
        name: "Target",
        retentionDays: null,
        digestEnabled: false,
        digestDay: 1,
      }),
    ),
    listMonitors: vi.fn().mockResolvedValue([]),
    listNotificationChannels: vi.fn().mockResolvedValue([]),
    listMonitorNotificationChannelMap: vi.fn().mockResolvedValue(new Map()),
    listStatusPages: vi.fn().mockResolvedValue([]),
    listStatusPageGroups: vi.fn().mockResolvedValue([]),
    listStatusPageMonitors: vi.fn().mockResolvedValue([]),
    listMaintenanceWindows: vi.fn().mockResolvedValue([]),
    ...overrides,
  });
}

let token: string;
async function authHeaders(): Promise<Record<string, string>> {
  token ??= await signSession(USER_ID, JWT_SECRET);
  return {
    authorization: `Bearer ${token}`,
    "x-workspace-id": WS_ID,
    "content-type": "application/json",
  };
}

function auditEntries(repos: Repos) {
  return (repos.insertAuditLog as ReturnType<typeof vi.fn>).mock.calls.map(
    (call) => call[0] as { action: string; metadata: Record<string, unknown> | null },
  );
}

function withRole(repos: Repos, role: string): Repos {
  return {
    ...repos,
    getMember: vi.fn().mockResolvedValue({
      workspaceId: WS_ID,
      userId: USER_ID,
      role,
      createdAt: new Date(),
    }),
  } as unknown as Repos;
}

describe("GET /v1/workspace-config/export", () => {
  it("exports redacted configuration by default with download headers and an audit entry", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/workspace-config/export", {
      headers: await authHeaders(),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="workspace-config-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.version).toBe(1);
    expect(body.secretsIncluded).toBe(false);
    expect(body.workspace).toEqual({
      name: "Acme",
      settings: { retentionDays: 30, digestEnabled: true, digestDay: 3 },
    });
    const http = body.monitors.find((m: any) => m.name === "API");
    expect(http.httpHeaders).toEqual({ Accept: "application/json" });
    expect(http.httpBody).toBeNull();
    expect(http.redactedFields).toContain("httpHeaders");
    const push = body.monitors.find((m: any) => m.name === "Cron");
    expect(push.pushToken).toBeNull();
    expect(push.redactedFields).toContain("pushToken");
    const channel = body.notificationChannels[0];
    expect(channel.slackWebhookUrl).toBeNull();
    expect(channel.redactedFields).toEqual(["slackWebhookUrl"]);
    expect(JSON.stringify(body)).not.toContain(SLACK_URL);
    expect(JSON.stringify(body)).not.toContain(PUSH_TOKEN);

    const audits = auditEntries(repos);
    expect(audits).toHaveLength(1);
    expect(audits[0]!.action).toBe("workspace.config_exported");
    expect(audits[0]!.metadata).toMatchObject({ includeSecrets: false });
  });

  it("includes secrets only with the explicit includeSecrets opt-in and audits it", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await app.request("/v1/workspace-config/export?includeSecrets=true", {
      headers: await authHeaders(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.secretsIncluded).toBe(true);
    const push = body.monitors.find((m: any) => m.name === "Cron");
    expect(push.pushToken).toBe(PUSH_TOKEN);
    expect(push.redactedFields).toEqual([]);
    const channel = body.notificationChannels[0];
    expect(channel.slackWebhookUrl).toBe(SLACK_URL);
    expect(channel.redactedFields).toEqual([]);
    const http = body.monitors.find((m: any) => m.name === "API");
    expect(http.httpBody).toBe('{"secret":"body"}');
    expect(auditEntries(repos)[0]!.metadata).toMatchObject({ includeSecrets: true });
  });

  it("exports new channel types and monitor degradation/alert settings with secret redaction", async () => {
    const ntfy = channelRow({
      type: "ntfy",
      slackWebhookUrl: null,
      ntfyServerUrl: "https://ntfy.example.com",
      ntfyTopic: "alerts",
      ntfyToken: "tk_route_secret",
      ntfyPriority: 3,
      ntfyTags: "warning",
    });
    const monitor = monitorRow({
      responseTimeThresholdMs: 600,
      responseTimeThresholdConsecutive: 4,
      alertReminderMinutes: 20,
      maxReminders: 2,
      escalationChannelId: CHANNEL_ID,
    });
    const repos = fakeRepos({
      listMonitors: vi.fn().mockResolvedValue([monitor]),
      listNotificationChannels: vi.fn().mockResolvedValue([ntfy]),
      listMonitorNotificationChannelMap: vi.fn().mockResolvedValue(new Map()),
      listStatusPages: vi.fn().mockResolvedValue([]),
      listMaintenanceWindows: vi.fn().mockResolvedValue([]),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const redactedRes = await app.request("/v1/workspace-config/export", {
      headers: await authHeaders(),
    });
    expect(redactedRes.status).toBe(200);
    const redacted = (await redactedRes.json()) as Record<string, any>;
    expect(redacted.monitors[0]).toMatchObject({
      responseTimeThresholdMs: 600,
      responseTimeThresholdConsecutive: 4,
      alertReminderMinutes: 20,
      maxReminders: 2,
      escalationChannelKey: "channel-1",
    });
    expect(redacted.notificationChannels[0]).toMatchObject({
      type: "ntfy",
      ntfyServerUrl: "https://ntfy.example.com",
      ntfyTopic: "alerts",
      ntfyToken: null,
      ntfyPriority: 3,
      ntfyTags: "warning",
      redactedFields: ["ntfyToken"],
    });
    expect(JSON.stringify(redacted)).not.toContain("tk_route_secret");

    const withSecretsRes = await app.request(
      "/v1/workspace-config/export?includeSecrets=true",
      { headers: await authHeaders() },
    );
    const withSecrets = (await withSecretsRes.json()) as Record<string, any>;
    expect(withSecrets.notificationChannels[0]).toMatchObject({
      ntfyToken: "tk_route_secret",
      redactedFields: [],
    });
  });

  it("is admin+ only and requires a session", async () => {
    for (const role of ["member", "viewer"]) {
      const repos = withRole(fakeRepos(), role);
      const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
      const res = await app.request("/v1/workspace-config/export", {
        headers: await authHeaders(),
      });
      expect(res.status).toBe(403);
      expect(repos.insertAuditLog).not.toHaveBeenCalled();
    }
    const unauth = await createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() }).request(
      "/v1/workspace-config/export",
    );
    expect(unauth.status).toBe(401);
  });
});

describe("POST /v1/workspace-config/import", () => {
  async function post(
    repos: Repos,
    payload: unknown,
    options: { dryRun?: boolean; rawBody?: string; appOptions?: Parameters<typeof createApp>[0] } = {},
  ) {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      ...options.appOptions,
    });
    const query = options.dryRun ? "?dryRun=true" : "";
    return app.request(`/v1/workspace-config/import${query}`, {
      method: "POST",
      headers: await authHeaders(),
      body: options.rawBody ?? JSON.stringify(payload),
    });
  }

  it("previews with dryRun without writing or auditing", async () => {
    const repos = emptyRepos();
    const payload = exportPayload(true, fixtureSource());
    const res = await post(repos, payload, { dryRun: true });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.dryRun).toBe(true);
    expect(body.ok).toBe(true);
    expect(body.errors).toEqual([]);
    expect(body.summary.monitors).toEqual({ created: 2, updated: 0, skipped: 0 });
    expect(body.summary.channels).toEqual({ created: 1, updated: 0, skipped: 0 });
    expect(body.summary.monitorChannels).toEqual({ created: 1, updated: 0, skipped: 0 });
    expect(body.summary.statusPages).toEqual({ created: 1, updated: 0, skipped: 0 });
    expect(body.summary.maintenanceWindows).toEqual({ created: 1, updated: 0, skipped: 0 });
    expect(repos.applyWorkspaceConfigImport).not.toHaveBeenCalled();
    expect(repos.insertAuditLog).not.toHaveBeenCalled();
  });

  it("applies in a repository transaction call and audits the import", async () => {
    const repos = emptyRepos();
    const payload = exportPayload(true, fixtureSource());
    const res = await post(repos, payload);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.dryRun).toBe(false);
    expect(body.ok).toBe(true);
    expect(repos.applyWorkspaceConfigImport).toHaveBeenCalledTimes(1);
    const [plan, workspaceId, userId] = (repos.applyWorkspaceConfigImport as ReturnType<typeof vi.fn>)
      .mock.calls[0] as [any, string, string];
    expect(workspaceId).toBe(WS_ID);
    expect(userId).toBe(USER_ID);
    expect(plan.monitors.map((m: any) => m.key)).toEqual(["monitor-1", "monitor-2"]);
    expect(plan.statusPages[0].monitors).toEqual([
      { monitorKey: "monitor-1", groupKey: "group-1", position: 1 },
    ]);
    expect(plan.settingsPatch).toEqual({
      retentionDays: 30,
      digestEnabled: true,
      digestDay: 3,
    });
    const audits = auditEntries(repos);
    expect(audits).toHaveLength(1);
    expect(audits[0]!.action).toBe("workspace.config_imported");
    expect(audits[0]!.metadata).toMatchObject({
      secretsIncluded: true,
      created: body.summary.totals.created,
      skipped: 0,
    });
  });

  it("reports cross-reference errors as preview errors (200) and blocks apply (422)", async () => {
    const payload = exportPayload(true, fixtureSource());
    const broken = {
      ...payload,
      monitorChannels: [{ monitorKey: "missing", channelKey: "channel-1" }],
    };
    const previewRepos = emptyRepos();
    const preview = await post(previewRepos, broken, { dryRun: true });
    expect(preview.status).toBe(200);
    const previewBody = (await preview.json()) as any;
    expect(previewBody.ok).toBe(false);
    expect(previewBody.errors[0]).toMatchObject({
      path: "monitorChannels.0.monitorKey",
    });
    expect(previewRepos.applyWorkspaceConfigImport).not.toHaveBeenCalled();

    const applyRepos = emptyRepos();
    const apply = await post(applyRepos, broken);
    expect(apply.status).toBe(422);
    const applyBody = (await apply.json()) as any;
    expect(applyBody.error).toBe("import_invalid");
    expect(applyBody.ok).toBe(false);
    expect(applyBody.errors[0].message).toContain("Unknown monitor key");
    expect(applyRepos.applyWorkspaceConfigImport).not.toHaveBeenCalled();
    expect(applyRepos.insertAuditLog).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON, invalid shape and oversized payloads with clear errors", async () => {
    const repos = emptyRepos();
    const invalidJson = await post(repos, null, { rawBody: "{not json" });
    expect(invalidJson.status).toBe(400);
    expect(((await invalidJson.json()) as any).error).toBe("invalid_json");

    const payload = exportPayload(true, fixtureSource());
    const invalidShape = await post(repos, { ...payload, version: 99 });
    expect(invalidShape.status).toBe(400);
    const shapeBody = (await invalidShape.json()) as any;
    expect(shapeBody.error).toBe("invalid_config");
    expect(shapeBody.errors.some((e: any) => e.path === "version")).toBe(true);

    const huge = `{"padding":"${"x".repeat(WORKSPACE_CONFIG_MAX_BYTES)}"}`;
    const tooLarge = await post(repos, null, { rawBody: huge });
    expect(tooLarge.status).toBe(413);
    const largeBody = (await tooLarge.json()) as any;
    expect(largeBody.error).toBe("payload_too_large");
    expect(largeBody.maxBytes).toBe(WORKSPACE_CONFIG_MAX_BYTES);
    expect(repos.applyWorkspaceConfigImport).not.toHaveBeenCalled();
  });

  it("returns a per-field error for a redacted channel secret in a safe-share export", async () => {
    const repos = emptyRepos();
    const redacted = exportPayload(false, fixtureSource());
    const res = await post(repos, redacted, { dryRun: true });
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toBe("invalid_config");
    expect(
      body.errors.some(
        (e: any) => e.path.endsWith(".slackWebhookUrl") && e.message.includes("redacted"),
      ),
    ).toBe(true);
  });

  it("respects a locked retention policy at apply time", async () => {
    const repos = emptyRepos();
    const payload = exportPayload(true, fixtureSource());
    const res = await post(repos, payload, {
      appOptions: {
        db: fakeDb,
        jwtSecret: JWT_SECRET,
        repos,
        retentionPolicy: {
          get: vi.fn().mockResolvedValue({ editable: false, hint: "Managed by deployment." }),
        },
      },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.warnings).toContainEqual({
      path: "workspace.settings.retentionDays",
      message: "Managed by deployment.",
    });
    const plan = (repos.applyWorkspaceConfigImport as ReturnType<typeof vi.fn>).mock.calls[0]![0] as any;
    expect(plan.settingsPatch).toEqual({ digestEnabled: true, digestDay: 3 });
  });

  it("detects foreign status-page slug conflicts and existing push token owners", async () => {
    const payload = exportPayload(true, fixtureSource());
    const repos = emptyRepos({
      getStatusPageBySlug: vi.fn().mockResolvedValue({
        ...pageRow(),
        workspaceId: "ffffffff-ffff-ffff-ffff-ffffffffffff",
      }),
      getMonitorByPushToken: vi.fn().mockResolvedValue({ id: "other-monitor" }),
    });
    const res = await post(repos, payload, { dryRun: true });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(false);
    expect(
      body.errors.some(
        (e: any) => e.path === "statusPages.0.slug" && e.message.includes("another workspace"),
      ),
    ).toBe(true);
    expect(
      body.warnings.some(
        (e: any) => e.path.endsWith(".pushToken") && e.message.includes("already in use"),
      ),
    ).toBe(true);
  });

  it("is admin+ only and requires a session", async () => {
    const payload = exportPayload(true, fixtureSource());
    for (const role of ["member", "viewer"]) {
      const repos = withRole(emptyRepos(), role);
      const res = await post(repos, payload, { dryRun: true });
      expect(res.status).toBe(403);
      expect(repos.applyWorkspaceConfigImport).not.toHaveBeenCalled();
    }
    const unauth = await createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: emptyRepos() }).request(
      "/v1/workspace-config/import",
      { method: "POST", body: JSON.stringify(payload) },
    );
    expect(unauth.status).toBe(401);
  });

  it("returns 500 and does not audit when the repository transaction fails", async () => {
    const repos = emptyRepos({
      applyWorkspaceConfigImport: vi.fn().mockRejectedValue(new Error("deadlock")),
    });
    const payload = exportPayload(true, fixtureSource());
    const res = await post(repos, payload);
    expect(res.status).toBe(500);
    expect(((await res.json()) as any).error).toBe("import_failed");
    expect(auditEntries(repos)).toHaveLength(0);
  });

  it("maps a concurrent unique-constraint conflict to 409", async () => {
    const repos = emptyRepos({
      applyWorkspaceConfigImport: vi.fn().mockRejectedValue(
        Object.assign(new Error("duplicate key"), { code: "23505" }),
      ),
    });
    const payload = exportPayload(true, fixtureSource());
    const res = await post(repos, payload);
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error).toBe("import_conflict");
    expect(auditEntries(repos)).toHaveLength(0);
  });

  it("previews an idempotent re-import of the current workspace as all skipped", async () => {
    const repos = fakeRepos();
    const payload = exportPayload(true, fixtureSource());
    const res = await post(repos, payload, { dryRun: true });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.summary.totals).toEqual({ created: 0, updated: 0, skipped: 6 });
    expect(body.summary.settings.updated).toBe(false);
  });

  it("works against an empty workspace export fixture", async () => {
    // sanity: empty target fixture routes cleanly when importing itself
    const repos = emptyRepos();
    const payload = exportPayload(true, emptySource());
    const res = await post(repos, payload, { dryRun: true });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.summary.totals).toEqual({ created: 0, updated: 0, skipped: 0 });
  });
});


describe("workspace config — incident templates and maintenance auto-announce", () => {
  async function authHeaders() {
    const token = await signSession(USER_ID, JWT_SECRET);
    return {
      authorization: `Bearer ${token}`,
      "x-workspace-id": WS_ID,
      "content-type": "application/json",
    };
  }

  it("exports and imports templates plus the status-page autoAnnounceMaintenance flag", async () => {
    const source = fixtureSource();
    const [pageSource] = source.statusPages;
    const page = { ...pageSource!.page, autoAnnounceMaintenance: false };
    const templates = [
      templateRow(),
      templateRow({ id: "cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd", name: "Resolved", defaultStatus: "resolved", message: "All clear." }),
    ];
    const exportRepos = fakeRepos({
      listStatusPages: vi.fn().mockResolvedValue([page]),
      listStatusPageGroups: vi.fn().mockResolvedValue(pageSource!.groups),
      listStatusPageMonitors: vi.fn().mockResolvedValue(pageSource!.monitorAssignments),
      listIncidentTemplates: vi.fn().mockResolvedValue(templates),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: exportRepos });
    const exportRes = await app.request("/v1/workspace-config/export?includeSecrets=true", {
      headers: await authHeaders(),
    });
    expect(exportRes.status).toBe(200);
    const payload = (await exportRes.json()) as Record<string, any>;
    expect(payload.statusPages[0].autoAnnounceMaintenance).toBe(false);
    expect(payload.incidentTemplates).toEqual([
      { name: "Resolved", defaultStatus: "resolved", message: "All clear." },
      { name: "Triage", defaultStatus: "investigating", message: "We are investigating." },
    ]);

    const importRepos = emptyRepos();
    const importApp = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: importRepos });
    const importRes = await importApp.request("/v1/workspace-config/import", {
      method: "POST",
      headers: { ...(await authHeaders()), "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(importRes.status).toBe(200);
    const body = (await importRes.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.summary.incidentTemplates).toEqual({ created: 2, updated: 0, skipped: 0 });
    const plan = (importRepos.applyWorkspaceConfigImport as ReturnType<typeof vi.fn>).mock.calls[0]![0] as any;
    expect(plan.statusPages[0].values.autoAnnounceMaintenance).toBe(false);
    expect(plan.incidentTemplates).toHaveLength(2);
  });
});
