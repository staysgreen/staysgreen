import { describe, expect, it } from "vitest";
import {
  confirmationWindowMs,
  confirmationWindowSeconds,
  decideRegionState,
  decideRegionalConsensus,
  isRegionFresh,
  isSlowSuccess,
  toRegionStateSnapshot,
  type RegionStateSnapshot,
} from "./regions";

const NOW = new Date("2026-06-01T12:00:00.000Z");

function state(
  region: string,
  status: RegionStateSnapshot["status"],
  overrides: Partial<RegionStateSnapshot> = {},
): RegionStateSnapshot {
  return {
    region,
    status,
    consecutiveFailures: status === "down" ? 1 : 0,
    consecutiveSlow: status === "degraded" ? 3 : 0,
    lastCheckedAt: NOW,
    lastOk: status === "up" ? true : status === "down" ? false : null,
    lastResponseTimeMs: status === "up" ? 42 : status === "degraded" ? 900 : null,
    lastError: status === "down" ? "HTTP 500" : null,
    ...overrides,
  };
}

describe("confirmationWindowSeconds / confirmationWindowMs", () => {
  it("uses max(2*interval, threshold*interval + 2*timeout)", () => {
    expect(confirmationWindowSeconds({ intervalSeconds: 60, timeoutSeconds: 30, failureThreshold: 1 })).toBe(120);
    expect(confirmationWindowSeconds({ intervalSeconds: 60, timeoutSeconds: 30, failureThreshold: 3 })).toBe(240);
    expect(confirmationWindowSeconds({ intervalSeconds: 10, timeoutSeconds: 60, failureThreshold: 1 })).toBe(130);
    expect(confirmationWindowMs({ intervalSeconds: 60, timeoutSeconds: 30, failureThreshold: 3 })).toBe(240_000);
  });

  it("widens the window for slow-success confirmation when degradation is enabled", () => {
    expect(
      confirmationWindowSeconds({
        intervalSeconds: 60,
        timeoutSeconds: 30,
        failureThreshold: 1,
        responseTimeThresholdMs: 500,
        responseTimeThresholdConsecutive: 2,
      }),
    ).toBe(180);
    // disabled degradation ignores the stale/zero slow threshold
    expect(
      confirmationWindowSeconds({
        intervalSeconds: 60,
        timeoutSeconds: 30,
        failureThreshold: 1,
        responseTimeThresholdMs: null,
        responseTimeThresholdConsecutive: 5,
      }),
    ).toBe(120);
  });

  it("clamps malformed inputs to safe positive defaults", () => {
    expect(confirmationWindowSeconds({ intervalSeconds: 0, timeoutSeconds: -5, failureThreshold: 0 })).toBe(120);
    expect(confirmationWindowSeconds({ intervalSeconds: Number.NaN, failureThreshold: 2.9 })).toBe(120);
    expect(confirmationWindowSeconds({ intervalSeconds: 300, timeoutSeconds: Number.NaN })).toBe(600);
    expect(
      confirmationWindowSeconds({
        intervalSeconds: 60,
        timeoutSeconds: 30,
        responseTimeThresholdMs: 100,
        responseTimeThresholdConsecutive: Number.NaN,
      }),
    ).toBe(240);
  });
});

describe("isRegionFresh", () => {
  const windowMs = 120_000;

  it("treats checks inside the window (including the exact boundary) as fresh", () => {
    expect(isRegionFresh(new Date(NOW.getTime() - 0), NOW, windowMs)).toBe(true);
    expect(isRegionFresh(new Date(NOW.getTime() - windowMs), NOW, windowMs)).toBe(true);
    expect(isRegionFresh(new Date(NOW.getTime() - windowMs - 1), NOW, windowMs)).toBe(false);
  });

  it("handles missing, invalid and future timestamps defensively", () => {
    expect(isRegionFresh(null, NOW, windowMs)).toBe(false);
    expect(isRegionFresh(undefined, NOW, windowMs)).toBe(false);
    expect(isRegionFresh(new Date("invalid"), NOW, windowMs)).toBe(false);
    expect(isRegionFresh(new Date(NOW.getTime() + 5000), NOW, windowMs)).toBe(true);
    expect(isRegionFresh(NOW, NOW, -1)).toBe(true); // negative window clamps to 0
    expect(isRegionFresh(new Date(NOW.getTime() - 1), NOW, -1)).toBe(false);
  });
});

describe("isSlowSuccess", () => {
  it("requires a successful check with a finite positive threshold and a strictly slower time", () => {
    expect(isSlowSuccess(true, 500, 200)).toBe(true);
    expect(isSlowSuccess(true, 200, 200)).toBe(false);
    expect(isSlowSuccess(false, 500, 200)).toBe(false);
    expect(isSlowSuccess(true, null, 200)).toBe(false);
    expect(isSlowSuccess(true, 500, null)).toBe(false);
    expect(isSlowSuccess(true, 500, 0)).toBe(false);
    expect(isSlowSuccess(true, 500, Number.NaN)).toBe(false);
  });
});

describe("decideRegionState — per-region failureThreshold", () => {
  it("promotes pending to up on success and resets counters", () => {
    expect(decideRegionState({ status: "pending", consecutiveFailures: 0 }, true, 3)).toEqual({
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
    });
  });

  it("threshold 1: first failure flips the region down immediately", () => {
    expect(decideRegionState({ status: "up", consecutiveFailures: 0 }, false, 1)).toEqual({
      status: "down",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
    expect(decideRegionState({ status: "pending", consecutiveFailures: 0 }, false, 1)).toEqual({
      status: "down",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
  });

  it("keeps a region up/pending below the threshold while counting failures", () => {
    expect(decideRegionState({ status: "up", consecutiveFailures: 0 }, false, 3)).toEqual({
      status: "up",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
    expect(decideRegionState({ status: "up", consecutiveFailures: 1 }, false, 3)).toEqual({
      status: "up",
      consecutiveFailures: 2,
      consecutiveSlow: 0,
    });
    expect(decideRegionState({ status: "pending", consecutiveFailures: 0 }, false, 3)).toEqual({
      status: "pending",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
  });

  it("flips down exactly on the Nth consecutive failure", () => {
    expect(decideRegionState({ status: "up", consecutiveFailures: 2 }, false, 3)).toEqual({
      status: "down",
      consecutiveFailures: 3,
      consecutiveSlow: 0,
    });
    expect(decideRegionState({ status: "pending", consecutiveFailures: 2 }, false, 3)).toEqual({
      status: "down",
      consecutiveFailures: 3,
      consecutiveSlow: 0,
    });
  });

  it("keeps counting without extra state while already down", () => {
    expect(decideRegionState({ status: "down", consecutiveFailures: 3 }, false, 3)).toEqual({
      status: "down",
      consecutiveFailures: 4,
      consecutiveSlow: 0,
    });
  });

  it("any success in the region resets the counter and returns up", () => {
    expect(decideRegionState({ status: "down", consecutiveFailures: 5 }, true, 3)).toEqual({
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
    });
    expect(decideRegionState({ status: "up", consecutiveFailures: 2 }, true, 3)).toEqual({
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
    });
  });

  it("treats a missing previous row as fresh pending and defends bad thresholds", () => {
    expect(decideRegionState(null, false, 2)).toEqual({
      status: "pending",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
    expect(decideRegionState(undefined, false, 0)).toEqual({
      status: "down",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
    expect(decideRegionState({ status: "up", consecutiveFailures: 0 }, false, -3)).toEqual({
      status: "down",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
    });
  });
});

describe("decideRegionState — per-region response-time degradation", () => {
  const slowParams = [200, 3] as const;

  it("counts slow successes below the consecutive threshold without degrading yet", () => {
    expect(
      decideRegionState(
        { status: "up", consecutiveFailures: 0, consecutiveSlow: 0 },
        true,
        1,
        500,
        ...slowParams,
      ),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 1 });
    expect(
      decideRegionState(
        { status: "up", consecutiveFailures: 0, consecutiveSlow: 1 },
        true,
        1,
        250,
        ...slowParams,
      ),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 2 });
  });

  it("flips up/pending to degraded exactly on the Nth consecutive slow success", () => {
    expect(
      decideRegionState(
        { status: "up", consecutiveFailures: 0, consecutiveSlow: 2 },
        true,
        1,
        500,
        ...slowParams,
      ),
    ).toEqual({ status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 });
    expect(
      decideRegionState(
        { status: "pending", consecutiveFailures: 0, consecutiveSlow: 2 },
        true,
        1,
        500,
        ...slowParams,
      ),
    ).toEqual({ status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 });
  });

  it("a fast success resets the slow streak and stays up", () => {
    expect(
      decideRegionState(
        { status: "up", consecutiveFailures: 0, consecutiveSlow: 2 },
        true,
        1,
        100,
        ...slowParams,
      ),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
  });

  it("degraded + slow stays degraded; degraded + fast recovers to up", () => {
    expect(
      decideRegionState(
        { status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 },
        true,
        1,
        500,
        ...slowParams,
      ),
    ).toEqual({ status: "degraded", consecutiveFailures: 0, consecutiveSlow: 4 });
    expect(
      decideRegionState(
        { status: "degraded", consecutiveFailures: 0, consecutiveSlow: 4 },
        true,
        1,
        100,
        ...slowParams,
      ),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
  });

  it("a failed check breaks the slow streak but preserves degraded below the failure threshold", () => {
    expect(
      decideRegionState(
        { status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 },
        false,
        3,
      ),
    ).toEqual({ status: "degraded", consecutiveFailures: 1, consecutiveSlow: 0 });
    expect(
      decideRegionState(
        { status: "degraded", consecutiveFailures: 2, consecutiveSlow: 0 },
        false,
        3,
      ),
    ).toEqual({ status: "down", consecutiveFailures: 3, consecutiveSlow: 0 });
  });

  it("down + fast success -> up; down + slow success below slow threshold -> up", () => {
    expect(
      decideRegionState(
        { status: "down", consecutiveFailures: 4, consecutiveSlow: 0 },
        true,
        3,
        50,
        ...slowParams,
      ),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
    expect(
      decideRegionState(
        { status: "down", consecutiveFailures: 4, consecutiveSlow: 0 },
        true,
        3,
        500,
        ...slowParams,
      ),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 1 });
  });

  it("down + slow success that reaches the slow threshold -> degraded", () => {
    expect(
      decideRegionState(
        { status: "down", consecutiveFailures: 4, consecutiveSlow: 2 },
        true,
        3,
        500,
        ...slowParams,
      ),
    ).toEqual({ status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 });
  });

  it("ignores slowness when the threshold is disabled/null or invalid", () => {
    expect(
      decideRegionState(
        { status: "up", consecutiveFailures: 0, consecutiveSlow: 2 },
        true,
        1,
        500,
        null,
        3,
      ),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
    expect(
      decideRegionState(
        { status: "up", consecutiveFailures: 0, consecutiveSlow: 0 },
        true,
        1,
        500,
        0,
        3,
      ),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 0 });
  });

  it("clamps an invalid slow threshold to the 1..10 bounds (default 3)", () => {
    // threshold 0 -> default 3, so two slow checks do not degrade yet
    expect(
      decideRegionState({ status: "up", consecutiveFailures: 0, consecutiveSlow: 1 }, true, 1, 500, 200, 0),
    ).toEqual({ status: "up", consecutiveFailures: 0, consecutiveSlow: 2 });
    // huge threshold clamps to 10
    expect(
      decideRegionState({ status: "up", consecutiveFailures: 0, consecutiveSlow: 9 }, true, 1, 500, 200, 999),
    ).toEqual({ status: "degraded", consecutiveFailures: 0, consecutiveSlow: 10 });
  });
});

describe("decideRegionalConsensus — single region / legacy sensitivity", () => {
  const windowMs = 120_000;
  const base = { now: NOW, minFailedRegions: 1, windowMs };

  it("pending + healthy region -> up with no incident", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "pending",
      regionStates: [state("eu", "up")],
    });
    expect(d).toMatchObject({
      status: "up",
      incident: null,
      incidents: [],
      activeRegions: ["eu"],
      failedRegions: [],
      degradedRegions: [],
    });
  });

  it("up + fresh failed region (min 1) -> down and opens an availability incident", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      regionStates: [state("eu", "down")],
    });
    expect(d).toMatchObject({
      status: "down",
      incident: "open",
      incidentKind: "availability",
      incidents: [{ action: "open", kind: "availability" }],
      failedRegions: ["eu"],
      activeRegions: ["eu"],
      consecutiveFailures: 1,
    });
  });

  it("pending + fresh failed region (min 1) -> down/open", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "pending",
      regionStates: [state("eu", "down")],
    });
    expect(d).toMatchObject({ status: "down", incident: "open" });
  });

  it("down + repeated failure stays down without reopening the incident", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "down",
      regionStates: [state("eu", "down")],
    });
    expect(d).toMatchObject({ status: "down", incident: null, incidents: [] });
  });

  it("down + fresh success closes availability and resets to up", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "down",
      regionStates: [state("eu", "up")],
    });
    expect(d).toMatchObject({
      status: "up",
      incident: "close",
      incidentKind: "availability",
      incidents: [{ action: "close", kind: "availability" }],
      consecutiveFailures: 0,
    });
  });

  it("pending region below threshold stays pending (no incident)", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "pending",
      regionStates: [state("eu", "pending", { consecutiveFailures: 1, lastOk: false })],
    });
    expect(d).toMatchObject({ status: "pending", incident: null, incidents: [] });
  });

  it("up monitor with only a pending (below-threshold) region stays up", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      regionStates: [state("eu", "pending", { consecutiveFailures: 1, lastOk: false })],
    });
    expect(d).toMatchObject({ status: "up", incident: null });
  });
});

describe("decideRegionalConsensus — response-time degradation", () => {
  const windowMs = 240_000;
  const base = { now: NOW, minFailedRegions: 1, windowMs };

  it("up + fresh degraded region (min 1) -> degraded and opens a performance incident", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      regionStates: [state("eu", "degraded")],
    });
    expect(d).toMatchObject({
      status: "degraded",
      incident: "open",
      incidentKind: "performance",
      incidents: [{ action: "open", kind: "performance" }],
      degradedRegions: ["eu"],
      consecutiveSlow: 3,
    });
  });

  it("pending + degraded region -> degraded/open performance", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "pending",
      regionStates: [state("eu", "degraded")],
    });
    expect(d).toMatchObject({ status: "degraded", incident: "open", incidentKind: "performance" });
  });

  it("degraded + slow degraded region stays degraded without duplicate incident", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "degraded",
      regionStates: [state("eu", "degraded", { consecutiveSlow: 4 })],
    });
    expect(d).toMatchObject({ status: "degraded", incident: null, incidents: [] });
  });

  it("degraded + fresh up closes the performance incident", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "degraded",
      regionStates: [state("eu", "up")],
    });
    expect(d).toMatchObject({
      status: "up",
      incident: "close",
      incidentKind: "performance",
      incidents: [{ action: "close", kind: "performance" }],
    });
  });

  it("degraded -> down closes performance then opens availability", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "degraded",
      regionStates: [state("eu", "down")],
    });
    expect(d).toMatchObject({
      status: "down",
      incident: "close",
      incidentKind: "performance",
      incidents: [
        { action: "close", kind: "performance" },
        { action: "open", kind: "availability" },
      ],
    });
  });

  it("down + slow success reaching degraded closes availability then opens performance", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "down",
      regionStates: [state("eu", "degraded")],
    });
    expect(d).toMatchObject({
      status: "degraded",
      incident: "close",
      incidentKind: "availability",
      incidents: [
        { action: "close", kind: "availability" },
        { action: "open", kind: "performance" },
      ],
    });
  });

  it("availability outage wins over simultaneous degradation when both reach consensus", () => {
    const d = decideRegionalConsensus({
      ...base,
      minFailedRegions: 2,
      currentStatus: "up",
      regionStates: [state("eu", "down"), state("us", "down"), state("ap", "degraded")],
    });
    expect(d).toMatchObject({
      status: "down",
      incidents: [{ action: "open", kind: "availability" }],
      failedRegions: ["eu", "us"],
      degradedRegions: ["ap"],
    });
  });

  it("min 2: one degraded region is not enough; a second degraded region opens performance", () => {
    expect(
      decideRegionalConsensus({
        ...base,
        minFailedRegions: 2,
        currentStatus: "up",
        regionStates: [state("eu", "degraded"), state("us", "up")],
      }),
    ).toMatchObject({ status: "up", incident: null, degradedRegions: ["eu"] });

    expect(
      decideRegionalConsensus({
        ...base,
        minFailedRegions: 2,
        currentStatus: "up",
        regionStates: [state("eu", "degraded"), state("us", "degraded")],
      }),
    ).toMatchObject({ status: "degraded", incidentKind: "performance" });
  });

  it("degraded recovery requires a fresh fast/up region", () => {
    // only a degraded below consensus and no up: keep degraded
    const noEvidence = decideRegionalConsensus({
      ...base,
      minFailedRegions: 3,
      currentStatus: "degraded",
      regionStates: [state("eu", "degraded")],
    });
    expect(noEvidence).toMatchObject({ status: "degraded", incident: null });
    expect(
      decideRegionalConsensus({
        ...base,
        minFailedRegions: 3,
        currentStatus: "degraded",
        regionStates: [state("eu", "degraded"), state("us", "up")],
      }),
    ).toMatchObject({ status: "up", incident: "close", incidentKind: "performance" });
  });

  it("down recovery with degraded below min but no failed consensus goes up and closes availability", () => {
    const d = decideRegionalConsensus({
      ...base,
      minFailedRegions: 2,
      currentStatus: "down",
      regionStates: [state("eu", "degraded"), state("us", "up")],
    });
    expect(d).toMatchObject({
      status: "up",
      incidents: [{ action: "close", kind: "availability" }],
    });
  });

  it("down recovery with enough fresh degraded regions goes degraded and swaps incidents", () => {
    const d = decideRegionalConsensus({
      ...base,
      minFailedRegions: 2,
      currentStatus: "down",
      regionStates: [state("eu", "degraded"), state("us", "degraded")],
    });
    expect(d).toMatchObject({
      status: "degraded",
      incidents: [
        { action: "close", kind: "availability" },
        { action: "open", kind: "performance" },
      ],
    });
  });

  it("degraded + failure below min keeps degraded (no fresh up evidence)", () => {
    const d = decideRegionalConsensus({
      ...base,
      minFailedRegions: 2,
      currentStatus: "degraded",
      regionStates: [state("eu", "down"), state("us", "degraded")],
    });
    expect(d).toMatchObject({ status: "degraded", incidents: [] });
  });
});

describe("decideRegionalConsensus — multiple regions / minFailedRegions", () => {
  const windowMs = 240_000;
  const base = { now: NOW, minFailedRegions: 2, windowMs };

  it("min 2: one failed region is not enough; a second failed region opens", () => {
    expect(
      decideRegionalConsensus({
        ...base,
        currentStatus: "up",
        regionStates: [state("eu", "down"), state("us", "up")],
      }),
    ).toMatchObject({ status: "up", incident: null, failedRegions: ["eu"] });

    expect(
      decideRegionalConsensus({
        ...base,
        currentStatus: "up",
        regionStates: [state("eu", "down"), state("us", "down")],
      }),
    ).toMatchObject({ status: "down", incident: "open", failedRegions: ["eu", "us"] });
  });

  it("min 2: three regions, two failing opens; one failing is ignored", () => {
    const two = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      regionStates: [state("eu", "down"), state("us", "down"), state("ap", "up")],
    });
    expect(two).toMatchObject({ status: "down", incident: "open", failedRegions: ["eu", "us"] });

    const one = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      regionStates: [state("eu", "down"), state("us", "up"), state("ap", "up")],
    });
    expect(one).toMatchObject({ status: "up", incident: null });
  });

  it("min 2: down stays down while two regions fail, closes when one recovers", () => {
    const stillDown = decideRegionalConsensus({
      ...base,
      currentStatus: "down",
      regionStates: [state("eu", "down"), state("us", "down"), state("ap", "up")],
    });
    expect(stillDown).toMatchObject({ status: "down", incident: null });

    const recovered = decideRegionalConsensus({
      ...base,
      currentStatus: "down",
      regionStates: [state("eu", "up"), state("us", "down"), state("ap", "up")],
    });
    expect(recovered).toMatchObject({ status: "up", incident: "close" });
  });

  it("min 1: one recovered region does NOT rescue a monitor with another failing region", () => {
    const d = decideRegionalConsensus({
      ...base,
      minFailedRegions: 1,
      currentStatus: "down",
      regionStates: [state("eu", "up"), state("us", "down")],
    });
    expect(d).toMatchObject({ status: "down", incident: null, failedRegions: ["us"] });
  });

  it("min 2: an already-down monitor closing with one failed region still requires a fresh success", () => {
    const noEvidence = decideRegionalConsensus({
      ...base,
      currentStatus: "down",
      regionStates: [
        state("eu", "down"),
        state("us", "up", { lastCheckedAt: new Date(NOW.getTime() - windowMs - 1000) }),
      ],
    });
    expect(noEvidence).toMatchObject({ status: "down", incident: null, failedRegions: ["eu"] });
  });

  it("minFailedRegions above the region count never trips down/degraded", () => {
    expect(
      decideRegionalConsensus({
        ...base,
        minFailedRegions: 3,
        currentStatus: "up",
        regionStates: [state("eu", "down"), state("us", "up")],
      }),
    ).toMatchObject({ status: "up", incident: null, failedRegions: ["eu"] });

    expect(
      decideRegionalConsensus({
        ...base,
        minFailedRegions: 3,
        currentStatus: "up",
        regionStates: [state("eu", "degraded"), state("us", "up")],
      }),
    ).toMatchObject({ status: "up", incident: null });
  });
});

describe("decideRegionalConsensus — bounded confirmation window", () => {
  const windowMs = 120_000;
  const stale = new Date(NOW.getTime() - windowMs - 1000);
  const base = { now: NOW, windowMs };

  it("ignores stale failed regions when counting failed regions", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      minFailedRegions: 2,
      regionStates: [state("eu", "down", { lastCheckedAt: stale }), state("us", "down")],
    });
    expect(d).toMatchObject({
      status: "up",
      incident: null,
      failedRegions: ["us"],
      activeRegions: ["us"],
    });
  });

  it("ignores stale degraded regions too", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      minFailedRegions: 1,
      regionStates: [state("eu", "degraded", { lastCheckedAt: stale })],
    });
    expect(d).toMatchObject({ status: "up", incident: null, degradedRegions: [] });
  });

  it("stale failures expire and a fresh success closes an open incident", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "down",
      minFailedRegions: 2,
      regionStates: [state("eu", "down", { lastCheckedAt: stale }), state("us", "up")],
    });
    expect(d).toMatchObject({ status: "up", incident: "close", failedRegions: [] });
  });

  it("a fresh failed region at the exact window boundary still counts", () => {
    const edge = new Date(NOW.getTime() - windowMs);
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      minFailedRegions: 1,
      regionStates: [state("eu", "down", { lastCheckedAt: edge })],
    });
    expect(d).toMatchObject({ status: "down", incident: "open" });
  });

  it("all-stale region states preserve the current status and never open/close", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      minFailedRegions: 1,
      regionStates: [state("eu", "down", { lastCheckedAt: stale })],
    });
    expect(d).toMatchObject({ status: "up", incident: null, activeRegions: [], failedRegions: [] });

    const down = decideRegionalConsensus({
      ...base,
      currentStatus: "down",
      minFailedRegions: 1,
      regionStates: [],
    });
    expect(down).toMatchObject({ status: "down", incident: null });

    const degraded = decideRegionalConsensus({
      ...base,
      currentStatus: "degraded",
      minFailedRegions: 1,
      regionStates: [state("eu", "up", { lastCheckedAt: stale })],
    });
    expect(degraded).toMatchObject({ status: "degraded", incident: null });
  });
});

describe("decideRegionalConsensus — guards and aggregates", () => {
  const windowMs = 120_000;
  const base = { now: NOW, minFailedRegions: 1, windowMs };

  it("never mutates paused monitors", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "paused",
      regionStates: [state("eu", "down")],
    });
    expect(d).toMatchObject({ status: "paused", incident: null, incidents: [] });
  });

  it("reports max consecutive failures/slow across fresh regions only", () => {
    const d = decideRegionalConsensus({
      ...base,
      minFailedRegions: 2,
      currentStatus: "up",
      regionStates: [
        state("eu", "down", { consecutiveFailures: 4 }),
        state("us", "up", { consecutiveFailures: 0, consecutiveSlow: 2 }),
        state("ap", "down", { consecutiveFailures: 99, lastCheckedAt: new Date(0) }),
      ],
    });
    expect(d.consecutiveFailures).toBe(4);
    expect(d.consecutiveSlow).toBe(2);
    expect(d.failedRegions).toEqual(["eu"]);
  });

  it("sorts region names deterministically", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      regionStates: [state("us", "down"), state("eu", "down"), state("ap", "up")],
    });
    expect(d.failedRegions).toEqual(["eu", "us"]);
    expect(d.activeRegions).toEqual(["ap", "eu", "us"]);
  });

  it("sorts degraded region names deterministically", () => {
    const d = decideRegionalConsensus({
      ...base,
      minFailedRegions: 2,
      currentStatus: "up",
      regionStates: [state("us", "degraded"), state("eu", "degraded")],
    });
    expect(d.degradedRegions).toEqual(["eu", "us"]);
  });

  it("falls back to minFailedRegions = 1 for invalid values", () => {
    for (const bad of [0, -2, Number.NaN]) {
      expect(
        decideRegionalConsensus({
          ...base,
          minFailedRegions: bad,
          currentStatus: "up",
          regionStates: [state("eu", "down")],
        }).status,
      ).toBe("down");
    }
  });

  it("handles clock/timestamp edge cases without throwing", () => {
    const d = decideRegionalConsensus({
      ...base,
      currentStatus: "up",
      regionStates: [state("eu", "down", { lastCheckedAt: new Date("invalid") })],
    });
    expect(d).toMatchObject({ status: "up", incident: null, failedRegions: [] });
  });
});

describe("toRegionStateSnapshot", () => {
  it("maps stored rows including degraded and clamps impossible paused rows to pending", () => {
    const row = {
      monitorId: "m1",
      region: "eu",
      status: "up" as const,
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      lastCheckedAt: NOW,
      lastOk: true,
      lastResponseTimeMs: 12,
      lastError: null,
    };
    expect(toRegionStateSnapshot(row)).toEqual({
      region: "eu",
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      lastCheckedAt: NOW,
      lastOk: true,
      lastResponseTimeMs: 12,
      lastError: null,
    });
    expect(
      toRegionStateSnapshot({ ...row, status: "paused", consecutiveSlow: 4 }),
    ).toMatchObject({ status: "pending", consecutiveSlow: 4 });
    expect(toRegionStateSnapshot({ ...row, status: "degraded" }).status).toBe("degraded");
    expect(toRegionStateSnapshot({ ...row, status: "down" }).status).toBe("down");
  });
});
