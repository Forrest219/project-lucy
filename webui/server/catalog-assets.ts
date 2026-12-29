import { sourceEditIssue } from "./semantic-source-graph.js";
// M17: Controlled YAML catalog asset upload.
//
// WebUI is allowed to write only one kind of artifact:
// `semantic-layer/<connection>/_schema/<schema>.yaml`. The target path is
// computed on the server, never accepted from the client. Symlinks in the
// target chain are rejected: MVP can't reason about what they point at, so
// the safe default is to refuse the write.
//
// The audit sidecar (`.ktx-ui/catalog-asset-uploads.json`) only stores metadata
// + hashes. YAML content is never persisted to the sidecar.
//
// No ktx subprocess is invoked from this module. The only side effect after
// writing the manifest is the static `reloadCatalog(...)` call so the UI
// immediately sees the new asset.

import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, writeFile, lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { realpath } from "node:fs/promises";
import { parse as parseYaml } from "yaml";
import { reloadCatalog, type CatalogReloadRun } from "./catalog-reload";
import { mirrorContentFileToProjectRoot } from "./content-mirror";
import { EXPOSURE_DIR_NAME, exposurePath, resolveContentPaths } from "./paths";
import { readProject } from "./project";
import { registerDisplayTouchedPath, scopeContextFor, scopesForPath, withDisplayWriteBarrier } from "./display-generation";
import { withPublishCoordinator, currentProcessPublishHolder, registerPublishWriteStage } from "./publish-coordinator.js";
import type { RecoveryJournal } from "./semantic-recovery-journal.js";
import { SEMANTIC_BATCH_LIMITS } from "./semantic-limits.js";
import {
  allocateSourceNames,
  findSourceNameConflicts,
  flattenRegistryEntries,
  normalizeSourceRef,
  physicalTableBareName,
  readConnectionSourceManifests,
  seedManifestParseCache,
  SourceNameRegistryError,
  type SourceManifestEntry,
  type SourceNameConflict
} from "./source-name-registry";
import { parseManifestOffMainThread, shouldOffloadYamlParse } from "./yaml-parse-async";
import { findManifestOverlayField, manifestOverlayMessage } from "./semantic-manifest-guard.js";

const MAX_BYTES = SEMANTIC_BATCH_LIMITS.maxSingleYamlBytes;
const MAX_RECORDS = 50;
const SIDECAR_REL = ".ktx-ui/catalog-asset-uploads.json";

// ─── M17 types (mirror of `webui/src/lib/types.ts`) ──────────────────────
// Server-side definition of the public shape. Frontend type definitions
// must stay in lock-step. Only export names that route handlers re-use.

export type CatalogAssetKind = "schema_manifest";
export type LegacyCatalogAssetType = "schemaManifest";
export type CatalogAssetType = LegacyCatalogAssetType;

export type CatalogAssetErrorCode =
  | "UNKNOWN_CONNECTION"
  | "SCHEMA_NOT_CONFIGURED"
  | "ASSET_KIND_REQUIRED"
  | "ASSET_KIND_UNSUPPORTED"
  | "ASSET_KIND_ROUTE_MISMATCH"
  | "INVALID_ASSET_TYPE"
  | "INVALID_FILENAME"
  | "FILE_TOO_LARGE"
  | "YAML_PARSE_FAILED"
  | "INVALID_MANIFEST"
  | "SCHEMA_MANIFEST_EXPECTED"
  | "SEMANTIC_OVERLAY_EXPECTED"
  | "OVERLAY_FIELD_IN_MANIFEST"
  | "MANIFEST_SHAPE_IN_OVERLAY"
  | "PATH_NOT_ALLOWED"
  | "ASSET_NOT_FOUND"
  | "DUPLICATE_SOURCE_NAME";

export type CatalogAssetError = {
  code: CatalogAssetErrorCode;
  message: string;
};

export type CatalogAssetWarningCode =
  | "EMPTY_MANIFEST"
  | "TARGET_EXISTS"
  | "TABLE_SCHEMA_MISMATCH"
  | "UNKNOWN_MANIFEST_SHAPE"
  | "PREEXISTING_SOURCE_NAME_CONFLICT";

export type CatalogAssetWarning = {
  code: CatalogAssetWarningCode;
  message: string;
  table?: string;
};

export type CatalogAssetSourceNameConflictEntry = {
  targetPath: string;
  schema: string;
  physicalTable: string;
  sourceName: string;
};

export type CatalogAssetSourceNameConflict = {
  sourceName: string;
  entries: CatalogAssetSourceNameConflictEntry[];
  involvesCandidate: boolean;
  suggestedSourceName?: string;
};

export type CatalogAssetValidateRequest = {
  connectionId: string;
  schema: string;
  assetKind?: CatalogAssetKind | "semantic_overlay" | "asset_package";
  assetType?: LegacyCatalogAssetType;
  filename: string;
  content: string;
};

export type CatalogAssetValidateResponse = {
  valid: boolean;
  connectionId: string;
  schema: string;
  assetKind: CatalogAssetKind;
  assetType: CatalogAssetType;
  targetPath: string;
  exists: boolean;
  originalFilename: string;
  sizeBytes: number;
  sha256: string;
  tables: number;
  tableNames: string[];
  warnings: CatalogAssetWarning[];
  errors: CatalogAssetError[];
  sourceNameConflicts: CatalogAssetSourceNameConflict[];
};

export type CatalogAssetUploadRequest = CatalogAssetValidateRequest & {
  confirmOverwrite?: boolean;
  /** REQ-0162：为 true 时写盘后跳过 reloadCatalog，响应 reload.status=deferred。 */
  deferCatalogReload?: boolean;
};

export type CatalogAssetUploadRecord = {
  id: string;
  createdAt: string;
  connectionId: string;
  schema: string;
  assetKind: CatalogAssetKind;
  assetType: CatalogAssetType;
  targetPath: string;
  originalFilename: string;
  sizeBytes: number;
  sha256: string;
  tables: number;
  overwritten: boolean;
  warnings: CatalogAssetWarning[];
  reloadRunId?: string;
};

export type CatalogAssetUploadsResponse = {
  records: CatalogAssetUploadRecord[];
  lastBySchema: Record<string, CatalogAssetUploadRecord>;
};

export type CatalogSchemaManifestReadRequest = {
  connectionId: string;
  schema: string;
};

export type CatalogSchemaManifestReadResponse = {
  connectionId: string;
  schema: string;
  assetKind: CatalogAssetKind;
  assetType: CatalogAssetType;
  targetPath: string;
  filename: string;
  content: string;
  sizeBytes: number;
  sha256: string;
};

export class CatalogAssetValidationError extends Error {
  code: CatalogAssetErrorCode;
  statusCode: 400 | 403;
  validation: CatalogAssetValidateResponse;
  field?: string;

  constructor(
    code: CatalogAssetErrorCode,
    message: string,
    validation: CatalogAssetValidateResponse,
    statusCode: 400 | 403 = 400,
    field?: string
  ) {
    super(message);
    this.name = "CatalogAssetValidationError";
    this.code = code;
    this.statusCode = statusCode;
    this.validation = validation;
    this.field = field;
  }
}

export class CatalogAssetOverwriteRequiredError extends Error {
  code = "TARGET_EXISTS";
  statusCode = 409;
  validation: CatalogAssetValidateResponse;

  constructor(validation: CatalogAssetValidateResponse) {
    super("目标 YAML 已存在，请确认覆盖后重试。");
    this.name = "CatalogAssetOverwriteRequiredError";
    this.validation = validation;
  }
}

export class CatalogAssetReadError extends Error {
  code: CatalogAssetErrorCode;
  statusCode: 400 | 403 | 404;

  constructor(code: CatalogAssetErrorCode, message: string, statusCode: 400 | 403 | 404 = 400) {
    super(message);
    this.name = "CatalogAssetReadError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function buildTargetRel(connectionId: string, schema: string): string {
  return path.posix.join("semantic-layer", connectionId, "_schema", `${schema}.yaml`);
}

function isSafePathSegment(segment: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(segment);
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

type AssetKindNormalization =
  | { ok: true; assetKind: CatalogAssetKind }
  | { ok: false; code: CatalogAssetErrorCode; message: string };

function normalizeCatalogAssetKind(request: {
  assetKind?: unknown;
  assetType?: unknown;
}): AssetKindNormalization {
  if (request.assetKind !== undefined) {
    if (request.assetKind === "schema_manifest") {
      return { ok: true, assetKind: "schema_manifest" };
    }
    if (request.assetKind === "semantic_overlay" || request.assetKind === "asset_package") {
      return {
        ok: false,
        code: "ASSET_KIND_ROUTE_MISMATCH",
        message: "此入口只接受 Schema Manifest，请切换到对应模块。"
      };
    }
    return {
      ok: false,
      code: "ASSET_KIND_UNSUPPORTED",
      message: `不支持的 assetKind: ${String(request.assetKind)}`
    };
  }

  if (request.assetType !== undefined) {
    if (request.assetType === "schemaManifest") {
      return { ok: true, assetKind: "schema_manifest" };
    }
    return {
      ok: false,
      code: "ASSET_KIND_UNSUPPORTED",
      message: `不支持的 assetType: ${String(request.assetType)}`
    };
  }

  return {
    ok: false,
    code: "ASSET_KIND_REQUIRED",
    message: "请选择要上传的资产类型。"
  };
}

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}
function pad3(value: number): string {
  return value.toString().padStart(3, "0");
}
function formatTimestamp(date: Date): string {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}_` +
    `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}_${pad3(date.getMilliseconds())}`
  );
}

function sanitizeFilename(raw: string): string {
  // Strip any path components the client might try to inject.
  const base = path.basename(raw);
  return base;
}

function hasYamlExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".yaml") || lower.endsWith(".yml");
}

type SchemaNameValidation =
  | { ok: true }
  | { ok: false; code: "SCHEMA_NOT_CONFIGURED" | "UNKNOWN_CONNECTION"; message: string };

async function validateSchemaAgainstConfig(
  projectRoot: string,
  connectionId: string,
  schema: string
): Promise<SchemaNameValidation> {
  const project = await readProject(projectRoot);
  if (!project) {
    return {
      ok: false,
      code: "UNKNOWN_CONNECTION",
      message: "readProject returned undefined"
    };
  }
  const conn = project.connections.find((c) => c.id === connectionId);
  if (!conn) {
    return {
      ok: false,
      code: "UNKNOWN_CONNECTION",
      message: `未在 ktx.yaml 中找到 connection '${connectionId}'`
    };
  }
  if (!conn.schemas.includes(schema)) {
    return {
      ok: false,
      code: "SCHEMA_NOT_CONFIGURED",
      message: `Schema '${schema}' 未在 connection '${connectionId}' 中声明`
    };
  }
  return { ok: true };
}

/**
 * Resolve the real, symlink-free path of the target. We intentionally allow
 * the project root itself to be a symlink, because developers often open a
 * project through a convenient workspace link. Starting at `semantic-layer`,
 * though, every existing path component in the target chain must be a real
 * directory, not a symlink. Validation never creates directories; upload may
 * create the missing tail and then re-run this check.
 *
 * A2 (M31): the anchor is the *content root* semantic layer
 * (`<contentRoot>/semantic-layer/`, default `<projectRoot>/config/semantic-layer/`),
 * not the legacy sibling of `ktx.yaml`. The catalog reload reads the content
 * root; anchoring anywhere else makes uploaded manifests invisible to it.
 */
export async function assertSafeTarget(
  projectRoot: string,
  targetRel: string,
  errors: CatalogAssetError[],
  options: { createParent?: boolean; allowExposure?: boolean } = {}
): Promise<{ safeParentAbs: string; targetAbs: string; exists: boolean } | null> {
  const contentPaths = await resolveContentPaths(projectRoot);
  const targetAbs = path.resolve(contentPaths.configDir, targetRel);
  const targetParentAbs = path.dirname(targetAbs);
  const useExposureAnchor =
    options.allowExposure === true && targetRel.startsWith(`${EXPOSURE_DIR_NAME}/`);
  const anchorAbs = useExposureAnchor ? exposurePath(contentPaths) : contentPaths.semanticLayer;
  const anchorLabel = useExposureAnchor ? EXPOSURE_DIR_NAME : "semantic-layer";

  let anchorLstat = await lstat(anchorAbs).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!anchorLstat) {
    if (options.createParent) {
      // Upload / promote may bootstrap the content-root anchor dir (the server
      // owns the content root; loadContentPaths normally ensures semantic-layer exists).
      await mkdir(anchorAbs, { recursive: true });
      anchorLstat = await lstat(anchorAbs);
    } else {
      errors.push({
        code: "PATH_NOT_ALLOWED",
        message: `内容根缺少 ${anchorLabel} 目录，无法写入目标文件`
      });
      return null;
    }
  }
  if (anchorLstat.isSymbolicLink()) {
    errors.push({
      code: "PATH_NOT_ALLOWED",
      message: `${anchorLabel} 目录是符号链接，拒绝写入`
    });
    return null;
  }

  let realAnchor: string;
  try {
    realAnchor = await realpath(anchorAbs);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      errors.push({
        code: "PATH_NOT_ALLOWED",
        message: `内容根缺少 ${anchorLabel} 目录，无法写入目标文件`
      });
      return null;
    }
    throw error;
  }

  const parentRelToAnchor = path.relative(anchorAbs, targetParentAbs);
  if (parentRelToAnchor.startsWith("..") || path.isAbsolute(parentRelToAnchor)) {
    errors.push({
      code: "PATH_NOT_ALLOWED",
      message: `目标路径不在 ${anchorLabel} 之内`
    });
    return null;
  }

  const parentSegments = parentRelToAnchor
    .split(path.sep)
    .filter((segment) => segment.length > 0);
  let currentAbs = anchorAbs;
  let deepestExistingAbs = anchorAbs;
  for (const segment of parentSegments) {
    currentAbs = path.join(currentAbs, segment);
    const info = await lstat(currentAbs).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) break;
    if (info.isSymbolicLink()) {
      errors.push({
        code: "PATH_NOT_ALLOWED",
        message: "目标目录链路包含符号链接，拒绝写入"
      });
      return null;
    }
    if (!info.isDirectory()) {
      errors.push({
        code: "PATH_NOT_ALLOWED",
        message: "目标父路径中存在非目录节点"
      });
      return null;
    }
    deepestExistingAbs = currentAbs;
  }

  const relative = path.relative(realAnchor, await realpath(deepestExistingAbs));
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    errors.push({
      code: "PATH_NOT_ALLOWED",
      message: `解析后的目标路径不在 ${anchorLabel} 之内`
    });
    return null;
  }

  // Existing target file: must not be a symlink.
  let exists = false;
  try {
    const targetLstat = await lstat(targetAbs);
    exists = true;
    if (targetLstat.isSymbolicLink()) {
      errors.push({
        code: "PATH_NOT_ALLOWED",
        message: "目标 YAML 是符号链接，拒绝覆盖"
      });
      return null;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  if (options.createParent) {
    await mkdir(targetParentAbs, { recursive: true });
    const parentAfterCreate = await lstat(targetParentAbs);
    if (parentAfterCreate.isSymbolicLink() || !parentAfterCreate.isDirectory()) {
      errors.push({
        code: "PATH_NOT_ALLOWED",
        message: "目标父目录创建后不是安全目录"
      });
      return null;
    }
  }

  let safeParentAbs: string;
  try {
    safeParentAbs = await realpath(targetParentAbs);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      safeParentAbs = targetParentAbs;
    } else {
      throw error;
    }
  }

  return { safeParentAbs, targetAbs, exists };
}

type ManifestParseResult =
  | {
      ok: true;
      tables: string[];
      warnings: CatalogAssetWarning[];
    }
  | {
      ok: false;
      code: CatalogAssetErrorCode;
      message: string;
    };

// Short-lived parse cache keyed by SHA-256 of raw YAML so validate -> immediate upload
// (including 5k-table chunks) parses the candidate manifest once instead of twice.
const MANIFEST_VALIDATE_PARSE_CACHE_MAX = 4;
const manifestValidateParseCache = new Map<string, ManifestParseResult>();

async function parseManifest(
  raw: string
): Promise<ManifestParseResult> {
  const key = sha256(raw);
  const cached = manifestValidateParseCache.get(key);
  if (cached) {
    return cached.ok
      ? { ok: true, tables: [...cached.tables], warnings: [...cached.warnings] }
      : { ...cached };
  }
  const computed = await parseManifestUncachedAsync(raw);
  manifestValidateParseCache.set(key, computed);
  if (manifestValidateParseCache.size > MANIFEST_VALIDATE_PARSE_CACHE_MAX) {
    const oldest = manifestValidateParseCache.keys().next().value;
    if (oldest !== undefined) manifestValidateParseCache.delete(oldest);
  }
  return computed.ok
    ? { ok: true, tables: [...computed.tables], warnings: [...computed.warnings] }
    : { ...computed };
}

function buildManifestParseResultFromParts(
  tables: string[],
  tableEntries: Record<string, { table: string }>,
  raw: string
): ManifestParseResult {
  seedManifestParseCache(raw, tableEntries);
  if (tables.length === 0) {
    return {
      ok: true,
      tables: [],
      warnings: [
        {
          code: "EMPTY_MANIFEST",
          message: "manifest 解析成功但未声明任何表，确认后仍可上传"
        }
      ]
    };
  }
  return { ok: true, tables, warnings: [] };
}

async function parseManifestUncachedAsync(
  raw: string
): Promise<ManifestParseResult> {
  if (shouldOffloadYamlParse(raw)) {
    const outcome = await parseManifestOffMainThread(raw);
    if (outcome.status === "yaml_error") {
      return {
        ok: false,
        code: "YAML_PARSE_FAILED",
        message: outcome.message || "YAML 解析失败"
      };
    }
    if (outcome.status === "invalid_manifest") {
      return {
        ok: false,
        code: "INVALID_MANIFEST",
        message: "manifest 顶层必须是 mapping，目前不是合法对象"
      };
    }
    if (outcome.overlayKey) {
      return {
        ok: false,
        code: "OVERLAY_FIELD_IN_MANIFEST",
        message: `业务语义字段 ${outcome.overlayKey} 应写入 semantic overlay，不应写入 Schema Manifest。`
      };
    }
    if (outcome.status === "missing_tables") {
      return {
        ok: false,
        code: "SCHEMA_MANIFEST_EXPECTED",
        message: "这是 semantic overlay 或普通 YAML，不是 Schema Manifest：顶层缺少 `tables` 字段。"
      };
    }
    if (outcome.status === "invalid_tables") {
      return {
        ok: false,
        code: "INVALID_MANIFEST",
        message: "`tables` 必须是 mapping"
      };
    }
    return buildManifestParseResultFromParts(outcome.tableNames, outcome.tableEntries, raw);
  }

  let doc: unknown;
  try {
    doc = parseYaml(raw);
  } catch (error) {
    return {
      ok: false,
      code: "YAML_PARSE_FAILED",
      message: error instanceof Error ? error.message : "YAML 解析失败"
    };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return {
      ok: false,
      code: "INVALID_MANIFEST",
      message: "manifest 顶层必须是 mapping，目前不是合法对象"
    };
  }
  const root = doc as Record<string, unknown>;
  const overlayViolation = findManifestOverlayField(root);
  if (overlayViolation) {
    return {
      ok: false,
      code: "OVERLAY_FIELD_IN_MANIFEST",
      message: manifestOverlayMessage(overlayViolation)
    };
  }
  const tablesNode = root.tables;
  if (tablesNode === undefined) {
    return {
      ok: false,
      code: "SCHEMA_MANIFEST_EXPECTED",
      message: "这是 semantic overlay 或普通 YAML，不是 Schema Manifest：顶层缺少 `tables` 字段。"
    };
  }
  if (tablesNode === null || typeof tablesNode !== "object" || Array.isArray(tablesNode)) {
    return {
      ok: false,
      code: "INVALID_MANIFEST",
      message: "`tables` 必须是 mapping"
    };
  }
  const tablesRecord = tablesNode as Record<string, unknown>;
  const tables = Object.keys(tablesRecord).filter(
    (name) => typeof name === "string" && name.length > 0
  );
  const tableEntries: Record<string, { table: string }> = {};
  for (const [sourceName, def] of Object.entries(tablesRecord)) {
    if (!def || typeof def !== "object" || Array.isArray(def)) continue;
    const table = (def as { table?: unknown }).table;
    if (typeof table !== "string" || !table.trim()) continue;
    tableEntries[sourceName] = { table };
  }
  return buildManifestParseResultFromParts(tables, tableEntries, raw);
}

function buildBaseValidation(
  request: CatalogAssetValidateRequest,
  assetKind: CatalogAssetKind,
  projectRoot: string,
  errors: CatalogAssetError[],
  warnings: CatalogAssetWarning[],
  targetRel: string
): Pick<
  CatalogAssetValidateResponse,
  | "valid"
  | "connectionId"
  | "schema"
  | "assetKind"
  | "assetType"
  | "targetPath"
  | "originalFilename"
  | "sizeBytes"
  | "sha256"
  | "errors"
  | "warnings"
  | "tableNames"
  | "tables"
  | "sourceNameConflicts"
> {
  const sanitized = sanitizeFilename(request.filename);
  if (!sanitized || !hasYamlExtension(sanitized)) {
    errors.push({
      code: "INVALID_FILENAME",
      message: "文件名必须是 .yaml 或 .yml 扩展名"
    });
  }

  const sizeBytes = Buffer.byteLength(request.content, "utf8");
  if (sizeBytes > MAX_BYTES) {
    errors.push({
      code: "FILE_TOO_LARGE",
      message: `文件超过 ${MAX_BYTES / 1024 / 1024} MiB 上限，请减少文件内容后重试。`
    });
  }

  return {
    valid: errors.length === 0,
    connectionId: request.connectionId,
    schema: request.schema,
    assetKind,
    assetType: "schemaManifest",
    targetPath: targetRel,
    originalFilename: sanitized,
    sizeBytes,
    sha256: sha256(request.content),
    errors,
    warnings,
    tableNames: [],
    tables: 0,
    sourceNameConflicts: []
  };
}

function formatPhysicalList(entries: SourceManifestEntry[]): string {
  return entries.map((e) => e.physicalTable).join("、");
}

function entryInvolvesCandidateSchema(
  entry: SourceManifestEntry,
  candidateSchema: string
): boolean {
  return normalizeSourceRef(entry.schema) === normalizeSourceRef(candidateSchema);
}

function buildSourceNameConflictPayload(
  conflict: SourceNameConflict,
  candidateSchema: string,
  suggestedSourceName?: string
): CatalogAssetSourceNameConflict {
  const involvesCandidate = conflict.entries.some((e) =>
    entryInvolvesCandidateSchema(e, candidateSchema)
  );
  const payload: CatalogAssetSourceNameConflict = {
    sourceName: conflict.sourceName,
    entries: conflict.entries.map((e) => ({
      targetPath: e.targetPath,
      schema: e.schema,
      physicalTable: e.physicalTable,
      sourceName: e.sourceName
    })),
    involvesCandidate
  };
  if (involvesCandidate && suggestedSourceName !== undefined) {
    payload.suggestedSourceName = suggestedSourceName;
  }
  return payload;
}

function suggestSourceNameForConflict(
  schema: string,
  conflict: SourceNameConflict,
  allocationRegistry: Awaited<ReturnType<typeof readConnectionSourceManifests>>
): string | undefined {
  const candidateEntry = conflict.entries.find((e) => entryInvolvesCandidateSchema(e, schema));
  if (!candidateEntry) return undefined;
  const bare = physicalTableBareName(candidateEntry.physicalTable);
  if (!bare) return undefined;
  return allocateSourceNames(schema, [bare], allocationRegistry).get(bare);
}

async function appendSourceNameUniquenessChecks(
  projectRoot: string,
  request: CatalogAssetValidateRequest,
  errors: CatalogAssetError[],
  warnings: CatalogAssetWarning[]
): Promise<CatalogAssetSourceNameConflict[]> {
  let finalRegistry: Awaited<ReturnType<typeof readConnectionSourceManifests>>;
  let allocationRegistry: Awaited<ReturnType<typeof readConnectionSourceManifests>> | null = null;
  try {
    finalRegistry = await readConnectionSourceManifests(projectRoot, request.connectionId, {
      schema: request.schema,
      content: request.content
    });
  } catch (error) {
    if (error instanceof SourceNameRegistryError) {
      errors.push({
        code: "INVALID_MANIFEST",
        message: error.message
      });
      return [];
    }
    throw error;
  }

  const conflicts = findSourceNameConflicts(flattenRegistryEntries(finalRegistry));
  const needsAllocation = conflicts.some((conflict) =>
    conflict.entries.some((e) => entryInvolvesCandidateSchema(e, request.schema))
  );
  if (needsAllocation) {
    try {
      // Suggestions allocate against disk (target kept for D2 retention; reserved excludes it).
      allocationRegistry = await readConnectionSourceManifests(projectRoot, request.connectionId);
    } catch (error) {
      if (error instanceof SourceNameRegistryError) {
        errors.push({
          code: "INVALID_MANIFEST",
          message: error.message
        });
        return [];
      }
      throw error;
    }
  }
  const sourceNameConflicts: CatalogAssetSourceNameConflict[] = [];

  for (const conflict of conflicts) {
    const involvesCandidate = conflict.entries.some((e) =>
      entryInvolvesCandidateSchema(e, request.schema)
    );
    const suggested = involvesCandidate && allocationRegistry
      ? suggestSourceNameForConflict(request.schema, conflict, allocationRegistry)
      : undefined;
    sourceNameConflicts.push(
      buildSourceNameConflictPayload(conflict, request.schema, suggested)
    );

    const physicals = formatPhysicalList(conflict.entries);
    if (involvesCandidate) {
      const suggestionText =
        suggested !== undefined
          ? `请重新扫描该 Schema，或将冲突短名改为「${suggested}」后再上传。`
          : "请重新扫描该 Schema 或改用唯一短名后再上传。";
      errors.push({
        code: "DUPLICATE_SOURCE_NAME",
        message: `短名「${conflict.sourceName}」在最终集合中冲突（物理表：${physicals}）。${suggestionText}`
      });
    } else {
      warnings.push({
        code: "PREEXISTING_SOURCE_NAME_CONFLICT",
        message: `连接内已有与本次候选无关的短名冲突「${conflict.sourceName}」（物理表：${physicals}）。可继续上传能减少旧冲突的修复，但运行时 Source Map 在全部消除前仍不可用。`
      });
    }
  }

  return sourceNameConflicts;
}

export async function validateCatalogAsset(
  projectRoot: string,
  request: CatalogAssetValidateRequest
): Promise<CatalogAssetValidateResponse> {
  const errors: CatalogAssetError[] = [];
  const warnings: CatalogAssetWarning[] = [];
  const normalizedKind = normalizeCatalogAssetKind(request);
  const assetKind: CatalogAssetKind = normalizedKind.ok ? normalizedKind.assetKind : "schema_manifest";
  if (!normalizedKind.ok) {
    errors.push({
      code: normalizedKind.code,
      message: normalizedKind.message
    });
  }

  const safeSegments =
    isSafePathSegment(request.connectionId) && isSafePathSegment(request.schema);
  if (!safeSegments) {
    errors.push({
      code: "PATH_NOT_ALLOWED",
      message: "connectionId 与 schema 只能作为安全路径段使用"
    });
  }

  const targetRel = safeSegments
    ? buildTargetRel(request.connectionId, request.schema)
    : "semantic-layer/_invalid/_schema/_invalid.yaml";
  const base = buildBaseValidation(request, assetKind, projectRoot, errors, warnings, targetRel);

  // Configuration checks (connection + schema in ktx.yaml).
  if (errors.length === 0) {
    const configCheck = await validateSchemaAgainstConfig(
      projectRoot,
      request.connectionId,
      request.schema
    );
    if (!configCheck.ok) {
      errors.push({ code: configCheck.code, message: configCheck.message });
    }
  }

  // File / size / extension checks (these short-circuit the manifest parse).
  if (errors.length > 0) {
    return {
      ...base,
      valid: false,
      exists: false,
      tables: 0,
      tableNames: [],
      sourceNameConflicts: []
    };
  }

  // Manifest parse.
  const parsed = await parseManifest(request.content);
  if (!parsed.ok) {
    errors.push({ code: parsed.code, message: parsed.message });
    return {
      ...base,
      valid: false,
      exists: false,
      tables: 0,
      tableNames: [],
      sourceNameConflicts: []
    };
  }

  // Path safety check: compute realpaths, reject symlinks.
  const safety = await assertSafeTarget(projectRoot, targetRel, errors);
  if (!safety) {
    return {
      ...base,
      valid: false,
      exists: false,
      tables: 0,
      tableNames: [],
      sourceNameConflicts: []
    };
  }

  if (safety.exists) {
    warnings.push({
      code: "TARGET_EXISTS",
      message: `目标文件已存在：${targetRel}`
    });
  }

  const sourceNameConflicts = await appendSourceNameUniquenessChecks(
    projectRoot,
    request,
    errors,
    warnings
  );

  if (!errors.length) {
    const issue = await sourceEditIssue(projectRoot,[{targetPath:targetRel,text:request.content}]);
    if (issue) errors.push({code:"INVALID_MANIFEST",message:issue});
  }
  return {
    ...base,
    valid: errors.length === 0,
    exists: safety.exists,
    tables: parsed.tables.length,
    tableNames: parsed.tables,
    warnings: [...warnings, ...parsed.warnings],
    sourceNameConflicts
  };
}

// ─── Audit sidecar helpers ────────────────────────────────────────────────

type SidecarFile = {
  version: 1;
  records: CatalogAssetUploadRecord[];
};

function emptySidecar(): SidecarFile {
  return { version: 1, records: [] };
}

function normalizeSidecar(raw: unknown): SidecarFile {
  if (!raw || typeof raw !== "object") return emptySidecar();
  const obj = raw as { version?: unknown; records?: unknown };
  if (!Array.isArray(obj.records)) return emptySidecar();
  const records: CatalogAssetUploadRecord[] = [];
  for (const item of obj.records) {
    if (item && typeof item === "object") {
      records.push(item as CatalogAssetUploadRecord);
    }
  }
  return { version: 1, records };
}

async function readSidecar(projectRoot: string): Promise<SidecarFile> {
  try {
    const text = await readFile(path.resolve(projectRoot, SIDECAR_REL), "utf8");
    return normalizeSidecar(JSON.parse(text) as unknown);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return emptySidecar();
    }
    throw error;
  }
}

async function appendRecord(
  projectRoot: string,
  record: CatalogAssetUploadRecord
): Promise<SidecarFile> {
  const current = await readSidecar(projectRoot);
  const next: SidecarFile = {
    version: 1,
    records: [...current.records, record].slice(-MAX_RECORDS)
  };
  const abs = path.resolve(projectRoot, SIDECAR_REL);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

function buildLastBySchema(
  records: CatalogAssetUploadRecord[]
): Record<string, CatalogAssetUploadRecord> {
  const out: Record<string, CatalogAssetUploadRecord> = {};
  // records are stored oldest-first; iterate in reverse so the most recent
  // record for each (connection.schema) key wins.
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (!record) continue;
    const key = `${record.connectionId}.${record.schema}`;
    if (!out[key]) out[key] = record;
  }
  return out;
}

export async function readCatalogAssetUploads(
  projectRoot: string
): Promise<CatalogAssetUploadsResponse> {
  const file = await readSidecar(projectRoot);
  const records = file.records.slice(-MAX_RECORDS);
  return {
    records,
    lastBySchema: buildLastBySchema(records)
  };
}

export async function readCatalogSchemaManifest(
  projectRoot: string,
  request: CatalogSchemaManifestReadRequest
): Promise<CatalogSchemaManifestReadResponse> {
  const safeSegments =
    isSafePathSegment(request.connectionId) && isSafePathSegment(request.schema);
  if (!safeSegments) {
    throw new CatalogAssetReadError(
      "PATH_NOT_ALLOWED",
      "connectionId 与 schema 只能作为安全路径段使用",
      403
    );
  }

  const configCheck = await validateSchemaAgainstConfig(
    projectRoot,
    request.connectionId,
    request.schema
  );
  if (!configCheck.ok) {
    throw new CatalogAssetReadError(configCheck.code, configCheck.message, 400);
  }

  const targetPath = buildTargetRel(request.connectionId, request.schema);
  const errors: CatalogAssetError[] = [];
  const safety = await assertSafeTarget(projectRoot, targetPath, errors);
  if (!safety) {
    const first = errors[0];
    throw new CatalogAssetReadError(
      first?.code ?? "PATH_NOT_ALLOWED",
      first?.message ?? "目标路径不安全",
      403
    );
  }
  if (!safety.exists) {
    throw new CatalogAssetReadError(
      "ASSET_NOT_FOUND",
      `未找到 Schema Manifest：${targetPath}`,
      404
    );
  }

  const content = await readFile(safety.targetAbs, "utf8");
  return {
    connectionId: request.connectionId,
    schema: request.schema,
    assetKind: "schema_manifest",
    assetType: "schemaManifest",
    targetPath,
    filename: `${request.schema}.yaml`,
    content,
    sizeBytes: Buffer.byteLength(content, "utf8"),
    sha256: sha256(content)
  };
}

// ─── Upload path ──────────────────────────────────────────────────────────

export type UploadCatalogAssetResult = {
  uploaded: true;
  record: CatalogAssetUploadRecord;
  validation: CatalogAssetValidateResponse;
  reload: CatalogReloadRun;
};

/** REQ-0162 — synthetic reload marker when upload skipped catalog reload. */
export function deferredCatalogReloadRun(
  connectionId: string,
  schema: string
): CatalogReloadRun {
  const now = new Date().toISOString();
  return {
    id: `deferred_${randomUUID()}`,
    status: "deferred",
    startedAt: now,
    finishedAt: now,
    durationMs: 0,
    requestedConnectionId: connectionId,
    requestedSchema: schema,
    connections: 0,
    connectionIds: [],
    configuredSchemas: 0,
    manifestSchemas: 0,
    tables: 0,
    enabledTables: 0,
    warnings: [],
    source: "static-yaml"
  };
}

function rejectInvalidOrUnconfirmedOverwrite(
  validation: CatalogAssetValidateResponse,
  request: CatalogAssetUploadRequest
): void {
  if (!validation.valid) {
    const first = validation.errors[0];
    throw new CatalogAssetValidationError(
      first?.code ?? "INVALID_MANIFEST",
      first?.message ?? "Catalog asset validation failed",
      validation,
      first?.code === "PATH_NOT_ALLOWED" ? 403 : 400
    );
  }
  if (validation.exists && request.confirmOverwrite !== true) {
    throw new CatalogAssetOverwriteRequiredError(validation);
  }
}

export async function uploadCatalogAsset(
  projectRoot: string,
  request: CatalogAssetUploadRequest
): Promise<UploadCatalogAssetResult> {
  // Early validate is feedback only (D7). Authoritative checks run inside the lock.
  const early = await validateCatalogAsset(projectRoot, request);
  rejectInvalidOrUnconfirmedOverwrite(early, request);

  if (__test.beforePublishLock) {
    await __test.beforePublishLock(request);
  }

  // Lucy v0.25 (L25-11 D4) — the manifest upload shares the publish window with the
  // single-table save, the batch import, the manual reindex and the access.yaml writers.
  return withPublishCoordinator(
    "manifest_upload",
    async () => {
      const validation = await validateCatalogAsset(projectRoot, request);
      rejectInvalidOrUnconfirmedOverwrite(validation, request);

      const targetRel = validation.targetPath;
      const errors: CatalogAssetError[] = [];
      const safety = await assertSafeTarget(projectRoot, targetRel, errors, {
        createParent: true
      });
      if (!safety) {
        throw new CatalogAssetValidationError(
          "PATH_NOT_ALLOWED",
          "目标路径在写入前被检测为不安全",
          validation,
          403
        );
      }

      return writeCatalogAssetIntoWindow(projectRoot, request, validation, safety);
    },
    { projectRoot }
  );
}

async function writeCatalogAssetIntoWindow(
  projectRoot: string,
  request: CatalogAssetUploadRequest,
  validation: CatalogAssetValidateResponse,
  safety: { safeParentAbs: string; targetAbs: string }
): Promise<UploadCatalogAssetResult> {
  const targetRel = validation.targetPath;
  const { openPromotingContentRelease, closeContentBatch, updateReleaseRecord } = await import(
    "./semantic-assets.js"
  );
  const { createRecoveryJournal, markRecoveryJournalFilesSaved, readRecoveryJournal, markRecoveryJournalBlocked, latchSemanticRecoveryAdmission } = await import(
    "./semantic-recovery-journal.js"
  );
  const { readOrCreateSemanticInstanceId } = await import("./semantic-release-snapshots.js");
  const opened = await openPromotingContentRelease({
    projectRoot,
    actor: "local-admin",
    targets: [
      {
        targetPath: targetRel,
        assetKind: "manifest",
        expectedNewDigest: createHash("sha256").update(request.content, "utf8").digest("hex"),
        identity: {
          connectionId: request.connectionId,
          schema: request.schema,
          table: request.schema
        }
      }
    ]
  });
  let journal: RecoveryJournal | undefined;
  let stage: ReturnType<typeof registerPublishWriteStage> | undefined;
  let filesSaved = false;
  try {
    journal = await createRecoveryJournal(projectRoot, {
      releaseId: opened.releaseId,
      operationId: opened.releaseId,
      actor: "local-admin",
      instanceId: await readOrCreateSemanticInstanceId(projectRoot),
      onBeforePersist: (constructed) => {
        journal = constructed;
        stage = registerPublishWriteStage(currentProcessPublishHolder()!, { projectRoot, journal: constructed });
      },
      targets: [
        {
          targetPath: targetRel,
          identity: {
            connectionId: request.connectionId,
            schema: request.schema,
            table: request.schema
          },
          newContent: request.content
        }
      ]
    });

    // Atomic write: temp file in the same directory, then rename.
    const tempName = `.${randomUUID()}.upload.tmp`;
    const tempAbs = path.join(safety.safeParentAbs, tempName);
    await writeFile(tempAbs, request.content, "utf8");
    // Ensure the temp file is not a symlink that snuck in.
    try {
      const tempLstat = await lstat(tempAbs);
      if (tempLstat.isSymbolicLink()) {
        throw new CatalogAssetValidationError(
          "PATH_NOT_ALLOWED",
          "临时文件被替换为符号链接",
          validation,
          403
        );
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        // already moved
      } else {
        throw error;
      }
    }
    // Spec 174 §3.2 — the rename bypasses safeWrite; barrier it explicitly (tmp file is ignored).
    // Spec 195 §4 — the scope comes from the target path itself: a Manifest feeds D and P.
    const contentPaths = await resolveContentPaths(projectRoot);
    const scopeContext = scopeContextFor(projectRoot, contentPaths.semanticLayer);
    const targetScopes = scopesForPath(safety.targetAbs, scopeContext);
    await withDisplayWriteBarrier(targetScopes, async () => {
      registerDisplayTouchedPath(safety.targetAbs, targetScopes);
      await rename(tempAbs, safety.targetAbs);
    });

    // A2: ktx still reads the project-root sibling view. Mirror ONLY this
    // manifest — a full four-dir upsert would fail-closed on unrelated
    // permission drift (e.g. scale-baseline wiki owned by the host uid).
    const projectRootReal = await realpath(projectRoot);
    await mirrorContentFileToProjectRoot(projectRootReal, targetRel, request.content);

    // P1-70: prove the sibling bytes, not just that the write call returned.
    const expectedDigest = createHash("sha256").update(request.content, "utf8").digest("hex");
    const mirrorAbs = path.resolve(projectRootReal, targetRel);
    const [targetBytes, mirrorBytes, mirrorInfo] = await Promise.all([
      readFile(safety.targetAbs), readFile(mirrorAbs), lstat(mirrorAbs)
    ]);
    if (mirrorInfo.isSymbolicLink() || [targetBytes, mirrorBytes].some((bytes) =>
      createHash("sha256").update(bytes).digest("hex") !== expectedDigest)) {
      throw new Error("Manifest write or runtime mirror digest could not be verified");
    }
    const marked = await markRecoveryJournalFilesSaved(projectRoot, journal.journalId);
    const persisted = await readRecoveryJournal(projectRoot, journal.journalId);
    if (!marked || marked.journalId !== journal.journalId || marked.phase !== "files_saved"
      || !persisted || persisted.phase !== "files_saved" || persisted.status !== "open"
      || persisted.recoveryRequired) throw new Error("Manifest files-saved journal was not persisted");
    if (!stage) throw new Error("Manifest owner stage is missing");
    filesSaved = true;
    stage.filesSaved(); // Actual write/mirror stage ends BEFORE catalog/audit/reload.

    // Audit record (no YAML content).
    const createdAt = new Date();
    const id = `up_${formatTimestamp(createdAt)}`;
    const record: CatalogAssetUploadRecord = {
      id,
      createdAt: createdAt.toISOString(),
      connectionId: validation.connectionId,
      schema: validation.schema,
      assetKind: validation.assetKind,
      assetType: validation.assetType,
      targetPath: targetRel,
      originalFilename: validation.originalFilename,
      sizeBytes: validation.sizeBytes,
      sha256: validation.sha256,
      tables: validation.tables,
      overwritten: validation.exists,
      warnings: validation.warnings
    };

    // Static catalog reload so the rest of the UI sees the new manifest.
    // REQ-0162：中间分批可 defer，末次再 reload，避免 N 次全连接屏障。
    const reload: CatalogReloadRun = request.deferCatalogReload === true
      ? deferredCatalogReloadRun(validation.connectionId, validation.schema)
      : await reloadCatalog(projectRoot, {
          connectionId: validation.connectionId,
          schema: validation.schema
        });
    const finalRecord: CatalogAssetUploadRecord = {
      ...record,
      ...(reload.status === "deferred" ? {} : { reloadRunId: reload.id })
    };
    await appendRecord(projectRoot, finalRecord);
    // L25-15 — the batch has to reach a terminal state inside the publish
    // window. A record left at `promoting` blocks every later content write.
    await closeContentBatch(projectRoot, {
        releaseId: opened.releaseId,
        attemptId: opened.attemptId,
        actor: "local-admin",
        journalId: journal.journalId,
        changeType: "manifest_upload_terminal",
        source: "catalog_asset_upload_api",
        targetId: targetRel,
        operation: "upload_terminal",
        newSummary: {
          connectionId: validation.connectionId,
          schema: validation.schema,
          tableCount: validation.tables
        }
      });

    return {
      uploaded: true,
      record: finalRecord,
      validation,
      reload
    };
  } catch (error) {
    if (!filesSaved && journal) {
      // Unknown/partial bytes remain closed; never promote a timer to success.
      await markRecoveryJournalBlocked(projectRoot, journal.journalId, "manifest_write_failed")
        .catch(() => { latchSemanticRecoveryAdmission(); });
    }
    await updateReleaseRecord(projectRoot, opened.releaseId, {
      status: "promote_failed", activationStatus: "unconfirmed", recoveryRequired: !filesSaved
    }).catch(() => undefined);
    // Every awaited write/repair above is terminal. Readers never retire this owner.
    if (!filesSaved) stage?.failed();
    throw error;
  }

}

// Surface internal helpers for tests; do not export from any user-facing
// module path. Kept exported from this file because vitest tests are colocated
// under server/__tests__ and can import them directly.
export const __test = {
  buildTargetRel,
  sha256,
  formatTimestamp,
  MAX_BYTES,
  MAX_RECORDS,
  SIDECAR_REL,
  /** Test-only barrier between early validate and publish-lock acquisition (SC-04). */
  beforePublishLock: null as null | ((request: CatalogAssetUploadRequest) => Promise<void>)
};
