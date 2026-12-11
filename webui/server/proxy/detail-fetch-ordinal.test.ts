import { describe, expect, it, vi } from "vitest";
import { buildFrozenOrdinalPageReader, frozenOrdinalOrder } from "./detail-fetch-ordinal.js";

const columns = [{ name: "pkg", type: "STRING", nullable: true }, { name: "amount", type: "DECIMAL(20,4)", nullable: true }];
const base = { source: ["hive", "app", "detail"] as const, predicate: "`dt` = '2026-11-03'",
  selection: [{ name: "pkg", responseField: "detail.pkg" }], orderColumns: columns };

describe("immutable full-row ordinal reader", () => {
  it("preserves equal projected rows, NULLs and duplicates across boundaries", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [[null, "1"], ["same", "2"]] })
      .mockResolvedValueOnce({ rows: [["same", "3"], ["same", "4"]] }).mockResolvedValueOnce({ rows: [] });
    const read = buildFrozenOrdinalPageReader({ ...base, query })!;
    const first = await read(null, 2);
    const second = await read(first.lastKey, 2);
    const last = await read(second.lastKey, 2);
    expect([...first.rows, ...second.rows]).toEqual([
      { "detail.pkg": null }, { "detail.pkg": "same" }, { "detail.pkg": "same" }, { "detail.pkg": "same" }
    ]);
    expect(first.end).toBe(false);
    expect(last.end).toBe(true);
    expect(query.mock.calls[0][0]).toContain("ROW_NUMBER() OVER");
    expect(query.mock.calls[0][0]).toContain("HEX(CAST(`pkg` AS STRING))");
    expect(query.mock.calls[1][0]).toContain("`_lucy_ordinal` > 2");
    expect(query.mock.calls[0][0]).not.toContain("GROUP BY");
  });
  it("keeps the same offset after a size failure and never drops fields", async () => {
    const query = vi.fn().mockResolvedValueOnce({ tooWide: true, fitRows: 1 }).mockResolvedValueOnce({ rows: [["value", "3"]] });
    const read = buildFrozenOrdinalPageReader({ ...base, query })!;
    expect(await read(["2"], 1000)).toMatchObject({ tooWide: true, fitRows: 1 });
    expect(await read(["2"], 1)).toMatchObject({ rows: [{ "detail.pkg": "value" }], lastKey: ["3"] });
    expect(query.mock.calls.every(([sql]) => sql.includes("`_lucy_ordinal` > 2"))).toBe(true);
  });
  it("rejects unsafe/unsupported cursors, incomplete rows and ordinal gaps", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [["value", "4"]] });
    const read = buildFrozenOrdinalPageReader({ ...base, query })!;
    for (const key of [["1 OR 1=1"], ["-1"], ["9007199254740992"], ["1", "2"]]) {
      expect(await read(key, 2)).toMatchObject({ unsupported: true });
    }
    expect(query).not.toHaveBeenCalled();
    expect(await read(["2"], 2)).toMatchObject({ uncertain: true, rows: [], end: false });
  });
  it("does not claim an order for floating, binary, complex or missing fields", () => {
    for (const type of ["DOUBLE", "FLOAT", "BINARY", "ARRAY<INT>", "MAP<STRING,INT>"]) {
      expect(frozenOrdinalOrder([{ name: "value", type, nullable: false }])).toBeNull();
    }
    expect(buildFrozenOrdinalPageReader({ ...base, orderColumns: columns.slice(1), query: vi.fn() })).toBeNull();
    expect(frozenOrdinalOrder(columns)).toEqual(["`pkg` IS NULL", "HEX(CAST(`pkg` AS STRING))", "`amount` IS NULL", "`amount`"]);
  });
});
