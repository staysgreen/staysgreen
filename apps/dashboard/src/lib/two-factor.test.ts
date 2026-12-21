import { describe, expect, it } from "vitest";
import {
  buildQrSvg,
  formatEnabledDate,
  formatRecoveryCodeInput,
  formatTotpInput,
  groupSecret,
  isValidRecoveryInput,
  isValidTotpInput,
  twoFactorErrorMessage,
} from "./two-factor";

describe("two-factor input helpers", () => {
  it("formats TOTP input as 6 digits", () => {
    expect(formatTotpInput("12 34-56abc7")).toBe("123456");
    expect(formatTotpInput("1234567890")).toBe("123456");
    expect(formatTotpInput("abc")).toBe("");
    expect(isValidTotpInput("123456")).toBe(true);
    expect(isValidTotpInput("12345")).toBe(false);
    expect(isValidTotpInput("12345a")).toBe(false);
  });

  it("formats recovery code input as XXXXX-XXXXX", () => {
    expect(formatRecoveryCodeInput("abcde fghjk")).toBe("ABCDE-FGHJK");
    expect(formatRecoveryCodeInput("ABCDEFGHJK")).toBe("ABCDE-FGHJK");
    expect(formatRecoveryCodeInput("abcde")).toBe("ABCDE");
    expect(formatRecoveryCodeInput("ab-cd-ef-gh-jk-zz")).toBe("ABCDE-FGHJK");
    expect(formatRecoveryCodeInput("!!!!")).toBe("");
    expect(isValidRecoveryInput("ABCDE-FGHJK")).toBe(true);
    expect(isValidRecoveryInput("abcde fghjk")).toBe(true);
    expect(isValidRecoveryInput("ABCDE")).toBe(false);
  });

  it("groups base32 setup secrets in fours", () => {
    expect(groupSecret("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")).toBe(
      "GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ",
    );
    expect(groupSecret("abcd")).toBe("ABCD");
  });
});

describe("QR rendering", () => {
  it("renders a local SVG with no remote image references", () => {
    const svg = buildQrSvg("otpauth://totp/StaysGreen:ada@example.com?secret=GEZDGNBVGY3TQOJQ");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("</svg>");
    // Only the SVG namespace is a URL; no remote image/href references.
    expect(svg).not.toMatch(/(?:href|src)=["']https?:/i);
    expect(svg).not.toContain("<image");
  });
});

describe("error and date helpers", () => {
  it("maps known error codes and appends remaining attempts", () => {
    expect(twoFactorErrorMessage("invalid_code", "fallback")).toBe(
      "That code didn't work. Check your app and try again.",
    );
    expect(twoFactorErrorMessage("invalid_code", "fallback", 1)).toContain("1 attempt remaining.");
    expect(twoFactorErrorMessage("invalid_code", "fallback", 4)).toContain("4 attempts remaining.");
    expect(twoFactorErrorMessage("invalid_code", "fallback", 0)).not.toContain("remaining");
    expect(twoFactorErrorMessage("challenge_expired", "fallback")).toContain("expired");
    expect(twoFactorErrorMessage("invalid_current_password", "fallback")).toContain("password");
    expect(twoFactorErrorMessage("something_unknown", "fallback")).toBe("fallback");
    expect(twoFactorErrorMessage(undefined, "fallback")).toBe("fallback");
  });

  it("formats enabled dates deterministically in UTC", () => {
    expect(formatEnabledDate("2026-05-01T12:34:56.000Z")).toBe("1 May 2026 UTC");
    expect(formatEnabledDate(null)).toBeNull();
    expect(formatEnabledDate("not-a-date")).toBeNull();
  });
});
