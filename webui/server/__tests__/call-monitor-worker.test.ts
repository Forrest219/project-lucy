import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeAuditDb, getAuditDatabase, readCallMonitorSnapshot } from "../proxy/audit.js";

let root: string;
const now = new Date("2026-12-27T01:01:34.497Z");

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-cm-"));
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n");
  vi.stubEnv("KTX_PROJECT_ROOT", root);
  vi.stubEnv("LUCY_CONTENT_ROOT", ".");
  vi.stubEnv("LUCY_AUDIT_DB", path.join(root, "audit.sqlite"));
});

afterEach(async () => {
  closeAuditDb();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("REQ-0328 call monitor isolated reads", () => {
  it("denies anonymous reads, then admits the signed-in owner at the same route", async () => {
    const dir = path.join(root, "webui", "config");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "admins.yaml"), 'version: "1"\nadmins: []\n');
    await writeFile(path.join(dir, "access.yaml"), "users: []\n");
    vi.stubEnv("LUCY_ADMINS_CONFIG_PATH", path.join(dir, "admins.yaml"));
    vi.stubEnv("LUCY_WEBUI_AUTH", "required");
    vi.stubEnv("LUCY_WEBUI_SESSION_SECRET", randomUUID());
    const { buildServer } = await import("../index.js");
    const app = buildServer();
    try {
      const boot = await app.inject({
        method: "POST",
        url: "/api/auth/bootstrap",
        payload: { adminId: "cmowner", displayName: "监控测试", password: randomUUID() }
      });
      expect(boot.statusCode).toBe(200);
      const cookie = String(boot.headers["set-cookie"]).split(";")[0];
      const url = "/api/ops/call-monitor?hours=1";
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
      const response = await app.inject({ method: "GET", url, headers: { cookie } });
      expect(response.statusCode).toBe(200);
      expect(response.json().data.window.range).toBe("1h");
    } finally {
      await app.close();
    }
  });

  it("does not create a missing file, leaks no path and can retry after normal startup", async () => {
    const error = await readCallMonitorSnapshot({ now }).catch(e => e);
    expect(error).toMatchObject({ code: "CALL_MONITOR_UNAVAILABLE", statusCode: 503 });
    expect(error.message).not.toContain(root);
    await expect(stat(path.join(root, "audit.sqlite"))).rejects.toMatchObject({ code: "ENOENT" });
    await getAuditDatabase();
    expect((await readCallMonitorSnapshot({ now })).slo.status).toBe("no_data");
  });

  it("preserves ties, strict slow, malformed args, exact ranks and the latest twenty failures", async () => {
    const db = await getAuditDatabase();
    const insert = db.prepare(`
      INSERT INTO access_log(ts, user_id, tool, outcome, duration_ms, request_id, args_summary, eval_mark)
      VALUES (?, 'u', ?, ?, ?, ?, '{broken', 1)
    `);
    for (let i = 1; i <= 24; i++) {
      insert.run(now.toISOString(), i % 2 ? "alpha" : "beta", i % 2 ? "denied" : "error", i, "r" + i);
    }
    insert.run(now.toISOString(), "GET", "error", 200, "excluded");
    const result = await readCallMonitorSnapshot({ range: "7d", now, slowMs: 12 });
    expect(result.topTools.map(x => x.tool)).toEqual(["beta", "alpha"]);
    expect(result.traffic).toMatchObject({ businessCalls: 24, deniedCalls: 12, errorCalls: 12 });
    expect(result.latency).toEqual({ p50Ms: 12, p95Ms: 23, slowCalls: 12 });
    expect(result.series.at(-1)?.p95Ms).toBe(23);
    expect(result.recentFailures.map(r => r.requestId)).toEqual(Array.from({ length: 20 }, (_, i) => "r" + (24 - i)));
  });

  it("rejects a large projection and oversized output instead of truncating or returning partial data", async () => {
    const db = await getAuditDatabase();
    const insert = db.prepare(`
      INSERT INTO access_log(ts, user_id, tool, outcome, duration_ms, request_id, args_summary)
      VALUES (?, 'u', 'lucy_query', 'denied', 2, ?, ?)
    `);
    insert.run(now.toISOString(), "ok", "{}");
    insert.run(now.toISOString(), "big", "x".repeat(4 * 1024 * 1024));
    const fail = { code: "CALL_MONITOR_LIMIT", statusCode: 422 };
    await expect(readCallMonitorSnapshot({ now })).rejects.toMatchObject(fail);
    db.prepare("DELETE FROM access_log WHERE request_id = 'big'").run();
    for (let i = 0; i < 5; i++) insert.run(now.toISOString(), "y".repeat(1024 * 1024), "{}");
    await expect(readCallMonitorSnapshot({ now })).rejects.toMatchObject(fail);
    db.prepare("DELETE FROM access_log WHERE request_id <> 'ok'").run();
    expect((await readCallMonitorSnapshot({ now })).traffic.businessCalls).toBe(1);
  });
});
