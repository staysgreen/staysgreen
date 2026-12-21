/**
 * Public status-page syndication feeds (RSS 2.0 + Atom 1.0) — pure functions,
 * no dependencies. Incidents remain the primary entries (the 30 most recent
 * incidents, open + resolved) alongside published maintenance notices,
 * active/upcoming maintenance occurrences, announcements and incident
 * timeline updates. Ordering is deterministic with stable dates and guids.
 */

/** Incidents per feed (most recent, open + resolved). */
export const FEED_LIMIT = 30;
/** Incident timeline updates emitted as their own entries (newest first). */
export const FEED_UPDATE_LIMIT = 30;

export interface FeedIncidentUpdate {
  /** Timeline entry id when available (stable guid); fallback hash otherwise. */
  id?: string;
  status: string;
  message: string;
  /** ISO (UTC). */
  createdAt: string;
  authorName?: string | null;
}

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
  /** "performance" = degraded response-time incident; "availability" = down. */
  kind?: "availability" | "performance";
  /** Timeline updates, oldest→newest (or any order; the builder sorts). */
  updates?: FeedIncidentUpdate[];
}

/** Published maintenance notice projection used by the feed (auto announcements). */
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

/** Active/upcoming maintenance occurrence (projected window schedule). */
export interface FeedMaintenance {
  windowId: string;
  name: string;
  /** ISO (UTC) bounds of the concrete occurrence. */
  startsAt: string;
  endsAt: string;
  recurrence: string;
  status: "active" | "upcoming";
}

export interface FeedInput {
  pageName: string;
  slug: string;
  /** Absolute public base URL of the statuspage app (STATUSPAGE_PUBLIC_URL). */
  publicUrlBase: string | null;
  incidents: FeedIncident[];
  /** Published maintenance notices (start + optional end item each). */
  maintenance?: FeedMaintenanceNotice[];
  /** Active/upcoming maintenance occurrences for the page's monitors. */
  occurrences?: FeedMaintenance[];
  /** Page announcement banner text (null/blank = no entry). */
  announcement?: string | null;
  /** Stable timestamp for the announcement entry (page createdAt). */
  announcementAt?: string | null;
  /** Clock injection for tests; defaults to now. */
  now?: Date;
}

/** Escapes XML special characters and strips characters illegal in XML 1.0. */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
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

/** Deterministic short hash used for stable fallback guids. */
export function stableHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function atomUrn(kind: string, id: string): string {
  return `urn:staysgreen:${kind}:${encodeURIComponent(id)}`;
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function incidentDate(incident: FeedIncident): Date {
  return parseDate(incident.resolvedAt) ?? parseDate(incident.startedAt) ?? new Date(0);
}

function updateDate(update: FeedIncidentUpdate): Date {
  return parseDate(update.createdAt) ?? new Date(0);
}

function sortedUpdates(incident: FeedIncident): FeedIncidentUpdate[] {
  return [...(incident.updates ?? [])].sort(
    (a, b) =>
      updateDate(a).getTime() - updateDate(b).getTime() ||
      (a.id ?? "").localeCompare(b.id ?? "") ||
      a.status.localeCompare(b.status) ||
      a.message.localeCompare(b.message),
  );
}

function updateStableId(update: FeedIncidentUpdate): string {
  if (update.id) return update.id;
  return stableHash(
    [update.createdAt, update.status, update.message, update.authorName ?? ""].join("|"),
  );
}

function itemTitle(incident: FeedIncident): string {
  // Open incidents carry the failure message; resolved ones announce the recovery.
  const suffix = incident.resolvedAt
    ? "monitoring resumed"
    : incident.message?.trim() || "incident opened";
  return `${incident.monitorName}: ${suffix}`;
}

function itemDescription(incident: FeedIncident, pageUrl: string, reference: Date): string {
  const start = parseDate(incident.startedAt) ?? new Date(0);
  const end = parseDate(incident.resolvedAt);
  const durationMs = (end ?? reference).getTime() - start.getTime();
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
  const updates = sortedUpdates(incident);
  if (updates.length > 0) {
    lines.push("", "Updates:");
    for (const u of updates) {
      const author = u.authorName?.trim() ? ` (${u.authorName.trim()})` : "";
      lines.push(`- ${u.createdAt} [${u.status}]${author}: ${u.message}`);
    }
  }
  return lines.join("\n");
}

function updateDescription(incident: FeedIncident, update: FeedIncidentUpdate): string {
  const lines = [
    `Status: ${update.status}`,
    `Updated: ${update.createdAt}`,
    `Incident: ${incident.monitorName} (${incident.resolvedAt ? "resolved" : "ongoing"})`,
    `Started: ${incident.startedAt}`,
  ];
  if (update.authorName?.trim()) lines.push(`Author: ${update.authorName.trim()}`);
  lines.push("", update.message);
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

function maintenanceDescription(maintenance: FeedMaintenance): string {
  return [
    `Status: ${maintenance.status}`,
    `Starts: ${maintenance.startsAt}`,
    `Ends: ${maintenance.endsAt}`,
    `Recurrence: ${maintenance.recurrence}`,
  ].join("\n");
}

type FeedItemKind = "incident" | "incident-update" | "maintenance" | "announcement";

interface FeedItem {
  kind: FeedItemKind;
  /** Stable RSS guid (existing incidents keep their incident id). */
  guid: string;
  /** Stable Atom entry id (URN). */
  atomId: string;
  title: string;
  description: string;
  link: string;
  date: Date;
}

function buildFeedItems(input: FeedInput): FeedItem[] {
  const pageUrl = statusPageUrl(input.slug, input.publicUrlBase);
  const reference = input.now ?? new Date();
  const items: FeedItem[] = [];

  const incidents = [...input.incidents]
    .sort(
      (a, b) =>
        incidentDate(b).getTime() - incidentDate(a).getTime() ||
        a.id.localeCompare(b.id),
    )
    .slice(0, FEED_LIMIT);

  const updateItems: FeedItem[] = [];
  for (const incident of incidents) {
    items.push({
      kind: "incident",
      guid: incident.id,
      atomId: atomUrn("incident", incident.id),
      title: itemTitle(incident),
      description: itemDescription(incident, pageUrl, reference),
      link: pageUrl,
      date: incidentDate(incident),
    });
    for (const update of incident.updates ?? []) {
      const updateId = updateStableId(update);
      updateItems.push({
        kind: "incident-update",
        guid: `${incident.id}:update:${updateId}`,
        atomId: atomUrn("incident-update", `${incident.id}:${updateId}`),
        title: `${incident.monitorName}: ${update.status}`,
        description: updateDescription(incident, update),
        link: pageUrl,
        date: updateDate(update),
      });
    }
  }
  updateItems.sort(
    (a, b) => b.date.getTime() - a.date.getTime() || a.guid.localeCompare(b.guid),
  );
  items.push(...updateItems.slice(0, FEED_UPDATE_LIMIT));

  // Published maintenance notices (automatic start/completed announcements).
  const noticeWindows = new Set<string>();
  for (const notice of input.maintenance ?? []) {
    noticeWindows.add(`${notice.startsAt}|${notice.endsAt}`);
    items.push({
      kind: "maintenance",
      guid: `${notice.id}:maintenance-started`,
      atomId: atomUrn("maintenance", `${notice.id}:maintenance-started`),
      title: `${notice.name}: scheduled maintenance`,
      description: maintenanceItemDescription(notice, "started"),
      link: pageUrl,
      date: new Date(notice.announcedAt),
    });
    if (notice.resolvedAt) {
      items.push({
        kind: "maintenance",
        guid: `${notice.id}:maintenance-completed`,
        atomId: atomUrn("maintenance", `${notice.id}:maintenance-completed`),
        title: `${notice.name}: maintenance completed`,
        description: maintenanceItemDescription(notice, "completed"),
        link: pageUrl,
        date: new Date(notice.resolvedAt),
      });
    }
  }

  // Active/upcoming maintenance occurrences (skip windows already announced above).
  for (const maintenance of input.occurrences ?? []) {
    if (noticeWindows.has(`${maintenance.startsAt}|${maintenance.endsAt}`)) continue;
    const date = parseDate(maintenance.startsAt) ?? reference;
    items.push({
      kind: "maintenance",
      guid: `maintenance:${maintenance.windowId}:${maintenance.startsAt}`,
      atomId: atomUrn("maintenance", `${maintenance.windowId}:${maintenance.startsAt}`),
      title: `${maintenance.status === "active" ? "Maintenance in progress" : "Scheduled maintenance"}: ${maintenance.name}`,
      description: maintenanceDescription(maintenance),
      link: pageUrl,
      date,
    });
  }

  const announcement = input.announcement?.trim();
  if (announcement) {
    const hash = stableHash(announcement);
    const date = parseDate(input.announcementAt) ?? reference;
    items.push({
      kind: "announcement",
      guid: `announcement:${input.slug}:${hash}`,
      atomId: atomUrn("announcement", `${input.slug}:${hash}`),
      title: `Announcement from ${input.pageName}`,
      description: announcement,
      link: pageUrl,
      date,
    });
  }

  // Newest first; guid breaks ties deterministically across requests.
  items.sort((a, b) => b.date.getTime() - a.date.getTime() || a.guid.localeCompare(b.guid));
  return items;
}

/**
 * Builds the complete RSS 2.0 document for a status page's feed. Existing
 * incident items keep their incident id as guid; enriched entries use stable
 * deterministic guids too. lastBuildDate is the newest item's date, or now
 * for an empty feed.
 */
export function buildStatusFeedRss(input: FeedInput): string {
  const pageUrl = statusPageUrl(input.slug, input.publicUrlBase);
  const items = buildFeedItems(input);
  const lastBuildDate = toRfc822(items[0]?.date ?? input.now ?? new Date());

  const rendered = items
    .map((item) =>
      [
        "    <item>",
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(item.link)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>`,
        `      <pubDate>${toRfc822(item.date)}</pubDate>`,
        `      <category>${escapeXml(item.kind)}</category>`,
        `      <description>${escapeXml(item.description)}</description>`,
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
    ...(rendered ? [rendered] : []),
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}

/**
 * Builds the complete Atom 1.0 document for the same content as the RSS feed.
 * Entry ids are stable URNs; dates are RFC 3339 (UTC); self/RSS alternates
 * are advertised in the feed head.
 */
export function buildStatusFeedAtom(input: FeedInput): string {
  const pageUrl = statusPageUrl(input.slug, input.publicUrlBase);
  const selfUrl = `${pageUrl}/atom.xml`;
  const rssUrl = `${pageUrl}/feed.xml`;
  const items = buildFeedItems(input);
  const updated = (items[0]?.date ?? input.now ?? new Date()).toISOString();

  const rendered = items
    .map((item) => {
      const iso = item.date.toISOString();
      return [
        "  <entry>",
        `    <title>${escapeXml(item.title)}</title>`,
        `    <id>${escapeXml(item.atomId)}</id>`,
        `    <link href="${escapeXml(item.link)}" rel="alternate" type="text/html"/>`,
        `    <updated>${iso}</updated>`,
        `    <published>${iso}</published>`,
        `    <category term="${escapeXml(item.kind)}"/>`,
        `    <summary type="text">${escapeXml(item.description)}</summary>`,
        "  </entry>",
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <title>${escapeXml(input.pageName)}</title>`,
    `  <subtitle>${escapeXml(`Service status updates for ${input.pageName}`)}</subtitle>`,
    `  <id>${escapeXml(atomUrn("status-page", input.slug))}</id>`,
    `  <link href="${escapeXml(pageUrl)}" rel="alternate" type="text/html"/>`,
    `  <link href="${escapeXml(selfUrl)}" rel="self" type="application/atom+xml"/>`,
    `  <link href="${escapeXml(rssUrl)}" rel="alternate" type="application/rss+xml"/>`,
    `  <updated>${updated}</updated>`,
    "  <author>",
    `    <name>${escapeXml(input.pageName)}</name>`,
    "  </author>",
    "  <generator>StaysGreen</generator>",
    ...(rendered ? [rendered] : []),
    "</feed>",
    "",
  ].join("\n");
}

/** Shared cache/CORS headers for public syndication feeds. */
export function feedHeaders(contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "cache-control": "public, max-age=60",
    "access-control-allow-origin": "*",
  };
}

export const RSS_CONTENT_TYPE = "application/rss+xml; charset=utf-8";
export const ATOM_CONTENT_TYPE = "application/atom+xml; charset=utf-8";
