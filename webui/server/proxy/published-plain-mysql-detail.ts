import {
  DetailExecutionDiagnostic,
  allowlistedUnsupportedOptionKey,
  type DetailConfigReason,
  type DetailExecutionCause,
  type DetailExecutionRecord,
  type DetailExecutionStage,
  type DetailExecutionUnsupportedOptionKey
} from "./detail-execution-diagnostics.js";
import {
  detailGrainViewIsCurrent,
  publishedPlainDetailCompileSourceDetailed,
  type DetailGrainView,
  type PublishedPlainDetailCompileUnavailableReason
} from "./detail-grain.js";
import { extractPlainDetailReferencedColumns } from "./detail-query-refs.js";
import { readMysqlPublishedDetail, type MysqlDispatchRecheck, type MysqlSqlValue } from "./detail-fetch-mysql.js";
import {
  compilePlainMysqlDetail,
  hasPlainMysqlComplexFieldReference,
  isPlainMysqlDetailRequestShape,
  verifyPlainMysqlDetailPlan,
  type PlainMysqlDetailCompileSource,
  type PlainMysqlDetailPlan
} from "./plain-mysql-detail-compile.js";
import {
  readPlainMysqlConnectionFamily,
  readPlainMysqlDetailConnection,
  type PlainMysqlConnectionSnapshot
} from "./plain-mysql-detail-connection.js";
import type { ForcedFiltersPayload } from "./row-policy.js";
import type { PublishedMysqlColumn } from "./mysql-detail-metadata.js";

type PlanFailure = {
  status: "unavailable";
  stage: DetailExecutionStage;
  cause: DetailExecutionCause;
  unsupportedOptionKey?: DetailExecutionUnsupportedOptionKey;
  configReason?: DetailConfigReason;
};

export type PlainMysqlDetailPlanResult =
  | { status: "not_applicable" }
  | PlanFailure
  | {
      status: "ok";
      snapshot: PlainMysqlConnectionSnapshot;
      source: PlainMysqlDetailCompileSource;
      plan: PlainMysqlDetailPlan;
    };

export type PublishedPlainMysqlDetailResult =
  | { status: "not_applicable" }
  | { status: "unavailable"; detailExecution?: DetailExecutionRecord; connectionAttempted?: boolean }
  | {
      status: "ok";
      payload: {
        connectionId: string;
        headers: string[];
        rows: MysqlSqlValue[][];
        totalRows: number;
        execution_adapter: "lucy_mysql_raw_detail";
      };
      /** Final send-barrier verification; must resolve immediately before first write. */
      commitGuard: () => Promise<
        | { ok: true }
        | { ok: false; detailExecution: DetailExecutionRecord }
      >;
      /** Always closes the internal diagnostic context after response handling. */
      dispose: () => void;
    };

function mapSourceCompileFailure(
  reason: PublishedPlainDetailCompileUnavailableReason
): { stage: DetailExecutionStage; cause: DetailExecutionCause } {
  switch (reason) {
    case "view_stale":
      return { stage: "view", cause: "view_stale" };
    case "definition_invalid":
    case "grain_unavailable":
      return { stage: "compile", cause: "compile_rejected" };
    default:
      return { stage: "config", cause: "config_drift" };
  }
}

function mapSnapshotFailure(
  reason: string,
  optionKey?: DetailExecutionUnsupportedOptionKey
): Omit<PlanFailure, "status"> {
  switch (reason) {
    case "file_ref_missing":
    case "env_ref_missing":
      return { stage: "config", cause: "file_ref_missing" };
    case "config_conflict":
      return { stage: "config", cause: "config_drift", configReason: "config_conflict" };
    case "config_drift":
      return { stage: "config", cause: "config_drift", configReason: "snapshot_changed" };
    case "unsupported_option":
      return {
        stage: "config",
        cause: "unsupported_option",
        ...(optionKey !== undefined
          ? { unsupportedOptionKey: allowlistedUnsupportedOptionKey(optionKey) }
          : {})
      };
    case "config_invalid":
      return { stage: "config", cause: "unsupported_option", configReason: "config_invalid" };
    default:
      return { stage: "route", cause: "route_mismatch" };
  }
}

function collectForcedFilterFields(forced?: ForcedFiltersPayload): string[] {
  if (!forced) return [];
  const fields: string[] = [];
  for (const branch of forced.or ?? []) {
    for (const pred of branch.and ?? []) {
      if (typeof pred.field === "string" && pred.field.trim()) fields.push(pred.field);
    }
  }
  if (Array.isArray(forced.perSourcePayloads)) {
    for (const nested of forced.perSourcePayloads) {
      fields.push(...collectForcedFilterFields(nested));
    }
  }
  return fields;
}

/**
 * Static planning path shared by explain and execution. Performs no database
 * connection and never returns SQL text to callers that should not expose it.
 */
export async function planPublishedPlainMysqlDetail(input: {
  view: DetailGrainView;
  connectionId?: string;
  requestArgs: Record<string, unknown>;
  onConfigDigest?: (digest: string) => void;
  effectiveLimit: number;
  hasForcedPolicy: boolean;
  forcedFilters?: ForcedFiltersPayload;
  leaseCurrent?: () => boolean;
  signal?: AbortSignal;
}): Promise<PlainMysqlDetailPlanResult> {
  if (!isPlainMysqlDetailRequestShape(input.requestArgs)
    || hasPlainMysqlComplexFieldReference(input.requestArgs, input.view.executionSource.sourceName)) {
    return { status: "not_applicable" };
  }
  const connectionId = input.connectionId ?? input.view.executionSource.connectionId;
  const family = await readPlainMysqlConnectionFamily(input.view.projectRoot, connectionId, input.onConfigDigest);
  if (family.status === "not_applicable") return { status: "not_applicable" };
  if (family.status === "unavailable") {
    return { status: "unavailable", ...mapSnapshotFailure(family.reason === "config_conflict" ? "config_conflict" : "config_invalid") };
  }

  if (input.signal?.aborted || (input.leaseCurrent && !input.leaseCurrent())) {
    return { status: "unavailable", stage: "view", cause: "lease_revoked" };
  }
  if ((await detailGrainViewIsCurrent(input.view)) !== "current") {
    return { status: "unavailable", stage: "view", cause: "view_stale" };
  }

  const referencedColumns = extractPlainDetailReferencedColumns({
    query: input.requestArgs,
    extraFields: collectForcedFilterFields(input.forcedFilters)
  });
  const sourceResult = await publishedPlainDetailCompileSourceDetailed(input.view, undefined, {
    allowUnusedRelationships: true,
    withMetadata: true,
    mysqlTypes: true,
    referencedColumns
  });
  if (sourceResult.status === "unavailable") {
    return { status: "unavailable", ...mapSourceCompileFailure(sourceResult.reason) };
  }
  if (sourceResult.status === "complex") {
    if ((await detailGrainViewIsCurrent(input.view)) !== "current") {
      return { status: "unavailable", stage: "view", cause: "view_stale" };
    }
    // Source definitions that still require the full semantic planner stay on
    // their existing route (calculated columns, source SQL, membership filters).
    return { status: "not_applicable" };
  }
  const source = sourceResult.source;
  const physicalColumns = (source.physicalColumns ?? source.columns).map((column) => ({
    name: column.name,
    type: column.type,
    ...("rawType" in column && typeof column.rawType === "string" ? { rawType: column.rawType } : {}),
    ...("nullable" in column && typeof column.nullable === "boolean" ? { nullable: column.nullable } : {})
  }));
  const snapshot = await readPlainMysqlDetailConnection({
    projectRoot: input.view.projectRoot,
    connectionId,
    onConfigDigest: input.onConfigDigest,
    physicalTable: source.table
  });
  if (snapshot.status === "not_applicable") {
    return { status: "unavailable", stage: "route", cause: "route_mismatch" };
  }
  if (snapshot.status === "unavailable") {
    const mapped = mapSnapshotFailure(snapshot.reason, snapshot.optionKey);
    return { status: "unavailable", ...mapped };
  }

  const compileSource: PlainMysqlDetailCompileSource = {
    name: source.name,
    table: source.table,
    grain: source.grain,
    columns: physicalColumns,
    joins: [],
    measures: []
  };
  const compiled = compilePlainMysqlDetail({
    source: compileSource,
    request: input.requestArgs,
    maxLimit: input.effectiveLimit,
    hasForcedPolicy: input.hasForcedPolicy,
    forcedFilters: input.forcedFilters
  });
  if (!compiled.ok) return { status: "unavailable", stage: "compile", cause: "compile_rejected" };
  return { status: "ok", snapshot: snapshot.snapshot, source: compileSource, plan: compiled.plan };
}

/** Execute one bounded raw plain-MySQL detail request before any KTX dispatch. */
export async function readPublishedPlainMysqlDetail(input: {
  view: DetailGrainView;
  connectionId?: string;
  requestArgs: Record<string, unknown>;
  onConfigDigest?: (digest: string) => void;
  effectiveLimit: number;
  hasForcedPolicy: boolean;
  forcedFilters?: ForcedFiltersPayload;
  leaseCurrent: () => boolean;
  /** Recheck authorization generation and publication in addition to lease. */
  revalidate?: () => Promise<boolean>;
  onConnectionAttempt?: () => void;
  signal?: AbortSignal;
  /** Remaining original request deadline in milliseconds (bounded by reader). */
  timeoutMs?: number;
  traceId?: string;
  createConnectionImpl?: Parameters<typeof readMysqlPublishedDetail>[0]["connection"]["createConnectionImpl"];
}): Promise<PublishedPlainMysqlDetailResult> {
  const emitDiagnostics = Boolean(input.traceId);
  const ctx = new DetailExecutionDiagnostic(input.traceId ?? "");

  function fail(
    stage: DetailExecutionStage,
    cause: DetailExecutionCause,
    connectionAttempted = false,
    extras?: Parameters<DetailExecutionDiagnostic["captureFirst"]>[2]
  ): PublishedPlainMysqlDetailResult {
    const record = ctx.captureFirst(stage, cause, extras);
    ctx.close();
    return emitDiagnostics && record
      ? { status: "unavailable", detailExecution: record, connectionAttempted }
      : { status: "unavailable", connectionAttempted };
  }

  let connectionAttempted = false;
  const startedAt = performance.now();
  const remainingTimeoutMs = (): number | undefined =>
    input.timeoutMs === undefined ? undefined : input.timeoutMs - (performance.now() - startedAt);
  if (input.timeoutMs !== undefined && (!Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0)) {
    return fail("read", "deadline", false);
  }
  try {
    const planned = await planPublishedPlainMysqlDetail({
      view: input.view,
      connectionId: input.connectionId,
      requestArgs: input.requestArgs,
      onConfigDigest: input.onConfigDigest,
      effectiveLimit: input.effectiveLimit,
      hasForcedPolicy: input.hasForcedPolicy,
      forcedFilters: input.forcedFilters,
      leaseCurrent: input.leaseCurrent,
      signal: input.signal
    });
    if (planned.status === "not_applicable") {
      ctx.close();
      return { status: "not_applicable" };
    }
    if (planned.status === "unavailable") {
      return fail(
        planned.stage,
        planned.cause,
        false,
        { unsupportedOptionKey: planned.unsupportedOptionKey, configReason: planned.configReason }
      );
    }

    const { snapshot, source, plan } = planned;
    if (!verifyPlainMysqlDetailPlan(plan)) return fail("compile", "compile_rejected", false);
    const connectionId = input.connectionId ?? input.view.executionSource.connectionId;

    const makeRecheck = async (): Promise<MysqlDispatchRecheck> => {
      if (input.signal?.aborted || !input.leaseCurrent()) {
        return { ok: false, stage: "view", cause: "lease_revoked" };
      }
      let viewState: Awaited<ReturnType<typeof detailGrainViewIsCurrent>>;
      try {
        viewState = await detailGrainViewIsCurrent(input.view);
      } catch {
        return { ok: false, stage: "view", cause: "view_stale" };
      }
      if (viewState !== "current") return { ok: false, stage: "view", cause: "view_stale" };
      if (input.revalidate) {
        let current = false;
        try {
          current = await input.revalidate();
        } catch {
          current = false;
        }
        if (!current) return { ok: false, stage: "view", cause: "lease_revoked" };
      }
      let latest: Awaited<ReturnType<typeof readPlainMysqlDetailConnection>>;
      try {
        latest = await readPlainMysqlDetailConnection({
          projectRoot: input.view.projectRoot,
          connectionId,
          physicalTable: source.table
        });
      } catch {
        return { ok: false, stage: "config", cause: "config_drift", configReason: "snapshot_unavailable" };
      }
      if (latest.status !== "ok" || latest.snapshot.digest !== snapshot.digest) {
        return {
          ok: false, stage: "config", cause: "config_drift",
          configReason: latest.status === "ok" ? "snapshot_changed" : "snapshot_unavailable"
        };
      }
      // All async reads/compiles are done: final synchronous barrier check
      // immediately before the caller dispatches or writes.
      const remaining = remainingTimeoutMs();
      if (remaining !== undefined && remaining <= 0) {
        return { ok: false, stage: "read", cause: "deadline" };
      }
      if (input.signal?.aborted || !input.leaseCurrent()) {
        return { ok: false, stage: "view", cause: "lease_revoked" };
      }
      return { ok: true };
    };

    // The reader runs makeRecheck under its original deadline immediately
    // before opening the socket. Do not repeat the same disk/ACL pass here.
    const publishedColumns: PublishedMysqlColumn[] = source.columns;
    const readerTimeoutMs = remainingTimeoutMs();
    if (readerTimeoutMs !== undefined && (!Number.isFinite(readerTimeoutMs) || readerTimeoutMs <= 0)) {
      return fail("read", "deadline", false);
    }
    const result = await readMysqlPublishedDetail({
      onConnectionAttempt() {
        input.onConnectionAttempt?.();
        connectionAttempted = true;
      },
      connection: {
        host: snapshot.host,
        port: snapshot.port,
        user: snapshot.user,
        password: snapshot.password,
        database: snapshot.database,
        ssl: snapshot.ssl,
        ...(snapshot.charset ? { charset: snapshot.charset } : {}),
        ...(snapshot.timezone ? { timezone: snapshot.timezone } : {}),
        ...(input.createConnectionImpl ? { createConnectionImpl: input.createConnectionImpl } : {})
      },
      table: { database: snapshot.database, table: snapshot.table },
      sql: plan.sql,
      values: plan.values,
      projection: plan.projection,
      publishedColumns,
      maxRows: input.effectiveLimit,
      beforeConnect: makeRecheck,
      beforeDispatch: makeRecheck,
      leaseCurrent: input.leaseCurrent,
      signal: input.signal,
      ...(readerTimeoutMs !== undefined ? { timeoutMs: readerTimeoutMs } : {}),
      traceId: input.traceId,
      diagnostic: ctx
    });
    if (!result.ok) {
      return {
        status: "unavailable",
        ...(result.detailExecution ? { detailExecution: result.detailExecution } : {}),
        connectionAttempted
      };
    }

    // Final send-preparation revalidation: stale authorization/publication or a
    // changed connection binding discards every returned row.
    const postRead = await makeRecheck();
    if (!postRead.ok) {
      return fail(postRead.stage, postRead.cause, true, { configReason: postRead.configReason });
    }
    const commitGuard = async (): Promise<
      { ok: true } | { ok: false; detailExecution: DetailExecutionRecord }
    > => {
      const finalCheck = await makeRecheck();
      // Final synchronous check closing the await/microtask window before
      // writeLucySemanticResponse proceeds to its first write.
      const remaining = remainingTimeoutMs();
      const revoked = input.signal?.aborted === true || !input.leaseCurrent();
      const expired = remaining !== undefined && remaining <= 0;
      if (finalCheck.ok && !revoked && !expired) {
        ctx.close();
        return { ok: true };
      }
      const failure = !finalCheck.ok
        ? finalCheck
        : expired
          ? { stage: "read" as const, cause: "deadline" as const }
          : { stage: "view" as const, cause: "lease_revoked" as const };
      const record = ctx.captureFirst(failure.stage, failure.cause, {
        configReason: "configReason" in failure ? failure.configReason : undefined
      });
      ctx.close();
      return {
        ok: false,
        detailExecution: record ?? {
          stage: failure.stage,
          cause: failure.cause,
          dispatch: { upstreamRequest: "not_sent", directRead: "sent" }
        }
      };
    };
    return {
      status: "ok",
      payload: {
        connectionId,
        headers: plan.headers,
        rows: result.rows,
        totalRows: result.rows.length,
        execution_adapter: "lucy_mysql_raw_detail"
      },
      commitGuard,
      dispose: () => ctx.close()
    };
  } catch {
    return fail("unknown", "unknown", connectionAttempted);
  }
}
