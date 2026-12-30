import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DetailGrainView } from "./detail-grain.js";
import type { MysqlPublishedDetailResult, readMysqlPublishedDetail } from "./detail-fetch-mysql.js";

const state = vi.hoisted(() => ({
  viewCurrent: true as boolean | (() => boolean),
  family: { status: "ok", database: "tblu" } as
    | { status: "ok"; database: string }
    | { status: "not_applicable" }
    | { status: "unavailable"; reason: "connection_database_invalid" | "config_conflict" | "config_invalid" },
  source: null as null | Record<string, unknown>,
  sourceCalls: 0,
  snapshotResults: [] as Array<Record<string, unknown>>,
  digest: "digest-1",
  readCalls: [] as Array<Record<string, unknown>>,
  readResult: {
    ok: true,
    rows: [["2026-09-01", "AppA"], ["2026-09-01", "AppA"]],
    fields: [{ name: "start_time", columnType: 0x0a }, { name: "app_name", columnType: 0xfd }]
  } as MysqlPublishedDetailResult,
  markDirect: true
}));

vi.mock("./detail-grain.js", () => ({
  detailGrainViewIsCurrent: vi.fn(async () => {
    const value = typeof state.viewCurrent === "function" ? state.viewCurrent() : state.viewCurrent;
    return value ? "current" : "stale";
  }),
  publishedPlainDetailCompileSourceDetailed: vi.fn(async () => {
    state.sourceCalls += 1;
    return state.source ? { status: "ok", source: state.source } : { status: "complex" };
  })
}));
vi.mock("./plain-mysql-detail-connection.js", () => ({
  readPlainMysqlConnectionFamily: vi.fn(async () => state.family),
  readPlainMysqlDetailConnection: vi.fn(async () => {
    if (state.snapshotResults.length > 0) return state.snapshotResults.shift();
    return {
      status: "ok",
      snapshot: {
        connectionId: "tblu",
        physicalTable: "tblu.qm_dau_weather_month",
        database: "tblu",
        table: "qm_dau_weather_month",
        host: "db.internal",
        port: 3306,
        user: "reader",
        password: "secret",
        ssl: null,
        digest: state.digest
      }
    };
  })
}));
vi.mock("./detail-fetch-mysql.js", () => ({
  readMysqlPublishedDetail: vi.fn(async (input: Parameters<typeof readMysqlPublishedDetail>[0]) => {
    const check = await input.beforeConnect?.();
    if (check && !check.ok) {
      const detailExecution = input.diagnostic?.captureFirst(check.stage, check.cause, { configReason: check.configReason });
      input.diagnostic?.close();
      return { ok: false, detailExecution };
    }
    input.onConnectionAttempt?.();
    state.readCalls.push(input);
    if (state.markDirect) {
      (input.diagnostic as { markDirect?: (value: string) => void } | undefined)?.markDirect?.("sent");
    }
    return state.readResult;
  })
}));

import { planPublishedPlainMysqlDetail, readPublishedPlainMysqlDetail } from "./published-plain-mysql-detail.js";
import {
  attachSuccessfulDetailExecutionToArgsSummary,
  detailExecutionContainsSensitive
} from "./detail-execution-diagnostics.js";

const view = {
  projectRoot: "/test",
  executionSource: { connectionId: "tblu", sourceName: "qm" }
} as DetailGrainView;

const requestArgs = {
  connectionId: "tblu",
  dimensions: [{ field: "qm.start_time" }, { field: "qm.app_name" }],
  filters: [{ field: "qm.month", op: "eq", value: "2026-09" }],
  limit: 100
};

const source = () => ({
  name: "qm",
  table: "tblu.qm_dau_weather_month",
  grain: ["id", "start_time", "month", "app_name", "dau"],
  columns: [
    { name: "id", type: "number" },
    { name: "start_time", type: "time" },
    { name: "month", type: "string" },
    { name: "app_name", type: "string" },
    { name: "dau", type: "number" }
  ],
  physicalColumns: [
    { name: "id", type: "number", rawType: "int(11)", nullable: true },
    { name: "start_time", type: "time", rawType: "date", nullable: true },
    { name: "month", type: "string", rawType: "char(255)", nullable: true },
    { name: "app_name", type: "string", rawType: "char(255)", nullable: true },
    { name: "dau", type: "number", rawType: "decimal(10,5)", nullable: true }
  ],
  joins: [],
  measures: []
});

const input = (patch: Partial<Parameters<typeof readPublishedPlainMysqlDetail>[0]> = {}) => ({
  view,
  requestArgs,
  effectiveLimit: 100,
  hasForcedPolicy: false,
  leaseCurrent: () => true,
  revalidate: async () => true,
  traceId: "trace_coord",
  ...patch
});

beforeEach(() => {
  state.viewCurrent = true;
  state.family = { status: "ok", database: "tblu" };
  state.source = source();
  state.sourceCalls = 0;
  state.snapshotResults = [];
  state.digest = "digest-1";
  state.readCalls = [];
  state.readResult = {
    ok: true,
    rows: [["2026-09-01", "AppA"], ["2026-09-01", "AppA"]],
    fields: [{ name: "start_time", columnType: 0x0a }, { name: "app_name", columnType: 0xfd }]
  };
  state.markDirect = true;
});

describe("REQ-0267 published plain MySQL detail planning", () => {
  it("returns not_applicable for non-target request shapes before reading sources", async () => {
    expect(await readPublishedPlainMysqlDetail(input({
      requestArgs: { connectionId: "tblu", measures: ["qm.dau"], dimensions: [{ field: "qm.id" }] }
    }))).toEqual({ status: "not_applicable" });
    expect(await readPublishedPlainMysqlDetail(input({
      requestArgs: { connectionId: "tblu", filters: [{ field: "qm.month", op: "eq", value: "2026-09" }] }
    }))).toEqual({ status: "not_applicable" });
    expect(state.sourceCalls).toBe(0);
  });

  it("MD-08: skips connection, ACL rechecks and execution accounting for unrelated routes", async () => {
    const revalidate = vi.fn(async () => true);
    const onConnectionAttempt = vi.fn();
    const { readPlainMysqlConnectionFamily } = await import("./plain-mysql-detail-connection.js");
    vi.mocked(readPlainMysqlConnectionFamily).mockClear();
    for (const patch of [{ measures: ["qm.amount"] }, { segments: ["active"] },
      { dimensions: [{ field: "other.id" }] }]) {
      const result = await readPublishedPlainMysqlDetail(input({
        requestArgs: { ...requestArgs, ...patch }, revalidate, onConnectionAttempt
      }));
      expect(result.status).toBe("not_applicable");
    }
    expect(readPlainMysqlConnectionFamily).not.toHaveBeenCalled();
    state.family = { status: "not_applicable" };
    expect((await readPublishedPlainMysqlDetail(input({ revalidate, onConnectionAttempt }))).status).toBe("not_applicable");
    expect(revalidate).not.toHaveBeenCalled();
    expect(onConnectionAttempt).not.toHaveBeenCalled();
    expect(state.sourceCalls).toBe(0);
    expect(state.readCalls).toEqual([]);
  });

  it("keeps explicit other engines not applicable and reports family conflicts as controlled failures", async () => {
    state.family = { status: "not_applicable" };
    expect(await readPublishedPlainMysqlDetail(input())).toEqual({ status: "not_applicable" });
    state.family = { status: "unavailable", reason: "config_conflict" };
    const conflict = await readPublishedPlainMysqlDetail(input());
    expect(conflict).toMatchObject({
      status: "unavailable",
      connectionAttempted: false,
      detailExecution: { stage: "config", cause: "config_drift", configReason: "config_conflict", dispatch: { directRead: "not_sent" } }
    });
    expect(state.readCalls).toEqual([]);
  });

  it("keeps explicit foreign-source or expression fields on the old semantic route", async () => {
    for (const patchArgs of [
      { ...requestArgs, dimensions: [{ field: "other.id" }] },
      { ...requestArgs, dimensions: [{ field: "qm.month || 'x'" }] },
      { ...requestArgs, filters: [{ field: "other.id", op: "eq", value: 1 }] }
    ]) {
      expect(await readPublishedPlainMysqlDetail(input({ requestArgs: patchArgs }))).toEqual({ status: "not_applicable" });
    }
    expect(state.readCalls).toEqual([]);
  });

  it("rejects stale publication before source compilation and keeps complex sources off this route", async () => {
    state.viewCurrent = false;
    expect(await readPublishedPlainMysqlDetail(input())).toMatchObject({
      status: "unavailable",
      detailExecution: { stage: "view", cause: "view_stale" }
    });
    expect(state.sourceCalls).toBe(0);

    state.viewCurrent = true;
    state.source = null;
    expect(await readPublishedPlainMysqlDetail(input())).toEqual({ status: "not_applicable" });
  });

  it("rejects disabled/non-default tables and un-compilable requests with controlled failures", async () => {
    state.snapshotResults.push({ status: "unavailable", reason: "source_not_enabled" });
    expect(await readPublishedPlainMysqlDetail(input())).toMatchObject({
      status: "unavailable",
      detailExecution: { stage: "route", cause: "route_mismatch" }
    });
    expect(state.readCalls).toEqual([]);

    const badRequest = await readPublishedPlainMysqlDetail(input({
      requestArgs: { ...requestArgs, dimensions: [{ field: "qm.missing" }] }
    }));
    expect(badRequest).toMatchObject({
      status: "unavailable",
      detailExecution: { stage: "compile", cause: "compile_rejected", dispatch: { directRead: "not_sent" } }
    });
    expect(state.readCalls).toEqual([]);
  });

  it("REQ-0308: passes controlled optionKey only into internal detailExecution and never the payload", async () => {
    state.snapshotResults.push({ status: "unavailable", reason: "unsupported_option", optionKey: "timezone" });
    const result = await readPublishedPlainMysqlDetail(input());
    expect(result).toMatchObject({
      status: "unavailable",
      connectionAttempted: false,
      detailExecution: {
        stage: "config",
        cause: "unsupported_option",
        dispatch: { directRead: "not_sent" },
        unsupportedOptionKey: "timezone"
      }
    });
    expect(detailExecutionContainsSensitive((result as { detailExecution?: unknown }).detailExecution)).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(/SELECT |db\.internal|reader|secret|_lucy_detail_count/);
    expect(result).not.toHaveProperty("payload");
    expect(state.readCalls).toEqual([]);

    state.snapshotResults.push({ status: "unavailable", reason: "unsupported_option", optionKey: "raw_ssl_key" });
    expect(await readPublishedPlainMysqlDetail(input())).toMatchObject({
      status: "unavailable",
      detailExecution: { stage: "config", cause: "unsupported_option", unsupportedOptionKey: "unknown" }
    });

    state.snapshotResults.push({ status: "unavailable", reason: "unsupported_option", optionKey: "password" });
    const noTrace = await readPublishedPlainMysqlDetail(input({ traceId: undefined }));
    expect(noTrace).toEqual({ status: "unavailable", connectionAttempted: false });
    expect(JSON.stringify(noTrace)).not.toContain("unsupportedOptionKey");
  });

  it("exposes the shared static plan for explain without any database execution", async () => {
    const plan = await planPublishedPlainMysqlDetail({
      view,
      requestArgs,
      effectiveLimit: 100,
      hasForcedPolicy: false
    });
    expect(plan.status).toBe("ok");
    if (plan.status === "ok") {
      expect(plan.plan.headers).toEqual(["start_time", "app_name"]);
      expect(plan.plan.sql).toContain("WHERE t.`month` = ? LIMIT 100");
    }
    expect(state.readCalls).toEqual([]);
  });
});

describe("REQ-0267 published plain MySQL detail execution boundary", () => {
  it("returns requested headers/rows with the raw MySQL adapter and no SQL or technical count", async () => {
    const result = await readPublishedPlainMysqlDetail(input());
    expect(result).toMatchObject({ status: "ok" });
    if (result.status !== "ok") return;
    expect(result.payload).toEqual({
      connectionId: "tblu",
      headers: ["start_time", "app_name"],
      rows: [["2026-09-01", "AppA"], ["2026-09-01", "AppA"]],
      totalRows: 2,
      execution_adapter: "lucy_mysql_raw_detail"
    });
    expect(Object.keys(result.payload)).not.toContain("sql");
    expect(JSON.stringify(result)).not.toMatch(/_lucy_detail_count|SELECT /);
    expect(state.readCalls).toHaveLength(1);
    expect(state.readCalls[0]).toMatchObject({
      table: { database: "tblu", table: "qm_dau_weather_month" },
      values: ["2026-09"],
      maxRows: 100,
      projection: [{ column: "start_time", alias: "start_time" }, { column: "app_name", alias: "app_name" }]
    });
  });

  it("won't connect when pre-dispatch lease, auth or config binding has changed", async () => {
    const revoked = await readPublishedPlainMysqlDetail(input({ leaseCurrent: () => false }));
    expect(revoked).toMatchObject({
      status: "unavailable",
      connectionAttempted: false,
      detailExecution: { stage: "view", cause: "lease_revoked", dispatch: { directRead: "not_sent" } }
    });
    expect(state.readCalls).toEqual([]);

    const authChanged = await readPublishedPlainMysqlDetail(input({ revalidate: async () => false }));
    expect(authChanged).toMatchObject({
      status: "unavailable",
      connectionAttempted: false,
      detailExecution: { stage: "view", cause: "lease_revoked", dispatch: { directRead: "not_sent" } }
    });

    const snapshot = (digest: string) => ({
      status: "ok",
      snapshot: {
        connectionId: "tblu", physicalTable: "tblu.qm_dau_weather_month", database: "tblu",
        table: "qm_dau_weather_month", host: "db.internal", port: 3306, user: "reader",
        password: "secret", ssl: null, digest
      }
    });
    state.snapshotResults.push(snapshot("digest-1"), snapshot("digest-2"));
    const changed = await readPublishedPlainMysqlDetail(input());
    expect(changed).toMatchObject({
      status: "unavailable",
      connectionAttempted: false,
      detailExecution: { stage: "config", cause: "config_drift", configReason: "snapshot_changed", dispatch: { directRead: "not_sent" } }
    });
    expect(state.readCalls).toEqual([]);
  });

  it("URD-11 rejects an unreadable second snapshot before connection and keeps the original request retryable", async () => {
    const snapshot = {
      connectionId: "tblu", physicalTable: "tblu.qm_dau_weather_month", database: "tblu",
      table: "qm_dau_weather_month", host: "db.internal", port: 3306, user: "reader",
      password: "secret", ssl: null, digest: state.digest
    };
    state.snapshotResults.push({ status: "ok", snapshot }, { status: "unavailable", reason: "config_invalid" });
    expect(await readPublishedPlainMysqlDetail(input())).toMatchObject({
      status: "unavailable", connectionAttempted: false,
      detailExecution: { cause: "config_drift", configReason: "snapshot_unavailable", dispatch: { directRead: "not_sent" } }
    });
    expect(state.readCalls).toHaveLength(0);
    const retry = await readPublishedPlainMysqlDetail(input());
    expect(retry.status).toBe("ok");
    if (retry.status === "ok") retry.dispose();
    expect(state.readCalls).toHaveLength(1);
  });

  it("discards rows when publication, authorization or config changes after the database returned", async () => {
    let viewChecks = 0;
    state.viewCurrent = () => {
      viewChecks += 1;
      // plan view check (1), pre-dispatch recheck (2), post-read recheck (3) -> stale
      return viewChecks < 3;
    };
    const stale = await readPublishedPlainMysqlDetail(input());
    expect(stale).toMatchObject({
      status: "unavailable",
      connectionAttempted: true,
      detailExecution: { stage: "view", cause: "view_stale", dispatch: { directRead: "sent" } }
    });
    expect("payload" in stale).toBe(false);

    state.viewCurrent = true;
    let authChecks = 0;
    const revoked = await readPublishedPlainMysqlDetail(input({
      revalidate: async () => {
        authChecks += 1;
        return authChecks === 1; // pre-dispatch ok, post-read revoked
      }
    }));
    expect(revoked).toMatchObject({
      status: "unavailable",
      detailExecution: { stage: "view", cause: "lease_revoked", dispatch: { directRead: "sent" } }
    });
  });

  it("fails expired deadlines before planning/connecting", async () => {
    const result = await readPublishedPlainMysqlDetail(input({ timeoutMs: 0 }));
    expect(result).toMatchObject({
      status: "unavailable",
      connectionAttempted: false,
      detailExecution: { stage: "read", cause: "deadline", dispatch: { directRead: "not_sent" } }
    });
    expect(state.sourceCalls).toBe(0);
    expect(state.readCalls).toEqual([]);
  });

  it("closes the await race by checking lease/signal synchronously after revalidation", async () => {
    let lease = true;
    const result = await readPublishedPlainMysqlDetail(input({
      leaseCurrent: () => lease,
      revalidate: async () => {
        lease = false;
        return true;
      }
    }));
    expect(result).toMatchObject({
      status: "unavailable",
      connectionAttempted: false,
      detailExecution: { stage: "view", cause: "lease_revoked", dispatch: { directRead: "not_sent" } }
    });
    expect(state.readCalls).toEqual([]);
  });

  it("commitGuard checks lease again after its own async revalidation", async () => {
    let lease = true;
    let authChecks = 0;
    const result = await readPublishedPlainMysqlDetail(input({
      leaseCurrent: () => lease,
      revalidate: async () => {
        authChecks += 1;
        if (authChecks === 3) lease = false;
        return true;
      }
    }));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const verdict = await result.commitGuard();
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.detailExecution).toMatchObject({
        stage: "view", cause: "lease_revoked", dispatch: { directRead: "sent" }
      });
    }
    result.dispose();
  });

  it("success audit evidence is allowlisted and contains no SQL or values", () => {
    const summary = attachSuccessfulDetailExecutionToArgsSummary({ tool: "lucy_query" }, { elapsedMs: 12.9, rowCount: 12 });
    expect(summary.detailExecution).toEqual({
      stage: "read",
      outcome: "ok",
      dispatch: { upstreamRequest: "not_sent", directRead: "sent" },
      elapsedMs: 12,
      rowCount: 12
    });
    expect(detailExecutionContainsSensitive(summary.detailExecution)).toBe(false);
  });

  it("commitGuard discards rows if authorization/publication changes before the first write", async () => {
    let viewChecks = 0;
    state.viewCurrent = () => {
      viewChecks += 1;
      // plan view (1), pre-dispatch (2), post-read (3) pass; send-barrier guard (4) is stale
      return viewChecks <= 3;
    };
    const result = await readPublishedPlainMysqlDetail(input());
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const verdict = await result.commitGuard();
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.detailExecution).toMatchObject({
        stage: "view",
        cause: "view_stale",
        dispatch: { upstreamRequest: "not_sent", directRead: "sent" }
      });
    }
  });

  it("passes reader failures through with connectionAttempted", async () => {
    state.readResult = {
      ok: false,
      detailExecution: {
        stage: "read",
        cause: "deadline",
        dispatch: { upstreamRequest: "not_sent", directRead: "unconfirmed" }
      }
    };
    const result = await readPublishedPlainMysqlDetail(input());
    expect(result).toMatchObject({
      status: "unavailable",
      connectionAttempted: true,
      detailExecution: { stage: "read", cause: "deadline", dispatch: { directRead: "unconfirmed" } }
    });
  });
});
