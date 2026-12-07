import { describe, expect, it } from "vitest";
import {
  decideWithThreshold,
  incidentAction,
  nextMonitorStatus,
  outcomeFingerprint,
  type MonitorCheckState,
  type ThresholdDecision,
} from "./incident";

describe("decideWithThreshold — threshold 1 (legacy behavior)", () => {
  it("opens an incident and flips down on the first failure", () => {
    expect(decideWithThreshold({ status: "up", consecutiveFailures: 0 }, false, 1)).toEqual({
      status: "down",
      consecutiveFailures: 1,
      incident: "open",
    });
    expect(decideWithThreshold({ status: "pending", consecutiveFailures: 0 }, false, 1)).toEqual({
      status: "down",
      consecutiveFailures: 1,
      incident: "open",
    });
  });

  it("does not reopen an already open incident", () => {
    expect(decideWithThreshold({ status: "down", consecutiveFailures: 1 }, false, 1)).toEqual({
      status: "down",
      consecutiveFailures: 2,
      incident: null,
    });
  });

  it("closes the incident and resets on recovery", () => {
    expect(decideWithThreshold({ status: "down", consecutiveFailures: 3 }, true, 1)).toEqual({
      status: "up",
      consecutiveFailures: 0,
      incident: "close",
    });
  });

  it("does nothing on routine success", () => {
    expect(decideWithThreshold({ status: "up", consecutiveFailures: 0 }, true, 1)).toEqual({
      status: "up",
      consecutiveFailures: 0,
      incident: null,
    });
  });

  it("never touches paused monitors", () => {
    expect(decideWithThreshold({ status: "paused", consecutiveFailures: 2 }, false, 3)).toEqual({
      status: "paused",
      consecutiveFailures: 2,
      incident: null,
    });
    expect(decideWithThreshold({ status: "paused", consecutiveFailures: 0 }, true, 1).incident).toBeNull();
  });
});

describe("decideWithThreshold — consecutive failure threshold", () => {
  const state: MonitorCheckState = { status: "up", consecutiveFailures: 0 };

  it("keeps status up and opens nothing below the threshold", () => {
    expect(decideWithThreshold(state, false, 3)).toEqual({
      status: "up",
      consecutiveFailures: 1,
      incident: null,
    });
    expect(decideWithThreshold({ status: "up", consecutiveFailures: 1 }, false, 3)).toEqual({
      status: "up",
      consecutiveFailures: 2,
      incident: null,
    });
  });

  it("goes down exactly on the Nth consecutive failure", () => {
    expect(decideWithThreshold({ status: "up", consecutiveFailures: 2 }, false, 3)).toEqual({
      status: "down",
      consecutiveFailures: 3,
      incident: "open",
    });
  });

  it("keeps counting without reopening while down", () => {
    expect(decideWithThreshold({ status: "down", consecutiveFailures: 3 }, false, 3)).toEqual({
      status: "down",
      consecutiveFailures: 4,
      incident: null,
    });
  });

  it("resets the counter on success while failing below the threshold", () => {
    expect(decideWithThreshold({ status: "up", consecutiveFailures: 2 }, true, 3)).toEqual({
      status: "up",
      consecutiveFailures: 0,
      incident: null,
    });
  });

  it("opens nothing and closes nothing for N < threshold failures followed by a success", () => {
    // simulate a flaky target: fail, fail, succeed — threshold 3
    let s: MonitorCheckState = { status: "up", consecutiveFailures: 0 };
    s = decideWithThreshold(s, false, 3);
    s = decideWithThreshold(s, false, 3);
    const done: ThresholdDecision = decideWithThreshold(s, true, 3);
    expect(done).toEqual({ status: "up", consecutiveFailures: 0, incident: null });
  });

  it("opens the incident from pending once the threshold is reached", () => {
    let s: MonitorCheckState = { status: "pending", consecutiveFailures: 0 };
    s = decideWithThreshold(s, false, 2); // still pending
    expect(s.status).toBe("pending");
    s = decideWithThreshold(s, false, 2);
    expect(s).toEqual({ status: "down", consecutiveFailures: 2, incident: "open" });
  });

  it("recovers from down and resets the counter", () => {
    const done = decideWithThreshold({ status: "down", consecutiveFailures: 5 }, true, 3);
    expect(done).toEqual({ status: "up", consecutiveFailures: 0, incident: "close" });
  });

  it("treats threshold changes while failing on the next check", () => {
    // raised above the current count → more failures needed
    expect(decideWithThreshold({ status: "up", consecutiveFailures: 2 }, false, 5)).toEqual({
      status: "up",
      consecutiveFailures: 3,
      incident: null,
    });
    // lowered to/below the current count → next failure trips it
    expect(decideWithThreshold({ status: "up", consecutiveFailures: 2 }, false, 1)).toEqual({
      status: "down",
      consecutiveFailures: 3,
      incident: "open",
    });
  });

  it("keeps a down monitor down when the threshold is lowered or raised", () => {
    expect(decideWithThreshold({ status: "down", consecutiveFailures: 2 }, false, 10).incident).toBeNull();
    expect(decideWithThreshold({ status: "down", consecutiveFailures: 5 }, false, 1).incident).toBeNull();
  });

  it("defends against a non-positive threshold by alerting on the first failure", () => {
    expect(decideWithThreshold(state, false, 0).incident).toBe("open");
    expect(decideWithThreshold(state, false, -2).incident).toBe("open");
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
