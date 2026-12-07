/**
 * Weekly digest queries: due-workspace lookup, idempotent claim, and the
 * per-workspace data assembly for the e-mail. Raw SQL via db.execute()
 * returns snake_case rows — map field-by-field (see claimDueMonitors) and
 * Number() every numeric.
 */
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { incidents, monitors, users, workspaceDigests, workspaceMembers, workspaces } from "./schema";
import type { Monitor } from "./schema";
import type { Db } from "./ops";

const DAY_MS = 86_400_000;

/**
 * Pure: UTC midnight of the first day covered by a digest sent at `now`
 * (send day minus 7 days). Stored as period_start; UNIQUE(workspace_id,
 * period_start) makes weekly sends idempotent across worker restarts.
 */
export function digestPeriodStart(now: Date): Date {
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(dayStart - 7 * DAY_MS);
}

/**
 * Pure: a digest is due on its configured weekday (JS getUTCDay() 0–6) on the
 * first tick at or after the configured hour — later ticks the same day are
 * filtered out by the period claim, not by time.
 */
export function isDigestDue(now: Date, digestDay: number, hourUtc: number): boolean {
  return now.getUTCDay() === digestDay && now.getUTCHours() >= hourUtc;
}

export interface DigestWorkspace {
  id: string;
  name: string;
  /** Configured send weekday, 0–6 (0 = Sunday … 6 = Saturday). */
  digestDay: number;
}

/**
 * Opted-in workspaces whose digest for `periodStart` has no ledger row yet.
 * The weekday filter is applied by the caller (pure isDigestDue) so it is
 * unit-testable with a fake clock. In-progress claims (sent_at IS NULL) also
 * suppress the list — call deleteStaleDigestClaims first to recover claims
 * abandoned by a crashed worker.
 */
export async function listDueDigestWorkspaces(
  db: Db,
  periodStart: Date,
): Promise<DigestWorkspace[]> {
  const rows = await db
    .select({ id: workspaces.id, name: workspaces.name, digestDay: workspaces.digestDay })
    .from(workspaces)
    .where(
      and(
        eq(workspaces.digestEnabled, true),
        sql`not exists (
          select 1 from workspace_digests d
          where d.workspace_id = ${workspaces.id}
            and d.period_start = ${periodStart}
        )`,
      ),
    );
  return rows;
}

/**
 * Claims a (workspace, period) digest by inserting the ledger row.
 * Returns true only for the single winner — ON CONFLICT DO NOTHING makes
 * concurrent workers and repeat ticks safe.
 */
export async function claimDigest(db: Db, workspaceId: string, periodStart: Date): Promise<boolean> {
  const rows = await db
    .insert(workspaceDigests)
    .values({ workspaceId, periodStart })
    .onConflictDoNothing()
    .returning({ id: workspaceDigests.id });
  return rows.length > 0;
}

/** Marks a successfully sent digest (all recipients attempted). */
export async function setDigestSentAt(
  db: Db,
  workspaceId: string,
  periodStart: Date,
  sentAt: Date = new Date(),
): Promise<void> {
  await db
    .update(workspaceDigests)
    .set({ sentAt })
    .where(
      and(
        eq(workspaceDigests.workspaceId, workspaceId),
        eq(workspaceDigests.periodStart, periodStart),
      ),
    );
}

/**
 * Releases a failed claim so the next tick retries. Only unfinished rows are
 * removed — a digest that actually went out is never re-claimed.
 */
export async function releaseDigestClaim(db: Db, workspaceId: string, periodStart: Date): Promise<void> {
  await db
    .delete(workspaceDigests)
    .where(
      and(
        eq(workspaceDigests.workspaceId, workspaceId),
        eq(workspaceDigests.periodStart, periodStart),
        sql`sent_at is null`,
      ),
    );
}

/**
 * Recovers claims abandoned by a crashed worker (sent_at IS NULL and older
 * than `staleBefore`). Called before listing due workspaces.
 */
export async function deleteStaleDigestClaims(db: Db, staleBefore: Date): Promise<number> {
  const rows = await db
    .delete(workspaceDigests)
    .where(and(sql`sent_at is null`, lt(workspaceDigests.createdAt, staleBefore)))
    .returning({ id: workspaceDigests.id });
  return rows.length;
}

/** All non-paused monitors of a workspace, oldest first. */
export async function listWorkspaceMonitors(db: Db, workspaceId: string): Promise<Monitor[]> {
  return db
    .select()
    .from(monitors)
    .where(and(eq(monitors.workspaceId, workspaceId), sql`status <> 'paused'`))
    .orderBy(desc(monitors.createdAt));
}

export interface DigestIncident {
  monitorId: string;
  monitorName: string;
  message: string | null;
  startedAt: Date;
  resolvedAt: Date | null;
}

/** Incidents opened in a workspace since `since`, newest first. */
export async function listWorkspaceIncidentsSince(
  db: Db,
  workspaceId: string,
  since: Date,
): Promise<DigestIncident[]> {
  const rows = await db
    .select({
      monitorId: incidents.monitorId,
      monitorName: monitors.name,
      message: incidents.message,
      startedAt: incidents.startedAt,
      resolvedAt: incidents.resolvedAt,
    })
    .from(incidents)
    .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
    .where(and(eq(monitors.workspaceId, workspaceId), gte(incidents.startedAt, since)))
    .orderBy(desc(incidents.startedAt))
    .limit(50);
  return rows;
}

/** E-mail addresses of every workspace member (digest recipients). */
export async function listWorkspaceMemberEmails(db: Db, workspaceId: string): Promise<string[]> {
  const rows = await db
    .select({ email: users.email })
    .from(workspaceMembers)
    .innerJoin(users, eq(workspaceMembers.userId, users.id))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(workspaceMembers.createdAt);
  return rows.map((r) => r.email);
}
