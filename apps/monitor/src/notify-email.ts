/**
 * SMTP e-mail notifications. Self-host friendly: when SMTP_HOST is not set,
 * e-mail is disabled and nothing is sent.
 *
 * Pure message builders live in @staysgreen/notifications so the API's
 * test-send and manual delivery retry produce identical messages; the
 * incident builder is re-exported here for existing imports/tests.
 */
import { createTransport as createNodemailerTransport, type Transporter } from "nodemailer";
import {
  incidentEmailMessage,
  sanitizeDeliveryError,
  type DeliveryAttemptReport,
  type IncidentEvent,
  type ReminderInfo,
} from "@staysgreen/notifications";

export { incidentEmailMessage };

export interface EmailConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export function loadEmailConfig(env: Record<string, string | undefined>): EmailConfig | null {
  const host = env.SMTP_HOST;
  if (!host) return null;
  const port = Number(env.SMTP_PORT ?? "587") || 587;
  return {
    host,
    port,
    secure: env.SMTP_SECURE === "true" || port === 465,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.SMTP_FROM ?? `monitoring <no-reply@${host}>`,
  };
}

export function createTransport(config: EmailConfig): Transporter {
  return createNodemailerTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
  });
}

export interface EmailSendOptions {
  onResult?: (report: DeliveryAttemptReport) => void;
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

export function createEmailSender(config: EmailConfig): EmailSender {
  const transport = createTransport(config);
  return async (to, monitor, event, outcomeError, kind, options, reminder) => {
    const startedAt = Date.now();
    const { subject, text } = incidentEmailMessage(monitor, event, outcomeError, kind, reminder);
    try {
      await transport.sendMail({ from: config.from, to, subject, text });
      reportEmailResult(options, {
        ok: true,
        httpStatus: null,
        error: null,
        attempts: 1,
        durationMs: Date.now() - startedAt,
      });
      return true;
    } catch (err) {
      reportEmailResult(options, {
        ok: false,
        httpStatus: null,
        error:
          sanitizeDeliveryError(err instanceof Error ? err.message : String(err)) ??
          "delivery_failed",
        attempts: 1,
        durationMs: Date.now() - startedAt,
      });
      return false;
    }
  };
}
