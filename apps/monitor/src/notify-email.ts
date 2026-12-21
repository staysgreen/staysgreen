/**
 * SMTP e-mail notifications. Self-host friendly: when SMTP_HOST is not set,
 * e-mail is disabled and nothing is sent.
 *
 * Pure branded message builders live in @staysgreen/mailer (via
 * @staysgreen/notifications) so the API's test-send and manual delivery retry
 * produce identical messages; the incident builder is re-exported here for
 * existing imports/tests.
 */
import {
  classifySmtpError,
  createTransport as createSharedTransport,
  loadMailerConfig,
  type MailerConfig,
  type SendResult,
} from "@staysgreen/mailer";
import {
  incidentEmailMessage,
  sanitizeDeliveryError,
  type DeliveryAttemptReport,
  type IncidentEvent,
  type ReminderInfo,
} from "@staysgreen/notifications";

export { incidentEmailMessage };

export type EmailConfig = MailerConfig;

export function loadEmailConfig(env: Record<string, string | undefined>): EmailConfig | null {
  return loadMailerConfig(env);
}

export function createTransport(config: EmailConfig) {
  return createSharedTransport(config);
}

export interface EmailSendOptions {
  onResult?: (report: DeliveryAttemptReport) => void;
  /** Workspace context used for hard-bounce auto-suppression. */
  workspaceId?: string;
}

export interface EmailSenderOptions {
  /**
   * Called when the SMTP server clearly rejects the recipient permanently
   * (hard bounce). The worker uses this to add a workspace suppression row.
   */
  onHardBounce?: (workspaceId: string, to: string) => Promise<void> | void;
}

export type EmailSender = (
  to: string,
  monitor: { name: string; target: string; type: string },
  event: IncidentEvent,
  outcomeError: string | null,
  kind?: "availability" | "performance",
  options?: EmailSendOptions,
  reminder?: ReminderInfo | null,
) => Promise<boolean>;

function reportEmailResult(
  options: EmailSendOptions | undefined,
  report: DeliveryAttemptReport,
): void {
  try {
    options?.onResult?.(report);
  } catch {
    // observer failures must never turn a sent e-mail into a failure
  }
}

export function createEmailSender(
  config: EmailConfig,
  senderOptions: EmailSenderOptions = {},
): EmailSender {
  const transport = createTransport(config);
  return async (to, monitor, event, outcomeError, kind, options, reminder) => {
    const startedAt = Date.now();
    const { subject, text, html } = incidentEmailMessage(monitor, event, outcomeError, kind, reminder);
    try {
      await transport.sendMail({
        from: config.from,
        to,
        subject,
        text,
        ...(html ? { html } : {}),
      });
      reportEmailResult(options, {
        ok: true,
        httpStatus: null,
        error: null,
        attempts: 1,
        durationMs: Date.now() - startedAt,
      });
      return true;
    } catch (err) {
      const classified: SendResult = classifySmtpError(err);
      reportEmailResult(options, {
        ok: false,
        httpStatus: null,
        error:
          sanitizeDeliveryError(err instanceof Error ? err.message : String(err)) ??
          classified.error ??
          "delivery_failed",
        attempts: 1,
        durationMs: Date.now() - startedAt,
      });
      if (classified.hardBounce && options?.workspaceId && senderOptions.onHardBounce) {
        try {
          await senderOptions.onHardBounce(options.workspaceId, to);
        } catch {
          // auto-suppression is best-effort; delivery result is still false
        }
      }
      return false;
    }
  };
}
