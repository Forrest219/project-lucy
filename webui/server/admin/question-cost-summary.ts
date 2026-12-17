/**
 * REQ-0257 — 内部轻加工读口。无 HTTP／MCP。
 *
 * 使用 SQL 侧 JSON 白名单提取、去重、精确整数聚合与 LIMIT 101 探限，
 * 不在 Node 拉全窗 JSON。
 */
import type Database from "better-sqlite3";
import {
  COST_CAPTURE_RETENTION_MS,
  COST_CAPTURE_SCHEMA_VERSION,
  COST_SUMMARY_GROUP_LIMIT,
  COST_SUMMARY_GROUP_PROBE,
  COST_SUMMARY_MAX_WINDOW_MS,
  COST_SUMMARY_TIME_BUDGET_MS,
  canonicalJson,
  isRegisteredModelProducer,
  isVerifiedCostReadContext,
  sha256Hex,
  type VerifiedCostReadContext
} from "../proxy/question-cost-contract.js";

export type CostSummaryQuery = {
  source: string;
  since: string;
  until: string;
  inquiryKey?: string;
  association?: string;
  invocationKind?: string;
  usageClass?: string;
  maxAccessId?: number;
  groupBy?: "inquiry" | "consumer" | "asset" | "asset_action" | "asset_version";
  consumerKey?: string;
  assetKind?: string;
  assetNamespace?: string;
  assetKey?: string;
  versionRef?: string;
  cohort?: unknown;
  cursor?: unknown;
  page?: unknown;
  limit?: unknown;
};

export type MetricBucket = {
  count: number | null;
  validCount: number | null;
  missingCount: number | null;
  sum: number | null;
  min: number | null;
  max: number | null;
};

export type CostSummaryGroup = {
  key: Record<string, string | null>;
  ingress: {
    calls: MetricBucket;
    requestEnvelopeBytes: MetricBucket;
    executionArgsBytes: MetricBucket;
    responsePreparedBytes: MetricBucket;
    handlerElapsedMs: MetricBucket;
    queryGradeCalls: number | null;
    toolsCallCount: number | null;
  };
  attempts: {
    count: MetricBucket;
  };
  assets?: {
    relationCount: number | null;
    distinctObservedOperationCount: number | null;
    versionValidCount: number | null;
    versionMissingCount: number | null;
    callCost: null;
    callCostReason: "not_applicable";
  };
  model?: Record<string, MetricBucket>;
};

export type CostSummaryResult = {
  state: "ok" | "partial" | "no_data" | "unavailable" | "invalid";
  reason?: string;
  coverageComplete: boolean;
  capability?: "unknown" | "observed";
  source: string;
  schema: number;
  asOf: string;
  boundary: string;
  cohortRef: string;
  historyCoverage: "complete" | "partial" | "unknown";
  historyReason?: string;
  groups: CostSummaryGroup[];
  numericNull?: boolean;
};

const GROUP_BY = new Set(["inquiry", "consumer", "asset", "asset_action", "asset_version"]);

function invalid(reason: string, source: string): CostSummaryResult {
  return {
    state: "invalid",
    reason,
    coverageComplete: false,
    source,
    schema: COST_CAPTURE_SCHEMA_VERSION,
    asOf: new Date().toISOString(),
    boundary: "none",
    cohortRef: "",
    historyCoverage: "unknown",
    groups: []
  };
}

function unavailable(reason: string, source: string, cohortRef: string): CostSummaryResult {
  return {
    state: "unavailable",
    reason,
    coverageComplete: false,
    source,
    schema: COST_CAPTURE_SCHEMA_VERSION,
    asOf: new Date().toISOString(),
    boundary: source === "lucy_boundary" ? "access_log.ts" : "model_usage_facts.finished_at",
    cohortRef,
    historyCoverage: "unknown",
    groups: [],
    numericNull: true
  };
}

function nullMetric(): MetricBucket {
  return { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null };
}

function asBigInt(value: unknown): bigint | null {
  if (value == null) return null;
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}

function safeNumber(value: unknown): number | "overflow" | null {
  if (value == null) return null;
  const big = asBigInt(value);
  if (big == null) {
    if (typeof value === "number" && !Number.isSafeInteger(value)) return "overflow";
    return null;
  }
  if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < BigInt(Number.MIN_SAFE_INTEGER)) return "overflow";
  return Number(big);
}

function metricFromRow(
  row: Record<string, unknown>,
  prefix: string,
  totalCount: number
): MetricBucket | "overflow" {
  const valid = safeNumber(row[`${prefix}_valid`]);
  if (valid === "overflow" || valid == null) return "overflow";
  const missing = totalCount - valid;
  if (!Number.isSafeInteger(missing) || missing < 0) return "overflow";
  if (valid === 0) {
    return { count: totalCount, validCount: 0, missingCount: missing, sum: null, min: null, max: null };
  }
  const sum = safeNumber(row[`${prefix}_sum`]);
  const min = safeNumber(row[`${prefix}_min`]);
  const max = safeNumber(row[`${prefix}_max`]);
  if (sum === "overflow" || min === "overflow" || max === "overflow") return "overflow";
  return { count: totalCount, validCount: valid, missingCount: missing, sum, min, max };
}

function historyCoverageFor(input: {
  sinceMs: number;
  nowMs: number;
  hasLegacyOrReconstructed: boolean;
  limited: boolean;
  empty: boolean;
}): { historyCoverage: "complete" | "partial" | "unknown"; historyReason?: string } {
  if (input.sinceMs < input.nowMs - COST_CAPTURE_RETENTION_MS) {
    return { historyCoverage: "partial", historyReason: "outside_retention" };
  }
  if (input.hasLegacyOrReconstructed) {
    return { historyCoverage: "partial", historyReason: "pre_capture_or_legacy" };
  }
  if (input.empty) {
    return { historyCoverage: "unknown", historyReason: "coverage_not_proven" };
  }
  if (input.limited) {
    return { historyCoverage: "partial", historyReason: "coverage_not_proven" };
  }
  return { historyCoverage: "complete" };
}

export function readCostCaptureSummary(
  ctx: unknown,
  query: CostSummaryQuery,
  database: Database.Database,
  options: { nowMs?: number; timeBudgetMs?: number } = {}
): CostSummaryResult {
  const started = process.hrtime.bigint();
  const budgetMs = options.timeBudgetMs ?? COST_SUMMARY_TIME_BUDGET_MS;
  const nowMs = options.nowMs ?? Date.now();
  if (!isVerifiedCostReadContext(ctx)) return invalid("unverified_read_context", query?.source ?? "");
  if (!query || typeof query !== "object") return invalid("invalid_query", "");
  if (query.cohort !== undefined || query.cursor !== undefined || query.page !== undefined || query.limit !== undefined) {
    return invalid("free_cohort_or_cursor_rejected", query.source ?? "");
  }
  if (query.source !== "lucy_boundary" && !isRegisteredModelProducer(query.source)) {
    return invalid("invalid_source", query.source ?? "");
  }
  const groupBy = query.groupBy ?? "inquiry";
  if (!GROUP_BY.has(groupBy)) return invalid("invalid_group_by", query.source);
  if (query.source !== "lucy_boundary") {
    if (
      groupBy !== "inquiry" ||
      query.consumerKey !== undefined ||
      query.assetKind !== undefined ||
      query.assetNamespace !== undefined ||
      query.assetKey !== undefined ||
      query.versionRef !== undefined
    ) {
      return invalid("invalid_group_source", query.source);
    }
  }
  const sinceMs = Date.parse(query.since);
  const untilMs = Date.parse(query.until);
  if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs) || untilMs <= sinceMs) {
    return invalid("invalid_window", query.source);
  }
  if (untilMs - sinceMs > COST_SUMMARY_MAX_WINDOW_MS) return invalid("window_too_large", query.source);

  const overBudget = () => Number(process.hrtime.bigint() - started) / 1e6 > budgetMs;
  const maxIdRow = database.prepare(`SELECT MAX(id) AS max_id FROM access_log`).get() as { max_id: number | null };
  const capturedMaxId = query.maxAccessId ?? maxIdRow.max_id ?? 0;
  const cohortRef = sha256Hex(
    canonicalJson({
      query: {
        source: query.source,
        since: query.since,
        until: query.until,
        inquiryKey: query.inquiryKey ?? null,
        association: query.association ?? null,
        invocationKind: query.invocationKind ?? null,
        usageClass: query.usageClass ?? null,
        groupBy,
        consumerKey: query.consumerKey ?? null,
        assetKind: query.assetKind ?? null,
        assetNamespace: query.assetNamespace ?? null,
        assetKey: query.assetKey ?? null,
        versionRef: query.versionRef ?? null
      },
      scopeKey: ctx.scopeKey,
      principals: ctx.principalKeys,
      schema: COST_CAPTURE_SCHEMA_VERSION,
      boundary: query.source === "lucy_boundary" ? "access_log.ts" : "model_usage_facts.finished_at",
      maxAccessId: capturedMaxId
    })
  );

  try {
    if (query.source === "lucy_boundary") {
      return summarizeLucy(ctx, query, database, capturedMaxId, cohortRef, groupBy, sinceMs, nowMs, overBudget);
    }
    return summarizeModel(ctx, query, database, cohortRef, sinceMs, untilMs, nowMs, overBudget);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/overflow|too big/i.test(message)) return unavailable("numeric_overflow", query.source, cohortRef);
    return unavailable("unavailable", query.source, cohortRef);
  }
}

function principalClause(ctx: VerifiedCostReadContext, column: string): { sql: string; params: unknown[] } | "empty" {
  if (ctx.canReadAll) return { sql: "1 = 1", params: [] };
  if (ctx.principalKeys.length === 0) return "empty";
  const placeholders = ctx.principalKeys.map(() => "?").join(", ");
  return { sql: `${column} IN (${placeholders})`, params: [...ctx.principalKeys] };
}

function summarizeLucy(
  ctx: VerifiedCostReadContext,
  query: CostSummaryQuery,
  database: Database.Database,
  maxAccessId: number,
  cohortRef: string,
  groupBy: NonNullable<CostSummaryQuery["groupBy"]> | "inquiry",
  sinceMs: number,
  nowMs: number,
  overBudget: () => boolean
): CostSummaryResult {
  const principalFilter = principalClause(ctx, "user_id");
  if (principalFilter === "empty") {
    const hc = historyCoverageFor({
      sinceMs,
      nowMs,
      hasLegacyOrReconstructed: false,
      limited: false,
      empty: true
    });
    return {
      state: "no_data",
      coverageComplete: true,
      source: query.source,
      schema: COST_CAPTURE_SCHEMA_VERSION,
      asOf: new Date().toISOString(),
      boundary: "access_log.ts",
      cohortRef,
      ...hc,
      groups: []
    };
  }

  const baseWhere: string[] = ["ts >= ?", "ts < ?", "id <= ?", principalFilter.sql];
  const baseParams: unknown[] = [query.since, query.until, maxAccessId, ...principalFilter.params];

  const baseCte = `
    WITH windowed AS (
      SELECT
        id,
        COALESCE(operation_id, CAST(id AS TEXT)) AS op_key,
        ROW_NUMBER() OVER (PARTITION BY COALESCE(operation_id, CAST(id AS TEXT)) ORDER BY id ASC) AS rn,
        CASE
          WHEN cost_capture_json IS NULL OR COALESCE(reconstructed_from_ledger, 0) = 1 THEN 1
          ELSE 0
        END AS is_missing_row,
        CASE
          WHEN json_extract(cost_capture_json, '$.context.association') IN ('confirmed', 'candidate', 'unassigned')
            THEN json_extract(cost_capture_json, '$.context.association')
          WHEN association_status IN ('confirmed', 'candidate') THEN association_status
          ELSE 'unassigned'
        END AS assoc,
        CASE
          WHEN (
            CASE
              WHEN json_extract(cost_capture_json, '$.context.association') IN ('confirmed', 'candidate', 'unassigned')
                THEN json_extract(cost_capture_json, '$.context.association')
              WHEN association_status IN ('confirmed', 'candidate') THEN association_status
              ELSE 'unassigned'
            END
          ) = 'confirmed'
            THEN COALESCE(json_extract(cost_capture_json, '$.context.inquiryKey'), lucy_turn_id)
          ELSE NULL
        END AS inquiry_key,
        COALESCE(json_extract(cost_capture_json, '$.invocationKind'), 'unknown') AS invocation_kind,
        COALESCE(json_extract(cost_capture_json, '$.usageClass'), 'unknown') AS usage_class,
        CASE
          WHEN COALESCE(json_extract(cost_capture_json, '$.consumption.consumer.instanceKey'), '') = ''
            AND COALESCE(json_extract(cost_capture_json, '$.consumption.consumer.agentKey'), '') = ''
            AND COALESCE(json_extract(cost_capture_json, '$.consumption.consumer.agentGeneration'), '') = ''
            AND COALESCE(json_extract(cost_capture_json, '$.consumption.consumer.principalKey'), user_id, '') = ''
          THEN 'unknown'
          ELSE
            COALESCE(json_extract(cost_capture_json, '$.consumption.consumer.instanceKey'), '') || '/' ||
            COALESCE(json_extract(cost_capture_json, '$.consumption.consumer.agentKey'), '') || '/' ||
            COALESCE(json_extract(cost_capture_json, '$.consumption.consumer.agentGeneration'), '') || '/' ||
            COALESCE(json_extract(cost_capture_json, '$.consumption.consumer.principalKey'), user_id, '')
        END AS consumer_key,
        CASE WHEN cost_capture_json IS NULL OR COALESCE(reconstructed_from_ledger, 0) = 1 THEN NULL ELSE json_extract(cost_capture_json, '$.requestEnvelopeBytes') END AS envelope_bytes,
        CASE WHEN cost_capture_json IS NULL OR COALESCE(reconstructed_from_ledger, 0) = 1 THEN NULL ELSE json_extract(cost_capture_json, '$.executionArgsBytes') END AS exec_bytes,
        CASE WHEN cost_capture_json IS NULL OR COALESCE(reconstructed_from_ledger, 0) = 1 THEN NULL ELSE json_extract(cost_capture_json, '$.responsePreparedBytes') END AS prepared_bytes,
        CASE WHEN cost_capture_json IS NULL OR COALESCE(reconstructed_from_ledger, 0) = 1 THEN NULL ELSE json_extract(cost_capture_json, '$.handlerElapsedMs') END AS elapsed_ms,
        CASE WHEN cost_capture_json IS NULL OR COALESCE(reconstructed_from_ledger, 0) = 1 THEN NULL ELSE json_extract(cost_capture_json, '$.attemptCount') END AS attempt_count,
        CASE WHEN json_extract(cost_capture_json, '$.queryGrade') IN (1, 'true', true) THEN 1 ELSE 0 END AS is_query_grade,
        cost_capture_json
      FROM access_log
      WHERE ${baseWhere.join(" AND ")}
    ),
    deduped AS (
      SELECT * FROM windowed WHERE rn = 1
    )
  `;

  const postWhere: string[] = ["1 = 1"];
  const postParams: unknown[] = [];
  if (query.association) {
    postWhere.push("assoc = ?");
    postParams.push(query.association);
  }
  if (query.inquiryKey) {
    postWhere.push("inquiry_key = ?");
    postParams.push(query.inquiryKey);
  }
  if (query.invocationKind) {
    postWhere.push("invocation_kind = ?");
    postParams.push(query.invocationKind);
  }
  if (query.usageClass) {
    postWhere.push("usage_class = ?");
    postParams.push(query.usageClass);
  }
  if (query.consumerKey) {
    postWhere.push("consumer_key = ?");
    postParams.push(query.consumerKey);
  }

  const allParams = [...baseParams, ...postParams];
  const legacyCheckStmt = database.prepare(
    `${baseCte} SELECT MAX(is_missing_row) AS has_legacy FROM deduped WHERE ${postWhere.join(" AND ")}`
  );
  const legacyRow = legacyCheckStmt.get(...allParams) as { has_legacy: number | null } | undefined;
  const hasLegacyOrReconstructed = Number(legacyRow?.has_legacy ?? 0) === 1;
  if (overBudget()) return unavailable("timeout", query.source, cohortRef);

  if (groupBy === "inquiry" || groupBy === "consumer") {
    const isConsumer = groupBy === "consumer";
    const groupCols = isConsumer
      ? "consumer_key, inquiry_key, assoc, invocation_kind, usage_class"
      : "inquiry_key, assoc, invocation_kind, usage_class";
    const orderCols = isConsumer
      ? "consumer_key COLLATE BINARY ASC, inquiry_key COLLATE BINARY ASC, assoc COLLATE BINARY ASC, invocation_kind COLLATE BINARY ASC, usage_class COLLATE BINARY ASC"
      : "inquiry_key COLLATE BINARY ASC, assoc COLLATE BINARY ASC, invocation_kind COLLATE BINARY ASC, usage_class COLLATE BINARY ASC";

    const sql = `
      ${baseCte}
      SELECT
        ${isConsumer ? "consumer_key," : ""}
        inquiry_key,
        assoc,
        invocation_kind,
        usage_class,
        COUNT(*) AS total_count,
        SUM(CASE WHEN is_missing_row = 0 THEN 1 ELSE 0 END) AS calls_valid,
        SUM(CASE WHEN is_missing_row = 0 THEN 1 ELSE NULL END) AS calls_sum,
        MIN(CASE WHEN is_missing_row = 0 THEN 1 ELSE NULL END) AS calls_min,
        MAX(CASE WHEN is_missing_row = 0 THEN 1 ELSE NULL END) AS calls_max,
        SUM(CASE WHEN envelope_bytes IS NOT NULL THEN 1 ELSE 0 END) AS env_valid,
        SUM(envelope_bytes) AS env_sum,
        MIN(envelope_bytes) AS env_min,
        MAX(envelope_bytes) AS env_max,
        SUM(CASE WHEN exec_bytes IS NOT NULL THEN 1 ELSE 0 END) AS exec_valid,
        SUM(exec_bytes) AS exec_sum,
        MIN(exec_bytes) AS exec_min,
        MAX(exec_bytes) AS exec_max,
        SUM(CASE WHEN prepared_bytes IS NOT NULL THEN 1 ELSE 0 END) AS prep_valid,
        SUM(prepared_bytes) AS prep_sum,
        MIN(prepared_bytes) AS prep_min,
        MAX(prepared_bytes) AS prep_max,
        SUM(CASE WHEN elapsed_ms IS NOT NULL THEN 1 ELSE 0 END) AS elapsed_valid,
        SUM(elapsed_ms) AS elapsed_sum,
        MIN(elapsed_ms) AS elapsed_min,
        MAX(elapsed_ms) AS elapsed_max,
        SUM(CASE WHEN attempt_count IS NOT NULL THEN 1 ELSE 0 END) AS att_valid,
        SUM(attempt_count) AS att_sum,
        MIN(attempt_count) AS att_min,
        MAX(attempt_count) AS att_max,
        SUM(is_query_grade) AS query_grade_calls,
        SUM(CASE WHEN invocation_kind = 'tools_call' THEN 1 ELSE 0 END) AS tools_call_count
      FROM deduped
      WHERE ${postWhere.join(" AND ")}
      GROUP BY ${groupCols}
      ORDER BY ${orderCols}
      LIMIT ${COST_SUMMARY_GROUP_PROBE}
    `;
    const stmt = database.prepare(sql);
    stmt.safeIntegers(true);
    const rows = stmt.all(...allParams) as Array<Record<string, unknown>>;
    if (overBudget()) return unavailable("timeout", query.source, cohortRef);

    const limited = rows.length > COST_SUMMARY_GROUP_LIMIT;
    const visible = rows.slice(0, COST_SUMMARY_GROUP_LIMIT);
    const groups: CostSummaryGroup[] = [];
    for (const row of visible) {
      const total = safeNumber(row.total_count);
      if (total === "overflow" || total == null) return unavailable("numeric_overflow", query.source, cohortRef);
      const calls = metricFromRow(row, "calls", total);
      const env = metricFromRow(row, "env", total);
      const exec = metricFromRow(row, "exec", total);
      const prep = metricFromRow(row, "prep", total);
      const elapsed = metricFromRow(row, "elapsed", total);
      const att = metricFromRow(row, "att", total);
      const queryGradeCalls = safeNumber(row.query_grade_calls);
      const toolsCallCount = safeNumber(row.tools_call_count);
      if (
        calls === "overflow" ||
        env === "overflow" ||
        exec === "overflow" ||
        prep === "overflow" ||
        elapsed === "overflow" ||
        att === "overflow" ||
        queryGradeCalls === "overflow" ||
        toolsCallCount === "overflow"
      ) {
        return unavailable("numeric_overflow", query.source, cohortRef);
      }
      const key: Record<string, string | null> = {
        ...(isConsumer ? { consumerKey: typeof row.consumer_key === "string" ? row.consumer_key : "unknown" } : {}),
        inquiryKey: typeof row.inquiry_key === "string" ? row.inquiry_key : null,
        association: typeof row.assoc === "string" ? row.assoc : "unassigned",
        invocationKind: typeof row.invocation_kind === "string" ? row.invocation_kind : "unknown",
        usageClass: typeof row.usage_class === "string" ? row.usage_class : "unknown",
        usageSchemaKey: null,
        provider: null,
        model: null
      };
      groups.push({
        key,
        ingress: {
          calls,
          requestEnvelopeBytes: env,
          executionArgsBytes: exec,
          responsePreparedBytes: prep,
          handlerElapsedMs: elapsed,
          queryGradeCalls,
          toolsCallCount
        },
        attempts: { count: att }
      });
    }

    const hc = historyCoverageFor({
      sinceMs,
      nowMs,
      hasLegacyOrReconstructed,
      limited,
      empty: groups.length === 0
    });
    return {
      state: limited ? "partial" : groups.length === 0 ? "no_data" : "ok",
      reason: limited ? "group_limit" : undefined,
      coverageComplete: !limited,
      source: query.source,
      schema: COST_CAPTURE_SCHEMA_VERSION,
      asOf: new Date().toISOString(),
      boundary: "access_log.ts",
      cohortRef,
      ...hc,
      groups
    };
  }

  // Asset buckets: asset / asset_action / asset_version
  const assetWhere: string[] = [...postWhere];
  const assetParams: unknown[] = [...allParams];
  if (query.assetKind) {
    assetWhere.push("asset_kind = ?");
    assetParams.push(query.assetKind);
  }
  if (query.assetKey) {
    assetWhere.push("asset_key = ?");
    assetParams.push(query.assetKey);
  }
  if (query.assetNamespace) {
    assetWhere.push("asset_ns = ?");
    assetParams.push(query.assetNamespace);
  }
  if (query.versionRef) {
    assetWhere.push("raw_version_ref = ?");
    assetParams.push(query.versionRef);
  }

  const actionExpr = groupBy === "asset" ? "NULL" : "raw_action";
  const stageExpr = groupBy === "asset" ? "NULL" : "raw_stage";
  const versionRefExpr = groupBy === "asset_version" ? "raw_version_ref" : "NULL";
  const versionSourceExpr = groupBy === "asset_version" ? "raw_version_source" : "NULL";

  const assetSql = `
    ${baseCte},
    expanded AS (
      SELECT
        d.op_key,
        d.inquiry_key,
        d.assoc,
        d.invocation_kind,
        d.usage_class,
        d.consumer_key,
        CASE WHEN je.value IS NOT NULL THEN json_extract(je.value, '$.kind') ELSE NULL END AS asset_kind,
        CASE WHEN je.value IS NOT NULL THEN json_extract(je.value, '$.namespace') ELSE NULL END AS asset_ns,
        CASE WHEN je.value IS NOT NULL THEN json_extract(je.value, '$.resourceKey') ELSE NULL END AS asset_key,
        CASE WHEN je.value IS NOT NULL THEN json_extract(je.value, '$.action') ELSE NULL END AS raw_action,
        CASE WHEN je.value IS NOT NULL THEN json_extract(je.value, '$.stage') ELSE NULL END AS raw_stage,
        CASE WHEN je.value IS NOT NULL THEN json_extract(je.value, '$.versionRef') ELSE NULL END AS raw_version_ref,
        CASE WHEN je.value IS NOT NULL THEN json_extract(je.value, '$.versionSource') ELSE NULL END AS raw_version_source
      FROM deduped d,
      json_each(
        CASE
          WHEN d.cost_capture_json IS NOT NULL
            AND json_type(d.cost_capture_json, '$.consumption.assetRefs') = 'array'
            AND json_array_length(d.cost_capture_json, '$.consumption.assetRefs') > 0
          THEN json_extract(d.cost_capture_json, '$.consumption.assetRefs')
          ELSE '[null]'
        END
      ) je
    )
    SELECT
      asset_kind,
      asset_ns,
      asset_key,
      ${actionExpr} AS action_key,
      ${stageExpr} AS stage_key,
      ${versionRefExpr} AS version_ref_key,
      ${versionSourceExpr} AS version_source_key,
      inquiry_key,
      assoc,
      invocation_kind,
      usage_class,
      COUNT(*) AS relation_count,
      COUNT(DISTINCT op_key) AS distinct_ops,
      SUM(CASE WHEN raw_version_ref IS NOT NULL AND raw_version_ref != '' THEN 1 ELSE 0 END) AS version_valid,
      SUM(CASE WHEN raw_version_ref IS NULL OR raw_version_ref = '' THEN 1 ELSE 0 END) AS version_missing
    FROM expanded
    WHERE ${assetWhere.join(" AND ")}
    GROUP BY
      asset_kind, asset_ns, asset_key, action_key, stage_key, version_ref_key, version_source_key,
      inquiry_key, assoc, invocation_kind, usage_class
    ORDER BY
      asset_kind COLLATE BINARY ASC,
      asset_ns COLLATE BINARY ASC,
      asset_key COLLATE BINARY ASC,
      action_key COLLATE BINARY ASC,
      stage_key COLLATE BINARY ASC,
      version_ref_key COLLATE BINARY ASC,
      version_source_key COLLATE BINARY ASC,
      inquiry_key COLLATE BINARY ASC,
      assoc COLLATE BINARY ASC,
      invocation_kind COLLATE BINARY ASC,
      usage_class COLLATE BINARY ASC
    LIMIT ${COST_SUMMARY_GROUP_PROBE}
  `;

  const stmt = database.prepare(assetSql);
  stmt.safeIntegers(true);
  const rows = stmt.all(...assetParams) as Array<Record<string, unknown>>;
  if (overBudget()) return unavailable("timeout", query.source, cohortRef);

  const limited = rows.length > COST_SUMMARY_GROUP_LIMIT;
  const visible = rows.slice(0, COST_SUMMARY_GROUP_LIMIT);
  const groups: CostSummaryGroup[] = [];
  for (const row of visible) {
    const relationCount = safeNumber(row.relation_count);
    const distinctOps = safeNumber(row.distinct_ops);
    const versionValid = safeNumber(row.version_valid);
    const versionMissing = safeNumber(row.version_missing);
    if (
      relationCount === "overflow" ||
      distinctOps === "overflow" ||
      versionValid === "overflow" ||
      versionMissing === "overflow"
    ) {
      return unavailable("numeric_overflow", query.source, cohortRef);
    }
    groups.push({
      key: {
        assetKind: typeof row.asset_kind === "string" ? row.asset_kind : null,
        assetNamespace: typeof row.asset_ns === "string" ? row.asset_ns : null,
        assetKey: typeof row.asset_key === "string" ? row.asset_key : null,
        action: typeof row.action_key === "string" ? row.action_key : null,
        stage: typeof row.stage_key === "string" ? row.stage_key : null,
        versionRef: typeof row.version_ref_key === "string" ? row.version_ref_key : null,
        versionSource: typeof row.version_source_key === "string" ? row.version_source_key : null,
        inquiryKey: typeof row.inquiry_key === "string" ? row.inquiry_key : null,
        association: typeof row.assoc === "string" ? row.assoc : "unassigned",
        invocationKind: typeof row.invocation_kind === "string" ? row.invocation_kind : "unknown",
        usageClass: typeof row.usage_class === "string" ? row.usage_class : "unknown",
        usageSchemaKey: null,
        provider: null,
        model: null
      },
      ingress: {
        calls: nullMetric(),
        requestEnvelopeBytes: nullMetric(),
        executionArgsBytes: nullMetric(),
        responsePreparedBytes: nullMetric(),
        handlerElapsedMs: nullMetric(),
        queryGradeCalls: null,
        toolsCallCount: null
      },
      attempts: { count: nullMetric() },
      assets: {
        relationCount,
        distinctObservedOperationCount: distinctOps,
        versionValidCount: versionValid,
        versionMissingCount: versionMissing,
        callCost: null,
        callCostReason: "not_applicable"
      }
    });
  }

  const hc = historyCoverageFor({
    sinceMs,
    nowMs,
    hasLegacyOrReconstructed,
    limited,
    empty: groups.length === 0
  });
  return {
    state: limited ? "partial" : groups.length === 0 ? "no_data" : "ok",
    reason: limited ? "group_limit" : undefined,
    coverageComplete: !limited,
    source: query.source,
    schema: COST_CAPTURE_SCHEMA_VERSION,
    asOf: new Date().toISOString(),
    boundary: "access_log.ts",
    cohortRef,
    ...hc,
    groups
  };
}

function summarizeModel(
  ctx: VerifiedCostReadContext,
  query: CostSummaryQuery,
  database: Database.Database,
  cohortRef: string,
  sinceMs: number,
  untilMs: number,
  nowMs: number,
  overBudget: () => boolean
): CostSummaryResult {
  const table = database
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'model_usage_facts'`)
    .get() as { name: string } | undefined;
  if (!table) {
    return {
      state: "no_data",
      coverageComplete: true,
      capability: "unknown",
      source: query.source,
      schema: COST_CAPTURE_SCHEMA_VERSION,
      asOf: new Date().toISOString(),
      boundary: "model_usage_facts.finished_at",
      cohortRef,
      historyCoverage: "unknown",
      historyReason: "coverage_not_proven",
      groups: []
    };
  }

  const principalFilter = principalClause(ctx, "principal_key");
  if (principalFilter === "empty") {
    return {
      state: "no_data",
      coverageComplete: true,
      capability: "unknown",
      source: query.source,
      schema: COST_CAPTURE_SCHEMA_VERSION,
      asOf: new Date().toISOString(),
      boundary: "model_usage_facts.finished_at",
      cohortRef,
      historyCoverage: "unknown",
      historyReason: "coverage_not_proven",
      groups: []
    };
  }

  const where: string[] = [
    "producer_key = ?",
    "scope_key = ?",
    "finished_at >= ?",
    "finished_at < ?",
    principalFilter.sql
  ];
  const params: unknown[] = [query.source, ctx.scopeKey, sinceMs, untilMs, ...principalFilter.params];
  if (query.inquiryKey) {
    where.push("CASE WHEN association = 'confirmed' THEN inquiry_key ELSE NULL END = ?");
    params.push(query.inquiryKey);
  }
  if (query.association) {
    where.push("association = ?");
    params.push(query.association);
  }

  const sql = `
    SELECT
      CASE WHEN association = 'confirmed' THEN inquiry_key ELSE NULL END AS group_inquiry_key,
      association,
      usage_schema_key,
      provider,
      model,
      COUNT(*) AS total_count,
      SUM(CASE WHEN input_tokens IS NOT NULL THEN 1 ELSE 0 END) AS input_valid,
      SUM(input_tokens) AS input_sum,
      MIN(input_tokens) AS input_min,
      MAX(input_tokens) AS input_max,
      SUM(CASE WHEN output_tokens IS NOT NULL THEN 1 ELSE 0 END) AS output_valid,
      SUM(output_tokens) AS output_sum,
      MIN(output_tokens) AS output_min,
      MAX(output_tokens) AS output_max,
      SUM(CASE WHEN cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END) AS cr_valid,
      SUM(cache_read_tokens) AS cr_sum,
      MIN(cache_read_tokens) AS cr_min,
      MAX(cache_read_tokens) AS cr_max,
      SUM(CASE WHEN cache_write_tokens IS NOT NULL THEN 1 ELSE 0 END) AS cw_valid,
      SUM(cache_write_tokens) AS cw_sum,
      MIN(cache_write_tokens) AS cw_min,
      MAX(cache_write_tokens) AS cw_max,
      SUM(CASE WHEN reasoning_tokens IS NOT NULL THEN 1 ELSE 0 END) AS r_valid,
      SUM(reasoning_tokens) AS r_sum,
      MIN(reasoning_tokens) AS r_min,
      MAX(reasoning_tokens) AS r_max,
      SUM(CASE WHEN total_tokens IS NOT NULL THEN 1 ELSE 0 END) AS tot_valid,
      SUM(total_tokens) AS tot_sum,
      MIN(total_tokens) AS tot_min,
      MAX(total_tokens) AS tot_max
    FROM model_usage_facts
    WHERE ${where.join(" AND ")}
    GROUP BY group_inquiry_key, association, usage_schema_key, provider, model
    ORDER BY
      group_inquiry_key COLLATE BINARY ASC,
      association COLLATE BINARY ASC,
      usage_schema_key COLLATE BINARY ASC,
      provider COLLATE BINARY ASC,
      model COLLATE BINARY ASC
    LIMIT ${COST_SUMMARY_GROUP_PROBE}
  `;

  const stmt = database.prepare(sql);
  stmt.safeIntegers(true);
  const rows = stmt.all(...params) as Array<Record<string, unknown>>;
  if (overBudget()) return unavailable("timeout", query.source, cohortRef);
  if (rows.length === 0) {
    const outside = sinceMs < nowMs - COST_CAPTURE_RETENTION_MS;
    return {
      state: "no_data",
      coverageComplete: true,
      capability: "unknown",
      source: query.source,
      schema: COST_CAPTURE_SCHEMA_VERSION,
      asOf: new Date().toISOString(),
      boundary: "model_usage_facts.finished_at",
      cohortRef,
      historyCoverage: outside ? "partial" : "unknown",
      historyReason: outside ? "outside_retention" : "coverage_not_proven",
      groups: []
    };
  }

  const limited = rows.length > COST_SUMMARY_GROUP_LIMIT;
  const visible = rows.slice(0, COST_SUMMARY_GROUP_LIMIT);
  const groups: CostSummaryGroup[] = [];
  for (const row of visible) {
    const total = safeNumber(row.total_count);
    if (total === "overflow" || total == null) return unavailable("numeric_overflow", query.source, cohortRef);
    const inputTokens = metricFromRow(row, "input", total);
    const outputTokens = metricFromRow(row, "output", total);
    const cacheReadTokens = metricFromRow(row, "cr", total);
    const cacheWriteTokens = metricFromRow(row, "cw", total);
    const reasoningTokens = metricFromRow(row, "r", total);
    const totalTokens = metricFromRow(row, "tot", total);
    if (
      inputTokens === "overflow" ||
      outputTokens === "overflow" ||
      cacheReadTokens === "overflow" ||
      cacheWriteTokens === "overflow" ||
      reasoningTokens === "overflow" ||
      totalTokens === "overflow"
    ) {
      return unavailable("numeric_overflow", query.source, cohortRef);
    }
    groups.push({
      key: {
        inquiryKey: typeof row.group_inquiry_key === "string" ? row.group_inquiry_key : null,
        association: row.association === "confirmed" ? "confirmed" : "unassigned",
        invocationKind: null,
        usageClass: null,
        usageSchemaKey: typeof row.usage_schema_key === "string" ? row.usage_schema_key : null,
        provider: typeof row.provider === "string" ? row.provider : null,
        model: typeof row.model === "string" ? row.model : null
      },
      ingress: {
        calls: { count: total, validCount: total, missingCount: 0, sum: total, min: 1, max: 1 },
        requestEnvelopeBytes: nullMetric(),
        executionArgsBytes: nullMetric(),
        responsePreparedBytes: nullMetric(),
        handlerElapsedMs: nullMetric(),
        queryGradeCalls: null,
        toolsCallCount: null
      },
      attempts: { count: nullMetric() },
      model: {
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        reasoningTokens,
        totalTokens
      }
    });
  }

  const outside = sinceMs < nowMs - COST_CAPTURE_RETENTION_MS;
  return {
    state: limited ? "partial" : "ok",
    reason: limited ? "group_limit" : undefined,
    coverageComplete: !limited,
    capability: "observed",
    source: query.source,
    schema: COST_CAPTURE_SCHEMA_VERSION,
    asOf: new Date().toISOString(),
    boundary: "model_usage_facts.finished_at",
    cohortRef,
    historyCoverage: outside ? "partial" : limited ? "partial" : "complete",
    historyReason: outside ? "outside_retention" : limited ? "coverage_not_proven" : undefined,
    groups
  };
}
