/**
 * Status page theme registry — the single source of truth for theme ids and
 * modes. Kept free of React so API validation and both frontends can import
 * it without pulling UI code into the backend.
 */

export const STATUS_PAGE_THEME_IDS = ["classic", "minimal", "terminal", "cards", "warm"] as const;

export type StatusPageThemeId = (typeof STATUS_PAGE_THEME_IDS)[number];

export const STATUS_PAGE_THEME_MODES = ["system", "light", "dark"] as const;

export type StatusPageThemeMode = (typeof STATUS_PAGE_THEME_MODES)[number];

export const DEFAULT_STATUS_PAGE_THEME: StatusPageThemeId = "classic";
export const DEFAULT_STATUS_PAGE_THEME_MODE: StatusPageThemeMode = "system";

export interface StatusPageThemeDefinition {
  id: StatusPageThemeId;
  name: string;
  /** Short one-word cue shown next to the name in the picker. */
  tagline: string;
  description: string;
}

export const STATUS_PAGE_THEMES: readonly StatusPageThemeDefinition[] = [
  {
    id: "classic",
    name: "Classic",
    tagline: "Default",
    description: "Centered cards with 90-day history bars — the original StaysGreen look.",
  },
  {
    id: "minimal",
    name: "Editorial",
    tagline: "Minimal",
    description: "Quiet typographic layout with serif headings, hairlines and no boxes.",
  },
  {
    id: "terminal",
    name: "Terminal",
    tagline: "Developer",
    description: "Monospace ops console with bracketed status tags and log-style rows.",
  },
  {
    id: "cards",
    name: "Bento",
    tagline: "Grid",
    description: "Bold grid of monitor cards beneath a large uptime hero panel.",
  },
  {
    id: "warm",
    name: "Aurora",
    tagline: "Warm",
    description: "Soft gradient canvas with rounded cards and friendly pill statuses.",
  },
];

const THEME_SET: ReadonlySet<string> = new Set(STATUS_PAGE_THEME_IDS);
const MODE_SET: ReadonlySet<string> = new Set(STATUS_PAGE_THEME_MODES);

export function isStatusPageTheme(value: unknown): value is StatusPageThemeId {
  return typeof value === "string" && THEME_SET.has(value);
}

export function isStatusPageThemeMode(value: unknown): value is StatusPageThemeMode {
  return typeof value === "string" && MODE_SET.has(value);
}

/** Unknown/legacy values fall back to the default theme (never throws). */
export function normalizeStatusPageTheme(value: unknown): StatusPageThemeId {
  return isStatusPageTheme(value) ? value : DEFAULT_STATUS_PAGE_THEME;
}

/** Unknown/legacy values fall back to system mode (never throws). */
export function normalizeStatusPageThemeMode(value: unknown): StatusPageThemeMode {
  return isStatusPageThemeMode(value) ? value : DEFAULT_STATUS_PAGE_THEME_MODE;
}

export function getStatusPageTheme(value: unknown): StatusPageThemeDefinition {
  const id = normalizeStatusPageTheme(value);
  return STATUS_PAGE_THEMES.find((theme) => theme.id === id) ?? STATUS_PAGE_THEMES[0]!;
}
