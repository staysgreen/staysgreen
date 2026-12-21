import { describe, expect, it } from "vitest";
import {
  applyWorkerInitialGrace,
  evaluateWorkerHealth,
  normalizeStaleThresholdSeconds,
} from "./system-health";

const NOW = new Date("2026-12-01T10:00:00.000Z");

function heartbeat(
  workerId: string,
  lastSeenAt: Date,
  overrides: Record<string, unknown> = {},
) {
  return {
    workerId,
    startedAt: new Date(lastSeenAt.getTime() - 60_000),
    lastSeenAt,
    version: null,
    region: null,
    ...overrides,
  };
}

describe("normalizeStaleThresholdSeconds", () => {
  it("accepts valid integers in range and falls back to 120", () => {
    expect(normalizeStaleThresholdSeconds(30)).toBe(30);
    expect(normalizeStaleThresholdSeconds(1)).toBe(1);
    expect(normalizeStaleThresholdSeconds(86_400)).toBe(86_400);
    expect(normalizeStaleThresholdSeconds(0)).toBe(120);
    expect(normalizeStaleThresholdSeconds(-5)).toBe(120);
    expect(normalizeStaleThresholdSeconds(1.5)).toBe(120);
    expect(normalizeStaleThresholdSeconds(86_401)).toBe(120);
    expect(normalizeStaleThresholdSeconds(Number.NaN)).toBe(120);
    expect(normalizeStaleThresholdSeconds(undefined)).toBe(120);
  });
});

describe("evaluateWorkerHealth", () => {
  it("is healthy when at least one worker is within the threshold", () => {
    const result = evaluateWorkerHealth(
      [
        heartbeat("stale-worker", new Date(NOW.getTime() - 300_000)),
        heartbeat("fresh-worker", new Date(NOW.getTime() - 10_000), {
          startedAt: new Date(NOW.getTime() - 120_000),
          version: "0.3.0",
          region: "eu",
        }),
      ],
      120,
      NOW,
    );
    expect(result.status).toBe("healthy");
    expect(result.healthy).toBe(true);
    expect(result.workerCount).toBe(2);
    expect(result.healthyWorkerCount).toBe(1);
    // sorted newest first
    expect(result.workers.map((w) => w.id)).toEqual(["fresh-worker", "stale-worker"]);
    expect(result.workers[0]).toMatchObject({
      id: "fresh-worker",
      status: "healthy",
      ageSeconds: 10,
      uptimeSeconds: 120,
      version: "0.3.0",
      region: "eu",
    });
    expect(result.workers[1]).toMatchObject({ id: "stale-worker", status: "stale", ageSeconds: 300 });
    expect(result.lastHeartbeatAt).toBe("2026-12-01T09:59:50.000Z");
    expect(result.heartbeatAgeSeconds).toBe(10);
  });

  it("is stale when no worker is fresh or there are no heartbeats", () => {
    const stale = evaluateWorkerHealth(
      [heartbeat("old", new Date(NOW.getTime() - 121_000))],
      120,
      NOW,
    );
    expect(stale.status).toBe("stale");
    expect(stale.healthy).toBe(false);
    expect(stale.healthyWorkerCount).toBe(0);
    expect(stale.heartbeatAgeSeconds).toBe(121);

    const empty = evaluateWorkerHealth([], 120, NOW);
    expect(empty).toMatchObject({
      status: "stale",
      healthy: false,
      lastHeartbeatAt: null,
      heartbeatAgeSeconds: null,
      workers: [],
      workerCount: 0,
      healthyWorkerCount: 0,
    });
  });

  it("treats the threshold boundary as healthy (<= threshold)", () => {
    const boundary = evaluateWorkerHealth(
      [heartbeat("edge", new Date(NOW.getTime() - 120_000))],
      120,
      NOW,
    );
    expect(boundary.status).toBe("healthy");
    expect(boundary.workers[0]!.ageSeconds).toBe(120);
  });

  it("clamps future timestamps to zero age and sorts ties by id", () => {
    const result = evaluateWorkerHealth(
      [
        heartbeat("b-worker", new Date(NOW.getTime() + 5_000)),
        heartbeat("a-worker", new Date(NOW.getTime() + 5_000)),
      ],
      120,
      NOW,
    );
    expect(result.workers.map((w) => w.id)).toEqual(["a-worker", "b-worker"]);
    expect(result.workers[0]!.ageSeconds).toBe(0);
    expect(result.workers[0]!.uptimeSeconds).toBe(55);
  });

  it("drops entries with invalid timestamps instead of reporting them healthy", () => {
    const result = evaluateWorkerHealth(
      [
        heartbeat("broken", new Date(Number.NaN)),
        heartbeat("also-broken", new Date(NOW.getTime() - 1_000), {
          startedAt: new Date(Number.NaN),
        }),
      ],
      120,
      NOW,
    );
    expect(result.status).toBe("stale");
    expect(result.workerCount).toBe(0);
    expect(result.lastHeartbeatAt).toBeNull();
  });

  it("normalizes an invalid threshold to the 120s default", () => {
    const result = evaluateWorkerHealth(
      [heartbeat("worker", new Date(NOW.getTime() - 60_000))],
      Number.NaN,
      NOW,
    );
    expect(result.status).toBe("healthy");
  });
});

describe("applyWorkerInitialGrace", () => {
  const emptyEvaluation = evaluateWorkerHealth([], 120, NOW);

  it("keeps an empty fresh install healthy within the grace window", () => {
    const state = {
      status: "healthy" as const,
      since: new Date(NOW.getTime() - 30_000),
    };
    const result = applyWorkerInitialGrace(emptyEvaluation, state, 120, NOW);
    expect(result.status).toBe("healthy");
    expect(result.healthy).toBe(true);
    expect(result.workerCount).toBe(0);
  });

  it("turns stale once the grace window expires", () => {
    const state = {
      status: "healthy" as const,
      since: new Date(NOW.getTime() - 120_000),
    };
    expect(applyWorkerInitialGrace(emptyEvaluation, state, 120, NOW).status).toBe("stale");
  });

  it("never applies grace once any heartbeat exists (even a stale one)", () => {
    const staleEval = evaluateWorkerHealth(
      [heartbeat("old", new Date(NOW.getTime() - 500_000))],
      120,
      NOW,
    );
    const state = {
      status: "healthy" as const,
      since: new Date(NOW.getTime() - 5_000),
    };
    expect(applyWorkerInitialGrace(staleEval, state, 120, NOW).status).toBe("stale");
  });

  it("does not apply grace when state is missing, stale or has an invalid since", () => {
    expect(applyWorkerInitialGrace(emptyEvaluation, null, 120, NOW).status).toBe("stale");
    expect(
      applyWorkerInitialGrace(
        emptyEvaluation,
        { status: "stale", since: new Date(NOW.getTime() - 1_000) },
        120,
        NOW,
      ).status,
    ).toBe("stale");
    expect(
      applyWorkerInitialGrace(
        emptyEvaluation,
        { status: "healthy", since: new Date(Number.NaN) },
        120,
        NOW,
      ).status,
    ).toBe("stale");
  });
});
