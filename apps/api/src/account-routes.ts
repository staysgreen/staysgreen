import { Hono } from "hono";
import { z } from "zod";
import { hashPassword, verifyPassword } from "./auth";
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
export function createAccountRoutes(repos: Repos): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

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
    await repos.revokeOtherSessions(user.id, c.get("sessionId") ?? null);
    return c.json({ ok: true });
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
