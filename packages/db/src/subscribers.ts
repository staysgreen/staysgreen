/**
 * Public status-page subscriber queries (double opt-in). Drizzle query
 * builder only (camelCase rows, no raw SQL needed here); token-based
 * operations return the row so callers can branch on confirmed/unsubscribed
 * state.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { statusPageMonitors, statusPageSubscribers, statusPages } from "./schema";
import type { StatusPageSubscriber } from "./schema";
import type { Db } from "./ops";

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
  slug: string;
  pageName: string;
}

/**
 * Confirmed (not-unsubscribed) subscribers of EVERY status page that
 * contains the given monitor (join status_page_monitors → subscribers →
 * pages) — the worker's incident open/resolve fan-out list. One entry per
 * (subscriber, page): a subscriber on two pages gets two e-mails, each with
 * its own page link and unsubscribe token.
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
    .where(and(isNotNull(statusPageSubscribers.confirmedAt), isNull(statusPageSubscribers.unsubscribedAt)));
}
