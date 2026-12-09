/**
 * REQ-0221 Task 1 — `answer_verifiability.rowCap` 经 MCP Proxy KTX 路径（JSON／SSE）端到端。
 * 假上游夹具沿用 empty-result-next-step-proxy.test.ts。
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "row-cap-interactive-token";
const INTEGRATION_TOKEN = "row-cap-integration-token";
const INTERNAL_TOKEN = "row-cap-internal-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

const ALLOW_BLOCK = `    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_begin_question
        - lucy_continue_question
        - lucy_read_source
        - lucy_query
        - lucy_explain_query
        - sl_read_source
        - sl_query`;

const ACCESS_YAML = `users:
  - id: row_cap_interactive
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: row-cap-interactive
        created: 2026-12-09
${ALLOW_BLOCK}
  - id: row_cap_integration
    enabled: true
    workloadClass: integration
    tokens:
      - hash: "${tokenHash(INTEGRATION_TOKEN)}"
        label: row-cap-integration
        created: 2026-12-09
${ALLOW_BLOCK}
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
`;

type RowCap = Record<string, unknown>;
type LucyResult = {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: { lucy?: Record<string, unknown> };
};
type RpcResult = { id?: unknown; result?: LucyResult; error?: unknown };

let projectRoot: string;
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_CONTENT_ROOT",
  "LUCY_AUDIT_DB",
  "KTX_INTERNAL_TOKEN",
  "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT",
  "LUCY_UPSTREAM_FORCED_PREDICATE_PROVEN",
  "LUCY_QUERY_DEFAULT_LIMIT",
  "LUCY_QUERY_MAX_LIMIT",
  "LUCY_QUERY_INTEGRATION_MAX_LIMIT"
];

beforeEach(async () => {
  vi.resetModules();
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-row-cap-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "wiki", "global"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
    SCHEMA_YAML,
    "utf8"
  );
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  for (const key of [
    "LUCY_UPSTREAM_FORCED_PREDICATE_PROVEN",
    "LUCY_QUERY_DEFAULT_LIMIT",
    "LUCY_QUERY_MAX_LIMIT",
    "LUCY_QUERY_INTEGRATION_MAX_LIMIT"
  ]) {
    delete process.env[key];
  }
});

afterEach(async () => {
  vi.doUnmock("../proxy/row-cap-disclosure.js");
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await rm(projectRoot, { recursive: true, force: true });
});

function rowsResult(rowCount: number, extra: Record<string, unknown> = {}): LucyResult {
  const data = {
    headers: ["n"],
    rows: Array.from({ length: rowCount }, (_, i) => [i]),
    totalRows: rowCount,
    ...extra
  };
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: { ...data } };
}

async function callLucyQuery(input: {
  mode: "json" | "sse";
  result: LucyResult;
  args: Record<string, unknown>;
  token?: string;
  requestId: string;
  /** 注入 rowCap 计算失败（走 buildRowCap 真实 catch 分支）。 */
  failRowCap?: boolean;
}): Promise<{ parsed: RpcResult; upstreamLimits: unknown[] }> {
  const upstreamLimits: unknown[] = [];
  const upstream = createServer(async (req, res) => {
    const body = JSON.parse(await readRequestBody(req)) as {
      id: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
    };
    if (body.params?.name === "sl_query") upstreamLimits.push(body.params.arguments?.limit);
    const payload = JSON.stringify({ jsonrpc: "2.0", id: body.id, result: input.result });
    if (input.mode === "sse") {
      const sseBody = `event: message\ndata: ${payload}\n\n`;
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "content-length": Buffer.byteLength(sseBody)
      });
      res.end(sseBody);
    } else {
      res.writeHead(200, {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload)
      });
      res.end(payload);
    }
  });

  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

  vi.resetModules();
  if (input.failRowCap) {
    vi.doMock("../proxy/row-cap-disclosure.js", async () => {
      const actual = await vi.importActual<typeof import("../proxy/row-cap-disclosure.js")>(
        "../proxy/row-cap-disclosure.js"
      );
      const poisoned = Object.defineProperty({}, "effectiveLimit", {
        get() {
          throw new Error("injected rowCap failure");
        }
      });
      return {
        ...actual,
        buildRowCap: (arg: Parameters<typeof actual.buildRowCap>[0]) =>
          actual.buildRowCap({ ...arg, limitContext: poisoned })
      };
    });
  } else {
    vi.doUnmock("../proxy/row-cap-disclosure.js");
  }
  vi.doMock("../proxy/caliber-binding-registry.js", async () => {
    const actual = await vi.importActual<typeof import("../proxy/caliber-binding-registry.js")>(
      "../proxy/caliber-binding-registry.js"
    );
    return { ...actual, classifyCaliberParticipation: async () => "active" as const };
  });

  const { buildProxy } = await import("../proxy/mcp-proxy.js");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const proxyPort = (server.address() as AddressInfo).port;
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${input.token ?? TOKEN}`,
    "x-lucy-session-id": `row-cap-session-${input.requestId}`
  };

  try {
    const beginRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: `${input.requestId}-begin`,
        method: "tools/call",
        params: {
          name: "lucy_begin_question",
          arguments: { intentSummary: "zzz_nomatch_row_cap_fixture" }
        }
      })
    });
    expect(beginRes.status).toBe(200);

    const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: input.requestId,
        method: "tools/call",
        params: { name: "lucy_query", arguments: input.args }
      })
    });
    expect(res.status).toBe(200);
    return { parsed: (await res.json()) as RpcResult, upstreamLimits };
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await new Promise<void>((resolve, reject) => upstream.close((err) => (err ? reject(err) : resolve())));
  }
}

function queryArgs(limit?: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    connectionId: "mysql-aliyun",
    measures: ["superstore_orders.sales"],
    ...(limit === undefined ? {} : { limit }),
    ...extra
  };
}

/** 三载体各取 rowCap，并断言一致后返回。 */
function rowCapFromCarriers(parsed: RpcResult): RowCap {
  const result = parsed.result;
  expect(result?.isError).not.toBe(true);
  const text = JSON.parse(result?.content?.[0]?.text ?? "{}") as Record<string, unknown>;
  const fromText = (text.answer_verifiability as { rowCap?: RowCap } | undefined)?.rowCap;
  const fromStructured = (result?.structuredContent?.answer_verifiability as { rowCap?: RowCap } | undefined)
    ?.rowCap;
  const fromMeta = (result?._meta?.lucy?.answer_verifiability as { rowCap?: RowCap } | undefined)?.rowCap;
  expect(fromText).toBeDefined();
  expect(fromStructured).toEqual(fromText);
  expect(fromMeta).toEqual(fromText);
  return fromText as RowCap;
}

describe("REQ-0221 rowCap via MCP proxy (KTX path)", () => {
  it("SC-01 interactive limit=5000 → 钳制到 1000，三载体一致披露触顶（JSON）", async () => {
    const { parsed, upstreamLimits } = await callLucyQuery({
      mode: "json",
      result: rowsResult(1000),
      args: queryArgs(5000),
      requestId: "row-cap-sc01-json"
    });
    expect(upstreamLimits).toEqual([1000]);
    expect(rowCapFromCarriers(parsed)).toEqual({
      requestedLimit: 5000,
      effectiveLimit: 1000,
      maxLimit: 1000,
      workloadClass: "interactive",
      clamped: true,
      returnedRows: 1000,
      mayHaveMore: true
    });
    const meta = parsed.result?._meta?.lucy ?? {};
    expect(JSON.stringify(meta.guardrails ?? {})).not.toContain("rowCap");
    expect(JSON.stringify(meta.result ?? {})).not.toContain("rowCap");
  });

  it("SC-01 SSE 路径同一合同", async () => {
    const { parsed } = await callLucyQuery({
      mode: "sse",
      result: rowsResult(1000),
      args: queryArgs(5000),
      requestId: "row-cap-sc01-sse"
    });
    expect(rowCapFromCarriers(parsed)).toMatchObject({
      requestedLimit: 5000,
      effectiveLimit: 1000,
      clamped: true,
      returnedRows: 1000,
      mayHaveMore: true
    });
  });

  it("SC-01 合规 limit=1000 → clamped=false、mayHaveMore=true", async () => {
    const { parsed } = await callLucyQuery({
      mode: "json",
      result: rowsResult(1000),
      args: queryArgs(1000),
      requestId: "row-cap-sc01-compliant"
    });
    expect(rowCapFromCarriers(parsed)).toMatchObject({
      requestedLimit: 1000,
      effectiveLimit: 1000,
      clamped: false,
      returnedRows: 1000,
      mayHaveMore: true
    });
  });

  it("SC-02 integration limit=2500 → clamped=false、触顶", async () => {
    const { parsed, upstreamLimits } = await callLucyQuery({
      mode: "json",
      result: rowsResult(2500),
      args: queryArgs(2500),
      token: INTEGRATION_TOKEN,
      requestId: "row-cap-sc02-2500"
    });
    expect(upstreamLimits).toEqual([2500]);
    expect(rowCapFromCarriers(parsed)).toEqual({
      requestedLimit: 2500,
      effectiveLimit: 2500,
      maxLimit: 10000,
      workloadClass: "integration",
      clamped: false,
      returnedRows: 2500,
      mayHaveMore: true
    });
  });

  it("SC-02 integration limit=10000、仅 5000 行 → mayHaveMore=false（SSE）", async () => {
    const { parsed } = await callLucyQuery({
      mode: "sse",
      result: rowsResult(5000),
      args: queryArgs(10000),
      token: INTEGRATION_TOKEN,
      requestId: "row-cap-sc02-10000"
    });
    expect(rowCapFromCarriers(parsed)).toMatchObject({
      effectiveLimit: 10000,
      clamped: false,
      returnedRows: 5000,
      mayHaveMore: false
    });
  });

  it("SC-03 limit=1000、500 行 → 未触顶，无 batchHint", async () => {
    const { parsed } = await callLucyQuery({
      mode: "json",
      result: rowsResult(500),
      args: queryArgs(1000),
      requestId: "row-cap-sc03-short"
    });
    const rowCap = rowCapFromCarriers(parsed);
    expect(rowCap).toMatchObject({ returnedRows: 500, clamped: false, mayHaveMore: false });
    expect("batchHint" in rowCap).toBe(false);
    expect("batchHintUnavailable" in rowCap).toBe(false);
  });

  it("SC-03 limit=5000 但授权视图仅 500 行 → clamped=true、mayHaveMore=false", async () => {
    const { parsed } = await callLucyQuery({
      mode: "json",
      result: rowsResult(500),
      args: queryArgs(5000),
      requestId: "row-cap-sc03-clamped-short"
    });
    expect(rowCapFromCarriers(parsed)).toMatchObject({ clamped: true, returnedRows: 500, mayHaveMore: false });
  });

  it("SC-03 聚合查询带 rowCap、无 batchHint；聚合触顶 mayHaveMore=true", async () => {
    const { parsed } = await callLucyQuery({
      mode: "json",
      result: rowsResult(10),
      args: queryArgs(10, { dimensions: [{ field: "superstore_orders.region" }] }),
      requestId: "row-cap-sc03-agg"
    });
    const rowCap = rowCapFromCarriers(parsed);
    expect(rowCap).toMatchObject({ returnedRows: 10, effectiveLimit: 10, mayHaveMore: true });
    expect("batchHint" in rowCap).toBe(false);
  });

  it("SC-03 上游标记截断但行数少于生效上限 → mayHaveMore=true", async () => {
    const { parsed } = await callLucyQuery({
      mode: "json",
      result: rowsResult(3, { truncated: true }),
      args: queryArgs(100),
      requestId: "row-cap-sc03-truncated"
    });
    expect(rowCapFromCarriers(parsed)).toMatchObject({ returnedRows: 3, mayHaveMore: true });
  });

  it("SC-03 无截断标志且无 rows 数组 → returnedRows=null、mayHaveMore=null；未传 limit → requestedLimit=null", async () => {
    const data = { headers: ["n"], totalRows: 7 };
    const { parsed } = await callLucyQuery({
      mode: "json",
      result: { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: { ...data } },
      args: queryArgs(),
      requestId: "row-cap-sc03-unknown"
    });
    expect(rowCapFromCarriers(parsed)).toMatchObject({
      requestedLimit: null,
      effectiveLimit: 100,
      clamped: false,
      returnedRows: null,
      mayHaveMore: null
    });
  });

  it("SC-03 rowCap 计算注入失败 → 请求仍成交，块内为最小载荷，无装配失败", async () => {
    const { parsed } = await callLucyQuery({
      mode: "json",
      result: rowsResult(5),
      args: queryArgs(5),
      requestId: "row-cap-sc03-inject-fail",
      failRowCap: true
    });
    expect(rowCapFromCarriers(parsed)).toEqual({ mayHaveMore: null });
    expect(JSON.stringify(parsed)).not.toContain("answer_verifiability_assemble_failed");
  });

  it("D1 上游 isError → 不产块、不产 rowCap", async () => {
    const { parsed } = await callLucyQuery({
      mode: "json",
      result: { content: [{ type: "text", text: "upstream failed" }], isError: true },
      args: queryArgs(5000),
      requestId: "row-cap-iserror"
    });
    expect(parsed.result?.isError).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain("rowCap");
    expect(parsed.result?._meta?.lucy?.answer_verifiability).toBeUndefined();
  });
});
