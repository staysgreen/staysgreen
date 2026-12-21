import { describe, expect, it, vi } from "vitest";
import type { Logger } from "pino";
import { recordAuthEvent } from "./auth-events";

function fakeLogger() {
  return { info: vi.fn(), warn: vi.fn() } as unknown as Logger;
}

describe("recordAuthEvent", () => {
  it("writes normalized events and logs them", async () => {
    const repos = { insertAuthEvent: vi.fn().mockResolvedValue(undefined) };
    const logger = fakeLogger();
    await recordAuthEvent(repos, logger, {
      event: "auth.login_failed",
      email: "  Ada@Example.COM ",
      ip: "203.0.113.7",
      metadata: { reason: "invalid_credentials" },
    });
    expect(repos.insertAuthEvent).toHaveBeenCalledWith({
      event: "auth.login_failed",
      email: "ada@example.com",
      ip: "203.0.113.7",
      userId: null,
      metadata: { reason: "invalid_credentials" },
    });
    expect((logger.warn as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(
      expect.objectContaining({ event: "auth.login_failed", ip: "203.0.113.7" }),
      "auth security event",
    );
  });

  it("logs success events at info level", async () => {
    const repos = { insertAuthEvent: vi.fn().mockResolvedValue(undefined) };
    const logger = fakeLogger();
    await recordAuthEvent(repos, logger, {
      event: "auth.login_succeeded",
      email: "a@b.co",
      ip: "203.0.113.7",
      userId: "u1",
    });
    expect(repos.insertAuthEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: "auth.login_succeeded", userId: "u1" }),
    );
    expect(logger.info).toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("never throws when the audit write fails", async () => {
    const repos = { insertAuthEvent: vi.fn().mockRejectedValue(new Error("db down")) };
    const logger = fakeLogger();
    await expect(
      recordAuthEvent(repos, logger, { event: "auth.login_locked", ip: "203.0.113.7" }),
    ).resolves.toBeUndefined();
    expect((logger.warn as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(
      expect.objectContaining({ err: "db down", event: "auth.login_locked" }),
      "auth event write failed",
    );
  });
});
