#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import {
  ATU_NON_EXIT_SCENARIO_IDS,
  ATU_REQUIRED_SCENARIO_IDS
} from "../atu-fixtures.mjs";
import {
  ATU_SEED_PREFIX,
  SCENARIO_GROUPS,
  allScenarioIds,
  buildScenarioPlan,
  cleanupSeededRows,
  seedDatabase
} from "../atu-seed.mjs";

const CORE_DDL = `
CREATE TABLE conversation_turns (
  turn_id TEXT PRIMARY KEY, session_id TEXT, user_id TEXT NOT NULL,
  platform TEXT, client TEXT, question_summary TEXT, question_source TEXT NOT NULL,
  created_at TEXT NOT NULL, follow_up_of TEXT, question_preview TEXT, question_hash TEXT,
  inquiry_base_access_class TEXT, question_text TEXT, question_text_suppressed INTEGER, question_truncated INTEGER
);
CREATE TABLE access_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, user_id TEXT NOT NULL,
  lucy_turn_id TEXT, tool TEXT NOT NULL, args_summary TEXT, tables TEXT,
  outcome TEXT NOT NULL, duration_ms INTEGER NOT NULL, request_id TEXT NOT NULL,
  response_row_count INTEGER, role_ids TEXT, eval_mark INTEGER, call_access_class TEXT,
  primary_status TEXT, execution_status TEXT, delivery_status TEXT, transport_status TEXT,
  authorization_status TEXT, usability_status TEXT, response_truncated INTEGER
);
CREATE TABLE access_trace_span (
  span_id TEXT, trace_id TEXT, access_log_id INTEGER, seq INTEGER,
  stage TEXT, started_at_ms INTEGER, duration_ms INTEGER, status TEXT, derivation_version TEXT
);
CREATE TABLE trace_events (
  trace_id TEXT, turn_id TEXT, span_id TEXT, span_type TEXT, actor_kind TEXT,
  status TEXT, started_at INTEGER, request_id TEXT, created_at INTEGER
);
CREATE TABLE audit_maintenance_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, event_type TEXT NOT NULL,
  actor TEXT NOT NULL, reason TEXT NOT NULL, request_id TEXT,
  algorithm_version TEXT NOT NULL, scanned INTEGER NOT NULL, matched INTEGER NOT NULL,
  updated INTEGER NOT NULL, before_digest TEXT NOT NULL, after_digest TEXT NOT NULL
);
CREATE TABLE inferred_turns (
  inferred_turn_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL, call_count INTEGER NOT NULL, business_call_count INTEGER NOT NULL,
  tool_summary TEXT NOT NULL, source_summary TEXT NOT NULL, question_summary TEXT,
  confidence TEXT NOT NULL, evidence_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
`;

function freshDb() {
  const db = new Database(":memory:");
  db.exec(CORE_DDL);
  return db;
}

test("SCENARIO_GROUPS 展开为 117 个稳定场景 ID 且无重复", () => {
  const ids = allScenarioIds();
  assert.equal(ids.length, 117);
  assert.equal(new Set(ids).size, ids.length, "场景 ID 不得重复");
  assert.ok(SCENARIO_GROUPS.SRC.ids.includes("SRC-I-01"));
  assert.ok(SCENARIO_GROUPS.READ.ids.includes("READ-FIRST-FALLBACK"));
  // v1.3.2：PERF 4 项随 ATU-10 移出 0.43 必做场景，仅作非出口调试夹具保留。
  assert.equal(SCENARIO_GROUPS.PERF.exitScope, "non_043_debug");
  assert.equal(ATU_NON_EXIT_SCENARIO_IDS.length, 4);
  assert.equal(ATU_REQUIRED_SCENARIO_IDS.length, 113);
  assert.ok(ATU_NON_EXIT_SCENARIO_IDS.every((id) => !ATU_REQUIRED_SCENARIO_IDS.includes(id)));
  assert.ok(ids.every((id) => ATU_REQUIRED_SCENARIO_IDS.includes(id) || ATU_NON_EXIT_SCENARIO_IDS.includes(id)));
});

test("buildScenarioPlan 生成确定性计划,同 seedPrefix 同摘要", () => {
  const a = buildScenarioPlan({ seedPrefix: ATU_SEED_PREFIX, runId: "run-1", now: 1_000 });
  const b = buildScenarioPlan({ seedPrefix: ATU_SEED_PREFIX, runId: "run-1", now: 1_000 });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const total = a.groups.reduce((n, g) => n + g.scenarios.length, 0);
  assert.equal(total, 117);
  assert.ok(a.groups.every((g) => g.scenarios.every((s) => s.scenarioId.startsWith(ATU_SEED_PREFIX))));
});

test("seedDatabase 真实写入 SQL 直写组,入口组记 blocked", () => {
  const db = freshDb();
  const plan = buildScenarioPlan({ seedPrefix: ATU_SEED_PREFIX, runId: "run-2", now: 5_000 });
  const result = seedDatabase(db, { scenarioPlan: plan, expected: null, probe: null });

  assert.ok(result.seeded > 0, "应写入行");
  const turns = db.prepare("SELECT COUNT(*) c FROM conversation_turns").get().c;
  const logs = db.prepare("SELECT COUNT(*) c FROM access_log").get().c;
  const maint = db.prepare("SELECT COUNT(*) c FROM audit_maintenance_log").get().c;
  assert.ok(turns > 0, "conversation_turns 应有行");
  assert.ok(logs > 0, "access_log 应有行");
  assert.ok(maint > 0, "audit_maintenance_log 应有行(GAP)");

  // 所有写入行都带 atu-atu- 前缀,便于幂等清理。
  const prefixedTurns = db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE ?").get(`${ATU_SEED_PREFIX}%`).c;
  assert.equal(prefixedTurns, turns, "所有 turn 都应是造数行");

  // READ/TOKEN/MISC/PERF 入口不可达 → blocked。
  assert.ok(result.blocked.length > 0, "入口组应记 blocked");
  assert.ok(result.blocked.includes(`${ATU_SEED_PREFIX}READ-PROBE`));
  db.close();
});

test("cleanupSeededRows 幂等:清理后为 0,再清仍 0", () => {
  const db = freshDb();
  const plan = buildScenarioPlan({ seedPrefix: ATU_SEED_PREFIX, runId: "run-3", now: 9_000 });
  seedDatabase(db, { scenarioPlan: plan, expected: null, probe: null });
  const first = cleanupSeededRows(db, plan);
  assert.ok(first > 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM conversation_turns").get().c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM access_log").get().c, 0);
  const second = cleanupSeededRows(db, plan);
  assert.equal(second, 0, "二次清理应无行可删");
  db.close();
});

test("SRC 精细构造:交互式 6 / 集成 30 调用 / 探针 5+ / 混合 2 / 未分类 1", () => {
  const db = freshDb();
  const plan = buildScenarioPlan({ seedPrefix: ATU_SEED_PREFIX, runId: "run-src", now: 1_000 });
  seedDatabase(db, { scenarioPlan: plan, expected: null, probe: null });

  const integration = db.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'atu-atu-SRC-%' AND call_access_class='integration'").get().c;
  assert.equal(integration, 30, "集成身份应为 1 会话 30 次调用");

  const probe = db.prepare("SELECT COUNT(*) c FROM access_log WHERE call_access_class='probe'").get().c;
  assert.ok(probe >= 5, "探针至少 5 次调用(含混合探针)");

  const interactiveTurns = db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE inquiry_base_access_class='interactive'").get().c;
  assert.ok(interactiveTurns >= 6, "交互式问询至少 6 条(含混合)");

  const unclassified = db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE inquiry_base_access_class IS NULL").get().c;
  assert.ok(unclassified >= 1, "未分类行至少 1 条");

  // 未上报问询不应写入 question_text
  const unreported = db.prepare("SELECT question_text FROM conversation_turns WHERE turn_id LIKE '%SRC-I-05%'").get();
  assert.ok(unreported, "SRC-I-05 应存在");
  assert.equal(unreported.question_text, null, "未上报问询不应有原文");
  db.close();
});

test("SH 十一形态 / STEP 四类 / GAP 六副本 / EXP 边界 精细构造", () => {
  const db = freshDb();
  const plan = buildScenarioPlan({ seedPrefix: ATU_SEED_PREFIX, runId: "run-shape", now: 2_000 });
  seedDatabase(db, { scenarioPlan: plan, expected: null, probe: null });

  // SH：11 形态 × A/B = 22 条 + 无查数负控 2 条
  const shTurns = db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE '%SH-%'").get().c;
  assert.equal(shTurns, 24, "SH 应有 11×2 + 2 条问询");
  // SH-07/08/09 截断形态 response_truncated=1
  const truncated = db.prepare("SELECT COUNT(DISTINCT lucy_turn_id) c FROM access_log WHERE response_truncated=1 AND request_id LIKE '%SH-0%'").get().c;
  assert.ok(truncated >= 6, "截断形态 A/B 各应有截断调用(≥6)");
  // SH-10 同一接收时间：两条调用同 ts
  const sameTime = db.prepare("SELECT ts, COUNT(*) c FROM access_log WHERE request_id LIKE '%SH-10%' GROUP BY ts HAVING c>=2").all();
  assert.ok(sameTime.length >= 1, "SH-10 同一时刻应有 ≥2 次调用");

  // STEP：9 条 + 9 span + 9 trace
  const stepTurns = db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE '%STEP-%'").get().c;
  assert.equal(stepTurns, 9, "STEP 应有 9 条");
  const stepSpans = db.prepare("SELECT COUNT(*) c FROM access_trace_span WHERE trace_id LIKE '%STEP-%'").get().c;
  assert.equal(stepSpans, 9, "STEP 应有 9 个 span");

  // GAP：6 副本
  const gap = db.prepare("SELECT COUNT(*) c FROM audit_maintenance_log WHERE reason LIKE '%GAP-%'").get().c;
  assert.equal(gap, 6, "GAP 应有 6 个副本");
  const eviction = db.prepare("SELECT updated FROM audit_maintenance_log WHERE reason LIKE '%GAP-EVICTION%'").get();
  assert.equal(eviction.updated, 12, "触顶淘汰应记 updated=12");

  // EXP：EXP-N=1 / EXP-N1=2 调用
  const expN = db.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE '%EXP-N-%'").get().c;
  const expN1 = db.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE '%EXP-N1-%'").get().c;
  assert.equal(expN, 1, "EXP-N 应为 1 条");
  assert.equal(expN1, 2, "EXP-N1 应为 2 条(N+1)");

  // DEEPLINK：5 条调用（MISSING 无 turn）
  const deeplink = db.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE '%DEEPLINK-%'").get().c;
  assert.equal(deeplink, 5, "DEEPLINK 应有 5 条调用");
  db.close();
});

test("each seeded SRC/SH/STEP call binds to its database ID and uses the migrated status vocabulary", () => {
  const db = freshDb();
  const plan = buildScenarioPlan({seedPrefix: ATU_SEED_PREFIX, runId: "status", now: 1700000000000});
  const { bindings } = seedDatabase(db, {scenarioPlan:plan});
  const call = (id) => db.prepare("SELECT * FROM access_log WHERE request_id LIKE ? ORDER BY id").get(ATU_SEED_PREFIX + id + "-%");
  assert.equal(call("SH-01-A").outcome, "error");
  assert.equal(call("SH-03-B").primary_status, "budget_stopped");
  assert.equal(call("STEP-DENIED").authorization_status, "denied");
  assert.equal(call("STEP-DENIED").execution_status, "not_executed");
  assert.equal(call("STEP-LEGACY").call_access_class, null);
  assert.equal(call("STEP-LEGACY").primary_status, null);
  assert.equal(call("SRC-P-01").eval_mark, 1);
  assert.equal(call("SRC-I-01").ts, plan.generatedAt);
  assert.equal(call("SH-07-A").delivery_status, "sent");
  assert.equal(call("SH-09-A").delivery_status, "prepared");
  assert.equal(bindings["SRC-G-01"].calls.length, 30);
  assert.deepEqual(bindings["SRC-MIX-01"].turnIds,[call("SRC-MIX-01").lucy_turn_id]);
  assert.equal(bindings["SH-07-A"].calls[0].id, call("SH-07-A").id);
  assert.equal(bindings["SH-07-A"].status, "seeded");
  assert.equal(bindings["READ-PROBE"], undefined);
  db.close();
});

test("cleanup is run-scoped even when actor and scenario prefixes are shared", () => {
  const db = freshDb();
  const plans = ["one","two"].map(runId => buildScenarioPlan({ seedPrefix: ATU_SEED_PREFIX, runId }));
  for (const scenarioPlan of plans) seedDatabase(db, { scenarioPlan });
  assert.throws(() => cleanupSeededRows(db), /namespace/);
  cleanupSeededRows(db, plans[0]);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_maintenance_log").get().n, 6);
  assert.equal(db.prepare("SELECT count(*) n FROM access_log").get().n, 101);
  db.close();
});

test("cleanup drops derived links and only deletes empty inferred turns owned by the run", () => {
  const db = freshDb();
  const plan = buildScenarioPlan({ seedPrefix: ATU_SEED_PREFIX, runId: "links" });
  const { bindings } = seedDatabase(db, { scenarioPlan: plan });
  db.exec("CREATE TABLE inferred_turn_access_logs(inferred_turn_id TEXT, access_log_id INTEGER)");
  for (const id of ["own", "shared"]) {
    db.prepare("INSERT INTO inferred_turns VALUES(?, 'atu_agent_001', '', '', 1, 1, '', '', NULL, 'high', '{}', '', '')").run(id);
    db.prepare("INSERT INTO inferred_turn_access_logs VALUES (?, ?)").run(id, bindings["SRC-P-01"].calls[0].id);
  }
  db.exec("INSERT INTO inferred_turn_access_logs VALUES ('shared', -1)");
  cleanupSeededRows(db, plan);
  assert.deepEqual(db.prepare("SELECT inferred_turn_id FROM inferred_turns").all(), [{ inferred_turn_id: "shared" }]);
  assert.deepEqual(db.prepare("SELECT access_log_id FROM inferred_turn_access_logs").all(), [{ access_log_id: -1 }]);
  db.close();
});

test("401 is endpoint reachability, independent of identity and fault readiness", async t => {
  const { probeLiveStack } = await import("../atu-seed.mjs");
  const { mkdtemp, writeFile, chmod, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(tmpdir() + "/atu-private-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { webuiUrl: "http://127.0.0.1:55243", mcpUrl: "http://127.0.0.1:57943/mcp",
    composeProject: "lucy-atu-v043-iso-20261218" };
  let reject = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url !== env.mcpUrl) return Response.json({}, { status: reject ? 503 : 200 });
    if (!options.headers.authorization) return Response.json({}, { status: 401 });
    const { method } = JSON.parse(options.body);
    const result = method === "initialize" ? { protocolVersion: "2024-11-05" } : { tools: [{name:"lucy_query"}] };
    return Response.json({result}, {status:reject ? 403 : 200});
  });
  const first = await probeLiveStack(env, { dir, enableFaults: false });
  assert.equal(first.mcpEndpointReachable, true);
  assert.equal(first.mcpAuthenticated, false);
  assert.equal(first.faults, false);
  const file = dir + "/identity-tokens.json";
  await writeFile(file, JSON.stringify({"ID-I": {token:"test-only-private-value"}}), {mode:0o600});
  const ready = await probeLiveStack(env, { dir, enableFaults: true });
  assert.equal(ready.mcpAuthenticated, true);
  assert.equal(ready.faults, true);
  assert.equal(JSON.stringify(ready).includes("test-only-private-value"), false);
  const reasons = probe => {
    const db = freshDb();
    const scenarioPlan = buildScenarioPlan({seedPrefix:ATU_SEED_PREFIX,runId:"probe"});
    const result = seedDatabase(db, {scenarioPlan,probe});
    db.close();
    assert.equal(result.live, 0);
    assert.equal(result.liveScenarios.length, 45);
    return new Set(result.liveScenarios.map(s=>s.blockedBy));
  };
  assert.deepEqual(reasons(first), new Set(["missing_identity_token","fault_hooks_disabled"]));
  assert.deepEqual(reasons(ready), new Set(["live_driver_not_run"]));
  reject = true;
  const bad = await probeLiveStack(env, { dir, enableFaults: true });
  assert.equal(bad.webuiHealth || bad.mcpAuthenticated || bad.faults, false);
  reject = false;
  await chmod(file, 0o644);
  const unsafe = await probeLiveStack({...env,composeProject:"lucy-demo"}, { dir, enableFaults: true });
  assert.equal(unsafe.mcpAuthenticated || unsafe.faults, false);
});
