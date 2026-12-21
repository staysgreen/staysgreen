#!/usr/bin/env bash
# Upgrade the StaysGreen production Compose stack: confirm the plan, take a
# pre-upgrade backup, pull the pinned image tag, update STAYSGREEN_VERSION in
# .env, then recreate services and wait for health. The API applies pending
# database migrations automatically on startup.
set -Eeuo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
repo_root="$(cd -- "${script_dir}/.." && pwd -P)"

docker_bin="${DOCKER_BIN:-docker}"
compose_file="${STAYSGREEN_COMPOSE_FILE:-${repo_root}/docker-compose.prod.yml}"
env_file="${repo_root}/.env"
version_opt=""
positional_version=""
assume_yes=0
do_backup=1
dry_run=0
env_tmp=""

cleanup() {
  if [[ -n "$env_tmp" && -e "$env_tmp" ]]; then rm -f -- "$env_tmp"; fi
}
trap cleanup EXIT

die() {
  printf 'upgrade.sh: error: %s\n' "$*" >&2
  exit 1
}

info() {
  printf 'upgrade.sh: %s\n' "$*"
}

usage() {
  cat <<'EOF'
Usage: scripts/upgrade.sh [options] [VERSION]

Upgrade the production Compose stack to a pinned STAYSGREEN_VERSION.

Steps:
  1. confirm the plan (type "upgrade" unless --yes)
  2. back up the database with scripts/backup.sh (unless --no-backup)
  3. pull the target images for all services
  4. update STAYSGREEN_VERSION in .env
  5. run docker compose up -d --wait (the API applies migrations on startup)

VERSION is an image tag such as 0.2.0, 0.2, 0.3.0-rc.1 or latest. When
omitted, the existing STAYSGREEN_VERSION from .env is reused (default: latest).

Options:
      --version VERSION   Target image tag (same as the positional VERSION)
      --compose-file FILE Compose file (default: $STAYSGREEN_COMPOSE_FILE or
                          ./docker-compose.prod.yml)
      --no-backup         Skip the pre-upgrade backup (not recommended:
                          migrations are forward-only)
  -y, --yes               Skip the interactive confirmation prompt
      --dry-run           Print the plan and commands without changing anything
  -h, --help              Show this help

Environment:
  STAYSGREEN_COMPOSE_FILE, DOCKER_BIN, BACKUP_DIR, BACKUP_RETENTION,
  POSTGRES_SERVICE, GZIP_BIN, PG_DUMP_BIN

Rollback steps are printed on failure; see docs/self-hosting.md.
EOF
}

read_env_version() {
  awk '
    /^STAYSGREEN_VERSION=/ { value = substr($0, index($0, "=") + 1) }
    END { gsub(/[[:space:]]/, "", value); printf "%s", value }
  ' "$env_file"
}

validate_version() {
  local version="$1"
  if [[ ! "$version" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]]; then
    die "Invalid version '$version': expected an image tag such as 0.2.0, 0.3.0-rc.1 or latest"
  fi
}

set_env_version() {
  local version="$1"
  env_tmp="$(mktemp "${env_file}.tmp.XXXXXX")" || die "Cannot create a temporary file next to $env_file"
  awk -v version="$version" '
    BEGIN { replaced = 0 }
    /^STAYSGREEN_VERSION=/ {
      if (!replaced) {
        print "STAYSGREEN_VERSION=" version
        replaced = 1
      }
      next
    }
    { print }
    END { if (!replaced) print "STAYSGREEN_VERSION=" version }
  ' "$env_file" > "$env_tmp"
  cat -- "$env_tmp" > "$env_file"
  rm -f -- "$env_tmp"
  env_tmp=""
}

print_rollback() {
  local previous="${current_version:-<previous version>}"
  printf '\nRollback guidance:\n' >&2
  if [[ -n "$backup_file" ]]; then
    printf '  1. Stop app services: %q compose -f %q stop api monitor dashboard statuspage\n' "$docker_bin" "$compose_file" >&2
    printf '  2. Restore backup:    bash %q --yes %q\n' "${script_dir}/restore.sh" "$backup_file" >&2
    printf '  3. Pin the previous version in %s: STAYSGREEN_VERSION=%s\n' "$env_file" "$previous" >&2
  else
    printf '  1. No pre-upgrade backup was taken (--no-backup).\n' >&2
    printf '  2. Pin the previous version in %s: STAYSGREEN_VERSION=%s\n' "$env_file" "$previous" >&2
  fi
  printf '  4. Start again: %q compose -f %q up -d\n' "$docker_bin" "$compose_file" >&2
  printf 'See docs/self-hosting.md (Upgrades and rollback) for details.\n' >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      [[ $# -ge 2 ]] || die "Missing value for $1"
      [[ -z "$version_opt" ]] || die "--version specified more than once"
      version_opt="$2"
      shift 2
      ;;
    --compose-file)
      [[ $# -ge 2 ]] || die "Missing value for $1"
      compose_file="$2"
      shift 2
      ;;
    --no-backup)
      do_backup=0
      shift
      ;;
    -y|--yes)
      assume_yes=1
      shift
      ;;
    --dry-run)
      dry_run=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      break
      ;;
    -*)
      printf 'upgrade.sh: error: unknown option: %s\n\n' "$1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [[ -n "$positional_version" ]]; then
        printf 'upgrade.sh: error: unexpected argument: %s\n\n' "$1" >&2
        usage >&2
        exit 2
      fi
      positional_version="$1"
      shift
      ;;
  esac
done
while [[ $# -gt 0 ]]; do
  if [[ -n "$positional_version" ]]; then
    printf 'upgrade.sh: error: unexpected argument: %s\n\n' "$1" >&2
    usage >&2
    exit 2
  fi
  positional_version="$1"
  shift
done
if [[ -n "$version_opt" && -n "$positional_version" ]]; then
  die "Specify the target version once (positional VERSION or --version)"
fi

command -v "$docker_bin" >/dev/null 2>&1 || die "docker not found ('$docker_bin'). Install Docker or set DOCKER_BIN."
[[ -f "$compose_file" ]] || die "Compose file not found: $compose_file (use --compose-file or STAYSGREEN_COMPOSE_FILE)"
[[ -f "$env_file" && -r "$env_file" ]] || die "Environment file not found or unreadable: $env_file (copy .env.example to .env first)"
"$docker_bin" compose version >/dev/null 2>&1 || die "Docker Compose v2 is not available ('$docker_bin compose')."
if [[ "$do_backup" -eq 1 && ! -f "${script_dir}/backup.sh" ]]; then
  die "Backup script not found: ${script_dir}/backup.sh"
fi

arg_version="${version_opt:-$positional_version}"
if [[ -n "$arg_version" ]]; then
  validate_version "$arg_version"
fi

current_version="$(read_env_version)"
if [[ -n "$arg_version" ]]; then
  target_version="$arg_version"
elif [[ -n "$current_version" ]]; then
  target_version="$current_version"
else
  target_version="latest"
fi
validate_version "$target_version"

if [[ -n "$current_version" ]]; then
  current_display="$current_version"
else
  current_display="(not set; defaults to latest)"
fi
if [[ "$do_backup" -eq 1 ]]; then
  backup_display="yes (scripts/backup.sh via Compose)"
else
  backup_display="no (--no-backup)"
fi

printf '%s\n' \
  "StaysGreen upgrade plan:" \
  "  current version:    $current_display" \
  "  target version:     $target_version" \
  "  compose file:       $compose_file" \
  "  pre-upgrade backup: $backup_display" \
  "" \
  "The API applies pending database migrations automatically on startup." \
  "Migrations are forward-only: keep the pre-upgrade backup for rollback."

if [[ "$dry_run" -eq 1 ]]; then
  info "Dry run — no changes made."
  if [[ "$do_backup" -eq 1 ]]; then
    printf '  bash %q --compose --compose-file %q\n' "${script_dir}/backup.sh" "$compose_file"
  else
    printf '  (pre-upgrade backup skipped)\n'
  fi
  printf '  STAYSGREEN_VERSION=%q %q compose -f %q pull\n' "$target_version" "$docker_bin" "$compose_file"
  printf '  update STAYSGREEN_VERSION=%q in %s\n' "$target_version" "$env_file"
  printf '  %q compose -f %q up -d --wait --wait-timeout 180\n' "$docker_bin" "$compose_file"
  exit 0
fi

if [[ "$assume_yes" -eq 0 ]]; then
  printf "Type 'upgrade' to continue: "
  if ! IFS= read -r confirmation; then
    printf '\nAborted (no confirmation input).\n' >&2
    exit 1
  fi
  if [[ "$confirmation" != "upgrade" ]]; then
    printf 'Aborted: confirmation did not match "upgrade".\n' >&2
    exit 1
  fi
fi

backup_file=""
if [[ "$do_backup" -eq 1 ]]; then
  info "Creating pre-upgrade backup..."
  if ! backup_file="$(bash "${script_dir}/backup.sh" --compose --compose-file "$compose_file" --quiet)"; then
    die "Pre-upgrade backup failed; aborting before changing .env or pulling images."
  fi
  if [[ -z "$backup_file" || ! -f "$backup_file" ]]; then
    die "Pre-upgrade backup did not return a valid file; aborting."
  fi
  info "Pre-upgrade backup written: $backup_file"
fi

info "Pulling images for StaysGreen $target_version..."
if ! STAYSGREEN_VERSION="$target_version" "$docker_bin" compose -f "$compose_file" pull; then
  die "Image pull failed for version $target_version; .env and the running stack were left unchanged."
fi

if [[ "$current_version" == "$target_version" ]] && grep -q '^STAYSGREEN_VERSION=' "$env_file"; then
  info "STAYSGREEN_VERSION is already $target_version in $env_file"
else
  info "Updating STAYSGREEN_VERSION=$target_version in $env_file"
  set_env_version "$target_version"
fi

info "Starting services for StaysGreen $target_version (API applies migrations on startup)..."
if ! "$docker_bin" compose -f "$compose_file" up -d --wait --wait-timeout 180; then
  printf 'upgrade.sh: error: docker compose up failed for version %s\n' "$target_version" >&2
  print_rollback
  exit 1
fi

info "Upgrade complete: ${current_version:-latest (default)} -> $target_version"
info "Check status: $docker_bin compose -f $compose_file ps"
info "Follow logs:  $docker_bin compose -f $compose_file logs -f api monitor"
