/**
 * Hive partition predicate gate (execution-wave M2).
 *
 * Authority: docs/specs/lucy-20261030-hive-query-execution-spec.md HQ-D3–HQ-D8
 */

import {
  parseHiveSql,
  splitHiveConjuncts,
  unwrapHiveExpr,
  type HiveExpr,
  type HiveQuery,
  type HiveTableRef
} from "./ast-check.js";
import type { HivePartitionKey, HivePartitionProfile, HivePartitionStatus } from "./partition-profile.js";

export type HivePartitionGateReason =
  | "hive_partition_status_unknown"
  | "hive_partition_predicate_required"
  | "hive_partition_predicate_skip_level"
  | "hive_partition_sql_unparseable";

export type HivePartitionGateInput = {
  sql: string;
  profilesByPhysicalTable: Map<string, HivePartitionProfile>;
  ignoreMissingProfiles?: boolean;
};

export type HivePartitionGateResult =
  | { ok: true }
  | { ok: false; reason: HivePartitionGateReason; detail: string };

type ColumnMatcher = (expr: HiveExpr, keyName: string) => boolean;

const matchesColumnLeaf: ColumnMatcher = (expr, keyName) => {
  const node = unwrapHiveExpr(expr);
  return node.kind === "column" && node.parts.at(-1)?.toLowerCase() === keyName.toLowerCase();
};

function isConstantLiteral(expr: HiveExpr): boolean {
  const node = unwrapHiveExpr(expr);
  return node.kind === "literal" && node.literalType !== "null";
}

function allConstantLiterals(exprs: HiveExpr[]): boolean {
  return exprs.length > 0 && exprs.every(isConstantLiteral);
}

/** Spec §2.1: equality, IN (non-empty constants), or closed BETWEEN. */
export function conjunctBoundsPartitionKey(
  conjunct: HiveExpr,
  keyName: string,
  match: ColumnMatcher = matchesColumnLeaf
): boolean {
  const node = unwrapHiveExpr(conjunct);
  const bound = (expr: HiveExpr) => match(expr, keyName);
  if (node.kind === "binary" && (node.operator === "=" || node.operator === "==")) {
    return (bound(node.left) && isConstantLiteral(node.right)) || (bound(node.right) && isConstantLiteral(node.left));
  }
  if (node.kind === "in" && !node.negated) {
    return bound(node.operand) && allConstantLiterals(node.values);
  }
  if (node.kind === "between" && !node.negated) {
    return bound(node.operand) && isConstantLiteral(node.low) && isConstantLiteral(node.high);
  }
  return false;
}

function closedRangeSide(expr: HiveExpr, keyName: string, match: ColumnMatcher): "low" | "high" | null {
  const node = unwrapHiveExpr(expr);
  if (node.kind !== "binary" || (node.operator !== ">=" && node.operator !== "<=")) return null;
  if (match(node.left, keyName) && isConstantLiteral(node.right)) return node.operator === ">=" ? "low" : "high";
  if (match(node.right, keyName) && isConstantLiteral(node.left)) return node.operator === ">=" ? "high" : "low";
  return null;
}

type ScopedTable = {
  physicalTable: string;
  conjuncts: HiveExpr[];
  matchesColumn: ColumnMatcher;
};

function collectScopedTables(query: HiveQuery): ScopedTable[] {
  const tables: ScopedTable[] = [];
  const visited = new Set<HiveQuery>();
  const visit = (scope: HiveQuery, inherited: ReadonlyMap<string, HiveQuery>): void => {
    if (visited.has(scope)) return;
    visited.add(scope);
    const ctes = new Map(inherited);
    for (const cte of scope.ctes) ctes.set(cte.name.toLowerCase(), cte.query);
    const conjuncts = splitHiveConjuncts(scope.where);
    const refs = [scope.from, ...scope.joins.map((join) => join.ref)];
    const qualifier = (ref: HiveTableRef) => (ref.alias ?? (ref.kind === "table" ? ref.table : "")).toLowerCase();
    for (const ref of refs) {
      if (ref.kind === "subquery") {
        visit(ref.query, ctes);
        continue;
      }
      const cte = ref.database ? undefined : ctes.get(ref.table.toLowerCase());
      if (cte) {
        visit(cte, ctes);
        continue;
      }
      const physicalTable = ref.database ? `${ref.database}.${ref.table}` : ref.table;
      const name = qualifier(ref);
      const uniqueQualifier = refs.filter((other) => qualifier(other) === name).length === 1;
      tables.push({
        physicalTable,
        conjuncts,
        matchesColumn(expr, keyName) {
          if (!matchesColumnLeaf(expr, keyName)) return false;
          const node = unwrapHiveExpr(expr);
          if (node.kind !== "column") return false;
          const prefix = node.parts.slice(0, -1).join(".").toLowerCase();
          if (!prefix) return refs.length === 1;
          return (uniqueQualifier && prefix === name)
            || (!ref.alias && Boolean(ref.database) && prefix === physicalTable.toLowerCase()
              && refs.filter((other) => other.kind === "table" && !other.alias
                && other.table === ref.table && other.database === ref.database).length === 1);
        }
      });
    }
  };
  visit(query, new Map());
  return tables;
}

/**
 * HQ-D5: contiguous prefix from the leftmost key. Zero bounded levels → reject.
 * Skip-level (e.g. only p2) → reject.
 */
export function evaluatePartitionPrefix(
  keys: readonly HivePartitionKey[],
  conjuncts: readonly HiveExpr[],
  match: ColumnMatcher = matchesColumnLeaf
): { ok: true } | { ok: false; reason: HivePartitionGateReason; detail: string } {
  if (keys.length === 0) return { ok: true };

  const bounded = keys.map(({ name }) => {
    if (conjuncts.some((conjunct) => conjunctBoundsPartitionKey(conjunct, name, match))) return true;
    const sides = new Set(conjuncts.map((expr) => closedRangeSide(expr, name, match)));
    return sides.has("low") && sides.has("high");
  });

  let prefixLength = 0;
  while (prefixLength < bounded.length && bounded[prefixLength]) {
    prefixLength += 1;
  }

  for (let index = prefixLength; index < bounded.length; index += 1) {
    if (bounded[index]) {
      return {
        ok: false,
        reason: "hive_partition_predicate_skip_level",
        detail: `Partition key '${keys[index]!.name}' is constrained without a contiguous prefix from '${keys[0]!.name}'`
      };
    }
  }

  if (prefixLength === 0) {
    return {
      ok: false,
      reason: "hive_partition_predicate_required",
      detail: `Partitioned table requires a bounded predicate on at least '${keys[0]!.name}' before JDBC`
    };
  }

  return { ok: true };
}

export function checkHivePartitionGate(input: HivePartitionGateInput): HivePartitionGateResult {
  const parsed = parseHiveSql(input.sql);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: "hive_partition_sql_unparseable",
      detail: parsed.detail
    };
  }

  const tables = collectScopedTables(parsed.statement.query);
  if (tables.length === 0) {
    return { ok: false, reason: "hive_partition_status_unknown", detail: "No physical Hive table could be resolved" };
  }
  for (const { physicalTable: table, conjuncts, matchesColumn } of tables) {
    const profile = input.profilesByPhysicalTable.get(table);
    if (!profile) {
      if (input.ignoreMissingProfiles) continue;
      return {
        ok: false,
        reason: "hive_partition_status_unknown",
        detail: `No partition profile for physical table '${table}'`
      };
    }

    const status: HivePartitionStatus = profile.status;
    if (status === "unknown") {
      return {
        ok: false,
        reason: "hive_partition_status_unknown",
        detail: `Partition status for '${table}' is unknown; refusing query`
      };
    }
    if (status === "unpartitioned") continue;

    const prefix = evaluatePartitionPrefix(profile.keys, conjuncts, matchesColumn);
    if (!prefix.ok) {
      return { ok: false, reason: prefix.reason, detail: `${prefix.detail} (table '${table}')` };
    }
  }

  return { ok: true };
}
