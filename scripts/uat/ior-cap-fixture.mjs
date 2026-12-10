#!/usr/bin/env node
/**
 * REQ-0219 UAT 夹具 Cap：调低 `trace_events` 上限，含受保护旧 trace（IOR-10）。
 * 对应 docs/qa/uat/suites/lucy-io-full-record/suite.md「Cap」行；与 Sc 夹具配合判 IOR-10。
 *
 * 只写 IOR 隔离栈：目标规则与 ior-retention-fixture.mjs 相同（显式容器／compose 项目，名称含 ior，
 * 拒绝 lucy-demo*，写命令加 --i-know-this-writes-container）。
 *
 * 上限是 runAuditRetention 的 `traceMaxRows` 参数（产品默认 TRACE_MAX_ROWS=500,000，无环境变量入口），
 * 所以「调低」只发生在本脚本触发的那一次清理里，不改动产品配置、不需要重启。
 *
 * 命令：
 *   cap-seed    造 trace 夹具：--traces 300（默认）条普通 trace（均在保留期内，创建时间约 364.5 天前，
 *               比 Sc 义务 trace 更旧，容量淘汰时先于它们被清），--protected 5 条受保护旧 trace
 *               （400 天前，证据关系 promoted／reviewer_override）。可重复（先清理 uat-ior-cap- 行）。
 *   cap-purge   算出淘汰计划并存档，然后调低上限触发一次清理：--evict-traces K（默认 50，淘汰最旧的 K 条
 *               非受保护 trace）或 --max-rows N（显式上限）。
 *   cap-verify  判定：被淘汰 trace 全删、其余未动、受保护旧 trace 行数不变且经 listTraceEvents 可读、
 *               最旧先清、维护日志 trace_evidence_eviction 的区间／条数与计划一致、Sc 义务 trace 无一被淘汰。
 *   cap-clean   删除 uat-ior-cap- 夹具行与快照。
 *
 * 顺序建议（IOR-10）：先 sc-seed → purge（默认上限）→ sc-verify（义务表无一行被提前删）→ cap-seed →
 * cap-purge → cap-verify。cap-seed 后约 11 小时内有效（普通 trace 距 365 天到期线只剩半天）。
 *
 * 本地演练：cd webui && AUDIT_DB=/tmp/a.sqlite node --import tsx ../scripts/uat/ior-cap-fixture.mjs cap-seed --local
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFAULT_COMPOSE_PROJECT, FIXTURE_ACTOR, MS_DAY, WRITE_CONFIRM, hasTable, insertRow, iso,
  readLatestFixtureLog, runCli, runRetentionOnce, writeFixtureLog
} from "./ior-retention-fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELF_FILE = fileURLToPath(import.meta.url);
const RETENTION_FIXTURE_FILE = path.join(HERE, "ior-retention-fixture.mjs");
const CAP_PREFIX = "uat-ior-cap-";
const PROTECTED_RELATIONS = ["promoted", "reviewer_override"];
const num = (v, d) => (v === undefined || v === true ? d : Number(v));
const pad = (n, w = 4) => String(n).padStart(w, "0");

function cleanCapFixture(db) {
  let removed = 0;
  db.transaction(() => {
    if (hasTable(db, "evidence_events")) removed += db.prepare("DELETE FROM evidence_events WHERE trace_id LIKE ?").run(`${CAP_PREFIX}%`).changes;
    if (hasTable(db, "trace_events")) removed += db.prepare("DELETE FROM trace_events WHERE trace_id LIKE ?").run(`${CAP_PREFIX}%`).changes;
    if (hasTable(db, "audit_maintenance_log")) {
      removed += db.prepare("DELETE FROM audit_maintenance_log WHERE actor = ? AND event_type LIKE 'uat_ior_cap_%'").run(FIXTURE_ACTOR).changes;
    }
  })();
  return removed;
}

async function cmdCapSeed(ctx) {
  const db = ctx.db;
  if (!hasTable(db, "trace_events") || !hasTable(db, "evidence_events")) throw new Error("审计库缺少 trace_events／evidence_events。");
  const f = ctx.flags;
  const anchorMs = f["anchor-ms"] ? Number(f["anchor-ms"]) : Date.now();
  const traces = num(f.traces, 300);
  const protectedCount = num(f.protected, 5);
  const eventsPerTrace = Math.max(1, num(f["events-per-trace"], 2));
  cleanCapFixture(db);
  const insertTrace = (traceId, baseMs, relation) => {
    for (let k = 0; k < eventsPerTrace; k += 1) {
      const at = iso(baseMs + k);
      insertRow(db, "trace_events", {
        trace_id: traceId, span_id: `${traceId}-s${k}`, span_type: "tool_call", actor_kind: "agent", status: "ok",
        started_at: at, created_at: at, request_id: `${traceId}-r`
      });
    }
    insertRow(db, "evidence_events", {
      trace_id: traceId, evidence_kind: "uat_ior_cap", evidence_ref: `${traceId}-e`, relation, created_at: iso(baseMs)
    });
  };
  const protectedIds = [];
  db.transaction(() => {
    for (let i = 1; i <= traces; i += 1) {
      insertTrace(`${CAP_PREFIX}${pad(i)}`, anchorMs - Math.round(364.5 * MS_DAY) + i * 1000, "supporting");
    }
    for (let i = 1; i <= protectedCount; i += 1) {
      const id = `${CAP_PREFIX}prot-${pad(i, 2)}`;
      protectedIds.push(id);
      insertTrace(id, anchorMs - 400 * MS_DAY + i * 1000, PROTECTED_RELATIONS[i % PROTECTED_RELATIONS.length]);
    }
  })();
  writeFixtureLog(db, "uat_ior_cap_snapshot", { anchorMs, seededAt: Date.now(), traces, protectedIds, eventsPerTrace });
  console.log(JSON.stringify({
    command: "cap-seed", ok: true, traces, protectedIds, rowsPerTrace: eventsPerTrace + 1,
    note: "普通 trace 创建于约 364.5 天前，约 11 小时内有效；其后按保留期龄淘汰而非容量淘汰，请重新 cap-seed"
  }));
  return 0;
}

function loadTraceStats(db, cutoff) {
  const rows = db.prepare(`
    SELECT t.trace_id AS traceId, MIN(t.created_at) AS firstSeen, MAX(t.created_at) AS lastSeen,
           COUNT(*) AS traceRows,
           (SELECT COUNT(*) FROM evidence_events e WHERE e.trace_id = t.trace_id) AS evidenceRows,
           MIN(t.created_at) < ? AS aged
    FROM trace_events t GROUP BY t.trace_id ORDER BY firstSeen ASC
  `).all(cutoff);
  const protectedSet = new Set(db.prepare(
    "SELECT DISTINCT trace_id AS id FROM evidence_events WHERE relation IN ('reviewer_override', 'promoted')"
  ).all().map((r) => r.id));
  return { rows, protectedSet };
}

/** 镜像 purgeTraceEvidence 的候选选择（evidence.ts selectPurgeCandidates），用于事前给出期望淘汰集。 */
export function simulateEviction(stats, { maxRows, total }) {
  const evicted = [];
  let remaining = total;
  for (const t of stats.rows) {
    if (stats.protectedSet.has(t.traceId)) continue;
    const rows = t.traceRows + t.evidenceRows;
    if (!t.aged && !(remaining > maxRows)) continue;
    evicted.push({ ...t, rows });
    remaining -= rows;
  }
  return evicted;
}

async function cmdCapPurge(ctx) {
  const db = ctx.db;
  const f = ctx.flags;
  const snap = readLatestFixtureLog(db, "uat_ior_cap_snapshot");
  if (!snap && f.force !== true) throw new Error("缺少 Cap 快照：先执行 cap-seed（或 --force）。");
  const nowMs = Date.now();
  const cutoff = iso(nowMs - 365 * MS_DAY);
  const stats = loadTraceStats(db, cutoff);
  const total = db.prepare("SELECT (SELECT COUNT(*) FROM trace_events) + (SELECT COUNT(*) FROM evidence_events) AS c").get().c;
  const unprotected = stats.rows.filter((t) => !stats.protectedSet.has(t.traceId));
  let maxRows;
  if (f["max-rows"] !== undefined) {
    maxRows = Number(f["max-rows"]);
  } else {
    const k = Math.max(1, num(f["evict-traces"], 50));
    const victims = unprotected.slice(0, k);
    maxRows = total - victims.reduce((sum, t) => sum + t.traceRows + t.evidenceRows, 0);
  }
  const evicted = simulateEviction(stats, { maxRows, total });
  const evictedIds = new Set(evicted.map((t) => t.traceId));
  const survivors = unprotected.filter((t) => !evictedIds.has(t.traceId));
  const capacityEvicted = evicted.filter((t) => !t.aged);
  const plan = {
    nowMs, nowIso: iso(nowMs), maxRows, total,
    evictIds: evicted.map((t) => t.traceId),
    evictTraceEvents: evicted.reduce((s, t) => s + t.traceRows, 0),
    evictEvidenceEvents: evicted.reduce((s, t) => s + t.evidenceRows, 0),
    from: evicted.length ? evicted.reduce((m, t) => (t.firstSeen < m ? t.firstSeen : m), evicted[0].firstSeen) : null,
    to: evicted.length ? evicted.reduce((m, t) => (t.lastSeen > m ? t.lastSeen : m), evicted[0].lastSeen) : null,
    agedEvicted: evicted.filter((t) => t.aged).length,
    capacityEvictedMaxFirstSeen: capacityEvicted.length ? capacityEvicted[capacityEvicted.length - 1].firstSeen : null,
    survivorRows: Object.fromEntries(survivors.filter((t) => t.traceId.startsWith(CAP_PREFIX)).map((t) => [t.traceId, t.traceRows + t.evidenceRows])),
    protectedRows: Object.fromEntries(stats.rows.filter((t) => stats.protectedSet.has(t.traceId)).map((t) => [t.traceId, t.traceRows])),
    scaleTracesBefore: db.prepare("SELECT COUNT(*) c FROM trace_events WHERE trace_id LIKE 'uat-scale-trace-%'").get().c
  };
  if (plan.evictIds.length === 0) throw new Error(`计划淘汰 0 条（总 ${total} 行／上限 ${maxRows}）：夹具不足或上限不低于现有行数。`);
  writeFixtureLog(db, "uat_ior_cap_plan", plan, nowMs);
  const result = await runRetentionOnce(ctx, { now: new Date(nowMs), traceMaxRows: maxRows });
  console.log(JSON.stringify({
    command: "cap-purge", ok: true, maxRows, total, plannedEvictTraces: plan.evictIds.length,
    plannedRange: { from: plan.from, to: plan.to }, traceEviction: result.traceEviction, hasMore: result.hasMore
  }));
  return 0;
}

async function cmdCapVerify(ctx) {
  const db = ctx.db;
  const planLog = readLatestFixtureLog(db, "uat_ior_cap_plan");
  if (!planLog) throw new Error("缺少淘汰计划：先执行 cap-purge。");
  const plan = planLog.payload;
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok, detail });
  const rowsOf = (traceId) => db.prepare(
    "SELECT (SELECT COUNT(*) FROM trace_events WHERE trace_id = ?) + (SELECT COUNT(*) FROM evidence_events WHERE trace_id = ?) AS c"
  ).get(traceId, traceId).c;

  const stillThere = plan.evictIds.filter((id) => rowsOf(id) > 0);
  add("evicted-traces-gone", stillThere.length === 0, stillThere.length ? `仍有 ${stillThere.length} 条应淘汰 trace：${stillThere.slice(0, 5).join("、")}` : `${plan.evictIds.length} 条 trace 已全删`);

  const damaged = Object.entries(plan.survivorRows).filter(([id, rows]) => rowsOf(id) !== rows).map(([id]) => id);
  add("survivors-untouched", damaged.length === 0, damaged.length ? `被误删或改动：${damaged.slice(0, 5).join("、")}` : `${Object.keys(plan.survivorRows).length} 条夹具 trace 保持原样`);

  const nowTotal = db.prepare("SELECT (SELECT COUNT(*) FROM trace_events) + (SELECT COUNT(*) FROM evidence_events) AS c").get().c;
  const expectedFloor = plan.total - plan.evictTraceEvents - plan.evictEvidenceEvents;
  add("no-extra-deletion", nowTotal >= expectedFloor, `现 ${nowTotal} 行 ≥ 计划保留 ${expectedFloor} 行（允许并行新写入）`);

  const protectedBad = [];
  let listTraceEvents = null;
  try {
    const serverDir = process.env.UAT_IOR_SERVER_DIR || path.resolve(HERE, "../../webui/server");
    ({ listTraceEvents } = await import(pathToFileURL(path.join(serverDir, "trace/evidence.ts")).href));
  } catch {
    listTraceEvents = null;
  }
  for (const [id, rows] of Object.entries(plan.protectedRows)) {
    const have = db.prepare("SELECT COUNT(*) c FROM trace_events WHERE trace_id = ?").get(id).c;
    if (have !== rows) { protectedBad.push(`${id} 行数 ${rows}→${have}`); continue; }
    if (listTraceEvents) {
      const read = listTraceEvents(db, { traceId: id, limit: 100 });
      if (read.events.length !== rows) protectedBad.push(`${id} 经 listTraceEvents 读到 ${read.events.length}/${rows}`);
    }
  }
  add("protected-old-traces-readable", protectedBad.length === 0 && Object.keys(plan.protectedRows).length > 0,
    protectedBad.join("；") || `${Object.keys(plan.protectedRows).length} 条受保护旧 trace 行数不变${listTraceEvents ? "且经 listTraceEvents 可读" : "（listTraceEvents 不可用，仅核对行数）"}`);

  const minSurvivor = db.prepare(`
    SELECT MIN(fs) m FROM (SELECT MIN(created_at) fs FROM trace_events
      WHERE trace_id NOT IN (SELECT trace_id FROM evidence_events WHERE relation IN ('reviewer_override','promoted'))
      GROUP BY trace_id)
  `).get().m;
  const oldestFirst = plan.capacityEvictedMaxFirstSeen === null || minSurvivor === null || minSurvivor >= plan.capacityEvictedMaxFirstSeen;
  add("oldest-first", oldestFirst, `被容量淘汰的最新起点 ${plan.capacityEvictedMaxFirstSeen}；现存非受保护 trace 最旧起点 ${minSurvivor}`);

  const scaleEvicted = plan.evictIds.filter((id) => id.startsWith("uat-scale-trace-"));
  const scaleNow = db.prepare("SELECT COUNT(*) c FROM trace_events WHERE trace_id LIKE 'uat-scale-trace-%'").get().c;
  add("sc-obligation-traces-not-evicted", scaleEvicted.length === 0 && scaleNow === plan.scaleTracesBefore,
    `Sc 义务 trace：计划淘汰 ${scaleEvicted.length}，淘汰前 ${plan.scaleTracesBefore}／现 ${scaleNow}`);

  const log = db.prepare(`
    SELECT ts, reason, scanned, matched, updated FROM audit_maintenance_log
    WHERE event_type = 'trace_evidence_eviction' AND actor = 'system:audit-retention' AND ts >= ?
    ORDER BY id DESC LIMIT 1
  `).get(plan.nowIso);
  if (!log) {
    add("maintenance-log-range", false, "未找到 trace_evidence_eviction 维护日志");
  } else {
    const m = /range=(\S+?)\.\.(\d{4}-\S+) traces=(\d+) trace_events=(\d+) evidence_events=(\d+) caps=(\w+)/.exec(log.reason);
    const problems = [];
    if (!m) problems.push(`无法解析：${log.reason}`);
    else {
      if (m[1] !== plan.from || m[2] !== plan.to) problems.push(`区间 ${m[1]}..${m[2]} ≠ 计划 ${plan.from}..${plan.to}`);
      if (Number(m[3]) !== plan.evictIds.length) problems.push(`traces=${m[3]} ≠ ${plan.evictIds.length}`);
      if (Number(m[4]) !== plan.evictTraceEvents) problems.push(`trace_events=${m[4]} ≠ ${plan.evictTraceEvents}`);
      if (Number(m[5]) !== plan.evictEvidenceEvents) problems.push(`evidence_events=${m[5]} ≠ ${plan.evictEvidenceEvents}`);
      if (!["max_rows", "mixed", "retention_days"].includes(m[6])) problems.push(`caps=${m[6]}`);
    }
    if (log.scanned !== plan.evictIds.length || log.matched !== plan.evictTraceEvents || log.updated !== plan.evictEvidenceEvents) {
      problems.push(`scanned/matched/updated=${log.scanned}/${log.matched}/${log.updated}`);
    }
    add("maintenance-log-range", problems.length === 0, problems.join("；") || `区间 ${plan.from}..${plan.to}，trace_events ${plan.evictTraceEvents}，evidence_events ${plan.evictEvidenceEvents}，与计划一致`);
  }

  const failed = checks.filter((c) => !c.ok);
  for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.id}  ${c.detail}`);
  console.log(JSON.stringify({
    command: "cap-verify", ok: failed.length === 0, failed: failed.map((c) => c.id),
    evictedTraces: plan.evictIds.length, range: { from: plan.from, to: plan.to }, protectedTraceIds: Object.keys(plan.protectedRows)
  }));
  return failed.length === 0 ? 0 : 1;
}

async function cmdCapClean(ctx) {
  console.log(JSON.stringify({ command: "cap-clean", ok: true, removed: cleanCapFixture(ctx.db) }));
  return 0;
}

const USAGE = [
  "用法：node scripts/uat/ior-cap-fixture.mjs <cap-seed|cap-purge|cap-verify|cap-clean> <目标> [参数]",
  `目标（必须显式，仅 IOR 隔离栈）：--compose-project ${DEFAULT_COMPOSE_PROJECT}｜--container <名>｜UAT_LUCY_CONTAINER；写命令加 ${WRITE_CONFIRM}`
].join("\n");

const COMMANDS = {
  "cap-seed": { write: true, inside: cmdCapSeed },
  "cap-purge": { write: true, inside: cmdCapPurge },
  "cap-verify": { write: false, inside: cmdCapVerify },
  "cap-clean": { write: true, inside: cmdCapClean }
};

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  await runCli({ entryFile: SELF_FILE, helperFiles: [RETENTION_FIXTURE_FILE], commands: COMMANDS, usage: USAGE });
}
