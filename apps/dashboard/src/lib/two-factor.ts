/**
 * Client-side helpers for the two-factor setup and login-challenge forms.
 * Pure (no React) so they can be unit-tested with vitest.
 */
import qrcode from "qrcode-generator";

/** Digits only, capped at the standard 6-digit TOTP length. */
export function formatTotpInput(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}

/** Uppercases an alphanumeric recovery code and inserts the display dash (XXXXX-XXXXX). */
export function formatRecoveryCodeInput(raw: string): string {
  const clean = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10);
  return clean.length > 5 ? `${clean.slice(0, 5)}-${clean.slice(5)}` : clean;
}

export function isValidTotpInput(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

export function isValidRecoveryInput(code: string): boolean {
  return code.replace(/[^A-Za-z0-9]/g, "").length === 10;
}

/** Groups a base32 setup key in blocks of four for easier manual entry. */
export function groupSecret(secret: string): string {
  const clean = secret.replace(/\s+/g, "").toUpperCase();
  return clean.replace(/(.{4})/g, "$1 ").trim();
}

/**
 * Renders a QR code locally as an SVG string (no network / no external QR
 * service — the TOTP secret never leaves the browser for rendering).
 */
export function buildQrSvg(data: string): string {
  const qr = qrcode(0, "M");
  qr.addData(data, "Byte");
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 1, scalable: true });
}

const ERROR_MESSAGES: Record<string, string> = {
  invalid_code: "That code didn't work. Check your app and try again.",
  invalid_body: "Enter a valid code.",
  challenge_invalid: "This sign-in attempt is no longer valid. Please sign in again.",
  challenge_used: "This sign-in attempt has already been used. Please sign in again.",
  challenge_expired: "This sign-in attempt expired. Please sign in again.",
  challenge_locked: "Too many incorrect attempts. Please sign in again.",
  challenge_missing: "Your sign-in attempt was lost. Please sign in again.",
  invalid_current_password: "That current password is not correct.",
  current_password_required: "Enter your current password.",
  setup_required: "Start two-factor setup again to get a new key.",
  setup_expired: "Your setup key expired. Start setup again.",
  already_enabled: "Two-factor authentication is already enabled.",
  not_enabled: "Two-factor authentication is not enabled.",
  unauthorized: "Your session expired. Please sign in again.",
};

export function twoFactorErrorMessage(
  error: string | undefined | null,
  fallback: string,
  attemptsRemaining?: number | null,
): string {
  if (error === "invalid_code" && typeof attemptsRemaining === "number" && attemptsRemaining > 0) {
    return `${ERROR_MESSAGES.invalid_code} ${attemptsRemaining} ${
      attemptsRemaining === 1 ? "attempt" : "attempts"
    } remaining.`;
  }
  return (error && ERROR_MESSAGES[error]) || fallback;
}

/** Fixed UTC date label (SSR and client markup match). */
export function formatEnabledDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date)} UTC`;
}
