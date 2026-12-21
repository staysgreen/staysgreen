/**
 * SMTP e-mail notifications. Self-host friendly: when SMTP_HOST is not set,
 * e-mail is disabled and nothing is sent.
 */
import { createTransport as createNodemailerTransport, type Transporter } from "nodemailer";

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

/** Pure: builds the incident notification message (unit-tested). */
export function incidentEmailMessage(
  monitor: { name: string; target: string; type: string },
  event: "opened" | "resolved",
  outcomeError: string | null,
  kind: "availability" | "performance" = "availability",
): { subject: string; text: string } {
  if (kind === "performance") {
    if (event === "opened") {
      return {
        subject: `[DEGRADED] ${monitor.name} is degraded`,
        text:
          `Your monitor "${monitor.name}" is DEGRADED — responses are slower than the configured threshold.\n\n` +
          `Target: ${monitor.target} (${monitor.type})\n` +
          `Issue: ${outcomeError ?? "slow response"}\n\n` +
          `— monitoring`,
      };
    }
    return {
      subject: `[RECOVERED] ${monitor.name} is back to normal`,
      text:
        `Your monitor "${monitor.name}" is back to normal.\n\n` +
        `Target: ${monitor.target} (${monitor.type})\n` +
        `Response times are within the configured threshold — the performance incident has been resolved.\n\n` +
        `— monitoring`,
    };
  }
  if (event === "opened") {
    return {
      subject: `[DOWN] ${monitor.name} is down`,
      text:
        `Your monitor "${monitor.name}" is DOWN.\n\n` +
        `Target: ${monitor.target} (${monitor.type})\n` +
        `Error: ${outcomeError ?? "unknown"}\n\n` +
        `— monitoring`,
    };
  }
  return {
    subject: `[UP] ${monitor.name} is back up`,
    text:
      `Your monitor "${monitor.name}" is back UP.\n\n` +
      `Target: ${monitor.target} (${monitor.type})\n` +
      `Downtime is over — the incident has been resolved.\n\n` +
      `— monitoring`,
  };
}

export type EmailSender = (
  to: string,
  monitor: { name: string; target: string; type: string },
  event: "opened" | "resolved",
  outcomeError: string | null,
  kind?: "availability" | "performance",
) => Promise<boolean>;

export function createEmailSender(config: EmailConfig): EmailSender {
  const transport = createTransport(config);
  return async (to, monitor, event, outcomeError, kind) => {
    const { subject, text } = incidentEmailMessage(monitor, event, outcomeError, kind);
    try {
      await transport.sendMail({ from: config.from, to, subject, text });
      return true;
    } catch {
      return false;
    }
  };
}
