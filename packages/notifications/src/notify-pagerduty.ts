/**
 * PagerDuty notifications via the Events API v2:
 *   POST https://events.pagerduty.com/v2/enqueue with `{ routing_key,
 *   event_action: "trigger" | "resolve", dedup_key, payload, links? }`.
 *
 * Lifecycle mapping: incident open / degraded / reminder → `trigger`;
 * recovery → `resolve`. `dedup_key` is derived from the monitor id
 * (`staysgreen-monitor-<monitorId>`), so the trigger and its later resolve
 * collapse onto the same PagerDuty incident (one open incident per monitor).
 */
import {
  deliverWithRetry,
  type DeliveryOptions,
  type IncidentEvent,
  type MonitorInfo,
  type NotifyOutcome,
  type ReminderInfo,
} from "./notify";

export type { DeliveryOptions };

export const PAGERDUTY_EVENTS_URL = "https://events.pagerduty.com/v2/enqueue";

/** Events accepted by the PagerDuty formatter (degraded/reminder future-proofing). */
export type PagerDutyIncidentEvent = IncidentEvent | "degraded" | "reminder";

export interface PagerDutyConfig {
  routingKey: string;
}

/** Stable dedup key: one PagerDuty incident per monitor. */
export function pagerDutyDedupKey(monitor: Pick<MonitorInfo, "id">): string {
  return `staysgreen-monitor-${monitor.id}`;
}

/** Maps lifecycle events to PagerDuty Events API v2 actions. */
export function pagerDutyEventAction(event: PagerDutyIncidentEvent): "trigger" | "resolve" {
  return event === "resolved" ? "resolve" : "trigger";
}

/** Pure: Events API v2 payload for an incident trigger/resolve. */
export function incidentPagerDutyPayload(
  routingKey: string,
  monitor: MonitorInfo,
  event: PagerDutyIncidentEvent,
  outcome: NotifyOutcome,
  link?: string,
  timestamp: string = new Date().toISOString(),
  reminder?: ReminderInfo | null,
): Record<string, unknown> {
  const action = pagerDutyEventAction(event);
  const down = action === "trigger";
  const performance = outcome.kind === "performance" || event === "degraded";
  const summary =
    event === "reminder"
      ? `Reminder${reminder ? ` ${reminder.number}/${reminder.max}` : ""}: ${monitor.name} incident is still open`
      : performance
        ? down
          ? `${monitor.name} is DEGRADED`
          : `${monitor.name} is back to normal`
        : down
          ? `${monitor.name} is DOWN`
          : `${monitor.name} is back UP`;
  const payload: Record<string, unknown> = {
    routing_key: routingKey,
    event_action: action,
    dedup_key: pagerDutyDedupKey(monitor),
    payload: {
      summary,
      source: monitor.target || monitor.id,
      severity: down ? (performance ? "warning" : "critical") : "info",
      timestamp,
      component: monitor.type,
      group: "staysgreen",
      class: monitor.type,
      custom_details: {
        monitorId: monitor.id,
        monitorName: monitor.name,
        target: monitor.target,
        monitorType: monitor.type,
        event,
        kind: outcome.kind ?? "availability",
        error: outcome.error,
        responseTimeMs: outcome.responseTimeMs,
        ...(reminder
          ? {
              reminder: {
                number: reminder.number,
                max: reminder.max,
                intervalMinutes: reminder.intervalMinutes,
                escalated: reminder.escalated === true,
              },
            }
          : {}),
      },
    },
  };
  if (link) {
    payload.links = [{ href: link, text: "Open monitor" }];
  }
  return payload;
}

/** Pure: Events API v2 payload for the API test-send action (info severity). */
export function testPagerDutyPayload(
  routingKey: string,
  channelName: string,
  timestamp: string = new Date().toISOString(),
): Record<string, unknown> {
  return {
    routing_key: routingKey,
    event_action: "trigger",
    dedup_key: "staysgreen-test-channel",
    payload: {
      summary: `Test notification from StaysGreen - channel "${channelName}" is working.`,
      source: "staysgreen",
      severity: "info",
      timestamp,
      component: "notification-channel",
      group: "staysgreen",
      class: "test",
      custom_details: { event: "test", channel: channelName },
    },
  };
}

/** Sends one PagerDuty notification (bounded retry included). */
export async function notifyPagerDuty(
  config: PagerDutyConfig,
  monitor: MonitorInfo,
  event: PagerDutyIncidentEvent,
  outcome: NotifyOutcome,
  options: DeliveryOptions = {},
  link?: string,
  reminder?: ReminderInfo | null,
): Promise<boolean> {
  return deliverWithRetry(
    PAGERDUTY_EVENTS_URL,
    incidentPagerDutyPayload(config.routingKey, monitor, event, outcome, link, undefined, reminder),
    options,
  );
}

/** Sends the API test-send notification through a configured PagerDuty routing key. */
export async function sendPagerDutyTest(
  config: PagerDutyConfig,
  channelName: string,
  options: DeliveryOptions = {},
): Promise<boolean> {
  return deliverWithRetry(
    PAGERDUTY_EVENTS_URL,
    testPagerDutyPayload(config.routingKey, channelName),
    options,
  );
}
