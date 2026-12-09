#!/usr/bin/env node
// 在被测 Lucy 上供应回归所需对象：数据连接 → 结构清单 → 启用表 → 角色 → 各身份的 Agent → 签发 token。
// 两种模式：默认＝新建连接/角色（Doris 外部 Hive 分区 profile）；profile.provision.existingConnection=true＝
// 连接与角色已存在（如 demo-mysql、lucy-ops），只为 identities[*].roles 建 QA 专用 Agent 并签 token，不改任何角色。
// 幂等：已存在的连接/角色/Agent 跳过；token 每次重签（有效期 24h）。token 只写 0600 文件，不打印。
//
//   LUCY_QA_WEBUI_URL=http://127.0.0.1:55178 LUCY_QA_ADMIN_FILE=<凭据文件> DORIS_USER=… DORIS_PW=… \
//     node scripts/e2e/qa-regression/lab/provision.mjs [--profile doris-hive-partition] [--tokens-out <路径>]
//
// 管理员凭据文件格式（0600，不入库）：  adminId: xxx  /  password: yyy
// 前置：被测 Lucy 已完成首个管理员认领；对照库账号具备只读权限。
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../../..");
const { values: opt } = parseArgs({ options: { profile: { type: "string", default: "doris-hive-partition" }, "tokens-out": { type: "string" } }, strict: true });

const profilePath = existsSync(opt.profile) ? opt.profile : path.join(HERE, "..", "profiles", `${opt.profile}.json`);
const profile = JSON.parse(readFileSync(profilePath, "utf8"));
const P = profile.provision;
if (!P) {
  console.error("profile 没有 provision 配置");
  process.exit(2);
}
const BASE = process.env.LUCY_QA_WEBUI_URL ?? profile.lab?.webuiUrl;
const adminFile = process.env.LUCY_QA_ADMIN_FILE;
const dbUser = process.env[profile.truth?.userEnv ?? "DORIS_USER"];
const dbPw = process.env[profile.truth?.passwordEnv ?? "DORIS_PW"];
const EXISTING = P.existingConnection === true;
if (!BASE || !adminFile || !existsSync(adminFile) || (!EXISTING && (!dbUser || !dbPw))) {
  console.error(`缺少：LUCY_QA_WEBUI_URL、LUCY_QA_ADMIN_FILE（存在的文件）${EXISTING ? "" : "、对照库账号环境变量（见 profile.truth.userEnv/passwordEnv）"}`);
  process.exit(2);
}

const CONN = profile.connectionId;
const SCHEMA = profile.table?.schema;
const TABLES = [profile.table?.source];
const ROLE = `qar_${CONN.replace(/[^A-Za-z0-9_]/g, "_")}`.slice(0, 48);
const short = CONN.replace(/[^A-Za-z0-9]/g, "").slice(0, 14);
const idShort = (identity) => (identity === "INTERACTIVE" ? "int" : identity === "INTEGRATION" ? "igr" : identity.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8));
const AGENTS = Object.entries(profile.identities).map(([identity, v]) => ({
  id: `qar_${idShort(identity)}_${short}`,
  name: `QA regression ${identity.toLowerCase()} (${CONN})`,
  workloadClass: v.workloadClass ?? (identity === "INTEGRATION" ? "integration" : "interactive"),
  roles: v.roles ?? [ROLE],
  env: v.tokenEnv
}));
const TOOLS = ["lucy_catalog", "lucy_query", "lucy_read_source", "lucy_explain_query", "lucy_freshness", "lucy_begin_question", "lucy_continue_question", "connection_list", "wiki_search", "wiki_read"];

let cookie = "";
async function api(method, url, body) {
  const res = await fetch(`${BASE}${url}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
const step = (name, r) => console.log(`${r.status >= 400 ? "FAIL" : "ok  "} ${name}  HTTP ${r.status}${r.status >= 400 ? ` ${JSON.stringify(r.json?.error ?? r.json).slice(0, 240)}` : ""}`);

const login = Object.fromEntries(readFileSync(adminFile, "utf8").split(/\r?\n/).map((l) => l.trim().match(/^([^：:]+)[：:]\s*(.*)$/)).filter(Boolean).map((m) => [m[1].trim(), m[2].trim()]));
const lr = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminId: login.adminId, password: login.password }) });
cookie = (lr.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
if (!lr.ok || !cookie) {
  console.error(`管理端登录失败 HTTP ${lr.status}`);
  process.exit(2);
}

if (!EXISTING) {
// 1. 连接。会话默认落在 internal，Database 需写 catalog.database（外部 Catalog 用三段表名）
const existing = await api("GET", "/api/connections");
if ((existing.json?.data?.connections ?? []).some((c) => c.id === CONN)) console.log(`skip connection ${CONN} (exists)`);
else {
  const created = await api("POST", "/api/connections", { id: CONN, dryRun: false, acknowledgeSeparateConnection: true, acknowledgeDifferentDatabase: true, driver: P.driver, host: P.host, port: P.port, database: P.database, username: dbUser, password: dbPw, schemas: [SCHEMA] });
  step(`create connection ${CONN}`, created);
  if (created.status >= 400) process.exit(1);
}

// 2. 结构清单 + 启用表 + 索引（grain 保持 schema-structure 生成的默认，即新接表的真实默认状态）
const prep = await api("POST", `/api/connections/${CONN}/schema-structure`, { schema: SCHEMA, tables: TABLES });
step(`schema-structure ${SCHEMA}.[${TABLES.join(",")}]`, prep);
if (prep.status >= 400 || !prep.json?.data?.yaml) {
  console.error("schema-structure 未返回清单");
  process.exit(1);
}
const asset = { connectionId: CONN, schema: SCHEMA, assetKind: "schema_manifest", filename: `${SCHEMA}.yaml`, content: prep.json.data.yaml };
step("validate manifest", await api("POST", "/api/catalog/assets/validate", asset));
step("upload manifest", await api("POST", "/api/catalog/assets/upload", { ...asset, confirmOverwrite: true }));
step("catalog reload", await api("POST", "/api/catalog/reload", { connectionId: CONN, schema: SCHEMA }));
step("enable tables", await api("PUT", `/api/connections/${CONN}/enabled-tables`, { dryRun: false, enabledTables: TABLES.map((t) => `${SCHEMA}.${t}`) }));
step("semantic reindex", await api("POST", "/api/semantic-assets/reindex", { connectionId: CONN }));

// 3. 角色（只授权这一条连接与这些表）
const roleBody = { description: `QA regression：只读 ${CONN}`, allow: { connections: [CONN], tableSelectors: [{ connection: CONN, schema: SCHEMA, names: TABLES }], tools: TOOLS } };
if ((await api("GET", `/api/admin/roles/${ROLE}`)).status === 200) console.log(`skip role ${ROLE} (exists)`);
else step(`create role ${ROLE}`, await api("POST", "/api/admin/roles", { dryRun: false, roleId: ROLE, role: roleBody }));

}

// 4. Agent + token
const lines = [];
for (const a of AGENTS) {
  if ((await api("GET", `/api/admin/agents/${a.id}`)).status === 200) console.log(`skip agent ${a.id} (exists)`);
  else step(`create agent ${a.id} workload=${a.workloadClass}`, await api("POST", "/api/admin/agents", { dryRun: false, agent: { id: a.id, name: a.name, roles: a.roles, workloadClass: a.workloadClass } }));
  const tok = await api("POST", `/api/admin/agents/${a.id}/tokens`, { label: `qar-${Date.now().toString(36)}`, expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(), dryRun: false });
  step(`issue token ${a.id}`, tok);
  const plain = tok.json?.data?.token ?? tok.json?.data?.plaintext ?? tok.json?.token ?? "";
  if (plain) lines.push(`${a.env}=${plain}`);
}
if (lines.length) {
  const out = opt["tokens-out"] ?? path.join(REPO, "inbox", "qa-regression-runs", `tokens-${CONN}.env`);
  mkdirSync(path.dirname(out), { recursive: true });
  // 合并写入：多个 profile 共用一个 token 文件时，只覆盖本次签发的键，保留其余
  const kept = existsSync(out) ? readFileSync(out, "utf8").split("\n").filter((l) => l.includes("=") && !lines.some((n) => l.startsWith(`${n.split("=")[0]}=`))) : [];
  writeFileSync(out, `${[...kept, ...lines].join("\n")}\n`, { mode: 0o600 });
  chmodSync(out, 0o600);
  console.log(`tokens 已写入（0600）：${path.relative(process.cwd(), out)}  [${lines.map((l) => l.split("=")[0]).join(", ")}]`);
  console.log(`运行：node scripts/e2e/qa-regression/run.mjs --tokens-file ${path.relative(process.cwd(), out)}`);
}
