/**
 * REQ-0218 T08 — SC-06 / D15 upstream body-limit early exits write audit rows.
 *
 * Buffered tools/call and streamed notifications must both leave exactly one
 * error row carrying the limit reason, without changing the client response.
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "body-limit-audit-token";
const USER_ID = "body_limit_agent";
const CONNECTION = "probe-orders";
const SESSION_ID = "body-limit-session";
const PROXY_LIMIT = 1024;

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: ${USER_ID}
    name: Body Limit Agent
    enabled: true
    workloadClass: integration
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: body-limit-test
        created: 2026-12-09
        eval_mark: true
    allow:
      connections: [${CONNECTION}]
      tables:
        - ${CONNECTION}.superstore_orders
      tools:
        - lucy_query
        - lucy_read_source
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
let previousBodyMax: string | undefined;

function oversizedJson(id: unknown): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: id ?? 1,
    result: {
      content: [{ type: "text", text: "x".repeat(PROXY_LIMIT * 2) }]
    }
  });
}

function createOversizedUpstream(): Server {
  return createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      } catch {
        // ignore
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(oversizedJson(parsed.id));
    });
  });
}

async function writeContent(relPath: string, content: string): Promise<void> {
  const abs = path.join(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

async function waitForRow(requestId: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const db = new Database(auditDbPath, { readonly: true });
      try {
        const row = db.prepare("SELECT * FROM access_log WHERE request_id = ?").get(requestId) as
          | Record<string, unknown>
          | undefined;
        if (row) return row;
      } finally {
        db.close();
      }
    } catch {
      // schema may still be initializing
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found: ${requestId}`);
}

async function countRows(requestId: string): Promise<number> {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    const row = db.prepare("SELECT COUNT(*) AS n FROM access_log WHERE request_id = ?").get(requestId) as {
      n: number;
    };
    return row.n;
  } finally {
    db.close();
  }
}

function headers(): Record<string, string> {
  return {
    "content-type": "application/json",
    authorization: `Bearer ${TOKEN}`,
    "mcp-session-id": SESSION_ID
  };
}

beforeEach(async () => {
  upstream = createOversizedUpstream();
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-body-limit-audit-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeContent("webui/config/access.yaml", ACCESS_YAML);
  await writeContent(
    `semantic-layer/${CONNECTION}/_schema/${CONNECTION}.yaml`,
    `tables:\n  superstore_orders:\n    table: ${CONNECTION}.superstore_orders\n`
  );
  await mkdir(path.join(projectRoot, "caliber-bindings"), { recursive: true });

  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousBodyMax = process.env.LUCY_MCP_UPSTREAM_BODY_MAX_BYTES;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.LUCY_MCP_UPSTREAM_BODY_MAX_BYTES = String(PROXY_LIMIT);
  delete process.env.LUCY_ENABLE_QUESTION_TOOL;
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
  if (previousBodyMax === undefined) delete process.env.LUCY_MCP_UPSTREAM_BODY_MAX_BYTES;
  else process.env.LUCY_MCP_UPSTREAM_BODY_MAX_BYTES = previousBodyMax;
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

describe("REQ-0218 T08 — 上游体限额早退审计", () => {
  it("缓冲超限写一条 error 审计行，响应体不变，且调用／问询类别正确", async () => {
    const proxy = await startProxy();
    try {
      const requestId = "limit-buffer";
      const res = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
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
              question: "缓冲超限探针",
              followUp: true
            }
          }
        })
      });
      expect(res.status).toBe(200);
      const body = await res.json() as {
        result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
      };
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.reason).toBe("response_too_large");
      expect(body.result?.content?.[0]?.text).toMatch(/[一-龥]/);
      expect(body.result?.data?.feedback).toMatchObject({ category: "unsupported" });

      const row = await waitForRow(requestId);
      expect(row.outcome).toBe("error");
      expect(row.error_detail).toBe("response_too_large");
      expect(row.decision_reason).toBe("response_too_large");
      expect(row.tool).toBe("lucy_query");
      expect(row.call_access_class).toBe("probe");
      expect(row.lucy_turn_id).toMatch(/^lucy_rec_/);
      const attempts = JSON.parse(String(row.attempts)) as Array<Record<string, unknown>>;
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ target: "KTX", via: "direct", result: "sent" });

      const db = new Database(auditDbPath, { readonly: true });
      try {
        const turn = db.prepare(
          "SELECT inquiry_access_class FROM conversation_turns WHERE turn_id = ?"
        ).get(row.lucy_turn_id) as { inquiry_access_class?: string } | undefined;
        expect(turn?.inquiry_access_class).toBe("probe");
      } finally {
        db.close();
      }
      expect(await countRows(requestId)).toBe(1);
    } finally {
      await proxy.close();
    }
  });

  it("流式超限只写一条 error 审计行，不重复行", async () => {
    const proxy = await startProxy();
    try {
      const requestId = "limit-stream";
      const res = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "notifications/initialized"
        })
      });
      expect(res.status).toBe(200);
      await res.text().catch(() => "");

      const row = await waitForRow(requestId);
      expect(row.outcome).toBe("error");
      expect(row.error_detail).toBe("response_too_large");
      expect(row.decision_reason).toBe("response_too_large");
      expect(row.tool).toBe("notifications/initialized");
      expect(row.call_access_class).toBe("integration");
      expect(await countRows(requestId)).toBe(1);
    } finally {
      await proxy.close();
    }
  });
});
