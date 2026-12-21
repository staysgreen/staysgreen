import {
  createSampleMaintenanceNotices,
  type StatusPageThemeId,
  type StatusPageThemeMode,
  type StatusPageThemeProps,
  type ThemeDailyPoint,
  type ThemeGroup,
  type ThemeIncident,
  type ThemeIncidentPage,
  type ThemeMaintenanceNotice,
  type ThemeMonitor,
  type ThemeMonitorHistory,
  type ThemeUpcomingWindow,
} from "@staysgreen/status-page-themes";
import type { Monitor } from "@/lib/api";

// ---- public API payload shapes (mirrors the API / statuspage app) ----------

export interface PublicCheck {
  ok: boolean;
  slow?: boolean;
  checkedAt: string;
}

export interface PublicMonitor {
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
  recentChecks: PublicCheck[];
}

export interface PublicGroup {
  id: string;
  name: string;
  monitorIds: string[];
  position?: number;
}

export interface PublicPage {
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
  monitors: PublicMonitor[];
  groups?: PublicGroup[];
}

export interface PublicHistoryMonitor {
  id: string;
  name: string;
  uptime90d: number | null;
  daily: ThemeDailyPoint[];
}

export interface PublicHistory {
  monitors: PublicHistoryMonitor[];
  maintenance?: ThemeMaintenanceNotice[];
  incidents: ThemeIncidentPage;
}

export interface PreviewWindow extends ThemeUpcomingWindow {}

export interface PreviewGroup {
  id: string;
  name: string;
}

export interface PreviewMonitorInput {
  id: string;
  name: string;
  displayName?: string | null;
  description?: string | null;
  status: string;
  groupId?: string | null;
  uptime24h: number | null;
  lastCheckedAt: string | null;
  recentChecks: PublicCheck[];
  history?: ThemeMonitorHistory | null;
}

// ---- deterministic preview fixtures ---------------------------------------

const PREVIEW_BASE_UTC = Date.UTC(2026, 11, 21, 12, 0, 0);
const PREVIEW_DAY_UTC = Date.UTC(2026, 11, 21, 0, 0, 0);

function hashString(value: string): number {
  let h = 0;
  for (const ch of value) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/** Deterministic placeholder bars for monitors without real check data. */
export function synthesizedChecks(id: string, status: string): boolean[] {
  if (status === "pending" || status === "paused") return [];
  let h = hashString(id);
  const checks: boolean[] = [];
  for (let i = 0; i < 30; i += 1) {
    h = (h * 1103515245 + 12345) >>> 0;
    checks.push((h >>> 16) % 100 > (status === "down" ? 14 : 3));
  }
  if (status === "down") checks[checks.length - 1] = false;
  return checks;
}

/** Deterministic 90-day daily history fixture for preview-only monitors. */
export function synthesizedDaily(id: string, status: string): ThemeDailyPoint[] {
  const out: ThemeDailyPoint[] = [];
  if (status === "pending" || status === "paused") {
    for (let i = 89; i >= 0; i -= 1) {
      out.push({
        date: new Date(PREVIEW_DAY_UTC - i * 86_400_000).toISOString(),
        uptime: null,
      });
    }
    return out;
  }
  let h = hashString(`${id}:90d`);
  for (let i = 89; i >= 0; i -= 1) {
    h = (h * 1103515245 + 12345) >>> 0;
    const roll = (h >>> 16) % 100;
    const day = new Date(PREVIEW_DAY_UTC - i * 86_400_000).toISOString();
    let uptime: number | null = 100;
    if (status === "down" && i === 0) uptime = 0;
    else if (roll < 2) uptime = 94 + (roll % 5);
    else if (roll < 5) uptime = null;
    out.push({ date: day, uptime });
  }
  return out;
}

export function synthesizedUptime90d(id: string, status: string): number | null {
  if (status === "pending" || status === "paused") return null;
  const h = hashString(`${id}:uptime90d`);
  if (status === "down") return Number((96 + (h % 35) / 10).toFixed(2));
  return Number((99.5 + (h % 50) / 100).toFixed(2));
}

export function synthesizedUptime24h(id: string, status: string): number | null {
  if (status === "pending" || status === "paused") return null;
  const h = hashString(`${id}:uptime24h`);
  if (status === "down") return Number((92 + (h % 70) / 10).toFixed(2));
  return Number((99.5 + (h % 50) / 100).toFixed(2));
}

export function synthesizedLastCheckedAt(status: string): string | null {
  if (status === "pending" || status === "paused") return null;
  return new Date(PREVIEW_BASE_UTC).toISOString();
}

/** Synthetic full history for a monitor with no real history available. */
export function synthesizedHistory(id: string, status: string): ThemeMonitorHistory {
  return {
    uptime90d: synthesizedUptime90d(id, status),
    daily: synthesizedDaily(id, status),
  };
}

export function synthesizedMonitor(id: string, name: string, status: string): ThemeMonitor {
  const checks = synthesizedChecks(id, status);
  return {
    id,
    name,
    status,
    isInMaintenance: false,
    uptime24h: synthesizedUptime24h(id, status),
    lastCheckedAt: synthesizedLastCheckedAt(status),
    recentChecks: checks.map((ok, index) => ({
      ok,
      ...(ok && index === 11 ? { slow: true } : {}),
      checkedAt: new Date(PREVIEW_BASE_UTC - (checks.length - 1 - index) * 60_000).toISOString(),
    })),
    history: synthesizedHistory(id, status),
  };
}

/** Fallback incident history shown in create mode (and when history is unavailable). */
export function fallbackPreviewIncidents(): ThemeIncidentPage {
  const items: ThemeIncident[] = [
    {
      id: "preview-incident-1",
      monitorId: "preview-monitor-1",
      monitorName: "Payments API",
      message: "Elevated error rates on card authorizations",
      startedAt: "2026-12-21T09:42:00.000Z",
      resolvedAt: null,
      updates: [
        {
          status: "investigating",
          message: "We are investigating elevated error rates on the payments API.",
          createdAt: "2026-12-21T09:45:00.000Z",
          authorName: "On-call engineer",
        },
        {
          status: "identified",
          message: "A database connection pool exhaustion is causing timeouts.",
          createdAt: "2026-12-21T10:02:00.000Z",
          authorName: "On-call engineer",
        },
      ],
    },
    {
      id: "preview-incident-2",
      monitorId: "preview-monitor-0",
      monitorName: "API Gateway",
      message: "Brief 5xx spike after a routine deploy",
      startedAt: "2026-12-14T16:20:00.000Z",
      resolvedAt: "2026-12-14T16:44:00.000Z",
      rootCause: "A bad deploy configuration caused upstream timeouts.",
      postmortemPublishedAt: "2026-12-15T09:00:00.000Z",
      updates: [
        {
          status: "investigating",
          message: "We are looking into a spike in 5xx responses.",
          createdAt: "2026-12-14T16:24:00.000Z",
          authorName: "Platform team",
        },
        {
          status: "resolved",
          message: "Rolled back the deploy; error rates are back to normal.",
          createdAt: "2026-12-14T16:44:00.000Z",
          authorName: null,
        },
      ],
    },
  ];
  return { items, page: 1, pageSize: 10, hasMore: false };
}

// ---- preview data mapping -------------------------------------------------

/**
 * Builds the live preview's theme monitors from the designer selection and
 * whatever real public data/history exists. Missing pieces fall back to
 * deterministic fixtures so every theme section stays visible while editing.
 */
export function buildPreviewMonitors(input: {
  selected: string[];
  monitors: Monitor[];
  assignments: Record<string, string | null>;
  publicPage?: PublicPage | null;
  publicHistory?: PublicHistory | null;
  /** Live editable display name / description override drafts. */
  overrides?: Record<string, { displayName: string; description: string }>;
}): ThemeMonitor[] {
  const { selected, monitors, assignments, publicPage, publicHistory, overrides } = input;
  const monitorsById = new Map(monitors.map((m) => [m.id, m]));
  const publicById = new Map((publicPage?.monitors ?? []).map((m) => [m.id, m]));
  const historyById = new Map((publicHistory?.monitors ?? []).map((m) => [m.id, m]));

  return selected.flatMap((id): ThemeMonitor[] => {
    const m = monitorsById.get(id);
    if (!m) return [];
    const pub = publicById.get(id);
    const hist = historyById.get(id);
    const groupId = assignments[id] ?? null;
    const status = pub?.status ?? m.status;
    const draft = overrides?.[id];
    const displayName = draft
      ? draft.displayName.trim() || null
      : (pub?.displayName ?? null);
    const description = draft
      ? draft.description.trim() || null
      : (pub?.description ?? null);

    if (pub) {
      const history: ThemeMonitorHistory = hist
        ? { uptime90d: hist.uptime90d, daily: hist.daily }
        : synthesizedHistory(id, status);
      return [
        {
          id: m.id,
          name: m.name,
          displayName,
          description,
          status,
          groupId,
          isInMaintenance: pub.isInMaintenance ?? false,
          uptime24h: pub.uptime24h,
          lastCheckedAt: pub.lastCheckedAt,
          recentChecks: pub.recentChecks,
          history,
        },
      ];
    }

    const synthesized = synthesizedMonitor(id, m.name, m.status);
    return [{ ...synthesized, displayName, description, groupId }];
  });
}

/** Groups for the preview in display order, with member ids derived from assignments. */
export function buildPreviewGroups(
  groups: PreviewGroup[],
  selected: string[],
  assignments: Record<string, string | null>,
): ThemeGroup[] {
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    monitorIds: selected.filter((id) => assignments[id] === g.id),
  }));
}

export function buildPreviewIncidents(publicHistory?: PublicHistory | null): ThemeIncidentPage {
  return publicHistory?.incidents ?? fallbackPreviewIncidents();
}

export function buildPreviewMaintenanceNotices(
  publicHistory?: PublicHistory | null,
): ThemeMaintenanceNotice[] {
  return publicHistory?.maintenance ?? createSampleMaintenanceNotices();
}

export function buildPreviewThemeProps(input: {
  name: string;
  slug: string;
  logoUrl: string | null;
  accentColor: string;
  backgroundColor: string;
  announcement: string;
  showUpcomingMaintenance: boolean;
  upcomingMaintenance: ThemeUpcomingWindow[];
  monitors: ThemeMonitor[];
  groups: ThemeGroup[];
  order?: string[];
  incidents: ThemeIncidentPage;
  maintenanceNotices?: ThemeMaintenanceNotice[];
  theme: StatusPageThemeId;
  mode: StatusPageThemeMode;
}): StatusPageThemeProps {
  return {
    slug: input.slug || "your-page",
    name: input.name,
    logoUrl: input.logoUrl,
    accentColor: input.accentColor || null,
    backgroundColor: input.backgroundColor || null,
    announcement: input.announcement,
    theme: input.theme,
    mode: input.mode,
    monitors: input.monitors,
    groups: input.groups,
    order: input.order,
    showUpcomingMaintenance: input.showUpcomingMaintenance,
    upcomingMaintenance: input.showUpcomingMaintenance ? input.upcomingMaintenance : [],
    maintenanceNotices: input.maintenanceNotices ?? [],
    incidents: input.incidents,
    feedUrl: `/${input.slug || "your-page"}/feed.xml`,
    atomUrl: `/${input.slug || "your-page"}/atom.xml`,
    badgeUrl: `/${input.slug || "your-page"}/badge.svg`,
    preview: true,
  };
}

// ---- editor state helpers -------------------------------------------------

/** Preview mode starts from an explicit saved appearance override; system defaults to light. */
export function resolvePreviewMode(
  themeMode: StatusPageThemeMode | string | null | undefined,
  systemPrefersDark = false,
): "light" | "dark" {
  if (themeMode === "light" || themeMode === "dark") return themeMode;
  return systemPrefersDark ? "dark" : "light";
}

/** Move `dragId` to the slot `overId` currently occupies (no-op when absent). */
export function moveTo(list: string[], dragId: string, overId: string): string[] {
  const from = list.indexOf(dragId);
  const to = list.indexOf(overId);
  if (from === -1 || to === -1 || from === to) return list;
  const next = [...list];
  next.splice(from, 1);
  next.splice(to, 0, dragId);
  return next;
}

/**
 * Initial shared top-level order. New servers return unique positions across
 * groups and monitors (so both interleave); legacy payloads collide and fall
 * back to groups-first — the same rule the public page applies.
 */
export function buildInitialOrder(
  monitorIds: string[],
  assignments: Record<string, string | null>,
  groups: PreviewGroup[],
  publicPage: PublicPage | null,
): string[] {
  const groupIds = new Set(groups.map((g) => g.id));
  const monitorPosition = new Map<string, number>();
  for (const m of publicPage?.monitors ?? []) {
    if (typeof m.position === "number") monitorPosition.set(m.id, m.position);
  }
  const groupPosition = new Map<string, number>();
  for (const g of groups) {
    const pub = publicPage?.groups?.find((x) => x.id === g.id);
    groupPosition.set(g.id, pub?.position ?? groups.indexOf(g));
  }

  const items = [
    ...groups.map((g) => ({ id: g.id, position: groupPosition.get(g.id) ?? 0 })),
    ...monitorIds
      .filter((id) => !(assignments[id] && groupIds.has(assignments[id]!)))
      .map((id, index) => ({ id, position: monitorPosition.get(id) ?? index })),
  ];
  const sharedOrdering = new Set(items.map((i) => i.position)).size === items.length;
  const ordered = sharedOrdering ? [...items].sort((a, b) => a.position - b.position) : items;
  return ordered.map((i) => i.id);
}

/** Flattened display order sent to the API: each group, then its members. */
export function flattenedOrder(
  order: string[],
  selected: string[],
  groups: PreviewGroup[],
  assignments: Record<string, string | null>,
): string[] {
  const groupIds = new Set(groups.map((g) => g.id));
  const placed = new Set<string>();
  const flat: string[] = [];
  for (const itemId of order) {
    if (groupIds.has(itemId)) {
      flat.push(itemId);
      placed.add(itemId);
      for (const monitorId of selected) {
        if (assignments[monitorId] === itemId) {
          flat.push(monitorId);
          placed.add(monitorId);
        }
      }
    } else if (selected.includes(itemId)) {
      flat.push(itemId);
      placed.add(itemId);
    }
  }
  // safety net: never drop a monitor or group the order state missed
  for (const monitorId of selected) {
    if (!placed.has(monitorId)) {
      flat.push(monitorId);
      placed.add(monitorId);
    }
  }
  for (const g of groups) {
    if (!placed.has(g.id)) {
      flat.push(g.id);
      placed.add(g.id);
    }
  }
  return flat;
}

export interface DesignerDraftState {
  name: string;
  slug?: string;
  monitorIds: string[];
  accentColor: string;
  backgroundColor: string;
  announcement: string;
  showUpcomingMaintenance: boolean;
  autoAnnounceMaintenance?: boolean;
  theme: StatusPageThemeId;
  themeMode: StatusPageThemeMode;
  monitorOverrides?: Array<{ monitorId: string; displayName: string | null; description: string | null }>;
  groups?: PreviewGroup[];
  assignments?: Record<string, string | null>;
  order?: string[];
}

/** POST /v1/status-pages body (theme + mode are accepted at create time). */
export function buildCreatePayload(state: DesignerDraftState) {
  const slug = state.slug?.trim();
  return {
    name: state.name,
    ...(slug ? { slug } : {}),
    monitorIds: state.monitorIds,
    theme: state.theme,
    themeMode: state.themeMode,
    ...(state.autoAnnounceMaintenance !== undefined
      ? { autoAnnounceMaintenance: state.autoAnnounceMaintenance }
      : {}),
  };
}

/** PATCH /v1/status-pages/:id body used right after create for branding fields. */
export function buildCreateBrandingPatch(state: DesignerDraftState) {
  const hasOverrides = state.monitorOverrides?.some((o) => o.displayName || o.description);
  return {
    accentColor: state.accentColor || null,
    backgroundColor: state.backgroundColor || null,
    announcement: state.announcement.trim() || null,
    showUpcomingMaintenance: state.showUpcomingMaintenance,
    ...(state.autoAnnounceMaintenance !== undefined
      ? { autoAnnounceMaintenance: state.autoAnnounceMaintenance }
      : {}),
    ...(hasOverrides ? { monitorOverrides: state.monitorOverrides } : {}),
  };
}

/** PATCH /v1/status-pages/:id body for the edit designer save. */
export function buildUpdatePayload(state: DesignerDraftState) {
  return {
    name: state.name,
    monitorIds: state.monitorIds,
    assignments: state.monitorIds.map((monitorId) => ({
      monitorId,
      groupId: state.assignments?.[monitorId] ?? null,
    })),
    order: flattenedOrder(
      state.order ?? [],
      state.monitorIds,
      state.groups ?? [],
      state.assignments ?? {},
    ),
    accentColor: state.accentColor || null,
    backgroundColor: state.backgroundColor || null,
    announcement: state.announcement.trim() || null,
    showUpcomingMaintenance: state.showUpcomingMaintenance,
    ...(state.autoAnnounceMaintenance !== undefined
      ? { autoAnnounceMaintenance: state.autoAnnounceMaintenance }
      : {}),
    ...(state.monitorOverrides ? { monitorOverrides: state.monitorOverrides } : {}),
    theme: state.theme,
    themeMode: state.themeMode,
  };
}
