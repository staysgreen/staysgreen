import { describe, expect, it } from "vitest";
import { DEFAULT_DB_POOL_MAX, parseDbPoolMax } from "./config";

describe("parseDbPoolMax", () => {
  it("defaults when unset or blank", () => {
    expect(parseDbPoolMax(undefined)).toBe(DEFAULT_DB_POOL_MAX);
    expect(parseDbPoolMax("")).toBe(DEFAULT_DB_POOL_MAX);
    expect(parseDbPoolMax("   ")).toBe(DEFAULT_DB_POOL_MAX);
    expect(parseDbPoolMax(undefined, 4)).toBe(4);
  });

  it("accepts integer values in range", () => {
    expect(parseDbPoolMax("1")).toBe(1);
    expect(parseDbPoolMax("25")).toBe(25);
    expect(parseDbPoolMax("100")).toBe(100);
  });

  it("rejects invalid values", () => {
    for (const raw of ["0", "-1", "1.5", "nope", "101", "10abc"]) {
      expect(() => parseDbPoolMax(raw)).toThrow(/Invalid DB_POOL_MAX/);
    }
  });
});
