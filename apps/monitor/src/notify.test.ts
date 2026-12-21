import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_RETRY_DELAY_MS,
  DEFAULT_MAX_TOTAL_MS,
  DEFAULT_RETRY_DELAY_MS,
  DEFAULT_TIMEOUT_MS,
  computeBackoffDelay,
  deliverTextWithRetry,
  deliverWithRetry,
  isRetryableStatus,
  parseRetryAfterMs,
  postJson,
} from "./notify";

const PORT = 39003;

let server: Server;
let lastBody = "";
let lastHeaders: Record<string, string | string[] | undefined> = {};
let respondStatus = 200;
let requestCount = 0;
let flakyHits = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      lastBody = body;
      lastHeaders = req.headers;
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

describe("deliverWithRetry — HTTP delivery (real local server)", () => {
  it("posts a JSON payload and returns true on 2xx", async () => {
    respondStatus = 200;
    requestCount = 0;
    const ok = await deliverWithRetry(`http://127.0.0.1:${PORT}/hook`, { event: "incident.opened" });
    expect(ok).toBe(true);
    expect(requestCount).toBe(1);
    expect(JSON.parse(lastBody)).toEqual({ event: "incident.opened" });
    expect(lastHeaders["content-type"]).toBe("application/json");
  });

  it("retries a 5xx and succeeds", async () => {
    flakyHits = 0;
    const ok = await deliverWithRetry(
      `http://127.0.0.1:${PORT}/flaky`,
      { event: "x" },
      { retryDelayMs: 10, random: () => 1 },
    );
    expect(ok).toBe(true);
    expect(flakyHits).toBe(2);
  });

  it("exhausts the bounded attempts on persistent 5xx", async () => {
    respondStatus = 500;
    requestCount = 0;
    const ok = await deliverWithRetry(
      `http://127.0.0.1:${PORT}/hook`,
      { event: "x" },
      { retryDelayMs: 1, random: () => 1 },
    );
    expect(ok).toBe(false);
    expect(requestCount).toBe(DEFAULT_MAX_ATTEMPTS);
  });

  it("does not retry a permanent 4xx", async () => {
    respondStatus = 404;
    requestCount = 0;
    const ok = await deliverWithRetry(
      `http://127.0.0.1:${PORT}/hook`,
      { event: "x" },
      { retryDelayMs: 1, maxAttempts: 5 },
    );
    expect(ok).toBe(false);
    expect(requestCount).toBe(1);
    respondStatus = 200;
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
    const ok = await deliverWithRetry(
      "http://127.0.0.1:1/hook",
      { event: "x" },
      { retryDelayMs: 1, maxAttempts: 2 },
    );
    expect(ok).toBe(false);
  });

  it("returns false on timeout", async () => {
    const ok = await deliverWithRetry(
      `http://127.0.0.1:${PORT}/slow`,
      { event: "x" },
      { timeoutMs: 100, retryDelayMs: 1, maxAttempts: 2 },
    );
    expect(ok).toBe(false);
  }, 10_000);
});

describe("retry policy helpers", () => {
  it("exposes sensible defaults", () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(5000);
    expect(DEFAULT_RETRY_DELAY_MS).toBe(1000);
    expect(DEFAULT_MAX_RETRY_DELAY_MS).toBe(30_000);
    expect(DEFAULT_MAX_ATTEMPTS).toBe(4);
    expect(DEFAULT_MAX_TOTAL_MS).toBe(30_000);
  });

  it("computes exponential backoff with 50–100% jitter, capped at maxRetryDelayMs", () => {
    expect(computeBackoffDelay(1, 1000, 10_000, () => 1)).toBe(1000);
    expect(computeBackoffDelay(1, 1000, 10_000, () => 0)).toBe(500);
    expect(computeBackoffDelay(2, 1000, 10_000, () => 1)).toBe(2000);
    expect(computeBackoffDelay(3, 1000, 10_000, () => 1)).toBe(4000);
    expect(computeBackoffDelay(4, 1000, 10_000, () => 1)).toBe(8000);
    expect(computeBackoffDelay(6, 1000, 10_000, () => 1)).toBe(10_000);
    expect(computeBackoffDelay(1, 1000, 10_000, () => 0.5)).toBe(750);
  });

  it("parses Retry-After delta-seconds and HTTP dates", () => {
    expect(parseRetryAfterMs("2")).toBe(2000);
    expect(parseRetryAfterMs(" 1.5 ")).toBe(1500);
    expect(parseRetryAfterMs("0")).toBe(0);
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfterMs("Thu, 01 Jan 2026 00:00:05 GMT", now)).toBe(5000);
    // Past HTTP dates clamp to zero.
    expect(parseRetryAfterMs("Thu, 01 Jan 2026 00:00:00 GMT", now + 10_000)).toBe(0);
    expect(parseRetryAfterMs("nonsense", now)).toBeNull();
    expect(parseRetryAfterMs(null)).toBeNull();
  });

  it("classifies retryable statuses", () => {
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(401)).toBe(false);
    expect(isRetryableStatus(403)).toBe(false);
    expect(isRetryableStatus(404)).toBe(false);
    expect(isRetryableStatus(200)).toBe(false);
  });
});

describe("deliverWithRetry — mocked fetch with fake timers", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("uses exponential backoff with default attempts and jitter", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));

    const done = deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      // random() = 1 removes jitter so delays are deterministic: 1s, 2s, 4s.
      { random: () => 1 },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    await expect(done).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(DEFAULT_MAX_ATTEMPTS);
  });

  it("respects a custom attempt bound and backoff base", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 503 }));
    const sleeps: number[] = [];
    const ok = await deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      {
        retryDelayMs: 50,
        maxAttempts: 3,
        random: () => 1,
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(false);
    expect(sleeps).toEqual([50, 100]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("never retries permanent 4xx responses", async () => {
    for (const status of [400, 401, 403, 404, 422]) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValue(new Response(null, { status }));
      const sleeps: number[] = [];
      const ok = await deliverWithRetry(
        "https://hooks.example/x",
        { event: "x" },
        {
          sleep: (ms) => {
            sleeps.push(ms);
            return Promise.resolve();
          },
        },
      );
      expect(ok).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sleeps).toEqual([]);
    }
  });

  it("honors Retry-After on 429 (seconds) instead of exponential backoff", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "3" } }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const sleeps: number[] = [];
    const ok = await deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      {
        retryDelayMs: 10,
        random: () => 1,
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([3000]);
  });

  it("honors Retry-After HTTP-dates on 429", async () => {
    const nowMs = Date.parse("2026-01-01T00:00:00Z");
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "retry-after": "Thu, 01 Jan 2026 00:00:04 GMT" } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const sleeps: number[] = [];
    const ok = await deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      {
        now: () => nowMs,
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(true);
    expect(sleeps).toEqual([4000]);
  });

  it("gives up when Retry-After exceeds the total time budget", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 429, headers: { "retry-after": "120" } }));
    const sleeps: number[] = [];
    const ok = await deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      {
        maxTotalMs: 10_000,
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it("caps individual backoff delays at maxRetryDelayMs", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const sleeps: number[] = [];
    const ok = await deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      {
        retryDelayMs: 1000,
        maxRetryDelayMs: 1500,
        maxAttempts: 4,
        random: () => 1,
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(false);
    expect(sleeps).toEqual([1000, 1500, 1500]);
  });

  it("bounds total elapsed time with maxTotalMs", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    let clock = 0;
    const sleeps: number[] = [];
    const ok = await deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      {
        retryDelayMs: 1000,
        maxTotalMs: 2500,
        random: () => 1,
        now: () => clock,
        sleep: (ms) => {
          sleeps.push(ms);
          clock += ms;
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(false);
    // attempt 1 (t=0) → wait 1s → attempt 2 (t=1s); next 2s wait would exceed 2.5s.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([1000]);
  });

  it("retries network errors", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const sleeps: number[] = [];
    const ok = await deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      {
        maxAttempts: 3,
        retryDelayMs: 10,
        random: () => 1,
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([10, 20]);
  });

  it("aborts a slow attempt after timeoutMs and retries", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });
    const done = deliverWithRetry(
      "https://hooks.example/x",
      { event: "x" },
      { timeoutMs: 100, retryDelayMs: 10, maxAttempts: 2, random: () => 1 },
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(100);
    await expect(done).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("deliverTextWithRetry sends a plain-text body and custom headers", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    const ok = await deliverTextWithRetry("https://ntfy.example/topic", "hello", {
      headers: { Title: "Hi", Authorization: "Bearer tk_x" },
    });
    expect(ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://ntfy.example/topic");
    expect(init.method).toBe("POST");
    expect(init.body).toBe("hello");
    expect(init.headers).toMatchObject({
      "content-type": "text/plain; charset=utf-8",
      Title: "Hi",
      Authorization: "Bearer tk_x",
    });
  });
});

describe("postJson", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts JSON with custom headers in one attempt", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const ok = await postJson("https://hooks.example/x", { a: 1 }, 1234, { "x-test": "1" });
    expect(ok).toBe(true);
    const [, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(init.headers).toMatchObject({ "content-type": "application/json", "x-test": "1" });
    expect(JSON.parse(init.body as string)).toEqual({ a: 1 });
  });

  it("returns false on non-2xx", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 400 })));
    expect(await postJson("https://hooks.example/x", { a: 1 })).toBe(false);
  });
});
