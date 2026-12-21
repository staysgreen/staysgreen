/**
 * Persistent fixed-window rate limiting shared across API instances.
 *
 * The algorithm is deliberately small: each key gets a counter per fixed
 * window stored in PostgreSQL (`rate_limit_buckets`). Incrementing is one
 * atomic upsert, so concurrent requests on multiple replicas cannot lose a
 * count. Route tests inject a fake `RateLimiter` / `RateLimitStore`.
 */
export interface RateLimitBucketResult {
  count: number;
  windowStart: Date;
  retryAfterSeconds: number;
}

export interface RateLimitStore {
  increment(key: string, windowSeconds: number): Promise<RateLimitBucketResult>;
  /** Gives back one slot in the current window (e.g. a successful login attempt). */
  release(key: string, windowSeconds: number): Promise<void>;
  reset(keys: string[]): Promise<void>;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  /** Attempts counted in this window, including the current one. */
  count: number;
  remaining: number;
  /** Whole seconds until the current fixed window resets (at least 1). */
  retryAfterSeconds: number;
  resetAt: Date;
}

export interface RateLimiter {
  /** Consumes one unit for `key` and resolves whether it is allowed. */
  consume(key: string): Promise<RateLimitDecision>;
  /** Clears the given logical keys (without prefix) in the current store. */
  reset?(keys: string[]): Promise<void>;
}

export interface FixedWindowRateLimiterOptions {
  limit: number;
  windowSeconds: number;
  /** Namespace so different route classes never collide in the shared table. */
  prefix: string;
  store: RateLimitStore;
}

export function createFixedWindowRateLimiter(options: FixedWindowRateLimiterOptions): RateLimiter {
  const limit = Math.max(1, Math.floor(options.limit));
  const windowSeconds = Math.max(1, Math.floor(options.windowSeconds));
  const prefix = options.prefix;
  const store = options.store;
  const keyFor = (key: string) => `${prefix}:${key}`;

  return {
    async consume(key: string): Promise<RateLimitDecision> {
      const bucket = await store.increment(keyFor(key), windowSeconds);
      const count = Number.isFinite(bucket.count) ? bucket.count : 0;
      const allowed = count <= limit;
      return {
        allowed,
        limit,
        count,
        remaining: Math.max(0, limit - count),
        retryAfterSeconds: Number.isFinite(bucket.retryAfterSeconds)
          ? Math.max(1, Math.ceil(bucket.retryAfterSeconds))
          : 1,
        resetAt: new Date(bucket.windowStart.getTime() + windowSeconds * 1000),
      };
    },
    async reset(keys: string[]): Promise<void> {
      if (keys.length === 0) return;
      await store.reset(keys.map(keyFor));
    },
  };
}

/** Adapter from the API repositories to the limiter's small store interface. */
export function createRepoRateLimitStore(repos: {
  incrementRateLimitBucket(
    key: string,
    windowSeconds: number,
  ): Promise<RateLimitBucketResult>;
  decrementRateLimitBucket(key: string, windowSeconds: number): Promise<void>;
  resetRateLimitBuckets(keys: string[]): Promise<void>;
}): RateLimitStore {
  return {
    increment: (key, windowSeconds) => repos.incrementRateLimitBucket(key, windowSeconds),
    release: (key, windowSeconds) => repos.decrementRateLimitBucket(key, windowSeconds),
    reset: (keys) => repos.resetRateLimitBuckets(keys),
  };
}

export const DEFAULT_RATE_LIMIT_CONFIG = {
  subscribePerMinute: 10,
  publicPerMinute: 600,
  authPerMinute: 30,
  loginMaxFailures: 5,
  loginEmailMaxFailures: 20,
  loginIpMaxFailures: 30,
  loginWindowSeconds: 15 * 60,
} as const;

export type RateLimitConfig = {
  subscribePerMinute: number;
  publicPerMinute: number;
  authPerMinute: number;
  loginMaxFailures: number;
  loginEmailMaxFailures: number;
  loginIpMaxFailures: number;
  loginWindowSeconds: number;
};

export interface AppRateLimiters {
  subscribe: RateLimiter;
  public: RateLimiter;
  auth: RateLimiter;
}
