import { describe, expect, it } from "vitest";
import { incidentEmailMessage, loadEmailConfig } from "./notify-email";

describe("loadEmailConfig", () => {
  it("returns null without SMTP_HOST (e-mail disabled)", () => {
    expect(loadEmailConfig({})).toBeNull();
  });

  it("reads host/port/credentials with defaults", () => {
    const config = loadEmailConfig({
      SMTP_HOST: "smtp.example.com",
      SMTP_USER: "u",
      SMTP_PASS: "p",
    });
    expect(config).toEqual({
      host: "smtp.example.com",
      port: 587,
      secure: false,
      user: "u",
      pass: "p",
      from: "monitoring <no-reply@smtp.example.com>",
    });
  });

  it("enables secure automatically on port 465", () => {
    const config = loadEmailConfig({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "465" });
    expect(config?.secure).toBe(true);
  });
});

describe("incidentEmailMessage", () => {
  const monitor = { name: "My site", target: "https://example.com", type: "http" };

  it("builds a DOWN message with the error", () => {
    const msg = incidentEmailMessage(monitor, "opened", "HTTP 500");
    expect(msg.subject).toBe("[DOWN] My site is down");
    expect(msg.text).toContain("DOWN");
    expect(msg.text).toContain("HTTP 500");
    expect(msg.text).toContain("https://example.com");
  });

  it("builds an UP recovery message", () => {
    const msg = incidentEmailMessage(monitor, "resolved", null);
    expect(msg.subject).toBe("[UP] My site is back up");
    expect(msg.text).toContain("back UP");
  });
});
