/**
 * REQ-0331 R2-C — the verified recovery example must survive final failure
 * rendering as copyable JSON exactly once, without echoing untrusted text.
 */
import Database from "better-sqlite3";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "req0331-r2-visible-agent-token";
const INTERNAL_TOKEN = randomBytes(32).toString("hex");
const RAW_UPSTREAM_ERROR = "Unknown column 'Sales' in 'field list'";
const INPUT_GUIDANCE =
  "本次查询的字段、指标或聚合写法未被数据源接受，查询未返回数据结果。"
  + "请核对字段名与大小写、指标名称及聚合写法，先通过可见目录或来源确认后再重新发起查询；不要原样重复提交同一请求。";

function tokenHash(token: string): string {
  return `sha256:${createHash("sha256").update(token).digest("hex")}`;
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

let projectRoot: string;
let auditDbPath: string;
const previousEnv: Record<string, string | undefined> = {};

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0331-visible-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    "connections:\n  demo-mysql:\n    schemas: [dataforai]\n    enabled_tables: [dataforai.superstore_orders]\n",
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "demo-mysql", "_schema", "dataforai.yaml"),
    `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: sales
        type: decimal
      - name: profit
        type: decimal
      - name: region
        type: varchar
`,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "demo-mysql", "superstore_orders.yaml"),
    "segments:\n  - name: active_rows\n",
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    `users:
  - id: req0331_visible_agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: test-token
        created: 2026-12-27
    allow:
      connections: [demo-mysql]
      tables: [dataforai.superstore_orders]
      tools: [lucy_query]
defaults:
  deny_tools: []
`,
    "utf8"
  );

  for (const key of [
    "KTX_PROJECT_ROOT",
    "LUCY_CONTENT_ROOT",
    "LUCY_AUDIT_DB",
    "KTX_INTERNAL_TOKEN",
    "LUCY_PROXY_UPSTREAM_HOST",
    "LUCY_PROXY_UPSTREAM_PORT",
    "LUCY_QUESTION_BUDGET"
  ]) previousEnv[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_QUESTION_BUDGET = "off";
});

afterEach(async () => {
  const audit = await import("../proxy/audit");
  audit.closeAuditDb();
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(projectRoot, { recursive: true, force: true });
});

async function startProxy(
  upstreamHandler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
): Promise<{ upstream: Server; server: Server; proxyPort: number }> {
  const upstream = createServer(upstreamHandler);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

  const { buildProxy } = await import("../proxy/mcp-proxy.js");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return { upstream, server, proxyPort: (server.address() as AddressInfo).port };
}

async function waitForAuditRow(requestId: string, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const db = new Database(auditDbPath, { readonly: true });
      try {
        const row = db.prepare("SELECT 1 FROM access_log WHERE request_id = ?").get(requestId);
        if (row) return;
      } finally {
        db.close();
      }
    } catch {
      // Audit db may not exist yet on the first poll; retry until deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function drainAudit(requestIds: readonly string[]): Promise<void> {
  for (const id of requestIds) await waitForAuditRow(id);
  const { readAuditWriteHealth } = await import("../proxy/audit-write-health");
  await vi.waitFor(() => expect(readAuditWriteHealth().pendingWrites).toBe(0), {
    timeout: 2000,
    interval: 10
  });
}

async function closeAll(upstream: Server, server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  upstream.closeAllConnections();
  await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
}

function queryFailureUpstream(): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const rpc = JSON.parse(await readRequestBody(req)) as {
      id?: unknown;
      method?: string;
    };
    res.writeHead(200, { "content-type": "application/json" });
    if (rpc.method === "initialize") {
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: rpc.id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} }
        }
      }));
      return;
    }
    if (rpc.method === "tools/list") {
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [] } }));
      return;
    }
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id: rpc.id,
      result: {
        isError: true,
        content: [{ type: "text", text: RAW_UPSTREAM_ERROR }]
      }
    }));
  };
}

async function callLucyQuery(proxyPort: number, id: string, args: Record<string, unknown>) {
  const response = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
      "x-lucy-session-id": id
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "lucy_query", arguments: args }
    })
  });
  expect(response.status).toBe(200);
  const body = await response.json() as {
    result?: {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
      data?: { examples?: Array<{ args?: Record<string, unknown> }>;[key: string]: unknown };
    };
    error?: unknown;
  };
  const content = body.result?.content ?? [];
  const text = content.find((item) => item.type === "text")?.text ?? "";
  return { body, text };
}

describe("REQ-0331 R2-C recovery guidance survives final failure rendering", () => {
  it("does not re-emit the identical normalized submission as a correction example", async () => {
    const { upstream, server, proxyPort } = await startProxy(queryFailureUpstream());
    try {
      const { body, text } = await callLucyQuery(proxyPort, "r2-visible-same-submission", {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        measures: ["SUM(sales)"],
        limit: 10
      });

      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.examples).toBeUndefined();
      expect(text).toContain(INPUT_GUIDANCE);
      // The submitted request was already normalized to this exact query before
      // reaching upstream; repeating it verbatim is not a correction.
      expect(text).not.toContain("SUM(superstore_orders.sales)");
      expect(JSON.stringify(body)).not.toContain("SUM(superstore_orders.sales)");
      expect(text).not.toContain(RAW_UPSTREAM_ERROR);
      expect(JSON.stringify(body)).not.toContain(RAW_UPSTREAM_ERROR);
    } finally {
      await drainAudit(["r2-visible-same-submission"]);
      await closeAll(upstream, server);
    }
  });

  it("emits the verified qualified example for a declared segment and measure when sourceName is omitted", async () => {
    const { upstream, server, proxyPort } = await startProxy(queryFailureUpstream());
    try {
      const { body, text } = await callLucyQuery(proxyPort, "r2-visible-segments", {
        connectionId: "demo-mysql",
        measures: [{ name: "total_sales", expr: "sum(sales)" }],
        dimensions: [{ field: "superstore_orders.region" }],
        segments: ["active_rows"],
        limit: 10
      });

      expect(body.result?.isError).toBe(true);
      const examples = body.result?.data?.examples;
      expect(examples).toHaveLength(1);
      const exampleArgs = examples![0]!.args as Record<string, unknown>;
      expect(exampleArgs).toEqual({
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        measures: [{ name: "total_sales", expr: "SUM(superstore_orders.sales)" }],
        dimensions: [{ field: "superstore_orders.region" }],
        segments: ["superstore_orders.active_rows"],
        limit: 10
      });

      const serialized = JSON.stringify(exampleArgs);
      expect(serialized).toContain('"sourceName":"superstore_orders"');
      expect(serialized).toContain('"segments":["superstore_orders.active_rows"]');
      expect(serialized).toContain('"expr":"SUM(superstore_orders.sales)"');
      expect(text.startsWith(INPUT_GUIDANCE)).toBe(true);
      expect(text.split(serialized)).toHaveLength(2);
      expect(text).not.toContain(RAW_UPSTREAM_ERROR);
      expect(JSON.stringify(body)).not.toContain(RAW_UPSTREAM_ERROR);
    } finally {
      await drainAudit(["r2-visible-segments"]);
      await closeAll(upstream, server);
    }
  });

  it("never echoes untrusted input and omits unverifiable or unsafe examples", async () => {
    const { upstream, server, proxyPort } = await startProxy(queryFailureUpstream());
    try {
      const unverifiable = await callLucyQuery(proxyPort, "r2-visible-unverifiable", {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        measures: ["AVG(sales)"],
        limit: 10
      });
      expect(unverifiable.body.result?.isError).toBe(true);
      expect(unverifiable.body.result?.data?.examples).toBeUndefined();
      expect(unverifiable.text).toContain(INPUT_GUIDANCE);
      expect(unverifiable.text).not.toContain(RAW_UPSTREAM_ERROR);
      expect(JSON.stringify(unverifiable.body)).not.toContain(RAW_UPSTREAM_ERROR);

      const unsafeFilter = await callLucyQuery(proxyPort, "r2-visible-filter", {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        measures: ["SUM(sales)"],
        filters: [{ field: "region", op: "eq", value: "FILTER-SECRET-7781" }],
        limit: 10
      });
      expect(unsafeFilter.body.result?.isError).toBe(true);
      expect(unsafeFilter.body.result?.data?.examples).toBeUndefined();
      expect(unsafeFilter.text).toContain(INPUT_GUIDANCE);
      expect(unsafeFilter.text).not.toContain("FILTER-SECRET-7781");
      expect(JSON.stringify(unsafeFilter.body)).not.toContain("FILTER-SECRET-7781");
      expect(JSON.stringify(unsafeFilter.body)).not.toContain(RAW_UPSTREAM_ERROR);
    } finally {
      await drainAudit(["r2-visible-unverifiable", "r2-visible-filter"]);
      await closeAll(upstream, server);
    }
  });
});
