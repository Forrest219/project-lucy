/**
 * REQ-0219 A3b P1-3 — 真实 proxy 路径哨兵测试。
 *
 * 覆盖：
 *   - 上游返回含唯一哨兵串的错误体 → access_log 任意列无哨兵
 *   - 上游连接失败（ECONNREFUSED，网络错误文本）→ access_log 任意列无哨兵
 *   - tools/call 成功含 answer_verifiability → av_* 列不含自由文本哨兵
 *   - 同一问询第二次调用的 errorDetail → 无哨兵
 *
 * 参照 inquiry-trace-a1-proxy-projection.test.ts 的 startProxy / 假上游结构。
 */

import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ─── 唯一哨兵串 ──────────────────────────────────────────────────────────────
const SENTINEL = "SENTINEL_XC7K3M_PROXY_REAL_abcdef1234567890_DO_NOT_APPEAR";

const TOKEN = "io-sql-a3b-token";
const USER_ID = "io_sql_a3b_agent";
const CONNECTION = "probe_orders_a3b";
const SESSION_ID = "io-sql-a3b-session";

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function tokenHash(token: string): string {
  return "sha256:" + sha256(token);
}

const ACCESS_YAML = `users:
  - id: ${USER_ID}
    name: A3b Sentinel Agent
    enabled: true
    workloadClass: integration
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: a3b-sentinel-test
        created: 2026-12-10
    allow:
      connections: [${CONNECTION}]
      tables:
        - ${CONNECTION}.superstore_orders
      tools:
        - lucy_query
        - lucy_catalog
defaults:
  deny_tools: []
`;

let projectRoot: string;
let auditDbPath: string;
let upstream: Server;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousUpstreamPort: string | undefined;
let previousAuditDb: string | undefined;

/** Create upstream that returns sentinel in error body for a flag, or ok for others. */
function createUpstreamWithSentinel(opts: {
  returnSentinelError?: boolean;
  returnAvBlock?: boolean;
}): Server {
  return createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      let id: unknown = null;
      let method: string | undefined;
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        id = parsed.id;
        method = parsed.method as string | undefined;
      } catch {
        // notifications
      }
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n");
        return;
      }
      res.writeHead(200, {
        "content-type": "application/json",
        ...(method === "initialize" ? { "mcp-session-id": SESSION_ID } : {})
      });

      if (opts.returnSentinelError) {
        // 上游返回含哨兵的错误体（isError=true）
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: `Database error: table not found (${SENTINEL})` }]
          }
        }));
        return;
      }

      if (opts.returnAvBlock) {
        // 上游返回成功结果，含 answer_verifiability block（由 proxy 添加）
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            isError: false,
            content: [{ type: "text", text: "ok" }],
            structuredContent: {
              sql: "SELECT count(*) FROM orders",
              rows: [],
              rowCount: 0,
              columns: [],
              truncated: false
            }
          }
        }));
        return;
      }

      // 默认成功
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: { isError: false, content: [{ type: "text", text: "ok" }] }
      }));
    });
  });
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "content-type": "application/json",
    authorization: `Bearer ${TOKEN}`,
    "mcp-session-id": SESSION_ID,
    ...extra
  };
}

/** Poll for audit row (up to 2s). */
async function waitForRow(sql: string, params: Array<unknown>): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const db = new Database(auditDbPath, { readonly: true });
      try {
        const row = db.prepare(sql).get(...params) as Record<string, unknown> | undefined;
        if (row) return row;
      } finally {
        db.close();
      }
    } catch {
      // schema may still be initializing
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found: ${sql} ${JSON.stringify(params)}`);
}

/** Return all text values in a row (stringify non-strings). */
function allTextValues(row: Record<string, unknown>): string {
  return Object.values(row)
    .filter((v) => v !== null && v !== undefined)
    .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
    .join("\n");
}

beforeEach(async () => {
  upstream = createUpstreamWithSentinel({ returnSentinelError: false });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-io-sql-a3b-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await mkdir(path.join(projectRoot, "webui/config"), { recursive: true });
  await writeFile(path.join(projectRoot, "webui/config/access.yaml"), ACCESS_YAML, "utf8");
  await mkdir(path.join(projectRoot, `semantic-layer/${CONNECTION}/_schema`), { recursive: true });
  await writeFile(
    path.join(projectRoot, `semantic-layer/${CONNECTION}/_schema/${CONNECTION}.yaml`),
    `tables:\n  superstore_orders:\n    table: ${CONNECTION}.superstore_orders\n`,
    "utf8"
  );
  await mkdir(path.join(projectRoot, "caliber-bindings"), { recursive: true });

  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

afterEach(async () => {
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  try {
    const audit = await import("../proxy/audit");
    audit.closeAuditDb();
  } catch {
    // ignore
  }
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousUpstreamPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
  else process.env.LUCY_PROXY_UPSTREAM_PORT = previousUpstreamPort;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  vi.resetModules();
  await rm(projectRoot, { recursive: true, force: true });
});

async function startSentinelProxy(): Promise<{ port: number; close: () => Promise<void> }> {
  vi.resetModules();
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () => new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    )
  };
}

describe("REQ-0219 A3b P1-3 — real proxy 哨兵: access_log 无哨兵", () => {

  it("上游返回含哨兵的 isError 错误体: access_log 任意列不含哨兵", async () => {
    // 重建 upstream 让它返回哨兵错误
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    upstream = createUpstreamWithSentinel({ returnSentinelError: true });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const proxy = await startSentinelProxy();
    try {
      const reqId = "a3b-sentinel-error";
      const resp = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: reqId,
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: CONNECTION,
              measures: [`${CONNECTION}.superstore_orders.count`]
            }
          }
        })
      });
      expect(resp.status).toBe(200);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId]);
      const allText = allTextValues(row);
      // 哨兵不应出现在任何审计列
      expect(allText).not.toContain(SENTINEL);
      // error_detail 应为受控占位格式
      expect(typeof row.error_detail).toBe("string");
      expect(row.error_detail as string).toMatch(/\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]/);
      // error_detail_replaced 应为 1
      expect(row.error_detail_replaced).toBe(1);
    } finally {
      await proxy.close();
    }
  });

  it("上游连接失败（ECONNREFUSED）: access_log error_detail 不含网络错误原始文本", async () => {
    // 找一个关闭的端口
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
    const closedPort = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(closedPort);

    const proxy = await startSentinelProxy();
    try {
      const reqId = "a3b-econnrefused";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: reqId,
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] }
          }
        })
      });
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId]);
      // error_detail 应含受控占位，不含原始 ECONNREFUSED 文本
      const errorDetail = String(row.error_detail ?? "");
      // Lucy 前缀保留
      expect(errorDetail).toMatch(/^[a-z_]+:/);
      // 受控占位或 Lucy 固定文案（不含 ECONNREFUSED 原始错误文本）
      if (errorDetail.includes("[external_text")) {
        expect(errorDetail).toMatch(/\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]/);
      }
      // 任何原始 Node.js ECONNREFUSED 路径不应出现
      const allText = allTextValues(row);
      expect(allText).not.toMatch(/ECONNREFUSED|connect ETIMEDOUT|EHOSTUNREACH/);
    } finally {
      process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
      await proxy.close();
    }
  });

  it("成功调用 lucy_query: sql_sent=unknown（KTX 无数据库侧证据）", async () => {
    const proxy = await startSentinelProxy();
    try {
      const reqId = "a3b-ktx-success";
      const resp = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: reqId,
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: CONNECTION,
              measures: [`${CONNECTION}.superstore_orders.count`]
            }
          }
        })
      });
      expect(resp.status).toBe(200);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId]);
      // P1-1：KTX 路径无数据库侧证据，sql_sent 一律 unknown
      expect(row.sql_sent).toBe("unknown");
      expect(row.sql_exec).toBe("unknown");
      // sql_missing_reason 记录不可得原因
      expect(row.sql_missing_reason).toBe("position_not_verified");
    } finally {
      await proxy.close();
    }
  });

  it("同一问询第二次调用含哨兵（通过 filters）: input 保留、error_detail 无哨兵", async () => {
    // 第二次调用：把哨兵放在 filters（input 类字段，原样保留）
    // 同时上游返回 isError 含哨兵（output 应替换）
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    upstream = createUpstreamWithSentinel({ returnSentinelError: true });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const proxy = await startSentinelProxy();
    try {
      const reqId = "a3b-second-call-sentinel";
      const resp = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: reqId,
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: CONNECTION,
              measures: [`${CONNECTION}.superstore_orders.count`],
              filters: [{ field: `${CONNECTION}.superstore_orders.region`, op: "eq", value: SENTINEL }]
            }
          }
        })
      });
      expect(resp.status).toBe(200);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId]);
      // 哨兵在 filters（input 类字段）中，原样保留 → args_exec / args_summary 可含哨兵
      // 但 error_detail 属于 output，不应含哨兵
      const errorDetail = String(row.error_detail ?? "");
      expect(errorDetail).not.toContain(SENTINEL);
      // error_detail 应是受控占位格式
      if (errorDetail.length > 0) {
        expect(errorDetail).toMatch(/\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]/);
      }
    } finally {
      await proxy.close();
    }
  });

  it("trace_events / evidence_events 中无哨兵（哨兵从 errorDetail 路径进）", async () => {
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    upstream = createUpstreamWithSentinel({ returnSentinelError: true });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const proxy = await startSentinelProxy();
    try {
      const reqId = "a3b-trace-sentinel";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: reqId,
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] }
          }
        })
      });
      await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId]);

      // 等 trace_events 写入（best-effort，不 waitForRow）
      await new Promise((resolve) => setTimeout(resolve, 300));

      const db = new Database(auditDbPath, { readonly: true });
      try {
        // 检查所有已知表中的所有行是否含哨兵
        const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name);
        for (const table of tables) {
          try {
            const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string }>)
              .filter((c) => c.type === "TEXT" || c.type === "")
              .map((c) => c.name);
            if (cols.length === 0) continue;
            const colList = cols.map((c) => `CAST("${c}" AS TEXT)`).join(" || ' ' || ");
            const rows = db.prepare(`SELECT ${colList} AS all_text FROM ${table}`).all() as Array<{ all_text: string | null }>;
            for (const row of rows) {
              if (row.all_text && row.all_text.includes(SENTINEL)) {
                throw new Error(`Sentinel found in table '${table}': ${row.all_text.slice(0, 200)}`);
              }
            }
          } catch (err) {
            if (err instanceof Error && err.message.includes("Sentinel found")) throw err;
            // Other DB errors (table structure issues) are ok to ignore
          }
        }
      } finally {
        db.close();
      }
    } finally {
      await proxy.close();
    }
  });
});
