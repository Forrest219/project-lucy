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

function semanticYaml(source) {
  return [
    `name: ${source}`,
    `table: ${DB}.${source}`,
    "grain:",
    "  - order_id",
    "columns:",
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
    "    description: 订单数（含全部状态）。"
  ].join("\n");
}

const WIKI_CONTENT = (marker) => [
  "# 有效订单口径（北辰区履约）",
  "",
  "有效订单＝已签收且配送。",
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
    role: `uat-ctxd-${n}`, agent: `ucda-${n}`, table: `uat_ctx_orders_${n}`, source: `uat_ctx_orders_${n}_ctx`,
    wikiKey: `uat-ctx-default-wiki-${n}.md`, skillBacklog: `skill-morning-${n}`, skillReport: `skill-report-${n}`, skillDomain: "uat-ctx"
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

  const refRole = await call("GET", "/api/admin/roles/demo_readonly");
  const refAllow = (await refRole.json().catch(() => ({})))?.data?.role?.allow ?? {};
  const allow = structuredClone(refAllow);
  const selector = (allow.tableSelectors ?? []).find((s) => s?.connection === "demo-mysql" && s?.schema === DB);
  const fixtureNames = [ids.table, ids.source];
  if (selector) selector.names = [...new Set([...(selector.names ?? []), ...fixtureNames])];
  else allow.tableSelectors = [...(allow.tableSelectors ?? []), { connection: "demo-mysql", schema: DB, names: fixtureNames }];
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

  const validate = await call("POST", "/api/semantic-assets/validate", { files: [{ filename: `${ids.source}.yaml`, content: semanticYaml(ids.source) }] });
  const validateText = await validate.text();
  let validateBody = {}; try { validateBody = JSON.parse(validateText); } catch { /* non-json */ }
  const validationId = validateBody?.data?.validationId ?? validateBody?.validationId ?? null;
  step("semantic_validate", { status: validate.status, validationId, errors: validateBody?.data?.errors ?? null });
  if (validationId) {
    const publish = await call("POST", "/api/semantic-assets/publish", { validationId, confirmOverwrite: true });
    const publishText = await publish.clone().text();
  let publishBody = {}; try { publishBody = JSON.parse(publishText); } catch { /* non-json */ }
    evidence.release = publishBody?.data?.release ?? publishBody?.release ?? null;
    step("semantic_publish", { status: publish.status, body: (await publish.text()).slice(0, 500) });
  }

  const conns = await call("GET", "/api/connections");
  const connsJson = await conns.json().catch(() => ({}));
  const demoConn = (connsJson?.data?.connections ?? []).find((c) => c?.id === "demo-mysql");
  const preEnabled = Array.isArray(demoConn?.enabledTables) ? demoConn.enabledTables : [];
  evidence.preEnabledTables = preEnabled;

  const enabled = await call("PUT", "/api/connections/demo-mysql/enabled-tables", { dryRun: false, enabledTables: [...preEnabled.filter((t) => t !== `${DB}.${ids.table}`), `${DB}.${ids.table}`] });
  step("enabled_tables", { status: enabled.status, body: (await enabled.text()).slice(0, 160) });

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
  const page = await call("GET", `/api/wiki/${encodeURIComponent(ev.ids.wikiKey)}`);
  const pageJson = await page.json().catch(() => ({}));
  const wikiVersion = pageJson?.data?.file_version ?? "";
  const w = await call("DELETE", `/api/wiki/${encodeURIComponent(ev.ids.wikiKey)}?expected_version=${encodeURIComponent(wikiVersion)}`);
  out.push(["wiki", w.status]);
  const a = await call("DELETE", `/api/admin/agents/${ev.ids.agent}`); out.push(["agent", a.status]);
  const r = await call("DELETE", `/api/admin/roles/${ev.ids.role}`, { dryRun: false }); out.push(["role", r.status]);
  let drop = "n/a";
  try { drop = mysql(arg(argv, "mysql-container", MYSQL_CONTAINER), `DROP TABLE IF EXISTS ${ev.ids.table};`); out.push(["table", "dropped"]); } catch (e) { out.push(["table", String(e).slice(0, 80)]); }
  const report = { cleanedAt: new Date().toISOString(), results: out };
  writeFileSync(path.join(path.dirname(file), "cleanup-default.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  (cmd === "cleanup" ? cleanup(rest) : cmd === "seed" ? seed(rest) : Promise.resolve((console.error("usage: seed | cleanup"), 64)))
    .then((code) => { process.exitCode = code; })
    .catch((err) => { console.error(err); process.exitCode = 3; });
}
