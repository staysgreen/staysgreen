import type { Logger } from "pino";
import type { Repos } from "./repositories";

export type AuthEventName =
  | "auth.login_failed"
  | "auth.login_locked"
  | "auth.login_succeeded"
  | "auth.login_rate_limited"
  | "auth.register_rate_limited"
  | "auth.oauth_rate_limited"
  | "auth.password_reset_rate_limited"
  | "auth.verification_rate_limited"
  | "auth.two_factor_rate_limited";

export interface AuthEventInput {
  event: AuthEventName;
  email?: string | null;
  ip?: string | null;
  userId?: string | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Appends one authentication security event to `auth_events` and writes the
 * matching structured pino log line. Never throws: auditing must not block
 * or break the auth operation it observes.
 */
export async function recordAuthEvent(
  repos: Pick<Repos, "insertAuthEvent">,
  logger: Logger,
  input: AuthEventInput,
): Promise<void> {
  const email = input.email?.trim().toLowerCase().slice(0, 255) ?? null;
  const ip = input.ip?.slice(0, 100) ?? null;
  try {
    await repos.insertAuthEvent({
      event: input.event,
      email,
      ip,
      userId: input.userId ?? null,
      metadata: input.metadata ?? null,
    });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), event: input.event, ip },
      "auth event write failed",
    );
  }
  const log = { event: input.event, ip, email, ...(input.metadata ? { metadata: input.metadata } : {}) };
  if (input.event === "auth.login_succeeded") logger.info(log, "auth security event");
  else logger.warn(log, "auth security event");
}
