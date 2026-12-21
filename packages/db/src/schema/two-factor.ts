import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Single-use TOTP recovery codes. Only SHA-256 hashes of the normalized codes
 * are stored; the plaintext codes are returned exactly once at generation time.
 */
export const userRecoveryCodes = pgTable(
  "user_recovery_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** SHA-256 hex of the canonical (uppercase, separator-free) code. */
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("user_recovery_codes_user_hash_unique").on(table.userId, table.codeHash),
    index("user_recovery_codes_user_idx").on(table.userId),
  ],
);

/**
 * Short-lived pending two-factor login challenge. Created after the first
 * factor succeeds (password or GitHub OAuth) but before a session is issued.
 * Only the SHA-256 hash of the random challenge token is stored; the row is
 * consumed once (used_at), expires quickly and tracks failed code attempts so
 * each pending login can be rate-limited independently.
 */
export const twoFactorChallenges = pgTable(
  "two_factor_challenges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    /** First factor that produced this challenge: password | oauth. */
    source: text("source").notNull().default("password"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    userAgent: text("user_agent"),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("two_factor_challenges_token_hash_unique").on(table.tokenHash),
    index("two_factor_challenges_user_idx").on(table.userId),
  ],
);

export type UserRecoveryCode = typeof userRecoveryCodes.$inferSelect;
export type NewUserRecoveryCode = typeof userRecoveryCodes.$inferInsert;
export type TwoFactorChallenge = typeof twoFactorChallenges.$inferSelect;
export type NewTwoFactorChallenge = typeof twoFactorChallenges.$inferInsert;
