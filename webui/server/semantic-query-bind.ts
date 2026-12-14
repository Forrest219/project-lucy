/**
 * REQ-0126 — Query-Bind Guard helpers (L1 static + L2 live).
 * Consumed exclusively via {@link runSemanticTableCheck} in semantic-checks.ts.
 */
import { createHash } from "node:crypto";
import { readLiveTables, type LiveTablesResponse } from "./live-tables";
import { readSchemaColumns, type ReadSchemaColumnsDeps } from "./schema-structure";
import { readConnections } from "./project";
export type QueryBindCheckReason = {
  code: string;
  message: string;
  severity: "blocking" | "warning" | "info";
};
import type { readLiveTables as readLiveTablesFn } from "./live-tables";
import type { readSchemaColumns as readSchemaColumnsFn } from "./schema-structure";
import type { readConnections as readConnectionsFn } from "./project";
import type { SemanticTableIdentity } from "./semantic-identity";
import { resolveConnectionEngine, type ConnectionEngineSource } from "./semantic-table-name";

export const QUERY_BIND_WARNING_CODES = [
  "QUERY_BIND_REF_UNKNOWN",
  "QUERY_BIND_MANIFEST_EXPR",
  "QUERY_BIND_DIALECT_HINT",
  "QUERY_BIND_IMPORT_DROPPED",
  "QUERY_BIND_TABLE_MISSING",
  "QUERY_BIND_COLUMN_MISSING"
] as const;

export type QueryBindWarningCode = (typeof QUERY_BIND_WARNING_CODES)[number];

export type QueryBindRisk = {
  code: QueryBindWarningCode;
  message: string;
  connectionId: string;
  sourceName: string;
  schema?: string;
  physicalTable?: string;
};

export const QUERY_BIND_PROBE_TIMEOUT_DEFAULT_MS = 10_000;
export const QUERY_BIND_PROBE_TIMEOUT_MIN_MS = 2_000;
export const QUERY_BIND_PROBE_TIMEOUT_MAX_MS = 30_000;

export function clampQueryBindProbeTimeoutMs(value: number | undefined): number {
  const raw = value ?? QUERY_BIND_PROBE_TIMEOUT_DEFAULT_MS;
  return Math.min(QUERY_BIND_PROBE_TIMEOUT_MAX_MS, Math.max(QUERY_BIND_PROBE_TIMEOUT_MIN_MS, raw));
}

function valueAsRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function columnNamesFromColumns(columns: unknown): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(columns)) return names;
  for (const column of columns) {
    const record = valueAsRecord(column);
    if (typeof record.name === "string" && record.name.trim()) {
      names.add(record.name.trim());
    }
  }
  return names;
}

function overlayDerivedColumnNames(overlay: Record<string, unknown> | null): Set<string> {
  const names = new Set<string>();
  if (!overlay || !Array.isArray(overlay.columns)) return names;
  for (const column of overlay.columns) {
    const record = valueAsRecord(column);
    const name = typeof record.name === "string" ? record.name.trim() : "";
    if (!name) continue;
    const hasExpr = typeof record.expr === "string" && record.expr.trim().length > 0;
    if (hasExpr) names.add(name);
  }
  return names;
}

const IDENT_TOKEN = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;

function tokensFromExpr(expr: string): string[] {
  const skip = new Set([
    "sum",
    "count",
    "avg",
    "min",
    "max",
    "and",
    "or",
    "not",
    "null",
    "true",
    "false",
    "case",
    "when",
    "then",
    "else",
    "end",
    "distinct",
    "as",
    "on",
    "in",
    "is"
  ]);
  const out: string[] = [];
  const withoutStrings = expr.replace(/'(?:''|[^'])*'/g, " ");
  for (const match of withoutStrings.matchAll(IDENT_TOKEN)) {
    const token = match[1]!;
    if (skip.has(token.toLowerCase())) continue;
    out.push(token);
  }
  return out;
}

function collectReferencedColumns(
  overlay: Record<string, unknown> | null,
  manifestTable: Record<string, unknown>
): string[] {
  const refs: string[] = [];
  for (const grain of stringArray(overlay?.grain)) refs.push(grain);
  if (Array.isArray(overlay?.measures)) {
    for (const measure of overlay.measures) {
      const record = valueAsRecord(measure);
      if (typeof record.expr === "string") refs.push(...tokensFromExpr(record.expr));
      if (typeof record.field === "string") refs.push(record.field);
    }
  }
  if (Array.isArray(overlay?.segments)) {
    for (const segment of overlay.segments) {
      const record = valueAsRecord(segment);
      if (typeof record.expr === "string") refs.push(...tokensFromExpr(record.expr));
      if (typeof record.field === "string") refs.push(record.field);
    }
  }
  if (Array.isArray(overlay?.joins)) {
    for (const join of overlay.joins) {
      const record = valueAsRecord(join);
      if (typeof record.on === "string") refs.push(...tokensFromExpr(record.on));
      if (typeof record.expr === "string") refs.push(...tokensFromExpr(record.expr));
    }
  }
  const manifestExpr = typeof manifestTable.expr === "string" ? manifestTable.expr : "";
  if (manifestExpr) refs.push(...tokensFromExpr(manifestExpr));
  return refs;
}

function resolvePhysicalTableRef(
  overlay: Record<string, unknown> | null,
  manifestTable: Record<string, unknown>,
  identity: SemanticTableIdentity
): { schema: string; tableName: string; qualified: string; segments: number } | null {
  const tableRef =
    (typeof overlay?.table === "string" && overlay.table.trim()) ||
    (typeof manifestTable.table === "string" && manifestTable.table.trim()) ||
    "";
  if (!tableRef) return null;
  const parts = tableRef.split(".").filter(Boolean);
  if (parts.length === 0) return null;
  const tableName = parts[parts.length - 1]!;
  const schema =
    parts.length >= 2 && identity.schema && parts.includes(identity.schema)
      ? identity.schema
      : parts.length >= 2
        ? parts[parts.length - 2]!
        : identity.schema;
  return { schema, tableName, qualified: tableRef, segments: parts.length };
}

/**
 * REQ-0246 D1 — `QUERY_BIND_DIALECT_HINT` 新语义。
 *
 * SQL Server 的「两段/三段」期望提示已由 D1 发布窗口门禁接管：
 * - 两段名首段 ∈ knownSchemas：放行（D1 产生 `SQLSERVER_AMBIGUOUS_TWO_PART` warning）；
 * - 两段名首段 ∉ knownSchemas：由 D1 门禁拒绝（`SQLSERVER_SCHEMA_SEGMENT_MISSING`）；
 * - 三段名：放行。
 * 因此 SQL Server 分支不再产生任何「期望两段」的 `QUERY_BIND_DIALECT_HINT`，
 * 避免与 D1 语义相反的误导。Doris 分支保持独立不变。
 *
 * 引擎解析统一走 `resolveConnectionEngine`（入参优先 `conn`／`engine`，
 * `driver` 仅作向后兼容回退）。
 */
function resolveQueryBindEngine(input: {
  conn?: ConnectionEngineSource | null;
  engine?: string;
  driver?: string;
}): string | undefined {
  if (input.engine) return resolveConnectionEngine({ engine: input.engine });
  if (input.conn) return resolveConnectionEngine(input.conn);
  if (input.driver) return resolveConnectionEngine({ driver: input.driver });
  return undefined;
}

export function detectL1QueryBindWarnings(input: {
  identity: SemanticTableIdentity;
  manifestTable: Record<string, unknown>;
  overlay: Record<string, unknown> | null;
  /** REQ-0246 — 连接配置（优先）；用于统一引擎解析。 */
  conn?: ConnectionEngineSource | null;
  /** REQ-0246 — 已解析引擎（与 `conn` 二选一）。 */
  engine?: string;
  /** 兼容既有调用：仅传 driver 时按 `resolveConnectionEngine` 归一。 */
  driver?: string;
  importDroppedKeys?: string[];
}): QueryBindCheckReason[] {
  const reasons: QueryBindCheckReason[] = [];
  const allowed = columnNamesFromColumns(input.manifestTable.columns);
  for (const name of overlayDerivedColumnNames(input.overlay)) allowed.add(name);
  for (const name of columnNamesFromColumns(input.overlay?.columns)) allowed.add(name);

  const unknownRefs = new Set<string>();
  for (const ref of collectReferencedColumns(input.overlay, input.manifestTable)) {
    if (!allowed.has(ref)) unknownRefs.add(ref);
  }
  if (unknownRefs.size > 0) {
    reasons.push({
      code: "QUERY_BIND_REF_UNKNOWN",
      message: `语义定义引用了未声明的列：${Array.from(unknownRefs).sort().join("、")}`,
      severity: "warning"
    });
  }

  if (Array.isArray(input.manifestTable.columns)) {
    for (const column of input.manifestTable.columns) {
      const record = valueAsRecord(column);
      if (typeof record.expr === "string" && record.expr.trim()) {
        const name = typeof record.name === "string" ? record.name : "<unknown>";
        reasons.push({
          code: "QUERY_BIND_MANIFEST_EXPR",
          message: `Schema Manifest 列「${name}」含派生 expr，易导致查询期列解析失败。`,
          severity: "warning"
        });
      }
    }
  }

  const physical = resolvePhysicalTableRef(input.overlay, input.manifestTable, input.identity);
  const engine = resolveQueryBindEngine(input);
  if (physical) {
    // REQ-0246 D1：SQL Server 的段数提示移至发布窗口门禁（不可被 ack 越过），
    // 本处不再产生与 D1 语义相反的「期望两段」warning。
    if (engine === "doris" && physical.segments === 2) {
      reasons.push({
        code: "QUERY_BIND_DIALECT_HINT",
        message: `Doris 外表连接常见三段 catalog.schema.table，当前仅为两段：${physical.qualified}`,
        severity: "warning"
      });
    }
  }

  const dropped = (input.importDroppedKeys ?? []).filter((key) => key === "columns" || key === "joins");
  if (dropped.length > 0) {
    reasons.push({
      code: "QUERY_BIND_IMPORT_DROPPED",
      message: `导入已丢弃 ${dropped.join("、")}，可能与库结构不一致。`,
      severity: "warning"
    });
  }

  return reasons;
}

export type QueryBindL2Outcome = "not_run" | "success" | "blocked" | "unknown";

export type QueryBindCheckRuntimeOptions = {
  queryBindProbeTimeoutMs?: number;
  skipQueryBindL2?: boolean;
  queryBindDeps?: {
    readLiveTables?: typeof readLiveTablesFn;
    readSchemaColumns?: typeof readSchemaColumnsFn;
    readConnections?: typeof readConnectionsFn;
  };
};

export async function detectL2QueryBindWarnings(
  projectRoot: string,
  identity: SemanticTableIdentity,
  manifestTable: Record<string, unknown>,
  overlay: Record<string, unknown> | null,
  options: QueryBindCheckRuntimeOptions
): Promise<{ reasons: QueryBindCheckReason[]; outcome: QueryBindL2Outcome }> {
  if (options.skipQueryBindL2) return { reasons: [], outcome: "not_run" };
  const physical = resolvePhysicalTableRef(overlay, manifestTable, identity);
  if (!physical) return { reasons: [], outcome: "not_run" };

  const probeTimeoutMs = clampQueryBindProbeTimeoutMs(options.queryBindProbeTimeoutMs);
  const readLiveTablesImpl = options.queryBindDeps?.readLiveTables ?? readLiveTables;
  const readSchemaColumnsImpl = options.queryBindDeps?.readSchemaColumns ?? readSchemaColumns;

  let live: LiveTablesResponse;
  try {
    live = await Promise.race([
      readLiveTablesImpl(projectRoot, identity.connectionId, physical.schema, {
        purpose: "manual",
        refresh: true
      }),
      new Promise<LiveTablesResponse>((_, reject) =>
        setTimeout(() => reject(new Error("query_bind_probe_timeout")), probeTimeoutMs)
      )
    ]);
  } catch {
    return { reasons: [], outcome: "blocked" };
  }

  if (live.status !== "ok") {
    return { reasons: [], outcome: live.reason === "QUERY_FAILED" ? "unknown" : "blocked" };
  }

  const liveTableNames = new Set(live.tables.map((entry) => entry.table));
  const reasons: QueryBindCheckReason[] = [];
  if (!liveTableNames.has(physical.tableName)) {
    reasons.push({
      code: "QUERY_BIND_TABLE_MISSING",
      message: `物理表 ${physical.schema}.${physical.tableName} 不在当前库表清单中。`,
      severity: "warning"
    });
    return { reasons, outcome: "success" };
  }

  const schemaDeps: ReadSchemaColumnsDeps = {
    mode: "per-table",
    tables: [physical.tableName],
    requestTimeoutMs: probeTimeoutMs,
    ...(options.queryBindDeps?.readConnections
      ? { readConnectionsImpl: options.queryBindDeps.readConnections }
      : {})
  };
  let columnRead: Awaited<ReturnType<typeof readSchemaColumns>>;
  try {
    columnRead = await Promise.race([
      readSchemaColumnsImpl(projectRoot, identity.connectionId, physical.schema, schemaDeps),
      new Promise<Awaited<ReturnType<typeof readSchemaColumns>>>((_, reject) =>
        setTimeout(() => reject(new Error("query_bind_column_probe_timeout")), probeTimeoutMs)
      )
    ]);
  } catch {
    return { reasons, outcome: "blocked" };
  }

  if (columnRead.status !== "ok") {
    return { reasons, outcome: "blocked" };
  }

  const liveCols = new Set(
    columnRead.columns
      .filter((row) => row.table === physical.tableName || !row.table)
      .map((row) => row.column)
  );
  const manifestCols = columnNamesFromColumns(manifestTable.columns);
  const overlayCols = columnNamesFromColumns(overlay?.columns);
  const derivedOverlay = overlayDerivedColumnNames(overlay);
  const missing: string[] = [];
  for (const name of manifestCols) {
    if (derivedOverlay.has(name)) continue;
    if (!liveCols.has(name)) missing.push(name);
  }
  for (const name of overlayCols) {
    if (derivedOverlay.has(name)) continue;
    if (!manifestCols.has(name) && !liveCols.has(name)) missing.push(name);
  }
  if (missing.length > 0) {
    reasons.push({
      code: "QUERY_BIND_COLUMN_MISSING",
      message: `物理表缺少非派生列：${Array.from(new Set(missing)).sort().join("、")}`,
      severity: "warning"
    });
  }

  return { reasons, outcome: "success" };
}

export function isQueryBindReason(code: string): boolean {
  return QUERY_BIND_WARNING_CODES.includes(code as QueryBindWarningCode);
}

export function collectQueryBindRisks(
  reasons: readonly QueryBindCheckReason[],
  identity: SemanticTableIdentity,
  context?: { physicalTable?: string }
): QueryBindRisk[] {
  const risks: QueryBindRisk[] = [];
  for (const reason of reasons) {
    if (!isQueryBindReason(reason.code)) continue;
    risks.push({
      code: reason.code as QueryBindWarningCode,
      message: reason.message,
      connectionId: identity.connectionId,
      sourceName: identity.table,
      schema: identity.schema,
      ...(context?.physicalTable ? { physicalTable: context.physicalTable } : {})
    });
  }
  return risks;
}

export function queryBindRiskDigest(risks: readonly QueryBindRisk[]): string {
  const stable = [...risks]
    .map((risk) => ({
      code: risk.code,
      message: risk.message,
      connectionId: risk.connectionId,
      sourceName: risk.sourceName,
      schema: risk.schema ?? "",
      physicalTable: risk.physicalTable ?? ""
    }))
    .sort((a, b) =>
      `${a.connectionId}/${a.sourceName}/${a.code}/${a.message}`.localeCompare(
        `${b.connectionId}/${b.sourceName}/${b.code}/${b.message}`
      )
    );
  return createHash("sha256").update(JSON.stringify(stable), "utf8").digest("hex");
}

export function rollupQueryBindRisks(risks: readonly QueryBindRisk[]): {
  queryBindRisks: QueryBindRisk[];
  riskDigest: string;
} {
  const queryBindRisks = [...risks];
  return { queryBindRisks, riskDigest: queryBindRiskDigest(queryBindRisks) };
}
