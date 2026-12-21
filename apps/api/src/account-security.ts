/**
 * Account security: single-use e-mail tokens (password reset and e-mail
 * verification). Pure token/link helpers live here so route handlers stay
 * drizzle-free and unit-testable; data access lives in repositories.ts.
 *
 * Security properties:
 * - Tokens are 256-bit random values; only their SHA-256 hash is stored.
 * - Tokens are single-use (`used_at`) and time-limited (`expires_at`).
 * - Issuing a new token replaces any outstanding token for the same user.
 * - Password-reset requests always return the same generic response and fail
 *   soft when SMTP is unconfigured (self-host default).
 */
import { createHash, randomBytes } from "node:crypto";
import type { Mailer } from "@staysgreen/mailer";
import {
  emailVerificationEmailMessage,
  passwordResetEmailMessage,
} from "@staysgreen/mailer";
import pino from "pino";
import type { Repos } from "./repositories";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

/** Password reset links are valid for 60 minutes. */
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
/** E-mail verification links are valid for 24 hours. */
export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/** 256-bit random bearer token (hex-encoded, 64 chars). */
export function generateAccountToken(): string {
  return randomBytes(32).toString("hex");
}

/** SHA-256 hex digest stored in the database instead of the plaintext token. */
export function hashAccountToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type AccountTokenState = "valid" | "expired" | "used";

/**
 * Classifies a stored token row at `now`. Used tokens always read as "used"
 * (never "expired"), so replay attempts map to the generic invalid-token
 * response. Expiry is inclusive: `expires_at <= now` is expired.
 */
export function evaluateAccountToken(
  token: { usedAt: Date | null; expiresAt: Date },
  now: Date = new Date(),
): AccountTokenState {
  if (token.usedAt) return "used";
  if (token.expiresAt.getTime() <= now.getTime()) return "expired";
  return "valid";
}

/** Absolute dashboard link for the password-reset page. */
export function resetPasswordUrl(dashboardUrl: string, token: string): string {
  return `${dashboardUrl.replace(/\/+$/, "")}/reset-password?token=${encodeURIComponent(token)}`;
}

/** Absolute dashboard link for the e-mail verification page. */
export function verifyEmailUrl(dashboardUrl: string, token: string): string {
  return `${dashboardUrl.replace(/\/+$/, "")}/verify-email?token=${encodeURIComponent(token)}`;
}

/**
 * Issues a fresh verification token (replacing any outstanding one) and
 * e-mails the link. Never throws: returns false when SMTP is disabled or the
 * send fails, so registration/resend still succeed. Callers log/ignore.
 */
export async function sendVerificationEmail(
  repos: Repos,
  mailer: Mailer | null,
  user: { id: string; email: string },
  dashboardUrl: string,
): Promise<boolean> {
  if (!mailer) return false;
  try {
    const token = generateAccountToken();
    await repos.createEmailVerificationToken({
      userId: user.id,
      tokenHash: hashAccountToken(token),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
    });
    const message = emailVerificationEmailMessage(
      verifyEmailUrl(dashboardUrl, token),
      EMAIL_VERIFICATION_TTL_MS / (60 * 60 * 1000),
    );
    return await mailer.send(user.email, message.subject, message.text, message.html);
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), userId: user.id },
      "verification e-mail could not be sent",
    );
    return false;
  }
}

/**
 * Issues a fresh password-reset token (replacing any outstanding one) and
 * e-mails the link. Never throws: returns false when SMTP is disabled or the
 * send fails. The caller must still answer with the generic accepted response.
 */
export async function sendPasswordResetEmail(
  repos: Repos,
  mailer: Mailer | null,
  user: { id: string; email: string },
  dashboardUrl: string,
): Promise<boolean> {
  if (!mailer) return false;
  try {
    const token = generateAccountToken();
    await repos.createPasswordResetToken({
      userId: user.id,
      tokenHash: hashAccountToken(token),
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
    });
    const message = passwordResetEmailMessage(
      resetPasswordUrl(dashboardUrl, token),
      PASSWORD_RESET_TTL_MS / (60 * 1000),
    );
    return await mailer.send(user.email, message.subject, message.text, message.html);
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), userId: user.id },
      "password reset e-mail could not be sent",
    );
    return false;
  }
}
