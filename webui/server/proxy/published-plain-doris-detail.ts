import { readConnections } from "../project.js";
import { compileCheckedDorisDetail } from "./doris-detail-compile.js";
import { readDorisDetailRows } from "./detail-fetch-doris.js";
import {
  DetailExecutionDiagnostic,
  type DetailDispatchState,
  type DetailExecutionRecord
} from "./detail-execution-diagnostics.js";
import { detailGrainViewIsCurrent, publishedPlainDetailCompileSource, type DetailGrainView } from "./detail-grain.js";
import { resolvePlainDorisDetailRoute } from "./plain-detail-source-routing.js";
import type { HiveRequiredPredicate } from "../hive/ast-check.js";

export type PublishedPlainDorisDetailResult =
  | { status: "not_applicable" }
  | { status: "unavailable"; detailExecution?: DetailExecutionRecord }
  | {
      status: "ok";
      payload: {
        connectionId: string;
        headers: string[];
        rows: Array<Array<string | number | boolean | null>>;
        totalRows: number;
        sql: string;
        execution_adapter: "lucy_doris_raw_detail";
      };
    };

function unavailable(
  ctx: DetailExecutionDiagnostic,
  stage: DetailExecutionRecord["stage"],
  cause: DetailExecutionRecord["cause"],
  emitDiagnostics: boolean,
  extras?: { expectedColumns?: number; actualColumns?: number }
): { status: "unavailable"; detailExecution?: DetailExecutionRecord } {
  const detailExecution = ctx.captureFirst(stage, cause, extras);
  ctx.close();
  if (emitDiagnostics && detailExecution) {
    return { status: "unavailable", detailExecution };
  }
  return { status: "unavailable" };
}

/** Only the Proxy supplies query, injected count, forced predicates and lease.
 * This function never authorizes a query or accepts arbitrary caller SQL. */
export async function readPublishedPlainDorisDetail(input: {
  view: DetailGrainView;
  query: Record<string, unknown>;
  upstreamPlan?: string;
  maxLimit: number;
  expectedColumns: readonly string[];
  rawDetailCountAlias: string;
  hasForcedPolicy: boolean;
  requiredPredicates: readonly HiveRequiredPredicate[];
  leaseCurrent: () => boolean;
  /** Existing request traceId — never minted here. */
  traceId?: string;
  /** Upstream (KTX) dispatch state observed by the proxy before local read. */
  upstreamDispatch?: DetailDispatchState;
}): Promise<PublishedPlainDorisDetailResult> {
  let ownsRequest = false;
  const emitDiagnostics = Boolean(input.traceId || input.upstreamDispatch);
  const ctx = new DetailExecutionDiagnostic(input.traceId ?? "");
  if (input.upstreamDispatch) ctx.markUpstream(input.upstreamDispatch);
  const notApplicable = { status: "not_applicable" as const };
  try {
    const { view } = input;
    if (!input.leaseCurrent() || (await detailGrainViewIsCurrent(view)) !== "current") {
      return notApplicable;
    }
    const segments = input.query.segments;
    const allowPlan = segments == null || (Array.isArray(segments) && !segments.length);
    const candidate = await publishedPlainDetailCompileSource(view, allowPlan ? input.upstreamPlan : undefined);
    if (!candidate) return notApplicable;
    const { requiredPlan, ...source } = candidate;
    const connection = (await readConnections(view.projectRoot)).find(({ id }) => id === view.executionSource.connectionId);
    if (!connection) return notApplicable;
    const route = resolvePlainDorisDetailRoute(connection, source.table);
    if (route.status === "not_applicable") return notApplicable;
    ownsRequest = true;
    if (route.status !== "ok") {
      return unavailable(ctx, "route", "route_mismatch", emitDiagnostics);
    }

    ctx.beginStage("compile");
    const checked = await compileCheckedDorisDetail({
      source,
      requiredPlan,
      query: input.query,
      maxLimit: input.maxLimit,
      expectedColumns: input.expectedColumns,
      rawDetailCountAlias: input.rawDetailCountAlias,
      hasForcedPolicy: input.hasForcedPolicy,
      requiredPredicates: input.requiredPredicates
    });
    if (!checked.ok) {
      return unavailable(ctx, "compile", "compile_rejected", emitDiagnostics);
    }
    if (!input.leaseCurrent()) {
      return unavailable(ctx, "view", "lease_revoked", emitDiagnostics);
    }
    if ((await detailGrainViewIsCurrent(view)) !== "current") {
      return unavailable(ctx, "view", "view_stale", emitDiagnostics);
    }

    const catalog = route.kind === "external_catalog" ? route.catalog : undefined;
    const result = await readDorisDetailRows(
      view.projectRoot,
      connection.id,
      checked.sql,
      input.maxLimit,
      {
        ...(catalog ? { catalog } : {}),
        expected: {
          host: connection.host,
          port: connection.port,
          database: connection.database,
          externalCatalogName: catalog ?? null
        },
        leaseCurrent: input.leaseCurrent,
        ...(emitDiagnostics
          ? {
              diagnostic: ctx,
              ...(input.traceId ? { traceId: input.traceId } : {})
            }
          : {})
      }
    );

    if (!("rows" in result)) {
      const fromReader = "detailExecution" in result ? result.detailExecution : undefined;
      if (ctx.record) {
        ctx.close();
        return emitDiagnostics
          ? { status: "unavailable", detailExecution: ctx.record }
          : { status: "unavailable" };
      }
      if (fromReader) {
        ctx.close();
        if (!emitDiagnostics) return { status: "unavailable" };
        return {
          status: "unavailable",
          detailExecution: {
            ...fromReader,
            dispatch: {
              upstreamRequest: input.upstreamDispatch ?? fromReader.dispatch.upstreamRequest,
              directRead: fromReader.dispatch.directRead
            }
          }
        };
      }
      return unavailable(ctx, "read", "unknown", emitDiagnostics);
    }

    const mismatched = result.rows.find((row) => row.length !== checked.headers.length);
    if (mismatched) {
      return unavailable(ctx, "shape", "column_mismatch", emitDiagnostics, {
        expectedColumns: checked.headers.length,
        actualColumns: mismatched.length
      });
    }

    // DS return revalidation — discard all rows before send when view/lease stale.
    if (!input.leaseCurrent()) {
      return unavailable(ctx, "view", "lease_revoked", emitDiagnostics);
    }
    if ((await detailGrainViewIsCurrent(view)) !== "current") {
      return unavailable(ctx, "view", "view_stale", emitDiagnostics);
    }

    ctx.close();
    return {
      status: "ok",
      payload: {
        connectionId: connection.id,
        headers: checked.headers,
        rows: result.rows,
        totalRows: result.rows.length,
        sql: checked.sql,
        execution_adapter: "lucy_doris_raw_detail"
      }
    };
  } catch {
    if (!ownsRequest) return notApplicable;
    if (ctx.record) {
      ctx.close();
      return emitDiagnostics
        ? { status: "unavailable", detailExecution: ctx.record }
        : { status: "unavailable" };
    }
    return unavailable(ctx, "unknown", "unknown", emitDiagnostics);
  }
}
