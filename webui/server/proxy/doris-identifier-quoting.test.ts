import { describe, expect, it } from "vitest";
import { checkHiveSql } from "../hive/ast-check.js";
import { quoteDorisCompiledIdentifiers } from "./doris-identifier-quoting.js";

describe("Doris compiler identifier quoting", () => {
  it("quotes qualified identifiers and trusted aliases while retaining existing quotes", () => {
    const sql = "SELECT orders.id AS id, orders.duplicate AS duplicate, orders.`update` AS `update`, COUNT(orders.id) AS _lucy_detail_count FROM app.orders AS orders GROUP BY orders.id, orders.duplicate, orders.`update` ORDER BY 1, 2, 3 LIMIT 10";
    expect(quoteDorisCompiledIdentifiers(sql, ["id", "duplicate", "update", "_lucy_detail_count", "orders"]))
      .toBe("SELECT orders.`id` AS `id`, orders.`duplicate` AS `duplicate`, orders.`update` AS `update`, COUNT(orders.`id`) AS `_lucy_detail_count` FROM app.`orders` AS `orders` GROUP BY orders.`id`, orders.`duplicate`, orders.`update` ORDER BY 1, 2, 3 LIMIT 10");
  });
  it("allows the separately checked simple subset and still rejects unauthorized sources", () => {
    const sql = quoteDorisCompiledIdentifiers("SELECT t.duplicate AS duplicate FROM app.orders AS t LIMIT 10", ["duplicate", "t"]);
    expect(sql).not.toBeNull();
    expect(checkHiveSql({ sql: sql!, allowedPhysicalTables: ["app.orders"], sourceAliasToPhysical: new Map([["t", "app.orders"]]), maxLimit: 10 }).ok).toBe(true);
    expect(checkHiveSql({ sql: sql!, allowedPhysicalTables: ["app.other"], sourceAliasToPhysical: new Map([["t", "app.orders"]]), maxLimit: 10 }).ok).toBe(false);
  });
  it("preserves literals and CAST types even when they match an output name", () => {
    const sql = "SELECT CAST(t.v AS DECIMAL(10, 2)) AS decimal, t.update AS update FROM s.t AS t WHERE t.v = 't.update AS update'";
    expect(quoteDorisCompiledIdentifiers(sql, ["decimal", "update", "t"]))
      .toBe("SELECT CAST(t.`v` AS DECIMAL(10, 2)) AS `decimal`, t.`update` AS `update` FROM s.`t` AS `t` WHERE t.`v` = 't.update AS update'");
  });
  it("rejects comments, semicolons, malformed expressions, and ambiguous aliases", () => {
    for (const s of ["SELECT t.a FROM t -- hello", "SELECT t.a FROM t /*x*/", "SELECT t.a FROM t; DROP TABLE t", "SELECT t.a FROM (t", "SELECT 'unterminated"]) {
      expect(quoteDorisCompiledIdentifiers(s, ["a"])).toBeNull();
    }
    expect(quoteDorisCompiledIdentifiers("SELECT t.a AS a FROM t", ["a", "A"])).toBeNull();
    expect(quoteDorisCompiledIdentifiers("SELECT t.a AS a FROM t", ["x`y"])).toBeNull();
  });
});
