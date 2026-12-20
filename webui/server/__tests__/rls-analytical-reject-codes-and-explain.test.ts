import { describe, expect, it } from "vitest";
import { buildInquiryFeedback, stringifyInquiryResponse } from "../proxy/inquiry-feedback.js";
import { validateAndPrepareProtectedLucyQueryArgs, validateProtectedLucyQueryArgs } from "../proxy/row-policy.js";
import { resolveRlsAnalyticalFlags } from "../proxy/scoped-sql-literal.js";

const visibleCols = new Map<string, ReadonlySet<string>>([
  ["orders", new Set(["amount", "cost", "region", "status"])]
]);

describe("REQ-0137 Task 6: reject codes, Kill-Switches, priority order & audit shape_mode (SC-12..SC-16)", () => {
  it("SC-12: registers all 5 new reject codes as category=input without retry_same_request", () => {
    const newCodes = [
      "invalid_arguments:lucy_query:measures_expr_unsafe_on_scoped",
      "invalid_arguments:lucy_query:measures_expr_function_unsupported_on_dialect",
      "invalid_arguments:lucy_query:filters_string_unsafe_on_scoped",
      "invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped",
      "invalid_arguments:lucy_query:filters_tree_unsafe_on_scoped"
    ] as const;

    for (const code of newCodes) {
      const fb = buildInquiryFeedback({ origin: "local", reason: code });
      expect(fb.category, code).toBe("input");
      expect(fb.userMessage.length).toBeGreaterThan(5);
      expect(fb.userAction).not.toContain("retry_same_request");

      const serialized = JSON.parse(
        stringifyInquiryResponse({ error: code, reason: code }, { origin: "local", reason: code })
      ) as { feedback?: { category?: string; userMessage?: string } };
      expect(serialized.feedback?.category).toBe("input");
      expect(serialized.feedback?.userMessage).toBe(fb.userMessage);
    }
  });

  it("SC-13: preserves byte-for-byte v0.43.0 rejection codes when all Kill-Switches default to false", () => {
    const offFlags = resolveRlsAnalyticalFlags({});
    expect(
      validateProtectedLucyQueryArgs(
        { measures: [{ name: "m", expr: "SUM(amount)" }] },
        { flags: offFlags, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
      )
    ).toBe("invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped");

    expect(
      validateProtectedLucyQueryArgs(
        { filters: ["region = 'EAST'"] },
        { flags: offFlags, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
      )
    ).toBe("invalid_arguments:lucy_query:filters_string_forbidden_on_scoped");

    expect(
      validateProtectedLucyQueryArgs(
        { filters: [{ or: [{ field: "region", op: "=", value: "EAST" }] }] },
        { flags: offFlags, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
      )
    ).toBe("row_policy_query_shape_forbidden");
  });

  it("SC-14: enforces §3.5.3 exact first-match-wins rejection priority order", () => {
    const allOn = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_EXPR_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED: "true",
      LUCY_RLS_PHASE0_A_PROVEN: "true",
      LUCY_RLS_PHASE0_B_PROVEN: "false"
    });

    // Priority #1 (raw sql) beats Priority #2 (joins) and Priority #9 (unsafe expr)
    expect(
      validateProtectedLucyQueryArgs(
        { sql: "SELECT 1", joins: [{}], measures: [{ name: "x", expr: "SLEEP(1)" }] },
        { flags: allOn, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
      )
    ).toBe("raw_query_forbidden");

    // Priority #2 (forbidden filter key `not`) beats Priority #5 (literal) and Priority #9 (expr)
    expect(
      validateProtectedLucyQueryArgs(
        {
          filters: [{ not: { field: "region", op: "=", value: "a\\b" } }],
          measures: [{ name: "x", expr: "SLEEP(1)" }]
        },
        { flags: allOn, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
      )
    ).toBe("row_policy_query_shape_forbidden");

    // Priority #5 (literal backslash) beats Priority #9 (unsafe expr)
    expect(
      validateProtectedLucyQueryArgs(
        {
          filters: [{ field: "region", op: "=", value: "a\\b" }],
          measures: [{ name: "x", expr: "SLEEP(1)" }]
        },
        { flags: allOn, visibleColumnsBySource: visibleCols, defaultSource: "orders" }
      )
    ).toBe("invalid_arguments:lucy_query:filters_literal_unsafe_on_scoped");

    // Conditional having bypass: denied unless BOTH havingEnabled AND phase0EProven
    expect(
      validateProtectedLucyQueryArgs(
        { having: "SUM(amount) > 10" },
        {
          flags: resolveRlsAnalyticalFlags({
            LUCY_RLS_CONTROLLED_HAVING_ENABLED: "true",
            LUCY_RLS_PHASE0_E_PROVEN: "false"
          })
        }
      )
    ).toBe("row_policy_query_shape_forbidden");
    expect(
      validateProtectedLucyQueryArgs(
        { having: "SUM(amount) > 10" },
        {
          flags: resolveRlsAnalyticalFlags({
            LUCY_RLS_CONTROLLED_HAVING_ENABLED: "true",
            LUCY_RLS_PHASE0_E_PROVEN: "true"
          })
        }
      )
    ).toBeUndefined();
  });

  it("SC-15: emits accurate audit shapeMode values for allowed and denied shapes", () => {
    const allOn = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_EXPR_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_STRING_ENABLED: "true",
      LUCY_RLS_PHASE0_A_PROVEN: "true",
      LUCY_RLS_PHASE0_B_PROVEN: "true"
    });

    const exprOk = validateAndPrepareProtectedLucyQueryArgs(
      { measures: [{ name: "m", expr: "SUM(amount)" }] },
      { flags: allOn, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(exprOk.ok && exprOk.shapeMode).toBe("expr_ast");

    const treeOk = validateAndPrepareProtectedLucyQueryArgs(
      { filters: [{ or: [{ field: "region", op: "=", value: "EAST" }] }] },
      { flags: allOn, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(treeOk.ok && treeOk.shapeMode).toBe("filters_tree");

    const strOk = validateAndPrepareProtectedLucyQueryArgs(
      { filters: ["region = 'EAST'"] },
      { flags: allOn, dialect: "mysql", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(strOk.ok && strOk.shapeMode).toBe("filters_string_normalized");

    const exprDeny = validateAndPrepareProtectedLucyQueryArgs(
      { measures: [{ name: "m", expr: "SUM(IF(status = 'PAID', amount, 0))" }] },
      { flags: allOn, dialect: "postgres", visibleColumnsBySource: visibleCols, defaultSource: "orders" }
    );
    expect(!exprDeny.ok && exprDeny.shapeMode).toBe("deny:expr_dialect_unsupported");
  });
});
