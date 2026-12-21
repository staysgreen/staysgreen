import { describe, expect, it } from "vitest";
import {
  MAX_DESCRIPTION,
  MAX_DISPLAY_NAME,
  deriveGroupStatus,
  effectiveName,
  emptyOverrideDraft,
  groupStatusClass,
  groupStatusLabel,
  hasOverride,
  normalizeOverrideDraft,
  toOverrideDraft,
  validateOverrideDraft,
  type GroupStatus,
} from "./helpers";

describe("monitor override helpers", () => {
  it("converts null overrides to empty drafts and back", () => {
    expect(toOverrideDraft(null)).toEqual({ displayName: "", description: "" });
    expect(toOverrideDraft({ displayName: "API", description: null })).toEqual({
      displayName: "API",
      description: "",
    });
    expect(emptyOverrideDraft()).toEqual({ displayName: "", description: "" });
  });

  it("trims and normalizes blank fields to null for the API", () => {
    expect(normalizeOverrideDraft({ displayName: "  Public API ", description: "  " })).toEqual({
      displayName: "Public API",
      description: null,
    });
    expect(normalizeOverrideDraft({ displayName: "  ", description: "" })).toEqual({
      displayName: null,
      description: null,
    });
  });

  it("detects whether a monitor has any override", () => {
    expect(hasOverride(undefined)).toBe(false);
    expect(hasOverride({ displayName: "  ", description: " " })).toBe(false);
    expect(hasOverride({ displayName: "API", description: "" })).toBe(true);
    expect(hasOverride({ displayName: "", description: "Desc" })).toBe(true);
  });

  it("validates field limits locally and reports clear errors", () => {
    expect(validateOverrideDraft({ displayName: "x".repeat(MAX_DISPLAY_NAME), description: "y".repeat(MAX_DESCRIPTION) })).toEqual({});
    expect(validateOverrideDraft({ displayName: "x".repeat(MAX_DISPLAY_NAME + 1), description: "y".repeat(MAX_DESCRIPTION + 1) })).toEqual({
      displayName: `Display name must be ${MAX_DISPLAY_NAME} characters or fewer.`,
      description: `Description must be ${MAX_DESCRIPTION} characters or fewer.`,
    });
  });

  it("falls back to the monitor name when the display name override is blank", () => {
    expect(effectiveName("API health", { displayName: "Public API", description: "" })).toBe("Public API");
    expect(effectiveName("API health", { displayName: "   ", description: "" })).toBe("API health");
    expect(effectiveName("API health", null)).toBe("API health");
  });
});

describe("designer group status mirror", () => {
  it("derives labels/classes consistently with the public page", () => {
    const cases: Array<[GroupStatus, string, string]> = [
      ["operational", "operational", "sp-ok"],
      ["degraded", "degraded", "sp-degraded"],
      ["partial_outage", "partial outage", "sp-partial"],
      ["major_outage", "major outage", "sp-down"],
      ["maintenance", "maintenance", "sp-maintenance"],
    ];
    for (const [status, label, cls] of cases) {
      expect(groupStatusLabel(status)).toBe(label);
      expect(groupStatusClass(status)).toBe(cls);
    }
    expect(deriveGroupStatus([])).toBe("operational");
    expect(deriveGroupStatus([{ status: "up" }])).toBe("operational");
    expect(deriveGroupStatus([{ status: "up" }, { status: "down" }])).toBe("partial_outage");
    expect(deriveGroupStatus([{ status: "down" }, { status: "down" }])).toBe("major_outage");
    expect(deriveGroupStatus([{ status: "pending" }])).toBe("degraded");
    expect(deriveGroupStatus([{ status: "up" }, { status: "down", isInMaintenance: true }])).toBe("maintenance");
  });
});
