import { describe, expect, it } from "vitest";
import { isPrimaryHost, normalizeHost } from "./host";

describe("normalizeHost", () => {
  it("lowercases and strips the port", () => {
    expect(normalizeHost("Status.Example.com:3002")).toBe("status.example.com");
  });

  it("returns null for missing or blank hosts", () => {
    expect(normalizeHost(null)).toBeNull();
    expect(normalizeHost("   ")).toBeNull();
  });
});

describe("isPrimaryHost", () => {
  const primary = ["status.example.com", "www.status.example.com"];

  it("matches configured primary hosts regardless of case or port", () => {
    expect(isPrimaryHost("STATUS.EXAMPLE.COM:443", primary)).toBe(true);
    expect(isPrimaryHost("www.status.example.com", primary)).toBe(true);
  });

  it("treats localhost as primary (dev)", () => {
    expect(isPrimaryHost("localhost:3002", primary)).toBe(true);
  });

  it("treats any other host as a custom domain", () => {
    expect(isPrimaryHost("status.acme.test", primary)).toBe(false);
  });

  it("returns false for missing hosts", () => {
    expect(isPrimaryHost(null, primary)).toBe(false);
  });
});
