import { describe, expect, it, vi } from "vitest";
import type { Database } from "@staysgreen/db";
import { createApp } from "./app";
import { hashPassword } from "./auth";
import type { Repos } from "./repositories";
import { DEFAULT_RATE_LIMIT_CONFIG, type RateLimitConfig } from "./rate-limit";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const WS_ID = "66666666-6666-6666-6666-666666666666";
const PAGE_ID = "44444444-4444-4444-4444-444444444444";
const PAGE = {
  id: PAGE_ID,
  workspaceId: WS_ID,
  slug: "status",
  name: "Status",
  logoUrl: null,
  accentColor: null,
  backgroundColor: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
};
const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function makeFakeRepos(options: {
  counts?: Map<string, number>;
  retryAfterSeconds?: number;
  user?: Record<string, unknown> | null;
  insertAuthEvent?: ReturnType<typeof vi.fn>;
} = {}) {
  const counts = options.counts ?? new Map<string, number>();
  const retryAfterSeconds = options.retryAfterSeconds ?? 45;
  const insertAuthEvent = options.insertAuthEvent ?? vi.fn().mockResolvedValue(undefined);
  const repo = {
    counts,
    insertAuthEvent,
    incrementRateLimitBucket: vi.fn(async (key: string, windowSeconds: number) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return {
        count,
        windowStart: new Date("2026-03-01T12:00:00Z"),
        retryAfterSeconds,
      };
    }),
    resetRateLimitBuckets: vi.fn(async (keys: string[]) => {
      for (const key of keys) counts.delete(key);
    }),
    decrementRateLimitBucket: vi.fn(async (key: string) => {
      counts.set(key, Math.max(0, (counts.get(key) ?? 0) - 1));
    }),
    getUserByEmail: vi.fn().mockResolvedValue(options.user ?? null),
    getUserById: vi.fn().mockResolvedValue(null),
    insertUser: vi.fn().mockImplementation(async (values: Record<string, unknown>) => ({
      id: USER_ID,
      email: values.email,
      name: values.name ?? null,
      passwordHash: values.passwordHash ?? null,
      createdAt: new Date(),
    })),
    createWorkspace: vi.fn().mockResolvedValue({ id: WS_ID, name: "Workspace", createdAt: new Date() }),
    addMember: vi.fn().mockResolvedValue({ workspaceId: WS_ID, userId: USER_ID, role: "owner" }),
    createSession: vi.fn().mockResolvedValue({
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      userId: USER_ID,
      expiresAt: new Date(Date.now() + 3600_000),
      userAgent: null,
      ip: null,
      createdAt: new Date(),
      lastSeenAt: new Date(),
      revokedAt: null,
    }),
    getStatusPageBySlug: vi.fn().mockResolvedValue(PAGE),
    getDomainByHost: vi.fn().mockResolvedValue(null),
    getStatusPageById: vi.fn().mockResolvedValue(PAGE),
    upsertSubscriber: vi.fn().mockResolvedValue({
      id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      statusPageId: PAGE_ID,
      email: "reader@example.com",
      token: "cccccccc-cccc-cccc-cccc-cccccccccccc",
      confirmedAt: null,
      unsubscribedAt: null,
      createdAt: new Date(),
    }),
    confirmSubscriberByToken: vi.fn().mockResolvedValue({ subscriber: null, state: "confirmed" }),
    unsubscribeSubscriberByToken: vi.fn().mockResolvedValue(null),
  };
  return { repos: repo as unknown as Repos, raw: repo };
}

function config(overrides: Partial<RateLimitConfig> = {}): RateLimitConfig {
  return {
    ...DEFAULT_RATE_LIMIT_CONFIG,
    subscribePerMinute: 100,
    publicPerMinute: 100,
    authPerMinute: 100,
    ...overrides,
  };
}

async function loginRequest(
  app: ReturnType<typeof createApp>,
  email: string,
  password: string,
  ip = "203.0.113.1",
) {
  return app.request("/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ email, password }),
  });
}

describe("API security headers", () => {
  it("adds baseline headers and strict CSP to responses", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: makeFakeRepos().repos });
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("permissions-policy")).toContain("camera=()");
    expect(res.headers.get("permissions-policy")).toContain("microphone=()");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toBe(
      "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    expect(res.headers.get("strict-transport-security")).toBeNull();
  });

  it("emits HSTS when behind an HTTPS proxy and allows disabling HSTS", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: makeFakeRepos().repos,
      trustProxy: true,
      hstsMaxAgeSeconds: 31_536_000,
      hstsIncludeSubDomains: false,
    });
    const res = await app.request("/health", { headers: { "x-forwarded-proto": "https" } });
    expect(res.headers.get("strict-transport-security")).toBe("max-age=31536000");

    const disabled = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: makeFakeRepos().repos,
      trustProxy: true,
      hstsMaxAgeSeconds: 0,
    });
    const res2 = await disabled.request("/health", { headers: { "x-forwarded-proto": "https" } });
    expect(res2.headers.get("strict-transport-security")).toBeNull();
  });

  it("ignores X-Forwarded-Proto for HSTS when proxy trust is disabled", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: makeFakeRepos().repos,
      trustProxy: false,
    });
    const res = await app.request("/health", { headers: { "x-forwarded-proto": "https" } });
    expect(res.headers.get("strict-transport-security")).toBeNull();
  });
});

describe("login brute-force protection", () => {
  it("locks after repeated failures with 429 + Retry-After, audits failed/locked attempts, and stays generic", async () => {
    const user = {
      id: USER_ID,
      email: "victim@example.com",
      name: "Victim",
      passwordHash: await hashPassword("correct-horse-battery"),
    };
    const fake = makeFakeRepos({ user, retryAfterSeconds: 45 });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fake.repos,
      rateLimit: config({ loginMaxFailures: 2, loginWindowSeconds: 900 }),
    });
    const first = await loginRequest(app, "victim@example.com", "wrong-1");
    expect(first.status).toBe(401);
    expect(await first.json()).toEqual({ error: "invalid_credentials" });
    const second = await loginRequest(app, "victim@example.com", "wrong-2");
    expect(second.status).toBe(401);
    const locked = await loginRequest(app, "victim@example.com", "correct-horse-battery");
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBe("45");
    expect(await locked.json()).toEqual({ error: "too_many_attempts" });

    const events = fake.raw.insertAuthEvent.mock.calls.map((call) => call[0]);
    expect(events.map((e) => e.event)).toEqual([
      "auth.login_failed",
      "auth.login_failed",
      "auth.login_locked",
    ]);
    expect(events[2]).toMatchObject({
      email: "victim@example.com",
      ip: "203.0.113.1",
      metadata: expect.objectContaining({ lockedSignals: ["pair"] }),
    });

    // Locked response is identical for an unknown e-mail (no enumeration).
    const unknown = await loginRequest(app, "nobody@example.com", "whatever");
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual({ error: "invalid_credentials" });
  });

  it("cannot lock a victim out from a different IP (pair-scoped lockout)", async () => {
    const user = {
      id: USER_ID,
      email: "victim@example.com",
      name: "Victim",
      passwordHash: await hashPassword("correct-horse-battery"),
    };
    const fake = makeFakeRepos({ user });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fake.repos,
      rateLimit: config({ loginMaxFailures: 1, loginEmailMaxFailures: 20, loginIpMaxFailures: 20 }),
    });
    expect((await loginRequest(app, "victim@example.com", "bad", "203.0.113.10")).status).toBe(401);
    expect((await loginRequest(app, "victim@example.com", "bad", "203.0.113.10")).status).toBe(429);
    // Legitimate login from another IP still succeeds.
    const ok = await loginRequest(app, "victim@example.com", "correct-horse-battery", "198.51.100.20");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ token: expect.any(String) });
  });

  it("resets account counters on successful login", async () => {
    const user = {
      id: USER_ID,
      email: "victim@example.com",
      name: "Victim",
      passwordHash: await hashPassword("correct-horse-battery"),
    };
    const fake = makeFakeRepos({ user });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fake.repos,
      rateLimit: config({ loginMaxFailures: 2, loginEmailMaxFailures: 50, loginIpMaxFailures: 50 }),
    });
    expect((await loginRequest(app, "victim@example.com", "bad")).status).toBe(401);
    const ok = await loginRequest(app, "victim@example.com", "correct-horse-battery");
    expect(ok.status).toBe(200);
    expect(fake.raw.resetRateLimitBuckets).toHaveBeenCalledWith([
      "auth:login:pair:victim@example.com|203.0.113.1",
      "auth:login:email:victim@example.com",
    ]);
    expect(fake.raw.decrementRateLimitBucket).toHaveBeenCalledWith(
      "auth:login:ip:203.0.113.1",
      900,
    );
    // Counters were cleared: two more failures are allowed again before locking.
    expect((await loginRequest(app, "victim@example.com", "bad")).status).toBe(401);
    expect((await loginRequest(app, "victim@example.com", "bad")).status).toBe(401);
    expect((await loginRequest(app, "victim@example.com", "bad")).status).toBe(429);
  });

  it("rate-limits login and register per IP via the shared auth limiter and audits it", async () => {
    const fake = makeFakeRepos();
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fake.repos,
      rateLimit: config({ authPerMinute: 1 }),
    });
    const badRegister = await app.request("/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.50" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    expect(badRegister.status).toBe(400);
    const limitedRegister = await app.request("/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.50" },
      body: JSON.stringify({ email: "new@example.com", password: "longenough1" }),
    });
    expect(limitedRegister.status).toBe(429);
    expect(limitedRegister.headers.get("retry-after")).toBe("45");
    expect(await limitedRegister.json()).toEqual({ error: "rate_limited" });
    expect(fake.raw.insertAuthEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: "auth.register_rate_limited", ip: "203.0.113.50" }),
    );

    const limitedLogin = await loginRequest(app, "a@b.co", "pw", "203.0.113.50");
    expect(limitedLogin.status).toBe(429);
    expect(fake.raw.insertAuthEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: "auth.login_rate_limited", ip: "203.0.113.50" }),
    );
  });

  it("registers a new user when under the auth limit", async () => {
    const fake = makeFakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fake.repos });
    const res = await app.request("/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "new@example.com", password: "longenough1", name: "New" }),
    });
    expect(res.status).toBe(201);
  });
});

describe("public endpoint rate limiting", () => {
  it("limits domain lookups and public subscription routes with 429 + Retry-After", async () => {
    const fake = makeFakeRepos({ retryAfterSeconds: 20 });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fake.repos,
      rateLimit: config({ publicPerMinute: 1, subscribePerMinute: 1 }),
    });
    const first = await app.request("/v1/public/domains/unknown.example.com");
    expect(first.status).toBe(404);
    const second = await app.request("/v1/public/domains/unknown.example.com");
    expect(second.status).toBe(429);
    expect(second.headers.get("retry-after")).toBe("20");
    expect(await second.json()).toEqual({ error: "rate_limited" });

    // subscribe has its own bucket and is not blocked by the public lookup bucket
    const subscribe = () =>
      app.request("/v1/public/status-pages/status/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "reader@example.com" }),
      });
    expect((await subscribe()).status).toBe(202);
    const limitedSubscribe = await subscribe();
    expect(limitedSubscribe.status).toBe(429);
    expect(limitedSubscribe.headers.get("retry-after")).toBe("20");
    expect(fake.raw.incrementRateLimitBucket).toHaveBeenCalledWith("rl:public:ip:unknown", 60);
    expect(fake.raw.incrementRateLimitBucket).toHaveBeenCalledWith("rl:subscribe:ip:unknown", 60);
  });

  it("rate-limits and audits account-security and two-factor endpoints via the shared auth bucket", async () => {
    const fake = makeFakeRepos({ retryAfterSeconds: 30 });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fake.repos,
      rateLimit: config({ authPerMinute: 1 }),
    });
    const headers = { "content-type": "application/json", "x-forwarded-for": "203.0.113.77" };
    // First auth request consumes the per-IP budget.
    const first = await app.request("/v1/auth/login", {
      method: "POST",
      headers,
      body: JSON.stringify({ email: "not-an-email" }),
    });
    expect(first.status).toBe(400);

    const cases: Array<{ path: string; body: unknown; event: string }> = [
      { path: "/v1/auth/forgot-password", body: { email: "a@b.co" }, event: "auth.password_reset_rate_limited" },
      { path: "/v1/auth/reset-password", body: { token: "x", password: "newpassword1" }, event: "auth.password_reset_rate_limited" },
      { path: "/v1/auth/verify-email", body: { token: "x" }, event: "auth.verification_rate_limited" },
      { path: "/v1/auth/2fa/verify", body: { challengeToken: "x", code: "123456" }, event: "auth.two_factor_rate_limited" },
    ];
    for (const entry of cases) {
      const res = await app.request(entry.path, {
        method: "POST",
        headers,
        body: JSON.stringify(entry.body),
      });
      expect(res.status, entry.path).toBe(429);
      expect(res.headers.get("retry-after")).toBe("30");
      expect(await res.json()).toEqual({ error: "rate_limited" });
      expect(fake.raw.insertAuthEvent).toHaveBeenCalledWith(
        expect.objectContaining({ event: entry.event, ip: "203.0.113.77" }),
      );
    }
  });

  it("limits confirm and unsubscribe endpoints too", async () => {
    const fake = makeFakeRepos({ retryAfterSeconds: 20 });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fake.repos,
      rateLimit: config({ publicPerMinute: 1 }),
    });
    const token = "b1b2b3b4-1111-2222-3333-444455556666";
    expect((await app.request(`/v1/public/subscriptions/${token}/confirm`)).status).toBe(404);
    const limited = await app.request(`/v1/public/subscriptions/${token}/unsubscribe`, {
      method: "POST",
    });
    expect(limited.status).toBe(429);
  });
});
