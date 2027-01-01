/**
 * L25-16 — `lucy_ops_source_import` 的批量服务（Spec §3.3 / §4.3 / §6.3，S4）。
 *
 * **原子性：组内全成或全败，组间部分成功可重放**。
 *
 * - 组的身份由**实际写集交集**决定（`ops-manifest-groups.ts`）：
 *   Manifest 按连接 + Schema 共享；Overlay 路径**不含 Schema**，故同连接不同 Schema 的
 *   同名表也写同一文件，必须合组。
 * - 同组目标合并为**单次文件写入**（一个 Manifest 只写一次）。
 * - **全局历史索引是共享元数据**：不参与分组，但写入与内容文件串行、撤销按条目隔离。
 * - **版本裁剪延后到组终结之后**（F5-05 / G27）——组内后续成员失败时，被裁剪的旧快照
 *   必须仍然可读。
 * - **restore 走 import 写服务**（R14）：读版本候选 → 预检 → 调 import 写服务落盘，
 *   并透传 `restoredFromVersionId`；不得直接包装只返回草稿的 restore 端点。
 *
 * REQ-0173 T07 / SC-07 — **阶段内已验证输入只取一次**：
 *
 * - 计划、锁内执行、恢复核验是**三个独立边界**，各自从当前磁盘重新取证，
 *   绝不把 preview 阶段的数据带进锁内或恢复阶段。
 * - 同一阶段内，每个**规范路径**（Manifest / Overlay，含缺失与损坏分支）只加载一次、
 *   只解析一次、基线摘要只算一次，由 {@link SourceBatchStageInputs} 按实例（= 阶段）去重。
 *   解析与修改分离：共享基线文档只读，写入一律作用于克隆副本。
 * - 组冲突检测**复用计划循环已算好的导入增量**（不再二次规划），
 *   按「目标 id → 增量」「文件 → 提议目标」两级索引定位到实际成员，整组阻断。
 *
 * REQ-0171 T08 / C6.2 — **后锁权威终判**：
 *
 * - 本适配器声明 {@link OPS_AUTHORITY_EXECUTION_CONTRACT}（显式权威在场时的
 *   opt-in 执行契约）；编排层据此放行携带权威的提交进入执行。
 * - 终判点位于锁内全部预检读取（基线复算、增量解析、冲突复算、前像留存与内容根
 *   解析）完成之后、首个不可逆效果（`safeWriteAtomic`）之前；拒绝时抛
 *   `OpsAuthorityRecheckDeniedError`，编排层按「组未写」收尾（零效果、不走回滚）。
 * - `ctx.recheckAuthorityAfterLock` 不存在（旧路径未携带权威）时保持既有行为不变。
 *
 * REQ-0171 T08 / REQ-0173 T07 — **数据面依赖激活接线**：
 *
 * - `ctx.dataPlane`（数据面运行时 hook）显式在场时：组内**实际改变**的语义内容文件
 *   （写后精确摘要，同宿主同持锁窗口现算）以 `semantic` 依赖经 hook 的**唯一 WAL
 *   写者**提交并等待激活完成（lead 注入实际激活/完成回调）；激活未确认 → 转
 *   `recovery_required`（写已生效，交恢复路径核验）。
 * - hook 在场而 `commitDependency` 缺省 → 锁内任何读取开始**之前** fail closed
 *   （`ops_data_plane_activation_unwired`，前像为空 → 组级撤销零写入）；
 * - hook 缺省（旧路径）→ 不做任何额外动作，既有行为逐字节不变。
 *
 * REQ-0171 T08 / REQ-0173 T07 — **pre-effect 守卫接线**（`runGuardedDependencyChange`
 * 在场）：候选字节在锁内首个写之前预生成并现算精确摘要；后锁权威终判之后、首个
 * 外部效果之前，把同一原有「写入＋校验＋版本快照」流水作为 effect 移交运行时授权
 * 一次（仍在同一持锁窗口内）。守卫拒绝（false／抛错且 effect 未运行）→ 零字节
 * 拒绝；effect 已运行却未获授权 → 转恢复；守卫在场**绝不**回落旧
 * `commitDependency`。无实际字节改变 ⇒ 无效 no-op：守卫不调用，不虚报目录代次。
 */

import { isDeepStrictEqual } from "node:util";
import { sourceEditIssue } from "../semantic-source-graph.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseDocument, Document } from "yaml";
import { assertReadable } from "../fs-safe.js";
import { resolveContentPaths } from "../paths.js";
import { parseOverlayDocument, proposeOverlayUpdateFromDocument } from "../overlay.js";
import {
  applySourceYamlImportDeltasToDocument,
  assertSafeSegment,
  planSourceYamlImportDelta,
  readSourceTableRawYaml,
  resolveSchemaManifestPath,
  serialize,
  SourceNotFoundError,
  valueAsRecord,
  YamlParseError,
  type SourceYamlImportDelta
} from "../semantic-layer.js";
import {
  createTableYamlVersionSnapshotDeferred,
  pruneTableYamlVersions,
  removeTableYamlVersionEntries,
  restoreTableYamlVersionDraft
} from "../table-yaml-history.js";
import { validateSource } from "../ktx.js";
import { detectOpsSourceWriteConflicts, formOpsSourceGroups } from "./ops-manifest-groups.js";
import { withOpsWriteLocks } from "./ops-locks.js";
import { Outcome } from "./ops-outcome.js";
import { setDirectPreviewInternalFacts } from "./authoring-preview.js";
import {
  OPS_AUTHORITY_EXECUTION_CONTRACT,
  OpsAuthorityRecheckDeniedError,
  opsDataPlaneActivationUnwiredError,
  opsDataPlaneDependencyUnconfirmedError,
  opsDataPlaneGuardRejectedError,
  type OpsCapturedDataPlaneDependency,
  type OpsGuardedDependencyChangeInput
} from "./ops-batch.js";
import type {
  OpsGroupContext,
  OpsGroupVerifyResult,
  OpsPlanBuildContext,
  OpsPlanDraft,
  OpsPlanGroup,
  OpsPlanTarget,
  OpsRollbackResult,
  OpsToolAdapter
} from "./ops-batch.js";

export const OPS_SOURCE_IMPORT = "lucy_ops_source_import";

/** 控制面稳定拒绝码。 */
export const OPS_SOURCE_WRITE_SET_CONFLICT = "ops_source_write_set_conflict";
export const OPS_SOURCE_EXTERNAL_MODIFICATION = "ops_external_modification_detected";
export const OPS_SOURCE_NOT_FOUND = "ops_source_not_found";
export const OPS_SOURCE_VALIDATION_FAILED = "ops_source_validation_failed";

export interface OpsSourceImportTargetInput {
  connectionId: string;
  schema: string;
  table: string;
  /** `action = "import"` 时的 YAML 文本。 */
  yaml?: string;
  /** `action = "restore"` 时的版本 id。 */
  versionId?: string;
  action?: "import" | "restore";
  sourceFileName?: string;
}

export class OpsSourceImportError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "OpsSourceImportError";
  }
}

/** 目标 id —— 稳定、可用于幂等键与审计 `target_id`。 */
export function sourceImportTargetId(input: OpsSourceImportTargetInput): string {
  return `${input.connectionId}:${input.schema}:${input.table}`;
}

/** 解析请求里的目标列表。 */
export function parseSourceImportTargets(request: Record<string, unknown>): OpsSourceImportTargetInput[] {
  const raw = request.targets;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new OpsSourceImportError("ops_target_unresolvable", "targets 必须是非空数组");
  }
  const targets: OpsSourceImportTargetInput[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new OpsSourceImportError("ops_target_unresolvable", "每个 target 必须是对象");
    }
    const record = item as Record<string, unknown>;
    const connectionId = typeof record.connectionId === "string" ? record.connectionId.trim() : "";
    const schema = typeof record.schema === "string" ? record.schema.trim() : "";
    const table = typeof record.table === "string" ? record.table.trim() : "";
    if (!connectionId || !schema || !table) {
      throw new OpsSourceImportError(
        "ops_target_unresolvable",
        "target 必须携带 connectionId / schema / table"
      );
    }
    const action = record.action === "restore" ? "restore" : "import";
    const yaml = typeof record.yaml === "string" ? record.yaml : undefined;
    const versionId = typeof record.versionId === "string" ? record.versionId.trim() : undefined;
    if (action === "restore" && !versionId) {
      throw new OpsSourceImportError("ops_target_unresolvable", "action=restore 必须携带 versionId");
    }
    if (action === "import" && (!yaml || !yaml.trim())) {
      throw new OpsSourceImportError("ops_target_unresolvable", "action=import 必须携带 yaml");
    }
    const target: OpsSourceImportTargetInput = {
      connectionId,
      schema,
      table,
      action,
      ...(action === "restore" ? { versionId } : { yaml }),
      ...(typeof record.sourceFileName === "string" ? { sourceFileName: record.sourceFileName } : {})
    };
    const id = sourceImportTargetId(target);
    if (seen.has(id)) {
      throw new OpsSourceImportError("ops_target_unresolvable", `重复的 target：${id}`);
    }
    seen.add(id);
    targets.push(target);
  }
  return targets;
}

function hashContent(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

// ─── 阶段级已验证输入（REQ-0173 T07 / SC-07） ───────────────────────────────

/**
 * 阶段计数的观测口（测试夹具注入，生产不注入即为空操作）。
 *
 * 事件键一律 `<阶段>.<类别>`，`key` 为规范路径或目标标识：
 * - `plan|execute.readText` — 本模块对共享内容文件的一次实际读取（每规范路径每阶段一次）；
 * - `plan|execute|recovery.hash` — 本阶段为该规范路径计算的一次基线／核验摘要；
 * - `plan|execute.planner` — 调用一次 `planSourceYamlImport`（按目标计）；
 * - `plan|execute.restoreDraft` — 调用一次版本草稿解析（按 `目标 id@versionId` 计）；
 * - `plan|execute.overlayProposal` — 为一个目标计算一次 Overlay 提议文本。
 */
export type OpsSourceBatchStatsKind = `${"plan" | "execute" | "recovery"}.${
  | "readText"
  | "hash"
  | "parse"
  | "planner"
  | "restoreDraft"
  | "overlayProposal"}`;

export interface OpsSourceBatchStatsSink {
  bump(kind: OpsSourceBatchStatsKind, key: string): void;
}

type SourceBatchStagePhase = "plan" | "execute" | "recovery";

/**
 * **一个实例只服务一个阶段边界**（plan / 锁内 execute / 恢复 verify 各自新建）。
 *
 * 同一规范路径在本阶段内**只加载一次**（fs 读取，含缺失／权限失败的一次性尝试）
 * 且**只解析一次**（Manifest 严格解析、Overlay 基线解析各自缓存，含损坏错误）；
 * 阶段之间不共享——锁内执行与恢复核验必须从**当前**磁盘重新取证（SC-07：禁止复用
 * preview 数据），所以不存在跨阶段的缓存字段。
 *
 * **解析与修改分离**：共享基线 Document 全程只读；写入内容一律作用于
 * `doc.clone()` 副本（`applySourceYamlImportDeltasToDocument` /
 * `proposeOverlayUpdateFromDocument`），逐目标改动绝不回流共享基线。
 */
class SourceBatchStageInputs {
  /** 内容根解析结果（每阶段一次）。 */
  private readonly contentPaths: ReturnType<typeof resolveContentPaths>;

  /** Manifest 原始文本（严格 fs 读取；错误缓存 ⇒ 缺失／损坏也只尝试一次）。 */
  private readonly manifestTexts = new Map<string, Promise<string>>();
  /** Manifest 基线文档（严格解析；与 `readYamlDocument` 同错误语义）。 */
  private readonly manifestDocs = new Map<string, Promise<{ text: string; doc: Document }>>();
  /** Overlay 原始文本（严格 fs 读取；ENOENT 仅在派生层归一化）。 */
  private readonly overlayTexts = new Map<string, Promise<string>>();
  /** Overlay 基线文档（容忍式解析：与历史 `parseOverlay` 完全同语义）。 */
  private readonly overlayDocs = new Map<string, Promise<Document>>();
  /** Overlay 严格 JSON 记录（restore 基线／快照用；损坏抛 `YamlParseError`）。 */
  private readonly overlayRecords = new Map<string, Promise<Record<string, unknown>>>();
  /** 每规范路径一次基线摘要（基于本阶段的原始字节）。 */
  private readonly hashes = new Map<string, Promise<string>>();
  /**
   * Schema Manifest 路径解析（每连接 ×Schema 一次目录扫描；错误缓存）。
   *
   * 键为 `JSON.stringify([conn, schema])` 元组——裸拼接无法区分
   * `("a", "bc")` 与 `("ab", "c")` 这类两种**都合法**的段组合，
   * 后到的元组会命中前者的缓存、拿到错误连接的 Manifest。
   */
  private readonly manifestPaths = new Map<string, Promise<string>>();
  /** 本阶段已成功落盘的写后视图（内容即我们写出的字节与文档，不是重读）。 */
  private readonly writtenManifests = new Map<string, { text: string; doc: Document }>();
  private readonly writtenOverlays = new Map<string, { text: string; doc: Document }>();

  constructor(
    private readonly projectRoot: string,
    private readonly phase: SourceBatchStagePhase,
    private readonly stats: OpsSourceBatchStatsSink | undefined
  ) {
    this.contentPaths = resolveContentPaths(projectRoot);
  }

  private bump(kind: OpsSourceBatchStatsKind, key: string): void {
    this.stats?.bump(kind, key);
  }

  /** 严格读取一份内容文件的原始文本（每路径仅一次 fs 尝试，失败也缓存）。 */
  private readRawText(relPath: string): Promise<string> {
    const cache = relPath.includes("/_schema/") ? this.manifestTexts : this.overlayTexts;
    let cached = cache.get(relPath);
    if (!cached) {
      this.bump(`${this.phase}.readText`, relPath);
      cached = this.contentPaths
        .then((paths) => assertReadable(paths, this.projectRoot, relPath))
        .then((abs) => readFile(abs, "utf8"));
      cache.set(relPath, cached);
    }
    return cached;
  }

  /**
   * 基线／前像视图：任何读取失败都归一化为「不存在」（沿用历史 readContentFile
   * 的全量兜底语义），缺失文件以空内容参与摘要。
   */
  read(relPath: string): Promise<{ content: string; existed: boolean }> {
    return this.readRawText(relPath).then(
      (content) => ({ content, existed: true }),
      () => ({ content: "", existed: false })
    );
  }

  /** 每规范路径每阶段只算一次摘要（基于本阶段读到的原始字节）。 */
  hashOf(relPath: string): Promise<string> {
    let cached = this.hashes.get(relPath);
    if (!cached) {
      this.bump(`${this.phase}.hash`, relPath);
      cached = this.read(relPath).then((entry) => hashContent(entry.content));
      this.hashes.set(relPath, cached);
    }
    return cached;
  }

  /** `semantic-layer/<conn>/_schema/` 目录扫描：每 连接×Schema 一次。 */
  private manifestPath(conn: string, schema: string): Promise<string> {
    const key = JSON.stringify([conn, schema]);
    let cached = this.manifestPaths.get(key);
    if (!cached) {
      cached = resolveSchemaManifestPath(this.projectRoot, conn, schema);
      this.manifestPaths.set(key, cached);
    }
    return cached;
  }

  /**
   * Manifest 基线文档：文本来自 {@link readRawText}，解析与 `readYamlDocument`
   * 逐行同款（prettyErrors + 语法错误抛 `YamlParseError`），每路径一次尝试（含失败）。
   */
  private manifestDoc(relPath: string): Promise<{ text: string; doc: Document }> {
    let cached = this.manifestDocs.get(relPath);
    if (!cached) {
      this.bump(`${this.phase}.parse`, relPath);
      cached = this.readRawText(relPath).then((text) => {
        const doc = parseDocument(text, { prettyErrors: true });
        if (doc.errors.length > 0) {
          throw new YamlParseError(`Failed to parse ${relPath}: ${doc.errors[0].message}`);
        }
        return { text, doc };
      });
      this.manifestDocs.set(relPath, cached);
    }
    return cached;
  }

  /** Overlay 原始文本：`readOverlayText` 同款语义（ENOENT ⇒ 空文本，其余上抛）。 */
  private overlayText(relPath: string): Promise<string> {
    return this.readRawText(relPath).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw error;
    });
  }

  /** Overlay 基线文档：共享 `parseOverlayDocument`（tolerant），每路径一次。 */
  private overlayDoc(relPath: string): Promise<Document> {
    let cached = this.overlayDocs.get(relPath);
    if (!cached) {
      this.bump(`${this.phase}.parse`, relPath);
      cached = this.overlayText(relPath).then((text) => parseOverlayDocument(text));
      this.overlayDocs.set(relPath, cached);
    }
    return cached;
  }

  /**
   * Overlay 的严格 JSON 记录（restore 基线／版本快照的 `readSource` 语义）：
   * `readCatalogYaml(..., {json:true})` 同款——语法错误抛 `YamlParseError`，
   * 缺失文件返回 `{}`；与 {@link overlayDoc} 共享同一次解析（错误门槛不同，
   * 不重复解析）；本阶段已写出的 Overlay 直接取写后文档（字节即我们所写）。
   */
  private overlayRecord(conn: string, table: string): Promise<Record<string, unknown>> {
    const relPath = path.posix.join("semantic-layer", conn, `${table}.yaml`);
    const written = this.writtenOverlays.get(relPath);
    if (written) return Promise.resolve(valueAsRecord(written.doc.toJSON()));
    let cached = this.overlayRecords.get(relPath);
    if (!cached) {
      cached = this.overlayDoc(relPath).then((doc) => {
        if (doc.errors.length > 0) {
          throw new YamlParseError(`Failed to parse ${relPath}: ${doc.errors[0].message}`);
        }
        return valueAsRecord(doc.toJSON());
      });
      this.overlayRecords.set(relPath, cached);
    }
    return cached;
  }

  /**
   * 目标导入增量：共享 `planSourceYamlImportDelta`（纯函数、只读基线文档），
   * 语义与 `planSourceYamlImport` 完全一致，但共享 Manifest 每阶段只读／解析一次。
   */
  async planDelta(
    conn: string,
    schema: string,
    table: string,
    yaml: string
  ): Promise<SourceYamlImportDelta> {
    // 与 `planSourceYamlImport` 同款段校验：先拒危险段，再解析任何文件。
    assertSafeSegment(table, "table");
    this.bump(`${this.phase}.planner`, `${conn}:${schema}:${table}`);
    const relPath = await this.manifestPath(conn, schema);
    const { doc } = await this.manifestDoc(relPath);
    const delta = planSourceYamlImportDelta({ relPath, doc }, { conn, schema, table, yaml });
    // This update-only tool never authorizes moving an existing logical key.
    // Preview and locked commit each use their own stage's explicit schema.
    if (delta.manifest) {
      const previous = valueAsRecord(valueAsRecord(valueAsRecord(doc.toJSON()).tables)[table]);
      const { merged } = delta.manifest;
      if (previous.table !== merged.table) {
        throw new OpsSourceImportError(
          OPS_SOURCE_VALIDATION_FAILED,
          `${conn}/${schema}/${table} 的物理映射已变化，请保留原映射或另建新源`
        );
      }
      if (!isDeepStrictEqual(previous.joins, merged.joins)) {
        const text = serialize(applySourceYamlImportDeltasToDocument(doc.clone(), [{ table, merged }]));
        const issue = await sourceEditIssue(this.projectRoot, [{ targetPath: relPath, text }]);
        if (issue) throw new OpsSourceImportError(OPS_SOURCE_VALIDATION_FAILED, issue);
      }
    }
    if (delta.overlay) {
      const existing = await this.overlayDoc(delta.overlay.relPath);
      const name = existing.get("name");
      if (existing.errors.length || (name !== undefined && name !== table)) {
        throw new OpsSourceImportError(
          OPS_SOURCE_VALIDATION_FAILED,
          `${conn}/${table} 的业务文件无法确认归属，请核对文件名与内部名称`
        );
      }
    }
    return delta;
  }

  /**
   * 一次 Overlay 写入提议：共享 `proposeOverlayUpdateFromDocument`——基线文档每路径
   * 解析一次，各目标作用于克隆副本，基线绝不被逐目标改动。
   */
  async overlayProposal(relPath: string, conn: string, table: string, update: NonNullable<SourceYamlImportDelta["overlay"]>): Promise<{ doc: Document; proposedText: string } | null> {
    this.bump(`${this.phase}.overlayProposal`, `${conn}:${table}`);
    const base = await this.overlayDoc(relPath);
    return proposeOverlayUpdateFromDocument(base, table, update);
  }

  /**
   * `readSource` 的 `rawYaml`：表存在性优先判定（与 `readSource` 错误次序一致），
   * 再取 Overlay 记录；写后优先取本阶段写后视图。
   */
  async sourceRawYaml(conn: string, schema: string, table: string): Promise<string> {
    // 与 `readSource` 同款段校验：先拒危险段，再解析任何文件。
    assertSafeSegment(table, "table");
    const relPath = await this.manifestPath(conn, schema);
    const { doc } = await this.manifestDoc(relPath);
    const view = this.writtenManifests.get(relPath) ?? { doc };
    // 与 readSource 同次序：Manifest 解析 → 表存在性 → Overlay 解析。
    const tables = valueAsRecord(valueAsRecord(view.doc.toJSON()).tables);
    if (!tables[table]) {
      throw new SourceNotFoundError(`Source ${conn}/${schema}/${table} was not found`);
    }
    const overlay = await this.overlayRecord(conn, table);
    return readSourceTableRawYaml(view.doc, conn, schema, table, overlay);
  }

  /**
   * REQ-0375 P0-1 — 直接预览作者复核用当前原文（服务端原授权下读回）：
   * `manifest_yaml` 为 Manifest 单表片段（不混入 overlay），`overlay_yaml` 为原始
   * overlay 文本；均来自本阶段共享缓存，不额外重复读盘。
   */
  async originalFacts(
    conn: string,
    schema: string,
    table: string
  ): Promise<Record<string, unknown> | undefined> {
    try {
      assertSafeSegment(table, "table");
      const relPath = await this.manifestPath(conn, schema);
      const { doc } = await this.manifestDoc(relPath);
      const view = this.writtenManifests.get(relPath) ?? { doc };
      const tables = valueAsRecord(valueAsRecord(view.doc.toJSON()).tables);
      if (!tables[table]) return undefined;
      const manifestYaml = readSourceTableRawYaml(view.doc, conn, schema, table);
      const overlayPath = path.posix.join("semantic-layer", conn, `${table}.yaml`);
      const overlayYaml = await this.overlayText(overlayPath).catch(() => "");
      const facts: Record<string, unknown> = { origin: "read", manifest_yaml: manifestYaml };
      if (overlayYaml.length > 0) facts.overlay_yaml = overlayYaml;
      return facts;
    } catch {
      return undefined;
    }
  }

  /** 目标 Manifest 的可写副本：共享基线的克隆（写后登记权威视图）。 */
  async manifestWriteDraft(relPath: string): Promise<Document> {
    const { doc } = await this.manifestDoc(relPath);
    return doc.clone();
  }

  /** 登记本阶段写后的权威内容（快照与后续读取只认这个视图，不重读）。 */
  noteManifestWritten(relPath: string, doc: Document, text: string): void {
    this.writtenManifests.set(relPath, { doc, text });
  }

  noteOverlayWritten(relPath: string, doc: Document, text: string): void {
    this.writtenOverlays.set(relPath, { doc, text });
  }
}

// ─── 组执行状态（供组级撤销使用） ────────────────────────────────────────────

interface SourceGroupState {
  /** 共享内容文件 → 写入前的内容（不存在则 content 为空、existed=false）。 */
  preImages: Map<string, { content: string; existed: boolean }>;
  /** 共享内容文件 → 写入后的内容摘要（供恢复核验）。 */
  postHashes: Map<string, string>;
  /** 本组新建的版本条目（组级撤销按条目回滚历史索引）。 */
  versionEntries: Array<{ conn: string; schema: string; table: string; versionId: string }>;
  /** 需要延后裁剪的表。 */
  deferredPruneTables: Array<{ conn: string; schema: string; table: string }>;
}

/**
 * 组执行状态暂存。
 *
 * 组级撤销需要「写入前的内容」——那是**执行时刻**才确定的事实（锁内重读），
 * 计划里只留摘要（`before`）。这里按 `executionId` 暂存，供同一次 attempt 的撤销使用。
 *
 * ⚠️ 按 `executionId`（而不是组 id）暂存：组 id 只由目标派生，同一个表被两次不同的
 * operation 导入时组 id 相同——按组 id 暂存会让后一次执行覆盖前一次的**前像**，
 * 撤销就会拿错文件内容。`executionId` 含 operation_key 与 attempt，不会撞。
 */
const GROUP_STATES = new Map<string, SourceGroupState>();

// ─── 适配器 ───────────────────────────────────────────────────────────────────

export class OpsSourceImportAdapter implements OpsToolAdapter {
  readonly toolName = OPS_SOURCE_IMPORT;

  /**
   * REQ-0171 T08：显式权威在场时的执行契约声明——本适配器在已取得工作锁／
   * 发布窗口之后、首个不可逆效果之前调用一次 `recheckAuthorityAfterLock`
   * （C6.2 终判），拒绝时于任何效果之前抛出类型化拒绝。
   */
  readonly [OPS_AUTHORITY_EXECUTION_CONTRACT] = true as const;

  private readonly statsSink: OpsSourceBatchStatsSink | undefined;

  /**
   * @param options.statsSink 可选的阶段计数观测口（REQ-0173 T07 计数夹具用）；
   *   生产注册（`ops-tools.ts`）不注入，零开销。
   */
  constructor(options?: { statsSink?: OpsSourceBatchStatsSink }) {
    this.statsSink = options?.statsSink;
  }

  operationAudit() {
    return {
      filePath: "semantic-layer",
      changeType: "semantic_table_import",
      assetKind: "semantic" as const
    };
  }

  parseTargets(request: Record<string, unknown>): unknown[] {
    return parseSourceImportTargets(request);
  }

  targetId(target: unknown): string {
    return sourceImportTargetId(target as OpsSourceImportTargetInput);
  }

  connectionId(target: unknown): string {
    return (target as OpsSourceImportTargetInput).connectionId;
  }

  async buildPlan(ctx: OpsPlanBuildContext): Promise<OpsPlanDraft> {
    const targets = parseSourceImportTargets(ctx.request);
    const phase = new SourceBatchStageInputs(ctx.projectRoot, "plan", this.statsSink);
    const perTarget: OpsPlanTarget[] = [];
    const blockers: string[] = [];
    /** 目标 id → 已建好的导入增量（冲突检测直接复用，不再二次规划）。 */
    const plannedById = new Map<
      string,
      { input: OpsSourceImportTargetInput; delta: SourceYamlImportDelta }
    >();

    for (const target of targets) {
      const id = sourceImportTargetId(target);
      const payload: OpsSourceImportTargetInput = { ...target };
      // REQ-0375 P0-1：当前原文与 restore 历史字节只经内部 WeakMap 传给作者复核，
      // 不写入 payload/before/after 或任何公共响应与持久化计划。
      const original = await phase.originalFacts(payload.connectionId, payload.schema, payload.table);
      let restoreCandidate: string | undefined;
      const pushTarget = (entry: OpsPlanTarget): void => {
        if (original !== undefined || restoreCandidate !== undefined) {
          setDirectPreviewInternalFacts(entry, {
            ...(original === undefined ? {} : { original }),
            ...(restoreCandidate === undefined ? {} : { restoreCandidate })
          });
        }
        perTarget.push(entry);
      };

      // restore 的 YAML 在执行时刻从版本快照读取（保证落盘的是**当时**的候选内容）。
      let probeYaml = payload.yaml ?? "";
      if (payload.action === "restore") {
        try {
          const currentYaml = await phase.sourceRawYaml(payload.connectionId, payload.schema, payload.table);
          this.statsSink?.bump("plan.restoreDraft", `${id}@${payload.versionId as string}`);
          const draft = await restoreTableYamlVersionDraft(
            ctx.projectRoot,
            payload.connectionId,
            payload.schema,
            payload.table,
            payload.versionId as string,
            currentYaml
          );
          probeYaml = draft.rawYaml;
          restoreCandidate = draft.rawYaml;
        } catch (err) {
          blockers.push(OPS_SOURCE_NOT_FOUND);
          pushTarget({
            id,
            groupId: `g:${id}`,
            connectionId: payload.connectionId,
            payload: payload as unknown as Record<string, unknown>,
            before: null,
            after: null,
            blockers: [OPS_SOURCE_NOT_FOUND],
            writeSet: [],
            audit: {
              changeType: "semantic_table_import",
              assetKind: "semantic",
              targetId: id,
              filePath: "semantic-layer"
            }
          });
          continue;
        }
      }

      let delta: SourceYamlImportDelta;
      try {
        delta = await phase.planDelta(
          payload.connectionId,
          payload.schema,
          payload.table,
          probeYaml
        );
      } catch (err) {
        const issue = err instanceof OpsSourceImportError && err.code === OPS_SOURCE_VALIDATION_FAILED
          ? err.message : undefined;
        const code = issue ? OPS_SOURCE_VALIDATION_FAILED :
          (err as { code?: string }).code === "SOURCE_NOT_FOUND" ? OPS_SOURCE_NOT_FOUND : "ops_target_unresolvable";
        blockers.push(code);
        pushTarget({
          id,
          groupId: `g:${id}`,
          connectionId: payload.connectionId,
          payload: payload as unknown as Record<string, unknown>,
          before: null,
          after: issue ? { issue } : null,
          blockers: [code],
          writeSet: [],
          audit: {
            changeType: "semantic_table_import",
            assetKind: "semantic",
            targetId: id,
            filePath: "semantic-layer"
          }
        });
        continue;
      }

      const contentFiles = [delta.manifest?.relPath, delta.overlay?.relPath].filter(
        (file): file is string => typeof file === "string"
      );

      // 基线：共享内容文件的当前内容摘要（执行时刻在锁内复算，检测外部修改）。
      // T07：同一规范路径在计划阶段只读一次、只算一次摘要。
      const beforeFiles: Array<{ filePath: string; contentHash: string }> = [];
      for (const filePath of contentFiles) {
        beforeFiles.push({ filePath, contentHash: await phase.hashOf(filePath) });
      }
      plannedById.set(id, { input: payload, delta });

      pushTarget({
        id,
        groupId: `g:${id}`, // 下面的分组会覆盖
        connectionId: payload.connectionId,
        payload: payload as unknown as Record<string, unknown>,
        before: { files: beforeFiles },
        after: { files: contentFiles, operation: payload.action },
        blockers: [],
        writeSet: contentFiles,
        audit: {
          changeType: "semantic_table_import",
          assetKind: "semantic",
          targetId: id,
          filePath: contentFiles[0] ?? "semantic-layer"
        }
      });
    }

    // 组划分：实际写集交集（Overlay 路径不含 Schema ⇒ 跨 Schema 同名表也合组）。
    const groups = formOpsSourceGroups(
      perTarget.map((target) => ({ id: target.id, contentFiles: target.writeSet }))
    );
    const groupOf = new Map<string, string>();
    const membersOf = new Map<string, OpsPlanTarget[]>();
    const targetById = new Map(perTarget.map((target) => [target.id, target]));
    for (const group of groups) {
      for (const memberId of group.memberIds) groupOf.set(memberId, group.id);
      membersOf.set(
        group.id,
        group.memberIds
          .map((memberId) => targetById.get(memberId))
          .filter((member): member is OpsPlanTarget => member !== undefined)
      );
    }
    for (const target of perTarget) {
      target.groupId = groupOf.get(target.id) ?? target.groupId;
    }

    // 组内共享文件的内容冲突检测：复用上方已建好的导入增量（REQ-0173 T07，
    // 不再对全体目标二次规划），旧 Overlay 文本经阶段存储每路径只读一次。
    // 只对 **Overlay** 判定：Manifest 的多目标写入是**合并**（各改各的表），不冲突；
    // Overlay 是整份替换（grain / measures / segments），两个目标写同一文件且内容不同
    // 必然互相覆盖 ⇒ 冲突。
    const proposals = new Map<string, Map<string, string>>();
    for (const group of groups) {
      for (const memberId of group.memberIds) {
        const planned = plannedById.get(memberId);
        if (!planned?.delta.overlay) continue;
        const proposal = await phase.overlayProposal(
          planned.delta.overlay.relPath,
          planned.input.connectionId,
          planned.input.table,
          planned.delta.overlay
        );
        if (!proposal) continue;
        const byTarget = proposals.get(planned.delta.overlay.relPath) ?? new Map<string, string>();
        byTarget.set(memberId, proposal.proposedText);
        proposals.set(planned.delta.overlay.relPath, byTarget);
      }
    }
    const conflicts = detectOpsSourceWriteConflicts(proposals);
    if (conflicts.length > 0) {
      // 冲突文件 → 实际提出写入内容的目标 → 所属组（写集不相交的组不受影响）。
      // 冲突的整组全部阻断——组级原子性：共享文件不可部分回滚。
      const hitGroups = new Set<string>();
      for (const conflict of conflicts) {
        for (const memberId of proposals.get(conflict)?.keys() ?? []) {
          const groupId = groupOf.get(memberId);
          if (groupId) hitGroups.add(groupId);
        }
      }
      for (const groupId of hitGroups) {
        for (const member of membersOf.get(groupId) ?? []) {
          if (!member.blockers.includes(OPS_SOURCE_WRITE_SET_CONFLICT)) {
            member.blockers.push(OPS_SOURCE_WRITE_SET_CONFLICT);
          }
        }
      }
      blockers.push(OPS_SOURCE_WRITE_SET_CONFLICT);
    }

    const planGroups: OpsPlanGroup[] = groups.map((group) => ({
      id: group.id,
      memberIds: group.memberIds,
      sharedFiles: group.sharedFiles
    }));

    return { perTarget, groups: planGroups, blockers };
  }

  async executeGroup(ctx: OpsGroupContext): Promise<void> {
    const members = ctx.members.map(
      (member) => member.payload as unknown as OpsSourceImportTargetInput
    );

    await withOpsWriteLocks(
      {
        projectRoot: ctx.projectRoot,
        scopes: ["D", "P", "C", "L"],
        publishWindow: true,
        kind: "batch_import"
      },
      async () => {
        const state: SourceGroupState = {
          preImages: new Map(),
          postHashes: new Map(),
          versionEntries: [],
          deferredPruneTables: []
        };
        GROUP_STATES.set(ctx.executionId, state);
        // 数据面接线门（REQ-0171 T08 / REQ-0173 T07）：显式 hook 在场但未携依赖
        // 激活/完成回调 → 锁内任何读取与首个不可逆写**之前** fail closed——
        // 前像仍为空，组级撤销零写入（不动任何已有字节）。
        const runGuarded = ctx.dataPlane?.runGuardedDependencyChange;
        if (
          ctx.dataPlane &&
          typeof runGuarded !== "function" &&
          typeof ctx.dataPlane.commitDependency !== "function"
        ) {
          throw opsDataPlaneActivationUnwiredError();
        }
        // 锁内执行是独立边界：一律从当前磁盘重新取证（不复用 preview 数据），
        // 但同一路径在**本阶段内**只读一次、只算一次摘要（REQ-0173 T07 / SC-07）。
        const phase = new SourceBatchStageInputs(ctx.projectRoot, "execute", this.statsSink);

        // ── 1. 锁内基线复算：检测到外部修改即整组拒绝 ────────────────────
        const expectedHashes = new Map<string, string>();
        for (const member of ctx.members) {
          const before = member.before as { files?: Array<{ filePath: string; contentHash: string }> } | null;
          for (const file of before?.files ?? []) expectedHashes.set(file.filePath, file.contentHash);
        }
        for (const [filePath, expected] of expectedHashes) {
          if ((await phase.hashOf(filePath)) !== expected) {
            throw new OpsSourceImportError(
              OPS_SOURCE_EXTERNAL_MODIFICATION,
              `文件 '${filePath}' 在预览后被外部修改，整组拒绝`
            );
          }
        }

        // ── 2. 解析每个目标的写入内容（restore 经版本快照读取） ─────────────
        const deltas = new Map<string, SourceYamlImportDelta>();
        const resolvedYaml = new Map<string, string>();
        for (const target of members) {
          const id = sourceImportTargetId(target);
          let yaml = target.yaml ?? "";
          if (target.action === "restore") {
            const currentYaml = await phase.sourceRawYaml(target.connectionId, target.schema, target.table);
            this.statsSink?.bump("execute.restoreDraft", `${id}@${target.versionId as string}`);
            const draft = await restoreTableYamlVersionDraft(
              ctx.projectRoot,
              target.connectionId,
              target.schema,
              target.table,
              target.versionId as string,
              currentYaml
            );
            yaml = draft.rawYaml;
          }
          resolvedYaml.set(id, yaml);
          deltas.set(id, await phase.planDelta(target.connectionId, target.schema, target.table, yaml));
        }

        // ── 3. 按共享文件合并：每个文件只写一次 ───────────────────────────
        const manifestFiles = new Map<string, Array<{ table: string; merged: Record<string, unknown> }>>();
        const overlayFiles = new Map<string, Map<string, string>>();
        /** Overlay 写后文档（提议即写后状态，快照复用，不再重读）。 */
        const overlayWrittenDocs = new Map<string, Document>();
        for (const member of ctx.members) {
          const id = member.id;
          const delta = deltas.get(id);
          if (!delta) continue;
          if (delta.manifest) {
            const list = manifestFiles.get(delta.manifest.relPath) ?? [];
            list.push({ table: delta.manifest.table, merged: delta.manifest.merged });
            manifestFiles.set(delta.manifest.relPath, list);
          }
          if (delta.overlay) {
            // 提议仍按**实际路径**分键（绝不合并不路径的内容）；基线文档每路径
            // 只解析一次，各目标在克隆副本上算自己的提议。
            const proposal = await phase.overlayProposal(
              delta.overlay.relPath,
              (member.payload as unknown as OpsSourceImportTargetInput).connectionId,
              (member.payload as unknown as OpsSourceImportTargetInput).table,
              delta.overlay
            );
            if (!proposal) continue;
            const byTarget = overlayFiles.get(delta.overlay.relPath) ?? new Map<string, string>();
            byTarget.set(id, proposal.proposedText);
            overlayFiles.set(delta.overlay.relPath, byTarget);
            overlayWrittenDocs.set(delta.overlay.relPath, proposal.doc);
          }
        }

        const conflicts = detectOpsSourceWriteConflicts(overlayFiles);
        if (conflicts.length > 0) {
          throw new OpsSourceImportError(
            OPS_SOURCE_WRITE_SET_CONFLICT,
            `组内多个目标对同一共享文件提出不同内容：${conflicts.join(", ")}`
          );
        }

        // 写入前留前像（组级撤销用）。与基线复算共用本阶段已读内容，不重复读盘。
        for (const filePath of [...manifestFiles.keys(), ...overlayFiles.keys()]) {
          state.preImages.set(filePath, await phase.read(filePath));
        }

        const paths = await resolveContentPaths(ctx.projectRoot);

        // ── 3.5 预生成最终候选字节（锁内首个写之前现算） ─────────────────
        // Manifest：共享基线的可写克隆一次＋增量应用一次＋序列化一次（T07：复用本阶段
        // 已解析的基线文档，不重复解析）；Overlay：第 3 步已算好的提议文本。
        // 写出的字节即这里所摘要的字节——守卫输入与旧路径依赖捕获同源。
        const pendingWrites: Array<
          | { kind: "manifest"; filePath: string; content: string; writeDoc: Document }
          | { kind: "overlay"; filePath: string; content: string }
        > = [];
        for (const [filePath, list] of manifestFiles) {
          const writeDoc = await phase.manifestWriteDraft(filePath);
          const content = serialize(applySourceYamlImportDeltasToDocument(writeDoc, list));
          pendingWrites.push({ kind: "manifest", filePath, content, writeDoc });
        }
        for (const [filePath, byTarget] of overlayFiles) {
          pendingWrites.push({ kind: "overlay", filePath, content: [...byTarget.values()][0] });
        }
        /** 本组实际改变的内容文件（候选字节 vs 留存的写入前像，写前现算）——数据面依赖捕获悉源。 */
        const changedFiles: Array<{ path: string; sha256: string }> = [];
        for (const pending of pendingWrites) {
          const preImage = state.preImages.get(pending.filePath);
          if (preImage?.existed !== true || preImage.content !== pending.content) {
            changedFiles.push({ path: pending.filePath, sha256: hashContent(pending.content) });
          }
        }

        // ── REQ-0171 T08 / C6.2 后锁权威终判 ────────────────────────────────
        // 位置合同：工作锁与发布窗口已持有（`withOpsWriteLocks` 回调内），锁内
        // 全部预检读取（基线复算／增量解析／冲突复算／前像留存／内容根解析／候选
        // 字节预生成）至此全部完成——最近公共点之后到首个不可逆效果之间不再有
        // 任何异步读取与权威判定交错，锁在判定期间持续持有。回调只读当前权威、
        // 不再取锁，无嵌套。
        // 旧路径（提交未携带权威）hook 不存在 → 跳过本判定，既有行为不变。
        const authorityDecision = await ctx.recheckAuthorityAfterLock?.();
        if (authorityDecision && !authorityDecision.ok) {
          // 首个不可逆效果之前抛出：编排层按「组未写」收尾（记 failed、不走回滚）。
          throw new OpsAuthorityRecheckDeniedError(authorityDecision);
        }

        // 同一原有「写入＋校验＋版本快照」流水——守卫模式下整段作为 effect 移交，
        // 旧路径顺序直跑；两路径逐语句同源。
        const writeAndPublish = async (): Promise<void> => {
          const { safeWriteAtomic } = await import("../fs-safe.js");
          for (const pending of pendingWrites) {
            await safeWriteAtomic(paths, ctx.projectRoot, pending.filePath, pending.content);
            state.postHashes.set(pending.filePath, hashContent(pending.content));
            if (pending.kind === "manifest") {
              // 写后登记权威视图（快照与后续读取只认这个视图，不重读）。
              phase.noteManifestWritten(pending.filePath, pending.writeDoc, pending.content);
            } else {
              const writtenDoc = overlayWrittenDocs.get(pending.filePath);
              if (writtenDoc) phase.noteOverlayWritten(pending.filePath, writtenDoc, pending.content);
            }
          }
          for (const member of ctx.members) {
            ctx.setEffectPhase(member.id, "written");
          }

          // ── 4. 逐目标校验（复用既有 validateSource） ───────────────────────
          // REQ-0173：内容根→项目根镜像只在写入全部完成后做一次（首个目标执行，后续目标
          // 跳过）。前提（显式约束）：本循环内禁止任何内容根写入；若将来需要在校验循环中
          // 写入，必须先恢复逐目标镜像。每目标仍各跑一次 `ktx sl validate`。
          for (const [index, target] of members.entries()) {
            const validation = await validateSource(
              ctx.projectRoot,
              target.connectionId,
              target.schema,
              target.table,
              undefined,
              { mirrorPrepared: index > 0 }
            );
            if (validation && typeof validation === "object" && "ok" in validation && validation.ok === false) {
              throw new OpsSourceImportError(
                OPS_SOURCE_VALIDATION_FAILED,
                `源表 '${target.connectionId}/${target.schema}/${target.table}' 校验未通过`
              );
            }
          }

          // ── 5. 逐目标版本快照（裁剪延后到组终结之后） ─────────────────────
          for (const target of members) {
            const id = sourceImportTargetId(target);
            // 快照内容 = 本次锁内实际写后的文档（同一阶段输入，不再重读磁盘）。
            const rawYaml = await phase.sourceRawYaml(target.connectionId, target.schema, target.table);
            const affectedFiles = [
              deltas.get(id)?.manifest?.relPath,
              deltas.get(id)?.overlay?.relPath
            ].filter((file): file is string => typeof file === "string");
            const created = await createTableYamlVersionSnapshotDeferred(
              ctx.projectRoot,
              target.connectionId,
              target.schema,
              target.table,
              rawYaml,
              {
                operation: target.action === "restore" ? "restore" : "import",
                ...(target.sourceFileName ? { sourceFileName: target.sourceFileName } : {}),
                ...(target.action === "restore" ? { restoredFromVersionId: target.versionId } : {}),
                affectedFiles
              }
            );
            if (created.version) {
              state.versionEntries.push({
                conn: target.connectionId,
                schema: target.schema,
                table: target.table,
                versionId: created.version.versionId
              });
            }
            state.deferredPruneTables.push({
              conn: target.connectionId,
              schema: target.schema,
              table: target.table
            });
          }

        };
        const markActivated = () => {
          for (const member of ctx.members) ctx.setEffectPhase(member.id, "activated");
        };

        // ── pre-effect 守卫接线（REQ-0171 T08 / REQ-0173 T07）────────────────
        // 位置合同：后锁权威终判之后、首个外部效果之前。守卫在场 ⇒ effect 移交
        // 授权后运行一次，依赖换代与数据面激活由守卫确认（绝不回落 commitDependency）。
        if (typeof runGuarded === "function") {
          if (changedFiles.length === 0) return;
          const guardInput: OpsGuardedDependencyChangeInput = {
            kind: "semantic",
            executionId: ctx.executionId,
            connections: [...new Set(members.map((member) => member.connectionId))],
            files: changedFiles,
            // 精确交接：本组目标变更的表（原样 connectionId/schema/table）。
            narrowingTables: members.map((member) => ({
              connectionId: member.connectionId,
              schema: member.schema,
              table: member.table
            }))
          };
          let effectInvoked = false;
          const effect = async (): Promise<void> => {
            if (effectInvoked) throw new Error("semantic_effect_already_invoked");
            effectInvoked = true;
            await writeAndPublish();
          };
          let authorized: boolean | "replayed";
          try {
            authorized = await runGuarded(guardInput, effect);
          } catch (guardErr) {
            if (effectInvoked && (guardErr as { opsOutcome?: unknown }).opsOutcome !== undefined) {
              throw guardErr;
            }
            if (effectInvoked) throw opsDataPlaneDependencyUnconfirmedError(guardErr);
            throw opsDataPlaneGuardRejectedError(guardErr);
          }
          if (!authorized) {
            if (effectInvoked) throw opsDataPlaneDependencyUnconfirmedError();
            throw opsDataPlaneGuardRejectedError();
          }
          if (authorized === "replayed" && effectInvoked) throw opsDataPlaneDependencyUnconfirmedError();
          if (authorized === true && !effectInvoked) {
            // 接线违约：声称授权却从未运行 effect——效果缺失，零字节拒绝（不虚报代次）。
            throw opsDataPlaneGuardRejectedError(new Error("guard authorized without running effect"));
          }
          markActivated();
          return;
        }

        await writeAndPublish();

        // ── REQ-0171 T08 / REQ-0173 T07 数据面依赖激活（guarded current state）────────
        // 工作锁＋发布窗口仍持有：此刻现算的写后捕获就是「被守护的当前态」。
        // hook 在场且本组**实际改变**了内容文件 ⇒ 经唯一 WAL 写者提交并等待激活完成
        // （lead 注入激活/完成回调）；激活未确认 ⇒ 转恢复（不重写，不回滚——与
        // `catalog_reload_failed`／`policy_commit_failed` 同口径，交恢复核验）。
        // hook 缺省（旧路径）→ 不做任何额外动作，既有行为逐字节不变。
        if (ctx.dataPlane && changedFiles.length > 0) {
          const commitDependency = ctx.dataPlane.commitDependency;
          if (!commitDependency) throw opsDataPlaneActivationUnwiredError();
          const dependency: OpsCapturedDataPlaneDependency = {
            kind: "semantic",
            executionId: ctx.executionId,
            connections: [...new Set(members.map((member) => member.connectionId))],
            files: changedFiles
          };
          let receipt: unknown;
          try {
            receipt = await commitDependency(dependency);
          } catch (dependencyErr) {
            throw opsDataPlaneDependencyUnconfirmedError(dependencyErr);
          }
          if (!receipt) throw opsDataPlaneDependencyUnconfirmedError();
        }
        markActivated();
      }
    );
  }

  async rollbackGroup(ctx: OpsGroupContext): Promise<OpsRollbackResult> {
    const state = GROUP_STATES.get(ctx.executionId);
    if (!state) {
      // 没有前像（例如进程重启后的恢复）——无法证明撤销完整 ⇒ 交恢复处理。
      return { complete: false, detail: "ops_source_preimage_unavailable" };
    }
    try {
      await withOpsWriteLocks(
        {
          projectRoot: ctx.projectRoot,
          scopes: ["D", "P", "C", "L"],
          publishWindow: true,
          kind: "batch_import"
        },
        async () => {
          const paths = await resolveContentPaths(ctx.projectRoot);
          const { safeWriteAtomic, safeRemove } = await import("../fs-safe.js");
          for (const [filePath, pre] of state.preImages) {
            if (pre.existed) {
              await safeWriteAtomic(paths, ctx.projectRoot, filePath, pre.content);
            } else {
              await safeRemove(paths, ctx.projectRoot, filePath);
            }
          }
          // 组级回滚**只回滚本组的历史索引条目**，不整份回滚全局索引。
          await removeTableYamlVersionEntries(ctx.projectRoot, state.versionEntries);
        }
      );
      return { complete: true };
    } catch (err) {
      return { complete: false, detail: String(err) };
    }
  }

  async verifyGroup(ctx: OpsGroupContext): Promise<OpsGroupVerifyResult> {
    const state = GROUP_STATES.get(ctx.executionId);
    const expectedHashes = new Map<string, string>();
    for (const member of ctx.members) {
      const before = member.before as { files?: Array<{ filePath: string; contentHash: string }> } | null;
      for (const file of before?.files ?? []) expectedHashes.set(file.filePath, file.contentHash);
    }

    // 恢复核验是第三阶段边界：从当前磁盘取证，但同一路径本次核验只读一次、
    // 只算一次摘要——成员判定改为按路径查表（REQ-0173 T07 / SC-07）。
    const phase = new SourceBatchStageInputs(ctx.projectRoot, "recovery", this.statsSink);
    const currentHashes = new Map<string, string>();
    for (const filePath of expectedHashes.keys()) {
      currentHashes.set(filePath, await phase.hashOf(filePath));
    }

    const members: OpsGroupVerifyResult["members"] = [];
    for (const member of ctx.members) {
      let verdict: "succeeded" | "failed" | "unknown" = "unknown";
      let detail: unknown;
      for (const [filePath, beforeHash] of expectedHashes) {
        const currentHash = currentHashes.get(filePath) as string;
        const postHash = state?.postHashes.get(filePath);
        if (postHash) {
          if (currentHash === postHash) {
            verdict = "succeeded";
          } else if (currentHash === beforeHash) {
            verdict = "failed";
            detail = { filePath, reason: "not_written" };
            break;
          } else {
            verdict = "unknown";
            detail = { filePath, reason: "content_undeterminable" };
            break;
          }
        } else if (currentHash === beforeHash) {
          verdict = "failed";
          detail = { filePath, reason: "not_written" };
          break;
        } else {
          // 进程重启后写后摘要不在内存里。内容已经偏离基线，无法区分
          // 「本组写完了」和「别人改过文件」，必须判不可判定。
          verdict = "unknown";
          detail = { filePath, reason: "postimage_unavailable" };
          break;
        }
      }
      members.push({ id: member.id, state: verdict, detail });
    }
    return { members };
  }

  /**
   * 组终结（全部成员确认成功）后执行被延后的版本裁剪。
   *
   * 由通用编排在组成功后调用；组失败时**不得**裁剪——被裁剪的旧版本必须仍可读。
   */
  async finalizeGroup(ctx: OpsGroupContext): Promise<void> {
    const state = GROUP_STATES.get(ctx.executionId);
    if (!state) return;
    for (const entry of state.deferredPruneTables) {
      await pruneTableYamlVersions(ctx.projectRoot, entry.conn, entry.schema, entry.table);
    }
    GROUP_STATES.delete(ctx.executionId);
  }
}

export { Outcome };
