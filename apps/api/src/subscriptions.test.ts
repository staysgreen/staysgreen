/**
 * Unit tests for the authless public subscription endpoints (double opt-in):
 * generic 202 response, resubscribe renewal, throttling, confirm/unsubscribe
 * states and 404s — all against fake repositories (no PostgreSQL locally).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signSession } from "./auth";
import { createApp } from "./app";
import type { Database } from "@staysgreen/db";
import type { Repos } from "./repositories";

const JWT_SECRET = "unit-test-secret-0123456789abcdef";
const PAGE_ID = "44444444-4444-4444-4444-444444444444";
const SUB_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const TOKEN = "b1b2b3b4-1111-2222-3333-444455556666";

function makePage() {
  return {
    id: PAGE_ID,
    userId: null,
    workspaceId: "66666666-6666-6666-6666-666666666666",
    slug: "status",
    name: "Status",
    logoUrl: null,
    accentColor: null,
    backgroundColor: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function makeSubscriber(overrides: Record<string, unknown> = {}) {
  return {
    id: SUB_ID,
    statusPageId: PAGE_ID,
    email: "reader@example.com",
    token: TOKEN,
    confirmedAt: null,
    unsubscribedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function fakeRepos(overrides: Partial<Repos> = {}): Repos {
  return {
    ...({
      getStatusPageBySlug: vi.fn().mockResolvedValue(makePage()),
      getStatusPageById: vi.fn().mockResolvedValue(null),
      findSubscriberByEmail: vi.fn().mockResolvedValue(null),
      upsertSubscriber: vi
        .fn()
        .mockImplementation((values: Record<string, unknown>) =>
          Promise.resolve({ id: SUB_ID, ...values, confirmedAt: null, unsubscribedAt: null, createdAt: new Date() }) as never,
        ),
      confirmSubscriberByToken: vi
        .fn()
        .mockResolvedValue({ subscriber: makeSubscriber({ confirmedAt: new Date() }), state: "confirmed" }),
      unsubscribeSubscriberByToken: vi.fn().mockResolvedValue(makeSubscriber({ unsubscribedAt: new Date() })),
      incrementRateLimitBucket: vi
        .fn()
        .mockResolvedValue({ count: 1, windowStart: new Date(), retryAfterSeconds: 60 }),
      resetRateLimitBuckets: vi.fn().mockResolvedValue(undefined),
      decrementRateLimitBucket: vi.fn().mockResolvedValue(undefined),
      insertAuthEvent: vi.fn().mockResolvedValue(undefined),
      isEmailSuppressed: vi.fn().mockResolvedValue(false),
      addEmailSuppression: vi.fn().mockResolvedValue({ created: true }),
    } as unknown as Repos),
    ...overrides,
  } as Repos;
}

const fakeDb = { db: { execute: vi.fn().mockResolvedValue({}) }, pool: {} } as unknown as Database;

function fakeMailer() {
  return { send: vi.fn().mockResolvedValue(true) };
}

async function subscribe(app: ReturnType<typeof createApp>, email = "reader@example.com", slug = "status") {
  return app.request(`/v1/public/status-pages/${slug}/subscribe`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

describe("POST /v1/public/status-pages/:slug/subscribe", () => {
  it("accepts a first-time subscription with the generic 202 body", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const res = await subscribe(app);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
    expect(repos.upsertSubscriber).toHaveBeenCalledWith(
      expect.objectContaining({ statusPageId: PAGE_ID, email: "reader@example.com", token: expect.any(String) }),
    );
  });

  it("never reveals an already-subscribed e-mail (identical generic body)", async () => {
    const repos = fakeRepos({
      findSubscriberByEmail: vi.fn().mockResolvedValue(makeSubscriber({ confirmedAt: new Date() })),
    });
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    const fresh = await subscribe(app);
    const duplicate = await subscribe(app);
    expect(fresh.status).toBe(202);
    expect(duplicate.status).toBe(202);
    expect(await fresh.json()).toEqual(await duplicate.json());
  });

  it("resubscribes via the upsert (token rotation + confirmation re-send)", async () => {
    const repos = fakeRepos();
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos });
    await subscribe(app, "reader@example.com");
    await subscribe(app, "reader@example.com");
    expect(repos.upsertSubscriber).toHaveBeenCalledTimes(2);
  });

  it("sends a confirmation e-mail with confirm + unsubscribe links", async () => {
    const mailer = fakeMailer();
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos(),
      mailer: mailer as never,
      statuspagePublicUrl: "https://status.example.com/",
    });
    await subscribe(app);
    expect(mailer.send).toHaveBeenCalledTimes(1);
    const [to, subject, , html] = mailer.send.mock.calls[0] as unknown as [
      string,
      string,
      string,
      string,
    ];
    expect(to).toBe("reader@example.com");
    expect(subject).toContain("Confirm your subscription");
    const text = (mailer.send.mock.calls[0] as unknown as string[])[2];
    expect(text).toContain("https://status.example.com/confirm/");
    expect(text).toContain("https://status.example.com/unsubscribe/");
    expect(text).not.toContain("undefined");
    expect(html).toContain("https://status.example.com/confirm/");
    expect(html).toContain("StaysGreen");
    // List-Unsubscribe headers ride along as the 5th mailer.send() argument.
    const options = (mailer.send.mock.calls[0] as unknown as [string, string, string, string, { headers: Record<string, string> }])[4];
    expect(options.headers["List-Unsubscribe"]).toMatch(
      /^<https:\/\/status\.example\.com\/unsubscribe\/[0-9a-f-]+>$/,
    );
    expect(options.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("skips upsert + confirmation e-mail for suppressed addresses (still generic 202)", async () => {
    const mailer = fakeMailer();
    const repos = fakeRepos({
      isEmailSuppressed: vi.fn().mockResolvedValue(true),
    });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      mailer: mailer as never,
      statuspagePublicUrl: "https://status.example.com",
    });
    const res = await subscribe(app, "bounced@example.com");
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
    expect(repos.isEmailSuppressed).toHaveBeenCalledWith(
      "66666666-6666-6666-6666-666666666666",
      "bounced@example.com",
    );
    expect(repos.upsertSubscriber).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it("auto-suppresses when the confirmation hits a clear SMTP hard bounce", async () => {
    const addEmailSuppression = vi.fn().mockResolvedValue({ created: true });
    const repos = fakeRepos({ addEmailSuppression });
    const mailer = {
      send: vi.fn(),
      sendDetailed: vi.fn().mockResolvedValue({ ok: false, error: "hard_bounce", hardBounce: true }),
    };
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      mailer: mailer as never,
      statuspagePublicUrl: "https://status.example.com",
    });
    const res = await subscribe(app, "bounced@example.com");
    expect(res.status).toBe(202);
    expect(addEmailSuppression).toHaveBeenCalledWith({
      workspaceId: "66666666-6666-6666-6666-666666666666",
      email: "bounced@example.com",
      reason: "hard_bounce",
      createdBy: null,
    });
  });

  it("still accepts subscriptions without a mailer (self-host, no SMTP)", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos(), mailer: null });
    const res = await subscribe(app);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("404s for an unknown page and 400s for an invalid body", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({ getStatusPageBySlug: vi.fn().mockResolvedValue(null) }),
    });
    expect((await subscribe(app, "reader@example.com", "nope")).status).toBe(404);

    const app2 = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const bad = await app2.request("/v1/public/status-pages/status/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    expect(bad.status).toBe(400);
  });

  it("throttles per IP (429 rate_limited with Retry-After and a pino warn)", async () => {
    const consume = vi.fn();
    consume
      .mockResolvedValueOnce({
        allowed: true,
        limit: 10,
        count: 1,
        remaining: 9,
        retryAfterSeconds: 60,
        resetAt: new Date(),
      })
      .mockResolvedValue({
        allowed: false,
        limit: 10,
        count: 11,
        remaining: 0,
        retryAfterSeconds: 42,
        resetAt: new Date(),
      });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos(),
      rateLimiter: { consume },
    });
    const first = await subscribe(app);
    expect(first.status).toBe(202);
    const second = await subscribe(app);
    expect(second.status).toBe(429);
    expect(second.headers.get("retry-after")).toBe("42");
    expect(await second.json()).toEqual({ error: "rate_limited" });
    expect(consume).toHaveBeenCalledTimes(2);
    expect(consume).toHaveBeenCalledWith("ip:unknown");
  });

  it("uses the shared PostgreSQL bucket increment for the subscribe limiter", async () => {
    let count = 0;
    const repos = fakeRepos({
      incrementRateLimitBucket: vi.fn().mockImplementation(() => {
        count += 1;
        return Promise.resolve({
          count,
          windowStart: new Date("2026-01-01T00:00:00Z"),
          retryAfterSeconds: 60,
        });
      }),
    });
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos,
      rateLimit: {
        subscribePerMinute: 1,
        publicPerMinute: 10,
        authPerMinute: 10,
        loginMaxFailures: 5,
        loginEmailMaxFailures: 20,
        loginIpMaxFailures: 30,
        loginWindowSeconds: 900,
      },
    });
    expect((await subscribe(app)).status).toBe(202);
    const limited = await subscribe(app);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(repos.incrementRateLimitBucket).toHaveBeenCalledWith("rl:subscribe:ip:unknown", 60);
  });
});

describe("GET /v1/public/subscriptions/:token/confirm", () => {
  function confirmApp(state: "confirmed" | "already_confirmed" | "unsubscribed") {
    const subscriber = makeSubscriber({
      confirmedAt:
        state === "confirmed" ? new Date() : state === "already_confirmed" ? new Date("2026-01-02T00:00:00Z") : null,
      unsubscribedAt: state === "unsubscribed" ? new Date() : null,
    });
    return createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({ confirmSubscriberByToken: vi.fn().mockResolvedValue({ subscriber, state }) }),
    });
  }

  it("fresh confirmation returns 200 { ok, state: confirmed }", async () => {
    const res = await confirmApp("confirmed").request(`/v1/public/subscriptions/${TOKEN}/confirm`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, state: "confirmed" });
  });

  it("repeat confirmation is idempotent (already_confirmed)", async () => {
    const res = await confirmApp("already_confirmed").request(`/v1/public/subscriptions/${TOKEN}/confirm`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, state: "already_confirmed" });
  });

  it("a token whose row unsubscribed reports the unsubscribed state", async () => {
    const res = await confirmApp("unsubscribed").request(`/v1/public/subscriptions/${TOKEN}/confirm`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, state: "unsubscribed" });
  });

  it("404s for unknown tokens and non-uuid tokens", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({ confirmSubscriberByToken: vi.fn().mockResolvedValue({ subscriber: null, state: "confirmed" }) }),
    });
    expect((await app.request(`/v1/public/subscriptions/${TOKEN}/confirm`)).status).toBe(404);
    expect((await app.request("/v1/public/subscriptions/not-a-uuid/confirm")).status).toBe(404);
  });
});

describe("POST /v1/public/subscriptions/:token/unsubscribe", () => {
  it("200s idempotently on fresh and repeat unsubscribe", async () => {
    const app = createApp({ db: fakeDb, jwtSecret: JWT_SECRET, repos: fakeRepos() });
    const res = await app.request(`/v1/public/subscriptions/${TOKEN}/unsubscribe`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const again = await app.request(`/v1/public/subscriptions/${TOKEN}/unsubscribe`, { method: "POST" });
    expect(again.status).toBe(200);
  });

  it("404s for unknown tokens and non-uuid tokens", async () => {
    const app = createApp({
      db: fakeDb,
      jwtSecret: JWT_SECRET,
      repos: fakeRepos({ unsubscribeSubscriberByToken: vi.fn().mockResolvedValue(null) }),
    });
    expect((await app.request(`/v1/public/subscriptions/${TOKEN}/unsubscribe`, { method: "POST" })).status).toBe(404);
    expect((await app.request("/v1/public/subscriptions/short/unsubscribe", { method: "POST" })).status).toBe(404);
  });
});
