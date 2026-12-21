import { describe, expect, it, vi } from "vitest";
import {
  createFixedWindowRateLimiter,
  createRepoRateLimitStore,
  type RateLimitBucketResult,
  type RateLimitStore,
} from "./rate-limit";
import { createLoginThrottle, normalizeThrottleEmail } from "./auth-throttle";

class MemoryStore implements RateLimitStore {
  counts = new Map<string, number>();
  windows = new Map<string, number>();
  resets: string[][] = [];
  windowStart = new Date("2026-01-01T00:00:00.000Z");
  retryAfterSeconds = 42;

  async increment(key: string, windowSeconds: number): Promise<RateLimitBucketResult> {
    this.windows.set(key, windowSeconds);
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return {
      count,
      windowStart: this.windowStart,
      retryAfterSeconds: this.retryAfterSeconds,
    };
  }

  async reset(keys: string[]): Promise<void> {
    this.resets.push(keys);
    for (const key of keys) this.counts.delete(key);
  }

  releases: Array<{ key: string; windowSeconds: number }> = [];

  async release(key: string, windowSeconds: number): Promise<void> {
    this.releases.push({ key, windowSeconds });
    this.counts.set(key, Math.max(0, (this.counts.get(key) ?? 0) - 1));
  }
}

describe("createFixedWindowRateLimiter", () => {
  it("allows up to the limit then denies with Retry-After metadata", async () => {
    const store = new MemoryStore();
    const limiter = createFixedWindowRateLimiter({
      limit: 2,
      windowSeconds: 60,
      prefix: "rl:test",
      store,
    });
    const first = await limiter.consume("ip:1.2.3.4");
    expect(first).toMatchObject({ allowed: true, limit: 2, count: 1, remaining: 1 });
    expect(first.retryAfterSeconds).toBe(42);
    expect(first.resetAt.toISOString()).toBe("2026-01-01T00:01:00.000Z");
    expect((await limiter.consume("ip:1.2.3.4")).allowed).toBe(true);

    const denied = await limiter.consume("ip:1.2.3.4");
    expect(denied.allowed).toBe(false);
    expect(denied.count).toBe(3);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSeconds).toBe(42);
    expect(store.windows.get("rl:test:ip:1.2.3.4")).toBe(60);
  });

  it("keys are namespaced by prefix and isolated per key", async () => {
    const store = new MemoryStore();
    const limiter = createFixedWindowRateLimiter({ limit: 1, windowSeconds: 60, prefix: "rl:a", store });
    expect((await limiter.consume("x")).allowed).toBe(true);
    expect((await limiter.consume("y")).allowed).toBe(true);
    expect((await limiter.consume("x")).allowed).toBe(false);
    expect([...store.counts.keys()].sort()).toEqual(["rl:a:x", "rl:a:y"]);
  });

  it("reset clears only the prefixed keys passed in", async () => {
    const store = new MemoryStore();
    const limiter = createFixedWindowRateLimiter({ limit: 1, windowSeconds: 60, prefix: "rl:a", store });
    await limiter.consume("x");
    await limiter.reset?.(["x"]);
    expect(store.resets).toEqual([["rl:a:x"]]);
    expect((await limiter.consume("x")).allowed).toBe(true);
    await limiter.reset?.([]);
    expect(store.resets).toHaveLength(1);
  });

  it("sanitizes invalid limits/windows/retry values", async () => {
    const store = new MemoryStore();
    store.retryAfterSeconds = Number.NaN;
    const limiter = createFixedWindowRateLimiter({ limit: 0, windowSeconds: 0, prefix: "p", store });
    const decision = await limiter.consume("k");
    expect(decision.allowed).toBe(true); // limit clamped to 1
    expect(decision.retryAfterSeconds).toBe(1);
    expect(store.windows.get("p:k")).toBe(1);
  });
});

describe("createRepoRateLimitStore", () => {
  it("delegates increment and reset to the repositories", async () => {
    const repos = {
      incrementRateLimitBucket: vi.fn().mockResolvedValue({
        count: 2,
        windowStart: new Date("2026-01-01T00:00:00Z"),
        retryAfterSeconds: 10,
      }),
      resetRateLimitBuckets: vi.fn().mockResolvedValue(undefined),
      decrementRateLimitBucket: vi.fn().mockResolvedValue(undefined),
    };
    const store = createRepoRateLimitStore(repos);
    expect(await store.increment("k", 60)).toMatchObject({ count: 2 });
    expect(repos.incrementRateLimitBucket).toHaveBeenCalledWith("k", 60);
    await store.release("k", 60);
    expect(repos.decrementRateLimitBucket).toHaveBeenCalledWith("k", 60);
    await store.reset(["a", "b"]);
    expect(repos.resetRateLimitBuckets).toHaveBeenCalledWith(["a", "b"]);
  });
});

describe("createLoginThrottle", () => {
  const baseConfig = {
    maxPairFailures: 5,
    maxEmailFailures: 20,
    maxIpFailures: 30,
    windowSeconds: 900,
  };

  it("locks the (email, ip) pair after maxPairFailures and normalizes e-mail", async () => {
    const store = new MemoryStore();
    const throttle = createLoginThrottle(store, baseConfig);
    for (let i = 0; i < 5; i++) {
      expect((await throttle.check("Victim@Example.com ", "203.0.113.1")).allowed).toBe(true);
    }
    const locked = await throttle.check("victim@example.com", "203.0.113.1");
    expect(locked.allowed).toBe(false);
    expect(locked.lockedSignals).toEqual(["pair"]);
    expect(locked.retryAfterSeconds).toBe(42);
    expect(store.counts.has("auth:login:pair:victim@example.com|203.0.113.1")).toBe(true);
    expect(store.windows.get("auth:login:pair:victim@example.com|203.0.113.1")).toBe(900);
  });

  it("a different IP is not locked by another pair's failures (IP-aware policy)", async () => {
    const store = new MemoryStore();
    const throttle = createLoginThrottle(store, { ...baseConfig, maxPairFailures: 1 });
    await throttle.check("victim@example.com", "203.0.113.1"); // count 1 allowed
    expect((await throttle.check("victim@example.com", "203.0.113.1")).allowed).toBe(false);
    // same e-mail from another IP gets its own pair bucket
    expect((await throttle.check("victim@example.com", "198.51.100.2")).allowed).toBe(true);
  });

  it("the email-wide threshold stops distributed guessing", async () => {
    const store = new MemoryStore();
    const throttle = createLoginThrottle(store, {
      ...baseConfig,
      maxPairFailures: 100,
      maxEmailFailures: 2,
    });
    expect((await throttle.check("victim@example.com", "203.0.113.1")).allowed).toBe(true);
    expect((await throttle.check("victim@example.com", "203.0.113.2")).allowed).toBe(true);
    const locked = await throttle.check("victim@example.com", "203.0.113.3");
    expect(locked.allowed).toBe(false);
    expect(locked.lockedSignals).toContain("email");
  });

  it("the IP threshold stops password spraying across e-mails", async () => {
    const store = new MemoryStore();
    const throttle = createLoginThrottle(store, {
      ...baseConfig,
      maxEmailFailures: 100,
      maxIpFailures: 2,
    });
    expect((await throttle.check("a@example.com", "203.0.113.1")).allowed).toBe(true);
    expect((await throttle.check("b@example.com", "203.0.113.1")).allowed).toBe(true);
    const locked = await throttle.check("c@example.com", "203.0.113.1");
    expect(locked.allowed).toBe(false);
    expect(locked.lockedSignals).toEqual(["ip"]);
  });

  it("resetOnSuccess clears pair + email counters and releases only its IP slot", async () => {
    const store = new MemoryStore();
    const throttle = createLoginThrottle(store, {
      ...baseConfig,
      maxPairFailures: 2,
      maxEmailFailures: 100,
      maxIpFailures: 3,
    });
    await throttle.check("victim@example.com", "203.0.113.1");
    await throttle.check("victim@example.com", "203.0.113.1");
    await throttle.resetOnSuccess("Victim@Example.com ", "203.0.113.1");

    // pair/email buckets reset; IP bucket had 2 attempts, one slot was released
    // for the successful attempt → 1 failure remains, so two more are allowed.
    expect(store.releases).toEqual([{ key: "auth:login:ip:203.0.113.1", windowSeconds: 900 }]);
    expect(store.counts.get("auth:login:ip:203.0.113.1")).toBe(1);
    const third = await throttle.check("victim@example.com", "203.0.113.1");
    expect(third.allowed).toBe(true); // ip count 2 (<=3)
    const fourth = await throttle.check("victim@example.com", "203.0.113.1");
    expect(fourth.allowed).toBe(true); // ip count 3 (<=3)
    const fifth = await throttle.check("victim@example.com", "203.0.113.1");
    expect(fifth.allowed).toBe(false); // ip count 4 (>3)
    expect(fifth.lockedSignals).toContain("ip");
    expect(store.resets[0]).toEqual(
      expect.arrayContaining([
        "auth:login:pair:victim@example.com|203.0.113.1",
        "auth:login:email:victim@example.com",
      ]),
    );
  });

  it("normalizes throttle emails", () => {
    expect(normalizeThrottleEmail("  Ada@Example.COM ")).toBe("ada@example.com");
  });
});
