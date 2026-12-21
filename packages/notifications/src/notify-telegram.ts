/**
 * Telegram notifications via the Bot API. Self-host friendly: the bot token
 * is a single secret, so it lives in the environment (TELEGRAM_BOT_TOKEN),
 * not per monitor — when it is unset the feature is off (mirrors
 * SMTP_HOST unset = e-mail disabled). Per-monitor state is just the chat id.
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

/** TELEGRAM_BOT_TOKEN, or null when the feature is off. */
export function loadTelegramToken(env: Record<string, string | undefined>): string | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  return token ? token : null;
}

/** Escapes text for Telegram HTML parse mode. */
export function escapeTelegramHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Pure: builds the sendMessage `text` (HTML parse mode, unit-tested). */
export function incidentTelegramMessage(
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  link?: string,
  reminder?: ReminderInfo | null,
): string {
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
  const lines = [
    `<b>${escapeTelegramHtml(title)}</b>`,
    `Target: <code>${escapeTelegramHtml(monitor.target)}</code> (${monitor.type})`,
  ];
  if (down) {
    lines.push(`${performance ? "Issue" : "Error"}: ${escapeTelegramHtml(outcome.error ?? "unknown")}`);
  }
  if (!down || performance) {
    lines.push(`Response time: ${outcome.responseTimeMs !== null ? `${outcome.responseTimeMs} ms` : "–"}`);
  }
  if (reminder) lines.push(escapeTelegramHtml(reminderSummary(reminder)));
  if (link) lines.push(link);
  return lines.join("\n");
}

/** Pure: minimal test-send payload for a Telegram channel. */
export function testTelegramPayload(chatId: string, channelName: string): Record<string, unknown> {
  return {
    chat_id: chatId,
    text: `✅ Test notification from monitoring — channel "${channelName}" is working.`,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
}

/** Pure: incident sendMessage payload for a Telegram chat. */
export function incidentTelegramPayload(
  chatId: string,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  link?: string,
  reminder?: ReminderInfo | null,
): Record<string, unknown> {
  return {
    chat_id: chatId,
    text: incidentTelegramMessage(monitor, event, outcome, link, reminder),
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
}

/** Sends one Telegram incident notification (one delayed retry on failure). */
export async function notifyTelegram(
  token: string,
  chatId: string,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  options: DeliveryOptions = {},
  link?: string,
  reminder?: ReminderInfo | null,
): Promise<boolean> {
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const payload = incidentTelegramPayload(chatId, monitor, event, outcome, link, reminder);
  return deliverWithRetry(url, payload, options);
}

/** Bound Telegram sender (token resolved once from the environment). */
export type TelegramSender = (
  chatId: string,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  link?: string,
  options?: DeliveryOptions,
  reminder?: ReminderInfo | null,
) => Promise<boolean>;

export function createTelegramSender(token: string): TelegramSender {
  return (chatId, monitor, event, outcome, link, options = {}, reminder) =>
    notifyTelegram(token, chatId, monitor, event, outcome, options, link, reminder);
}
