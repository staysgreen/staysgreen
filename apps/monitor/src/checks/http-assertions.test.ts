import { describe, expect, it, vi } from "vitest";
import type { HttpAssertion } from "@staysgreen/db";
import { evaluateHttpAssertions, type AssertionResponse } from "./http-assertions";

function response(
  body: string | Uint8Array = "",
  headers: Record<string, string> = {},
): AssertionResponse & { bodyBytes: ReturnType<typeof vi.fn> } {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  return {
    headers: new Headers(headers),
    bodyBytes: vi.fn(async () => bytes),
  };
}

async function run(assertions: HttpAssertion[], res: AssertionResponse) {
  return evaluateHttpAssertions(assertions, res);
}

describe("evaluateHttpAssertions — json_path", () => {
  const jsonBody = JSON.stringify({
    status: "ok",
    count: 42,
    active: true,
    nested: { items: [{ id: 1, name: "first" }, { id: 2, name: "second" }] },
    "weird key": { "a-b": "dash" },
  });

  it("passes equals for string/number/boolean and root", async () => {
    const res = response(jsonBody, { "content-type": "application/json" });
    expect(
      await run(
        [
          { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
          { type: "json_path", path: "$.count", operator: "equals", value: 42 },
          { type: "json_path", path: "$.active", operator: "equals", value: true },
          { type: "json_path", path: "$.nested.items[1].name", operator: "equals", value: "second" },
          { type: "json_path", path: "$['weird key'][\"a-b\"]", operator: "equals", value: "dash" },
          { type: "json_path", path: "$", operator: "exists" },
        ],
        res,
      ),
    ).toBeNull();
    expect(res.bodyBytes).toHaveBeenCalledTimes(1);
  });

  it("fails equals with expected/got preview and strict type equality", async () => {
    const res = response(jsonBody);
    const mismatch = await run(
      [{ type: "json_path", path: "$.status", operator: "equals", value: "down" }],
      res,
    );
    expect(mismatch).toBe('assertion 1 (json_path $.status): expected value "down", got "ok"');

    const typeMismatch = await run(
      [{ type: "json_path", path: "$.count", operator: "equals", value: "42" }],
      response(jsonBody),
    );
    expect(typeMismatch).toContain('expected value "42", got 42');
  });

  it("supports not_equals and contains (string and array)", async () => {
    const res = response(JSON.stringify({ text: "hello world", tags: ["a", 2, true], n: 1 }));
    expect(
      await run(
        [
          { type: "json_path", path: "$.text", operator: "not_equals", value: "bye" },
          { type: "json_path", path: "$.text", operator: "contains", value: "world" },
          { type: "json_path", path: "$.tags", operator: "contains", value: 2 },
          { type: "json_path", path: "$.tags", operator: "contains", value: "a" },
        ],
        res,
      ),
    ).toBeNull();

    expect(
      await run([{ type: "json_path", path: "$.n", operator: "not_equals", value: 1 }], response('{"n":1}')),
    ).toBe('assertion 1 (json_path $.n): expected value not to equal 1, got 1');
    expect(
      await run(
        [{ type: "json_path", path: "$.text", operator: "contains", value: "planet" }],
        response('{"text":"hello world"}'),
      ),
    ).toContain('expected value "hello world" to contain "planet"');
    expect(
      await run(
        [{ type: "json_path", path: "$.tags", operator: "contains", value: "z" }],
        response('{"tags":["a"]}'),
      ),
    ).toContain("to contain");
    expect(
      await run(
        [{ type: "json_path", path: "$.n", operator: "contains", value: "1" }],
        response('{"n":1}'),
      ),
    ).toContain("to contain");
  });

  it("supports exists/not_exists, including null values", async () => {
    const res = response('{"a":null,"b":0}');
    expect(
      await run(
        [
          { type: "json_path", path: "$.a", operator: "exists" },
          { type: "json_path", path: "$.b", operator: "exists" },
          { type: "json_path", path: "$.missing", operator: "not_exists" },
        ],
        res,
      ),
    ).toBeNull();

    expect(
      await run([{ type: "json_path", path: "$.missing", operator: "exists" }], response("{}")),
    ).toBe("assertion 1 (json_path $.missing): path not found");
    expect(
      await run([{ type: "json_path", path: "$.a", operator: "not_exists" }], response('{"a":1}')),
    ).toBe("assertion 1 (json_path $.a): path exists (value: 1)");
  });

  it("fails value operators when the path is missing", async () => {
    for (const operator of ["equals", "not_equals", "contains"] as const) {
      const reason = await run(
        [{ type: "json_path", path: "$.a.b", operator, value: "x" }],
        response('{"a":{}}'),
      );
      expect(reason, operator).toBe("assertion 1 (json_path $.a.b): path not found");
    }
    const indexed = await run(
      [{ type: "json_path", path: "$.a[2]", operator: "equals", value: 1 }],
      response('{"a":[1]}'),
    );
    expect(indexed).toBe("assertion 1 (json_path $.a[2]): path not found");
  });

  it("fails clearly on invalid JSON without parsing errors leaking", async () => {
    for (const body of ["not json", "", "<html></html>"]) {
      expect(
        await run([{ type: "json_path", path: "$.a", operator: "exists" }], response(body)),
      ).toBe("assertion 1 (json_path $.a): response body is not valid JSON");
    }
  });

  it("handles hand-edited invalid assertion shapes defensively", async () => {
    expect(
      await run([{ type: "json_path", path: "bad", operator: "exists" }], response("{}")),
    ).toBe('assertion 1 (json_path bad): invalid path: path must start with "$"');
    expect(
      await run(
        [{ type: "json_path", path: "$.a", operator: "equals" } as unknown as HttpAssertion],
        response('{"a":1}'),
      ),
    ).toBe("assertion 1 (json_path $.a): expected value is not configured");
    expect(
      await run(
        [{ type: "json_path", path: "$.a", operator: "bogus" } as unknown as HttpAssertion],
        response('{"a":1}'),
      ),
    ).toContain('unsupported operator "bogus"');
    expect(
      await run(
        [{ type: "json_path", path: 123, operator: "exists" } as unknown as HttpAssertion],
        response("{}"),
      ),
    ).toBe("assertion 1 (json_path ?): invalid path configuration");
  });
});

describe("evaluateHttpAssertions — header", () => {
  it("matches names case-insensitively and supports all operators", async () => {
    const res = response("", { "Content-Type": "application/json; charset=utf-8", "X-Empty": "" });
    expect(
      await run(
        [
          { type: "header", name: "content-type", operator: "contains", value: "json" },
          { type: "header", name: "CONTENT-TYPE", operator: "equals", value: "application/json; charset=utf-8" },
          { type: "header", name: "Content-Type", operator: "exists" },
          { type: "header", name: "X-Missing", operator: "not_exists" },
          { type: "header", name: "X-Empty", operator: "exists" },
        ],
        res,
      ),
    ).toBeNull();
    expect(res.bodyBytes).not.toHaveBeenCalled();
  });

  it("reports missing headers and mismatches", async () => {
    const res = response("", { "x-test": "abc" });
    expect(
      await run([{ type: "header", name: "X-Test", operator: "equals", value: "abcd" }], res),
    ).toBe('assertion 1 (header "X-Test"): expected "abcd", got "abc"');
    expect(
      await run([{ type: "header", name: "X-Test", operator: "contains", value: "z" }], res),
    ).toBe('assertion 1 (header "X-Test"): expected "abc" to contain "z"');
    expect(
      await run([{ type: "header", name: "X-Missing", operator: "exists" }], response("")),
    ).toBe('assertion 1 (header "X-Missing"): header "X-Missing" not found');
    expect(
      await run([{ type: "header", name: "X-Test", operator: "not_exists" }], res),
    ).toBe('assertion 1 (header "X-Test"): header "X-Test" is present (value "abc")');
    expect(
      await run([{ type: "header", name: "X-Empty", operator: "not_exists" }], response("", { "x-empty": "" })),
    ).toBe('assertion 1 (header "X-Empty"): header "X-Empty" is present');
    expect(
      await run([{ type: "header", name: "X-Test", operator: "equals", value: "abc" }], response("")),
    ).toBe('assertion 1 (header "X-Test"): header "X-Test" not found');
    expect(
      await run([{ type: "header", name: "X-Test", operator: "contains", value: "a" }], response("")),
    ).toBe('assertion 1 (header "X-Test"): header "X-Test" not found');
  });

  it("handles invalid defensive shapes", async () => {
    expect(
      await run([{ type: "header", name: "", operator: "exists" }], response("")),
    ).toBe('assertion 1 (header "?"): invalid header name configuration');
    expect(
      await run(
        [{ type: "header", name: "X", operator: "equals" } as unknown as HttpAssertion],
        response("", { x: "1" }),
      ),
    ).toBe('assertion 1 (header "X"): expected value is not configured');
    expect(
      await run(
        [{ type: "header", name: "X", operator: "bogus" } as unknown as HttpAssertion],
        response("", { x: "1" }),
      ),
    ).toContain('unsupported operator "bogus"');
  });
});

describe("evaluateHttpAssertions — body_regex", () => {
  it("matches and supports ignoreCase", async () => {
    const res = response("Status: OK");
    expect(await run([{ type: "body_regex", pattern: "^Status: OK$" }], res)).toBeNull();
    expect(
      await run([{ type: "body_regex", pattern: "status: ok", ignoreCase: true }], response("Status: OK")),
    ).toBeNull();
    expect(
      await run([{ type: "body_regex", pattern: "status: ok" }], response("Status: OK")),
    ).toBe("assertion 1 (body_regex /status: ok/): pattern /status: ok/ did not match response body");
    expect(
      await run([{ type: "body_regex", pattern: "ok", ignoreCase: true }], response("nope")),
    ).toBe("assertion 1 (body_regex /ok/i): pattern /ok/i did not match response body");
  });

  it("rejects invalid/unsafe patterns defensively and reports execution timeouts", async () => {
    expect(
      await run([{ type: "body_regex", pattern: "(" }], response("abc")),
    ).toContain("assertion 1 (body_regex /(/): invalid regular expression");
    expect(
      await run([{ type: "body_regex", pattern: "(a+)+" }], response("aaaa")),
    ).toBe("assertion 1 (body_regex /(a+)+/): nested quantifiers are not allowed (e.g. (a+)+)");
    expect(
      await run(
        [{ type: "body_regex", pattern: 123 } as unknown as HttpAssertion],
        response("abc"),
      ),
    ).toBe("assertion 1 (body_regex /123/): invalid pattern configuration");

    // Passes the static safety check but backtracks catastrophically; the vm
    // timeout bounds execution to ~100ms instead of hanging the worker.
    const slow = await run(
      [{ type: "body_regex", pattern: "a{1,1000}a{1,1000}a{1,1000}a{1,1000}b" }],
      response("a".repeat(3000)),
    );
    expect(slow).toBe("assertion 1 (body_regex /a{1,1000}a{1,1000}a{1,1000}a{1,1000}b/): regex evaluation timed out after 100 ms");
  });

  it("scans only the first 1 MiB of the body", async () => {
    const prefix = "a".repeat(1_048_576);
    const res = response(`${prefix}NEEDLE`);
    expect(
      await run([{ type: "body_regex", pattern: "NEEDLE" }], res),
    ).toContain("did not match response body");
    expect(
      await run([{ type: "body_regex", pattern: "^a+$" }], response(prefix)),
    ).toBeNull();
  });
});

describe("evaluateHttpAssertions — body_size", () => {
  it("checks min/max bounds and counts UTF-8 bytes", async () => {
    const res = response("héllo"); // 5 chars, 6 UTF-8 bytes
    expect(
      await run(
        [
          { type: "body_size", minBytes: 6, maxBytes: 6 },
          { type: "body_size", minBytes: 0 },
          { type: "body_size", maxBytes: 100 },
        ],
        res,
      ),
    ).toBeNull();

    expect(
      await run([{ type: "body_size", minBytes: 7 }], response("héllo")),
    ).toBe("assertion 1 (body_size): body size 6 bytes is below minimum 7 bytes");
    expect(
      await run([{ type: "body_size", maxBytes: 5 }], response("héllo")),
    ).toBe("assertion 1 (body_size): body size 6 bytes exceeds maximum 5 bytes");
    expect(
      await run([{ type: "body_size" }], response("x")),
    ).toBe("assertion 1 (body_size): body_size requires minBytes or maxBytes");
  });

  it("handles binary bodies by exact byte length", async () => {
    const res = response(new Uint8Array([0, 1, 2, 255]));
    expect(await run([{ type: "body_size", minBytes: 4, maxBytes: 4 }], res)).toBeNull();
  });
});

describe("evaluateHttpAssertions — ordering and robustness", () => {
  it("returns null for empty/null assertion lists without reading the body", async () => {
    const res = response("x");
    expect(await evaluateHttpAssertions(null, res)).toBeNull();
    expect(await evaluateHttpAssertions([], res)).toBeNull();
    expect(res.bodyBytes).not.toHaveBeenCalled();
  });

  it("reports the first failing assertion with its 1-based index and label", async () => {
    const res = response(JSON.stringify({ status: "ok" }), { "x-a": "1" });
    const reason = await run(
      [
        { type: "header", name: "x-a", operator: "equals", value: "1" },
        { type: "json_path", path: "$.status", operator: "equals", value: "ok" },
        { type: "body_regex", pattern: "nope" },
        { type: "body_size", maxBytes: 1 },
      ],
      res,
    );
    expect(reason).toContain("assertion 3 (body_regex /nope/)");
    expect(res.bodyBytes).toHaveBeenCalledTimes(1);
  });

  it("reads the body only once across JSON, regex and size assertions", async () => {
    const res = response('{"ok":true}');
    expect(
      await run(
        [
          { type: "json_path", path: "$.ok", operator: "equals", value: true },
          { type: "body_regex", pattern: "ok" },
          { type: "body_size", minBytes: 1 },
        ],
        res,
      ),
    ).toBeNull();
    expect(res.bodyBytes).toHaveBeenCalledTimes(1);
  });

  it("converts body read/unknown assertion errors into failure reasons", async () => {
    const res: AssertionResponse = {
      headers: new Headers(),
      bodyBytes: async () => {
        throw new Error("stream broke");
      },
    };
    expect(
      await run([{ type: "body_size", minBytes: 1 }], res),
    ).toBe("assertion 1 (body_size): stream broke");
    expect(
      await run([{ type: "nonsense" } as unknown as HttpAssertion], response("x")),
    ).toBe('assertion 1 (unknown type "nonsense"): unsupported assertion type "nonsense"');
    expect(
      await run([null as unknown as HttpAssertion], response("x")),
    ).toBe("assertion 1 (invalid assertion): invalid assertion");
  });

  it("truncates long previews in failure reasons", async () => {
    const long = "x".repeat(500);
    const reason = await run(
      [{ type: "json_path", path: "$", operator: "equals", value: "y" }],
      response(JSON.stringify(long)),
    );
    expect(reason!.length).toBeLessThan(260);
    expect(reason).toContain("…");
  });
});
