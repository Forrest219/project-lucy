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

type FakeUpstreamMode = "ok" | "sentinel_error" | "sse_sentinel" | "ok_then_sentinel" | "json_garbage" | "socket_destroy";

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

      if (mode === "socket_destroy" && method !== "initialize") {
        res.socket?.destroy(new Error(`driver failure ${SENTINEL}`));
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
        case "json_garbage":
          // 非 SSE 的非法 JSON 体：JSON.parse 的错误消息可能引用该片段
          res.end(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":{"content":[{"text":"${SENTINEL}" BROKEN`);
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
    { input: "upstream_status=500;secret_token_abc123", desc: "later segment must also be closed-set" },
    { input: "upstream_unavailable:connect_ECONNREFUSED_10.0.3.7", desc: "registered prefix + hostname/ip tail" },
    { input: `request_body_too_large:${SENTINEL}`, desc: "registered prefix + alnum external tail" },
    { input: "AUDIT_UNAVAILABLE:internal-db-host-01", desc: "registered prefix + hostname tail" },
    { input: `policy_scope_unverified=${"a".repeat(63)}`, desc: "value that looks like but is not a sha256" },
    { input: "upstream_status=500\nsecret", desc: "newline injection" },
    { input: Array.from({ length: 13 }, () => "allowed").join(";"), desc: "more than 12 tokens" },
    { input: "x".repeat(600), desc: "over-long unregistered text" },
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

  it("同一问询第二次调用：输入哨兵只留在输入列，错误文本列无哨兵且为占位", async () => {
    const env = await setupEnv("sentinel_error");
    const proxy = await startProxy();
    try {
      const call = async (reqId: string, filterValue: string) => {
        const resp = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            jsonrpc: "2.0", id: reqId,
            method: "tools/call",
            params: {
              name: "lucy_query",
              arguments: {
                connectionId: CONNECTION,
                measures: [`${CONNECTION}.superstore_orders.count`],
                filters: [{ field: `${CONNECTION}.superstore_orders.region`, op: "eq", value: filterValue }]
              }
            }
          })
        });
        expect(resp.status).toBe(200);
        return waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId], env.auditDbPath);
      };
      const row1 = await call("a3c-second-first", "first-input");
      const row2 = await call("a3c-second-second", SENTINEL);
      for (const row of [row1, row2]) {
        expect(row.error_detail as string).toMatch(PLACEHOLDER_RE);
        expect(row.error_detail_replaced).toBe(1);
      }
      // 输入类列按 Spec 原样保留输入取值（证明测试确实把哨兵送进了请求）
      expect(String(row2.args_exec)).toContain(SENTINEL);
      // 错误／原因／摘要类列绝不含哨兵（上游错误体里的哨兵串是另一个值，见首个用例）
      for (const column of ["error_detail", "sql_missing_reason", "generated_sql"]) {
        expect(String(row2[column] ?? "")).not.toContain(SENTINEL);
      }
    } finally {
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("上游返回非法 JSON 体（片段含哨兵）：错误列为占位，任意列无哨兵", async () => {
    const env = await setupEnv("json_garbage");
    const proxy = await startProxy();
    try {
      const reqId = "a3c-json-garbage";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: reqId,
          method: "tools/call",
          params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
        })
      }).catch(() => undefined);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId], env.auditDbPath);
      expect(typeof row.error_detail).toBe("string");
      expect(row.error_detail as string).toMatch(/^[A-Za-z0-9_]+[:=;A-Za-z0-9_\[\] =]*$/);
      expect(allTextValues(row)).not.toContain(SENTINEL);
    } finally {
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("上游中途销毁连接（错误消息含哨兵）：错误列不含哨兵，attempts.reason 受控", async () => {
    const env = await setupEnv("socket_destroy");
    const proxy = await startProxy();
    try {
      const reqId = "a3c-socket-destroy";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0", id: reqId,
          method: "tools/call",
          params: { name: "lucy_query", arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] } }
        })
      }).catch(() => undefined);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [reqId], env.auditDbPath);
      expect(typeof row.error_detail).toBe("string");
      expect((row.error_detail as string).length).toBeGreaterThan(0);
      expect(allTextValues(row)).not.toContain(SENTINEL);
      expect(allTextValues(row)).not.toMatch(/socket hang up|ECONNRESET /);
    } finally {
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("trace_events／evidence_events 有行且全库全表无哨兵（不吞错误、不依赖条件）", async () => {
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
      let traceRows = 0;
      for (let attempt = 0; attempt < 100 && traceRows === 0; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const probe = new Database(env.auditDbPath, { readonly: true });
        try {
          traceRows = (probe.prepare("SELECT COUNT(*) AS n FROM trace_events").get() as { n: number }).n;
        } finally {
          probe.close();
        }
      }
      expect(traceRows).toBeGreaterThan(0);

      const db = new Database(env.auditDbPath, { readonly: true });
      try {
        const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((r) => r.name);
        expect(tables).toContain("trace_events");
        expect(tables).toContain("access_log");
        let scannedRows = 0;
        for (const table of tables) {
          const cols = (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map((c) => c.name);
          if (cols.length === 0) continue;
          const colList = cols.map((c) => `COALESCE(CAST("${c}" AS TEXT), '')`).join(" || ' ' || ");
          const rows = db.prepare(`SELECT ${colList} AS all_text FROM "${table}"`).all() as Array<{ all_text: string }>;
          scannedRows += rows.length;
          for (const row of rows) {
            // 第二问询类输入列（args_exec 等）不在本用例：本用例请求体不含哨兵
            expect(row.all_text, `哨兵泄漏到表 ${table}`).not.toContain(SENTINEL);
          }
        }
        expect(scannedRows).toBeGreaterThan(traceRows);
      } finally {
        db.close();
      }
    } finally {
      await proxy.close();
      await teardownEnv(env);
    }
  });

  it("writeLog 兜底覆盖外部文本列：error_detail／sql_missing_reason／attempts.reason（decision_reason／compiler_reason 为 Lucy 内部原因，不走闸门）", async () => {
    const env = await setupEnv("ok");
    try {
      const { writeLog } = await import("../proxy/audit");
      await writeLog({
        ts: new Date().toISOString(),
        userId: "gate-user",
        tool: "lucy_query",
        outcome: "error",
        durationMs: 1,
        requestId: "a3c-gate-all-columns",
        errorDetail: `Driver exploded: ${SENTINEL}`,
        decisionReason: `denied because ${SENTINEL}`,
        compilerReason: `manifest_unreadable:/srv/path/${SENTINEL}`,
        sqlMissingReason: `weird ${SENTINEL}`,
        attempts: [{ target: "KTX", via: "direct", result: "failed_before_send", reason: `connect ECONNREFUSED 10.0.0.1 ${SENTINEL}` }]
      } as Parameters<typeof writeLog>[0]);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", ["a3c-gate-all-columns"], env.auditDbPath);
      for (const column of ["error_detail", "sql_missing_reason"]) {
        expect(row[column] as string, column).toMatch(PLACEHOLDER_RE);
      }
      expect(String(row.attempts)).toMatch(/\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]/);
      expect(row.decision_reason).toBe(`denied because ${SENTINEL}`);
      for (const column of ["error_detail", "attempts", "sql_missing_reason"]) {
        expect(String(row[column]), column).not.toContain(SENTINEL);
      }
      expect(row.error_detail_replaced).toBe(1);
    } finally {
      await teardownEnv(env);
    }
  });
});
