import { execFile } from "node:child_process";
import type { CheckOutcome } from "@staysgreen/db";

type Runner = (cmd: string, args: string[], opts: { timeout: number }) => Promise<string>;

const defaultRunner: Runner = (cmd, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeout }, (err, stdout, stderr) => {
      if (err) {
        // ICMP failure still produces output in some cases; treat nonzero as failure
        reject(Object.assign(err, { stderr, stdout }));
      } else {
        resolve(stdout);
      }
    });
  });

/**
 * ICMP ping via the system `ping` binary (busybox ping works the same way in
 * Alpine containers). The runner is injectable for tests.
 */
export async function runPingCheck(
  host: string,
  timeoutMs: number,
  runner: Runner = defaultRunner,
): Promise<CheckOutcome> {
  const started = performance.now();
  const timeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000));
  try {
    const stdout = await runner("ping", ["-c", "1", "-W", String(timeoutSec), host], { timeout: timeoutMs });
    // busybox/iputils both print "time=12.3 ms" on success
    const match = /time[=<]([\d.]+)\s*ms/.exec(stdout);
    const responseTimeMs = match?.[1] ? Math.round(Number(match[1])) : Math.round(performance.now() - started);
    return { ok: true, responseTimeMs, error: null };
  } catch (err) {
    return {
      ok: false,
      responseTimeMs: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
