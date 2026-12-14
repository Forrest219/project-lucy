import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ calls: [] as string[], switchedError: false, destroys: 0 }));

vi.mock("../catalog-show.js", () => ({
  readDirectConnectionConfig: vi.fn(async () => ({
    host: "localhost",
    port: 9030,
    user: "test",
    password: "test",
    unsupportedOptions: []
  }))
}));

vi.mock("mysql2", () => ({
  createConnection: () => ({
    on: () => {},
    once: (event: string, handler: () => void) => {
      if (event === "connect") queueMicrotask(handler);
    },
    destroy: () => {
      state.destroys++;
    },
    query: (input: string | { sql: string }, cb?: (e: Error | null) => void) => {
      const sql = typeof input === "string" ? input : input.sql;
      state.calls.push(sql);
      if (cb) {
        queueMicrotask(() => cb(state.switchedError ? new Error("denied") : null));
        return;
      }
      const listeners: Record<string, (...args: unknown[]) => void> = {};
      queueMicrotask(() => {
        listeners.result?.([1]);
        listeners.end?.();
      });
      return {
        on: (event: string, handler: (...args: unknown[]) => void) => {
          listeners[event] = handler;
        }
      };
    }
  })
}));

import { readDorisDetailRows } from "./detail-fetch-doris.js";

beforeEach(() => {
  state.calls = [];
  state.switchedError = false;
  state.destroys = 0;
});

describe("bounded Doris read", () => {
  it("keeps the existing direct query path", async () => {
    expect(await readDorisDetailRows("/tmp", "c", "SELECT 1", 1)).toEqual({ rows: [[1]] });
    expect(state.calls).toEqual(["SELECT 1"]);
    expect(state.destroys).toBe(1);
  });

  it("selects a validated catalog on the same connection before the bounded query", async () => {
    expect(
      await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
        catalog: "hive_x",
        leaseCurrent: () => true
      })
    ).toEqual({ rows: [[1]] });
    expect(state.calls).toEqual(["SWITCH `hive_x`", "SELECT 1"]);
  });

  it("rechecks authorization after catalog switch before dispatch", async () => {
    let checks = 0;
    expect(
      await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, {
        catalog: "hive_x",
        leaseCurrent: () => ++checks === 1
      })
    ).toEqual({ truncated: true });
    expect(state.calls).toEqual(["SWITCH `hive_x`"]);
  });

  it("never queries after an invalid catalog, denied switch or revoked lease", async () => {
    expect(await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, { catalog: "bad;sql" })).toEqual({
      truncated: true
    });
    expect(state.calls).toEqual([]);
    state.switchedError = true;
    expect(await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, { catalog: "hive_x" })).toEqual({
      truncated: true
    });
    expect(state.calls).toEqual(["SWITCH `hive_x`"]);
    state.calls = [];
    expect(await readDorisDetailRows("/tmp", "c", "SELECT 1", 1, { leaseCurrent: () => false })).toEqual({
      truncated: true
    });
    expect(state.calls).toEqual([]);
  });
});
