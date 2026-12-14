import { createHash, randomBytes } from "node:crypto";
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
import type { MetricImportField, MetricImportIssue, MetricImportResponse, MetricImportRowResult, MetricImportSource } from "../shared/metric-import.js";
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
  | "METRIC_NOT_FOUND"
  | "METRIC_IMPORT_ROWS_INVALID"
  | "METRIC_IMPORT_PREVIEW_STALE"
  | "METRIC_IMPORT_WRITE_FAILED"
  | "METRIC_IMPORT_LIMIT_EXCEEDED"
  | "METRIC_CSV_TOO_MANY_ROWS"
  | "METRIC_CSV_EMPTY"
  | "METRIC_CSV_HEADER_INVALID"
  | "METRIC_CSV_TOO_LARGE";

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
function validateImportRows(rows: MetricBulkUpsertInputRow[], actor?: string) {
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
  if (rows.length > 500) {
    throw new MetricStoreError("METRIC_IMPORT_LIMIT_EXCEEDED", "单次导入最多支持 500 行，请拆分后重试。", 413, { limitKind: "businessRows" });
  }
  const metricsDir = await resolveMetricsDir(projectRoot);
  const initialRows = validateImportRows(rows, options.actor);
  const domains = [...new Set(initialRows.flatMap((row) => row.metric ? [row.metric.domain] : []))].sort();

  return withMetricDomainLock(domains, async () => {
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
      const { updated_at: _updatedAt, updated_by: _updatedBy, ...content } = metric;
      return { row: item.row, source: item.source, metric: content, nameGenerated: item.nameGenerated };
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
    return { ...preview, dryRun: false, results: results.map((row) => ({ ...row,
      writeStatus: row.action === "create" || row.action === "overwrite" ? "written" : "not_written"
    })) };
  });
}
