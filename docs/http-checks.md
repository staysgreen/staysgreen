# HTTP checks

HTTP(S) monitors run a request and evaluate response assertions in this order:

1. **Status assertion** — `httpExpectedStatus` (default `2xx`).
2. **Keyword assertion** — legacy `keyword` / `invertKeyword` (case-sensitive).
3. **Structured response assertions** — `httpAssertions` evaluated in order.

Redirects are always followed (`redirect: "follow"`). **Status, keyword and
structured assertions apply to the final response only** — intermediate 3xx
hops are never asserted.

The first failure fails the check. Its human-readable reason is stored on the
failed check row (`checks.message`) and shown in the dashboard's recent-checks
list and incident details, e.g.:

```
assertion 2 (json_path $.status): expected value "ok", got "down"
```

## Request options

All fields are http-only and optional:

| Field | Description |
|---|---|
| `httpMethod` | `GET` (default), `POST`, `PUT`, `PATCH`, `HEAD`, `OPTIONS`, `DELETE` |
| `httpHeaders` | Request headers, name→value object. Max 15 headers; name ≤ 64 chars (HTTP token), value ≤ 512 chars |
| `httpBody` | Request body, ≤ 8192 chars. Forbidden for `GET`/`HEAD`. If no `Content-Type` header is set, JSON-looking bodies default to `application/json`, otherwise `text/plain; charset=utf-8` |
| `httpExpectedStatus` | Comma-separated codes (`200`), classes (`2xx`), inclusive ranges (`200-299`) or a mix (`204,301,4xx`). Default `2xx` |
| `keyword` / `invertKeyword` | Case-sensitive body substring assertion. Requires a text-like response content type. Existing monitors keep working unchanged |
| `httpAssertions` | Structured response assertions (below). Max 10 entries; serialized array ≤ 8192 chars |

## Structured response assertions (`httpAssertions`)

`monitors.http_assertions` is a nullable `jsonb` array of discriminated-union
objects keyed by `type`. The API validates every create, update and import with
the shared limits in `packages/db/src/http-assertions.ts`.

### `json_path`

```json
{ "type": "json_path", "path": "$.data.items[0].status", "operator": "equals", "value": "ok" }
```

- **Path subset:** `$` root, dot keys (`$.a.b`), array indexes (`[0]`), and
  quoted bracket keys (`['a-b']` / `["a b"]`, with `\\`, `\'`, `\"`, `\/`
  escapes). No wildcards, filters, recursive descent or negative indexes.
  Bounded to 256 chars / 16 segments, evaluated by a small safe parser on
  `JSON.parse` output (no `eval`, own-property lookups only).
- **Operators:** `equals`, `not_equals`, `contains`, `exists`, `not_exists`.
- **Expected value:** string (≤ 512 chars), finite number, or boolean. Required
  for `equals` / `not_equals` / `contains`; not allowed for `exists` /
  `not_exists`.
- **Semantics:** equality is strict (types must match). `contains` checks a
  substring when the value is a string, or an element when it is an array.
  `exists` is true for JSON `null`; value operators fail when the path is
  missing. Invalid JSON fails with `response body is not valid JSON`.

### `header`

```json
{ "type": "header", "name": "Content-Type", "operator": "contains", "value": "json" }
```

- **Name:** case-insensitive HTTP token, ≤ 64 chars.
- **Operators:** `equals`, `contains`, `exists`, `not_exists`.
- **Value:** string ≤ 512 chars; required for `equals` / `contains`, not
  allowed for `exists` / `not_exists`. Comparisons are case-sensitive.
- Header-only assertions never read the response body.

### `body_regex`

```json
{ "type": "body_regex", "pattern": "\"status\"\\s*:\\s*\"ok\"", "ignoreCase": true }
```

- **Pattern:** valid JavaScript regex, ≤ 512 chars. `ignoreCase` is optional
  (default `false`; adds the `i` flag). Invalid syntax is rejected at API
  validation.
- **Safety limits:** to avoid catastrophic backtracking the pattern is
  statically rejected when it contains backreferences (`\1`, `\k<name>`),
  lookarounds (`(?=`, `(?!`, `(?<=`, `(?<!`), nested quantifiers
  (`(a+)+`), quantified alternation groups (`(a|b)+`) or repetition counts
  over 1000. At runtime the worker re-checks these rules and evaluates the
  pattern in an isolated `vm` context with a **100 ms timeout**. Only the
  first **1 MiB** of the response body is scanned. A timeout or invalid pattern
  fails the check safely with a descriptive reason instead of blocking the
  worker.

### `body_size`

```json
{ "type": "body_size", "minBytes": 100, "maxBytes": 50000 }
```

- **Bounds:** non-negative integers up to 1,000,000,000. At least one of
  `minBytes` / `maxBytes` is required and `minBytes <= maxBytes`.
- Measured on the exact response body byte length (UTF-8 bytes; works for
  binary responses too).

## Example

```json
{
  "name": "Health endpoint",
  "type": "http",
  "target": "https://api.example.com/health",
  "httpMethod": "GET",
  "httpExpectedStatus": "200",
  "keyword": "\"status\"",
  "httpAssertions": [
    { "type": "json_path", "path": "$.status", "operator": "equals", "value": "ok" },
    { "type": "json_path", "path": "$.dependencies[0].ready", "operator": "equals", "value": true },
    { "type": "header", "name": "Content-Type", "operator": "contains", "value": "application/json" },
    { "type": "body_regex", "pattern": "\"version\"\\s*:\\s*\"\\d+\\.\\d+\"", "ignoreCase": false },
    { "type": "body_size", "minBytes": 50, "maxBytes": 10000 }
  ]
}
```

`httpAssertions` round-trips through monitor export/import (format v1) and
workspace configuration export/import (format v1), and is available through
the MCP monitor tools (`monitors_create`, `monitors_update`, `monitors_import`)
with the same validation rules. See the MCP resource
`staysgreen://docs/monitor-types` for the agent-facing summary.
