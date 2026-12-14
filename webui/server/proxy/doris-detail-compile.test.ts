import { describe, expect, it } from "vitest";
import { compileCheckedDorisDetail } from "./doris-detail-compile.js";
const source = { name: "t", table: "app.orders", grain: ["id"], columns: [{ name: "id", type: "number" }, { name: "duplicate", type: "string" }], joins: [] as [], measures: [] as [] };
const base = { source, query: { limit: 10 }, maxLimit: 10, expectedColumns: ["id", "duplicate"], requiredPredicates: [], hasForcedPolicy: false };
const compiler = (sql: string) => async () => ({ ok: true as const, sql, dialect: "mysql", columns: [], plan: {}, durationMs: 1 });
describe("checked Doris detail compilation", () => {
  it("quotes the reserved field then verifies the exact source, output and limit", async () => {
    const result = await compileCheckedDorisDetail({ ...base, compile: compiler("SELECT t.id AS id, t.duplicate AS duplicate FROM app.orders AS t LIMIT 10") });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.sql).toContain("t.`duplicate` AS `duplicate`");
  });
  it("requires server row predicates to remain in the final SQL", async () => {
    const policy = { ...base, hasForcedPolicy: true, requiredPredicates: [{ expression: "t.id = 42", sourceAlias: "t" }] };
    expect((await compileCheckedDorisDetail({ ...policy, compile: compiler("SELECT t.id AS id, t.duplicate AS duplicate FROM app.orders AS t WHERE t.id = 42 LIMIT 10") })).ok).toBe(true);
    expect((await compileCheckedDorisDetail({ ...policy, compile: compiler("SELECT t.id AS id, t.duplicate AS duplicate FROM app.orders AS t LIMIT 10") })).ok).toBe(false);
  });
  it("fails closed on a changed source, changed projection, excess limit or missing row policy proof", async () => {
    for (const sql of ["SELECT t.id AS id, t.duplicate AS duplicate FROM app.other AS t LIMIT 10", "SELECT t.id AS id FROM app.orders AS t LIMIT 10", "SELECT t.id AS id, t.duplicate AS duplicate FROM app.orders AS t LIMIT 11"]) {
      expect((await compileCheckedDorisDetail({ ...base, compile: compiler(sql) })).ok).toBe(false);
    }
    expect((await compileCheckedDorisDetail({ ...base, hasForcedPolicy: true, compile: compiler("SELECT t.id AS id, t.duplicate AS duplicate FROM app.orders AS t LIMIT 10") })).ok).toBe(false);
  });
});

describe("raw Doris detail multiset preservation", () => {
  const detail = {
    ...base, expectedColumns: ["id", "duplicate", "_lucy_detail_count"],
    rawDetailCountAlias: "_lucy_detail_count"
  };
  const sql = "SELECT t.id AS id, t.duplicate AS duplicate, COUNT(t.id) AS _lucy_detail_count FROM app.orders AS t WHERE t.id = 42 GROUP BY t.id, t.duplicate ORDER BY 1, 2 LIMIT 10";
  it("preserves rows only when the independently compiled SQL matches the full semantic plan", async () => {
    const compile = compiler(sql);
    expect((await compileCheckedDorisDetail({ ...detail, compile, requiredPlan: sql })).ok).toBe(true);
    for (const plan of [sql.replace("42", "43"), sql.replace("WHERE", "JOIN app.other x ON x.id=t.id WHERE")]) {
      expect((await compileCheckedDorisDetail({ ...detail, compile, requiredPlan: plan })).ok).toBe(false);
    }
  });
  it("removes grouping while retaining the enforced predicate, projection, order and limit", async () => {
    const result = await compileCheckedDorisDetail({ ...detail, hasForcedPolicy: true,
      requiredPredicates: [{ expression: "t.id = 42", sourceAlias: "t" }], compile: compiler(sql) });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.sql).not.toMatch(/GROUP BY|COUNT\(/i);
      expect(result.sql).toContain("1 AS `_lucy_detail_count`");
      expect(result.sql).toContain("WHERE t.`id` = 42");
      expect(result.sql).toContain("ORDER BY 1, 2 LIMIT 10");
      expect(result.headers).toEqual(detail.expectedColumns);
    }
  });
  it("cannot convert business aggregates, distinct, having, expressions or missing policy", async () => {
    for (const invalid of [
      sql.replace("COUNT(t.id)", "MAX(t.id)"),
      sql.replace("SELECT ", "SELECT DISTINCT "),
      sql.replace(" ORDER BY", " HAVING COUNT(t.id) > 1 ORDER BY"),
      sql.replace("t.id AS id", "t.id + 1 AS id"),
      sql.replace("GROUP BY t.id, t.duplicate", "GROUP BY t.id")
    ]) expect((await compileCheckedDorisDetail({ ...detail, compile: compiler(invalid) })).ok).toBe(false);
    expect((await compileCheckedDorisDetail({ ...detail, hasForcedPolicy: true,
      requiredPredicates: [{ expression: "t.id = 43", sourceAlias: "t" }], compile: compiler(sql) })).ok).toBe(false);
  });
  it("does not alter keywords inside filter literals", async () => {
    const result = await compileCheckedDorisDetail({ ...detail,
      compile: compiler(sql.replace("t.id = 42", "t.duplicate = 'GROUP BY ORDER BY, FROM'")) });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.sql).toContain("'GROUP BY ORDER BY, FROM'");
  });
});
