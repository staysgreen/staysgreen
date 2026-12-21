/**
 * Notification-channel secret handling for REST responses, MCP internal calls
 * and audit safety.
 *
 * Secrets (webhook URLs, tokens, signing secrets, PagerDuty routing keys) are
 * capability credentials: anyone holding one can post messages to the
 * destination. REST responses therefore replace saved secret values with a
 * `[redacted]` sentinel. Clients (the dashboard) leave those fields blank on
 * edit and omit them from PATCH unless the user types a new value, so stored
 * secrets are preserved without ever being sent back to the browser.
 *
 * The MCP server calls the REST app in-process. Its `secrets:read` scope keeps
 * the existing convention: the runtime signs a short-lived internal header
 * that lets the channel routes return raw values, then the MCP output layer
 * redacts them again unless the token actually has `secrets:read`.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { NotificationChannel } from "@staysgreen/db";

/** Sentinel returned instead of saved secret values. */
export const REDACTED_CHANNEL_SECRET = "[redacted]";

/** Header carrying the short-lived in-process secrets-read capability. */
export const INTERNAL_SECRETS_HEADER = "x-staysgreen-internal-secrets";

/**
 * Fields treated as secrets on notification channels. Keep in sync with
 * MCP `SECRET_KEYS` (apps/api/src/mcp/server.ts) and audit redaction patterns.
 */
export const CHANNEL_SECRET_FIELDS = [
  "slackWebhookUrl",
  "webhookUrl",
  "webhookSecret",
  "discordWebhookUrl",
  "ntfyToken",
  "gotifyAppToken",
  "teamsWebhookUrl",
  "pagerdutyRoutingKey",
] as const;

export type ChannelSecretField = (typeof CHANNEL_SECRET_FIELDS)[number];

/** Returns a copy of `channel` with non-null secret fields replaced by the sentinel. */
export function redactChannelSecrets(channel: NotificationChannel): NotificationChannel {
  const out: NotificationChannel = { ...channel };
  for (const field of CHANNEL_SECRET_FIELDS) {
    if (out[field] !== null && out[field] !== undefined) {
      out[field] = REDACTED_CHANNEL_SECRET;
    }
  }
  return out;
}

/** True when a PATCH value is the redaction sentinel (treat as "keep existing"). */
export function isRedactedChannelValue(value: unknown): boolean {
  return value === REDACTED_CHANNEL_SECRET;
}

/** Signs the internal header value: `v1.<expiryEpochSeconds>.<hmacHex>`. */
export function signInternalSecretsHeader(
  jwtSecret: string,
  nowMs: number = Date.now(),
  ttlSeconds = 30,
): string {
  const exp = Math.floor(nowMs / 1000) + ttlSeconds;
  const mac = createHmac("sha256", jwtSecret).update(`staysgreen-internal-secrets:${exp}`).digest("hex");
  return `v1.${exp}.${mac}`;
}

/** Verifies a signed internal header (short TTL, timing-safe compare). */
export function verifyInternalSecretsHeader(
  jwtSecret: string,
  value: string | undefined | null,
  nowMs: number = Date.now(),
): boolean {
  if (!value) return false;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Math.floor(nowMs / 1000)) return false;
  // Reject absurdly far-future timestamps as well (forged/replayed tokens).
  if (exp > Math.floor(nowMs / 1000) + 300) return false;
  const expected = createHmac("sha256", jwtSecret)
    .update(`staysgreen-internal-secrets:${exp}`)
    .digest("hex");
  const given = parts[2]!;
  if (given.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(given, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}
