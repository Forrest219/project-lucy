import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { isAlias, parseDocument, visit } from "yaml";
import {
  METRIC_DOMAIN_RE,
  METRIC_SCHEMA_VERSION,
  MetricDomainFileSchema,
  MetricItemSchema,
  parseMetricId,
  type MetricDomainFile,
  type MetricItem,
  type MetricItemInput
} from "../shared/metric-schema.js";
import type { MetricImportField, MetricImportIssue, MetricImportResponse, MetricImportRowResult, MetricImportSource } from "../shared/metric-import.js";
import { resolveContentPaths } from "./paths.js";
import { computePolicyDigest, sha256Hex } from "./config-digest.js";
import { stringifySafe } from "./yaml-safe.js";
import { dailyWrite } from "./runtime/daily-writer.js";

export const METRICS_DIR_NAME = "metrics";

export type MetricStoreErrorCode =
  | "METRIC_PATH_TRAVERSAL"
  | "METRIC_SYMLINK_REJECTED"
  | "METRIC_YAML_ALIAS_FORBIDDEN"
  | "METRIC_DOMAIN_MISMATCH"
  | "METRIC_ID_MISMATCH"
  | "METRIC_ID_DUPLICATE"
  | "METRIC_SCHEMA_INVALID"
  | "METRIC_NOT_FOUND"
  | "METRIC_IMPORT_ROWS_INVALID"
  | "METRIC_IMPORT_PREVIEW_STALE"
  | "METRIC_IMPORT_WRITE_FAILED"
  | "METRIC_IMPORT_LIMIT_EXCEEDED"
  | "METRIC_CSV_TOO_MANY_ROWS"
  | "METRIC_CSV_EMPTY"
  | "METRIC_CSV_HEADER_INVALID"
  | "METRIC_CSV_TOO_LARGE"
  | "METRIC_WRITE_RECOVERY_REQUIRED"
  | "METRIC_DOMAIN_LOCK_BUSY"
  | "METRIC_READ_UNSTABLE";

export class MetricStoreError extends Error {
  readonly code: MetricStoreErrorCode;
  readonly statusCode: number;
  readonly detail?: unknown;

  constructor(code: MetricStoreErrorCode, message: string, statusCode = 400, detail?: unknown) {
    super(message);
    this.name = "MetricStoreError";
    this.code = code;
    this.statusCode = statusCode;
    this.detail = detail;
  }
}

export type MetricDomainSummary = {
  domain: string;
  display_name: string;
  count: number;
};

export type MetricFileLoadError = {
  file: string;
  code: MetricStoreErrorCode | "METRIC_YAML_PARSE_ERROR";
  message: string;
};

export type MetricCatalogLoadResult = {
  domains: MetricDomainSummary[];
  metrics: MetricItem[];
  errors: MetricFileLoadError[];
};

const domainLocks = new Map<string, Promise<void>>();

export const METRIC_UI_DIR_REL = ".ktx-ui";
export const METRIC_LOCKS_DIR_REL = ".ktx-ui/locks";
export const METRIC_CATALOG_GENERATION_REL = ".ktx-ui/metric-catalog-generation.json";
export const METRIC_CATALOG_GENERATION_LOCK_REL = ".ktx-ui/locks/metric-catalog-generation.lock";
export const METRIC_DOMAIN_LOCK_STALE_MS = 60_000;
export const METRIC_DOMAIN_LOCK_WAIT_MS = 10_000;
export const METRIC_DOMAIN_LOCK_POLL_MS = 25;

export type MetricCatalogGenerationSnapshot = {
  generation: number;
  committedAt: string | null;
  lastOperationId: string | null;
  in_flight_operation_id?: string;
  in_flight_journal_digest?: string;
};

type MetricLockFile = {
  kind: "metric-domain" | "metric-catalog-generation";
  scope: string;
  pid: number;
  token: string;
  acquiredAt: string;
  expiresAt: string;
};

export type MetricDomainLockOptions = {
  projectRoot?: string;
  /** Lease age after which a lock without a provably live owner is reclaimed. */
  staleAfterMs?: number;
  /** Bounded wait for another process to release a live lock. */
  waitMs?: number;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
};

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    // The lease waiter may be the last handle in a one-shot recovery worker.
    setTimeout(resolve, Math.max(0, ms));
  });
}

/** `fsync` a directory entry so a rename is durable across power loss/crash. */
export async function fsyncDirectory(dirPath: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(dirPath, "r");
    await handle.sync();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // Directories cannot be fsynced on every platform/filesystem; ignore only those.
    if (!code || !["EINVAL", "EPERM", "EACCES", "ENOTSUP", "EISDIR", "EBADF"].includes(code)) {
      throw error;
    }
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Durable tmp + `fsync` + rename + parent-dir `fsync` write. */
export async function writeFileDurableAtomic(
  targetPath: string,
  content: string | Buffer,
  options: { mode?: number } = {}
): Promise<void> {
  const mode = options.mode ?? 0o600;
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`
  );
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    await dailyWrite("file-write", async () => {
      handle = await open(tmpPath, "wx", mode);
      await handle.writeFile(content, typeof content === "string" ? { encoding: "utf8" } : undefined);
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(tmpPath, targetPath);
    });
    await fsyncDirectory(dir);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

export function metricDomainLockPath(projectRoot: string, domain: string): string {
  assertValidDomainName(domain);
  return path.join(path.resolve(projectRoot), METRIC_LOCKS_DIR_REL, `metric-domain-${domain}.lock`);
}

function metricCatalogGenerationLockPath(projectRoot: string): string {
  return path.join(path.resolve(projectRoot), METRIC_CATALOG_GENERATION_LOCK_REL);
}

async function readLockFile(lockPath: string): Promise<{ holder: MetricLockFile | null; mtimeMs: number }> {
  try {
    const [text, info] = await Promise.all([readFile(lockPath, "utf8"), stat(lockPath)]);
    let holder: MetricLockFile | null = null;
    try {
      const parsed = JSON.parse(text) as Partial<MetricLockFile>;
      if (parsed && typeof parsed === "object" && typeof parsed.acquiredAt === "string") {
        holder = {
          kind: parsed.kind === "metric-catalog-generation" ? "metric-catalog-generation" : "metric-domain",
          scope: typeof parsed.scope === "string" ? parsed.scope : "",
          pid: typeof parsed.pid === "number" ? parsed.pid : NaN,
          token: typeof parsed.token === "string" ? parsed.token : "",
          acquiredAt: parsed.acquiredAt,
          expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : parsed.acquiredAt
        };
      }
    } catch {
      holder = null;
    }
    return { holder, mtimeMs: info.mtimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { holder: null, mtimeMs: 0 };
    }
    throw error;
  }
}

function isStaleMetricLock(
  holder: MetricLockFile | null,
  mtimeMs: number,
  nowMs: number,
  staleAfterMs: number
): boolean {
  if (!holder) {
    // Unreadable/partial legacy lock: only age can retire it.
    return mtimeMs > 0 && nowMs - mtimeMs > staleAfterMs;
  }
  if (Number.isInteger(holder.pid)) {
    // While this process holds the in-process domain lock, a file lock carrying
    // our own pid can only be an orphan from an earlier failed release.
    if (holder.pid === process.pid) return true;
    if (!isProcessAlive(holder.pid)) return true;
  }
  const expiresAt = Date.parse(holder.expiresAt);
  if (Number.isFinite(expiresAt) && nowMs > expiresAt) return true;
  const acquiredAt = Date.parse(holder.acquiredAt);
  return Number.isFinite(acquiredAt) && nowMs - acquiredAt > staleAfterMs;
}

async function reclaimStaleMetricLock(lockPath: string, stale: MetricLockFile | null): Promise<boolean> {
  const graveyard = `${lockPath}.stale-${randomUUID()}`;
  try {
    await rename(lockPath, graveyard);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  try {
    const moved = JSON.parse(await readFile(graveyard, "utf8")) as Partial<MetricLockFile>;
    if (stale && (moved?.token ?? "") !== stale.token) {
      // A different live holder replaced the lock between read and rename.
      await rename(graveyard, lockPath).catch(() => undefined);
      return false;
    }
  } catch {
    // Unreadable graveyard: we moved it, so it is ours to clean.
  }
  await rm(graveyard, { force: true }).catch(() => undefined);
  return true;
}

async function tryCreateLockFile(lockPath: string, holder: MetricLockFile): Promise<boolean> {
  await mkdir(path.dirname(lockPath), { recursive: true, mode: 0o700 });
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(lockPath, "wx", 0o600);
    await handle.writeFile(JSON.stringify(holder), { encoding: "utf8" });
    await handle.sync();
    await handle.close();
    handle = undefined;
    return true;
  } catch (error) {
    await handle?.close().catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

async function acquireMetricLockFile(
  lockPath: string,
  kind: MetricLockFile["kind"],
  scope: string,
  options: MetricDomainLockOptions = {}
): Promise<{ holder: MetricLockFile; release: () => Promise<void> }> {
  const now = options.now ?? Date.now;
  const staleAfterMs = options.staleAfterMs ?? METRIC_DOMAIN_LOCK_STALE_MS;
  const waitMs = options.waitMs ?? METRIC_DOMAIN_LOCK_WAIT_MS;
  const deadline = now() + Math.max(0, waitMs);
  const token = randomUUID();

  for (;;) {
    const nowMs = now();
    const holder: MetricLockFile = {
      kind,
      scope,
      pid: process.pid,
      token,
      acquiredAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + staleAfterMs).toISOString()
    };
    if (await tryCreateLockFile(lockPath, holder)) {
      return {
        holder,
        release: async () => {
          const current = await readLockFile(lockPath);
          if (current.holder && current.holder.token && current.holder.token !== token) return;
          await rm(lockPath, { force: true });
        }
      };
    }
    const existing = await readLockFile(lockPath);
    if (isStaleMetricLock(existing.holder, existing.mtimeMs, nowMs, staleAfterMs)) {
      if (await reclaimStaleMetricLock(lockPath, existing.holder)) continue;
    }
    if (now() >= deadline) {
      throw new MetricStoreError(
        "METRIC_DOMAIN_LOCK_BUSY",
        "指标目录正被另一个进程写入，请稍后重试。",
        503,
        { scope, lockPath: path.basename(lockPath) }
      );
    }
    await sleep(METRIC_DOMAIN_LOCK_POLL_MS);
  }
}

/**
 * REQ-0253 — both the in-process promise chain (cheap first serialization) and
 * the cross-process cooperative file lock under `.ktx-ui/locks/`.
 */
async function withCrossProcessDomainLocks<T>(
  domains: string[],
  projectRoot: string,
  fn: () => Promise<T>,
  options: MetricDomainLockOptions = {}
): Promise<T> {
  const releases: Array<() => Promise<void>> = [];
  try {
    for (const domain of domains) {
      const lock = await acquireMetricLockFile(
        metricDomainLockPath(projectRoot, domain),
        "metric-domain",
        domain,
        options
      );
      releases.push(lock.release);
    }
    return await fn();
  } finally {
    for (let i = releases.length - 1; i >= 0; i -= 1) {
      await releases[i]!().catch(() => undefined);
    }
  }
}

/**
 * Acquire per-domain write locks in deterministic lexicographical order to prevent
 * deadlocks during cross-domain moves while allowing concurrent writes to unrelated domains.
 * When `projectRoot` is supplied, each domain also takes the cross-process
 * `.ktx-ui/locks/metric-domain-<domain>.lock` cooperative file lock.
 */
export async function withMetricDomainLock<T>(
  domains: string | string[],
  fn: () => Promise<T>,
  options: MetricDomainLockOptions = {}
): Promise<T> {
  const uniqueSorted = [...new Set(Array.isArray(domains) ? domains : [domains])].sort((a, b) =>
    a.localeCompare(b)
  );
  if (uniqueSorted.length === 0) return fn();

  const releases: Array<() => void> = [];
  for (const domain of uniqueSorted) {
    const previous = domainLocks.get(domain) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const chained = previous.then(() => current);
    domainLocks.set(domain, chained);
    await previous;
    releases.push(() => {
      releaseCurrent();
      if (domainLocks.get(domain) === chained) {
        domainLocks.delete(domain);
      }
    });
  }

  try {
    if (options.projectRoot) {
      return await withCrossProcessDomainLocks(uniqueSorted, options.projectRoot, fn, options);
    }
    return await fn();
  } finally {
    for (let i = releases.length - 1; i >= 0; i -= 1) {
      releases[i]!();
    }
  }
}

function parseGenerationRecord(raw: unknown): MetricCatalogGenerationSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.generation !== "number" || !Number.isFinite(record.generation) || record.generation < 0) {
    return null;
  }
  return {
    generation: Math.floor(record.generation),
    committedAt: typeof record.committedAt === "string" ? record.committedAt : null,
    ...(typeof record.in_flight_journal_digest === "string" ? { in_flight_journal_digest: record.in_flight_journal_digest } : {}),
    ...(typeof record.in_flight_operation_id === "string" ? { in_flight_operation_id: record.in_flight_operation_id } : {}),
    lastOperationId: typeof record.lastOperationId === "string" ? record.lastOperationId : null
  };
}

/** Read the cross-process committed catalog generation snapshot (missing = generation 0). */
export async function readMetricCatalogGeneration(
  projectRoot: string
): Promise<MetricCatalogGenerationSnapshot> {
  const filePath = path.join(path.resolve(projectRoot), METRIC_CATALOG_GENERATION_REL);
  try {
    const parsed = JSON.parse(await readFile(filePath, "utf8")) as unknown;
    const snapshot = parseGenerationRecord(parsed);
    if (!snapshot) {
      throw new MetricStoreError(
        "METRIC_WRITE_RECOVERY_REQUIRED",
        "指标目录代次快照损坏，已停止依赖该代次；请核对后修复。",
        500,
        { recoveryRequired: true }
      );
    }
    return snapshot;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { generation: 0, committedAt: null, lastOperationId: null };
    }
    throw error;
  }
}

/**
 * Atomically advance the durable cross-process catalog generation after a
 * successful create/update/delete/move/import. The lock serializes concurrent
 * processes; tmp+fsync+rename makes readers observe only complete snapshots.
 */
export async function bumpMetricCatalogGeneration(
  projectRoot: string,
  options: { operationId?: string; begin?: string; journalDigest?: string } & MetricDomainLockOptions = {}
): Promise<MetricCatalogGenerationSnapshot> {
  const lock = await acquireMetricLockFile(
    metricCatalogGenerationLockPath(projectRoot),
    "metric-catalog-generation",
    "metric-catalog-generation",
    options
  );
  try {
    const previous = await readMetricCatalogGeneration(projectRoot);
    if (previous.in_flight_operation_id && previous.in_flight_operation_id !== (options.begin ?? options.operationId))
      throw new MetricStoreError("METRIC_READ_UNSTABLE", "指标目录已有未完成的操作，请核实回执。", 503);
    const next: MetricCatalogGenerationSnapshot = options.begin ? {
      ...previous, in_flight_operation_id: options.begin, in_flight_journal_digest:options.journalDigest
    } : {
      generation: previous.generation + 1,
      committedAt: new Date((options.now ?? Date.now)()).toISOString(),
      lastOperationId: options.operationId ?? previous.lastOperationId
    };
    const filePath = path.join(path.resolve(projectRoot), METRIC_CATALOG_GENERATION_REL);
    await dailyWrite("file-write", () => mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 }));
    await writeFileDurableAtomic(
      filePath,
      JSON.stringify({ schema_version: 1, ...next }, null, 2),
      { mode: 0o600 }
    );
    return next;
  } finally {
    await lock.release().catch(() => undefined);
  }
}

export async function resolveMetricsDir(projectRoot: string): Promise<string> {
  const paths = await resolveContentPaths(projectRoot);
  return path.join(paths.configDir, METRICS_DIR_NAME);
}

function assertValidDomainName(domain: string): void {
  if (!METRIC_DOMAIN_RE.test(domain) || domain.includes("/") || domain.includes("\\") || domain.includes("..")) {
    throw new MetricStoreError(
      "METRIC_PATH_TRAVERSAL",
      `业务域标识 "${domain}" 不合法，不允许包含路径穿越或非法字符`,
      400
    );
  }
}

async function assertNotSymlinkIfExists(targetPath: string, label: string): Promise<boolean> {
  try {
    const info = await lstat(targetPath);
    if (info.isSymbolicLink()) {
      throw new MetricStoreError(
        "METRIC_SYMLINK_REJECTED",
        `拒绝访问符号链接路径：${label}`,
        400
      );
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function resolveSafeDomainFilePath(
  metricsDir: string,
  domain: string,
  options: { requireDirExists?: boolean } = {}
): Promise<string> {
  assertValidDomainName(domain);

  const dirExists = await assertNotSymlinkIfExists(metricsDir, METRICS_DIR_NAME);
  if (!dirExists && options.requireDirExists) {
    throw new MetricStoreError("METRIC_NOT_FOUND", `指标域 "${domain}" 不存在`, 404);
  }

  const candidate = path.resolve(metricsDir, `${domain}.yaml`);
  const rel = path.relative(metricsDir, candidate);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) {
    throw new MetricStoreError(
      "METRIC_PATH_TRAVERSAL",
      `业务域路径 "${domain}" 超出 metrics 目录边界`,
      400
    );
  }

  const fileExists = await assertNotSymlinkIfExists(candidate, `${domain}.yaml`);
  if (dirExists && fileExists) {
    const [realDir, realFile] = await Promise.all([realpath(metricsDir), realpath(candidate)]);
    const realRel = path.relative(realDir, realFile);
    if (!realRel || realRel.startsWith("..") || path.isAbsolute(realRel)) {
      throw new MetricStoreError(
        "METRIC_SYMLINK_REJECTED",
        `文件 ${domain}.yaml 的真实路径超出 metrics 目录边界`,
        400
      );
    }
  }

  return candidate;
}

function parseMetricYamlStrict(raw: string, filename: string): unknown {
  const doc = parseDocument(raw, { prettyErrors: true });
  if (doc.errors.length > 0) {
    throw new MetricStoreError(
      "METRIC_SCHEMA_INVALID",
      `${filename} YAML 语法错误：${doc.errors[0]!.message}`,
      400
    );
  }

  let hasAliasOrAnchor = false;
  visit(doc, {
    Node(_key, node) {
      if (!node) return;
      if (isAlias(node)) {
        hasAliasOrAnchor = true;
        return visit.BREAK;
      }
      if ("anchor" in node && typeof node.anchor === "string" && node.anchor.length > 0) {
        hasAliasOrAnchor = true;
        return visit.BREAK;
      }
    }
  });

  if (hasAliasOrAnchor) {
    throw new MetricStoreError(
      "METRIC_YAML_ALIAS_FORBIDDEN",
      `${filename} 包含被禁止的 YAML anchor 或 alias`,
      400
    );
  }

  return doc.toJSON();
}

function validateDomainFileData(expectedDomain: string, rawObj: unknown, filename: string): MetricDomainFile {
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
    throw new MetricStoreError("METRIC_SCHEMA_INVALID", `${filename} 顶层必须是 YAML 对象`, 400);
  }

  const record = rawObj as Record<string, unknown>;
  // Spec 01 §3: the domain file owns the domain. Individual metrics may omit
  // `domain`; inject it before schema validation so the golden YAML contract
  // (parent-domain inheritance) is actually enforceable.
  const normalizedRecord: Record<string, unknown> = {
    ...record,
    metrics: Array.isArray(record.metrics)
      ? record.metrics.map((entry) => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
          const metric = entry as Record<string, unknown>;
          return {
            ...metric,
            domain: typeof metric.domain === "string" && metric.domain.trim()
              ? metric.domain
              : expectedDomain
          };
        })
      : record.metrics
  };

  if (typeof record.domain === "string" && record.domain.trim() !== expectedDomain) {
    throw new MetricStoreError(
      "METRIC_DOMAIN_MISMATCH",
      `${filename} 中 domain="${record.domain}" 与文件名 "${expectedDomain}" 不一致`,
      400
    );
  }

  if (Array.isArray(record.metrics)) {
    const seenIds = new Set<string>();
    for (let i = 0; i < record.metrics.length; i += 1) {
      const m = record.metrics[i] as Record<string, unknown> | null;
      if (!m || typeof m !== "object") continue;
      const mDomain = typeof m.domain === "string" ? m.domain.trim() : "";
      const mName = typeof m.name === "string" ? m.name.trim() : "";
      if (mDomain && mDomain !== expectedDomain) {
        throw new MetricStoreError(
          "METRIC_DOMAIN_MISMATCH",
          `${filename} 第 ${i + 1} 条指标 domain="${mDomain}" 与文件所属域 "${expectedDomain}" 不一致`,
          400
        );
      }
      const expectedId = `${expectedDomain}.${mName}`;
      if (typeof m.id === "string" && m.id.trim() && m.id.trim() !== expectedId) {
        throw new MetricStoreError(
          "METRIC_ID_MISMATCH",
          `${filename} 第 ${i + 1} 条指标 id="${m.id}" 必须等于 "${expectedId}"`,
          400
        );
      }
      if (mName) {
        if (seenIds.has(expectedId)) {
          throw new MetricStoreError(
            "METRIC_ID_DUPLICATE",
            `${filename} 存在重复指标标识 "${expectedId}"`,
            409
          );
        }
        seenIds.add(expectedId);
      }
    }
  }

  const parsed = MetricDomainFileSchema.safeParse(normalizedRecord);
  if (!parsed.success) {
    const issueSummary = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
      .join("；");
    throw new MetricStoreError(
      "METRIC_SCHEMA_INVALID",
      `${filename} Schema 校验失败：${issueSummary}`,
      400,
      parsed.error.issues
    );
  }

  return parsed.data;
}

/**
 * Deterministic YAML serialization (Spec 01 §4):
 * - No YAML anchors/aliases (`stringifySafe`)
 * - Fixed top-level key order: `schema_version` -> `domain` -> `display_name` -> `metrics`
 * - `metrics` sorted ascending by `name`
 */
export function serializeMetricDomainFile(file: MetricDomainFile): string {
  const sortedMetrics = [...file.metrics].sort((a, b) => a.name.localeCompare(b.name));
  const ordered = {
    schema_version: METRIC_SCHEMA_VERSION,
    domain: file.domain,
    display_name: file.display_name,
    metrics: sortedMetrics.map((metric) => ({
      id: metric.id,
      name: metric.name,
      display_name: metric.display_name,
      ...(metric.synonyms.length ? { synonyms: metric.synonyms } : {}),
      description: metric.description,
      ...(metric.business_formula ? { business_formula: metric.business_formula } : {}),
      ...(metric.metric_type ? { metric_type: metric.metric_type } : {}),
      ...(metric.datatype ? { datatype: metric.datatype } : {}),
      ...(metric.format ? { format: metric.format } : {}),
      ...(metric.ai_context ? { ai_context: metric.ai_context } : {}),
      governance: {
        status: metric.governance.status,
        owner: metric.governance.owner,
        ...(metric.governance.department ? { department: metric.governance.department } : {}),
        ...(metric.governance.effective_from
          ? { effective_from: metric.governance.effective_from }
          : {}),
        ...(metric.governance.deprecated_reason
          ? { deprecated_reason: metric.governance.deprecated_reason }
          : {}),
        ...(metric.governance.replaced_by
          ? { replaced_by: metric.governance.replaced_by }
          : {}),
        ...(metric.governance.updated_at ? { updated_at: metric.governance.updated_at } : {})
      },
      binding: metric.binding,
      ...(metric.verified_queries?.length
        ? { verified_queries: metric.verified_queries }
        : {})
    }))
  };
  return stringifySafe(ordered, { lineWidth: 0 });
}

async function writeMetricDomainFileAtomic(metricsDir: string, file: MetricDomainFile): Promise<string> {
  await assertNotSymlinkIfExists(metricsDir, METRICS_DIR_NAME);
  await dailyWrite("file-write", () => mkdir(metricsDir, { recursive: true }));

  const targetPath = await resolveSafeDomainFilePath(metricsDir, file.domain);
  const content = serializeMetricDomainFile(file);
  // tmp + fsync + rename + parent-dir fsync: a crash never exposes a partial
  // or non-durable domain file (REQ-0253 frozen storage protocol).
  await writeFileDurableAtomic(targetPath, content, { mode: 0o644 });
  return targetPath;
}

type DomainFileSnapshot = {
  domain: string;
  path: string;
  existed: boolean;
  bytes: Buffer | null;
};

type PendingMoveJournal = {
  version: 1;
  id: string;
  createdAt: string;
  /** Legacy journals written before the status field are treated as `prepared`. */
  status?: "prepared" | "committed" | "rolled_back";
  snapshots: Array<{ domain: string; existed: boolean; bytesBase64: string | null }>;
};

const recoveryInFlight = new Map<string, Promise<void>>();
let activeMove: Promise<void> | null = null;
let moveGeneration = 0;
const activeJournalIds = new Set<string>();

async function snapshotDomainFile(metricsDir: string, domain: string): Promise<DomainFileSnapshot> {
  const filePath = await resolveSafeDomainFilePath(metricsDir, domain);
  try {
    return { domain, path: filePath, existed: true, bytes: await readFile(filePath) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { domain, path: filePath, existed: false, bytes: null };
    }
    throw error;
  }
}

async function restoreDomainSnapshot(snapshot: DomainFileSnapshot): Promise<void> {
  if (!snapshot.existed) {
    await unlink(snapshot.path).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    return;
  }

  let current: Buffer | null = null;
  try {
    current = await readFile(snapshot.path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (current && snapshot.bytes && current.equals(snapshot.bytes)) return;

  const tmpPath = path.join(
    path.dirname(snapshot.path),
    `.${path.basename(snapshot.path)}.rollback.${process.pid}.${randomBytes(6).toString("hex")}`
  );
  try {
    await writeFile(tmpPath, snapshot.bytes!, { encoding: "utf8", mode: 0o644 });
    await rename(tmpPath, snapshot.path);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

async function writeMoveJournal(
  metricsDir: string,
  snapshots: DomainFileSnapshot[],
  id: string
): Promise<{ id: string; path: string }> {
  const journalPath = path.join(metricsDir, `.metric-move-${id}.json`);
  const journal: PendingMoveJournal = {
    version: 1,
    id,
    createdAt: new Date().toISOString(),
    status: "prepared",
    snapshots: snapshots.map((snapshot) => ({
      domain: snapshot.domain,
      existed: snapshot.existed,
      bytesBase64: snapshot.bytes?.toString("base64") ?? null
    }))
  };
  // Never a bare writeFile: tmp + fsync + rename + dir fsync (REQ-0253).
  await writeFileDurableAtomic(journalPath, JSON.stringify(journal), { mode: 0o600 });
  return { id, path: journalPath };
}

async function markMoveJournalStatus(
  journalPath: string,
  status: PendingMoveJournal["status"]
): Promise<void> {
  const journal = JSON.parse(await readFile(journalPath, "utf8")) as PendingMoveJournal;
  await writeFileDurableAtomic(journalPath, JSON.stringify({ ...journal, status }), { mode: 0o600 });
}

function isPendingMoveJournal(value: unknown): value is PendingMoveJournal {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || typeof record.id !== "string" || typeof record.createdAt !== "string") {
    return false;
  }
  if (
    record.status !== undefined &&
    !["prepared", "committed", "rolled_back"].includes(String(record.status))
  ) {
    return false;
  }
  if (!Array.isArray(record.snapshots)) return false;
  return record.snapshots.every((snapshot) => {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;
    const item = snapshot as Record<string, unknown>;
    return typeof item.domain === "string" &&
      typeof item.existed === "boolean" &&
      (item.bytesBase64 === null || typeof item.bytesBase64 === "string");
  });
}

export async function withMetricOperationsLock<T>(root: string, task: () => Promise<T>) {
  const lock = await acquireMetricLockFile(path.join(root, METRIC_LOCKS_DIR_REL, "metric-operations.lock"),
    "metric-catalog-generation", "metric-operations");
  try { return await task(); } finally { await lock.release(); }
}

/** During a multi-file write, splice the verified preimages into the last published catalog.
 * A read racing journal cleanup retries against the next generation, never against mixed files. */
async function committedView(root: string, dir: string, onlyDomain?: string) {
  const marker = await readMetricCatalogGeneration(root);
  const prior = new Map<string,string|null>();
  const id = marker.in_flight_operation_id;
  const view = { signature:computePolicyDigest(marker), prior };
  if (!id) return view;
  try {
    if (!/^[a-f0-9-]{36}$/.test(id) || !marker.in_flight_journal_digest) throw new Error("unverified marker");
    const journal = path.join(dir, ".metric-move-shared-" + id + ".json");
    await assertNotSymlinkIfExists(journal,"metric journal");
    const intent = JSON.parse(await readFile(journal,"utf8"));
    if (computePolicyDigest(intent) !== marker.in_flight_journal_digest || intent.version !== 2 ||
      intent.operation_id !== id || !Array.isArray(intent.groups) || !intent.groups.length) throw new Error("journal mismatch");
    for (const [i,group] of intent.groups.entries()) {
      assertValidDomainName(group.domain);
      if (onlyDomain && group.domain !== onlyDomain) continue;
      if (prior.has(group.domain)) throw new Error("duplicate domain");
      if (group.before_digest === null) prior.set(group.domain,null);
      else {
        const file = path.join(root,".ktx-ui/metric-intents",id,i+".before");
        await assertNotSymlinkIfExists(file,"metric snapshot");
        const bytes = await readFile(file,"utf8");
        if (sha256Hex(bytes) !== group.before_digest) throw new Error("preimage mismatch");
        prior.set(group.domain,bytes);
      }
    }
    return view;
  } catch {
    if (computePolicyDigest(await readMetricCatalogGeneration(root)) !== view.signature) return null;
    throw new MetricStoreError("METRIC_READ_UNSTABLE", "指标目录正在变更，无法核验稳定快照。请稍后重试。", 503);
  }
}

async function recoverPendingMoveJournals(metricsDir: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(metricsDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.startsWith(".metric-move-") || !entry.name.endsWith(".json")) {
      continue;
    }
    // The shared-operation coordinator owns v2 journals, including incomplete or damaged records.
    if (entry.name.startsWith(".metric-move-shared-")) continue;
    const journalPath = path.join(metricsDir, entry.name);
    let journal: PendingMoveJournal;
    try {
      const parsed = JSON.parse(await readFile(journalPath, "utf8")) as unknown;
      if (!isPendingMoveJournal(parsed)) throw new Error("invalid journal");
      journal = parsed;
    } catch {
      await rename(journalPath, `${journalPath}.corrupt`).catch(() => undefined);
      continue;
    }
    if (activeJournalIds.has(journal.id)) continue;

    const status = journal.status ?? "prepared";
    if (status !== "prepared") {
      await unlink(journalPath).catch(() => undefined);
      continue;
    }

    // Validate every snapshot before touching disk. A structurally invalid
    // journal is quarantined; a valid journal whose restore fails stays in
    // place so a later attempt can finish the transaction.
    try {
      for (const snapshot of journal.snapshots) {
        assertValidDomainName(snapshot.domain);
        if (snapshot.bytesBase64 !== null) {
          Buffer.from(snapshot.bytesBase64, "base64");
        }
      }
    } catch {
      await rename(journalPath, `${journalPath}.corrupt`).catch(() => undefined);
      continue;
    }

    try {
      for (const snapshot of journal.snapshots) {
        const filePath = await resolveSafeDomainFilePath(metricsDir, snapshot.domain);
        await restoreDomainSnapshot({
          domain: snapshot.domain,
          path: filePath,
          existed: snapshot.existed,
          bytes: snapshot.bytesBase64 === null ? null : Buffer.from(snapshot.bytesBase64, "base64")
        });
      }
    } catch (error) {
      throw new MetricStoreError(
        "METRIC_WRITE_RECOVERY_REQUIRED",
        "跨域移动恢复未完成，已保留恢复日志；请修复权限或数据后重试。",
        500,
        { recoveryRequired: true, cause: error instanceof Error ? error.message : String(error) }
      );
    }
    try {
      await markMoveJournalStatus(journalPath, "rolled_back");
      await unlink(journalPath);
    } catch (error) {
      throw new MetricStoreError(
        "METRIC_WRITE_RECOVERY_REQUIRED",
        "跨域移动已恢复，但恢复日志标记或清理失败；请重启服务完成清理。",
        500,
        { recoveryRequired: true, cause: error instanceof Error ? error.message : String(error) }
      );
    }
  }
}

/**
 * Recover a move that was interrupted after the journal was written but before
 * both domain files were committed. Recovery is idempotent and runs before any
 * read/write so callers never observe a half-written move.
 */
async function ensurePendingMovesRecovered(metricsDir: string): Promise<void> {
  const existing = recoveryInFlight.get(metricsDir);
  if (existing) return existing;
  const pending = recoverPendingMoveJournals(metricsDir)
    .finally(() => {
      recoveryInFlight.delete(metricsDir);
    });
  recoveryInFlight.set(metricsDir, pending);
  return pending;
}

async function waitForActiveMove(): Promise<void> {
  while (activeMove) {
    await activeMove;
  }
}

export async function readDomainFileIfExists(
  metricsDir: string,
  domain: string
): Promise<MetricDomainFile | null> {
  const filePath = await resolveSafeDomainFilePath(metricsDir, domain);
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const obj = parseMetricYamlStrict(raw, `${domain}.yaml`);
  return validateDomainFileData(domain, obj, `${domain}.yaml`);
}

/**
 * Load all metric domain files under `<contentRoot>/metrics/*.yaml`.
 * Missing `metrics/` directory returns empty result with zero errors/warnings.
 */
export async function loadMetricCatalog(projectRoot: string): Promise<MetricCatalogLoadResult> {
  const metricsDir = await resolveMetricsDir(projectRoot);
  const dirExists = await assertNotSymlinkIfExists(metricsDir, METRICS_DIR_NAME);
  if (!dirExists) {
    return { domains: [], metrics: [], errors: [] };
  }

  // A cross-domain move is two file renames. Readers must observe either the
  // complete pre-move or complete post-move catalog, never the intermediate
  // state. The generation changes when a move starts and finishes, so a read
  // that overlaps a move retries from a fresh snapshot.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await waitForActiveMove();
    const view = await committedView(projectRoot,metricsDir);
    if (!view) continue;
    const generation = moveGeneration;
    await ensurePendingMovesRecovered(metricsDir);
    const result = await loadMetricCatalogAt(metricsDir,view.prior);
    if (generation === moveGeneration && !activeMove && view.signature === computePolicyDigest(await readMetricCatalogGeneration(projectRoot))) return result;
  }
  throw new MetricStoreError(
    "METRIC_READ_UNSTABLE",
    "指标目录正在变更，请稍后重试。",
    503
  );
}

async function loadMetricCatalogAt(metricsDir: string, prior: Map<string,string|null>): Promise<MetricCatalogLoadResult> {
  let entries;
  try {
    entries = await readdir(metricsDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { domains: [], metrics: [], errors: [] };
    }
    throw error;
  }

  for (const [domain,bytes] of prior) {
    if (bytes !== null && !entries.some(e => e.name === domain + ".yaml" && e.isFile()))
      throw new MetricStoreError("METRIC_READ_UNSTABLE", "待恢复的指标目录缺少原文件，请核实回执。", 503);
  }
  const yamlFiles = entries
    .filter((entry) => !entry.name.startsWith(".") && entry.name.endsWith(".yaml"))
    .sort((a, b) => a.name.localeCompare(b.name));

  const domains: MetricDomainSummary[] = [];
  const metrics: MetricItem[] = [];
  const errors: MetricFileLoadError[] = [];
  const globalIds = new Set<string>();

  for (const entry of yamlFiles) {
    const domain = entry.name.slice(0, -".yaml".length);
    if (prior.get(domain) === null) continue;
    const fullPath = path.join(metricsDir, entry.name);
    try {
      if (entry.isSymbolicLink()) {
        throw new MetricStoreError(
          "METRIC_SYMLINK_REJECTED",
          `拒绝读取符号链接文件：${entry.name}`,
          400
        );
      }
      if (!entry.isFile()) continue;

      await resolveSafeDomainFilePath(metricsDir, domain);
      const raw = prior.get(domain) ?? await readFile(fullPath, "utf8");
      const parsedObj = parseMetricYamlStrict(raw, entry.name);
      const validated = validateDomainFileData(domain, parsedObj, entry.name);

      for (const item of validated.metrics) {
        if (globalIds.has(item.id)) {
          throw new MetricStoreError(
            "METRIC_ID_DUPLICATE",
            `指标 ID "${item.id}" 在多个文件中重复定义`,
            409
          );
        }
        globalIds.add(item.id);
      }

      domains.push({
        domain: validated.domain,
        display_name: validated.display_name,
        count: validated.metrics.length
      });
      metrics.push(...validated.metrics);
    } catch (error) {
      if (error instanceof MetricStoreError) {
        errors.push({ file: entry.name, code: error.code, message: error.message });
      } else {
        errors.push({
          file: entry.name,
          code: "METRIC_YAML_PARSE_ERROR",
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }
  }

  metrics.sort((a, b) => a.id.localeCompare(b.id));
  return { domains, metrics, errors };
}

export async function getMetricById(projectRoot: string, id: string): Promise<MetricItem | null> {
  const parsedId = parseMetricId(id);
  if (!parsedId) return null;
  const metricsDir = await resolveMetricsDir(projectRoot);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await waitForActiveMove();
    const view = await committedView(projectRoot,metricsDir,parsedId.domain);
    if (!view) continue;
    const generation = moveGeneration;
    await ensurePendingMovesRecovered(metricsDir);
    const previous = view.prior.get(parsedId.domain);
    const file = previous === undefined ? await readDomainFileIfExists(metricsDir, parsedId.domain) : previous === null ? null :
      validateDomainFileData(parsedId.domain, parseMetricYamlStrict(previous, parsedId.domain+".yaml"), parsedId.domain+".yaml");
    if (generation === moveGeneration && !activeMove && view.signature === computePolicyDigest(await readMetricCatalogGeneration(projectRoot))) {
      if (!file) return null;
      return file.metrics.find((m) => m.id === id) ?? null;
    }
  }
  throw new MetricStoreError(
    "METRIC_READ_UNSTABLE",
    "指标目录正在变更，请稍后重试。",
    503
  );
}

export function validateMetricInput(input: MetricItemInput): MetricItem {
  const result = MetricItemSchema.safeParse(input);
  if (!result.success) {
    const summary = result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "metric"}: ${issue.message}`)
      .join("；");
    throw new MetricStoreError(
      "METRIC_SCHEMA_INVALID",
      `指标数据校验失败：${summary}`,
      400,
      result.error.issues
    );
  }
  return result.data;
}

export function withServerTimestamps(
  input: MetricItemInput,
  now: string,
  actor?: string
): MetricItemInput {
  return {
    ...input,
    updated_at: now,
    ...(actor ? { updated_by: actor } : {}),
    governance: {
      ...input.governance,
      updated_at: now,
      ...(actor ? { updated_by: actor } : {})
    }
  };
}

export async function createMetric(
  projectRoot: string,
  input: MetricItemInput,
  options: { domainDisplayName?: string; actor?: string } = {}
): Promise<MetricItem> {
  await waitForActiveMove();
  const now = new Date().toISOString();
  const metric = validateMetricInput(withServerTimestamps(input, now, options.actor));
  const metricsDir = await resolveMetricsDir(projectRoot);
  await ensurePendingMovesRecovered(metricsDir);

  return withMetricDomainLock(metric.domain, async () => {
    const existing = await readDomainFileIfExists(metricsDir, metric.domain);
    const domainFile: MetricDomainFile = existing ?? {
      schema_version: METRIC_SCHEMA_VERSION,
      domain: metric.domain,
      display_name: options.domainDisplayName?.trim() || metric.domain,
      metrics: []
    };

    if (domainFile.metrics.some((m) => m.id === metric.id)) {
      throw new MetricStoreError(
        "METRIC_ID_DUPLICATE",
        `指标 "${metric.id}" 已存在`,
        409
      );
    }

    domainFile.metrics.push(metric);
    await writeMetricDomainFileAtomic(metricsDir, domainFile);
    await bumpMetricCatalogGeneration(projectRoot, {
      operationId: `metric-create:${metric.id}:${randomUUID()}`
    });
    return metric;
  }, { projectRoot });
}

export async function updateMetric(
  projectRoot: string,
  currentId: string,
  input: MetricItemInput,
  options: { domainDisplayName?: string; actor?: string } = {}
): Promise<MetricItem> {
  await waitForActiveMove();
  const parsedCurrent = parseMetricId(currentId);
  if (!parsedCurrent) {
    throw new MetricStoreError("METRIC_NOT_FOUND", `指标 "${currentId}" 不存在`, 404);
  }

  const now = new Date().toISOString();
  const nextMetric = validateMetricInput({
    ...withServerTimestamps(input, now, options.actor),
    id: `${input.domain}.${input.name}`,
  });

  const metricsDir = await resolveMetricsDir(projectRoot);
  await ensurePendingMovesRecovered(metricsDir);
  const locks =
    parsedCurrent.domain === nextMetric.domain
      ? [parsedCurrent.domain]
      : [parsedCurrent.domain, nextMetric.domain];

  return withMetricDomainLock(locks, async () => {
    const sourceFile = await readDomainFileIfExists(metricsDir, parsedCurrent.domain);
    if (!sourceFile) {
      throw new MetricStoreError("METRIC_NOT_FOUND", `指标 "${currentId}" 不存在`, 404);
    }
    const sourceIndex = sourceFile.metrics.findIndex((m) => m.id === currentId);
    if (sourceIndex === -1) {
      throw new MetricStoreError("METRIC_NOT_FOUND", `指标 "${currentId}" 不存在`, 404);
    }

    if (parsedCurrent.domain === nextMetric.domain) {
      if (
        nextMetric.id !== currentId &&
        sourceFile.metrics.some((m) => m.id === nextMetric.id)
      ) {
        throw new MetricStoreError(
          "METRIC_ID_DUPLICATE",
          `目标指标标识 "${nextMetric.id}" 已存在`,
          409
        );
      }
      sourceFile.metrics[sourceIndex] = nextMetric;
      await writeMetricDomainFileAtomic(metricsDir, sourceFile);
      await bumpMetricCatalogGeneration(projectRoot, {
        operationId: `metric-update:${nextMetric.id}:${randomUUID()}`
      });
      return nextMetric;
    }

    // Cross-domain move: both domain files are part of one logical transaction.
    // Snapshot both, write a recovery journal, then commit. A failure in either
    // rename restores the snapshots; if the OS also blocks rollback, the journal
    // remains and the next read/write recovers it before serving state.
    const destExisting = await readDomainFileIfExists(metricsDir, nextMetric.domain);
    const destFile: MetricDomainFile = destExisting ?? {
      schema_version: METRIC_SCHEMA_VERSION,
      domain: nextMetric.domain,
      display_name: options.domainDisplayName?.trim() || nextMetric.domain,
      metrics: []
    };
    if (destFile.metrics.some((m) => m.id === nextMetric.id)) {
      throw new MetricStoreError(
        "METRIC_ID_DUPLICATE",
        `目标域 "${nextMetric.domain}" 中已存在指标 "${nextMetric.id}"`,
        409
      );
    }

    const [sourceSnapshot, destSnapshot] = await Promise.all([
      snapshotDomainFile(metricsDir, parsedCurrent.domain),
      snapshotDomainFile(metricsDir, nextMetric.domain)
    ]);
    let resolveMove!: () => void;
    const moveDone = new Promise<void>((resolve) => {
      resolveMove = resolve;
    });
    const journalId = `${Date.now()}-${randomBytes(6).toString("hex")}`;
    activeJournalIds.add(journalId);
    activeMove = moveDone;
    moveGeneration += 1;
    let committed = false;
    let journal: { id: string; path: string } | null = null;

    try {
      journal = await writeMoveJournal(metricsDir, [sourceSnapshot, destSnapshot], journalId);
      destFile.metrics.push(nextMetric);
      sourceFile.metrics.splice(sourceIndex, 1);
      await writeMetricDomainFileAtomic(metricsDir, destFile);
      await writeMetricDomainFileAtomic(metricsDir, sourceFile);
      await bumpMetricCatalogGeneration(projectRoot, {
        operationId: `metric-move:${journalId}`
      });
      await markMoveJournalStatus(journal.path, "committed");
      committed = true;
      try {
        await unlink(journal.path);
      } catch {
        throw new MetricStoreError(
          "METRIC_WRITE_RECOVERY_REQUIRED",
          "跨域移动已提交，但恢复日志清理失败；请重启服务完成清理。",
          500,
          { committed: true, recoveryRequired: true }
        );
      }
    } catch (error) {
      if (committed) throw error;
      if (!journal) throw error;
      const rollbackErrors: unknown[] = [];
      for (const snapshot of [destSnapshot, sourceSnapshot]) {
        try {
          await restoreDomainSnapshot(snapshot);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
      }
      if (rollbackErrors.length === 0) {
        try {
          await markMoveJournalStatus(journal.path, "rolled_back");
          await unlink(journal.path);
        } catch {
          throw new MetricStoreError(
            "METRIC_WRITE_RECOVERY_REQUIRED",
            "跨域移动已回滚，但恢复日志清理失败；请重启服务完成清理。",
            500,
            { committed: false, recoveryRequired: true }
          );
        }
        throw new MetricStoreError(
          "METRIC_IMPORT_WRITE_FAILED",
          "跨域移动写入失败，源域与目标域已恢复原状态。",
          500,
          { recoveryRequired: false }
        );
      }
      throw new MetricStoreError(
        "METRIC_WRITE_RECOVERY_REQUIRED",
        "跨域移动写入失败且自动回滚未完成，已保留恢复日志；请在权限恢复后重试或重启服务完成恢复。",
        500,
        { recoveryRequired: true }
      );
    } finally {
      activeJournalIds.delete(journalId);
      if (activeMove === moveDone) activeMove = null;
      moveGeneration += 1;
      resolveMove();
    }
    return nextMetric;
  }, { projectRoot });
}

/**
 * Delete a metric by id. Retains empty `<domain>.yaml` with `metrics: []` (Spec 01 O1 = A)
 * so domain `display_name` metadata is preserved.
 */
export async function deleteMetric(projectRoot: string, id: string): Promise<{ deleted: true; id: string }> {
  await waitForActiveMove();
  const parsed = parseMetricId(id);
  if (!parsed) {
    throw new MetricStoreError("METRIC_NOT_FOUND", `指标 "${id}" 不存在`, 404);
  }
  const metricsDir = await resolveMetricsDir(projectRoot);
  await ensurePendingMovesRecovered(metricsDir);

  return withMetricDomainLock(parsed.domain, async () => {
    const file = await readDomainFileIfExists(metricsDir, parsed.domain);
    if (!file) {
      throw new MetricStoreError("METRIC_NOT_FOUND", `指标 "${id}" 不存在`, 404);
    }
    const index = file.metrics.findIndex((m) => m.id === id);
    if (index === -1) {
      throw new MetricStoreError("METRIC_NOT_FOUND", `指标 "${id}" 不存在`, 404);
    }
    file.metrics.splice(index, 1);
    await writeMetricDomainFileAtomic(metricsDir, file);
    await bumpMetricCatalogGeneration(projectRoot, {
      operationId: `metric-delete:${id}:${randomUUID()}`
    });
    return { deleted: true, id };
  }, { projectRoot });
}

export type MetricBulkUpsertPolicy = "skip" | "overwrite_draft_only";
export type MetricBulkUpsertItemResult = MetricImportRowResult;
export type MetricBulkUpsertResult = MetricImportResponse;
export type MetricBulkUpsertInputRow = {
  row: number;
  input?: MetricItemInput;
  parseError?: string;
  parseIssues?: MetricImportIssue[];
  rawDisplayName?: string;
  rawDomain?: string;
  source?: MetricImportSource;
  nameGenerated?: boolean;
};

function importRowIssue(
  item: MetricBulkUpsertInputRow,
  field: MetricImportField | undefined,
  code: string,
  reason: string,
  suggestion = "请按模板检查该字段的必填、格式和长度后重新预检。"
): MetricImportIssue {
  const cell = field ? item.source?.columns?.[field] : undefined;
  return {
    ...(item.source ? { sheet: item.source.sheet } : {}),
    row: item.source?.row ?? item.row,
    ...(cell ? { column: cell.column, address: cell.address } : {}),
    ...(field ? { field } : {}),
    code,
    reason,
    suggestion
  };
}

function metricImportField(pathParts: PropertyKey[]): MetricImportField | undefined {
  const key = pathParts.join(".");
  if (key === "governance.owner") return "owner";
  const first = String(pathParts[0] ?? "");
  return ["display_name", "name", "domain", "synonyms", "description", "business_formula"].includes(first)
    ? first as MetricImportField
    : undefined;
}

/** Validate both passes without retaining caller supplied governance/binding state. */
export function validateImportRows(rows: MetricBulkUpsertInputRow[], actor?: string) {
  const now = new Date().toISOString();
  const checked = rows.map((item) => {
    if (item.parseIssues?.length || item.parseError || !item.input) {
      return {
        item,
        metric: undefined as MetricItem | undefined,
        issues: item.parseIssues?.length ? item.parseIssues : [importRowIssue(
          item, undefined, "METRIC_SCHEMA_INVALID", item.parseError ?? "行数据缺失"
        )]
      };
    }
    const parsed = MetricItemSchema.safeParse({
      ...item.input,
      governance: { owner: item.input.governance?.owner, status: "draft" },
      binding: { status: "unbound" },
      updated_at: now,
      ...(actor ? { updated_by: actor } : {})
    });
    return parsed.success
      ? { item, metric: parsed.data as MetricItem | undefined, issues: [] as MetricImportIssue[] }
      : { item, metric: undefined as MetricItem | undefined, issues: parsed.error.issues.map((issue) =>
        importRowIssue(item, metricImportField(issue.path), "METRIC_SCHEMA_INVALID", issue.message)
      ) };
  });
  const counts = new Map<string, number>();
  for (const checkedRow of checked) {
    if (checkedRow.metric) counts.set(checkedRow.metric.id, (counts.get(checkedRow.metric.id) ?? 0) + 1);
  }
  for (const checkedRow of checked) {
    if (checkedRow.metric && counts.get(checkedRow.metric.id)! > 1) {
      checkedRow.issues.push(importRowIssue(
        checkedRow.item, "name", "METRIC_ID_DUPLICATE",
        `本批次存在重复指标标识“${checkedRow.metric.id}”。`,
        "请为重复行保留一条，或修改英文标识后重新预检。"
      ));
      checkedRow.metric = undefined;
    }
  }
  return checked;
}

/** Both the legacy writer and shared-operation writer run this inside their ordered domain locks. */
export async function planMetricImport(
  metricsDir: string, rows: MetricBulkUpsertInputRow[], domains: string[],
  options: { conflictPolicy: MetricBulkUpsertPolicy; actor?: string; allowPartial?: boolean; contextFingerprint?: string }
) {
  // The authoritative pass and conflict read run inside all affected domain locks.
  const validatedRows = validateImportRows(rows, options.actor);
  const loadedFiles = new Map<string, MetricDomainFile>();
  for (const domain of domains) {
    loadedFiles.set(domain, await readDomainFileIfExists(metricsDir, domain) ?? {
      schema_version: METRIC_SCHEMA_VERSION, domain, display_name: domain, metrics: []
    });
  }
  const dirtyDomains = new Set<string>();
  const existingTargets: Array<MetricItem | null> = [];
  const results: MetricBulkUpsertItemResult[] = [];
  const summary = { total: rows.length, created: 0, overwritten: 0, skipped: 0, protected: 0, invalid: 0 };

  for (const { item, metric, issues } of validatedRows) {
    const meta = {
      row: item.row,
      ...(item.source ? { source: item.source } : {}),
      ...(item.nameGenerated ? { nameGenerated: true } : {})
    };
    if (!metric || issues.length) {
      summary.invalid += 1;
      existingTargets.push(null);
      results.push({ ...meta, id: "", display_name: item.input?.display_name ?? item.rawDisplayName ?? "",
        domain: item.input?.domain ?? item.rawDomain ?? "", action: "invalid", issues,
        reason: issues.map((issue) => issue.reason).join("；") });
      continue;
    }
    const file = loadedFiles.get(metric.domain)!;
    const existingIndex = file.metrics.findIndex((candidate) => candidate.id === metric.id);
    const existing = existingIndex < 0 ? undefined : file.metrics[existingIndex];
    existingTargets.push(existing ?? null);
    if (!existing) {
      summary.created += 1;
      results.push({ ...meta, id: metric.id, display_name: metric.display_name, domain: metric.domain, action: "create" });
      file.metrics.push(metric);
      dirtyDomains.add(metric.domain);
    } else if (existing.governance.status !== "draft") {
      summary.protected += 1;
      results.push({ ...meta, id: metric.id, display_name: metric.display_name, domain: metric.domain, action: "protected",
        reason: "已有指标已认证或已废弃，受保护，已跳过。" });
    } else if (options.conflictPolicy === "overwrite_draft_only") {
      summary.overwritten += 1;
      results.push({ ...meta, id: metric.id, display_name: metric.display_name, domain: metric.domain, action: "overwrite", reason: "覆盖已有草稿指标" });
      file.metrics[existingIndex] = metric;
      dirtyDomains.add(metric.domain);
    } else {
      summary.skipped += 1;
      results.push({ ...meta, id: metric.id, display_name: metric.display_name, domain: metric.domain, action: "skip", reason: "指标已存在，按策略跳过" });
    }
  }
  const rowErrors = results.flatMap((row) => row.issues ?? []);
  // Timestamps assigned during parsing are not semantic request content; the
  // current targets, including their timestamps, are part of the conflict snapshot.
  const normalizedRows = validatedRows.map(({ item, metric, issues }) => {
    if (!metric) return { row: item.row, source: item.source, input: item.input, issues };
    const {
      updated_at: _updatedAt,
      updated_by: _updatedBy,
      governance,
      ...content
    } = metric;
    const {
      updated_at: _governanceUpdatedAt,
      updated_by: _governanceUpdatedBy,
      ...governanceContent
    } = governance;
    return {
      row: item.row,
      source: item.source,
      metric: { ...content, governance: governanceContent },
      nameGenerated: item.nameGenerated
    };
  });
  const previewToken = `mi1:${createHash("sha256").update(JSON.stringify({
    rows: normalizedRows, contextFingerprint: options.contextFingerprint ?? "",
    conflictPolicy: options.conflictPolicy, allowPartial: options.allowPartial === true,
    actions: results.map((row) => ({ id: row.id, action: row.action })), existingTargets
  })).digest("hex")}`;
  const preview: MetricBulkUpsertResult = {
    dryRun: true, summary, results, rowErrors, previewToken,
    blocked: summary.invalid > 0 && options.allowPartial !== true
  };
  return { loadedFiles, dirtyDomains, preview, existingTargets };
}

export async function bulkUpsertDraftMetrics(
  projectRoot: string,
  rows: MetricBulkUpsertInputRow[],
  options: {
    dryRun: boolean;
    conflictPolicy: MetricBulkUpsertPolicy;
    actor?: string;
    allowPartial?: boolean;
    previewToken?: string;
    requirePreviewToken?: boolean;
    contextFingerprint?: string;
  }
): Promise<MetricBulkUpsertResult> {
  await waitForActiveMove();
  if (rows.length > 500) {
    throw new MetricStoreError("METRIC_IMPORT_LIMIT_EXCEEDED", "单次导入最多支持 500 行，请拆分后重试。", 413, { limitKind: "businessRows" });
  }
  const metricsDir = await resolveMetricsDir(projectRoot);
  await ensurePendingMovesRecovered(metricsDir);
  const initialRows = validateImportRows(rows, options.actor);
  const domains = [...new Set(initialRows.flatMap((row) => row.metric ? [row.metric.domain] : []))].sort();

  return withMetricDomainLock(domains, async () => {
    const { loadedFiles, dirtyDomains, preview } = await planMetricImport(metricsDir, rows, domains, options);
    const { previewToken, results, summary } = preview;
    if (options.dryRun) return preview;
    if ((options.requirePreviewToken && !options.previewToken) || (options.previewToken && options.previewToken !== previewToken)) {
      throw new MetricStoreError("METRIC_IMPORT_PREVIEW_STALE", "导入内容、策略或已有指标已变化，请重新预检后确认。", 409, { report: preview });
    }
    if (preview.blocked) {
      throw new MetricStoreError("METRIC_IMPORT_ROWS_INVALID", "存在行错误，本次未写入。请修复后重新预检，或明确选择仅导入有效行。", 400, { report: preview });
    }

    const orderedDomains = [...dirtyDomains].sort();
    const writtenDomains = new Set<string>();
    for (let index = 0; index < orderedDomains.length; index += 1) {
      const domain = orderedDomains[index]!;
      try {
        await writeMetricDomainFileAtomic(metricsDir, loadedFiles.get(domain)!);
        writtenDomains.add(domain);
      } catch {
        if (writtenDomains.size > 0) {
          await bumpMetricCatalogGeneration(projectRoot, {
            operationId: `metric-import-partial:${randomUUID()}`
          }).catch(() => undefined);
        }
        const eligible = (row: MetricImportRowResult) => row.action === "create" || row.action === "overwrite";
        const receipt = {
          writtenIds: results.filter((row) => eligible(row) && writtenDomains.has(row.domain)).map((row) => row.id),
          failedIds: results.filter((row) => eligible(row) && row.domain === domain).map((row) => row.id),
          pendingIds: results.filter((row) => eligible(row) && orderedDomains.slice(index + 1).includes(row.domain)).map((row) => row.id),
          failedDomain: domain
        };
        const actualResults = results.map((row) => ({ ...row, writeStatus: !eligible(row) ? "not_written" as const
          : writtenDomains.has(row.domain) ? "written" as const : row.domain === domain ? "failed" as const : "pending" as const }));
        const actualSummary = { ...summary,
          created: actualResults.filter((row) => row.action === "create" && row.writeStatus === "written").length,
          overwritten: actualResults.filter((row) => row.action === "overwrite" && row.writeStatus === "written").length
        };
        throw new MetricStoreError("METRIC_IMPORT_WRITE_FAILED", "部分指标域写入失败，请核对已写入与待重试清单，刷新后重新预检剩余项。", 500, {
          report: { ...preview, dryRun: false, summary: actualSummary, results: actualResults, receipt }
        });
      }
    }
    if (orderedDomains.length > 0) {
      await bumpMetricCatalogGeneration(projectRoot, {
        operationId: `metric-import:${randomUUID()}`
      });
    }
    return { ...preview, dryRun: false, results: results.map((row) => ({ ...row,
      writeStatus: row.action === "create" || row.action === "overwrite" ? "written" : "not_written"
    })) };
  }, { projectRoot });
}
