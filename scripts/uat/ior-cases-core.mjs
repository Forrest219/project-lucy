/**
 * REQ-0219 IOR-R0 / IOR-01 / IOR-02 / IOR-04 / IOR-11 / IOR-12 用例体。
 * 用例签名：async (ctx) => caseResult；ctx 由 ior-suite-runner.mjs 构造。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  IOR12_SKIP_REASON, PREVIEW_MAX_BYTES, SQL_MAX_BYTES, EXEC_ARGS_MAX_BYTES, adminFetch, auditColumns, blocked, blockedCase,
  caseResult, cond, expectedExecArgs, expectedSql, fail, info, outputColumnRecordMatches, pass, readHealth, readOperationFacts, safeJson, sha256Hex,
  skippedCase, sqliteRows, waitAuditRows, dockerInspect, containerEnv, sleep, ledgerTerminal, deriveDelivery
} from "./ior-lib.mjs";

export const WIDE_DIM_COUNT = 30;
export const wideDims = (source) => Array.from({ length: WIDE_DIM_COUNT }, (_, i) => `${source}.dim_${String(i + 1).padStart(2, "0")}`);

/** Spec 新列（D6／D8／D1／§2.1）；缺任一即 schema 前置 FAIL。 */
export const REQUIRED_NEW_COLUMNS = [
  "args_exec", "attempts", "sql_text", "sql_sent", "sql_exec", "sql_missing_reason", "error_detail_replaced",
  "operation_id", "ingress_kind", "direct_write", "av_sources_json", "av_caliber_ref_json", "av_cutoff_status",
  "sql_original_bytes", "sql_sha256", "response_columns_json", "next_step_kind"
];

/** Plan 步骤 0 已锁结论（Spec 附录 A，静态）；活体复现由 IOR-03／IOR-05 复核。 */
export const STEP0_LOCKED = {
  "A.1_EP": "读出面清单见 Spec 附录 A.1（A 档 error_detail 族／B 档 Lucy 自有原因／C 档输入类）",
  "A.2_sql_text_position": "KTX 0.16.x：result.structuredContent.sql；lucy_explain_query 非 Hive 无 sql_text",
  "A.3_db_exec_failure": "KTX 0.16.0 执行失败不返回 SQL → sql_text 空、缺失原因 upstream_no_sql",
  "legacy_delivery_unknown": "改造前行 → unknown(legacy)；无账本记录即 legacy"
};

async function toolLimitMax(ctx, client, tool = "lucy_query") {
  const r = await client.rpc("tools/list", {}, { id: ctx.rid("tools-list") });
  const t = (r.json?.result?.tools ?? []).find((x) => x.name === tool);
  return { max: t?.inputSchema?.properties?.limit?.maximum ?? null, tools: (r.json?.result?.tools ?? []).map((x) => x.name) };
}

// ── IOR-R0 ───────────────────────────────────────────────────────────────────

export async function ior00(ctx) {
  const { cfg } = ctx;
  const checks = [];
  let health;
  try { health = await readHealth(cfg.webui); } catch (e) { return blockedCase("IOR-R0", "webui_unreachable", { error: String(e) }); }
  const d = health?.data ?? {};
  checks.push(cond("health_data_ready", health?.ok === true && d.status === "ok" && d.ktxRuntime?.ready === true, "health_not_ready", { status: d.status, ktxReady: d.ktxRuntime?.ready }));
  let inspect = null;
  try { inspect = dockerInspect(cfg.container); } catch (e) { checks.push(blocked("docker_inspect", "docker_inspect_failed", { error: String(e).slice(0, 200) })); }
  if (inspect) {
    checks.push(cond("docker_healthy", inspect.running && inspect.health === "healthy", "container_not_healthy", inspect));
    checks.push(info("image", { imageId: inspect.imageId, imageTag: inspect.imageTag }));
  }
  let head = "";
  try { head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { /* 非 git 目录 */ }
  checks.push(info("versions", { gitSha: d.gitSha, gitDirty: d.gitDirty, lucyVersion: d.lucyVersion, bundledKtxVersion: d.bundledKtxVersion, worktreeHead: head, imageMatchesWorktreeHead: head ? head === d.gitSha : null }));
  checks.push(info("endpoints", { webui: cfg.webui, mcp: cfg.mcp, container: cfg.container }));
  const ktxOk = String(d.bundledKtxVersion ?? "").startsWith("0.16.");
  checks.push(ktxOk ? pass("ktx_version_locked", { version: d.bundledKtxVersion }) : blocked("ktx_version_locked", "ktx_version_not_in_KTX_SQL_POSITION_TABLE", { version: d.bundledKtxVersion }));
  try {
    const cols = auditColumns(cfg.container);
    const missing = REQUIRED_NEW_COLUMNS.filter((c) => !cols.includes(c));
    checks.push(cond("audit_schema_new_columns", missing.length === 0, "audit_schema_missing_columns", { missing }));
  } catch (e) { checks.push(blocked("audit_schema_new_columns", "audit_sqlite_unreadable", { error: String(e).slice(0, 200) })); }
  const client = ctx.client();
  const init = await client.init();
  checks.push(cond("mcp_session_established", init.status === 200 && Boolean(client.sessionId), "mcp_initialize_failed", { status: init.status }));
  if (init.status === 200) {
    const rid = ctx.rid("r0-catalog");
    const call = await client.call("lucy_catalog", {}, { id: rid });
    const rows = await waitAuditRows(cfg.container, [rid], { columns: "request_id,user_id,token_label,actor_id,outcome,operation_id" });
    const id = rows[0] ?? {};
    checks.push(info("identity_label", { userId: id.user_id, tokenLabel: id.token_label, actorId: id.actor_id, catalogOk: !call.payload.isError }));
  }
  checks.push(info("step0_locked_conclusions", STEP0_LOCKED));
  checks.push(info("fault_switch", { containerEnv: containerEnv(cfg.container, "LUCY_AUDIT_TEST_FAULTS") || "(unset)" }));
  return caseResult("IOR-R0", checks, { facts: { gitSha: d.gitSha, imageId: inspect?.imageId } });
}

// ── IOR-01：W 宽表 30 维 ─────────────────────────────────────────────────────

const SECRET_PASSWORD = "uat-synthetic-password";
const SECRET_TOKEN = "uat-synthetic-token";
const SECRET_KEY = "uat-synthetic-api-key";

export function buildWideArgs(cfg, maxLimit) {
  const s = cfg.wideSource;
  return {
    connectionId: cfg.connectionId,
    measures: [`${s}.row_count`],
    dimensions: wideDims(s).map((field) => ({ field })),
    filters: [
      { field: `${s}.dim_01`, op: "equals", value: "华东" },
      { field: `${s}.dim_02`, op: "in", value: ["上海\"浦东\"", "c'd", "北京"] },
      { field: `${s}.dim_03`, op: "contains", value: "中文" },
      { field: `${s}.dim_04`, op: "equals", value: "he said \"hi\" 与 it's" },
      { field: `${s}.dim_05`, op: "in", value: ["甲", "乙'丙", "丁\"戊"] }
    ],
    limit: maxLimit ?? 100,
    lucy_ior_probe: { password: SECRET_PASSWORD, nested: { token: SECRET_TOKEN, api_key: SECRET_KEY } }
  };
}

export async function ior01(ctx) {
  const { cfg } = ctx;
  const client = ctx.client();
  const init = await client.init();
  if (init.status !== 200) return blockedCase("IOR-01", "mcp_initialize_failed", { status: init.status });
  const { max } = await toolLimitMax(ctx, client);
  const rs = await client.call("lucy_read_source", { connectionId: cfg.connectionId, sourceName: cfg.wideSource }, { id: ctx.rid("w-src") });
  const dimsPresent = wideDims(cfg.wideSource).every((f) => rs.payload.text.includes(f.split(".")[1]));
  if (rs.payload.isError || !dimsPresent) {
    return blockedCase("IOR-01", "fixture_W_not_mounted", { source: cfg.wideSource, readSourceError: rs.payload.isError, all30DimsVisible: dimsPresent, hint: "node scripts/uat/ior-wide-fixture.mjs bootstrap && mount，并让 Lucy 重新加载" });
  }
  const args = buildWideArgs(cfg, max ?? 100);
  const rid = ctx.rid("w-30d");
  const sentAtMs = Date.now();
  const call = await client.call("lucy_query", args, { id: rid });
  const doneMs = Date.now();
  const checks = [cond("call_succeeded", call.status === 200 && !call.payload.isError, "lucy_query_failed", { status: call.status, isError: call.payload.isError, text: call.payload.text.slice(0, 160) })];
  const [row] = await waitAuditRows(cfg.container, [rid]);
  if (!row) return caseResult("IOR-01", [...checks, fail("audit_row_present", "no_access_log_row", { requestId: rid })]);
  const exp = expectedExecArgs(args);
  checks.push(cond("args_exec_equals_independent_canonical", row.args_exec === exp.stored, "args_exec_mismatch", {
    expectedBytes: exp.bytes, expectedSha256: exp.sha256, storedBytes: Buffer.byteLength(row.args_exec ?? ""), firstDiff: firstDiff(row.args_exec ?? "", exp.stored)
  }));
  const stored = safeJson(row.args_exec) ?? {};
  const sentDims = args.dimensions.map((d) => d.field);
  checks.push(cond("dimensions_30_all_recorded", (stored.dimensions ?? []).length === 30 && sentDims.every((f, i) => stored.dimensions[i]?.field === f), "dimensions_not_complete", { recorded: (stored.dimensions ?? []).length }));
  checks.push(cond("filters_5_values_recorded", JSON.stringify(stored.filters) === JSON.stringify(args.filters), "filter_values_not_verbatim", { recorded: (stored.filters ?? []).length }));
  const blob = `${row.args_exec}\n${row.attempts}`;
  const leaked = [SECRET_PASSWORD, SECRET_TOKEN, SECRET_KEY].filter((s) => blob.includes(s));
  const masked = stored.lucy_ior_probe?.password === "[REDACTED]" && stored.lucy_ior_probe?.nested?.token === "[REDACTED]";
  checks.push(cond("credentials_masked", leaked.length === 0 && masked, "credential_not_masked", { leaked: leaked.length, keysMaskedInPlace: masked }));
  const attempts = safeJson(row.attempts) ?? [];
  const a0 = attempts[0] ?? {};
  checks.push(cond("attempt_target_via_result", a0.target === "KTX" && a0.via === "direct" && a0.result === "sent", "attempt_shape_wrong", { target: a0.target, via: a0.via, result: a0.result }));
  const t = Date.parse(a0.sent_at ?? "");
  checks.push(cond("attempt_sent_at_within_client_window", Number.isFinite(t) && t >= sentAtMs - 2000 && t <= doneMs + 2000, "attempt_sent_at_outside_client_window", { sent_at: a0.sent_at, clientWindow: [sentAtMs, doneMs] }));
  const clamped = Math.min(args.limit, max ?? args.limit);
  checks.push(cond("attempt_limit_clamped", a0.args?.limit === clamped, "attempt_limit_not_clamped_value", { sent: args.limit, schemaMax: max, expectedClamped: clamped, recorded: a0.args?.limit }));
  checks.push(cond("attempt_args_30_dimensions", (a0.args?.dimensions ?? []).length === 30, "attempt_dimensions_incomplete", { recorded: (a0.args?.dimensions ?? []).length }));
  const filterText = JSON.stringify(a0.args?.filters ?? []);
  const values = args.filters.flatMap((f) => (Array.isArray(f.value) ? f.value : [f.value]));
  const missingVals = values.filter((v) => !filterText.includes(JSON.stringify(v.replaceAll("'", "''")).slice(1, -1)));
  checks.push(cond("attempt_filter_values_all_present", a0.args?.filters?.length >= 5 && missingVals.length === 0, "attempt_filter_values_missing", { filters: a0.args?.filters?.length, missingVals }));
  const policyExtra = Math.max(0, (a0.args?.filters?.length ?? 0) - args.filters.length);
  checks.push(info("row_policy_predicate_identity", { extraFiltersInAttempt: policyExtra, note: policyExtra ? "存在 Lucy 追加谓词" : "夹具角色无行权限谓词，不适用；加 IOR_ROW_POLICY_EXPECT=1 可强制" }));
  if (cfg.env.IOR_ROW_POLICY_EXPECT === "1") checks.push(cond("row_policy_predicate_recorded", policyExtra > 0, "row_policy_predicate_absent_in_attempt", { policyExtra }));
  if (max) {
    const rid2 = ctx.rid("w-above-max");
    const over = await client.call("lucy_query", { ...buildWideArgs(cfg, max + 1000) }, { id: rid2 });
    if (over.payload.isError) checks.push(info("limit_above_schema_max", { outcome: "rejected_by_schema", error: over.payload.text.slice(0, 160) }));
    else {
      const [r2] = await waitAuditRows(cfg.container, [rid2], { columns: "request_id,attempts" });
      const lim = safeJson(r2?.attempts)?.[0]?.args?.limit;
      checks.push(cond("above_max_limit_clamped_in_attempt", lim === max, "above_max_limit_not_clamped", { schemaMax: max, recorded: lim }));
    }
  }
  return caseResult("IOR-01", checks, { facts: { requestId: rid, expectedSha256: exp.sha256, expectedBytes: exp.bytes } });
}

function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) if (a[i] !== b[i]) return { index: i, got: a.slice(Math.max(0, i - 20), i + 20), want: b.slice(Math.max(0, i - 20), i + 20) };
  return a.length === b.length ? null : { index: n, lengthGot: a.length, lengthWant: b.length };
}

// ── IOR-02：L 超大入参与超长 SQL ─────────────────────────────────────────────

export function buildLongInValues(tag, count, padTo = 28) {
  return Array.from({ length: count }, (_, i) => `UATIORL${tag}_${String(i).padStart(5, "0")}`.padEnd(padTo, "x"));
}

export function longArgs(cfg, values) {
  const s = cfg.wideSource;
  return { connectionId: cfg.connectionId, measures: [`${s}.row_count`], dimensions: [{ field: `${s}.dim_01` }], filters: [{ field: `${s}.dim_02`, op: "in", value: values }], limit: 5 };
}

export async function ior02(ctx) {
  const { cfg } = ctx;
  const client = ctx.client();
  if ((await client.init()).status !== 200) return blockedCase("IOR-02", "mcp_initialize_failed");
  const src = await client.call("lucy_read_source", { connectionId: cfg.connectionId, sourceName: cfg.wideSource }, { id: ctx.rid("l-src") });
  if (src.payload.isError) return blockedCase("IOR-02", "fixture_L_wide_source_not_mounted", { source: cfg.wideSource });
  const checks = [];
  // A：规范化后 > 64 KiB、< 请求体上限（1 MiB）的合法入参
  const tagA = ctx.tag();
  const argsA = longArgs(cfg, buildLongInValues(tagA, 2600));
  const expA = expectedExecArgs(argsA);
  const ridA = ctx.rid("l-args");
  const callA = await client.call("lucy_query", argsA, { id: ridA });
  checks.push(cond("A_precondition_over_64KiB", expA.bytes > EXEC_ARGS_MAX_BYTES && expA.bytes < 1_000_000, "fixture_L_args_size_out_of_range", { bytes: expA.bytes }));
  checks.push(cond("A_call_succeeded", callA.status === 200 && !callA.payload.isError, "long_args_call_failed", { status: callA.status, error: callA.payload.text.slice(0, 200) }));
  const [rowA] = await waitAuditRows(cfg.container, [ridA]);
  const w = safeJson(rowA?.args_exec);
  checks.push(cond("A_args_exec_parseable_wrapper", Boolean(w) && w._lucy_truncated === true, "args_exec_not_truncation_wrapper", { head: String(rowA?.args_exec ?? "").slice(0, 80) }));
  checks.push(cond("A_original_bytes_equal_script", w?.original_bytes === expA.bytes, "original_bytes_mismatch", { got: w?.original_bytes, want: expA.bytes }));
  checks.push(cond("A_sha256_equal_script", w?.sha256 === expA.sha256, "sha256_mismatch", { got: w?.sha256, want: expA.sha256 }));
  checks.push(cond("A_preview_is_utf8_prefix_within_cap", typeof w?.preview === "string" && expA.canonical.startsWith(w.preview) && Buffer.byteLength(w.preview) <= PREVIEW_MAX_BYTES, "preview_not_bounded_prefix", { previewBytes: Buffer.byteLength(w?.preview ?? "") }));
  checks.push(cond("A_stored_equals_independent_wrapper", rowA?.args_exec === expA.stored, "stored_wrapper_differs_from_independent_encoding", { storedBytes: Buffer.byteLength(rowA?.args_exec ?? "") }));
  checks.push(cond("A_attempts_valid_json", Array.isArray(safeJson(rowA?.attempts)), "attempts_not_valid_json", {}));
  // B：SQL > 256 KiB（大 in 列表）+ DBL 独立 oracle
  const tagB = ctx.tag();
  const argsB = longArgs(cfg, buildLongInValues(tagB, 9500));
  const ridB = ctx.rid("l-sql");
  const dbl = await ctx.dbl();
  const mark = dbl.available ? dbl.mark() : null;
  const callB = await client.call("lucy_query", argsB, { id: ridB });
  checks.push(cond("B_call_succeeded", callB.status === 200 && !callB.payload.isError, "long_sql_call_failed", { status: callB.status, error: callB.payload.text.slice(0, 200) }));
  const [rowB] = await waitAuditRows(cfg.container, [ridB]);
  if (!dbl.available) {
    checks.push(blocked("B_sql_vs_dbl", dbl.reason, { hint: "IOR_DBL=1 并设置 IOR_MYSQL_CONTAINER／IOR_MYSQL_PASSWORD" }));
    return caseResult("IOR-02", checks);
  }
  const stmts = dbl.collect(mark, `UATIORL${tagB}_`).filter((s) => /^\s*(\/\*.*?\*\/\s*)?select/i.test(s.sql));
  const actual = stmts.sort((a, b) => b.bytes - a.bytes)[0];
  checks.push(cond("B_dbl_statement_captured", Boolean(actual), "dbl_statement_not_captured", { statements: stmts.length }));
  if (!actual) return caseResult("IOR-02", checks);
  checks.push(cond("B_precondition_sql_over_256KiB", actual.bytes > SQL_MAX_BYTES, "fixture_L_sql_not_over_256KiB", { dblBytes: actual.bytes }));
  // Spec D8：`sql_text` 取 KTX `structuredContent.sql`（Agent 收到的 SQL），不取 MySQL general log；DBL 只证明大 SELECT 确实发生。
  const clientSql = callB.payload.parsed?.sql ?? callB.payload.structured?.sql;
  checks.push(cond("B_client_received_sql", typeof clientSql === "string" && clientSql.length > 0, "client_sql_absent_in_ktx_response", {}));
  if (typeof clientSql !== "string" || clientSql.length === 0) return caseResult("IOR-02", checks);
  const exp = expectedSql(clientSql);
  checks.push(cond("B_sql_text_recorded", typeof rowB?.sql_text === "string" && rowB.sql_text.length > 0, "sql_text_absent", { sql_missing_reason: rowB?.sql_missing_reason, sql_sent: rowB?.sql_sent }));
  if (typeof rowB?.sql_text === "string" && rowB.sql_text.length > 0) {
    checks.push(cond("B_sql_text_equals_client_sql_capped_prefix", rowB.sql_text === exp.stored, "sql_text_differs_from_client_sql_cap", { storedBytes: Buffer.byteLength(rowB.sql_text), clientBytes: exp.bytes, capBytes: SQL_MAX_BYTES }));
  }
  const metaCols = ["sql_original_bytes", "sql_sha256"];
  if (!metaCols.every((c) => ctx.columns.includes(c))) {
    checks.push(fail("B_original_bytes_sha_recorded", "sql_original_bytes_sha_columns_absent", { want: { bytes: exp.bytes, sha256: exp.sha256 }, note: "Spec D7：截断时另记原始字节数与 SHA-256；access_log 无对应列" }));
  } else {
    const extra = sqliteRows(cfg.container, "audit", `SELECT ${metaCols.join(",")} FROM access_log WHERE request_id=?`, [ridB])[0] ?? {};
    checks.push(cond("B_original_bytes_sha_recorded", Number(extra.sql_original_bytes) === exp.bytes && extra.sql_sha256 === exp.sha256, "sql_original_bytes_sha_mismatch", { got: extra, want: { bytes: exp.bytes, sha256: exp.sha256 } }));
  }
  checks.push(info("B_dbl_vs_client_sql", { clientSha: exp.sha256, dblSha: actual.sha256, dblBytes: actual.bytes, equal: exp.sha256 === actual.sha256 }));
  return caseResult("IOR-02", checks, { facts: { argsExpected: { bytes: expA.bytes, sha256: expA.sha256 }, sqlExpected: { bytes: exp.bytes, sha256: exp.sha256 } } });
}

// ── IOR-04：输出摘要对照 ─────────────────────────────────────────────────────

// Tool names such as data_query_run are also snake_case. Free-form
// messages cannot establish a code. Audit reasons may append :tool:detail.
export function compareClientError(call, row) {
  const result = call.json?.result;
  const value = result?.data?.reason ?? call.payload?.parsed?.reason
    ?? result?.structuredContent?.reason ?? call.json?.error?.data?.reason;
  const code = typeof value === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(value) ? value : null;
  const matches = code !== null && [row?.decision_reason, row?.compiler_reason, row?.error_detail]
    .some(reason => typeof reason === "string" && reason.split(":")[0] === code);
  return { code, matches };
}

export function isCommitGateError(call) {
  return call.status === 502 && call.json?.error?.data?.code === "RESPONSE_TOO_LARGE"
    && !Object.hasOwn(call.json, "result");
}

export async function withCommitGateOversize(faults, send) {
  const idle = state => state?.ok === true && state.config && !Object.keys(state.config).length
    && state.events?.length === 0;
  if (!idle(await faults.get())) throw new Error("ior_faults_not_idle");
  try {
    const armed = await faults.put({ commitGateOversize: 1 });
    if (!armed?.ok || armed.config?.commitGateOversize !== 1) throw new Error("ior_fault_not_armed");
    const call = await send();
    return { call, state: await faults.get() };
  } finally {
    await faults.clear();
    if (!idle(await faults.get())) throw new Error("ior_fault_restore_failed");
  }
}

export async function ior04(ctx) {
  const { cfg } = ctx;
  const client = ctx.client();
  if ((await client.init()).status !== 200) return blockedCase("IOR-04", "mcp_initialize_failed");
  const checks = [];
  const ok = ctx.rid("s-ok");
  const okArgs = { connectionId: cfg.connectionId, measures: [`${cfg.ordersSource}.order_count`], dimensions: [{ field: `${cfg.ordersSource}.region` }] };
  const okCall = await client.call("lucy_query", okArgs, { id: ok });
  const bad = ctx.rid("s-bad");
  const badCall = await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [] }, { id: bad });
  const rows = await waitAuditRows(cfg.container, [ok, bad]);
  const rOk = rows.find((r) => r.request_id === ok);
  const rBad = rows.find((r) => r.request_id === bad);
  const cols = ctx.columns;
  // 成功行
  const parsed = okCall.payload.parsed ?? {};
  const headers = parsed.headers ?? [];
  const dataRows = parsed.rows ?? [];
  checks.push(cond("ok_client_received_result", okCall.status === 200 && !okCall.payload.isError && headers.length > 0, "baseline_query_failed", { status: okCall.status, error: okCall.payload.text.slice(0, 160) }));
  if (rOk) {
    checks.push(cond("ok_row_count_equals_client", Number(rOk.response_row_count) === dataRows.length, "row_count_mismatch", { audit: rOk.response_row_count, client: dataRows.length }));
    checks.push(cond("ok_column_count_equals_client", Number(rOk.response_column_count) === headers.length, "column_count_mismatch", { audit: rOk.response_column_count, client: headers.length }));
    checks.push(cond("ok_response_bytes_equals_client_body", Number(rOk.response_bytes) === okCall.bytes, "response_bytes_mismatch", { audit: rOk.response_bytes, clientBody: okCall.bytes }));
    checks.push(cond("ok_truncated_flag_equals_client", Boolean(Number(rOk.response_truncated)) === Boolean(parsed.truncated ?? false), "truncated_flag_mismatch", { audit: rOk.response_truncated, client: parsed.truncated ?? false }));
    // Prefer response_columns_json (D10) over response_column_count (integer only).
    const colField =
      cols.find((c) => /^(response_columns_json|output_columns_json|columns_json)$/i.test(c)) ??
      cols.find((c) => /(output|result|response).*(columns?_json|schema)|columns_json|out_columns/i.test(c));
    if (!colField) checks.push(fail("ok_column_names_and_types_recorded", "output_columns_not_recorded_field_absent_in_schema", { clientHeaders: headers }));
    else {
      const stored = sqliteRows(cfg.container, "audit", `SELECT ${colField} v FROM access_log WHERE request_id=?`, [ok])[0]?.v ?? "";
      const match = outputColumnRecordMatches(headers, stored);
      checks.push(cond("ok_column_names_and_types_recorded", match.ok, "column_names_or_types_not_recorded", { field: colField, headers, mismatches: match.mismatches, reason: match.reason }));
    }
    const av = parsed.answer_verifiability ?? {};
    const avSources = safeJson(rOk.av_sources_json) ?? [];
    checks.push(cond("ok_av_source_identity_equals_client", (av.sources ?? []).every((s) => avSources.some((a) => a.sourceName === s.sourceName && a.connectionId === s.connectionId)), "av_source_mismatch", { client: (av.sources ?? []).map((s) => s.sourceName), audit: avSources.map((s) => s.sourceName) }));
    checks.push(cond("ok_av_cutoff_status_enum_equals_client", (rOk.av_cutoff_status ?? null) === (av.cutoff?.status ?? null), "av_cutoff_status_mismatch", { audit: rOk.av_cutoff_status, client: av.cutoff?.status }));
    const cutoffTexts = Object.entries(av.cutoff ?? {}).filter(([k, v]) => k !== "status" && typeof v === "string" && v.length > 0).map(([, v]) => v);
    const avBlob = `${rOk.av_sources_json}${rOk.av_caliber_ref_json}${rOk.av_cutoff_status}`;
    checks.push(cond("ok_av_has_no_cutoff_values", cutoffTexts.every((t) => !avBlob.includes(t)), "av_contains_cutoff_value", { cutoffTexts }));
  } else checks.push(fail("ok_audit_row_present", "no_access_log_row", { requestId: ok }));
  // 失败行
  const clientErr = badCall.payload.text;
  const clientError = compareClientError(badCall, rBad);
  checks.push(cond("bad_client_received_error", badCall.payload.isError || /error|invalid|必须|required/i.test(clientErr), "bad_call_not_rejected", { text: clientErr.slice(0, 160) }));
  if (rBad) {
    checks.push(cond("bad_outcome_not_ok", rBad.outcome !== "ok", "bad_call_outcome_ok", { outcome: rBad.outcome }));
    checks.push(clientError.code === null
      ? blocked("bad_error_code_equals_client", "structured_client_reason_unavailable")
      : cond("bad_error_code_equals_client", clientError.matches, "error_code_mismatch", { clientCode: clientError.code }));
    const nsField = cols.find((c) => /next_step/i.test(c));
    const clientKind = badCall.json?.result?.data?.next_step?.kind ?? badCall.payload.parsed?.next_step?.kind ?? null;
    const lucyKinds = new Set(["empty_result", "scope_intersection_empty"]);
    if (!nsField) checks.push(fail("bad_next_step_kind_recorded", "next_step_kind_not_recorded_field_absent_in_schema", { clientNextStepKind: clientKind }));
    else if (!lucyKinds.has(clientKind)) checks.push(pass("bad_next_step_kind_not_lucy_generated", { field: nsField, clientKind }));
    else checks.push(cond("bad_next_step_kind_equals_client", rBad.next_step_kind === clientKind, "next_step_kind_mismatch", { field: nsField, stored: rBad.next_step_kind ?? null, client: clientKind }));
  } else checks.push(fail("bad_audit_row_present", "no_access_log_row", { requestId: bad }));
  // Wf：提交门超限
  const faults = await ctx.faults();
  if (!faults.available) {
    checks.push(blocked("commit_gate_oversize_delivery_failed", faults.reason, { hint: "容器需 LUCY_AUDIT_TEST_FAULTS=1 且提供 LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD" }));
  } else {
    const ov = ctx.rid("s-oversize");
    const { call, state } = await withCommitGateOversize(faults, () => client.call("lucy_query", okArgs, { id: ov }));
    const events = (state?.events ?? []).filter(e => e.kind === "commit_gate_oversize");
    const [ev] = events;
    const rows = await waitAuditRows(cfg.container, [ov]);
    const [r] = rows;
    checks.push(cond("oversize_fault_injected", events.length === 1 && !!ev.operationId
      && rows.length === 1 && ev.operationId === r.operation_id, "fault_target_mismatch",
      { events: events.length, rows: rows.length }));
    checks.push(cond("oversize_client_got_error_not_prepared_content", isCommitGateError(call),
      "unexpected_commit_gate_response", { status: call.status }));
    checks.push(cond("oversize_summary_keeps_prepared_content", Number(r?.response_row_count) === dataRows.length && Number(r?.response_row_count) > 0, "output_summary_lost_prepared_content", { auditRows: r?.response_row_count, expectedRows: dataRows.length }));
    if (ev?.operationId) {
      await sleep(1500);
      const f = readOperationFacts(cfg.container, [ev.operationId]);
      const d = deriveDelivery({ ledgerEvents: f.ledger[ev.operationId], sop: f.sop[ev.operationId], accessRows: f.access[ev.operationId], sopCursor: f.cursor });
      const lt = ledgerTerminal(f.ledger[ev.operationId]);
      checks.push(cond("oversize_delivery_terminal_failed_with_actual_reason", d.state === "failed"
        && d.reason === "response_too_large" && lt?.phase === "response_failed"
        && lt.summary?.reason === d.reason, "delivery_terminal_not_failed_with_reason",
        { derived: d, ledgerPhase: lt?.phase, ledgerReason: lt?.summary?.reason }));
    }
  }
  return caseResult("IOR-04", checks);
}

// ── IOR-11：导出不变 ─────────────────────────────────────────────────────────

export async function ior11(ctx) {
  const { cfg } = ctx;
  const repo = ctx.repoRoot;
  const checks = [];
  const vitest = path.join(repo, "webui/node_modules/.bin/vitest");
  const test = spawnSync(vitest, ["run", "--maxWorkers=1", "server/__tests__/audit-export-frozen-d14.test.ts"], { cwd: path.join(repo, "webui"), encoding: "utf8", timeout: 300_000 });
  if (test.error?.code === "ENOENT") checks.push(blocked("frozen_guard_vitest", "webui_node_modules_absent", { vitest }));
  else checks.push(cond("frozen_guard_vitest", test.status === 0, "frozen_export_guard_failed", { exit: test.status, tail: (test.stdout ?? "").split("\n").slice(-6).join(" | ").slice(0, 400) }));
  const cookie = await ctx.adminCookie();
  const headerSha = (readFileSync(path.join(repo, "webui/server/__tests__/audit-export-frozen-d14.test.ts"), "utf8").match(/CALLS_HEADER_SHA\s*=\s*"([0-9a-f]{64})"/) ?? [])[1];
  if (!cookie) checks.push(blocked("live_header_and_pagination_contract", "admin_credentials_absent"));
  else {
    const res = await adminFetch(cfg.webui, cookie, "/api/admin/audit/export?limit=2", { raw: true });
    const text = res.buffer.toString("utf8").replace(/^\uFEFF/, "");
    const header = text.split("\n")[0] ?? "";
    checks.push(cond("live_calls_header_sha_equals_frozen", res.status === 200 && sha256Hex(header) === headerSha, "calls_csv_header_changed", { status: res.status, liveSha: sha256Hex(header), frozenSha: headerSha }));
    const forbidden = ["args_exec", "attempts", "sql_text", "sql_sent", "sql_exec", "sql_missing_reason", "av_sources_json", "operation_id", "ingress_kind"].filter((c) => header.split(",").includes(c));
    checks.push(cond("live_calls_csv_has_no_new_columns", forbidden.length === 0, "new_columns_leaked_into_csv", { forbidden }));
    checks.push(cond("live_cursor_contract_headers", res.headers.has("x-lucy-export-row-count"), "export_row_count_header_missing", {}));
    const disp = res.headers.get("content-disposition") ?? "";
    checks.push(cond("live_filename_pattern", /filename="[^"]*calls[^"]*\.csv"/.test(disp), "export_filename_pattern_changed", { disp }));
  }
  const baseFile = cfg.baseExportHashes;
  if (!baseFile) {
    const accept = ctx.flags["accept-frozen-guard"] === true;
    checks.push(accept
      ? info("base_frozen_rows_live_hash_compare", { acceptedSubstitute: "frozen_guard_vitest", note: "委托人／执行者显式接受冻结守卫代替 Base 实机哈希；不是实机 Base 对照" })
      : blocked("base_frozen_rows_live_hash_compare", "base_fixture_absent", { hint: "IOR_BASE_EXPORT_HASHES=<json>：{requests:[{name,route,sha256}]}（改前镜像写入冻结旧行、固定导出时间导出）；或 --accept-frozen-guard" }));
  } else if (!cookie) checks.push(blocked("base_frozen_rows_live_hash_compare", "admin_credentials_absent"));
  else {
    const spec = safeJson(readFileSync(baseFile, "utf8"));
    for (const rq of spec?.requests ?? []) {
      const res = await adminFetch(cfg.webui, cookie, rq.route, { raw: true });
      checks.push(cond(`base_hash_${rq.name}`, res.status === 200 && sha256Hex(res.buffer) === rq.sha256, "export_body_hash_differs_from_base", { status: res.status, live: sha256Hex(res.buffer), base: rq.sha256 }));
    }
  }
  return caseResult("IOR-11", checks);
}

// ── IOR-12 ───────────────────────────────────────────────────────────────────

export async function ior12() {
  return skippedCase("IOR-12", IOR12_SKIP_REASON);
}

/** Read-only Day-0 cross-check of a normal MCP call. No IOR-01 wide-fixture verdict. */
export async function inspectNormalQuery({ container, id, args, init, response }) {
  const columns = auditColumns(container);
  const missing = REQUIRED_NEW_COLUMNS.filter(name => !columns.includes(name));
  if (missing.length) return { missing };
  const rows = await waitAuditRows(container, [id], {
    columns: "id,operation_id,request_id,tool,outcome,sql_text,sql_sha256,args_exec,attempts,call_access_class"
  });
  const row = rows[0];
  const op = row?.operation_id;
  if (!op) return { missing, rows: rows.length, reason: "missing_operation" };
  let facts;
  for (let i = 0; i < 12; i++) {
    if (i) await sleep(250);
    facts = readOperationFacts(container, [op]);
    if (facts.sop[op]?.state === "delivered" && facts.cursor >= facts.lastSeq) break;
  }
  const events = facts.ledger[op] ?? [];
  const sop = facts.sop[op];
  const [ledger] = sqliteRows(container, "security", "SELECT MAX(seq) AS n FROM security_events");
  return {
    columns: REQUIRED_NEW_COLUMNS.length, missing,
    initialized: init.status === 200 && !!init.json?.result?.protocolVersion,
    requestId: id, operationId: op,
    clientResult: response.status === 200 && response.json?.id === id && !!response.json?.result && !response.payload.isError,
    clientSha256: response.entry.responseSha256,
    rows: rows.length, tool: row.tool, outcome: row.outcome, accessClass: row.call_access_class,
    argsMatch: expectedExecArgs(args).stored === row.args_exec,
    sqlHash: !!row.sql_text && sha256Hex(row.sql_text) === row.sql_sha256,
    attempt: safeJson(row.attempts)?.[0]?.result ?? null,
    phases: events.map(e => e.phase), terminal: ledgerTerminal(events)?.phase ?? null,
    projection: sop?.state ?? null, projectionSeq: sop?.last_seq ?? null,
    accessRows: facts.access[op]?.length ?? 0, cursor: facts.cursor, lastSeq: facts.lastSeq, maxSeq: ledger.n
  };
}
