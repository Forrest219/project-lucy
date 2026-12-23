import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DetailGrainView } from "./detail-grain.js";
import {
  assertPublicBodyHasNoDetailExecution,
  assertPublicBodyHasNoOptionDiagnostics
} from "./detail-execution-diagnostics.js";
import { projectDetailResult } from "./detail-result-projection.js";
import { readPlainMysqlDetailConnection } from "./plain-mysql-detail-connection.js";
import {
  createDeterministicMysqlConnectionFactory,
  createPlainMysqlDetailFixture,
  FIXTURE_ROWS,
  type PlainMysqlDetailFixture
} from "./plain-mysql-detail-fixture.js";

const state = vi.hoisted(() => ({
  files: {} as Record<string, string>,
  exposureSnapshot: {
    generationId: "gen-req0308-fixture",
    exposureLedgersBySource: new Map()
  }
}));

vi.mock("./acl.js", () => ({
  committedSourceMap: vi.fn(),
  resolveCanonicalSourceKey: vi.fn(async () => ({
    connectionId: "tblu",
    sourceName: "qm",
    schema: "tblu",
    physicalTable: "tblu.qm_dau_weather_month"
  }))
}));
vi.mock("../publish-authority.js", () => ({
  comparePublishAuthority: vi.fn(() => "match"),
  expectationFromProof: vi.fn(() => ({})),
  readPublishAuthority: vi.fn(async () => ({ state: "proven" })),
  readVerifiedCoveredBytes: vi.fn(async (_root: string, _proof: unknown, logicalPath: string) => {
    if (!Object.prototype.hasOwnProperty.call(state.files, logicalPath)) return { state: "absent" };
    return { state: "ok", bytes: Buffer.from(state.files[logicalPath]!, "utf8") };
  })
}));
vi.mock("./field-exposure.js", () => ({
  admitToolsCallEntry: vi.fn(() => ({ allow: true })),
  loadServingGeneration: vi.fn(async () => state.exposureSnapshot)
}));

import { readPublishedPlainMysqlDetail } from "./published-plain-mysql-detail.js";

let fixture: PlainMysqlDetailFixture;

function view(): DetailGrainView {
  return {
    projectRoot: fixture.projectRoot,
    executionSource: { connectionId: "tblu", sourceName: "qm" },
    proof: {
      coveredFiles: {
        [fixture.manifestLogicalPath]: "fixture-digest",
        [fixture.overlayLogicalPath]: "fixture-digest"
      }
    },
    sourceMap: {},
    exposureSnapshot: state.exposureSnapshot
  } as unknown as DetailGrainView;
}

const requestArgs = {
  connectionId: "tblu",
  dimensions: [{ field: "qm.start_time" }, { field: "qm.app_name" }],
  limit: 100
};

beforeEach(async () => {
  fixture = await createPlainMysqlDetailFixture();
  state.files = {
    [fixture.manifestLogicalPath]: fixture.manifestYaml,
    [fixture.overlayLogicalPath]: fixture.overlayYaml
  };
});

afterEach(async () => {
  await fixture.cleanup();
  state.files = {};
});

describe("REQ-0308 / FP17-03 deterministic isolated fixture (SC-04)", () => {
  it("runs native raw detail with Asia/Shanghai timezone and preserves duplicate/NULL physical rows", async () => {
    // Real connection path (not mocked): Asia/Shanghai maps to +08:00.
    const connection = await readPlainMysqlDetailConnection({
      projectRoot: fixture.projectRoot,
      connectionId: "tblu",
      physicalTable: "tblu.qm_dau_weather_month"
    });
    expect(connection).toMatchObject({ status: "ok", snapshot: { timezone: "+08:00" } });

    const stub = createDeterministicMysqlConnectionFactory();
    const result = await readPublishedPlainMysqlDetail({
      view: view(),
      requestArgs,
      effectiveLimit: 100,
      hasForcedPolicy: false,
      leaseCurrent: () => true,
      traceId: "trace_fp17_03",
      createConnectionImpl: stub.createConnectionImpl
    });

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.payload).toEqual({
      connectionId: "tblu",
      headers: ["start_time", "app_name"],
      rows: FIXTURE_ROWS,
      totalRows: 5,
      execution_adapter: "lucy_mysql_raw_detail"
    });
    expect(result.payload.headers).not.toContain("expr_flag");
    expect(result.payload.headers).not.toContain("_lucy_detail_count");
    expect(JSON.stringify(result.payload)).not.toMatch(/detailRowCollapse|detailExecution|unsupportedOptionKey/);
    expect(stub.options[0]).toMatchObject({
      host: "db.internal",
      port: 3307,
      database: "tblu",
      timezone: "+08:00"
    });
    expect(stub.options[0]).not.toHaveProperty("ssl");
    expect(await result.commitGuard()).toEqual({ ok: true });
    result.dispose();
  });

  it("keeps explicit expr column references on the semantic path without connecting", async () => {
    const stub = createDeterministicMysqlConnectionFactory();
    const result = await readPublishedPlainMysqlDetail({
      view: view(),
      requestArgs: {
        ...requestArgs,
        dimensions: [{ field: "qm.start_time" }, { field: "qm.expr_flag" }]
      },
      effectiveLimit: 100,
      hasForcedPolicy: false,
      leaseCurrent: () => true,
      traceId: "trace_fp17_03_expr",
      createConnectionImpl: stub.createConnectionImpl
    });
    expect(result).toEqual({ status: "not_applicable" });
    expect(stub.options).toEqual([]);
  });

  it("produces identical results across repeated isolated runs", async () => {
    const run = async () => {
      const stub = createDeterministicMysqlConnectionFactory();
      const result = await readPublishedPlainMysqlDetail({
        view: view(),
        requestArgs,
        effectiveLimit: 100,
        hasForcedPolicy: false,
        leaseCurrent: () => true,
        traceId: "trace_fp17_03_repeat",
        createConnectionImpl: stub.createConnectionImpl
      });
      if (result.status !== "ok") return result;
      result.dispose();
      return result.payload;
    };
    expect(await run()).toEqual(await run());
  });
});

function groupByFallbackWire(headers: string[], rows: unknown[][]): string {
  const content = {
    headers,
    rows,
    answer_verifiability: { rowCap: { truncated: false } }
  };
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: {
      content: [{ type: "text", text: JSON.stringify(content) }],
      structuredContent: content,
      _meta: {
        lucy: {
          result: { columnCount: headers.length },
          answer_verifiability: { rowCap: { truncated: false } }
        }
      }
    }
  });
}

describe("REQ-0308 / FP17-05 deterministic GROUP BY fallback disclosure (SC-05)", () => {
  const dimensions = [{ field: "qm.dt" }, { field: "qm.app_name" }];

  it("discloses detailRowCollapse and per-row _row_count when fallback rows are collapsed", () => {
    const wire = groupByFallbackWire(
      ["dt", "app_name", "_lucy_detail_count"],
      [["2026-12-01", "A", 2], ["2026-12-01", "B", 1]]
    );
    const projected = projectDetailResult(wire, dimensions, {
      injectedCountColumn: "_lucy_detail_count",
      isDirectRawDetail: false
    });
    expect(projected).not.toBeNull();
    const parsed = JSON.parse(projected!);
    expect(parsed.error).toBeUndefined();
    expect(parsed.result.isError).toBeUndefined();
    const text = JSON.parse(parsed.result.content[0].text);
    expect(text.headers).toEqual(["dt", "app_name", "_row_count"]);
    expect(text.rows).toEqual([
      ["2026-12-01", "A", 2],
      ["2026-12-01", "B", 1]
    ]);
    expect(text.rows.map((row: unknown[]) => row[2])).toEqual([2, 1]);
    const expectedDisclosure = {
      rowsCollapsed: true,
      returnedGroups: 2,
      collapsedGroupCount: 1,
      physicalRowsInReturnedGroups: 3,
      rowCountColumn: "_row_count",
      reason: "upstream_groupby_fallback"
    };
    expect(text.answer_verifiability.detailRowCollapse).toMatchObject(expectedDisclosure);
    expect(typeof text.answer_verifiability.detailRowCollapse.guidance).toBe("string");
    expect(text.answer_verifiability.detailRowCollapse.guidance.length).toBeGreaterThan(0);
    expect(parsed.result._meta.lucy.detailRowCollapse).toMatchObject(expectedDisclosure);
    expect(assertPublicBodyHasNoDetailExecution(projected!)).toBe(true);
    expect(assertPublicBodyHasNoOptionDiagnostics(projected!)).toBe(true);
    expect(projected!).not.toMatch(/detailExecution|unsupportedOptionKey|db\.internal|lucy_readonly|password|SELECT /);
  });

  it("stays silent when all fallback counts are 1", () => {
    const wire = groupByFallbackWire(
      ["dt", "app_name", "_lucy_detail_count"],
      [["2026-12-01", "A", 1], ["2026-12-01", "B", 1]]
    );
    const projected = projectDetailResult(wire, dimensions, {
      injectedCountColumn: "_lucy_detail_count",
      isDirectRawDetail: false
    });
    expect(projected).not.toBeNull();
    const parsed = JSON.parse(projected!);
    const text = JSON.parse(parsed.result.content[0].text);
    expect(text.headers).toEqual(["dt", "app_name"]);
    expect(text.rows).toEqual([["2026-12-01", "A"], ["2026-12-01", "B"]]);
    expect(text.answer_verifiability.detailRowCollapse).toBeUndefined();
    expect(parsed.result._meta.lucy.detailRowCollapse).toBeUndefined();
    expect(assertPublicBodyHasNoOptionDiagnostics(projected!)).toBe(true);
  });

  it("falls back to _lucy_row_count on row-count header collision", () => {
    const collisionDimensions = [
      { field: "qm._row_count" },
      { field: "qm.dt" },
      { field: "qm.app_name" }
    ];
    const wire = groupByFallbackWire(
      ["_row_count", "dt", "app_name", "_lucy_detail_count"],
      [["user_value", "2026-12-01", "A", 2]]
    );
    const projected = projectDetailResult(wire, collisionDimensions, {
      injectedCountColumn: "_lucy_detail_count",
      isDirectRawDetail: false
    })!;
    const text = JSON.parse(JSON.parse(projected).result.content[0].text);
    expect(text.headers).toEqual(["_row_count", "dt", "app_name", "_lucy_row_count"]);
    expect(text.rows).toEqual([["user_value", "2026-12-01", "A", 2]]);
    expect(text.answer_verifiability.detailRowCollapse.rowCountColumn).toBe("_lucy_row_count");
    expect(assertPublicBodyHasNoOptionDiagnostics(projected)).toBe(true);
  });
});
