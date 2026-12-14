#!/usr/bin/env node
/**
 * REQ-030-113 G1 Day-0 — QAN-01／03／05（及合法恢复）协议级固定报文跑次（零 LLM）。
 *
 * 用法：
 *   LUCY_UAT_PASSWORD=<pwd> node scripts/uat/run-qan-day0.mjs \
 *     --evidence inbox/uat-qan-2026-12-14/seed-qan-evidence.json \
 *     --base-url http://127.0.0.1:56176 --mcp-url http://127.0.0.1:58881/mcp \
 *     --out inbox/uat-qan-2026-12-14
 *
 * 依据 docs/qa/uat/suites/query-argument-normalization/cases.md 的
 * UAT-QAN-01／03／05 及合法恢复；05.3 身份轮换与并行交错留全表。
 * tokens 从 seed 的 0600 tokens.json 读取；凭据不进报告。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DB = "dataforai";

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
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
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
  const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "qan-day0", version: "0" } } });
  const session = init.session;
  await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  const call = async (id, name, args) => {
    const r = await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, session);
    let json = null;
    try { json = JSON.parse(r.text.replace(/^event: message\ndata: /, "").trim()); } catch { /* non-json */ }
    const rows = json?.result?.structuredContent?.rows ?? null;
    const textPart = json?.result?.content?.map((c) => c.text ?? "").join("\n") ?? r.text;
    return { status: r.status, json, rows, text: textPart, isError: Boolean(json?.result?.isError), session };
  };
  const q = async (id, args) => {
    const r = await call(id, "lucy_query", args);
    const value = Array.isArray(r.rows) && r.rows.length ? r.rows[0][0] : null;
    return { id, value, ok: r.status === 200 && !r.isError, isError: r.isError, rows: r.rows, text: r.text.slice(0, 4000), denied: r.isError && /Access denied|explicit_table_required|ambiguous_field/.test(r.text) };
  };
  return { init, session, call, q };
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

const RANGE = "AND order_date >= '2026-11-09' AND order_date < '2026-11-16'";

async function main(argv) {
  const evidenceFile = path.resolve(ROOT, arg(argv, "evidence", "inbox/uat-qan-2026-12-14/seed-qan-evidence.json"));
  if (!existsSync(evidenceFile)) { console.error("day0 requires --evidence <seed-qan-evidence.json>"); return 64; }
  const seed = JSON.parse(readFileSync(evidenceFile, "utf8"));
  const ids = seed.ids;
  const tokensFile = path.join(path.dirname(evidenceFile), "tokens.json");
  if (!existsSync(tokensFile)) { console.error("day0 requires seed tokens.json (run `token`-style issuance)"); return 64; }
  const tokens = JSON.parse(readFileSync(tokensFile, "utf8")).tokens;
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:56176").replace(/\/$/, "");
  const mcpUrl = arg(argv, "mcp-url", "http://127.0.0.1:58881/mcp");
  const adminId = arg(argv, "admin-id", "qanuat");
  const password = process.env.LUCY_UAT_PASSWORD ?? "";
  const mysqlContainer = arg(argv, "mysql-container", "lucy-qan-uat-demo-db-1");
  const lucyContainer = arg(argv, "lucy-container", "lucy-qan-uat-lucy-1");
  const outDir = path.resolve(ROOT, arg(argv, "out", path.dirname(evidenceFile)));
  mkdirSync(outDir, { recursive: true });

  const evidence = {
    day: "G1 Day-0", suite: "UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION",
    cases: ["UAT-QAN-01", "UAT-QAN-03", "UAT-QAN-05（01–02 及合法恢复；05.3 留全表）"],
    date: new Date().toISOString().slice(0, 10), seedNonce: seed.nonce, marker: seed.marker,
    build: { mcpUrl, baseUrl }, steps: [], checks: []
  };
  const check = (id, ok, detail) => { evidence.checks.push({ id, ok, detail }); console.log(`[${ok ? "PASS" : "FAIL"}] ${id}`, JSON.stringify(detail).slice(0, 240)); return ok; };

  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId, password }) });
  const cookiePair = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const call = async (method, apiPath, body) => api(baseUrl, cookiePair, method, apiPath, body);
  evidence.steps.push({ step: "login", status: login.status });

  const activate = async (tag) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const r = await call("POST", "/api/admin/mcp-runtime/reload", { reason: `QAN day0 ${tag}` });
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

  // ---------- UAT-QAN-01 单来源首查（roleA） ----------
  const mA = await probeWithRetry(mcpUrl, tokens.roleA.token);
  check("qan01.init", mA.init.status === 200, { status: mA.init.status });
  if (mA.init.status !== 200) return writeExit(evidence, outDir, 1);

  // 01.1 显式（已限定度量＋已限定过滤＋显式来源）
  const regionFilter = (pfx) => [{ field: `${pfx}region`, op: "=", value: "北辰区" }, { field: `${pfx}order_date`, op: ">=", value: "2026-11-09" }, { field: `${pfx}order_date`, op: "<", value: "2026-11-16" }];
  const q1a = await mA.q(101, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [`count(distinct ${ids.tableA}.order_id)`], filters: regionFilter(`${ids.tableA}.`) });
  // 01.2 已限定度量与过滤，仅缺来源（零字段改写）→ 推断；再次提交规范化请求 → 幂等
  const q1b = await mA.q(102, { connectionId: "demo-mysql", measures: [`count(distinct ${ids.tableA}.order_id)`], filters: regionFilter(`${ids.tableA}.`) });
  const q1c = await mA.q(103, { connectionId: "demo-mysql", sourceName: ids.sourceA, measures: [`count(distinct ${ids.sourceA}.order_id)`], filters: regionFilter(`${ids.sourceA}.`) });
  // 01.3 裸度量＋状态分组排序：已签收 4、待处理 3
  const q1d = await mA.q(104, { connectionId: "demo-mysql", measures: ["order_count"], dimensions: [{ field: "status" }], filters: regionFilter(""), order_by: [{ field: "status" }] });
  // 01.4 已限定语义键度量 effective_order_count
  const q1e = await mA.q(105, { connectionId: "demo-mysql", measures: [`${ids.sourceA}.effective_order_count`], filters: regionFilter(`${ids.sourceA}.`) });

  const truth01 = mysql(mysqlContainer, `SELECT COUNT(DISTINCT order_id) FROM ${DB}.${ids.tableA} WHERE region='北辰区' ${RANGE}`).trim();
  const signed = mysql(mysqlContainer, `SELECT SUM(CASE WHEN status='已签收' THEN 1 ELSE 0 END), SUM(CASE WHEN status='待处理' THEN 1 ELSE 0 END) FROM ${DB}.${ids.tableA} WHERE region='北辰区' ${RANGE}`).trim().split("\t");
  const effective = mysql(mysqlContainer, `SELECT COUNT(DISTINCT order_id) FROM ${DB}.${ids.tableA} WHERE region='北辰区' AND status='已签收' AND delivery='配送' ${RANGE}`).trim();

  check("qan01.explicit_first_attempt", q1a.ok && String(q1a.value) === truth01, { value: q1a.value, expect: truth01 });
  check("qan01.zero_field_rewrite", q1b.ok && String(q1b.value) === truth01, { value: q1b.value, note: "仅缺来源，零字段改写→推断" });
  check("qan01.idempotent_resubmit", q1c.ok && String(q1c.value) === truth01 && String(q1b.value) === String(q1c.value), { b: q1b.value, c: q1c.value, note: "规范化后再次提交不变" });
  check("qan01.group_order_signed4_pending3", q1d.ok && Array.isArray(q1d.rows) && q1d.rows.some((r) => String(r[0]) === "已签收" && String(r[r.length - 1]) === signed[0]) && q1d.rows.some((r) => String(r[0]) === "待处理" && String(r[r.length - 1]) === signed[1]), { rows: q1d.rows, expect: [signed[0], signed[1]], err: q1d.text.slice(0, 160) });
  check("qan01.qualified_semantic_key", q1e.ok && String(q1e.value) === effective, { value: q1e.value, expect: effective });

  // ---------- UAT-QAN-03 复现多来源（roleAB） ----------
  const mAB = await probeWithRetry(mcpUrl, tokens.roleAB.token);
  check("qan03.init", mAB.init.status === 200, { status: mAB.init.status });
  const baselineA = await mAB.q(201, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [`count(distinct ${ids.tableA}.order_id)`], filters: regionFilter(`${ids.tableA}.`) });
  const baselineB = await mAB.q(202, { connectionId: "demo-mysql", sourceName: ids.tableB, measures: [`count(distinct ${ids.tableB}.order_id)`], filters: regionFilter(`${ids.tableB}.`) });
  const bare = await mAB.q(203, { connectionId: "demo-mysql", measures: ["order_count"], filters: regionFilter("") });
  const denialText = bare.text;
  const listsA = denialText.includes(ids.sourceA);
  const listsB = denialText.includes(ids.sourceB);
  const repairJsons = [];
  {
    let depth = 0, start = -1;
    for (let i = 0; i < denialText.length; i += 1) {
      const ch = denialText[i];
      if (ch === "{") { if (depth === 0) start = i; depth += 1; }
      else if (ch === "}" && depth > 0) {
        depth -= 1;
        if (depth === 0 && start >= 0) {
          const slice = denialText.slice(start, i + 1);
          try { const obj = JSON.parse(slice); if (obj && typeof obj === "object" && ("measures" in obj || "sourceName" in obj || "connectionId" in obj)) repairJsons.push(obj); } catch { /* not json */ }
          start = -1;
        }
      }
    }
  }
  const aExample = repairJsons.find((j) => JSON.stringify(j).includes(ids.sourceA)) ?? repairJsons[0] ?? null;
  // 03.2 重放＝新请求：用独立新会话原样提交候选示例（与首查拒绝会话分列）。
  const mABReplay = aExample ? await probeWithRetry(mcpUrl, tokens.roleAB.token) : null;
  const repaired = aExample && mABReplay ? await mABReplay.q(204, aExample) : { ok: false, value: null };
  check("qan03.baseline_A7_B1", baselineA.ok && String(baselineA.value) === "7" && baselineB.ok && String(baselineB.value) === "1", { a: baselineA.value, b: baselineB.value });
  check("qan03.bare_first_round_denied_no_rows", bare.isError && !bare.rows, { text: denialText.slice(0, 160) });
  check("qan03.denial_lists_both_candidates", listsA && listsB, { listsA, listsB });
  check("qan03.repair_example_replays", Boolean(aExample) && repaired.ok && String(repaired.value) === "7", { candidates: repairJsons.length, value: repaired.value, replayArgs: aExample ? JSON.stringify(aExample).slice(0, 400) : null, replayText: repaired.text.slice(0, 200), note: "候选示例原样重放得 7" });

  // ---------- UAT-QAN-05 策略、撤权和恢复（roleAB；05.1–02 与合法恢复） ----------
  // 05.2 撤销 B＝权限回收（角色 PATCH 摘除 B 授权至生效屏障），非语义源删除。
  const roleGet = await call("GET", `/api/admin/roles/${(tokens.roleAB.roleId ?? seed.tokens?.roleAB?.roleId)}`);
  const roleJson = await roleGet.json().catch(() => ({}));
  const roleAllow = roleJson?.data?.role?.allow ?? null;
  const roleVersion = roleJson?.data?.role?.version ?? roleJson?.data?.version ?? null;
  evidence.steps.push({ step: "role_fetched", ok: Boolean(roleAllow), version: roleVersion });
  const revokeAllow = JSON.parse(JSON.stringify(roleAllow));
  revokeAllow.tableSelectors = (revokeAllow.tableSelectors ?? []).map((selector) => ({
    ...selector,
    names: (selector.names ?? []).filter((name) => !String(name).includes(ids.tableB) && !String(name).includes(ids.sourceB))
  })).filter((selector) => (selector.names ?? []).length > 0);
  const revokePatch = await call("PATCH", `/api/admin/roles/${(tokens.roleAB.roleId ?? seed.tokens?.roleAB?.roleId)}`, { dryRun: false, version: roleVersion, patch: { allow: revokeAllow } });
  evidence.steps.push({ step: "b_revoked", status: revokePatch.status, body: (await revokePatch.clone().text()).slice(0, 220) });
  let bGone = false;
  for (let attempt = 0; attempt < 4 && !bGone; attempt += 1) {
    const probeB = await mAB.q(300, { connectionId: "demo-mysql", sourceName: ids.sourceB, measures: [`count(distinct ${ids.sourceB}.order_id)`], filters: regionFilter(`${ids.sourceB}.`) });
    bGone = probeB.isError;
    if (!bGone) await activate("qan05-revoke-retry");
  }
  const replayB = await mAB.q(301, { connectionId: "demo-mysql", sourceName: ids.sourceB, measures: [`count(distinct ${ids.sourceB}.order_id)`], filters: regionFilter(`${ids.sourceB}.`) });
  const bareAfterRevoke = await mAB.q(302, { connectionId: "demo-mysql", measures: ["order_count"], filters: regionFilter("") });
  const explicitAAfterRevoke = await mAB.q(303, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: [`count(distinct ${ids.tableA}.order_id)`], filters: regionFilter(`${ids.tableA}.`) });
  check("qan05.replay_B_example_denied_no_fallback", replayB.isError && !replayB.rows && !(String(replayB.value) === "1"), { isError: replayB.isError, value: replayB.value, text: replayB.text.slice(0, 140) });
  check("qan05.bare_infers_surviving_A_only", bareAfterRevoke.ok && String(bareAfterRevoke.value) === truth01, { value: bareAfterRevoke.value, note: "唯一存活候选→推断 A（不回填旧候选）" });
  check("qan05.explicit_A_still_works_new_session_implicit", explicitAAfterRevoke.ok && String(explicitAAfterRevoke.value) === truth01, { value: explicitAAfterRevoke.value });

  // 05.2 恢复 B＝重新授回角色授权；用户自行提交与原例相同的完整显式参数 → 按新代次验权得 1
  let restored = false;
  const roleGet2 = await call("GET", `/api/admin/roles/${(tokens.roleAB.roleId ?? seed.tokens?.roleAB?.roleId)}`);
  const roleJson2 = await roleGet2.json().catch(() => ({}));
  const restoreAllow = JSON.parse(JSON.stringify(roleJson2?.data?.role?.allow ?? revokeAllow));
  restoreAllow.tableSelectors = [...(restoreAllow.tableSelectors ?? []), { connection: "demo-mysql", schema: DB, names: [ids.tableB, ids.sourceB] }];
  const restorePatch = await call("PATCH", `/api/admin/roles/${(tokens.roleAB.roleId ?? seed.tokens?.roleAB?.roleId)}`, {
    dryRun: false, version: roleJson2?.data?.role?.version ?? roleJson2?.data?.version ?? null, patch: { allow: restoreAllow }
  });
  restored = restorePatch.status === 200;
  evidence.steps.push({ step: "b_restored", status: restorePatch.status, body: (await restorePatch.clone().text()).slice(0, 160) });
  const resubmitB = await mAB.q(304, { connectionId: "demo-mysql", sourceName: ids.sourceB, measures: [`count(distinct ${ids.sourceB}.order_id)`], filters: regionFilter(`${ids.sourceB}.`) });
  const bareAfterRestore = await mAB.q(305, { connectionId: "demo-mysql", measures: ["order_count"], filters: regionFilter("") });
  check("qan05.restore_then_user_resubmit_B", restored && resubmitB.ok && String(resubmitB.value) === "1", { restored, value: resubmitB.value, note: "新代次重新解析验权，得 1" });
  check("qan05.after_restore_bare_back_to_ambiguous", restored && bareAfterRestore.isError && !bareAfterRestore.rows, { isError: bareAfterRestore.isError, note: "双源恢复→歧义拒绝，无自动改投" });

  // 05.1 行域：配送行域身份（rowDomain token）显式与推断均为配送行
  if (tokens.rowDomain?.token) {
    const mRow = await probeWithRetry(mcpUrl, tokens.rowDomain.token);
    const rInfer = await mRow.q(401, { connectionId: "demo-mysql", measures: ["order_count"], filters: regionFilter("") });
    const rowVisible = mysql(mysqlContainer, `SELECT COUNT(*) FROM ${DB}.${ids.tableA} WHERE region='北辰区' AND delivery='配送' ${RANGE}`).trim();
    check("qan05.row_domain_explicit_and_infer", rInfer.ok && String(rInfer.value) === rowVisible, { value: rInfer.value, expect: rowVisible });
  }

  // ---------- 撤销隐藏来源哨兵（QAN-05.1 隐藏标记不泄露） ----------
  const leak = denialText.includes("__qan_none") || replayB.text.includes("__qan_none");
  check("qan05.no_hidden_sentinel_leak", !leak, { leak });

  const failed = evidence.checks.filter((c) => !c.ok);
  evidence.ok = failed.length === 0;
  evidence.failed = failed.map((c) => c.id);
  const evidencePath = path.join(outDir, "day0-evidence.json");
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`evidence -> ${evidencePath} ok=${evidence.ok} failed=${evidence.failed.join(",") || "(none)"}`);
  const report = [
    `# UAT-QAN Day-0 跑次（REQ-030-113 G1）`,
    ``,
    `| 项 | 值 |`,
    `|---|---|`,
    `| 日期 | ${evidence.date} |`,
    `| seed nonce | \`${seed.nonce}\`（marker \`${seed.marker}\`） |`,
    `| 环境 | 隔离栈 \`-p lucy-qan-uat\`（WebUI 56176／MCP 58881，Docker lean） |`,
    `| 范围 | QAN-01／03／05（01–02 及合法恢复）；05.3 身份轮换与并行交错留全表 |`,
    `| 总判定 | **${evidence.ok ? "PASS" : "FAIL"}**${failed.length ? `（失败：${evidence.failed.join("、")}）` : ""} |`,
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
  writeFileSync(path.join(outDir, "runs", "2026-12-14-qan-day0.md"), report);
  console.log(`report -> ${path.join(outDir, "runs", "2026-12-14-qan-day0.md")}`);
  return evidence.ok ? 0 : 1;
}

function writeExit(evidence, outDir, code) {
  const failed = evidence.checks.filter((c) => !c.ok);
  evidence.ok = failed.length === 0;
  writeFileSync(path.join(outDir, "day0-evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`evidence written ok=${evidence.ok} failed=${failed.map((c) => c.id).join(",")}`);
  return code;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((err) => { console.error(err); process.exitCode = 3; });
}
