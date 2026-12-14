/**
 * REQ-0270 · bounded Doris reader first-cause capture (EX-02/04 arms).
 * RC2: handshake before SWITCH/read; post-dispatch transport → read/interrupt;
 * shared diagnostic is not sealed on successful end (adapter owns close).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { recoveryForRawDetailExecution } from "./detail-recovery.js";

const state = vi.hoisted(() => ({
  calls: [] as string[],
  switchedError: false,
  connectError: false,
  connectDelayMs: 0,
  neverConnect: false,
  queryError: null as null | { fatal?: boolean; code?: string; errno?: number; message: string },
  connectionErrorAfterDispatch: false,
  connectionEndAfterDispatch: false,
  badType: false,
  tooManyCols: false,
  destroys: 0,
  connectCalls: 0,
  listeners: {
    connectionError: undefined as undefined | ((err?: Error) => void),
    connectionEnd: undefined as undefined | (() => void),
    connectionConnect: undefined as undefined | (() => void),
    request: undefined as undefined | Record<string, (...args: unknown[]) => void>
  },
  config: {
    host: "localhost",
    port: 9030,
    user: "test",
    password: "test",
    unsupportedOptions: [] as string[]
  },
  configError: null as Error | null,
  autoEnd: true
}));

vi.mock("../catalog-show.js", () => ({
  readDirectConnectionConfig: vi.fn(async () => {
    if (state.configError) throw state.configError;
    return { ...state.config };
  })
}));

vi.mock("mysql2", () => ({
  createConnection: () => {
    const connection = {
      on: (event: string, handler: (...args: unknown[]) => void) => {
        if (event === "error") state.listeners.connectionError = handler as (err?: Error) => void;
        if (event === "end") state.listeners.connectionEnd = handler as () => void;
        if (event === "connect") state.listeners.connectionConnect = handler as () => void;
      },
      once: (event: string, handler: (...args: unknown[]) => void) => {
        if (event === "connect") {
          state.listeners.connectionConnect = handler as () => void;
          state.connectCalls += 1;
          if (state.neverConnect) return connection;
          const fire = () => {
            if (state.connectError) {
              state.listeners.connectionError?.(
                Object.assign(new Error("ECONNRESET"), { fatal: true, code: "ECONNRESET" })
              );
              return;
            }
            handler();
          };
          if (state.connectDelayMs > 0) {
            setTimeout(fire, state.connectDelayMs);
          } else {
            queueMicrotask(fire);
          }
        }
        return connection;
      },
      destroy: () => {
        state.destroys += 1;
      },
      query: (input: string | { sql: string }, cb?: (e: Error | null) => void) => {
        const sql = typeof input === "string" ? input : input.sql;
        state.calls.push(sql);
        if (cb) {
          queueMicrotask(() =>
            cb(
              state.switchedError
                ? Object.assign(new Error("denied"), { fatal: false, errno: 1105, code: "ER_UNKNOWN_ERROR" })
                : null
            )
          );
          return;
        }
        const listeners: Record<string, (...args: unknown[]) => void> = {};
        state.listeners.request = listeners;
        queueMicrotask(() => {
          if (state.connectionErrorAfterDispatch) {
            state.listeners.connectionError?.(
              Object.assign(new Error("ECONNRESET"), { fatal: true, code: "ECONNRESET" })
            );
            return;
          }
          if (state.connectionEndAfterDispatch) {
            state.listeners.connectionEnd?.();
            return;
          }
          if (state.queryError) {
            listeners.error?.(Object.assign(new Error(state.queryError.message), state.queryError));
            return;
          }
          if (!state.autoEnd) return;
          if (state.badType) {
            listeners.result?.([Symbol("x")]);
            return;
          }
          if (state.tooManyCols) {
            listeners.result?.([1, 2, 3]);
            listeners.end?.();
            return;
          }
          listeners.result?.([1]);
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

import { readDorisDetailRows } from "./detail-fetch-doris.js";
import {
  DetailExecutionDiagnostic,
  detailExecutionContainsSensitive
} from "./detail-execution-diagnostics.js";

beforeEach(() => {
  state.calls = [];
  state.switchedError = false;
  state.connectError = false;
  state.connectDelayMs = 0;
  state.neverConnect = false;
  state.queryError = null;
  state.connectionErrorAfterDispatch = false;
  state.connectionEndAfterDispatch = false;
  state.badType = false;
  state.tooManyCols = false;
  state.destroys = 0;
  state.connectCalls = 0;
  state.listeners = {
    connectionError: undefined,
    connectionEnd: undefined,
    connectionConnect: undefined,
    request: undefined
  };
  state.config = {
    host: "localhost",
    port: 9030,
    user: "test",
    password: "test",
    unsupportedOptions: []
  };
  state.configError = null;
  state.autoEnd = true;
});

function assertTruncatedDiagnostic(
  result: unknown,
  expected: {
    stage: string;
    cause: string;
    dispatch: { upstreamRequest: string; directRead: string };
  }
): void {
  expect(result && typeof result === "object" && "truncated" in result).toBe(true);
  expect((result as { truncated: boolean }).truncated).toBe(true);
  const record = (result as { detailExecution: Record<string, unknown> }).detailExecution;
  expect(record.stage).toBe(expected.stage);
  expect(record.cause).toBe(expected.cause);
  expect(record.dispatch).toEqual(expected.dispatch);
  expect(typeof record.elapsedMs).toBe("number");
  expect(typeof record.stageMs).toBe("number");
  for (const key of Object.keys(record)) {
    expect(["stage", "cause", "dispatch", "elapsedMs", "stageMs", "expectedColumns", "actualColumns"])
      .toContain(key);
  }
  expect(record).not.toHaveProperty("rows");
  expect(record).not.toHaveProperty("sql");
  expect(record).not.toHaveProperty("path");
  expect(record).not.toHaveProperty("stack");
  expect(detailExecutionContainsSensitive(record)).toBe(false);
}

describe("REQ-0270 detail-fetch-doris first-cause stages", () => {
  it("without diagnostic context keeps the legacy truncated shape exactly", async () => {
    state.switchedError = true;
    expect(await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, { catalog: "hive_x" }))
      .toEqual({ truncated: true });
  });

  it("waits for connect before SWITCH or read", async () => {
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      catalog: "hive_x",
      traceId: "trace_fetch_order"
    });
    expect(state.connectCalls).toBe(1);
    expect(state.calls).toEqual(["SWITCH `hive_x`", "SELECT 1"]);
    expect(result).toEqual({ rows: [[1]] });
  });

  it("records catalog_switch failure with diagnostic context and no data rows", async () => {
    state.switchedError = true;
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      catalog: "hive_x",
      traceId: "trace_fetch_switch"
    });
    assertTruncatedDiagnostic(result, {
      stage: "catalog_switch",
      cause: "driver_error",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
    expect(state.calls).toEqual(["SWITCH `hive_x`"]);
  });

  it("records config unsupported_option before connect and does not query", async () => {
    state.config.unsupportedOptions = ["ssl"];
    const result = await readDorisDetailRows("/tmp", "c", "SELECT secret FROM t", 1, {
      traceId: "trace_fetch_config"
    });
    assertTruncatedDiagnostic(result, {
      stage: "config",
      cause: "unsupported_option",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
    expect(state.calls).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("ssl");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(JSON.stringify(result)).not.toContain("SELECT");
  });

  it("maps missing file credentials to config/file_ref_missing", async () => {
    state.configError = new Error("Catalog password file is missing");
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      traceId: "trace_fetch_file"
    });
    assertTruncatedDiagnostic(result, {
      stage: "config",
      cause: "file_ref_missing",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
  });

  it("handshake connect failure stays connect/driver_error and never queries", async () => {
    state.connectError = true;
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      catalog: "hive_x",
      traceId: "trace_fetch_connect"
    });
    assertTruncatedDiagnostic(result, {
      stage: "connect",
      cause: "driver_error",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
    expect(state.calls).toEqual([]);
    expect(state.destroys).toBe(1);
  });

  it("post-dispatch connection error is read/interrupt + unconfirmed (not connect)", async () => {
    state.connectionErrorAfterDispatch = true;
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      traceId: "trace_fetch_post_dispatch"
    });
    assertTruncatedDiagnostic(result, {
      stage: "read",
      cause: "interrupt",
      dispatch: { upstreamRequest: "not_sent", directRead: "unconfirmed" }
    });
    const recovery = recoveryForRawDetailExecution({
      detailExecution: (result as { detailExecution: Parameters<typeof recoveryForRawDetailExecution>[0]["detailExecution"] })
        .detailExecution,
      traceId: "trace_fetch_post_dispatch"
    });
    expect(recovery?.executionStatus).toBe("unknown");
  });

  it("post-dispatch connection end without query end is read/interrupt + unconfirmed", async () => {
    state.connectionEndAfterDispatch = true;
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      traceId: "trace_fetch_end"
    });
    assertTruncatedDiagnostic(result, {
      stage: "read",
      cause: "interrupt",
      dispatch: { upstreamRequest: "not_sent", directRead: "unconfirmed" }
    });
  });

  it("clear server SQL reject on query is read/driver_error with sent", async () => {
    state.queryError = { fatal: false, errno: 1064, code: "ER_PARSE_ERROR", message: "syntax" };
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      traceId: "trace_fetch_read"
    });
    assertTruncatedDiagnostic(result, {
      stage: "read",
      cause: "driver_error",
      dispatch: { upstreamRequest: "not_sent", directRead: "sent" }
    });
    const recovery = recoveryForRawDetailExecution({
      detailExecution: (result as { detailExecution: Parameters<typeof recoveryForRawDetailExecution>[0]["detailExecution"] })
        .detailExecution,
      traceId: "trace_fetch_read"
    });
    expect(recovery?.executionStatus).toBe("failed");
  });

  it("transport fatal on query is read/interrupt + unconfirmed", async () => {
    state.queryError = { fatal: true, code: "PROTOCOL_CONNECTION_LOST", message: "lost" };
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      traceId: "trace_fetch_transport"
    });
    assertTruncatedDiagnostic(result, {
      stage: "read",
      cause: "interrupt",
      dispatch: { upstreamRequest: "not_sent", directRead: "unconfirmed" }
    });
  });

  it("records type_error and lease_revoked before dispatch", async () => {
    state.badType = true;
    assertTruncatedDiagnostic(
      await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, { traceId: "trace_fetch_type" }),
      {
        stage: "read",
        cause: "type_error",
        dispatch: { upstreamRequest: "not_sent", directRead: "sent" }
      }
    );
    assertTruncatedDiagnostic(
      await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
        leaseCurrent: () => false,
        traceId: "trace_fetch_lease"
      }),
      {
        stage: "view",
        cause: "lease_revoked",
        dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
      }
    );
  });

  it("latches deadline on connect-stage timeout when handshake never completes", async () => {
    vi.useFakeTimers();
    state.neverConnect = true;
    const pending = readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      catalog: "hive_x",
      traceId: "trace_fetch_handshake_deadline"
    });
    await vi.advanceTimersByTimeAsync(12_000);
    const result = await pending;
    assertTruncatedDiagnostic(result, {
      stage: "connect",
      cause: "deadline",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
    expect(state.calls).toEqual([]);
    vi.useRealTimers();
  });

  it("short connect delay does not change the 12s budget and still succeeds", async () => {
    state.connectDelayMs = 50;
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      traceId: "trace_fetch_short_delay"
    });
    expect(result).toEqual({ rows: [[1]] });
  });

  it("latches deadline on timeout and ignores a late success callback", async () => {
    vi.useFakeTimers();
    state.autoEnd = false;
    const pending = readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      traceId: "trace_fetch_deadline"
    });
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(12_000);
    const result = await pending;
    assertTruncatedDiagnostic(result, {
      stage: "read",
      cause: "deadline",
      dispatch: { upstreamRequest: "not_sent", directRead: "unconfirmed" }
    });
    state.listeners.request?.result?.([1]);
    state.listeners.request?.end?.();
    expect((result as { detailExecution: { cause: string } }).detailExecution.cause).toBe("deadline");
    vi.useRealTimers();
  });

  it("keeps the first failed terminal state when a duplicate error callback arrives", async () => {
    state.autoEnd = false;
    const pending = readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      traceId: "trace_fetch_dup"
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    state.listeners.request?.error?.(
      Object.assign(new Error("first"), { fatal: false, errno: 1105, code: "ER_UNKNOWN_ERROR" })
    );
    const result = await pending;
    state.listeners.request?.error?.(
      Object.assign(new Error("duplicate"), { fatal: false, errno: 1105, code: "ER_UNKNOWN_ERROR" })
    );
    state.listeners.connectionError?.(new Error("late"));
    assertTruncatedDiagnostic(result, {
      stage: "read",
      cause: "driver_error",
      dispatch: { upstreamRequest: "not_sent", directRead: "sent" }
    });
    expect(state.destroys).toBe(1);
  });

  it("does not seal a shared diagnostic on successful end so the outer owner can latch later", async () => {
    const shared = new DetailExecutionDiagnostic("trace_shared_success");
    const result = await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
      diagnostic: shared,
      traceId: "trace_shared_success"
    });
    expect(result).toEqual({ rows: [[1]] });
    expect(shared.isClosed).toBe(false);
    expect(shared.record).toBeNull();
    const latched = shared.captureFirst("shape", "column_mismatch", {
      expectedColumns: 3,
      actualColumns: 1
    });
    expect(latched).toMatchObject({
      stage: "shape",
      cause: "column_mismatch",
      dispatch: { upstreamRequest: "not_sent", directRead: "sent" },
      expectedColumns: 3,
      actualColumns: 1
    });
    shared.close();
    expect(shared.captureFirst("read", "deadline")).toEqual(latched);
  });
});
