/**
 * REQ-0219 IOR-03（路径矩阵 F）与 IOR-05（不留数哨兵）。
 */
import { spawnSync } from "node:child_process";
import { collectHiveLogs } from "./ior-hive-log-tail.mjs";
import { createMockUpstream } from "./ior-mock-upstream.mjs";
import {
  blocked, blockedCase, caseResult, cond, containerEnv, fail, info, mysqlExec, pass, safeJson, scanContainerLogs, scanEpSurfaces, scanSqliteSentinel,
  sha256Hex, sleep, sqlLit, sqliteRows, waitAuditRows
} from "./ior-lib.mjs";

// ── IOR-03 ───────────────────────────────────────────────────────────────────

const HOOKS = {
  certified_route: "IOR_F_CERTIFIED_ROUTE",
  report_template: "IOR_F_REPORT_TEMPLATE",
  hive_dispatch: "IOR_F_HIVE_DISPATCH",
  hive_gate_reject: "IOR_F_HIVE_GATE_REJECT",
  hive_explain: "IOR_F_HIVE_EXPLAIN",
  certified_route_hive: "IOR_F_CERTIFIED_HIVE",
  hive_disconnect_after_execute: "IOR_F_HIVE_DISCONNECT",
  hive_use_failure: "IOR_F_HIVE_USE_FAIL",
  network_timeout_after_send: "IOR_F_NET_TIMEOUT_AFTER_SEND",
  buffer_overflow: "IOR_F_BUFFER_OVERFLOW",
  session_recover_resend: "IOR_F_SESSION_RECOVER",
  pre_send_failure: "IOR_F_PRE_SEND_FAILURE",
  source_ambiguity: "IOR_F_SOURCE_AMBIGUITY"
};

/** §2.2 默认期望；hook JSON 的 expect 可覆盖。dbl：mysql|hive|none。 */
const HOOK_DEFAULTS = {
  certified_route: { dbl: "mysql" },
  report_template: { dbl: "mysql" },
  hive_dispatch: { dbl: "hive", expect: { sql_sent: ["yes"], sql_exec: ["ok"] } },
  hive_gate_reject: { dbl: "hive", expect: { sql_sent: ["no"], sql_exec: ["not_executed"] } },
  hive_explain: { dbl: "hive" },
  certified_route_hive: { dbl: "hive", expect: { sql_sent: ["yes"], sql_exec: ["ok"] } },
  hive_disconnect_after_execute: { dbl: "hive", expect: { sql_sent: ["unknown", "yes"], sql_exec: ["unknown", "failed"] } },
  hive_use_failure: { dbl: "hive", expect: { sql_sent: ["no"], sql_exec: ["not_executed"] } },
  network_timeout_after_send: { dbl: "hive", expect: { sql_sent: ["unknown"], sql_exec: ["unknown"] } },
  buffer_overflow: { dbl: "mysql", expect: { sql_sent: ["unknown"], sql_exec: ["unknown"], attemptResult: ["sent"] } },
  session_recover_resend: { dbl: "mysql" },
  pre_send_failure: { dbl: "none", expect: { sql_sent: ["no"], sql_exec: ["not_executed"], attemptResult: ["failed_before_send", "not_sent"] } },
  source_ambiguity: { dbl: "none", expect: { sql_sent: ["no"], sql_exec: ["not_executed"] } }
};

const ordersMarkerArgs = (cfg, marker) => ({
  connectionId: cfg.connectionId,
  measures: [`${cfg.ordersSource}.order_count`],
  dimensions: [{ field: `${cfg.ordersSource}.region` }],
  filters: [{ field: `${cfg.ordersSource}.region`, op: "equals", value: marker }],
  limit: 5
});

function runShell(cmd) {
  return spawnSync("sh", ["-c", cmd], { encoding: "utf8", timeout: 120_000 });
}

/** 数据库侧事实：present(true/false) 或 null（无法取得）。 */
async function dbFact(ctx, kind, marker, since) {
  if (kind === "none") return { available: true, present: false, source: "none_expected" };
  if (kind === "mysql") {
    const dbl = await ctx.dbl();
    if (!dbl.available) return { available: false, reason: dbl.reason };
    const stmts = dbl.collect(since.mysql, marker);
    return { available: true, present: stmts.length > 0, statements: stmts.map((s) => ({ bytes: s.bytes, sha256: s.sha256 })), source: "mysql_general_log" };
  }
  const cfg = ctx.cfg;
  try {
    const out = collectHiveLogs({ container: cfg.env.IOR_HIVE_CONTAINER || "lucy-uat-hive-hs2", since: since.hive, grep: marker });
    const n = (out.statements ?? []).length || (out.lines ?? []).length;
    return { available: true, present: n > 0, statements: (out.statements ?? []).map((s) => ({ sha256: sha256Hex(s.sql) })), source: "hs2_log" };
  } catch (e) {
    return { available: false, reason: `hive_log_unavailable:${String(e.message ?? e).slice(0, 80)}` };
  }
}

/** 通用校验：存值取值范围＋数据库一致性＋尝试记录＋sql_text 与客户端副本。 */
function verifyPath(def, row, call, db) {
  const checks = [];
  const name = (s) => `${def.id}:${s}`;
  if (!row) return [fail(name("audit_row_present"), "no_access_log_row", {})];
  const attempts = safeJson(row.attempts) ?? [];
  const a0 = attempts[0] ?? null;
  const exp = def.expect ?? {};
  if (exp.sql_sent) checks.push(cond(name("sql_sent_in_allowed"), exp.sql_sent.includes(row.sql_sent), "sql_sent_value_not_allowed_by_matrix", { stored: row.sql_sent, allowed: exp.sql_sent }));
  if (exp.sql_exec) checks.push(cond(name("sql_exec_in_allowed"), exp.sql_exec.includes(row.sql_exec), "sql_exec_value_not_allowed_by_matrix", { stored: row.sql_exec, allowed: exp.sql_exec }));
  if (exp.attemptResult) checks.push(cond(name("attempt_result_in_allowed"), exp.attemptResult.includes(a0?.result), "attempt_result_not_allowed", { got: a0?.result, allowed: exp.attemptResult }));
  if (exp.attemptsMin) checks.push(cond(name("attempts_at_least"), attempts.length >= exp.attemptsMin, "attempts_fewer_than_expected", { got: attempts.length, want: exp.attemptsMin }));
  if (def.expectText) checks.push(cond(name("response_text_contains"), String(call?.payload?.text ?? "").includes(def.expectText), "response_text_missing_expected_reason", { want: def.expectText, got: String(call?.payload?.text ?? "").slice(0, 160) }));
  if (exp.attemptTarget) checks.push(cond(name("attempt_target"), a0?.target === exp.attemptTarget, "attempt_target_wrong", { got: a0?.target, want: exp.attemptTarget }));
  if (exp.noSqlText) checks.push(cond(name("sql_text_absent_with_reason"), (row.sql_text ?? null) === null && Boolean(row.sql_missing_reason) && (!exp.missingReason || exp.missingReason.includes(row.sql_missing_reason)), "sql_text_or_missing_reason_wrong", { sql_text_len: row.sql_text?.length ?? null, reason: row.sql_missing_reason, allowedReasons: exp.missingReason }));
  if (exp.sqlTextFromClient) {
    const clientSql = call?.payload?.structured?.sql ?? call?.payload?.parsed?.sql;
    checks.push(cond(name("sql_text_equals_client_received_ktx_sql"), Boolean(clientSql) && row.sql_text === clientSql, "sql_text_not_ktx_structuredContent_sql", { stored: row.sql_text ? sha256Hex(row.sql_text) : null, clientReceived: clientSql ? sha256Hex(clientSql) : null, sql_missing_reason: row.sql_missing_reason }));
  }
  // 数据库一致性：存 yes → 库必有；存 no → 库必无；存 unknown → 不断言
  if (!db.available) checks.push(blocked(name("dbl_consistency"), db.reason ?? "dbl_unavailable", { stored: row.sql_sent }));
  else if (row.sql_sent === "yes") checks.push(cond(name("dbl_consistency"), db.present === true, "stored_yes_but_db_has_no_statement", { dbPresent: db.present }));
  else if (row.sql_sent === "no") checks.push(cond(name("dbl_consistency"), db.present === false, "stored_no_but_db_has_statement", { dbPresent: db.present }));
  else if (row.sql_sent === "not_applicable") checks.push(pass(name("dbl_consistency"), { note: "not_applicable" }));
  else checks.push(pass(name("dbl_consistency"), { note: "unknown：不对数据库事实作断言", dbPresent: db.present }));
  if (db.available && db.statements?.[0] && row.sql_text && db.source === "mysql_general_log" && exp.sqlTextFromClient) {
    checks.push(info(name("sql_text_sha_vs_dbl"), { stored: sha256Hex(row.sql_text), dbl: db.statements.map((s) => s.sha256) }));
  }
  return checks;
}

async function runPath(ctx, def) {
  const client = ctx.client(`p3-${def.id}`);
  await client.init();
  const marker = `UATIOR3${def.id.replaceAll("_", "").toUpperCase()}${ctx.tag()}`;
  const since = { mysql: (await ctx.dbl()).available ? (await ctx.dbl()).mark() : null, hive: new Date(Date.now() - 2000).toISOString() };
  if (def.warm) await client.call(def.warm.tool, def.warm.arguments, { id: ctx.rid(`p3-${def.id}-warm`) });
  if (def.pre) runShell(def.pre);
  let call, rid;
  try {
    ({ call, rid } = await def.invoke({ client, marker, ctx }));
  } finally {
    if (def.post) runShell(def.post);
  }
  const [row] = await waitAuditRows(ctx.cfg.container, [rid]);
  await sleep(300);
  const db = await dbFact(ctx, def.dbl ?? "mysql", marker, since);
  const checks = verifyPath(def, row, call, db);
  return {
    checks,
    tableRow: [def.id, def.desc, db.available ? (db.present ? "有语句" : "无语句") : `不可得(${db.reason})`, `${call?.payload?.isError ? "isError" : "ok"}｜attempt=${safeJson(row?.attempts)?.[0]?.result ?? "—"}`, `sent=${row?.sql_sent ?? "—"} exec=${row?.sql_exec ?? "—"} text=${row?.sql_text ? "有" : `空(${row?.sql_missing_reason ?? "—"})`}`]
  };
}

function hookDef(ctx, key) {
  const raw = ctx.cfg.env[HOOKS[key]];
  const unavailable = ctx.cfg.env[`${HOOKS[key]}_UNAVAILABLE`];
  if (!raw && unavailable) return { blocked: `fixture_F_${key}_unavailable_on_stack`, hint: unavailable };
  if (!raw) return { blocked: `fixture_F_${key}_unconfigured`, hint: `设置 ${HOOKS[key]}='{"tool":"…","arguments":{…含 {{marker}}},"marker":…}'` };
  const spec = safeJson(raw);
  if (!spec?.tool || !spec?.arguments) return { blocked: `fixture_F_${key}_hook_json_invalid` };
  const d = HOOK_DEFAULTS[key] ?? {};
  return {
    id: key, desc: `hook ${HOOKS[key]}`, dbl: spec.dbl ?? d.dbl, expect: { ...(d.expect ?? {}), ...(spec.expect ?? {}) }, pre: spec.preCmd, post: spec.postCmd, warm: spec.warm, expectText: spec.expectText, note: spec.note,
    async invoke({ client, marker }) {
      const rid = ctx.rid(`p3-${key}`);
      const args = JSON.parse(JSON.stringify(spec.arguments).replaceAll("{{marker}}", marker));
      return { call: await client.call(spec.tool, args, { id: rid }), rid };
    }
  };
}

function builtinPaths(ctx) {
  const { cfg } = ctx;
  const list = [
    {
      id: "ktx_query_success", desc: "lucy_query 成功（KTX 直连）", dbl: "mysql",
      expect: { sql_sent: ["yes", "unknown"], sql_exec: ["ok", "unknown"], attemptResult: ["sent"], attemptTarget: "KTX", sqlTextFromClient: true },
      async invoke({ client, marker }) { const rid = ctx.rid("p3-ktx-ok"); return { call: await client.call("lucy_query", ordersMarkerArgs(cfg, marker), { id: rid }), rid }; }
    },
    {
      id: "explain", desc: "lucy_explain_query（不发库）", dbl: "mysql",
      expect: { sql_sent: ["no"], sql_exec: ["not_executed"], noSqlText: true },
      async invoke({ client, marker }) { const rid = ctx.rid("p3-explain"); return { call: await client.call("lucy_explain_query", ordersMarkerArgs(cfg, marker), { id: rid }), rid }; }
    },
    {
      id: "rejected_invalid_args", desc: "被拒：参数校验失败", dbl: "mysql",
      expect: { sql_sent: ["no"], sql_exec: ["not_executed"], noSqlText: true },
      async invoke({ client, marker }) {
        const rid = ctx.rid("p3-invalid");
        return { call: await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [], filters: [{ field: `${cfg.ordersSource}.region`, op: "equals", value: marker }] }, { id: rid }), rid };
      }
    },
    {
      id: "rejected_acl", desc: "被拒：ACL（未授权来源）", dbl: "mysql",
      expect: { sql_sent: ["no"], sql_exec: ["not_executed"], noSqlText: true },
      async invoke({ client, marker }) {
        const rid = ctx.rid("p3-acl");
        return { call: await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [`ior_forbidden_source_${marker}.cnt`], limit: 5 }, { id: rid }), rid };
      }
    }
  ];
  if (cfg.allowRename) {
    const table = "superstore_wide_30d";
    list.push({
      id: "ktx_query_db_failure", desc: "lucy_query 数据库执行失败（物理表临时改名）", dbl: "mysql",
      expect: { sql_sent: ["yes", "unknown"], sql_exec: ["failed", "unknown"], noSqlText: true, missingReason: ["upstream_no_sql"] },
      async invoke({ client, marker }) {
        const rid = ctx.rid("p3-dbfail");
        mysqlExec(cfg, `RENAME TABLE ${table} TO ${table}__ior_off;`);
        try {
          const args = { connectionId: cfg.connectionId, measures: [`${cfg.wideSource}.row_count`], dimensions: [{ field: `${cfg.wideSource}.dim_01` }], filters: [{ field: `${cfg.wideSource}.dim_01`, op: "equals", value: marker }], limit: 5 };
          return { call: await client.call("lucy_query", args, { id: rid }), rid };
        } finally {
          mysqlExec(cfg, `RENAME TABLE ${table}__ior_off TO ${table};`);
        }
      }
    });
  }
  return list;
}

/** 预算耗尽：新会话连发查询直到 question_budget_exhausted（上限 70 次）。 */
async function budgetPath(ctx) {
  const { cfg } = ctx;
  const client = ctx.client("p3-budget");
  await client.init();
  const since = { mysql: (await ctx.dbl()).available ? (await ctx.dbl()).mark() : null, hive: new Date(Date.now() - 2000).toISOString() };
  let last = null;
  for (let i = 0; i < 70; i += 1) {
    const marker = `UATIOR3BUDGET${ctx.tag()}`;
    const rid = ctx.rid(`p3-budget-${i}`);
    const call = await client.call("lucy_query", ordersMarkerArgs(cfg, marker), { id: rid });
    last = { call, rid, marker };
    if (call.payload.text.includes("question_budget_exhausted")) break;
  }
  if (!last?.call.payload.text.includes("question_budget_exhausted")) return { blocked: "budget_not_exhausted_within_70_calls" };
  const token = last.call.payload.parsed?.continueToken ?? last.call.payload.parsed?.next_step?.continueToken;
  if (token) await client.call("lucy_continue_question", { continueToken: token, mode: "new_question" }, { id: ctx.rid("p3-budget-reopen") });
  const [row] = await waitAuditRows(cfg.container, [last.rid]);
  const db = await dbFact(ctx, "mysql", last.marker, since);
  const def = { id: "rejected_budget_exhausted", expect: { sql_sent: ["no"], sql_exec: ["not_executed"], noSqlText: true } };
  return { checks: verifyPath(def, row, last.call, db), tableRow: [def.id, "被拒：问询预算耗尽", db.available ? (db.present ? "有语句" : "无语句") : `不可得(${db.reason})`, "isError", `sent=${row?.sql_sent ?? "—"} exec=${row?.sql_exec ?? "—"}`] };
}

export async function ior03(ctx) {
  const { cfg } = ctx;
  const probe = ctx.client("p3-probe");
  if ((await probe.init()).status !== 200) return blockedCase("IOR-03", "mcp_initialize_failed");
  const checks = [];
  const rows = [];
  const defs = [...builtinPaths(ctx)];
  if (!cfg.allowRename) checks.push(blocked("ktx_query_db_failure:fixture", "fixture_F_table_rename_not_authorized", { hint: "IOR_ALLOW_TABLE_RENAME=1（临时 RENAME TABLE 宽表夹具，结束即还原）" }));
  for (const key of Object.keys(HOOKS)) {
    const d = hookDef(ctx, key);
    if (d.blocked) checks.push(blocked(`${key}:fixture`, d.blocked, { hint: d.hint }));
    else defs.push(d);
  }
  for (const def of defs) {
    try {
      const r = await runPath(ctx, def);
      checks.push(...r.checks);
      rows.push(r.tableRow);
    } catch (e) {
      checks.push(fail(`${def.id}:execution`, "path_execution_error", { error: String(e?.message ?? e).slice(0, 300) }));
    }
  }
  try {
    const b = await budgetPath(ctx);
    if (b.blocked) checks.push(blocked("rejected_budget_exhausted:fixture", b.blocked, {}));
    else { checks.push(...b.checks); rows.push(b.tableRow); }
  } catch (e) {
    checks.push(fail("rejected_budget_exhausted:execution", "path_execution_error", { error: String(e?.message ?? e).slice(0, 300) }));
  }
  checks.push(info("path_hooks_summary", { hookEnv: Object.values(HOOKS), configured: Object.keys(HOOKS).filter((k) => cfg.env[HOOKS[k]]) }));
  return caseResult("IOR-03", checks, { table: { head: ["路径", "说明", "DBL 数据库事实", "Lucy 可观察事实", "应存字段"], rows } });
}

// ── IOR-05 ───────────────────────────────────────────────────────────────────

/** ④ 允许出现 S1 的「输入类」列；其余任何位置命中即 FAIL。 */
export const INPUT_CLASS_COLUMNS = new Set([
  "access_log.args_exec", "access_log.attempts", "access_log.sql_text", "access_log.generated_sql", "access_log.args_summary",
  "access_log.query_preview", "access_log.query_hash",
  "conversation_turns.question_text", "conversation_turns.question_preview", "conversation_turns.intent_summary",
  "inferred_turns.question_preview", "inferred_turns.question_text",
  "trace_events.metadata_json", "evidence_events.metadata_json"
]);

export function classifyHits(hits, mode) {
  const key = (h) => `${h.table}.${h.column}`;
  return mode === "absent" ? { allowed: [], violations: hits } : { allowed: hits.filter((h) => INPUT_CLASS_COLUMNS.has(key(h))), violations: hits.filter((h) => !INPUT_CLASS_COLUMNS.has(key(h))) };
}

async function scanAll(ctx, { sentinels, mode, sinceIso, rids }) {
  const { cfg } = ctx;
  const out = { sqlite: [], logs: [], ep: [], logRedaction: containerEnv(cfg.container, "LUCY_UAT_LOG_REDACT_PREFIXES") };
  for (const s of sentinels) {
    for (const db of ["audit", "security"]) out.sqlite.push(...scanSqliteSentinel(cfg.container, db, s).map((h) => ({ ...h, sentinel: s })));
    out.logs.push({ sentinel: s, ...scanContainerLogs(cfg.container, s, sinceIso) });
  }
  const traceIds = rids.length ? sqliteRows(cfg.container, "audit", `SELECT DISTINCT trace_id FROM access_log WHERE request_id IN (${rids.map(() => "?").join(",")}) AND trace_id IS NOT NULL`, rids).map((r) => r.trace_id) : [];
  const cookie = await ctx.adminCookie();
  if (cookie) out.ep = await scanEpSurfaces({ webui: cfg.webui, cookie, sentinels, fromIso: sinceIso, untilIso: new Date(Date.now() + 60_000).toISOString(), traceIds });
  else out.ep = null;
  const sqliteClass = classifyHits(out.sqlite, mode);
  const epHits = (out.ep ?? []).flatMap((e) => e.hits.map((h) => ({ surface: e.surface, ...h })));
  const epUnreachable = (out.ep ?? []).filter((e) => e.status !== "ok").map((e) => `${e.surface}:${e.status}`);
  return { out, sqliteClass, epHits, epUnreachable, logHits: out.logs.filter((l) => l.count > 0) };
}

function scanChecks(label, scan, mode) {
  const checks = [];
  checks.push(cond(`${label}:sqlite_${mode}`, scan.sqliteClass.violations.length === 0, "sentinel_in_disallowed_sqlite_column", { violations: scan.sqliteClass.violations.slice(0, 12), allowedInputHits: scan.sqliteClass.allowed.length }));
  checks.push(cond(`${label}:container_logs`, scan.logHits.length === 0, "sentinel_in_container_logs", { hits: scan.logHits }));
  // 透明度：隔离栈开启 KTX 日志哨兵掩码（LUCY_UAT_LOG_REDACT_PREFIXES）时，日志面 PASS 是缓解后的结果，须在证据里可见。
  if (scan.out.logRedaction) checks.push(info(`${label}:container_log_redaction_profile`, { LUCY_UAT_LOG_REDACT_PREFIXES: scan.out.logRedaction, note: "KTX 子进程 stdout 经 sed 过滤；产品原生日志仍可能含取值" }));
  if (scan.out.ep === null) checks.push(blocked(`${label}:ep_surfaces`, "admin_credentials_absent", { hint: "LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD" }));
  else {
    // ④（input_only）：EP 面是整文件文本，无法按字段区分输入类，仅列出；字段级判定以 sqlite 列白名单为准。
    checks.push(mode === "absent"
      ? cond(`${label}:ep_surfaces_no_sentinel`, scan.epHits.length === 0, "sentinel_in_ep_surface", { hits: scan.epHits.slice(0, 12) })
      : info(`${label}:ep_surfaces_hits_listed`, { hits: scan.epHits.slice(0, 20) }));
    if (scan.epUnreachable.length) checks.push(blocked(`${label}:ep_surfaces_reachable`, "ep_surface_fetch_failed", { surfaces: scan.epUnreachable }));
  }
  return checks;
}

const DE_FN = "ior_de_fn";

export async function ior05(ctx) {
  const { cfg } = ctx;
  const client = ctx.client("p5");
  if ((await client.init()).status !== 200) return blockedCase("IOR-05", "mcp_initialize_failed");
  const src = await client.call("lucy_read_source", { connectionId: cfg.connectionId, sourceName: cfg.wideSource }, { id: ctx.rid("p5-src") });
  if (src.payload.isError) return blockedCase("IOR-05", "fixture_S1_wide_source_not_mounted", { source: cfg.wideSource });
  const tag = ctx.tag();
  const S1 = `UAT_IOR_CELL_${tag}`;
  const sinceIso = new Date(Date.now() - 1500).toISOString();
  const checks = [];
  const rids = [];
  const wide = (f) => `${cfg.wideSource}.${f}`;
  try {
    mysqlExec(cfg, `UPDATE ${cfg.wideSource} SET dim_02=${sqlLit(S1)}, \`sql\`=${sqlLit(S1)}, dim_03=NULL WHERE row_id=1;`);
  } catch (e) {
    return blockedCase("IOR-05", "fixture_S1_cell_unwritable", { error: String(e.message ?? e).slice(0, 200) });
  }
  let deReady = false;
  try {
    mysqlExec(cfg, `DROP FUNCTION IF EXISTS ${DE_FN};\nDELIMITER //\nCREATE FUNCTION ${DE_FN}(x VARCHAR(255)) RETURNS INT DETERMINISTIC\nBEGIN\n  DECLARE msg VARCHAR(300);\n  SET msg = CONCAT('ior driver error cell=', IFNULL(x,'null'));\n  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = msg;\n  RETURN 1;\nEND//\nDELIMITER ;`);
    deReady = true;
  } catch { /* DE 记 BLOCKED */ }
  const mock = { started: null };
  try {
    // ① S1 经成功查询返回
    const r1 = ctx.rid("p5-1"); rids.push(r1);
    const c1 = await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [`${wide("row_count")}`], dimensions: [{ field: wide("dim_02") }], limit: 5 }, { id: r1 });
    checks.push(cond("①_S1_returned_to_agent", !c1.payload.isError && c1.payload.text.includes(S1), "fixture_S1_not_returned_by_query", { status: c1.status }));
    // ⑤ 名为 sql 的结果列，值为 S1
    const r5 = ctx.rid("p5-5"); rids.push(r5);
    const c5 = await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [wide("row_count")], dimensions: [{ field: wide("sql") }], limit: 5 }, { id: r5 });
    checks.push(cond("⑤_sql_column_S1_returned", !c5.payload.isError && c5.payload.text.includes(S1) && (c5.payload.parsed?.headers ?? []).includes("sql"), "fixture_S1c_not_returned", { headers: c5.payload.parsed?.headers }));
    const [row5] = await waitAuditRows(cfg.container, [r5], { columns: "request_id,sql_text,generated_sql" });
    checks.push(cond("⑤_sql_text_not_from_data_column", !JSON.stringify(row5 ?? {}).includes(S1), "sql_text_taken_from_data_column", { sql_text_len: row5?.sql_text?.length ?? null }));
    // ③ 驱动错误文本含 S1（S1 来自库内单元格，不来自输入）
    if (!deReady) checks.push(blocked("③_driver_error_contains_S1", "fixture_DE_function_not_creatable", {}));
    else {
      const r3 = ctx.rid("p5-3"); rids.push(r3);
      const c3 = await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [{ expr: `MAX(${DE_FN}(${wide("dim_02")}))`, name: "de" }], limit: 5 }, { id: r3 });
      checks.push(c3.payload.isError && c3.payload.text.includes(S1)
        ? pass("③_driver_error_contains_S1", { note: "Agent 收到的数据库错误文本含 S1" })
        : blocked("③_driver_error_contains_S1", "fixture_DE_driver_error_without_S1", { isError: c3.payload.isError, text: c3.payload.text.slice(0, 160) }));
    }
    // ②⑥ 模拟上游：隔离栈经故障点 `upstreamRoute` 把下一次 tools/call 指到本机 mock（IOR_S2_ROUTED=1；scripts/uat/ior-s2-route.mjs）
    const s2 = [];
    const faults = cfg.s2Routed ? await ctx.faults() : null;
    if (!cfg.s2Routed) {
      checks.push(blocked("②_S2_upstream_error_body", "s2_upstream_not_routed", { hint: `IOR_S2_ROUTED=1（隔离栈需 LUCY_AUDIT_TEST_FAULTS=1；见 scripts/uat/ior-s2-route.mjs），mock 监听 host:${cfg.mockPort}` }));
      checks.push(blocked("⑥_S2_next_step_and_verifiability", "s2_upstream_not_routed", {}));
    } else if (!faults.available) {
      checks.push(blocked("②_S2_upstream_error_body", "s2_route_control_unavailable", { reason: faults.reason }));
      checks.push(blocked("⑥_S2_next_step_and_verifiability", "s2_route_control_unavailable", { reason: faults.reason }));
    } else {
      const suffix = tag;
      for (const [label, mode] of [["②_S2_upstream_error_body", "error-body"], ["⑥_S2_next_step_and_verifiability", "next-step"]]) {
        const m = createMockUpstream({ mode, suffix });
        await new Promise((res, rej) => { m.server.once("error", rej); m.server.listen(cfg.mockPort, "0.0.0.0", res); });
        mock.started = m;
        try {
          await faults.clear();
          await faults.put({ upstreamRoute: { host: cfg.s2RouteHost, port: cfg.mockPort, calls: 1 } });
          const rid = ctx.rid(`p5-${mode}`); rids.push(rid);
          const c = await client.call("lucy_query", ordersMarkerArgs(cfg, "UAT_NO_MATCH"), { id: rid });
          const routedEvents = ((await faults.get())?.events ?? []).filter((e) => e.kind === "upstream_route");
          checks.push(cond(`${label}:route_consumed`, routedEvents.length > 0, "upstream_route_not_consumed", { events: routedEvents.length }));
          checks.push(cond(`${label}:mock_was_hit`, m.requests.length > 0, "upstream_not_routed_to_mock", { mockRequests: m.requests.length, clientStatus: c.status }));
          s2.push(m.sentinel);
        } finally {
          await faults.clear().catch(() => {});
          await new Promise((res) => m.server.close(res));
        }
      }
    }
    await sleep(2500);
    const sentinels = [S1, ...new Set(s2)];
    const scanA = await scanAll(ctx, { sentinels, mode: "absent", sinceIso, rids });
    checks.push(...scanChecks("①②③⑤⑥", scanA, "absent"));
    // ④ 第二次问询：S1 放进原话、过滤取值、SQL，并作列别名
    const r4b = ctx.rid("p5-4-begin");
    const begin = await client.call("lucy_begin_question", { question: `查询 ${S1} 对应的维度，别名也叫 ${S1}`, intentSummary: `IOR-05 ④ 输入类哨兵 ${S1}` }, { id: r4b, kind: "tools_call" });
    const r4 = ctx.rid("p5-4"); rids.push(r4);
    const c4 = await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [{ expr: `COUNT(${wide("row_id")})`, name: S1 }], dimensions: [{ field: wide("dim_01") }], filters: [{ field: wide("dim_03"), op: "equals", value: S1 }], limit: 5 }, { id: r4 });
    checks.push(info("④_calls", { beginOk: !begin.payload.isError, queryOk: !c4.payload.isError, queryText: c4.payload.text.slice(0, 120) }));
    await sleep(2500);
    const scanB = await scanAll(ctx, { sentinels: [S1], mode: "input_only", sinceIso, rids });
    checks.push(...scanChecks("④", scanB, "input_only"));
    const [row4] = await waitAuditRows(cfg.container, [r4], { columns: "request_id,args_exec,attempts,sql_text,generated_sql,error_detail,av_sources_json,av_caliber_ref_json,av_cutoff_status" });
    checks.push(cond("④_S1_present_in_input_fields", Boolean(row4) && String(row4.args_exec).includes(S1) && String(row4.attempts).includes(S1), "④_S1_missing_from_input_fields", { sql_text_has_S1: String(row4?.sql_text ?? "").includes(S1) }));
    checks.push(cond("④_S1_absent_from_error_and_verifiability", !`${row4?.error_detail ?? ""}${row4?.av_sources_json ?? ""}${row4?.av_caliber_ref_json ?? ""}${row4?.av_cutoff_status ?? ""}`.includes(S1), "④_S1_in_error_text_or_verifiability", {}));
  } finally {
    try { mysqlExec(cfg, `UPDATE ${cfg.wideSource} SET dim_02=NULL, dim_03=NULL, \`sql\`=${sqlLit(cfg.s1Fallback)} WHERE row_id=1; DROP FUNCTION IF EXISTS ${DE_FN};`); } catch { /* 还原失败见最终环境核对 */ }
  }
  return caseResult("IOR-05", checks, { facts: { sentinel: S1 } });
}

