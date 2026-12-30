/**
 * REQ-0284 SC-09 / OAE-09 — publish-authority generation mismatch public envelope.
 *
 * Reproduces the UAT fixture: a published detail fixture whose
 * `serving-generation.json` generationId was rewritten so the serving generation
 * differs from the execution generation and the expected exposure set. Both
 * `lucy_query` and `lucy_explain_query` must carry the publish-sync receipt
 * instead of a generic field-exposure denial, while real permission refusals
 * keep no sync fields.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publishDetailFixture } from "./helpers/detail-publish.js";

const TOKEN_FULL = "gm-full-token";
const TOKEN_CATALOG = "gm-catalog-token";
const INTERNAL_TOKEN = "gm-internal-token";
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

let projectRoot: string;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = [
  "KTX_PROJECT_ROOT", "LUCY_AUDIT_DB", "KTX_INTERNAL_TOKEN", "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT", "LUCY_CONTENT_ROOT", "LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION",
  "LUCY_QUERY_REQUIRE_BUSINESS_MEASURES"
] as const;

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-gm-envelope-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "sqlite-demo", "_schema"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "_schema", "main.yaml"), MANIFEST_YAML, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "orders.yaml"), ORDERS_OVERLAY, "utf8");
  await writeFile(path.join(projectRoot, "semantic-layer", "sqlite-demo", "people.yaml"), PEOPLE_OVERLAY, "utf8");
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

/** Mirrors the UAT fixture: rewrite serving-generation generationId, restart. */
async function writeGenerationMismatch(): Promise<void> {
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
}

describe("REQ-0284 SC-09 generation mismatch public envelopes", () => {
  it("query and explain carry the publish-sync receipt; a permission refusal does not", async () => {
    await publishDetailFixture(projectRoot);
    await writeGenerationMismatch();
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const query = await callTool(proxy.port, TOKEN_FULL, "gm-query", "lucy_query", ORDERS_DETAIL);
      expect(query.result?.isError).toBe(true);
      expect(query.data?.reason).toBe("field_exposure_unavailable");
      expect(query.data?.detail_reason).toBe("generation_mismatch");
      expect(query.data?.recovery).toMatchObject({
        owner: "governance",
        action: "handoff",
        phase: "planning",
        executionStatus: "not_executed",
        traceId: expect.any(String)
      });
      expect((query.data?.next_step as { retryable?: boolean } | undefined)?.retryable).toBe(true);
      expect((query.data?.feedback as { category?: string } | undefined)?.category).toBe("governance");
      expect(query.data?.message).not.toMatch(/^Access denied/);
      expect(query.text).not.toMatch(/^Access denied/);
      expect(query.data?.reason).not.toBe("serving_generation_mismatch");
      expect(query.data?.reason).not.toBe("expected_set_generation_mismatch");
      expect(JSON.stringify(query.data)).not.toContain("serving_generation_mismatch");
      expect(JSON.stringify(query.data)).not.toContain("expected_set_generation_mismatch");
      expect(query.data?.owner).toBeUndefined();
      expect(query.data?.action).toBeUndefined();
      expect(JSON.stringify(query.data)).not.toContain("sync_semantic_index");

      const explain = await callTool(
        proxy.port,
        TOKEN_FULL,
        "gm-explain",
        "lucy_explain_query",
        ORDERS_DETAIL
      );
      expect(explain.result?.isError).toBeUndefined();
      const explainData = JSON.parse(explain.text) as Record<string, unknown>;
      expect(explainData.detailExecutable).toBe(false);
      expect(explainData.detailPlanning).toMatchObject({
        available: false,
        denyReason: "field_exposure_unavailable",
        detail_reason: "generation_mismatch",
        recovery: {
          owner: "governance",
          action: "handoff",
          phase: "planning",
          executionStatus: "not_executed",
          traceId: expect.any(String)
        }
      });
      const planning = explainData.detailPlanning as Record<string, unknown>;
      expect((planning.next_step as { retryable?: boolean } | undefined)?.retryable).toBe(true);
      expect(typeof (planning.recovery as { traceId?: unknown } | undefined)?.traceId).toBe("string");
      expect(JSON.stringify(explainData)).not.toContain("serving_generation_mismatch");
      expect(JSON.stringify(explainData)).not.toContain("expected_set_generation_mismatch");

      // Real tool-permission refusal in the same state keeps no sync fields.
      const denied = await callTool(
        proxy.port,
        TOKEN_CATALOG,
        "gm-permission",
        "lucy_query",
        ORDERS_DETAIL
      );
      expect(denied.result?.isError).toBe(true);
      expect(denied.data?.detail_reason).toBeUndefined();
      expect(denied.data?.recovery).toBeUndefined();
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });

  it("a real field-permission refusal (field_not_exposed) keeps no detail_reason/recovery", async () => {
    await publishDetailFixture(projectRoot, {
      ["sqlite-demo\0main\0orders"]: JSON.stringify({
        version: 1,
        source: { connectionId: "sqlite-demo", schema: "main", sourceName: "orders" },
        excluded_columns: ["region"]
      })
    });
    const seen: Seen[] = [];
    const proxy = await startProxy(seen);
    try {
      const out = await callTool(proxy.port, TOKEN_FULL, "field-denied", "lucy_query", ORDERS_DETAIL);
      expect(out.result?.isError).toBe(true);
      expect(out.data?.reason).toBe("field_not_exposed");
      expect(out.data?.detail_reason).toBeUndefined();
      expect(out.data?.recovery).toBeUndefined();
      expect(seen.filter((entry) => entry.toolName === "sl_query")).toHaveLength(0);
    } finally {
      await proxy.close();
    }
  });
});
