/**
 * REQ-0284 §2.2.5 / SC-05 / SC-13 — Hidden vs unknown column indistinguishability
 * on trimmed exposure sources across query and explain (canonical & legacy).
 *
 * Verifies:
 * 1. Unit level: validateQueryFieldsAgainstExposure rejects both hidden columns
 *    (`excluded_by_exposure`) and unknown columns (`not_in_visible_allowlist`)
 *    with `field_not_exposed` when a source is in `trimmed` mode and positive
 *    declared fields are provided.
 * 2. Proxy loopback level: on a trimmed source, `data_query_run`/`lucy_query`
 *    and `data_query_explain`/`lucy_explain_query` return byte-identical public
 *    `field_not_exposed` responses (no `detail_reason`, no `recovery`, zero
 *    upstream hits) for hidden vs nonexistent columns in `dimensions` and
 *    `order_by`, while still allowing declared visible columns & measures.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bootstrapEmptyServingGeneration,
  FIELD_NOT_EXPOSED,
  sourceKeyFromRef,
  validateQueryFieldsAgainstExposure,
  type ActivatedSnapshot,
  type SourceMapLookup
} from "../proxy/field-exposure.js";

const TABLE_TOKEN = "req0284-indist-token";
const CONNECTION = "demo";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: fin_agent
    name: Fin Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(TABLE_TOKEN)}"
        label: fin-token
        created: 2026-12-30
    allow:
      tables:
        - dataforai.orders
      tools:
        - lucy_query
        - lucy_explain_query
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  orders:
    table: dataforai.orders
    columns:
      - name: dt
      - name: amt
      - name: secret
`;

const OVERLAY_YAML = `columns:
  - name: dt
  - name: amt
  - name: secret
measures:
  - name: revenue
    expr: sum(amt)
`;

describe("REQ-0284 §2.2.5 unit: positive visible allowlist on trimmed exposure", () => {
  const src = { connectionId: "demo", schema: "dataforai", sourceName: "orders" };
  const key = sourceKeyFromRef(src);
  const ledgerYaml = `version: 1
source:
  connectionId: demo
  schema: dataforai
  sourceName: orders
excluded_columns:
  - secret
updated_at: "2026-12-30T00:00:00Z"
`;
  const base = bootstrapEmptyServingGeneration("gen-req0284-unit");
  const trimmedSnap: ActivatedSnapshot = {
    ...base,
    exposureLedgersBySource: new Map([[key, ledgerYaml]]),
    exposureDigestPerSource: new Map([[key, "sha256:trimmed-unit"]]),
    expectedSetLoad: {
      state: "ready",
      set: new Set([key]),
      digest: "sha256:expected-unit",
      generationId: "gen-req0284-unit",
      expectedSetRequired: true
    }
  };
  const lookup: SourceMapLookup = {
    resolveSource(name, conn) {
      if (name === "orders" && (!conn || conn === "demo")) return src;
      return null;
    },
    declaredFields(ref) {
      if (ref.connectionId === "demo" && ref.schema === "dataforai" && ref.sourceName === "orders") {
        return {
          columns: new Set(["dt", "amt", "secret"]),
          measures: new Set(["revenue"]),
          segments: new Set()
        };
      }
      return null;
    }
  };

  it("denies hidden column (excluded_by_exposure) and unknown column (not_in_visible_allowlist) with field_not_exposed", () => {
    const hidden = validateQueryFieldsAgainstExposure(
      { connectionId: "demo", dimensions: [{ field: "orders.secret" }], measures: ["orders.revenue"] },
      lookup,
      trimmedSnap
    );
    const unknown = validateQueryFieldsAgainstExposure(
      { connectionId: "demo", dimensions: [{ field: "orders.nonexistent_xyz" }], measures: ["orders.revenue"] },
      lookup,
      trimmedSnap
    );
    expect(hidden.denyReason).toBe(FIELD_NOT_EXPOSED);
    expect(unknown.denyReason).toBe(FIELD_NOT_EXPOSED);
    expect(hidden.denyReason === FIELD_NOT_EXPOSED && hidden.attribution.internalReason).toBe("excluded_by_exposure");
    expect(unknown.denyReason === FIELD_NOT_EXPOSED && unknown.attribution.internalReason).toBe("not_in_visible_allowlist");
  });

  it("allows declared visible columns and declared measures in dimensions, measures, and order_by", () => {
    const ok = validateQueryFieldsAgainstExposure(
      {
        connectionId: "demo",
        dimensions: [{ field: "orders.dt" }],
        measures: ["orders.revenue"],
        order_by: [{ field: "orders.revenue", direction: "desc" }, { field: "orders.dt", direction: "asc" }]
      },
      lookup,
      trimmedSnap
    );
    expect(ok.denyReason).toBeNull();
  });

  it("denies unknown column in order_by and measures[].expr with field_not_exposed", () => {
    const unkOrder = validateQueryFieldsAgainstExposure(
      {
        connectionId: "demo",
        dimensions: [{ field: "orders.dt" }],
        measures: ["orders.revenue"],
        order_by: [{ field: "orders.nonexistent_order", direction: "asc" }]
      },
      lookup,
      trimmedSnap
    );
    const unkExpr = validateQueryFieldsAgainstExposure(
      {
        connectionId: "demo",
        dimensions: [{ field: "orders.dt" }],
        measures: [{ expr: "sum(orders.nonexistent_col)", name: "x" }]
      },
      lookup,
      trimmedSnap
    );
    expect(unkOrder.denyReason).toBe(FIELD_NOT_EXPOSED);
    expect(unkExpr.denyReason).toBe(FIELD_NOT_EXPOSED);
  });
});

describe("REQ-0284 §2.2.5 proxy loopback: hidden vs unknown indistinguishable on query & explain", () => {
  let projectRoot: string;
  let prevRoot: string | undefined;
  let prevContentRoot: string | undefined;
  let prevUpstreamHost: string | undefined;
  let prevUpstreamPort: string | undefined;
  let prevBudget: string | undefined;
  let prevAuditDb: string | undefined;

  beforeEach(async () => {
    vi.resetModules();
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "req0284-indist-"));
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
    const schemaDir = path.join(projectRoot, "semantic-layer", CONNECTION, "_schema");
    await mkdir(schemaDir, { recursive: true });
    await writeFile(path.join(schemaDir, "dataforai.yaml"), SCHEMA_YAML, "utf8");
    await writeFile(path.join(projectRoot, "semantic-layer", CONNECTION, "orders.yaml"), OVERLAY_YAML, "utf8");

    prevRoot = process.env.KTX_PROJECT_ROOT;
    prevContentRoot = process.env.LUCY_CONTENT_ROOT;
    prevUpstreamHost = process.env.LUCY_PROXY_UPSTREAM_HOST;
    prevUpstreamPort = process.env.LUCY_PROXY_UPSTREAM_PORT;
    prevBudget = process.env.LUCY_QUESTION_BUDGET;
    prevAuditDb = process.env.LUCY_AUDIT_DB;
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_QUESTION_BUDGET = "off";
    process.env.LUCY_AUDIT_DB = path.join(projectRoot, "audit.sqlite");
  });

  afterEach(async () => {
    const restore = (k: string, v: string | undefined) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    };
    restore("KTX_PROJECT_ROOT", prevRoot);
    restore("LUCY_CONTENT_ROOT", prevContentRoot);
    restore("LUCY_PROXY_UPSTREAM_HOST", prevUpstreamHost);
    restore("LUCY_PROXY_UPSTREAM_PORT", prevUpstreamPort);
    restore("LUCY_QUESTION_BUDGET", prevBudget);
    restore("LUCY_AUDIT_DB", prevAuditDb);
    await rm(projectRoot, { recursive: true, force: true });
  });

  async function withTrimmedProxy(fn: (port: number, upstreamHits: () => number) => Promise<void>) {
    let hits = 0;
    const upstream: Server = createServer((req: IncomingMessage, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        hits += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { content: [{ type: "text", text: JSON.stringify({ headers: ["dt", "revenue"], rows: [["2026-01-01", 10]] }) }] }
        }));
      });
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", () => r()));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    const fe = await import("../proxy/field-exposure.js");
    fe.resetFieldExposureRuntimeForTests();
    const src = { connectionId: CONNECTION, schema: "dataforai", sourceName: "orders" };
    const key = fe.sourceKeyFromRef(src);
    const ledger = `version: 1\nsource:\n  connectionId: ${CONNECTION}\n  schema: dataforai\n  sourceName: orders\nexcluded_columns:\n  - secret\nupdated_at: "2026-12-30T00:00:00Z"\n`;
    const base = fe.bootstrapEmptyServingGeneration("gen-req0284-proxy");
    const snap = {
      ...base,
      exposureLedgersBySource: new Map([[key, ledger]]),
      exposureDigestPerSource: new Map([[key, "sha256:trimmed-proxy"]]),
      expectedSetLoad: {
        state: "ready" as const,
        set: new Set([key]),
        digest: "sha256:expected-proxy",
        generationId: "gen-req0284-proxy",
        expectedSetRequired: true
      }
    };
    await fe.persistServingGeneration(snap, { projectRoot });

    const { buildProxy } = await import("../proxy/mcp-proxy.js");
    const { resetEffectivePolicyForTests } = await import("../proxy/acl.js");
    resetEffectivePolicyForTests();
    const { server, host } = buildProxy();
    await new Promise<void>((r) => server.listen(0, host, () => r()));
    const port = (server.address() as AddressInfo).port;
    try {
      await fn(port, () => hits);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      await new Promise<void>((r) => upstream.close(() => r()));
    }
  }

  async function callTool(port: number, name: string, args: Record<string, unknown>, id: string) {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TABLE_TOKEN}`,
        "content-type": "application/json",
        accept: "application/json"
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
    });
    const body = await res.json() as { result?: { isError?: boolean; content?: Array<{ text?: string }>; data?: Record<string, unknown> } };
    return {
      isError: body.result?.isError === true,
      text: body.result?.content?.[0]?.text ?? "",
      data: body.result?.data ?? {}
    };
  }

  it("returns identical field_not_exposed envelope for hidden vs unknown column on query & explain (0 upstream hits)", async () => {
    await withTrimmedProxy(async (port, upstreamHits) => {
      for (const tool of ["data_query_run", "data_query_explain", "lucy_query", "lucy_explain_query"]) {
        const hidden = await callTool(port, tool, {
          connectionId: CONNECTION,
          dimensions: [{ field: "orders.secret" }],
          measures: ["orders.revenue"],
          limit: 5
        }, `${tool}-hid`);
        const unknown = await callTool(port, tool, {
          connectionId: CONNECTION,
          dimensions: [{ field: "orders.nonexistent_xyz" }],
          measures: ["orders.revenue"],
          limit: 5
        }, `${tool}-unk`);

        expect(hidden.isError, `${tool} hidden`).toBe(true);
        expect(unknown.isError, `${tool} unknown`).toBe(true);
        expect(hidden.data.reason).toBe(FIELD_NOT_EXPOSED);
        expect(unknown.data.reason).toBe(FIELD_NOT_EXPOSED);
        expect(hidden.data.detail_reason).toBeUndefined();
        expect(unknown.data.detail_reason).toBeUndefined();
        expect(hidden.data.recovery).toBeUndefined();
        expect(unknown.data.recovery).toBeUndefined();
        expect(hidden.data.feedback).toEqual(unknown.data.feedback);
        expect(hidden.text).toBe(unknown.text);
        expect(hidden.text).not.toContain("secret");
        expect(unknown.text).not.toContain("nonexistent_xyz");
      }

      // Also verify order_by hidden vs unknown parity
      const ordHid = await callTool(port, "data_query_run", {
        connectionId: CONNECTION,
        dimensions: [{ field: "orders.dt" }],
        measures: ["orders.revenue"],
        order_by: [{ field: "orders.secret", direction: "asc" }],
        limit: 5
      }, "ord-hid");
      const ordUnk = await callTool(port, "data_query_run", {
        connectionId: CONNECTION,
        dimensions: [{ field: "orders.dt" }],
        measures: ["orders.revenue"],
        order_by: [{ field: "orders.nonexistent_ord", direction: "asc" }],
        limit: 5
      }, "ord-unk");
      expect(ordHid.data.reason).toBe(FIELD_NOT_EXPOSED);
      expect(ordUnk.data.reason).toBe(FIELD_NOT_EXPOSED);
      expect(ordHid.text).toBe(ordUnk.text);
      expect(upstreamHits()).toBe(0);

      // Valid visible query on the same trimmed source still succeeds!
      const valid = await callTool(port, "data_query_run", {
        connectionId: CONNECTION,
        dimensions: [{ field: "orders.dt" }],
        measures: ["orders.revenue"],
        order_by: [{ field: "orders.revenue", direction: "desc" }],
        limit: 5
      }, "valid-ok");
      expect(valid.isError).toBe(false);
      expect(upstreamHits()).toBe(1);
    });
  });
});
