/**
 * REQ-0377 — compile administration core (T3).
 *
 * Server-side preview / confirmation / readback helpers for the admin Role API
 * (`POST /api/admin/roles`, `PATCH /api/admin/roles/:roleId`,
 * `GET /api/admin/roles/:roleId`). No new HTTP routes, no live database
 * probing: definitions come from published semantic manifests/overlays and the
 * v2 object-types base-table evidence sidecar only.
 *
 * Security properties:
 *  - clients NEVER submit `compileDisclosure`; it is computed server-side;
 *  - preview tokens are stored server-side, single-operator, single-role,
 *    single-candidate, TTL ≤ 300s and consumed on commit;
 *  - preview plaintext (formulas, physical identifiers, constants) is never
 *    logged;
 *  - permission checks run before any preview content is produced.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { resolveContentPaths } from "../paths.js";
import { managedExecution, servingSemanticDir } from "../semantic-execution-root.js";
import { readConnections } from "../project.js";
import { readOrCreateSemanticInstanceId } from "../semantic-release-snapshots.js";
import { readCompileEvidenceSnapshot } from "../object-types-sidecar.js";
import type { CompileBaseTableEvidence } from "../object-types-sidecar.js";
import {
  evaluateBaseTableEvidence,
  resolveCompileTargetRouting,
  type CompileDialect
} from "./evidence.js";
import {
  canonicalCompileJson,
  compileSourceKey,
  computeCompileDefinitionDigest,
  confirmCompileDisclosureSource,
  createCompileDisclosure,
  evaluateCompileDisclosureBinding,
  evaluateCompileRowDisclosure,
  getCompileDisclosureRecord,
  revokeCompileDisclosureSource,
  type CompileDefinitionColumn,
  type CompileDefinitionMeasure,
  type CompileDisclosableRowPredicate,
  type CompileDisclosure,
  type CompileDisclosureSourceRecord
} from "./disclosure.js";
import {
  acknowledgeCompileSourceConfirmation,
  checkCompileConfirmationInvalidation,
  clearCompileSourceAcknowledgment,
  getCompileSourceInvalidationFact
} from "./invalidation.js";
import {
  DATA_QUERY_COMPILE_TOOL
} from "./constants.js";
import {
  COMPILE_PREVIEW_TOKEN_PREFIX,
  COMPILE_PREVIEW_TTL_MS,
  configureCompilePreviewStoreForTests,
  deleteCompilePreviewToken,
  getCompilePreviewTokenRecord,
  issueCompilePreviewToken,
  markCompilePreviewTokenConsumed,
  previewStoreNow,
  resetCompilePreviewStoreForTests,
  compileOperationContentHash,
  lookupCompileOperationReplay,
  recordCompileOperationReceipt,
  resetCompileOperationReceiptsForTests,
  type CompilePreviewTokenRecord
} from "./preview-token.js";

export {
  COMPILE_PREVIEW_TOKEN_PREFIX,
  COMPILE_PREVIEW_TTL_MS,
  configureCompilePreviewStoreForTests,
  getCompilePreviewTokenRecord,
  issueCompilePreviewToken,
  markCompilePreviewTokenConsumed,
  resetCompilePreviewStoreForTests,
  compileOperationContentHash,
  lookupCompileOperationReplay,
  recordCompileOperationReceipt,
  resetCompileOperationReceiptsForTests,
  type CompilePreviewTokenRecord
};
import {
  previewRolePermissionsForAdmin,
  type EffectiveSource,
  type EffectivePermissions
} from "../proxy/acl.js";
import { normalizeRef } from "../proxy/row-policy-catalog.js";
import { splitCatalogDatabase } from "../catalog-database.js";
import type { ConnectionInfo } from "../model.js";
import type { YamlAccessConfig, YamlRole } from "../admin/access-config.js";
import type { FastifyRequest } from "fastify";
import { effectiveDuty, dutyState } from "../auth/duty-policy.js";
import { dutyEndpoints, type DutyEndpoint } from "../auth/duty-registry.js";
import { matchesDuty } from "../auth/duty-policy.js";
import { loadAdminsConfig } from "../auth/admins-store.js";

// ─── Public types ─────────────────────────────────────────────────────────────

export interface CompileSourceRef {
  connectionId: string;
  sourceName: string;
}

export type CompileIntentAction = "grant" | "refresh" | "revoke";

export interface CompileIntent {
  action: CompileIntentAction;
  sources: CompileSourceRef[];
}

export interface CompileConfirmationSourceInput {
  connectionId: string;
  sourceName: string;
  definitionDigest?: string;
}

export interface CompileConfirmation {
  accepted: true;
  sources: CompileConfirmationSourceInput[];
}

export interface CompilePreviewPhysicalMapping {
  engine: CompileDialect;
  instanceId: string;
  catalog: string | null;
  database: string;
  table: string;
  tableType: string;
  evidenceKind: CompileBaseTableEvidence["evidenceKind"];
  routingMarker: string;
  physicalTable: string;
}

export interface CompilePreviewFormula {
  name: string;
  column: string;
  aggregation: "SUM";
}

export interface CompilePreviewColumn {
  name: string;
  type: string;
}

export interface CompilePreviewItem {
  connectionId: string;
  sourceName: string;
  physicalMapping: CompilePreviewPhysicalMapping | null;
  formulas: CompilePreviewFormula[];
  visibleColumns: CompilePreviewColumn[];
  disclosableRowPredicate: CompileDisclosableRowPredicate | null;
  definitionDigest: string | null;
  status: "valid" | "stale" | "unavailable";
  recoverableReason?: string;
}

export interface CompileStatusItem {
  connectionId: string;
  sourceName: string;
  status: "valid" | "stale" | "unavailable";
  recoverableReason?: string;
  confirmedAt?: string;
  grantRevision?: number;
  definitionDigest?: string;
}

export interface CompilePreviewSuccess {
  ok: true;
  compileIntent: CompileIntent;
  previewToken: string;
  baseObjectVersion: string;
  compileInputsDigest: string;
  expiresAt: string;
  compilePreview: CompilePreviewItem[];
}

export type CompileErrorCode =
  | "COMPILE_SOURCE_NOT_CONCRETE"
  | "COMPILE_INTENT_INVALID"
  | "COMPILE_INTENT_REQUIRED"
  | "COMPILE_CONFIRMATION_REQUIRED"
  | "COMPILE_CONFIRMATION_INVALID"
  | "COMPILE_PREVIEW_TOKEN_INVALID"
  | "COMPILE_PREVIEW_EXPIRED"
  | "COMPILE_PREVIEW_CONSUMED"
  | "COMPILE_PREVIEW_CONFLICT"
  | "COMPILE_DIGEST_MISMATCH"
  | "COMPILE_REFRESH_REQUIRED"
  | "COMPILE_PERMISSION_REQUIRED"
  | "COMPILE_DISCLOSURE_FORBIDDEN"
  | "COMPILE_STRIPPED_EMPTY_TOOLS"
  | "COMPILE_UNAVAILABLE"
  | "COMPILE_UNSUPPORTED";

export type CompileAdminError = {
  ok: false;
  status: number;
  code: CompileErrorCode;
  message: string;
  detail?: Record<string, unknown>;
};

function fail(
  status: number,
  code: CompileErrorCode,
  message: string,
  detail?: Record<string, unknown>
): CompileAdminError {
  return { ok: false, status, code, message, ...(detail ? { detail } : {}) };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// ─── Parsing client inputs ────────────────────────────────────────────────────

export function parseCompileIntent(
  raw: unknown
): { ok: true; value: CompileIntent } | { ok: false; error: CompileAdminError } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: fail(400, "COMPILE_INTENT_INVALID", "compileIntent 必须是对象。") };
  }
  for (const key of Object.keys(raw)) {
    if (key !== "action" && key !== "sources") {
      return { ok: false, error: fail(400, "COMPILE_INTENT_INVALID", `compileIntent.${key} 不允许。`) };
    }
  }
  const action = raw.action;
  if (action !== "grant" && action !== "refresh" && action !== "revoke") {
    return {
      ok: false,
      error: fail(400, "COMPILE_INTENT_INVALID", "compileIntent.action 必须是 grant、refresh 或 revoke。")
    };
  }
  if (!Array.isArray(raw.sources) || raw.sources.length === 0) {
    return {
      ok: false,
      error: fail(400, "COMPILE_INTENT_INVALID", "compileIntent.sources 必须是非空来源数组。")
    };
  }
  const seen = new Set<string>();
  const sources: CompileSourceRef[] = [];
  for (const item of raw.sources) {
    if (!isPlainObject(item)) {
      return { ok: false, error: fail(400, "COMPILE_INTENT_INVALID", "compileIntent.sources 项必须是对象。") };
    }
    for (const key of Object.keys(item)) {
      if (key !== "connectionId" && key !== "sourceName") {
        return { ok: false, error: fail(400, "COMPILE_INTENT_INVALID", `compileIntent.sources 项不允许字段 ${key}。`) };
      }
    }
    if (typeof item.connectionId !== "string" || !item.connectionId.trim()) {
      return { ok: false, error: fail(400, "COMPILE_INTENT_INVALID", "compileIntent.sources.connectionId 必填。") };
    }
    if (typeof item.sourceName !== "string" || !item.sourceName.trim()) {
      return { ok: false, error: fail(400, "COMPILE_INTENT_INVALID", "compileIntent.sources.sourceName 必填。") };
    }
    const connectionId = item.connectionId.trim();
    const sourceName = item.sourceName.trim();
    const key = compileSourceKey(connectionId, sourceName);
    if (seen.has(key)) {
      return { ok: false, error: fail(400, "COMPILE_INTENT_INVALID", "compileIntent.sources 不允许重复来源。") };
    }
    seen.add(key);
    sources.push({ connectionId, sourceName });
  }
  return { ok: true, value: { action, sources } };
}

export function parseCompileConfirmation(
  raw: unknown
): { ok: true; value: CompileConfirmation } | { ok: false; error: CompileAdminError } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_REQUIRED", "compileConfirmation 缺失或不是对象。") };
  }
  for (const key of Object.keys(raw)) {
    if (key !== "accepted" && key !== "sources") {
      return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", `compileConfirmation.${key} 不允许。`) };
    }
  }
  if (raw.accepted !== true) {
    return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", "compileConfirmation.accepted 必须为 true。") };
  }
  if (!Array.isArray(raw.sources) || raw.sources.length === 0) {
    return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", "compileConfirmation.sources 必须是非空数组。") };
  }
  const seen = new Set<string>();
  const sources: CompileConfirmationSourceInput[] = [];
  for (const item of raw.sources) {
    if (!isPlainObject(item)) {
      return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", "compileConfirmation.sources 项必须是对象。") };
    }
    for (const key of Object.keys(item)) {
      if (key !== "connectionId" && key !== "sourceName" && key !== "definitionDigest") {
        return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", `compileConfirmation.sources 项不允许字段 ${key}。`) };
      }
    }
    if (typeof item.connectionId !== "string" || !item.connectionId.trim()) {
      return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", "compileConfirmation.sources.connectionId 必填。") };
    }
    if (typeof item.sourceName !== "string" || !item.sourceName.trim()) {
      return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", "compileConfirmation.sources.sourceName 必填。") };
    }
    if (item.definitionDigest !== undefined) {
      if (typeof item.definitionDigest !== "string" || !/^[0-9a-f]{64}$/.test(item.definitionDigest)) {
        return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", "definitionDigest 必须是 SHA-256 十六进制摘要。") };
      }
    }
    const connectionId = item.connectionId.trim();
    const sourceName = item.sourceName.trim();
    const key = compileSourceKey(connectionId, sourceName);
    if (seen.has(key)) {
      return { ok: false, error: fail(400, "COMPILE_CONFIRMATION_INVALID", "compileConfirmation.sources 不允许重复来源。") };
    }
    seen.add(key);
    sources.push({
      connectionId,
      sourceName,
      ...(typeof item.definitionDigest === "string" ? { definitionDigest: item.definitionDigest } : {})
    });
  }
  return { ok: true, value: { accepted: true, sources } };
}

/** Reject any client-submitted `compileDisclosure` anywhere in role/patch. */
export function rejectClientCompileDisclosure(payload: unknown): CompileAdminError | undefined {
  const visit = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(visit);
    if (!isPlainObject(value)) return false;
    if (Object.prototype.hasOwnProperty.call(value, "compileDisclosure")) return true;
    return Object.values(value).some(visit);
  };
  if (visit(payload)) {
    return fail(400, "COMPILE_DISCLOSURE_FORBIDDEN", "客户端不得提交或覆盖 compileDisclosure 绑定内容。");
  }
  return undefined;
}

// ─── Role concrete sources ────────────────────────────────────────────────────

export type ConcreteRoleSourcesResult =
  | { ok: true; sources: CompileSourceRef[]; byKey: Map<string, { connectionId: string; sourceName: string; schema: string }> }
  | { ok: false; error: CompileAdminError };

/**
 * Validate the role's selector shape and enumerate its exact concrete source
 * set. `catalog_bound`, prefix, whole-schema, `*` and mixed selectors are all
 * rejected (400) without implicit trimming.
 */
export function computeRoleConcreteSources(role: YamlRole | null | undefined): ConcreteRoleSourcesResult {
  const allow = role?.allow;
  if (!allow) {
    return { ok: true, sources: [], byKey: new Map() };
  }
  if (allow.source_scope === "catalog_bound") {
    return {
      ok: false,
      error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "SQL 编译需要显式具体来源，不接受 catalog_bound 范围。")
    };
  }
  const connections = allow.connections ?? [];
  if (connections.length === 0 || connections.some((id) => typeof id !== "string" || !id.trim() || id.trim() === "*")) {
    return {
      ok: false,
      error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "SQL 编译需要显式具体连接（不允许通配符）。")
    };
  }
  const selectors = allow.tableSelectors ?? [];
  if (selectors.length === 0) {
    return {
      ok: false,
      error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "SQL 编译需要至少一个显式具体来源。")
    };
  }
  const sources: CompileSourceRef[] = [];
  const byKey = new Map<string, { connectionId: string; sourceName: string; schema: string }>();
  for (const selector of selectors) {
    if (!selector || typeof selector !== "object") {
      return { ok: false, error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "选择器形状非法。") };
    }
    if ("prefix" in selector && selector.prefix !== undefined) {
      return { ok: false, error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "SQL 编译不接受前缀选择器。") };
    }
    const connectionId = typeof selector.connection === "string" ? selector.connection.trim() : "";
    if (!connectionId || connectionId === "*") {
      return { ok: false, error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "选择器必须显式指定连接。") };
    }
    if (!connections.includes(connectionId)) {
      return {
        ok: false,
        error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", `选择器连接 ${connectionId} 未在 allow.connections 声明。`)
      };
    }
    if (!("names" in selector) || !Array.isArray(selector.names) || selector.names.length === 0) {
      return { ok: false, error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "SQL 编译不接受整 schema 选择器。") };
    }
    const schema = typeof selector.schema === "string" ? selector.schema.trim() : "";
    if (!schema) {
      return { ok: false, error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "选择器 schema 必填。") };
    }
    for (const rawName of selector.names) {
      const sourceName = typeof rawName === "string" ? rawName.trim() : "";
      if (!sourceName || sourceName.includes("*")) {
        return { ok: false, error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "SQL 编译不接受通配符或空来源名。") };
      }
      const key = compileSourceKey(connectionId, sourceName);
      const existing = byKey.get(key);
      if (existing) {
        if (normalizeRef(existing.schema) !== normalizeRef(schema)) {
          return {
            ok: false,
            error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "同一来源键出现在多个 schema 中选择器。")
          };
        }
        continue;
      }
      const entry = { connectionId, sourceName, schema };
      byKey.set(key, entry);
      sources.push({ connectionId, sourceName });
    }
  }
  if (sources.length === 0) {
    return { ok: false, error: fail(400, "COMPILE_SOURCE_NOT_CONCRETE", "SQL 编译需要至少一个显式具体来源。") };
  }
  return { ok: true, sources, byKey };
}

function intentHasIntent(body: Record<string, unknown>): boolean {
  return body.compileIntent !== undefined && body.compileIntent !== null;
}

// ─── Permission check ─────────────────────────────────────────────────────────

/**
 * Compile preview/confirmation requires the operator to hold BOTH role
 * management authority and definition-view authority for the target scope.
 * Open mode / owner admins satisfy both; non-owner operators are refused with
 * 403 unless an enforced duty grant explicitly covers both. No preview content
 * is ever produced before this check passes.
 */
export async function checkCompileAdminPermission(input: {
  request: FastifyRequest;
  projectRoot: string;
  method: string;
  routeTemplate: string;
  sources: readonly CompileSourceRef[];
}): Promise<{ ok: true } | { ok: false; error: CompileAdminError }> {
  const ctx = input.request.lucyAdmin;
  // Route-level tests without the auth hook: no admin context attached.
  if (!ctx) return { ok: true };
  if (ctx.authMode === "open") return { ok: true };
  const admin = ctx.admin;
  if (!admin || admin.enabled === false) {
    return {
      ok: false,
      error: fail(403, "COMPILE_PERMISSION_REQUIRED", "当前管理身份无权管理 SQL 编译授权。")
    };
  }
  if (admin.role === "owner") return { ok: true };
  // Non-owner operator: only an enforced duty grant covering BOTH the role
  // management endpoint and definition view on every target source may proceed.
  try {
    const config = await loadAdminsConfig({ projectRoot: input.projectRoot, fresh: true });
    const policy = effectiveDuty(dutyState(config));
    if (policy.mode !== "enforced") {
      return {
        ok: false,
        error: fail(403, "COMPILE_PERMISSION_REQUIRED", "仅所有者或具备定义查看授权的管理者可授予 SQL 编译。")
      };
    }
    const uid = ctx.session?.uid ?? admin.account_uid ?? "";
    const roleMgmt = dutyEndpoints.get(`${input.method} ${input.routeTemplate}`);
    const definitionView = dutyEndpoints.get("GET /api/sources/:conn/:schema/:table");
    if (!uid || !roleMgmt || !definitionView) {
      return {
        ok: false,
        error: fail(403, "COMPILE_PERMISSION_REQUIRED", "当前管理身份无权管理 SQL 编译授权。")
      };
    }
    if (!matchesDuty(policy.duty_grants, uid, roleMgmt as DutyEndpoint)) {
      return {
        ok: false,
        error: fail(403, "COMPILE_PERMISSION_REQUIRED", "当前管理身份无此角色的管理权限。")
      };
    }
    for (const source of input.sources) {
      if (
        !matchesDuty(policy.duty_grants, uid, {
          ...definitionView,
          connection_id: source.connectionId
        } as DutyEndpoint)
      ) {
        return {
          ok: false,
          error: fail(403, "COMPILE_PERMISSION_REQUIRED", "当前管理身份无目标范围的定义查看权限。")
        };
      }
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: fail(403, "COMPILE_PERMISSION_REQUIRED", "无法核验管理权限，已拒绝 SQL 编译操作。")
    };
  }
}

// ─── Semantic definition + evidence loading ──────────────────────────────────

const MONOTONIC_LIMIT_RE = /^\s*sum\s*\(\s*(?:`([A-Za-z_][A-Za-z0-9_]*)`|([A-Za-z_][A-Za-z0-9_]*))\s*\)\s*$/i;

export interface LoadedSemanticSource {
  ok: true;
  physicalTableRaw: string;
  tableShapeUnsupported: boolean;
  columns: CompileDefinitionColumn[];
  directVisibleColumns: CompilePreviewColumn[];
  measures: CompileDefinitionMeasure[];
  formulas: CompilePreviewFormula[];
  partitionKeys: CompileBaseTableEvidence["partitionKeys"];
  /** Non-empty grain column list (visible base columns) for the KTX bridge source. */
  grain: string[];
}

export type SemanticSourceLoadResult =
  | LoadedSemanticSource
  | { ok: false; reason: "unavailable" | "unsupported"; detail: string };

function rawColumnType(raw: Record<string, unknown>): string {
  const value = raw.type ?? raw.data_type ?? raw.dataType ?? raw.sql_type ?? raw.sqlType;
  return typeof value === "string" ? value.trim() : "";
}

function columnIsHidden(raw: Record<string, unknown>): boolean {
  const visibility = typeof raw.visibility === "string" ? raw.visibility.trim().toLowerCase() : "";
  if (visibility === "hidden" || visibility === "internal" || visibility === "private") return true;
  if (raw.hidden === true || raw.exposed === false || raw.visible === false) return true;
  return false;
}

function directSumColumnOf(expr: unknown): string | null {
  if (typeof expr !== "string") return null;
  if (/\bdistinct\b/i.test(expr)) return null;
  const match = MONOTONIC_LIMIT_RE.exec(expr);
  if (!match) return null;
  return (match[1] ?? match[2] ?? "").trim() || null;
}

async function readManifestTableDefinition(
  semanticLayer: string,
  connectionId: string,
  schema: string,
  sourceName: string
): Promise<
  | { ok: true; tableDef: Record<string, unknown>; overlay: Record<string, unknown> }
  | { ok: false; reason: "unavailable" | "unsupported"; detail: string }
> {
  const schemaDir = path.join(semanticLayer, connectionId, "_schema");
  let entries: string[];
  try {
    entries = await readdir(schemaDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return {
      ok: false,
      reason: "unavailable",
      detail: code === "ENOENT" ? "schema_manifest_missing" : "schema_manifest_unreadable"
    };
  }
  const target = `${schema.toLowerCase()}.yaml`;
  const manifestFile = entries.find((entry) => entry.toLowerCase() === target);
  if (!manifestFile) {
    return { ok: false, reason: "unavailable", detail: "schema_manifest_missing" };
  }
  let parsed: unknown;
  try {
    parsed = parse(await readFile(path.join(schemaDir, manifestFile), "utf-8"));
  } catch {
    return { ok: false, reason: "unavailable", detail: "schema_manifest_unreadable" };
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.tables)) {
    return { ok: false, reason: "unavailable", detail: "schema_manifest_invalid" };
  }
  const tables = parsed.tables as Record<string, unknown>;
  let tableDef: unknown = tables[sourceName];
  if (tableDef === undefined) {
    const normalized = normalizeRef(sourceName);
    const found = Object.entries(tables).find(([key]) => normalizeRef(key) === normalized);
    tableDef = found?.[1];
  }
  if (!isPlainObject(tableDef)) {
    return { ok: false, reason: "unavailable", detail: "source_definition_missing" };
  }
  let overlay: Record<string, unknown> = {};
  try {
    const overlayRaw = await readFile(path.join(semanticLayer, connectionId, `${sourceName}.yaml`), "utf-8");
    const overlayParsed = parse(overlayRaw);
    if (isPlainObject(overlayParsed)) overlay = overlayParsed;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== "ENOENT") {
      return { ok: false, reason: "unavailable", detail: "overlay_unreadable" };
    }
  }
  return { ok: true, tableDef, overlay };
}

export async function loadSemanticSourceForCompile(
  projectRoot: string,
  connectionId: string,
  schema: string,
  sourceName: string
): Promise<SemanticSourceLoadResult> {
  const contentPaths = await resolveContentPaths(projectRoot);
  const semanticLayer = managedExecution()
    ? await servingSemanticDir(projectRoot, contentPaths.semanticLayer)
    : contentPaths.semanticLayer;
  const manifest = await readManifestTableDefinition(semanticLayer, connectionId, schema, sourceName);
  if (!manifest.ok) return manifest;
  const { tableDef, overlay } = manifest;
  const physicalTableRaw = typeof tableDef.table === "string" ? tableDef.table.trim() : "";
  if (!physicalTableRaw) {
    return { ok: false, reason: "unavailable", detail: "physical_table_missing" };
  }
  const tableMeta = isPlainObject(tableDef.table) ? tableDef.table : {};
  const tableShapeUnsupported =
    tableDef.view === true ||
    tableDef.is_view === true ||
    tableDef.isView === true ||
    tableDef.is_expression === true ||
    tableDef.isExpression === true ||
    tableDef.type === "view" ||
    tableDef.type === "VIEW" ||
    Boolean(tableDef.custom_sql) ||
    Boolean(tableDef.customSql) ||
    Boolean(tableMeta.customSql) ||
    Boolean(tableMeta.isView) ||
    Boolean(tableMeta.isExpression);

  const rawColumns = Array.isArray(tableDef.columns) ? tableDef.columns.filter(isPlainObject) : null;
  if (!rawColumns) {
    return { ok: false, reason: "unavailable", detail: "columns_missing" };
  }
  const columns: CompileDefinitionColumn[] = [];
  const directVisibleColumns: CompilePreviewColumn[] = [];
  const directColumnNames = new Set<string>();
  for (const raw of rawColumns) {
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name) continue;
    const type = rawColumnType(raw);
    const hidden = columnIsHidden(raw) || typeof raw.expr === "string" && raw.expr.trim() !== "" && raw.expr.trim().toLowerCase() !== name.toLowerCase();
    columns.push({ name, type, visible: !hidden });
    directColumnNames.add(name);
    if (!hidden) directVisibleColumns.push({ name, type });
  }
  if (columns.length === 0) {
    return { ok: false, reason: "unavailable", detail: "columns_empty" };
  }

  const rawMeasures: unknown[] = [];
  if (Array.isArray(overlay.measures)) rawMeasures.push(...overlay.measures);
  if (Array.isArray(tableDef.measures)) rawMeasures.push(...tableDef.measures);
  const measures: CompileDefinitionMeasure[] = [];
  const formulas: CompilePreviewFormula[] = [];
  const seenMeasureNames = new Set<string>();
  for (const raw of rawMeasures) {
    if (!isPlainObject(raw)) continue;
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name || seenMeasureNames.has(name)) continue;
    seenMeasureNames.add(name);
    const expr = raw.expr ?? raw.expression ?? raw.formula;
    const column = directSumColumnOf(expr);
    if (!column || !directColumnNames.has(column)) continue;
    const visible = directVisibleColumns.some((col) => col.name === column);
    const hasHiddenDeps =
      (Array.isArray(raw.hiddenDependencies) && raw.hiddenDependencies.length > 0) ||
      (Array.isArray(raw.dependsOn) && raw.dependsOn.some((dep) => typeof dep === "string" && !directColumnNames.has(dep)));
    if (raw.filter !== undefined && raw.filter !== null && raw.filter !== "") continue;
    if (raw.distinct === true) continue;
    measures.push({
      name,
      column,
      aggregation: "SUM",
      partitionSemantics: null
    });
    if (visible && !hasHiddenDeps) {
      formulas.push({ name, column, aggregation: "SUM" });
    }
  }
  measures.sort((a, b) => a.name.localeCompare(b.name) || a.column.localeCompare(b.column));
  formulas.sort((a, b) => a.name.localeCompare(b.name));

  // The KTX semantic contract requires a non-empty grain. Prefer the
  // published grain, then manifest primary-key columns, then the first
  // visible direct column; every grain entry must be a visible base column.
  const visibleNames = new Set(directVisibleColumns.map((col) => col.name));
  const publishedGrain = Array.isArray(overlay.grain)
    ? overlay.grain
    : Array.isArray(tableDef.grain)
      ? tableDef.grain
      : [];
  let grain = publishedGrain
    .filter((entry): entry is string => typeof entry === "string" && visibleNames.has(entry));
  if (grain.length === 0) {
    grain = rawColumns
      .filter((raw) => raw.pk === true || raw.primary_key === true)
      .map((raw) => (typeof raw.name === "string" ? raw.name.trim() : ""))
      .filter((name) => name.length > 0 && visibleNames.has(name));
  }
  if (grain.length === 0 && directVisibleColumns.length > 0) {
    grain = [directVisibleColumns[0]!.name];
  }

  return {
    ok: true,
    physicalTableRaw,
    tableShapeUnsupported,
    columns,
    directVisibleColumns,
    measures,
    formulas,
    partitionKeys: [],
    grain: Array.from(new Set(grain))
  };
}

function physicalSegments(physicalTableRaw: string, bindingSchema: string): {
  catalog: string | null;
  schema: string;
  table: string;
} {
  const parts = physicalTableRaw.split(".").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 3) {
    return { catalog: parts[0]!, schema: parts[1]!, table: parts.slice(2).join(".") };
  }
  if (parts.length === 2) {
    return { catalog: null, schema: parts[0]!, table: parts[1]! };
  }
  return { catalog: null, schema: bindingSchema, table: parts[0] ?? physicalTableRaw };
}

function compileCatalogForConnection(connection: ConnectionInfo): string | null {
  const engine = (connection.engine ?? "").trim().toLowerCase();
  if (engine === "doris" || engine === "apache-doris") {
    const split = splitCatalogDatabase(connection.database);
    return connection.catalog?.trim() || split?.catalog || "internal";
  }
  return "";
}

interface ResolvedSourcePreview {
  ok: true;
  item: CompilePreviewItem;
  inputs: { definitionDigest: string; evidenceSyncSeq: number; evidenceObservedAt: string };
  requireConfirmation: boolean;
}

type ResolvedSourcePreviewResult =
  | ResolvedSourcePreview
  | { ok: false; error: CompileAdminError };

async function resolveSourcePreview(input: {
  projectRoot: string;
  roleId: string;
  source: CompileSourceRef;
  connection: ConnectionInfo | undefined;
  binding: { schema: string; sourceName: string; rowGrant?: { kind: string; [key: string]: unknown } } | undefined;
  finalRowGrant: unknown;
  existingRecord: CompileDisclosureSourceRecord | undefined;
}): Promise<ResolvedSourcePreviewResult> {
  const { projectRoot, roleId, source, connection, binding, existingRecord } = input;
  if (!connection) {
    return {
      ok: false,
      error: fail(503, "COMPILE_UNAVAILABLE", `连接 ${source.connectionId} 的定义不可用。`, {
        connectionId: source.connectionId,
        sourceName: source.sourceName
      })
    };
  }
  const bindingSchema = binding?.schema ?? "";
  if (!bindingSchema) {
    return {
      ok: false,
      error: fail(400, "COMPILE_UNSUPPORTED", "无法为来源解析具体 schema。", {
        connectionId: source.connectionId,
        sourceName: source.sourceName
      })
    };
  }
  const semantic = await loadSemanticSourceForCompile(
    projectRoot,
    source.connectionId,
    bindingSchema,
    source.sourceName
  );
  if (!semantic.ok) {
    return {
      ok: false,
      error: semantic.reason === "unavailable"
        ? fail(503, "COMPILE_UNAVAILABLE", "来源语义定义不可用。", {
            reason: semantic.detail,
            connectionId: source.connectionId,
            sourceName: source.sourceName
          })
        : fail(400, "COMPILE_UNSUPPORTED", "来源语义定义不支持 SQL 编译。", {
            reason: semantic.detail,
            connectionId: source.connectionId,
            sourceName: source.sourceName
          })
    };
  }
  if (semantic.tableShapeUnsupported) {
    return {
      ok: false,
      error: fail(400, "COMPILE_UNSUPPORTED", "仅普通基表与直接列映射支持 SQL 编译。", {
        reason: "table_shape_unsupported",
        connectionId: source.connectionId,
        sourceName: source.sourceName
      })
    };
  }

  const instanceId = await readOrCreateSemanticInstanceId(projectRoot);
  const segments = physicalSegments(semantic.physicalTableRaw, bindingSchema);
  const computedCatalog = compileCatalogForConnection(connection);
  const catalog =
    segments.catalog !== null
      ? (computedCatalog === "" ? "" : segments.catalog)
      : (computedCatalog ?? "");
  const expectedSchema = segments.schema || bindingSchema;
  const expectedTable = segments.table;
  const tuple = {
    instanceId,
    connectionId: source.connectionId,
    catalog,
    schema: expectedSchema,
    table: expectedTable
  };
  const lookup = await readCompileEvidenceSnapshot(projectRoot, tuple);
  const evidenceEval = evaluateBaseTableEvidence({ lookup, expected: tuple });
  if (!evidenceEval.ok) {
    if (evidenceEval.reason === "compile_unavailable") {
      return {
        ok: false,
        error: fail(503, "COMPILE_UNAVAILABLE", "基表证据缺失或已过期，请先完成受控元数据同步。", {
          reason: evidenceEval.detail,
          connectionId: source.connectionId,
          sourceName: source.sourceName
        })
      };
    }
    return {
      ok: false,
      error: fail(400, "COMPILE_UNSUPPORTED", "基表证据不支持 SQL 编译。", {
        reason: evidenceEval.detail,
        connectionId: source.connectionId,
        sourceName: source.sourceName
      })
    };
  }
  const routing = resolveCompileTargetRouting({
    connection,
    instanceId,
    evidence: evidenceEval.evidence
  });
  if (!routing.ok) {
    return {
      ok: false,
      error: fail(400, "COMPILE_UNSUPPORTED", "目标路由或方言映射不支持 SQL 编译。", {
        reason: routing.detail,
        connectionId: source.connectionId,
        sourceName: source.sourceName
      })
    };
  }

  const rowDisclosure = evaluateCompileRowDisclosure(
    (input.finalRowGrant ?? binding?.rowGrant ?? undefined) as never,
    {
      visibleColumns: semantic.directVisibleColumns.map((col) => col.name),
      isConstantDisclosable: () => true,
      sourceName: source.sourceName
    }
  );
  if (!rowDisclosure.ok) {
    return {
      ok: false,
      error: fail(400, "COMPILE_UNSUPPORTED", "行策略无法以可披露形式表达。", {
        reason: rowDisclosure.detail,
        connectionId: source.connectionId,
        sourceName: source.sourceName
      })
    };
  }

  const definitionDigest = computeCompileDefinitionDigest({
    engine: routing.dialect,
    instanceId,
    catalog: routing.catalog,
    database: routing.database,
    table: routing.table,
    tableType: evidenceEval.evidence.tableType,
    evidenceKind: evidenceEval.evidence.evidenceKind,
    columns: semantic.columns,
    measures: semantic.measures,
    partitionKeys: evidenceEval.evidence.partitionKeys ?? semantic.partitionKeys,
    rowPredicate: rowDisclosure.predicate
  });

  let status: CompilePreviewItem["status"] = "stale";
  let recoverableReason: string | undefined;
  if (existingRecord) {
    const bindingEval = evaluateCompileDisclosureBinding({
      record: existingRecord,
      currentDigest: definitionDigest
    });
    if (bindingEval.ok) {
      const invalidation = checkCompileConfirmationInvalidation({
        roleId,
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        confirmedAt: existingRecord.confirmedAt
      });
      if (invalidation.valid) {
        status = "valid";
      } else {
        status = "stale";
        recoverableReason = invalidation.reason;
      }
    } else {
      status = "stale";
      recoverableReason = bindingEval.detail;
    }
  } else {
    recoverableReason = "missing_confirmation";
  }

  const item: CompilePreviewItem = {
    connectionId: source.connectionId,
    sourceName: source.sourceName,
    physicalMapping: {
      engine: routing.dialect,
      instanceId,
      catalog: routing.catalog,
      database: routing.database,
      table: routing.table,
      tableType: evidenceEval.evidence.tableType,
      evidenceKind: evidenceEval.evidence.evidenceKind,
      routingMarker: routing.routingMarker,
      physicalTable: routing.physicalTable
    },
    formulas: semantic.formulas,
    visibleColumns: semantic.directVisibleColumns,
    disclosableRowPredicate: rowDisclosure.predicate,
    definitionDigest,
    status,
    ...(recoverableReason ? { recoverableReason } : {})
  };
  return {
    ok: true,
    item,
    inputs: {
      definitionDigest,
      evidenceSyncSeq: evidenceEval.evidence.syncSeq,
      evidenceObservedAt: evidenceEval.evidence.observedAt
    },
    requireConfirmation: status !== "valid"
  };
}

// ─── Preview token helpers ────────────────────────────────────────────────────

export function actorKeyFromRequest(request: FastifyRequest): string {
  const ctx = request.lucyAdmin;
  const admin = ctx?.admin;
  if (ctx?.authMode === "open") return "open:local-admin";
  if (admin) return `${admin.account_uid ?? admin.id}:${admin.role}`;
  if (ctx?.session) return `session:${ctx.session.uid}`;
  return "anonymous";
}

// ─── Preview construction ─────────────────────────────────────────────────────

function canonicalCandidateHash(role: YamlRole): string {
  const { compileDisclosure: _ignored, ...rest } = role as YamlRole & { compileDisclosure?: unknown };
  return sha256Hex(canonicalCompileJson({ role: rest }));
}

export interface CompilePreviewBuildResult extends CompilePreviewSuccess {
  items: CompilePreviewItem[];
  inputsPerSource: Array<{ connectionId: string; sourceName: string; definitionDigest: string | null; evidenceSyncSeq?: number; evidenceObservedAt?: string }>;
  candidateHash: string;
  nextDisclosurePreview?: CompileDisclosure;
}

/**
 * Build the compile preview for one candidate role + intent.
 *
 * The caller must already have run the permission check and normalized the
 * candidate role through the same write path (`resolveRoleForWrite`).
 */
export async function buildCompilePreview(input: {
  projectRoot: string;
  roleId: string;
  candidateRole: YamlRole;
  existingRole?: YamlRole;
  config: YamlAccessConfig;
  intent: CompileIntent;
  baseObjectVersion: string;
  actorKey: string;
  request?: FastifyRequest;
  existingDisclosure?: CompileDisclosure;
  maxExpiresAtMs?: number;
  /** Skip token issuance (used by readback compileStatus). */
  issueToken?: boolean;
}): Promise<
  | { ok: true; result: CompilePreviewBuildResult }
  | { ok: false; error: CompileAdminError }
> {
  const {
    projectRoot,
    roleId,
    candidateRole,
    existingRole,
    config,
    intent,
    baseObjectVersion,
    existingDisclosure
  } = input;
  const candidateConcrete = computeRoleConcreteSources(candidateRole);
  if (!candidateConcrete.ok) return { ok: false, error: candidateConcrete.error };
  const candidateSet = candidateConcrete.byKey;
  const existingConcrete = computeRoleConcreteSources(existingRole ?? candidateRole);
  const existingSet = existingConcrete.ok ? existingConcrete.byKey : new Map<string, { connectionId: string; sourceName: string; schema: string }>();

  const candidateHasCompile = (candidateRole.allow?.tools ?? []).includes(DATA_QUERY_COMPILE_TOOL);
  const existingRecords = existingDisclosure?.sources ?? {};
  const requestedKeys = new Set(intent.sources.map((source) => compileSourceKey(source.connectionId, source.sourceName)));

  // Validate the intent against the exact concrete target set.
  if (intent.action === "grant") {
    if (!candidateHasCompile) {
      return {
        ok: false,
        error: fail(400, "COMPILE_INTENT_INVALID", "grant 动作要求候选角色授予 data_query_compile。")
      };
    }
    const candidateKeys = new Set(candidateSet.keys());
    if (
      requestedKeys.size !== candidateKeys.size ||
      [...requestedKeys].some((key) => !candidateKeys.has(key))
    ) {
      return {
        ok: false,
        error: fail(400, "COMPILE_INTENT_INVALID", "grant 来源必须与当前候选角色的具体来源集合完全一致。")
      };
    }
  } else if (intent.action === "refresh") {
    if (!candidateHasCompile) {
      return {
        ok: false,
        error: fail(400, "COMPILE_INTENT_INVALID", "refresh 动作要求候选角色仍授予 data_query_compile。")
      };
    }
    for (const source of intent.sources) {
      const key = compileSourceKey(source.connectionId, source.sourceName);
      if (!candidateSet.has(key)) {
        return {
          ok: false,
          error: fail(400, "COMPILE_INTENT_INVALID", "refresh 来源必须是候选角色具体来源的子集。", {
            connectionId: source.connectionId,
            sourceName: source.sourceName
          })
        };
      }
    }
  } else {
    // revoke: target keys must exist on the existing role/disclosure or concrete set.
    for (const source of intent.sources) {
      const key = compileSourceKey(source.connectionId, source.sourceName);
      if (!existingSet.has(key) && !candidateSet.has(key) && !(key in existingRecords)) {
        return {
          ok: false,
          error: fail(400, "COMPILE_INTENT_INVALID", "revoke 来源不在目标角色范围内。", {
            connectionId: source.connectionId,
            sourceName: source.sourceName
          })
        };
      }
    }
  }

  // Revoke does not depend on fresh metadata: return target keys only.
  if (intent.action === "revoke") {
    const items: CompilePreviewItem[] = intent.sources.map((source) => {
      const record = existingDisclosure ? getCompileDisclosureRecord(existingDisclosure, source.connectionId, source.sourceName) : undefined;
      let status: CompilePreviewItem["status"] = "stale";
      let recoverableReason: string | undefined;
      if (record && !record.invalidatedAt) {
        const invalidation = checkCompileConfirmationInvalidation({
          roleId,
          connectionId: source.connectionId,
          sourceName: source.sourceName,
          confirmedAt: record.confirmedAt
        });
        if (invalidation.valid) status = "valid";
        else recoverableReason = invalidation.reason;
      } else if (!record) {
        recoverableReason = "missing_confirmation";
      } else {
        recoverableReason = record.invalidationReason ?? "confirmation_invalidated";
      }
      return {
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        physicalMapping: null,
        formulas: [],
        visibleColumns: [],
        disclosableRowPredicate: null,
        definitionDigest: record?.definitionDigest ?? null,
        status,
        ...(recoverableReason ? { recoverableReason } : {})
      };
    });
    const inputsDigest = sha256Hex(
      canonicalCompileJson({
        version: 1,
        action: "revoke",
        sources: intent.sources
          .map((source) => compileSourceKey(source.connectionId, source.sourceName))
          .sort()
      })
    );
    const candidateHash = canonicalCandidateHash(candidateRole);
    const issued = input.issueToken === false
      ? { token: "", expiresAt: new Date(previewStoreNow()).toISOString(), expiresAtMs: previewStoreNow() }
      : issueCompilePreviewToken({
          actorKey: input.actorKey,
          action: "revoke",
          roleId,
          expectedBaseObjectVersion: baseObjectVersion,
          candidateHash,
          sources: items.map((item) => ({
            connectionId: item.connectionId,
            sourceName: item.sourceName,
            definitionDigest: item.definitionDigest
          })),
          inputsDigest,
          maxExpiresAtMs: input.maxExpiresAtMs
        });
    return {
      ok: true,
      result: {
        ok: true,
        compileIntent: intent,
        previewToken: issued.token,
        baseObjectVersion,
        compileInputsDigest: inputsDigest,
        expiresAt: issued.expiresAt,
        compilePreview: items,
        items,
        inputsPerSource: items.map((item) => ({
          connectionId: item.connectionId,
          sourceName: item.sourceName,
          definitionDigest: item.definitionDigest
        })),
        candidateHash
      }
    };
  }

  // grant / refresh: resolve role permissions (row grants) then each source.
  const previewPermissions = await previewRolePermissionsForAdmin(roleId, {
    role: candidateRole,
    config: config as never
  });
  if (!previewPermissions.ok) {
    return {
      ok: false,
      error: fail(400, "COMPILE_UNSUPPORTED", "候选角色权限无法解析，无法生成 SQL 编译披露。", {
        reason: previewPermissions.reason
      })
    };
  }
  const permissions = previewPermissions.permissions as EffectivePermissions;
  let connections: ConnectionInfo[];
  try {
    connections = await readConnections(projectRoot);
  } catch {
    return {
      ok: false,
      error: fail(503, "COMPILE_UNAVAILABLE", "连接配置暂不可用，无法生成 SQL 编译披露。")
    };
  }
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]));
  const bindings = permissions.compileBindings ?? [];
  const findBinding = (source: CompileSourceRef) =>
    bindings.find(
      (binding) =>
        normalizeRef(binding.connectionId) === normalizeRef(source.connectionId) &&
        normalizeRef(binding.sourceName) === normalizeRef(source.sourceName)
    );
  const finalRows = permissions.finalRowsBySource ?? {};

  const items: CompilePreviewItem[] = [];
  const inputsPerSource: CompilePreviewBuildResult["inputsPerSource"] = [];
  for (const source of intent.sources) {
    const key = compileSourceKey(source.connectionId, source.sourceName);
    const binding = findBinding(source);
    const concrete = candidateSet.get(key) ?? existingSet.get(key);
    const rowKey = `${normalizeRef(source.connectionId)}\u0000${normalizeRef(source.sourceName)}`;
    const resolved = await resolveSourcePreview({
      projectRoot,
      roleId,
      source,
      connection: connectionById.get(source.connectionId),
      binding: binding
        ? { schema: binding.schema, sourceName: binding.sourceName, rowGrant: binding.rowGrant as never }
        : concrete
          ? { schema: concrete.schema, sourceName: concrete.sourceName }
          : undefined,
      finalRowGrant: finalRows[rowKey] ?? binding?.rowGrant,
      existingRecord: existingDisclosure
        ? getCompileDisclosureRecord(existingDisclosure, source.connectionId, source.sourceName)
        : undefined
    });
    if (!resolved.ok) return { ok: false, error: resolved.error };
    items.push(resolved.item);
    inputsPerSource.push({
      connectionId: source.connectionId,
      sourceName: source.sourceName,
      definitionDigest: resolved.item.definitionDigest,
      evidenceSyncSeq: resolved.inputs.evidenceSyncSeq,
      evidenceObservedAt: resolved.inputs.evidenceObservedAt
    });
  }
  items.sort((a, b) => a.connectionId.localeCompare(b.connectionId) || a.sourceName.localeCompare(b.sourceName));
  inputsPerSource.sort((a, b) => a.connectionId.localeCompare(b.connectionId) || a.sourceName.localeCompare(b.sourceName));

  const inputsDigest = sha256Hex(
    canonicalCompileJson({
      version: 1,
      action: intent.action,
      sources: inputsPerSource.map((source) => ({
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        definitionDigest: source.definitionDigest,
        evidenceSyncSeq: source.evidenceSyncSeq ?? null,
        evidenceObservedAt: source.evidenceObservedAt ?? null
      }))
    })
  );
  const candidateHash = canonicalCandidateHash(candidateRole);
  const issued = input.issueToken === false
    ? { token: "", expiresAt: new Date(previewStoreNow()).toISOString(), expiresAtMs: previewStoreNow() }
    : issueCompilePreviewToken({
        actorKey: input.actorKey,
        action: intent.action,
        roleId,
        expectedBaseObjectVersion: baseObjectVersion,
        candidateHash,
        sources: items.map((item) => ({
          connectionId: item.connectionId,
          sourceName: item.sourceName,
          definitionDigest: item.definitionDigest
        })),
        inputsDigest,
        maxExpiresAtMs: input.maxExpiresAtMs
      });
  return {
    ok: true,
    result: {
      ok: true,
      compileIntent: intent,
      previewToken: issued.token,
      baseObjectVersion,
      compileInputsDigest: inputsDigest,
      expiresAt: issued.expiresAt,
      compilePreview: items,
      items,
      inputsPerSource,
      candidateHash
    }
  };
}

/** Acknowledge every persisted binding in a disclosure after a role write barrier. */
export function acknowledgeCompileDisclosureRecords(input: {
  roleId: string;
  disclosure: CompileDisclosure | undefined;
  projectRoot: string;
}): void {
  for (const record of Object.values(input.disclosure?.sources ?? {})) {
    acknowledgeCompileSourceConfirmation({
      roleId: input.roleId,
      connectionId: record.connectionId,
      sourceName: record.sourceName,
      projectRoot: input.projectRoot
    });
  }
}

// ─── Confirmation validation & disclosure construction ───────────────────────

export interface VerifiedCompileConfirmation {
  ok: true;
  nextDisclosure: CompileDisclosure;
  confirmedKeys: string[];
  revokedKeys: string[];
  statuses: CompileStatusItem[];
}

/**
 * Validate a compile confirmation INSIDE the write lock / publish window.
 *
 * Re-checks operator, token validity/expiry/consumption, action, role, base
 * version, candidate hash, inputs digest, confirmation coverage and recomputes
 * every per-source definition digest from current dependencies.
 */
export async function verifyAndBuildCompileDisclosure(input: {
  projectRoot: string;
  roleId: string;
  candidateRole: YamlRole;
  existingRole?: YamlRole;
  config: YamlAccessConfig;
  existingDisclosure?: CompileDisclosure;
  actorKey: string;
  baseObjectVersion: string;
  previewToken: unknown;
  compileInputsDigest: unknown;
  compileIntent: CompileIntent;
  compileConfirmation: CompileConfirmation;
  /** Skip dependency recomputation for revoke only. */
  nowMs?: number;
}): Promise<{ ok: true; result: VerifiedCompileConfirmation } | { ok: false; error: CompileAdminError }> {
  const {
    projectRoot,
    roleId,
    candidateRole,
    existingRole,
    config,
    existingDisclosure,
    actorKey,
    baseObjectVersion,
    compileIntent,
    compileConfirmation
  } = input;
  if (typeof input.previewToken !== "string" || !input.previewToken.trim()) {
    return {
      ok: false,
      error: fail(400, "COMPILE_PREVIEW_TOKEN_INVALID", "缺少预览令牌，请先执行预览并确认披露内容。")
    };
  }
  if (typeof input.compileInputsDigest !== "string" || !/^[0-9a-f]{64}$/i.test(input.compileInputsDigest)) {
    return {
      ok: false,
      error: fail(400, "COMPILE_CONFIRMATION_INVALID", "compileInputsDigest 必须来自服务端预览。")
    };
  }
  const token = input.previewToken.trim();
  const record = getCompilePreviewTokenRecord(token);
  if (!record) {
    return {
      ok: false,
      error: fail(400, "COMPILE_PREVIEW_TOKEN_INVALID", "预览令牌无效或已被服务端清理，请重新预览。")
    };
  }
  const nowMs = input.nowMs ?? previewStoreNow();
  if (nowMs > record.expiresAtMs) {
    deleteCompilePreviewToken(token);
    return {
      ok: false,
      error: fail(400, "COMPILE_PREVIEW_EXPIRED", "预览已过期（最长 300 秒），请重新预览并确认。")
    };
  }
  if (record.consumedAtMs !== undefined) {
    return {
      ok: false,
      error: fail(409, "COMPILE_PREVIEW_CONSUMED", "该预览令牌已被使用，不能再次授予，请重新预览。")
    };
  }
  if (record.actorKey !== actorKey) {
    return {
      ok: false,
      error: fail(403, "COMPILE_PERMISSION_REQUIRED", "预览令牌与当前操作者不匹配。")
    };
  }
  if (record.roleId !== roleId || record.action !== compileIntent.action) {
    return {
      ok: false,
      error: fail(409, "COMPILE_PREVIEW_CONFLICT", "预览令牌与当前角色或动作不一致，请重新预览。")
    };
  }
  if (record.expectedBaseObjectVersion !== baseObjectVersion) {
    return {
      ok: false,
      error: fail(409, "COMPILE_PREVIEW_CONFLICT", "角色版本已变化，预览已失效，请重新读取并预览。")
    };
  }
  if (record.candidateHash !== canonicalCandidateHash(candidateRole)) {
    return {
      ok: false,
      error: fail(409, "COMPILE_PREVIEW_CONFLICT", "候选角色内容已变化，预览已失效，请重新预览。")
    };
  }
  if (record.inputsDigest !== input.compileInputsDigest.toLowerCase()) {
    return {
      ok: false,
      error: fail(409, "COMPILE_DIGEST_MISMATCH", "compileInputsDigest 与预览不一致，请重新预览。")
    };
  }
  const tokenSourceByKey = new Map(
    record.sources.map((source) => [compileSourceKey(source.connectionId, source.sourceName), source])
  );
  if (tokenSourceByKey.size !== compileIntent.sources.length) {
    return {
      ok: false,
      error: fail(409, "COMPILE_PREVIEW_CONFLICT", "确认来源集合与预览不一致，请重新预览。")
    };
  }
  for (const source of compileIntent.sources) {
    if (!tokenSourceByKey.has(compileSourceKey(source.connectionId, source.sourceName))) {
      return {
        ok: false,
        error: fail(409, "COMPILE_PREVIEW_CONFLICT", "确认来源集合与预览不一致，请重新预览。")
      };
    }
  }

  const confirmationByKey = new Map(
    compileConfirmation.sources.map((source) => [
      compileSourceKey(source.connectionId, source.sourceName),
      source
    ])
  );
  if (
    confirmationByKey.size !== compileIntent.sources.length ||
    compileIntent.sources.some(
      (source) => !confirmationByKey.has(compileSourceKey(source.connectionId, source.sourceName))
    )
  ) {
    return {
      ok: false,
      error: fail(400, "COMPILE_CONFIRMATION_INVALID", "确认来源必须与预览来源逐项一致。")
    };
  }

  // Revoke path: no metadata re-read; delete bindings for target keys.
  if (compileIntent.action === "revoke") {
    const base = existingDisclosure && existingDisclosure.roleId === roleId
      ? existingDisclosure
      : createCompileDisclosure(roleId);
    let next: CompileDisclosure = base;
    const revokedKeys: string[] = [];
    const candidateHasCompile = (candidateRole.allow?.tools ?? []).includes(DATA_QUERY_COMPILE_TOOL);
    if (!candidateHasCompile) {
      // Removing the tool synchronously deletes every binding.
      for (const key of Object.keys(next.sources)) {
        const row = next.sources[key]!;
        next = revokeCompileDisclosureSource(next, row.connectionId, row.sourceName);
        revokedKeys.push(key);
        clearCompileSourceAcknowledgment({ roleId, connectionId: row.connectionId, sourceName: row.sourceName, projectRoot });
      }
    } else {
      for (const source of compileIntent.sources) {
        const key = compileSourceKey(source.connectionId, source.sourceName);
        if (key in next.sources) {
          next = revokeCompileDisclosureSource(next, source.connectionId, source.sourceName);
          revokedKeys.push(key);
          clearCompileSourceAcknowledgment({ roleId, connectionId: source.connectionId, sourceName: source.sourceName, projectRoot });
        }
      }
    }
    markCompilePreviewTokenConsumed(token);
    return {
      ok: true,
      result: {
        ok: true,
        nextDisclosure: next,
        confirmedKeys: [],
        revokedKeys,
        statuses: []
      }
    };
  }

  // grant / refresh: recompute every source digest from current dependencies.
  const recomputed = await buildCompilePreview({
    projectRoot,
    roleId,
    candidateRole,
    existingRole,
    config,
    intent: compileIntent,
    baseObjectVersion,
    actorKey,
    existingDisclosure,
    issueToken: false
  });
  if (!recomputed.ok) return { ok: false, error: recomputed.error };
  if (recomputed.result.compileInputsDigest !== record.inputsDigest) {
    return {
      ok: false,
      error: fail(409, "COMPILE_DIGEST_MISMATCH", "依赖定义在确认前已变化，请重新预览并确认。")
    };
  }
  const recomputedByKey = new Map(
    recomputed.result.inputsPerSource.map((source) => [
      compileSourceKey(source.connectionId, source.sourceName),
      source
    ])
  );
  for (const source of compileIntent.sources) {
    const key = compileSourceKey(source.connectionId, source.sourceName);
    const current = recomputedByKey.get(key);
    const tokenSource = tokenSourceByKey.get(key);
    const confirmation = confirmationByKey.get(key);
    if (!current || !current.definitionDigest || !tokenSource || tokenSource.definitionDigest !== current.definitionDigest) {
      return {
        ok: false,
        error: fail(409, "COMPILE_DIGEST_MISMATCH", "来源定义摘要在确认前已变化，请重新预览。", {
          connectionId: source.connectionId,
          sourceName: source.sourceName
        })
      };
    }
    if (confirmation?.definitionDigest !== current.definitionDigest) {
      return {
        ok: false,
        error: fail(409, "COMPILE_DIGEST_MISMATCH", "确认的来源定义摘要与当前定义不一致，请重新预览。", {
          connectionId: source.connectionId,
          sourceName: source.sourceName
        })
      };
    }
  }

  // Build the next disclosure record.
  const candidateConcrete = computeRoleConcreteSources(candidateRole);
  if (!candidateConcrete.ok) return { ok: false, error: candidateConcrete.error };
  const candidateKeys = new Set(candidateConcrete.byKey.keys());
  const previewItemByKey = new Map(
    recomputed.result.compilePreview.map((item) => [compileSourceKey(item.connectionId, item.sourceName), item])
  );
  const confirmedKeys = new Set<string>();
  const now = (input.nowMs ?? previewStoreNow());
  const maxFactMs = Math.max(
    0,
    ...Object.values(recomputed.result.compilePreview).map((item) => {
      const fact = getCompileSourceInvalidationFact(item.connectionId, item.sourceName);
      return fact ? Date.parse(fact.invalidatedAt) || 0 : 0;
    })
  );
  const confirmedAt = new Date(Math.max(now, maxFactMs + 1)).toISOString();
  let next: CompileDisclosure = existingDisclosure && existingDisclosure.roleId === roleId
    ? { roleId, sources: { ...existingDisclosure.sources } }
    : createCompileDisclosure(roleId);

  // Drop bindings for sources no longer present on the candidate role.
  for (const key of Object.keys(next.sources)) {
    if (!candidateKeys.has(key)) {
      const row = next.sources[key]!;
      next = revokeCompileDisclosureSource(next, row.connectionId, row.sourceName);
      clearCompileSourceAcknowledgment({ roleId, connectionId: row.connectionId, sourceName: row.sourceName, projectRoot });
    }
  }

  for (const source of compileIntent.sources) {
    const key = compileSourceKey(source.connectionId, source.sourceName);
    const current = recomputedByKey.get(key)!;
    const definitionDigest = current.definitionDigest!;
    next = confirmCompileDisclosureSource(next, {
      roleId,
      connectionId: source.connectionId,
      sourceName: source.sourceName,
      definitionDigest,
      confirmedAt
    });
    confirmedKeys.add(key);
  }

  // Every candidate concrete source must end up with a valid binding:
  //  - freshly confirmed (requested) sources must match the previewed digest;
  //  - non-requested candidate sources (targeted refresh subset) keep their
  //    existing binding and must already have one (never implicitly granted).
  for (const [key, concrete] of candidateConcrete.byKey) {
    const item = previewItemByKey.get(key);
    const saved = next.sources[key];
    if (!confirmedKeys.has(key)) {
      if (!saved) {
        return {
          ok: false,
          error: fail(409, "COMPILE_REFRESH_REQUIRED", "仍有来源未完成披露确认，请重新预览。", {
            connectionId: concrete.connectionId,
            sourceName: concrete.sourceName
          })
        };
      }
      continue;
    }
    if (!item || !item.definitionDigest) {
      return {
        ok: false,
        error: fail(409, "COMPILE_REFRESH_REQUIRED", "仍有来源未完成披露确认，请重新预览。", {
          connectionId: concrete.connectionId,
          sourceName: concrete.sourceName
        })
      };
    }
    if (!saved || saved.definitionDigest !== item.definitionDigest || saved.invalidatedAt) {
      return {
        ok: false,
        error: fail(409, "COMPILE_REFRESH_REQUIRED", "仍有失效或未确认来源需要重新确认。", {
          connectionId: concrete.connectionId,
          sourceName: concrete.sourceName
        })
      };
    }
  }

  // Only AFTER every validation check passed may confirmations acknowledge
  // the current invalidation sequences: a failed save must never mutate the
  // ledger or resurrect an old confirmation.
  for (const key of confirmedKeys) {
    const saved = next.sources[key]!;
    acknowledgeCompileSourceConfirmation({
      roleId,
      connectionId: saved.connectionId,
      sourceName: saved.sourceName,
      projectRoot
    });
  }

  // Statuses reflect all candidate sources under current definitions/evidence.
  const statuses = await computeCompileStatusForRole({
    projectRoot,
    roleId,
    role: { ...candidateRole, compileDisclosure: next },
    config
  });

  markCompilePreviewTokenConsumed(token);
  return {
    ok: true,
    result: {
      ok: true,
      nextDisclosure: next,
      confirmedKeys: [...confirmedKeys],
      revokedKeys: [],
      statuses
    }
  };
}

// ─── Readback compileStatus ───────────────────────────────────────────────────

/**
 * Compute `compileStatus` for GET /api/admin/roles/:roleId from CURRENT
 * definitions, evidence and row scope. Never returns writable bindings.
 */
export async function computeCompileStatusForRole(input: {
  projectRoot: string;
  roleId: string;
  role: YamlRole;
  config: YamlAccessConfig;
}): Promise<CompileStatusItem[]> {
  const { projectRoot, roleId, role, config } = input;
  const tools = role.allow?.tools ?? [];
  const disclosure = role.compileDisclosure && role.compileDisclosure.roleId === roleId
    ? role.compileDisclosure
    : undefined;
  const hasCompile = tools.includes(DATA_QUERY_COMPILE_TOOL);
  if (!hasCompile && (!disclosure || Object.keys(disclosure.sources).length === 0)) {
    return [];
  }
  const concrete = computeRoleConcreteSources(role);
  if (hasCompile && !concrete.ok) {
    return [
      {
        connectionId: "",
        sourceName: "",
        status: "unavailable",
        recoverableReason: "source_not_concrete"
      }
    ];
  }
  const sources = concrete.ok ? concrete.sources : [];
  const sourceByKey = concrete.ok ? concrete.byKey : new Map<string, { connectionId: string; sourceName: string; schema: string }>();
  const records = disclosure?.sources ?? {};
  const keys = new Set<string>([
    ...sources.map((source) => compileSourceKey(source.connectionId, source.sourceName)),
    ...Object.keys(records)
  ]);
  if (keys.size === 0) return [];

  const statuses: CompileStatusItem[] = [];
  for (const key of keys) {
    const record = records[key];
    const concreteEntry = sourceByKey.get(key);
    const source = concreteEntry
      ? { connectionId: concreteEntry.connectionId, sourceName: concreteEntry.sourceName }
      : record
        ? { connectionId: record.connectionId, sourceName: record.sourceName }
        : undefined;
    if (!source) continue;
    if (!concreteEntry) {
      if (!record) continue;
      statuses.push({
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        status: "stale",
        recoverableReason: hasCompile ? "source_removed" : "tool_revoked",
        confirmedAt: record.confirmedAt,
        grantRevision: record.grantRevision,
        definitionDigest: record.definitionDigest
      });
      continue;
    }
    if (!hasCompile) {
      if (!record) continue;
      statuses.push({
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        status: "stale",
        recoverableReason: record.invalidatedAt ? (record.invalidationReason ?? "confirmation_invalidated") : "tool_revoked",
        confirmedAt: record.confirmedAt,
        grantRevision: record.grantRevision,
        definitionDigest: record.definitionDigest
      });
      continue;
    }
    const preview = await buildCompilePreview({
      projectRoot,
      roleId,
      candidateRole: role,
      existingRole: role,
      config,
      intent: { action: "refresh", sources: [source] },
      baseObjectVersion: "",
      actorKey: "readback",
      existingDisclosure: disclosure,
      issueToken: false
    }).catch(() => undefined);
    if (preview && preview.ok) {
      const item = preview.result.compilePreview.find(
        (candidate) => compileSourceKey(candidate.connectionId, candidate.sourceName) === key
      );
      statuses.push({
        connectionId: source.connectionId,
        sourceName: source.sourceName,
        status: item?.status ?? "unavailable",
        ...(item?.recoverableReason ? { recoverableReason: item.recoverableReason } : {}),
        ...(record
          ? {
              confirmedAt: record.confirmedAt,
              grantRevision: record.grantRevision,
              definitionDigest: record.definitionDigest
            }
          : {})
      });
      continue;
    }
    const error = preview && !preview.ok ? preview.error : undefined;
    statuses.push({
      connectionId: source.connectionId,
      sourceName: source.sourceName,
      status: "unavailable",
      recoverableReason: error
        ? (error.detail?.reason ? String(error.detail.reason) : error.code.toLowerCase())
        : "compile_status_unavailable",
      ...(record
        ? {
            confirmedAt: record.confirmedAt,
            grantRevision: record.grantRevision,
            definitionDigest: record.definitionDigest
          }
        : {})
    });
  }
  return statuses.sort((a, b) => a.connectionId.localeCompare(b.connectionId) || a.sourceName.localeCompare(b.sourceName));
}

// ─── Compile-bound change detection ──────────────────────────────────────────

export interface CompileBoundChange {
  required: boolean;
  /** When action itself can be inferred cheaply. */
  suggestedAction?: CompileIntentAction;
  reasons: string[];
}

function compileBindingsFingerprint(role: YamlRole | undefined): string {
  if (!role?.allow) return "";
  const tools = [...(role.allow.tools ?? [])].sort();
  const selectors = (role.allow.tableSelectors ?? []).map((selector) => ({
    connection: "connection" in selector ? selector.connection ?? null : null,
    schema: selector.schema ?? null,
    names: "names" in selector ? [...(selector.names ?? [])].sort() : null,
    prefix: "prefix" in selector ? selector.prefix ?? null : null,
    row_access: selector.row_access ?? null,
    row_policy: selector.row_policy ?? null
  }));
  return canonicalCompileJson({ tools, connections: role.allow.connections ?? [], source_scope: role.allow.source_scope ?? null, selectors });
}

/**
 * Does a patch change compile-bound state (tool presence, concrete sources, or
 * row scope on compile-bound sources)? Description-only and unrelated-tool
 * edits do not.
 */
export function detectCompileBoundChange(
  before: YamlRole | undefined,
  after: YamlRole | undefined
): CompileBoundChange {
  const beforeHas = (before?.allow?.tools ?? []).includes(DATA_QUERY_COMPILE_TOOL);
  const afterHas = (after?.allow?.tools ?? []).includes(DATA_QUERY_COMPILE_TOOL);
  const reasons: string[] = [];
  if (!beforeHas && !afterHas) {
    return { required: false, reasons };
  }
  if (!beforeHas && afterHas) reasons.push("compile_tool_granted");
  if (beforeHas && !afterHas) reasons.push("compile_tool_revoked");
  const beforeFp = compileBindingsFingerprint(before);
  const afterFp = compileBindingsFingerprint(after);
  if (beforeFp !== afterFp) reasons.push("compile_binding_changed");
  // Row policy change on a compile role is a compile-bound change even if the
  // selector list itself did not change.
  const required = reasons.length > 0;
  return {
    required,
    suggestedAction: !beforeHas && afterHas ? "grant" : beforeHas && !afterHas ? "revoke" : required ? "refresh" : undefined,
    reasons
  };
}

/** Strip server-managed compile fields from a role before client exposure. */
export function stripCompileDisclosureForRead<T extends Record<string, unknown>>(role: T): Omit<T, "compileDisclosure"> {
  const { compileDisclosure: _ignored, ...rest } = role;
  return rest;
}

// Keep a helper available for export/import redaction & copy stripping.
export function stripCompileToolFromRoleTools(tools: readonly string[] | undefined): {
  tools: string[];
  stripped: boolean;
} {
  const input = tools ?? [];
  const next = input.filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL);
  return { tools: next, stripped: next.length !== input.length };
}
