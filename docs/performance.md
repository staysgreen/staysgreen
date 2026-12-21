# Performance and load testing

This document covers StaysGreen's memory and latency budgets, how to measure
them on a self-hosted stack, the worker/database tuning knobs, and how to run
and interpret the k6 load test in [`scripts/loadtest.js`](../scripts/loadtest.js).

See [self-hosting.md](self-hosting.md) for deployment, backups and upgrades.

## 1. Budgets and targets

| Component | Target | Why |
| --- | --- | --- |
| API process (idle) | **< 60 MB RSS** | Keeps the API comfortable on a 1 GB host alongside PostgreSQL and the web apps. |
| API health | p95 < 100 ms, p99 < 250 ms | `/health` is a pure in-process response; it should never wait on the database. |
| Public JSON / badge | p95 < 300 ms | Public status endpoints are read-heavy and cacheable at the proxy/browser. |
| Public RSS feed | p95 < 400 ms | Includes one query plus incident timeline batch for the page. |
| Public status page (SSR) | p95 < 800 ms, p99 < 1500 ms | Next.js SSR calls the API for the page and history, so it is the slowest public path. |
| Authenticated lists | p95 < 500 ms | Dashboard list pages call several workspace-scoped endpoints. |
| Errors | `< 1%` failed requests, `> 99%` checks passing | Regression gate; a 404/401 from a wrong slug or expired token also fails this. |

The API target is enforced by code review and the load test workflow, not by a
hard runtime limit. The k6 thresholds in `scripts/loadtest.js` are defaults to
start from: record a baseline on your own host, then adjust the budgets if
your hardware or data volume is materially different.

## 2. Measuring memory

Use the Compose project name from `docker-compose.prod.yml` (`name: staysgreen`)
or refer to services instead of hard-coding names; `docker compose ps` shows the
actual containers (`staysgreen-api-1`, `staysgreen-monitor-1`,
`staysgreen-dashboard-1`, `staysgreen-statuspage-1`, `staysgreen-postgres-1`).

### Container view

```bash
# Snapshot of all services (cgroup memory; includes page cache)
docker compose -f docker-compose.prod.yml stats --no-stream

# API only, sampled over a minute
for i in $(seq 1 12); do
  docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.MemPerc}}' staysgreen-api-1
  sleep 5
done
```

`docker stats` reports cgroup memory usage, which can include page cache and
the `pnpm` wrapper process. For the process RSS against the 60 MB budget, look
at the Node process itself:

```bash
# RSS in KiB and process name for every process in the API container
docker exec staysgreen-api-1 \
  awk '/^Name:/{n=$2} /^VmRSS:/{print FILENAME, n, $0}' /proc/[0-9]*/status
```

`docker top staysgreen-api-1` is a quicker overview of container processes when
the host `ps` supports the fields you want.

On a host run outside Docker, use `ps -o pid,rss,vsz,args -p <pid>` or
`grep VmRSS /proc/<pid>/status`. RSS is resident physical memory; it includes
the Node runtime, loaded modules, `pg` driver buffers and V8 heap. `VmSize` /
`VSZ` includes reserved address space and is much less useful for a budget.

### What to look for

- **Idle baseline:** after startup and a few minutes of settling, the API's
  Node process RSS should be well under 60 MB. The worker is a separate process
  and has its own budget; the two Next.js apps have a larger Node/Next baseline
  and are not part of the API target.
- **Steady state under load:** sample RSS before, during and after the k6 run.
  Memory may rise while V8 warms up; it should plateau and come back down (or
  stay flat) after the load stops.
- **Leaks:** repeat the same load twice and compare. RSS growing steadily
  across identical cycles, or an ever-growing `Map`/list/heap, is a leak —
  check the bounded-cache rule in `ARCHITECTURE.md` and profile before adding
  caching.
- Production images run TypeScript through `tsx`; `tsx watch` in development
  adds watcher overhead, so measure `pnpm --filter @staysgreen/api start` or the
  container, not the dev watcher.

## 3. Worker and scheduler tuning

The worker is a database-driven scheduler (no Redis/BullMQ required). It polls
PostgreSQL for due monitors and executes them; multiple replicas are safe
because claims use `FOR UPDATE SKIP LOCKED`.

| Variable | Default | Range | Effect |
| --- | --- | --- | --- |
| `SCHEDULER_SCAN_INTERVAL_MS` | `5000` | `1000`–`60000` | How often the worker scans for due checks. Higher values reduce idle DB polling but add up to that much latency before a due monitor starts. |
| `SCHEDULER_BATCH_SIZE` | `50` | `1`–`500` | Max monitors claimed per scan (due monitors plus late push/expiry evaluations). Caps concurrent checks and burst memory/socket use. |
| `DB_POOL_MAX` | `10` | `1`–`100` | Max PostgreSQL connections per API or worker process. |

Per-monitor `interval_seconds` (10–86400, default 60) is the check cadence;
`SCHEDULER_SCAN_INTERVAL_MS` only controls how promptly the scheduler notices
that a monitor is due. If `SCHEDULER_SCAN_INTERVAL_MS` is larger than a
monitor's interval, that monitor can run late by up to the scan interval.
Lowering the scan interval increases the number of polling queries; lowering
`SCHEDULER_BATCH_SIZE` leaves more due monitors for the next scan when a large
batch is overdue.

The scheduler does not queue unbounded work: a new scan is skipped while the
previous tick is still executing, and at most `SCHEDULER_BATCH_SIZE` due
monitors (plus `SCHEDULER_BATCH_SIZE` late-push evaluations) run per tick. Keep
the batch modest (default 50) on small hosts so a burst of timeout-prone
monitors cannot open hundreds of sockets at once.

### Database pool sizing

Each API process and each worker process creates its own `pg` pool capped by
`DB_POOL_MAX` (default 10, idle clients close after 30s). The dashboard and
statuspage apps talk to the API over HTTP, not to PostgreSQL.

Approximate peak connections:

```text
(api replicas × DB_POOL_MAX) + (worker replicas × DB_POOL_MAX) + admin/psql/backup headroom
```

PostgreSQL's default `max_connections` is 100. A single API and worker with the
defaults use up to 20 connections, leaving plenty for backups and maintenance.
If you scale replicas or raise `DB_POOL_MAX`, check actual usage:

```bash
docker compose -f docker-compose.prod.yml exec postgres \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT state, count(*) FROM pg_stat_activity WHERE datname = current_database() GROUP BY state;"'
```

Raise `DB_POOL_MAX` only when queries are waiting on connections rather than
database CPU/IO, and keep total connections comfortably below
`max_connections`. More connections consume PostgreSQL memory too.

## 4. Retention, rollups and storage

- **Raw checks:** pruned hourly by the worker; each workspace's `retention_days`
  override (or `CHECKS_RETENTION_DAYS`, default **14 days**, `1`–`3650`)
  controls the cutoff. Raw checks power the current partial hour/day and
  detailed checks views.
- **Hourly rollups:** the worker rolls complete hours into
  `check_rollups_hourly` every 5 minutes (watermark in `rollup_state`, up to a
  48-hour lookback on a fresh state). Rollups are **not** removed by raw-check
  pruning; they stay indefinitely because 24h/7d/30d/90d uptime windows and
  public status-page history read them. They grow roughly with
  `monitors × hours`, so deleting unused monitors and avoiding ultra-short
  intervals on noisy targets keeps storage and query time down.
- **Audit logs / MCP tool calls:** pruned daily using
  `AUDIT_LOG_RETENTION_DAYS` (default **90**, `0` disables pruning) and
  `MCP_LOG_RETENTION_DAYS` (default **90**, `0` disables pruning).
- **Public status pages:** SSR is `force-dynamic` and queries the API per
  request; the badge endpoint sends `Cache-Control: public, max-age=300`, so a
  reverse proxy/CDN cache reduces load substantially. Nothing in the app
  requires an external CDN; caching at your own proxy is optional.

Lower retention reduces database size and backup/restore time. Raising it (or
setting a workspace override high) increases raw-check table size and the cost
of retention deletes. Changing retention does not rewrite existing rollups.

## 5. Running the k6 load test

[`scripts/loadtest.js`](../scripts/loadtest.js) requires the full stack (API
and statuspage app) reachable from the machine running k6. k6 is a standalone
load-testing tool and is not a runtime dependency of StaysGreen; install it
separately (see the k6 documentation) or run it from a machine with k6.

### Prepare test data

The public scenarios expect an existing status page slug. Create a disposable
account, a monitor, and a status page (or use an existing non-critical slug):

```bash
export API_URL=http://localhost:3000
export STATUSPAGE_URL=http://localhost:3002

# Register + login (example; use your own test credentials)
curl -fsS -X POST "$API_URL/v1/auth/register" \
  -H 'content-type: application/json' \
  -d '{"email":"loadtest@example.com","password":"loadtest-password-123","name":"Load Test"}'
curl -fsS -X POST "$API_URL/v1/auth/login" \
  -H 'content-type: application/json' \
  -d '{"email":"loadtest@example.com","password":"loadtest-password-123"}'
# -> {"token":"..."}; export AUTH_TOKEN=<token> for the authenticated scenario
```

Attach a monitor to a status page via the dashboard (or API) and set
`STATUSPAGE_SLUG` to its slug. If you only want the public/health scenarios,
leave `AUTH_TOKEN` unset — the authenticated scenario is skipped.

### Run

```bash
# Public + health scenarios (no token needed)
STATUSPAGE_SLUG=demo k6 run scripts/loadtest.js

# Full run including authenticated list endpoints
AUTH_TOKEN="$TOKEN" STATUSPAGE_SLUG=demo k6 run scripts/loadtest.js

# Quick smoke profile and staging target
DURATION=10s RATE_SCALE=0.5 \
  API_URL=https://api.staging.example.com \
  STATUSPAGE_URL=https://status.staging.example.com \
  AUTH_TOKEN="$TOKEN" STATUSPAGE_SLUG=demo \
  k6 run scripts/loadtest.js

# Save a JSON summary for comparison
STATUSPAGE_SLUG=demo k6 run --summary-export=/tmp/staysgreen-k6.json scripts/loadtest.js
```

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `STATUSPAGE_SLUG` | *(required)* | Public status page slug used by all public scenarios. |
| `API_URL` | `http://localhost:3000` | API base URL. |
| `STATUSPAGE_URL` | `http://localhost:3002` | Statuspage app base URL (SSR page/feed/badge). |
| `AUTH_TOKEN` | unset | JWT from `/v1/auth/login`; enables the authenticated scenario. Never commit a token. |
| `WORKSPACE_ID` | unset | Optional `X-Workspace-Id` header for workspace-scoped auth lists. |
| `DURATION` | `30s` | k6 scenario duration. |
| `RATE_SCALE` | `1` | Multiplier for all scenario arrival rates (e.g. `0.5` or `2`); rates are rounded and at least 1/s. |
| `TIMEOUT` | `10s` | Per-request timeout. |
| `INSECURE_SKIP_TLS_VERIFY` | `false` | Set to `true` only for self-signed staging certificates. |

Default scenarios (constant arrival rate, all running concurrently):

| Scenario | Requests per iteration | Base rate |
| --- | --- | --- |
| `health` | `GET /health` | 5/s |
| `public_page` | `GET /{slug}` on the statuspage app (SSR HTML) | 2/s |
| `public_json` | `GET /v1/public/status-pages/{slug}` + `/history?page=1` | 2/s |
| `public_feed` | API `/v1/public/status-pages/{slug}/feed` + statuspage `/{slug}/feed.xml` | 1/s |
| `public_badge` | API `/v1/public/status-pages/{slug}/badge.svg?style=flat&uptime=24h` + statuspage `/{slug}/badge.svg?...` | 1/s |
| `authenticated` | `/v1/auth/me`, `/v1/monitors`, `/v1/monitors?include=uptime`, `/v1/status-pages`, `/v1/notification-channels`, `/v1/maintenance-windows`, `/v1/notifications?limit=20` | 2/s |

Together that is roughly 30 requests/second at `RATE_SCALE=1` (the SSR page,
feed and badge scenarios also hit the API through the statuspage app), which is
suitable for local/staging smoke testing. Increase `RATE_SCALE` or `DURATION`
gradually when you want a sustained test.

### Thresholds

k6 exits non-zero when any threshold fails (exit code 99 in current k6
releases), so the command can be wired into a staging/CI job once you have a
disposable stack:

- `checks rate > 0.99` — at least 99% of assertions pass.
- `http_req_failed rate < 0.01` — fewer than 1% HTTP failures (4xx/5xx count).
- `http_req_duration`: p95 < 500 ms, p99 < 1000 ms overall.
- Per-scenario latency budgets listed in section 1 (for example
  `http_req_duration{scenario:health}` p95 < 100 ms).

Thresholds are deliberately expressed as p95/p99 rather than averages: a good
average can hide a slow tail. Always compare against a baseline from the same
environment because localhost and staging differ in network, TLS, reverse
proxy and database cache state.

## 6. Interpreting k6 results

Read the k6 summary top-down:

1. **`checks` and `http_req_failed`:** if these fail, fix correctness/status
   first. A 404 usually means `STATUSPAGE_SLUG` is wrong or the status page has
   no published monitors; 401 means `AUTH_TOKEN` expired or `WORKSPACE_ID` is
   not a member; 502/503 from the statuspage app usually means it cannot reach
   the API (`API_URL` inside Compose is `http://api:3000`).
2. **`http_req_duration` (`med`, `p(90)`, `p(95)`, `p(99)`, `max`):** compare
   the per-scenario thresholds. The `http_req_duration{scenario:...}` rows show
   which path broke budget. `http_req_waiting` is time-to-first-byte (server +
   DB time); `http_req_blocked`/`connecting`/`tls_handshaking` show client-side
   connection overhead, which is expected to be higher off-host.
3. **Throughput and VUs:** `http_reqs` (count and rate) and `iterations` show
   work completed. Check `dropped_iterations`: if it is non-zero, k6 could not
   sustain the requested arrival rate (VUs exhausted or requests slower than
   the rate allows). Reduce `RATE_SCALE`, increase `maxVUs`, or investigate the
   latency first. `vus` near `vus_max` is a sign the scenario is saturated.
4. **Compare runs:** run once to warm caches, then run again and compare
   `--summary-export` files. A latency regression with flat error rates points
   at a query/SSR change; rising errors at higher rates point at pool or
   connection saturation.
5. **Correlate with memory:** sample `docker stats` / `VmRSS` during and after
   the run (section 2). A passing latency run with API RSS above the target, or
   RSS that keeps climbing between identical runs, should block the change
   even if k6 thresholds pass.

Useful follow-ups when a threshold fails:

- DB pool: check `pg_stat_activity` states; if many sessions are `idle` your
  pool is oversized, if queries queue with low DB CPU consider a modest
  `DB_POOL_MAX` increase (within `max_connections`).
- Worker load: shorten monitor intervals only when needed; raise
  `SCHEDULER_SCAN_INTERVAL_MS` or lower `SCHEDULER_BATCH_SIZE` to reduce burst
  concurrency and idle polling.
- Public endpoints: the statuspage app SSR and badge/feed routes proxy the API;
  look at both apps' logs and response sizes. Badge responses are small and
  cacheable (`max-age=300`), while SSR pages are dynamic.
- Retention: long retention/rollup tables slow down public history and uptime
  queries and make backups larger; check table sizes before adding hardware.
