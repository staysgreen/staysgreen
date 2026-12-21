/**
 * Public "Subscribe to updates" helpers — pure, unit-testable. Route handlers
 * live in app.ts; shared rate limiting lives in ./rate-limit.ts and repos
 * carry the drizzle.
 *
 * The message builders + public link builders are shared with the monitor
 * worker via @staysgreen/mailer (re-exported below for existing imports).
 */
export {
  publicPageUrl,
  subscribeEmailMessage,
  subscriberIncidentEmailMessage,
  subscriptionUrl,
  unsubscribeHeaders,
} from "@staysgreen/mailer";
import { sendEmail, type EmailContent, type Mailer } from "@staysgreen/mailer";

/**
 * Sends the double-opt-in confirmation via the optional mailer. With SMTP
 * unconfigured (mailer null) this is a no-op returning false — the
 * subscription itself is still accepted, self-host deployments without SMTP
 * simply have no outbound e-mail (warned once at bootstrap).
 */
export async function sendSubscriptionConfirmation(
  mailer: Mailer | null,
  to: string,
  message: EmailContent,
  onHardBounce?: () => Promise<void>,
): Promise<boolean> {
  if (!mailer) return false;
  const result = await sendEmail(mailer, to, message);
  if (result.hardBounce && onHardBounce) {
    await onHardBounce().catch(() => undefined);
  }
  return result.ok;
}
