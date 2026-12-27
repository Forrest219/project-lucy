import { describe, expect, it } from "vitest";
import {
  compileFilterTreeToSql,
  resolveRlsAnalyticalFlags
} from "./scoped-sql-literal.js";
import { validateAndNormalizeScopedFilters } from "./scoped-filter-guard.js";

const visibleCols = new Map<string, ReadonlySet<string>>([
  ["orders", new Set(["region", "status", "amount", "channel", "dept_id"])]
]);

const allEnabled = resolveRlsAnalyticalFlags({
  LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
  LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED: "true",
  LUCY_RLS_PHASE0_A_PROVEN: "true",
  LUCY_RLS_PHASE0_B_PROVEN: "true"
});

const allOff = resolveRlsAnalyticalFlags({});

describe("scoped-filter-guard (REQ-0137 Task 3)", () => {
  it("preserves v0.43.0 rejection codes when all Kill-Switches are false", () => {
    const strRes = validateAndNormalizeScopedFilters(["region = 'EAST'"], {
      flags: allOff,
      dialect: "mysql",
      visibleColumnsBySource: visibleCols,
      defaultSource: "orders"
    });
    expect(strRes.ok).toBe(false);
    if (!strRes.ok) {
      expect(strRes.code).toBe("invalid_arguments:lucy_query:filters_string_forbidden_on_scoped");
    }

    const treeRes = validateAndNormalizeScopedFilters(
      [{ or: [{ field: "region", op: "=", value: "EAST" }] }],
      {
        flags: allOff,
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }
    );
    expect(treeRes.ok).toBe(false);
    if (!treeRes.ok) {
      expect(treeRes.code).toBe("row_policy_query_shape_forbidden");
    }
  });

  it("normalizes and compiles nested and/or filter trees with guaranteed outer parens", () => {
    const res = validateAndNormalizeScopedFilters(
      [
        {
          or: [
            { field: "region", op: "=", value: "EAST" },
            {
              and: [
                { field: "status", op: "in", values: ["PAID", "SHIPPED"] },
                { field: "channel", op: "not_in", values: ["TEST"] }
              ]
            }
          ]
        }
      ],
      {
        flags: allEnabled,
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.usedFilterTree).toBe(true);
      expect(res.trees).toHaveLength(1);
      const sql = compileFilterTreeToSql(res.trees[0]!, "mysql", { phase0BProven: true });
      expect(sql).toBe(
        "(orders.region = 'EAST' OR (orders.status IN ('PAID', 'SHIPPED') AND NOT (orders.channel IN ('TEST'))))"
      );
    }
  });

  it("fails closed on OR trees and OR strings when Phase 0A is unproven", () => {
    const flagsNo0A = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED: "true",
      LUCY_RLS_PHASE0_A_PROVEN: "false"
    });

    const treeRes = validateAndNormalizeScopedFilters(
      [{ or: [{ field: "region", op: "=", value: "EAST" }] }],
      { flags: flagsNo0A, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(treeRes.ok).toBe(false);
    if (!treeRes.ok) expect(treeRes.code).toBe("invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped");

    const strRes = validateAndNormalizeScopedFilters(
      ["region = 'EAST' OR status = 'PAID'"],
      { flags: flagsNo0A, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(strRes.ok).toBe(false);
    if (!strRes.ok) expect(strRes.code).toBe("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped");
  });

  it("normalizes controlled string filters into CanonicalFilterTree and rejects injections", () => {
    const okRes = validateAndNormalizeScopedFilters(
      ["(region = 'EAST' OR region = 'WEST') AND amount >= 100 AND status NOT IN ('CANCELLED')"],
      { flags: allEnabled, dialect: "postgres", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.usedFilterString).toBe(true);
      const sql = compileFilterTreeToSql(okRes.trees[0]!, "postgres", { phase0BProven: true });
      expect(sql).toBe(
        "((orders.region = 'EAST' OR orders.region = 'WEST') AND orders.amount >= 100 AND NOT (orders.status IN ('CANCELLED')))"
      );
    }

    const unsafeStrings = [
      "1 = 1",
      "TRUE",
      "NOT (region = 'EAST')",
      "region = status", // column-vs-column
      "UPPER(region) = 'EAST'", // function
      "region = 'EAST'; DROP TABLE orders",
      "region = 'EAST' -- comment",
      "region IN (SELECT region FROM orders)"
    ];
    for (const s of unsafeStrings) {
      const r = validateAndNormalizeScopedFilters([s], {
        flags: allEnabled,
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(r.ok, `expected rejection for: ${s}`).toBe(false);
      if (!r.ok) expect(r.code).toBe("invalid_arguments:lucy_query:filters_string_unsafe_on_scoped");
    }
  });

  it("enforces Priority #5 literal lexical pre-check for backslashes, wildcards, NULL in IN, and single quotes when 0B unproven", () => {
    const flagsNo0B = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED: "true",
      LUCY_RLS_PHASE0_A_PROVEN: "true",
      LUCY_RLS_PHASE0_B_PROVEN: "false"
    });

    const cases = [
      [{ field: "region", op: "=", value: "a\\b" }],
      [{ field: "region", op: "contains", value: "foo%bar" }],
      [{ field: "region", op: "in", values: [null] }],
      [{ field: "region", op: "=", value: "O'Brien" }],
      ["region = 'unclosed"],
      ["region = 'O''Brien'"]
    ];
    for (const c of cases) {
      const r = validateAndNormalizeScopedFilters(c, {
        flags: flagsNo0B,
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(r.ok, `expected literal rejection for: ${JSON.stringify(c)}`).toBe(false);
      if (!r.ok) expect(r.code).toBe("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped");
    }
  });

  it("returns identical rejection for hidden and unknown columns in both filter trees and filter strings", () => {
    const hiddenTree = validateAndNormalizeScopedFilters(
      [{ field: "secret_salary", op: "=", value: 100 }],
      { flags: allEnabled, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    const unknownTree = validateAndNormalizeScopedFilters(
      [{ field: "does_not_exist_99", op: "=", value: 100 }],
      { flags: allEnabled, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(hiddenTree.ok).toBe(false);
    expect(unknownTree.ok).toBe(false);
    if (!hiddenTree.ok && !unknownTree.ok) {
      expect(hiddenTree.code).toBe(unknownTree.code);
      expect(hiddenTree.internalReason).toBe(unknownTree.internalReason);
    }
  });
});
