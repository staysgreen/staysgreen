import { pgTable, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./workspaces";

/**
 * Idempotence ledger for the weekly digest worker: one row per
 * (workspace, covered 7-day period). The row is INSERTed (claimed) before
 * the e-mail goes out and stamped with sent_at on success, so a worker
 * restart never re-sends the same period.
 */
export const workspaceDigests = pgTable(
  "workspace_digests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** UTC midnight of the first day covered by the digest (send day − 7d). */
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    /** Set once every recipient was attempted; null while in progress. */
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("workspace_digest_unique").on(table.workspaceId, table.periodStart)],
);

export type WorkspaceDigest = typeof workspaceDigests.$inferSelect;
