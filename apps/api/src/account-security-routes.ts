import { Hono } from "hono";
import pino from "pino";
import type { Mailer } from "@staysgreen/mailer";
import { hashPassword } from "./auth";
import {
  evaluateAccountToken,
  hashAccountToken,
  sendPasswordResetEmail,
} from "./account-security";
import { auditAccountEvent } from "./audit";
import type { AppEnv } from "./app";
import type { Repos } from "./repositories";
import { forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema } from "./validation";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

/**
 * Public account-security routes, mounted under /v1/auth BEFORE the auth
 * middleware: password reset request + confirmation and e-mail verification.
 * The tokens in the request bodies/links are the bearer credentials.
 */
export function createPublicAccountRoutes(
  repos: Repos,
  mailer: Mailer | null,
  dashboardUrl: string,
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  /**
   * Request a password reset. Always answers 202 `{ ok: true }` after input
   * validation — whether the e-mail exists, whether SMTP is configured, and
   * whether delivery succeeded. This prevents account enumeration and keeps
   * self-host instances without SMTP safe.
   */
  app.post("/forgot-password", async (c) => {
    const body = forgotPasswordSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    if (mailer) {
      try {
        const user = await repos.getUserByEmail(body.data.email);
        if (user) await sendPasswordResetEmail(repos, mailer, user, dashboardUrl);
      } catch (err) {
        // Never turn a lookup/mail failure into an enumeration signal.
        logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          "password reset request failed",
        );
      }
    }
    return c.json({ ok: true }, 202);
  });

  /**
   * Confirm a password reset: validates the single-use token and the new
   * password, updates the hash, revokes every active session and writes an
   * account audit event. Expired tokens return 410 (distinct UI state);
   * unknown/replayed tokens return 400 invalid_token.
   */
  app.post("/reset-password", async (c) => {
    const body = resetPasswordSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const row = await repos.getPasswordResetTokenByHash(hashAccountToken(body.data.token));
    if (!row) return c.json({ error: "invalid_token" }, 400);
    const state = evaluateAccountToken(row);
    if (state === "used") return c.json({ error: "invalid_token" }, 400);
    if (state === "expired") return c.json({ error: "token_expired" }, 410);

    // Atomic single-use guard: two concurrent confirmations cannot both win.
    const consumed = await repos.consumePasswordResetToken(row.id);
    if (!consumed) return c.json({ error: "invalid_token" }, 400);

    const updated = await repos.updateUserPassword(row.userId, await hashPassword(body.data.password));
    if (!updated) return c.json({ error: "invalid_token" }, 400);
    const revoked = await repos.revokeAllSessions(row.userId);
    // Invalidate any other outstanding reset tokens and pending 2FA challenges
    // for the account. 2FA itself is untouched: the next login still needs it.
    await repos.deletePasswordResetTokensForUser(row.userId);
    await repos.deleteTwoFactorChallenges?.(row.userId);
    await auditAccountEvent(repos, row.userId, "account.password_reset", {
      sessionsRevoked: revoked,
    });
    return c.json({ ok: true });
  });

  /**
   * Consume an e-mail verification token. Public: the link may be opened in a
   * browser without a session. Verification is non-blocking and idempotent
   * with respect to the user's verified state; tokens remain single-use.
   */
  app.post("/verify-email", async (c) => {
    const body = verifyEmailSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const row = await repos.getEmailVerificationTokenByHash(hashAccountToken(body.data.token));
    if (!row) return c.json({ error: "invalid_token" }, 400);
    const state = evaluateAccountToken(row);
    if (state === "used") return c.json({ error: "invalid_token" }, 400);
    if (state === "expired") return c.json({ error: "token_expired" }, 410);

    const consumed = await repos.consumeEmailVerificationToken(row.id);
    if (!consumed) return c.json({ error: "invalid_token" }, 400);
    await repos.markEmailVerified(row.userId);
    await repos.deleteEmailVerificationTokensForUser(row.userId);
    await auditAccountEvent(repos, row.userId, "account.email_verified");
    return c.json({ ok: true, emailVerified: true });
  });

  return app;
}
