import { describe, expect, it } from "vitest";
import {
  HTTP_ASSERTION_LIMITS,
  parseJsonPath,
  resolveJsonPath,
  validateHttpRegexPattern,
} from "./http-assertions";

describe("parseJsonPath", () => {
  it("parses the documented subset", () => {
    expect(parseJsonPath("$")).toEqual({ ok: true, segments: [] });
    expect(parseJsonPath("$.a.b[0].c")).toEqual({
      ok: true,
      segments: [
        { kind: "key", key: "a" },
        { kind: "key", key: "b" },
        { kind: "index", index: 0 },
        { kind: "key", key: "c" },
      ],
    });
    expect(parseJsonPath("$['a-b'][\"c d\"][1]")).toEqual({
      ok: true,
      segments: [
        { kind: "key", key: "a-b" },
        { kind: "key", key: "c d" },
        { kind: "index", index: 1 },
      ],
    });
    expect(parseJsonPath("$['it\\'s'][\"a\\\\b\"][\"a\\/b\"]")).toEqual({
      ok: true,
      segments: [
        { kind: "key", key: "it's" },
        { kind: "key", key: "a\\b" },
        { kind: "key", key: "a/b" },
      ],
    });
    expect(parseJsonPath("$._a1.$b")).toEqual({
      ok: true,
      segments: [
        { kind: "key", key: "_a1" },
        { kind: "key", key: "$b" },
      ],
    });
    expect(parseJsonPath("$[000123]")).toEqual({ ok: true, segments: [{ kind: "index", index: 123 }] });
    expect(parseJsonPath("$['']")).toEqual({ ok: true, segments: [{ kind: "key", key: "" }] });
  });

  it("rejects malformed paths with descriptive errors", () => {
    expect(parseJsonPath("")).toMatchObject({ ok: false, error: "path is required" });
    expect(parseJsonPath("a.b")).toMatchObject({ ok: false, error: 'path must start with "$"' });
    expect(parseJsonPath("$.")).toMatchObject({ ok: false, error: 'path cannot end with "."' });
    expect(parseJsonPath("$..a")).toMatchObject({ ok: false, error: 'invalid key after "." at position 2' });
    expect(parseJsonPath("$.1a")).toMatchObject({ ok: false });
    expect(parseJsonPath("$[")).toMatchObject({ ok: false, error: 'unterminated "["' });
    expect(parseJsonPath("$['a")).toMatchObject({ ok: false, error: "unterminated bracket key" });
    expect(parseJsonPath("$['a'")).toMatchObject({ ok: false, error: 'expected "]" after bracket key' });
    expect(parseJsonPath("$['a'x]")).toMatchObject({ ok: false, error: 'expected "]" after bracket key' });
    expect(parseJsonPath("$['a\\n']")).toMatchObject({ ok: false });
    expect(parseJsonPath("$['a")).toMatchObject({ ok: false });
    expect(parseJsonPath("$['a\\q']")).toMatchObject({ ok: false, error: 'unsupported escape "\\q" in bracket key' });
    expect(parseJsonPath("$[x]")).toMatchObject({ ok: false });
    expect(parseJsonPath("$[0")).toMatchObject({ ok: false, error: 'expected "]" after array index' });
    expect(parseJsonPath("$[1234567]")).toMatchObject({ ok: false, error: "array index too large" });
    expect(parseJsonPath("$.a b")).toMatchObject({
      ok: false,
      error: expect.stringContaining('unexpected character " " at position 3'),
    });
    expect(parseJsonPath("$.a\n")).toMatchObject({ ok: false });
  });

  it("bounds path length and segment count", () => {
    const long = `$.${"a".repeat(HTTP_ASSERTION_LIMITS.jsonPathMaxLength)}`;
    expect(parseJsonPath(long)).toMatchObject({ ok: false, error: /too long/ });
    const deep = `$${".a".repeat(HTTP_ASSERTION_LIMITS.jsonPathMaxSegments + 1)}`;
    expect(parseJsonPath(deep)).toMatchObject({ ok: false, error: /too many segments/ });
    const max = `$${".a".repeat(HTTP_ASSERTION_LIMITS.jsonPathMaxSegments)}`;
    expect(parseJsonPath(max).ok).toBe(true);
  });
});

describe("resolveJsonPath", () => {
  const parsed = parseJsonPath("$.data.items[1]['name']");
  const root = { data: { items: [{ name: "first" }, { name: "second" }] } };

  it("resolves existing values (including null and root)", () => {
    if (!parsed.ok) throw new Error("unexpected parse failure");
    expect(resolveJsonPath(root, parsed.segments)).toEqual({ found: true, value: "second" });
    const nullPath = parseJsonPath("$.n");
    if (!nullPath.ok) throw new Error("unexpected parse failure");
    expect(resolveJsonPath({ n: null }, nullPath.segments)).toEqual({ found: true, value: null });
    expect(resolveJsonPath(root, [])).toEqual({ found: true, value: root });
  });

  it("reports missing keys, out-of-range/non-array indexes and prototype keys as missing", () => {
    if (!parsed.ok) throw new Error("unexpected parse failure");
    expect(resolveJsonPath({ data: { items: [] } }, parsed.segments)).toEqual({ found: false, value: undefined });
    expect(resolveJsonPath({ data: { items: "nope" } }, parsed.segments)).toEqual({ found: false, value: undefined });
    const toStringPath = parseJsonPath("$.toString");
    if (!toStringPath.ok) throw new Error("unexpected parse failure");
    expect(resolveJsonPath({}, toStringPath.segments)).toEqual({ found: false, value: undefined });
    const protoPath = parseJsonPath("$.__proto__");
    if (!protoPath.ok) throw new Error("unexpected parse failure");
    expect(resolveJsonPath({}, protoPath.segments).found).toBe(false);
    const keyOnArray = parseJsonPath("$['0']");
    if (!keyOnArray.ok) throw new Error("unexpected parse failure");
    expect(resolveJsonPath(["a"], keyOnArray.segments).found).toBe(false);
    const prim = parseJsonPath("$.a");
    if (!prim.ok) throw new Error("unexpected parse failure");
    expect(resolveJsonPath(null, prim.segments).found).toBe(false);
    expect(resolveJsonPath("string", prim.segments).found).toBe(false);
  });
});

describe("validateHttpRegexPattern", () => {
  it("accepts simple and moderately complex patterns", () => {
    expect(validateHttpRegexPattern("^ok$")).toEqual({ ok: true });
    expect(validateHttpRegexPattern("\\d+\\s*(ms|s)", true)).toEqual({ ok: true });
    expect(validateHttpRegexPattern("(?:foo|bar)")).toEqual({ ok: true });
    expect(validateHttpRegexPattern("(?<name>foo)+")).toEqual({ ok: true });
    expect(validateHttpRegexPattern("\\p{Letter}+", false)).toEqual({ ok: true });
    expect(validateHttpRegexPattern("a{1,1000}")).toEqual({ ok: true });
    expect(validateHttpRegexPattern("a{5}")).toEqual({ ok: true });
    expect(validateHttpRegexPattern("a{5,}")).toEqual({ ok: true });
    expect(validateHttpRegexPattern("[a-z]+")).toEqual({ ok: true });
    expect(validateHttpRegexPattern("a\\{b")).toEqual({ ok: true });
    expect(validateHttpRegexPattern("a\\").ok).toBe(false); // invalid syntax (trailing escape)
  });

  it("rejects empty, overlong and syntactically invalid patterns", () => {
    expect(validateHttpRegexPattern("")).toMatchObject({ ok: false, error: "pattern is required" });
    expect(validateHttpRegexPattern("a".repeat(HTTP_ASSERTION_LIMITS.regexPatternMaxLength + 1))).toMatchObject({
      ok: false,
      error: /too long/,
    });
    expect(validateHttpRegexPattern("(")).toMatchObject({ ok: false, error: /invalid regular expression/ });
  });

  it("rejects catastrophic-backtracking constructs", () => {
    expect(validateHttpRegexPattern("(a+)+")).toMatchObject({ ok: false, error: /nested quantifiers/ });
    expect(validateHttpRegexPattern("((a+))+")).toMatchObject({ ok: false, error: /nested quantifiers/ });
    expect(validateHttpRegexPattern("(a*)*")).toMatchObject({ ok: false, error: /nested quantifiers/ });
    expect(validateHttpRegexPattern("(a|b)+")).toMatchObject({ ok: false, error: /quantified alternation/ });
    expect(validateHttpRegexPattern("(a)\\1")).toMatchObject({ ok: false, error: /backreferences/ });
    expect(validateHttpRegexPattern("(?<x>a)\\k<x>")).toMatchObject({ ok: false, error: /backreferences/ });
    expect(validateHttpRegexPattern("(?=a)b")).toMatchObject({ ok: false, error: /lookarounds/ });
    expect(validateHttpRegexPattern("(?!a)b")).toMatchObject({ ok: false, error: /lookarounds/ });
    expect(validateHttpRegexPattern("(?<=a)b")).toMatchObject({ ok: false, error: /lookarounds/ });
    expect(validateHttpRegexPattern("(?<!a)b")).toMatchObject({ ok: false, error: /lookarounds/ });
    expect(validateHttpRegexPattern("a{1001}")).toMatchObject({ ok: false, error: /repetition count/ });
    expect(validateHttpRegexPattern("a{1,10000}")).toMatchObject({ ok: false, error: /repetition count/ });
  });
});
