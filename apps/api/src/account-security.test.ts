import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  EMAIL_VERIFICATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  evaluateAccountToken,
  generateAccountToken,
  hashAccountToken,
  resetPasswordUrl,
  verifyEmailUrl,
} from "./account-security";
import {
  emailVerificationEmailMessage,
  passwordResetEmailMessage,
} from "@staysgreen/mailer";

describe("account security tokens", () => {
  it("generates cryptographically random 256-bit hex tokens", () => {
    const a = generateAccountToken();
    const b = generateAccountToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it("hashes tokens with SHA-256 for storage", () => {
    const token = "a".repeat(64);
    const expected = createHash("sha256").update(token).digest("hex");
    expect(hashAccountToken(token)).toBe(expected);
    expect(hashAccountToken(token)).toHaveLength(64);
    expect(hashAccountToken(token)).not.toContain(token);
  });

  it("uses a 60-minute reset TTL and a 24-hour verification TTL", () => {
    expect(PASSWORD_RESET_TTL_MS).toBe(60 * 60 * 1000);
    expect(EMAIL_VERIFICATION_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("classifies token rows as valid, expired or used", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const future = new Date("2026-01-01T12:01:00Z");
    const exact = new Date("2026-01-01T12:00:00Z");
    const past = new Date("2026-01-01T11:59:59Z");

    expect(evaluateAccountToken({ usedAt: null, expiresAt: future }, now)).toBe("valid");
    // expiry is inclusive: expires_at <= now is expired
    expect(evaluateAccountToken({ usedAt: null, expiresAt: exact }, now)).toBe("expired");
    expect(evaluateAccountToken({ usedAt: null, expiresAt: past }, now)).toBe("expired");
    // used always wins over expired
    expect(evaluateAccountToken({ usedAt: now, expiresAt: future }, now)).toBe("used");
    expect(evaluateAccountToken({ usedAt: now, expiresAt: past }, now)).toBe("used");
  });

  it("builds absolute dashboard links and trims trailing slashes", () => {
    expect(resetPasswordUrl("https://app.example.com/", "ab+c")).toBe(
      "https://app.example.com/reset-password?token=ab%2Bc",
    );
    expect(verifyEmailUrl("https://app.example.com///", "abc123")).toBe(
      "https://app.example.com/verify-email?token=abc123",
    );
  });
});

describe("account e-mail messages", () => {
  it("builds the password-reset e-mail with the reset link in text and HTML", () => {
    const url = "https://app.example.com/reset-password?token=abc&x=1";
    const msg = passwordResetEmailMessage(url, 60);
    expect(msg.subject).toBe("Reset your StaysGreen password");
    expect(msg.text).toContain(url);
    expect(msg.text).toContain("60 minutes");
    expect(msg.text).toContain("ignore this e-mail");
    expect(msg.html).toContain("https://app.example.com/reset-password?token=abc&amp;x=1");
    expect(msg.html).toContain("Reset password");
  });

  it("builds the verification e-mail with the verify link in text and HTML", () => {
    const url = "https://app.example.com/verify-email?token=abc";
    const msg = emailVerificationEmailMessage(url, 24);
    expect(msg.subject).toBe("Verify your e-mail address");
    expect(msg.text).toContain(url);
    expect(msg.text).toContain("24 hours");
    expect(msg.html).toContain(url);
    expect(msg.html).toContain("Verify e-mail");
  });
});
