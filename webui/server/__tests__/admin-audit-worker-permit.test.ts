/**
 * REQ-0296 T2 — audit summary worker, permit guard, TTL cache, and degraded mode
 *
 * Covers SC-03:
 *  - withHeavyWorkPermit capacity busy → 503 AUDIT_QUERY_BUSY + Retry-After
 *  - same-window repeated call → hits TTL cache (second call must not invoke worker)
 *  - worker timeout → list still returned with summaryDegraded === true
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

// We mock the heavy-work-capacity module so we can control permit availability,
// and the audit-summary-worker-client so we can simulate timeout.
const mockPermit = vi.hoisted(() => ({
  shouldBusy: false,
  callCount: 0
}));

vi.mock("../runtime/heavy-work-capacity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runtime/heavy-work-capacity")>();
  return {
    ...actual,
    withHeavyWorkPermit: vi.fn(
      async <T>(options: {
        class: string;
        run: (ctx: {
          signal: AbortSignal;
          registerSettle: (settle: () => Promise<void>) => void;
        }) => Promise<T>;
      }) => {
        mockPermit.callCount += 1;
        if (mockPermit.shouldBusy) {
          throw new actual.WorkloadCapacityBusyError("injected busy");
        }
        return options.run({
          signal: new AbortController().signal,
          registerSettle: () => undefined
        });
      }
    )
  };
});

const mockWorker = vi.hoisted(() => ({
  shouldTimeout: false,
  invokeCount: 0
}));

vi.mock("../admin/audit-summary-worker-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../admin/audit-summary-worker-client")>();
  return {
    ...actual,
    runAuditSummaryInWorker: vi.fn(async () => {
      mockWorker.invokeCount += 1;
      if (mockWorker.shouldTimeout) {
        throw new actual.AuditSummaryTimeoutError();
      }
      // Return minimal valid result
      return {
        summaryRow: {
          protocol_calls: 1,
          business_calls: 2,
          denied_calls: 0,
          data_bearing_calls: 2
        },
        primaryStatusGroups: [
          { primary_status: "succeeded", outcome: "ok", cnt: 2 },
          { primary_status: null, outcome: "ok", cnt: 1 }
        ],
        total: 3
      };
    })
  };
});

beforeEach(async () => {
  vi.resetModules();
  mockPermit.shouldBusy = false;
  mockPermit.callCount = 0;
  mockWorker.shouldTimeout = false;
  mockWorker.invokeCount = 0;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-audit-worker-permit-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  const auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  // Short TTL/bucket so tests stay fast while identical-window requests share the key.
  process.env.LUCY_AUDIT_SUMMARY_CACHE_TTL_MS = "5000";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  delete process.env.LUCY_AUDIT_SUMMARY_CACHE_TTL_MS;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("SC-03: permit busy → 503 AUDIT_QUERY_BUSY + Retry-After", () => {
  it("returns 503 with Retry-After when permit is exhausted", async () => {
    mockPermit.shouldBusy = true;
    const since = new Date(Date.now() - 3600_000).toISOString();
    const until = new Date().toISOString();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&limit=1`)
        .expect(503);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("AUDIT_QUERY_BUSY");
      expect(res.body.error.detail.retryAfterSeconds).toBeGreaterThan(0);
      expect(res.headers["retry-after"]).toBeDefined();
    } finally {
      await app.close();
    }
  });
});

describe("SC-03: cache hit on repeated call with same window", () => {
  it("only invokes the worker once for two identical requests within TTL", async () => {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const until = new Date().toISOString();
    const url = `/api/admin/audit?includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&limit=1`;
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res1 = await request(app.server).get(url).expect(200);
      expect(res1.body.data.summary).not.toBeNull();
      const invokeAfterFirst = mockWorker.invokeCount;
      expect(invokeAfterFirst).toBe(1);

      // Second call with identical window — should hit the cache
      const res2 = await request(app.server).get(url).expect(200);
      expect(res2.body.data.summary).not.toBeNull();
      // Worker invoke count must NOT have increased
      expect(mockWorker.invokeCount).toBe(invokeAfterFirst);
      expect(res2.body.data.summaryDegraded).toBe(false);
    } finally {
      await app.close();
    }
  });
});

describe("SC-03: worker timeout → summaryDegraded=true with list still returned", () => {
  it("returns 200 with honest degraded fields when worker times out (no main-thread countSql)", async () => {
    mockWorker.shouldTimeout = true;
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date(Date.now() - 60_000).toISOString(),
      userId: "timeout-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "timeout-req-1"
    });
    const since = new Date(Date.now() - 3600_000).toISOString();
    const until = new Date().toISOString();
    const { buildServer } = await import("../index");
    const { getAuditDb } = await import("../admin/audit");
    const app = buildServer();
    await app.ready();
    const db = await getAuditDb();
    const originalPrepare = db.prepare.bind(db);
    const countSqlCalls: string[] = [];
    const prepareSpy = vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
      if (/SELECT COUNT\(\*\) AS cnt FROM access_log/i.test(sql)) countSqlCalls.push(sql);
      return originalPrepare(sql);
    }) as unknown as typeof db.prepare);
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&limit=5`)
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.summaryDegraded).toBe(true);
      expect(res.body.data.summary).toBeNull();
      // Honest degradation: total must not be fabricated nor computed on the main thread.
      expect(res.body.data.total).toBeNull();
      expect(res.body.data.totalDegraded).toBe(true);
      expect(countSqlCalls).toHaveLength(0);
      // List must still be returned
      expect(res.body.data.entries).toBeDefined();
    } finally {
      prepareSpy.mockRestore();
      await app.close();
    }
  });
});

describe("SC-03: includeSummary=1 returns full summary on success", () => {
  it("returns summary shape when worker succeeds", async () => {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const until = new Date().toISOString();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&limit=1`)
        .expect(200);
      expect(res.body.data.summaryDegraded).toBe(false);
      expect(res.body.data.summary).not.toBeNull();
      expect(typeof res.body.data.summary.protocolCalls).toBe("number");
      expect(typeof res.body.data.summary.businessCalls).toBe("number");
    } finally {
      await app.close();
    }
  });
});
