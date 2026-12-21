import { describe, expect, it } from "vitest";
import { isHttpsRequest, resolveClientIp } from "./client-ip";
import { buildSecurityHeaders, API_CONTENT_SECURITY_POLICY, PERMISSIONS_POLICY } from "./security-headers";

describe("resolveClientIp", () => {
  it("uses the right-most X-Forwarded-For entry when trusting one proxy hop", () => {
    expect(
      resolveClientIp({
        forwardedFor: "198.51.100.9, 203.0.113.5",
        trustProxy: true,
      }),
    ).toBe("203.0.113.5");
  });

  it("walks further left for configured proxy hops and clamps to the first entry", () => {
    expect(
      resolveClientIp({
        forwardedFor: "198.51.100.9, 192.0.2.1, 203.0.113.5",
        trustProxy: true,
        hops: 2,
      }),
    ).toBe("192.0.2.1");
    expect(
      resolveClientIp({
        forwardedFor: "198.51.100.9",
        trustProxy: true,
        hops: 5,
      }),
    ).toBe("198.51.100.9");
  });

  it("falls back to X-Real-IP and then the socket address", () => {
    expect(
      resolveClientIp({ forwardedFor: "  ", realIp: "203.0.113.8", remoteAddress: "10.0.0.1", trustProxy: true }),
    ).toBe("203.0.113.8");
    expect(resolveClientIp({ realIp: "203.0.113.8", remoteAddress: "10.0.0.1", trustProxy: true })).toBe(
      "203.0.113.8",
    );
    expect(resolveClientIp({ remoteAddress: "127.0.0.1", trustProxy: true })).toBe("127.0.0.1");
  });

  it("ignores forwarded headers when trustProxy is false", () => {
    expect(
      resolveClientIp({
        forwardedFor: "203.0.113.5",
        realIp: "203.0.113.8",
        remoteAddress: "127.0.0.1",
        trustProxy: false,
      }),
    ).toBe("127.0.0.1");
  });

  it("returns unknown when no source is available and truncates long values", () => {
    expect(resolveClientIp({ trustProxy: true })).toBe("unknown");
    expect(resolveClientIp({ realIp: "1".repeat(200), trustProxy: true })).toHaveLength(100);
    expect(resolveClientIp({ remoteAddress: "   ", trustProxy: false })).toBe("unknown");
  });
});

describe("isHttpsRequest", () => {
  it("detects a direct https URL", () => {
    expect(isHttpsRequest({ url: "https://api.example.com/health", trustProxy: false })).toBe(true);
    expect(isHttpsRequest({ url: "http://api.example.com/health", trustProxy: false })).toBe(false);
  });

  it("honors X-Forwarded-Proto only when trusting the proxy", () => {
    expect(
      isHttpsRequest({ url: "http://internal/v1", forwardedProto: "https", trustProxy: true }),
    ).toBe(true);
    expect(
      isHttpsRequest({ url: "http://internal/v1", forwardedProto: "https", trustProxy: false }),
    ).toBe(false);
    expect(
      isHttpsRequest({ url: "http://internal/v1", forwardedProto: "http", trustProxy: true }),
    ).toBe(false);
    expect(
      isHttpsRequest({ url: "http://internal/v1", forwardedProto: "https, http", trustProxy: true }),
    ).toBe(true);
  });
});

describe("buildSecurityHeaders", () => {
  it("always emits baseline headers and strict API CSP", () => {
    const headers = buildSecurityHeaders({
      https: false,
      hstsMaxAgeSeconds: 15_552_000,
      hstsIncludeSubDomains: true,
    });
    expect(headers).toMatchObject({
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": PERMISSIONS_POLICY,
      "x-frame-options": "DENY",
      "content-security-policy": API_CONTENT_SECURITY_POLICY,
    });
    expect(headers["strict-transport-security"]).toBeUndefined();
  });

  it("emits HSTS over HTTPS with optional includeSubDomains and respects 0", () => {
    expect(
      buildSecurityHeaders({
        https: true,
        hstsMaxAgeSeconds: 15_552_000,
        hstsIncludeSubDomains: true,
      })["strict-transport-security"],
    ).toBe("max-age=15552000; includeSubDomains");
    expect(
      buildSecurityHeaders({
        https: true,
        hstsMaxAgeSeconds: 3600,
        hstsIncludeSubDomains: false,
      })["strict-transport-security"],
    ).toBe("max-age=3600");
    expect(
      buildSecurityHeaders({
        https: true,
        hstsMaxAgeSeconds: 0,
        hstsIncludeSubDomains: true,
      })["strict-transport-security"],
    ).toBeUndefined();
    expect(
      buildSecurityHeaders({
        https: true,
        hstsMaxAgeSeconds: Number.NaN,
        hstsIncludeSubDomains: true,
      })["strict-transport-security"],
    ).toBeUndefined();
  });
});
