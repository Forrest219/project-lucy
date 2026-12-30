import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ─── Fixtures ────────────────────────────────────────────────────────────────
//
// KTX rejects session traffic that arrives before `initialize` with a plain-text
// 400. These tests cover the session half of that failure:
//
//   P1 — the gateway holds the KTX session, so a client that does not retain
//        `Mcp-Session-Id` still reaches KTX-bound tools.
//   P2 — non-conformant clients are measurable in the audit trail, a refusal
//        says which side must fix what, and tool availability does not depend on
//        whether a tool happens to be served locally or upstream.
//
// The response-shape half lives in `mcp-proxy-upstream-failure.test.ts`.

const TOKEN = "upstream-session-token";
const INTERNAL_TOKEN = "upstream-session-internal-token";
const SESSION_REQUIRED_BODY = "MCP initialize request is required before session traffic.";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: session_agent
    name: Session Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: session-token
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
        - sl_read_source
        - sl_query
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
`;

type UpstreamRequest = {
  method: string;
  rpcMethod?: string;
  toolName?: string;
  sessionId?: string;
  body: Record<string, unknown> | undefined;
};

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
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_AUDIT_DB",
  "KTX_INTERNAL_TOKEN",
  "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT",
  "LUCY_ENABLE_UPSTREAM_SESSION_KEEPALIVE",
  "LUCY_CONTENT_ROOT"
] as const;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-upstream-session-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML, "utf8");
  return root;
}

async function waitForAuditRow(requestId: string, timeoutMs = 2000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT * FROM access_log WHERE request_id = ?").get(requestId) as Record<string, unknown> | undefined;
      if (row) return row;
    } catch {
      // table may not exist until the first write lands
    } finally {
      db.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found for request_id=${requestId}`);
}

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await makeProject();
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_CONTENT_ROOT = ".";
  delete process.env.LUCY_ENABLE_UPSTREAM_SESSION_KEEPALIVE;
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
});

/** Spin up a mock KTX upstream + a Lucy proxy on a fresh pair of ports. */
async function startProxy(
  upstreamHandler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void,
  options: import("../proxy/mcp-proxy").BuildProxyOptions = {}
): Promise<{ upstream: Server; server: Server; proxyPort: number }> {
  const upstream = createServer(upstreamHandler);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy(options);
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return { upstream, server, proxyPort: (server.address() as AddressInfo).port };
}

async function closeAll(upstream: Server, server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
}

/** Records every upstream hit so tests can assert on injected session headers. */
function recordUpstream(seen: UpstreamRequest[], req: IncomingMessage, raw: string): Record<string, unknown> | undefined {
  let body: Record<string, unknown> | undefined;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    body = undefined;
  }
  seen.push({
    method: req.method ?? "",
    rpcMethod: body?.method as string | undefined,
    toolName: (body?.params as { name?: string } | undefined)?.name,
    sessionId: req.headers["mcp-session-id"] as string | undefined,
    body
  });
  return body;
}

function post(proxyPort: number, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, ...headers },
    body: JSON.stringify(body)
  });
}

function initializeBody(id: string): unknown {
  return {
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "scripted-client", version: "0.1" }
    }
  };
}

function lucyQueryBody(id: string): unknown {
  return {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: {
      name: "lucy_query",
      arguments: {
        connectionId: "mysql-aliyun",
        measures: ["superstore_orders.sales"],
        dimensions: [{ field: "superstore_orders.region" }]
      }
    }
  };
}

function okToolResult(id: unknown): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    result: { content: [{ type: "text", text: JSON.stringify({ rows: [{ region: "East", sales: 1 }], truncated: false }) }] }
  });
}

function okInitializeResult(id: unknown): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    result: {
      protocolVersion: "2024-11-05",
      serverInfo: { name: "ktx", version: "0.12.0" },
      capabilities: { tools: {} }
    }
  });
}

describe("P1 — the gateway holds the KTX transport session", () => {
  it.each([
    { initialized: false, accept: "text/event-stream" },
    { initialized: true, accept: "text/event-stream" },
    { initialized: true, accept: "application/json" },
    { initialized: true, accept: "text/event-stream", unrelated: true },
    { initialized: true, accept: "application/json", unrelated: true }
  ])("classifies GET 404 after restart or upstream loss (%o)", async ({ initialized, accept, unrelated = false }) => {
    let calls = 0;
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      if (req.method === "GET") {
        calls++;
        res.writeHead(404, { "content-type": "text/plain" });
        res.end(unrelated ? "Missing endpoint" : "Unknown MCP session: expired-test-session");
        return;
      }
      const body = JSON.parse(await readRequestBody(req));
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "expired-test-session" });
      res.end(okInitializeResult(body.id));
    });
    try {
      if (initialized) {
        const init = await post(proxyPort, initializeBody("before-expiry"));
        expect(init.status).toBe(200);
        await init.text();
      }
      const response = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        headers: { authorization: `Bearer ${TOKEN}`, accept, "mcp-session-id": "expired-test-session" }
      });
      expect(response.status).toBe(404);
      const text = await response.text();
      expect(text).not.toContain("expired-test-session");
      if (unrelated) expect(text).toBe("Missing endpoint");
      else expect(JSON.parse(text)).toMatchObject({
        code: "MCP_SESSION_EXPIRED", retryable: true, action: "reinitialize",
        error: { code: "MCP_SESSION_EXPIRED", sessionState: "expired_after_reload" }
      });
      expect(calls).toBe(initialized ? 1 : 0);
      expect(await waitForAuditRow("")).toMatchObject({ tool: "GET", outcome: "error" });
    } finally {
      await closeAll(upstream, server);
    }
  });

  it.each(["interrupted", "stalled"])("settles an %s GET 404 handshake exactly once", async mode => {
    const onOperationSettled = vi.fn();
    let closed = false;
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      if (req.method === "GET") {
        res.on("close", () => { closed = true; });
        res.writeHead(404, { "content-type": "text/plain" });
        res.write("Unknown MCP session: incomplete");
        if (mode === "interrupted") setTimeout(() => res.destroy(), 20);
        return;
      }
      const body = JSON.parse(await readRequestBody(req));
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "session-a" });
      res.end(okInitializeResult(body.id));
    }, { onOperationSettled, responseCommit: { wallClockMs: 400, maxBufferBytes: 65536 } });
    try {
      const init = await post(proxyPort, initializeBody("before-abort"));
      await init.text();
      await vi.waitFor(() => expect(onOperationSettled).toHaveBeenCalledTimes(1));
      onOperationSettled.mockClear();
      const response = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        headers: { authorization: `Bearer ${TOKEN}`, accept: "text/event-stream", "mcp-session-id": "session-a" },
        signal: AbortSignal.timeout(1800)
      });
      expect(response.status).toBe(mode === "interrupted" ? 502 : 504);
      expect(await response.text()).not.toContain("incomplete");
      await vi.waitFor(() => expect(closed).toBe(true));
      const row = await waitForAuditRow("");
      await vi.waitFor(() => expect(onOperationSettled).toHaveBeenCalledTimes(1));
      const store = await (await import("../security/instance")).getSecurityStore();
      if (!store.ok) throw new Error("security store unavailable");
      const events = store.value.listEventsByOperation(String(row.operation_id));
      if (!events.ok) throw new Error("missing GET audit trail");
      expect(events.value.map(event => event.phase).filter(phase => phase !== "received")).toEqual(
        mode === "interrupted"
          ? ["request_admitted", "response_prepared", "response_delivered"]
          : ["request_admitted", "response_failed"]
      );
      expect(onOperationSettled).toHaveBeenCalledTimes(1);
    } finally {
      upstream.closeAllConnections();
      await closeAll(upstream, server);
    }
  });

  it("supplies the held session for a client that never returns Mcp-Session-Id", async () => {
    const seen: UpstreamRequest[] = [];
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = recordUpstream(seen, req, await readRequestBody(req));
      if (body?.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-session-1" });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (!req.headers["mcp-session-id"]) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(SESSION_REQUIRED_BODY);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(okToolResult(body?.id));
    });

    try {
      const initRes = await post(proxyPort, initializeBody("p1-init"));
      expect(initRes.status).toBe(200);

      // Catalog is served locally, so it never depended on the session — this is
      // the asymmetry that made the failure look like a database problem.
      const catalogRes = await post(proxyPort, {
        jsonrpc: "2.0",
        id: "p1-catalog",
        method: "tools/call",
        params: { name: "lucy_catalog", arguments: {} }
      });
      expect(catalogRes.status).toBe(200);
      expect((await catalogRes.json() as { result?: { isError?: boolean } }).result?.isError).not.toBe(true);

      // No `mcp-session-id` header, exactly like a scripted client that dropped it.
      const queryRes = await post(proxyPort, lucyQueryBody("p1-query"));
      expect(queryRes.status).toBe(200);
      const queryBody = await queryRes.json() as { error?: unknown; result?: { _meta?: { lucy?: { tool?: string } } } };
      expect(queryBody.error).toBeUndefined();
      expect(queryBody.result?._meta?.lucy?.tool).toBe("lucy_query");

      // The session KTX issued at initialize was replayed on the query.
      const upstreamQuery = seen.find((entry) => entry.toolName === "sl_query");
      expect(upstreamQuery?.sessionId).toBe("ktx-session-1");
      // No extra handshake was needed — one initialize, from the client.
      expect(seen.filter((entry) => entry.rpcMethod === "initialize")).toHaveLength(1);

      const audit = await waitForAuditRow("p1-query");
      expect(audit.outcome).toBe("ok");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("re-handshakes and retries once when the held session is no longer accepted", async () => {
    const seen: UpstreamRequest[] = [];
    let issuedSessions = 0;
    // Only the most recently issued session is accepted, simulating a KTX that
    // dropped the earlier one (restart, eviction, or a different worker).
    let acceptedSession = "";
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = recordUpstream(seen, req, await readRequestBody(req));
      if (body?.method === "initialize") {
        issuedSessions += 1;
        acceptedSession = `ktx-session-${issuedSessions}`;
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": acceptedSession });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (body?.method === "notifications/initialized") {
        res.writeHead(202, { "content-type": "application/json" });
        res.end("");
        return;
      }
      if (req.headers["mcp-session-id"] !== acceptedSession) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(SESSION_REQUIRED_BODY);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(okToolResult(body?.id));
    });

    try {
      await post(proxyPort, initializeBody("p1-recover-init"));
      expect(issuedSessions).toBe(1);

      // Invalidate session 1 upstream without telling the proxy.
      acceptedSession = "ktx-session-stale";

      const queryRes = await post(proxyPort, lucyQueryBody("p1-recover-query"));
      expect(queryRes.status).toBe(200);
      const queryBody = await queryRes.json() as { error?: unknown; result?: { _meta?: { lucy?: { tool?: string } } } };
      expect(queryBody.error).toBeUndefined();
      expect(queryBody.result?._meta?.lucy?.tool).toBe("lucy_query");

      // Two initializes: the client's, then the gateway's recovery handshake.
      const initializes = seen.filter((entry) => entry.rpcMethod === "initialize");
      expect(initializes).toHaveLength(2);
      const handshake = initializes[1];
      const handshakeParams = handshake.body?.params as Record<string, unknown> | undefined;
      // MCP requires all three; a partial initialize draws the same 400.
      expect(handshakeParams?.protocolVersion).toBeDefined();
      expect(handshakeParams?.capabilities).toBeDefined();
      expect((handshakeParams?.clientInfo as { name?: string } | undefined)?.name).toBe("semantic-mcp-gateway");
      expect(seen.some((entry) => entry.rpcMethod === "notifications/initialized")).toBe(true);

      // Exactly one retry: the refused attempt, then the one on the fresh session.
      const queryAttempts = seen.filter((entry) => entry.toolName === "sl_query");
      expect(queryAttempts).toHaveLength(2);
      expect(queryAttempts[0].sessionId).toBe("ktx-session-1");
      expect(queryAttempts[1].sessionId).toBe("ktx-session-2");

      const audit = await waitForAuditRow("p1-recover-query");
      expect(audit.outcome).toBe("ok");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("does not hold or inject a session when the kill switch is off", async () => {
    process.env.LUCY_ENABLE_UPSTREAM_SESSION_KEEPALIVE = "false";
    const seen: UpstreamRequest[] = [];
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = recordUpstream(seen, req, await readRequestBody(req));
      if (body?.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-session-1" });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (!req.headers["mcp-session-id"]) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(SESSION_REQUIRED_BODY);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(okToolResult(body?.id));
    });

    try {
      await post(proxyPort, initializeBody("p1-killswitch-init"));
      const queryRes = await post(proxyPort, lucyQueryBody("p1-killswitch-query"));

      // P0 still applies: the rejection is JSON-RPC, not raw text.
      expect(queryRes.status).toBe(200);
      const body = await queryRes.json() as { error?: { data?: Record<string, unknown> } };
      expect(body.error?.data?.reason).toBe("upstream_session_required");

      // No injected session and no recovery handshake.
      expect(seen.find((entry) => entry.toolName === "sl_query")?.sessionId).toBeUndefined();
      expect(seen.filter((entry) => entry.rpcMethod === "initialize")).toHaveLength(1);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it.each(["normal", "ready", "failed"] as const)("terminates the held session once via DELETE /mcp (switch %s)", async outcome => {
    const work = await import("../runtime/mcp-process-work.js");
    const seen: UpstreamRequest[] = [];
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = recordUpstream(seen, req, await readRequestBody(req));
      if (body?.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-session-1" });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (req.method === "DELETE") {
        res.writeHead(204, { "content-type": "application/json" });
        res.end("");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(okToolResult(body?.id));
    });

    let gate: ReturnType<typeof work.beginSharedIndexSwitch> | undefined;
    try {
      await post(proxyPort, initializeBody("p1-delete-init"));

      if (outcome !== "normal") gate = work.beginSharedIndexSwitch();
      const pending = fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${TOKEN}` }
      });
      if (gate && outcome !== "normal") {
        await vi.waitFor(() => expect(gate?.queued).toBe(1));
        expect(work.mcpRpcInFlightCount()).toBe(0);
        expect(seen.some(entry => entry.method === "DELETE")).toBe(false);
        gate.finish(outcome);
      }
      const deleteRes = await pending;
      if (outcome === "failed") {
        expect(deleteRes.status).toBe(503);
        expect(deleteRes.headers.has("retry-after")).toBe(true);
        expect(seen.some(entry => entry.method === "DELETE")).toBe(false);
        return;
      }
      expect(deleteRes.status).toBe(204);
      expect(seen.filter(entry => entry.method === "DELETE")).toHaveLength(1);
      // The terminated session is still forwarded so KTX can clean it up.
      expect(seen.find((entry) => entry.method === "DELETE")?.sessionId).toBe("ktx-session-1");

      await post(proxyPort, lucyQueryBody("p1-delete-query"));
      // Nothing cached after the DELETE, so no stale session is replayed.
      expect(seen.find((entry) => entry.toolName === "sl_query")?.sessionId).toBeUndefined();
    } finally {
      gate?.finish("failed");
      await closeAll(upstream, server);
    }
  });
});

describe("P2 — non-conformance is measurable, diagnosable, and cannot split the tool surface", () => {
  it("audits a recovered call as upstream_session_recovered so client non-conformance is countable", async () => {
    let acceptedSession = "";
    let issuedSessions = 0;
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const raw = await readRequestBody(req);
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      if (body.method === "initialize") {
        issuedSessions += 1;
        acceptedSession = `ktx-session-${issuedSessions}`;
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": acceptedSession });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (body.method === "notifications/initialized") {
        res.writeHead(202, { "content-type": "application/json" });
        res.end("");
        return;
      }
      if (req.headers["mcp-session-id"] !== acceptedSession) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(SESSION_REQUIRED_BODY);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(okToolResult(body.id));
    });

    try {
      await post(proxyPort, initializeBody("p2-recovered-init"));
      acceptedSession = "ktx-session-stale";

      const queryRes = await post(proxyPort, lucyQueryBody("p2-recovered-query"));
      expect((await queryRes.json() as { error?: unknown }).error).toBeUndefined();

      // The call succeeded, so outcome stays ok — but the reason records that the
      // transport session had to be rebuilt, which is what makes the rate of
      // non-conformant clients countable in access_log.
      const audit = await waitForAuditRow("p2-recovered-query");
      expect(audit.outcome).toBe("ok");
      expect(audit.decision_reason).toBe("upstream_session_recovered");
      const attempts = JSON.parse(String(audit.attempts)) as Array<Record<string, unknown>>;
      expect(attempts).toHaveLength(2);
      expect(attempts.every((attempt) => attempt.result === "sent")).toBe(true);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("keeps the real reason when a recovered call is then denied downstream", async () => {
    // A session note must never overwrite an actual policy or upstream verdict.
    let acceptedSession = "";
    let issuedSessions = 0;
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const raw = await readRequestBody(req);
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      if (body.method === "initialize") {
        issuedSessions += 1;
        acceptedSession = `ktx-session-${issuedSessions}`;
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": acceptedSession });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (body.method === "notifications/initialized") {
        res.writeHead(202, { "content-type": "application/json" });
        res.end("");
        return;
      }
      if (req.headers["mcp-session-id"] !== acceptedSession) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(SESSION_REQUIRED_BODY);
        return;
      }
      // Session is fine now; the tool itself reports an error.
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: body.id,
        error: { code: -32000, message: "semantic layer rejected the measure" }
      }));
    });

    try {
      await post(proxyPort, initializeBody("p2-reason-init"));
      acceptedSession = "ktx-session-stale";

      await post(proxyPort, lucyQueryBody("p2-reason-query"));

      const audit = await waitForAuditRow("p2-reason-query");
      expect(audit.outcome).toBe("error");
      expect(audit.decision_reason).toBe("upstream_error");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("tells a stuck client which side is missing the session header", async () => {
    // Refuses everything, so recovery cannot succeed and the client sees the error.
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(400, { "content-type": "text/plain" });
      res.end(SESSION_REQUIRED_BODY);
    });

    try {
      const noHeader = await post(proxyPort, lucyQueryBody("p2-diag-no-header"));
      const noHeaderBody = await noHeader.json() as {
        error?: { data?: { hint?: string; session?: Record<string, boolean> } }
      };
      // The gateway tried on the client's behalf, so this is an upstream fault.
      expect(noHeaderBody.error?.data?.session?.clientSuppliedSessionId).toBe(false);
      expect(noHeaderBody.error?.data?.session?.handshakeAttempted).toBe(true);
      expect(noHeaderBody.error?.data?.hint).toContain("upstream refused the handshake");

      const withHeader = await post(proxyPort, lucyQueryBody("p2-diag-with-header"), {
        "mcp-session-id": "client-supplied-session"
      });
      const withHeaderBody = await withHeader.json() as {
        error?: { data?: { hint?: string; session?: Record<string, boolean> } }
      };
      // The client chose the session, so the client is the one to re-initialize.
      expect(withHeaderBody.error?.data?.session?.clientSuppliedSessionId).toBe(true);
      expect(withHeaderBody.error?.data?.hint).toContain("Re-run initialize");
    } finally {
      await closeAll(upstream, server);
    }
  });

  // Invariant: a tool's availability must not depend on whether the gateway
  // serves it locally or forwards it to KTX. Breaking this is what produced the
  // original report — a visible catalog that could not be queried, which reads as
  // a database fault. Add KTX-bound tools to this table as they are introduced.
  it("gives a client that never sends Mcp-Session-Id the same availability for local and upstream tools", async () => {
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const raw = await readRequestBody(req);
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      if (body.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-session-1" });
        res.end(okInitializeResult(body.id));
        return;
      }
      // Stands in for KTX: no session header means no session.
      if (!req.headers["mcp-session-id"]) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(SESSION_REQUIRED_BODY);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(okToolResult(body.id));
    });

    const calls: Array<{ id: string; servedBy: "gateway" | "upstream"; body: unknown }> = [
      {
        id: "p2-invariant-catalog",
        servedBy: "gateway",
        body: { jsonrpc: "2.0", id: "p2-invariant-catalog", method: "tools/call", params: { name: "lucy_catalog", arguments: {} } }
      },
      {
        id: "p2-invariant-read-source",
        servedBy: "upstream",
        body: {
          jsonrpc: "2.0",
          id: "p2-invariant-read-source",
          method: "tools/call",
          params: { name: "lucy_read_source", arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" } }
        }
      },
      { id: "p2-invariant-query", servedBy: "upstream", body: lucyQueryBody("p2-invariant-query") }
    ];

    try {
      await post(proxyPort, initializeBody("p2-invariant-init"));

      for (const call of calls) {
        const res = await post(proxyPort, call.body);
        expect(res.status, `${call.id} (${call.servedBy}) HTTP status`).toBe(200);
        const body = await res.json() as { error?: { data?: { reason?: string } }; result?: { isError?: boolean } };
        expect(body.error, `${call.id} (${call.servedBy}) must not fail at the transport layer`).toBeUndefined();
        expect(body.result?.isError, `${call.id} (${call.servedBy}) must not report a tool error`).not.toBe(true);

        const audit = await waitForAuditRow(call.id);
        expect(audit.outcome, `${call.id} (${call.servedBy}) audit outcome`).toBe("ok");
      }
    } finally {
      await closeAll(upstream, server);
    }
  });
});

/**
 * Spec 191 §7.2 / AC-10 — the reload window boundaries.
 *
 * A KTX daemon restart invalidates the transport session, exactly like the
 * "session no longer accepted" case above. The promise is narrow: a SUPPORTED
 * buffered call recovers on its own, the client never has to reconnect. The
 * boundaries are explicit — a client supplied session id is discarded, and a
 * streaming passthrough is NOT recovered.
 */
describe("Spec 191 — the reload window boundaries", () => {
  it("discards a client supplied stale session and retries with a fresh one", async () => {
    const seen: UpstreamRequest[] = [];
    let issuedSessions = 0;
    let acceptedSession = "";
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = recordUpstream(seen, req, await readRequestBody(req));
      if (body?.method === "initialize") {
        issuedSessions += 1;
        acceptedSession = `ktx-session-${issuedSessions}`;
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": acceptedSession });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (req.headers["mcp-session-id"] !== acceptedSession) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(SESSION_REQUIRED_BODY);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(okToolResult(body?.id));
    });

    try {
      // The client kept the session id it was given before the daemon restarted.
      const res = await post(proxyPort, lucyQueryBody("reload-client-session"), {
        "mcp-session-id": "client-stale-session"
      });
      expect(res.status).toBe(200);
      const body = await res.json() as { error?: unknown; result?: { _meta?: { lucy?: { tool?: string } } } };
      expect(body.error).toBeUndefined();
      expect(body.result?._meta?.lucy?.tool).toBe("lucy_query");

      // The gateway re-handshaked and retried WITHOUT the client's stale id.
      const handshakes = seen.filter((entry) => entry.rpcMethod === "initialize");
      expect(handshakes.length).toBeGreaterThanOrEqual(1);
      const retries = seen.filter((entry) => entry.toolName === "sl_query");
      expect(retries.length).toBeGreaterThanOrEqual(1);
      expect(retries.every((entry) => entry.sessionId !== "client-stale-session")).toBe(true);
      expect(retries.some((entry) => entry.sessionId === "ktx-session-1")).toBe(true);

      const audit = await waitForAuditRow("reload-client-session");
      expect(audit.decision_reason).toBe("upstream_session_recovered");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("P1-37 U3a：ping 不再是流式透传，失效会话上同样恢复", async () => {
    const seen: UpstreamRequest[] = [];
    let issuedSessions = 0;
    let acceptedSession = "";
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = recordUpstream(seen, req, await readRequestBody(req));
      if (body?.method === "initialize") {
        issuedSessions += 1;
        acceptedSession = `ktx-session-${issuedSessions}`;
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": acceptedSession });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (req.headers["mcp-session-id"] !== acceptedSession) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(SESSION_REQUIRED_BODY);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(okToolResult(body?.id));
    });

    try {
      const res = await post(proxyPort, { jsonrpc: "2.0", id: "reload-ping", method: "ping" }, {
        "mcp-session-id": "client-stale-session"
      });
      expect(res.status).toBe(200);
      expect(seen.filter((entry) => entry.rpcMethod === "initialize")).toHaveLength(1);
    } finally {
      await closeAll(upstream, server);
    }
  });
});

/**
 * P1-37 U3a / SC-07 / SC-08。失效形态来自 O6 取证（KTX 0.16.0 真实重启）：
 * 失效会话＝404 text/plain `Unknown MCP session: <id>`（所有方法一致）；无会话＝400。
 */
const STALE_SHAPES: Array<{ name: string; status: number; body: string }> = [
  { name: "400 initialize-required", status: 400, body: SESSION_REQUIRED_BODY },
  { name: "404 Unknown MCP session", status: 404, body: "Unknown MCP session: ktx-session-0" }
];

const RECOVERY_CALLS: Array<{ name: string; body: (id: string) => unknown }> = [
  { name: "ping", body: (id) => ({ jsonrpc: "2.0", id, method: "ping" }) },
  { name: "tools/list", body: (id) => ({ jsonrpc: "2.0", id, method: "tools/list" }) },
  { name: "lucy_query", body: lucyQueryBody }
];

describe("P1-37 U3a — 会话恢复范围与上游调用上界", () => {
  for (const shape of STALE_SHAPES) {
    for (const call of RECOVERY_CALLS) {
      it(`${call.name} × ${shape.name}：恢复成功，上游调用 ≤ 4，审计有恢复记录`, async () => {
        const seen: UpstreamRequest[] = [];
        let issuedSessions = 0;
        let acceptedSession = "";
        const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
          const body = recordUpstream(seen, req, await readRequestBody(req));
          if (body?.method === "initialize") {
            issuedSessions += 1;
            acceptedSession = `ktx-session-${issuedSessions}`;
            res.writeHead(200, { "content-type": "application/json", "mcp-session-id": acceptedSession });
            res.end(okInitializeResult(body.id));
            return;
          }
          if (body?.method === "notifications/initialized") {
            res.writeHead(202, { "content-type": "text/plain" });
            res.end("");
            return;
          }
          if (req.headers["mcp-session-id"] !== acceptedSession) {
            res.writeHead(shape.status, { "content-type": "text/plain" });
            res.end(shape.body);
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(call.name === "tools/list"
            ? JSON.stringify({ jsonrpc: "2.0", id: body?.id, result: { tools: [] } })
            : okToolResult(body?.id));
        });
        try {
          const id = `u3a-${call.name}-${shape.status}`;
          const res = await post(proxyPort, call.body(id), { "mcp-session-id": "client-stale-session" });
          expect(res.status).toBe(200);
          const text = await res.text();
          expect(text).not.toContain("upstream_session_required");
          // 原请求 1 + initialize 1 + notifications/initialized 1 + 重试 1。
          expect(seen.length).toBeLessThanOrEqual(4);
          expect(seen.filter((entry) => entry.rpcMethod === "initialize")).toHaveLength(1);
          expect(seen.filter((entry) => entry.rpcMethod === "notifications/initialized")).toHaveLength(1);

          const row = await waitForAuditRow(id);
          const db = new Database(auditDbPath, { readonly: true });
          try {
            const stages = (db.prepare("SELECT stage, status FROM access_trace_span WHERE access_log_id = ?").all(row.id) as Array<{ stage: string; status: string }>);
            expect(stages.some((span) => span.stage === "session_recover" && span.status === "ok")).toBe(true);
          } finally {
            db.close();
          }
        } finally {
          await closeAll(upstream, server);
        }
      });
    }
  }

  it("notifications/initialized 被上游拒绝：不缓存新会话，只尝试 1 次恢复（≤ 3 次上游调用），错误带 session_required 提示", async () => {
    const seen: UpstreamRequest[] = [];
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = recordUpstream(seen, req, await readRequestBody(req));
      if (body?.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-fresh" });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (body?.method === "notifications/initialized") {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("boom");
        return;
      }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Unknown MCP session: stale");
    });
    try {
      const res = await post(proxyPort, lucyQueryBody("u3a-initialized-rejected"), { "mcp-session-id": "client-stale-session" });
      const text = await res.text();
      expect(text).toContain("upstream_session_required");
      expect(seen.length).toBeLessThanOrEqual(3);
      // 下一个请求不得复用没确认过的新会话：它必须再次走恢复握手（再看到一次 initialize）。
      await post(proxyPort, lucyQueryBody("u3a-initialized-rejected-2"), { "mcp-session-id": "client-stale-session" }).then((r) => r.text());
      expect(seen.filter((entry) => entry.rpcMethod === "initialize").length).toBe(2);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("重试后仍是会话类错误：恢复只做 1 次，上游调用 ≤ 4", async () => {
    const seen: UpstreamRequest[] = [];
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      const body = recordUpstream(seen, req, await readRequestBody(req));
      if (body?.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "ktx-fresh" });
        res.end(okInitializeResult(body.id));
        return;
      }
      if (body?.method === "notifications/initialized") {
        res.writeHead(202, { "content-type": "text/plain" });
        res.end("");
        return;
      }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Unknown MCP session: still-bad");
    });
    try {
      const res = await post(proxyPort, lucyQueryBody("u3a-still-refused"), { "mcp-session-id": "client-stale-session" });
      const text = await res.text();
      expect(text).toContain("upstream_session_required");
      expect(seen.length).toBeLessThanOrEqual(4);
      expect(seen.filter((entry) => entry.rpcMethod === "initialize")).toHaveLength(1);
    } finally {
      await closeAll(upstream, server);
    }
  });

});
