import { describe, expect, it } from "vitest";
import {
  DEFAULT_STATUS_PAGE_THEME,
  DEFAULT_STATUS_PAGE_THEME_MODE,
  STATUS_PAGE_THEMES,
  STATUS_PAGE_THEME_IDS,
  STATUS_PAGE_THEME_MODES,
  getStatusPageTheme,
  isStatusPageTheme,
  isStatusPageThemeMode,
  normalizeStatusPageTheme,
  normalizeStatusPageThemeMode,
} from "./registry";

describe("status page theme registry", () => {
  it("exposes five unique themes with names and descriptions", () => {
    expect(STATUS_PAGE_THEMES).toHaveLength(5);
    expect(new Set(STATUS_PAGE_THEMES.map((t) => t.id)).size).toBe(5);
    expect(STATUS_PAGE_THEMES.map((t) => t.id)).toEqual([...STATUS_PAGE_THEME_IDS]);
    for (const theme of STATUS_PAGE_THEMES) {
      expect(theme.name.length).toBeGreaterThan(0);
      expect(theme.tagline.length).toBeGreaterThan(0);
      expect(theme.description.length).toBeGreaterThan(10);
    }
  });

  it("defaults to classic and system mode", () => {
    expect(DEFAULT_STATUS_PAGE_THEME).toBe("classic");
    expect(DEFAULT_STATUS_PAGE_THEME_MODE).toBe("system");
    expect(STATUS_PAGE_THEME_MODES).toEqual(["system", "light", "dark"]);
  });

  it("validates theme ids", () => {
    for (const id of STATUS_PAGE_THEME_IDS) expect(isStatusPageTheme(id)).toBe(true);
    expect(isStatusPageTheme("neon")).toBe(false);
    expect(isStatusPageTheme(null)).toBe(false);
    expect(isStatusPageTheme(42)).toBe(false);
  });

  it("validates modes", () => {
    for (const mode of STATUS_PAGE_THEME_MODES) expect(isStatusPageThemeMode(mode)).toBe(true);
    expect(isStatusPageThemeMode("auto")).toBe(false);
    expect(isStatusPageThemeMode(undefined)).toBe(false);
  });

  it("normalizes unknown values to safe defaults", () => {
    expect(normalizeStatusPageTheme("terminal")).toBe("terminal");
    expect(normalizeStatusPageTheme("nope")).toBe("classic");
    expect(normalizeStatusPageTheme(undefined)).toBe("classic");
    expect(normalizeStatusPageThemeMode("dark")).toBe("dark");
    expect(normalizeStatusPageThemeMode("nope")).toBe("system");
    expect(normalizeStatusPageThemeMode(null)).toBe("system");
  });

  it("looks up definitions with fallback", () => {
    expect(getStatusPageTheme("warm").name).toBe("Aurora");
    expect(getStatusPageTheme("missing").id).toBe("classic");
  });
});
