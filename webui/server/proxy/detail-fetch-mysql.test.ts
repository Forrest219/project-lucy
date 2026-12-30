import { describe, expect, it, vi } from "vitest";
import { DetailExecutionDiagnostic } from "./detail-execution-diagnostics.js";
import {
  readMysqlPublishedDetail,
  type MysqlDetailConnectionOptions,
  type MysqlPublishedDetailResult
} from "./detail-fetch-mysql.js";
import type { PublishedMysqlColumn } from "./mysql-detail-metadata.js";

const PROBE_ROW = [
  "8.0.36",
  "MySQL Community Server - GPL",
  "6f9f0d0e-3b0a-11ee-9a6a-0242ac120002",
  "tblu",
  "",
  "SYSTEM",
  "utf8mb4",
  "utf8mb4_0900_ai_ci"
];

const metadataRows = [
  ["id", "int", "int(11)", "YES", 10, 0, 0, null, 1],
  ["start_time", "date", "date", "YES", null, null, 0, null, 2],
  ["month", "char", "char(255)", "YES", null, null, 0, 255, 3],
  ["app_name", "char", "char(255)", "YES", null, null, 0, 255, 4],
  ["dau", "decimal", "decimal(10,5)", "YES", 10, 5, 0, null, 5]
];

const publishedColumns: PublishedMysqlColumn[] = [
  { name: "id", type: "number", rawType: "int(11)", nullable: true },
  { name: "start_time", type: "time", rawType: "date", nullable: true },
  { name: "month", type: "string", rawType: "char(255)", nullable: true },
  { name: "app_name", type: "string", rawType: "char(255)", nullable: true },
  { name: "dau", type: "number", rawType: "decimal(10,5)", nullable: true }
];

const projection = [
  { column: "start_time", alias: "start_time" },
  { column: "app_name", alias: "app_name" }
];

type FakeOutcome = {
  fields?: Array<{ name: string; columnType: number }>;
  rows?: unknown[][];
  error?: unknown;
  hang?: boolean;
  emitConnectError?: unknown;
  onExecute?: () => void;
};

type Call = {
  phase: "execute" | "prepare" | "statement";
  sql: string;
  values: unknown[];
  options: Record<string, unknown>;
};

function fakeFactory(state: {
  calls: Call[];
  destroyCount: number;
  createCount: number;
  options: Record<string, unknown>[];
  events: string[];
  override?: (call: Call, index: number) => FakeOutcome | undefined;
  tlsCert?: Record<string, unknown>;
  connectError?: unknown;
  peerCertError?: boolean;
}) {
  return ((connectionOptions: Record<string, unknown>) => {
    state.createCount += 1;
    state.options.push(connectionOptions);
    const listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
    const on = (event: string, handler: (...args: unknown[]) => void) => {
      (listeners[event] ??= []).push(handler);
      return connection;
    };
    const emit = (event: string, ...args: unknown[]) => {
      for (const handler of [...(listeners[event] ?? [])]) handler(...args);
    };
    const defaultOutcome = (call: Call): FakeOutcome => {
      if (call.phase === "prepare") return {};
      if (call.sql.startsWith("SELECT VERSION()")) {
        return { fields: PROBE_ROW.map((_, i) => ({ name: `p${i}`, columnType: 0xfd })), rows: [PROBE_ROW] };
      }
      if (call.sql.startsWith("SELECT ? AS `lucy_param_probe`")) {
        return { fields: [{ name: "lucy_param_probe", columnType: 0xfd }], rows: [["lucy-param-probe"]] };
      }
      if (call.sql.includes("information_schema.COLUMNS")) {
        return {
          fields: metadataRows[0]!.map((_, i) => ({ name: `m${i}`, columnType: 0xfd })),
          rows: metadataRows
        };
      }
      return {
        fields: [
          { name: "start_time", columnType: 0x0a },
          { name: "app_name", columnType: 0xfd }
        ],
        rows: [["2026-09-01", "AppA"], ["2026-09-02", "AppB"], ["2026-09-02", "AppB"], [null, ""]]
      };
    };
    const emitOutcome = (
      outcome: FakeOutcome,
      emitCommand: (event: string, ...args: unknown[]) => void
    ): void => {
      outcome.onExecute?.();
      if (outcome.hang) return;
      if (outcome.error) {
        emitCommand("error", outcome.error);
        return;
      }
      if (outcome.fields) emitCommand("fields", outcome.fields);
      for (const row of outcome.rows ?? []) emitCommand("result", row);
      emitCommand("end");
    };
    const connection = {
      on,
      once(event: string, handler: (...args: unknown[]) => void) {
        const wrapped = (...args: unknown[]) => {
          listeners[event] = (listeners[event] ?? []).filter((item) => item !== wrapped);
          handler(...args);
        };
        return on(event, wrapped);
      },
      destroy() {
        state.destroyCount += 1;
      },
      ...(state.tlsCert ? {
        stream: {
          getPeerCertificate: () => {
            if (state.peerCertError) throw new Error("peer error");
            return state.tlsCert;
          }
        }
      } : {}),
      execute(options: Record<string, unknown>) {
        const call: Call = {
          phase: "execute",
          sql: String(options.sql),
          values: Array.isArray(options.values) ? options.values as unknown[] : [],
          options
        };
        if (call.sql.startsWith("SELECT t.")) {
          throw new Error("business SQL must use explicit two-phase prepare");
        }
        state.calls.push(call);
        const index = state.calls.length - 1;
        const commandListeners: Record<string, Array<(...args: unknown[]) => void>> = {};
        const command = {
          on(event: string, handler: (...args: unknown[]) => void) {
            (commandListeners[event] ??= []).push(handler);
            return command;
          }
        };
        const emitCommand = (event: string, ...args: unknown[]) => {
          for (const handler of [...(commandListeners[event] ?? [])]) handler(...args);
        };
        queueMicrotask(() => {
          emitOutcome(state.override?.(call, index) ?? defaultOutcome(call), emitCommand);
        });
        return command;
      },
      prepare(sql: string, callback: (err: unknown, statement?: unknown) => void) {
        const call: Call = { phase: "prepare", sql: String(sql), values: [], options: {} };
        state.calls.push(call);
        const index = state.calls.length - 1;
        queueMicrotask(() => {
          const outcome = state.override?.(call, index) ?? defaultOutcome(call);
          outcome.onExecute?.();
          if (outcome.hang) return;
          if (outcome.error) {
            callback(outcome.error);
            return;
          }
          state.events.push("prepared");
          callback(null, {
            execute(parameters: ReadonlyArray<unknown>) {
              const statementCall: Call = {
                phase: "statement",
                sql: call.sql,
                values: Array.isArray(parameters) ? [...parameters] : [],
                options: {}
              };
              state.calls.push(statementCall);
              const statementIndex = state.calls.length - 1;
              state.events.push("statement");
              const statementListeners: Record<string, Array<(...args: unknown[]) => void>> = {};
              const command = {
                on(event: string, handler: (...args: unknown[]) => void) {
                  (statementListeners[event] ??= []).push(handler);
                  return command;
                }
              };
              const emitCommand = (event: string, ...args: unknown[]) => {
                for (const handler of [...(statementListeners[event] ?? [])]) handler(...args);
              };
              queueMicrotask(() => {
                emitOutcome(
                  state.override?.(statementCall, statementIndex) ?? defaultOutcome(statementCall),
                  emitCommand
                );
              });
              return command;
            }
          });
        });
      }
    };
    queueMicrotask(() => {
      if (state.connectError) emit("error", state.connectError);
      else emit("connect");
    });
    return connection;
  }) as unknown as MysqlDetailConnectionOptions["createConnectionImpl"];
}

function baseInput(
  factory: MysqlDetailConnectionOptions["createConnectionImpl"],
  patch: Partial<Parameters<typeof readMysqlPublishedDetail>[0]> = {}
): Parameters<typeof readMysqlPublishedDetail>[0] {
  return {
    connection: {
      host: "127.0.0.1",
      port: 3306,
      user: "reader",
      password: "secret",
      database: "tblu",
      createConnectionImpl: factory
    },
    table: { database: "tblu", table: "qm_dau_weather_month" },
    sql: "SELECT t.`start_time` AS `start_time`, t.`app_name` AS `app_name` FROM `tblu`.`qm_dau_weather_month` AS t WHERE t.`month` = ? LIMIT 100",
    values: ["2026-09"],
    projection,
    publishedColumns,
    maxRows: 100,
    traceId: "trace_mysql_reader",
    ...patch
  };
}

function newState() {
  return {
    calls: [] as Call[],
    destroyCount: 0,
    createCount: 0,
    options: [] as Record<string, unknown>[],
    events: [] as string[],
    override: undefined as undefined | ((call: Call, index: number) => FakeOutcome | undefined),
    tlsCert: undefined as Record<string, unknown> | undefined,
    connectError: undefined as unknown,
    peerCertError: false
  };
}

function failure(result: MysqlPublishedDetailResult) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected failure");
  expect(result.detailExecution).toBeDefined();
  return result.detailExecution!;
}

describe("REQ-0267 plain MySQL prepared detail reader", () => {
  it("uses one dedicated session with native parameter binding and destroys it after success", async () => {
    const state = newState();
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toEqual([["2026-09-01", "AppA"], ["2026-09-02", "AppB"], ["2026-09-02", "AppB"], [null, ""]]);
    expect(state.createCount).toBe(1);
    expect(state.destroyCount).toBe(1);
    expect(state.calls.map((call) => `${call.phase}:${call.sql.slice(0, 16)}`)).toEqual([
      "execute:SELECT VERSION()",
      "execute:SELECT ? AS `luc",
      "execute:SELECT COLUMN_NA",
      "prepare:SELECT t.`start_",
      "statement:SELECT t.`start_"
    ]);
    const statementCall = state.calls.find((call) => call.phase === "statement")!;
    expect(statementCall.values).toEqual(["2026-09"]);
    expect(state.events).toEqual(["prepared", "statement"]);
    expect(state.options[0]).toMatchObject({
      host: "127.0.0.1", port: 3306, user: "reader", password: "secret", database: "tblu",
      multipleStatements: false, supportBigNumbers: true, bigNumberStrings: true,
      dateStrings: true, decimalNumbers: false, jsonStrings: true, rowsAsArray: true
    });
    expect(state.options[0]).not.toHaveProperty("timezone");
  });

  it("preserves NULL, empty strings, dates and exact decimal strings without float conversion", async () => {
    const state = newState();
    state.override = (call) => {
      if (call.phase !== "statement") return undefined;
      return {
        fields: [{ name: "start_time", columnType: 0x0a }, { name: "app_name", columnType: 0xfd }],
        rows: [
          ["2026-09-01", "12345678901234567890.12345678"],
          [null, ""],
          ["2026-09-02", "0001"]
        ]
      };
    };
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state)));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.rows[0]![1]).toBe("12345678901234567890.12345678");
      expect(result.rows[1]).toEqual([null, ""]);
    }
  });

  it.each([-1, 0, 1])("applies the default 8 MiB row budget at %i bytes", async (delta) => {
    const state = newState();
    const target = 8 * 1024 * 1024 + delta;
    const row = ["2026-09-01", "雪"];
    const rows = [row, [null, ""]];
    const encodedBytes = () => rows.reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r)) + 1, 0);
    row[1] += "x".repeat(target - encodedBytes());
    expect(encodedBytes()).toBe(target);
    state.override = (call) => call.phase === "statement" ? {
      fields: [{ name: "start_time", columnType: 0x0a }, { name: "app_name", columnType: 0xfd }],
      rows
    } : undefined;
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state)));
    if (delta > 0) {
      expect(failure(result)).toMatchObject({ stage: "read", cause: "byte_limit" });
      expect("rows" in result).toBe(false);
    } else {
      expect(result.ok && result.rows).toEqual(rows);
    }
    expect(state.destroyCount).toBe(1);
  });

  it("stops with byte_limit and no partial rows when the 8 MiB-style bound is exceeded", async () => {
    const state = newState();
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state), { maxBytes: 40 }));
    const record = failure(result);
    expect(record).toMatchObject({ stage: "read", cause: "byte_limit", dispatch: { directRead: "sent" } });
    expect(state.destroyCount).toBe(1);
    expect("rows" in result).toBe(false);
  });

  it("rejects excess rows and malformed cells/widths", async () => {
    const rowLimit = newState();
    const limited = await readMysqlPublishedDetail(baseInput(fakeFactory(rowLimit), { maxRows: 1 }));
    expect(failure(limited)).toMatchObject({ stage: "read", cause: "row_limit", dispatch: { directRead: "sent" } });

    const typeErr = newState();
    typeErr.override = (call) => call.phase === "statement"
      ? { fields: projection.map((p) => ({ name: p.alias, columnType: 0xfd })), rows: [[Buffer.from("x"), "a"]] }
      : undefined;
    expect(failure(await readMysqlPublishedDetail(baseInput(fakeFactory(typeErr))))).toMatchObject({ stage: "read", cause: "type_error" });

    const widthErr = newState();
    widthErr.override = (call) => call.phase === "statement"
      ? { fields: projection.map((p) => ({ name: p.alias, columnType: 0xfd })), rows: [["only-one"]] }
      : undefined;
    expect(failure(await readMysqlPublishedDetail(baseInput(fakeFactory(widthErr))))).toMatchObject({ stage: "read", cause: "column_mismatch" });
  });

  it("rejects result field misalignment and type distortion with no rows", async () => {
    const misaligned = newState();
    misaligned.override = (call) => call.phase === "statement"
      ? {
          fields: [{ name: "app_name", columnType: 0xfd }, { name: "start_time", columnType: 0x0a }],
          rows: [["AppA", "2026-09-01"]]
        }
      : undefined;
    const shape = failure(await readMysqlPublishedDetail(baseInput(fakeFactory(misaligned))));
    expect(shape).toMatchObject({ stage: "shape", cause: "column_mismatch", expectedColumns: 2, actualColumns: 2 });

    const distorted = newState();
    distorted.override = (call) => call.phase === "statement"
      ? {
          fields: [{ name: "start_time", columnType: 0x03 }, { name: "app_name", columnType: 0xfd }],
          rows: [[1, "AppA"]]
        }
      : undefined;
    expect(failure(await readMysqlPublishedDetail(baseInput(fakeFactory(distorted)))))
      .toMatchObject({ stage: "shape", cause: "type_error" });
  });

  it("rejects non-MySQL compatibility engines, native binding failures and structure drift before data dispatch", async () => {
    const mariadb = newState();
    mariadb.override = (call) => call.sql.startsWith("SELECT VERSION()")
      ? { fields: PROBE_ROW.map((_, i) => ({ name: `p${i}`, columnType: 0xfd })), rows: [["10.11.6-MariaDB", "mariadb.org binary distribution", ...PROBE_ROW.slice(2)]] }
      : undefined;
    const dbResult = await readMysqlPublishedDetail(baseInput(fakeFactory(mariadb)));
    expect(failure(dbResult)).toMatchObject({ stage: "config", cause: "unsupported_option", configReason: "unsupported_server", unsupportedOptionKey: "unknown", dispatch: { directRead: "not_sent" } });
    expect(mariadb.calls.some((call) => call.sql.startsWith("SELECT t."))).toBe(false);

    const paramFail = newState();
    paramFail.override = (call) => call.sql.startsWith("SELECT ? AS `lucy_param_probe`")
      ? { fields: [{ name: "lucy_param_probe", columnType: 0xfd }], rows: [["wrong"]] }
      : undefined;
    expect(failure(await readMysqlPublishedDetail(baseInput(fakeFactory(paramFail)))))
      .toMatchObject({ stage: "config", cause: "unsupported_option", configReason: "parameter_binding", unsupportedOptionKey: "unknown" });
    expect(paramFail.calls.some((call) => call.sql.startsWith("SELECT t."))).toBe(false);

    const drift = newState();
    drift.override = (call) => call.sql.includes("information_schema.COLUMNS")
      ? {
          fields: metadataRows[0]!.map((_, i) => ({ name: `m${i}`, columnType: 0xfd })),
          rows: metadataRows.map((row) => row[0] === "dau" ? ["dau", "decimal", "decimal(10,4)", "YES", 10, 4, 0, null, 5] : row)
        }
      : undefined;
    expect(failure(await readMysqlPublishedDetail(baseInput(fakeFactory(drift)))))
      .toMatchObject({ stage: "config", cause: "config_drift", configReason: "precision_mismatch", dispatch: { directRead: "not_sent" } });
    expect(drift.calls.some((call) => call.sql.startsWith("SELECT t."))).toBe(false);
  });

  it.each([
    [{ charset: "latin1" }, "charset"],
    [{ timezone: "+08:00" }, "timezone"]
  ] as const)("attributes rejected session options to the allowlisted key %s", async (config, key) => {
    const state = newState();
    const input = baseInput(fakeFactory(state));
    const result = await readMysqlPublishedDetail({ ...input, connection: { ...input.connection, ...config } });
    expect(failure(result)).toMatchObject({
      cause: "unsupported_option", configReason: "session_invalid", unsupportedOptionKey: key,
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
    expect(state.calls).toHaveLength(1);
  });

  it("verifies configured connection timezone against the session probe before preparation", async () => {
    const probeWithZone = (zone: string) => PROBE_ROW.map((value, index) => index === 5 ? zone : value);
    const mismatch = newState();
    mismatch.override = (call) => call.sql.startsWith("SELECT VERSION()")
      ? { fields: PROBE_ROW.map((_, i) => ({ name: `p${i}`, columnType: 0xfd })), rows: [probeWithZone("+00:00")] }
      : undefined;
    const mismatchFactory = fakeFactory(mismatch);
    const mismatchResult = await readMysqlPublishedDetail(baseInput(mismatchFactory, {
      connection: {
        host: "127.0.0.1",
        port: 3306,
        user: "reader",
        password: "secret",
        database: "tblu",
        timezone: "+08:00",
        createConnectionImpl: mismatchFactory
      }
    }));
    expect(failure(mismatchResult)).toMatchObject({
      stage: "config", cause: "unsupported_option", configReason: "session_invalid", unsupportedOptionKey: "timezone", dispatch: { directRead: "not_sent" }
    });
    expect(mismatch.options[0]).toMatchObject({ timezone: "+08:00" });
    expect(mismatch.calls.some((call) => call.phase === "prepare" || call.phase === "statement")).toBe(false);

    const matched = newState();
    matched.override = (call) => call.sql.startsWith("SELECT VERSION()")
      ? { fields: PROBE_ROW.map((_, i) => ({ name: `p${i}`, columnType: 0xfd })), rows: [probeWithZone("+08:00")] }
      : undefined;
    const matchedFactory = fakeFactory(matched);
    const matchedResult = await readMysqlPublishedDetail(baseInput(matchedFactory, {
      connection: {
        host: "127.0.0.1",
        port: 3306,
        user: "reader",
        password: "secret",
        database: "tblu",
        timezone: "+08:00",
        createConnectionImpl: matchedFactory
      }
    }));
    expect(matchedResult.ok).toBe(true);
    expect(matched.options[0]).toMatchObject({ timezone: "+08:00" });
  });

  it("honors beforeConnect/beforeDispatch rechecks and discards the request without data dispatch", async () => {
    const beforeConnect = newState();
    const first = await readMysqlPublishedDetail(baseInput(fakeFactory(beforeConnect), {
      beforeConnect: async () => ({ ok: false, stage: "view", cause: "lease_revoked" })
    }));
    expect(failure(first)).toMatchObject({ stage: "view", cause: "lease_revoked", dispatch: { directRead: "not_sent" } });
    expect(beforeConnect.createCount).toBe(0);

    const beforeDispatch = newState();
    const second = await readMysqlPublishedDetail(baseInput(fakeFactory(beforeDispatch), {
      beforeDispatch: async () => ({ ok: false, stage: "view", cause: "lease_revoked" })
    }));
    expect(failure(second)).toMatchObject({ stage: "view", cause: "lease_revoked", dispatch: { directRead: "not_sent" } });
    expect(beforeDispatch.calls.some((call) => call.phase === "prepare")).toBe(true);
    expect(beforeDispatch.calls.some((call) => call.phase === "statement")).toBe(false);
    expect(beforeDispatch.destroyCount).toBe(1);
  });

  it("does not dispatch business execute when authorization is revoked after prepare completes", async () => {
    const state = newState();
    let recheckSawPrepared = false;
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state), {
      beforeDispatch: async () => {
        recheckSawPrepared = state.events.includes("prepared");
        state.events.push("recheck");
        return { ok: false, stage: "view", cause: "lease_revoked" };
      }
    }));
    expect(failure(result)).toMatchObject({
      stage: "view", cause: "lease_revoked", dispatch: { directRead: "not_sent" }
    });
    expect(recheckSawPrepared).toBe(true);
    expect(state.events).toEqual(["prepared", "recheck"]);
    expect(state.calls.some((call) => call.phase === "prepare")).toBe(true);
    expect(state.calls.some((call) => call.phase === "statement")).toBe(false);
    expect(state.destroyCount).toBe(1);
  });

  it("enforces synchronous lease and signal checks after the post-prepare recheck", async () => {
    const lease = newState();
    let current = true;
    const leaseResult = await readMysqlPublishedDetail(baseInput(fakeFactory(lease), {
      leaseCurrent: () => current,
      beforeDispatch: async () => {
        current = false;
        return { ok: true };
      }
    }));
    expect(failure(leaseResult)).toMatchObject({
      stage: "view", cause: "lease_revoked", dispatch: { directRead: "not_sent" }
    });
    expect(lease.calls.some((call) => call.phase === "statement")).toBe(false);
    expect(lease.destroyCount).toBe(1);

    const signal = newState();
    const controller = new AbortController();
    const signalResult = await readMysqlPublishedDetail(baseInput(fakeFactory(signal), {
      signal: controller.signal,
      beforeDispatch: async () => {
        controller.abort();
        return { ok: true };
      }
    }));
    expect(failure(signalResult)).toMatchObject({
      stage: "connect", cause: "interrupt", dispatch: { directRead: "not_sent" }
    });
    expect(signal.calls.some((call) => call.phase === "statement")).toBe(false);
    expect(signal.destroyCount).toBe(1);
  });

  it("expires a stalled pre-connect recheck without creating a session", async () => {
    const state = newState();
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state), {
      timeoutMs: 25, beforeConnect: () => new Promise<never>(() => {})
    }));
    expect(failure(result)).toMatchObject({
      stage: "connect", cause: "deadline", dispatch: { directRead: "not_sent" }
    });
    expect(state.options).toHaveLength(0);
  });

  it("bounds prepare and post-prepare recheck waits without dispatching business execute", async () => {
    const prepareTimeout = newState();
    prepareTimeout.override = (call) => call.phase === "prepare" ? { hang: true } : undefined;
    const preparedLate = await readMysqlPublishedDetail(baseInput(fakeFactory(prepareTimeout), { timeoutMs: 25 }));
    expect(failure(preparedLate)).toMatchObject({
      stage: "read", cause: "deadline", dispatch: { directRead: "not_sent" }
    });
    expect(prepareTimeout.calls.some((call) => call.phase === "statement")).toBe(false);
    expect(prepareTimeout.destroyCount).toBe(1);

    const recheckTimeout = newState();
    const recheckLate = await readMysqlPublishedDetail(baseInput(fakeFactory(recheckTimeout), {
      timeoutMs: 25,
      beforeDispatch: () => new Promise<never>(() => {})
    }));
    expect(failure(recheckLate)).toMatchObject({
      stage: "read", cause: "deadline", dispatch: { directRead: "not_sent" }
    });
    expect(recheckTimeout.events).toEqual(["prepared"]);
    expect(recheckTimeout.calls.some((call) => call.phase === "statement")).toBe(false);
    expect(recheckTimeout.destroyCount).toBe(1);
  });

  it("does not mark directRead sent when explicit prepare fails", async () => {
    const state = newState();
    state.override = (call) => call.phase === "prepare"
      ? { error: Object.assign(new Error("syntax"), { errno: 1064, code: "ER_PARSE_ERROR" }) }
      : undefined;
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state)));
    expect(failure(result)).toMatchObject({
      stage: "read", cause: "driver_error", dispatch: { directRead: "not_sent" }
    });
    expect(state.calls.some((call) => call.phase === "prepare")).toBe(true);
    expect(state.calls.some((call) => call.phase === "statement")).toBe(false);
    expect(state.destroyCount).toBe(1);
  });

  it("records timeout, transport interrupt and server SQL rejection with exact dispatch semantics", async () => {
    const timeout = newState();
    timeout.override = (call) => call.phase === "statement" ? { hang: true } : undefined;
    const timedOut = await readMysqlPublishedDetail(baseInput(fakeFactory(timeout), { timeoutMs: 30 }));
    expect(failure(timedOut)).toMatchObject({ stage: "read", cause: "deadline", dispatch: { directRead: "unconfirmed" } });

    const interrupt = newState();
    interrupt.override = (call) => call.phase === "statement"
      ? { error: Object.assign(new Error("lost"), { fatal: true, code: "PROTOCOL_CONNECTION_LOST" }) }
      : undefined;
    expect(failure(await readMysqlPublishedDetail(baseInput(fakeFactory(interrupt)))))
      .toMatchObject({ stage: "read", cause: "interrupt", dispatch: { directRead: "unconfirmed" } });

    const rejected = newState();
    rejected.override = (call) => call.phase === "statement"
      ? { error: Object.assign(new Error("syntax"), { errno: 1064, code: "ER_PARSE_ERROR" }) }
      : undefined;
    expect(failure(await readMysqlPublishedDetail(baseInput(fakeFactory(rejected)))))
      .toMatchObject({ stage: "read", cause: "driver_error", dispatch: { directRead: "sent" } });
  });

  it("destroys the session and reports interrupt when aborted during data read", async () => {
    const state = newState();
    const controller = new AbortController();
    state.override = (call) => call.phase === "statement"
      ? { hang: true, onExecute: () => setTimeout(() => controller.abort(), 5) }
      : undefined;
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state), { signal: controller.signal }));
    expect(failure(result)).toMatchObject({ stage: "read", cause: "interrupt", dispatch: { directRead: "unconfirmed" } });
    expect(state.destroyCount).toBe(1);
  });

  it("MD-06: cancellation inside the factory settles a silent handshake without waiting for timeout", async () => {
    const controller = new AbortController();
    const destroy = vi.fn();
    const factory = (() => {
      controller.abort();
      return { once() {}, on() {}, destroy };
    }) as unknown as MysqlDetailConnectionOptions["createConnectionImpl"];
    const result = await readMysqlPublishedDetail(baseInput(factory, {
      signal: controller.signal, timeoutMs: 1000
    }));
    expect(failure(result)).toMatchObject({
      stage: "connect", cause: "interrupt", dispatch: { directRead: "not_sent" }
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("MD-08: abort, late results and duplicate termination settle once and cannot pollute the next session", async () => {
    const controller = new AbortController();
    const state = newState();
    const first = new DetailExecutionDiagnostic("first");
    state.override = (call) => call.phase === "statement"
      ? { onExecute: () => controller.abort(), rows: [["discard", "late"]] }
      : undefined;
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state), {
      signal: controller.signal, diagnostic: first
    }));
    const latched = failure(result);
    expect(latched).toMatchObject({ cause: "interrupt", dispatch: { directRead: "unconfirmed" } });
    expect(state.destroyCount).toBe(1);
    expect(state.events).toEqual(["prepared", "statement"]);
    state.override = undefined;
    const next = await readMysqlPublishedDetail(baseInput(fakeFactory(state)));
    expect(next.ok && next.rows).toHaveLength(4);
    expect(JSON.stringify(next)).not.toContain("discard");
    expect(state.createCount).toBe(2);
    expect(state.destroyCount).toBe(2);
    expect(first.record).toEqual(latched);
  });

  it("fails expired deadlines before creating any connection", async () => {
    const state = newState();
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state), { timeoutMs: 0 }));
    expect(failure(result)).toMatchObject({
      stage: "read",
      cause: "deadline",
      dispatch: { upstreamRequest: "not_sent", directRead: "not_sent" }
    });
    expect(state.createCount).toBe(0);
    expect(state.destroyCount).toBe(0);
  });

  it("supports JSON text columns with jsonStrings and rejects non-scalar Buffer cells", async () => {
    const state = newState();
    const jsonColumn = [{ name: "payload", type: "string" as const, rawType: "json", nullable: true }];
    state.override = (call) => {
      if (call.phase === "statement") {
        return { fields: [{ name: "payload", columnType: 0xf5 }], rows: [['{"a":1}']] };
      }
      return undefined;
    };
    const base = baseInput(fakeFactory(state), {
      projection: [{ column: "payload", alias: "payload" }],
      publishedColumns: jsonColumn,
      sql: "SELECT t.`payload` AS `payload` FROM `tblu`.`qm_dau_weather_month` AS t LIMIT 100",
      values: []
    });
    // Add a JSON column to the metadata fixture outcome for this table.
    state.override = ((inner) => (call, index) => {
      if (call.sql.includes("information_schema.COLUMNS")) {
        const meta = [
          ...metadataRows,
          ["payload", "json", "json", "YES", null, null, 0, null, 6]
        ];
        return {
          fields: meta[0]!.map((_, i) => ({ name: `m${i}`, columnType: 0xfd })),
          rows: meta
        };
      }
      return inner(call, index);
    })(state.override!);
    const result = await readMysqlPublishedDetail(base);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows).toEqual([['{"a":1}']]);
  });

  it("maps connect failures and requires TLS peer identity verification", async () => {
    const connectFail = newState();
    connectFail.connectError = Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
    expect(failure(await readMysqlPublishedDetail(baseInput(fakeFactory(connectFail)))))
      .toMatchObject({ stage: "connect", cause: "driver_error", dispatch: { directRead: "not_sent" } });

    const tls = newState();
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(tls), {
      connection: {
        host: "db.internal",
        port: 3306,
        user: "reader",
        password: "secret",
        database: "tblu",
        ssl: { ca: Buffer.from("ca"), minVersion: "TLSv1.2", maxVersion: "TLSv1.3", rejectUnauthorized: true, servername: "db.internal" },
        createConnectionImpl: fakeFactory(tls)
      }
    }));
    expect(tls.options[0]?.ssl).toMatchObject({
      rejectUnauthorized: true, verifyIdentity: true, minVersion: "TLSv1.2", maxVersion: "TLSv1.3"
    });
    expect(failure(result)).toMatchObject({ stage: "config", cause: "unsupported_option", configReason: "tls_identity", unsupportedOptionKey: "tls", dispatch: { directRead: "not_sent" } });
    expect(tls.calls).toEqual([]);
  });

  it("shared diagnostic stays open after success for adapter post-checks", async () => {
    const state = newState();
    const ctx = new DetailExecutionDiagnostic("trace_shared");
    const result = await readMysqlPublishedDetail(baseInput(fakeFactory(state), { diagnostic: ctx }));
    expect(result.ok).toBe(true);
    expect(ctx.isClosed).toBe(false);
    expect(ctx.captureFirst("view", "view_stale")).toMatchObject({ stage: "view", cause: "view_stale", dispatch: { directRead: "sent" } });
    ctx.close();
  });
});
