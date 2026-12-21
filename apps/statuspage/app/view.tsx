import { notFound } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";
import { SubscribeForm } from "./subscribe-form";
import "./status.css";
import {
  deriveGroupStatus,
  groupStatusClass,
  groupStatusLabel,
  layoutGroups,
} from "./groups";
import { isPrimaryHost as matchesPrimaryHost, normalizeHost } from "./host";
import { forwardedClientHeaders } from "./server-ip";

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
  status: string;
  /** Optional public display name override; blank/missing falls back to name. */
  displayName?: string | null;
  /** Optional short public description shown under the component name. */
  description?: string | null;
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

/** Public component name: trimmed override when set, otherwise monitor.name. */
export function effectiveMonitorName(
  monitor: Pick<PublicMonitor, "name" | "displayName">,
): string {
  const override = monitor.displayName?.trim();
  return override ? override : monitor.name;
}

/** Public component description: trimmed override, null when empty. */
export function effectiveMonitorDescription(
  monitor: Pick<PublicMonitor, "description">,
): string | null {
  const description = monitor.description?.trim();
  return description ? description : null;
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

function statusBadge(status: string, isInMaintenance?: boolean) {
  // scheduled silence wins over a failing status on the public page
  if (isInMaintenance || status === "maintenance") {
    return <span className="sp-badge sp-maintenance">maintenance</span>;
  }
  const cls =
    status === "up"
      ? "ok"
      : status === "degraded"
        ? "degraded"
        : status === "down"
          ? "down"
          : "other";
  return <span className={`sp-badge sp-${cls}`}>{status || "unknown"}</span>;
}

/** Compact human duration: "2d 3h", "45m", "12s". */
function formatDuration(ms: number): string {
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
 * Public pages are read by visitors in every timezone, so the schedule must
 * not silently render in the viewer's local time: the fixed UTC stamp keeps
 * SSR output stable and the literal "UTC" suffix makes that contract visible.
 */
function formatUtcWindow(startsAt: string, endsAt: string): string {
  const stamp = (iso: string) => iso.slice(0, 16).replace("T", " ");
  const sameDay = startsAt.slice(0, 10) === endsAt.slice(0, 10);
  const end = sameDay ? endsAt.slice(11, 16) : stamp(endsAt);
  return `${stamp(startsAt)} → ${end} UTC`;
}

/** Bar color class for one daily bucket: clean / degraded / down / no data. */
function dayBarClass(uptime: number | null): string {
  if (uptime === null) return "sp-none";
  if (uptime >= 100) return "sp-ok";
  if (uptime <= 0) return "sp-fail";
  return "sp-degraded";
}

/** Renders one monitor's 90-day daily bar strip (gray = no data). */
function DailyBars({ daily }: { daily: DailyUptimePoint[] }) {
  if (daily.length === 0) {
    return (
      <div className="sp-bars sp-bars90">
        <div className="sp-bar sp-none" />
      </div>
    );
  }
  return (
    <div className="sp-bars sp-bars90">
      {daily.map((d) => (
        <div
          key={d.date}
          className={`sp-bar ${dayBarClass(d.uptime)}`}
          title={
            d.uptime === null
              ? `${d.date.slice(0, 10)} — no data`
              : `${d.date.slice(0, 10)} — ${d.uptime}% uptime`
          }
        />
      ))}
    </div>
  );
}

function MaintenanceNoticeCard({ notice }: { notice: PublicMaintenanceNotice }) {
  const completed = notice.status === "completed" || notice.resolvedAt !== null;
  return (
    <li className="sp-incident sp-maint-notice">
      <div className="sp-row-top">
        <span className="sp-name">{notice.name}</span>
        {completed ? (
          <span className="sp-badge sp-ok">completed</span>
        ) : (
          <span className="sp-badge sp-maintenance">maintenance</span>
        )}
      </div>
      <div className="sp-incident-msg">Scheduled maintenance</div>
      <div className="sp-muted sp-last">
        {formatUtcWindow(notice.startsAt, notice.endsAt)}
        {notice.resolvedAt
          ? ` · Completed ${new Date(notice.resolvedAt).toLocaleString()}`
          : ` · Announced ${new Date(notice.announcedAt).toLocaleString()}`}
      </div>
    </li>
  );
}

/** Shared renderer for slug pages and custom-domain hosts. */
export async function StatusPageView({
  page,
  history,
  basePath,
}: {
  page: PublicPage;
  history?: PublicHistory | null;
  /** URL prefix for links ("" on custom-domain root, "/<slug>" otherwise). */
  basePath?: string;
}) {
  const linkBase = basePath ?? `/${encodeURIComponent(page.slug)}`;
  const pageStatus = deriveGroupStatus(page.monitors);
  const allOk = pageStatus === "operational";
  const bannerClass =
    pageStatus === "partial_outage" || pageStatus === "major_outage"
      ? "sp-banner-down"
      : pageStatus === "degraded"
        ? "sp-banner-degraded"
        : pageStatus === "maintenance"
          ? "sp-banner-maintenance"
          : "sp-banner-ok";
  const bannerText =
    pageStatus === "partial_outage" || pageStatus === "major_outage"
      ? "Some systems are experiencing issues"
      : pageStatus === "degraded"
        ? "Some systems are experiencing degraded performance"
        : pageStatus === "maintenance"
          ? "Maintenance in progress — checks are running but no incidents will be raised"
          : "All systems operational";

  // history monitors by id (page.monitors is the display order)
  const historyById = new Map((history?.monitors ?? []).map((m) => [m.id, m]));
  const historyMonitors = page.monitors
    .map((m) => historyById.get(m.id))
    .filter((m): m is HistoryMonitor => Boolean(m));
  const displayNameByMonitorId = new Map(
    page.monitors.map((m) => [m.id, effectiveMonitorName(m)]),
  );

  // component groups (display order) + ungrouped monitors (page order)
  const layout = layoutGroups(page);

  /** One monitor row — identical markup for grouped and ungrouped rows. */
  function monitorRow(m: PublicMonitor): ReactNode {
    const hist = historyById.get(m.id);
    const description = effectiveMonitorDescription(m);
    return (
      <>
        <div className="sp-row-top">
          <span className="sp-name">{effectiveMonitorName(m)}</span>
          {statusBadge(m.status, m.isInMaintenance)}
          <span className="sp-uptime">
            {m.uptime24h !== null ? `${m.uptime24h}% uptime (24h)` : "no data yet"}
          </span>
        </div>
        {description ? <p className="sp-desc">{description}</p> : null}
        <div className="sp-bars">
          {m.recentChecks.length === 0 ? (
            <div className="sp-bar sp-none" />
          ) : (
            m.recentChecks.map((c, i) => (
              <div
                key={i}
                className={`sp-bar ${!c.ok ? "sp-fail" : c.slow ? "sp-degraded" : "sp-ok"}`}
                title={`${new Date(c.checkedAt).toLocaleString()} — ${
                  !c.ok ? "failed" : c.slow ? "slow (available)" : "ok"
                }`}
              />
            ))
          )}
        </div>
        {hist ? (
          <>
            <DailyBars daily={hist.daily} />
            <div className="sp-muted sp-last">
              {hist.uptime90d !== null ? `${hist.uptime90d}% uptime (90 days)` : "no 90-day data yet"}
            </div>
          </>
        ) : null}
        <div className="sp-muted sp-last">
          {m.lastCheckedAt ? `Last checked ${new Date(m.lastCheckedAt).toLocaleTimeString()}` : ""}
        </div>
      </>
    );
  }

  // overall 90-day summary for the header banner (average across monitors with data)
  const with90d = historyMonitors.filter((m) => m.uptime90d !== null);
  const overall90d =
    with90d.length > 0
      ? Math.round((with90d.reduce((sum, m) => sum + (m.uptime90d ?? 0), 0) / with90d.length) * 100) / 100
      : null;

  const incidents = history?.incidents;
  const incidentItems = incidents?.items ?? [];
  const page0 = incidents?.page ?? 1;
  const maintenanceNotices = history?.maintenance ?? [];
  const timeline: Array<
    | { kind: "incident"; at: number; incident: PublicIncident }
    | { kind: "maintenance"; at: number; notice: PublicMaintenanceNotice }
  > = [
    ...incidentItems.map((incident) => ({
      kind: "incident" as const,
      at: new Date(incident.startedAt).getTime(),
      incident,
    })),
    // Notices are not paginated; show them alongside the newest incidents.
    ...(page0 === 1
      ? maintenanceNotices.map((notice) => ({
          kind: "maintenance" as const,
          at: new Date(notice.startsAt).getTime(),
          notice,
        }))
      : []),
  ].sort((a, b) => b.at - a.at);

  // branding overrides (CSS custom props consumed by status.css)
  const accent = page.accentColor?.trim();
  const background = page.backgroundColor?.trim();
  const style = {
    ...(accent ? ({ "--sp-accent": accent } as CSSProperties) : {}),
    ...(background ? ({ "--sp-bg": background } as CSSProperties) : {}),
  };

  return (
    <main className="sp-container" style={style}>
      <div className="sp-header">
        {page.logoUrl ? (
          // relative paths are branding file proxy paths — served by this app
          // (same origin) via /v1/public/files/*; absolute URLs pass through
          <img src={page.logoUrl} alt={page.name} className="sp-logo" />
        ) : null}
        <h1 className="sp-title">{page.name}</h1>
      </div>

      <div className={`sp-banner ${bannerClass}`}>
        {bannerText}
        {allOk && overall90d !== null ? (
          <span className="sp-banner-sub">90-day uptime {overall90d}%</span>
        ) : null}
      </div>

      {/* announcement banner — plain text, visually distinct from the maintenance banner */}
      {page.announcement ? <div className="sp-banner sp-banner-info">{page.announcement}</div> : null}

      {page.monitors.length === 0 ? (
        <p className="sp-muted">No monitors published on this page yet.</p>
      ) : (
        <ul className="sp-list">
          {layout.items.map((item) =>
            item.type === "group" ? (
              <li key={item.id} className="sp-group" data-status={item.status}>
                <div className="sp-group-head">
                  <span className="sp-group-name">{item.name}</span>
                  <span
                    className={`sp-badge ${groupStatusClass(item.status)}`}
                    data-status={item.status}
                  >
                    {groupStatusLabel(item.status)}
                  </span>
                </div>
                <ul className="sp-group-list">
                  {item.monitors.map((m) => (
                    <li key={m.id} className="sp-row">{monitorRow(m)}</li>
                  ))}
                </ul>
              </li>
            ) : (
              <li key={item.monitor.id} className="sp-row">{monitorRow(item.monitor)}</li>
            ),
          )}
        </ul>
      )}

      {/* upcoming maintenance — hidden unless the workspace enables the toggle */}
      {page.showUpcomingMaintenance && (page.upcomingMaintenance?.length ?? 0) > 0 ? (
        <section className="sp-upcoming">
          <h2 className="sp-section-title">Scheduled maintenance</h2>
          <ul className="sp-window-list">
            {page.upcomingMaintenance!.map((w) => (
              <li key={w.windowId} className="sp-window">
                <div className="sp-row-top">
                  <span className="sp-name">{w.name}</span>
                  {w.recurrence === "weekly" ? <span className="sp-chip">weekly</span> : null}
                </div>
                <div className="sp-muted sp-last">{formatUtcWindow(w.startsAt, w.endsAt)}</div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="sp-incidents">
        <h2 className="sp-section-title">Incident &amp; maintenance history</h2>
        {timeline.length === 0 ? (
          <p className="sp-muted">No incidents or maintenance recorded.</p>
        ) : (
          <ul className="sp-incident-list">
            {timeline.map((item) => {
              if (item.kind === "maintenance") {
                return <MaintenanceNoticeCard key={`notice-${item.notice.id}`} notice={item.notice} />;
              }
              const inc = item.incident;
              const start = new Date(inc.startedAt);
              const end = inc.resolvedAt ? new Date(inc.resolvedAt) : null;
              const durationMs = (end ?? new Date()).getTime() - start.getTime();
              return (
                <li key={inc.id} className="sp-incident">
                  <div className="sp-row-top">
                    <span className="sp-name">
                      {displayNameByMonitorId.get(inc.monitorId) ?? inc.monitorName}
                    </span>
                    {inc.kind === "performance" ? (
                      <span className="sp-badge sp-degraded">performance</span>
                    ) : null}
                    {end ? (
                      <span className="sp-badge sp-ok">resolved</span>
                    ) : (
                      <span className="sp-badge sp-down">ongoing</span>
                    )}
                  </div>
                  {inc.message ? <div className="sp-incident-msg">{inc.message}</div> : null}
                  {inc.rootCause ? (
                    <div className="sp-root-cause">
                      <span className="sp-meta-label">Root cause</span>
                      <p>{inc.rootCause}</p>
                    </div>
                  ) : null}
                  {inc.updates && inc.updates.length > 0 ? (
                    <ol className="sp-updates">
                      {inc.updates.map((u, idx) => (
                        <li key={idx} className="sp-update">
                          <div className="sp-update-head">
                            <span
                              className="sp-badge sp-update-chip"
                              style={{
                                background:
                                  u.status === "investigating"
                                    ? "#e5484d"
                                    : u.status === "identified"
                                      ? "#b45309"
                                      : u.status === "monitoring"
                                        ? "#6478f0"
                                        : "#1db584",
                              }}
                            >
                              {u.status}
                            </span>
                            <span className="sp-update-time">{new Date(u.createdAt).toLocaleString()}</span>
                            {u.authorName ? <span className="sp-update-author">{u.authorName}</span> : null}
                          </div>
                          <div className="sp-update-msg">{u.message}</div>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                  {inc.postmortemPublishedAt ? (
                    <div className="sp-postmortem-link-row">
                      <a
                        className="sp-postmortem-link"
                        href={`${linkBase}/postmortems/${encodeURIComponent(inc.id)}`}
                      >
                        Read the postmortem <span aria-hidden="true">→</span>
                      </a>
                      <span className="sp-muted">
                        Published {new Date(inc.postmortemPublishedAt).toLocaleString()}
                      </span>
                    </div>
                  ) : null}
                  <div className="sp-muted sp-last">
                    {start.toLocaleString()} → {end ? end.toLocaleString() : "ongoing"} ·{" "}
                    {formatDuration(durationMs)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {incidentItems.length > 0 && (page0 > 1 || incidents?.hasMore) ? (
          <div className="sp-pagination">
            {page0 > 1 ? (
              <a className="sp-page-link" href={`?page=${page0 - 1}`}>
                ← Newer
              </a>
            ) : (
              <span />
            )}
            {incidents?.hasMore ? (
              <a className="sp-page-link" href={`?page=${page0 + 1}`}>
                Older →
              </a>
            ) : null}
          </div>
        ) : null}
      </section>

      <SubscribeForm slug={page.slug} />

      <footer className="sp-footer">
        <a href={`${linkBase}/feed.xml`}>RSS feed</a>
        <span aria-hidden="true">·</span>
        <a href={`${linkBase}/atom.xml`}>Atom feed</a>
      </footer>
    </main>
  );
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
