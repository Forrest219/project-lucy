/**
 * REQ-0137: Single authoritative SQL literal serializer, dialect normalizer,
 * environment flag resolver, and CanonicalFilterTree compiler for scoped RLS queries.
 *
 * All three legacy `sqlLiteral` implementations (`proxy/row-policy.ts`,
 * `proxy/mcp-proxy.ts`, `hive/row-policy.ts`) MUST delegate here.
 *
 * Zero third-party dependencies.
 */

export type SqlDialect = "mysql" | "postgres" | "hive" | "doris" | "starrocks";
export type NormalizedSqlDialect = SqlDialect | "unknown";

export type CanonicalFilterOp =
  | "="
  | "!="
  | ">"
  | ">="
  | "<"
  | "<="
  | "in"
  | "not_in"
  | "contains"
  | "starts_with"
  | "ends_with"
  | "like"
  | "is_null"
  | "is_not_null";

export type CanonicalLiteralValue = string | number | boolean;

export interface CanonicalFilterLeaf {
  kind: "leaf";
  field: string;
  op: CanonicalFilterOp;
  value?: CanonicalLiteralValue;
  values?: CanonicalLiteralValue[];
}

export interface CanonicalFilterGroup {
  kind: "group";
  op: "and" | "or";
  children: CanonicalFilterNode[];
}

export type CanonicalFilterNode = CanonicalFilterLeaf | CanonicalFilterGroup;

export interface CanonicalFilterTree {
  __lucyCanonicalFilterTree: true;
  root: CanonicalFilterNode;
  containsOr: boolean;
  leafCount: number;
  maxDepth: number;
  fields: string[];
}

export interface RlsAnalyticalFlags {
  /** Kill-Switch #1: controlled measures[].expr AST guard (default false). */
  exprEnabled: boolean;
  /** Kill-Switch #2: controlled filter tree with and/or (default false). */
  filterTreeEnabled: boolean;
  /** Kill-Switch #3: controlled string filter normalization (default false). */
  filterStringEnabled: boolean;
  /** Kill-Switch #4: controlled multi-source join Mode A/B (default false). */
  multiSourceJoinEnabled: boolean;
  /** Phase 0A proof: outer parenthesization & wire shape & KTX lock (default false). */
  phase0AProven: boolean;
  /** Phase 0B proof: 5-dialect literal escaping (default false). */
  phase0BProven: boolean;
  /** Phase 0C proof: semantic join type/direction & dual canonical prefix (default false). */
  phase0CProven: boolean;
  /** Phase 0D proof: Hive exit parity (default false). */
  phase0DProven: boolean;
  /** REQ-0285 conditional having bypass (default false). */
  havingEnabled: boolean;
  /** REQ-0285 Phase 0E proof (default false). */
  phase0EProven: boolean;
}

function envBool(env: NodeJS.ProcessEnv, key: string): boolean {
  const raw = env[key];
  if (typeof raw !== "string") return false;
  return raw.trim().toLowerCase() === "true";
}

/**
 * Per-request evaluation of all REQ-0137 Kill-Switches and Phase 0 proof flags.
 * Every switch and proof flag defaults to `false` (fail-closed, v0.43.0 parity).
 */
export function resolveRlsAnalyticalFlags(
  env: NodeJS.ProcessEnv = process.env
): RlsAnalyticalFlags {
  return {
    exprEnabled: envBool(env, "LUCY_RLS_CONTROLLED_EXPR_ENABLED"),
    filterTreeEnabled: envBool(env, "LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED"),
    filterStringEnabled: envBool(env, "LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED"),
    multiSourceJoinEnabled: envBool(env, "LUCY_RLS_CONTROLLED_MULTI_SOURCE_JOIN_ENABLED"),
    phase0AProven: envBool(env, "LUCY_RLS_PHASE0_A_PROVEN"),
    phase0BProven: envBool(env, "LUCY_RLS_PHASE0_B_PROVEN"),
    phase0CProven: envBool(env, "LUCY_RLS_PHASE0_C_PROVEN"),
    phase0DProven: envBool(env, "LUCY_RLS_PHASE0_D_PROVEN"),
    havingEnabled: envBool(env, "LUCY_RLS_CONTROLLED_HAVING_ENABLED"),
    phase0EProven: envBool(env, "LUCY_RLS_PHASE0_E_PROVEN")
  };
}

/**
 * Normalize engine/connector/dialect identifiers into one of the 5 governed dialects.
 */
export function normalizeSqlDialect(raw?: string | null): NormalizedSqlDialect {
  if (typeof raw !== "string") return "unknown";
  const value = raw.trim().toLowerCase();
  if (!value) return "unknown";
  if (
    value === "mysql" ||
    value === "rds-mysql" ||
    value === "rds_mysql" ||
    value === "mariadb" ||
    value === "mysql2"
  ) {
    return "mysql";
  }
  if (
    value === "postgres" ||
    value === "postgresql" ||
    value === "pg" ||
    value === "rds-pg" ||
    value === "rds_pg" ||
    value === "rds-postgres"
  ) {
    return "postgres";
  }
  if (
    value === "hive" ||
    value === "hive2" ||
    value === "hiveserver2" ||
    value === "spark-sql" ||
    value === "sparksql"
  ) {
    return "hive";
  }
  if (value === "doris" || value === "apache-doris") {
    return "doris";
  }
  if (value === "starrocks" || value === "star-rocks") {
    return "starrocks";
  }
  return "unknown";
}

/**
 * REQ-0137 §3.1.2 — case-insensitive visible-column resolution shared by the
 * filter-tree guard and the expr AST guard. Source keys and column names match
 * case-insensitively; the returned column echoes the authoritative spelling.
 */
export function lookupVisibleColumnSet(
  map: ReadonlyMap<string, ReadonlySet<string>> | undefined,
  sourceName: string
): ReadonlySet<string> | undefined {
  if (!map) return undefined;
  const direct = map.get(sourceName);
  if (direct) return direct;
  const lower = sourceName.trim().toLowerCase();
  for (const [key, value] of map) {
    if (key.trim().toLowerCase() === lower) return value;
  }
  return undefined;
}

export function findVisibleColumnName(
  visible: ReadonlySet<string> | undefined,
  column: string
): string | undefined {
  if (!visible) return undefined;
  if (visible.has(column)) return column;
  const lower = column.trim().toLowerCase();
  if (visible.has(lower)) return lower;
  for (const candidate of visible) {
    if (candidate.trim().toLowerCase() === lower) return candidate;
  }
  return undefined;
}

// Control characters U+0000..U+001F and U+007F
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

// Safe qualified identifier for compiled filter output: `source.column` (or `column`)
const SAFE_COMPILED_FIELD_RE = /^[\p{L}\p{N}_$]+(\.[\p{L}\p{N}_$]+)?$/u;

export interface LiteralSafetyResult {
  ok: boolean;
  reason?: string;
}

export interface LiteralSafetyOptions {
  dialect?: NormalizedSqlDialect;
  phase0BProven?: boolean;
}

function countSignificantDigits(numStr: string): number {
  const cleaned = numStr.trim().replace(/^[+-]/, "");
  const [mantissa = ""] = cleaned.split(/[eE]/);
  const digits = mantissa.replace(".", "").replace(/^0+/, "");
  return digits.length;
}

/**
 * Priority #5 lexical pre-check for user-supplied filter literal values.
 * Rejects backslashes, control chars, single quotes on unproven dialects,
 * LIKE wildcards (`%`/`_`) in `contains`/`starts_with`/`ends_with`,
 * `null` in scalar/IN ops, and oversized numeric literals (>32 chars or >18 sig digits).
 */
export function assertSafeLiteralInput(
  value: unknown,
  op: CanonicalFilterOp,
  options: LiteralSafetyOptions = {}
): LiteralSafetyResult {
  if (op === "is_null" || op === "is_not_null") {
    if (value !== undefined) {
      return { ok: false, reason: "null_op_forbids_value" };
    }
    return { ok: true };
  }

  if (value === null || value === undefined) {
    return { ok: false, reason: "null_literal_forbidden_for_op" };
  }

  if (typeof value === "boolean") {
    if (op === "contains" || op === "starts_with" || op === "ends_with" || op === "like") {
      return { ok: false, reason: "like_op_requires_string" };
    }
    return { ok: true };
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return { ok: false, reason: "non_finite_number" };
    }
    const text = String(value);
    if (text.length > 32 || countSignificantDigits(text) > 18) {
      return { ok: false, reason: "numeric_literal_exceeds_bounds" };
    }
    if (op === "contains" || op === "starts_with" || op === "ends_with" || op === "like") {
      return { ok: false, reason: "like_op_requires_string" };
    }
    return { ok: true };
  }

  if (typeof value === "string") {
    if (value.includes("\\")) {
      return { ok: false, reason: "backslash_forbidden_in_literal" };
    }
    if (CONTROL_CHAR_RE.test(value)) {
      return { ok: false, reason: "control_char_forbidden_in_literal" };
    }
    if (value.includes("'")) {
      const dialect = options.dialect ?? "unknown";
      if (!options.phase0BProven || dialect === "unknown") {
        return { ok: false, reason: "single_quote_unproven_dialect" };
      }
    }
    if (op === "contains" || op === "starts_with" || op === "ends_with") {
      if (value.includes("%") || value.includes("_")) {
        return { ok: false, reason: "like_wildcard_forbidden_in_pattern_value" };
      }
    }
    return { ok: true };
  }

  return { ok: false, reason: "unsupported_literal_type" };
}

/**
 * Validate numeric literal token string (from string filter or expr AST)
 * for <=32 chars and <=18 significant digits.
 */
export function isSafeNumericToken(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 32) return false;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return false;
  if (countSignificantDigits(trimmed) > 18) return false;
  const num = Number(trimmed);
  return Number.isFinite(num);
}

export interface SqlLiteralOptions {
  /** Set true for server-side forced RBAC predicates (preserves v0.43.0 compat). */
  isForcedFilter?: boolean;
  /** Whether Phase 0B dialect escaping has been proven. */
  phase0BProven?: boolean;
}

function escapeStringForDialect(
  text: string,
  dialect: NormalizedSqlDialect,
  options: SqlLiteralOptions = {}
): string {
  if (!options.isForcedFilter) {
    if (text.includes("\\")) {
      throw new Error("sql_literal_backslash_forbidden");
    }
    if (CONTROL_CHAR_RE.test(text)) {
      throw new Error("sql_literal_control_char_forbidden");
    }
    if (text.includes("'") && (!options.phase0BProven || dialect === "unknown")) {
      throw new Error("sql_literal_single_quote_unproven_dialect");
    }
  }
  if (dialect === "hive" && options.phase0BProven) {
    return text.replaceAll("'", "\\'");
  }
  return text.replaceAll("'", "''");
}

/**
 * Single authoritative SQL literal serializer across all 5 dialects.
 */
export function sqlLiteralForDialect(
  value: unknown,
  dialect: NormalizedSqlDialect = "mysql",
  options: SqlLiteralOptions = {}
): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("sql_literal_non_finite_number");
    }
    return String(value);
  }
  const escaped = escapeStringForDialect(String(value), dialect, options);
  return `'${escaped}'`;
}

/**
 * Single authoritative SQL LIKE literal serializer.
 */
export function sqlLikeLiteralForDialect(
  value: unknown,
  mode: "contains" | "like" | "starts_with" | "ends_with",
  dialect: NormalizedSqlDialect = "mysql",
  options: SqlLiteralOptions = {}
): string {
  const raw = String(value);
  if (
    !options.isForcedFilter &&
    (mode === "contains" || mode === "starts_with" || mode === "ends_with") &&
    (raw.includes("%") || raw.includes("_"))
  ) {
    throw new Error("sql_like_literal_wildcard_forbidden");
  }
  const escaped = escapeStringForDialect(raw, dialect, options);
  if (mode === "contains") return `'%${escaped}%'`;
  if (mode === "starts_with") return `'${escaped}%'`;
  if (mode === "ends_with") return `'%${escaped}'`;
  return `'${escaped}'`;
}

/**
 * Type guard for CanonicalFilterTree objects produced by `scoped-filter-guard.ts`.
 */
export function isCanonicalFilterTree(value: unknown): value is CanonicalFilterTree {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __lucyCanonicalFilterTree?: unknown }).__lucyCanonicalFilterTree === true &&
    typeof (value as { root?: unknown }).root === "object" &&
    (value as { root?: unknown }).root !== null
  );
}

export interface CompileFilterTreeOptions {
  rewriteField?: (field: string) => string;
  phase0BProven?: boolean;
}

function compileNode(
  node: CanonicalFilterNode,
  dialect: NormalizedSqlDialect,
  options: CompileFilterTreeOptions
): string {
  if (node.kind === "group") {
    if (node.children.length === 0) {
      throw new Error("canonical_filter_tree_empty_group");
    }
    const joiner = node.op === "or" ? " OR " : " AND ";
    const compiled = node.children.map((child) => compileNode(child, dialect, options));
    return `(${compiled.join(joiner)})`;
  }

  const field = options.rewriteField ? options.rewriteField(node.field) : node.field;
  const trimmedField = field.trim();
  if (!SAFE_COMPILED_FIELD_RE.test(trimmedField)) {
    throw new Error(`canonical_filter_tree_unsafe_field:${field}`);
  }

  const litOpts: SqlLiteralOptions = {
    isForcedFilter: false,
    phase0BProven: options.phase0BProven
  };

  switch (node.op) {
    case "is_null":
      return `${trimmedField} IS NULL`;
    case "is_not_null":
      return `${trimmedField} IS NOT NULL`;
    case "in": {
      const values = node.values ?? [];
      if (values.length === 0) throw new Error("canonical_filter_tree_empty_in");
      const rendered = values.map((v) => sqlLiteralForDialect(v, dialect, litOpts)).join(", ");
      return `${trimmedField} IN (${rendered})`;
    }
    case "not_in": {
      const values = node.values ?? [];
      if (values.length === 0) throw new Error("canonical_filter_tree_empty_not_in");
      const rendered = values.map((v) => sqlLiteralForDialect(v, dialect, litOpts)).join(", ");
      return `NOT (${trimmedField} IN (${rendered}))`;
    }
    case "contains":
    case "starts_with":
    case "ends_with":
    case "like":
      return `${trimmedField} LIKE ${sqlLikeLiteralForDialect(node.value ?? "", node.op, dialect, litOpts)}`;
    case "=":
    case "!=":
    case ">":
    case ">=":
    case "<":
    case "<=":
      return `${trimmedField} ${node.op} ${sqlLiteralForDialect(node.value, dialect, litOpts)}`;
    default:
      throw new Error(`canonical_filter_tree_unsupported_op:${String((node as { op?: unknown }).op)}`);
  }
}

/**
 * Compile a validated CanonicalFilterTree into a single parenthesized SQL expression string
 * ready for KTX or Hive upstream `filters[]`.
 *
 * Guarantees outer parenthesization whenever the tree contains OR (or any group node),
 * preventing `A AND B OR C` precedence breaks against appended forced predicates.
 */
export function compileFilterTreeToSql(
  tree: CanonicalFilterTree,
  dialect: NormalizedSqlDialect = "mysql",
  options: CompileFilterTreeOptions = {}
): string {
  const rendered = compileNode(tree.root, dialect, options);
  if (tree.containsOr && (!rendered.startsWith("(") || !rendered.endsWith(")"))) {
    return `(${rendered})`;
  }
  return rendered;
}
