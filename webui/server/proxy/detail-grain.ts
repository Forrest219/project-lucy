import { parseDocument } from "yaml";
import { parseVerifiedDetailManifest } from "../catalog-yaml-cache.js";
import { OFF_THREAD_YAML_THRESHOLD_BYTES, parseYamlOffMainThread } from "../yaml-parse-async.js";
import { buildHivePartitionProfile, unknownPartitionProfile, type HivePartitionProfile } from "../hive/partition-profile.js";
import { resolveProjectRoot } from "../project.js";
import {
  comparePublishAuthority,
  expectationFromProof,
  readPublishAuthority,
  readVerifiedCoveredBytes,
  type PublishAuthorityProof,
  type PublishAuthorityUnavailableReason
} from "../publish-authority.js";
import {
  committedSourceMap,
  resolveCanonicalSourceKey,
  type QueryFieldExposureView
} from "./acl.js";
import { admitToolsCallEntry, loadServingGeneration } from "./field-exposure.js";

export type DetailGrainOrigin = "governed_overlay" | "catalog_governed" | "manifest_pk";
export type DetailGrainFailure =
  | "no_grain"
  | "row_identity_unproven"
  | "definition_invalid"
  | "definition_or_generation_unavailable"
  | "detail_grain_internal_error";

export type DetailGrainResolution =
  | { status: "ok"; columns: string[]; grainOrigin: DetailGrainOrigin }
  | { status: "deny"; detailReason: DetailGrainFailure; stage?: string; causeSummary?: string };

export type DetailGrainView = QueryFieldExposureView & {
  projectRoot: string;
  proof: PublishAuthorityProof;
  executionSource: { connectionId: string; sourceName: string };
};

export type CaptureDetailGrainViewResult =
  | { ok: true; view: DetailGrainView }
  | {
      ok: false;
      reason: "not_proven" | "unavailable" | "internal_error";
      stage: string;
      proofReason?: PublishAuthorityUnavailableReason;
      causeSummary?: string;
    };

export type DetailGrainViewCurrentState = "current" | "stale" | "error";

/**
 * REQ-0235 D2 — 已发布内容完整性校验失败（如 blob hash 不匹配 / 覆盖文件缺失）的显式错误类型。
 * 归入 fail-closed（`definition_or_generation_unavailable`），不得归入 `detail_grain_internal_error`。
 */
export class PublishedContentUnavailableError extends Error {
  readonly state: string;

  constructor(state: string, message = "Published detail input unavailable") {
    super(message);
    this.name = "PublishedContentUnavailableError";
    this.state = state;
  }
}

function summarizeDetailGrainError(error: unknown): string {
  const name = error instanceof Error && error.name ? error.name : "Error";
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const cleaned = raw
    .replace(/(?:\/[\w.-]+){2,}/g, "<path>")
    .replace(/[A-Za-z]:\\(?:[\w.-]+\\)+[\w.-]*/g, "<path>")
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  const combined = cleaned ? `${name}: ${cleaned}` : name;
  return combined.length > 160 ? `${combined.slice(0, 157)}...` : combined;
}

function exposureKey(view: QueryFieldExposureView): string {
  const snapshot = view.exposureSnapshot;
  return JSON.stringify([
    snapshot.generationId, snapshot.upstreamExecutionGenerationId, snapshot.admissionMode,
    snapshot.semanticDefinitionView, snapshot.indexConsumptionVersion,
    snapshot.expectedSetLoad,
    [...snapshot.exposureLedgersBySource].sort(([a], [b]) => a.localeCompare(b))
  ]);
}

/** The caller holds a semantic-work lease until its real MCP work settles. */
export async function captureDetailGrainView(
  connectionId: string,
  sourceName: string
): Promise<CaptureDetailGrainViewResult> {
  let stage = "resolve_project_root";
  try {
    const projectRoot = await resolveProjectRoot();
    stage = "committed_source_map";
    const sourceMap = await committedSourceMap();
    stage = "resolve_canonical_source";
    const identity = await resolveCanonicalSourceKey(connectionId, sourceName, { sourceMap });
    if (!identity) {
      return { ok: false, reason: "unavailable", stage: "source_unresolved" };
    }
    const executionSource = { connectionId: identity.connectionId, sourceName: identity.sourceName };
    stage = "read_publish_authority";
    const proof = await readPublishAuthority(projectRoot, { executionSource });
    if (proof.state !== "proven") {
      return {
        ok: false,
        reason: "not_proven",
        stage: "proof_not_proven",
        proofReason: proof.reason,
        causeSummary: proof.state
      };
    }
    stage = "load_serving_generation";
    const exposureSnapshot = await loadServingGeneration({ projectRoot, forceReload: true });
    if (exposureSnapshot.generationId !== proof.servingGenerationId) {
      return { ok: false, reason: "unavailable", stage: "generation_mismatch" };
    }
    if (!admitToolsCallEntry("lucy_query", exposureSnapshot).allow) {
      return { ok: false, reason: "unavailable", stage: "admission_denied" };
    }
    stage = "view_current_check";
    const view: DetailGrainView = { projectRoot, proof, sourceMap, exposureSnapshot, executionSource };
    const currentState = await detailGrainViewIsCurrent(view);
    if (currentState === "current") return { ok: true, view };
    if (currentState === "error") {
      return { ok: false, reason: "internal_error", stage: "view_current_check", causeSummary: "detailGrainViewIsCurrent failed" };
    }
    return { ok: false, reason: "unavailable", stage: "view_stale" };
  } catch (error) {
    return {
      ok: false,
      reason: "internal_error",
      stage,
      causeSummary: summarizeDetailGrainError(error)
    };
  }
}

export async function detailGrainViewIsCurrent(view: DetailGrainView): Promise<DetailGrainViewCurrentState> {
  try {
    const current = await readPublishAuthority(view.projectRoot, { executionSource: view.executionSource });
    if (comparePublishAuthority(current, expectationFromProof(view.proof)) !== "match") return "stale";
    const exposureSnapshot = await loadServingGeneration({ projectRoot: view.projectRoot, forceReload: true });
    return admitToolsCallEntry("lucy_query", exposureSnapshot).allow
      && exposureKey({ sourceMap: view.sourceMap, exposureSnapshot }) === exposureKey(view)
      ? "current"
      : "stale";
  } catch {
    return "error";
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Empty is a valid declaration; any invalid member invalidates the WHOLE key. */
export function normalizeDetailGrain(grain: unknown): string[] | null {
  if (!Array.isArray(grain)) return null;
  if (grain.some((column) => typeof column !== "string" || !column.trim()
    || !/^[\p{L}\p{N}_$]+$/u.test(column.trim()))) return null;
  return [...new Set(grain.map((column: string) => column.trim()))];
}

const unavailable = (stage?: string, causeSummary?: string): DetailGrainResolution => ({
  status: "deny",
  detailReason: "definition_or_generation_unavailable",
  ...(stage ? { stage } : {}),
  ...(causeSummary ? { causeSummary } : {})
});
const invalid = (): DetailGrainResolution => ({ status: "deny", detailReason: "definition_invalid" });

/** No disk fallback. Missing overlays are absent from the complete consumed tree. */
async function publishedYaml(view: DetailGrainView, logicalPath: string): Promise<unknown> {
  if (!Object.prototype.hasOwnProperty.call(view.proof.coveredFiles, logicalPath)) return undefined;
  const result = await readVerifiedCoveredBytes(view.projectRoot, view.proof, logicalPath);
  if (result.state === "absent") return undefined;
  if (result.state !== "ok") throw new PublishedContentUnavailableError(result.state);
  if (result.bytes.length >= OFF_THREAD_YAML_THRESHOLD_BYTES) {
    try {
      if (logicalPath.includes("/_schema/")) {
        return await parseVerifiedDetailManifest(view.projectRoot, logicalPath, view.proof.servingGenerationId, result.bytes);
      }
      return await parseYamlOffMainThread(result.bytes.toString("utf8"), { json: true });
    } catch (error) {
      if (error instanceof Error && error.name === "YAMLParseError") return null;
      throw error;
    }
  }
  const document = parseDocument(result.bytes.toString("utf8"));
  if (document.errors.length) return null;
  return document.toJSON();
}

/** Read partition evidence from the verified serving generation, not the ACL snapshot. */
export async function publishedPartitionProfile(view: DetailGrainView): Promise<HivePartitionProfile> {
  try {
    const { connectionId, sourceName } = view.executionSource;
    const source = await resolveCanonicalSourceKey(connectionId, sourceName, { sourceMap: view.sourceMap });
    if (!source) return unknownPartitionProfile();
    const manifest = await publishedYaml(view, `semantic-layer/${source.connectionId}/_schema/${source.schema}.yaml`);
    if (!record(manifest) || !record(manifest.tables)) return unknownPartitionProfile();
    const definition = manifest.tables[source.sourceName];
    if (!record(definition) || typeof definition.table !== "string"
      || definition.table.toLowerCase() !== source.physicalTable.toLowerCase()) return unknownPartitionProfile();
    const profile = buildHivePartitionProfile(definition.partition_keys);
    return profile.ok && (await detailGrainViewIsCurrent(view)) === "current"
      ? profile.profile
      : unknownPartitionProfile();
  } catch {
    return unknownPartitionProfile();
  }
}

/** Semantic overlays may hide fields even without an exposure ledger. */
export async function publishedPartitionKeysVisible(view: DetailGrainView, profile: HivePartitionProfile): Promise<boolean> {
  try {
    const { connectionId, sourceName } = view.executionSource;
    const overlay = await publishedYaml(view, `semantic-layer/${connectionId}/${sourceName}.yaml`);
    if (overlay !== undefined && !record(overlay)) return false;
    if (record(overlay)) {
      for (const field of ["exclude_columns", "excluded_columns"]) {
        const excluded = overlay[field];
        if (excluded == null) continue;
        if (!Array.isArray(excluded) || excluded.some((x) => typeof x !== "string")) return false;
        const names = new Set(excluded.map((x: string) => x.trim().toLowerCase()));
        if (profile.keys.some((key) => names.has(key.name.toLowerCase()))) return false;
      }
    }
    return (await detailGrainViewIsCurrent(view)) === "current";
  } catch { return false; }
}

export async function resolvePublishedDetailGrain(
  view: DetailGrainView, connectionId: string, sourceName: string
): Promise<DetailGrainResolution> {
  let stage = "resolve_canonical_source";
  try {
    const identity = await resolveCanonicalSourceKey(connectionId, sourceName, { sourceMap: view.sourceMap });
    if (!identity) return unavailable("source_unresolved");
    const base = `semantic-layer/${identity.connectionId}`;
    stage = "read_manifest";
    const manifest = await publishedYaml(view, `${base}/_schema/${identity.schema}.yaml`);
    if (manifest === undefined) return unavailable("manifest_absent");
    if (!record(manifest) || !record(manifest.tables)) return invalid();
    const definition = manifest.tables[identity.sourceName];
    if (!record(definition)) return unavailable("table_definition_absent");
    if (typeof definition.table !== "string"
      || definition.table.toLowerCase() !== identity.physicalTable.toLowerCase()) {
      return unavailable("physical_table_mismatch");
    }
    stage = "read_overlay";
    const overlay = await publishedYaml(view, `${base}/${identity.sourceName}.yaml`);
    if (overlay !== undefined && !record(overlay)) return invalid();

    const columnNames = new Set<string>();
    const primaryKey: string[] = [];
    for (const column of Array.isArray(definition.columns) ? definition.columns : []) {
      const name = typeof column === "string" ? column : record(column) ? column.name : undefined;
      if (typeof name !== "string" || normalizeDetailGrain([name]) === null) return invalid();
      columnNames.add(name.trim());
      if (record(column) && column.pk === true) primaryKey.push(name.trim());
    }
    if (record(overlay) && Array.isArray(overlay.columns)) {
      for (const column of overlay.columns) {
        if (record(column) && typeof column.name === "string" && typeof column.expr === "string") {
          columnNames.add(column.name.trim());
        }
      }
    }
    const governed = (grain: unknown, grainOrigin: DetailGrainOrigin): DetailGrainResolution | null => {
      const columns = normalizeDetailGrain(grain);
      if (columns === null || columns.some((column) => !columnNames.has(column))) return invalid();
      return columns.length ? { status: "ok", columns, grainOrigin } : null;
    };
    let resolution: DetailGrainResolution | null = null;
    if (record(overlay) && Object.prototype.hasOwnProperty.call(overlay, "grain")) {
      resolution = governed(overlay.grain, "governed_overlay");
    }
    if (!resolution && Object.prototype.hasOwnProperty.call(definition, "grain")) {
      resolution = governed(definition.grain, "catalog_governed");
    }
    resolution ??= primaryKey.length
      ? { status: "ok", columns: primaryKey, grainOrigin: "manifest_pk" }
      : { status: "deny", detailReason: columnNames.size ? "row_identity_unproven" : "no_grain" };
    stage = "view_current_check";
    const currentState = await detailGrainViewIsCurrent(view);
    if (currentState === "current") return resolution;
    if (currentState === "error") {
      return {
        status: "deny",
        detailReason: "detail_grain_internal_error",
        stage: "view_current_check",
        causeSummary: "detailGrainViewIsCurrent failed"
      };
    }
    return unavailable("view_stale");
  } catch (error) {
    if (error instanceof PublishedContentUnavailableError) {
      return unavailable("published_content_unavailable", error.state);
    }
    return {
      status: "deny",
      detailReason: "detail_grain_internal_error",
      stage,
      causeSummary: summarizeDetailGrainError(error)
    };
  }
}

/** Physical columns in the already pinned detail source. Calculated columns
 *  require the semantic query planner and cannot be treated as physical names. */
export async function publishedPlainDetailColumns(view: DetailGrainView): Promise<Set<string> | null> {
  const { connectionId, sourceName } = view.executionSource;
  const source = await resolveCanonicalSourceKey(connectionId, sourceName, { sourceMap: view.sourceMap });
  if (!source) return null;
  const base = `semantic-layer/${source.connectionId}`;
  const manifest = await publishedYaml(view, `${base}/_schema/${source.schema}.yaml`);
  const overlay = await publishedYaml(view, `${base}/${source.sourceName}.yaml`);
  if (!record(manifest) || !record(manifest.tables) || (overlay !== undefined && !record(overlay))) return null;
  const definition = manifest.tables[source.sourceName];
  if (!record(definition) || typeof definition.table !== "string"
    || definition.table.toLowerCase() !== source.physicalTable.toLowerCase() || !Array.isArray(definition.columns)) return null;
  // Custom source queries or membership filters must be applied by a semantic planner.
  for (const config of [definition, overlay]) {
    if (record(config) && ["sql", "filter", "filters", "where", "table"].some((key) =>
      key !== "table" ? config[key] != null : config[key] != null && config[key] !== definition.table)) return null;
  }
  const columns = new Set<string>();
  for (const raw of definition.columns) {
    const name = typeof raw === "string" ? raw : record(raw) ? raw.name : null;
    if (typeof name === "string" && normalizeDetailGrain([name]) && (!record(raw) || raw.expr == null)) {
      columns.add(name);
    }
  }
  if (record(overlay) && Array.isArray(overlay.columns)) {
    for (const column of overlay.columns) {
      if (record(column) && typeof column.name === "string" && column.expr != null
        && column.expr !== column.name && column.expr !== "`" + column.name + "`") columns.delete(column.name);
    }
  }
  return columns;
}

/** Compile a single plain source from the verified publication. Complex
 * sources must remain on the complete semantic planner. */
function plainDetailType(raw: string): "string" | "number" | "time" | "boolean" | null {
  const type = raw.toLowerCase().split("(")[0]!.trim();
  return /^(number|int|integer|bigint|smallint|tinyint|float|double|decimal|numeric|real)$/.test(type) ? "number"
    : /^(date|datetime|timestamp|time)$/.test(type) ? "time"
    : /^(boolean|bool)$/.test(type) ? "boolean"
    : /^(string|varchar|char|text)$/.test(type) ? "string" : null;
}

type PlainDetailScalarType = "string" | "number" | "time" | "boolean";

/** MySQL-only scalar-safe type map: excludes BINARY/BLOB/BIT values that
 * mysql2 returns as Buffer (not JSON-scalar) and keeps JSON as text strings. */
function plainMysqlDetailType(raw: string): "string" | "number" | "time" | "boolean" | null {
  const base = raw.toLowerCase().trim().split("(")[0]!.trim().split(/\s+/)[0]!;
  return /^(number|int|integer|bigint|smallint|tinyint|mediumint|float|double|real|decimal|numeric|dec|fixed|year)$/.test(base) ? "number"
    : /^(date|datetime|timestamp|time)$/.test(base) ? "time"
    : /^(boolean|bool)$/.test(base) ? "boolean"
    : /^(string|varchar|char|text|tinytext|mediumtext|longtext|enum|set|json)$/.test(base) ? "string" : null;
}

const MYSQL_DETAIL_NON_SCALAR_TYPES = new Set([
  "binary", "varbinary",
  "tinyblob", "blob", "mediumblob", "longblob",
  "bit",
  "geometry", "point", "linestring", "polygon",
  "multipoint", "multilinestring", "multipolygon",
  "geomcollection", "geometrycollection"
]);

export type PublishedPlainDetailSource = {
  requiredPlan?: string;
  name: string; table: string; grain: string[];
  columns: Array<{ name: string; type: PlainDetailScalarType }>;
  physicalColumns?: Array<{
    name: string;
    type: PlainDetailScalarType;
    rawType?: string;
    nullable?: boolean;
  }>;
  joins: []; measures: [];
};

export type PublishedPlainDetailCompileUnavailableReason =
  | "source_unresolved"
  | "publication_unavailable"
  | "definition_invalid"
  | "grain_unavailable"
  | "view_stale"
  | "internal_error";

export type PublishedPlainDetailCompileResult =
  | { status: "ok"; source: PublishedPlainDetailSource }
  | { status: "complex" }
  | { status: "unavailable"; reason: PublishedPlainDetailCompileUnavailableReason };

export type PublishedPlainDetailCompileOptions = {
  allowUnusedRelationships?: boolean;
  withMetadata?: boolean;
  mysqlTypes?: boolean;
  /**
   * REQ-0299 — Lower-cased bare column names referenced by the current query
   * (dimensions, filters, order_by, and row-policy predicates). When omitted or
   * null, any derived expression column conservatively falls back to `complex`.
   */
  referencedColumns?: ReadonlySet<string> | null;
};

export { extractPlainDetailReferencedColumns } from "./detail-query-refs.js";

/**
 * Compile a single plain source from the verified publication.
 * Returns a discriminated result so callers can distinguish sources that
 * genuinely need the complete semantic planner (`complex`) from compile or
 * configuration anomalies (`unavailable`) that must not silently fall back.
 */
export async function publishedPlainDetailCompileSourceDetailed(
  view: DetailGrainView,
  upstreamPlan?: string,
  options?: PublishedPlainDetailCompileOptions
): Promise<PublishedPlainDetailCompileResult> {
  try {
    const { connectionId, sourceName } = view.executionSource;
    const source = await resolveCanonicalSourceKey(connectionId, sourceName, { sourceMap: view.sourceMap });
    if (!source) return { status: "unavailable", reason: "source_unresolved" };
    const base = `semantic-layer/${source.connectionId}`;
    let manifest: unknown;
    let overlay: unknown;
    try {
      manifest = await publishedYaml(view, `${base}/_schema/${source.schema}.yaml`);
      overlay = await publishedYaml(view, `${base}/${source.sourceName}.yaml`);
    } catch {
      return { status: "unavailable", reason: "publication_unavailable" };
    }
    if (manifest == null || overlay === null) {
      return { status: "unavailable", reason: "publication_unavailable" };
    }
    if (!record(manifest) || !record(manifest.tables) || (overlay !== undefined && !record(overlay))) {
      return { status: "unavailable", reason: "definition_invalid" };
    }
    const definition = manifest.tables[source.sourceName];
    if (!record(definition) || !Array.isArray(definition.columns)
      || typeof definition.table !== "string"
      || definition.table.toLowerCase() !== source.physicalTable.toLowerCase()) {
      return { status: "unavailable", reason: "definition_invalid" };
    }
    let requiredPlan: string | undefined;
    for (const config of [definition, overlay]) {
      if (!record(config)) continue;
      if (["sql", "filter", "filters", "where"].some((key) => config[key] != null)) {
        return { status: "complex" };
      }
      if (config.table != null && config.table !== definition.table) return { status: "complex" };
      // Unrequested business measures and identity-only column annotations do
      // not change source membership. They must not force raw rows back into
      // the upstream GROUP BY adaptation.
      if (config.measures != null && !Array.isArray(config.measures)) {
        return { status: "unavailable", reason: "definition_invalid" };
      }
      // Named relationships and segments may be unused. Only the same
      // single-table plan, independently compiled below, can prove that.
      for (const value of [config.joins, config.segments]) {
        if (value == null) continue;
        if (!Array.isArray(value)) return { status: "unavailable", reason: "definition_invalid" };
        if (value.length) {
          if (!upstreamPlan && !options?.allowUnusedRelationships) return { status: "complex" };
          if (upstreamPlan) requiredPlan = upstreamPlan;
        }
      }
      for (const key of ["exclude_columns", "excluded_columns", "disable_joins"]) {
        const value = config[key];
        if (value == null) continue;
        if (!Array.isArray(value)) return { status: "unavailable", reason: "definition_invalid" };
        if (value.length > 0) return { status: "complex" };
      }
    }
    const mysqlTypes = Boolean(options?.mysqlTypes);
    const columns: PublishedPlainDetailSource["columns"] = [];
    const physicalColumns: NonNullable<PublishedPlainDetailSource["physicalColumns"]> = [];
    const declaredTypes = new Map<string, string>();
    const derivedColumns = new Set<string>();
    const typeMapper = mysqlTypes ? plainMysqlDetailType : plainDetailType;
    const seenColumnNames = new Set<string>();
    for (const raw of definition.columns) {
      if (!record(raw) || typeof raw.name !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(raw.name)
        || typeof raw.type !== "string") {
        return { status: "unavailable", reason: "definition_invalid" };
      }
      const lowerName = raw.name.toLowerCase();
      if (seenColumnNames.has(lowerName)) {
        return { status: "unavailable", reason: "definition_invalid" };
      }
      seenColumnNames.add(lowerName);
      declaredTypes.set(raw.name, raw.type);
      if (raw.expr != null) {
        // REQ-0299 — Derived expression columns are tracked separately rather than
        // immediately rejecting the whole source; only queries referencing them
        // fall back to `complex`.
        derivedColumns.add(lowerName);
        continue;
      }
      const group = typeMapper(raw.type);
      if (!group) {
        // Omitting known non-scalars from the entire binding map prevents
        // their use in projections, filters, ordering and row policies.
        const baseType = raw.type.trim().toLowerCase().split(/[\s(]/, 1)[0]!;
        if (mysqlTypes && MYSQL_DETAIL_NON_SCALAR_TYPES.has(baseType)) continue;
        return { status: "unavailable", reason: "definition_invalid" };
      }
      columns.push({ name: raw.name, type: group });
      physicalColumns.push({
        name: raw.name,
        type: group,
        rawType: raw.type,
        ...(typeof raw.nullable === "boolean" ? { nullable: raw.nullable } : {})
      });
    }
    if (record(overlay) && overlay.column_overrides != null) {
      if (!Array.isArray(overlay.column_overrides)) {
        return { status: "unavailable", reason: "definition_invalid" };
      }
      const seen = new Set<string>();
      for (const annotation of overlay.column_overrides) {
        if (!record(annotation) || typeof annotation.name !== "string"
          || !declaredTypes.has(annotation.name) || seen.has(annotation.name)) {
          return { status: "unavailable", reason: "definition_invalid" };
        }
        seen.add(annotation.name);
        // Visibility/roles are semantic changes, not just descriptions. Keep
        // those sources on the full planner; never ignore a hidden field.
        if (Object.keys(annotation).some((key) => !["name", "descriptions"].includes(key))) {
          return { status: "complex" };
        }
      }
    }
    if (record(overlay) && overlay.columns != null) {
      if (!Array.isArray(overlay.columns)) {
        return { status: "unavailable", reason: "definition_invalid" };
      }
      const seen = new Set<string>();
      for (const annotation of overlay.columns) {
        if (!record(annotation) || typeof annotation.name !== "string"
          || seen.has(annotation.name)) {
          return { status: "unavailable", reason: "definition_invalid" };
        }
        seen.add(annotation.name);
        if (!declaredTypes.has(annotation.name)) {
          // Overlay-only derived columns (e.g. YEAR(order_date)) are valid
          // semantic definitions but cannot be projected as raw physical rows.
          if (annotation.expr != null) {
            derivedColumns.add(annotation.name.toLowerCase());
            continue;
          }
          return { status: "unavailable", reason: "definition_invalid" };
        }
        const columnIndex = columns.findIndex(({ name }) => name === annotation.name);
        const column = columnIndex >= 0 ? columns[columnIndex] : undefined;
        if (annotation.expr != null && annotation.expr !== annotation.name
          && annotation.expr !== "`" + annotation.name + "`") {
          // REQ-0299 — When an overlay overrides a physical column with a non-identity
          // expression, remove it from physical bindings so it can never be read raw.
          const lower = annotation.name.toLowerCase();
          derivedColumns.add(lower);
          if (columnIndex >= 0) columns.splice(columnIndex, 1);
          const physIndex = physicalColumns.findIndex(({ name }) => name.toLowerCase() === lower);
          if (physIndex >= 0) physicalColumns.splice(physIndex, 1);
        }
        if (annotation.type != null) {
          if (typeof annotation.type !== "string") {
            return { status: "unavailable", reason: "definition_invalid" };
          }
          if (column && !derivedColumns.has(annotation.name.toLowerCase())
            ? typeMapper(annotation.type) !== column.type
            : annotation.type.trim().toLowerCase() !== declaredTypes.get(annotation.name)!.trim().toLowerCase()) {
            return { status: "unavailable", reason: "definition_invalid" };
          }
        }
      }
    }
    const grain = await resolvePublishedDetailGrain(view, connectionId, sourceName);
    if (grain.status !== "ok") {
      if (grain.detailReason === "definition_or_generation_unavailable" && grain.stage === "view_stale") {
        return { status: "unavailable", reason: "view_stale" };
      }
      if (grain.detailReason === "definition_or_generation_unavailable") {
        return { status: "unavailable", reason: "publication_unavailable" };
      }
      if (grain.detailReason === "detail_grain_internal_error") {
        return { status: "unavailable", reason: "internal_error" };
      }
      return { status: "unavailable", reason: "grain_unavailable" };
    }
    if (derivedColumns.size > 0) {
      const refs = options?.referencedColumns;
      if (refs == null) return { status: "complex" };
      if (grain.columns.some((col) => derivedColumns.has(col.toLowerCase()))) {
        return { status: "complex" };
      }
      for (const ref of refs) {
        if (derivedColumns.has(ref.toLowerCase())) return { status: "complex" };
      }
    }
    if ((await detailGrainViewIsCurrent(view)) !== "current") {
      return { status: "unavailable", reason: "view_stale" };
    }
    return {
      status: "ok",
      source: {
        name: sourceName,
        table: source.physicalTable,
        grain: grain.columns,
        columns,
        ...(options?.withMetadata ? { physicalColumns } : {}),
        joins: [],
        measures: [],
        ...(requiredPlan ? { requiredPlan } : {})
      }
    };
  } catch {
    return { status: "unavailable", reason: "internal_error" };
  }
}

/** Legacy null-returning view used by other source routes (e.g. Doris). */
export async function publishedPlainDetailCompileSource(
  view: DetailGrainView,
  upstreamPlan?: string,
  options?: PublishedPlainDetailCompileOptions
): Promise<PublishedPlainDetailSource | null> {
  const result = await publishedPlainDetailCompileSourceDetailed(view, upstreamPlan, options);
  return result.status === "ok" ? result.source : null;
}
