/**
 * Microsoft Teams notifications via incoming webhooks / Power Automate
 * "When a Teams webhook request is received" workflows. Sends an Adaptive
 * Card wrapped in the `{ type: "message", attachments: [...] }` envelope
 * accepted by Teams webhook endpoints.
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

export const TEAMS_ADAPTIVE_CARD_SCHEMA = "http://adaptivecards.io/schemas/adaptive-card.json";
export const TEAMS_ADAPTIVE_CARD_CONTENT_TYPE = "application/vnd.microsoft.card.adaptive";

/** Pure: builds the Teams webhook envelope around an Adaptive Card body. */
export function teamsAdaptiveCardPayload(
  title: string,
  facts: Array<{ title: string; value: string }>,
  link?: string,
): Record<string, unknown> {
  const card: Record<string, unknown> = {
    $schema: TEAMS_ADAPTIVE_CARD_SCHEMA,
    type: "AdaptiveCard",
    version: "1.4",
    body: [
      { type: "TextBlock", size: "Medium", weight: "Bolder", text: title, wrap: true },
      { type: "FactSet", facts: facts.map((fact) => ({ title: fact.title, value: fact.value, wrap: true })) },
    ],
  };
  if (link) {
    card.actions = [{ type: "Action.OpenUrl", title: "Open monitor", url: link }];
  }
  return {
    type: "message",
    attachments: [
      {
        contentType: TEAMS_ADAPTIVE_CARD_CONTENT_TYPE,
        contentUrl: null,
        content: card,
      },
    ],
  };
}

/** Pure: Adaptive Card payload for an incident open/recovery. */
export function incidentTeamsPayload(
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
  const facts = [
    { title: "Status", value: performance ? (down ? "Degraded" : "Recovered") : down ? "Down" : "Recovered" },
    { title: "Target", value: `${monitor.target} (${monitor.type})` },
  ];
  if (down) {
    facts.push({ title: performance ? "Issue" : "Error", value: outcome.error ?? "unknown" });
  }
  if (!down || performance) {
    facts.push({
      title: "Response time",
      value: outcome.responseTimeMs !== null ? `${outcome.responseTimeMs} ms` : "–",
    });
  }
  if (reminder) {
    facts.push({ title: "Reminder", value: reminderSummary(reminder) });
  }
  return teamsAdaptiveCardPayload(title, facts, link);
}

/** Pure: Adaptive Card payload for the API test-send action. */
export function testTeamsPayload(channelName: string): Record<string, unknown> {
  return teamsAdaptiveCardPayload(`✅ StaysGreen test`, [
    { title: "Channel", value: channelName },
    { title: "Message", value: `Test notification from monitoring - channel "${channelName}" is working.` },
  ]);
}

/** Sends one Microsoft Teams notification (bounded retry included). */
export async function notifyTeams(
  webhookUrl: string,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  options: DeliveryOptions = {},
  link?: string,
  reminder?: ReminderInfo | null,
): Promise<boolean> {
  return deliverWithRetry(
    webhookUrl,
    incidentTeamsPayload(monitor, event, outcome, link, reminder),
    options,
  );
}

/** Sends the API test-send notification through a configured Teams webhook. */
export async function sendTeamsTest(
  webhookUrl: string,
  channelName: string,
  options: DeliveryOptions = {},
): Promise<boolean> {
  return deliverWithRetry(webhookUrl, testTeamsPayload(channelName), options);
}
