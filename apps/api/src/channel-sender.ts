/**
 * API-side channel sender for channel test-sends and manual delivery retries.
 * Reuses the shared payload builders, helper senders and retry core from
 * @staysgreen/notifications, and reports HTTP status / attempts / sanitized
 * error excerpt / duration so every delivery row has useful diagnostics.
 */
import type { NotificationChannel } from "@staysgreen/db";
import type { Mailer } from "@staysgreen/mailer";
import {
  PAGERDUTY_EVENTS_URL,
  SIGNATURE_HEADER,
  deliverTextWithRetry,
  deliverWithRetry,
  gotifyMessageUrl,
  isDownEvent,
  incidentDiscordPayload,
  incidentEmailMessage,
  incidentGotifyPayload,
  incidentNtfyMessage,
  incidentPagerDutyPayload,
  incidentSlackPayload,
  incidentTeamsPayload,
  incidentTelegramPayload,
  incidentWebhookPayload,
  ntfyHeaders,
  ntfyTopicUrl,
  sanitizeDeliveryError,
  testDiscordPayload,
  testEmailMessage,
  testGotifyPayload,
  testNtfyMessage,
  testPagerDutyPayload,
  testSlackPayload,
  testTeamsPayload,
  testTelegramPayload,
  testWebhookPayload,
  webhookSignatureHeader,
  type DeliveryAttemptReport,
  type DeliveryOptions,
  type NotificationDeliveryPayload,
} from "@staysgreen/notifications";

export interface ChannelSendResult {
  ok: boolean;
  /** Machine-readable error code (missing_config, smtp_not_configured, delivery_failed, …). */
  error?: string;
  httpStatus?: number | null;
  attempts?: number;
  /** Sanitized error excerpt. */
  errorMessage?: string | null;
  durationMs?: number;
}

export type ChannelSender = (
  channel: NotificationChannel,
  payload: NotificationDeliveryPayload,
) => Promise<ChannelSendResult>;

function failed(error: string, attempts = 0): ChannelSendResult {
  return {
    ok: false,
    error,
    errorMessage: error,
    httpStatus: null,
    attempts,
    durationMs: 0,
  };
}

/**
 * Runs a sender with a fresh onResult observer and converts its final report
 * into the channel send result shape. Handles the shared bounded retry policy.
 */
async function runWithResult(
  run: (options: DeliveryOptions) => Promise<boolean>,
): Promise<ChannelSendResult> {
  const reportBox: { current: DeliveryAttemptReport | null } = { current: null };
  const startedAt = Date.now();
  const options: DeliveryOptions = {
    onResult: (next) => {
      reportBox.current = next;
    },
  };
  const ok = await run(options);
  const report = reportBox.current;
  const durationMs = report?.durationMs ?? Math.max(0, Date.now() - startedAt);
  if (ok) {
    return {
      ok: true,
      httpStatus: report?.httpStatus ?? null,
      attempts: report?.attempts ?? 1,
      errorMessage: null,
      durationMs,
    };
  }
  return {
    ok: false,
    error: "delivery_failed",
    httpStatus: report?.httpStatus ?? null,
    attempts: report?.attempts ?? 1,
    errorMessage: report?.error ?? "delivery_failed",
    durationMs,
  };
}

async function sendEmail(
  mailer: Mailer | null,
  channel: NotificationChannel,
  message: { subject: string; text: string; html?: string },
): Promise<ChannelSendResult> {
  const to = channel.emailTo;
  if (!to) return failed("missing_config");
  if (!mailer) return failed("smtp_not_configured");
  const startedAt = Date.now();
  try {
    const ok =
      message.html !== undefined
        ? await mailer.send(to, message.subject, message.text, message.html)
        : await mailer.send(to, message.subject, message.text);
    return {
      ok,
      ...(ok ? {} : { error: "delivery_failed" }),
      httpStatus: null,
      attempts: 1,
      errorMessage: ok ? null : "delivery_failed",
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      error: "delivery_failed",
      httpStatus: null,
      attempts: 1,
      errorMessage:
        sanitizeDeliveryError(err instanceof Error ? err.message : String(err)) ??
        "delivery_failed",
      durationMs: Date.now() - startedAt,
    };
  }
}

function webhookHeaders(
  payload: Record<string, unknown>,
  secret: string | null,
): Record<string, string> | undefined {
  return secret ? { [SIGNATURE_HEADER]: webhookSignatureHeader(payload, secret) } : undefined;
}

async function runHttp(
  url: string,
  payload: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<ChannelSendResult> {
  return runWithResult((options) =>
    deliverWithRetry(url, payload, {
      ...options,
      ...(headers ? { headers: { ...(options.headers ?? {}), ...headers } } : {}),
    }),
  );
}

async function runText(
  url: string,
  body: string,
  headers?: Record<string, string>,
): Promise<ChannelSendResult> {
  return runWithResult((options) =>
    deliverTextWithRetry(url, body, {
      ...options,
      ...(headers ? { headers: { ...(options.headers ?? {}), ...headers } } : {}),
    }),
  );
}

/**
 * Default sender used by the channel test-send route and manual retries.
 * Missing server integrations degrade to clear error codes (503 on test-send).
 */
export function createChannelSender(
  mailer: Mailer | null,
  telegramBotToken: string | null | undefined,
): ChannelSender {
  return async (channel, snapshot) => {
    const name = snapshot.channelName?.trim() || channel.name;
    const telegramToken = telegramBotToken?.trim();

    if (snapshot.kind === "test") {
      if (channel.type === "slack") {
        if (!channel.slackWebhookUrl) return failed("missing_config");
        return runHttp(channel.slackWebhookUrl, testSlackPayload(name));
      }
      if (channel.type === "telegram") {
        if (!telegramToken) return failed("telegram_not_configured");
        if (!channel.telegramChatId) return failed("missing_config");
        return runHttp(
          `https://api.telegram.org/bot${telegramToken}/sendMessage`,
          testTelegramPayload(channel.telegramChatId, name),
        );
      }
      if (channel.type === "webhook") {
        if (!channel.webhookUrl) return failed("missing_config");
        const body = testWebhookPayload(name);
        return runHttp(
          channel.webhookUrl,
          body,
          webhookHeaders(body, channel.webhookSecret),
        );
      }
      if (channel.type === "discord") {
        if (!channel.discordWebhookUrl) return failed("missing_config");
        return runHttp(channel.discordWebhookUrl, testDiscordPayload(name));
      }
      if (channel.type === "ntfy") {
        if (!channel.ntfyServerUrl || !channel.ntfyTopic) return failed("missing_config");
        const config = {
          token: channel.ntfyToken,
          priority: channel.ntfyPriority,
          tags: channel.ntfyTags,
        };
        return runText(
          ntfyTopicUrl(channel.ntfyServerUrl, channel.ntfyTopic),
          testNtfyMessage(name),
          ntfyHeaders(config, `StaysGreen test - ${name}`),
        );
      }
      if (channel.type === "gotify") {
        if (!channel.gotifyServerUrl || !channel.gotifyAppToken) return failed("missing_config");
        return runHttp(
          gotifyMessageUrl(channel.gotifyServerUrl),
          testGotifyPayload(name, channel.gotifyPriority),
          { "X-Gotify-Key": channel.gotifyAppToken },
        );
      }
      if (channel.type === "teams") {
        if (!channel.teamsWebhookUrl) return failed("missing_config");
        return runHttp(channel.teamsWebhookUrl, testTeamsPayload(name));
      }
      if (channel.type === "pagerduty") {
        if (!channel.pagerdutyRoutingKey) return failed("missing_config");
        return runHttp(
          PAGERDUTY_EVENTS_URL,
          testPagerDutyPayload(channel.pagerdutyRoutingKey, name),
        );
      }
      return sendEmail(mailer, channel, testEmailMessage(name));
    }

    // incident_opened / incident_resolved / incident_reminder snapshot
    if (!snapshot.monitor || !snapshot.outcome) return failed("invalid_payload");
    if (
      snapshot.event !== "incident_opened" &&
      snapshot.event !== "incident_resolved" &&
      snapshot.event !== "incident_reminder"
    ) {
      return failed("invalid_payload");
    }
    const event =
      snapshot.event === "incident_opened"
        ? "opened"
        : snapshot.event === "incident_reminder"
          ? "reminder"
          : "resolved";
    const { monitor, outcome } = snapshot;
    const link = snapshot.link ?? undefined;
    const reminder = snapshot.reminder ?? null;

    if (channel.type === "slack") {
      if (!channel.slackWebhookUrl) return failed("missing_config");
      return runHttp(
        channel.slackWebhookUrl,
        incidentSlackPayload(monitor, event, outcome, link, reminder),
      );
    }
    if (channel.type === "telegram") {
      if (!telegramToken) return failed("telegram_not_configured");
      if (!channel.telegramChatId) return failed("missing_config");
      return runHttp(
        `https://api.telegram.org/bot${telegramToken}/sendMessage`,
        incidentTelegramPayload(channel.telegramChatId, monitor, event, outcome, link, reminder),
      );
    }
    if (channel.type === "webhook") {
      if (!channel.webhookUrl) return failed("missing_config");
      const body = incidentWebhookPayload(monitor, event, outcome, reminder);
      return runHttp(
        channel.webhookUrl,
        body,
        webhookHeaders(body, channel.webhookSecret),
      );
    }
    if (channel.type === "discord") {
      if (!channel.discordWebhookUrl) return failed("missing_config");
      return runHttp(
        channel.discordWebhookUrl,
        incidentDiscordPayload(monitor, event, outcome, link, reminder),
      );
    }
    if (channel.type === "ntfy") {
      if (!channel.ntfyServerUrl || !channel.ntfyTopic) return failed("missing_config");
      const performance = outcome.kind === "performance";
      const down = isDownEvent(event);
      const title =
        event === "reminder"
          ? `Reminder${reminder ? ` ${reminder.number}/${reminder.max}` : ""}: ${monitor.name} is still ${performance ? "DEGRADED" : "DOWN"}`
          : performance
            ? down
              ? `${monitor.name} is DEGRADED`
              : `${monitor.name} is back to normal`
            : down
              ? `${monitor.name} is DOWN`
              : `${monitor.name} is back UP`;
      const headers = ntfyHeaders(
        {
          token: channel.ntfyToken,
          priority: channel.ntfyPriority,
          tags: channel.ntfyTags,
        },
        title,
        link,
      );
      return runText(
        ntfyTopicUrl(channel.ntfyServerUrl, channel.ntfyTopic),
        incidentNtfyMessage(monitor, event, outcome, link, reminder),
        headers,
      );
    }
    if (channel.type === "gotify") {
      if (!channel.gotifyServerUrl || !channel.gotifyAppToken) return failed("missing_config");
      return runHttp(
        gotifyMessageUrl(channel.gotifyServerUrl),
        incidentGotifyPayload(monitor, event, outcome, channel.gotifyPriority, link, reminder),
        { "X-Gotify-Key": channel.gotifyAppToken },
      );
    }
    if (channel.type === "teams") {
      if (!channel.teamsWebhookUrl) return failed("missing_config");
      return runHttp(
        channel.teamsWebhookUrl,
        incidentTeamsPayload(monitor, event, outcome, link, reminder),
      );
    }
    if (channel.type === "pagerduty") {
      if (!channel.pagerdutyRoutingKey) return failed("missing_config");
      return runHttp(
        PAGERDUTY_EVENTS_URL,
        incidentPagerDutyPayload(
          channel.pagerdutyRoutingKey,
          monitor,
          event,
          outcome,
          link,
          undefined,
          reminder,
        ),
      );
    }
    return sendEmail(
      mailer,
      channel,
      incidentEmailMessage(monitor, event, outcome.error, outcome.kind, reminder),
    );
  };
}
