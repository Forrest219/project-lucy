import { describe, expect, it } from "vitest";
import { DIALECT_MATRIX, validateAndRewriteScopedMeasureExpr } from "./scoped-expr-guard.js";

const visibleCols = new Map<string, ReadonlySet<string>>([
  ["orders", new Set(["amount", "status", "user_id", "created_at"])]
]);

describe("dialect-matrix (REQ-0137 §3.2.2)", () => {
  it("covers all 5 governed dialects for every function and CAST type", () => {
    const dialects = ["mysql", "postgres", "hive", "doris", "starrocks"] as const;
    expect(DIALECT_MATRIX.dialects).toEqual([...dialects]);

    for (const [fnName, spec] of Object.entries(DIALECT_MATRIX.functions)) {
      for (const d of dialects) {
        expect(["supported", "unsupported", "unproven"], `${fnName}.${d}`).toContain(
          spec.dialects[d]
        );
      }
    }
    for (const [typeName, spec] of Object.entries(DIALECT_MATRIX.castTypes)) {
      for (const d of dialects) {
        expect(["supported", "unsupported", "unproven"], `CAST ${typeName}.${d}`).toContain(
          spec.dialects[d]
        );
      }
    }
  });

  it("rejects unproven functions fail-closed across all 5 dialects (e.g. YEAR, MONTH)", () => {
    for (const d of DIALECT_MATRIX.dialects) {
      const res = validateAndRewriteScopedMeasureExpr("COUNT(YEAR(created_at))", {
        dialect: d,
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe(
          "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect"
        );
      }
    }
  });

  it("enforces Group B dialect-specific support accurately (IFNULL, NVL, DATE_TRUNC, CAST SIGNED/INT)", () => {
    // IFNULL: supported on mysql/doris/starrocks, unsupported on postgres/hive
    expect(
      validateAndRewriteScopedMeasureExpr("SUM(IFNULL(amount, 0))", {
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }).ok
    ).toBe(true);
    expect(
      validateAndRewriteScopedMeasureExpr("SUM(IFNULL(amount, 0))", {
        dialect: "postgres",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }).ok
    ).toBe(false);

    // NVL: supported on hive/doris/starrocks, unsupported on mysql/postgres
    expect(
      validateAndRewriteScopedMeasureExpr("SUM(NVL(amount, 0))", {
        dialect: "hive",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }).ok
    ).toBe(true);
    expect(
      validateAndRewriteScopedMeasureExpr("SUM(NVL(amount, 0))", {
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }).ok
    ).toBe(false);

    // CAST AS SIGNED: supported on mysql, unsupported on postgres/hive
    expect(
      validateAndRewriteScopedMeasureExpr("SUM(CAST(amount AS SIGNED))", {
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }).ok
    ).toBe(true);
    expect(
      validateAndRewriteScopedMeasureExpr("SUM(CAST(amount AS SIGNED))", {
        dialect: "postgres",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }).ok
    ).toBe(false);

    // CAST AS BIGINT: unsupported on mysql, supported on postgres/hive/doris/starrocks
    expect(
      validateAndRewriteScopedMeasureExpr("SUM(CAST(amount AS BIGINT))", {
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }).ok
    ).toBe(false);
    expect(
      validateAndRewriteScopedMeasureExpr("SUM(CAST(amount AS BIGINT))", {
        dialect: "postgres",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      }).ok
    ).toBe(true);
  });
});
