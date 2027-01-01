import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { QUESTION_BUDGET_MAX_BUSY_MS, QUESTION_BUDGET_MAX_CALLS } from "../proxy/question-experience";

// ─── Fixtures ────────────────────────────────────────────────────────────────
//
// The injection feature rewrites upstream `initialize` responses by replacing
// `result.instructions` with the contents of
// `webui/config/data-qa-instructions.md`. Tests need a real file at that path
// under a fake project root, plus an access.yaml that grants the smoke agent
// token a valid identity.

const TOKEN = "proxy-instructions-token";
/** 第二身份：容量满／跨用户不合流场景专用（同 TOKEN 会走 identity 合流）。 */
const TOKEN_OTHER = "proxy-instructions-token-other";
const TOKEN_INTEGRATION = "proxy-instructions-token-integration";
const INTERNAL_TOKEN = "internal-instructions-token";

// The instructions text must contain a stable phrase the tests can grep for.
// This mirrors the real data-qa-instructions.md shape (Markdown with code blocks).
const INSTRUCTIONS_FIXTURE = `# Lucy Test Instructions

查询 superstore_orders 数据时，请先调用 kx_catalog 工具确认可见的数据域。

\`\`\`
KEY_PHRASE_FOR_TESTS: instructions_injection_marker_xyz
\`\`\`
`;

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: instructions_agent
    name: Instructions Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: instructions-token
        created: 2026-06-23
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - kx_catalog
        - sl_read_source
  - id: instructions_agent_other
    name: Instructions Agent Other
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN_OTHER)}"
        label: instructions-token-other
        created: 2026-06-23
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - kx_catalog
        - sl_read_source
  - id: instructions_agent_integration
    name: Instructions Agent Integration
    enabled: true
    workloadClass: integration
    tokens:
      - hash: "${tokenHash(TOKEN_INTEGRATION)}"
        label: instructions-token-integration
        created: 2026-06-23
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - kx_catalog
        - sl_read_source
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
`;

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
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousInternalToken: string | undefined;
let previousUpstreamHost: string | undefined;
let previousUpstreamPort: string | undefined;
let previousEnableInstructions: string | undefined;
let previousContextAdoption: string | undefined;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-mcp-proxy-instructions-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "data-qa-instructions.md"), INSTRUCTIONS_FIXTURE, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML, "utf8");
  return root;
}

async function waitForAuditRow(requestId: string, timeoutMs = 1000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT * FROM access_log WHERE request_id = ?").get(requestId) as Record<string, unknown> | undefined;
      if (row) return row;
    } finally {
      db.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found for request_id=${requestId}`);
}

// Keep Vitest's cold transform of the proxy dependency graph out of the first
// handshake. No server or request is started here. Each test still resets the
// module cache and imports the proxy after configuring its own upstream.
beforeAll(async () => {
  await import("../proxy/mcp-proxy");
});

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await makeProject();
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousInternalToken = process.env.KTX_INTERNAL_TOKEN;
  previousUpstreamHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  previousEnableInstructions = process.env.LUCY_ENABLE_INSTRUCTIONS_INJECTION;
  previousContextAdoption = process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  // Default to enabled; individual tests override as needed.
  delete process.env.LUCY_ENABLE_INSTRUCTIONS_INJECTION;
  // P1-77 候选 A：未显式打开时不得下发 Business Context Adoption。
  delete process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousInternalToken === undefined) delete process.env.KTX_INTERNAL_TOKEN;
  else process.env.KTX_INTERNAL_TOKEN = previousInternalToken;
  if (previousUpstreamHost === undefined) delete process.env.LUCY_PROXY_UPSTREAM_HOST;
  else process.env.LUCY_PROXY_UPSTREAM_HOST = previousUpstreamHost;
  if (previousUpstreamPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
  else process.env.LUCY_PROXY_UPSTREAM_PORT = previousUpstreamPort;
  if (previousEnableInstructions === undefined) delete process.env.LUCY_ENABLE_INSTRUCTIONS_INJECTION;
  else process.env.LUCY_ENABLE_INSTRUCTIONS_INJECTION = previousEnableInstructions;
  if (previousContextAdoption === undefined) delete process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS;
  else process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS = previousContextAdoption;
  await rm(projectRoot, { recursive: true, force: true });
});

/** Spin up a mock KTX upstream + a Lucy proxy on a fresh pair of ports. */
async function startProxy(
  upstreamHandler: (req: IncomingMessage, res: import("node:http").ServerResponse) => Promise<void> | void
): Promise<{ upstream: Server; server: Server; proxyPort: number }> {
  const upstream = createServer(upstreamHandler);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = (upstream.address() as AddressInfo).port;
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const proxyPort = (server.address() as AddressInfo).port;
  return { upstream, server, proxyPort };
}

async function closeAll(upstream: Server, server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
}

function instructionSelfReference(text: string): boolean {
  const stripped = text
    .replace(/\blucy_[a-z0-9_]+\b/gi, " ")
    .replace(/\bLUCY_[A-Z0-9_]+\b/g, " ")
    .replace(/_meta\.lucy\.[A-Za-z0-9_.]+/g, " ")
    .replace(/_lucy_[a-z0-9_]+/g, " ")
    .replace(/\blucy-mcp-proxy\b/g, " ");
  return /\bLucy\b/.test(stripped) || /Project Lucy/i.test(stripped);
}

function initializeRequest(id: string): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: { clientInfo: { name: "test-client", version: "2.3.4" } }
  });
}

describe("MCP proxy initialize instructions injection", () => {
  it("overrides an empty upstream result.instructions with the proxy's data-QA text", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "init-empty",
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} },
          instructions: ""
        }
      }));
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-empty")
      });
      expect(res.status).toBe(200);
      const body = await res.json() as { result: { instructions: string; serverInfo: { name: string } } };
      expect(body.result.serverInfo.name).toBe("semantic-mcp-gateway");
      expect(body.result.instructions).toContain("MCP Gateway Data QA Runtime Instructions");
      expect(instructionSelfReference(body.result.instructions)).toBe(false);
      expect(body.result.instructions).toContain("data_catalog_list");
      expect(body.result.instructions).toContain("data_query_run");
      expect(body.result.instructions).toContain("data_schema_get");
      expect(body.result.instructions).toContain("Visible Scope below is captured at MCP initialize");
      expect(body.result.instructions).not.toContain("call `sl_query` or `sl_read_source`");
      expect(body.result.instructions).toContain("mysql-aliyun.dataforai.superstore_orders");
      expect(body.result.instructions).toContain("source-qualified semantic keys");
      expect(body.result.instructions).toContain("Use `{expr,name}` objects only for ad hoc aggregate expressions");
      expect(body.result.instructions).toContain("answerability dependency matrix");
      expect(body.result.instructions).toContain("Never substitute forecast");
      expect(body.result.instructions).toContain("labeled hybrid");
      expect(body.result.instructions).toContain("realized unit price");
      // REQ-0122／原 SC-T4：有可见 catalog 的 role-aware 路径也必须是 60／900 query-tier，不得残留旧 12／120s／8 分钟。
      expect(body.result.instructions).toContain(`${QUESTION_BUDGET_MAX_CALLS} query-tier tool calls`);
      expect(body.result.instructions).toContain(`${QUESTION_BUDGET_MAX_BUSY_MS / 1000} seconds of settled query-tier processing time`);
      expect(body.result.instructions).not.toContain("at most 12 business tool calls");
      expect(body.result.instructions).not.toContain("within 120 seconds");
      expect(body.result.instructions).not.toContain("within 8 minutes");
      expect(body.result.instructions).toContain("Partial evidence still requires a final response");
      expect(body.result.instructions).not.toContain("lucy_begin_question");
      // REQ-0218 D17：非 active 身份走 question 参数路径，且只在采集上与 begin 等价。
      expect(body.result.instructions).toContain("pass `question` with the user's original wording");
      expect(body.result.instructions).toContain("pass `followUp=true`");
      expect(body.result.instructions).toContain("equivalent to begin only in capturing the original wording");
      const { getDataQaInstructionsStatus } = await import("../proxy/mcp-proxy");
      const status = getDataQaInstructionsStatus();
      expect(status.source).toBe("project");
      expect(status.length).toBeGreaterThan(0);
      expect(status.loadedAt).not.toBeNull();
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("records builtin fallback status after initialize when data-QA files are absent", async () => {
    const { rm } = await import("node:fs/promises");
    await rm(path.join(projectRoot, "webui", "config", "data-qa-instructions.md"), { force: true });
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "init-fallback-status",
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} },
          instructions: ""
        }
      }));
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-fallback-status")
      });
      expect(res.status).toBe(200);
      const { getDataQaInstructionsStatus } = await import("../proxy/mcp-proxy");
      const status = getDataQaInstructionsStatus();
      expect(status.source).toBe("builtin_fallback");
      expect(status.length).toBeGreaterThan(0);
      expect(status.fallbackTotal).toBeGreaterThan(0);
      expect(status.loadedAt).not.toBeNull();
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("injects optional lucy_begin_question soft nudge only when the tool is visible", async () => {
    const withBeginYaml = `users:
  - id: instructions_agent
    name: Instructions Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: instructions-token
        created: 2026-06-23
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - lucy_begin_question
        - kx_catalog
        - sl_read_source
defaults:
  deny_tools: []
`;
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), withBeginYaml, "utf8");

    const bindingsDir = path.join(projectRoot, "caliber-bindings");
    await mkdir(bindingsDir, { recursive: true });
    await writeFile(path.join(bindingsDir, "orders_count.yaml"), `bindingId: orders_count
title: Order count
status: published
triggers: [Order count]
connectionId: mysql-aliyun
source: superstore_orders
caliber:
  measures: [superstore_orders.order_count]
  dimensions: []
  segments: []
  filterFields: []
  requireMeasures: [superstore_orders.order_count]
`, "utf8");
    const registry = await import("../proxy/caliber-binding-registry.js");
    const candidate = await registry.loadCaliberBindingCandidate();
    if (!candidate.ok) throw new Error(`Binding fixture could not compile: ${candidate.reason}`);
    expect(await registry.commitCaliberBindingRegistry(candidate, {
      releaseId: "instructions-begin-fixture",
      attemptId: "instructions-begin-fixture"
    })).toMatchObject({ ok: true });
    expect(await registry.classifyCaliberParticipation()).toBe("active");

    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "init-begin-nudge",
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} },
          instructions: ""
        }
      }));
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-begin-nudge")
      });
      expect(res.status).toBe(200);
      const body = await res.json() as { result: { instructions: string } };
      expect(body.result.instructions).toContain("data_session_begin");
      expect(body.result.instructions).toContain("Skipping begin does not bypass");
      expect(body.result.instructions).toContain("Prefer the user's original wording in `question`");
      expect(body.result.instructions).toContain("for a user follow-up pass `followUp=true`");
      // REQ-0218 T07b：active 路径不带参数路径的等价句；预算停按 next_step，不因 begin 可见重开。
      expect(body.result.instructions).not.toContain("equivalent to begin only in capturing the original wording");
      expect(body.result.instructions).toContain("Do not reopen the budget merely because `data_session_begin` is visible");
      expect(body.result.instructions).not.toContain("where begin is available");
    } finally {
      await closeAll(upstream, server);
    }
  });

  // Spec lucy-20261111 / 高密度分析用户：触顶后唯一的缓冲是 1 次续查，模型须在 initialize 就知道。
  async function initializeInstructionsWithTools(extraTools: string[], id: string): Promise<string> {
    const yaml = ACCESS_YAML.replace(
      "        - sl_read_source\n",
      `        - sl_read_source\n${extraTools.map((tool) => `        - ${tool}\n`).join("")}`
    );
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), yaml, "utf8");
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: { protocolVersion: "2024-11-05", serverInfo: { name: "ktx", version: "0.12.0" }, capabilities: { tools: {} }, instructions: "" }
      }));
    });
    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest(id)
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { result: { instructions: string } }).result.instructions;
    } finally {
      await closeAll(upstream, server);
    }
  }

  it("tells the model how to continue after question_budget_exhausted when lucy_continue_question is visible", async () => {
    const instructions = await initializeInstructionsWithTools(["lucy_continue_question"], "init-continue-visible");
    expect(instructions).toContain("question_budget_exhausted");
    expect(instructions).toContain("`continuable` is true");
    expect(instructions).toContain("call `data_session_continue`");
    expect(instructions).toContain("`continueToken`");
    // P1-74 / D2：inactive 续查档数默认至多 5 档（不再是一次）
    expect(instructions).toContain("up to 5 times");
    expect(instructions).toContain("`continuable` is false");
  });

  it("still says to stop and deliver partial results, without naming lucy_continue_question, when it is not visible", async () => {
    // P1-74 / D7：计费问数身份（含 lucy_query）在预算开启时默认可达 continue。
    // 「不可见」分支在预算关闭（LUCY_QUESTION_BUDGET=off）时仍须成立。
    const previousBudget = process.env.LUCY_QUESTION_BUDGET;
    process.env.LUCY_QUESTION_BUDGET = "off";
    try {
      const instructions = await initializeInstructionsWithTools([], "init-continue-hidden");
      expect(instructions).toContain("question_budget_exhausted");
      expect(instructions).toContain("deliver the verified partial results");
      expect(instructions).not.toContain("lucy_continue_question");
      expect(instructions).not.toContain("continueToken");
    } finally {
      if (previousBudget === undefined) delete process.env.LUCY_QUESTION_BUDGET;
      else process.env.LUCY_QUESTION_BUDGET = previousBudget;
    }
  });

  it("injects instructions when upstream result has no instructions field at all", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "init-missing",
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} }
        }
      }));
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-missing")
      });
      expect(res.status).toBe(200);
      const body = await res.json() as { result: { instructions: string } };
      expect(body.result.instructions).toContain("MCP Gateway Data QA Runtime Instructions");
      expect(instructionSelfReference(body.result.instructions)).toBe(false);
      expect(body.result.instructions).toContain("superstore_orders");
      expect(body.result.instructions).toContain("data_query_run");
      expect(body.result.instructions).not.toContain("For `sl_query`");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("returns a safe correlated failure for malformed initialize while preserving HTTP 200", async () => {
    // REQ-0259: malformed diagnostic bytes cannot establish a valid handshake.
    // Keep the status/id, explain the unknown failure safely, and allow later retry.
    const malformedBody = "this is not json {{ broken";
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(malformedBody);
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-malformed")
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(malformedBody);
      expect(JSON.parse(text)).toMatchObject({ jsonrpc: "2.0", id: "init-malformed", error: { code: -32603, data: { feedback: { version: 1, category: "unknown" } } } });
      expect(text).not.toContain("tools/list filtering failed");
      expect(text).not.toContain('"code":-32003');
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("rewrites SSE-wrapped initialize responses and restores JSON-RPC envelope", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      const payload = {
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} }
        }
      };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-sse")
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type") ?? "").toContain("application/json");
      expect(res.headers.get("cache-control") ?? "").toContain("no-store");
      const payload = await res.json() as { jsonrpc: string; id: string; result: { instructions: string } };
      expect(payload.jsonrpc).toBe("2.0");
      expect(payload.id).toBe("init-sse");
      expect(payload.result.instructions).toContain("MCP Gateway Data QA Runtime Instructions");
      expect(instructionSelfReference(payload.result.instructions)).toBe(false);
      expect(payload.result.instructions).toContain("superstore_orders");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("writes an audit row with tool=initialize and decision_reason=allowed on success", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "init-audit-ok",
        result: { serverInfo: { name: "ktx" }, capabilities: { tools: {} } }
      }));
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-audit-ok")
      });
      expect(res.status).toBe(200);

      const audit = await waitForAuditRow("init-audit-ok");
      expect(audit.user_id).toBe("instructions_agent");
      expect(audit.tool).toBe("initialize");
      expect(audit.outcome).toBe("ok");
      expect(audit.decision_reason).toBe("allowed");
      expect(audit.error_detail).toBeNull();
      expect(String(audit.permission_snapshot_hash)).toMatch(/^[0-9a-f]{64}$/);
      expect(Number(audit.response_bytes)).toBeGreaterThan(0);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("binds response mcp-session-id to initialize clientInfo for later calls", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as { id: string; method: string };
      if (body.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "upstream-session-137" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { serverInfo: { name: "ktx" }, capabilities: { tools: {} } }
        }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [] } }));
    });

    try {
      const init = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-session-bind")
      });
      expect(init.status).toBe(200);
      expect(init.headers.get("mcp-session-id")).toBe("upstream-session-137");
      await init.text();

      const list = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          "mcp-session-id": "upstream-session-137"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: "list-after-init", method: "tools/list" })
      });
      expect(list.status).toBe(200);
      await list.text();

      const initAudit = await waitForAuditRow("init-session-bind");
      expect(initAudit.lucy_session_id).toBe("upstream-session-137");
      expect(initAudit.client).toBe("test-client");
      expect(initAudit.client_version).toBe("2.3.4");
      const listAudit = await waitForAuditRow("list-after-init");
      expect(listAudit.lucy_session_id).toBe("upstream-session-137");
      expect(listAudit.client).toBe("test-client");
      expect(listAudit.client_version).toBe("2.3.4");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("records error_detail=instructions_injection_failed:<reason> on JSON parse failure, but outcome stays ok", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end("not-json-at-all");
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-audit-fail")
      });
      expect(res.status).toBe(200);

      const audit = await waitForAuditRow("init-audit-fail");
      expect(audit.tool).toBe("initialize");
      // Fail-open: the request succeeded for the client, so outcome is ok;
      // the rewriter's internal failure is captured in error_detail.
      expect(audit.outcome).toBe("ok");
      expect(audit.decision_reason).toBe("instructions_injection_failed");
      expect(String(audit.error_detail)).toMatch(/^instructions_injection_failed:/);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("passes through unchanged when LUCY_ENABLE_INSTRUCTIONS_INJECTION=false (kill switch)", async () => {
    process.env.LUCY_ENABLE_INSTRUCTIONS_INJECTION = "false";

    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "init-killswitch",
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} }
          // no instructions field
        }
      }));
    });

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: initializeRequest("init-killswitch")
      });
      expect(res.status).toBe(200);
      const body = await res.json() as { result: { instructions?: string; serverInfo: { name: string } } };
      // Proxy should NOT have injected — upstream's result shape is preserved.
      expect(body.result.instructions).toBeUndefined();
      expect(body.result.serverInfo.name).toBe("ktx");

      // Audit row should still exist (pass-through branch records audit), with
      // decision_reason=allowed and no error_detail.
      const audit = await waitForAuditRow("init-killswitch");
      expect(audit.tool).toBe("initialize");
      expect(audit.outcome).toBe("ok");
      expect(audit.decision_reason).toBe("allowed");
      expect(audit.error_detail).toBeNull();
    } finally {
      await closeAll(upstream, server);
    }
  });
});

// ─── P1-75 §2.2：握手指引决策（1 秒截止／容量 20／基础指引降级）─────────────

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function pollUntil(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("pollUntil timed out");
    await sleep(10);
  }
}

function okUpstream(id: string) {
  return async (req: IncomingMessage, res: import("node:http").ServerResponse) => {
    await readRequestBody(req);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: { protocolVersion: "2024-11-05", serverInfo: { name: "ktx", version: "0.12.0" }, capabilities: { tools: {} } }
    }));
  };
}

function postInitialize(port: number, id: string, signal?: AbortSignal, token: string = TOKEN): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: initializeRequest(id),
    signal
  });
}

async function instructionsOf(res: Response): Promise<string> {
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: { instructions: string } }).result.instructions;
}

async function listedToolNames(_port: number, token: string = TOKEN): Promise<Set<string>> {
  const mcp = await import("../proxy/mcp-proxy");
  const identity = await (await import("../proxy/identity.js")).identifyRequest(`Bearer ${token}`);
  if (!identity) throw new Error("tools/list identity missing");
  return mcp.sessionListedToolNames(identity);
}

async function filteredBasicInstructions(port: number, token: string = TOKEN): Promise<string> {
  const mcp = await import("../proxy/mcp-proxy");
  const acl = await import("../proxy/acl.js");
  const currentIdentity = await import("../proxy/current-identity.js");
  const visible = await listedToolNames(port, token);
  // Default-profile handshakes add the query guide only for a listed query tool.
  const guide = mcp.databaseQueryGuide(visible, "canonical");
  if (visible.has("data_query_run")) expect(guide).toMatch(/source\.measure.*source\.segment/);
  else expect(guide).toBe("");
  const filtered = mcp.filterInstructionToolReferences(mcp.buildBasicInstructions() + guide, visible);
  // REQ-0179: production injects Current Identity after tool-name filtering.
  const identity = await (await import("../proxy/identity.js")).identifyRequest(`Bearer ${token}`);
  const userId = identity?.userId ?? "";
  const projection = acl.getCommittedCurrentIdentity(userId) ?? currentIdentity.fallbackCurrentIdentity(userId);
  return currentIdentity.injectCurrentIdentitySection(filtered, projection);
}

const SOURCE_LINE = "mysql-aliyun.dataforai.superstore_orders";

describe("P1-75 §2.2 握手指引：描述增强移出应答路径", () => {
  it("握手不跑描述增强；独立 lucy_catalog 仍返回描述与 grain", async () => {
    await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), [
      "tables:",
      "  superstore_orders:",
      "    table: dataforai.superstore_orders",
      "    descriptions:",
      "      db: 订单明细 ODS 描述标记"
    ].join("\n") + "\n", "utf8");
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"),
      "name: superstore_orders\ntable: dataforai.superstore_orders\ngrain:\n  - order_id_grain_marker\n",
      "utf8"
    );
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-desc"));
    try {
      const descriptions = await import("../proxy/source-descriptions");
      descriptions.resetDescriptionIndexCacheForTests();

      const instructions = await instructionsOf(await postInitialize(proxyPort, "p175-desc"));
      expect(instructions).toContain(SOURCE_LINE);
      expect(instructions).not.toContain("订单明细 ODS 描述标记");
      const afterHandshake = descriptions.descriptionIndexCacheStats();
      expect(afterHandshake.hits + afterHandshake.misses + afterHandshake.uncacheable).toBe(0);

      const catalogRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "mcp-session-id": "s-desc" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "p175-catalog", method: "tools/call", params: { name: "lucy_catalog", arguments: {} } })
      });
      const catalogText = await catalogRes.text();
      expect(catalogText).toContain("订单明细 ODS 描述标记");
      expect(catalogText).toContain("order_id_grain_marker");
      const afterCatalog = descriptions.descriptionIndexCacheStats();
      expect(afterCatalog.hits + afterCatalog.misses + afterCatalog.uncacheable).toBeGreaterThan(0);
      await waitForAuditRow("p175-catalog");
      const db = new Database(auditDbPath, { readonly: true });
      try {
        const spans = db.prepare(`
          SELECT span.stage, span.seq, span.attrs_json AS attrs
          FROM access_trace_span span JOIN access_log log ON span.access_log_id = log.id
          WHERE log.request_id = ? ORDER BY span.seq
        `).all("p175-catalog") as { stage: string; seq: number; attrs: string | null }[];
        const handlers = spans.filter((span) => span.stage === "local_handler");
        expect(handlers).toHaveLength(1);
        const handlerAttrs = JSON.parse(handlers[0].attrs ?? "{}");
        expect(handlerAttrs).toMatchObject({ handler: "catalog" });
        for (const key of ["permission_ms", "enrich_ms", "examples_ms", "serialize_ms"]) {
          expect(typeof handlerAttrs[key]).toBe("number");
        }
        expect(handlers[0].seq).toBeLessThan(spans.find((span) => span.stage === "response_serialize")?.seq ?? -1);
      } finally {
        db.close();
      }
    } finally {
      await closeAll(upstream, server);
    }
  });
});

describe("P1-75 §2.2 握手指引：截止、容量、取消与撤权", () => {
  it("到点只发一次基础指引（共用核心规则、无角色名单、迟到工作不发布）；工作真实终结才释放容量", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-deadline"));
    try {
      const mcp = await import("../proxy/mcp-proxy");
      // Cold admission can consume the 200 ms before dynamic work even starts.
      // Establish the normal path first, then test a blocked build with the original deadline.
      expect(await instructionsOf(await postInitialize(proxyPort, "p175-deadline-warm"))).toContain(SOURCE_LINE);
      mcp.instructionsDecisionTestHooks.deadlineMs = 200;
      let releaseWork!: () => void;
      const workGate = new Promise<void>((resolve) => { releaseWork = resolve; });
      mcp.instructionsDecisionTestHooks.beforeBuild = () => workGate; // 忽略取消：模拟取消不了的底层读取

      const startedAt = Date.now();
      const basic = await instructionsOf(await postInitialize(proxyPort, "p175-deadline"));
      expect(Date.now() - startedAt).toBeLessThan(1500);
      expect(basic).toContain("Tool Discovery");
      expect(basic).toContain("answerability dependency matrix");
      expect(basic).toContain(`${QUESTION_BUDGET_MAX_CALLS} query-tier tool calls`);
      expect(basic).not.toContain(SOURCE_LINE);
      expect(basic).not.toContain("## Visible Scope");
      expect(basic).not.toContain("## Governed Domain Skills");
      expect(basic).not.toContain("lucy_begin_question");

      // 响应已发出，但工作未真实终结：容量仍被占用。
      expect(mcp.instructionsWorkActiveCount()).toBe(1);
      releaseWork();
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);

      const audit = await waitForAuditRow("p175-deadline");
      expect(audit.outcome).toBe("ok");
      expect(audit.error_detail).toBe("instructions_basic:deadline");

      // 迟到工作没有发布任何东西：下一次握手重新构建并得到完整指引。
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      mcp.instructionsDecisionTestHooks.deadlineMs = undefined;
      const full = await instructionsOf(await postInitialize(proxyPort, "p175-deadline-2"));
      expect(full).toContain(SOURCE_LINE);
      // 同源核心规则：基础指引的每条核心规则行都原样出现在完整指引里。
      const basicLines = basic.split("\n");
      const coreLines = basicLines
        .slice(0, basicLines.indexOf("## Tool Discovery"))
        .filter((line) => line.trim() !== "" && !line.includes("the catalog tool listed in `tools/list`") && !line.startsWith("# "));
      expect(coreLines.length).toBeGreaterThan(20);
      for (const line of coreLines) expect(full).toContain(line);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("策略／口径读取卡死：到点与容量满的基础指引仍在截止点附近返回（预装载，不等读取）", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-hang"));
    const mcp = await import("../proxy/mcp-proxy");
    let policyReadCalls = 0;
    let releaseReads: () => void = () => undefined;
    try {
      // Cold admission can consume the 200 ms before dynamic work even starts.
      // Establish the normal path first, then test a blocked build with the original deadline.
      expect(await instructionsOf(await postInitialize(proxyPort, "p175-hang-warm"))).toContain(SOURCE_LINE);
      mcp.instructionsDecisionTestHooks.deadlineMs = 200;
      mcp.instructionsDecisionTestHooks.capacity = 1;
      // 测试期间不返回、且忽略取消：模拟 shouldHideBeginQuestion / allowedToolNames 的慢读取（结束时放行，避免泄漏许可）。
      const hang = new Promise<void>((resolve) => { releaseReads = resolve; });
      mcp.instructionsDecisionTestHooks.policyReads = () => {
        policyReadCalls += 1;
        return hang;
      };

      // 到点路径：完整构建卡在策略读取，1s 决策线（此处 200ms）后基础指引立即返回。
      const startedAt = Date.now();
      const deadlineBasic = await instructionsOf(await postInitialize(proxyPort, "p175-hang-deadline"));
      const elapsed = Date.now() - startedAt;
      expect(elapsed).toBeLessThan(1000);
      expect(deadlineBasic).toBe(await filteredBasicInstructions(proxyPort));
      expect((await waitForAuditRow("p175-hang-deadline")).error_detail).toBe("instructions_basic:deadline");
      const callsAfterDeadline = policyReadCalls;
      expect(callsAfterDeadline).toBeGreaterThan(0); // 完整路径确实触达了卡死的读取

      // 容量满路径（上一条卡死工作仍占用唯一许可）：须另一 identity，避免同 Token 合流。
      expect(mcp.instructionsWorkActiveCount()).toBe(1);
      // The 200 ms override exercises the deadline branch only. Admission
      // counts from ingress, so a slow second identity can otherwise exhaust
      // it before the full slot is checked. Keep the 800 ms response bound.
      mcp.instructionsDecisionTestHooks.deadlineMs = undefined;
      const capStartedAt = Date.now();
      const capacityBasic = await instructionsOf(await postInitialize(proxyPort, "p175-hang-cap", undefined, TOKEN_OTHER));
      expect(Date.now() - capStartedAt).toBeLessThan(800);
      expect(capacityBasic).toBe(await filteredBasicInstructions(proxyPort, TOKEN_OTHER));
      expect((await waitForAuditRow("p175-hang-cap")).error_detail).toBe("instructions_basic:capacity_full");
      expect(policyReadCalls).toBe(callsAfterDeadline);
    } finally {
      releaseReads();
      mcp.instructionsDecisionTestHooks.policyReads = undefined;
      mcp.instructionsDecisionTestHooks.capacity = undefined;
      mcp.instructionsDecisionTestHooks.deadlineMs = undefined;
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);
      await closeAll(upstream, server);
    }
  });

  it("容量已满：不排队，直接基础指引；占用工作结束后恢复完整指引", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-cap"));
    try {
      const mcp = await import("../proxy/mcp-proxy");
      expect(mcp.INSTRUCTIONS_WORK_MAX_CONCURRENT).toBe(20);
      expect(mcp.INSTRUCTIONS_DYNAMIC_DEADLINE_MS).toBe(1000);
      // capacity=1 + 两 identity：同 Token 会合流占 1 槽，跨用户才触发 capacity_full。
      mcp.instructionsDecisionTestHooks.capacity = 1;
      let releaseWork!: () => void;
      const workGate = new Promise<void>((resolve) => { releaseWork = resolve; });
      mcp.instructionsDecisionTestHooks.beforeBuild = () => workGate;

      const heldA = postInitialize(proxyPort, "p175-cap-a");
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 1);

      const startedAt = Date.now();
      const overflow = await instructionsOf(await postInitialize(proxyPort, "p175-cap-c", undefined, TOKEN_OTHER));
      expect(Date.now() - startedAt).toBeLessThan(800);
      expect(overflow).toContain("Tool Discovery");
      expect(overflow).not.toContain(SOURCE_LINE);
      expect(mcp.instructionsWorkActiveCount()).toBe(1);
      expect((await waitForAuditRow("p175-cap-c")).error_detail).toBe("instructions_basic:capacity_full");

      releaseWork();
      expect(await instructionsOf(await heldA)).toContain(SOURCE_LINE);
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      expect(await instructionsOf(await postInitialize(proxyPort, "p175-cap-d"))).toContain(SOURCE_LINE);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("同 identity 并发 initialize：合流为一次构建，不触发 capacity_full", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-coalesce"));
    try {
      const mcp = await import("../proxy/mcp-proxy");
      mcp.instructionsDecisionTestHooks.capacity = 1;
      let releaseWork!: () => void;
      let buildStarts = 0;
      const workGate = new Promise<void>((resolve) => { releaseWork = resolve; });
      mcp.instructionsDecisionTestHooks.beforeBuild = async () => {
        buildStarts += 1;
        await workGate;
      };

      const p1 = postInitialize(proxyPort, "p175-coal-1");
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 1);
      const p2 = postInitialize(proxyPort, "p175-coal-2");
      const p3 = postInitialize(proxyPort, "p175-coal-3");
      await new Promise((r) => setTimeout(r, 50));
      expect(mcp.instructionsWorkActiveCount()).toBe(1);
      expect(buildStarts).toBe(1);

      releaseWork();
      for (const p of [p1, p2, p3]) {
        expect(await instructionsOf(await p)).toContain(SOURCE_LINE);
      }
      expect(buildStarts).toBe(1);
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      mcp.instructionsDecisionTestHooks.capacity = undefined;
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("客户端断开：取消可取消工作、不写响应，容量到工作真实终结才释放", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-disc"));
    try {
      const mcp = await import("../proxy/mcp-proxy");
      let activeAtAbort = -1;
      let abortSeen = false;
      mcp.instructionsDecisionTestHooks.beforeBuild = async (signal) => {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => {
          abortSeen = true;
          activeAtAbort = mcp.instructionsWorkActiveCount();
          resolve();
        }, { once: true }));
        await sleep(120); // 取消后底层仍在收尾
      };
      const client = new AbortController();
      const pending = postInitialize(proxyPort, "p175-disc", client.signal).catch((err: unknown) => err);
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 1);
      client.abort();
      await pending;

      await pollUntil(() => abortSeen);
      expect(activeAtAbort).toBe(1);
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);

      const audit = await waitForAuditRow("p175-disc");
      expect(audit.outcome).toBe("error");
      expect(audit.error_detail).toBe("client_disconnected");
      expect(Number(audit.response_bytes)).toBe(0);
    } finally {
      await closeAll(upstream, server);
    }
  });

  const callCatalog = (port: number, id: string, signal?: AbortSignal) => fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "mcp-session-id": `${id}-session` },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "lucy_catalog", arguments: {} } })
  });

  it("P0-2 独立 lucy_catalog 容量满：返回可重试忙碌、记错误审计，容量释放后恢复", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p02-cap"));
    try {
      const mcp = await import("../proxy/mcp-proxy");
      expect(mcp.CATALOG_WORK_MAX_CONCURRENT).toBe(20);
      mcp.catalogWorkTestHooks.capacity = 0;
      const busy = await (await callCatalog(proxyPort, "p02-cap")).text();
      expect(busy).toContain("目录读取繁忙");
      const audit = await waitForAuditRow("p02-cap");
      expect(audit.outcome).toBe("error");
      expect(audit.error_detail).toBe("catalog_capacity_full");
      mcp.catalogWorkTestHooks.capacity = undefined;
      expect(await (await callCatalog(proxyPort, "p02-cap-ok")).text()).toContain("superstore_orders");
      expect(mcp.catalogWorkActiveCount()).toBe(0);
    } finally {
      const mcp = await import("../proxy/mcp-proxy");
      mcp.catalogWorkTestHooks.capacity = undefined;
      await closeAll(upstream, server);
    }
  });

  it("P0-2 独立 lucy_catalog 客户端断开：取消、不记成功，容量真实终结后释放，后续调用正常", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p02-disc"));
    try {
      const mcp = await import("../proxy/mcp-proxy");
      let abortSeen = false;
      mcp.catalogWorkTestHooks.beforeCatalog = async (signal) => {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => { abortSeen = true; resolve(); }, { once: true }));
      };
      const client = new AbortController();
      const pending = callCatalog(proxyPort, "p02-disc", client.signal).catch((err: unknown) => err);
      await pollUntil(() => mcp.catalogWorkActiveCount() === 1);
      client.abort();
      await pending;
      await pollUntil(() => abortSeen);
      await pollUntil(() => mcp.catalogWorkActiveCount() === 0);
      const audit = await waitForAuditRow("p02-disc");
      expect(audit.outcome).toBe("error");
      expect(audit.error_detail).toBe("client_disconnected");
      expect(Number(audit.response_bytes ?? 0)).toBe(0);
      mcp.catalogWorkTestHooks.beforeCatalog = undefined;
      expect(await (await callCatalog(proxyPort, "p02-after")).text()).toContain("superstore_orders");
    } finally {
      const mcp = await import("../proxy/mcp-proxy");
      mcp.catalogWorkTestHooks.beforeCatalog = undefined;
      await closeAll(upstream, server);
    }
  });

  it("构建期间被撤权：不发任何指引（沿用屏障的 403 authorization_revoked），后续合法握手不受影响", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-revoke"));
    try {
      const mcp = await import("../proxy/mcp-proxy");
      const barrier = await import("../proxy/authorization-barrier");
      mcp.instructionsDecisionTestHooks.beforeBuild = async () => {
        await barrier.narrowAuthorization({ kind: "subjects", agentIds: ["instructions_agent"], tokenHashes: [] });
      };
      const res = await postInitialize(proxyPort, "p175-revoke");
      const text = await res.text();
      expect(res.status).toBe(403);
      expect(text).toContain("authorization_revoked");
      expect(text).not.toContain("MCP Gateway Data QA Runtime Instructions");
      expect(text).not.toContain(SOURCE_LINE);
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);

      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      expect(await instructionsOf(await postInitialize(proxyPort, "p175-revoke-2"))).toContain(SOURCE_LINE);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("构建期间授权代次变化：完整指引不通过核验，改发基础指引（不含旧名单）", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-stale"));
    try {
      const mcp = await import("../proxy/mcp-proxy");
      const acl = await import("../proxy/acl");
      mcp.instructionsDecisionTestHooks.afterBuild = async () => {
        await writeFile(
          path.join(projectRoot, "webui", "config", "access.yaml"),
          ACCESS_YAML.replace("        - dataforai.superstore_orders\n", "        - dataforai.superstore_orders\n        - dataforai.superstore_returns\n"),
          "utf8"
        );
        await acl.commitEffectivePolicy();
      };
      const instructions = await instructionsOf(await postInitialize(proxyPort, "p175-stale"));
      expect(instructions).toContain("Tool Discovery");
      expect(instructions).not.toContain(SOURCE_LINE);
      expect((await waitForAuditRow("p175-stale")).error_detail).toBe("instructions_basic:stale_proof");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("Skill 对象撤权发生在构建后时丢弃旧指引，下一次握手仍返回合法目录", async () => {
    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    const access = `users:
  - id: instructions_agent
    enabled: true
    roles: [analyst]
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: test
        created: 2026-06-23
roles:
  analyst:
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      source_scope: catalog_bound
      tools: [lucy_catalog, lucy_query, lucy_skill_search]
`;
    await writeFile(accessPath, access);
    await writeFile(path.join(projectRoot, "ktx.yaml"), `connections:
  mysql-aliyun:
    driver: mysql
    database: dataforai
    enabled_tables: [dataforai.superstore_orders]
`);
    const skillsDir = path.join(projectRoot, "skills", "operations");
    await mkdir(skillsDir, { recursive: true });
    const file = path.join(skillsDir, "scoped.md");
    const skill = (role: string) => `---\nname: scoped\nstatus: published\nroles_allowed: [${role}]\n---\nprivate body\n`;
    await writeFile(file, skill("analyst"));
    const uri = "lucy-skill://operations/scoped";
    const { upstream, server, proxyPort } = await startProxy(okUpstream("p175-skill-proof"));
    const mcp = await import("../proxy/mcp-proxy");
    try {
      const warm = await instructionsOf(await postInitialize(proxyPort, "p175-skill-proof-warm"));
      expect(warm).toContain(uri);
      expect(warm).not.toContain("private body");
      mcp.instructionsDecisionTestHooks.afterBuild = async () => { await writeFile(file, skill("other")); };
      const during = await instructionsOf(await postInitialize(proxyPort, "p175-skill-proof-changed"));
      expect(during).toContain("Tool Discovery");
      expect(during).not.toContain(uri);
      expect((await waitForAuditRow("p175-skill-proof-changed")).error_detail).toBe("instructions_basic:stale_proof");
      mcp.instructionsDecisionTestHooks.afterBuild = undefined;
      const next = await instructionsOf(await postInitialize(proxyPort, "p175-skill-proof-next"));
      expect(next).toContain(SOURCE_LINE);
      expect(next).not.toContain(uri);
      await writeFile(file, skill("analyst"));
      expect(await instructionsOf(await postInitialize(proxyPort, "p175-skill-proof-restored"))).toContain(uri);
      await writeFile(accessPath, access.replace(", lucy_skill_search", ""));
      const acl = await import("../proxy/acl");
      await acl.commitEffectivePolicy();
      const narrowed = await instructionsOf(await postInitialize(proxyPort, "p175-skill-proof-role"));
      expect(narrowed).toContain(SOURCE_LINE);
      expect(narrowed).not.toContain(uri);
    } finally {
      mcp.instructionsDecisionTestHooks.afterBuild = undefined;
      await closeAll(upstream, server);
    }
  });

  it("本地协议回退（上游握手不可用）走同一决策：只发基础指引", async () => {
    const dead = createServer();
    await new Promise<void>((resolve) => dead.listen(0, "127.0.0.1", resolve));
    const deadPort = (dead.address() as AddressInfo).port;
    await new Promise<void>((resolve) => dead.close(() => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(deadPort);
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const res = await postInitialize(port, "p175-local");
      expect(res.status).toBe(200);
      const body = await res.json() as { result: { instructions: string; serverInfo: { version: string } } };
      expect(body.result.serverInfo.version).toBe("local-fallback");
      expect(body.result.instructions).toContain("Tool Discovery");
      expect(body.result.instructions).toContain("answerability dependency matrix");
      expect(body.result.instructions).not.toContain(SOURCE_LINE);
      expect(String((await waitForAuditRow("p175-local")).error_detail)).toContain("upstream_unavailable");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("基础指引无身份时保守：不点名 begin，保留 continue 逃生；md 事实源含工具发现方法", async () => {
    const mcp = await import("../proxy/mcp-proxy");
    const basic = mcp.buildBasicInstructions();
    expect(typeof basic).toBe("string"); // 预装载：同步取值，非 Promise
    expect(mcp.buildBasicInstructions()).toBe(basic); // 进程内同一份驻留文本
    expect(basic).not.toContain("lucy_begin_question");
    expect(basic).toContain("lucy_continue_question");
    expect(basic).toContain("## Tool Discovery");
    // REQ-0259 D3：进程内预装载的兜底指引同样含「失败反馈消费规则」。
    expect(basic).toContain("carries `feedback`");
    const { readFile } = await import("node:fs/promises");
    const md = await readFile(new URL("../../config/data-qa-instructions.md", import.meta.url), "utf8");
    expect(md).toContain("## 工具发现");
    expect(md).toContain("lucy_skill_search");
    expect(md).toContain("question_budget_exhausted");
    expect(md).toContain("tools/list");
  });

  // REQ-0259 D3／SC-09 —— 失败反馈消费规则：md 事实源与静态核心镜像写同一命题，
  // 动态指引与基础（兜底）指引共用同一份镜像；不得引入强制工具调用。
  it("REQ-0259 D3：md 事实源与静态核心镜像写同一命题（`feedback` 失败反馈消费规则）", async () => {
    const mcp = await import("../proxy/mcp-proxy");
    const core = mcp.staticCoreRuleLines({
      catalogTool: "`lucy_catalog`",
      questionReportingLines: [],
      budgetExhaustedLine: ""
    }).join("\n");
    const basic = mcp.buildBasicInstructions();
    const { readFile } = await import("node:fs/promises");
    const md = await readFile(new URL("../../config/data-qa-instructions.md", import.meta.url), "utf8");

    // 静态核心镜像（动态指引与基础指引共用同一份）。
    expect(core).toContain("carries `feedback`");
    expect(core).toContain("`userMessage` / `impact` / `userAction`");
    expect(core).toContain("never invent a failure cause");
    expect(core).toContain("stay authoritative");
    // 兜底（进程内预装载）路径同样下发。
    expect(basic).toContain("carries `feedback`");
    // md 事实源写同一命题。
    expect(md).toContain("带 `feedback`");
    expect(md).toContain("`userMessage`／`impact`／`userAction`");
    expect(md).toContain("不要自行猜测失败原因");
    expect(md).toContain("以后两者为准");
    // 不得引入强制工具调用。
    expect(core).not.toContain("must call `lucy_explain_query`");
    expect(md).not.toContain("必须调用 `lucy_explain_query`");
  });

  it("REQ-0147 D6／SC-06：staticCoreRuleLines 与 md 事实源写同一命题，删去取数前 entity_details 例外", async () => {
    const mcp = await import("../proxy/mcp-proxy");
    const core = mcp.staticCoreRuleLines({
      catalogTool: "`lucy_catalog`",
      questionReportingLines: [],
      budgetExhaustedLine: ""
    }).join("\n");
    const { readFile } = await import("node:fs/promises");
    const md = await readFile(new URL("../../config/data-qa-instructions.md", import.meta.url), "utf8");

    // 同一命题：事实查数的列、粒度、度量只从 lucy_read_source 来；四个全域元数据
    // 工具只有出现在本次 tools/list 中才可调用。
    expect(core).toContain("only from `lucy_read_source`");
    expect(core).toContain("only if they appear in this session's `tools/list`");
    for (const tool of ["entity_details", "sl_validate", "discover_data", "dictionary_search"]) {
      expect(core).toContain(`\`${tool}\``);
    }
    expect(md).toContain("只从 `lucy_read_source` 读取");
    expect(md).toContain("只有出现在本次 `tools/list` 中才可调用");
    for (const tool of ["entity_details", "sl_validate", "discover_data", "dictionary_search"]) {
      expect(md).toContain(`\`${tool}\``);
    }

    // 被删掉的例外：两份都不再保留「实体元数据可以在 lucy_query 之前调用 entity_details」。
    expect(core).not.toContain("unless the user asks for entity metadata");
    expect(md).not.toContain("用于实体画像");

    // lucy_explain_query 仍只做诊断。
    expect(core).toContain("permission/guardrail diagnostics");
    expect(md).toContain("需要解释权限/guardrail 时的诊断");
  });
});

describe("P1-77 候选 B：LUCY_CONTEXT_ADOPTION_INSTRUCTIONS 默认开启（Spec v1.2③）", () => {
  it("未设置时基础指引下发整段；显式 0 或 false 才关闭为候选 A", async () => {
    const mcp = await import("../proxy/mcp-proxy");
    const on = mcp.buildBasicInstructions();
    expect(on).toContain(mcp.CONTEXT_ADOPTION_RULE_LINES.join("\n"));
    expect(mcp.buildBasicInstructions()).toBe(on);

    process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS = "0";
    const off = mcp.buildBasicInstructions();
    expect(off).not.toContain("## Business Context Adoption");
    expect(off).not.toContain("[C1a]");
    expect(off).not.toBe(on);

    process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS = "false";
    expect(mcp.buildBasicInstructions()).toBe(off);

    process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS = "true";
    expect(mcp.buildBasicInstructions()).toBe(on);

    delete process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS;
    const { readFile } = await import("node:fs/promises");
    const md = await readFile(new URL("../../config/data-qa-instructions.md", import.meta.url), "utf8");
    expect(md).toContain("## 业务上下文默认采用");
    expect(mcp.applyContextAdoptionMarkdown(md)).toBe(md);

    process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS = "0";
    const fallbackOff = mcp.applyContextAdoptionMarkdown(md);
    expect(fallbackOff).not.toContain("## 业务上下文默认采用");
    expect(fallbackOff).not.toContain("[C1a]");
    expect(fallbackOff).toContain("## 数据回答质量规范");
    process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS = "1";
    expect(mcp.applyContextAdoptionMarkdown(md)).toBe(md);
  });
});

// ─── P1-77 B1：C1–C4／C6 同源注入（SC-08）──────────────────────────────────────
//
// 对每个指引分支（完整动态、全空目录回退、动态截止、容量满、构建失败、本地协议回退）
// 断言**实际 initialize 响应**含 C1–C4／C6，且握手内无 Wiki／Skill 正文读取。

const CONTEXT_MARKERS = ["[C1a]", "[C1b]", "[C1c]", "[C2]", "[C3]", "[C4]", "[C6]"] as const;

/** 代码侧（完整＋基础指引）的英文关键片段。 */
const CONTEXT_PHRASES_EN = [
  "## Business Context Adoption",
  "Governed definition first",
  "never take the first hit",
  "No Wiki channel or no hit",
  "perform zero writes",
  "not found / not permitted / read failed / definition conflict",
  "Shortest path",
  "at most one lookup and one body read"
];

/** md 事实源（全空目录回退直接发 md）的中文关键片段。 */
const CONTEXT_PHRASES_ZH = [
  "## 业务上下文默认采用",
  "已治理口径优先",
  "不得直接取首个命中",
  "无通道不降级",
  "全程零写操作",
  "未命中／无权限／读取失败／口径冲突",
  "主路径保护",
  "最多一次查找、一次正文读取"
];

const skillBodyReads = { byUri: 0, byName: 0, listed: 0 };

async function installRealInstructionsMd(): Promise<void> {
  const { readFile } = await import("node:fs/promises");
  const md = await readFile(new URL("../../config/data-qa-instructions.md", import.meta.url), "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "data-qa-instructions.md"), md, "utf8");
}

/** 与 startProxy 相同，但记录上游收到的 JSON-RPC 方法，并对 Skill 正文读取计数。 */
async function startB1Proxy(): Promise<{
  upstream: Server;
  server: Server;
  proxyPort: number;
  upstreamMethods: string[];
}> {
  skillBodyReads.byUri = 0;
  skillBodyReads.byName = 0;
  skillBodyReads.listed = 0;
  vi.doMock("../skills/loader.js", async () => {
    const actual = await vi.importActual<typeof import("../skills/loader.js")>("../skills/loader.js");
    return {
      ...actual,
      getSkillByUri: (...args: Parameters<typeof actual.getSkillByUri>) => { skillBodyReads.byUri += 1; return actual.getSkillByUri(...args); },
      getSkillByName: (...args: Parameters<typeof actual.getSkillByName>) => { skillBodyReads.byName += 1; return actual.getSkillByName(...args); }
    };
  });
  vi.doMock("../skills/discovery.js", async () => {
    const actual = await vi.importActual<typeof import("../skills/discovery.js")>("../skills/discovery.js");
    return {
      ...actual,
      readSkillDiscovery: (...args: Parameters<typeof actual.readSkillDiscovery>) => {
        skillBodyReads.listed += 1;
        return actual.readSkillDiscovery(...args);
      }
    };
  });
  const upstreamMethods: string[] = [];
  const started = await startProxy(async (req, res) => {
    const body = await readRequestBody(req);
    try { upstreamMethods.push(String((JSON.parse(body) as { method?: string }).method)); } catch { upstreamMethods.push("(unparsed)"); }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id: "b1",
      result: { protocolVersion: "2024-11-05", serverInfo: { name: "ktx", version: "0.12.0" }, capabilities: { tools: {} } }
    }));
  });
  return { ...started, upstreamMethods };
}

async function expectContextAdoptionEn(text: string, contextRules: readonly string[], visibleTools?: ReadonlySet<string>): Promise<void> {
  for (const marker of CONTEXT_MARKERS) expect(text).toContain(marker);
  for (const phrase of CONTEXT_PHRASES_EN) expect(text).toContain(phrase);
  // 同源：整段规则原样出现（不是各自改写）。会话可见集传入时，按 canonical profile 映射并改写未列出的工具名。
  let expected = contextRules.join("\n");
  if (visibleTools) {
    const mcp = await import("../proxy/mcp-proxy");
    expected = mcp.filterInstructionToolReferences(expected, visibleTools);
  }
  expect(text).toContain(expected);
}

function expectContextAdoptionZh(text: string): void {
  for (const marker of CONTEXT_MARKERS) expect(text).toContain(marker);
  for (const phrase of CONTEXT_PHRASES_ZH) expect(text).toContain(phrase);
}

/** 握手内不得有 Wiki／Skill 检索或正文读取：上游只见 initialize；审计只有 initialize；Skill 正文读取为 0。 */
async function expectNoHandshakeContextReads(
  requestId: string,
  upstreamMethods: readonly string[]
): Promise<void> {
  expect(upstreamMethods.every((method) => method === "initialize")).toBe(true);
  expect(skillBodyReads.byUri + skillBodyReads.byName).toBe(0);
  const row = await waitForAuditRow(requestId);
  expect(row.tool).toBe("initialize");
  const db = new Database(auditDbPath, { readonly: true });
  try {
    const wikiOrSkill = db.prepare(
      "SELECT COUNT(*) AS n FROM access_log WHERE tool LIKE 'wiki_%' OR tool LIKE 'lucy_skill_%'"
    ).get() as { n: number };
    expect(wikiOrSkill.n).toBe(0);
  } finally {
    db.close();
  }
}

/** 脱敏快照：只落指引文本，不含令牌。设置 LUCY_B1_SNAPSHOT_DIR 时写出。 */
async function saveB1Snapshot(name: string, text: string): Promise<void> {
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain(INTERNAL_TOKEN);
  const dir = process.env.LUCY_B1_SNAPSHOT_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${name}.txt`), `${text}\n`, "utf8");
}

describe("P1-77 B1 / SC-08：C1–C4／C6 同源注入到各指引分支", () => {
  beforeEach(async () => {
    process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS = "1";
    await installRealInstructionsMd();
  });
  afterEach(() => {
    vi.doUnmock("../skills/loader.js");
    vi.doUnmock("../skills/discovery.js");
  });

  it("完整动态指引：含 C1–C4／C6、保留角色化名单与问询上报/预算逃生，无握手检索", async () => {
    const { upstream, server, proxyPort, upstreamMethods } = await startB1Proxy();
    try {
      const mcp = await import("../proxy/mcp-proxy");
      const text = await instructionsOf(await postInitialize(proxyPort, "b1-full"));
      expect(text).toContain("## Visible Scope");
      expect(text).toContain(SOURCE_LINE);
      await expectContextAdoptionEn(text, mcp.CONTEXT_ADOPTION_RULE_LINES, await listedToolNames(proxyPort));
      // 保留既有：预算逃生、ASK_FIRST、可核对块。
      expect(text).toContain("question_budget_exhausted");
      expect(text).toContain("source_ambiguity_gate");
      expect(text).toContain("answer_verifiability");
      // REQ-0259 D3：动态指引同样下发「失败反馈消费规则」（静态核心镜像）。
      expect(text).toContain("carries `feedback`");
      expect(text).toContain("never invent a failure cause");
      expect(skillBodyReads.listed).toBeGreaterThan(0); // 既有角色化 Skill 名单只列目录
      await expectNoHandshakeContextReads("b1-full", upstreamMethods);
      await saveB1Snapshot("full-dynamic", text);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("全空目录回退：发 md 事实源，含 C1–C4／C6，无握手检索", async () => {
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      ACCESS_YAML.replace("dataforai.superstore_orders", "dataforai.no_such_table"),
      "utf8"
    );
    const { upstream, server, proxyPort, upstreamMethods } = await startB1Proxy();
    try {
      const text = await instructionsOf(await postInitialize(proxyPort, "b1-empty"));
      expect(text).toContain("服务端数据问答基础指导");
      expect(instructionSelfReference(text)).toBe(false);
      // REQ-0259 D3：md 事实源回退路径同样下发「失败反馈消费规则」。
      expect(text).toContain("带 `feedback`");
      expect(text).not.toContain("## Visible Scope");
      expect(text).not.toContain(SOURCE_LINE);
      expectContextAdoptionZh(text);
      await expectNoHandshakeContextReads("b1-empty", upstreamMethods);
      await saveB1Snapshot("basic-empty-catalog-md-fallback", text);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("动态截止：基础指引含 C1–C4／C6，且与完整指引同源", async () => {
    const { upstream, server, proxyPort, upstreamMethods } = await startB1Proxy();
    const mcp = await import("../proxy/mcp-proxy");
    try {
      mcp.instructionsDecisionTestHooks.deadlineMs = 200;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      mcp.instructionsDecisionTestHooks.beforeBuild = () => gate;
      const text = await instructionsOf(await postInitialize(proxyPort, "b1-deadline"));
      expect(text).toBe(await filteredBasicInstructions(proxyPort));
      expect(text).toContain("## Tool Discovery");
      expect(text).not.toContain(SOURCE_LINE);
      expect(text).not.toContain("## Governed Domain Skills");
      await expectContextAdoptionEn(text, mcp.CONTEXT_ADOPTION_RULE_LINES, await listedToolNames(proxyPort));
      expect((await waitForAuditRow("b1-deadline")).error_detail).toBe("instructions_basic:deadline");
      release();
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);
      await expectNoHandshakeContextReads("b1-deadline", upstreamMethods);
      await saveB1Snapshot("basic-deadline", text);
    } finally {
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      mcp.instructionsDecisionTestHooks.deadlineMs = undefined;
      await closeAll(upstream, server);
    }
  });

  it("容量满：基础指引含 C1–C4／C6；合法主路径（lucy_catalog）仍成交，隐藏工具不泄露", async () => {
    const { upstream, server, proxyPort, upstreamMethods } = await startB1Proxy();
    const mcp = await import("../proxy/mcp-proxy");
    try {
      mcp.instructionsDecisionTestHooks.capacity = 0;
      const text = await instructionsOf(await postInitialize(proxyPort, "b1-cap"));
      expect(text).toBe(await filteredBasicInstructions(proxyPort));
      expect(text).not.toContain(SOURCE_LINE);
      await expectContextAdoptionEn(text, mcp.CONTEXT_ADOPTION_RULE_LINES, await listedToolNames(proxyPort));
      expect((await waitForAuditRow("b1-cap")).error_detail).toBe("instructions_basic:capacity_full");
      // 访问策略未授权 wiki／Skill 工具：基础指引只讲方法，不带任何角色化名单。
      expect(text).not.toContain("Governed Domain Skills");
      expect(text).not.toContain("lucy-skill://");

      // 合法用户的既有主路径继续可用（C4）：降级握手之后 lucy_catalog 照常返回。
      const catalogRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "mcp-session-id": "b1-cap-session" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "b1-cap-catalog", method: "tools/call", params: { name: "lucy_catalog", arguments: {} } })
      });
      expect(catalogRes.status).toBe(200);
      expect(await catalogRes.text()).toContain("superstore_orders");

      await saveB1Snapshot("basic-capacity-full", text);
      // 握手本身：上游只见 initialize（catalog 调用是后续独立请求，不计入握手）。
      expect(upstreamMethods[0]).toBe("initialize");
      expect(skillBodyReads.byUri + skillBodyReads.byName).toBe(0);
    } finally {
      mcp.instructionsDecisionTestHooks.capacity = undefined;
      await closeAll(upstream, server);
    }
  });

  it("构建失败：基础指引含 C1–C4／C6，无握手检索", async () => {
    const { upstream, server, proxyPort, upstreamMethods } = await startB1Proxy();
    const mcp = await import("../proxy/mcp-proxy");
    try {
      mcp.instructionsDecisionTestHooks.beforeBuild = async () => { throw new Error("b1-build-failure"); };
      const text = await instructionsOf(await postInitialize(proxyPort, "b1-fail"));
      expect(text).toBe(await filteredBasicInstructions(proxyPort));
      expect(text).not.toContain(SOURCE_LINE);
      await expectContextAdoptionEn(text, mcp.CONTEXT_ADOPTION_RULE_LINES, await listedToolNames(proxyPort));
      expect((await waitForAuditRow("b1-fail")).error_detail).toBe("instructions_basic:build_failed");
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);
      await expectNoHandshakeContextReads("b1-fail", upstreamMethods);
      await saveB1Snapshot("basic-build-failed", text);
    } finally {
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      await closeAll(upstream, server);
    }
  });

  it("本地协议回退（上游握手不可用）：基础指引含 C1–C4／C6，无握手检索", async () => {
    skillBodyReads.byUri = 0;
    skillBodyReads.byName = 0;
    vi.doMock("../skills/loader.js", async () => {
      const actual = await vi.importActual<typeof import("../skills/loader.js")>("../skills/loader.js");
      return {
        ...actual,
        getSkillByUri: (...args: Parameters<typeof actual.getSkillByUri>) => { skillBodyReads.byUri += 1; return actual.getSkillByUri(...args); },
        getSkillByName: (...args: Parameters<typeof actual.getSkillByName>) => { skillBodyReads.byName += 1; return actual.getSkillByName(...args); }
      };
    });
    const dead = createServer();
    await new Promise<void>((resolve) => dead.listen(0, "127.0.0.1", resolve));
    const deadPort = (dead.address() as AddressInfo).port;
    await new Promise<void>((resolve) => dead.close(() => resolve()));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(deadPort);
    const mcp = await import("../proxy/mcp-proxy");
    const { server, host } = mcp.buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const res = await postInitialize(port, "b1-local");
      expect(res.status).toBe(200);
      const body = await res.json() as { result: { instructions: string; serverInfo: { version: string } } };
      expect(body.result.serverInfo.version).toBe("local-fallback");
      const text = body.result.instructions;
      expect(text).toBe(await filteredBasicInstructions(port));
      expect(text).not.toContain(SOURCE_LINE);
      await expectContextAdoptionEn(text, mcp.CONTEXT_ADOPTION_RULE_LINES, await listedToolNames(port));
      expect(String((await waitForAuditRow("b1-local")).error_detail)).toContain("upstream_unavailable");
      await expectNoHandshakeContextReads("b1-local", ["initialize"]);
      await saveB1Snapshot("basic-local-protocol-fallback", text);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("md 事实源与代码镜像使用同一组 C 标记；规则文本不含握手内读取指令", async () => {
    const mcp = await import("../proxy/mcp-proxy");
    const { readFile } = await import("node:fs/promises");
    const md = await readFile(new URL("../../config/data-qa-instructions.md", import.meta.url), "utf8");
    const code = mcp.CONTEXT_ADOPTION_RULE_LINES.join("\n");
    for (const marker of CONTEXT_MARKERS) {
      expect(md).toContain(marker);
      expect(code).toContain(marker);
    }
    // C5：不得出现把 Wiki／Skill 读取绑进握手的措辞。
    expect(code).not.toMatch(/at initialize|during initialize|during the handshake/i);
  });

  it("SC-03: basic, integration-style and role-failure fallbacks have no Lucy self-reference", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("sc03-integration"));
    const mcp = await import("../proxy/mcp-proxy");
    expect(instructionSelfReference(mcp.buildBasicInstructions())).toBe(false);
    expect(mcp.buildBasicInstructions()).toContain("MCP Gateway Data QA Runtime Instructions");
    expect(instructionSelfReference("MCP gateway is available, but role-aware instructions could not be loaded.")).toBe(false);
    const md = await readFile(new URL("../../config/data-qa-instructions.md", import.meta.url), "utf8");
    expect(instructionSelfReference(md)).toBe(false);

    try {
      const text = await instructionsOf(await postInitialize(proxyPort, "sc03-integration", undefined, TOKEN_INTEGRATION));
      expect(text).toBe(await filteredBasicInstructions(proxyPort, TOKEN_INTEGRATION));
      expect(instructionSelfReference(text)).toBe(false);
      expect((await waitForAuditRow("sc03-integration")).outcome).toBe("ok");
      const visible = await listedToolNames(proxyPort, TOKEN_INTEGRATION);
      const named = text.match(/\b(?:lucy_[a-z0-9_]+|metric_search|metric_get|wiki_search|wiki_read|connection_list|kx_catalog|sl_read_source|sl_query)\b/g) ?? [];
      expect(named.filter((name) => !visible.has(name))).toEqual([]);
    } finally {
      await closeAll(upstream, server);
    }
  });
});

it("does not advertise query-only sources from a separate role at initialize", async () => {
  await writeFile(path.join(projectRoot, "ktx.yaml"),
    "connections:\n  mysql-aliyun:\n    type: mysql\n    enabled_tables: [dataforai.superstore_orders, dataforai.direct_only]\n");
  const acl = `roles:
  discovery:
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
          row_access: all
      tools: [lucy_catalog, lucy_read_source]
  direct:
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [direct_only]
          row_access: all
      tools: [lucy_query]
users:
  - id: instructions_agent
    name: Instructions Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: instructions-token
        created: 2026-06-23
    roles: [discovery, direct]
defaults:
  deny_tools: []
`;
  await writeFile(path.join(projectRoot, "webui/config/access.yaml"), acl);
  await writeFile(path.join(projectRoot, "semantic-layer/mysql-aliyun/_schema/dataforai.yaml"),
    SCHEMA_YAML + "  direct_only:\n    table: dataforai.direct_only\n");
  const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
    await readRequestBody(req);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc:"2.0", id:"split-init", result:{ instructions:"" } }));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method:"POST", headers:{ "content-type":"application/json", authorization:`Bearer ${TOKEN}` },
      body:initializeRequest("split-init")
    });
    const payload = await res.json() as {result:{instructions:string}};
    expect(payload.result.instructions).toContain("superstore_orders");
    expect(payload.result.instructions).not.toContain("direct_only");
    for (const [name, args] of [
      ["lucy_catalog", {}],
      ["data_catalog_list", {}],
      ["data_catalog_list", { query: "direct_only" }]
    ] as const) {
      const result = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: "split-list", method: "tools/call", params: { name, arguments: args } })
      });
      const reply = await result.json() as { result: { isError?: boolean; content: Array<{ text: string }> } };
      expect(reply.result.isError).not.toBe(true);
      const data = JSON.parse(reply.result.content[0].text);
      expect(JSON.stringify(data)).not.toContain("direct_only");
      expect(data.sources).toMatchObject("query" in args ? [] : [{ sourceName: "superstore_orders" }]);
    }
    for (const [name, args, invalid] of [
      ["data_catalog_list", { query: "private-catalog-term" }, false],
      ["lucy_catalog", { cursor: "private-catalog-position" }, true],
      ["data_catalog_list", { keyword: "private-catalog-key" }, true]
    ] as const) {
      const id = "catalog-privacy-" + Object.keys(args)[0];
      const response = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
      });
      const body = await response.json() as { result: { isError?: boolean } };
      expect(Boolean(body.result.isError)).toBe(invalid);
      const row = await waitForAuditRow(id);
      expect(row.query_preview).toBeNull();
      expect(row.args_exec).toBeNull();
      expect(JSON.stringify(row)).not.toContain("private-catalog-");
    }
  } finally { await closeAll(upstream, server); }
});
