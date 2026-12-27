import { readConnections } from "../project.js";
import { compileCheckedDorisDetail } from "./doris-detail-compile.js";
import { readDorisDetailRows } from "./detail-fetch-doris.js";
import {
  detailGrainViewIsCurrent,
  publishedPlainDetailCompileSource,
  type DetailGrainView
} from "./detail-grain.js";
import { extractPlainDetailReferencedColumns } from "./detail-query-refs.js";
import { resolvePlainDorisDetailRoute } from "./plain-detail-source-routing.js";
import type { HiveRequiredPredicate } from "../hive/ast-check.js";

export type PublishedPlainDorisDetailResult =
  | { status: "not_applicable" }
  | { status: "unavailable" }
  | { status: "ok"; payload: { connectionId: string; headers: string[]; rows: Array<Array<string | number | boolean | null>>;
      totalRows: number; sql: string; execution_adapter: "lucy_doris_raw_detail" } };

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
}): Promise<PublishedPlainDorisDetailResult> {
  let ownsRequest = false;
  const unavailable = { status: "unavailable" as const };
  const notApplicable = { status: "not_applicable" as const };
  try {
    const { view } = input;
    if (!input.leaseCurrent() || (await detailGrainViewIsCurrent(view)) !== "current") return notApplicable;
    const segments = input.query.segments;
    const allowPlan = segments == null || (Array.isArray(segments) && !segments.length);
    const referencedColumns = extractPlainDetailReferencedColumns({
      query: input.query,
      sqlExpressions: input.requiredPredicates.map((predicate) => predicate.expression)
    });
    const candidate = await publishedPlainDetailCompileSource(
      view,
      allowPlan ? input.upstreamPlan : undefined,
      { referencedColumns }
    );
    if (!candidate) return notApplicable;
    const { requiredPlan, ...source } = candidate;
    const connection = (await readConnections(view.projectRoot)).find(({ id }) => id === view.executionSource.connectionId);
    if (!connection) return notApplicable;
    const route = resolvePlainDorisDetailRoute(connection, source.table);
    if (route.status === "not_applicable") return notApplicable;
    ownsRequest = true;
    if (route.status !== "ok") return unavailable;

    const checked = await compileCheckedDorisDetail({
      source, requiredPlan, query: input.query, maxLimit: input.maxLimit,
      expectedColumns: input.expectedColumns, rawDetailCountAlias: input.rawDetailCountAlias,
      hasForcedPolicy: input.hasForcedPolicy, requiredPredicates: input.requiredPredicates
    });
    if (!checked.ok || !input.leaseCurrent() || (await detailGrainViewIsCurrent(view)) !== "current") return unavailable;
    const catalog = route.kind === "external_catalog" ? route.catalog : undefined;
    const result = await readDorisDetailRows(view.projectRoot, connection.id, checked.sql, input.maxLimit, {
      ...(catalog ? { catalog } : {}),
      expected: { host: connection.host, port: connection.port, database: connection.database,
        externalCatalogName: catalog ?? null },
      leaseCurrent: input.leaseCurrent
    });
    if (!("rows" in result) || result.rows.some((row) => row.length !== checked.headers.length)
      || !input.leaseCurrent() || (await detailGrainViewIsCurrent(view)) !== "current") return unavailable;
    return { status: "ok", payload: { connectionId: connection.id, headers: checked.headers, rows: result.rows,
      totalRows: result.rows.length, sql: checked.sql, execution_adapter: "lucy_doris_raw_detail" } };
  } catch {
    return ownsRequest ? unavailable : notApplicable;
  }
}
