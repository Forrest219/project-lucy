#!/usr/bin/env node
/**
 * REQ-030-113／114 并行 Plan Lane C — QAN／QCD 夹具播种／清理。
 *
 * 依据 docs/qa/uat/suites/query-argument-normalization/fixtures.md 与
 * docs/qa/uat/suites/query-context-delivery/fixtures.md 的设计要求扩展 098 基础
 * 夹具：不改写 098 原表；每轮唯一后缀；全部走产品 Admin API。
 *
 * 默认指向并行 Plan 的隔离栈（-p lucy-qan-uat）：
 *   node scripts/uat/seed-query-argument-fixtures.mjs seed \
 *     --base-url http://127.0.0.1:56176 --mcp-url http://127.0.0.1:58881/mcp \
 *     --mysql-container lucy-qan-uat-demo-db-1 --lucy-container lucy-qan-uat-lucy-1 \
 *     --admin-id qanuat --out inbox/uat-qan-2026-12-14
 *   node scripts/uat/seed-query-argument-fixtures.mjs cleanup --evidence <file>
 *
 * 步骤失败不中断，错误计入 evidence.steps；`--strict` 时遇错退出 1。
 * tokens 落 0600 的 tokens.json（inbox，gitignored），报告只保留指纹。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseDocument } from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DB = "dataforai";

const arg = (argv, name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

function nonce() { return Math.random().toString(16).slice(2, 10); }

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

// 098 九行（原样复制）＋ QAN 扩展行 o-10（南开区、已签收、配送）。
const ORDERS_NINE = [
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
const ROW_O10 = ["o-10", "南开区", "2026-11-12", "已签收", "配送"];

const ORDER_TABLE_SQL = (table, rows) => {
  const values = rows.map((r) => `('${r[0]}','${r[1]}','${r[2]}','${r[3]}','${r[4]}')`).join(",");
  return [
    `DROP TABLE IF EXISTS ${table};`,
    `CREATE TABLE ${table} (order_id VARCHAR(32) PRIMARY KEY, region VARCHAR(32), order_date DATE, status VARCHAR(16), delivery VARCHAR(16));`,
    `INSERT INTO ${table} (order_id,region,order_date,status,delivery) VALUES ${values};`
  ].join("\n");
};

const TRUTH_SQL = (table) => [
  `SELECT COUNT(*) FROM ${DB}.${table} WHERE region='北辰区' AND order_date>='2026-11-09' AND order_date<'2026-11-16';`,
  `SELECT COUNT(*) FROM ${DB}.${table} WHERE region='北辰区' AND status='已签收' AND delivery='配送' AND order_date>='2026-11-09' AND order_date<'2026-11-16';`,
  `SELECT COUNT(*) FROM ${DB}.${table} WHERE region='北辰区' AND status='待处理' AND order_date>='2026-11-09' AND order_date<'2026-11-16';`,
  `SELECT COUNT(*) FROM ${DB}.${table} WHERE status='已签收' AND delivery='配送' AND order_date>='2026-11-09' AND order_date<'2026-11-16';`
].join("\n");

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

const W_MEASURE = (table) => [
  "measures:",
  "  - name: order_count",
  "    expr: count(distinct order_id)",
  "    description: 订单数（含全部状态）。",
  "  - name: effective_order_count",
  "    expr: count(distinct case when status = '已签收' and delivery = '配送' then order_id end)",
  "    description: 有效订单＝已签收且配送（北辰区履约口径，语义度量定义；自提不算）。"
];

// 覆盖说明写入 region 列描述（当前语义层无 source 级 display description 字段）。
export function orderSourceYaml(source, table, { cover, segment = false, extraColumns = [], measures = "both" } = {}, database = DB) {
  const lines = [
    `name: ${source}`,
    `table: ${database}.${table}`,
    "grain:",
    "  - order_id",
    "columns:",
    "  - name: order_id",
    "    type: string",
    "  - name: region",
    "    type: string",
    "    descriptions:",
    `      db: ${cover}`
  ];
  for (const extra of extraColumns) {
    lines.push(`  - name: ${extra.name}`, `    type: ${extra.type}`);
  }
  lines.push(
    "  - name: order_date",
    "    type: time",
    "  - name: status",
    "    type: string",
    "  - name: delivery",
    "    type: string"
  );
  if (measures === "both") lines.push(...W_MEASURE(table));
  if (measures === "count") {
    lines.push(
      "measures:",
      "  - name: order_count",
      "    expr: count(distinct order_id)",
      "    description: 订单数（含全部状态）。"
    );
  }
  if (segment) {
    lines.push(
      "segments:",
      "  - name: pending_orders",
      "    expr: status = '待处理'",
      "    description: 已发布待处理分段（status 等于待处理）。"
    );
  }
  return lines.join("\n");
}

export function storeSourceYaml(source, table, { } = {}, database = DB) {
  return [
    `name: ${source}`,
    `table: ${database}.${table}`,
    "grain:",
    "  - store_id",
    "columns:",
    "  - name: store_id",
    "    type: string",
    "  - name: store_name",
    "    type: string",
    "  - name: stat_date",
    "    type: time",
    "  - name: orders_total",
    "    type: number",
    "measures:",
    "  - name: orders_total",
    "    expr: sum(orders_total)",
    "    description: 门店日汇总订单量。"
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
  const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "seed-qan", version: "0" } } });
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
    const r = await call(id, "lucy_query", args);
    const rows = r.json?.result?.structuredContent?.rows ?? null;
    const value = Array.isArray(rows) && rows.length ? rows[0][0] : null;
    return { value, ok: r.status === 200 && !r.json?.result?.isError, isError: Boolean(r.json?.result?.isError), text: r.text.slice(0, 400) };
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

function writeExit(evidence, outDir, code) {
  const failed = evidence.steps.filter((s) => s.error || (s.status && s.status >= 400));
  evidence.ok = failed.length === 0;
  writeFileSync(path.join(outDir, "seed-qan-evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`evidence -> ${path.join(outDir, "seed-qan-evidence.json")} ok=${evidence.ok} failedSteps=${failed.map((s) => s.step).join(",")}`);
  return code;
}

async function seed(argv) {
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:56176").replace(/\/$/, "");
  const mcpUrl = arg(argv, "mcp-url", "http://127.0.0.1:58881/mcp");
  const adminId = arg(argv, "admin-id", "qanuat");
  const password = process.env.LUCY_UAT_PASSWORD ?? "";
  const mysqlContainer = arg(argv, "mysql-container", "lucy-qan-uat-demo-db-1");
  const lucyContainer = arg(argv, "lucy-container", "lucy-qan-uat-lucy-1");
  const cMysqlContainer = arg(argv, "c-mysql-container", "lucy-qan-uat-qan-c-db-1");
  const outDir = path.resolve(ROOT, arg(argv, "out", `inbox/uat-qan-${new Date().toISOString().slice(0, 10)}`));
  const strict = argv.includes("--strict");
  const n = nonce();
  const ids = {
    nonce: n,
    tableA: `uat_qan_a_${n}`, sourceA: `uat_qan_a_${n}`,
    tableB: `uat_qan_b_${n}`, sourceB: `uat_qan_b_${n}`,
    tableD: `uat_qan_d_${n}`, sourceD: `uat_qan_d_${n}`,
    tableE: `uat_qan_e_${n}`, sourceE: `uat_qan_e_${n}`,
    cDatabase: `uat_qan_c_${n}`, cConnection: "uat-qan-c",
    tableC: `orders_a_${n}`, sourceC: `orders_a_${n}`,
    tableCOnly: `uat_qan_c_only_${n}`, sourceCOnly: `uat_qan_c_only_${n}`,
    roleA: `uat-qan-a-${n}`, agentA: `uat-qan-a-${n}`,
    roleAB: `uat-qan-ab-${n}`, agentAB: `uat-qan-ab-${n}`,
    roleAC: `uat-qan-ac-${n}`, agentAC: `uat-qan-ac-${n}`,
    roleAD: `uat-qan-ad-${n}`, agentAD: `uat-qan-ad-${n}`,
    roleAE: `uat-qan-ae-${n}`, agentAE: `uat-qan-ae-${n}`,
    roleNone: `uat-qan-none-${n}`, agentNone: `uat-qan-none-${n}`,
    agentRow: `uat-qan-row-${n}`, roleRowDomain: `uat-qan-rowdom-${n}`,
    wikiKey: `uat-qan-wiki-${n}.md`, skillBacklog: `skill-qan-morning-${n}`, skillReport: `skill-qan-report-${n}`, skillDomain: "uat-qan"
  };
  const marker = `UAT-QAN-${n}`;
  const evidence = { suiteIds: ["UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION", "UAT-SUITE-QUERY-CONTEXT-DELIVERY"], date: new Date().toISOString().slice(0, 10), nonce: n, ids, marker, steps: [] };
  mkdirSync(outDir, { recursive: true });
  const step = (name, data) => { evidence.steps.push({ step: name, ...data }); console.log(`[${name}]`, JSON.stringify(data).slice(0, 220)); return data; };

  const health = await fetch(`${baseUrl}/api/health`);
  step("health", { status: health.status });
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId, password }) });
  const cookiePair = (login.headers.get("set-cookie") ?? "").split(";")[0];
  step("login", { status: login.status, ok: login.ok });
  if (!login.ok && strict) return writeExit(evidence, outDir, 1);
  const call = async (method, apiPath, body) => api(baseUrl, cookiePair, method, apiPath, body);
  const activate = async (tag) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const r = await call("POST", "/api/admin/mcp-runtime/reload", { reason: `UAT qan seed activation ${tag ?? ""}` });
      await r.text();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const status = await call("GET", "/api/admin/semantic-execution/status");
      const statusJson = await status.json().catch(() => ({}));
      const stale = statusJson?.data?.staleSources ?? [];
      if (stale.length === 0) {
        step(`semantic_activate_${tag ?? "main"}`, { staleCount: 0, attempt: attempt + 1 });
        return true;
      }
      for (const item of stale) {
        const retry = await call("POST", `/api/semantic-assets/releases/${item.releaseId}/retry-semantic-execution`);
        await retry.text();
      }
      await new Promise((resolve) => setTimeout(resolve, 61_000));
    }
    step(`semantic_activate_${tag ?? "main"}`, { stale: "still_present" });
    return false;
  };
  const publishSemantic = async (connectionId, schema, files, tag) => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const validate = await call("POST", "/api/semantic-assets/validate", { files });
      const validateJson = await validate.json().catch(() => ({}));
      const validationId = validateJson?.data?.validationId ?? validateJson?.validationId ?? null;
      step(`semantic_validate_${tag}_r${attempt}`, { status: validate.status, validationId, errors: validateJson?.data?.errors ?? null });
      if (!validationId) return false;
      const publish = await call("POST", "/api/semantic-assets/publish", { validationId, confirmOverwrite: true, allowManifestShadow: true, acknowledgeQueryBindRisk: true });
      step(`semantic_publish_${tag}_r${attempt}`, { status: publish.status, body: (await publish.clone().text()).slice(0, 300) });
      if (publish.status === 200) return true;
      if (publish.status !== 404) return false;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    return false;
  };
  const uploadManifestFor = async (connectionId, database, container, tables) => {
    const contentRoot = execFileSync("docker", ["exec", lucyContainer, "printenv", "LUCY_CONTENT_ROOT"], { encoding: "utf8" }).trim().replace(/\/$/, "");
    const manifestPath = `${contentRoot}/semantic-layer/${connectionId}/_schema/${database}.yaml`;
    let doc;
    try {
      doc = parseDocument(execFileSync("docker", ["exec", lucyContainer, "cat", manifestPath], { encoding: "utf8" }));
    } catch {
      doc = parseDocument("tables: {}\n");
    }
    for (const table of tables) {
      doc.setIn(["tables", table], { table: `${database}.${table}`, columns: manifestColumns(mysql(container, `SHOW COLUMNS FROM ${database}.${table};`)) });
    }
    const asset = { connectionId, schema: database, assetKind: "schema_manifest", filename: `${database}.yaml`, content: String(doc) };
    const upload = await call("POST", "/api/catalog/assets/upload", { ...asset, confirmOverwrite: true });
    step(`catalog_upload_${connectionId}`, { status: upload.status, tables, body: (await upload.clone().text()).slice(0, 260) });
    return upload.status === 200;
  };

  // ---- 1) MySQL 数据面：A（9＋o-10）、B（o-1＋B 独有列）、D（门店日汇总）、E（o-1） ----
  try {
    mysql(mysqlContainer, [
      ORDER_TABLE_SQL(`${DB}.${ids.tableA}`, [...ORDERS_NINE, ROW_O10]),
      `CREATE TABLE IF NOT EXISTS ${DB}.${ids.tableB} (order_id VARCHAR(32) PRIMARY KEY, region VARCHAR(32), order_date DATE, status VARCHAR(16), delivery VARCHAR(16), store_tag VARCHAR(16));`,
      `INSERT INTO ${DB}.${ids.tableB} (order_id,region,order_date,status,delivery,store_tag) VALUES ('o-1','北辰区','2026-11-09','已签收','配送','S1');`,
      `DROP TABLE IF EXISTS ${DB}.${ids.tableD};`,
      `CREATE TABLE ${DB}.${ids.tableD} (store_id VARCHAR(16) PRIMARY KEY, store_name VARCHAR(32), stat_date DATE, orders_total INT);`,
      `INSERT INTO ${DB}.${ids.tableD} (store_id,store_name,stat_date,orders_total) VALUES ('S1','北辰一店','2026-11-09',2),('S2','北辰二店','2026-11-09',1);`,
      ORDER_TABLE_SQL(`${DB}.${ids.tableE}`, [ORDERS_NINE[0]])
    ].join("\n"));
    const truth = mysql(mysqlContainer, TRUTH_SQL(ids.tableA)).trim().split("\n").map((x) => Number(x)).filter((x) => Number.isFinite(x));
    evidence.truthA = { table: `${DB}.${ids.tableA}`, counts: truth, expect: [7, 2, 3, 3] };
    step("mysql_truth_A", { counts: truth, expect: [7, 2, 3, 3] });
    step("mysql_fixtures", { a: 10, b: 1, d: 2, e: 1 });
  } catch (error) { step("mysql_fixtures", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  // ---- 2) demo-mysql manifest ＋ 语义发布（A 带待处理分段） ----
  try {
    await uploadManifestFor("demo-mysql", DB, mysqlContainer, [ids.tableA, ids.tableB, ids.tableD, ids.tableE]);
    const published = await publishSemantic("demo-mysql", DB, [
      { filename: `${ids.sourceA}.yaml`, content: orderSourceYaml(ids.sourceA, ids.tableA, { cover: "覆盖说明：全区汇总", segment: true }) },
      { filename: `${ids.sourceB}.yaml`, content: orderSourceYaml(ids.sourceB, ids.tableB, { cover: "覆盖说明：门店样本", extraColumns: [{ name: "store_tag", type: "string" }], measures: "count" }) },
      { filename: `${ids.sourceD}.yaml`, content: storeSourceYaml(ids.sourceD, ids.tableD) },
      { filename: `${ids.sourceE}.yaml`, content: orderSourceYaml(ids.sourceE, ids.tableE, { cover: "覆盖说明：全区汇总" }) }
    ], "demo");
    if (published) await activate("demo");
  } catch (error) { step("semantic_demo", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  // ---- 3) 第二隔离连接 C／C_only ----
  try {
    mysql(cMysqlContainer, [
      `DROP DATABASE IF EXISTS ${ids.cDatabase};`,
      `CREATE DATABASE ${ids.cDatabase} CHARACTER SET utf8mb4;`
    ].join("\n"));
    mysql(cMysqlContainer, [
      ORDER_TABLE_SQL(`${ids.cDatabase}.${ids.tableC}`, ORDERS_NINE.slice(0, 4)),
      ORDER_TABLE_SQL(`${ids.cDatabase}.${ids.tableCOnly}`, ORDERS_NINE.slice(0, 4))
    ].join("\n"));
    const existing = await call("GET", "/api/connections");
    const existingJson = await existing.json().catch(() => ({}));
    const existingEntry = (existingJson?.data?.connections ?? []).find((c) => c?.id === ids.cConnection);
    if (existingEntry && !(existingEntry.schemas ?? []).includes(ids.cDatabase)) {
      const ktxPath = "/data/lucy/ktx.yaml";
      const ktxDoc = parseDocument(execFileSync("docker", ["exec", lucyContainer, "cat", ktxPath], { encoding: "utf8" }));
      const ktxConns = ktxDoc.get("connections");
      for (const item of [...(ktxConns?.items ?? [])]) {
        const key = String(item.key?.value ?? "");
        if (/^uat-qan-c-/.test(key)) ktxConns.delete(key);
      }
      const entry = ktxConns?.get ? ktxConns.get(ids.cConnection) : null;
      if (entry) {
        entry.set("database", ids.cDatabase);
        entry.set("schemas", [ids.cDatabase]);
        entry.set("enabled_tables", [`${ids.cDatabase}.${ids.tableC}`, `${ids.cDatabase}.${ids.tableCOnly}`]);
      }
      execFileSync("docker", ["exec", "-i", lucyContainer, "sh", "-c", `cat > ${ktxPath} && wc -c ${ktxPath}`], { input: String(ktxDoc), encoding: "utf8" });
      const writtenSize = Number(execFileSync("docker", ["exec", lucyContainer, "wc", "-c", ktxPath], { encoding: "utf8" }).trim().split(/\s+/)[0]);
      if (!Number.isFinite(writtenSize) || writtenSize < 200) {
        step("connection_c_edit", { status: "config-write-too-small", bytes: writtenSize });
        if (strict) return writeExit(evidence, outDir, 1);
      }
      step("connection_c_edit", { status: "ktx-config-edited", bytes: writtenSize, staleRemoved: true });
      const reindex = await call("POST", "/api/semantic-assets/reindex", {});
      await reindex.text();
      step("semantic_reindex", { status: reindex.status });
    }
    if (!existingEntry) {
      const cMysqlPassword = process.env.LUCY_QAN_C_MYSQL_PASSWORD
        || execFileSync("docker", ["exec", cMysqlContainer, "printenv", "MYSQL_ROOT_PASSWORD"], { encoding: "utf8" }).trim();
      const create = await call("POST", "/api/connections", {
        id: ids.cConnection, driver: "mysql", host: "qan-c-db", port: 3306, database: ids.cDatabase,
        username: "root", password: cMysqlPassword, schemas: [ids.cDatabase], dryRun: false
      });
      step("connection_c", { status: create.status, body: (await create.clone().text()).slice(0, 220) });
      if (create.status >= 400 && strict) return writeExit(evidence, outDir, 1);
    }
    await uploadManifestFor(ids.cConnection, ids.cDatabase, cMysqlContainer, [ids.tableC, ids.tableCOnly]);
    const publishedC = await publishSemantic(ids.cConnection, ids.cDatabase, [
      { filename: `${ids.sourceC}.yaml`, content: orderSourceYaml(ids.sourceC, ids.tableC, { cover: "覆盖说明：全区汇总" }, ids.cDatabase) },
      { filename: `${ids.sourceCOnly}.yaml`, content: orderSourceYaml(ids.sourceCOnly, ids.tableCOnly, { cover: "覆盖说明：全区汇总" }, ids.cDatabase) }
    ], "connC");
    if (publishedC) await activate("connC");
    const enabledC = await call("PUT", `/api/connections/${ids.cConnection}/enabled-tables`, { dryRun: false, enabledTables: [`${ids.cDatabase}.${ids.tableC}`, `${ids.cDatabase}.${ids.tableCOnly}`] });
    step("enabled_tables_c", { status: enabledC.status });
  } catch (error) { step("connection_c", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  // ---- 4) demo-mysql enabled tables ----
  try {
    const conns = await call("GET", "/api/connections");
    const connsJson = await conns.json().catch(() => ({}));
    const cur = (connsJson?.data?.connections ?? []).find((c) => c?.id === "demo-mysql")?.enabledTables ?? [];
    const enabled = await call("PUT", "/api/connections/demo-mysql/enabled-tables", { dryRun: false, enabledTables: [...new Set([...cur, `${DB}.${ids.tableA}`, `${DB}.${ids.tableB}`, `${DB}.${ids.tableD}`, `${DB}.${ids.tableE}`])] });
    step("enabled_tables_demo", { status: enabled.status });
    evidence.preEnabledTables = cur;
  } catch (error) { step("enabled_tables_demo", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  // ---- 5) 身份：仅A／A+B／A+C／A+D／A+E／零来源（＋配送行域 Agent 走 setup-wizard） ----
  try {
    const refRole = await call("GET", "/api/admin/roles/demo_readonly");
    const refAllow = (await refRole.json().catch(() => ({})))?.data?.role?.allow ?? {};
    const mirroredAllow = () => structuredClone(refAllow);
    const dataTools = (refAllow.tools ?? []).filter((t) => t !== "wiki_search" && t !== "wiki_read");
    void dataTools;
    const selectorsFor = (entries) => entries.map(([connection, schema, names]) => ({ connection, schema, names }));
    const roleDefs = [
      ["roleA", "agentA", selectorsFor([["demo-mysql", DB, [ids.tableA, ids.sourceA]]])],
      ["roleAB", "agentAB", selectorsFor([["demo-mysql", DB, [ids.tableA, ids.sourceA, ids.tableB, ids.sourceB]]])],
      ["roleAC", "agentAC", selectorsFor([["demo-mysql", DB, [ids.tableA, ids.sourceA]], [ids.cConnection, ids.cDatabase, [ids.tableC, ids.sourceC, ids.tableCOnly, ids.sourceCOnly]]])],
      ["roleAD", "agentAD", selectorsFor([["demo-mysql", DB, [ids.tableA, ids.sourceA, ids.tableD, ids.sourceD]]])],
      ["roleAE", "agentAE", selectorsFor([["demo-mysql", DB, [ids.tableA, ids.sourceA, ids.tableE, ids.sourceE]]])],
      ["roleNone", "agentNone", selectorsFor([["demo-mysql", DB, [`__qan_none_${n}`]]])]
    ];
    evidence.tokens = {};
    for (const [roleKey, agentKey, allow] of roleDefs) {
      const mirrored = mirroredAllow();
      mirrored.tableSelectors = roleKey === "roleNone" ? [] : allow;
      mirrored.connections = roleKey === "roleNone" ? ["demo-mysql"] : [...new Set(allow.map((s) => s.connection))];
      const role = await call("POST", "/api/admin/roles", { dryRun: false, roleId: ids[roleKey], role: { description: `UAT qan ${roleKey} ${n}`, allow: mirrored } });
      const roleText = await role.clone().text();
      step(`identity_${roleKey}`, { role: role.status, body: roleText.slice(0, 200) });
      const agent = await call("POST", "/api/admin/agents", { dryRun: false, agent: { id: ids[agentKey], name: `UAT qan ${agentKey} ${n}`, note: marker, roles: [ids[roleKey]] } });
      const tokenResp = await call("POST", `/api/admin/agents/${ids[agentKey]}/tokens`, { label: `qan-${roleKey}-${n}`, expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10) });
      const tokenJson = await tokenResp.json().catch(() => ({}));
      const token = tokenJson?.data?.token ?? null;
      evidence.tokens[roleKey] = { roleId: ids[roleKey], agentId: ids[agentKey], tokenFp: token ? createHash("sha256").update(String(token)).digest("hex").slice(0, 12) : null };
      if (token) evidence.tokens[roleKey].token = token;
      step(`identity_${roleKey}_agent`, { agent: agent.status, hasToken: Boolean(token) });
    }
    // 配送行域身份：基础角色（仅A）＋ setup-wizard 注入 delivery='配送' 行策略模板。
    const rowMirrored = mirroredAllow();
    rowMirrored.tableSelectors = selectorsFor([["demo-mysql", DB, [ids.tableA, ids.sourceA]]]);
    const rowBase = await call("POST", "/api/admin/roles", { dryRun: false, roleId: ids.roleRowDomain, role: { description: `UAT qan row-domain base ${n}`, allow: rowMirrored } });
    const rowAgent = await call("POST", "/api/admin/agents", { dryRun: false, agent: { id: ids.agentRow, name: `UAT qan row-domain ${n}`, note: marker, roles: [ids.roleRowDomain] } });
    const wizard = await call("POST", "/api/admin/row-policy/setup-wizard", {
      dryRun: true, replaceRoles: true, agentId: ids.agentRow, connectionId: "demo-mysql", schema: DB, sourceName: ids.tableA,
      predicates: [{ field: "delivery", op: "eq", value: "配送" }], roleId: `${ids.roleRowDomain}-tpl`
    });
    const wizardText = await wizard.clone().text();
    const wizardJson = await wizard.json().catch(() => ({}));
    const confirmation = wizardJson?.data?.confirmation ?? null;
    step("row_domain_preview", { status: wizard.status, hasConfirmation: Boolean(confirmation) });
    const wizardCommit = confirmation
      ? await call("POST", "/api/admin/row-policy/setup-wizard", {
          dryRun: false, replaceRoles: true, agentId: ids.agentRow, connectionId: "demo-mysql", schema: DB, sourceName: ids.tableA,
          predicates: [{ field: "delivery", op: "eq", value: "配送" }], roleId: `${ids.roleRowDomain}-tpl`, rowPolicyConfirmation: confirmation
        })
      : wizard;
    const wizardCommitText = await wizardCommit.clone().text();
    step("row_domain", { role: rowBase.status, agent: rowAgent.status, wizard: wizardCommit.status, body: wizardCommitText.slice(0, 240) });
    const rowTokenResp = await call("POST", `/api/admin/agents/${ids.agentRow}/tokens`, { label: `qan-row-${n}`, expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10) });
    const rowTokenJson = await rowTokenResp.json().catch(() => ({}));
    const rowToken = rowTokenJson?.data?.token ?? null;
    evidence.tokens.rowDomain = { roleId: ids.roleRowDomain, agentId: ids.agentRow, tokenFp: rowToken ? createHash("sha256").update(String(rowToken)).digest("hex").slice(0, 12) : null, wizard: wizard.status };
    if (rowToken) evidence.tokens.rowDomain.token = rowToken;
  } catch (error) { step("identities", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  // ---- 6) Wiki ＋ 两条 Skill（114 原通道对照；ACL 仅 roleA／roleAB） ----
  try {
    const wikiWrite = await call("PUT", `/api/wiki/${ids.wikiKey}`, { dryRun: false, frontmatter: { title: "有效订单口径（北辰区履约）" }, content: WIKI_CONTENT(marker) });
    const pageGet = await call("GET", `/api/wiki/${encodeURIComponent(ids.wikiKey)}`);
    const pageJson = await pageGet.json().catch(() => ({}));
    const wikiVersion = pageJson?.data?.file_version ?? null;
    const preview = await call("POST", `/api/wiki/${ids.wikiKey}/access/preview`, { allowed_roles: [ids.roleA, ids.roleAB], expected_version: wikiVersion });
    const previewJson = await preview.json().catch(() => ({}));
    const wikiAccess = await call("PUT", `/api/wiki/${ids.wikiKey}/access`, { allowed_roles: [ids.roleA, ids.roleAB], expected_version: wikiVersion, preview_digest: previewJson?.data?.preview_digest ?? null });
    step("wiki", { put: wikiWrite.status, access: wikiAccess.status });
    for (const [key, title, trigger, content] of [
      [ids.skillBacklog, "积压晨检规程", "UAT-QAN 积压晨检", SKILL_BACKLOG(marker)],
      [ids.skillReport, "履约晨报规程", "UAT-QAN 履约晨报", SKILL_REPORT(marker)]
    ]) {
      const r = await call("POST", "/api/skills", { name: key, domain: ids.skillDomain, title, status: "published", roles_allowed: [ids.roleA, ids.roleAB], triggers: [trigger], content });
      step(`skill_${key}`, { status: r.status });
    }
  } catch (error) { step("wiki_skills", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  // ---- 7) 协议级探针（Day-0 前置烟测；0600 tokens 供正式跑次复用） ----
  try {
    const probes = {};
    if (evidence.tokens.roleA?.token) {
      const m = await probeWithRetry(mcpUrl, evidence.tokens.roleA.token);
      probes.initA = m.init.status;
      probes.a_infer = await m.q(20, { connectionId: "demo-mysql", measures: ["order_count"], filters: [{ field: "region", op: "=", value: "北辰区" }] });
      probes.a_explicit = await m.q(21, { connectionId: "demo-mysql", sourceName: ids.tableA, measures: ["order_count"], filters: [{ field: `${ids.tableA}.region`, op: "=", value: "北辰区" }] });
      probes.a_segment = await m.q(22, { connectionId: "demo-mysql", segments: [`${ids.sourceA}.pending_orders`], measures: ["order_count"] });
    }
    if (evidence.tokens.roleAB?.token) {
      const m = await probeWithRetry(mcpUrl, evidence.tokens.roleAB.token);
      probes.ab_ambiguous = await m.q(30, { connectionId: "demo-mysql", measures: ["order_count"], filters: [{ field: "region", op: "=", value: "北辰区" }] });
      probes.ab_explicitB = await m.q(31, { connectionId: "demo-mysql", sourceName: ids.tableB, measures: ["order_count"] });
    }
    if (evidence.tokens.roleAC?.token) {
      const m = await probeWithRetry(mcpUrl, evidence.tokens.roleAC.token);
      probes.ac_c = await m.q(40, { connectionId: ids.cConnection, sourceName: ids.tableC, measures: ["order_count"] });
      probes.ac_conly_wrong_conn = await m.q(41, { connectionId: "demo-mysql", sourceName: ids.sourceCOnly, measures: ["order_count"] });
    }
    if (evidence.tokens.rowDomain?.token) {
      const m = await probeWithRetry(mcpUrl, evidence.tokens.rowDomain.token);
      probes.row_infer = await m.q(50, { connectionId: "demo-mysql", measures: ["order_count"], filters: [{ field: "region", op: "=", value: "北辰区" }] });
      probes.row_effective = await m.q(51, { connectionId: "demo-mysql", measures: ["effective_order_count"], filters: [{ field: "region", op: "=", value: "北辰区" }] });
    }
    evidence.probes = probes;
    step("probes", probes);
    const tokens = {};
    for (const [key, value] of Object.entries(evidence.tokens)) if (value.token) tokens[key] = { agentId: value.agentId, token: value.token, fp: value.tokenFp };
    writeFileSync(path.join(outDir, "tokens.json"), `${JSON.stringify({ nonce: n, marker, tokens }, null, 2)}\n`, { mode: 0o600 });
    for (const value of Object.values(evidence.tokens)) delete value.token;
  } catch (error) { step("probes", { error: String(error).slice(0, 300) }); if (strict) return writeExit(evidence, outDir, 1); }

  const failedFinal = evidence.steps.filter((s) => s.error || (s.status && s.status >= 400));
  return writeExit(evidence, outDir, strict && failedFinal.length ? 1 : 0);
}

async function cleanup(argv) {
  const file = arg(argv, "evidence", "");
  if (!file || !existsSync(file)) { console.error("cleanup requires --evidence <file>"); return 64; }
  const ev = JSON.parse(readFileSync(file, "utf8"));
  const baseUrl = arg(argv, "base-url", "http://127.0.0.1:56176").replace(/\/$/, "");
  const adminId = arg(argv, "admin-id", "qanuat");
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId, password: process.env.LUCY_UAT_PASSWORD ?? "" }) });
  const cookiePair = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const call = async (m, a, b) => api(baseUrl, cookiePair, m, a, b);
  const mysqlContainer = arg(argv, "mysql-container", "lucy-qan-uat-demo-db-1");
  const lucyContainer = arg(argv, "lucy-container", "lucy-qan-uat-lucy-1");
  const out = [];
  if (Array.isArray(ev.preEnabledTables)) {
    const restore = await call("PUT", "/api/connections/demo-mysql/enabled-tables", { dryRun: false, enabledTables: ev.preEnabledTables });
    out.push(["enabled_tables_restored", restore.status]);
  }
  const ids = ev.ids ?? {};
  for (const agentId of [ids.agentA, ids.agentAB, ids.agentAC, ids.agentAD, ids.agentAE, ids.agentNone, ids.agentRow].filter(Boolean)) {
    const a = await call("DELETE", `/api/admin/agents/${agentId}`); out.push([`agent:${agentId}`, a.status]);
  }
  for (const roleId of [ids.roleA, ids.roleAB, ids.roleAC, ids.roleAD, ids.roleAE, ids.roleNone, ids.roleRowDomain, `${ids.roleRowDomain}-tpl`].filter(Boolean)) {
    const r = await call("DELETE", `/api/admin/roles/${roleId}`, { dryRun: false }); out.push([`role:${roleId}`, r.status]);
  }
  for (const [domain, name] of [[ids.skillDomain, ids.skillBacklog], [ids.skillDomain, ids.skillReport]].filter(([d, n]) => d && n)) {
    const g = await call("GET", `/api/skills/${domain}/${name}`);
    const gJson = await g.json().catch(() => ({}));
    const version = gJson?.skill?.file_version ?? gJson?.data?.file_version ?? "";
    const r = await call("DELETE", `/api/skills/${domain}/${name}`, { expected_version: version });
    out.push([`skill:${name}`, r.status]);
  }
  if (ids.wikiKey) {
    const page = await call("GET", `/api/wiki/${encodeURIComponent(ids.wikiKey)}`);
    const pageJson = await page.json().catch(() => ({}));
    const wikiVersion = pageJson?.data?.file_version ?? "";
    const w = await call("DELETE", `/api/wiki/${encodeURIComponent(ids.wikiKey)}?expected_version=${encodeURIComponent(wikiVersion)}`);
    out.push([`wiki:${ids.wikiKey}`, w.status]);
  }
  for (const [conn, schema, source] of [
    ["demo-mysql", DB, ids.sourceA], ["demo-mysql", DB, ids.sourceB], ["demo-mysql", DB, ids.sourceD], ["demo-mysql", DB, ids.sourceE],
    [ids.cConnection, ids.cDatabase, ids.sourceC], [ids.cConnection, ids.cDatabase, ids.sourceCOnly]
  ].filter(([c, s, n2]) => c && s && n2)) {
    const o = await call("DELETE", `/api/semantic-assets/overlay/${conn}/${encodeURIComponent(source)}?dryRun=false`);
    out.push([`overlay:${conn}/${source}`, o.status]);
  }
  if (ids.cConnection) {
    const c = await call("DELETE", `/api/connections/${ids.cConnection}`, { dryRun: false });
    out.push([`connection:${ids.cConnection}`, c.status]);
  }
  try {
    mysql(mysqlContainer, [
      `DROP TABLE IF EXISTS ${DB}.${ids.tableA};`,
      `DROP TABLE IF EXISTS ${DB}.${ids.tableB};`,
      `DROP TABLE IF EXISTS ${DB}.${ids.tableD};`,
      `DROP TABLE IF EXISTS ${DB}.${ids.tableE};`
    ].join("\n"));
    mysql(arg(argv, "c-mysql-container", "lucy-qan-uat-qan-c-db-1"), `DROP DATABASE IF EXISTS ${ids.cDatabase};`);
    out.push(["mysql", "dropped"]);
  } catch (error) { out.push(["mysql", String(error).slice(0, 80)]); }
  try {
    const contentRoot = execFileSync("docker", ["exec", lucyContainer, "printenv", "LUCY_CONTENT_ROOT"], { encoding: "utf8" }).trim().replace(/\/$/, "");
    for (const [connectionId, database, tables] of [["demo-mysql", DB, [ids.tableA, ids.tableB, ids.tableD, ids.tableE]], [ids.cConnection, ids.cDatabase, [ids.tableC, ids.tableCOnly]]]) {
      if (!connectionId || !database) continue;
      const manifestPath = `${contentRoot}/semantic-layer/${connectionId}/_schema/${database}.yaml`;
      let doc;
      try { doc = parseDocument(execFileSync("docker", ["exec", lucyContainer, "cat", manifestPath], { encoding: "utf8" })); } catch { continue; }
      for (const key of [...(doc.get("tables")?.items ?? []).map((v) => v.key?.value)].filter((k) => tables.includes(String(k)))) {
        doc.deleteIn(["tables", key]);
      }
      const up = await call("POST", "/api/catalog/assets/upload", { connectionId, schema: database, assetKind: "schema_manifest", filename: `${database}.yaml`, content: String(doc), confirmOverwrite: true });
      out.push([`manifest_clean:${connectionId}`, up.status]);
    }
  } catch (error) { out.push(["manifest_clean", String(error).slice(0, 80)]); }
  const report = { cleanedAt: new Date().toISOString(), results: out };
  writeFileSync(path.join(path.dirname(path.resolve(file)), "cleanup-qan.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const run = cmd === "cleanup" ? cleanup(rest)
    : cmd === "seed" ? seed(rest)
      : Promise.resolve((console.error("usage: seed | cleanup"), 64));
  run
    .then((code) => { process.exitCode = code; })
    .catch((err) => { console.error(err); process.exitCode = 3; });
}
