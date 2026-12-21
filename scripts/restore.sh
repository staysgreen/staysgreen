#!/usr/bin/env bash
# Restore a StaysGreen backup (.sql.gz or .sql) into PostgreSQL using psql in
# a single transaction with ON_ERROR_STOP=1. Nothing is stopped automatically:
# stop the application services before restoring.
set -Eeuo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
repo_root="$(cd -- "${script_dir}/.." && pwd -P)"

docker_bin="${DOCKER_BIN:-docker}"
psql_bin="${PSQL_BIN:-psql}"
gzip_bin="${GZIP_BIN:-gzip}"

compose_file="${STAYSGREEN_COMPOSE_FILE:-${repo_root}/docker-compose.prod.yml}"
service="${POSTGRES_SERVICE:-postgres}"
database_url="${DATABASE_URL:-}"
force_compose=0
force_direct=0
assume_yes=0
backup_file=""

die() {
  printf 'restore.sh: error: %s\n' "$*" >&2
  exit 1
}

warn() {
  printf 'restore.sh: WARNING: %s\n' "$*" >&2
}

info() {
  printf 'restore.sh: %s\n' "$*"
}

usage() {
  cat <<'EOF'
Usage: scripts/restore.sh [options] <backup.sql.gz|backup.sql>

Restore a gzip-compressed StaysGreen backup (or a plain .sql dump) with psql.
The restore runs in one transaction with ON_ERROR_STOP=1: any SQL error rolls
back and exits non-zero.

Stop the application services before restoring:
  docker compose -f docker-compose.prod.yml stop api monitor dashboard statuspage

By default psql runs inside the Compose postgres service. Direct mode uses a
local psql and --database-url (or DATABASE_URL):
  scripts/restore.sh --database-url 'postgres://...' backup.sql.gz

Options:
  -y, --yes                Skip the interactive confirmation prompt
  -f, --compose-file FILE  Compose file (default: $STAYSGREEN_COMPOSE_FILE or
                           ./docker-compose.prod.yml)
  -s, --service NAME       Compose PostgreSQL service name (default: postgres)
      --database-url URL   Use direct mode with this PostgreSQL URL
      --compose            Force Compose mode even when DATABASE_URL is set
  -h, --help               Show this help

Interactive confirmation requires typing exactly: restore

Environment:
  STAYSGREEN_COMPOSE_FILE, POSTGRES_SERVICE, DATABASE_URL, DOCKER_BIN,
  PSQL_BIN, GZIP_BIN

Start the stack again after restoring:
  docker compose -f docker-compose.prod.yml up -d
The API applies pending migrations automatically on startup.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -y|--yes)
      assume_yes=1
      shift
      ;;
    -f|--compose-file)
      [[ $# -ge 2 ]] || die "Missing value for $1"
      compose_file="$2"
      shift 2
      ;;
    -s|--service)
      [[ $# -ge 2 ]] || die "Missing value for $1"
      service="$2"
      shift 2
      ;;
    --database-url)
      [[ $# -ge 2 ]] || die "Missing value for $1"
      database_url="$2"
      force_direct=1
      shift 2
      ;;
    --compose)
      force_compose=1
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
      printf 'restore.sh: error: unknown option: %s\n\n' "$1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [[ -n "$backup_file" ]]; then
        printf 'restore.sh: error: unexpected argument: %s\n\n' "$1" >&2
        usage >&2
        exit 2
      fi
      backup_file="$1"
      shift
      ;;
  esac
done
while [[ $# -gt 0 ]]; do
  if [[ -n "$backup_file" ]]; then
    printf 'restore.sh: error: unexpected argument: %s\n\n' "$1" >&2
    usage >&2
    exit 2
  fi
  backup_file="$1"
  shift
done

if [[ -z "$backup_file" ]]; then
  printf 'restore.sh: error: missing backup file argument\n\n' >&2
  usage >&2
  exit 2
fi
[[ -f "$backup_file" && -r "$backup_file" ]] || die "Backup file not found or not readable: $backup_file"
[[ -s "$backup_file" ]] || die "Backup file is empty: $backup_file"

if [[ "$force_compose" -eq 1 && "$force_direct" -eq 1 ]]; then
  die "Use either --compose or --database-url, not both"
fi
if [[ "$force_compose" -eq 1 ]]; then
  mode="compose"
elif [[ "$force_direct" -eq 1 || -n "$database_url" ]]; then
  mode="direct"
else
  mode="compose"
fi
if [[ "$mode" == "direct" && -z "$database_url" ]]; then
  die "Direct mode requires --database-url URL or DATABASE_URL in the environment"
fi
if [[ -z "$service" ]]; then
  die "PostgreSQL service name must not be empty"
fi

case "$backup_file" in
  *.gz) is_gzip=1 ;;
  *.sql) is_gzip=0 ;;
  *) die "Unsupported backup file extension (expected .sql.gz or .sql): $backup_file" ;;
esac

if [[ "$is_gzip" -eq 1 ]]; then
  command -v "$gzip_bin" >/dev/null 2>&1 || die "gzip not found ('$gzip_bin'). Install gzip or set GZIP_BIN."
  "$gzip_bin" -t -- "$backup_file" >/dev/null 2>&1 || die "Backup file is not a valid gzip archive: $backup_file"
fi

if [[ "$mode" == "compose" ]]; then
  [[ -f "$compose_file" ]] || die "Compose file not found: $compose_file (use --compose-file or STAYSGREEN_COMPOSE_FILE)"
  command -v "$docker_bin" >/dev/null 2>&1 || die "docker not found ('$docker_bin'). Install Docker or set DOCKER_BIN, or use --database-url."
  "$docker_bin" compose version >/dev/null 2>&1 || die "Docker Compose v2 is not available ('$docker_bin compose'). Install the compose plugin or use --database-url."
else
  command -v "$psql_bin" >/dev/null 2>&1 || die "psql not found ('$psql_bin'). Install PostgreSQL client tools, set PSQL_BIN, or use Compose mode."
fi

warn "Restoring overwrites database objects and data from: $backup_file"
warn "Stop the StaysGreen application services first so nothing writes mid-restore:"
if [[ "$mode" == "compose" ]]; then
  printf '  docker compose -f %s stop api monitor dashboard statuspage\n' "$compose_file" >&2
else
  printf '  docker compose -f docker-compose.prod.yml stop api monitor dashboard statuspage\n' >&2
fi

if [[ "$assume_yes" -eq 0 ]]; then
  printf "Type 'restore' to continue: "
  if ! IFS= read -r confirmation; then
    printf '\nAborted (no confirmation input).\n' >&2
    exit 1
  fi
  if [[ "$confirmation" != "restore" ]]; then
    printf 'Aborted: confirmation did not match "restore".\n' >&2
    exit 1
  fi
fi

restore_stream() {
  if [[ "$is_gzip" -eq 1 ]]; then
    "$gzip_bin" -dc -- "$backup_file"
  else
    cat -- "$backup_file"
  fi
}

compose_psql_cmd='psql --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

info "Restoring $backup_file ..."
if [[ "$mode" == "compose" ]]; then
  if ! restore_stream | "$docker_bin" compose -f "$compose_file" exec -T "$service" sh -c "$compose_psql_cmd"; then
    die "Restore failed; psql stopped on the first error (ON_ERROR_STOP=1) and rolled back the transaction."
  fi
else
  if ! restore_stream | "$psql_bin" --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction --dbname="$database_url"; then
    die "Restore failed; psql stopped on the first error (ON_ERROR_STOP=1) and rolled back the transaction."
  fi
fi

info "Restore completed: $backup_file"
if [[ "$mode" == "compose" ]]; then
  info "Start the stack again: $docker_bin compose -f $compose_file up -d"
fi
info "The API applies pending migrations automatically on startup."
