import { describe, expect, it } from "vitest";
import {
  buildCsp,
  buildSecurityHeaders,
  checkCsrf,
  isHttpsRequest,
  resolveForwardedClientIp,
  securitySettings,
} from "./security";

function headerReader(map: Record<string, string>) {
  return { get: (name: string) => map[name.toLowerCase()] ?? null };
}

describe("statuspage checkCsrf", () => {
  it("allows safe methods and same-origin POST", () => {
    expect(checkCsrf({ method: "GET", headers: headerReader({ origin: "https://evil.example" }) })).toEqual({
      ok: true,
    });
    expect(
      checkCsrf({
        method: "POST",
        url: "https://status.example.com/api/subscribe",
        headers: headerReader({
          host: "status.example.com",
          "x-forwarded-proto": "https",
          origin: "https://status.example.com",
          "sec-fetch-site": "same-origin",
        }),
      }),
    ).toEqual({ ok: true });
  });

  it("blocks cross-site and mismatched origins on subscribe", () => {
    expect(
      checkCsrf({
        method: "POST",
        url: "https://status.example.com/api/subscribe",
        headers: headerReader({
          host: "status.example.com",
          "x-forwarded-proto": "https",
          origin: "https://evil.example",
        }),
      }),
    ).toEqual({ ok: false, reason: "origin_mismatch" });
    expect(
      checkCsrf({
        method: "POST",
        url: "https://status.example.com/api/subscribe",
        headers: headerReader({
          host: "status.example.com",
          "x-forwarded-proto": "https",
          "sec-fetch-site": "cross-site",
        }),
      }),
    ).toEqual({ ok: false, reason: "cross_site" });
    expect(
      checkCsrf({
        method: "POST",
        url: "https://status.example.com/api/subscribe",
        headers: headerReader({ host: "status.example.com", origin: "null", "x-forwarded-proto": "https" }),
      }),
    ).toEqual({ ok: false, reason: "invalid_origin" });
  });
});

describe("statuspage header helpers", () => {
  it("builds a CSP that allows inline Next hydration/styles and HTTPS/HTTP logos", () => {
    const csp = buildCsp({ isDev: false });
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("img-src 'self' data: blob: https: http:");
    expect(buildCsp({ isDev: true })).toContain("'unsafe-eval'");
  });

  it("emits HSTS only over HTTPS", () => {
    const https = buildSecurityHeaders({
      isHttps: true,
      csp: "default-src 'self'",
      hstsMaxAgeSeconds: 15_552_000,
      hstsIncludeSubDomains: true,
    });
    expect(https["Strict-Transport-Security"]).toBe("max-age=15552000; includeSubDomains");
    expect(https["X-Content-Type-Options"]).toBe("nosniff");
    expect(https["X-Frame-Options"]).toBe("DENY");
    expect(
      buildSecurityHeaders({
        isHttps: false,
        csp: "default-src 'self'",
        hstsMaxAgeSeconds: 15_552_000,
        hstsIncludeSubDomains: true,
      })["Strict-Transport-Security"],
    ).toBeUndefined();
  });

  it("resolves forwarded IPs and parses settings", () => {
    expect(securitySettings({}).trustProxy).toBe(true);
    expect(securitySettings({ TRUST_PROXY: "false" }).trustProxy).toBe(false);
    expect(resolveForwardedClientIp(headerReader({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }), {})).toBe(
      "2.2.2.2",
    );
    expect(
      resolveForwardedClientIp(headerReader({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }), {
        TRUST_PROXY: "false",
      }),
    ).toBeNull();
    expect(isHttpsRequest({ url: "http://internal", forwardedProto: "https", trustProxy: true })).toBe(true);
    expect(isHttpsRequest({ url: "http://internal", forwardedProto: "https", trustProxy: false })).toBe(false);
  });
});
