/**
 * REQ-0174 — 单实例一致恢复点与安全恢复核心引擎（S3 Wave-2）。
 *
 * Scope of this module:
 * - `captureConsistentRecoveryPoint`: intent ledger + instance binding + pending
 *   metric-move guard + `better-sqlite3` `db.backup()` consistent SQLite
 *   snapshots + pinned file copy + SHA-256 manifest + 0700/0600 private output.
 * - `exportSecurityBaseline`: independent out-of-band `security_baseline.json`
 *   (tmp + fsync + rename, 0600).
 * - `restoreToIndependentVolume`: fail-closed manifest/integrity validation,
 *   `copyFile` (nlink === 1) into an empty independent target, sidecar cleanup,
 *   0700/0600 permissions, zero-resurrection double insurance for historical
 *   WebUI sessions (fresh 32B session secret + offline SQL revoke of every
 *   `admin_sessions` row and `session_epoch` bump), bootstrap kept consumed,
 *   and security-baseline freshness comparison.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { realpath, chmod, copyFile, lstat, mkdir, open, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { resolveMetricsDir } from "../metric-store.js";
import { resolveContentPaths } from "../paths.js";
import { readOrCreateSemanticInstanceId } from "../semantic-release-snapshots.js";

import { unchangedReaders } from "./partial-admission.js";
import { walRestoreBoundary, sameReplacementScope, archiveOperationEpoch, requireSettledWriters, auditBoundary, verifyReplacement, accessAuthority, externalReferences, LEGACY_ACCESS, mergeDenials, optionalFile, verifyCurrentOwner, WAL_ACCESS } from "./authority.js";
import { ADMISSION_DIR, ADMISSION_FILE, currentRecoveryAdmission, recoveryRuntimeBoot, readRecoveryAdmission, type RecoveryAdmission } from "./admission.js";
import { FileGeneration } from "./file-generation.js";
import { acquireRecoveryFreeze, FREEZE_DATABASE, retireExpiredFreeze } from "./write-freeze.js";
import { readPublishAuthority } from "../publish-authority.js";

export const RECOVERY_MANIFEST_SCHEMA_VERSION = 1 as const;
export const RECOVERY_MANIFEST_FILE = "manifest.json";
export const RECOVERY_TASK_LEDGER_REL = ".ktx-ui/recovery-task-ledger.jsonl";
export const RECOVERY_SESSION_SECRET_REL = ".ktx-ui/webui-session-secret";
export const RECOVERY_INSTANCE_ID_REL = ".ktx-ui/semantic-instance-id";

export const RECOVERY_EXCLUDED_PATHS: readonly string[] = [
  ".ktx-ui/webui-session-secret",
  ".ktx-ui/detail-fetch.sqlite",
  ".ktx/db.sqlite",
  "runtime/**",
  RECOVERY_TASK_LEDGER_REL,
  FREEZE_DATABASE,
  ADMISSION_DIR + "/**",
  ".ktx-ui/ktx-internal-token",
  ".ktx-ui/rejection-fingerprint.key"
];

export const RECOVERY_AUTHORITATIVE_DATABASES: readonly string[] = [
  ".ktx-ui/security.sqlite",
  ".lucy-access/access.sqlite",
  ".ktx-ui/audit.sqlite",
  ".ktx-ui/eval/runs.sqlite"
];

const RECOVERY_CONTENT_SUBDIRS: readonly string[] = [
  "semantic-layer",
  "wiki",
  "skills",
  "caliber-bindings",
  "semantic-tasks",
  "metrics",
  "evals"
];

const DEFAULT_FREEZE_TIMEOUT_MS = 30_000;
const MAX_FREEZE_TIMEOUT_MS = 60_000;
const PENDING_MOVE_POLL_MS = 20;

export type ConsistentRecoveryErrorCode =
  | "RECOVERY_INVALID_ARGUMENT"
  | "RECOVERY_OUTPUT_NOT_EMPTY"
  | "RECOVERY_PENDING_METRIC_MOVE"
  | "RECOVERY_CAPTURE_PATH_UNSAFE"
  | "RECOVERY_CAPTURE_UNSTABLE"
  | "RECOVERY_CAPTURE_FAILED"
  | "RECOVERY_MANIFEST_MISSING"
  | "RECOVERY_MANIFEST_INVALID"
  | "RECOVERY_MANIFEST_INCOMPLETE"
  | "RECOVERY_MANIFEST_SCHEMA_UNSUPPORTED"
  | "RECOVERY_BUNDLE_INTEGRITY_FAILED"
  | "RECOVERY_TARGET_NOT_EMPTY"
  | "RECOVERY_RESTORE_FAILED";

export class ConsistentRecoveryError extends Error {
  readonly code: ConsistentRecoveryErrorCode;
  readonly statusCode: number;
  readonly detail?: unknown;

  constructor(code: ConsistentRecoveryErrorCode, message: string, statusCode = 500, detail?: unknown) {
    super(message);
    this.name = "ConsistentRecoveryError";
    this.code = code;
    this.statusCode = statusCode;
    this.detail = detail;
  }
}

export type RecoveryManifestFile = {
  path: string;
  sha256: string;
  size: number;
  kind: "file" | "sqlite_backup";
};

export type RecoveryManifestDatabase = {
  path: string;
  source_path: string;
  backup: "better-sqlite3.backup";
  sha256: string;
  size: number;
};

export type RecoveryManifest = {
  schema_version: typeof RECOVERY_MANIFEST_SCHEMA_VERSION;
  recovery_point_id: string;
  task_id: string;
  logical_instance_id: string;
  started_at: string;
  captured_at: string;
  files: RecoveryManifestFile[];
  databases: RecoveryManifestDatabase[];
  excluded: string[];
  complete: true;
  freeze_timeout_ms: number;
  security_digest: string;
  authority: SecurityStateSummary["authority"];
  external_references: Record<string, string>;
  product_version: string;
  image_revision: string;
  content_root: string;
  integrity_digest: string;
};

export type SecurityBaseline = {
  schema_version: 1;
  logical_instance_id: string;
  exported_at: string;
  authority: SecurityStateSummary["authority"];
  bootstrap_consumed: boolean;
  admin_account_state: {
    count: number;
    digest: string;
    max_session_epoch: number;
  };
  revoked_tokens: {
    count: number;
    digest: string;
  };
};

export type SecurityStateSummary = {
  authority: Awaited<ReturnType<typeof accessAuthority>>["summary"];
  bootstrapConsumed: boolean;
  adminAccountState: {
    count: number;
    digest: string;
    maxSessionEpoch: number;
  };
  revokedTokens: {
    count: number;
    digest: string;
  };
};

export type SecurityBaselineVerdict =
  | { status: "matched"; path: string }
  | { status: "missing"; path: string | null }
  | { status: "invalid"; path: string; error: string }
  | { status: "instance_mismatch"; path: string; expected: string; actual: string }
  | { status: "newer_not_covered"; path: string; detail: string }
  | { status: "mismatch"; path: string; detail: string };

export type RestoreToIndependentVolumeResult = {
  status: "restored" | "isolated" | "partial";
  reason?: string;
  message?: string;
  nextSteps?: string[];
  recovery_point_id: string;
  task_id: string;
  logical_instance_id: string;
  target_project_root: string;
  execution: "pending";
  business: "pending";
  duration_ms: number;
  restored_files: number;
  security: {
    session_secret_rotated: true;
    session_secret_path: string;
    admin_sessions_revoked: number;
    accounts_epoch_incremented: number;
    bootstrap_state: "consumed";
    security_database_present: boolean;
    baseline: SecurityBaselineVerdict;
  };
};

export const ISOLATED_OWNER_RECOVERY_NEXT_STEPS: readonly string[] = [
  "历史 MCP Token 与 WebUI Session 已按恢复隔离拒绝；文件已恢复到独立目标卷，但安全状态新鲜度未获证明。",
  "由当前有效本地密码 Owner 通过新鲜认证登录独立目标实例既有治理入口（/admin/accounts、/admin/tokens、/admin/agents、/admin/roles）；不要重开 bootstrap 认领。",
  "在目标实例持久禁用或吊销受影响的导入凭据并完成必要的明确重新授权，再使用既有签发流程重签。",
  "补齐或重新导出覆盖恢复点的 security_baseline.json 后再次核对安全准入。"
];

function sha256(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

async function fsyncDirectory(dirPath: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(dirPath, "r");
    await handle.sync();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!code || !["EINVAL", "EPERM", "EACCES", "ENOTSUP", "EISDIR", "EBADF"].includes(code)) {
      throw error;
    }
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function ensurePrivateDir(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true, mode: 0o700 });
  await chmod(dirPath, 0o700);
}

async function writePrivateFileAtomic(
  filePath: string, content: string | Buffer, publish?: (commit: () => Promise<void>) => Promise<void>
): Promise<void> {
  const dir = path.dirname(filePath);
  await ensurePrivateDir(dir);
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`
  );
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(tmpPath, "wx", 0o600);
    await handle.writeFile(content, typeof content === "string" ? { encoding: "utf8" } : undefined);
    await handle.sync();
    await handle.close();
    handle = undefined;
    if (publish) await publish(() => rename(tmpPath, filePath));
    else await rename(tmpPath, filePath);
    await chmod(filePath, 0o600);
    await fsyncDirectory(dir);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function toPosixRelative(rootAbs: string, absPath: string): string {
  const rel = path.relative(rootAbs, absPath);
  if (
    !rel ||
    rel === "." ||
    rel.startsWith("..") ||
    path.isAbsolute(rel)
  ) {
    throw new ConsistentRecoveryError(
      "RECOVERY_CAPTURE_PATH_UNSAFE",
      `捕获路径超出项目根边界：${absPath}`,
      400
    );
  }
  return rel.split(path.sep).join("/");
}

export function isRecoveryExcludedPath(relPath: string): boolean {
  const normalized = relPath.split("\\").join("/").replace(/^\.\//, "");
  if (normalized.startsWith(ADMISSION_DIR + "/") || normalized.startsWith(FREEZE_DATABASE) ||
      RECOVERY_EXCLUDED_PATHS.includes(normalized)) return true;
  if (normalized === RECOVERY_TASK_LEDGER_REL || normalized.startsWith(`${RECOVERY_TASK_LEDGER_REL}.`)) {
    return true;
  }
  if (
    normalized === ".ktx-ui/webui-session-secret" ||
    normalized.startsWith(".ktx-ui/webui-session-secret.")
  ) {
    return true;
  }
  if (
    normalized === ".ktx-ui/detail-fetch.sqlite" ||
    normalized.startsWith(".ktx-ui/detail-fetch.sqlite-")
  ) {
    return true;
  }
  if (normalized === ".ktx/db.sqlite" || normalized.startsWith(".ktx/db.sqlite-")) {
    return true;
  }
  return normalized === "runtime" || normalized.startsWith("runtime/");
}

function assertSafeBundleRelativePath(relPath: string): void {
  if (!relPath || relPath.startsWith("/") || relPath.includes("\\") || relPath.includes("\0")) {
    throw new ConsistentRecoveryError(
      "RECOVERY_MANIFEST_INVALID",
      `恢复点清单包含非法相对路径：${relPath}`,
      400
    );
  }
  const parts = relPath.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new ConsistentRecoveryError(
      "RECOVERY_MANIFEST_INVALID",
      `恢复点清单包含越界路径：${relPath}`,
      400
    );
  }
  if (isRecoveryExcludedPath(relPath)) {
    throw new ConsistentRecoveryError(
      "RECOVERY_MANIFEST_INVALID",
      `恢复点清单包含明确排除项：${relPath}`,
      400
    );
  }
}

function tableExists(db: Database.Database, table: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { name?: string } | undefined;
  return Boolean(row?.name);
}

async function appendTaskLedger(
  projectRoot: string,
  record: Record<string, unknown>
): Promise<void> {
  const ledgerPath = path.join(path.resolve(projectRoot), RECOVERY_TASK_LEDGER_REL);
  await ensurePrivateDir(path.dirname(ledgerPath));
  // The serial capture claim protects the read/replace. A killed append
  // leaves either the prior complete journal or the entire new record.
  const prior = await optionalFile(ledgerPath) ? await readFile(ledgerPath, "utf8") : "";
  await writePrivateFileAtomic(ledgerPath, prior + (prior && !prior.endsWith("\n") ? "\n" : "") +
    JSON.stringify(record) + "\n");
}

function effectiveFreezeTimeout(raw: number | undefined): number {
  if (raw === undefined) return DEFAULT_FREEZE_TIMEOUT_MS;
  if (!Number.isFinite(raw) || raw < 0) {
    throw new ConsistentRecoveryError(
      "RECOVERY_INVALID_ARGUMENT",
      "freezeTimeoutMs 必须为非负有限数值。",
      400
    );
  }
  return Math.min(MAX_FREEZE_TIMEOUT_MS, raw);
}

async function listPendingMetricMoveJournals(projectRoot: string): Promise<string[]> {
  const intents = await readdir(path.join(projectRoot, ".ktx-ui/metric-intents"), { withFileTypes: true }).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
  if (intents.some(item => item.isDirectory() || item.isSymbolicLink())) return ["metric_intent_pending"];
  const metricsDir = await resolveMetricsDir(projectRoot);
  let entries;
  try {
    entries = await readdir(metricsDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith(".metric-move-") &&
        entry.name.endsWith(".json")
    )
    .map((entry) => entry.name)
    .sort();
}

async function waitForNoPendingMetricMoves(
  projectRoot: string,
  deadlineMs: number
): Promise<void> {
  for (;;) {
    const pending = await listPendingMetricMoveJournals(projectRoot);
    if (pending.length === 0) return;
    if (Date.now() >= deadlineMs) {
      throw new ConsistentRecoveryError(
        "RECOVERY_PENDING_METRIC_MOVE",
        "存在未决的指标跨域移动日志，拒绝签发一致恢复点。",
        409,
        { pendingJournals: pending }
      );
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, PENDING_MOVE_POLL_MS);
    });
  }
}

async function assertOutputDirUsable(outputDirAbs: string): Promise<void> {
  try {
    const info = await lstat(outputDirAbs);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new ConsistentRecoveryError(
        "RECOVERY_OUTPUT_NOT_EMPTY",
        "恢复点输出路径必须是空目录。",
        409
      );
    }
    const entries = await readdir(outputDirAbs);
    if (entries.length > 0) {
      throw new ConsistentRecoveryError(
        "RECOVERY_OUTPUT_NOT_EMPTY",
        "恢复点输出目录非空，拒绝覆盖已有恢复点。",
        409
      );
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

type SourceFileRef = { rel: string; abs: string };

async function collectDirectoryFiles(
  rootAbs: string,
  relDir: string,
  outputDirAbs: string,
  out: Map<string, SourceFileRef>,
  generation?: FileGeneration
): Promise<void> {
  const dirAbs = path.join(rootAbs, ...relDir.split("/"));
  generation?.track(dirAbs);
  let entries;
  try {
    if (!(await lstat(dirAbs)).isDirectory()) throw new Error("recovery_directory_unsafe");
    generation?.track(dirAbs, true);
    entries = await readdir(dirAbs, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const childAbs = path.join(dirAbs, entry.name);
    const resolvedChild = path.resolve(childAbs);
    if (resolvedChild === outputDirAbs || resolvedChild.startsWith(`${outputDirAbs}${path.sep}`)) {
      continue;
    }
    if (entry.isSymbolicLink()) throw new Error("recovery_file_unsafe");
    const childRel = `${relDir}/${entry.name}`;
    if (isRecoveryExcludedPath(childRel)) continue;
    if (entry.isDirectory()) {
      await collectDirectoryFiles(rootAbs, childRel, outputDirAbs, out, generation);
    } else if (entry.isFile()) {
      out.set(childRel, { rel: childRel, abs: childAbs });
    }
  }
}

async function collectSingleFile(
  rootAbs: string,
  relPath: string,
  out: Map<string, SourceFileRef>
): Promise<void> {
  if (isRecoveryExcludedPath(relPath)) return;
  const abs = path.join(rootAbs, ...relPath.split("/"));
  const info = await optionalFile(abs);
  if (info) out.set(relPath, { rel: relPath, abs });
}

async function backupSqliteDatabase(sourceAbs: string, destAbs: string, check: () => void): Promise<void> {
  let db: Database.Database | undefined;
  try {
    try {
      db = new Database(sourceAbs, { readonly: true, fileMustExist: true });
    } catch {
      db = new Database(sourceAbs, { fileMustExist: true, timeout: 5000 });
    }
    await db.backup(destAbs, { progress: () => {
      check();
      return 128;
    } });
  } finally {
    db?.close();
  }
  // Make the snapshot self-contained: a WAL-mode single-file copy makes a later
  // read-only open create -shm/-wal sidecars inside the immutable bundle.
  const normalize = new Database(destAbs, { fileMustExist: true });
  try {
    normalize.pragma("journal_mode = DELETE");
  } finally {
    normalize.close();
  }
  const verify = new Database(destAbs, { readonly: true, fileMustExist: true });
  try {
    const result = verify.pragma("integrity_check", { simple: true });
    if (result !== "ok") {
      throw new ConsistentRecoveryError(
        "RECOVERY_CAPTURE_FAILED",
        `SQLite 一致备份完整性校验失败：${path.basename(sourceAbs)}`,
        500
      );
    }
  } finally {
    verify.close();
  }
}

export function computeRecoveryManifestDigest(
  manifest: Omit<RecoveryManifest, "integrity_digest"> & { integrity_digest?: string }
): string {
  const { integrity_digest: _ignored, ...fields } = manifest;
  return sha256(stableJson(fields));
}

function requireAuthorityFiles(paths: Set<string>) {
  const required = [RECOVERY_INSTANCE_ID_REL, "ktx.yaml", "webui/config/admins.yaml",
    ".ktx-ui/security.sqlite", ".ktx-ui/audit.sqlite", ".ktx-ui/eval/runs.sqlite"];
  if (required.some(name => !paths.has(name)) || (!paths.has(LEGACY_ACCESS) && !paths.has(WAL_ACCESS))) {
    throw new ConsistentRecoveryError("RECOVERY_BUNDLE_INTEGRITY_FAILED", "缺少必要权威载体。", 409);
  }
}

function parseManifest(raw: unknown): RecoveryManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ConsistentRecoveryError(
      "RECOVERY_MANIFEST_INVALID",
      "manifest.json 顶层必须是对象。",
      400
    );
  }
  const record = raw as Record<string, unknown>;
  if (record.schema_version !== RECOVERY_MANIFEST_SCHEMA_VERSION) {
    throw new ConsistentRecoveryError(
      "RECOVERY_MANIFEST_SCHEMA_UNSUPPORTED",
      `不支持的恢复点清单 schema_version：${String(record.schema_version)}`,
      409
    );
  }
  if (record.complete !== true) {
    throw new ConsistentRecoveryError(
      "RECOVERY_MANIFEST_INCOMPLETE",
      "恢复点清单未标记 complete: true，拒绝恢复。",
      409
    );
  }
  if (
    typeof record.recovery_point_id !== "string" ||
    typeof record.task_id !== "string" ||
    typeof record.logical_instance_id !== "string" ||
    !record.logical_instance_id.trim() ||
    record.logical_instance_id.trim() === "lucy-default" ||
    typeof record.started_at !== "string" ||
    typeof record.captured_at !== "string" ||
    !Array.isArray(record.files)
  ) {
    throw new ConsistentRecoveryError(
      "RECOVERY_MANIFEST_INVALID",
      "manifest.json 缺少必要字段或字段类型非法。",
      400
    );
  }
  const files: RecoveryManifestFile[] = [];
  const seen = new Set<string>();
  for (const item of record.files as unknown[]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ConsistentRecoveryError("RECOVERY_MANIFEST_INVALID", "manifest.files 项格式非法。", 400);
    }
    const file = item as Record<string, unknown>;
    if (
      typeof file.path !== "string" ||
      typeof file.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(file.sha256) ||
      (file.size !== undefined &&
        (typeof file.size !== "number" || !Number.isFinite(file.size) || file.size < 0))
    ) {
      throw new ConsistentRecoveryError("RECOVERY_MANIFEST_INVALID", "manifest.files 字段非法。", 400);
    }
    assertSafeBundleRelativePath(file.path);
    if (seen.has(file.path)) {
      throw new ConsistentRecoveryError(
        "RECOVERY_MANIFEST_INVALID",
        `manifest.files 存在重复路径：${file.path}`,
        400
      );
    }
    seen.add(file.path);
    files.push({
      path: file.path,
      sha256: file.sha256,
      size: typeof file.size === "number" ? Math.floor(file.size) : -1,
      kind: file.kind === "sqlite_backup" ? "sqlite_backup" : "file"
    });
  }
  const manifest: RecoveryManifest = {
    schema_version: RECOVERY_MANIFEST_SCHEMA_VERSION,
    recovery_point_id: record.recovery_point_id,
    task_id: record.task_id,
    logical_instance_id: record.logical_instance_id.trim(),
    started_at: record.started_at,
    captured_at: record.captured_at,
    files,
    databases: Array.isArray(record.databases)
      ? (record.databases as RecoveryManifestDatabase[])
      : [],
    excluded: Array.isArray(record.excluded)
      ? (record.excluded as unknown[]).filter((entry): entry is string => typeof entry === "string")
      : [],
    complete: true,
    freeze_timeout_ms:
      typeof record.freeze_timeout_ms === "number" ? record.freeze_timeout_ms : DEFAULT_FREEZE_TIMEOUT_MS,
    security_digest: String(record.security_digest ?? ""),
    authority: record.authority as RecoveryManifest["authority"],
    external_references: record.external_references as Record<string, string>,
    product_version: String(record.product_version ?? ""),
    image_revision: String(record.image_revision ?? ""),
    content_root: String(record.content_root ?? ""),
    integrity_digest: typeof record.integrity_digest === "string" ? record.integrity_digest : ""
  };
  requireAuthorityFiles(seen);
  if (!manifest.authority || !manifest.external_references || !manifest.security_digest ||
      !manifest.integrity_digest || !manifest.content_root ||
      ![2, 3].includes(manifest.authority.builtin_id_schema_version) ||
      (manifest.authority.mode === "wal") !== seen.has(WAL_ACCESS)) {
    throw new ConsistentRecoveryError("RECOVERY_MANIFEST_INVALID", "恢复点缺少安全或完整性证明。", 409);
  }
  {
    const recomputed = computeRecoveryManifestDigest(manifest);
    if (recomputed !== manifest.integrity_digest) {
      throw new ConsistentRecoveryError(
        "RECOVERY_BUNDLE_INTEGRITY_FAILED",
        "恢复点清单完整性摘要不匹配，拒绝恢复。",
        409
      );
    }
  }
  return manifest;
}

async function walkBundleRelativeFiles(bundleAbs: string, prefix = ""): Promise<string[]> {
  const dirAbs = prefix ? path.join(bundleAbs, ...prefix.split("/")) : bundleAbs;
  const entries = await readdir(dirAbs, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      throw new ConsistentRecoveryError(
        "RECOVERY_BUNDLE_INTEGRITY_FAILED",
        `恢复点目录包含符号链接：${rel}`,
        409
      );
    }
    if (entry.isDirectory()) {
      out.push(...(await walkBundleRelativeFiles(bundleAbs, rel)));
    } else if (entry.isFile()) {
      if (rel !== RECOVERY_MANIFEST_FILE) out.push(rel);
    }
  }
  return out;
}

async function verifyBundleIntegrity(bundleAbs: string, manifest: RecoveryManifest): Promise<void> {
  const listed = new Set(manifest.files.map((file) => file.path));
  const actual = await walkBundleRelativeFiles(bundleAbs);
  for (const rel of actual) {
    if (!listed.has(rel)) {
      throw new ConsistentRecoveryError(
        "RECOVERY_BUNDLE_INTEGRITY_FAILED",
        `恢复点包含清单未登记的文件：${rel}`,
        409
      );
    }
  }
  for (const entry of manifest.files) {
    const abs = path.join(bundleAbs, ...entry.path.split("/"));
    const info = await lstat(abs).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || (info.mode & 0o077)) {
      throw new ConsistentRecoveryError(
        "RECOVERY_BUNDLE_INTEGRITY_FAILED",
        `恢复点缺少清单文件：${entry.path}`,
        409
      );
    }
    const content = await readFile(abs);
    if ((entry.size >= 0 && content.length !== entry.size) || sha256(content) !== entry.sha256) {
      throw new ConsistentRecoveryError(
        "RECOVERY_BUNDLE_INTEGRITY_FAILED",
        `恢复点文件摘要不匹配：${entry.path}`,
        409
      );
    }
  }
}

/**
 * Compute the canonical security-state digests used by `security_baseline.json`.
 * Reads only durable authority tables; never emits credentials or token hashes.
 */
export async function computeSecurityStateSummary(projectRoot: string): Promise<SecurityStateSummary> {
  const rootAbs = path.resolve(projectRoot);
  const securityDbPath = path.join(rootAbs, ".ktx-ui", "security.sqlite");
  let bootstrapConsumed = false;
  let accounts: Array<[string, string, number, string, string | null, number | null]> = [];
  let maxSessionEpoch = 0;

  const securityExists = (await lstat(securityDbPath).catch(() => null))?.isFile() ?? false;
  if (securityExists) {
    const probe = new Database(securityDbPath, { readonly: true, fileMustExist: true });
    try {
      if (tableExists(probe, "bootstrap_state")) {
        const row = probe.prepare("SELECT state FROM bootstrap_state WHERE id = 1").get() as
          | { state?: string }
          | undefined;
        bootstrapConsumed = row?.state === "consumed";
      }
      if (tableExists(probe, "admin_account_state")) {
        const rows = probe
          .prepare(
            `SELECT account_uid, display_id, session_epoch, status, credential_fingerprint, tombstoned_at
             FROM admin_account_state ORDER BY account_uid`
          )
          .all() as Array<Record<string, unknown>>;
        accounts = rows.map((row) => [
          String(row.account_uid ?? ""),
          String(row.display_id ?? ""),
          Number(row.session_epoch ?? 0),
          String(row.status ?? ""),
          typeof row.credential_fingerprint === "string" ? row.credential_fingerprint : null,
          typeof row.tombstoned_at === "number" ? row.tombstoned_at : null
        ]);
        maxSessionEpoch = accounts.reduce((max, row) => Math.max(max, row[2]), 0);
      }
    } finally {
      probe.close();
    }
  }

  const revokedByHash = new Map<string, [string, string, string | null]>();
  for (const rel of [".ktx-ui/audit.sqlite", ".lucy-access/access.sqlite"]) {
    const dbPath = path.join(rootAbs, ...rel.split("/"));
    const info = await lstat(dbPath).catch(() => null);
    if (!info?.isFile()) continue;
    const probe = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      if (tableExists(probe, "revoked_tokens")) {
        const rows = probe
          .prepare("SELECT token_hash, revoked_at, reason FROM revoked_tokens")
          .all() as Array<Record<string, unknown>>;
        for (const row of rows) {
          const tokenHash = String(row.token_hash ?? "");
          if (!tokenHash) continue;
          revokedByHash.set(tokenHash, [
            tokenHash,
            String(row.revoked_at ?? ""),
            typeof row.reason === "string" ? row.reason : null
          ]);
        }
      }
    } finally {
      probe.close();
    }
  }
  const revokedRows = [...revokedByHash.values()].sort((a, b) => a[0].localeCompare(b[0]));

  return {
    authority: (await accessAuthority(rootAbs)).summary,
    bootstrapConsumed,
    adminAccountState: {
      count: accounts.length,
      digest: sha256(stableJson(accounts)),
      maxSessionEpoch
    },
    revokedTokens: {
      count: revokedRows.length,
      digest: sha256(stableJson(revokedRows))
    }
  };
}

function parseSecurityBaseline(raw: unknown): SecurityBaseline | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.schema_version !== 1) return null;
  const account = record.admin_account_state as Record<string, unknown> | undefined;
  const revoked = record.revoked_tokens as Record<string, unknown> | undefined;
  if (
    typeof record.logical_instance_id !== "string" ||
    !record.logical_instance_id.trim() ||
    typeof record.exported_at !== "string" ||
    typeof record.bootstrap_consumed !== "boolean" ||
    !account ||
    typeof account.count !== "number" ||
    typeof account.digest !== "string" ||
    typeof account.max_session_epoch !== "number" ||
    !revoked ||
    typeof revoked.count !== "number" ||
    typeof revoked.digest !== "string"
  ) {
    return null;
  }
  return {
    schema_version: 1,
    logical_instance_id: record.logical_instance_id.trim(),
    exported_at: record.exported_at,
    authority: record.authority as SecurityBaseline["authority"],
    bootstrap_consumed: record.bootstrap_consumed,
    admin_account_state: {
      count: Math.floor(account.count),
      digest: account.digest,
      max_session_epoch: Math.floor(account.max_session_epoch)
    },
    revoked_tokens: {
      count: Math.floor(revoked.count),
      digest: revoked.digest
    }
  };
}

async function compareSecurityBaseline(input: {
  baselinePath: string | undefined;
  manifest: RecoveryManifest;
  restored: SecurityStateSummary;
  current?: SecurityStateSummary;
}): Promise<SecurityBaselineVerdict> {
  const { baselinePath, manifest, restored } = input;
  if (!baselinePath?.trim()) return { status: "missing", path: null };
  const absPath = path.resolve(baselinePath);
  let text: string;
  try {
    const info = await optionalFile(absPath);
    const parent = await lstat(path.dirname(absPath));
    if (!info) return { status: "missing", path: absPath };
    if ((info.mode & 0o777) !== 0o600 || (parent.mode & 0o777) !== 0o700 || !parent.isDirectory() ||
        (process.getuid && (info.uid !== process.getuid() || parent.uid !== process.getuid()))) {
      return { status: "invalid", path: absPath, error: "安全基线权限未确认" };
    }
    text = await readFile(absPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { status: "missing", path: absPath };
    }
    return {
      status: "invalid",
      path: absPath,
      error: "安全基线不可读"
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    return {
      status: "invalid",
      path: absPath,
      error: "安全基线不可读"
    };
  }
  const baseline = parseSecurityBaseline(parsed);
  if (!baseline) return { status: "invalid", path: absPath, error: "security_baseline.json 结构非法" };

  if (baseline.logical_instance_id !== manifest.logical_instance_id) {
    return {
      status: "instance_mismatch",
      path: absPath,
      expected: manifest.logical_instance_id,
      actual: baseline.logical_instance_id
    };
  }

  const matched =
    baseline.bootstrap_consumed && stableJson(baseline.authority) === stableJson(restored.authority) &&
    baseline.bootstrap_consumed === restored.bootstrapConsumed &&
    baseline.admin_account_state.count === restored.adminAccountState.count &&
    baseline.admin_account_state.digest === restored.adminAccountState.digest &&
    baseline.admin_account_state.max_session_epoch === restored.adminAccountState.maxSessionEpoch &&
    baseline.revoked_tokens.count === restored.revokedTokens.count &&
    baseline.revoked_tokens.digest === restored.revokedTokens.digest;
  if (matched) {
    if (!input.current || stableJson(input.current) !== stableJson(restored)) {
      return { status: "mismatch", path: absPath, detail: "无法以当前独立权威证明基线新鲜度" };
    }
    return { status: "matched", path: absPath };
  }

  const baselineLooksNewer =
    baseline.revoked_tokens.count > restored.revokedTokens.count ||
    baseline.admin_account_state.max_session_epoch > restored.adminAccountState.maxSessionEpoch ||
    (baseline.bootstrap_consumed && !restored.bootstrapConsumed) ||
    baseline.authority?.policy_revision > restored.authority.policy_revision ||
    baseline.authority?.duty_generation > restored.authority.duty_generation;
  const detail = `baseline(accounts=${baseline.admin_account_state.count},epoch=${baseline.admin_account_state.max_session_epoch},revoked=${baseline.revoked_tokens.count}) restored(accounts=${restored.adminAccountState.count},epoch=${restored.adminAccountState.maxSessionEpoch},revoked=${restored.revokedTokens.count})`;
  return baselineLooksNewer
    ? { status: "newer_not_covered", path: absPath, detail }
    : { status: "mismatch", path: absPath, detail };
}

function baselineIsolationReason(verdict: SecurityBaselineVerdict): { reason: string; message: string } {
  switch (verdict.status) {
    case "missing":
      return {
        reason: "baseline_missing",
        message: "缺少独立可信安全基线 security_baseline.json，无法证明安全状态新鲜度，目标实例保持恢复隔离。"
      };
    case "invalid":
      return {
        reason: "baseline_invalid",
        message: `独立安全基线不可解析或结构非法（${verdict.error}），目标实例保持恢复隔离。`
      };
    case "instance_mismatch":
      return {
        reason: "baseline_instance_mismatch",
        message: "独立安全基线绑定的逻辑实例与恢复点不一致，目标实例保持恢复隔离。"
      };
    case "newer_not_covered":
      return {
        reason: "baseline_newer_not_covered",
        message: "独立安全基线较新且未被恢复点覆盖（存在恢复点之后的安全变更），目标实例保持恢复隔离。"
      };
    case "mismatch":
      return {
        reason: "baseline_mismatch",
        message: "独立安全基线与恢复点安全状态不匹配，目标实例保持恢复隔离。"
      };
    default:
      return {
        reason: "baseline_unknown",
        message: "安全基线状态未知，目标实例保持恢复隔离。"
      };
  }
}

async function removeSqliteSidecars(dbPath: string): Promise<void> {
  for (const suffix of ["-wal", "-shm"]) {
    await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
  }
}

async function enforceRestoreSecurityState(
  targetRootAbs: string,
  restoreTs: number
): Promise<{
  securityDatabasePresent: boolean;
  adminSessionsRevoked: number;
  accountsEpochIncremented: number;
  bootstrapState: "consumed";
}> {
  const dbPath = path.join(targetRootAbs, ".ktx-ui", "security.sqlite");
  const info = await lstat(dbPath).catch(() => null);
  if (!info?.isFile()) throw new Error("recovery_security_missing");
  const db = new Database(dbPath, { fileMustExist: true, timeout: 5000 });
  let adminSessionsRevoked = 0;
  let accountsEpochIncremented = 0;
  try {
    if (!["admin_account_state", "admin_sessions", "bootstrap_state"].every(name => tableExists(db, name))) {
      throw new Error("recovery_security_schema_invalid");
    }
    const tx = db.transaction(() => {
      if (tableExists(db, "admin_sessions")) {
        adminSessionsRevoked = db
          .prepare("UPDATE admin_sessions SET revoked_at = ?")
          .run(restoreTs).changes;
      }
      if (tableExists(db, "admin_account_state")) {
        accountsEpochIncremented = db
          .prepare("UPDATE admin_account_state SET session_epoch = session_epoch + 1")
          .run().changes;
      }
      if (tableExists(db, "bootstrap_state")) {
        const existing = db.prepare("SELECT id FROM bootstrap_state WHERE id = 1").get();
        if (existing) {
          db.prepare(
            "UPDATE bootstrap_state SET state = 'consumed', consumed_at = COALESCE(consumed_at, ?) WHERE id = 1"
          ).run(restoreTs);
        } else {
          db.prepare(
            "INSERT INTO bootstrap_state (id, state, consumed_at, consumed_by_uid) VALUES (1, 'consumed', ?, NULL)"
          ).run(restoreTs);
        }
      }
    });
    tx.immediate();
  } finally {
    db.close();
  }
  await removeSqliteSidecars(dbPath);
  await chmod(dbPath, 0o600).catch(() => undefined);
  return {
    securityDatabasePresent: true,
    adminSessionsRevoked,
    accountsEpochIncremented,
    bootstrapState: "consumed"
  };
}

type CaptureRecord = {
  action: "capture_intent" | "capture_completed" | "capture_failed";
  task_id: string;
  recovery_point_id: string;
  output_dir: string;
  integrity_digest?: string;
};
type CompletedCapture = { manifestPath: string; outputDir: string; manifest: RecoveryManifest };

async function captureHistory(root: string, taskId: string) {
  const ledger = path.join(root, RECOVERY_TASK_LEDGER_REL);
  const rows: CaptureRecord[] = await optionalFile(ledger)
    ? (await readFile(ledger, "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
  const records = rows.filter(row => row.task_id === taskId);
  const completed = records.find(row => row.action === "capture_completed");
  const intents = records.filter(row => row.action === "capture_intent");
  const last = completed ?? records.at(-1);
  // A crash may leave a complete, durable manifest without a terminal ledger
  // entry. Inspect the original intent destinations before allowing a new one.
  let point: CompletedCapture | undefined;
  const destinations = completed ? [completed.output_dir] : new Set(intents.map(row => row.output_dir));
  for (const outputDir of destinations) {
    const manifestPath = path.join(outputDir, RECOVERY_MANIFEST_FILE);
    if (!await optionalFile(manifestPath)) {
      if (completed) throw new ConsistentRecoveryError("RECOVERY_MANIFEST_MISSING", "原任务的已完成恢复点缺失。", 409);
      continue;
    }
    const manifest = parseManifest(JSON.parse(await readFile(manifestPath, "utf8")));
    if (!completed && manifest.task_id !== taskId) continue;
    const claimed = intents.some(row => row.output_dir === outputDir && row.recovery_point_id === manifest.recovery_point_id);
    if (!claimed || point || manifest.task_id !== taskId || (completed && (
      completed.recovery_point_id !== manifest.recovery_point_id || completed.integrity_digest !== manifest.integrity_digest
    ))) {
      throw new ConsistentRecoveryError("RECOVERY_OUTPUT_NOT_EMPTY", "恢复点归属不匹配，请核对原任务。", 409);
    }
    await verifyBundleIntegrity(outputDir, manifest);
    point = { manifest, manifestPath, outputDir };
  }
  return { point, last, completed };
}

/** Read-only task lookup. No caller-supplied path can redirect a receipt lookup. */
export async function captureTaskStatus(root: string, taskId: string) {
  const { point, last } = await captureHistory(path.resolve(root), taskId);
  if (!last) throw new Error("unknown_task");
  if (point) return {
    task: taskId, point: point.manifest.recovery_point_id, phase: "capture_completed",
    digest: point.manifest.integrity_digest, next: "按原恢复点核对安全检查点，再恢复至独立空卷。"
  };
  return {
    task: taskId, point: last.recovery_point_id, phase: last.action,
    next: "未核实完整恢复点。确认原任务已停止后，保留未完成产物，用原任务号和独立空目录重试。"
  };
}

/**
 * Capture one consistent recovery point into a private (0700/0600) bundle.
 */
export async function captureConsistentRecoveryPoint(input: {
  projectRoot: string;
  outputDir: string;
  taskId: string;
  task_id?: string;
  freezeTimeoutMs?: number;
  online?: boolean;
}): Promise<{
  manifestPath: string;
  outputDir: string;
  manifest: RecoveryManifest;
}> {
  const taskId = (input.taskId ?? input.task_id ?? "").trim();
  if (!taskId) {
    throw new ConsistentRecoveryError("RECOVERY_INVALID_ARGUMENT", "taskId 不能为空。", 400);
  }
  if (!input.projectRoot?.trim() || !input.outputDir?.trim()) {
    throw new ConsistentRecoveryError("RECOVERY_INVALID_ARGUMENT", "projectRoot 与 outputDir 不能为空。", 400);
  }
  const freezeTimeoutMs = effectiveFreezeTimeout(input.freezeTimeoutMs);
  // Fail-closed by default: a pending cross-domain move journal blocks signing
  // immediately. Only an explicit freezeTimeoutMs opts into a bounded settle wait.
  const pendingJournalBudgetMs = input.freezeTimeoutMs === undefined ? 0 : freezeTimeoutMs;
  const projectRootAbs = path.resolve(input.projectRoot);
  const outputDirAbs = path.resolve(input.outputDir);
  const startedAt = new Date().toISOString();
  const recoveryPointId = `rp_${randomUUID()}`;

  if (outputDirAbs === projectRootAbs || outputDirAbs.startsWith(projectRootAbs + path.sep)) {
    throw new ConsistentRecoveryError("RECOVERY_CAPTURE_PATH_UNSAFE", "恢复点必须保存到独立目录。", 400);
  }
  // Cross-process reservation for the capture journal. Separate from the
  // freeze DB so heartbeats remain available and process exit frees the claim.
  const lockPath = path.join(projectRootAbs, RECOVERY_TASK_LEDGER_REL + ".lock.sqlite");
  await ensurePrivateDir(path.dirname(lockPath));
  await optionalFile(lockPath);
  const claim = new Database(lockPath, { timeout: 0 });
  try {
    await chmod(lockPath, 0o600);
    try { claim.exec("BEGIN IMMEDIATE"); }
    catch {
      throw new ConsistentRecoveryError("RECOVERY_CAPTURE_FAILED", "已有捕获任务，先按原任务查回。", 409);
    }
    return await captureClaimed({
      taskId, projectRootAbs, outputDirAbs, startedAt, recoveryPointId, freezeTimeoutMs, pendingJournalBudgetMs,
      online: input.online ?? false
    });
  } finally { claim.close(); }
}

async function captureClaimed(input: {
  taskId: string; projectRootAbs: string; outputDirAbs: string; startedAt: string;
  recoveryPointId: string; freezeTimeoutMs: number; pendingJournalBudgetMs: number; online: boolean;
}): Promise<CompletedCapture> {
  const { taskId, projectRootAbs, outputDirAbs, startedAt, recoveryPointId, freezeTimeoutMs, pendingJournalBudgetMs } = input;
  const { point, completed } = await captureHistory(projectRootAbs, taskId);
  if (point) {
    if (point.outputDir !== outputDirAbs) {
      throw new ConsistentRecoveryError("RECOVERY_OUTPUT_NOT_EMPTY", "本任务已完成，请按原任务查询。", 409);
    }
    await retireExpiredFreeze(projectRootAbs);
    if (!completed) await appendTaskLedger(projectRootAbs, {
      action: "capture_completed", task_id: taskId, output_dir: outputDirAbs,
      recovery_point_id: point.manifest.recovery_point_id, integrity_digest: point.manifest.integrity_digest,
      captured_at: point.manifest.captured_at
    });
    return point;
  }
  await assertOutputDirUsable(outputDirAbs);
  await appendTaskLedger(projectRootAbs, {
    action: "capture_intent",
    task_id: taskId,
    recovery_point_id: recoveryPointId,
    owner_pid: process.pid,
    output_dir: outputDirAbs,
    started_at: startedAt
  });

  let freeze: Awaited<ReturnType<typeof acquireRecoveryFreeze>> | undefined;
  const generation = input.online ? new FileGeneration() : undefined;
  const deadline = Date.now() + freezeTimeoutMs;
  try {
    freeze = await acquireRecoveryFreeze(projectRootAbs, deadline, input.online);
    const lease = freeze;
    const logicalInstanceId = await readOrCreateSemanticInstanceId(projectRootAbs);
    const freezeDeadline = Math.min(deadline, Date.now() + pendingJournalBudgetMs);
    await waitForNoPendingMetricMoves(projectRootAbs, freezeDeadline);

    if (await optionalFile(path.join(projectRootAbs, ".ktx-ui/semantic-publish.lock"))) {
      throw new Error("recovery_publish_in_progress");
    }
    const contentPaths = await resolveContentPaths(projectRootAbs);
    const contentRoot = contentPaths.configDir === projectRootAbs ? "." : toPosixRelative(projectRootAbs, contentPaths.configDir);
    const inventory = async () => {
      lease.check();
      const files = new Map<string, SourceFileRef>();
      for (const name of ["ktx.yaml", LEGACY_ACCESS, "webui/config/admins.yaml", "webui/config/branding.yaml",
        RECOVERY_INSTANCE_ID_REL, ".ktx-ui/access-recovery.json", ".ktx-ui/access-write-recovery.json",
        ".ktx-ui/semantic-asset-releases.json", ".ktx-ui/semantic-release-snapshot-leases.json",
        ".ktx-ui/semantic-execution-stale.json", ".ktx-ui/semantic-idempotency.json", ".ktx-ui/eval/monitor-config.json"]) {
        // Darwin can deliver creation events from before watch() for the
        // instance ID we just initialized. Its binding is checked explicitly
        // against both copies and by inode, ctime and digest below.
        if (process.platform !== "darwin" || name !== RECOVERY_INSTANCE_ID_REL) {
          generation?.track(path.join(projectRootAbs, name));
        }
        await collectSingleFile(projectRootAbs, name, files);
      }
      for (const dir of [".ktx/secrets", ".lucy/hive-secrets", "webui/config/branding",
        ".ktx-ui/publish-workbench", ".ktx-ui/semantic-release-snapshots", ".ktx-ui/field-exposure",
        ".ktx-ui/semantic-recovery-journals", ".ktx-ui/audit-cold/query-artifacts", ".ktx-ui/eval/runs",
        ...RECOVERY_CONTENT_SUBDIRS.map(dir => path.join(contentRoot, dir))]) {
        lease.check();
        await collectDirectoryFiles(projectRootAbs, dir, outputDirAbs, files, generation);
      }
      const databases: SourceFileRef[] = [];
      for (const rel of RECOVERY_AUTHORITATIVE_DATABASES) {
        const abs = path.join(projectRootAbs, rel);
        if (await optionalFile(abs)) databases.push({ rel, abs });
      }
      requireAuthorityFiles(new Set([...files.keys(), ...databases.map(db => db.rel)]));
      return { files, databases };
    };
    const { files: regularFiles, databases: databaseRefs } = await inventory();
    const databaseIdentities = new Map<string, string>();
    const identifyDb = async (file: SourceFileRef) => {
      const info = await optionalFile(file.abs);
      if (!info || await realpath(file.abs) !== path.join(await realpath(projectRootAbs), file.rel)) {
        throw new Error("recovery_source_unsafe");
      }
      return [info.dev, info.ino].join("/");
    };
    for (const file of databaseRefs) databaseIdentities.set(file.rel, await identifyDb(file));
    await freeze.lockDatabases(databaseRefs.map(db => db.abs));
    requireSettledWriters(projectRootAbs);
    const security = await computeSecurityStateSummary(projectRootAbs);
    const references = await externalReferences();
    const fingerprint = async (file: SourceFileRef) => {
      const info = await optionalFile(file.abs);
      if (!info || await realpath(file.abs) !== path.join(await realpath(projectRootAbs), file.rel)) {
        throw new Error("recovery_source_unsafe");
      }
      return [info.dev, info.ino, info.ctimeMs, info.mtimeMs, info.size].join("/");
    };
    const pinned = new Map<string, string>();
    for (const file of regularFiles.values()) {
      lease.check();
      pinned.set(file.rel, await fingerprint(file));
    }

    // Freeze boundary re-check: no new pending cross-domain move may appear
    // before we pin the fixed file generation and back up the databases.
    await waitForNoPendingMetricMoves(projectRootAbs, freezeDeadline);

    await ensurePrivateDir(outputDirAbs);
    await assertOutputDirUsable(outputDirAbs);
    freeze.check();

    const sourceStats = new Map<string, { mtimeMs: number; size: number }>();
    const manifestFiles: RecoveryManifestFile[] = [];
    for (const file of [...regularFiles.values()].sort((a, b) => a.rel.localeCompare(b.rel))) {
      const sourceInfo = await stat(file.abs);
      sourceStats.set(file.rel, { mtimeMs: sourceInfo.mtimeMs, size: sourceInfo.size });
      const destAbs = path.join(outputDirAbs, ...file.rel.split("/"));
      await ensurePrivateDir(path.dirname(destAbs));
      freeze.check();
      await copyFile(file.abs, destAbs, constants.COPYFILE_EXCL);
      await chmod(destAbs, 0o600);
      const content = await readFile(destAbs);
      manifestFiles.push({
        path: file.rel,
        sha256: sha256(content),
        size: content.length,
        kind: "file"
      });
    }

    const manifestDatabases: RecoveryManifestDatabase[] = [];
    for (const dbRef of databaseRefs.sort((a, b) => a.rel.localeCompare(b.rel))) {
      const sourceInfo = await stat(dbRef.abs);
      sourceStats.set(dbRef.rel, { mtimeMs: sourceInfo.mtimeMs, size: sourceInfo.size });
      const destAbs = path.join(outputDirAbs, ...dbRef.rel.split("/"));
      await ensurePrivateDir(path.dirname(destAbs));
      freeze.check();
      await backupSqliteDatabase(dbRef.abs, destAbs, freeze.check);
      await removeSqliteSidecars(destAbs);
      await chmod(destAbs, 0o600);
      const content = await readFile(destAbs);
      const digest = sha256(content);
      manifestFiles.push({
        path: dbRef.rel,
        sha256: digest,
        size: content.length,
        kind: "sqlite_backup"
      });
      manifestDatabases.push({
        path: dbRef.rel,
        source_path: dbRef.rel,
        backup: "better-sqlite3.backup",
        sha256: digest,
        size: content.length
      });
    }

    // Post-copy consistency checks: pinned generations and journal set must
    // still match; otherwise the capture is unstable and must not be signed.
    await waitForNoPendingMetricMoves(projectRootAbs, freezeDeadline);
    for (const [rel, before] of sourceStats) {
      const sourceAbs = regularFiles.get(rel)?.abs ?? path.join(projectRootAbs, ...rel.split("/"));
      const afterInfo = await stat(sourceAbs).catch(() => null);
      if (!afterInfo || afterInfo.mtimeMs !== before.mtimeMs || afterInfo.size !== before.size) {
        throw new ConsistentRecoveryError(
          "RECOVERY_CAPTURE_UNSTABLE",
          `捕获期间源文件发生变化，拒绝签发完成恢复点：${rel}`,
          409
        );
      }
    }

    if (stableJson(security) !== stableJson(await computeSecurityStateSummary(outputDirAbs))) {
      throw new Error("recovery_authority_changed");
    }
    for (const entry of manifestFiles) {
      const fd = await open(path.join(outputDirAbs, entry.path), "r");
      try { await fd.sync(); } finally { await fd.close(); }
    }
    if ((await readFile(path.join(outputDirAbs, RECOVERY_INSTANCE_ID_REL), "utf8")).trim() !== logicalInstanceId) {
      throw new Error("recovery_instance_changed");
    }
    manifestFiles.sort((a, b) => a.path.localeCompare(b.path));
    const manifestBase = {
      schema_version: RECOVERY_MANIFEST_SCHEMA_VERSION,
      recovery_point_id: recoveryPointId,
      task_id: taskId,
      logical_instance_id: logicalInstanceId,
      started_at: startedAt,
      captured_at: new Date().toISOString(),
      files: manifestFiles,
      databases: manifestDatabases,
      excluded: [...RECOVERY_EXCLUDED_PATHS],
      complete: true as const,
      security_digest: sha256(stableJson(security)),
      authority: security.authority,
      external_references: references,
      product_version: process.env.LUCY_VERSION ?? "unknown",
      image_revision: process.env.LUCY_GIT_SHA ?? "unknown",
      content_root: contentRoot,
      freeze_timeout_ms: freezeTimeoutMs
    };
    const manifest: RecoveryManifest = {
      ...manifestBase,
      integrity_digest: computeRecoveryManifestDigest(manifestBase)
    };
    const manifestPath = path.join(outputDirAbs, RECOVERY_MANIFEST_FILE);
    freeze.check();
    // Verify the completed copies themselves. A digest computed during copy
    // cannot vouch for a file changed later while another database was backed up.
    await verifyBundleIntegrity(outputDirAbs, manifest);
    const filesByPath = new Map(manifestFiles.map(entry => [entry.path, entry]));
    await writePrivateFileAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, async publish => {
      // The manifest temp file is durable but not visible as a completed point.
      // Recheck the controlled source set as late as possible before renaming.
      lease.check();
      for (const file of regularFiles.values()) {
        lease.check();
        if (pinned.get(file.rel) !== await fingerprint(file) ||
            filesByPath.get(file.rel)?.sha256 !== sha256(await readFile(file.abs))) {
          throw new Error("recovery_file_changed");
        }
      }
      const after = await inventory();
      if (await optionalFile(path.join(projectRootAbs, ".ktx-ui/semantic-publish.lock")) ||
          after.files.size !== pinned.size || after.databases.length !== databaseRefs.length ||
          stableJson(references) !== stableJson(await externalReferences())) {
        throw new Error("recovery_authority_changed");
      }
      for (const file of after.databases) {
        if (databaseIdentities.get(file.rel) !== await identifyDb(file)) throw new Error("recovery_database_changed");
      }
      for (const file of after.files.values()) {
        lease.check();
        if (pinned.get(file.rel) !== await fingerprint(file)) throw new Error("recovery_file_changed");
      }
      await waitForNoPendingMetricMoves(projectRootAbs, Date.now());
      if (generation && !await generation.stable()) {
        throw new ConsistentRecoveryError("RECOVERY_CAPTURE_UNSTABLE", "捕获期间权威文件发生变化。请核对独占写入后重试。", 409);
      }
      await lease.publish(publish);
    });

    await appendTaskLedger(projectRootAbs, {
      action: "capture_completed",
      task_id: taskId,
      recovery_point_id: recoveryPointId,
      owner_pid: process.pid,
      output_dir: outputDirAbs,
      captured_at: manifest.captured_at,
      integrity_digest: manifest.integrity_digest
    });

    return { manifestPath, outputDir: outputDirAbs, manifest };
  } catch (error) {
    // Never recursively delete a destination owned by the caller. Partial
    // copies remain private and cannot be restored without a complete manifest.
    await appendTaskLedger(projectRootAbs, {
      action: "capture_failed",
      task_id: taskId,
      recovery_point_id: recoveryPointId,
      owner_pid: process.pid,
      output_dir: outputDirAbs,
      failed_at: new Date().toISOString(),
      reason: error instanceof ConsistentRecoveryError ? error.code : "RECOVERY_CAPTURE_FAILED"
    }).catch(() => undefined);
    if (error instanceof ConsistentRecoveryError) throw error;
    throw new ConsistentRecoveryError(
      "RECOVERY_CAPTURE_FAILED",
      `一致恢复点捕获失败：${error instanceof Error ? error.message : String(error)}`,
      500,
      { cause: error instanceof Error ? error.message : String(error) }
    );
  } finally {
    generation?.close();
    freeze?.release();
  }
}

/**
 * Export the independent out-of-band `security_baseline.json` checkpoint.
 */
export async function exportSecurityBaseline(input: {
  projectRoot: string;
  outputPath: string;
}): Promise<SecurityBaseline & { path: string }> {
  if (!input.projectRoot?.trim() || !input.outputPath?.trim()) {
    throw new ConsistentRecoveryError("RECOVERY_INVALID_ARGUMENT", "projectRoot 与 outputPath 不能为空。", 400);
  }
  const projectRootAbs = path.resolve(input.projectRoot);
  const outputPathAbs = path.resolve(input.outputPath);
  const parent = path.dirname(outputPathAbs);
  if (outputPathAbs.startsWith(projectRootAbs + path.sep)) {
    throw new ConsistentRecoveryError("RECOVERY_CAPTURE_PATH_UNSAFE", "安全基线须独立存放。", 400);
  }
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const dir = await lstat(parent);
  if (!dir.isDirectory() || (dir.mode & 0o777) !== 0o700 || (process.getuid && dir.uid !== process.getuid())) {
    throw new ConsistentRecoveryError("RECOVERY_CAPTURE_PATH_UNSAFE", "安全基线目录必须为当前用户专用。", 400);
  }
  const logicalInstanceId = (await readFile(path.join(projectRootAbs, RECOVERY_INSTANCE_ID_REL), "utf8")).trim();
  const summary = await computeSecurityStateSummary(projectRootAbs);
  const baseline: SecurityBaseline = {
    schema_version: 1,
    logical_instance_id: logicalInstanceId,
    exported_at: new Date().toISOString(),
    authority: summary.authority,
    bootstrap_consumed: summary.bootstrapConsumed,
    admin_account_state: {
      count: summary.adminAccountState.count,
      digest: summary.adminAccountState.digest,
      max_session_epoch: summary.adminAccountState.maxSessionEpoch
    },
    revoked_tokens: {
      count: summary.revokedTokens.count,
      digest: summary.revokedTokens.digest
    }
  };
  if (!logicalInstanceId || stableJson(summary) !== stableJson(await computeSecurityStateSummary(projectRootAbs))) {
    throw new ConsistentRecoveryError("RECOVERY_CAPTURE_UNSTABLE", "导出期间安全权威发生变化。", 409);
  }
  await writePrivateFileAtomic(outputPathAbs, `${JSON.stringify(baseline, null, 2)}\n`);
  return { ...baseline, path: outputPathAbs };
}

/**
 * Restore a verified recovery point onto an empty independent target volume.
 */
export async function restoreToIndependentVolume(input: {
  bundleDir: string;
  targetProjectRoot: string;
  baselinePath?: string;
  /** Independently controlled current authority, not an archived snapshot. */
  currentAuthorityRoot?: string;
  ownerUid?: string;
}): Promise<RestoreToIndependentVolumeResult> {
  if (!input.bundleDir?.trim() || !input.targetProjectRoot?.trim()) {
    throw new ConsistentRecoveryError("RECOVERY_INVALID_ARGUMENT", "bundleDir 与 targetProjectRoot 不能为空。", 400);
  }
  const started = Date.now();
  const bundleAbs = path.resolve(input.bundleDir);
  const targetAbs = path.resolve(input.targetProjectRoot);

  const manifestPath = path.join(bundleAbs, RECOVERY_MANIFEST_FILE);
  let manifestText: string;
  try {
    manifestText = await readFile(manifestPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ConsistentRecoveryError(
        "RECOVERY_MANIFEST_MISSING",
        "恢复点缺少 manifest.json，拒绝恢复。",
        409
      );
    }
    throw error;
  }
  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(manifestText) as unknown;
  } catch (error) {
    throw new ConsistentRecoveryError(
      "RECOVERY_MANIFEST_INVALID",
      `manifest.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
      400
    );
  }
  const manifest = parseManifest(parsedManifest);
  await verifyBundleIntegrity(bundleAbs, manifest);
  if (targetAbs === bundleAbs || targetAbs.startsWith(bundleAbs + path.sep) ||
      stableJson(await externalReferences()) !== stableJson(manifest.external_references)) {
    throw new ConsistentRecoveryError("RECOVERY_RESTORE_FAILED", "独立目标或私有材料核对失败。", 409);
  }
  const authority = input.currentAuthorityRoot ? await realpath(input.currentAuthorityRoot) : undefined;
  if (authority && (authority === await realpath(bundleAbs) ||
      await lstat(path.join(authority, ADMISSION_DIR)).then(() => true, error => {
        if (error.code !== "ENOENT") throw error;
        return false;
      }) ||
      (await readFile(path.join(authority, RECOVERY_INSTANCE_ID_REL), "utf8")).trim() !== manifest.logical_instance_id ||
      await lstat(path.join(authority, RECOVERY_MANIFEST_FILE)).then(() => true, () => false))) {
    throw new ConsistentRecoveryError("RECOVERY_RESTORE_FAILED", "当前安全权威须为独立的同实例来源。", 409);
  }

  // Independent target must be absent or an empty directory.
  const targetInfo = await lstat(targetAbs).catch(() => null);
  if (targetInfo) {
    if (targetInfo.isSymbolicLink() || !targetInfo.isDirectory()) {
      throw new ConsistentRecoveryError(
        "RECOVERY_TARGET_NOT_EMPTY",
        "恢复目标必须是独立的空目录。",
        409
      );
    }
    const entries = await readdir(targetAbs);
    if (entries.length > 0 && await optionalFile(path.join(targetAbs, ADMISSION_FILE))) {
      const state = await readRecoveryAdmission(targetAbs);
      if (state.task === manifest.task_id && state.point === manifest.recovery_point_id &&
          state.receipt && state.manifestDigest === manifest.integrity_digest) {
        // Do not surface a historical "matched" verdict as current after
        // revocation. Replays never write the target or grant admission.
        const live = await currentRecoveryAdmission(targetAbs).catch(() => undefined);
        if (!live || (live.phase === "isolated" && state.receipt.status !== "isolated") ||
            (state.owner && !live.owner)) {
          const message = "原恢复点仍在，当前安全状态已变化或无法核验，目标保持隔离。";
          return {
            ...state.receipt, target_project_root: targetAbs, status: "isolated", reason: "authority_changed",
            message, nextSteps: ["请安全负责人重新核对当前所有者与撤权记录，在独立空卷重新恢复。"],
            security: {
              ...state.receipt.security,
              baseline: state.receipt.security.baseline.status === "matched"
                ? { status: "mismatch", path: state.receipt.security.baseline.path, detail: "recovery_authority_changed" }
                : state.receipt.security.baseline
            }
          };
        }
        return { ...state.receipt, target_project_root: targetAbs };
      }
    }
    if (entries.length > 0) {
      throw new ConsistentRecoveryError(
        "RECOVERY_TARGET_NOT_EMPTY",
        "恢复目标非空，拒绝覆盖已有状态。",
        409
      );
    }
  }
  await ensurePrivateDir(targetAbs);
  await ensurePrivateDir(path.join(targetAbs, ".ktx-ui"));
  // Atomic exclusive claim. No imported files are installed before this marker.
  await mkdir(path.join(targetAbs, ADMISSION_DIR), { mode: 0o700 });
  await fsyncDirectory(path.join(targetAbs, ".ktx-ui"));
  const admission: RecoveryAdmission = {
    phase: "restoring", point: manifest.recovery_point_id, manifestDigest: manifest.integrity_digest,
    task: manifest.task_id, instance: manifest.logical_instance_id
  };
  await writePrivateFileAtomic(path.join(targetAbs, ADMISSION_FILE), JSON.stringify(admission));

  try {
    for (const entry of manifest.files) {
      const srcAbs = path.join(bundleAbs, ...entry.path.split("/"));
      const destAbs = path.join(targetAbs, ...entry.path.split("/"));
      if (!destAbs.startsWith(`${targetAbs}${path.sep}`)) {
        throw new ConsistentRecoveryError(
          "RECOVERY_BUNDLE_INTEGRITY_FAILED",
          `恢复目标路径越界：${entry.path}`,
          409
        );
      }
      await ensurePrivateDir(path.dirname(destAbs));
      await copyFile(srcAbs, destAbs, constants.COPYFILE_EXCL);
      await chmod(destAbs, 0o600);
      const copiedInfo = await lstat(destAbs);
      if (!copiedInfo.isFile() || copiedInfo.nlink !== 1 || sha256(await readFile(destAbs)) !== entry.sha256) {
        throw new ConsistentRecoveryError(
          "RECOVERY_RESTORE_FAILED",
          `恢复落盘文件不是独立单链接文件：${entry.path}`,
          500
        );
      }
    }

    // No residual -wal/-shm may survive next to any restored SQLite database.
    for (const rel of RECOVERY_AUTHORITATIVE_DATABASES) {
      await removeSqliteSidecars(path.join(targetAbs, ...rel.split("/")));
    }

    // Instance identity must stay bound to the recovery point.
    const instanceIdAbs = path.join(targetAbs, ...RECOVERY_INSTANCE_ID_REL.split("/"));
    const instanceIdInfo = await lstat(instanceIdAbs).catch(() => null);
    if (instanceIdInfo?.isFile()) {
      const restoredInstanceId = (await readFile(instanceIdAbs, "utf8")).trim();
      if (restoredInstanceId !== manifest.logical_instance_id) {
        throw new ConsistentRecoveryError(
          "RECOVERY_BUNDLE_INTEGRITY_FAILED",
          "恢复点中的实例标识与清单 logical_instance_id 不一致。",
          409
        );
      }
    } else {
      throw new ConsistentRecoveryError("RECOVERY_BUNDLE_INTEGRITY_FAILED", "实例标识缺失。", 409);
    }

    // Zero-resurrection guard #1: never inherit webui-session-secret; rotate it.
    const sessionSecretAbs = path.join(targetAbs, ...RECOVERY_SESSION_SECRET_REL.split("/"));
    await rm(sessionSecretAbs, { force: true }).catch(() => undefined);
    const freshSecret = randomBytes(32).toString("hex");
    await writePrivateFileAtomic(sessionSecretAbs, `${freshSecret}\n`);

    // Compare baseline against the restored security state BEFORE the required
    // offline session revocation/epoch bump (which is a restore-local action).
    const original = await computeSecurityStateSummary(targetAbs);
    if (sha256(stableJson(original)) !== manifest.security_digest ||
        stableJson(original.authority) !== stableJson(manifest.authority)) {
      throw new ConsistentRecoveryError("RECOVERY_BUNDLE_INTEGRITY_FAILED", "安全载体与清单不一致。", 409);
    }
    admission.authorityRoot = authority;
    const current = authority ? await computeSecurityStateSummary(authority) : undefined;
    if (authority && current) {
      await mergeDenials(targetAbs, authority);
      if (input.ownerUid) {
        admission.owner = await verifyCurrentOwner(targetAbs, authority, input.ownerUid).catch(() => undefined);
      }
    }
    const restoredSummary = await computeSecurityStateSummary(targetAbs);
    const baselineVerdict = await compareSecurityBaseline({
      baselinePath: input.baselinePath,
      manifest,
      current,
      restored: restoredSummary
    });

    // Only relax a local mismatch when the independent checkpoint exactly
    // matches the current source, including all global denials and account epochs.
    if (authority && current && baselineVerdict.status === "mismatch" &&
        current.authority.mode === "legacy" && restoredSummary.authority.mode === "legacy" &&
        stableJson({ ...current, authority: { ...current.authority, digest: "" } }) ===
          stableJson({ ...restoredSummary, authority: { ...restoredSummary.authority, digest: "" } })) {
      const fresh = await compareSecurityBaseline({ baselinePath: input.baselinePath, manifest, current, restored: current });
      if (fresh.status === "matched") {
        const hashes = await unchangedReaders(targetAbs, authority).catch(() => []);
        if (hashes.length) admission.partialReaders = hashes;
      }
    }

    // Zero-resurrection guard #2: offline SQL revokes every imported session,
    // bumps every account session_epoch, and keeps bootstrap consumed.
    const restoreTs = Date.now();
    const enforced = await enforceRestoreSecurityState(targetAbs, restoreTs);

    if (authority && current && stableJson(current) !== stableJson(await computeSecurityStateSummary(authority))) {
      throw new ConsistentRecoveryError("RECOVERY_RESTORE_FAILED", "准入期间当前安全权威已变更。", 409);
    }
    admission.phase = baselineVerdict.status === "matched" || admission.partialReaders ? "pending_execution" : "isolated";
    admission.targetDigest = sha256(stableJson(await computeSecurityStateSummary(targetAbs)));
    requireSettledWriters(targetAbs);
    admission.restoreEpoch = archiveOperationEpoch(targetAbs, admission.instance, admission.point);
    admission.auditBoundary = auditBoundary(targetAbs);
    admission.walBoundary = await walRestoreBoundary(targetAbs);
    admission.contentRoot = manifest.content_root;
    admission.imported = (await accessAuthority(targetAbs)).tokens;
    // The immutable bundle uses DELETE to avoid sidecars. Re-enable WAL on
    // the verified, independent target before exposing a completed restore.
    // Otherwise split startup classifies a completed import as interrupted.
    if (manifest.authority.mode === "wal") {
      const access = new Database(path.join(targetAbs, WAL_ACCESS), { fileMustExist: true });
      try {
        if (access.pragma("journal_mode = WAL", { simple: true }) !== "wal") {
          throw new ConsistentRecoveryError("RECOVERY_RESTORE_FAILED", "目标权限库无法启用 WAL，保持隔离。", 409);
        }
      } finally {
        access.close();
      }
    }
    if (admission.phase === "pending_execution") admission.sourceDigest = sha256(stableJson(current));
    const isolation = baselineVerdict.status === "matched" ? undefined : baselineIsolationReason(baselineVerdict);
    admission.receipt = {
      status: admission.partialReaders ? "partial" : isolation ? "isolated" : "restored",
      ...(admission.partialReaders ? {
        reason: "partial_readers_only", message: "仅部分原有只读身份通过安全核对，执行层尚待验证。",
        nextSteps: ["验证执行代次后仅用已核准的原身份复问。其他身份保持隔离，请补齐授权并在独立空卷重新恢复。"]
      } : isolation ? {
        reason: isolation.reason, message: isolation.message,
        nextSteps: admission.owner ? [...ISOLATED_OWNER_RECOVERY_NEXT_STEPS] : [
          "目标仍处于隔离状态，缺少已独立确认的当前本地密码 Owner。请安全负责人核验后再执行受控恢复。"
        ]
      } : {}),
      execution: "pending", business: "pending", duration_ms: Date.now() - started,
      recovery_point_id: manifest.recovery_point_id,
      task_id: manifest.task_id,
      logical_instance_id: manifest.logical_instance_id,
      target_project_root: targetAbs,
      restored_files: manifest.files.length,
      security: {
        session_secret_rotated: true,
        session_secret_path: sessionSecretAbs,
        admin_sessions_revoked: enforced.adminSessionsRevoked,
        accounts_epoch_incremented: enforced.accountsEpochIncremented,
        bootstrap_state: enforced.bootstrapState,
        security_database_present: enforced.securityDatabasePresent,
        baseline: baselineVerdict
      }
    };
    await writePrivateFileAtomic(path.join(targetAbs, ADMISSION_FILE), JSON.stringify(admission));
    return admission.receipt;
  } catch (error) {
    if (error instanceof ConsistentRecoveryError) throw error;
    throw new ConsistentRecoveryError(
      "RECOVERY_RESTORE_FAILED",
      `独立卷恢复失败：${error instanceof Error ? error.message : String(error)}`,
      500,
      { cause: error instanceof Error ? error.message : String(error) }
    );
  }
}

export async function recoverySecurityDigest(root: string) {
  return sha256(stableJson(await computeSecurityStateSummary(root)));
}

/**
 * Run after the target's entrypoint has built runtime/ and started its own KTX.
 * No source routing or automatic promotion. Re-read source AND target after
 * execution proof so a newer revocation invalidates an older pending decision.
 */
export async function verifyRecoveryExecution(target: string, currentAuthority: string, agentId?: string) {
  const state = await readRecoveryAdmission(target);
  const source = await realpath(currentAuthority);
  const root = await realpath(target);
  if (source === root || source !== state.authorityRoot || !state.contentRoot ||
      (await readFile(path.join(source, RECOVERY_INSTANCE_ID_REL), "utf8")).trim() !== state.instance ||
      await optionalFile(path.join(source, RECOVERY_MANIFEST_FILE)) ||
      (await realpath((await resolveContentPaths(target)).configDir)) !== path.resolve(root, state.contentRoot)) {
    throw new Error("recovery_isolated");
  }
  const before = await recoverySecurityDigest(target);
  const currentDigest = await recoverySecurityDigest(source);
  agentId ??= state.replacementAgent;
  if ((state.phase === "isolated" || (state.phase === "verified" && state.replacement)) && agentId && state.owner && state.imported && state.auditBoundary !== undefined) {
    await verifyCurrentOwner(target, source, state.owner.uid);
    if (!await sameReplacementScope(target, source, agentId)) throw new Error("recovery_scope_changed");
    state.replacement = await verifyReplacement(target, state.imported, state.auditBoundary, state.owner.id, agentId,
      state.walBoundary && { ownerUid: state.owner.uid, boundary: state.walBoundary });
    state.targetDigest = before;
    state.replacementAgent = agentId;
    state.sourceDigest = currentDigest;
  } else if ((state.phase !== "pending_execution" && state.phase !== "verified") || state.replacement ||
             state.targetDigest !== before || currentDigest !== state.sourceDigest) {
    throw new Error("recovery_authority_changed");
  }
  if (state.partialReaders && (state.replacement || !state.partialReaders.length ||
      stableJson(await unchangedReaders(target, source)) !== stableJson(state.partialReaders))) throw new Error("recovery_scope_changed");
  const proof = await readPublishAuthority(target);
  if (proof.state !== "proven" || !await optionalFile(path.join(target, ".ktx-ui/ktx-ready"))) {
    throw new Error("recovery_execution_unconfirmed");
  }
  // Only run on the restored target, using its supervisor and internal secret.
  const { resolveProjectRoot } = await import("../project-read.js");
  if (await realpath(await resolveProjectRoot()) !== root) throw new Error("recovery_target_runtime_required");
  const { reloadExecutionRuntime } = await import("../admin/mcp-runtime-reload.js");
  const reload = await reloadExecutionRuntime({ projectRoot: target, reason: "restore_verification" });
  const after = await readPublishAuthority(target);
  if (reload.reloadStatus !== "succeeded" || reload.configVerification !== "verified" ||
      after.state !== "proven" || after.servingGenerationId !== proof.servingGenerationId ||
      after.manifestDigest !== proof.manifestDigest) throw new Error("recovery_execution_unconfirmed");
  if (state.replacement && state.owner && agentId) {
    await verifyCurrentOwner(target, source, state.owner.uid);
    if (!await sameReplacementScope(target, source, agentId)) throw new Error("recovery_scope_changed");
    if (!state.imported || state.auditBoundary === undefined || state.replacement !== await verifyReplacement(
      target, state.imported, state.auditBoundary, state.owner.id, agentId,
      state.walBoundary && { ownerUid: state.owner.uid, boundary: state.walBoundary })) throw new Error("recovery_issue_unconfirmed");
  } else if (sha256(stableJson(await computeSecurityStateSummary(source))) !== state.sourceDigest) {
    throw new Error("recovery_authority_changed");
  }
  if (sha256(stableJson(await computeSecurityStateSummary(target))) !== state.targetDigest) {
    throw new Error("recovery_authority_changed");
  }
  if (await recoverySecurityDigest(source) !== currentDigest) throw new Error("recovery_authority_changed");
  state.targetAuthority = (await accessAuthority(target)).summary.digest;
  state.runtimeBoot = await recoveryRuntimeBoot(target);
  state.executionDigest = after.manifestDigest;
  state.phase = "verified";
  state.generation = proof.servingGenerationId;
  await writePrivateFileAtomic(path.join(target, ADMISSION_FILE), JSON.stringify(state));
  return { point: state.point, execution: "verified", business: "pending", ...(state.partialReaders ? { security: "partial" } : {}) };
}
