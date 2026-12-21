import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import type { StatusPageThemeId, StatusPageThemeMode } from "./registry";

export interface ThemeCheck {
  ok: boolean;
  /** True when the check succeeded but exceeded the monitor's slow threshold. */
  slow?: boolean;
  checkedAt: string;
}

export interface ThemeDailyPoint {
  /** UTC day start ISO. */
  date: string;
  /** null when the day has no checks (neutral slot). */
  uptime: number | null;
}

export interface ThemeMonitorHistory {
  /** Aggregate uptime % over the history window (null = no data). */
  uptime90d: number | null;
  daily: ThemeDailyPoint[];
}

export interface ThemeMonitor {
  id: string;
  name: string;
  /** Optional public display name override; blank/missing falls back to name. */
  displayName?: string | null;
  /** Optional short public description shown under the component name. */
  description?: string | null;
  /** Raw monitor status from the API: up | down | degraded | maintenance | paused | pending (etc.). */
  status: string;
  /** Component group this monitor renders under (null/absent = ungrouped). */
  groupId?: string | null;
  /** Position in the page's shared group/monitor ordering. */
  position?: number;
  /** True while an active maintenance window silences this monitor. */
  isInMaintenance?: boolean;
  uptime24h: number | null;
  lastCheckedAt: string | null;
  recentChecks: ThemeCheck[];
  /** 90-day daily history (absent/null = history unavailable). */
  history?: ThemeMonitorHistory | null;
}

export interface ThemeGroup {
  id: string;
  name: string;
  /** Member monitor ids in page order. */
  monitorIds: string[];
  /** Position in the page's shared group/monitor ordering. */
  position?: number;
}

export interface ThemeUpcomingWindow {
  windowId: string;
  name: string;
  startsAt: string;
  endsAt: string;
  recurrence: string;
}

/** One published maintenance announcement (start/pending completion). */
export interface ThemeMaintenanceNotice {
  id: string;
  windowId: string;
  name: string;
  /** Concrete occurrence window start/end (ISO UTC). */
  startsAt: string;
  endsAt: string;
  /** When the start announcement was published. */
  announcedAt: string;
  /** When the end/resolved announcement was published; null while active. */
  resolvedAt: string | null;
  status: "active" | "completed";
}

export interface ThemeIncidentUpdate {
  status: string;
  message: string;
  createdAt: string;
  authorName: string | null;
}

export interface ThemeIncident {
  id: string;
  monitorId: string;
  monitorName: string;
  /** "performance" = degraded response-time incident; "availability" = down. */
  kind?: "availability" | "performance" | string | null;
  message: string | null;
  startedAt: string;
  /** null while the incident is ongoing. */
  resolvedAt: string | null;
  /** Root-cause summary (public when present). */
  rootCause?: string | null;
  /** Timestamp when a public postmortem was published (null/absent = none/private). */
  postmortemPublishedAt?: string | null;
  updates: ThemeIncidentUpdate[];
}

export interface ThemeIncidentPage {
  items: ThemeIncident[];
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export type GroupStatus =
  | "operational"
  | "degraded"
  | "partial_outage"
  | "major_outage"
  | "maintenance";

export interface ThemeGroupLayout {
  id: string;
  name: string;
  status: GroupStatus;
  monitors: ThemeMonitor[];
}

export type ThemeLayoutItem =
  | { type: "group"; group: ThemeGroupLayout }
  | { type: "monitor"; monitor: ThemeMonitor };

/** Drag/drop and other DOM props the editor spreads on a theme's items. */
export interface ThemeEditorItemProps extends Omit<HTMLAttributes<HTMLElement>, "className" | "children"> {
  [dataAttr: `data-${string}`]: string | number | boolean | undefined;
}

/**
 * Optional editor hooks. The public page never passes this; the dashboard
 * designer uses it to keep inline editing (rename, reorder, add/remove)
 * working inside every theme without forking the theme markup.
 */
export interface ThemeEditor {
  /** Replace the default logo node; receives the theme's logo class. */
  renderLogo?: (className: string) => ReactNode;
  /** Replace the default <h1>; receives the theme's title class. */
  renderTitle?: (className: string) => ReactNode;
  monitorProps?: (monitor: ThemeMonitor) => ThemeEditorItemProps;
  renderMonitorBefore?: (monitor: ThemeMonitor) => ReactNode;
  renderMonitorTools?: (monitor: ThemeMonitor) => ReactNode;
  groupProps?: (group: ThemeGroupLayout) => ThemeEditorItemProps;
  groupHeaderProps?: (group: ThemeGroupLayout) => ThemeEditorItemProps;
  /** Inline content for the group heading (input while renaming, etc.). */
  renderGroupTitle?: (group: ThemeGroupLayout, className: string) => ReactNode;
  renderGroupTools?: (group: ThemeGroupLayout) => ReactNode;
  renderGroupEmpty?: (group: ThemeGroupLayout) => ReactNode;
  renderBeforeList?: () => ReactNode;
  renderAfterList?: () => ReactNode;
}

export interface StatusPageThemeProps {
  slug: string;
  name: string;
  logoUrl?: string | null;
  accentColor?: string | null;
  backgroundColor?: string | null;
  /** Info banner text; null/empty = no banner. */
  announcement?: string | null;
  /** Selected theme (unknown values fall back to classic). */
  theme?: StatusPageThemeId | string | null;
  /** system = follow prefers-color-scheme; light/dark = explicit override. */
  mode?: StatusPageThemeMode | string | null;
  /** Whether maintenance start/end notices are published automatically. */
  autoAnnounceMaintenance?: boolean;
  monitors: ThemeMonitor[];
  groups?: ThemeGroup[];
  /** Editor-only explicit top-level order (group ids + ungrouped monitor ids). */
  order?: string[];
  showUpcomingMaintenance?: boolean;
  upcomingMaintenance?: ThemeUpcomingWindow[];
  /** Published maintenance notices (rendered in the history timeline). */
  maintenanceNotices?: ThemeMaintenanceNotice[] | null;
  incidents?: ThemeIncidentPage | null;
  /** URL prefix for links: "" on custom-domain root, "/<slug>" otherwise. */
  basePath?: string | null;
  feedUrl?: string | null;
  atomUrl?: string | null;
  badgeUrl?: string | null;
  /** Preview mode renders inert links / local-only subscribe behaviour. */
  preview?: boolean;
  /** Set false for compact theme thumbnails (default true). */
  showSubscribe?: boolean;
  /** Set false for compact theme thumbnails (default true). */
  showFooter?: boolean;
  /** Dashboard designer hooks; omitted on the public page. */
  editor?: ThemeEditor;
}

/** CSS custom properties consumed by themes.css. */
export interface ThemeStyle extends CSSProperties {
  "--spt-accent"?: string;
  "--spt-accent-ink"?: string;
  "--spt-bg"?: string;
}
