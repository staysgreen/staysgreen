# Dashboard E2E suite (Playwright)

End-to-end tests for the dashboard, API and public status pages. They run
against a **live stack** (real PostgreSQL + API + dashboard + statuspage) and
create isolated accounts/workspaces per test with unique e-mail addresses and
slugs, so repeat runs against the same database are safe.

## Environment

The Playwright config (`apps/dashboard/playwright.config.ts`) uses:

| Variable | Default | Purpose |
|---|---|---|
| `E2E_DASHBOARD_URL` | `http://localhost:3001` | Dashboard origin (also `baseURL`) |
| `E2E_STATUSPAGE_URL` | `http://localhost:3002` | Public status-page origin |
| `E2E_API_URL` | `http://localhost:3000` | API origin for direct contract/API setup calls |

Stack requirements:

- **API:** running against PostgreSQL with migrations auto-applied. `REDIS_URL`
  is optional. `JWT_SECRET` required (any test secret).
- **Dashboard:** `API_URL` pointing at the API and `COOKIE_SECURE=false` for
  plain-HTTP local runs (CI sets this) so the login cookie works.
- **Statuspage:** `API_URL` pointing at the API.
- **SMTP unset** (`SMTP_HOST` unset, no mailer): subscriptions still return
  `202 {ok:true}` and the public page shows the double-opt-in success state;
  the notification-channel spec exercises the `smtp_not_configured` 503/toast
  and skips that assertion if `/v1/features` reports e-mail as configured.
- **MCP enabled** for the MCP specs:
  ```bash
  MCP_ENABLED=true
  MCP_PUBLIC_URL=http://localhost:3000/mcp
  DASHBOARD_URL=http://localhost:3001
  ```
  `MCP_PUBLIC_URL` must match `E2E_API_URL` + `/mcp` (`MCP_ALLOWED_ORIGINS` is
  optional; the dashboard origin is always allowed). If MCP is disabled, the
  two MCP specs skip instead of failing so a plain `pnpm dev` stack still runs.

The CI workflow (`.github/workflows/e2e.yml`) starts the stack with exactly
these settings and runs `pnpm --filter @staysgreen/dashboard test:e2e`.

## Running locally

```bash
# start your stack (API, dashboard, statuspage) with the env above, then:
E2E_DASHBOARD_URL=http://localhost:3001 \
E2E_STATUSPAGE_URL=http://localhost:3002 \
E2E_API_URL=http://localhost:3000 \
pnpm --filter @staysgreen/dashboard test:e2e

# list collected tests without running
pnpm --filter @staysgreen/dashboard exec playwright test --list
```

The suite runs serially (`workers: 1`, `fullyParallel: false`) and uses
web-first assertions only — no arbitrary sleeps.

## Specs

| File | Coverage |
|---|---|
| `full-flow.spec.ts` | Register → create monitor → create status page → public SSR page → cleanup/logout |
| `mcp-oauth.spec.ts` | OAuth metadata discovery (RFC 9728/8414), DCR client registration, PKCE authorize redirect → login + consent, code exchange + single-use code, scoped `tools/list` + `tools/call`, forbidden write tool rejection, refresh rotation + reuse-family revocation, consent deny |
| `mcp-tokens.spec.ts` | Settings → MCP & AI access: create a read-only PAT, verify `/mcp` scoping, revoke in UI and verify 401 |
| `subscriptions.spec.ts` | Public subscribe form → `/api/subscribe` → 202 success state, generic 202/no enumeration API contract, invalid body 400, invalid/unknown confirm + unsubscribe token pages and API 404s |
| `maintenance.spec.ts` | Create (weekly recurrence + validation error) / edit / delete windows via UI, API validation, "Show upcoming maintenance" designer toggle + public SSR section, active scoped window `isInMaintenance` suppression on API/dashboard/public page, lifted after delete |
| `import-export.spec.ts` | Export JSON via UI download + API contract, import round-trip with renamed/paused monitors, malformed preview errors, partial failure reporting, bulk pause/resume/delete selection bar |
| `regressions.spec.ts` | Notification channel create/edit/send test (SMTP unset)/delete; status-page group assignment + full-permutation reorder validation reflected on the public page |
| `a11y-smoke.spec.ts` | Dependency-free accessibility/visual smoke: accessible names on visible controls, image alts, `lang`, visible `h1`, no horizontal overflow at 1440px/390px, dark theme persistence, mobile drawer Escape handling |
| `accessibility.spec.ts` | axe-core WCAG audit across light/dark/mobile pages + keyboard dialog focus-trap checks (see `docs/accessibility.md`) |

## Notes / limitations

- Valid subscription confirm/unsubscribe tokens are delivered only by e-mail
  (SMTP is intentionally unset in E2E), so E2E asserts the invalid/expired
  token pages and the API contract; token state transitions (confirmed,
  already-confirmed, unsubscribed) are covered by API unit tests. No test-only
  token backdoor is added.
- The public subscribe endpoint is rate-limited to 10 requests/minute per IP
  in the API process; `subscriptions.spec.ts` deliberately makes only a few
  requests. Keep that in mind if adding more subscribe assertions.
- Maintenance-window deletion goes through the dashboard `ConfirmAction`
  alertdialog (`Delete window`), matched by accessible name.
- Public status-page assertions target the default `classic` theme markup
  (`spt-classic-*`) served by `@staysgreen/status-page-themes`.
- MCP tests use a stub `http://127.0.0.1:45789/callback` redirect URI
  intercepted by Playwright, so no external client or network listener is
  needed.
