import { describe, expect, it } from "vitest";
import { hashPassword, signSession, verifyPassword, verifySession } from "./auth";

describe("password hashing", () => {
  it("round-trips a password", async () => {
    const stored = await hashPassword("correct horse battery staple");
    expect(stored).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(await verifyPassword("correct horse battery staple", stored)).toBe(true);
    expect(await verifyPassword("wrong password", stored)).toBe(false);
  });

  it("produces different hashes for the same password (salted)", async () => {
    const a = await hashPassword("same");
    const b = await hashPassword("same");
    expect(a).not.toBe(b);
  });

  it("rejects malformed stored hashes", async () => {
    expect(await verifyPassword("x", "garbage")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$deadbeef$deadbeef")).toBe(false);
    expect(await verifyPassword("x", "scrypt$zz$00")).toBe(false);
  });
});

describe("session tokens", () => {
  const secret = "unit-test-secret-0123456789abcdef";

  it("round-trips a session", async () => {
    const token = await signSession("user-1", secret);
    expect(await verifySession(token, secret)).toBe("user-1");
  });

  it("rejects wrong secret", async () => {
    const token = await signSession("user-1", secret);
    expect(await verifySession(token, "another-secret-0123456789abcdef")).toBeNull();
  });

  it("rejects garbage tokens", async () => {
    expect(await verifySession("not-a-jwt", secret)).toBeNull();
  });
});
