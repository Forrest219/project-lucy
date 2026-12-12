import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "circuit-test-token";
const HASH = "sha256:" + createHash("sha256").update(TOKEN).digest("hex");
const ENV_KEYS = ["KTX_PROJECT_ROOT", "LUCY_AUDIT_DB", "KTX_INTERNAL_TOKEN", "LUCY_CONTENT_ROOT",
  "LUCY_PROXY_UPSTREAM_HOST", "LUCY_PROXY_UPSTREAM_PORT", "LUCY_QUESTION_BUDGET"] as const;
let saved: Record<string, string | undefined>;
let root: string;
let activeFixture: Awaited<ReturnType<typeof startFixture>> | undefined;
let fixtureAnswer: () => MockResult;

beforeEach(async () => {
  vi.resetModules();
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-circuit-test-"));
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_AUDIT_DB = path.join(root, "audit.sqlite");
  process.env.KTX_INTERNAL_TOKEN = "circuit-internal-token";
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_QUESTION_BUDGET = "off";
  await mkdir(path.join(root, "webui/config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer/mysql-aliyun/_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n");
  await writeFile(path.join(root, "webui/config/access.yaml"), `users:
  - id: circuit_agent
    name: Circuit Agent
    enabled: true
    tokens:
      - hash: "${HASH}"
        label: circuit-test
        created: 2026-12-12
    allow:
      connections: [mysql-aliyun]
      tables: [dataforai.superstore_orders]
      tools: [lucy_query, lucy_read_source]
defaults:
  deny_tools: []
`);
  await writeFile(path.join(root, "semantic-layer/mysql-aliyun/_schema/dataforai.yaml"),
    "tables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n");
  fixtureAnswer = () => ({ status: 200, payload: successResult() });
  // The proxy captures the upstream endpoint during import. Keep each fresh
  // module graph after resetModules, but pay cold transformation/startup in
  // fixture setup, outside the unchanged 5s behavioral test deadline.
  activeFixture = await startFixture(() => fixtureAnswer());
}, 20_000);

afterEach(async () => {
  await activeFixture?.close();
  activeFixture = undefined;
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  await rm(root, { recursive: true, force: true });
});

type MockResult = { status: number; payload: Record<string, unknown>; sse?: boolean };
async function fixture(answer: () => MockResult) {
  if (!activeFixture) throw new Error("circuit fixture setup did not complete");
  fixtureAnswer = answer;
  return activeFixture;
}

async function startFixture(answer: () => MockResult) {
  let hits = 0;
  const upstream = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    if (body.method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "circuit-session" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {
        protocolVersion: "2024-11-05", serverInfo: { name: "ktx", version: "0" }, capabilities: { tools: {} }
      } }));
      return;
    }
    if (body.method === "notifications/initialized") { res.writeHead(202); res.end(); return; }
    hits += 1;
    const result = answer();
    res.writeHead(result.status, { "content-type": result.sse ? "text/event-stream" : "application/json" });
    const wire = JSON.stringify({ jsonrpc: "2.0", id: body.id, ...result.payload });
    res.end(result.sse ? `event: message\ndata: ${wire}\n\n` : wire);
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const port = (server.address() as AddressInfo).port;
  const close = (value: Server) => new Promise<void>((resolve) => value.close(() => resolve()));
  let closed = false;
  return {
    hits: () => hits,
    query: async (id: string): Promise<any> => {
      const response = await fetch(`http://${host}:${port}/mcp`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: {
          name: "lucy_query", arguments: { connectionId: "mysql-aliyun",
            measures: ["superstore_orders.sales"], dimensions: [{ field: "superstore_orders.region" }] }
        } })
      });
      return response.json();
    },
    close: async () => {
      if (closed) return;
      closed = true;
      await close(server);
      await close(upstream);
    }
  };
}

async function seedHalfOpen() {
  const { getConnectionCircuitBreaker } = await import("../proxy/connection-circuit-breaker");
  const breaker = getConnectionCircuitBreaker();
  for (let i = 0; i < 5; i += 1) breaker.recordFailure("mysql-aliyun", Date.now() - 20_000 + i);
  return breaker;
}

function successResult(): Record<string, unknown> {
  return { result: { content: [{ type: "text", text: JSON.stringify({
    rows: [{ region: "timeout aborted ECONNRESET", sales: 1 }], truncated: false
  }) }] } };
}

describe("REQ-0208 circuit proxy settlement", () => {
  it.each([[504, false, "rpc"], [200, false, "rpc"], [200, false, "tool"], [200, true, "tool"]] as const)(
    "opens on structured %i timeout (SSE=%s, carrier=%s)", async (status, sse, carrier) => {
      const app = await fixture(() => ({ status, sse, payload: carrier === "rpc"
        ? { error: { code: -32000, message: "gateway timeout", data: { reason: "gateway_timeout" } } }
        : { result: { isError: true, content: [{ type: "text", text: "connection aborted" }] } }
      }));
      try {
        for (let i = 0; i < 5; i += 1) await app.query(`fail-${i}`);
        expect((await app.query("sixth")).result?.data?.reason).toBe("source_circuit_open");
        expect(app.hits()).toBe(5);
      } finally { await app.close(); }
    }
  );

  it("keeps successful row words out of the failure counter", async () => {
    const app = await fixture(() => ({ status: 200, payload: successResult() }));
    try {
      for (let i = 0; i < 6; i += 1) {
        expect((await app.query(`success-${i}`)).result?.data?.reason).not.toBe("source_circuit_open");
      }
      expect(app.hits()).toBe(6);
    } finally { await app.close(); }
  });

  it("releases a capacity-denied half-open probe before replying, then succeeds", async () => {
    const app = await fixture(() => ({ status: 200, payload: successResult() }));
    try {
      const { getMcpExecutionCapacity } = await import("../runtime/mcp-execution-capacity");
      const capacity = getMcpExecutionCapacity();
      capacity.configure({ token: 8, agent: 1, connection: 2, global: 4 });
      const held = capacity.tryAcquire({ agentId: "circuit_agent", tokenKey: "held", connectionId: "other", enforceToken: true });
      expect(held.allowed).toBe(true);
      const breaker = await seedHalfOpen();
      try {
        expect((await app.query("local-denial")).result?.data?.reason).toBe("question_budget_concurrency_exceeded");
        expect(breaker.snapshot()["mysql-aliyun"]?.halfOpen).toBe(false);
      } finally { if (held.allowed) held.lease.release(); }
      const retry = await app.query("retry");
      expect(retry.result?.isError).not.toBe(true);
      expect(retry.error).toBeUndefined();
      expect(app.hits()).toBe(1);
      await vi.waitFor(() => expect(capacity.snapshot().global.active).toBe(0));
      expect(breaker.snapshot()).toEqual({});
    } finally { await app.close(); }
  });

  it("closes a half-open circuit on a complete business error", async () => {
    const app = await fixture(() => ({ status: 200, payload: {
      result: { isError: true, content: [{ type: "text", text: "syntax error near SELECT" }] }
    } }));
    try {
      const breaker = await seedHalfOpen();
      expect((await app.query("business-error")).result?.isError).toBe(true);
      expect(breaker.snapshot()).toEqual({});
    } finally { await app.close(); }
  });

  it.each([["hive_compile_unavailable", 0], ["hive_jdbc_canceled", 1]] as const)(
    "releases a Hive half-open probe on %s instead of proving source health", async (reason, jdbcInvokeCount) => {
      const app = await fixture(() => ({ status: 200, payload: successResult() }));
      const hive = await import("../hive/proxy-hook.js");
      const spy = vi.spyOn(hive, "resolveAndMaybeServeHiveTool").mockResolvedValue({
        action: "serve_hive", connection: { id: "mysql-aliyun" }, response: {
          handled: true, result: null, payload: { ok: false, reason, jdbcInvokeCount, dialect: "hive" }
        }
      } as never);
      try {
        const breaker = await seedHalfOpen();
        expect((await app.query("hive-no-probe")).result?.isError).toBe(true);
        expect(breaker.snapshot()["mysql-aliyun"]).toMatchObject({ halfOpen: false });
        expect(app.hits()).toBe(0);
        spy.mockRestore();
        expect((await app.query("retry-after-hive")).result?.isError).not.toBe(true);
        expect(app.hits()).toBe(1);
        expect(breaker.snapshot()).toEqual({});
      } finally { spy.mockRestore(); await app.close(); }
    }
  );

  it("counts an executed Hive timeout once per request", async () => {
    const app = await fixture(() => ({ status: 200, payload: successResult() }));
    const hive = await import("../hive/proxy-hook.js");
    const spy = vi.spyOn(hive, "resolveAndMaybeServeHiveTool").mockResolvedValue({
      action: "serve_hive", connection: { id: "mysql-aliyun" }, response: {
        handled: true, result: null, payload: { ok: false, reason: "hive_jdbc_timeout", jdbcInvokeCount: 1, dialect: "hive" }
      }
    } as never);
    try {
      for (let i = 0; i < 5; i += 1) await app.query(`hive-timeout-${i}`);
      expect((await app.query("sixth-hive-timeout")).result?.data?.reason).toBe("source_circuit_open");
      expect(spy).toHaveBeenCalledTimes(5);
      expect(app.hits()).toBe(0);
    } finally { spy.mockRestore(); await app.close(); }
  });
});
