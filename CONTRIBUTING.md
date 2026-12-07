# Contributing to StaysGreen

Thanks for taking the time to contribute! 🎉

StaysGreen is a self-hosted uptime monitoring platform. The project is
source-available under the [Elastic License 2.0](LICENSE) and developed in the
open — bug reports, documentation fixes and pull requests are all welcome.

## Before you start

- **Bug reports / feature requests:** open an issue and include steps to
  reproduce, expected vs. actual behaviour, and your environment (OS, Docker /
  Node versions, browser). For UI issues, a screenshot helps.
- **Security issues:** do **not** open a public issue. Follow
  [SECURITY.md](SECURITY.md).
- **Large changes:** open an issue or a draft PR first so we can agree on the
  approach before you invest time.
- **Code of conduct:** be respectful and constructive. See
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Contributor License Agreement (CLA)

The project reserves the right to relicense the codebase (for example, to
change the public license or to offer a commercial edition). To make that
possible, every contributor signs a one-line CLA on their **first** pull
request:

```
I have read and agree to the StaysGreen Contributor License Agreement.
```

The full terms are in [CLA.md](CLA.md). Later PRs do not need to re-sign. The
CLA does not take away your ownership of your contribution — it grants the
project the rights it needs to distribute and relicense the work.

## Development setup

Requirements: Node.js ≥ 22, pnpm 12 and Docker (for PostgreSQL and Redis).

```bash
git clone https://github.com/staysgreen/staysgreen.git
cd staysgreen
pnpm install
docker compose up -d        # PostgreSQL + Redis on localhost
cp .env.example .env        # adjust if needed; JWT_SECRET is required
pnpm dev                    # API :3000, dashboard :3001, statuspage :3002
```

Useful commands:

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm db:generate            # after changing packages/db/src/schema
pnpm --filter @staysgreen/api test
pnpm --filter @staysgreen/api exec vitest run src/env.test.ts
```

Run `pnpm typecheck` **and** `pnpm test` before opening a PR. Coverage
thresholds (API: 80% lines/statements, worker: 80%) are enforced in CI. If you
change a Next.js `app/` tree, also run `pnpm build` — it catches errors that
`tsc` does not.

## Pull requests

1. Fork the repository and create a topic branch from `main`.
2. Keep the change focused: one logical change per PR.
3. Add or update tests when behaviour changes.
4. Update documentation when the public behaviour or configuration changes.
5. Make sure `pnpm typecheck`, `pnpm test` and (for frontend changes)
   `pnpm build` pass.
6. Describe **what** changed and **why** in the PR description. Link related
   issues with `Closes #123`.

Commit messages do not need to follow a strict format, but a clear subject line
and a short body are appreciated.

## Project conventions

See [AGENTS.md](AGENTS.md) for the architecture, repository layout and
hard-won conventions (raw SQL mapping, repository boundaries, logging, test
style). A few highlights:

- PostgreSQL + Drizzle ORM; generated SQL migrations are committed.
- Hono API; route handlers stay free of Drizzle calls so they are unit-testable
  with fake repositories.
- Logging uses `pino` only — no `console.log`.
- Frontend apps are Next.js with `output: "standalone"`.
- New integrations must be optional: unset environment variables disable the
  feature instead of breaking startup.

## Documentation

Docs PRs need the same CLA sign-off as code PRs. Keep examples copy-pasteable
and use English.

## License

By contributing, you agree that your contribution is licensed under the
project's license and the terms of the [CLA](CLA.md).
