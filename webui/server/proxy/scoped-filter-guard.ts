/**
 * REQ-0137: Controlled Filter Tree & String Filter Guard + CanonicalFilterTree Normalizer
 * for FinalRows-scoped queries.
 *
 * Zero third-party dependencies.
 * Enforces Spec v1.1 §3.3, §3.4, and §3.5.3 Priorities #2, #4, #5, #6, #7.
 */

import {
  assertSafeLiteralInput,
  findVisibleColumnName,
  isCanonicalFilterTree,
  isSafeNumericToken,
  lookupVisibleColumnSet,
  type CanonicalFilterGroup,
  type CanonicalFilterLeaf,
  type CanonicalFilterNode,
  type CanonicalFilterOp,
  type CanonicalFilterTree,
  type CanonicalLiteralValue,
  type NormalizedSqlDialect,
  type RlsAnalyticalFlags
} from "./scoped-sql-literal.js";

export const MAX_SCOPED_FILTER_STRING_LENGTH = 512;
export const MAX_SCOPED_FILTER_STRING_TOKENS = 128;
export const MAX_SCOPED_FILTER_STRING_PARENS = 16;
export const MAX_SCOPED_FILTER_TREE_DEPTH = 3;
export const MAX_SCOPED_FILTER_TREE_LEAVES = 20;
export const MAX_SCOPED_FILTER_IN_ITEMS = 32;

/** Unconditionally forbidden keys on any filter object (Priority #2). */
export const UNCONDITIONAL_FORBIDDEN_FILTER_KEYS = new Set(["not", "expr", "sql"]);

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const SAFE_FIELD_REF_RE = /^[\p{L}\p{N}_$]+(\.[\p{L}\p{N}_$]+)?$/u;

export function normalizeCanonicalFilterOp(op: unknown): CanonicalFilterOp | undefined {
  const raw =
    op === undefined
      ? "="
      : String(op).trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  switch (raw) {
    case "=":
    case "==":
    case "eq":
    case "equals":
    case "equal":
    case "is":
      return "=";
    case "!=":
    case "<>":
    case "ne":
    case "neq":
    case "not_equal":
    case "not_equals":
    case "is_not":
      return "!=";
    case ">":
    case "gt":
      return ">";
    case ">=":
    case "gte":
    case "ge":
      return ">=";
    case "<":
    case "lt":
      return "<";
    case "<=":
    case "lte":
    case "le":
      return "<=";
    case "in":
      return "in";
    case "not_in":
    case "notin":
    case "nin":
      return "not_in";
    case "contains":
    case "include":
    case "includes":
    case "match":
    case "matches":
      return "contains";
    case "like":
      return "like";
    case "starts_with":
    case "startswith":
    case "prefix":
      return "starts_with";
    case "ends_with":
    case "endswith":
    case "suffix":
      return "ends_with";
    case "is_null":
    case "isnull":
    case "null":
      return "is_null";
    case "is_not_null":
    case "isnotnull":
    case "not_null":
      return "is_not_null";
    default:
      return undefined;
  }
}

export type FilterGuardRejectCode =
  | "row_policy_query_shape_forbidden"
  | "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped"
  | "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped"
  | "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped"
  | "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped";

class FilterRejectError extends Error {
  readonly code: FilterGuardRejectCode;
  readonly internalReason: string;
  constructor(code: FilterGuardRejectCode, internalReason: string) {
    super(internalReason);
    this.code = code;
    this.internalReason = internalReason;
  }
}

export interface ScopedFilterGuardOptions {
  flags: RlsAnalyticalFlags;
  dialect: NormalizedSqlDialect;
  /** Authoritative visible columns per source. When provided, every column must bind visibly. */
  visibleColumnsBySource?: ReadonlyMap<string, ReadonlySet<string>>;
  defaultSource?: string;
}

export type ScopedFiltersGuardResult =
  | {
      ok: true;
      trees: CanonicalFilterTree[];
      referencedSources: string[];
      referencedColumns: string[];
      usedFilterTree: boolean;
      usedFilterString: boolean;
    }
  | {
      ok: false;
      code: FilterGuardRejectCode;
      internalReason: string;
    };

function resolveVisibleField(
  rawField: string,
  options: ScopedFilterGuardOptions,
  rejectCode:
    | "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped"
    | "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped"
): { qualified: string; source?: string } {
  const trimmed = rawField.trim();
  if (!trimmed || !SAFE_FIELD_REF_RE.test(trimmed)) {
    throw new FilterRejectError(rejectCode, "column_not_visible");
  }
  const dot = trimmed.indexOf(".");
  const sourcePart = dot >= 0 ? trimmed.slice(0, dot) : undefined;
  const colPart = dot >= 0 ? trimmed.slice(dot + 1) : trimmed;

  if (!options.visibleColumnsBySource) {
    const src = sourcePart ?? options.defaultSource;
    return {
      qualified: src ? `${src}.${colPart}` : colPart,
      source: src
    };
  }

  if (options.visibleColumnsBySource.size === 0) {
    throw new FilterRejectError(rejectCode, "column_not_visible");
  }
  const targetSource =
    sourcePart ??
    options.defaultSource ??
    (options.visibleColumnsBySource.size === 1
      ? [...options.visibleColumnsBySource.keys()][0]
      : undefined);

  if (!targetSource) {
    throw new FilterRejectError(rejectCode, "column_not_visible");
  }
  const visible = lookupVisibleColumnSet(options.visibleColumnsBySource, targetSource);
  const canonicalColumn = findVisibleColumnName(visible, colPart);
  if (!canonicalColumn) {
    // Hidden column and unknown column MUST produce identical rejection code & reason.
    throw new FilterRejectError(rejectCode, "column_not_visible");
  }
  return { qualified: `${targetSource}.${canonicalColumn}`, source: targetSource };
}

// ── String filter lexer & recursive-descent parser ────────────────────────────

type StrTokKind =
  | "IDENT"
  | "NUMBER"
  | "STRING"
  | "OP"
  | "LPAREN"
  | "RPAREN"
  | "COMMA"
  | "DOT"
  | "EOF";

interface StrTok {
  kind: StrTokKind;
  value: string;
  upper: string;
}

const STRING_FILTER_FORBIDDEN_KEYWORDS = new Set([
  "SELECT",
  "FROM",
  "WHERE",
  "JOIN",
  "UNION",
  "INTERSECT",
  "EXCEPT",
  "WITH",
  "HAVING",
  "GROUP",
  "ORDER",
  "LIMIT",
  "OFFSET",
  "OVER",
  "EXISTS",
  "CASE",
  "CAST",
  "BETWEEN",
  "ILIKE",
  "ESCAPE",
  "REGEXP",
  "RLIKE"
]);

function tokenizeFilterString(input: string, options: ScopedFilterGuardOptions): StrTok[] {
  if (input.trim().length === 0) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "empty_filter_string");
  }
  if (input.length > MAX_SCOPED_FILTER_STRING_LENGTH) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "filter_string_too_long");
  }
  // Priority #5 lexical pre-check: control chars and backslash
  if (CONTROL_CHAR_RE.test(input)) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped", "control_char_forbidden");
  }
  if (input.includes("\\")) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped", "backslash_forbidden");
  }

  const tokens: StrTok[] = [];
  let i = 0;
  let parenDepth = 0;

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === " " || ch === "\t") {
      i += 1;
      continue;
    }

    if (ch === "-" && input[i + 1] === "-") {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "comment_forbidden");
    }
    if ((ch === "/" && input[i + 1] === "*") || (ch === "*" && input[i + 1] === "/")) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "comment_forbidden");
    }
    if (ch === "#" || ch === ";") {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "delimiter_forbidden");
    }

    if (ch === "(") {
      parenDepth += 1;
      if (parenDepth > MAX_SCOPED_FILTER_STRING_PARENS) {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "paren_depth_exceeded");
      }
      tokens.push({ kind: "LPAREN", value: "(", upper: "(" });
      i += 1;
    } else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth < 0) {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "unbalanced_parens");
      }
      tokens.push({ kind: "RPAREN", value: ")", upper: ")" });
      i += 1;
    } else if (ch === ",") {
      tokens.push({ kind: "COMMA", value: ",", upper: "," });
      i += 1;
    } else if (ch === ".") {
      tokens.push({ kind: "DOT", value: ".", upper: "." });
      i += 1;
    } else if (ch === "=" || ch === "!" || ch === "<" || ch === ">") {
      const next = input[i + 1] ?? "";
      if ((ch === "!" && next === "=") || (ch === "<" && next === ">")) {
        tokens.push({ kind: "OP", value: "!=", upper: "!=" });
        i += 2;
      } else if ((ch === "<" || ch === ">") && next === "=") {
        tokens.push({ kind: "OP", value: `${ch}=`, upper: `${ch}=` });
        i += 2;
      } else if (ch === "=" || ch === "<" || ch === ">") {
        tokens.push({ kind: "OP", value: ch, upper: ch });
        i += 1;
      } else {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "invalid_operator");
      }
    } else if (ch === "'") {
      i += 1;
      let val = "";
      let closed = false;
      while (i < input.length) {
        const c = input[i]!;
        if (c === "'") {
          if (input[i + 1] === "'") {
            val += "'";
            i += 2;
            continue;
          }
          closed = true;
          i += 1;
          break;
        }
        val += c;
        i += 1;
      }
      if (!closed) {
        // Priority #5: unpaired quote
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped", "unpaired_quote");
      }
      const litCheck = assertSafeLiteralInput(val, "=", {
        dialect: options.dialect,
        phase0BProven: options.flags.phase0BProven
      });
      if (!litCheck.ok) {
        throw new FilterRejectError(
          "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped",
          litCheck.reason ?? "unsafe_string_literal"
        );
      }
      tokens.push({ kind: "STRING", value: val, upper: val });
    } else if (
      (ch >= "0" && ch <= "9") ||
      (ch === "-" && input[i + 1] !== undefined && input[i + 1]! >= "0" && input[i + 1]! <= "9")
    ) {
      const start = i;
      if (ch === "-") i += 1;
      while (i < input.length && input[i]! >= "0" && input[i]! <= "9") i += 1;
      if (input[i] === ".") {
        i += 1;
        while (i < input.length && input[i]! >= "0" && input[i]! <= "9") i += 1;
      }
      if (input[i] === "e" || input[i] === "E") {
        i += 1;
        if (input[i] === "+" || input[i] === "-") i += 1;
        const expStart = i;
        while (i < input.length && input[i]! >= "0" && input[i]! <= "9") i += 1;
        if (i === expStart) {
          throw new FilterRejectError("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped", "invalid_number");
        }
      }
      const raw = input.slice(start, i);
      if (!isSafeNumericToken(raw)) {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped", "numeric_literal_exceeds_bounds");
      }
      tokens.push({ kind: "NUMBER", value: raw, upper: raw });
    } else if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < input.length && /[A-Za-z0-9_]/.test(input[i]!)) i += 1;
      const raw = input.slice(start, i);
      const upper = raw.toUpperCase();
      if (STRING_FILTER_FORBIDDEN_KEYWORDS.has(upper)) {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", `forbidden_keyword:${upper}`);
      }
      tokens.push({ kind: "IDENT", value: raw, upper });
    } else {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "unexpected_character");
    }

    if (tokens.length > MAX_SCOPED_FILTER_STRING_TOKENS) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "token_limit_exceeded");
    }
  }

  if (parenDepth !== 0) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "unbalanced_parens");
  }
  tokens.push({ kind: "EOF", value: "", upper: "" });
  return tokens;
}

class StringFilterParser {
  private readonly tokens: StrTok[];
  private readonly options: ScopedFilterGuardOptions;
  private pos = 0;

  constructor(tokens: StrTok[], options: ScopedFilterGuardOptions) {
    this.tokens = tokens;
    this.options = options;
  }

  private peek(offset = 0): StrTok {
    return this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1]!;
  }

  private next(): StrTok {
    const t = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos += 1;
    return t;
  }

  private matchKw(kw: string): boolean {
    const t = this.peek();
    if (t.kind === "IDENT" && t.upper === kw) {
      this.next();
      return true;
    }
    return false;
  }

  parse(): CanonicalFilterNode {
    const node = this.parseOr(1);
    if (this.peek().kind !== "EOF") {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "trailing_tokens");
    }
    return node;
  }

  private parseOr(depth: number): CanonicalFilterNode {
    if (depth > MAX_SCOPED_FILTER_TREE_DEPTH) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "tree_depth_exceeded");
    }
    const children: CanonicalFilterNode[] = [this.parseAnd(depth)];
    while (this.matchKw("OR")) {
      if (!this.options.flags.phase0AProven) {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "or_requires_phase0a");
      }
      children.push(this.parseAnd(depth));
    }
    if (children.length === 1) return children[0]!;
    return { kind: "group", op: "or", children };
  }

  private parseAnd(depth: number): CanonicalFilterNode {
    if (depth > MAX_SCOPED_FILTER_TREE_DEPTH) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "tree_depth_exceeded");
    }
    const children: CanonicalFilterNode[] = [this.parseAtom(depth)];
    while (this.matchKw("AND")) {
      children.push(this.parseAtom(depth));
    }
    if (children.length === 1) return children[0]!;
    return { kind: "group", op: "and", children };
  }

  private parseAtom(depth: number): CanonicalFilterNode {
    const tok = this.peek();
    if (tok.kind === "IDENT" && tok.upper === "NOT") {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "not_group_forbidden");
    }
    if (tok.kind === "LPAREN") {
      this.next();
      const inner = this.parseOr(depth + 1);
      if (this.peek().kind !== "RPAREN") {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "expected_rparen");
      }
      this.next();
      return inner;
    }
    return this.parseLeaf();
  }

  private parseLeaf(): CanonicalFilterLeaf {
    const first = this.peek();
    if (first.kind !== "IDENT") {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "lhs_must_be_column");
    }
    if (first.upper === "TRUE" || first.upper === "FALSE" || first.upper === "NULL") {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "tautology_forbidden");
    }
    this.next();
    if (this.peek().kind === "LPAREN") {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "function_forbidden_in_filter_string");
    }
    let rawField = first.value;
    if (this.peek().kind === "DOT") {
      this.next();
      const col = this.peek();
      if (col.kind !== "IDENT") {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "invalid_qualified_column");
      }
      this.next();
      if (this.peek().kind === "DOT" || this.peek().kind === "LPAREN") {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "invalid_qualified_column");
      }
      rawField = `${first.value}.${col.value}`;
    }

    const bound = resolveVisibleField(
      rawField,
      this.options,
      "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped"
    );

    if (this.matchKw("IS")) {
      const negated = this.matchKw("NOT");
      if (!this.matchKw("NULL")) {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "expected_null_after_is");
      }
      return {
        kind: "leaf",
        field: bound.qualified,
        op: negated ? "is_not_null" : "is_null"
      };
    }

    let negated = false;
    if (this.peek().kind === "IDENT" && this.peek().upper === "NOT") {
      const ahead = this.peek(1);
      if (ahead.kind === "IDENT" && ahead.upper === "IN") {
        this.next();
        negated = true;
      } else {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "not_operator_forbidden");
      }
    }

    if (this.matchKw("IN")) {
      if (this.peek().kind !== "LPAREN") {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "expected_lparen_in");
      }
      this.next();
      if (this.peek().kind === "RPAREN") {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "empty_in_list");
      }
      const values: CanonicalLiteralValue[] = [];
      while (true) {
        values.push(this.parseLiteralValue());
        if (values.length > MAX_SCOPED_FILTER_IN_ITEMS) {
          throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "in_list_too_large");
        }
        if (this.peek().kind === "COMMA") {
          this.next();
          continue;
        }
        break;
      }
      if (this.peek().kind !== "RPAREN") {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "expected_rparen_in");
      }
      this.next();
      return {
        kind: "leaf",
        field: bound.qualified,
        op: negated ? "not_in" : "in",
        values
      };
    }

    if (this.matchKw("LIKE")) {
      const lit = this.peek();
      if (lit.kind !== "STRING") {
        throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "like_requires_string");
      }
      this.next();
      return {
        kind: "leaf",
        field: bound.qualified,
        op: "like",
        value: lit.value
      };
    }

    const opTok = this.peek();
    if (opTok.kind !== "OP") {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "expected_operator");
    }
    this.next();
    const val = this.parseLiteralValue();
    return {
      kind: "leaf",
      field: bound.qualified,
      op: opTok.value as CanonicalFilterOp,
      value: val
    };
  }

  private parseLiteralValue(): CanonicalLiteralValue {
    const tok = this.peek();
    if (tok.kind === "STRING") {
      this.next();
      return tok.value;
    }
    if (tok.kind === "NUMBER") {
      this.next();
      return Number(tok.value);
    }
    if (tok.kind === "IDENT" && (tok.upper === "TRUE" || tok.upper === "FALSE")) {
      this.next();
      return tok.upper === "TRUE";
    }
    if (tok.kind === "IDENT" && tok.upper === "NULL") {
      // Priority #5: NULL in scalar/IN op
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped", "null_literal_forbidden_for_op");
    }
    // Column-vs-column comparison or function call on RHS
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped", "rhs_must_be_literal");
  }
}

function measureTree(node: CanonicalFilterNode, depth: number): {
  leafCount: number;
  maxDepth: number;
  containsOr: boolean;
  fields: Set<string>;
} {
  if (node.kind === "leaf") {
    return {
      leafCount: 1,
      maxDepth: depth,
      containsOr: false,
      fields: new Set([node.field])
    };
  }
  let leafCount = 0;
  let maxDepth = depth;
  let containsOr = node.op === "or";
  const fields = new Set<string>();
  for (const child of node.children) {
    const sub = measureTree(child, depth + 1);
    leafCount += sub.leafCount;
    if (sub.maxDepth > maxDepth) maxDepth = sub.maxDepth;
    if (sub.containsOr) containsOr = true;
    for (const f of sub.fields) fields.add(f);
  }
  return { leafCount, maxDepth, containsOr, fields };
}

function toCanonicalTree(
  root: CanonicalFilterNode,
  rejectCode:
    | "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped"
    | "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped"
): CanonicalFilterTree {
  const stats = measureTree(root, 1);
  if (stats.maxDepth > MAX_SCOPED_FILTER_TREE_DEPTH) {
    throw new FilterRejectError(rejectCode, "tree_depth_exceeded");
  }
  if (stats.leafCount > MAX_SCOPED_FILTER_TREE_LEAVES) {
    throw new FilterRejectError(rejectCode, "leaf_count_exceeded");
  }
  return {
    __lucyCanonicalFilterTree: true,
    root,
    containsOr: stats.containsOr,
    leafCount: stats.leafCount,
    maxDepth: stats.maxDepth,
    fields: [...stats.fields]
  };
}

// ── Structured filter tree/leaf validator ─────────────────────────────────────

function parseStructuredNode(
  item: unknown,
  depth: number,
  options: ScopedFilterGuardOptions
): { node: CanonicalFilterNode; usedTree: boolean } {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "invalid_filter_item");
  }
  const rec = item as Record<string, unknown>;
  const keys = Object.keys(rec);

  // Priority #2: unconditional forbidden filter keys (`not`, `expr`, `sql`)
  if (keys.some((k) => UNCONDITIONAL_FORBIDDEN_FILTER_KEYS.has(k))) {
    throw new FilterRejectError("row_policy_query_shape_forbidden", "forbidden_filter_key");
  }

  const hasAnd = Object.prototype.hasOwnProperty.call(rec, "and");
  const hasOr = Object.prototype.hasOwnProperty.call(rec, "or");

  if (hasAnd || hasOr) {
    if (!options.flags.filterTreeEnabled) {
      throw new FilterRejectError("row_policy_query_shape_forbidden", "filter_tree_disabled");
    }
    if (hasAnd && hasOr) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "mixed_and_or");
    }
    if (keys.length !== 1) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "extra_keys_on_group");
    }
    if (depth >= MAX_SCOPED_FILTER_TREE_DEPTH) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "tree_depth_exceeded");
    }
    const groupOp: "and" | "or" = hasOr ? "or" : "and";
    if (groupOp === "or" && !options.flags.phase0AProven) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "or_requires_phase0a");
    }
    const rawChildren = rec[groupOp];
    if (!Array.isArray(rawChildren) || rawChildren.length === 0) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "empty_group");
    }
    const children: CanonicalFilterNode[] = [];
    for (const child of rawChildren) {
      const parsed = parseStructuredNode(child, depth + 1, options);
      children.push(parsed.node);
    }
    const group: CanonicalFilterGroup = { kind: "group", op: groupOp, children };
    return { node: group, usedTree: true };
  }

  // Leaf object: { field, op?, value?, values? }
  if (typeof rec.field !== "string" || rec.field.trim().length === 0) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "missing_field");
  }
  const op = normalizeCanonicalFilterOp(rec.op);
  if (!op) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "unsupported_op");
  }

  // Priority #5: literal lexical pre-check before binding/structure checks
  if (op === "is_null" || op === "is_not_null") {
    if (rec.value !== undefined || rec.values !== undefined) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "null_op_forbids_value");
    }
    const bound = resolveVisibleField(
      rec.field,
      options,
      "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped"
    );
    return { node: { kind: "leaf", field: bound.qualified, op }, usedTree: false };
  }

  if (op === "in" || op === "not_in") {
    const rawValues = Array.isArray(rec.values)
      ? rec.values
      : Array.isArray(rec.value)
        ? rec.value
        : undefined;
    if (!rawValues || rawValues.length === 0 || rawValues.length > MAX_SCOPED_FILTER_IN_ITEMS) {
      throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "invalid_in_values");
    }
    const values: CanonicalLiteralValue[] = [];
    for (const v of rawValues) {
      const safe = assertSafeLiteralInput(v, op, {
        dialect: options.dialect,
        phase0BProven: options.flags.phase0BProven
      });
      if (!safe.ok) {
        throw new FilterRejectError(
          "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped",
          safe.reason ?? "unsafe_literal"
        );
      }
      values.push(v as CanonicalLiteralValue);
    }
    const bound = resolveVisibleField(
      rec.field,
      options,
      "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped"
    );
    return { node: { kind: "leaf", field: bound.qualified, op, values }, usedTree: false };
  }

  const hasVal = Object.prototype.hasOwnProperty.call(rec, "value");
  const hasVals = Object.prototype.hasOwnProperty.call(rec, "values");
  if (!hasVal && !hasVals) {
    throw new FilterRejectError("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped", "missing_value");
  }
  const rawVal = hasVal ? rec.value : Array.isArray(rec.values) ? rec.values[0] : undefined;
  const safe = assertSafeLiteralInput(rawVal, op, {
    dialect: options.dialect,
    phase0BProven: options.flags.phase0BProven
  });
  if (!safe.ok) {
    throw new FilterRejectError(
      "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped",
      safe.reason ?? "unsafe_literal"
    );
  }
  const bound = resolveVisibleField(
    rec.field,
    options,
    "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped"
  );
  return {
    node: { kind: "leaf", field: bound.qualified, op, value: rawVal as CanonicalLiteralValue },
    usedTree: false
  };
}

/**
 * Validate and normalize `args.filters` on a FinalRows-scoped query into
 * an array of `CanonicalFilterTree` objects.
 *
 * Enforces Spec v1.1 §3.5.3 Priorities #2, #4, #5, #6, #7 strictly.
 */
export function validateAndNormalizeScopedFilters(
  rawFilters: unknown,
  options: ScopedFilterGuardOptions
): ScopedFiltersGuardResult {
  if (rawFilters === undefined || rawFilters === null) {
    return {
      ok: true,
      trees: [],
      referencedSources: [],
      referencedColumns: [],
      usedFilterTree: false,
      usedFilterString: false
    };
  }

  const items = Array.isArray(rawFilters) ? rawFilters : [rawFilters];
  const trees: CanonicalFilterTree[] = [];
  const referencedSources = new Set<string>();
  const referencedColumns = new Set<string>();
  let totalLeaves = 0;
  let usedFilterTree = false;
  let usedFilterString = false;

  try {
    // Pass 1: Priority #2 check across all items (unconditional forbidden keys)
    for (const item of items) {
      if (item && typeof item === "object" && !Array.isArray(item) && !isCanonicalFilterTree(item)) {
        const rec = item as Record<string, unknown>;
        if (Object.keys(rec).some((k) => UNCONDITIONAL_FORBIDDEN_FILTER_KEYS.has(k))) {
          throw new FilterRejectError("row_policy_query_shape_forbidden", "forbidden_filter_key");
        }
      }
    }

    // Pass 2: Priority #4 check across all items (string filter switch off)
    if (!options.flags.filterStringEnabled) {
      for (const item of items) {
        if (typeof item === "string") {
          throw new FilterRejectError(
            "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped",
            "filter_string_disabled"
          );
        }
      }
    }

    // Pass 3: Parse & normalize each item (Priorities #5, #6, #7)
    for (const item of items) {
      if (isCanonicalFilterTree(item)) {
        trees.push(item);
        totalLeaves += item.leafCount;
        for (const f of item.fields) {
          referencedColumns.add(f);
          const dot = f.indexOf(".");
          if (dot > 0) referencedSources.add(f.slice(0, dot));
        }
        continue;
      }

      if (typeof item === "string") {
        usedFilterString = true;
        const tokens = tokenizeFilterString(item, options);
        const parser = new StringFilterParser(tokens, options);
        const root = parser.parse();
        const tree = toCanonicalTree(
          root,
          "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped"
        );
        totalLeaves += tree.leafCount;
        if (totalLeaves > MAX_SCOPED_FILTER_TREE_LEAVES) {
          throw new FilterRejectError(
            "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped",
            "total_leaf_count_exceeded"
          );
        }
        trees.push(tree);
        for (const f of tree.fields) {
          referencedColumns.add(f);
          const dot = f.indexOf(".");
          if (dot > 0) referencedSources.add(f.slice(0, dot));
        }
        continue;
      }

      const parsed = parseStructuredNode(item, 1, options);
      if (parsed.usedTree) usedFilterTree = true;
      const tree = toCanonicalTree(
        parsed.node,
        "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped"
      );
      totalLeaves += tree.leafCount;
      if (totalLeaves > MAX_SCOPED_FILTER_TREE_LEAVES) {
        throw new FilterRejectError(
          "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped",
          "total_leaf_count_exceeded"
        );
      }
      trees.push(tree);
      for (const f of tree.fields) {
        referencedColumns.add(f);
        const dot = f.indexOf(".");
        if (dot > 0) referencedSources.add(f.slice(0, dot));
      }
    }

    return {
      ok: true,
      trees,
      referencedSources: [...referencedSources],
      referencedColumns: [...referencedColumns],
      usedFilterTree,
      usedFilterString
    };
  } catch (err) {
    if (err instanceof FilterRejectError) {
      return {
        ok: false,
        code: err.code,
        internalReason: err.internalReason
      };
    }
    return {
      ok: false,
      code: "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped",
      internalReason: "filter_parse_error"
    };
  }
}
