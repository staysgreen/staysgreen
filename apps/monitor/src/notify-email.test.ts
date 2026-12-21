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
      from: "StaysGreen <no-reply@smtp.example.com>",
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

  it("builds DEGRADED / RECOVERED messages for performance incidents", () => {
    const opened = incidentEmailMessage(monitor, "opened", "Response time 900 ms exceeded the 500 ms threshold", "performance");
    expect(opened.subject).toBe("[DEGRADED] My site is degraded");
    expect(opened.text).toContain("900 ms exceeded");

    const resolved = incidentEmailMessage(monitor, "resolved", null, "performance");
    expect(resolved.subject).toBe("[RECOVERED] My site is back to normal");
    expect(resolved.text).toContain("back to normal");
  });
});

describe("incidentEmailMessage — reminder", () => {
  const monitor = { name: "My site", target: "https://example.com", type: "http" };

  it("builds a reminder subject/body with escalation note", () => {
    const msg = incidentEmailMessage(monitor, "reminder", "HTTP 500", "availability", {
      number: 1,
      max: 3,
      intervalMinutes: 15,
      escalated: true,
    });
    expect(msg.subject).toBe("[REMINDER 1/3] My site is still down");
    expect(msg.text).toContain("Reminder 1/3");
    expect(msg.text).toContain("STILL DOWN");
    expect(msg.text).toContain("HTTP 500");
    expect(msg.text).toContain("escalated");
  });

  it("omits escalation wording when not escalated", () => {
    const msg = incidentEmailMessage(monitor, "reminder", "timeout", "availability", {
      number: 2,
      max: 3,
      intervalMinutes: 15,
      escalated: false,
    });
    expect(msg.subject).toContain("still down");
    expect(msg.text).not.toContain("escalated");
  });
});
