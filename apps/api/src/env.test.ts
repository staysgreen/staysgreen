import { describe, expect, it } from "vitest";
import { loadEnv } from "./env";

const DATABASE_URL = "postgres://monitoring:monitoring@localhost:5432/test";
const JWT_SECRET = "unit-test-secret-0123456789abcdef";

describe("loadEnv", () => {
  it("applies defaults when optional vars are missing", () => {
    const env = loadEnv({ DATABASE_URL, JWT_SECRET });
    expect(env.port).toBe(3000);
    expect(env.logLevel).toBe("info");
    expect(env.redisUrl).toBeNull();
    expect(env.r2).toBeNull();
    expect(env.retentionDefaultDays).toBe(14);
    expect(env.dbPoolMax).toBe(10);
    expect(env.rateLimit).toEqual({
      subscribePerMinute: 10,
      publicPerMinute: 600,
      authPerMinute: 30,
      loginMaxFailures: 5,
      loginEmailMaxFailures: 20,
      loginIpMaxFailures: 30,
      loginWindowSeconds: 900,
    });
    expect(env.trustProxy).toBe(true);
    expect(env.trustProxyHops).toBe(1);
    expect(env.hstsMaxAgeSeconds).toBe(15_552_000);
    expect(env.hstsIncludeSubDomains).toBe(true);
    expect(env.workerStaleSeconds).toBe(120);
    expect(env.systemHealthIntervalSeconds).toBe(30);
  });

  it("reads WORKER_STALE_SECONDS and SYSTEM_HEALTH_CHECK_INTERVAL_SECONDS with fallbacks", () => {
    const custom = loadEnv({
      DATABASE_URL,
      JWT_SECRET,
      WORKER_STALE_SECONDS: "45",
      SYSTEM_HEALTH_CHECK_INTERVAL_SECONDS: "10",
    });
    expect(custom.workerStaleSeconds).toBe(45);
    expect(custom.systemHealthIntervalSeconds).toBe(10);

    for (const bad of ["0", "-1", "1.5", "nope", "999999"]) {
      const env = loadEnv({ DATABASE_URL, JWT_SECRET, WORKER_STALE_SECONDS: bad });
      expect(env.workerStaleSeconds).toBe(120);
    }
    for (const bad of ["0", "-5", "1.5", "nope", "99999"]) {
      const env = loadEnv({
        DATABASE_URL,
        JWT_SECRET,
        SYSTEM_HEALTH_CHECK_INTERVAL_SECONDS: bad,
      });
      expect(env.systemHealthIntervalSeconds).toBe(30);
    }
  });

  it("reads DB_POOL_MAX and rejects invalid values", () => {
    expect(loadEnv({ DATABASE_URL, JWT_SECRET, DB_POOL_MAX: "25" }).dbPoolMax).toBe(25);
    expect(loadEnv({ DATABASE_URL, JWT_SECRET, DB_POOL_MAX: "" }).dbPoolMax).toBe(10);
    expect(() => loadEnv({ DATABASE_URL, JWT_SECRET, DB_POOL_MAX: "0" })).toThrow(/Invalid DB_POOL_MAX/);
    expect(() => loadEnv({ DATABASE_URL, JWT_SECRET, DB_POOL_MAX: "abc" })).toThrow(/Invalid DB_POOL_MAX/);
    expect(() => loadEnv({ DATABASE_URL, JWT_SECRET, DB_POOL_MAX: "101" })).toThrow(/Invalid DB_POOL_MAX/);
  });

  it("parses rate-limit, proxy and HSTS overrides with bounds", () => {
    const env = loadEnv({
      DATABASE_URL,
      JWT_SECRET,
      RATE_LIMIT_SUBSCRIBE_PER_MINUTE: "5",
      RATE_LIMIT_PUBLIC_PER_MINUTE: "1200",
      RATE_LIMIT_AUTH_PER_MINUTE: "45",
      LOGIN_MAX_FAILURES: "3",
      LOGIN_EMAIL_MAX_FAILURES: "12",
      LOGIN_IP_MAX_FAILURES: "50",
      LOGIN_FAILURE_WINDOW_MINUTES: "30",
      TRUST_PROXY: "false",
      TRUST_PROXY_HOPS: "2",
      HSTS_MAX_AGE_SECONDS: "0",
      HSTS_INCLUDE_SUBDOMAINS: "false",
    });
    expect(env.rateLimit).toEqual({
      subscribePerMinute: 5,
      publicPerMinute: 1200,
      authPerMinute: 45,
      loginMaxFailures: 3,
      loginEmailMaxFailures: 12,
      loginIpMaxFailures: 50,
      loginWindowSeconds: 1800,
    });
    expect(env.trustProxy).toBe(false);
    expect(env.trustProxyHops).toBe(2);
    expect(env.hstsMaxAgeSeconds).toBe(0);
    expect(env.hstsIncludeSubDomains).toBe(false);

    const invalid = loadEnv({
      DATABASE_URL,
      JWT_SECRET,
      RATE_LIMIT_SUBSCRIBE_PER_MINUTE: "0",
      RATE_LIMIT_PUBLIC_PER_MINUTE: "nope",
      RATE_LIMIT_AUTH_PER_MINUTE: "-1",
      LOGIN_MAX_FAILURES: "1000",
      LOGIN_EMAIL_MAX_FAILURES: "0",
      LOGIN_IP_MAX_FAILURES: "abc",
      LOGIN_FAILURE_WINDOW_MINUTES: "0",
      TRUST_PROXY: "maybe",
      TRUST_PROXY_HOPS: "99",
      HSTS_MAX_AGE_SECONDS: "-5",
      HSTS_INCLUDE_SUBDOMAINS: "nope",
    });
    expect(invalid.rateLimit).toEqual(loadEnv({ DATABASE_URL, JWT_SECRET }).rateLimit);
    expect(invalid.trustProxy).toBe(true);
    expect(invalid.trustProxyHops).toBe(1);
    expect(invalid.hstsMaxAgeSeconds).toBe(15_552_000);
    expect(invalid.hstsIncludeSubDomains).toBe(true);
  });

  it("reads CHECKS_RETENTION_DAYS and falls back on invalid values", () => {
    expect(loadEnv({ DATABASE_URL, JWT_SECRET, CHECKS_RETENTION_DAYS: "30" }).retentionDefaultDays).toBe(30);
    expect(loadEnv({ DATABASE_URL, JWT_SECRET, CHECKS_RETENTION_DAYS: "0" }).retentionDefaultDays).toBe(14);
    expect(loadEnv({ DATABASE_URL, JWT_SECRET, CHECKS_RETENTION_DAYS: "nope" }).retentionDefaultDays).toBe(14);
    expect(loadEnv({ DATABASE_URL, JWT_SECRET, CHECKS_RETENTION_DAYS: "99999" }).retentionDefaultDays).toBe(14);
  });

  it("reads optional REDIS_URL", () => {
    const env = loadEnv({ DATABASE_URL, JWT_SECRET, REDIS_URL: "redis://localhost:6379" });
    expect(env.redisUrl).toBe("redis://localhost:6379");
  });

  it("loads full R2 config", () => {
    const env = loadEnv({
      DATABASE_URL,
      JWT_SECRET,
      R2_ACCOUNT_ID: "acc",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET: "assets",
      R2_PUBLIC_BASE_URL: "https://assets.example.com/",
    });
    expect(env.r2).toEqual({
      accountId: "acc",
      accessKeyId: "key",
      secretAccessKey: "secret",
      bucket: "assets",
      publicBaseUrl: "https://assets.example.com",
    });
  });

  it("rejects partial R2 config (all-or-nothing)", () => {
    const env = loadEnv({ DATABASE_URL, JWT_SECRET, R2_ACCOUNT_ID: "acc", R2_BUCKET: "assets" });
    expect(env.r2).toBeNull();
  });

  it("throws when DATABASE_URL is missing", () => {
    expect(() => loadEnv({ JWT_SECRET })).toThrow(/DATABASE_URL is required/);
  });

  it("throws when JWT_SECRET is missing", () => {
    expect(() => loadEnv({ DATABASE_URL })).toThrow(/JWT_SECRET is required/);
  });

  it("throws on short JWT_SECRET", () => {
    expect(() => loadEnv({ DATABASE_URL, JWT_SECRET: "short" })).toThrow(/at least 16/);
  });

  it("throws on invalid PORT", () => {
    expect(() => loadEnv({ DATABASE_URL, JWT_SECRET, PORT: "not-a-port" })).toThrow(/Invalid PORT/);
  });

  it("throws on invalid LOG_LEVEL", () => {
    expect(() => loadEnv({ DATABASE_URL, JWT_SECRET, LOG_LEVEL: "verbose" })).toThrow(/Invalid LOG_LEVEL/);
  });

  it("defaults OAuth to disabled with localhost bases", () => {
    const env = loadEnv({ DATABASE_URL, JWT_SECRET });
    expect(env.oauth).toEqual({
      github: null,
      redirectBase: "http://localhost:3000",
      dashboardUrl: "http://localhost:3001",
    });
  });

  it("enables GitHub OAuth only with both credentials (all-or-nothing)", () => {
    const both = loadEnv({ DATABASE_URL, JWT_SECRET, GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" });
    expect(both.oauth.github).toEqual({ clientId: "id", clientSecret: "secret" });

    const partial = loadEnv({ DATABASE_URL, JWT_SECRET, GITHUB_CLIENT_ID: "id" });
    expect(partial.oauth.github).toBeNull();
  });

  it("reads OAUTH_REDIRECT_BASE and DASHBOARD_URL", () => {
    const env = loadEnv({
      DATABASE_URL,
      JWT_SECRET,
      GITHUB_CLIENT_ID: "id",
      GITHUB_CLIENT_SECRET: "secret",
      OAUTH_REDIRECT_BASE: "https://api.example.com/",
      DASHBOARD_URL: "https://app.example.com",
    });
    expect(env.oauth.redirectBase).toBe("https://api.example.com");
    expect(env.oauth.dashboardUrl).toBe("https://app.example.com");
  });

  it("keeps MCP disabled by default and requires MCP_PUBLIC_URL when enabled", () => {
    const off = loadEnv({ DATABASE_URL, JWT_SECRET });
    expect(off.mcp.enabled).toBe(false);
    expect(off.mcp.publicUrl).toBeNull();

    const on = loadEnv({
      DATABASE_URL,
      JWT_SECRET,
      MCP_ENABLED: "true",
      MCP_PUBLIC_URL: "https://api.example.com/mcp",
      DASHBOARD_URL: "https://app.example.com",
    });
    expect(on.mcp.enabled).toBe(true);
    expect(on.mcp.publicUrl).toBe("https://api.example.com/mcp");
    expect(on.mcp.allowedOrigins).toContain("https://app.example.com");

    expect(() => loadEnv({ DATABASE_URL, JWT_SECRET, MCP_ENABLED: "true" })).toThrow(/MCP_PUBLIC_URL/);
  });
});
