/**
 * REQ-0397 — pure call-monitor snapshot selection + set digest.
 *
 * Shared by the call-monitor aggregation worker (producing the reference
 * digest in the same read snapshot) and the trace read worker / export path
 * (replaying the exact ranking-set predicate). Must stay safe for both
 * read-only workers: no Fastify, no main-thread singletons, no HMAC secret.
 */
import { createHash, type Hash } from "node:crypto";
import type Database from "better-sqlite3";
import { yieldToEventLoop } from "../admin/yield-slices.js";
import { classifyUsage } from "../proxy/usage-classification.js";
import {
  isMcpAuditChannel,
  projectAuditToolDisplay,
  type AuditToolDisplayProjection
} from "../mcp/tool-name-projection.js";

export type MonitorToolMode = "capability" | "record";

export type MonitorSnapshotSelection = {
  tool: string;
  toolMode: MonitorToolMode;
  capabilityId: string | null;
  since: string;
  until: string;
  maxAccessLogId: number;
  membershipGeneration: number;
  count: number;
  setDigest: string;
};

export class MonitorSnapshotExpiredError extends Error {
  readonly code = "MONITOR_SNAPSHOT_EXPIRED";
  constructor(message = "monitor snapshot expired") {
    super(message);
    this.name = "MonitorSnapshotExpiredError";
  }
}

export function isMonitorSnapshotExpiredError(error: unknown): boolean {
  return (
    error instanceof MonitorSnapshotExpiredError ||
    (error as { code?: unknown } | null)?.code === "MONITOR_SNAPSHOT_EXPIRED"
  );
}

/** Row fields that define the snapshot set and row identity/digest. */
export const MONITOR_SNAPSHOT_ROW_FIELDS = [
  "id",
  "ts",
  "user_id",
  "tool",
  "outcome",
  "duration_ms",
  "request_id",
  "trace_id",
  "decision_reason",
  "eval_mark",
  "args_summary",
  "ingress_kind",
  "error_detail",
  "endpoint_id",
  "channel",
  "mcp_requested_name",
  "mcp_capability_id",
  "mcp_mapping_version",
  "mcp_execution_name",
  "primary_status",
  "tables"
] as const;

function parseJsonObject(value: string | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Existing access_log columns; legacy DBs may miss optional columns. */
function accessLogColumnNames(database: Database.Database): Set<string> {
  try {
    const rows = database.prepare("PRAGMA table_info(access_log)").all() as Array<{ name?: unknown }>;
    return new Set(rows.map((row) => String(row.name ?? "")));
  } catch {
    return new Set();
  }
}

/** Usage classification applied exactly like the call-monitor aggregation loop. */
export function classifyMonitorRowUsage(row: Record<string, unknown>): ReturnType<typeof classifyUsage> {
  return classifyUsage({
    tool: (row.tool ?? null) as string | null,
    outcome: (row.outcome ?? null) as string | null,
    ingressKind: (row.ingress_kind ?? null) as string | null,
    errorDetail: (row.error_detail ?? null) as string | null,
    evalMark: row.eval_mark === 1,
    args: parseJsonObject((row.args_summary ?? null) as string | null)
  });
}

export function projectionOfMonitorRow(row: Record<string, unknown>): AuditToolDisplayProjection {
  return projectAuditToolDisplay({
    tool: (row.tool ?? null) as string | null,
    mcp_requested_name: (row.mcp_requested_name ?? null) as string | null,
    mcp_capability_id: (row.mcp_capability_id ?? null) as string | null,
    mcp_mapping_version: (row.mcp_mapping_version ?? null) as string | null,
    mcp_execution_name: (row.mcp_execution_name ?? null) as string | null,
    endpoint_id: (row.endpoint_id ?? null) as string | null,
    channel: (row.channel ?? null) as string | null
  });
}

/**
 * Shared ranking-set eligibility: MCP channel + default usage, in the same
 * order as the call-monitor aggregation loop.
 */
export function isMonitorRankingRow(row: Record<string, unknown>): boolean {
  if (!isMcpAuditChannel(row as { channel?: string | null; endpoint_id?: string | null })) {
    return false;
  }
  return classifyMonitorRowUsage(row) === "default_usage";
}

/** True when a row belongs to the ranking item selected by the snapshot. */
export function matchesMonitorToolSelection(
  projection: AuditToolDisplayProjection,
  selection: Pick<MonitorSnapshotSelection, "tool" | "toolMode" | "capabilityId">
): boolean {
  if (projection.displayName !== selection.tool) return false;
  if (selection.toolMode === "capability") {
    if (selection.capabilityId !== null) return projection.capabilityId === selection.capabilityId;
    return projection.capabilityId !== null;
  }
  // `record` original-name fallback: only the unmapped recorded-tool bucket.
  return projection.capabilityId === null;
}

export function createMonitorDigest(): Hash {
  return createHash("sha256");
}

export function updateMonitorDigest(hash: Hash, row: Record<string, unknown>): void {
  const values = MONITOR_SNAPSHOT_ROW_FIELDS.map((field) => {
    const value = row[field];
    return value === undefined ? null : value;
  });
  hash.update(JSON.stringify(values));
  hash.update("\n");
}

export function monitorDigestHex(hash: Hash): string {
  return hash.digest("hex");
}

export type MonitorSnapshotSummaryGroup = {
  primary_status?: string | null;
  outcome?: string | null;
  cnt: number;
};

export type MonitorSnapshotScanResult = {
  count: number;
  rows: Array<Record<string, unknown>>;
  groups: MonitorSnapshotSummaryGroup[];
  deniedCalls: number;
  dataBearingCalls: number;
};

export type MonitorSnapshotPageScanResult = {
  count: number;
  pageIds: number[];
  groups: MonitorSnapshotSummaryGroup[];
  deniedCalls: number;
  dataBearingCalls: number;
};

export type MonitorSnapshotSlice =
  | { kind: "offset"; offset: number; limit: number }
  | { kind: "after"; after?: { ts: string; id: number } | null; limit: number };

export const MONITOR_SNAPSHOT_SCAN_BATCH_SIZE = 400;
export const MONITOR_SNAPSHOT_PAGE_LOAD_CHUNK_SIZE = 400;

/**
 * Replay the exact ranking predicate in `ts DESC, id DESC` order, verify the
 * bound count + set digest, and collect the requested page slice.
 */
type MonitorSnapshotAccumulator = {
  hash: Hash;
  groups: Map<string, MonitorSnapshotSummaryGroup>;
  pageIds: number[];
  count: number;
  deniedCalls: number;
  dataBearingCalls: number;
};

function createMonitorSnapshotAccumulator(): MonitorSnapshotAccumulator {
  return {
    hash: createMonitorDigest(),
    groups: new Map(),
    pageIds: [],
    count: 0,
    deniedCalls: 0,
    dataBearingCalls: 0
  };
}

/** REQ-0397 — summary pass reads only the whitelist projection needed by the
 * ranking predicate, set digest, grouping and page keys; full rows are read
 * after the digest is verified, and only for the requested page. */
function monitorSnapshotSummaryColumns(database: Database.Database): string {
  const available = accessLogColumnNames(database);
  return MONITOR_SNAPSHOT_ROW_FIELDS.map((field) =>
    available.has(field) ? `access_log.${field} AS ${field}` : `NULL AS ${field}`
  ).join(", ");
}

function consumeMonitorSnapshotSummaryRow(
  acc: MonitorSnapshotAccumulator,
  raw: Record<string, unknown>,
  selection: MonitorSnapshotSelection,
  slice: MonitorSnapshotSlice
): void {
  const timestamp = String(raw.ts ?? "");
  if (!Number.isFinite(Date.parse(timestamp))) return;
  if (!isMonitorRankingRow(raw)) return;
  const projection = projectionOfMonitorRow(raw);
  if (!matchesMonitorToolSelection(projection, selection)) return;

  updateMonitorDigest(acc.hash, raw);
  const index = acc.count;
  acc.count += 1;

  const primaryStatus = typeof raw.primary_status === "string" ? raw.primary_status : null;
  const outcome = typeof raw.outcome === "string" ? raw.outcome : null;
  const groupKey = `${primaryStatus ?? "\u0000"}\u0000${outcome ?? "\u0000"}`;
  const existing = acc.groups.get(groupKey);
  if (existing) existing.cnt += 1;
  else acc.groups.set(groupKey, { primary_status: primaryStatus, outcome, cnt: 1 });
  if (outcome === "denied") acc.deniedCalls += 1;
  if (raw.tables != null) acc.dataBearingCalls += 1;

  let collect = false;
  if (slice.kind === "offset") {
    collect = index >= slice.offset && acc.pageIds.length < slice.limit;
  } else if (!slice.after) {
    collect = acc.pageIds.length < slice.limit;
  } else {
    const afterPos = slice.after;
    collect =
      (timestamp < afterPos.ts || (timestamp === afterPos.ts && Number(raw.id) < afterPos.id)) &&
      acc.pageIds.length < slice.limit;
  }
  if (collect) acc.pageIds.push(Number(raw.id));
}

function verifyMonitorSnapshotAccumulator(
  acc: MonitorSnapshotAccumulator,
  selection: MonitorSnapshotSelection
): void {
  const digest = monitorDigestHex(acc.hash);
  if (acc.count !== selection.count || digest !== selection.setDigest) {
    throw new MonitorSnapshotExpiredError("monitor snapshot set changed");
  }
}

function loadMonitorRowsByIds(
  database: Database.Database,
  ids: number[]
): Array<Record<string, unknown>> {
  if (ids.length === 0) return [];
  const byId = new Map<number, Record<string, unknown>>();
  for (let start = 0; start < ids.length; start += MONITOR_SNAPSHOT_PAGE_LOAD_CHUNK_SIZE) {
    const chunk = ids.slice(start, start + MONITOR_SNAPSHOT_PAGE_LOAD_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const statement = database.prepare(
      `SELECT * FROM access_log WHERE id IN (${placeholders})`
    );
    for (const row of statement.all(...chunk) as Array<Record<string, unknown>>) {
      byId.set(Number(row.id), row);
    }
  }
  return ids.map((id) => {
    const row = byId.get(id);
    if (!row) throw new MonitorSnapshotExpiredError("monitor snapshot set changed");
    return row;
  });
}

export function scanMonitorSnapshotRows(
  database: Database.Database,
  selection: MonitorSnapshotSelection,
  slice: MonitorSnapshotSlice
): MonitorSnapshotScanResult {
  const acc = createMonitorSnapshotAccumulator();
  const statement = database.prepare(
    `SELECT ${monitorSnapshotSummaryColumns(database)} FROM access_log
      WHERE +access_log.id <= @maxAccessLogId
        AND access_log.ts >= @since
        AND access_log.ts <= @until
      ORDER BY access_log.ts DESC, access_log.id DESC`
  );
  for (const raw of statement.iterate({
    maxAccessLogId: selection.maxAccessLogId,
    since: selection.since,
    until: selection.until
  }) as Iterable<Record<string, unknown>>) {
    consumeMonitorSnapshotSummaryRow(acc, raw, selection, slice);
  }
  verifyMonitorSnapshotAccumulator(acc, selection);
  return {
    count: acc.count,
    rows: loadMonitorRowsByIds(database, acc.pageIds),
    groups: [...acc.groups.values()],
    deniedCalls: acc.deniedCalls,
    dataBearingCalls: acc.dataBearingCalls
  };
}

/**
 * REQ-0397 — export-path scan: same predicate, digest verification and page
 * candidate collection as {@link scanMonitorSnapshotRows}, but it walks the
 * window with bounded SQLite keyset batches and yields to the event loop
 * between batches. It never holds an iterator or transaction across an await.
 * Only the requested page's candidate IDs are retained, in snapshot order.
 */
export async function scanMonitorSnapshotPageYielding(
  database: Database.Database,
  selection: MonitorSnapshotSelection,
  slice: MonitorSnapshotSlice
): Promise<MonitorSnapshotPageScanResult> {
  const acc = createMonitorSnapshotAccumulator();
  const columns = monitorSnapshotSummaryColumns(database);
  const baseSql = `SELECT ${columns} FROM access_log
      WHERE +access_log.id <= @maxAccessLogId
        AND access_log.ts >= @since
        AND access_log.ts <= @until`;
  const firstStatement = database.prepare(
    `${baseSql}
      ORDER BY access_log.ts DESC, access_log.id DESC
      LIMIT @batchLimit`
  );
  const keysetStatement = database.prepare(
    `${baseSql}
        AND (access_log.ts < @cursorTs OR (access_log.ts = @cursorTs AND access_log.id < @cursorId))
      ORDER BY access_log.ts DESC, access_log.id DESC
      LIMIT @batchLimit`
  );
  let cursor: { ts: string; id: number } | null = null;
  for (;;) {
    const params: Record<string, unknown> = {
      maxAccessLogId: selection.maxAccessLogId,
      since: selection.since,
      until: selection.until,
      batchLimit: MONITOR_SNAPSHOT_SCAN_BATCH_SIZE
    };
    let batchRows: Array<Record<string, unknown>>;
    if (cursor) {
      params.cursorTs = cursor.ts;
      params.cursorId = cursor.id;
      batchRows = keysetStatement.all(params) as Array<Record<string, unknown>>;
    } else {
      batchRows = firstStatement.all(params) as Array<Record<string, unknown>>;
    }
    for (const raw of batchRows) {
      consumeMonitorSnapshotSummaryRow(acc, raw, selection, slice);
    }
    const lastRow = batchRows[batchRows.length - 1];
    if (lastRow) {
      cursor = { ts: String(lastRow.ts ?? ""), id: Number(lastRow.id) };
    }
    await yieldToEventLoop();
    if (batchRows.length < MONITOR_SNAPSHOT_SCAN_BATCH_SIZE) break;
  }
  verifyMonitorSnapshotAccumulator(acc, selection);
  return {
    count: acc.count,
    pageIds: acc.pageIds,
    groups: [...acc.groups.values()],
    deniedCalls: acc.deniedCalls,
    dataBearingCalls: acc.dataBearingCalls
  };
}
