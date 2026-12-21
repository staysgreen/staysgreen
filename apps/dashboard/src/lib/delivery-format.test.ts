import { describe, expect, it } from "vitest";
import {
  buildDeliveryQuery,
  channelTypeLabel,
  deliveryAttemptSummary,
  deliveryEventLabel,
  deliveryStatusLabel,
  formatAttempts,
  formatDeliveryTime,
  hasActiveDeliveryFilters,
  isUuid,
  parseDeliverySearchParams,
  retryErrorMessage,
} from "./delivery-format";
import type { NotificationDelivery } from "./api";

const UUID = "11111111-1111-1111-1111-111111111111";

describe("delivery formatting helpers", () => {
  it("formats timestamps deterministically in UTC", () => {
    expect(formatDeliveryTime("2026-12-01T10:05:09.000Z")).toBe("2026-12-01 10:05 UTC");
    expect(formatDeliveryTime("not-a-date")).toBe("not-a-date");
  });

  it("labels events, statuses and channel types", () => {
    expect(deliveryEventLabel("incident_opened")).toBe("Incident opened");
    expect(deliveryEventLabel("incident_resolved")).toBe("Incident resolved");
    expect(deliveryEventLabel("incident_reminder")).toBe("Incident reminder");
    expect(deliveryEventLabel("test")).toBe("Test send");
    expect(deliveryStatusLabel("success")).toBe("Success");
    expect(deliveryStatusLabel("failed")).toBe("Failed");
    expect(channelTypeLabel("slack")).toBe("Slack");
    expect(channelTypeLabel("email")).toBe("E-mail");
    expect(channelTypeLabel("webhook")).toBe("Webhook");
  });

  it("formats attempts and the attempt summary line", () => {
    expect(formatAttempts(0)).toBe("0 attempts");
    expect(formatAttempts(1)).toBe("1 attempt");
    expect(formatAttempts(2)).toBe("2 attempts");
    const delivery = {
      attemptCount: 2,
      durationMs: 412,
      httpStatus: 502,
    } as NotificationDelivery;
    expect(deliveryAttemptSummary(delivery)).toBe("2 attempts · 412 ms · HTTP 502");
    expect(deliveryAttemptSummary({ ...delivery, httpStatus: null, attemptCount: 1 } as NotificationDelivery)).toBe(
      "1 attempt · 412 ms",
    );
  });

  it("validates uuids and builds query strings with filters", () => {
    expect(isUuid(UUID)).toBe(true);
    expect(isUuid("nope")).toBe(false);
    expect(isUuid(undefined)).toBe(false);
    const query = buildDeliveryQuery(
      {
        channelId: UUID,
        monitorId: UUID,
        status: "failed",
        event: "incident_opened",
      },
      25,
      -5,
    );
    expect(query).toBe(
      `channelId=${UUID}&monitorId=${UUID}&status=failed&event=incident_opened&limit=25&offset=0`,
    );
    expect(buildDeliveryQuery({}, 10, 20)).toBe("limit=10&offset=20");
  });

  it("parses search params, keeping only valid filters", () => {
    expect(
      parseDeliverySearchParams({
        channelId: UUID,
        monitorId: "bad",
        status: "failed",
        event: "test",
      }),
    ).toEqual({ channelId: UUID, status: "failed", event: "test" });
    expect(
      parseDeliverySearchParams({
        status: "nope",
        event: "digest",
        incidentId: [UUID],
      }),
    ).toEqual({ incidentId: UUID });
    expect(hasActiveDeliveryFilters({})).toBe(false);
    expect(hasActiveDeliveryFilters({ status: "failed" })).toBe(true);
  });

  it("maps retry error codes to clear messages", () => {
    expect(retryErrorMessage("channel_deleted", 409)).toContain("deleted");
    expect(retryErrorMessage("retry_rate_limited", 429)).toContain("recently");
    expect(retryErrorMessage("forbidden", 403)).toContain("write access");
    expect(retryErrorMessage("invalid_payload", 422)).toContain("invalid");
    expect(retryErrorMessage("not_found", 404)).toContain("no longer exists");
    expect(retryErrorMessage(undefined, 500)).toBe("Retry failed (500).");
  });
});
