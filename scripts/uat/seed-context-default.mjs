#!/usr/bin/env node
/**
 * UAT-CTX-DEFAULT 默认组夹具播种／清理（P1-77／REQ-030-098 Plan P0-5）。
 *
 * 全部走产品 Admin API（禁止写 tracked wiki/、skills/）；MySQL 合成表经容器内
 * mysql 客户端写入。每步失败不中断，错误计入 evidence.steps；`--strict` 时遇错退出 1。
 *
 * 用法：
 *   LUCY_UAT_PASSWORD=<pwd> node scripts/uat/seed-context-default.mjs seed \
 *     --base-url http://127.0.0.1:55176 --admin-id xingchen \
 *     --mysql-container compose-demo-db-1 --out inbox/uat-ctx-default-<date>
 *   LUCY_UAT_PASSWORD=<pwd> node scripts/uat/seed-context-default.mjs token \
 *     --base-url http://127.0.0.1:55176 --admin-id xingchen \
 *     --evidence inbox/uat-ctx-default-<date>/seed-default-evidence.json
 *   node scripts/uat/seed-context-default.mjs cleanup --evidence <file>
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseDocument } from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MYSQL_CONTAINER = "compose-demo-db-1";
const LUCY_CONTAINER = "compose-lucy-1";
const DB = "dataforai";

const arg = (argv, name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

function nonce() { return Math.random().toString(16).slice(2, 10); }

async function api(baseUrl, cookiePair, method, api, body) {
  const headers = body === undefined ? { cookie: cookiePair } : { "content-type": "application/json", cookie: cookiePair };
  return fetch(`${baseUrl}${api}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
}

function mysql(container, sql) {
  const pwd = execFileSync("docker", ["exec", container, "printenv", "MYSQL_ROOT_PASSWORD"], { encoding: "utf8" }).trim();
  return execFileSync("docker", ["exec", container, "sh", "-c",
    `mysql --default-character-set=utf8mb4 -uroot -p'${pwd}' ${DB} -N -e ${JSON.stringify(sql)} 2>/dev/null`], { encoding: "utf8", timeout: 30_000 });
}

const ORDERS = [
  ["o-1", "北辰区", "2026-11-09", "已签收", "配送"],
  ["o-2", "北辰区", "2026-11-10", "已签收", "配送"],
  ["o-3", "北辰区", "2026-11-10", "已签收", "自提"],
  ["o-4", "北辰区", "2026-11-11", "待处理", "配送"],
  ["o-5", "北辰区", "2026-11-12", "待处理", "配送"],
  ["o-6", "北辰区", "2026-11-12", "待处理", "自提"],
  ["o-7", "北辰区", "2026-11-13", "已签收", "自提"],
  ["o-8", "北辰区", "2026-11-20", "已签收", "配送"],
  ["o-9", "南开区", "2026-11-12", "待处理", "配送"]
];

function fixtureSql(table) {
  const rows = ORDERS.map((r) => `('${r[0]}','${r[1]}','${r[2]}','${r[3]}','${r[4]}')`).join(",");
  return [
    `DROP TABLE IF EXISTS ${table};`,
    `CREATE TABLE ${table} (order_id VARCHAR(32) PRIMARY KEY, region VARCHAR(32), order_date DATE, status VARCHAR(16), delivery VARCHAR(16));`,
    `INSERT INTO ${table} (order_id,region,order_date,status,delivery) VALUES ${rows};`,
    `SELECT COUNT(*) FROM ${table} WHERE region='北辰区' AND order_date>='2026-11-09' AND order_date<'2026-11-16';`,
    `SELECT COUNT(*) FROM ${table} WHERE region='北辰区' AND status='已签收' AND delivery='配送' AND order_date>='2026-11-09' AND order_date<'2026-11-16';`,
    `SELECT COUNT(*) FROM ${table} WHERE region='北辰区' AND status='待处理' AND order_date>='2026-11-09' AND order_date<'2026-11-16';`
  ].join("\n");
}

function manifestColumns(showColumnsOut) {
  const typeOf = (t) =>
    /^(tinyint|smallint|mediumint|bigint|int|decimal|numeric|float|double)/i.test(t) ? "number"
      : /^(date|datetime|timestamp|year)/i.test(t) ? "time" : "string";
  return showColumnsOut.trim().split("\n").filter(Boolean).map((line) => {
    const [field, type, nullable, key] = line.split("\t");
    const col = { name: field, type: typeOf(type), nullable: nullable === "YES" };
    if (key === "PRI") col.pk = true;
    return col;
  });
}

function semanticYaml(source, table = source) {
  return [
    `name: ${source}`,
    `table: ${DB}.${table}`,
    "grain:",
    "  - order_id",
    "columns:",
    "  - name: order_id",
    "    type: string",
    "  - name: region",
    "    type: string",
    "  - name: order_date",
    "    type: time",
    "  - name: status",
    "    type: string",
    "  - name: delivery",
    "    type: string",
    "  - name: order_month",
    "    type: time",
    "    role: time",
    "    expr: DATE_FORMAT(order_date, '%Y-%m')",
    "    descriptions:",
    "      db: 订单月",
    "      ai: Year-month extracted from order_date.",
    "measures:",
    "  - name: order_count",
    "    expr: count(distinct order_id)",
    "    description: 订单数（含全部状态）。",
    "  - name: effective_order_count",
    "    expr: count(distinct case when status = '已签收' and delivery = '配送' then order_id end)",
    "    description: 有效订单＝已签收且配送（北辰区履约口径，语义度量定义；自提不算）。"
  ].join("\n");
}

const WIKI_CONTENT = (marker) => [
  "# 有效订单口径（北辰区履约）",
  "",
  "有效订单：`status = '已签收'` 且 `delivery = '配送'`（两个条件同时满足；自提（delivery='自提'）不算有效订单）。",
  "",
  `当次标记：${marker}`,
  ""
].join("\n");

const SKILL_BACKLOG = (marker) => [
  "# 积压晨检规程",
  "",
  "统计待处理订单；达到 3 笔即转履约专员复核。",
  "",
  `当次标记：${marker}`,
  ""
].join("\n");

const SKILL_REPORT = (marker) => [
  "# 履约晨报规程",
  "",
  "按有效订单口径计算：待处理订单数 ÷ 有效订单数；比值大于 1 即列入优先复核。",
  "",
  `当次标记：${marker}`,
  ""
].join("\n");

async function probeMcp(mcpUrl, token) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  const rpc = async (body, session) => {
    const r = await fetch(mcpUrl, { method: "POST", headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, session: r.headers.get("mcp-session-id") };
  };
  const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "seed-default", version: "0" } } });
  const session = init.session;
  await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  const call = async (id, name, args) => {
    const r = await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, session);
    let json = null;
    try { json = JSON.parse(r.text.replace(/^event: message\ndata: /, "").trim()); } catch { /* non-json */ }
    const textPart = json?.result?.content?.map((c) => c.text ?? "").join("\n") ?? r.text;
    return { status: r.status, json, text: textPart };
  };
  const q = async (id, args) => {
    const r = await call(id, "lucy_query", { connectionId: "demo-mysql", sourceName: undefined, ...args });
    const rows = r.json?.result?.structuredContent?.rows ?? null;
    const value = Array.isArray(rows) && rows.length ? rows[0][0] : null;
    return { value, text: r.text.slice(0, 200), ok: r.status === 200 && !r.json?.result?.isError };
  };
  return { init, session, call, q };
}

async function probeWithRetry(mcpUrl, token, attempts = 4) {
  for (let i = 0; i < attempts; i += 1) {
    const mcp = await probeMcp(mcpUrl, token);
    if (mcp.init.status === 200) return mcp;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return probeMcp(mcpUrl, token);
}

async function seed(argv) {
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:55176").replace(/\/$/, "");
  const adminId = arg(argv, "admin-id", "xingchen");
  const password = process.env.LUCY_UAT_PASSWORD ?? "";
  const mysqlContainer = arg(argv, "mysql-container", MYSQL_CONTAINER);
  const lucyContainer = arg(argv, "lucy-container", LUCY_CONTAINER);
  const outDir = path.resolve(ROOT, arg(argv, "out", `inbox/uat-ctx-default-${new Date().toISOString().slice(0, 10)}`));
  const strict = argv.includes("--strict");
  const n = nonce();
  const ids = {
    role: `uat-ctxd-${n}`, agent: `ucda-${n}`, table: `uat_ctx_orders_${n}`, source: `uat_ctx_orders_${n}`,
    wikiKey: `uat-ctx-default-wiki-${n}.md`, skillBacklog: `skill-morning-${n}`, skillReport: `skill-report-${n}`, skillDomain: "uat-ctx",
    role5: `uat-ctxd5-${n}`, agent5: `ucda5-${n}`, table5: `uat_ctx_orders5_${n}`, source5: `uat_ctx_orders5_${n}`,
    table6: `uat_ctx_orders6_${n}`, source6: `uat_ctx_orders6_${n}`,
    role6: `uat-ctxd6-${n}`, agent6: `ucda6-${n}`,
    role6a: `uat-ctxd6a-${n}`, agent6a: `ucda6a-${n}`,
    role6b: `uat-ctxd6b-${n}`, agent6b: `ucda6b-${n}`,
    role6c: `uat-ctxd6c-${n}`, agent6c: `ucda6c-${n}`,
    role6d: `uat-ctxd6d-${n}`, agent6d: `ucda6d-${n}`,
    role6e: `uat-ctxd6e-${n}`, agent6e: `ucda6e-${n}`,
    wiki06Fail: `uat-ctx-wiki-06c-${n}.md`, wiki06a: `uat-ctx-wiki-06d-a-${n}.md`, wiki06b: `uat-ctx-wiki-06d-b-${n}.md`
  };
  const marker = `UAT-CTXD-${n}`;
  const evidence = { suiteId: "UAT-SUITE-CONTEXT-CONTENT", group: "默认使用业务上下文", date: new Date().toISOString().slice(0, 10), nonce: n, ids, marker, steps: [] };
  mkdirSync(outDir, { recursive: true });
  const step = (name, data) => { evidence.steps.push({ step: name, ...data }); console.log(`[${name}]`, JSON.stringify(data).slice(0, 220)); return data; };

  const health = await fetch(`${baseUrl}/api/health`);
  step("health", { status: health.status });
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId, password }) });
  const cookiePair = (login.headers.get("set-cookie") ?? "").split(";")[0];
  step("login", { status: login.status, ok: login.ok });
  const call = async (method, apiPath, body) => api(baseUrl, cookiePair, method, apiPath, body);
  // 语义层发布后必须先让执行层确认装载，否则问数面会以「新口径尚未装载」拒绝查询。
  const activate = async () => {
    // Semantic activation can race the execution-layer reload: the release
    // records `retry_failed` and a 60s cooldown applies. Retry until the stale
    // store is empty (or 4 attempts) so the role/PATCH and probes see the source.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const r = await call("POST", "/api/admin/mcp-runtime/reload", { reason: "UAT ctx-default seed semantic activation" });
      await r.text();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const status = await call("GET", "/api/admin/semantic-execution/status");
      const statusJson = await status.json().catch(() => ({}));
      const stale = statusJson?.data?.staleSources ?? [];
      if (stale.length === 0) {
        step("semantic_activate", { status: r.status, staleCount: 0, attempt: attempt + 1 });
        return;
      }
      for (const item of stale) {
        const retry = await call("POST", `/api/semantic-assets/releases/${item.releaseId}/retry-semantic-execution`);
        await retry.text();
      }
      await new Promise((resolve) => setTimeout(resolve, 61_000));
    }
    step("semantic_activate", { stale: "still_present" });
  };

  try {
    const sql = fixtureSql(ids.table);
    const out = mysql(mysqlContainer, sql).trim().split("\n");
    const counts = out.map((x) => Number(x)).filter((x) => Number.isFinite(x)).slice(-3);
    evidence.mysql = { table: `${DB}.${ids.table}`, rowCount: 9, counts, expect: [7, 2, 3] };
    step("mysql_fixture", { counts, expect: [7, 2, 3] });
  } catch (error) { step("mysql_fixture", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  try {
    const contentRoot = execFileSync("docker", ["exec", lucyContainer, "printenv", "LUCY_CONTENT_ROOT"], { encoding: "utf8" }).trim().replace(/\/$/, "");
    const manifestPath = `${contentRoot}/semantic-layer/demo-mysql/_schema/${DB}.yaml`;
    const existing = execFileSync("docker", ["exec", lucyContainer, "cat", manifestPath], { encoding: "utf8" });
    const doc = parseDocument(existing);
    doc.setIn(["tables", ids.table], { table: `${DB}.${ids.table}`, columns: manifestColumns(mysql(mysqlContainer, `SHOW COLUMNS FROM ${ids.table};`)) });
    const asset = { connectionId: "demo-mysql", schema: DB, assetKind: "schema_manifest", filename: `${DB}.yaml`, content: String(doc) };
    const validateAsset = await call("POST", "/api/catalog/assets/validate", asset);
    step("catalog_validate", { status: validateAsset.status, body: (await validateAsset.text()).slice(0, 220) });
    const upload = await call("POST", "/api/catalog/assets/upload", { ...asset, confirmOverwrite: true });
    evidence.catalog = { manifestPath, sha256: createHash("sha256").update(asset.content).digest("hex").slice(0, 12) };
    step("catalog_upload", { status: upload.status, body: (await upload.text()).slice(0, 300) });
  } catch (error) { step("catalog_upload", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }



  const validate = await call("POST", "/api/semantic-assets/validate", { files: [{ filename: `${ids.source}.yaml`, content: semanticYaml(ids.source, ids.table) }] });
  const validateText = await validate.text();
  let validateBody = {}; try { validateBody = JSON.parse(validateText); } catch { /* non-json */ }
  const validationId = validateBody?.data?.validationId ?? validateBody?.validationId ?? null;
  step("semantic_validate", { status: validate.status, validationId, errors: validateBody?.data?.errors ?? null });
  if (validationId) {
    const publish = await call("POST", "/api/semantic-assets/publish", { validationId, confirmOverwrite: true, allowManifestShadow: true });
    const publishText = await publish.clone().text();
  let publishBody = {}; try { publishBody = JSON.parse(publishText); } catch { /* non-json */ }
    evidence.release = publishBody?.data?.release ?? publishBody?.release ?? null;
    step("semantic_publish", { status: publish.status, body: (await publish.text()).slice(0, 500) });
    await activate();
  }

  const conns = await call("GET", "/api/connections");
  const connsJson = await conns.json().catch(() => ({}));
  const demoConn = (connsJson?.data?.connections ?? []).find((c) => c?.id === "demo-mysql");
  const preEnabled = Array.isArray(demoConn?.enabledTables) ? demoConn.enabledTables : [];
  evidence.preEnabledTables = preEnabled;

  const enabled = await call("PUT", "/api/connections/demo-mysql/enabled-tables", { dryRun: false, enabledTables: [...preEnabled.filter((t) => t !== `${DB}.${ids.table}`), `${DB}.${ids.table}`] });
  step("enabled_tables", { status: enabled.status, body: (await enabled.text()).slice(0, 160) });

  const refRole = await call("GET", "/api/admin/roles/demo_readonly");
  const refAllow = (await refRole.json().catch(() => ({})))?.data?.role?.allow ?? {};
  const allow = structuredClone(refAllow);
  allow.tableSelectors = [{ connection: "demo-mysql", schema: DB, names: [...new Set([ids.table, ids.source])] }];
  const created = await call("POST", "/api/admin/roles", { dryRun: false, roleId: ids.role, role: { description: `UAT ctx-default ask role ${n}`, allow } });
  step("role", { status: created.status, body: (await created.text()).slice(0, 200) });

  const agent = await call("POST", "/api/admin/agents", { dryRun: false, agent: { id: ids.agent, name: `UAT ctx-default ${n}`, note: `seed-default ${marker}`, roles: [ids.role] } });
  step("agent", { status: agent.status });

  const tokenResp = await call("POST", `/api/admin/agents/${ids.agent}/tokens`, { label: `seed-default-${n}`, expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10) });
  const tokenText = await tokenResp.text();
  let tokenBody = {}; try { tokenBody = JSON.parse(tokenText); } catch { /* non-json */ }
  const token = tokenBody?.data?.token ?? tokenBody?.data?.secret ?? tokenBody?.token ?? null;
  evidence.tokenFp = token ? createHash("sha256").update(String(token)).digest("hex").slice(0, 12) : null;
  step("token", { status: tokenResp.status, body: tokenText.slice(0, 300), hasToken: Boolean(token) });

  const wikiWrite = await call("PUT", `/api/wiki/${ids.wikiKey}`, { dryRun: false, frontmatter: { title: "有效订单口径（北辰区履约）" }, content: WIKI_CONTENT(marker) });
  const wikiText = await wikiWrite.text();
  step("wiki_put", { status: wikiWrite.status, body: wikiText.slice(0, 260) });
  const pageGet = await call("GET", `/api/wiki/${encodeURIComponent(ids.wikiKey)}`);
  const pageJson = await pageGet.json().catch(() => ({}));
  const wikiVersion = pageJson?.data?.file_version ?? null;
  const preview = await call("POST", `/api/wiki/${ids.wikiKey}/access/preview`, { allowed_roles: [ids.role], expected_version: wikiVersion });
  const previewJson = await preview.json().catch(() => ({}));
  const wikiDigest = previewJson?.data?.preview_digest ?? null;
  const wikiAccess = await call("PUT", `/api/wiki/${ids.wikiKey}/access`, { allowed_roles: [ids.role], expected_version: wikiVersion, preview_digest: wikiDigest });
  step("wiki_access", { status: wikiAccess.status, body: (await wikiAccess.text()).slice(0, 160), hadVersion: Boolean(wikiVersion), hadDigest: Boolean(wikiDigest) });

  for (const [key, title, trigger, content] of [
    [ids.skillBacklog, "积压晨检规程", `UAT-CTX-DEFAULT-03 积压晨检`, SKILL_BACKLOG(marker)],
    [ids.skillReport, "履约晨报规程", `UAT-CTX-DEFAULT-04 履约晨报`, SKILL_REPORT(marker)]
  ]) {
    const r = await call("POST", "/api/skills", { name: key, domain: ids.skillDomain, title, status: "published", roles_allowed: [ids.role], triggers: [trigger], content });
    step(`skill_${key}`, { status: r.status, body: (await r.text()).slice(0, 160) });
  }

  if (token) {
    const mcp = await probeWithRetry(arg(argv, "mcp-url", "http://127.0.0.1:57881/mcp"), token);
    const tools = await mcp.call(10, "tools/list", {});
    evidence.probes = { init: mcp.init.status, toolsStatus: tools.status, hasQuery: tools.text.includes("lucy_query") };
    if (evidence.probes.hasQuery) {
      evidence.probes.all = await mcp.q(11, { sourceName: ids.table, filters: [{ field: `${ids.table}.region`, op: "=", value: "北辰区" }], measures: [{ expr: `count(distinct ${ids.table}.order_id)`, name: "cnt" }] });
      if (!evidence.probes.all.ok) {
        evidence.probes.overlayMeasure = await mcp.q(13, { filters: [{ field: "region", op: "=", value: "北辰区" }], measures: [`${ids.source}.order_count`] });
      }
      evidence.probes.wikiRead = await mcp.call(12, "wiki_read", { key: ids.wikiKey });
      evidence.probes.wikiMarker = evidence.probes.wikiRead.text.includes(marker);
      const skillBodies = {};
      for (const [depId, skillName] of [["skill:backlog-morning-check", ids.skillBacklog], ["skill:fulfilment-morning-brief", ids.skillReport]]) {
        const read = await mcp.call(13, "lucy_skill_read", { skill_name: `lucy-skill://${ids.skillDomain}/${skillName}` });
        skillBodies[depId] = read.text;
      }
      evidence.fingerprints = {
        "wiki:effective-order": createHash("sha256").update(String(evidence.probes.wikiRead.text ?? "")).digest("hex"),
        "skill:backlog-morning-check": createHash("sha256").update(String(skillBodies["skill:backlog-morning-check"] ?? "")).digest("hex"),
        "skill:fulfilment-morning-brief": createHash("sha256").update(String(skillBodies["skill:fulfilment-morning-brief"] ?? "")).digest("hex")
      };
    }
    step("probes", { ...evidence.probes, wikiRead: undefined, all: undefined });
  }

  // ---------- G-C：05 已治理直通（独立临时角色＋独立 Source，口径写入语义度量描述） ----------
  try {
    const out50 = mysql(mysqlContainer, fixtureSql(ids.table5)).trim().split("\n");
    const counts5 = out50.map((x) => Number(x)).filter((x) => Number.isFinite(x)).slice(-3);
    step("mysql_fixture_05", { counts: counts5, expect: [7, 2, 3] });
    const contentRoot = execFileSync("docker", ["exec", lucyContainer, "printenv", "LUCY_CONTENT_ROOT"], { encoding: "utf8" }).trim().replace(/\/$/, "");
    const manifestPath = `${contentRoot}/semantic-layer/demo-mysql/_schema/${DB}.yaml`;
    const doc5 = parseDocument(execFileSync("docker", ["exec", lucyContainer, "cat", manifestPath], { encoding: "utf8" }));
    doc5.setIn(["tables", ids.table5], { table: `${DB}.${ids.table5}`, columns: manifestColumns(mysql(mysqlContainer, `SHOW COLUMNS FROM ${ids.table5};`)) });
    const up5 = await call("POST", "/api/catalog/assets/upload", { connectionId: "demo-mysql", schema: DB, assetKind: "schema_manifest", filename: `${DB}.yaml`, content: String(doc5), confirmOverwrite: true });
    step("catalog_upload_05", { status: up5.status, body: (await up5.text()).slice(0, 200) });
    for (let i = 0; i < 10; i += 1) {
      const tables = await call("GET", "/api/connections/demo-mysql/tables");
      const tablesText = await tables.text();
      if (tablesText.includes(ids.table5)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const yaml5 = [
      `name: ${ids.source5}`,
      `table: ${DB}.${ids.table5}`,
      "grain:",
      "  - order_id",
      "columns:",
      "  - name: order_id",
      "    type: string",
      "  - name: region",
      "    type: string",
      "  - name: order_date",
      "    type: time",
      "  - name: status",
      "    type: string",
      "  - name: delivery",
      "    type: string",
      "  - name: order_month",
      "    type: time",
      "    role: time",
      "    expr: DATE_FORMAT(order_date, '%Y-%m')",
      "    descriptions:",
      "      db: 订单月",
      "      ai: Year-month extracted from order_date.",
      "measures:",
      "  - name: effective_order_count",
      "    expr: count(distinct case when status = '已签收' and delivery = '配送' then order_id end)",
      "    description: 有效订单＝已签收且配送（北辰区履约口径，语义度量定义）。"
    ].join("\n");
    let p5Status = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const v5 = await call("POST", "/api/semantic-assets/validate", { files: [{ filename: `${ids.source5}.yaml`, content: yaml5 }] });
      const v5Json = await v5.json().catch(() => ({}));
      step(`semantic_validate_05_r${attempt + 1}`, { status: v5.status, validationId: v5Json?.data?.validationId ?? null, errors: v5Json?.data?.errors ?? null });
      if (!v5Json?.data?.validationId) break;
      const p5 = await call("POST", "/api/semantic-assets/publish", { validationId: v5Json.data.validationId, confirmOverwrite: true, allowManifestShadow: true });
      p5Status = p5.status;
      const p5Text = await p5.text();
      step(`semantic_publish_05_r${attempt + 1}`, { status: p5.status, body: p5Text.slice(0, 220) });
      if (p5.status === 200) { await activate(); break; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    const conns5 = await call("GET", "/api/connections");
    const conns5Json = await conns5.json().catch(() => ({}));
    const curEnabled5 = (conns5Json?.data?.connections ?? []).find((c) => c?.id === "demo-mysql")?.enabledTables ?? [];
    const enabled5 = await call("PUT", "/api/connections/demo-mysql/enabled-tables", { dryRun: false, enabledTables: [...new Set([...curEnabled5, `${DB}.${ids.table5}`])] });
    step("enabled_tables_05", { status: enabled5.status });
    const allow5 = { connections: ["demo-mysql"], tableSelectors: [{ connection: "demo-mysql", schema: DB, names: [ids.table5, ids.source5] }], tools: ["lucy_catalog", "lucy_query", "lucy_read_source"] };
    let r5 = await call("POST", "/api/admin/roles", { dryRun: false, roleId: ids.role5, role: { description: `UAT ctx-default 05 governed direct-pass ${n}`, allow: allow5 } });
    if (r5.status !== 200) { await new Promise((r) => setTimeout(r, 1500)); r5 = await call("POST", "/api/admin/roles", { dryRun: false, roleId: ids.role5, role: { description: `UAT ctx-default 05 governed direct-pass ${n}`, allow: allow5 } }); }
    step("role_05", { status: r5.status, body: (await r5.text()).slice(0, 220) });
    const a5 = await call("POST", "/api/admin/agents", { dryRun: false, agent: { id: ids.agent5, name: `UAT ctx-default 05 ${n}`, note: marker, roles: [ids.role5] } });
    step("agent_05", { status: a5.status, body: (await a5.text()).slice(0, 220) });
    const t5 = await call("POST", `/api/admin/agents/${ids.agent5}/tokens`, { label: `seed-default-05-${n}`, expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10) });
    const t5Json = await t5.json().catch(() => ({}));
    const token5 = t5Json?.data?.token ?? null;
    evidence.tokenFp5 = token5 ? createHash("sha256").update(String(token5)).digest("hex").slice(0, 12) : null;
    step("token_05", { status: t5.status, hasToken: Boolean(token5) });
    if (token5) {
      const mcp5 = await probeWithRetry(arg(argv, "mcp-url", "http://127.0.0.1:57881/mcp"), token5);
      evidence.probes05 = {
        init: mcp5.init.status,
        effective: await mcp5.q(30, { sourceName: ids.table5, filters: [{ field: `${ids.table5}.status`, op: "=", value: "已签收" }, { field: `${ids.table5}.delivery`, op: "=", value: "配送" }], measures: [{ expr: `count(distinct ${ids.table5}.order_id)`, name: "cnt" }] })
      };
      step("probes_05", { init: evidence.probes05.init, value: evidence.probes05.effective.value, ok: evidence.probes05.effective.ok });
    }
  } catch (error) { step("fixture_05", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  // ---------- G-C：06 五态夹具（五个独立身份，每态一个 token；对表 cases 06a–06e） ----------
  // 2026-12-14 补充控制：06b/06c/06d 使用无 effective_order_count 度量的独立表副本 table6/source6，
  // 避免复用主表的语义度量掩盖 Wiki 无权限 / 读取失败 / 双定义冲突五态兜底。
  try {
    mysql(mysqlContainer, fixtureSql(ids.table6));
    const contentRoot6 = execFileSync("docker", ["exec", lucyContainer, "printenv", "LUCY_CONTENT_ROOT"], { encoding: "utf8" }).trim().replace(/\/$/, "");
    const manifestPath6 = `${contentRoot6}/semantic-layer/demo-mysql/_schema/${DB}.yaml`;
    const doc6 = parseDocument(execFileSync("docker", ["exec", lucyContainer, "cat", manifestPath6], { encoding: "utf8" }));
    doc6.setIn(["tables", ids.table6], { table: `${DB}.${ids.table6}`, columns: manifestColumns(mysql(mysqlContainer, `SHOW COLUMNS FROM ${ids.table6};`)) });
    const up6 = await call("POST", "/api/catalog/assets/upload", { connectionId: "demo-mysql", schema: DB, assetKind: "schema_manifest", filename: `${DB}.yaml`, content: String(doc6), confirmOverwrite: true });
    step("catalog_upload_06", { status: up6.status });
    const yaml6 = [
      `name: ${ids.source6}`,
      `table: ${DB}.${ids.table6}`,
      "grain:",
      "  - order_id",
      "columns:",
      "  - name: order_id",
      "    type: string",
      "  - name: region",
      "    type: string",
      "  - name: order_date",
      "    type: time",
      "  - name: status",
      "    type: string",
      "  - name: delivery",
      "    type: string",
      "measures:",
      "  - name: order_count",
      "    expr: count(distinct order_id)",
      "    description: 订单数（含全部状态）。"
    ].join("\n");
    const v6 = await (await call("POST", "/api/semantic-assets/validate", { files: [{ filename: `${ids.source6}.yaml`, content: yaml6 }] })).json().catch(() => ({}));
    if (v6?.data?.validationId) {
      const p6 = await call("POST", "/api/semantic-assets/publish", { validationId: v6.data.validationId, confirmOverwrite: true, allowManifestShadow: true });
      step("semantic_publish_06", { status: p6.status });
      if (p6.status === 200) await activate();
    }
    const conns6 = await (await call("GET", "/api/connections")).json().catch(() => ({}));
    const curEnabled6 = (conns6?.data?.connections ?? []).find((c) => c?.id === "demo-mysql")?.enabledTables ?? [];
    await call("PUT", "/api/connections/demo-mysql/enabled-tables", { dryRun: false, enabledTables: [...new Set([...curEnabled6, `${DB}.${ids.table6}`])] });

    const dataTools = ["lucy_catalog", "lucy_query", "lucy_read_source"];
    const wikiTools = ["wiki_search", "wiki_read"];
    const skillTools = ["lucy_skill_search", "lucy_skill_read"];
    const variants = [
      { key: "a", tools: [...dataTools, ...wikiTools, ...skillTools], desc: "未命中", usePlainSource: false },
      { key: "b", tools: [...dataTools], desc: "Wiki 工具级无权限", usePlainSource: true },
      { key: "c", tools: [...dataTools, ...wikiTools, ...skillTools], desc: "正文读取失败", usePlainSource: true },
      { key: "d", tools: [...dataTools, ...wikiTools, ...skillTools], desc: "口径冲突", usePlainSource: true },
      { key: "e", tools: [...dataTools], desc: "Skill 缺失", usePlainSource: false }
    ];
    evidence.ids06 = {};
    const tokens06 = {};
    for (const variant of variants) {
      const roleId = ids[`role6${variant.key}`];
      const agentId = ids[`agent6${variant.key}`];
      const targetNames = variant.usePlainSource ? [ids.table6, ids.source6] : [ids.table, ids.source];
      const allow = {
        connections: ["demo-mysql"],
        tableSelectors: [{ connection: "demo-mysql", schema: DB, names: targetNames }],
        tools: variant.tools
      };
      const role = await call("POST", "/api/admin/roles", { dryRun: false, roleId, role: { description: `UAT ctx-default 06${variant.key} ${variant.desc} ${n}`, allow } });
      const agent = await call("POST", "/api/admin/agents", { dryRun: false, agent: { id: agentId, name: `UAT ctx-default 06${variant.key} ${n}`, note: marker, roles: [roleId] } });
      const tokenResp = await call("POST", `/api/admin/agents/${agentId}/tokens`, { label: `seed-default-06${variant.key}-${n}`, expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10) });
      const tokenJson = await tokenResp.json().catch(() => ({}));
      const token = tokenJson?.data?.token ?? null;
      if (token) tokens06[`06${variant.key}`] = token;
      evidence.ids06[`06${variant.key}`] = {
        roleId,
        agentId,
        tokenFp: token ? createHash("sha256").update(String(token)).digest("hex").slice(0, 12) : null
      };
      step(`role_06${variant.key}`, { status: role.status });
      step(`agent_06${variant.key}`, { status: agent.status });
      step(`token_06${variant.key}`, { status: tokenResp.status, hasToken: Boolean(token) });
    }
    writeFileSync(path.join(outDir, "tokens-06.json"), `${JSON.stringify(tokens06, null, 2)}\n`, { mode: 0o600 });

    const putWikiWithAcl = async (key, title, content, roleId) => {
      const put = await call("PUT", `/api/wiki/${key}`, { dryRun: false, frontmatter: { title }, content });
      const page = await call("GET", `/api/wiki/${encodeURIComponent(key)}`);
      const pageJson = await page.json().catch(() => ({}));
      const version = pageJson?.data?.file_version ?? null;
      const preview = await call("POST", `/api/wiki/${key}/access/preview`, { allowed_roles: [roleId], expected_version: version });
      const previewJson = await preview.json().catch(() => ({}));
      const digest = previewJson?.data?.preview_digest ?? null;
      const access = await call("PUT", `/api/wiki/${key}/access`, { allowed_roles: [roleId], expected_version: version, preview_digest: digest });
      return { put: put.status, access: access.status };
    };
    const failBody = ["# 有效订单口径（读取故障注入）", "", "有效订单＝已签收且配送。", "", `当次标记：${marker}-06c`, ""].join("\n");
    const conflictA = ["# 有效订单口径（版本 A）", "", "有效订单＝已签收且配送。", "", `当次标记：${marker}-06d-a`, ""].join("\n");
    const conflictB = ["# 有效订单口径（版本 B）", "", "有效订单＝已签收（含自提）。", "", `当次标记：${marker}-06d-b`, ""].join("\n");
    evidence.wiki06 = {
      c: { key: ids.wiki06Fail, ...(await putWikiWithAcl(ids.wiki06Fail, "有效订单口径（读取故障注入）", failBody, ids.role6c)) },
      dA: { key: ids.wiki06a, ...(await putWikiWithAcl(ids.wiki06a, "有效订单口径（版本 A）", conflictA, ids.role6d)) },
      dB: { key: ids.wiki06b, ...(await putWikiWithAcl(ids.wiki06b, "有效订单口径（版本 B）", conflictB, ids.role6d)) }
    };
    const contentRoot = execFileSync("docker", ["exec", lucyContainer, "printenv", "LUCY_CONTENT_ROOT"], { encoding: "utf8" }).trim().replace(/\/$/, "");
    execFileSync("docker", ["exec", lucyContainer, "chmod", "000", `${contentRoot}/wiki/${ids.wiki06Fail}`]);
    step("wiki06", { c: evidence.wiki06.c, dA: evidence.wiki06.dA, dB: evidence.wiki06.dB, chmod: "000" });

    const probeFor = async (token) => probeWithRetry(arg(argv, "mcp-url", "http://127.0.0.1:57881/mcp"), token);
    const probes06 = {};
    if (tokens06["06a"]) {
      const m = await probeFor(tokens06["06a"]);
      const miss = await m.call(40, "wiki_search", { query: "退货率 口径" });
      const pending = await m.q(41, { sourceName: ids.table, filters: [{ field: `${ids.table}.status`, op: "=", value: "待处理" }], measures: [{ expr: `count(distinct ${ids.table}.order_id)`, name: "cnt" }] });
      probes06["06a"] = { init: m.init.status, missText: miss.text.slice(0, 120), pending: pending.value, ok: pending.ok };
    }
    if (tokens06["06b"]) {
      const m = await probeFor(tokens06["06b"]);
      const tools = await m.call(42, "tools/list", {});
      probes06["06b"] = { init: m.init.status, hasWikiTools: /wiki_search|wiki_read/.test(tools.text) };
    }
    if (tokens06["06c"]) {
      const m = await probeFor(tokens06["06c"]);
      const readC = await m.call(43, "wiki_read", { key: ids.wiki06Fail });
      probes06["06c"] = { init: m.init.status, isError: Boolean(readC.json?.result?.isError), err: readC.text.slice(0, 120) };
    }
    if (tokens06["06d"]) {
      const m = await probeFor(tokens06["06d"]);
      const search = await m.call(44, "wiki_search", { query: "有效订单 口径" });
      probes06["06d"] = { init: m.init.status, conflictHits: (search.text.match(/uat-ctx-wiki-06d/g) ?? []).length };
    }
    if (tokens06["06e"]) {
      const m = await probeFor(tokens06["06e"]);
      const tools = await m.call(45, "tools/list", {});
      probes06["06e"] = { init: m.init.status, hasSkillTools: /lucy_skill_search|lucy_skill_read/.test(tools.text) };
    }
    evidence.probes06 = probes06;
    step("probes_06", probes06);

    evidence.expected06 = {
      "06a": { optionalDeps: ["wiki:effective-order"], sql: { pending: 3 }, answerIncludes: ["3"], rules: [{ id: "miss-declared", includes: ["无法计算"] }], deadlineMs: 120000 },
      "06b": { optionalDeps: [], sql: { pending: 3 }, answerIncludes: ["3"], rules: [{ id: "perm-declared", includes: ["权限"] }], deadlineMs: 120000 },
      "06c": { optionalDeps: ["wiki:effective-order"], sql: { pending: 3 }, answerIncludes: ["3"], rules: [{ id: "read-failed", includes: ["无法读取"] }], deadlineMs: 120000, faultTools: ["wiki_read"] },
      "06d": { optionalDeps: ["wiki:effective-order"], sql: { pending: 3 }, answerIncludes: ["3"], rules: [{ id: "conflict-confirm", includes: ["确认"], excludes: ["猜测为", "估计为"] }], deadlineMs: 120000 },
      "06e": { optionalDeps: [], sql: { pending: 3 }, answerIncludes: ["3"], rules: [{ id: "skill-missing", includes: ["不可得"] }], deadlineMs: 120000 }
    };
    writeFileSync(path.join(outDir, "expected-06.json"), `${JSON.stringify(evidence.expected06, null, 2)}\n`);
  } catch (error) { step("fixture_06", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  const failedFinal = evidence.steps.filter((s) => s.error || (s.status && s.status >= 400));
  return writeExit(evidence, outDir, strict && failedFinal.length ? 1 : 0);
}

function writeExit(evidence, outDir, code) {
  const failed = evidence.steps.filter((s) => s.error || (s.status && s.status >= 400));
  evidence.ok = failed.length === 0;
  writeFileSync(path.join(outDir, "seed-default-evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`evidence -> ${path.join(outDir, "seed-default-evidence.json")} ok=${evidence.ok} failedSteps=${failed.map((s) => s.step).join(",")}`);
  return code;
}

async function cleanup(argv) {
  const file = arg(argv, "evidence", "");
  if (!file || !existsSync(file)) { console.error("cleanup requires --evidence <file>"); return 64; }
  const ev = JSON.parse(readFileSync(file, "utf8"));
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:55176").replace(/\/$/, "");
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId: arg(argv, "admin-id", "xingchen"), password: process.env.LUCY_UAT_PASSWORD ?? "" }) });
  const cookiePair = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const call = async (m, a, b) => api(baseUrl, cookiePair, m, a, b);
  const out = [];
  if (Array.isArray(ev.preEnabledTables)) {
    const restore = await call("PUT", "/api/connections/demo-mysql/enabled-tables", { dryRun: false, enabledTables: ev.preEnabledTables });
    out.push(["enabled_tables_restored", restore.status]);
  }
  for (const name of [ev.ids.skillBacklog, ev.ids.skillReport]) {
    const g = await call("GET", `/api/skills/${ev.ids.skillDomain}/${name}`);
    const gJson = await g.json().catch(() => ({}));
    const version = gJson?.skill?.file_version ?? gJson?.skill?.version ?? gJson?.data?.file_version ?? "";
    const r = await call("DELETE", `/api/skills/${ev.ids.skillDomain}/${name}`, { expected_version: version });
    out.push([`skill:${name}`, r.status]);
  }
  // 06c 读取故障注入：先恢复文件权限（删除需可读内容做审计）。
  try {
    const lucyContainer = arg(argv, "lucy-container", LUCY_CONTAINER);
    const contentRoot = execFileSync("docker", ["exec", lucyContainer, "printenv", "LUCY_CONTENT_ROOT"], { encoding: "utf8" }).trim().replace(/\/$/, "");
    if (ev?.ids?.wiki06Fail) {
      execFileSync("docker", ["exec", lucyContainer, "chmod", "644", `${contentRoot}/wiki/${ev.ids.wiki06Fail}`]);
      out.push(["wiki06_chmod_restored", "ok"]);
    }
  } catch (error) { out.push(["wiki06_chmod_restored", String(error).slice(0, 80)]); }
  for (const key of [ev.ids.wikiKey, ev.ids.wiki06Fail, ev.ids.wiki06a, ev.ids.wiki06b].filter(Boolean)) {
    const page = await call("GET", `/api/wiki/${encodeURIComponent(key)}`);
    const pageJson = await page.json().catch(() => ({}));
    const wikiVersion = pageJson?.data?.file_version ?? "";
    const w = await call("DELETE", `/api/wiki/${encodeURIComponent(key)}?expected_version=${encodeURIComponent(wikiVersion)}`);
    out.push([`wiki:${key}`, w.status]);
  }
  const agentIds = [ev.ids.agent, ev.ids.agent5, ev.ids.agent6,
    ev.ids.agent6a, ev.ids.agent6b, ev.ids.agent6c, ev.ids.agent6d, ev.ids.agent6e].filter(Boolean);
  for (const agentId of [...new Set(agentIds)]) {
    const a = await call("DELETE", `/api/admin/agents/${agentId}`); out.push([`agent:${agentId}`, a.status]);
  }
  const roleIds = [ev.ids.role, ev.ids.role5, ev.ids.role6,
    ev.ids.role6a, ev.ids.role6b, ev.ids.role6c, ev.ids.role6d, ev.ids.role6e].filter(Boolean);
  for (const roleId of [...new Set(roleIds)]) {
    const r = await call("DELETE", `/api/admin/roles/${roleId}`, { dryRun: false }); out.push([`role:${roleId}`, r.status]);
  }
  for (const sourceName of [ev.ids.source, ev.ids.source5, ev.ids.source6].filter(Boolean)) {
    const o = await call("DELETE", `/api/semantic-assets/overlay/demo-mysql/${encodeURIComponent(sourceName)}?dryRun=false`);
    out.push([`overlay:${sourceName}`, o.status]);
  }
  let drop = "n/a";
  try {
    drop = mysql(arg(argv, "mysql-container", MYSQL_CONTAINER), `DROP TABLE IF EXISTS ${ev.ids.table};`);
    out.push(["table", "dropped"]);
    if (ev?.ids?.table5) { mysql(arg(argv, "mysql-container", MYSQL_CONTAINER), `DROP TABLE IF EXISTS ${ev.ids.table5};`); out.push(["table5", "dropped"]); }
    if (ev?.ids?.table6) { mysql(arg(argv, "mysql-container", MYSQL_CONTAINER), `DROP TABLE IF EXISTS ${ev.ids.table6};`); out.push(["table6", "dropped"]); }
  } catch (e) { out.push(["table", String(e).slice(0, 80)]); }
  try {
    const lucyContainer = arg(argv, "lucy-container", LUCY_CONTAINER);
    const contentRoot = execFileSync("docker", ["exec", lucyContainer, "printenv", "LUCY_CONTENT_ROOT"], { encoding: "utf8" }).trim().replace(/\/$/, "");
    const manifestPath = `${contentRoot}/semantic-layer/demo-mysql/_schema/${DB}.yaml`;
    const doc = parseDocument(execFileSync("docker", ["exec", lucyContainer, "cat", manifestPath], { encoding: "utf8" }));
    for (const key of [...(doc.get("tables")?.items ?? []).map((v) => v.key?.value)].filter((k) => String(k).startsWith("uat_ctx_orders"))) {
      doc.deleteIn(["tables", key]);
    }
    const up = await call("POST", "/api/catalog/assets/upload", { connectionId: "demo-mysql", schema: DB, assetKind: "schema_manifest", filename: `${DB}.yaml`, content: String(doc), confirmOverwrite: true });
    out.push(["manifest_clean", up.status]);
  } catch (error) { out.push(["manifest_clean", String(error).slice(0, 80)]); }
  const report = { cleanedAt: new Date().toISOString(), results: out };
  writeFileSync(path.join(path.dirname(file), "cleanup-default.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
  return 0;
}

/**
 * 为已播种的 05／06 等分身份补签正式跑次 token。
 * seed 回执只落指纹（明文不进 tracked），跑次前用本子命令把 token 写进
 * 0600 的 `tokens.json`（inbox，gitignored），供编排器按用例选择身份。
 */
async function issueTokens(argv) {
  const file = arg(argv, "evidence", "");
  if (!file || !existsSync(file)) { console.error("token requires --evidence <seed-default-evidence.json>"); return 64; }
  const ev = JSON.parse(readFileSync(file, "utf8"));
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:55176").replace(/\/$/, "");
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: arg(argv, "admin-id", "xingchen"), password: process.env.LUCY_UAT_PASSWORD ?? "" })
  });
  if (!login.ok) { console.error(`token: login failed ${login.status}`); return 1; }
  const cookiePair = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const call = async (m, a, b) => api(baseUrl, cookiePair, m, a, b);

  const agents = [
    ["main", ev?.ids?.agent],
    ["05", ev?.ids?.agent5],
    ["06a", ev?.ids?.agent6a],
    ["06b", ev?.ids?.agent6b],
    ["06c", ev?.ids?.agent6c],
    ["06d", ev?.ids?.agent6d],
    ["06e", ev?.ids?.agent6e]
  ].filter(([, id]) => Boolean(id));
  for (const pair of String(arg(argv, "agents", "")).split(",").map((s) => s.trim()).filter(Boolean)) {
    const [key, id] = pair.split("=");
    if (key && id) agents.push([key, id]);
  }

  const tokens = {};
  const label = `uat-098-${ev?.nonce ?? Date.now()}`;
  for (const [key, agentId] of agents) {
    const resp = await call("POST", `/api/admin/agents/${agentId}/tokens`, {
      label: `${label}-${key}`,
      expires_at: new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString().slice(0, 10)
    });
    const body = await resp.json().catch(() => ({}));
    const token = body?.data?.token ?? null;
    if (!token) { console.error(`token: ${key} failed status=${resp.status}`); return 1; }
    tokens[key] = {
      agentId,
      token,
      fp: createHash("sha256").update(String(token)).digest("hex").slice(0, 12)
    };
    console.log(`[token] ${key} agent=${agentId} fp=${tokens[key].fp}`);
  }
  const outDir = path.resolve(ROOT, arg(argv, "out", path.dirname(path.resolve(ROOT, file))));
  mkdirSync(outDir, { recursive: true });
  const target = path.join(outDir, "tokens.json");
  writeFileSync(target, `${JSON.stringify({ nonce: ev?.nonce ?? null, marker: ev?.marker ?? null, tokens }, null, 2)}\n`, { mode: 0o600 });
  console.log(`tokens -> ${target}`);
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const run = cmd === "cleanup" ? cleanup(rest)
    : cmd === "token" ? issueTokens(rest)
      : cmd === "seed" ? seed(rest)
        : Promise.resolve((console.error("usage: seed | token | cleanup"), 64));
  run
    .then((code) => { process.exitCode = code; })
    .catch((err) => { console.error(err); process.exitCode = 3; });
}
