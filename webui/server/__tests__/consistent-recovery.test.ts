import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  captureConsistentRecoveryPoint,
  ConsistentRecoveryError,
  exportSecurityBaseline,
  RECOVERY_EXCLUDED_PATHS,
  RECOVERY_MANIFEST_FILE,
  RECOVERY_TASK_LEDGER_REL,
  restoreToIndependentVolume,
  type RecoveryManifest
} from "../recovery/consistent-recovery.js";
import { hashSessionJti, openSecurityStore } from "../security/store.js";

const roots: string[] = [];
let prevContentRoot: string | undefined;
let prevInstanceId: string | undefined;

async function writeText(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content, "utf8");
}

function createSqlite(file: string, statements: string[]): void {
  const db = new Database(file);
  try {
    db.exec(statements.join(";\n"));
  } finally {
    db.close();
  }
}

async function fileNameOnly(p: string): Promise<number> {
  return (await lstat(p)).mode & 0o777;
}

async function buildSourceFixture(options: { bootstrapConsumed?: boolean } = {}) {
  const base = await mkdtemp(path.join(os.tmpdir(), "lucy-recovery-"));
  roots.push(base);
  const root = path.join(base, "source");
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writeText(path.join(root, "ktx.yaml"), "connections: {}\n");
  await writeText(path.join(root, "webui/config/admins.yaml"),
    'version: "1"\nadmins:\n  - id: alice\n    display_name: Alice\n    role: owner\n    enabled: true\n    created_at: "2026-01-01T00:00:00.000Z"\n');
  await writeText(path.join(root, "webui/config/branding.yaml"), 'version: "1"\n');
  await writeText(path.join(root, "webui/config/branding/logo.png"), "PNGDATA");
  await writeText(path.join(root, ".ktx/secrets/pg_main-password"), "secret-password\n");
  await writeText(path.join(root, ".lucy/hive-secrets/hive_main-password"), "hive-secret\n");
  await writeText(path.join(root, "config/semantic-layer/demo/_schema/public.yaml"), "tables: {}\n");
  await writeText(path.join(root, "config/wiki/home.md"), "# Wiki\n");
  await writeText(path.join(root, "config/skills/demo.md"), "# Skill\n");
  await writeText(path.join(root, "config/caliber-bindings/bindings.json"), '{"active":"g1"}\n');
  await writeText(path.join(root, "config/semantic-tasks/tasks.json"), "[]\n");
  await writeText(path.join(root, "config/metrics/sales.yaml"), 'schema_version: "1.0"\ndomain: sales\ndisplay_name: 销售\nmetrics: []\n');
  await writeText(path.join(root, "config/evals/cases.json"), "[]\n");

  // Authoritative security SQLite: two accounts with active sessions.
  const storeResult = openSecurityStore(root, { now: () => 1_700_000_000_000 });
  if (!storeResult.ok) throw new Error("security store fixture failed");
  const store = storeResult.value;
  store.upsertAccount({ accountUid: "u1", displayId: "alice" });
  store.upsertAccount({ accountUid: "u2", displayId: "bob" });
  expect(store.createSession({
    jtiHash: hashSessionJti("jti-1"),
    accountUid: "u1",
    absoluteExpiry: 1_800_000_000_000
  }).ok).toBe(true);
  expect(store.createSession({
    jtiHash: hashSessionJti("jti-2"),
    accountUid: "u2",
    absoluteExpiry: 1_800_000_000_000
  }).ok).toBe(true);
  if (options.bootstrapConsumed !== false) {
    expect(store.consumeBootstrap("u1").ok).toBe(true);
  }
  store.close();

  await mkdir(path.join(root, ".ktx-ui"), { recursive: true });
  createSqlite(path.join(root, ".ktx-ui/audit.sqlite"), [
    "CREATE TABLE revoked_tokens (token_hash TEXT PRIMARY KEY, revoked_at TEXT NOT NULL, reason TEXT)",
    "INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES ('tok-audit-1', '2026-11-01T00:00:00.000Z', 'rotated')"
  ]);
  await mkdir(path.join(root, ".lucy-access"), { recursive: true, mode: 0o700 });
  createSqlite(path.join(root, ".lucy-access/access.sqlite"), [
    "CREATE TABLE revoked_tokens (token_hash TEXT PRIMARY KEY, revoked_at TEXT, reason TEXT)",
    "INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES ('tok-access-1', '2026-11-02T00:00:00.000Z', 'disabled')"
  ]);
  await mkdir(path.join(root, ".ktx-ui/eval"), { recursive: true });
  createSqlite(path.join(root, ".ktx-ui/eval/runs.sqlite"), [
    "CREATE TABLE eval_run (id INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT NOT NULL)",
    "INSERT INTO eval_run (domain) VALUES ('demo')"
  ]);

  // Explicitly excluded carriers / rebuildable artifacts.
  const sourceSessionSecret = "a".repeat(64);
  await writeText(path.join(root, ".ktx-ui/webui-session-secret"), `${sourceSessionSecret}\n`);
  createSqlite(path.join(root, ".ktx-ui/detail-fetch.sqlite"), ["CREATE TABLE fetch_session (id TEXT PRIMARY KEY)"]);
  await mkdir(path.join(root, ".ktx"), { recursive: true });
  createSqlite(path.join(root, ".ktx/db.sqlite"), ["CREATE TABLE ktx_internal (id TEXT PRIMARY KEY)"]);
  await writeText(path.join(root, "runtime/mirror.txt"), "rebuildable mirror");

  return {
    base,
    root,
    outputDir: path.join(base, "bundle"),
    baselinePath: path.join(base, "out-of-band", "security_baseline.json"),
    targetDir: path.join(base, "target-volume"),
    sourceSessionSecret
  };
}

async function readManifest(bundleDir: string): Promise<RecoveryManifest> {
  return JSON.parse(await readFile(path.join(bundleDir, RECOVERY_MANIFEST_FILE), "utf8")) as RecoveryManifest;
}

beforeEach(() => {
  prevContentRoot = process.env.LUCY_CONTENT_ROOT;
  prevInstanceId = process.env.LUCY_SEMANTIC_INSTANCE_ID;
  delete process.env.LUCY_CONTENT_ROOT;
  delete process.env.LUCY_SEMANTIC_INSTANCE_ID;
});

afterEach(async () => {
  if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
  if (prevInstanceId === undefined) delete process.env.LUCY_SEMANTIC_INSTANCE_ID;
  else process.env.LUCY_SEMANTIC_INSTANCE_ID = prevInstanceId;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("REQ-0174 consistent recovery point", () => {
  it("captures a private consistent bundle, excludes sensitive/rebuildable carriers, and restores with a matched baseline", async () => {
    const fixture = await buildSourceFixture();
    const captured = await captureConsistentRecoveryPoint({
      projectRoot: fixture.root,
      outputDir: fixture.outputDir,
      taskId: "task-normal-1",
      freezeTimeoutMs: 200
    });
    const manifest = captured.manifest;
    expect(manifest.schema_version).toBe(1);
    expect(manifest.complete).toBe(true);
    expect(manifest.task_id).toBe("task-normal-1");
    const instanceId = (await readFile(path.join(fixture.root, ".ktx-ui/semantic-instance-id"), "utf8")).trim();
    expect(manifest.logical_instance_id).toBe(instanceId);
    expect(manifest.excluded).toEqual([...RECOVERY_EXCLUDED_PATHS]);

    const listedPaths = manifest.files.map((entry) => entry.path);
    expect(listedPaths).toEqual(expect.arrayContaining([
      "ktx.yaml",
      "webui/config/admins.yaml",
      "webui/config/branding.yaml",
      "webui/config/branding/logo.png",
      ".ktx/secrets/pg_main-password",
      ".lucy/hive-secrets/hive_main-password",
      "config/semantic-layer/demo/_schema/public.yaml",
      "config/wiki/home.md",
      "config/skills/demo.md",
      "config/caliber-bindings/bindings.json",
      "config/semantic-tasks/tasks.json",
      "config/metrics/sales.yaml",
      "config/evals/cases.json",
      ".ktx-ui/security.sqlite",
      ".lucy-access/access.sqlite",
      ".ktx-ui/audit.sqlite",
      ".ktx-ui/eval/runs.sqlite",
      ".ktx-ui/semantic-instance-id"
    ]));
    // Every listed entry has a real SHA-256 digest.
    expect(manifest.files.every((entry) => /^[a-f0-9]{64}$/.test(entry.sha256) && entry.size > 0)).toBe(true);

    // Excluded carriers are never captured.
    for (const excluded of [
      ".ktx-ui/webui-session-secret",
      ".ktx-ui/detail-fetch.sqlite",
      ".ktx/db.sqlite",
      "runtime/mirror.txt",
      RECOVERY_TASK_LEDGER_REL
    ]) {
      expect(listedPaths, excluded).not.toContain(excluded);
      await expect(lstat(path.join(fixture.outputDir, excluded))).rejects.toMatchObject({ code: "ENOENT" });
    }

    // Private bundle permissions.
    expect(await fileNameOnly(fixture.outputDir)).toBe(0o700);
    expect(await fileNameOnly(path.join(fixture.outputDir, RECOVERY_MANIFEST_FILE))).toBe(0o600);
    expect(await fileNameOnly(path.join(fixture.outputDir, "config/metrics/sales.yaml"))).toBe(0o600);
    expect(await fileNameOnly(path.join(fixture.outputDir, ".ktx-ui/security.sqlite"))).toBe(0o600);

    // Independent task ledger records intent + completion outside the captured carrier.
    const ledger = await readFile(path.join(fixture.root, RECOVERY_TASK_LEDGER_REL), "utf8");
    const ledgerEntries = ledger.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(ledgerEntries.map((entry) => entry.action)).toEqual(["capture_intent", "capture_completed"]);
    expect(ledgerEntries.every((entry) => entry.task_id === "task-normal-1")).toBe(true);

    // SQLite backups are consistent readable snapshots (not raw hot files).
    const bundleSecurity = new Database(path.join(fixture.outputDir, ".ktx-ui/security.sqlite"), { readonly: true });
    try {
      expect(bundleSecurity.prepare("SELECT COUNT(*) AS n FROM admin_account_state").get()).toEqual({ n: 2 });
      expect(bundleSecurity.prepare("SELECT COUNT(*) AS n FROM admin_sessions").get()).toEqual({ n: 2 });
      expect(bundleSecurity.prepare("SELECT state FROM bootstrap_state WHERE id = 1").get()).toEqual({ state: "consumed" });
    } finally {
      bundleSecurity.close();
    }
    const bundleAudit = new Database(path.join(fixture.outputDir, ".ktx-ui/audit.sqlite"), { readonly: true });
    try {
      expect(bundleAudit.prepare("SELECT COUNT(*) AS n FROM revoked_tokens").get()).toEqual({ n: 1 });
    } finally {
      bundleAudit.close();
    }

    // Independent out-of-band security baseline: atomic 0600 file with digests only.
    const baseline = await exportSecurityBaseline({
      projectRoot: fixture.root,
      outputPath: fixture.baselinePath
    });
    expect(await fileNameOnly(fixture.baselinePath)).toBe(0o600);
    expect(baseline.schema_version).toBe(1);
    expect(baseline.logical_instance_id).toBe(instanceId);
    expect(baseline.bootstrap_consumed).toBe(true);
    expect(baseline.admin_account_state.count).toBe(2);
    expect(baseline.revoked_tokens.count).toBe(2);
    const rawBaseline = await readFile(fixture.baselinePath, "utf8");
    expect(rawBaseline).not.toContain("tok-audit-1");
    expect(rawBaseline).not.toContain("password");

    const restored = await restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fixture.targetDir,
      baselinePath: fixture.baselinePath
    });
    expect(restored.status).toBe("restored");
    expect(restored.recovery_point_id).toBe(manifest.recovery_point_id);
    expect(restored.logical_instance_id).toBe(instanceId);
    expect(restored.restored_files).toBe(manifest.files.length);
    expect(restored.security.session_secret_rotated).toBe(true);
    expect(restored.security.baseline.status).toBe("matched");
    expect(restored.security.bootstrap_state).toBe("consumed");

    // Restored files are single-link 0600 copies; excluded carriers are absent.
    for (const rel of ["ktx.yaml", "webui/config/admins.yaml", ".ktx/secrets/pg_main-password", "config/metrics/sales.yaml", ".ktx-ui/security.sqlite"]) {
      const info = await lstat(path.join(fixture.targetDir, rel));
      expect(info.isFile(), rel).toBe(true);
      expect(info.nlink, rel).toBe(1);
      expect(info.mode & 0o777, rel).toBe(0o600);
    }
    expect((await lstat(fixture.targetDir)).mode & 0o777).toBe(0o700);
    for (const rel of [".ktx-ui/detail-fetch.sqlite", ".ktx/db.sqlite", "runtime/mirror.txt", RECOVERY_TASK_LEDGER_REL]) {
      await expect(lstat(path.join(fixture.targetDir, rel))).rejects.toMatchObject({ code: "ENOENT" });
    }

    // Zero-resurrection guard #1: a fresh 32-byte session secret replaces the source key.
    const restoredSecret = (await readFile(path.join(fixture.targetDir, ".ktx-ui/webui-session-secret"), "utf8")).trim();
    expect(restoredSecret).not.toBe(fixture.sourceSessionSecret);
    expect(restoredSecret).toMatch(/^[a-f0-9]{64}$/);
    expect(await fileNameOnly(path.join(fixture.targetDir, ".ktx-ui/webui-session-secret"))).toBe(0o600);

    // No residual -wal/-shm next to restored databases (checked before opening any db).
    for (const rel of [".ktx-ui/security.sqlite", ".lucy-access/access.sqlite", ".ktx-ui/audit.sqlite", ".ktx-ui/eval/runs.sqlite"]) {
      for (const suffix of ["-wal", "-shm"]) {
        await expect(lstat(path.join(fixture.targetDir, `${rel}${suffix}`))).rejects.toMatchObject({ code: "ENOENT" });
      }
    }

    // Zero-resurrection guard #2: every imported session is revoked and every epoch bumped.
    const targetSecurity = new Database(path.join(fixture.targetDir, ".ktx-ui/security.sqlite"), { readonly: true });
    try {
      const activeSessions = targetSecurity
        .prepare("SELECT COUNT(*) AS n FROM admin_sessions WHERE revoked_at IS NULL")
        .get() as { n: number };
      expect(activeSessions.n).toBe(0);
      const sessions = targetSecurity.prepare("SELECT revoked_at FROM admin_sessions ORDER BY jti_hash").all() as Array<{ revoked_at: number | null }>;
      expect(sessions).toHaveLength(2);
      expect(sessions.every((row) => typeof row.revoked_at === "number")).toBe(true);
      const epochs = targetSecurity.prepare("SELECT account_uid, session_epoch FROM admin_account_state ORDER BY account_uid").all() as Array<{ account_uid: string; session_epoch: number }>;
      expect(epochs.every((row) => row.session_epoch >= 1)).toBe(true);
      expect(targetSecurity.prepare("SELECT state, consumed_by_uid FROM bootstrap_state WHERE id = 1").get()).toEqual({
        state: "consumed",
        consumed_by_uid: "u1"
      });
    } finally {
      targetSecurity.close();
    }
  });

  it("fails closed on corrupted digests, unsupported schema, incomplete manifest, and non-empty targets", async () => {
    const fixture = await buildSourceFixture();
    await captureConsistentRecoveryPoint({
      projectRoot: fixture.root,
      outputDir: fixture.outputDir,
      taskId: "task-integrity",
      freezeTimeoutMs: 200
    });

    // Tamper with a captured file after the manifest was signed.
    const tampered = path.join(fixture.outputDir, "config/metrics/sales.yaml");
    await writeFile(tampered, 'schema_version: "1.0"\ndomain: sales\ndisplay_name: 被篡改\nmetrics: []\n', "utf8");
    const integrityError = await restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fixture.targetDir
    }).then(() => null, (error: unknown) => error);
    expect(integrityError).toBeInstanceOf(ConsistentRecoveryError);
    expect(integrityError).toMatchObject({ code: "RECOVERY_BUNDLE_INTEGRITY_FAILED" });
    await expect(lstat(fixture.targetDir)).rejects.toMatchObject({ code: "ENOENT" });

    const manifest = await readManifest(fixture.outputDir);
    // Restore the tampered file and verify a non-empty target is refused.
    await writeFile(tampered, await readFile(path.join(fixture.root, "config/metrics/sales.yaml"), "utf8"), "utf8");
    await mkdir(fixture.targetDir, { recursive: true });
    await writeFile(path.join(fixture.targetDir, "occupant.txt"), "x", "utf8");
    const nonEmpty = await restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fixture.targetDir
    }).then(() => null, (error: unknown) => error);
    expect(nonEmpty).toMatchObject({ code: "RECOVERY_TARGET_NOT_EMPTY" });
    await rm(fixture.targetDir, { recursive: true, force: true });

    // Unsupported manifest schema version and incomplete marker are refused.
    const manifestPath = path.join(fixture.outputDir, RECOVERY_MANIFEST_FILE);
    await writeFile(manifestPath, JSON.stringify({ ...manifest, schema_version: 2 }), "utf8");
    await expect(restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fixture.targetDir
    })).rejects.toMatchObject({ code: "RECOVERY_MANIFEST_SCHEMA_UNSUPPORTED" });
    await writeFile(manifestPath, JSON.stringify({ ...manifest, complete: false }), "utf8");
    await expect(restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fixture.targetDir
    })).rejects.toMatchObject({ code: "RECOVERY_MANIFEST_INCOMPLETE" });

    // Unreadable manifest is refused.
    await writeFile(manifestPath, "{", "utf8");
    await expect(restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fixture.targetDir
    })).rejects.toMatchObject({ code: "RECOVERY_MANIFEST_INVALID" });
  });

  it("returns isolated (with Owner local-login next steps) for missing, invalid, mismatched or newer baselines", async () => {
    const fixture = await buildSourceFixture();
    await captureConsistentRecoveryPoint({
      projectRoot: fixture.root,
      outputDir: fixture.outputDir,
      taskId: "task-baseline",
      freezeTimeoutMs: 200
    });

    // Missing baseline -> isolated, yet files/session revocation still applied.
    const missing = await restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fixture.targetDir
    });
    expect(missing.status).toBe("isolated");
    expect(missing.reason).toBe("baseline_missing");
    expect(missing.message ?? "").toMatch(/恢复隔离/);
    expect(missing.nextSteps?.length ?? 0).toBeGreaterThan(0);
    expect(missing.nextSteps!.join(" ")).toContain("Owner");
    expect(missing.security.session_secret_rotated).toBe(true);
    expect(missing.security.bootstrap_state).toBe("consumed");
    expect(missing.restored_files).toBe((await readManifest(fixture.outputDir)).files.length);
    const isolatedSecurity = new Database(path.join(fixture.targetDir, ".ktx-ui/security.sqlite"), { readonly: true });
    try {
      expect(isolatedSecurity.prepare("SELECT COUNT(*) AS n FROM admin_sessions WHERE revoked_at IS NULL").get()).toEqual({ n: 0 });
    } finally {
      isolatedSecurity.close();
    }

    // Fresh target for the remaining baseline cases.
    const secondTarget = path.join(fixture.base, "target-2");
    // Invalid baseline JSON.
    const badBaseline = path.join(fixture.base, "bad-baseline.json");
    await writeFile(badBaseline, "{not-json", "utf8");
    const invalid = await restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: secondTarget,
      baselinePath: badBaseline
    });
    expect(invalid.status).toBe("isolated");
    expect(invalid.reason).toBe("baseline_invalid");

    // Instance mismatch.
    const thirdTarget = path.join(fixture.base, "target-3");
    const mismatchBaseline = path.join(fixture.base, "mismatch-baseline.json");
    await exportSecurityBaseline({ projectRoot: fixture.root, outputPath: mismatchBaseline });
    const parsedMismatch = JSON.parse(await readFile(mismatchBaseline, "utf8")) as Record<string, unknown>;
    await writeFile(mismatchBaseline, JSON.stringify({ ...parsedMismatch, logical_instance_id: "inst_other" }), "utf8");
    const instanceMismatch = await restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: thirdTarget,
      baselinePath: mismatchBaseline
    });
    expect(instanceMismatch.status).toBe("isolated");
    expect(instanceMismatch.reason).toBe("baseline_instance_mismatch");

    // Newer baseline (a revocation happened after the recovery point) is not covered.
    const fourthTarget = path.join(fixture.base, "target-4");
    const newerBaseline = path.join(fixture.base, "newer-baseline.json");
    const auditDb = new Database(path.join(fixture.root, ".ktx-ui/audit.sqlite"));
    try {
      auditDb.prepare(
        "INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)"
      ).run("tok-after-capture", "2026-12-20T00:00:00.000Z", "newer");
    } finally {
      auditDb.close();
    }
    await exportSecurityBaseline({ projectRoot: fixture.root, outputPath: newerBaseline });
    const newer = await restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fourthTarget,
      baselinePath: newerBaseline
    });
    expect(newer.status).toBe("isolated");
    expect(newer.reason).toBe("baseline_newer_not_covered");
    expect(newer.security.baseline.status).toBe("newer_not_covered");
  });

  it("blocks capture while a pending .metric-move-*.json journal exists and succeeds once it clears", async () => {
    const fixture = await buildSourceFixture();
    const metricsDir = path.join(fixture.root, "config/metrics");
    const pendingJournal = path.join(metricsDir, ".metric-move-pending.json");
    await writeFile(pendingJournal, JSON.stringify({ version: 1, id: "pending", createdAt: new Date().toISOString(), snapshots: [] }), "utf8");

    const blocked = await captureConsistentRecoveryPoint({
      projectRoot: fixture.root,
      outputDir: fixture.outputDir,
      taskId: "task-pending"
    }).then(() => null, (error: unknown) => error);
    expect(blocked).toBeInstanceOf(ConsistentRecoveryError);
    expect(blocked).toMatchObject({ code: "RECOVERY_PENDING_METRIC_MOVE" });
    await expect(lstat(path.join(fixture.outputDir, RECOVERY_MANIFEST_FILE))).rejects.toMatchObject({ code: "ENOENT" });
    const ledger = await readFile(path.join(fixture.root, RECOVERY_TASK_LEDGER_REL), "utf8");
    expect(ledger).toContain("capture_intent");
    expect(ledger).toContain("capture_failed");

    // Positive control: once the journal clears, capture signs a complete point.
    await rm(pendingJournal, { force: true });
    const captured = await captureConsistentRecoveryPoint({
      projectRoot: fixture.root,
      outputDir: fixture.outputDir,
      taskId: "task-pending",
      freezeTimeoutMs: 200
    });
    expect(captured.manifest.complete).toBe(true);
    expect(captured.manifest.files.length).toBeGreaterThan(0);
  });

  it("revokes 100% of imported sessions, bumps every session epoch, and never reopens bootstrap", async () => {
    // Captured state intentionally has bootstrap still 'open' (pre-consumption backup).
    const fixture = await buildSourceFixture({ bootstrapConsumed: false });
    const sourceBefore = new Database(path.join(fixture.root, ".ktx-ui/security.sqlite"), { readonly: true });
    let sourceEpochs: Record<string, number> = {};
    try {
      sourceEpochs = Object.fromEntries(
        (sourceBefore.prepare("SELECT account_uid, session_epoch FROM admin_account_state").all() as Array<{
          account_uid: string;
          session_epoch: number;
        }>).map((row) => [row.account_uid, row.session_epoch])
      );
    } finally {
      sourceBefore.close();
    }

    await captureConsistentRecoveryPoint({
      projectRoot: fixture.root,
      outputDir: fixture.outputDir,
      taskId: "task-sessions",
      freezeTimeoutMs: 200
    });
    const restored = await restoreToIndependentVolume({
      bundleDir: fixture.outputDir,
      targetProjectRoot: fixture.targetDir
    });
    expect(restored.status).toBe("isolated");
    expect(restored.reason).toBe("baseline_missing");

    const targetDb = new Database(path.join(fixture.targetDir, ".ktx-ui/security.sqlite"), { readonly: true });
    try {
      const sessions = targetDb.prepare("SELECT jti_hash, account_uid, revoked_at FROM admin_sessions").all() as Array<{
        jti_hash: string;
        account_uid: string;
        revoked_at: number | null;
      }>;
      expect(sessions.length).toBe(2);
      expect(sessions.every((session) => session.revoked_at !== null)).toBe(true);
      const epochs = Object.fromEntries(
        (targetDb.prepare("SELECT account_uid, session_epoch FROM admin_account_state").all() as Array<{
          account_uid: string;
          session_epoch: number;
        }>).map((row) => [row.account_uid, row.session_epoch])
      );
      for (const [uid, before] of Object.entries(sourceEpochs)) {
        expect(epochs[uid]).toBe(before + 1);
      }
      // Bootstrap must be forced to consumed even though the backup captured 'open'.
      const bootstrap = targetDb.prepare("SELECT state FROM bootstrap_state WHERE id = 1").get() as { state: string };
      expect(bootstrap.state).toBe("consumed");
    } finally {
      targetDb.close();
    }
    expect(restored.security.admin_sessions_revoked).toBe(2);
    expect(restored.security.accounts_epoch_incremented).toBe(2);
  });

  it("captures uncheckpointed WAL rows through db.backup rather than copying the hot database file", async () => {
    const fixture = await buildSourceFixture();
    const auditPath = path.join(fixture.root, ".ktx-ui/audit.sqlite");
    const hot = new Database(auditPath);
    try {
      hot.pragma("journal_mode = WAL");
      hot.prepare(
        "INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)"
      ).run("tok-wal-only", "2026-12-01T00:00:00.000Z", "uncheckpointed");
      // The row lives only in the WAL while the writer connection stays open.
      await captureConsistentRecoveryPoint({
        projectRoot: fixture.root,
        outputDir: fixture.outputDir,
        taskId: "task-wal",
        freezeTimeoutMs: 200
      });
    } finally {
      hot.close();
    }

    const bundleAudit = new Database(path.join(fixture.outputDir, ".ktx-ui/audit.sqlite"), { readonly: true });
    try {
      const rows = bundleAudit.prepare("SELECT token_hash FROM revoked_tokens ORDER BY token_hash").all() as Array<{ token_hash: string }>;
      expect(rows.map((row) => row.token_hash)).toEqual(["tok-audit-1", "tok-wal-only"]);
    } finally {
      bundleAudit.close();
    }
    // Bundle contains a self-contained snapshot, never residual sidecars.
    await expect(lstat(path.join(fixture.outputDir, ".ktx-ui/audit.sqlite-wal"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(path.join(fixture.outputDir, ".ktx-ui/audit.sqlite-shm"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
