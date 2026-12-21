/**
 * Slack notifications via incoming webhooks. The webhook URL is per-monitor
 * (created in Slack's "Incoming Webhooks" app config) — no secret lives in
 * this repo; failure of Slack delivery never breaks the check loop.
 */
import {
  deliverWithRetry,
  isDownEvent,
  reminderSummary,
  type DeliveryOptions,
  type IncidentEvent,
  type MonitorInfo,
  type NotifyOutcome,
  type ReminderInfo,
} from "./notify";

export type { DeliveryOptions };

/** Escapes Slack mrkdwn special characters in user-provided text. */
export function escapeSlackMrkdwn(text: string): string {
  return text.replace(/([_*[\]()~`>#+=|{}])/g, "\\$1");
}

/** Pure: builds the Slack incoming-webhook payload (unit-tested). */
export function incidentSlackPayload(
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  link?: string,
  reminder?: ReminderInfo | null,
): Record<string, unknown> {
  const down = isDownEvent(event);
  const performance = outcome.kind === "performance";
  const title =
    event === "reminder"
      ? `⏰ Reminder${reminder ? ` ${reminder.number}/${reminder.max}` : ""}: ${monitor.name} is still ${performance ? "DEGRADED" : "DOWN"}`
      : performance
        ? down
          ? `🟡 ${monitor.name} is DEGRADED`
          : `🟢 ${monitor.name} is back to normal`
        : down
          ? `🔴 ${monitor.name} is DOWN`
          : `🟢 ${monitor.name} is back UP`;
  const color = performance ? (down ? "#d97706" : "#16a34a") : down ? "#dc2626" : "#16a34a";

  const fields: Array<{ type: string; text: string }> = [
    { type: "mrkdwn", text: `*Monitor*\n${escapeSlackMrkdwn(monitor.name)}` },
    { type: "mrkdwn", text: `*Target*\n${escapeSlackMrkdwn(monitor.target)} (${monitor.type})` },
  ];
  if (down) {
    fields.push({
      type: "mrkdwn",
      text: `*${performance ? "Issue" : "Error"}*\n${escapeSlackMrkdwn(outcome.error ?? "unknown")}`,
    });
  }
  if (!down || performance) {
    fields.push({
      type: "mrkdwn",
      text: `*Response time*\n${outcome.responseTimeMs !== null ? `${outcome.responseTimeMs} ms` : "–"}`,
    });
  }
  if (reminder) {
    fields.push({ type: "mrkdwn", text: `*Reminder*\n${escapeSlackMrkdwn(reminderSummary(reminder))}` });
  }

  const blocks: Array<Record<string, unknown>> = [
    { type: "section", text: { type: "mrkdwn", text: escapeSlackMrkdwn(title) } },
    { type: "section", fields },
  ];
  if (link) {
    blocks.push({
      type: "actions",
      elements: [{ type: "button", style: "primary", text: { type: "plain_text", text: "Open monitor" }, url: link }],
    });
  }

  return {
    text: title,
    attachments: [{ color, blocks }],
  };
}

/** Pure: minimal test-send payload for a Slack channel. */
export function testSlackPayload(channelName: string): Record<string, unknown> {
  return {
    text: `✅ Test notification from monitoring — channel "${channelName}" is working.`,
  };
}

/** Sends one Slack incident notification (one delayed retry on failure). */
export async function notifySlack(
  webhookUrl: string,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  options: DeliveryOptions = {},
  link?: string,
  reminder?: ReminderInfo | null,
): Promise<boolean> {
  return deliverWithRetry(webhookUrl, incidentSlackPayload(monitor, event, outcome, link, reminder), options);
}
