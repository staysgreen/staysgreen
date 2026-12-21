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

describe("dashboard checkCsrf", () => {
  it("allows safe methods regardless of origin", () => {
    expect(
      checkCsrf({
        method: "GET",
        url: "http://localhost:4202/api/monitors",
        headers: headerReader({ origin: "https://evil.example", "sec-fetch-site": "cross-site" }),
      }),
    ).toEqual({ ok: true });
  });

  it("allows same-origin state-changing requests", () => {
    expect(
      checkCsrf({
        method: "POST",
        url: "http://localhost:4202/api/auth/login",
        headers: headerReader({
          host: "localhost:4202",
          origin: "http://localhost:4202",
          "sec-fetch-site": "same-origin",
        }),
      }),
    ).toEqual({ ok: true });
  });

  it("rejects cross-site Sec-Fetch-Site and mismatched Origin", () => {
    expect(
      checkCsrf({
        method: "POST",
        url: "https://app.example.com/api/monitors",
        headers: headerReader({
          host: "app.example.com",
          "x-forwarded-proto": "https",
          origin: "https://evil.example",
          "sec-fetch-site": "same-origin",
        }),
      }),
    ).toEqual({ ok: false, reason: "origin_mismatch" });
    expect(
      checkCsrf({
        method: "PATCH",
        url: "https://app.example.com/api/monitors/1",
        headers: headerReader({
          host: "app.example.com",
          "x-forwarded-proto": "https",
          "sec-fetch-site": "cross-site",
        }),
      }),
    ).toEqual({ ok: false, reason: "cross_site" });
    expect(
      checkCsrf({
        method: "DELETE",
        url: "https://app.example.com/api/monitors/1",
        headers: headerReader({
          host: "app.example.com",
          "x-forwarded-proto": "https",
          "sec-fetch-site": "same-site",
        }),
      }),
    ).toEqual({ ok: false, reason: "cross_site" });
  });

  it("rejects null / malformed origins", () => {
    const url = "http://localhost:4202/api/auth/login";
    expect(
      checkCsrf({ method: "POST", url, headers: headerReader({ host: "localhost:4202", origin: "null" }) }),
    ).toEqual({ ok: false, reason: "invalid_origin" });
    expect(
      checkCsrf({
        method: "POST",
        url,
        headers: headerReader({ host: "localhost:4202", origin: "javascript:alert(1)" }),
      }),
    ).toEqual({ ok: false, reason: "invalid_origin" });
    expect(
      checkCsrf({ method: "POST", url, headers: headerReader({ host: "localhost:4202", origin: "not a url" }) }),
    ).toEqual({ ok: false, reason: "invalid_origin" });
  });

  it("uses X-Forwarded-Host/Proto behind a reverse proxy", () => {
    expect(
      checkCsrf({
        method: "POST",
        url: "http://internal:4202/api/auth/login",
        headers: headerReader({
          host: "internal:4202",
          "x-forwarded-host": "app.example.com",
          "x-forwarded-proto": "https",
          origin: "https://app.example.com",
        }),
      }),
    ).toEqual({ ok: true });
    expect(
      checkCsrf({
        method: "POST",
        url: "http://internal:4202/api/auth/login",
        headers: headerReader({
          "x-forwarded-host": "app.example.com",
          "x-forwarded-proto": "https",
          origin: "http://app.example.com",
        }),
      }),
    ).toEqual({ ok: false, reason: "origin_mismatch" });
  });

  it("allows non-browser requests with neither Origin nor Sec-Fetch-Site", () => {
    expect(
      checkCsrf({
        method: "POST",
        url: "http://localhost:4202/api/monitors",
        headers: headerReader({ host: "localhost:4202" }),
      }),
    ).toEqual({ ok: true });
  });

  it("falls back to the request URL when no Host header is present", () => {
    expect(
      checkCsrf({
        method: "POST",
        url: "https://app.example.com/api/auth/login",
        headers: headerReader({ origin: "https://app.example.com" }),
      }),
    ).toEqual({ ok: true });
    expect(
      checkCsrf({
        method: "POST",
        url: "not-a-url",
        headers: headerReader({ origin: "https://app.example.com" }),
      }),
    ).toEqual({ ok: false, reason: "origin_mismatch" });
  });
});

describe("dashboard header helpers", () => {
  it("builds a production CSP that supports Next hydration without eval", () => {
    const csp = buildCsp({ isDev: false });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self' data: blob: https:");
  });

  it("adds dev-only eval/ws allowances to the CSP", () => {
    const csp = buildCsp({ isDev: true });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws: wss:");
  });

  it("emits baseline headers and HSTS only over HTTPS", () => {
    const https = buildSecurityHeaders({
      isHttps: true,
      csp: "default-src 'self'",
      hstsMaxAgeSeconds: 3600,
      hstsIncludeSubDomains: true,
    });
    expect(https).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'self'",
      "Strict-Transport-Security": "max-age=3600; includeSubDomains",
    });
    expect(https["Permissions-Policy"]).toContain("camera=()");
    const http = buildSecurityHeaders({
      isHttps: false,
      csp: "default-src 'self'",
      hstsMaxAgeSeconds: 3600,
      hstsIncludeSubDomains: false,
    });
    expect(http["Strict-Transport-Security"]).toBeUndefined();
    const disabled = buildSecurityHeaders({
      isHttps: true,
      csp: "default-src 'self'",
      hstsMaxAgeSeconds: 0,
      hstsIncludeSubDomains: true,
    });
    expect(disabled["Strict-Transport-Security"]).toBeUndefined();
  });

  it("parses env settings with safe fallbacks", () => {
    expect(securitySettings({})).toEqual({
      trustProxy: true,
      trustProxyHops: 1,
      hstsMaxAgeSeconds: 15_552_000,
      hstsIncludeSubDomains: true,
    });
    expect(
      securitySettings({
        TRUST_PROXY: "false",
        TRUST_PROXY_HOPS: "2",
        HSTS_MAX_AGE_SECONDS: "0",
        HSTS_INCLUDE_SUBDOMAINS: "off",
      }),
    ).toEqual({
      trustProxy: false,
      trustProxyHops: 2,
      hstsMaxAgeSeconds: 0,
      hstsIncludeSubDomains: false,
    });
    expect(
      securitySettings({ TRUST_PROXY: "nope", TRUST_PROXY_HOPS: "99", HSTS_MAX_AGE_SECONDS: "-1" }),
    ).toEqual({
      trustProxy: true,
      trustProxyHops: 1,
      hstsMaxAgeSeconds: 15_552_000,
      hstsIncludeSubDomains: true,
    });
  });

  it("resolves forwarded client IPs from the right and ignores them when trustProxy=false", () => {
    expect(
      resolveForwardedClientIp(headerReader({ "x-forwarded-for": "198.51.100.1, 203.0.113.9" }), {}),
    ).toBe("203.0.113.9");
    expect(
      resolveForwardedClientIp(
        headerReader({ "x-forwarded-for": "198.51.100.1, 192.0.2.5, 203.0.113.9" }),
        { TRUST_PROXY_HOPS: "2" },
      ),
    ).toBe("192.0.2.5");
    expect(resolveForwardedClientIp(headerReader({ "x-real-ip": "203.0.113.8" }), {})).toBe("203.0.113.8");
    expect(
      resolveForwardedClientIp(headerReader({ "x-forwarded-for": "203.0.113.9" }), { TRUST_PROXY: "false" }),
    ).toBeNull();
    expect(resolveForwardedClientIp(headerReader({}), {})).toBeNull();
  });

  it("detects HTTPS from direct URL or trusted forwarded proto", () => {
    expect(isHttpsRequest({ url: "https://app.example.com/", forwardedProto: null, trustProxy: false })).toBe(true);
    expect(isHttpsRequest({ url: "http://app/", forwardedProto: "https", trustProxy: true })).toBe(true);
    expect(isHttpsRequest({ url: "http://app/", forwardedProto: "https", trustProxy: false })).toBe(false);
    expect(isHttpsRequest({ url: "http://app/", forwardedProto: "http", trustProxy: true })).toBe(false);
  });
});
