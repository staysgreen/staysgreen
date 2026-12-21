/**
 * Gotify notifications via the Gotify REST API:
 *   POST {server}/message with `X-Gotify-Key: <app token>` and JSON
 *   `{ title, message, priority?, extras? }`.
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

export interface GotifyConfig {
  serverUrl: string;
  appToken: string;
  priority?: number | null;
}

/** Builds the message endpoint: `{server}/message` (trailing slash tolerant). */
export function gotifyMessageUrl(serverUrl: string): string {
  return `${serverUrl.trim().replace(/\/+$/, "")}/message`;
}

/** Pure: Gotify message payload for an incident open/recovery. */
export function incidentGotifyPayload(
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  priority?: number | null,
  link?: string,
  reminder?: ReminderInfo | null,
): Record<string, unknown> {
  const down = isDownEvent(event);
  const performance = outcome.kind === "performance";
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
  const lines = [`Target: ${monitor.target} (${monitor.type})`];
  if (down) {
    lines.push(`${performance ? "Issue" : "Error"}: ${outcome.error ?? "unknown"}`);
  }
  if (!down || performance) {
    lines.push(`Response time: ${outcome.responseTimeMs !== null ? `${outcome.responseTimeMs} ms` : "-"}`);
  }
  if (reminder) lines.push(reminderSummary(reminder));
  if (link) lines.push(link);
  const payload: Record<string, unknown> = {
    title,
    message: lines.join("\n"),
  };
  if (typeof priority === "number") payload.priority = priority;
  if (link) {
    payload.extras = { "client::notification": { click: { url: link } } };
  }
  return payload;
}

/** Pure: Gotify message payload for the API test-send action. */
export function testGotifyPayload(
  channelName: string,
  priority?: number | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    title: `StaysGreen test - ${channelName}`,
    message: `Test notification from monitoring - channel "${channelName}" is working.`,
  };
  if (typeof priority === "number") payload.priority = priority;
  return payload;
}

/** Sends one Gotify incident notification (bounded retry included). */
export async function notifyGotify(
  config: GotifyConfig,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  options: DeliveryOptions = {},
  link?: string,
  reminder?: ReminderInfo | null,
): Promise<boolean> {
  const headers = { ...(options.headers ?? {}), "X-Gotify-Key": config.appToken };
  return deliverWithRetry(
    gotifyMessageUrl(config.serverUrl),
    incidentGotifyPayload(monitor, event, outcome, config.priority, link, reminder),
    { ...options, headers },
  );
}

/** Sends the API test-send notification through a configured Gotify channel. */
export async function sendGotifyTest(
  config: GotifyConfig,
  channelName: string,
  options: DeliveryOptions = {},
): Promise<boolean> {
  const headers = { ...(options.headers ?? {}), "X-Gotify-Key": config.appToken };
  return deliverWithRetry(
    gotifyMessageUrl(config.serverUrl),
    testGotifyPayload(channelName, config.priority),
    { ...options, headers },
  );
}
