import { describe, expect, it } from "vitest";
import {
  assertSafeLiteralInput,
  compileFilterTreeToSql,
  isCanonicalFilterTree,
  isSafeNumericToken,
  normalizeSqlDialect,
  resolveRlsAnalyticalFlags,
  sqlLikeLiteralForDialect,
  sqlLiteralForDialect,
  type CanonicalFilterTree
} from "./scoped-sql-literal.js";

describe("scoped-sql-literal (REQ-0137 Task 1)", () => {
  it("defaults all Kill-Switches and Phase 0 proof flags to false", () => {
    const flags = resolveRlsAnalyticalFlags({});
    expect(flags).toEqual({
      exprEnabled: false,
      filterTreeEnabled: false,
      filterStringEnabled: false,
      multiSourceJoinEnabled: false,
      phase0AProven: false,
      phase0BProven: false,
      phase0CProven: false,
      phase0DProven: false,
      havingEnabled: false,
      phase0EProven: false
    });
  });

  it("evaluates flags per-request from injected env", () => {
    const flags = resolveRlsAnalyticalFlags({
      LUCY_RLS_CONTROLLED_EXPR_ENABLED: "true",
      LUCY_RLS_CONTROLLED_FILTER_TREE_ENABLED: "TRUE",
      LUCY_RLS_PHASE0_A_PROVEN: "true",
      LUCY_RLS_PHASE0_B_PROVEN: "false"
    });
    expect(flags.exprEnabled).toBe(true);
    expect(flags.filterTreeEnabled).toBe(true);
    expect(flags.filterStringEnabled).toBe(false);
    expect(flags.phase0AProven).toBe(true);
    expect(flags.phase0BProven).toBe(false);
  });

  it("normalizes all 5 governed SQL dialects and maps unknown inputs safely", () => {
    expect(normalizeSqlDialect("rds-mysql")).toBe("mysql");
    expect(normalizeSqlDialect("PostgreSQL")).toBe("postgres");
    expect(normalizeSqlDialect("hiveserver2")).toBe("hive");
    expect(normalizeSqlDialect("doris")).toBe("doris");
    expect(normalizeSqlDialect("StarRocks")).toBe("starrocks");
    expect(normalizeSqlDialect("oracle")).toBe("unknown");
    expect(normalizeSqlDialect(undefined)).toBe("unknown");
  });

  it("rejects backslashes, control chars, LIKE wildcards, null in scalar/IN, and oversized numbers", () => {
    expect(assertSafeLiteralInput("a\\b", "=").ok).toBe(false);
    expect(assertSafeLiteralInput("abc\u0000def", "=").ok).toBe(false);
    expect(assertSafeLiteralInput("abc\ndef", "=").ok).toBe(false);
    expect(assertSafeLiteralInput("abc\u007f", "=").ok).toBe(false);
    expect(assertSafeLiteralInput("foo%bar", "contains").ok).toBe(false);
    expect(assertSafeLiteralInput("foo_bar", "starts_with").ok).toBe(false);
    expect(assertSafeLiteralInput("foo%bar", "ends_with").ok).toBe(false);
    expect(assertSafeLiteralInput(null, "=").ok).toBe(false);
    expect(assertSafeLiteralInput(null, "in").ok).toBe(false);
    expect(assertSafeLiteralInput("val", "is_null").ok).toBe(false);
    expect(assertSafeLiteralInput(undefined, "is_null").ok).toBe(true);
    expect(assertSafeLiteralInput(Number.POSITIVE_INFINITY, "=").ok).toBe(false);
    expect(isSafeNumericToken("1234567890123456789")).toBe(false); // 19 sig digits
    expect(isSafeNumericToken("123456789012345678")).toBe(true); // 18 sig digits
    expect(isSafeNumericToken("1".repeat(33))).toBe(false);
  });

  it("rejects single quotes when Phase 0B is unproven and escapes per-dialect when proven", () => {
    expect(
      assertSafeLiteralInput("O'Brien", "=", { dialect: "mysql", phase0BProven: false }).ok
    ).toBe(false);
    expect(
      assertSafeLiteralInput("O'Brien", "=", { dialect: "unknown", phase0BProven: true }).ok
    ).toBe(false);
    expect(
      assertSafeLiteralInput("O'Brien", "=", { dialect: "mysql", phase0BProven: true }).ok
    ).toBe(true);

    expect(sqlLiteralForDialect("O'Brien", "mysql", { phase0BProven: true })).toBe("'O''Brien'");
    expect(sqlLiteralForDialect("O'Brien", "postgres", { phase0BProven: true })).toBe("'O''Brien'");
    expect(sqlLiteralForDialect("O'Brien", "doris", { phase0BProven: true })).toBe("'O''Brien'");
    expect(sqlLiteralForDialect("O'Brien", "starrocks", { phase0BProven: true })).toBe("'O''Brien'");
    expect(sqlLiteralForDialect("O'Brien", "hive", { phase0BProven: true })).toBe("'O\\'Brien'");

    expect(() =>
      sqlLiteralForDialect("O'Brien", "mysql", { phase0BProven: false })
    ).toThrow("sql_literal_single_quote_unproven_dialect");
    expect(() =>
      sqlLikeLiteralForDialect("a%b", "contains", "mysql", { phase0BProven: true })
    ).toThrow("sql_like_literal_wildcard_forbidden");
  });

  it("compiles CanonicalFilterTree with guaranteed outer parentheses for OR groups", () => {
    const tree: CanonicalFilterTree = {
      __lucyCanonicalFilterTree: true,
      containsOr: true,
      leafCount: 2,
      maxDepth: 2,
      fields: ["orders.region", "orders.channel"],
      root: {
        kind: "group",
        op: "or",
        children: [
          { kind: "leaf", field: "orders.region", op: "=", value: "EAST" },
          { kind: "leaf", field: "orders.channel", op: "not_in", values: ["TEST", "DEV"] }
        ]
      }
    };
    expect(isCanonicalFilterTree(tree)).toBe(true);
    expect(isCanonicalFilterTree({ root: {} })).toBe(false);

    const compiled = compileFilterTreeToSql(tree, "mysql");
    expect(compiled).toBe("(orders.region = 'EAST' OR NOT (orders.channel IN ('TEST', 'DEV')))");
  });
});
