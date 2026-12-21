# StaysGreen — Architecture

## 1. Purpose

StaysGreen is an uptime monitoring and public status-page platform. The same
codebase powers two editions:

- **Self-hosted (this repository)** — public, source-available under the
  [Elastic License 2.0](LICENSE). Must work end-to-end with no external
  services beyond PostgreSQL and (optionally) SMTP.
- **StaysGreen Cloud (private)** — the commercial hosted edition at
  <https://staysgreen.com>. It tracks this repository as upstream and adds
  billing, multi-tenancy and production deployment configuration in a separate
  private repository. Private-only code must never be required by this repo.

The rewrite replaced an earlier Node/Express + Prisma codebase. The goals were
lower memory use, predictable SQL, fast server-side rendering and a
self-host-friendly deployment.

## 2. Technology decisions

| Area | Decision | Notes |
|---|---|---|
| ORM | **Drizzle ORM + PostgreSQL** | SQL-first, no query-engine binary. Schema in TypeScript under `packages/db/src/schema/`. |
| Migrations | **Auto-applied on API startup** | `migrateDb()` from `packages/db` runs before the HTTP server starts. Self-hosters never run a migration command. |
| Backend | **Hono on Node.js** | Web-standard `Request`/`Response`; no Express. Routes are unit-tested with `app.request()`. |
| Frontend | **Next.js (App Router), two apps** | `apps/dashboard` (authenticated UI) and `apps/statuspage` (public SSR). Both use `output: "standalone"` for small Docker images. |
| UI system | **Shared `@staysgreen/ui` package** | Tailwind v4 design tokens, shadcn primitives, status badges, stats, skeletons and theme helpers live in `packages/ui/src/`. The dashboard imports the barrel and styles via `@staysgreen/ui/globals.css`; the package stylesheet scans its own sources with `@source`. |
| Status page themes | **Shared `@staysgreen/status-page-themes` package** | Five genuinely distinct presentational theme implementations (`classic`, `minimal`, `terminal`, `cards`, `warm`) with a typed `StatusPageThemeProps` contract, registry/validation ids, CSS tokens using `light-dark()` and explicit `system`/`light`/`dark` modes. Both the public SSR statuspage and the dashboard designer preview render the exact same components; theme thumbnails reuse them at reduced scale. |
| Auth | **JWT in an httpOnly cookie + revocable sessions** | Dashboard route handlers (`app/api/**`) proxy the API and set the cookie. `user_sessions` stores `sid`, user agent, IP and revocation state; logout, password change/reset and "sign out other devices" revoke rows. Tokens without `sid` keep working until their 7-day expiry (backwards compatibility). `COOKIE_SECURE=false` disables the `secure` flag for plain-HTTP deployments. Password reset and e-mail verification use hashed, single-use, time-limited tokens; verification is non-blocking (see Account security below). Optional per-user TOTP two-factor authentication adds a short-lived pending challenge before the session is issued (see Two-factor authentication below). |
| REST API tokens | **Scoped personal access tokens (`sg_pat_…`)** | `api_tokens` stores only SHA-256 hashes + display prefixes, scopes, optional expiry and an optional workspace pin. Bearer auth on `/v1/*` (never cookies, so CSRF-safe) resolves user/workspace from the token; effective permission = workspace role ∩ token scopes. Scope vocabulary is compact domain `read`/`write` pairs plus `account:read/write`, `workspace:read/admin` and `audit:read`; write implies read. Token-management/password/session/MCP-management routes are session-only. Public `/v1/public/*`, `/v1/push/*`, health and auth routes stay public. |
| API docs | **Committed OpenAPI 3.1 + markdown guide** | `docs/openapi.json` is the authored spec, served publicly at `GET /openapi.json` (and `/v1/openapi.json`). `docs/API.md` covers the quickstart, scopes, curl examples, public/push endpoints and rate-limit notes. Both ship in the API image and the spec is unit-tested for structure/refs. |
| OAuth | **GitHub-only, provider-extensible** | Enabled only when `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are both set. CSRF state is a 10-minute HMAC token stored in an httpOnly cookie and echoed in the authorize URL. Existing accounts are matched by lowercase e-mail; `passwordHash` is left untouched. The callback redirects to `DASHBOARD_URL/api/auth/oauth/github/callback?token=…`, which validates the token and sets the session cookie. If the account has 2FA enabled, the callback instead redirects with a pending `challenge` token that must be completed on `/login/2fa` before a session exists. |
| MCP | **Stateless Streamable HTTP (2026-07-28) + OAuth 2.1** | Disabled by default (`MCP_ENABLED`). `POST /mcp` serves tools/resources/prompts via `@modelcontextprotocol/server` v2; document tools call the app's REST routes in-process. Auth is OAuth 2.1 (PKCE S256, DCR/CIMD, rotating refresh tokens) or hashed personal access tokens, bound to a user and optionally a workspace. Scopes + workspace role cap every tool, secrets are redacted, destructive tools require confirmation, all calls audited. An extension contract (`apiVersion: 1`) plus optional runtime `apps/api/src/ee/index.ts` loader lets the private cloud edition add tools/scopes or gate responses by plan without editing public files. |
| Scheduler | **Database-driven, no BullMQ** | The worker claims due monitors every 5 seconds with `FOR UPDATE SKIP LOCKED`, executes checks and processes incidents. Horizontally scalable: multiple workers can run safely. Each worker upserts its liveness heartbeat (`worker_heartbeats`) on startup and every loop; the API self-monitor flags stale workers and notifies workspace owners/admins. With `PROBE_REGION` set, per-region schedule rows (`monitor_probe_schedules`, keyed by monitor + region) let every configured region check every monitor on its own cadence while the monitor row lock still prevents same-region double checks; unset keeps the legacy single-worker schedule. BullMQ repeatable jobs proved unreliable in development and were removed. |
| Checks | **HTTP, TCP, ping, DNS, SSL, gRPC, WebSocket, WHOIS, SMTP, push** | HTTP supports method, headers, body, expected-status grammar, keyword assertions and structured response assertions (`json_path`, `header`, `body_regex`, `body_size`). TCP connects to host:port. Ping uses the system `ping` binary (busybox in Alpine). DNS checks A/AAAA/CNAME/MX/TXT/NS/SOA records. SSL checks certificate expiry. gRPC calls `grpc.health.v1.Health/Check` over HTTP/2 using Node's built-in `node:http2` (no extra dependency). WebSocket performs a real RFC 6455 opening handshake (`node:http`/`https`). WHOIS queries port 43 (explicit server or IANA referral) and parses domain expiry. SMTP checks the 220 greeting + EHLO handshake and optionally STARTTLS. Push monitors are dead-man's switches with optional 5-field cron schedules (IANA timezone) and start/finish job-lifecycle heartbeats. `checks.region` records the reporting region (`null` for legacy single-worker checks and push heartbeats). |
| Status pages | **Server-side rendered, host-based routing** | `/{slug}` on the status-page app. The root path routes by `Host` header: hosts in `PRIMARY_STATUSPAGE_DOMAINS` render the app landing page; any other host is resolved through `GET /v1/public/domains/:host` (DNS-verified custom domains only). Pages are `force-dynamic`. |
| File storage | **Cloudflare R2 (S3 API), optional** | Used only for status-page logo uploads. Unset `R2_*` disables the feature. Without `R2_PUBLIC_BASE_URL`, files are proxied through the API. |
| E-mail | **SMTP via nodemailer, optional** | `SMTP_HOST` unset = e-mail disabled; invites, digests, password resets, verification links and status-page subscriptions still work in-app/API-only (reset/verification endpoints answer generically and the UI explains that e-mail is unavailable). `DASHBOARD_URL` is the base for password-reset/verification links and OAuth redirects. `STATUSPAGE_PUBLIC_URL` is required for clickable links in subscriber e-mails. Shared branded HTML + plain-text templates live in `packages/mailer`; subscriber mail carries RFC 8058 `List-Unsubscribe` headers with one-click POST support. |
| Rate limiting | **PostgreSQL fixed-window buckets, shared across replicas** | `rate_limit_buckets` (key, window_start, count) is incremented with one atomic `INSERT … ON CONFLICT DO UPDATE` using the DB clock, so public-subscription/auth limits are global across API instances. 429 responses carry `Retry-After`. `RATE_LIMIT_*` / `LOGIN_*` env vars tune limits; the worker prunes old buckets (`RATE_LIMIT_RETENTION_HOURS`, default 24). Login has a separate (e-mail, IP) / e-mail / IP brute-force lockout policy with `auth_events` audit rows. |
| Security headers | **Built in at the edge of each app** | The API (Hono middleware), dashboard and status page send `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, frame denial and CSP; HSTS is emitted only over HTTPS (direct or trusted `X-Forwarded-Proto: https`). Next.js apps per-request headers/CSRF live in `proxy.ts`; dashboard proxy routes enforce Origin + `Sec-Fetch-Site` checks on unsafe methods in addition to SameSite cookies. |
| Runtime | **Node.js ≥ 26 + pnpm 12** | pnpm workspace monorepo. Apps run TypeScript directly with `tsx` in development and in the current Docker images. |
| Logging | **pino** | Structured logs only; no `console.log`. |
| Tests | **Vitest + Playwright** | Coverage thresholds enforced in CI. Playwright covers dashboard/status-page flows against a live stack. |

### Account security (password reset & e-mail verification)

- **Password reset:** `POST /v1/auth/forgot-password` always answers `202 {ok:true}`
  after input validation, whether the e-mail exists, SMTP is configured or
  delivery succeeds (no account enumeration, self-host safe). Tokens are
  256-bit random values stored only as SHA-256 hashes in
  `password_reset_tokens`, single-use, valid for 60 minutes; each request
  replaces the user's previous token and prunes expired rows.
  `POST /v1/auth/reset-password` validates the token and password rules
  (min 8 chars), atomically consumes the token, updates `password_hash`,
  revokes every active `user_sessions` row for the user, invalidates all of
  the user's reset tokens and pending 2FA challenges, and writes an
  `account.password_reset` audit entry (fanned out to the user's workspaces).
  Expired tokens return `410 token_expired`; unknown/used tokens return `400
  invalid_token`. Password reset never bypasses 2FA: it does not issue a
  session or change 2FA settings, so signing in afterwards still requires the
  2FA challenge.
- **E-mail verification:** `users.email_verified_at` is informational and
  never gates login or any feature. New password registrations start
  unverified and get a 24-hour single-use verification link when SMTP is
  configured; `POST /v1/auth/resend-verification` (authenticated) replaces
  and re-sends it; `POST /v1/auth/verify-email` consumes the token (stored
  hashed in `email_verification_tokens`) and stamps `email_verified_at`.
  OAuth signups are marked verified when the provider supplies a trusted
  (primary + verified) e-mail; the profile-email fallback stays unverified.
  The migration grandfathers existing accounts as verified. While unverified
  the dashboard shows a non-blocking banner and an account-page badge; the
  `verify-email` page reports when SMTP is unavailable.
- **Public feature probe:** `GET /v1/features` is public so unauthenticated
  auth screens can read `{ telegram, email }` and explain disabled e-mail.
  Dashboard pages: `/forgot-password`, `/reset-password?token=…`,
  `/verify-email` (with distinct loading/success/expired/invalid states).
  `DASHBOARD_URL` (default `http://localhost:3001`) is the base URL used in
  e-mailed links.

### Monitoring behavior

- **Failure threshold:** each monitor has `failure_threshold` (1–10). A monitor
  flips to `down` and opens an availability incident only after N *consecutive*
  failed checks. Any success resets the counter. The counter is persisted in
  `monitors.consecutive_failures`, so worker restarts do not lose state. The
  state machine is pure (`apps/monitor/src/incident.ts`).
- **Response-time degradation:** each monitor can set
  `response_time_threshold_ms` (50–60,000 ms; `null` = disabled) and
  `response_time_threshold_consecutive` (1–10, default 3). A successful check
  whose `response_time_ms` is strictly greater than the threshold is slow.
  After N consecutive slow checks the monitor flips to `degraded` and opens a
  `performance` incident; a normal/fast success flips it back to `up` and
  resolves that incident. Slow checks remain successful availability checks
  (they reset `consecutive_failures` and count as OK for uptime), and the check
  row persists a `slow` flag for UI clarity. Checks that do not report a
  response time (push/heartbeat) ignore the threshold. Counters are persisted
  (`monitors.consecutive_slow`). Degraded→down escalates: the open performance
  incident is resolved as superseded and an availability incident opens, so
  at most one incident stays open per monitor condition and channels are not
  sent a misleading recovery notice for the escalation. Failures below the
  failure threshold keep `degraded` and reset the slow streak.
- **Regional multi-probe monitoring (optional):** set `PROBE_REGION` (or
  `PROBE_ID` as fallback region name; trimmed, lowercased,
  `[a-z0-9][a-z0-9._-]{0,63}`; `PROBE_ID` otherwise labels the instance in
  logs, defaulting to hostname) on a worker. With unset variables the worker
  stays in the legacy single-probe mode: same global `claimDueMonitors` query,
  `decideWithThreshold` state machine, region-less checks and alert semantics.
  - **Scheduling:** regional workers claim via `claimDueMonitorsForRegion`.
    Every `(monitor_id, region)` pair has a row in `monitor_probe_schedules`
    (`last_claimed_at`, PK `(monitor_id, region)`, index on
    `(region, last_claimed_at)`). The claim query left-joins that schedule for
    the worker's region, selects due active non-push monitors, locks monitor
    rows with `FOR UPDATE OF m SKIP LOCKED` and upserts the schedule stamp in
    one statement. Workers in the same region share one logical schedule and
    never double-check; workers in different regions each get an independent
    due time, so every configured region checks every monitor on its own
    cadence. `monitors.last_checked_at` is still stamped for ordering.
  - **Per-region state:** `monitor_region_states` stores `(monitor_id, region)`
    → `status` (`up`/`degraded`/`down`/`pending`), `consecutive_failures`,
    `consecutive_slow`, `last_checked_at`, latest `last_ok`,
    `last_response_time_ms`, `last_error` (PK `(monitor_id, region)`, FK
    cascade, never `paused`). Both `failure_threshold` and the response-time
    degradation settings are applied **per region** with the legacy rules:
    Nth consecutive failure flips a region `down`, Nth consecutive slow success
    flips it `degraded`, any fast/normal success resets it to `up`. State
    survives worker restarts.
  - **Consensus (`monitors.min_failed_regions`, 1–10, default 1):** the monitor
    flips to `down` and opens an availability incident only when at least
    `min_failed_regions` **distinct** fresh regions are `down`; it flips to
    `degraded` and opens a performance incident when at least
    `min_failed_regions` fresh regions are `degraded` (availability outage wins
    if both reach consensus). Freshness uses a bounded confirmation window of
    `max(2 × interval_seconds, effectiveThreshold × interval_seconds + 2 × timeout_seconds)`
    seconds, where `effectiveThreshold` is the larger of `failure_threshold`
    and the slow-success threshold when degradation is enabled; older states
    are ignored as stale. Default `1` keeps "any failing region alerts"; `2`
    with three regions ignores a single region's failure/degradation. If the
    setting exceeds the number of active reporting regions the monitor can
    never confirm an outage/degradation (documented for self-hosters). Push
    monitors are region-less and must keep the default `1`.
  - **Recovery and flapping rules:** once `down`, the monitor leaves `down`
    when fresh failed regions drop below `min_failed_regions` **and** at least
    one fresh region reports an availability-OK state (`up` or `degraded`) — it
    lands on `degraded` if degraded regions also reach consensus, else `up`
    (closing availability and optionally opening performance). Once `degraded`,
    it returns `up` when fewer than `min_failed_regions` fresh regions are
    degraded and at least one fresh region reports `up` (fast success).
    Merely letting failures go stale with no fresh success never silently
    closes an open incident. While neither down nor degraded, any fresh `up`
    promotes/keeps `up`; otherwise previous status is preserved; `paused` is
    never transitioned. With `min_failed_regions = 1`, a success in one region
    does not recover the monitor while another region is still freshly failing.
  - **Atomic transitions:** `applyRegionalCheck` runs in one transaction: lock
    the monitor row (`FOR UPDATE`), load/update this region's state, recompute
    consensus across all stored region states, persist monitor status +
    aggregate `consecutive_failures` / `consecutive_slow` (max across fresh
    regions), and return the incident directives for the worker processor.
    The monitor row lock serializes concurrent regions, so only one region
    observes a transition and two regions cannot double-open an incident or
    double-notify. Returned directives flow through the same processor
    incident/notification pipeline as legacy checks (kinds, reminders, snooze,
    delivery history, subscribers, auto-resolve messages). Pure rules and
    tests live in `packages/db/src/regions.ts`.
  - **API/UI:** `GET /v1/monitors/:id/regions` returns the monitor's
    `minFailedRegions`, `confirmationWindowSeconds` and each region's latest
    status, failures, response time, error and `stale` flag. The dashboard
    monitor form exposes "Confirming regions" (`minFailedRegions`), the monitor
    detail page renders a Regional probes panel and marks `region` on recent
    checks. Individual export/import and workspace config export/import carry
    `minFailedRegions` (missing in older payloads defaults to 1).
- **Incident kinds:** `incidents.kind` is `availability` (default, existing
  rows unchanged) or `performance`. Both kinds follow the same open/resolve
  lifecycle, synthetic auto-resolve timeline updates, subscriber fan-out and
  per-channel `notify_on` rules; performance notifications carry
  `outcome.kind = "performance"` and use degraded wording.
- **Push/heartbeat monitors:** `monitor_type = 'push'` with a `push_token`,
  `last_pushed_at`, `grace_seconds`, optional cron schedule (`cron_expression`
  + IANA `cron_timezone`, default UTC; null = interval + grace mode) and run
  lifecycle columns (`max_run_seconds`, `last_started_at`, `last_finished_at`,
  `last_duration_ms`). External jobs call `GET|POST /v1/push/:token` (no auth;
  the token is the secret). Push monitors remain region-less: their checks
  have `region = null`, `min_failed_regions` must stay 1, and the late/recovered
  push claim stays globally locked so only one worker evaluates a heartbeat. Without an `event` parameter the call is a legacy
  single ping (treated as finish/success); `?event=start` / `?event=finish`
  (or JSON body `{"event":"start"|"finish","msg":"…"}`) enable two-point
  start/finish heartbeats. Start stamps `last_started_at`; finish stamps
  `last_pushed_at` + `last_finished_at` and records the duration when a run was
  in progress. In interval mode the worker marks the monitor late when
  `now - coalesce(last_pushed_at, created_at) > interval + grace` (grace
  defaults to one interval, i.e. a 2× interval tolerance). With a cron
  schedule it only marks the monitor down after the most recent expected run
  (at or after `created_at`) is missed by grace; before the first expected run
  and outside the schedule it never alerts spuriously. A started run that has
  no finish within `max_run_seconds` (default interval + grace) is flagged
  down. Cron parsing/matching lives in the pure `@staysgreen/schedule` package
  (5-field syntax: `*`, lists, ranges, steps, JAN-DEC/SUN-SAT names; DST gaps
  shift forward via cron-parser). Late evaluations flow through the same
  `processCheck` path as every other check, including thresholding, incident
  handling and notifications. The ping endpoint only records events and
  timestamps; status transitions always happen in the worker. The token is
  returned only to write-capable roles and can be regenerated with
  `POST /v1/monitors/:id/regenerate-token`.
- **Advanced HTTP:** `http_method` (null = GET), `http_headers` (≤ 15 headers,
  name ≤ 64 chars, value ≤ 512), `http_body` (≤ 8192 bytes),
  `http_expected_status` (a compact grammar: comma-separated codes, class
  wildcards such as `2xx`, and inclusive ranges such as `200-299`). Default is
  `2xx`. Redirects are followed; assertions apply only to the final response.
  If a body is present and no content type is set, JSON bodies are sent as
  `application/json`, otherwise `text/plain; charset=utf-8`. GET/HEAD bodies
  are rejected. Keyword assertions run after the status assertion and require
  a text-like body. **Structured response assertions** live in the nullable
  `http_assertions` jsonb column (≤ 10 assertions, serialized ≤ 8192 chars,
  per-type limits; shared contract in `packages/db/src/http-assertions.ts`).
  They run after the keyword assertion, in order, on the final response after
  redirects: `json_path` (bounded JSONPath subset `$`, `.key`, `[0]`,
  `['key']`; equals/not_equals/contains/exists/not_exists; string/number/
  boolean expected values; safe parser, no eval), `header` (case-insensitive
  name; equals/contains/exists/not_exists), `body_regex` (≤ 512 chars; invalid,
  backreference, lookaround, nested-quantifier and quantified-alternation
  patterns rejected; scanned against the first 1 MiB with a 100 ms vm timeout)
  and `body_size` (minBytes/maxBytes on exact response bytes). The first
  failure's human-readable reason (e.g. `assertion 2 (json_path $.status):
  expected value "ok", got "down"`) is stored on the failed check row and
  shown in dashboard check details. See `docs/http-checks.md`.
- **Snooze / mute:** each monitor carries `snoozed_until`, `snoozed_at`,
  `snoozed_by` and `snooze_reason`; `POST /v1/monitors/:id/snooze` sets a
  bounded duration (15 minutes – 30 days) with an optional reason and
  `DELETE /v1/monitors/:id/snooze` clears it early (both audited as
  `monitor.snoozed` / `monitor.unsnoozed`). While `snoozed_until > now()`,
  checks, monitor status, incidents, status pages and incident history keep
  updating normally, but **all notifications** for that monitor are
  suppressed: legacy flat fields, linked channels, status-page subscriber
  e-mails, in-app bell events and alert reminders. Expiry is a pure timestamp
  comparison (`isSnoozeActive` in `packages/db/src/alerts.ts`), so expired
  snoozes resume automatically with no background job.
- **Reminders & escalation:** per-monitor fields `alert_reminder_minutes`
  (nullable = off, 1–1440), `max_reminders` (1–10, default 3) and
  `escalation_channel_id` (nullable FK to workspace-scoped
  `notification_channels`). Incidents carry `reminders_sent`,
  `next_reminder_at` and `last_reminded_at`. Opening an incident schedules the
  first reminder one interval later; the worker claims due reminders
  atomically with `FOR UPDATE OF i SKIP LOCKED` (incrementing
  `reminders_sent` and advancing/clearing `next_reminder_at` at max) so
  multiple workers never duplicate a reminder. Snoozed monitors are skipped
  and their due reminder resumes after expiry. Acknowledging or resolving
  clears `next_reminder_at` immediately. The escalation channel is notified
  **with the first reminder** (reminder #1) in addition to the linked/legacy
  destinations; reminder payloads carry `{ number, max, intervalMinutes,
  escalated }` (email subject/body, Slack/Telegram/Discord fields, generic
  webhook `event: "incident.reminder"` + `reminder` object). Policy edits
  reschedule open unacknowledged incidents. Export/import carries the
  interval and max count; `escalationChannelId` is intentionally omitted from
  exports because it is a workspace-scoped identifier.
- **Retention:** check results are pruned per workspace using its
  `retention_days` override, falling back to `CHECKS_RETENTION_DAYS` (default
  14); audit events by `AUDIT_LOG_RETENTION_DAYS` (default 90; `0` disables
  pruning); notification delivery rows by
  `NOTIFICATION_DELIVERY_RETENTION_DAYS` (default 30; `0` disables pruning).
  Hourly rollups are kept separately.
- **Worker liveness & self-monitoring:** the worker upserts one row per worker
  in `worker_heartbeats` (`worker_id` primary key from `WORKER_ID` or
  `<hostname>-<pid>`, `started_at`, `last_seen_at`, optional `version`/`region`)
  on startup and every scheduler loop. Rows are updated in place (last write
  wins) so the table is bounded by the worker count; rows not seen for 7 days
  are pruned by daily worker housekeeping. The API evaluates liveness in a
  background timer every `SYSTEM_HEALTH_CHECK_INTERVAL_SECONDS` (default 30)
  and exposes `GET /v1/system/status` (sanitised summary for any authenticated
  workspace member, used by the dashboard banner) plus `GET /v1/system/health`
  (full details for workspace owners/admins: worker list/ages, DB ping latency,
  last check time, due/overdue monitor counts, persisted alert state). A worker
  is stale when no heartbeat is newer than `WORKER_STALE_SECONDS` (default
  120). Healthy↔stale transitions are persisted in the single-row
  `system_alert_state` table with an atomic conditional `UPDATE`, so API
  restarts and multiple API instances claim a transition exactly once. The
  winner notifies workspace owners/admins in-app (`user_events`) and by e-mail
  when SMTP is configured, with a recovery notification on stale→healthy. A
  fresh install gets a one-threshold grace window (anchored at the state row's
  `since`) before the first stale alert so the API does not page owners before
  the monitor boots. Public `/health` stays minimal and `/ready` remains the
  DB/Redis readiness probe. The dashboard renders a global stale/unavailable
  banner on every authenticated page and a Settings → System health page with
  worker cards and troubleshooting steps.
- **gRPC health:** `monitor_type = 'grpc'` targets a hostname + required port
  and calls the standard `grpc.health.v1.Health/Check` unary method over
  Node's built-in HTTP/2 client (manually framed protobuf health messages —
  no extra dependency). `grpcService` (optional) is the health-check service
  name; empty/null checks overall server health. SERVING is up; NOT_SERVING,
  SERVICE_UNKNOWN, non-zero gRPC status or non-200 HTTP fails. `grpcTls`
  selects TLS vs plaintext h2c; `ignoreTlsErrors` disables cert verification
  for TLS endpoints (SNI is sent for hostnames, omitted for IP literals).
- **WebSocket handshake:** `monitor_type = 'websocket'` targets a `ws://` or
  `wss://` URL. The worker performs a real RFC 6455 opening handshake (including
  TLS for `wss://`) using `node:http`/`https`, verifying HTTP 101, `Upgrade:
  websocket` and `Sec-WebSocket-Accept`, then sends a masked Close frame and
  closes. Custom upgrade-request headers reuse `httpHeaders` (shared with HTTP
  monitors, max 15; reserved handshake headers cannot be overridden).
  `ignoreTlsErrors` applies to `wss://` certificate verification.
- **WHOIS domain expiry:** `monitor_type = 'whois'` targets a domain name.
  Queries port 43 (or the monitor's optional `port` override) against
  `whoisServer` when set, otherwise resolves the registry server via
  `whois.iana.org` (`refer:`/`whois:` referral). Common expiry fields and date
  formats are parsed robustly; expired domains fail while still reporting
  `domainExpiresAt` (mirrored onto `monitors.domain_expires_at` like
  `ssl_expires_at`), and expiry within `expiryReminderDays` stays up with a
  warning message. No-match responses, missing expiry fields, oversized
  responses and timeouts fail with descriptive errors. Both IANA and registry
  queries share one deadline.
- **SMTP handshake:** `monitor_type = 'smtp'` targets a hostname with optional
  port (default 25). Connects, requires a 220 greeting (multi-line replies
  supported), sends `EHLO`, requires 250, then sends `QUIT`. `smtpStartTls`
  requests STARTTLS when advertised (fails if not advertised), upgrades the
  socket with TLS and re-verifies EHLO; `ignoreTlsErrors` disables cert
  verification for the STARTTLS upgrade. Scope is availability handshake only
  — no auth or mail delivery. One bounded deadline covers connect, commands
  and TLS.
- **TLS error handling:** `ignoreTlsErrors` now applies to ssl, grpc, websocket
  (`wss://`) and smtp (STARTTLS) monitors. It never affects expiry judgement
  for ssl/whois monitors.
- **Monitor analytics:** `GET /v1/monitors/:id/analytics?range=24h|7d|30d`
  (readable by every workspace role, including viewer) powers the monitor
  detail analytics cards. Response-time averages come from
  `check_rollups_hourly.avg_response_ms` (the current partial bucket uses raw
  checks); p95 and slow-check counts are computed only from retained raw
  `checks` per bucket, and the response reports the workspace's effective
  `rawRetentionDays` plus `p95Complete`, so p95 gaps are explicit when
  retention is shorter than the range. The same payload includes 90 UTC days
  of daily uptime (rollups for complete days + raw checks for the current day)
  and an incident summary (incidents started in the rolling range, longest
  duration, MTTR over resolved incidents, and any still-open incident). The
  chart preserves the response-time degradation threshold reference line and
  flags buckets containing slow checks. No new tables are needed; existing
  `(monitor_id, checked_at)`, `(monitor_id, hour)` and
  `(monitor_id, started_at)` indexes bound every query.

### Notifications

- Notification targets are relational: `notification_channels` (workspace
  scoped; `name` required; types `slack`, `telegram`, `email`, `webhook`,
  `discord`, `ntfy`, `gotify`, `teams`, `pagerduty`) plus the
  `monitor_notification_channels` join table. The API accepts
  `notificationChannelIds: string[]` per monitor. Per-type config lives in
  explicit columns (validated strictly with Zod — only the columns of the
  selected type may be set; type is immutable on PATCH).
- **Delivery preference:** `notify_on` is `all` (default), `down_only` or
  `recovery_only`, enforced by a Zod enum and a database CHECK constraint, and
  filtered by the pure `shouldNotifyFor` helper in the worker. The same rules
  apply to availability and performance incidents (`down_only` receives
  incident openings of both kinds; `recovery_only` receives resolutions).
- **Generic webhooks:** any HTTPS endpoint with an optional
  `webhook_secret`. Every attempt carries
  `X-Monitoring-Signature: sha256=<hex>`, an HMAC-SHA256 of the raw JSON body.
  The payload is `{ event, monitor, outcome }` (`incident.opened` /
  `incident.resolved`), plus `reminder: { number, max, intervalMinutes,
  escalated }` with `event: "incident.reminder"` for reminder notifications.
- **Reminders and escalation:** reminders reuse the same senders with event
  `reminder`; per-channel `notify_on` treats reminders as alerting events
  (`all` and `down_only` receive them, `recovery_only` does not). The
  optional per-monitor escalation channel is notified with the first reminder
  regardless of its general `notify_on` preference, and duplicate delivery is
  avoided when it is already a linked alerting channel.
- **Discord:** incoming-webhook URL only; payload is `{ content, embeds }`
  (Slack `attachments`/`blocks` are not supported by Discord).
- **ntfy:** server URL (`https://ntfy.sh` or self-hosted; http allowed for LAN)
  + topic (letters/digits/`_`/`-`, max 64) + optional access token
  (`Authorization: Bearer`), priority (1–5) and tags. Messages POST plain text
  to `{server}/{topic}` with `Title`, `Priority`, `Tags`, `Click` headers
  (non-ASCII header values use RFC 2047 encoding).
- **Gotify:** server URL + application token + optional priority (0–10). POSTs
  JSON `{ title, message, priority? }` to `{server}/message` with
  `X-Gotify-Key`.
- **Microsoft Teams:** incoming-webhook or Power Automate workflow URL (https;
  Microsoft hosts). Sends an Adaptive Card wrapped in the Teams
  `{ type: "message", attachments: [...] }` envelope.
- **PagerDuty:** Events API v2 routing key. Incident opens (and
  degraded/reminder events, forward-compatible) send `event_action: "trigger"`;
  recovery sends `event_action: "resolve"`. `dedup_key` is derived from the
  monitor (`staysgreen-monitor-<id>`) so trigger/resolve collapse onto the same
  PagerDuty incident.
- All senders share `packages/notifications` (`deliverWithRetry` /
  `deliverTextWithRetry`), so the worker and API test-send behave identically.
  Retries use bounded exponential backoff with 50–100% jitter: network errors,
  HTTP 5xx and HTTP 429 are retryable (429 honors `Retry-After`, clamped to the
  max delay); other 4xx responses are permanent failures and are not retried.
  Defaults: 5s per-attempt timeout, 1s base delay (doubling, capped at 30s),
  4 attempts total and a 30s overall budget — configurable via
  `DeliveryOptions`.
- **Secret handling:** webhook URLs, `webhook_secret`, ntfy/Gotify tokens, the
  Teams webhook URL and the PagerDuty routing key are treated as secrets.
  REST responses replace saved values with `[redacted]` (PATCH preserves
  omitted/sentinel fields so the dashboard can edit without reading secrets
  back); audit entries store channel names, types and changed field names,
  never values. MCP output and tool-call audit arguments redact them unless the
  token has `secrets:read` (implemented with a short-lived HMAC-signed
  in-process header between the MCP runtime and the channel routes).
- Legacy per-monitor fields (`notify_email`, `slack_webhook_url`,
  `telegram_chat_id`) keep working during the transition. On
  startup, a workspace that agrees on one value per type gets an idempotent
  "Legacy *" channel; nothing is silently dropped.
- **Delivery history & manual retry:** every worker channel send (incident
  opened/resolved, including legacy flat-field sends) and API channel
  test-send is recorded in workspace-scoped `notification_deliveries`
  (channel id/name/type snapshot, monitor id, nullable incident id, event
  type, status, HTTP status, sanitized bounded error excerpt, attempts,
  duration, created_at, and a secret-free retryable payload snapshot built by
  `@staysgreen/notifications`). Recording goes through a thin
  `DeliveryRecorder` abstraction with a bounded timeout and swallowed errors,
  so DB failures never break real notifications/selections. Delivery rows use
  snapshot ids (no FK to channels/monitors/incidents) so history survives
  deletion, with indexes on `(workspace_id, created_at)`, monitor/incident and
  channel lookups. `GET /v1/notification-deliveries` lists/filter by channel,
  monitor, incident, status, event with limit/offset pagination (all roles,
  including viewers); `POST /v1/notification-deliveries/:id/retry` requires a
  write-capable role, re-sends via the original channel using the stored
  payload, records a new row (`retried_from_id`) and audits the action; it
  returns `409 channel_deleted` when the channel is gone, `422
  invalid_payload` for corrupted snapshots, and `429 retry_rate_limited` with
  `Retry-After` for a 30s per-delivery cooldown. The dashboard surfaces
  history on Settings → Deliveries (filters/pagination), Notification channels
  (recent deliveries + per-channel history links) and monitor detail pages,
  with optimistic retry toasts. Pruning follows
  `NOTIFICATION_DELIVERY_RETENTION_DAYS` (default 30; `0` disables).
- **Weekly digest:** sent at `DIGEST_HOUR_UTC` on the workspace's digest day.
- **Status-page subscribers:** double opt-in. Confirm/unsubscribe tokens are
  single-purpose; incident open/resolve and maintenance start/completed e-mails
  go to confirmed subscribers only, once per event/occurrence. Subscription
  endpoints always answer `202 {ok:true}` and never reveal
  whether an address is already subscribed. They are protected by the shared
  PostgreSQL fixed-window limiter (default 10 req/min/IP for subscribe and
  600 req/min/IP for public reads/confirm/unsubscribe/domain lookups), shared
  across all API replicas; 429 responses include `Retry-After`.
- **Subscriber administration (dashboard):** `GET /v1/status-pages/:id/subscribers`
  (search/filter/pagination + counts, never returns tokens) is readable by any
  workspace member; resend-confirmation (pending only, 3 / 10 min /
  subscriber), manual unsubscribe, delete and CSV export are admin+ and
  audited. Export applies RFC 4180 quoting plus spreadsheet-formula
  neutralization. `POST /v1/public/subscriptions/:token/unsubscribe` is
  idempotent; the status-page `/unsubscribe/:token` route also handles the
  RFC 8058 one-click `POST` from mail clients.
- **E-mail deliverability:** branded HTML + plain-text templates for invites,
  digests, password reset/verification, monitor alerts, subscriber
  confirmation/incident notices and the dashboard test e-mail are shared in
  `packages/mailer` (all user/incident content is HTML-escaped). Settings →
  E-mail shows SMTP status, sends a test message to the signed-in user
  (audited, sanitized error codes only — never raw SMTP responses or
  credentials) and manages a workspace-scoped `email_suppressions` table
  (`UNIQUE(workspace_id, email)` on normalized addresses; reason + creator).
- **Suppression behavior:** suppressed addresses are skipped for status-page
  subscriber e-mails, weekly digests and monitor/channel alert e-mails.
  Clear synchronous SMTP hard-bounce responses (permanent 5.1.x recipient
  rejections / explicit user-unknown wording) auto-insert a `hard_bounce`
  suppression row; auth/connection/relay/soft-bounce errors never suppress.
  Limits: asynchronous DSN bounces delivered after SMTP acceptance are not
  observed (no IMAP/bounce-mailbox integration), suppression is per workspace
  rather than global, workspace invites and manual channel test-sends don't
  consult the suppression list, and the dashboard test e-mail itself never
  auto-suppresses the signed-in user.

### Workspace configuration export/import

Workspace portability extends beyond individual monitors: admins can download
and restore a versioned JSON document covering the workspace's configuration.

- **Endpoints (admin+ only):**
  `GET /v1/workspace-config/export?includeSecrets=true|false` and
  `POST /v1/workspace-config/import?dryRun=true`. The dashboard exposes both
  under **Settings → Import & export** for owners/admins.
- **Format v1:** workspace settings (retention override, digest day/enabled),
  monitors (including response-time degradation thresholds, regional
  `minFailedRegions` consensus and alert reminder/escalation policy; without
  status/history/snooze state),
  notification channels of every type (Slack, Telegram, e-mail, webhook,
  Discord, ntfy, Gotify, Teams, PagerDuty), monitor↔channel assignments,
  status pages (branding, announcement, upcoming-maintenance toggle, automatic
  maintenance-announcement toggle, component groups, monitor ordering and group
  assignments), maintenance windows and workspace incident-update templates.
  Escalation channels are exported as document channel keys and remapped on
  import. The exported workspace name is informational — the importer never
  renames the target workspace. Status-page custom domains, members/invites,
  sessions, audit logs, subscribers, API tokens, account-security/TOTP state,
  notification deliveries, worker/system health, alert snooze state, in-app
  notifications and all runtime data (checks, incidents, rollups, maintenance
  notices) are deliberately excluded. Per-group overrides do not exist in the
  schema; there are no other workspace-scoped templates beyond incident-update
  templates.
- **Stable keys, never client IDs:** the exporter assigns deterministic
  per-document keys (`monitor-1`, `channel-1`, `group-1`, …) and all
  cross-references point at those keys. The importer validates every reference,
  never accepts database IDs from the document, and resolves keys to existing
  or newly inserted rows inside one transaction. Deterministic matching:
  monitors and channels by name (channels of another type are a conflict
  error), status pages by slug (same workspace → updated if different, foreign
  workspace → error), maintenance windows by name (updated when schedule/scope
  differs) and incident-update templates by name (updated when status/message
  differ; duplicates in one document are rejected). Existing monitor/channel
  links are kept; missing links are added without removing others.
- **Secrets:** default exports redact channel webhook URLs/secrets/tokens
  (Slack/Discord/Teams webhook URLs, webhook signing secret, ntfy/Gotify
  tokens, PagerDuty routing key), monitor push tokens, legacy Slack webhook
  URLs, sensitive HTTP header values and HTTP request bodies, and mark what
  was redacted. A redacted channel whose required config is a secret fails
  validation with a per-field message until the secret is supplied or the
  file is re-exported with `?includeSecrets=true`; optional redacted secrets
  and monitor fields import with warnings. Sensitive HTTP headers are dropped
  individually (non-sensitive headers are kept). The opt-in is admin-gated,
  logged and written to the audit trail (`workspace.config_exported` /
  `workspace.config_imported`). Imported push tokens are only restored when
  they are not already owned by another monitor; otherwise a fresh token is
  generated with a warning.
- **Validation and apply:** strict Zod schema, 2 MiB body limit, count caps,
  dry-run preview returning counts/warnings/errors without writing, and a
  transactional apply that respects a locked deployment retention policy (the
  retention change is skipped with a warning). Existing per-monitor
  export/import (`/v1/monitors/export|import`) remains unchanged.
### Workspaces and access control

Everything is scoped to a workspace, not a user. Middleware resolves the
workspace from `x-workspace-id`, otherwise the user's first workspace
(auto-creating a personal one if missing). Roles:

| Role | Capabilities |
|---|---|
| `owner` | Everything, including deletion and ownership transfer |
| `admin` | Members, invites, settings, write operations |
| `member` | Write operations on monitors/status pages |
| `viewer` | Read-only |

Invites are 7-day, single-use tokens accepted only by the invited e-mail.
Workspace deletion requires the owner to type the workspace name and cascades
through monitors, status pages, channels, maintenance windows and members.
Ownership transfer promotes the target member to owner and demotes the current
owner to admin in one transaction.

### Two-factor authentication (TOTP)

- **Optional and per-user:** users enable it under **Account → Security**. Standard
  TOTP (RFC 6238: HMAC-SHA1, 6 digits, 30-second period, ±1 step drift window)
  is implemented with `node:crypto` — no external service, no dependency on the
  API side, and the QR code (`otpauth://` URI) is rendered locally in the
  browser by `qrcode-generator` (never sent to a remote QR service).
- **Enrollment:** `POST /v1/auth/2fa/setup` generates a 160-bit base32 secret
  and stores it as a pending secret (15-minute expiry) on `users`;
  `POST /v1/auth/2fa/enable` requires a valid 6-digit code, promotes the secret
  to active (`two_factor_secret` + `two_factor_enabled_at`), and returns 10
  single-use recovery codes **once**. Only SHA-256 hashes are persisted in
  `user_recovery_codes`. `POST /v1/auth/2fa/recovery-codes/regenerate` and
  `POST /v1/auth/2fa/disable` require proof of identity: the current password
  (when the account has one) or a valid TOTP/recovery code.
- **Login challenge:** password login (and the GitHub OAuth callback) verifies
  the first factor, then — if 2FA is enabled — does not issue a JWT. It creates
  a `two_factor_challenges` row (SHA-256 hash of a random token, 5-minute TTL,
  `used_at` for atomic single use, `failed_attempts` capped at 5) and returns
  the challenge. `POST /v1/auth/2fa/verify` checks a TOTP or recovery code,
  consumes the challenge, and only then creates the revocable session. The
  dashboard keeps the challenge token in an httpOnly cookie (`mos_2fa`) and
  shows `/login/2fa` with an authenticator/recovery toggle and back navigation.
  Non-2FA login is unchanged.
- **Password reset stance:** Password reset (`POST /v1/auth/reset-password`)
  changes the password and revokes all sessions/pending challenges, but it
  never issues a session, disables 2FA or bypasses the login challenge;
  signing in afterwards with the new password still requires the 2FA
  challenge. Authenticated password changes likewise never touch 2FA
  settings. Any future account-recovery flow must preserve this rule.
- **Audit:** `two_factor.enabled`, `two_factor.disabled`,
  `two_factor.challenge_failed`, `two_factor.recovery_code_used` and
  `two_factor.recovery_codes_regenerated` are written to the workspace audit
  trail (pre-auth events resolve the user's first workspace). Metadata carries
  only coarse context such as `method` — never secrets or codes.
- **Storage:** TOTP secrets are stored in `users` so verification is possible;
  recovery codes and pending challenges are hash-only. Protect database
  backups accordingly.

### REST API personal access tokens

- Tokens live in `api_tokens` (owned by a user; `workspace_id = NULL` means all
  workspaces the user belongs to, otherwise the token is pinned to one
  workspace). Format `sg_pat_<random>`; only the SHA-256 hash and a short
  non-secret prefix (`sg_pat_` + 8 chars) are stored. Plaintext is shown once
  at creation in the dashboard or `POST /v1/api-tokens`.
- **Scopes:** `account:read/write`, `monitors:read/write`,
  `incidents:read/write`, `maintenance:read/write`, `channels:read/write`,
  `notifications:read/write`, `statuspages:read/write`, `workspace:read/admin`,
  `audit:read`. `*:write` implies `*:read`; `workspace:admin` implies
  `workspace:read`. Presets: `read_only`, `operator`, `admin`, `full`.
- **Authorization:** the auth middleware accepts `Authorization: Bearer` for
  PATs next to session JWTs, resolves user and workspace (pinned tokens ignore
  mismatched `x-workspace-id` headers with 403; unpinned tokens use the header
  or the first workspace), and enforces both the workspace role (in route
  handlers) and the route's required scopes via a central route map in
  `apps/api/src/api-tokens.ts`. Effective permission = role ∩ scopes. Unknown
  authenticated routes are denied to PATs by default.
- **Token management and audit:** `GET /v1/api-tokens/meta`, `GET/POST
  /v1/api-tokens`, `DELETE /v1/api-tokens/:id`. Credential-management endpoints
  (password, sessions, logout, API/MCP token management) return 403
  `session_required` for PATs. Audit entries `api_token.created` /
  `api_token.revoked` record name, prefix, scopes and workspace only; token
  values/hashes are never logged. MCP secret redaction also strips token-shaped
  values (`sg_pat_…`, `sgmcp_…`, etc.) from tool outputs and audit arguments.
- **Public endpoints:** `/v1/public/*`, `/v1/push/*`, `/health`, `/ready`,
  auth register/login/OAuth and `/openapi.json` remain unauthenticated.

### First-run activation and monitor templates

- The dashboard root shows a dismissible onboarding checklist (create a
  monitor, connect a notification channel, publish a status page, invite a
  teammate). Completion is derived from live workspace counts returned by
  `GET /v1/onboarding` (existing repositories, no extra state or schema);
  the invite step only appears for owner/admin roles and viewers get no
  checklist. Dismissal is a browser cookie keyed by workspace id
  (`mos_onboarding_dismissed`), so existing workspaces are not nagged and each
  workspace keeps its own state. Pure progress/cookie helpers live in
  `apps/dashboard/src/lib/onboarding.ts`.
- `/monitors/new` offers a template/preset picker backed by pure data in
  `apps/dashboard/src/lib/monitor-templates.ts`: website uptime, API health
  (status + keyword), TCP service (host + port), SSL expiry, DNS record and
  heartbeat/push. Templates only prefill editable form fields and support
  `?template=<id>` deep links from the dashboard empty state; API validation is
  unchanged. Onboarding steps deep-link to the create forms
  (`/monitors/new?template=website`, `/settings/channels?new=1`,
  `/status-pages/new`, `/settings/members?invite=1#invite`).

### MCP server (AI agents)

- Opt-in: `MCP_ENABLED=false` by default; when enabled `MCP_PUBLIC_URL` is
  required and the API serves `POST /mcp` (protocol revision 2026-07-28 only,
  no sessions, GET/DELETE 405), RFC 9728/8414 metadata and `/oauth/*` endpoints.
- Tokens live in `mcp_tokens` (SHA-256 hashes only), owned by a user and
  optionally pinned to one workspace (`workspace_id = NULL` means
  multi-workspace; every call must pass `workspaceId` and membership is
  re-checked). Effective permission = current workspace role ∩ token scopes.
- Scopes: domain `read`/`write` pairs (`monitors`, `incidents`, `maintenance`,
  `channels`, `statuspages`, `notifications`), `account:*`, `workspace:admin`,
  `audit:read`, `secrets:read`, `danger:write`, plus extension-contributed
  scopes. Presets: read_only / operator / admin / full.
- Core tools mirror the REST API via in-process `app.request()` calls (shared
  validation, authorization, audit, notifications); resources expose docs and
  workspace context; prompts provide reusable agent workflows. Sensitive
  fields (push tokens, webhook URLs/secrets, channel tokens and routing keys,
  invite links/tokens, HTTP monitor headers/bodies) are redacted unless
  `secrets:read`; destructive tools need
  `danger:write` + confirmation (MRTR elicitation, fallback `confirm: true`).
- Every tool call is written to `mcp_tool_calls` with redacted arguments and
  duration/error. Secret values and Authorization headers are never logged.
- Extensions: `createApp({ extensions })` and optional runtime module
  `apps/api/src/ee/index.ts` (auto-loaded if present). An `McpExtension` can add
  scopes/presets/tools/resources/prompts, wrap tool calls with middleware
  (e.g. plan/entitlement gate returning `plan_required`), and transform tool
  listings/responses per request. The public repo ships only the contract and a
  no-op loader; the private cloud edition adds its own files without modifying
  shared sources.

### Security hardening

- **Shared rate limiter:** `rate_limit_buckets` stores fixed windows keyed by
  `(bucket_key, window_start)`. Every API instance increments count atomically
  in PostgreSQL with `now()`-derived boundaries, so limits are shared globally
  (no per-process state). Defaults: subscribe 10/min/IP
  (`RATE_LIMIT_SUBSCRIBE_PER_MINUTE`), public lookups/confirm/unsubscribe/
  domain lookup 600/min/IP (`RATE_LIMIT_PUBLIC_PER_MINUTE`), auth routes
  30/min/IP (`RATE_LIMIT_AUTH_PER_MINUTE`). All 429s carry `Retry-After`.
  The worker prunes buckets older than `RATE_LIMIT_RETENTION_HOURS` (default
  24; `0` disables) hourly.
- **Login brute-force protection:** login failures are counted in three
  shared windows (default 15 min): per `(e-mail, client IP)` pair (5 —
  primary lockout, so an attacker on one IP cannot lock the victim out from a
  different IP), per e-mail across IPs (20 — distributed guessing) and per IP
  across e-mails (30 — password spraying). Exceeding any threshold returns
  429 + `Retry-After` with the generic `{error:"too_many_attempts"}` body;
  invalid credentials are always `{error:"invalid_credentials"}` and unknown
  accounts still run a dummy scrypt verify. Lockouts expire with the fixed
  window (temporary by construction). Successful login clears the pair and
  e-mail counters; the IP bucket only gives back the slot that successful
  attempt reserved, so earlier IP abuse counts remain until they expire (an
  attacker cannot reset IP spraying limits via an account they control). Failures, lockouts, rate limits and successes
  are appended to `auth_events` (not workspace `audit_logs`, since they have no
  workspace) and logged via pino; `AUDIT_LOG_RETENTION_DAYS` prunes them.
  Register, OAuth start/callback and the account-security/second-factor
  endpoints (forgot/reset password, verify/resend verification, 2FA challenge
  verify) share the per-IP auth limiter (per-IP budget). There are currently no
  other auth-recovery endpoints; the same `recordAuthEvent` + `RateLimiter`
  helpers apply to any added later.
- **Security headers/CSP:** API responses get `X-Content-Type-Options:
  nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive
  `Permissions-Policy`, `X-Frame-Options: DENY`, a `default-src 'none'` CSP and
  HSTS over HTTPS. Dashboard and status-page apps set equivalent headers via
  Next.js `proxy.ts`; their CSP allows `'unsafe-inline'` scripts/styles because
  Next.js SSR emits inline hydration scripts and inline styles (dev adds
  `'unsafe-eval'`/`ws:` for HMR only). The status-page app allows HTTPS/HTTP
  images for branding logos, denies framing of full pages (`frame-ancestors
  'none'`), while embeddable badge SVGs remain usable via `<img>` (not iframes).
  HSTS is emitted only when the request is HTTPS: directly or via a trusted
  `X-Forwarded-Proto: https`; configured with `HSTS_MAX_AGE_SECONDS` (0 off),
  `HSTS_INCLUDE_SUBDOMAINS`, `TRUST_PROXY`, `TRUST_PROXY_HOPS`.
- **CSRF:** dashboard sessions use SameSite=Lax cookies; in addition,
  `proxy.ts` rejects state-changing `/api/**` requests whose `Origin` does not
  match the request host/proto (using `X-Forwarded-Host/Proto` behind a proxy)
  or whose `Sec-Fetch-Site` is not `same-origin`. Requests without either
  header (non-browser clients) are allowed. The status page `/api/subscribe`
  proxy applies the same check. The Next apps forward the resolved client IP
  (`X-Forwarded-For`, right-to-left up to `TRUST_PROXY_HOPS`) to the API so
  shared limits apply per browser rather than per Next server container.
- **Reverse proxy trust:** `TRUST_PROXY` defaults to `true` for backwards
  compatibility; reverse proxies must append/overwrite `X-Forwarded-For`
  (nginx `$proxy_add_x_forwarded_for`, Caddy default) and set
  `X-Forwarded-Proto`. Set `TRUST_PROXY=false` if the API is exposed directly
  so clients cannot spoof those headers.

### Status pages

- Branding: logo URL, accent colour, background colour; optional R2 upload.
- Themes: five built-in layouts — `classic` (default, preserves the original
  StaysGreen design), `minimal` (Editorial), `terminal` (ops console), `cards`
  (Bento grid) and `warm` (Aurora). Each is a separate component implementation
  with its own structure and visual identity, and all support light and dark
  mode. `themeMode` is `system` (follows `prefers-color-scheme`), `light` or
  `dark`; the dashboard preview can toggle light/dark independently.
- Shared theme components live in `@staysgreen/status-page-themes` (pure
  presentational props, no fetching/global state). The public statuspage and
  the dashboard designer render the same components with the same data and CSS,
  so the live preview is 1:1; editor hooks keep inline rename, drag/drop and
  add/remove working in every theme.
- Component groups, incident history, announcements, maintenance notices.
- **Incident postmortems:** incidents carry `rootCause` (≤ 500 chars),
  `postmortem` (≤ 20 000 chars, minimal Markdown subset) and
  `postmortemPublishedAt` (non-null = **public**, null = **private**).
  API payloads expose the derived `postmortemVisibility` (`public` | `private`).
  Public postmortems require non-empty text; clearing the body makes it private.
  Private postmortems stay dashboard-only. Public history/feed projections
  (`projectPublicIncident` in `packages/db/src/ops.ts`) never include postmortem
  bodies — only `postmortemPublishedAt`, so public incident entries link to a
  dedicated content page (`/{slug}/postmortems/:incidentId`, or
  `/postmortems/:incidentId` on custom-domain hosts). That page fetches
  `GET /v1/public/status-pages/:slug/postmortems/:incidentId`, which returns
  the body only for public postmortems belonging to monitors published on the
  page (`projectPublicPostmortem` gates private/empty bodies to 404). The RSS
  feed includes the postmortem link, not the body. The shared safe Markdown
  renderer (`packages/ui/src/markdown.tsx`) never uses raw HTML: only headings,
  paragraphs, lists, fenced/inline code, bold/italic, horizontal rules and
  http(s)/mailto links are rendered, with all text escaped by React and unsafe
  link schemes rejected as literal text. The dashboard edits postmortems on a
  dedicated page (`/monitors/:id/incidents/:incidentId/postmortem`) with a
  Markdown toolbar, split live preview, and public/private visibility picker.
- **Incident update templates:** workspace-scoped `incident_templates`
  (`name`, `defaultStatus`, `message`; unique per workspace) with CRUD at
  `/v1/incident-templates` (viewer read, write roles mutate, audit entries).
  `GET /v1/incident-templates/suggestions` serves built-in starter wording for
  one-click creation; the dashboard quick-picks templates (or starters) in the
  incident timeline composer and prefills status + message, still editable.
- **Automatic maintenance announcements:** the monitor worker detects active
  maintenance occurrences and endpoint transitions on every scheduler tick.
  A `maintenance_notices` row per (window, occurrence) is inserted with
  `ON CONFLICT DO NOTHING` (unique key makes start announcements idempotent
  across workers and weekly recurrences); `resolved_at` is stamped atomically
  for the end notice. Status pages expose a start/completed entry in the public
  history timeline and RSS feed (start + end items), and confirmed subscribers
  of affected pages receive one start e-mail and one completion e-mail per
  occurrence. Per-page `autoAnnounceMaintenance` (default **true**,
  backwards-compatible opt-out) disables notices/feed items/e-mails for that
  page. Only pages containing at least one monitor in the window scope are
  affected (NULL/empty window scope = all workspace monitors).
- Custom domains are DNS-verified before they resolve.
- Degraded monitors render as `degraded` rows with amber badges, component
  groups derive `degraded` when any member is degraded (maintenance still
  silences; down wins), and the page banner distinguishes degraded performance
  from outages/maintenance. Recent-check bars colour slow-but-OK checks amber;
  the 90-day history bars stay availability-based (`ok/total`), since slow
  checks are successful availability checks. Public JSON includes incident
  `kind` and check `slow` flags.
- Per-page component overrides: `status_page_monitors.display_name` and
  `description` (validated on the status-page PATCH save, max 100/500 chars,
  blank clears). Public JSON, HTML, history, incidents and feeds use the
  override with fallback to `monitors.name`; the designer edits them under
  **Monitor overrides**.
- Group status is derived by a pure helper from member states (up, down,
  degraded, paused, pending, maintenance, unknown) into operational /
  degraded / partial outage / major outage / maintenance labels and badges;
  maintenance silences members and down/degraded take precedence. The public
  API projects the same `status` on each group.
- RSS 2.0 and Atom 1.0 feeds at `/{slug}/feed.xml`, `/{slug}/atom.xml`
  (custom-domain `/feed.xml` and `/atom.xml`; API
  `GET /v1/public/status-pages/:slug/feed` and `/atom`). Feeds include the 30
  most recent incidents (open + resolved, stable guid = incident id; including
  root cause and public postmortem links but never postmortem bodies),
  published maintenance notices (start/end items), active/upcoming maintenance
  occurrences (upcoming follows the page's `showUpcomingMaintenance` toggle),
  timeline updates as entries (also embedded in the incident description) and
  the page announcement. Ordering is deterministic, guids/dates are stable,
  XML is escaped, and responses carry explicit XML content types,
  `Cache-Control: public, max-age=60` and `Access-Control-Allow-Origin: *`.
  Maintenance projection uses pure helpers in
  `packages/db/src/maintenance.ts` (`currentMaintenanceOccurrence`,
  `listMaintenanceOccurrences`).
- Embeddable status badges (including `degraded`, copy-ready badge + RSS/Atom
  snippets) and a public JSON summary.
- Status page themes: five built-in layouts — `classic` (default, preserves the
  original StaysGreen design), `minimal` (Editorial), `terminal` (ops console),
  `cards` (Bento grid) and `warm` (Aurora). Each is a separate component
  implementation with its own structure and visual identity, and all support
  light and dark mode. `themeMode` is `system` (follows
  `prefers-color-scheme`), `light` or `dark`; the dashboard preview can toggle
  light/dark independently. Shared theme components live in
  `@staysgreen/status-page-themes` (pure presentational props, no
  fetching/global state); public SSR pages and the live designer preview render
  the same components with the same data and CSS, and editor hooks keep inline
  rename, drag/drop and add/remove working in every theme. Theme footer links
  include RSS, Atom and status badge.

## 3. Repository layout

```
staysgreen/
├── LICENSE                     # Elastic License 2.0
├── CLA.md                      # Contributor License Agreement
├── CONTRIBUTING.md
├── ARCHITECTURE.md             # this file
├── AGENTS.md                   # contributor/agent conventions
├── docker-compose.yml          # local development: PostgreSQL + Redis
├── docker-compose.prod.yml     # self-host stack: db + api + worker + web apps
├── Dockerfile                  # API image (monorepo-aware)
├── apps/
│   ├── api/                    # Hono backend; applies migrations on startup
│   │   └── src/mcp/            # MCP server, OAuth/PAT auth, tools, extension contract
│   ├── dashboard/              # Next.js authenticated dashboard
│   ├── statuspage/             # Next.js public status pages
│   └── monitor/                # check worker + DB-driven scheduler
├── scripts/
│   ├── backup.sh               # pg_dump wrapper (Compose or direct DATABASE_URL)
│   ├── restore.sh              # psql restore with confirmation + single transaction
│   ├── upgrade.sh              # backup → pull → pin → up --wait upgrade helper
│   ├── loadtest.js             # k6 load test (health/public/auth scenarios + thresholds)
│   └── scripts.test.mjs        # node:test coverage for the shell scripts
├── packages/
│   ├── db/                     # Drizzle schema, client, migrations, SQL helpers
│   ├── mailer/                 # shared nodemailer wrapper
│   ├── notifications/          # shared Slack/Telegram/Discord/webhook/ntfy/Gotify/Teams/PagerDuty senders
│   ├── schedule/               # pure cron/DST + push start/finish state helpers
│   ├── status-page-themes/     # shared public status page themes + registry
│   └── ui/                     # shared design system (Tailwind v4 + shadcn components)
└── docs/
    ├── API.md                  # REST API guide (quickstart, scopes, curl)
    ├── http-checks.md          # HTTP check + structured response assertion reference
    ├── openapi.json            # OpenAPI 3.1 source, served at /openapi.json
    ├── self-hosting.md
    ├── performance.md
    ├── accessibility.md
    └── screenshots/
```

`packages/queue` (a BullMQ wrapper) exists only for future scale-out and is
not used by the apps.

## 4. Migration strategy

1. Change the schema in `packages/db/src/schema/`.
2. Run `pnpm db:generate`; commit the generated SQL under
   `packages/db/drizzle/`.
3. The API calls `migrateDb()` on startup, tracked in the
   `_monitoring_oss_migrations` table. The historical table name is kept for
   compatibility.
4. Self-hosters only need `docker compose ... up`; there is no manual
   migration step.

## 5. Memory and performance targets

- Hono keeps dependency and per-request overhead low compared with Express.
- Drizzle has no query-engine binary; memory is essentially the `pg` driver
  plus schema metadata.
- Rules:
  - pino for structured logs; no `console.log`.
  - Caches/limiter state are bounded (LRU/TTL or PostgreSQL); no unbounded
    `Map`s. Shared rate-limit buckets are pruned hourly and auth events follow
    audit retention.
  - Check results are persisted and pruned; no unbounded in-memory history.
  - Images use `node:26-alpine` and `NODE_ENV=production`.
  - Workers are separate processes from the API and scale independently.
  - Runtime tuning: `DB_POOL_MAX` (default 10 per API/worker process),
    `SCHEDULER_SCAN_INTERVAL_MS` (default 5000) and `SCHEDULER_BATCH_SIZE`
    (default 50). See `docs/performance.md` for budgets, measurement and the
    `scripts/loadtest.js` k6 load test.
- Target: an idle API process stays well under ~60 MB RSS.

## 6. Testing strategy

- **Unit/integration:** Vitest. API tests use Hono's `app.request()` without a
  real HTTP server. Repositories are faked (`fakeRepos` in `app.test.ts`), so
  route handlers remain pure and fast to test. Dashboard onboarding-progress
  and monitor-template prefill helpers are unit-tested with Vitest without a
  DOM (`apps/dashboard/src/lib/*.test.ts`). MCP tests cover protocol
  headers/origin/auth errors, scope and workspace isolation, secret redaction,
  destructive confirmation state, OAuth PKCE/refresh reuse and extension hooks.
- **Security hardening tests:** shared limiter algorithm + atomic DB mapping,
  login brute-force key combination/reset/audit events, security header/HSTS
  middleware, client IP resolution and dashboard/status-page CSRF checks.
- **Coverage:** v8 provider. Thresholds enforced in CI:

  | Metric | Threshold |
  |---|---|
  | Lines / Statements | ≥ 80% |
  | Functions | ≥ 75% |
  | Branches | ≥ 70% |

- **Database-backed paths:** exercised in CI with a PostgreSQL service
  container. Raw SQL results are mapped field-by-field; `sum()` and bigints
  come back as strings and are converted explicitly.
- **Worker checks:** `apps/monitor` tests spin real local HTTP/TCP servers on
  ports 39001+ instead of globally mocking the network.
- **E2E:** Playwright (`apps/dashboard/e2e`) against a live stack via
  `E2E_DASHBOARD_URL`, `E2E_STATUSPAGE_URL` and `E2E_API_URL`. Plain-HTTP local
  stacks need `COOKIE_SECURE=false` or login breaks. The suite includes an
  axe-core accessibility audit (`accessibility.spec.ts`, light/dark/mobile +
  keyboard dialogs — see `docs/accessibility.md`) and covers the full user
  flow, MCP OAuth/PAT flows (when `MCP_ENABLED=true`), status-page
  subscriptions, maintenance windows (including public upcoming/suppression
  state), monitor import/export + bulk actions, notification-channel test-send
  errors and component-group reordering, plus a dependency-free
  accessibility/layout smoke. Stack requirements and per-spec notes live in
  [`apps/dashboard/e2e/README.md`](apps/dashboard/e2e/README.md).

## 7. License and contributions

- **License:** Elastic License 2.0. Free to use, modify and self-host for
  personal or commercial purposes. Providing the software to third parties as
  a hosted or managed service is reserved by the licensor.
- **CLA:** contributors grant the licensor the right to use contributions
  under any license, keeping the door open for future dual-licensing.
- **Trademark:** the StaysGreen name and logo are not covered by the code
  license; see [TRADEMARK.md](TRADEMARK.md).

## 8. Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | Monorepo, core schema, API with auto-migrations, CI | Done |
| 2 | Monitoring worker (HTTP/TCP), incidents, e-mail/webhook notifications | Done |
| 3 | Dashboard, registration, teams, GitHub OAuth | Done |
| 4 | SSR status pages, custom domains, RSS, subscriptions, badges | Done |
| 5 | Private `ee/` edition (billing, admin) and production deployment | Private repo |

## 9. Self-hosting and deployment

The public repository ships a production Compose stack with PostgreSQL, the
API, the worker and both Next.js apps. Application images are published to
GitHub Container Registry (`ghcr.io/staysgreen/*`, amd64 + arm64) by the
tag-triggered `Release` workflow, and the Compose stack pulls them using the
`STAYSGREEN_VERSION` tag from `.env`; `docker-compose.build.yml` is an optional
override for building from source. The API applies migrations on startup; the
worker waits for the API to become healthy. Operational helpers in `scripts/`
cover timestamped gzip backups (`backup.sh`), confirmed transactional restores
(`restore.sh`) and guided upgrades with pre-upgrade backups and pinned
`STAYSGREEN_VERSION` (`upgrade.sh`). See
[docs/self-hosting.md](docs/self-hosting.md) for the full guide,
[docs/performance.md](docs/performance.md) for performance/load testing, and
[docs/releasing.md](docs/releasing.md) for the release process.

Deployment-specific infrastructure (host names, credentials, the commercial
edition) lives outside this repository. Keep the public tree self-hostable
end-to-end.
