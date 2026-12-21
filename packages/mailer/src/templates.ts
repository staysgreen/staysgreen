/**
 * Shared StaysGreen e-mail templates. Pure functions (no transport, no DB) so
 * every outgoing message — invites, digests, status-page subscriber confirm /
 * incident notices, monitor alerts and the dashboard test e-mail — uses the
 * same branded layout, plain-text alternative and HTML escaping rules.
 *
 * Inline styles only; no external images/fonts so the mail renders in dark
 * mode clients and keeps working on self-hosted instances without internet.
 */

export interface EmailContent {
  subject: string;
  text: string;
  html?: string;
  /** Optional extra MIME headers (e.g. List-Unsubscribe). */
  headers?: Record<string, string>;
}

export interface EmailMessage extends EmailContent {
  html: string;
}

/** Escape text for HTML and attribute contexts. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const FONT_STACK =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Brand tokens shared by every e-mail template. */
export const EMAIL_BRAND = {
  name: "StaysGreen",
  green: "#16a34a",
  greenDark: "#15803d",
  text: "#1f2937",
  muted: "#6b7280",
  border: "#e5e7eb",
  background: "#f3f4f6",
  card: "#ffffff",
  footerBackground: "#f9fafb",
} as const;

/** Header/footer wrapper around a message body (inline styles only). */
export function renderEmailLayout(input: {
  /** Hidden inbox preview text (optional). */
  preheader?: string;
  heading?: string;
  contentHtml: string;
  footerHtml?: string;
}): string {
  const preheader = input.preheader
    ? `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(input.preheader)}</div>`
    : "";
  const heading = input.heading
    ? `<h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;color:#111827;">${escapeHtml(input.heading)}</h1>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(EMAIL_BRAND.name)}</title>
</head>
<body style="margin:0;padding:0;background-color:${EMAIL_BRAND.background};color:${EMAIL_BRAND.text};">
  ${preheader}
  <div style="margin:0 auto;max-width:600px;padding:24px 12px;font-family:${FONT_STACK};">
    <div style="background-color:${EMAIL_BRAND.card};border:1px solid ${EMAIL_BRAND.border};border-radius:12px;overflow:hidden;">
      <div style="padding:18px 24px;border-bottom:1px solid ${EMAIL_BRAND.border};">
        <span style="font-size:17px;font-weight:700;letter-spacing:-0.2px;color:#111827;">Stays</span><span style="font-size:17px;font-weight:700;letter-spacing:-0.2px;color:${EMAIL_BRAND.green};">Green</span>
      </div>
      <div style="padding:24px;font-size:14px;line-height:1.6;color:${EMAIL_BRAND.text};">
        ${heading}
        ${input.contentHtml}
      </div>
      <div style="padding:14px 24px;background-color:${EMAIL_BRAND.footerBackground};border-top:1px solid ${EMAIL_BRAND.border};font-size:12px;line-height:1.5;color:${EMAIL_BRAND.muted};">
        ${input.footerHtml ?? "Sent by StaysGreen &middot; self-hosted uptime monitoring."}
      </div>
    </div>
  </div>
</body>
</html>`;
}

/** Inline-styled primary action button (href + label escaped). */
export function renderEmailButton(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;padding:10px 18px;background-color:${EMAIL_BRAND.green};color:#ffffff;border-radius:8px;text-decoration:none;font-weight:600;">${escapeHtml(label)}</a>`;
}

/** Link paragraph with muted helper text. */
function footerLink(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="color:${EMAIL_BRAND.greenDark};text-decoration:underline;">${escapeHtml(label)}</a>`;
}

/** RFC 8058 one-click unsubscribe headers for list-style subscriber mail. */
export function unsubscribeHeaders(
  unsubscribeUrl: string | null | undefined,
): Record<string, string> | undefined {
  if (!unsubscribeUrl) return undefined;
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/** The public status page URL, or null when STATUSPAGE_PUBLIC_URL is unset. */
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

// ---- workspace invite ----

/** Pure: the workspace-invite e-mail body (unit-tested). */
export function inviteEmailMessage(
  workspaceName: string,
  role: string,
  inviteUrl: string,
): EmailMessage {
  const subject = `You've been invited to "${workspaceName}" on StaysGreen`;
  const text =
    `You have been invited to join the workspace "${workspaceName}" as ${role}.\n\n` +
    `Accept this invitation:\n${inviteUrl}\n\n` +
    `The link is valid for 7 days and works only with the invited e-mail address.\n\n` +
    `— StaysGreen`;
  const contentHtml =
    `<p style="margin:0 0 12px 0;">You have been invited to join the workspace <strong>${escapeHtml(workspaceName)}</strong> as <strong>${escapeHtml(role)}</strong>.</p>` +
    `<p style="margin:0 0 18px 0;">${renderEmailButton(inviteUrl, "Accept invitation")}</p>` +
    `<p style="margin:0 0 12px 0;color:${EMAIL_BRAND.muted};font-size:13px;">Or open this link: <span style="word-break:break-all;">${escapeHtml(inviteUrl)}</span></p>` +
    `<p style="margin:0;color:${EMAIL_BRAND.muted};font-size:13px;">The link is valid for 7 days and works only with the invited e-mail address.</p>`;
  const html = renderEmailLayout({
    preheader: `Join ${workspaceName} on StaysGreen`,
    heading: "You're invited",
    contentHtml,
  });
  return { subject, text, html };
}

// ---- weekly uptime digest ----

export type DigestMonitorStatus = "up" | "degraded" | "down" | "pending";

export interface DigestMonitorRow {
  name: string;
  status: DigestMonitorStatus;
  /** Uptime % over the covered week; null when the monitor had no checks. */
  uptime7d: number | null;
}

export interface DigestIncidentRow {
  monitorName: string;
  message: string | null;
  startedAt: Date;
  resolvedAt: Date | null;
}

export interface DigestEmailInput {
  workspaceName: string;
  /** UTC midnight of the first day covered by the digest. */
  periodStart: Date;
  monitors: DigestMonitorRow[];
  incidents: DigestIncidentRow[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(d: Date): string {
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export function digestSubject(workspaceName: string, upCount: number, total: number): string {
  return `[StaysGreen] Weekly digest — ${workspaceName} (${upCount}/${total} up)`;
}

function formatUptime(uptime7d: number | null): string {
  return uptime7d === null ? "no data" : `${uptime7d.toFixed(1)}%`;
}

const DIGEST_DOT_COLORS: Record<DigestMonitorStatus, string> = {
  up: "#16a34a",
  degraded: "#d97706",
  down: "#dc2626",
  pending: "#d97706",
};

/** Pure: builds subject, plain text and branded inline-styled HTML for the digest. */
export function digestEmailMessage(input: DigestEmailInput): EmailMessage {
  const up = input.monitors.filter((m) => m.status === "up").length;
  const down = input.monitors.filter((m) => m.status === "down").length;
  const degraded = input.monitors.filter((m) => m.status === "degraded").length;
  const subject = digestSubject(input.workspaceName, up, input.monitors.length);
  const periodEnd = new Date(input.periodStart.getTime() + 7 * 86_400_000);
  const range = `${shortDate(input.periodStart)} – ${shortDate(new Date(periodEnd.getTime() - 1))}`;

  const summary =
    input.monitors.length === 0
      ? "No monitors in this workspace yet."
      : `${up} of ${input.monitors.length} monitors up` +
        (degraded > 0 ? `, ${degraded} degraded` : "") +
        (down > 0 ? `, ${down} down` : "") +
        `, ${input.incidents.length} incident${input.incidents.length === 1 ? "" : "s"} this week.`;

  const text =
    `Weekly uptime digest for "${input.workspaceName}" (${range})\n\n` +
    `${summary}\n\n` +
    (input.monitors.length > 0
      ? input.monitors
          .map(
            (m) =>
              `- ${m.name}: ${m.status.toUpperCase()} · uptime ${formatUptime(m.uptime7d)} (7d)`,
          )
          .join("\n") + "\n"
      : "") +
    (input.incidents.length > 0
      ? "\nIncidents opened this week:\n" +
        input.incidents
          .map(
            (i) =>
              `- ${i.monitorName}${i.message ? `: ${i.message}` : ""} (${shortDate(i.startedAt)}${
                i.resolvedAt ? ` – resolved ${shortDate(i.resolvedAt)}` : " – ongoing"
              })`,
          )
          .join("\n") + "\n"
      : "") +
    `\n— StaysGreen`;

  const monitorRows = input.monitors
    .map(
      (m, i) => `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid ${EMAIL_BRAND.border};font-size:14px;color:${EMAIL_BRAND.text};${i === 0 ? `border-top:1px solid ${EMAIL_BRAND.border};` : ""}">
            <span style="color:${DIGEST_DOT_COLORS[m.status]};font-size:14px;">&#9679;</span>
            <span style="font-weight:600;">${escapeHtml(m.name)}</span>
          </td>
          <td style="padding:8px 12px;border-bottom:1px solid ${EMAIL_BRAND.border};font-size:14px;color:#374151;text-transform:uppercase;letter-spacing:0.4px;${i === 0 ? `border-top:1px solid ${EMAIL_BRAND.border};` : ""}">
            ${escapeHtml(m.status)}
          </td>
          <td style="padding:8px 12px;border-bottom:1px solid ${EMAIL_BRAND.border};font-size:14px;color:#374151;text-align:right;${i === 0 ? `border-top:1px solid ${EMAIL_BRAND.border};` : ""}">
            ${escapeHtml(formatUptime(m.uptime7d))}
          </td>
        </tr>`,
    )
    .join("");

  const incidentRows = input.incidents
    .map(
      (i) => `
        <li style="margin:0 0 6px 0;color:#374151;font-size:13.5px;">
          <span style="font-weight:600;color:${EMAIL_BRAND.text};">${escapeHtml(i.monitorName)}</span>${
            i.message ? ` — ${escapeHtml(i.message)}` : ""
          }
          <span style="color:${EMAIL_BRAND.muted};">(${shortDate(i.startedAt)}${
            i.resolvedAt ? ` – resolved ${shortDate(i.resolvedAt)}` : " – ongoing"
          })</span>
        </li>`,
    )
    .join("");

  const contentHtml =
    `<p style="margin:0 0 16px 0;font-size:14px;color:#374151;">${escapeHtml(input.workspaceName)} &middot; ${escapeHtml(range)} (UTC)</p>` +
    `<p style="margin:0 0 16px 0;font-size:14px;color:${EMAIL_BRAND.text};">${escapeHtml(summary)}</p>` +
    (input.monitors.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background-color:#ffffff;border:1px solid ${EMAIL_BRAND.border};border-radius:8px;">
        <tr>
          <th align="left" style="padding:8px 12px;font-size:12px;color:${EMAIL_BRAND.muted};text-transform:uppercase;letter-spacing:0.6px;">Monitor</th>
          <th align="left" style="padding:8px 12px;font-size:12px;color:${EMAIL_BRAND.muted};text-transform:uppercase;letter-spacing:0.6px;">Status</th>
          <th align="right" style="padding:8px 12px;font-size:12px;color:${EMAIL_BRAND.muted};text-transform:uppercase;letter-spacing:0.6px;">Uptime 7d</th>
        </tr>${monitorRows}
      </table>`
      : "") +
    (input.incidents.length > 0
      ? `<h2 style="margin:20px 0 8px 0;font-size:15px;color:#111827;">Incidents opened this week</h2>
      <ul style="margin:0;padding-left:20px;">${incidentRows}</ul>`
      : "");

  const html = renderEmailLayout({
    preheader: summary,
    heading: "Weekly uptime digest",
    contentHtml,
  });

  return { subject, text, html };
}

// ---- monitor incident alert ----

export type IncidentEmailEvent = "opened" | "resolved" | "reminder";
export type IncidentEmailKind = "availability" | "performance";

export interface IncidentReminderInfo {
  number: number;
  max: number;
  intervalMinutes: number;
  escalated?: boolean;
}

/**
 * Pure: builds the monitor alert e-mail for availability/performance
 * incidents, recoveries and reminders (unit-tested). Returns branded HTML +
 * plain-text alternative; all user/error content is escaped in HTML.
 */
export function incidentEmailMessage(
  monitor: { name: string; target: string; type: string },
  event: IncidentEmailEvent,
  outcomeError: string | null,
  kind: IncidentEmailKind = "availability",
  reminder?: IncidentReminderInfo | null,
): EmailMessage {
  const performance = kind === "performance";
  const targetLine = `Target: ${monitor.target} (${monitor.type})`;
  let subject: string;
  let text: string;
  let state: string;
  let heading: string;
  let summaryLine: string;
  let errorLabel: string | null = null;
  let errorText: string | null = null;
  let badgeColor: string = EMAIL_BRAND.green;
  let badgeBg: string = "#fef3c7";
  let footerNote: string | null = null;

  if (event === "reminder") {
    const tag = reminder ? ` ${reminder.number}/${reminder.max}` : "";
    const label = reminder ? `Reminder ${reminder.number}/${reminder.max}` : "Reminder";
    const escalation = reminder?.escalated
      ? "\nThis alert has been escalated to the configured escalation channel."
      : "";
    state = "REMINDER";
    badgeColor = "#b45309";
    badgeBg = "#fef3c7";
    errorLabel = performance ? "Issue" : "Error";
    errorText = outcomeError ?? (performance ? "slow response" : "unknown");
    subject = performance
      ? `[REMINDER${tag}] ${monitor.name} is still degraded`
      : `[REMINDER${tag}] ${monitor.name} is still down`;
    text = performance
      ? `Your monitor "${monitor.name}" is STILL DEGRADED — the incident is open and unacknowledged.\n\n` +
        `${label}\n` +
        `${targetLine}\n` +
        `Issue: ${errorText}${escalation}\n\n` +
        `— StaysGreen`
      : `Your monitor "${monitor.name}" is STILL DOWN — the incident is open and unacknowledged.\n\n` +
        `${label}\n` +
        `${targetLine}\n` +
        `Error: ${errorText}${escalation}\n\n` +
        `— StaysGreen`;
    heading = performance ? `${monitor.name} is still degraded` : `${monitor.name} is still down`;
    summaryLine = performance
      ? `Your monitor is STILL DEGRADED — the incident is open and unacknowledged. ${label}.`
      : `Your monitor is STILL DOWN — the incident is open and unacknowledged. ${label}.`;
    footerNote = reminder?.escalated ? escalation.trim() : null;
  } else if (performance) {
    if (event === "opened") {
      state = "DEGRADED";
      badgeColor = "#92400e";
      badgeBg = "#fef3c7";
      subject = `[DEGRADED] ${monitor.name} is degraded`;
      errorLabel = "Issue";
      errorText = outcomeError ?? "slow response";
      summaryLine = "Your monitor is DEGRADED — responses are slower than the configured threshold.";
      text =
        `Your monitor "${monitor.name}" is DEGRADED — responses are slower than the configured threshold.\n\n` +
        `${targetLine}\n` +
        `Issue: ${errorText}\n\n` +
        `— StaysGreen`;
      heading = `${monitor.name} is degraded`;
    } else {
      state = "RECOVERED";
      subject = `[RECOVERED] ${monitor.name} is back to normal`;
      summaryLine = "Your monitor is back to normal.";
      text =
        `Your monitor "${monitor.name}" is back to normal.\n\n` +
        `${targetLine}\n` +
        `Response times are within the configured threshold — the performance incident has been resolved.\n\n` +
        `— StaysGreen`;
      heading = `${monitor.name} is back to normal`;
      footerNote = "Response times are within the configured threshold — the performance incident has been resolved.";
    }
  } else if (event === "opened") {
    state = "DOWN";
    badgeColor = "#dc2626";
    badgeBg = "#fee2e2";
    subject = `[DOWN] ${monitor.name} is down`;
    errorLabel = "Error";
    errorText = outcomeError ?? "unknown";
    summaryLine = "Your monitor is DOWN.";
    text =
      `Your monitor "${monitor.name}" is DOWN.\n\n` +
      `${targetLine}\n` +
      `Error: ${errorText}\n\n` +
      `— StaysGreen`;
    heading = `${monitor.name} is down`;
  } else {
    state = "UP";
    subject = `[UP] ${monitor.name} is back up`;
    summaryLine = "Your monitor is back UP.";
    text =
      `Your monitor "${monitor.name}" is back UP.\n\n` +
      `${targetLine}\n` +
      `Downtime is over — the incident has been resolved.\n\n` +
      `— StaysGreen`;
    heading = `${monitor.name} is back up`;
    footerNote = "Downtime is over — the incident has been resolved.";
  }

  const errorTone = performance
    ? "background-color:#fffbeb;border:1px solid #fde68a;color:#92400e;"
    : "background-color:#fef2f2;border:1px solid #fecaca;color:#991b1b;";
  const contentHtml =
    `<p style="margin:0 0 12px 0;"><span style="display:inline-block;padding:2px 10px;border-radius:999px;background-color:${badgeBg};color:${badgeColor};font-size:12px;font-weight:700;letter-spacing:0.4px;">${state}</span></p>` +
    `<p style="margin:0 0 12px 0;">${escapeHtml(summaryLine)}</p>` +
    `<p style="margin:0 0 8px 0;font-size:13px;color:#374151;">Target: <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${escapeHtml(monitor.target)}</span> (${escapeHtml(monitor.type)})</p>` +
    (errorLabel && errorText
      ? `<p style="margin:0;padding:10px 12px;border-radius:8px;${errorTone}font-size:13px;word-break:break-word;">${errorLabel}: ${escapeHtml(errorText)}</p>`
      : "") +
    (footerNote
      ? `<p style="margin:10px 0 0 0;color:${EMAIL_BRAND.muted};font-size:13px;">${escapeHtml(footerNote)}</p>`
      : "");

  const html = renderEmailLayout({
    preheader: subject,
    heading,
    contentHtml,
  });
  return { subject, text, html };
}

// ---- status page subscriber e-mails ----

/**
 * Double opt-in confirmation e-mail. Links are absolute; callers pass null
 * when STATUSPAGE_PUBLIC_URL is unset (sends are skipped upstream).
 */
export function subscribeEmailMessage(input: {
  pageName: string;
  pageUrl: string | null;
  confirmUrl: string | null;
  unsubscribeUrl: string | null;
}): EmailMessage {
  const subject = `Confirm your subscription to "${input.pageName}"`;
  const text =
    `You asked to receive updates from the "${input.pageName}" status page.\n\n` +
    (input.confirmUrl ? `Confirm your subscription:\n${input.confirmUrl}\n\n` : "") +
    `Didn't request this? Ignore this e-mail — nothing is sent until you confirm.\n` +
    (input.unsubscribeUrl ? `You can unsubscribe any time:\n${input.unsubscribeUrl}\n\n` : "") +
    `— StaysGreen`;
  const pageHtml = input.pageUrl
    ? `<a href="${escapeHtml(input.pageUrl)}" style="color:${EMAIL_BRAND.greenDark};text-decoration:underline;">${escapeHtml(input.pageName)}</a>`
    : escapeHtml(input.pageName);
  const contentHtml =
    `<p style="margin:0 0 14px 0;">You asked to receive updates from the status page <strong>${pageHtml}</strong>.</p>` +
    (input.confirmUrl
      ? `<p style="margin:0 0 18px 0;">${renderEmailButton(input.confirmUrl, "Confirm subscription")}</p>` +
        `<p style="margin:0 0 12px 0;color:${EMAIL_BRAND.muted};font-size:13px;">Or open this link: <span style="word-break:break-all;">${escapeHtml(input.confirmUrl)}</span></p>`
      : "") +
    `<p style="margin:0 0 10px 0;color:${EMAIL_BRAND.muted};font-size:13px;">Didn't request this? Ignore this e-mail — nothing is sent until you confirm.</p>` +
    (input.unsubscribeUrl
      ? `<p style="margin:0;color:${EMAIL_BRAND.muted};font-size:13px;">You can ${footerLink(input.unsubscribeUrl, "unsubscribe")} any time.</p>`
      : "");
  const html = renderEmailLayout({
    preheader: `Confirm your subscription to ${input.pageName}`,
    heading: "Confirm your subscription",
    contentHtml,
  });
  return { subject, text, html, headers: unsubscribeHeaders(input.unsubscribeUrl) };
}

/**
 * Incident-notify e-mail for public status-page subscribers (sent on incident
 * open/resolve to CONFIRMED subscribers). Includes List-Unsubscribe headers
 * plus a visible per-subscription unsubscribe link.
 */
export function subscriberIncidentEmailMessage(input: {
  pageName: string;
  pageUrl: string | null;
  monitorName: string;
  event: "opened" | "resolved";
  error: string | null;
  unsubscribeUrl: string | null;
  kind?: "availability" | "performance";
}): EmailMessage {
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
    `\n— StaysGreen`;

  const badgeColor = performance
    ? opened
      ? "#92400e"
      : EMAIL_BRAND.greenDark
    : opened
      ? "#a52a1d"
      : EMAIL_BRAND.greenDark;
  const badgeBg = opened ? (performance ? "#fef3c7" : "#fdeaea") : "#dcfce7";
  const errorTone = performance
    ? "background-color:#fffbeb;border:1px solid #fde68a;color:#92400e;"
    : "background-color:#fef2f2;border:1px solid #fecaca;color:#991b1b;";
  const contentHtml =
    `<p style="margin:0 0 12px 0;"><span style="display:inline-block;padding:2px 10px;border-radius:999px;background-color:${badgeBg};color:${badgeColor};font-size:12px;font-weight:700;">${state}</span></p>` +
    `<p style="margin:0 0 12px 0;"><strong>${escapeHtml(input.monitorName)}</strong> on the <strong>${escapeHtml(input.pageName)}</strong> status page ${headline}.</p>` +
    (opened && input.error
      ? `<p style="margin:0 0 12px 0;padding:10px 12px;border-radius:8px;${errorTone}font-size:13px;word-break:break-word;">${errorLabel}: ${escapeHtml(input.error)}</p>`
      : "") +
    (input.pageUrl
      ? `<p style="margin:0 0 14px 0;">${renderEmailButton(input.pageUrl, "View live status")}</p>`
      : "") +
    (input.unsubscribeUrl
      ? `<p style="margin:0;color:${EMAIL_BRAND.muted};font-size:13px;">${footerLink(input.unsubscribeUrl, "Unsubscribe")} from these updates.</p>`
      : "");
  const html = renderEmailLayout({
    preheader: `${input.monitorName} is ${headline} on ${input.pageName}`,
    contentHtml,
  });
  return { subject, text, html, headers: unsubscribeHeaders(input.unsubscribeUrl) };
}

// ---- account security e-mails ----

/**
 * Password-reset e-mail. `resetUrl` points at the dashboard reset page and
 * carries the single-use token; the caller builds the absolute URL.
 */
export function passwordResetEmailMessage(
  resetUrl: string,
  expiresMinutes = 60,
): EmailMessage {
  const subject = "Reset your StaysGreen password";
  const text =
    `We received a request to reset your StaysGreen password.\n\n` +
    `Choose a new password:\n${resetUrl}\n\n` +
    `The link is valid for ${expiresMinutes} minutes and can only be used once.\n` +
    `If you did not request a password reset, you can safely ignore this e-mail — your password has not been changed.\n\n` +
    `— StaysGreen`;
  const contentHtml =
    `<p style="margin:0 0 14px 0;">We received a request to reset your StaysGreen password.</p>` +
    `<p style="margin:0 0 18px 0;">${renderEmailButton(resetUrl, "Reset password")}</p>` +
    `<p style="margin:0 0 12px 0;color:${EMAIL_BRAND.muted};font-size:13px;">Or open this link: <span style="word-break:break-all;">${escapeHtml(resetUrl)}</span></p>` +
    `<p style="margin:0;color:${EMAIL_BRAND.muted};font-size:13px;">The link is valid for ${expiresMinutes} minutes and can only be used once. If you did not request a password reset, ignore this e-mail — your password has not been changed.</p>`;
  const html = renderEmailLayout({
    preheader: "Reset your StaysGreen password",
    heading: "Reset your password",
    contentHtml,
  });
  return { subject, text, html };
}

/**
 * E-mail-verification e-mail. `verifyUrl` points at the dashboard verify page
 * and carries the single-use token; the caller builds the absolute URL.
 */
export function emailVerificationEmailMessage(
  verifyUrl: string,
  expiresHours = 24,
): EmailMessage {
  const subject = "Verify your e-mail address";
  const text =
    `Please confirm your e-mail address for your StaysGreen account.\n\n` +
    `Verify your e-mail:\n${verifyUrl}\n\n` +
    `The link is valid for ${expiresHours} hours and can only be used once.\n` +
    `If you did not create an account, you can safely ignore this e-mail.\n\n` +
    `— StaysGreen`;
  const contentHtml =
    `<p style="margin:0 0 14px 0;">Please confirm your e-mail address for your StaysGreen account.</p>` +
    `<p style="margin:0 0 18px 0;">${renderEmailButton(verifyUrl, "Verify e-mail")}</p>` +
    `<p style="margin:0 0 12px 0;color:${EMAIL_BRAND.muted};font-size:13px;">Or open this link: <span style="word-break:break-all;">${escapeHtml(verifyUrl)}</span></p>` +
    `<p style="margin:0;color:${EMAIL_BRAND.muted};font-size:13px;">The link is valid for ${expiresHours} hours and can only be used once. If you did not create an account, ignore this e-mail.</p>`;
  const html = renderEmailLayout({
    preheader: "Verify your e-mail address",
    heading: "Verify your e-mail",
    contentHtml,
  });
  return { subject, text, html };
}

// ---- dashboard test e-mail ----

/** Pure: the notification-channel test e-mail message. */
export function channelTestEmailMessage(channelName: string): EmailMessage {
  const subject = `Test notification — ${channelName}`;
  const text =
    `This is a test notification from StaysGreen via the "${channelName}" channel.\n\n` +
    `If you can read this, the e-mail notification channel is working.\n\n` +
    `— StaysGreen`;
  const contentHtml =
    `<p style="margin:0 0 12px 0;">This is a test notification from StaysGreen via the <strong>${escapeHtml(channelName)}</strong> channel.</p>` +
    `<p style="margin:0;color:${EMAIL_BRAND.muted};font-size:13px;">If you can read this, the e-mail notification channel is working.</p>`;
  const html = renderEmailLayout({
    preheader: `Test notification — ${channelName}`,
    heading: "Channel test",
    contentHtml,
  });
  return { subject, text, html };
}

/** Pure: the dashboard "Send test e-mail" message. */
export function testEmailMessage(input: {
  recipientEmail: string;
  workspaceName?: string | null;
}): EmailMessage {
  const subject = "StaysGreen test e-mail";
  const scope = input.workspaceName ? ` for workspace "${input.workspaceName}"` : "";
  const text =
    `This is a test e-mail from StaysGreen${scope}.\n\n` +
    `If you can read this, SMTP is configured and delivery to ${input.recipientEmail} works.\n` +
    `No monitors, incidents or subscribers were affected.\n\n` +
    `— StaysGreen`;
  const contentHtml =
    `<p style="margin:0 0 12px 0;">This is a test e-mail from StaysGreen${escapeHtml(scope)}.</p>` +
    `<p style="margin:0 0 12px 0;">If you can read this, SMTP is configured and delivery to <strong>${escapeHtml(input.recipientEmail)}</strong> works.</p>` +
    `<p style="margin:0;color:${EMAIL_BRAND.muted};font-size:13px;">No monitors, incidents or subscribers were affected.</p>`;
  const html = renderEmailLayout({
    preheader: "StaysGreen test e-mail",
    heading: "SMTP test",
    contentHtml,
  });
  return { subject, text, html };
}
