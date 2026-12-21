/**
 * TOTP two-factor authentication primitives (RFC 6238 / RFC 4226) plus
 * single-use recovery codes and pending-challenge tokens.
 *
 * Zero dependencies: HMAC-SHA1 comes from node:crypto and base32 is
 * implemented here. Secrets/codes are never sent to any external service.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TOTP_ISSUER = "StaysGreen";
export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DRIFT_STEPS = 1;
/** Pending enrollment secret lifetime (15 minutes). */
export const TWO_FACTOR_ENROLLMENT_TTL_SECONDS = 15 * 60;
/** Pending login challenge lifetime (5 minutes). */
export const TWO_FACTOR_CHALLENGE_TTL_SECONDS = 5 * 60;
/** Wrong-code attempts allowed per pending login challenge. */
export const TWO_FACTOR_MAX_ATTEMPTS = 5;

export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODE_LENGTH = 10;
/** Unambiguous uppercase alphabet (32 symbols → unbiased byte modulo). */
export const RECOVERY_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

// ---- base32 (RFC 4648, unpadded output, tolerant input) ----

export function base32Encode(input: Buffer | Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of input) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/** Decodes base32; returns null for invalid characters/lengths. */
export function base32Decode(input: string): Buffer | null {
  const cleaned = input.trim().replace(/[\s-]/g, "").replace(/=+$/g, "").toUpperCase();
  if (cleaned.length === 0) return Buffer.alloc(0);
  // Base32 lengths mod 8 of 1, 3 and 6 cannot be produced by valid encoding.
  if ([1, 3, 6].includes(cleaned.length % 8)) return null;
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// ---- TOTP / HOTP ----

/** Generates a 160-bit base32 TOTP secret (32 characters, no padding). */
export function generateTotpSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes));
}

/** RFC 4226 HMAC-SHA1 HOTP for the given counter. */
export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  if (!Number.isInteger(counter) || counter < 0) {
    throw new RangeError("counter must be a non-negative integer");
  }
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", secret).update(counterBuffer).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary =
    ((mac[offset]! & 0x7f) << 24) |
    ((mac[offset + 1]! & 0xff) << 16) |
    ((mac[offset + 2]! & 0xff) << 8) |
    (mac[offset + 3]! & 0xff);
  const modulus = 10 ** digits;
  return (binary % modulus).toString().padStart(digits, "0");
}

export interface TotpOptions {
  /** Wall-clock time in milliseconds; defaults to Date.now(). */
  timeMs?: number;
  /** Time step in seconds; defaults to 30. */
  periodSeconds?: number;
  /** Number of digits; defaults to 6. */
  digits?: number;
}

/** RFC 6238 TOTP code for a base32 secret at the given time. */
export function generateTotp(secretBase32: string, options: TotpOptions = {}): string {
  const key = base32Decode(secretBase32);
  if (!key || key.length === 0) {
    throw new Error("invalid base32 TOTP secret");
  }
  const periodSeconds = options.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const timeMs = options.timeMs ?? Date.now();
  const counter = Math.floor(timeMs / 1000 / periodSeconds);
  return hotp(key, counter, options.digits ?? TOTP_DIGITS);
}

export interface VerifyTotpOptions extends TotpOptions {
  /** Steps of clock skew accepted in either direction; defaults to 1. */
  window?: number;
}

/** Constant-time check of a TOTP code within the +/- drift window. */
export function verifyTotp(secretBase32: string, code: string, options: VerifyTotpOptions = {}): boolean {
  const digits = options.digits ?? TOTP_DIGITS;
  const periodSeconds = options.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const window = options.window ?? TOTP_DRIFT_STEPS;
  const candidate = code.trim();
  if (!new RegExp(`^\\d{${digits}}$`).test(candidate)) return false;
  if (!Number.isInteger(window) || window < 0) return false;
  const key = base32Decode(secretBase32);
  if (!key || key.length === 0) return false;
  const nowMs = options.timeMs ?? Date.now();
  const currentCounter = Math.floor(nowMs / 1000 / periodSeconds);
  const actual = Buffer.from(candidate, "utf8");
  let matched = false;
  for (let delta = -window; delta <= window; delta++) {
    const counter = currentCounter + delta;
    if (counter < 0) continue;
    const expected = Buffer.from(hotp(key, counter, digits), "utf8");
    if (expected.length === actual.length && timingSafeEqual(expected, actual)) {
      matched = true;
    }
  }
  return matched;
}

/** Matches the 6-digit authenticator input shape (recovery codes are not numeric-only). */
export function isTotpCodeFormat(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

export interface OtpauthOptions {
  secret: string;
  accountName: string;
  issuer?: string;
  digits?: number;
  periodSeconds?: number;
}

/** Builds the standard otpauth:// URI consumed by authenticator apps. */
export function buildOtpauthUri(options: OtpauthOptions): string {
  const issuer = options.issuer ?? TOTP_ISSUER;
  const digits = options.digits ?? TOTP_DIGITS;
  const period = options.periodSeconds ?? TOTP_PERIOD_SECONDS;
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(options.accountName)}`;
  const params = new URLSearchParams({
    secret: options.secret.replace(/\s+/g, "").toUpperCase(),
    issuer,
    algorithm: "SHA1",
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ---- recovery codes ----

/** Generates human-friendly single-use recovery codes in `XXXXX-XXXXX` form. */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  const bytesNeeded = RECOVERY_CODE_LENGTH;
  while (codes.size < count) {
    const bytes = randomBytes(bytesNeeded);
    let raw = "";
    for (const byte of bytes) {
      // Alphabet length is 32, so byte % 32 is unbiased.
      raw += RECOVERY_CODE_ALPHABET[byte % RECOVERY_CODE_ALPHABET.length];
    }
    codes.add(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return [...codes];
}

/** Uppercases and strips separators so entry is forgiving ("abcd efgh" == "ABCD-EFGH"). */
export function normalizeRecoveryCode(input: string): string {
  return input.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** SHA-256 hex of the canonical recovery code (only hashes are stored). */
export function hashRecoveryCode(input: string): string {
  return createHash("sha256").update(normalizeRecoveryCode(input)).digest("hex");
}

// ---- pending challenge tokens ----

/** Opaque random token for a pending two-factor login challenge. */
export function generateTwoFactorChallengeToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 hex of a challenge token (only the hash is stored server-side). */
export function hashTwoFactorChallengeToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** True when a user row has an active confirmed TOTP secret. */
export function hasTwoFactorEnabled(user: {
  twoFactorEnabledAt?: Date | null;
  twoFactorSecret?: string | null;
}): boolean {
  return Boolean(user.twoFactorEnabledAt && user.twoFactorSecret);
}
