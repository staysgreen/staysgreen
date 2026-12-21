import { describe, expect, it } from "vitest";
import { loadWorkerIdentity } from "./heartbeat";

describe("loadWorkerIdentity", () => {
  const now = new Date("2026-12-01T10:00:00.000Z");

  it("uses WORKER_ID and deployment metadata when configured", () => {
    const identity = loadWorkerIdentity(
      {
        WORKER_ID: "  worker-a  ",
        WORKER_VERSION: "1.2.3",
        STAYSGREEN_VERSION: "latest",
        WORKER_REGION: "eu-central",
      },
      { hostname: "host", pid: 42, now },
    );
    expect(identity).toEqual({
      workerId: "worker-a",
      startedAt: now,
      version: "1.2.3",
      region: "eu-central",
    });
  });

  it("falls back to STAYSGREEN_VERSION for version", () => {
    const identity = loadWorkerIdentity(
      { STAYSGREEN_VERSION: "0.3.0" },
      { hostname: "host", pid: 42, now },
    );
    expect(identity.version).toBe("0.3.0");
  });

  it("derives worker id from hostname and pid when WORKER_ID is unset or blank", () => {
    expect(
      loadWorkerIdentity({}, { hostname: "monitor-1", pid: 1234, now }).workerId,
    ).toBe("monitor-1-1234");
    expect(
      loadWorkerIdentity({ WORKER_ID: "   " }, { hostname: "monitor-1", pid: 1234, now }).workerId,
    ).toBe("monitor-1-1234");
  });

  it("falls back to a worker prefix when hostname is blank", () => {
    expect(
      loadWorkerIdentity({}, { hostname: "   ", pid: 7, now }).workerId,
    ).toBe("worker-7");
  });

  it("truncates long ids and metadata to safe column sizes", () => {
    const identity = loadWorkerIdentity(
      {
        WORKER_ID: "x".repeat(250),
        WORKER_REGION: "r".repeat(150),
        WORKER_VERSION: "v".repeat(150),
      },
      { now },
    );
    expect(identity.workerId).toHaveLength(200);
    expect(identity.version).toHaveLength(100);
    expect(identity.region).toHaveLength(100);
  });

  it("leaves optional metadata null when unset", () => {
    const identity = loadWorkerIdentity({}, { hostname: "h", pid: 1, now });
    expect(identity.version).toBeNull();
    expect(identity.region).toBeNull();
  });
});
