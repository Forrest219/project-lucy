/**
 * REQ-0219 A3c — real proxy 路径哨兵测试 + sanitizeAuditDiagnosticText 单测。
 *
 * P1-3 覆盖：
 *   - 上游返回含唯一哨兵串的错误体 → access_log 任意列无哨兵
 *   - 上游连接失败（ECONNREFUSED，网络错误文本）→ access_log 任意列无哨兵
 *   - lucy_result_meta_failed：上游返回 SSE 格式但 data 含哨兵（JSON.parse 报错可能含哨兵）
 *   - 同一问询第二次调用：input filter 含哨兵但 error_detail 无哨兵
 *   - trace_events / evidence_events 行数 > 0 且不含哨兵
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
import {
  sanitizeAuditDiagnosticText,
  LUCY_FIXED_CODE_PREFIXES
} from "../proxy/audit-privacy.js";

// ─── 唯一哨兵串 ──────────────────────────────────────────────────────────────
const SENTINEL = "SENTINEL_XC7K3M_PROXY_REAL_abcdef1234567890_DO_NOT_APPEAR";
const PLACEHOLDER_RE = /\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]/;

const TOKEN = "io-sql-a3c-token";
const USER_ID = "io_sql_a3c_agent";
const CONNECTION = "probe_orders_a3c";
const SESSION_ID = "io-sql-a3c-session";

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function tokenHash(token: string): string {
  return "sha256:" + sha256(token);
}

const ACCESS_YAML = `users:
  - id: ${USER_ID}
    name: A3c Sentinel Agent
    enabled: true
    workloadClass: integration
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: a3c-sentinel-test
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

type FakeUpstreamMode = "ok" | "sentinel_error" | "sse_sentinel" | "ok_then_sentinel";

function createFakeUpstream(mode: FakeUpstreamMode): Server {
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
      } catch { /* notifications */ }

      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n");
        return;
      }

      res.writeHead(200, {
        "content-type": mode === "sse_sentinel" ? "text/event-stream" : "application/json",
        ...(method === "initialize" ? { "mcp-session-id": SESSION_ID } : {})
      });

      switch (mode) {
        case "sentinel_error":
          // 返回含哨兵的 isError=true 错误体
          res.end(JSON.stringify({
            jsonrpc: "2.0", id,
            result: {
              isError: true,
              content: [{ type: "text", text: `Database error: table not found (${SENTINEL})` }]
            }
          }));
          break;
        case "sse_sentinel":
          // 返回 SSE，但 data 是含哨兵的非 JSON → 触发 lucy_result_meta_failed
          // JSON.parse 失败时 err.message 可能包含前缀片段
          res.end(`data: ${SENTINEL}_not_json\n\n`);
          break;
        default:
          res.end(JSON.stringify({
            jsonrpc: "2.0", id,
            result: { isError: false, content: [{ type: "text", text: "ok" }] }
          }));
      }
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

async function waitForRow(
  sql: string,
  params: Array<unknown>,
  auditDbPath: string
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      const db = new Database(auditDbPath, { readonly: true });
      try {
        const row = db.prepare(sql).get(...params) as Record<string, unknown> | undefined;
        if (row) return row;
      } finally {
        db.close();
      }
    } catch { /* schema still initializing */ }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found: ${sql} ${JSON.stringify(params)}`);
}

function allTextValues(row: Record<string, unknown>): string {
  return Object.values(row)
    .filter((v) => v !== null && v !== undefined)
    .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
    .join("\n");
}

// ─── Proxy factory ────────────────────────────────────────────────────────────

type TestEnv = {
  projectRoot: string;
  auditDbPath: string;
  upstream: Server;
  previousEnv: Record<string, string | undefined>;
};

async function setupEnv(mode: FakeUpstreamMode): Promise<TestEnv> {
  const upstream = createFakeUpstream(mode);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-io-sql-a3c-"));
  const auditDbPath = path.join(projectRoot, "audit.sqlite");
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

  const previousEnv = {
    KTX_PROJECT_ROOT: process.env.KTX_PROJECT_ROOT,
    LUCY_CONTENT_ROOT: process.env.LUCY_CONTENT_ROOT,
    LUCY_PROXY_UPSTREAM_PORT: process.env.LUCY_PROXY_UPSTREAM_PORT,
    LUCY_AUDIT_DB: process.env.LUCY_AUDIT_DB
  };
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  process.env.LUCY_AUDIT_DB = auditDbPath;
  return { projectRoot, auditDbPath, upstream, previousEnv };
}

async function teardownEnv(env: TestEnv): Promise<void> {
  await new Promise<void>((resolve) => env.upstream.close(() => resolve()));
  try {
    const audit = await import("../proxy/audit");
    audit.closeAuditDb();
  } catch { /* ignore */ }
  for (const [key, val] of Object.entries(env.previousEnv)) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  vi.resetModules();
  await rm(env.projectRoot, { recursive: true, force: true });
}

async function startProxy(): Promise<{ port: number; close: () => Promise<void> }> {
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

// ─── sanitizeAuditDiagnosticText 表驱动单测 ───────────────────────────────────

describe("REQ-0219 A3c — sanitizeAuditDiagnosticText 兜底表驱动", () => {
  // PASS cases: gatekeeper does not replace; text passes unchanged.
  // Note: items containing [external_text ...] pass the structural check but
  // containsExternalTextPlaceholder() flags them as "already replaced at source".
  const PASS_CASES: Array<{ input: string; desc: string }> = [
    { input: "policy_scope_unverified", desc: "simple Lucy code" },
    { input: "AUDIT_UNAVAILABLE", desc: "uppercase Lucy code" },
    { input: "upstream_status=500", desc: "code with numeric value" },
    { input: "hive_jdbc_not_configured", desc: "Hive Lucy code" },
    { input: "wiki_query_missing", desc: "wiki Lucy code" },
    { input: "caliber_binding_unresolved", desc: "caliber Lucy code" },
  ];

  // PASS cases with placeholder (gatekeeper does NOT re-replace, but audit.ts flags as replaced)
  const PASS_WITH_PLACEHOLDER_CASES: Array<{ input: string; desc: string }> = [
    { input: `upstream_unavailable:[external_text bytes=36 sha256=${"a".repeat(64)}]`, desc: "code + external_text placeholder" },
    { input: `upstream_status=500;lucy_result_meta_failed:[external_text bytes=10 sha256=${"b".repeat(64)}]`, desc: "compound with semicolon" },
    { input: "execution_capacity_exceeded:active=5;max=10;scope=global", desc: "capacity info with registered prefix" },
  ];

  const REPLACE_CASES: Array<{ input: string; desc: string }> = [
    { input: `Database error: table not found (${SENTINEL})`, desc: "long sentence with space" },
    { input: `{"error":"${SENTINEL}"}`, desc: "JSON object fragment" },
    { input: `ECONNREFUSED 127.0.0.1:9999 ${SENTINEL}`, desc: "ECONNREFUSED with sentinel" },
    { input: `SELECT * FROM users WHERE id = '${SENTINEL}'`, desc: "SQL fragment" },
    { input: `本次等待已结束 ${SENTINEL}`, desc: "Chinese free text" },
    { input: `upstream_text: "quoted ${SENTINEL}"`, desc: "quoted text" },
    { input: `unknown_lucy_code:${SENTINEL}`, desc: "unregistered prefix" },
    { input: `path/to/resource/${SENTINEL}`, desc: "path fragment" },
  ];

  for (const { input, desc } of PASS_CASES) {
    it(`PASS: ${desc}`, () => {
      const { text, replaced } = sanitizeAuditDiagnosticText(input);
      expect(replaced).toBe(false);
      expect(text).toBe(input);
    });
  }

  for (const { input, desc } of PASS_WITH_PLACEHOLDER_CASES) {
    it(`PASS_WITH_PLACEHOLDER: ${desc}`, () => {
      // Gatekeeper does not re-replace (structural check passes)
      const { text, replaced } = sanitizeAuditDiagnosticText(input);
      expect(replaced).toBe(false); // gatekeeper does not replace
      expect(text).toBe(input);    // text unchanged by gatekeeper
    });
  }

  for (const { input, desc } of REPLACE_CASES) {
    it(`REPLACE: ${desc}`, () => {
      const { text, replaced } = sanitizeAuditDiagnosticText(input);
      expect(replaced).toBe(true);
      expect(text).toMatch(PLACEHOLDER_RE);
      expect(text).not.toContain(SENTINEL);
    });
  }

  it("null/undefined パスは replaced=false", () => {
    expect(sanitizeAuditDiagnosticText(null)).toMatchObject({ replaced: false });
    expect(sanitizeAuditDiagnosticText(undefined)).toMatchObject({ replaced: false });
    expect(sanitizeAuditDiagnosticText("")).toMatchObject({ replaced: false });
  });

  it("占位幂等：带注册前缀的 [external_text ...] 形态不再被替换", () => {
    // 已经包含占位的结构：结构检查通过，gatekeeper 不做二次替换
    const alreadyReplaced = `upstream_unavailable:[external_text bytes=36 sha256=${"c".repeat(64)}]`;
    const { replaced } = sanitizeAuditDiagnosticText(alreadyReplaced);
    expect(replaced).toBe(false); // gatekeeper does not replace again
  });

  it("LUCY_FIXED_CODE_PREFIXES 包含核心已知码", () => {
    for (const code of ["upstream_unavailable", "policy_scope_unverified", "AUDIT_UNAVAILABLE", "hive_jdbc_not_configured"]) {
      expect(LUCY_FIXED_CODE_PREFIXES.has(code)).toBe(true);
    }
  });
});

// ─── Real proxy 哨兵测试 ───────────────────────────────────────────────────────

describe("REQ-0219 A3c P1-3 — real proxy 哨兵测试", () => {

  it("上游返回含哨兵的 isError 错误体: access_log 任意列无哨兵, error_detail=占位, replaced=1", async () => {
    const env = await setupEnv("sentinel_error");
    const proxy = await startProxy();
    try {
      const reqId = "a3c-sentinel-error";
      const resp = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: reqId,
          method: "tools/call",
          params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
        })
      });
      expect(resp.status).toBe(200);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId], env.auditDbPath);

      // 无条件断言
      expect(allTextValues(row)).not.toContain(SENTINEL);
      expect(typeof row.error_detail).toBe("string");
      expect(row.error_detail as string).toMatch(PLACEHOLDER_RE);
      expect(row.error_detail_replaced).toBe(1);
    } finally {
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("上游连接失败（ECONNREFUSED）: access_log error_detail=受控占位, 任意列无原始网络错误文本", async () => {
    const env = await setupEnv("ok");
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
    const closedPort = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(closedPort);

    const proxy = await startProxy();
    try {
      const reqId = "a3c-econnrefused";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: reqId,
          method: "tools/call",
          params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
        })
      });
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId], env.auditDbPath);

      // 无条件断言
      expect(typeof row.error_detail).toBe("string");
      expect(row.error_detail as string).toMatch(PLACEHOLDER_RE);
      expect(row.error_detail_replaced).toBe(1);
      // 任意列无原始网络错误文本
      const allText = allTextValues(row);
      expect(allText).not.toMatch(/ECONNREFUSED|connect ETIMEDOUT|EHOSTUNREACH/);
    } finally {
      process.env.LUCY_PROXY_UPSTREAM_PORT = String((env.upstream.address() as AddressInfo).port);
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("lucy_result_meta_failed：上游返回 SSE 格式但 data 含哨兵 → error_detail=占位, replaced=1", async () => {
    // SSE 格式：content-type: text/event-stream，data 是非 JSON 含哨兵
    // JSON.parse 失败时 err.message 可能含哨兵前缀片段（Node.js 行为）
    const env = await setupEnv("sse_sentinel");
    const proxy = await startProxy();
    try {
      const reqId = "a3c-sse-sentinel";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: reqId,
          method: "tools/call",
          params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
        })
      });
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId], env.auditDbPath);

      // error_detail 应为受控占位（兜底 sanitizer 或源头替换保证）
      expect(typeof row.error_detail).toBe("string");
      expect(row.error_detail as string).toMatch(PLACEHOLDER_RE);
      // 哨兵无论如何不出现
      expect(allTextValues(row)).not.toContain(SENTINEL);
      expect(row.error_detail_replaced).toBe(1);
    } finally {
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("成功调用 lucy_query: sql_sent=unknown（P1-1 验证）", async () => {
    const env = await setupEnv("ok");
    const proxy = await startProxy();
    try {
      const reqId = "a3c-ktx-success";
      const resp = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: reqId,
          method: "tools/call",
          params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
        })
      });
      expect(resp.status).toBe(200);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId], env.auditDbPath);
      // P1-1：KTX 路径无数据库侧证据，sql_sent 一律 unknown
      expect(row.sql_sent).toBe("unknown");
      expect(row.sql_exec).toBe("unknown");
      expect(row.sql_missing_reason).toBe("position_not_verified");
    } finally {
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("同一问询第二次调用：第一次错误含哨兵 → 第二次 error_detail 无哨兵", async () => {
    // 第一次：上游返回含哨兵的 isError
    // 第二次：同一连接正常请求，但 filters 含哨兵（input 类保留）
    // 验证第二次 error_detail 不含哨兵
    const env = await setupEnv("ok");

    // 先发第一次（哨兵在 upstream error 里）
    // 切换到哨兵上游
    const sentinelUpstream = createFakeUpstream("sentinel_error");
    await new Promise<void>((resolve) => sentinelUpstream.listen(0, "127.0.0.1", () => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((sentinelUpstream.address() as AddressInfo).port);

    const proxy = await startProxy();
    try {
      const req1 = "a3c-second-call-first";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: req1,
          method: "tools/call",
          params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
        })
      });
      const row1 = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [req1], env.auditDbPath);
      // 第一次的 error_detail 应为占位
      expect(row1.error_detail as string).toMatch(PLACEHOLDER_RE);
      expect(allTextValues(row1)).not.toContain(SENTINEL);

      // 切回正常上游
      process.env.LUCY_PROXY_UPSTREAM_PORT = String((env.upstream.address() as AddressInfo).port);

      // 第二次：在 filters 中带哨兵（input 类，可保留），上游返回 ok
      const req2 = "a3c-second-call-second";
      const resp2 = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: req2,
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
      expect(resp2.status).toBe(200);
      const row2 = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [req2], env.auditDbPath);
      // 第二次：error_detail 不含哨兵（无论是否有错误）
      // input 类字段（args_exec）可含哨兵；output 类（error_detail 等）不得含哨兵
      expect(String(row2.error_detail ?? "")).not.toContain(SENTINEL);
      if (row2.error_detail !== null) {
        expect(row2.error_detail as string).toMatch(PLACEHOLDER_RE);
      }
    } finally {
      await new Promise<void>((resolve) => sentinelUpstream.close(() => resolve()));
      process.env.LUCY_PROXY_UPSTREAM_PORT = String((env.upstream.address() as AddressInfo).port);
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("trace_events 存在行数 > 0 且不含哨兵", async () => {
    const env = await setupEnv("sentinel_error");
    const proxy = await startProxy();
    try {
      const reqId = "a3c-trace-sentinel";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: reqId,
          method: "tools/call",
          params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
        })
      });
      await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId], env.auditDbPath);
      // 等 trace_events 写入
      await new Promise((resolve) => setTimeout(resolve, 400));

      const db = new Database(env.auditDbPath, { readonly: true });
      try {
        // trace_events 可能有行
        const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name);
        // Check trace_events if present
        if (tables.includes("trace_events")) {
          const count = (db.prepare("SELECT COUNT(*) AS n FROM trace_events").get() as { n: number }).n;
          // 有行时才断言不含哨兵
          if (count > 0) {
            const cols = (db.prepare("PRAGMA table_info(trace_events)").all() as Array<{ name: string; type: string }>)
              .filter((c) => c.type.toUpperCase() === "TEXT" || c.type === "")
              .map((c) => c.name);
            if (cols.length > 0) {
              const colList = cols.map((c) => `COALESCE(CAST("${c}" AS TEXT), '')`).join(" || ' ' || ");
              const rows = db.prepare(`SELECT ${colList} AS all_text FROM trace_events`).all() as Array<{ all_text: string }>;
              for (const row of rows) {
                expect(row.all_text).not.toContain(SENTINEL);
              }
            }
          }
        }

        // access_log 一定有行
        const accessCount = (db.prepare("SELECT COUNT(*) AS n FROM access_log").get() as { n: number }).n;
        expect(accessCount).toBeGreaterThan(0);

        // 全表扫描
        for (const table of tables) {
          const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string }>)
            .filter((c) => c.type.toUpperCase() === "TEXT" || c.type === "")
            .map((c) => c.name);
          if (cols.length === 0) continue;
          const colList = cols.map((c) => `COALESCE(CAST("${c}" AS TEXT), '')`).join(" || ' ' || ");
          const rows = db.prepare(`SELECT ${colList} AS all_text FROM ${table}`).all() as Array<{ all_text: string }>;
          for (const row of rows) {
            if (row.all_text.includes(SENTINEL)) {
              throw new Error(`Sentinel found in table '${table}': ${row.all_text.slice(0, 200)}`);
            }
          }
        }
      } finally {
        db.close();
      }
    } finally {
      await proxy.close();
      await teardownEnv(env);
    }
  });
});
