import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type AppLike = Awaited<ReturnType<typeof import("../index").buildServer>>;

let projectRoot: string;
let auditDbPath: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;
let previousMaxRows: string | undefined;
let previousHeap: string | undefined;
let previousTimeout: string | undefined;
let app: AppLike | undefined;

async function makeProject() {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0301-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
}

async function startApp(): Promise<AppLike> {
  const audit = await import("../proxy/audit");
  audit.resetLiveIngressForTests();
  audit.attachTraceReadOwnerAdapter();
  const { buildServer } = await import("../index");
  const built = buildServer();
  await built.ready();
  app = built;
  return built;
}

async function injectJson(
  target: AppLike,
  url: string
): Promise<{ status: number; headers: Record<string, unknown>; body: any }> {
  const res = await target.inject({ method: "GET", url });
  let body: any;
  try {
    body = res.json();
  } catch {
    body = undefined;
  }
  return { status: res.statusCode, headers: res.headers as Record<string, unknown>, body };
}

async function seedBasicTrace() {
  const { writeLog, writeConversationTurn } = await import("../proxy/audit");
  const now = Date.now();
  await writeConversationTurn({
    turnId: "lucy_trace_worker_a",
    userId: "trace-user",
    client: "claude-code",
    questionSummary: "worker 测试问询",
    questionSource: "reported_tool",
    questionText: "worker 测试问询",
    questionOriginalLength: 8,
    questionTruncated: false,
    capturePath: "begin"
  });
  await writeLog({
    ts: new Date(now - 30_000).toISOString(),
    userId: "trace-user",
    tool: "lucy_query",
    tables: ["dataforai.superstore_orders"],
    outcome: "ok",
    durationMs: 30,
    requestId: "req-trace-worker-a",
    lucyTurnId: "lucy_trace_worker_a",
    client: "claude-code",
    workloadClass: "interactive"
  });
  await writeLog({
    ts: new Date(now - 20_000).toISOString(),
    userId: "trace-user",
    tool: "lucy_query",
    tables: ["dataforai.superstore_orders"],
    outcome: "error",
    durationMs: 20,
    requestId: "req-trace-worker-b",
    lucyTurnId: "lucy_trace_worker_a",
    client: "claude-code",
    workloadClass: "interactive"
  });
}

async function seedLargeCalls(rows: number, payloadBytes: number) {
  const { writeLog } = await import("../proxy/audit");
  const now = Date.now();
  await writeLog({
    ts: new Date(now - 60_000).toISOString(),
    userId: "trace-user",
    tool: "lucy_query",
    outcome: "ok",
    durationMs: 10,
    requestId: "req-trace-worker-big",
    workloadClass: "interactive"
  });
  const db = new Database(auditDbPath);
  try {
    const insert = db.prepare(
      "INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, args_summary) VALUES (?,?,?,?,?,?,?)"
    );
    const payload = "x".repeat(payloadBytes);
    const ts = new Date(now - 10_000).toISOString();
    const tx = db.transaction(() => {
      for (let i = 0; i < rows; i += 1) {
        insert.run(ts, "trace-user", "lucy_query", "ok", 1, `req-${i}`, payload);
      }
    });
    tx();
  } finally {
    db.close();
  }
}

function echoFilters(filters: Record<string, unknown>, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({ traceSchema: "1", ...extra });
  for (const [key, value] of Object.entries(filters)) {
    if (value === null || value === undefined) continue;
    params.set(key, String(value));
  }
  return params.toString();
}

beforeEach(async () => {
  vi.resetModules();
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousMaxRows = process.env.LUCY_AUDIT_TRACE_MAX_ROWS;
  previousHeap = process.env.LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB;
  previousTimeout = process.env.LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS;
  delete process.env.LUCY_AUDIT_TRACE_MAX_ROWS;
  delete process.env.LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB;
  delete process.env.LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS;
  await makeProject();

  // Transform the application module graph against this case's isolated
  // project before the test starts. Keep seeding, building the full server,
  // a cold Worker and all requests inside the original test deadline.
  await import("../index");
});

afterEach(async () => {
  const client = await import("../admin/audit-trace-read-worker-client").catch(() => null);
  await client?.resetAuditTraceReadWorkerForTests();
  if (app) {
    await app.close().catch(() => undefined);
    app = undefined;
  }
  const security = await import("../security/instance").catch(() => null);
  security?.closeSecurityStore();
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousMaxRows === undefined) delete process.env.LUCY_AUDIT_TRACE_MAX_ROWS;
  else process.env.LUCY_AUDIT_TRACE_MAX_ROWS = previousMaxRows;
  if (previousHeap === undefined) delete process.env.LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB;
  else process.env.LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB = previousHeap;
  if (previousTimeout === undefined) delete process.env.LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS;
  else process.env.LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS = previousTimeout;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0301 audit trace read worker", () => {
  it("SC-01/SC-06: file audit.db + security.db backfill runs in the worker and keeps readToken/facets", async () => {
    const { openSecurityStore } = await import("../security/store");
    const opened = openSecurityStore(projectRoot, { now: () => Date.now() });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const store = opened.value;
    const first = store.appendEvent({
      eventId: "ev-rec-1",
      operationId: "op-trace-1",
      phase: "received",
      actor: "trace-user",
      actorType: "mcp"
    });
    const delivered = store.appendEvent({
      eventId: "ev-del-1",
      operationId: "op-trace-1",
      phase: "response_delivered",
      actor: "trace-user",
      actorType: "mcp"
    });
    expect(first.ok && delivered.ok).toBe(true);
    const maxSeq = store.maxEventSeq();
    expect(maxSeq.ok).toBe(true);
    store.close();

    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date(Date.now() - 30_000).toISOString(),
      userId: "trace-user",
      tool: "lucy_query",
      tables: ["dataforai.superstore_orders"],
      outcome: "ok",
      durationMs: 12,
      requestId: "req-trace-worker-op",
      operationId: "op-trace-1",
      ledgerSeq: maxSeq.ok ? maxSeq.value : 0,
      workloadClass: "interactive"
    });
    const built = await startApp();
    const calls = await injectJson(
      built,
      "/api/admin/audit?traceSchema=1&user=trace-user&limit=10&includeAuthFailures=0"
    );
    expect(calls.status).toBe(200);
    expect(calls.body.data.total).toBe(1);
    const entry = calls.body.data.entries[0];
    expect(entry.trace.deliveryOutcome.state).not.toBe("unknown");
    expect(calls.body.data.projection.reason).not.toBe("security_store_unavailable");
    expect(calls.body.data.traceRead.readToken).toEqual(expect.any(String));

    const turns = await injectJson(
      built,
      "/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=10"
    );
    expect(turns.status).toBe(200);
    const filters = turns.body.data.traceRead.filters as Record<string, unknown>;
    const token = turns.body.data.traceRead.readToken as string;
    const facets = await injectJson(
      built,
      `/api/admin/audit/facets?${echoFilters(filters, { view: "turns", facet: "tool", readToken: token })}`
    );
    expect(facets.status).toBe(200);
    expect(facets.body.data.status).toBe("ready");
  });

  it("SC-03: default cap is 50k (2C/2Gi measured), env override works, and 50k-class windows return 200 without the legacy row refusal", async () => {
    const core = await import("../admin/audit-inquiry-trace-query-core");
    delete process.env.LUCY_AUDIT_TRACE_MAX_ROWS;
    expect(core.traceWindowMaxRows()).toBe(50_000);
    process.env.LUCY_AUDIT_TRACE_MAX_ROWS = "12345";
    expect(core.traceWindowMaxRows()).toBe(12_345);
    delete process.env.LUCY_AUDIT_TRACE_MAX_ROWS;

    await seedLargeCalls(49_500, 10);
    const built = await startApp();
    const ok = await injectJson(
      built,
      "/api/admin/audit?traceSchema=1&user=trace-user&limit=10&includeAuthFailures=0"
    );
    expect(ok.status).toBe(200);
    expect(ok.body.data.total).toBeGreaterThanOrEqual(49_500);

    process.env.LUCY_AUDIT_TRACE_MAX_ROWS = "100";
    const aboveLegacyCap = await injectJson(
      built,
      "/api/admin/audit?traceSchema=1&user=trace-user&limit=10&includeAuthFailures=0"
    );
    delete process.env.LUCY_AUDIT_TRACE_MAX_ROWS;
    expect(aboveLegacyCap.status).toBe(200);
    expect(aboveLegacyCap.body.data.total).toBeGreaterThan(100);
  }, 30_000);

  it("SC-04: low worker heap triggers AUDIT_TRACE_READ_OVERLOADED without touching the main process", async () => {
    await seedLargeCalls(10_000, 200);
    process.env.LUCY_AUDIT_TRACE_WORKER_MAX_HEAP_MB = "16";
    const pidBefore = process.pid;
    const built = await startApp();
    const over = await injectJson(
      built,
      "/api/admin/audit?traceSchema=1&user=trace-user&limit=10&includeAuthFailures=0"
    );
    expect(over.status).toBe(503);
    expect(over.body.error.code).toBe("AUDIT_TRACE_READ_OVERLOADED");
    expect(over.headers["retry-after"]).toBe("3");
    expect(process.pid).toBe(pidBefore);
    const livez = await injectJson(built, "/api/livez");
    expect(livez.status).toBe(200);
  }, 30_000);

  it("SC-05: one admin calls+turns+facets concurrently all succeed without a false 503", async () => {
    await seedBasicTrace();
    const built = await startApp();
    const first = await injectJson(
      built,
      "/api/admin/audit?traceSchema=1&user=trace-user&limit=5&includeAuthFailures=0"
    );
    expect(first.status).toBe(200);
    const filters = first.body.data.traceRead.filters as Record<string, unknown>;
    const token = first.body.data.traceRead.readToken as string;

    const [calls, turns, facets] = await Promise.all([
      injectJson(
        built,
        `/api/admin/audit?${echoFilters(filters, { limit: "5", readToken: token, includeAuthFailures: "0" })}`
      ),
      injectJson(
        built,
        "/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=5"
      ),
      injectJson(
        built,
        `/api/admin/audit/facets?${echoFilters(filters, { view: "calls", facet: "tool", readToken: token })}`
      )
    ]);
    expect([calls.status, turns.status, facets.status]).toEqual([200, 200, 200]);
    expect(calls.body.error).toBeUndefined();
  });

  it("SC-05: over capacity maps WorkloadCapacityBusyError to 503 AUDIT_QUERY_BUSY with Retry-After", async () => {
    await seedBasicTrace();
    const built = await startApp();
    const { submitHeavyWork, resetHeavyWorkCapacityForTests } = await import(
      "../runtime/heavy-work-capacity"
    );
    resetHeavyWorkCapacityForTests();
    let releaseBlocker: (() => void) | undefined;
    const blockerPromise = new Promise<void>((resolve) => {
      releaseBlocker = resolve;
    });
    const blocker = submitHeavyWork({
      class: "audit_trace_read",
      identity: "blocker-identity",
      deadlineMs: 3_000,
      run: () => blockerPromise
    });
    const requests = Array.from({ length: 5 }, () =>
      injectJson(built, "/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=5")
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    releaseBlocker?.();
    await blocker;
    const responses = await Promise.all(requests);
    resetHeavyWorkCapacityForTests();

    const busy = responses.filter((r) => r.status === 503);
    expect(busy.length).toBeGreaterThanOrEqual(1);
    for (const response of busy) {
      expect(response.body.error.code).toBe("AUDIT_QUERY_BUSY");
      expect(response.headers["retry-after"]).toBe("3");
    }
    expect(responses.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1);
  });

  it("SC-05: worker timeout returns 503 AUDIT_TRACE_READ_TIMEOUT and the permit recovers", async () => {
    await seedBasicTrace();
    const built = await startApp();
    process.env.LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS = "1";
    const client = await import("../admin/audit-trace-read-worker-client");
    await client.resetAuditTraceReadWorkerForTests();
    const timedOut = await injectJson(
      built,
      "/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=5"
    );
    expect(timedOut.status).toBe(503);
    expect(timedOut.body.error.code).toBe("AUDIT_TRACE_READ_TIMEOUT");
    expect(timedOut.headers["retry-after"]).toBe("3");

    delete process.env.LUCY_AUDIT_TRACE_WORKER_TIMEOUT_MS;
    await client.resetAuditTraceReadWorkerForTests();
    const recovered = await injectJson(
      built,
      "/api/admin/audit/turns?traceSchema=1&user=trace-user&source=reported&limit=5"
    );
    expect(recovered.status).toBe(200);
  });

  it("SC-05: abort/disconnect terminates the worker and settles the permit promise", async () => {
    const db = new Database(auditDbPath);
    db.exec("CREATE TABLE t (id INTEGER)");
    db.close();
    const { spawnAuditTraceReadWorker, resetAuditTraceReadWorkerForTests } = await import(
      "../admin/audit-trace-read-worker-client"
    );
    await resetAuditTraceReadWorkerForTests();
    const now = Date.now();
    const iso = new Date(now).toISOString();
    const watermark = {
      maxCallId: 0,
      maxInquiryNo: 0,
      maxAuthFailureId: 0,
      maxLedgerSeq: 0,
      sopCursor: 0,
      asOfNow: iso,
      liveReadSeq: 1,
      membershipGeneration: 0,
      bootId: "b",
      issuedAt: iso,
      expiresAt: new Date(now + 120_000).toISOString()
    };
    const controller = new AbortController();
    const handle = spawnAuditTraceReadWorker(
      {
        auditDbPath,
        securityDbPath: null,
        kind: "calls",
        view: "calls",
        filters: { since: null, until: null, accessClass: "all" },
        watermark,
        fresh: true,
        freshSeed: {
          maxLedgerSeq: 0,
          bootId: "b",
          liveReadSeq: 1,
          asOfIso: iso,
          issuedAt: iso,
          expiresAt: watermark.expiresAt
        },
        liveOperationIds: [],
        asOfMs: now,
        asOfIso: iso,
        writeHealthFailures: 0,
        inferredRebuild: { complete: true, pendingUsers: 0, lastCompletedAt: null },
        token: "",
        limit: 10,
        offset: 0,
        wantsStep: false,
        stepEventId: null
      },
      { signal: controller.signal }
    );
    controller.abort();
    await expect(handle.result).rejects.toMatchObject({ code: "HEAVY_WORK_ABORTED" });
    await expect(handle.settled()).resolves.toBeUndefined();
    await resetAuditTraceReadWorkerForTests();
  });

  it("SC-06: worker/core source keeps readonly DBs and excludes HMAC/store/main-thread modules", async () => {
    const workerSrc = await readFile(new URL("../admin/audit-trace-read-worker.mjs", import.meta.url), "utf8");
    const coreSrc = await readFile(
      new URL("../admin/audit-inquiry-trace-query-core.ts", import.meta.url),
      "utf8"
    );
    const filterSrc = await readFile(
      new URL("../admin/audit-auth-failure-filter.ts", import.meta.url),
      "utf8"
    );
    expect(workerSrc).toContain("readonly: true");
    expect(workerSrc).toContain("fileMustExist: true");
    expect(workerSrc).toContain("busy_timeout = 4000");
    expect(workerSrc).not.toMatch(/createHmac\s*\(|getSecurityStore\s*\(|openSecurityStore\s*\(/);
    expect(coreSrc).not.toMatch(
      /audit-write-health|inferred-turn-maintainer|security\/instance|request-actor|createHmac/
    );

    // REQ-0391: the pure auth-failure filter must stay runtime-import free.
    const filterCode = filterSrc
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    const importStatements = filterCode.match(/^\s*import\b[^;]*;/gm) ?? [];
    expect(importStatements).toHaveLength(1);
    expect(importStatements[0]!.trim()).toMatch(
      /^import type\s*\{[^}]*\bAccessGrade\b[^}]*\}\s*from\s*["']\.\.\/proxy\/usage-classification\.js["']/
    );
    expect(filterCode).not.toMatch(/^\s*import\s+(?!type\s)/m);
    expect(filterCode).not.toMatch(/\brequire\s*\(|\bimport\s*\(/);
    expect(filterCode).not.toMatch(
      /node:|better-sqlite3|fastify|createHmac|openSecurityStore|getSecurityStore|security\/instance|request-actor|audit-write-health|inferred-turn-maintainer|from\s+["']node:/i
    );
  });

  it("REQ-0391 SC-05: file-DB worker trace read skips auth_failure leak for tool and deliveryState filters", async () => {
    await seedBasicTrace();
    const { writeAuthFailureLog, closeAuditDb } = await import("../proxy/audit");
    await writeAuthFailureLog({
      ts: new Date(Date.now() - 25_000).toISOString(),
      reason: "token_expired",
      clientIp: "203.0.113.10",
      userAgent: "agent/1",
      tokenHashPrefix: "sha256:worker-tok",
      userId: "trace-user",
      tokenLabel: "worker-tok",
      requestId: "auth-worker-1"
    });
    closeAuditDb();
    const built = await startApp();

    const byTool = await injectJson(
      built,
      "/api/admin/audit?traceSchema=1&user=trace-user&tool=lucy_query&limit=10"
    );
    expect(byTool.status).toBe(200);
    expect(byTool.body.data.total).toBe(2);
    expect(byTool.body.data.entries.length).toBeGreaterThan(0);
    expect(byTool.body.data.authFailureCount).toBe(0);
    expect(
      byTool.body.data.entries.some((entry: any) => entry.eventType === "auth_failure")
    ).toBe(false);

    const byDelivery = await injectJson(
      built,
      "/api/admin/audit?traceSchema=1&user=trace-user&deliveryState=unknown&limit=10"
    );
    expect(byDelivery.status).toBe(200);
    expect(byDelivery.body.data.total).toBe(2);
    expect(byDelivery.body.data.entries.length).toBeGreaterThan(0);
    expect(byDelivery.body.data.authFailureCount).toBe(0);
    expect(
      byDelivery.body.data.entries.some((entry: any) => entry.eventType === "auth_failure")
    ).toBe(false);

    // Default timeline positive control still merges the auth failure.
    const timeline = await injectJson(
      built,
      "/api/admin/audit?traceSchema=1&user=trace-user&limit=10"
    );
    expect(timeline.status).toBe(200);
    expect(timeline.body.data.authFailureCount).toBe(1);
    expect(
      timeline.body.data.entries.some(
        (entry: any) => entry.eventType === "auth_failure" && entry.reason === "token_expired"
      )
    ).toBe(true);
  }, 30_000);

  it("SC-07: legacy (non-traceSchema) path and trace turn detail remain untouched", async () => {
    await seedBasicTrace();
    const built = await startApp();
    const legacy = await injectJson(built, "/api/admin/audit/turns?user=trace-user&source=reported");
    expect(legacy.status).toBe(200);
    expect(legacy.body.data.traceRead).toBeUndefined();
    const detail = await injectJson(
      built,
      "/api/admin/audit/turns/lucy_trace_worker_a?traceSchema=1&stepLimit=5&nextLimit=5"
    );
    expect(detail.status).toBe(200);
  });
});
