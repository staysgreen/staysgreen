/**
 * Push (heartbeat) monitor expiry — pure, no I/O, fully unit-tested with an
 * injected clock. The actual schedule/state logic lives in
 * @staysgreen/schedule so the API, worker and dashboard share it.
 *
 * Push monitors are never executed by the check executor. Instead the
 * scheduler claims them (claimLatePushMonitors in @staysgreen/db) when they
 * are due for evaluation or a new event arrived, and this module turns the
 * monitor row + current time into the synthetic CheckOutcome that flows
 * through the SAME processCheck path as every other check type: check row →
 * status + consecutive-failure count → incident open/close → notifications.
 *
 * Modes:
 * - Interval + grace (no cron schedule): late when
 *   `now - coalesce(last_pushed_at, created_at) > interval + grace`
 *   (grace defaults to interval, i.e. 2 × interval total).
 * - Cron schedule: late only after the most recent expected run is missed by
 *   grace. Before the first expected run and outside the schedule it is ok.
 * - Start/finish lifecycle: a started run stays healthy until maxRunSeconds
 *   (default interval + grace) passes without a finish event.
 */
import type { CheckOutcome, Monitor } from "@staysgreen/db";
import {
  allowedSilenceSeconds,
  effectiveGraceSeconds,
  effectiveMaxRunSeconds,
  evaluatePushMonitor,
} from "@staysgreen/schedule";

export {
  allowedSilenceSeconds,
  effectiveGraceSeconds,
  effectiveMaxRunSeconds,
};

/**
 * Synthetic outcome for one worker-side push evaluation:
 * - failed checks open/maintain incidents via the normal threshold path;
 * - ok checks promote pending → up, reset failures and close open incidents.
 */
export function pushExpiryOutcome(
  monitor: Monitor,
  now: Date = new Date(),
): CheckOutcome {
  const evaluation = evaluatePushMonitor(monitor, now);
  if (evaluation.ok) {
    return {
      ok: true,
      responseTimeMs: null,
      message: evaluation.detail,
    };
  }
  return {
    ok: false,
    responseTimeMs: null,
    error: evaluation.detail,
  };
}
