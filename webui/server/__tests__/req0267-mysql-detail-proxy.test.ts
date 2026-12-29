import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishDetailFixture } from "./helpers/detail-publish.js";

const TOKEN_FULL = "req0267-mysql-full";
const TOKEN_SECOND = "req0267-mysql-second";
const INTERNAL_TOKEN = "req0267-internal";
const hash = (token: string) => "sha256:" + createHash("sha256").update(token).digest("hex");

const F0_ROWS: Array<[number, string, string, string, string]> = [
  [1, "2026-09-01", "2026-09", "WeatherA", "1.10000"],
  [2, "2026-09-02", "2026-09", "WeatherB", "2.20000"],
  [2, "2026-09-02", "2026-09", "WeatherB", "2.20000"],
  [3, "2026-09-03", "2026-09", "WeatherC", "3.30000"],
  [4, "2026-09-04", "2026-09", "WeatherD", "4.40000"],
  [5, "2026-09-05", "2026-09", "WeatherE", "5.50000"],
  [6, "2026-09-06", "2026-09", "WeatherF", "6.60000"],
  [7, "2026-09-07", "2026-09", "WeatherG", "7.70000"],
  [8, "2026-09-08", "2026-09", "WeatherH", "8.80000"],
  [9, "2026-09-09", "2026-09", "WeatherI", "9.90000"],
  [10, "2026-09-10", "2026-09", "WeatherJ", "10.10000"],
  [11, "2026-09-11", "2026-09", "WeatherK", "11.11000"]
];

const mysqlState = vi.hoisted(() => ({
  createCalls: 0,
  destroyCalls: 0,
  sessionIds: [] as number[],
  destroyedSessionIds: [] as number[],
  prepared: [] as string[],
  onPrepared: undefined as (() => void | Promise<void>) | undefined,
  onRows: undefined as (() => void | Promise<void>) | undefined,
  onDataExecute: undefined as ((sessionId: number, emit: (event: string, ...args: unknown[]) => void) => Promise<void> | void) | undefined,
  destroyThrows: false,
  doubleCallback: false,
  extraBlob: false,
  executes: [] as Array<{ sql: string; values: unknown[]; options: Record<string, unknown> }>,
  fail: null as null | "metadata_drift" | "sql_reject" | "connect_error"
}));

vi.mock("mysql2", () => ({
  createConnection: (options: Record<string, unknown>) => {
    mysqlState.createCalls += 1;
    const sessionId = mysqlState.createCalls;
    mysqlState.sessionIds.push(sessionId);
    void options;
    const listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
    const on = (event: string, handler: (...args: unknown[]) => void) => {
      (listeners[event] ??= []).push(handler);
      return connection;
    };
    const emit = (event: string, ...args: unknown[]) => {
      for (const handler of [...(listeners[event] ?? [])]) handler(...args);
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
        mysqlState.destroyCalls += 1;
        mysqlState.destroyedSessionIds.push(sessionId);
        if (mysqlState.destroyThrows) throw new Error("simulated_destroy_error");
      },
      prepare(sql: string, ready: (error: null, statement: unknown) => void) {
        mysqlState.prepared.push(sql);
        Promise.resolve(mysqlState.onPrepared?.()).then(() => {
          const stmt = {
            execute: (values: unknown[]) => connection.execute({ sql, values }),
            close() {}
          };
          ready(null, stmt);
          if (mysqlState.doubleCallback) ready(null, stmt);
        });
      },
      execute(options: Record<string, unknown>) {
        const call = {
          sql: String(options.sql),
          values: Array.isArray(options.values) ? options.values as unknown[] : [],
          options
        };
        mysqlState.executes.push(call);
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
          if (call.sql.startsWith("SELECT VERSION()")) {
            const probe = [
              "8.0.36", "MySQL Community Server - GPL",
              "6f9f0d0e-3b0a-11ee-9a6a-0242ac120002", "tblu", "",
              "+00:00", "utf8mb4", "utf8mb4_0900_ai_ci"
            ];
            emitCommand("fields", probe.map((_, i) => ({ name: `p${i}`, columnType: 0xfd })));
            emitCommand("result", probe);
            emitCommand("end");
            return;
          }
          if (call.sql.startsWith("SELECT ? AS `lucy_param_probe`")) {
            emitCommand("fields", [{ name: "lucy_param_probe", columnType: 0xfd }]);
            emitCommand("result", ["lucy-param-probe"]);
            emitCommand("end");
            return;
          }
          if (call.sql.includes("information_schema.COLUMNS")) {
            const metadata = [
              ["id", "int", "int", "YES", 10, 0, 0, null, 1],
              ["start_time", "date", "date", "YES", null, null, 0, null, 2],
              ["month", "char", "char(20)", "YES", null, null, 0, 20, 3],
              ["app_name", "char", "char(64)", "YES", null, null, 0, 64, 4],
              ["dau", "decimal", mysqlState.fail === "metadata_drift" ? "decimal(10,4)" : "decimal(10,5)", "YES", 10, mysqlState.fail === "metadata_drift" ? 4 : 5, 0, null, 5]
            ];
            if (mysqlState.extraBlob) metadata.push(["unused_payload", "blob", "blob", "YES", null, null, null, 65535, 6]);
            emitCommand("fields", metadata[0]!.map((_, i) => ({ name: `m${i}`, columnType: 0xfd })));
            for (const row of metadata) emitCommand("result", row);
            emitCommand("end");
            return;
          }
          // Approved data SELECT only; parse requested aliases from SQL.
          const aliases = [...call.sql.matchAll(/ AS `([^`]+)`/g)].map((match) => match[1]!);
          if (mysqlState.fail === "sql_reject") {
            emitCommand("error", Object.assign(new Error("syntax"), { errno: 1064, code: "ER_PARSE_ERROR" }));
            return;
          }
          const typeOf: Record<string, number> = {
            id: 0x08, start_time: 0x0a, month: 0xfd, app_name: 0xfd, dau: 0xf6
          };
          const sourceColumns = ["id", "start_time", "month", "app_name", "dau"] as const;
          const indexes = aliases.map((alias) => sourceColumns.indexOf(alias as typeof sourceColumns[number]));
          if (indexes.some((index) => index < 0)) {
            emitCommand("error", Object.assign(new Error("unknown column"), { errno: 1054, code: "ER_BAD_FIELD_ERROR" }));
            return;
          }
          void (async () => {
            if (mysqlState.onDataExecute) {
              await mysqlState.onDataExecute(sessionId, emitCommand);
            }
            emitCommand("fields", aliases.map((alias) => ({ name: alias, columnType: typeOf[alias] ?? 0xfd })));
            const limitMatch = call.sql.match(/LIMIT (\d+)/);
            const limit = limitMatch ? Number(limitMatch[1]) : F0_ROWS.length;
            const rows = call.sql.includes(" IS NULL") ? [] : F0_ROWS;
            for (const row of rows.slice(0, limit)) {
              emitCommand("result", indexes.map((index) => row[index] ?? null));
            }
            await mysqlState.onRows?.();
            emitCommand("end");
            if (mysqlState.doubleCallback) {
              emitCommand("end");
              emitCommand("error", Object.assign(new Error("late_duplicate_error"), { code: "ECONNRESET" }));
            }
          })();
        });
        return command;
      }
    };
    queueMicrotask(() => {
      if (mysqlState.fail === "connect_error") {
        emit("error", Object.assign(new Error("refused"), { code: "ECONNREFUSED" }));
      } else {
        emit("connect");
      }
    });
    return connection;
  }
}));

const KTX_YAML = `connections:
  tblu:
    driver: mysql
    readonly: true
    enabled_tables:
      - tblu.qm_dau_weather_month
    host: 127.0.0.1
    port: 3306
    database: tblu
    username: lucy_readonly
    password: file:.ktx/secrets/tblu-password
    schemas:
      - tblu
`;

const ACCESS_YAML = `roles:
  tblu_full:
    permission_model_version: 2
    allow:
      connections:
        - tblu
      tableSelectors:
        - connection: tblu
          schema: tblu
          row_access: all
          names:
            - qm_dau_weather_month
      tools:
        - lucy_catalog
        - lucy_query
        - lucy_read_source
        - lucy_explain_query
users:
  - id: demo_agent
    enabled: true
    role: tblu_full
    tokens:
      - hash: "${hash(TOKEN_FULL)}"
        label: full
        created: 2026-12-15
  - id: demo_agent_b
    enabled: true
    role: tblu_full
    tokens:
      - hash: "${hash(TOKEN_SECOND)}"
        label: second
        created: 2026-12-15
defaults:
  deny_tools: []
`;

const MANIFEST_YAML = `tables:
  qm_dau_weather_month:
    table: tblu.qm_dau_weather_month
    columns:
      - name: id
        type: int(11)
        nullable: true
      - name: start_time
        type: date
        nullable: true
      - name: month
        type: char(20)
        nullable: true
      - name: app_name
        type: char(64)
        nullable: true
      - name: dau
        type: decimal(10,5)
        nullable: true
`;

const OVERLAY_YAML = `name: qm_dau_weather_month
grain:
  - id
  - start_time
  - month
  - app_name
  - dau
`;

const ORIGINAL_REQUEST = {
  connectionId: "tblu",
  dimensions: [{ field: "qm_dau_weather_month.start_time" }, { field: "qm_dau_weather_month.app_name" }],
  filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }],
  limit: 100
};

const FIVE_COLUMN_REQUEST = {
  connectionId: "tblu",
  dimensions: [
    { field: "qm_dau_weather_month.id" },
    { field: "qm_dau_weather_month.start_time" },
    { field: "qm_dau_weather_month.month" },
    { field: "qm_dau_weather_month.app_name" },
    { field: "qm_dau_weather_month.dau" }
  ],
  filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }],
  limit: 100
};

let projectRoot: string;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT", "LUCY_AUDIT_DB", "KTX_INTERNAL_TOKEN", "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT", "LUCY_CONTENT_ROOT", "LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION",
  "LUCY_QUERY_REQUIRE_BUSINESS_MEASURES"
] as const;

beforeEach(async () => {
  vi.resetModules();
  mysqlState.createCalls = 0;
  mysqlState.destroyCalls = 0;
  mysqlState.sessionIds = [];
  mysqlState.destroyedSessionIds = [];
  mysqlState.prepared = [];
  mysqlState.onPrepared = undefined;
  mysqlState.onRows = undefined;
  mysqlState.onDataExecute = undefined;
  mysqlState.destroyThrows = false;
  mysqlState.doubleCallback = false;
  mysqlState.extraBlob = false;
  mysqlState.executes = [];
  mysqlState.fail = null;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0267-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, ".ktx", "secrets"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "tblu", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, ".ktx", "secrets", "tblu-password"), "local-test-password", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "tblu", "_schema", "tblu.yaml"), MANIFEST_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "tblu", "qm_dau_weather_month.yaml"), OVERLAY_YAML, "utf8");
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_CONTENT_ROOT = ".";
  delete process.env.LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION;
  delete process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
  await publishDetailFixture(projectRoot);
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  await rm(projectRoot, { recursive: true, force: true });
});

type Seen = { toolName?: string; args?: unknown };

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

async function startProxy(seen: Seen[], maxBufferBytes?: number): Promise<{ port: number; close: () => Promise<void> }> {
  const upstream: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const raw = await readBody(req);
    let body: Record<string, unknown> | undefined;
    try { body = JSON.parse(raw) as Record<string, unknown>; } catch { body = undefined; }
    const params = body?.params as { name?: string; arguments?: unknown } | undefined;
    seen.push({ toolName: params?.name, args: params?.arguments });
    if (body?.method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-s1" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "ktx", version: "0" }, capabilities: { tools: {} } } }));
      return;
    }
    if (body?.method === "notifications/initialized") { res.writeHead(202); res.end(); return; }
    if (body?.method === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [
        { name: "sl_query", description: "internal", inputSchema: { type: "object" } },
        { name: "sl_read_source", description: "internal", inputSchema: { type: "object" } }
      ] } }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0", id: body?.id,
      result: { content: [{ type: "text", text: JSON.stringify({ rows: [{ unexpected: "upstream" }], truncated: false }) }] }
    }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy(maxBufferBytes === undefined ? {} : {
    responseCommit: { maxBufferBytes, wallClockMs: 10000 }
  });
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  };
}

function expectDetailFeedback(result: { data?: Record<string, unknown>; content?: Array<{ text?: string }> }) {
  const traceId = (result.data?.recovery as { traceId?: string } | undefined)?.traceId;
  expect(traceId).toMatch(/^trace_/);
  expect(result.data?.feedback).toMatchObject({ version: 1, category: "availability", traceId });
  expect(result.content?.[0]?.text).toContain("本次明细未完成");
  expect(result.content?.[0]?.text).toContain("下一步");
  expect(JSON.stringify(result)).not.toContain("detailExecution");
}

async function call(
  port: number,
  id: string,
  name: string,
  args: unknown,
  opts?: { token?: string; signal?: AbortSignal; sessionId?: string }
): Promise<{
  text: string;
  result: {
    isError?: boolean;
    content?: Array<{ text?: string }>;
    data?: Record<string, unknown>;
    structuredContent?: Record<string, unknown>;
    _meta?: { lucy?: Record<string, unknown> };
  };
}> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${opts?.token ?? TOKEN_FULL}`,
      "mcp-session-id": opts?.sessionId ?? "sess-1"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
    ...(opts?.signal ? { signal: opts.signal } : {})
  });
  const body = await res.json() as {
    result: {
      isError?: boolean;
      content?: Array<{ text?: string }>;
      data?: Record<string, unknown>;
      _meta?: { lucy?: Record<string, unknown> };
    };
  };
  return { text: body.result?.content?.[0]?.text ?? "", result: body.result };
}

describe("REQ-0267 plain MySQL raw detail via pure MCP proxy", () => {
  it.each(["rotation", "prepare_failure", "disconnect", "revocation", "stale_budget"] as const)(
    "MD-05/08: delayed ledger prepare with %s never reports a delivered result or repeats the read",
    async (mode) => {
      const seen: Seen[] = [];
      const proxy = await startProxy(seen);
      const { ReleaseLedger } = await import("../security/ledger");
      const { questionBudget } = await import("../proxy/question-experience");
      const ledger = ReleaseLedger.prototype;
      const originalPrepare = ledger.prepare;
      let resume!: () => void;
      const paused = new Promise<void>((resolve) => { resume = resolve; });
      const prepare = vi.spyOn(ledger, "prepare").mockImplementationOnce(async function (
        this: InstanceType<typeof ReleaseLedger>, ctx, summary
      ) {
        await paused;
        if (mode === "prepare_failure") return {
          ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "test failure"
        };
        return originalPrepare.call(this, ctx, summary);
      });
      const failed = vi.spyOn(ledger, "failed");
      const delivered = vi.spyOn(ledger, "delivered");
      const settle = vi.spyOn(questionBudget, "settle");
      const snapshot = vi.spyOn(questionBudget, "snapshotScope");
      const id = "md08-" + mode;
      const secret = path.join(projectRoot, ".ktx", "secrets", "tblu-password");
      const controller = new AbortController();
      const request = fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_FULL}`, "mcp-session-id": "sess-1" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call",
          params: { name: "lucy_query", arguments: ORIGINAL_REQUEST } })
      }).then(async (res) => ({ status: res.status, body: await res.text() }));
      try {
        await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(1), { timeout: 5000 });
        expect(mysqlState.destroyCalls).toBe(1);
        if (mode === "stale_budget") snapshot.mockReturnValueOnce(null);
        if (mode === "rotation") await writeFile(secret, "rotated-test-password");
        if (mode === "revocation") {
          const { narrowAuthorization } = await import("../proxy/authorization-barrier");
          await narrowAuthorization({ kind: "all" });
        }
        if (mode === "disconnect") {
          controller.abort();
          await expect(request).rejects.toMatchObject({ name: "AbortError" });
          await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
        }
        resume();
        let bytes = 0;
        if (mode !== "disconnect") {
          const response = await request;
          expect(response.body).not.toContain("WeatherA");
          bytes = Buffer.byteLength(response.body);
          if (mode === "prepare_failure") expect(response.status).toBe(503);
          else if (mode === "revocation") {
            expect(response.status).toBe(403);
            expect(response.body).not.toContain("recovery");
          } else if (mode === "stale_budget") {
            expect(JSON.parse(response.body).result.isError).toBe(true);
            expect(response.body).not.toContain("recovery");
          } else {
            const result = JSON.parse(response.body).result;
            expect(result).toMatchObject({
              isError: true, data: { reason: "raw_detail_execution_unavailable", recovery: expect.any(Object) }
            });
            expectDetailFeedback(result);
          }
        }
        const db = new Database(process.env.LUCY_AUDIT_DB!, { readonly: true });
        try {
          await vi.waitFor(() => {
            const audit = db.prepare("SELECT outcome, response_row_count, response_bytes FROM access_log WHERE request_id = ?").all(id);
            expect(audit).toEqual([{ outcome: "error", response_row_count: null, response_bytes: bytes }]);
          });
        } finally { db.close(); }
        expect(failed).toHaveBeenCalledTimes(1);
        expect(delivered).not.toHaveBeenCalled();
        expect(settle).toHaveBeenCalledTimes(1);
        expect(settle.mock.calls[0]?.[2]?.failedKind).toBe(mode === "disconnect" ? "upstream_disconnect" : "tool_is_error");
        expect(mysqlState.executes.filter(call => call.sql.startsWith("SELECT t."))).toHaveLength(1);
        await writeFile(secret, "local-test-password");
        const retry = await call(proxy.port, id + "-retry", "lucy_query", ORIGINAL_REQUEST);
        expect(JSON.parse(retry.text).rows).toHaveLength(12);
        expect(seen.some(entry => entry.toolName === "sl_query")).toBe(false);
      } finally {
        resume();
        await request.catch(() => undefined);
        prepare.mockRestore();
        failed.mockRestore();
        delivered.mockRestore();
        settle.mockRestore();
        snapshot.mockRestore();
        await proxy.close();
      }
    }
  );

  it("MD-05: rechecks authorization after prepare and never returns execution recovery on revocation", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    const acl = await import("../proxy/acl");
    const effective = acl.effectivePermissions;
    const check = vi.spyOn(acl, "effectivePermissions");
    mysqlState.onPrepared = () => {
      check.mockImplementationOnce(async (...args) => {
        const resolved = await effective(...args);
        return resolved.ok ? {
          ...resolved, permissions: { ...resolved.permissions, snapshotHash: "new-generation" }
        } : resolved;
      });
    };
    try {
      const failed = await call(proxy.port, "md05-revoked", "lucy_query", ORIGINAL_REQUEST);
      expect(failed.result.isError).toBe(true);
      expect(failed.result.data?.recovery).toBeUndefined();
      expect(failed.result.data?.feedback).toMatchObject({
        category: "unknown", userMessage: "本次明细未完成，发送前校验未通过。"
      });
      expect(failed.text).not.toContain("授权已失效");
      expect(failed.text).not.toContain("重试");
      expect(mysqlState.prepared).toHaveLength(1);
      expect(mysqlState.executes.some(call => call.sql.startsWith("SELECT t."))).toBe(false);
      expect(mysqlState.destroyCalls).toBe(1);
      mysqlState.onPrepared = undefined;
      const recovered = await call(proxy.port, "md05-restored", "lucy_query", ORIGINAL_REQUEST);
      expect(JSON.parse(recovered.text).rows).toHaveLength(12);
      expect(mysqlState.executes.filter(call => call.sql.startsWith("SELECT t."))).toHaveLength(1);
      expect(seen.some(entry => entry.toolName === "sl_query")).toBe(false);
    } finally {
      check.mockRestore();
      await proxy.close();
    }
  });

  it.each(["onPrepared", "onRows"] as const)(
    "MD-05: rejects configuration drift at %s without replay and recovers on a fresh connection",
    async (stage) => {
      const seen: Seen[] = [];
      const proxy = await startProxy(seen);
      const config = path.join(projectRoot, "ktx.yaml");
      const secret = path.join(projectRoot, ".ktx", "secrets", "tblu-password");
      mysqlState[stage] = () => {
        if (stage === "onPrepared") writeFileSync(config, KTX_YAML.replace("port: 3306", "port: 3307"));
        else writeFileSync(secret, "rotated-test-password");
      };
      try {
        const failed = await call(proxy.port, "md05-" + stage, "lucy_query", ORIGINAL_REQUEST);
        expect(failed.result.isError).toBe(true);
        expect(failed.result.data?.reason).toBe("raw_detail_execution_unavailable");
        expectDetailFeedback(failed.result);
        expect(JSON.stringify(failed)).not.toContain("WeatherA");
        const businessReads = () => mysqlState.executes.filter((call) => call.sql.startsWith("SELECT t."));
        const sent = stage === "onPrepared" ? 0 : 1;
        expect(businessReads()).toHaveLength(sent);
        expect(mysqlState.destroyCalls).toBe(1);
        mysqlState[stage] = undefined;
        await writeFile(config, KTX_YAML);
        await writeFile(secret, "local-test-password");
        const recovered = await call(proxy.port, "md05-retry", "lucy_query", ORIGINAL_REQUEST);
        expect(JSON.parse(recovered.text).rows).toEqual(F0_ROWS.map(row => [row[1], row[3]]));
        expect(mysqlState.createCalls).toBe(2);
        expect(mysqlState.destroyCalls).toBe(2);
        expect(businessReads()).toHaveLength(sent + 1);
        expect(seen.some((entry) => entry.toolName === "sl_query")).toBe(false);
      } finally { await proxy.close(); }
    }
  );

  it("MD-08: records a response buffer rejection without reporting delivered rows", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, 512);
    try {
      const res = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_FULL}`, "mcp-session-id": "sess-1" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "md08-size", method: "tools/call",
          params: { name: "lucy_query", arguments: ORIGINAL_REQUEST } })
      });
      expect(res.status).toBe(502);
      const response = await res.text();
      expect(JSON.parse(response)).toMatchObject({ error: { code: -32005, data: { code: "RESPONSE_TOO_LARGE" } } });
      const db = new Database(process.env.LUCY_AUDIT_DB!, { readonly: true });
      try {
        await vi.waitFor(() => {
          const audit = db.prepare("SELECT outcome, response_row_count, response_bytes, error_detail, primary_status FROM access_log WHERE request_id = ?").all("md08-size");
          expect(audit).toEqual([{ outcome: "error", primary_status: "failed", response_row_count: null,
            response_bytes: Buffer.byteLength(response), error_detail: "response_too_large" }]);
        });
      } finally { db.close(); }
      expect(mysqlState.executes.filter((call) => call.sql.startsWith("SELECT t."))).toHaveLength(1);
      expect(seen.some((call) => call.toolName === "sl_query")).toBe(false);
    } finally { await proxy.close(); }
  });

  it("MD-01: original two-column request returns all 12 rows with duplicate preserved and zero KTX dispatch", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const response = await call(proxy.port, "md01-two", "lucy_query", ORIGINAL_REQUEST);
      expect(response.result.isError).not.toBe(true);
      const payload = JSON.parse(response.text) as {
        headers: string[];
        rows: Array<Array<unknown>>;
        answer_verifiability?: unknown;
      };
      expect(payload.headers).toEqual(["start_time", "app_name"]);
      expect(payload.rows).toHaveLength(12);
      expect(JSON.stringify(payload)).not.toContain("_lucy_detail_count");
      expect(payload.answer_verifiability).toBeDefined();
      expect(response.result._meta?.lucy?.executionAdapter).toBe("lucy_mysql_raw_detail");
      expect(response.result._meta?.lucy?.detailMode).toBeUndefined();
      // 11 unique projected values + one duplicate copy = 12 physical rows.
      expect(new Set(payload.rows.map((row) => JSON.stringify(row))).size).toBe(11);

      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
      const dataCalls = mysqlState.executes.filter((call) => call.sql.startsWith("SELECT t."));
      expect(dataCalls).toHaveLength(1);
      expect(mysqlState.prepared).toEqual([dataCalls[0]!.sql]);
      expect(dataCalls[0]!.sql).toBe(
        "SELECT t.`start_time` AS `start_time`, t.`app_name` AS `app_name` "
        + "FROM `tblu`.`qm_dau_weather_month` AS t WHERE t.`month` = ? LIMIT 100"
      );
      expect(dataCalls[0]!.values).toEqual(["2026-09"]);
      expect(mysqlState.createCalls).toBe(1);
      expect(mysqlState.destroyCalls).toBe(1);
    } finally { await proxy.close(); }
  });

  it("MD-01: an unused BLOB cannot send a two-column query back to grouped execution", async () => {
    mysqlState.extraBlob = true;
    await writeFile(path.join(projectRoot, "semantic-layer", "tblu", "_schema", "tblu.yaml"),
      MANIFEST_YAML + "      - name: unused_payload\n        type: blob\n        nullable: true\n");
    await publishDetailFixture(projectRoot);
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const response = await call(proxy.port, "md01-extra", "lucy_query", ORIGINAL_REQUEST);
      expect(response.result.isError).not.toBe(true);
      expect(JSON.parse(response.text).rows).toEqual(F0_ROWS.map(row => [row[1], row[3]]));
      expect(mysqlState.prepared).toHaveLength(1);
      expect(mysqlState.prepared[0]).not.toContain("unused_payload");
      const unsupported = await call(proxy.port, "md01-selected", "lucy_query", {
        ...ORIGINAL_REQUEST, dimensions: [{ field: "qm_dau_weather_month.unused_payload" }]
      });
      expect(unsupported.result.isError).toBe(true);
      expect(mysqlState.prepared).toHaveLength(1);
      expect(seen.filter(entry => entry.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("MD-03: legacy equality and structured NULL filters reach the bound detail plan", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const field = "qm_dau_weather_month.month";
      for (const [id, filter, sql, values, count] of [
        ["legacy", field + " = '2026-09'", "= ?", ["2026-09"], 12],
        ["literal", field + " IN ('2026-09', 'O''Brien.month')", "IN (?, ?)", ["2026-09", "O'Brien.month"], 12],
        ["null", { field, op: "is_null" }, "IS NULL", [], 0],
        ["nonnull", { field, op: "is_not_null" }, "IS NOT NULL", [], 12]
      ] as const) {
        const result = await call(proxy.port, id, "lucy_query", { ...ORIGINAL_REQUEST, filters: [filter] });
        expect(result.result.isError).not.toBe(true);
        expect(JSON.parse(result.text).rows).toHaveLength(count);
        const data = mysqlState.executes.at(-1)!;
        expect(data.sql).toContain("WHERE t.`month` " + sql);
        expect(data.values).toEqual(values);
      }
      expect(mysqlState.prepared).toHaveLength(4);
      expect(seen.filter(entry => entry.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it.each([
    ["engine conflict", "    engine: mysql\n    dialect: doris", 0],
    ["session mismatch", '    timezone: "+08:00"', 1]
  ] as const)("MD-07: reject %s before business dispatch", async (id, config, connects) => {
    await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML.replace("    driver: mysql", "    driver: mysql\n" + config));
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const result = await call(proxy.port, id, "lucy_query", ORIGINAL_REQUEST);
      expect(result.result.isError).toBe(true);
      expect(mysqlState.createCalls).toBe(connects);
      expect(mysqlState.prepared).toHaveLength(0);
      expect(mysqlState.executes.every(entry => !entry.sql.startsWith("SELECT t."))).toBe(true);
      expect(seen.filter(entry => entry.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("MD-01: explicit five-column control request returns the same 12 rows cell-for-cell", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const response = await call(proxy.port, "md01-five", "lucy_query", FIVE_COLUMN_REQUEST);
      expect(response.result.isError).not.toBe(true);
      const payload = JSON.parse(response.text) as { headers: string[]; rows: Array<Array<unknown>> };
      expect(payload.headers).toEqual(["id", "start_time", "month", "app_name", "dau"]);
      expect(payload.rows).toHaveLength(12);
      expect(payload.rows.map((row) => JSON.stringify(row))).toEqual(F0_ROWS.map((row) => JSON.stringify(row)));
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("MD-01: explain sharing the static local plan performs zero database connections", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const explained = await call(proxy.port, "md01-explain", "lucy_explain_query", ORIGINAL_REQUEST);
      expect(explained.result.isError).not.toBe(true);
      const parsed = JSON.parse(explained.text) as {
        executionMode: string;
        executed: boolean;
        detailPlanning?: Record<string, unknown>;
      };
      expect(parsed.executionMode).toBe("plan_only");
      expect(parsed.executed).toBe(false);
      expect(parsed.detailPlanning).toMatchObject({
        available: true,
        expandedDimensions: [
          "qm_dau_weather_month.start_time",
          "qm_dau_weather_month.app_name"
        ],
        rawDetailExecution: {
          adapter: "lucy_mysql_raw_detail",
          eligible: true,
          projection: ["start_time", "app_name"]
        }
      });
      expect(mysqlState.createCalls).toBe(0);
      expect(mysqlState.executes).toHaveLength(0);
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("MD-03: row-cap disclosure reports L-1/L/L+1 outcomes with duplicates occupying rows", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      for (const [limit, expectedRows, mayHaveMore] of [
        [11, 11, true],
        [12, 12, true],
        [13, 12, false]
      ] as const) {
        const response = await call(proxy.port, `md03-${limit}`, "lucy_query", { ...ORIGINAL_REQUEST, limit });
        expect(response.result.isError).not.toBe(true);
        const payload = JSON.parse(response.text) as {
          rows: Array<Array<unknown>>;
          answer_verifiability?: { rowCap?: Record<string, unknown> };
        };
        expect(payload.rows).toHaveLength(expectedRows);
        expect(payload.answer_verifiability?.rowCap).toMatchObject({
          requestedLimit: limit,
          effectiveLimit: limit,
          returnedRows: expectedRows,
          mayHaveMore,
          clamped: false
        });
      }
      expect(mysqlState.executes.filter((call) => call.sql.startsWith("SELECT t."))).toHaveLength(3);
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("MD-07: published structure drift fails closed as raw_detail_execution_unavailable without grouped fallback", async () => {
    mysqlState.fail = "metadata_drift";
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const response = await call(proxy.port, "md07-drift", "lucy_query", ORIGINAL_REQUEST);
      expect(response.result.isError).toBe(true);
      expect(response.text).toContain("本次明细未完成");
      expect(response.result.data?.reason).toBe("raw_detail_execution_unavailable");
      expectDetailFeedback(response.result);
      const recovery = response.result.data?.recovery as { owner?: string; action?: string; traceId?: string } | undefined;
      expect(recovery?.owner).toBe("operations");
      expect(recovery?.traceId).toMatch(/^trace_/);
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
      expect(mysqlState.executes.some((call) => call.sql.startsWith("SELECT t."))).toBe(false);
    } finally { await proxy.close(); }
  });

  it("URD-11/13: the same request recovers after structure reconciliation, reload invalidates its evidence", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    const { runDetailReadinessSelfCheck, getCachedDetailReadinessReport } = await import("../detail-readiness-runtime");
    const { clearExecutionRuntimeObservations, snapshotExecutionRuntimeObservations } = await import("../mcp-runtime-state");
    const observe = async () => (await runDetailReadinessSelfCheck(projectRoot)).detailExecutionSummary;
    try {
      mysqlState.fail = "metadata_drift";
      const failed = await call(proxy.port, "urd11-drift", "lucy_query", ORIGINAL_REQUEST);
      expect(failed.result.isError).toBe(true);
      expect(JSON.stringify(failed.result)).not.toContain("configReason");
      await vi.waitFor(async () => expect(await observe()).toEqual({ verifiedSources: 0, configRejectedSources: 1 }));
      expect(mysqlState.executes.some((call) => call.sql.startsWith("SELECT t."))).toBe(false);
      mysqlState.fail = null;
      const recovered = await call(proxy.port, "urd11-stable", "lucy_query", ORIGINAL_REQUEST);
      expect(JSON.parse(recovered.text).rows).toEqual(F0_ROWS.map(row => [row[1], row[3]]));
      await vi.waitFor(async () => expect(await observe()).toEqual({ verifiedSources: 1, configRejectedSources: 0 }));
      expect(JSON.stringify(getCachedDetailReadinessReport())).not.toContain("tblu");
      // A local reader did not exercise the KTX connection.
      expect(snapshotExecutionRuntimeObservations()).toEqual([]);
      clearExecutionRuntimeObservations();
      expect(getCachedDetailReadinessReport()?.detailExecutionSummary?.verifiedSources ?? 0).toBe(0);
      expect(await observe()).toEqual({ verifiedSources: 0, configRejectedSources: 0 });
      expect(mysqlState.executes.filter((call) => call.sql.startsWith("SELECT t."))).toHaveLength(1);
      expect(seen.some(entry => entry.toolName === "sl_query")).toBe(false);
    } finally { await proxy.close(); }
  });

  it("MD-06: driver error and connection failure are controlled failures with recovery and no replay", async () => {
    mysqlState.fail = "sql_reject";
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const response = await call(proxy.port, "md06-sql", "lucy_query", ORIGINAL_REQUEST);
      expect(response.result.isError).toBe(true);
      expect(response.result.data?.reason).toBe("raw_detail_execution_unavailable");
      expectDetailFeedback(response.result);
      expect(mysqlState.executes.filter((call) => call.sql.startsWith("SELECT t."))).toHaveLength(1);
      expect(mysqlState.destroyCalls).toBe(1);
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("connection-level failure is reported as a controlled planning/connect handoff without data dispatch", async () => {
    mysqlState.fail = "connect_error";
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const response = await call(proxy.port, "connect-fail", "lucy_query", ORIGINAL_REQUEST);
      expect(response.result.isError).toBe(true);
      expect(response.result.data?.reason).toBe("raw_detail_execution_unavailable");
      expectDetailFeedback(response.result);
      expect(mysqlState.executes).toHaveLength(0);
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it.each(["onPrepared", "onRows"] as const)(
    "MD-05: real publish generation cutover at %s prevents old row delivery, never replays and recovers cleanly",
    async (stage) => {
      const seen: Seen[] = [];
      const proxy = await startProxy(seen);
      mysqlState[stage] = async () => {
        await publishDetailFixture(projectRoot);
      };
      try {
        const failed = await call(proxy.port, `md05-real-pub-${stage}`, "lucy_query", ORIGINAL_REQUEST);
        expect(failed.result.isError).toBe(true);
        expect(failed.result.data?.reason).toBe("raw_detail_execution_unavailable");
        expect(JSON.stringify(failed)).not.toContain("WeatherA");
        const businessReads = () => mysqlState.executes.filter((entry) => entry.sql.startsWith("SELECT t."));
        expect(businessReads()).toHaveLength(stage === "onPrepared" ? 0 : 1);
        expect(mysqlState.destroyCalls).toBe(1);
        const db = new Database(process.env.LUCY_AUDIT_DB!, { readonly: true });
        try {
          await vi.waitFor(() => {
            const rows = db.prepare(
              "SELECT outcome, response_row_count FROM access_log WHERE request_id = ?"
            ).all(`md05-real-pub-${stage}`);
            expect(rows).toEqual([{ outcome: "error", response_row_count: null }]);
          });
        } finally { db.close(); }
        mysqlState[stage] = undefined;
        const recovered = await call(proxy.port, `md05-real-pub-ok-${stage}`, "lucy_query", ORIGINAL_REQUEST);
        expect(recovered.result.isError).not.toBe(true);
        expect(JSON.parse(recovered.text).rows).toHaveLength(12);
        expect(seen.some((entry) => entry.toolName === "sl_query")).toBe(false);
      } finally { await proxy.close(); }
    }
  );

  it("MD-05: capacity limit rejects saturated token with zero dispatch while another identity succeeds and slot recovers", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    const { setMcpExecutionCapacityForTests, getMcpExecutionCapacity } = await import("../runtime/mcp-execution-capacity");
    setMcpExecutionCapacityForTests({ token: 1, agent: 2, connection: 3, global: 4 });
    let releaseFirst!: () => void;
    const firstEntered = new Promise<void>((resolve) => {
      mysqlState.onDataExecute = async (sessionId) => {
        if (sessionId !== 1) return;
        resolve();
        await new Promise<void>((done) => { releaseFirst = done; });
      };
    });
    try {
      const firstPromise = call(proxy.port, "md05-cap-1", "lucy_query", ORIGINAL_REQUEST);
      await firstEntered;
      const rejected = await call(proxy.port, "md05-cap-reject", "lucy_query", ORIGINAL_REQUEST);
      expect(rejected.result.isError).toBe(true);
      expect(rejected.result.data?.reason).toBe("question_budget_concurrency_exceeded");
      expect(mysqlState.createCalls).toBe(1);
      const otherIdentity = await call(proxy.port, "md05-cap-other", "lucy_query", ORIGINAL_REQUEST, {
        token: TOKEN_SECOND,
        sessionId: "sess-2"
      });
      expect(otherIdentity.result.isError).not.toBe(true);
      expect(JSON.parse(otherIdentity.text).rows).toHaveLength(12);
      releaseFirst();
      const firstDone = await firstPromise;
      expect(firstDone.result.isError).not.toBe(true);
      expect(JSON.parse(firstDone.text).rows).toHaveLength(12);
      await vi.waitFor(() => {
        expect(getMcpExecutionCapacity().snapshot().global.active).toBe(0);
      });
      const retry = await call(proxy.port, "md05-cap-retry", "lucy_query", ORIGINAL_REQUEST);
      expect(JSON.parse(retry.text).rows).toHaveLength(12);
      expect(seen.some((entry) => entry.toolName === "sl_query")).toBe(false);
    } finally {
      setMcpExecutionCapacityForTests();
      await proxy.close();
    }
  });

  it("MD-06: single-slot disconnect destroys old session, releases capacity, isolates new session J and ignores late callbacks", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    const { setMcpExecutionCapacityForTests, getMcpExecutionCapacity } = await import("../runtime/mcp-execution-capacity");
    setMcpExecutionCapacityForTests({ token: 1, agent: 1, connection: 2, global: 2 });
    let emitLateToSession1!: (event: string, ...args: unknown[]) => void;
    const session1Entered = new Promise<void>((resolve) => {
      mysqlState.onDataExecute = async (sessionId, emitCommand) => {
        if (sessionId !== 1) return;
        emitLateToSession1 = emitCommand;
        resolve();
        await new Promise<void>(() => {});
      };
    });
    const controller = new AbortController();
    try {
      const reqI = call(proxy.port, "md06-req-i", "lucy_query", ORIGINAL_REQUEST, { signal: controller.signal })
        .catch(() => "aborted");
      await session1Entered;
      controller.abort();
      await reqI;
      await vi.waitFor(() => {
        expect(mysqlState.destroyedSessionIds).toContain(1);
        expect(getMcpExecutionCapacity().snapshot().global.active).toBe(0);
      });
      const resJ = await call(proxy.port, "md06-req-j", "lucy_query", ORIGINAL_REQUEST, { sessionId: "sess-j" });
      expect(resJ.result.isError).not.toBe(true);
      expect(JSON.parse(resJ.text).rows).toHaveLength(12);
      expect(mysqlState.sessionIds).toEqual([1, 2]);
      expect(mysqlState.destroyedSessionIds).toEqual([1, 2]);
      emitLateToSession1("result", ["1999-01-01", "POISONED_ROW"]);
      emitLateToSession1("end");
      const db = new Database(process.env.LUCY_AUDIT_DB!, { readonly: true });
      try {
        await vi.waitFor(() => {
          const rowsJ = db.prepare("SELECT outcome, response_row_count FROM access_log WHERE request_id = ?").all("md06-req-j");
          expect(rowsJ).toEqual([{ outcome: "ok", response_row_count: 12 }]);
        });
      } finally { db.close(); }
      expect(seen.some((entry) => entry.toolName === "sl_query")).toBe(false);
    } finally {
      setMcpExecutionCapacityForTests();
      await proxy.close();
    }
  });

  it("MD-08: fault matrix (destroy error, double callback, planning throw) settles once with zero leak and no secret disclosure", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    const { getMcpExecutionCapacity } = await import("../runtime/mcp-execution-capacity");
    const { questionBudget } = await import("../proxy/question-experience");
    const settleSpy = vi.spyOn(questionBudget, "settle");
    try {
      mysqlState.destroyThrows = true;
      mysqlState.doubleCallback = true;
      const resDouble = await call(proxy.port, "md08-double-destroy", "lucy_query", ORIGINAL_REQUEST);
      expect(resDouble.result.isError).not.toBe(true);
      expect(JSON.parse(resDouble.text).rows).toHaveLength(12);
      expect(resDouble.text).not.toContain("local-test-password");
      await vi.waitFor(() => {
        expect(getMcpExecutionCapacity().snapshot().global.active).toBe(0);
      });

      mysqlState.destroyThrows = false;
      mysqlState.doubleCallback = false;
      await writeFile(path.join(projectRoot, "semantic-layer", "tblu", "_schema", "tblu.yaml"), ":::invalid_yaml:::[", "utf8");
      await publishDetailFixture(projectRoot).catch(() => undefined);
      const resPlanErr = await call(proxy.port, "md08-plan-err", "lucy_query", ORIGINAL_REQUEST);
      expect(resPlanErr.result.isError).toBe(true);
      expect(JSON.stringify(resPlanErr)).not.toContain("local-test-password");
      expect(JSON.stringify(resPlanErr)).not.toContain("SELECT t.");
      await vi.waitFor(() => {
        expect(getMcpExecutionCapacity().snapshot().global.active).toBe(0);
      });

      const db = new Database(process.env.LUCY_AUDIT_DB!, { readonly: true });
      try {
        await vi.waitFor(() => {
          const rows = db.prepare("SELECT outcome, response_row_count FROM access_log WHERE request_id = ?").all("md08-double-destroy");
          expect(rows).toEqual([{ outcome: "ok", response_row_count: 12 }]);
        });
      } finally { db.close(); }
      expect(settleSpy.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      settleSpy.mockRestore();
      await proxy.close();
    }
  });
});
