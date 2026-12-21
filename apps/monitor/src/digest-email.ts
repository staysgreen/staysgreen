/**
 * Weekly uptime digest e-mail content (pure, unit-tested).
 * Inline-styled HTML + plain-text fallback — no external template deps,
 * readable in dark-mode clients (neutral background, explicit text colors).
 */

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
  return `[monitoring] Weekly digest — ${workspaceName} (${upCount}/${total} up)`;
}

function formatUptime(uptime7d: number | null): string {
  return uptime7d === null ? "no data" : `${uptime7d.toFixed(1)}%`;
}

/** Pure: builds subject, plain text and inline-styled HTML for the digest. */
export function digestEmailMessage(input: DigestEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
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
    `\n— monitoring`;

  const FONT =
    "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  const monitorRows = input.monitors
    .map(
      (m, i) => `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:14px;color:#1f2937;${i === 0 ? "border-top:1px solid #e5e7eb;" : ""}">
            <span style="color:${DIGEST_DOT_COLORS[m.status]};font-size:14px;">&#9679;</span>
            <span style="font-weight:600;">${escapeHtml(m.name)}</span>
          </td>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:14px;color:#374151;text-transform:uppercase;letter-spacing:0.4px;${i === 0 ? "border-top:1px solid #e5e7eb;" : ""}">
            ${m.status}
          </td>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:14px;color:#374151;text-align:right;${i === 0 ? "border-top:1px solid #e5e7eb;" : ""}">
            ${formatUptime(m.uptime7d)}
          </td>
        </tr>`,
    )
    .join("");

  const incidentRows = input.incidents
    .map(
      (i) => `
        <li style="margin:0 0 6px 0;color:#374151;font-size:13.5px;">
          <span style="font-weight:600;color:#1f2937;">${escapeHtml(i.monitorName)}</span>${
            i.message ? ` — ${escapeHtml(i.message)}` : ""
          }
          <span style="color:#6b7280;">(${shortDate(i.startedAt)}${
            i.resolvedAt ? ` – resolved ${shortDate(i.resolvedAt)}` : " – ongoing"
          })</span>
        </li>`,
    )
    .join("");

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><meta name="color-scheme" content="light dark"></head>
<body style="margin:0;padding:0;background-color:#f3f4f6;">
  <div style="margin:0 auto;max-width:600px;padding:24px 16px;font-family:${FONT};">
    <h1 style="margin:0 0 4px 0;font-size:20px;color:#111827;">Weekly uptime digest</h1>
    <p style="margin:0 0 16px 0;font-size:14px;color:#374151;">
      ${escapeHtml(input.workspaceName)} &middot; ${range} (UTC)
    </p>
    <p style="margin:0 0 16px 0;font-size:14px;color:#1f2937;">${escapeHtml(summary)}</p>
    ${
      input.monitors.length > 0
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:8px;">
        <tr>
          <th align="left" style="padding:8px 12px;font-size:12px;color:#6b7280;text-transform:uppercase;letter-spacing:0.6px;">Monitor</th>
          <th align="left" style="padding:8px 12px;font-size:12px;color:#6b7280;text-transform:uppercase;letter-spacing:0.6px;">Status</th>
          <th align="right" style="padding:8px 12px;font-size:12px;color:#6b7280;text-transform:uppercase;letter-spacing:0.6px;">Uptime 7d</th>
        </tr>${monitorRows}
      </table>`
        : ""
    }
    ${
      input.incidents.length > 0
        ? `<h2 style="margin:20px 0 8px 0;font-size:15px;color:#111827;">Incidents opened this week</h2>
      <ul style="margin:0;padding-left:20px;">${incidentRows}</ul>`
        : ""
    }
    <p style="margin:24px 0 0 0;font-size:12px;color:#9ca3af;">— monitoring</p>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

const DIGEST_DOT_COLORS: Record<DigestMonitorStatus, string> = {
  up: "#16a34a",
  degraded: "#d97706",
  down: "#dc2626",
  pending: "#d97706",
};

/** Minimal HTML escaping for monitor/incident strings. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
