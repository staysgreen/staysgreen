import { describe, expect, it } from "vitest";
import {
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_COUNT,
  buildOtpauthUri,
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotp,
  generateTotpSecret,
  generateTwoFactorChallengeToken,
  hasTwoFactorEnabled,
  hashRecoveryCode,
  hashTwoFactorChallengeToken,
  hotp,
  isTotpCodeFormat,
  normalizeRecoveryCode,
  verifyTotp,
} from "./two-factor";

const RFC_SECRET_BASE32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // "12345678901234567890"

describe("base32", () => {
  it("matches RFC 4648 test vectors", () => {
    const vectors: Array<[string, string]> = [
      ["", ""],
      ["f", "MY"],
      ["fo", "MZXQ"],
      ["foo", "MZXW6"],
      ["foob", "MZXW6YQ"],
      ["fooba", "MZXW6YTB"],
      ["foobar", "MZXW6YTBOI"],
    ];
    for (const [plain, encoded] of vectors) {
      expect(base32Encode(Buffer.from(plain))).toBe(encoded);
      expect(base32Decode(encoded)?.toString()).toBe(plain);
    }
  });

  it("decodes padded/lowercase input and rejects invalid characters or lengths", () => {
    expect(base32Decode("mzxw6===")?.toString()).toBe("foo");
    expect(base32Decode("MZXW 6")?.toString()).toBe("foo");
    expect(base32Decode("MZXW6!")).toBeNull();
    expect(base32Decode("A")).toBeNull(); // length mod 8 == 1
    expect(base32Decode("AAA")).toBeNull(); // length mod 8 == 3
    expect(base32Decode("AAAAAA")).toBeNull(); // length mod 8 == 6
  });

  it("generates 160-bit base32 secrets", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)?.length).toBe(20);
    expect(generateTotpSecret()).not.toBe(secret);
  });
});

describe("HOTP / TOTP (RFC 4226 & RFC 6238)", () => {
  const key = Buffer.from("12345678901234567890");

  it("matches RFC 4226 HOTP test vectors", () => {
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    expected.forEach((code, counter) => {
      expect(hotp(key, counter)).toBe(code);
    });
  });

  it("matches RFC 6238 SHA-1 TOTP test vectors (8 digits)", () => {
    const vectors: Array<[number, string]> = [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ];
    for (const [timeSeconds, expected] of vectors) {
      expect(
        generateTotp(RFC_SECRET_BASE32, { timeMs: timeSeconds * 1000, digits: 8, periodSeconds: 30 }),
      ).toBe(expected);
      expect(
        verifyTotp(RFC_SECRET_BASE32, expected, { timeMs: timeSeconds * 1000, digits: 8, periodSeconds: 30 }),
      ).toBe(true);
    }
  });

  it("produces standard 6-digit / 30s codes", () => {
    expect(generateTotp(RFC_SECRET_BASE32, { timeMs: 59_000 })).toBe("287082");
    expect(generateTotp(RFC_SECRET_BASE32, { timeMs: 1111111111_000 })).toBe("050471");
  });

  it("accepts +/-1 step drift and rejects outside the window", () => {
    const timeMs = 1_700_000_000_000;
    const previous = generateTotp(RFC_SECRET_BASE32, { timeMs: timeMs - 30_000 });
    const current = generateTotp(RFC_SECRET_BASE32, { timeMs });
    const next = generateTotp(RFC_SECRET_BASE32, { timeMs: timeMs + 30_000 });
    const tooOld = generateTotp(RFC_SECRET_BASE32, { timeMs: timeMs - 60_000 });
    const tooNew = generateTotp(RFC_SECRET_BASE32, { timeMs: timeMs + 60_000 });

    expect(verifyTotp(RFC_SECRET_BASE32, current, { timeMs })).toBe(true);
    expect(verifyTotp(RFC_SECRET_BASE32, previous, { timeMs })).toBe(true);
    expect(verifyTotp(RFC_SECRET_BASE32, next, { timeMs })).toBe(true);
    expect(verifyTotp(RFC_SECRET_BASE32, tooOld, { timeMs })).toBe(false);
    expect(verifyTotp(RFC_SECRET_BASE32, tooNew, { timeMs })).toBe(false);
    // window: 0 disables drift entirely
    expect(verifyTotp(RFC_SECRET_BASE32, previous, { timeMs, window: 0 })).toBe(false);
  });

  it("rejects malformed codes, bad secrets and bad counters", () => {
    expect(verifyTotp(RFC_SECRET_BASE32, "12345", { timeMs: 59_000 })).toBe(false);
    expect(verifyTotp(RFC_SECRET_BASE32, "abcdef", { timeMs: 59_000 })).toBe(false);
    expect(verifyTotp("not base32!", "287082", { timeMs: 59_000 })).toBe(false);
    expect(verifyTotp("", "287082", { timeMs: 59_000 })).toBe(false);
    expect(() => hotp(key, -1)).toThrow(RangeError);
    expect(() => generateTotp("!!!!")).toThrow();
    expect(isTotpCodeFormat(" 123456 ")).toBe(true);
    expect(isTotpCodeFormat("12345a")).toBe(false);
  });

  it("builds an otpauth URI with the standard parameters", () => {
    const uri = buildOtpauthUri({
      secret: RFC_SECRET_BASE32,
      accountName: "ada@example.com",
      issuer: "StaysGreen",
    });
    const url = new URL(uri);
    expect(url.protocol).toBe("otpauth:");
    expect(uri.startsWith("otpauth://totp/StaysGreen:ada%40example.com?")).toBe(true);
    expect(url.searchParams.get("secret")).toBe(RFC_SECRET_BASE32);
    expect(url.searchParams.get("issuer")).toBe("StaysGreen");
    expect(url.searchParams.get("algorithm")).toBe("SHA1");
    expect(url.searchParams.get("digits")).toBe("6");
    expect(url.searchParams.get("period")).toBe("30");
  });
});

describe("recovery codes", () => {
  it("generates 10 unique human-friendly codes", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
      // Excludes ambiguous characters I, O, 0, 1
      expect(code).not.toMatch(/[IO01]/);
      for (const char of normalizeRecoveryCode(code)) {
        expect(RECOVERY_CODE_ALPHABET).toContain(char);
      }
    }
  });

  it("normalizes and hashes codes deterministically without storing plaintext", () => {
    const code = "ABCDE-FGHJK";
    expect(normalizeRecoveryCode(" abcde fghjk ")).toBe("ABCDEFGHJK");
    expect(normalizeRecoveryCode("abcde-fghjk")).toBe("ABCDEFGHJK");
    const hash = hashRecoveryCode(code);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRecoveryCode("abcdefghjk")).toBe(hash);
    expect(hash).not.toContain("ABCDE");
    expect(hashRecoveryCode("ABCDE-FGHJL")).not.toBe(hash);
  });
});

describe("challenge tokens & state helper", () => {
  it("generates opaque tokens stored as SHA-256 hashes", () => {
    const token = generateTwoFactorChallengeToken();
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(generateTwoFactorChallengeToken()).not.toBe(token);
    const hash = hashTwoFactorChallengeToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
  });

  it("detects enabled 2FA only when both flag and secret exist", () => {
    expect(hasTwoFactorEnabled({ twoFactorEnabledAt: new Date(), twoFactorSecret: "GEZD" })).toBe(true);
    expect(hasTwoFactorEnabled({ twoFactorEnabledAt: null, twoFactorSecret: "GEZD" })).toBe(false);
    expect(hasTwoFactorEnabled({ twoFactorEnabledAt: new Date(), twoFactorSecret: null })).toBe(false);
    expect(hasTwoFactorEnabled({})).toBe(false);
  });
});
