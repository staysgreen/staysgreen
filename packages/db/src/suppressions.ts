/**
 * Workspace-scoped e-mail suppression list queries. Addresses are normalized
 * (trimmed + lowercased) on every write and lookup so `User@Example.com` and
 * `user@example.com` share one row.
 */
import { and, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { emailSuppressions, users } from "./schema";
import type { EmailSuppression } from "./schema";
import type { Db } from "./ops";

/** Canonical form used in suppression rows and subscriber/digest lookups. */
export function normalizeEmailAddress(email: string): string {
  return email.trim().toLowerCase();
}

/** Escape `%`, `_` and `\` for a substring ILIKE pattern (PostgreSQL default escape). */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export interface EmailSuppressionView {
  id: string;
  workspaceId: string;
  email: string;
  reason: string;
  createdBy: string | null;
  createdByEmail: string | null;
  createdAt: Date;
}

/** True when the (normalized) address is suppressed for the workspace. */
export async function isEmailSuppressed(db: Db, workspaceId: string, email: string): Promise<boolean> {
  const normalized = normalizeEmailAddress(email);
  if (!normalized) return false;
  const rows = await db
    .select({ id: emailSuppressions.id })
    .from(emailSuppressions)
    .where(and(eq(emailSuppressions.workspaceId, workspaceId), eq(emailSuppressions.email, normalized)))
    .limit(1);
  return rows.length > 0;
}

/**
 * Which of `emails` are suppressed in the workspace (normalized Set). Used by
 * batch senders (weekly digest) to filter recipients in one query.
 */
export async function findSuppressedEmails(
  db: Db,
  workspaceId: string,
  emails: string[],
): Promise<Set<string>> {
  const normalized = [...new Set(emails.map(normalizeEmailAddress).filter(Boolean))];
  if (normalized.length === 0) return new Set();
  const rows = await db
    .select({ email: emailSuppressions.email })
    .from(emailSuppressions)
    .where(and(eq(emailSuppressions.workspaceId, workspaceId), inArray(emailSuppressions.email, normalized)));
  return new Set(rows.map((r) => r.email));
}

/**
 * Idempotent insert. Returns the existing row (created: false) when the
 * address is already suppressed; otherwise creates it (created: true).
 */
export async function addEmailSuppression(
  db: Db,
  values: { workspaceId: string; email: string; reason?: string; createdBy?: string | null },
): Promise<{ suppression: EmailSuppression; created: boolean }> {
  const email = normalizeEmailAddress(values.email);
  const reason = (values.reason ?? "manual").trim().slice(0, 100) || "manual";
  const inserted = await db
    .insert(emailSuppressions)
    .values({
      workspaceId: values.workspaceId,
      email,
      reason,
      createdBy: values.createdBy ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return { suppression: inserted[0], created: true };
  const existing = await db
    .select()
    .from(emailSuppressions)
    .where(and(eq(emailSuppressions.workspaceId, values.workspaceId), eq(emailSuppressions.email, email)))
    .limit(1);
  return { suppression: existing[0]!, created: false };
}

/** Newest-first, searchable suppression list with the creator's e-mail. */
export async function listEmailSuppressions(
  db: Db,
  workspaceId: string,
  options: { q?: string; limit?: number; offset?: number } = {},
): Promise<{ items: EmailSuppressionView[]; total: number }> {
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  const q = options.q?.trim();
  const conditions = [eq(emailSuppressions.workspaceId, workspaceId)];
  if (q) conditions.push(ilike(emailSuppressions.email, `%${escapeLikePattern(q)}%`));
  const where = and(...conditions);

  const rows = await db
    .select({
      id: emailSuppressions.id,
      workspaceId: emailSuppressions.workspaceId,
      email: emailSuppressions.email,
      reason: emailSuppressions.reason,
      createdBy: emailSuppressions.createdBy,
      createdByEmail: users.email,
      createdAt: emailSuppressions.createdAt,
    })
    .from(emailSuppressions)
    .leftJoin(users, eq(emailSuppressions.createdBy, users.id))
    .where(where)
    .orderBy(desc(emailSuppressions.createdAt), emailSuppressions.email)
    .limit(limit)
    .offset(offset);

  const countRows = await db
    .select({ total: sql<string>`count(*)` })
    .from(emailSuppressions)
    .where(where);

  return {
    items: rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      email: r.email,
      reason: r.reason,
      createdBy: r.createdBy,
      createdByEmail: r.createdByEmail,
      createdAt: new Date(r.createdAt),
    })),
    total: Number(countRows[0]?.total ?? 0),
  };
}

/** One suppression row in the workspace (null when unknown/cross-workspace). */
export async function getEmailSuppression(
  db: Db,
  workspaceId: string,
  id: string,
): Promise<EmailSuppressionView | null> {
  const rows = await db
    .select({
      id: emailSuppressions.id,
      workspaceId: emailSuppressions.workspaceId,
      email: emailSuppressions.email,
      reason: emailSuppressions.reason,
      createdBy: emailSuppressions.createdBy,
      createdByEmail: users.email,
      createdAt: emailSuppressions.createdAt,
    })
    .from(emailSuppressions)
    .leftJoin(users, eq(emailSuppressions.createdBy, users.id))
    .where(and(eq(emailSuppressions.workspaceId, workspaceId), eq(emailSuppressions.id, id)))
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  return { ...r, createdAt: new Date(r.createdAt) };
}

/** Deletes one suppression inside the workspace; false when not found. */
export async function deleteEmailSuppression(
  db: Db,
  workspaceId: string,
  id: string,
): Promise<boolean> {
  const rows = await db
    .delete(emailSuppressions)
    .where(and(eq(emailSuppressions.workspaceId, workspaceId), eq(emailSuppressions.id, id)))
    .returning({ id: emailSuppressions.id });
  return rows.length > 0;
}
