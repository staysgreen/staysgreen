import { pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name"),
  // null when the account was created via OAuth only
  passwordHash: text("password_hash"),
  /**
   * E-mail verification timestamp. Null = not verified yet (non-blocking:
   * login and every feature remain available). Existing accounts are
   * grandfathered as verified by the migration; OAuth signups are marked
   * verified when the provider supplies a trusted e-mail.
   */
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  // TOTP two-factor authentication (base32 secret; null until enabled).
  twoFactorSecret: text("two_factor_secret"),
  twoFactorEnabledAt: timestamp("two_factor_enabled_at", { withTimezone: true }),
  // Pending enrollment secret, promoted to twoFactorSecret after code verification.
  twoFactorPendingSecret: text("two_factor_pending_secret"),
  twoFactorPendingExpiresAt: timestamp("two_factor_pending_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
