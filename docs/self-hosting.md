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

`DATABASE_URL` in `.env.example` points at `localhost` for development; the
production Compose file overrides the host to the `postgres` service, so you
do not need to change it.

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

## 4. Custom status-page domains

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

## 5. E-mail (recommended)

Without SMTP, everything still works except outbound e-mail: invites, weekly
digests, incident notifications and status-page subscription e-mails are
skipped (with a warning in the worker log).

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=apikey
SMTP_PASS=secret
SMTP_FROM="StaysGreen <no-reply@example.com>"
STATUSPAGE_PUBLIC_URL=https://status.example.com
```

`STATUSPAGE_PUBLIC_URL` is required for clickable confirm/unsubscribe links in
subscriber e-mails. Restart the API and worker after changing SMTP settings.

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
changed.

## 7. Telegram and R2 (optional)

Telegram notifications:

```dotenv
TELEGRAM_BOT_TOKEN=123456:ABC-DEF...
```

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

## 8. MCP server (optional)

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
- Secret values (push tokens, webhook URLs/secrets, invite links, sensitive
  HTTP monitor headers and request bodies) are redacted in MCP output unless
  the token has `secrets:read`.
- Destructive tools require `danger:write`, a sufficient role, and
  confirmation (MCP elicitation when supported, otherwise an explicit
  `confirm: true` retry).
- Every MCP tool call is audited. Rate limits and concurrency caps are
  in-process; for multiple API replicas also rate-limit at the reverse proxy.
- Keep `MCP_PUBLIC_URL` on HTTPS and make sure your reverse proxy forwards
  `/mcp`, `/.well-known/*` and `/oauth/*` to the API service. If you configure
  SSE-capable clients/proxies, disable response buffering for `/mcp`
  (`proxy_buffering off` in nginx); the server responds in JSON mode by default.

## 9. Backups

Back up PostgreSQL regularly:

```bash
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "staysgreen-$(date +%F).dump"
```

Restore:

```bash
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' \
  < backup.dump
```

Also back up the `pgdata` volume or your volume snapshots. Uploaded status-page
logos live in R2 and are covered by your bucket policy.

## 10. Upgrades

Set `STAYSGREEN_VERSION` in `.env` to the release you want to run (including
`latest` if you prefer to track the newest release):

```dotenv
STAYSGREEN_VERSION=0.2.0
```

Then pull the new images and recreate the services:

```bash
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

Review the GitHub release notes before upgrading for manual steps or new
environment variables. The API applies pending migrations automatically on
startup. Migrations are forward-only — take a backup before upgrading,
especially across minor versions. The worker waits for the API health check
before starting.

There is no automated downgrade. To roll back, restore the database backup and
start the previous `STAYSGREEN_VERSION`.

To build the application images from source (for example from a git checkout),
use the build override:

```bash
git pull
docker compose -f docker-compose.prod.yml -f docker-compose.build.yml up -d --build
```

> **PostgreSQL 17 → 19:** the stack now ships `postgres:19-alpine` and keeps
> its volume at `/var/lib/postgresql` (the layout the official image expects
> since PostgreSQL 18). A major-version bump cannot read an existing 17 data
> directory in place: take a dump with the backup command above, recreate the
> `pgdata` volume, start the new stack, then restore the dump. Node 26 (current
> LTS) or newer is required to run the services outside Docker.

## 11. Scaling

- **Workers:** run multiple `monitor` replicas; the scheduler claims due
  monitors with `FOR UPDATE SKIP LOCKED`, so work is not duplicated.
- **API:** mostly stateless, but the status-page subscription limiter is
  in-memory (per process). For multiple API replicas, rate-limit at the reverse
  proxy.
- **Dashboard/statuspage:** stateless; scale behind the proxy.

## 12. Troubleshooting

| Symptom | Check |
|---|---|
| Login redirects forever / no session | `COOKIE_SECURE=false` for plain HTTP; correct `API_URL`; browser clock |
| Dashboard shows API errors | `docker compose ... logs api`; API `/health` and `/ready` |
| Status page links are relative | Set `STATUSPAGE_PUBLIC_URL` |
| Subscriber e-mails not sent | `SMTP_HOST`, `STATUSPAGE_PUBLIC_URL`, worker logs |
| Custom domain 404 | TXT record verified; proxy forwards the host to port 3002 |
| Worker does not check | API healthy first; `docker compose ... logs monitor` |
| `JWT_SECRET is required` | Set it in `.env` and restart |

## 13. Security checklist

- Strong `POSTGRES_PASSWORD` and `JWT_SECRET`
- PostgreSQL and Redis not published to the internet
- HTTPS everywhere; `COOKIE_SECURE=true`
- Firewall: expose only 80/443 (and SSH) publicly
- Keep images and dependencies updated
- Back up and test restores
- If MCP is enabled: keep `MCP_PUBLIC_URL` on HTTPS, review issued tokens and
  connected OAuth apps in Settings, and use least-privilege scopes
- Review [SECURITY.md](../SECURITY.md)
