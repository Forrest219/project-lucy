/**
 * REQ-0377 — base-table evidence evaluation and controlled target routing.
 *
 * Pure, read-only logic: never probes a database, never refreshes metadata,
 * never executes SQL or EXPLAIN. Evidence comes exclusively from the
 * controlled v2 object-types sidecar snapshot.
 */
import { createHash } from "node:crypto";
import { splitCatalogDatabase } from "../catalog-database.js";
import type { ObjectType } from "../object-types.js";
import type {
  CompileBaseTableEvidence,
  CompileEvidenceKind,
  CompileEvidenceLookupResult
} from "../object-types-sidecar.js";
import type { ConnectionInfo } from "../model.js";

export const COMPILE_EVIDENCE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const COMPILE_EVIDENCE_REFRESH_WARNING_MS = 20 * 60 * 60 * 1000;

export interface CompileMappingIdentity {
  instanceId: string;
  connectionId: string;
  catalog: string;
  schema: string;
  table: string;
  evidenceKind: CompileEvidenceKind;
}

/** Stable fingerprint of the controlled physical mapping. */
export function computeCompileMappingFingerprint(input: CompileMappingIdentity): string {
  return createHash("sha256")
    .update(JSON.stringify([
      input.instanceId,
      input.connectionId,
      input.catalog,
      input.schema,
      input.table,
      input.evidenceKind
    ]), "utf8")
    .digest("hex");
}

export interface CompileEvidenceExpectedTarget {
  instanceId: string;
  connectionId: string;
  catalog: string;
  schema: string;
  table: string;
}

export interface CompileEvidenceConfirmedIdentity {
  tableType?: ObjectType;
  mappingFingerprint?: string;
}

export interface EvaluateBaseTableEvidenceInput {
  lookup?: CompileEvidenceLookupResult;
  /** Convenience form: pass a raw v2 evidence record instead of a lookup wrapper. */
  evidence?: CompileBaseTableEvidence | null;
  expected: CompileEvidenceExpectedTarget;
  /** Previously confirmed identity (from compileDisclosure / preview record). */
  confirmed?: CompileEvidenceConfirmedIdentity | null;
  now?: () => number;
  nowMs?: number;
}

export type BaseTableEvidenceEvaluation =
  | {
      ok: true;
      status: "verified";
      evidence: CompileBaseTableEvidence;
      ageMs: number;
      needsRefreshWarning: boolean;
      lastSuccessAt: string;
      refreshHint?: string;
    }
  | {
      ok: false;
      reason: "compile_unavailable" | "compile_unsupported" | "compile_stale";
      detail: string;
      lastSuccessAt?: string;
      refreshHint?: string;
    };

const ORDINARY_HIVE_STORAGE_TABLE_KINDS: ReadonlySet<string> = new Set([
  "MANAGED_TABLE",
  "EXTERNAL_TABLE"
]);

const PROVEN_DATE_PARTITION_PROOFS: ReadonlySet<string> = new Set([
  "date_type",
  "yyyy_mm_dd_string",
  "date",
  "yyyy-mm-dd",
  "yyyy_mm_dd",
  "fixed_yyyy_mm_dd_string"
]);

function unavailable(
  detail: string,
  lastSuccessAt?: string,
  refreshHint?: string
): BaseTableEvidenceEvaluation {
  return {
    ok: false,
    reason: "compile_unavailable",
    detail,
    ...(lastSuccessAt ? { lastSuccessAt } : {}),
    ...(refreshHint ? { refreshHint } : {})
  };
}

function unsupported(detail: string, lastSuccessAt?: string): BaseTableEvidenceEvaluation {
  return {
    ok: false,
    reason: "compile_unsupported",
    detail,
    ...(lastSuccessAt ? { lastSuccessAt } : {})
  };
}

function stale(detail: string, lastSuccessAt?: string): BaseTableEvidenceEvaluation {
  return {
    ok: false,
    reason: "compile_stale",
    detail,
    ...(lastSuccessAt ? { lastSuccessAt } : {})
  };
}

/**
 * Evaluate one base-table evidence lookup for compile admission.
 *
 * Precedence (Spec §基表证据):
 *   missing/corrupt/legacy/incomplete/expired/future → compile_unavailable
 *   confirmed type/mapping changed on fresh evidence → compile_stale
 *   known non-base table / weak inference / mapping conflict → compile_unsupported
 *   valid base table, `0 <= age < 24h` → verified (+ 20h refresh warning)
 */
export function evaluateBaseTableEvidence(
  input: EvaluateBaseTableEvidenceInput
): BaseTableEvidenceEvaluation {
  const nowMs = input.nowMs ?? (input.now ?? Date.now)();
  const lookup: CompileEvidenceLookupResult = input.lookup ?? (
    input.evidence == null ? { state: "missing" } : { state: "found", evidence: input.evidence }
  );
  if (lookup.state !== "found") {
    if (lookup.state === "corrupt") return unavailable(`evidence_corrupt:${lookup.detail}`);
    if (lookup.state === "legacy_unverified") return unavailable("legacy_v1_unverified");
    return unavailable("evidence_missing");
  }
  const evidence = lookup.evidence;
  const observedMs = Date.parse(evidence.observedAt);
  const lastSuccessAt = Number.isFinite(observedMs) ? evidence.observedAt : undefined;
  const observedAtValid = Number.isFinite(observedMs);
  if (!observedAtValid) return unavailable("evidence_observed_at_invalid");
  if (evidence.syncStatus !== "complete") {
    return unavailable(`sync_${evidence.syncStatus}`, lastSuccessAt);
  }
  if (evidence.invalidatedAt) {
    return unavailable(
      `evidence_invalidated${evidence.invalidationReason ? `:${evidence.invalidationReason}` : ""}`,
      lastSuccessAt
    );
  }

  // Exact tuple match (case-sensitive; no case-insensitive fallback).
  if (
    evidence.instanceId !== input.expected.instanceId ||
    evidence.connectionId !== input.expected.connectionId ||
    evidence.catalog !== input.expected.catalog ||
    evidence.schema !== input.expected.schema ||
    evidence.table !== input.expected.table
  ) {
    return unsupported("mapping_conflict", lastSuccessAt);
  }
  const expectedFingerprint = computeCompileMappingFingerprint({
    instanceId: evidence.instanceId,
    connectionId: evidence.connectionId,
    catalog: evidence.catalog,
    schema: evidence.schema,
    table: evidence.table,
    evidenceKind: evidence.evidenceKind
  });
  if (evidence.mappingFingerprint !== expectedFingerprint) {
    return unsupported("mapping_fingerprint_conflict", lastSuccessAt);
  }

  // Freshness window: 0 <= age < 24h.
  const ageMs = nowMs - observedMs;
  if (ageMs < 0) return unavailable("evidence_future_timestamp", lastSuccessAt);
  if (ageMs >= COMPILE_EVIDENCE_MAX_AGE_MS) {
    return {
      ok: false,
      reason: "compile_unavailable",
      detail: "evidence_expired",
      lastSuccessAt: evidence.observedAt,
      refreshHint: buildRefreshHint(evidence.observedAt)
    };
  }

  // Previously confirmed type/mapping actually changed → stale (priority over unsupported).
  const confirmed = input.confirmed ?? undefined;
  if (confirmed?.mappingFingerprint && confirmed.mappingFingerprint !== evidence.mappingFingerprint) {
    return stale("confirmed_mapping_changed", lastSuccessAt);
  }
  if (confirmed?.tableType && confirmed.tableType !== evidence.tableType) {
    return stale("confirmed_table_type_changed", lastSuccessAt);
  }

  // Only ordinary physical base tables are eligible.
  if (evidence.tableType !== "BASE TABLE") {
    return unsupported(`table_type_not_base:${evidence.tableType}`, lastSuccessAt);
  }
  if (evidence.evidenceKind === "doris_fe_internal") {
    if (evidence.catalog !== "internal") {
      return unsupported("internal_catalog_mapping_conflict", lastSuccessAt);
    }
  } else if (evidence.evidenceKind === "doris_fe_hms_external") {
    if (!evidence.catalog || evidence.catalog === "internal") {
      return unsupported("external_catalog_mapping_invalid", lastSuccessAt);
    }
    if (!evidence.hmsTableKind || !ORDINARY_HIVE_STORAGE_TABLE_KINDS.has(evidence.hmsTableKind)) {
      return unsupported("hms_table_kind_unsupported", lastSuccessAt);
    }
    if (evidence.partitionKeys.length !== 1) {
      return unsupported("external_partition_key_unsupported", lastSuccessAt);
    }
    const key = evidence.partitionKeys[0]!;
    if (!key.name.trim() || !PROVEN_DATE_PARTITION_PROOFS.has(key.dateFormatProof)) {
      return unsupported("external_partition_key_unproven", lastSuccessAt);
    }
  } else if (evidence.evidenceKind === "mysql_information_schema") {
    if (evidence.catalog !== "") {
      return unsupported("mysql_catalog_mapping_conflict", lastSuccessAt);
    }
  } else {
    return unsupported("evidence_kind_unsupported", lastSuccessAt);
  }

  const needsRefreshWarning = ageMs >= COMPILE_EVIDENCE_REFRESH_WARNING_MS;
  return {
    ok: true,
    status: "verified",
    evidence,
    ageMs,
    needsRefreshWarning,
    lastSuccessAt: evidence.observedAt,
    ...(needsRefreshWarning ? { refreshHint: buildRefreshHint(evidence.observedAt) } : {})
  };
}

function buildRefreshHint(lastSuccessAt: string): string {
  return `请授权管理者在证据过期前执行受控元数据同步刷新（最后成功时间：${lastSuccessAt}，有效期 24 小时）`;
}

// ─── Controlled routing ──────────────────────────────────────────────────────

export type CompileDialect = "doris" | "mysql";
export type CompileTransport = "fe_mysql" | "mysql";
export type CompileRoutingMarker = "doris_internal" | "doris_external" | "mysql";

export interface ResolveCompileTargetRoutingInput {
  connection: Pick<
    ConnectionInfo,
    "id" | "engine" | "driver" | "wireProtocol" | "database" | "catalog" | "origin" | "transport"
  >;
  instanceId: string;
  evidence: CompileBaseTableEvidence;
}

export type CompileTargetRoutingResult =
  | {
      ok: true;
      dialect: CompileDialect;
      transport: CompileTransport;
      routingMarker: CompileRoutingMarker;
      instanceId: string;
      connectionId: string;
      catalog: string | null;
      database: string;
      table: string;
      /** Physical target without quoting: `catalog.db.table` / `db.table`. */
      physicalTable: string;
      segments: readonly string[];
      evidenceKind: CompileEvidenceKind;
      mappingFingerprint: string;
    }
  | { ok: false; reason: "compile_unsupported"; detail: string };

function normalizeToken(value: string | undefined | null): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * Resolve dialect + physical identifier strictly from controlled connection
 * config + verified evidence. Never infers from connection id/name or from
 * MySQL wire protocol alone; never routes external catalogs to a Hive service.
 */
export function resolveCompileTargetRouting(
  input: ResolveCompileTargetRoutingInput
): CompileTargetRoutingResult {
  const connection = input.connection;
  const evidence = input.evidence;
  if (connection.origin === "hive" || connection.wireProtocol === "native" || connection.transport === "http") {
    return { ok: false, reason: "compile_unsupported", detail: "hive_service_not_compile_target" };
  }
  // Controlled engine mapping — wireProtocol alone is never sufficient.
  const engine = normalizeToken(connection.engine);
  let dialect: CompileDialect;
  if (engine === "doris" || engine === "apache-doris") {
    dialect = "doris";
  } else if (engine === "mysql") {
    dialect = "mysql";
  } else {
    return {
      ok: false,
      reason: "compile_unsupported",
      detail: engine ? `unsupported_engine:${engine}` : "missing_engine_mapping"
    };
  }

  if (typeof evidence.schema !== "string" || !evidence.schema || typeof evidence.table !== "string" || !evidence.table) {
    return { ok: false, reason: "compile_unsupported", detail: "missing_physical_identity" };
  }

  if (dialect === "mysql") {
    if (evidence.evidenceKind !== "mysql_information_schema") {
      return { ok: false, reason: "compile_unsupported", detail: "evidence_kind_mapping_conflict" };
    }
    if (evidence.catalog !== "") {
      return { ok: false, reason: "compile_unsupported", detail: "mysql_catalog_mapping_conflict" };
    }
    const configuredDatabase = typeof connection.database === "string" ? connection.database.trim() : "";
    if (!configuredDatabase) {
      return { ok: false, reason: "compile_unsupported", detail: "missing_database_mapping" };
    }
    if (configuredDatabase !== evidence.schema) {
      return { ok: false, reason: "compile_unsupported", detail: "schema_mapping_conflict" };
    }
    return {
      ok: true,
      dialect: "mysql",
      transport: "mysql",
      routingMarker: "mysql",
      instanceId: input.instanceId,
      connectionId: connection.id,
      catalog: null,
      database: evidence.schema,
      table: evidence.table,
      physicalTable: `${evidence.schema}.${evidence.table}`,
      segments: [evidence.schema, evidence.table],
      evidenceKind: evidence.evidenceKind,
      mappingFingerprint: evidence.mappingFingerprint
    };
  }

  // Doris: internal native tables or external Hive catalogs via FE MySQL protocol.
  if (evidence.evidenceKind === "mysql_information_schema") {
    return { ok: false, reason: "compile_unsupported", detail: "evidence_kind_mapping_conflict" };
  }
  const explicitCatalog = typeof connection.catalog === "string" && connection.catalog.trim()
    ? connection.catalog.trim()
    : (splitCatalogDatabase(connection.database)?.catalog ?? "");
  const split = splitCatalogDatabase(connection.database);
  if (
    typeof connection.catalog === "string" &&
    connection.catalog.trim() &&
    split?.catalog &&
    connection.catalog.trim() !== split.catalog
  ) {
    return { ok: false, reason: "compile_unsupported", detail: "catalog_mapping_conflict" };
  }
  const configuredDatabase = split
    ? split.database
    : (typeof connection.database === "string" ? connection.database.trim() : "");

  if (configuredDatabase && configuredDatabase !== evidence.schema) {
    return { ok: false, reason: "compile_unsupported", detail: "schema_mapping_conflict" };
  }

  let catalog: string;
  let routingMarker: CompileRoutingMarker;
  if (evidence.evidenceKind === "doris_fe_internal") {
    if (evidence.catalog !== "internal") {
      return { ok: false, reason: "compile_unsupported", detail: "internal_catalog_mapping_conflict" };
    }
    if (explicitCatalog && explicitCatalog !== "internal") {
      return { ok: false, reason: "compile_unsupported", detail: "catalog_mapping_conflict" };
    }
    catalog = "internal";
    routingMarker = "doris_internal";
  } else {
    if (!evidence.catalog || evidence.catalog === "internal") {
      return { ok: false, reason: "compile_unsupported", detail: "external_catalog_mapping_invalid" };
    }
    // The external FE catalog mapping must be explicit in controlled config.
    if (!explicitCatalog) {
      return { ok: false, reason: "compile_unsupported", detail: "missing_external_catalog_mapping" };
    }
    if (explicitCatalog !== evidence.catalog) {
      return { ok: false, reason: "compile_unsupported", detail: "catalog_mapping_conflict" };
    }
    catalog = evidence.catalog;
    routingMarker = "doris_external";
  }

  return {
    ok: true,
    dialect: "doris",
    transport: "fe_mysql",
    routingMarker,
    instanceId: input.instanceId,
    connectionId: connection.id,
    catalog,
    database: evidence.schema,
    table: evidence.table,
    physicalTable: `${catalog}.${evidence.schema}.${evidence.table}`,
    segments: [catalog, evidence.schema, evidence.table],
    evidenceKind: evidence.evidenceKind,
    mappingFingerprint: evidence.mappingFingerprint
  };
}
