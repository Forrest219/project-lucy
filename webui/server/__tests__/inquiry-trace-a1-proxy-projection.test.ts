import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "inquiry-trace-a1-token";
const USER_ID = "inquiry_trace_agent";
const CONNECTION = "probe_orders_inquiry";
const SESSION_ID = "inquiry-trace-session";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: ${USER_ID}
    name: Inquiry Trace Agent
    enabled: true
    workloadClass: integration
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: inquiry-trace-test
        created: 2026-12-09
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
let seenUpstreamRequests: Array<Record<string, unknown>>;

function createUpstream(): Server {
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
        seenUpstreamRequests.push(parsed);
      } catch {
        // notifications have no JSON body we care about
      }
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n\n");
        return;
      }
      res.writeHead(200, {
        "content-type": "application/json",
        ...(method === "initialize" ? { "mcp-session-id": SESSION_ID } : {})
      });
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

async function countRows(sql: string, params: Array<unknown>): Promise<number> {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    return (db.prepare(sql).get(...params) as { n: number }).n;
  } finally {
    db.close();
  }
}

beforeEach(async () => {
  seenUpstreamRequests = [];
  upstream = createUpstream();
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-inquiry-trace-a1-"));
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
    // ignore teardown failures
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

async function startProxyWithLedger(ledger: unknown): Promise<{ port: number; close: () => Promise<void> }> {
  vi.resetModules();
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy({ ledger: ledger as never });
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () => new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    )
  };
}

describe("REQ-0219 A1 — ingress projection rows", () => {
  it("tools/call、通知、流与准入拒绝各一行，SSE 帧不成行", async () => {
    const proxy = await startProxy();
    try {
      // The fixture ID becomes a live subscription only after this proxy
      // has observed the upstream initialize response for the same caller.
      const init = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0", id: "a1-init", method: "initialize",
          params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "a1", version: "1" } }
        })
      });
      expect(init.status).toBe(200);
      expect(init.headers.get("mcp-session-id")).toBe(SESSION_ID);
      await init.text();

      const notification = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
      });
      expect(notification.status).toBe(200);
      const notificationOp = notification.headers.get("x-lucy-operation-id");
      const notificationRow = await waitForRow(
        "SELECT * FROM access_log WHERE operation_id = ?",
        [notificationOp]
      );
      expect(notificationRow.ingress_kind).toBe("notification");
      expect(notificationRow.operation_id).toBe(notificationOp);

      const call = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "a1-tools-call",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: CONNECTION,
              measures: [`${CONNECTION}.superstore_orders.count`],
              question: "A1 projection"
            }
          }
        })
      });
      expect(call.status).toBe(200);
      const callOp = call.headers.get("x-lucy-operation-id");
      expect(callOp).toMatch(/^mcp_/);
      const callRow = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", ["a1-tools-call"]);
      expect(callRow.operation_id).toBe(callOp);
      expect(callRow.ingress_kind).toBe("tools_call");
      expect(callRow.direct_write).toBeNull();

      const stream = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "GET",
        headers: headers({ accept: "text/event-stream" })
      });
      expect(stream.status).toBe(200);
      const data = (await stream.text()).split("\n").find(line => line.startsWith("data: "));
      expect(JSON.parse(data!.slice(6))).toEqual({ jsonrpc: "2.0", method: "ping", id: 1 });
      const streamOp = stream.headers.get("x-lucy-operation-id");
      expect(streamOp).toMatch(/^mcp_/);
      const streamRow = await waitForRow("SELECT * FROM access_log WHERE operation_id = ?", [streamOp]);
      expect(streamRow.ingress_kind).toBe("stream");
      expect(await countRows("SELECT COUNT(*) AS n FROM access_log WHERE operation_id = ?", [streamOp])).toBe(1);
      expect(await countRows("SELECT COUNT(*) AS n FROM access_log WHERE operation_id LIKE '%.event.%'", [])).toBe(0);

      const batch = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify([
          { jsonrpc: "2.0", id: 1, method: "ping" },
          { jsonrpc: "2.0", id: 2, method: "ping" }
        ])
      });
      expect(batch.status).toBe(400);
      const batchOp = batch.headers.get("x-lucy-operation-id");
      const batchRow = await waitForRow("SELECT * FROM access_log WHERE operation_id = ?", [batchOp]);
      expect(batchRow.ingress_kind).toBe("admission_reject");
      expect(batchRow.direct_write).toBe(1);
      expect(batchRow.error_detail).toBe("envelope_batch_rejected");
    } finally {
      await proxy.close();
    }
  });

  it("请求体超限 413 与未知路径 404 直接写出，行带操作 ID 或按规则留空", async () => {
    const proxy = await startProxy();
    try {
      const oversized = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: "x".repeat(1024 * 1024 + 16)
      });
      expect(oversized.status).toBe(413);
      const oversizedOp = oversized.headers.get("x-lucy-operation-id");
      expect(oversizedOp).toMatch(/^mcp_/);
      const oversizedRow = await waitForRow("SELECT * FROM access_log WHERE operation_id = ?", [oversizedOp]);
      expect(oversizedRow.ingress_kind).toBe("admission_reject");
      expect(oversizedRow.direct_write).toBe(1);
      expect(oversizedRow.error_detail).toBe("request_body_too_large");

      const missing = await fetch(`http://127.0.0.1:${proxy.port}/unknown`, {
        method: "GET",
        headers: headers()
      });
      expect(missing.status).toBe(404);
      const missingRow = await waitForRow(
        "SELECT * FROM access_log WHERE error_detail = ? ORDER BY id DESC LIMIT 1",
        ["route_not_found"]
      );
      expect(missingRow.ingress_kind).toBe("admission_reject");
      expect(missingRow.direct_write).toBe(1);
      expect(missingRow.operation_id).toMatch(/^mcp_/);
    } finally {
      await proxy.close();
    }
  });

  it("ledger.admit 失败的 POST 回 503，调用流水行带操作 ID 与直接写出观察点", async () => {
    const fakeLedger = {
      admit: async () => ({ ok: false, code: "LEDGER_UNAVAILABLE" }),
      prepare: async () => ({ ok: true }),
      delivered: async () => ({ ok: true }),
      failed: async () => ({ ok: true })
    };
    const proxy = await startProxyWithLedger(fakeLedger);
    try {
      const response = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "a1-admit-fail",
          method: "tools/call",
          params: { name: "lucy_catalog", arguments: {} }
        })
      });
      expect(response.status).toBe(503);
      const operationId = response.headers.get("x-lucy-operation-id");
      expect(operationId).toMatch(/^mcp_/);
      const row = await waitForRow("SELECT * FROM access_log WHERE operation_id = ?", [operationId]);
      expect(row.ingress_kind).toBe("tools_call");
      expect(row.direct_write).toBe(1);
      expect(row.error_detail).toBe("AUDIT_UNAVAILABLE");
    } finally {
      await proxy.close();
    }
  });

  it("ledger.admit 失败的 SSE 回 503，行带操作 ID 且仍为一条", async () => {
    let admits = 0;
    const fakeLedger = {
      admit: async () => {
        admits += 1;
        return admits === 1 ? { ok: true } : { ok: false, code: "LEDGER_UNAVAILABLE" };
      },
      prepare: async () => ({ ok: true }),
      delivered: async () => ({ ok: true }),
      failed: async () => ({ ok: true })
    };
    const proxy = await startProxyWithLedger(fakeLedger);
    try {
      const initialize = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      });
      expect(initialize.status).toBe(200);

      const stream = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "GET",
        headers: headers({ accept: "text/event-stream" })
      });
      expect(stream.status).toBe(503);
      const operationId = stream.headers.get("x-lucy-operation-id");
      expect(operationId).toMatch(/^mcp_/);
      const row = await waitForRow("SELECT * FROM access_log WHERE operation_id = ?", [operationId]);
      expect(row.ingress_kind).toBe("stream");
      expect(row.direct_write).toBe(1);
      expect(row.error_detail).toBe("AUDIT_UNAVAILABLE");
      expect(await countRows("SELECT COUNT(*) AS n FROM access_log WHERE operation_id = ?", [operationId])).toBe(1);
    } finally {
      await proxy.close();
    }
  });

  it("客户端断开会把入口移出进程内存活集合", async () => {
    const slow = createServer((req, res) => {
      req.resume();
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n\n");
        return;
      }
      res.writeHead(200, {
        "content-type": "application/json",
        "mcp-session-id": SESSION_ID
      });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }));
    });
    await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", () => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((slow.address() as AddressInfo).port);
    const proxy = await startProxy();
    try {
      const audit = await import("../proxy/audit");
      const initialize = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      });
      expect(initialize.status).toBe(200);
      const { status, responseHeaders, close } = await new Promise<{
        status: number;
        responseHeaders: IncomingMessage["headers"];
        close: () => void;
      }>((resolve, reject) => {
        const req = httpRequest({
          host: "127.0.0.1",
          port: proxy.port,
          path: "/mcp",
          method: "GET",
          headers: headers({ accept: "text/event-stream" })
        }, (res) => {
          resolve({ status: res.statusCode ?? 0, responseHeaders: res.headers, close: () => req.destroy() });
        });
        req.on("error", reject);
        req.end();
      });
      expect(status).toBe(200);
      const operationId = String(responseHeaders["x-lucy-operation-id"]);
      expect(operationId).toMatch(/^mcp_/);
      expect(audit.listLiveIngress().map((item) => item.operationId)).toContain(operationId);

      close();
      for (let attempt = 0; attempt < 100 && audit.isIngressLive(operationId); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(audit.isIngressLive(operationId)).toBe(false);
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => slow.close(() => resolve()));
    }
  });

  it("上游异常结束时入口同样移出存活集合", async () => {
    const failing = createServer((req) => {
      req.resume();
      req.on("end", () => req.socket.destroy());
    });
    await new Promise<void>((resolve) => failing.listen(0, "127.0.0.1", () => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((failing.address() as AddressInfo).port);
    const proxy = await startProxy();
    try {
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "a1-upstream-error",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: CONNECTION,
              measures: [`${CONNECTION}.superstore_orders.count`],
              question: "A1 upstream error"
            }
          }
        })
      }).catch(() => undefined);

      const row = await waitForRow(
        "SELECT * FROM access_log ORDER BY id DESC LIMIT 1",
        []
      );
      const operationId = String(row.operation_id);
      expect(operationId).toMatch(/^mcp_/);
      expect(row.outcome).toBe("error");
      const audit = await import("../proxy/audit");
      for (let attempt = 0; attempt < 100 && audit.isIngressLive(operationId); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(audit.isIngressLive(operationId)).toBe(false);
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => failing.close(() => resolve()));
    }
  });

  it("A2：30 维度执行参数完整入库，尝试记录实际发出参数且凭据被掩码", async () => {
    const proxy = await startProxy();
    try {
      const dimensions = Array.from({ length: 30 }, (_, index) => ({
        field: `${CONNECTION}.superstore_orders.dimension_${index}`
      }));
      const filters = Array.from({ length: 5 }, (_, index) => ({
        field: `${CONNECTION}.superstore_orders.region_${index}`,
        values: [`华东-${index}`, `quote'${index}`]
      }));
      const requestId = "a2-thirty-dimensions";
      const response = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: CONNECTION,
              measures: [`${CONNECTION}.superstore_orders.count`],
              dimensions,
              filters,
              nested: { credentials: { apiKey: "secret-api-key", password: "p@ssword" } },
              question: "A2 三十维度",
              followUp: true
            }
          }
        })
      });
      expect(response.status).toBe(200);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [requestId]);
      const argsExec = JSON.parse(String(row.args_exec)) as {
        dimensions: unknown[];
        filters: Array<{ values: string[] }>;
        nested: { credentials: string };
      };
      expect(argsExec.dimensions).toHaveLength(30);
      expect(argsExec.filters).toHaveLength(5);
      expect(argsExec.filters[0].values).toEqual(["华东-0", "quote'0"]);
      expect(argsExec.nested.credentials).toBe("[REDACTED]");
      expect(JSON.stringify(argsExec)).not.toContain("question");
      expect(JSON.stringify(argsExec)).not.toContain("followUp");

      const attempts = JSON.parse(String(row.attempts)) as Array<Record<string, unknown>>;
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ target: "KTX", via: "direct", result: "sent" });
      expect(String(attempts[0].sent_at)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      const sent = seenUpstreamRequests.find((request) => request.method === "tools/call");
      const sentArgs = (sent?.params as { arguments?: Record<string, unknown> } | undefined)?.arguments;
      expect(sentArgs?.dimensions).toHaveLength(30);
      expect(sentArgs?.question).toBeUndefined();
      expect(sentArgs?.followUp).toBeUndefined();
      const attemptArgs = attempts[0].args as { nested: unknown };
      expect(attemptArgs.nested).toEqual({
        credentials: "[REDACTED]"
      });
    } finally {
      await proxy.close();
    }
  });

  it("A2：本地工具不调用上游时尝试记录 upstream_not_called", async () => {
    const proxy = await startProxy();
    try {
      const requestId = "a2-local-tool";
      const response = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "tools/call",
          params: { name: "lucy_catalog", arguments: {} }
        })
      });
      expect(response.status).toBe(200);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [requestId]);
      const attempts = JSON.parse(String(row.attempts)) as Array<Record<string, unknown>>;
      expect(attempts).toEqual([{
        target: "none",
        via: "local",
        result: "upstream_not_called"
      }]);
    } finally {
      await proxy.close();
    }
  });

  it("A2：发送前失败仍留尝试记录并标 upstream_not_called", async () => {
    process.env.LUCY_PROXY_UPSTREAM_PORT = "70000";
    const proxy = await startProxy();
    try {
      const requestId = "a2-before-send";
      const response = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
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
      // 发送前失败不改变既有响应形状；这里只验证尝试记录本身。
      expect([200, 502]).toContain(response.status);
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [requestId]);
      const attempts = JSON.parse(String(row.attempts)) as Array<Record<string, unknown>>;
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({
        target: "KTX",
        via: "direct",
        result: "failed_before_send",
        upstream_not_called: true
      });
      expect(row.args_exec).toBeTruthy();
    } finally {
      process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
      await proxy.close();
    }
  });

  it("A2b：上游端口关闭（ECONNREFUSED）记 failed_before_send，不得记 sent", async () => {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
    const closedPort = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(closedPort);
    const proxy = await startProxy();
    try {
      const requestId = "a2b-econnrefused";
      await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] }
          }
        })
      });
      const row = await waitForRow("SELECT * FROM access_log WHERE request_id = ?", [requestId]);
      const attempts = JSON.parse(String(row.attempts)) as Array<Record<string, unknown>>;
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ target: "KTX", result: "failed_before_send", upstream_not_called: true });
      expect(JSON.stringify(attempts)).not.toContain('"result":"sent"');
    } finally {
      process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
      await proxy.close();
    }
  });
});
