/**
 * RSS 2.0 feed generation for public status pages — pure functions, no
 * dependencies. RSS over Atom because it is the most widely supported feed
 * format in existing readers (including legacy/desktop ones) and every
 * required element here (title, link, pubDate, guid, description) maps
 * directly onto incident data.
 */

/** Incidents per feed (most recent, open + resolved). */
export const FEED_LIMIT = 30;

export interface FeedIncident {
  id: string;
  monitorName: string;
  message: string | null;
  /** ISO (UTC). */
  startedAt: string;
  /** ISO (UTC), null while the incident is ongoing. */
  resolvedAt: string | null;
  /** Root-cause summary (public when present). */
  rootCause?: string | null;
  /**
   * ISO timestamp when a public postmortem was published; null/absent when
   * there is none. Only the link is included in the feed — the postmortem body
   * lives on its dedicated public content page and private postmortems never
   * appear here.
   */
  postmortemPublishedAt?: string | null;
}

/** Published maintenance notice projection used by the feed. */
export interface FeedMaintenanceNotice {
  id: string;
  name: string;
  /** Occurrence window start/end ISO (UTC). */
  startsAt: string;
  endsAt: string;
  /** When the start notice was published. */
  announcedAt: string;
  /** When the end/resolved notice was published; null while unresolved. */
  resolvedAt: string | null;
}

export interface FeedInput {
  pageName: string;
  slug: string;
  /** Absolute public base URL of the statuspage app (STATUSPAGE_PUBLIC_URL). */
  publicUrlBase: string | null;
  incidents: FeedIncident[];
  /** Published maintenance notices (start + optional end item each). */
  maintenance?: FeedMaintenanceNotice[];
  /** Clock injection for tests; defaults to now. */
  now?: Date;
}

/** Escapes XML special characters for element/attribute text. */
export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * RFC-822 date string (RSS 2.0 requires it), e.g.
 * "Wed, 02 Dec 2026 09:00:00 GMT". `Date.toUTCString()` produces exactly
 * this format (RFC-7231 IMF-fixdate, which is RFC-822 compatible).
 */
export function toRfc822(date: Date): string {
  return date.toUTCString();
}

/** Compact human duration for feed descriptions: "2d 3h", "45m", "12s". */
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
 * The page's public URL. Absolute when a public base URL is configured;
 * otherwise a relative self-link (documented in the README: RSS readers
 * require an absolute link to resolve the channel correctly — deployers
 * should set STATUSPAGE_PUBLIC_URL).
 */
export function statusPageUrl(slug: string, publicUrlBase: string | null): string {
  const base = publicUrlBase?.replace(/\/+$/, "");
  return `${base ?? ""}/${encodeURIComponent(slug)}`;
}

function itemTitle(incident: FeedIncident): string {
  // Open incidents carry the failure message; resolved ones announce the recovery.
  const suffix = incident.resolvedAt
    ? "monitoring resumed"
    : incident.message?.trim() || "incident opened";
  return `${incident.monitorName}: ${suffix}`;
}

function itemDescription(incident: FeedIncident, pageUrl: string): string {
  const start = new Date(incident.startedAt);
  const end = incident.resolvedAt ? new Date(incident.resolvedAt) : null;
  const durationMs = (end ?? new Date()).getTime() - start.getTime();
  const status = end ? "resolved" : "ongoing";
  const lines = [
    `Status: ${status}`,
    `Started: ${start.toISOString()}`,
    end ? `Ended: ${end.toISOString()}` : "Ongoing",
    `Duration: ${formatDuration(durationMs)}`,
  ];
  if (incident.message?.trim()) {
    lines.push("", incident.message.trim());
  }
  if (incident.rootCause?.trim()) {
    lines.push("", `Root cause: ${incident.rootCause.trim()}`);
  }
  if (incident.postmortemPublishedAt) {
    lines.push("", `Postmortem: ${pageUrl}/postmortems/${encodeURIComponent(incident.id)}`);
  }
  return lines.join("\n");
}

function maintenanceItemDescription(
  notice: FeedMaintenanceNotice,
  event: "started" | "completed",
): string {
  const lines = [
    `Status: maintenance ${event}`,
    `Window: ${notice.startsAt} → ${notice.endsAt}`,
    `Duration: ${formatDuration(new Date(notice.endsAt).getTime() - new Date(notice.startsAt).getTime())}`,
  ];
  if (event === "completed" && notice.resolvedAt) {
    lines.push(`Ended: ${notice.resolvedAt}`);
  }
  return lines.join("\n");
}

/**
 * Builds the complete RSS 2.0 document for a status page's incident feed.
 * Items are newest first (pubDate = resolvedAt when resolved, else startedAt,
 * guid = incident id). lastBuildDate is the newest item's date, or now for
 * an empty feed.
 */
interface FeedEntry {
  date: Date;
  guid: string;
  title: string;
  description: string;
}

export function buildStatusFeedRss(input: FeedInput): string {
  const pageUrl = statusPageUrl(input.slug, input.publicUrlBase);
  const entries: FeedEntry[] = [
    ...input.incidents.map((incident) => ({
      date: new Date(incident.resolvedAt ?? incident.startedAt),
      guid: incident.id,
      title: itemTitle(incident),
      description: itemDescription(incident, pageUrl),
    })),
    ...(input.maintenance ?? []).flatMap((notice): FeedEntry[] => {
      const entries: FeedEntry[] = [
        {
          date: new Date(notice.announcedAt),
          guid: `${notice.id}:maintenance-started`,
          title: `${notice.name}: scheduled maintenance`,
          description: maintenanceItemDescription(notice, "started"),
        },
      ];
      if (notice.resolvedAt) {
        entries.push({
          date: new Date(notice.resolvedAt),
          guid: `${notice.id}:maintenance-completed`,
          title: `${notice.name}: maintenance completed`,
          description: maintenanceItemDescription(notice, "completed"),
        });
      }
      return entries;
    }),
  ]
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, FEED_LIMIT);

  const newest = entries[0];
  const lastBuildDate = toRfc822(newest ? newest.date : (input.now ?? new Date()));

  const items = entries
    .map((entry) =>
      [
        "    <item>",
        `      <title>${escapeXml(entry.title)}</title>`,
        `      <link>${escapeXml(pageUrl)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(entry.guid)}</guid>`,
        `      <pubDate>${toRfc822(entry.date)}</pubDate>`,
        `      <description>${escapeXml(entry.description)}</description>`,
        "    </item>",
      ].join("\n"),
    )
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    `    <title>${escapeXml(input.pageName)}</title>`,
    `    <link>${escapeXml(pageUrl)}</link>`,
    `    <description>${escapeXml(`Service status updates for ${input.pageName}`)}</description>`,
    "    <language>en</language>",
    `    <lastBuildDate>${lastBuildDate}</lastBuildDate>`,
    ...(items ? [items] : []),
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
