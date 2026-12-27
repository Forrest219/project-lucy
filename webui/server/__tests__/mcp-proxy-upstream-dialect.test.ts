import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "req0246-dialect-token";
const INTERNAL_TOKEN = "req0246-internal-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: dialect_agent
    name: Dialect Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: dialect-token
        created: 2026-12-12
    allow:
      connections:
        - sqlsrv
        - sr
      tables:
        - BIDM.dbo.dm_app_test_voucher_sum
        - dataforai.orders
      tools:
        - lucy_query
        - lucy_read_source
defaults:
  deny_tools: []
`;

const SQLSERVER_SCHEMA = `tables:
  dm_app_test_voucher_sum:
    table: BIDM.dbo.dm_app_test_voucher_sum
`;

const SQLSERVER_OVERLAY = `columns:
  - name: id
  - name: amount
measures:
  - name: amount
    expr: sum(amount)
`;

const STARROCKS_SCHEMA = `tables:
  orders:
    table: dataforai.orders
    columns:
      - name: 中文列名
      - name: id
      - name: amount
`;

const STARROCKS_OVERLAY = `columns:
  - name: 中文列名
  - name: id
  - name: amount
measures:
  - name: amount
    expr: sum(amount)
`;

type AuditRow = Record<string, unknown>;

let projectRoot: string;
let auditDbPath: string;
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_AUDIT_DB",
  "KTX_INTERNAL_TOKEN",
  "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT",
  "LUCY_CONTENT_ROOT",
  "LUCY_QUESTION_BUDGET"
] as const;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "req0246-dialect-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  sqlsrv:
    driver: sqlserver
    host: 127.0.0.1
    port: "1433"
    database: BIDM
    schemas: [dbo]
  sr:
    driver: starrocks
    host: 127.0.0.1
    port: "9030"
    database: dataforai
    schemas: [dataforai]
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  const sqlDir = path.join(root, "semantic-layer", "sqlsrv");
  const srDir = path.join(root, "semantic-layer", "sr");
  await mkdir(path.join(sqlDir, "_schema"), { recursive: true });
  await mkdir(srDir, { recursive: true });
  await mkdir(path.join(srDir, "_schema"), { recursive: true });
  await writeFile(path.join(sqlDir, "_schema", "dbo.yaml"), SQLSERVER_SCHEMA, "utf8");
  await writeFile(path.join(sqlDir, "dm_app_test_voucher_sum.yaml"), SQLSERVER_OVERLAY, "utf8");
  await writeFile(path.join(srDir, "_schema", "dataforai.yaml"), STARROCKS_SCHEMA, "utf8");
  await writeFile(path.join(srDir, "orders.yaml"), STARROCKS_OVERLAY, "utf8");
  return root;
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function initializeResult(id: unknown): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    result: {
      protocolVersion: "2024-11-05",
      serverInfo: { name: "ktx", version: "0.12.0" },
      capabilities: { tools: {} }
    }
  });
}

function errorResult(id: unknown, text: string): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    result: {
      isError: true,
      content: [{ type: "text", text }],
      data: { detail_reason: "upstream_error" }
    }
  });
}

function lucyQueryBody(id: string, connectionId: string, sourceName: string): unknown {
  return {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: {
      name: "lucy_query",
      arguments: {
        connectionId,
        measures: [`${sourceName}.amount`],
        dimensions: [{ field: `${sourceName}.id` }]
      }
    }
  };
}

async function startProxy(upstreamHandler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void): Promise<{
  upstream: Server;
  server: Server;
  proxyPort: number;
}> {
  const upstream = createServer(upstreamHandler);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return { upstream, server, proxyPort: (server.address() as AddressInfo).port };
}

async function closeAll(upstream: Server, server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
}

function post(proxyPort: number, body: unknown): Promise<Response> {
  return fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body)
  });
}

async function waitForAuditRow(requestId: string, timeoutMs = 3000): Promise<AuditRow> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT * FROM access_log WHERE request_id = ?").get(requestId) as AuditRow | undefined;
      if (row) return row;
    } catch {
      // table may not exist until the first write lands
    } finally {
      db.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found for request_id=${requestId}`);
}

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await makeProject();
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_QUESTION_BUDGET = "off";
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0246 D2/D4 proxy integration", () => {
  it.each([
    { engine: "sqlserver", connectionId: "sqlsrv", sourceName: "dm_app_test_voucher_sum", message: "Invalid object name 'BIDOS.uss_instance_info'." },
    { engine: "starrocks", connectionId: "sr", sourceName: "orders", message: "Unexpected input '(' near aggregate" }
  ])("preserves successful $engine rows containing dialect error text", async ({ connectionId, sourceName, message }) => {
    const data = { columns: ["id", "amount"], rows: [[message, 208]] };
    const content = [{ type: "text", text: JSON.stringify(data) }];
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as { id?: string; method?: string };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(body.method === "initialize" ? initializeResult(body.id) : JSON.stringify({
        jsonrpc: "2.0", id: body.id,
        result: { isError: false, structuredContent: data, content }
      }));
    });
    try {
      await post(proxyPort, {
        jsonrpc: "2.0", id: "init-success", method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } }
      });
      const requestId = `dialect-success-${connectionId}`;
      const response = await post(proxyPort, lucyQueryBody(requestId, connectionId, sourceName));
      const body = await response.json() as {
        result: { isError?: boolean; structuredContent: typeof data; content: typeof content; data?: { recovery?: unknown } };
      };
      expect(response.status).toBe(200);
      expect(body.result.isError).toBe(false);
      expect(body.result.structuredContent.rows).toEqual(data.rows);
      expect(JSON.parse(body.result.content[0].text)).toMatchObject(data);
      expect(body.result.data?.recovery).toBeUndefined();
      const audit = await waitForAuditRow(requestId);
      expect(audit.outcome).toBe("ok");
      expect(String(audit.decision_reason)).not.toContain("upstream_dialect_error");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("returns SQL Server 208 as a governance handoff and audits dialect reason", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const raw = await readRequestBody(req);
      const body = JSON.parse(raw) as { id?: string; method?: string };
      res.writeHead(200, { "content-type": "application/json" });
      if (body.method === "initialize") {
        res.end(initializeResult(body.id));
        return;
      }
      res.end(errorResult(body.id, "Invalid object name 'BIDOS.uss_instance_info'."));
    });
    try {
      const init = await post(proxyPort, {
        jsonrpc: "2.0",
        id: "init-dialect",
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } }
      });
      expect(init.status).toBe(200);

      const requestId = "d2-dialect";
      const response = await post(proxyPort, lucyQueryBody(requestId, "sqlsrv", "dm_app_test_voucher_sum"));
      const body = await response.json() as {
        result: {
          isError: boolean;
          content: Array<{ text: string }>;
          data: { ok: boolean; retryable: boolean; recovery: { action: string; owner: string; traceId: string; hint: string } };
        };
        _meta: { lucy: { retryable: boolean; recovery: { hint: string } } };
      };
      expect(body.result.isError).toBe(true);
      expect(body.result.data.ok).toBe(false);
      expect(body.result.data.retryable).toBe(false);
      expect(body.result.data.recovery).toMatchObject({
        owner: "governance",
        action: "handoff",
        phase: "executing",
        executionStatus: "failed"
      });
      expect(body.result.data.recovery.traceId).toBeTruthy();
      expect(body.result.data.recovery.hint).not.toContain("uss_instance_info");
      expect(body._meta.lucy.retryable).toBe(false);
      expect(body._meta.lucy.recovery.hint).toBe(body.result.data.recovery.hint);

      const audit = await waitForAuditRow(requestId);
      expect(audit.decision_reason).toBe("upstream_dialect_error:sqlserver_missing_schema");
      expect(audit.failure_dimension).toBe("用法与语义");
      expect(audit.outcome).toBe("error");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("returns StarRocks Unexpected input '(' with fix_input and retryable hints", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const raw = await readRequestBody(req);
      const body = JSON.parse(raw) as { id?: string; method?: string };
      res.writeHead(200, { "content-type": "application/json" });
      if (body.method === "initialize") {
        res.end(initializeResult(body.id));
        return;
      }
      res.end(errorResult(body.id, "Unexpected input '(' near aggregate"));
    });
    try {
      await post(proxyPort, {
        jsonrpc: "2.0",
        id: "init-d4",
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } }
      });

      const requestId = "d4-dialect";
      const response = await post(proxyPort, lucyQueryBody(requestId, "sr", "orders"));
      const body = await response.json() as {
        result: {
          isError: boolean;
          content: Array<{ text: string }>;
          data: { retryable: boolean; recovery: { action: string; owner: string; traceId: string; hint: string } };
        };
        _meta: { lucy: { retryable: boolean; recovery: { hint: string } } };
      };
      expect(body.result.isError).toBe(true);
      expect(body.result.data.retryable).toBe(true);
      expect(body.result.data.recovery).toMatchObject({
        owner: "asker",
        action: "fix_input",
        phase: "executing",
        executionStatus: "failed"
      });
      expect(body.result.data.recovery.traceId).toBeTruthy();
      expect(body._meta.lucy.retryable).toBe(true);
      expect(body._meta.lucy.recovery.hint).toBe(body.result.data.recovery.hint);

      const audit = await waitForAuditRow(requestId);
      expect(audit.decision_reason).toBe("upstream_dialect_error:starrocks_unexpected_paren");
      expect(audit.failure_dimension).toBe("用法与语义");
    } finally {
      await closeAll(upstream, server);
    }
  });
});
