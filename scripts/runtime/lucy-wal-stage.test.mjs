#!/usr/bin/env node
// REQ-0171 D171-03 (SC-07): the entrypoint stages the WAL access authority
// unless the legacy→WAL import is proven complete. Runs the sourced helper
// under /bin/bash (stock macOS bash 3.2 where present) against real temporary
// legacy volumes and the real stage-access-wal / status CLIs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "../..");
const HELPER = path.join(ROOT, "scripts", "runtime", "lucy-wal-stage.sh");
const WEBUI_DIR = path.join(ROOT, "webui");
const BASH = existsSync("/bin/bash") ? "/bin/bash" : "bash";
const ACTIVE_TOKEN = `sha256:${"c".repeat(64)}`;
const CREATED = "2026-01-01T00:00:00.000Z";

function env(projectRoot) {
  return {
    ...process.env,
    PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ""}`,
    KTX_PROJECT_ROOT: projectRoot,
    LUCY_SPLIT_READONLY_TEST: "1",
    LUCY_SPLIT_RUNTIME: "1",
    LUCY_SPLIT_WAL_READONLY_TEST: "1"
  };
}

function runHelper(projectRoot) {
  return spawnSync(BASH, ["-c", 'source "$1"; lucy_ensure_wal_authority_staged "$2" "$3"', "_", HELPER, projectRoot, WEBUI_DIR], {
    cwd: ROOT, env: env(projectRoot), encoding: "utf8"
  });
}

function migrationStatus(projectRoot) {
  const result = spawnSync(process.execPath,
    ["--import", "tsx", "server/access-store/wal-migration-status.ts", "--root", projectRoot],
    { cwd: WEBUI_DIR, env: env(projectRoot), encoding: "utf8" });
  return { code: result.status, ...JSON.parse(result.stdout.trim().split("\n").at(-1)) };
}

function runWebuiTsx(code, extraEnv) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "-e", code], {
    cwd: WEBUI_DIR, env: { ...process.env, ...extraEnv }, encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

async function seedLegacyProject(accessYaml) {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-wal-stage-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true, mode: 0o700 });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "name: wal-stage-fixture\nconnections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml ?? [
    "defaults:",
    "  deny_tools:",
    "    - wal-stage-fixture",
    "roles:",
    "  restricted:",
    "    allow:",
    "      tools:",
    "        - wiki_search",
    "users:",
    "  - id: agent-wal-stage",
    "    name: Stage Fixture Agent",
    "    role: restricted",
    "    enabled: true",
    "    tokens:",
    "      - label: Active Token",
    `        hash: "${ACTIVE_TOKEN}"`,
    `        created: "${CREATED}"`,
    "        expires_at: null",
    ""
  ].join("\n"), "utf8");
  runWebuiTsx(`
    import Database from "better-sqlite3";
    const db = new Database(process.env.TARGET_AUDIT_DB);
    db.exec("CREATE TABLE config_change_log (id INTEGER PRIMARY KEY, file_path TEXT, write_status TEXT, new_summary TEXT);" +
      "CREATE TABLE revoked_tokens (token_hash TEXT PRIMARY KEY, revoked_at TEXT NOT NULL, reason TEXT);");
    db.close();
  `, { TARGET_AUDIT_DB: path.join(projectRoot, ".ktx-ui", "audit.sqlite") });
  return projectRoot;
}

async function withProject(fn, accessYaml) {
  const projectRoot = await seedLegacyProject(accessYaml);
  try {
    await fn(projectRoot);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
}

test("a fresh volume is staged once; a restart after completion skips the stage", async () => {
  await withProject(async (projectRoot) => {
    assert.equal(migrationStatus(projectRoot).status, "absent");
    const first = runHelper(projectRoot);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stderr, /fresh WAL volume: staging access authority migration/);
    assert.match(first.stderr, /"status":"imported"/);
    assert.equal(migrationStatus(projectRoot).status, "completed");

    const restart = runHelper(projectRoot);
    assert.equal(restart.status, 0, restart.stderr);
    assert.match(restart.stderr, /migration already completed; skipping stage/);
    assert.doesNotMatch(restart.stderr, /stage-access-wal|"status":"(imported|noop)"/);
  });
});

test("an empty database left by an interrupted import is re-staged", async () => {
  await withProject(async (projectRoot) => {
    const authority = path.join(projectRoot, ".lucy-access");
    await mkdir(authority, { mode: 0o700 });
    await chmod(authority, 0o700);
    await writeFile(path.join(authority, "access.sqlite"), "", { mode: 0o600 });
    assert.equal(migrationStatus(projectRoot).status, "pending");

    const recovered = runHelper(projectRoot);
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.match(recovered.stderr, /migration incomplete: re-running stage/);
    assert.match(recovered.stderr, /"status":"imported"/);
    assert.equal(migrationStatus(projectRoot).status, "completed");
  });
});

test("a schema-only database left by an interrupted import is re-staged", async () => {
  await withProject(async (projectRoot) => {
    runWebuiTsx(`
      import { openPrivateAccessWriter } from "./server/access-store/wal-location.ts";
      const connection = await openPrivateAccessWriter(process.env.TARGET_ROOT);
      connection.close();
    `, { TARGET_ROOT: projectRoot });
    assert.equal(migrationStatus(projectRoot).status, "pending");

    const recovered = runHelper(projectRoot);
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.match(recovered.stderr, /migration incomplete: re-running stage/);
    assert.equal(migrationStatus(projectRoot).status, "completed");
  });
});

test("a failing stage stops the boot and leaves the import incomplete", async () => {
  await withProject(async (projectRoot) => {
    const failed = runHelper(projectRoot);
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /stage-access-wal failed/);
    assert.notEqual(migrationStatus(projectRoot).status, "completed");
  }, "roles: [unterminated\n");
});

test("an unverifiable authority directory stops the boot without staging", async () => {
  await withProject(async (projectRoot) => {
    const authority = path.join(projectRoot, ".lucy-access");
    await mkdir(authority);
    await chmod(authority, 0o755);
    await writeFile(path.join(authority, "access.sqlite"), "", { mode: 0o600 });
    const refused = runHelper(projectRoot);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /WAL access authority state unverified/);
    assert.doesNotMatch(refused.stderr, /stage-access-wal/);
    assert.equal(migrationStatus(projectRoot).code, 1);
  });
});

function rollbackCli(args, cwdEnv) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "server/access-store/wal-rollback-cli.ts", ...args],
    { cwd: WEBUI_DIR, env: cwdEnv, encoding: "utf8" });
  return { code: result.status, ...JSON.parse(result.stdout.trim().split("\n").at(-1)) };
}

// Regression for the first legacy→WAL upgrade: the import records persisted=1,
// runtime_ack=0, so an export right after the stage is blocked by design and
// only succeeds once the live runtime acknowledged policyRev 1 (real stage,
// real ack, real CLI; no mocked docker or CLI output).
test("the rollback bundle of a freshly staged volume exports only after the runtime acknowledged policyRev 1", async () => {
  await withProject(async (projectRoot) => {
    const staged = runHelper(projectRoot);
    assert.equal(staged.status, 0, staged.stderr);
    const bundleRoot = path.join(projectRoot, ".lucy-rollback");
    const exportArgs = ["export", "--root", projectRoot, "--bundle-root", bundleRoot];

    const early = rollbackCli(exportArgs, env(projectRoot));
    assert.equal(early.code, 1);
    assert.deepEqual({ status: early.status, reason: early.reason }, { status: "blocked", reason: "unsettled_operations" });
    assert.equal(existsSync(bundleRoot), false, "a blocked export publishes nothing");

    runWebuiTsx(`
      import { openPrivateAccessWriter } from "./server/access-store/wal-location.ts";
      import { recordWalRuntimeAck } from "./server/access-store/wal-runtime-receipts.ts";
      const connection = await openPrivateAccessWriter(process.env.TARGET_ROOT);
      try {
        const row = connection.db.prepare("SELECT operation_id AS operationId FROM policy_revisions WHERE policy_rev = 1").get();
        if (!recordWalRuntimeAck(connection.db, { operationId: row.operationId, activePolicyRev: 1 })) process.exit(3);
      } finally {
        connection.close();
      }
    `, { TARGET_ROOT: projectRoot });

    const published = rollbackCli(exportArgs, env(projectRoot));
    assert.equal(published.code, 0);
    assert.equal(published.status, "published");
    assert.equal(published.manifest.policyRev, 1);
    assert.equal(published.manifest.counts.receipts, 1);

    const verified = rollbackCli(["verify", "--bundle", published.bundleDir], env(projectRoot));
    assert.equal(verified.code, 0);
    assert.equal(verified.status, "verified");
    assert.equal(rollbackCli(exportArgs, env(projectRoot)).status, "already_published");
  });
});
