#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SCRIPT = path.join(ROOT, "scripts", "runtime", "t10-cutover.sh");
const WEBUI_DIR = path.join(ROOT, "webui");
const NODE_BIN_DIR = path.dirname(process.execPath);

const ACTIVE_TOKEN = `sha256:${"c".repeat(64)}`;
const REVOKED_TOKEN = `sha256:${"d".repeat(64)}`;
const CREATED = "2026-01-01T00:00:00.000Z";

function buildEnv(extra = {}) {
  const basePath = `${NODE_BIN_DIR}:/usr/local/bin:${process.env.PATH ?? ""}`;
  return {
    ...process.env,
    PATH: basePath,
    LUCY_SPLIT_READONLY_TEST: "",
    LUCY_SPLIT_WAL_READONLY_TEST: "",
    LUCY_SPLIT_RUNTIME: "",
    LUCY_WEBUI_TEST_PROFILE: "",
    LUCY_SPLIT_WAL_WRITE_TEST: "",
    LUCY_T10_BUNDLE_ROOT: "",
    LUCY_T10_STAGE_ROOT: "",
    ...extra
  };
}

function runScript(args, envOverrides = {}) {
  return spawnSync("bash", [SCRIPT, ...args], {
    cwd: ROOT,
    env: buildEnv(envOverrides),
    encoding: "utf8"
  });
}

function runWebuiTsx(inlineCode, envOverrides = {}) {
  const result = spawnSync(process.execPath, ["--import", "tsx", "-e", inlineCode], {
    cwd: WEBUI_DIR,
    env: buildEnv(envOverrides),
    encoding: "utf8"
  });
  assert.equal(result.status, 0, `tsx helper failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

async function seedLegacyProject(projectRoot) {
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true, mode: 0o700 });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "name: t10-script-fixture\nconnections: {}\n", "utf8");
  const yaml = [
    "defaults:",
    "  deny_tools:",
    "    - t10-script-fixture",
    "roles:",
    "  restricted:",
    "    allow:",
    "      tools:",
    "        - wiki_search",
    "users:",
    "  - id: agent-t10-script",
    "    name: Script Fixture Agent",
    "    role: restricted",
    "    enabled: true",
    "    tokens:",
    "      - label: Active Token",
    `        hash: "${ACTIVE_TOKEN}"`,
    `        created: "${CREATED}"`,
    "        expires_at: null",
    ""
  ].join("\n");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), yaml, "utf8");

  runWebuiTsx(`
    import Database from "better-sqlite3";
    const db = new Database(process.env.TARGET_AUDIT_DB);
    try {
      db.exec(\`
        CREATE TABLE config_change_log (id INTEGER PRIMARY KEY, file_path TEXT, write_status TEXT, new_summary TEXT);
        CREATE TABLE revoked_tokens (token_hash TEXT PRIMARY KEY, revoked_at TEXT NOT NULL, reason TEXT);
      \`);
      db.prepare("INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)")
        .run(process.env.REVOKED_HASH, process.env.CREATED_AT, "t10-script-pre-migration");
    } finally {
      db.close();
    }
  `, {
    TARGET_AUDIT_DB: path.join(projectRoot, ".ktx-ui", "audit.sqlite"),
    REVOKED_HASH: REVOKED_TOKEN,
    CREATED_AT: CREATED
  });
}

test("t10-cutover.sh enforces required split/WAL env gates and CLI argument checks", () => {
  // Missing arguments -> non-zero (bash parameter expansion)
  const missingArgs = runScript([]);
  assert.notEqual(missingArgs.status, 0);

  // Missing LUCY_SPLIT_READONLY_TEST=1 -> exit 2
  const noReadonly = runScript(["activate", "/tmp/demo-proj"], {
    LUCY_SPLIT_WAL_READONLY_TEST: "1",
    LUCY_SPLIT_RUNTIME: "1",
    LUCY_SPLIT_WAL_WRITE_TEST: "1"
  });
  assert.equal(noReadonly.status, 2);
  assert.match(noReadonly.stderr, /LUCY_SPLIT_READONLY_TEST=1 required/);

  // Missing LUCY_SPLIT_WAL_READONLY_TEST=1 -> exit 2
  const noWalReadonly = runScript(["activate", "/tmp/demo-proj"], {
    LUCY_SPLIT_READONLY_TEST: "1",
    LUCY_SPLIT_RUNTIME: "1",
    LUCY_SPLIT_WAL_WRITE_TEST: "1"
  });
  assert.equal(noWalReadonly.status, 2);
  assert.match(noWalReadonly.stderr, /LUCY_SPLIT_WAL_READONLY_TEST=1 required/);

  // Missing LUCY_SPLIT_RUNTIME=1 and LUCY_WEBUI_TEST_PROFILE=1 -> exit 2
  const noSplitRuntime = runScript(["activate", "/tmp/demo-proj"], {
    LUCY_SPLIT_READONLY_TEST: "1",
    LUCY_SPLIT_WAL_READONLY_TEST: "1",
    LUCY_SPLIT_WAL_WRITE_TEST: "1"
  });
  assert.equal(noSplitRuntime.status, 2);
  assert.match(noSplitRuntime.stderr, /LUCY_SPLIT_RUNTIME=1 or LUCY_WEBUI_TEST_PROFILE=1 required/);

  // activate without LUCY_SPLIT_WAL_WRITE_TEST=1 -> exit 2
  const noWalWrite = runScript(["activate", "/tmp/demo-proj"], {
    LUCY_SPLIT_READONLY_TEST: "1",
    LUCY_SPLIT_WAL_READONLY_TEST: "1",
    LUCY_SPLIT_RUNTIME: "1"
  });
  assert.equal(noWalWrite.status, 2);
  assert.match(noWalWrite.stderr, /activate requires LUCY_SPLIT_WAL_WRITE_TEST=1/);

  // Unknown mode -> exit 2
  const unknownMode = runScript(["unknown-mode", "/tmp/demo-proj"], {
    LUCY_SPLIT_READONLY_TEST: "1",
    LUCY_SPLIT_WAL_READONLY_TEST: "1",
    LUCY_SPLIT_RUNTIME: "1"
  });
  assert.equal(unknownMode.status, 2);
  assert.match(unknownMode.stderr, /unknown mode: unknown-mode/);
});

test("t10-cutover.sh activate prints exact WAL authority env combination without starting processes", () => {
  const res = runScript(["activate", "/tmp/demo-proj"], {
    LUCY_SPLIT_READONLY_TEST: "1",
    LUCY_SPLIT_WAL_READONLY_TEST: "1",
    LUCY_WEBUI_TEST_PROFILE: "1",
    LUCY_SPLIT_WAL_WRITE_TEST: "1"
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(
    res.stdout.trim(),
    "LUCY_SPLIT_READONLY_TEST=1 LUCY_SPLIT_RUNTIME=1 LUCY_SPLIT_WAL_READONLY_TEST=1 LUCY_SPLIT_WAL_WRITE_TEST=1 KTX_PROJECT_ROOT=/tmp/demo-proj"
  );
});

test("t10-cutover.sh stage migrates an offline volume idempotently, and rollback-proof enforces ack gate then stages without token resurrection", async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), "lucy-t10-script-"));
  const projectRoot = path.join(base, "project");
  const bundleRoot = path.join(base, "bundles");
  const stageRoot = path.join(base, "stage");
  await mkdir(projectRoot, { recursive: true, mode: 0o700 });
  await mkdir(bundleRoot, { recursive: true, mode: 0o700 });
  await mkdir(stageRoot, { recursive: true, mode: 0o700 });

  const commonEnv = {
    LUCY_SPLIT_READONLY_TEST: "1",
    LUCY_SPLIT_WAL_READONLY_TEST: "1",
    LUCY_SPLIT_RUNTIME: "1"
  };

  try {
    await seedLegacyProject(projectRoot);

    // 1. stage (first run -> imported)
    const stageFirst = runScript(["stage", projectRoot], commonEnv);
    assert.equal(stageFirst.status, 0, `stage failed: ${stageFirst.stderr}\n${stageFirst.stdout}`);
    const firstPayload = JSON.parse(stageFirst.stdout.trim());
    assert.equal(firstPayload.status, "imported");
    assert.equal(firstPayload.policyRev, 1);

    const accessDirFiles = await readdir(path.join(projectRoot, ".lucy-access"));
    assert.ok(accessDirFiles.some((f) => f.endsWith(".pre-migration.bak")), "read-only backup missing");

    // 2. stage (second run -> idempotent noop)
    const stageReplay = runScript(["stage", projectRoot], commonEnv);
    assert.equal(stageReplay.status, 0, stageReplay.stderr);
    const replayPayload = JSON.parse(stageReplay.stdout.trim());
    assert.equal(replayPayload.status, "noop");
    assert.equal(replayPayload.policyRev, 1);

    // 3. rollback-proof before runtimeAck -> MUST block (exit non-zero) and leave stageRoot empty
    const blockedRollback = runScript(["rollback-proof", projectRoot], {
      ...commonEnv,
      LUCY_T10_BUNDLE_ROOT: bundleRoot,
      LUCY_T10_STAGE_ROOT: stageRoot
    });
    assert.notEqual(blockedRollback.status, 0);
    assert.deepEqual(await readdir(stageRoot), []);

    // 4. Record runtimeAck for migration so WAL is settled, then run rollback-proof
    runWebuiTsx(`
      import { openPrivateAccessWriter } from "./server/access-store/wal-location.js";
      import { recordWalRuntimeAck } from "./server/access-store/wal-runtime-receipts.js";
      const writer = await openPrivateAccessWriter(process.env.TARGET_ROOT);
      try {
        const res = recordWalRuntimeAck(writer.db, {
          operationId: "migration-import-" + process.env.SOURCE_DIGEST,
          activePolicyRev: 1
        });
        if (!res.runtimeAck) process.exit(1);
      } finally {
        writer.close();
      }
    `, {
      TARGET_ROOT: projectRoot,
      SOURCE_DIGEST: firstPayload.sourceDigest
    });

    const okRollback = runScript(["rollback-proof", projectRoot], {
      ...commonEnv,
      LUCY_T10_BUNDLE_ROOT: bundleRoot,
      LUCY_T10_STAGE_ROOT: stageRoot
    });
    assert.equal(okRollback.status, 0, `rollback-proof failed: ${okRollback.stderr}\n${okRollback.stdout}`);
    assert.match(okRollback.stderr, /rollback proof complete/);

    const stagedEntries = await readdir(stageRoot);
    assert.equal(stagedEntries.length, 1);
    const stagedDir = path.join(stageRoot, stagedEntries[0]);

    // Verify staged audit.sqlite preserves the revoked token (no resurrection)
    const revokedJson = runWebuiTsx(`
      import Database from "better-sqlite3";
      const db = new Database(process.env.STAGED_AUDIT_DB, { readonly: true });
      try {
        const rows = db.prepare("SELECT token_hash FROM revoked_tokens").all();
        console.log(JSON.stringify(rows.map((r) => r.token_hash)));
      } finally {
        db.close();
      }
    `, {
      STAGED_AUDIT_DB: path.join(stagedDir, ".ktx-ui", "audit.sqlite")
    });
    const revokedHashes = JSON.parse(revokedJson);
    assert.ok(revokedHashes.includes(REVOKED_TOKEN), "revoked token must be preserved in staged audit.sqlite");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
