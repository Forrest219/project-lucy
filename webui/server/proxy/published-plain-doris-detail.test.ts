import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionInfo } from "../model.js";
import type { DetailGrainView } from "./detail-grain.js";

const state = vi.hoisted(() => ({
  connection: {} as ConnectionInfo, current: true, lease: true, sourcePresent: true,
  sql: "", compilerOk: true, compileCalls: [] as unknown[], reads: [] as unknown[][],
  rows: [[1, null, 1], [1, null, 1], [2, "value", 1]] as Array<Array<string | number | boolean | null>>,
  readFailure: false, revokeAfterCompile: false, changeAfterRead: false,
  source: { name: "t", table: "dm.orders", grain: ["id"],
    columns: [{ name: "id", type: "number" }, { name: "duplicate", type: "string" }], joins: [], measures: [] }
}));

vi.mock("../project.js", () => ({ readConnections: vi.fn(async () => [state.connection]) }));
vi.mock("./detail-grain.js", () => ({
  detailGrainViewIsCurrent: vi.fn(async () => state.current ? "current" : "stale"),
  publishedPlainDetailCompileSource: vi.fn(async () => state.sourcePresent ? state.source : null)
}));
vi.mock("../hive/compile-bridge.js", () => ({
  compileMysqlSemanticQuery: vi.fn(async (input: unknown) => {
    state.compileCalls.push(input);
    if (state.revokeAfterCompile) state.lease = false;
    return { ok: state.compilerOk, sql: state.sql, dialect: "mysql", columns: [], plan: {}, durationMs: 1 };
  })
}));
vi.mock("./detail-fetch-doris.js", () => ({
  readDorisDetailRows: vi.fn(async (...args: unknown[]) => {
    state.reads.push(args);
    if (state.readFailure) throw new Error("Catalog connection configuration changed");
    if (state.changeAfterRead) state.current = false;
    return { rows: state.rows };
  })
}));

import { readPublishedPlainDorisDetail } from "./published-plain-doris-detail.js";

const view = { projectRoot: "/test", executionSource: { connectionId: "c", sourceName: "t" } } as DetailGrainView;
const input = () => ({ view, query: { dimensions: [{ field: "t.id" }, { field: "t.duplicate" }], limit: 10 }, maxLimit: 10,
  expectedColumns: ["id", "duplicate", "_lucy_detail_count"], rawDetailCountAlias: "_lucy_detail_count",
  hasForcedPolicy: false, requiredPredicates: [], leaseCurrent: () => state.lease });

beforeEach(() => {
  state.connection = { id: "c", driver: "mysql", engine: "mysql", wireProtocol: "mysql", database: "hive.dw",
    host: "fixture", port: "9030", enabledTables: ["dm.orders"], schemas: ["dw", "dm"] };
  state.current = state.lease = state.sourcePresent = state.compilerOk = true;
  state.readFailure = state.revokeAfterCompile = state.changeAfterRead = false;
  state.compileCalls = []; state.reads = [];
  state.rows = [[1, null, 1], [1, null, 1], [2, "value", 1]];
  state.source.table = "dm.orders";
  state.sql = "SELECT t.id AS id, t.duplicate AS duplicate, COUNT(t.id) AS _lucy_detail_count FROM dm.orders AS t WHERE t.id >= 1 GROUP BY t.id, t.duplicate ORDER BY 1, 2 LIMIT 10";
});

describe("publication-bound plain Doris execution", () => {
  it.each(["hive.dm", "hive.dw"])("compiles and reads a duplicate/NULL multiset with legacy default %s", async (database) => {
    state.connection.database = database;
    const result = await readPublishedPlainDorisDetail(input());
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.payload.rows).toEqual(state.rows);
    expect(result.payload.totalRows).toBe(3);
    expect(result.payload.execution_adapter).toBe("lucy_doris_raw_detail");
    expect(result.payload.sql).not.toMatch(/COUNT\(|GROUP BY/i);
    expect(result.payload.sql).toContain("t.`duplicate` AS `duplicate`");
    expect(result.payload.sql).toContain("WHERE t.`id` >= 1");
    expect(state.reads[0]).toEqual(["/test", "c", result.payload.sql, 10, {
      catalog: "hive", expected: { host: "fixture", port: "9030", database, externalCatalogName: "hive" },
      leaseCurrent: expect.any(Function)
    }]);
  });

  it("uses the same checked SQL for explicit native Doris and does not SWITCH an external catalog", async () => {
    state.connection.engine = "doris"; state.connection.database = "chatbi";
    const result = await readPublishedPlainDorisDetail(input());
    expect(result.status).toBe("ok");
    expect(state.reads[0]?.[4]).toEqual({
      expected: { host: "fixture", port: "9030", database: "chatbi", externalCatalogName: null },
      leaseCurrent: expect.any(Function)
    });
    if (result.status === "ok") expect(result.payload.rows).toEqual(state.rows);
  });

  it("retains forced policy while preserving raw duplicate rows", async () => {
    const result = await readPublishedPlainDorisDetail({ ...input(), hasForcedPolicy: true,
      requiredPredicates: [{ expression: "t.id >= 1", sourceAlias: "t" }] });
    expect(result.status).toBe("ok");
    expect(state.reads).toHaveLength(1);
    expect(await readPublishedPlainDorisDetail({ ...input(), hasForcedPolicy: true,
      requiredPredicates: [{ expression: "t.id = 999", sourceAlias: "t" }] })).toEqual({ status: "unavailable" });
    expect(state.reads).toHaveLength(1);
  });

  it.each([
    (sql: string) => sql.replace("dm.orders", "dm.other"),
    (sql: string) => sql.replace("LIMIT 10", "LIMIT 11"),
    (sql: string) => sql.replace("COUNT(t.id)", "MAX(t.id)"),
    (sql: string) => sql.replace("t.id AS id", "t.id + 1 AS id")
  ])("cannot dispatch altered sources, limits, aggregates or projections", async (change) => {
    state.sql = change(state.sql);
    expect(await readPublishedPlainDorisDetail(input())).toEqual({ status: "unavailable" });
    expect(state.reads).toEqual([]);
  });

  it("returns unavailable for an enabled-set change on a supported family instead of grouped fallback", async () => {
    state.connection.enabledTables = ["dw.orders"];
    expect(await readPublishedPlainDorisDetail(input())).toEqual({ status: "unavailable" });
    expect(state.compileCalls).toEqual([]); expect(state.reads).toEqual([]);
  });

  it("does not promote ordinary MySQL or change unsupported semantic source planning", async () => {
    state.connection.database = "chatbi";
    expect(await readPublishedPlainDorisDetail(input())).toEqual({ status: "not_applicable" });
    state.connection.engine = "doris"; state.sourcePresent = false;
    expect(await readPublishedPlainDorisDetail(input())).toEqual({ status: "not_applicable" });
    expect(state.compileCalls).toEqual([]); expect(state.reads).toEqual([]);
  });

  it("refuses dispatch after lease revocation and discards rows after a publication change", async () => {
    state.revokeAfterCompile = true;
    expect(await readPublishedPlainDorisDetail(input())).toEqual({ status: "unavailable" });
    expect(state.reads).toEqual([]);
    state.revokeAfterCompile = false; state.lease = true; state.changeAfterRead = true;
    expect(await readPublishedPlainDorisDetail(input())).toEqual({ status: "unavailable" });
    expect(state.reads).toHaveLength(1);
  });

  it("does not leak failed reads or wrong-width rows into a successful response", async () => {
    state.readFailure = true;
    expect(await readPublishedPlainDorisDetail(input())).toEqual({ status: "unavailable" });
    state.readFailure = false; state.rows = [[1, null]];
    expect(await readPublishedPlainDorisDetail(input())).toEqual({ status: "unavailable" });
  });
});
