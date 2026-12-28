import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { realpath } from "node:fs/promises";
import { chmod } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createNetServer } from "node:net";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "read-probe-token";
const INTERNAL_TOKEN = "read-probe-internal-token";
const GATEWAY = "192.0.2.14";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: probe_agent
    name: Probe Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: probe-token
        created: 2026-12-28
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_query
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
`;

let projectRoot: string;
let writerRoot: string;
let auditDbPath: string;
const upstreamSeen: Array<{ method: string; session: string | undefined }> = [];
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_AUDIT_DB",
  "KTX_INTERNAL_TOKEN",
  "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT",
  "LUCY_CONTENT_ROOT",
  "LUCY_DAILY_WRITER_DIR",
  "LUCY_DAILY_GATEWAY_PEER"
] as const;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(join(await realpath(tmpdir()), "lucy-6b-mcp-"));
  await mkdir(join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    SCHEMA_YAML, "utf8");
  auditDbPath = join(projectRoot, "audit.sqlite");
  writerRoot = await mkdtemp(join(await realpath(tmpdir()), "lucy-6b-relay-"));
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_DAILY_WRITER_DIR = writerRoot;
  process.env.LUCY_DAILY_GATEWAY_PEER = GATEWAY;
  upstreamSeen.splice(0);
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  await rm(writerRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
});

async function startWriterRelay(ops: string[], read = true): Promise<ReturnType<typeof createNetServer>> {
  const listener = createNetServer((socket) => socket.once("data", (data) => {
    const msg = JSON.parse(data.toString()) as Record<string, unknown>;
    const op = String(msg.op);
    ops.push(op);
    if (op === "check") socket.end('{"open":false}\n');
    else if (op === "read") socket.end(read ? '{"read":true}\n' : '{"read":false}\n');
    else if (op === "begin") socket.end('{"ticket":null}\n');
    else socket.end('{"blocked":true}\n');
  }));
  const file = join(writerRoot, "direct-mcp.sock");
  listener.listen(file);
  await once(listener, "listening");
  await chmod(file, 0o600);
  return listener;
}

function upstreamHandler(req: IncomingMessage, res: ServerResponse): void {
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    upstreamSeen.push({
      method: typeof parsed.method === "string" ? parsed.method : "",
      session: req.headers["mcp-session-id"] as string | undefined
    });
    if (parsed.method === "initialize") {
      res.writeHead(200, {
        "content-type": "application/json",
        "mcp-session-id": "probe-session",
        "mcp-protocol-version": "2025-03-26"
      });
      res.end(JSON.stringify({
        jsonrpc: "2.0", id: parsed.id ?? null,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "ktx-probe", version: "1" }
        }
      }));
      return;
    }
    if (parsed.method === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0", id: parsed.id ?? null,
        result: {
          tools: [{ name: "lucy_query", description: "query", inputSchema: { type: "object" } }]
        }
      }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id ?? null, result: {} }));
  });
}

function countAccessLogRows(): number {
  try {
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT COUNT(*) AS n FROM access_log").get() as { n: number } | undefined;
      return Number(row?.n ?? 0);
    } finally {
      db.close();
    }
  } catch {
    return 0;
  }
}

async function startProxy(): Promise<{
  upstream: Server;
  server: Server;
  port: number;
  startup: Promise<unknown>;
}> {
  const upstream = createServer(upstreamHandler);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host, startup } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return { upstream, server, port: (server.address() as AddressInfo).port, startup };
}

async function closeAll(upstream: Server, server: Server, relay: ReturnType<typeof createNetServer>): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
  await new Promise<void>((resolve, reject) => relay.close((err) => err ? reject(err) : resolve()));
}

describe("REQ-0327 6B MCP read-only admission", () => {
  it("forwards allowlisted read-only methods without writing, and refuses tools/call", async () => {
    const ops: string[] = [];
    const relay = await startWriterRelay(ops);
    const { upstream, server, port, startup } = await startProxy();
    try {
      await startup;
      const auditBefore = countAccessLogRows();
      const list = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
      });
      expect(list.status).toBe(200);
      const listBody = await list.json() as { result?: { tools?: Array<{ name: string }> } };
      expect(listBody.result?.tools?.length ?? 0).toBeGreaterThan(0);

      const init = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize", params: {} })
      });
      expect(init.status).toBe(200);
      expect(init.headers.get("mcp-session-id")).toBe("probe-session");

      const listWithSession = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          "mcp-session-id": "probe-session"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/list", params: {} })
      });
      expect(listWithSession.status).toBe(200);
      expect(upstreamSeen.filter((entry) => entry.method === "tools/list").at(-1)?.session)
        .toBe("probe-session");

      const call = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call",
          params: { name: "lucy_query", arguments: {} } })
      });
      expect(call.status).toBe(503);
      expect(await call.text()).toContain("read_only_maintenance");

      const unauthorized = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer wrong" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} })
      });
      expect(unauthorized.status).toBe(401);

      expect(ops.includes("begin")).toBe(false);
      expect(ops.filter((op) => op === "read").length).toBe(5);
      expect(countAccessLogRows()).toBe(auditBefore);
    } finally {
      await closeAll(upstream, server, relay);
    }
  });

  it("fails closed when the host denies closed-gate read admission", async () => {
    const ops: string[] = [];
    const relay = await startWriterRelay(ops, false);
    const { upstream, server, port } = await startProxy();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
      });
      expect(res.status).toBe(503);
      expect(ops).toEqual(["check", "read"]);
    } finally {
      await closeAll(upstream, server, relay);
    }
  });
});
