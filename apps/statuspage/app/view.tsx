import { notFound } from "next/navigation";
import {
  buildStatusPageThemeProps,
  effectiveMonitorDescription,
  effectiveMonitorName,
  StatusPageTheme,
} from "@staysgreen/status-page-themes";
import { isPrimaryHost as matchesPrimaryHost, normalizeHost } from "./host";
import { forwardedClientHeaders } from "./server-ip";

export { effectiveMonitorDescription, effectiveMonitorName };

export const dynamic = "force-dynamic";
export const revalidate = 0;

const API_URL = process.env.API_URL ?? "http://localhost:3000";
/**
 * Hosts that serve the statuspage app itself (landing/placeholder).
 * Any other Host is treated as a potential custom domain and resolved
 * against the API's public domain lookup.
 */
const PRIMARY_HOSTS = (process.env.PRIMARY_STATUSPAGE_DOMAINS ?? "")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

/** True when the host belongs to this app (primary domains or localhost). */
export function isPrimaryHost(host: string | null): boolean {
  return matchesPrimaryHost(host, PRIMARY_HOSTS);
}

export interface PublicCheck {
  ok: boolean;
  /** True when the check succeeded but exceeded the monitor's slow threshold. */
  slow?: boolean;
  checkedAt: string;
}

export interface PublicMonitor {
  id: string;
  name: string;
  /** Optional public display name override; blank/missing falls back to name. */
  displayName?: string | null;
  /** Optional short public description shown under the component name. */
  description?: string | null;
  status: string;
  /** Component group this monitor renders under (null/absent = ungrouped). */
  groupId?: string | null;
  /** Position in the page's shared group/monitor ordering. */
  position?: number;
  /** True while an active maintenance window silences this monitor. */
  isInMaintenance?: boolean;
  uptime24h: number | null;
  lastCheckedAt: string | null;
  recentChecks: PublicCheck[];
}

/** Component group as served by the public endpoint (display order). */
export interface PublicGroup {
  id: string;
  name: string;
  /** Member monitor ids in page order. */
  monitorIds: string[];
  /** Position in the page's shared group/monitor ordering. */
  position?: number;
}

export interface PublicPage {
  slug: string;
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  /** Info banner text; null/empty = no banner. */
  announcement?: string | null;
  /** Whether the public page lists upcoming maintenance windows. */
  showUpcomingMaintenance?: boolean;
  /** Whether maintenance start/end notices are published automatically. */
  autoAnnounceMaintenance?: boolean;
  /** Selected status page theme (classic | minimal | terminal | cards | warm). */
  theme?: string | null;
  /** Appearance override: system | light | dark. */
  themeMode?: string | null;
  upcomingMaintenance?: UpcomingWindow[];
  monitors: PublicMonitor[];
  groups?: PublicGroup[];
}

/** One projected future maintenance occurrence (from the API's public payload). */
export interface UpcomingWindow {
  windowId: string;
  name: string;
  startsAt: string;
  endsAt: string;
  recurrence: string;
}

export interface DailyUptimePoint {
  /** UTC day start ISO. */
  date: string;
  /** null when the day has no checks (gray slot). */
  uptime: number | null;
}

export interface HistoryMonitor {
  id: string;
  name: string;
  /** Aggregate uptime % over the whole history window (null = no data). */
  uptime90d: number | null;
  daily: DailyUptimePoint[];
}

export interface PublicIncidentUpdate {
  status: string;
  message: string;
  createdAt: string;
  /** Display name of the author; null = system entry (e.g. auto-resolve). */
  authorName: string | null;
}

export interface PublicIncident {
  id: string;
  monitorId: string;
  monitorName: string;
  /** "performance" = degraded response-time incident; "availability" = down. */
  kind?: "availability" | "performance";
  message: string | null;
  startedAt: string;
  /** null while the incident is ongoing. */
  resolvedAt: string | null;
  /** Root-cause summary (public when present). */
  rootCause?: string | null;
  /**
   * Timestamp when a public postmortem was published; null/absent when there is
   * none or it is private. The body is not inlined — the incident links to the
   * dedicated postmortem page when this is present.
   */
  postmortemPublishedAt?: string | null;
  /** Timeline entries oldest → newest (embedded by the history endpoint). */
  updates: PublicIncidentUpdate[];
}

/** One published maintenance announcement (start/pending completion). */
export interface PublicMaintenanceNotice {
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

export interface PublicHistory {
  monitors: HistoryMonitor[];
  /** Published maintenance notices for the page's monitors (newest first). */
  maintenance?: PublicMaintenanceNotice[];
  incidents: {
    items: PublicIncident[];
    page: number;
    pageSize: number;
    hasMore: boolean;
  };
}

/** Dedicated public postmortem content page payload. */
export interface PublicPostmortem {
  slug: string;
  pageName: string;
  logoUrl: string | null;
  accentColor: string | null;
  backgroundColor: string | null;
  incidentId: string;
  monitorId: string;
  monitorName: string;
  message: string | null;
  rootCause: string | null;
  startedAt: string;
  resolvedAt: string | null;
  postmortem: string;
  postmortemPublishedAt: string;
}

/**
 * Shared renderer for slug pages and custom-domain hosts. Maps the public API
 * payload + history onto the shared theme props and renders the selected theme
 * from @staysgreen/status-page-themes.
 */
export function StatusPageView({
  page,
  history,
  basePath,
}: {
  page: PublicPage;
  history?: PublicHistory | null;
  /** URL prefix for links ("" on custom-domain root, "/<slug>" otherwise). */
  basePath?: string;
}) {
  return <StatusPageTheme {...buildStatusPageThemeProps(page, history, { basePath })} />;
}

export async function fetchPublicPage(slug: string): Promise<PublicPage | null> {
  const res = await fetch(`${API_URL}/v1/public/status-pages/${encodeURIComponent(slug)}`, {
    cache: "no-store",
    headers: await forwardedClientHeaders(),
  });
  if (!res.ok) return null;
  return (await res.json()) as PublicPage;
}

/** Past incidents + 90-day daily uptime; null = history unavailable (page still renders). */
export async function fetchPublicHistory(slug: string, page = 1): Promise<PublicHistory | null> {
  const res = await fetch(
    `${API_URL}/v1/public/status-pages/${encodeURIComponent(slug)}/history?page=${page}`,
    { cache: "no-store", headers: await forwardedClientHeaders() },
  );
  if (!res.ok) return null;
  return (await res.json()) as PublicHistory;
}

/** Dedicated public postmortem page payload; null = unavailable (404/API down). */
export async function fetchPublicPostmortem(
  slug: string,
  incidentId: string,
): Promise<PublicPostmortem | null> {
  const res = await fetch(
    `${API_URL}/v1/public/status-pages/${encodeURIComponent(slug)}/postmortems/${encodeURIComponent(incidentId)}`,
    { cache: "no-store" },
  );
  if (!res.ok) return null;
  return (await res.json()) as PublicPostmortem;
}

/** Parses ?page= — anything invalid falls back to page 1. */
export function parseHistoryPage(value: string | undefined): number {
  const n = Number(value ?? "1");
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}

/** Resolves a custom host to its verified status page (null when unknown). */
export async function resolveHostToSlug(host: string | null): Promise<string | null> {
  if (isPrimaryHost(host)) return null;
  const normalized = normalizeHost(host);
  if (!normalized) return null;
  const res = await fetch(`${API_URL}/v1/public/domains/${encodeURIComponent(normalized)}`, {
    cache: "no-store",
    headers: await forwardedClientHeaders(),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { slug?: string };
  return body.slug ?? null;
}

export type FeedFormat = "rss" | "atom";

/**
 * Feed URL for <link rel="alternate"> discovery and page footer links:
 * absolute when STATUSPAGE_PUBLIC_URL is configured, else relative.
 */
export function feedUrlFor(slug: string, format: FeedFormat = "rss"): string {
  const base = process.env.STATUSPAGE_PUBLIC_URL?.replace(/\/+$/, "");
  const file = format === "atom" ? "atom.xml" : "feed.xml";
  return base
    ? `${base}/${encodeURIComponent(slug)}/${file}`
    : `/${encodeURIComponent(slug)}/${file}`;
}

/** Root feed URL (custom-domain hosts): absolute with base, else relative. */
export function rootFeedUrl(format: FeedFormat = "rss"): string {
  const base = process.env.STATUSPAGE_PUBLIC_URL?.replace(/\/+$/, "");
  const file = format === "atom" ? "atom.xml" : "feed.xml";
  return base ? `${base}/${file}` : `/${file}`;
}

async function fetchPublicFeed(slug: string, endpoint: "feed" | "atom"): Promise<string | null> {
  const res = await fetch(
    `${API_URL}/v1/public/status-pages/${encodeURIComponent(slug)}/${endpoint}`,
    {
      cache: "no-store",
      headers: await forwardedClientHeaders(),
    },
  );
  if (!res.ok) return null;
  return await res.text();
}

/**
 * Proxies the API's RSS 2.0 feed for a status page. Returns null when the
 * page/feed is unavailable (unknown slug or API down).
 */
export async function fetchPublicFeedRss(slug: string): Promise<string | null> {
  return fetchPublicFeed(slug, "feed");
}

/** Proxies the API's Atom 1.0 feed for a status page. */
export async function fetchPublicFeedAtom(slug: string): Promise<string | null> {
  return fetchPublicFeed(slug, "atom");
}

/**
 * Proxies the API's embeddable SVG status badge. Returns null when the
 * page/badge is unavailable (unknown slug or API down). `search` forwards
 * badge options (?style=&uptime=) from the incoming request.
 */
export async function fetchPublicBadgeSvg(slug: string, search: string): Promise<string | null> {
  const res = await fetch(
    `${API_URL}/v1/public/status-pages/${encodeURIComponent(slug)}/badge.svg${search}`,
    { cache: "no-store", headers: await forwardedClientHeaders() },
  );
  if (!res.ok) return null;
  return await res.text();
}

export { notFound };
