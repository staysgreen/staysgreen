import { Hono } from "hono";
import { z } from "zod";
import type { Mailer } from "@staysgreen/mailer";
import { hashPassword, verifyPassword } from "./auth";
import { sendVerificationEmail } from "./account-security";
import { auditAccountEvent } from "./audit";
import type { AppEnv } from "./app";
import type { Repos } from "./repositories";

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().max(200).optional(),
  newPassword: z.string().min(8).max(200),
});

/**
 * Account-level routes (the user, not the active workspace): profile, password
 * and revocable login sessions. Mounted under /v1/auth after the auth
 * middleware, next to the existing GET /v1/auth/me.
 */
export interface AccountRouteOptions {
  /** Optional SMTP mailer for resend-verification. */
  mailer?: Mailer | null;
  /** Public dashboard base URL used for e-mail links. */
  dashboardUrl?: string;
}

export function createAccountRoutes(
  repos: Repos,
  options: AccountRouteOptions = {},
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const mailer = options.mailer ?? null;
  const dashboardUrl = options.dashboardUrl ?? "http://localhost:3001";

  app.patch("/me", async (c) => {
    const body = updateProfileSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const updated = await repos.updateUser(c.get("userId"), { name: body.data.name });
    if (!updated) return c.json({ error: "not_found" }, 404);
    return c.json({
      id: updated.id,
      email: updated.email,
      name: updated.name,
      hasPassword: Boolean(updated.passwordHash),
      emailVerified: Boolean(updated.emailVerifiedAt),
    });
  });

  /**
   * Changes the password. Accounts created through OAuth have no password yet
   * and may set one without proving a previous value; password accounts must
   * provide the current password.
   */
  app.post("/password", async (c) => {
    const body = changePasswordSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ error: "not_found" }, 404);

    if (user.passwordHash) {
      if (!body.data.currentPassword) return c.json({ error: "current_password_required" }, 400);
      if (!(await verifyPassword(body.data.currentPassword, user.passwordHash))) {
        return c.json({ error: "invalid_current_password" }, 400);
      }
    }

    await repos.updateUserPassword(user.id, await hashPassword(body.data.newPassword));
    // A password change invalidates every other device; the current one stays.
    const revoked = await repos.revokeOtherSessions(user.id, c.get("sessionId") ?? null);
    await auditAccountEvent(
      repos,
      user.id,
      user.passwordHash ? "account.password_changed" : "account.password_set",
      { otherSessionsRevoked: revoked },
    );
    return c.json({ ok: true });
  });

  /**
   * Re-sends the e-mail verification link to the signed-in user. Already
   * verified accounts are a no-op; with SMTP disabled this still answers 202
   * (the UI reads /v1/features.email to explain that no message can be sent).
   * Issuing a new token replaces the previous one.
   */
  app.post("/resend-verification", async (c) => {
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ error: "not_found" }, 404);
    if (user.emailVerifiedAt) return c.json({ ok: true, alreadyVerified: true });
    if (mailer) {
      await sendVerificationEmail(repos, mailer, user, dashboardUrl);
      await auditAccountEvent(repos, user.id, "account.verification_resent", {
        email: user.email,
      });
    }
    return c.json({ ok: true }, 202);
  });

  /** Active sessions for the account, newest activity first. */
  app.get("/sessions", async (c) => {
    const currentId = c.get("sessionId") ?? null;
    const sessions = await repos.listActiveSessions(c.get("userId"));
    return c.json(
      sessions.map((session) => ({
        id: session.id,
        createdAt: session.createdAt,
        lastSeenAt: session.lastSeenAt,
        expiresAt: session.expiresAt,
        userAgent: session.userAgent,
        ip: session.ip,
        current: session.id === currentId,
      })),
    );
  });

  app.delete("/sessions/:id", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "invalid_id" }, 400);
    if (id === c.get("sessionId")) return c.json({ error: "cannot_revoke_current" }, 400);
    const revoked = await repos.revokeSession(id, c.get("userId"));
    if (!revoked) return c.json({ error: "not_found" }, 404);
    return c.json({ revoked: true });
  });

  /** Sign out every other device, including tokens issued before sessions existed. */
  app.post("/sessions/revoke-others", async (c) => {
    const count = await repos.revokeOtherSessions(c.get("userId"), c.get("sessionId") ?? null);
    return c.json({ revoked: count });
  });

  app.post("/logout", async (c) => {
    const sessionId = c.get("sessionId");
    if (sessionId) await repos.revokeSession(sessionId, c.get("userId"));
    return c.json({ ok: true });
  });

  return app;
}
