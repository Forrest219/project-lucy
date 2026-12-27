import { describe, expect, it } from "vitest";
import {
  bindHiveQuerySources,
  buildHiveCompilerQuery,
  buildHiveMultiSourceForcedFilters,
  hiveScopeContradiction,
  normalizeHiveQueryArgs
} from "../hive/row-policy.js";
import { resolveRlsAnalyticalFlags } from "../proxy/scoped-sql-literal.js";
import { buildForcedFiltersPayload, type RowGrant } from "../proxy/row-policy.js";

const visibleCols = new Map<string, ReadonlySet<string>>([
  ["orders", new Set(["amount", "cost", "region", "status", "dept_id"])],
  ["budgets", new Set(["budget_amt", "cost_center", "region"])]
]);

function makeScopedGrant(sourceName: string, field: string, value: string): RowGrant {
  const pred = { sourceName, field, op: "eq" as const, value };
  return {
    kind: "scoped",
    digest: `digest_${sourceName}_${field}`,
    predicates: [pred],
    orArms: [[pred]]
  };
}

describe("Hive exit parity with REQ-0137 scoped analytical guards (Task 5)", () => {
  it("keeps v0.43.0 restrictions when LUCY_RLS_PHASE0_D_PROVEN=false even if other switches are true", () => {
    const flagsNo0D = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_EXPR_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED: "true",
      LUCY_RLS_PHASE0_A_PROVEN: "true",
      LUCY_RLS_PHASE0_D_PROVEN: "false"
    });

    const exprRes = normalizeHiveQueryArgs(
      { measures: [{ name: "margin", expr: "SUM(amount) / NULLIF(SUM(cost), 0)" }] },
      { flags: flagsNo0D, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(exprRes).toEqual({
      ok: false,
      reason: "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped"
    });

    const treeRes = normalizeHiveQueryArgs(
      {
        measures: ["orders.total_amount"],
        filters: [{ or: [{ field: "orders.region", op: "=", value: "EAST" }] }]
      },
      { flags: flagsNo0D, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(treeRes).toEqual({
      ok: false,
      reason: "row_policy_query_shape_forbidden"
    });
  });

  it("normalizes expr + CanonicalFilterTree and compiles Hive compiler query with KTX alias rewriting when Phase 0D proven", () => {
    const flagsAllOn = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_EXPR_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED: "true",
      LUCY_RLS_PHASE0_A_PROVEN: "true",
      LUCY_RLS_PHASE0_B_PROVEN: "true",
      LUCY_RLS_PHASE0_D_PROVEN: "true"
    });

    const norm = normalizeHiveQueryArgs(
      {
        measures: [{ name: "nvl_sum", expr: "SUM(NVL(amount, 0))" }],
        filters: [
          {
            or: [
              { field: "orders.region", op: "=", value: "EAST" },
              { field: "orders.status", op: "not_in", values: ["CANCELLED"] }
            ]
          }
        ]
      },
      { flags: flagsAllOn, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(norm.ok).toBe(true);
    if (!norm.ok) return;

    const bound = bindHiveQuerySources(norm.request, {
      sourceNameByLogicalName: new Map([["orders", "finance_orders"]])
    });
    expect(bound.ok).toBe(true);
    if (!bound.ok) return;

    const forced = buildHiveMultiSourceForcedFilters([
      {
        grant: makeScopedGrant("orders", "dept_id", "FIN"),
        logicalSourceName: "orders",
        ktxSourceName: "finance_orders"
      }
    ]);
    expect(forced.ok).toBe(true);
    if (!forced.ok) return;

    const assembled = buildHiveCompilerQuery({
      request: norm.request,
      bindings: bound.bindings,
      forced: forced.forced,
      maxLimit: 100
    });
    expect(assembled.ok).toBe(true);
    if (!assembled.ok) return;

    expect(assembled.query.measures).toEqual([
      { name: "nvl_sum", expr: "SUM(NVL(finance_orders.amount, 0))" }
    ]);
    expect(assembled.query.filters).toEqual([
      "(finance_orders.dept_id = 'FIN')",
      "(finance_orders.region = 'EAST' OR NOT (finance_orders.status IN ('CANCELLED')))"
    ]);
  });

  it("rejects Hive-unsupported functions (e.g. IFNULL) with dialect unsupported code and supports dual Mode B forced predicates", () => {
    const flagsAllOn = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_EXPR_ENABLED: "true",
      LUCY_RLS_PHASE0_D_PROVEN: "true"
    });

    const badFn = normalizeHiveQueryArgs(
      { measures: [{ name: "x", expr: "SUM(IFNULL(amount, 0))" }] },
      { flags: flagsAllOn, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(badFn).toEqual({
      ok: false,
      reason: "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect"
    });

    const dualForced = buildHiveMultiSourceForcedFilters([
      {
        grant: makeScopedGrant("orders", "dept_id", "FIN"),
        logicalSourceName: "orders",
        ktxSourceName: "finance_orders"
      },
      {
        grant: makeScopedGrant("budgets", "cost_center", "CC01"),
        logicalSourceName: "budgets",
        ktxSourceName: "finance_budgets"
      }
    ]);
    expect(dualForced.ok).toBe(true);
    if (!dualForced.ok) return;
    expect(dualForced.forced.filters).toEqual([
      "(finance_orders.dept_id = 'FIN')",
      "(finance_budgets.cost_center = 'CC01')"
    ]);
    expect(dualForced.forced.requiredPredicates).toEqual([
      { expression: "(finance_orders.dept_id = 'FIN')", sourceAlias: "finance_orders" },
      { expression: "(finance_budgets.cost_center = 'CC01')", sourceAlias: "finance_budgets" }
    ]);
  });

  it("detects scope contradiction on normalized CanonicalFilterTree in Hive path", () => {
    const flagsAllOn = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
      LUCY_RLS_PHASE0_A_PROVEN: "true",
      LUCY_RLS_PHASE0_D_PROVEN: "true"
    });
    const norm = normalizeHiveQueryArgs(
      {
        measures: ["orders.total_amount"],
        filters: [
          {
            or: [
              { field: "orders.dept_id", op: "=", value: "HR" },
              { field: "orders.dept_id", op: "=", value: "OPS" }
            ]
          }
        ]
      },
      { flags: flagsAllOn, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(norm.ok).toBe(true);
    if (!norm.ok) return;

    const forcedPayload = buildForcedFiltersPayload(
      makeScopedGrant("orders", "dept_id", "FIN"),
      "orders"
    );
    expect(hiveScopeContradiction(norm.request, forcedPayload)).toBe(true);
  });
});
