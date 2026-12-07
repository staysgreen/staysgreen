import { describe, expect, it } from "vitest";
import { DEFAULT_EXPECTED_STATUS, parseExpectedStatus } from "./http-status";

describe("parseExpectedStatus", () => {
  describe("default spec", () => {
    it('null/undefined/empty = "2xx" (success 200–299, ≥400 down)', () => {
      for (const raw of [null, undefined, "", "   "]) {
        const r = parseExpectedStatus(raw);
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        expect(r.matcher.spec).toBe("2xx");
        expect(r.matcher.matches(200)).toBe(true);
        expect(r.matcher.matches(299)).toBe(true);
        expect(r.matcher.matches(200)).toBe(true);
        expect(r.matcher.matches(300)).toBe(false);
        expect(r.matcher.matches(400)).toBe(false);
        expect(r.matcher.matches(500)).toBe(false);
      }
    });

    it('exposes the default spec as a constant', () => {
      expect(DEFAULT_EXPECTED_STATUS).toBe("2xx");
    });
  });

  describe("single codes", () => {
    it("matches exactly one status", () => {
      const r = parseExpectedStatus("404");
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.matcher.matches(404)).toBe(true);
      expect(r.matcher.matches(405)).toBe(false);
      expect(r.matcher.matches(200)).toBe(false);
    });
  });

  describe("class wildcards", () => {
    it("matches the whole class (case-insensitive)", () => {
      const r = parseExpectedStatus("5XX");
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.matcher.matches(500)).toBe(true);
      expect(r.matcher.matches(599)).toBe(true);
      expect(r.matcher.matches(499)).toBe(false);
    });
  });

  describe("explicit ranges", () => {
    it("matches inclusively", () => {
      const r = parseExpectedStatus("200-299");
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.matcher.matches(200)).toBe(true);
      expect(r.matcher.matches(299)).toBe(true);
      expect(r.matcher.matches(199)).toBe(false);
      expect(r.matcher.matches(300)).toBe(false);
    });

    it("rejects a reversed range", () => {
      expect(parseExpectedStatus("300-299").ok).toBe(false);
    });
  });

  describe("comma-separated mixes", () => {
    it("matches when ANY token matches", () => {
      const r = parseExpectedStatus("200-299,4xx");
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.matcher.matches(299)).toBe(true);
      expect(r.matcher.matches(404)).toBe(true);
      expect(r.matcher.matches(500)).toBe(false);
    });

    it("accepts single codes mixed with classes", () => {
      const r = parseExpectedStatus("204,301");
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.matcher.matches(204)).toBe(true);
      expect(r.matcher.matches(301)).toBe(true);
      expect(r.matcher.matches(200)).toBe(false);
    });

    it("tolerates whitespace around tokens", () => {
      const r = parseExpectedStatus(" 2xx , 404 ");
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.matcher.matches(404)).toBe(true);
      expect(r.matcher.spec).toBe("2xx,404");
    });
  });

  describe("invalid specs", () => {
    it.each([
      "300-299", // reversed range
      "2xx-3xx", // range with class tokens
      "2xx-299", // range with class start
      "abc",
      "1000",
      "999", // outside 100–599
      "0xx",
      "6xx",
      "200-", // dangling range
      "1", // not a 3-digit code
      ",2xx", // empty leading token
      "2xx,", // empty trailing token
    ])("rejects %s", (spec) => {
      expect(parseExpectedStatus(spec).ok).toBe(false);
    });

    it("gives a descriptive error", () => {
      const r = parseExpectedStatus("abc");
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toContain('invalid expected status token "abc"');
    });
  });
});
