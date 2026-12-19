# AGENTS.md — staysgreen

Self-hosted uptime monitoring (Hono + Drizzle/PostgreSQL + Next.js). Source-available under **Elastic License 2.0**: free to self-host, but providing it to others as a hosted/managed service is reserved for the licensor (Uğur Demirel). Contributions require the CLA in `CLA.md` — don't change the license or remove license headers.

## Commands

```bash
pnpm install                        # pnpm 12, Node >= 26
pnpm typecheck                      # all 6 workspace projects
pnpm test                           # unit/integration + coverage thresholds (CI-enforced)
pnpm build                          # all apps (next build included)
pnpm db:generate                    # drizzle-kit generate → commits SQL to packages/db/drizzle
docker compose up -d                # local postgres (monitoring/monitoring) + redis
pnpm dev                            # api :3000, dashboard :3001, statuspage :3002
pnpm --filter @staysgreen/api test          # one package's tests
pnpm --filter @staysgreen/api exec vitest run src/env.test.ts   # single file
```

- Run `pnpm typecheck` **and** `pnpm test` before committing; coverage thresholds (api: lines/stmts 80, monitor: 80) fail the suite otherwise.
- `next build` catches errors `tsc` does not (CSS imports, route types). Run it for apps/dashboard and apps/statuspage when touching their `app/` trees.

## pnpm 12 quirks (this is NOT pnpm 10)

- Dependency postinstall scripts are approved via **`allowBuilds`** in `pnpm-workspace.yaml` (NOT `onlyBuiltDependencies` — silently ignored in v12). Currently: `esbuild`, `msgpackr-extract`. If a new package needs a build script (sharp, etc.), add it there or `pnpm install` fails with `ERR_PNPM_IGNORED_BUILDS`.

## Architecture

Monorepo (pnpm workspace). Apps run TS directly via `tsx` in dev/prod-test; shared packages are imported by path (`"main": "./src/index.ts"`) with no build step.

- `apps/api` — Hono backend. Bootstrap: env → connect DB → **auto-applies Drizzle migrations** → serve. Users never run migrations by hand.
- `apps/monitor` — worker with a **DB-driven scheduler**: claims due monitors via `FOR UPDATE SKIP LOCKED` every 5s, executes checks, handles incidents/notifications. No BullMQ (repeatable jobs proved unreliable in dev — deliberately removed).
- `apps/dashboard` — Next.js SSR dashboard. Auth = JWT in httpOnly cookie set by Next route handlers (`app/api/**`) that proxy the API. `COOKIE_SECURE=false` env disables `secure` for plain-http deployments (dev server).
- `apps/statuspage` — Next.js SSR public status pages. `/[slug]` routes; the **root path routes by Host header** (`PRIMARY_STATUSPAGE_DOMAINS` env): any other host is resolved via `GET /v1/public/domains/:host` (DNS-verified custom domains only).
- `packages/db` — Drizzle schema + client + `claimDueMonitors` etc. Schema changes → `pnpm db:generate` → **commit the generated SQL**.
- `packages/queue` — BullMQ wrapper kept for future scale-out; currently **unused by apps**.
- `packages/mailer` — shared nodemailer wrapper; `SMTP_HOST` unset = e-mail disabled (self-host friendly).
- `packages/ui` — shared design system for the dashboard: Tailwind v4 tokens in `src/globals.css`, shadcn primitives, status/stat/skeleton components, and theme helpers. Dashboard imports from `@staysgreen/ui` and loads styles with `@import "@staysgreen/ui/globals.css"`. The package stylesheet includes `@source "./"` so its own components' utilities are generated without dashboard config.

### Ownership model (workspaces)

Everything is scoped to workspaces (owner/admin/member/viewer), not users. The API middleware resolves context from the `x-workspace-id` header, else the user's first workspace (auto-creates a personal one if missing — self-healing). Roles: viewer = read-only, admin+ = members/invites. Invites are 7-day single-use tokens accepted by the invited e-mail only.

## Deployment

The public repo ships a production Compose stack (`docker-compose.prod.yml`)
and per-app Dockerfiles. Releases are driven by `v*` git tags:
`.github/workflows/release.yml` publishes amd64+arm64 images to GHCR
(`ghcr.io/staysgreen/{api,monitor,dashboard,statuspage}`) and creates the
GitHub Release. Self-hosters run:

```bash
cp .env.example .env    # set POSTGRES_PASSWORD + JWT_SECRET (and STAYSGREEN_VERSION)
docker compose -f docker-compose.prod.yml up -d
```

`docker-compose.build.yml` is the optional override for building from source.
See `docs/self-hosting.md` for reverse proxy, TLS, custom domains, SMTP,
backups and upgrades, and `docs/releasing.md` for the release process.

The commercial hosted edition is deployed separately from a private repo that
tracks this one as upstream. Keep this repo self-hostable end-to-end: no
private-only imports, services or required SaaS endpoints.

## Hard-won code conventions

- **Raw SQL via `db.execute()` returns snake_case rows and strings for timestamps/bigints.** Never cast `RETURNING m.*` straight to a drizzle type — map field-by-field (`claimDueMonitors` in packages/db/src/ops.ts is the reference, with regression tests). `new Date(r.some_ts)` for timestamptz, `Number()` for counts.
- Repos live in `apps/api/src/repositories.ts`; route handlers must stay free of drizzle calls so they're unit-testable with fake repos (`fakeRepos` in `app.test.ts` is the pattern).
- Logging via pino only; no `console.log`.
- Keep `apps/api` vitest coverage ≥ 80% lines; the fake-db test style (no real PG locally — this machine has no Docker) means DB-backed code paths are exercised in CI (`ci.yml` service containers, `e2e.yml` runs Playwright against a locally-spun stack). Local runs skip nothing — write unit tests around pure logic.
- In vitest mocks, remember pg returns `sum()` as string: `Number()` everything numeric from SQL.

## Testing quirks

- `apps/monitor` vitest spins **real local HTTP/TCP servers** (ports 39001+) for check-executor tests — don't replace with global mocks.
- The e2e Playwright suite (`apps/dashboard/e2e`) runs against live URLs via `E2E_DASHBOARD_URL` / `E2E_STATUSPAGE_URL`; locally-spun stack needs `COOKIE_SECURE=false` for the dashboard or login breaks.
- GitHub Actions runs on branch **`main`** (the default).

## Repo-specific context

- `ARCHITECTURE.md` = the authoritative rewrite spec (stack decisions, phased roadmap, memory targets). Update it when you change an architectural decision.
- There is a **planned private "SaaS deploy" repo** (not yet created) that will hold `ee/` extras (billing, multi-tenancy) and production config; this public repo must stay self-hostable end-to-end.
- `design-experiments/` is untracked throwaway HTML mockups — ignore unless the user brings them up.
