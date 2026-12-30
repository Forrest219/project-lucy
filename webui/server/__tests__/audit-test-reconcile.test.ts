import Database from "better-sqlite3";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  backfillOperationsForTest,
  reconcileWindowForTest,
  registerAuditTestReconcileRoutes,
  AUDIT_TEST_BACKFILL_ROUTE,
  AUDIT_TEST_RECONCILE_ROUTE
} from "../admin/routes/audit-test-reconcile.js";
import {
  INGRESS_RECONCILE_WINDOW_MS,
  INGRESS_SETTLE_GRACE_MS,
  ensureIngressReconcileSchema,
  ingressReconcileWindowStart,
  readIngressReconcileWindow
} from "../proxy/ingress-reconcile.js";
import { markIngressLive, markIngressSettled } from "../proxy/audit.js";
import { AUDIT_PROJECTOR_NAME } from "../security/projector.js";
import { openSecurityStore, type SecurityStore } from "../security/store.js";

const BASE = Date.now() - 3 * INGRESS_RECONCILE_WINDOW_MS;
const WINDOW_START = ingressReconcileWindowStart(BASE);
const WINDOW_END = WINDOW_START + INGRESS_RECONCILE_WINDOW_MS;
const SETTLED_NOW = WINDOW_END + INGRESS_SETTLE_GRACE_MS + 1_000;

function createAuditDb(): Database.Database {
  const database = new Database(":memory:");
  database.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, user_id TEXT NOT NULL, tool TEXT NOT NULL,
      outcome TEXT NOT NULL, duration_ms INTEGER NOT NULL, request_id TEXT NOT NULL, operation_id TEXT,
      ingress_event_id TEXT, endpoint_id TEXT, attempt_id TEXT, ingress_kind TEXT,
      direct_write INTEGER, reconstructed_from_ledger INTEGER
    );
    CREATE UNIQUE INDEX uq_al_operation_id ON access_log(operation_id);
    CREATE TABLE security_operation_projection (
      operation_id TEXT PRIMARY KEY, state TEXT NOT NULL, last_seq INTEGER NOT NULL, detail TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE security_projection_cursor (projector TEXT PRIMARY KEY, last_seq INTEGER NOT NULL, updated_at TEXT NOT NULL);
  `);
  database
    .prepare("INSERT INTO security_projection_cursor (projector, last_seq, updated_at) VALUES (?, 1000, '2026-01-01T00:00:00.000Z')")
    .run(AUDIT_PROJECTOR_NAME);
  ensureIngressReconcileSchema(database);
  return database;
}

describe("REQ-0219 IOR-07 reconcile / backfill control", () => {
  let root: string;
  let store: SecurityStore;
  let database: Database.Database;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "lucy-test-reconcile-"));
    const opened = openSecurityStore(root, { now: () => WINDOW_START + 10_000 });
    if (!opened.ok) throw new Error(opened.reason);
    store = opened.value;
    database = createAuditDb();
    for (const operationId of ["op-a", "op-b"]) {
      const appended = store.appendEvent({
        eventId: `${operationId}:received`,
        operationId,
        phase: "received",
        actor: "agent-1",
        actorType: "agent",
        endpointId: "mcp-http",
        resultSummary: JSON.stringify({ endpoint_id: "mcp-http", attempt_id: `${operationId}-att`, method: "tools/call" })
      });
      expect(appended.ok).toBe(true);
    }
    // op-a: projected and delivered. op-b: projection write was lost (no access row, no terminal).
    database
      .prepare(
        `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, operation_id, direct_write, reconstructed_from_ledger)
         VALUES ('2026-01-01T00:01:00.000Z', 'agent-1', 'lucy_query', 'ok', 10, 'op-a', 'op-a', 0, 0)`
      )
      .run();
    database.prepare("INSERT INTO security_operation_projection (operation_id, state, last_seq, detail) VALUES ('op-a', 'delivered', 1, '')").run();
  });

  afterEach(async () => {
    store.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  });

  it("uses the live process set until the connection closes without injecting operation IDs", async () => {
    const input = { windowStartMs: WINDOW_START, nowMs: SETTLED_NOW };
    markIngressLive("op-b");
    try {
      const result = await reconcileWindowForTest(database, store, input);
      expect(result.ok && result.summary).toMatchObject({ state: "pending", pendingReasons: ["in_flight"] });
    } finally {
      markIngressSettled("op-b");
    }
    const result = await reconcileWindowForTest(database, store, input);
    expect(result.ok && result.summary.state).toBe("settled");
  });

  it("keeps an unfinished hour pending on the real clock and settles it on the overridden settle clock", async () => {
    const early = await reconcileWindowForTest(database, store, { windowStartMs: WINDOW_START, nowMs: WINDOW_START + 60_000 });
    expect(early.ok && early.summary.state).toBe("pending");

    const settled = await reconcileWindowForTest(database, store, { windowStartMs: WINDOW_START + 5_000, nowMs: SETTLED_NOW });
    if (!settled.ok) throw new Error(settled.reason);
    expect(settled.nowMsOverridden).toBe(true);
    expect(settled.summary).toMatchObject({
      windowStartMs: WINDOW_START,
      state: "settled",
      ingressCount: 2,
      missingKeys: ["op-b"],
      noTerminalKeys: ["op-b"],
      metadataOnlyCount: 0
    });
    expect(readIngressReconcileWindow(database, WINDOW_START)?.state).toBe("settled");
  });

  it("backfills ledger-known fields only, then counts the key as metadata-only instead of missing", async () => {
    const items = backfillOperationsForTest(database, store, ["op-b", "op-a", "op-ghost"]);
    expect(items).toEqual([
      { operationId: "op-b", inserted: true },
      { operationId: "op-a", inserted: false, reason: "access_row_already_exists" },
      { operationId: "op-ghost", inserted: false, reason: "ledger_received_event_not_found" }
    ]);
    const row = database.prepare("SELECT * FROM access_log WHERE operation_id = 'op-b'").get() as Record<string, unknown>;
    expect(row).toMatchObject({
      user_id: "agent-1",
      tool: "unknown",
      outcome: "unknown",
      endpoint_id: "mcp-http",
      attempt_id: "op-b-att",
      direct_write: 0,
      reconstructed_from_ledger: 1
    });

    await reconcileWindowForTest(database, store, { windowStartMs: WINDOW_START, nowMs: SETTLED_NOW });
    const after = await reconcileWindowForTest(database, store, { windowStartMs: WINDOW_START, nowMs: SETTLED_NOW });
    if (!after.ok) throw new Error(after.reason);
    expect(after.summary.missingKeys).toEqual([]);
    expect(after.summary.metadataOnlyCount).toBe(1);
    // Backfill does not invent a terminal: still no direct write and no terminal → delivery stays `unknown`.
    expect(after.summary.noTerminalKeys).toEqual(["op-b"]);
  });

  it("registers the POST routes only when LUCY_AUDIT_TEST_FAULTS=1", () => {
    const routes: string[] = [];
    const app = { post: (routePath: string) => routes.push(`POST ${routePath}`) } as never;
    expect(registerAuditTestReconcileRoutes(app, { NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe(false);
    expect(registerAuditTestReconcileRoutes(app, { NODE_ENV: "production" } as NodeJS.ProcessEnv)).toBe(false);
    expect(routes).toEqual([]);
    expect(registerAuditTestReconcileRoutes(app, { LUCY_AUDIT_TEST_FAULTS: "1" } as NodeJS.ProcessEnv)).toBe(true);
    expect(routes).toEqual([`POST ${AUDIT_TEST_RECONCILE_ROUTE}`, `POST ${AUDIT_TEST_BACKFILL_ROUTE}`]);
  });
});

describe("REQ-0219 IOR-07 routes through the real server", () => {
  const keys = ["KTX_PROJECT_ROOT", "LUCY_CONTENT_ROOT", "LUCY_AUDIT_DB", "LUCY_AUDIT_TEST_FAULTS"] as const;
  const saved: Record<string, string | undefined> = {};
  let tmp: string;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "lucy-test-reconcile-http-"));
    await writeFile(path.join(tmp, "ktx.yaml"), "connections: {}\n", "utf8");
    for (const key of keys) saved[key] = process.env[key];
    process.env.KTX_PROJECT_ROOT = tmp;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = path.join(tmp, "audit.sqlite");
    vi.resetModules();
  });

  afterEach(async () => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    try { (await import("../proxy/audit")).closeAuditDb(); } catch { /* best effort */ }
    try { (await import("../security/instance")).closeSecurityStore(); } catch { /* best effort */ }
    vi.resetModules();
    await rm(tmp, { recursive: true, force: true });
  });

  it("does not mount the routes without the switch, and serves them with it", async () => {
    delete process.env.LUCY_AUDIT_TEST_FAULTS;
    let { buildServer } = await import("../index");
    let app = buildServer();
    await app.ready();
    const off = await request(app.server).post(AUDIT_TEST_RECONCILE_ROUTE).send({});
    expect(off.status).toBe(404);
    expect((await request(app.server).post(AUDIT_TEST_BACKFILL_ROUTE).send({})).status).toBe(404);
    await app.close();

    vi.resetModules();
    process.env.LUCY_AUDIT_TEST_FAULTS = "1";
    ({ buildServer } = await import("../index"));
    app = buildServer();
    await app.ready();
    const reconcile = await request(app.server).post(AUDIT_TEST_RECONCILE_ROUTE).send({ windowStartMs: WINDOW_START, nowMs: SETTLED_NOW });
    expect(reconcile.status).toBe(200);
    expect(reconcile.body).toMatchObject({ ok: true, data: { nowMsOverridden: true, summary: { windowStartMs: WINDOW_START } } });
    expect((await request(app.server).post(AUDIT_TEST_BACKFILL_ROUTE).send({})).status).toBe(400);
    const backfill = await request(app.server).post(AUDIT_TEST_BACKFILL_ROUTE).send({ operationIds: ["op-none"] });
    expect(backfill.body).toMatchObject({ ok: true, data: { items: [{ operationId: "op-none", inserted: false, reason: "ledger_received_event_not_found" }] } });
    await app.close();
  });
});
