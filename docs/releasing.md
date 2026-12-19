# Releasing StaysGreen

Releases are driven by git tags. Pushing a `v*` tag publishes the four
application images to GitHub Container Registry and creates a GitHub Release
with generated notes.

## Versioning

StaysGreen uses semantic versioning. While on `0.x`:

- features and breaking changes bump the minor version (`0.2.0` → `0.3.0`)
- fixes bump the patch version (`0.2.0` → `0.2.1`)

Prereleases use a hyphen suffix (`v0.3.0-rc.1`) and do not update `latest`.

## Cutting a release

1. Make sure `main` is green (CI and E2E).
2. Create and push an annotated tag:

   ```bash
   git checkout main
   git pull --ff-only
   git tag -a v0.2.0 -m "v0.2.0"
   git push origin v0.2.0
   ```

3. Watch the `Release` workflow. It builds `linux/amd64` and `linux/arm64`
   images for `api`, `monitor`, `dashboard` and `statuspage`, pushes them to
   GHCR, then creates the GitHub Release.
4. If needed, edit the published release notes to add highlights and upgrade
   notes (manual steps, new environment variables, backup reminders).

The root `package.json` version is informational; the git tag is the source of
truth.

## Published images

| Service    | Image                                |
| ---------- | ------------------------------------ |
| API        | `ghcr.io/staysgreen/api`             |
| Worker     | `ghcr.io/staysgreen/monitor`         |
| Dashboard  | `ghcr.io/staysgreen/dashboard`       |
| Statuspage | `ghcr.io/staysgreen/statuspage`      |

Each release is tagged with the exact version (`0.2.0`), the minor version
(`0.2`) and `latest` (non-prereleases only). Self-hosters pin a tag through
`STAYSGREEN_VERSION` in `.env`.

## First-time registry check

On the first release, confirm the four packages in the GitHub organization's
**Packages** tab are public and linked to the repository, then verify an
anonymous pull works:

```bash
docker pull ghcr.io/staysgreen/api:0.1.0
```

## Release notes and labels

Generated notes are grouped by `.github/release.yml` using pull-request labels:
`breaking` / `breaking-change`, `feature` / `enhancement`, `bug` / `fix`,
`security` and `dependencies`. Unlabeled PRs appear under **Other Changes**;
the `skip-changelog` label excludes a PR.

## Rolling back

Pin `STAYSGREEN_VERSION` in `.env` to the previous release, restore the
database backup if migrations ran, then run:

```bash
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```
