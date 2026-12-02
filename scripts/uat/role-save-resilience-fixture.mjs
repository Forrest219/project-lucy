/**
 * role-save-resilience-fixture.mjs — REQ-0141 RSR-R0 夹具预置与校准。
 *
 * 阶段 A（数据/目录，直接写三树 + ktx.yaml，seed-target-3m 同款已验证模式）：
 *   - MySQL 建 rsr_uat 库：rsr_allowed（双租户金样行）、rsr_denied（防泄漏哨兵）、
 *     rsr_negative_ok（负向身份的独立允许表）。
 *   - uat_t3m_scale/_schema/rsr_uat.yaml 三树同步；ktx.yaml enabled_tables 追加。
 *   - 重启 lucy 使 ktx.yaml 生效，等健康。
 * 阶段 B（身份，走产品 API 保持一致性）：3 个角色 + 3 个 Agent + 各签 1 Token。
 *   - rsr_role_edited：rsr_allowed 可查，tools 不含 entity_details（RSR-03 被编辑角色）。
 *   - rsr_role_unaffected：rsr_allowed 可查 + entity_details（正向对照）。
 *   - rsr_role_negative：仅 rsr_negative_ok + entity_details，rsr_denied 始终拒绝。
 * 阶段 C（R0 校准，纯 MCP）：
 *   - rsr_edited lucy_query rsr_allowed → 金样事实行；
 *   - rsr_edited lucy_freshness → 明确工具级拒绝；unaffected 同参数 → 成交（对照）。
 *
 * Token 明文只落 SECRET_DIR/rsr-tokens.json（0600），不打印。
 * 用法：UAT_LUCY_CONTAINER=... UAT_DEMO_DB_CONTAINER=... node scripts/uat/role-save-resilience-fixture.mjs
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { WEB, MCP, SECRET_DIR, lucyContainer, dbContainer } from "./role-save-resilience-stack.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LUCY = process.env.UAT_LUCY_CONTAINER || lucyContainer();
const DB = process.env.UAT_DEMO_DB_CONTAINER || dbContainer();
const CONN_ID = "uat_t3m_scale";
const SCHEMA = "rsr_uat";
const ACCESS_YAML = "/data/lucy/webui/config/access.yaml";

const GOLDEN_ALLOWED_A = 4213;
const GOLDEN_ALLOWED_B = 9981;
const SENTINEL = "RSR_SENTINEL_DO_NOT_LEAK_20261130";

function docker(args, input) {
  return execFileSync("docker", args, {
    cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 300_000,
    ...(input !== undefined ? { input } : {}),
  });
}

const mysql = (sql) => docker(["exec", "-i", DB, "mysql", "-uroot", "-plucy_demo_root"], sql);

async function waitHealthy(timeoutMs = 300_000) {
  const started = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${WEB}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok && (await res.json())?.ok) return;
    } catch { /* 未就绪 */ }
    if (Date.now() - started > timeoutMs) throw new Error("lucy 重启后未健康");
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function restartLucy() {
  try { docker(["exec", LUCY, "sh", "-c", "kill 1"]) ; } catch { /* 退出即成 */ }
  return waitHealthy();
}

// ── 阶段 A ────────────────────────────────────────────────────────────────

function seedMysql() {
  mysql([
    "USE uat_scale_mysql;",
    "CREATE TABLE IF NOT EXISTS rsr_allowed (id INT NOT NULL PRIMARY KEY, tenant VARCHAR(16) NOT NULL, metric_value INT NOT NULL, label VARCHAR(64));",
    `INSERT IGNORE INTO rsr_allowed VALUES (1,'tenant_a',${GOLDEN_ALLOWED_A},'golden-a'),(2,'tenant_b',${GOLDEN_ALLOWED_B},'golden-b');`,
    "CREATE TABLE IF NOT EXISTS rsr_denied (id INT NOT NULL PRIMARY KEY, secret_value VARCHAR(128), label VARCHAR(64));",
    `INSERT IGNORE INTO rsr_denied VALUES (1,'${SENTINEL}','sentinel-row');`,
    "CREATE TABLE IF NOT EXISTS rsr_negative_ok (id INT NOT NULL PRIMARY KEY, metric_value INT NOT NULL, label VARCHAR(64));",
    "INSERT IGNORE INTO rsr_negative_ok VALUES (1,777,'negative-golden');",
    "DROP DATABASE IF EXISTS rsr_uat;",
    "",
  ].join("\n"));
  console.log("[rsr-fixture] MySQL uat_scale_mysql.rsr_* 就绪");
}

/**
 * `_schema/*.yaml` 仅接受 `tables:` 映射格式；且 source map 的 schema 维度取自
 * manifest 文件名（acl.ts buildSourceMapFromDisk），因此 rsr 表必须并入既有的
 * `uat_scale_mysql.yaml`（selector schema=uat_scale_mysql 才能命中）。
 */
function tablesManifestYaml() {
  const cols = (extra) => [
    "      - name: id",
    "        type: number",
    "        pk: true",
    "        nullable: false",
    ...extra.flatMap(([n, t]) => [`      - name: ${n}`, `        type: ${t}`]),
  ];
  const block = (name, extra) => [
    `  ${name}:`,
    `    table: uat_scale_mysql.${name}`,
    "    columns:",
    ...cols(extra),
  ].join("\n");
  return {
    appendTo: "uat_scale_mysql.yaml",
    blocks: [
      block("rsr_allowed", [["tenant", "string"], ["metric_value", "number"], ["label", "string"]]),
      block("rsr_denied", [["secret_value", "string"], ["label", "string"]]),
      block("rsr_negative_ok", [["metric_value", "number"], ["label", "string"]]),
    ].join("\n") + "\n",
  };
}

async function writeManifestThreeTrees() {
  const { appendTo, blocks } = tablesManifestYaml();
  const roots = ["/data/lucy/config/semantic-layer", "/data/lucy/semantic-layer", "/data/lucy/runtime/semantic-layer"];
  const local = "/tmp/rsr-manifest-merged.yaml";
  let merged = false;
  for (const r of roots) {
    const file = `${r}/${CONN_ID}/_schema/${appendTo}`;
    try {
      docker(["exec", LUCY, "test", "-f", file]);
      docker(["cp", `${LUCY}:${file}`, local]);
      let text = readFileSync(local, "utf8");
      if (!text.endsWith("\n")) text += "\n";
      if (!text.includes("rsr_allowed:")) {
        text += blocks;
        writeFileSync(local, text, "utf8");
        docker(["cp", local, `${LUCY}:${file}`]);
        docker(["exec", "-u", "0", LUCY, "chown", "10001:10001", file]);
      }
      merged = true;
    } catch {
      /* 该树无此文件，跳过 */
    }
  }
  // 清掉此前误写的独立 rsr_*.yaml / rsr_uat.yaml（schema 维度不匹配）
  for (const r of roots) {
    docker(["exec", LUCY, "sh", "-c",
      `rm -f ${r}/${CONN_ID}/_schema/rsr_allowed.yaml ${r}/${CONN_ID}/_schema/rsr_denied.yaml ${r}/${CONN_ID}/_schema/rsr_negative_ok.yaml ${r}/${CONN_ID}/_schema/rsr_uat.yaml`]);
  }
  if (!merged) throw new Error(`未找到 ${CONN_ID}/_schema/${appendTo}，请先跑 seed-target-3m`);
  console.log(`[rsr-fixture] rsr 表并入 ${appendTo}（${roots.length} 树，幂等）`);
  await writeRsrOverlay(roots);
}

/** per-table overlay：semantic-layer/<conn>/<source>.yaml，声明 grain+measures 使 lucy_query 可用。 */
async function writeRsrOverlay(roots) {  const overlay = [
    "name: rsr_allowed",
    "",
    "grain:",
    "  - id",
    "",
    "measures:",
    "  - name: golden_total",
    "    expr: sum(metric_value)",
    "    description: 金样合计（tenant_a 行 metric_value=4213）。",
    "",
    "  - name: row_count",
    "    expr: count(*)",
    "    description: 行数。",
    "",
  ].join("\n");
  const tmp = "/tmp/rsr-overlay.yaml";
  writeFileSync(tmp, overlay, "utf8");
  for (const r of roots) {
    const dir = `${r}/${CONN_ID}`;
    docker(["exec", LUCY, "mkdir", "-p", dir]);
    docker(["cp", tmp, `${LUCY}:${dir}/rsr_allowed.yaml`]);
    docker(["exec", "-u", "0", LUCY, "chown", "10001:10001", `${dir}/rsr_allowed.yaml`]);
  }
  console.log("[rsr-fixture] rsr_allowed overlay（grain+measures）三树写入");
}

function appendEnabledTables() {
  const tmp = "/tmp/rsr-ktx.yaml";
  docker(["cp", `${LUCY}:/data/lucy/ktx.yaml`, tmp]);
  const doc = YAML.parse(readFileSync(tmp, "utf8"));
  const conn = doc?.connections?.[CONN_ID];
  if (!conn) throw new Error(`ktx.yaml 缺连接 ${CONN_ID}`);
  const want = ["uat_scale_mysql.rsr_allowed", "uat_scale_mysql.rsr_denied", "uat_scale_mysql.rsr_negative_ok"];
  const enabled = new Set(conn.enabled_tables ?? []);
  const before = enabled.size;
  for (const t of want) enabled.add(t);
  conn.enabled_tables = [...enabled];
  writeFileSync(tmp, YAML.stringify(doc), "utf8");
  docker(["exec", LUCY, "cp", "/data/lucy/ktx.yaml", "/data/lucy/ktx.yaml.bak.rsr"]);
  docker(["cp", tmp, `${LUCY}:/data/lucy/ktx.yaml`]);
  docker(["exec", "-u", "0", LUCY, "chown", "10001:10001", "/data/lucy/ktx.yaml"]);
  console.log(`[rsr-fixture] enabled_tables 追加 ${enabled.size - before} 张（rsr_*）`);
}

// ── 阶段 B（产品 API）────────────────────────────────────────────────────

let cookie = "";
const api = async (p, m = "GET", body) => {
  const res = await fetch(`${WEB}${p}`, {
    method: m,
    headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, headers: res.headers };
};

async function adminSession() {
  const credFile = path.join(SECRET_DIR, "admin.json");
  const cred = JSON.parse(readFileSync(credFile, "utf8"));
  const login = await api("/api/auth/login", "POST", { adminId: cred.adminId, password: cred.password });
  if (login.status !== 200) throw new Error(`管理员登录失败 ${login.status}`);
  cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}

const ROLE_TOOLS_BASE = ["lucy_catalog", "lucy_query", "lucy_read_source"];

async function ensureRole(roleId, description, tableNames, tools) {
  const get = await api(`/api/admin/roles/${roleId}`);
  if (get.status === 200) { console.log(`[rsr-fixture] 角色 ${roleId} 已存在，跳过`); return; }
  const role = {
    description,
    permission_model_version: 2,
    allow: {
      connections: [CONN_ID],
      tableSelectors: [{
        connection: CONN_ID,
        schema: "uat_scale_mysql",
        names: tableNames,
        row_access: "all",
      }],
      tools,
    },
  };
  const res = await api("/api/admin/roles", "POST", { roleId, role, dryRun: false });
  if (res.status !== 200) throw new Error(`角色 ${roleId} 创建失败 ${res.status} ${JSON.stringify(res.json?.error ?? res.json).slice(0, 300)}`);
  console.log(`[rsr-fixture] 角色 ${roleId} 已创建`);
}

async function ensureAgent(agentId, name, roleId) {
  const get = await api(`/api/admin/agents/${agentId}`);
  if (get.status === 200) { console.log(`[rsr-fixture] Agent ${agentId} 已存在，跳过`); return; }
  const res = await api("/api/admin/agents", "POST", { dryRun: false, agent: { id: agentId, name, role: roleId } });
  if (res.status !== 200) throw new Error(`Agent ${agentId} 创建失败 ${res.status} ${JSON.stringify(res.json?.error ?? res.json).slice(0, 300)}`);
  console.log(`[rsr-fixture] Agent ${agentId} 已创建`);
}

async function issueToken(agentId, label) {
  const tokensFile = path.join(SECRET_DIR, "rsr-tokens.json");
  const tokens = existsSync(tokensFile) ? JSON.parse(readFileSync(tokensFile, "utf8")) : {};
  if (tokens[`${agentId}.${label}`]) { console.log(`[rsr-fixture] token ${agentId}.${label} 已签发，复用`); return; }
  const res = await api(`/api/admin/agents/${agentId}/tokens`, "POST", { label, dryRun: false, expires_in: "30d" });
  if (res.status !== 200) throw new Error(`token ${agentId} 签发失败 ${res.status}`);
  const plain = res.json?.data?.token;
  if (typeof plain !== "string") throw new Error(`token ${agentId} 响应无明文`);
  tokens[`${agentId}.${label}`] = plain;
  mkdirSync(SECRET_DIR, { recursive: true });
  writeFileSync(tokensFile, JSON.stringify(tokens, null, 2), { mode: 0o600 });
  chmodSync(tokensFile, 0o600);
  console.log(`[rsr-fixture] token ${agentId}.${label} 已签发（明文仅入 ${path.basename(tokensFile)}）`);
}

// ── 阶段 C（R0 纯 MCP 校准）──────────────────────────────────────────────

function parseRpc(text) { try { return JSON.parse(text); } catch { return undefined; } }

async function mcpRpc(token, body, session) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  if (session) headers["mcp-session-id"] = session;
  const res = await fetch(MCP, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  const text = await res.text();
  return { status: res.status, json: parseRpc(text), session: res.headers.get("mcp-session-id") };
}

async function mcpCallTool(token, name, args) {
  const init = await mcpRpc(token, { jsonrpc: "2.0", id: `init-${Date.now()}`, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "rsr-r0", version: "0" } } });
  if (init.status !== 200 || !init.session) throw new Error(`initialize 失败 ${init.status}`);
  await mcpRpc(token, { jsonrpc: "2.0", method: "notifications/initialized" }, init.session);
  const r = await mcpRpc(token, { jsonrpc: "2.0", id: `call-${Date.now()}`, method: "tools/call", params: { name, arguments: args } }, init.session);
  const result = r.json?.result;
  return { status: r.status, text: result?.content?.[0]?.text ?? "", data: result?.data ?? result?.structuredContent, isError: result?.isError === true };
}

function tokens() {
  return JSON.parse(readFileSync(path.join(SECRET_DIR, "rsr-tokens.json"), "utf8"));
}

async function r0Calibrate() {
  const t = tokens();
  const edited = t["rsr_edited.main"];
  const unaffected = t["rsr_unaffected.main"];

  // 基础问数：lucy_query 结构化形状（overlay 语义源提供 measures）。
  const queryOk = await mcpCallTool(edited, "lucy_query", {
    connectionId: CONN_ID,
    measures: ["rsr_allowed.golden_total"],
    dimensions: [{ field: "rsr_allowed.tenant" }, { field: "rsr_allowed.label" }],
    limit: 10,
  });
  const queryOkHasGolden = JSON.stringify(queryOk.data ?? queryOk.text).includes(String(GOLDEN_ALLOWED_A));
  console.log(`[rsr-r0] edited lucy_query rsr_allowed: isError=${queryOk.isError} 金样=${queryOkHasGolden}`);
  if (queryOk.isError || !queryOkHasGolden) throw new Error(`R0 正向取数失败：${queryOk.text.slice(0, 200)}`);

  const deniedTool = await mcpCallTool(edited, "lucy_freshness", { connectionId: CONN_ID, sourceName: "rsr_allowed" });
  const controlTool = await mcpCallTool(unaffected, "lucy_freshness", { connectionId: CONN_ID, sourceName: "rsr_allowed" });
  console.log(`[rsr-r0] edited lucy_freshness: isError=${deniedTool.isError} text=${deniedTool.text.slice(0, 120)}`);
  console.log(`[rsr-r0] unaffected lucy_freshness（对照）: isError=${controlTool.isError}`);

  const result = {
    editedQuery: { isError: queryOk.isError, golden: queryOkHasGolden },
    editedFreshnessDenied: deniedTool.isError,
    controlFreshnessOk: !controlTool.isError,
  };
  writeFileSync(path.join(SECRET_DIR, "r0-calibration.json"), JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2), { mode: 0o600 });
  if (!deniedTool.isError) throw new Error("R0 失败：被编辑角色未出现工具级拒绝");
  if (controlTool.isError) throw new Error("R0 失败：对照 token 的 lucy_freshness 也被拒（不是工具授权问题就是上游问题）");
  console.log("[rsr-r0] R0 校准通过（拒绝/对照双向成立）");
}

// ── main ─────────────────────────────────────────────────────────────────

async function main() {
  const phase = process.argv[2] ?? "all";
  if (phase === "all" || phase === "data") {
    seedMysql();
    writeManifestThreeTrees();
    appendEnabledTables();
    console.log("[rsr-fixture] 重启 lucy 使目录生效…");
    await restartLucy();
  }
  if (phase === "all" || phase === "identity") {
    await adminSession();
    await ensureRole("rsr_role_edited", "REQ-0141 RSR 被编辑角色（不含 lucy_freshness）", ["rsr_allowed"], ROLE_TOOLS_BASE);
    await ensureRole("rsr_role_unaffected", "REQ-0141 RSR 不受影响对照（含 lucy_freshness）", ["rsr_allowed"], [...ROLE_TOOLS_BASE, "lucy_freshness"]);
    await ensureRole("rsr_role_negative", "REQ-0141 RSR 负向对照（仅独立允许表）", ["rsr_negative_ok"], [...ROLE_TOOLS_BASE, "lucy_freshness"]);
    await ensureAgent("rsr_edited", "RSR 被编辑身份", "rsr_role_edited");
    await ensureAgent("rsr_unaffected", "RSR 不受影响身份", "rsr_role_unaffected");
    await ensureAgent("rsr_negative", "RSR 负向身份", "rsr_role_negative");
    for (const a of ["rsr_edited", "rsr_unaffected", "rsr_negative"]) await issueToken(a, "main");
  }
  if (phase === "all" || phase === "r0") {
    await r0Calibrate();
  }
  console.log("[rsr-fixture] 完成");
}

main().catch((error) => { console.error(error); process.exit(1); });
