/**
 * REQ-0377 — strict compile argument parsing used by the ACL target check and
 * shared by later compiler batches. Never rewrites aliases and never accepts
 * execution switches or native SQL.
 */
import {
  DATA_QUERY_COMPILE_CONNECTION_ID_PATTERN,
  DATA_QUERY_COMPILE_REF_PATTERN
} from "./constants.js";

const CONNECTION_ID_RE = new RegExp(DATA_QUERY_COMPILE_CONNECTION_ID_PATTERN);
const REF_RE = new RegExp(DATA_QUERY_COMPILE_REF_PATTERN);
const ALLOWED_KEYS = new Set([
  "connection_id",
  "measures",
  "dimensions",
  "filters",
  "order_by",
  "limit"
]);

export type CompileAclTargetParseResult =
  | { ok: true; connectionId: string; sourceName: string; measureRefs: string[] }
  | { ok: false; reason: "invalid_arguments" | "compile_unsupported"; detail: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isRef(value: unknown): value is string {
  return typeof value === "string" && REF_RE.test(value);
}

function sourceOfRef(ref: string): string {
  return ref.slice(0, ref.indexOf("."));
}

function isAllowedFilterValue(value: unknown): boolean {
  if (typeof value === "string") return value.length >= 1 && value.length <= 256;
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && !Object.is(value, -0);
  }
  return false;
}

/**
 * Parse the single-object compile arguments and extract the exact target
 * `(connection_id, sourceName)` tuple. Cross-item semantic constraints
 * (measure existence, field types, ordering projection, effective limit) are
 * re-evaluated by the compiler; this function enforces shape, key whitelist,
 * duplicate/alias rejection and single-source binding.
 */
export function parseCompileAclTargetArgs(args: unknown): CompileAclTargetParseResult {
  if (!isPlainObject(args)) {
    return { ok: false, reason: "invalid_arguments", detail: "arguments_must_be_object" };
  }
  for (const key of Object.keys(args)) {
    if (!ALLOWED_KEYS.has(key)) {
      return { ok: false, reason: "invalid_arguments", detail: `unknown_argument:${key}` };
    }
    if (args[key] === null) {
      return { ok: false, reason: "invalid_arguments", detail: `null_argument:${key}` };
    }
  }
  const connectionId = args.connection_id;
  if (typeof connectionId !== "string" || !CONNECTION_ID_RE.test(connectionId)) {
    return { ok: false, reason: "invalid_arguments", detail: "connection_id_invalid" };
  }
  if (!Array.isArray(args.measures) || args.measures.length < 1 || args.measures.length > 8) {
    return { ok: false, reason: "invalid_arguments", detail: "measures_range" };
  }
  const measures: string[] = [];
  for (const item of args.measures) {
    if (!isRef(item)) {
      return { ok: false, reason: "invalid_arguments", detail: "measures_ref_invalid" };
    }
    if (measures.includes(item)) {
      return { ok: false, reason: "invalid_arguments", detail: "measures_duplicate" };
    }
    measures.push(item);
  }

  const refs: string[] = [...measures];

  if (args.dimensions !== undefined) {
    if (!Array.isArray(args.dimensions) || args.dimensions.length > 8) {
      return { ok: false, reason: "invalid_arguments", detail: "dimensions_range" };
    }
    for (const item of args.dimensions) {
      if (!isPlainObject(item) || Object.keys(item).length !== 1 || !isRef(item.field)) {
        return { ok: false, reason: "invalid_arguments", detail: "dimensions_item_invalid" };
      }
      refs.push(item.field);
    }
  }

  if (args.filters !== undefined) {
    if (!Array.isArray(args.filters) || args.filters.length > 16) {
      return { ok: false, reason: "invalid_arguments", detail: "filters_range" };
    }
    const seen = new Set<string>();
    for (const item of args.filters) {
      if (!isPlainObject(item)) {
        return { ok: false, reason: "invalid_arguments", detail: "filters_item_invalid" };
      }
      const keys = Object.keys(item);
      if (keys.length !== 3 || !keys.includes("field") || !keys.includes("op") || !keys.includes("value")) {
        return { ok: false, reason: "invalid_arguments", detail: "filters_item_keys" };
      }
      if (!isRef(item.field)) {
        return { ok: false, reason: "invalid_arguments", detail: "filters_field_invalid" };
      }
      if (item.op !== "eq" && item.op !== "gte" && item.op !== "lt") {
        return { ok: false, reason: "invalid_arguments", detail: "filters_op_invalid" };
      }
      if (!isAllowedFilterValue(item.value)) {
        return { ok: false, reason: "invalid_arguments", detail: "filters_value_invalid" };
      }
      const canonical = JSON.stringify([item.field, item.op, item.value]);
      if (seen.has(canonical)) {
        return { ok: false, reason: "invalid_arguments", detail: "filters_duplicate" };
      }
      seen.add(canonical);
      refs.push(item.field);
    }
  }

  if (args.order_by !== undefined) {
    if (!Array.isArray(args.order_by) || args.order_by.length > 16) {
      return { ok: false, reason: "invalid_arguments", detail: "order_by_range" };
    }
    const seen = new Set<string>();
    for (const item of args.order_by) {
      if (!isPlainObject(item)) {
        return { ok: false, reason: "invalid_arguments", detail: "order_by_item_invalid" };
      }
      const keys = Object.keys(item);
      if (keys.length !== 2 || !keys.includes("field") || !keys.includes("direction")) {
        return { ok: false, reason: "invalid_arguments", detail: "order_by_item_keys" };
      }
      if (!isRef(item.field)) {
        return { ok: false, reason: "invalid_arguments", detail: "order_by_field_invalid" };
      }
      if (item.direction !== "asc" && item.direction !== "desc") {
        return { ok: false, reason: "invalid_arguments", detail: "order_by_direction_invalid" };
      }
      if (seen.has(item.field)) {
        return { ok: false, reason: "invalid_arguments", detail: "order_by_duplicate" };
      }
      seen.add(item.field);
      refs.push(item.field);
    }
  }

  if (args.limit !== undefined) {
    if (
      typeof args.limit !== "number" ||
      !Number.isSafeInteger(args.limit) ||
      args.limit < 1 ||
      Object.is(args.limit, -0)
    ) {
      return { ok: false, reason: "invalid_arguments", detail: "limit_invalid" };
    }
  }

  const sources = new Set(refs.map(sourceOfRef));
  if (sources.size === 0) {
    return { ok: false, reason: "invalid_arguments", detail: "source_ref_missing" };
  }
  if (sources.size > 1) {
    return { ok: false, reason: "compile_unsupported", detail: "multi_source" };
  }
  const sourceName = [...sources][0]!;
  return { ok: true, connectionId, sourceName, measureRefs: measures };
}
