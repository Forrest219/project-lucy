/**
 * REQ-0264 — `gov_source_semantic_get`（对象级只读语义查询）。
 *
 * 四视图（全 `snake_case` 入参）：
 * - `list`：授权连接下已纳管表摘要（`listSourcesWithManifests(..., { skipAuthorizedCounts: true })`
 *   先按目标连接过滤；不计算语义完整度分数）；
 * - `detail`：原始 Manifest 单表片段（`manifest_yaml`）与原始 per-table overlay（`overlay_yaml`），
 *   绝不把 `readSource` 合并态 `rawYaml` 冒充 `manifest_yaml`；
 * - `history`：仅 per-table overlay 版本历史（`table-yaml-history`，5 版保留期，
 *   `TableYamlVersionSummary` 字段、不含 `actor`）；
 * - `diff`：两个 overlay 版本，或当前 overlay 与 `candidate_yaml` 的只读 Unified Diff。
 *
 * 安全红线：无副作用、零客户库连接；未授权由调用方先于本函数判定；目标不存在返回
 * `ops_semantic_target_not_found`（不伪装为空列表或成功）；路径经 fs-safe 校验；
 * 单次返回 ≤ 256 KiB，`candidate_yaml` ≤ 64 KiB。
 */

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { createTwoFilesPatch } from "diff";
import { parseDocument } from "yaml";
import { assertReadable, ForbiddenPathError } from "../fs-safe.js";
import { loadContentPaths } from "../paths.js";
import { readConnections } from "../project.js";
import {
  assertSafeSegment,
  listSourcesWithManifests,
  readSourceTableRawYaml,
  readYamlDocument,
  resolveSchemaManifestPath,
  valueAsRecord
} from "../semantic-layer";
import {
  listTableYamlVersionCounts,
  listTableYamlVersions,
  readTableYamlVersion
} from "../table-yaml-history";
import { opsDeny, opsOk, type OpsEnvelope } from "./ops-envelope.js";

export const OPS_SEMANTIC_READ_CODES = {
  targetNotFound: "ops_semantic_target_not_found",
  invalidView: "ops_invalid_view",
  invalidPagination: "ops_invalid_pagination",
  candidateTooLarge: "ops_candidate_too_large",
  yamlParseError: "ops_yaml_parse_error"
} as const;

export const SEMANTIC_READ_VIEWS = ["list", "detail", "history", "diff"] as const;
export type SemanticReadView = (typeof SEMANTIC_READ_VIEWS)[number];

export const SEMANTIC_READ_MAX_RESPONSE_BYTES = 256 * 1024;
export const SEMANTIC_READ_MAX_CANDIDATE_BYTES = 64 * 1024;
export const SEMANTIC_READ_DEFAULT_LIMIT = 50;
export const SEMANTIC_READ_MAX_LIMIT = 200;

export function extractSemanticReadConnectionId(args: Record<string, unknown>): string | null {
  const raw = args.connection_id;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

class SemanticReadError extends Error {
  readonly code: string;
  readonly detail?: unknown;

  constructor(code: string, message: string, detail?: unknown) {
    super(message);
    this.name = "SemanticReadError";
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

function targetNotFound(message = "语义目标不存在或不可读。"): never {
  throw new SemanticReadError(OPS_SEMANTIC_READ_CODES.targetNotFound, message);
}

function invalidPagination(message: string): never {
  throw new SemanticReadError(OPS_SEMANTIC_READ_CODES.invalidPagination, message);
}

function invalidView(message: string): never {
  throw new SemanticReadError(OPS_SEMANTIC_READ_CODES.invalidView, message);
}

function parseView(raw: unknown): SemanticReadView {
  if (raw === undefined) return "list";
  if (typeof raw === "string" && (SEMANTIC_READ_VIEWS as readonly string[]).includes(raw)) {
    return raw as SemanticReadView;
  }
  invalidView(`不支持的 view：${String(raw)}（仅支持 list / detail / history / diff）`);
}

function parseLimit(raw: unknown): number {
  if (raw === undefined) return SEMANTIC_READ_DEFAULT_LIMIT;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > SEMANTIC_READ_MAX_LIMIT) {
    invalidPagination(`limit 必须是 1..${SEMANTIC_READ_MAX_LIMIT} 的整数`);
  }
  return raw;
}

function encodeCursor(connectionId: string, offset: number): string {
  return Buffer.from(
    JSON.stringify({ v: 1, conn: connectionId, offset }),
    "utf8"
  ).toString("base64url");
}

function decodeCursor(raw: unknown, connectionId: string): number {
  if (raw === undefined) return 0;
  if (typeof raw !== "string" || raw.length === 0) {
    invalidPagination("cursor 必须是非空不透明游标");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return invalidPagination("cursor 不合法");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return invalidPagination("cursor 不合法");
  }
  const record = parsed as { v?: unknown; conn?: unknown; offset?: unknown };
  if (
    record.v !== 1 ||
    record.conn !== connectionId ||
    typeof record.offset !== "number" ||
    !Number.isInteger(record.offset) ||
    record.offset < 0
  ) {
    return invalidPagination("cursor 与本次查询不匹配");
  }
  return record.offset;
}

function byteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  const buffer = Buffer.from(text, "utf8");
  let end = Math.max(0, maxBytes);
  // 避免截断到多字节字符中间。
  while (end > 0 && (buffer[end] & 0xc0) === 0x80) end -= 1;
  return buffer.subarray(0, end).toString("utf8");
}

function envelope(
  view: SemanticReadView,
  connectionId: string,
  data: unknown,
  truncated: boolean
): Record<string, unknown> {
  return {
    view,
    connection_id: connectionId,
    read_state: "ok",
    truncated,
    data
  };
}

async function assertConfiguredConnection(projectRoot: string, connectionId: string): Promise<void> {
  try {
    assertSafeSegment(connectionId, "connection");
  } catch {
    targetNotFound();
  }
  let connections: Array<{ id: string }>;
  try {
    connections = await readConnections(projectRoot);
  } catch {
    targetNotFound();
  }
  if (!connections.some((conn) => conn.id === connectionId)) {
    targetNotFound(`连接不存在：${connectionId}`);
  }
}

async function readRawOverlay(projectRoot: string, conn: string, table: string): Promise<string | null> {
  const paths = await loadContentPaths();
  const relPath = path.posix.join("semantic-layer", conn, `${table}.yaml`);
  try {
    const abs = await assertReadable(paths, projectRoot, relPath);
    return await readFile(abs, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    if (error instanceof ForbiddenPathError) targetNotFound();
    throw error;
  }
}

async function resolveManagedTable(
  projectRoot: string,
  conn: string,
  schema: string,
  table: string
): Promise<{ relPath: string; normalizedSchema: string; manifestYaml: string }> {
  try {
    assertSafeSegment(conn, "connection");
    assertSafeSegment(schema, "schema");
    assertSafeSegment(table, "table");
  } catch {
    targetNotFound();
  }
  let relPath: string;
  try {
    relPath = await resolveSchemaManifestPath(projectRoot, conn, schema);
  } catch {
    targetNotFound();
  }
  let doc: Awaited<ReturnType<typeof readYamlDocument>>["doc"];
  try {
    ({ doc } = await readYamlDocument(projectRoot, relPath));
  } catch (error) {
    if (error instanceof ForbiddenPathError) targetNotFound();
    targetNotFound();
  }
  const tables = valueAsRecord(valueAsRecord(doc.toJSON()).tables);
  if (!tables[table]) {
    targetNotFound(`表不存在：${conn}/${schema}/${table}`);
  }
  let manifestYaml: string;
  try {
    // 仅从 Manifest 文档取该表原始片段（不传入 overlay，绝不混入合并态）。
    manifestYaml = readSourceTableRawYaml(doc, conn, schema, table);
  } catch {
    targetNotFound();
  }
  return {
    relPath,
    normalizedSchema: path.posix.basename(relPath, ".yaml"),
    manifestYaml
  };
}

async function listOverlayFiles(projectRoot: string, conn: string): Promise<Set<string>> {
  try {
    const paths = await loadContentPaths();
    const entries = await readdir(path.join(paths.semanticLayer, conn), { withFileTypes: true });
    return new Set(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml") && !entry.name.startsWith("."))
        .map((entry) => entry.name)
    );
  } catch {
    return new Set();
  }
}

async function handleList(
  projectRoot: string,
  connectionId: string,
  args: Record<string, unknown>
): Promise<OpsEnvelope> {
  await assertConfiguredConnection(projectRoot, connectionId);
  const limit = parseLimit(args.limit);
  const offset = decodeCursor(args.cursor, connectionId);

  const listing = await listSourcesWithManifests(projectRoot, { skipAuthorizedCounts: true });
  const filtered = listing.tables.filter((item) => item.conn === connectionId);
  const overlayFiles = await listOverlayFiles(projectRoot, connectionId);
  let versionCounts = new Map<string, number>();
  try {
    versionCounts = await listTableYamlVersionCounts(projectRoot, connectionId);
  } catch {
    versionCounts = new Map();
  }

  const allItems = filtered.map((item) => ({
    table: item.table,
    schema: item.schema,
    manifest_path: item.filePath,
    has_overlay: overlayFiles.has(`${item.table}.yaml`),
    overlay_version_count: versionCounts.get(`${item.schema}/${item.table}`) ?? 0,
    updated_at: item.mtime
  }));
  const total = allItems.length;
  let items = allItems.slice(offset, offset + limit);
  const hasMore = offset + items.length < total;
  let truncated = hasMore;
  let nextOffset = offset + items.length;

  const makeData = () => ({
    items,
    total,
    limit,
    has_more: nextOffset < total,
    next_cursor: nextOffset < total ? encodeCursor(connectionId, nextOffset) : null
  });

  let payload = envelope("list", connectionId, makeData(), truncated);
  // 256 KiB 单次返回上限：逐项裁剪尾部，保留分页结构。
  while (byteLength(opsOk(payload)) > SEMANTIC_READ_MAX_RESPONSE_BYTES && items.length > 0) {
    items = items.slice(0, -1);
    truncated = true;
    nextOffset = offset + items.length;
    payload = envelope("list", connectionId, makeData(), truncated);
  }
  return opsOk(payload);
}

async function handleDetail(
  projectRoot: string,
  connectionId: string,
  args: Record<string, unknown>
): Promise<OpsEnvelope> {
  const schema = typeof args.schema_name === "string" ? args.schema_name.trim() : "";
  const table = typeof args.table_name === "string" ? args.table_name.trim() : "";
  if (!schema || !table) {
    targetNotFound("detail 视图需要 schema_name 与 table_name");
  }
  const resolved = await resolveManagedTable(projectRoot, connectionId, schema, table);
  const overlayYaml = await readRawOverlay(projectRoot, connectionId, table);
  let latestVersionId: string | null = null;
  try {
    const history = await listTableYamlVersions(
      projectRoot,
      connectionId,
      resolved.normalizedSchema,
      table
    );
    latestVersionId = history.versions[0]?.versionId ?? null;
  } catch {
    latestVersionId = null;
  }

  let manifestYaml = resolved.manifestYaml;
  let overlayText = overlayYaml;
  let truncated = false;
  const data = () => ({
    schema_name: resolved.normalizedSchema,
    table_name: table,
    manifest_path: resolved.relPath,
    manifest_yaml: manifestYaml,
    overlay_yaml: overlayText,
    has_overlay: overlayYaml !== null,
    latest_version_id: latestVersionId
  });
  let payload = envelope("detail", connectionId, data(), truncated);
  while (byteLength(opsOk(payload)) > SEMANTIC_READ_MAX_RESPONSE_BYTES) {
    truncated = true;
    const excess = byteLength(opsOk(payload)) - SEMANTIC_READ_MAX_RESPONSE_BYTES;
    const overlayBytes = overlayText === null ? 0 : Buffer.byteLength(overlayText, "utf8");
    const manifestBytes = Buffer.byteLength(manifestYaml, "utf8");
    if (overlayBytes >= manifestBytes && overlayText !== null && overlayBytes > 0) {
      overlayText = truncateUtf8(overlayText, Math.max(0, overlayBytes - excess - 64));
    } else if (manifestBytes > 0) {
      manifestYaml = truncateUtf8(manifestYaml, Math.max(0, manifestBytes - excess - 64));
    } else {
      break;
    }
    payload = envelope("detail", connectionId, data(), truncated);
  }
  return opsOk(payload);
}

async function handleHistory(
  projectRoot: string,
  connectionId: string,
  args: Record<string, unknown>
): Promise<OpsEnvelope> {
  const schema = typeof args.schema_name === "string" ? args.schema_name.trim() : "";
  const table = typeof args.table_name === "string" ? args.table_name.trim() : "";
  if (!schema || !table) {
    targetNotFound("history 视图需要 schema_name 与 table_name");
  }
  const resolved = await resolveManagedTable(projectRoot, connectionId, schema, table);
  let history: Awaited<ReturnType<typeof listTableYamlVersions>>;
  try {
    history = await listTableYamlVersions(projectRoot, connectionId, resolved.normalizedSchema, table);
  } catch {
    targetNotFound();
  }
  let versions = history.versions.map((version) => ({
    version_id: version.versionId,
    created_at: version.createdAt,
    operation: version.operation,
    content_hash: version.contentHash,
    source_file_name: version.sourceFileName ?? null,
    restored_from_version_id: version.restoredFromVersionId ?? null,
    affected_files: version.affectedFiles
  }));
  let truncated = false;
  const data = () => ({
    key: history.key,
    schema_name: resolved.normalizedSchema,
    table_name: table,
    retention_limit: history.retentionLimit,
    latest_version_id: versions[0]?.version_id ?? null,
    versions
  });
  let payload = envelope("history", connectionId, data(), truncated);
  while (byteLength(opsOk(payload)) > SEMANTIC_READ_MAX_RESPONSE_BYTES && versions.length > 0) {
    versions = versions.slice(0, -1);
    truncated = true;
    payload = envelope("history", connectionId, data(), truncated);
  }
  return opsOk(payload);
}

async function handleDiff(
  projectRoot: string,
  connectionId: string,
  args: Record<string, unknown>
): Promise<OpsEnvelope> {
  const schema = typeof args.schema_name === "string" ? args.schema_name.trim() : "";
  const table = typeof args.table_name === "string" ? args.table_name.trim() : "";
  if (!schema || !table) {
    targetNotFound("diff 视图需要 schema_name 与 table_name");
  }
  const resolved = await resolveManagedTable(projectRoot, connectionId, schema, table);

  let oldText: string;
  let newText: string;
  let oldLabel: string;
  let newLabel: string;

  if (args.candidate_yaml !== undefined) {
    if (typeof args.candidate_yaml !== "string") {
      throw new SemanticReadError(
        OPS_SEMANTIC_READ_CODES.yamlParseError,
        "candidate_yaml 必须是字符串"
      );
    }
    const candidate = args.candidate_yaml;
    if (Buffer.byteLength(candidate, "utf8") > SEMANTIC_READ_MAX_CANDIDATE_BYTES) {
      throw new SemanticReadError(
        OPS_SEMANTIC_READ_CODES.candidateTooLarge,
        `candidate_yaml 超过 ${SEMANTIC_READ_MAX_CANDIDATE_BYTES} 字节上限`
      );
    }
    const doc = parseDocument(candidate, { prettyErrors: true });
    if (doc.errors.length > 0) {
      throw new SemanticReadError(
        OPS_SEMANTIC_READ_CODES.yamlParseError,
        `candidate_yaml 解析失败：${doc.errors[0].message}`
      );
    }
    oldText = (await readRawOverlay(projectRoot, connectionId, table)) ?? "";
    newText = candidate;
    oldLabel = `semantic-layer/${connectionId}/${table}.yaml`;
    newLabel = "candidate_yaml";
  } else {
    const versionId = typeof args.version_id === "string" ? args.version_id.trim() : "";
    const compareVersionId =
      typeof args.compare_version_id === "string" ? args.compare_version_id.trim() : "";
    if (!versionId || !compareVersionId) {
      invalidView("diff 视图需要 version_id + compare_version_id，或 candidate_yaml");
    }
    try {
      const current = (await readRawOverlay(projectRoot, connectionId, table)) ?? "";
      const oldVersion = await readTableYamlVersion(
        projectRoot,
        connectionId,
        resolved.normalizedSchema,
        table,
        versionId,
        current
      );
      const newVersion = await readTableYamlVersion(
        projectRoot,
        connectionId,
        resolved.normalizedSchema,
        table,
        compareVersionId,
        current
      );
      oldText = oldVersion.rawYaml;
      newText = newVersion.rawYaml;
      oldLabel = `version:${versionId}`;
      newLabel = `version:${compareVersionId}`;
    } catch {
      targetNotFound("overlay 版本不存在");
    }
  }

  const changed = oldText !== newText;
  let unifiedDiff = changed
    ? createTwoFilesPatch(oldLabel, newLabel, oldText, newText, "before", "after", { context: 3 })
    : "";
  let truncated = false;
  const data = () => ({ unified_diff: unifiedDiff, changed, truncated });
  let payload = envelope("diff", connectionId, data(), truncated);
  while (byteLength(opsOk(payload)) > SEMANTIC_READ_MAX_RESPONSE_BYTES && unifiedDiff.length > 0) {
    truncated = true;
    const excess = byteLength(opsOk(payload)) - SEMANTIC_READ_MAX_RESPONSE_BYTES;
    const diffBytes = Buffer.byteLength(unifiedDiff, "utf8");
    unifiedDiff = truncateUtf8(unifiedDiff, Math.max(0, diffBytes - excess - 64));
    payload = envelope("diff", connectionId, data(), truncated);
  }
  return opsOk(payload);
}

export async function invokeSemanticReadTool(input: {
  projectRoot: string;
  args: Record<string, unknown>;
}): Promise<OpsEnvelope> {
  const connectionId = extractSemanticReadConnectionId(input.args);
  if (!connectionId) {
    return opsDeny(OPS_SEMANTIC_READ_CODES.targetNotFound, undefined, "缺少 connection_id");
  }
  try {
    const view = parseView(input.args.view);
    switch (view) {
      case "list":
        return await handleList(input.projectRoot, connectionId, input.args);
      case "detail":
        return await handleDetail(input.projectRoot, connectionId, input.args);
      case "history":
        return await handleHistory(input.projectRoot, connectionId, input.args);
      case "diff":
        return await handleDiff(input.projectRoot, connectionId, input.args);
    }
  } catch (error) {
    if (error instanceof SemanticReadError) {
      return opsDeny(error.code, error.detail, error.message);
    }
    return opsDeny(OPS_SEMANTIC_READ_CODES.targetNotFound, undefined, "语义目标读取失败");
  }
}
