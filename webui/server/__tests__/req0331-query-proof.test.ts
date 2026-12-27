import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../catalog-yaml-cache.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../catalog-yaml-cache.js")>();
  return { ...actual, readCatalogYaml: vi.fn() };
});
vi.mock("../paths.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../paths.js")>();
  return { ...actual, loadContentPaths: vi.fn(async () => ({ semanticLayer: "/semantic" })) };
});

import { readCatalogYaml } from "../catalog-yaml-cache.js";
import {
  loadSourceFieldFacts,
  planVerifiedDenialQueryExamples,
  sourceFactKey,
  verifyCandidateQueryArgs,
  type QuerySourceRef,
  type SourceFieldFacts
} from "../proxy/query-recovery.js";

const candidate: QuerySourceRef = {
  connectionId: "demo-mysql",
  schema: "dataforai",
  sourceName: "superstore_orders"
};

const facts: SourceFieldFacts = {
  columns: ["sales", "profit", "region", "order_date", "order_id"],
  numericColumns: ["sales", "profit"],
  measures: ["total_sales", "order_count"],
  segments: ["active_rows"]
};

const noExclusions: ReadonlySet<string> = new Set();
const factsByCandidate = () => new Map([[sourceFactKey(candidate), facts]]);

function verify(
  originalArgs: Record<string, unknown>,
  overrides: {
    facts?: SourceFieldFacts | undefined;
    excluded?: ReadonlySet<string> | "unavailable";
    candidate?: QuerySourceRef;
  } = {}
) {
  return verifyCandidateQueryArgs({
    originalArgs,
    candidate: overrides.candidate ?? candidate,
    facts: "facts" in overrides ? overrides.facts : facts,
    excluded: "excluded" in overrides ? overrides.excluded : noExclusions
  });
}

beforeEach(() => {
  vi.mocked(readCatalogYaml).mockReset();
});

describe("REQ-0331 C query argument proof", () => {
  it("fails closed when exposure decisions or facts are missing", () => {
    // Missing/undefined exclusion set must not be treated as an empty deny list.
    expect(verify({ measures: ["total_sales"] }, { excluded: undefined as never })).toEqual({
      ok: false,
      reason: "exposure"
    });
    expect(verify({ measures: ["total_sales"] }, { excluded: "unavailable" })).toEqual({
      ok: false,
      reason: "exposure"
    });
    expect(verify({ measures: ["total_sales"] }, { facts: undefined })).toEqual({
      ok: false,
      reason: "exposure"
    });
    // Missing map key in plan (e.g. snapshot load failure returned an empty map).
    expect(
      planVerifiedDenialQueryExamples({
        originalArgs: { measures: ["total_sales"] },
        candidates: [candidate],
        factsBySource: factsByCandidate()
      })
    ).toEqual({ examples: [], notes: [], failedCandidates: 1, complex: false });
    expect(
      planVerifiedDenialQueryExamples({
        originalArgs: { measures: ["total_sales"] },
        candidates: [candidate],
        factsBySource: factsByCandidate(),
        exclusionsBySource: new Map()
      })
    ).toEqual({ examples: [], notes: [], failedCandidates: 1, complex: false });
    // Explicit exclusions still allow a clean example.
    const planned = planVerifiedDenialQueryExamples({
      originalArgs: { measures: ["total_sales"] },
      candidates: [candidate],
      factsBySource: factsByCandidate(),
      exclusionsBySource: new Map([[sourceFactKey(candidate), noExclusions]])
    });
    expect(planned.examples).toHaveLength(1);
    expect(planned.examples[0]!.args).toEqual({
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      measures: ["superstore_orders.total_sales"]
    });
  });

  it("rejects unknown, conflicting or non-string query arguments instead of passing them through", () => {
    expect(verify({ measures: ["total_sales"], options: { timezone: "UTC" } })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ measures: ["total_sales"], where: "region = 'East'" })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ measures: ["total_sales"], limit: "50" })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ connectionId: "other-project", measures: ["total_sales"] })).toEqual({
      ok: false,
      reason: "source_conflict"
    });
    expect(verify({ connectionId: 42, measures: ["total_sales"] })).toEqual({
      ok: false,
      reason: "source_conflict"
    });
    expect(
      verify({ connectionId: "demo-mysql", connection: "other-project", measures: ["total_sales"] })
    ).toEqual({ ok: false, reason: "source_conflict" });
    expect(verify({ source: "other_table", measures: ["total_sales"] })).toEqual({
      ok: false,
      reason: "source_conflict"
    });
    expect(verify({ table: 7, measures: ["total_sales"] })).toEqual({
      ok: false,
      reason: "source_conflict"
    });
    const ok = verify({
      connectionId: "DEMO-MYSQL",
      source: "dataforai.superstore_orders",
      where: "",
      limit: 25,
      measures: ["total_sales"]
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.args).toEqual({
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        limit: 25,
        measures: ["superstore_orders.total_sales"]
      });
    }
    expect(verify({ measures: ["total_sales"], order_by: [{ field: "region" }], orderBy: [{ field: "profit" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
  });

  it("supports explicit SUM(single numeric column) while preserving object name and rejecting other expressions", () => {
    const objectSum = verify({
      measures: [{ expr: "SUM(Sales)", name: "总销售额" }]
    });
    expect(objectSum.ok).toBe(true);
    if (objectSum.ok) {
      expect(objectSum.args.measures).toEqual([
        { expr: "SUM(superstore_orders.sales)", name: "总销售额" }
      ]);
      expect(objectSum.corrections).toEqual([{ from: "Sales", to: "sales" }]);
    }

    const stringSum = verify({ measures: ["SUM(Sales)"] });
    expect(stringSum.ok).toBe(true);
    if (stringSum.ok) {
      expect(stringSum.args.measures).toEqual(["SUM(superstore_orders.sales)"]);
    }

    const qualifiedSum = verify({ measures: ["SUM(dataforai.superstore_orders.Sales)"] });
    expect(qualifiedSum.ok).toBe(true);
    if (qualifiedSum.ok) {
      expect(qualifiedSum.args.measures).toEqual(["SUM(dataforai.superstore_orders.sales)"]);
    }

    // Bare object measure without expression cannot be converted into a string
    // without losing its name; unknown options must not be dropped either.
    expect(verify({ measures: [{ name: "total_sales" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ measures: [{ expr: "total_sales", name: "总额", agg: "sum" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ measures: [{ expr: "total_sales + 1" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    // Object measure keeps its shape/name when the expression is a plain ref.
    const objectRef = verify({ measures: [{ expr: "total_sales", name: "总额" }] });
    expect(objectRef.ok).toBe(true);
    if (objectRef.ok) {
      expect(objectRef.args.measures).toEqual([
        { expr: "superstore_orders.total_sales", name: "总额" }
      ]);
    }

    // SUM requires numeric metadata and a unique declared column.
    expect(
      verify({ measures: ["SUM(Sales)"] }, { facts: { ...facts, numericColumns: undefined } })
    ).toEqual({ ok: false, reason: "unverified_field" });
    expect(verify({ measures: ["SUM(Region)"] })).toEqual({
      ok: false,
      reason: "unverified_field"
    });
    expect(
      verify(
        { measures: ["SUM(SALES)"] },
        { facts: { ...facts, columns: ["Sales", "sales"], numericColumns: ["Sales", "sales"] } }
      )
    ).toEqual({ ok: false, reason: "unverified_field" });
    expect(
      verify({ measures: ["SUM(Sales)"] }, { excluded: new Set(["sales"]) })
    ).toEqual({ ok: false, reason: "exposure" });
    for (const expr of [
      "SUM(sales) + 1",
      "AVG(sales)",
      "SUM(sales, profit)",
      "SUM(SUM(sales))",
      "SUM(DISTINCT sales)",
      "SUM(sales) OVER ()"
    ]) {
      expect(verify({ measures: [{ expr, name: "x" }] })).toEqual({
        ok: false,
        reason: "complex_expression"
      });
    }
  });

  it("validates dimension/order_by objects and only accepts validated aliases", () => {
    const ok = verify({
      dimensions: [{ field: "Region", name: "地区" }],
      order_by: [{ field: "地区", direction: "asc" }]
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.args.dimensions).toEqual([
        { field: "superstore_orders.region", name: "地区" }
      ]);
      expect(ok.args.order_by).toEqual([{ field: "地区", direction: "asc" }]);
    }

    expect(verify({ dimensions: [{ field: "region", alias: "地区" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ dimensions: [{ field: "region", format: "upper" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ dimensions: [{ field: "order_date", name: "月份", granularity: "month" }], order_by: [{ field: "月份" }] })).toEqual({
      ok: false,
      reason: "unverified_field"
    });
    expect(
      verify({
        dimensions: [
          { field: "region", name: "地区" },
          { field: "profit", name: "地区" }
        ],
        order_by: [{ field: "地区" }]
      })
    ).toEqual({ ok: false, reason: "unverified_field" });
    expect(verify({ dimensions: [{ field: "region" }], order_by: [{ field: "未知别名" }] })).toEqual({
      ok: false,
      reason: "unverified_field"
    });
    expect(verify({ order_by: [{ field: "region", nulls: "last" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ order_by: [{ field: "region", direction: "up" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
  });

  it("accepts only well-formed structured filters and rejects unknown nesting/ops/keys", () => {
    const ok = verify({
      filters: [
        { field: "Region", op: "eq", value: "East" },
        { and: [{ field: "profit", op: "gte", value: 0 }] }
      ]
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.args.filters).toEqual([
        { field: "superstore_orders.region", op: "eq", value: "East" },
        { and: [{ field: "superstore_orders.profit", op: "gte", value: 0 }] }
      ]);
    }

    const single = verify({ filters: { field: "region", op: "contains", value: "东" } });
    expect(single.ok).toBe(true);

    expect(verify({ filters: "region = 'East'" })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ filters: [{ field: "region", op: "regex", value: ".*" }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ filters: [{ field: "region", op: "eq", value: "East", extra: 1 }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ filters: [{ field: "region", op: "eq", value: "East", values: ["East"] }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(
      verify({
        filters: [{ and: [{ field: "region", op: "eq", value: "East" }], or: [{ field: "profit", op: "gt", value: 0 }] }]
      })
    ).toEqual({ ok: false, reason: "complex_expression" });
    expect(
      verify({
        filters: [{ and: [{ field: "region", op: "eq", value: "East" }], field: "profit" }]
      })
    ).toEqual({ ok: false, reason: "complex_expression" });
    expect(verify({ filters: [{ and: [] }] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(verify({ filters: [[{ field: "region", op: "eq", value: "East" }]] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
    expect(
      verify({ filters: [{ and: [[{ field: "region", op: "eq", value: "East" }]] }] })
    ).toEqual({ ok: false, reason: "complex_expression" });
    expect(verify({ filters: ["region = 'East'"] })).toEqual({
      ok: false,
      reason: "complex_expression"
    });
  });

  it("loads field declarations only from exact connection/schema-bound files and exact table keys", async () => {
    vi.mocked(readCatalogYaml).mockImplementation(async (filePath: string) => {
      if (filePath.endsWith("/_schema/public.yaml")) {
        return {
          tables: {
            orders: {
              columns: [
                { name: "sales", type: "number" },
                { name: "region", type: "string" },
                { name: "discount", type: "decimal(10,2)" }
              ],
              measures: [{ name: "total_sales", expr: "sum(sales)" }],
              segments: [{ name: "active" }]
            },
            other_orders: { columns: [{ name: "secret_col", type: "number" }] }
          }
        };
      }
      if (filePath.endsWith("/conn/orders.yaml")) {
        return {
          columns: [
            { name: "order_id", type: "string" },
            { name: "row_id", type: "number" }
          ]
        };
      }
      return undefined;
    });

    const source: QuerySourceRef = {
      connectionId: "conn",
      schema: "public",
      sourceName: "orders"
    };
    const loaded = await loadSourceFieldFacts([source]);
    const loadedFacts = loaded.get(sourceFactKey(source))!;
    expect(loadedFacts.columns).toEqual(
      expect.arrayContaining(["order_id", "row_id", "sales", "region", "discount"])
    );
    expect(loadedFacts.columns).not.toContain("secret_col");
    expect([...(loadedFacts.numericColumns ?? [])].sort()).toEqual(["discount", "row_id", "sales"]);
    expect(loadedFacts.measures).toEqual(["total_sales"]);
    expect(loadedFacts.segments).toEqual(["active"]);

    // Fuzzy/case-insensitive table key matching must not read another table's file/entry.
    vi.mocked(readCatalogYaml).mockImplementation(async (filePath: string) => {
      if (filePath.endsWith("/_schema/public.yaml")) {
        return { tables: { orders: { columns: [{ name: "sales", type: "number" }] } } };
      }
      return undefined;
    });
    const fuzzySource: QuerySourceRef = {
      connectionId: "conn",
      schema: "public",
      sourceName: "ORDERS"
    };
    const fuzzyLoaded = await loadSourceFieldFacts([fuzzySource]);
    expect(fuzzyLoaded.get(sourceFactKey(fuzzySource))!.columns).toEqual([]);
    expect(fuzzyLoaded.get(sourceFactKey(fuzzySource))!.numericColumns).toEqual([]);
  });
});
