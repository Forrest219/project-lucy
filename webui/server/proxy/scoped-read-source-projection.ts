/**
 * REQ-0278 §4.2 — Recursive typed-whitelist multi-carrier projection for
 * `lucy_read_source` on row-policy protected (`FinalRows ≠ TRUE`) sources.
 *
 * Shared by BOTH:
 * - KTX downlink (`trimDiscoveryPayload`, `carrierKind: "read_source_columns"`)
 * - Hive diversion (`trimDiscoveryPayload`, `carrierKind: "hive_columns"`)
 *
 * Fixed 4-step order:
 * 1. Recursive row-data key ban + Hive `jdbcInvokeCount === 0` invariant
 * 2. Full schema / type validation BEFORE Class A overwrite
 * 3. Strip unknown keys and sample/stats keys (strict recursive whitelist)
 * 4. Class A Proxy-authoritative overwrite, Class B enum/regex + hidden-column checks
 *    (`queryGuard.requiredFilterColumns` hitting hidden column → fail-closed),
 *    Class C local authoritative source binding (`overlayPath` > `schemaPath` YAML,
 *    `ktx.yaml` `readQueryGuardDocument + resolveForSource` for `recommendedWindowHint`).
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import {
  FIELD_EXPOSURE_UNAVAILABLE,
  normalizeColumnName,
  excludedColumnMatcher,
  type ExposureDecision
} from "./field-exposure.js";
import {
  resolveQueryGuardForSource,
  type QueryGuardConfig
} from "./query-guard.js";

export const SCOPED_METADATA_PROJECTION_FAILED = "scoped_metadata_projection_failed";

export type ScopedProjectionErrorReason =
  | typeof SCOPED_METADATA_PROJECTION_FAILED
  | typeof FIELD_EXPOSURE_UNAVAILABLE;

/** Step 1 — Recursively banned row-data carrier keys (case-insensitive exact match). */
const BANNED_ROW_KEYS: ReadonlySet<string> = new Set([
  "rows",
  "data",
  "preview_rows",
  "sample_rows",
  "records",
  "result_rows"
]);

/** Step 3 — Sample / statistical distribution keys stripped from every object. */
const STRIPPED_SAMPLE_STATS_KEYS: ReadonlySet<string> = new Set([
  "sample_values",
  "samples",
  "example_values",
  "examples",
  "enum",
  "enum_values",
  "distinct_values",
  "top_values",
  "value_distribution",
  "min",
  "max",
  "min_value",
  "max_value",
  "histogram"
]);

/** Known database engine identifiers (Class A validation; unknown → fail-closed). */
const KNOWN_ENGINES: ReadonlySet<string> = new Set([
  "mysql",
  "mariadb",
  "postgresql",
  "postgres",
  "pg",
  "starrocks",
  "doris",
  "clickhouse",
  "hive",
  "spark",
  "trino",
  "presto",
  "duckdb",
  "sqlite",
  "bigquery",
  "snowflake",
  "oracle",
  "mssql",
  "sqlserver",
  "tidb",
  "redshift",
  "databend",
  "impala",
  "greenplum"
]);

const QUERY_GUARD_MODES: ReadonlySet<string> = new Set(["off", "warn", "require"]);
const PARTITION_STATUS_ENUM: ReadonlySet<string> = new Set(["partitioned", "unpartitioned", "unknown"]);
const SEMANTICS_ENUM: ReadonlySet<string> = new Set([
  "dimension",
  "measure",
  "metric",
  "time",
  "date",
  "timestamp",
  "attribute",
  "identifier",
  "key",
  "categorical",
  "numeric",
  "boolean",
  "text",
  "geo"
]);

const SAFE_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/;
const SAFE_TYPE_RE = /^[A-Za-z][A-Za-z0-9_(),\s<>.-]{0,63}$/;

export interface LocalAuthoritativeSource {
  description?: string;
  label?: string;
  columns?: Map<string, { description?: string; label?: string }>;
  dimensions?: Map<string, { description?: string; label?: string }>;
  measures?: Map<string, { description?: string; label?: string; sql?: string; expr?: string }>;
  segments?: Map<string, { description?: string; label?: string; sql?: string; expr?: string }>;
}

export interface ProjectScopedReadSourceOptions {
  payload: unknown;
  carrierKind: "read_source_columns" | "hive_columns";
  connectionId: string;
  sourceName: string;
  schema?: string;
  engine?: string;
  projectRoot?: string;
  exposureDecision: Extract<ExposureDecision, { allow: true }>;
  /** Optional injected authoritative source (for deterministic testing). */
  authoritativeSource?: LocalAuthoritativeSource | null;
  /** Optional injected authoritative queryGuard (for deterministic testing). */
  authoritativeQueryGuard?: QueryGuardConfig | null;
}

export type ProjectScopedReadSourceResult =
  | { ok: true; payload: unknown }
  | { ok: false; reason: ScopedProjectionErrorReason; detail: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(
  detail: string,
  reason: ScopedProjectionErrorReason = SCOPED_METADATA_PROJECTION_FAILED
): ProjectScopedReadSourceResult {
  return { ok: false, reason, detail };
}

/** Step 1: Recursively detect banned row-data keys anywhere in a carrier tree. */
function findBannedRowKey(value: unknown, pathPrefix = "$"): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = findBannedRowKey(value[i], `${pathPrefix}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (!isPlainObject(value)) return null;
  for (const [k, v] of Object.entries(value)) {
    if (BANNED_ROW_KEYS.has(k.toLowerCase())) {
      return `${pathPrefix}.${k}`;
    }
    const nested = findBannedRowKey(v, `${pathPrefix}.${k}`);
    if (nested) return nested;
  }
  return null;
}

function stableDeepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => stableDeepEqual(item, b[idx]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a).sort();
    const keysB = Object.keys(b).sort();
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i += 1) {
      if (keysA[i] !== keysB[i]) return false;
      if (!stableDeepEqual(a[keysA[i]!], b[keysB[i]!])) return false;
    }
    return true;
  }
  return false;
}

function isValidIdentifier(value: unknown): value is string {
  return typeof value === "string" && SAFE_IDENTIFIER_RE.test(value.trim());
}

function isValidDataType(value: unknown): value is string {
  return typeof value === "string" && SAFE_TYPE_RE.test(value.trim());
}

function normalizeString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Checks whether an expression / SQL snippet references any hidden column name
 * (word-boundary case-insensitive check).
 */
function expressionReferencesHiddenColumn(expr: string, excluded: ReadonlySet<string>): boolean {
  if (excluded.size === 0) return false;
  const tokens = expr.match(/[A-Za-z_][A-Za-z0-9_]*/g);
  if (!tokens) return false;
  for (const token of tokens) {
    if (excluded.has(normalizeColumnName(token))) {
      return true;
    }
  }
  return false;
}

function readNamedMap(
  raw: unknown,
  includeExpr: boolean
): Map<string, { description?: string; label?: string; sql?: string; expr?: string }> {
  const map = new Map<string, { description?: string; label?: string; sql?: string; expr?: string }>();
  const recordEntry = (name: string, obj: Record<string, unknown>) => {
    const key = normalizeColumnName(name);
    if (!key) return;
    const entry: { description?: string; label?: string; sql?: string; expr?: string } = {};
    const desc = normalizeString(obj.description);
    if (desc !== undefined) entry.description = desc;
    const label = normalizeString(obj.label);
    if (label !== undefined) entry.label = label;
    if (includeExpr) {
      const sql = normalizeString(obj.sql);
      if (sql !== undefined) entry.sql = sql;
      const expr = normalizeString(obj.expr);
      if (expr !== undefined) entry.expr = expr;
    }
    map.set(key, entry);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!isPlainObject(item)) continue;
      const name =
        normalizeString(item.name) ??
        normalizeString(item.column) ??
        normalizeString(item.field);
      if (name) recordEntry(name, item);
    }
  } else if (isPlainObject(raw)) {
    for (const [key, val] of Object.entries(raw)) {
      if (isPlainObject(val)) {
        recordEntry(key, val);
      } else if (typeof val === "string" && includeExpr) {
        map.set(normalizeColumnName(key), { expr: val.trim() });
      }
    }
  }
  return map;
}

function mergeNamedMaps(
  base: Map<string, { description?: string; label?: string; sql?: string; expr?: string }>,
  overlay: Map<string, { description?: string; label?: string; sql?: string; expr?: string }>
): Map<string, { description?: string; label?: string; sql?: string; expr?: string }> {
  const merged = new Map(base);
  for (const [k, v] of overlay.entries()) {
    const prev = merged.get(k) ?? {};
    merged.set(k, {
      ...prev,
      ...(v.description !== undefined ? { description: v.description } : {}),
      ...(v.label !== undefined ? { label: v.label } : {}),
      ...(v.sql !== undefined ? { sql: v.sql } : {}),
      ...(v.expr !== undefined ? { expr: v.expr } : {})
    });
  }
  return merged;
}

async function readYamlFileRecord(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await readFile(filePath, "utf-8");
    const parsed = parseYaml(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Loads local authoritative semantic source YAML (`overlayPath` overrides `schemaPath`).
 * Returns `null` if neither file exists on disk.
 */
export async function loadLocalAuthoritativeSource(
  projectRoot: string,
  connectionId: string,
  sourceName: string
): Promise<LocalAuthoritativeSource | null> {
  if (!projectRoot || !connectionId || !sourceName) return null;
  const safeConn = connectionId.replace(/[/\\]/g, "");
  const safeSource = sourceName.replace(/[/\\]/g, "");
  const baseDir = path.join(projectRoot, "semantic-layer", safeConn);
  const schemaPath = path.join(baseDir, "_schema", `${safeSource}.yaml`);
  const overlayPath = path.join(baseDir, `${safeSource}.yaml`);

  const [schemaDoc, overlayDoc] = await Promise.all([
    readYamlFileRecord(schemaPath),
    readYamlFileRecord(overlayPath)
  ]);

  return buildLocalAuthoritativeSource(schemaDoc, overlayDoc);
}

/**
 * REQ-0282 §3.2.3 — build the local authoritative source from already-parsed
 * documents (zero disk read). `schemaDoc` is a source-level document; callers
 * that hold a schema manifest (`tables.<source>`) pass that table definition.
 */
export function buildLocalAuthoritativeSource(
  schemaDoc: Record<string, unknown> | null,
  overlayDoc: Record<string, unknown> | null
): LocalAuthoritativeSource | null {
  if (!schemaDoc && !overlayDoc) return null;

  const baseDesc = normalizeString(schemaDoc?.description);
  const overlayDesc = normalizeString(overlayDoc?.description);
  const baseLabel = normalizeString(schemaDoc?.label);
  const overlayLabel = normalizeString(overlayDoc?.label);

  const columns = mergeNamedMaps(
    readNamedMap(schemaDoc?.columns, false),
    readNamedMap(overlayDoc?.columns, false)
  );
  const dimensions = mergeNamedMaps(
    readNamedMap(schemaDoc?.dimensions, false),
    readNamedMap(overlayDoc?.dimensions, false)
  );
  const measures = mergeNamedMaps(
    readNamedMap(schemaDoc?.measures, true),
    readNamedMap(overlayDoc?.measures, true)
  );
  const segments = mergeNamedMaps(
    readNamedMap(schemaDoc?.segments, true),
    readNamedMap(overlayDoc?.segments, true)
  );

  return {
    ...(overlayDesc ?? baseDesc ? { description: overlayDesc ?? baseDesc } : {}),
    ...(overlayLabel ?? baseLabel ? { label: overlayLabel ?? baseLabel } : {}),
    columns,
    dimensions,
    measures,
    segments
  };
}

function bindClassCString(
  fieldPath: string,
  upstreamValue: unknown,
  localValue: string | undefined,
  hasLocalSource: boolean
): { ok: true; value?: string } | { ok: false; detail: string } {
  if (upstreamValue === undefined || upstreamValue === null) {
    return { ok: true, value: localValue };
  }
  if (typeof upstreamValue !== "string") {
    return { ok: false, detail: `Class C field ${fieldPath} must be string` };
  }
  const trimmedUpstream = upstreamValue.trim();
  if (!trimmedUpstream) {
    return { ok: true, value: localValue };
  }
  if (!hasLocalSource) {
    // No local authoritative YAML to verify free-text Class C field → fail-closed (no untrusted upstream prose).
    return { ok: false, detail: `Class C field ${fieldPath} has no local authoritative binding` };
  }
  if (localValue === undefined || trimmedUpstream !== localValue.trim()) {
    return { ok: false, detail: `Class C field ${fieldPath} tampered compared to local authoritative source` };
  }
  return { ok: true, value: localValue };
}

function validateScalarStringField(
  obj: Record<string, unknown>,
  key: string
): { ok: true; value?: string } | { ok: false; detail: string } {
  if (!Object.prototype.hasOwnProperty.call(obj, key) || obj[key] === undefined || obj[key] === null) {
    return { ok: true };
  }
  if (typeof obj[key] !== "string") {
    return { ok: false, detail: `Scalar field '${key}' must be a string` };
  }
  return { ok: true, value: obj[key] as string };
}

function validateQueryGuardObject(
  rawGuard: unknown,
  excluded: ReadonlySet<string>,
  authoritativeGuard: QueryGuardConfig | null | undefined
):
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: ScopedProjectionErrorReason; detail: string } {
  if (!isPlainObject(rawGuard)) {
    return {
      ok: false,
      reason: SCOPED_METADATA_PROJECTION_FAILED,
      detail: "queryGuard must be a plain object"
    };
  }
  if (typeof rawGuard.mode !== "string" || !QUERY_GUARD_MODES.has(rawGuard.mode)) {
    return {
      ok: false,
      reason: SCOPED_METADATA_PROJECTION_FAILED,
      detail: `queryGuard.mode invalid: ${String(rawGuard.mode)}`
    };
  }
  if (!Array.isArray(rawGuard.requiredFilterColumns)) {
    return {
      ok: false,
      reason: SCOPED_METADATA_PROJECTION_FAILED,
      detail: "queryGuard.requiredFilterColumns must be an array"
    };
  }
  const requiredFilterColumns: string[] = [];
  for (const col of rawGuard.requiredFilterColumns) {
    if (!isValidIdentifier(col)) {
      return {
        ok: false,
        reason: SCOPED_METADATA_PROJECTION_FAILED,
        detail: `queryGuard.requiredFilterColumns contains invalid identifier: ${String(col)}`
      };
    }
    const trimmed = col.trim();
    if (excluded.has(normalizeColumnName(trimmed))) {
      // Spec §4.2: requiredFilterColumns hitting a hidden column MUST fail-closed via governance,
      // NEVER silently strip!
      return {
        ok: false,
        reason: FIELD_EXPOSURE_UNAVAILABLE,
        detail: `queryGuard.requiredFilterColumns references hidden column '${trimmed}'`
      };
    }
    requiredFilterColumns.push(trimmed);
  }

  let recommendedWindowHint: string | undefined;
  if (
    Object.prototype.hasOwnProperty.call(rawGuard, "recommendedWindowHint") &&
    rawGuard.recommendedWindowHint !== undefined &&
    rawGuard.recommendedWindowHint !== null
  ) {
    if (typeof rawGuard.recommendedWindowHint !== "string") {
      return {
        ok: false,
        reason: SCOPED_METADATA_PROJECTION_FAILED,
        detail: "queryGuard.recommendedWindowHint must be a string"
      };
    }
    const upstreamHint = rawGuard.recommendedWindowHint.trim();
    if (upstreamHint.length > 0) {
      const localHint = authoritativeGuard?.recommendedWindowHint?.trim();
      if (!localHint || upstreamHint !== localHint) {
        return {
          ok: false,
          reason: SCOPED_METADATA_PROJECTION_FAILED,
          detail: "queryGuard.recommendedWindowHint does not match ktx.yaml authoritative config"
        };
      }
      recommendedWindowHint = localHint;
    }
  } else if (authoritativeGuard?.recommendedWindowHint) {
    recommendedWindowHint = authoritativeGuard.recommendedWindowHint.trim();
  }

  return {
    ok: true,
    value: {
      mode: rawGuard.mode,
      requiredFilterColumns,
      ...(recommendedWindowHint ? { recommendedWindowHint } : {})
    }
  };
}

/**
 * Projects a single parsed source metadata object through the fixed 4-step pipeline.
 */
function projectSingleCarrierObject(
  rawObj: unknown,
  ctx: {
    carrierKind: "read_source_columns" | "hive_columns";
    connectionId: string;
    sourceName: string;
    schema?: string;
    engine?: string;
    excluded: ReadonlySet<string>;
    authoritativeSource: LocalAuthoritativeSource | null;
    authoritativeQueryGuard: QueryGuardConfig | null;
  }
): { ok: true; value: Record<string, unknown> } | { ok: false; reason: ScopedProjectionErrorReason; detail: string } {
  if (!isPlainObject(rawObj)) {
    return {
      ok: false,
      reason: SCOPED_METADATA_PROJECTION_FAILED,
      detail: "Carrier payload must be a plain object"
    };
  }

  // ── Step 1: Recursive row-data key ban + Hive jdbcInvokeCount === 0 ────────
  const bannedPath = findBannedRowKey(rawObj);
  if (bannedPath) {
    return {
      ok: false,
      reason: SCOPED_METADATA_PROJECTION_FAILED,
      detail: `Banned row-data key detected at ${bannedPath}`
    };
  }
  if (ctx.carrierKind === "hive_columns") {
    const jdbc = rawObj.jdbcInvokeCount;
    if (typeof jdbc !== "number" || !Number.isFinite(jdbc) || jdbc !== 0) {
      return {
        ok: false,
        reason: SCOPED_METADATA_PROJECTION_FAILED,
        detail: `Hive read_source requires jdbcInvokeCount === 0, got ${String(jdbc)}`
      };
    }
  } else if (Object.prototype.hasOwnProperty.call(rawObj, "jdbcInvokeCount")) {
    const jdbc = rawObj.jdbcInvokeCount;
    if (typeof jdbc !== "number" || !Number.isFinite(jdbc) || jdbc !== 0) {
      return {
        ok: false,
        reason: SCOPED_METADATA_PROJECTION_FAILED,
        detail: `Invalid jdbcInvokeCount on read_source payload: ${String(jdbc)}`
      };
    }
  }

  // ── Step 2: Full schema / type validation BEFORE Class A overwrite ─────────
  const scalarFields = [
    "connectionId",
    "sourceName",
    "source",
    "name",
    "schema",
    "table",
    "physicalTable",
    "dialect",
    "engine",
    "description",
    "label",
    "partitionStatus"
  ];
  for (const field of scalarFields) {
    const check = validateScalarStringField(rawObj, field);
    if (!check.ok) {
      return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: check.detail };
    }
  }
  if (
    Object.prototype.hasOwnProperty.call(rawObj, "ok") &&
    typeof rawObj.ok !== "boolean"
  ) {
    return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: "Field 'ok' must be boolean" };
  }
  for (const arrField of ["columns", "dimensions", "measures", "segments", "partitionKeys", "grain"]) {
    if (
      Object.prototype.hasOwnProperty.call(rawObj, arrField) &&
      rawObj[arrField] !== undefined &&
      !Array.isArray(rawObj[arrField])
    ) {
      return {
        ok: false,
        reason: SCOPED_METADATA_PROJECTION_FAILED,
        detail: `Field '${arrField}' must be an array`
      };
    }
  }

  // Validate engine / dialect (unknown engine → fail-closed)
  const resolvedEngine = (ctx.engine ?? normalizeString(rawObj.engine) ?? normalizeString(rawObj.dialect))?.toLowerCase();
  if (resolvedEngine && !KNOWN_ENGINES.has(resolvedEngine)) {
    return {
      ok: false,
      reason: SCOPED_METADATA_PROJECTION_FAILED,
      detail: `Unknown database engine '${resolvedEngine}'`
    };
  }

  // ── Step 3 & Step 4: Whitelist projection + Class A / B / C binding ────────
  const projected: Record<string, unknown> = {};
  const hasLocal = ctx.authoritativeSource !== null;

  // Class A — Proxy-authoritative overwrite
  if (ctx.carrierKind === "hive_columns") {
    projected.ok = true;
    projected.jdbcInvokeCount = 0;
    projected.dialect = "hive";
  } else if (resolvedEngine) {
    if (Object.prototype.hasOwnProperty.call(rawObj, "dialect")) projected.dialect = resolvedEngine;
    if (Object.prototype.hasOwnProperty.call(rawObj, "engine")) projected.engine = resolvedEngine;
  }
  projected.connectionId = ctx.connectionId;
  projected.sourceName = ctx.sourceName;
  if (ctx.schema) {
    projected.schema = ctx.schema;
  } else if (typeof rawObj.schema === "string" && rawObj.schema.trim()) {
    if (!isValidIdentifier(rawObj.schema)) {
      return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: "Invalid schema identifier" };
    }
    projected.schema = rawObj.schema.trim();
  }

  // Class B — physicalTable / table
  if (typeof rawObj.physicalTable === "string" && rawObj.physicalTable.trim()) {
    if (!isValidIdentifier(rawObj.physicalTable)) {
      return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: "Invalid physicalTable identifier" };
    }
    projected.physicalTable = rawObj.physicalTable.trim();
  }
  if (typeof rawObj.table === "string" && rawObj.table.trim()) {
    if (!isValidIdentifier(rawObj.table)) {
      return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: "Invalid table identifier" };
    }
    projected.table = rawObj.table.trim();
  }

  // Class B — partitionStatus / partitionKeys (Hive native & general)
  if (typeof rawObj.partitionStatus === "string" && rawObj.partitionStatus.trim()) {
    const ps = rawObj.partitionStatus.trim();
    if (!PARTITION_STATUS_ENUM.has(ps)) {
      return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `Invalid partitionStatus '${ps}'` };
    }
    projected.partitionStatus = ps;
  }
  if (Array.isArray(rawObj.partitionKeys)) {
    // REQ-0278 §4.2 / REQ-0282 SC-09 — Hive `lucy_read_source` carries
    // `partitionKeys[{ name, position, type }]`; KTX carries bare strings.
    // Both shapes are validated and preserved verbatim.
    const pkeys: Array<string | { name: string; position: number; type: string }> = [];
    for (const pk of rawObj.partitionKeys) {
      if (typeof pk === "string") {
        if (!isValidIdentifier(pk)) {
          return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `Invalid partitionKey '${String(pk)}'` };
        }
        const trimmed = pk.trim();
        if (!ctx.excluded.has(normalizeColumnName(trimmed))) {
          pkeys.push(trimmed);
        }
        continue;
      }
      if (!isPlainObject(pk)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `Invalid partitionKey '${String(pk)}'` };
      }
      const name = normalizeString(pk.name);
      if (!name || !isValidIdentifier(name)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `Invalid partitionKey name '${String(pk.name)}'` };
      }
      const position = pk.position;
      if (typeof position !== "number" || !Number.isInteger(position) || position < 0 || position > 1024) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `Invalid partitionKey position '${String(position)}'` };
      }
      if (!isValidDataType(pk.type)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `Invalid partitionKey type '${String(pk.type)}'` };
      }
      if (!ctx.excluded.has(normalizeColumnName(name))) {
        pkeys.push({ name, position, type: String(pk.type).trim() });
      }
    }
    projected.partitionKeys = pkeys;
  }
  if (Array.isArray(rawObj.grain)) {
    const grain: string[] = [];
    for (const g of rawObj.grain) {
      if (!isValidIdentifier(g)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `Invalid grain identifier '${String(g)}'` };
      }
      const trimmed = g.trim();
      if (!ctx.excluded.has(normalizeColumnName(trimmed))) {
        grain.push(trimmed);
      }
    }
    projected.grain = grain;
  }

  // Class C — Top-level description / label
  if (Object.prototype.hasOwnProperty.call(rawObj, "description")) {
    const bound = bindClassCString("description", rawObj.description, ctx.authoritativeSource?.description, hasLocal);
    if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
    if (bound.value !== undefined) projected.description = bound.value;
  }
  if (Object.prototype.hasOwnProperty.call(rawObj, "label")) {
    const bound = bindClassCString("label", rawObj.label, ctx.authoritativeSource?.label, hasLocal);
    if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
    if (bound.value !== undefined) projected.label = bound.value;
  }

  // Columns
  if (Array.isArray(rawObj.columns)) {
    const cols: unknown[] = [];
    const mentionsExcluded = excludedColumnMatcher(ctx.excluded);
    for (let i = 0; i < rawObj.columns.length; i += 1) {
      const item = rawObj.columns[i];
      if (typeof item === "string") {
        if (!isValidIdentifier(item)) {
          return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `columns[${i}] invalid identifier` };
        }
        const trimmed = item.trim();
        if (!ctx.excluded.has(normalizeColumnName(trimmed))) cols.push(trimmed);
        continue;
      }
      if (!isPlainObject(item)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `columns[${i}] must be object or string` };
      }
      const rawName = item.name ?? item.column ?? item.field;
      if (!isValidIdentifier(rawName)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `columns[${i}].name invalid` };
      }
      const name = rawName.trim();
      const normName = normalizeColumnName(name);
      if (ctx.excluded.has(normName)) continue;

      const outCol: Record<string, unknown> = { name };
      // Validate type / dataType / data_type
      for (const typeKey of ["type", "dataType", "data_type"] as const) {
        if (Object.prototype.hasOwnProperty.call(item, typeKey) && item[typeKey] !== undefined && item[typeKey] !== null) {
          if (!isValidDataType(item[typeKey])) {
            return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `columns[${i}].${typeKey} invalid` };
          }
          outCol[typeKey] = (item[typeKey] as string).trim();
        }
      }
      if (Object.prototype.hasOwnProperty.call(item, "nullable") && item.nullable !== undefined) {
        if (typeof item.nullable !== "boolean") {
          return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `columns[${i}].nullable must be boolean` };
        }
        outCol.nullable = item.nullable;
      }
      if (Object.prototype.hasOwnProperty.call(item, "semantics") && item.semantics !== undefined && item.semantics !== null) {
        if (typeof item.semantics !== "string" || !SEMANTICS_ENUM.has(item.semantics.trim().toLowerCase())) {
          return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `columns[${i}].semantics invalid` };
        }
        outCol.semantics = item.semantics.trim().toLowerCase();
      }
      // Class C: description / label
      const localCol = ctx.authoritativeSource?.columns?.get(normName);
      if (Object.prototype.hasOwnProperty.call(item, "description")) {
        const bound = bindClassCString(`columns[${name}].description`, item.description, localCol?.description, hasLocal);
        if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
        if (bound.value !== undefined && !mentionsExcluded(bound.value)) {
          outCol.description = bound.value;
        }
      }
      if (Object.prototype.hasOwnProperty.call(item, "label")) {
        const bound = bindClassCString(`columns[${name}].label`, item.label, localCol?.label, hasLocal);
        if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
        if (bound.value !== undefined) outCol.label = bound.value;
      }
      // Step 3 implicitly drops all unknown keys & STRIPPED_SAMPLE_STATS_KEYS because we construct `outCol` from whitelist only!
      cols.push(outCol);
    }
    projected.columns = cols;
  }

  // Dimensions
  if (Array.isArray(rawObj.dimensions)) {
    const dims: unknown[] = [];
    for (let i = 0; i < rawObj.dimensions.length; i += 1) {
      const item = rawObj.dimensions[i];
      if (typeof item === "string") {
        if (!isValidIdentifier(item)) {
          return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `dimensions[${i}] invalid identifier` };
        }
        const trimmed = item.trim();
        if (!ctx.excluded.has(normalizeColumnName(trimmed))) dims.push(trimmed);
        continue;
      }
      if (!isPlainObject(item)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `dimensions[${i}] must be object or string` };
      }
      const rawName = item.name ?? item.column ?? item.field;
      if (!isValidIdentifier(rawName)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `dimensions[${i}].name invalid` };
      }
      const name = rawName.trim();
      const normName = normalizeColumnName(name);
      const rawColumn = item.column;
      if (rawColumn !== undefined && rawColumn !== null && !isValidIdentifier(rawColumn)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `dimensions[${i}].column invalid` };
      }
      const colRef = typeof rawColumn === "string" ? rawColumn.trim() : name;
      if (ctx.excluded.has(normName) || ctx.excluded.has(normalizeColumnName(colRef))) continue;

      const outDim: Record<string, unknown> = { name };
      if (typeof rawColumn === "string" && rawColumn.trim()) outDim.column = rawColumn.trim();
      for (const typeKey of ["type", "dataType", "data_type"] as const) {
        if (Object.prototype.hasOwnProperty.call(item, typeKey) && item[typeKey] !== undefined && item[typeKey] !== null) {
          if (!isValidDataType(item[typeKey])) {
            return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `dimensions[${i}].${typeKey} invalid` };
          }
          outDim[typeKey] = (item[typeKey] as string).trim();
        }
      }
      const localDim = ctx.authoritativeSource?.dimensions?.get(normName) ?? ctx.authoritativeSource?.columns?.get(normName);
      if (Object.prototype.hasOwnProperty.call(item, "description")) {
        const bound = bindClassCString(`dimensions[${name}].description`, item.description, localDim?.description, hasLocal);
        if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
        if (bound.value !== undefined) outDim.description = bound.value;
      }
      if (Object.prototype.hasOwnProperty.call(item, "label")) {
        const bound = bindClassCString(`dimensions[${name}].label`, item.label, localDim?.label, hasLocal);
        if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
        if (bound.value !== undefined) outDim.label = bound.value;
      }
      dims.push(outDim);
    }
    projected.dimensions = dims;
  }

  // Measures
  if (Array.isArray(rawObj.measures)) {
    const measures: unknown[] = [];
    for (let i = 0; i < rawObj.measures.length; i += 1) {
      const item = rawObj.measures[i];
      if (typeof item === "string") {
        if (!isValidIdentifier(item)) {
          return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `measures[${i}] invalid identifier` };
        }
        measures.push(item.trim());
        continue;
      }
      if (!isPlainObject(item)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `measures[${i}] must be object or string` };
      }
      const rawName = item.name;
      if (!isValidIdentifier(rawName)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `measures[${i}].name invalid` };
      }
      const name = rawName.trim();
      const normName = normalizeColumnName(name);
      const localMeasure = ctx.authoritativeSource?.measures?.get(normName);

      const outMeasure: Record<string, unknown> = { name };
      for (const typeKey of ["type", "dataType", "data_type", "agg", "aggregation"] as const) {
        if (Object.prototype.hasOwnProperty.call(item, typeKey) && item[typeKey] !== undefined && item[typeKey] !== null) {
          if (!isValidDataType(item[typeKey])) {
            return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `measures[${i}].${typeKey} invalid` };
          }
          outMeasure[typeKey] = (item[typeKey] as string).trim();
        }
      }
      if (Object.prototype.hasOwnProperty.call(item, "column") && item.column !== undefined && item.column !== null) {
        if (!isValidIdentifier(item.column)) {
          return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `measures[${i}].column invalid` };
        }
        const col = (item.column as string).trim();
        if (ctx.excluded.has(normalizeColumnName(col))) continue;
        outMeasure.column = col;
      }

      let referencesHidden = false;
      for (const exprKey of ["sql", "expr"] as const) {
        if (Object.prototype.hasOwnProperty.call(item, exprKey)) {
          const bound = bindClassCString(
            `measures[${name}].${exprKey}`,
            item[exprKey],
            localMeasure?.[exprKey],
            hasLocal
          );
          if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
          if (bound.value !== undefined) {
            if (expressionReferencesHiddenColumn(bound.value, ctx.excluded)) {
              referencesHidden = true;
              break;
            }
            outMeasure[exprKey] = bound.value;
          }
        }
      }
      if (referencesHidden) continue;

      if (Object.prototype.hasOwnProperty.call(item, "description")) {
        const bound = bindClassCString(`measures[${name}].description`, item.description, localMeasure?.description, hasLocal);
        if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
        if (bound.value !== undefined) outMeasure.description = bound.value;
      }
      if (Object.prototype.hasOwnProperty.call(item, "label")) {
        const bound = bindClassCString(`measures[${name}].label`, item.label, localMeasure?.label, hasLocal);
        if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
        if (bound.value !== undefined) outMeasure.label = bound.value;
      }
      measures.push(outMeasure);
    }
    projected.measures = measures;
  }

  // Segments
  if (Array.isArray(rawObj.segments)) {
    const segments: unknown[] = [];
    for (let i = 0; i < rawObj.segments.length; i += 1) {
      const item = rawObj.segments[i];
      if (!isPlainObject(item)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `segments[${i}] must be object` };
      }
      const rawName = item.name;
      if (!isValidIdentifier(rawName)) {
        return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: `segments[${i}].name invalid` };
      }
      const name = rawName.trim();
      const normName = normalizeColumnName(name);
      const localSeg = ctx.authoritativeSource?.segments?.get(normName);

      const outSeg: Record<string, unknown> = { name };
      let referencesHidden = false;
      for (const exprKey of ["sql", "expr"] as const) {
        if (Object.prototype.hasOwnProperty.call(item, exprKey)) {
          const bound = bindClassCString(
            `segments[${name}].${exprKey}`,
            item[exprKey],
            localSeg?.[exprKey],
            hasLocal
          );
          if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
          if (bound.value !== undefined) {
            if (expressionReferencesHiddenColumn(bound.value, ctx.excluded)) {
              referencesHidden = true;
              break;
            }
            outSeg[exprKey] = bound.value;
          }
        }
      }
      if (referencesHidden) continue;

      if (Object.prototype.hasOwnProperty.call(item, "description")) {
        const bound = bindClassCString(`segments[${name}].description`, item.description, localSeg?.description, hasLocal);
        if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
        if (bound.value !== undefined) outSeg.description = bound.value;
      }
      if (Object.prototype.hasOwnProperty.call(item, "label")) {
        const bound = bindClassCString(`segments[${name}].label`, item.label, localSeg?.label, hasLocal);
        if (!bound.ok) return { ok: false, reason: SCOPED_METADATA_PROJECTION_FAILED, detail: bound.detail };
        if (bound.value !== undefined) outSeg.label = bound.value;
      }
      segments.push(outSeg);
    }
    projected.segments = segments;
  }

  // queryGuard (if carried inside the metadata object)
  if (Object.prototype.hasOwnProperty.call(rawObj, "queryGuard") && rawObj.queryGuard !== undefined && rawObj.queryGuard !== null) {
    const validatedGuard = validateQueryGuardObject(rawObj.queryGuard, ctx.excluded, ctx.authoritativeQueryGuard);
    if (!validatedGuard.ok) return validatedGuard;
    projected.queryGuard = validatedGuard.value;
  }

  // Ensure no sample/stats key somehow survived (belt-and-suspenders)
  for (const key of Object.keys(projected)) {
    if (STRIPPED_SAMPLE_STATS_KEYS.has(key.toLowerCase())) {
      delete projected[key];
    }
  }

  return { ok: true, value: projected };
}

function parseCarrierText(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsedJson = JSON.parse(trimmed);
    if (isPlainObject(parsedJson)) return parsedJson;
  } catch {
    // Fallback to YAML (KTX sl_read_source can emit YAML text)
    try {
      const parsedYaml = parseYaml(trimmed);
      if (isPlainObject(parsedYaml)) return parsedYaml;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * REQ-0282 SC-09 — KTX `sl_read_source` returns the semantic source document as
 * a `yaml` string (`{ sourceName, yaml }`). The scoped projection operates on
 * structured metadata, so parse that carrier into the object it represents
 * before the fixed 4-step pipeline. Invalid / empty / non-string YAML carriers
 * fail closed instead of silently dropping the whole metadata payload.
 */
function normalizeSourceYamlCarrier(
  value: unknown
): { ok: true; value: Record<string, unknown> } | { ok: false; detail: string } {
  if (!isPlainObject(value)) {
    return { ok: false, detail: "Carrier payload must be a plain object" };
  }
  if (!Object.prototype.hasOwnProperty.call(value, "yaml")) {
    return { ok: true, value };
  }
  const yamlText = value.yaml;
  if (typeof yamlText !== "string" || yamlText.trim().length === 0) {
    return { ok: false, detail: "Carrier 'yaml' must be a non-empty string" };
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(yamlText);
  } catch {
    return { ok: false, detail: "Carrier 'yaml' is not valid YAML" };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, detail: "Carrier 'yaml' must parse to a plain object" };
  }
  // Structured fields on the carrier take precedence over the YAML document;
  // the `yaml` string itself is replaced by its parsed fields.
  const { yaml: _yaml, ...carrierFields } = value;
  return { ok: true, value: { ...parsed, ...carrierFields } };
}

/**
 * Main entry point for REQ-0278 §4.2 scoped `lucy_read_source` projection.
 */
export async function projectScopedReadSourcePayload(
  options: ProjectScopedReadSourceOptions
): Promise<ProjectScopedReadSourceResult> {
  const connectionId = options.connectionId.trim();
  const sourceName = options.sourceName.trim();
  if (!connectionId || !sourceName) {
    return fail("Missing authoritative connectionId or sourceName for scoped projection");
  }

  const excluded: ReadonlySet<string> = options.exposureDecision.fullInventory
    ? new Set<string>()
    : options.exposureDecision.excluded;

  const authoritativeSource =
    options.authoritativeSource !== undefined
      ? options.authoritativeSource
      : options.projectRoot
        ? await loadLocalAuthoritativeSource(options.projectRoot, connectionId, sourceName)
        : null;

  const authoritativeQueryGuard =
    options.authoritativeQueryGuard !== undefined
      ? options.authoritativeQueryGuard
      : options.projectRoot
        ? await resolveQueryGuardForSource(options.projectRoot, connectionId, sourceName).catch(() => null)
        : null;

  const ctx = {
    carrierKind: options.carrierKind,
    connectionId,
    sourceName,
    schema: options.schema?.trim() || undefined,
    engine: options.engine?.trim() || undefined,
    excluded,
    authoritativeSource,
    authoritativeQueryGuard
  };

  // ── Hive single-carrier object ─────────────────────────────────────────────
  if (options.carrierKind === "hive_columns") {
    const normalized = normalizeSourceYamlCarrier(options.payload);
    if (!normalized.ok) return fail(normalized.detail);
    const projected = projectSingleCarrierObject(normalized.value, ctx);
    if (!projected.ok) return projected;
    return { ok: true, payload: projected.value };
  }

  // ── KTX MCP JSON-RPC envelope (multi-carrier: content[].text + structuredContent) ──
  if (!isPlainObject(options.payload)) {
    return fail("KTX read_source payload must be a JSON-RPC object");
  }
  const envelope = options.payload;
  const result = envelope.result;
  if (!isPlainObject(result)) {
    return fail("KTX read_source envelope missing result object");
  }
  if (result.isError === true) {
    // Error envelopes are not metadata payloads; do not project as success.
    return { ok: true, payload: options.payload };
  }

  // Validate Proxy-attached `result.data?.queryGuard` if present (and ban any row keys on result.data)
  let projectedEnvelopeData: Record<string, unknown> | undefined;
  if (Object.prototype.hasOwnProperty.call(result, "data") && result.data !== undefined) {
    if (!isPlainObject(result.data)) {
      return fail("result.data must be a plain object");
    }
    const allowedDataKeys = new Set(["queryGuard"]);
    for (const k of Object.keys(result.data)) {
      if (!allowedDataKeys.has(k)) {
        return fail(`Unexpected key '${k}' on result.data`);
      }
    }
    if (Object.prototype.hasOwnProperty.call(result.data, "queryGuard") && result.data.queryGuard !== undefined) {
      const validated = validateQueryGuardObject(result.data.queryGuard, excluded, authoritativeQueryGuard);
      if (!validated.ok) return validated;
      projectedEnvelopeData = { queryGuard: validated.value };
    }
  }

  // Extract and project carriers
  let projectedFromContent: Record<string, unknown> | null = null;
  let projectedFromStructured: Record<string, unknown> | null = null;
  let hasStructured = false;

  if (Object.prototype.hasOwnProperty.call(result, "structuredContent") && result.structuredContent !== undefined) {
    hasStructured = true;
    const normalized = normalizeSourceYamlCarrier(result.structuredContent);
    if (!normalized.ok) return fail(normalized.detail);
    const proj = projectSingleCarrierObject(normalized.value, ctx);
    if (!proj.ok) return proj;
    projectedFromStructured = proj.value;
  }

  if (Array.isArray(result.content) && result.content.length > 0) {
    if (result.content.length !== 1) {
      return fail("Scoped read_source expects exactly one text content item");
    }
    const item = result.content[0];
    if (!isPlainObject(item) || item.type !== "text" || typeof item.text !== "string") {
      return fail("Scoped read_source content item must be a text block");
    }
    const parsed = parseCarrierText(item.text);
    if (!parsed) {
      return fail("Scoped read_source content[0].text is not valid JSON or YAML object");
    }
    const normalized = normalizeSourceYamlCarrier(parsed);
    if (!normalized.ok) return fail(normalized.detail);
    const proj = projectSingleCarrierObject(normalized.value, ctx);
    if (!proj.ok) return proj;
    projectedFromContent = proj.value;
  }

  if (!projectedFromContent && !projectedFromStructured) {
    return fail("Scoped read_source response contains no parseable metadata carrier");
  }

  if (projectedFromContent && projectedFromStructured) {
    if (!stableDeepEqual(projectedFromContent, projectedFromStructured)) {
      return fail("Multi-carrier divergence between content[].text and structuredContent");
    }
  }

  const canonical = projectedFromStructured ?? projectedFromContent!;

  // Also validate _meta.lucy.queryGuard if present
  let nextMeta = result._meta;
  if (isPlainObject(result._meta) && isPlainObject(result._meta.lucy)) {
    const lucyMeta = { ...(result._meta.lucy as Record<string, unknown>) };
    if (Object.prototype.hasOwnProperty.call(lucyMeta, "queryGuard") && lucyMeta.queryGuard !== undefined) {
      const validated = validateQueryGuardObject(lucyMeta.queryGuard, excluded, authoritativeQueryGuard);
      if (!validated.ok) return validated;
      lucyMeta.queryGuard = validated.value;
    }
    nextMeta = { ...result._meta, lucy: lucyMeta };
  }

  // Rebuild ALL carriers from the single canonical projected object
  const nextResult: Record<string, unknown> = {
    content: [{ type: "text", text: JSON.stringify(canonical, null, 2) }],
    ...(hasStructured ? { structuredContent: canonical } : {}),
    ...(projectedEnvelopeData ? { data: projectedEnvelopeData } : {}),
    ...(nextMeta !== undefined ? { _meta: nextMeta } : {})
  };

  return {
    ok: true,
    payload: {
      ...envelope,
      result: nextResult
    }
  };
}
