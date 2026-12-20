import { describe, expect, it } from "vitest";
import {
  DIALECT_MATRIX,
  EXPR_BLACKLIST_KEYWORDS,
  validateAndRewriteScopedMeasureExpr,
  validateScopedMeasureExprs
} from "./scoped-expr-guard.js";

const visibleCols = new Map<string, ReadonlySet<string>>([
  ["orders", new Set(["amount", "cost", "discount", "status", "user_id", "created_at", "qty"])]
]);

describe("scoped-expr-guard (REQ-0137 Task 2)", () => {
  it("allows and canonicalizes legal Group A aggregate & ratio expressions across all 5 dialects", () => {
    for (const dialect of DIALECT_MATRIX.dialects) {
      const res = validateAndRewriteScopedMeasureExpr(
        "ROUND(SUM(amount) / NULLIF(SUM(cost), 0), 2)",
        { dialect, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.canonicalSql).toBe("ROUND(SUM(orders.amount) / NULLIF(SUM(orders.cost), 0), 2)");
        expect(res.referencedSources).toEqual(["orders"]);
        expect(res.referencedColumns).toEqual(["orders.amount", "orders.cost"]);
      }
    }
  });

  it("allows CASE WHEN inside SUM, COUNT(*), COUNT(DISTINCT col), and CAST to DECIMAL/DATE", () => {
    const r1 = validateAndRewriteScopedMeasureExpr(
      "SUM(CASE WHEN status = 'PAID' THEN amount - discount ELSE 0 END)",
      { dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.canonicalSql).toBe(
        "SUM(CASE WHEN orders.status = 'PAID' THEN orders.amount - orders.discount ELSE 0 END)"
      );
    }

    const r2 = validateAndRewriteScopedMeasureExpr(
      "COUNT(DISTINCT user_id) / NULLIF(CAST(COUNT(*) AS DECIMAL(18, 4)), 0)",
      { dialect: "postgres", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(r2.ok).toBe(true);
  });

  it("returns identical rejection code & internalReason for hidden columns and unknown columns (no existence oracle)", () => {
    const hidden = validateAndRewriteScopedMeasureExpr("SUM(salary_secret)", {
      dialect: "mysql",
      visibleColumnsBySource: visibleCols,
      defaultSource: "orders"
    });
    const unknown = validateAndRewriteScopedMeasureExpr("SUM(nonexistent_xyz_col)", {
      dialect: "mysql",
      visibleColumnsBySource: visibleCols,
      defaultSource: "orders"
    });
    expect(hidden.ok).toBe(false);
    expect(unknown.ok).toBe(false);
    if (!hidden.ok && !unknown.ok) {
      expect(hidden.code).toBe("invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped");
      expect(unknown.code).toBe("invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped");
      expect(hidden.internalReason).toBe(unknown.internalReason);
    }
  });

  it("rejects SQL injection, subqueries, window functions, comments, semicolons, PG :: cast, and nested aggregates", () => {
    const attacks = [
      "SUM(amount); DROP TABLE orders",
      "SUM(amount) -- comment",
      "SUM(amount) /* comment */",
      "(SELECT SUM(amount) FROM orders)",
      "SUM(amount) OVER (PARTITION BY status)",
      "SUM(AVG(amount))",
      "amount + cost", // no top-level aggregate
      "COUNT(DISTINCT amount + cost)", // non-single-column COUNT DISTINCT
      "CAST('123' AS DECIMAL(10, 2)) + SUM(amount)", // CAST wrapping string literal
      "SUM(amount::DECIMAL)", // PG :: cast
      "GROUP_CONCAT(status)",
      "SLEEP(5) + SUM(amount)",
      "ROUND(SUM(amount), 9)", // ROUND scale > 6
      "COALESCE(SUM(amount))", // <2 args
      "SUM(CASE WHEN status IN ('A','B','C') THEN amount ELSE 0 END) FILTER (WHERE status = 'A')"
    ];
    for (const expr of attacks) {
      const res = validateAndRewriteScopedMeasureExpr(expr, {
        dialect: "mysql",
        visibleColumnsBySource: visibleCols,
        defaultSource: "orders"
      });
      expect(res.ok, `expected rejection for: ${expr}`).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped");
      }
    }
  });

  it("enforces Priority #9 (unsafe) before Priority #10 (dialect unsupported)", () => {
    // IF is unsupported on postgres, AND secret_col is hidden -> must return unsafe (Priority #9), not dialect unsupported!
    const res = validateAndRewriteScopedMeasureExpr("SUM(IF(status = 'PAID', secret_col, 0))", {
      dialect: "postgres",
      visibleColumnsBySource: visibleCols,
      defaultSource: "orders"
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped");
    }

    // With visible columns, IF on postgres returns Priority #10 dialect unsupported.
    const res2 = validateAndRewriteScopedMeasureExpr("SUM(IF(status = 'PAID', amount, 0))", {
      dialect: "postgres",
      visibleColumnsBySource: visibleCols,
      defaultSource: "orders"
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.code).toBe("invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect");
    }
  });

  it("enforces max 10 expr measures per query and blacklist coverage", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      name: `m${i}`,
      expr: "SUM(amount)"
    }));
    const res = validateScopedMeasureExprs(eleven, {
      dialect: "mysql",
      visibleColumnsBySource: visibleCols,
      defaultSource: "orders"
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped");
    }
    expect(EXPR_BLACKLIST_KEYWORDS.has("LATERAL")).toBe(true);
    expect(EXPR_BLACKLIST_KEYWORDS.has("QUALIFY")).toBe(true);
    expect(EXPR_BLACKLIST_KEYWORDS.has("TRY_CAST")).toBe(true);
  });
});
