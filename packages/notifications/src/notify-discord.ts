/**
 * Discord notifications via incoming webhooks. Discord's webhook payload
 * format differs from Slack's: it uses top-level `content` (plain message)
 * and/or `embeds` (rich cards) — NOT Slack's `attachments`/`blocks`, which
 * Discord silently ignores. Colors are integers (Discord has no hex strings).
 */
import { deliverWithRetry, type DeliveryOptions, type IncidentEvent, type MonitorInfo, type NotifyOutcome } from "./notify";

export type { DeliveryOptions };

/** Discord embed colors are plain integers (0xRRGGBB). */
export const DISCORD_DOWN_COLOR = 0xdc2626;
export const DISCORD_UP_COLOR = 0x16a34a;
export const DISCORD_DEGRADED_COLOR = 0xd97706;

/** Pure: builds the Discord webhook payload ({ content } + embeds, unit-tested). */
export function incidentDiscordPayload(
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  link?: string,
): Record<string, unknown> {
  const down = event === "opened";
  const performance = outcome.kind === "performance";
  const title = performance
    ? down
      ? `🟡 ${monitor.name} is DEGRADED`
      : `🟢 ${monitor.name} is back to normal`
    : down
      ? `🔴 ${monitor.name} is DOWN`
      : `🟢 ${monitor.name} is back UP`;
  const color = performance
    ? down
      ? DISCORD_DEGRADED_COLOR
      : DISCORD_UP_COLOR
    : down
      ? DISCORD_DOWN_COLOR
      : DISCORD_UP_COLOR;

  const fields: Array<{ name: string; value: string; inline: boolean }> = [
    { name: "Target", value: `${monitor.target} (${monitor.type})`, inline: false },
  ];
  if (down) {
    fields.push({ name: performance ? "Issue" : "Error", value: outcome.error ?? "unknown", inline: false });
  }
  if (!down || performance) {
    fields.push({
      name: "Response time",
      value: outcome.responseTimeMs !== null ? `${outcome.responseTimeMs} ms` : "–",
      inline: true,
    });
  }

  const embed: Record<string, unknown> = { title, color, fields };
  if (link) {
    embed.url = link;
  }

  return {
    // Discord shows the embed card; a short content line keeps it readable
    // in compact view and notification previews.
    content: title,
    embeds: [embed],
  };
}

/** Pure: minimal test-send payload for a Discord channel. */
export function testDiscordPayload(channelName: string): Record<string, unknown> {
  return { content: `✅ Test notification from monitoring — channel "${channelName}" is working.` };
}

/** Sends one Discord incident notification (one delayed retry on failure). */
export async function notifyDiscord(
  webhookUrl: string,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  options: DeliveryOptions = {},
  link?: string,
): Promise<boolean> {
  return deliverWithRetry(webhookUrl, incidentDiscordPayload(monitor, event, outcome, link), options);
}
