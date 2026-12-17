import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_RETRY_DELAY_MS, deliverWithRetry } from "./notify";

const PORT = 39003;

let server: Server;
let lastBody = "";
let respondStatus = 200;
let requestCount = 0;
let flakyHits = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      lastBody = body;
      requestCount++;
      if (req.url === "/slow") {
        setTimeout(() => {
          res.writeHead(200);
          res.end();
        }, 5_000);
        return;
      }
      if (req.url === "/flaky") {
        const hit = ++flakyHits;
        res.writeHead(hit === 1 ? 500 : 200);
        res.end();
        return;
      }
      res.writeHead(respondStatus);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(PORT, "127.0.0.1", resolve));
});

afterAll(async () => {
  server.close();
});

describe("deliverWithRetry — HTTP delivery", () => {
  it("posts a JSON payload and returns true on 2xx", async () => {
    respondStatus = 200;
    const ok = await deliverWithRetry(`http://127.0.0.1:${PORT}/hook`, { event: "incident.opened" });
    expect(ok).toBe(true);
    expect(JSON.parse(lastBody)).toEqual({ event: "incident.opened" });
  });

  it("retries once after a failure and succeeds", async () => {
    flakyHits = 0;
    const ok = await deliverWithRetry(
      `http://127.0.0.1:${PORT}/flaky`,
      { event: "x" },
      { retryDelayMs: 10 },
    );
    expect(ok).toBe(true);
    expect(flakyHits).toBe(2);
  });

  it("returns false on 5xx after exhausting the single retry", async () => {
    respondStatus = 500;
    requestCount = 0;
    const ok = await deliverWithRetry(
      `http://127.0.0.1:${PORT}/hook`,
      { event: "x" },
      { retryDelayMs: 1 },
    );
    expect(ok).toBe(false);
    expect(requestCount).toBe(2); // initial attempt + one retry
  });

  it("does not retry when the first attempt succeeds", async () => {
    respondStatus = 200;
    requestCount = 0;
    const ok = await deliverWithRetry(
      `http://127.0.0.1:${PORT}/hook`,
      { event: "x" },
      { retryDelayMs: 1 },
    );
    expect(ok).toBe(true);
    expect(requestCount).toBe(1);
  });

  it("returns false on connection error", async () => {
    const ok = await deliverWithRetry("http://127.0.0.1:1/hook", { event: "x" }, { retryDelayMs: 1 });
    expect(ok).toBe(false);
  });

  it("returns false on timeout", async () => {
    respondStatus = 200;
    const ok = await deliverWithRetry(
      `http://127.0.0.1:${PORT}/slow`,
      { event: "x" },
      { timeoutMs: 300, retryDelayMs: 1 },
    );
    expect(ok).toBe(false);
  }, 10_000);
});

describe("deliverWithRetry", () => {
  it("exposes a 5 second default retry delay", () => {
    expect(DEFAULT_RETRY_DELAY_MS).toBe(5000);
  });

  it("waits the configured delay before retrying", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    // both attempts fail (connection refused on port 1); only the retry delay matters here
    await deliverWithRetry("http://127.0.0.1:1/hook", { event: "x" }, { sleep, retryDelayMs: 1234 });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(1234);
  });

  it("defaults to a 5 second retry delay when none is given", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    await deliverWithRetry("http://127.0.0.1:1/hook", { event: "x" }, { sleep });
    expect(sleep).toHaveBeenCalledWith(DEFAULT_RETRY_DELAY_MS);
  });
});
