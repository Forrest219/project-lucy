import { checkHiveSql, type HiveRequiredPredicate } from "../hive/ast-check.js";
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
  compile?: Compile;
}): Promise<{ ok: true; sql: string; headers: string[] } | { ok: false }> {
  const fail = { ok: false as const };
  if (!Number.isSafeInteger(input.maxLimit) || input.maxLimit < 1 || !input.expectedColumns.length
    || (input.hasForcedPolicy && !input.requiredPredicates.length)) return fail;
  const aliases = [...new Set([...input.expectedColumns, input.source.name])];
  const result = await (input.compile ?? compileMysqlSemanticQuery)({
    sources: [input.source], query: input.query,
    policy: { predefinedMeasuresOnly: false, maxLimit: input.maxLimit }
  });
  if (!result.ok || result.dialect !== "mysql") return fail;
  const sql = quoteDorisCompiledIdentifiers(result.sql, aliases);
  if (!sql) return fail;
  const checked = checkHiveSql({
    sql, allowedPhysicalTables: [input.source.table], sourceAliasToPhysical: new Map([[input.source.name, input.source.table]]),
    maxLimit: input.maxLimit, requiredPredicates: input.requiredPredicates
  });
  if (!checked.ok || checked.unverifiedConstructs.length || checked.physicalTables.length !== 1
    || checked.outputColumns.length !== input.expectedColumns.length
    || checked.outputColumns.some((column, i) => column !== input.expectedColumns[i])) return fail;
  return { ok: true, sql, headers: checked.outputColumns };
}
