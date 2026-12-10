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
