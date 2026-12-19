/**
 * REQ-0191 Finding 2 × REQ-0183 — SQLite 纯 detail-mode 明细的同代发布前置。
 * 用 r3 实机同形夹具（裸表名 Manifest、`pk: true`、r3 overlay 原文、`sqlite_full` 角色）
 * 证明：未经治理发布／同步索引时拒绝与引擎无关；发布后 SQLite 纯明细按 grain 成交。
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishDetailFixture } from "./helpers/detail-publish.js";

const TOKEN_FULL = "sqlite-detail-full";
const INTERNAL_TOKEN = "sqlite-detail-internal";
const hash = (token: string) => "sha256:" + createHash("sha256").update(token).digest("hex");

const KTX_YAML = `connections:
  sqlite-demo:
    driver: sqlite
    engine: sqlite
    wire_protocol: sqlite
    readonly: true
    enabled_tables:
      - orders
      - people
    path: data/sqlite-demo-fixture.sqlite
    schemas:
      - main
`;

const ACCESS_YAML = `roles:
  sqlite_full:
    permission_model_version: 2
    allow:
      connections:
        - sqlite-demo
      tableSelectors:
        - connection: sqlite-demo
          schema: main
          row_access: all
          names:
            - orders
            - people
      tools:
        - lucy_catalog
        - lucy_query
        - lucy_read_source
        - lucy_explain_query
users:
  - id: demo_agent
    enabled: true
    role: sqlite_full
    tokens:
      - hash: "${hash(TOKEN_FULL)}"
        label: full
        created: 2026-12-05
defaults:
  deny_tools: []
`;

const MANIFEST_YAML = `tables:
  orders:
    table: orders
    columns:
      - name: order_id
        type: number
        nullable: true
        pk: true
      - name: customer_id
        type: number
        nullable: false
      - name: region
        type: string
        nullable: false
      - name: amount
        type: number
        nullable: false
      - name: order_date
        type: string
        nullable: false
  people:
    table: people
    columns:
      - name: region
        type: string
        nullable: true
        pk: true
      - name: manager
        type: string
        nullable: false
`;

const ORDERS_OVERLAY = `name: orders
grain:
  - order_id
measures:
  - name: total_amount
    expr: sum(amount)
  - name: row_count
    expr: count(distinct order_id)
`;

const PEOPLE_OVERLAY = `name: people
grain:
  - region
measures:
  - name: people_count
    expr: count(distinct region)
`;

const ORDERS_DETAIL = {
  connectionId: "sqlite-demo",
  dimensions: [{ field: "orders.region" }, { field: "orders.amount" }],
  limit: 100
};
const PEOPLE_DETAIL = {
  connectionId: "sqlite-demo",
  dimensions: [{ field: "people.region" }, { field: "people.manager" }],
  limit: 100
};

let projectRoot: string;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT", "LUCY_AUDIT_DB", "KTX_INTERNAL_TOKEN", "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT", "LUCY_CONTENT_ROOT", "LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION",
  "LUCY_QUERY_REQUIRE_BUSINESS_MEASURES"
] as const;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-sqlite-detail-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "sqlite-demo", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "_schema", "main.yaml"), MANIFEST_YAML, "utf8");
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_CONTENT_ROOT = ".";
  delete process.env.LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION;
  delete process.env.LUCY_QUERY_REQUIRE_BUSINESS_MEASURES;
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  await rm(projectRoot, { recursive: true, force: true });
});

async function writeOverlays() {
  await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "orders.yaml"), ORDERS_OVERLAY, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "people.yaml"), PEOPLE_OVERLAY, "utf8");
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

type Seen = { toolName?: string; args?: unknown };

async function startProxy(seen: Seen[]): Promise<{ port: number; close: () => Promise<void> }> {
  const upstream: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const raw = await readBody(req);
    let body: Record<string, unknown> | undefined;
    try { body = JSON.parse(raw) as Record<string, unknown>; } catch { body = undefined; }
    const params = body?.params as { name?: string; arguments?: unknown } | undefined;
    seen.push({ toolName: params?.name, args: params?.arguments });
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
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0", id: body?.id,
      result: { content: [{ type: "text", text: JSON.stringify({ rows: [{ region: "East", amount: 100 }], truncated: false }) }] }
    }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  };
}

async function call(port: number, id: string, name: string, args: unknown): Promise<{ text: string; data?: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_FULL}`, "mcp-session-id": "sess-1" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
  });
  const body = await res.json() as { result?: { content?: Array<{ text?: string }>; data?: Record<string, unknown> } };
  return { text: body.result?.content?.[0]?.text ?? "", data: body.result?.data };
}

const forwardedQueries = (seen: Seen[]) => seen.filter((s) => s.toolName === "sl_query");
const forwardedDims = (entry: Seen) =>
  ((entry.args as { dimensions?: Array<{ field: string }> }).dimensions ?? []).map((d) => d.field);

describe("REQ-0191 Finding 2: SQLite pure detail-mode needs a governed activation (REQ-0183 D-G1)", () => {
  it("r3 state — manifest + overlays only on disk, never published: denies before upstream for both sources", async () => {
    await writeOverlays();
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      for (const [id, args] of [["orders", ORDERS_DETAIL], ["people", PEOPLE_DETAIL]] as const) {
        const out = await call(proxy.port, `r3-${id}`, "lucy_query", args);
        expect(out.data?.reason).toBe("field_exposure_unavailable");
        // REQ-0212 §2.2: never-published baseline with pending source overlays maps to index_not_synced.
        expect(out.data?.detail_reason).toBe("index_not_synced");
      }
      expect(forwardedQueries(seen)).toHaveLength(0);
    } finally { await proxy.close(); }
  });

  it("control — the same unpublished state still serves measures + dimensions (r3 6／3-row arm)", async () => {
    await writeOverlays();
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(proxy.port, "measures", "lucy_query", {
        ...ORDERS_DETAIL, measures: ["orders.row_count", "orders.total_amount"]
      });
      expect(out.text).not.toMatch(/Access denied|Invalid arguments/);
      expect(forwardedQueries(seen)).toHaveLength(1);
    } finally { await proxy.close(); }
  });

  it("after a governed activation the same SQLite pure detail succeeds on the overlay grain", async () => {
    await writeOverlays();
    await publishDetailFixture(projectRoot);
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const orders = await call(proxy.port, "pub-orders", "lucy_query", ORDERS_DETAIL);
      expect(orders.text).not.toMatch(/Access denied|Invalid arguments/);
      const people = await call(proxy.port, "pub-people", "lucy_query", PEOPLE_DETAIL);
      expect(people.text).not.toMatch(/Access denied|Invalid arguments/);
      const [ordersQuery, peopleQuery] = forwardedQueries(seen);
      expect(forwardedDims(ordersQuery)).toEqual(["orders.order_id", "orders.region", "orders.amount"]);
      expect(forwardedDims(peopleQuery)).toEqual(["people.region", "people.manager"]);
      const explained = await call(proxy.port, "pub-explain", "lucy_explain_query", ORDERS_DETAIL);
      expect(JSON.parse(explained.text).detailPlanning).toMatchObject({ available: true, grainOrigin: "governed_overlay" });
    } finally { await proxy.close(); }
  });

  it("bare-name SQLite Manifest pk alone is a trusted grain once activated (no overlay)", async () => {
    await publishDetailFixture(projectRoot);
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(proxy.port, "pk-orders", "lucy_query", ORDERS_DETAIL);
      expect(out.text).not.toMatch(/Access denied|Invalid arguments/);
      expect(forwardedDims(forwardedQueries(seen)[0])).toEqual(["orders.order_id", "orders.region", "orders.amount"]);
      const explained = await call(proxy.port, "pk-explain", "lucy_explain_query", ORDERS_DETAIL);
      expect(JSON.parse(explained.text).detailPlanning).toMatchObject({ available: true, grainOrigin: "manifest_pk" });
    } finally { await proxy.close(); }
  });

  it("overlays written to disk after activation are not consumed until re-activated", async () => {
    await publishDetailFixture(projectRoot);
    await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "orders.yaml"),
      "name: orders\ngrain:\n  - region\n", "utf8");
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await call(proxy.port, "late-overlay", "lucy_query", ORDERS_DETAIL);
      expect(out.text).not.toMatch(/Access denied|Invalid arguments/);
      expect(forwardedDims(forwardedQueries(seen)[0])).toContain("orders.order_id");
    } finally { await proxy.close(); }
  });

  it("REQ-0235 D2 (SC-03 / SC-04): detail 规划期内部异常透传 detail_grain_internal_error 且带度量查询不受影响", async () => {
    await writeOverlays();
    await publishDetailFixture(projectRoot);
    vi.doMock("../publish-authority.js", async () => {
      const actual = await vi.importActual<typeof import("../publish-authority.js")>("../publish-authority.js");
      return {
        ...actual,
        readPublishAuthority: vi.fn().mockRejectedValue(new Error("EIO: simulated authority disk failure"))
      };
    });
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      // 1) 无度量明细查询：外层维持 field_exposure_unavailable，内部 detail_reason 透传 detail_grain_internal_error 且 retryable=true
      const out = await call(proxy.port, "d2-err", "lucy_query", ORDERS_DETAIL);
      expect(out.data?.reason).toBe("field_exposure_unavailable");
      expect(out.data?.detail_reason).toBe("detail_grain_internal_error");
      expect((out.data?.next_step as { retryable?: boolean } | undefined)?.retryable).toBe(true);
      expect(forwardedQueries(seen)).toHaveLength(0);

      // 2) lucy_explain_query：detailPlanning 同样透传 detail_grain_internal_error 且 retryable=true
      const explained = await call(proxy.port, "d2-explain", "lucy_explain_query", ORDERS_DETAIL);
      const parsedExplain = JSON.parse(explained.text) as { detailPlanning?: Record<string, unknown> };
      expect(parsedExplain.detailPlanning).toMatchObject({
        available: false,
        denyReason: "field_exposure_unavailable",
        detail_reason: "detail_grain_internal_error"
      });
      expect((parsedExplain.detailPlanning?.next_step as { retryable?: boolean } | undefined)?.retryable).toBe(true);

      // 3) SC-04 对照：带度量查询不走 captureDetailGrainView，照常直达上游
      const withMeasures = await call(proxy.port, "d2-measures", "lucy_query", {
        ...ORDERS_DETAIL,
        measures: ["orders.row_count", "orders.total_amount"]
      });
      expect(withMeasures.text).not.toMatch(/Access denied|Invalid arguments/);
      expect(forwardedQueries(seen)).toHaveLength(1);
    } finally {
      await proxy.close();
      vi.doUnmock("../publish-authority.js");
    }
  });
});
