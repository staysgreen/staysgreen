import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "./ops";
import { maintenanceNotices, maintenanceWindows, type MaintenanceNotice, type MaintenanceWindow } from "./schema";

const WEEK_SECONDS = 604_800;

/**
 * Pure: is this window silencing `monitorId` at `now`?
 *
 * - scoping: NULL/empty monitorIds = every monitor in the workspace,
 *   otherwise the monitor must be listed
 * - "none": active between startsAt (inclusive) and endsAt (exclusive)
 * - "weekly": startsAt/endsAt are a weekly template — repeats every 7 days
 *   from the first start, same time-of-day and duration. `now` is injectable
 *   for fake-clock tests.
 */
export function isWindowActive(
  window: MaintenanceWindow,
  monitorId: string | null,
  now: Date,
): boolean {
  const nowSec = Math.floor(now.getTime() / 1000);
  const startSec = Math.floor(window.startsAt.getTime() / 1000);
  const endSec = Math.floor(window.endsAt.getTime() / 1000);
  const scoped = window.monitorIds != null && window.monitorIds.length > 0;
  if (scoped && (!monitorId || !window.monitorIds?.includes(monitorId))) return false;

  if (window.recurrence === "weekly") {
    if (nowSec < startSec) return false;
    return (nowSec - startSec) % WEEK_SECONDS < endSec - startSec;
  }
  return nowSec >= startSec && nowSec < endSec;
}

/**
 * Hot-path lookup for the check executor: answers "is this monitor silenced
 * right now" with a single indexed query (workspace index + uuid array
 * containment). Returns false when no active window matches.
 */
export async function isMonitorInMaintenance(
  db: Db,
  monitor: { id: string; workspaceId: string },
  now: Date = new Date(),
): Promise<boolean> {
  const at = now.toISOString();
  const result = await db.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM maintenance_windows
      WHERE workspace_id = ${monitor.workspaceId}
        AND (${monitor.id}::uuid = ANY (monitor_ids)
             OR monitor_ids IS NULL
             OR cardinality(monitor_ids) = 0)
        AND (
          (recurrence = 'none'
            AND starts_at <= ${at}::timestamptz
            AND ends_at > ${at}::timestamptz)
          OR (recurrence = 'weekly'
            AND starts_at <= ${at}::timestamptz
            AND ((extract(epoch FROM ${at}::timestamptz) - extract(epoch FROM starts_at))::bigint
                  % ${WEEK_SECONDS}::bigint)
                < (extract(epoch FROM (ends_at - starts_at)))::bigint)
        )
    ) AS in_maintenance
  `);
  const row = ((result.rows ?? result) as Record<string, unknown>[])[0];
  return row?.in_maintenance === true;
}

/** Every maintenance window in a workspace (any schedule state). */
export async function listMaintenanceWindows(
  db: Db,
  workspaceId: string,
): Promise<MaintenanceWindow[]> {
  return db.select().from(maintenanceWindows).where(eq(maintenanceWindows.workspaceId, workspaceId));
}

/**
 * Which of the given workspace monitors are currently inside an active window.
 * One query for the workspace's windows + pure evaluation (isWindowActive).
 */
export async function listMonitorsInMaintenance(
  db: Db,
  workspaceId: string,
  monitorIds: string[],
  now: Date = new Date(),
): Promise<string[]> {
  if (monitorIds.length === 0) return [];
  const windows = await listMaintenanceWindows(db, workspaceId);
  return monitorIds.filter((id) => windows.some((w) => isWindowActive(w, id, now)));
}

/** A future maintenance occurrence, ready for display on public pages. */
export interface UpcomingMaintenance {
  windowId: string;
  name: string;
  /** ISO timestamps of the next occurrence (weekly templates are projected). */
  startsAt: string;
  endsAt: string;
  recurrence: "none" | "weekly";
}

/**
 * Pure: the next occurrence of `window` strictly after `now`, or null when the
 * window has no future occurrence.
 *
 * - "none": only its single scheduled run, and only before it starts
 *   (an already-started window is either active — covered by
 *   isWindowActive/isMonitorInMaintenance — or finished)
 * - "weekly": startsAt/endsAt are a template; the next occurrence is the first
 *   7-day multiple at or after the current cycle's end
 */
export function nextMaintenanceOccurrence(
  window: MaintenanceWindow,
  now: Date,
): { startsAt: Date; endsAt: Date } | null {
  const nowSec = Math.floor(now.getTime() / 1000);
  const startSec = Math.floor(window.startsAt.getTime() / 1000);
  const durationSec = Math.floor(window.endsAt.getTime() / 1000) - startSec;

  if (window.recurrence === "weekly") {
    if (nowSec < startSec) {
      return { startsAt: window.startsAt, endsAt: window.endsAt };
    }
    const cycle = Math.floor((nowSec - startSec) / WEEK_SECONDS);
    const nextStartSec = startSec + (cycle + 1) * WEEK_SECONDS;
    return {
      startsAt: new Date(nextStartSec * 1000),
      endsAt: new Date((nextStartSec + durationSec) * 1000),
    };
  }

  return nowSec < startSec ? { startsAt: window.startsAt, endsAt: window.endsAt } : null;
}

/** One active or upcoming maintenance occurrence as projected for feeds. */
export interface FeedMaintenanceOccurrence {
  windowId: string;
  name: string;
  /** ISO timestamps of the concrete occurrence (weekly templates projected). */
  startsAt: string;
  endsAt: string;
  recurrence: "none" | "weekly";
  status: "active" | "upcoming";
}

export interface MaintenanceOccurrenceOptions {
  /** Include the next future occurrence of each window (default true). */
  includeUpcoming?: boolean;
  upcomingLimit?: number;
  activeLimit?: number;
}

/**
 * Pure: projects active and upcoming maintenance occurrences relevant to a
 * status page's monitors (same scoping as isWindowActive: NULL/empty
 * monitorIds = whole workspace, else any overlap with the page). Active
 * windows always appear; upcoming occurrences can be hidden with
 * `includeUpcoming: false` (the public page's toggle). Deterministic order:
 * active first (by start), then upcoming (by start, then name/id).
 */
export function listMaintenanceOccurrences(
  windows: MaintenanceWindow[],
  monitorIds: string[],
  now: Date = new Date(),
  options: MaintenanceOccurrenceOptions = {},
): FeedMaintenanceOccurrence[] {
  if (monitorIds.length === 0) return [];
  const includeUpcoming = options.includeUpcoming ?? true;
  const upcomingLimit = options.upcomingLimit ?? 5;
  const activeLimit = options.activeLimit ?? 10;
  const active: FeedMaintenanceOccurrence[] = [];
  const upcoming: FeedMaintenanceOccurrence[] = [];

  for (const w of windows) {
    const scoped = w.monitorIds != null && w.monitorIds.length > 0;
    if (scoped && !w.monitorIds?.some((id) => monitorIds.includes(id))) continue;
    const current = currentMaintenanceOccurrence(w, now);
    if (current) {
      active.push({
        windowId: w.id,
        name: w.name,
        startsAt: current.startsAt.toISOString(),
        endsAt: current.endsAt.toISOString(),
        recurrence: w.recurrence,
        status: "active",
      });
    }
    if (includeUpcoming) {
      const next = nextMaintenanceOccurrence(w, now);
      if (next) {
        upcoming.push({
          windowId: w.id,
          name: w.name,
          startsAt: next.startsAt.toISOString(),
          endsAt: next.endsAt.toISOString(),
          recurrence: w.recurrence,
          status: "upcoming",
        });
      }
    }
  }

  const byOccurrence = (a: FeedMaintenanceOccurrence, b: FeedMaintenanceOccurrence) =>
    a.startsAt.localeCompare(b.startsAt) ||
    a.name.localeCompare(b.name) ||
    a.windowId.localeCompare(b.windowId);
  active.sort(byOccurrence);
  upcoming.sort(byOccurrence);
  return [...active.slice(0, activeLimit), ...upcoming.slice(0, upcomingLimit)];
}

/**
 * Upcoming (not yet started) maintenance occurrences relevant to a status
 * page's monitors: one-off windows that start in the future plus the next
 * projection of weekly templates. Ordered by start time, limited to `limit`.
 * Currently-active windows are intentionally excluded — the public page shows
 * those via the maintenance banner (isMonitorInMaintenance), not this list.
 */
export async function listUpcomingMaintenance(
  db: Db,
  workspaceId: string,
  monitorIds: string[],
  now: Date = new Date(),
  limit = 5,
): Promise<UpcomingMaintenance[]> {
  if (monitorIds.length === 0) return [];
  const windows = await listMaintenanceWindows(db, workspaceId);

  const upcoming: UpcomingMaintenance[] = [];
  for (const w of windows) {
    // scoping mirrors isWindowActive: NULL/empty monitorIds = the whole
    // workspace, otherwise the window applies when it shares any monitor
    // with the page
    const scoped = w.monitorIds != null && w.monitorIds.length > 0;
    if (scoped && !w.monitorIds?.some((id) => monitorIds.includes(id))) continue;
    const next = nextMaintenanceOccurrence(w, now);
    if (!next) continue;
    upcoming.push({
      windowId: w.id,
      name: w.name,
      startsAt: next.startsAt.toISOString(),
      endsAt: next.endsAt.toISOString(),
      recurrence: w.recurrence,
    });
  }

  upcoming.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.name.localeCompare(b.name));
  return upcoming.slice(0, limit);
}


// ---- automatic maintenance announcements ----

/** One concrete occurrence of a maintenance window (weekly templates are projected). */
export interface MaintenanceOccurrence {
  startsAt: Date;
  endsAt: Date;
}

/**
 * Pure: the occurrence of `window` that is active right now, or null.
 * One-off windows are active in [startsAt, endsAt). Weekly windows repeat
 * every 7 days from startsAt with the same duration; the returned timestamps
 * are the current occurrence's concrete start/end (the stable identity used
 * for the maintenance_notices unique key).
 */
export function currentMaintenanceOccurrence(
  window: MaintenanceWindow,
  now: Date,
): MaintenanceOccurrence | null {
  const nowSec = Math.floor(now.getTime() / 1000);
  const startSec = Math.floor(window.startsAt.getTime() / 1000);
  const endSec = Math.floor(window.endsAt.getTime() / 1000);
  const duration = endSec - startSec;
  if (duration <= 0) return null;

  if (window.recurrence === "weekly") {
    if (nowSec < startSec) return null;
    const elapsed = (nowSec - startSec) % WEEK_SECONDS;
    if (elapsed >= duration) return null;
    const occurrenceStartSec = nowSec - elapsed;
    return {
      startsAt: new Date(occurrenceStartSec * 1000),
      endsAt: new Date((occurrenceStartSec + duration) * 1000),
    };
  }

  if (nowSec < startSec || nowSec >= endSec) return null;
  return { startsAt: window.startsAt, endsAt: window.endsAt };
}

/** Pure: should a maintenance notice row receive its end/resolved announcement now? */
export function isMaintenanceNoticeEndDue(
  notice: { occurrenceEndsAt: Date; resolvedAt: Date | null },
  now: Date,
): boolean {
  return notice.resolvedAt === null && notice.occurrenceEndsAt.getTime() <= now.getTime();
}

/**
 * Pure: does a maintenance window affect at least one of the page's monitors?
 * NULL/empty monitorIds = every monitor in the workspace (so a page with no
 * monitors is never affected); otherwise the lists must intersect.
 */
export function maintenanceWindowAffectsMonitors(
  windowMonitorIds: string[] | null,
  pageMonitorIds: string[],
): boolean {
  if (pageMonitorIds.length === 0) return false;
  if (windowMonitorIds == null || windowMonitorIds.length === 0) return true;
  return windowMonitorIds.some((id) => pageMonitorIds.includes(id));
}

/**
 * Every maintenance window currently inside an active occurrence (any
 * workspace). Uses the same SQL predicate as isMonitorInMaintenance; the
 * worker then projects the concrete occurrence with
 * currentMaintenanceOccurrence. Typed drizzle select — no raw row mapping.
 */
export async function listActiveMaintenanceWindows(
  db: Db,
  now: Date = new Date(),
): Promise<MaintenanceWindow[]> {
  const at = now.toISOString();
  return db
    .select()
    .from(maintenanceWindows)
    .where(sql`
      (
        ${maintenanceWindows.recurrence}::text = 'none'
        AND ${maintenanceWindows.startsAt} <= ${at}::timestamptz
        AND ${maintenanceWindows.endsAt} > ${at}::timestamptz
      )
      OR (
        ${maintenanceWindows.recurrence}::text = 'weekly'
        AND ${maintenanceWindows.startsAt} <= ${at}::timestamptz
        AND (
          (extract(epoch FROM ${at}::timestamptz) - extract(epoch FROM ${maintenanceWindows.startsAt}))::bigint
          % ${WEEK_SECONDS}::bigint
        ) < (extract(epoch FROM (${maintenanceWindows.endsAt} - ${maintenanceWindows.startsAt})))::bigint
      )
    `);
}

/**
 * Inserts the start notice for one window occurrence. The unique
 * (window_id, occurrence_starts_at) constraint makes this idempotent across
 * multiple workers: only the worker whose insert returns a row owns the
 * start announcement + subscriber notification.
 */
export async function insertMaintenanceNoticeIfNew(
  db: Db,
  values: {
    windowId: string;
    occurrenceStartsAt: Date;
    occurrenceEndsAt: Date;
    name: string;
  },
): Promise<MaintenanceNotice | null> {
  const rows = await db
    .insert(maintenanceNotices)
    .values(values)
    .onConflictDoNothing({
      target: [maintenanceNotices.windowId, maintenanceNotices.occurrenceStartsAt],
    })
    .returning();
  return rows[0] ?? null;
}

export interface DueMaintenanceNotice {
  notice: MaintenanceNotice;
  window: { id: string; workspaceId: string; monitorIds: string[] | null };
}

/** Unresolved notices whose occurrence has ended, oldest end first. */
export async function listMaintenanceNoticesDueEnd(
  db: Db,
  now: Date = new Date(),
  limit = 100,
): Promise<DueMaintenanceNotice[]> {
  const rows = await db
    .select({
      notice: maintenanceNotices,
      workspaceId: maintenanceWindows.workspaceId,
      monitorIds: maintenanceWindows.monitorIds,
    })
    .from(maintenanceNotices)
    .innerJoin(maintenanceWindows, eq(maintenanceNotices.windowId, maintenanceWindows.id))
    .where(and(isNull(maintenanceNotices.resolvedAt), lte(maintenanceNotices.occurrenceEndsAt, now)))
    .orderBy(maintenanceNotices.occurrenceEndsAt)
    .limit(limit);
  return rows.map((r) => ({
    notice: r.notice,
    window: {
      id: r.notice.windowId,
      workspaceId: r.workspaceId,
      monitorIds: r.monitorIds,
    },
  }));
}

/**
 * Atomically stamps resolved_at on one still-open notice. Only the caller
 * that receives a row owns the end announcement / subscriber notification.
 */
export async function resolveMaintenanceNotice(
  db: Db,
  noticeId: string,
  resolvedAt: Date = new Date(),
): Promise<MaintenanceNotice | null> {
  const rows = await db
    .update(maintenanceNotices)
    .set({ resolvedAt })
    .where(and(eq(maintenanceNotices.id, noticeId), isNull(maintenanceNotices.resolvedAt)))
    .returning();
  return rows[0] ?? null;
}

/** Maintenance notice as projected onto public status pages / history / feeds. */
export interface PublicMaintenanceNotice {
  id: string;
  windowId: string;
  name: string;
  /** Concrete occurrence window start/end (ISO UTC). */
  startsAt: string;
  endsAt: string;
  /** When the start notice was published (ISO UTC). */
  announcedAt: string;
  /** When the end/resolved notice was published; null while still active/unresolved. */
  resolvedAt: string | null;
  status: "active" | "completed";
}

/**
 * Published maintenance notices relevant to a status page: workspace pages
 * with at least one monitor affected by the window, newest occurrence first.
 * `pageMonitorIds` is the page's monitor list; affectedness uses the shared
 * pure helper (NULL/empty window scope = all workspace monitors). Filtering
 * happens in JS after a bounded workspace query so the scoping semantics stay
 * identical to the worker/subscriber joins.
 */
export async function listPublicMaintenanceNotices(
  db: Db,
  workspaceId: string,
  pageMonitorIds: string[],
  limit = 20,
): Promise<PublicMaintenanceNotice[]> {
  if (pageMonitorIds.length === 0) return [];
  const rows = await db
    .select({
      notice: maintenanceNotices,
      windowMonitorIds: maintenanceWindows.monitorIds,
    })
    .from(maintenanceNotices)
    .innerJoin(maintenanceWindows, eq(maintenanceNotices.windowId, maintenanceWindows.id))
    .where(eq(maintenanceWindows.workspaceId, workspaceId))
    .orderBy(desc(maintenanceNotices.occurrenceStartsAt))
    .limit(100);
  return rows
    .filter((r) => maintenanceWindowAffectsMonitors(r.windowMonitorIds, pageMonitorIds))
    .slice(0, limit)
    .map(({ notice }) => ({
      id: notice.id,
      windowId: notice.windowId,
      name: notice.name,
      startsAt: notice.occurrenceStartsAt.toISOString(),
      endsAt: notice.occurrenceEndsAt.toISOString(),
      announcedAt: notice.announcedAt.toISOString(),
      resolvedAt: notice.resolvedAt?.toISOString() ?? null,
      status: notice.resolvedAt ? "completed" : "active",
    }));
}
