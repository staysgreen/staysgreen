/**
 * Shared SMTP mailer. Self-host friendly: when SMTP_HOST is not configured,
 * loadMailerConfig returns null and callers treat e-mail as disabled.
 */
import { createTransport as createNodemailerTransport, type Transporter } from "nodemailer";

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
    from: env.SMTP_FROM ?? `monitoring <no-reply@${host}>`,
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

export interface Mailer {
  /** Sends `text`; `html` is optional rich formatting (inline styles only). */
  send(to: string, subject: string, text: string, html?: string): Promise<boolean>;
}

export function createMailer(config: MailerConfig): Mailer {
  const transport = createTransport(config);
  return {
    async send(to, subject, text, html) {
      try {
        await transport.sendMail({ from: config.from, to, subject, text, html });
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** Pure: the workspace-invite e-mail body (unit-tested). */
export function inviteEmailMessage(
  workspaceName: string,
  role: string,
  inviteUrl: string,
): { subject: string; text: string } {
  return {
    subject: `You've been invited to "${workspaceName}" on monitoring`,
    text:
      `You have been invited to join the workspace "${workspaceName}" as ${role}.\n\n` +
      `Accept this invitation:\n${inviteUrl}\n\n` +
      `The link is valid for 7 days and works only with the invited e-mail address.\n\n` +
      `— monitoring`,
  };
}

/**
 * Password-reset e-mail. `resetUrl` points at the dashboard reset page and
 * carries the single-use token; the caller builds the absolute URL.
 */
export function passwordResetEmailMessage(
  resetUrl: string,
  expiresMinutes = 60,
): { subject: string; text: string; html: string } {
  const subject = "Reset your StaysGreen password";
  const text =
    `We received a request to reset your StaysGreen password.\n\n` +
    `Choose a new password:\n${resetUrl}\n\n` +
    `The link is valid for ${expiresMinutes} minutes and can only be used once.\n` +
    `If you did not request a password reset, you can safely ignore this e-mail — your password has not been changed.\n\n` +
    `— StaysGreen`;
  const html =
    `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.6;color:#1a2233">` +
    `<p>We received a request to reset your StaysGreen password.</p>` +
    `<p><a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:10px 18px;background:#1db584;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Reset password</a></p>` +
    `<p style="color:#5b6473">The link is valid for ${expiresMinutes} minutes and can only be used once. If you did not request a password reset, ignore this e-mail — your password has not been changed.</p>` +
    `</div>`;
  return { subject, text, html };
}

/**
 * E-mail-verification e-mail. `verifyUrl` points at the dashboard verify page
 * and carries the single-use token; the caller builds the absolute URL.
 */
export function emailVerificationEmailMessage(
  verifyUrl: string,
  expiresHours = 24,
): { subject: string; text: string; html: string } {
  const subject = "Verify your e-mail address";
  const text =
    `Please confirm your e-mail address for your StaysGreen account.\n\n` +
    `Verify your e-mail:\n${verifyUrl}\n\n` +
    `The link is valid for ${expiresHours} hours and can only be used once.\n` +
    `If you did not create an account, you can safely ignore this e-mail.\n\n` +
    `— StaysGreen`;
  const html =
    `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.6;color:#1a2233">` +
    `<p>Please confirm your e-mail address for your StaysGreen account.</p>` +
    `<p><a href="${escapeHtml(verifyUrl)}" style="display:inline-block;padding:10px 18px;background:#1db584;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Verify e-mail</a></p>` +
    `<p style="color:#5b6473">The link is valid for ${expiresHours} hours and can only be used once. If you did not create an account, ignore this e-mail.</p>` +
    `</div>`;
  return { subject, text, html };
}

/** Escapes text for inline-styled HTML e-mail bodies. */
function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * The public status page URL, or null when STATUSPAGE_PUBLIC_URL is not
 * configured. E-mail links must be absolute; without a public base URL they
 * are skipped entirely (same pattern as the RSS feed builder in apps/api).
 */
export function publicPageUrl(publicUrlBase: string | null, slug: string): string | null {
  const base = publicUrlBase?.replace(/\/+$/, "");
  return base ? `${base}/${encodeURIComponent(slug)}` : null;
}

/** Confirm / unsubscribe link for a subscription token, or null (see publicPageUrl). */
export function subscriptionUrl(
  publicUrlBase: string | null,
  token: string,
  path: "confirm" | "unsubscribe",
): string | null {
  const base = publicUrlBase?.replace(/\/+$/, "");
  return base ? `${base}/${path}/${encodeURIComponent(token)}` : null;
}

/**
 * Incident-notify e-mail for public status-page subscribers (sent by the
 * monitor worker on incident open/resolve to CONFIRMED subscribers). Pure —
 * callers inject the transport. The unsubscribe link is per-subscription.
 */
export function subscriberIncidentEmailMessage(input: {
  pageName: string;
  pageUrl: string | null;
  monitorName: string;
  event: "opened" | "resolved";
  error: string | null;
  unsubscribeUrl: string | null;
  kind?: "availability" | "performance";
}): { subject: string; text: string; html: string } {
  const opened = input.event === "opened";
  const performance = input.kind === "performance";
  const state = performance ? (opened ? "DEGRADED" : "RECOVERED") : opened ? "DOWN" : "UP";
  const headline = performance
    ? opened
      ? "is experiencing degraded performance"
      : "is back to normal"
    : opened
      ? "is down"
      : "is back up";
  const subject = `[${state}] ${input.monitorName} — ${input.pageName} status page`;
  const errorLabel = performance ? "Issue" : "Error";
  const errorLine = opened && input.error ? `\n${errorLabel}: ${input.error}\n` : "";
  const text =
    `${input.monitorName} on the "${input.pageName}" status page ${headline}.\n` +
    errorLine +
    (input.pageUrl ? `View live status: ${input.pageUrl}\n` : "") +
    (input.unsubscribeUrl ? `Unsubscribe: ${input.unsubscribeUrl}\n` : "") +
    `\n— monitoring`;
  const html =
    `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.6;color:#1a2233">` +
    `<p><strong>${escapeHtml(input.monitorName)}</strong> on the <strong>${escapeHtml(input.pageName)}</strong> status page ${headline}.</p>` +
    (opened && input.error
      ? `<p style="color:${performance ? "#92400e" : "#a52a1d"}">${errorLabel}: ${escapeHtml(input.error)}</p>`
      : "") +
    (input.pageUrl ? `<p><a href="${escapeHtml(input.pageUrl)}">View live status</a></p>` : "") +
    (input.unsubscribeUrl
      ? `<p style="color:#5b6473"><a href="${escapeHtml(input.unsubscribeUrl)}">Unsubscribe</a> from these updates.</p>`
      : "") +
    `</div>`;
  return { subject, text, html };
}
