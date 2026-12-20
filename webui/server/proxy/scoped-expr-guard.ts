/**
 * REQ-0137: Whitelist Lexer + Recursive-Descent AST Guard + Visible-Column Binder
 * for `measures[].expr` on FinalRows-scoped queries.
 *
 * Zero third-party dependencies. Never uses regex blacklists.
 * Enforces Spec v1.1 §3.2 and §3.5.3 Priority #9 (unsafe) > Priority #10 (dialect unsupported).
 */

import { createRequire } from "node:module";
import {
  assertSafeLiteralInput,
  findVisibleColumnName,
  isSafeNumericToken,
  lookupVisibleColumnSet,
  sqlLiteralForDialect,
  type NormalizedSqlDialect,
  type SqlDialect
} from "./scoped-sql-literal.js";

export type DialectSupportStatus = "supported" | "unsupported" | "unproven";

export interface DialectFunctionSpec {
  group: "A" | "B";
  category: "aggregate" | "scalar" | "conditional" | "date";
  minArgs: number;
  maxArgs: number;
  allowStar?: boolean;
  allowDistinctSingleColumn?: boolean;
  dialects: Record<SqlDialect, DialectSupportStatus>;
}

export interface DialectCastTypeSpec {
  group: "A" | "B";
  supportsParams: "none" | "precision_scale" | "length";
  dialects: Record<SqlDialect, DialectSupportStatus>;
}

export interface DialectMatrix {
  version: string;
  spec: string;
  dialects: SqlDialect[];
  functions: Record<string, DialectFunctionSpec>;
  castTypes: Record<string, DialectCastTypeSpec>;
}

const require = createRequire(import.meta.url);
export const DIALECT_MATRIX: DialectMatrix = require("./__fixtures__/dialect-matrix.json") as DialectMatrix;

export const MAX_SCOPED_MEASURE_EXPR_LENGTH = 512;
export const MAX_SCOPED_MEASURE_EXPR_TOKENS = 128;
export const MAX_SCOPED_MEASURE_EXPR_PARENS = 16;
export const MAX_SCOPED_MEASURE_EXPR_AST_DEPTH = 8;
export const MAX_SCOPED_MEASURE_EXPRS_PER_QUERY = 10;
export const MAX_SCOPED_EXPR_IN_ITEMS = 32;

export const EXPR_BLACKLIST_KEYWORDS: ReadonlySet<string> = new Set([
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
  "PARTITION",
  "WINDOW",
  "INTO",
  "EXEC",
  "CALL",
  "SET",
  "DROP",
  "ALTER",
  "DELETE",
  "UPDATE",
  "INSERT",
  "LATERAL",
  "EXPLODE",
  "FILTER",
  "WITHIN",
  "ROLLUP",
  "CUBE",
  "GROUPING",
  "SETS",
  "TABLESAMPLE",
  "UNNEST",
  "QUALIFY",
  "ESCAPE",
  "ILIKE",
  "TRY_CAST",
  "PIVOT",
  "ARRAY_AGG",
  "STRUCT",
  "VARIANT",
  "GROUP_CONCAT",
  "STRING_AGG",
  "LISTAGG",
  "COLLECT_LIST",
  "COLLECT_SET",
  "EXISTS"
]);

const RESERVED_EXPR_KEYWORDS = new Set([
  "AND",
  "OR",
  "NOT",
  "IN",
  "IS",
  "NULL",
  "TRUE",
  "FALSE",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "CAST",
  "AS",
  "DISTINCT",
  "LIKE"
]);

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

type TokenKind =
  | "IDENT"
  | "NUMBER"
  | "STRING"
  | "OP"
  | "LPAREN"
  | "RPAREN"
  | "COMMA"
  | "DOT"
  | "STAR"
  | "EOF";

interface Token {
  kind: TokenKind;
  value: string;
  upper: string;
}

class ExprRejectError extends Error {
  readonly code:
    | "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped"
    | "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect";
  readonly internalReason: string;

  constructor(
    code:
      | "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped"
      | "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect",
    internalReason: string
  ) {
    super(internalReason);
    this.code = code;
    this.internalReason = internalReason;
  }
}

function rejectUnsafe(reason: string): never {
  throw new ExprRejectError("invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped", reason);
}

function tokenizeExpr(input: string): Token[] {
  if (typeof input !== "string" || input.trim().length === 0) {
    rejectUnsafe("empty_expr");
  }
  if (input.length > MAX_SCOPED_MEASURE_EXPR_LENGTH) {
    rejectUnsafe("expr_length_exceeded");
  }
  if (CONTROL_CHAR_RE.test(input)) {
    rejectUnsafe("control_char_forbidden");
  }

  const tokens: Token[] = [];
  let i = 0;
  let parenDepth = 0;
  let maxParenDepth = 0;

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === " " || ch === "\t") {
      i += 1;
      continue;
    }

    // Comments & forbidden delimiters
    if (ch === "-" && input[i + 1] === "-") rejectUnsafe("sql_comment_forbidden");
    if (ch === "/" && input[i + 1] === "*") rejectUnsafe("sql_comment_forbidden");
    if (ch === "*" && input[i + 1] === "/") rejectUnsafe("sql_comment_forbidden");
    if (ch === "#" || ch === ";") rejectUnsafe("forbidden_delimiter");
    if (ch === ":" && input[i + 1] === ":") rejectUnsafe("pg_cast_forbidden");
    if (ch === "`" || ch === '"' || ch === "\\" || ch === "$" || ch === "?" || ch === "@") {
      rejectUnsafe("forbidden_character");
    }

    if (ch === "(") {
      parenDepth += 1;
      if (parenDepth > maxParenDepth) maxParenDepth = parenDepth;
      if (maxParenDepth > MAX_SCOPED_MEASURE_EXPR_PARENS) rejectUnsafe("paren_depth_exceeded");
      tokens.push({ kind: "LPAREN", value: "(", upper: "(" });
      i += 1;
    } else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth < 0) rejectUnsafe("unbalanced_parens");
      tokens.push({ kind: "RPAREN", value: ")", upper: ")" });
      i += 1;
    } else if (ch === ",") {
      tokens.push({ kind: "COMMA", value: ",", upper: "," });
      i += 1;
    } else if (ch === ".") {
      tokens.push({ kind: "DOT", value: ".", upper: "." });
      i += 1;
    } else if (ch === "*") {
      tokens.push({ kind: "STAR", value: "*", upper: "*" });
      i += 1;
    } else if (ch === "+" || ch === "-" || ch === "/") {
      tokens.push({ kind: "OP", value: ch, upper: ch });
      i += 1;
    } else if (ch === "=" || ch === "!" || ch === "<" || ch === ">") {
      const next = input[i + 1] ?? "";
      if (ch === "!" && next === "=") {
        tokens.push({ kind: "OP", value: "!=", upper: "!=" });
        i += 2;
      } else if (ch === "<" && next === ">") {
        tokens.push({ kind: "OP", value: "!=", upper: "!=" });
        i += 2;
      } else if ((ch === "<" || ch === ">") && next === "=") {
        tokens.push({ kind: "OP", value: `${ch}=`, upper: `${ch}=` });
        i += 2;
      } else if (ch === "=" || ch === "<" || ch === ">") {
        tokens.push({ kind: "OP", value: ch, upper: ch });
        i += 1;
      } else {
        rejectUnsafe("invalid_operator");
      }
    } else if (ch === "'") {
      i += 1;
      let str = "";
      let closed = false;
      while (i < input.length) {
        const c = input[i]!;
        if (c === "\\") rejectUnsafe("backslash_forbidden_in_string");
        if (c === "'") {
          if (input[i + 1] === "'") {
            str += "'";
            i += 2;
            continue;
          }
          closed = true;
          i += 1;
          break;
        }
        str += c;
        i += 1;
      }
      if (!closed) rejectUnsafe("unclosed_string_literal");
      tokens.push({ kind: "STRING", value: str, upper: str });
    } else if (ch >= "0" && ch <= "9") {
      const start = i;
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
        if (i === expStart) rejectUnsafe("invalid_numeric_literal");
      }
      const raw = input.slice(start, i);
      if (!isSafeNumericToken(raw)) rejectUnsafe("numeric_literal_exceeds_bounds");
      tokens.push({ kind: "NUMBER", value: raw, upper: raw });
    } else if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < input.length && /[A-Za-z0-9_]/.test(input[i]!)) i += 1;
      const raw = input.slice(start, i);
      const upper = raw.toUpperCase();
      if (EXPR_BLACKLIST_KEYWORDS.has(upper)) {
        rejectUnsafe(`blacklist_keyword:${upper}`);
      }
      tokens.push({ kind: "IDENT", value: raw, upper });
    } else {
      rejectUnsafe("unexpected_character");
    }

    if (tokens.length > MAX_SCOPED_MEASURE_EXPR_TOKENS) {
      rejectUnsafe("token_limit_exceeded");
    }
  }

  if (parenDepth !== 0) rejectUnsafe("unbalanced_parens");
  tokens.push({ kind: "EOF", value: "", upper: "" });
  return tokens;
}

type ExprAst =
  | { kind: "number"; raw: string }
  | { kind: "string"; value: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "null" }
  | { kind: "column"; source?: string; column: string }
  | { kind: "unary"; op: "-" | "NOT"; operand: ExprAst }
  | { kind: "binary"; op: string; left: ExprAst; right: ExprAst }
  | { kind: "is_null"; operand: ExprAst; negated: boolean }
  | { kind: "in_list"; operand: ExprAst; negated: boolean; items: ExprAst[] }
  | { kind: "paren"; inner: ExprAst }
  | { kind: "case"; branches: Array<{ when: ExprAst; then: ExprAst }>; elseExpr?: ExprAst }
  | { kind: "cast"; inner: ExprAst; typeName: string; params: number[] }
  | { kind: "call"; name: string; distinct: boolean; star: boolean; args: ExprAst[] };

class ExprParser {
  private readonly tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    return this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1]!;
  }

  private next(): Token {
    const t = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos += 1;
    return t;
  }

  private matchKeyword(kw: string): boolean {
    const t = this.peek();
    if (t.kind === "IDENT" && t.upper === kw) {
      this.next();
      return true;
    }
    return false;
  }

  private expectKind(kind: TokenKind, reason: string): Token {
    const t = this.peek();
    if (t.kind !== kind) rejectUnsafe(reason);
    return this.next();
  }

  private expectKeyword(kw: string, reason: string): Token {
    const t = this.peek();
    if (t.kind !== "IDENT" || t.upper !== kw) rejectUnsafe(reason);
    return this.next();
  }

  parseRoot(): ExprAst {
    const node = this.parseAdditive(1);
    if (this.peek().kind !== "EOF") {
      rejectUnsafe("unexpected_trailing_tokens");
    }
    return node;
  }

  private checkDepth(depth: number): void {
    if (depth > MAX_SCOPED_MEASURE_EXPR_AST_DEPTH) {
      rejectUnsafe("ast_depth_exceeded");
    }
  }

  private parseCondition(depth: number): ExprAst {
    this.checkDepth(depth);
    let left = this.parseAnd(depth);
    while (this.matchKeyword("OR")) {
      const right = this.parseAnd(depth + 1);
      left = { kind: "binary", op: "OR", left, right };
    }
    return left;
  }

  private parseAnd(depth: number): ExprAst {
    this.checkDepth(depth);
    let left = this.parseNot(depth);
    while (this.matchKeyword("AND")) {
      const right = this.parseNot(depth + 1);
      left = { kind: "binary", op: "AND", left, right };
    }
    return left;
  }

  private parseNot(depth: number): ExprAst {
    this.checkDepth(depth);
    if (this.matchKeyword("NOT")) {
      const operand = this.parseNot(depth + 1);
      return { kind: "unary", op: "NOT", operand };
    }
    return this.parseComparison(depth);
  }

  private parseComparison(depth: number): ExprAst {
    this.checkDepth(depth);
    const left = this.parseAdditive(depth);

    if (this.matchKeyword("IS")) {
      const negated = this.matchKeyword("NOT");
      this.expectKeyword("NULL", "expected_null_after_is");
      return { kind: "is_null", operand: left, negated };
    }

    let negated = false;
    if (this.peek().kind === "IDENT" && this.peek().upper === "NOT") {
      const next = this.peek(1);
      if (next.kind === "IDENT" && (next.upper === "IN" || next.upper === "LIKE")) {
        this.next();
        negated = true;
      }
    }

    if (this.matchKeyword("IN")) {
      this.expectKind("LPAREN", "expected_lparen_after_in");
      const items: ExprAst[] = [];
      if (this.peek().kind === "RPAREN") rejectUnsafe("empty_in_list");
      while (true) {
        items.push(this.parseLiteralOrUnaryNumber(depth + 1));
        if (items.length > MAX_SCOPED_EXPR_IN_ITEMS) rejectUnsafe("in_list_too_large");
        if (this.peek().kind === "COMMA") {
          this.next();
          continue;
        }
        break;
      }
      this.expectKind("RPAREN", "expected_rparen_after_in");
      return { kind: "in_list", operand: left, negated, items };
    }

    if (this.matchKeyword("LIKE")) {
      const right = this.parsePrimary(depth + 1);
      if (right.kind !== "string") rejectUnsafe("like_requires_string_literal");
      return { kind: "binary", op: negated ? "NOT LIKE" : "LIKE", left, right };
    }

    const tok = this.peek();
    if (
      tok.kind === "OP" &&
      (tok.value === "=" ||
        tok.value === "!=" ||
        tok.value === "<" ||
        tok.value === "<=" ||
        tok.value === ">" ||
        tok.value === ">=")
    ) {
      this.next();
      const right = this.parseAdditive(depth + 1);
      return { kind: "binary", op: tok.value, left, right };
    }

    return left;
  }

  private parseLiteralOrUnaryNumber(depth: number): ExprAst {
    this.checkDepth(depth);
    const tok = this.peek();
    if (tok.kind === "OP" && tok.value === "-") {
      this.next();
      const num = this.expectKind("NUMBER", "expected_number_in_in_list");
      return { kind: "unary", op: "-", operand: { kind: "number", raw: num.value } };
    }
    if (tok.kind === "NUMBER") {
      this.next();
      return { kind: "number", raw: tok.value };
    }
    if (tok.kind === "STRING") {
      this.next();
      return { kind: "string", value: tok.value };
    }
    if (tok.kind === "IDENT" && (tok.upper === "TRUE" || tok.upper === "FALSE")) {
      this.next();
      return { kind: "boolean", value: tok.upper === "TRUE" };
    }
    rejectUnsafe("in_list_requires_scalar_literal");
  }

  private parseAdditive(depth: number): ExprAst {
    this.checkDepth(depth);
    let left = this.parseMultiplicative(depth);
    while (this.peek().kind === "OP" && (this.peek().value === "+" || this.peek().value === "-")) {
      const op = this.next().value;
      const right = this.parseMultiplicative(depth + 1);
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  private parseMultiplicative(depth: number): ExprAst {
    this.checkDepth(depth);
    let left = this.parseUnary(depth);
    while (
      this.peek().kind === "STAR" ||
      (this.peek().kind === "OP" && this.peek().value === "/")
    ) {
      const op = this.next().value;
      const right = this.parseUnary(depth + 1);
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  private parseUnary(depth: number): ExprAst {
    this.checkDepth(depth);
    if (this.peek().kind === "OP" && this.peek().value === "-") {
      this.next();
      return { kind: "unary", op: "-", operand: this.parseUnary(depth + 1) };
    }
    return this.parsePrimary(depth);
  }

  private parsePrimary(depth: number): ExprAst {
    this.checkDepth(depth);
    const tok = this.peek();

    if (tok.kind === "NUMBER") {
      this.next();
      return { kind: "number", raw: tok.value };
    }
    if (tok.kind === "STRING") {
      this.next();
      return { kind: "string", value: tok.value };
    }
    if (tok.kind === "LPAREN") {
      this.next();
      const inner = this.parseCondition(depth + 1);
      this.expectKind("RPAREN", "expected_rparen");
      return { kind: "paren", inner };
    }

    if (tok.kind === "IDENT") {
      if (tok.upper === "NULL") {
        this.next();
        return { kind: "null" };
      }
      if (tok.upper === "TRUE" || tok.upper === "FALSE") {
        this.next();
        return { kind: "boolean", value: tok.upper === "TRUE" };
      }
      if (tok.upper === "CASE") {
        return this.parseCase(depth + 1);
      }
      if (tok.upper === "CAST") {
        return this.parseCast(depth + 1);
      }
      if (RESERVED_EXPR_KEYWORDS.has(tok.upper)) {
        rejectUnsafe(`unexpected_keyword:${tok.upper}`);
      }

      // Function call: IDENT '(' ... ')'
      if (this.peek(1).kind === "LPAREN") {
        return this.parseCall(depth + 1);
      }

      // Column reference: `col` or `source.col`
      const first = this.next();
      if (this.peek().kind === "DOT") {
        this.next();
        const second = this.expectKind("IDENT", "expected_column_after_dot");
        if (RESERVED_EXPR_KEYWORDS.has(second.upper)) {
          rejectUnsafe("reserved_keyword_as_column");
        }
        if (this.peek().kind === "DOT") {
          rejectUnsafe("three_part_identifier_forbidden");
        }
        return { kind: "column", source: first.value, column: second.value };
      }
      return { kind: "column", column: first.value };
    }

    rejectUnsafe("unexpected_token");
  }

  private parseCase(depth: number): ExprAst {
    this.checkDepth(depth);
    this.expectKeyword("CASE", "expected_case");
    const branches: Array<{ when: ExprAst; then: ExprAst }> = [];
    if (!(this.peek().kind === "IDENT" && this.peek().upper === "WHEN")) {
      rejectUnsafe("simple_case_not_allowed_use_searched_case");
    }
    while (this.matchKeyword("WHEN")) {
      const when = this.parseCondition(depth + 1);
      this.expectKeyword("THEN", "expected_then");
      const then = this.parseAdditive(depth + 1);
      branches.push({ when, then });
    }
    if (branches.length === 0) rejectUnsafe("case_missing_when");
    let elseExpr: ExprAst | undefined;
    if (this.matchKeyword("ELSE")) {
      elseExpr = this.parseAdditive(depth + 1);
    }
    this.expectKeyword("END", "expected_end");
    return { kind: "case", branches, elseExpr };
  }

  private parseCast(depth: number): ExprAst {
    this.checkDepth(depth);
    this.expectKeyword("CAST", "expected_cast");
    this.expectKind("LPAREN", "expected_lparen_after_cast");
    const inner = this.parseAdditive(depth + 1);
    this.expectKeyword("AS", "expected_as_in_cast");
    const typeTok = this.expectKind("IDENT", "expected_type_in_cast");
    const typeName = typeTok.upper;
    const params: number[] = [];
    if (this.peek().kind === "LPAREN") {
      this.next();
      while (true) {
        const numTok = this.expectKind("NUMBER", "expected_integer_type_param");
        if (!/^\d+$/.test(numTok.value)) rejectUnsafe("cast_param_must_be_integer");
        params.push(Number(numTok.value));
        if (this.peek().kind === "COMMA") {
          this.next();
          continue;
        }
        break;
      }
      this.expectKind("RPAREN", "expected_rparen_after_cast_params");
    }
    this.expectKind("RPAREN", "expected_rparen_after_cast");
    return { kind: "cast", inner, typeName, params };
  }

  private parseCall(depth: number): ExprAst {
    this.checkDepth(depth);
    const fnTok = this.next();
    const name = fnTok.upper;
    this.expectKind("LPAREN", "expected_lparen_after_fn");
    if (this.peek().kind === "RPAREN") {
      rejectUnsafe(`zero_arg_function_forbidden:${name}`);
    }
    if (this.peek().kind === "STAR") {
      this.next();
      this.expectKind("RPAREN", "expected_rparen_after_star");
      return { kind: "call", name, distinct: false, star: true, args: [] };
    }
    const distinct = this.matchKeyword("DISTINCT");
    const args: ExprAst[] = [];
    while (true) {
      if (name === "IF" && args.length === 0) {
        args.push(this.parseCondition(depth + 1));
      } else {
        args.push(this.parseAdditive(depth + 1));
      }
      if (this.peek().kind === "COMMA") {
        this.next();
        continue;
      }
      break;
    }
    this.expectKind("RPAREN", "expected_rparen_after_args");
    return { kind: "call", name, distinct, star: false, args };
  }
}

export interface ScopedExprGuardOptions {
  dialect: NormalizedSqlDialect;
  visibleColumnsBySource: ReadonlyMap<string, ReadonlySet<string>>;
  defaultSource?: string;
  phase0BProven?: boolean;
}

export type ScopedExprGuardResult =
  | {
      ok: true;
      canonicalSql: string;
      referencedSources: string[];
      referencedColumns: string[];
    }
  | {
      ok: false;
      code:
        | "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped"
        | "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect";
      internalReason: string;
    };

/**
 * DATE_TRUNC canonical form (REQ-0137 §3.1.1 / §3.4.1): the unit must be the
 * first argument as a whitelisted string literal — `DATE_TRUNC('month', x)`.
 * The KTX sqlglot compiler transpiles this form; a column-first argument order
 * (e.g. `DATE_TRUNC(x, 'month')`) silently compiled to `DATE('month')` on
 * Doris/StarRocks during UAT (2026-12-20) and returned 0, so it is rejected
 * fail-closed at Priority #9 instead of being forwarded.
 */
const DATE_TRUNC_UNITS: ReadonlySet<string> = new Set([
  "year",
  "quarter",
  "month",
  "week",
  "day",
  "hour",
  "minute",
  "second"
]);

function extractIntegerLiteral(node: ExprAst): number | null {
  if (node.kind === "number" && /^\d+$/.test(node.raw)) {
    return Number(node.raw);
  }
  if (node.kind === "unary" && node.op === "-" && node.operand.kind === "number" && /^\d+$/.test(node.operand.raw)) {
    return -Number(node.operand.raw);
  }
  return null;
}

/**
 * Validate, bind visible columns, check dialect support, and emit canonical SQL
 * for a single `measures[].expr` on a FinalRows-scoped query.
 */
export function validateAndRewriteScopedMeasureExpr(
  expr: string,
  options: ScopedExprGuardOptions
): ScopedExprGuardResult {
  try {
    const tokens = tokenizeExpr(expr);
    const parser = new ExprParser(tokens);
    const ast = parser.parseRoot();

    const referencedSources = new Set<string>();
    const referencedColumns = new Set<string>();
    const dialectUnsupportedReasons: string[] = [];
    let hasAggregate = false;

    const resolveColumn = (source: string | undefined, column: string): string => {
      if (options.visibleColumnsBySource.size === 0) {
        rejectUnsafe("column_not_visible");
      }
      const targetSource =
        source ??
        options.defaultSource ??
        (options.visibleColumnsBySource.size === 1
          ? [...options.visibleColumnsBySource.keys()][0]
          : undefined);
      if (!targetSource) {
        rejectUnsafe("column_not_visible");
      }
      const visibleCols = lookupVisibleColumnSet(options.visibleColumnsBySource, targetSource);
      const canonicalColumn = findVisibleColumnName(visibleCols, column);
      if (!canonicalColumn) {
        // Hidden column and unknown column MUST produce identical rejection code & reason.
        rejectUnsafe("column_not_visible");
      }
      referencedSources.add(targetSource);
      const qualified = `${targetSource}.${canonicalColumn}`;
      referencedColumns.add(qualified);
      return qualified;
    };

    const emit = (node: ExprAst, inAggregate: boolean, isConditionContext: boolean): string => {
      switch (node.kind) {
        case "number":
          return node.raw;
        case "string": {
          const safe = assertSafeLiteralInput(node.value, "=", {
            dialect: options.dialect,
            phase0BProven: options.phase0BProven
          });
          if (!safe.ok) rejectUnsafe(`unsafe_string_literal:${safe.reason ?? "invalid"}`);
          return sqlLiteralForDialect(node.value, options.dialect, {
            isForcedFilter: false,
            phase0BProven: options.phase0BProven
          });
        }
        case "boolean":
          return node.value ? "TRUE" : "FALSE";
        case "null":
          return "NULL";
        case "column":
          return resolveColumn(node.source, node.column);
        case "paren":
          return `(${emit(node.inner, inAggregate, isConditionContext)})`;
        case "unary": {
          if (node.op === "NOT") {
            if (!isConditionContext) rejectUnsafe("not_outside_condition");
            return `NOT (${emit(node.operand, inAggregate, true)})`;
          }
          return `-${emit(node.operand, inAggregate, false)}`;
        }
        case "is_null": {
          if (!isConditionContext) rejectUnsafe("is_null_outside_condition");
          return `${emit(node.operand, inAggregate, false)} ${node.negated ? "IS NOT NULL" : "IS NULL"}`;
        }
        case "in_list": {
          if (!isConditionContext) rejectUnsafe("in_outside_condition");
          const lhs = emit(node.operand, inAggregate, false);
          const rhs = node.items.map((item) => emit(item, inAggregate, false)).join(", ");
          return node.negated ? `NOT (${lhs} IN (${rhs}))` : `${lhs} IN (${rhs})`;
        }
        case "binary": {
          const isBoolOp =
            node.op === "AND" ||
            node.op === "OR" ||
            node.op === "=" ||
            node.op === "!=" ||
            node.op === "<" ||
            node.op === "<=" ||
            node.op === ">" ||
            node.op === ">=" ||
            node.op === "LIKE" ||
            node.op === "NOT LIKE";
          if (isBoolOp && !isConditionContext) {
            rejectUnsafe("boolean_op_outside_condition");
          }
          const childCond = node.op === "AND" || node.op === "OR";
          const lhs = emit(node.left, inAggregate, childCond);
          const rhs = emit(node.right, inAggregate, childCond);
          return `${lhs} ${node.op} ${rhs}`;
        }
        case "case": {
          const parts: string[] = ["CASE"];
          for (const branch of node.branches) {
            parts.push(
              `WHEN ${emit(branch.when, inAggregate, true)} THEN ${emit(branch.then, inAggregate, false)}`
            );
          }
          if (node.elseExpr) {
            parts.push(`ELSE ${emit(node.elseExpr, inAggregate, false)}`);
          }
          parts.push("END");
          return parts.join(" ");
        }
        case "cast": {
          if (node.inner.kind === "string") {
            rejectUnsafe("cast_wrapping_string_literal_forbidden");
          }
          const typeSpec = DIALECT_MATRIX.castTypes[node.typeName];
          if (!typeSpec) {
            rejectUnsafe(`unknown_cast_type:${node.typeName}`);
          }
          if (typeSpec.supportsParams === "none" && node.params.length > 0) {
            rejectUnsafe(`cast_type_forbids_params:${node.typeName}`);
          }
          if (typeSpec.supportsParams === "precision_scale") {
            if (node.params.length > 2) rejectUnsafe("decimal_too_many_params");
            if (node.params.length >= 1) {
              const p = node.params[0]!;
              if (p < 1 || p > 38) rejectUnsafe("decimal_precision_out_of_range");
              if (node.params.length === 2) {
                const s = node.params[1]!;
                if (s < 0 || s > p) rejectUnsafe("decimal_scale_out_of_range");
              }
            }
          }
          if (typeSpec.supportsParams === "length") {
            if (node.params.length > 1) rejectUnsafe("char_length_too_many_params");
            if (node.params.length === 1) {
              const n = node.params[0]!;
              if (n < 1 || n > 255) rejectUnsafe("char_length_out_of_range");
            }
          }
          if (
            options.dialect === "unknown" ||
            typeSpec.dialects[options.dialect] !== "supported"
          ) {
            dialectUnsupportedReasons.push(`cast_type:${node.typeName}:${options.dialect}`);
          }
          const innerSql = emit(node.inner, inAggregate, false);
          const paramSuffix = node.params.length > 0 ? `(${node.params.join(", ")})` : "";
          return `CAST(${innerSql} AS ${node.typeName}${paramSuffix})`;
        }
        case "call": {
          const fnSpec = DIALECT_MATRIX.functions[node.name];
          if (!fnSpec) {
            rejectUnsafe(`unknown_function:${node.name}`);
          }
          const isAgg = fnSpec.category === "aggregate";
          if (isAgg) {
            if (inAggregate) rejectUnsafe(`nested_aggregate_forbidden:${node.name}`);
            hasAggregate = true;
          }
          if (node.star) {
            if (!fnSpec.allowStar) rejectUnsafe(`star_forbidden:${node.name}`);
          } else {
            if (node.args.length < fnSpec.minArgs || node.args.length > fnSpec.maxArgs) {
              rejectUnsafe(`invalid_arg_count:${node.name}`);
            }
          }
          if (node.distinct) {
            if (!fnSpec.allowDistinctSingleColumn) {
              rejectUnsafe(`distinct_forbidden:${node.name}`);
            }
            if (node.args.length !== 1 || node.args[0]!.kind !== "column") {
              rejectUnsafe("count_distinct_requires_single_column");
            }
          }
          if (node.name === "ROUND" && node.args.length === 2) {
            const digits = extractIntegerLiteral(node.args[1]!);
            if (digits === null || digits < -6 || digits > 6) {
              rejectUnsafe("round_scale_out_of_range");
            }
          }
          if (node.name === "DATE_TRUNC") {
            const unitArg = node.args[0];
            const unit = unitArg && unitArg.kind === "string" ? unitArg.value.trim().toLowerCase() : "";
            if (!DATE_TRUNC_UNITS.has(unit)) {
              rejectUnsafe("date_trunc_requires_literal_unit_first");
            }
          }
          if (
            options.dialect === "unknown" ||
            fnSpec.dialects[options.dialect] !== "supported"
          ) {
            dialectUnsupportedReasons.push(`function:${node.name}:${options.dialect}`);
          }
          if (node.star) {
            return `${node.name}(*)`;
          }
          const childInAgg = inAggregate || isAgg;
          const emittedArgs = node.args.map((arg, idx) => {
            const condArg = node.name === "IF" && idx === 0;
            return emit(arg, childInAgg, condArg);
          });
          const distinctPrefix = node.distinct ? "DISTINCT " : "";
          return `${node.name}(${distinctPrefix}${emittedArgs.join(", ")})`;
        }
      }
    };

    const canonicalSql = emit(ast, false, false);

    // Priority #9: top-level expression MUST contain an aggregate function.
    if (!hasAggregate) {
      rejectUnsafe("top_level_aggregate_required");
    }

    // Priority #10: only after all Priority #9 structural/binding checks pass.
    if (dialectUnsupportedReasons.length > 0) {
      return {
        ok: false,
        code: "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect",
        internalReason: dialectUnsupportedReasons[0]!
      };
    }

    return {
      ok: true,
      canonicalSql,
      referencedSources: [...referencedSources],
      referencedColumns: [...referencedColumns]
    };
  } catch (err) {
    if (err instanceof ExprRejectError) {
      return {
        ok: false,
        code: err.code,
        internalReason: err.internalReason
      };
    }
    return {
      ok: false,
      code: "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped",
      internalReason: "expr_parse_error"
    };
  }
}

export type ValidateScopedMeasuresResult =
  | {
      ok: true;
      normalizedMeasures: unknown[];
      referencedSources: string[];
      hasExprMeasures: boolean;
    }
  | {
      ok: false;
      code:
        | "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped"
        | "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect";
      internalReason: string;
    };

/**
 * Batch validator for `args.measures[]` on scoped queries when `LUCY_RLS_CONTROLLED_EXPR_ENABLED=true`.
 */
export function validateScopedMeasureExprs(
  measures: unknown[],
  options: ScopedExprGuardOptions
): ValidateScopedMeasuresResult {
  const normalizedMeasures: unknown[] = [];
  const referencedSources = new Set<string>();
  let exprCount = 0;

  for (const measure of measures) {
    if (
      measure &&
      typeof measure === "object" &&
      !Array.isArray(measure) &&
      Object.prototype.hasOwnProperty.call(measure, "expr") &&
      (measure as { expr?: unknown }).expr !== undefined &&
      (measure as { expr?: unknown }).expr !== null
    ) {
      exprCount += 1;
      if (exprCount > MAX_SCOPED_MEASURE_EXPRS_PER_QUERY) {
        return {
          ok: false,
          code: "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped",
          internalReason: "too_many_expr_measures"
        };
      }
      const rawExpr = (measure as { expr?: unknown }).expr;
      if (typeof rawExpr !== "string") {
        return {
          ok: false,
          code: "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped",
          internalReason: "expr_must_be_string"
        };
      }
      const checked = validateAndRewriteScopedMeasureExpr(rawExpr, options);
      if (!checked.ok) return checked;
      for (const src of checked.referencedSources) referencedSources.add(src);
      normalizedMeasures.push({
        ...(measure as Record<string, unknown>),
        expr: checked.canonicalSql
      });
    } else {
      normalizedMeasures.push(measure);
    }
  }

  return {
    ok: true,
    normalizedMeasures,
    referencedSources: [...referencedSources],
    hasExprMeasures: exprCount > 0
  };
}
