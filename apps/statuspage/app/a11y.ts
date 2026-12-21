/**
 * Pure accessibility helpers for the public status page (unit-tested, no
 * React/DB). Keeps contrast/description decisions deterministic so SSR and
 * tests agree.
 */

export type StatusPageTheme = "light" | "dark";

function normalizeHex(hex: string): string | null {
  const raw = hex.trim().replace(/^#/, "");
  if (raw.length === 3 && /^[0-9a-fA-F]{3}$/.test(raw)) {
    return raw
      .split("")
      .map((c) => c + c)
      .join("")
      .toLowerCase();
  }
  if (raw.length === 6 && /^[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  return null;
}

/** Relative luminance (WCAG 2.x) of a #rgb/#rrggbb colour, or null when invalid. */
export function hexLuminance(hex: string | null | undefined): number | null {
  if (!hex) return null;
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  const channels = [0, 2, 4].map((start) => {
    const srgb = parseInt(normalized.slice(start, start + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/**
 * Pick the coherent surface theme for a custom background colour. Without a
 * custom background (or when the value is invalid) return null so CSS follows
 * the visitor's OS `prefers-color-scheme`. A very light background forces the
 * light surface palette even in OS dark mode (and vice versa) so text never
 * lands at unreadable contrast on a branded canvas.
 */
export function themeForBackground(
  backgroundColor: string | null | undefined,
): StatusPageTheme | null {
  const luminance = hexLuminance(backgroundColor);
  if (luminance === null) return null;
  return luminance > 0.4 ? "light" : "dark";
}

/** Human description of a monitor's recent check strip (screen-reader text). */
export function summarizeChecks(checks: Array<{ ok: boolean }>): string {
  if (checks.length === 0) return "No recent check data.";
  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  return `Last ${checks.length} checks: ${passed} passed, ${failed} failed.`;
}

/** Human description of a 90-day daily uptime strip (screen-reader text). */
export function summarizeDaily(daily: Array<{ date: string; uptime: number | null }>): string {
  if (daily.length === 0) return "No 90-day history data.";
  const measured = daily.filter((d) => d.uptime !== null);
  const withData = measured.length;
  if (withData === 0) return `No 90-day data across ${daily.length} days.`;
  const avg =
    measured.reduce((sum, d) => sum + (d.uptime ?? 0), 0) / withData;
  return `90-day uptime history: ${Math.round(avg * 100) / 100}% average across ${withData} day${withData === 1 ? "" : "s"} with data (${daily.length - withData} without data).`;
}
