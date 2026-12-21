import { describe, expect, it } from "vitest";
import {
  hexLuminance,
  summarizeChecks,
  summarizeDaily,
  themeForBackground,
} from "./a11y";

describe("hexLuminance / themeForBackground", () => {
  it("parses short and long hex colours", () => {
    expect(hexLuminance("#fff")).toBeCloseTo(1, 5);
    expect(hexLuminance("#000000")).toBeCloseTo(0, 5);
    expect(hexLuminance(" #1db584 ")).toBeGreaterThan(0.2);
    expect(hexLuminance("red")).toBeNull();
    expect(hexLuminance(null)).toBeNull();
  });

  it("follows the OS theme when no valid background is set", () => {
    expect(themeForBackground(null)).toBeNull();
    expect(themeForBackground("")).toBeNull();
    expect(themeForBackground("not-a-colour")).toBeNull();
  });

  it("forces the readable surface theme for branded backgrounds", () => {
    expect(themeForBackground("#ffffff")).toBe("light");
    expect(themeForBackground("#f5f5f5")).toBe("light");
    expect(themeForBackground("#0b0f19")).toBe("dark");
    expect(themeForBackground("#1a2233")).toBe("dark");
  });
});

describe("summarizeChecks", () => {
  it("describes empty, passing and failing strips", () => {
    expect(summarizeChecks([])).toBe("No recent check data.");
    expect(summarizeChecks([{ ok: true }, { ok: true }])).toBe(
      "Last 2 checks: 2 passed, 0 failed.",
    );
    expect(summarizeChecks([{ ok: true }, { ok: false }, { ok: false }])).toBe(
      "Last 3 checks: 1 passed, 2 failed.",
    );
  });
});

describe("summarizeDaily", () => {
  it("describes empty and partially-missing windows", () => {
    expect(summarizeDaily([])).toBe("No 90-day history data.");
    expect(summarizeDaily([{ date: "2026-01-01", uptime: null }])).toBe(
      "No 90-day data across 1 days.",
    );
    expect(
      summarizeDaily([
        { date: "2026-01-01", uptime: 100 },
        { date: "2026-01-02", uptime: 99.5 },
        { date: "2026-01-03", uptime: null },
      ]),
    ).toBe(
      "90-day uptime history: 99.75% average across 2 days with data (1 without data).",
    );
  });
});
