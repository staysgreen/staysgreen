/**
 * Tests for the operational shell scripts under scripts/ and k6 syntax check.
 * Uses fake docker/pg_dump/psql binaries and temp directories — no Docker or
 * PostgreSQL is required. Runs with `node --test scripts/scripts.test.mjs`.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptsDir, "..");
const backupScript = path.join(scriptsDir, "backup.sh");
const restoreScript = path.join(scriptsDir, "restore.sh");
const upgradeScript = path.join(scriptsDir, "upgrade.sh");
const loadtestScript = path.join(scriptsDir, "loadtest.js");

const CLEAR_ENV_KEYS = [
  "DATABASE_URL",
  "BACKUP_DIR",
  "BACKUP_RETENTION",
  "STAYSGREEN_COMPOSE_FILE",
  "STAYSGREEN_VERSION",
  "POSTGRES_SERVICE",
  "DOCKER_BIN",
  "PG_DUMP_BIN",
  "PSQL_BIN",
  "GZIP_BIN",
  "COMPOSE_FILE",
  "COMPOSE_PROJECT_NAME",
  "FAKE_DOCKER_LOG",
  "FAKE_DOCKER_EXEC_STDOUT",
  "FAKE_DOCKER_EXEC_STDIN",
  "FAKE_DOCKER_EXEC_EXIT",
  "FAKE_DOCKER_FAIL_MATCH",
  "FAKE_PG_DUMP_LOG",
  "FAKE_PG_DUMP_STDOUT",
  "FAKE_PG_DUMP_EXIT",
  "FAKE_PSQL_LOG",
  "FAKE_PSQL_STDIN",
  "FAKE_PSQL_EXIT",
];

function makeTempDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), `staysgreen-${prefix}-`));
}

function cleanEnv(overrides = {}) {
  const env = { ...process.env };
  for (const key of CLEAR_ENV_KEYS) delete env[key];
  return { ...env, ...overrides };
}

function run(script, args = [], { cwd = rootDir, env = {}, input, command } = {}) {
  return spawnSync(command ?? "bash", command ? args : [script, ...args], {
    cwd,
    env: cleanEnv(env),
    input,
    encoding: "utf8",
    timeout: 20_000,
  });
}

function writeExecutable(file, content) {
  writeFileSync(file, content);
  chmodSync(file, 0o755);
}

function fakeBinDir(tmp) {
  const bin = path.join(tmp, "bin");
  mkdirSync(bin, { recursive: true });

  writeExecutable(
    path.join(bin, "docker"),
    `#!/usr/bin/env bash
set -euo pipefail
if [[ -n "\${FAKE_DOCKER_LOG:-}" ]]; then
  printf '%s | STAYSGREEN_VERSION=%s\\n' "$*" "\${STAYSGREEN_VERSION:-}" >> "$FAKE_DOCKER_LOG"
fi
if [[ "\${1:-}" == "compose" && "\${2:-}" == "version" ]]; then
  exit 0
fi
if [[ -n "\${FAKE_DOCKER_FAIL_MATCH:-}" && " $* " == *"\${FAKE_DOCKER_FAIL_MATCH}"* ]]; then
  exit 1
fi
if [[ " $* " == *" exec "* ]]; then
  if [[ -n "\${FAKE_DOCKER_EXEC_STDIN:-}" ]]; then
    cat > "$FAKE_DOCKER_EXEC_STDIN"
  fi
  if [[ -n "\${FAKE_DOCKER_EXEC_STDOUT:-}" ]]; then
    printf '%s' "$FAKE_DOCKER_EXEC_STDOUT"
  fi
  exit "\${FAKE_DOCKER_EXEC_EXIT:-0}"
fi
exit 0
`,
  );

  writeExecutable(
    path.join(bin, "pg_dump"),
    `#!/usr/bin/env bash
set -euo pipefail
if [[ -n "\${FAKE_PG_DUMP_LOG:-}" ]]; then
  printf '%s\\n' "$*" >> "$FAKE_PG_DUMP_LOG"
fi
if [[ -n "\${FAKE_PG_DUMP_STDOUT:-}" ]]; then
  printf '%s' "$FAKE_PG_DUMP_STDOUT"
fi
exit "\${FAKE_PG_DUMP_EXIT:-0}"
`,
  );

  writeExecutable(
    path.join(bin, "psql"),
    `#!/usr/bin/env bash
set -euo pipefail
if [[ -n "\${FAKE_PSQL_LOG:-}" ]]; then
  printf '%s\\n' "$*" >> "$FAKE_PSQL_LOG"
fi
if [[ -n "\${FAKE_PSQL_STDIN:-}" ]]; then
  cat > "$FAKE_PSQL_STDIN"
fi
exit "\${FAKE_PSQL_EXIT:-0}"
`,
  );

  return bin;
}

function readIfExists(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

function writeSqlGz(file, sql) {
  writeFileSync(file, gzipSync(Buffer.from(sql, "utf8")));
}

function makeUpgradeRepo(tmp) {
  const repo = path.join(tmp, "repo");
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  for (const name of ["backup.sh", "restore.sh", "upgrade.sh"]) {
    copyFileSync(path.join(scriptsDir, name), path.join(repo, "scripts", name));
  }
  writeFileSync(path.join(repo, "docker-compose.prod.yml"), "# fake compose file\n");
  writeFileSync(
    path.join(repo, ".env"),
    "# comment\nPOSTGRES_PASSWORD=secret\nJWT_SECRET=unit-test-secret\nSTAYSGREEN_VERSION=0.2.0\nOTHER=keep\n",
  );
  return {
    repo,
    composeFile: path.join(repo, "docker-compose.prod.yml"),
    envFile: path.join(repo, ".env"),
    upgrade: path.join(repo, "scripts", "upgrade.sh"),
    backupDir: path.join(repo, "backups"),
  };
}

function sqlBackupFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /^staysgreen-backup-.*\.sql\.gz$/.test(name))
    .sort();
}

describe("shell and load-test syntax", () => {
  test("all shell scripts pass bash -n", () => {
    for (const script of [backupScript, restoreScript, upgradeScript]) {
      const result = spawnSync("bash", ["-n", script], { encoding: "utf8" });
      assert.equal(result.status, 0, `${script}: ${result.stderr}`);
    }
  });

  test("loadtest.js is valid ES module syntax", () => {
    const result = spawnSync(process.execPath, ["--input-type=module", "--check"], {
      input: readFileSync(loadtestScript, "utf8"),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  });
});

describe("backup.sh", () => {
  test("prints usage with --help", () => {
    const result = run(backupScript, ["--help"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Usage: scripts\/backup\.sh/);
    assert.match(result.stdout, /--retention N/);
    assert.match(result.stdout, /--database-url URL/);
  });

  test("creates a timestamped gzip backup via Compose, sets mode 0600 and prunes old files", () => {
    const tmp = makeTempDir("backup-compose");
    const bin = fakeBinDir(tmp);
    const composeFile = path.join(tmp, "docker-compose.prod.yml");
    writeFileSync(composeFile, "# fake\n");
    const backupDir = path.join(tmp, "backups");
    mkdirSync(backupDir);
    for (const name of [
      "staysgreen-backup-20200101-000000.sql.gz",
      "staysgreen-backup-20200102-000000.sql.gz",
      "staysgreen-backup-20200103-000000.sql.gz",
    ]) {
      writeFileSync(path.join(backupDir, name), "old");
    }
    writeFileSync(path.join(backupDir, "keep-me.txt"), "keep");
    const log = path.join(tmp, "docker.log");
    const sql = "CREATE TABLE example (id int);\nINSERT INTO example VALUES (1);\n";

    const result = run(
      backupScript,
      ["--dir", backupDir, "--retention", "2", "--compose-file", composeFile],
      {
        env: {
          DOCKER_BIN: path.join(bin, "docker"),
          FAKE_DOCKER_LOG: log,
          FAKE_DOCKER_EXEC_STDOUT: sql,
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /Backup written: .*staysgreen-backup-.*\.sql\.gz/);
    assert.match(result.stdout, /Source: Compose service 'postgres'/);
    assert.match(result.stdout, /Pruned 2 old backup\(s\); keeping the newest 2/);

    const files = sqlBackupFiles(backupDir);
    assert.equal(files.length, 2);
    assert.ok(files.includes("staysgreen-backup-20200103-000000.sql.gz"));
    assert.ok(!existsSync(path.join(backupDir, "staysgreen-backup-20200101-000000.sql.gz")));
    assert.ok(!existsSync(path.join(backupDir, "staysgreen-backup-20200102-000000.sql.gz")));
    assert.ok(existsSync(path.join(backupDir, "keep-me.txt")));

    const newest = files.find((name) => !name.startsWith("staysgreen-backup-2020"));
    assert.ok(newest);
    assert.match(newest, /^staysgreen-backup-\d{8}-\d{6}(-\d+)?\.sql\.gz$/);
    const outputPath = path.join(backupDir, newest);
    assert.equal(gunzipSync(readFileSync(outputPath)).toString("utf8"), sql);
    assert.equal(statSync(outputPath).mode & 0o777, 0o600);

    const logText = readFileSync(log, "utf8");
    assert.match(
      logText,
      /compose -f .*docker-compose\.prod\.yml exec -T postgres sh -c pg_dump -U "\$POSTGRES_USER" -d "\$POSTGRES_DB" --no-owner --no-privileges --clean --if-exists/,
    );
  });

  test("uses direct DATABASE_URL mode without Docker and supports --quiet", () => {
    const tmp = makeTempDir("backup-direct");
    const bin = fakeBinDir(tmp);
    const backupDir = path.join(tmp, "backups");
    const log = path.join(tmp, "pg_dump.log");
    const sql = "SELECT 42;\n";
    const url = "postgres://user:secret@db.example.com:5432/staysgreen";

    const result = run(backupScript, ["--dir", backupDir, "--retention", "0"], {
      env: {
        DATABASE_URL: url,
        DOCKER_BIN: path.join(tmp, "definitely-missing-docker"),
        PG_DUMP_BIN: path.join(bin, "pg_dump"),
        FAKE_PG_DUMP_LOG: log,
        FAKE_PG_DUMP_STDOUT: sql,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Source: direct PostgreSQL connection/);
    assert.match(result.stdout, /Retention disabled/);
    assert.match(readFileSync(log, "utf8"), /--no-owner --no-privileges --clean --if-exists --dbname=postgres:\/\/user:secret@db\.example\.com:5432\/staysgreen/);

    const files = sqlBackupFiles(backupDir);
    assert.equal(files.length, 1);
    assert.equal(
      gunzipSync(readFileSync(path.join(backupDir, files[0]))).toString("utf8"),
      sql,
    );

    const quietDir = path.join(tmp, "quiet-backups");
    const quietLog = path.join(tmp, "pg_dump-quiet.log");
    const quiet = run(
      backupScript,
      [
        "--dir",
        quietDir,
        "--quiet",
        "--database-url",
        "postgres://user:secret@db.example.com:5432/staysgreen",
      ],
      {
        env: {
          DOCKER_BIN: path.join(tmp, "definitely-missing-docker"),
          PG_DUMP_BIN: path.join(bin, "pg_dump"),
          FAKE_PG_DUMP_LOG: quietLog,
          FAKE_PG_DUMP_STDOUT: sql,
        },
      },
    );
    assert.equal(quiet.status, 0, quiet.stderr);
    const quietFiles = sqlBackupFiles(quietDir);
    assert.equal(quietFiles.length, 1);
    assert.equal(quiet.stdout.trim(), path.join(quietDir, quietFiles[0]));
    assert.equal(quiet.stderr, "");
  });

  test("--compose forces Compose mode even when DATABASE_URL is exported", () => {
    const tmp = makeTempDir("backup-force-compose");
    const bin = fakeBinDir(tmp);
    const composeFile = path.join(tmp, "docker-compose.prod.yml");
    writeFileSync(composeFile, "# fake\n");
    const backupDir = path.join(tmp, "backups");
    const dockerLog = path.join(tmp, "docker.log");
    const pgLog = path.join(tmp, "pg.log");

    const result = run(
      backupScript,
      ["--compose", "--compose-file", composeFile, "--dir", backupDir],
      {
        env: {
          DATABASE_URL: "postgres://should-not-be-used",
          DOCKER_BIN: path.join(bin, "docker"),
          PG_DUMP_BIN: path.join(bin, "pg_dump"),
          FAKE_DOCKER_LOG: dockerLog,
          FAKE_DOCKER_EXEC_STDOUT: "SELECT 1;\n",
          FAKE_PG_DUMP_LOG: pgLog,
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(dockerLog, "utf8"), /exec -T postgres/);
    assert.equal(readIfExists(pgLog), "");
  });

  test("reports missing tools, missing compose file and invalid options clearly", () => {
    const tmp = makeTempDir("backup-errors");
    const bin = fakeBinDir(tmp);
    const composeFile = path.join(tmp, "docker-compose.prod.yml");
    writeFileSync(composeFile, "# fake\n");

    const missingCompose = run(backupScript, ["--compose-file", path.join(tmp, "nope.yml")], {
      env: { DOCKER_BIN: path.join(bin, "docker") },
    });
    assert.notEqual(missingCompose.status, 0);
    assert.match(missingCompose.stderr, /Compose file not found/);

    const missingDocker = run(backupScript, ["--compose-file", composeFile], {
      env: { DOCKER_BIN: path.join(tmp, "missing-docker") },
    });
    assert.notEqual(missingDocker.status, 0);
    assert.match(missingDocker.stderr, /docker not found/);

    const missingPgDump = run(backupScript, ["--database-url", "postgres://x/y"], {
      env: { PG_DUMP_BIN: path.join(tmp, "missing-pg-dump") },
    });
    assert.notEqual(missingPgDump.status, 0);
    assert.match(missingPgDump.stderr, /pg_dump not found/);

    const missingGzip = run(backupScript, ["--database-url", "postgres://x/y"], {
      env: { GZIP_BIN: path.join(tmp, "missing-gzip") },
    });
    assert.notEqual(missingGzip.status, 0);
    assert.match(missingGzip.stderr, /gzip not found/);

    const badRetention = run(backupScript, ["--retention", "abc"]);
    assert.notEqual(badRetention.status, 0);
    assert.match(badRetention.stderr, /Invalid --retention/);

    const conflicting = run(backupScript, ["--compose", "--database-url", "postgres://x/y"]);
    assert.notEqual(conflicting.status, 0);
    assert.match(conflicting.stderr, /Use either --compose or --database-url/);

    const unknown = run(backupScript, ["--bogus"]);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /unknown option: --bogus/);
  });

  test("fails cleanly on pg_dump failure or an empty dump without leaving temp files", () => {
    const tmp = makeTempDir("backup-fail");
    const bin = fakeBinDir(tmp);
    const composeFile = path.join(tmp, "docker-compose.prod.yml");
    writeFileSync(composeFile, "# fake\n");
    const backupDir = path.join(tmp, "backups");

    const failed = run(backupScript, ["--dir", backupDir, "--compose-file", composeFile], {
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_EXEC_STDOUT: "partial sql",
        FAKE_DOCKER_EXEC_EXIT: "1",
      },
    });
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /pg_dump failed via docker compose/);
    assert.deepEqual(readdirSync(backupDir), []);

    const empty = run(backupScript, ["--dir", backupDir, "--compose-file", composeFile], {
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_EXEC_STDOUT: "",
      },
    });
    assert.notEqual(empty.status, 0);
    assert.match(empty.stderr, /empty dump/);
    assert.deepEqual(readdirSync(backupDir), []);
  });
});

describe("restore.sh", () => {
  test("prints usage with --help", () => {
    const result = run(restoreScript, ["--help"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Usage: scripts\/restore\.sh/);
    assert.match(result.stdout, /--yes/);
    assert.match(result.stdout, /ON_ERROR_STOP=1/);
  });

  test("warns to stop services and requires explicit confirmation unless --yes", () => {
    const tmp = makeTempDir("restore-confirm");
    const bin = fakeBinDir(tmp);
    const composeFile = path.join(tmp, "docker-compose.prod.yml");
    writeFileSync(composeFile, "# fake\n");
    const backup = path.join(tmp, "backup.sql.gz");
    const sql = "SELECT 1;\nSELECT 2;\n";
    writeSqlGz(backup, sql);
    const log = path.join(tmp, "docker.log");
    const stdinFile = path.join(tmp, "stdin.sql");

    const eof = run(restoreScript, ["--compose-file", composeFile, backup], {
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_EXEC_STDIN: stdinFile,
      },
      input: "",
    });
    assert.notEqual(eof.status, 0);
    assert.match(eof.stderr, /WARNING: Restoring overwrites/);
    assert.match(eof.stderr, /api monitor dashboard statuspage/);
    assert.match(eof.stderr, /Aborted \(no confirmation input\)/);
    assert.doesNotMatch(readIfExists(log), /exec/);
    assert.ok(!existsSync(stdinFile));

    const wrong = run(restoreScript, ["--compose-file", composeFile, backup], {
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_EXEC_STDIN: stdinFile,
      },
      input: "yes\n",
    });
    assert.notEqual(wrong.status, 0);
    assert.match(wrong.stderr, /confirmation did not match "restore"/);
    assert.doesNotMatch(readIfExists(log), /exec/);

    const confirmed = run(restoreScript, ["--compose-file", composeFile, backup], {
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_EXEC_STDIN: stdinFile,
      },
      input: "restore\n",
    });
    assert.equal(confirmed.status, 0, confirmed.stderr);
    assert.equal(readFileSync(stdinFile, "utf8"), sql);
    const logText = readFileSync(log, "utf8");
    assert.match(
      logText,
      /compose -f .*docker-compose\.prod\.yml exec -T postgres sh -c psql --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction -U "\$POSTGRES_USER" -d "\$POSTGRES_DB"/,
    );
    assert.match(confirmed.stdout, /Restore completed/);
    assert.match(confirmed.stdout, /Start the stack again/);
  });

  test("--yes skips the prompt and supports plain .sql backups", () => {
    const tmp = makeTempDir("restore-yes");
    const bin = fakeBinDir(tmp);
    const composeFile = path.join(tmp, "docker-compose.prod.yml");
    writeFileSync(composeFile, "# fake\n");
    const sql = "CREATE TABLE plain (id int);\n";
    const backup = path.join(tmp, "backup.sql");
    writeFileSync(backup, sql);
    const log = path.join(tmp, "docker.log");
    const stdinFile = path.join(tmp, "stdin.sql");

    const result = run(restoreScript, ["--yes", "--compose-file", composeFile, backup], {
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_EXEC_STDIN: stdinFile,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /WARNING: Restoring overwrites/);
    assert.match(result.stderr, /api monitor dashboard statuspage/);
    assert.equal(readFileSync(stdinFile, "utf8"), sql);
    assert.match(readFileSync(log, "utf8"), /exec -T postgres/);
  });

  test("direct mode invokes psql safely and never prints the database URL", () => {
    const tmp = makeTempDir("restore-direct");
    const bin = fakeBinDir(tmp);
    const backup = path.join(tmp, "backup.sql.gz");
    const sql = "SELECT 7;\n";
    writeSqlGz(backup, sql);
    const log = path.join(tmp, "psql.log");
    const stdinFile = path.join(tmp, "stdin.sql");
    const url = "postgres://user:supersecretpassword@db.example.com:5432/staysgreen";

    const result = run(
      restoreScript,
      ["--yes", "--database-url", url, backup],
      {
        env: {
          DOCKER_BIN: path.join(tmp, "definitely-missing-docker"),
          PSQL_BIN: path.join(bin, "psql"),
          FAKE_PSQL_LOG: log,
          FAKE_PSQL_STDIN: stdinFile,
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(stdinFile, "utf8"), sql);
    assert.match(
      readFileSync(log, "utf8"),
      /--no-psqlrc -v ON_ERROR_STOP=1 --single-transaction --dbname=postgres:\/\/user:supersecretpassword@db\.example\.com:5432\/staysgreen/,
    );
    assert.ok(!result.stdout.includes("supersecretpassword"));
    assert.ok(!result.stderr.includes("supersecretpassword"));
  });

  test("rejects corrupt gzip, unsupported/missing files and missing tools", () => {
    const tmp = makeTempDir("restore-errors");
    const bin = fakeBinDir(tmp);
    const composeFile = path.join(tmp, "docker-compose.prod.yml");
    writeFileSync(composeFile, "# fake\n");
    const log = path.join(tmp, "docker.log");

    const corrupt = path.join(tmp, "corrupt.sql.gz");
    writeFileSync(corrupt, "definitely not gzip");
    const corruptResult = run(restoreScript, ["--yes", "--compose-file", composeFile, corrupt], {
      env: { DOCKER_BIN: path.join(bin, "docker"), FAKE_DOCKER_LOG: log },
    });
    assert.notEqual(corruptResult.status, 0);
    assert.match(corruptResult.stderr, /not a valid gzip archive/);
    assert.doesNotMatch(readIfExists(log), /exec/);

    const unsupported = path.join(tmp, "backup.dump");
    writeFileSync(unsupported, "data");
    const unsupportedResult = run(restoreScript, ["--yes", unsupported]);
    assert.notEqual(unsupportedResult.status, 0);
    assert.match(unsupportedResult.stderr, /Unsupported backup file extension/);

    const missing = run(restoreScript, ["--yes", path.join(tmp, "nope.sql.gz")]);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /Backup file not found/);

    const empty = path.join(tmp, "empty.sql");
    writeFileSync(empty, "");
    const emptyResult = run(restoreScript, ["--yes", empty]);
    assert.notEqual(emptyResult.status, 0);
    assert.match(emptyResult.stderr, /Backup file is empty/);

    const valid = path.join(tmp, "valid.sql.gz");
    writeSqlGz(valid, "SELECT 1;\n");

    const noDocker = run(restoreScript, ["--yes", "--compose-file", composeFile, valid], {
      env: { DOCKER_BIN: path.join(tmp, "missing-docker") },
    });
    assert.notEqual(noDocker.status, 0);
    assert.match(noDocker.stderr, /docker not found/);

    const noPsql = run(restoreScript, ["--yes", "--database-url", "postgres://x/y", valid], {
      env: { PSQL_BIN: path.join(tmp, "missing-psql") },
    });
    assert.notEqual(noPsql.status, 0);
    assert.match(noPsql.stderr, /psql not found/);

    const missingArg = run(restoreScript, []);
    assert.equal(missingArg.status, 2);
    assert.match(missingArg.stderr, /missing backup file argument/);
  });

  test("propagates psql failure with a clear message", () => {
    const tmp = makeTempDir("restore-fail");
    const bin = fakeBinDir(tmp);
    const composeFile = path.join(tmp, "docker-compose.prod.yml");
    writeFileSync(composeFile, "# fake\n");
    const backup = path.join(tmp, "backup.sql.gz");
    writeSqlGz(backup, "BROKEN SQL;\n");
    const log = path.join(tmp, "docker.log");

    const result = run(restoreScript, ["--yes", "--compose-file", composeFile, backup], {
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_EXEC_EXIT: "3",
      },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Restore failed/);
    assert.match(readIfExists(log), /exec -T postgres/);
  });
});

describe("upgrade.sh", () => {
  test("prints usage with --help", () => {
    const result = run(upgradeScript, ["--help"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Usage: scripts\/upgrade\.sh/);
    assert.match(result.stdout, /--version VERSION/);
    assert.match(result.stdout, /--no-backup/);
    assert.match(result.stdout, /--dry-run/);
  });

  test("--dry-run prints the plan without changing .env or calling pull/up", () => {
    const tmp = makeTempDir("upgrade-dry");
    const bin = fakeBinDir(tmp);
    const { repo, envFile, backupDir, upgrade } = makeUpgradeRepo(tmp);
    const log = path.join(tmp, "docker.log");

    const result = run(upgrade, ["--version", "0.3.0", "--dry-run"], {
      cwd: repo,
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        BACKUP_DIR: backupDir,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /current version:\s+0\.2\.0/);
    assert.match(result.stdout, /target version:\s+0\.3\.0/);
    assert.match(result.stdout, /Dry run/);
    assert.match(result.stdout, /STAYSGREEN_VERSION=0\.3\.0/);
    assert.match(result.stdout, /up -d --wait --wait-timeout 180/);
    assert.match(readFileSync(envFile, "utf8"), /^STAYSGREEN_VERSION=0\.2\.0$/m);
    const logText = readIfExists(log);
    assert.doesNotMatch(logText, / pull /);
    assert.doesNotMatch(logText, / up /);
    assert.doesNotMatch(logText, / exec /);
    assert.ok(!existsSync(backupDir));

    const positional = run(upgrade, ["0.4.0", "--dry-run", "--no-backup"], {
      cwd: repo,
      env: { DOCKER_BIN: path.join(bin, "docker") },
    });
    assert.equal(positional.status, 0, positional.stderr);
    assert.match(positional.stdout, /target version:\s+0\.4\.0/);
    assert.match(positional.stdout, /pre-upgrade backup: no \(--no-backup\)/);
  });

  test("backs up, pulls with the target version, updates .env and starts with --wait", () => {
    const tmp = makeTempDir("upgrade-full");
    const bin = fakeBinDir(tmp);
    const { repo, envFile, backupDir, upgrade } = makeUpgradeRepo(tmp);
    const log = path.join(tmp, "docker.log");
    const sql = "CREATE TABLE before_upgrade (id int);\n";

    const result = run(upgrade, ["--version", "0.3.0", "--yes"], {
      cwd: repo,
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_EXEC_STDOUT: sql,
        BACKUP_DIR: backupDir,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /Pre-upgrade backup written:/);
    assert.match(result.stdout, /Pulling images for StaysGreen 0\.3\.0/);
    assert.match(result.stdout, /Updating STAYSGREEN_VERSION=0\.3\.0/);
    assert.match(result.stdout, /Upgrade complete: 0\.2\.0 -> 0\.3\.0/);

    const envText = readFileSync(envFile, "utf8");
    assert.equal((envText.match(/^STAYSGREEN_VERSION=/gm) || []).length, 1);
    assert.match(envText, /^STAYSGREEN_VERSION=0\.3\.0$/m);
    assert.match(envText, /^# comment$/m);
    assert.match(envText, /^POSTGRES_PASSWORD=secret$/m);
    assert.match(envText, /^OTHER=keep$/m);

    const backups = sqlBackupFiles(backupDir);
    assert.equal(backups.length, 1);
    assert.equal(
      gunzipSync(readFileSync(path.join(backupDir, backups[0]))).toString("utf8"),
      sql,
    );

    const lines = readFileSync(log, "utf8").trim().split("\n");
    const execIndex = lines.findIndex((line) => line.includes("exec -T postgres"));
    const pullIndex = lines.findIndex((line) => line.includes(" pull"));
    const upIndex = lines.findIndex((line) => line.includes(" up -d --wait --wait-timeout 180"));
    assert.ok(execIndex >= 0, "missing compose exec (backup)");
    assert.ok(pullIndex > execIndex, "pull must happen after backup");
    assert.ok(upIndex > pullIndex, "up must happen after pull");
    assert.match(lines[pullIndex], /STAYSGREEN_VERSION=0\.3\.0/);
    assert.match(lines[upIndex], /compose -f .*docker-compose\.prod\.yml up -d --wait --wait-timeout 180/);
    assert.equal((lines[pullIndex].match(/ pull/g) || []).length, 1);
  });

  test("aborts before changing anything when the pre-upgrade backup fails", () => {
    const tmp = makeTempDir("upgrade-backup-fail");
    const bin = fakeBinDir(tmp);
    const { repo, envFile, backupDir, upgrade } = makeUpgradeRepo(tmp);
    const log = path.join(tmp, "docker.log");

    const result = run(upgrade, ["--version", "0.3.0", "--yes"], {
      cwd: repo,
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_EXEC_EXIT: "1",
        BACKUP_DIR: backupDir,
      },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /pg_dump failed via docker compose/);
    assert.match(result.stderr, /Pre-upgrade backup failed/);
    assert.match(readFileSync(envFile, "utf8"), /^STAYSGREEN_VERSION=0\.2\.0$/m);
    const logText = readIfExists(log);
    assert.doesNotMatch(logText, / pull /);
    assert.doesNotMatch(logText, / up /);
    assert.deepEqual(readdirSync(backupDir), []);
  });

  test("leaves .env unchanged when pulling the target images fails", () => {
    const tmp = makeTempDir("upgrade-pull-fail");
    const bin = fakeBinDir(tmp);
    const { repo, envFile, upgrade } = makeUpgradeRepo(tmp);
    const log = path.join(tmp, "docker.log");

    const result = run(upgrade, ["--version", "0.3.0", "--yes", "--no-backup"], {
      cwd: repo,
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_FAIL_MATCH: " pull ",
      },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Image pull failed for version 0\.3\.0/);
    assert.match(readFileSync(envFile, "utf8"), /^STAYSGREEN_VERSION=0\.2\.0$/m);
    const logText = readIfExists(log);
    assert.match(logText, / pull/);
    assert.doesNotMatch(logText, / up /);
  });

  test("prints rollback guidance with the backup path and previous version when startup fails", () => {
    const tmp = makeTempDir("upgrade-up-fail");
    const bin = fakeBinDir(tmp);
    const { repo, envFile, backupDir, upgrade } = makeUpgradeRepo(tmp);
    const log = path.join(tmp, "docker.log");
    const sql = "SELECT 1;\n";

    const result = run(upgrade, ["--version", "0.3.0", "--yes"], {
      cwd: repo,
      env: {
        DOCKER_BIN: path.join(bin, "docker"),
        FAKE_DOCKER_LOG: log,
        FAKE_DOCKER_EXEC_STDOUT: sql,
        FAKE_DOCKER_FAIL_MATCH: " up ",
        BACKUP_DIR: backupDir,
      },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /docker compose up failed for version 0\.3\.0/);
    assert.match(result.stderr, /Rollback guidance/);
    assert.match(result.stderr, /restore\.sh/);
    assert.match(result.stderr, /STAYSGREEN_VERSION=0\.2\.0/);
    assert.match(result.stderr, /Stop app services/);
    const backups = sqlBackupFiles(backupDir);
    assert.equal(backups.length, 1);
    assert.match(result.stderr, new RegExp(path.join(backupDir, backups[0]).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(readFileSync(envFile, "utf8"), /^STAYSGREEN_VERSION=0\.3\.0$/m);
    const logText = readIfExists(log);
    assert.match(logText, / pull/);
    assert.match(logText, / up -d/);
  });

  test("validates versions and requires interactive confirmation without --yes", () => {
    const tmp = makeTempDir("upgrade-confirm");
    const bin = fakeBinDir(tmp);
    const { repo, envFile, upgrade } = makeUpgradeRepo(tmp);
    const log = path.join(tmp, "docker.log");

    const badVersion = run(upgrade, ["--version", "bad version!", "--dry-run"], {
      cwd: repo,
      env: { DOCKER_BIN: path.join(bin, "docker"), FAKE_DOCKER_LOG: log },
    });
    assert.notEqual(badVersion.status, 0);
    assert.match(badVersion.stderr, /Invalid version/);
    assert.match(readFileSync(envFile, "utf8"), /^STAYSGREEN_VERSION=0\.2\.0$/m);

    const duplicate = run(upgrade, ["0.3.0", "--version", "0.4.0", "--dry-run"], {
      cwd: repo,
      env: { DOCKER_BIN: path.join(bin, "docker") },
    });
    assert.notEqual(duplicate.status, 0);
    assert.match(duplicate.stderr, /Specify the target version once/);

    const noPrompt = run(upgrade, ["--no-backup"], {
      cwd: repo,
      env: { DOCKER_BIN: path.join(bin, "docker"), FAKE_DOCKER_LOG: log },
      input: "",
    });
    assert.notEqual(noPrompt.status, 0);
    assert.match(noPrompt.stderr, /Aborted \(no confirmation input\)/);
    assert.match(readFileSync(envFile, "utf8"), /^STAYSGREEN_VERSION=0\.2\.0$/m);

    const wrongPrompt = run(upgrade, ["--no-backup"], {
      cwd: repo,
      env: { DOCKER_BIN: path.join(bin, "docker"), FAKE_DOCKER_LOG: log },
      input: "yes\n",
    });
    assert.notEqual(wrongPrompt.status, 0);
    assert.match(wrongPrompt.stderr, /confirmation did not match "upgrade"/);
    assert.match(readFileSync(envFile, "utf8"), /^STAYSGREEN_VERSION=0\.2\.0$/m);

    const confirmed = run(upgrade, ["--no-backup"], {
      cwd: repo,
      env: { DOCKER_BIN: path.join(bin, "docker"), FAKE_DOCKER_LOG: log },
      input: "upgrade\n",
    });
    assert.equal(confirmed.status, 0, confirmed.stderr);
    assert.match(confirmed.stdout, /STAYSGREEN_VERSION is already 0\.2\.0/);
    assert.match(confirmed.stdout, /Upgrade complete: 0\.2\.0 -> 0\.2\.0/);
    assert.match(readFileSync(envFile, "utf8"), /^STAYSGREEN_VERSION=0\.2\.0$/m);
  });

  test("reports missing .env, compose file and backup script clearly", () => {
    const tmp = makeTempDir("upgrade-errors");
    const bin = fakeBinDir(tmp);
    const docker = path.join(bin, "docker");

    const missingEnvRepo = makeUpgradeRepo(tmp);
    rmSync(missingEnvRepo.envFile);
    const missingEnv = run(missingEnvRepo.upgrade, ["--version", "0.3.0", "--dry-run"], {
      cwd: missingEnvRepo.repo,
      env: { DOCKER_BIN: docker },
    });
    assert.notEqual(missingEnv.status, 0);
    assert.match(missingEnv.stderr, /Environment file not found/);

    const tmp2 = makeTempDir("upgrade-errors2");
    const missingComposeRepo = makeUpgradeRepo(tmp2);
    rmSync(missingComposeRepo.composeFile);
    const missingCompose = run(missingComposeRepo.upgrade, ["--version", "0.3.0", "--dry-run"], {
      cwd: missingComposeRepo.repo,
      env: { DOCKER_BIN: docker },
    });
    assert.notEqual(missingCompose.status, 0);
    assert.match(missingCompose.stderr, /Compose file not found/);

    const tmp3 = makeTempDir("upgrade-errors3");
    const missingBackupRepo = makeUpgradeRepo(tmp3);
    rmSync(path.join(missingBackupRepo.repo, "scripts", "backup.sh"));
    const missingBackup = run(missingBackupRepo.upgrade, ["--version", "0.3.0", "--yes"], {
      cwd: missingBackupRepo.repo,
      env: { DOCKER_BIN: docker },
    });
    assert.notEqual(missingBackup.status, 0);
    assert.match(missingBackup.stderr, /Backup script not found/);
  });
});
