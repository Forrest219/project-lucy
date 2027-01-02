import type Database from "better-sqlite3";
import {
  CALL_MONITOR_P95_MIN_SAMPLES,
  callMonitorBucketIndex,
  callMonitorWindow
} from "../../src/lib/callMonitorWindow.js";
import type { CallMonitorSnapshot } from "../proxy/audit.js";
import type { CallMonitorJob } from "./call-monitor-client.js";
import {
  createMonitorDigest,
  isMonitorRankingRow,
  monitorDigestHex,
  projectionOfMonitorRow,
  updateMonitorDigest
} from "./monitor-snapshot-core.js";

// REQ-0328: single SQLite cursor, one read snapshot. Only exact latency
// samples, bounded tool counters and up to twenty failures survive each row.
export class MonitorLimitError extends Error {}
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SAMPLES = 3_000_000;
const MAX_TOOLS = 100_000;
const MAX_TOOL_BYTES = 16 * 1024 * 1024;

function percentile(sorted: ArrayLike<number>, p: number): number | null {
  return sorted.length ? sorted[Math.ceil(p * sorted.length) - 1] : null;
}

function rate(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function accessLogColumnNames(database: Database.Database): Set<string> {
  try {
    const rows = database.prepare("PRAGMA table_info(access_log)").all() as Array<{ name?: unknown }>;
    return new Set(rows.map((row) => String(row.name ?? "")));
  } catch {
    return new Set();
  }
}

function readMonitorMembershipGeneration(database: Database.Database): number {
  try {
    const row = database
      .prepare("SELECT value FROM inquiry_serial_meta WHERE key = ?")
      .get("trace_read_membership_generation_v1") as { value?: string } | undefined;
    if (!row) return 0;
    const parsed = Number(row.value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function aggregateCalls(database: Database.Database, job: CallMonitorJob, parentPid: number): CallMonitorSnapshot {
  // REQ-0397 — watermark and ranking rows must share one SQLite read snapshot.
  return database.transaction(() => aggregateCallsInTransaction(database, job, parentPid))();
}

function aggregateCallsInTransaction(database: Database.Database, job: CallMonitorJob, parentPid: number): CallMonitorSnapshot {
  const { range, now, thresholds } = job;
  const slowMs = thresholds.p95LatencyMs;
  const plan = callMonitorWindow(range, now);
  const maxAccessLogIdRow = database
    .prepare("SELECT COALESCE(MAX(id), 0) AS m FROM access_log")
    .get() as { m?: number } | undefined;
  const maxAccessLogId = Number(maxAccessLogIdRow?.m ?? 0);
  const membershipGeneration = readMonitorMembershipGeneration(database);
  const columns = [
    "id", "ts", "user_id", "tool", "outcome", "duration_ms", "request_id", "trace_id",
    "decision_reason", "eval_mark", "args_summary", "ingress_kind", "error_detail",
    "primary_status", "tables"
  ];
  // REQ-0378 F03/F05 / REQ-0397 — select optional channel / MCP evidence and
  // newer digest columns only when the schema has them so legacy DBs keep
  // aggregating without errors.
  const available = accessLogColumnNames(database);
  const optionalColumns = [
    "endpoint_id",
    "channel",
    "mcp_requested_name",
    "mcp_capability_id",
    "mcp_mapping_version",
    "mcp_execution_name"
  ] as const;
  const selectColumns = [...columns, ...optionalColumns].map((column) =>
    available.has(column) ? column : `NULL AS ${column}`
  );
  // octet_length uses SQLite's record metadata for text/blob fields. Reject
  // before an unbounded field can cross into JS, even on excluded records.
  database.function("reject_large_row", () => { throw new MonitorLimitError(); });
  const guardedColumns = columns.filter((column) => available.has(column));
  const bytes = guardedColumns.length > 0
    ? guardedColumns.map((column) => `coalesce(octet_length(${column}),0)`).join(" + ")
    : "0";
  // REQ-0198 D7: MCP-only call monitor default view excludes channel = 'data_api'.
  const channelFilter = available.has("channel")
    ? available.has("endpoint_id")
      ? `AND COALESCE(channel, CASE WHEN endpoint_id IS NULL OR endpoint_id = 'mcp-http' THEN 'mcp' ELSE endpoint_id END) <> 'data_api'`
      : `AND COALESCE(channel, 'mcp') <> 'data_api'`
    : "";
  const rows = database.prepare(`
    SELECT ${selectColumns.join(", ")}
    FROM access_log
    WHERE ts >= ? AND ts <= ?
      ${channelFilter}
      AND CASE WHEN ${bytes} > ${MAX_BYTES} THEN reject_large_row() ELSE 1 END
    ORDER BY ts DESC, id DESC
  `).iterate(plan.since, plan.until) as Iterable<{
    id: number;
    ts: string;
    user_id: string;
    tool: string;
    outcome: "ok" | "error" | "denied";
    duration_ms: number;
    request_id: string;
    trace_id: string | null;
    decision_reason: string | null;
    eval_mark: number | null;
    args_summary: string | null;
    ingress_kind: string | null;
    error_detail: string | null;
    primary_status: string | null;
    tables: string | null;
    endpoint_id: string | null;
    channel: string | null;
    mcp_requested_name: string | null;
    mcp_capability_id: string | null;
    mcp_mapping_version: string | null;
    mcp_execution_name: string | null;
  }>;

  const bucketTotals = plan.buckets.map(() => ({
    businessCalls: 0,
    okCalls: 0,
    errorCalls: 0,
    deniedCalls: 0,
    slowCalls: 0,
    durations: [] as number[]
  }));
  const tools = new Map<string, {
    tool: string;
    calls: number;
    denied: number;
    errors: number;
    canonicalName: string | null;
    capabilityId: string | null;
    recordedTools: Set<string>;
    digest: ReturnType<typeof createMonitorDigest>;
  }>();
  const recentFailures: CallMonitorSnapshot["recentFailures"] = [];
  let sampleCount = 0;
  let toolBytes = 0;
  let failureBytes = 0;
  let scanned = 0;
  for (const row of rows) {
    // A synchronous iteration defers the IPC disconnect event. Also stop
    // when the OS has reparented this process after a supervisor kill.
    if ((++scanned & 1023) === 0 && process.ppid !== parentPid) throw new Error("parent exited");
    // REQ-0378 F03/SC-12 — REST / non-MCP endpoints and non-default usage
    // never enter CallMonitor. Shared predicate keeps ranking and drilldown
    // generation identical.
    if (!isMonitorRankingRow(row as unknown as Record<string, unknown>)) continue;

    const index = callMonitorBucketIndex(row.ts, plan);
    const bucket = bucketTotals[index];
    if (!bucket) continue;
    bucket.businessCalls += 1;
    if (row.outcome === "ok") bucket.okCalls += 1;
    if (row.outcome === "error") bucket.errorCalls += 1;
    if (row.outcome === "denied") bucket.deniedCalls += 1;
    if (row.duration_ms > slowMs) bucket.slowCalls += 1;
    if (Number.isFinite(row.duration_ms)) {
      bucket.durations.push(row.duration_ms);
      if (++sampleCount > MAX_SAMPLES) throw new MonitorLimitError();
    }

    // REQ-0378 SC-05 — merge by capability BEFORE sorting/truncating.
    const proj = projectionOfMonitorRow(row as unknown as Record<string, unknown>);
    const toolKey = proj.displayName;
    let tool = tools.get(toolKey);
    if (!tool) {
      tool = {
        tool: toolKey,
        calls: 0,
        denied: 0,
        errors: 0,
        canonicalName: proj.canonicalName,
        capabilityId: proj.capabilityId,
        recordedTools: new Set<string>(),
        digest: createMonitorDigest()
      };
      toolBytes += Buffer.byteLength(toolKey);
      if (tools.size >= MAX_TOOLS || toolBytes > MAX_TOOL_BYTES) throw new MonitorLimitError();
      tools.set(toolKey, tool);
    } else {
      if (tool.canonicalName === null && proj.canonicalName !== null) tool.canonicalName = proj.canonicalName;
      if (tool.capabilityId === null && proj.capabilityId !== null) tool.capabilityId = proj.capabilityId;
    }
    if (typeof row.tool === "string" && row.tool.length > 0) tool.recordedTools.add(row.tool);
    updateMonitorDigest(tool.digest, row as unknown as Record<string, unknown>);
    tool.calls += 1;
    if (row.outcome === "denied") tool.denied += 1;
    if (row.outcome === "error") tool.errors += 1;
    if (recentFailures.length < 20 && (row.outcome === "error" || row.outcome === "denied")) {
      const failure = {
        id: row.id,
        ts: row.ts,
        tool: row.tool,
        outcome: row.outcome,
        durationMs: row.duration_ms,
        userId: row.user_id,
        decisionReason: row.decision_reason ?? undefined,
        requestId: row.request_id,
        traceId: row.trace_id ?? undefined,
        // REQ-0378 F05 — additive display/evidence fields (recorded `tool` intact).
        displayName: proj.displayName,
        canonicalName: proj.canonicalName,
        capabilityId: proj.capabilityId,
        requestedName: proj.requestedName,
        requestedNameKnown: proj.requestedNameKnown,
        recordedTool: proj.recordedTool,
        evidenceState: proj.evidenceState
      };
      failureBytes += Buffer.byteLength(JSON.stringify(failure));
      if (failureBytes > MAX_BYTES) throw new MonitorLimitError();
      recentFailures.push(failure);
    }
  }

  const durations = new Float64Array(sampleCount);
  let offset = 0;
  const series = plan.buckets.map((bucket, index) => {
    const totals = bucketTotals[index];
    const begin = offset;
    // Move, rather than accumulate a second JS copy of every duration.
    while (totals.durations.length) durations[offset++] = totals.durations.pop()!;
    const values = durations.subarray(begin, offset);
    if (totals.businessCalls >= CALL_MONITOR_P95_MIN_SAMPLES) values.sort();
    const hasCalls = totals.businessCalls > 0;
    return {
      start: bucket.start,
      businessCalls: totals.businessCalls,
      okCalls: totals.okCalls,
      errorCalls: totals.errorCalls,
      deniedCalls: totals.deniedCalls,
      successRate: hasCalls ? rate(totals.okCalls, totals.businessCalls) : null,
      errorRate: hasCalls ? rate(totals.errorCalls, totals.businessCalls) : null,
      deniedRate: hasCalls ? rate(totals.deniedCalls, totals.businessCalls) : null,
      p95Ms: totals.businessCalls >= CALL_MONITOR_P95_MIN_SAMPLES
        ? percentile(values, 0.95)
        : null,
      slowCalls: totals.slowCalls
    };
  });

  const okCalls = series.reduce((sum, point) => sum + point.okCalls, 0);
  const errorCalls = series.reduce((sum, point) => sum + point.errorCalls, 0);
  const deniedCalls = series.reduce((sum, point) => sum + point.deniedCalls, 0);
  const businessCalls = series.reduce((sum, point) => sum + point.businessCalls, 0);
  // Spec 143: slow call is strictly greater than slowMs (not capped by preview slice).
  const slowCalls = series.reduce((sum, point) => sum + point.slowCalls, 0);

  durations.sort();
  const p95Ms = percentile(durations, 0.95);
  const successRate = rate(okCalls, businessCalls);
  const errorRate = rate(errorCalls, businessCalls);
  const deniedRate = rate(deniedCalls, businessCalls);
  const violations: Array<"latency_p95" | "error_rate" | "denied_rate"> = [];
  let status: "ok" | "warn" | "no_data" = "ok";
  if (businessCalls <= 0) {
    status = "no_data";
  } else {
    if ((p95Ms ?? 0) > thresholds.p95LatencyMs) violations.push("latency_p95");
    if (errorRate > thresholds.maxErrorRate) violations.push("error_rate");
    if (deniedRate > thresholds.maxDeniedRate) violations.push("denied_rate");
    if (violations.length > 0) status = "warn";
  }

  // REQ-0397 — rank once, then serialize only the top ten groups so
  // high-cardinality windows cannot blow MAX_BYTES for groups that are never
  // selectable. Stable sort keeps the existing aggregation order on ties.
  const rankedTools = [...tools.values()]
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 10);
  const monitorTools: NonNullable<CallMonitorSnapshot["__monitorSnapshot"]>["tools"] =
    Object.create(null) as NonNullable<CallMonitorSnapshot["__monitorSnapshot"]>["tools"];
  for (const tool of rankedTools) {
    monitorTools[tool.tool] = {
      toolMode: tool.capabilityId ? "capability" : "record",
      capabilityId: tool.capabilityId,
      count: tool.calls,
      digest: monitorDigestHex(tool.digest)
    };
  }
  const snapshot: CallMonitorSnapshot = {
    generatedAt: now.toISOString(),
    window: {
      range: plan.range,
      timeZone: plan.timeZone,
      bucket: plan.bucket,
      bucketCount: plan.bucketCount,
      since: plan.since,
      until: plan.until,
      slowMs
    },
    series,
    traffic: {
      businessCalls,
      okCalls,
      errorCalls,
      deniedCalls,
      successRate,
      errorRate,
      deniedRate
    },
    latency: {
      p50Ms: percentile(durations, 0.5),
      p95Ms,
      slowCalls
    },
    slo: { thresholds, status, violations },
    topTools: rankedTools.map((tool) => {
      const recorded = [...tool.recordedTools].sort();
      const includeRecorded =
        recorded.length > 0 && !(recorded.length === 1 && recorded[0] === tool.tool);
      return {
        tool: tool.tool,
        calls: tool.calls,
        errors: tool.errors,
        denied: tool.denied,
        canonicalName: tool.canonicalName,
        capabilityId: tool.capabilityId,
        ...(includeRecorded ? { recordedTools: recorded } : {})
      };
    }),
    recentFailures,
    __monitorSnapshot: {
      maxAccessLogId,
      membershipGeneration,
      tools: monitorTools
    }
  };
  if (Buffer.byteLength(JSON.stringify({ ok: true, data: snapshot })) > MAX_BYTES) {
    throw new MonitorLimitError();
  }
  return snapshot;
}
