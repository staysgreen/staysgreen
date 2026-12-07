/**
 * Public "Subscribe to updates" helpers — pure, unit-testable. The subscribe
 * endpoint is authless, so it is protected by a tiny in-memory rate limiter
 * (per instance). Route handlers live in app.ts; repos carry the drizzle.
 *
 * The incident-notify message builder + public link builders are shared with
 * the monitor worker via @staysgreen/mailer (re-exported below); the
 * double-opt-in confirmation message and the API-side limiter live here.
 */
export {
  publicPageUrl,
  subscriberIncidentEmailMessage,
  subscriptionUrl,
} from "@staysgreen/mailer";
import type { Mailer } from "@staysgreen/mailer";

/**
 * Builds the double-opt-in confirmation e-mail. Pure (no transport) —
 * callers inject the Mailer. Links are absolute; they require
 * STATUSPAGE_PUBLIC_URL to be configured (same base the RSS feed uses).
 */
export function subscribeEmailMessage(input: {
  pageName: string;
  pageUrl: string | null;
  confirmUrl: string | null;
  unsubscribeUrl: string | null;
}): { subject: string; text: string; html: string } {
  const escapedPage = escapeHtml(input.pageName);
  const pageLine = input.pageUrl ? `<a href="${escapeHtml(input.pageUrl)}">${escapedPage}</a>` : escapedPage;
  const text =
    `You asked to receive updates from the "${input.pageName}" status page.\n\n` +
    (input.confirmUrl ? `Confirm your subscription:\n${input.confirmUrl}\n\n` : "") +
    `Didn't request this? Ignore this e-mail — nothing is sent until you confirm.\n` +
    (input.unsubscribeUrl ? `You can unsubscribe any time:\n${input.unsubscribeUrl}\n\n` : "") +
    `— monitoring`;
  const html =
    `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.6;color:#1a2233">` +
    `<p>You asked to receive updates from the status page <strong>${pageLine}</strong>.</p>` +
    (input.confirmUrl
      ? `<p><a href="${escapeHtml(input.confirmUrl)}" style="display:inline-block;padding:10px 18px;background:#1db584;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Confirm subscription</a></p>`
      : "") +
    `<p style="color:#5b6473">Didn't request this? Ignore this e-mail — nothing is sent until you confirm.</p>` +
    (input.unsubscribeUrl
      ? `<p style="color:#5b6473">You can <a href="${escapeHtml(input.unsubscribeUrl)}">unsubscribe</a> any time.</p>`
      : "") +
    `</div>`;
  return { subject: `Confirm your subscription to "${input.pageName}"`, text, html };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Sends the double-opt-in confirmation via the optional mailer. With SMTP
 * unconfigured (mailer null) this is a no-op returning false — the
 * subscription itself is still accepted, self-host deployments without SMTP
 * simply have no outbound e-mail (warned once at bootstrap).
 */
export async function sendSubscriptionConfirmation(
  mailer: Mailer | null,
  to: string,
  message: { subject: string; text: string; html: string },
): Promise<boolean> {
  if (!mailer) return false;
  return mailer.send(to, message.subject, message.text, message.html);
}

export interface RateLimiter {
  /** True when the request is allowed under the limit. */
  allow(key: string): boolean;
}

/**
 * Tiny in-memory sliding-window limiter for the authless subscribe endpoint
 * (default: 10 requests / minute per IP). Bounded by construction: the IP
 * table is capped at MAX_IPS with oldest-first eviction, so a spoofed-XFF
 * flood cannot grow memory without limit.
 *
 * This protects ONE API instance only. Multi-instance deployments should
 * also enforce limits at the ingress proxy (nginx/Traefik/Cloudflare).
 */
export function createRateLimiter(options?: { limit?: number; windowMs?: number; maxIps?: number }): RateLimiter {
  const limit = options?.limit ?? 10;
  const windowMs = options?.windowMs ?? 60_000;
  const maxIps = options?.maxIps ?? 10_000;
  const hits = new Map<string, number[]>();

  return {
    allow(key) {
      const now = Date.now();
      const windowStart = now - windowMs;
      let stamps = hits.get(key);
      if (stamps) {
        stamps = stamps.filter((t) => t > windowStart);
      }
      if (!stamps || stamps.length === 0) stamps = [];
      stamps.push(now);
      if (stamps.length > limit) {
        hits.set(key, stamps.slice(-limit)); // keep newest, deny
        return false;
      }
      hits.set(key, stamps);
      if (hits.size > maxIps) {
        // Map preserves insertion order: drop the oldest keys first.
        for (const oldest of hits.keys()) {
          hits.delete(oldest);
          if (hits.size <= maxIps) break;
        }
      }
      return true;
    },
  };
}
