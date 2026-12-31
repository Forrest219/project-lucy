/**
 * REQ-0377 — shared compile constants (single fact source).
 *
 * `data_query_compile` is a canonical-only DataPlane capability. It is never
 * projected into the legacy tool list, never derived from a legacy alias, and
 * never auto-granted by wildcard / presets / select-all / legacy migration.
 */

export const DATA_QUERY_COMPILE_TOOL = "data_query_compile" as const;
export const DATA_QUERY_COMPILE_CAPABILITY_ID = "cap.data.query.compile" as const;
export const DATA_QUERY_COMPILE_OPERATION_NAMESPACE = "op.data.query.compile" as const;

/** Canonical `source.column` / `source.measure` reference pattern (Spec §输入、输出与错误). */
export const DATA_QUERY_COMPILE_REF_PATTERN = "^[A-Za-z_][A-Za-z0-9_]{0,63}[.][A-Za-z_][A-Za-z0-9_]{0,63}$";
export const DATA_QUERY_COMPILE_CONNECTION_ID_PATTERN = "^[A-Za-z0-9_-]{1,128}$";

/**
 * Stable public compile failure reasons (Spec §输入、输出与错误).
 * Registered in the repo error/reason registries (inquiry-feedback,
 * audit-classification, audit-trace-span).
 */
export const COMPILE_DECISION_REASONS = [
  "tool_forbidden",
  "invalid_arguments",
  "compile_unsupported",
  "compile_stale",
  "compile_unavailable"
] as const;

export type CompileDecisionReason = (typeof COMPILE_DECISION_REASONS)[number];

/** Compile-only failure reasons (the two pre-existing codes above are shared). */
export const COMPILE_FAILURE_REASONS = [
  "compile_unsupported",
  "compile_stale",
  "compile_unavailable"
] as const;

export type CompileFailureReason = (typeof COMPILE_FAILURE_REASONS)[number];
