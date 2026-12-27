import type { AclDecision, SourceRef } from "./acl.js";

// REQ-0116. Internal MCP transport only. KTX derives the source from its own
// resolved measures and join graph. No user-specified source or SQL is sent.
const META_KEY = "lucy.dev/preserve-measure-source-v1";

export function authorizedForMeasureAnchor(decision: AclDecision): boolean {
  return process.env.LUCY_LOCAL_JOIN_ANCHOR === "1" && decision.allowed
    && !decision.rowPolicyProtectedSource && !decision.forcedFilters && !decision.shapeMode;
}

type RecordValue = Record<string, unknown>;
function only(value: unknown, allowed: string[]): value is RecordValue {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every(key => allowed.includes(key));
}

function source(field: unknown): string | undefined {
  if (typeof field !== "string") return;
  const parts = field.trim().split(".");
  if ((parts.length === 2 || parts.length === 3) && parts.every(part => /^[A-Za-z_][\w]*$/.test(part))) {
    return parts[parts.length - 2];
  }
}

// Deliberately narrower than lucy_query. Everything else keeps the native plan.
// Run after ACL, revalidation and detail planning, before filter compilation.
export function matchesMeasureJoin(args: RecordValue, refs: SourceRef[]): boolean {
  if (!only(args, ["connectionId", "sourceName", "measures", "dimensions", "filters", "segments",
    "order_by", "limit", "include", "include_empty"])) return false;
  const { connectionId, measures, dimensions, filters = [], segments = [], order_by: orderBy = [],
    include = [], include_empty: includeEmpty = true } = args;
  if (typeof connectionId !== "string" || !connectionId || includeEmpty !== true
    || !Array.isArray(segments) || !Array.isArray(measures) || !measures.length
    || !Array.isArray(dimensions) || !dimensions.length || !Array.isArray(filters)
    || !Array.isArray(orderBy) || !Array.isArray(include) || !include.every(k => k === "sql" || k === "plan")) return false;
  const fact = source(measures[0]);
  if (!fact || (args.sourceName !== undefined && args.sourceName !== fact)
    || !measures.every(m => source(m) === fact)) return false;
  const sources = new Set([fact]);
  const fields = new Set<string>(measures);
  for (const dim of dimensions) {
    if (!only(dim, ["field", "granularity"])) return false;
    const name = source(dim.field);
    if (!name || (dim.granularity !== undefined && !["day", "week", "month", "quarter", "year"].includes(dim.granularity as string))) return false;
    sources.add(name);
    fields.add(dim.field as string);
  }
  if (sources.size < 2 || fields.size !== measures.length + dimensions.length) return false;
  // Wiki-required fact segments such as active_rows must not disable the anchor.
  if (!segments.every(segment => sources.has(source(segment) ?? ""))) return false;

  // No raw expressions or implicit filter-only joins. Preserve ordinary typed
  // predicates verbatim, including WHERE conditions on a nullable target.
  for (const filter of filters) {
    if (!only(filter, ["field", "op", "value"]) || !sources.has(source(filter.field) ?? "")
      || typeof filter.op !== "string" || !["eq", "ne", "lt", "le", "gt", "ge", "gte", "lte", "=", "!=", "<", ">", "<=", ">="].includes(filter.op)
      || !["string", "number", "boolean"].includes(typeof filter.value)) return false;
  }
  for (const item of orderBy) {
    if (!only(item, ["field", "direction"]) || !fields.has(item.field as string)
      || (item.direction !== undefined && item.direction !== "asc" && item.direction !== "desc")) return false;
  }
  if (refs.length !== sources.size) return false;
  const tables = new Set<string>();
  for (const ref of refs) {
    if (ref.confidence !== "high" || ref.extractionMethod !== "field_ref" || ref.connectionId !== connectionId
      || !ref.physicalTable || !ref.sourceName || !sources.delete(ref.sourceName)) return false;
    tables.add(ref.physicalTable.toLowerCase());
  }
  return tables.size === refs.length && sources.size === 0;
}

/** Strip client values even on other tools. Do not mutate audit or retry inputs. */
export function joinTransportParams(params: RecordValue, enable: boolean): RecordValue {
  const meta = params._meta;
  if (meta !== undefined && (!meta || typeof meta !== "object" || Array.isArray(meta))) return params;
  const clean = { ...(meta as RecordValue | undefined) };
  const supplied = Object.hasOwn(clean, META_KEY);
  if (supplied) delete clean[META_KEY];
  else if (enable) clean[META_KEY] = true;
  else return params;
  return { ...params, _meta: clean };
}
