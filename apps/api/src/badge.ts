/**
 * Embeddable SVG status badge — pure string building, zero dependencies.
 * Hand-built SVG (no templating library) so it renders identically wherever
 * it is inlined and stays as trivially cacheable as ./rss. Visual model
 * follows shields.io conventions: 20px height, a dark label section plus a
 * status-colored value section, and a subtle gloss overlay. The page
 * accentColor is used for the value section while the page is operational;
 * degraded/down/maintenance keep their semantic colors regardless of
 * branding so the state stays unambiguous.
 */

import { escapeXml } from "./rss";

export type BadgeStyle = "flat" | "flat-square" | "plastic";
export type BadgeStatus = "operational" | "degraded" | "down" | "maintenance";
export type BadgeUptimeWindow = "24h" | "7d" | "90d";

const STYLES: readonly BadgeStyle[] = ["flat", "flat-square", "plastic"];
const UPTIME_WINDOWS: readonly BadgeUptimeWindow[] = ["24h", "7d", "90d"];

/** Per-status default fill for the value section (shields-style palette). */
export const STATUS_COLORS: Record<BadgeStatus, string> = {
  operational: "#4c1",
  degraded: "#dfb317",
  down: "#e05d44",
  maintenance: "#007ec6",
};

const HEIGHT = 20;
const FONT_FAMILY = "Verdana,Geneva,DejaVu Sans,sans-serif";
const FONT_SIZE = 11;
const TEXT_BASELINE = 14;
const SECTION_PAD = 6;
/** Left-section fill (shields-style dark label). */
const LABEL_FILL = "#555";

/** Parses `?style=...`; unknown or missing values fall back to flat. */
export function parseBadgeStyle(value: string | null | undefined): BadgeStyle {
  const normalized = value?.trim().toLowerCase();
  return normalized && (STYLES as readonly string[]).includes(normalized)
    ? (normalized as BadgeStyle)
    : "flat";
}

/** Parses `?uptime=...`; unknown or missing values mean "no uptime suffix". */
export function parseBadgeUptime(value: string | null | undefined): BadgeUptimeWindow | null {
  const normalized = value?.trim().toLowerCase();
  return normalized && (UPTIME_WINDOWS as readonly string[]).includes(normalized)
    ? (normalized as BadgeUptimeWindow)
    : null;
}

/** Accent colors are accepted only as #rgb / #rrggbb hex; anything else is ignored. */
export function normalizeAccentColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) ? trimmed : null;
}

/**
 * Aggregates monitor states into the four badge statuses, mirroring the
 * public banner logic (paused/pending monitors count as operational):
 * - any down → "down" when every monitor is down, else "degraded";
 * - else any explicitly degraded monitor → "degraded";
 * - else any maintenance window → "maintenance";
 * - else "operational" (also for an empty monitor list).
 * Monitors inside a maintenance window are silenced (ignored for down/degraded).
 */
export function aggregateBadgeStatus(
  monitors: ReadonlyArray<{ status: string; isInMaintenance: boolean | null | undefined }>,
): BadgeStatus {
  const downs = monitors.filter((m) => m.status === "down" && !m.isInMaintenance);
  if (downs.length > 0) {
    return downs.length === monitors.length ? "down" : "degraded";
  }
  if (monitors.some((m) => m.status === "degraded" && !m.isInMaintenance)) {
    return "degraded";
  }
  if (monitors.some((m) => m.isInMaintenance)) return "maintenance";
  return "operational";
}

/** Rounds to 2 decimals; `String` drops trailing zeros (99.98 → "99.98", 100 → "100"). */
export function formatUptimePercent(value: number): string {
  return `${Math.round(value * 100) / 100}%`;
}

/**
 * Value-section fill: the accent color only while operational; degraded/
 * down/maintenance keep semantic colors (and invalid accents are ignored).
 */
export function statusColor(status: BadgeStatus, accentColor: string | null | undefined): string {
  if (status === "operational") {
    const accent = normalizeAccentColor(accentColor);
    if (accent) return accent;
  }
  return STATUS_COLORS[status];
}

/** Average of the finite values; null when no monitor has uptime data. */
export function averageUptime(values: ReadonlyArray<number | null | undefined>): number | null {
  const usable = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (usable.length === 0) return null;
  return Math.round((usable.reduce((sum, v) => sum + v, 0) / usable.length) * 100) / 100;
}

/** Minimal structural subset of Repos needed for 7d/90d badge uptimes. */
export interface BadgeUptimeSource {
  getMonitorUptimeWindows(
    monitorId: string,
  ): Promise<{ h24: number | null; d7: number | null; d30: number | null }>;
  getMonitorDailyUptime(
    monitorId: string,
    days: number,
  ): Promise<{ name: string; daily: Array<{ date: string; total: number; ok: number }> }>;
}

/**
 * 7d: average of the per-monitor 7d windows. 90d: weighted aggregate over
 * daily totals across all monitors (same math as the public history
 * endpoint, `Math.round(ok / total * 1000) / 10`). Null when nothing has data.
 */
export async function badgeUptimePercent(
  source: BadgeUptimeSource,
  monitorIds: readonly string[],
  window: Exclude<BadgeUptimeWindow, "24h">,
): Promise<number | null> {
  if (window === "7d") {
    const windows = await Promise.all(monitorIds.map((id) => source.getMonitorUptimeWindows(id)));
    return averageUptime(windows.map((w) => w.d7));
  }
  let total = 0;
  let ok = 0;
  for (const id of monitorIds) {
    const { daily } = await source.getMonitorDailyUptime(id, 90);
    for (const day of daily) {
      if (day.total > 0) {
        total += day.total;
        ok += day.ok;
      }
    }
  }
  return total > 0 ? Math.round((ok / total) * 1000) / 10 : null;
}

export interface BadgeUptime {
  window: BadgeUptimeWindow;
  percent: number;
}

export interface BadgeInput {
  style: BadgeStyle;
  pageName: string;
  status: BadgeStatus;
  /** Page accentColor — tints the value section only while operational. */
  accentColor: string | null | undefined;
  uptime?: BadgeUptime | null;
}

/**
 * Rough per-character width for 11px sans-serif (Verdana-ish) text. Digits
 * and most lowercase letters cluster around 6.5px; i/l/j and punctuation are
 * narrow; m/w/M/W are wide. Padding and rounding absorb the estimation error.
 */
export function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if ("iljI.,'|!:;".includes(ch)) width += 3;
    else if (ch === " ") width += 3.5;
    else if ("mwMW@".includes(ch)) width += 10;
    else if (ch === "t") width += 4.5;
    else if (/[1-9]/.test(ch)) width += 6.5;
    else if (/[A-Z]/.test(ch)) width += 7.5;
    else width += 6.5;
  }
  return width;
}

/** Deterministic hash so gradient ids stay unique when several badges are inlined on one page. */
function gradientHash(parts: readonly string[]): string {
  let hash = 0;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      hash = (hash * 31 + part.charCodeAt(i)) | 0;
    }
  }
  return Math.abs(hash).toString(36);
}

/**
 * Builds the complete standalone SVG badge. Width grows with the text (left
 * = page name or "status", right = status plus an optional uptime suffix
 * like " 99.98% (90d)"). All text is XML-escaped. The gloss overlay (flat/
 * plastic) uses a hashed gradient id so multiple badges on one page cannot
 * collide.
 */
export function buildStatusBadgeSvg(input: BadgeInput): string {
  const left = (input.pageName ?? "").trim() || "status";
  const uptimeSuffix = input.uptime
    ? ` ${formatUptimePercent(input.uptime.percent)} (${input.uptime.window})`
    : "";
  const right = `${input.status}${uptimeSuffix}`;

  // accentColor only tints the operational state; failure colors stay semantic.
  const valueFill = statusColor(input.status, input.accentColor);

  const round = input.style === "flat-square" ? 0 : 3;
  const gloss = input.style !== "flat-square";
  const leftWidth = Math.max(1, Math.round(textWidth(left) + SECTION_PAD * 2));
  const rightWidth = Math.max(1, Math.round(textWidth(right) + SECTION_PAD * 2));
  const width = leftWidth + rightWidth;

  const hash = gradientHash([left, right, input.style, valueFill]);
  const glossId = `b-${hash}`;
  const clipId = `c-${hash}`;
  const labelCenter = leftWidth / 2;
  const valueCenter = leftWidth + rightWidth / 2;
  const label = `${left}: ${right}`;

  // flat: shields-style faint gloss; plastic: stronger glossy highlight band.
  const glossStops =
    input.style === "plastic"
      ? [
          '<stop offset="0" stop-color="#fff" stop-opacity=".35"/>',
          '<stop offset=".55" stop-color="#fff" stop-opacity=".06"/>',
          '<stop offset="1" stop-opacity=".18"/>',
        ]
      : [
          '<stop offset="0" stop-color="#bbb" stop-opacity=".1"/>',
          '<stop offset="1" stop-opacity=".1"/>',
        ];

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" role="img" aria-label="${escapeXml(label)}">`,
    `<title>${escapeXml(label)}</title>`,
  ];

  if (gloss) {
    parts.push(
      `<linearGradient id="${glossId}" x2="0" y2="100%">${glossStops.join("")}</linearGradient>`,
      `<clipPath id="${clipId}"><rect width="${width}" height="${HEIGHT}" rx="${round}"/></clipPath>`,
      `<g clip-path="url(#${clipId})">`,
    );
  } else {
    parts.push(
      `<clipPath id="${clipId}"><rect width="${width}" height="${HEIGHT}" rx="${round}"/></clipPath>`,
      `<g clip-path="url(#${clipId})">`,
    );
  }

  parts.push(
    `<rect width="${leftWidth}" height="${HEIGHT}" fill="${LABEL_FILL}"/>`,
    `<rect x="${leftWidth}" width="${rightWidth}" height="${HEIGHT}" fill="${escapeXml(valueFill)}"/>`,
    `<g fill="#fff" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${FONT_SIZE}">`,
    `<text x="${labelCenter}" y="${TEXT_BASELINE + 1}" fill="#010101" fill-opacity=".3" aria-hidden="true">${escapeXml(left)}</text>`,
    `<text x="${labelCenter}" y="${TEXT_BASELINE}">${escapeXml(left)}</text>`,
    `<text x="${valueCenter}" y="${TEXT_BASELINE + 1}" fill="#010101" fill-opacity=".3" aria-hidden="true">${escapeXml(right)}</text>`,
    `<text x="${valueCenter}" y="${TEXT_BASELINE}">${escapeXml(right)}</text>`,
    "</g>",
  );

  if (gloss) {
    parts.push(`<rect width="${width}" height="${HEIGHT}" fill="url(#${glossId})"/>`);
  }
  parts.push("</g></svg>", "");

  return parts.join("\n");
}
