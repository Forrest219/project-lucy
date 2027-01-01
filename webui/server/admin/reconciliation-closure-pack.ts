/**
 * REQ-0289 — closure evidence pack (`export?pack=closure_v1`).
 *
 * Four reconciliation dimensions derived from the same frozen, as-of-S scope
 * rows as `usage` / `export`:
 *   - business_party : access_log.user_id
 *   - assistant      : actor_id → matched_role_id → reported_role → reported_client
 *                      → client → inferred_client → lucy_platform
 *   - table          : access_log_sources connectionId / schema / table triple
 *                      (incomplete identities kept separate, never merged by name)
 *   - asset          : access_log.tables[] (tool target asset identities)
 *
 * Missing identities enter the `unknown` bucket with an explicit null reason;
 * nothing is guessed or fabricated. Everything stays read-only and uses the
 * existing CSV cell defense (formula injection guarded, null preserved).
 */

import { sha256Hex } from "../config-digest.js";
import {
  PRIMARY_STATUS_BUCKETS,
  getReconciliationPorts,
  toReconciliationUnit,
  type AccessLogRow,
  type PrimaryStatusBucket,
  type SourceRow
} from "./reconciliation.js";
import type { ReconciliationContext } from "./reconciliation-context.js";
import {
  projectAuditToolDisplay,
  type AuditToolDisplayProjection
} from "../mcp/tool-name-projection.js";

/** Extra access_log columns used only by the closure pack mappings. */
type ClosureAccessLogRow = AccessLogRow & {
  client?: string | null;
  actor_id?: string | null;
  matched_role_id?: string | null;
  reported_role?: string | null;
  reported_client?: string | null;
  inferred_client?: string | null;
  tables?: unknown;
};
import { reconciliationCsvCell } from "./reconciliation-csv.js";
import type { CompletenessExplanation } from "./reconciliation-completeness.js";

export const CLOSURE_DIMENSIONS = [
  "business_party",
  "assistant",
  "table",
  "asset"
] as const;

export type ClosureDimension = (typeof CLOSURE_DIMENSIONS)[number];

export type ClosureIdentityFields = {
  connectionId: string | null;
  schema: string | null;
  table: string | null;
  physicalTable: string | null;
  identityComplete: boolean | null;
};

export type ClosureSummaryRow = ClosureIdentityFields & {
  dimension: ClosureDimension;
  groupKey: string;
  nullReason: string | null;
  callCount: number;
  attemptCount: number;
  unknownCount: number;
  differenceCount: number;
  buckets: Record<PrimaryStatusBucket, number>;
  evidenceRefCount: number;
  evidenceRefs: string[];
};

export type ClosureDetailRow = ClosureIdentityFields & {
  dimension: ClosureDimension;
  groupKey: string;
  nullReason: string | null;
  unitId: string;
  turnId: string | null;
  ts: string;
  tool: string;
  requestId: string;
  primaryStatus: PrimaryStatusBucket;
  primaryStatusNullReason: string | null;
  durationMs: number | null;
  durationNullReason: string | null;
  evidenceRef: string;
  /** REQ-0378 F05 — additive display projection (CSV columns stay unchanged). */
  toolDisplay?: AuditToolDisplayProjection;
};

export type ClosurePageInfo = {
  limit: number;
  cursor: string | null;
  nextCursor: string | null;
  returned: number;
  totalMatched: number;
  complete: boolean;
};

export type ClosureCsvFile = {
  name: string;
  csv: string;
  rowCount: number;
  sha256: string;
};

export type ClosureCsvManifest = {
  schemaVersion: "audit-reconciliation-csv-manifest/v1";
  pack: "closure_v1";
  context: ReconciliationContext;
  generatedAt: string;
  files: Array<{ name: string; sha256: string; rowCount: number }>;
  relationKeys: {
    dimensionToCall: string;
    summaryToDetail: string;
  };
  dimensionMappings: Record<ClosureDimension, string>;
  exclusions: Array<{ id: string; detail: string }>;
  page: ClosurePageInfo;
  completeness: {
    watermarkSeq: number;
    snapshotId: string;
    metricUnit: string;
    derivationVersion: string;
    classificationVersion: string;
    complete: boolean;
    status: CompletenessExplanation["status"];
    note: string;
  };
  completenessExplanation: CompletenessExplanation;
};

export const CLOSURE_DIMENSION_MAPPINGS: Record<ClosureDimension, string> = {
  business_party: "access_log.user_id（业务方用户身份）；缺失 → unknown + null_reason",
  assistant:
    "access_log.actor_id → matched_role_id → reported_role → reported_client → client → inferred_client → lucy_platform；缺失 → unknown + null_reason",
  table:
    "access_log_sources connection_id/schema_name/source_name 三元组；身份不完整单列，无来源引用 → unknown + null_reason",
  asset:
    "access_log.tables[]（工具目标资产身份）；缺失 → unknown + null_reason"
};

function nonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function firstNonEmpty(...values: unknown[]): string | null {
  for (const value of values) {
    const normalized = nonEmpty(value);
    if (normalized) return normalized;
  }
  return null;
}

function parseAssetIdentities(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === "string" ? item.trim() : typeof item === "number" ? String(item) : ""))
      .filter((item) => item.length > 0);
  }
  const text = nonEmpty(raw);
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => (typeof item === "string" ? item.trim() : typeof item === "number" ? String(item) : ""))
        .filter((item) => item.length > 0);
    }
  } catch {
    // Fall through: a non-JSON raw value is still a verifiable single identity.
  }
  return [text];
}

type ResolvedKey = {
  dimension: ClosureDimension;
  groupKey: string;
  nullReason: string | null;
  identity: ClosureIdentityFields;
};

const EMPTY_IDENTITY: ClosureIdentityFields = {
  connectionId: null,
  schema: null,
  table: null,
  physicalTable: null,
  identityComplete: null
};

function tableIdentityOfSource(source: SourceRow): ResolvedKey {
  const connectionId = nonEmpty(source.connection_id);
  const schema = nonEmpty(source.schema_name);
  const table = nonEmpty(source.source_name);
  const physicalTable = nonEmpty(source.physical_table);
  const identityComplete = Boolean(connectionId && schema && table);
  const groupKey = identityComplete
    ? JSON.stringify([connectionId, schema, table])
    : JSON.stringify([connectionId, schema, table, physicalTable]);
  return {
    dimension: "table",
    groupKey,
    nullReason: identityComplete ? null : "not_collected",
    identity: {
      connectionId,
      schema,
      table,
      physicalTable,
      identityComplete
    }
  };
}

/** One row's dimension keys (deduplicated per dimension+key). */
export function resolveClosureKeys(
  row: AccessLogRow,
  sources: readonly SourceRow[]
): ResolvedKey[] {
  const keys: ResolvedKey[] = [];

  const businessParty = nonEmpty(row.user_id);
  keys.push({
    dimension: "business_party",
    groupKey: businessParty ?? "unknown",
    nullReason: businessParty ? null : "not_collected",
    identity: EMPTY_IDENTITY
  });

  const extended = row as ClosureAccessLogRow;
  const assistant = firstNonEmpty(
    extended.actor_id,
    extended.matched_role_id,
    extended.reported_role,
    extended.reported_client,
    extended.client,
    extended.inferred_client,
    row.lucy_platform
  );
  keys.push({
    dimension: "assistant",
    groupKey: assistant ?? "unknown",
    nullReason: assistant ? null : "not_collected",
    identity: EMPTY_IDENTITY
  });

  if (sources.length === 0) {
    keys.push({
      dimension: "table",
      groupKey: "unknown",
      nullReason: "not_collected",
      identity: { ...EMPTY_IDENTITY, identityComplete: false }
    });
  } else {
    for (const source of sources) keys.push(tableIdentityOfSource(source));
  }

  const assets = parseAssetIdentities(extended.tables);
  if (assets.length === 0) {
    keys.push({
      dimension: "asset",
      groupKey: "unknown",
      nullReason: "not_collected",
      identity: EMPTY_IDENTITY
    });
  } else {
    for (const asset of assets) {
      keys.push({
        dimension: "asset",
        groupKey: asset,
        nullReason: null,
        identity: EMPTY_IDENTITY
      });
    }
  }

  const seen = new Set<string>();
  return keys.filter((key) => {
    const dedupeKey = `${key.dimension}::${key.groupKey}`;
    if (seen.has(dedupeKey)) return false;
    seen.add(dedupeKey);
    return true;
  });
}

function statusOf(row: AccessLogRow, context: ReconciliationContext): {
  primaryStatus: PrimaryStatusBucket;
  nullReason: string | null;
} {
  const facts = getReconciliationPorts().primaryStatus.derive(toReconciliationUnit(row), context);
  return {
    primaryStatus: facts.primaryStatus,
    nullReason: facts.nullReasons.primaryStatus ?? null
  };
}

type SummaryAccumulator = {
  dimension: ClosureDimension;
  groupKey: string;
  nullReason: string | null;
  identity: ClosureIdentityFields;
  callIds: Set<string>;
  attemptIds: Set<string>;
  differenceIds: Set<string>;
  unknownCount: number;
  buckets: Record<PrimaryStatusBucket, number>;
};

function emptyBuckets(): Record<PrimaryStatusBucket, number> {
  const buckets = {} as Record<PrimaryStatusBucket, number>;
  for (const bucket of PRIMARY_STATUS_BUCKETS) buckets[bucket] = 0;
  return buckets;
}

export function buildClosureSummary(input: {
  context: ReconciliationContext;
  rows: readonly AccessLogRow[];
  sourcesByCall: Map<number, SourceRow[]>;
  differences?: ReadonlyArray<{ id: string; detail: string; affectedCallIds: string[] }>;
}): ClosureSummaryRow[] {
  const differencesByCall = new Map<string, Set<string>>();
  for (const difference of input.differences ?? []) {
    for (const callId of difference.affectedCallIds) {
      const set = differencesByCall.get(String(callId));
      if (set) set.add(difference.id);
      else differencesByCall.set(String(callId), new Set([difference.id]));
    }
  }
  const accumulators = new Map<string, SummaryAccumulator>();
  for (const row of input.rows) {
    const status = statusOf(row, input.context);
    const callId = String(row.id);
    const rowDifferences = differencesByCall.get(callId);
    const keys = resolveClosureKeys(row, input.sourcesByCall.get(Number(row.id)) ?? []);
    for (const key of keys) {
      const mapKey = `${key.dimension}::${key.groupKey}`;
      let acc = accumulators.get(mapKey);
      if (!acc) {
        acc = {
          dimension: key.dimension,
          groupKey: key.groupKey,
          nullReason: key.nullReason,
          identity: key.identity,
          callIds: new Set(),
          attemptIds: new Set(),
          differenceIds: new Set(),
          unknownCount: 0,
          buckets: emptyBuckets()
        };
        accumulators.set(mapKey, acc);
      }
      if (acc.callIds.has(callId)) continue;
      acc.callIds.add(callId);
      acc.buckets[status.primaryStatus] += 1;
      if (key.nullReason) acc.unknownCount += 1;
      const attemptId = nonEmpty((row as { attempt_id?: unknown }).attempt_id);
      if (attemptId) acc.attemptIds.add(attemptId);
      if (rowDifferences) {
        for (const differenceId of rowDifferences) acc.differenceIds.add(differenceId);
      }
    }
  }
  const dimensionOrder = new Map(CLOSURE_DIMENSIONS.map((dimension, index) => [dimension, index]));
  return [...accumulators.values()]
    .sort((left, right) => {
      const order = (dimensionOrder.get(left.dimension) ?? 0) - (dimensionOrder.get(right.dimension) ?? 0);
      if (order !== 0) return order;
      return left.groupKey < right.groupKey ? -1 : left.groupKey > right.groupKey ? 1 : 0;
    })
    .map((acc) => {
      const callIds = [...acc.callIds].sort();
      return {
        dimension: acc.dimension,
        groupKey: acc.groupKey,
        nullReason: acc.nullReason,
        ...acc.identity,
        callCount: callIds.length,
        attemptCount: acc.attemptIds.size,
        unknownCount: acc.unknownCount,
        differenceCount: acc.differenceIds.size,
        buckets: acc.buckets,
        evidenceRefCount: callIds.length,
        evidenceRefs: callIds.slice(0, 5).map((id) => `access_log:${id}`)
      };
    });
}

export function buildClosureDetail(input: {
  context: ReconciliationContext;
  rows: readonly AccessLogRow[];
  sourcesByCall: Map<number, SourceRow[]>;
}): ClosureDetailRow[] {
  const detail: ClosureDetailRow[] = [];
  const dimensionOrder = new Map(CLOSURE_DIMENSIONS.map((dimension, index) => [dimension, index]));
  for (const row of input.rows) {
    const status = statusOf(row, input.context);
    const keys = resolveClosureKeys(row, input.sourcesByCall.get(Number(row.id)) ?? []);
    const durationMs = typeof row.duration_ms === "number" ? row.duration_ms : null;
    const extendedRow = row as ClosureAccessLogRow & Record<string, unknown>;
    const toolDisplay = projectAuditToolDisplay({
      tool: row.tool,
      mcp_requested_name: (extendedRow.mcp_requested_name as string | null) ?? null,
      mcp_capability_id: (extendedRow.mcp_capability_id as string | null) ?? null,
      mcp_mapping_version: (extendedRow.mcp_mapping_version as string | null) ?? null,
      mcp_execution_name: (extendedRow.mcp_execution_name as string | null) ?? null,
      endpoint_id: (extendedRow.endpoint_id as string | null) ?? null,
      channel: (extendedRow.channel as string | null) ?? null
    });
    for (const key of keys) {
      detail.push({
        dimension: key.dimension,
        groupKey: key.groupKey,
        nullReason: key.nullReason,
        ...key.identity,
        unitId: String(row.id),
        turnId: row.effective_turn_id ?? row.lucy_turn_id ?? null,
        ts: String(row.ts ?? ""),
        tool: String(row.tool ?? ""),
        toolDisplay,
        requestId: String(row.request_id ?? ""),
        primaryStatus: status.primaryStatus,
        primaryStatusNullReason: status.nullReason,
        durationMs,
        durationNullReason: durationMs === null ? "not_collected" : null,
        evidenceRef: `access_log:${row.id}`
      });
    }
  }
  detail.sort((left, right) => {
    const order = (dimensionOrder.get(left.dimension) ?? 0) - (dimensionOrder.get(right.dimension) ?? 0);
    if (order !== 0) return order;
    if (left.groupKey !== right.groupKey) return left.groupKey < right.groupKey ? -1 : 1;
    return left.unitId < right.unitId ? -1 : left.unitId > right.unitId ? 1 : 0;
  });
  return detail;
}

function buildCsvFile(name: string, headers: readonly string[], rows: readonly unknown[][]): ClosureCsvFile {
  const lines = [headers.map(reconciliationCsvCell).join(",")];
  for (const row of rows) lines.push(row.map(reconciliationCsvCell).join(","));
  const csv = `${lines.join("\n")}\n`;
  return { name, csv, rowCount: rows.length, sha256: sha256Hex(csv) };
}

const SUMMARY_HEADERS = [
  "dimension",
  "group_key",
  "null_reason",
  "connection_id",
  "schema_name",
  "table_name",
  "physical_table",
  "identity_complete",
  "call_count",
  "attempt_count",
  "unknown_count",
  "difference_count",
  ...PRIMARY_STATUS_BUCKETS.map((bucket) => `primary_status_${bucket}`),
  "evidence_ref_count",
  "evidence_refs"
];

function summaryCsvRow(row: ClosureSummaryRow, context: ReconciliationContext): unknown[] {
  return [
    row.dimension,
    row.groupKey,
    row.nullReason,
    row.connectionId,
    row.schema,
    row.table,
    row.physicalTable,
    row.identityComplete,
    row.callCount,
    row.attemptCount,
    row.unknownCount,
    row.differenceCount,
    ...PRIMARY_STATUS_BUCKETS.map((bucket) => row.buckets[bucket]),
    row.evidenceRefCount,
    row.evidenceRefs.join("|"),
    context.watermarkSeq,
    context.metricUnit
  ];
}

const SUMMARY_HEADERS_FULL = [...SUMMARY_HEADERS, "watermark_seq", "metric_unit"];

const DETAIL_HEADERS_FULL = [
  "dimension",
  "group_key",
  "null_reason",
  "connection_id",
  "schema_name",
  "table_name",
  "physical_table",
  "identity_complete",
  "unit_id",
  "turn_id",
  "ts",
  "tool",
  "request_id",
  "primary_status",
  "primary_status_null_reason",
  "duration_ms",
  "duration_null_reason",
  "evidence_ref",
  "watermark_seq",
  "metric_unit"
];

function detailCsvRow(row: ClosureDetailRow, context: ReconciliationContext): unknown[] {
  return [
    row.dimension,
    row.groupKey,
    row.nullReason,
    row.connectionId,
    row.schema,
    row.table,
    row.physicalTable,
    row.identityComplete,
    row.unitId,
    row.turnId,
    row.ts,
    row.tool,
    row.requestId,
    row.primaryStatus,
    row.primaryStatusNullReason,
    row.durationMs,
    row.durationNullReason,
    row.evidenceRef,
    context.watermarkSeq,
    context.metricUnit
  ];
}

export function buildClosureCsvFiles(input: {
  context: ReconciliationContext;
  summary: readonly ClosureSummaryRow[];
  detail: readonly ClosureDetailRow[];
}): ClosureCsvFile[] {
  const { context } = input;
  const files: ClosureCsvFile[] = [
    buildCsvFile(
      "closure-summary.csv",
      SUMMARY_HEADERS_FULL,
      input.summary.map((row) => summaryCsvRow(row, context))
    )
  ];
  const detailFiles: Array<[ClosureDimension, string]> = [
    ["business_party", "closure-business-party.csv"],
    ["assistant", "closure-assistant.csv"],
    ["table", "closure-table.csv"],
    ["asset", "closure-asset.csv"]
  ];
  for (const [dimension, name] of detailFiles) {
    files.push(
      buildCsvFile(
        name,
        DETAIL_HEADERS_FULL,
        input.detail
          .filter((row) => row.dimension === dimension)
          .map((row) => detailCsvRow(row, context))
      )
    );
  }
  return files;
}

export function buildClosureManifest(input: {
  context: ReconciliationContext;
  files: readonly ClosureCsvFile[];
  exclusions: ReadonlyArray<{ id: string; detail: string }>;
  page: ClosurePageInfo;
  completenessExplanation: CompletenessExplanation;
}): ClosureCsvManifest {
  const { context, page } = input;
  const diagnostic = input.completenessExplanation.covers.course === "diagnostic";
  return {
    schemaVersion: "audit-reconciliation-csv-manifest/v1",
    pack: "closure_v1",
    context,
    generatedAt: context.generatedAt,
    files: input.files.map((file) => ({
      name: file.name,
      sha256: file.sha256,
      rowCount: file.rowCount
    })),
    relationKeys: {
      dimensionToCall: "detail.dimension+groupKey → detail.unitId",
      summaryToDetail: "summary.dimension+groupKey → detail.dimension+groupKey"
    },
    dimensionMappings: { ...CLOSURE_DIMENSION_MAPPINGS },
    exclusions: [...input.exclusions],
    page,
    completeness: {
      watermarkSeq: context.watermarkSeq,
      snapshotId: context.snapshotId,
      metricUnit: context.metricUnit,
      derivationVersion: context.derivationVersion,
      classificationVersion: context.classificationVersion,
      // R2：分页翻完与正式关单资格相互独立；诊断包即使翻完也不得签作完整。
      status: diagnostic ? "diagnostic_incomplete" : input.completenessExplanation.status,
      complete: !diagnostic && page.complete && input.completenessExplanation.status === "complete",
      note: diagnostic
        ? "诊断包仅供排查，不可用于正式关单"
        : page.complete
          ? "本次证据包覆盖该筛选下的全部匹配行"
          : "本次证据包为分页结果的一部分，不构成完整集合；请沿 nextCursor 翻完"
    },
    completenessExplanation: input.completenessExplanation
  };
}
