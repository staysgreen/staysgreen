/**
 * Pure UI logic for the account-security screens (password reset, e-mail
 * verification). Kept framework-free so it can be unit-tested with Vitest.
 */

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

/** Client-side password rule mirroring the API's Zod schema (min 8, max 200). */
export function validateNewPassword(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return "Use at least 8 characters.";
  if (password.length > MAX_PASSWORD_LENGTH) return "Password must be at most 200 characters.";
  return null;
}

/** Confirmation rule: empty confirm does not nag until the user types. */
export function validatePasswordConfirmation(password: string, confirm: string): string | null {
  if (!confirm) return null;
  return password === confirm ? null : "Passwords do not match.";
}

export function canSubmitPasswordForm(password: string, confirm: string): boolean {
  return (
    validateNewPassword(password) === null &&
    validatePasswordConfirmation(password, confirm) === null &&
    password === confirm
  );
}

export type ResetPasswordFailure = "expired" | "invalid" | "invalid_body" | "generic";

/** Maps an API error/status from POST /v1/auth/reset-password to a UI state. */
export function classifyResetPasswordFailure(
  status: number,
  error?: string | null,
): ResetPasswordFailure {
  if (status === 410 || error === "token_expired") return "expired";
  if (error === "invalid_token") return "invalid";
  if (error === "invalid_body") return "invalid_body";
  return "generic";
}

export type VerifyEmailFailure = "expired" | "invalid" | "generic";

/** Maps an API error/status from POST /v1/auth/verify-email to a UI state. */
export function classifyVerifyEmailFailure(
  status: number,
  error?: string | null,
): VerifyEmailFailure {
  if (status === 410 || error === "token_expired") return "expired";
  if (error === "invalid_token" || status === 400) return "invalid";
  return "generic";
}

/**
 * Generic forgot-password confirmation copy. Never confirms whether the
 * address exists; when SMTP is unconfigured it explains why no e-mail arrives.
 */
export function forgotPasswordSuccessMessage(emailAvailable: boolean): string {
  if (!emailAvailable) {
    return "If an account exists for that e-mail address, a reset link would be sent — but e-mail delivery is not configured on this server.";
  }
  return "If an account exists for that e-mail address, we've sent a password reset link. It expires in 60 minutes.";
}

export function emailDeliveryUnavailableMessage(): string {
  return "Account e-mails (password resets and verification links) cannot be sent until an administrator configures SMTP.";
}

export function resetLinkErrorMessage(kind: "expired" | "invalid"): {
  title: string;
  description: string;
} {
  if (kind === "expired") {
    return {
      title: "This reset link has expired",
      description: "Password reset links are valid for 60 minutes. Request a new one to continue.",
    };
  }
  return {
    title: "This reset link is invalid",
    description: "The link is malformed, was already used, or has been replaced by a newer request.",
  };
}

export function verifyEmailErrorMessage(kind: "expired" | "invalid"): {
  title: string;
  description: string;
} {
  if (kind === "expired") {
    return {
      title: "This verification link has expired",
      description: "Verification links are valid for 24 hours. Request a new one to verify your e-mail.",
    };
  }
  return {
    title: "This verification link is invalid",
    description: "The link is malformed, was already used, or has been replaced by a newer e-mail.",
  };
}
