/**
 * 启用表范围（`ktx.yaml` 的 `enabled_tables`）的**共享**实现。
 *
 * 抽成独立模块的原因：WebUI 旧写入口（`PUT /api/connections/:connId/enabled-tables`）
 * 与 L25-16 控制面工具（`lucy_ops_connection_tables`）必须**复用同一套校验与补丁逻辑**，
 * 且控制面要在此之上做**多连接一次合并写**（Spec §4.5 规则 2）。
 *
 * 补丁保持 ktx.yaml 的**顺序、注释与未知字段**——只做行级替换，
 * 不把整份 YAML 重新序列化（否则 diff 噪音巨大）。
 */

import path from "node:path";
import { parseDocument } from "yaml";
import { copyFile, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { readCatalogYaml } from "./catalog-yaml-cache.js";
import { metaSignature } from "./display-revisions.js";
import { ktxYamlWithBlockConnections, readProject } from "./project.js";
import { resolveContentPaths } from "./paths.js";
import {
  ENABLED_TABLE_NAME_RE,
  isSqlServerDriver,
  normalizeEnabledTableNames,
  type EnabledTableRewrite,
  type TableIdentityEntry
} from "../src/lib/enabled-table-identity.js";

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function lineIndent(line: string): number {
  return line.match(/^ */)?.[0].length ?? 0;
}

export function isStructuralYamlLine(line: string): boolean {
  const trimmed = line.trim();
  return Boolean(trimmed) && !trimmed.startsWith("#");
}

export function findYamlBlockEnd(lines: string[], start: number, parentIndent: number): number {
  for (let i = start; i < lines.length; i += 1) {
    if (!isStructuralYamlLine(lines[i])) continue;
    if (lineIndent(lines[i]) <= parentIndent) return i;
  }
  return lines.length;
}

export function enabledTablesBlock(indent: number, enabledTables: string[]): string[] {
  const pad = " ".repeat(indent);
  if (enabledTables.length === 0) {
    return [`${pad}enabled_tables: []`];
  }
  return [`${pad}enabled_tables:`, ...enabledTables.map((table) => `${pad}  - ${table}`)];
}

export function enabledTableError(
  code: string,
  message: string,
  detail?: unknown
): Error & { statusCode: number; code: string; detail?: unknown } {
  const err = new Error(message) as Error & { statusCode: number; code: string; detail?: unknown };
  err.statusCode =
    code === "CONNECTION_NOT_FOUND" ? 404 : code === "CONFIG_WRITE_BUSY" ? 429 : 400;
  err.code = code;
  if (detail !== undefined) err.detail = detail;
  return err;
}

/** REQ-0162 — 进程内启用表非 dryRun 写单飞（全量会话限额仍归 REQ-0144）。 */
let enabledTablesWriteInFlight = false;

export function tryAcquireEnabledTablesWrite(): boolean {
  if (enabledTablesWriteInFlight) return false;
  enabledTablesWriteInFlight = true;
  return true;
}

export function releaseEnabledTablesWrite(): void {
  enabledTablesWriteInFlight = false;
}

/** 测试缝：重置单飞状态。 */
export function resetEnabledTablesWriteAdmissionForTests(): void {
  enabledTablesWriteInFlight = false;
}

function assertValidKtxYaml(proposedYaml: string): void {
  const check = parseDocument(proposedYaml);
  if (check.errors.length > 0) {
    throw enabledTableError(
      "CONNECTION_NOT_FOUND",
      `Failed to patch ktx.yaml enabled_tables: ${check.errors[0]?.message ?? "unknown error"}`
    );
  }
}

export function assertProposedKtxYaml(proposedYaml: string): { proposedYaml: string } {
  assertValidKtxYaml(proposedYaml);
  return { proposedYaml };
}

/**
 * 单连接 `enabled_tables` 的**行级补丁核心**：在已块化的行数组上就位替换，
 * 不做任何 YAML 解析——批量合并补丁据此对整份 `ktx.yaml` 只解析一次
 * （REQ-0173 T07 / SC-07），错误语义（`CONNECTION_NOT_FOUND`）与单连接入口一致。
 */
function patchConnectionEnabledTablesLines(
  lines: string[],
  connId: string,
  newEnabledTables: string[]
): void {
  const connectionsLine = lines.findIndex((line) => /^(\s*)connections:\s*(?:#.*)?$/.test(line));
  if (connectionsLine === -1) {
    throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${connId}' not found in ktx.yaml`);
  }

  const connectionsIndent = lineIndent(lines[connectionsLine]);
  const connectionsEnd = findYamlBlockEnd(lines, connectionsLine + 1, connectionsIndent);
  const connPattern = new RegExp(`^(\\s*)${escapeRegExp(connId)}:\\s*(?:#.*)?$`);
  let connLine = -1;
  for (let i = connectionsLine + 1; i < connectionsEnd; i += 1) {
    if (connPattern.test(lines[i]) && lineIndent(lines[i]) > connectionsIndent) {
      connLine = i;
      break;
    }
  }
  if (connLine === -1) {
    throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${connId}' not found in ktx.yaml`);
  }

  const connIndent = lineIndent(lines[connLine]);
  const connEnd = findYamlBlockEnd(lines, connLine + 1, connIndent);
  let enabledTablesLine = -1;
  for (let i = connLine + 1; i < connEnd; i += 1) {
    if (/^\s*enabled_tables:\s*(?:.*)?$/.test(lines[i]) && lineIndent(lines[i]) > connIndent) {
      enabledTablesLine = i;
      break;
    }
  }

  if (enabledTablesLine === -1) {
    const firstFieldLine = lines
      .slice(connLine + 1, connEnd)
      .find((line) => isStructuralYamlLine(line) && lineIndent(line) > connIndent);
    const fieldIndent = firstFieldLine ? lineIndent(firstFieldLine) : connIndent + 2;
    lines.splice(connEnd, 0, ...enabledTablesBlock(fieldIndent, newEnabledTables));
    return;
  }

  const fieldIndent = lineIndent(lines[enabledTablesLine]);
  const enabledTablesEnd = findYamlBlockEnd(lines, enabledTablesLine + 1, fieldIndent);
  lines.splice(
    enabledTablesLine,
    enabledTablesEnd - enabledTablesLine,
    ...enabledTablesBlock(fieldIndent, newEnabledTables)
  );
}

/**
 * 单连接的 `enabled_tables` 行级补丁。
 */
export function patchConnectionEnabledTablesYaml(
  rawYamlText: string,
  connId: string,
  newEnabledTables: string[]
): { proposedYaml: string } {
  // Flow mappings cannot host a block `enabled_tables` list. Convert first so
  // the line-level patch never emits illegal YAML.
  const yamlText = ktxYamlWithBlockConnections(rawYamlText);
  const doc = parseDocument(yamlText, { keepSourceTokens: true });
  const connections = doc.get("connections", true) as
    | { get?: (key: string, keepScalar?: boolean) => unknown }
    | undefined;
  if (!connections || typeof connections.get !== "function") {
    throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${connId}' not found in ktx.yaml`);
  }
  const connNode = connections.get(connId, true);
  if (!connNode) {
    throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${connId}' not found in ktx.yaml`);
  }

  const lines = yamlText.split("\n");
  patchConnectionEnabledTablesLines(lines, connId, newEnabledTables);
  return assertProposedKtxYaml(lines.join("\n"));
}

// ---------------------------------------------------------------------------
// REQ-0173 T07（SC-07）— 批量合并补丁的解析计数缝（专项测试证据用；生产路径不得改写）。
// ---------------------------------------------------------------------------

const ktxYamlBatchParseCounters = {
  /** `patchKtxYamlBatch` 对合并 CST 的解析次数（含 Schema 移除时每批一次，否则零次）。 */
  batchDocParses: 0,
  /** `patchKtxYamlBatch` 对最终提议文本的校验解析次数（每批一次，T07 允许的终验）。 */
  batchValidationParses: 0
};

export function ktxYamlPatchParseCountsForTests(): Readonly<typeof ktxYamlBatchParseCounters> {
  return { ...ktxYamlBatchParseCounters };
}

export function resetKtxYamlPatchParseCountsForTests(): void {
  ktxYamlBatchParseCounters.batchDocParses = 0;
  ktxYamlBatchParseCounters.batchValidationParses = 0;
}

/** `patchKtxYamlBatch` 的输入：先全部启用表整表替换，再全部 Schema 移除。 */
export interface KtxYamlBatchPatch {
  enabledTables?: ReadonlyArray<{ connId: string; enabledTables: string[] }>;
  removeSchemas?: ReadonlyArray<{ connId: string; schema: string }>;
}

export interface KtxYamlBatchPatchResult {
  proposedYaml: string;
  /** 每个 Schema 移除目标实际裁掉的启用条目（与 `patchRemoveSchemaYaml` 同口径，原序）。 */
  removedEnabledTables: Array<{ connId: string; schema: string; removedEnabledTables: string[] }>;
}

/**
 * **整批一次合并补丁**（REQ-0173 T07 / SC-07）：整份 `ktx.yaml` 在每批内
 *
 * - 只块化一次、启用表行级补丁全程零解析；
 * - 有 Schema 移除时只在同一棵 CST 上解析一次并顺序生效；
 * - 最后对提议文本做**一次**最终校验解析（T07 允许的终验）。
 *
 * 不再随目标数重解析。生效顺序与既有组合同序：先全部 `enabled_tables` 整表替换，
 * 再逐一按 `removeSchema` 裁剪；顺序、注释与未知字段沿用行级／CST 既有口径。
 */
export function patchKtxYamlBatch(rawYamlText: string, batch: KtxYamlBatchPatch): KtxYamlBatchPatchResult {
  const yamlText = ktxYamlWithBlockConnections(rawYamlText);
  const lines = yamlText.split("\n");
  for (const entry of batch.enabledTables ?? []) {
    patchConnectionEnabledTablesLines(lines, entry.connId, entry.enabledTables);
  }
  let proposedYaml = lines.join("\n");
  const removedEnabledTables: KtxYamlBatchPatchResult["removedEnabledTables"] = [];
  const removals = batch.removeSchemas ?? [];
  if (removals.length > 0) {
    ktxYamlBatchParseCounters.batchDocParses += 1;
    const doc = parseDocument(proposedYaml, { keepSourceTokens: true });
    if (doc.errors.length > 0) {
      throw enabledTableError(
        "CONNECTION_NOT_FOUND",
        `Failed to parse ktx.yaml: ${doc.errors[0]?.message ?? "unknown error"}`
      );
    }
    const connections = doc.get("connections", true) as
      | { get?: (key: string, keepScalar?: boolean) => unknown }
      | undefined;
    if (!connections || typeof connections.get !== "function") {
      throw enabledTableError(
        "CONNECTION_NOT_FOUND",
        `Connection '${removals[0]!.connId}' not found in ktx.yaml`
      );
    }
    for (const removal of removals) {
      const conn = connections.get(removal.connId, true) as
        | { get?: (key: string, keepScalar?: boolean) => unknown }
        | undefined;
      if (!conn || typeof conn.get !== "function") {
        throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${removal.connId}' not found in ktx.yaml`);
      }
      removedEnabledTables.push({
        connId: removal.connId,
        schema: removal.schema,
        removedEnabledTables: removeSchemaFromConnectionNode(conn, removal.schema)
      });
    }
    proposedYaml = doc.toString();
  }
  // 唯一一次最终校验解析——REQ-0173 T07 允许的终验。
  ktxYamlBatchParseCounters.batchValidationParses += 1;
  assertValidKtxYaml(proposedYaml);
  return { proposedYaml, removedEnabledTables };
}

/**
 * **多连接一次合并补丁**（Spec §4.5 规则 2）。
 *
 * 与逐连接串联同一行级核心，最终只产出一份 yaml 文本——调用方对 `ktx.yaml` **只写一次**；
 * 内部走 {@link patchKtxYamlBatch}（REQ-0173 T07：整批一次 CST 解析 + 一次终验）。
 */
export function patchConnectionsEnabledTablesYaml(
  rawYamlText: string,
  entries: ReadonlyArray<{ connId: string; enabledTables: string[] }>
): { proposedYaml: string } {
  return { proposedYaml: patchKtxYamlBatch(rawYamlText, { enabledTables: entries }).proposedYaml };
}

/** Schema 移除的 CST 裁剪核心：从连接节点摘除 `schemas` 项与 `<schema>.` 前缀启用项。 */
function removeSchemaFromConnectionNode(
  conn: { get?: (key: string, keepScalar?: boolean) => unknown },
  schema: string
): string[] {
  const prefix = `${schema}.`;
  const removedEnabledTables: string[] = [];

  const schemasNode = conn.get?.("schemas", true) as { items?: unknown[] } | undefined;
  if (schemasNode && Array.isArray(schemasNode.items)) {
    for (let i = schemasNode.items.length - 1; i >= 0; i -= 1) {
      const item = schemasNode.items[i] as { value?: unknown } | string | undefined;
      const value = typeof item === "string" ? item : (item?.value as unknown);
      if (value === schema) schemasNode.items.splice(i, 1);
    }
  }

  const enabledNode = conn.get?.("enabled_tables", true) as { items?: unknown[] } | undefined;
  // REQ-0191 D5 (方案 A) / REQ-0115 D4 (分支 B) — SQLite & DuckDB store bare
  // table names, so removing the `main` schema must clear the whole bare-name
  // list, not `main.`-prefixed entries that never exist.
  const driverValue = conn.get?.("driver");
  const normalizedDriver = String(
    typeof driverValue === "string" ? driverValue : ((driverValue as { value?: unknown })?.value as unknown) ?? ""
  ).toLowerCase();
  const usesBareTableNames = normalizedDriver === "sqlite" || normalizedDriver === "duckdb";
  if (enabledNode && Array.isArray(enabledNode.items)) {
    if (usesBareTableNames && schema === "main") {
      const removed: string[] = [];
      for (const item of enabledNode.items) {
        const value = typeof item === "string" ? item : ((item as { value?: unknown })?.value as unknown);
        if (typeof value === "string") removed.push(value);
      }
      enabledNode.items = [];
      return removed;
    }
    for (let i = enabledNode.items.length - 1; i >= 0; i -= 1) {
      const item = enabledNode.items[i] as { value?: unknown } | string | undefined;
      const value = typeof item === "string" ? item : (item?.value as unknown);
      if (typeof value === "string" && value.startsWith(prefix)) {
        removedEnabledTables.unshift(value);
        enabledNode.items.splice(i, 1);
      }
    }
  }
  return removedEnabledTables;
}

/**
 * Schema 移除的 **ktx.yaml-only** 补丁：只改 `ktx.yaml` 里的 `schemas` 与 `enabled_tables`，
 * **不删除任何语义文件**（控制面首期不提供语义内容删除）。
 */
export function patchRemoveSchemaYaml(
  rawYamlText: string,
  connId: string,
  schema: string
): { proposedYaml: string; removedEnabledTables: string[] } {
  const yamlText = ktxYamlWithBlockConnections(rawYamlText);
  const doc = parseDocument(yamlText, { keepSourceTokens: true });
  if (doc.errors.length > 0) {
    throw enabledTableError(
      "CONNECTION_NOT_FOUND",
      `Failed to parse ktx.yaml: ${doc.errors[0]?.message ?? "unknown error"}`
    );
  }
  const connections = doc.get("connections", true) as
    | { get?: (key: string, keepScalar?: boolean) => unknown }
    | undefined;
  if (!connections || typeof connections.get !== "function") {
    throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${connId}' not found in ktx.yaml`);
  }
  const conn = connections.get(connId, true) as
    | { get?: (key: string, keepScalar?: boolean) => unknown; set?: (key: string, value: unknown) => void }
    | undefined;
  if (!conn || typeof conn.get !== "function") {
    throw enabledTableError("CONNECTION_NOT_FOUND", `Connection '${connId}' not found in ktx.yaml`);
  }

  const removedEnabledTables = removeSchemaFromConnectionNode(conn, schema);
  return { proposedYaml: doc.toString(), removedEnabledTables };
}

/**
 * 同源校验：新增的表必须在已扫描的语义层 Manifest 里；既有但已失效的表只告警。
 */
export type EnabledTableWarning = {
  code: "ENABLED_TABLE_NOT_SCANNED";
  table: string;
  message: string;
};

export function validateEnabledTables(
  enabledTables: unknown,
  scanned: Set<string>,
  previouslyEnabled: Set<string>,
  driver?: string
): { tables: string[]; warnings: EnabledTableWarning[] } {
  if (!Array.isArray(enabledTables)) {
    throw enabledTableError("INVALID_ENABLED_TABLE", "enabledTables must be an array");
  }
  const seen = new Set<string>();
  const valid: string[] = [];
  const warnings: EnabledTableWarning[] = [];
  // REQ-0191 D5 (方案 A) / REQ-0115 D4 (分支 B) — SQLite & DuckDB enabled_tables
  // hold bare table names (single safe identifier); every other driver keeps `schema.table`.
  const normalizedDriver = (driver ?? "").toLowerCase();
  const usesBareTableNames = normalizedDriver === "sqlite" || normalizedDriver === "duckdb";
  const BARE_TABLE_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
  for (const item of enabledTables) {
    if (typeof item !== "string") {
      throw enabledTableError("INVALID_ENABLED_TABLE", "enabled table must be a string");
    }
    const table = item.trim();
    const structurallyValid = usesBareTableNames
      ? BARE_TABLE_RE.test(table)
      : Boolean(table) && !/[\\/\u0000-\u001F]/.test(table) && !table.includes("..") && ENABLED_TABLE_NAME_RE.test(table);
    if (!structurallyValid) {
      throw enabledTableError("INVALID_ENABLED_TABLE", `Invalid enabled table '${item}'`);
    }
    if (seen.has(table)) {
      throw enabledTableError("DUPLICATE_ENABLED_TABLE", `Duplicate enabled table '${table}'`);
    }
    if (!scanned.has(table) && !previouslyEnabled.has(table)) {
      throw enabledTableError("TABLE_NOT_SCANNED", `Table '${table}' is not present in scanned semantic-layer schema`);
    }
    if (!scanned.has(table)) {
      warnings.push({
        code: "ENABLED_TABLE_NOT_SCANNED",
        table,
        message: `Table '${table}' is enabled but not present in scanned semantic-layer schema`
      });
    }
    seen.add(table);
    valid.push(table);
  }
  return { tables: valid, warnings };
}

export type ScannedTableCatalog = {
  entries: TableIdentityEntry[];
  /** 逻辑名，`schemaFile.sourceKey`，已排序。 */
  logicalNames: string[];
  /** 逻辑名 → Manifest `table:` 的精确物理名。缺 `table:` 时等于逻辑名。 */
  physicalNames: Record<string, string>;
  physicalTables: Set<string>;
};

// ---------------------------------------------------------------------------
// REQ-0158 — `GET /api/connections/:connId/tables` 读入口短缓存。
//
// 硬冻结（Spec「范围」1–4）：缓存仅服务该读入口（`scannedTableCatalogCached`）；
// `scannedTableCatalog` 默认直扫磁盘不经缓存，写／迁移路径不会脏读短缓存。
// Map 键＝`(projectRoot, connId)`，digest 在条目内（变化时原地覆盖，不拼进键）；
// TTL ≤ 60s；容量上限＋淘汰；禁负缓存；single-flight 以 digest 收尾（在途期间
// Manifest 变更不误合并旧结果）；命中返回隔离副本。
// ---------------------------------------------------------------------------

/** 供单测注入时钟／收紧上限；生产路径不得改写。 */
export const catalogCacheInternals = {
  ttlMs: 60_000,
  maxEntries: 64,
  now: (): number => Date.now()
};

const catalogCache = new Map<string, { digest: string; body: ScannedTableCatalog; expiresAt: number }>();
const catalogInflight = new Map<string, Promise<ScannedTableCatalog>>();

export function resetCatalogCacheForTests(): void {
  catalogCache.clear();
  catalogInflight.clear();
  catalogCacheInternals.ttlMs = 60_000;
  catalogCacheInternals.maxEntries = 64;
  catalogCacheInternals.now = (): number => Date.now();
  scanCatalogImpl = scanCatalogFromDisk;
}

export function catalogCacheSizeForTests(): number {
  return catalogCache.size;
}

export function catalogInflightSizeForTests(): number {
  return catalogInflight.size;
}

/** C2：GET 路由结构化日志载荷；UAT 抓容器日志打假 cacheHit／coalesced／scanMs。 */
export type CatalogCacheTelemetry = { cacheHit: boolean; coalesced: boolean; scanMs: number };

/** `_schema` 目录 digest：Manifest（.yaml）文件名＋`metaSignature`（含 ino、ctime，mtime 可被拨回）。 */
async function schemaDirDigest(projectRoot: string, connId: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  const schemaDir = path.join((await resolveContentPaths(projectRoot)).semanticLayer, connId, "_schema");
  const files = await readdir(schemaDir, { withFileTypes: true }).catch(() => []);
  const yamlFiles = [...files]
    .filter((file) => file.isFile() && file.name.endsWith(".yaml"))
    .sort((a, b) => a.name.localeCompare(b.name));
  const stats = await Promise.all(
    yamlFiles.map((file) => stat(path.join(schemaDir, file.name)).catch(() => null))
  );
  const hash = createHash("sha1");
  yamlFiles.forEach((file, index) => {
    const info = stats[index];
    hash.update(`${file.name}:${info ? metaSignature(info) : "missing"}\n`);
  });
  return hash.digest("hex");
}

const LOCALE_COLLATOR = new Intl.Collator();
const yieldEnabledTablesScan = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function scanCatalogFromDisk(projectRoot: string, connId: string): Promise<ScannedTableCatalog> {
  // 按传入的 projectRoot 解析语义层目录——控制面可能在临时项目根上跑，
  // 不得落到全局解析结果上。
  const schemaDir = path.join((await resolveContentPaths(projectRoot)).semanticLayer, connId, "_schema");
  const files = await readdir(schemaDir, { withFileTypes: true }).catch(() => []);
  const entries: TableIdentityEntry[] = [];
  const physicalNames: Record<string, string> = {};
  const physicalTables = new Set<string>();
  const shouldYield = process.env.VITEST !== "true";
  let processed = 0;
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith(".yaml")) continue;
    const schemaName = file.name.replace(/\.yaml$/, "");
    const absPath = path.join(schemaDir, file.name);
    let parsed: unknown;
    try {
      parsed = await readCatalogYaml(absPath, { json: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") continue;
      const text = await readFile(absPath, "utf8").catch(() => "");
      parsed = parseDocument(text).toJSON();
    }
    const doc = parsed as
      | { tables?: Record<string, { table?: string }> }
      | null;
    const rawTables = doc && typeof doc === "object" && doc.tables && typeof doc.tables === "object"
      ? doc.tables
      : {};
    for (const [sourceName, value] of Object.entries(rawTables)) {
      if (shouldYield && processed > 0 && processed % 1000 === 0) {
        await yieldEnabledTablesScan();
      }
      processed += 1;
      const tableDef = value && typeof value === "object" ? value : {};
      const logicalName = `${schemaName}.${sourceName}`;
      const physical = typeof tableDef.table === "string" && tableDef.table.trim()
        ? tableDef.table.trim()
        : logicalName;
      entries.push({ logicalName, physicalName: physical });
      physicalNames[logicalName] = physical;
      physicalTables.add(physical);
    }
  }
  const logicalNames = entries.map((entry) => entry.logicalName).sort((a, b) => LOCALE_COLLATOR.compare(a, b));
  return { entries, logicalNames, physicalNames, physicalTables };
}

/** 供单测注入失败／计数 loader；生产路径不得改写。 */
let scanCatalogImpl: (projectRoot: string, connId: string) => Promise<ScannedTableCatalog> = scanCatalogFromDisk;
export function setCatalogScanImplForTests(
  impl: (projectRoot: string, connId: string) => Promise<ScannedTableCatalog>
): void {
  scanCatalogImpl = impl;
}

/** 写入前清扫过期＋超限淘汰最旧（Map 插入序）。同键先删再写，刷新插入序避免热键被先淘汰。 */
function catalogCacheSet(key: string, entry: { digest: string; body: ScannedTableCatalog; expiresAt: number }): void {
  const { now, maxEntries } = catalogCacheInternals;
  for (const [existingKey, existing] of catalogCache) {
    if (existing.expiresAt <= now()) catalogCache.delete(existingKey);
  }
  catalogCache.delete(key);
  catalogCache.set(key, entry);
  while (catalogCache.size > maxEntries) {
    const oldest = catalogCache.keys().next().value;
    if (oldest === undefined) break;
    catalogCache.delete(oldest);
  }
}

/** 扫描该连接的 Schema Manifest，同时保留逻辑名与物理名。默认直扫磁盘，不经缓存（写／迁移路径安全）。 */
export async function scannedTableCatalog(projectRoot: string, connId: string): Promise<ScannedTableCatalog> {
  return scanCatalogImpl(projectRoot, connId);
}

/**
 * 读入口缓存（仅 `GET /api/connections/:connId/tables` 调用）。
 * 先算 digest → 先查缓存命中 → 再按 `(projectRoot, connId, digest)` 单飞：
 * 在途期间 Manifest 变更（digest 变化）的并发请求不会误合并旧结果。
 */
export async function scannedTableCatalogCached(
  projectRoot: string,
  connId: string,
  opts?: { telemetry?: (info: CatalogCacheTelemetry) => void }
): Promise<ScannedTableCatalog> {
  const startedAt = catalogCacheInternals.now();
  const digest = await schemaDirDigest(projectRoot, connId);
  const cacheKey = `${projectRoot}\u0000${connId}`;
  const entry = catalogCache.get(cacheKey);
  if (entry && entry.digest === digest && entry.expiresAt > catalogCacheInternals.now()) {
    opts?.telemetry?.({ cacheHit: true, coalesced: false, scanMs: 0 });
    return structuredClone(entry.body);
  }
  const inflightKey = `${cacheKey}\u0000${digest}`;
  const inflight = catalogInflight.get(inflightKey);
  if (inflight) {
    opts?.telemetry?.({ cacheHit: false, coalesced: true, scanMs: catalogCacheInternals.now() - startedAt });
    return structuredClone(await inflight);
  }
  const scanStartedAt = catalogCacheInternals.now();
  const op = (async (): Promise<ScannedTableCatalog> => {
    // 扫盘／解析异常不写缓存（禁负缓存）；失败向上抛。
    const body = await scanCatalogImpl(projectRoot, connId);
    catalogCacheSet(cacheKey, {
      digest,
      body,
      expiresAt: catalogCacheInternals.now() + catalogCacheInternals.ttlMs
    });
    return body;
  })();
  catalogInflight.set(inflightKey, op);
  try {
    // 命中与首读一律返回隔离副本，禁止调用方改到共享对象。
    const body = structuredClone(await op);
    opts?.telemetry?.({
      cacheHit: false,
      coalesced: false,
      scanMs: catalogCacheInternals.now() - scanStartedAt
    });
    return body;
  } finally {
    catalogInflight.delete(inflightKey);
  }
}

/** 扫描该连接已扫描到的物理表。 */
export async function scannedPhysicalTables(projectRoot: string, connId: string): Promise<Set<string>> {
  return (await scannedTableCatalog(projectRoot, connId)).physicalTables;
}

export type EnabledTablesMigrationChange = {
  connectionId: string;
  before: string[];
  after: string[];
  rewritten: EnabledTableRewrite[];
  droppedDuplicates: string[];
  unmapped: string[];
  ambiguous: string[];
};

function sameEnabledList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

/** 按 Manifest 规划 `enabled_tables` 归一化。不写盘。映射不到的项保留。 */
export async function planEnabledTablesMigration(projectRoot: string): Promise<EnabledTablesMigrationChange[]> {
  const project = await readProject(projectRoot);
  const changes: EnabledTablesMigrationChange[] = [];
  for (const conn of project.connections) {
    // 写盘前校验默认直扫磁盘、不经读入口短缓存（REQ-0158 硬冻结），不得脏读。
    const catalog = await scannedTableCatalog(projectRoot, conn.id);
    const normalized = normalizeEnabledTableNames(
      conn.enabledTables,
      catalog.entries,
      isSqlServerDriver(conn.driver)
    );
    const after = Array.isArray(normalized.tables)
      ? normalized.tables.filter((item): item is string => typeof item === "string")
      : [...conn.enabledTables];
    changes.push({
      connectionId: conn.id,
      before: [...conn.enabledTables],
      after,
      rewritten: normalized.rewritten,
      droppedDuplicates: normalized.droppedDuplicates,
      unmapped: normalized.unmapped,
      ambiguous: normalized.ambiguous
    });
  }
  return changes;
}

/**
 * 把规划结果写回 `ktx.yaml`。写入前在同目录复制一份备份。
 * 没有变化时不写、也不做备份。重复执行不再改文件。
 */
export async function applyEnabledTablesMigration(projectRoot: string): Promise<{
  backupPath: string | null;
  changes: EnabledTablesMigrationChange[];
  written: boolean;
}> {
  const changes = await planEnabledTablesMigration(projectRoot);
  const dirty = changes.filter((change) => !sameEnabledList(change.before, change.after));
  if (dirty.length === 0) return { backupPath: null, changes, written: false };
  const yamlPath = path.join(projectRoot, "ktx.yaml");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(projectRoot, `ktx.yaml.bak-enabled-tables-${stamp}`);
  await copyFile(yamlPath, backupPath);
  const original = await readFile(yamlPath, "utf8");
  const proposed = patchConnectionsEnabledTablesYaml(
    original,
    dirty.map((change) => ({ connId: change.connectionId, enabledTables: change.after }))
  ).proposedYaml;
  await writeFile(yamlPath, proposed);
  return { backupPath, changes, written: true };
}
