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
