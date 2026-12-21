import { describe, expect, it, vi } from "vitest";
import {
  decrementRateLimitBucket,
  incrementRateLimitBucket,
  pruneOldAuthEvents,
  pruneRateLimitBuckets,
  rateLimitRetentionCutoff,
  resetRateLimitBuckets,
} from "./rate-limit";
import type { Database } from "./index";

function dbWithExecute(rows: Record<string, unknown>[]) {
  return {
    execute: vi.fn().mockResolvedValue({ rows }),
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue({ rowCount: 3 }),
    }),
  } as unknown as Database["db"];
}

describe("incrementRateLimitBucket", () => {
  it("maps raw snake_case rows and converts numeric strings", async () => {
    const db = dbWithExecute([
      {
        count: "7",
        window_start: "2026-03-01T12:00:00.000Z",
        retry_after_seconds: "42",
      },
    ]);
    const result = await incrementRateLimitBucket(db, "rl:test:key", 60);
    expect(result.count).toBe(7);
    expect(result.retryAfterSeconds).toBe(42);
    expect(result.windowStart.toISOString()).toBe("2026-03-01T12:00:00.000Z");

    const query = JSON.stringify((db.execute as unknown as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(query).toContain("ON CONFLICT (bucket_key, window_start)");
    expect(query).toContain("DO UPDATE SET count = rate_limit_buckets.count + 1");
    expect(query).toContain("rl:test:key");
    expect(query).toContain("now()");
  });

  it("clamps invalid window values and throws if the driver returns no row", async () => {
    const db = dbWithExecute([{ count: "1", window_start: "2026-03-01T12:00:00Z", retry_after_seconds: "1" }]);
    await incrementRateLimitBucket(db, "k", 0);
    expect(JSON.stringify((db.execute as unknown as ReturnType<typeof vi.fn>).mock.calls[0])).toContain("1");

    const empty = dbWithExecute([]);
    await expect(incrementRateLimitBucket(empty, "k", 60)).rejects.toThrow(/no row/);
  });
});

describe("decrementRateLimitBucket", () => {
  it("only releases a slot in the current fixed window", async () => {
    const db = dbWithExecute([]);
    await decrementRateLimitBucket(db, "rl:test:key", 60);
    const query = JSON.stringify((db.execute as unknown as ReturnType<typeof vi.fn>).mock.calls[0]);
    expect(query).toContain("UPDATE rate_limit_buckets");
    expect(query).toContain("GREATEST(count - 1, 0)");
    expect(query).toContain("rl:test:key");
    expect(query).toContain("window_start");
  });
});

describe("resetRateLimitBuckets", () => {
  it("does nothing for an empty list and otherwise deletes the keys", async () => {
    const where = vi.fn().mockResolvedValue({ rowCount: 2 });
    const del = vi.fn().mockReturnValue({ where });
    const db = { delete: del } as unknown as Database["db"];
    await resetRateLimitBuckets(db, []);
    expect(del).not.toHaveBeenCalled();
    await resetRateLimitBuckets(db, ["a:1", "a:2"]);
    expect(del).toHaveBeenCalledTimes(1);
    expect(where).toHaveBeenCalledTimes(1);
  });
});

describe("rate-limit bucket retention", () => {
  it("computes the cutoff from hours and a fake clock", () => {
    const now = new Date("2026-03-02T12:00:00.000Z");
    expect(rateLimitRetentionCutoff(24, now).toISOString()).toBe("2026-03-01T12:00:00.000Z");
    expect(rateLimitRetentionCutoff(1, now).toISOString()).toBe("2026-03-02T11:00:00.000Z");
  });

  it("deletes old buckets and respects the disabled switch", async () => {
    const where = vi.fn().mockResolvedValue({ rowCount: 5 });
    const del = vi.fn().mockReturnValue({ where });
    const db = { delete: del } as unknown as Database["db"];
    expect(await pruneRateLimitBuckets(db, 24, new Date("2026-03-02T12:00:00.000Z"))).toBe(5);
    expect(del).toHaveBeenCalledTimes(1);
    expect(where).toHaveBeenCalledTimes(1);
    expect(await pruneRateLimitBuckets(db, 0)).toBe(0);
    expect(await pruneRateLimitBuckets(db, Number.NaN)).toBe(0);
    expect(del).toHaveBeenCalledTimes(1);
  });

  it("prunes old auth events and skips when disabled", async () => {
    const where = vi.fn().mockResolvedValue({ rowCount: 4 });
    const del = vi.fn().mockReturnValue({ where });
    const db = { delete: del } as unknown as Database["db"];
    expect(await pruneOldAuthEvents(db, 90, new Date("2026-12-02T12:00:00.000Z"))).toBe(4);
    expect(await pruneOldAuthEvents(db, 0)).toBe(0);
    expect(del).toHaveBeenCalledTimes(1);
  });
});
