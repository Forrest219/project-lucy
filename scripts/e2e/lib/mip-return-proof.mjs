/**
 * Restricted recognizer for the fixed returns-proof conditional aggregates
 * (REQ-0331 A2). It recognizes exactly the pre-approved CASE shapes used by
 * the demo evidence verifier:
 *
 *   sum(case when <PRED> then superstore_orders.sales end)
 *   count(distinct case when <PRED> then superstore_orders.order_id end)
 *
 * where <PRED> is one of the three fixed predicate selections on the demo
 * fixture's superstore_returns table:
 *
 *   - legacy_return_row : superstore_returns.id is not null
 *   - active_return_row : superstore_returns.order_id is not null
 *                         and superstore_returns.is_deleted = 0
 *   - returned_flag     : superstore_returns.returned = '是'
 *
 * The recognizer is a token-level grammar over the whole expression string.
 * It never executes or evaluates input, ignores only whitespace between
 * tokens, matches SQL keywords/identifiers case-insensitively, preserves
 * string literals exactly (no de-quoting or whitespace loss), and rejects
 * everything else: ELSE branches, negated/inequality predicates, foreign
 * tables, extra tokens, comments, quoted identifiers and string injection.
 * The three predicates select the same returned subset on the fixed fixture;
 * callers still verify the resulting values against independent truth.
 */
export const RETURN_PREDICATE_IDS = Object.freeze({
  LEGACY_RETURN_ROW: "legacy_return_row",
  ACTIVE_RETURN_ROW: "active_return_row",
  RETURNED_FLAG: "returned_flag"
});

// Human-readable description of each approved predicate shape.
export const RETURN_PREDICATES = Object.freeze({
  legacy_return_row: "superstore_returns.id is not null",
  active_return_row:
    "superstore_returns.order_id is not null and superstore_returns.is_deleted = 0",
  returned_flag: "superstore_returns.returned = '是'"
});

const IDENT_START = /[A-Za-z_]/;
const IDENT_PART = /[A-Za-z0-9_]/;
const DIGIT = /[0-9]/;

function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === "'") {
      let j = i + 1;
      let closed = false;
      while (j < text.length) {
        if (text[j] === "'") {
          if (text[j + 1] === "'") { j += 2; continue; }
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) return null;
      // Keep the raw literal exactly; no de-quoting or whitespace loss.
      tokens.push({ type: "string", raw: text.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    if (IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < text.length && IDENT_PART.test(text[j])) j += 1;
      tokens.push({ type: "word", value: text.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (DIGIT.test(ch)) {
      let j = i + 1;
      while (j < text.length && DIGIT.test(text[j])) j += 1;
      tokens.push({ type: "number", value: text.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "." || ch === "=") {
      tokens.push({ type: "punct", value: ch });
      i += 1;
      continue;
    }
    // Backticks, double quotes, comparison operators, commas, comments, etc.
    return null;
  }
  return tokens;
}

function parseTokens(tokens) {
  let pos = 0;
  const atEnd = () => pos >= tokens.length;
  const peek = () => tokens[pos];
  const eatWord = (word) => {
    const token = tokens[pos];
    if (token && token.type === "word" && token.value === word) { pos += 1; return true; }
    return false;
  };
  const eatPunct = (punct) => {
    const token = tokens[pos];
    if (token && token.type === "punct" && token.value === punct) { pos += 1; return true; }
    return false;
  };
  const eatNumber = (value) => {
    const token = tokens[pos];
    if (token && token.type === "number" && token.value === value) { pos += 1; return true; }
    return false;
  };
  const eatQualified = (table, column) =>
    eatWord(table) && eatPunct(".") && eatWord(column);
  const eatNotNull = () => eatWord("is") && eatWord("not") && eatWord("null");

  let aggregate, kind, valueColumn;
  if (eatWord("sum")) {
    aggregate = "sum";
    kind = "returned_sales";
    valueColumn = "superstore_orders.sales";
  } else if (eatWord("count")) {
    aggregate = "count_distinct";
    kind = "returned_order_count";
    valueColumn = "superstore_orders.order_id";
  } else return null;
  if (!eatPunct("(")) return null;
  if (aggregate === "count_distinct" && !eatWord("distinct")) return null;
  if (!eatWord("case")) return null;
  if (!eatWord("when")) return null;
  if (!eatWord("superstore_returns") || !eatPunct(".")) return null;

  let predicate;
  if (eatWord("id")) {
    if (!eatNotNull()) return null;
    predicate = RETURN_PREDICATE_IDS.LEGACY_RETURN_ROW;
  } else if (eatWord("order_id")) {
    if (!eatNotNull()) return null;
    if (!eatWord("and")) return null;
    if (!eatQualified("superstore_returns", "is_deleted")) return null;
    if (!eatPunct("=")) return null;
    if (!eatNumber("0")) return null;
    predicate = RETURN_PREDICATE_IDS.ACTIVE_RETURN_ROW;
  } else if (eatWord("returned")) {
    if (!eatPunct("=")) return null;
    const token = peek();
    if (!token || token.type !== "string" || token.raw !== "'是'") return null;
    pos += 1;
    predicate = RETURN_PREDICATE_IDS.RETURNED_FLAG;
  } else return null;

  if (!eatWord("then")) return null;
  if (kind === "returned_sales") {
    if (!eatQualified("superstore_orders", "sales")) return null;
  } else if (!eatQualified("superstore_orders", "order_id")) return null;
  if (!eatWord("end")) return null;
  if (!eatPunct(")")) return null;
  if (!atEnd()) return null;
  return { kind, aggregate, valueColumn, predicate };
}

/**
 * Recognize one approved returns conditional aggregate.
 * Returns a frozen descriptor or `null` when the expression is not an exact
 * approved shape.
 */
export function recognizeReturnAggregate(expr) {
  if (typeof expr !== "string") return null;
  const text = expr.trim();
  if (!text) return null;
  const tokens = tokenize(text);
  if (!tokens || !tokens.length) return null;
  const parsed = parseTokens(tokens);
  if (!parsed) return null;
  return Object.freeze({
    kind: parsed.kind,
    aggregate: parsed.aggregate,
    valueColumn: parsed.valueColumn,
    predicate: parsed.predicate
  });
}
