import { describe, expect, it, vi } from "vitest";
import { createDeliveryRecorder, type DeliveryRecorder } from "@staysgreen/notifications";
import { dispatchChannel, processCheck } from "./processor";
import type { ChannelConfig, Db, Monitor } from "@staysgreen/db";

vi.mock("@staysgreen/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@staysgreen/db")>();
  return { ...actual, insertUserEventsForWorkspace: vi.fn().mockResolvedValue(1) };
});

function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    userId: "22222222-2222-2222-2222-222222222222",
    workspaceId: "44444444-4444-4444-4444-444444444444",
    name: "example",
    type: "http",
    target: "https://user:pass@example.com/health?token=monitorsecret",
    port: null,
    intervalSeconds: 60,
    timeoutSeconds: 10,
    status: "up",
    failureThreshold: 1,
    minFailedRegions: 1,
    consecutiveFailures: 0,
    consecutiveSlow: 0,
    responseTimeThresholdMs: null,
    responseTimeThresholdConsecutive: 3,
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
    createdAt: new Date(),
    ...overrides,
  };
}

function makeChannel(overrides: Partial<ChannelConfig> = {}): ChannelConfig {
  return {
    id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
    workspaceId: "44444444-4444-4444-4444-444444444444",
    name: "Ops Slack",
    type: "slack",
    slackWebhookUrl: "https://hooks.slack.com/services/T/B/X",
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
    ...overrides,
  };
}

function makeDb() {
  const values = vi.fn(() => {
    const result = Promise.resolve(undefined) as Promise<undefined> & {
      returning: ReturnType<typeof vi.fn>;
    };
    result.returning = vi.fn().mockResolvedValue([{ id: "55555555-5555-5555-5555-555555555555" }]);
    return result;
  });
  const insert = vi.fn(() => ({ values }));
  const set = vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) }));
  const update = vi.fn(() => ({ set }));
  const select = vi.fn(() => ({
    from: () => ({
      where: vi.fn().mockResolvedValue([]),
      orderBy: () => ({ limit: () => Promise.resolve([]) }),
    }),
  }));
  return { db: { insert, update, select } as unknown as Db, insert };
}

const fail = (error = "HTTP 500") => ({ ok: false, responseTimeMs: null, error });

describe("worker delivery recording", () => {
  it("records a successful channel send with snapshot, monitor, incident and report details", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockImplementation(async (...args: unknown[]) => {
      const options = args[4] as { onResult?: (r: unknown) => void };
      options.onResult?.({
        ok: true,
        httpStatus: 200,
        error: null,
        attempts: 1,
        durationMs: 17,
      });
      return true;
    });
    const deliveryRecorder: DeliveryRecorder = { record: vi.fn().mockResolvedValue(undefined) };

    await processCheck(
      {
        db,
        slackNotifier,
        deliveryRecorder,
        channelLookup: async () => [makeChannel()],
      },
      makeMonitor({ status: "up" }),
      async () => fail("HTTP 500"),
    );

    expect(deliveryRecorder.record).toHaveBeenCalledTimes(1);
    const entry = (deliveryRecorder.record as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(entry).toMatchObject({
      workspaceId: "44444444-4444-4444-4444-444444444444",
      channelId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
      channelName: "Ops Slack",
      channelType: "slack",
      monitorId: "11111111-1111-1111-1111-111111111111",
      incidentId: "55555555-5555-5555-5555-555555555555",
      eventType: "incident_opened",
      status: "success",
      httpStatus: 200,
      errorMessage: null,
      attemptCount: 1,
      durationMs: 17,
      retriedFromId: null,
    });
    expect(entry.payload).toMatchObject({
      version: 1,
      kind: "incident",
      event: "incident_opened",
      monitor: {
        id: "11111111-1111-1111-1111-111111111111",
        name: "example",
        type: "http",
      },
      outcome: { responseTimeMs: null, error: "HTTP 500" },
    });
    // payload snapshots never retain monitor URL tokens/passwords
    expect(JSON.stringify(entry.payload)).not.toContain("monitorsecret");
    expect(JSON.stringify(entry.payload)).not.toContain("pass");
  });

  it("records failed sends through the shared recorder with sanitized errors and no channel secrets", async () => {
    const { db } = makeDb();
    const sink = vi.fn().mockResolvedValue(undefined);
    const deliveryRecorder = createDeliveryRecorder(sink);
    const webhookChannelNotifier = vi.fn().mockImplementation(async (...args: unknown[]) => {
      const options = args[4] as { onResult?: (r: unknown) => void };
      options.onResult?.({
        ok: false,
        httpStatus: 502,
        error:
          "POST https://hooks.slack.com/services/T/B/WEBHOOKSECRET failed token=querysecret",
        attempts: 2,
        durationMs: 31,
      });
      return false;
    });

    await processCheck(
      {
        db,
        webhookChannelNotifier: webhookChannelNotifier as never,
        deliveryRecorder,
        channelLookup: async () => [
          makeChannel({
            type: "webhook",
            slackWebhookUrl: null,
            webhookUrl: "https://hooks.example.com/notify",
            webhookSecret: "channel-secret-value",
          }),
        ],
      },
      makeMonitor({ status: "up" }),
      async () => fail("boom https://hooks.slack.com/services/LEAK/TOKEN"),
    );

    expect(sink).toHaveBeenCalledTimes(1);
    const entry = sink.mock.calls[0]![0];
    expect(entry).toMatchObject({
      status: "failed",
      httpStatus: 502,
      attemptCount: 2,
      durationMs: 31,
      eventType: "incident_opened",
    });
    expect(entry.errorMessage).toContain("hooks.slack.com/services/[redacted]");
    expect(entry.errorMessage).not.toContain("WEBHOOKSECRET");
    expect(entry.errorMessage).not.toContain("querysecret");
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain("channel-secret-value");
    expect(serialized).not.toContain("LEAK");
  });

  it("records misconfigured channels as failed attempts with 0 attempts", async () => {
    const { db } = makeDb();
    const deliveryRecorder: DeliveryRecorder = { record: vi.fn().mockResolvedValue(undefined) };
    await processCheck(
      {
        db,
        emailNotifier: null,
        deliveryRecorder,
        channelLookup: async () => [
          makeChannel({ type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" }),
        ],
      },
      makeMonitor({ status: "up" }),
      async () => fail(),
    );
    const entry = (deliveryRecorder.record as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(entry).toMatchObject({
      channelType: "email",
      status: "failed",
      errorMessage: "smtp_not_configured",
      attemptCount: 0,
      httpStatus: null,
    });
  });

  it("records resolution events with eventType incident_resolved", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const deliveryRecorder: DeliveryRecorder = { record: vi.fn().mockResolvedValue(undefined) };
    await processCheck(
      {
        db,
        slackNotifier,
        deliveryRecorder,
        channelLookup: async () => [makeChannel()],
      },
      makeMonitor({ status: "down" }),
      async () => ({ ok: true, responseTimeMs: 8, error: null }),
    );
    const entry = (deliveryRecorder.record as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(entry.eventType).toBe("incident_resolved");
    expect(entry.status).toBe("success");
  });

  it("does not record channels skipped by the notify_on preference", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const deliveryRecorder: DeliveryRecorder = { record: vi.fn().mockResolvedValue(undefined) };
    await processCheck(
      {
        db,
        slackNotifier,
        deliveryRecorder,
        channelLookup: async () => [makeChannel({ notifyOn: "down_only" })],
      },
      makeMonitor({ status: "down" }),
      async () => ({ ok: true, responseTimeMs: 5, error: null }),
    );
    expect(deliveryRecorder.record).not.toHaveBeenCalled();
  });

  it("records legacy flat-field sends with a null channelId snapshot", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const deliveryRecorder: DeliveryRecorder = { record: vi.fn().mockResolvedValue(undefined) };
    await processCheck(
      {
        db,
        slackNotifier,
        deliveryRecorder,
      },
      makeMonitor({ status: "up", slackWebhookUrl: "https://hooks.slack.com/services/LEGACY/X" }),
      async () => fail(),
    );
    expect(deliveryRecorder.record).toHaveBeenCalledTimes(1);
    const entry = (deliveryRecorder.record as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(entry).toMatchObject({
      channelId: null,
      channelName: "Legacy Slack",
      channelType: "slack",
      eventType: "incident_opened",
      monitorId: "11111111-1111-1111-1111-111111111111",
    });
  });


  it("records ntfy channels and preserves performance incident kind on manual retry snapshots", async () => {
    const { db } = makeDb();
    const ntfyNotifier = vi.fn().mockImplementation(async (...args: unknown[]) => {
      const options = args[4] as { onResult?: (r: unknown) => void };
      options.onResult?.({
        ok: true,
        httpStatus: 200,
        error: null,
        attempts: 1,
        durationMs: 21,
      });
      return true;
    });
    const deliveryRecorder: DeliveryRecorder = { record: vi.fn().mockResolvedValue(undefined) };
    const channel = makeChannel({
      type: "ntfy",
      slackWebhookUrl: null,
      ntfyServerUrl: "https://ntfy.sh",
      ntfyTopic: "ops",
      ntfyPriority: 4,
      ntfyTags: "warning",
    });
    const sent = await dispatchChannel(
      { db, ntfyNotifier: ntfyNotifier as never, deliveryRecorder },
      channel,
      { id: "m1", name: "example", target: "https://example.com", type: "http" },
      "opened",
      { responseTimeMs: 1250, error: "slow response", kind: "performance" },
      "https://dash.example/monitors/m1",
      "incident-1",
    );
    expect(sent).toBe(true);
    expect(deliveryRecorder.record).toHaveBeenCalledWith(
      expect.objectContaining({
        channelId: channel.id,
        channelType: "ntfy",
        incidentId: "incident-1",
        eventType: "incident_opened",
        status: "success",
        attemptCount: 1,
        durationMs: 21,
        payload: expect.objectContaining({
          outcome: expect.objectContaining({ kind: "performance" }),
        }),
      }),
    );
  });

  it("never lets a failing recorder break notifications or the check result", async () => {
    const { db } = makeDb();
    const slackNotifier = vi.fn().mockResolvedValue(true);
    const deliveryRecorder: DeliveryRecorder = {
      record: vi.fn().mockRejectedValue(new Error("recording db exploded")),
    };
    const warn = vi.fn();
    const outcome = await processCheck(
      {
        db,
        slackNotifier,
        deliveryRecorder,
        channelLookup: async () => [makeChannel()],
        logger: { warn } as never,
      },
      makeMonitor({ status: "up" }),
      async () => fail(),
    );
    expect(outcome.ok).toBe(false);
    expect(slackNotifier).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: "cccccccc-cccc-cccc-cccc-cccccccccccc" }),
      "notification delivery recording failed",
    );
  });
});
