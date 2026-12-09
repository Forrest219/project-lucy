import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  AUDIT_EXEC_ARGS_MAX_BYTES,
  AUDIT_SQL_MAX_BYTES,
  canonicalAuditJson,
  encodeAuditExecutionArgs,
  encodeAuditSqlText,
  maskAuditCredentials
} from "../proxy/audit-privacy.js";
import {
  classifyTargetStatementFailure,
  handleHs2ChildRequest,
  runHs2Operation
} from "../hive/hs2-worker-child.js";

function sha(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function layeredArgs(): Record<string, unknown> {
  return {
    connectionId: "probe_orders",
    measures: ["probe_orders.superstore_orders.count"],
    dimensions: Array.from({ length: 30 }, (_, index) => ({
      field: `probe_orders.superstore_orders.dimension_${index}`
    })),
    filters: Array.from({ length: 5 }, (_, index) => ({
      field: `probe_orders.superstore_orders.region_${index}`,
      values: [`华东-${index}`, `quote'${index}`]
    })),
    nested: {
      apiKey: "secret-value",
      connection: { password: "p@ss", token: "sk-live-abcdef" }
    }
  };
}

describe("REQ-0219 A2 — canonical execution args", () => {
  it("keeps all 30 dimensions and filter values while masking credential-shaped keys", () => {
    const args = layeredArgs();
    const encoded = encodeAuditExecutionArgs(args);
    const parsed = JSON.parse(encoded.json) as {
      dimensions: unknown[];
      filters: Array<{ values: string[] }>;
      nested: { apiKey: string; connection: { password: string; token: string } };
    };
    expect(parsed.dimensions).toHaveLength(30);
    expect(parsed.filters).toHaveLength(5);
    expect(parsed.filters[0].values).toEqual(["华东-0", "quote'0"]);
    expect(parsed.nested.apiKey).toBe("[REDACTED]");
    expect(parsed.nested.connection.password).toBe("[REDACTED]");
    expect(parsed.nested.connection.token).toBe("[REDACTED]");
    expect(encoded.json).not.toContain("sk-live-abcdef");
    expect(encoded.json).not.toContain("question");
    expect(encoded.json).not.toContain("followUp");

    const recomputedCanonical = canonicalAuditJson(maskAuditCredentials(args));
    expect(encoded.originalBytes).toBe(Buffer.byteLength(recomputedCanonical, "utf8"));
    expect(encoded.sha256).toBe(sha(recomputedCanonical));
  });

  it("A2b: masks cookie/bearer/session/bare key args but keeps business keys", () => {
    const masked = maskAuditCredentials({
      cookie: "c=1",
      bearerToken: "b",
      sessionId: "s",
      key: "k",
      api_key: "a",
      monkey_count: 3,
      keyword: "kw",
      sql: "select 1"
    }) as Record<string, unknown>;
    for (const name of ["cookie", "bearerToken", "sessionId", "key", "api_key"]) {
      expect(masked[name]).toBe("[REDACTED]");
    }
    expect(masked.monkey_count).toBe(3);
    expect(masked.keyword).toBe("kw");
    expect(masked.sql).toBe("select 1");
  });

  it("wraps over-limit args in parseable canonical JSON with recomputable hash", () => {
    const huge = {
      dimensions: [{ field: "probe_orders.superstore_orders.big", text: "汉".repeat(AUDIT_EXEC_ARGS_MAX_BYTES) }]
    };
    const full = canonicalAuditJson(maskAuditCredentials(huge));
    const encoded = encodeAuditExecutionArgs(huge);
    expect(encoded.truncated).toBe(true);
    const wrapper = JSON.parse(encoded.json) as {
      _lucy_truncated: boolean;
      original_bytes: number;
      sha256: string;
      preview: string;
    };
    expect(wrapper._lucy_truncated).toBe(true);
    expect(wrapper.original_bytes).toBe(Buffer.byteLength(full, "utf8"));
    expect(wrapper.sha256).toBe(sha(full));
    expect(wrapper.preview).not.toContain("\uFFFD");
    expect(Buffer.byteLength(wrapper.preview, "utf8")).toBeLessThan(AUDIT_EXEC_ARGS_MAX_BYTES);
  });

  it("encodes SQL independently at 256 KiB with its own original bytes and hash", () => {
    const sql = `SELECT '${"汉".repeat(AUDIT_SQL_MAX_BYTES)}' AS ${"x".repeat(64)}`;
    const encoded = encodeAuditSqlText(sql);
    expect(encoded.truncated).toBe(true);
    expect(encoded.originalBytes).toBe(Buffer.byteLength(sql, "utf8"));
    expect(encoded.sha256).toBe(sha(sql));
    expect(Buffer.byteLength(encoded.text, "utf8")).toBeLessThanOrEqual(AUDIT_SQL_MAX_BYTES);
    expect(encoded.text).not.toContain("\uFFFD");
  });
});

describe("REQ-0219 A2 — Hive target ExecuteStatement reporting", () => {
  class OperationStateError extends Error {}

  function fakeOperation() {
    return {
      setMaxRows: vi.fn(),
      status: async () => ({ operationState: 0 }),
      cancel: async () => undefined,
      close: async () => undefined,
      finished: () => true,
      hasMoreRows: () => false,
      fetch: async () => undefined,
      flush: vi.fn(),
      getSchema: () => ({ columns: [] }),
      getData: () => []
    };
  }

  function fakeSession(onExecute: (sql: string) => Promise<unknown>) {
    return {
      executeStatement: vi.fn(onExecute),
      getInfo: async () => ({ getValue: () => "3.1" }),
      getTables: async () => fakeOperation(),
      getColumns: async () => fakeOperation(),
      close: async () => undefined
    };
  }

  it("separates Thrift server status errors from network and timeout", () => {
    class StatusError extends Error {}
    expect(classifyTargetStatementFailure(new StatusError("Invalid query")).state).toBe("sent");
    expect(classifyTargetStatementFailure(new Error("read ECONNRESET")).state).toBe("unknown");
    expect(classifyTargetStatementFailure(
      new OperationStateError("The operation is in a timedout state")
    )).toMatchObject({ state: "unknown", reason: "timeout" });
  });

  it("reports the target handle immediately but never the default-database USE", async () => {
    const statements: string[] = [];
    const operation = fakeOperation();
    const session = fakeSession(async (sql) => {
      statements.push(sql);
      return operation;
    });
    const utils = { waitUntilReady: async () => operation, fetchAll: async () => operation };
    const send = vi.fn();
    const mutableProcess = process as unknown as { send?: (message: unknown) => boolean };
    const originalSend = mutableProcess.send;
    mutableProcess.send = send as unknown as (message: unknown) => boolean;
    try {
      const request = {
        requestId: "hs2-a2",
        op: "execute" as const,
        host: "hive.internal",
        port: 10000,
        transport: "tcp" as const,
        authKind: "nosasl" as const,
        defaultDatabase: "sales",
        sql: "SELECT 1",
        maxRows: 10
      };
      const value = await handleHs2ChildRequest(request, async () => ({
        client: { close: () => undefined },
        session: session as never,
        utils: utils as never
      }));
      expect(statements).toEqual(["USE `sales`", "SELECT 1"]);
      expect(value).toMatchObject({
        op: "execute",
        targetStatement: { state: "sent" }
      });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]?.[0]).toMatchObject({
        requestId: "hs2-a2",
        event: "target_statement",
        state: "sent"
      });
    } finally {
      mutableProcess.send = originalSend;
    }
  });

  it("reports sent for a Thrift status error and unknown for network failure", async () => {
    const operation = fakeOperation();
    class StatusError extends Error {}
    const statusSession = fakeSession(async () => { throw new StatusError("Invalid query"); });
    const statusEvents: string[] = [];
    await expect(runHs2Operation(
      statusSession as never,
      { waitUntilReady: async () => operation } as never,
      "SELECT 1",
      10,
      (fact) => statusEvents.push(fact.state)
    )).rejects.toThrow("Invalid query");
    expect(statusEvents).toEqual(["sent"]);

    const networkSession = fakeSession(async () => { throw new Error("read ECONNRESET"); });
    const networkEvents: string[] = [];
    await expect(runHs2Operation(
      networkSession as never,
      { waitUntilReady: async () => operation } as never,
      "SELECT 1",
      10,
      (fact) => networkEvents.push(fact.state)
    )).rejects.toThrow("ECONNRESET");
    expect(networkEvents).toEqual(["unknown"]);
  });
});
