/**
 * P1-60 / REQ-030-081 + REQ-0218 D2 — inactive 下 begin 的列出／仅登记与无预算副作用。
 * Wave A TDD：**先红**（实现前），Wave C 实现后转绿。
 *
 * 覆盖（REQ-0218 Plan 步骤 2；SC-01/02/04/09）：
 *   SC-01  inactive 且「可登记」时 tools/list 列出 lucy_begin_question；
 *          initialize 指导仍不推荐 begin（instructions 归 Plan 步骤 7）。
 *   SC-02  inactive 合法 call → isError=false，仅登记；无 beginQuestion／预算／
 *          BindingSession／registry 副作用。
 *   D4     inactive 下不推进预算；lucy_continue_question 仍可见（预算开启时）。
 *   SC-09  仅登记 call 后，后续合规 query 正常到达上游。
 *
 * 实现依赖：Wave C（T3 mcp-proxy 隐藏逻辑）。
 * 禁止：用 LUCY_ENABLE_QUESTION_TOOL=false（联合隐藏 begin＋continue）实现 D1。
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ─── Mock 注册（需要 vi.hoisted，与 caliber-binding-proxy.test.ts 保持一致）────

const testState = vi.hoisted(() => ({
  writeLogMock: vi.fn(() => Promise.resolve()),
  writeAccessLogSourcesMock: vi.fn(() => Promise.resolve()),
  writeConversationTurnMock: vi.fn(() => Promise.resolve()),
  isTokenRevokedMock: vi.fn(() => false)
}));

vi.mock("../proxy/audit.js", async () => {
  const actual = await vi.importActual<typeof import("../proxy/audit.js")>("../proxy/audit.js");
  return {
    ...actual,
    isTokenRevoked: testState.isTokenRevokedMock,
    writeLog: testState.writeLogMock,
    writeAccessLogSources: testState.writeAccessLogSourcesMock,
    writeConversationTurn: testState.writeConversationTurnMock,
    purgeExpiredConversationTurns: vi.fn(() => Promise.resolve()),
    bindPriorSessionCalls: vi.fn(() => Promise.resolve())
  };
});

// ─── 常量 ────────────────────────────────────────────────────────────────────

const TOKEN = "begin-hide-inactive-token";
const TOKEN_NO_BEGIN_GRANT = "begin-hide-no-begin-grant-token";
const CONNECTION = "mysql-aliyun";
const SESSION_ID = "begin-hide-session-1";
const USER_ID = "begin_hide_agent";
const USER_NO_BEGIN_GRANT = "begin_hide_no_begin_grant_agent";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

/** Access YAML：给 begin＋continue＋query＋explain 全部授权，以便测「有权限但无活跃绑定」。 */
const ACCESS_YAML = `users:
  - id: ${USER_ID}
    name: Begin Hide Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: begin-hide-test
        created: 2026-11-20
    allow:
      tables:
        - ${CONNECTION}.superstore_orders
      tools:
        - lucy_query
        - lucy_explain_query
        - lucy_begin_question
        - lucy_continue_question
        - lucy_read_source
        - lucy_catalog
  - id: ${USER_NO_BEGIN_GRANT}
    name: Begin Hide No Grant Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN_NO_BEGIN_GRANT)}"
        label: begin-hide-no-grant-test
        created: 2026-12-09
    allow:
      tables:
        - ${CONNECTION}.superstore_orders
      tools:
        - lucy_query
        - lucy_read_source
        - lucy_catalog
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: ${CONNECTION}.superstore_orders
`;

const GLOBAL_DENY_ACCESS_YAML = ACCESS_YAML.replace(
  "defaults:\n  deny_tools: []",
  "defaults:\n  deny_tools:\n    - lucy_begin_question"
);

// ─── 临时目录与环境 ───────────────────────────────────────────────────────────

let projectRoot: string;
let upstream: Server;
let upstreamHits = 0;

let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousUpstreamPort: string | undefined;
let previousBudget: string | undefined;
let previousEnableQuestionTool: string | undefined;
let previousAuditDb: string | undefined;
let auditDbPath: string;

/**
 * 智能上游：区分 initialize / tools/list / tools/call，
 * 以便 proxy 的 filterAndAddAllowedTools 能正确处理 tools/list。
 */
function createSmartUpstream(): Server {
  return createServer((req: IncomingMessage, res) => {
    upstreamHits += 1;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      } catch {
        // ignore parse error
      }
      const id = parsed.id ?? 1;
      const method = typeof parsed.method === "string" ? parsed.method : "";
      let responseBody: unknown;
      if (method === "initialize") {
        responseBody = {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            serverInfo: { name: "ktx-stub", version: "0.0.1" },
            capabilities: { tools: {} },
            instructions: ""
          }
        };
      } else if (method === "tools/list") {
        responseBody = {
          jsonrpc: "2.0",
          id,
          result: { tools: [] }
        };
      } else {
        // 通用工具调用响应（lucy_query 等）
        responseBody = {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ rows: [], totalRows: 0 }) }]
          }
        };
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(responseBody));
    });
  });
}

async function writeContent(relPath: string, content: string): Promise<void> {
  const abs = path.join(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

beforeEach(async () => {
  upstreamHits = 0;
  upstream = createSmartUpstream();
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));

  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-begin-hide-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeContent(`semantic-layer/${CONNECTION}/_schema/${CONNECTION}.yaml`, SCHEMA_YAML);
  // caliber-bindings/ 目录存在但为空 → 可信 inactive（I0：fileCount=0，无提交凭据）
  await mkdir(path.join(projectRoot, "caliber-bindings"), { recursive: true });

  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  previousBudget = process.env.LUCY_QUESTION_BUDGET;
  // 预算开启：确保 continue 有机会出现在 list；测 D4 要求其可见。
  process.env.LUCY_QUESTION_BUDGET = "on";
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  process.env.LUCY_AUDIT_DB = auditDbPath;
  previousEnableQuestionTool = process.env.LUCY_ENABLE_QUESTION_TOOL;
  // 注意：禁止用 LUCY_ENABLE_QUESTION_TOOL=false 实现隐藏（Spec OQ-4 / Plan T3 约束）。
  // 这里明确 unset，不设该开关，让实现通过参与态分类控制。
  delete process.env.LUCY_ENABLE_QUESTION_TOOL;

  testState.writeLogMock.mockClear();
  testState.writeAccessLogSourcesMock.mockClear();
  testState.writeConversationTurnMock.mockReset();
  testState.writeConversationTurnMock.mockImplementation(() => Promise.resolve());
  testState.isTokenRevokedMock.mockReset();
  testState.isTokenRevokedMock.mockReturnValue(false);
});

afterEach(async () => {
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
  try {
    const audit = await import("../proxy/audit");
    audit.closeAuditDb();
  } catch {
    // ignore close failures in teardown
  }
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousUpstreamPort === undefined) delete process.env.LUCY_PROXY_UPSTREAM_PORT;
  else process.env.LUCY_PROXY_UPSTREAM_PORT = previousUpstreamPort;
  if (previousBudget === undefined) delete process.env.LUCY_QUESTION_BUDGET;
  else process.env.LUCY_QUESTION_BUDGET = previousBudget;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousEnableQuestionTool === undefined) delete process.env.LUCY_ENABLE_QUESTION_TOOL;
  else process.env.LUCY_ENABLE_QUESTION_TOOL = previousEnableQuestionTool;
  await rm(projectRoot, { recursive: true, force: true });
});

// ─── 模块加载（每次重置，确保 registry / session / proxy 用同一份实例）──────────

async function loadModules() {
  vi.resetModules();
  const registry = await import("../proxy/caliber-binding-registry");
  const session = await import("../proxy/caliber-binding-session");
  const acl = await import("../proxy/acl");
  const proxy = await import("../proxy/mcp-proxy");
  registry.resetCaliberBindingRegistryForTests();
  acl.resetEffectivePolicyForTests();
  session.setCaliberBindingStateDir(path.join(projectRoot, ".ktx-ui", "caliber-binding"));
  return { registry, session, acl, proxy };
}

/**
 * 以 inactive 状态启动 proxy（不调用 publishBindings）。
 * 注册表保持 null/generation=0，满足 L0 inactive 条件。
 */
async function withProxyInactive(
  run: (port: number, mods: Awaited<ReturnType<typeof loadModules>>) => Promise<void>
): Promise<void> {
  const mods = await loadModules();
  // 不 publishBindings → state.current=null，无提交凭据 → 可信 inactive。
  const { server, host } = mods.proxy.buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
  const port = (server.address() as AddressInfo).port;
  try {
    await run(port, mods);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

// ─── 通用请求辅助 ─────────────────────────────────────────────────────────────

function proxyHeaders(
  token = TOKEN,
  extraHeaders: Record<string, string> = {}
): Record<string, string> {
  return {
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
    "x-lucy-session-id": SESSION_ID,
    "x-mcp-tool-profile": "legacy",
    ...extraHeaders
  };
}

async function listTools(
  port: number,
  token = TOKEN,
  extraHeaders: Record<string, string> = {}
): Promise<string[]> {
  const tools = await listToolObjects(port, token, extraHeaders);
  return tools
    .map((tool) => (typeof tool.name === "string" ? tool.name : ""))
    .filter(Boolean);
}

async function listToolObjects(
  port: number,
  token = TOKEN,
  extraHeaders: Record<string, string> = {}
): Promise<Array<Record<string, unknown>>> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: proxyHeaders(token, extraHeaders),
    body: JSON.stringify({ jsonrpc: "2.0", id: "list-1", method: "tools/list", params: {} })
  });
  const body = (await res.json()) as { result?: { tools?: Array<Record<string, unknown>> } };
  return body.result?.tools ?? [];
}

async function getInitializeInstructions(port: number): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "x-mcp-tool-profile": "legacy" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "init-1",
      method: "initialize",
      params: { clientInfo: { name: "test-client", version: "1.0" } }
    })
  });
  const body = (await res.json()) as { result?: { instructions?: string } };
  return body.result?.instructions ?? "";
}

async function callBegin(
  port: number,
  intentSummary = "查一下数据",
  extra: Record<string, unknown> = {},
  token = TOKEN,
  extraHeaders: Record<string, string> = {}
): Promise<{
  status: number;
  isError: boolean;
  text: string;
  data: Record<string, unknown> | undefined;
}> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: proxyHeaders(token, extraHeaders),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "begin-1",
      method: "tools/call",
      params: { name: "lucy_begin_question", arguments: { intentSummary, ...extra } }
    })
  });
  const body = (await res.json()) as {
    result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: unknown };
  };
  return {
    status: res.status,
    isError: body.result?.isError === true,
    text: body.result?.content?.[0]?.text ?? "",
    data: body.result?.data as Record<string, unknown> | undefined
  };
}

async function callQuery(
  port: number,
  args: Record<string, unknown> = { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] }
): Promise<{ status: number; isError: boolean; upstreamHitsBefore: number; upstreamHitsAfter: number }> {
  const before = upstreamHits;
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: proxyHeaders(),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "query-1",
      method: "tools/call",
      params: { name: "lucy_query", arguments: args }
    })
  });
  const body = (await res.json()) as { result?: { isError?: boolean } };
  return {
    status: res.status,
    isError: body.result?.isError === true,
    upstreamHitsBefore: before,
    upstreamHitsAfter: upstreamHits
  };
}

async function callQueryRaw(
  port: number,
  args: Record<string, unknown> = { connectionId: CONNECTION, measures: [`${CONNECTION}.superstore_orders.count`] }
): Promise<{ status: number; isError: boolean; text: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: proxyHeaders(),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "query-raw-1",
      method: "tools/call",
      params: { name: "lucy_query", arguments: args }
    })
  });
  const body = (await res.json()) as {
    result?: { isError?: boolean; content?: Array<{ text?: string }> };
  };
  return {
    status: res.status,
    isError: body.result?.isError === true,
    text: body.result?.content?.[0]?.text ?? ""
  };
}

function pickBudgetState(state: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!state) return null;
  return {
    round: state.round,
    windowId: state.windowId,
    turnId: state.turnId,
    calls: state.calls,
    busyMs: state.busyMs,
    metaCalls: state.metaCalls,
    continuations: state.continuations,
    inflight: state.inflight,
    currentConcurrency: state.currentConcurrency,
    peakConcurrency: state.peakConcurrency,
    pendingToken: state.pendingToken,
    presentedToken: state.presentedToken,
    continuationPolicy: state.continuationPolicy,
    generation: state.generation
  };
}

// ─── SC-01 (D1) — tools/list 无 begin，initialize 指导无 begin 推荐 ───────────

describe("SC-01 (D2) — inactive 且可登记时 tools/list 列出 begin，initialize 仍不推荐", () => {
  /**
   * REQ-0218 D2：可信 inactive 且作用域续查策略不是 active、ACL 仅为角色授予拒绝
   * 或允许 → tools/list 列出 begin。
   */
  it("tools/list 含 lucy_begin_question（D2）", async () => {
    await withProxyInactive(async (port) => {
      const tools = await listTools(port);
      expect(tools, "inactive 且可登记时 tools/list 应含 lucy_begin_question").toContain(
        "lucy_begin_question"
      );
    });
  });

  /**
   * RED 预期：当前 initialize 指导在 lucy_begin_question 有 ACL 授权时含 begin 推荐语。
   * GREEN 预期：inactive 状态下指导不含「每题 begin」推荐（参数路径引导归 Plan 步骤 7）。
   * Spec D1：「initialize 与角色指导均不含 begin」。
   */
  it("initialize 指导不含「Recommended ... lucy_begin_question」（D1）", async () => {
    await withProxyInactive(async (port) => {
      const instructions = await getInitializeInstructions(port);
      // 指导必须有基础 QA 内容（代理正常工作）。
      expect(instructions).toContain("MCP Gateway Data QA Runtime Instructions");
      // inactive 下不得出现 begin 推荐语（Spec §4 伪代码）。
      expect(
        instructions,
        "inactive 下 initialize 指导不应推荐 begin"
      ).not.toContain("lucy_begin_question");
    });
  });
});

// ─── SC-02 (D2) — inactive 合法强制 call 返回 begin_not_available ─────────────

describe("SC-02 (D1/D2) — inactive 合法 call 走仅登记分支", () => {
  /**
   * REQ-0218 D1：仅登记分支不调用 beginQuestion／不开预算窗口；返回 correlationKey。
   */
  it("强制 call begin → isError=false，返回 lucy_rec_ 关联键（D1/D2）", async () => {
    await withProxyInactive(async (port) => {
      const qe = await import("../proxy/question-experience");
      const beginSpy = vi.spyOn(qe.questionBudget, "beginQuestion");
      try {
        const identityKey = `${USER_ID}|${tokenHash(TOKEN).slice(0, 19)}`;
        const scopeKey = qe.budgetScopeKey(identityKey, SESSION_ID);
        expect(await listTools(port)).toContain("lucy_begin_question");
        const before = pickBudgetState(qe.questionBudget.snapshotScope(scopeKey));

        const result = await callBegin(port);
        expect(result.status).toBe(200);
        expect(result.isError, "仅登记成功时 isError 须为 false").toBe(false);
        const parsed = JSON.parse(result.text) as { ok?: boolean; correlationKey?: string; capturePath?: string };
        expect(parsed.ok).toBe(true);
        expect(parsed.capturePath).toBe("begin");
        expect(parsed.correlationKey).toMatch(/^lucy_rec_/);
        expect(beginSpy).not.toHaveBeenCalled();

        const after = pickBudgetState(qe.questionBudget.snapshotScope(scopeKey));
        // T02b P2：只读「可登记」判定不得把预算探测改写成预算事实。
        // 调用前的列表探测可以保持空；调用路径允许 preload 建立零状态，
        // 但不得出现轮次／计数／耗时／策略变化。
        expect(after).toMatchObject({
          round: 0,
          windowId: 0,
          calls: 0,
          busyMs: 0,
          continuations: 0,
          continuationPolicy: "inactive",
          generation: 0
        });
        expect(before).toBeNull();
      } finally {
        beginSpy.mockRestore();
      }
    });
  });

  /**
   * Spec D2 文案要求：说明当前未启用问询上报，可直接按现有权限查询。
   * 不得回传凭据、服务器路径或不可见绑定对象。
   */
  it("D2 响应文案说明直接查询（不得回传凭据/路径/绑定对象）", async () => {
    await withProxyInactive(async (port) => {
      const result = await callBegin(port);
      expect(result.text).not.toHaveLength(0);
      // 不泄露凭据或服务器路径。
      expect(result.text).not.toMatch(/password|secret|token|\/app\/|\.sqlite/i);
      // 不回传 bindingId 等内部绑定对象。
      expect(result.text).not.toContain("bindingId");
    });
  });

  /**
   * REQ-0218 D1：仅登记分支不写 active begin 的执行 turn（writeConversationTurn）。
   * 仅登记行走独立的显式 INSERT。
   * Spec D2：「在生成 ID、业务参数、存储、注册表副作用之前」结束。
   */
  it("仅登记分支不调用 writeConversationTurn（D1）", async () => {
    await withProxyInactive(async (port) => {
      testState.writeConversationTurnMock.mockClear();
      await callBegin(port);
      expect(
        testState.writeConversationTurnMock.mock.calls.length,
        "D2 返回前不得写入 conversation turn"
      ).toBe(0);
    });
  });

  /**
   * REQ-0218 D1：仅登记不写口径绑定／BindingSession，保持 never_begun。
   *
   * scope key 计算与 proxy 内部逻辑一致：
   *   tokenHashPrefix = fullHash.slice(0, 19)
   *   identityKey = "${userId}|${tokenHashPrefix}"
   *   scopeKey = bindingScopeKey(identityKey, sessionId)
   */
  it("仅登记不创建 BindingSession（须保持 never_begun，D1）", async () => {
    await withProxyInactive(async (port, mods) => {
      const fullHash = tokenHash(TOKEN); // "sha256:hexhash"
      const prefix = fullHash.slice(0, 19);
      const identityKey = `${USER_ID}|${prefix}`;
      const scopeKey = mods.session.bindingScopeKey(identityKey, SESSION_ID);

      await callBegin(port);

      const sessionState = await mods.session.readBindingSession(scopeKey);
      expect(
        sessionState.state,
        "D2 后 BindingSession 须保持 never_begun（不得写入 begun_no_hit）"
      ).toBe("never_begun");
    });
  });
});

// ─── D4 (SC-05) — continue 仍可见，预算不推进 ────────────────────────────────

describe("D4 — inactive 下 lucy_continue_question 仍可见，预算不推进", () => {
  /**
   * Spec D4：「D2 不返回伪造 turnId，不写 conversation turn，不发布新有效归属」；
   *          「continue 工具和预算指导必须保持」。
   * 本测试应在实现前后均通过（D4 保持不变量，不是新增行为）。
   */
  it("tools/list 仍含 lucy_continue_question（D4）", async () => {
    await withProxyInactive(async (port) => {
      const tools = await listTools(port);
      expect(tools, "inactive 下 lucy_continue_question 须仍然可见").toContain(
        "lucy_continue_question"
      );
    });
  });

  /**
   * REQ-0218 D2：仅登记 begin 与预算逃生 continue 同时可见。
   */
  it("tools/list：begin 与 continue 同时可见，确认可见性已分离（D2/D4）", async () => {
    await withProxyInactive(async (port) => {
      const tools = await listTools(port);
      expect(tools, "inactive 且可登记时 begin 可见").toContain("lucy_begin_question");
      expect(tools, "inactive 下 continue 须仍可见").toContain("lucy_continue_question");
    });
  });
});

// ─── SC-09 (D6) — D2 后后续合规 query 不受阻 ─────────────────────────────────

describe("SC-09 (D6) — D2 call 后后续 query 正常到达上游", () => {
  /**
   * Spec D6：「N、强制 call 和后续 query 分别断言；query 成功不能掩盖隐藏失败」；
   *          「D2 不污染后续 query／read_source／explain」。
   * 验证 D2 返回后不为 inactive query 加入额外门禁。
   */
  it("仅登记 call 后 lucy_query 正常到达上游（SC-09）", async () => {
    await withProxyInactive(async (port) => {
      // 1. 强制 call begin → 仅登记成功。
      const beginResult = await callBegin(port);
      expect(beginResult.isError).toBe(false);
      expect(JSON.parse(beginResult.text).correlationKey).toMatch(/^lucy_rec_/);

      // 2. 后续 lucy_query 不受 D2 新增门禁，到达上游（upstreamHits 增加）。
      const queryResult = await callQuery(port);
      expect(
        queryResult.upstreamHitsAfter,
        "D2 后 query 须到达上游"
      ).toBeGreaterThan(queryResult.upstreamHitsBefore);
    });
  });

  /**
   * 对照：即使在 D2 之前也可以直接 query（N 路径合法），D2 后不退化。
   * Spec SC-01：「未露出 begin 但授 query 者可用」。
   */
  it("N 路径：未 call begin 时 lucy_query 也可直接到达上游（SC-01）", async () => {
    await withProxyInactive(async (port) => {
      const queryResult = await callQuery(port);
      expect(
        queryResult.upstreamHitsAfter,
        "N 路径 query 须到达上游"
      ).toBeGreaterThan(queryResult.upstreamHitsBefore);
    });
  });

  /**
   * 完整路径：先 N 路径查询一次，再仅登记 begin，再查询一次；
   * 两次查询均到达上游，D2 中间段不阻断任何一次。
   */
  it("N → D2 → N 全程查询均到达上游（D6 完整路径）", async () => {
    await withProxyInactive(async (port) => {
      // 第一次查询（D2 前）。
      const q1 = await callQuery(port);
      expect(q1.upstreamHitsAfter).toBeGreaterThan(q1.upstreamHitsBefore);

      // 仅登记 call。
      const beginResult = await callBegin(port);
      expect(beginResult.isError).toBe(false);

      // 第二次查询（D2 后）。
      const q2 = await callQuery(port);
      expect(q2.upstreamHitsAfter).toBeGreaterThan(q2.upstreamHitsBefore);
    });
  });
});


describe("P1-60 final-review regressions", () => {
  it("R-03 fallback instructions retain continue but remove hidden begin", async () => {
    await writeContent("webui/config/data-qa-instructions.md", "# fallback\n## 可选问询上报（锦上添花）\n\n- call `lucy_begin_question`\n- question and intentSummary\n\n## 预算\n- `lucy_continue_question` remains visible\n");
    await withProxyInactive(async (port, mods) => {
      const spy = vi.spyOn(mods.acl, "lucyCatalog").mockRejectedValue(new Error("catalog-unavailable"));
      try {
        const instructions = await getInitializeInstructions(port);
        expect(instructions).not.toContain("lucy_begin_question");
        expect(instructions).toContain("lucy_continue_question");
      } finally { spy.mockRestore(); }
    });
  });
  it.each(["", "   "])("R-04 inactive missing intent %j returns the existing parameter error", async (intent) => {
    await withProxyInactive(async (port) => {
      const result = await callBegin(port, intent);
      expect(result.isError).toBe(true);
      expect(result.text).toContain("请补充本次问询的 intentSummary");
      expect(result.data).toMatchObject({ reason: "invalid_arguments", feedback: { category: "input" } });
      expect(testState.writeConversationTurnMock).not.toHaveBeenCalled();
      const query = await callQuery(port);
      expect(query.isError).toBe(false);
    });
  });
  it("R-03 classification exceptions keep begin hidden and continue visible", async () => {
    await withProxyInactive(async (port, mods) => {
      const spy = vi.spyOn(mods.registry, "classifyCaliberParticipation").mockRejectedValue(new Error("classification-read-failed"));
      try {
        const tools = await listTools(port);
        expect(tools).not.toContain("lucy_begin_question");
        expect(tools).toContain("lucy_continue_question");
        expect(await getInitializeInstructions(port)).not.toContain("lucy_begin_question");
        const forced = await callBegin(port);
        expect(forced.isError).toBe(true);
        expect(forced.data?.reason).toBe("caliber_binding_unresolved");
        expect(testState.writeConversationTurnMock).not.toHaveBeenCalled();
      } finally { spy.mockRestore(); }
      expect((await callQuery(port)).isError).toBe(false);
    });
  });
});


describe("SC-10 actual registry call counters", () => {
  it("register-only begin does not load or commit a registry (with positive controls)", async () => {
    await withProxyInactive(async (port, mods) => {
      const load = vi.spyOn(mods.registry, "loadCaliberBindingCandidate");
      const commit = vi.spyOn(mods.registry, "commitCaliberBindingRegistry");
      try {
        const result = await callBegin(port);
        expect(result.isError).toBe(false);
        expect(load).toHaveBeenCalledTimes(0);
        expect(commit).toHaveBeenCalledTimes(0);
        const candidate = await mods.registry.loadCaliberBindingCandidate();
        expect(candidate.ok).toBe(true);
        if (!candidate.ok) throw new Error(candidate.reason);
        const committed = await mods.registry.commitCaliberBindingRegistry(candidate, {
          releaseId: "counter-positive-control", attemptId: "counter-positive-control"
        });
        expect(committed.ok).toBe(true);
        expect(load).toHaveBeenCalledTimes(1);
        expect(commit).toHaveBeenCalledTimes(1);
      } finally { load.mockRestore(); commit.mockRestore(); }
    });
  });
});

describe("R-01 complete proxy chain for legacy L0", () => {
  it("allows a real query through both caliber and source ambiguity gates", async () => {
    await withProxyInactive(async (port, mods) => {
      const candidate = await mods.registry.loadCaliberBindingCandidate();
      if (!candidate.ok) throw new Error(candidate.reason);
      expect((await mods.registry.commitCaliberBindingRegistry(candidate, {
        releaseId: "legacy-l0", attemptId: "legacy-l0"
      })).ok).toBe(true);
      const scope = mods.session.bindingScopeKey(`${USER_ID}|${tokenHash(TOKEN).slice(0, 19)}`, SESSION_ID);
      await mods.session.beginBindingSessionPreparation(scope, {
        turnId: "old-optional", registryGeneration: 1,
        bindingId: null, boundKey: null, caliberSnapshot: null
      });
      expect((await callBegin(port)).isError).toBe(false);
      const result = await callQuery(port);
      expect(result.status).toBe(200);
      expect(result.isError).toBe(false);
      expect(result.upstreamHitsAfter).toBeGreaterThan(result.upstreamHitsBefore);
      expect((await mods.session.readBindingSession(scope)).optionalPreparing).toBe(true);
    });
  });
});

// ─── REQ-0218 T02 — §2.1 矩阵、schema、截断与预算作用域 ──────────────────────

describe("REQ-0218 T02 — begin schema 8,000 码点与 followUp", () => {
  it("仅登记 begin schema：question.maxLength=8000，followUp 可选布尔", async () => {
    await withProxyInactive(async (port) => {
      const tools = await listToolObjects(port);
      const begin = tools.find((tool) => tool.name === "lucy_begin_question");
      expect(begin).toBeDefined();
      const schema = begin?.inputSchema as {
        properties?: Record<string, Record<string, unknown>>;
        required?: string[];
      } | undefined;
      expect(schema?.properties?.question?.maxLength).toBe(8000);
      expect(schema?.properties?.followUp?.type).toBe("boolean");
      expect(schema?.required).toEqual(["intentSummary"]);
    });
  });
});

describe("REQ-0218 T02 — §2.1 矩阵交叉情形", () => {
  it("inactive 且角色未授予 begin：仍列出，调用经 tool_grant 阶段放行走仅登记", async () => {
    await withProxyInactive(async (port) => {
      expect(await listTools(port, TOKEN_NO_BEGIN_GRANT)).toContain("lucy_begin_question");
      const result = await callBegin(port, "未授予 begin 的问数身份", {}, TOKEN_NO_BEGIN_GRANT);
      expect(result.isError).toBe(false);
      const key = (JSON.parse(result.text) as { correlationKey: string }).correlationKey;
      const db = new Database(auditDbPath, { readonly: true });
      try {
        expect(db.prepare("SELECT user_id, capture_path FROM conversation_turns WHERE turn_id = ?").get(key))
          .toEqual({ user_id: USER_NO_BEGIN_GRANT, capture_path: "begin" });
      } finally {
        db.close();
      }
    });
  });

  it("begin 被全局禁用：不列出，调用返回原 tool_forbidden_global 且不登记", async () => {
    await writeContent("webui/config/access.yaml", GLOBAL_DENY_ACCESS_YAML);
    await withProxyInactive(async (port) => {
      expect(await listTools(port)).not.toContain("lucy_begin_question");
      const result = await callBegin(port);
      expect(result.isError).toBe(true);
      expect(result.data).toMatchObject({ reason: "tool_forbidden_global", feedback: { category: "authorization" } });
      expect(result.text).toContain("访问权限");
      const db = new Database(auditDbPath, { readonly: true });
      try {
        expect(db.prepare("SELECT COUNT(*) AS n FROM conversation_turns").get()).toEqual({ n: 0 });
      } finally {
        db.close();
      }
    });
  });
});

describe("REQ-0218 T02 — 服务端超长截断元数据", () => {
  it("8,001 码点原文不拒绝调用，记录原始长度与截断标记；短原文不标截断", async () => {
    await withProxyInactive(async (port) => {
      const longQuestion = "测".repeat(8001);
      const longResult = await callBegin(port, "长问题", { question: longQuestion });
      expect(longResult.isError).toBe(false);
      const longKey = (JSON.parse(longResult.text) as { correlationKey: string }).correlationKey;

      const shortResult = await callBegin(port, "短问题", { question: "三个字" });
      expect(shortResult.isError).toBe(false);
      const shortKey = (JSON.parse(shortResult.text) as { correlationKey: string }).correlationKey;

      const noQuestion = await callBegin(port, "无原文");
      expect(noQuestion.isError).toBe(false);
      const noQuestionKey = (JSON.parse(noQuestion.text) as { correlationKey: string }).correlationKey;

      const db = new Database(auditDbPath, { readonly: true });
      try {
        const read = (turnId: string) => db.prepare(`
          SELECT capture_path, question_source, question_summary,
                 question_original_length, question_truncated, question_text
          FROM conversation_turns WHERE turn_id = ?
        `).get(turnId) as Record<string, unknown>;

        expect(read(longKey)).toMatchObject({
          capture_path: "begin",
          question_source: "reported",
          question_summary: "长问题",
          question_original_length: 8001,
          question_truncated: 1,
          question_text: "测".repeat(8000)
        });
        expect(read(shortKey)).toMatchObject({
          question_original_length: 3,
          question_truncated: 0,
          question_text: "三个字"
        });
        expect(read(noQuestionKey)).toMatchObject({
          question_original_length: null,
          question_truncated: null,
          question_text: null
        });
      } finally {
        db.close();
      }
    });
  });
});

describe("REQ-0218 T02 — 预算作用域续查策略", () => {
  it("作用域已真正开窗后：不列出 begin，调用维持 begin_not_available，预算状态不变", async () => {
    await withProxyInactive(async (port) => {
      const qe = await import("../proxy/question-experience");
      const identityKey = `${USER_ID}|${tokenHash(TOKEN).slice(0, 19)}`;
      const turnId = "seed-active-window";
      const scopeKey = qe.budgetScopeKey(identityKey, SESSION_ID);
      expect((await qe.questionBudget.beginQuestion({ identityKey, sessionId: SESSION_ID, turnId })).ok).toBe(true);
      const before = qe.questionBudget.snapshotScope(scopeKey);
      expect(before?.continuationPolicy).toBe("active");

      expect(await listTools(port)).not.toContain("lucy_begin_question");
      const result = await callBegin(port);
      expect(result.isError).toBe(true);
      expect(result.data?.reason).toBe("begin_not_available");

      const after = qe.questionBudget.snapshotScope(scopeKey);
      expect(after?.round).toBe(before?.round);
      expect(after?.calls).toBe(before?.calls);
      expect(after?.busyMs).toBe(before?.busyMs);
      expect(after?.continuationPolicy).toBe("active");

      // Q-15 存量行为不恶化：该作用域预算停止提示仍指向 begin（与改前一致）。
      const previousAutoEscape = process.env.LUCY_BUDGET_AUTO_ESCAPE;
      process.env.LUCY_BUDGET_AUTO_ESCAPE = "off";
      try {
        const state = qe.questionBudget.snapshotScope(scopeKey);
        expect(state).toBeDefined();
        if (state) {
          state.calls = qe.QUESTION_BUDGET_MAX_CALLS;
          state.continuations = qe.questionBudgetActiveMaxContinuations();
        }
        const stopped = await callQueryRaw(port);
        const payload = JSON.parse(stopped.text) as {
          reason?: string;
          next_step?: Record<string, unknown>;
        };
        expect(payload.reason).toBe("question_budget_exhausted");
        // A hidden begin must never be suggested back into this exhausted session.
        expect(payload.next_step).toEqual({ action: "refresh_tools_list" });
        expect(stopped.text).not.toContain("lucy_begin_question");
      } finally {
        if (previousAutoEscape === undefined) delete process.env.LUCY_BUDGET_AUTO_ESCAPE;
        else process.env.LUCY_BUDGET_AUTO_ESCAPE = previousAutoEscape;
      }
    });
  });

  it("预算整体关闭：不读预算状态，仍列出并允许仅登记", async () => {
    process.env.LUCY_QUESTION_BUDGET = "off";
    await withProxyInactive(async (port) => {
      const qe = await import("../proxy/question-experience");
      const read = vi.spyOn(qe.questionBudget, "readContinuationPolicy");
      try {
        expect(await listTools(port)).toContain("lucy_begin_question");
        const result = await callBegin(port);
        expect(result.isError).toBe(false);
        expect(read).not.toHaveBeenCalled();
      } finally {
        read.mockRestore();
      }
    });
  });

  it("预算开启但状态不可读：不列出仅登记 begin，调用维持现有拒绝", async () => {
    await withProxyInactive(async (port) => {
      const qe = await import("../proxy/question-experience");
      qe.installBudgetPersistence({
        load: async () => { throw new Error("budget-store-unavailable"); },
        save: async () => undefined,
        listScopes: async () => []
      });
      try {
        expect(await listTools(port)).not.toContain("lucy_begin_question");
        const result = await callBegin(port);
        expect(result.isError).toBe(true);
        expect(result.data?.reason).toBe("begin_not_available");
      } finally {
        qe.installBudgetPersistence(null);
        qe.questionBudget.resetForTests();
      }
    });
  });

  it("legacy 作用域（无执行 turn）：兜底作用域不是 active，仍可仅登记", async () => {
    process.env.LUCY_QUESTION_BUDGET_SCOPE = "legacy";
    try {
      await withProxyInactive(async (port) => {
        expect(await listTools(port)).toContain("lucy_begin_question");
        const result = await callBegin(port);
        expect(result.isError).toBe(false);
        expect(JSON.parse(result.text).correlationKey).toMatch(/^lucy_rec_/);
      });
    } finally {
      delete process.env.LUCY_QUESTION_BUDGET_SCOPE;
    }
  });

  it("legacy 作用域 + x-lucy-turn-id 已开窗：不列出 begin，调用维持 begin_not_available 且预算不变", async () => {
    process.env.LUCY_QUESTION_BUDGET_SCOPE = "legacy";
    try {
      await withProxyInactive(async (port) => {
        const qe = await import("../proxy/question-experience");
        const identityKey = `${USER_ID}|${tokenHash(TOKEN).slice(0, 19)}`;
        const turnId = "header-active-window";
        expect(
          (await qe.questionBudget.beginQuestion({ identityKey, sessionId: SESSION_ID, turnId })).ok
        ).toBe(true);
        const headers = { "x-lucy-turn-id": turnId };
        const scopeKey = `turn:${turnId}`;
        const before = pickBudgetState(qe.questionBudget.snapshotScope(scopeKey));
        expect(before?.continuationPolicy).toBe("active");

        expect(await listTools(port, TOKEN, headers)).not.toContain("lucy_begin_question");
        const result = await callBegin(port, "头部已开窗问询", {}, TOKEN, headers);
        expect(result.isError).toBe(true);
        expect(result.data?.reason).toBe("begin_not_available");

        const after = pickBudgetState(qe.questionBudget.snapshotScope(scopeKey));
        expect(after).toEqual(before);
      });
    } finally {
      delete process.env.LUCY_QUESTION_BUDGET_SCOPE;
    }
  });
});

describe("REQ-0218 T02 — active 与 unknown 维持改前路径", () => {
  it("active 身份仍走现有 begin（调用 beginQuestion + writeConversationTurn）", async () => {
    await withProxyInactive(async (port, mods) => {
      const qe = await import("../proxy/question-experience");
      const spy = vi.spyOn(mods.registry, "classifyCaliberParticipation").mockResolvedValue("active");
      const begin = vi.spyOn(qe.questionBudget, "beginQuestion");
      try {
        expect(await listTools(port)).toContain("lucy_begin_question");
        const result = await callBegin(port);
        expect(result.isError).toBe(false);
        expect(JSON.parse(result.text).turnId).toMatch(/^lucy_/);
        expect(begin).toHaveBeenCalledTimes(1);
        expect(testState.writeConversationTurnMock).toHaveBeenCalledTimes(1);
      } finally {
        begin.mockRestore();
        spy.mockRestore();
      }
    });
  });

  it("参与度分类异常仍隐藏 begin，调用返回 caliber_binding_unresolved", async () => {
    await withProxyInactive(async (port, mods) => {
      const spy = vi.spyOn(mods.registry, "classifyCaliberParticipation").mockRejectedValue(new Error("read-failed"));
      try {
        expect(await listTools(port)).not.toContain("lucy_begin_question");
        const result = await callBegin(port);
        expect(result.isError).toBe(true);
        expect(result.data?.reason).toBe("caliber_binding_unresolved");
      } finally {
        spy.mockRestore();
      }
    });
  });
});
