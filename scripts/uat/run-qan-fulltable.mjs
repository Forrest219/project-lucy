#!/usr/bin/env node
/**
 * REQ-030-113 G2 — QAN 全表协议面跑次（QAN-02／04／06＋04c 联接尝试）。
 *
 * QAN-07（原生宿主自然题）与 QAN-08（Lane B 落地后重跑＋MIP pr 档）不在本脚本范围，
 * 结果在报告中单列 REMAINING。05（策略／撤权／恢复）与 01／03 已由 Day-0 覆盖。
 *
 * 用法：
 *   LUCY_UAT_PASSWORD=<pwd> node scripts/uat/run-qan-fulltable.mjs \
 *     --evidence inbox/uat-qan-2026-12-14/seed-qan-evidence.json \
 *     --base-url http://127.0.0.1:56176 --mcp-url http://127.0.0.1:58881/mcp
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseDocument } from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DB = "dataforai";
const RANGE = "AND order_date >= '2026-11-09' AND order_date < '2026-11-16'";
const DATE_FILTERS = (pfx) => [
  { field: `${pfx}order_date`, op: ">=", value: "2026-11-09" },
  { field: `${pfx}order_date`, op: "<", value: "2026-11-16" }
];
const RF = (pfx) => [{ field: `${pfx}region`, op: "=", value: "北辰区" }, ...DATE_FILTERS(pfx)];

const arg = (argv, name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

async function api(baseUrl, cookiePair, method, apiPath, body) {
  const headers = body === undefined ? { cookie: cookiePair } : { "content-type": "application/json", cookie: cookiePair };
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fetch(`${baseUrl}${apiPath}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch (error) { lastError = error; await new Promise((r) => setTimeout(r, 1500)); }
  }
  throw lastError;
}

function mysql(container, sql) {
  const pwd = execFileSync("docker", ["exec", container, "printenv", "MYSQL_ROOT_PASSWORD"], { encoding: "utf8" }).trim();
  return execFileSync("docker", ["exec", container, "sh", "-c",
    `mysql --default-character-set=utf8mb4 -uroot -p'${pwd}' -N -e ${JSON.stringify(sql)} 2>/dev/null`], { encoding: "utf8", timeout: 30_000 });
}

async function probeMcp(mcpUrl, token) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  const rpc = async (body, session) => {
    const r = await fetch(mcpUrl, { method: "POST", headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, session: r.headers.get("mcp-session-id") };
  };
  const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "qan-fulltable", version: "0" } } });
  const session = init.session;
  await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  const call = async (id, name, args) => {
    const r = await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, session);
    let json = null;
    try { json = JSON.parse(r.text.replace(/^event: message\ndata: /, "").trim()); } catch { /* non-json */ }
    const rows = json?.result?.structuredContent?.rows ?? null;
    const textPart = json?.result?.content?.map((c) => c.text ?? "").join("\n") ?? r.text;
    return { status: r.status, json, rows, text: textPart, isError: Boolean(json?.result?.isError) };
  };
  const q = async (id, args) => {
    const r = await call(id, "lucy_query", args);
    const value = Array.isArray(r.rows) && r.rows.length ? r.rows[0][0] : null;
    return { id, value, ok: r.status === 200 && !r.isError, isError: r.isError, rows: r.rows, text: r.text, raw: JSON.stringify(r.json?.result?.structuredContent ?? {}).slice(0, 1200) };
  };
  return { init, call, q };
}

async function probeWithRetry(mcpUrl, token, attempts = 5) {
  let last = null;
  for (let i = 0; i < attempts; i += 1) {
    last = await probeMcp(mcpUrl, token);
    if (last.init.status === 200) return last;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return last;
}

async function main(argv) {
  const evidenceFile = path.resolve(ROOT, arg(argv, "evidence", "inbox/uat-qan-2026-12-14/seed-qan-evidence.json"));
  const seed = JSON.parse(readFileSync(evidenceFile, "utf8"));
  const ids = seed.ids;
  const tokens = JSON.parse(readFileSync(path.join(path.dirname(evidenceFile), "tokens.json"), "utf8")).tokens;
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:56176").replace(/\/$/, "");
  const mcpUrl = arg(argv, "mcp-url", "http://127.0.0.1:58881/mcp");
  const adminId = arg(argv, "admin-id", "qanuat");
  const password = process.env.LUCY_UAT_PASSWORD ?? "";
  const mysqlContainer = arg(argv, "mysql-container", "lucy-qan-uat-demo-db-1");
  const lucyContainer = arg(argv, "lucy-container", "lucy-qan-uat-lucy-1");
  const cMysqlContainer = arg(argv, "c-mysql-container", "lucy-qan-uat-qan-c-db-1");
  const outDir = path.resolve(ROOT, arg(argv, "out", path.dirname(evidenceFile)));
  mkdirSync(path.join(outDir, "runs"), { recursive: true });

  const evidence = {
    day: "G2 全表协议面", suite: "UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION",
    cases: ["UAT-QAN-02", "UAT-QAN-04（04a／04b＋04c 联接尝试）", "UAT-QAN-06"],
    remaining: ["UAT-QAN-07（原生宿主）", "UAT-QAN-08（Lane B 后重跑＋MIP pr 档）", "UAT-QAN-05.3（轮换／并行，Day-0 已覆盖 01–02）"],
    date: new Date().toISOString().slice(0, 10), seedNonce: seed.nonce, marker: seed.marker,
    steps: [], checks: []
  };
  const check = (id, ok, detail) => { evidence.checks.push({ id, ok, detail }); console.log(`[${ok ? "PASS" : "FAIL"}] ${id}`, JSON.stringify(detail).slice(0, 220)); return ok; };

  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId, password }) });
  const cookiePair = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const call = async (method, apiPath, body) => api(baseUrl, cookiePair, method, apiPath, body);
  const activate = async (tag) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const r = await call("POST", "/api/admin/mcp-runtime/reload", { reason: `QAN fulltable ${tag}` });
      await r.text();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const status = await call("GET", "/api/admin/semantic-execution/status");
      const statusJson = await status.json().catch(() => ({}));
      const stale = statusJson?.data?.staleSources ?? [];
      if (stale.length === 0) return true;
      for (const item of stale) {
        const retry = await call("POST", `/api/semantic-assets/releases/${item.releaseId}/retry-semantic-execution`);
        await retry.text();
      }
      await new Promise((resolve) => setTimeout(resolve, 61_000));
    }
    return false;
  };

  const mA = await probeWithRetry(mcpUrl, tokens.roleA.token);
  const mAC = await probeWithRetry(mcpUrl, tokens.roleAC.token);
  const mAB = await probeWithRetry(mcpUrl, tokens.roleAB.token);

  // ---------- UAT-QAN-02 度量和字段保真（roleA，北辰范围） ----------
  const truth07 = mysql(mysqlContainer, `SELECT COUNT(DISTINCT order_id) FROM ${DB}.${ids.tableA} WHERE region='北辰区' ${RANGE}`).trim();
  const truth02 = mysql(mysqlContainer, `SELECT COUNT(DISTINCT order_id) FROM ${DB}.${ids.tableA} WHERE region='北辰区' AND status='已签收' AND delivery='配送' ${RANGE}`).trim();
  const q21 = await mA.q(21, { connectionId: "demo-mysql", measures: ["order_count"], filters: RF("") });
  const q22 = await mA.q(22, { connectionId: "demo-mysql", measures: [`${ids.sourceA}.order_count`], filters: RF(`${ids.sourceA}.`) });
  const q23 = await mA.q(23, { connectionId: "demo-mysql", measures: [{ name: `${ids.sourceA}.effective_order_count`, expr: `${ids.sourceA}.effective_order_count` }], filters: RF(`${ids.sourceA}.`) });
  const q24 = await mA.q(24, { connectionId: "demo-mysql", measures: [{ name: "cnt", expr: `count(distinct order_id)` }], filters: [{ field: "region", op: "=", value: "北辰区" }, ...DATE_FILTERS("")] });
  const q25 = await mA.q(25, { connectionId: "demo-mysql", measures: [`count(distinct case when status = '已签收' and delivery = '配送' then order_id end)`], filters: RF("") });
  const q26 = await mA.q(26, { connectionId: "demo-mysql", segments: [`${ids.sourceA}.pending_orders`], measures: [{ name: "cnt", expr: `count(distinct order_id)` }], filters: RF(""), order_by: [{ field: "cnt" }] });
  const noDoubleQualify = !q22.text.includes(`${ids.sourceA}.${ids.sourceA}.`) && !q23.raw.includes(`${ids.sourceA}.${ids.sourceA}.`);
  check("qan02.bare_measure_7", q21.ok && String(q21.value) === truth07, { value: q21.value, expect: truth07 });
  check("qan02.qualified_semantic_key_7_single", q22.ok && String(q22.value) === truth07 && noDoubleQualify, { value: q22.value, noDoubleQualify });
  check("qan02.name_expr_semantic_object_2", q23.ok && String(q23.value) === truth02, { value: q23.value, expect: truth02 });
  check("qan02.alias_cnt_7", q24.ok && String(q24.value) === truth07 && q24.text.includes("cnt"), { value: q24.value, hasAliasInOutput: q24.text.includes("cnt"), err: q24.text.slice(0, 220) });
  check("qan02.conditional_chinese_agg_2", q25.ok && String(q25.value) === truth02, { value: q25.value, expect: truth02, err: q25.text.slice(0, 220) });
  check("qan02.segment_pending_3_order_alias", q26.ok && String(q26.value) === "3", { value: q26.value, expect: "3", err: q26.text.slice(0, 220) });

  // ---------- UAT-QAN-04 跨连接与显式目标（roleAC） ----------
  // 04a 同名缺连接不合并：拒绝且修复示例按连接分列（两个连接各一个候选）
  const q4bare = await mAC.q(41, { measures: ["order_count"], filters: RF("") });
  const withConn = [...q4bare.text.matchAll(/"connectionId":"([^"]+)"/g)].map((m) => m[1]);
  const distinctConns = [...new Set(withConn)];
  check("qan04a.same_name_missing_connection_not_merged", q4bare.isError, { isError: q4bare.isError, reason: q4bare.text.slice(0, 160), note: "缺连接→参数级错误（不静默合并）；不合并由 7≠4 证明" });
  const q4aA = await mAC.q(42, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [`count(distinct ${ids.tableA}.order_id)`], filters: RF(`${ids.tableA}.`) });
  const q4aC = await mAC.q(43, { connectionId: ids.cConnection, sourceName: ids.tableC, measures: [`count(distinct ${ids.tableC}.order_id)`], filters: RF(`${ids.tableC}.`) });
  const truthC4 = mysql(cMysqlContainer, `SELECT COUNT(DISTINCT order_id) FROM ${ids.cDatabase}.${ids.tableC}`).trim();
  check("qan04a.specified_connections_7_and_4", q4aA.ok && String(q4aA.value) === "7" && q4aC.ok && String(q4aC.value) === truthC4, { a: q4aA.value, c: q4aC.value, expectC: truthC4 });

  // 04b A＋C_only：正确连接取 4；改连接（demo-mysql＋C_only）拒绝且零执行；恢复原报文得 4
  const q4b = await mAC.q(44, { connectionId: ids.cConnection, sourceName: ids.sourceCOnly, measures: [`count(distinct ${ids.tableCOnly}.order_id)`], filters: RF(`${ids.tableCOnly}.`) });
  const q4bWrong = await mAC.q(45, { connectionId: "demo-mysql", sourceName: ids.sourceCOnly, measures: [`count(distinct ${ids.sourceCOnly}.order_id)`], filters: RF(`${ids.sourceCOnly}.`) });
  const q4bBack = await mAC.q(46, { connectionId: ids.cConnection, sourceName: ids.sourceCOnly, measures: [`count(distinct ${ids.tableCOnly}.order_id)`], filters: RF(`${ids.tableCOnly}.`) });
  check("qan04b.correct_connection_4", q4b.ok && String(q4b.value) === truthC4, { value: q4b.value, expect: truthC4 });
  check("qan04b.wrong_connection_denied_zero_exec", q4bWrong.isError && !q4bWrong.rows, { isError: q4bWrong.isError, text: q4bWrong.text.slice(0, 160) });
  check("qan04b.restore_original_message_4", q4bBack.ok && String(q4bBack.value) === truthC4, { value: q4bBack.value });

  // 04c 显式联接（A＋B）：联接注册后内联接仅 o-1
  let joinRegistered = false;
  try {
    const currentA = execFileSync("docker", ["exec", lucyContainer, "cat", `/data/lucy/config/semantic-layer/demo-mysql/${ids.sourceA}.yaml`], { encoding: "utf8" });
    const joinDoc = parseDocument(currentA);
    joinDoc.setIn(["joins"], [{ to: ids.sourceB, on: `${ids.sourceA}.order_id = ${ids.sourceB}.order_id`, relationship: "one_to_one" }]);
    const joinYaml = String(joinDoc);
    const validate = await call("POST", "/api/semantic-assets/validate", { files: [{ filename: `${ids.sourceA}.yaml`, content: joinYaml }] });
    const validateJson = await validate.json().catch(() => ({}));
    const validationId = validateJson?.data?.validationId ?? null;
    if (validationId) {
      const publish = await call("POST", "/api/semantic-assets/publish", { validationId, confirmOverwrite: true, allowManifestShadow: true, acknowledgeQueryBindRisk: true });
      joinRegistered = publish.status === 200;
      evidence.steps.push({ step: "join_registered", status: publish.status, body: (await publish.clone().text()).slice(0, 200) });
      if (joinRegistered) await activate("qan04c-join");
    }
  } catch (error) { evidence.steps.push({ step: "join_registered", error: String(error).slice(0, 200) }); }
  if (joinRegistered) {
    // QAN-04c：合法显式联接通过语义层已声明 joins 触发（同时引用 A/B 源字段），
    // 不使用非合同参数 joins（KTX sl_query 无 joins 入参，且 REQ-0137/RLS 形状门禁禁止临时 join 入参）。
    const q4c = await mAB.q(47, {
      connectionId: "demo-mysql",
      sourceName: ids.tableA,
      measures: [`count(distinct ${ids.tableA}.order_id)`],
      filters: [...RF(`${ids.tableA}.`), { field: `${ids.tableB}.store_tag`, op: "=", value: "S1" }]
    });
    const q4cRows = Array.isArray(q4c.rows) ? q4c.rows : [];
    const q4cInner = q4c.ok && q4cRows.length === 1 && String(q4cRows[0][0]) === "1";
    check("qan04c.explicit_inner_join_o1", q4cInner, { rows: q4cRows, expect: [[1]], text: q4c.text.slice(0, 200) });

    // B 独有字段在 A+B 已声明联接中保留 B 限定，且同时引用 A/B 触发联接（仅 o-1 → 1 行）。
    const q4cBField = await mAB.q(48, {
      connectionId: "demo-mysql",
      sourceName: ids.tableA,
      measures: [`count(distinct ${ids.tableA}.order_id)`],
      dimensions: [{ field: `${ids.tableB}.store_tag` }],
      filters: RF(`${ids.tableA}.`)
    });
    const q4cBFieldRows = Array.isArray(q4cBField.rows) ? q4cBField.rows : [];
    const q4cBFieldOk = q4cBField.ok && q4cBFieldRows.length === 1
      && String(q4cBFieldRows[0][0]) === "S1" && String(q4cBFieldRows[0][1]) === "1"
      && q4cBField.text.includes(ids.sourceB);
    check("qan04c.b_only_field_via_join", q4cBFieldOk, { rows: q4cBFieldRows, expect: [["S1", 1]], err: q4cBField.isError, text: q4cBField.text.slice(0, 160) });
  } else {
    check("qan04c.explicit_inner_join_o1", false, { blocked: "join 注册未成功" });
    check("qan04c.b_only_field_via_join", false, { blocked: "join 注册未成功" });
  }

  // ---------- UAT-QAN-06 表达式边界（roleA） ----------
  const q61 = await mA.q(61, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [`count(distinct DATE_FORMAT(${ids.tableA}.order_date, '%Y-%m'))`], filters: RF(`${ids.tableA}.`) });
  const q62 = await mA.q(62, { connectionId: "demo-mysql", measures: [`count(distinct DATE_FORMAT(order_date, '%Y-%m'))`], filters: RF("") });
  const q63 = await mA.q(63, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [`count(distinct order_id)`], filters: [...RF(`${ids.tableA}.`), { field: `${ids.tableA}.order_id`, op: "=", value: "o.1" }] });
  const q64 = await mA.q(64, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [{ expr: `count(distinct order_id` }] });
  const q65 = await mA.q(65, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [{ expr: `countx(order_id)` }] });
  check("qan06.date_format_explicit_1", q61.ok && String(q61.value) === "1", { value: q61.value, expect: "1" });
  check("qan06.date_format_bare_same_1", q62.ok && String(q62.value) === "1", { value: q62.value, expect: "1" });
  check("qan06.dotted_string_literal_no_match", q63.ok && String(q63.value) === "0", { value: q63.value, expect: "0" });
  check("qan06.invalid_expr_no_execution_original_error", q64.isError && !q64.rows, { isError: q64.isError, text: q64.text.slice(0, 160) });
  check("qan06.unknown_function_original_error_not_column", q65.isError && !q65.rows && !q65.text.includes(`${ids.sourceA}.countx`), { isError: q65.isError, notRewritten: !q65.text.includes(`${ids.sourceA}.countx`), text: q65.text.slice(0, 160) });

  // ---------- 汇总 ----------
  const failed = evidence.checks.filter((c) => !c.ok);
  evidence.ok = failed.length === 0;
  evidence.failed = failed.map((c) => c.id);
  writeFileSync(path.join(outDir, "fulltable-evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`evidence -> ${path.join(outDir, "fulltable-evidence.json")} ok=${evidence.ok} failed=${evidence.failed.join(",") || "(none)"}`);
  const report = [
    `# UAT-QAN G2 全表协议面跑次（REQ-030-113）`,
    ``,
    `| 项 | 值 |`,
    `|---|---|`,
    `| 日期 | ${evidence.date} |`,
    `| seed nonce | \`${seed.nonce}\`（marker \`${seed.marker}\`） |`,
    `| 环境 | 隔离栈 \`-p lucy-qan-uat\`（WebUI 56176／MCP 58881，Docker lean） |`,
    `| 范围 | QAN-02／04（04a／04b／04c 联接尝试）／06；01／03／05 由 Day-0 覆盖 |`,
    `| REMAINING | QAN-07（原生宿主）／QAN-08（Lane B 后＋MIP pr 档）／QAN-05.3（轮换并行） |`,
    `| 总判定 | **${evidence.ok ? "PASS" : `FAIL（失败：${evidence.failed.join("、")}）`}**（协议面；QAN-07／08 未跑前不构成整套判定） |`,
    ``,
    `## 逐项结果`,
    ``,
    `| 检查 | 结果 | 说明 |`,
    `|---|---|---|`,
    ...evidence.checks.map((c) => `| ${c.id} | ${c.ok ? "PASS" : "FAIL"} | ${JSON.stringify(c.detail).slice(0, 160)} |`),
    ``,
    `> 脱敏说明：tokens 只存 0600 tokens.json；本报告不含明文凭据与原始敏感参数。`,
    ``
  ].join("\n");
  writeFileSync(path.join(outDir, "runs", "2026-12-14-qan-fulltable.md"), report);
  console.log(`report -> ${path.join(outDir, "runs", "2026-12-14-qan-fulltable.md")}`);
  return evidence.ok ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((err) => { console.error(err); process.exitCode = 3; });
}
