/**
 * LUCY-037 C-01 / C-02 — query correctness guards.
 *
 * C-01: `order_year` is an integer YEAR() projection, not a time column; a
 * `granularity` overlay on it is rejected before it can silently return all
 * NULLs. C-02: segment conditional-aggregation rows whose every measure is
 * NULL are filtered from successful query responses (and disclosed).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import {
  applyLucyCallGuard,
  collectAmbiguityFacts,
  isIntegerTemporalExtractExpr,
  type ParsedCatalogEntry
} from "../proxy/query-guardrails.js";
import { applySegmentNullMeasureRowFilter } from "../proxy/segment-null-row-guard.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const DEMO_OVERLAY_PATH = path.join(
  REPO_ROOT,
  "examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml"
);

type OverlayColumn = Record<string, unknown>;

function buildCatalog(overlayColumns: OverlayColumn[]) {
  const entries: ParsedCatalogEntry[] = [
    {
      relative: "demo-mysql/_schema/dataforai.yaml",
      parsed: {
        tables: {
          superstore_orders: {
            table: "dataforai.superstore_orders",
            columns: [
              { name: "order_date", type: "time" },
              { name: "region", type: "string" },
              { name: "sales", type: "number" }
            ]
          }
        }
      }
    },
    {
      relative: "demo-mysql/superstore_orders.yaml",
      parsed: {
        name: "superstore_orders",
        grain: ["row_id"],
        columns: overlayColumns,
        measures: [{ name: "total_profit", expr: "sum(profit)" }],
        segments: [{ name: "high_discount", expr: "discount > 0.2" }]
      }
    }
  ];
  return collectAmbiguityFacts(entries);
}

const LEGACY_YEAR_COLUMN: OverlayColumn = {
  name: "order_year",
  type: "time",
  role: "time",
  expr: "YEAR(order_date)"
};

const FIXED_YEAR_COLUMN: OverlayColumn = {
  name: "order_year",
  type: "number",
  role: "dimension",
  expr: "YEAR(order_date)"
};

describe("LUCY-037 C-01 demo config", () => {
  it("declares order_year as an integer dimension, not a time role", async () => {
    const parsed = parse(await readFile(DEMO_OVERLAY_PATH, "utf8")) as {
      columns?: Array<Record<string, unknown>>;
    };
    const orderYear = parsed.columns?.find((column) => column.name === "order_year");
    expect(orderYear).toBeTruthy();
    expect(orderYear?.expr).toBe("YEAR(order_date)");
    expect(orderYear?.type).toBe("number");
    expect(orderYear?.role).toBe("dimension");
    expect(orderYear?.type).not.toBe("time");
    expect(orderYear?.role).not.toBe("time");
  });

  it("recognizes integer temporal extracts", () => {
    expect(isIntegerTemporalExtractExpr("YEAR(order_date)")).toBe(true);
    expect(isIntegerTemporalExtractExpr("(EXTRACT(YEAR FROM order_date))")).toBe(true);
    expect(isIntegerTemporalExtractExpr("MONTH(order_date)")).toBe(true);
    expect(isIntegerTemporalExtractExpr("order_date")).toBe(false);
    expect(isIntegerTemporalExtractExpr("DATE_FORMAT(posting_date, '%Y-%m')")).toBe(false);
  });
});

describe("LUCY-037 C-01 granularity type guard", () => {
  it("blocks granularity on a YEAR() projection declared as time (legacy config)", () => {
    const guard = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        dimensions: [{ field: "superstore_orders.order_year", granularity: "year" }],
        measures: ["superstore_orders.total_profit"]
      },
      catalog: buildCatalog([LEGACY_YEAR_COLUMN])
    });
    expect(guard.action).toBe("stop");
    if (guard.action !== "stop") return;
    expect(guard.reason).toBe("granularity_type_mismatch");
    expect(guard.failureDimension).toBe("用法与语义");
    expect(guard.repair).toContain("order_year");
    expect(guard.repair).toContain("granularity");
    expect(guard.data).toMatchObject({
      reason: "granularity_type_mismatch",
      retryable: false,
      field: "superstore_orders.order_year",
      granularity: "year",
      mismatchKind: "integer_temporal_extract",
      columnExpr: "YEAR(order_date)"
    });
  });

  it("blocks granularity on the corrected number-typed YEAR() column and bare references", () => {
    const qualified = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        dimensions: [{ field: "superstore_orders.order_year", granularity: "year" }]
      },
      catalog: buildCatalog([FIXED_YEAR_COLUMN])
    });
    expect(qualified.action).toBe("stop");
    if (qualified.action === "stop") {
      expect(qualified.reason).toBe("granularity_type_mismatch");
      expect(qualified.data).toMatchObject({ mismatchKind: "integer_temporal_extract", retryable: false });
    }

    const bare = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        dimensions: [{ field: "order_year", granularity: "month" }]
      },
      catalog: buildCatalog([FIXED_YEAR_COLUMN])
    });
    expect(bare.action).toBe("stop");
    if (bare.action === "stop") expect(bare.reason).toBe("granularity_type_mismatch");
  });

  it("blocks granularity on other non-time columns", () => {
    const guard = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        dimensions: [{ field: "superstore_orders.sales", granularity: "year" }]
      },
      catalog: buildCatalog([FIXED_YEAR_COLUMN])
    });
    expect(guard.action).toBe("stop");
    if (guard.action === "stop") {
      expect(guard.reason).toBe("granularity_type_mismatch");
      expect(guard.data).toMatchObject({ mismatchKind: "non_time_type", columnType: "number" });
    }
  });

  it("allows granularity on a real time column and allows order_year without granularity", () => {
    const catalog = buildCatalog([FIXED_YEAR_COLUMN]);
    const timeDimension = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        dimensions: [{ field: "superstore_orders.order_date", granularity: "year" }],
        measures: ["superstore_orders.total_profit"]
      },
      catalog
    });
    expect(timeDimension.action).toBe("allow");

    const noGranularity = applyLucyCallGuard({
      toolName: "lucy_query",
      args: {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        dimensions: [{ field: "superstore_orders.order_year" }],
        measures: ["superstore_orders.total_profit"]
      },
      catalog
    });
    expect(noGranularity.action).toBe("allow");
  });
});

function segmentPayload(input: {
  headers: string[];
  rows: unknown[][];
  totalRows?: number;
  isError?: boolean;
}) {
  const body = {
    headers: input.headers,
    rows: input.rows,
    ...(input.totalRows !== undefined ? { totalRows: input.totalRows } : {})
  };
  return {
    jsonrpc: "2.0",
    id: "c02",
    result: {
      ...(input.isError ? { isError: true } : {}),
      content: [{ type: "text", text: JSON.stringify(body) }],
      structuredContent: body
    }
  };
}

const SEGMENT_ARGS = {
  connectionId: "demo-mysql",
  segments: ["superstore_orders.high_discount"],
  measures: ["superstore_orders.total_profit"],
  dimensions: [{ field: "superstore_orders.region" }],
  order_by: [{ field: "superstore_orders.total_profit", direction: "asc" }],
  limit: 10
};

describe("LUCY-037 C-02 segment null-row filter", () => {
  it("filters all-null measure rows produced by segment conditional aggregation", () => {
    const payload = segmentPayload({
      headers: ["region", "total_profit"],
      rows: [
        ["Central", null],
        ["East", null],
        ["West", -12.5],
        ["South", null],
        ["North", -30.2]
      ],
      totalRows: 5
    });
    const result = applySegmentNullMeasureRowFilter({
      toolName: "lucy_query",
      args: SEGMENT_ARGS,
      payload
    });
    expect(result.disclosure).toMatchObject({
      applied: true,
      reason: "segment_conditional_aggregation_null_measure_rows",
      filteredRowCount: 3,
      returnedRowCountBefore: 5,
      returnedRowCountAfter: 2,
      measureColumns: ["total_profit"]
    });
    const envelope = result.payload as {
      result: {
        content: Array<{ text: string }>;
        structuredContent: Record<string, unknown>;
        data: Record<string, unknown>;
      };
    };
    const textObj = JSON.parse(envelope.result.content[0]!.text) as {
      headers: string[];
      rows: unknown[][];
      totalRows: number;
      segment_null_row_filter: Record<string, unknown>;
    };
    expect(textObj.rows).toEqual([["West", -12.5], ["North", -30.2]]);
    expect(textObj.totalRows).toBe(2);
    expect(textObj.segment_null_row_filter).toMatchObject({ filteredRowCount: 3 });
    expect(envelope.result.structuredContent.rows).toEqual([["West", -12.5], ["North", -30.2]]);
    expect(envelope.result.structuredContent.totalRows).toBe(2);
    expect(envelope.result.structuredContent.segment_null_row_filter).toMatchObject({ filteredRowCount: 3 });
    expect(envelope.result.data.segment_null_row_filter).toMatchObject({ filteredRowCount: 3 });
  });

  it("leaves responses untouched without segments, with errors, or without null rows", () => {
    const payload = segmentPayload({
      headers: ["region", "total_profit"],
      rows: [["Central", null], ["West", -12.5]],
      totalRows: 2
    });
    const noSegments = applySegmentNullMeasureRowFilter({
      toolName: "lucy_query",
      args: { ...SEGMENT_ARGS, segments: [] },
      payload
    });
    expect(noSegments.disclosure).toBeUndefined();
    expect(noSegments.payload).toBe(payload);

    const errorPayload = segmentPayload({
      headers: ["region", "total_profit"],
      rows: [["Central", null]],
      isError: true
    });
    const failed = applySegmentNullMeasureRowFilter({
      toolName: "lucy_query",
      args: SEGMENT_ARGS,
      payload: errorPayload
    });
    expect(failed.disclosure).toBeUndefined();
    expect(failed.payload).toBe(errorPayload);

    const validPayload = segmentPayload({
      headers: ["region", "total_profit"],
      rows: [["Central", 0], ["West", -12.5]],
      totalRows: 2
    });
    const valid = applySegmentNullMeasureRowFilter({
      toolName: "lucy_query",
      args: SEGMENT_ARGS,
      payload: validPayload
    });
    expect(valid.disclosure).toBeUndefined();
    expect(valid.payload).toBe(validPayload);
  });

  it("keeps a row when at least one requested measure is non-null", () => {
    const payload = segmentPayload({
      headers: ["region", "total_profit", "total_sales"],
      rows: [
        ["A", null, null],
        ["B", null, 100],
        ["C", -5, null]
      ],
      totalRows: 3
    });
    const result = applySegmentNullMeasureRowFilter({
      toolName: "lucy_query",
      args: {
        ...SEGMENT_ARGS,
        measures: ["superstore_orders.total_profit", "superstore_orders.total_sales"]
      },
      payload
    });
    expect(result.disclosure).toMatchObject({
      filteredRowCount: 1,
      measureColumns: ["total_profit", "total_sales"],
      returnedRowCountAfter: 2
    });
    const envelope = result.payload as {
      result: { content: Array<{ text: string }> };
    };
    const textObj = JSON.parse(envelope.result.content[0]!.text) as { rows: unknown[][] };
    expect(textObj.rows).toEqual([["B", null, 100], ["C", -5, null]]);
  });

  it("does not guess when no header matches the requested measure", () => {
    const payload = segmentPayload({
      headers: ["region", "metric_alias"],
      rows: [["A", null], ["B", 1]],
      totalRows: 2
    });
    const result = applySegmentNullMeasureRowFilter({
      toolName: "lucy_query",
      args: SEGMENT_ARGS,
      payload
    });
    expect(result.disclosure).toBeUndefined();
    expect(result.payload).toBe(payload);
  });

  it("is wired into the proxy before answer_verifiability projection", async () => {
    const source = await readFile(path.join(HERE, "../proxy/mcp-proxy.ts"), "utf8");
    expect(source).toContain("applySegmentNullMeasureRowFilter({");
    expect(source).toContain("wireForAnswerVerifiability");
  });
});
