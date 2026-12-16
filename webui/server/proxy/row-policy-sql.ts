/**
 * REQ-0273 — Bounded SQL condition parser, normalizer, and lossless roundtrip
 * formatter for Role-level row policies (v2: OR-of-AND with `=`, `IN`, `NOT IN`).
 *
 * Authority: docs/specs/lucy-20261215-row-policy-sql-conditions-spec.md (v0.5)
 */
import { createHash } from "node:crypto";
import type { RowPolicyOp, RowPolicyPredicateInput } from "./row-policy.js";

export type RowPolicyScalar = string | number | boolean;

/** Input hard limits confirmed in Spec v0.5 §2. */
export const ROW_POLICY_SQL_MAX_BYTES = 8192;
export const ROW_POLICY_SQL_MAX_DEPTH = 8;
export const ROW_POLICY_SQL_MAX_LIST_ITEMS = 100;
export const ROW_POLICY_SQL_MAX_VALUE_BYTES = 256;
export const ROW_POLICY_SQL_MAX_TOTAL_VALUES = 512;

/** Persisted v2 row policy structure: OR of AND groups. */
export interface RowPolicyV2Group {
  all_of: RowPolicyPredicateInput[];
}

export interface RowPolicyV2Shape {
  version: 2;
  any_of: RowPolicyV2Group[];
  template?: string;
}

export type RowPolicySqlErrorCode =
  | "row_policy_sql_syntax_error"
  | "row_policy_group_not_dnf"
  | "row_policy_type_mismatch"
  | "row_policy_limit_exceeded"
  | "row_policy_roundtrip_unavailable"
  | "row_policy_version_unsupported"
  | "row_policy_invalid_key"
  | "row_policy_op_forbidden"
  | "row_policy_predicates_required"
  | "row_policy_predicate_invalid"
  | "row_policy_value_invalid"
  | "row_policy_values_invalid";

export interface RowPolicySqlError {
  ok: false;
  reason: RowPolicySqlErrorCode;
  /** 1-based UTF-16 character offset (or group index when group-level). Never echoes policy values. */
  position?: number;
  groupIndex?: number;
  /** Safe diagnostic detail without policy values or raw SQL text. */
  detail?: string;
}

export interface RowPolicySqlParseSuccess {
  ok: true;
  policy: RowPolicyV2Shape;
  valueCount: number;
  maxDepth: number;
}

export type RowPolicySqlParseResult = RowPolicySqlParseSuccess | RowPolicySqlError;

const SAFE_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SAFE_NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

const RESERVED_KEYWORDS = new Set([
  "AND",
  "OR",
  "NOT",
  "IN",
  "TRUE",
  "FALSE",
  "NULL",
  "IS",
  "SELECT",
  "FROM",
  "WHERE",
  "UNION",
  "JOIN",
  "LIKE",
  "BETWEEN",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "EXISTS"
]);

type TokenKind =
  | "ident"
  | "string"
  | "number"
  | "boolean"
  | "keyword"
  | "eq"
  | "lparen"
  | "rparen"
  | "comma"
  | "dot"
  | "eof";

interface Token {
  kind: TokenKind;
  value: string | number | boolean;
  /** Uppercase keyword when kind === "keyword". */
  keyword?: string;
  /** 1-based character offset in original input. */
  pos: number;
}

function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

/**
 * Validate numeric literal per Spec §2:
 * optional '-', decimal integer or finite decimal without leading zeros or exponent,
 * lossless roundtrip with JSON number, and integers within MAX_SAFE_INTEGER.
 */
export function isSafeSqlNumberLiteral(raw: string): { ok: true; value: number } | { ok: false } {
  if (!SAFE_NUMBER_RE.test(raw)) return { ok: false };
  const num = Number(raw);
  if (!Number.isFinite(num)) return { ok: false };
  if (Object.is(num, -0)) return { ok: false };
  if (!raw.includes(".") && !Number.isSafeInteger(num)) return { ok: false };
  // Verify lossless JSON roundtrip.
  if (Number(JSON.stringify(num)) !== num) return { ok: false };
  // Reject decimals whose textual precision is lost by IEEE-754 double.
  if (raw.includes(".")) {
    const normalizedRaw = raw.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
    const rendered = String(num);
    if (rendered.includes("e") || rendered.includes("E")) return { ok: false };
    if (rendered !== normalizedRaw) return { ok: false };
  }
  return { ok: true, value: num };
}

function tokenizeSqlCondition(input: string): { ok: true; tokens: Token[] } | RowPolicySqlError {
  if (utf8Bytes(input) > ROW_POLICY_SQL_MAX_BYTES) {
    return {
      ok: false,
      reason: "row_policy_limit_exceeded",
      position: 1,
      detail: `input_bytes>${ROW_POLICY_SQL_MAX_BYTES}`
    };
  }

  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i]!;
    if (isWhitespace(ch)) {
      i += 1;
      continue;
    }
    const pos = i + 1;

    // Reject comments explicitly.
    if (ch === "-" && input[i + 1] === "-") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: pos, detail: "comment_forbidden" };
    }
    if (ch === "/" && input[i + 1] === "*") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: pos, detail: "comment_forbidden" };
    }
    if (ch === ";") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: pos, detail: "statement_separator_forbidden" };
    }

    if (ch === "=") {
      tokens.push({ kind: "eq", value: "=", pos });
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen", value: "(", pos });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ")", pos });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma", value: ",", pos });
      i += 1;
      continue;
    }
    if (ch === ".") {
      tokens.push({ kind: "dot", value: ".", pos });
      i += 1;
      continue;
    }

    // Single-quoted SQL string with '' escape.
    if (ch === "'") {
      i += 1;
      let str = "";
      let closed = false;
      while (i < len) {
        const cur = input[i]!;
        if (cur === "'") {
          if (input[i + 1] === "'") {
            str += "'";
            i += 2;
            continue;
          }
          i += 1;
          closed = true;
          break;
        }
        str += cur;
        i += 1;
      }
      if (!closed) {
        return { ok: false, reason: "row_policy_sql_syntax_error", position: pos, detail: "unterminated_string" };
      }
      if (utf8Bytes(str) > ROW_POLICY_SQL_MAX_VALUE_BYTES) {
        return {
          ok: false,
          reason: "row_policy_limit_exceeded",
          position: pos,
          detail: `value_bytes>${ROW_POLICY_SQL_MAX_VALUE_BYTES}`
        };
      }
      tokens.push({ kind: "string", value: str, pos });
      continue;
    }

    // Numeric literal (optional leading '-' followed by digit).
    if (isDigit(ch) || (ch === "-" && i + 1 < len && isDigit(input[i + 1]!))) {
      const start = i;
      if (ch === "-") i += 1;
      while (i < len && isDigit(input[i]!)) i += 1;
      if (i < len && input[i] === ".") {
        i += 1;
        if (i >= len || !isDigit(input[i]!)) {
          return { ok: false, reason: "row_policy_type_mismatch", position: pos, detail: "invalid_number" };
        }
        while (i < len && isDigit(input[i]!)) i += 1;
      }
      // Reject scientific notation or trailing identifier characters glued to number.
      if (i < len && (isIdentStart(input[i]!) || input[i] === ".")) {
        return { ok: false, reason: "row_policy_type_mismatch", position: pos, detail: "invalid_number" };
      }
      const rawNum = input.slice(start, i);
      const checked = isSafeSqlNumberLiteral(rawNum);
      if (!checked.ok) {
        return { ok: false, reason: "row_policy_type_mismatch", position: pos, detail: "unsafe_number" };
      }
      tokens.push({ kind: "number", value: checked.value, pos });
      continue;
    }

    // ASCII identifier or keyword.
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(input[i]!)) i += 1;
      const word = input.slice(start, i);
      const upper = word.toUpperCase();
      if (upper === "TRUE") {
        tokens.push({ kind: "boolean", value: true, pos });
      } else if (upper === "FALSE") {
        tokens.push({ kind: "boolean", value: false, pos });
      } else if (upper === "AND" || upper === "OR" || upper === "NOT" || upper === "IN") {
        tokens.push({ kind: "keyword", value: upper, keyword: upper, pos });
      } else if (upper === "NULL") {
        return { ok: false, reason: "row_policy_type_mismatch", position: pos, detail: "null_literal_forbidden" };
      } else if (RESERVED_KEYWORDS.has(upper)) {
        return { ok: false, reason: "row_policy_sql_syntax_error", position: pos, detail: "keyword_forbidden" };
      } else {
        tokens.push({ kind: "ident", value: word, pos });
      }
      continue;
    }

    return { ok: false, reason: "row_policy_sql_syntax_error", position: pos, detail: "unexpected_character" };
  }

  tokens.push({ kind: "eof", value: "", pos: len + 1 });
  return { ok: true, tokens };
}

type ExprNode =
  | { kind: "or"; children: ExprNode[]; pos: number }
  | { kind: "and"; children: ExprNode[]; pos: number }
  | { kind: "cmp"; pred: RowPolicyPredicateInput; pos: number; valueCount: number };

/**
 * Parse a bounded SQL WHERE-body condition into a canonical v2 RowPolicyShape.
 * Rejects `A AND (B OR C)` with `row_policy_group_not_dnf` (no multiplicative expansion).
 */
export function parseRowPolicySqlCondition(input: string): RowPolicySqlParseResult {
  if (typeof input !== "string") {
    return { ok: false, reason: "row_policy_sql_syntax_error", position: 1, detail: "not_a_string" };
  }
  if (!input.trim()) {
    return { ok: false, reason: "row_policy_predicates_required", position: 1, detail: "empty_input" };
  }

  const lexed = tokenizeSqlCondition(input);
  if (!lexed.ok) return lexed;
  const { tokens } = lexed;

  let cursor = 0;
  let currentDepth = 0;
  let maxDepth = 0;
  let totalValues = 0;

  const peek = (): Token => tokens[cursor] ?? tokens[tokens.length - 1]!;
  const consume = (): Token => {
    const t = peek();
    if (cursor < tokens.length - 1) cursor += 1;
    return t;
  };

  function parseExpression(): { ok: true; node: ExprNode } | RowPolicySqlError {
    const first = parseConjunction();
    if (!first.ok) return first;
    const children: ExprNode[] = [first.node];
    while (peek().kind === "keyword" && peek().keyword === "OR") {
      consume();
      const next = parseConjunction();
      if (!next.ok) return next;
      children.push(next.node);
    }
    if (children.length === 1) return { ok: true, node: children[0]! };
    return { ok: true, node: { kind: "or", children, pos: first.node.pos } };
  }

  function parseConjunction(): { ok: true; node: ExprNode } | RowPolicySqlError {
    const first = parseAtom();
    if (!first.ok) return first;
    const children: ExprNode[] = [first.node];
    while (peek().kind === "keyword" && peek().keyword === "AND") {
      consume();
      const next = parseAtom();
      if (!next.ok) return next;
      children.push(next.node);
    }
    if (children.length === 1) return { ok: true, node: children[0]! };
    return { ok: true, node: { kind: "and", children, pos: first.node.pos } };
  }

  function parseAtom(): { ok: true; node: ExprNode } | RowPolicySqlError {
    const tok = peek();
    if (tok.kind === "lparen") {
      consume();
      currentDepth += 1;
      if (currentDepth > maxDepth) maxDepth = currentDepth;
      if (currentDepth > ROW_POLICY_SQL_MAX_DEPTH) {
        return {
          ok: false,
          reason: "row_policy_limit_exceeded",
          position: tok.pos,
          detail: `paren_depth>${ROW_POLICY_SQL_MAX_DEPTH}`
        };
      }
      if (peek().kind === "rparen") {
        return { ok: false, reason: "row_policy_sql_syntax_error", position: tok.pos, detail: "empty_group" };
      }
      const inner = parseExpression();
      if (!inner.ok) return inner;
      if (peek().kind !== "rparen") {
        return { ok: false, reason: "row_policy_sql_syntax_error", position: peek().pos, detail: "expected_rparen" };
      }
      consume();
      currentDepth -= 1;
      return inner;
    }
    if (tok.kind === "keyword" && tok.keyword === "NOT") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: tok.pos, detail: "general_not_forbidden" };
    }
    return parseComparison();
  }

  function parseScalar(): { ok: true; value: RowPolicyScalar; type: "string" | "number" | "boolean"; pos: number } | RowPolicySqlError {
    const tok = peek();
    if (tok.kind === "string") {
      consume();
      return { ok: true, value: tok.value as string, type: "string", pos: tok.pos };
    }
    if (tok.kind === "number") {
      consume();
      return { ok: true, value: tok.value as number, type: "number", pos: tok.pos };
    }
    if (tok.kind === "boolean") {
      consume();
      return { ok: true, value: tok.value as boolean, type: "boolean", pos: tok.pos };
    }
    return { ok: false, reason: "row_policy_sql_syntax_error", position: tok.pos, detail: "expected_scalar" };
  }

  function parseComparison(): { ok: true; node: ExprNode } | RowPolicySqlError {
    const first = peek();
    if (first.kind !== "ident") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: first.pos, detail: "expected_field" };
    }
    consume();
    let field = String(first.value);

    // Optional qualified `source.field`
    if (peek().kind === "dot") {
      consume();
      const second = peek();
      if (second.kind !== "ident") {
        return { ok: false, reason: "row_policy_sql_syntax_error", position: second.pos, detail: "expected_qualified_field" };
      }
      consume();
      field = `${field}.${String(second.value)}`;
      // Reject 3-part names (schema.table.col)
      if (peek().kind === "dot") {
        return { ok: false, reason: "row_policy_sql_syntax_error", position: peek().pos, detail: "three_part_ident_forbidden" };
      }
    }

    // Reject function calls like lower(col)
    if (peek().kind === "lparen") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: peek().pos, detail: "function_call_forbidden" };
    }

    const opTok = peek();
    if (opTok.kind === "eq") {
      consume();
      const scalar = parseScalar();
      if (!scalar.ok) return scalar;
      totalValues += 1;
      if (totalValues > ROW_POLICY_SQL_MAX_TOTAL_VALUES) {
        return {
          ok: false,
          reason: "row_policy_limit_exceeded",
          position: scalar.pos,
          detail: `total_values>${ROW_POLICY_SQL_MAX_TOTAL_VALUES}`
        };
      }
      return {
        ok: true,
        node: {
          kind: "cmp",
          pos: first.pos,
          valueCount: 1,
          pred: { field, op: "eq", value: scalar.value }
        }
      };
    }

    let op: RowPolicyOp | null = null;
    if (opTok.kind === "keyword" && opTok.keyword === "IN") {
      consume();
      op = "in";
    } else if (opTok.kind === "keyword" && opTok.keyword === "NOT") {
      consume();
      const inTok = peek();
      if (inTok.kind !== "keyword" || inTok.keyword !== "IN") {
        return { ok: false, reason: "row_policy_sql_syntax_error", position: inTok.pos, detail: "expected_in_after_not" };
      }
      consume();
      op = "not_in";
    } else {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: opTok.pos, detail: "expected_operator" };
    }

    if (peek().kind !== "lparen") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: peek().pos, detail: "expected_list_lparen" };
    }
    const listPos = consume().pos;
    if (peek().kind === "rparen") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: listPos, detail: "empty_list_forbidden" };
    }

    const values: RowPolicyScalar[] = [];
    let expectedType: "string" | "number" | "boolean" | null = null;
    while (true) {
      const item = parseScalar();
      if (!item.ok) return item;
      if (expectedType === null) {
        expectedType = item.type;
      } else if (item.type !== expectedType) {
        return { ok: false, reason: "row_policy_type_mismatch", position: item.pos, detail: "mixed_list_types" };
      }
      values.push(item.value);
      if (values.length > ROW_POLICY_SQL_MAX_LIST_ITEMS) {
        return {
          ok: false,
          reason: "row_policy_limit_exceeded",
          position: item.pos,
          detail: `list_items>${ROW_POLICY_SQL_MAX_LIST_ITEMS}`
        };
      }
      totalValues += 1;
      if (totalValues > ROW_POLICY_SQL_MAX_TOTAL_VALUES) {
        return {
          ok: false,
          reason: "row_policy_limit_exceeded",
          position: item.pos,
          detail: `total_values>${ROW_POLICY_SQL_MAX_TOTAL_VALUES}`
        };
      }
      if (peek().kind === "comma") {
        consume();
        continue;
      }
      if (peek().kind === "rparen") {
        consume();
        break;
      }
      return { ok: false, reason: "row_policy_sql_syntax_error", position: peek().pos, detail: "expected_comma_or_rparen" };
    }

    return {
      ok: true,
      node: {
        kind: "cmp",
        pos: first.pos,
        valueCount: values.length,
        pred: { field, op, values }
      }
    };
  }

  const parsed = parseExpression();
  if (!parsed.ok) return parsed;

  if (peek().kind !== "eof") {
    return { ok: false, reason: "row_policy_sql_syntax_error", position: peek().pos, detail: "trailing_tokens" };
  }

  // Convert AST to OR-of-AND groups; reject any OR nested under AND (`row_policy_group_not_dnf`).
  const groups: RowPolicyV2Group[] = [];

  function collectAndLeaves(node: ExprNode, into: RowPolicyPredicateInput[]): RowPolicySqlError | null {
    if (node.kind === "cmp") {
      into.push(node.pred);
      return null;
    }
    if (node.kind === "and") {
      for (const child of node.children) {
        const err = collectAndLeaves(child, into);
        if (err) return err;
      }
      return null;
    }
    // node.kind === "or" under AND → forbidden multiplicative expansion.
    return {
      ok: false,
      reason: "row_policy_group_not_dnf",
      position: node.pos,
      detail: "or_nested_in_and"
    };
  }

  function collectOrGroups(node: ExprNode): RowPolicySqlError | null {
    if (node.kind === "or") {
      for (const child of node.children) {
        const err = collectOrGroups(child);
        if (err) return err;
      }
      return null;
    }
    const leaves: RowPolicyPredicateInput[] = [];
    const err = collectAndLeaves(node, leaves);
    if (err) return err;
    groups.push({ all_of: leaves });
    return null;
  }

  const dnfErr = collectOrGroups(parsed.node);
  if (dnfErr) return dnfErr;

  const canonical = canonicalizeRowPolicyV2({ version: 2, any_of: groups });
  return {
    ok: true,
    policy: canonical,
    valueCount: totalValues,
    maxDepth
  };
}

function typedScalarSortKey(value: RowPolicyScalar): string {
  if (typeof value === "string") return `s:${value}`;
  if (typeof value === "boolean") return `b:${value ? "1" : "0"}`;
  return `n:${Object.is(value, -0) ? "-0" : String(value)}`;
}

export function canonicalPredicateKey(pred: RowPolicyPredicateInput): string {
  const vals = pred.op === "eq"
    ? [pred.value === undefined ? "" : typedScalarSortKey(pred.value)]
    : (pred.values ?? []).map(typedScalarSortKey);
  return JSON.stringify([pred.field, pred.op, vals]);
}

export function canonicalGroupKey(group: RowPolicyV2Group): string {
  const sorted = [...group.all_of].map(canonicalPredicateKey).sort();
  return JSON.stringify(sorted);
}

/**
 * Spec §2 — deterministic canonical form:
 * - Within each AND group: sort leaves by `(field, op, typed value)` and exact-dedupe.
 * - Across OR groups: dedupe identical groups while preserving input display order.
 * - Does not distribute or flatten across groups.
 */
export function canonicalizeRowPolicyV2(policy: RowPolicyV2Shape): RowPolicyV2Shape {
  const seenGroups = new Set<string>();
  const outGroups: RowPolicyV2Group[] = [];

  for (const group of policy.any_of) {
    const keyed = group.all_of.map((pred) => ({ pred, key: canonicalPredicateKey(pred) }));
    keyed.sort((a, b) => a.key.localeCompare(b.key));
    const seenLeaves = new Set<string>();
    const leaves: RowPolicyPredicateInput[] = [];
    for (const item of keyed) {
      if (seenLeaves.has(item.key)) continue;
      seenLeaves.add(item.key);
      leaves.push(
        item.pred.op === "eq"
          ? { field: item.pred.field, op: "eq", value: item.pred.value }
          : { field: item.pred.field, op: item.pred.op, values: [...(item.pred.values ?? [])] }
      );
    }
    const gKey = JSON.stringify(leaves.map(canonicalPredicateKey));
    if (seenGroups.has(gKey)) continue;
    seenGroups.add(gKey);
    outGroups.push({ all_of: leaves });
  }

  return {
    version: 2,
    any_of: outGroups,
    ...(policy.template ? { template: policy.template } : {})
  };
}

/** Order-independent canonical digest for v2 structure (groups sorted by canonical key). */
export function rowPolicyV2CanonicalDigest(policy: RowPolicyV2Shape): string {
  const canonical = canonicalizeRowPolicyV2(policy);
  const groupKeys = canonical.any_of.map(canonicalGroupKey).sort();
  return createHash("sha256")
    .update(JSON.stringify({ v: 2, template: canonical.template ?? null, groups: groupKeys }))
    .digest("hex")
    .slice(0, 16);
}

/** Validate structured v2 input limits (same hard caps as SQL text). */
export function validateRowPolicyV2Limits(
  groups: ReadonlyArray<{ all_of: ReadonlyArray<RowPolicyPredicateInput> }>
): RowPolicySqlError | null {
  let totalValues = 0;
  for (let gIdx = 0; gIdx < groups.length; gIdx += 1) {
    const group = groups[gIdx]!;
    for (const pred of group.all_of) {
      if (pred.op === "eq") {
        if (typeof pred.value === "string" && utf8Bytes(pred.value) > ROW_POLICY_SQL_MAX_VALUE_BYTES) {
          return {
            ok: false,
            reason: "row_policy_limit_exceeded",
            groupIndex: gIdx + 1,
            detail: `value_bytes>${ROW_POLICY_SQL_MAX_VALUE_BYTES}`
          };
        }
        totalValues += 1;
      } else {
        const values = pred.values ?? [];
        if (values.length > ROW_POLICY_SQL_MAX_LIST_ITEMS) {
          return {
            ok: false,
            reason: "row_policy_limit_exceeded",
            groupIndex: gIdx + 1,
            detail: `list_items>${ROW_POLICY_SQL_MAX_LIST_ITEMS}`
          };
        }
        for (const v of values) {
          if (typeof v === "string" && utf8Bytes(v) > ROW_POLICY_SQL_MAX_VALUE_BYTES) {
            return {
              ok: false,
              reason: "row_policy_limit_exceeded",
              groupIndex: gIdx + 1,
              detail: `value_bytes>${ROW_POLICY_SQL_MAX_VALUE_BYTES}`
            };
          }
        }
        totalValues += values.length;
      }
      if (totalValues > ROW_POLICY_SQL_MAX_TOTAL_VALUES) {
        return {
          ok: false,
          reason: "row_policy_limit_exceeded",
          groupIndex: gIdx + 1,
          detail: `total_values>${ROW_POLICY_SQL_MAX_TOTAL_VALUES}`
        };
      }
    }
  }
  return null;
}

function isSafeRoundtripField(field: string): boolean {
  const parts = field.split(".");
  if (parts.length === 1) {
    return SAFE_IDENT.test(parts[0]!) && !RESERVED_KEYWORDS.has(parts[0]!.toUpperCase());
  }
  if (parts.length === 2) {
    return (
      SAFE_IDENT.test(parts[0]!) &&
      SAFE_IDENT.test(parts[1]!) &&
      !RESERVED_KEYWORDS.has(parts[0]!.toUpperCase()) &&
      !RESERVED_KEYWORDS.has(parts[1]!.toUpperCase())
    );
  }
  return false;
}

function isSafeRoundtripScalar(value: RowPolicyScalar): boolean {
  if (typeof value === "boolean") return true;
  if (typeof value === "string") {
    return utf8Bytes(value) <= ROW_POLICY_SQL_MAX_VALUE_BYTES;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Object.is(value, -0)) return false;
    const raw = String(value);
    return isSafeSqlNumberLiteral(raw).ok;
  }
  return false;
}

function formatSqlScalar(value: RowPolicyScalar): string {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Check whether a set of OR-of-AND groups (from v2 or legacy predicates) can be
 * losslessly converted to bounded SQL and parsed back to identical typed values.
 */
export function formatRowPolicyGroupsToSql(
  groups: ReadonlyArray<{ all_of: ReadonlyArray<RowPolicyPredicateInput> }>
): { ok: true; sql: string } | RowPolicySqlError {
  if (groups.length === 0) {
    return { ok: false, reason: "row_policy_predicates_required", detail: "empty_groups" };
  }
  const limitErr = validateRowPolicyV2Limits(groups);
  if (limitErr) return limitErr;

  const groupExprs: string[] = [];
  for (let gIdx = 0; gIdx < groups.length; gIdx += 1) {
    const group = groups[gIdx]!;
    if (group.all_of.length === 0) {
      return { ok: false, reason: "row_policy_predicates_required", groupIndex: gIdx + 1, detail: "empty_group" };
    }
    const parts: string[] = [];
    for (const pred of group.all_of) {
      if (!isSafeRoundtripField(pred.field)) {
        return {
          ok: false,
          reason: "row_policy_roundtrip_unavailable",
          groupIndex: gIdx + 1,
          detail: "unsafe_identifier_for_sql"
        };
      }
      if (pred.op === "eq") {
        if (pred.value === undefined || !isSafeRoundtripScalar(pred.value)) {
          return {
            ok: false,
            reason: "row_policy_roundtrip_unavailable",
            groupIndex: gIdx + 1,
            detail: "unsafe_scalar_for_sql"
          };
        }
        parts.push(`${pred.field} = ${formatSqlScalar(pred.value)}`);
      } else {
        const values = pred.values ?? [];
        if (values.length === 0) {
          return { ok: false, reason: "row_policy_values_invalid", groupIndex: gIdx + 1 };
        }
        const firstType = typeof values[0];
        for (const v of values) {
          if (typeof v !== firstType || !isSafeRoundtripScalar(v)) {
            return {
              ok: false,
              reason: "row_policy_roundtrip_unavailable",
              groupIndex: gIdx + 1,
              detail: typeof v !== firstType ? "mixed_list_types_for_sql" : "unsafe_scalar_for_sql"
            };
          }
        }
        const sqlOp = pred.op === "not_in" ? "NOT IN" : "IN";
        parts.push(`${pred.field} ${sqlOp} (${values.map(formatSqlScalar).join(", ")})`);
      }
    }
    const joined = parts.join(" AND ");
    groupExprs.push(groups.length > 1 && parts.length > 1 ? `(${joined})` : joined);
  }

  const sql = groupExprs.join(" OR ");
  if (utf8Bytes(sql) > ROW_POLICY_SQL_MAX_BYTES) {
    return {
      ok: false,
      reason: "row_policy_roundtrip_unavailable",
      detail: `sql_bytes>${ROW_POLICY_SQL_MAX_BYTES}`
    };
  }
  return { ok: true, sql };
}

/**
 * Determine whether a v2 policy can be losslessly represented as a legacy
 * single-group positive `predicates` array (only `eq` / `in`).
 * Used by both UI mode switching (E10) and controlled downgrade (SC-11 / SC-17).
 */
export function canConvertV2ToLegacyPredicates(
  policy: RowPolicyV2Shape
): { convertible: true; predicates: RowPolicyPredicateInput[] } | { convertible: false; reason: string } {
  if (policy.any_of.length !== 1) {
    return { convertible: false, reason: "multiple_or_groups" };
  }
  const group = policy.any_of[0]!;
  if (group.all_of.length === 0) {
    return { convertible: false, reason: "empty_group" };
  }
  for (const pred of group.all_of) {
    if (pred.op === "not_in") {
      return { convertible: false, reason: "contains_not_in" };
    }
  }
  return {
    convertible: true,
    predicates: group.all_of.map((p) =>
      p.op === "eq"
        ? { field: p.field, op: "eq", value: p.value }
        : { field: p.field, op: "in", values: [...(p.values ?? [])] }
    )
  };
}
