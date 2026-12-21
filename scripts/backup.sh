#!/usr/bin/env bash
# Back up the StaysGreen PostgreSQL database as a timestamped, gzip-compressed
# plain SQL dump. Uses `docker compose exec` against the postgres service by
# default, or a direct PostgreSQL connection (--database-url or DATABASE_URL).
set -Eeuo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
repo_root="$(cd -- "${script_dir}/.." && pwd -P)"

docker_bin="${DOCKER_BIN:-docker}"
pg_dump_bin="${PG_DUMP_BIN:-pg_dump}"
gzip_bin="${GZIP_BIN:-gzip}"

backup_dir="${BACKUP_DIR:-${repo_root}/backups}"
retention="${BACKUP_RETENTION:-14}"
compose_file="${STAYSGREEN_COMPOSE_FILE:-${repo_root}/docker-compose.prod.yml}"
service="${POSTGRES_SERVICE:-postgres}"
database_url="${DATABASE_URL:-}"
force_compose=0
force_direct=0
quiet=0
tmp_dump=""
tmp_gz=""

cleanup() {
  if [[ -n "$tmp_gz" && -e "$tmp_gz" ]]; then rm -f -- "$tmp_gz"; fi
  if [[ -n "$tmp_dump" && -e "$tmp_dump" ]]; then rm -f -- "$tmp_dump"; fi
}
trap cleanup EXIT

die() {
  printf 'backup.sh: error: %s\n' "$*" >&2
  exit 1
}

info() {
  if [[ "$quiet" -eq 0 ]]; then
    printf 'backup.sh: %s\n' "$*"
  fi
}

usage() {
  cat <<'EOF'
Usage: scripts/backup.sh [options]

Create a timestamped gzip-compressed plain SQL backup of StaysGreen's
PostgreSQL database. Backups are written with mode 0600.

By default pg_dump runs inside the Compose postgres service:
  docker compose -f docker-compose.prod.yml exec -T postgres sh -c 'pg_dump ...'

Direct mode uses a local pg_dump and a PostgreSQL connection URL:
  scripts/backup.sh --database-url 'postgres://user:pass@host:5432/db'
  DATABASE_URL='postgres://...' scripts/backup.sh

Options:
  -d, --dir DIR            Backup directory (default: $BACKUP_DIR or ./backups)
  -r, --retention N        Keep the newest N backups; 0 keeps all (default: 14)
  -f, --compose-file FILE  Compose file (default: $STAYSGREEN_COMPOSE_FILE or
                           ./docker-compose.prod.yml)
  -s, --service NAME       Compose PostgreSQL service name (default: postgres)
      --database-url URL   Use direct mode with this PostgreSQL URL
      --compose            Force Compose mode even when DATABASE_URL is set
  -q, --quiet              Only print the path of the written backup
  -h, --help               Show this help

Environment:
  BACKUP_DIR, BACKUP_RETENTION, STAYSGREEN_COMPOSE_FILE, POSTGRES_SERVICE,
  DATABASE_URL, DOCKER_BIN, PG_DUMP_BIN, GZIP_BIN

Backups include the schema and data as plain SQL (--clean --if-exists).
Restore with scripts/restore.sh; stop the app services first.
EOF
}

prune_old_backups() {
  local dir="$1"
  local keep="$2"
  local -a files=()
  local file old
  local removed=0
  if (( keep == 0 )); then
    printf '0'
    return 0
  fi
  while IFS= read -r file; do
    if [[ -n "$file" ]]; then
      files+=("$file")
    fi
  done < <(find "$dir" -maxdepth 1 -type f -name 'staysgreen-backup-*.sql.gz' -print | LC_ALL=C sort -r)
  if (( ${#files[@]} > keep )); then
    for old in "${files[@]:keep}"; do
      rm -f -- "$old" || die "Failed to prune old backup: $old"
      removed=$((removed + 1))
    done
  fi
  printf '%s' "$removed"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -d|--dir)
      [[ $# -ge 2 ]] || die "Missing value for $1"
      backup_dir="$2"
      shift 2
      ;;
    -r|--retention)
      [[ $# -ge 2 ]] || die "Missing value for $1"
      retention="$2"
      shift 2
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
    -q|--quiet)
      quiet=1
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
      printf 'backup.sh: error: unknown option: %s\n\n' "$1" >&2
      usage >&2
      exit 2
      ;;
    *)
      printf 'backup.sh: error: unexpected argument: %s\n\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done
if [[ $# -gt 0 ]]; then
  printf 'backup.sh: error: unexpected argument: %s\n\n' "$1" >&2
  usage >&2
  exit 2
fi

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
if [[ ! "$retention" =~ ^[0-9]+$ ]]; then
  die "Invalid --retention value '$retention' (expected a non-negative integer)"
fi
if [[ -z "$service" ]]; then
  die "PostgreSQL service name must not be empty"
fi

command -v "$gzip_bin" >/dev/null 2>&1 || die "gzip not found ('$gzip_bin'). Install gzip or set GZIP_BIN."
if [[ "$mode" == "compose" ]]; then
  [[ -f "$compose_file" ]] || die "Compose file not found: $compose_file (use --compose-file or STAYSGREEN_COMPOSE_FILE)"
  command -v "$docker_bin" >/dev/null 2>&1 || die "docker not found ('$docker_bin'). Install Docker or set DOCKER_BIN, or use --database-url."
  "$docker_bin" compose version >/dev/null 2>&1 || die "Docker Compose v2 is not available ('$docker_bin compose'). Install the compose plugin or use --database-url."
else
  command -v "$pg_dump_bin" >/dev/null 2>&1 || die "pg_dump not found ('$pg_dump_bin'). Install PostgreSQL client tools, set PG_DUMP_BIN, or use Compose mode."
fi

if ! mkdir -p -- "$backup_dir" 2>/dev/null; then
  die "Cannot create backup directory: $backup_dir"
fi
[[ -w "$backup_dir" ]] || die "Backup directory is not writable: $backup_dir"

umask 077
tmp_dump="$(mktemp "${backup_dir}/.staysgreen-backup.XXXXXX")" || die "Cannot create a temporary file in $backup_dir"
tmp_gz="${tmp_dump}.gz"

if [[ "$mode" == "compose" ]]; then
  if ! "$docker_bin" compose -f "$compose_file" exec -T "$service" sh -c \
    'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges --clean --if-exists' \
    > "$tmp_dump"; then
    die "pg_dump failed via docker compose (service '$service', file '$compose_file'). Is the stack running? Check: $docker_bin compose -f $compose_file ps"
  fi
else
  if ! "$pg_dump_bin" --no-owner --no-privileges --clean --if-exists --dbname="$database_url" > "$tmp_dump"; then
    die "pg_dump failed for the configured DATABASE_URL"
  fi
fi

[[ -s "$tmp_dump" ]] || die "pg_dump produced an empty dump; refusing to write a backup"

if ! "$gzip_bin" -c -- "$tmp_dump" > "$tmp_gz"; then
  die "gzip failed while compressing the dump"
fi
chmod 600 -- "$tmp_gz"

timestamp="$(date -u +%Y%m%d-%H%M%S)"
output_file="${backup_dir}/staysgreen-backup-${timestamp}.sql.gz"
if [[ -e "$output_file" ]]; then
  output_file="${backup_dir}/staysgreen-backup-${timestamp}-$$.sql.gz"
fi
mv -f -- "$tmp_gz" "$output_file"
tmp_gz=""
rm -f -- "$tmp_dump"
tmp_dump=""

pruned="$(prune_old_backups "$backup_dir" "$retention")"
size="$(du -h -- "$output_file" | awk '{print $1}')"

if [[ "$quiet" -eq 1 ]]; then
  printf '%s\n' "$output_file"
else
  info "Backup written: $output_file ($size)"
  if [[ "$mode" == "compose" ]]; then
    info "Source: Compose service '$service' ($compose_file)"
  else
    info "Source: direct PostgreSQL connection"
  fi
  if (( retention == 0 )); then
    info "Retention disabled (--retention 0); keeping all backups in $backup_dir"
  elif (( pruned > 0 )); then
    info "Pruned $pruned old backup(s); keeping the newest $retention in $backup_dir"
  else
    info "Retention: keeping the newest $retention backup(s) in $backup_dir"
  fi
fi
