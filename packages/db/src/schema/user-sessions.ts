import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Login sessions. The JWT carries a `sid` claim pointing at one of these rows,
 * so a token can be revoked before its natural expiry (logout, password
 * change, "sign out everywhere"). Legacy tokens without a `sid` keep working
 * for compatibility; they simply don't appear in the session list.
 */
export const userSessions = pgTable(
  "user_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** Client hints, truncated by the API (never trusted for anything else). */
    userAgent: text("user_agent"),
    ip: text("ip"),
    /** Non-null once the session was revoked (logout, password change, …). */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("user_sessions_user_id_idx").on(table.userId)],
);

export type UserSession = typeof userSessions.$inferSelect;
export type NewUserSession = typeof userSessions.$inferInsert;
