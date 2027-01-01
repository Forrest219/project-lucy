/**
 * REQ-0377 — independent restricted SQL lexer / parser / renderer / AST proof
 * for MySQL 8.4 and Doris 2.0.14.
 *
 * This module NEVER delegates proof to `webui/server/hive/ast-check.ts` and
 * NEVER rewrites SQL with regular expressions. The candidate SQL is parsed with
 * a restricted grammar; the final target SQL is rendered from the verified AST
 * plus the server-verified routing mapping, then independently re-parsed and
 * compared against the full `ExpectedCompilePlan`.
 */
import {
  containsBackslash,
  containsControlChars,
  isRestrictedIdentifier,
  renderSqlIntegerLiteral,
  renderSqlStringLiteral
} from "./literals.js";
import type { ExpectedCompilePlan } from "./planner.js";

export type RestrictedDialect = "doris" | "mysql";

// ─── Session mode matrix & literal round-trip ────────────────────────────────

export const MYSQL_SESSION_MODES = [
  "default",
  "ANSI_QUOTES",
  "NO_BACKSLASH_ESCAPES",
  "ANSI_QUOTES,NO_BACKSLASH_ESCAPES"
] as const;

export const MYSQL_SESSION_MODE_LIST: readonly string[] = [...MYSQL_SESSION_MODES];

/** Doris modes explicitly verified for this compiler. Never assumed from MySQL. */
export const DORIS_VERIFIED_SESSION_MODE = "doris_verified" as const;
export const DORIS_VERIFIED_SESSION_MODES = [DORIS_VERIFIED_SESSION_MODE] as const;

export interface SessionModeDescriptor {
  dialect: RestrictedDialect;
  /** Canonical registered mode string. */
  mode: string;
  ansiQuotes: boolean;
  noBackslashEscapes: boolean;
  doubledQuoteEscaping: true;
}

export type SessionModeResolution =
  | { ok: true; descriptor: SessionModeDescriptor }
  | { ok: false; reason: "compile_unsupported"; detail: string };

export function getSupportedSessionModes(dialect: RestrictedDialect): readonly string[] {
  return dialect === "mysql" ? MYSQL_SESSION_MODE_LIST : DORIS_VERIFIED_SESSION_MODES;
}

function normalizeMysqlSessionMode(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === "default") return "default";
  const tokens = trimmed
    .split(",")
    .map((token) => token.trim().toUpperCase())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return null;
  const unique = new Set(tokens);
  if (unique.size !== tokens.length) return null;
  for (const token of tokens) {
    if (token !== "ANSI_QUOTES" && token !== "NO_BACKSLASH_ESCAPES") return null;
  }
  if (unique.size === 1) {
    return unique.has("ANSI_QUOTES") ? "ANSI_QUOTES" : "NO_BACKSLASH_ESCAPES";
  }
  return "ANSI_QUOTES,NO_BACKSLASH_ESCAPES";
}

export function resolveSessionMode(
  dialect: RestrictedDialect,
  sessionMode: string
): SessionModeResolution {
  if (dialect !== "mysql" && dialect !== "doris") {
    return { ok: false, reason: "compile_unsupported", detail: "dialect_unsupported" };
  }
  if (typeof sessionMode !== "string") {
    return { ok: false, reason: "compile_unsupported", detail: "session_mode_required" };
  }
  if (dialect === "mysql") {
    const canonical = normalizeMysqlSessionMode(sessionMode);
    if (!canonical) {
      return { ok: false, reason: "compile_unsupported", detail: "unregistered_session_mode" };
    }
    const noBackslashEscapes = canonical.includes("NO_BACKSLASH_ESCAPES");
    return {
      ok: true,
      descriptor: {
        dialect,
        mode: canonical,
        ansiQuotes: canonical.includes("ANSI_QUOTES"),
        noBackslashEscapes,
        doubledQuoteEscaping: true
      }
    };
  }
  if (sessionMode.trim() !== DORIS_VERIFIED_SESSION_MODE) {
    return { ok: false, reason: "compile_unsupported", detail: "unregistered_session_mode" };
  }
  return {
    ok: true,
    descriptor: {
      dialect,
      mode: DORIS_VERIFIED_SESSION_MODE,
      ansiQuotes: false,
      noBackslashEscapes: true,
      doubledQuoteEscaping: true
    }
  };
}

export type SqlLiteralValue =
  | { kind: "string"; value: string }
  | { kind: "number"; value: number };

export function renderSqlLiteral(literal: SqlLiteralValue): string {
  if (literal.kind === "number") {
    const text = renderSqlIntegerLiteral(literal.value);
    if (text === null) throw new Error("invalid integer literal");
    return text;
  }
  if (containsBackslash(literal.value)) throw new Error("backslash not allowed in literal");
  return renderSqlStringLiteral(literal.value);
}

export type SqlStringLiteralEvaluation =
  | { ok: true; value: string; mode: string }
  | { ok: false; reason: "compile_unsupported"; detail: string };

/**
 * Pure evaluator for a single SQL string literal under a registered dialect
 * session mode. Conservative by design: backslashes, double-quote literals and
 * control characters are always rejected; only `'...'` with `''` doubling is
 * accepted.
 */
export function evaluateSqlStringLiteral(
  literalText: string,
  options: { dialect: RestrictedDialect; sessionMode: string }
): SqlStringLiteralEvaluation {
  const mode = resolveSessionMode(options.dialect, options.sessionMode);
  if (!mode.ok) return mode;
  if (containsBackslash(literalText)) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_backslash_unsupported" };
  }
  if (containsControlChars(literalText)) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_control_character" };
  }
  if (!literalText.startsWith("'")) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_not_single_quoted" };
  }
  let value = "";
  let index = 1;
  while (index < literalText.length) {
    const ch = literalText[index]!;
    if (ch === "'") {
      if (literalText[index + 1] === "'") {
        value += "'";
        index += 2;
        continue;
      }
      if (index !== literalText.length - 1) {
        return { ok: false, reason: "compile_unsupported", detail: "literal_trailing_characters" };
      }
      return { ok: true, value, mode: mode.descriptor.mode };
    }
    value += ch;
    index += 1;
  }
  return { ok: false, reason: "compile_unsupported", detail: "literal_unterminated" };
}

export type VerifyLiteralResult =
  | { ok: true; rendered: string; value: string; mode: string }
  | { ok: false; reason: "compile_unsupported"; detail: string };

/**
 * Verify that a string value can be rendered and round-tripped under the given
 * dialect session mode. When `sqlLiteral` is supplied it must evaluate back to
 * the exact same value.
 */
export function verifyLiteralForSessionMode(input: {
  dialect: RestrictedDialect;
  sessionMode: string;
  value: string;
  allowEmbeddedQuote?: boolean;
  sqlLiteral?: string;
}): VerifyLiteralResult {
  const mode = resolveSessionMode(input.dialect, input.sessionMode);
  if (!mode.ok) return mode;
  if (typeof input.value !== "string") {
    return { ok: false, reason: "compile_unsupported", detail: "literal_value_type_invalid" };
  }
  if (containsBackslash(input.value)) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_backslash_unsupported" };
  }
  if (containsControlChars(input.value)) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_control_character" };
  }
  if (input.value.includes("'") && input.allowEmbeddedQuote === false) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_embedded_quote_disallowed" };
  }
  const rendered = renderSqlStringLiteral(input.value);
  const evaluated = evaluateSqlStringLiteral(rendered, {
    dialect: input.dialect,
    sessionMode: input.sessionMode
  });
  if (!evaluated.ok) return evaluated;
  if (evaluated.value !== input.value) {
    return { ok: false, reason: "compile_unsupported", detail: "literal_roundtrip_mismatch" };
  }
  if (input.sqlLiteral !== undefined) {
    const supplied = evaluateSqlStringLiteral(input.sqlLiteral, {
      dialect: input.dialect,
      sessionMode: input.sessionMode
    });
    if (!supplied.ok) return supplied;
    if (supplied.value !== input.value) {
      return { ok: false, reason: "compile_unsupported", detail: "literal_roundtrip_mismatch" };
    }
  }
  return { ok: true, rendered, value: input.value, mode: mode.descriptor.mode };
}

// ─── Lexer ───────────────────────────────────────────────────────────────────

export type RestrictedTokenKind =
  | "keyword"
  | "identifier"
  | "string"
  | "number"
  | "operator"
  | "punctuation";

export interface RestrictedToken {
  kind: RestrictedTokenKind;
  /** Raw source text. */
  raw: string;
  /** Keyword lower-case; identifier exact; string decoded; number digit text. */
  value: string;
  /** Parsed integer value for number tokens. */
  integer?: number;
  /** Whether the identifier was backtick-quoted. */
  quoted?: boolean;
  start: number;
  end: number;
}

const KEYWORDS: ReadonlySet<string> = new Set([
  "select", "from", "where", "group", "by", "order", "limit", "asc", "desc",
  "and", "or", "not", "as", "distinct", "sum", "join", "inner", "left", "right",
  "full", "outer", "cross", "on", "union", "intersect", "except", "having",
  "with", "recursive", "into", "outfile", "dumpfile", "for", "update", "lock",
  "share", "mode", "offset", "use", "set", "over", "partition", "window", "case",
  "when", "then", "else", "end", "is", "null", "in", "between", "like", "true",
  "false", "values", "insert", "delete", "drop", "create", "alter", "truncate",
  "replace", "explain", "show", "describe", "call", "exec", "execute", "grant",
  "revoke", "commit", "rollback", "table", "temporary", "unset", "prepare",
  "deallocate", "load", "ignore", "natural", "using", "regexp", "rlike",
  "straight_join", "qualify", "rollup"
]);

export interface TokenizeRestrictedSqlResult {
  ok: true;
  tokens: RestrictedToken[];
}

export type TokenizeRestrictedSqlFailure = {
  ok: false;
  detail: string;
  position: number;
};

function isAsciiLetter(ch: string): boolean {
  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z");
}

function isAsciiDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isIdentifierStart(ch: string): boolean {
  return isAsciiLetter(ch) || ch === "_";
}

function isIdentifierPart(ch: string): boolean {
  return isAsciiLetter(ch) || isAsciiDigit(ch) || ch === "_";
}

export function tokenizeRestrictedSql(
  sql: string
): TokenizeRestrictedSqlResult | TokenizeRestrictedSqlFailure {
  if (typeof sql !== "string" || sql.length === 0) {
    return { ok: false, detail: "sql_empty", position: 0 };
  }
  if (containsControlChars(sql)) {
    for (let i = 0; i < sql.length; i += 1) {
      const code = sql.charCodeAt(i);
      if (code <= 0x1f || code === 0x7f) {
        return { ok: false, detail: "control_character_not_allowed", position: i };
      }
    }
  }
  if (containsBackslash(sql)) {
    return { ok: false, detail: "backslash_not_allowed", position: sql.indexOf("\\") };
  }

  const tokens: RestrictedToken[] = [];
  let index = 0;
  const length = sql.length;

  while (index < length) {
    const ch = sql[index]!;

    if (ch === " ") {
      index += 1;
      continue;
    }

    if (ch === "-" && sql[index + 1] === "-") {
      return { ok: false, detail: "comment_not_allowed", position: index };
    }
    if (ch === "#") {
      return { ok: false, detail: "comment_not_allowed", position: index };
    }
    if (ch === "/" && sql[index + 1] === "*") {
      return { ok: false, detail: "comment_not_allowed", position: index };
    }
    if (ch === ";") {
      return { ok: false, detail: "semicolon_not_allowed", position: index };
    }
    if (ch === '"') {
      return { ok: false, detail: "double_quote_not_allowed", position: index };
    }

    if (ch === "'") {
      const start = index;
      index += 1;
      let value = "";
      let closed = false;
      while (index < length) {
        const current = sql[index]!;
        if (current === "'") {
          if (sql[index + 1] === "'") {
            value += "'";
            index += 2;
            continue;
          }
          index += 1;
          closed = true;
          break;
        }
        value += current;
        index += 1;
      }
      if (!closed) return { ok: false, detail: "string_unterminated", position: start };
      tokens.push({ kind: "string", raw: sql.slice(start, index), value, start, end: index });
      continue;
    }

    if (ch === "`") {
      const start = index;
      const end = sql.indexOf("`", index + 1);
      if (end === -1) return { ok: false, detail: "identifier_unterminated", position: start };
      const value = sql.slice(index + 1, end);
      if (value.length === 0) return { ok: false, detail: "identifier_empty", position: start };
      if (value.length > 64) return { ok: false, detail: "identifier_too_long", position: start };
      if (!isRestrictedIdentifier(value)) {
        return { ok: false, detail: "identifier_invalid", position: start };
      }
      index = end + 1;
      tokens.push({
        kind: "identifier",
        raw: sql.slice(start, index),
        value,
        quoted: true,
        start,
        end: index
      });
      continue;
    }

    if (isIdentifierStart(ch)) {
      const start = index;
      while (index < length && isIdentifierPart(sql[index]!)) index += 1;
      const raw = sql.slice(start, index);
      if (raw.length > 64) return { ok: false, detail: "identifier_too_long", position: start };
      if (!isRestrictedIdentifier(raw)) {
        return { ok: false, detail: "identifier_invalid", position: start };
      }
      const lower = raw.toLowerCase();
      if (KEYWORDS.has(lower)) {
        tokens.push({ kind: "keyword", raw, value: lower, start, end: index });
      } else {
        tokens.push({ kind: "identifier", raw, value: raw, start, end: index });
      }
      continue;
    }

    if (isAsciiDigit(ch)) {
      const start = index;
      if (ch === "0" && isAsciiDigit(sql[index + 1] ?? "")) {
        return { ok: false, detail: "number_leading_zero", position: start };
      }
      while (index < length && isAsciiDigit(sql[index]!)) index += 1;
      const next = sql[index];
      if (next === "." || next === "e" || next === "E") {
        return { ok: false, detail: "non_integer_number", position: start };
      }
      if (next !== undefined && isIdentifierStart(next)) {
        return { ok: false, detail: "number_invalid", position: start };
      }
      const raw = sql.slice(start, index);
      const bigintValue = BigInt(raw);
      if (bigintValue > 9007199254740991n) {
        return { ok: false, detail: "number_out_of_range", position: start };
      }
      tokens.push({
        kind: "number",
        raw,
        value: raw,
        integer: Number(bigintValue),
        start,
        end: index
      });
      continue;
    }

    const two = sql.slice(index, index + 2);
    if ([">=", "<=", "!=", "<>"].includes(two)) {
      tokens.push({ kind: "operator", raw: two, value: two, start: index, end: index + 2 });
      index += 2;
      continue;
    }
    if ("+-*/%=<>".includes(ch)) {
      tokens.push({ kind: "operator", raw: ch, value: ch, start: index, end: index + 1 });
      index += 1;
      continue;
    }
    if (ch === "." || ch === "," || ch === "(" || ch === ")") {
      tokens.push({ kind: "punctuation", raw: ch, value: ch, start: index, end: index + 1 });
      index += 1;
      continue;
    }

    return { ok: false, detail: "unexpected_character", position: index };
  }

  return { ok: true, tokens };
}

// ─── AST ─────────────────────────────────────────────────────────────────────

export interface RestrictedProjection {
  expr:
    | { kind: "column"; column: string; qualifier?: string }
    | { kind: "sum"; column: string; qualifier?: string };
  /** Effective output alias (implicit for a bare column, explicit after AS). */
  alias?: string;
  explicitAlias: boolean;
}

export interface RestrictedPredicate {
  column: string;
  qualifier?: string;
  op: "eq" | "gte" | "lt";
  literal: SqlLiteralValue;
}

export interface RestrictedOrderItem {
  ref:
    | { kind: "column"; column: string; qualifier?: string }
    | { kind: "sum"; column: string; qualifier?: string }
    /** 1-based output projection position (KTX 0.16.0 default grouping order). */
    | { kind: "position"; position: number };
  direction: "asc" | "desc";
}

export interface RestrictedSqlAst {
  dialect: RestrictedDialect;
  table: {
    segments: string[];
    alias?: string;
  };
  projection: RestrictedProjection[];
  where: RestrictedPredicate[];
  groupBy: Array<{ column: string; qualifier?: string }>;
  orderBy: RestrictedOrderItem[];
  limit: number;
}

// ─── Parser ──────────────────────────────────────────────────────────────────

class RestrictedParseError extends Error {
  constructor(
    readonly detail: string,
    readonly position: number
  ) {
    super(detail);
  }
}

class RestrictedSqlParser {
  private position = 0;

  constructor(
    private readonly tokens: RestrictedToken[],
    private readonly dialect: RestrictedDialect
  ) {}

  private peek(offset = 0): RestrictedToken | undefined {
    return this.tokens[this.position + offset];
  }

  private next(): RestrictedToken | undefined {
    const token = this.tokens[this.position];
    if (token) this.position += 1;
    return token;
  }

  private atEnd(): boolean {
    return this.position >= this.tokens.length;
  }

  private isKeyword(value: string, offset = 0): boolean {
    const token = this.peek(offset);
    return Boolean(token && token.kind === "keyword" && token.value === value);
  }

  private matchKeyword(value: string): boolean {
    if (!this.isKeyword(value)) return false;
    this.position += 1;
    return true;
  }

  private expectKeyword(value: string): RestrictedToken {
    const token = this.peek();
    if (!token || token.kind !== "keyword" || token.value !== value) {
      throw new RestrictedParseError(`expected_${value}`, token?.start ?? this.tokens.length);
    }
    this.position += 1;
    return token;
  }

  private atPunct(value: string): boolean {
    const token = this.peek();
    return Boolean(token && token.kind === "punctuation" && token.value === value);
  }

  private matchPunct(value: string): boolean {
    if (!this.atPunct(value)) return false;
    this.position += 1;
    return true;
  }

  private expectPunct(value: string): RestrictedToken {
    const token = this.peek();
    if (!token || token.kind !== "punctuation" || token.value !== value) {
      throw new RestrictedParseError(`expected_punctuation`, token?.start ?? this.tokens.length);
    }
    this.position += 1;
    return token;
  }

  private expectIdentifierToken(): RestrictedToken {
    const token = this.peek();
    if (!token || token.kind !== "identifier") {
      throw new RestrictedParseError(
        token?.kind === "keyword" ? "keyword_as_identifier" : "identifier_required",
        token?.start ?? this.tokens.length
      );
    }
    this.position += 1;
    return token;
  }

  private parseColumnRef(): { column: string; qualifier?: string } {
    const first = this.expectIdentifierToken();
    if (this.matchPunct(".")) {
      const second = this.expectIdentifierToken();
      if (this.atPunct(".")) {
        throw new RestrictedParseError("qualified_column_invalid", this.peek()!.start);
      }
      return { qualifier: first.value, column: second.value };
    }
    return { column: first.value };
  }

  parseStatement(): RestrictedSqlAst {
    const first = this.peek();
    if (!first) throw new RestrictedParseError("sql_empty", 0);
    if (!(first.kind === "keyword" && first.value === "select")) {
      if (first.kind === "keyword" && first.value === "with") {
        throw new RestrictedParseError("cte_not_allowed", first.start);
      }
      throw new RestrictedParseError("only_select_allowed", first.start);
    }
    this.next(); // SELECT

    if (this.isKeyword("distinct") || this.isKeyword("distinctrow")) {
      throw new RestrictedParseError("distinct_not_allowed", this.peek()!.start);
    }

    const projection: RestrictedProjection[] = [];
    do {
      projection.push(this.parseSelectItem());
    } while (this.matchPunct(","));

    this.expectKeyword("from");
    const table = this.parseTableRef();
    this.rejectJoinStart();
    if (this.atPunct(",")) {
      throw new RestrictedParseError("comma_join_not_allowed", this.peek()!.start);
    }

    const where: RestrictedPredicate[] = [];
    if (this.matchKeyword("where")) {
      this.parseWhereAndGroup(where);
      if (this.isKeyword("or")) {
        throw new RestrictedParseError("or_not_allowed", this.peek()!.start);
      }
    }

    this.rejectForbiddenClause();
    const groupBy: Array<{ column: string; qualifier?: string }> = [];
    if (this.matchKeyword("group")) {
      this.expectKeyword("by");
      do {
        groupBy.push(this.parseColumnRef());
      } while (this.matchPunct(","));
    }

    this.rejectForbiddenClause();
    const orderBy: RestrictedOrderItem[] = [];
    if (this.matchKeyword("order")) {
      this.expectKeyword("by");
      do {
        orderBy.push(this.parseOrderItem());
      } while (this.matchPunct(","));
    }

    this.rejectForbiddenClause();
    if (!this.isKeyword("limit")) {
      throw new RestrictedParseError("limit_required", this.peek()?.start ?? this.tokens.length);
    }
    this.position += 1;
    if (this.peek()?.kind === "operator" && this.peek()!.value === "-") {
      throw new RestrictedParseError("limit_invalid", this.peek()!.start);
    }
    const limitToken = this.peek();
    if (!limitToken || limitToken.kind !== "number" || limitToken.integer === undefined) {
      throw new RestrictedParseError("limit_invalid", limitToken?.start ?? this.tokens.length);
    }
    this.next();
    if (limitToken.integer < 1) {
      throw new RestrictedParseError("limit_invalid", limitToken.start);
    }
    if (this.atPunct(",") || this.isKeyword("offset")) {
      throw new RestrictedParseError("offset_not_allowed", this.peek()!.start);
    }

    this.rejectForbiddenClause();
    if (!this.atEnd()) {
      throw new RestrictedParseError("trailing_token", this.peek()!.start);
    }

    return {
      dialect: this.dialect,
      table,
      projection,
      where,
      groupBy,
      orderBy,
      limit: limitToken.integer
    };
  }

  private rejectForbiddenClause(): void {
    const token = this.peek();
    if (!token) return;
    if (token.kind === "keyword") {
      if (token.value === "having") {
        throw new RestrictedParseError("having_not_allowed", token.start);
      }
      if (token.value === "union" || token.value === "intersect" || token.value === "except") {
        throw new RestrictedParseError("set_operation_not_allowed", token.start);
      }
      if (token.value === "into" || token.value === "outfile" || token.value === "dumpfile") {
        throw new RestrictedParseError("output_file_not_allowed", token.start);
      }
      if (token.value === "for" || token.value === "lock") {
        throw new RestrictedParseError("locking_not_allowed", token.start);
      }
      if (token.value === "offset") {
        throw new RestrictedParseError("offset_not_allowed", token.start);
      }
      if (["insert", "update", "delete", "drop", "create", "alter", "truncate", "replace", "use", "set"].includes(token.value)) {
        throw new RestrictedParseError("write_or_session_not_allowed", token.start);
      }
    }
  }

  private rejectJoinStart(): void {
    const token = this.peek();
    if (!token) return;
    if (token.kind === "punctuation" && token.value === ",") {
      throw new RestrictedParseError("comma_join_not_allowed", token.start);
    }
    if (
      token.kind === "keyword" &&
      ["join", "inner", "left", "right", "full", "outer", "cross", "natural", "straight_join", "on", "using"].includes(token.value)
    ) {
      throw new RestrictedParseError("join_not_allowed", token.start);
    }
  }

  private parseSelectItem(): RestrictedProjection {
    const expr = this.parseProjectionExpr();
    let alias: string | undefined;
    let explicitAlias = false;
    if (this.matchKeyword("as")) {
      const aliasToken = this.expectIdentifierToken();
      alias = aliasToken.value;
      explicitAlias = true;
    } else {
      const next = this.peek();
      if (next && next.kind === "identifier") {
        throw new RestrictedParseError("alias_requires_as", next.start);
      }
    }
    if (!explicitAlias && expr.kind === "column") {
      alias = expr.column;
    }
    return { expr, alias, explicitAlias };
  }

  private parseProjectionExpr(): RestrictedProjection["expr"] {
    const token = this.peek();
    if (!token) throw new RestrictedParseError("expression_required", this.tokens.length);
    if (token.kind === "keyword" && token.value === "sum") {
      this.next();
      this.expectPunct("(");
      if (this.isKeyword("distinct") || this.isKeyword("all")) {
        throw new RestrictedParseError("distinct_not_allowed", this.peek()!.start);
      }
      const col = this.parseColumnRef();
      if (this.atPunct(",")) {
        throw new RestrictedParseError("expression_not_allowed", this.peek()!.start);
      }
      this.expectPunct(")");
      return { kind: "sum", column: col.column, ...(col.qualifier ? { qualifier: col.qualifier } : {}) };
    }
    if (token.kind !== "identifier") {
      throw new RestrictedParseError("expression_not_allowed", token.start);
    }
    const col = this.parseColumnRef();
    return { kind: "column", column: col.column, ...(col.qualifier ? { qualifier: col.qualifier } : {}) };
  }

  private parseTableRef(): RestrictedSqlAst["table"] {
    const segments: string[] = [this.expectIdentifierToken().value];
    while (this.matchPunct(".")) {
      segments.push(this.expectIdentifierToken().value);
      if (segments.length > 3) {
        throw new RestrictedParseError("table_qualification_invalid", this.peek()?.start ?? this.tokens.length);
      }
    }
    const expectedParts = this.dialect === "mysql" ? 2 : 3;
    if (segments.length !== expectedParts) {
      throw new RestrictedParseError("table_qualification_invalid", this.peek()?.start ?? this.tokens.length);
    }
    let alias: string | undefined;
    if (this.matchKeyword("as")) {
      alias = this.expectIdentifierToken().value;
    } else {
      const next = this.peek();
      if (next && next.kind === "identifier") {
        alias = this.next()!.value;
      }
    }
    return { segments, ...(alias ? { alias } : {}) };
  }

  private parseWhereAndGroup(out: RestrictedPredicate[]): void {
    this.parseWhereAndTerm(out);
    while (this.matchKeyword("and")) {
      this.parseWhereAndTerm(out);
    }
  }

  private parseWhereAndTerm(out: RestrictedPredicate[]): void {
    if (this.matchPunct("(")) {
      this.parseWhereAndGroup(out);
      if (this.isKeyword("or")) {
        throw new RestrictedParseError("or_not_allowed", this.peek()!.start);
      }
      this.expectPunct(")");
      return;
    }
    const token = this.peek();
    if (!token) throw new RestrictedParseError("predicate_required", this.tokens.length);
    if (token.kind === "keyword" && ["or", "not", "case", "exists", "distinct"].includes(token.value)) {
      throw new RestrictedParseError(
        token.value === "or" ? "or_not_allowed" : "expression_not_allowed",
        token.start
      );
    }
    const col = this.parseColumnRef();
    const opToken = this.peek();
    if (!opToken || opToken.kind !== "operator") {
      throw new RestrictedParseError("predicate_operator_required", opToken?.start ?? this.tokens.length);
    }
    let op: "eq" | "gte" | "lt";
    if (opToken.value === "=") op = "eq";
    else if (opToken.value === ">=") op = "gte";
    else if (opToken.value === "<") op = "lt";
    else throw new RestrictedParseError("predicate_operator_not_allowed", opToken.start);
    this.next();

    const literalToken = this.peek();
    if (!literalToken) {
      throw new RestrictedParseError("literal_required", this.tokens.length);
    }
    let literal: SqlLiteralValue;
    if (literalToken.kind === "string") {
      this.next();
      literal = { kind: "string", value: literalToken.value };
    } else if (literalToken.kind === "number") {
      this.next();
      literal = { kind: "number", value: literalToken.integer! };
    } else if (literalToken.kind === "operator" && literalToken.value === "-") {
      this.next();
      const numberToken = this.peek();
      if (!numberToken || numberToken.kind !== "number" || numberToken.integer === undefined) {
        throw new RestrictedParseError("literal_required", numberToken?.start ?? this.tokens.length);
      }
      this.next();
      if (numberToken.integer === 0) {
        throw new RestrictedParseError("negative_zero_not_allowed", numberToken.start);
      }
      literal = { kind: "number", value: -numberToken.integer };
    } else {
      throw new RestrictedParseError("literal_required", literalToken.start);
    }

    out.push({
      column: col.column,
      ...(col.qualifier ? { qualifier: col.qualifier } : {}),
      op,
      literal
    });
  }

  private parseOrderItem(): RestrictedOrderItem {
    const token = this.peek();
    if (!token) throw new RestrictedParseError("order_item_required", this.tokens.length);
    let ref: RestrictedOrderItem["ref"];
    if (token.kind === "number") {
      if (token.integer === undefined || token.integer < 1) {
        throw new RestrictedParseError("order_by_position_invalid", token.start);
      }
      this.next();
      ref = { kind: "position", position: token.integer };
    } else if (token.kind === "keyword" && token.value === "sum") {
      this.next();
      this.expectPunct("(");
      if (this.isKeyword("distinct")) {
        throw new RestrictedParseError("distinct_not_allowed", this.peek()!.start);
      }
      const col = this.parseColumnRef();
      if (this.atPunct(",")) {
        throw new RestrictedParseError("expression_not_allowed", this.peek()!.start);
      }
      this.expectPunct(")");
      ref = { kind: "sum", column: col.column, ...(col.qualifier ? { qualifier: col.qualifier } : {}) };
    } else {
      const col = this.parseColumnRef();
      ref = { kind: "column", column: col.column, ...(col.qualifier ? { qualifier: col.qualifier } : {}) };
    }
    if (this.matchKeyword("asc")) {
      return { ref, direction: "asc" };
    }
    if (this.matchKeyword("desc")) {
      return { ref, direction: "desc" };
    }
    if (this.isKeyword("offset")) {
      throw new RestrictedParseError("offset_not_allowed", this.peek()!.start);
    }
    // SQL default ordering direction is ASC; the KTX compiler omits explicit
    // ASC for requested ascending order, so an omitted direction means ASC.
    return { ref, direction: "asc" };
  }
}

export type ParseRestrictedSqlResult =
  | { ok: true; ast: RestrictedSqlAst }
  | { ok: false; reason: "compile_unsupported"; detail: string; position: number };

export function parseRestrictedSql(
  sql: string,
  options: { dialect: RestrictedDialect }
): ParseRestrictedSqlResult {
  if (options.dialect !== "mysql" && options.dialect !== "doris") {
    return { ok: false, reason: "compile_unsupported", detail: "dialect_unsupported", position: 0 };
  }
  const tokenized = tokenizeRestrictedSql(sql);
  if (!tokenized.ok) {
    return { ok: false, reason: "compile_unsupported", detail: tokenized.detail, position: tokenized.position };
  }
  try {
    const parser = new RestrictedSqlParser(tokenized.tokens, options.dialect);
    const ast = parser.parseStatement();
    return { ok: true, ast };
  } catch (error) {
    if (error instanceof RestrictedParseError) {
      return { ok: false, reason: "compile_unsupported", detail: error.detail, position: error.position };
    }
    return {
      ok: false,
      reason: "compile_unsupported",
      detail: "sql_parse_failed",
      position: 0
    };
  }
}

// ─── AST ↔ ExpectedCompilePlan equivalence ───────────────────────────────────

export type AstComparisonResult =
  | { ok: true }
  | { ok: false; reason: "compile_unsupported"; detail: string };

function resolveQualifier(
  qualifier: string | undefined,
  table: RestrictedSqlAst["table"]
): boolean {
  if (qualifier === undefined) return true;
  if (table.alias) return qualifier === table.alias;
  return qualifier === table.segments[table.segments.length - 1];
}

function expectedCandidateSegments(
  expectedPlan: ExpectedCompilePlan,
  candidateDialect: RestrictedDialect
): { ok: true; segments: string[] } | { ok: false; reason: "compile_unsupported"; detail: string } {
  const targetDialect = expectedPlan.dialect;
  if (candidateDialect === targetDialect) {
    return { ok: true, segments: [...expectedPlan.routing.segments] };
  }
  if (candidateDialect === "mysql" && targetDialect === "doris") {
    return { ok: true, segments: [expectedPlan.routing.database, expectedPlan.routing.table] };
  }
  return { ok: false, reason: "compile_unsupported", detail: "candidate_dialect_unsupported" };
}

function predicateComparisonKey(
  column: string,
  op: "eq" | "gte" | "lt",
  literal: SqlLiteralValue
): string {
  return JSON.stringify([column, op, literal.kind, literal.value]);
}

/**
 * Full AST-to-plan equivalence proof. Normalizes ONLY redundant parentheses
 * (handled by the parser) and AND order (multiset comparison). Every other
 * node, order, alias, type-bearing shape, direction and limit must match.
 */
export function compareAstToExpectedPlan(
  ast: RestrictedSqlAst,
  expectedPlan: ExpectedCompilePlan,
  options: { candidateDialect?: RestrictedDialect } = {}
): AstComparisonResult {
  const candidateDialect = options.candidateDialect ?? expectedPlan.dialect;
  const segmentsResult = expectedCandidateSegments(expectedPlan, candidateDialect);
  if (!segmentsResult.ok) return segmentsResult;

  // Single target table, exact case-sensitive segment match.
  const expectedSegments = segmentsResult.segments;
  if (ast.table.segments.length !== expectedSegments.length) {
    return { ok: false, reason: "compile_unsupported", detail: "table_qualification_mismatch" };
  }
  for (let index = 0; index < expectedSegments.length; index += 1) {
    if (ast.table.segments[index] !== expectedSegments[index]) {
      const caseOnly =
        typeof ast.table.segments[index] === "string" &&
        ast.table.segments[index]!.toLowerCase() === expectedSegments[index]!.toLowerCase();
      return {
        ok: false,
        reason: "compile_unsupported",
        detail: caseOnly ? "table_case_conflict" : "table_qualification_mismatch"
      };
    }
  }

  // Projection: exact order, aliases, direct SUM column and multiplicity.
  if (ast.projection.length !== expectedPlan.columns.length) {
    return { ok: false, reason: "compile_unsupported", detail: "projection_count_mismatch" };
  }
  for (let index = 0; index < expectedPlan.columns.length; index += 1) {
    const expected = expectedPlan.columns[index]!;
    const actual = ast.projection[index]!;
    if (!resolveQualifier(actual.expr.qualifier, ast.table)) {
      return { ok: false, reason: "compile_unsupported", detail: "table_alias_mismatch" };
    }
    if (expected.kind === "dimension") {
      if (actual.expr.kind !== "column") {
        return { ok: false, reason: "compile_unsupported", detail: "projection_expression_mismatch" };
      }
      if (actual.expr.column !== expected.column) {
        return { ok: false, reason: "compile_unsupported", detail: "projection_column_mismatch" };
      }
    } else {
      if (expected.aggregation !== "SUM") {
        return { ok: false, reason: "compile_unsupported", detail: "plan_measure_invalid" };
      }
      if (actual.expr.kind !== "sum") {
        return { ok: false, reason: "compile_unsupported", detail: "projection_aggregation_mismatch" };
      }
      if (actual.expr.column !== expected.column) {
        return { ok: false, reason: "compile_unsupported", detail: "projection_column_mismatch" };
      }
    }
    if (actual.alias !== expected.alias) {
      return { ok: false, reason: "compile_unsupported", detail: "projection_alias_mismatch" };
    }
  }

  // GROUP BY: exact dimension set; empty iff no dimensions.
  const expectedGroupBy = [...expectedPlan.groupByColumns];
  const actualGroupBy: string[] = [];
  for (const item of ast.groupBy) {
    if (!resolveQualifier(item.qualifier, ast.table)) {
      return { ok: false, reason: "compile_unsupported", detail: "table_alias_mismatch" };
    }
    actualGroupBy.push(item.column);
  }
  if (expectedGroupBy.length === 0) {
    if (actualGroupBy.length !== 0) {
      return { ok: false, reason: "compile_unsupported", detail: "group_by_unexpected" };
    }
  } else {
    if (actualGroupBy.length !== expectedGroupBy.length) {
      return { ok: false, reason: "compile_unsupported", detail: "group_by_mismatch" };
    }
    const expectedSorted = [...expectedGroupBy].sort();
    const actualSorted = [...actualGroupBy].sort();
    for (let index = 0; index < expectedSorted.length; index += 1) {
      if (actualSorted[index] !== expectedSorted[index]) {
        return { ok: false, reason: "compile_unsupported", detail: "group_by_mismatch" };
      }
    }
  }

  // WHERE: typed AND multiset equality (client ∪ system predicates).
  const expectedCounts = new Map<string, number>();
  for (const predicate of expectedPlan.expectedPredicates) {
    const key = predicateComparisonKey(
      predicate.field,
      predicate.op,
      { kind: predicate.literal.sqlKind, value: predicate.literal.value } as SqlLiteralValue
    );
    expectedCounts.set(key, (expectedCounts.get(key) ?? 0) + 1);
  }
  const actualCounts = new Map<string, number>();
  for (const predicate of ast.where) {
    if (!resolveQualifier(predicate.qualifier, ast.table)) {
      return { ok: false, reason: "compile_unsupported", detail: "table_alias_mismatch" };
    }
    const key = predicateComparisonKey(predicate.column, predicate.op, predicate.literal);
    actualCounts.set(key, (actualCounts.get(key) ?? 0) + 1);
  }
  for (const [key, count] of expectedCounts) {
    const actual = actualCounts.get(key) ?? 0;
    if (actual < count) {
      return { ok: false, reason: "compile_unsupported", detail: "where_predicate_missing" };
    }
  }
  for (const [key, count] of actualCounts) {
    const expected = expectedCounts.get(key) ?? 0;
    if (count > expected) {
      return { ok: false, reason: "compile_unsupported", detail: "where_predicate_extra" };
    }
  }

  // ORDER BY: exact sequence and direction; no inferred default sort.
  if (expectedPlan.orderBy.length === 0) {
    if (ast.orderBy.length !== 0) {
      // KTX 0.16.0 deterministically appends positional `ORDER BY 1, 2, ...`
      // (ascending, matching the grouped dimension projections) when the
      // caller did not request ordering. Accept ONLY that exact compiler
      // artifact; canonical rendering drops it so the delivered SQL never
      // carries an unrequested ordering. Any other default/unrequested sort
      // is rejected.
      const dimCount = expectedPlan.dimensions.length;
      const exactCompilerDefault = dimCount > 0
        && ast.orderBy.length === dimCount
        && ast.orderBy.every((item, index) =>
          item.ref.kind === "position"
          && item.ref.position === index + 1
          && item.direction === "asc"
        );
      if (!exactCompilerDefault) {
        return { ok: false, reason: "compile_unsupported", detail: "unrequested_order_by" };
      }
    }
  } else {
    if (ast.orderBy.length !== expectedPlan.orderBy.length) {
      if (ast.orderBy.length === 0) {
        return { ok: false, reason: "compile_unsupported", detail: "order_by_missing" };
      }
      return { ok: false, reason: "compile_unsupported", detail: "order_by_mismatch" };
    }
  }
  for (let index = 0; index < expectedPlan.orderBy.length; index += 1) {
    const expected = expectedPlan.orderBy[index]!;
    const actual = ast.orderBy[index]!;
    const ref = actual.ref;
    if (ref.kind === "position") {
      return { ok: false, reason: "compile_unsupported", detail: "order_by_unresolved" };
    }
    if (!resolveQualifier(ref.qualifier, ast.table)) {
      return { ok: false, reason: "compile_unsupported", detail: "table_alias_mismatch" };
    }
    const refColumn = ref.column;
    let resolvedIndex: number | undefined;
    if (ref.kind === "sum") {
      const matches: number[] = [];
      expectedPlan.columns.forEach((column, columnIndex) => {
        if (column.kind === "measure" && column.column === refColumn) matches.push(columnIndex);
      });
      if (matches.length === 1) resolvedIndex = matches[0];
    } else {
      const aliasMatches: number[] = [];
      expectedPlan.columns.forEach((column, columnIndex) => {
        if (column.alias === refColumn) aliasMatches.push(columnIndex);
      });
      if (aliasMatches.length === 1) {
        resolvedIndex = aliasMatches[0];
      } else {
        const dimensionMatches: number[] = [];
        expectedPlan.columns.forEach((column, columnIndex) => {
          if (column.kind === "dimension" && column.column === refColumn) {
            dimensionMatches.push(columnIndex);
          }
        });
        if (dimensionMatches.length === 1) resolvedIndex = dimensionMatches[0];
      }
    }
    if (resolvedIndex === undefined) {
      return { ok: false, reason: "compile_unsupported", detail: "order_by_unresolved" };
    }
    if (resolvedIndex !== expected.projectionIndex) {
      return { ok: false, reason: "compile_unsupported", detail: "order_by_mismatch" };
    }
    if (actual.direction !== expected.direction) {
      return { ok: false, reason: "compile_unsupported", detail: "order_by_direction_mismatch" };
    }
  }

  // LIMIT: exact equality (no truncation).
  if (ast.limit !== expectedPlan.limit) {
    return { ok: false, reason: "compile_unsupported", detail: "limit_mismatch" };
  }

  return { ok: true };
}

// ─── Canonical target SQL rendering ──────────────────────────────────────────

export function quoteRestrictedIdentifier(name: string): string {
  if (!isRestrictedIdentifier(name)) throw new Error("invalid restricted identifier");
  return `\`${name}\``;
}

function renderPredicateSql(predicate: RestrictedPredicate): string {
  const op = predicate.op === "eq" ? "=" : predicate.op === "gte" ? ">=" : "<";
  return `${quoteRestrictedIdentifier(predicate.column)} ${op} ${renderSqlLiteral(predicate.literal)}`;
}

/**
 * Render canonical target SQL from the verified AST plus the server-verified
 * routing segments. Projection order/aliases and literals come from the
 * verified AST; predicate order is canonicalized against the expected plan
 * (the plan and AST predicate multiset are already proven equal).
 */
export function renderCanonicalCompiledSql(input: {
  ast: RestrictedSqlAst;
  expectedPlan: ExpectedCompilePlan;
  targetDialect: RestrictedDialect;
}): string {
  const { ast, expectedPlan, targetDialect } = input;
  const segments = expectedPlan.routing.segments;
  const expectedSegmentCount = targetDialect === "mysql" ? 2 : 3;
  if (segments.length !== expectedSegmentCount) {
    throw new Error("routing segments do not match target dialect");
  }

  const projectionSql = ast.projection.map((item) => {
    const alias = item.alias;
    if (item.expr.kind === "sum") {
      if (!alias) throw new Error("SUM projection requires alias");
      return `SUM(${quoteRestrictedIdentifier(item.expr.column)}) AS ${quoteRestrictedIdentifier(alias)}`;
    }
    const columnText = quoteRestrictedIdentifier(item.expr.column);
    if (alias && alias !== item.expr.column) {
      return `${columnText} AS ${quoteRestrictedIdentifier(alias)}`;
    }
    return columnText;
  });

  const fromSql = segments.map(quoteRestrictedIdentifier).join(".");

  // Canonical predicate order from the expected plan, consuming matching AST items.
  const remaining = [...ast.where];
  const orderedPredicates: RestrictedPredicate[] = [];
  for (const expected of expectedPlan.expectedPredicates) {
    const key = predicateComparisonKey(
      expected.field,
      expected.op,
      { kind: expected.literal.sqlKind, value: expected.literal.value } as SqlLiteralValue
    );
    const index = remaining.findIndex(
      (predicate) => predicateComparisonKey(predicate.column, predicate.op, predicate.literal) === key
    );
    if (index === -1) throw new Error("verified AST predicate not found for rendering");
    orderedPredicates.push(remaining.splice(index, 1)[0]!);
  }
  if (remaining.length > 0) throw new Error("extra verified AST predicate during rendering");

  const whereSql = orderedPredicates.length > 0
    ? ` WHERE ${orderedPredicates.map(renderPredicateSql).join(" AND ")}`
    : "";

  const groupBySql = expectedPlan.groupByColumns.length > 0
    ? ` GROUP BY ${expectedPlan.groupByColumns.map(quoteRestrictedIdentifier).join(", ")}`
    : "";

  const orderBySql = expectedPlan.orderBy.length > 0
    ? ` ORDER BY ${expectedPlan.orderBy
        .map((item) => `${quoteRestrictedIdentifier(item.alias)} ${item.direction.toUpperCase()}`)
        .join(", ")}`
    : "";

  return `SELECT ${projectionSql.join(", ")} FROM ${fromSql}${whereSql}${groupBySql}${orderBySql} LIMIT ${expectedPlan.limit}`;
}

/** Render canonical target SQL directly from an expected plan (deterministic candidate helper). */
export function renderCanonicalSqlForPlan(expectedPlan: ExpectedCompilePlan): string {
  const projectionSql = expectedPlan.columns.map((column) => {
    if (column.kind === "measure") {
      return `SUM(${quoteRestrictedIdentifier(column.column)}) AS ${quoteRestrictedIdentifier(column.alias)}`;
    }
    if (column.alias !== column.column) {
      return `${quoteRestrictedIdentifier(column.column)} AS ${quoteRestrictedIdentifier(column.alias)}`;
    }
    return quoteRestrictedIdentifier(column.column);
  });
  const fromSql = expectedPlan.segments.map(quoteRestrictedIdentifier).join(".");
  const whereSql = expectedPlan.expectedPredicates.length > 0
    ? ` WHERE ${expectedPlan.expectedPredicates
        .map((predicate) => {
          const op = predicate.op === "eq" ? "=" : predicate.op === "gte" ? ">=" : "<";
          const literal = renderSqlLiteral(
            predicate.literal.sqlKind === "number"
              ? { kind: "number", value: predicate.literal.value as number }
              : { kind: "string", value: predicate.literal.value as string }
          );
          return `${quoteRestrictedIdentifier(predicate.field)} ${op} ${literal}`;
        })
        .join(" AND ")}`
    : "";
  const groupBySql = expectedPlan.groupByColumns.length > 0
    ? ` GROUP BY ${expectedPlan.groupByColumns.map(quoteRestrictedIdentifier).join(", ")}`
    : "";
  const orderBySql = expectedPlan.orderBy.length > 0
    ? ` ORDER BY ${expectedPlan.orderBy
        .map((item) => `${quoteRestrictedIdentifier(item.alias)} ${item.direction.toUpperCase()}`)
        .join(", ")}`
    : "";
  return `SELECT ${projectionSql.join(", ")} FROM ${fromSql}${whereSql}${groupBySql}${orderBySql} LIMIT ${expectedPlan.limit}`;
}

// ─── Verify candidate → render target → independently verify target ──────────

export const DEFAULT_MAX_COMPILED_SQL_BYTES = 64 * 1024;

export interface VerifyAndRenderCompiledSqlInput {
  candidateSql: string;
  expectedPlan: ExpectedCompilePlan;
  /** Session mode of the TARGET execution engine (must be registered). */
  sessionMode: string;
  /** Candidate compiler dialect; defaults to the target dialect. */
  candidateDialect?: RestrictedDialect;
  /** Session mode for the candidate dialect when it differs from the target. */
  candidateSessionMode?: string;
  maxSqlBytes?: number;
  literalPolicy?: { allowEmbeddedQuote?: boolean };
}

export type VerifyAndRenderCompiledSqlResult =
  | {
      ok: true;
      sql: string;
      dialect: RestrictedDialect;
      bytes: number;
      /** AST parsed from the final rendered target SQL. */
      ast: RestrictedSqlAst;
      /** AST parsed from the candidate SQL. */
      candidateAst: RestrictedSqlAst;
    }
  | { ok: false; reason: "compile_unsupported"; detail: string };

function verifyAstStringLiterals(
  ast: RestrictedSqlAst,
  dialect: RestrictedDialect,
  sessionMode: string,
  options: { allowEmbeddedQuote?: boolean }
): { ok: true } | { ok: false; reason: "compile_unsupported"; detail: string } {
  for (const predicate of ast.where) {
    if (predicate.literal.kind !== "string") continue;
    const verified = verifyLiteralForSessionMode({
      dialect,
      sessionMode,
      value: predicate.literal.value,
      ...(options.allowEmbeddedQuote !== undefined
        ? { allowEmbeddedQuote: options.allowEmbeddedQuote }
        : {})
    });
    if (!verified.ok) return verified;
  }
  return { ok: true };
}

export function verifyAndRenderCompiledSql(
  input: VerifyAndRenderCompiledSqlInput
): VerifyAndRenderCompiledSqlResult {
  const expectedPlan = input.expectedPlan;
  const targetDialect = expectedPlan.dialect;
  const maxSqlBytes = input.maxSqlBytes ?? DEFAULT_MAX_COMPILED_SQL_BYTES;
  if (!Number.isSafeInteger(maxSqlBytes) || maxSqlBytes < 1) {
    return { ok: false, reason: "compile_unsupported", detail: "max_sql_bytes_invalid" };
  }
  if (typeof input.candidateSql !== "string" || input.candidateSql.length === 0) {
    return { ok: false, reason: "compile_unsupported", detail: "candidate_sql_missing" };
  }

  // Target session mode must be registered/verified (fail closed otherwise).
  const targetMode = resolveSessionMode(targetDialect, input.sessionMode);
  if (!targetMode.ok) return targetMode;

  const candidateDialect = input.candidateDialect ?? targetDialect;
  if (candidateDialect !== targetDialect && !(candidateDialect === "mysql" && targetDialect === "doris")) {
    return { ok: false, reason: "compile_unsupported", detail: "candidate_dialect_unsupported" };
  }
  if (candidateDialect !== targetDialect) {
    const candidateModeRaw = input.candidateSessionMode ?? "default";
    const candidateMode = resolveSessionMode(candidateDialect, candidateModeRaw);
    if (!candidateMode.ok) return candidateMode;
  } else if (input.candidateSessionMode !== undefined) {
    const candidateMode = resolveSessionMode(candidateDialect, input.candidateSessionMode);
    if (!candidateMode.ok) return candidateMode;
  }

  // Candidate byte cap (never truncate).
  const candidateBytes = Buffer.byteLength(input.candidateSql, "utf8");
  if (candidateBytes > maxSqlBytes) {
    return { ok: false, reason: "compile_unsupported", detail: "compiled_sql_too_large" };
  }

  const candidateParsed = parseRestrictedSql(input.candidateSql, { dialect: candidateDialect });
  if (!candidateParsed.ok) {
    return { ok: false, reason: "compile_unsupported", detail: `candidate_${candidateParsed.detail}` };
  }
  const candidateAst = candidateParsed.ast;

  // Literal round-trip against the target session mode.
  const targetLiteralCheck = verifyAstStringLiterals(
    candidateAst,
    targetDialect,
    input.sessionMode,
    input.literalPolicy ?? {}
  );
  if (!targetLiteralCheck.ok) return targetLiteralCheck;

  if (candidateDialect !== targetDialect) {
    const candidateLiteralCheck = verifyAstStringLiterals(
      candidateAst,
      candidateDialect,
      input.candidateSessionMode ?? "default",
      input.literalPolicy ?? {}
    );
    if (!candidateLiteralCheck.ok) return candidateLiteralCheck;
  }

  const candidateComparison = compareAstToExpectedPlan(candidateAst, expectedPlan, {
    candidateDialect
  });
  if (!candidateComparison.ok) return candidateComparison;

  // Render target SQL from the verified AST + server-verified routing segments.
  let rendered: string;
  try {
    rendered = renderCanonicalCompiledSql({
      ast: candidateAst,
      expectedPlan,
      targetDialect
    });
  } catch {
    return { ok: false, reason: "compile_unsupported", detail: "render_failed" };
  }
  const renderedBytes = Buffer.byteLength(rendered, "utf8");
  if (renderedBytes > maxSqlBytes) {
    return { ok: false, reason: "compile_unsupported", detail: "compiled_sql_too_large" };
  }

  // Independent re-parse of the final rendered target SQL.
  const renderedParsed = parseRestrictedSql(rendered, { dialect: targetDialect });
  if (!renderedParsed.ok) {
    return { ok: false, reason: "compile_unsupported", detail: "rendered_sql_parse_failed" };
  }
  const renderedAst = renderedParsed.ast;
  const renderedLiteralCheck = verifyAstStringLiterals(
    renderedAst,
    targetDialect,
    input.sessionMode,
    input.literalPolicy ?? {}
  );
  if (!renderedLiteralCheck.ok) return renderedLiteralCheck;

  const renderedComparison = compareAstToExpectedPlan(renderedAst, expectedPlan, {
    candidateDialect: targetDialect
  });
  if (!renderedComparison.ok) {
    return { ok: false, reason: "compile_unsupported", detail: `rendered_${renderedComparison.detail}` };
  }

  return {
    ok: true,
    sql: rendered,
    dialect: targetDialect,
    bytes: renderedBytes,
    ast: renderedAst,
    candidateAst
  };
}
