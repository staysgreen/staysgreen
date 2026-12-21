# Self-hosting StaysGreen

This guide covers a production deployment with Docker Compose. For local
development, see the [README](../README.md#development).

## Requirements

- A Linux host with Docker Engine and Compose v2
- At least 1 GB RAM and 1 vCPU for a small deployment (2 GB recommended)
- A domain name if you want HTTPS and public status pages
- Optional: an SMTP server, GitHub OAuth app, Cloudflare R2 bucket, Telegram
  bot

## 1. Configure

```bash
git clone https://github.com/staysgreen/staysgreen.git
cd staysgreen
cp .env.example .env
```

Edit `.env` and set at least:

```dotenv
POSTGRES_PASSWORD=<a long random password>
JWT_SECRET=<openssl rand -hex 32>
```

`STAYSGREEN_VERSION` selects the application image tag (default `latest`). For
predictable upgrades, pin an exact release such as `STAYSGREEN_VERSION=0.2.0`.

Operational helper scripts live in `scripts/`: `backup.sh`, `restore.sh` and
`upgrade.sh` (sections 9 and 10), plus `loadtest.js` for k6
(see [performance.md](performance.md)).

`DATABASE_URL` in `.env.example` points at `localhost` for development; the
production Compose file overrides the host to the `postgres` service, so you
do not need to change it.

### Retention

The worker prunes stored history daily. Raw checks use each workspace's
`retention_days` override falling back to `CHECKS_RETENTION_DAYS` (default 14);
audit logs use `AUDIT_LOG_RETENTION_DAYS` (default 90); notification delivery
history (including sanitized payload snapshots) uses
`NOTIFICATION_DELIVERY_RETENTION_DAYS` (default 30). Setting a value to `0`
disables that prune task.

## 2. Start the stack

```bash
docker compose -f docker-compose.prod.yml up -d
```

This pulls the published application images from GitHub Container Registry
(`ghcr.io/staysgreen/*`) and starts:

| Service | Default port | Purpose |
|---|---|---|
| `postgres` | internal | Database (not published) |
| `redis` | internal | Optional cache/readiness ping |
| `api` | 3000 | Hono API; applies migrations on startup |
| `monitor` | — | Check worker + scheduler |
| `dashboard` | 3001 | Authenticated dashboard |
| `statuspage` | 3002 | Public status pages |

To build the application images from source instead of pulling them, add the
build override:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.build.yml up -d --build
```

Check health:

```bash
docker compose -f docker-compose.prod.yml ps
curl -fsS http://localhost:3000/health
docker compose -f docker-compose.prod.yml logs -f api monitor
```

Open <http://localhost:3001>, create the first account, and add a monitor.

> The first account is a normal account with its own personal workspace. There
> is no built-in "admin" account; workspace roles are managed per workspace.

### Monitoring behavior

Each monitor's retry/failure threshold controls how many consecutive failed
checks are needed before it is marked `down`. You can also enable optional
response-time degradation alerts on HTTP/TCP/ping/SSL/DNS monitors: set a slow
threshold in milliseconds (50–60,000, empty = disabled) and how many
consecutive slow-but-successful checks (1–10, default 3) should flip the
monitor to `degraded` and open a performance incident. A normal/fast success
returns the monitor to `up` and resolves the performance incident; slow checks
still count as available for uptime. Heartbeat (push) monitors do not report a
response time and ignore this setting.

## 3. Put it behind HTTPS

Terminate TLS at a reverse proxy and forward the original `Host` header. The
status-page app uses the host to decide whether it is serving a primary host or
a custom status-page domain.

### Caddy (automatic HTTPS)

```caddyfile
app.example.com {
    reverse_proxy 127.0.0.1:3001
}

status.example.com {
    reverse_proxy 127.0.0.1:3002
}

# Only if you want to expose the API directly (OAuth callbacks, public API):
api.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name app.example.com;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 443 ssl http2;
    server_name status.example.com;

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Then set in `.env` and restart:

```dotenv
STATUSPAGE_PUBLIC_URL=https://status.example.com
PRIMARY_STATUSPAGE_DOMAINS=status.example.com
COOKIE_SECURE=true
```

```bash
docker compose -f docker-compose.prod.yml up -d
```

If you use plain HTTP locally, set `COOKIE_SECURE=false`; otherwise the login
cookie is marked `Secure` and the browser will not send it.

### Security headers, CSRF and rate limiting

The API, dashboard and status page send security headers automatically
(`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`,
`X-Frame-Options`, CSP, and HSTS over HTTPS). The CSP allows Next.js's inline
SSR hydration scripts/styles (`'unsafe-inline'`), which is required for Next.js
without nonce wiring; everything else is locked to `'self'` (plus HTTPS/HTTP
logo images on status pages). Full status pages and the dashboard deny
framing; embeddable badge SVGs still work as `<img>` embeds.

HSTS and client-IP-aware rate limits depend on the proxy forwarding headers:

- `Host` (and `X-Forwarded-Proto: https`) so HSTS is emitted and CSRF origin
  checks match the browser's URL. Caddy does this automatically; the nginx
  examples above set both.
- `X-Forwarded-For` so clients are rate-limited individually. nginx's
  `$proxy_add_x_forwarded_for` appends the peer address; the app counts from
  the right (`TRUST_PROXY_HOPS=1` by default). Set `TRUST_PROXY_HOPS=2` when a
  CDN sits in front of your proxy. Set `TRUST_PROXY=false` only if the API is
  directly exposed (no proxy), so clients cannot spoof forwarded headers.

Rate limits are stored in PostgreSQL (`rate_limit_buckets`) and shared by all
API replicas. Defaults and knobs:

| Setting | Default | Purpose |
|---|---|---|
| `RATE_LIMIT_SUBSCRIBE_PER_MINUTE` | `10` | Public subscription requests per IP |
| `RATE_LIMIT_PUBLIC_PER_MINUTE` | `600` | Public reads, confirm/unsubscribe and custom-domain lookups per IP |
| `RATE_LIMIT_AUTH_PER_MINUTE` | `30` | Login/register/OAuth attempts per IP |
| `LOGIN_MAX_FAILURES` | `5` | Failures per (e-mail, IP) pair before lockout |
| `LOGIN_EMAIL_MAX_FAILURES` | `20` | Failures per e-mail across IPs |
| `LOGIN_IP_MAX_FAILURES` | `30` | Failures per IP across e-mails |
| `LOGIN_FAILURE_WINDOW_MINUTES` | `15` | Fixed window for all login counters |
| `RATE_LIMIT_RETENTION_HOURS` | `24` | Worker bucket cleanup (`0` disables) |
| `HSTS_MAX_AGE_SECONDS` | `15552000` | HSTS max-age over HTTPS (`0` disables) |
| `HSTS_INCLUDE_SUBDOMAINS` | `true` | Append `includeSubDomains` |

Login lockouts are time-limited (fixed window, never permanent) and IP-aware:
a low per-(e-mail, IP) threshold stops one attacker without blocking the
victim from another IP, while higher e-mail/IP thresholds slow distributed
guessing. A successful login resets the pair and e-mail counters (the IP bucket only
refunds that successful attempt's own slot, so earlier IP abuse counts persist
until their window expires). Failed, locked, rate-limited and successful auth
attempts are recorded in `auth_events` (pruned with
`AUDIT_LOG_RETENTION_DAYS`). Password-reset, e-mail-verification (verify and
resend) and 2FA challenge verification endpoints share the same per-IP auth
limiter bucket as login/register/OAuth. All 429 responses include
`Retry-After`.

## 4. Custom status-page domains

Status pages can be styled with five built-in themes (Classic, Editorial,
Terminal, Bento and Aurora), each supporting light and dark mode; choose the
theme and default appearance in the dashboard designer's live preview.

1. In the dashboard, add the domain to a status page. StaysGreen shows a TXT
   record name/value.
2. Create the TXT record at `_monitoring-verify.<domain>` with the exact token
   shown.
3. Click **Verify**.
4. Point the domain (CNAME or A/AAAA) at your reverse proxy.
5. Make sure the proxy accepts that hostname and forwards it to the
   `statuspage` service (port 3002). With Caddy, a catch-all or on-demand TLS
   block works; with nginx, add a `server_name` for the domain.

Only DNS-verified domains are served. The API resolves custom hosts via
`GET /v1/public/domains/:host`.

### Status-page content, feeds and embeds

The dashboard status-page designer includes **Monitor overrides** to set an
optional public display name and short description per attached component.
Blank fields fall back to the monitor's own name; overrides are used on the
public page, incident history and syndication feeds. Component groups show an
accessible aggregate status label (operational, degraded, partial outage,
major outage or maintenance) derived from their member monitors.

Every status page exposes both RSS 2.0 and Atom 1.0 feeds:

| Location | RSS 2.0 | Atom 1.0 |
|---|---|---|
| Primary status host | `/{slug}/feed.xml` | `/{slug}/atom.xml` |
| Custom domain | `/feed.xml` | `/atom.xml` |
| API (JSON host) | `GET /v1/public/status-pages/:slug/feed` | `GET /v1/public/status-pages/:slug/atom` |

Feeds contain the 30 most recent incidents with stable guids, incident
timeline updates (both as entries and in the incident description), the page
announcement and active/upcoming maintenance windows. Upcoming maintenance is
included only when **Show upcoming maintenance** is enabled for the page;
active maintenance is always included. Responses use the standard XML content
types, `Cache-Control: public, max-age=60` and
`Access-Control-Allow-Origin: *`, so feed readers and embedded widgets can
fetch them without authentication. Set `STATUSPAGE_PUBLIC_URL` so feed
self-links and guids resolve to absolute URLs; the page also advertises both
feeds via `<link rel="alternate">` metadata and the dashboard's **Embed badge
& feeds** dialog provides copy-ready RSS/Atom URLs.

## 5. E-mail (recommended)

Without SMTP, everything still works except outbound e-mail: invites, weekly
digests, incident notifications, password-reset links, e-mail verification
links and status-page subscription e-mails are skipped (with a warning in the
logs). Password-reset requests still answer with the same generic response and
the dashboard explains that e-mail delivery is not configured.

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=apikey
SMTP_PASS=secret
SMTP_FROM="StaysGreen <no-reply@example.com>"
DASHBOARD_URL=https://app.example.com
STATUSPAGE_PUBLIC_URL=https://status.example.com
```

`DASHBOARD_URL` is the public base URL of the dashboard and is used for
password-reset and e-mail-verification links (as well as the post-OAuth
redirect); set it to your public dashboard URL so links are clickable.
`STATUSPAGE_PUBLIC_URL` is required for clickable confirm/unsubscribe links in
subscriber e-mails. Restart the API and worker after changing SMTP settings.

Alert snooze, reminders and escalation are configured per monitor in the
dashboard (no extra environment variables). While a monitor is snoozed, checks,
incidents and status pages keep updating but notifications are suppressed until
the snooze expires or is cleared. Reminder intervals and max reminder counts
are bounded; the optional escalation channel is a workspace notification
channel notified with the first reminder. All state lives in PostgreSQL and is
handled by the existing worker — no Redis or extra service is required.

Deliverability tools:

- **Settings → E-mail** shows whether SMTP is configured, sends a branded test
  message to your own account e-mail (audited), and manages the workspace
  **suppression list**. Suppressed addresses are skipped for status-page
  subscriber e-mails, weekly digests and monitor alert e-mails.
- All outgoing messages use the shared branded HTML + plain-text templates in
  `packages/mailer` (invites, digests, monitor alerts, subscriber confirmation
  and incident notices, password reset and verification). Subscriber e-mails
  include `List-Unsubscribe` / `List-Unsubscribe-Post` headers and a visible
  unsubscribe link; the status page handles RFC 8058 one-click
  `POST /unsubscribe/:token`.
- When an SMTP server clearly rejects a recipient permanently at send time
  (for example `550 5.1.1 user unknown`), the worker/API automatically adds a
  `hard_bounce` suppression row so future sends skip that address. Auth,
  connection, policy/relay and temporary 4xx/soft-bounce failures never
  suppress. Limit: asynchronous bounce messages (DSNs sent later to the
  envelope sender) are not processed because StaysGreen has no IMAP/bounce
  mailbox integration — add those addresses to the suppression list manually.
  Suppression is scoped per workspace, not globally across workspaces.

### Password reset and e-mail verification

- **Password reset:** the dashboard login page links to **Forgot password?**
  (`/forgot-password`). Requesting a reset always returns the same generic
  response, whether or not the address exists. Reset links point at
  `/reset-password?token=…`, are valid for 60 minutes, single-use and stored
  only as SHA-256 hashes. Confirming a new password revokes every existing
  session and pending 2FA challenge for the account and records an
  `account.password_reset` audit event in the user's workspaces. Password
  reset never bypasses 2FA or issues a session: signing in afterwards still
  requires the 2FA challenge.
- **E-mail verification:** new password registrations and untrusted OAuth
  signups start unverified and receive a 24-hour single-use link when SMTP is
  configured; signed-in users can resend it from `/verify-email`. Verification
  is informational and **never blocks login or features**. While unverified the
  dashboard shows a non-blocking banner and an account-page badge. The
  migration marks existing accounts as verified, and OAuth signups are marked
  verified when GitHub supplies a primary verified e-mail address (the
  public-profile e-mail fallback stays unverified).

### Incident communication & maintenance notices

- Incidents support a short **root cause** and a **postmortem** (Markdown:
  headings, lists, emphasis, code and http(s)/mailto links; raw HTML is always
  escaped) edited on a dedicated dashboard page with a Markdown toolbar and
  live preview. Each postmortem is marked **Private** (readable only in the
  dashboard; never returned by public APIs/feeds) or **Public** (public
  incident entries link to a dedicated postmortem content page on the status
  site). Postmortem bodies are never inlined into incident history or feeds —
  only public ones are served by the public postmortem endpoint.
- **Settings → Incident templates** stores workspace-scoped status-page
  wording (name, default status, message) with starter suggestions. Templates
  can be quick-picked in the incident timeline composer and remain editable
  before posting.
- When a maintenance window becomes active, the worker automatically publishes
  a notice on affected status pages (history timeline and RSS feed) and e-mails
  confirmed subscribers once per occurrence; a completed notice is published
  when the window ends. Weekly windows are handled per occurrence and multiple
  workers are safe (idempotent inserts/updates). Disable this per status page
  in the designer via **Announce maintenance automatically** (enabled by
  default). E-mails still require SMTP and `STATUSPAGE_PUBLIC_URL`.


## 6. GitHub OAuth (optional)

Create a GitHub OAuth App with the callback URL:

```
https://api.example.com/v1/auth/oauth/github/callback
```

Then set:

```dotenv
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
OAUTH_REDIRECT_BASE=https://api.example.com
DASHBOARD_URL=https://app.example.com
```

The API must be reachable at `OAUTH_REDIRECT_BASE` from the browser for the
callback to work. Existing accounts are matched by e-mail; passwords are not
changed. New OAuth accounts are marked e-mail-verified when GitHub returns a
primary *verified* address; if only the unverified profile e-mail fallback is
available, the account stays unverified and receives a verification link when
SMTP is configured.

## 7. Two-factor authentication (optional, built in)

TOTP two-factor authentication requires **no configuration or external
service**. Users opt in under **Account → Security** in the dashboard: generate
a setup key, scan the locally rendered QR code with any TOTP authenticator app
(1Password, Bitwarden, Google Authenticator, Authy, …), confirm a 6-digit code,
and save the 10 single-use recovery codes shown once. GitHub OAuth sign-ins for
accounts with 2FA enabled also stop at the 2FA challenge.

- Pending login challenges live for 5 minutes, are single-use and lock after 5
  bad code attempts. For multi-instance deployments, also rate-limit
  `/v1/auth/login` and `/v1/auth/2fa/verify` at the reverse proxy.
- Recovery codes are stored as SHA-256 hashes and consumed on use. If a user
  loses both their authenticator and recovery codes, a self-hoster with database
  access can reset their 2FA columns out-of-band (`users.two_factor_secret`,
  `users.two_factor_enabled_at`, `users.two_factor_pending_secret`,
  `users.two_factor_pending_expires_at`, and the user's rows in
  `user_recovery_codes` / `two_factor_challenges`).
- Password reset changes the password and revokes sessions/pending challenges
  but never disables 2FA or issues a session; the next login still requires the
  2FA challenge.

## 8. Telegram and other notification channels (optional)

Telegram notifications use a server-wide bot token:

```dotenv
TELEGRAM_BOT_TOKEN=123456:ABC-DEF...
```

All other channels are configured per workspace in the dashboard
(**Settings → Notification channels**) and need no server environment
variables: Slack, Discord, generic webhooks, ntfy (server URL + topic +
optional token/priority/tags), Gotify (server URL + app token + optional
priority), Microsoft Teams (incoming webhook / Power Automate workflow URL) and
PagerDuty (Events API v2 routing key). Delivery retries network errors, HTTP
5xx and HTTP 429 (honoring `Retry-After`) with bounded exponential backoff and
jitter; permanent 4xx responses are not retried. Saved secret fields are
redacted from API responses and audit logs and can be replaced by entering a
new value when editing a channel.

Status-page logo uploads (Cloudflare R2 or any S3-compatible endpoint):

```dotenv
R2_ACCOUNT_ID=...
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_BUCKET=statuspage-assets
# Optional; without it files are proxied through the API:
# R2_PUBLIC_BASE_URL=https://assets.example.com
```

Unset integrations are disabled cleanly; no startup failure.

## 9. MCP server (optional)

StaysGreen can expose an MCP (Model Context Protocol) server so AI agents can
operate monitors, incidents, status pages, channels, maintenance windows and
workspace settings using scoped credentials. It is **disabled by default**.

```dotenv
MCP_ENABLED=true
# Canonical public URL of the MCP endpoint (required when enabled).
MCP_PUBLIC_URL=https://api.example.com/mcp
# Optional extra origins allowed to make browser-originated /mcp requests.
# MCP_ALLOWED_ORIGINS=https://app.example.com
# MCP_RATE_LIMIT_PER_MINUTE=120
# MCP_MAX_CONCURRENCY=8
# MCP_ACCESS_TOKEN_TTL_SECONDS=3600
# MCP_REFRESH_TOKEN_TTL_DAYS=30
# MCP_DCR_ENABLED=true
# MCP_CIMD_ENABLED=true
# MCP_LOG_RETENTION_DAYS=90
```

What is exposed when enabled:

- `POST /mcp` — stateless Streamable HTTP MCP endpoint implementing protocol
  revision `2026-07-28` only (GET/DELETE return 405; there are no sessions).
- `/.well-known/oauth-protected-resource` — RFC 9728 protected-resource
  metadata pointing at this server's authorization server.
- `/.well-known/oauth-authorization-server` — RFC 8414 OAuth 2.1 metadata
  (authorization code + PKCE S256, refresh-token rotation; optional DCR/CIMD).
- `/oauth/authorize`, `/oauth/token`, `/oauth/revoke`, `/oauth/register`.
- Dashboard **Settings → MCP & AI access**: create/revoke personal access
  tokens, inspect connected OAuth applications and approve OAuth consent.

Authentication:

- **OAuth 2.1** for MCP clients that support remote authorization (consent is
  approved in the dashboard; tokens are bound to the user and optionally one
  workspace, and can span all accessible workspaces).
- **Personal access tokens** created in Settings for clients that only accept
  a bearer header. Tokens are stored hashed and shown once.

Security notes:

- Tokens are scoped (`monitors:*`, `statuspages:*`, `workspace:admin`,
  `secrets:read`, `danger:write`, …), and effective permission is the
  intersection of the token's scopes and the user's current workspace role.
- Secret values (push tokens, webhook URLs/secrets, channel tokens, Teams
  webhook URLs, PagerDuty routing keys, invite links, sensitive HTTP monitor
  headers and request bodies) are redacted in API responses, audit metadata
  and MCP output unless the token has `secrets:read`.
- Destructive tools require `danger:write`, a sufficient role, and
  confirmation (MCP elicitation when supported, otherwise an explicit
  `confirm: true` retry).
- Every MCP tool call is audited. Rate limits and concurrency caps are
  in-process; for multiple API replicas also rate-limit at the reverse proxy.
- Keep `MCP_PUBLIC_URL` on HTTPS and make sure your reverse proxy forwards
  `/mcp`, `/.well-known/*` and `/oauth/*` to the API service. If you configure
  SSE-capable clients/proxies, disable response buffering for `/mcp`
  (`proxy_buffering off` in nginx); the server responds in JSON mode by default.

## 10. Backups and restore

Back up PostgreSQL regularly and test restores. Helper scripts under `scripts/`
use the production Compose stack by default and also support a direct
`DATABASE_URL` for external or managed PostgreSQL.

The Compose project name is `staysgreen` (see `name:` in
`docker-compose.prod.yml`), so
`docker compose -f docker-compose.prod.yml ps` shows containers such as
`staysgreen-postgres-1`, `staysgreen-api-1`, `staysgreen-monitor-1`,
`staysgreen-dashboard-1` and `staysgreen-statuspage-1`. Named volumes are
`staysgreen_pgdata` (PostgreSQL data, mounted at `/var/lib/postgresql`) and
`staysgreen_redisdata`. If you override the project name
(`COMPOSE_PROJECT_NAME`), verify the actual names with
`docker compose -f docker-compose.prod.yml ps` and `docker volume ls`.

### Create a backup

```bash
cd staysgreen
./scripts/backup.sh
```

This runs `pg_dump` inside the `postgres` service with
`--no-owner --no-privileges --clean --if-exists`, writes a timestamped gzip
file under `backups/` (mode `0600`), and prunes old backups. With defaults the
file is named:

```text
backups/staysgreen-backup-20261221-031500.sql.gz
```

Keep the newest **14** backups by default; change the directory, retention
count, Compose file or service with options or environment variables:

```bash
# Keep 30 backups in /var/backups/staysgreen
./scripts/backup.sh --dir /var/backups/staysgreen --retention 30

# Retention 0 disables pruning; --quiet prints only the written path
./scripts/backup.sh --dir /var/backups/staysgreen --retention 0 --quiet

# Different Compose file or service name
./scripts/backup.sh --compose-file /srv/staysgreen/docker-compose.prod.yml --service postgres

# Direct PostgreSQL connection (local pg_dump; no Docker needed)
DATABASE_URL='postgres://user:pass@db.example.com:5432/staysgreen' \
  ./scripts/backup.sh --dir /var/backups/staysgreen
# or: ./scripts/backup.sh --database-url 'postgres://...' --dir ...
```

If `DATABASE_URL` is exported in your shell, the script uses direct mode; pass
`--compose` to force the Compose service. `BACKUP_DIR`, `BACKUP_RETENTION`,
`STAYSGREEN_COMPOSE_FILE`, `POSTGRES_SERVICE`, `DOCKER_BIN`, `PG_DUMP_BIN` and
`GZIP_BIN` are also honored. Run `./scripts/backup.sh --help` for the full
option list.

The dump is plain SQL gzipped; it includes schema, data and the
`_monitoring_oss_migrations` migration table. **Status-page logos uploaded to
Cloudflare R2/S3 are not in PostgreSQL**: back up the bucket separately (via
your R2/S3 versioning or bucket backup). Redis is not a source of truth and
does not need to be backed up. The `staysgreen_pgdata` volume can also be
snapshotted for disaster recovery, but take logical backups with
`scripts/backup.sh` for portable restores and before upgrades.

### Restore a backup

> [!WARNING]
> Restore is destructive: it replaces database objects and data. Stop the
> application services first so nothing writes while the restore runs.

```bash
# 1. Stop the app services but keep PostgreSQL running
docker compose -f docker-compose.prod.yml stop api monitor dashboard statuspage

# 2. Restore (interactive; prompts for confirmation)
./scripts/restore.sh backups/staysgreen-backup-20261221-031500.sql.gz

# Non-interactive restore (e.g. runbook or automation)
./scripts/restore.sh --yes backups/staysgreen-backup-20261221-031500.sql.gz

# 3. Start the stack again
docker compose -f docker-compose.prod.yml up -d
```

The restore script prints the stop warning, requires typing `restore` unless
`--yes` is passed, verifies the gzip archive, and feeds `psql` with
`ON_ERROR_STOP=1 --single-transaction --no-psqlrc`. Any SQL error rolls the
restore back and exits non-zero. Direct mode works the same way with
`DATABASE_URL` / `--database-url` and a local `psql`.

After restoring, the API runs pending migrations automatically on startup. If
you are rolling back across migrations, objects added by newer migrations may
remain; for a clean slate drop and recreate the database before restoring
(with the app services stopped):

```bash
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'dropdb -U "$POSTGRES_USER" --if-exists "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
./scripts/restore.sh --yes backups/staysgreen-backup-YYYYMMDD-HHMMSS.sql.gz
```

Test restores into a scratch database or volume periodically, not only when
production is broken.

### Scheduled backups

The backup script works for cron/systemd: Docker Compose reads `.env` from the
repository directory, and the backup directory is created if missing. Make
sure the scheduled user can run Docker (or use root/a dedicated user in the
`docker` group).

Cron example (daily at 03:15 UTC, keeps the default 14 backups):

```cron
15 3 * * * cd /opt/staysgreen && ./scripts/backup.sh --dir /var/backups/staysgreen >> /var/log/staysgreen-backup.log 2>&1
```

systemd units in `/etc/systemd/system/`:

```ini
# staysgreen-backup.service
[Unit]
Description=StaysGreen PostgreSQL backup
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
WorkingDirectory=/opt/staysgreen
ExecStart=/opt/staysgreen/scripts/backup.sh --dir /var/backups/staysgreen --retention 14
# Optional: run as a non-root user that can access Docker.
# User=staysgreen
```

```ini
# staysgreen-backup.timer
[Unit]
Description=Daily StaysGreen PostgreSQL backup

[Timer]
OnCalendar=*-*-* 03:15:00 UTC
Persistent=true
RandomizedDelaySec=300

[Install]
WantedBy=timers.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now staysgreen-backup.timer
systemctl list-timers staysgreen-backup.timer
journalctl -u staysgreen-backup.service
```

### Configuration export & migration

Full backups remain the right tool for disaster recovery. To copy or restore
workspace configuration between instances (or keep it in version control),
owners and admins can use **Settings → Import & export** in the dashboard, or
the API directly:

```bash
# Safe-to-share export (secrets redacted)
curl -fsS -H "Authorization: Bearer $TOKEN" -H "x-workspace-id: $WS" \
  https://api.example.com/v1/workspace-config/export > workspace-config.json

# Full migration export (includes credentials; keep the file private)
curl -fsS -H "Authorization: Bearer $TOKEN" -H "x-workspace-id: $WS" \
  "https://api.example.com/v1/workspace-config/export?includeSecrets=true" \
  > workspace-config-secrets.json

# Preview without writing, then apply
curl -fsS -X POST -H "Authorization: Bearer $TOKEN" -H "x-workspace-id: $WS" \
  -H "content-type: application/json" \
  --data-binary @workspace-config-secrets.json \
  "https://api.example.com/v1/workspace-config/import?dryRun=true"
curl -fsS -X POST -H "Authorization: Bearer $TOKEN" -H "x-workspace-id: $WS" \
  -H "content-type: application/json" \
  --data-binary @workspace-config-secrets.json \
  "https://api.example.com/v1/workspace-config/import"
```

- **Included:** workspace settings (retention override, digest), monitors
  (including response-time degradation thresholds and alert reminder /
  escalation policy), all notification channel types, monitor↔channel links,
  status pages (branding, announcement, upcoming-maintenance and automatic
  maintenance-announcement toggles, groups, monitor ordering/group
  assignments), maintenance windows and workspace incident-update templates.
  Escalation channels are exported as document channel keys and remapped on
  import. The exported workspace name is
  informational; importing does not rename the target workspace. Uploaded logo
  URLs are kept as URLs — copy the object or re-upload if you move storage.
- **Excluded:** runtime and account data — checks, incidents and timelines,
  alert snooze state, notification deliveries, audit logs, subscribers,
  members/invites/sessions, API tokens, password-reset/verification/TOTP
  state, in-app notification events, worker/system-health rows, status-page
  custom domains and uploaded object bytes.
- **By default secrets are redacted:** channel webhook URLs, signing secrets,
  ntfy/Gotify tokens, Teams webhook URLs, PagerDuty routing keys (plus legacy
  Slack webhook URLs), push tokens, sensitive HTTP header values and HTTP
  bodies are stripped and listed in `redactedFields`. Use
  `includeSecrets=true` only for self-host migration; the export is audit-logged
  and the dashboard shows a warning. Redacted channels with required secret
  config must be filled in (or re-exported with secrets) before import
  validation passes.
- **Import is previewable and transactional:** `?dryRun=true` returns counts,
  warnings and per-item errors without writing. Apply runs in one database
  transaction with a 2 MiB payload limit and strict validation. Monitors and
  channels are matched by name (duplicates are skipped; an existing channel of
  a different type is an error); status pages are matched by slug and updated
  if they differ (a slug owned by another workspace is an error); maintenance
  windows are matched by name and updated when their schedule or monitor scope
  differs; incident-update templates are matched by name and updated when their
  default status or message differs. Existing monitor/channel links are never removed.
- Deployments that lock retention via a retention policy will have imported
  retention changes skipped with a warning; digest settings still apply.


## 11. Upgrades and rollback

Pin `STAYSGREEN_VERSION` in `.env` for predictable upgrades (`latest` tracks
the newest release; exact tags such as `0.2.0` are recommended for
production):

```dotenv
STAYSGREEN_VERSION=0.2.0
```

Review the GitHub release notes before upgrading for new environment
variables or manual steps. The API applies pending Drizzle migrations
automatically on startup and records them in `_monitoring_oss_migrations`;
migrations are **forward-only**. The worker waits for the API health check
before starting. Always take a pre-upgrade backup, especially across minor
versions.

### Guided upgrade

`scripts/upgrade.sh` wraps the safe sequence: it shows the plan, requires
typing `upgrade` (or `--yes`), runs `scripts/backup.sh` (unless `--no-backup`),
pulls the target images, updates `STAYSGREEN_VERSION` in `.env`, and runs
`docker compose ... up -d --wait --wait-timeout 180`. If the pull fails, `.env`
and the running stack are untouched; if startup fails it prints rollback
steps.

```bash
# Preview the exact plan/commands without changing anything
./scripts/upgrade.sh --version 0.3.0 --dry-run

# Upgrade to a pinned release (prompts for confirmation)
./scripts/upgrade.sh --version 0.3.0

# Non-interactive
./scripts/upgrade.sh --version 0.3.0 --yes

# Re-pull/recreate the version already pinned in .env
./scripts/upgrade.sh --yes

# Custom Compose file
./scripts/upgrade.sh --compose-file /srv/staysgreen/docker-compose.prod.yml --version 0.3.0
```

`--version` and the positional `VERSION` are equivalent; versions are
validated as image tags. Use `--no-backup` only when you have an external
verified backup (not recommended because migrations are forward-only).
`BACKUP_DIR`, `BACKUP_RETENTION` and the other backup variables are inherited
by the pre-upgrade backup.

### Manual upgrade

```bash
# Edit .env: STAYSGREEN_VERSION=0.3.0 (pin the target release)
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d --wait --wait-timeout 180
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f api monitor
```

To build images from source instead of pulling releases:

```bash
git pull
docker compose -f docker-compose.prod.yml -f docker-compose.build.yml up -d --build
```

### Rollback

If the upgrade failed before services started, pin the previous version in
`.env` and run `docker compose -f docker-compose.prod.yml up -d`; if only
images were pulled, the old containers are still running.

If the new version started and applied migrations, restore the pre-upgrade
backup before starting the previous version:

```bash
# 1. Stop app services (keep PostgreSQL up)
docker compose -f docker-compose.prod.yml stop api monitor dashboard statuspage

# 2. Restore the backup taken before the upgrade
./scripts/restore.sh --yes backups/staysgreen-backup-YYYYMMDD-HHMMSS.sql.gz

# 3. Pin the previous release (and any previous .env settings) in .env
#    e.g. STAYSGREEN_VERSION=0.2.0
docker compose -f docker-compose.prod.yml up -d
```

`scripts/upgrade.sh` prints these commands (including the backup path and
previous version) if `up -d` fails.

> **PostgreSQL 17 → 19:** the stack now ships `postgres:19-alpine` and keeps
> its volume at `/var/lib/postgresql` (the layout the official image expects
> since PostgreSQL 18). A major-version bump cannot read an existing 17 data
> directory in place: stop the stack, take a backup with `./scripts/backup.sh`
> (or use your pre-upgrade dump), recreate the `pgdata` volume (for example
> `docker compose -f docker-compose.prod.yml down` then
> `docker volume rm staysgreen_pgdata` — this deletes the old data after you
> have verified the backup), start the new stack, then restore with
> `./scripts/restore.sh`. Node 26 (current LTS) or newer is required to run the
> services outside Docker.

## 12. Scaling and tuning

- **Workers:** run multiple `monitor` replicas; the scheduler claims due
  monitors with `FOR UPDATE SKIP LOCKED`, so work is not duplicated. Each
  replica writes its own heartbeat row; set a unique `WORKER_ID` if hostnames
  are replicated. To run workers in different regions with multi-region
  confirmation, see [Regional probes](#regional-probes-optional) below.
- **API:** stateless, with rate limits and login lockouts shared through
  PostgreSQL (`rate_limit_buckets`), so multiple API replicas enforce the same
  budgets. Worker self-monitoring transitions also use an atomic database
  update, so multiple API replicas notify once per transition. The fronting
  reverse proxy should still apply a coarse flood limit. Forward
  `X-Forwarded-For`/`X-Forwarded-Proto`/`Host` as described in section 3 so
  limits and HSTS/CSRF checks see the real client and scheme.
- **Dashboard/statuspage:** stateless; scale behind the proxy.
- **Scheduler:** `SCHEDULER_SCAN_INTERVAL_MS` (default 5000, range
  1000–60000) controls how often the worker polls for due checks;
  `SCHEDULER_BATCH_SIZE` (default 50, range 1–500) caps monitors claimed per
  scan. Higher scan intervals reduce idle polling but add up to that much
  scheduling latency; lower batch sizes smooth out burst concurrency.
- **Database connections:** `DB_POOL_MAX` (default 10, range 1–100) sets the
  pool size per API or worker process. Total peak connections are roughly
  `(api replicas + worker replicas) × DB_POOL_MAX` plus admin/backup headroom;
  keep them below PostgreSQL `max_connections` (default 100).
- **Memory and load testing:** see [performance.md](performance.md) for the
  <60 MB API RSS target, how to measure memory, retention/rollup implications,
  and running `scripts/loadtest.js` with k6.
- **Retention:** raw checks default to 14 days (`CHECKS_RETENTION_DAYS` or a
  workspace override); hourly rollups are kept separately and audit/MCP logs
  default to 90 days.

### Regional probes (optional)

Run `monitor` workers in multiple regions and require confirmation from several
distinct regions before a monitor flips down (or to `degraded`), avoiding false
positives from one-sided network or latency failures.

Set `PROBE_REGION` on each worker (e.g. `eu-west`, `us-east-1`; trimmed,
lowercased, characters `[a-z0-9._-]`, max 64). `PROBE_ID` is an optional
descriptive instance label for logs (defaults to the hostname) and is also a
fallback region name when `PROBE_REGION` is unset. `WORKER_REGION` continues to
label the worker heartbeat (it falls back to the probe region when unset).
Leave these unset for the legacy single-worker behavior — scheduling and
alerting are unchanged.

How it behaves:

- Each regional worker checks every due monitor on its own per-region schedule
  (`monitor_probe_schedules`). Workers with the same `PROBE_REGION` share one
  schedule and never double-check; configure `WORKER_ID` per replica.
- Per-monitor **Confirming regions** (`minFailedRegions`, 1–10, default 1)
  sets how many distinct fresh regions must be `down` before the monitor flips
  down and opens an availability incident. The same count applies to
  `degraded` (a performance incident) when response-time degradation is enabled;
  an availability outage wins if both reach consensus.
- `failureThreshold` and the response-time degradation settings are applied
  per region. Regional failure/slow counters persist in
  `monitor_region_states`, so worker restarts do not lose them.
- A regional state counts only inside the monitor's bounded confirmation
  window: `max(2 × interval, effectiveThreshold × interval + 2 × timeout)`
  seconds (`effectiveThreshold` is the larger of `failureThreshold` and the
  slow-success threshold when degradation is enabled). Stale states are flagged
  in the UI and ignored by consensus.
- Recovery: a `down` monitor closes its availability incident when fresh
  failed regions drop below `minFailedRegions` and at least one fresh region is
  availability-OK (`up` or `degraded`); a `degraded` monitor returns to `up`
  when fewer than `minFailedRegions` fresh regions are degraded and at least
  one fresh region reports `up`. Letting failures expire without a success does
  not silently close an incident.
- Set `minFailedRegions` no higher than the number of regions you actually run
  — if it exceeds the regions reporting, the monitor can never confirm an
  outage/degradation. Push/heartbeat monitors are region-less and must keep 1.
- The dashboard monitor detail page shows a **Regional probes** panel (region,
  status, response time, last check, staleness) plus region tags on recent
  checks. The same data is available at `GET /v1/monitors/:id/regions`.

Example Compose override (`docker-compose.regional.yml`) adding a second
region and enabling the first on the default `monitor` service:

```yaml
services:
  monitor:
    environment:
      PROBE_REGION: eu-west
      PROBE_ID: worker-eu
  monitor-us:
    image: ghcr.io/staysgreen/monitor:${STAYSGREEN_VERSION:-latest}
    restart: unless-stopped
    env_file:
      - .env
    environment:
      NODE_ENV: production
      DATABASE_URL: postgres://${POSTGRES_USER:-monitoring}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB:-monitoring}
      PROBE_REGION: us-east
      PROBE_ID: worker-us
    depends_on:
      api:
        condition: service_healthy
```

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.regional.yml up -d
```

All regions share the same PostgreSQL database and API; do not run a
legacy-mode (no `PROBE_REGION`) worker alongside regional workers unless you
intend legacy thresholding for its checks.

## 13. Troubleshooting

| Symptom | Check |
|---|---|
| Login redirects forever / no session | `COOKIE_SECURE=false` for plain HTTP; correct `API_URL`; browser clock |
| Dashboard shows API errors | `docker compose -f docker-compose.prod.yml logs api`; `curl -fsS http://localhost:3000/health` and `/ready` |
| Status page links are relative | Set `STATUSPAGE_PUBLIC_URL` |
| Subscriber e-mails not sent | `SMTP_HOST`, `STATUSPAGE_PUBLIC_URL`, workspace suppression list (Settings → E-mail), worker logs |
| Test e-mail fails | Settings → E-mail shows the failure category; check API logs and `SMTP_*` values |
| Password reset / verification e-mails not sent | `SMTP_HOST`, `DASHBOARD_URL`, API logs |
| Reset / verification link points to `localhost` | Set `DASHBOARD_URL` to the public dashboard URL and restart the API |
| Custom domain 404 | TXT record verified; proxy forwards the Host to port 3002 / forwards to the statuspage service |
| Worker does not check | API healthy first; `docker compose -f docker-compose.prod.yml logs monitor`; monitor not paused |
| Dashboard banner says worker is stale / System health shows no fresh heartbeat | `docker compose -f docker-compose.prod.yml logs monitor`; verify `DATABASE_URL`; recreate the worker with `docker compose -f docker-compose.prod.yml up -d monitor`; check `WORKER_STALE_SECONDS` |
| No stale/recovery alerts | In-app bell still works without SMTP; check API logs; only workspace owners/admins are notified |
| `JWT_SECRET is required` | Set it in `.env` and restart |
| Backup/restore fails | `docker compose -f docker-compose.prod.yml ps`; run from the repo directory or pass `--compose-file`; see warnings above |
| Frequent `429` / `Retry-After` | Check `RATE_LIMIT_*` / `LOGIN_*` env values and that the proxy forwards `X-Forwarded-For` (`TRUST_PROXY_HOPS` for CDN chains); `docker compose ... logs api` shows rate-limit warnings |
| No HSTS header | Serve via HTTPS and ensure the proxy sends `X-Forwarded-Proto: https` (or `TRUST_PROXY` is enabled/inspected); `HSTS_MAX_AGE_SECONDS=0` disables HSTS |

### Worker not running or checks not updating

The `monitor` service waits for the API health check (`depends_on` in
`docker-compose.prod.yml`), so fix API startup first. Then check the container
state and logs:

```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs --tail=100 api monitor
```

Common causes:

- **No checks scheduled:** the monitor exists but is paused, has a long
  `intervalSeconds`, or has not been created yet. Active monitors are claimed
  when `last_checked_at + interval_seconds <= now()`.
- **Worker logs `DATABASE_URL is required` / database errors:** check `.env`
  and the `DATABASE_URL`/`POSTGRES_*` values; the worker starts only after the
  API (and its migrations) is healthy.
- **Worker not running after `.env` changes:** recreate it with
  `docker compose -f docker-compose.prod.yml up -d api monitor` (a plain
  `restart` does not reload `env_file`).
- **Slow scheduling with many monitors:** inspect `SCHEDULER_SCAN_INTERVAL_MS`
  and `SCHEDULER_BATCH_SIZE` (see [performance.md](performance.md)); no Redis
  is required for the worker.
- **E-mail/Telegram warnings:** expected when `SMTP_HOST` / `TELEGRAM_BOT_TOKEN`
  are unset; they do not stop checks or incidents.
- **Stale worker banner:** workers heartbeat on startup and every scheduler
  loop. If no heartbeat is newer than `WORKER_STALE_SECONDS` (default 120), the
  dashboard shows a red banner and **Settings → System health** lists the
  workers and their last-seen ages. Check the logs and database connectivity,
  then recreate the worker (a plain `restart` does not reload `.env` changes).

### SMTP is disabled or e-mail is skipped

With `SMTP_HOST` unset, StaysGreen runs normally but skips outbound e-mail
(workspace invites, weekly digests, incident notifications and status-page
subscription e-mails). The API and worker log a warning such as `SMTP_HOST not
set` at startup. To enable e-mail:

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=apikey
SMTP_PASS=...
SMTP_FROM="StaysGreen <no-reply@example.com>"
STATUSPAGE_PUBLIC_URL=https://status.example.com
```

`STATUSPAGE_PUBLIC_URL` is required for clickable confirmation/unsubscribe and
incident links in subscriber e-mails. Apply changes by recreating the API and
worker (`docker compose -f docker-compose.prod.yml up -d api monitor`), then
check the logs (`docker compose -f docker-compose.prod.yml logs api monitor`)
and use a channel test from the dashboard (Settings → notification channels).
If SMTP is intentionally disabled, subscriptions and incident state still work
in-app; only delivery is skipped.

### Custom domain verification

Custom status-page domains must be DNS-verified before the status-page app
will serve them:

1. In the dashboard status-page domain settings, copy the TXT record
   (`_monitoring-verify.<domain>`) and its exact token.
2. Confirm the record is visible publicly:
   `dig +short TXT _monitoring-verify.status.example.com` (or
   `nslookup -type=TXT ...`). Wait for TTL/propagation and click **Verify**.
3. Check the API lookup:
   `curl -fsS http://localhost:3000/v1/public/domains/status.example.com`
   should return `{"slug":...}` when verified; a 404 means the host is not
   verified or does not exist.
4. Make sure your reverse proxy accepts the custom hostname and forwards the
   original `Host` header to the `statuspage` service on port `3002`. The root
   routes `/feed.xml` and `/badge.svg`, and `/<slug>` pages on that host,
   depend on the Host header. For Caddy use a matching site block or catch-all;
   for nginx add a matching `server_name` and
   `proxy_set_header Host $host;`.
5. `PRIMARY_STATUSPAGE_DOMAINS` only lists hosts served directly by the
   status-page app (for example your main `status.example.com`); custom
   domains are resolved through the API.

## 14. Security checklist

- Strong `POSTGRES_PASSWORD` and `JWT_SECRET`
- PostgreSQL and Redis not published to the internet
- HTTPS everywhere; `COOKIE_SECURE=true`
- Firewall: expose only 80/443 (and SSH) publicly
- Reverse proxy forwards `Host`, `X-Forwarded-For` and `X-Forwarded-Proto`;
  set `TRUST_PROXY=false` if the API is exposed without a proxy
- Review rate-limit / login-lockout thresholds if you expect high traffic;
  consider a coarse flood limit at the reverse proxy as well
- Keep images and dependencies updated
- Back up and test restores (TOTP secrets live in the database; recovery codes are hashed)
- Encourage 2FA and offline recovery-code storage; no password-reset flow bypasses 2FA
- If MCP is enabled: keep `MCP_PUBLIC_URL` on HTTPS, review issued tokens and
  connected OAuth apps in Settings, and use least-privilege scopes
- Review [SECURITY.md](../SECURITY.md)

## 15. Worker health & self-monitoring

The monitor worker writes a heartbeat (`worker_heartbeats`) on startup and on
every scheduler loop. The API checks liveness every
`SYSTEM_HEALTH_CHECK_INTERVAL_SECONDS` (default 30) and considers the
monitoring pipeline stale when no worker heartbeat is newer than
`WORKER_STALE_SECONDS` (default 120):

```dotenv
WORKER_STALE_SECONDS=120
SYSTEM_HEALTH_CHECK_INTERVAL_SECONDS=30
# Optional heartbeat metadata. WORKER_ID defaults to <hostname>-<pid> and
# version falls back to STAYSGREEN_VERSION.
# WORKER_ID=monitor-1
# WORKER_REGION=eu-west-1
```

- **Dashboard:** while a worker is stale, a red banner appears on every
  authenticated page. **Settings → System health** (owners/admins) lists
  workers with their id, last seen time, version/region and healthy/stale
  status, plus database ping latency, last check time, due/overdue monitor
  counts, the stale threshold and troubleshooting commands. Viewers and
  members only receive the sanitised status summary from
  `GET /v1/system/status`; full details require owner/admin access
  (`GET /v1/system/health`).
- **Alerts:** on the healthy→stale transition, workspace owners and admins get
  an in-app notification and an e-mail when SMTP is configured. A recovery
  notification follows when a heartbeat becomes fresh again. Transition state
  is persisted in PostgreSQL (`system_alert_state`) with an atomic conditional
  update, so API restarts and multiple API replicas notify once per transition
  rather than on every check. Fresh installs get a grace window of one
  `WORKER_STALE_SECONDS` before the first stale alert.
- **Public probes:** `GET /health` stays minimal (the API process is up);
  `GET /ready` checks PostgreSQL and optional Redis. Worker details are only
  exposed through the authenticated system endpoints.
- **Heartbeat storage:** one row per worker id is upserted in place; rows not
  seen for 7 days are pruned by the worker's daily housekeeping.

## 16. New check types and outbound ports

The gRPC, WebSocket, WHOIS and SMTP monitor types need no additional
environment variables or optional services; they run in the worker using
Node.js built-ins. Make sure the worker can make outbound TCP connections to
the targets you monitor:

- **gRPC:** the target host + port (TLS or plaintext h2c). Enable **Use TLS**
  for TLS endpoints; **Ignore TLS errors** accepts self-signed internal certs.
- **WebSocket:** `ws://` or `wss://` target; custom headers are sent on the
  upgrade request. `wss://` honours the monitor's **Ignore TLS errors** flag.
- **WHOIS:** outbound TCP 43 to the explicit WHOIS server, or to
  `whois.iana.org` and the referred registry server when no server is set.
  Expiry within the reminder window is shown as a warning; expired domains
  are marked down.
- **SMTP:** outbound TCP to the target port (default 25). Optional **StartTLS**
  upgrades the connection when advertised and verifies the certificate unless
  **Ignore TLS errors** is set. This checks the SMTP banner/EHLO handshake
  only, not mail delivery or authentication.
