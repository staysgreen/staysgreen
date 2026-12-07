import net from "node:net";
import type { CheckOutcome } from "@staysgreen/db";

/** TCP check: succeeds when a connection is established within the timeout. */
export function runTcpCheck(host: string, port: number, timeoutMs: number): Promise<CheckOutcome> {
  const started = performance.now();
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (outcome: CheckOutcome) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(outcome);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => {
      finish({
        ok: true,
        responseTimeMs: Math.round(performance.now() - started),
        error: null,
      });
    });
    socket.once("timeout", () => {
      finish({ ok: false, responseTimeMs: null, error: `timeout after ${timeoutMs}ms` });
    });
    socket.once("error", (err) => {
      finish({
        ok: false,
        responseTimeMs: Math.round(performance.now() - started),
        error: err.message,
      });
    });

    socket.connect(port, host);
  });
}
