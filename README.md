<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo/wordmark-inverse.svg" />
  <img src="brand/logo/wordmark.svg" alt="StaysGreen" width="300" />
</picture>

**Self-hosted uptime monitoring and public status pages.**

HTTP, TCP, ping, DNS, SSL, gRPC, WebSocket, WHOIS, SMTP and heartbeat monitors · incidents · alerts · status pages

[Website](https://staysgreen.com) · [Self-hosting guide](docs/self-hosting.md) · [API guide](docs/API.md) · [OpenAPI](docs/openapi.json) · [Architecture](ARCHITECTURE.md) · [Accessibility](docs/accessibility.md)

</div>

---

> [!NOTE]
> StaysGreen is **source-available** under the [Elastic License 2.0](LICENSE).
> You can use, modify and self-host it for free, including for commercial
> purposes. You may **not** offer it to third parties as a hosted or managed
> service. The only official hosted service is **StaysGreen Cloud** at
> <https://staysgreen.com>.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png" />
  <img src="docs/screenshots/home-light.png" alt="StaysGreen dashboard: monitor list with up, down and paused checks" />
</picture>

## Features

**Monitoring**

- HTTP(S) checks with custom method, headers, body, status-code assertions
  (`200`, `2xx`, `200-299`, …), keyword matching, structured response
  assertions (JSON path, response headers, body regex, body size) and redirect
  following — see [docs/http-checks.md](docs/http-checks.md)
- TCP port, ICMP ping, DNS record and SSL-certificate expiry checks
- gRPC health checks (`grpc.health.v1.Health/Check`, optional service name and
  TLS), WebSocket opening-handshake checks (`ws://`/`wss://`, custom headers),
  WHOIS domain-expiry checks (reminder window, stored expiry) and SMTP
  handshake checks (220 greeting, EHLO, optional STARTTLS)
- Push / heartbeat monitors (dead-man's switch) for cron jobs and background
  workers, with optional 5-field cron schedules in any IANA timezone (late only
  after an expected run is missed by grace) and start/finish lifecycle
  heartbeats with max run duration and recorded run durations
- Per-monitor intervals, timeouts, failure thresholds and grace periods
- Response-time degradation alerts: slow-but-successful checks flip a monitor
  to `degraded` (performance incident) after a configurable threshold and
  consecutive count
- Regional multi-probe monitoring: `PROBE_REGION` workers in multiple regions and a per-monitor `minFailedRegions` confirmation threshold to avoid single-region false positives
- Monitor detail analytics: response-time trend (hourly rollup averages + p95
  and slow-check markers from retained raw checks, with the degraded
  response-time threshold reference line), 90-day uptime heatmap and incident
  duration/MTTR summary
- Monitor templates: website uptime, API health endpoint, TCP service, SSL
  certificate expiry, DNS record and heartbeat/cron presets
- Import / export, bulk actions, search, filters and a command palette

**Incidents and alerting**

- Automatic availability and performance (degraded) incident detection,
  timeline updates, acknowledgement notes and resolution
- Root-cause summaries and Markdown postmortems (dedicated editor page with
  live preview), public/private visibility and a dedicated postmortem content
  page linked from public incident entries
- Reusable workspace incident-update templates (with built-in starter
  suggestions) for quick-pick status-page updates
- Maintenance windows that suppress alerts while work is in progress, with
  automatic start/completed notices on status pages, RSS feeds and subscriber
  e-mails (opt-out per status page)
- Per-monitor alert snooze / mute (15 minutes – 30 days) with reason, live
  countdown and automatic expiry — checks and incidents keep running
- Alert reminders for unacknowledged incidents plus a per-monitor escalation
  channel notified with the first reminder
- E-mail, Slack, Telegram, Discord, generic webhook, ntfy, Gotify, Microsoft Teams and PagerDuty channels
- Branded HTML + plain-text e-mails, SMTP test-send, and a workspace suppression list (manual + automatic on hard bounces)
- Per-channel delivery preference (`all`, `down_only`, `recovery_only`)
- HMAC-SHA256 signed webhooks (`X-Monitoring-Signature`)
- Bounded exponential-backoff retries with jitter, 429 `Retry-After` handling and no retry on permanent 4xx
- Secret fields redacted from API responses, MCP output and audit logs
- Delivery history with sanitized errors, HTTP status/duration and manual retry
- Weekly digest e-mails

**Public status pages**

- Server-side rendered, fast and SEO-friendly
- Five distinct themes (Classic, Editorial, Terminal, Bento, Aurora) with light/dark support and a live 1:1 preview in the designer
- Component groups with aggregate status labels (operational, degraded, partial outage, major outage, maintenance)
- Per-page component display name and description overrides
- Incident history with timeline updates, announcements and maintenance notices
- Dedicated public postmortem content pages linked from incident history
  (each postmortem is marked private or public)
- Custom domains with DNS verification
- Logo and colour branding
- RSS 2.0 and Atom 1.0 feeds including incidents, updates, announcements and maintenance windows
- E-mail subscriptions with double opt-in and one-click unsubscribe
- Dashboard subscriber administration per status page: search/filter/pagination, counts, CSV export, resend confirmation, manual unsubscribe and delete
- Degraded-state banner, row/group badges and amber slow-check bars
- Embeddable status badges (operational, degraded, down, maintenance) with copy-ready badge and feed snippets

**REST API**

- Scoped personal access tokens (`sg_pat_…`) with hashed storage, optional
  expiry and workspace pinning; manage them in **Settings → API tokens**
- Scope presets and custom scopes capped by workspace roles
- OpenAPI 3.1 specification served at `GET /openapi.json` with a curl
  quickstart in [docs/API.md](docs/API.md)
- Public status-page summary/history/RSS/Atom/badge JSON endpoints and authless
  push-heartbeat URLs

**Teams and operations**

- Workspaces with owner / admin / member / viewer roles
- First-run setup checklist derived from live workspace data (monitor,
  notification channel, status page, teammate invite), dismissible per workspace
- E-mail invites, GitHub OAuth login, revocable sessions
- Password reset and e-mail verification flows (generic responses, single-use hashed tokens, all-session revocation)
- Optional TOTP two-factor authentication with a locally rendered QR code, single-use recovery codes and a short-lived login challenge
- Workspace configuration export/import (versioned JSON, secret redaction with
  explicit opt-in, dry-run preview, transactional conflict-aware apply) under
  Settings → Import & export
- Audit log, workspace lifecycle and ownership transfer
- MCP server for AI agents (opt-in): scoped personal access tokens and OAuth 2.1, ~50 tools, resources and prompts, per-call audit
- Database-driven scheduler (no Redis/BullMQ required for checks)
- Shared PostgreSQL rate limiting, login brute-force lockout and audit events
- Security headers/CSP/HSTS, CSRF-guarded dashboard proxy routes
- Worker heartbeat self-monitoring: dashboard stale-worker banner, System health page (workers, DB ping, check backlog) and one-shot owner/admin alerts on stale/recovery
- Migrations applied automatically on API startup
- Dark mode, responsive UI and WCAG 2.2 AA accessibility (axe-checked in E2E)

## Quick start (Docker)

Requirements: Docker with Compose v2.

```bash
git clone https://github.com/staysgreen/staysgreen.git
cd staysgreen

cp .env.example .env
# Set at least POSTGRES_PASSWORD and JWT_SECRET in .env:
#   openssl rand -hex 32
# Optionally pin STAYSGREEN_VERSION in .env (default: latest).

docker compose -f docker-compose.prod.yml up -d
```

This pulls the published application images from GitHub Container Registry. To
build them from source instead, see the
[self-hosting guide](docs/self-hosting.md#2-start-the-stack).

| Service      | URL                   |
| ------------ | --------------------- |
| Dashboard    | http://localhost:3001 |
| Status pages | http://localhost:3002 |
| API          | http://localhost:3000 |

Open the dashboard and create the first account. Once the stack is running:

```bash
./scripts/backup.sh                 # timestamped gzip SQL backup in backups/
./scripts/upgrade.sh --version 0.2.0
```

See the [self-hosting guide](docs/self-hosting.md) for reverse proxy, TLS,
custom domains, SMTP, OAuth, [backups and restore](docs/self-hosting.md#9-backups-and-restore),
[upgrades and rollback](docs/self-hosting.md#10-upgrades-and-rollback), and
[performance/load testing](docs/performance.md).

## Development

Requirements: Node.js ≥ 26 and pnpm 12.

```bash
pnpm install
docker compose up -d          # local PostgreSQL + Redis
cp .env.example .env
pnpm dev                      # API :3000, dashboard :3001, statuspage :3002
```

Useful commands:

```bash
pnpm typecheck                # all workspace projects
pnpm test                     # script checks + unit/integration tests + coverage
pnpm test:scripts             # shell script tests only (node:test)
pnpm build                    # production builds
pnpm db:generate              # generate SQL after schema changes
pnpm --filter @staysgreen/api test
```

Load testing uses the k6 script in [`scripts/loadtest.js`](scripts/loadtest.js);
see [docs/performance.md](docs/performance.md) for budgets and usage.

## Configuration

Everything is configured through environment variables; every integration is
optional and degrades gracefully when unset. Copy [`.env.example`](.env.example)
and see [docs/self-hosting.md](docs/self-hosting.md) for the full reference.

Highlights:

- `DATABASE_URL`, `JWT_SECRET` — required
- `PROBE_REGION` (optional, worker) — enables regional multi-probe mode for that worker (e.g. `eu-west`); unset keeps single-worker behavior. Pair with each monitor's "Confirming regions" (`minFailedRegions`) setting
- `STATUSPAGE_PUBLIC_URL` — absolute public URL of the status-page app
- `SMTP_*` — e-mail notifications, invites, digests, subscriptions, password resets and e-mail verification
- `DASHBOARD_URL` — public dashboard URL used in password-reset/verification e-mails and OAuth redirects
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — GitHub OAuth login
- `R2_*` — status-page logo uploads (Cloudflare R2 / S3-compatible)
- `TELEGRAM_BOT_TOKEN` — Telegram notifications
- `MCP_ENABLED` + `MCP_PUBLIC_URL` — MCP server for AI agents (disabled by default)
- `PRIMARY_STATUSPAGE_DOMAINS` — hosts served by the status-page app itself
- `DB_POOL_MAX`, `SCHEDULER_SCAN_INTERVAL_MS`, `SCHEDULER_BATCH_SIZE` —
  database pool and worker scheduler tuning (see [docs/performance.md](docs/performance.md))
- `TRUST_PROXY`, `TRUST_PROXY_HOPS`, `HSTS_*` — reverse-proxy trust and HSTS
- `RATE_LIMIT_*`, `LOGIN_*` — shared rate limits and login lockout policy
- `WORKER_STALE_SECONDS` — stale-worker threshold and self-monitoring alerts (default 120)

## Architecture

The monorepo contains four apps (`api`, `monitor`, `dashboard`, `statuspage`)
and shared packages (`db`, `mailer`, `notifications`, `status-page-themes`,
`ui`). The API is a Hono
service; the worker uses a PostgreSQL-backed scheduler with
`FOR UPDATE SKIP LOCKED`; both frontends are Next.js apps with standalone
output. See [ARCHITECTURE.md](ARCHITECTURE.md) for the design decisions,
[docs/API.md](docs/API.md) for the REST API and
[AGENTS.md](AGENTS.md) for contributor conventions.

## Contributing

See [docs/accessibility.md](docs/accessibility.md) for the accessibility audit
scope, automated axe checks and known limitations.

Bug reports, feature requests and pull requests are welcome. Read
[CONTRIBUTING.md](CONTRIBUTING.md) first — the first pull request requires a
one-line [CLA](CLA.md) sign-off.

## Security

Please do not open public issues for security problems. See
[SECURITY.md](SECURITY.md).

## License and trademark

- **Code:** [Elastic License 2.0](LICENSE). Free to self-host; hosted/managed
  service rights are reserved by the licensor, Uğur Demirel.
- **Name and logo:** the StaysGreen name and logo are trademarks of the
  licensor. See [TRADEMARK.md](TRADEMARK.md) for what you may and may not do.
- **Official hosted service:** [StaysGreen Cloud](https://staysgreen.com).
