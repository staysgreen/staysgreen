import { eq, sql } from "drizzle-orm";
import type { Db } from "./ops";
import { maintenanceWindows, type MaintenanceWindow } from "./schema";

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
