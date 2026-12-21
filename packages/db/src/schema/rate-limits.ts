import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Shared fixed-window rate-limit counters. Every API instance increments the
 * same row atomically (INSERT … ON CONFLICT DO UPDATE), so limits are global
 * across replicas instead of per-process. Rows are identified by
 * (bucket_key, window_start); the worker prunes old windows.
 */
export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    bucketKey: text("bucket_key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.bucketKey, table.windowStart], name: "rate_limit_buckets_pk" }),
    index("rate_limit_buckets_window_start_idx").on(table.windowStart),
  ],
);

export type RateLimitBucket = typeof rateLimitBuckets.$inferSelect;
export type NewRateLimitBucket = typeof rateLimitBuckets.$inferInsert;

/**
 * Security audit trail for authentication attempts (failed, locked,
 * rate-limited, succeeded). Separate from workspace `audit_logs` because
 * unauthenticated attempts have no workspace to attach to (and unknown
 * e-mail addresses have no user row). The worker prunes these on the
 * audit-log retention schedule (`AUDIT_LOG_RETENTION_DAYS`).
 */
export const authEvents = pgTable(
  "auth_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Dotted action, e.g. "auth.login_failed" | "auth.login_locked". */
    event: text("event").notNull(),
    /** Normalized e-mail attempted (nullable for IP-only events). */
    email: text("email"),
    ip: text("ip"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("auth_events_created_idx").on(table.createdAt),
    index("auth_events_email_idx").on(table.email),
  ],
);

export type AuthEvent = typeof authEvents.$inferSelect;
export type NewAuthEvent = typeof authEvents.$inferInsert;
