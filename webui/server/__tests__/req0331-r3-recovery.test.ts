/**
 * REQ-0331 R3 — main/P1-C recovery merge compatibility:
 * - main aggregate guidance keeps priority over generic input recovery;
 * - local unqualified-segment rejection stays authoritative but still offers
 *   verified safe args when every reference resolves;
 * - upstream P1-C examples, denial and transient branches survive.
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aggregateHints } from "../proxy/aggregate-recovery.js";
import { UPSTREAM_QUERY_INPUT_GUIDANCE } from "../proxy/query-recovery.js";

const TOKEN = "req0331-r3-agent-token";
const INTERNAL_TOKEN = "req0331-r3-internal-token";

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
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0331-r3-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    "connections:\n  demo-mysql:\n    schemas: [dataforai]\n    enabled_tables: [dataforai.superstore_orders, dataforai.superstore_people]\n",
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
  superstore_people:
    table: dataforai.superstore_people
    columns:
      - name: regional_manager
        type: varchar
      - name: region
        type: varchar
`,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "demo-mysql", "superstore_orders.yaml"),
    "measures:\n  - name: total_sales\n    expr: sum(sales)\nsegments:\n  - name: active_rows\n",
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "demo-mysql", "superstore_people.yaml"),
    "columns:\n  - name: regional_manager\n  - name: region\n",
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    `users:
  - id: req0331_r3_agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: test-token
        created: 2026-12-27
    allow:
      connections: [demo-mysql]
      tables: [dataforai.superstore_orders, dataforai.superstore_people]
      tools: ["*"]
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

async function startProxy(errorText: string): Promise<{
  upstream: Server;
  server: Server;
  proxyPort: number;
  toolCalls: () => number;
}> {
  let toolCalls = 0;
  const upstreamHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const rpc = JSON.parse(await readRequestBody(req)) as { id?: unknown; method?: string };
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
    toolCalls += 1;
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id: rpc.id,
      result: { isError: true, content: [{ type: "text", text: errorText }] }
    }));
  };
  const upstream = createServer(upstreamHandler);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const { buildProxy } = await import("../proxy/mcp-proxy.js");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return {
    upstream,
    server,
    proxyPort: (server.address() as AddressInfo).port,
    toolCalls: () => toolCalls
  };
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

async function callQuery(
  proxyPort: number,
  id: string,
  tool: string,
  args: Record<string, unknown>
) {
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
      params: { name: tool, arguments: args }
    })
  });
  expect(response.status).toBe(200);
  const body = await response.json() as {
    result?: {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
      data?: {
        reason?: string;
        detail_reason?: string;
        retryable?: boolean;
        recovery?: { owner?: string; action?: string; executionStatus?: string; hint?: string };
        feedback?: { userAction?: string; userMessage?: string };
        examples?: Array<{ source?: string; sources?: string[]; args?: Record<string, unknown> }>;
        [key: string]: unknown;
      };
    };
  };
  const text = (body.result?.content ?? []).find((item) => item.type === "text")?.text ?? "";
  return { body, text };
}

const verifiedArgs = {
  connectionId: "demo-mysql",
  dimensions: [{ field: "superstore_orders.region" }],
  measures: [{ name: "total_sales", expr: "sum(sales)" }],
  segments: ["active_rows"],
  limit: 10
};

const expectedArgs = {
  connectionId: "demo-mysql",
  sourceName: "superstore_orders",
  limit: 10,
  measures: [{ expr: "SUM(superstore_orders.sales)", name: "total_sales" }],
  dimensions: [{ field: "superstore_orders.region" }],
  segments: ["superstore_orders.active_rows"]
};

describe("REQ-0331 R3 merge keeps main aggregate guidance and P1-C branches", () => {
  it("keeps main paired aggregate guidance over generic upstream input copy", async () => {
    const aggregateRaw = "Measure expr 'sum(sales)' does not reference any source";
    const { upstream, server, proxyPort, toolCalls } = await startProxy(aggregateRaw);
    try {
      const { body, text } = await callQuery(proxyPort, "r3-aggregate", "lucy_query", {
        connectionId: "demo-mysql",
        dimensions: [{ field: "superstore_orders.region" }],
        measures: [{ expr: "sum(sales)", name: "total_sales" }]
      });
      expect(toolCalls()).toBe(1);
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.recovery).toMatchObject({
        owner: "asker",
        action: "fix_input",
        executionStatus: "failed"
      });
      expect(body.result?.data?.recovery?.hint).toBe(
        aggregateHints.aggregate_missing_source.action
      );
      expect(body.result?.data?.feedback?.userAction).toContain(
        aggregateHints.aggregate_missing_source.action
      );
      expect(body.result?.data?.feedback?.userAction).not.toContain("不要原样重复提交");
      expect(body.result?.data?.examples).toHaveLength(1);
      const correction = body.result?.data?.examples?.[0]?.args;
      expect(correction).toMatchObject({
        measures: [{ name: "total_sales", expr: "SUM(superstore_orders.sales)" }]
      });
      expect(text.split(JSON.stringify(correction))).toHaveLength(2);
      expect(text).toContain(aggregateHints.aggregate_missing_source.action);
      expect(text).not.toContain(UPSTREAM_QUERY_INPUT_GUIDANCE);
      expect(JSON.stringify(body)).not.toContain(aggregateRaw);
    } finally {
      await drainAudit(["r3-aggregate"]);
      await closeAll(upstream, server);
    }
  });

  it("keeps upstream P1-C verified input examples without echoing raw upstream text", async () => {
    const raw = "Unknown column 'Sales' in 'field list'";
    const { upstream, server, proxyPort } = await startProxy(raw);
    try {
      const { body, text } = await callQuery(proxyPort, "r3-upstream-input", "lucy_query", verifiedArgs);
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.examples).toHaveLength(1);
      expect(body.result?.data?.examples![0]!.args).toEqual(expectedArgs);
      expect(body.result?.data?.recovery).toMatchObject({
        owner: "asker",
        action: "fix_input",
        executionStatus: "failed"
      });
      expect(text.startsWith(UPSTREAM_QUERY_INPUT_GUIDANCE)).toBe(true);
      expect(text.split(JSON.stringify(expectedArgs))).toHaveLength(2);
      expect(JSON.stringify(body)).not.toContain(raw);
    } finally {
      await drainAudit(["r3-upstream-input"]);
      await closeAll(upstream, server);
    }
  });

  it("keeps transient recovery free of examples", async () => {
    const transient = await startProxy("Lock wait timeout exceeded");
    try {
      const { body } = await callQuery(transient.proxyPort, "r3-transient", "lucy_query", {
        connectionId: "demo-mysql",
        dimensions: [{ field: "superstore_orders.region" }],
        measures: [{ expr: "sum(sales)", name: "total_sales" }]
      });
      expect(transient.toolCalls()).toBe(1);
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.recovery?.action).toBe("retry_same_request");
      expect(body.result?.data?.examples).toBeUndefined();
    } finally {
      await drainAudit(["r3-transient"]);
      await closeAll(transient.upstream, transient.server);
    }
  });

  it("keeps authorization denials free of examples and raw upstream text", async () => {
    const denialRaw = "field_not_exposed";
    const denied = await startProxy(denialRaw);
    try {
      const { body, text } = await callQuery(denied.proxyPort, "r3-denied", "lucy_query", verifiedArgs);
      expect(denied.toolCalls()).toBe(1);
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.examples).toBeUndefined();
      expect(body.result?.data?.recovery).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain(denialRaw);
      expect(text).not.toContain(UPSTREAM_QUERY_INPUT_GUIDANCE);
    } finally {
      await drainAudit(["r3-denied"]);
      await closeAll(denied.upstream, denied.server);
    }
  });
});

describe("REQ-0331 R3 local unqualified-segment rejection offers verified safe args", () => {
  it("rejects locally without forwarding and includes verified safe args once", async () => {
    const { upstream, server, proxyPort, toolCalls } = await startProxy("should not be reached");
    try {
      const { body, text } = await callQuery(proxyPort, "r3-local-segment", "data_query_run", verifiedArgs);
      expect(toolCalls()).toBe(0);
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data).toMatchObject({
        reason: "invalid_arguments",
        detail_reason: "unqualified_segment",
        retryable: false,
        recovery: { owner: "asker", action: "fix_input", executionStatus: "not_executed" }
      });
      expect(body.result?.data?.examples).toEqual([
        { source: "superstore_orders", sources: ["superstore_orders"], args: expectedArgs }
      ]);
      expect(text).toContain("source.segment");
      expect(text.split(JSON.stringify(expectedArgs))).toHaveLength(2);
      expect(JSON.stringify(body)).not.toContain("should not be reached");
    } finally {
      await drainAudit(["r3-local-segment"]);
      await closeAll(upstream, server);
    }
  });

  it("degrades unverifiable or unsafe bare-segment requests without echoing input", async () => {
    const { upstream, server, proxyPort, toolCalls } = await startProxy("should not be reached");
    try {
      const unknown = await callQuery(proxyPort, "r3-local-unknown", "data_query_run", {
        connectionId: "demo-mysql",
        dimensions: [{ field: "superstore_orders.region" }],
        measures: [{ name: "total_sales", expr: "sum(sales)" }],
        segments: ["private_segment_probe"],
        limit: 10
      });
      expect(toolCalls()).toBe(0);
      expect(unknown.body.result?.isError).toBe(true);
      expect(unknown.body.result?.data).toMatchObject({
        reason: "invalid_arguments",
        detail_reason: "unqualified_segment",
        retryable: false,
        recovery: { owner: "asker", action: "fix_input", executionStatus: "not_executed" }
      });
      expect(unknown.body.result?.data?.examples).toBeUndefined();
      expect(JSON.stringify(unknown.body)).not.toContain("private_segment_probe");
      expect(unknown.text).toContain("source.segment");

      const unsafe = await callQuery(proxyPort, "r3-local-unsafe", "data_query_run", {
        connectionId: "demo-mysql",
        dimensions: [{ field: "superstore_orders.region" }],
        measures: [{ name: "total_sales", expr: "sum(sales)" }],
        segments: ["active_rows"],
        filters: [{ field: "region", op: "eq", value: "FILTER-SECRET-7781" }],
        limit: 10
      });
      expect(toolCalls()).toBe(0);
      expect(unsafe.body.result?.isError).toBe(true);
      expect(unsafe.body.result?.data?.examples).toBeUndefined();
      expect(JSON.stringify(unsafe.body)).not.toContain("FILTER-SECRET-7781");
      expect(JSON.stringify(unsafe.body)).not.toContain("should not be reached");
    } finally {
      await drainAudit(["r3-local-unknown", "r3-local-unsafe"]);
      await closeAll(upstream, server);
    }
  });

  it("keeps ACL denial authoritative before the segment precheck", async () => {
    const { upstream, server, proxyPort, toolCalls } = await startProxy("should not be reached");
    try {
      const response = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          "x-lucy-session-id": "r3-local-acl"
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "r3-local-acl",
          method: "tools/call",
          params: {
            name: "data_query_run",
            arguments: {
              connectionId: "other-connection",
              measures: ["other.secret_metric"],
              segments: ["private_segment_probe"]
            }
          }
        })
      });
      const body = await response.json() as {
        result?: { isError?: boolean; data?: { reason?: string; detail_reason?: string } };
      };
      expect(toolCalls()).toBe(0);
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.reason).toMatch(/forbidden/);
      expect(JSON.stringify(body)).not.toContain("private_segment_probe");
      expect(JSON.stringify(body)).not.toContain("unqualified_segment");
    } finally {
      await drainAudit(["r3-local-acl"]);
      await closeAll(upstream, server);
    }
  });
});
