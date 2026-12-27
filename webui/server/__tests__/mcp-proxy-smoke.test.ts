import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "proxy-smoke-token";
const KX_TOKEN = "proxy-smoke-kx-token";
const POC_TOKEN = "proxy-smoke-poc-token";
const RESTRICTED_TOKEN = "proxy-smoke-restricted-token";
const WIKI_TOKEN = "proxy-smoke-wiki-token";
const WIKI_KX_TOKEN = "proxy-smoke-wiki-kx-token";
const WIKI_POC_TOKEN = "proxy-smoke-wiki-poc-token";
const EXACT_TOKEN = "proxy-smoke-exact-r1-token";
const INTERNAL_TOKEN = "internal-smoke-token";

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

// Spec §4: Wiki context needs a formal Role. Three pure-Meta roles exercise object ACLs;
// the legacy direct-allow agents below keep their data-plane behavior and get no context.
const ACCESS_YAML = `roles:
  wiki_smoke:
    description: Wiki reader
    allow:
      tools:
        - wiki_search
        - wiki_read
  wiki_kx:
    description: KX wiki reader
    allow:
      tools:
        - wiki_search
        - wiki_read
  wiki_poc:
    description: POC wiki reader
    allow:
      tools:
        - wiki_search
        - wiki_read
users:
  - id: wiki_smoke_agent
    name: Wiki Smoke Agent
    enabled: true
    role: wiki_smoke
    tokens:
      - hash: "${tokenHash(WIKI_TOKEN)}"
        label: wiki-smoke-token
        created: 2026-10-18
  - id: wiki_kx_agent
    name: Wiki KX Agent
    enabled: true
    role: wiki_kx
    tokens:
      - hash: "${tokenHash(WIKI_KX_TOKEN)}"
        label: wiki-kx-token
        created: 2026-10-18
  - id: wiki_poc_agent
    name: Wiki POC Agent
    enabled: true
    role: wiki_poc
    tokens:
      - hash: "${tokenHash(WIKI_POC_TOKEN)}"
        label: wiki-poc-token
        created: 2026-10-18
  - id: smoke_agent
    name: Smoke Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN)}"
        label: smoke-token
        created: 2026-06-20
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
        - dataforai.superstore_people
      tools:
        - lucy_catalog
        - kx_catalog
        - connection_list
        - lucy_begin_question
        # Spec 162 修订（D2）：continuable 是「可执行能力」——
        # 调用者必须可见且已授权 lucy_continue_question，停机响应才说可继续。
        - lucy_continue_question
        - lucy_read_source
        - lucy_query
        - lucy_explain_query
        - lucy_freshness
        - sl_read_source
        - sl_query
        - wiki_search
        - wiki_read
  - id: restricted_agent
    name: Restricted Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(RESTRICTED_TOKEN)}"
        label: restricted-token
        created: 2026-06-20
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_read_source
  - id: kx_agent
    name: KX Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(KX_TOKEN)}"
        label: kx-token
        created: 2026-07-06
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.kx_fact_financial_amount
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - wiki_search
        - wiki_read
  - id: poc_agent
    name: POC Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(POC_TOKEN)}"
        label: poc-token
        created: 2026-07-06
    allow:
      connections:
        - poc-mysql-aliyun
      tables:
        - data_agent_poc.poc_ceo_metric_snapshot
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - wiki_search
        - wiki_read
  - id: exact_r1_agent
    name: Exact R1 Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(EXACT_TOKEN)}"
        label: exact-r1-token
        created: 2026-07-02
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - lucy_explain_query
        - lucy_freshness
        - lucy_begin_question
        - lucy_continue_question
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  kx_fact_financial_amount:
    table: dataforai.kx_fact_financial_amount
  superstore_orders:
    table: dataforai.superstore_orders
  superstore_people:
    table: dataforai.superstore_people
`;

const POC_SCHEMA_YAML = `tables:
  poc_ceo_metric_snapshot:
    table: data_agent_poc.poc_ceo_metric_snapshot
`;

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousInternalToken: string | undefined;
let previousUpstreamHost: string | undefined;
let previousUpstreamPort: string | undefined;
let previousUpstreamTimeout: string | undefined;
let previousQueryMaxInflight: string | undefined;

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-mcp-proxy-smoke-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "poc-mysql-aliyun", "_schema"), { recursive: true });
  await mkdir(path.join(root, "wiki", "global"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "poc-mysql-aliyun", "_schema", "data_agent_poc.yaml"), POC_SCHEMA_YAML, "utf8");
  await writeFile(path.join(root, "wiki", "global", "superstore.md"), [
    "---",
    "visibility: private",
    "allowed_roles: ['*']",
    "sl_refs:",
    "  - mysql-aliyun/dataforai/superstore_orders",
    "---",
    "# Superstore Wiki",
    "",
    "Authorized superstore context."
  ].join("\n"), "utf8");
  await writeFile(path.join(root, "wiki", "global", "kx-secret.md"), [
    "---",
    "visibility: private",
    "allowed_roles: [wiki_kx]",
    "sl_refs:",
    "  - mysql-aliyun/dataforai/kx_fact_financial_amount",
    "---",
    "# KX Secret Wiki",
    "",
    "Unauthorized KX context."
  ].join("\n"), "utf8");
  await writeFile(path.join(root, "wiki", "global", "poc.md"), [
    "---",
    "visibility: private",
    "allowed_roles: [wiki_poc]",
    "sl_refs:",
    "  - poc-mysql-aliyun/data_agent_poc/poc_ceo_metric_snapshot",
    "---",
    "# POC Wiki",
    "",
    "Authorized POC context."
  ].join("\n"), "utf8");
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

const AUDIT_MAIN_ROW_BUDGET_MS = 1000;
const AUDIT_SOURCE_TERMINAL_BUDGET_MS = 300;
// Keep the original total budget (1000 + 300 = 1300 ms); wait on the durable
// terminal state instead of a fixed 300 ms source polling window.
const AUDIT_OPERATION_BUDGET_MS = AUDIT_MAIN_ROW_BUDGET_MS + AUDIT_SOURCE_TERMINAL_BUDGET_MS;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${message} (timeout ${timeoutMs}ms)`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function waitForAuditPendingWritesDrained(timeoutMs = 2000): Promise<void> {
  const { readAuditWriteHealth } = await import("../proxy/audit-write-health");
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const health = readAuditWriteHealth();
    if (health.pendingWrites === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(`audit pendingWrites did not drain: ${health.pendingWrites}`);
    }
    await sleep(10);
  }
}

type AuditOperationSnapshot = {
  audit: Record<string, unknown> | null;
  delivery: Record<string, unknown> | null;
  state: {
    status: string;
    expectedCount: number;
    writtenCount: number;
    errorCode: string | null;
    hasExpectedPayload: boolean;
  } | null;
  sources: Array<Record<string, unknown>>;
};

async function readAuditOperationSnapshot(requestId: string): Promise<AuditOperationSnapshot> {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    const audit = db
      .prepare("SELECT * FROM access_log WHERE request_id = ? ORDER BY id DESC LIMIT 1")
      .get(requestId) as Record<string, unknown> | undefined;
    if (!audit) return { audit: null, delivery: null, state: null, sources: [] };
    const deliveryRow = db
      .prepare("SELECT * FROM access_log_source_delivery WHERE access_log_id = ?")
      .get(Number(audit.id)) as Record<string, unknown> | undefined;
    const delivery = deliveryRow ?? null;
    const state = !delivery || delivery.source_state === null || delivery.source_state === undefined
      ? null
      : {
          status: String(delivery.source_state),
          expectedCount: Number(delivery.source_expected_count ?? 0),
          writtenCount: Number(delivery.source_written_count ?? 0),
          errorCode: typeof delivery.source_error_code === "string" ? delivery.source_error_code : null,
          hasExpectedPayload: delivery.source_expected_json !== null && delivery.source_expected_json !== undefined
        };
    const sources = db
      .prepare("SELECT * FROM access_log_sources WHERE access_log_id = ? ORDER BY id ASC")
      .all(Number(audit.id)) as Array<Record<string, unknown>>;
    return { audit, delivery, state, sources };
  } finally {
    db.close();
  }
}

async function waitForPendingOperation(
  requestId: string,
  timeoutMs = AUDIT_MAIN_ROW_BUDGET_MS
): Promise<AuditOperationSnapshot> {
  const deadline = Date.now() + timeoutMs;
  let last: AuditOperationSnapshot = { audit: null, delivery: null, state: null, sources: [] };
  for (;;) {
    last = await readAuditOperationSnapshot(requestId);
    if (last.state?.status === "pending") return last;
    if (Date.now() >= deadline) {
      throw new Error(
        `audit operation did not reach pending: ${JSON.stringify({
          requestId,
          timeoutMs,
          mainRowExists: last.audit !== null,
          status: last.state?.status ?? null
        })}`
      );
    }
    await sleep(20);
  }
}

async function waitForAuditTerminal(
  requestId: string,
  timeoutMs = AUDIT_OPERATION_BUDGET_MS
): Promise<AuditOperationSnapshot & { elapsedMs: number }> {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let last: AuditOperationSnapshot = { audit: null, delivery: null, state: null, sources: [] };
  for (;;) {
    last = await readAuditOperationSnapshot(requestId);
    const status = last.state?.status ?? null;
    if (last.audit && (status === "completed" || status === "failed")) {
      return { ...last, elapsedMs: Date.now() - startedAt };
    }
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const elapsedMs = Date.now() - startedAt;
  const mainRowExists = last.audit !== null;
  const diagnostics = {
    requestId,
    elapsedMs,
    timeoutMs,
    mainRowExists,
    status: last.state?.status ?? (mainRowExists ? "unknown" : "main_row_missing"),
    expectedCount: last.state?.expectedCount ?? null,
    writtenCount: last.state?.writtenCount ?? null,
    actualSourceCount: last.sources.length,
    errorCode: last.state?.errorCode ?? null,
    hasExpectedPayload: last.state?.hasExpectedPayload ?? false
  };
  const error = new Error(`audit operation terminal timeout: ${JSON.stringify(diagnostics)}`) as Error & {
    diagnostics?: typeof diagnostics;
  };
  error.diagnostics = diagnostics;
  throw error;
}

function parseStoredZipEntries(zip: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = zip.subarray(nameStart, nameStart + nameLength).toString("utf8");
    entries.set(name, zip.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

beforeEach(async () => {
  vi.resetModules();
  // P1-60：无 caliber 注册表时 begin 隐藏／call 返回 begin_not_available；
  // smoke 覆盖 begin 可见与本地处理，需将参与态钉为 active（inactive 路径见 begin-hide-inactive）。
  vi.doMock("../proxy/caliber-binding-registry.js", async () => {
    const actual = await vi.importActual<typeof import("../proxy/caliber-binding-registry.js")>(
      "../proxy/caliber-binding-registry.js"
    );
    return {
      ...actual,
      classifyCaliberParticipation: async () => "active" as const
    };
  });
  projectRoot = await makeProject();
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousInternalToken = process.env.KTX_INTERNAL_TOKEN;
  previousUpstreamHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
  previousUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
  previousUpstreamTimeout = process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS;
  previousQueryMaxInflight = process.env.LUCY_QUERY_MAX_INFLIGHT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
});

afterEach(async () => {
  vi.doUnmock("../proxy/acl.js");
  try {
    // Drain bounded main audit writes before stopping source delivery and closing the DB.
    await waitForAuditPendingWritesDrained();
    const delivery = await import("../proxy/audit-source-delivery");
    delivery.setAuditSourceLedgerSeqResolverForTests(null);
    const audit = await import("../proxy/audit");
    await audit.suspendAuditSourceDeliveryForTests();
    audit.closeAuditDb();
  } finally {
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
    if (previousUpstreamTimeout === undefined) delete process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS;
    else process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS = previousUpstreamTimeout;
    if (previousQueryMaxInflight === undefined) delete process.env.LUCY_QUERY_MAX_INFLIGHT;
    else process.env.LUCY_QUERY_MAX_INFLIGHT = previousQueryMaxInflight;
    delete process.env.LUCY_FILTER_PUSHDOWN_GUARD;
    delete process.env.LUCY_QUESTION_BUDGET;
    delete process.env.LUCY_MCP_AGENT_MAX_INFLIGHT;
    delete process.env.LUCY_PROXY_UPSTREAM_HARD_DEADLINE_MS;
    delete process.env.LUCY_MCP_CANCEL_HOLD_MS;
    delete process.env.LUCY_BUDGET_AUTO_ESCAPE;
    await rm(projectRoot, { recursive: true, force: true });
  }
});

describe("MCP proxy smoke", () => {
  it("HWS-07 holds HTTP before admission and applies current credentials exactly once", async () => {
    let hits = 0;
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      hits++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: "held", result: { content: [{ type: "text", text: "ok" }] } }));
    });
    await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { acquireMcpReloadWindow, mcpRpcInFlightCount } = await import("../runtime/mcp-process-work");
    const { server, host } = buildProxy();
    await new Promise<void>(resolve => server.listen(0, host, resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    const call = (token: string) => fetch(url, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: "held", method: "tools/call", params: {
        name: "lucy_read_source", arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }
      } })
    });
    const lease = acquireMcpReloadWindow("enable", Date.now() + 4000, true);
    try {
      const received = new Promise<void>(resolve => server.once("request", () => resolve()));
      const pending = call(TOKEN);
      await received;
      expect(mcpRpcInFlightCount()).toBe(0);
      expect(hits).toBe(0);
      const replacement = "replacement-smoke-token";
      await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"),
        ACCESS_YAML.replace(tokenHash(TOKEN), tokenHash(replacement)));
      lease.release();
      expect((await pending).status).toBe(401);
      expect(hits).toBe(0);
      const second = acquireMcpReloadWindow("enable2", Date.now() + 4000, true);
      try {
        const arrived = new Promise<void>(resolve => server.once("request", () => resolve()));
        const accepted = call(replacement);
        await arrived;
        second.release();
        const response = await accepted;
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ result: { content: [{ text: "ok" }] } });
        expect(hits).toBe(1);
      } finally { second.release(); }
    } finally {
      lease.release();
      await Promise.all([server, upstream].map(s => new Promise<void>(resolve => s.close(() => resolve()))));
    }
  }, 30_000);

  it("LTG-05 stops forwarding after five consecutive transport timeouts", async () => {
    let hits = 0;
    const upstream = createServer(req => { hits++; req.resume(); });
    await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS = "100";
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>(resolve => server.listen(0, host, resolve));
    try {
      for (let i = 0; i < 6; i++) {
        const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, {
          method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: `ltg-${i}`, method: "tools/call", params: {
            name: "lucy_query", arguments: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"],
              dimensions: [{ field: "superstore_orders.region" }], limit: 10 }
          } })
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject(i < 5
          ? { error: { data: { reason: "source_timeout" } } }
          : { result: { isError: true, data: { reason: "source_circuit_open", retryable: true } } });
      }
      expect(hits).toBe(5);
    } finally {
      await Promise.all([server, upstream].map(s => new Promise<void>(resolve => s.close(() => resolve()))));
    }
  }, 30_000);

  it("forwards an allowed tool call to KTX upstream and writes an audit row", async () => {
    const upstreamSeen: Array<{ authorization?: string; accept?: string; body: string }> = [];
    const upstream = createServer(async (req, res) => {
      upstreamSeen.push({
        authorization: req.headers.authorization,
        accept: req.headers.accept,
        body: await readRequestBody(req)
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "proxy-smoke-allowed",
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "proxy-smoke-allowed",
          method: "tools/call",
          params: {
            name: "lucy_read_source",
            arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }
          }
        })
      });

      expect(res.status).toBe(200);
      const body = await res.json() as { result?: { isError?: unknown } };
      expect(body).toMatchObject({
        jsonrpc: "2.0",
        id: "proxy-smoke-allowed",
        result: { content: [{ text: "ok" }] }
      });
      expect(body.result?.isError).not.toBe(true);
      expect(upstreamSeen).toHaveLength(1);
      expect(upstreamSeen[0]?.authorization).toBe(`Bearer ${INTERNAL_TOKEN}`);
      expect(upstreamSeen[0]?.accept).toBe("application/json, text/event-stream");
      expect(JSON.parse(upstreamSeen[0]?.body ?? "{}")).toMatchObject({
        method: "tools/call",
        params: { name: "sl_read_source" }
      });

      const audit = await waitForAuditRow("proxy-smoke-allowed");
      expect(audit.user_id).toBe("smoke_agent");
      expect(audit.token_label).toBe("smoke-token");
      expect(audit.token_hash_prefix).toBe(tokenHash(TOKEN).slice(0, 19));
      expect(audit.tool).toBe("lucy_read_source");
      expect(audit.outcome).toBe("ok");
      expect(audit.decision_reason).toBe("allowed");
      expect(audit.permission_snapshot_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(audit.policy_version).toMatch(/^[0-9a-f]{64}$/);
      expect(audit.capability_digest).toMatch(/^[0-9a-f]{16,64}$/);
      expect(JSON.parse(String(audit.tables))).toEqual(["dataforai.superstore_orders"]);
      const auditDb = new Database(auditDbPath, { readonly: true });
      try {
        const snapshot = auditDb.prepare("SELECT * FROM permission_snapshots WHERE hash = ?").get(audit.permission_snapshot_hash) as Record<string, unknown> | undefined;
        expect(snapshot).toBeTruthy();
      } finally {
        auditDb.close();
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("writes structured access_log_sources for a successful lucy_read_source call", async () => {
    let upstreamHits = 0;
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      upstreamHits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "proxy-smoke-sources",
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "proxy-smoke-sources",
          method: "tools/call",
          params: {
            name: "lucy_read_source",
            arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }
          }
        })
      });
      expect(res.status).toBe(200);
      const rpcBody = await res.json() as Record<string, unknown> & { result?: { isError?: unknown } };
      expect(rpcBody).toMatchObject({
        jsonrpc: "2.0",
        id: "proxy-smoke-sources",
        result: { content: [{ type: "text", text: "ok" }] }
      });
      expect(rpcBody.result?.isError).not.toBe(true);
      expect(rpcBody).not.toHaveProperty("error");
      expect(upstreamHits).toBe(1);

      const op = await waitForAuditTerminal("proxy-smoke-sources");
      const audit = op.audit!;
      expect(audit.outcome).toBe("ok");
      expect(op.state).toEqual({
        status: "completed",
        expectedCount: 1,
        writtenCount: 1,
        errorCode: null,
        hasExpectedPayload: false
      });
      expect(op.sources).toHaveLength(1);
      expect(op.sources.map((row) => ({
        access_log_id: row.access_log_id,
        user_id: row.user_id,
        tool: row.tool,
        connection_id: row.connection_id,
        schema_name: row.schema_name,
        source_name: row.source_name,
        physical_table: row.physical_table,
        extraction_method: row.extraction_method,
        confidence: row.confidence
      }))).toEqual([{
        access_log_id: audit.id,
        user_id: "smoke_agent",
        tool: "lucy_read_source",
        connection_id: "mysql-aliyun",
        schema_name: "dataforai",
        source_name: "superstore_orders",
        physical_table: "dataforai.superstore_orders",
        extraction_method: "args_source_name",
        confidence: "high"
      }]);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("waits on the durable terminal state when source delivery is delayed beyond the old 300 ms window", async () => {
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "proxy-smoke-delayed-source",
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    const delivery = await import("../proxy/audit-source-delivery");
    let enterResolver!: () => void;
    const resolverEntered = new Promise<void>((resolve) => { enterResolver = resolve; });
    let releaseResolver!: () => void;
    const resolverGate = new Promise<void>((resolve) => { releaseResolver = resolve; });
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      enterResolver();
      await resolverGate;
      return 42;
    });
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    const requestId = "proxy-smoke-delayed-source";
    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "tools/call",
          params: {
            name: "lucy_read_source",
            arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }
          }
        })
      });
      expect(res.status).toBe(200);
      await withTimeout(resolverEntered, AUDIT_MAIN_ROW_BUDGET_MS, "source ledger resolver was not entered");
      const pending = await waitForPendingOperation(requestId);
      expect(pending.state).toEqual({
        status: "pending",
        expectedCount: 1,
        writtenCount: 0,
        errorCode: null,
        hasExpectedPayload: true
      });
      expect(pending.sources).toHaveLength(0);
      // Total wait stays within the original 1300 ms budget.
      const terminalWait = waitForAuditTerminal(requestId);
      await sleep(AUDIT_SOURCE_TERMINAL_BUDGET_MS + 20);
      const stillPending = await readAuditOperationSnapshot(requestId);
      expect(stillPending.state?.status).toBe("pending");
      expect(stillPending.sources).toHaveLength(0);
      releaseResolver();
      const op = await terminalWait;
      expect(op.audit?.outcome).toBe("ok");
      expect(op.state).toEqual({
        status: "completed",
        expectedCount: 1,
        writtenCount: 1,
        errorCode: null,
        hasExpectedPayload: false
      });
      expect(op.sources).toHaveLength(1);
      expect(op.sources[0]).toMatchObject({
        source_name: "superstore_orders",
        physical_table: "dataforai.superstore_orders",
        ledger_seq: 42
      });
    } finally {
      releaseResolver();
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("reports timeout diagnostics separately from a failed terminal state", async () => {
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "proxy-smoke-source-timeout",
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    let enterResolver!: () => void;
    const resolverEntered = new Promise<void>((resolve) => { enterResolver = resolve; });
    let releaseSource!: () => void;
    const sourceGate = new Promise<void>((resolve) => { releaseSource = resolve; });
    const delivery = await import("../proxy/audit-source-delivery");
    delivery.setAuditSourceLedgerSeqResolverForTests(async () => {
      enterResolver();
      await sourceGate;
      return 55;
    });
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    const requestId = "proxy-smoke-source-timeout";
    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "tools/call",
          params: {
            name: "lucy_read_source",
            arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }
          }
        })
      });
      expect(res.status).toBe(200);
      await waitForAuditRow(requestId);
      await withTimeout(resolverEntered, AUDIT_MAIN_ROW_BUDGET_MS, "source ledger resolver was not entered");
      const pending = await waitForPendingOperation(requestId);
      expect(pending.sources).toHaveLength(0);
      expect(pending.state).toMatchObject({ status: "pending", expectedCount: 1, writtenCount: 0 });
      await expect(waitForAuditTerminal(requestId, 80)).rejects.toMatchObject({
        diagnostics: {
          mainRowExists: true,
          status: "pending",
          expectedCount: 1,
          actualSourceCount: 0,
          errorCode: null,
          hasExpectedPayload: true
        }
      });
      releaseSource();
      const op = await waitForAuditTerminal(requestId);
      expect(op.state?.status).toBe("completed");
      expect(op.sources).toHaveLength(1);
    } finally {
      releaseSource();
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("records a source resolution failure as a failed terminal state, not zero sources", async () => {
    vi.doMock("../proxy/acl.js", async () => {
      const actual = await vi.importActual<typeof import("../proxy/acl.js")>("../proxy/acl.js");
      return {
        ...actual,
        extractSourceRefs: async () => {
          throw new Error("injected_source_parse_failure");
        }
      };
    });
    let upstreamHits = 0;
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      upstreamHits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "proxy-smoke-source-parse-failure",
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "proxy-smoke-source-parse-failure",
          method: "tools/call",
          params: {
            name: "lucy_read_source",
            arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }
          }
        })
      });
      expect(res.status).toBe(200);
      const body = await res.json() as Record<string, unknown>;
      expect(body).toMatchObject({
        jsonrpc: "2.0",
        id: "proxy-smoke-source-parse-failure",
        result: { content: [{ type: "text", text: "ok" }] }
      });
      expect(upstreamHits).toBe(1);
      const op = await waitForAuditTerminal("proxy-smoke-source-parse-failure");
      expect(op.audit?.outcome).toBe("ok");
      expect(op.state).toEqual({
        status: "failed",
        expectedCount: 0,
        writtenCount: 0,
        errorCode: "source_parse_failed",
        hasExpectedPayload: false
      });
      expect(op.sources).toHaveLength(0);
      expect(op.delivery?.source_expected_json).toBeNull();
      expect(JSON.stringify(op.audit)).not.toContain("injected_source_parse_failure");
      expect(JSON.stringify(op.delivery)).not.toContain("injected_source_parse_failure");
    } finally {
      vi.doUnmock("../proxy/acl.js");
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("writes one access_log_sources row per resolved source when lucy_query fails", async () => {
    const { isIngressLive } = await import("../proxy/audit");
    let peakClose = 0;
    const upstream = createServer(async (req, res) => {
      const body = await readRequestBody(req);
      const payload = JSON.parse(body) as { id?: string };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: payload.id,
        result: {
          isError: true,
          content: [{ type: "text", text: "upstream rejected the query" }]
        }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    server.prependListener("request", (_req, response) => {
      response.on("newListener", (event) => {
        if (event === "close") peakClose = Math.max(peakClose, response.listenerCount("close") + 1);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    async function call(id: string, args: Record<string, unknown>) {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name: "lucy_query", arguments: args }
        })
      });
      expect(res.status).toBe(200);
      await res.arrayBuffer();
      const operationId = res.headers.get("x-lucy-operation-id");
      expect(operationId).toBeTruthy();
      expect(isIngressLive(operationId!)).toBe(false);
      expect(peakClose).toBeGreaterThan(0);
      expect(peakClose).toBeLessThanOrEqual(10);
    }

    try {
      await call("proxy-smoke-error-two-sources", {
        connectionId: "mysql-aliyun",
        measures: [
          { expr: "count(superstore_orders.order_id)", name: "orders" },
          { expr: "count(superstore_people.region)", name: "people" }
        ]
      });
      await call("proxy-smoke-error-one-source", {
        connectionId: "mysql-aliyun",
        measures: [{ expr: "row_count(superstore_orders)", name: "n" }]
      });
      await call("proxy-smoke-error-no-source", {
        connectionId: "mysql-aliyun",
        measures: [{ expr: "count(*)", name: "n" }],
        limit: 5
      });

      const twoOp = await waitForAuditTerminal("proxy-smoke-error-two-sources");
      expect(twoOp.audit?.outcome).toBe("error");
      expect(twoOp.state).toMatchObject({ status: "completed", expectedCount: 2, writtenCount: 2 });
      expect(twoOp.sources).toHaveLength(2);
      expect(twoOp.sources.map((row) => row.source_name).sort()).toEqual(["superstore_orders", "superstore_people"]);

      const oneOp = await waitForAuditTerminal("proxy-smoke-error-one-source");
      expect(oneOp.audit?.outcome).toBe("error");
      expect(oneOp.state).toMatchObject({ status: "completed", expectedCount: 1, writtenCount: 1 });
      expect(oneOp.sources).toHaveLength(1);
      expect(oneOp.sources[0]?.source_name).toBe("superstore_orders");

      const noneOp = await waitForAuditTerminal("proxy-smoke-error-no-source");
      expect(noneOp.audit?.outcome).toBe("error");
      expect(noneOp.audit?.tables ?? null).toBeNull();
      expect(noneOp.state).toEqual({
        status: "completed",
        expectedCount: 0,
        writtenCount: 0,
        errorCode: null,
        hasExpectedPayload: false
      });
      expect(noneOp.sources).toHaveLength(0);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("injects kx_catalog into tools/list and serves it from the proxy", async () => {
    const upstreamSeen: string[] = [];
    const upstream = createServer(async (req, res) => {
      upstreamSeen.push(await readRequestBody(req));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`event: message\ndata: ${JSON.stringify({
        result: {
          tools: [
            { name: "sl_read_source", inputSchema: { type: "object" } },
            { name: "connection_list", inputSchema: { type: "object" }, outputSchema: { type: "object", required: ["items"] } },
            { name: "sql_execution", inputSchema: { type: "object" } },
            { name: "future_table_export", inputSchema: { type: "object" } }
          ]
        }
      })}\n\n`);
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const listRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          "x-mcp-tool-profile": "legacy"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: "tools-list", method: "tools/list" })
      });
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get("content-type") ?? "").toContain("application/json");
      const listBody = await listRes.json() as { jsonrpc: string; id: string; result: { tools: Array<{ name: string; inputSchema?: Record<string, unknown> }> } };
      expect(listBody.jsonrpc).toBe("2.0");
      expect(listBody.id).toBe("tools-list");
      expect(listBody.result.tools.map((tool) => tool.name)).toContain("lucy_catalog");
      expect(listBody.result.tools.map((tool) => tool.name)).toContain("kx_catalog");
      expect(listBody.result.tools.find((tool) => tool.name === "connection_list")).not.toHaveProperty("outputSchema");
      expect(listBody.result.tools.map((tool) => tool.name)).toEqual([
        "connection_list",
        "lucy_catalog",
        "lucy_read_source",
        "lucy_query",
        "lucy_explain_query",
        "lucy_freshness",
        "kx_catalog",
        "lucy_begin_question",
        "lucy_continue_question"
      ]);
      const lucyQuerySchema = listBody.result.tools.find((tool) => tool.name === "lucy_query")?.inputSchema as { properties?: Record<string, { items?: { type?: string } }> } | undefined;
      expect(lucyQuerySchema?.properties?.dimensions?.items?.type).toBe("object");
      expect(lucyQuerySchema?.properties?.order_by?.items?.type).toBe("object");

      const lucyCatalogRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "lucy-catalog",
          method: "tools/call",
          params: { name: "lucy_catalog", arguments: {} }
        })
      });
      expect(lucyCatalogRes.status).toBe(200);
      const lucyCatalogBody = await lucyCatalogRes.json() as { result: { content: Array<{ text: string }> } };
      const lucyCatalogText = lucyCatalogBody.result.content[0]?.text ?? "";
      expect(lucyCatalogText).toContain("superstore_orders");
      expect(lucyCatalogText).not.toContain("kx_fact_financial_amount");

      const connectionListRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "connection-list",
          method: "tools/call",
          params: { name: "connection_list", arguments: {} }
        })
      });
      expect(connectionListRes.status).toBe(200);
      const connectionListBody = await connectionListRes.json() as { result: { content: Array<{ text: string }> } };
      expect(connectionListBody.result.content[0]?.text ?? "").toContain("mysql-aliyun");

      const catalogRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "catalog",
          method: "tools/call",
          params: { name: "kx_catalog", arguments: {} }
        })
      });
      expect(catalogRes.status).toBe(200);
      const catalogBody = await catalogRes.json() as { result: { content: Array<{ text: string }> } };
      const catalogText = catalogBody.result.content[0]?.text ?? "";
      expect(catalogText).toContain("superstore_orders");
      expect(catalogText).not.toContain("kx_fact_financial_amount");
      expect(upstreamSeen).toHaveLength(1);

      const catalogOp = await waitForAuditTerminal("catalog");
      expect(catalogOp.audit?.outcome).toBe("ok");
      expect(catalogOp.state).toEqual({
        status: "completed",
        expectedCount: 0,
        writtenCount: 0,
        errorCode: null,
        hasExpectedPayload: false
      });
      expect(catalogOp.sources).toHaveLength(0);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("exposes exactly the seven Lucy R1 tools for an exact R1 release token", async () => {
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`event: message\ndata: ${JSON.stringify({
        result: {
          tools: [
            { name: "sl_query", inputSchema: { type: "object" } },
            { name: "sl_read_source", inputSchema: { type: "object" } },
            { name: "wiki_search", inputSchema: { type: "object" } },
            { name: "wiki_read", inputSchema: { type: "object" } },
            { name: "kx_catalog", inputSchema: { type: "object" } },
            { name: "sql_execution", inputSchema: { type: "object" } },
            { name: "future_table_export", inputSchema: { type: "object" } }
          ]
        }
      })}\n\n`);
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const listRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${EXACT_TOKEN}`,
          "x-mcp-tool-profile": "legacy"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: "tools-list-exact-r1", method: "tools/list" })
      });
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get("content-type") ?? "").toContain("application/json");
      const listBody = await listRes.json() as { result: { tools: Array<{ name: string }> } };
      const names = listBody.result.tools.map((tool) => tool.name);
      expect(names).toEqual([
        "lucy_catalog",
        "lucy_read_source",
        "lucy_query",
        "lucy_explain_query",
        "lucy_freshness",
        "lucy_begin_question",
        "lucy_continue_question"
      ]);
      expect(names).not.toEqual(expect.arrayContaining([
        "sl_query",
        "sl_read_source",
        "kx_catalog",
        "sql_execution",
        "future_table_export"
      ]));
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("rewrites lucy_read_source and lucy_query to upstream semantic tools while auditing Lucy tools", async () => {
    const generatedSql = "SELECT SUM(sales) AS sales FROM dataforai.superstore_orders WHERE region = 'East' ORDER BY sales DESC";
    const upstreamSeen: Array<{ body: Record<string, unknown> }> = [];
    const upstream = createServer(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as Record<string, unknown>;
      upstreamSeen.push({ body });
      const tool = (body.params as { name?: string } | undefined)?.name;
      const payload = tool === "sl_query"
        ? { rows: [{ ok: true }], truncated: false, sql: generatedSql }
        : { rows: [{ ok: true }], truncated: false };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text: JSON.stringify(payload) }] }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const readRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "lucy-read-source",
          method: "tools/call",
          params: {
            name: "lucy_read_source",
            arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }
          }
        })
      });
      expect(readRes.status).toBe(200);
      const readBody = await readRes.json() as { result: { _meta?: { lucy?: Record<string, unknown> } } };
      expect(readBody.result._meta?.lucy).toMatchObject({
        contract: "lucy-r1-controlled-data-service",
        tool: "lucy_read_source",
        upstreamTool: "sl_read_source"
      });

      const queryRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "lucy-query",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "mysql-aliyun",
              measures: ["superstore_orders.sales"],
              dimensions: [{ field: "superstore_orders.region" }],
              filters: JSON.stringify([
                { field: "superstore_orders.sales", op: "gt", value: 100 },
                { field: "superstore_orders.region", op: "matches", value: "East" }
              ]),
              segments: ["superstore_orders.active_rows"],
              orderBy: [{ field: "superstore_orders.sales", direction: "desc" }],
              limit: 5000
            }
          }
        })
      });
      expect(queryRes.status).toBe(200);
      const queryBody = await queryRes.json() as { result: { _meta?: { lucy?: { guardrails?: { effectiveLimit?: number }, result?: { rowCount?: number | null, columnCount?: number | null, truncated?: boolean | null }, provenance?: { connectionId?: string | null; sourceName?: string | null; filters?: unknown; segments?: unknown; orderBy?: unknown; freshness?: { status?: string; tool?: string } }, sources?: Array<{ sourceName?: string }> } } } };
      expect(queryBody.result._meta?.lucy?.guardrails?.effectiveLimit).toBe(1000);
      expect(queryBody.result._meta?.lucy?.sources?.[0]?.sourceName).toBe("superstore_orders");
      expect(queryBody.result._meta?.lucy?.result).toMatchObject({
        rowCount: 1,
        columnCount: null,
        truncated: false
      });
      expect(queryBody.result._meta?.lucy?.provenance).toMatchObject({
        connectionId: "mysql-aliyun",
        sourceName: "superstore_orders",
        filters: [
          { field: "superstore_orders.sales", op: "gt", value: 100 },
          { field: "superstore_orders.region", op: "matches", value: "East" }
        ],
        segments: ["superstore_orders.active_rows"],
        orderBy: [{ field: "superstore_orders.sales", direction: "desc" }],
        freshness: { status: "not_checked", tool: "lucy_freshness" }
      });

      expect(upstreamSeen.map((item) => ((item.body.params as Record<string, unknown>).name))).toEqual([
        "sl_read_source",
        "sl_query"
      ]);
      const forwardedQueryArgs = (upstreamSeen[1]?.body.params as Record<string, unknown>).arguments as Record<string, unknown>;
      expect(forwardedQueryArgs.limit).toBe(1000);
      expect(forwardedQueryArgs.include).toEqual(expect.arrayContaining(["sql"]));
      expect(forwardedQueryArgs.filters).toEqual([
        "superstore_orders.sales > 100",
        "superstore_orders.region LIKE '%East%'"
      ]);
      expect(forwardedQueryArgs.order_by).toEqual([
        { field: "superstore_orders.sales", direction: "desc" }
      ]);
      expect(forwardedQueryArgs.orderBy).toBeUndefined();

      const readAudit = await waitForAuditRow("lucy-read-source");
      expect(readAudit.tool).toBe("lucy_read_source");
      expect(JSON.parse(String(readAudit.tables))).toEqual(["dataforai.superstore_orders"]);
      expect(readAudit.generated_sql).toBeNull();
      const queryOp = await waitForAuditTerminal("lucy-query");
      const queryAudit = queryOp.audit!;
      expect(queryAudit.tool).toBe("lucy_query");
      expect(JSON.parse(String(queryAudit.tables))).toEqual(["dataforai.superstore_orders"]);
      // Spec 125: hot-store plaintext is compiled SQL from the result, not args literals.
      expect(queryAudit.generated_sql).toBe(generatedSql);
      expect(String(queryAudit.generated_sql)).toMatch(/ORDER BY\s+sales\s+DESC/i);
      expect(queryAudit.query_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(queryAudit.query_length).toBe(generatedSql.length);
      expect(queryAudit.query_operation).toBe("select");
      expect(String(queryAudit.args_summary ?? "")).not.toContain(generatedSql);
      expect(queryAudit.policy_version).toMatch(/^[0-9a-f]{64}$/);
      expect(queryAudit.capability_digest).toMatch(/^[0-9a-f]{16,64}$/);
      expect(queryAudit.response_row_count).toBe(1);
      expect(queryOp.state).toMatchObject({ status: "completed", expectedCount: 1, writtenCount: 1 });
      expect(queryOp.sources).toEqual(expect.arrayContaining([
        expect.objectContaining({ source_name: "superstore_orders", physical_table: "dataforai.superstore_orders" })
      ]));

      // AC-W3-02: export the evidence pack from the same DB populated by the
      // real Proxy call; do not seed a second synthetic access_log row.
      const { buildServer } = await import("../index");
      const { runProjection } = await import("../security/projector");
      const { getSecurityStore } = await import("../security/instance");
      const { getAuditDb } = await import("../admin/audit");
      const app = buildServer();
      await app.ready();
      // Drive the security projection to completion before exporting so that
      // manifest.completeness.complete is true (buildServer does not start the
      // scheduler; we run the projection synchronously here instead).
      const storeResult = await getSecurityStore();
      if (storeResult.ok) {
        const target = await getAuditDb();
        for (let i = 0; i < 20; i++) {
          const run = runProjection(storeResult.value, target);
          if (run.status.complete) break;
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
        }
      }
      try {
        const pack = await app.inject({
          method: "GET",
          url: "/api/admin/audit/export-pack?user=smoke_agent"
        });
        expect(pack.statusCode).toBe(200);
        const entries = parseStoredZipEntries(pack.rawPayload);
        expect(entries.get("access_log.csv")?.toString("utf8")).toContain("lucy-query");
        expect(entries.get("access_log.csv")?.toString("utf8")).toContain(generatedSql);
        expect(entries.get("access_log_sources.csv")?.toString("utf8")).toContain("superstore_orders");
        const manifest = JSON.parse(entries.get("manifest.json")!.toString("utf8")) as {
          completeness: { complete: boolean };
        };
        expect(manifest.completeness.complete).toBe(true);
      } finally {
        await app.close();
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("normalizes upstream SSE lucy_query/lucy_read_source responses to application/json", async () => {
    const upstream = createServer(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as { id: string };
      const payload = {
        jsonrpc: "2.0",
        id: body.id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ headers: ["dau"], rows: [["2902"]], totalRows: 1 }) }],
          structuredContent: { headers: ["dau"], rows: [["2902"]], totalRows: 1 }
        }
      };
      const sseBody = `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
      // KTX commonly returns a finite SSE frame with Content-Length; proxy must
      // not re-emit that shape to Streamable HTTP clients after buffering.
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "content-length": Buffer.byteLength(sseBody)
      });
      res.end(sseBody);
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      for (const [id, name, args] of [
        ["sse-lucy-query", "lucy_query", {
          connectionId: "mysql-aliyun",
          measures: ["superstore_orders.sales"],
          limit: 5
        }],
        ["sse-lucy-read", "lucy_read_source", {
          connectionId: "mysql-aliyun",
          sourceName: "superstore_orders"
        }]
      ] as const) {
        const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${TOKEN}`
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: { name, arguments: args }
          })
        });
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type") ?? "").toContain("application/json");
        expect(res.headers.get("content-type") ?? "").not.toContain("text/event-stream");
        expect(res.headers.get("cache-control") ?? "").toContain("no-store");
        const text = await res.text();
        expect(text.startsWith("event:")).toBe(false);
        const parsed = JSON.parse(text) as {
          id: string;
          result: {
            content: Array<{ text: string }>;
            structuredContent?: { rows?: unknown[] };
            _meta?: { lucy?: { tool?: string } };
          };
        };
        expect(parsed.id).toBe(id);
        expect(parsed.result.content[0]?.text ?? "").toContain("2902");
        expect(parsed.result.structuredContent?.rows?.[0]).toEqual(["2902"]);
        expect(parsed.result._meta?.lucy?.tool).toBe(name);
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("picks the JSON-RPC response frame when upstream SSE includes progress notifications", async () => {
    const upstream = createServer(async (req, res) => {
      const parsed = JSON.parse(await readRequestBody(req)) as { id?: unknown };
      const progress = {
        jsonrpc: "2.0",
        method: "notifications/progress",
        params: { progressToken: parsed.id, progress: 0.5, message: "Executing" }
      };
      const result = {
        jsonrpc: "2.0",
        id: parsed.id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ headers: ["region"], rows: [["East", 2]] }) }],
          structuredContent: { headers: ["region"], rows: [["East", 2]] }
        }
      };
      const sseBody =
        `event: message\ndata: ${JSON.stringify(progress)}\n\n` +
        `event: message\ndata: ${JSON.stringify(result)}\n\n`;
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "content-length": Buffer.byteLength(sseBody)
      });
      res.end(sseBody);
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "sse-progress-1",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "mysql-aliyun",
              measures: ["superstore_orders.sales"],
              limit: 5
            }
          }
        })
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type") ?? "").toContain("application/json");
      const text = await res.text();
      expect(text.startsWith("event:")).toBe(false);
      expect(text).not.toContain("notifications/progress");
      const parsed = JSON.parse(text) as {
        id: string;
        result: {
          content: Array<{ text: string }>;
          structuredContent?: { rows?: unknown[] };
          _meta?: { lucy?: { tool?: string } };
        };
      };
      expect(parsed.id).toBe("sse-progress-1");
      expect(parsed.result.content[0]?.text ?? "").toContain("East");
      expect(parsed.result.structuredContent?.rows?.[0]).toEqual(["East", 2]);
      expect(parsed.result._meta?.lucy?.tool).toBe("lucy_query");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("normalizes legacy tools/call finite SSE (progress + result) to application/json", async () => {
    const upstream = createServer(async (req, res) => {
      const parsed = JSON.parse(await readRequestBody(req)) as { id?: unknown };
      const progress = {
        jsonrpc: "2.0",
        method: "notifications/progress",
        params: { progressToken: parsed.id, progress: 0.2, message: "Planning" }
      };
      const result = {
        jsonrpc: "2.0",
        id: parsed.id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ rows: [["West", 9]] }) }]
        }
      };
      const sseBody =
        `event: message\ndata: ${JSON.stringify(progress)}\n\n` +
        `event: message\ndata: ${JSON.stringify(result)}\n\n`;
      res.writeHead(200, {
        "content-type": "text/event-stream",
        connection: "keep-alive",
        "content-length": Buffer.byteLength(sseBody)
      });
      res.end(sseBody);
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "sse-legacy-sl-query",
          method: "tools/call",
          params: {
            name: "sl_query",
            arguments: {
              connectionId: "mysql-aliyun",
              measures: [{ $text: "superstore_orders.sales" }]
            }
          }
        })
      });
      // Spec 98 AbsoluteDeny: direct sl_* tools/call never reaches upstream SSE normalize.
      expect(res.status).toBe(200);
      const text = await res.text();
      const parsed = JSON.parse(text) as {
        id: string;
        result: {
          isError?: boolean;
          content: Array<{ text: string }>;
          data?: { reason?: string; feedback?: { version?: number; category?: string; userMessage?: string } };
        };
      };
      expect(parsed.id).toBe("sse-legacy-sl-query");
      expect(parsed.result.isError).toBe(true);
      expect(parsed.result.data?.reason).toBe("tool_absolute_deny");
      expect(parsed.result.data?.feedback).toMatchObject({
        version: 1,
        category: "authorization",
        userMessage: "当前身份不具备完成本次问询所需的访问权限。"
      });
      const denyText = parsed.result.content[0]?.text ?? "";
      expect(denyText).toMatch(/[一-龥]/);
      expect(denyText).toContain("下一步");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("normalizes agent transport measure wrappers before validating and forwarding Lucy queries", async () => {
    const upstreamSeen: Array<Record<string, unknown>> = [];
    const upstream = createServer(async (req, res) => {
      const body = await readRequestBody(req);
      upstreamSeen.push(JSON.parse(body) as Record<string, unknown>);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "normalized-query",
        result: {
          content: [{ type: "text", text: JSON.stringify({ rows: [{ sales: 100 }] }) }]
        }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const calls = [
        {
          id: "lucy-query-text-measure",
          tool: "lucy_query",
          measures: [{ $text: "superstore_orders.sales" }]
        },
        {
          id: "lucy-query-name-measure",
          tool: "lucy_query",
          measures: [{ name: "superstore_orders.sales" }]
        }
      ];

      for (const call of calls) {
        const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${TOKEN}`
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: call.id,
            method: "tools/call",
            params: {
              name: call.tool,
              arguments: {
                connectionId: "mysql-aliyun",
                measures: call.measures,
                dimensions: [{ field: "superstore_orders.region" }],
                limit: 10
              }
            }
          })
        });
        expect(res.status).toBe(200);
        const body = await res.json() as { result?: unknown; error?: unknown };
        expect(body.error).toBeUndefined();
      }

      expect(upstreamSeen).toHaveLength(2);
      for (const seen of upstreamSeen) {
        const params = seen.params as Record<string, unknown>;
        const args = params.arguments as Record<string, unknown>;
        expect(args.measures).toEqual(["superstore_orders.sales"]);
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("fails closed on malformed Lucy R1 tool arguments before forwarding or local execution", async () => {
    const upstreamSeen: string[] = [];
    const upstream = createServer(async (req, res) => {
      upstreamSeen.push(await readRequestBody(req));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: "unexpected", result: { content: [] } }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const malformedCalls = [
        {
          id: "lucy-query-invalid-args",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", limit: 10 },
          reason: "invalid_arguments:lucy_query:query_shape_required"
        },
        {
          id: "lucy-query-invalid-dimensions-string",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], dimensions: [""], limit: 10 },
          reason: "invalid_arguments:lucy_query:dimensions_items_must_be_objects"
        },
        {
          id: "lucy-query-invalid-dimensions-field",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], dimensions: [{}], limit: 10 },
          reason: "invalid_arguments:lucy_query:dimensions_field_required"
        },
        {
          id: "lucy-query-invalid-order-by-string",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], order_by: [""], limit: 10 },
          reason: "invalid_arguments:lucy_query:order_by_items_must_be_objects"
        },
        {
          id: "lucy-query-invalid-orderBy-string",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], orderBy: [""], limit: 10 },
          reason: "invalid_arguments:lucy_query:order_by_items_must_be_objects"
        },
        {
          id: "lucy-query-missing-order-field",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], orderBy: [{}], limit: 10 },
          reason: "invalid_arguments:lucy_query:order_by_field_required"
        },
        {
          id: "lucy-query-invalid-filter-op",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], filters: [{ field: "superstore_orders.region", op: "similar_to", value: "East" }], limit: 10 },
          reason: "invalid_arguments:lucy_query:filters_op_unsupported"
        },
        {
          id: "lucy-query-invalid-filter-field",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], filters: [{ field: "superstore_orders.region;DROP", op: "=", value: "East" }], limit: 10 },
          reason: "invalid_arguments:lucy_query:filters_field_unsafe"
        },
        {
          id: "lucy-query-invalid-filter-empty-in",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], filters: [{ field: "superstore_orders.region", op: "in", values: [] }], limit: 10 },
          reason: "invalid_arguments:lucy_query:filters_values_required"
        },
        {
          id: "lucy-query-invalid-filter-serialized-json",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], filters: '[{"field":"superstore_orders.region"}', limit: 10 },
          reason: "invalid_arguments:lucy_query:filters_serialized_json_invalid"
        },
        {
          id: "lucy-query-invalid-filter-serialized-shape",
          tool: "lucy_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], filters: '{"op":"eq","value":"East"}', limit: 10 },
          reason: "invalid_arguments:lucy_query:filters_field_required"
        },
        {
          id: "lucy-query-unsafe-order-field",
          tool: "lucy_query",
          args: {
            connectionId: "mysql-aliyun",
            measures: ["superstore_orders.sales"],
            orderBy: [{ field: "superstore_orders.sales;DROP", direction: "desc" }],
            limit: 10
          },
          reason: "invalid_arguments:lucy_query:order_by_field_unsafe"
        },
        {
          id: "lucy-query-unsupported-order-direction",
          tool: "lucy_query",
          args: {
            connectionId: "mysql-aliyun",
            measures: ["superstore_orders.sales"],
            order_by: [{ field: "superstore_orders.sales", direction: "descending" }],
            limit: 10
          },
          reason: "invalid_arguments:lucy_query:order_by_direction_unsupported"
        },
        {
          id: "lucy-query-conflicting-order-aliases",
          tool: "lucy_query",
          args: {
            connectionId: "mysql-aliyun",
            measures: ["superstore_orders.sales"],
            order_by: [{ field: "superstore_orders.sales", direction: "asc" }],
            orderBy: [{ field: "superstore_orders.sales", direction: "desc" }],
            limit: 10
          },
          reason: "invalid_arguments:lucy_query:order_by_conflict"
        },
        {
          id: "lucy-explain-invalid-args",
          tool: "lucy_explain_query",
          args: { connectionId: "mysql-aliyun", limit: 10 },
          reason: "invalid_arguments:lucy_explain_query:query_shape_required"
        },
        {
          id: "lucy-explain-invalid-dimensions-string",
          tool: "lucy_explain_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], dimensions: [""], limit: 10 },
          reason: "invalid_arguments:lucy_explain_query:dimensions_items_must_be_objects"
        },
        {
          id: "lucy-explain-invalid-order-by-string",
          tool: "lucy_explain_query",
          args: { connectionId: "mysql-aliyun", measures: ["superstore_orders.sales"], order_by: [""], limit: 10 },
          reason: "invalid_arguments:lucy_explain_query:order_by_items_must_be_objects"
        },
        {
          id: "lucy-explain-unsafe-order-field",
          tool: "lucy_explain_query",
          args: {
            connectionId: "mysql-aliyun",
            measures: ["superstore_orders.sales"],
            orderBy: [{ field: "superstore_orders.sales;DROP", direction: "desc" }],
            limit: 10
          },
          reason: "invalid_arguments:lucy_explain_query:order_by_field_unsafe"
        },
        {
          id: "lucy-explain-unsupported-order-direction",
          tool: "lucy_explain_query",
          args: {
            connectionId: "mysql-aliyun",
            measures: ["superstore_orders.sales"],
            order_by: [{ field: "superstore_orders.sales", direction: "descending" }],
            limit: 10
          },
          reason: "invalid_arguments:lucy_explain_query:order_by_direction_unsupported"
        },
        {
          id: "lucy-read-source-invalid-args",
          tool: "lucy_read_source",
          args: { connectionId: "mysql-aliyun" },
          reason: "invalid_arguments:lucy_read_source:source_required"
        },
        {
          id: "lucy-freshness-invalid-args",
          tool: "lucy_freshness",
          args: { connectionId: "mysql-aliyun" },
          reason: "invalid_arguments:lucy_freshness:source_required"
        }
      ];

      for (const call of malformedCalls) {
        const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${TOKEN}`
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: call.id,
            method: "tools/call",
            params: {
              name: call.tool,
              arguments: call.args
            }
          })
        });
        expect(res.status).toBe(200);
        const body = await res.json() as {
          result: {
            isError?: boolean;
            content?: Array<{ text?: string }>;
            data?: { reason?: string; feedback?: { version?: number; category?: string; userMessage?: string } };
          };
        };
        expect(body.result.isError).toBe(true);
        expect(body.result.data?.reason).toBe("invalid_arguments");
        expect(body.result.data?.feedback).toMatchObject({
          version: 1,
          category: "input",
          userMessage: "本次问询的请求条件不完整，或无法唯一确定目标。"
        });
        const invalidText = body.result.content?.[0]?.text ?? "";
        expect(invalidText).toMatch(/[一-龥]/);
        expect(invalidText).toContain("下一步");
      }

      expect(upstreamSeen).toHaveLength(0);

      for (const call of malformedCalls) {
        const audit = await waitForAuditRow(call.id);
        expect(audit.tool).toBe(call.tool);
        expect(audit.outcome).toBe("error");
        expect(audit.decision_reason).toBe(call.reason);
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("rejects concurrent lucy_query calls beyond the per-token guardrail", async () => {
    process.env.LUCY_QUERY_MAX_INFLIGHT = "1";
    const upstreamSeen: Array<{ body: Record<string, unknown> }> = [];
    let releaseFirst: (() => void) | undefined;
    const firstCanFinish = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const upstream = createServer(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as Record<string, unknown>;
      upstreamSeen.push({ body });
      await firstCanFinish;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text: JSON.stringify({ rows: [{ ok: true }], truncated: false }) }] }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    const queryBody = (id: string) => JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name: "lucy_query",
        arguments: {
          connectionId: "mysql-aliyun",
          measures: ["superstore_orders.sales"],
          dimensions: [{ field: "superstore_orders.region" }],
          limit: 10
        }
      }
    });
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`
    };

    try {
      const first = fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers,
        body: queryBody("lucy-query-concurrent-first")
      });
      const deadline = Date.now() + 1000;
      while (upstreamSeen.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(upstreamSeen).toHaveLength(1);

      const deniedRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers,
        body: queryBody("lucy-query-concurrent-denied")
      });
      expect(deniedRes.status).toBe(200);
      const deniedBody = await deniedRes.json() as {
        result: {
          isError?: boolean;
          content?: Array<{ text: string }>;
          data?: {
            reason?: string;
            retryable?: boolean;
            next_step?: { action?: string };
            feedback?: { version?: number; category?: string; userMessage?: string };
          };
        };
      };
      expect(deniedBody.result.isError).toBe(true);
      expect(deniedBody.result.data).toMatchObject({
        reason: "question_budget_concurrency_exceeded",
        retryable: true,
        next_step: { action: "reduce_concurrency_and_retry" },
        feedback: {
          version: 1,
          category: "capacity",
          userMessage: "当前并发数或系统资源已达上限，本次问询未能完成。"
        }
      });
      const deniedText = deniedBody.result.content?.[0]?.text ?? "";
      expect(deniedText).toMatch(/[一-龥]/);
      expect(deniedText).toContain("下一步");
      expect(upstreamSeen).toHaveLength(1);

      const deniedAudit = await waitForAuditRow("lucy-query-concurrent-denied");
      expect(deniedAudit.tool).toBe("lucy_query");
      expect(deniedAudit.outcome).toBe("denied");
      expect(deniedAudit.decision_reason).toBe("question_budget_concurrency_exceeded");
      expect(String(deniedAudit.error_detail)).toContain("question_budget_concurrency_exceeded");

      releaseFirst?.();
      const firstRes = await first;
      expect(firstRes.status).toBe(200);
      const firstBody = await firstRes.json() as { result: { _meta?: { lucy?: { guardrails?: { maxConcurrentQueries?: number } } } } };
      expect(firstBody.result._meta?.lucy?.guardrails?.maxConcurrentQueries).toBe(1);
    } finally {
      releaseFirst?.();
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("P1-82: the per-Token cap also covers lucy_read_source (no bypass of the Token slots)", async () => {
    process.env.LUCY_MCP_META_TOKEN_MAX_INFLIGHT = "1";
    process.env.LUCY_MCP_META_GLOBAL_MAX_INFLIGHT = "4";
    const upstreamSeen: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstCanFinish = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const upstream = createServer(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as Record<string, unknown>;
      upstreamSeen.push(String(body.id));
      await firstCanFinish;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "ok" }] } }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    const call = (id: string, name: string, args: Record<string, unknown>) => fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
    });
    const readSource = { connectionId: "mysql-aliyun", sourceName: "superstore_orders" };
    try {
      const first = call("tok-first", "lucy_read_source", readSource);
      const deadline = Date.now() + 2000;
      while (upstreamSeen.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(upstreamSeen).toHaveLength(1);
      const second = await call("tok-second", "lucy_read_source", readSource);
      const secondBody = await second.json() as { result: { isError?: boolean; _meta?: { lucy?: { capacityScope?: string } } } };
      expect(secondBody.result.isError).toBe(true);
      expect(secondBody.result._meta?.lucy?.capacityScope).toBe("token");
      expect(upstreamSeen).toHaveLength(1);
    } finally {
      releaseFirst?.();
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("P1-82: a client that disconnects mid-query does not free its slot early; the slot returns after the hold", async () => {
    process.env.LUCY_MCP_META_TOKEN_MAX_INFLIGHT = "1";
    process.env.LUCY_MCP_META_GLOBAL_MAX_INFLIGHT = "4";
    // Allow a real HTTP retry to reach admission even on a loaded runner.
    // Check the elapsed hold independently of the retry's response time.
    const holdMs = 2000;
    process.env.LUCY_MCP_CANCEL_HOLD_MS = String(holdMs);
    const upstreamSeen: string[] = [];
    let downstreamClosed = false;
    let upstreamClosed = false;
    let finishFirst!: () => void;
    const firstCanFinish = new Promise<void>(resolve => { finishFirst = resolve; });
    const upstream = createServer(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as Record<string, unknown>;
      upstreamSeen.push(String(body.id));
      if (upstreamSeen.length === 1) {
        res.once("close", () => { upstreamClosed = true; });
        await firstCanFinish; // A downstream disconnect need not cancel work already dispatched.
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "ok" }] } }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { getMcpMetaExecutionCapacity } = await import("../runtime/mcp-execution-capacity");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    const call = (id: string, signal?: AbortSignal) => fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "lucy_read_source", arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" } } })
    });
    try {
      const abort = new AbortController();
      server.once("request", (_req, res) => {
        res.once("close", () => { downstreamClosed = !res.writableFinished; });
      });
      const first = call("hold-first", abort.signal).then((r) => r.text()).catch(() => "aborted");
      const deadline = Date.now() + 2000;
      while (upstreamSeen.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(upstreamSeen).toHaveLength(1);
      const abortAt = performance.now();
      abort.abort();
      expect(await first).toBe("aborted");
      await vi.waitFor(() => expect(downstreamClosed).toBe(true), { timeout: 2000, interval: 10 });
      finishFirst();
      await vi.waitFor(() => expect(upstreamClosed).toBe(true), { timeout: 2000, interval: 10 });
      expect(getMcpMetaExecutionCapacity().snapshot().globalActive).toBe(1);
      const early = await call("hold-early").then((r) => r.json()) as { result: { isError?: boolean; _meta?: { lucy?: { capacityScope?: string } } } };
      expect(early.result.isError).toBe(true);
      expect(early.result._meta?.lucy?.capacityScope).toBe("token");
      expect(upstreamSeen).toHaveLength(1);
      // The rejected request must not have been forwarded. Verify release and recovery too.
      const until = Date.now() + 5000;
      while (getMcpMetaExecutionCapacity().snapshot().globalActive > 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 25));
      expect(getMcpMetaExecutionCapacity().snapshot().globalActive).toBe(0);
      expect(performance.now() - abortAt).toBeGreaterThanOrEqual(holdMs - 1);
      const later = await call("hold-later").then((r) => r.json()) as { result: { isError?: boolean } };
      expect(later.result.isError).not.toBe(true);
      expect(upstreamSeen).toHaveLength(2);
    } finally {
      finishFirst();
      upstream.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  }, 12_000);

  it("P1-82: an upstream that keeps dripping bytes is cut at the hard deadline and the lease is freed", async () => {
    process.env.LUCY_PROXY_UPSTREAM_HARD_DEADLINE_MS = "400";
    let dripping = true;
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      const timer = setInterval(() => { if (dripping) res.write(" "); }, 50);
      res.on("close", () => clearInterval(timer));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { getMcpMetaExecutionCapacity } = await import("../runtime/mcp-execution-capacity");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    try {
      const startedAt = performance.now();
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: "drip", method: "tools/call", params: { name: "lucy_read_source", arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" } } })
      }).then((r) => r.text()).catch(() => "aborted");
      void res;
      expect(performance.now() - startedAt).toBeLessThan(5000);
      const settleDeadline = Date.now() + 3000;
      while (getMcpMetaExecutionCapacity().snapshot().globalActive > 0 && Date.now() < settleDeadline) await new Promise((resolve) => setTimeout(resolve, 20));
      expect(getMcpMetaExecutionCapacity().snapshot().globalActive).toBe(0);
    } finally {
      dripping = false;
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("P1-82: lucy_read_source shares the Agent budget, refuses fast without upstream work, and the lease returns after the upstream finishes", async () => {
    process.env.LUCY_MCP_META_TOKEN_MAX_INFLIGHT = "1";
    process.env.LUCY_MCP_META_GLOBAL_MAX_INFLIGHT = "8";
    const upstreamSeen: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstCanFinish = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const upstream = createServer(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as Record<string, unknown>;
      upstreamSeen.push(String(body.id));
      if (upstreamSeen.length === 1) await firstCanFinish;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "ok" }] } }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { getMcpMetaExecutionCapacity } = await import("../runtime/mcp-execution-capacity");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    const call = (id: string) => fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "lucy_read_source", arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" } }
      })
    });

    try {
      const first = call("cap-first");
      const deadline = Date.now() + 2000;
      while (upstreamSeen.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(upstreamSeen).toHaveLength(1);
      expect(getMcpMetaExecutionCapacity().snapshot().globalActive).toBe(1);

      const startedAt = performance.now();
      const denied = await call("cap-denied");
      const deniedMs = performance.now() - startedAt;
      const deniedBody = await denied.json() as {
        result: {
          isError?: boolean;
          content?: Array<{ text: string }>;
          data?: {
            reason?: string;
            retryable?: boolean;
            next_step?: { action?: string };
            feedback?: { version?: number; category?: string; userMessage?: string };
          };
          _meta?: { lucy?: { capacityScope?: string; retryAfterMs?: number } };
        };
      };
      expect(deniedBody.result.isError).toBe(true);
      expect(deniedBody.result.data).toMatchObject({
        reason: "meta_concurrency_exceeded",
        retryable: true,
        next_step: { action: "reduce_concurrency_and_retry" },
        feedback: {
          version: 1,
          category: "capacity",
          userMessage: "当前并发数或系统资源已达上限，本次问询未能完成。"
        }
      });
      const deniedText = deniedBody.result.content?.[0]?.text ?? "";
      expect(deniedText).toMatch(/[一-龥]/);
      expect(deniedText).toContain("下一步");
      expect(deniedBody.result._meta?.lucy).toMatchObject({ capacityScope: "token", retryAfterMs: 1_000 });
      expect(deniedMs).toBeLessThan(1000);
      expect(upstreamSeen).toHaveLength(1); // refused before any upstream work
      const deniedAudit = await waitForAuditRow("cap-denied");
      expect(deniedAudit.outcome).toBe("denied");
      expect(String(deniedAudit.error_detail)).toContain("scope=token");

      releaseFirst?.();
      expect((await first).status).toBe(200);
      const settleDeadline = Date.now() + 2000;
      while (getMcpMetaExecutionCapacity().snapshot().globalActive > 0 && Date.now() < settleDeadline) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(getMcpMetaExecutionCapacity().snapshot()).toMatchObject({ globalActive: 0, acquired: 1, released: 1 });

      const third = await call("cap-after-release");
      expect(third.status).toBe(200);
      expect(((await third.json()) as { result: { isError?: boolean } }).result.isError).not.toBe(true);
    } finally {
      releaseFirst?.();
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("serves lucy_explain_query and lucy_freshness locally", async () => {
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const explainRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "lucy-explain",
          method: "tools/call",
          params: {
            name: "lucy_explain_query",
            arguments: {
              connectionId: "mysql-aliyun",
              measures: ["superstore_orders.sales"],
              limit: 5000
            }
          }
        })
      });
      const explainBody = await explainRes.json() as { result: { content: Array<{ text: string }> } };
      const explain = JSON.parse(explainBody.result.content[0]?.text ?? "{}");
      expect(explain.allowed).toBe(true);
      expect(explain.executionMode).toBe("plan_only");
      expect(explain.executed).toBe(false);
      expect(explain.upstreamTool).toBe("sl_query");
      expect(explain.guardrails.effectiveLimit).toBe(1000);
      expect(explain.requestedSources[0].sourceName).toBe("superstore_orders");

      const freshnessRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "lucy-freshness",
          method: "tools/call",
          params: {
            name: "lucy_freshness",
            arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" }
          }
        })
      });
      const freshnessBody = await freshnessRes.json() as { result: { content: Array<{ text: string }> } };
      const freshness = JSON.parse(freshnessBody.result.content[0]?.text ?? "{}");
      expect(freshness.sourceName).toBe("superstore_orders");
      expect(freshness.freshness.mode).toBe("metadata_only");

      const explainAudit = await waitForAuditRow("lucy-explain");
      expect(explainAudit.tool).toBe("lucy_explain_query");
      const freshnessAudit = await waitForAuditRow("lucy-freshness");
      expect(freshnessAudit.tool).toBe("lucy_freshness");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("falls back to local initialize and local tools/list when upstream is unavailable", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve, reject) => closed.close((err) => err ? reject(err) : resolve()));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const initRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "init-fallback",
          method: "initialize",
          params: { clientInfo: { name: "smoke" } }
        })
      });
      expect(initRes.status).toBe(200);
      const initBody = await initRes.json() as { result: { serverInfo: { version: string }; instructions: string } };
      expect(initBody.result.serverInfo.version).toBe("local-fallback");
      // protocol_fallback：上游不可用时走基础指引，不拼动态 Visible Scope（见 decideInstructions）。
      expect(initBody.result.instructions).toContain("MCP Gateway Data QA Runtime Instructions");
      expect(initBody.result.instructions).not.toContain("## Visible Scope");

      const listRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          "x-mcp-tool-profile": "legacy"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: "tools-list-fallback", method: "tools/list" })
      });
      expect(listRes.status).toBe(200);
      const listBody = await listRes.json() as { result: { tools: Array<{ name: string }> } };
      expect(listBody.result.tools.map((tool) => tool.name)).toEqual([
        "connection_list",
        "lucy_catalog",
        "lucy_read_source",
        "lucy_query",
        "lucy_explain_query",
        "lucy_freshness",
        "kx_catalog",
        "lucy_begin_question",
        "lucy_continue_question"
      ]);

      const audit = await waitForAuditRow("tools-list-fallback");
      expect(audit.decision_reason).toBe("local_tools_list_fallback");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("serves wiki_search locally with canonical readable keys when upstream is unavailable", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve, reject) => closed.close((err) => err ? reject(err) : resolve()));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const searchRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${WIKI_TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-search-local",
          method: "tools/call",
          params: { name: "wiki_search", arguments: { query: "superstore", limit: 5 } }
        })
      });
      expect(searchRes.status).toBe(200);
      const searchBody = await searchRes.json() as { result: { content: Array<{ text: string }> } };
      const searchPayload = JSON.parse(searchBody.result.content[0]?.text ?? "{}") as { results: Array<{ key: string }> };
      expect(searchPayload.results.map((item) => item.key)).toEqual(["global/superstore.md"]);

      const readRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${WIKI_TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-read-local-key",
          method: "tools/call",
          params: { name: "wiki_read", arguments: { key: "global/superstore.md" } }
        })
      });
      expect(readRes.status).toBe(200);
      const readBody = await readRes.json() as { result: { content: Array<{ text: string }> } };
      expect(readBody.result.content[0]?.text ?? "").toContain("Authorized superstore context");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("injects lucy_begin_question, handles it locally, and auto-attaches its turnId to the next business call", async () => {
    const upstreamSeen: string[] = [];
    const upstream = createServer(async (req, res) => {
      const body = await readRequestBody(req);
      upstreamSeen.push(body);
      const parsed = JSON.parse(body) as { id: string; method: string };
      res.writeHead(200, { "content-type": "application/json" });
      if (parsed.method === "tools/list") {
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: { tools: [{ name: "sl_read_source", inputSchema: { type: "object" } }] }
        }));
        return;
      }
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id,
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const listRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "x-mcp-tool-profile": "legacy" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "tools-list-begin", method: "tools/list" })
      });
      const listBody = await listRes.json() as { result: { tools: Array<{ name: string; description?: string; inputSchema?: { required?: string[] } }> } };
      const beginTool = listBody.result.tools.find((tool) => tool.name === "lucy_begin_question");
      expect(beginTool).toBeDefined();
      expect(beginTool?.description).toContain("Recommended at the start of each new user business question");
      expect(beginTool?.description).toContain("Skipping begin does not bypass");
      expect(beginTool?.inputSchema?.required).toEqual(["intentSummary"]);

      const beginRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "begin-q-1",
          method: "tools/call",
          params: {
            name: "lucy_begin_question",
            arguments: {
              intentSummary: "查询客户邮箱相关的订单",
              question: "contact me at alice@example.com about superstore orders"
            }
          }
        })
      });
      expect(beginRes.status).toBe(200);
      const beginBody = await beginRes.json() as { result: { content: Array<{ text: string }> } };
      const { turnId } = JSON.parse(beginBody.result.content[0]?.text ?? "{}") as { turnId: string };
      expect(typeof turnId).toBe("string");
      expect(upstreamSeen).toHaveLength(1); // only the prior tools/list reached upstream; lucy_begin_question is local-only

      const beginAudit = await waitForAuditRow("begin-q-1");
      expect(beginAudit.tool).toBe("lucy_begin_question");
      expect(beginAudit.lucy_turn_id).toBe(turnId);
      expect(beginAudit.turn_attribution_mode).toBe("explicit");
      expect(beginAudit.turn_attribution_confidence).toBe("high");
      expect(String(beginAudit.args_summary ?? "")).not.toContain("alice@example.com");
      expect(String(beginAudit.args_summary ?? "")).not.toContain("查询客户邮箱相关的订单");
      expect(String(beginAudit.args_summary ?? "")).not.toContain('"question"');
      expect(String(beginAudit.args_summary ?? "")).not.toContain('"questionPreview"');
      expect(String(beginAudit.args_summary ?? "")).not.toContain('"intentSummary"');
      expect(beginAudit.policy_version).toMatch(/^[0-9a-f]{64}$/);
      expect(beginAudit.capability_digest).toMatch(/^[0-9a-f]{16,64}$/);

      const ctDb = new Database(auditDbPath, { readonly: true });
      try {
        const turnRow = ctDb.prepare("SELECT question_summary, question_preview, question_source FROM conversation_turns WHERE turn_id = ?").get(turnId) as Record<string, unknown>;
        expect(turnRow.question_summary).toBe("查询客户邮箱相关的订单");
        expect(turnRow.question_preview).not.toContain("alice@example.com");
        expect(turnRow.question_preview).toContain("[REDACTED]");
        expect(turnRow.question_source).toBe("reported_tool");
      } finally {
        ctDb.close();
      }

      const followUpRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "after-begin-1",
          method: "tools/call",
          params: { name: "lucy_read_source", arguments: { connectionId: "mysql-aliyun", sourceName: "superstore_orders" } }
        })
      });
      expect(followUpRes.status).toBe(200);
      expect(upstreamSeen).toHaveLength(2); // tools/list + the follow-up call

      const followUpAudit = await waitForAuditRow("after-begin-1");
      expect(followUpAudit.lucy_turn_id).toBe(turnId);
      expect(followUpAudit.turn_attribution_mode).toBe("identity_inferred");
      expect(followUpAudit.turn_attribution_confidence).toBe("low");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("isolates auto-attached turns across two sessions sharing one token", async () => {
    const upstream = createServer(async (req, res) => {
      const parsed = JSON.parse(await readRequestBody(req)) as { id?: string };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id ?? null,
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    const call = async (id: string, session: string, name: string, args: Record<string, unknown>) => {
      const response = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          "x-lucy-session-id": session
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
      });
      expect(response.status).toBe(200);
      return response.json() as Promise<{ result: { content: Array<{ text: string }> } }>;
    };

    try {
      const beginA = await call("begin-session-a", "session-a", "lucy_begin_question", { intentSummary: "A" });
      const turnA = (JSON.parse(beginA.result.content[0]?.text ?? "{}") as { turnId: string }).turnId;
      const beginB = await call("begin-session-b", "session-b", "lucy_begin_question", { intentSummary: "B" });
      const turnB = (JSON.parse(beginB.result.content[0]?.text ?? "{}") as { turnId: string }).turnId;

      await call("follow-session-a", "session-a", "lucy_read_source", {
        connectionId: "mysql-aliyun",
        sourceName: "superstore_orders"
      });
      await call("follow-session-b", "session-b", "lucy_read_source", {
        connectionId: "mysql-aliyun",
        sourceName: "superstore_orders"
      });

      const auditA = await waitForAuditRow("follow-session-a");
      const auditB = await waitForAuditRow("follow-session-b");
      expect(auditA.lucy_turn_id).toBe(turnA);
      expect(auditB.lucy_turn_id).toBe(turnB);
      // 空桑基修复 Spec §2 D3：同会话 begin 后无 header 的 tools/call → 显式延续（explicit + confirmed）。
      expect(auditA.turn_attribution_mode).toBe("explicit");
      expect(auditB.turn_attribution_mode).toBe("explicit");
      expect(auditA.turn_attribution_confidence).toBe("high");
      expect(auditB.turn_attribution_confidence).toBe("high");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("[v0.3] does NOT back-bind a same-session catalog call that landed just before lucy_begin_question", async () => {
    const upstream = createServer(async (req, res) => {
      const parsed = JSON.parse(await readRequestBody(req)) as { id?: string };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id ?? null,
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    const call = async (id: string, name: string, args: Record<string, unknown>) => {
      const response = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          "x-lucy-session-id": "prior-bind-session"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
      });
      expect(response.status).toBe(200);
      return response.json() as Promise<{ result: { content: Array<{ text: string }> } }>;
    };

    try {
      await call("prior-catalog", "lucy_catalog", {});
      await waitForAuditRow("prior-catalog");
      const begun = await call("prior-begin", "lucy_begin_question", { intentSummary: "列出可访问的表" });
      const turnId = (JSON.parse(begun.result.content[0]?.text ?? "{}") as { turnId: string }).turnId;
      const catalog = await waitForAuditRow("prior-catalog");
      const begin = await waitForAuditRow("prior-begin");
      // v0.3: prior catalog NOT back-bound; only the begin event is bound to its own turn
      expect(catalog.lucy_turn_id).toBeFalsy();
      expect(catalog.turn_attribution_mode).not.toBe("session_bound");
      expect(begin.lucy_turn_id).toBe(turnId);
      expect(begin.turn_attribution_mode).toBe("explicit");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("[v0.3] does NOT re-bind a read_source that finishes after lucy_begin_question; admission is frozen", async () => {
    let markReadArrived: () => void = () => {};
    const readArrived = new Promise<void>((resolve) => {
      markReadArrived = resolve;
    });
    let releaseRead: () => void = () => {};
    const readHeld = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const upstream = createServer(async (req, res) => {
      const parsed = JSON.parse(await readRequestBody(req)) as { id?: string; params?: { name?: string } };
      if (parsed.params?.name === "sl_read_source") {
        markReadArrived();
        await readHeld;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id ?? null,
        result: { content: [{ type: "text", text: "ok" }] }
      }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    const call = (id: string, name: string, args: Record<string, unknown>) => fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
        "x-lucy-session-id": "inflight-session"
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
    });

    try {
      const readPromise = call("inflight-read", "lucy_read_source", {
        connectionId: "mysql-aliyun",
        sourceName: "superstore_orders"
      });
      await readArrived;
      const beginResponse = await call("inflight-begin", "lucy_begin_question", { intentSummary: "列出可访问的表" });
      expect(beginResponse.status).toBe(200);
      const beginBody = await beginResponse.json() as { result: { content: Array<{ text: string }> } };
      const turnId = (JSON.parse(beginBody.result.content[0]?.text ?? "{}") as { turnId: string }).turnId;
      releaseRead();
      const readResponse = await readPromise;
      expect(readResponse.status).toBe(200);
      const readAudit = await waitForAuditRow("inflight-read");
      // v0.3: attribution frozen at admission; inflight read_source NOT bound to a later begin.
      // effective_* must already be set when the read was admitted (before begin existed).
      expect(readAudit.lucy_turn_id).toBeFalsy();
      expect(readAudit.turn_attribution_mode).not.toBe("session_bound");
    } finally {
      releaseRead();
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("allows business tools/call without a prior lucy_begin_question (skipping report never blocks queries)", async () => {
    const upstreamSeen: string[] = [];
    const upstream = createServer(async (req, res) => {
      const body = await readRequestBody(req);
      upstreamSeen.push(body);
      const parsed = JSON.parse(body) as { id?: string };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id ?? "skip-begin-query",
        result: { content: [{ type: "text", text: JSON.stringify({ rows: [{ ok: true }], truncated: false }) }] }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const queryRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "skip-begin-query",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "mysql-aliyun",
              measures: ["superstore_orders.sales"],
              dimensions: [{ field: "superstore_orders.region" }],
              limit: 5
            }
          }
        })
      });
      expect(queryRes.status).toBe(200);
      const queryBody = await queryRes.json() as { result?: { isError?: boolean; _meta?: { lucy?: { tool?: string } } }; error?: unknown };
      expect(queryBody.error).toBeUndefined();
      expect(queryBody.result?.isError).not.toBe(true);
      expect(queryBody.result?._meta?.lucy?.tool).toBe("lucy_query");
      expect(upstreamSeen).toHaveLength(1);

      const audit = await waitForAuditRow("skip-begin-query");
      expect(audit.tool).toBe("lucy_query");
      expect(audit.outcome).toBe("ok");
      expect(audit.lucy_turn_id == null || audit.lucy_turn_id === "").toBe(true);
      expect(audit.turn_attribution_mode).toBe("unassigned");
      expect(audit.turn_attribution_confidence).toBe("none");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("authorizes wiki_read by object ACL and filters wiki_search results the role cannot discover", async () => {
    const upstreamSeen: string[] = [];
    const upstream = createServer(async (req, res) => {
      const body = await readRequestBody(req);
      upstreamSeen.push(body);
      const parsed = JSON.parse(body) as { id: string; method: string };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id,
        result: {
          content: [{
            type: "text",
            text: JSON.stringify({
              hits: [
                { key: "superstore", path: "wiki/global/superstore.md", title: "Superstore Wiki", snippet: "Authorized superstore context" },
                { key: "kx-secret", path: "wiki/global/kx-secret.md", title: "KX Secret Wiki", snippet: "Unauthorized KX context" },
                { key: "poc", path: "wiki/global/poc.md", title: "POC Wiki", snippet: "Unauthorized POC context" }
              ]
            })
          }],
          structuredContent: {
            hits: [
              { key: "superstore", path: "wiki/global/superstore.md", title: "Superstore Wiki", snippet: "Authorized superstore context" },
              { key: "kx-secret", path: "wiki/global/kx-secret.md", title: "KX Secret Wiki", snippet: "Unauthorized KX context" },
              { key: "poc", path: "wiki/global/poc.md", title: "POC Wiki", snippet: "Unauthorized POC context" }
            ]
          }
        }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const readAllowed = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-read-allowed",
          method: "tools/call",
          params: { name: "wiki_read", arguments: { key: "global/superstore" } }
        })
      });
      expect(readAllowed.status).toBe(200);
      const readAllowedBody = await readAllowed.json() as { result: { content: Array<{ text: string }> } };
      expect(readAllowedBody.result.content[0]?.text ?? "").toContain("Authorized superstore context");

      const readDenied = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-read-denied",
          method: "tools/call",
          params: { name: "wiki_read", arguments: { key: "global-kx-secret" } }
        })
      });
      expect(readDenied.status).toBe(200);
      const readDeniedBody = await readDenied.json() as {
        result: {
          isError?: boolean;
          content: Array<{ text: string }>;
          data?: { feedback?: { version?: number; category?: string; userMessage?: string } };
        };
      };
      expect(readDeniedBody.result.isError).toBe(true);
      expect(readDeniedBody.result.data?.feedback).toMatchObject({
        version: 1,
        category: "authorization",
        userMessage: "当前身份不具备完成本次问询所需的访问权限。"
      });
      const readDeniedText = readDeniedBody.result.content[0]?.text ?? "";
      expect(readDeniedText).toMatch(/[一-龥]/);
      expect(readDeniedText).toContain("下一步");

      const search = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-search-filtered",
          method: "tools/call",
          params: { name: "wiki_search", arguments: { query: "revenue" } }
        })
      });
      expect(search.status).toBe(200);
      const searchBody = await search.json() as { result: { content: Array<{ text: string }> } };
      const searchText = searchBody.result.content[0]?.text ?? "";
      expect(searchText).toContain("global/superstore.md");
      expect(searchText).not.toContain("KX Secret Wiki");
      expect(searchText).not.toContain("POC Wiki");

      const kxSearch = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_KX_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-search-kx-filtered",
          method: "tools/call",
          params: { name: "wiki_search", arguments: { query: "context" } }
        })
      });
      expect(kxSearch.status).toBe(200);
      const kxSearchBody = await kxSearch.json() as { result: { content: Array<{ text: string }> } };
      const kxSearchText = kxSearchBody.result.content[0]?.text ?? "";
      expect(kxSearchText).toContain("KX Secret Wiki");
      expect(kxSearchText).toContain("Superstore Wiki");
      expect(kxSearchText).not.toContain("POC Wiki");

      const kxReadAllowed = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_KX_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-read-kx-allowed",
          method: "tools/call",
          params: { name: "wiki_read", arguments: { key: "global/kx-secret" } }
        })
      });
      expect(kxReadAllowed.status).toBe(200);
      const kxReadAllowedBody = await kxReadAllowed.json() as { result: { content: Array<{ text: string }> } };
      expect(kxReadAllowedBody.result.content[0]?.text ?? "").toContain("Unauthorized KX context");

      const kxReadDenied = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_KX_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-read-kx-deny-poc",
          method: "tools/call",
          params: { name: "wiki_read", arguments: { key: "global/poc" } }
        })
      });
      expect(kxReadDenied.status).toBe(200);
      const kxReadDeniedBody = await kxReadDenied.json() as {
        result: {
          isError?: boolean;
          content: Array<{ text: string }>;
          data?: { feedback?: { version?: number; category?: string; userMessage?: string } };
        };
      };
      expect(kxReadDeniedBody.result.isError).toBe(true);
      expect(kxReadDeniedBody.result.data?.feedback).toMatchObject({
        version: 1,
        category: "authorization",
        userMessage: "当前身份不具备完成本次问询所需的访问权限。"
      });
      const kxReadDeniedText = kxReadDeniedBody.result.content[0]?.text ?? "";
      expect(kxReadDeniedText).toMatch(/[一-龥]/);
      expect(kxReadDeniedText).toContain("下一步");

      const pocSearch = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_POC_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-search-poc-filtered",
          method: "tools/call",
          params: { name: "wiki_search", arguments: { query: "context" } }
        })
      });
      expect(pocSearch.status).toBe(200);
      const pocSearchBody = await pocSearch.json() as { result: { content: Array<{ text: string }> } };
      const pocSearchText = pocSearchBody.result.content[0]?.text ?? "";
      expect(pocSearchText).toContain("POC Wiki");
      expect(pocSearchText).not.toContain("KX Secret Wiki");
      expect(pocSearchText).toContain("Superstore Wiki");

      const pocReadDenied = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_POC_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-read-poc-deny-kx",
          method: "tools/call",
          params: { name: "wiki_read", arguments: { key: "global/kx-secret" } }
        })
      });
      expect(pocReadDenied.status).toBe(200);
      const pocReadDeniedBody = await pocReadDenied.json() as {
        result: {
          isError?: boolean;
          content: Array<{ text: string }>;
          data?: { feedback?: { version?: number; category?: string; userMessage?: string } };
        };
      };
      expect(pocReadDeniedBody.result.isError).toBe(true);
      expect(pocReadDeniedBody.result.data?.feedback).toMatchObject({
        version: 1,
        category: "authorization",
        userMessage: "当前身份不具备完成本次问询所需的访问权限。"
      });
      const pocReadDeniedText = pocReadDeniedBody.result.content[0]?.text ?? "";
      expect(pocReadDeniedText).toMatch(/[一-龥]/);
      expect(pocReadDeniedText).toContain("下一步");

      expect(upstreamSeen).toHaveLength(3);
      const deniedAudit = await waitForAuditRow("wiki-read-denied");
      expect(deniedAudit.outcome).toBe("denied");
      expect(deniedAudit.decision_reason).toBe("role_not_granted");
      const kxDeniedAudit = await waitForAuditRow("wiki-read-kx-deny-poc");
      expect(kxDeniedAudit.outcome).toBe("denied");
      expect(kxDeniedAudit.decision_reason).toBe("role_not_granted");
      const pocDeniedAudit = await waitForAuditRow("wiki-read-poc-deny-kx");
      expect(pocDeniedAudit.outcome).toBe("denied");
      expect(pocDeniedAudit.decision_reason).toBe("role_not_granted");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("rewrites wiki_search q alias to query before forwarding to upstream", async () => {
    const upstreamSeen: Array<Record<string, unknown>> = [];
    const upstream = createServer(async (req, res) => {
      const body = await readRequestBody(req);
      const parsed = JSON.parse(body) as {
        id: string;
        params?: { arguments?: Record<string, unknown> };
      };
      upstreamSeen.push(parsed.params?.arguments ?? {});
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id,
        result: {
          content: [{
            type: "text",
            text: JSON.stringify({
              hits: [
                { key: "superstore", path: "wiki/global/superstore.md", title: "Superstore Wiki", snippet: "Authorized superstore context" },
                { key: "kx-secret", path: "wiki/global/kx-secret.md", title: "KX Secret Wiki", snippet: "Unauthorized KX context" }
              ]
            })
          }]
        }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const aliasSearch = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-search-q-alias",
          method: "tools/call",
          params: { name: "wiki_search", arguments: { q: "revenue", limit: 5 } }
        })
      });
      expect(aliasSearch.status).toBe(200);
      const aliasBody = await aliasSearch.json() as {
        error?: { message?: string };
        result?: { content: Array<{ text: string }> };
      };
      expect(aliasBody.error).toBeUndefined();
      const aliasText = aliasBody.result?.content[0]?.text ?? "";
      expect(aliasText).toContain("global/superstore.md");
      expect(aliasText).not.toContain("KX Secret Wiki");
      expect(upstreamSeen[0]).toEqual({ query: "revenue", limit: 5 });
      expect(upstreamSeen[0]).not.toHaveProperty("q");

      const querySearch = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${WIKI_TOKEN}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "wiki-search-query-kept",
          method: "tools/call",
          params: { name: "wiki_search", arguments: { query: "superstore", q: "ignored-alias", limit: 3 } }
        })
      });
      expect(querySearch.status).toBe(200);
      const queryBody = await querySearch.json() as {
        error?: { message?: string };
        result?: { content: Array<{ text: string }> };
      };
      expect(queryBody.error).toBeUndefined();
      expect(queryBody.result?.content[0]?.text ?? "").toContain("global/superstore.md");
      expect(upstreamSeen[1]).toEqual({ query: "superstore", limit: 3 });
      expect(upstreamSeen[1]).not.toHaveProperty("q");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("does not inject lucy_begin_question or kx_catalog for an agent whose role doesn't list them", async () => {
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "tools-list-restricted",
        result: { tools: [{ name: "lucy_read_source", inputSchema: { type: "object" } }, { name: "sl_read_source", inputSchema: { type: "object" } }] }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const listRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${RESTRICTED_TOKEN}`, "x-mcp-tool-profile": "legacy" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "tools-list-restricted", method: "tools/list" })
      });
      const listBody = await listRes.json() as { result: { tools: Array<{ name: string }> } };
      const names = listBody.result.tools.map((tool) => tool.name);
      // P1-74：问数工具可见时预算逃生会注入 lucy_continue_question（ACL 未列亦可）。
      expect(names).toEqual(["lucy_read_source", "lucy_continue_question"]);
      expect(names).not.toContain("lucy_begin_question");
      expect(names).not.toContain("kx_catalog");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("records query intent, response size, and correlation headers", async () => {
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "query-audit",
        result: {
          content: [{
            type: "text",
            text: JSON.stringify({
              headers: ["customer_name", "total_sales"],
              rows: [["Alice", "120.00"], ["Bob", "80.00"]],
              totalRows: 2,
              truncated: true
            })
          }]
        }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const rawQuery = "select customer_name, sum(sales) from dataforai.superstore_orders where password='secret' and sales > 100 group by customer_name";
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          "x-lucy-session-id": "tg-session-1",
          "x-lucy-turn-id": "turn-42",
          "x-lucy-platform": "telegram"
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "query-audit",
          method: "tools/call",
          params: {
            name: "lucy_read_source",
            arguments: {
              connectionId: "mysql-aliyun",
              sourceName: "superstore_orders",
              query: rawQuery
            }
          }
        })
      });

      expect(res.status).toBe(200);
      await res.text();
      const audit = await waitForAuditRow("query-audit");
      expect(audit.lucy_session_id).toBe("tg-session-1");
      expect(audit.lucy_turn_id).toBeNull();
      expect(audit.turn_attribution_mode).toBe("unassigned");
      expect(audit.turn_attribution_confidence).toBe("none");
      // REQ-0218 D6：留痕会话值只取 `mcp-session-id`；只带
      // `x-lucy-session-id` 的关联键按缺会话值记 `session_missing`。
      expect(audit.turn_attribution_reason).toBe("session_missing");
      expect(audit.lucy_platform).toBe("telegram");
      expect(audit.query_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(audit.query_length).toBe(rawQuery.length);
      expect(audit.query_operation).toBe("select");
      expect(String(audit.query_preview)).toContain("dataforai.superstore_orders");
      expect(String(audit.query_preview)).not.toContain("secret");
      expect(String(audit.query_preview)).not.toContain("100");
      // Raw args query must stay out of generated_sql (preview-only redaction path).
      expect(audit.generated_sql).toBeNull();
      expect(audit.response_bytes).toBeGreaterThan(0);
      expect(audit.response_row_count).toBe(2);
      expect(audit.response_column_count).toBe(2);
      expect(audit.response_truncated).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("classifies upstream semantic query timeouts as source_timeout audit events", async () => {
    const upstream = createServer(async (req, _res) => {
      await readRequestBody(req);
      // Intentionally leave the response open so the proxy timeout path fires.
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);
    process.env.LUCY_PROXY_UPSTREAM_TIMEOUT_MS = "20";

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "lucy-query-timeout",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "mysql-aliyun",
              measures: ["superstore_orders.sales"],
              dimensions: [{ field: "superstore_orders.region" }],
              limit: 10
            }
          }
        })
      });

      expect(res.status).toBe(200);
      const body = await res.json() as { error?: { data?: { reason?: string } } };
      expect(body.error?.data?.reason).toBe("source_timeout");

      const timeoutOp = await waitForAuditTerminal("lucy-query-timeout");
      const audit = timeoutOp.audit!;
      expect(audit.tool).toBe("lucy_query");
      expect(audit.outcome).toBe("error");
      expect(audit.decision_reason).toBe("source_timeout");
      expect(String(audit.error_detail)).toContain("source_timeout");
      expect(timeoutOp.state).toMatchObject({ status: "completed", expectedCount: 1, writtenCount: 1 });
      expect(timeoutOp.sources[0]).toMatchObject({
        connection_id: "mysql-aliyun",
        schema_name: "dataforai",
        source_name: "superstore_orders",
        physical_table: "dataforai.superstore_orders"
      });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  it("fails closed when tools/list cannot be parsed or filtered", async () => {
    const upstream = createServer(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "tools-list-fail-closed",
        result: {
          tools: [
            { name: "sl_read_source", inputSchema: { type: "object" } },
            { name: "sql_execution", inputSchema: { type: "object" } },
            { name: "future_table_export", inputSchema: { type: "object" } }
          ]
        }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;

    try {
      const listRes = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: "tools-list-fail-closed", method: "tools/list" })
      });
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get("content-type")).toContain("application/json");
      const listBody = await listRes.json() as {
        error?: {
          message?: string;
          data?: { reason?: string; feedback?: { version?: number; category?: string; userMessage?: string } };
        };
      };
      expect(listBody.error?.message).toMatch(/[一-龥]/);
      expect(listBody.error?.message).toContain("下一步");
      expect(listBody.error?.data?.reason).toBe("tools_list_filter_failed");
      expect(listBody.error?.data?.feedback).toMatchObject({
        version: 1,
        category: "governance",
        userMessage: "本次问询涉及的口径或数据目录配置需要确认。"
      });

      const audit = await waitForAuditRow("tools-list-fail-closed");
      expect(audit.outcome).toBe("ok");
      expect(audit.decision_reason).toBe("tools_list_filter_failed");
      expect(String(audit.error_detail)).toContain("tools_list_filter_failed");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  });

  // The budget boundary alone requires 60 sequential HTTP round trips plus
  // stop and resume. Bound each request separately from the whole scenario.
  it("enforces Spec 162 question binding, budget, filter pushdown, and applied version", async () => {
    process.env.LUCY_BUDGET_AUTO_ESCAPE = "0";
    const upstreamIds: string[] = [];
    const pushdownSql = "SELECT STRUCT('month' AS field, '=' AS op, '2026-09' AS val)";
    const upstream = createServer(async (req, res) => {
      const body = JSON.parse(await readRequestBody(req)) as { id?: string };
      const id = String(body.id ?? "");
      upstreamIds.push(id);
      res.writeHead(200, { "content-type": "application/json" });
      if (id === "pushdown-query" || id === "pushdown-off") {
        // content[0].text must be a valid JSON object so AV assembly can inject
        // answer_verifiability; the STRUCT/AS-field patterns must survive to the
        // outer body string so that isFilterPushdownText fires for pushdown-query
        // while pushdown-off (guard off) forwards the STRUCT-containing response.
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: {
            structuredContent: { sql: pushdownSql },
            content: [{ type: "text", text: JSON.stringify({ sql: pushdownSql, rows: [], totalRows: 0 }) }]
          }
        }));
        return;
      }
      if (id === "truncated-query") {
        // Same: valid JSON object so AV assembly succeeds; ...RUCT( pattern survives.
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: JSON.stringify({ detail: "detailMessage = ...RUCT(" }) }] }
        }));
        return;
      }
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify({ rows: [{ ok: true }], truncated: false }) }] }
      }));
    });

    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const { buildProxy, registerPublishedVersion } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy();
    await new Promise<void>((resolve) => server.listen(0, host, resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    const queryArgs = {
      connectionId: "mysql-aliyun",
      measures: ["superstore_orders.sales"],
      dimensions: [{ field: "superstore_orders.region" }],
      limit: 5
    };

    const post = async (id: string, name: string, args: Record<string, unknown>, headers: Record<string, string> = {}) => {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        signal: AbortSignal.timeout(5_000),
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TOKEN}`,
          ...headers
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
      });
      return res.json() as Promise<{ result?: { isError?: boolean; content?: Array<{ text?: string }>; _meta?: { lucy?: { appliedVersion?: string; businessDate?: string; valueKind?: string } } } }>;
    };

    try {
      const missing = await post("missing-intent", "lucy_begin_question", {});
      expect(missing.result?.isError).toBe(true);
      const missingAudit = await waitForAuditRow("missing-intent");
      expect(missingAudit.error_detail).toBe("missing_intent_summary");

      const stillQueries = await post("after-missing-intent", "lucy_query", queryArgs);
      expect(stillQueries.result?.isError).not.toBe(true);
      expect(upstreamIds).toContain("after-missing-intent");

      const ctDb = new Database(auditDbPath, { readonly: true });
      const turnsBefore = ctDb.prepare("SELECT COUNT(*) AS n FROM conversation_turns").get() as { n: number };
      expect(turnsBefore.n).toBe(0);
      ctDb.close();

      const begun = await post("bind-begin", "lucy_begin_question", { intentSummary: "查询销售额", question: "各地区销售额" }, { "mcp-session-id": "session-bind" });
      const bound = await post("bind-query", "lucy_query", queryArgs, { "mcp-session-id": "session-bind" });
      expect(bound.result?.isError).not.toBe(true);
      const bindAudit = await waitForAuditRow("bind-query");
      // 空桑基修复 Spec §2 D3：same-session begin 后无 header 的 tools/call → explicit + high。
      expect(bindAudit.turn_attribution_mode).toBe("explicit");
      expect(bindAudit.turn_attribution_confidence).toBe("high");
      const beginText = begun.result?.content?.[0]?.text ?? "";
      const { turnId } = JSON.parse(beginText) as { turnId: string };
      const turnDb = new Database(auditDbPath, { readonly: true });
      const turnRow = turnDb.prepare("SELECT question_source FROM conversation_turns WHERE turn_id = ?").get(turnId) as { question_source: string };
      expect(turnRow.question_source).toBe("reported_tool");
      turnDb.close();

      await post("budget-begin", "lucy_begin_question", { intentSummary: "问询预算" }, { "mcp-session-id": "session-budget" });
      const { QUESTION_BUDGET_MAX_CALLS } = await import("../proxy/question-experience.js");
      for (let i = 0; i < QUESTION_BUDGET_MAX_CALLS; i += 1) {
        const ok = await post(`budget-${i}`, "lucy_query", queryArgs, { "mcp-session-id": "session-budget" });
        expect(ok.result?.isError).not.toBe(true);
      }
      expect(upstreamIds.filter(id => /^budget-\d+$/.test(id))).toEqual(
        Array.from({ length: QUESTION_BUDGET_MAX_CALLS }, (_, i) => "budget-" + i)
      );
      const stopped = await post("budget-stop", "lucy_query", queryArgs, { "mcp-session-id": "session-budget" });
      const stoppedPayload = JSON.parse(stopped.result?.content?.[0]?.text ?? "{}") as { reason?: string; partial?: boolean; continuable?: boolean };
      expect(stoppedPayload.reason).toBe("question_budget_exhausted");
      expect(stoppedPayload.partial).toBe(true);
      expect(stoppedPayload.continuable).toBe(true);
      expect(upstreamIds).not.toContain("budget-stop");
      const stopAudit = await waitForAuditRow("budget-stop", 3000);
      expect(stopAudit.outcome).toBe("budget_stop");
      expect(stopAudit.failure_dimension == null || stopAudit.failure_dimension === "").toBe(true);

      const continued = await post("budget-continue", "lucy_query", queryArgs, {
        "mcp-session-id": "session-budget",
        "x-lucy-question-continue": String(stopAudit.lucy_turn_id)
      });
      expect(continued.result?.isError).not.toBe(true);
      expect(upstreamIds).toContain("budget-continue");

      const pushdown = await post("pushdown-query", "lucy_query", queryArgs, { "mcp-session-id": "session-push" });
      expect(pushdown.result?.isError).toBe(true);
      expect(pushdown.result?.content?.[0]?.text ?? "").not.toContain("STRUCT");
      const pushdownAudit = await waitForAuditRow("pushdown-query");
      expect(pushdownAudit.compiler_reason).toBe("filter_pushdown");
      expect(pushdownAudit.failure_dimension).toBe("过滤条件下推");
      expect(String(pushdownAudit.generated_sql)).toContain("AS field");

      const truncated = await post("truncated-query", "lucy_query", queryArgs);
      expect(truncated.result?.isError).toBe(true);
      const truncatedAudit = await waitForAuditRow("truncated-query");
      expect(truncatedAudit.compiler_reason).toBe("filter_pushdown");
      expect(truncatedAudit.generated_sql == null || truncatedAudit.generated_sql === "").toBe(true);

      process.env.LUCY_FILTER_PUSHDOWN_GUARD = "off";
      const forwarded = await post("pushdown-off", "lucy_query", queryArgs);
      expect(forwarded.result?.isError).not.toBe(true);
      expect(forwarded.result?.content?.[0]?.text ?? "").toContain("STRUCT");
      const forwardedAudit = await waitForAuditRow("pushdown-off");
      expect(forwardedAudit.compiler_reason == null || forwardedAudit.compiler_reason === "").toBe(true);

      delete process.env.LUCY_FILTER_PUSHDOWN_GUARD;
      registerPublishedVersion("superstore_orders", {
        version: "demo-v1",
        businessDate: "2026-10-01",
        valueKind: "实际"
      });
      const versioned = await post("version-query", "lucy_query", queryArgs);
      expect(versioned.result?._meta?.lucy?.appliedVersion).toBe("demo-v1");
      expect(versioned.result?._meta?.lucy?.businessDate).toBe("2026-10-01");
      expect(versioned.result?._meta?.lucy?.valueKind).toBe("实际");
      const versionAudit = await waitForAuditRow("version-query");
      expect(versionAudit.applied_version).toBe("demo-v1");
    } finally {
      delete process.env.LUCY_FILTER_PUSHDOWN_GUARD;
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  }, 20_000);
});
