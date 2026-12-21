import { describe, expect, it } from "vitest";
import {
  buildSuppressionsQuery,
  suppressionErrorMessage,
  SUPPRESSION_PAGE_SIZE,
} from "./email-settings";

describe("buildSuppressionsQuery", () => {
  it("includes a trimmed search and fixed limit/offset", () => {
    expect(buildSuppressionsQuery("  bounced  ")).toBe(
      `q=bounced&limit=${SUPPRESSION_PAGE_SIZE}&offset=0`,
    );
  });

  it("omits an empty search", () => {
    expect(buildSuppressionsQuery("   ")).toBe(`limit=${SUPPRESSION_PAGE_SIZE}&offset=0`);
  });
});

describe("suppressionErrorMessage", () => {
  it("maps API error codes to friendly copy", () => {
    expect(suppressionErrorMessage("forbidden")).toContain("owner or admin");
    expect(suppressionErrorMessage("invalid_body")).toContain("valid e-mail");
    expect(suppressionErrorMessage("not_found")).toContain("no longer exists");
    expect(suppressionErrorMessage("other")).toContain("Could not update");
  });
});
