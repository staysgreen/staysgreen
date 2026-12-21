/**
 * Tiny in-process concurrency guard for MCP tool execution. Bounded on
 * purpose: it protects one API instance from unbounded parallel tool calls
 * (e.g. an agent fan-out). Multi-instance deployments should also limit at
 * the reverse proxy.
 */
export interface ConcurrencyGuard {
  /** Runs fn if a slot is free, otherwise returns null. */
  tryRun<T>(fn: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>;
  active(): number;
}

export function createConcurrencyGuard(maxConcurrent: number): ConcurrencyGuard {
  const max = Math.max(1, maxConcurrent);
  let active = 0;
  return {
    async tryRun(fn) {
      if (active >= max) return { ran: false };
      active += 1;
      try {
        return { ran: true, value: await fn() };
      } finally {
        active -= 1;
      }
    },
    active: () => active,
  };
}

export interface InMemoryRateLimiter {
  /** True when the request is allowed under the limit. */
  allow(key: string): boolean;
}

/**
 * Bounded in-memory sliding-window limiter used by the MCP transport/OAuth
 * endpoints (per API instance). Multi-instance MCP deployments should also
 * rate-limit /mcp and /oauth/* at the reverse proxy. The public status-page
 * and auth routes use the shared PostgreSQL limiter instead.
 */
export function createInMemoryRateLimiter(options?: {
  limit?: number;
  windowMs?: number;
  maxIps?: number;
}): InMemoryRateLimiter {
  const limit = options?.limit ?? 10;
  const windowMs = options?.windowMs ?? 60_000;
  const maxIps = options?.maxIps ?? 10_000;
  const hits = new Map<string, number[]>();

  return {
    allow(key) {
      const now = Date.now();
      const windowStart = now - windowMs;
      let stamps = hits.get(key);
      if (stamps) {
        stamps = stamps.filter((t) => t > windowStart);
      }
      if (!stamps || stamps.length === 0) stamps = [];
      stamps.push(now);
      if (stamps.length > limit) {
        hits.set(key, stamps.slice(-limit)); // keep newest, deny
        return false;
      }
      hits.set(key, stamps);
      if (hits.size > maxIps) {
        // Map preserves insertion order: drop the oldest keys first.
        for (const oldest of hits.keys()) {
          hits.delete(oldest);
          if (hits.size <= maxIps) break;
        }
      }
      return true;
    },
  };
}
