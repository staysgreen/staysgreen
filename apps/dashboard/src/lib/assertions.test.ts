import { describe, expect, it } from "vitest";
import {
  assertionsFromMonitor,
  assertionsToPayload,
  createEmptyAssertionRow,
  hasAssertionErrors,
  summarizeAssertion,
  validateAssertionRow,
  validateAssertionRows,
  assertionsSerializedSizeError,
  validateJsonPathSubset,
  validateRegexClient,
  type AssertionRow,
} from "./assertions";

describe("assertionsFromMonitor", () => {
  it("returns an empty list for null/undefined/malformed input", () => {
    expect(assertionsFromMonitor(null)).toEqual([]);
    expect(assertionsFromMonitor(undefined)).toEqual([]);
    expect(assertionsFromMonitor("nope")).toEqual([]);
    expect(assertionsFromMonitor([null, 42, { type: "unknown" }])).toEqual([]);
  });

  it("maps each assertion type to editable rows", () => {
    const rows = assertionsFromMonitor([
      { type: "json_path", path: "$.data.items[0].id", operator: "equals", value: 42 },
      { type: "json_path", path: "$.ok", operator: "exists" },
      { type: "header", name: "Content-Type", operator: "contains", value: "json" },
      { type: "body_regex", pattern: "ok", ignoreCase: true },
      { type: "body_size", minBytes: 10, maxBytes: 100 },
    ]);
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.id)).toEqual([
      "assertion-existing-0",
      "assertion-existing-1",
      "assertion-existing-2",
      "assertion-existing-3",
      "assertion-existing-4",
    ]);
    expect(rows[0]).toMatchObject({
      type: "json_path",
      path: "$.data.items[0].id",
      jsonOperator: "equals",
      jsonValueKind: "number",
      jsonValue: "42",
    });
    expect(rows[1]).toMatchObject({ type: "json_path", jsonOperator: "exists", jsonValueKind: "string" });
    expect(rows[2]).toMatchObject({
      type: "header",
      headerName: "Content-Type",
      headerOperator: "contains",
      headerValue: "json",
    });
    expect(rows[3]).toMatchObject({ type: "body_regex", regexPattern: "ok", regexIgnoreCase: true });
    expect(rows[4]).toMatchObject({ type: "body_size", minBytes: "10", maxBytes: "100" });
  });

  it("maps boolean/string json expected values and falls back on bad operators", () => {
    const rows = assertionsFromMonitor([
      { type: "json_path", path: "$.ok", operator: "equals", value: false },
      { type: "json_path", path: "$.name", operator: "bogus", value: "x" },
      { type: "header", name: "X-Test", operator: "bogus" },
    ]);
    expect(rows[0]).toMatchObject({ jsonValueKind: "boolean", jsonValue: "false" });
    expect(rows[1]).toMatchObject({ jsonOperator: "equals", jsonValueKind: "string", jsonValue: "x" });
    expect(rows[2]).toMatchObject({ headerOperator: "equals" });
  });
});

describe("assertionsToPayload", () => {
  it("returns null for an empty row list", () => {
    expect(assertionsToPayload([])).toBeNull();
  });

  it("builds type-specific payloads and drops irrelevant fields", () => {
    const rows: Record<string, AssertionRow> = {
      json: { ...createEmptyAssertionRow("json_path", "r1"), path: " $.a ", jsonOperator: "equals", jsonValueKind: "number", jsonValue: " 12 " },
      jsonExists: { ...createEmptyAssertionRow("json_path", "r2"), path: "$.b", jsonOperator: "exists", jsonValue: "ignored" },
      jsonBool: { ...createEmptyAssertionRow("json_path", "r3"), path: "$.flag", jsonOperator: "not_equals", jsonValueKind: "boolean", jsonValue: "false" },
      header: { ...createEmptyAssertionRow("header", "r4"), headerName: " X-Test ", headerOperator: "equals", headerValue: "yes" },
      headerExists: { ...createEmptyAssertionRow("header", "r5"), headerName: "Server", headerOperator: "exists", headerValue: "ignored" },
      regex: { ...createEmptyAssertionRow("body_regex", "r6"), regexPattern: "ok", regexIgnoreCase: true },
      sizeMin: { ...createEmptyAssertionRow("body_size", "r7"), minBytes: "5" },
      sizeMax: { ...createEmptyAssertionRow("body_size", "r8"), maxBytes: "50" },
      sizeBoth: { ...createEmptyAssertionRow("body_size", "r9"), minBytes: "1", maxBytes: "2" },
    };
    expect(assertionsToPayload(Object.values(rows))).toEqual([
      { type: "json_path", path: "$.a", operator: "equals", value: 12 },
      { type: "json_path", path: "$.b", operator: "exists" },
      { type: "json_path", path: "$.flag", operator: "not_equals", value: false },
      { type: "header", name: "X-Test", operator: "equals", value: "yes" },
      { type: "header", name: "Server", operator: "exists" },
      { type: "body_regex", pattern: "ok", ignoreCase: true },
      { type: "body_size", minBytes: 5 },
      { type: "body_size", maxBytes: 50 },
      { type: "body_size", minBytes: 1, maxBytes: 2 },
    ]);
  });
});

describe("validateJsonPathSubset", () => {
  it.each(["$", "$.a", "$.a.b[0].c", "$['a-b'][\"c d\"]", "$[0]", "$.items[10]['x']"])(
    "accepts %s",
    (path) => {
      expect(validateJsonPathSubset(path)).toBeNull();
    },
  );

  it.each([
    ["", "required"],
    ["a.b", 'start with "$"'],
    ["$.", 'end with "."'],
    ["$..a", 'Invalid key after "."'],
    ["$.a[", 'Unterminated "["'],
    ["$.a[-1]", "Invalid bracket selector"],
    ["$.a['x]", "Unterminated bracket key"],
    ["$.a[0", 'Expected "]"'],
    ["$.a[1234567]", "Array index too large"],
    ["$.a b", 'Unexpected character " "'],
  ])("rejects %j", (path, message) => {
    expect(validateJsonPathSubset(path)).toContain(message);
  });

  it("bounds path length and segment count", () => {
    expect(validateJsonPathSubset(`$.${"a".repeat(260)}`)).toContain("too long");
    const deep = `$${".a".repeat(17)}`;
    expect(validateJsonPathSubset(deep)).toContain("too many segments");
  });
});

describe("validateRegexClient", () => {
  it("accepts normal patterns", () => {
    expect(validateRegexClient("\\d+\\s*ok", true)).toBeNull();
    expect(validateRegexClient("(foo|bar)", false)).toBeNull();
    expect(validateRegexClient("ok{1,3}", false)).toBeNull();
  });

  it("rejects invalid syntax, empty and overlong patterns", () => {
    expect(validateRegexClient("", false)).toBe("Pattern is required");
    expect(validateRegexClient("a".repeat(513), false)).toContain("too long");
    expect(validateRegexClient("(", false)).toContain("Invalid regular expression");
  });

  it("rejects unsafe constructs", () => {
    expect(validateRegexClient("(a+)+", false)).toContain("Nested quantifiers");
    expect(validateRegexClient("(a|b)+", false)).toContain("Quantified alternation");
    expect(validateRegexClient("(a)\\1", false)).toContain("Backreferences");
    expect(validateRegexClient("(?=a)b", false)).toContain("Lookarounds");
    expect(validateRegexClient("a{5000}", false)).toContain("Repetition count");
  });
});

describe("validateAssertionRow", () => {
  it("validates json_path rows", () => {
    expect(validateAssertionRow(createEmptyAssertionRow("json_path"))).toMatchObject({
      path: "Path is required",
    });
    const row = {
      ...createEmptyAssertionRow("json_path"),
      path: "$.value",
      jsonOperator: "equals" as const,
      jsonValueKind: "number" as const,
      jsonValue: "abc",
    };
    expect(validateAssertionRow(row)).toEqual({ value: "Enter a valid number" });
    expect(validateAssertionRow({ ...row, jsonValue: "12", jsonOperator: "exists" })).toEqual({});
  });

  it("validates header rows", () => {
    const row = createEmptyAssertionRow("header");
    expect(validateAssertionRow(row)).toMatchObject({ headerName: "Header name is required" });
    expect(validateAssertionRow({ ...row, headerName: "bad header" })).toMatchObject({
      headerName: "Header name must be a valid HTTP token (no spaces or colons)",
    });
    expect(validateAssertionRow({ ...row, headerName: "X-Custom", headerOperator: "exists" })).toEqual({});
    expect(
      validateAssertionRow({ ...row, headerName: "X-Custom", headerValue: "v".repeat(513) }),
    ).toMatchObject({ headerValue: "Header value is too long (max 512 chars)" });
  });

  it("validates regex rows", () => {
    expect(validateAssertionRow(createEmptyAssertionRow("body_regex"))).toMatchObject({
      pattern: "Pattern is required",
    });
    expect(
      validateAssertionRow({ ...createEmptyAssertionRow("body_regex"), regexPattern: "(a+)+" }),
    ).toMatchObject({ pattern: "Nested quantifiers are not allowed (e.g. (a+)+)" });
  });

  it("validates body_size bounds", () => {
    const empty = createEmptyAssertionRow("body_size");
    expect(validateAssertionRow(empty)).toMatchObject({ minBytes: "Enter a minimum or maximum body size" });
    expect(validateAssertionRow({ ...empty, minBytes: "abc" })).toMatchObject({
      minBytes: "Minimum must be a whole number of bytes",
    });
    expect(validateAssertionRow({ ...empty, minBytes: "-1" })).toMatchObject({
      minBytes: "Minimum must be a whole number of bytes",
    });
    expect(validateAssertionRow({ ...empty, minBytes: "1000000001" })).toMatchObject({
      minBytes: "Minimum must be at most 1000000000 bytes",
    });
    expect(validateAssertionRow({ ...empty, minBytes: "100", maxBytes: "10" })).toMatchObject({
      maxBytes: "Maximum must be greater than or equal to minimum",
    });
    expect(validateAssertionRow({ ...empty, minBytes: "0", maxBytes: "10" })).toEqual({});
    expect(validateAssertionRow({ ...empty, maxBytes: "10" })).toEqual({});
  });

  it("aggregates only invalid rows", () => {
    const good = { ...createEmptyAssertionRow("header", "good"), headerName: "X-Ok", headerOperator: "exists" as const };
    const bad = createEmptyAssertionRow("body_size", "bad");
    const errors = validateAssertionRows([good, bad]);
    expect(Object.keys(errors)).toEqual(["bad"]);
    expect(hasAssertionErrors(errors)).toBe(true);
    expect(hasAssertionErrors(validateAssertionRows([good]))).toBe(false);
  });
});

describe("assertionsSerializedSizeError", () => {
  it("returns null for small/empty payloads", () => {
    expect(assertionsSerializedSizeError([])).toBeNull();
    const row = { ...createEmptyAssertionRow("header"), headerName: "X", headerOperator: "exists" as const };
    expect(assertionsSerializedSizeError([row])).toBeNull();
  });

  it("flags payloads over the 8192-char serialized cap", () => {
    const value = "x".repeat(512);
    const key = "a".repeat(250);
    const rows = Array.from({ length: 10 }, (_, i) => ({
      ...createEmptyAssertionRow("json_path", `r${i}`),
      path: `$.${key}`,
      jsonOperator: "equals" as const,
      jsonValueKind: "string" as const,
      jsonValue: value,
    }));
    expect(assertionsSerializedSizeError(rows)).toContain("too large");
  });
});

describe("summarizeAssertion", () => {
  it("formats every assertion type", () => {
    expect(summarizeAssertion({ type: "json_path", path: "$.status", operator: "equals", value: "ok" })).toBe(
      '$.status = "ok"',
    );
    expect(summarizeAssertion({ type: "json_path", path: "$.ok", operator: "exists" })).toBe("$.ok exists");
    expect(summarizeAssertion({ type: "header", name: "Content-Type", operator: "contains", value: "json" })).toBe(
      'Content-Type contains "json"',
    );
    expect(summarizeAssertion({ type: "body_regex", pattern: "ok", ignoreCase: true })).toBe("/ok/i");
    expect(summarizeAssertion({ type: "body_size", minBytes: 1, maxBytes: 2 })).toBe("1–2 bytes");
    expect(summarizeAssertion({ type: "body_size", minBytes: 1 })).toBe("≥ 1 bytes");
    expect(summarizeAssertion({ type: "body_size", maxBytes: 2 })).toBe("≤ 2 bytes");
    expect(summarizeAssertion({ type: "body_size" })).toBe("size");
  });
});
