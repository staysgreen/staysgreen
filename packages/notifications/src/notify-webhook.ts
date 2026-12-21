/**
 * Generic webhook channel: a plain JSON POST of the incident payload
 * (`{ event, monitor, outcome }`).
 *
 * Optional HMAC signing: when the channel has a `webhook_secret`, every
 * attempt carries `X-Monitoring-Signature: sha256=<hex>` — an HMAC-SHA256
 * over the raw request body (the UTF-8 JSON.stringify of the payload) keyed
 * with the secret. Receivers verify by recomputing HMAC-SHA256(body, secret)
 * and comparing with `crypto.timingSafeEqual`. The signature is recomputed
 * per attempt but is identical every time (the body does not change).
 */
import { createHmac } from "node:crypto";
import {
  deliverWithRetry,
  type DeliveryOptions,
  type IncidentEvent,
  type MonitorInfo,
  type NotifyOutcome,
  type ReminderInfo,
} from "./notify";

export type { DeliveryOptions };

export const SIGNATURE_HEADER = "x-monitoring-signature";

/** Pure: builds the incident JSON payload. */
export function incidentWebhookPayload(
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  reminder?: ReminderInfo | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    event:
      event === "opened"
        ? "incident.opened"
        : event === "reminder"
          ? "incident.reminder"
          : "incident.resolved",
    monitor,
    outcome,
  };
  if (reminder) {
    payload.reminder = {
      number: reminder.number,
      max: reminder.max,
      intervalMinutes: reminder.intervalMinutes,
      escalated: reminder.escalated === true,
    };
  }
  return payload;
}

/**
 * Pure: `sha256=<hex>` HMAC-SHA256 over the JSON.stringify of the payload,
 * keyed with the channel secret. Unit-tested against a known vector.
 */
export function webhookSignatureHeader(payload: Record<string, unknown>, secret: string): string {
  const digest = createHmac("sha256", secret).update(JSON.stringify(payload)).digest("hex");
  return `sha256=${digest}`;
}

/** Pure: minimal test-send payload for a generic webhook channel. */
export function testWebhookPayload(channelName: string): Record<string, unknown> {
  return {
    event: "test",
    channel: { name: channelName },
    message: `✅ Test notification from monitoring — channel "${channelName}" is working.`,
  };
}

/**
 * Sends one generic-webhook notification (one delayed retry on failure).
 * With a secret, signs every attempt with the X-Monitoring-Signature header.
 */
export async function notifyWebhookChannel(
  webhookUrl: string,
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
  options: DeliveryOptions & { secret?: string | null; reminder?: ReminderInfo | null } = {},
): Promise<boolean> {
  const { secret, reminder, ...delivery } = options;
  const payload = incidentWebhookPayload(monitor, event, outcome, reminder);
  if (secret) {
    delivery.headers = { ...delivery.headers, [SIGNATURE_HEADER]: webhookSignatureHeader(payload, secret) };
  }
  return deliverWithRetry(webhookUrl, payload, delivery);
}
