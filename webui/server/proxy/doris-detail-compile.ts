import { checkHiveSql, hiveExprEqual, parseHiveSql, tokenizeHiveSql, type HiveRequiredPredicate } from "../hive/ast-check.js";
import { compileMysqlSemanticQuery, type HiveCompileResult } from "../hive/compile-bridge.js";
import { quoteDorisCompiledIdentifiers } from "./doris-identifier-quoting.js";

type PlainSource = { name: string; table: string; grain: string[]; columns: Array<{ name: string; type: string }>; joins: []; measures: [] };
type Compile = (options: Parameters<typeof compileMysqlSemanticQuery>[0]) => Promise<HiveCompileResult>;

/** Compile only. Caller owns authorization, pinned publication, query admission,
 * partition guards, row-policy derivation and a second lease check at execution. */
export async function compileCheckedDorisDetail(input: {
  source: PlainSource;
  query: Record<string, unknown>;
  maxLimit: number;
  expectedColumns: readonly string[];
  /** Supplied by server policy, never by the calling agent. */
  requiredPredicates: readonly HiveRequiredPredicate[];
  hasForcedPolicy: boolean;
  /** Server-only: preserve the source multiset instead of grouping detail rows. */
  rawDetailCountAlias?: string;
  /** Comparison only. Upstream SQL is never executed by this reader. */
  requiredPlan?: string;
  compile?: Compile;
}): Promise<
  | { ok: true; sql: string; headers: string[] }
  | { ok: false; cause: "compile_rejected" }
> {
  /** REQ-0270 — compile failures share one allowlisted cause; no SQL/driver text. */
  const fail = { ok: false as const, cause: "compile_rejected" as const };
  if (!Number.isSafeInteger(input.maxLimit) || input.maxLimit < 1 || !input.expectedColumns.length
    || (input.hasForcedPolicy && !input.requiredPredicates.length)) return fail;
  const aliases = [...new Set([...input.expectedColumns, input.source.name])];
  const result = await (input.compile ?? compileMysqlSemanticQuery)({
    sources: [input.source], query: input.query,
    policy: { predefinedMeasuresOnly: false, maxLimit: input.maxLimit }
  });
  if (!result.ok || result.dialect !== "mysql") return fail;
  if (input.requiredPlan !== undefined && result.sql.trim() !== input.requiredPlan.trim()) return fail;
  let sql = quoteDorisCompiledIdentifiers(result.sql, aliases);
  if (!sql) return fail;
  if (input.rawDetailCountAlias) {
    sql = preserveDorisDetailRows(sql, input.rawDetailCountAlias);
    if (!sql) return fail;
  }
  const checked = checkHiveSql({
    sql, allowedPhysicalTables: [input.source.table], sourceAliasToPhysical: new Map([[input.source.name, input.source.table]]),
    maxLimit: input.maxLimit, requiredPredicates: input.requiredPredicates
  });
  if (!checked.ok || checked.unverifiedConstructs.length || checked.physicalTables.length !== 1
    || checked.outputColumns.length !== input.expectedColumns.length
    || checked.outputColumns.some((column, i) => column !== input.expectedColumns[i])) return fail;
  return { ok: true, sql, headers: checked.outputColumns };
}

/** Rewrite only the exact compiler-produced single-source detail adaptation.
 * Parse first, retain predicate/order/limit bytes, then recheck the final AST.
 * Business aggregates and arbitrary SQL never enter this conversion. */
export function preserveDorisDetailRows(sql: string, countAlias: string): string | null {
  const parsed = parseHiveSql(sql);
  const tokenized = tokenizeHiveSql(sql);
  if (!parsed.ok || !tokenized.ok) return null;
  const query = parsed.statement.query;
  const dimensions = query.select.slice(0, -1);
  const technical = query.select.at(-1);
  if (query.ctes.length || query.distinct || query.joins.length || query.having
    || query.from.kind !== "table" || !dimensions.length || !query.limit
    || dimensions.some(({ expr }) => expr.kind !== "column")
    || technical?.alias !== countAlias || technical.expr.kind !== "function"
    || technical.expr.name.toLowerCase() !== "count" || technical.expr.distinct
    || technical.expr.args.length !== 1 || technical.expr.args[0]?.kind !== "column"
    || !query.groupBy || query.groupBy.length !== dimensions.length
    || dimensions.some(({ expr }, i) => !hiveExprEqual(expr, query.groupBy![i]!))) return null;
  // Top-level spans come from the tokenizer, never regex/string search across literals.
  let depth = 0;
  let lastComma = -1;
  let from = -1;
  let group = -1;
  let tail = -1;
  for (const token of tokenized.tokens) {
    if (token.text === "(") depth += 1;
    else if (token.text === ")") depth -= 1;
    if (depth !== 0) continue;
    if (from < 0 && token.text === ",") lastComma = token.start;
    if (token.kind !== "keyword") continue;
    if (token.value === "from" && from < 0) from = token.start;
    if (token.value === "group") group = token.start;
    if (group >= 0 && (token.value === "order" || token.value === "limit") && tail < 0) tail = token.start;
  }
  if (lastComma < 0 || from < lastComma || group < from || tail < group
    || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(countAlias)) return null;
  return sql.slice(0, lastComma) + `, 1 AS \`${countAlias}\` `
    + sql.slice(from, group) + sql.slice(tail);
}
