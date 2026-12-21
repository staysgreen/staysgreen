/**
 * ntfy notifications. Talks to a self-hostable ntfy server: a plain-text POST
 * to `{server}/{topic}` with ntfy's documented headers:
 *   - `Title` (RFC 2047 encoded if non-ASCII)
 *   - `Priority` (1 min … 5 max, when configured)
 *   - `Tags` (comma-separated tags/emoji shortcodes, when configured)
 *   - `Authorization: Bearer <token>` (optional access token)
 *   - `Click` (dashboard link)
 */
import {
  deliverTextWithRetry,
  isDownEvent,
  reminderSummary,
  type DeliveryOptions,
  type IncidentEvent,
  type MonitorInfo,
  type NotifyOutcome,
  type ReminderInfo,
} from "./notify";

export type { DeliveryOptions };

export interface NtfyConfig {
  serverUrl: string;
  topic: string;
  token?: string | null;
  priority?: number | null;
  tags?: string | null;
}

/** Builds the publish URL: `{server}/{topic}` without duplicate slashes. */
export function ntfyTopicUrl(serverUrl: string, topic: string): string {
  return `${serverUrl.trim().replace(/\/+$/, "")}/${encodeURIComponent(topic.trim())}`;
}

/**
 * Makes a string safe for an HTTP header value. Strips CR/LF (header
 * injection) and RFC 2047 base64-encodes non-ASCII text (ntfy supports it,
 * while undici/fetch rejects non-Latin-1 header values).
 */
export function encodeNtfyHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

/** Splits/normalizes the stored comma-separated tags string. */
export function parseNtfyTags(tags?: string | null): string[] {
  if (!tags) return [];
  return [...new Set(tags.split(",").map((tag) => tag.trim()).filter(Boolean))];
}

/** Pure: the ntfy message body for an incident open/recovery. */
export function incidentNtfyMessage(
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  link?: string,
  reminder?: ReminderInfo | null,
): string {
  const down = isDownEvent(event);
  const performance = outcome.kind === "performance";
  const headline =
    event === "reminder"
      ? `Reminder${reminder ? ` ${reminder.number}/${reminder.max}` : ""}: ${monitor.name} is still ${performance ? "DEGRADED" : "DOWN"}`
      : performance
        ? down
          ? `${monitor.name} is DEGRADED`
          : `${monitor.name} is back to normal`
        : down
          ? `${monitor.name} is DOWN`
          : `${monitor.name} is back UP`;
  const lines = [headline, `Target: ${monitor.target} (${monitor.type})`];
  if (down) {
    lines.push(`${performance ? "Issue" : "Error"}: ${outcome.error ?? "unknown"}`);
  }
  if (!down || performance) {
    lines.push(`Response time: ${outcome.responseTimeMs !== null ? `${outcome.responseTimeMs} ms` : "-"}`);
  }
  if (reminder) lines.push(reminderSummary(reminder));
  if (link) lines.push(link);
  return lines.join("\n");
}

/** Pure: notice body for the API "send test" action. */
export function testNtfyMessage(channelName: string): string {
  return `Test notification from monitoring - channel "${channelName}" is working.`;
}

/** Headers sent with every ntfy publish (auth/priority/tags/click included when set). */
export function ntfyHeaders(
  config: Pick<NtfyConfig, "token" | "priority" | "tags">,
  title: string,
  link?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "text/plain; charset=utf-8",
    Title: encodeNtfyHeader(title),
  };
  if (config.token) headers.Authorization = `Bearer ${config.token}`;
  if (typeof config.priority === "number") headers.Priority = String(config.priority);
  const tags = parseNtfyTags(config.tags);
  if (tags.length > 0) headers.Tags = tags.map(encodeNtfyHeader).join(",");
  if (link) headers.Click = encodeNtfyHeader(link);
  return headers;
}

/** Sends one ntfy incident notification (bounded retry included). */
export async function notifyNtfy(
  config: NtfyConfig,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  options: DeliveryOptions = {},
  link?: string,
  reminder?: ReminderInfo | null,
): Promise<boolean> {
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
  const headers = { ...(options.headers ?? {}), ...ntfyHeaders(config, title, link) };
  return deliverTextWithRetry(
    ntfyTopicUrl(config.serverUrl, config.topic),
    incidentNtfyMessage(monitor, event, outcome, link, reminder),
    { ...options, headers },
  );
}

/** Sends the API test-send notification through a configured ntfy channel. */
export async function sendNtfyTest(
  config: NtfyConfig,
  channelName: string,
  options: DeliveryOptions = {},
): Promise<boolean> {
  const headers = { ...(options.headers ?? {}), ...ntfyHeaders(config, `StaysGreen test - ${channelName}`) };
  return deliverTextWithRetry(
    ntfyTopicUrl(config.serverUrl, config.topic),
    testNtfyMessage(channelName),
    { ...options, headers },
  );
}
