#!/usr/bin/env node
/**
 * REQ-0220 — ATU-v043 real fixture seeder.
 *
 * Contract: docs/qa/uat/suites/audit-inquiry-trace-upgrade/suite.md §「夹具与执行前置」
 *
 * 本模块把 atu-fixtures.mjs 的 seed/oracle 从「只落 JSON 文件」补成「真实写审计库」。
 * 所有造数行统一用 `atu-atu-` 前缀标记，cleanup 幂等；不碰真实行、demo、0.42 活动项目。
 *
 * 落地约束（suite.md 第 141 行）：
 *   - 可 SQL 直写的组（SRC/FU/SH/STEP/GAP/EXP/DEEPLINK/EMPTY）直接写 conversation_turns /
 *     inferred_turns / access_log / trace_events；
 *   - 需真实入口的组（READ/TOKEN/FAULT/Wm/Dto/PERF）只写「场景计划 + 入口可达性探针」，
 *     入口不可达时相关场景记 BLOCKED（由 oracle 校验），绝不伪造产品输出。
 *
 * 用法（由 atu-fixtures.mjs seed 命令调用，或独立执行）：
 *   AUDIT_DB=/tmp/atu.sqlite node scripts/uat/atu-seed.mjs seed --manifest <prepare.json> --expected <expected.json> --out <dir>
 *   AUDIT_DB=/tmp/atu.sqlite node scripts/uat/atu-seed.mjs cleanup --manifest <resolved.json> --out <dir>
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const ATU_SEED_PREFIX = "atu-atu-";
export const ATU_SEED_ACTOR = "atu-atu-seed";

const MS_DAY = 86400000;

/** 固定场景组：稳定 ID → 场景 ID 展开规则（suite.md 预写场景ID组表）。 */
export const SCENARIO_GROUPS = Object.freeze({
  SRC: {
    ids: [
      "SRC-I-01", "SRC-I-02", "SRC-I-03", "SRC-I-04", "SRC-I-05", "SRC-I-06",
      "SRC-G-01",
      "SRC-P-01", "SRC-P-02", "SRC-P-03", "SRC-P-04", "SRC-P-05",
      "SRC-MIX-01", "SRC-MIX-02",
      "SRC-LEGACY-01"
    ],
    kind: "sql",
    affects: ["ATU-01", "ATU-02"]
  },
  FU: {
    ids: ["FU-CHAIN-01", "FU-CHAIN-02", "FU-CHAIN-03", "FU-SUPPRESSED", "FU-TRUNCATED", "FU-EXPIRED"],
    kind: "sql",
    affects: ["ATU-04", "ATU-06"]
  },
  SH: {
    ids: [
      "SH-01-A", "SH-01-B", "SH-02-A", "SH-02-B", "SH-03-A", "SH-03-B", "SH-04-A", "SH-04-B",
      "SH-05-A", "SH-05-B", "SH-06-A", "SH-06-B", "SH-07-A", "SH-07-B", "SH-08-A", "SH-08-B",
      "SH-09-A", "SH-09-B", "SH-10-A", "SH-10-B", "SH-11-A", "SH-11-B",
      "SH-NOQUERY-01", "SH-NOQUERY-02"
    ],
    kind: "sql",
    affects: ["ATU-03"]
  },
  STEP: {
    ids: ["STEP-OK", "STEP-DBFAIL", "STEP-DENIED", "STEP-RECOVER", "STEP-PRESEND", "STEP-MIDSEND", "STEP-PENDING", "STEP-DIRECT", "STEP-LEGACY"],
    kind: "sql",
    affects: ["ATU-05", "ATU-06", "ATU-09"]
  },
  GAP: {
    ids: ["GAP-CURRENT", "GAP-HISTORICAL", "GAP-METADATA", "GAP-PENDING", "GAP-NOEVICTION", "GAP-EVICTION"],
    kind: "sql",
    affects: ["ATU-07"]
  },
  EXP: {
    ids: ["EXP-N", "EXP-N1", "EXP-LARGE-MORE", "EXP-LARGE-END", "EXP-SAME-TIME", "EXP-LATE", "EXP-FILTER-CHANGE"],
    kind: "sql",
    affects: ["ATU-08"]
  },
  READ: {
    ids: [
      "READ-PROBE", "READ-APPEND", "READ-LATE-SOP", "READ-PURGE", "READ-REBIND", "READ-REBUILD",
      "READ-TWO-CONFLICTS", "READ-BASE", "READ-LEGACY-BASE",
      "READ-CLOSE-NORMAL", "READ-CLOSE-NO-TERMINAL", "READ-CLOSE-IDEMPOTENT",
      "READ-SETTLE-15M", "READ-CUTOFF-365D", "READ-FUTURE-LIVE", "READ-FUTURE-LEDGER",
      "READ-CROSS-BOUND", "READ-HISTORY-OVERFLOW", "READ-LONG-SSE", "READ-SOP-OLD-STATE",
      "READ-TAIL", "READ-BUDGET", "READ-ADAPTER-COMBINED", "READ-ADAPTER-MISSING", "READ-FIRST-FALLBACK"
    ],
    kind: "live",
    affects: ["ATU-02", "ATU-03", "ATU-D"]
  },
  TOKEN: {
    ids: ["TOKEN-LENGTH", "TOKEN-FORGE", "TOKEN-EXPIRE", "TOKEN-WALL-JUMP", "TOKEN-HISTORY-TTL", "TOKEN-BOOT", "TOKEN-SUBJECT", "TOKEN-FILTER", "TOKEN-AUTH"],
    kind: "live",
    affects: ["ATU-D"]
  },
  // ATU-10 自 v1.3.2 移出 0.43 出口（延至 v0.44／独立任务）：PERF 场景保留为
  // 非出口调试夹具，不计入 0.43 必做场景集合。
  PERF: {
    ids: ["PERF-BASE", "PERF-CANDIDATE", "PERF-DEFAULT", "PERF-SHAPE"],
    kind: "browser",
    affects: ["ATU-10"],
    exitScope: "non_043_debug"
  },
  DEEPLINK: {
    ids: ["DEEPLINK-KEY", "DEEPLINK-NO", "DEEPLINK-EVENT", "DEEPLINK-CONFLICT", "DEEPLINK-MISSING"],
    kind: "sql",
    affects: ["ATU-13"]
  },
  MISC: {
    ids: ["READONLY-MCP", "TRANSLATE-POSITIVE", "EMPTY", "ZERO-MATCH", "FAULT-LIST", "FAULT-FACET", "FAULT-STEP"],
    kind: "mixed",
    affects: ["ATU-11", "ATU-12", "ATU-13", "ATU-E"]
  }
});

export function allScenarioIds() {
  return Object.values(SCENARIO_GROUPS).flatMap((g) => g.ids);
}

/**
 * 真实入口探针（切片 3）：探测 WebUI health、MCP ping 与故障钩子可达性。
 * 只有全部可达时，READ/TOKEN/FAULT/Wm 组才允许执行真实入口；否则由 oracle 记 BLOCKED。
 * 不伪造产品输出，只做可达性判定。
 */
export async function probeLiveStack(environment) {
  const result = { reachable: false, webui: false, mcp: false, faults: false, detail: {} };
  if (!environment?.webuiUrl || !environment?.mcpUrl) {
    result.detail.reason = "environment.webuiUrl/mcpUrl missing";
    return result;
  }
  const webuiBase = String(environment.webuiUrl).replace(/\/$/, "");
  try {
    const health = await fetch(`${webuiBase}/api/health`, { signal: AbortSignal.timeout(3_000) });
    result.webui = health.ok;
    result.detail.webuiStatus = health.status;
  } catch (error) {
    result.detail.webuiError = String(error?.message ?? error);
  }
  try {
    const mcp = await fetch(String(environment.mcpUrl), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "atu-probe", method: "ping", params: {} }),
      signal: AbortSignal.timeout(3_000)
    });
    result.mcp = mcp.ok;
    result.detail.mcpStatus = mcp.status;
  } catch (error) {
    result.detail.mcpError = String(error?.message ?? error);
  }
  // 故障钩子仅在 LUCY_AUDIT_TEST_FAULTS=1 时可达；生产默认 404。
  try {
    const faults = await fetch(`${webuiBase}/api/admin/audit/test-faults`, { signal: AbortSignal.timeout(2_000) });
    result.faults = faults.ok;
    result.detail.faultsStatus = faults.status;
  } catch (error) {
    result.detail.faultsError = String(error?.message ?? error);
  }
  result.reachable = Boolean(result.webui && result.mcp);
  return result;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function iso(ms) {
  return new Date(ms).toISOString();
}

/** 确定性场景计划：同一 seedPrefix → 同一 ID 集与形态，供 oracle 独立复算。 */
export function buildScenarioPlan({ seedPrefix, runId, now = Date.now() }) {
  const groups = Object.entries(SCENARIO_GROUPS).map(([group, def]) => ({
    group,
    kind: def.kind,
    affects: def.affects,
    scenarios: def.ids.map((id, idx) => ({
      scenarioId: `${seedPrefix}${id}`,
      baseId: id,
      group,
      ordinal: idx,
      // 每个场景在「过去 30 天窗口」内分配一个确定性时间点。
      dayOffset: (idx * 7) % 30
    }))
  }));
  return {
    schema_version: 1,
    runId,
    seedPrefix,
    generatedAt: iso(now),
    groups
  };
}

function hasTable(db, name) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined;
}

function columnExists(db, table, column) {
  if (!hasTable(db, table)) return false;
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

function insertRow(db, table, row) {
  const cols = Object.keys(row);
  const sql = `INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
  return db.prepare(sql).run(...cols.map((c) => row[c]));
}

/**
 * 把场景计划真实写入 audit.sqlite。
 * @returns {{ seeded: number, live: number, blocked: string[] }}
 */
export function seedDatabase(db, { scenarioPlan, expected, probe }) {
  const now = Date.now();
  const runTag = scenarioPlan.runId || "atu-run";
  const seedPrefix = scenarioPlan.seedPrefix || ATU_SEED_PREFIX;
  let seeded = 0;
  let live = 0;
  const blocked = [];

  const rowTime = (dayOffset) => iso(now - dayOffset * MS_DAY);
  const reqId = (baseId) => `${seedPrefix}${baseId}-${sha256(`${runTag}:${baseId}`).slice(0, 8)}`;

  // 场景 → 期望形态（供 oracle 独立核对；不从被测接口回填）。
  const expectedById = new Map(
    (expected?.scenarios ?? []).map((s) => [s.scenarioId, s])
  );

  const insertTurn = (turn, meta) => {
    if (!hasTable(db, "conversation_turns")) return null;
    const row = {
      turn_id: turn.turn_id,
      session_id: turn.session_id ?? `${seedPrefix}session`,
      user_id: turn.user_id ?? "atu_agent_001",
      platform: turn.platform ?? "mcp",
      client: turn.client ?? "atu-seed",
      question_summary: turn.question_summary ?? null,
      question_source: turn.question_source ?? "reported_tool",
      created_at: turn.created_at
    };
    if (columnExists(db, "conversation_turns", "follow_up_of")) row.follow_up_of = turn.follow_up_of ?? null;
    if (columnExists(db, "conversation_turns", "question_preview") && turn.question_preview !== undefined) {
      row.question_preview = turn.question_preview;
    }
    if (columnExists(db, "conversation_turns", "question_hash") && turn.question_hash !== undefined) {
      row.question_hash = turn.question_hash;
    }
    if (columnExists(db, "conversation_turns", "inquiry_base_access_class") && turn.accessClass !== undefined) {
      row.inquiry_base_access_class = turn.accessClass;
    }
    if (columnExists(db, "conversation_turns", "question_text") && turn.questionText !== undefined) {
      row.question_text = turn.questionText;
    }
    if (columnExists(db, "conversation_turns", "question_text_suppressed") && turn.suppressed !== undefined) {
      row.question_text_suppressed = turn.suppressed;
    }
    if (columnExists(db, "conversation_turns", "question_truncated") && turn.truncated !== undefined) {
      row.question_truncated = turn.truncated;
    }
    insertRow(db, "conversation_turns", row);
    seeded += 1;
    return meta;
  };

  const insertInferred = (inf) => {
    if (!hasTable(db, "inferred_turns")) return;
    insertRow(db, "inferred_turns", {
      inferred_turn_id: inf.inferred_turn_id,
      user_id: inf.user_id ?? "atu_agent_001",
      started_at: inf.started_at,
      ended_at: inf.ended_at,
      call_count: inf.call_count ?? 1,
      business_call_count: inf.business_call_count ?? 1,
      tool_summary: JSON.stringify(inf.tool_summary ?? ["lucy_query"]),
      source_summary: JSON.stringify(inf.source_summary ?? ["dataforai.superstore_orders"]),
      question_summary: inf.question_summary ?? null,
      confidence: inf.confidence ?? "high",
      evidence_json: JSON.stringify(inf.evidence_json ?? {}),
      created_at: inf.created_at,
      updated_at: inf.updated_at ?? inf.created_at
    });
    seeded += 1;
  };

  const insertAccessLog = (log) => {
    if (!hasTable(db, "access_log")) return null;
    const row = {
      ts: log.ts,
      user_id: log.user_id ?? "atu_agent_001",
      tool: log.tool ?? "lucy_query",
      outcome: log.outcome ?? "ok",
      duration_ms: log.duration_ms ?? 12,
      request_id: log.request_id,
      response_row_count: log.response_row_count ?? 1,
      role_ids: JSON.stringify(log.role_ids ?? ["atu_role_001"]),
      eval_mark: log.eval_mark ?? 0
    };
    if (columnExists(db, "access_log", "lucy_turn_id") && log.lucy_turn_id) row.lucy_turn_id = log.lucy_turn_id;
    if (columnExists(db, "access_log", "tool") && log.args_summary !== undefined) row.args_summary = log.args_summary;
    if (columnExists(db, "access_log", "tables") && log.tables !== undefined) row.tables = log.tables;
    if (columnExists(db, "access_log", "access_class") && log.accessClass !== undefined) {
      row.access_class = log.accessClass;
    }
    if (columnExists(db, "access_log", "response_truncated") && log.response_truncated !== undefined) {
      row.response_truncated = log.response_truncated;
    }
    const info = insertRow(db, "access_log", row);
    seeded += 1;
    return info?.lastInsertRowid ?? null;
  };

  const insertSpan = (span) => {
    if (!hasTable(db, "access_trace_span")) return;
    insertRow(db, "access_trace_span", {
      span_id: span.span_id,
      trace_id: span.trace_id,
      access_log_id: span.access_log_id ?? null,
      seq: span.seq ?? 1,
      stage: span.stage ?? "admission",
      started_at_ms: span.started_at_ms ?? now,
      duration_ms: span.duration_ms ?? 1,
      status: span.status ?? "ok",
      derivation_version: "v2p5-2"
    });
    seeded += 1;
  };

  const insertTraceEvent = (ev) => {
    if (!hasTable(db, "trace_events")) return;
    insertRow(db, "trace_events", {
      trace_id: ev.trace_id,
      turn_id: ev.turn_id ?? null,
      span_id: ev.span_id ?? `${ev.trace_id}-span`,
      span_type: ev.span_type ?? "tool_call",
      actor_kind: ev.actor_kind ?? "agent",
      status: ev.status ?? "ok",
      started_at: ev.started_at ?? now,
      request_id: ev.request_id ?? null,
      created_at: ev.created_at ?? now
    });
    seeded += 1;
  };

  const insertMaintenance = (row) => {
    if (!hasTable(db, "audit_maintenance_log")) return;
    insertRow(db, "audit_maintenance_log", {
      ts: row.ts,
      event_type: row.event_type ?? "atu-seed",
      actor: ATU_SEED_ACTOR,
      reason: row.reason ?? "atu-seed",
      algorithm_version: "atu-seed",
      scanned: row.scanned ?? 0,
      matched: row.matched ?? 0,
      updated: row.updated ?? 0,
      before_digest: row.before_digest ?? "",
      after_digest: row.after_digest ?? "",
      request_id: row.request_id ?? null
    });
    seeded += 1;
  };

  db.transaction(() => {
    // ---- SRC 接入类别（交互式 6 / 集成 30 调用 / 探针 5 / 混合 2 / 未分类）----
    for (const s of scenarioGroup(scenarioPlan, "SRC")) {
      const t = rowTime(s.dayOffset);
      if (s.baseId === "SRC-G-01") {
        // 集成身份 1 个会话 30 次调用
        const turnId = `${reqId(s.baseId)}-turn`;
        insertTurn({ turn_id: turnId, created_at: t, question_source: "reported_tool", accessClass: "integration" }, { scenarioId: s.scenarioId });
        for (let i = 0; i < 30; i += 1) {
          insertAccessLog({ ts: t, request_id: `${reqId(s.baseId)}-call-${String(i).padStart(2, "0")}`, lucy_turn_id: turnId, accessClass: "integration" });
        }
      } else if (s.baseId.startsWith("SRC-P")) {
        // 探针 5 次调用（无问询）
        insertAccessLog({ ts: t, request_id: reqId(s.baseId), accessClass: "probe" });
      } else if (s.baseId.startsWith("SRC-MIX")) {
        // 交互式问询 + 探针调用混合
        const turnId = reqId(s.baseId);
        insertTurn({ turn_id: turnId, created_at: t, question_source: "reported_tool", accessClass: "interactive" }, { scenarioId: s.scenarioId });
        insertAccessLog({ ts: t, request_id: `${reqId(s.baseId)}-probe`, lucy_turn_id: turnId, accessClass: "probe" });
      } else if (s.baseId === "SRC-LEGACY-01") {
        // 改造前未分类
        insertTurn({ turn_id: reqId(s.baseId), created_at: t, question_source: "reported_tool", accessClass: null }, { scenarioId: s.scenarioId });
      } else {
        // SRC-I-01…06 交互式（含已上报与未上报）
        const unreported = s.baseId === "SRC-I-05" || s.baseId === "SRC-I-06";
        const turnId = reqId(s.baseId);
        insertTurn(
          {
            turn_id: turnId,
            created_at: t,
            question_source: unreported ? "unreported" : "reported_tool",
            accessClass: "interactive",
            questionText: unreported ? null : `交互式问询 ${s.baseId}`
          },
          { scenarioId: s.scenarioId }
        );
        insertAccessLog({ ts: t, request_id: reqId(s.baseId), lucy_turn_id: turnId, accessClass: "interactive" });
      }
    }

    // ---- FU 追问链（同会话 3 条 / 换行连续空格 / 隐私关闭 / 截断 / 前序过期）----
    const fuChain01 = reqId("FU-CHAIN-01");
    for (const s of scenarioGroup(scenarioPlan, "FU")) {
      const t = rowTime(s.dayOffset);
      const turnId = reqId(s.baseId);
      const base = { turn_id: turnId, created_at: t, question_source: "reported_tool", accessClass: "interactive" };
      if (s.baseId === "FU-CHAIN-01") {
        insertTurn({ ...base, questionText: "第一行\n\n第二行   含连续空格" }, { scenarioId: s.scenarioId });
      } else if (s.baseId === "FU-CHAIN-02") {
        insertTurn({ ...base, follow_up_of: fuChain01, questionText: "追问二（显式 followUp）" }, { scenarioId: s.scenarioId });
      } else if (s.baseId === "FU-CHAIN-03") {
        insertTurn({ ...base, follow_up_of: null, questionText: "独立问询三（不声明追问）" }, { scenarioId: s.scenarioId });
      } else if (s.baseId === "FU-SUPPRESSED") {
        insertTurn({ ...base, suppressed: 1 }, { scenarioId: s.scenarioId });
      } else if (s.baseId === "FU-TRUNCATED") {
        insertTurn({ ...base, truncated: 1, questionText: "被截断的原文前缀……" }, { scenarioId: s.scenarioId });
      } else if (s.baseId === "FU-EXPIRED") {
        // 前序已被清理：follow_up_of 指向不存在的前序（无 FK 约束）
        insertTurn({ ...base, follow_up_of: `${ATU_SEED_PREFIX}FU-EXPIRED-PREV-GONE`, questionText: "前序已过期的追问" }, { scenarioId: s.scenarioId });
      }
    }

    // ---- SH 结果形态（十一形态 A/B + 无查数负控；SC-03）----
    const SHAPE_SEQUENCES = {
      "SH-01": [["failed"], ["ok"]],           // 先失败后成功
      "SH-02": [["failed"], ["failed"]],        // 全部失败
      "SH-03": [["budget_exhausted"]],          // 最后一次预算终止
      "SH-04": [["budget_exhausted"], ["ok"]],  // 预算耗尽后续成功
      "SH-05": [["denied"]],                    // 只有权限拒绝
      "SH-06": [["failed"]],                    // 只有数据库执行失败
      "SH-07": [["ok"]],                        // 成功且截断且交付 delivered
      "SH-08": [["ok"]],                        // 成功且截断但交付 failed
      "SH-09": [["ok"]],                        // 成功且截断且交付 pending
      "SH-10": [["ok"], ["ok"]],                // 同一接收时间两次调用
      "SH-11": [["ok"]]                         // 跨时间范围的问询
    };
    const TRUNCATED_SHAPES = new Set(["SH-07", "SH-08", "SH-09"]);
    for (const s of scenarioGroup(scenarioPlan, "SH")) {
      const t = rowTime(s.dayOffset);
      const turnId = reqId(s.baseId);
      const shapeKey = s.baseId.split("-").slice(0, 2).join("-");
      if (s.baseId.startsWith("SH-NOQUERY")) {
        insertTurn({ turn_id: turnId, created_at: t }, { scenarioId: s.scenarioId });
        // 无查数负控：只有非 query 工具调用
        insertAccessLog({ ts: t, request_id: reqId(s.baseId), lucy_turn_id: turnId, tool: "wiki_search", outcome: "ok" });
        continue;
      }
      const seq = SHAPE_SEQUENCES[shapeKey] ?? [["ok"]];
      const truncated = TRUNCATED_SHAPES.has(shapeKey) ? 1 : 0;
      insertTurn({ turn_id: turnId, created_at: t }, { scenarioId: s.scenarioId });
      const baseMs = new Date(t).getTime();
      seq.forEach(([outcome], i) => {
        // SH-10 同一接收时间:同 ts；其余按序递增。
        const callTs = shapeKey === "SH-10" ? t : new Date(baseMs + i * 1000).toISOString();
        insertAccessLog({
          ts: callTs,
          request_id: `${reqId(s.baseId)}-${i}`,
          lucy_turn_id: turnId,
          outcome,
          response_truncated: truncated
        });
      });
    }

    // ---- STEP 步骤（四类查数 + 交付终态样本 + 改造前行）----
    const STEP_OUTCOME = {
      "STEP-OK": "ok",
      "STEP-DBFAIL": "failed",
      "STEP-DENIED": "denied",
      "STEP-RECOVER": "ok",
      "STEP-PRESEND": "failed",
      "STEP-MIDSEND": "failed",
      "STEP-PENDING": "ok",
      "STEP-DIRECT": "ok",
      "STEP-LEGACY": "ok"
    };
    for (const s of scenarioGroup(scenarioPlan, "STEP")) {
      const t = rowTime(s.dayOffset);
      const turnId = reqId(s.baseId);
      insertTurn({ turn_id: turnId, created_at: t, question_source: "reported_tool", accessClass: "interactive" }, { scenarioId: s.scenarioId });
      const logId = insertAccessLog({
        ts: t,
        request_id: reqId(s.baseId),
        lucy_turn_id: turnId,
        outcome: STEP_OUTCOME[s.baseId] ?? "ok"
      });
      insertSpan({ span_id: reqId(s.baseId), trace_id: reqId(s.baseId), access_log_id: logId, stage: "admission", started_at_ms: now - s.dayOffset * MS_DAY });
      insertTraceEvent({ trace_id: reqId(s.baseId), turn_id: turnId, request_id: reqId(s.baseId), started_at: now - s.dayOffset * MS_DAY });
    }

    // ---- GAP 缺口（六副本：当前写入/历史漏记/补记/未结算/无淘汰/触顶淘汰）----
    const GAP_SPEC = {
      "GAP-CURRENT": { event_type: "projection_write_failed", scanned: 0, matched: 0, updated: 0 },
      "GAP-HISTORICAL": { event_type: "historical_missed", scanned: 30, matched: 5, updated: 0 },
      "GAP-METADATA": { event_type: "metadata_backfill", scanned: 30, matched: 0, updated: 4 },
      "GAP-PENDING": { event_type: "unsettled_window", scanned: 1, matched: 0, updated: 0 },
      "GAP-NOEVICTION": { event_type: "no_eviction", scanned: 30, matched: 0, updated: 0 },
      "GAP-EVICTION": { event_type: "eviction_reached", scanned: 366, matched: 12, updated: 12 }
    };
    for (const s of scenarioGroup(scenarioPlan, "GAP")) {
      const spec = GAP_SPEC[s.baseId] ?? { event_type: s.baseId, scanned: 0, matched: 0, updated: 0 };
      insertMaintenance({
        ts: rowTime(s.dayOffset),
        event_type: spec.event_type,
        reason: s.baseId,
        scanned: spec.scanned,
        matched: spec.matched,
        updated: spec.updated
      });
    }

    // ---- EXP 导出（N / N+1 / 大文件有续页 / 大文件无续页 / 同时刻 / 迟到 / 改筛选）----
    const EXP_CALLS = {
      "EXP-N": 1,
      "EXP-N1": 2,           // N+1
      "EXP-LARGE-MORE": 3,   // 超阈值且有续页
      "EXP-LARGE-END": 2,    // 超阈值无续页
      "EXP-SAME-TIME": 2,    // 同接收时刻
      "EXP-LATE": 1,         // 迟到行
      "EXP-FILTER-CHANGE": 1
    };
    for (const s of scenarioGroup(scenarioPlan, "EXP")) {
      const t = rowTime(s.dayOffset);
      const turnId = reqId(s.baseId);
      insertTurn({ turn_id: turnId, created_at: t, question_source: "reported_tool", accessClass: "interactive" }, { scenarioId: s.scenarioId });
      const n = EXP_CALLS[s.baseId] ?? 1;
      const baseMs = new Date(t).getTime();
      for (let i = 0; i < n; i += 1) {
        const callTs = s.baseId === "EXP-SAME-TIME" ? t : new Date(baseMs + i * 1000).toISOString();
        insertAccessLog({ ts: callTs, request_id: `${reqId(s.baseId)}-${i}`, lucy_turn_id: turnId });
      }
    }

    // ---- DEEPLINK 深链接（关联键 / 数字ID / eventId / 冲突tab / 已删除）----
    const DEEPLINK_SPEC = {
      "DEEPLINK-KEY": { prefix: "lucy_", deleted: false },
      "DEEPLINK-NO": { prefix: "lucy_rec_", deleted: false },
      "DEEPLINK-EVENT": { prefix: "lucy_", deleted: false },
      "DEEPLINK-CONFLICT": { prefix: "lucy_", deleted: false },
      "DEEPLINK-MISSING": { prefix: "lucy_", deleted: true }
    };
    for (const s of scenarioGroup(scenarioPlan, "DEEPLINK")) {
      const t = rowTime(s.dayOffset);
      const spec = DEEPLINK_SPEC[s.baseId] ?? { prefix: "lucy_", deleted: false };
      const turnId = reqId(s.baseId);
      // DEEPLINK-MISSING 指向已删除记录:不写 turn,只写调用事件,由 oracle 核对「记录已过期或不存在」。
      if (!spec.deleted) {
        insertTurn({ turn_id: turnId, created_at: t, question_source: "reported_tool", accessClass: "integration" }, { scenarioId: s.scenarioId });
      }
      insertAccessLog({ ts: t, request_id: reqId(s.baseId), lucy_turn_id: spec.deleted ? null : turnId, tool: "lucy_query" });
    }

    // ---- EMPTY / ZERO-MATCH（空态）----
    // 空态不造行；由 oracle 核对查询落在「无记录时间窗」。

    // ---- 真实入口组（READ/TOKEN/FAULT/MISC/PERF）----
    // 只写场景计划 + 入口探针；入口不可达记 BLOCKED，不伪造。
    for (const groupName of ["READ", "TOKEN", "MISC", "PERF"]) {
      for (const s of scenarioGroup(scenarioPlan, groupName)) {
        if (probe?.reachable === true) {
          live += 0; // 真实入口执行由 atu-suite-runner 负责；此处仅登记。
        } else if (!blocked.includes(s.scenarioId)) {
          blocked.push(s.scenarioId);
        }
      }
    }
  })();

  return { seeded, live, blocked };
}

function scenarioGroup(scenarioPlan, group) {
  return scenarioPlan.groups.find((g) => g.group === group)?.scenarios ?? [];
}

/** 幂等清理：仅删本模块造数行（atu-atu- 前缀 / actor）。 */
export function cleanupSeededRows(db) {
  const prefix = ATU_SEED_PREFIX;
  const like = `${prefix}%`;
  const tables = [
    ["access_log_sources", "access_log_id IN (SELECT id FROM access_log WHERE request_id LIKE ?)"],
    ["access_trace_span", "trace_id LIKE ?"],
    ["access_log_attribution_mutations", "access_log_id IN (SELECT id FROM access_log WHERE request_id LIKE ?)"],
    ["query_artifact_access_log", "access_log_id IN (SELECT id FROM access_log WHERE request_id LIKE ?)"],
    ["inferred_turn_access_logs", "inferred_turn_id LIKE ?"],
    ["association_revisions", "original_turn_id LIKE ?"],
    ["permission_snapshots", "hash LIKE ?"],
    ["security_operation_projection", "operation_id LIKE ?"],
    ["inquiry_registration_requests", "session_key LIKE ?"],
    ["audit_maintenance_log", "actor = ?"],
    ["evidence_events", "trace_id LIKE ?"],
    ["trace_events", "trace_id LIKE ?"],
    ["conversation_turns", "turn_id LIKE ?"],
    ["inferred_turns", "inferred_turn_id LIKE ?"],
    ["inquiry_correlation_serial", "correlation_key LIKE ?"],
    ["access_log", "request_id LIKE ?"]
  ];
  let removed = 0;
  db.transaction(() => {
    for (const [table, where] of tables) {
      if (!hasTable(db, table)) continue;
      const arg = table === "audit_maintenance_log" ? ATU_SEED_ACTOR : like;
      try {
        removed += db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(arg).changes || 0;
      } catch {
        /* 列不存在时跳过，不阻断清理 */
      }
    }
  })();
  return removed;
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) { flags[key] = next; i += 1; }
    else flags[key] = true;
  }
  return flags;
}

async function readJsonFile(file) {
  const raw = await readFile(file, "utf8");
  return { raw, json: JSON.parse(raw), sha256: sha256(raw) };
}

async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export async function runSeedCli(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  const flags = parseFlags(rest);
  if (!command || !["seed", "cleanup"].includes(command)) {
    console.error("Usage: atu-seed.mjs <seed|cleanup> --manifest <path> [--expected <path>] --out <dir>");
    return 2;
  }
  if (!flags.manifest || !flags.out) {
    console.error("Both --manifest and --out are required");
    return 2;
  }
  const auditDb = process.env.AUDIT_DB || process.env.LUCY_AUDIT_DB || "";
  if (!auditDb) {
    console.error("AUDIT_DB (or LUCY_AUDIT_DB) must point at an isolated audit.sqlite");
    return 2;
  }
    const { default: Database } = await import("better-sqlite3");
  const db = new Database(auditDb, { fileMustExist: true });
  try {
    if (command === "cleanup") {
      const removed = cleanupSeededRows(db);
      await writeJson(path.join(flags.out, "cleanup-receipt.json"), {
        schema_version: 1,
        slot: "ATU-v043",
        removed,
        cleanedAt: new Date().toISOString(),
        status: "CLEANED"
      });
      return 0;
    }

    const manifest = await readJsonFile(flags.manifest);
    const expected = flags.expected ? await readJsonFile(flags.expected) : null;
    const scenarioPlan = buildScenarioPlan({
      seedPrefix: manifest.json.scenarioPlan?.seedPrefix || ATU_SEED_PREFIX,
      runId: manifest.json.runId || "atu-run"
    });
    const removedBefore = cleanupSeededRows(db);
    const probe = flags["skip-network-probes"] === true ? null : await probeLiveStack(manifest.json.environment);
    const result = seedDatabase(db, { scenarioPlan, expected: expected?.json, probe });
    const planPath = path.join(flags.out, "scenario-plan.json");
    await writeJson(planPath, scenarioPlan);
    if (probe) await writeJson(path.join(flags.out, "live-probe.json"), probe);
    await writeJson(path.join(flags.out, "seed-receipt.json"), {
      schema_version: 1,
      slot: "ATU-v043",
      runId: scenarioPlan.runId,
      seedPrefix: scenarioPlan.seedPrefix,
      scenarioPlanPath: planPath,
      scenarioPlanSha256: sha256(JSON.stringify(scenarioPlan)),
      removedBefore,
      seeded: result.seeded,
      live: result.live,
      blocked: result.blocked,
      probeReachable: probe?.reachable ?? false,
      seededAt: new Date().toISOString()
    });
    return 0;
  } finally {
    db.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const code = await runSeedCli(process.argv.slice(2));
  process.exit(code);
}
