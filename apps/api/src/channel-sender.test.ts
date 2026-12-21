import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationChannel } from "@staysgreen/db";
import type { NotificationDeliveryPayload } from "@staysgreen/notifications";

vi.mock("@staysgreen/notifications", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@staysgreen/notifications")>();
  return { ...mod, deliverWithRetry: vi.fn(), deliverTextWithRetry: vi.fn() };
});

import {
  deliverTextWithRetry,
  deliverWithRetry,
  SIGNATURE_HEADER,
  webhookSignatureHeader,
} from "@staysgreen/notifications";
import { createChannelSender } from "./channel-sender";

const CHANNEL_ID = "99999999-9999-9999-9999-999999999999";
const WS_ID = "66666666-6666-6666-6666-666666666666";

function makeChannel(overrides: Partial<NotificationChannel> = {}): NotificationChannel {
  return {
    id: CHANNEL_ID,
    workspaceId: WS_ID,
    name: "Ops",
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
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

const monitor = { id: "m1", name: "example", target: "https://example.com", type: "http" };

const testPayload: NotificationDeliveryPayload = {
  version: 1,
  kind: "test",
  event: "test",
  channelName: "Ops",
};

const incidentPayload: NotificationDeliveryPayload = {
  version: 1,
  kind: "incident",
  event: "incident_opened",
  monitor,
  outcome: { responseTimeMs: null, error: "HTTP 500" },
  link: "https://dash.example/monitors/m1",
};

function mockDelivery(ok: boolean, httpStatus: number | null = ok ? 200 : 500) {
  vi.mocked(deliverWithRetry).mockImplementation(async (_url, _payload, options) => {
    const report = {
      ok,
      httpStatus,
      error: ok ? null : httpStatus ? `HTTP ${httpStatus}` : "request timed out",
      attempts: ok ? 1 : 2,
      durationMs: 23,
    };
    options?.onResult?.(report);
    return ok;
  });
}

beforeEach(() => {
  vi.mocked(deliverWithRetry).mockReset();
  vi.mocked(deliverTextWithRetry).mockReset();
  mockDelivery(true);
  vi.mocked(deliverTextWithRetry).mockImplementation(async (_url, _body, options) => {
    const report = { ok: true, httpStatus: 200, error: null, attempts: 1, durationMs: 17 };
    options?.onResult?.(report);
    return true;
  });
});

describe("createChannelSender — test payloads", () => {
  it("sends Slack test messages and reports the detailed result", async () => {
    const sender = createChannelSender(null, null);
    const result = await sender(makeChannel(), testPayload);
    expect(result).toEqual({
      ok: true,
      httpStatus: 200,
      attempts: 1,
      errorMessage: null,
      durationMs: 23,
    });
    expect(deliverWithRetry).toHaveBeenCalledWith(
      "https://hooks.slack.com/services/T/B/X",
      expect.objectContaining({ text: expect.stringContaining('channel "Ops"') }),
      expect.objectContaining({ onResult: expect.any(Function) }),
    );
  });

  it("reports delivery failures with status/attempts/error excerpt", async () => {
    mockDelivery(false, 502);
    const sender = createChannelSender(null, null);
    const result = await sender(makeChannel(), testPayload);
    expect(result).toMatchObject({
      ok: false,
      error: "delivery_failed",
      httpStatus: 502,
      attempts: 2,
      errorMessage: "HTTP 502",
      durationMs: 23,
    });
  });

  it("handles Telegram config errors and sends with a bot token", async () => {
    const withoutToken = createChannelSender(null, null);
    expect(
      await withoutToken(
        makeChannel({ type: "telegram", slackWebhookUrl: null, telegramChatId: "123" }),
        testPayload,
      ),
    ).toMatchObject({ ok: false, error: "telegram_not_configured", attempts: 0 });

    const withToken = createChannelSender(null, "123:abc");
    expect(
      await withToken(
        makeChannel({ type: "telegram", slackWebhookUrl: null, telegramChatId: null }),
        testPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config", attempts: 0 });

    const result = await withToken(
      makeChannel({ type: "telegram", slackWebhookUrl: null, telegramChatId: "123" }),
      testPayload,
    );
    expect(result.ok).toBe(true);
    const [url, body] = vi.mocked(deliverWithRetry).mock.calls.at(-1)!;
    expect(url).toBe("https://api.telegram.org/bot123:abc/sendMessage");
    expect(body).toMatchObject({ chat_id: "123", parse_mode: "HTML" });
  });

  it("sends generic webhook test payloads with an optional HMAC signature", async () => {
    const sender = createChannelSender(null, null);
    const channel = makeChannel({
      type: "webhook",
      slackWebhookUrl: null,
      webhookUrl: "https://hooks.example.com/x",
      webhookSecret: "s3cret",
    });
    const result = await sender(channel, testPayload);
    expect(result.ok).toBe(true);
    const [url, body, options] = vi.mocked(deliverWithRetry).mock.calls.at(-1)! as unknown as [
      string,
      Record<string, unknown>,
      { headers?: Record<string, string> },
    ];
    expect(url).toBe("https://hooks.example.com/x");
    expect(body.event).toBe("test");
    expect(options.headers?.[SIGNATURE_HEADER]).toBe(webhookSignatureHeader(body, "s3cret"));

    mockDelivery(true);
    await sender({ ...channel, webhookSecret: null }, testPayload);
    const unsigned = vi.mocked(deliverWithRetry).mock.calls.at(-1)![2] as { headers?: unknown };
    expect(unsigned.headers).toBeUndefined();
  });

  it("reports missing webhook/discord configs and sends Discord tests", async () => {
    const sender = createChannelSender(null, null);
    expect(
      await sender(
        makeChannel({ type: "webhook", slackWebhookUrl: null, webhookUrl: null }),
        testPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config" });
    expect(
      await sender(
        makeChannel({ type: "discord", slackWebhookUrl: null, discordWebhookUrl: null }),
        testPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config" });

    const result = await sender(
      makeChannel({
        type: "discord",
        slackWebhookUrl: null,
        discordWebhookUrl: "https://discord.com/api/webhooks/1/abc",
      }),
      testPayload,
    );
    expect(result.ok).toBe(true);
    const [url, body] = vi.mocked(deliverWithRetry).mock.calls.at(-1)!;
    expect(url).toBe("https://discord.com/api/webhooks/1/abc");
    expect((body as { content: string }).content).toContain("Ops");
  });

  it("handles e-mail configuration, success, failures and sanitized throw errors", async () => {
    const withoutMailer = createChannelSender(null, null);
    const emailChannel = makeChannel({ type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" });
    expect(await withoutMailer(emailChannel, testPayload)).toMatchObject({
      ok: false,
      error: "smtp_not_configured",
    });

    const mailer = { send: vi.fn().mockResolvedValue(true) };
    const withMailer = createChannelSender(mailer as never, null);
    expect(
      await withMailer({ ...emailChannel, emailTo: null }, testPayload),
    ).toMatchObject({ ok: false, error: "missing_config" });
    expect(await withMailer(emailChannel, testPayload)).toMatchObject({ ok: true, attempts: 1 });
    expect(mailer.send).toHaveBeenCalledWith(
      "ops@example.com",
      "Test notification — Ops",
      expect.stringContaining("test notification"),
      expect.stringContaining("StaysGreen"),
    );

    mailer.send.mockResolvedValueOnce(false);
    expect(await withMailer(emailChannel, testPayload)).toMatchObject({
      ok: false,
      error: "delivery_failed",
      errorMessage: "delivery_failed",
    });

    mailer.send.mockRejectedValueOnce(new Error("SMTP failed at https://hooks.slack.com/services/T/B/SECRET"));
    const thrown = await withMailer(emailChannel, testPayload);
    expect(thrown.ok).toBe(false);
    expect(thrown.errorMessage).toContain("[redacted]");
    expect(thrown.errorMessage).not.toContain("SECRET");
  });
});

describe("createChannelSender — incident payloads (manual retry)", () => {
  it("re-sends Slack incidents with monitor info, outcome and link", async () => {
    const sender = createChannelSender(null, null);
    const result = await sender(makeChannel(), incidentPayload);
    expect(result.ok).toBe(true);
    const [, body] = vi.mocked(deliverWithRetry).mock.calls.at(-1)!;
    expect(JSON.stringify(body)).toContain("DOWN");
    expect(JSON.stringify(body)).toContain("HTTP 500");
    expect(JSON.stringify(body)).toContain("https://dash.example/monitors/m1");
  });

  it("re-sends Telegram, webhook and Discord incidents", async () => {
    const sender = createChannelSender(null, "bot-token");

    await sender(
      makeChannel({ type: "telegram", slackWebhookUrl: null, telegramChatId: "42" }),
      incidentPayload,
    );
    expect(vi.mocked(deliverWithRetry).mock.calls.at(-1)![0]).toBe(
      "https://api.telegram.org/botbot-token/sendMessage",
    );
    expect(JSON.stringify(vi.mocked(deliverWithRetry).mock.calls.at(-1)![1])).toContain("DOWN");

    await sender(
      makeChannel({
        type: "webhook",
        slackWebhookUrl: null,
        webhookUrl: "https://hooks.example.com/x",
        webhookSecret: "sec",
      }),
      { ...incidentPayload, event: "incident_resolved", outcome: { responseTimeMs: 12, error: null } },
    );
    const [webhookUrl, webhookBody, webhookOptions] = vi.mocked(deliverWithRetry).mock.calls.at(-1)! as unknown as [
      string,
      Record<string, unknown>,
      { headers?: Record<string, string> },
    ];
    expect(webhookUrl).toBe("https://hooks.example.com/x");
    expect(webhookBody.event).toBe("incident.resolved");
    expect(webhookOptions.headers?.[SIGNATURE_HEADER]).toMatch(/^sha256=[0-9a-f]{64}$/);

    await sender(
      makeChannel({
        type: "discord",
        slackWebhookUrl: null,
        discordWebhookUrl: "https://discord.com/api/webhooks/1/abc",
      }),
      incidentPayload,
    );
    expect(JSON.stringify(vi.mocked(deliverWithRetry).mock.calls.at(-1)![1])).toContain("embeds");
  });

  it("re-sends incident e-mails", async () => {
    const mailer = { send: vi.fn().mockResolvedValue(true) };
    const sender = createChannelSender(mailer as never, null);
    const result = await sender(
      makeChannel({ type: "email", slackWebhookUrl: null, emailTo: "ops@example.com" }),
      incidentPayload,
    );
    expect(result.ok).toBe(true);
    expect(mailer.send).toHaveBeenCalledWith(
      "ops@example.com",
      "[DOWN] example is down",
      expect.stringContaining("HTTP 500"),
      expect.stringContaining("HTTP 500"),
    );
  });

  it("rejects incomplete incident snapshots as invalid_payload", async () => {
    const sender = createChannelSender(null, null);
    expect(
      await sender(makeChannel(), {
        version: 1,
        kind: "incident",
        event: "incident_opened",
      }),
    ).toMatchObject({ ok: false, error: "invalid_payload", attempts: 0 });
  });

  it("reports missing Slack config for incident retries too", async () => {
    const sender = createChannelSender(null, null);
    expect(
      await sender(makeChannel({ slackWebhookUrl: null }), incidentPayload),
    ).toMatchObject({ ok: false, error: "missing_config" });
    expect(
      await sender(
        makeChannel({ type: "webhook", slackWebhookUrl: null, webhookUrl: null }),
        incidentPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config" });
    expect(
      await sender(
        makeChannel({ type: "discord", slackWebhookUrl: null, discordWebhookUrl: null }),
        incidentPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config" });
    expect(
      await sender(
        makeChannel({ type: "telegram", slackWebhookUrl: null, telegramChatId: "1" }),
        incidentPayload,
      ),
    ).toMatchObject({ ok: false, error: "telegram_not_configured" });
  });
});

describe("createChannelSender — ntfy, Gotify, Teams and PagerDuty", () => {
  it("sends ntfy test and incident payloads through deliverTextWithRetry", async () => {
    const sender = createChannelSender(null, null);
    const channel = makeChannel({
      type: "ntfy",
      slackWebhookUrl: null,
      ntfyServerUrl: "https://ntfy.sh/",
      ntfyTopic: "ops",
      ntfyToken: "tk_secret",
      ntfyPriority: 4,
      ntfyTags: "warning, rotating_light",
    });
    const testResult = await sender(channel, testPayload);
    expect(testResult).toMatchObject({ ok: true, httpStatus: 200, attempts: 1, durationMs: 17 });
    const [url, body, options] = vi.mocked(deliverTextWithRetry).mock.calls.at(-1)! as unknown as [
      string,
      string,
      { headers?: Record<string, string>; onResult?: unknown },
    ];
    expect(url).toBe("https://ntfy.sh/ops");
    expect(body).toContain('channel "Ops"');
    expect(options.headers).toMatchObject({
      Authorization: "Bearer tk_secret",
      Priority: "4",
      Tags: "warning,rotating_light",
      Title: "StaysGreen test - Ops",
    });

    await sender(channel, {
      ...incidentPayload,
      event: "incident_opened",
      outcome: { responseTimeMs: 800, error: "slow", kind: "performance" },
    });
    const [incidentUrl, incidentBody, incidentOptions] = vi.mocked(deliverTextWithRetry).mock.calls.at(-1)! as unknown as [
      string,
      string,
      { headers?: Record<string, string> },
    ];
    expect(incidentUrl).toBe("https://ntfy.sh/ops");
    expect(incidentBody).toContain("DEGRADED");
    expect(incidentOptions.headers?.Title).toContain("DEGRADED");
    expect(incidentOptions.headers?.Click).toContain("/monitors/m1");

    expect(
      await sender(
        makeChannel({ type: "ntfy", slackWebhookUrl: null, ntfyServerUrl: null, ntfyTopic: null }),
        testPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config" });
  });

  it("sends Gotify test/incident payloads with X-Gotify-Key", async () => {
    const sender = createChannelSender(null, null);
    const channel = makeChannel({
      type: "gotify",
      slackWebhookUrl: null,
      gotifyServerUrl: "https://gotify.example/",
      gotifyAppToken: "app-token",
      gotifyPriority: 7,
    });
    expect(await sender(channel, testPayload)).toMatchObject({ ok: true, httpStatus: 200 });
    const [url, body, options] = vi.mocked(deliverWithRetry).mock.calls.at(-1)! as unknown as [
      string,
      Record<string, unknown>,
      { headers?: Record<string, string> },
    ];
    expect(url).toBe("https://gotify.example/message");
    expect(options.headers?.["X-Gotify-Key"]).toBe("app-token");
    expect(body).toMatchObject({ title: "StaysGreen test - Ops", priority: 7 });

    await sender(channel, incidentPayload);
    const [incidentUrl, incidentBody, incidentOptions] = vi.mocked(deliverWithRetry).mock.calls.at(-1)! as unknown as [
      string,
      Record<string, unknown>,
      { headers?: Record<string, string> },
    ];
    expect(incidentUrl).toBe("https://gotify.example/message");
    expect(incidentOptions.headers?.["X-Gotify-Key"]).toBe("app-token");
    expect(JSON.stringify(incidentBody)).toContain("DOWN");

    expect(
      await sender(
        makeChannel({ type: "gotify", slackWebhookUrl: null, gotifyServerUrl: null, gotifyAppToken: null }),
        testPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config" });
  });

  it("sends Microsoft Teams test/incident adaptive cards", async () => {
    const sender = createChannelSender(null, null);
    const channel = makeChannel({
      type: "teams",
      slackWebhookUrl: null,
      teamsWebhookUrl: "https://example.webhook.office.com/webhookb2/abc",
    });
    expect(await sender(channel, testPayload)).toMatchObject({ ok: true });
    const [url, body] = vi.mocked(deliverWithRetry).mock.calls.at(-1)! as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(url).toBe("https://example.webhook.office.com/webhookb2/abc");
    expect(JSON.stringify(body)).toContain("AdaptiveCard");

    await sender(channel, incidentPayload);
    expect(JSON.stringify(vi.mocked(deliverWithRetry).mock.calls.at(-1)![1])).toContain("DOWN");

    expect(
      await sender(
        makeChannel({ type: "teams", slackWebhookUrl: null, teamsWebhookUrl: null }),
        testPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config" });
  });

  it("sends PagerDuty test trigger/resolve payloads", async () => {
    const sender = createChannelSender(null, null);
    const channel = makeChannel({
      type: "pagerduty",
      slackWebhookUrl: null,
      pagerdutyRoutingKey: "routing-key-12345678",
    });
    expect(await sender(channel, testPayload)).toMatchObject({ ok: true });
    const [url, body] = vi.mocked(deliverWithRetry).mock.calls.at(-1)! as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(url).toBe("https://events.pagerduty.com/v2/enqueue");
    expect(body).toMatchObject({
      routing_key: "routing-key-12345678",
      event_action: "trigger",
      dedup_key: "staysgreen-test-channel",
    });

    await sender(channel, { ...incidentPayload, event: "incident_resolved", outcome: { responseTimeMs: 50, error: null } });
    expect(vi.mocked(deliverWithRetry).mock.calls.at(-1)![1]).toMatchObject({
      event_action: "resolve",
      dedup_key: "staysgreen-monitor-m1",
    });

    expect(
      await sender(
        makeChannel({ type: "pagerduty", slackWebhookUrl: null, pagerdutyRoutingKey: null }),
        testPayload,
      ),
    ).toMatchObject({ ok: false, error: "missing_config" });
  });
});

describe("createChannelSender — incident_reminder retry", () => {
  it("re-sends a reminder snapshot with event reminder and reminder metadata", async () => {
    const sender = createChannelSender(null, null);
    const reminderPayload: NotificationDeliveryPayload = {
      version: 1,
      kind: "incident",
      event: "incident_reminder",
      monitor,
      outcome: { responseTimeMs: null, error: "HTTP 500" },
      link: "https://dash.example/monitors/m1",
      reminder: { number: 1, max: 3, intervalMinutes: 15, escalated: true },
    };
    const result = await sender(
      makeChannel({ type: "webhook", slackWebhookUrl: null, webhookUrl: "https://hooks.example/x" }),
      reminderPayload,
    );
    expect(result.ok).toBe(true);
    expect(deliverWithRetry).toHaveBeenCalledWith(
      "https://hooks.example/x",
      expect.objectContaining({
        event: "incident.reminder",
        reminder: { number: 1, max: 3, intervalMinutes: 15, escalated: true },
      }),
      expect.any(Object),
    );
  });
});
