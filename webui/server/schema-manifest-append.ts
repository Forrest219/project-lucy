/**
 * P1-90／REQ-030-111 — Schema Manifest 按表追加（create-only）。
 *
 * 客户现场缺口：import 为 update-only（表键已存在才允许），向既有 Schema 新增一张表
 * 无 API 通道。本模块提供按表合并追加：在既有 Manifest 文档上仅 `setIn` 新增节点，
 * 其余表节点逐字节不动；兼容 1/2/3 段物理表名（末尾段与路径表名大小写不敏感一致）；
 * 派生列（`expr`／`role`）与节点白名单外键显式拒绝；同连接存在同名 standalone 文件时
 * 输出 `EXISTING_STANDALONE_SHADOW` 非阻断告警。响应信封对齐 P1-89 D8。
 */

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseDocument } from "yaml";
import { previewDiff } from "./diff";
import { loadContentPaths } from "./paths";
import { withKtxYamlWriteLock } from "./ktx-yaml-write-lock";
import { withPublishCoordinator } from "./publish-coordinator.js";
import { openPromotingContentRelease, closeContentBatch, failContentBatch } from "./semantic-assets.js";
import { readOrCreateSemanticInstanceId } from "./semantic-release-snapshots.js";
import { createRecoveryJournal, markRecoveryJournalFilesSaved } from "./semantic-recovery-journal.js";
import { expandDisplayWrite, withDisplayWriteBarrier } from "./display-generation";
import { auditedWriteFile } from "./admin/config-audit-write.js";
import { auditActorFields, type TrustedActor } from "./security/request-actor.js";
import {
  assertSafeSegment,
  readYamlRecordIfPresent,
  readYamlDocument,
  resolveSchemaManifestPath,
  scopesForSourceFiles,
  serialize,
  valueAsRecord,
  SourceNotFoundError,
  SchemaManifestNotFoundError,
  AmbiguousSchemaError,
  YamlParseError,
  TABLE_KEYS
} from "./semantic-layer";
import { runSourceWriteGates, type TableIdentityWarning } from "./semantic-table-name";
import { normalizeSourceRef } from "./source-name-registry";

/** P1-89 D8 — 非阻断告警统一 `warnings: [{ code, ... }]` 形态。 */
export type SchemaAppendWarning = {
  code: string;
  file?: string;
  hint: string;
  /** REQ-0246 — 语义门禁告警（如 SQLSERVER_AMBIGUOUS_TWO_PART）的人类可读说明。 */
  message?: string;
};

function tableIdentityWarningToAppendWarning(warning: TableIdentityWarning): SchemaAppendWarning {
  return { code: warning.code, hint: warning.hint, message: warning.message };
}

export class TableAlreadyExistsError extends Error {
  code = "TABLE_ALREADY_EXISTS";
  statusCode = 409;
  data: { nextSteps: string[] };

  constructor(message: string, nextSteps: string[]) {
    super(message);
    this.name = "TableAlreadyExistsError";
    this.data = { nextSteps };
  }
}

/**
 * 跨 Schema 短表名冲突（REQ-0264 F-05 / SC-09）——写前拒绝，禁止自动消歧。
 *
 * 同连接下多个 `_schema/<schema>.yaml` 若声明同一短表名（大小写不敏感），
 * SourceMap 编译会以 `duplicate_source_name` 失败并污染全实例策略；因此必须在
 * 预演与锁内重演阶段（任何写盘之前）以既有 `source_ambiguous` 语义拒绝。
 */
export class SourceAmbiguousError extends Error {
  code = "source_ambiguous";
  statusCode = 409;
  data: { conflicting_schemas: string[]; nextSteps: string[] };

  constructor(table: string, conflictingSchemas: string[]) {
    super(
      `短表名 ${table} 已由同连接其他 Schema 定义：${conflictingSchemas.join("、")}（source_ambiguous）；` +
        "不自动消歧，请改用同连接内唯一的短表名，或对既有表走 import"
    );
    this.name = "SourceAmbiguousError";
    this.data = {
      conflicting_schemas: [...conflictingSchemas],
      nextSteps: [
        "为新增表选择在同连接内唯一的短表名（不自动消歧）；既有表更新请走 POST /api/sources/<conn>/<schema>/<table>/import"
      ]
    };
  }
}

/** 节点内容校验失败（白名单外键 / TABLE_NAME_MISMATCH / OVERLAY_ONLY_KEY），统一 422。 */
export class SchemaAppendValidationError extends Error {
  code: string;
  statusCode = 422;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SchemaAppendValidationError";
    this.code = code;
  }
}

export type SchemaAppendPlan = {
  relPath: string;
  /** 归一化后的 schema 名（取磁盘 Manifest 文件名的实际大小写）。 */
  schemaName: string;
  node: Record<string, unknown>;
  proposedYaml: string;
  diff: string;
  warnings: SchemaAppendWarning[];
  /** 写入前 Manifest 文件内容的 sha256（before-image CAS 用）。 */
  beforeDigest: string;
};

export type SchemaAppendAuditMode = "caller_owned" | "self_audit";

/** 抽取单表节点：支持单表 YAML 片段或含 `tables.<table>` 的片段。 */
function extractTableNode(yaml: string, table: string): Record<string, unknown> {
  const doc = parseDocument(yaml, { prettyErrors: true });
  if (doc.errors.length > 0) {
    throw new YamlParseError(`Failed to parse appended YAML: ${doc.errors[0].message}`);
  }
  const root = valueAsRecord(doc.toJSON());
  if (root.tables && typeof root.tables === "object" && !Array.isArray(root.tables)) {
    const value = valueAsRecord(root.tables)[table];
    if (!value) {
      throw new SourceNotFoundError(`Appended YAML does not contain table ${table}`);
    }
    return valueAsRecord(value);
  }
  if (Object.keys(root).length === 0) {
    throw new SourceNotFoundError(`Appended YAML does not contain table ${table}`);
  }
  return root;
}

/** 反向 standalone shadow 检测（只读，不阻断）：同名文件含 `table:`/`sql:` 即 standalone。 */
export async function detectExistingStandaloneShadow(conn: string, table: string): Promise<SchemaAppendWarning[]> {
  assertSafeSegment(table, "table");
  const relPath = path.posix.join("semantic-layer", conn, `${table}.yaml`);
  let text: string;
  try {
    const paths = await loadContentPaths();
    text = await readFile(path.join(paths.semanticLayer, conn, `${table}.yaml`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    // 同名文件不是合法 YAML：不动它，也不基于猜测告警。
    return [];
  }
  const root = valueAsRecord(doc.toJSON());
  if ("table" in root || "sql" in root) {
    return [
      {
        code: "EXISTING_STANDALONE_SHADOW",
        file: relPath,
        hint: "同连接存在同名 standalone 文件，将遮蔽刚追加的 Manifest 定义；可经 DELETE /api/semantic-assets/overlay/<conn>/<table> 清理"
      }
    ];
  }
  return [];
}

/**
 * REQ-0264 F-05 — 同连接其他 `_schema/*.yaml` 短表名冲突预检（大小写不敏感）。
 *
 * 与 SourceMap 编译的 `duplicate_source_name` 判定同口径（按 Manifest 表键
 * `normalizeSourceRef`）；命中任一其他 Schema 即返回冲突 Schema 名（文件 stem）。
 * 解析失败的无关 Manifest 不视为冲突（与 SourceMap 容错一致）；IO 错误 fail-closed。
 */
async function findConflictingShortNameSchemas(
  projectRoot: string,
  conn: string,
  targetRelPath: string,
  table: string
): Promise<string[]> {
  const paths = await loadContentPaths();
  const schemaDir = path.join(paths.semanticLayer, conn, "_schema");
  let entries: Array<{ isFile: () => boolean; name: string }>;
  try {
    entries = await readdir(schemaDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const needle = normalizeSourceRef(table);
  if (!needle) return [];
  const targetBasename = path.posix.basename(targetRelPath).toLowerCase();
  const conflicts = new Set<string>();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/\.ya?ml$/i.test(entry.name)) continue;
    if (entry.name.toLowerCase() === targetBasename) continue;
    const relPath = path.posix.join("semantic-layer", conn, "_schema", entry.name);
    let doc;
    try {
      ({ doc } = await readYamlDocument(projectRoot, relPath));
    } catch (error) {
      if (error instanceof YamlParseError) continue;
      throw error;
    }
    const tables = valueAsRecord(valueAsRecord(doc.toJSON()).tables);
    const hit = Object.keys(tables).some((key) => normalizeSourceRef(key) === needle);
    if (hit) {
      conflicts.add(entry.name.replace(/\.ya?ml$/i, ""));
    }
  }
  return [...conflicts].sort((a, b) => a.localeCompare(b));
}

export async function planSchemaManifestAppend(
  projectRoot: string,
  conn: string,
  schema: string,
  table: string,
  yaml: string
): Promise<SchemaAppendPlan> {
  assertSafeSegment(conn, "connection");
  assertSafeSegment(schema, "schema");
  assertSafeSegment(table, "table");
  const relPath = await resolveSchemaManifestPath(projectRoot, conn, schema);

  const node = extractTableNode(yaml, table);
  if (Object.keys(node).length === 0) {
    throw new SchemaAppendValidationError(
      "SCHEMA_APPEND_UNKNOWN_KEY",
      `导入片段中的表节点 ${table} 为空（可能是标量或 null），不能追加空表节点`
    );
  }

  // 节点键白名单（与 import / KTX Manifest 列模型一致，防派生列被静默丢弃）。
  const unknownKeys = Object.keys(node).filter((key) => !TABLE_KEYS.has(key));
  if (unknownKeys.length > 0) {
    throw new SchemaAppendValidationError(
      "SCHEMA_APPEND_UNKNOWN_KEY",
      `表节点含不支持的字段：${unknownKeys.join("、")}；允许键：${[...TABLE_KEYS].join("、")}`
    );
  }

  // 1/2/3 段物理表名：仅校验末尾物理表名段与路径 table 大小写不敏感一致（OQ-3）。
  if (typeof node.table === "string" && node.table.trim()) {
    const lastSegment = node.table.trim().split(".").pop() ?? "";
    if (lastSegment.toLowerCase() !== table.toLowerCase()) {
      throw new SchemaAppendValidationError(
        "TABLE_NAME_MISMATCH",
        `物理表名末尾段与路径 table 不一致：${node.table} vs ${table}`
      );
    }
  }

  // 派生列 / role 属 overlay 职责，写入 Manifest 会被运行时静默丢弃（F6）。
  const columns = Array.isArray(node.columns) ? node.columns : [];
  for (const column of columns) {
    const record = valueAsRecord(column);
    if ("expr" in record || "role" in record) {
      throw new SchemaAppendValidationError(
        "OVERLAY_ONLY_KEY",
        "派生列（expr）／role 属 overlay 职责，写入 Manifest 会被静默丢弃；请落 per-table overlay"
      );
    }
  }

  const { doc, text } = await readYamlDocument(projectRoot, relPath);
  const existingTables = valueAsRecord(doc.toJSON()).tables;
  if (valueAsRecord(existingTables)[table]) {
    throw new TableAlreadyExistsError(
      `表已存在于 Schema Manifest：${conn}/${schema}/${table}；更新既有表请走 import`,
      [`POST /api/sources/${conn}/${schema}/${table}/import`]
    );
  }

  // REQ-0264 F-05 / SC-09 — 跨 Schema 短表名冲突写前拒绝（零磁盘写入）。
  const conflictingSchemas = await findConflictingShortNameSchemas(projectRoot, conn, relPath, table);
  if (conflictingSchemas.length > 0) {
    throw new SourceAmbiguousError(table, conflictingSchemas);
  }

  // REQ-0246 D1/D4 — 发布前门禁（SQL Server 物理名段数 + StarRocks 反引号）。
  // 追加属新建表，overlay 通常不存在；仍读取以覆盖同源脏 overlay 的重发场景。
  const identityWarnings = (
    await runSourceWriteGates({
      projectRoot,
      connectionId: conn,
      sourceName: table,
      manifestTable: node,
      overlay: await readYamlRecordIfPresent(
        projectRoot,
        path.posix.join("semantic-layer", conn, `${table}.yaml`)
      )
    })
  ).warnings;

  const warnings = [
    ...(await detectExistingStandaloneShadow(conn, table)),
    ...identityWarnings.map(tableIdentityWarningToAppendWarning)
  ];

  doc.setIn(["tables", table], doc.createNode(node));
  const proposedYaml = serialize(doc);
  const diff = previewDiff(text, proposedYaml, relPath);
  const schemaName = path.posix.basename(relPath, ".yaml");
  const beforeDigest = createHash("sha256").update(text, "utf8").digest("hex");
  return { relPath, schemaName, node, proposedYaml, diff, warnings, beforeDigest };
}

/**
 * 无锁内层正式写（REQ-0264 拆分，避免 `withKtxYamlWriteLock` 非重入自死锁）。
 *
 * 调用方必须**已持有**最外层工作锁（MCP 由 `withOpsWriteLocks` 一次性持锁；REST 由
 * {@link writeSchemaManifestAppend} 的 `withKtxYamlWriteLock` 包装）。本函数只负责既有
 * 管线：展示写屏障 → 发布窗口 → release ＋ recovery journal → 写盘 → closeContentBatch。
 *
 * `auditMode`：
 * - `"self_audit"`（REST 缺省）：沿用 `auditedWriteFile` / 终态来源 `schema_manifest_append_api`；
 * - `"caller_owned"`（MCP）：不写任何 `config_change_log` 行（由 `ops-audit.ts` 单一归口），
 *   仅落盘文件与 release/journal。
 *
 * 追加属 Manifest 新增表操作，不创建既有表编辑的 TableYamlVersionSnapshot。
 */
export async function writeSchemaManifestAppendLocked(
  projectRoot: string,
  conn: string,
  schema: string,
  table: string,
  plan: SchemaAppendPlan,
  actor?: TrustedActor,
  options: { auditMode?: SchemaAppendAuditMode } = {}
): Promise<void> {
  const auditMode = options.auditMode ?? "self_audit";
  const { relPath, proposedYaml, diff } = plan;
  await withDisplayWriteBarrier(["D"], async (token) => {
    expandDisplayWrite(token, await scopesForSourceFiles(projectRoot, [{ filePath: relPath }]));
    await withPublishCoordinator(
      "semantic_table_append",
      async () => {
        // REQ-0246 — 发布互斥临界区内二次执行同一门禁（先于 promoting/journal）。
        await runSourceWriteGates({
          projectRoot,
          connectionId: conn,
          sourceName: table,
          manifestTable: plan.node,
          overlay: await readYamlRecordIfPresent(
            projectRoot,
            path.posix.join("semantic-layer", conn, `${table}.yaml`)
          )
        });
        const opened = await openPromotingContentRelease({
          projectRoot,
          actor: actor?.actorId ?? "local-admin",
          targets: [
            {
              targetPath: relPath,
              expectedNewDigest: createHash("sha256").update(proposedYaml, "utf8").digest("hex"),
              assetKind: "manifest",
              identity: { connectionId: conn, schema, table }
            }
          ]
        });
        const journal = await createRecoveryJournal(projectRoot, {
          releaseId: opened.releaseId,
          operationId: opened.releaseId,
          actor: actor?.actorId ?? "local-admin",
          instanceId: await readOrCreateSemanticInstanceId(projectRoot),
          targets: [
            {
              targetPath: relPath,
              identity: { connectionId: conn, schema, table },
              newContent: proposedYaml
            }
          ]
        });
        try {
          await auditedWriteFile(projectRoot, relPath, proposedYaml, {
            enabled: auditMode === "self_audit",
            changeType: "semantic_table_append",
            assetKind: "semantic",
            ...auditActorFields(actor),
            source: "schema_manifest_append_api",
            targetId: `${conn}:${schema}:${table}`,
            diff,
            operation: "append"
          });
          await markRecoveryJournalFilesSaved(projectRoot, journal.journalId);
          await closeContentBatch(projectRoot, {
            releaseId: opened.releaseId,
            attemptId: opened.attemptId,
            actor: actor?.actorId ?? "local-admin",
            journalId: journal.journalId,
            changeType: "semantic_table_append_terminal",
            source: "schema_manifest_append_api",
            targetId: `${conn}:${schema}:${table}`,
            operation: "append_terminal",
            newSummary: {
              connectionId: conn,
              schema,
              table,
              fileCount: 1,
              warningCodes: plan.warnings.map((warning) => warning.code)
            },
            skipAudit: auditMode === "caller_owned"
          });
        } catch (error) {
          await failContentBatch(projectRoot, {
            releaseId: opened.releaseId,
            journalId: journal.journalId,
            keepLandedWrites: true
          });
          throw error;
        }
      },
      { projectRoot }
    );
  });
}

/**
 * 外层加锁包装（REST `POST /api/schema-manifests/:conn/:schema/tables` 等既有入口）：
 * `withKtxYamlWriteLock → writeSchemaManifestAppendLocked`。缺省 `auditMode: "self_audit"`。
 */
export async function writeSchemaManifestAppend(
  projectRoot: string,
  conn: string,
  schema: string,
  table: string,
  plan: SchemaAppendPlan,
  actor?: TrustedActor,
  options: { auditMode?: SchemaAppendAuditMode } = {}
): Promise<void> {
  await withKtxYamlWriteLock(() =>
    writeSchemaManifestAppendLocked(projectRoot, conn, schema, table, plan, actor, {
      auditMode: options.auditMode ?? "self_audit"
    })
  );
}

export { SchemaManifestNotFoundError, AmbiguousSchemaError };
