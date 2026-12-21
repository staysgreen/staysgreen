import { describe, expect, it } from "vitest";
import {
  buildExportPath,
  buildSubscribersQuery,
  emailTestError,
  formatSubscriberDate,
  formatSubscriberDay,
  subscriberActionError,
  subscriberRange,
  subscriberStatusBadgeClass,
  subscriberStatusLabel,
  subscribersPageCount,
} from "./subscribers";

describe("buildSubscribersQuery", () => {
  it("omits the default status and trims search", () => {
    expect(buildSubscribersQuery({ status: "all", q: "  a@b.co  ", page: 0 })).toBe(
      "q=a%40b.co&limit=25&offset=0",
    );
  });

  it("sends status and pagination offset", () => {
    expect(buildSubscribersQuery({ status: "pending", page: 2 })).toBe(
      "status=pending&limit=25&offset=50",
    );
  });

  it("clamps negative pages", () => {
    expect(buildSubscribersQuery({ page: -3 })).toBe("limit=25&offset=0");
  });
});

describe("buildExportPath", () => {
  it("passes filters to the export route", () => {
    expect(buildExportPath("page-1", { status: "confirmed", q: "x y" })).toBe(
      "/api/status-pages/page-1/subscribers/export?status=confirmed&q=x+y",
    );
  });

  it("has no query string for the default view", () => {
    expect(buildExportPath("page-1")).toBe("/api/status-pages/page-1/subscribers/export");
  });
});

describe("pagination math", () => {
  it("computes pages and ranges", () => {
    expect(subscribersPageCount(0)).toBe(1);
    expect(subscribersPageCount(26)).toBe(2);
    expect(subscriberRange(0, 0)).toEqual({ from: 0, to: 0 });
    expect(subscriberRange(60, 0)).toEqual({ from: 1, to: 25 });
    expect(subscriberRange(60, 2)).toEqual({ from: 51, to: 60 });
  });
});

describe("formatSubscriberDate", () => {
  it("formats ISO timestamps as deterministic UTC", () => {
    expect(formatSubscriberDate("2026-12-21T09:05:00.000Z")).toBe("2026-12-21 09:05 UTC");
    expect(formatSubscriberDay("2026-12-21T09:05:00.000Z")).toBe("2026-12-21");
    expect(formatSubscriberDay(null)).toBe("—");
    expect(formatSubscriberDate(null)).toBe("—");
    expect(formatSubscriberDate("not-a-date")).toBe("—");
  });
});

describe("status labels + error mapping", () => {
  it("maps labels and badge classes", () => {
    expect(subscriberStatusLabel("confirmed")).toBe("Confirmed");
    expect(subscriberStatusLabel("pending")).toBe("Pending");
    expect(subscriberStatusLabel("unsubscribed")).toBe("Unsubscribed");
    expect(subscriberStatusBadgeClass("confirmed")).toContain("up-text");
  });

  it("maps action and test-email error codes", () => {
    expect(subscriberActionError("email_suppressed")).toContain("suppression list");
    expect(subscriberActionError("rate_limited")).toContain("Too many");
    expect(subscriberActionError("unknown")).toContain("Something went wrong");
    expect(emailTestError("smtp_not_configured")).toContain("SMTP_HOST");
    expect(emailTestError("auth_failed")).toContain("authentication");
    expect(emailTestError(undefined)).toContain("Could not send");
  });
});
