/**
 * REQ-0212 §2.1 / REQ-0284 §2.6.3 — a new source that is absent from the
 * serving generation after a published baseline must project the
 * publish-authority subcode `index_not_synced` (pending source changes, no
 * reindex), not collapse into `definition_or_generation_unavailable`.
 *
 * The already published source keeps serving detail rows from the current
 * generation, and real permission denials keep no detail_reason/recovery.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishDetailFixture } from "./helpers/detail-publish.js";

const TOKEN_FULL = "ins-full-token";
const TOKEN_CATALOG = "ins-catalog-token";
const INTERNAL_TOKEN = "ins-internal-token";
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
  catalog_only:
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
users:
  - id: demo_agent
    enabled: true
    role: sqlite_full
    tokens:
      - hash: "${hash(TOKEN_FULL)}"
        label: full
        created: 2026-12-05
  - id: catalog_agent
    enabled: true
    role: catalog_only
    tokens:
      - hash: "${hash(TOKEN_CATALOG)}"
        label: catalog
        created: 2026-12-05
defaults:
  deny_tools: []
`;

const ORDERS_TABLE = `  orders:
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
`;

const PEOPLE_TABLE = `  people:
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

const MANIFEST_BASELINE_YAML = `tables:\n${ORDERS_TABLE}`;
const MANIFEST_WITH_PEOPLE_YAML = `tables:\n${ORDERS_TABLE}${PEOPLE_TABLE}`;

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
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ins-envelope-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "sqlite-demo", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "_schema", "main.yaml"), MANIFEST_BASELINE_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "orders.yaml"), ORDERS_OVERLAY, "utf8");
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

/** Append a new source to the schema manifest and add its overlay, without reindex. */
async function writePendingNewSource(): Promise<void> {
  await writeFile(
    path.join(projectRoot, "semantic-layer", "sqlite-demo", "_schema", "main.yaml"),
    MANIFEST_WITH_PEOPLE_YAML,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", "sqlite-demo", "people.yaml"),
    PEOPLE_OVERLAY,
    "utf8"
  );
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
    const queryArgs = params?.arguments as {
      dimensions?: Array<{ field?: string }>;
      measures?: unknown[];
    } | undefined;
    const dimensionNames = (queryArgs?.dimensions ?? [])
      .map((dimension) => (typeof dimension.field === "string" ? dimension.field.split(".").at(-1) : undefined))
      .filter((name): name is string => Boolean(name));
    const hasMeasure = Array.isArray(queryArgs?.measures) && queryArgs.measures.length > 0;
    const headers = [...dimensionNames, ...(hasMeasure ? ["_detail_row_count"] : [])];
    const row = headers.map((header) =>
      header === "_detail_row_count" ? 1 : header === "amount" ? 100 : "East"
    );
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0", id: body?.id,
      result: { content: [{ type: "text", text: JSON.stringify({ headers, rows: [row], truncated: false }) }] }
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

type ToolReply = {
  wire: string;
  text: string;
  data?: Record<string, unknown>;
  result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
};

async function callTool(
  port: number,
  token: string,
  id: string,
  name: string,
  args: unknown
): Promise<ToolReply> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "mcp-session-id": "sess-1"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
  });
  const wire = await res.text();
  const body = JSON.parse(wire) as {
    result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> };
  };
  return {
    wire,
    text: body.result?.content?.[0]?.text ?? "",
    data: body.result?.data,
    result: body.result
  };
}

describe("REQ-0212 / REQ-0284 index_not_synced public envelopes", () => {
  it("new unpublished source after a published baseline reports index_not_synced for query and explain; published source still serves", async () => {
    await publishDetailFixture(projectRoot);
    await writePendingNewSource();
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const query = await callTool(proxy.port, TOKEN_FULL, "ins-query", "lucy_query", PEOPLE_DETAIL);
      expect(query.result?.isError).toBe(true);
      expect(query.data?.reason).toBe("field_exposure_unavailable");
      expect(query.data?.detail_reason).toBe("index_not_synced");
      expect(query.data?.recovery).toMatchObject({
        owner: "governance",
        action: "handoff",
        phase: "planning",
        executionStatus: "not_executed",
        traceId: expect.any(String)
      });
      const queryRecovery = query.data?.recovery as Record<string, unknown>;
      expect(typeof queryRecovery.traceId).toBe("string");
      expect(query.data?.message).not.toMatch(/^Access denied/);
      expect(query.text).not.toMatch(/^Access denied/);
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);

      const explain = await callTool(
        proxy.port,
        TOKEN_FULL,
        "ins-explain",
        "lucy_explain_query",
        PEOPLE_DETAIL
      );
      expect(explain.result?.isError).toBeUndefined();
      const explainData = JSON.parse(explain.text) as Record<string, unknown>;
      expect(explainData.detailExecutable).toBe(false);
      expect(explainData.detailPlanning).toMatchObject({
        available: false,
        denyReason: "field_exposure_unavailable",
        reason: "field_exposure_unavailable",
        detail_reason: "index_not_synced",
        recovery: {
          owner: "governance",
          action: "handoff",
          phase: "planning",
          executionStatus: "not_executed",
          traceId: expect.any(String)
        }
      });
      const explainPlanning = explainData.detailPlanning as Record<string, unknown>;
      const explainRecovery = explainPlanning.recovery as Record<string, unknown>;
      expect(typeof explainRecovery.traceId).toBe("string");
      // Same recovery shape as lucy_query; only the per-request traceId differs.
      expect(explainRecovery).toEqual({ ...queryRecovery, traceId: expect.any(String) });
      if (explainPlanning.trace_id !== undefined) {
        expect(explainPlanning.trace_id).toBe(explainRecovery.traceId);
      }

      // Already published source keeps serving from the current generation.
      const orders = await callTool(proxy.port, TOKEN_FULL, "ins-orders", "lucy_query", ORDERS_DETAIL);
      expect(orders.result?.isError).toBeUndefined();
      expect(orders.text).not.toMatch(/^Access denied|field_exposure_unavailable/);
      const forwarded = seen.filter((entry) => entry.toolName === "sl_query");
      expect(forwarded).toHaveLength(1);
      const dims = ((forwarded[0]!.args as { dimensions?: Array<{ field: string }> }).dimensions ?? [])
        .map((dimension) => dimension.field);
      expect(dims).toEqual(["orders.order_id", "orders.region", "orders.amount"]);
      const ordersPayload = JSON.parse(orders.text) as { headers?: string[]; rows?: unknown[][] };
      expect(ordersPayload.headers).toEqual(["region", "amount"]);
      expect(ordersPayload.rows).toHaveLength(1);

      // Real tool-permission refusal keeps no detail_reason/recovery.
      const denied = await callTool(proxy.port, TOKEN_CATALOG, "ins-permission", "lucy_query", PEOPLE_DETAIL);
      expect(denied.result?.isError).toBe(true);
      expect(denied.data?.detail_reason).toBeUndefined();
      expect(denied.data?.recovery).toBeUndefined();
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(1);
    } finally {
      await proxy.close();
    }
  });

  it("generation mismatch keeps its own publish-sync envelope", async () => {
    await writeFile(
      path.join(projectRoot, "semantic-layer", "sqlite-demo", "_schema", "main.yaml"),
      MANIFEST_WITH_PEOPLE_YAML,
      "utf8"
    );
    await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "people.yaml"), PEOPLE_OVERLAY, "utf8");
    await publishDetailFixture(projectRoot);
    const dir = path.join(projectRoot, ".ktx-ui/field-exposure");
    const file = path.join(dir, "serving-generation.json");
    const state = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    const previousGenerationId = String(state.generationId);
    await writeFile(
      file,
      JSON.stringify({ ...state, generationId: `${previousGenerationId}-next` }),
      "utf8"
    );
    await writeFile(
      path.join(dir, "expected-ledgers.json"),
      JSON.stringify({
        schemaVersion: 1,
        generationId: previousGenerationId,
        expectedSetRequired: false,
        sources: []
      }),
      "utf8"
    );
    const { resetFieldExposureRuntimeForTests } = await import("../proxy/field-exposure.js");
    resetFieldExposureRuntimeForTests();
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const query = await callTool(proxy.port, TOKEN_FULL, "ins-gm-query", "lucy_query", ORDERS_DETAIL);
      expect(query.result?.isError).toBe(true);
      expect(query.data?.reason).toBe("field_exposure_unavailable");
      expect(query.data?.detail_reason).toBe("generation_mismatch");
      expect(query.data?.recovery).toMatchObject({
        owner: "governance",
        action: "handoff",
        phase: "planning",
        executionStatus: "not_executed"
      });
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });
});
