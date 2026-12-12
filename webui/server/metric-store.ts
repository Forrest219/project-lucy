import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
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
import { resolveContentPaths } from "./paths.js";
import { stringifySafe } from "./yaml-safe.js";

export const METRICS_DIR_NAME = "metrics";

export type MetricStoreErrorCode =
  | "METRIC_PATH_TRAVERSAL"
  | "METRIC_SYMLINK_REJECTED"
  | "METRIC_YAML_ALIAS_FORBIDDEN"
  | "METRIC_DOMAIN_MISMATCH"
  | "METRIC_ID_MISMATCH"
  | "METRIC_ID_DUPLICATE"
  | "METRIC_SCHEMA_INVALID"
  | "METRIC_NOT_FOUND";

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

/**
 * Acquire per-domain write locks in deterministic lexicographical order to prevent
 * deadlocks during cross-domain moves while allowing concurrent writes to unrelated domains.
 */
export async function withMetricDomainLock<T>(
  domains: string | string[],
  fn: () => Promise<T>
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
    return await fn();
  } finally {
    for (let i = releases.length - 1; i >= 0; i -= 1) {
      releases[i]!();
    }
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

async function resolveSafeDomainFilePath(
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

  const parsed = MetricDomainFileSchema.safeParse(rawObj);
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
  const ordered: MetricDomainFile = {
    schema_version: METRIC_SCHEMA_VERSION,
    domain: file.domain,
    display_name: file.display_name,
    metrics: sortedMetrics
  };
  return stringifySafe(ordered, { lineWidth: 0 });
}

async function writeMetricDomainFileAtomic(metricsDir: string, file: MetricDomainFile): Promise<string> {
  await assertNotSymlinkIfExists(metricsDir, METRICS_DIR_NAME);
  await mkdir(metricsDir, { recursive: true });

  const targetPath = await resolveSafeDomainFilePath(metricsDir, file.domain);
  const content = serializeMetricDomainFile(file);
  const tmpName = `.${file.domain}.yaml.tmp.${process.pid}.${randomBytes(6).toString("hex")}`;
  const tmpPath = path.join(metricsDir, tmpName);

  try {
    await writeFile(tmpPath, content, { encoding: "utf8", mode: 0o644 });
    await rename(tmpPath, targetPath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }

  return targetPath;
}

async function readDomainFileIfExists(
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

  let entries;
  try {
    entries = await readdir(metricsDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { domains: [], metrics: [], errors: [] };
    }
    throw error;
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
      const raw = await readFile(fullPath, "utf8");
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
  const file = await readDomainFileIfExists(metricsDir, parsedId.domain);
  if (!file) return null;
  return file.metrics.find((m) => m.id === id) ?? null;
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

export async function createMetric(
  projectRoot: string,
  input: MetricItemInput,
  options: { domainDisplayName?: string; actor?: string } = {}
): Promise<MetricItem> {
  const now = new Date().toISOString();
  const metric = validateMetricInput({
    ...input,
    updated_at: now,
    ...(options.actor ? { updated_by: options.actor } : {})
  });
  const metricsDir = await resolveMetricsDir(projectRoot);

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
    return metric;
  });
}

export async function updateMetric(
  projectRoot: string,
  currentId: string,
  input: MetricItemInput,
  options: { domainDisplayName?: string; actor?: string } = {}
): Promise<MetricItem> {
  const parsedCurrent = parseMetricId(currentId);
  if (!parsedCurrent) {
    throw new MetricStoreError("METRIC_NOT_FOUND", `指标 "${currentId}" 不存在`, 404);
  }

  const now = new Date().toISOString();
  const nextMetric = validateMetricInput({
    ...input,
    id: `${input.domain}.${input.name}`,
    updated_at: now,
    ...(options.actor ? { updated_by: options.actor } : {})
  });

  const metricsDir = await resolveMetricsDir(projectRoot);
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
      return nextMetric;
    }

    // Cross-domain move: write destination first, then remove from source.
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

    destFile.metrics.push(nextMetric);
    await writeMetricDomainFileAtomic(metricsDir, destFile);

    sourceFile.metrics.splice(sourceIndex, 1);
    await writeMetricDomainFileAtomic(metricsDir, sourceFile);
    return nextMetric;
  });
}

/**
 * Delete a metric by id. Retains empty `<domain>.yaml` with `metrics: []` (Spec 01 O1 = A)
 * so domain `display_name` metadata is preserved.
 */
export async function deleteMetric(projectRoot: string, id: string): Promise<{ deleted: true; id: string }> {
  const parsed = parseMetricId(id);
  if (!parsed) {
    throw new MetricStoreError("METRIC_NOT_FOUND", `指标 "${id}" 不存在`, 404);
  }
  const metricsDir = await resolveMetricsDir(projectRoot);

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
    return { deleted: true, id };
  });
}

export type MetricBulkUpsertPolicy = "skip" | "overwrite_draft_only";

export type MetricBulkUpsertItemResult = {
  row: number;
  id: string;
  display_name: string;
  domain: string;
  action: "create" | "overwrite" | "skip" | "protected" | "invalid";
  reason?: string;
};

export type MetricBulkUpsertResult = {
  dryRun: boolean;
  summary: {
    total: number;
    created: number;
    overwritten: number;
    skipped: number;
    protected: number;
    invalid: number;
  };
  results: MetricBulkUpsertItemResult[];
};

export async function bulkUpsertDraftMetrics(
  projectRoot: string,
  rows: Array<{ row: number; input?: MetricItemInput; parseError?: string; rawDisplayName?: string; rawDomain?: string }>,
  options: {
    dryRun: boolean;
    conflictPolicy: MetricBulkUpsertPolicy;
    actor?: string;
  }
): Promise<MetricBulkUpsertResult> {
  const metricsDir = await resolveMetricsDir(projectRoot);
  const now = new Date().toISOString();

  // First pass: validate each row and collect affected domains.
  const validatedRows: Array<{
    row: number;
    metric?: MetricItem;
    error?: string;
    display_name: string;
    domain: string;
  }> = [];
  const domainsSet = new Set<string>();
  const seenInBatch = new Set<string>();

  for (const item of rows) {
    if (item.parseError || !item.input) {
      validatedRows.push({
        row: item.row,
        error: item.parseError ?? "行数据缺失",
        display_name: item.rawDisplayName ?? "",
        domain: item.rawDomain ?? ""
      });
      continue;
    }

    const parsed = MetricItemSchema.safeParse({
      ...item.input,
      governance: {
        ...item.input.governance,
        status: "draft"
      },
      binding: { status: "unbound" },
      updated_at: now,
      ...(options.actor ? { updated_by: options.actor } : {})
    });

    if (!parsed.success) {
      const msg = parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".") || "字段"}: ${i.message}`)
        .join("；");
      validatedRows.push({
        row: item.row,
        error: msg,
        display_name: item.input.display_name || item.rawDisplayName || "",
        domain: item.input.domain || item.rawDomain || ""
      });
      continue;
    }

    const metric = parsed.data;
    if (seenInBatch.has(metric.id)) {
      validatedRows.push({
        row: item.row,
        error: `CSV 批次内存在重复指标标识 "${metric.id}"`,
        display_name: metric.display_name,
        domain: metric.domain
      });
      continue;
    }
    seenInBatch.add(metric.id);
    domainsSet.add(metric.domain);
    validatedRows.push({
      row: item.row,
      metric,
      display_name: metric.display_name,
      domain: metric.domain
    });
  }

  const domains = [...domainsSet];

  return withMetricDomainLock(domains, async () => {
    const loadedFiles = new Map<string, MetricDomainFile>();
    const dirtyDomains = new Set<string>();

    for (const domain of domains) {
      const existing = await readDomainFileIfExists(metricsDir, domain);
      loadedFiles.set(
        domain,
        existing ?? {
          schema_version: METRIC_SCHEMA_VERSION,
          domain,
          display_name: domain,
          metrics: []
        }
      );
    }

    const results: MetricBulkUpsertItemResult[] = [];
    const summary = {
      total: rows.length,
      created: 0,
      overwritten: 0,
      skipped: 0,
      protected: 0,
      invalid: 0
    };

    for (const item of validatedRows) {
      if (!item.metric || item.error) {
        summary.invalid += 1;
        results.push({
          row: item.row,
          id: "",
          display_name: item.display_name,
          domain: item.domain,
          action: "invalid",
          reason: item.error
        });
        continue;
      }

      const file = loadedFiles.get(item.metric.domain)!;
      const existingIndex = file.metrics.findIndex((m) => m.id === item.metric!.id);

      if (existingIndex === -1) {
        summary.created += 1;
        results.push({
          row: item.row,
          id: item.metric.id,
          display_name: item.metric.display_name,
          domain: item.metric.domain,
          action: "create"
        });
        if (!options.dryRun) {
          file.metrics.push(item.metric);
          dirtyDomains.add(item.metric.domain);
        }
        continue;
      }

      const existingMetric = file.metrics[existingIndex]!;
      if (existingMetric.governance.status !== "draft") {
        summary.protected += 1;
        results.push({
          row: item.row,
          id: item.metric.id,
          display_name: item.metric.display_name,
          domain: item.metric.domain,
          action: "protected",
          reason: `已有指标处于 "${existingMetric.governance.status}" 状态，禁止 CSV 覆盖`
        });
        continue;
      }

      if (options.conflictPolicy === "overwrite_draft_only") {
        summary.overwritten += 1;
        results.push({
          row: item.row,
          id: item.metric.id,
          display_name: item.metric.display_name,
          domain: item.metric.domain,
          action: "overwrite",
          reason: "覆盖已有草稿指标"
        });
        if (!options.dryRun) {
          file.metrics[existingIndex] = item.metric;
          dirtyDomains.add(item.metric.domain);
        }
      } else {
        summary.skipped += 1;
        results.push({
          row: item.row,
          id: item.metric.id,
          display_name: item.metric.display_name,
          domain: item.metric.domain,
          action: "skip",
          reason: "指标已存在，按策略跳过"
        });
      }
    }

    if (!options.dryRun) {
      for (const domain of [...dirtyDomains].sort((a, b) => a.localeCompare(b))) {
        await writeMetricDomainFileAtomic(metricsDir, loadedFiles.get(domain)!);
      }
    }

    return {
      dryRun: options.dryRun,
      summary,
      results
    };
  });
}
