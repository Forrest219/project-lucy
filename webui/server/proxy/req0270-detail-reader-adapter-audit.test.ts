/**
 * REQ-0270 RC2 · real reader + published adapter + audit serialization chain.
 * Proves shared diagnostic stays open after a successful direct read so width /
 * stale post-checks latch with directRead=sent (RC1 audit-rc1 regression).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionInfo } from "../model.js";
import type { DetailGrainView } from "./detail-grain.js";

const state = vi.hoisted(() => ({
  connection: {} as ConnectionInfo,
  lease: true,
  sourcePresent: true,
  sql: "",
  compilerOk: true,
  rowSets: [[1, null, 1]] as Array<Array<string | number | boolean | null>>,
  viewChecks: 0,
  staleAfterViewChecks: Number.POSITIVE_INFINITY,
  listeners: {
    request: undefined as undefined | Record<string, (...args: unknown[]) => void>
  },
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
  detailGrainViewIsCurrent: vi.fn(async () => {
    state.viewChecks += 1;
    return state.viewChecks > state.staleAfterViewChecks ? "stale" : "current";
  }),
  publishedPlainDetailCompileSource: vi.fn(async () => (state.sourcePresent ? state.source : null))
}));
vi.mock("../hive/compile-bridge.js", () => ({
  compileMysqlSemanticQuery: vi.fn(async () => ({
    ok: state.compilerOk,
    sql: state.sql,
    dialect: "mysql",
    columns: [],
    plan: {},
    durationMs: 1
  }))
}));
vi.mock("../catalog-show.js", () => ({
  readDirectConnectionConfig: vi.fn(async () => ({
    host: "127.0.0.1",
    port: 9030,
    user: "test",
    password: "test",
    unsupportedOptions: [] as string[]
  }))
}));
vi.mock("mysql2", () => ({
  createConnection: () => {
    const connection = {
      on: () => connection,
      once: (event: string, handler: () => void) => {
        if (event === "connect") queueMicrotask(handler);
        return connection;
      },
      destroy: () => {},
      query: (input: string | { sql: string }, cb?: (e: Error | null) => void) => {
        if (typeof input === "string" || cb) {
          queueMicrotask(() => cb?.(null));
          return;
        }
        const listeners: Record<string, (...args: unknown[]) => void> = {};
        state.listeners.request = listeners;
        queueMicrotask(() => {
          for (const row of state.rowSets) listeners.result?.(row);
          listeners.end?.();
        });
        return {
          on: (event: string, handler: (...args: unknown[]) => void) => {
            listeners[event] = handler;
          }
        };
      }
    };
    return connection;
  }
}));

import { readPublishedPlainDorisDetail } from "./published-plain-doris-detail.js";
import {
  attachDetailExecutionToArgsSummary,
  detailExecutionContainsSensitive,
  serializeDetailExecutionForAudit
} from "./detail-execution-diagnostics.js";
import { recoveryForRawDetailExecution } from "./detail-recovery.js";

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
  traceId: "trace_chain",
  upstreamDispatch: "sent" as const
});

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
  state.lease = state.sourcePresent = state.compilerOk = true;
  state.viewChecks = 0;
  state.staleAfterViewChecks = Number.POSITIVE_INFINITY;
  state.rowSets = [[1, null, 1]];
  state.listeners = { request: undefined };
  state.source.table = "dm.orders";
  state.sql =
    "SELECT t.id AS id, t.duplicate AS duplicate, COUNT(t.id) AS _lucy_detail_count FROM dm.orders AS t WHERE t.id >= 1 GROUP BY t.id, t.duplicate ORDER BY 1, 2 LIMIT 10";
});

describe("REQ-0270 reader→adapter→audit shared diagnostic chain", () => {
  it("width mismatch after a real direct read latches shape with directRead=sent", async () => {
    // Leading row is well-formed; first bad row width must be reported.
    state.rowSets = [
      [1, null, 1],
      [9, "only-two"]
    ];
    const result = await readPublishedPlainDorisDetail(input());
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.detailExecution).toMatchObject({
      stage: "shape",
      cause: "column_mismatch",
      expectedColumns: 3,
      actualColumns: 2,
      dispatch: { upstreamRequest: "sent", directRead: "sent" }
    });
    const audit = serializeDetailExecutionForAudit(result.detailExecution);
    expect(audit).toMatchObject({
      stage: "shape",
      cause: "column_mismatch",
      dispatch: { upstreamRequest: "sent", directRead: "sent" },
      expectedColumns: 3,
      actualColumns: 2
    });
    expect(detailExecutionContainsSensitive(audit)).toBe(false);
    const summary = attachDetailExecutionToArgsSummary({ tool: "lucy_query" }, result.detailExecution);
    expect(summary.detailExecution).toEqual(audit);
    expect(JSON.stringify(result)).not.toContain("only-two");
  });

  it("post-read view stale after a real direct read latches view_stale with directRead=sent", async () => {
    // Adapter checks view twice before read and once after; flip on the post-read check.
    state.staleAfterViewChecks = 2;
    const result = await readPublishedPlainDorisDetail(input());
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") return;
    expect(result.detailExecution).toMatchObject({
      stage: "view",
      cause: "view_stale",
      dispatch: { upstreamRequest: "sent", directRead: "sent" }
    });
    expect(result.detailExecution).toBeDefined();
    const detailExecution = result.detailExecution!;
    const recovery = recoveryForRawDetailExecution({
      detailExecution,
      traceId: "trace_chain"
    });
    expect(recovery?.executionStatus).toBe("failed");
    expect(serializeDetailExecutionForAudit(detailExecution).dispatch.directRead).toBe("sent");
  });

  it("ok path seals only after adapter commit and never exposes detailExecution", async () => {
    const result = await readPublishedPlainDorisDetail(input());
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result).not.toHaveProperty("detailExecution");
      expect(result.payload.execution_adapter).toBe("lucy_doris_raw_detail");
    }
  });
});
