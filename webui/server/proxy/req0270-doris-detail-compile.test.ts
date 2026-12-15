/**
 * REQ-0270 · compile rejection carries allowlisted cause only.
 */
import { describe, expect, it } from "vitest";
import { compileCheckedDorisDetail } from "./doris-detail-compile.js";

const source = {
  name: "t",
  table: "app.orders",
  grain: ["id"],
  columns: [
    { name: "id", type: "number" },
    { name: "duplicate", type: "string" }
  ],
  joins: [] as [],
  measures: [] as []
};
const base = {
  source,
  query: { limit: 10 },
  maxLimit: 10,
  expectedColumns: ["id", "duplicate"],
  requiredPredicates: [],
  hasForcedPolicy: false
};
const compiler = (sql: string) => async () => ({
  ok: true as const,
  sql,
  dialect: "mysql",
  columns: [],
  plan: {},
  durationMs: 1
});

describe("REQ-0270 doris-detail-compile cause", () => {
  it("returns compile_rejected without embedding SQL or table names in the failure object", async () => {
    const result = await compileCheckedDorisDetail({
      ...base,
      compile: compiler("SELECT t.id AS id, t.duplicate AS duplicate FROM app.other AS t LIMIT 10")
    });
    expect(result).toEqual({ ok: false, cause: "compile_rejected" });
    expect(JSON.stringify(result)).not.toMatch(/orders|other|SELECT/i);
  });
});
