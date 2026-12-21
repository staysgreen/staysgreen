/**
 * Public status-page subscriber queries (double opt-in). Drizzle query
 * builder only (camelCase rows, no raw SQL needed here); token-based
 * operations return the row so callers can branch on confirmed/unsubscribed
 * state.
 */
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { statusPageMonitors, statusPageSubscribers, statusPages } from "./schema";
import type { StatusPageSubscriber } from "./schema";
import type { Db } from "./ops";
import { escapeLikePattern } from "./suppressions";

/** The subscriber row for one (page, e-mail) pair, or null. */
export async function findSubscriberByEmail(
  db: Db,
  statusPageId: string,
  email: string,
): Promise<StatusPageSubscriber | null> {
  const rows = await db
    .select()
    .from(statusPageSubscribers)
    .where(
      and(eq(statusPageSubscribers.statusPageId, statusPageId), eq(statusPageSubscribers.email, email)),
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Create-or-renew: a plain insert for a first-time address; for an existing
 * row (pending, confirmed, or unsubscribed) the token is rotated and both
 * timestamps cleared, so the freshly e-mailed confirmation link is the only
 * path back to "confirmed" (double opt-in on every resubscribe). The
 * UNIQUE(status_page_id, email) constraint makes this atomic under
 * concurrent requests.
 */
export async function upsertSubscriber(
  db: Db,
  values: { statusPageId: string; email: string; token: string },
): Promise<StatusPageSubscriber> {
  const rows = await db
    .insert(statusPageSubscribers)
    .values(values)
    .onConflictDoUpdate({
      target: [statusPageSubscribers.statusPageId, statusPageSubscribers.email],
      set: { token: values.token, confirmedAt: null, unsubscribedAt: null },
    })
    .returning();
  return rows[0]!;
}

export type SubscriberConfirmState = "confirmed" | "already_confirmed" | "unsubscribed";

/**
 * Confirmation-link resolution: stamps confirmed_at. Unknown tokens return
 * a null subscriber; a token of an already-confirmed row is idempotent
 * ("already_confirmed"); a token whose row has unsubscribed since is NOT
 * resurrected ("unsubscribed") — re-subscribing rotates the token instead.
 */
export async function confirmSubscriberByToken(
  db: Db,
  token: string,
): Promise<{ subscriber: StatusPageSubscriber | null; state: SubscriberConfirmState }> {
  const rows = await db
    .select()
    .from(statusPageSubscribers)
    .where(eq(statusPageSubscribers.token, token))
    .limit(1);
  const subscriber = rows[0] ?? null;
  if (!subscriber) return { subscriber: null, state: "confirmed" };
  if (subscriber.unsubscribedAt) return { subscriber, state: "unsubscribed" };
  if (subscriber.confirmedAt) return { subscriber, state: "already_confirmed" };
  const updated = await db
    .update(statusPageSubscribers)
    .set({ confirmedAt: new Date() })
    .where(eq(statusPageSubscribers.id, subscriber.id))
    .returning();
  return { subscriber: updated[0] ?? subscriber, state: "confirmed" };
}

/**
 * Stamps unsubscribed_at by token; idempotent (an already-unsubscribed row
 * keeps its original timestamp and still returns the row — public endpoints
 * must not reveal timing differences). Unknown tokens return null.
 */
export async function unsubscribeSubscriberByToken(
  db: Db,
  token: string,
): Promise<StatusPageSubscriber | null> {
  const rows = await db
    .select()
    .from(statusPageSubscribers)
    .where(eq(statusPageSubscribers.token, token))
    .limit(1);
  const subscriber = rows[0] ?? null;
  if (!subscriber || subscriber.unsubscribedAt) return subscriber;
  const updated = await db
    .update(statusPageSubscribers)
    .set({ unsubscribedAt: new Date() })
    .where(eq(statusPageSubscribers.id, subscriber.id))
    .returning();
  return updated[0] ?? subscriber;
}

/** One notification target: the subscriber e-mail plus the page it belongs to. */
export interface SubscriberTarget {
  email: string;
  token: string;
  statusPageId: string;
  /** Present in production rows; optional for backwards-compatible fakes. */
  workspaceId?: string;
  slug: string;
  pageName: string;
}

/**
 * Confirmed (not-unsubscribed) subscribers of EVERY status page that
 * contains the given monitor (join status_page_monitors → subscribers →
 * pages) — the worker's incident open/resolve fan-out list. One entry per
 * (subscriber, page): a subscriber on two pages gets two e-mails, each with
 * its own page link and unsubscribe token. Workspace-level suppression rows
 * are excluded in the same query.
 */
export async function listConfirmedSubscribersForMonitor(
  db: Db,
  monitorId: string,
): Promise<SubscriberTarget[]> {
  return db
    .select({
      email: statusPageSubscribers.email,
      token: statusPageSubscribers.token,
      statusPageId: statusPages.id,
      workspaceId: statusPages.workspaceId,
      slug: statusPages.slug,
      pageName: statusPages.name,
    })
    .from(statusPageSubscribers)
    .innerJoin(
      statusPageMonitors,
      and(
        eq(statusPageMonitors.statusPageId, statusPageSubscribers.statusPageId),
        eq(statusPageMonitors.monitorId, monitorId),
      ),
    )
    .innerJoin(statusPages, eq(statusPages.id, statusPageSubscribers.statusPageId))
    .where(
      and(
        isNotNull(statusPageSubscribers.confirmedAt),
        isNull(statusPageSubscribers.unsubscribedAt),
        sql`not exists (
          select 1 from email_suppressions s
          where s.workspace_id = ${statusPages.workspaceId}
            and s.email = lower(${statusPageSubscribers.email})
        )`,
      ),
    );
}

// ---- dashboard admin queries (no tokens returned in list views) ----

export type StatusPageSubscriberStatus = "confirmed" | "pending" | "unsubscribed";
export type StatusPageSubscriberStatusFilter = StatusPageSubscriberStatus | "all";

/** Safe admin-list projection: never includes the bearer `token`. */
export interface StatusPageSubscriberAdminRow {
  id: string;
  statusPageId: string;
  email: string;
  confirmedAt: Date | null;
  unsubscribedAt: Date | null;
  createdAt: Date;
}

export interface SubscriberCounts {
  all: number;
  confirmed: number;
  pending: number;
  unsubscribed: number;
}

function subscriberFilterConditions(
  statusPageId: string,
  options: { status?: StatusPageSubscriberStatusFilter; q?: string },
) {
  const conditions = [eq(statusPageSubscribers.statusPageId, statusPageId)];
  if (options.status === "confirmed") {
    conditions.push(isNotNull(statusPageSubscribers.confirmedAt), isNull(statusPageSubscribers.unsubscribedAt));
  } else if (options.status === "pending") {
    conditions.push(isNull(statusPageSubscribers.confirmedAt), isNull(statusPageSubscribers.unsubscribedAt));
  } else if (options.status === "unsubscribed") {
    conditions.push(isNotNull(statusPageSubscribers.unsubscribedAt));
  }
  const q = options.q?.trim();
  if (q) {
    conditions.push(ilike(statusPageSubscribers.email, `%${escapeLikePattern(q)}%`));
  }
  return and(...conditions);
}

const adminSubscriberColumns = {
  id: statusPageSubscribers.id,
  statusPageId: statusPageSubscribers.statusPageId,
  email: statusPageSubscribers.email,
  confirmedAt: statusPageSubscribers.confirmedAt,
  unsubscribedAt: statusPageSubscribers.unsubscribedAt,
  createdAt: statusPageSubscribers.createdAt,
};

export async function listStatusPageSubscribers(
  db: Db,
  statusPageId: string,
  options: {
    status?: StatusPageSubscriberStatusFilter;
    q?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<StatusPageSubscriberAdminRow[]> {
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);
  return db
    .select(adminSubscriberColumns)
    .from(statusPageSubscribers)
    .where(subscriberFilterConditions(statusPageId, options))
    .orderBy(desc(statusPageSubscribers.createdAt), asc(statusPageSubscribers.email))
    .limit(limit)
    .offset(offset);
}

export async function listStatusPageSubscribersForExport(
  db: Db,
  statusPageId: string,
  options: { status?: StatusPageSubscriberStatusFilter; q?: string } = {},
): Promise<StatusPageSubscriberAdminRow[]> {
  return db
    .select(adminSubscriberColumns)
    .from(statusPageSubscribers)
    .where(subscriberFilterConditions(statusPageId, options))
    .orderBy(desc(statusPageSubscribers.createdAt), asc(statusPageSubscribers.email));
}

/** Total rows matching the list filter (for pagination / export header). */
export async function countStatusPageSubscribersFiltered(
  db: Db,
  statusPageId: string,
  options: { status?: StatusPageSubscriberStatusFilter; q?: string } = {},
): Promise<number> {
  const rows = await db
    .select({ total: sql<string>`count(*)` })
    .from(statusPageSubscribers)
    .where(subscriberFilterConditions(statusPageId, options));
  return Number(rows[0]?.total ?? 0);
}

/**
 * Status counts for the whole page (ignores search/status filters so the UI
 * filter tabs always show how many subscribers exist in each state).
 * Raw SQL returns snake_case and strings for bigint counts — map explicitly.
 */
export async function countStatusPageSubscribers(db: Db, statusPageId: string): Promise<SubscriberCounts> {
  const result = await db.execute(sql`
    SELECT
      count(*) AS total,
      count(*) FILTER (WHERE confirmed_at IS NOT NULL AND unsubscribed_at IS NULL) AS confirmed,
      count(*) FILTER (WHERE confirmed_at IS NULL AND unsubscribed_at IS NULL) AS pending,
      count(*) FILTER (WHERE unsubscribed_at IS NOT NULL) AS unsubscribed
    FROM status_page_subscribers
    WHERE status_page_id = ${statusPageId}
  `);
  const rows = (((result as { rows?: unknown }).rows ?? result) as Record<string, unknown>[]) ?? [];
  const row = rows[0] ?? {};
  const total = Number(row.total ?? 0);
  const confirmed = Number(row.confirmed ?? 0);
  const pending = Number(row.pending ?? 0);
  const unsubscribed = Number(row.unsubscribed ?? 0);
  return { all: total, confirmed, pending, unsubscribed };
}

/** Full row (including token) for server-side actions; never return to clients. */
export async function getStatusPageSubscriber(
  db: Db,
  statusPageId: string,
  id: string,
): Promise<StatusPageSubscriber | null> {
  const rows = await db
    .select()
    .from(statusPageSubscribers)
    .where(and(eq(statusPageSubscribers.statusPageId, statusPageId), eq(statusPageSubscribers.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

/** Idempotent manual unsubscribe (keeps the original timestamp). */
export async function unsubscribeStatusPageSubscriber(
  db: Db,
  statusPageId: string,
  id: string,
): Promise<StatusPageSubscriberAdminRow | null> {
  const rows = await db
    .update(statusPageSubscribers)
    .set({ unsubscribedAt: sql`coalesce(${statusPageSubscribers.unsubscribedAt}, now())` })
    .where(and(eq(statusPageSubscribers.statusPageId, statusPageId), eq(statusPageSubscribers.id, id)))
    .returning(adminSubscriberColumns);
  return rows[0] ?? null;
}

/** Hard-deletes one subscriber; false when not found on the page. */
export async function deleteStatusPageSubscriber(
  db: Db,
  statusPageId: string,
  id: string,
): Promise<boolean> {
  const rows = await db
    .delete(statusPageSubscribers)
    .where(and(eq(statusPageSubscribers.statusPageId, statusPageId), eq(statusPageSubscribers.id, id)))
    .returning({ id: statusPageSubscribers.id });
  return rows.length > 0;
}


/**
 * Confirmed subscribers of every opt-in status page affected by a
 * maintenance window (pages in the window's workspace, autoAnnounceMaintenance
 * on, containing at least one affected monitor) — one entry per
 * (subscriber, page) even when the window covers several of the page's
 * monitors. NULL/empty window monitorIds = every workspace monitor (pages
 * with no monitors are still not joined).
 */
export async function listConfirmedSubscribersForMaintenance(
  db: Db,
  window: { workspaceId: string; monitorIds: string[] | null },
): Promise<SubscriberTarget[]> {
  const conditions = [
    eq(statusPages.workspaceId, window.workspaceId),
    eq(statusPages.autoAnnounceMaintenance, true),
    isNotNull(statusPageSubscribers.confirmedAt),
    isNull(statusPageSubscribers.unsubscribedAt),
    sql`not exists (
      select 1 from email_suppressions s
      where s.workspace_id = ${statusPages.workspaceId}
        and s.email = lower(${statusPageSubscribers.email})
    )`,
  ];
  const scoped = window.monitorIds != null && window.monitorIds.length > 0;
  if (scoped) conditions.push(inArray(statusPageMonitors.monitorId, window.monitorIds!));
  return db
    .selectDistinct({
      email: statusPageSubscribers.email,
      token: statusPageSubscribers.token,
      statusPageId: statusPages.id,
      workspaceId: statusPages.workspaceId,
      slug: statusPages.slug,
      pageName: statusPages.name,
    })
    .from(statusPageSubscribers)
    .innerJoin(statusPages, eq(statusPages.id, statusPageSubscribers.statusPageId))
    .innerJoin(statusPageMonitors, eq(statusPageMonitors.statusPageId, statusPageSubscribers.statusPageId))
    .where(and(...conditions));
}
