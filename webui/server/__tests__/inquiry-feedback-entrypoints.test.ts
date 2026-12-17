import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { invalidateContentPathsCache } from "../paths";
import { admitMcpRequest, type AdmissionAudit } from "../proxy/admission";
import type { Identity, IdentifyResult } from "../proxy/identity";

// 审计写入在测试里没有意义（也不该碰真实审计库）：只关心准入门禁的**回包**。
vi.mock("../proxy/audit.js", () => ({
  isTokenRevoked: vi.fn(() => false),
  writeLog: vi.fn(() => Promise.resolve()),
  writeAccessLogSources: vi.fn(() => Promise.resolve()),
  writeAuthFailureLog: vi.fn(() => Promise.resolve()),
  markIngressLive: vi.fn(),
  markIngressSettled: vi.fn()
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => Promise.resolve({ name: "<test>" }))
}));

/**
 * REQ-0259 —— 三个生产出口（准入门禁 / 撤权屏障 / 响应闸门）的**真实接线**断言。
 *
 * 这里不打桩反馈模块：断言的是生产者在**真实模块**下返回的公开回包
 * （中文原因／影响／下一步 + `feedback`），以及协议层不变量
 * （HTTP 状态、JSON-RPC 数字码、`id`／`null`、既有机器码、既有响应头、UTF-8 长度）。
 */

const TOKEN = "entrypoint-token";
const HAS_CJK = /[一-龥]/;

function tokenHash(token: string): string {
  return `sha256:${createHash("sha256").update(token).digest("hex")}`;
}

const ACCESS_YAML = `users:
  - id: entrypoint_agent
    name: Entrypoint Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: entrypoint-token
        created: 2026-12-12
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
defaults:
  deny_tools: []
  sensitive_table_prefixes:
    - dataforai.kx_
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: region
`;

const IDENTITY: Identity = {
  userId: "entrypoint_agent",
  tokenLabel: "entrypoint-token",
  tokenHashPrefix: "sha256:0123456789ab",
  client: "entrypoint-test"
};

type Captured = { status: number; headers: Record<string, string | number>; body: string };

/**
 * 最小 `ServerResponse` 替身：只记录状态、响应头与响应体。
 *
 * 响应头**按生产者的原样类型**记录（`content-length` 在生产代码里是**数字**字节长度，
 * 这里不做字符串化），避免断言因为类型差异而误判。
 */
function fakeResponse(): { res: ServerResponse; captured: Captured } {
  const captured: Captured = { status: 0, headers: {}, body: "" };
  const res = {
    writableEnded: false,
    destroyed: false,
    headersSent: false,
    writeHead(status: number, headers: Record<string, string | number>) {
      captured.status = status;
      captured.headers = { ...captured.headers, ...(headers ?? {}) };
      res.headersSent = true;
      return res;
    },
    write(chunk: unknown) {
      captured.body += String(chunk);
      return true;
    },
    end(chunk?: unknown) {
      if (chunk !== undefined && chunk !== null) captured.body += String(chunk);
      res.writableEnded = true;
      return res;
    },
    once() { return res; },
    on() { return res; },
    destroy() {
      res.destroyed = true;
      return res;
    }
  };
  return { res: res as unknown as ServerResponse, captured };
}

/**
 * `content-length` 的**数值**字节长度（生产者是数字；替身也按原样记录）。
 * 断言一律按数值比较，避免字符串／数字的类型差异造成假失败。
 */
function contentLengthOf(captured: Captured): number {
  const raw = captured.headers["content-length"];
  const value = typeof raw === "number" ? raw : Number(raw);
  expect(Number.isFinite(value)).toBe(true);
  return value;
}

/** 响应体的 UTF-8 字节长度（与生产者的 `content-length` 口径一致）。 */
function bodyByteLength(captured: Captured): number {
  return Buffer.byteLength(captured.body, "utf8");
}

function fakeRequest(input: { url: string; method: string; headers?: Record<string, string> }): IncomingMessage {
  return {
    url: input.url,
    method: input.method,
    headers: input.headers ?? {}
  } as unknown as IncomingMessage;
}

const AUDIT: AdmissionAudit = {
  record: () => undefined,
  meta: async () => ({}),
  correlation: () => ({})
};

let projectRoot: string;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-req0259-entrypoints-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "ktx.yaml"),
    `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables:
      - dataforai.superstore_orders
`,
    "utf8"
  );
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML, "utf8");
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  invalidateContentPathsCache();
});

afterEach(async () => {
  invalidateContentPathsCache();
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

function admit(input: {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer;
  identify?: "ok" | "fail";
  onReceived?: (input: { identity: Identity; sessionId?: string }) => Promise<{ ok: true } | { ok: false; reason: string }>;
}) {
  const { res, captured } = fakeResponse();
  const identifyBearer = async (): Promise<IdentifyResult> => {
    if (input.identify === "fail") {
      return { ok: false, reason: "missing_bearer" };
    }
    return { ok: true, identity: IDENTITY };
  };
  return admitMcpRequest(
    fakeRequest({ url: input.url ?? "/mcp", method: input.method ?? "POST", headers: input.headers }),
    res,
    AUDIT,
    {
      skillsPassthroughEnabled: false,
      identifyBearer,
      readBody: async () => input.body ?? Buffer.alloc(0),
      ...(input.onReceived ? { onReceived: input.onReceived } : {})
    }
  ).then((outcome) => ({ outcome, captured }));
}

describe("REQ-0259 准入门禁：失败回包带中文反馈，协议不变量不变", () => {
  it("未知路由：404 + 顶层 feedback，机器码与中文并存", async () => {
    const { outcome, captured } = await admit({ url: "/not-mcp" });
    expect(outcome.ok).toBe(false);
    expect(captured.status).toBe(404);
    const body = JSON.parse(captured.body) as {
      error: string;
      feedback: { version: number; category: string; userMessage: string; impact: string; userAction: string };
    };
    expect(body.feedback.version).toBe(1);
    expect(body.feedback.category).toBe("input");
    expect(body.feedback.userMessage).toMatch(HAS_CJK);
    expect(body.feedback.impact).toMatch(HAS_CJK);
    expect(body.feedback.userAction).toMatch(HAS_CJK);
    // 人类可见错误文本换成同一份中文。
    expect(body.error).toMatch(HAS_CJK);
    expect(body.error).not.toBe("Not found");
    expect(contentLengthOf(captured)).toBe(bodyByteLength(captured));
  });

  it("不支持的方法：405 + Allow 头保持不变 + 中文反馈", async () => {
    const { outcome, captured } = await admit({ method: "PUT" });
    expect(outcome.ok).toBe(false);
    expect(captured.status).toBe(405);
    expect(captured.headers.allow).toBe("POST, GET, DELETE");
    const body = JSON.parse(captured.body) as { error: string; feedback: { category: string } };
    expect(body.feedback.category).toBe("input");
    expect(body.error).toMatch(HAS_CJK);
  });

  it("Origin 不允许：403 + JSON-RPC 数字码 -32003 + id null + 机器码仍在", async () => {
    const { outcome, captured } = await admit({ headers: { origin: "http://evil.example" } });
    expect(outcome.ok).toBe(false);
    expect(captured.status).toBe(403);
    const body = JSON.parse(captured.body) as {
      jsonrpc: string;
      id: unknown;
      error: {
        code: number;
        message: string;
        data: { reason: string; feedback: { category: string; userMessage: string } };
      };
    };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBeNull();
    expect(body.error.code).toBe(-32003);
    // 既有安全机器码仍可被机器读到。
    expect(body.error.data.reason).toBe("origin_not_allowed");
    expect(body.error.data.feedback.category).toBe("authorization");
    expect(body.error.message).toMatch(HAS_CJK);
    expect(body.error.message).not.toContain("Access denied");
    expect(contentLengthOf(captured)).toBe(bodyByteLength(captured));
  });

  it("Bearer 失败：401 + 数字码 -32001 + id null + 认证类反馈 + 不回显凭据", async () => {
    const bearerCanary = crypto.randomUUID();
    const { outcome, captured } = await admit({
      identify: "fail",
      headers: { authorization: `Bearer ${bearerCanary}` }
    });
    expect(outcome.ok).toBe(false);
    expect(captured.status).toBe(401);
    const body = JSON.parse(captured.body) as {
      id: unknown;
      error: { code: number; data: { reason: string; feedback: { category: string; userMessage: string } } };
    };
    expect(body.id).toBeNull();
    expect(body.error.code).toBe(-32001);
    expect(body.error.data.reason).toBe("unauthorized");
    expect(body.error.data.feedback.category).toBe("authentication");
    expect(captured.body).not.toContain(bearerCanary);
  });

  it("入口审计不可用：503 + 既有 detail 机器码保留 + 可用性类反馈 + 不泄漏内部原因", async () => {
    const { outcome, captured } = await admit({
      onReceived: async () => ({ ok: false, reason: "boom-private-diagnostic" })
    });
    expect(outcome.ok).toBe(false);
    expect(captured.status).toBe(503);
    expect(captured.headers["cache-control"]).toBe("no-store");
    expect(captured.headers["retry-after"]).toBe("1");
    const body = JSON.parse(captured.body) as {
      error: string;
      detail: string;
      feedback: { category: string; userMessage: string };
    };
    // 既有机器码槽位保持原样。
    expect(body.detail).toBe("AUDIT_UNAVAILABLE");
    expect(body.feedback.category).toBe("availability");
    expect(body.error).toMatch(HAS_CJK);
    // 内部失败原因只进审计行，不进公开回包。
    expect(captured.body).not.toContain("boom-private-diagnostic");
    expect(contentLengthOf(captured)).toBe(bodyByteLength(captured));
  });

  it("合法请求仍然通过准入（不注入反馈、不写失败体）", async () => {
    const { outcome, captured } = await admit({
      body: Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: "ok-1", method: "initialize" }), "utf8")
    });
    expect(outcome.ok).toBe(true);
    expect(captured.status).toBe(0);
    expect(captured.body).toBe("");
  });

  it("非法信封：400 + 数字码 -32700 + id null + 输入类反馈", async () => {
    const { outcome, captured } = await admit({ body: Buffer.from("{not-json", "utf8") });
    expect(outcome.ok).toBe(false);
    expect(captured.status).toBe(400);
    const body = JSON.parse(captured.body) as {
      id: unknown;
      error: { code: number; message: string; data: { feedback: { category: string } } };
    };
    expect(body.id).toBeNull();
    expect(body.error.code).toBe(-32700);
    expect(body.error.data.feedback.category).toBe("input");
    expect(body.error.message).toMatch(HAS_CJK);
  });
});

describe("REQ-0259 撤权屏障：仍然 fail-closed，反馈不改变既有判定", () => {
  it("无收窄时屏障仍然放行", async () => {
    const barrier = await import("../proxy/authorization-barrier");
    const { res } = fakeResponse();
    const handle = barrier.beginGuardedRequest(
      { userId: "entrypoint_agent", tokenHashPrefix: "sha256:0123456789ab" },
      res,
      barrier.currentAuthorizationSequence()
    );
    expect(handle.sendAdmission()).toBe("allow");
    handle.release();
  });

  it("策略范围未核验：403 + 数字码 -32003 + 既有 data 保留 + 可用性类反馈（保留可重试语义）", async () => {
    const barrier = await import("../proxy/authorization-barrier");
    const raw = barrier.policyScopeUnverifiedBody(null);
    const body = JSON.parse(raw) as {
      jsonrpc: string;
      id: unknown;
      error: {
        code: number;
        message: string;
        data: {
          reason: string;
          retryable: boolean;
          feedback: { category: string; userMessage: string; impact: string; userAction: string };
        };
      };
    };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBeNull();
    expect(body.error.code).toBe(-32003);
    // 既有机器字段原样保留。
    expect(body.error.data.reason).toBe("policy_scope_unverified");
    // 策略范围未核验是**暂时**状态：既有合同里的 `retryable: true` 必须保留，
    // 不得被反馈上下文改写为“不可重试”，也不得变成永久权限拒绝。
    expect(body.error.data.retryable).toBe(true);
    // 配置未就绪不是“用户无权”：按可用性归类，中文原因／影响／下一步齐备。
    expect(body.error.data.feedback.category).toBe("availability");
    expect(body.error.data.feedback.userMessage).toMatch(HAS_CJK);
    expect(body.error.data.feedback.impact).toMatch(HAS_CJK);
    // 下一步是**同一请求可重试**的兼容指引（策略就绪后重试），不是“禁止重试”，
    // 也不是“必须先找人”的硬性闸门。
    expect(body.error.data.feedback.userAction).toContain("重试同一请求");
    expect(body.error.data.feedback.userAction).not.toContain("暂不作重试安排");
    expect(body.error.data.feedback.userAction).not.toContain("不会自动重试");
    expect(body.error.message).toMatch(HAS_CJK);
  });

  it("撤权拒绝：403 + 数字码 -32003 + id null + 机器码仍在 + 授权类反馈", async () => {
    const barrier = await import("../proxy/authorization-barrier");
    const { res, captured } = fakeResponse();
    const handle = barrier.beginGuardedRequest(
      { userId: "entrypoint_agent", tokenHashPrefix: "sha256:0123456789ab" },
      res,
      barrier.currentAuthorizationSequence()
    );
    await barrier.narrowAuthorization({ kind: "all" });
    expect(captured.status).toBe(403);
    const body = JSON.parse(captured.body) as {
      id: unknown;
      error: { code: number; data: { reason: string; feedback: { category: string } } };
    };
    expect(body.id).toBeNull();
    expect(body.error.code).toBe(-32003);
    expect(body.error.data.reason).toBe("authorization_revoked");
    expect(body.error.data.feedback.category).toBe("authorization");
    // 既有机器码仍可被既有断言读到。
    expect(captured.body).toContain("authorization_revoked");
    expect(contentLengthOf(captured)).toBe(bodyByteLength(captured));
    handle.release();
  });
});

describe("REQ-0259 响应闸门：固定错误体带反馈，状态与头部不变", () => {
  it("审计不可用：503 + -32004 + 既有 data.code + 响应头不变", async () => {
    const { writeAuditUnavailable } = await import("../security/response-commit");
    const { res, captured } = fakeResponse();
    writeAuditUnavailable(res, "req-1");
    expect(captured.status).toBe(503);
    expect(captured.headers["cache-control"]).toBe("no-store");
    expect(captured.headers["retry-after"]).toBe("1");
    const body = JSON.parse(captured.body) as {
      jsonrpc: string;
      id: unknown;
      error: {
        code: number;
        message: string;
        data: { code: string; feedback: { category: string; userMessage: string; impact: string; userAction: string } };
      };
    };
    expect(body.jsonrpc).toBe("2.0");
    expect(body.id).toBe("req-1");
    expect(body.error.code).toBe(-32004);
    expect(body.error.data.code).toBe("AUDIT_UNAVAILABLE");
    expect(body.error.data.feedback.category).toBe("availability");
    expect(body.error.data.feedback.userMessage).toMatch(HAS_CJK);
    expect(body.error.data.feedback.impact).toMatch(HAS_CJK);
    expect(body.error.data.feedback.userAction).toMatch(HAS_CJK);
    expect(body.error.message).toMatch(HAS_CJK);
    expect(body.error.message).not.toContain("Audit unavailable");
    // UTF-8 长度重算正确（中文多字节）。
    expect(contentLengthOf(captured)).toBe(bodyByteLength(captured));
    expect(bodyByteLength(captured)).toBeGreaterThan(captured.body.length);
  });

  it("审计不可用（未知 id）：id 为 null，数字码不变", async () => {
    const { writeAuditUnavailable } = await import("../security/response-commit");
    const { res, captured } = fakeResponse();
    writeAuditUnavailable(res);
    expect(captured.status).toBe(503);
    const body = JSON.parse(captured.body) as { id: unknown; error: { code: number } };
    expect(body.id).toBeNull();
    expect(body.error.code).toBe(-32004);
  });
});
