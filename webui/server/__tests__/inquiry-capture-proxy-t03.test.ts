/**
 * REQ-0218 T03 — MCP Proxy 采集分流与归属的真实链路。
 *
 * 断言：上游执行参数不带 `question` / `followUp`；审计摘要与 trace 不含原文；
 * 留痕会话值只取 `mcp-session-id`（伪造 `x-lucy-session-id` 无效）；
 * 同会话后续调用归到已登记的 param 问询行。
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "inquiry-capture-proxy-token";
const USER_ID = "inquiry_capture_agent";
const CONNECTION = "mysql-aliyun";
const MCP_SESSION = "mcp-session-t03-proxy";
const FORGED_LUCY_SESSION = "forged-x-lucy-session";
const QUESTION = "华东区第三季度销售额\n保留换行与   连续空格 sk-should-not-leak";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: ${USER_ID}
    name: Inquiry Capture Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: inquiry-capture-t03
        created: 2026-12-09
    allow:
      tables:
        - ${CONNECTION}.superstore_orders
      tools:
        - lucy_query
        - lucy_read_source
        - lucy_catalog
        - lucy_begin_question
        - lucy_continue_question
defaults:
  deny_tools: []
`;

let projectRoot: string;
let auditDbPath: string;
let upstream: Server;
let capturedArgs: Array<Record<string, unknown>> = [];
let previousProjectRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousUpstreamPort: string | undefined;

function createRecordingUpstream(): Server {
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
      const method = typeof parsed.method === "string" ? parsed.method : "";
      const params = parsed.params as Record<string, unknown> | undefined;
      if (method === "tools/call") {
        capturedArgs.push(params?.arguments as Record<string, unknown>);
      }
      const body = method === "initialize"
        ? {
            jsonrpc: "2.0",
            id: parsed.id ?? 1,
            result: {
              protocolVersion: "2024-11-05",
              serverInfo: { name: "ktx-stub", version: "0.0.1" },
              capabilities: { tools: {} },
              instructions: ""
            }
          }
        : method === "tools/list"
          ? { jsonrpc: "2.0", id: parsed.id ?? 1, result: { tools: [] } }
          : {
              jsonrpc: "2.0",
              id: parsed.id ?? 1,
              result: { content: [{ type: "text", text: JSON.stringify({ rows: [], totalRows: 0 }) }] }
            };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
}

async function writeContent(relPath: string, content: string): Promise<void> {
  const abs = path.join(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

async function waitForAuditRow(requestId: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare(`SELECT * FROM access_log WHERE request_id = ?`).get(requestId) as
        | Record<string, unknown>
        | undefined;
      if (row) return row;
    } catch {
      // schema may still be initializing
    } finally {
      db.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found: ${requestId}`);
}

beforeEach(async () => {
  capturedArgs = [];
  upstream = createRecordingUpstream();
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-inquiry-proxy-t03-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeContent("webui/config/access.yaml", ACCESS_YAML);
  await writeContent(
    `semantic-layer/${CONNECTION}/_schema/${CONNECTION}.yaml`,
    `tables:\n  superstore_orders:\n    table: ${CONNECTION}.superstore_orders\n`
  );
  await mkdir(path.join(projectRoot, "caliber-bindings"), { recursive: true });

  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  process.env.LUCY_QUESTION_BUDGET = "on";
  delete process.env.LUCY_ENABLE_QUESTION_TOOL;
  vi.resetModules();
  const registry = await import("../proxy/caliber-binding-registry");
  registry.resetCaliberBindingRegistryForTests();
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
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousUpstreamPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
  else process.env.LUCY_PROXY_UPSTREAM_PORT = previousUpstreamPort;
  vi.resetModules();
  await rm(projectRoot, { recursive: true, force: true });
});

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "content-type": "application/json",
    authorization: `Bearer ${TOKEN}`,
    "mcp-session-id": MCP_SESSION,
    "x-lucy-session-id": FORGED_LUCY_SESSION,
    ...extra
  };
}

async function callTool(
  port: number,
  requestId: string,
  name: string,
  args: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: headers(extraHeaders),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: requestId,
      method: "tools/call",
      params: { name, arguments: args }
    })
  });
}

async function callQuery(
  port: number,
  requestId: string,
  args: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<void> {
  const res = await callTool(port, requestId, "lucy_query", args, extraHeaders);
  await res.text();
}

describe("REQ-0218 T03 — Proxy 采集分流与归属", () => {
  it("上游参数等价、原文不进摘要/trace，留痕会话不认 x-lucy-session-id", async () => {
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
    const port = (server.address() as AddressInfo).port;
    try {
      const baseArgs = {
        connectionId: CONNECTION,
        measures: [`${CONNECTION}.superstore_orders.count`]
      };
      await callQuery(port, "t03-with-question", {
        ...baseArgs,
        question: QUESTION,
        followUp: true
      });
      await callQuery(port, "t03-without-question", baseArgs);

      expect(capturedArgs.length).toBeGreaterThanOrEqual(2);
      // 规范化会补 include / limit 默认值并按 REQ-0372 剥离匹配的 schema 前缀；关键是不带采集字段时两者完全一致。
      expect(capturedArgs[0]).toEqual(capturedArgs[1]);
      expect(capturedArgs[0]).toMatchObject({
        connectionId: CONNECTION,
        measures: ["superstore_orders.count"]
      });
      expect(JSON.stringify(capturedArgs)).not.toContain("question");
      expect(JSON.stringify(capturedArgs)).not.toContain("followUp");
      expect(JSON.stringify(capturedArgs)).not.toContain("华东区");
      expect(JSON.stringify(capturedArgs)).not.toContain("sk-should-not-leak");

      const firstAudit = await waitForAuditRow("t03-with-question");
      const secondAudit = await waitForAuditRow("t03-without-question");
      expect(firstAudit.lucy_session_id).toBe(FORGED_LUCY_SESSION);
      expect(firstAudit.lucy_turn_id).toMatch(/^lucy_rec_/);
      expect(secondAudit.lucy_turn_id).toBe(firstAudit.lucy_turn_id);
      // T03b P1：session_bound 是会话推断，按既有审计契约记 low + candidate。
      expect(secondAudit.turn_attribution_mode).toBe("session_bound");
      expect(secondAudit.turn_attribution_confidence).toBe("low");
      expect(secondAudit.association_status).toBe("candidate");
      for (const row of [firstAudit, secondAudit]) {
        const argsSummary = String(row.args_summary ?? "");
        expect(argsSummary).not.toContain("question");
        expect(argsSummary).not.toContain("followUp");
        expect(argsSummary).not.toContain("华东区");
        expect(argsSummary).not.toContain("sk-should-not-leak");
      }

      const db = new Database(auditDbPath, { readonly: true });
      try {
        const turn = db.prepare(`
          SELECT turn_id, session_id, capture_path, question_text, question_original_length, question_truncated
          FROM conversation_turns WHERE turn_id = ?
        `).get(firstAudit.lucy_turn_id) as Record<string, unknown> | undefined;
        expect(turn).toMatchObject({
          session_id: MCP_SESSION,
          capture_path: "param",
          // REQ-0218 D12：原文落库，仅清洗凭据；换行与连续空格保留。
          question_text: "华东区第三季度销售额\n保留换行与   连续空格 [REDACTED]",
          question_original_length: Array.from(QUESTION).length,
          question_truncated: 0
        });
        const traceRows = db.prepare(`
          SELECT metadata_json FROM trace_events WHERE request_id IN (?, ?)
        `).all("t03-with-question", "t03-without-question") as Array<{ metadata_json: string }>;
        for (const trace of traceRows) {
          expect(trace.metadata_json).not.toContain("question");
          expect(trace.metadata_json).not.toContain("followUp");
          expect(trace.metadata_json).not.toContain("华东区");
          expect(trace.metadata_json).not.toContain("sk-should-not-leak");
        }
      } finally {
        db.close();
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it("仅登记 begin 的留痕会话取准入 mcp-session-id，无 mcp 会话标 session_missing", async () => {
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
    const port = (server.address() as AddressInfo).port;
    try {
      const withSession = await callTool(port, "t03b-begin-session", "lucy_begin_question", {
        intentSummary: "查一下销售额",
        question: "华东区销售额"
      });
      const withSessionBody = await withSession.json() as {
        result?: { content?: Array<{ text?: string }> };
      };
      const withSessionPayload = JSON.parse(
        withSessionBody.result?.content?.[0]?.text ?? "{}"
      ) as { correlationKey?: string };
      expect(withSessionPayload.correlationKey).toMatch(/^lucy_rec_/);

      const withoutSession = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "t03b-begin-no-session",
          method: "tools/call",
          params: {
            name: "lucy_begin_question",
            arguments: { intentSummary: "无会话查数", question: "无会话问题" }
          }
        })
      });
      const withoutSessionBody = await withoutSession.json() as {
        result?: { content?: Array<{ text?: string }> };
      };
      const withoutSessionPayload = JSON.parse(
        withoutSessionBody.result?.content?.[0]?.text ?? "{}"
      ) as { correlationKey?: string };
      expect(withoutSessionPayload.correlationKey).toMatch(/^lucy_rec_/);

      await waitForAuditRow("t03b-begin-session");
      const noSessionAudit = await waitForAuditRow("t03b-begin-no-session");
      expect(noSessionAudit.turn_attribution_reason).toBe("session_missing");

      const db = new Database(auditDbPath, { readonly: true });
      try {
        const withSessionRow = db.prepare(`
          SELECT session_id, capture_path FROM conversation_turns WHERE turn_id = ?
        `).get(withSessionPayload.correlationKey) as Record<string, unknown> | undefined;
        const withoutSessionRow = db.prepare(`
          SELECT session_id, capture_path FROM conversation_turns WHERE turn_id = ?
        `).get(withoutSessionPayload.correlationKey) as Record<string, unknown> | undefined;
        expect(withSessionRow).toMatchObject({
          session_id: MCP_SESSION,
          capture_path: "begin"
        });
        expect(withoutSessionRow).toMatchObject({
          session_id: null,
          capture_path: "begin"
        });
      } finally {
        db.close();
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it("非 lucy_query 工具同样从上游参数摘除 question/followUp", async () => {
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
    const port = (server.address() as AddressInfo).port;
    try {
      const baseArgs = {
        connectionId: CONNECTION,
        sourceName: `${CONNECTION}.superstore_orders`
      };
      await callTool(port, "t04-read-source-with", "lucy_read_source", {
        ...baseArgs,
        question: QUESTION,
        followUp: true
      });
      await callTool(port, "t04-read-source-without", "lucy_read_source", baseArgs);

      expect(capturedArgs.length).toBeGreaterThanOrEqual(2);
      expect(capturedArgs[0]).toEqual(capturedArgs[1]);
      expect(JSON.stringify(capturedArgs)).not.toContain("question");
      expect(JSON.stringify(capturedArgs)).not.toContain("followUp");
      expect(JSON.stringify(capturedArgs)).not.toContain("华东区");

      for (const requestId of ["t04-read-source-with", "t04-read-source-without"]) {
        const auditRow = await waitForAuditRow(requestId);
        expect(String(auditRow.args_summary ?? "")).not.toContain("question");
        expect(String(auditRow.args_summary ?? "")).not.toContain("followUp");
        expect(String(auditRow.args_summary ?? "")).not.toContain("华东区");
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it("legacy 预算不把新登记的 lucy_rec_ 问询行当作 turn", async () => {
    const previousScope = process.env.LUCY_QUESTION_BUDGET_SCOPE;
    process.env.LUCY_QUESTION_BUDGET_SCOPE = "legacy";
    try {
      const qe = await import("../proxy/question-experience");
      const { buildProxy } = await import("../proxy/mcp-proxy");
      const { server, host } = buildProxy();
      await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
      const port = (server.address() as AddressInfo).port;
      try {
        await callQuery(port, "t03b-budget-legacy", {
          connectionId: CONNECTION,
          measures: [`${CONNECTION}.superstore_orders.count`],
          question: "预算隔离问题",
          followUp: false
        });
        const auditRow = await waitForAuditRow("t03b-budget-legacy");
        const recTurnId = String(auditRow.lucy_turn_id);
        expect(recTurnId).toMatch(/^lucy_rec_/);
        expect(qe.questionBudget.snapshotScope(`turn:${recTurnId}`)).toBeNull();
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve()))
        );
      }
    } finally {
      if (previousScope === undefined) delete process.env.LUCY_QUESTION_BUDGET_SCOPE;
      else process.env.LUCY_QUESTION_BUDGET_SCOPE = previousScope;
    }
  });
});
