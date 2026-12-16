/**
 * REQ-0257 — 内部轻加工读口。无 HTTP／MCP。
 */
import type Database from "better-sqlite3";
import {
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

function asBigInt(value: unknown): bigint | null {
  if (value == null) return null;
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}

function safeNumber(value: unknown): number | "overflow" | null {
  const big = asBigInt(value);
  if (big == null) {
    if (typeof value === "number" && !Number.isSafeInteger(value)) return "overflow";
    return null;
  }
  if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < BigInt(Number.MIN_SAFE_INTEGER)) return "overflow";
  return Number(big);
}

function emptyMetric(): MetricBucket {
  return { count: 0, validCount: 0, missingCount: 0, sum: null, min: null, max: null };
}

function addMetric(bucket: MetricBucket, value: number | null): "overflow" | void {
  const count = safeNumber((bucket.count ?? 0) + 1);
  if (count === "overflow" || count == null) return "overflow";
  bucket.count = count;
  if (value == null) {
    const missing = safeNumber((bucket.missingCount ?? 0) + 1);
    if (missing === "overflow" || missing == null) return "overflow";
    bucket.missingCount = missing;
    return;
  }
  const valid = safeNumber((bucket.validCount ?? 0) + 1);
  if (valid === "overflow" || valid == null) return "overflow";
  bucket.validCount = valid;
  if (bucket.validCount === 1) {
    bucket.sum = value;
    bucket.min = value;
    bucket.max = value;
    return;
  }
  const sum = safeNumber(BigInt(bucket.sum ?? 0) + BigInt(value));
  if (sum === "overflow" || sum == null) return "overflow";
  bucket.sum = sum;
  bucket.min = bucket.min == null ? value : Math.min(bucket.min, value);
  bucket.max = bucket.max == null ? value : Math.max(bucket.max, value);
}

function finalizeMetric(bucket: MetricBucket): MetricBucket {
  if ((bucket.validCount ?? 0) === 0) {
    return { ...bucket, sum: null, min: null, max: null };
  }
  return bucket;
}

export function readCostCaptureSummary(
  ctx: unknown,
  query: CostSummaryQuery,
  database: Database.Database,
  options: { nowMs?: number; timeBudgetMs?: number } = {}
): CostSummaryResult {
  const started = process.hrtime.bigint();
  const budgetMs = options.timeBudgetMs ?? COST_SUMMARY_TIME_BUDGET_MS;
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
  if (query.source !== "lucy_boundary" && groupBy !== "inquiry") {
    return invalid("invalid_group_source", query.source);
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
      return summarizeLucy(ctx, query, database, capturedMaxId, cohortRef, groupBy, overBudget);
    }
    return summarizeModel(ctx, query, database, cohortRef, overBudget);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/overflow|too big/i.test(message)) return unavailable("numeric_overflow", query.source, cohortRef);
    return unavailable("unavailable", query.source, cohortRef);
  }
}

function principalAllowed(ctx: VerifiedCostReadContext, principal: string | null): boolean {
  if (ctx.canReadAll) return true;
  if (!principal) return false;
  return ctx.principalKeys.includes(principal);
}

function summarizeLucy(
  ctx: VerifiedCostReadContext,
  query: CostSummaryQuery,
  database: Database.Database,
  maxAccessId: number,
  cohortRef: string,
  groupBy: NonNullable<CostSummaryQuery["groupBy"]> | "inquiry",
  overBudget: () => boolean
): CostSummaryResult {
  const stmt = database.prepare(
    `SELECT id, ts, user_id, lucy_turn_id, association_status, tool, eval_mark, ingress_kind,
            reconstructed_from_ledger, duration_ms, operation_id,
            json_extract(cost_capture_json, '$.context.association') AS cost_association,
            json_extract(cost_capture_json, '$.context.inquiryKey') AS cost_inquiry_key,
            json_extract(cost_capture_json, '$.invocationKind') AS cost_invocation_kind,
            json_extract(cost_capture_json, '$.usageClass') AS cost_usage_class,
            json_extract(cost_capture_json, '$.queryGrade') AS cost_query_grade,
            json_extract(cost_capture_json, '$.requestEnvelopeBytes') AS cost_envelope_bytes,
            json_extract(cost_capture_json, '$.executionArgsBytes') AS cost_exec_bytes,
            json_extract(cost_capture_json, '$.responsePreparedBytes') AS cost_prepared_bytes,
            json_extract(cost_capture_json, '$.handlerElapsedMs') AS cost_elapsed_ms,
            json_extract(cost_capture_json, '$.attemptCount') AS cost_attempt_count,
            json_extract(cost_capture_json, '$.consumption.consumer.instanceKey') AS consumer_instance,
            json_extract(cost_capture_json, '$.consumption.consumer.agentKey') AS consumer_agent,
            json_extract(cost_capture_json, '$.consumption.consumer.agentGeneration') AS consumer_generation,
            json_extract(cost_capture_json, '$.consumption.consumer.principalKey') AS consumer_principal,
            json_extract(cost_capture_json, '$.consumption.assetRefs') AS cost_asset_refs,
            CASE WHEN cost_capture_json IS NULL THEN 1 ELSE 0 END AS cost_missing
     FROM access_log
     WHERE ts >= ? AND ts < ? AND id <= ?
     ORDER BY id ASC`
  );
  stmt.safeIntegers(true);
  const rows = stmt.all(query.since, query.until, maxAccessId) as Array<Record<string, unknown>>;
  if (overBudget()) return unavailable("timeout", query.source, cohortRef);

  type Acc = {
    key: Record<string, string | null>;
    ingressCalls: MetricBucket;
    requestEnvelopeBytes: MetricBucket;
    executionArgsBytes: MetricBucket;
    responsePreparedBytes: MetricBucket;
    handlerElapsedMs: MetricBucket;
    queryGradeCalls: number;
    toolsCallCount: number;
    attempts: MetricBucket;
    relationCount: number;
    operations: Set<string>;
    versionValid: number;
    versionMissing: number;
  };
  const groups = new Map<string, Acc>();
  const seenOps = new Set<string>();

  const ensure = (key: Record<string, string | null>): Acc => {
    const id = canonicalJson(key);
    let acc = groups.get(id);
    if (!acc) {
      acc = {
        key,
        ingressCalls: emptyMetric(),
        requestEnvelopeBytes: emptyMetric(),
        executionArgsBytes: emptyMetric(),
        responsePreparedBytes: emptyMetric(),
        handlerElapsedMs: emptyMetric(),
        queryGradeCalls: 0,
        toolsCallCount: 0,
        attempts: emptyMetric(),
        relationCount: 0,
        operations: new Set(),
        versionValid: 0,
        versionMissing: 0
      };
      groups.set(id, acc);
    }
    return acc;
  };

  for (const row of rows) {
    if (overBudget()) return unavailable("timeout", query.source, cohortRef);
    const principal = typeof row.user_id === "string" ? row.user_id : null;
    if (!principalAllowed(ctx, principal)) continue;
    const costMissing = Number(asBigInt(row.cost_missing) ?? 1) === 1;
    const reconstructed = Number(asBigInt(row.reconstructed_from_ledger) ?? 0) === 1;
    const association =
      (typeof row.cost_association === "string" ? row.cost_association : null) ??
      (row.association_status === "confirmed" || row.association_status === "candidate"
        ? String(row.association_status)
        : "unassigned");
    if (query.association && association !== query.association) continue;
    const inquiryKey =
      association === "confirmed"
        ? ((typeof row.cost_inquiry_key === "string" ? row.cost_inquiry_key : null) ??
          (typeof row.lucy_turn_id === "string" ? row.lucy_turn_id : null))
        : null;
    if (query.inquiryKey && inquiryKey !== query.inquiryKey) continue;
    const invocationKind = String((typeof row.cost_invocation_kind === "string" ? row.cost_invocation_kind : null) ?? "unknown");
    const usageClass = String((typeof row.cost_usage_class === "string" ? row.cost_usage_class : null) ?? "unknown");
    if (query.invocationKind && invocationKind !== query.invocationKind) continue;
    if (query.usageClass && usageClass !== query.usageClass) continue;
    const opKey = String(row.operation_id ?? row.id);
    if (seenOps.has(opKey) && groupBy === "inquiry") continue;
    seenOps.add(opKey);

    let refs: Array<Record<string, unknown>> = [];
    if (typeof row.cost_asset_refs === "string") {
      try {
        const parsed = JSON.parse(row.cost_asset_refs) as unknown;
        if (Array.isArray(parsed)) refs = parsed as Array<Record<string, unknown>>;
      } catch {
        refs = [];
      }
    }
    const consumerKey = [
      typeof row.consumer_instance === "string" ? row.consumer_instance : "",
      typeof row.consumer_agent === "string" ? row.consumer_agent : "",
      typeof row.consumer_generation === "string" ? row.consumer_generation : "",
      typeof row.consumer_principal === "string" ? row.consumer_principal : principal ?? ""
    ].join("/");
    if (query.consumerKey && consumerKey !== query.consumerKey) continue;

    const baseKey = {
      inquiryKey: association === "confirmed" ? inquiryKey : null,
      association: association === "confirmed" ? "confirmed" : association === "candidate" ? "candidate" : "unassigned",
      invocationKind,
      usageClass,
      usageSchemaKey: null,
      provider: null,
      model: null
    };

    const applyCall = (acc: Acc) => {
      const reconstructedMissing = reconstructed || costMissing;
      if (addMetric(acc.ingressCalls, reconstructedMissing ? null : 1) === "overflow") return "overflow";
      const envelope = reconstructedMissing ? null : safeNumber(row.cost_envelope_bytes);
      const execBytes = reconstructedMissing ? null : safeNumber(row.cost_exec_bytes);
      const prepared = reconstructedMissing ? null : safeNumber(row.cost_prepared_bytes);
      const elapsed = reconstructedMissing ? null : safeNumber(row.cost_elapsed_ms);
      if (envelope === "overflow" || execBytes === "overflow" || prepared === "overflow" || elapsed === "overflow") {
        return "overflow";
      }
      if (addMetric(acc.requestEnvelopeBytes, envelope) === "overflow") return "overflow";
      if (addMetric(acc.executionArgsBytes, execBytes) === "overflow") return "overflow";
      if (addMetric(acc.responsePreparedBytes, prepared) === "overflow") return "overflow";
      if (addMetric(acc.handlerElapsedMs, elapsed) === "overflow") return "overflow";
      const attempts = reconstructedMissing ? null : safeNumber(row.cost_attempt_count);
      if (attempts === "overflow") return "overflow";
      if (addMetric(acc.attempts, attempts) === "overflow") return "overflow";
      if (invocationKind === "tools_call") acc.toolsCallCount += 1;
      if (row.cost_query_grade === 1 || row.cost_query_grade === true || row.cost_query_grade === 1n) acc.queryGradeCalls += 1;
      acc.operations.add(opKey);
      return null;
    };

    if (groupBy === "inquiry" || groupBy === "consumer") {
      const key =
        groupBy === "consumer"
          ? { ...baseKey, consumerKey: consumerKey || "unknown" }
          : baseKey;
      const acc = ensure(key);
      if (applyCall(acc) === "overflow") return unavailable("numeric_overflow", query.source, cohortRef);
      continue;
    }

    if (refs.length === 0) {
      const acc = ensure({
        ...baseKey,
        assetKind: null,
        assetNamespace: null,
        assetKey: null,
        action: null,
        stage: null,
        versionRef: null,
        versionSource: null
      });
      acc.relationCount += 1;
      acc.operations.add(opKey);
      acc.versionMissing += 1;
      continue;
    }
    for (const ref of refs) {
      const assetKind = typeof ref.kind === "string" ? ref.kind : null;
      const assetKey = typeof ref.resourceKey === "string" ? ref.resourceKey : null;
      const ns = canonicalJson(ref.namespace ?? {});
      if (query.assetKind && assetKind !== query.assetKind) continue;
      if (query.assetKey && assetKey !== query.assetKey) continue;
      if (query.assetNamespace && ns !== query.assetNamespace) continue;
      if (query.versionRef && ref.versionRef !== query.versionRef) continue;
      const key = {
        ...baseKey,
        assetKind,
        assetNamespace: ns,
        assetKey,
        action: groupBy === "asset" ? null : typeof ref.action === "string" ? ref.action : null,
        stage: groupBy === "asset" ? null : typeof ref.stage === "string" ? ref.stage : null,
        versionRef: groupBy === "asset_version" ? (typeof ref.versionRef === "string" ? ref.versionRef : null) : null,
        versionSource: groupBy === "asset_version" ? (typeof ref.versionSource === "string" ? ref.versionSource : null) : null
      };
      const acc = ensure(key);
      acc.relationCount += 1;
      acc.operations.add(opKey);
      if (typeof ref.versionRef === "string" && ref.versionRef) acc.versionValid += 1;
      else acc.versionMissing += 1;
    }
  }

  const ordered = [...groups.values()].sort((left, right) => {
    const leftKey = canonicalJson(left.key);
    const rightKey = canonicalJson(right.key);
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  const probe = ordered.slice(0, COST_SUMMARY_GROUP_PROBE);
  const limited = probe.length > COST_SUMMARY_GROUP_LIMIT;
  const visible = probe.slice(0, COST_SUMMARY_GROUP_LIMIT);
  const assetGroup = groupBy === "asset" || groupBy === "asset_action" || groupBy === "asset_version";
  const resultGroups: CostSummaryGroup[] = visible.map((acc) => ({
    key: acc.key,
    ingress: {
      calls: assetGroup ? { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null } : finalizeMetric(acc.ingressCalls),
      requestEnvelopeBytes: assetGroup
        ? { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null }
        : finalizeMetric(acc.requestEnvelopeBytes),
      executionArgsBytes: assetGroup
        ? { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null }
        : finalizeMetric(acc.executionArgsBytes),
      responsePreparedBytes: assetGroup
        ? { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null }
        : finalizeMetric(acc.responsePreparedBytes),
      handlerElapsedMs: assetGroup
        ? { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null }
        : finalizeMetric(acc.handlerElapsedMs),
      queryGradeCalls: assetGroup ? null : acc.queryGradeCalls,
      toolsCallCount: assetGroup ? null : acc.toolsCallCount
    },
    attempts: {
      count: assetGroup
        ? { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null }
        : finalizeMetric(acc.attempts)
    },
    assets: assetGroup
      ? {
          relationCount: acc.relationCount,
          distinctObservedOperationCount: acc.operations.size,
          versionValidCount: acc.versionValid,
          versionMissingCount: acc.versionMissing,
          callCost: null,
          callCostReason: "not_applicable"
        }
      : undefined
  }));

  return {
    state: limited ? "partial" : resultGroups.length === 0 ? "no_data" : "ok",
    reason: limited ? "group_limit" : undefined,
    coverageComplete: !limited,
    source: query.source,
    schema: COST_CAPTURE_SCHEMA_VERSION,
    asOf: new Date().toISOString(),
    boundary: "access_log.ts",
    cohortRef,
    historyCoverage: "partial",
    historyReason: "coverage_not_proven",
    groups: resultGroups
  };
}

function summarizeModel(
  ctx: VerifiedCostReadContext,
  query: CostSummaryQuery,
  database: Database.Database,
  cohortRef: string,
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
  const sinceMs = Date.parse(query.since);
  const untilMs = Date.parse(query.until);
  const stmt = database.prepare(
    `SELECT producer_key, principal_key, inquiry_key, association, provider, model, usage_schema_key,
            finished_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, total_tokens
     FROM model_usage_facts
     WHERE producer_key = ? AND finished_at >= ? AND finished_at < ?
     ORDER BY finished_at ASC, model_call_key ASC`
  );
  stmt.safeIntegers(true);
  const rows = stmt.all(query.source, sinceMs, untilMs) as Array<Record<string, unknown>>;
  if (overBudget()) return unavailable("timeout", query.source, cohortRef);
  if (rows.length === 0) {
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
  const groups = new Map<string, { key: Record<string, string | null>; tokens: Record<string, MetricBucket>; calls: MetricBucket }>();
  for (const row of rows) {
    if (overBudget()) return unavailable("timeout", query.source, cohortRef);
    const principal = typeof row.principal_key === "string" ? row.principal_key : null;
    if (!principalAllowed(ctx, principal)) continue;
    const association = row.association === "confirmed" ? "confirmed" : "unassigned";
    const inquiryKey = association === "confirmed" && typeof row.inquiry_key === "string" ? row.inquiry_key : null;
    if (query.inquiryKey && inquiryKey !== query.inquiryKey) continue;
    if (query.association && association !== query.association) continue;
    const key = {
      inquiryKey,
      association,
      invocationKind: null,
      usageClass: null,
      usageSchemaKey: typeof row.usage_schema_key === "string" ? row.usage_schema_key : null,
      provider: typeof row.provider === "string" ? row.provider : null,
      model: typeof row.model === "string" ? row.model : null
    };
    const id = canonicalJson(key);
    let acc = groups.get(id);
    if (!acc) {
      acc = {
        key,
        calls: emptyMetric(),
        tokens: {
          inputTokens: emptyMetric(),
          outputTokens: emptyMetric(),
          cacheReadTokens: emptyMetric(),
          cacheWriteTokens: emptyMetric(),
          reasoningTokens: emptyMetric(),
          totalTokens: emptyMetric()
        }
      };
      groups.set(id, acc);
    }
    if (addMetric(acc.calls, 1) === "overflow") return unavailable("numeric_overflow", query.source, cohortRef);
    for (const [field, column] of [
      ["inputTokens", "input_tokens"],
      ["outputTokens", "output_tokens"],
      ["cacheReadTokens", "cache_read_tokens"],
      ["cacheWriteTokens", "cache_write_tokens"],
      ["reasoningTokens", "reasoning_tokens"],
      ["totalTokens", "total_tokens"]
    ] as const) {
      const value = safeNumber(row[column]);
      if (value === "overflow") return unavailable("numeric_overflow", query.source, cohortRef);
      if (addMetric(acc.tokens[field], value) === "overflow") return unavailable("numeric_overflow", query.source, cohortRef);
    }
  }
  const ordered = [...groups.values()].sort((left, right) => {
    const a = canonicalJson(left.key);
    const b = canonicalJson(right.key);
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const limited = ordered.length > COST_SUMMARY_GROUP_LIMIT;
  const visible = ordered.slice(0, COST_SUMMARY_GROUP_LIMIT);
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
    historyCoverage: "partial",
    historyReason: "coverage_not_proven",
    groups: visible.map((acc) => ({
      key: acc.key,
      ingress: {
        calls: finalizeMetric(acc.calls),
        requestEnvelopeBytes: { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null },
        executionArgsBytes: { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null },
        responsePreparedBytes: { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null },
        handlerElapsedMs: { count: null, validCount: null, missingCount: null, sum: null, min: null, max: null },
        queryGradeCalls: null,
        toolsCallCount: null
      },
      attempts: { count: finalizeMetric(emptyMetric()) },
      model: {
        inputTokens: finalizeMetric(acc.tokens.inputTokens),
        outputTokens: finalizeMetric(acc.tokens.outputTokens),
        cacheReadTokens: finalizeMetric(acc.tokens.cacheReadTokens),
        cacheWriteTokens: finalizeMetric(acc.tokens.cacheWriteTokens),
        reasoningTokens: finalizeMetric(acc.tokens.reasoningTokens),
        totalTokens: finalizeMetric(acc.tokens.totalTokens)
      }
    }))
  };
}
