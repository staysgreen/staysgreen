import type { CSSProperties } from "react";
import {
  normalizeStatusPageTheme,
  normalizeStatusPageThemeMode,
  type StatusPageThemeId,
  type StatusPageThemeMode,
} from "./registry";
import type {
  GroupStatus,
  StatusPageThemeProps,
  ThemeCheck,
  ThemeDailyPoint,
  ThemeGroup,
  ThemeGroupLayout,
  ThemeIncident,
  ThemeIncidentPage,
  ThemeLayoutItem,
  ThemeMaintenanceNotice,
  ThemeMonitor,
  ThemeMonitorHistory,
  ThemeStyle,
  ThemeUpcomingWindow,
} from "./types";

// ---- grouping / ordering -------------------------------------------------

export const GROUP_STATUS_LABELS: Record<GroupStatus, string> = {
  operational: "operational",
  degraded: "degraded",
  partial_outage: "partial outage",
  major_outage: "major outage",
  maintenance: "maintenance",
};

/** Human/accessible label for a group status (never color-only). */
export function groupStatusLabel(status: GroupStatus): string {
  return GROUP_STATUS_LABELS[status] ?? status;
}

type MemberState = "up" | "down" | "degraded" | "maintenance";

function normalizeMemberState(
  member: Pick<ThemeMonitor, "status" | "isInMaintenance">,
): MemberState {
  // A monitor under an active maintenance window (or reporting the
  // maintenance state) is silenced, not failing — even if its last check
  // status was "down".
  if (member.isInMaintenance || member.status === "maintenance") return "maintenance";
  if (member.status === "up") return "up";
  if (member.status === "down") return "down";
  // degraded, paused, pending and any unknown/future status are grouped as
  // degraded so every combination renders a meaningful label.
  return "degraded";
}

/**
 * Aggregates member monitor states into a clear group-level label:
 * - empty group → operational
 * - any down member → major outage when every member is down, else partial outage
 * - any degraded / paused / pending / unknown member → degraded
 * - any maintenance member (and nothing worse) → maintenance
 * - all up → operational
 */
export function deriveGroupStatus(
  members: Array<Pick<ThemeMonitor, "status" | "isInMaintenance">>,
): GroupStatus {
  if (members.length === 0) return "operational";
  const states = members.map(normalizeMemberState);
  const downCount = states.filter((s) => s === "down").length;
  if (downCount > 0) {
    return downCount === states.length ? "major_outage" : "partial_outage";
  }
  if (states.some((s) => s === "degraded")) return "degraded";
  if (states.some((s) => s === "maintenance")) return "maintenance";
  return "operational";
}

/** Legacy badge class mapping used by the public statuspage helper/tests. */
export function groupStatusClass(status: GroupStatus): string {
  switch (status) {
    case "major_outage":
      return "sp-down";
    case "partial_outage":
      return "sp-partial";
    case "degraded":
      return "sp-degraded";
    case "maintenance":
      return "sp-maintenance";
    default:
      return "sp-ok";
  }
}

export interface GroupedLayout {
  /** Groups and ungrouped monitors, in page order. */
  items: ThemeLayoutItem[];
}

/**
 * Splits monitors into ordered groups and ungrouped monitors. Monitors whose
 * groupId is missing from `groups` (stale data) render loose.
 *
 * Without `order`, groups and loose monitors share one position space; legacy
 * payloads with colliding positions fall back to groups-first, then loose
 * monitors in page order. With `order` (editor preview), that explicit
 * top-level sequence wins and anything missing is appended.
 */
export function layoutGroups(page: {
  monitors: ThemeMonitor[];
  groups?: ThemeGroup[];
  order?: string[];
}): GroupedLayout {
  const groups = page.groups ?? [];
  const byId = new Map(page.monitors.map((m) => [m.id, m]));
  const grouped = new Set<string>();

  const sections = groups.map((g) => {
    const monitors = g.monitorIds
      .map((id) => byId.get(id))
      .filter((m): m is ThemeMonitor => Boolean(m));
    for (const m of monitors) grouped.add(m.id);
    return {
      type: "group" as const,
      group: {
        id: g.id,
        name: g.name,
        status: deriveGroupStatus(monitors),
        monitors,
      },
      position: g.position ?? 0,
    };
  });

  const loose = page.monitors
    .filter((m) => !grouped.has(m.id))
    .map((m) => ({
      type: "monitor" as const,
      monitor: m,
      position: m.position ?? 0,
    }));

  if (page.order && page.order.length > 0) {
    const groupById = new Map(sections.map((s) => [s.group.id, s]));
    const monitorById = new Map(loose.map((l) => [l.monitor.id, l]));
    const ordered: ThemeLayoutItem[] = [];
    const used = new Set<string>();
    for (const itemId of page.order) {
      if (used.has(itemId)) continue;
      const group = groupById.get(itemId);
      if (group) {
        used.add(itemId);
        ordered.push({ type: "group", group: group.group });
        continue;
      }
      const monitor = monitorById.get(itemId);
      if (monitor) {
        used.add(itemId);
        ordered.push({ type: "monitor", monitor: monitor.monitor });
      }
    }
    for (const section of sections) {
      if (!used.has(section.group.id)) ordered.push({ type: "group", group: section.group });
    }
    for (const item of loose) {
      if (!used.has(item.monitor.id)) ordered.push({ type: "monitor", monitor: item.monitor });
    }
    return { items: ordered };
  }

  const topLevel = [...sections, ...loose];
  const usedPositions = new Set<number>();
  let sharedOrdering = true;
  for (const item of topLevel) {
    if (usedPositions.has(item.position)) {
      sharedOrdering = false;
      break;
    }
    usedPositions.add(item.position);
  }
  const ordered = sharedOrdering ? [...topLevel].sort((a, b) => a.position - b.position) : topLevel;
  return {
    items: ordered.map((item): ThemeLayoutItem => {
      if (item.type === "group") return { type: "group", group: item.group };
      return { type: "monitor", monitor: item.monitor };
    }),
  };
}

// ---- overall status ------------------------------------------------------

export type StatusTone = "ok" | "degraded" | "down" | "maintenance";

export interface StatusSummary {
  /** Aggregate page status derived from every monitor. */
  pageStatus: GroupStatus;
  anyDown: boolean;
  anyMaintenance: boolean;
  allOk: boolean;
  tone: StatusTone;
  headline: string;
  /** Average 90-day uptime across monitors with history (null = none). */
  overall90d: number | null;
  counts: {
    total: number;
    up: number;
    down: number;
    maintenance: number;
    degraded: number;
  };
  incidentCount: number;
}

export const STATUS_HEADLINE_OK = "All systems operational";
export const STATUS_HEADLINE_DEGRADED = "Some systems are experiencing degraded performance";
export const STATUS_HEADLINE_DOWN = "Some systems are experiencing issues";
export const STATUS_HEADLINE_MAINTENANCE =
  "Maintenance in progress — checks are running but no incidents will be raised";

export function summarizeStatusPage(input: {
  monitors: ThemeMonitor[];
  incidents?: ThemeIncidentPage | null;
}): StatusSummary {
  const monitors = input.monitors;
  const pageStatus = deriveGroupStatus(monitors);
  const tone: StatusTone =
    pageStatus === "partial_outage" || pageStatus === "major_outage"
      ? "down"
      : pageStatus === "degraded"
        ? "degraded"
        : pageStatus === "maintenance"
          ? "maintenance"
          : "ok";
  const headline =
    tone === "down"
      ? STATUS_HEADLINE_DOWN
      : tone === "degraded"
        ? STATUS_HEADLINE_DEGRADED
        : tone === "maintenance"
          ? STATUS_HEADLINE_MAINTENANCE
          : STATUS_HEADLINE_OK;

  const with90d = monitors.filter((m) => m.history?.uptime90d != null);
  const overall90d =
    with90d.length > 0
      ? Math.round(
          (with90d.reduce((sum, m) => sum + (m.history?.uptime90d ?? 0), 0) / with90d.length) * 100,
        ) / 100
      : null;

  let up = 0;
  let down = 0;
  let maintenance = 0;
  let degraded = 0;
  for (const m of monitors) {
    const state = normalizeMemberState(m);
    if (state === "up") up += 1;
    else if (state === "down") down += 1;
    else if (state === "maintenance") maintenance += 1;
    else degraded += 1;
  }

  return {
    pageStatus,
    anyDown: tone === "down",
    anyMaintenance: maintenance > 0,
    allOk: pageStatus === "operational",
    tone,
    headline,
    overall90d,
    counts: { total: monitors.length, up, down, maintenance, degraded },
    incidentCount: input.incidents?.items.length ?? 0,
  };
}

// ---- monitor names / descriptions / statuses -----------------------------

/** Public component name: trimmed override when set, otherwise monitor.name. */
export function effectiveMonitorName(
  monitor: Pick<ThemeMonitor, "name" | "displayName">,
): string {
  const override = monitor.displayName?.trim();
  return override ? override : monitor.name;
}

/** Public component description: trimmed override, null when empty. */
export function effectiveMonitorDescription(
  monitor: Pick<ThemeMonitor, "description">,
): string | null {
  const description = monitor.description?.trim();
  return description ? description : null;
}

export type EffectiveStatus = "up" | "down" | "degraded" | "maintenance" | "paused" | "pending";

/** Scheduled silence wins over a failing status on the public page. */
export function effectiveMonitorStatus(
  monitor: Pick<ThemeMonitor, "status" | "isInMaintenance">,
): EffectiveStatus {
  if (monitor.isInMaintenance || monitor.status === "maintenance") return "maintenance";
  if (
    monitor.status === "up" ||
    monitor.status === "down" ||
    monitor.status === "degraded" ||
    monitor.status === "paused" ||
    monitor.status === "pending"
  ) {
    return monitor.status;
  }
  return "pending";
}

/** Human status label used by every theme except classic's raw labels. */
export const STATUS_LABELS: Record<EffectiveStatus, string> = {
  up: "Operational",
  down: "Down",
  degraded: "Degraded",
  maintenance: "Maintenance",
  paused: "Paused",
  pending: "Pending",
};

/** Short uppercase code used by the terminal theme. */
export const STATUS_CODES: Record<EffectiveStatus, string> = {
  up: "OK",
  down: "DOWN",
  degraded: "DEGRADED",
  maintenance: "MAINT",
  paused: "PAUSED",
  pending: "PENDING",
};

export function statusLabel(status: EffectiveStatus): string {
  return STATUS_LABELS[status];
}

export function statusCode(status: EffectiveStatus): string {
  return STATUS_CODES[status];
}

/** Classic theme badge text: raw status words, matching the original page. */
export function classicStatusText(
  monitor: Pick<ThemeMonitor, "status" | "isInMaintenance">,
): string {
  if (monitor.isInMaintenance || monitor.status === "maintenance") return "maintenance";
  return monitor.status || "unknown";
}

export function checkTone(check: Pick<ThemeCheck, "ok" | "slow">): "ok" | "degraded" | "fail" {
  if (!check.ok) return "fail";
  return check.slow ? "degraded" : "ok";
}

export function checkTitle(check: Pick<ThemeCheck, "ok" | "slow">, checkedAt: string): string {
  return `${formatUtcDateTime(checkedAt)} — ${
    !check.ok ? "failed" : check.slow ? "slow (available)" : "ok"
  }`;
}

export type IncidentUpdateTone = "investigating" | "identified" | "monitoring" | "resolved" | "other";

export function incidentUpdateTone(status: string): IncidentUpdateTone {
  if (
    status === "investigating" ||
    status === "identified" ||
    status === "monitoring" ||
    status === "resolved"
  ) {
    return status;
  }
  return "other";
}

// ---- history timeline (incidents + maintenance notices) ------------------

export type ThemeTimelineEntry =
  | { kind: "incident"; at: number; incident: ThemeIncident }
  | { kind: "maintenance"; at: number; notice: ThemeMaintenanceNotice };

/**
 * Merges incidents and published maintenance notices newest-first (same
 * ordering rule as the public history view). Maintenance notices are not
 * paginated, so they only appear alongside page 1.
 */
export function buildThemeTimeline(
  incidents: ThemeIncidentPage | null | undefined,
  maintenanceNotices: ThemeMaintenanceNotice[] | null | undefined,
  pageNumber = incidents?.page ?? 1,
): ThemeTimelineEntry[] {
  const entries: ThemeTimelineEntry[] = [
    ...(incidents?.items ?? []).map(
      (incident): ThemeTimelineEntry => ({
        kind: "incident",
        at: new Date(incident.startedAt).getTime(),
        incident,
      }),
    ),
    ...(pageNumber === 1 ? (maintenanceNotices ?? []) : []).map(
      (notice): ThemeTimelineEntry => ({
        kind: "maintenance",
        at: new Date(notice.startsAt).getTime(),
        notice,
      }),
    ),
  ];
  return entries.sort((a, b) => b.at - a.at);
}

export function maintenanceNoticeCompleted(notice: ThemeMaintenanceNotice): boolean {
  return notice.status === "completed" || notice.resolvedAt !== null;
}

// ---- formatting ----------------------------------------------------------

/** Compact human duration: "2d 3h", "45m", "12s". */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))}s`;
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

/**
 * Formats a maintenance window on an explicit UTC clock, e.g.
 * "2026-06-08 02:00 → 03:00 UTC" (second date shown when the window spans days).
 * Fixed UTC output keeps SSR and the designer preview byte-identical in every
 * timezone.
 */
export function formatUtcWindow(startsAt: string, endsAt: string): string {
  const stamp = (iso: string) => iso.slice(0, 16).replace("T", " ");
  const sameDay = startsAt.slice(0, 10) === endsAt.slice(0, 10);
  const end = sameDay ? endsAt.slice(11, 16) : stamp(endsAt);
  return `${stamp(startsAt)} → ${end} UTC`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Deterministic UTC date-time: "2026-12-10 02:00 UTC". */
export function formatUtcDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(
    date.getUTCHours(),
  )}:${pad2(date.getUTCMinutes())} UTC`;
}

/** Deterministic UTC clock: "14:05 UTC". */
export function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())} UTC`;
}

export function uptime24hText(monitor: Pick<ThemeMonitor, "uptime24h">): string {
  return monitor.uptime24h !== null ? `${monitor.uptime24h}% uptime (24h)` : "no data yet";
}

export function uptime90dText(history: ThemeMonitorHistory | null | undefined): string {
  return history?.uptime90d != null ? `${history.uptime90d}% uptime (90 days)` : "no 90-day data yet";
}

export function lastCheckedText(lastCheckedAt: string | null): string {
  return lastCheckedAt ? `Last checked ${formatUtcTime(lastCheckedAt)}` : "";
}

/** Daily bucket tone: ok / degraded / fail / none. */
export function dayBucketTone(uptime: number | null): "ok" | "degraded" | "fail" | "none" {
  if (uptime === null) return "none";
  if (uptime >= 100) return "ok";
  if (uptime <= 0) return "fail";
  return "degraded";
}

export function dayBarTitle(point: ThemeDailyPoint): string {
  return point.uptime === null
    ? `${point.date.slice(0, 10)} — no data`
    : `${point.date.slice(0, 10)} — ${point.uptime}% uptime`;
}

export function incidentDuration(incident: { startedAt: string; resolvedAt: string | null }): number {
  const start = new Date(incident.startedAt).getTime();
  const end = incident.resolvedAt ? new Date(incident.resolvedAt).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, end - start);
}

// ---- branding ------------------------------------------------------------

const HEX_COLOR = /^#([0-9a-fA-F]{6})$/;

function relativeLuminance(hex: string): number | null {
  const match = HEX_COLOR.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/**
 * Picks white or near-black text for a custom accent color, whichever has the
 * higher WCAG contrast ratio. Returns undefined for non-hex values.
 */
export function readableInk(accentColor: string | null | undefined): string | undefined {
  if (!accentColor) return undefined;
  const luminance = relativeLuminance(accentColor);
  if (luminance === null) return undefined;
  const contrastWithWhite = 1.05 / (luminance + 0.05);
  const contrastWithDark = (luminance + 0.05) / 0.05;
  return contrastWithWhite >= contrastWithDark ? "#ffffff" : "#0b1020";
}

/** Inline CSS custom properties for accent/background overrides. */
export function themeStyle(
  accentColor: string | null | undefined,
  backgroundColor: string | null | undefined,
): ThemeStyle {
  const style: ThemeStyle = {};
  const accent = accentColor?.trim();
  const background = backgroundColor?.trim();
  if (accent) {
    style["--spt-accent"] = accent;
    const ink = readableInk(accent);
    if (ink) style["--spt-accent-ink"] = ink;
  }
  if (background) style["--spt-bg"] = background;
  return style;
}

/** Resolved inline style type also usable with plain React CSSProperties. */
export function themeCssStyle(
  accentColor: string | null | undefined,
  backgroundColor: string | null | undefined,
): CSSProperties {
  return themeStyle(accentColor, backgroundColor);
}

// ---- public API payload mapping ------------------------------------------

export interface PublicStatusPageMonitor {
  id: string;
  name: string;
  displayName?: string | null;
  description?: string | null;
  status: string;
  groupId?: string | null;
  position?: number;
  isInMaintenance?: boolean;
  uptime24h: number | null;
  lastCheckedAt: string | null;
  recentChecks: ThemeCheck[];
}

export interface PublicStatusPagePayload {
  slug: string;
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  announcement?: string | null;
  theme?: string | null;
  themeMode?: string | null;
  showUpcomingMaintenance?: boolean;
  autoAnnounceMaintenance?: boolean;
  upcomingMaintenance?: ThemeUpcomingWindow[];
  monitors: PublicStatusPageMonitor[];
  groups?: ThemeGroup[];
}

export interface PublicHistoryMonitorPayload {
  id: string;
  name: string;
  uptime90d: number | null;
  daily: ThemeDailyPoint[];
}

export interface PublicHistoryPayload {
  monitors: PublicHistoryMonitorPayload[];
  maintenance?: ThemeMaintenanceNotice[];
  incidents: ThemeIncidentPage;
}

/**
 * Converts the public API payload + history endpoint into the fixed theme
 * props shared by the SSR status page and the dashboard preview.
 */
export function buildStatusPageThemeProps(
  page: PublicStatusPagePayload,
  history?: PublicHistoryPayload | null,
  options?: {
    basePath?: string | null;
    feedUrl?: string | null;
    atomUrl?: string | null;
    badgeUrl?: string | null;
    preview?: boolean;
  },
): StatusPageThemeProps {
  const historyById = new Map((history?.monitors ?? []).map((m) => [m.id, m]));
  const monitors: ThemeMonitor[] = page.monitors.map((m) => {
    const hist = historyById.get(m.id);
    return {
      ...m,
      history: hist ? { uptime90d: hist.uptime90d, daily: hist.daily } : null,
    };
  });
  const slug = page.slug;
  const linkBase = options?.basePath ?? `/${encodeURIComponent(slug)}`;
  const feedUrl = options?.feedUrl ?? `${linkBase}/feed.xml`;
  const atomUrl = options?.atomUrl ?? `${linkBase}/atom.xml`;
  const badgeUrl = options?.badgeUrl ?? `${linkBase}/badge.svg`;
  const displayNameByMonitorId = new Map(monitors.map((m) => [m.id, effectiveMonitorName(m)]));
  const incidents = history?.incidents
    ? {
        ...history.incidents,
        items: history.incidents.items.map((incident) => ({
          ...incident,
          monitorName: displayNameByMonitorId.get(incident.monitorId) ?? incident.monitorName,
        })),
      }
    : null;
  return {
    slug,
    name: page.name,
    logoUrl: page.logoUrl,
    accentColor: page.accentColor,
    backgroundColor: page.backgroundColor,
    announcement: page.announcement ?? null,
    theme: normalizeStatusPageTheme(page.theme),
    mode: normalizeStatusPageThemeMode(page.themeMode),
    autoAnnounceMaintenance: page.autoAnnounceMaintenance ?? true,
    monitors,
    groups: page.groups ?? [],
    showUpcomingMaintenance: Boolean(page.showUpcomingMaintenance),
    upcomingMaintenance: page.showUpcomingMaintenance ? (page.upcomingMaintenance ?? []) : [],
    maintenanceNotices: history?.maintenance ?? [],
    incidents,
    basePath: linkBase,
    feedUrl,
    atomUrl,
    badgeUrl,
    preview: options?.preview,
  };
}

export function themeIdOf(value: unknown): StatusPageThemeId {
  return normalizeStatusPageTheme(value);
}

export function themeModeOf(value: unknown): StatusPageThemeMode {
  return normalizeStatusPageThemeMode(value);
}

/** Re-exported for convenience in consumers that only need layout helpers. */
export type { ThemeGroupLayout };
