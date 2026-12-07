/**
 * Generic webhook channel: a plain JSON POST of the incident payload — the
 * exact same shape the legacy per-monitor `webhookUrl` flat field has always
 * sent (`{ event, monitor, outcome }`), so a receiver built for one works for
 * the other.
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
} from "./notify";

export type { DeliveryOptions };

export const SIGNATURE_HEADER = "x-monitoring-signature";

/** Pure: builds the incident JSON payload (same shape as the legacy flat webhook). */
export function incidentWebhookPayload(
  monitor: MonitorInfo,
  event: IncidentEvent,
  outcome: NotifyOutcome,
): Record<string, unknown> {
  return {
    event: event === "opened" ? "incident.opened" : "incident.resolved",
    monitor,
    outcome,
  };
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
  options: DeliveryOptions & { secret?: string | null } = {},
): Promise<boolean> {
  const payload = incidentWebhookPayload(monitor, event, outcome);
  const { secret, ...delivery } = options;
  if (secret) {
    delivery.headers = { ...delivery.headers, [SIGNATURE_HEADER]: webhookSignatureHeader(payload, secret) };
  }
  return deliverWithRetry(webhookUrl, payload, delivery);
}
