/**
 * Login brute-force throttling. Three fixed-window signals are combined:
 *
 * 1. `pair`  — failures for one (normalized e-mail, client IP) pair. Lowest
 *              threshold (default 5 / 15 min): locks that combination only, so
 *              an attacker on one IP cannot lock a victim out from elsewhere.
 * 2. `email` — failures for one e-mail across all IPs (default 20 / 15 min):
 *              slows distributed guessing. Time-limited by the fixed window,
 *              so it can never permanently lock an account out.
 * 3. `ip`    — failures from one IP across all e-mails (default 30 / 15 min):
 *              slows password spraying.
 *
 * Counters live in the shared Postgres rate-limit table, so the policy is
 * consistent across API replicas. A successful login clears the pair and
 * e-mail counters (proof of ownership); the IP abuse counter is intentionally
 * left to expire so an attacker cannot reset it with an account they control.
 */
import {
  createFixedWindowRateLimiter,
  type RateLimitDecision,
  type RateLimitStore,
} from "./rate-limit";

export type LoginThrottleSignal = "pair" | "email" | "ip";

export interface LoginThrottleConfig {
  maxPairFailures: number;
  maxEmailFailures: number;
  maxIpFailures: number;
  windowSeconds: number;
}

export interface LoginThrottleResult {
  allowed: boolean;
  retryAfterSeconds: number;
  /** Signals that exceeded their threshold on this attempt. */
  lockedSignals: LoginThrottleSignal[];
}

export interface LoginThrottle {
  check(email: string, ip: string): Promise<LoginThrottleResult>;
  resetOnSuccess(email: string, ip: string): Promise<void>;
}

export function normalizeThrottleEmail(email: string): string {
  return email.trim().toLowerCase().slice(0, 255);
}

export function createLoginThrottle(store: RateLimitStore, config: LoginThrottleConfig): LoginThrottle {
  const pairLimiter = createFixedWindowRateLimiter({
    limit: config.maxPairFailures,
    windowSeconds: config.windowSeconds,
    prefix: "auth:login:pair",
    store,
  });
  const emailLimiter = createFixedWindowRateLimiter({
    limit: config.maxEmailFailures,
    windowSeconds: config.windowSeconds,
    prefix: "auth:login:email",
    store,
  });
  const ipLimiter = createFixedWindowRateLimiter({
    limit: config.maxIpFailures,
    windowSeconds: config.windowSeconds,
    prefix: "auth:login:ip",
    store,
  });

  const pairKey = (email: string, ip: string) => `${normalizeThrottleEmail(email)}|${ip}`;
  const emailKey = (email: string) => normalizeThrottleEmail(email);
  const ipKey = (ip: string) => ip;

  return {
    async check(email: string, ip: string): Promise<LoginThrottleResult> {
      const [pair, byEmail, byIp] = await Promise.all([
        pairLimiter.consume(pairKey(email, ip)),
        emailLimiter.consume(emailKey(email)),
        ipLimiter.consume(ipKey(ip)),
      ]);
      const decisions: Array<[LoginThrottleSignal, RateLimitDecision]> = [
        ["pair", pair],
        ["email", byEmail],
        ["ip", byIp],
      ];
      const lockedSignals = decisions.filter(([, d]) => !d.allowed).map(([signal]) => signal);
      const retryAfterSeconds = Math.max(
        1,
        ...decisions.filter(([, d]) => !d.allowed).map(([, d]) => d.retryAfterSeconds),
      );
      return { allowed: lockedSignals.length === 0, retryAfterSeconds, lockedSignals };
    },

    async resetOnSuccess(email: string, ip: string): Promise<void> {
      // Account-scoped failure counts reset; the IP bucket only gives back the
      // slot this successful attempt reserved, so earlier IP abuse counts stay.
      await Promise.all([
        store.reset([
          `auth:login:pair:${pairKey(email, ip)}`,
          `auth:login:email:${emailKey(email)}`,
        ]),
        store.release(`auth:login:ip:${ipKey(ip)}`, config.windowSeconds),
      ]);
    },
  };
}
