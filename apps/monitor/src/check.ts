import type { CheckOutcome, Monitor } from "@staysgreen/db";
import type { DnsResolveFn, DnsRecordType } from "./checks/dns";
import { runDnsCheck } from "./checks/dns";
import { runHttpCheck } from "./checks/http";
import { runPingCheck } from "./checks/ping";
import { runSslCheck } from "./checks/ssl";
import { runTcpCheck } from "./checks/tcp";

/** Executes the right check type for a monitor. Injected runners keep ping, ssl and dns testable. */
export async function runCheck(
  monitor: Monitor,
  pingRunner?: Parameters<typeof runPingCheck>[2],
  sslRunner?: Parameters<typeof runSslCheck>[4],
  dnsResolver?: DnsResolveFn,
): Promise<CheckOutcome> {
  const timeoutMs = monitor.timeoutSeconds * 1000;
  switch (monitor.type) {
    case "http":
      return runHttpCheck(monitor.target, timeoutMs, {
        keyword:
          monitor.keyword != null
            ? { keyword: monitor.keyword, invert: monitor.invertKeyword ?? false }
            : null,
        method: monitor.httpMethod ?? "GET",
        headers: monitor.httpHeaders ?? null,
        body: monitor.httpBody ?? null,
        expectedStatus: monitor.httpExpectedStatus ?? null,
        assertions: monitor.httpAssertions ?? null,
      });
    case "tcp":
      if (!monitor.port) {
        return { ok: false, responseTimeMs: null, error: "tcp monitor requires a port" };
      }
      return runTcpCheck(monitor.target, monitor.port, timeoutMs);
    case "ping":
      return runPingCheck(monitor.target, timeoutMs, pingRunner);
    case "ssl":
      return runSslCheck(monitor.target, monitor.port ?? 443, timeoutMs, {
        reminderDays: monitor.expiryReminderDays,
        ignoreTlsErrors: monitor.ignoreTlsErrors,
      }, sslRunner);
    case "push":
      // push monitors are never executed by the check executor: the target
      // reports in via /v1/push/:token and silence is evaluated by the
      // scheduler (claimLatePushMonitors + pushExpiryOutcome). Reaching this
      // branch means a push monitor was claimed by mistake — fail loudly
      // instead of inventing a network check.
      return { ok: false, responseTimeMs: null, error: "push monitors are not actively checked" };
    case "dns":
      // record type is required by validation; the guard keeps a hand-edited
      // row from crashing the worker instead of producing a failing check
      if (!monitor.dnsRecordType) {
        return { ok: false, responseTimeMs: null, error: "dns monitor requires a record type" };
      }
      return runDnsCheck(monitor.target, monitor.dnsRecordType as DnsRecordType, timeoutMs, {
        expectedValue: monitor.dnsExpectedValue,
      }, dnsResolver);
  }
}
