import { Hono } from "hono";
import { z } from "zod";
import type { Mailer } from "@staysgreen/mailer";
import { hashPassword, verifyPassword } from "./auth";
import { sendVerificationEmail } from "./account-security";
import { audit, auditAccountEvent } from "./audit";
import type { AppEnv } from "./app";
import type { Repos } from "./repositories";
import {
  RECOVERY_CODE_LENGTH,
  TOTP_ISSUER,
  TWO_FACTOR_ENROLLMENT_TTL_SECONDS,
  buildOtpauthUri,
  generateRecoveryCodes,
  generateTotpSecret,
  hasTwoFactorEnabled,
  hashRecoveryCode,
  isTotpCodeFormat,
  normalizeRecoveryCode,
  verifyTotp,
} from "./two-factor";
import { twoFactorEnableSchema, twoFactorProofSchema } from "./validation";

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().max(200).optional(),
  newPassword: z.string().min(8).max(200),
});

type ProofResult =
  | { ok: true; method: "password" | "totp" | "recovery" }
  | { ok: false; error: "invalid_current_password" | "invalid_code" };

/**
 * Checks a re-authentication proof: the current password (when the account has
 * one) or a valid TOTP / single-use recovery code. A successful recovery-code
 * proof consumes that code.
 */
async function verifyAccountProof(
  repos: Repos,
  user: { id: string; passwordHash: string | null; twoFactorSecret: string | null; twoFactorEnabledAt: Date | null },
  input: { currentPassword?: string; code?: string },
): Promise<ProofResult> {
  let passwordFailed = false;
  let codeFailed = false;

  if (input.currentPassword) {
    if (user.passwordHash && (await verifyPassword(input.currentPassword, user.passwordHash))) {
      return { ok: true, method: "password" };
    }
    passwordFailed = true;
  }

  if (input.code && hasTwoFactorEnabled(user) && user.twoFactorSecret) {
    const code = input.code.trim();
    if (isTotpCodeFormat(code)) {
      if (verifyTotp(user.twoFactorSecret, code)) return { ok: true, method: "totp" };
    } else if (normalizeRecoveryCode(code).length === RECOVERY_CODE_LENGTH) {
      if (await repos.consumeRecoveryCode(user.id, hashRecoveryCode(code))) {
        return { ok: true, method: "recovery" };
      }
    }
    codeFailed = true;
  }

  if (passwordFailed && !codeFailed) return { ok: false, error: "invalid_current_password" };
  return { ok: false, error: "invalid_code" };
}

/**
 * Account-level routes (the user, not the active workspace): profile, password,
 * revocable login sessions and two-factor authentication. Mounted under
 * /v1/auth after the auth middleware, next to the existing GET /v1/auth/me.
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
   * provide the current password. Password changes never touch two-factor
   * authentication (they cannot bypass or disable it).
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

  // ---- two-factor authentication ----

  /** Enrollment status for the account security settings screen. */
  app.get("/2fa/status", async (c) => {
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ error: "not_found" }, 404);
    const enabled = hasTwoFactorEnabled(user);
    return c.json({
      enabled,
      enabledAt: enabled ? (user.twoFactorEnabledAt ?? null) : null,
      recoveryCodesRemaining: enabled ? await repos.countUnusedRecoveryCodes(user.id) : 0,
      hasPassword: Boolean(user.passwordHash),
    });
  });

  /**
   * Starts enrollment: generates a fresh base32 secret + otpauth URI, stored
   * only as a pending secret until a valid TOTP code confirms it. Existing
   * enabled 2FA must be disabled first.
   */
  app.post("/2fa/setup", async (c) => {
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ error: "not_found" }, 404);
    if (hasTwoFactorEnabled(user)) return c.json({ error: "already_enabled" }, 409);

    const secret = generateTotpSecret();
    const expiresAt = new Date(Date.now() + TWO_FACTOR_ENROLLMENT_TTL_SECONDS * 1000);
    await repos.setTwoFactorPending(user.id, secret, expiresAt);
    return c.json({
      secret,
      otpauthUri: buildOtpauthUri({ secret, accountName: user.email, issuer: TOTP_ISSUER }),
      issuer: TOTP_ISSUER,
      account: user.email,
      expiresAt: expiresAt.toISOString(),
      expiresInSeconds: TWO_FACTOR_ENROLLMENT_TTL_SECONDS,
    });
  });

  /**
   * Confirms enrollment with a valid 6-digit code and returns the 10
   * single-use recovery codes once. Only hashes are persisted.
   */
  app.post("/2fa/enable", async (c) => {
    const body = twoFactorEnableSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ error: "not_found" }, 404);
    if (hasTwoFactorEnabled(user)) return c.json({ error: "already_enabled" }, 409);

    const pendingSecret = user.twoFactorPendingSecret;
    if (!pendingSecret) return c.json({ error: "setup_required" }, 400);
    if (!user.twoFactorPendingExpiresAt || user.twoFactorPendingExpiresAt.getTime() <= Date.now()) {
      return c.json({ error: "setup_expired" }, 400);
    }
    if (!verifyTotp(pendingSecret, body.data.code)) {
      return c.json({ error: "invalid_code" }, 400);
    }

    const recoveryCodes = generateRecoveryCodes();
    // Persist hashes before flipping the active flag so a failure never leaves
    // 2FA enabled without recovery codes.
    await repos.replaceRecoveryCodes(user.id, recoveryCodes.map(hashRecoveryCode));
    await repos.activateTwoFactor(user.id, pendingSecret);
    await audit(c, repos, "two_factor.enabled", { type: "account", id: user.id }, { method: "totp" });
    return c.json({ ok: true, recoveryCodes });
  });

  /** Disables 2FA after proving the current password or a TOTP/recovery code. */
  app.post("/2fa/disable", async (c) => {
    const body = twoFactorProofSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ error: "not_found" }, 404);
    if (!hasTwoFactorEnabled(user)) return c.json({ error: "not_enabled" }, 409);

    const proof = await verifyAccountProof(repos, user, body.data);
    if (!proof.ok) return c.json({ error: proof.error }, 400);
    if (proof.method === "recovery") {
      await audit(c, repos, "two_factor.recovery_code_used", { type: "account", id: user.id }, {
        method: "recovery",
        context: "disable",
      });
    }

    await repos.clearTwoFactor(user.id);
    await repos.deleteRecoveryCodes(user.id);
    await repos.deleteTwoFactorChallenges(user.id);
    await audit(c, repos, "two_factor.disabled", { type: "account", id: user.id }, null);
    return c.json({ ok: true });
  });

  /** Replaces all recovery codes (shows the new set once) after re-auth proof. */
  app.post("/2fa/recovery-codes/regenerate", async (c) => {
    const body = twoFactorProofSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: "invalid_body", details: body.error.flatten() }, 400);
    }
    const user = await repos.getUserById(c.get("userId"));
    if (!user) return c.json({ error: "not_found" }, 404);
    if (!hasTwoFactorEnabled(user)) return c.json({ error: "not_enabled" }, 409);

    const proof = await verifyAccountProof(repos, user, body.data);
    if (!proof.ok) return c.json({ error: proof.error }, 400);
    if (proof.method === "recovery") {
      await audit(c, repos, "two_factor.recovery_code_used", { type: "account", id: user.id }, {
        method: "recovery",
        context: "regenerate",
      });
    }

    const recoveryCodes = generateRecoveryCodes();
    await repos.replaceRecoveryCodes(user.id, recoveryCodes.map(hashRecoveryCode));
    await audit(c, repos, "two_factor.recovery_codes_regenerated", { type: "account", id: user.id }, {
      count: recoveryCodes.length,
    });
    return c.json({ recoveryCodes });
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
