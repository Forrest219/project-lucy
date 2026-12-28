/**
 * P1-37 U2 — 失败信息可操作（vitest 契约；UAT 另行在 Docker demo 上执行）。
 * SC-04 未知工具名 · SC-05 必然被拒形状前移 · SC-06 重复被拒与指纹。
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishDetailFixture } from "./helpers/detail-publish.js";

const TOKEN_A = "ux-token-a";
const TOKEN_B = "ux-token-b";
const INTERNAL_TOKEN = "ux-internal-token";
const FEEDBACK_CANARY = "PRIVATE_SQL_SECRET_should_never_be_public";

const hash = (token: string) => "sha256:" + createHash("sha256").update(token).digest("hex");

const ACCESS_YAML = `users:
  - id: agent_a
    name: Agent A
    enabled: true
    tokens:
      - hash: "${hash(TOKEN_A)}"
        label: a
        created: 2026-09-22
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
  - id: agent_b
    name: Agent B
    enabled: true
    tokens:
      - hash: "${hash(TOKEN_B)}"
        label: b
        created: 2026-09-22
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: row_id
      - name: region
      - name: secret
`;

let projectRoot: string;
let auditDbPath: string;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT", "LUCY_AUDIT_DB", "KTX_INTERNAL_TOKEN", "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT", "LUCY_CONTENT_ROOT", "LUCY_REJECTION_FINGERPRINT_KEY"
] as const;
const FINGERPRINT_KEY = "k".repeat(48);

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-ux-resilience-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"),
    "name: superstore_orders\ngrain:\n  - row_id\n",
    "utf8"
  );
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_REJECTION_FINGERPRINT_KEY = FINGERPRINT_KEY;
  delete process.env.LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION;
  delete process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  delete process.env.LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION;
  delete process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
  await rm(projectRoot, { recursive: true, force: true });
});

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

type Seen = { rpcMethod?: string; toolName?: string; args?: unknown; memberId?:string };

type UpstreamMode = "ok" | "status500" | "hang" | "drop" | "truncated" | "null" | "status504" | "legacy-error" | "refused" | "injected-error" | "injected-sse-error" | "injected-http-error";

async function startProxy(seen: Seen[] = [], options: { publish?: boolean; ledgers?: Record<string, string>; upstreamMode?: UpstreamMode } = {}): Promise<{ close: () => Promise<void>; port: number }> {
  if (options.publish !== false) await publishDetailFixture(projectRoot, options.ledgers);
  const upstream: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const raw = await readBody(req);
    let body: Record<string, unknown> | undefined;
    try { body = JSON.parse(raw) as Record<string, unknown>; } catch { body = undefined; }
    const params = body?.params as { name?: string; arguments?: unknown } | undefined;
    seen.push({ rpcMethod: body?.method as string | undefined, toolName: params?.name, args: params?.arguments, ...(String(body?.id).startsWith("schema-member-") ? {memberId:String(body?.id)} : {}) });
    if (body?.method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-s1" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "ktx", version: "0" }, capabilities: { tools: {} } } }));
      return;
    }
    if (body?.method === "notifications/initialized") { res.writeHead(202); res.end(); return; }
    if (body?.method === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [
        { name: "sl_query", description: "internal", inputSchema: { type: "object" } },
        { name: "sl_read_source", description: "internal", inputSchema: { type: "object" } }
      ] } }));
      return;
    }
    if ((params?.name === "sl_query" || params?.name === "sl_read_source")
      && (options.upstreamMode === "injected-error" || options.upstreamMode === "injected-sse-error" || options.upstreamMode === "injected-http-error")) {
      const failure = {
        jsonrpc: "2.0", id: body?.id,
        result: {
          ...(options.upstreamMode === "injected-http-error" ? {} : { isError: true }),
          content: [{ type: "text", text: `${FEEDBACK_CANARY} SELECT password FROM private_table` }],
          data: { rawError: FEEDBACK_CANARY, traceId: FEEDBACK_CANARY },
          _meta: { privateDiagnostic: FEEDBACK_CANARY }
        }
      };
      const sse = options.upstreamMode === "injected-sse-error";
      res.writeHead(options.upstreamMode === "injected-http-error" ? 500 : 200, { "content-type": sse ? "text/event-stream" : "application/json" });
      res.end(sse ? `event: message\ndata: ${JSON.stringify(failure)}\n\n` : JSON.stringify(failure));
      return;
    }
    if (params?.name === "sl_read_source" && String(body?.id).startsWith("schema-member-")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body?.id, result: {content: [{type:"text",
        text: JSON.stringify({sourceName:(params.arguments as {sourceName:string}).sourceName, columns:[{name:"region",type:"string"}]})}]}}));
      return;
    }
    if (params?.name === "sl_query" && options.upstreamMode === "hang") return;
    if (params?.name === "sl_query" && options.upstreamMode === "status500") {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("connection refused");
      return;
    }
    if (params?.name === "sl_query" && options.upstreamMode === "drop") {
      req.socket.destroy();
      return;
    }
    if (params?.name === "sl_query" && (options.upstreamMode === "truncated" || options.upstreamMode === "null")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(options.upstreamMode === "null" ? "null" : '{"jsonrpc":"2.0","result":');
      return;
    }
    if (params?.name === "sl_query" && (options.upstreamMode === "legacy-error" || options.upstreamMode === "status504")) {
      const legacy = options.upstreamMode === "legacy-error";
      res.writeHead(legacy ? 200 : 504, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body?.id, error: {
        code: -32000, message: legacy ? "Doris error" : "gateway timeout",
        data: legacy ? "legacy diagnostic" : { reason: "gateway_timeout" }
      } }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0", id: body?.id,
      result: { content: [{ type: "text", text: JSON.stringify({ rows: [{ region: "East", sales: 1 }], truncated: false }) }] }
    }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const closeUpstream = () => new Promise<void>((resolve) => upstream.close(() => resolve()));
  if (options.upstreamMode === "refused") await closeUpstream();
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (upstream.listening) await closeUpstream();
    }
  };
}

async function call(port: number, token: string, id: string, name: string, args?: unknown, session = "sess-1", profile?: "canonical" | "legacy"): Promise<{ text: string; data?: Record<string, unknown>; wire: string; headers: Headers; status: number }> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "mcp-session-id": session,
      ...(profile ? { "x-mcp-tool-profile": profile } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, ...(args === undefined ? {} : { arguments: args }) } })
  });
  const wire = await res.text();
  const body = JSON.parse(wire) as { result?: { content?: Array<{ text?: string }>; data?: Record<string, unknown> } };
  return { text: body.result?.content?.[0]?.text ?? "", data: body.result?.data, wire, headers: res.headers, status: res.status };
}

async function listTools(port: number, token: string): Promise<string[]> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "mcp-session-id": "sess-1" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list", method: "tools/list" })
  });
  const body = await res.json() as { result?: { tools?: Array<{ name: string }> } };
  return (body.result?.tools ?? []).map((t) => t.name);
}

async function auditRow(requestId: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT * FROM access_log WHERE request_id = ?").get(requestId) as Record<string, unknown> | undefined;
      if (row) return row;
    } catch { /* 表尚未建立 */ } finally { db.close(); }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`audit row not found: ${requestId}`);
}

const VALID_QUERY = {
  connectionId: "mysql-aliyun",
  measures: ["superstore_orders.sales"],
  dimensions: [{ field: "superstore_orders.region" }]
};

it("REQ-0341 batches authorized definitions once per source under one ingress, stopping on denial", async () => {
  const seen: Seen[] = [];
  const content = path.join(projectRoot,"semantic-layer","mysql-aliyun");
  await writeFile(path.join(projectRoot,"webui","config","access.yaml"),
    ACCESS_YAML.replace("- dataforai.superstore_orders","- dataforai.superstore_orders\n        - dataforai.superstore_returns"));
  await writeFile(path.join(content,"_schema","dataforai.yaml"),SCHEMA_YAML + SCHEMA_YAML.slice(SCHEMA_YAML.indexOf("  superstore_orders:")).replaceAll("superstore_orders","superstore_returns"));
  await writeFile(path.join(content,"superstore_returns.yaml"),"name: superstore_returns\ngrain:\n  - row_id\n");
  const proxy = await startProxy(seen);
  try {
    const run = (id:string, sources:string[]) => call(proxy.port,TOKEN_A,id,"data_schema_get",
      {connectionId:"mysql-aliyun", sources});
    const ok = await run("batch341-ok",["superstore_orders","superstore_returns"]);
    expect(JSON.parse(ok.wire).result.content).toHaveLength(2);
    expect(JSON.parse(ok.wire).id).toBe("batch341-ok");
    expect(new Set(seen.flatMap(s => s.memberId ? [s.memberId] : [])).size).toBe(2);
    expect(await auditRow("batch341-ok")).toMatchObject({requested_tool:"data_schema_get",
      execution_tool:"lucy_read_source", outcome:"ok"});
    const tables = JSON.parse(String((await auditRow("batch341-ok")).tables));
    expect(tables.sort()).toEqual(["dataforai.superstore_orders","dataforai.superstore_returns"]);
    const denied = await run("batch341-no",["superstore_orders","forbidden_341","never_checked_341"]);
    expect(JSON.parse(denied.wire).result.isError).toBe(true);
    expect(denied.wire).not.toMatch(/superstore_orders|forbidden_341/);
    const refusal = await auditRow("batch341-no");
    expect(refusal.outcome).not.toBe("ok");
    expect(JSON.stringify([refusal.args_summary,refusal.args_exec,refusal.tables])).not.toMatch(/forbidden_341|never_checked_341/);
    expect(seen.filter(s => s.toolName === "sl_read_source")).toHaveLength(3);
    for (const key of ["sources","sourceNames","source_names"]) {
      const id = "reject341-" + key;
      const rejected = await call(proxy.port,TOKEN_A,id,"data_schema_get",{
        connectionId:"mysql-aliyun", [key]:["never_checked_341"],view:"freshness_only"
      });
      expect(JSON.parse(rejected.wire).result.isError).toBe(true);
      const log = await auditRow(id);
      expect(log.execution_tool).toBeNull();
      expect(JSON.stringify(log)).not.toContain("never_checked_341");
    }
    const db = new Database(auditDbPath,{readonly:true});
    try {
      expect(db.prepare("SELECT count(*) AS n FROM access_log WHERE request_id LIKE 'batch341-%'").get()).toEqual({n:2});
    } finally { db.close(); }
  } finally { await proxy.close(); }
}, 15000);

describe("REQ-0259 Codex whole-response review probes", () => {
  it("scrubs an HTTP failure even when upstream omitted isError", async () => {
    const proxy = await startProxy([], { upstreamMode: "injected-http-error" });
    try {
      const out = await call(proxy.port, TOKEN_A, "http-error-no-flag", "lucy_read_source", {
        connectionId: "mysql-aliyun", sourceName: "superstore_orders"
      });
      expect(out.status).toBe(500);
      expect(out.data?.feedback).toMatchObject({ category: "unknown" });
      expect(out.wire).not.toContain(FEEDBACK_CANARY);
      expect(out.text).toContain("下一步");
      expect(JSON.parse(out.wire).result.isError).toBeUndefined();
    } finally { await proxy.close(); }
  });

  it("provides input feedback for invalid frozen-detail arguments without upstream execution", async () => {
    const savedConfig = process.env.LUCY_FROZEN_DETAIL_CONFIG;
    process.env.LUCY_FROZEN_DETAIL_CONFIG = "/synthetic/not-read-for-invalid-arguments";
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(proxy.port, TOKEN_A, "frozen-invalid", "lucy_fetch_detail", {});
      expect(JSON.parse(out.wire).result.isError).toBe(true);
      expect(out.data?.feedback).toMatchObject({ category: "input" });
      expect(out.text).toContain("下一步");
      expect(seen.filter((s) => s.rpcMethod === "tools/call")).toHaveLength(0);
    } finally {
      await proxy.close();
      if (savedConfig === undefined) delete process.env.LUCY_FROZEN_DETAIL_CONFIG;
      else process.env.LUCY_FROZEN_DETAIL_CONFIG = savedConfig;
    }
  });

  it("does not expose a Hive driver's private diagnostic, and discloses uncertain execution", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    const hive = await import("../hive/proxy-hook.js");
    const spy = vi.spyOn(hive, "resolveAndMaybeServeHiveTool").mockResolvedValue({
      action: "serve_hive", connection: {}, response: {
        handled: true, result: null, payload: {
          ok: false, reason: "hive_jdbc_timeout", detail: FEEDBACK_CANARY,
          stage: "jdbc", jdbcInvokeCount: 1, upstreamMayHaveExecuted: true, dialect: "hive"
        }
      }
    } as unknown as Awaited<ReturnType<typeof hive.resolveAndMaybeServeHiveTool>>);
    try {
      const out = await call(proxy.port, TOKEN_A, "hive-private-error", "lucy_read_source", {
        connectionId: "mysql-aliyun", sourceName: "superstore_orders"
      });
      expect(out.data?.feedback).toMatchObject({ category: "availability", impact: expect.stringContaining("尚未确认") });
      expect(out.wire).not.toContain(FEEDBACK_CANARY);
      expect(JSON.parse(out.text)).toMatchObject({ reason: "hive_jdbc_timeout", jdbcInvokeCount: 1, upstreamMayHaveExecuted: true, dialect: "hive" });
      expect(seen.filter((s) => s.rpcMethod === "tools/call")).toHaveLength(0);
    } finally { spy.mockRestore(); await proxy.close(); }
  });

  it.each(["injected-error", "injected-sse-error"] as const)(
    "%s has visible Chinese feedback and no raw upstream diagnostics", async (upstreamMode) => {
      const seen: Seen[] = [];
      const proxy = await startProxy(seen, { upstreamMode });
      try {
        const out = await call(proxy.port, TOKEN_A, "反馈关联 id", "lucy_read_source", {
          connectionId: "mysql-aliyun", sourceName: "superstore_orders"
        });
        const envelope = JSON.parse(out.wire);
        expect(envelope.id).toBe("反馈关联 id");
        expect(envelope.result.isError).toBe(true);
        expect(out.data?.feedback).toMatchObject({ version: 1, category: "unknown" });
        expect(out.text).toMatch(/[一-龥]/);
        expect(out.text).toContain("下一步");
        expect(out.wire).not.toContain(FEEDBACK_CANARY);
        expect(out.wire).not.toContain("SELECT password");
        expect(out.headers.get("content-type")).toContain("application/json");
        expect(Number(out.headers.get("content-length"))).toBe(Buffer.byteLength(out.wire));
        expect(out.headers.has("transfer-encoding")).toBe(false);
        expect(seen.filter((s) => s.toolName === "sl_read_source")).toHaveLength(1);
      } finally { await proxy.close(); }
    }
  );
});

describe("REQ-0183 review regressions", () => {
  const overlayFile = () => path.join(projectRoot, "semantic-layer/mysql-aliyun/superstore_orders.yaml");
  const detailArgs = { connectionId: "mysql-aliyun", dimensions: [{ field: "superstore_orders.region" }], limit: 10 };
  const ledger = () => ({
    ["mysql-aliyun\0dataforai\0superstore_orders"]: JSON.stringify({
      version: 1,
      source: { connectionId: "mysql-aliyun", schema: "dataforai", sourceName: "superstore_orders" },
      excluded_columns: ["secret"]
    })
  });

  it("uses activated bytes after the author overlay changes without activation", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      await writeFile(overlayFile(), "name: superstore_orders\ngrain: [region]\n");
      const out = await call(proxy.port, TOKEN_A, "unpublished-grain", "lucy_query", detailArgs);
      expect(out.text).not.toContain("Access denied");
      const forwarded = seen.find((s) => s.toolName === "sl_query")?.args as { dimensions: Array<{ field: string }> };
      expect(forwarded.dimensions.map((d) => d.field)).toContain("superstore_orders.row_id");
    } finally { await proxy.close(); }
  });

  it("does not turn proof/blob loss into a disk fallback", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      await rm(path.join(projectRoot, ".ktx-ui/publish-workbench/blobs"), { recursive: true });
      const out = await call(proxy.port, TOKEN_A, "blob-loss", "lucy_query", detailArgs);
      expect(out.data?.detail_reason).toBe("definition_or_generation_unavailable");
      expect(out.data?.feedback).toMatchObject({ category: "governance" });
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("rejects a generation stopped during planning before executing", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    const authority = await import("../publish-authority.js");
    const readBytes = authority.readVerifiedCoveredBytes;
    const spy = vi.spyOn(authority, "readVerifiedCoveredBytes").mockImplementation(async (...args) => {
      const bytes = await readBytes(...args);
      const file = path.join(projectRoot, ".ktx-ui/field-exposure/serving-generation.json");
      const state = JSON.parse(await readFile(file, "utf8"));
      await writeFile(file, JSON.stringify({ ...state, admissionMode: "STOP_ADMISSION" }));
      return bytes;
    });
    try {
      const out = await call(proxy.port, TOKEN_A, "generation-stopped", "lucy_query", detailArgs);
      expect(out.data?.detail_reason).toBe("definition_or_generation_unavailable");
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally { spy.mockRestore(); await proxy.close(); }
  });

  it.each([[123], ["row_id", 123], ["row_id", ""], ["row_id", "bad.column"], ["unknown_column"]])(
    "rejects the whole invalid grain %j without fallback or key truncation", async (...columns) => {
      await writeFile(overlayFile(), `name: superstore_orders\ngrain: ${JSON.stringify(columns)}\n`);
      const seen: Seen[] = [];
      const proxy = await startProxy(seen);
      try {
        const out = await call(proxy.port, TOKEN_A, "invalid-grain", "lucy_query", detailArgs);
        expect(out.data?.detail_reason).toBe("definition_invalid");
        expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
      } finally { await proxy.close(); }
    }
  );

  it("returns structured failure without recommending unauthorized tools when proof is absent", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, { publish: false });
    try {
      const out = await call(proxy.port, TOKEN_A, "missing-proof", "lucy_query", detailArgs);
      // REQ-0212 §2.2: baseline_missing with proven source-level pending changes maps to index_not_synced.
      expect(out.data?.detail_reason).toBe("index_not_synced");
      expect(out.text).not.toMatch(/^Access denied/);
      expect(out.data?.feedback).toMatchObject({ category: "governance" });
      expect(out.data?.recovery).toMatchObject({
        owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed"
      });
      const row = await auditRow("missing-proof");
      expect((out.data?.recovery as { traceId: string }).traceId).toBe(row.trace_id);
      const next = out.data?.next_step as { action: string; calls: Array<{ tool: string }> };
      expect(next.action).toBe("contact_governance");
      expect(next.calls).toEqual([]);
      expect(JSON.stringify(out)).not.toContain("lucy_explain_query");
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("checks newly injected hidden grain without revealing its field name", async () => {
    await writeFile(overlayFile(), "name: superstore_orders\ngrain: [secret]\n");
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, { ledgers: ledger() });
    try {
      const out = await call(proxy.port, TOKEN_A, "hidden-grain", "lucy_query", detailArgs);
      expect(out.data?.detail_reason).toBe("grain_not_exposed");
      expect(out.data?.feedback).toMatchObject({ category: "authorization" });
      expect(out.data?.recovery).toBeUndefined();
      expect(JSON.stringify(out)).not.toContain("secret");
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("keeps dotted forced-policy values literal under column trimming, query/explain agree", async () => {
    await writeFile(path.join(projectRoot, "ktx.yaml"), `connections:
  mysql-aliyun:
    driver: mysql
    enabled_tables: [dataforai.superstore_orders]
`);
    await writeFile(path.join(projectRoot, "webui/config/access.yaml"), `roles:
  scoped:
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: tenant.example
      tools: [lucy_query, lucy_explain_query]
users:
  - id: agent_a
    enabled: true
    role: scoped
    tokens:
      - hash: "${hash(TOKEN_A)}"
        label: a
        created: 2026-09-22
defaults:
  deny_tools: []
`);
    const seen: Seen[] = [];
    const proxy = await startProxy(seen, { ledgers: ledger() });
    try {
      const out = await call(proxy.port, TOKEN_A, "policy-literal", "lucy_query", detailArgs);
      expect(out.text).not.toMatch(/Access denied|Invalid arguments/);
      const upstream = seen.filter((s) => s.toolName === "sl_query");
      expect(upstream).toHaveLength(1);
      expect(JSON.stringify(upstream[0].args)).toContain("tenant.example");
      const explained = await call(proxy.port, TOKEN_A, "policy-explain", "lucy_explain_query", detailArgs);
      expect(JSON.parse(explained.text).detailPlanning).toMatchObject({ available: true, grainOrigin: "governed_overlay" });
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(1);
    } finally { await proxy.close(); }
  });
});

describe("SC-05 必然被拒的形状在转发前返回", () => {
  it("无成形拉数要素且缺 measures 时只提示当前会话的查询名，不访问上游", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      // P1-89 §2.4：仅「无 dimensions/filters/segments」的缺 measures 仍硬拒；
      // dims-only／measures-empty+dims 走拉数逃生，见下一用例。
      const shapes: Array<[string, unknown]> = [
        ["source-only", { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }],
        ["bare-connection", { connectionId: "mysql-aliyun" }],
        ["bare-empty-measures", { connectionId: "mysql-aliyun", measures: [] }]
      ];
      for (const [id, args] of shapes) {
        const out = await call(proxy.port, TOKEN_A, `s05-${id}`, "lucy_query", args);
        expect(out.text).toContain("data_query_run");
        expect(out.text).not.toContain("lucy_query");
        expect(out.text).toContain("measures");
        expect(out.text).not.toContain("sl_query");
        const row = await auditRow(`s05-${id}`);
        expect(row.error_category).toBe("client_schema_failure");
      }
      const legacy = await call(proxy.port, TOKEN_A, "legacy-empty", "lucy_query",
        { connectionId: "mysql-aliyun", measures: [] }, "legacy-session", "legacy");
      expect(legacy.text).toContain("lucy_query");
      expect(legacy.text).not.toContain("data_query_run");
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });

  it("REQ-0124 真明细：dims-only／空 measures+dims 走 grain 行投影后转发上游", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const shapes: Array<[string, unknown]> = [
        ["dims-only", { connectionId: "mysql-aliyun", dimensions: [{ field: "superstore_orders.region" }] }],
        ["measures-empty", { connectionId: "mysql-aliyun", measures: [], dimensions: [{ field: "superstore_orders.region" }] }]
      ];
      for (const [id, args] of shapes) {
        const out = await call(proxy.port, TOKEN_A, `s05-detail-${id}`, "lucy_query", args);
        expect(out.text).not.toContain("measures_required");
        expect(out.text).not.toContain("detail_true_rows_unavailable");
        expect(out.text).not.toContain("Invalid arguments");
      }
      const upstream = seen.filter((s) => s.toolName === "sl_query");
      expect(upstream.length).toBe(2);
      for (const callSeen of upstream) {
        const args = callSeen.args as { measures?: unknown[]; dimensions?: Array<{ field?: string }> } | undefined;
        const measures = args?.measures;
        expect(Array.isArray(measures) && measures.length).toBeTruthy();
        const first = measures![0] as { expr?: string; name?: string };
        expect(first.name).toBe("_detail_row_count");
        expect(String(first.expr)).toContain("count(superstore_orders.row_id)");
        const dimFields = (args?.dimensions ?? []).map((d) => d.field);
        expect(dimFields).toContain("superstore_orders.row_id");
        expect(dimFields).toContain("superstore_orders.region");
      }
    } finally {
      await proxy.close();
    }
  });

  it("REQ-0124 D5：兼容开关打开时恢复按用户维 technical_projection", async () => {
    process.env.LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION = "1";
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(
        proxy.port,
        TOKEN_A,
        "s05-detail-legacy",
        "lucy_query",
        { connectionId: "mysql-aliyun", dimensions: [{ field: "superstore_orders.region" }] }
      );
      expect(out.text).not.toContain("measures_required");
      const upstream = seen.filter((s) => s.toolName === "sl_query");
      expect(upstream.length).toBe(1);
      const measures = (upstream[0]!.args as { measures?: unknown[] }).measures;
      const first = measures![0] as { expr?: string; name?: string };
      expect(first.name).toBe("_detail_row_count");
      expect(String(first.expr)).toContain("count(superstore_orders.region)");
    } finally {
      await proxy.close();
      delete process.env.LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION;
    }
  });

  it("REQ-0124／REQ-0183 SC-G05：真无 grain（无 overlay 且 schema 无主键）fail-closed", async () => {
    await rm(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"), { force: true });
    await writeFile(path.join(projectRoot, "semantic-layer/mysql-aliyun/_schema/dataforai.yaml"),
      "tables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n    columns: []\n");
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(
        proxy.port,
        TOKEN_A,
        "s05-detail-no-grain",
        "lucy_query",
        { connectionId: "mysql-aliyun", dimensions: [{ field: "superstore_orders.region" }] }
      );
      expect(out.data?.reason).toBe("detail_true_rows_unavailable");
      expect(out.data?.feedback).toMatchObject({ category: "governance" });
      expect(out.data?.detail_reason).toBe("no_grain");
      expect(out.data?.recovery).toMatchObject({
        owner: "governance", action: "handoff", phase: "planning", executionStatus: "not_executed"
      });
      const next = out.data?.next_step as { calls: Array<{ tool: string }> };
      expect(next.calls.map((c) => c.tool)).toEqual(["data_schema_get"]);
      expect(JSON.stringify(out)).not.toContain("lucy_explain_query");
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
      const row = await auditRow("s05-detail-no-grain");
      expect(row.error_category).toBe("client_schema_failure");
    } finally {
      await proxy.close();
    }
  });

  it("REQ-0183 SC-G01：无 overlay 时回退 manifest 主键 grain 并转发上游", async () => {
    await rm(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"), { force: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: row_id
        type: string
        pk: true
      - name: region
        type: string
`,
      "utf8"
    );
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(
        proxy.port,
        TOKEN_A,
        "s05-detail-manifest-pk",
        "lucy_query",
        { connectionId: "mysql-aliyun", dimensions: [{ field: "superstore_orders.region" }] }
      );
      expect(out.text).not.toContain("detail_true_rows_unavailable");
      expect(out.text).not.toContain("Invalid arguments");
      const upstream = seen.filter((s) => s.toolName === "sl_query");
      expect(upstream.length).toBe(1);
      const args = upstream[0]!.args as { measures?: unknown[]; dimensions?: Array<{ field?: string }> };
      const first = args.measures![0] as { expr?: string; name?: string };
      expect(first.name).toBe("_detail_row_count");
      expect(String(first.expr)).toContain("count(superstore_orders.row_id)");
      const dimFields = (args.dimensions ?? []).map((d) => d.field);
      expect(dimFields).toContain("superstore_orders.row_id");
      expect(dimFields).toContain("superstore_orders.region");
    } finally {
      await proxy.close();
    }
  });

  it("REQ-0183 SC-G07：无主键仅全列时诚实拒绝 row_identity_unproven", async () => {
    await rm(path.join(projectRoot, "semantic-layer", "mysql-aliyun", "superstore_orders.yaml"), { force: true });
    await writeFile(
      path.join(projectRoot, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"),
      `tables:
  superstore_orders:
    table: dataforai.superstore_orders
    columns:
      - name: region
        type: string
      - name: sales
        type: number
`,
      "utf8"
    );
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(
        proxy.port,
        TOKEN_A,
        "s05-detail-unproven",
        "lucy_query",
        { connectionId: "mysql-aliyun", dimensions: [{ field: "superstore_orders.region" }] }
      );
      expect(out.data?.reason).toBe("detail_true_rows_unavailable");
      expect(out.data?.feedback).toMatchObject({ category: "governance" });
      expect(out.data?.detail_reason).toBe("row_identity_unproven");
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });

  it("P1-89 D11 回退：REQUIRE_BUSINESS_MEASURES 开启时 dims-only 仍拒", async () => {
    const prev = process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
    process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES = "1";
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(
        proxy.port,
        TOKEN_A,
        "s05-require-measures",
        "lucy_query",
        { connectionId: "mysql-aliyun", dimensions: [{ field: "superstore_orders.region" }] }
      );
      expect(out.text).toContain("measures");
      expect(out.text).not.toContain("sl_query");
      expect(seen.filter((s) => s.toolName === "sl_query")).toHaveLength(0);
      const row = await auditRow("s05-require-measures");
      expect(row.error_category).toBe("client_schema_failure");
    } finally {
      await proxy.close();
      if (prev === undefined) delete process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
      else process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES = prev;
    }
  });

  it("对照：合法形状（measures 字符串／表达式对象）仍转发上游", async () => {
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const a = await call(proxy.port, TOKEN_A, "s05-ok-1", "lucy_query", VALID_QUERY);
      expect(a.text).not.toContain("Invalid arguments");
      const b = await call(proxy.port, TOKEN_A, "s05-ok-2", "lucy_query", {
        connectionId: "mysql-aliyun",
        measures: [{ expr: "sum(superstore_orders.sales)", name: "sales" }],
        sourceName: "superstore_orders"
      });
      expect(b.text).not.toContain("Invalid arguments");
      expect(seen.filter((s) => s.toolName === "sl_query").length).toBe(2);
    } finally {
      await proxy.close();
    }
  });
});

describe("SC-04 未知工具名", () => {
  it("无入参与带合法数据面入参都进入 tool_unclassified，清单只含本身份可见工具", async () => {
    const proxy = await startProxy();
    try {
      const realA = await listTools(proxy.port, TOKEN_A);
      const realB = await listTools(proxy.port, TOKEN_B);
      const bare = await call(proxy.port, TOKEN_A, "s04-bare", "lucy_frobnicate");
      const withArgs = await call(proxy.port, TOKEN_A, "s04-args", "lucy_frobnicate", VALID_QUERY);
      for (const [id, out] of [["s04-bare", bare], ["s04-args", withArgs]] as const) {
        expect(out.data?.reason).toBe("tool_unclassified");
        expect(out.data?.feedback).toMatchObject({ category: "input" });
        expect(out.text).toContain("不要猜测工具名");
        expect(out.wire).not.toContain("lucy_frobnicate");
        const row = await auditRow(id);
        expect(row.decision_reason).toBe("tool_unclassified:unrecognized_tool");
        expect(JSON.stringify(row)).not.toContain("lucy_frobnicate");
      }
      const namesA = (bare.data?.availableTools ?? []) as string[];
      const outB = await call(proxy.port, TOKEN_B, "s04-b", "lucy_frobnicate");
      const namesB = (outB.data?.availableTools ?? []) as string[];
      expect(namesA).toEqual(expect.arrayContaining(["data_query_run", "data_catalog_list"]));
      expect(namesB).not.toContain("data_query_run");
      expect(namesB).toContain("data_schema_get");
      // 清单＝同一身份真实 tools/list 的名称集合。
      expect(namesA).toEqual([...realA].sort());
      expect(namesB).toEqual([...realB].sort());
      for (const forbidden of ["sl_query", "sl_read_source", "sql_execution", "memory_ingest"]) {
        expect(namesA).not.toContain(forbidden);
        expect(namesB).not.toContain(forbidden);
        expect(bare.text).not.toContain(forbidden);
      }
    } finally {
      await proxy.close();
    }
  });
});

describe("SC-06 重复被拒与指纹", () => {
  it("同身份同会话原样重提：第二次带「请勿原样重试」；键序／别名变化仍视为相同；语义不同或他人不提示", async () => {
    const proxy = await startProxy();
    try {
      // 须用仍会 client_schema_failure 的形状（无 dimensions/filters/segments 的空 measures）；
      // dims-only 已按 P1-89 拉数逃生成交，不能再作拒绝指纹夹具。
      const base = { connectionId: "mysql-aliyun", measures: [] as unknown[] };
      const first = await call(proxy.port, TOKEN_A, "s06-1", "lucy_query", base);
      expect(first.text).not.toMatch(/rejected/i);
      expect(first.text).toContain("measures");
      await auditRow("s06-1");

      const second = await call(proxy.port, TOKEN_A, "s06-2", "lucy_query", base);
      expect(second.text).toMatch(/Do not retry it unchanged/);

      // 键序不同 → 同一指纹。
      const reordered = await call(proxy.port, TOKEN_A, "s06-3", "lucy_query", {
        measures: [], connectionId: "mysql-aliyun"
      });
      expect(reordered.text).toMatch(/Do not retry it unchanged/);

      // 语义不同的请求（多了 limit）不提示。
      const different = await call(proxy.port, TOKEN_A, "s06-4", "lucy_query", { ...base, limit: 5 });
      expect(different.text).not.toMatch(/Do not retry it unchanged/);

      // 不同身份不互相提示。
      const other = await call(proxy.port, TOKEN_B, "s06-5", "lucy_query", base);
      expect(other.text).not.toMatch(/Do not retry it unchanged/);

      // 不同下游会话作用域不提示。
      const otherSession = await call(proxy.port, TOKEN_A, "s06-6", "lucy_query", base, "sess-2");
      expect(otherSession.text).not.toMatch(/Do not retry it unchanged/);

      // 审计列：版本前缀、与公开 SHA-256(canonical) 不同、同输入同值、不同输入不同值。
      const r1 = String((await auditRow("s06-1")).rejection_fingerprint);
      const r2 = String((await auditRow("s06-2")).rejection_fingerprint);
      const r3 = String((await auditRow("s06-3")).rejection_fingerprint);
      const r4 = String((await auditRow("s06-4")).rejection_fingerprint);
      expect(r1).toMatch(/^rf1:[0-9a-f]{16}$/);
      expect(r2).toBe(r1);
      expect(r3).toBe(r1);
      expect(r4).not.toBe(r1);
      const { canonicalJson } = await import("../proxy/rejection-guard");
      const plain = createHash("sha256").update(canonicalJson(base)).digest("hex").slice(0, 16);
      expect(r1).not.toBe(`rf1:${plain}`);
    } finally {
      await proxy.close();
    }
  });
});

describe("REQ-0236 execution recovery", () => {
  const detailArgs = { connectionId: "mysql-aliyun", dimensions: [{ field: "superstore_orders.region" }], limit: 10 };

  async function callForRecovery(port: number, id: string) {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_A}`, "mcp-session-id": "sess-1" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "lucy_query", arguments: detailArgs } })
    });
    type FailureData = { reason?: string; recovery?: { executionStatus: string; traceId: string } } | string;
    return await res.json() as { error?: { data?: FailureData }; result?: { data?: FailureData } };
  }

  it.each([
    { mode: "drop", expected: "unknown" },
    { mode: "truncated", expected: "unknown" },
    { mode: "null", expected: "unknown" },
    { mode: "status504", expected: "unknown" },
    { mode: "refused", expected: "not_executed" }
  ] as const)("marks $mode as $expected using upstream observations", async ({ mode, expected }) => {
    const proxy = await startProxy([], { upstreamMode: mode });
    try {
      const id = `upstream-${mode}`;
      const rpc = await callForRecovery(proxy.port, id);
      const data = rpc.error?.data ?? rpc.result?.data;
      const row = await auditRow(id);
      expect(data).toMatchObject({ recovery: { executionStatus: expected, traceId: row.trace_id } });
      if (mode === "truncated" || mode === "null") expect(data).toMatchObject({ feedback: { category: "unknown" } });
    } finally { await proxy.close(); }
  });

  it("keeps the scalar data type while replacing untrusted diagnostic text", async () => {
    const proxy = await startProxy([], { upstreamMode: "legacy-error" });
    try {
      const rpc = await callForRecovery(proxy.port, "upstream-legacy-error");
      expect(typeof rpc.error?.data).toBe("string");
      expect(rpc.error?.data).toBe("上游未提供可安全展示的诊断信息。");
      expect(JSON.stringify(rpc)).not.toContain("legacy diagnostic");
    } finally { await proxy.close(); }
  });

  it("marks a parsed upstream rejection as failed", async () => {
    const proxy = await startProxy([], { upstreamMode: "status500" });
    try {
      const res = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_A}`, "mcp-session-id": "sess-1" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "upstream-500", method: "tools/call", params: { name: "lucy_query", arguments: detailArgs } })
      });
      const body = await res.json() as { error?: { data?: { recovery?: { executionStatus: string; traceId: string } } } };
      expect(body.error?.data?.recovery).toMatchObject({
        owner: "operations", action: "retry_same_request", phase: "executing", executionStatus: "failed"
      });
      const row = await auditRow("upstream-500");
      expect(body.error?.data?.recovery?.traceId).toBe(row.trace_id);
    } finally { await proxy.close(); }
  });

  it("marks an upstream timeout as unknown", async () => {
    process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS = "200";
    const proxy = await startProxy([], { upstreamMode: "hang" });
    try {
      const res = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_A}`, "mcp-session-id": "sess-1" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "upstream-hang", method: "tools/call", params: { name: "lucy_query", arguments: detailArgs } })
      });
      const body = await res.json() as { error?: { data?: { reason?: string; recovery?: { executionStatus: string } } } };
      expect(body.error?.data?.reason).toBe("source_timeout");
      expect(body.error?.data?.recovery).toMatchObject({ executionStatus: "unknown", phase: "executing" });
    } finally {
      delete process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS;
      await proxy.close();
    }
  }, 10000);
});
