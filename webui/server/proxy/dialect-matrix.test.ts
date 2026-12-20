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

  it("freezes DATE_TRUNC to the literal-unit-first canonical form (UAT 2026-12-20 KTX miscompile)", () => {
    // Supported dialects accept `DATE_TRUNC('month', created_at)` and rewrite columns.
    for (const dialect of ["postgres", "doris", "starrocks"] as const) {
      const ok = validateAndRewriteScopedMeasureExpr("COUNT(DATE_TRUNC('month', created_at))", {
        dialect,
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(ok.ok, dialect).toBe(true);
      if (ok.ok) {
        expect(ok.canonicalSql).toBe("COUNT(DATE_TRUNC('month', orders.created_at))");
      }
    }
    // Column-first argument order is rejected fail-closed (Priority #9) — never forwarded.
    for (const dialect of ["postgres", "doris", "starrocks"] as const) {
      const bad = validateAndRewriteScopedMeasureExpr("COUNT(DATE_TRUNC(created_at, 'month'))", {
        dialect,
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(bad.ok, dialect).toBe(false);
      if (!bad.ok) {
        expect(bad.code).toBe("invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped");
        expect(bad.internalReason).toBe("date_trunc_requires_literal_unit_first");
      }
    }
    // Unknown unit literal is rejected fail-closed too.
    const badUnit = validateAndRewriteScopedMeasureExpr("COUNT(DATE_TRUNC('fortnight', created_at))", {
      dialect: "doris",
      visibleColumnsBySource: visibleCols,
      defaultSource: "orders"
    });
    expect(badUnit.ok).toBe(false);
    // Unsupported dialects still return the dialect code for the canonical form.
    for (const dialect of ["mysql", "hive"] as const) {
      const unsupported = validateAndRewriteScopedMeasureExpr("COUNT(DATE_TRUNC('month', created_at))", {
        dialect,
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(unsupported.ok, dialect).toBe(false);
      if (!unsupported.ok) {
        expect(unsupported.code).toBe(
          "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect"
        );
      }
    }
  });

  it("keeps APPROX_COUNT_DISTINCT and NDV fail-closed on all 5 dialects (UAT 2026-12-20 HS2 4.0)", () => {
    // Hive (HS2 4.0) compiled APPROX_COUNT_DISTINCT but failed upstream with
    // hive_jdbc_internal during UAT on 2026-12-20, so the matrix is backfilled
    // to fail-closed; no dialect currently supports an approximate-distinct
    // aggregate in the controlled expr surface.
    for (const dialect of DIALECT_MATRIX.dialects) {
      const approx = validateAndRewriteScopedMeasureExpr("APPROX_COUNT_DISTINCT(user_id)", {
        dialect,
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(approx.ok, dialect).toBe(false);
      if (!approx.ok) {
        expect(approx.code, dialect).toBe(
          "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect"
        );
      }
      const ndv = validateAndRewriteScopedMeasureExpr("NDV(user_id)", {
        dialect,
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(ndv.ok, dialect).toBe(false);
    }
  });
});
