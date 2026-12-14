/**
 * REQ-0270 · published plain Doris path stage pass-through (EX-04).
 * Retains DS view/lease revalidation; no aggregate fallback; no auto re-query.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionInfo } from "../model.js";
import type { DetailGrainView } from "./detail-grain.js";
import { detailExecutionContainsSensitive } from "./detail-execution-diagnostics.js";

const state = vi.hoisted(() => ({
  connection: {} as ConnectionInfo,
  current: true,
  lease: true,
  sourcePresent: true,
  sql: "",
  compilerOk: true,
  compileCalls: [] as unknown[],
  reads: [] as unknown[][],
  rows: [[1, null, 1]] as Array<Array<string | number | boolean | null>>,
  readResult: null as unknown,
  changeAfterRead: false,
  source: {
    name: "t",
    table: "dm.orders",
    grain: ["id"],
    columns: [
      { name: "id", type: "number" },
      { name: "duplicate", type: "string" }
    ],
    joins: [],
    measures: []
  }
}));

vi.mock("../project.js", () => ({ readConnections: vi.fn(async () => [state.connection]) }));
vi.mock("./detail-grain.js", () => ({
  detailGrainViewIsCurrent: vi.fn(async () => (state.current ? "current" : "stale")),
  publishedPlainDetailCompileSource: vi.fn(async () => (state.sourcePresent ? state.source : null))
}));
vi.mock("../hive/compile-bridge.js", () => ({
  compileMysqlSemanticQuery: vi.fn(async (input: unknown) => {
    state.compileCalls.push(input);
    return {
      ok: state.compilerOk,
      sql: state.sql,
      dialect: "mysql",
      columns: [],
      plan: {},
      durationMs: 1
    };
  })
}));
vi.mock("./detail-fetch-doris.js", () => ({
  readDorisDetailRows: vi.fn(async (...args: unknown[]) => {
    state.reads.push(args);
    if (state.changeAfterRead) state.current = false;
    if (state.readResult) return state.readResult;
    return { rows: state.rows };
  })
}));

import { readPublishedPlainDorisDetail } from "./published-plain-doris-detail.js";

const view = {
  projectRoot: "/test",
  executionSource: { connectionId: "c", sourceName: "t" }
} as DetailGrainView;

const input = () => ({
  view,
  query: {
    dimensions: [{ field: "t.id" }, { field: "t.duplicate" }],
    limit: 10
  },
  maxLimit: 10,
  expectedColumns: ["id", "duplicate", "_lucy_detail_count"],
  rawDetailCountAlias: "_lucy_detail_count",
  hasForcedPolicy: false,
  requiredPredicates: [],
  leaseCurrent: () => state.lease,
  traceId: "trace_pub_plain",
  upstreamDispatch: "sent" as const
});

function assertUnavailableDiagnostic(
  result: unknown,
  expected: {
    stage: string;
    cause: string;
    dispatch: { upstreamRequest: string; directRead: string };
    expectedColumns?: number;
    actualColumns?: number;
  }
): void {
  expect(result && typeof result === "object").toBe(true);
  expect((result as { status: string }).status).toBe("unavailable");
  const record = (result as { detailExecution: Record<string, unknown> }).detailExecution;
  expect(record.stage).toBe(expected.stage);
  expect(record.cause).toBe(expected.cause);
  expect(record.dispatch).toEqual(expected.dispatch);
  if (expected.expectedColumns !== undefined) {
    expect(record.expectedColumns).toBe(expected.expectedColumns);
  }
  if (expected.actualColumns !== undefined) {
    expect(record.actualColumns).toBe(expected.actualColumns);
  }
  for (const key of Object.keys(record)) {
    expect(["stage", "cause", "dispatch", "elapsedMs", "stageMs", "expectedColumns", "actualColumns"])
      .toContain(key);
  }
  expect(result).not.toHaveProperty("payload");
  expect(detailExecutionContainsSensitive(record)).toBe(false);
}

beforeEach(() => {
  state.connection = {
    id: "c",
    driver: "mysql",
    engine: "mysql",
    wireProtocol: "mysql",
    database: "hive.dw",
    host: "fixture",
    port: "9030",
    enabledTables: ["dm.orders"],
    schemas: ["dw", "dm"]
  };
  state.current = state.lease = state.sourcePresent = state.compilerOk = true;
  state.changeAfterRead = false;
  state.compileCalls = [];
  state.reads = [];
  state.rows = [[1, null, 1]];
  state.readResult = null;
  state.source.table = "dm.orders";
  state.sql =
    "SELECT t.id AS id, t.duplicate AS duplicate, COUNT(t.id) AS _lucy_detail_count FROM dm.orders AS t WHERE t.id >= 1 GROUP BY t.id, t.duplicate ORDER BY 1, 2 LIMIT 10";
});

describe("REQ-0270 published plain diagnostics pass-through", () => {
  it("records route_mismatch without compiling or reading", async () => {
    state.connection.enabledTables = ["dw.orders"];
    const result = await readPublishedPlainDorisDetail(input());
    assertUnavailableDiagnostic(result, {
      stage: "route",
      cause: "route_mismatch",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
    });
    expect(state.compileCalls).toEqual([]);
    expect(state.reads).toEqual([]);
  });

  it("records compile_rejected and does not dispatch a direct read", async () => {
    state.compilerOk = false;
    const result = await readPublishedPlainDorisDetail(input());
    assertUnavailableDiagnostic(result, {
      stage: "compile",
      cause: "compile_rejected",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
    });
    expect(state.reads).toEqual([]);
  });

  it("records column_mismatch shape with expected/actual counts only", async () => {
    state.rows = [[1, null]];
    const result = await readPublishedPlainDorisDetail(input());
    assertUnavailableDiagnostic(result, {
      stage: "shape",
      cause: "column_mismatch",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" },
      expectedColumns: 3,
      actualColumns: 2
    });
    expect(JSON.stringify(result)).not.toContain("duplicate");
    expect(JSON.stringify(result)).not.toContain("orders");
    expect(JSON.stringify(result)).not.toContain("SELECT");
  });

  it("uses the first mismatched row width for actualColumns, not the leading good row", async () => {
    state.rows = [
      [1, null, 1],
      [2, "x"]
    ];
    const result = await readPublishedPlainDorisDetail(input());
    assertUnavailableDiagnostic(result, {
      stage: "shape",
      cause: "column_mismatch",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" },
      expectedColumns: 3,
      actualColumns: 2
    });
  });

  it("discards rows after view stale revalidation and latches view_stale", async () => {
    state.changeAfterRead = true;
    const result = await readPublishedPlainDorisDetail(input());
    assertUnavailableDiagnostic(result, {
      stage: "view",
      cause: "view_stale",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
    });
    expect(state.reads).toHaveLength(1);
  });

  it("passes through reader deadline diagnostics and never returns detailExecution on ok", async () => {
    state.readResult = {
      truncated: true,
      detailExecution: {
        stage: "read",
        cause: "deadline",
        dispatch: { upstreamRequest: "not_sent", directRead: "unconfirmed" },
        elapsedMs: 12000
      }
    };
    const failed = await readPublishedPlainDorisDetail(input());
    assertUnavailableDiagnostic(failed, {
      stage: "read",
      cause: "deadline",
      dispatch: { upstreamRequest: "sent", directRead: "unconfirmed" }
    });
    state.readResult = null;
    const ok = await readPublishedPlainDorisDetail(input());
    expect(ok.status).toBe("ok");
    if (ok.status === "ok") {
      expect(ok).not.toHaveProperty("detailExecution");
      expect(ok.payload.execution_adapter).toBe("lucy_doris_raw_detail");
    }
    expect(state.reads).toHaveLength(2);
  });

  it("revokes lease before send as view/lease_revoked without a direct read", async () => {
    state.lease = false;
    const early = await readPublishedPlainDorisDetail(input());
    expect(early.status).toBe("not_applicable");

    state.lease = true;
    let leaseChecks = 0;
    const result = await readPublishedPlainDorisDetail({
      ...input(),
      leaseCurrent: () => {
        leaseChecks += 1;
        return leaseChecks < 2;
      }
    });
    assertUnavailableDiagnostic(result, {
      stage: "view",
      cause: "lease_revoked",
      dispatch: { upstreamRequest: "sent", directRead: "not_sent" }
    });
    expect(state.reads).toEqual([]);
  });
});
