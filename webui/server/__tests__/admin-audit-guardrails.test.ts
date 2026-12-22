/**
 * REQ-0296 T1 — GET /api/admin/audit time-window guardrails
 *
 * Covers:
 *  SC-01: missing since/until → 200 with effectiveWindow.defaulted === true
 *  SC-02: span > 31 days → 400 AUDIT_TIME_RANGE_EXCEEDED
 *  SC-08: backward-compat (existing callers with explicit params still work)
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

beforeEach(async () => {
  vi.resetModules();
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-audit-guardrails-"));
  await mkdir(projectRoot, { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  const auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("SC-01: missing since/until defaults to last 24h", () => {
  it("returns 200 with effectiveWindow.defaulted=true when no time params given", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const before = Date.now();
      const res = await request(app.server).get("/api/admin/audit?limit=1").expect(200);
      const after = Date.now();
      expect(res.body.ok).toBe(true);
      expect(res.body.data.effectiveWindow).toBeDefined();
      expect(res.body.data.effectiveWindow.defaulted).toBe(true);
      const since = Date.parse(res.body.data.effectiveWindow.since);
      const until = Date.parse(res.body.data.effectiveWindow.until);
      // since should be approximately now - 24h
      expect(until - since).toBeGreaterThanOrEqual(23 * 3600 * 1000);
      expect(until - since).toBeLessThanOrEqual(25 * 3600 * 1000);
      // until should be very close to now
      expect(until).toBeGreaterThanOrEqual(before - 1000);
      expect(until).toBeLessThanOrEqual(after + 1000);
    } finally {
      await app.close();
    }
  });

  it("returns 200 with defaulted=false when only since is given (open end, no narrowing)", async () => {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?since=${encodeURIComponent(since)}&limit=1`)
        .expect(200);
      expect(res.body.data.effectiveWindow.defaulted).toBe(false);
      expect(res.body.data.effectiveWindow.since).toBe(since);
    } finally {
      await app.close();
    }
  });

  it("returns 200 with defaulted=true and since = until - 24h when only until is given", async () => {
    const until = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?until=${encodeURIComponent(until)}&limit=1`)
        .expect(200);
      expect(res.body.data.effectiveWindow.defaulted).toBe(true);
      expect(res.body.data.effectiveWindow.until).toBe(until);
      expect(res.body.data.effectiveWindow.since).toBe(new Date(new Date(until).getTime() - 24 * 3_600_000).toISOString());
    } finally {
      await app.close();
    }
  });

  it("returns 200 with defaulted=false when both since and until are explicit", async () => {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const until = new Date().toISOString();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&limit=1`)
        .expect(200);
      expect(res.body.data.effectiveWindow.defaulted).toBe(false);
      expect(res.body.data.effectiveWindow.since).toBe(since);
      expect(res.body.data.effectiveWindow.until).toBe(until);
    } finally {
      await app.close();
    }
  });
});

describe("SC-02: span > 31 days → 400 AUDIT_TIME_RANGE_EXCEEDED", () => {
  it("rejects a 32-day window with 400 and correct error code", async () => {
    const until = new Date();
    const since = new Date(until.getTime() - 32 * 86400_000);
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?since=${encodeURIComponent(since.toISOString())}&until=${encodeURIComponent(until.toISOString())}&limit=1`)
        .expect(400);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("AUDIT_TIME_RANGE_EXCEEDED");
      expect(res.body.error.detail.maxDays).toBe(31);
      expect(res.body.error.detail.requestedDays).toBeGreaterThan(31);
    } finally {
      await app.close();
    }
  });

  it("accepts an exact 31-day window (boundary case)", async () => {
    const until = new Date();
    const since = new Date(until.getTime() - 31 * 86400_000);
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?since=${encodeURIComponent(since.toISOString())}&until=${encodeURIComponent(until.toISOString())}&limit=1`)
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.effectiveWindow.defaulted).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("rejects when since > until with 400 AUDIT_INVALID_TIME_RANGE", async () => {
    const now = new Date();
    const since = new Date(now.getTime() + 3600_000).toISOString();
    const until = now.toISOString();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&limit=1`)
        .expect(400);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("AUDIT_INVALID_TIME_RANGE");
    } finally {
      await app.close();
    }
  });

  it("rejects an invalid timestamp with 400 AUDIT_INVALID_TIMESTAMP", async () => {
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/audit?since=not-a-date&limit=1")
        .expect(400);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("AUDIT_INVALID_TIMESTAMP");
      expect(res.body.error.detail.param).toBe("since");
    } finally {
      await app.close();
    }
  });

  it("rejects an invalid until timestamp with 400 AUDIT_INVALID_TIMESTAMP", async () => {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?since=${encodeURIComponent(since)}&until=bad-timestamp&limit=1`)
        .expect(400);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("AUDIT_INVALID_TIMESTAMP");
      expect(res.body.error.detail.param).toBe("until");
    } finally {
      await app.close();
    }
  });
});

describe("SC-08: backward-compat — existing callers with no new params still get 200", () => {
  it("returns ok:true with entries and summaryDegraded=false when no includeSummary", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date(Date.now() - 60_000).toISOString(),
      userId: "compat-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "compat-req-1"
    });
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server).get("/api/admin/audit?limit=5").expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.total).toBeGreaterThanOrEqual(0);
      expect(res.body.data.entries).toBeDefined();
      expect(res.body.data.summaryDegraded).toBe(false);
      // summary is null when includeSummary is not passed
      expect(res.body.data.summary).toBeNull();
      expect(res.body.data.effectiveWindow).toBeDefined();
    } finally {
      await app.close();
    }
  });

  it("includeSummary=1 runs the real readonly worker and permit (no mocks)", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date(Date.now() - 60_000).toISOString(),
      userId: "worker-user",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "worker-req-1"
    });
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server).get("/api/admin/audit?includeSummary=1&limit=5").expect(200);
      expect(res.body.data.summaryDegraded).toBe(false);
      expect(res.body.data.summary.businessCalls).toBeGreaterThanOrEqual(1);
    } finally {
      await app.close();
    }
  }, 30_000);

  it("resolveAuditWindow helper exports are correct", async () => {
    const { resolveAuditWindow } = await import("../admin/audit");
    const result = resolveAuditWindow();
    expect("invalid" in result).toBe(false);
    if (!("invalid" in result)) {
      expect(result.defaulted).toBe(true);
    }
    const explicit = resolveAuditWindow(
      new Date(Date.now() - 3600_000).toISOString(),
      new Date().toISOString()
    );
    expect("invalid" in explicit).toBe(false);
    if (!("invalid" in explicit)) {
      expect(explicit.defaulted).toBe(false);
    }
    const invalid = resolveAuditWindow("not-a-date");
    expect("invalid" in invalid).toBe(true);
  });
});

describe("SC-08: exact event-number lookups are not narrowed by the default window", () => {
  it("finds an event older than 24h by eventId without since/until", async () => {
    const { writeLog } = await import("../proxy/audit");
    await writeLog({
      ts: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      userId: "analyst",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "old-trace-req-1"
    });
    const { getAuditDb } = await import("../admin/audit");
    const row = (await getAuditDb())
      .prepare("SELECT id FROM access_log WHERE request_id = ?")
      .get("old-trace-req-1") as { id: number };
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?eventId=${row.id}&includeAuthFailures=0&limit=1&includeProtocol=1&accessClass=all`)
        .expect(200);
      expect(res.body.data.entries.map((e: { requestId?: string }) => e.requestId)).toContain("old-trace-req-1");
      const listed = await request(app.server).get("/api/admin/audit?includeProtocol=1&accessClass=all").expect(200);
      expect(listed.body.data.entries.map((e: { requestId?: string }) => e.requestId)).not.toContain("old-trace-req-1");
    } finally {
      await app.close();
    }
  });
});

describe("F1: traceSchema=1 path applies the same window guard", () => {
  it("?traceSchema=1 without since/until returns effectiveWindow.defaulted=true and excludes old rows", async () => {
    const { writeLog, resetLiveIngressForTests, attachTraceReadOwnerAdapter } = await import("../proxy/audit");
    resetLiveIngressForTests();
    attachTraceReadOwnerAdapter();
    await writeLog({
      ts: new Date(Date.now() - 60_000).toISOString(),
      userId: "u1",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "trace-recent-1"
    });
    await writeLog({
      ts: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      userId: "u1",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "trace-old-1"
    });
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get("/api/admin/audit?traceSchema=1&limit=50&accessClass=all&includeProtocol=1")
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.data.effectiveWindow).toBeDefined();
      expect(res.body.data.effectiveWindow.defaulted).toBe(true);
      const requestIds = res.body.data.entries.map((e: { requestId?: string }) => e.requestId ?? "");
      expect(requestIds).toContain("trace-recent-1");
      expect(requestIds).not.toContain("trace-old-1");
    } finally {
      await app.close();
      const { resetLiveIngressForTests: reset } = await import("../proxy/audit");
      reset();
    }
  });

  it("?traceSchema=1 with span > 31 days returns 400 AUDIT_TIME_RANGE_EXCEEDED (no security setup needed)", async () => {
    // Window guard runs before trace handler so security store is never reached.
    const until = new Date();
    const since = new Date(until.getTime() - 32 * 86400_000);
    const { buildServer } = await import("../index");
    const app = buildServer();
    await app.ready();
    try {
      const res = await request(app.server)
        .get(`/api/admin/audit?traceSchema=1&since=${encodeURIComponent(since.toISOString())}&until=${encodeURIComponent(until.toISOString())}&limit=1`)
        .expect(400);
      expect(res.body.ok).toBe(false);
      expect(res.body.error.code).toBe("AUDIT_TIME_RANGE_EXCEEDED");
    } finally {
      await app.close();
    }
  });
});
