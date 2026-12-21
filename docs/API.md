# StaysGreen REST API

StaysGreen exposes a JSON REST API for monitoring, incidents, maintenance,
notification channels, status pages and the public status-page endpoints. The
same process also serves public heartbeat (`push`) endpoints that require no
authentication.

- **OpenAPI 3.1 document:** served publicly at `GET /openapi.json` (mirrored at
  `GET /v1/openapi.json`). The source lives in [`docs/openapi.json`](./openapi.json).
- **Base URL:** your API deployment, e.g. `http://localhost:3000` in development
  or `https://api.example.com` behind a reverse proxy (see
  [self-hosting.md](./self-hosting.md)).
- **Content type:** JSON request/response bodies use `application/json`.

## Authentication

Authenticated routes under `/v1/*` accept an `Authorization: Bearer <credential>`
header. There are two bearer credential types:

| Credential | Format | Intended use |
|---|---|---|
| **Personal access token (PAT)** | `sg_pat_…` | Scripts, CI jobs, integrations. Scoped and optionally workspace-pinned/expiring. |
| **Session JWT** | JWT from `POST /v1/auth/login` | Interactive/account-level API use, or the dashboard's proxy. Valid for 7 days; tied to a revocable session. |

The dashboard itself keeps the session in the httpOnly `mos_session` cookie
(SameSite=Lax) and its Next.js route handlers proxy requests to the API with a
session JWT. The API never authenticates from cookies, so bearer-token calls
(including PATs) are **not cookie-based and not subject to CSRF**.

Public endpoints need no credentials:

- `GET /health`, `GET /ready`, `GET /openapi.json`, `GET /v1/openapi.json`
- `GET /v1/features`
- `POST /v1/auth/register`, `POST /v1/auth/login`, `POST /v1/auth/2fa/verify`,
  password-reset / e-mail-verification endpoints, GitHub OAuth
  status/start/callback
- everything under `/v1/public/*` (status pages, feeds, badges, domains,
  subscriptions)
- `GET|POST /v1/push/:token` (the push token in the URL is the secret)

**Credential-management endpoints are session-only.** A PAT cannot change the
password, manage login sessions, enroll or disable 2FA, resend verification
e-mail, create/list/revoke REST API tokens, or manage MCP tokens/OAuth
connections; those return `403 { "error": "session_required" }`. This prevents
a leaked or narrowly-scoped token from minting a broader one.
(`GET /v1/api-tokens/meta` only exposes the public scope catalog and accepts a
PAT with `account:read`.)

## Quickstart

### 1. Get a session JWT (or create a PAT in the dashboard)

Create an account first if needed:

```bash
curl -sS -X POST http://localhost:3000/v1/auth/register \
  -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"a-strong-password","name":"Ada"}'
```

Log in to receive a 7-day session JWT:

```bash
export SG_JWT="$(curl -sS -X POST http://localhost:3000/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"a-strong-password"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).token')"
```

### 2. Create a scoped API token

You can also do this in **Settings → API tokens** in the dashboard. The
plaintext token is returned **only once**:

```bash
curl -sS -X POST http://localhost:3000/v1/api-tokens \
  -H "Authorization: Bearer $SG_JWT" \
  -H 'content-type: application/json' \
  -d '{
    "name": "CI deploy",
    "workspaceId": "66666666-6666-6666-6666-666666666666",
    "preset": "operator",
    "expiresInDays": 90
  }'
```

Response (`201`, `Cache-Control: no-store`):

```json
{
  "token": "sg_pat_…shown-once…",
  "item": {
    "id": "…",
    "name": "CI deploy",
    "tokenPrefix": "sg_pat_ab12cd34",
    "workspaceId": "66666666-6666-6666-6666-666666666666",
    "scopes": ["account:read", "account:write", "monitors:read", "…"],
    "expiresAt": "2027-03-21T00:00:00.000Z",
    "lastUsedAt": null,
    "revokedAt": null,
    "createdAt": "2026-12-21T00:00:00.000Z",
    "active": true
  }
}
```

Request fields:

- `name` (required) — 1–100 chars.
- `workspaceId` — workspace UUID to pin the token; omit or `null` for all
  workspaces the user belongs to.
- `scopes` **or** `preset` — explicit scope list or a preset id
  (`read_only`, `operator`, `admin`, `full`).
- `expiresInDays` — integer 1–3650; omit for the default 90 days; `null` for a
  non-expiring token.

List and revoke your tokens:

```bash
curl -sS http://localhost:3000/v1/api-tokens -H "Authorization: Bearer $SG_JWT"
curl -sS -X DELETE http://localhost:3000/v1/api-tokens/<token-id> \
  -H "Authorization: Bearer $SG_JWT"
```

The token catalog (scopes + presets) is available at
`GET /v1/api-tokens/meta`. Creation/revocation are recorded in the workspace
audit log as `api_token.created` / `api_token.revoked` with the name, prefix,
scopes and workspace — **never the token value or hash**.

### 3. Call the API with the PAT

```bash
export SG_TOKEN='sg_pat_…'
export SG_WS='66666666-6666-6666-6666-666666666666'

curl -sS http://localhost:3000/v1/monitors \
  -H "Authorization: Bearer $SG_TOKEN" \
  -H "x-workspace-id: $SG_WS"
```

List your workspaces (and roles) with the session JWT or a PAT with
`workspace:read`:

```bash
curl -sS http://localhost:3000/v1/workspaces \
  -H "Authorization: Bearer $SG_JWT"
```

Create a monitor:

```bash
curl -sS -X POST http://localhost:3000/v1/monitors \
  -H "Authorization: Bearer $SG_TOKEN" \
  -H "x-workspace-id: $SG_WS" \
  -H 'content-type: application/json' \
  -d '{
    "name": "Marketing site",
    "type": "http",
    "target": "https://example.com/health",
    "intervalSeconds": 60,
    "httpExpectedStatus": "200-299",
    "keyword": "ok",
    "httpAssertions": [
      { "type": "json_path", "path": "$.status", "operator": "equals", "value": "ok" }
    ]
  }'
```

HTTP monitors also accept `httpAssertions` (JSON path, response header, body regex, body size). See [http-checks.md](http-checks.md) for operators, path subset and safety limits.

Other common calls:

```bash
# Recent checks / uptime for a monitor
curl -sS "http://localhost:3000/v1/monitors/<monitor-id>/checks?window=24h&limit=50" \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS"
curl -sS "http://localhost:3000/v1/monitors/<monitor-id>/uptime?window=7d" \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS"

# Acknowledge an incident and append a timeline update
curl -sS -X POST \
  "http://localhost:3000/v1/monitors/<monitor-id>/incidents/<incident-id>/acknowledge" \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS"
curl -sS -X POST \
  "http://localhost:3000/v1/monitors/<monitor-id>/incidents/<incident-id>/updates" \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS" \
  -H 'content-type: application/json' \
  -d '{"status":"investigating","message":"Looking into elevated error rates."}'

# Bulk pause/delete monitors (max 100 ids)
curl -sS -X POST http://localhost:3000/v1/monitors/bulk \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS" \
  -H 'content-type: application/json' \
  -d '{"action":"pause","ids":["<monitor-id>"]}'

# Schedule a maintenance window
curl -sS -X POST http://localhost:3000/v1/maintenance-windows \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS" \
  -H 'content-type: application/json' \
  -d '{
    "name": "Database upgrade",
    "startsAt": "2026-12-22T02:00:00Z",
    "endsAt": "2026-12-22T03:00:00Z",
    "recurrence": "none"
  }'

# Notification delivery history (filterable by channel/monitor/incident/status/event)
curl -sS "http://localhost:3000/v1/notification-deliveries?status=failed&limit=20" \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS"

# Re-send a recorded delivery through its original channel (write role; 30s cooldown)
curl -sS -X POST "http://localhost:3000/v1/notification-deliveries/<delivery-id>/retry" \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS"
```

Notification delivery history is recorded for every channel send (incident
open/resolve, legacy flat-field sends, channel test-sends and manual retries).
Error excerpts and payload snapshots are sanitized/redacted; a retry returns
`409 channel_deleted` if the original channel no longer exists, `422
invalid_payload` for an invalid snapshot and `429 retry_rate_limited` during
the per-delivery cooldown.

## Scopes and effective permissions

REST PAT scopes follow the compact `domain:action` vocabulary (the same naming
convention as MCP scopes). `*:write` implies `*:read`, and `workspace:admin`
implies `workspace:read`.

| Scope | Allows |
|---|---|
| `account:read` | `GET /v1/auth/me`, token scope catalog (`/v1/api-tokens/meta`) |
| `account:write` | `PATCH /v1/auth/me` (profile name only) |
| `monitors:read` | List/get monitors, checks, monitor incidents and uptime, export monitors |
| `monitors:write` | Create/update/delete/import/bulk monitors, rotate push tokens |
| `incidents:read` | List incident timeline updates |
| `incidents:write` | Acknowledge incidents, edit notes, add timeline updates |
| `maintenance:read` / `maintenance:write` | List vs create/update/delete maintenance windows |
| `channels:read` / `channels:write` | List vs create/update/test/delete notification channels |
| `notifications:read` / `notifications:write` | Read vs mark-read in-app notifications |
| `statuspages:read` / `statuspages:write` | Read vs create/update/delete status pages, groups, domains and logos |
| `workspace:read` | Workspace details and members |
| `workspace:admin` | Update/delete workspace, transfer ownership, manage members and invites (admin+ role still required) |
| `audit:read` | Workspace audit log (admin+ role still required) |

Presets:

- **Read-only** (`read_only`) — every `read` scope plus `account:read` and
  `audit:read`.
- **Operator** (`operator`) — read/write on monitors, incidents, maintenance,
  channels, notifications and status pages, plus profile read/write.
- **Admin** (`admin`) — operator plus `workspace:admin` and `audit:read`.
- **Full access** (`full`) — all REST scopes.

**Effective permission = workspace role ∩ token scopes.** The workspace role is
always enforced as well as the token scope:

- `viewer` can only perform read operations even if the token has `*:write`.
- Workspace settings, members, invites, ownership transfer and audit logs also
  require the `admin`/`owner` role; deleting or transferring a workspace requires
  `owner`.
- A read-only monitor token never receives `pushToken` (a write credential);
  only tokens with `monitors:write` see it.
- Pinned tokens only operate in their pinned workspace, including routes whose
  workspace id is in the path (`/v1/workspaces/:id/...`).
- Pinned tokens cannot create another workspace or accept an invite to a
  different workspace (`403 workspace_forbidden`).

### Workspace header

Workspace-scoped calls default to the user's first workspace when
`x-workspace-id` is omitted. For multi-workspace tokens that belong to several
workspaces, pass the target workspace explicitly:

```http
x-workspace-id: 66666666-6666-6666-6666-666666666666
```

A workspace-pinned token rejects a header pointing anywhere else with
`403 workspace_forbidden`. Non-members receive `403 not_a_member`.

## Public status page and subscription endpoints (no auth)

```bash
# Status page summary (components, groups, branding, upcoming maintenance)
curl -sS http://localhost:3000/v1/public/status-pages/my-status

# 90-day daily uptime + paginated incidents
curl -sS "http://localhost:3000/v1/public/status-pages/my-status/history?page=1"

# RSS 2.0 feed of the 30 most recent incidents
curl -sS http://localhost:3000/v1/public/status-pages/my-status/feed

# Embeddable SVG badge (?style=flat|flat-square|plastic&uptime=24h|7d|90d)
curl -sS "http://localhost:3000/v1/public/status-pages/my-status/badge.svg?style=flat&uptime=24h"

# Resolve a DNS-verified custom domain to its status page slug
curl -sS http://localhost:3000/v1/public/domains/status.example.com

# Subscribe an e-mail (double opt-in; always 202 for valid requests)
curl -sS -X POST http://localhost:3000/v1/public/status-pages/my-status/subscribe \
  -H 'content-type: application/json' \
  -d '{"email":"ops@example.com"}'

# Confirm / unsubscribe using the token from the e-mail
curl -sS http://localhost:3000/v1/public/subscriptions/<uuid-token>/confirm
curl -sS -X POST http://localhost:3000/v1/public/subscriptions/<uuid-token>/unsubscribe
```

Public subscription endpoints are rate-limited per IP through the shared
PostgreSQL fixed-window limiter (default 10 requests/minute; `429` responses
carry `Retry-After`), so the limit is consistent across API replicas.

## Push / heartbeat monitors

Push monitors are dead-man's switches: an external job calls the heartbeat URL
and the worker flips the monitor late if the heartbeat stops arriving within
`intervalSeconds + graceSeconds`. The URL token is the secret and requires no
authorization header.

Find the token on a push monitor (requires a write-capable role/credential):

```bash
curl -sS http://localhost:3000/v1/monitors/<push-monitor-id> \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS"
# → { "type": "push", "pushToken": "99999999-9999-9999-9999-999999999999", … }

# Send a heartbeat (GET or POST; ?msg= is an optional 500-char note)
curl -fsS "http://localhost:3000/v1/push/99999999-9999-9999-9999-999999999999?msg=backup-ok"
# → { "ok": true, "status": "up", "lastPushedAt": "2026-12-21T12:00:00.000Z" }

# Rotate the token if it leaks (old URL stops working immediately)
curl -sS -X POST http://localhost:3000/v1/monitors/<push-monitor-id>/regenerate-token \
  -H "Authorization: Bearer $SG_TOKEN" -H "x-workspace-id: $SG_WS"
```

Unknown or malformed push tokens return `404 { "error": "not_found" }` without
revealing whether a monitor exists. The heartbeat records an `ok` check and
`lastPushedAt`; status transitions and incident resolution always happen
asynchronously in the worker.

## Errors

All API errors are JSON objects with a machine-readable `error` code and an
optional human-readable `message`:

```json
{
  "error": "insufficient_scope",
  "message": "API token is missing required scope(s): monitors:write",
  "requiredScopes": ["monitors:write"],
  "missingScopes": ["monitors:write"]
}
```

Validation errors (`400`) use the handler's Zod flatten shape:

```json
{
  "error": "invalid_body",
  "details": { "formErrors": [], "fieldErrors": { "name": ["Too small: expected string to have >=1 characters"] } }
}
```

Common statuses:

| Status | `error` values | Meaning |
|---|---|---|
| `400` | `invalid_body`, `invalid_id`, `invalid_window`, `invalid_order`, … | Bad input or path parameter |
| `401` | `unauthorized`, `invalid_token` | Missing/invalid credentials; PAT expired, revoked or unknown (`WWW-Authenticate: Bearer … error="invalid_token"`) |
| `403` | `forbidden`, `not_a_member`, `insufficient_scope`, `workspace_forbidden`, `session_required`, `monitor_not_owned`, `channel_not_owned` | Role/scope/workspace restriction or session-only endpoint |
| `404` | `not_found` | Unknown resource or resource outside the active workspace |
| `409` | `slug_taken`, `domain_in_use`, `already_a_member`, … | Conflict |
| `410` | `invite_expired` | Expired invite |
| `413` | `file_too_large` | Logo upload > 2 MB |
| `429` | `rate_limited`, `challenge_locked` | Auth/public/subscription limiters, MCP limiter or 2FA attempt lockout (`Retry-After` where applicable) |
| `502`/`503` | `delivery_failed`, `smtp_not_configured`, `telegram_not_configured`, `storage_not_configured` | Optional integration not configured or failed |

## Rate limits and security notes

- **Public subscriptions** are limited to 10 requests/minute/IP by default
  through PostgreSQL fixed-window buckets shared across API replicas
  (`RATE_LIMIT_SUBSCRIBE_PER_MINUTE`; `429 rate_limited` with `Retry-After`).
- **Auth endpoints** (register, login, 2FA verification, password reset,
  verification resend) are throttled per IP and login has a separate
  (e-mail, IP) / e-mail / IP brute-force lockout policy
  (`RATE_LIMIT_AUTH_PER_MINUTE`, `LOGIN_*` env vars). Other public endpoints
  share a per-IP public limiter (`RATE_LIMIT_PUBLIC_PER_MINUTE`).
- **MCP endpoints** have their own per-token/concurrency limits when
  `MCP_ENABLED=true`.
- **The remaining authenticated REST API endpoints have no per-token rate
  limiter.** Self-hosters exposing the API publicly should add rate limiting
  and TLS at their reverse proxy. Always use HTTPS for bearer tokens.
- Responses include the standard security headers; HSTS is emitted over HTTPS
  only. The dashboard proxy enforces Origin/`Sec-Fetch-Site` checks on unsafe
  methods in addition to SameSite cookies.
- Tokens are stored only as SHA-256 hashes; prefixes are display-only. Token
  values are never logged or returned by list endpoints. Revoked or expired
  tokens fail closed with `401 invalid_token`. `lastUsedAt` is updated at most
  once every 5 minutes to avoid write amplification.
- The audit log records token name, prefix, scopes and workspace for
  `api_token.created` / `api_token.revoked` — never the secret or hash.
- **REST PATs (`sg_pat_…`) and MCP tokens (`sgmcp_…`) are separate**: REST PATs
  do not work on `/mcp`, and MCP tokens do not authenticate `/v1/*` routes.

## OpenAPI

The complete machine-readable contract is [`docs/openapi.json`](./openapi.json),
served at:

```bash
curl -sS http://localhost:3000/openapi.json       # canonical, public
curl -sS http://localhost:3000/v1/openapi.json    # same document under /v1
```

It documents the public and authenticated endpoints, the three security
schemes (`patBearer`, `sessionJwt`, `sessionCookie`), the `x-workspace-id`
header, request/response schemas and error shapes. It is versioned alongside
the API and covered by lightweight unit tests in `apps/api/src/openapi.test.ts`.
