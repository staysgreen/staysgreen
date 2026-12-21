/**
 * Shared SMTP mailer. Self-host friendly: when SMTP_HOST is not configured,
 * loadMailerConfig returns null and callers treat e-mail as disabled.
 */
import { createTransport as createNodemailerTransport, type Transporter } from "nodemailer";
import { escapeHtml, unsubscribeHeaders, type EmailContent, type EmailMessage } from "./templates";

export * from "./templates";

export interface MailerConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export function loadMailerConfig(env: Record<string, string | undefined>): MailerConfig | null {
  const host = env.SMTP_HOST;
  if (!host) return null;
  const port = Number(env.SMTP_PORT ?? "587") || 587;
  return {
    host,
    port,
    secure: env.SMTP_SECURE === "true" || port === 465,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.SMTP_FROM ?? `StaysGreen <no-reply@${host}>`,
  };
}

export function createTransport(config: MailerConfig): Transporter {
  return createNodemailerTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
  });
}

export type MailFailureCode =
  | "hard_bounce"
  | "soft_bounce"
  | "auth_failed"
  | "connection_failed"
  | "delivery_failed";

export interface SendResult {
  ok: boolean;
  /** Machine-readable failure category — never contains SMTP credentials. */
  error?: MailFailureCode;
  /** True only for a clear synchronous permanent recipient rejection. */
  hardBounce?: boolean;
}

export interface Mailer {
  /** Sends `text`; `html` is optional rich formatting (inline styles only). */
  send(
    to: string,
    subject: string,
    text: string,
    html?: string,
    options?: { headers?: Record<string, string> },
  ): Promise<boolean>;
  /**
   * Newer detailed variant implemented by createMailer; fakes may omit it.
   * Carries headers and classifies SMTP failures (hard bounce etc.).
   */
  sendDetailed?(to: string, message: EmailContent): Promise<SendResult>;
}

const HARD_BOUNCE_PATTERN =
  /\b5\.1\.(?:1|2|3|10|11)\b|user unknown|no such user|unknown user|mailbox (?:unavailable|not found|disabled|does not exist)|does not exist|recipient address rejected|recipient rejected|invalid recipient|unknown recipient|address not found|no such address|user not found|account (?:has been )?(?:disabled|closed)|recipient.*not found|undeliverable/i;

function errorFields(err: unknown): { code: string; responseCode: number | null; text: string } {
  if (!err || typeof err !== "object") {
    return { code: "", responseCode: null, text: typeof err === "string" ? err : "" };
  }
  const e = err as {
    code?: unknown;
    responseCode?: unknown;
    response?: unknown;
    message?: unknown;
    rejected?: unknown;
    rejectedErrors?: unknown;
  };
  const parts: string[] = [];
  if (typeof e.response === "string") parts.push(e.response);
  if (typeof e.message === "string") parts.push(e.message);
  if (Array.isArray(e.rejected)) parts.push(e.rejected.map(String).join(" "));
  if (Array.isArray(e.rejectedErrors)) {
    for (const nested of e.rejectedErrors) {
      if (nested && typeof nested === "object") {
        const n = nested as { response?: unknown; message?: unknown };
        if (typeof n.response === "string") parts.push(n.response);
        if (typeof n.message === "string") parts.push(n.message);
      }
    }
  }
  return {
    code: typeof e.code === "string" ? e.code.toUpperCase() : "",
    responseCode:
      typeof e.responseCode === "number"
        ? e.responseCode
        : typeof e.responseCode === "string" && /^\d+$/.test(e.responseCode)
          ? Number(e.responseCode)
          : null,
    text: parts.join(" "),
  };
}

/**
 * Classify an SMTP send failure without leaking raw responses. Hard bounce is
 * intentionally conservative: only clear permanent recipient rejections
 * (enhanced 5.1.x codes or explicit "user unknown / mailbox unavailable"
 * wording) are flagged for automatic suppression — auth/connection/relay
 * errors never suppress a recipient.
 */
export function classifySmtpError(err: unknown): SendResult {
  const { code, responseCode, text } = errorFields(err);
  if (code === "EAUTH" || /authentication failed|invalid login|auth/i.test(text) && responseCode === 535) {
    return { ok: false, error: "auth_failed" };
  }
  if (
    ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EDNS"].includes(code) ||
    /connect etimedout|connection (?:refused|timeout|closed)|getaddrinfo/i.test(text)
  ) {
    return { ok: false, error: "connection_failed" };
  }
  const recipientRejected =
    HARD_BOUNCE_PATTERN.test(text) &&
    (code === "EENVELOPE" ||
      responseCode === null ||
      (responseCode >= 500 && responseCode < 600) ||
      /\b5\.1\.\d+\b/.test(text));
  if (recipientRejected) {
    return { ok: false, error: "hard_bounce", hardBounce: true };
  }
  if (responseCode !== null && responseCode >= 500 && responseCode < 600) {
    return { ok: false, error: "delivery_failed" };
  }
  if (responseCode !== null && responseCode >= 400 && responseCode < 500) {
    return { ok: false, error: "soft_bounce" };
  }
  return { ok: false, error: "delivery_failed" };
}

export function createMailer(config: MailerConfig): Mailer {
  const transport = createTransport(config);

  async function deliver(to: string, message: EmailContent): Promise<SendResult> {
    try {
      await transport.sendMail({
        from: config.from,
        to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.headers ? { headers: message.headers } : {}),
      });
      return { ok: true };
    } catch (err) {
      return classifySmtpError(err);
    }
  }

  return {
    async send(to, subject, text, html, options) {
      const result = await deliver(to, {
        subject,
        text,
        ...(html ? { html } : {}),
        ...(options?.headers ? { headers: options.headers } : {}),
      });
      return result.ok;
    },
    sendDetailed(to, message) {
      return deliver(to, message);
    },
  };
}

/**
 * Sends an EmailMessage through a Mailer (fake or real) and returns a
 * classified result. Fakes that only implement `send` still work; detailed
 * bounce classification is available when the real mailer is used.
 */
export async function sendEmail(
  mailer: Mailer,
  to: string,
  message: EmailContent,
): Promise<SendResult> {
  if (mailer.sendDetailed) {
    return mailer.sendDetailed(to, message);
  }
  const options = message.headers ? { headers: message.headers } : undefined;
  let ok: boolean;
  if (message.html !== undefined) {
    if (options) ok = await mailer.send(to, message.subject, message.text, message.html, options);
    else ok = await mailer.send(to, message.subject, message.text, message.html);
  } else {
    if (options) ok = await mailer.send(to, message.subject, message.text, undefined, options);
    else ok = await mailer.send(to, message.subject, message.text);
  }
  return ok ? { ok: true } : { ok: false, error: "delivery_failed" };
}

/** Convenience alias for the plain-text body of an EmailMessage. */
export type { EmailContent, EmailMessage };


/**
 * Maintenance-notify e-mail for public status-page subscribers (sent by the
 * monitor worker once when a maintenance occurrence starts and once when it
 * completes, to CONFIRMED subscribers of opted-in pages). Pure — callers
 * inject the transport. The unsubscribe link is per-subscription.
 */
export function subscriberMaintenanceEmailMessage(input: {
  pageName: string;
  pageUrl: string | null;
  windowName: string;
  event: "started" | "completed";
  startsAt: string;
  endsAt: string;
  unsubscribeUrl: string | null;
}): EmailMessage {
  const started = input.event === "started";
  const subject = started
    ? `[Maintenance] ${input.windowName} — ${input.pageName} status page`
    : `[Maintenance complete] ${input.windowName} — ${input.pageName} status page`;
  const headline = started
    ? `Maintenance has started for "${input.windowName}"`
    : `Maintenance "${input.windowName}" has completed`;
  const state = started ? "in progress" : "completed";
  const text =
    `${headline} on the "${input.pageName}" status page.\n` +
    `Status: ${state}\n` +
    `Window: ${input.startsAt} → ${input.endsAt}\n` +
    (input.pageUrl ? `View live status: ${input.pageUrl}\n` : "") +
    (input.unsubscribeUrl ? `Unsubscribe: ${input.unsubscribeUrl}\n` : "") +
    `\n— monitoring`;
  const html =
    `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.6;color:#1a2233">` +
    `<p><strong>${escapeHtml(headline)}</strong> on the <strong>${escapeHtml(input.pageName)}</strong> status page.</p>` +
    `<p>Status: ${escapeHtml(state)}<br>Window: ${escapeHtml(input.startsAt)} → ${escapeHtml(input.endsAt)}</p>` +
    (input.pageUrl ? `<p><a href="${escapeHtml(input.pageUrl)}">View live status</a></p>` : "") +
    (input.unsubscribeUrl
      ? `<p style="color:#5b6473"><a href="${escapeHtml(input.unsubscribeUrl)}">Unsubscribe</a> from these updates.</p>`
      : "") +
    `</div>`;
  return { subject, text, html, headers: unsubscribeHeaders(input.unsubscribeUrl) };
}
