import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { resolveProjectRoot } from "../project.js";
import { safeWrite } from "../fs-safe.js";
import { getEvalDb } from "./db.js";
import { loadContentPaths } from "../paths.js";
import { getAuditDb } from "../admin/audit.js";
import { withHeavyWorkPermit, WorkloadCapacityBusyError } from "../runtime/heavy-work-capacity.js";
import { clientFamily, runMonitorFieldCore } from "./monitor-field-core.js";
import {
  MonitorFieldOverloadedError,
  MonitorFieldTimeoutError,
  spawnMonitorFieldWorker
} from "./monitor-field-worker-client.js";

export { clientFamily };

export type MonitorThreshold = {
  domain: string;
  minPassRate: number;
};

export type MonitorConfig = {
  domains: Record<string, {
    passRateYellow: number;
    passRateRed: number;
    consecutiveFailThreshold: number;
    roleIds?: string[];
  }>;
};

const CONFIG_REL = ".ktx-ui/eval/monitor-config.json";

async function readMonitorConfig(projectRoot: string): Promise<MonitorConfig> {
  const absPath = path.join(projectRoot, CONFIG_REL);
  try {
    const text = await readFile(absPath, "utf8");
    return JSON.parse(text) as MonitorConfig;
  } catch {
    return { domains: {} };
  }
}

async function writeMonitorConfig(projectRoot: string, config: MonitorConfig): Promise<void> {
  const paths = await loadContentPaths();
  await safeWrite(paths, projectRoot, CONFIG_REL, JSON.stringify(config, null, 2));
}

export function registerMonitorRoutes(app: FastifyInstance) {
  // GET /api/eval/monitor/trend
  app.get<{
    Querystring: { domain?: string; days?: string };
  }>("/api/eval/monitor/trend", async (request) => {
    const db = await getEvalDb();
    const projectRoot = await resolveProjectRoot();
    const { domain, days: daysStr = "30" } = request.query;
    const days = Math.min(parseInt(daysStr, 10) || 30, 365);
    const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);

    const config = await readMonitorConfig(projectRoot);

    // Spec 128 D2: SUM(total_cases) is denominator so SKIP is included.
    let rows: Array<{ date: string; pass_count: number; fail_count: number; total_cases: number; runs: number; lowest_pass_rate: number; not_answered_count: number; legacy_runs: number; v2_runs: number }>;
    const trendSelect = `
        SELECT DATE(started_at) AS date,
               SUM(pass_count)   AS pass_count,
               SUM(fail_count)   AS fail_count,
               SUM(total_cases)  AS total_cases,
               COUNT(*)          AS runs,
               SUM(COALESCE(not_answered_count, 0)) AS not_answered_count,
               SUM(CASE WHEN COALESCE(result_version, 1) < 2 THEN 1 ELSE 0 END) AS legacy_runs,
               SUM(CASE WHEN COALESCE(result_version, 1) >= 2 THEN 1 ELSE 0 END) AS v2_runs,
               MIN(CASE WHEN total_cases > 0 THEN CAST(pass_count AS REAL) / total_cases ELSE NULL END) AS lowest_pass_rate
        FROM eval_run
        WHERE status = 'succeeded'
          AND (hash_status IS NULL OR hash_status = 'matched')`;
    if (domain) {
      rows = db.prepare(`
        ${trendSelect}
          AND domain = ? AND DATE(started_at) >= ?
        GROUP BY DATE(started_at)
        ORDER BY date ASC
      `).all(domain, since) as typeof rows;
    } else {
      rows = db.prepare(`
        ${trendSelect}
          AND DATE(started_at) >= ?
        GROUP BY DATE(started_at)
        ORDER BY date ASC
      `).all(since) as typeof rows;
    }

    const points = rows.map((r) => ({
      date: r.date,
      passRate: r.total_cases > 0 ? r.pass_count / r.total_cases : null,
      runs: r.runs,
      lowestPassRate: r.lowest_pass_rate,
      totalRuns: r.runs,
      notAnsweredCount: r.not_answered_count,
      formulaLabel: r.legacy_runs > 0 && r.v2_runs > 0 ? "旧口径 / 新口径" : undefined
    }));

    const domainConfig = domain ? config.domains[domain] : undefined;
    const thresholds = {
      yellow: domainConfig?.passRateYellow ?? 0.9,
      red: domainConfig?.passRateRed ?? 0.8
    };

    return { ok: true, data: { points, thresholds } };
  });

  // GET /api/eval/monitor/top-failures
  app.get<{
    Querystring: { domain?: string; days?: string; limit?: string };
  }>("/api/eval/monitor/top-failures", async (request) => {
    const db = await getEvalDb();
    const { domain, days: daysStr = "30", limit: limitStr = "10" } = request.query;
    const days = parseInt(daysStr, 10) || 30;
    const limit = parseInt(limitStr, 10) || 10;
    const since = new Date(Date.now() - days * 86400_000).toISOString();

    // Spec 128 D2/Task 5: only succeeded runs count toward top failures.
    let rows: Array<{ case_id: string; fail_count: number; last_fail_at: string }>;
    if (domain) {
      rows = db.prepare(`
        SELECT erc.case_id,
               COUNT(*) AS fail_count,
               MAX(er.started_at) AS last_fail_at
        FROM eval_run_case erc
        JOIN eval_run er ON er.id = erc.run_id
        WHERE erc.status = 'FAIL'
          AND er.status = 'succeeded'
          AND er.domain = ?
          AND er.started_at >= ?
        GROUP BY erc.case_id
        ORDER BY fail_count DESC
        LIMIT ?
      `).all(domain, since, limit) as typeof rows;
    } else {
      rows = db.prepare(`
        SELECT erc.case_id,
               COUNT(*) AS fail_count,
               MAX(er.started_at) AS last_fail_at
        FROM eval_run_case erc
        JOIN eval_run er ON er.id = erc.run_id
        WHERE erc.status = 'FAIL'
          AND er.status = 'succeeded'
          AND er.started_at >= ?
        GROUP BY erc.case_id
        ORDER BY fail_count DESC
        LIMIT ?
      `).all(since, limit) as typeof rows;
    }

    const items = rows.map((r) => ({
      caseId: r.case_id,
      failCount: r.fail_count,
      lastFailAt: r.last_fail_at
    }));

    // Spec 128 Task 5: expose configured limit so UI help text can state it.
    return { ok: true, data: { items, limit } };
  });

  // GET /api/eval/monitor/drift-distribution
  app.get<{
    Querystring: { domain?: string; days?: string };
  }>("/api/eval/monitor/drift-distribution", async (request) => {
    const db = await getEvalDb();
    const { domain, days: daysStr = "7" } = request.query;
    const days = parseInt(daysStr, 10) || 7;
    const since = new Date(Date.now() - days * 86400_000).toISOString();

    let rows: Array<{ drift: string | null; count: number }>;
    if (domain) {
      rows = db.prepare(`
        SELECT COALESCE(erc.drift, CASE WHEN erc.status = 'PASS' THEN 'pass' ELSE 'data_drift' END) AS drift,
               COUNT(*) AS count
        FROM eval_run_case erc
        JOIN eval_run er ON er.id = erc.run_id
        WHERE er.domain = ? AND er.started_at >= ? AND er.status = 'succeeded'
        GROUP BY COALESCE(erc.drift, CASE WHEN erc.status = 'PASS' THEN 'pass' ELSE 'data_drift' END)
        ORDER BY count DESC
      `).all(domain, since) as typeof rows;
    } else {
      rows = db.prepare(`
        SELECT COALESCE(erc.drift, CASE WHEN erc.status = 'PASS' THEN 'pass' ELSE 'data_drift' END) AS drift,
               COUNT(*) AS count
        FROM eval_run_case erc
        JOIN eval_run er ON er.id = erc.run_id
        WHERE er.started_at >= ? AND er.status = 'succeeded'
        GROUP BY COALESCE(erc.drift, CASE WHEN erc.status = 'PASS' THEN 'pass' ELSE 'data_drift' END)
        ORDER BY count DESC
      `).all(since) as typeof rows;
    }

    return {
      ok: true,
      data: {
        items: rows.map((row) => ({
          drift: row.drift ?? "data_drift",
          count: row.count
        }))
      }
    };
  });

  // GET /api/eval/monitor/config
  app.get("/api/eval/monitor/config", async () => {
    const projectRoot = await resolveProjectRoot();
    const config = await readMonitorConfig(projectRoot);
    return { ok: true, data: { config } };
  });

  // PUT /api/eval/monitor/config
  app.put<{
    Body: { config: MonitorConfig };
  }>("/api/eval/monitor/config", async (request) => {
    const projectRoot = await resolveProjectRoot();
    await writeMonitorConfig(projectRoot, request.body.config);
    return { ok: true, data: { written: true } };
  });

  // GET /api/eval/monitor/threshold (simple single-domain helper)
  app.get<{ Querystring: { domain?: string } }>("/api/eval/monitor/threshold", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const config = await readMonitorConfig(projectRoot);
    const domain = request.query.domain ?? "";
    const domainConfig = config.domains[domain];
    const threshold: MonitorThreshold = {
      domain,
      minPassRate: domainConfig?.passRateRed ?? 0.8
    };
    return { ok: true, data: { threshold } };
  });

  // PUT /api/eval/monitor/threshold
  app.put<{
    Body: MonitorThreshold;
  }>("/api/eval/monitor/threshold", async (request) => {
    const projectRoot = await resolveProjectRoot();
    const config = await readMonitorConfig(projectRoot);
    const { domain, minPassRate } = request.body;
    config.domains[domain] = {
      passRateYellow: minPassRate,
      passRateRed: Math.max(0, minPassRate - 0.1),
      consecutiveFailThreshold: config.domains[domain]?.consecutiveFailThreshold ?? 3,
      roleIds: config.domains[domain]?.roleIds ?? []
    };
    await writeMonitorConfig(projectRoot, config);
    return { ok: true, data: { written: true } };
  });

  app.get<{ Querystring: { domain?: string; days?: string } }>(
    "/api/eval/monitor/field",
    async (request, reply) => {
      const projectRoot = await resolveProjectRoot();
      const config = await readMonitorConfig(projectRoot);
      const domain = request.query.domain ?? "";
      const roleIds = config.domains[domain]?.roleIds ?? [];
      if (roleIds.length === 0) {
        return { ok: true, data: { bound: false, message: "尚未为该评测域绑定角色", rows: [] } };
      }
      const days = Math.min(parseInt(request.query.days ?? "30", 10) || 30, 365);
      const since = new Date(Date.now() - days * 86400_000).toISOString();
      const auditDb = await getAuditDb();
      const rawDbPath = (auditDb as unknown as { name?: unknown }).name;
      const dbPath = typeof rawDbPath === "string" ? rawDbPath : "";
      const isMemoryDb =
        !dbPath ||
        dbPath === ":memory:" ||
        Boolean((auditDb as unknown as { memory?: unknown }).memory);
      // Spec 189 §6 — the 「现场」panel counts Default Usage Calls: protocol
      // events and default-view-excluded eval probes leave the panel, while the
      // domain-bound Role population, the client-family aggregation, the empty
      // state and the trend lines stay untouched.
      // REQ-0314 PR2 ASPG-11: aggregate by (user_agent, outcome) in SQL inside
      // a read-only Worker so a 365-day 1M-row GROUP BY never runs on the main
      // event loop; `:memory:` fixtures fall back in-process.
      const input = { since, roleIds };
      try {
        const rows = await withHeavyWorkPermit({
          class: "audit_summary",
          identity: "eval-monitor-field",
          deadlineMs: 5_000,
          ...(request.signal ? { signal: request.signal } : {}),
          run: () =>
            isMemoryDb
              ? Promise.resolve(runMonitorFieldCore(input, auditDb))
              : spawnMonitorFieldWorker({ dbPath, input }, { signal: request.signal }).result
        });
        return { ok: true, data: { bound: true, rows } };
      } catch (error) {
        if (
          error instanceof WorkloadCapacityBusyError ||
          error instanceof MonitorFieldTimeoutError ||
          error instanceof MonitorFieldOverloadedError ||
          (error as { code?: string })?.code === "HEAVY_WORK_ABORTED"
        ) {
          const retryAfter = 3;
          reply.code(503);
          reply.header("Retry-After", String(retryAfter));
          reply.header("Cache-Control", "private, no-store");
          return {
            ok: false,
            error: {
              code: "EVAL_MONITOR_FIELD_BUSY",
              message: "评测现场统计任务较多，请稍后重试。",
              detail: { retryAfterSeconds: retryAfter }
            }
          };
        }
        throw error;
      }
    }
  );
}
