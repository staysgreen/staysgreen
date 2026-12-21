import { describe, expect, it } from "vitest";
import {
  decideWithThreshold,
  incidentAction,
  isSlowCheck,
  nextMonitorStatus,
  outcomeFingerprint,
  type MonitorCheckState,
  type ThresholdDecision,
} from "./incident";

/** Convenience: compare the status/counters/incident fields of a decision. */
function expectDecision(
  actual: ThresholdDecision,
  expected: {
    status: string;
    consecutiveFailures: number;
    consecutiveSlow: number;
    incidents: Array<{ action: "open" | "close"; kind: "availability" | "performance" }>;
  },
) {
  expect(actual.status).toBe(expected.status);
  expect(actual.consecutiveFailures).toBe(expected.consecutiveFailures);
  expect(actual.consecutiveSlow).toBe(expected.consecutiveSlow);
  expect(actual.incidents).toEqual(expected.incidents);
}

describe("decideWithThreshold — threshold 1 (legacy behavior)", () => {
  it("opens an incident and flips down on the first failure", () => {
    expectDecision(decideWithThreshold({ status: "up", consecutiveFailures: 0 }, false, 1), {
      status: "down",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
      incidents: [{ action: "open", kind: "availability" }],
    });
    expectDecision(decideWithThreshold({ status: "pending", consecutiveFailures: 0 }, false, 1), {
      status: "down",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
      incidents: [{ action: "open", kind: "availability" }],
    });
  });

  it("does not reopen an already open incident", () => {
    expectDecision(decideWithThreshold({ status: "down", consecutiveFailures: 1 }, false, 1), {
      status: "down",
      consecutiveFailures: 2,
      consecutiveSlow: 0,
      incidents: [],
    });
  });

  it("closes the incident and resets on recovery", () => {
    expectDecision(decideWithThreshold({ status: "down", consecutiveFailures: 3 }, true, 1), {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [{ action: "close", kind: "availability" }],
    });
  });

  it("does nothing on routine success", () => {
    expectDecision(decideWithThreshold({ status: "up", consecutiveFailures: 0 }, true, 1), {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [],
    });
  });

  it("never touches paused monitors", () => {
    expectDecision(decideWithThreshold({ status: "paused", consecutiveFailures: 2 }, false, 3), {
      status: "paused",
      consecutiveFailures: 2,
      consecutiveSlow: 0,
      incidents: [],
    });
    expect(decideWithThreshold({ status: "paused", consecutiveFailures: 0 }, true, 1).incidents).toEqual([]);
  });
});

describe("decideWithThreshold — consecutive failure threshold", () => {
  const state: MonitorCheckState = { status: "up", consecutiveFailures: 0 };

  it("keeps status up and opens nothing below the threshold", () => {
    expectDecision(decideWithThreshold(state, false, 3), {
      status: "up",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
      incidents: [],
    });
    expectDecision(decideWithThreshold({ status: "up", consecutiveFailures: 1 }, false, 3), {
      status: "up",
      consecutiveFailures: 2,
      consecutiveSlow: 0,
      incidents: [],
    });
  });

  it("goes down exactly on the Nth consecutive failure", () => {
    expectDecision(decideWithThreshold({ status: "up", consecutiveFailures: 2 }, false, 3), {
      status: "down",
      consecutiveFailures: 3,
      consecutiveSlow: 0,
      incidents: [{ action: "open", kind: "availability" }],
    });
  });

  it("keeps counting without reopening while down", () => {
    expectDecision(decideWithThreshold({ status: "down", consecutiveFailures: 3 }, false, 3), {
      status: "down",
      consecutiveFailures: 4,
      consecutiveSlow: 0,
      incidents: [],
    });
  });

  it("resets the counter on success while failing below the threshold", () => {
    expectDecision(decideWithThreshold({ status: "up", consecutiveFailures: 2 }, true, 3), {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [],
    });
  });

  it("opens nothing and closes nothing for N < threshold failures followed by a success", () => {
    // simulate a flaky target: fail, fail, succeed — threshold 3
    let s: MonitorCheckState = { status: "up", consecutiveFailures: 0 };
    s = decideWithThreshold(s, false, 3);
    s = decideWithThreshold(s, false, 3);
    const done: ThresholdDecision = decideWithThreshold(s, true, 3);
    expectDecision(done, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [],
    });
  });

  it("opens the incident from pending once the threshold is reached", () => {
    let s = decideWithThreshold({ status: "pending", consecutiveFailures: 0 }, false, 2); // still pending
    expect(s.status).toBe("pending");
    s = decideWithThreshold(s, false, 2);
    expectDecision(s, {
      status: "down",
      consecutiveFailures: 2,
      consecutiveSlow: 0,
      incidents: [{ action: "open", kind: "availability" }],
    });
  });

  it("recovers from down and resets the counter", () => {
    const done = decideWithThreshold({ status: "down", consecutiveFailures: 5 }, true, 3);
    expectDecision(done, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [{ action: "close", kind: "availability" }],
    });
  });

  it("treats threshold changes while failing on the next check", () => {
    // raised above the current count → more failures needed
    expectDecision(decideWithThreshold({ status: "up", consecutiveFailures: 2 }, false, 5), {
      status: "up",
      consecutiveFailures: 3,
      consecutiveSlow: 0,
      incidents: [],
    });
    // lowered to/below the current count → next failure trips it
    expectDecision(decideWithThreshold({ status: "up", consecutiveFailures: 2 }, false, 1), {
      status: "down",
      consecutiveFailures: 3,
      consecutiveSlow: 0,
      incidents: [{ action: "open", kind: "availability" }],
    });
  });

  it("keeps a down monitor down when the threshold is lowered or raised", () => {
    expect(decideWithThreshold({ status: "down", consecutiveFailures: 2 }, false, 10).incidents).toEqual([]);
    expect(decideWithThreshold({ status: "down", consecutiveFailures: 5 }, false, 1).incidents).toEqual([]);
  });

  it("defends against a non-positive threshold by alerting on the first failure", () => {
    expect(decideWithThreshold(state, false, 0).incidents).toEqual([
      { action: "open", kind: "availability" },
    ]);
    expect(decideWithThreshold(state, false, -2).incidents).toEqual([
      { action: "open", kind: "availability" },
    ]);
  });
});

describe("decideWithThreshold — response-time degraded state", () => {
  const slow = 1200;
  const threshold = 500;

  it("detects slow successful checks strictly above the threshold", () => {
    expect(isSlowCheck(true, 501, 500)).toBe(true);
    expect(isSlowCheck(true, 500, 500)).toBe(false);
    expect(isSlowCheck(true, 499, 500)).toBe(false);
    expect(isSlowCheck(false, 1200, 500)).toBe(false);
    expect(isSlowCheck(true, null, 500)).toBe(false);
    expect(isSlowCheck(true, 1200, null)).toBe(false);
    expect(isSlowCheck(true, 1200, 0)).toBe(false);
  });

  it("ignores the threshold when disabled or when no response time is reported", () => {
    // disabled threshold, 10 consecutive 'slow-looking' responses
    let s: MonitorCheckState = { status: "up", consecutiveFailures: 0 };
    for (let i = 0; i < 10; i++) {
      s = decideWithThreshold(s, true, 1, 9999, null, 3);
    }
    expect(s.status).toBe("up");
    expect(s.consecutiveSlow).toBe(0);

    // push/missing response time: threshold set but responseTimeMs null
    let p: MonitorCheckState = { status: "up", consecutiveFailures: 0 };
    for (let i = 0; i < 10; i++) {
      p = decideWithThreshold(p, true, 1, null, threshold, 3);
    }
    expect(p.status).toBe("up");
    expect(p.consecutiveSlow).toBe(0);
  });

  it("counts consecutive slow checks and flips to degraded on the Nth", () => {
    const first = decideWithThreshold({ status: "up", consecutiveFailures: 0 }, true, 3, slow, threshold, 3);
    expectDecision(first, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 1,
      incidents: [],
    });
    const second = decideWithThreshold(
      { status: "up", consecutiveFailures: 0, consecutiveSlow: 1 },
      true,
      3,
      slow,
      threshold,
      3,
    );
    expectDecision(second, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 2,
      incidents: [],
    });
    const third = decideWithThreshold(
      { status: "up", consecutiveFailures: 0, consecutiveSlow: 2 },
      true,
      3,
      slow,
      threshold,
      3,
    );
    expectDecision(third, {
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 3,
      incidents: [{ action: "open", kind: "performance" }],
    });
    expect(third.incident).toBe("open");
    expect(third.incidentKind).toBe("performance");
  });

  it("does not open a duplicate performance incident while already degraded", () => {
    const again = decideWithThreshold(
      { status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 },
      true,
      3,
      slow,
      threshold,
      3,
    );
    expectDecision(again, {
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 4,
      incidents: [],
    });
  });

  it("resets the slow streak on a fast success while up", () => {
    const fast = decideWithThreshold(
      { status: "up", consecutiveFailures: 0, consecutiveSlow: 2 },
      true,
      3,
      120,
      threshold,
      3,
    );
    expectDecision(fast, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [],
    });
  });

  it("flips degraded → up on a fast/normal success and closes the performance incident", () => {
    const recovered = decideWithThreshold(
      { status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 },
      true,
      3,
      120,
      threshold,
      3,
    );
    expectDecision(recovered, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [{ action: "close", kind: "performance" }],
    });
    expect(recovered.incident).toBe("close");
    expect(recovered.incidentKind).toBe("performance");
  });

  it("keeps a degraded monitor degraded on slow checks even if the consecutive setting rises", () => {
    const raised = decideWithThreshold(
      { status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 },
      true,
      3,
      slow,
      threshold,
      6,
    );
    expectDecision(raised, {
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 4,
      incidents: [],
    });
  });

  it("closes performance and opens availability when degraded escalates to down", () => {
    const down = decideWithThreshold(
      { status: "degraded", consecutiveFailures: 1, consecutiveSlow: 4 },
      false,
      2,
      null,
      threshold,
      3,
    );
    expectDecision(down, {
      status: "down",
      consecutiveFailures: 2,
      consecutiveSlow: 0,
      incidents: [
        { action: "close", kind: "performance" },
        { action: "open", kind: "availability" },
      ],
    });
  });

  it("keeps degraded while failures stay below the failure threshold and resets slow streak", () => {
    const below = decideWithThreshold(
      { status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 },
      false,
      3,
      null,
      threshold,
      3,
    );
    expectDecision(below, {
      status: "degraded",
      consecutiveFailures: 1,
      consecutiveSlow: 0,
      incidents: [],
    });
  });

  it("recovers from down to up on a fast success and closes availability", () => {
    const recovered = decideWithThreshold(
      { status: "down", consecutiveFailures: 4, consecutiveSlow: 0 },
      true,
      3,
      100,
      threshold,
      3,
    );
    expectDecision(recovered, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [{ action: "close", kind: "availability" }],
    });
  });

  it("recovers from down to degraded on a slow success only when the slow streak already hits the threshold", () => {
    // With threshold 3 a single slow success after down lands on up first.
    const oneSlow = decideWithThreshold(
      { status: "down", consecutiveFailures: 4, consecutiveSlow: 0 },
      true,
      3,
      slow,
      threshold,
      3,
    );
    expectDecision(oneSlow, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 1,
      incidents: [{ action: "close", kind: "availability" }],
    });

    // With consecutive=1 the same slow success lands on degraded immediately.
    const immediate = decideWithThreshold(
      { status: "down", consecutiveFailures: 4, consecutiveSlow: 0 },
      true,
      3,
      slow,
      threshold,
      1,
    );
    expectDecision(immediate, {
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 1,
      incidents: [
        { action: "close", kind: "availability" },
        { action: "open", kind: "performance" },
      ],
    });
  });

  it("slow checks reset the failure counter like any successful check", () => {
    const res = decideWithThreshold(
      { status: "up", consecutiveFailures: 2, consecutiveSlow: 0 },
      true,
      3,
      slow,
      threshold,
      3,
    );
    expect(res.consecutiveFailures).toBe(0);
    expectDecision(res, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 1,
      incidents: [],
    });
  });

  it("fast success from degraded after threshold was disabled recovers to up", () => {
    const res = decideWithThreshold(
      { status: "degraded", consecutiveFailures: 0, consecutiveSlow: 3 },
      true,
      3,
      9999,
      null,
      3,
    );
    expectDecision(res, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [{ action: "close", kind: "performance" }],
    });
  });

  it("promotes pending to up on a normal success, then degraded after the slow streak", () => {
    const promoted = decideWithThreshold({ status: "pending", consecutiveFailures: 0 }, true, 3, 100, threshold, 2);
    expectDecision(promoted, {
      status: "up",
      consecutiveFailures: 0,
      consecutiveSlow: 0,
      incidents: [],
    });
    const firstSlow = decideWithThreshold(
      { status: "pending", consecutiveFailures: 0 },
      true,
      3,
      slow,
      threshold,
      2,
    );
    expect(firstSlow.status).toBe("up");
    const secondSlow = decideWithThreshold(
      { status: "pending", consecutiveFailures: 0, consecutiveSlow: 1 },
      true,
      3,
      slow,
      threshold,
      2,
    );
    expectDecision(secondSlow, {
      status: "degraded",
      consecutiveFailures: 0,
      consecutiveSlow: 2,
      incidents: [{ action: "open", kind: "performance" }],
    });
  });

  it("never transitions paused monitors for response-time checks", () => {
    const res = decideWithThreshold(
      { status: "paused", consecutiveFailures: 0, consecutiveSlow: 2 },
      true,
      3,
      slow,
      threshold,
      3,
    );
    expectDecision(res, {
      status: "paused",
      consecutiveFailures: 0,
      consecutiveSlow: 2,
      incidents: [],
    });
  });
});

describe("nextMonitorStatus / incidentAction (threshold=1 wrappers)", () => {
  it("mark up on success from pending", () => {
    expect(nextMonitorStatus("pending", true)).toBe("up");
  });

  it("mark down on failure", () => {
    expect(nextMonitorStatus("up", false)).toBe("down");
  });

  it("stay down on repeated failure", () => {
    expect(nextMonitorStatus("down", false)).toBe("down");
  });

  it("recover to up after failure", () => {
    expect(nextMonitorStatus("down", true)).toBe("up");
  });

  it("never touch paused monitors", () => {
    expect(nextMonitorStatus("paused", false)).toBe("paused");
    expect(incidentAction("paused", true)).toBeNull();
  });

  it("open on first failure and close on recovery", () => {
    expect(incidentAction("up", false)).toBe("open");
    expect(incidentAction("down", true)).toBe("close");
    expect(incidentAction("down", false)).toBeNull();
    expect(incidentAction("up", true)).toBeNull();
  });
});

describe("outcomeFingerprint", () => {
  it("fingerprints ok and error outcomes", () => {
    expect(outcomeFingerprint({ ok: true, responseTimeMs: 5 })).toBe("ok");
    expect(outcomeFingerprint({ ok: false, responseTimeMs: null, error: "HTTP 500" })).toBe("HTTP 500");
    expect(outcomeFingerprint({ ok: false, responseTimeMs: null })).toBe("failed");
  });
});
