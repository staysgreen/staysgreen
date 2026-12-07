import { describe, expect, it } from "vitest";
import { checkDomainOwnership, generateVerificationToken, normalizeDomain, verificationTxtName } from "./domains";

describe("normalizeDomain", () => {
  it("lowercases and trims", () => {
    expect(normalizeDomain(" Status.Example.COM ")).toBe("status.example.com");
  });

  it("extracts the hostname from pasted URLs", () => {
    expect(normalizeDomain("https://status.example.com:443/")).toBe("status.example.com");
    expect(normalizeDomain("http://status.example.com/path")).toBe("status.example.com");
  });

  it("rejects garbage", () => {
    expect(normalizeDomain("not a domain")).toBeNull();
    expect(normalizeDomain("*.example.com")).toBeNull();
    expect(normalizeDomain("localhost")).toBeNull();
    expect(normalizeDomain("user@pass.com")).toBeNull();
    expect(normalizeDomain("")).toBeNull();
  });
});

describe("verification token", () => {
  it("generates unique, namespaced tokens", () => {
    const a = generateVerificationToken();
    const b = generateVerificationToken();
    expect(a).toMatch(/^monitoring-verification=[0-9a-f]{48}$/);
    expect(a).not.toBe(b);
  });

  it("builds the TXT record name", () => {
    expect(verificationTxtName("status.example.com")).toBe("_monitoring-verify.status.example.com");
  });
});

describe("checkDomainOwnership", () => {
  const token = generateVerificationToken();

  it("verifies when a TXT record contains the token", async () => {
    const resolver = {
      resolveTxt: async () => [["some-other=record"], [token, "extra"]],
    };
    const result = await checkDomainOwnership("status.example.com", token, resolver);
    expect(result.verified).toBe(true);
    expect(result.error).toBeNull();
  });

  it("fails cleanly when the token does not match", async () => {
    const resolver = { resolveTxt: async () => [["something-else=1"]] };
    const result = await checkDomainOwnership("status.example.com", token, resolver);
    expect(result.verified).toBe(false);
    expect(result.error).toContain("No TXT record matching");
  });

  it("reports DNS lookup failures without throwing", async () => {
    const resolver = {
      resolveTxt: async () => {
        throw new Error("ENOTFOUND");
      },
    };
    const result = await checkDomainOwnership("status.example.com", token, resolver);
    expect(result.verified).toBe(false);
    expect(result.error).toContain("DNS lookup failed");
    expect(result.error).toContain("ENOTFOUND");
  });
});
