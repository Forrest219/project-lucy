// REQ-0126 Query-Bind Guard — SC-01/02/05/15/16/17 (+ publish confirm chain).

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampQueryBindProbeTimeoutMs,
  detectL1QueryBindWarnings,
  detectL2QueryBindWarnings,
  queryBindRiskDigest
} from "../semantic-query-bind";
import { runSemanticTableCheck } from "../semantic-checks";
import { buildSemanticModelIndex } from "../semantic-identity";

let projectRoot: string | undefined;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousSkipL2: string | undefined;

const BASE_KTX = `connections:
  customer-db:
    driver: mysql
    schemas:
      - chatbi
    enabled_tables:
      - chatbi.orders_fact
`;

const MANIFEST = `tables:
  orders_metric:
    table: chatbi.orders_fact
    columns:
      - name: order_id
        type: string
      - name: amount
        type: number
`;

const OVERLAY_OK = `name: orders_metric
table: chatbi.orders_fact
grain:
  - order_id
measures:
  - name: revenue
    expr: sum(amount)
`;

const OVERLAY_BAD_REF = `name: orders_metric
table: chatbi.orders_fact
grain:
  - mystery_column
measures:
  - name: revenue
    expr: sum(amount)
`;

async function makeProject(manifestExtra = ""): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-qb-guard-"));
  await writeFile(path.join(root, "ktx.yaml"), BASE_KTX, "utf8");
  await mkdir(path.join(root, "semantic-layer", "customer-db", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "semantic-layer", "customer-db", "_schema", "chatbi.yaml"),
    manifestExtra ? `${MANIFEST}\n${manifestExtra}` : MANIFEST,
    "utf8"
  );
  await writeFile(
    path.join(root, "semantic-layer", "customer-db", "orders_metric.yaml"),
    "name: orders_metric\ntable: chatbi.orders_fact\n",
    "utf8"
  );
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  return root;
}

async function buildFreshServer() {
  const { buildServer } = await import("../index");
  return buildServer();
}

beforeEach(async () => {
  vi.resetModules();
  vi.doMock("../ktx", async () => {
    const actual = await vi.importActual<typeof import("../ktx")>("../ktx");
    return {
      ...actual,
      validateSource: vi.fn(async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "", issues: [] })),
      reindexProject: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" }))
    };
  });
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousSkipL2 = process.env.LUCY_VALIDATION_SKIP_QUERY_BIND_L2;
  process.env.LUCY_VALIDATION_SKIP_QUERY_BIND_L2 = "1";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousSkipL2 === undefined) delete process.env.LUCY_VALIDATION_SKIP_QUERY_BIND_L2;
  else process.env.LUCY_VALIDATION_SKIP_QUERY_BIND_L2 = previousSkipL2;
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    projectRoot = undefined;
  }
});

describe("REQ-0126 query-bind guard", () => {
  it("SC-01: unknown column refs emit QUERY_BIND_REF_UNKNOWN without failing verdict", async () => {
    projectRoot = await makeProject();
    const index = await buildSemanticModelIndex(projectRoot);
    const identity = { connectionId: "customer-db", schema: "chatbi", table: "orders_metric" };
    const check = await runSemanticTableCheck({
      projectRoot,
      index,
      identity,
      candidateOverlay: OVERLAY_BAD_REF,
      skipQueryBindL2: true,
      validateSourceImpl: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "", issues: [] })
    });
    expect(check.verdict).toBe("passed");
    expect(check.reasons.some((r) => r.code === "QUERY_BIND_REF_UNKNOWN")).toBe(true);
  });

  it("SC-02: Manifest expr columns emit QUERY_BIND_MANIFEST_EXPR", async () => {
    projectRoot = await makeProject();
    const reasons = detectL1QueryBindWarnings({
      identity: { connectionId: "customer-db", schema: "chatbi", table: "expr_orders" },
      manifestTable: {
        table: "chatbi.expr_orders",
        columns: [{ name: "derived_amount", type: "number", expr: "price * qty" }]
      },
      overlay: null
    });
    expect(reasons.some((r) => r.code === "QUERY_BIND_MANIFEST_EXPR")).toBe(true);
  });

  it("SC-15: SQL Server no longer emits the inverse two-segment QUERY_BIND_DIALECT_HINT (D1 gate owns it)", () => {
    // REQ-0246 D1 — 三段名、两段名（已知/未知 schema）都由发布窗口门禁处理，
    // query-bind 不再产生「期望两段」的反向 warning。
    const threePart = detectL1QueryBindWarnings({
      identity: { connectionId: "customer-db", schema: "dbo", table: "orders_fact" },
      manifestTable: { table: "db.dbo.orders_fact" },
      overlay: { table: "db.dbo.orders_fact" },
      driver: "sqlserver"
    });
    expect(threePart.some((r) => r.code === "QUERY_BIND_DIALECT_HINT")).toBe(false);

    const twoPartKnown = detectL1QueryBindWarnings({
      identity: { connectionId: "customer-db", schema: "dbo", table: "orders" },
      manifestTable: { table: "dbo.orders" },
      overlay: { table: "dbo.orders" },
      conn: { driver: "mssql" }
    });
    expect(twoPartKnown.some((r) => r.code === "QUERY_BIND_DIALECT_HINT")).toBe(false);

    const twoPartUnknown = detectL1QueryBindWarnings({
      identity: { connectionId: "customer-db", schema: "BIDM", table: "dm_app_test_voucher_sum" },
      manifestTable: { table: "BIDM.dm_app_test_voucher_sum" },
      overlay: { table: "BIDM.dm_app_test_voucher_sum" },
      engine: "sqlserver"
    });
    expect(twoPartUnknown.some((r) => r.code === "QUERY_BIND_DIALECT_HINT")).toBe(false);
  });

  it("SC-15b: Doris two-segment expectation still emits QUERY_BIND_DIALECT_HINT (branch unchanged)", () => {
    const reasons = detectL1QueryBindWarnings({
      identity: { connectionId: "doris-db", schema: "catalog", table: "orders" },
      manifestTable: { table: "catalog.orders" },
      overlay: { table: "catalog.orders" },
      conn: { driver: "apache-doris" }
    });
    expect(reasons.some((r) => r.code === "QUERY_BIND_DIALECT_HINT")).toBe(true);
  });

  it("SC-16: import dropped columns/joins keys surface QUERY_BIND_IMPORT_DROPPED", () => {
    const reasons = detectL1QueryBindWarnings({
      identity: { connectionId: "customer-db", schema: "chatbi", table: "orders_metric" },
      manifestTable: { columns: [] },
      overlay: {},
      importDroppedKeys: ["columns", "joins"]
    });
    expect(reasons.some((r) => r.code === "QUERY_BIND_IMPORT_DROPPED")).toBe(true);
  });

  it("REQ-0115 ANA-05: measure/segment output names and string literals do not false-positive QUERY_BIND_REF_UNKNOWN", () => {
    const clean = detectL1QueryBindWarnings({
      identity: { connectionId: "duckdb-demo", schema: "main", table: "orders" },
      manifestTable: {
        table: "orders",
        columns: [
          { name: "order_id", type: "number" },
          { name: "region", type: "string" },
          { name: "amount", type: "number" }
        ]
      },
      overlay: {
        name: "orders",
        grain: ["order_id"],
        measures: [
          { name: "total_amount", expr: "sum(amount)" },
          { name: "row_count", expr: "count(distinct order_id)" }
        ],
        segments: [
          { name: "east_only", expr: "region = 'East' and amount > 0" }
        ]
      },
      driver: "duckdb"
    });
    expect(clean).toEqual([]);

    const badMeasureExpr = detectL1QueryBindWarnings({
      identity: { connectionId: "duckdb-demo", schema: "main", table: "orders" },
      manifestTable: {
        table: "orders",
        columns: [{ name: "order_id", type: "number" }]
      },
      overlay: {
        name: "orders",
        grain: ["order_id"],
        measures: [{ name: "total_amount", expr: "sum(ghost_amount)" }]
      },
      driver: "duckdb"
    });
    expect(badMeasureExpr.some((r) => r.code === "QUERY_BIND_REF_UNKNOWN")).toBe(true);
  });

  it("SC-17: probe failure yields blocked_evidence and never TABLE_MISSING", async () => {
    projectRoot = await makeProject();
    const index = await buildSemanticModelIndex(projectRoot);
    const identity = { connectionId: "customer-db", schema: "chatbi", table: "orders_metric" };
    const check = await runSemanticTableCheck({
      projectRoot,
      index,
      identity,
      candidateOverlay: OVERLAY_OK,
      validateSourceImpl: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "", issues: [] }),
      queryBindDeps: {
        readLiveTables: vi.fn(async () => ({
          status: "error" as const,
          connectionId: "customer-db",
          schema: "chatbi",
          tables: [],
          fetchedAt: new Date().toISOString(),
          cached: false,
          wireProtocol: "mysql" as const,
          reason: "CONNECTION_FAILED" as const
        })),
        readSchemaColumns: vi.fn()
      }
    });
    expect(check.layers.executionEvidence.status).toBe("blocked_evidence");
    expect(check.reasons.some((r) => r.code === "QUERY_BIND_TABLE_MISSING")).toBe(false);
  });

  it("SC-17b: probe timeout clamp defaults to 10s within [2s,30s]", () => {
    expect(clampQueryBindProbeTimeoutMs(undefined)).toBe(10_000);
    expect(clampQueryBindProbeTimeoutMs(1_000)).toBe(2_000);
    expect(clampQueryBindProbeTimeoutMs(60_000)).toBe(30_000);
  });

  it(
    "SC-05/06: publish requires acknowledgeQueryBindRisk; confirmed publish audits queryBindAcknowledged",
    async () => {
    projectRoot = await makeProject();
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    const app = await buildFreshServer();
    await app.ready();

    const validateRes = await request(app.server)
      .post("/api/semantic-assets/validate")
      .send({ files: [{ filename: "orders_metric.yaml", content: OVERLAY_BAD_REF }] });
    expect(validateRes.status).toBe(200);
    expect(validateRes.body.data.valid).toBe(true);
    expect(validateRes.body.data.queryBindRisks?.length).toBeGreaterThan(0);
    expect(validateRes.body.data.riskDigest).toBeTruthy();

    const validationId = validateRes.body.data.validationId as string;
    const blocked = await request(app.server)
      .post("/api/semantic-assets/publish")
      .send({ validationId });
    expect(blocked.status).toBe(409);
    expect(blocked.body.data.pendingConfirmations).toContain("acknowledgeQueryBindRisk");

  const digest = validateRes.body.data.riskDigest as string;
    expect(queryBindRiskDigest(validateRes.body.data.queryBindRisks)).toBe(digest);

    const retry = await request(app.server)
      .post("/api/semantic-assets/publish")
      .send({
        validationId,
        acknowledgeQueryBindRisk: true,
        ...(blocked.body.data.pendingConfirmations?.includes("allowManifestShadow")
          ? { allowManifestShadow: true }
          : {}),
        ...(blocked.body.data.pendingConfirmations?.includes("confirmOverwrite")
          ? { confirmOverwrite: true }
          : {})
      });
    expect(retry.status).toBe(200);
    expect(retry.body.data.release.queryBindAcknowledged).toBe(true);
    expect(retry.body.data.release.queryBindRiskDigest).toBe(digest);

    const onDisk = await readFile(
      path.join(projectRoot, "semantic-layer/customer-db/orders_metric.yaml"),
      "utf8"
    );
    expect(onDisk).toContain("mystery_column");
    await app.close();
    },
    30_000
  );

  it("L2 live: TABLE_MISSING when probe succeeds but table absent", async () => {
    projectRoot = await makeProject();
    const index = await buildSemanticModelIndex(projectRoot);
    const identity = { connectionId: "customer-db", schema: "chatbi", table: "orders_metric" };
    const l2 = await detectL2QueryBindWarnings(
      projectRoot,
      identity,
      { table: "chatbi.orders_fact", columns: [{ name: "order_id", type: "string" }] },
      { table: "chatbi.orders_fact", grain: ["order_id"] },
      {
        queryBindDeps: {
          readLiveTables: vi.fn(async () => ({
            status: "ok" as const,
            connectionId: "customer-db",
            schema: "chatbi",
            tables: [{ table: "other_table", tableType: "BASE TABLE" as const, columnCount: 1 }],
            fetchedAt: new Date().toISOString(),
            cached: false,
            wireProtocol: "mysql" as const
          })),
          readSchemaColumns: vi.fn()
        }
      }
    );
    expect(l2.reasons.some((r) => r.code === "QUERY_BIND_TABLE_MISSING")).toBe(true);
    expect(l2.outcome).toBe("success");
  });
});
