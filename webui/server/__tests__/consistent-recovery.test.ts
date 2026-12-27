import { commitEffectivePolicy, resetEffectivePolicyForTests } from "../proxy/acl.js";
import { markProcessServing, resetProcessDrainForTests } from "../runtime/process-drain.js";
import { closeAuditDb } from "../proxy/audit.js";
import { identifyRequestDetailed, invalidateAccessConfigCache } from "../proxy/identity.js";
import { resetSessionSecretCache, sealSession, SESSION_COOKIE, LEGACY_SESSION_COOKIE, SESSION_IDLE_MS } from "../auth/session.js";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { registerTokenRoutes } from "../admin/tokens.js";
import { resetAuditDbForTests } from "../admin/audit.js";
import { verifyReplacement } from "../recovery/authority.js";
import { verifyRecoveryExecution } from "../recovery/consistent-recovery.js";
import Fastify from "fastify";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { hashPassword } from "../auth/password.js";
import { registerAuthRoutes } from "../auth/routes.js";
import { requireWebuiAuthHook } from "../auth/guard.js";
import { closeSecurityStore } from "../security/instance.js";
import { registerRecoveryIngress, readRecoveryAdmission, ADMISSION_FILE, ADMISSION_DIR, currentRecoveryAdmission, recoveryIngress, permitsMcp } from "../recovery/admission.js";
import { acquireRecoveryFreeze, FREEZE_DATABASE, participateInFreeze } from "../recovery/write-freeze.js";
import { openControlWriterConnection } from "../access-store/wal-schema.js";
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  captureConsistentRecoveryPoint,
  captureTaskStatus,
  ConsistentRecoveryError,
  exportSecurityBaseline,
  RECOVERY_EXCLUDED_PATHS,
  RECOVERY_MANIFEST_FILE,
  RECOVERY_TASK_LEDGER_REL,
  restoreToIndependentVolume,
  type RecoveryManifest
} from "../recovery/consistent-recovery.js";
import { hashSessionJti, openSecurityStore } from "../security/store.js";

// Positive controls use the product freeze budget, deadline negatives keep their own 150ms limit.
vi.setConfig({ testTimeout: 35000 });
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
  const wal = openControlWriterConnection(path.join(root, ".lucy-access/access.sqlite"));
  wal.db.exec("INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES ('tok-access-1', '2026-11-02T00:00:00.000Z', 'disabled')");
  wal.close();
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

  let targetDir = path.join(base, "target-volume");
  if (process.env.LUCY_RECOVERY_TEST_TARGET) {
    targetDir = await mkdtemp(path.join(process.env.LUCY_RECOVERY_TEST_TARGET, "target-"));
    roots.push(targetDir);
    await rm(targetDir, { recursive: true });
  }
  return {
    base,
    root,
    outputDir: path.join(base, "bundle"),
    baselinePath: path.join(base, "out-of-band", "security_baseline.json"),
    targetDir,
    sourceSessionSecret
  };
}

async function readManifest(bundleDir: string): Promise<RecoveryManifest> {
  return JSON.parse(await readFile(path.join(bundleDir, RECOVERY_MANIFEST_FILE), "utf8")) as RecoveryManifest;
}

// Exercise the ordered release handshake without a live daemon. Refuse a
// second owner until the fixture receives the corresponding resume signal.
function registerTestKtx(root: string) {
  let heldFor: string | null = null;
  return participateInFreeze(root, "ktx", {
    canAcknowledge(owner) {
      if (heldFor && owner && heldFor !== owner) return false;
      heldFor = owner;
      return true;
    }
  });
}

async function registerTestControl(root: string) {
  const control = await participateInFreeze(root, "control");
  const ktx = await registerTestKtx(root);
  return { enter: control.enter, close() { control.close(); ktx.close(); } };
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
  closeSecurityStore();
  closeAuditDb();
  invalidateAccessConfigCache();
  resetProcessDrainForTests();
  resetEffectivePolicyForTests();
  resetAuditDbForTests();
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("REQ-0174 consistent recovery point", () => {
  it("binds all six private references and refuses missing, exposed or replaced material before installing", async () => {
    const f = await buildSourceFixture();
    const keys = [
      "LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE", "LUCY_OIDC_CONFIG_FILE", "LUCY_OIDC_CLIENT_SECRET_FILE",
      "LUCY_SMTP_PROFILE_FILE", "LUCY_SMTP_PASSWORD_FILE", "LUCY_SMTP_CA_FILE"
    ];
    const materials = keys.map(() => randomUUID());
    for (const [i, key] of keys.entries()) {
      const file = path.join(f.base, "private-" + i);
      await writeFile(file, materials[i], { mode: 0o600, flag: "wx" });
      vi.stubEnv(key, file);
    }
    const { manifest } = await captureConsistentRecoveryPoint({
      projectRoot: f.root, outputDir: f.outputDir, taskId: "ir02-references"
    });
    const raw = JSON.stringify(manifest);
    expect(raw).not.toContain(f.base);
    for (const [i, key] of keys.entries()) {
      expect(raw).not.toContain(materials[i]);
      expect(manifest.external_references[key]).toEqual(createHash("sha256").update(materials[i]).digest("hex"));
    }
    await exportSecurityBaseline({ projectRoot: f.root, outputPath: f.baselinePath });
    const restore = () => restoreToIndependentVolume({
      bundleDir: f.outputDir, targetProjectRoot: f.targetDir, currentAuthorityRoot: f.root, baselinePath: f.baselinePath
    });
    const untouched = async () => expect(lstat(f.targetDir)).rejects.toMatchObject({ code: "ENOENT" });
    const file = process.env[keys[2]]!;
    vi.stubEnv(keys[2], undefined);
    await expect(restore()).rejects.toMatchObject({ code: "RECOVERY_RESTORE_FAILED" });
    await untouched();
    vi.stubEnv(keys[2], file);
    await chmod(file, 0o644);
    await expect(restore()).rejects.toThrow("recovery_external_reference_unverified");
    await untouched();
    await chmod(file, 0o600);
    await writeFile(file, randomUUID());
    await expect(restore()).rejects.toMatchObject({ code: "RECOVERY_RESTORE_FAILED" });
    await untouched();
    await writeFile(file, materials[2]);
    await expect(restore()).resolves.toMatchObject({ status: "restored", security: { baseline: { status: "matched" } } });
  });

  it("captures a private consistent bundle, excludes sensitive/rebuildable carriers, and restores with a matched baseline", async () => {
    const fixture = await buildSourceFixture();
    const captured = await captureConsistentRecoveryPoint({
      projectRoot: fixture.root,
      outputDir: fixture.outputDir,
      taskId: "task-normal-1",
      freezeTimeoutMs: 30000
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
      currentAuthorityRoot: fixture.root,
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

    // Offline archives stay self-contained, but the split authority must open
    // its target as WAL without triggering a second legacy import.
    for (const [dir, expected] of [[fixture.outputDir, "delete"], [fixture.targetDir, "wal"]] as const) {
      const access = new Database(path.join(dir, ".lucy-access/access.sqlite"), { readonly: true, fileMustExist: true });
      try {
        expect(access.pragma("journal_mode", { simple: true })).toBe(expected);
      } finally { access.close(); }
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
      freezeTimeoutMs: 30000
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
      freezeTimeoutMs: 30000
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
      freezeTimeoutMs: 30000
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
      freezeTimeoutMs: 30000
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
        freezeTimeoutMs: 30000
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

describe("REQ-0174 recovery boundary", () => {
  it("rejects a stale matching checkpoint and retains a later live revocation, even after restart", async () => {
    const f = await buildSourceFixture();
    const { manifest } = await captureConsistentRecoveryPoint({ projectRoot: f.root, outputDir: f.outputDir, taskId: "stale" });
    await exportSecurityBaseline({ projectRoot: f.root, outputPath: f.baselinePath });
    const noCurrent = await restoreToIndependentVolume({
      bundleDir: f.outputDir, targetProjectRoot: path.join(f.base, "unconfirmed"), baselinePath: f.baselinePath
    });
    expect(noCurrent.status).toBe("isolated");
    const audit = new Database(path.join(f.root, ".ktx-ui/audit.sqlite"));
    audit.exec("INSERT INTO revoked_tokens VALUES ('revoked-after-capture', '2026-12-27', 'disabled')");
    audit.close();
    const restored = await restoreToIndependentVolume({
      bundleDir: f.outputDir, targetProjectRoot: f.targetDir, baselinePath: f.baselinePath, currentAuthorityRoot: f.root
    });
    expect(restored.status).toBe("isolated");
    expect(await readRecoveryAdmission(f.targetDir)).toMatchObject({ phase: "isolated", point: manifest.recovery_point_id });
    const target = new Database(path.join(f.targetDir, ".ktx-ui/audit.sqlite"), { readonly: true });
    expect(target.prepare("SELECT 1 FROM revoked_tokens WHERE token_hash='revoked-after-capture'").get()).toBeTruthy();
    target.close();
    await exportSecurityBaseline({ projectRoot: f.root, outputPath: f.baselinePath });
    const updated = await restoreToIndependentVolume({
      bundleDir: f.outputDir, targetProjectRoot: path.join(f.base, "current"), baselinePath: f.baselinePath, currentAuthorityRoot: f.root
    });
    expect(updated).toMatchObject({ status: "restored", execution: "pending", business: "pending" });
  });

  it("captures legacy permissions and publication state and rejects missing digest or stale grants", async () => {
    const f = await buildSourceFixture();
    await rm(path.join(f.root, ".lucy-access"), { recursive: true });
    const access = path.join(f.root, "webui/config/access.yaml");
    await writeText(access, "builtin_id_schema_version: 3\nusers: []\n");
    const names = [".ktx-ui/access-write-recovery.json", ".ktx-ui/access-recovery.json",
      ".ktx-ui/semantic-recovery-journals/latest.json", ".ktx-ui/field-exposure/serving-generation.json",
      ".ktx-ui/publish-workbench/baseline.json", ".ktx-ui/eval/monitor-config.json",
      ".ktx-ui/audit-cold/query-artifacts/archive.json", "config/caliber-bindings/.caliber-binding/active-generation.json"];
    for (const name of names) await writeText(path.join(f.root, name), "{}");
    const { manifest, manifestPath } = await captureConsistentRecoveryPoint({ projectRoot: f.root, outputDir: f.outputDir, taskId: "legacy" });
    expect(manifest.files.map(item => item.path)).toEqual(expect.arrayContaining([...names, "webui/config/access.yaml"]));
    expect(manifest.authority).toMatchObject({ mode: "legacy", builtin_id_schema_version: 3 });
    await exportSecurityBaseline({ projectRoot: f.root, outputPath: f.baselinePath });
    await writeText(access, "builtin_id_schema_version: 3\nusers: []\nroles: []\n");
    const restored = await restoreToIndependentVolume({
      bundleDir: f.outputDir, targetProjectRoot: f.targetDir, baselinePath: f.baselinePath, currentAuthorityRoot: f.root
    });
    expect(restored.status).toBe("isolated");
    await writeFile(manifestPath, JSON.stringify({ ...manifest, integrity_digest: undefined }));
    await expect(restoreToIndependentVolume({ bundleDir: f.outputDir, targetProjectRoot: path.join(f.base, "bad") }))
      .rejects.toMatchObject({ code: "RECOVERY_MANIFEST_INVALID" });
  });

  it("bounds incomplete acknowledgements and partial SQLite write locks, then resumes writes", async () => {
    const f = await buildSourceFixture();
    const control = await registerTestControl(f.root);
    try {
      await expect(captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: f.outputDir, taskId: "blocked", online: true, freezeTimeoutMs: 150
      })).rejects.toMatchObject({ code: "RECOVERY_CAPTURE_FAILED" });
      const proxy = await participateInFreeze(f.root, "proxy");
      try {
        const freeze = await acquireRecoveryFreeze(f.root, Date.now() + 10000, true);
        const audit = new Database(path.join(f.root, ".ktx-ui/audit.sqlite"), { timeout: 0 });
        try {
          await freeze.lockDatabases([path.join(f.root, ".ktx-ui/audit.sqlite")]);
          expect(control.enter()).toBeNull();
          expect(proxy.enter()).toBeNull();
          expect(audit.prepare("SELECT COUNT(*) FROM revoked_tokens").get()).toBeTruthy();
          expect(() => audit.exec("BEGIN IMMEDIATE")).toThrow(/locked/);
        } finally {
          freeze.release();
          audit.exec("BEGIN IMMEDIATE; ROLLBACK");
          audit.close();
        }
        await vi.waitFor(() => {
          const leave = control.enter();
          expect(leave).toBeTruthy();
          leave?.();
        });
        const captured = await captureConsistentRecoveryPoint({
          projectRoot: f.root, outputDir: f.outputDir, taskId: "retry", online: true
        });
        expect(captured.manifest.complete).toBe(true);
      } finally { proxy.close(); }
    } finally { control.close(); }
  });

  it("does not sign missing required databases or a source with a busy writer", async () => {
    const f = await buildSourceFixture();
    const locked = new Database(path.join(f.root, ".ktx-ui/security.sqlite"));
    locked.exec("BEGIN IMMEDIATE");
    try {
      await expect(captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: f.outputDir, taskId: "busy", freezeTimeoutMs: 150
      })).rejects.toMatchObject({ code: "RECOVERY_CAPTURE_FAILED" });
      const freed = new Database(path.join(f.root, ".ktx-ui/audit.sqlite"), { timeout: 0 });
      freed.exec("BEGIN IMMEDIATE; ROLLBACK");
      freed.close();
    } finally { locked.close(); }
    await rm(path.join(f.root, ".ktx-ui/security.sqlite"));
    await expect(captureConsistentRecoveryPoint({ projectRoot: f.root, outputDir: f.outputDir, taskId: "missing" }))
      .rejects.toMatchObject({ code: "RECOVERY_BUNDLE_INTEGRITY_FAILED" });
    await expect(lstat(path.join(f.outputDir, RECOVERY_MANIFEST_FILE))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("enforces isolation on a listening MCP proxy and restricts fresh login to a confirmed local owner", async () => {
    const f = await buildSourceFixture();
    const originalToken = randomUUID();
    const originalHash = "sha256:" + createHash("sha256").update(originalToken).digest("hex");
    await rm(path.join(f.root, ".lucy-access"), { recursive: true });
    await writeText(path.join(f.root, "webui/config/access.yaml"), JSON.stringify({
      users: [{ id: "consumer", name: "Consumer", enabled: true,
        tokens: [{ hash: originalHash, label: "before", created: "2026-12-01" }],
        allow: { tables: ["sales.orders"], tools: ["sl_query"] } }]
    }));
    const password = randomUUID();
    const hash = await hashPassword(password);
    const admins = path.join(f.root, "webui/config/admins.yaml");
    await writeText(admins, JSON.stringify({ admins: [
      { id: "alice", account_uid: "u1", password_hash: hash, role: "owner", enabled: true },
      { id: "bob", account_uid: "u2", password_hash: hash, role: "owner", enabled: true }
    ] }));
    vi.stubEnv("KTX_PROJECT_ROOT", f.root);
    vi.stubEnv("LUCY_WEBUI_SESSION_SECRET", undefined);
    resetSessionSecretCache();
    const now = Math.floor(Date.now() / 1000);
    const oldCookie = SESSION_COOKIE + "=" + await sealSession({ v: 2, uid: "u1", jti: "jti-1", ep: 0, iat: now, exp: now + 600 });
    resetSessionSecretCache();
    await captureConsistentRecoveryPoint({ projectRoot: f.root, outputDir: f.outputDir, taskId: "http" });
    await restoreToIndependentVolume({
      bundleDir: f.outputDir, targetProjectRoot: f.targetDir, currentAuthorityRoot: f.root, ownerUid: "u1"
    });
    vi.stubEnv("KTX_PROJECT_ROOT", f.targetDir);
    vi.stubEnv("LUCY_AUDIT_DB", path.join(f.targetDir, ".ktx-ui/audit.sqlite"));
    vi.stubEnv("LUCY_ACCESS_CONFIG_PATH", path.join(f.targetDir, "webui/config/access.yaml"));
    vi.stubEnv("LUCY_ADMINS_CONFIG_PATH", path.join(f.targetDir, "webui/config/admins.yaml"));
    vi.stubEnv("LUCY_WEBUI_AUTH", "required");
    vi.stubEnv("LUCY_WEBUI_SESSION_SECRET", undefined);
    const app = Fastify({ logger: false });
    registerRecoveryIngress(app, f.targetDir);
    app.addHook("onRequest", requireWebuiAuthHook);
    registerAuthRoutes(app);
    registerTokenRoutes(app);
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    try {
      const login = (adminId: string) => fetch(url + "/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ adminId, password })
      });
      const historical = await fetch(url + "/api/admin/tokens", { headers: { cookie: oldCookie } });
      expect(historical.status).toBe(401);
      expect((await login("bob")).status).toBe(503);
      const accepted = await login("alice");
      expect(accepted.status).toBe(200);
      const cookie = accepted.headers.get("set-cookie")?.split(";")[0];
      if (!cookie) throw new Error("recovery_session_missing");
      const endpoint = url + "/api/admin/agents/consumer/tokens";
      const issue = () => fetch(endpoint, {
        method: "POST", headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ label: "after", expires_in: "30d" })
      });
      expect((await issue()).status).toBe(409);
      const removed = await fetch(endpoint + "/before", { method: "DELETE", headers: { cookie } });
      if (removed.status !== 200) throw new Error("revoke_failed_" + (await removed.json() as any)?.error?.code);
      const issued = await issue();
      if (issued.status !== 200) throw new Error("issue_failed_" + (await issued.json() as any)?.error?.code);
      const state = await readRecoveryAdmission(f.targetDir);
      const result = await issued.json() as { data: { hash: string; token: string } };
      const oldIdentity = await identifyRequestDetailed("Bearer " + originalToken);
      const replacement = await identifyRequestDetailed("Bearer " + result.data.token);
      expect(!oldIdentity.ok && oldIdentity.reason === "token_revoked").toBe(true);
      expect(replacement.ok && replacement.identity.userId === "consumer").toBe(true);
      expect(await verifyReplacement(f.targetDir, state.imported!, state.auditBoundary!, "alice", "consumer")
        .then(hash => hash === result.data.hash)).toBe(true);
      await expect(verifyRecoveryExecution(f.targetDir, f.root, "consumer")).rejects.toThrow("recovery_execution_unconfirmed");
      const current = new Database(path.join(f.root, ".ktx-ui/security.sqlite"));
      try {
        current.exec("UPDATE admin_account_state SET status='disabled' WHERE account_uid='u1'");
        expect((await login("alice")).status).toBe(503);
        const oldSession = await fetch(url + "/api/admin/tokens", { headers: { cookie } });
        expect(oldSession.status).toBe(503);
      } finally { current.close(); }
    } finally { await app.close(); }
    vi.stubEnv("LUCY_PROXY_UPSTREAM_HOST", "127.0.0.1");
    vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", "1");
    const { buildProxy } = await import("../proxy/mcp-proxy.js");
    for (const corrupt of [false, true]) {
      if (corrupt) await writeFile(path.join(f.targetDir, ADMISSION_FILE), "{");
      const { server } = buildProxy();
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      try {
        const port = (server.address() as AddressInfo).port;
        const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: "POST", headers: { authorization: "Bearer " + originalToken, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
        });
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ error: { code: "RECOVERY_ISOLATED" } });
      } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
    }
  }, 30000);
});

describe("REQ-0174 durable operations", () => {
  it("returns the same complete point and restore receipt on retry without overwriting a target", async () => {
    const f = await buildSourceFixture();
    const sourceAudit = new Database(path.join(f.root, ".ktx-ui/audit.sqlite"));
    sourceAudit.exec("CREATE TABLE shared_operations (operation_key TEXT PRIMARY KEY, status TEXT); INSERT INTO shared_operations VALUES ('op', 'pending')");
    const args = { projectRoot: f.root, outputDir: f.outputDir, taskId: "repeat" };
    await expect(captureConsistentRecoveryPoint(args)).rejects.toMatchObject({ code: "RECOVERY_CAPTURE_FAILED" });
    sourceAudit.exec("UPDATE shared_operations SET status='completed'");
    sourceAudit.close();
    const intent = path.join(f.root, ".ktx-ui/metric-intents/still-pending");
    await mkdir(intent, { recursive: true });
    await expect(captureConsistentRecoveryPoint(args)).rejects.toMatchObject({ code: "RECOVERY_PENDING_METRIC_MOVE" });
    await rm(intent, { recursive: true });
    const first = await captureConsistentRecoveryPoint(args);
    expect((await captureConsistentRecoveryPoint(args)).manifest).toEqual(first.manifest);
    await expect(captureConsistentRecoveryPoint({ ...args, outputDir: path.join(f.base, "second") }))
      .rejects.toMatchObject({ code: "RECOVERY_OUTPUT_NOT_EMPTY" });
    const restore = { bundleDir: f.outputDir, targetProjectRoot: f.targetDir };
    const receipt = await restoreToIndependentVolume(restore);
    const secret = await readFile(path.join(f.targetDir, ".ktx-ui/webui-session-secret"));
    const second = await restoreToIndependentVolume(restore);
    expect(second).toEqual(receipt);
    const audit = new Database(path.join(f.targetDir, ".ktx-ui/audit.sqlite"));
    try {
      expect(audit.prepare("SELECT restore_epoch FROM recovery_epochs").pluck().get()).toBe(1);
      expect(audit.prepare("SELECT COUNT(*) FROM shared_operations").pluck().get()).toBe(0);
      expect(audit.prepare("SELECT status FROM restored_1_shared_operations").pluck().get()).toBe("completed");
      expect(() => audit.exec("DELETE FROM restored_1_shared_operations")).toThrow(/historical/);
    } finally { audit.close(); }
    expect(secret.equals(await readFile(path.join(f.targetDir, ".ktx-ui/webui-session-secret")))).toBe(true);
  });

  it("drains an independently running proxy participant and fences its writes", async () => {
    const f = await buildSourceFixture();
    vi.stubEnv("LUCY_SPLIT_RUNTIME", "1");
    vi.stubEnv("LUCY_SPLIT_READONLY_TEST", "1");
    const script = `
      import { participateInFreeze } from "./server/recovery/write-freeze.ts";
      const handle = await participateInFreeze(process.env.KTX_PROJECT_ROOT, "proxy");
      process.send("ready");
      process.on("message", msg => {
        if (msg === "close") { handle.close(); process.disconnect(); return; }
        const leave = handle.enter();
        process.send(leave ? "admitted" : "retry");
        leave?.();
      });
    `;
    const proxy = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
      env: { ...process.env, KTX_PROJECT_ROOT: f.root },
      stdio: ["ignore", "ignore", "inherit", "ipc"]
    });
    const control = await registerTestControl(f.root);
    try {
      expect((await once(proxy, "message"))[0]).toBe("ready");
      const barrier = await acquireRecoveryFreeze(f.root, Date.now() + 10000, true);
      try {
        proxy.send("attempt");
        expect((await once(proxy, "message"))[0]).toBe("retry");
        await expect(acquireRecoveryFreeze(f.root, Date.now() + 100, true)).rejects.toThrow("another_writer");
        barrier.check();
      } finally { barrier.release(); }
      await vi.waitFor(async () => {
        proxy.send("attempt");
        expect((await once(proxy, "message"))[0]).toBe("admitted");
      });
      const captured = await captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: f.outputDir, taskId: "cross-process", online: true
      });
      expect(captured.manifest.complete).toBe(true);
    } finally {
      control.close();
      if (proxy.connected) {
        const done = once(proxy, "exit");
        proxy.send("close");
        await done;
      }
    }
  }, 15000);
});

it("serves a real MCP consumer before and after the bounded hold, with an explicit retry response in between", async () => {
  const f = await buildSourceFixture();
  const token = randomUUID();
  await writeText(path.join(f.root, "ktx.yaml"), "connections:\n  demo:\n    driver: mysql\n    enabled_tables: [public.orders]\n");
  await writeText(path.join(f.root, "config/semantic-layer/demo/_schema/public.yaml"), "tables:\n  orders:\n    table: public.orders\n");
  const hash = "sha256:" + createHash("sha256").update(token).digest("hex");
  await rm(path.join(f.root, ".lucy-access"), { recursive: true });
  const access = path.join(f.root, "webui/config/access.yaml");
  await writeText(access, JSON.stringify({
    users: [{ id: "regular", name: "Consumer", enabled: true, tokens: [{ hash, label: "regular", created: "2026-12-01" }],
      allow: { connections: ["demo"], tables: ["public.orders"], tools: ["lucy_query", "lucy_catalog", "sl_query"] } }]
  }));
  vi.stubEnv("KTX_PROJECT_ROOT", f.root);
  vi.stubEnv("LUCY_AUDIT_DB", path.join(f.root, ".ktx-ui/audit.sqlite"));
  vi.stubEnv("LUCY_ACCESS_CONFIG_PATH", access);
  vi.stubEnv("LUCY_RECOVERY_ONLINE", "1");
  vi.stubEnv("LUCY_PROXY_UPSTREAM_HOST", "127.0.0.1");
  vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", "1"); // no external upstream for local tool discovery
  const control = await registerTestControl(f.root);
  const { buildProxy } = await import("../proxy/mcp-proxy.js");
  resetEffectivePolicyForTests();
  await commitEffectivePolicy();
  markProcessServing();
  const { server } = buildProxy();
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const request = async () => {
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
      });
      const body = await response.json() as { error?: { code?: string }; result?: { tools?: unknown[] } };
      return { status: response.status, reason: body.error?.code, tools: Array.isArray(body.result?.tools) };
    };
    expect(await request()).toMatchObject({ status: 200, tools: true });
    const freeze = await acquireRecoveryFreeze(f.root, Date.now() + 10000, true);
    try {
      expect(await request()).toMatchObject({ status: 503, reason: "RECOVERY_FREEZE" });
    } finally { freeze.release(); }
    await vi.waitFor(async () => expect(await request()).toMatchObject({ status: 200, tools: true }), { timeout: 5000 });
    const db = new Database(path.join(f.root, ".ktx-ui/security.sqlite"), { readonly: true });
    try {
      const delivered = db.prepare("SELECT COUNT(*) FROM security_events WHERE phase='response_delivered'").pluck();
      await vi.waitFor(() => expect(Number(delivered.get())).toBeGreaterThanOrEqual(2), { timeout: 5000 });
    } finally { db.close(); }
  } finally {
    control.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, 30000);

describe("REQ-0174 admission on restart", () => {
  it("keeps a normal explicitly configured project usable before ktx.yaml exists and recovers from an unreadable marker", async () => {
    const f = await buildSourceFixture();
    vi.stubEnv("KTX_PROJECT_ROOT", f.root);
    await rename(path.join(f.root, "ktx.yaml"), path.join(f.root, "ktx.yaml.pending"));
    expect(await recoveryIngress("proxy")).toBeNull();
    const marker = path.join(f.root, ADMISSION_DIR);
    await writeText(marker, "not-a-directory");
    const ingress = await recoveryIngress("proxy");
    expect(await ingress?.state?.()).toBe(false);
    await rm(marker);
    expect(await ingress?.state?.()).toBeNull();
    expect(ingress?.state).toBeUndefined();
  });

  it("does not treat a restored audit epoch without its marker as an ordinary installation", async () => {
    const f = await buildSourceFixture();
    await captureConsistentRecoveryPoint({ projectRoot: f.root, outputDir: f.outputDir, taskId: "lost-marker" });
    await restoreToIndependentVolume({ bundleDir: f.outputDir, targetProjectRoot: f.targetDir });
    vi.stubEnv("LUCY_AUDIT_DB", path.join(f.targetDir, ".ktx-ui/audit.sqlite"));
    const marker = path.join(f.targetDir, ADMISSION_DIR);
    await rename(marker, marker + ".moved");
    const ingress = await recoveryIngress("control", f.targetDir);
    expect(await ingress?.state?.()).toBe(false);
    await rename(marker + ".moved", marker);
    expect(await ingress?.state?.()).toMatchObject({ phase: "isolated" });
    const audit = new Database(path.join(f.targetDir, ".ktx-ui/audit.sqlite"));
    try { audit.exec("UPDATE recovery_epochs SET point='wrong-point'"); }
    finally { audit.close(); }
    expect(await ingress?.state?.()).toBe(false);
  });

  it("partitions only unchanged reader credentials against a fresh independent checkpoint", async () => {
    const f = await buildSourceFixture();
    await rm(path.join(f.root, ".lucy-access"), { recursive: true });
    const hashes = [1,2,3].map(() => "sha256:" + createHash("sha256").update(randomUUID()).digest("hex"));
    const users = hashes.map((hash,i) => ({ id:"reader"+i, object_generation:randomUUID(), enabled:true,
      role:i === 2 ? "manager" : "user", tokens:[{ label:"one", hash }] }));
    const config = { roles:{
      user:{ allow:{ tools:["data_query_run"] } },
      manager:{ allow:{ tools:["data_query_run"], ops:[{tools:["gov_role_read"]}] } }
    }, users };
    const file = path.join(f.root,"webui/config/access.yaml");
    const install = () => writeText(file,JSON.stringify(config));
    await install();
    await captureConsistentRecoveryPoint({ projectRoot:f.root, outputDir:f.outputDir, taskId:"partition" });
    await exportSecurityBaseline({ projectRoot:f.root, outputPath:f.baselinePath });
    users[1].enabled = false;
    await install();
    const restore = (dir:string) => restoreToIndependentVolume({bundleDir:f.outputDir, targetProjectRoot:path.join(f.base,dir),
      currentAuthorityRoot:f.root,baselinePath:f.baselinePath});
    expect((await restore("stale")).status).toBe("isolated");
    await exportSecurityBaseline({ projectRoot:f.root, outputPath:f.baselinePath });
    expect((await restore("partial")).status).toBe("partial");
    const target = path.join(f.base,"partial");
    const state = await readRecoveryAdmission(target);
    expect(state.phase).toBe("pending_execution");
    expect(state.partialReaders).toEqual([hashes[0]]);
    expect(permitsMcp(state,hashes[0])).toBe(false);
    const gate = {...state,phase:"verified" as const};
    expect(permitsMcp(gate,hashes[0])).toBe(true);
    for (const rejected of [hashes[1],hashes[2],undefined]) expect(permitsMcp(gate,rejected)).toBe(false);
    await expect(verifyRecoveryExecution(target,f.root)).rejects.toThrow("recovery_execution_unconfirmed");
    config.roles.user.allow.tools.push("data_schema_get");
    await install();
    await expect(verifyRecoveryExecution(target,f.root)).rejects.toThrow("recovery_authority_changed");
    await exportSecurityBaseline({ projectRoot:f.root, outputPath:f.baselinePath });
    expect((await restore("shared")).status).toBe("isolated");
  });

  it("rejects a forged verified label and detects authority drift in the original delegation after restore", async () => {
    const f = await buildSourceFixture();
    await captureConsistentRecoveryPoint({ projectRoot: f.root, outputDir: f.outputDir, taskId: "stale-delegation" });
    await exportSecurityBaseline({ projectRoot: f.root, outputPath: f.baselinePath });
    await restoreToIndependentVolume({ bundleDir: f.outputDir, targetProjectRoot: f.targetDir,
      currentAuthorityRoot: f.root, baselinePath: f.baselinePath });
    const state = await readRecoveryAdmission(f.targetDir);
    state.targetAuthority = (await readManifest(f.outputDir)).authority.digest;
    expect(state.phase).toBe("pending_execution");
    // Negative control: an altered label alone must never produce a valid grant.
    await writeFile(path.join(f.targetDir, ADMISSION_FILE), JSON.stringify({ ...state, phase: "verified", generation: "unproven" }));
    const unproven = await currentRecoveryAdmission(f.targetDir);
    expect(unproven.phase).toBe("pending_execution");
    expect(permitsMcp(unproven, undefined)).toBe(false);
    const targetAdmins = path.join(f.targetDir, "webui/config/admins.yaml");
    const previous = await readFile(targetAdmins, "utf8");
    await writeFile(targetAdmins, previous + "\nmcp_delegations: []\n");
    expect((await currentRecoveryAdmission(f.targetDir)).phase).toBe("isolated");
    await writeFile(targetAdmins, previous);
    const file = path.join(f.root, "webui/config/admins.yaml");
    await writeFile(file, (await readFile(file, "utf8")) + "\nduty_policy: { generation: 2 }\nmcp_delegations: []\n");
    const stale = await currentRecoveryAdmission(f.targetDir);
    expect(stale.phase).toBe("isolated");
    expect(permitsMcp(stale, undefined)).toBe(false);
    await expect(verifyRecoveryExecution(f.targetDir, f.root)).rejects.toThrow("recovery_authority_changed");
  });
});

describe("REQ-0174 bounded online writer roster", () => {
  it("rejects an unregistered writer even when its heartbeat acknowledges the freeze", async () => {
    const f = await buildSourceFixture();
    const control = await registerTestControl(f.root);
    const proxy = await participateInFreeze(f.root, "proxy");
    // @ts-expect-error an untyped participant can present a foreign ingress
    const foreign = await participateInFreeze(f.root, "unknown");
    try {
      await expect(captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: f.outputDir, taskId: "unregistered", online: true, freezeTimeoutMs: 2000
      })).rejects.toMatchObject({ code: "RECOVERY_CAPTURE_FAILED" });
      await expect(lstat(path.join(f.outputDir, RECOVERY_MANIFEST_FILE))).rejects.toMatchObject({ code: "ENOENT" });
    } finally { foreign.close(); proxy.close(); control.close(); }
  });

  it("serves a valid old session while the security database is frozen without extending idle expiry", async () => {
    const f = await buildSourceFixture();
    const admins = path.join(f.root, "webui/config/admins.yaml");
    const hash = await hashPassword(randomUUID());
    await writeText(admins, JSON.stringify({ admins: [
      { id: "alice", account_uid: "u1", password_hash: hash, role: "owner", enabled: true },
      { id: "bob", account_uid: "u2", password_hash: hash, role: "owner", enabled: true }
    ] }));
    vi.stubEnv("KTX_PROJECT_ROOT", f.root);
    vi.stubEnv("LUCY_ADMINS_CONFIG_PATH", admins);
    vi.stubEnv("LUCY_WEBUI_AUTH", "required");
    vi.stubEnv("LUCY_WEBUI_SESSION_SECRET", undefined);
    vi.stubEnv("LUCY_RECOVERY_ONLINE", "1");
    resetSessionSecretCache();
    const dbFile = path.join(f.root, ".ktx-ui/security.sqlite");
    const db = new Database(dbFile, { fileMustExist: true, timeout: 0 });
    const app = Fastify();
    registerRecoveryIngress(app, f.root);
    app.addHook("onRequest", requireWebuiAuthHook);
    registerAuthRoutes(app);
    await app.ready();
    const proxy = await participateInFreeze(f.root, "proxy");
    const ktx = await registerTestKtx(f.root);
    try {
      const now = Math.floor(Date.now() / 1000);
      const token = async (id: number) => sealSession({
        v: 2, uid: "u" + id, jti: "jti-" + id, ep: 0, iat: now - 60, exp: now + 600
      });
      const alice = await token(1);
      const cookie = SESSION_COOKIE + "=" + alice;
      const dual = cookie + "; " + LEGACY_SESSION_COOKIE + "=" + alice;
      const bob = SESSION_COOKIE + "=" + await token(2);
      const read = (value: string) => app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: value } });
      db.prepare("UPDATE admin_sessions SET absolute_expiry=?, last_seen_at=?").run(Date.now()+600000, Date.now());
      expect((await read(cookie)).statusCode).toBe(200);
      const old = Date.now() - 65000;
      db.prepare("UPDATE admin_sessions SET last_seen_at=?").run(old);
      db.exec("UPDATE admin_account_state SET status='disabled' WHERE account_uid='u2'");
      const row = db.prepare("SELECT last_seen_at, revoked_at FROM admin_sessions WHERE account_uid='u1'");
      const hold = await acquireRecoveryFreeze(f.root, Date.now() + 10000, true);
      try {
        expect((await read(cookie)).statusCode).toBe(200);
        expect(row.get()).toEqual({ last_seen_at: old, revoked_at: null });
        await hold.lockDatabases([dbFile]);
        expect(() => db.exec("BEGIN IMMEDIATE")).toThrow(/locked/);
        for (const header of [cookie, dual]) {
          const response = await read(header);
          expect(response.statusCode).toBe(200);
          expect(response.json().data.me.id).toBe("alice");
        }
        expect((await read(bob)).statusCode).toBe(401);
        expect(row.get()).toEqual({ last_seen_at: old, revoked_at: null });
        hold.check();
      } finally { hold.release(); }
      await vi.waitFor(async () => {
        expect((await read(cookie)).statusCode).toBe(200);
        const touched = row.get() as { last_seen_at: number; revoked_at: number | null };
        expect(touched.last_seen_at).toBeGreaterThan(old);
        expect(touched.revoked_at).toBeNull();
      });
      const expired = Date.now() - SESSION_IDLE_MS - 1000;
      db.prepare("UPDATE admin_sessions SET last_seen_at=? WHERE account_uid='u1'").run(expired);
      const expiryHold = await acquireRecoveryFreeze(f.root, Date.now() + 10000, true);
      try {
        // Even before SQLite is locked the completed ACK must forbid revocation writes.
        expect((await read(dual)).statusCode).toBe(503);
        await expiryHold.lockDatabases([dbFile]);
        const denied = await read(cookie);
        expect(denied.statusCode).toBe(503);
        expect(denied.json().error.code).toBe("AUTH_STATE_UNAVAILABLE");
        expect(row.get()).toEqual({ last_seen_at: expired, revoked_at: null });
        expiryHold.check();
      } finally { expiryHold.release(); }
      await vi.waitFor(async () => expect((await read(cookie)).statusCode).toBe(401));
      expect(row.get()).toEqual({ last_seen_at: expired, revoked_at: expect.any(Number) });
    } finally { await app.close(); proxy.close(); ktx.close(); db.close(); resetSessionSecretCache(); }
  });

  it("fences session-creating GET and writes, preserves ordinary reads, then allows retries", async () => {
    const f = await buildSourceFixture();
    vi.stubEnv("LUCY_RECOVERY_ONLINE", "1");
    const app = Fastify();
    registerRecoveryIngress(app, f.root);
    let writes = 0;
    app.get("/api/auth/oidc/callback", async () => ({ writes: ++writes }));
    app.post("/api/change", async () => ({ writes: ++writes }));
    app.get("/api/admin/roles", async () => ({ writes }));
    app.get("/api/auth/me", async () => ({ writes }));
    app.get("/api/admin/config-audit/export.csv", async () => ({ writes: ++writes }));
    app.get("/api/new-handler", async () => ({ writes: ++writes }));
    await app.ready();
    const ktx = await registerTestKtx(f.root);
    const proxy = await participateInFreeze(f.root, "proxy");
    try {
      const hold = await acquireRecoveryFreeze(f.root, Date.now() + 5000, true);
      try {
        for (const url of ["/api/auth/oidc/callback?state=sample", "/api/change", "/api/admin/config-audit/export.csv", "/api/new-handler"]) {
          const denied = await app.inject({ method: url === "/api/change" ? "POST" : "GET", url });
          expect(denied.statusCode).toBe(503);
          expect(denied.headers["retry-after"]).toBe("1");
          expect(denied.json().error).toMatchObject({ code: "RECOVERY_FREEZE", retryable: true });
        }
        expect((await app.inject({ method: "HEAD", url: "/api/new-handler" })).statusCode).toBe(503);
        for (const url of ["/api/admin/roles", "/api/auth/me"]) {
          expect((await app.inject({ method: "GET", url })).json()).toEqual({ writes: 0 });
        }
      } finally { hold.release(); }
      await vi.waitFor(async () => expect((await app.inject({ method: "POST", url: "/api/change" })).statusCode).toBe(200));
      expect(writes).toBe(1);
    } finally { await app.close(); proxy.close(); ktx.close(); }
  });

  it("drains admitted writes and rejects substitution before publishing the point", async () => {
    const f = await buildSourceFixture();
    const control = await registerTestControl(f.root);
    let proxy = await participateInFreeze(f.root, "proxy");
    const db = new Database(path.join(f.root, FREEZE_DATABASE), { readonly: true });
    try {
      const leave = control.enter();
      expect(leave).toBeTypeOf("function");
      const pending = acquireRecoveryFreeze(f.root, Date.now() + 10000, true);
      await vi.waitFor(() => expect(db.prepare("SELECT ingress FROM participants WHERE ack IS NOT NULL").all())
        .toEqual([{ ingress: "proxy" }]), { timeout: 3000 });
      expect(control.enter()).toBeNull();
      expect(proxy.enter()).toBeNull();
      leave?.();
      const hold = await pending;
      try {
        hold.check();
        proxy.close();
        proxy = await participateInFreeze(f.root, "proxy");
        const publish = vi.fn(async () => {});
        await expect(hold.publish(publish)).rejects.toThrow("recovery_writer_changed");
        expect(publish).not.toHaveBeenCalled();
      } finally {
        hold.release();
        hold.release();
      }
      expect(db.prepare("SELECT owner FROM freeze").get()).toBeUndefined();
      expect(db.prepare("SELECT id FROM participants WHERE ack IS NOT NULL").all()).toEqual([]);
      await vi.waitFor(() => {
        const resume = control.enter();
        expect(resume).toBeTypeOf("function");
        resume?.();
      });
    } finally { db.close(); proxy.close(); control.close(); }
  });

  it("rejects a split profile without worker acknowledgements and supports stopped-source recovery", async () => {
    const f = await buildSourceFixture();
    vi.stubEnv("LUCY_SPLIT_RUNTIME", "1");
    vi.stubEnv("LUCY_SPLIT_READONLY_TEST", "1");
    const control = await participateInFreeze(f.root, "control");
    const proxy = await participateInFreeze(f.root, "proxy");
    try {
      await expect(acquireRecoveryFreeze(f.root, Date.now() + 2000, true)).rejects.toThrow("recovery_writer_unregistered");
      await expect(acquireRecoveryFreeze(f.root, Date.now() + 2000, false)).rejects.toThrow("recovery_writer_online");
    } finally { control.close(); proxy.close(); }
    const result = await captureConsistentRecoveryPoint({
      projectRoot: f.root, outputDir: f.outputDir, taskId: "stopped", online: false
    });
    expect(result.manifest.complete).toBe(true);
  });

  it("releases partial acknowledgements on timeout without cancelling a later lease", async () => {
    const f = await buildSourceFixture();
    const control = await registerTestControl(f.root);
    const proxy = await participateInFreeze(f.root, "proxy");
    const db = new Database(path.join(f.root, FREEZE_DATABASE), { readonly: true });
    try {
      const leave = proxy.enter();
      expect(leave).toBeTypeOf("function");
      await expect(acquireRecoveryFreeze(f.root, Date.now() + 300, true)).rejects.toThrow("recovery_freeze_deadline");
      leave?.();
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(db.prepare("SELECT owner FROM freeze").get()).toBeUndefined();
      expect(db.prepare("SELECT id FROM participants WHERE ack IS NOT NULL").all()).toEqual([]);
      const later = await acquireRecoveryFreeze(f.root, Date.now() + 10000, true);
      const audit = path.join(f.root, ".ktx-ui/audit.sqlite");
      try {
        await expect(acquireRecoveryFreeze(f.root, Date.now() + 1000, true)).rejects.toThrow("recovery_another_writer");
        later.check();
        await expect(later.lockDatabases([audit, path.join(f.root, "zz-missing.sqlite")])).rejects.toThrow();
      } finally { later.release(); }
      const writer = new Database(audit, { fileMustExist: true, timeout: 0 });
      try { writer.exec("BEGIN IMMEDIATE; ROLLBACK"); } finally { writer.close(); }
    } finally { db.close(); control.close(); proxy.close(); }
  });

  it("does not sign when a locked database is replaced with an identical copy", async () => {
    const f = await buildSourceFixture();
    const database = path.join(f.root, ".ktx-ui/eval/runs.sqlite");
    const backup = Database.prototype.backup;
    let swapped = false;
    const spy = vi.spyOn(Database.prototype, "backup").mockImplementationOnce(async function(
      this: Database.Database, ...args: Parameters<typeof backup>
    ) {
      await rename(database, database + ".prior");
      await writeFile(database, await readFile(database + ".prior"));
      swapped = true;
      return backup.apply(this, args);
    });
    try {
      await expect(captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: f.outputDir, taskId: "swap"
      })).rejects.toThrow("recovery_database_changed");
      expect(swapped).toBe(true);
      await expect(lstat(path.join(f.outputDir, RECOVERY_MANIFEST_FILE))).rejects.toMatchObject({ code: "ENOENT" });
    } finally { spy.mockRestore(); }
  });
});

describe("REQ-0174 online snapshot stability", () => {
  it("refuses a reader pinning uncheckpointed WAL frames and retries after it releases", async () => {
    const f = await buildSourceFixture();
    const control = await registerTestControl(f.root);
    const proxy = await participateInFreeze(f.root, "proxy");
    const filename = path.join(f.root, ".ktx-ui/audit.sqlite");
    const writer = new Database(filename, { fileMustExist: true });
    writer.pragma("journal_mode = WAL");
    const reader = new Database(filename, { readonly: true, fileMustExist: true });
    try {
      reader.exec("BEGIN");
      const count = reader.prepare("SELECT COUNT(*) FROM revoked_tokens").pluck();
      expect(count.get()).toBe(1);
      writer.exec("INSERT INTO revoked_tokens VALUES ('fixture-only', 'test', 'disabled')");
      const [held] = writer.pragma("wal_checkpoint(PASSIVE)") as Array<{ log: number; checkpointed: number }>;
      expect(held.log).toBeGreaterThan(held.checkpointed);
      await expect(captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: f.outputDir, taskId: "reader", online: true, freezeTimeoutMs: 1000
      })).rejects.toMatchObject({ detail: { cause: "recovery_wal_reader_pending" } });
      await expect(lstat(path.join(f.outputDir, RECOVERY_MANIFEST_FILE))).rejects.toMatchObject({ code: "ENOENT" });
      expect(reader.inTransaction).toBe(true);
      expect(count.get()).toBe(1);
      writer.exec("BEGIN IMMEDIATE; ROLLBACK");
      reader.exec("ROLLBACK; BEGIN");
      expect(count.get()).toBe(2);
      const result = await captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: f.outputDir, taskId: "retry-reader", online: true
      });
      expect(reader.inTransaction).toBe(true);
      expect(result.manifest.complete).toBe(true);
      const copy = new Database(path.join(f.outputDir, ".ktx-ui/audit.sqlite"), { readonly: true, fileMustExist: true });
      try { expect(copy.prepare("SELECT COUNT(*) FROM revoked_tokens").pluck().get()).toBe(2); }
      finally { copy.close(); }
    } finally { reader.close(); writer.close(); proxy.close(); control.close(); }
  });

  it.each(["source", "bundle"])("rejects changed %s bytes during snapshot construction", async (side) => {
    const f = await buildSourceFixture();
    const control = await registerTestControl(f.root);
    const proxy = await participateInFreeze(f.root, "proxy");
    const backup = Database.prototype.backup;
    const file = path.join(side === "source" ? f.root : f.outputDir, "config/wiki/home.md");
    const spy = vi.spyOn(Database.prototype, "backup").mockImplementationOnce(async function(
      this: Database.Database, ...args: Parameters<typeof backup>
    ) {
      await writeFile(file, "# Text\n");
      return backup.apply(this, args);
    });
    try {
      await expect(captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: f.outputDir, taskId: "drift", online: true
      })).rejects.toMatchObject({
        code: side === "bundle" ? "RECOVERY_BUNDLE_INTEGRITY_FAILED" : "RECOVERY_CAPTURE_UNSTABLE"
      });
      await expect(lstat(path.join(f.outputDir, RECOVERY_MANIFEST_FILE))).rejects.toMatchObject({ code: "ENOENT" });
      const retried = await captureConsistentRecoveryPoint({
        projectRoot: f.root, outputDir: path.join(f.base, "retry"), taskId: "stable", online: true
      });
      expect(retried.manifest.complete).toBe(true);
      expect(await readFile(path.join(f.base, "retry/config/wiki/home.md"), "utf8"))
        .toBe(side === "source" ? "# Text\n" : "# Wiki\n");
    } finally { spy.mockRestore(); proxy.close(); control.close(); }
  });
});

describe("REQ-0174 restart boundaries", () => {
  it("recovers a published point after a lost terminal append without allowing a second output", async () => {
    const f = await buildSourceFixture();
    const args = { projectRoot: f.root, outputDir: f.outputDir, taskId: "interrupted" };
    const first = await captureConsistentRecoveryPoint(args);
    const ledger = path.join(f.root, RECOVERY_TASK_LEDGER_REL);
    const intent = (await readFile(ledger, "utf8")).split("\n")[0] + "\n";
    // Reproduce the durable boundary after manifest rename, before ledger completion.
    await writeFile(ledger, intent);
    expect(await captureTaskStatus(f.root, args.taskId)).toMatchObject({
      task: args.taskId, phase: "capture_completed", point: first.manifest.recovery_point_id,
      digest: first.manifest.integrity_digest
    });
    expect(await readFile(ledger, "utf8")).toBe(intent);
    const alternate = path.join(f.base, "alternate");
    await expect(captureConsistentRecoveryPoint({ ...args, outputDir: alternate }))
      .rejects.toMatchObject({ code: "RECOVERY_OUTPUT_NOT_EMPTY" });
    await expect(lstat(alternate)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await captureConsistentRecoveryPoint(args)).manifest).toEqual(first.manifest);
    expect((await readFile(ledger, "utf8")).trim().split("\n")).toHaveLength(2);
  });

  it("keeps a claimed target queryable before the instance ID copy, without granting admission", async () => {
    const f = await buildSourceFixture();
    const { manifest } = await captureConsistentRecoveryPoint({
      projectRoot: f.root, outputDir: f.outputDir, taskId: "restore-cut"
    });
    await mkdir(path.join(f.targetDir, ADMISSION_DIR), { mode: 0o700, recursive: true });
    const marker = path.join(f.targetDir, ADMISSION_FILE);
    const claim = { phase: "restoring", point: manifest.recovery_point_id, task: manifest.task_id,
      manifestDigest: manifest.integrity_digest, instance: manifest.logical_instance_id };
    await writeFile(marker, JSON.stringify(claim), { mode: 0o600 });
    const pending = await currentRecoveryAdmission(f.targetDir);
    expect(pending).toMatchObject(claim);
    expect(permitsMcp(pending, "irrelevant")).toBe(false);
    await expect(verifyRecoveryExecution(f.targetDir, f.root)).rejects.toThrow();
    await expect(restoreToIndependentVolume({ bundleDir: f.outputDir, targetProjectRoot: f.targetDir }))
      .rejects.toMatchObject({ code: "RECOVERY_TARGET_NOT_EMPTY" });
    expect(await readFile(marker, "utf8")).toBe(JSON.stringify(claim));
    const recovered = await restoreToIndependentVolume({
      bundleDir: f.outputDir, targetProjectRoot: path.join(f.base, "fresh-target")
    });
    expect(recovered).toMatchObject({ recovery_point_id: claim.point, task_id: claim.task, status: "isolated" });
  });

  it("does not replay an obsolete admission decision after a lost restore response", async () => {
    const f = await buildSourceFixture();
    await captureConsistentRecoveryPoint({ projectRoot: f.root, outputDir: f.outputDir, taskId: "lost-reply" });
    await exportSecurityBaseline({ projectRoot: f.root, outputPath: f.baselinePath });
    const args = { bundleDir: f.outputDir, targetProjectRoot: f.targetDir, currentAuthorityRoot: f.root,
      baselinePath: f.baselinePath };
    const original = await restoreToIndependentVolume(args);
    expect(original.status).toBe("restored");
    const marker = path.join(f.targetDir, ADMISSION_FILE);
    const snapshot = await readFile(marker, "utf8");
    const audit = new Database(path.join(f.root, ".ktx-ui/audit.sqlite"));
    try { audit.exec("INSERT INTO revoked_tokens VALUES ('late-revocation','now','denied')"); }
    finally { audit.close(); }
    expect((await currentRecoveryAdmission(f.targetDir)).phase).toBe("isolated");
    const repeated = await restoreToIndependentVolume(args);
    expect(repeated).toMatchObject({ status: "isolated", task_id: original.task_id,
      recovery_point_id: original.recovery_point_id, execution: "pending", business: "pending" });
    expect(repeated.security.baseline.status).not.toBe("matched");
    await expect(verifyRecoveryExecution(f.targetDir, f.root)).rejects.toThrow("recovery_authority_changed");
    expect(await readFile(marker, "utf8")).toBe(snapshot);
  });

  it("leaves a partial bundle untouched and retries the same task in a fresh directory", async () => {
    const f = await buildSourceFixture();
    const args = { projectRoot: f.root, outputDir: f.outputDir, taskId: "interrupted-backup" };
    const spy = vi.spyOn(Database.prototype, "backup").mockRejectedValueOnce(new Error("interrupted"));
    try {
      await expect(captureConsistentRecoveryPoint(args)).rejects.toMatchObject({ code: "RECOVERY_CAPTURE_FAILED" });
    } finally { spy.mockRestore(); }
    const ledger = path.join(f.root, RECOVERY_TASK_LEDGER_REL);
    const intent = (await readFile(ledger, "utf8")).split("\n")[0];
    // The failed attempt left real private files. Model process loss by
    // retaining only the last durable pre-crash record.
    await writeFile(ledger, intent + "\n");
    const previous = await readFile(path.join(f.outputDir, "ktx.yaml"));
    expect(await captureTaskStatus(f.root, args.taskId)).toMatchObject({
      task: args.taskId, point: JSON.parse(intent).recovery_point_id, phase: "capture_intent", next: expect.any(String)
    });
    await expect(captureConsistentRecoveryPoint(args)).rejects.toMatchObject({ code: "RECOVERY_OUTPUT_NOT_EMPTY" });
    await expect(lstat(path.join(f.outputDir, RECOVERY_MANIFEST_FILE))).rejects.toMatchObject({ code: "ENOENT" });
    const retried = await captureConsistentRecoveryPoint({ ...args, outputDir: path.join(f.base, "retry") });
    expect(retried.manifest.task_id).toBe(args.taskId);
    expect(retried.manifest.recovery_point_id).not.toBe(JSON.parse(intent).recovery_point_id);
    expect(await readFile(path.join(f.outputDir, "ktx.yaml"))).toEqual(previous);
    expect(await captureTaskStatus(f.root, args.taskId)).toMatchObject({
      phase: "capture_completed", point: retried.manifest.recovery_point_id
    });
    await writeFile(path.join(f.base, "retry/ktx.yaml"), "damaged");
    await expect(captureTaskStatus(f.root, args.taskId)).rejects.toMatchObject({ code: "RECOVERY_BUNDLE_INTEGRITY_FAILED" });
  });

  it("serializes two claims for the same task before either can sign a second point", async () => {
    const f = await buildSourceFixture();
    const args = { projectRoot: f.root, taskId: "concurrent" };
    const results = await Promise.allSettled([f.outputDir, path.join(f.base, "alternate")].map(outputDir =>
      captureConsistentRecoveryPoint({ ...args, outputDir })));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    const rows = (await readFile(path.join(f.root, RECOVERY_TASK_LEDGER_REL), "utf8")).trim().split("\n");
    expect(rows.map(row => JSON.parse(row).action)).toEqual(["capture_intent", "capture_completed"]);
    expect((await captureTaskStatus(f.root, args.taskId)).phase).toBe("capture_completed");
  });

  it("retires an expired lease on replay without disturbing a live owner", async () => {
    const f = await buildSourceFixture();
    const args = { projectRoot: f.root, outputDir: f.outputDir, taskId: "recover-lease" };
    const captured = await captureConsistentRecoveryPoint(args);
    const live = await acquireRecoveryFreeze(f.root, Date.now() + 10000, false);
    const db = new Database(path.join(f.root, FREEZE_DATABASE), { fileMustExist: true });
    try {
      expect((await captureConsistentRecoveryPoint(args)).manifest).toEqual(captured.manifest);
      live.check();
      db.exec("UPDATE freeze SET deadline=0");
      expect((await captureConsistentRecoveryPoint(args)).manifest).toEqual(captured.manifest);
      expect(db.prepare("SELECT COUNT(*) FROM freeze").pluck().get()).toBe(0);
    } finally { db.close(); live.release(); }
  });
});
