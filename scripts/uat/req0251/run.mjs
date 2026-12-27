import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from "../../../webui/node_modules/playwright/index.mjs";
import { reviewTasks } from "./reviews.mjs";
const stageName = process.argv[2], fresh = stageName === "fresh";
assert(["prepare", "browser", "verify", "runtime", "abort", "resume", "lifecycle", "fresh", "dual", "usage", "surface", "owner", "publish"].includes(stageName), "unknown DU stage");
const batch = process.env.DU_BATCH ?? "1227";
assert(/^[a-z0-9]{4,20}$/.test(batch), "isolated DU batch name");
const project = "lucy-s5-du2-" + batch + (fresh ? "-fresh" : "");
const dir = "inbox/du2-secrets", WEBUI = "http://127.0.0.1:55541", MCP = "http://127.0.0.1:57941/mcp", CONTAINER = project + "-lucy-1";
const inspect = (pattern) => execFileSync("docker", ["inspect", "--format", pattern, CONTAINER], { encoding: "utf8" }).trim();
assert.equal(inspect('{{index .Config.Labels "com.docker.compose.project"}}'), project);
const expectedTag = process.env.LUCY_SQLITE_DEMO_IMAGE ?? "project-lucy:ops-s5-du2";
assert(["project-lucy:ops-s5-du2","project-lucy:ops-s5-casp-final","project-lucy:ops-s5-unified"].includes(expectedTag));
assert.equal(inspect('{{.Config.Image}}'), expectedTag);
assert.equal(inspect('{{.Image}}'), execFileSync("docker",["image","inspect","--format","{{.Id}}",expectedTag],{encoding:"utf8"}).trim());
for (const [inside, outside] of [["5174", "55541"], ["7879", "57941"]]) {
  assert.equal(execFileSync("docker", ["port", CONTAINER, inside + "/tcp"], { encoding: "utf8" }).trim(), "127.0.0.1:" + outside);
}
const file = dir + "/" + project, exists = existsSync(file);
if (!exists) {
  assert(fresh || stageName === "prepare", "first initialize the isolated project");
  writeFileSync(file, randomBytes(24).toString("hex") + "aA2!", { mode: 0o600, flag: "wx" });
}
const password = readFileSync(file, 'utf8'), adminId = 'suite_owner', RUN = Date.now().toString().slice(-7);
const tokenLabels = [], report = { apiTimings: [], fixtures: { roles: [], agents: [], tokens: [] }, checks: [] };
let ownerCookie = '', stage = 'login';

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

async function http(method, route, { body, cookie, headers = {}, auth = true, signal } = {}) {
  const started = performance.now();
  const res = await fetch(`${WEBUI}${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(auth && cookie ? { cookie } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  }
  catch {
    json = undefined;
  }
  const ms = Math.round((performance.now() - started) * 100) / 100;
  if (route !== "/api/auth/login" && route !== "/api/auth/bootstrap") {
    report.apiTimings.push({ method, route, status: res.status, ms });
  }
  return { status: res.status, json, text, ms, headers: res.headers };
}

function cookieOf(headers) {
  return (headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}

function expectApiOk(res, label) {
  if (res.status < 200 || res.status >= 300 || res.json?.ok !== true) {
    throw new Error(`${label}: HTTP ${res.status} ${res.json?.error?.code ?? "request_failed"}`);
  }
  return res.json.data;
}

function decodeMcpBody(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith("{"))
    return JSON.parse(trimmed);
  const rows = trimmed
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice(5).trim()));
  if (rows.length === 0)
    throw new Error("invalid MCP body");
  return rows.at(-1);
}

class McpClient {
  constructor(token) {
    this.token = token;
    this.sessionId = null;
  }
  headers() {
    return {
      authorization: `Bearer ${this.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {})
    };
  }
  async initialize() {
    const res = await fetch(MCP, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "req0251-duty-uat", version: "1.0" }
        }
      })
    });
    this.sessionId = res.headers.get("mcp-session-id");
    await res.text();
    if (!this.sessionId)
      throw new Error("MCP initialize did not return session id");
    const note = await fetch(MCP, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
    });
    await note.text();
  }
  async rpc(method, params) {
    if (!this.sessionId)
      await this.initialize();
    const res = await fetch(MCP, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method, params })
    });
    const text = await res.text();
    return { status: res.status, json: decodeMcpBody(text) };
  }
  async listTools() {
    const { json } = await this.rpc("tools/list", {});
    if (json.error)
      throw new Error("tools/list error");
    return ((json.result?.tools ?? [])).map((tool) => String(tool.name));
  }
  async call(name, args) {
    const { json } = await this.rpc("tools/call", { name, arguments: args });
    if (json.error) {
      return { isError: true, data: json.error, transportError: true };
    }
    const result = json.result ?? {};
    let data = result.data;
    if (!data || (typeof data === "object" && Object.keys(data).length === 0)) {
      const text = (result.content ?? []).find((item) => item.type === "text")?.text;
      if (typeof text === "string") {
        try {
          data = JSON.parse(text);
        }
        catch {
          data = { text };
        }
      }
    }
    return { isError: result.isError === true, data: data ?? {}, structured: result.structuredContent };
  }
  async close() {
    if (!this.sessionId)
      return;
    const res = await fetch(MCP, { method: "DELETE", headers: this.headers() }).catch(() => null);
    if (res)
      await res.text();
    this.sessionId = null;
  }
}

async function createRole(roleId, role, options = {}) {
  let rowPolicyConfirmation;
  if (!options.dryRun && role.allow.tableSelectors?.some(t => t.row_policy)) {
    const tables = role.allow.tableSelectors.flatMap(t => t.names.map(name => ({ name, connection: t.connection, schema: t.schema })));
    const preview = await api("admin/roles/preview-row-policy", { roleId, role, tables, operation: "role.create", confirmationOnly: true });
    assert(preview.confirmation, "row policy proof");
    rowPolicyConfirmation = preview.confirmation;
  }
  const res = await http("POST", "/api/admin/roles", {
    cookie: options.cookie ?? ownerCookie,
    body: { dryRun: options.dryRun ?? false, roleId, role, rowPolicyConfirmation }
  });
  return res;
}

async function ensureRole(roleId, role) {
  const preview = await createRole(roleId, role, { dryRun: true });
  if (preview.status >= 200 && preview.status < 300) {
    const res = await createRole(roleId, role);
    if (res.status >= 200 && res.status < 300 && res.json?.ok === true) {
      report.fixtures.roles.push(roleId);
      return;
    }
    throw new Error(`create role ${roleId} failed: ${res.status} ${res.json?.error?.code}`);
  }
  throw new Error(`role preview ${roleId} failed: ${preview.status} ${preview.json?.error?.code}`);
}

async function createAgent(agentId, roles) {
  const res = await http("POST", "/api/admin/agents", {
    cookie: ownerCookie,
    body: {
      dryRun: false,
      agent: {
        id: agentId,
        name: `REQ-0251 ${agentId}`,
        enabled: true,
        roles
      }
    }
  });
  if (res.status >= 200 && res.status < 300 && res.json?.ok === true) {
    report.fixtures.agents.push(agentId);
    return;
  }
  const code = res.json?.error?.code;
  throw new Error(`create agent ${agentId} failed: ${res.status} ${code}`);
}

async function mintToken(agentId, label, cookie = ownerCookie) {
  const res = await http("POST", `/api/admin/agents/${encodeURIComponent(agentId)}/tokens`, {
    cookie,
    body: {
      label,
      expires_at: new Date(Date.now() + 2 * 3600000).toISOString(),
      device_name: "req0251-uat"
    }
  });
  return res;
}

async function mintAndStore(agentId, label) {
  const res = await mintToken(agentId, label);
  if (res.status < 200 || res.status >= 300 || res.json?.ok !== true) {
    throw new Error(`mint token for ${agentId} failed: ${res.status} ${res.json?.error?.code}`);
  }
  const data = res.json.data ?? {};
  const token = data.token ?? data.accessToken ?? data.secret ?? data.plaintext ?? data.raw ?? null;
  if (!token)
    throw new Error("token mint response missing plaintext token");
  tokenLabels.push({ agentId, label });
  report.fixtures.tokens.push({ agentId, label });
  return token;
}

async function prepareSQLite() {
  const connectionId = "sqlite-demo";
  const setup = async (method, route, body) => expectApiOk(await http(method, route, { body, cookie: ownerCookie }), route);
  const connection = { id: connectionId, driver: "sqlite", database: "data/sqlite-demo-fixture.sqlite", schemas: ["main"] };
  const connections = await setup("GET", "/api/connections");
  if (!connections.connections?.some(item => item.id === connectionId)) {
    for (const dryRun of [true, false])
      await setup("POST", "/api/connections", { ...connection, dryRun });
  }
  const tables = ["orders", "people"];
  const { yaml } = await setup("POST", "/api/connections/sqlite-demo/schema-structure", { schema: "main", tables });
  assert(tables.every(name => yaml?.includes("table: " + name)), "SQLite 冻结样本不完整");
  const asset = { connectionId, schema: "main", assetKind: "schema_manifest", filename: "main.yaml", content: yaml };
  const checked = await setup("POST", "/api/catalog/assets/validate", asset);
  assert(checked.valid === true, "清单预检失败");
  // 仅覆盖项目附带的空占位清单，拒绝碰其他配置。先核对容器与宿主回环端口。
  const port = execFileSync("docker", ["port", CONTAINER, "5174/tcp"], { encoding: "utf8" }).trim();
  assert(port === new URL(WEBUI).host, "SQLite 容器与测试目标不匹配");
  const placeholder = execFileSync("docker", ["exec", CONTAINER, "cat", "/data/lucy/config/semantic-layer/sqlite-demo/_schema/main.yaml"]);
  assert(sha256(placeholder) === sha256(readFileSync("examples/sqlite-demo/project-template/semantic-layer/sqlite-demo/_schema/main.yaml")), "现有清单不是空占位文件");
  await setup("POST", "/api/catalog/assets/upload", { ...asset, confirmOverwrite: true });
  await setup("PUT", "/api/connections/sqlite-demo/enabled-tables", { enabledTables: tables, dryRun: false });
  // 与 P0 SQLite 冻结样本相同的行粒度，用于检验重复业务明细不会被折叠。
  for (const [table, grain] of [["orders", "order_id"], ["people", "region"]]) {
    execFileSync("docker", ["exec", "-i", CONTAINER, "node", "-e",
      'require("node:fs").writeFileSync(process.argv[1], require("node:fs").readFileSync(0), {flag:"wx"})',
      "/data/lucy/config/semantic-layer/sqlite-demo/" + table + ".yaml"], { input: "name: " + table + "\ngrain: [" + grain + "]\nmeasures:\n" + (table === "orders" ?
        "  - name: total_amount\n    expr: sum(amount)\n  - name: row_count\n    expr: count(distinct order_id)\n" :
        "  - name: people_count\n    expr: count(distinct region)\n") });
  }
  const reindex = await setup("POST", "/api/semantic-assets/reindex", { force: true });
  assert(reindex.reindex?.ok, "语义发布失败");
}
const api = async (path, body) => expectApiOk(await http(body ? 'POST' : 'GET', '/api/' + path, { cookie: ownerCookie, body }), path);
const root = "admin/admins/duty-policy", account = () => api(root);
const current = async (id) => (await account()).accounts.find(a => a.id === id);
const members = ["ops_du", "gov_du", "dual_du"];
const login = async (id) => {
  const res = await http("POST", "/api/auth/login", { body: { adminId: id, password } });
  expectApiOk(res, "login " + id);
  return cookieOf(res.headers);
};
const call = async (cookie, path, status = 200, body, method = body ? "POST" : "GET", headers) => {
  const res = await http(method, "/api/" + path, { cookie, body, headers });
  assert.equal(res.status, status, path + " returned " + res.status + " " + res.json?.error?.code);
  return status < 300 ? res.json?.data : res.json?.error?.code;
};
const agents = [["full_du", ["sqlite_full"]], ["east_du", ["sqlite_east"]], ["none_du", ["sqlite_none"]]];
const clients = [];

async function mcp(actor) {
  const c = new McpClient(await mintAndStore(actor, "du" + RUN + clients.length));
  clients.push(c);
  return c;
}
const truth = JSON.parse(execFileSync("python3", ["-c", `import sqlite3,json
db=sqlite3.connect("file:examples/sqlite-demo/fixture/sqlite-demo-fixture.sqlite?mode=ro",uri=True)
print(json.dumps([db.execute("select count(distinct order_id),sum(amount) from orders "+w).fetchone() for w in ["","where region='East'"]]))`]));
assert.deepEqual(truth, [[6, 600], [3, 300]]);

async function ask(c, expected, label, args = { connectionId: "sqlite-demo", measures: ["orders.row_count", "orders.total_amount"] }, queryTool = "lucy_query") {
  const start = performance.now(), r = await c.call(queryTool, args);
  const rows = r.structured?.rows ?? r.data?.rows ?? [];
  const actual = rows.length === 1 ? Object.values(rows[0]).map(Number).sort((a, b) => a - b) : [];
  report.checks.push({ label, ms: Math.round(performance.now() - start), expected, actual, denied: r.isError, reason: r.data?.reason ?? r.data?.code });
  if (expected === null) {
    assert(r.isError && rows.length === 0, label + " expected denial");
    return;
  }
  assert(!r.isError, label + " " + r.data?.reason);
  assert.deepEqual(actual, expected, label);
}
const draft = { domain: "sales", name: "revenue", display_name: "销售金额", description: "验收销售域", governance: { status: "draft", owner: "验收" }, binding: { status: "unbound" } };

async function setup() {
  stage = "bootstrap";
  if (!exists) {
    const res = await http("POST", "/api/auth/bootstrap", { body: { adminId, password, displayName: "验收所有者" }, headers: { "x-lucy-bootstrap-token": readFileSync(dir + "/webui-bootstrap-token", "utf8").trim() } });
    expectApiOk(res, "bootstrap");
    ownerCookie = cookieOf(res.headers);
  }
  else
    ownerCookie = await login(adminId);
  if (!ownerCookie)
    ownerCookie = await login(adminId);
  stage = "prepare sqlite";
  if (!exists)
    await prepareSQLite();
  const p = await account();
  if (p.mode === "legacy") {
    for (const [id, roles] of agents)
      if (!p.agents.some(a => a.id === id))
        await createAgent(id, roles);
    if (!fresh) {
      for (const id of members)
        if (!await current(id))
          await api("admin/admins", { adminId: id, password, role: "operator", displayName: id });
      const cat = await api("metrics");
      if (!cat.items.some(m => m.id === "sales.revenue"))
        await api("metrics", draft);
    }
  }
}
report.start = new Date().toISOString();
report.image = inspect("{{.Image}}");
report.limits = [inspect("{{.HostConfig.NanoCpus}}"), inspect("{{.HostConfig.Memory}}")];
report.phase = stageName;
let browser;

async function usageCheck() {
  stage = "DU-07 platform usage";
  const customer = await mcp("full_du");
  const q = { connectionId: "lucy-ops", measures: ["ops_calls.call_count"] };
  await ask(customer, null, "platform usage denied before grant", q);
  const actor = "telemetry" + RUN;
  const available = await api("admin/roles");
  const role = available.roles.find(r => ["system_usage_analyst", "lucy_ops_reader"].includes(r.id));
  assert(role, "missing usage role");
  await createAgent(actor, [role.id]);
  const client = await mcp(actor);
  const started = performance.now();
  const usage = await client.call("lucy_query", q);
  const rows = usage.structured?.rows ?? usage.data.rows ?? [];
  report.checks.push({ label: "usage only", ms: Math.round(performance.now() - started), rows: rows.length, reason: usage.data.reason, denied: usage.isError });
  assert(!usage.isError && rows.length === 1 && Number(Object.values(rows[0])[0]) > 0, "usage query");
  await ask(client, null, "usage does not authorize business");
  await ask(customer, truth[0], "ordinary query continues");
}

async function surfaceCheck() {
  stage = "DU-05 tool registration / DU-10 audit";
  const reader = await mcp("full_du");
  const tools = await reader.listTools();
  report.tools = tools.sort();
  assert(tools.includes("data_query_run"), "public data tool");
  assert.equal(tools.filter(t => /duty|runtime|admin|canary|reload/.test(t)).length, 0);
  await ask(reader, truth[0], "same legal query after restart and revocation", undefined, "data_query_run");
  report.audit = JSON.parse(execFileSync("docker", ["exec", CONTAINER, "node", "-e",
    'const db=new (require("/app/webui/node_modules/better-sqlite3"))("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true}); console.log(JSON.stringify(db.prepare("SELECT change_type,actor,target_id,write_status FROM config_change_log WHERE change_type LIKE ? ORDER BY id").all("duty%")))'], { encoding: "utf8" }));
  const last = report.audit.slice(-4);
  assert.deepEqual(last.map(r => r.change_type), ["duty_policy", "duty_aborted", "duty_policy", "duty_active"]);
  for (const item of last)
    assert(item.actor === adminId && item.write_status === "committed");
  assert.equal(last[0].target_id, last[1].target_id);
  assert.equal(last[2].target_id, last[3].target_id);
  assert.equal((await account()).activation.operation_id, last[3].target_id);
}

async function firstOwner() {
  stage = "DU-02A first owner";
  let p = await account();
  assert.equal(p.mode, "legacy", "requires an independent first-install volume");
  assert.equal(p.accounts.length, 1);
  assert.equal(p.duty_grants.length, 0);
  assert.equal((await change(p, [])).phase, "active");
  p = await account();
  const actor = "owner" + RUN;
  await createAgent(actor, ["sqlite_none"]);
  const ownerAgent = await mcp(actor);
  await ask(ownerAgent, null, "owner before independent business permission");
  const tokenPath = "admin/admins/" + adminId;
  assert.equal(await call(ownerCookie, tokenPath, 400, { enabled: false }, "PATCH"), "LAST_OWNER_REQUIRED");
  if (!p.duty_grants.length) {
    await call(ownerCookie, statusRoute, 403);
    await call(ownerCookie, "metrics", 403, draft, "POST", { "idempotency-key": randomUUID() });
    const grants = ["list", "create"].map(action => ({ ...sys(p, adminId), scope: { object_keys: ["sales/"] },
      capabilities: [action === "list" ? { capability_id: "metric.read", action, view: "dictionary" } :
          { capability_id: "metric.draft.create", action, view: "change" }] }));
    assert.equal((await change(p, [sys(p, adminId), ...grants])).phase, "active");
  }
  await call(ownerCookie, statusRoute);
  const saved = await call(ownerCookie, "metrics", 200, { ...draft, name: "own_" + RUN }, "POST", { "idempotency-key": randomUUID() });
  assert.equal(saved.receipt.status, "completed");
  await ask(ownerAgent, null, "site permission alone");
  stage = "DU-02A explicit role";
  await call(ownerCookie, "admin/agents/" + actor, 200, { dryRun: false, patch: { roles: ["sqlite_full"] } }, "PATCH");
  await ask(ownerAgent, truth[0], "same actor after explicit business grant");
}

async function dualRole() {
  stage = "DU-03 separate Agent grants";
  const limited = "people" + RUN, actor = "dual" + RUN;
  await ensureRole(limited, { description: "only people metadata", permission_model_version: 2, allow: { connections: ["sqlite-demo"],
      tableSelectors: [{ connection: "sqlite-demo", schema: "main", names: ["people"], row_access: "all" }], tools: ["data_schema_get"] } });
  const orders = "orders" + RUN;
  await ensureRole(orders, { description: "East orders only", permission_model_version: 2, allow: { connections: ["sqlite-demo"],
      tableSelectors: [{ connection: "sqlite-demo", schema: "main", names: ["orders"], row_access: "scoped",
          row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] } }], tools: ["data_query_run"] } });
  await createAgent(actor, [orders, limited]);
  const c = await mcp(actor);
  const schema = await c.call("lucy_read_source", { connectionId: "sqlite-demo", sourceName: "people" });
  assert(!schema.isError, "authorized metadata");
  await ask(c, truth[1], "same Agent query");
  await ask(c, null, "no cross-grant query", { connectionId: "sqlite-demo", measures: ["people.people_count"] });
}

async function refusedToken(client, label) {
  const res = await fetch(MCP, { method: "POST", headers: client.headers(), body: JSON.stringify({
      jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "lucy_query", arguments: { connectionId: "sqlite-demo", measures: ["orders.row_count"] } }
    }) });
  const text = await res.text();
  const result = res.status === 200 ? decodeMcpBody(text) : undefined;
  const denied = [401, 403].includes(res.status) || (result?.result?.isError && !result?.result?.structuredContent?.rows?.length);
  report.checks.push({ label, status: res.status, denied });
  assert(denied, label + " expected disabled credential");
}

async function lifecycle() {
  stage = "DU-08 inactive account and same-id recreation";
  const full = await mcp("full_du"), east = await mcp("east_du");
  await ask(east, truth[1], "unrelated before disable");
  const id = "former" + RUN, route = "admin/admins/" + id;
  const add = () => api("admin/admins", { adminId: id, password, displayName: "待交接人员", role: "operator" });
  await add();
  const p = await account(), uid = subject(p, id), session = await login(id);
  await change(p, [...p.duty_grants, sys(p, id)]);
  await call(session, statusRoute);
  await call(ownerCookie, route, 200, { enabled: false }, "PATCH");
  await call(session, statusRoute, 401);
  await call(ownerCookie, route, 200, undefined, "DELETE");
  await add();
  assert.notEqual((await current(id)).account_uid, uid);
  await call(await login(id), statusRoute, 403);
  await call(ownerCookie, route, 200, undefined, "DELETE");
  await ask(full, truth[0], "account action not revocation");
  stage = "DU-08 agent and token separation";
  const isolated = "agent" + RUN;
  await createAgent(isolated, ["sqlite_east"]);
  const initial = await mcp(isolated);
  await ask(initial, truth[1], "agent before disable");
  await call(ownerCookie, "admin/agents/" + isolated, 200, { dryRun: false, patch: { enabled: false } }, "PATCH");
  await refusedToken(initial, "agent disabled");
  await ask(east, truth[1], "unrelated after disable");
  const revoke = await mcp("full_du");
  await ask(revoke, truth[0], "before token revoke");
  const token = tokenLabels.pop();
  await call(ownerCookie, "admin/agents/" + token.agentId + "/tokens/" + token.label, 200, undefined, "DELETE");
  await refusedToken(revoke, "token revoked");
  await ask(full, truth[0], "other token active");
  stage = "DU-08 corrupt policy";
  const ops = await login(opsId);
  const raw = String.raw `const fs=require("node:fs"),path="/data/lucy/webui/config/admins.yaml",backup=path+".du_test";
  const yaml=require("/app/webui/node_modules/yaml");
  if(process.argv[1]==="damage"){
   const data=yaml.parse(fs.readFileSync(path,"utf8"));
   if(data.duty_policy.mode!=="enforced")throw Error("unexpected legacy");
   data.duty_policy.digest="invalid";
   fs.copyFileSync(path,backup,fs.constants.COPYFILE_EXCL);
   fs.writeFileSync(path,yaml.stringify(data));
  }else fs.renameSync(backup,path);`;
  const run = mode => execFileSync("docker", ["exec", CONTAINER, "node", "-e", raw, mode]);
  run("damage");
  try {
    await call(ops, statusRoute, 503);
    await call(ownerCookie, root, 503);
    await call(ownerCookie, "admin/admins");
  }
  finally {
    run("repair");
  }
  await call(ops, statusRoute);
  await ask(full, truth[0], "unrelated after repair");
}

async function runtimeBrowser() {
  const ops = await login(opsId);
  const customer = await mcp("east_du");
  await ask(customer, truth[1], "before reload");
  stage = "DU-07 canary foreground";
  const page = await open(ops, "/admin/mcp-playground", "运行摘要");
  await page.getByText("执行层尚未核实", { exact: false }).first().waitFor();
  await page.locator("select").filter({ has: page.locator("option", { hasText: "sqlite-demo" }) }).first().selectOption("sqlite-demo");
  assert.equal(await page.getByRole("button", { name: "重载执行层" }).count(), 0);
  const start = performance.now();
  await page.getByText("主动检查连接", { exact: true }).click();
  await page.getByText("主动检查结果", { exact: false }).waitFor();
  report.canary = await page.getByText("主动检查结果", { exact: false }).innerText();
  await observed(page, "canary", start);
  stage = "DU-07 owner reload";
  const owner = await open(ownerCookie, "/admin/mcp-playground", "运行摘要");
  await owner.locator("select").filter({ has: owner.locator("option", { hasText: "sqlite-demo" }) }).first().selectOption("sqlite-demo");
  await owner.getByText("重载执行层", { exact: true }).click();
  const confirm = owner.getByRole("button", { name: "确认重载", exact: true });
  await confirm.waitFor();
  const t = performance.now();
  await confirm.click();
  await owner.getByText("已重载，请由原问数人验证。", { exact: true }).waitFor({ timeout: 45000 });
  await observed(owner, "reload", t);
  await ask(customer, truth[1], "after reload");
}

async function restart() {
  execFileSync("docker", ["compose", "-p", project, "-f", "deploy/compose/docker-compose.sqlite-demo.yml", "-f", "scripts/uat/req0251/limits.yml", "restart", "lucy"], { env: { ...process.env, LUCY_SQLITE_DEMO_IMAGE: "project-lucy:ops-s5-du2", LUCY_SQLITE_DEMO_SECRET_DIR: process.cwd() + "/" + dir }, stdio: "pipe" });
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(WEBUI + "/api/readyz");
      if (r.ok)
        return;
    }
    catch { }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw Error("restart readiness timeout");
}

async function pending(decision) {
  const p = await account(), ops = await login(opsId), gov = await login(govId);
  stage = "DU-10 " + decision + " prepare";
  const reduced = p.duty_grants.filter(g => !(g.subject_account_uid === subject(p, opsId) && g.capabilities[0].action === "canary"));
  let a = p.activation;
  if (a?.phase !== "pending_runtime") {
    assert(reduced.length < p.duty_grants.length, "canary must be present before withdrawal");
    const payload = await prepared(p, reduced);
    try {
      fault("duty_policy");
      await call(ownerCookie, root + "/commit", 503, payload);
      assert.equal((await account()).digest, p.digest);
      fault("duty_active");
      const pending = await api(root + "/commit", payload);
      assert.equal(pending.phase, "pending_runtime");
      a = pending;
    }
    finally {
      fault("none");
    }
  }
  const { operation_id, target_generation, digest } = a;
  await call(ops, probeRoute, 403, probe);
  await call(ops, statusRoute);
  await call(gov, "metrics");
  await call(ownerCookie, root + "/resume", 409, { operation_id, target_generation, digest: "stale" });
  stage = "DU-10 restart " + decision;
  await restart();
  const after = await account();
  assert.equal(after.activation.operation_id, operation_id);
  assert.equal(after.activation.phase, "pending_runtime");
  await call(ops, probeRoute, 403, probe);
  await call(gov, "metrics");
  stage = "DU-10 UI " + decision;
  const page = await open(ownerCookie, "/admin/accounts", "已保存，等待生效。操作号");
  const panel = page.getByRole("region", { name: "职责与委托" });
  assert((await panel.innerText()).includes(operation_id));
  let start = performance.now();
  if (decision === "abort") {
    await panel.getByText("中止本次变更").click();
    const confirm = page.getByRole("button", { name: "确认中止", exact: true });
    await confirm.waitFor();
    start = performance.now();
    await confirm.click();
    await panel.getByText("已中止，请核对当前范围。").waitFor();
  }
  else {
    await panel.getByText("复核并继续").click();
    await panel.getByText("已生效，请核对实际权限。").waitFor();
  }
  await observed(page, decision, start);
  const final = await account();
  assert.equal(final.activation.phase, decision === "abort" ? "aborted" : "active");
  assert.equal(final.activation.operation_id, operation_id);
  await call(ownerCookie, root + "/resume", 409, { operation_id, target_generation, digest });
  await call(ops, probeRoute, decision === "abort" ? 200 : 403, probe);
  await call(gov, "metrics");
  (report.restarts ??= []).push({ decision, operation_id, target_generation, phase: final.activation.phase, generation: final.generation });
}
const subject = (p, id) => p.accounts.find(a => a.id === id).account_uid;
const sys = (p, id, action = "status") => ({
  grant_id: randomUUID(), revision: 1, subject_account_uid: subject(p, id),
  capabilities: [{ capability_id: "system.runtime", action, view: action === "status" ? "summary" : "change" }],
  scope: action === "status" ? { instance_read: true } : { object_keys: ["mcp-runtime"], connection_ids: ["sqlite-demo"] }
});
const usage = (p, id) => ({ ...sys(p, id), capabilities: [{ capability_id: "webui.admin.ui-usage.overview", action: "get", view: "full" }] });
const change = async (p, grants) => {
  const payload = await prepared(p, grants);
  const result = await api(root + "/commit", payload);
  report.transitions ??= [];
  report.transitions.push({ operation: result.operation_id, phase: result.phase, generation: result.generation });
  return result;
};

async function verifyRoles() {
  const ops = await login(opsId), gov = await login(govId), dual = await login(dualId);
  const p = await account();
  assert.equal(p.mode, "enforced");
  const full = await mcp("full_du"), east = await mcp("east_du");
  stage = "DU-01 Ops and data governance";
  const status = await call(ops, statusRoute);
  assert(status.summaryOnly && status.config.connectionIds.length === 0 && !status.config.projectRoot);
  assert.equal(status.scopedActions.canary.length, 0);
  await call(gov, statusRoute, 403);
  await call(ops, "metrics", 403);
  const before = (await call(gov, "metrics")).counts.total;
  await call(ops, "metrics", 403, { ...draft, name: "forbidden" }, "POST", { "idempotency-key": randomUUID() });
  await call(gov, "admin/admins", 403, { adminId: "denied", role: "operator" });
  await call(ops, "admin/admins", 403);
  await call(gov, "metrics/finance.revenue", 404);
  assert.equal((await call(gov, "metrics")).counts.total, before);
  assert.equal((await account()).digest, p.digest);
  const result = await call(gov, "metrics", 200, { ...draft, name: "fresh_" + RUN }, "POST", { "idempotency-key": randomUUID() });
  assert.equal(result.receipt.status, "completed");
  stage = "DU-03 combined and independent";
  await call(dual, statusRoute);
  await call(dual, "metrics");
  await call(dual, "metrics/sales.revenue", 404);
  await ask(full, truth[0], "independent full");
  await ask(east, truth[1], "independent east");
  stage = "DU-05 malformed grants";
  for (const fragment of [{ scope: {} }, { scope: { object_keys: ["../sales/"] } }, { scope: { object_keys: ["*"] } },
    { capabilities: [{ capability_id: "webui.unknown", action: "get", view: "full" }] }, { package: "governance" }, { subject_account_uid: "" }]) {
    const g = { ...p.duty_grants[0], ...fragment };
    await call(ownerCookie, root + "/preview", 400, { mode: "enforced", expected_generation: p.generation, duty_grants: [g] });
  }
  stage = "DU-07 summary and deny controls";
  const diag = await call(ops, "admin/diagnostics/runtime-summary");
  assert(!/SELECT |raw_question|password|token_hash|api_key|sales.revenue|sqlite-demo/i.test(JSON.stringify(diag)));
  await call(ops, probeRoute, 403, probe);
  await call(ownerCookie, reloadRoute, 403, { connectionId: "sqlite-demo" });
  await call(ops, "admin/ui-usage/overview", 403);
  stage = "DU-06 concurrent grants";
  const next = [...p.duty_grants, sys(p, opsId, "canary"), sys(p, adminId), sys(p, adminId, "reload"), usage(p, opsId)];
  const old = await prepared(p, next);
  const added = await change(p, next);
  assert.equal(added.phase, "active");
  assert.equal(await call(ownerCookie, root + "/commit", 409, old), "DUTY_PLAN_STALE");
  await call(ops, probeRoute, 403, { ...probe, connectionId: "other" });
  await call(ops, probeRoute, 403, { ...probe, agentId: "full_du" });
  await call(ops, reloadRoute, 403, { connectionId: "sqlite-demo" });
  await call(ops, "admin/ui-usage/overview");
  await call(gov, "admin/ui-usage/overview", 403);
  await ask(east, truth[1], "same session after expansion");
}
const statusRoute = "admin/mcp-runtime/status", probeRoute = "admin/mcp-runtime/canary", reloadRoute = "admin/mcp-runtime/reload";
const opsId = "ops_du", govId = "gov_du", dualId = "dual_du";
const probe = { connectionId: "sqlite-demo", mode: "connection" };

function sql(sqlText) {
  return execFileSync("docker", ["exec", CONTAINER, "node", "-e",
    'const db=new (require("/app/webui/node_modules/better-sqlite3"))("/data/lucy/.ktx-ui/audit.sqlite",{fileMustExist:true});db.exec(process.argv[1])',
    sqlText], { encoding: "utf8" });
}

function fault(event) {
  assert(["duty_active", "duty_policy", "none"].includes(event));
  sql("DROP TRIGGER IF EXISTS du_ack_gate;" + (event === "none" ? "" : "CREATE TRIGGER du_ack_gate BEFORE INSERT ON config_change_log WHEN NEW.change_type='" + event + "' BEGIN SELECT RAISE(ABORT,'isolated DU interrupt'); END"));
}

async function open(cookie, path, ready, injectLoading = false) {
  browser ??= await chromium.launch({ channel: "chrome", headless: false, args: ["--start-maximized"] });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addCookies(cookie.split("; ").map(c => ({ name: c.split("=")[0], value: c.slice(c.indexOf("=") + 1), url: WEBUI })));
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.bringToFront();
  if (injectLoading)
    await page.route("**/api/" + root, async (route) => {
      await new Promise(resolve => setTimeout(resolve, 1200));
      await route.continue();
    }, { times: 1 });
  const start = performance.now();
  await page.goto(WEBUI + path, { waitUntil: "domcontentloaded" });
  if (injectLoading) {
    await page.getByText("正在加载职责范围", { exact: false }).waitFor();
    assert(await page.getByTestId("admin-account-create-open").isVisible());
    report.loadingIndependent = true;
  }
  await page.getByText(ready, { exact: false }).first().waitFor();
  await observed(page, path, start, injectLoading ? 1200 : 0);
  return page;
}

async function observed(page, label, start, injected = 0) {
  const elapsed = Math.round(performance.now() - start);
  const details = await page.evaluate(() => ({ visible: document.visibilityState === "visible", focus: document.hasFocus(),
    viewport: [innerWidth, innerHeight], api: performance.getEntriesByType("resource").filter(e => e.name.includes("/api/"))
      .map(e => [new URL(e.name).pathname, Math.round(e.duration)]) }));
  (report.foreground ??= []).push({ label, elapsed, injected, ...details });
  assert(details.visible && details.focus, label + " foreground");
  await page.evaluate(() => performance.clearResourceTimings());
}
const prepared = async (p, grants) => {
  const body = { mode: "enforced", expected_generation: p.generation, duty_grants: grants,
    stopped_account_uids: p.accounts.filter(a => a.enabled && !grants.some(g => a.account_uid === g.subject_account_uid)).map(a => a.account_uid),
    ...reviewTasks(p, grants) };
  const { plan_id, confirm_digest } = await api(root + "/preview", body);
  return { ...body, plan_id, confirm_digest, idempotency_key: randomUUID() };
};

async function activateLegacy() {
  const p = await account();
  assert.equal(p.mode, "legacy");
  const ops = await login(opsId), gov = await login(govId);
  const full = await mcp("full_du"), east = await mcp("east_du"), none = await mcp("none_du");
  stage = "DU-04 legacy";
  await ask(full, truth[0], "before-full");
  await ask(east, truth[1], "before-east");
  await ask(none, null, "before-none");
  await call(gov, "metrics");
  await call(ops, statusRoute);
  stage = "DU-09 E1,E2,E3";
  const page = await open(ownerCookie, "/admin/accounts", "当前版本", true);
  const panel = page.getByRole("region", { name: "职责与委托" });
  await panel.getByText("尚无明确职责", { exact: false }).waitFor();
  const accountSelect = panel.locator("select").nth(0), task = panel.locator("select").nth(1);
  for (const [id, choice] of [[opsId, 0], [opsId, 1], [govId, 4], [govId, 5], [govId, 6], [govId, 7], [govId, 8], [dualId, 0], [dualId, 4]]) {
    await accountSelect.selectOption({ label: id });
    await task.selectOption(String(choice));
    if (choice >= 4)
      await panel.getByPlaceholder("sales/ 或 sales/revenue").fill("sales/");
    await panel.getByText("加入职责草稿").click();
  }
  stage = "DU-09 E5";
  await panel.getByLabel("筛选账户").fill("not-assigned");
  await panel.getByText("清空筛选").click();
  assert.equal(await panel.getByLabel("筛选账户").inputValue(), "");
  const preview = panel.getByText("预检职责变更"), checks = await panel.getByRole("checkbox").all();
  assert(checks.length > 10);
  report.taskCount = checks.length - 1;
  for (const c of checks.slice(0, -1))
    await c.check();
  assert(await preview.isDisabled(), "missing task");
  await checks.at(-1).check();
  assert(await preview.isEnabled());
  stage = "DU-09 E4 draft retry";
  await page.route("**/api/" + root + "/preview", r => r.fulfill({ status: 503, json: { ok: false, error: { code: "DU_TEST", message: "隔离测试预演中断" } } }), { times: 1 });
  await preview.click();
  await panel.getByText("草稿已保留", { exact: false }).waitFor();
  assert(await preview.isEnabled());
  stage = "DU-04 DU-09 E8,E9";
  const request = page.waitForRequest(r => r.url().endsWith(root + "/preview"));
  const start = performance.now();
  await preview.click();
  const proposal = (await request).postDataJSON();
  const confirm = page.getByRole("button", { name: "确认提交", exact: true });
  await confirm.waitFor();
  await observed(page, "preview", start);
  const details = await page.getByRole("dialog").innerText();
  for (const t of [opsId, govId, dualId, "sales/", "停止", "接手"])
    assert(details.includes(t), t + " impact");
  const decision = performance.now();
  const missing = await call(ownerCookie, root + "/preview", 409, { ...proposal, task_checks: proposal.task_checks.slice(1) });
  assert.equal(missing, "DUTY_TASK_UNCOVERED");
  const partial = await prepared(await account(), proposal.duty_grants);
  partial.stopped_account_uids = [];
  const previewMissing = await api(root + "/preview", { ...proposal, stopped_account_uids: [] });
  assert(previewMissing.uncovered_account_uids.length === 1);
  assert.equal(await call(ownerCookie, root + "/commit", 409, { ...partial, plan_id: previewMissing.plan_id, confirm_digest: previewMissing.confirm_digest }), "DUTY_UNCOVERED");
  assert.equal((await account()).mode, "legacy");
  report.decisionWaitMs = Math.round(performance.now() - decision);
  stage = "DU-04 DU-09 E6 activate";
  const commit = page.waitForRequest(r => r.url().endsWith(root + "/commit"));
  const activation = performance.now();
  await confirm.click();
  const post = (await commit).postDataJSON();
  await panel.getByText("已生效 · 操作号", { exact: false }).waitFor();
  await observed(page, "activation", activation);
  const replay = await api(root + "/commit", post);
  assert.equal(replay.replayed, true);
  report.activation = { id: replay.operation_id, phase: replay.phase, generation: replay.generation };
  await ask(full, truth[0], "after-full");
  await ask(east, truth[1], "after-east");
  await ask(none, null, "after-none");
  assert.equal((await account()).mode, "enforced");
  await call(ops, statusRoute);
  await call(gov, "metrics");
}

try {
  await setup();
  if (stageName === "prepare") {
    const full = await mcp("full_du"), east = await mcp("east_du"), none = await mcp("none_du");
    stage = "MCP controls";
    await ask(full, truth[0], "full");
    await ask(east, truth[1], "east");
    await ask(none, null, "none");
  }
  if (stageName === "publish") {
    const { publish } = await import("./publish.mjs");
    await publish({ run: RUN, open: (path, ready) => open(ownerCookie, path, ready), api, observed, createAgent, mcp,
      ask, truth, report, step: value => { stage = value; }, get: async path => {
        const r = await fetch(WEBUI + path, {headers:{cookie:ownerCookie},redirect:"error"});
        assert.equal(r.status,200);
        return Buffer.from(await r.arrayBuffer());
      } });
  }
  if (stageName === "owner") {
    const { ownerDelegation } = await import("./owner.mjs");
    await ownerDelegation({ run: RUN, open: (path = "/admin/accounts", ready = "当前版本") => open(ownerCookie, path, ready),
      observed, account, ensureRole, createAgent, mcp, ask, truth, report, step: value => { stage = value; } });
  }
  if (stageName === "browser")
    await activateLegacy();
  if (stageName === "verify")
    await verifyRoles();
  if (stageName === "runtime")
    await runtimeBrowser();
  if (["abort", "resume"].includes(stageName))
    await pending(stageName);
  if (stageName === "lifecycle")
    await lifecycle();
  if (stageName === "fresh")
    await firstOwner();
  if (stageName === "dual")
    await dualRole();
  if (stageName === "usage")
    await usageCheck();
  if (stageName === "surface")
    await surfaceCheck();
  report.outcome = "passed";
}
catch (error) {
  report.outcome = "failed";
  report.stage = stage;
  report.failure = error.message.split("\n")[0].slice(0, 160);
  process.exitCode = 1;
}
finally {
  const cleanup = await Promise.allSettled([browser?.close(), ...clients.map(c => c.close())]);
  for (const { agentId, label } of tokenLabels) {
    const revoked = await http("DELETE", "/api/admin/agents/" + agentId + "/tokens/" + label, { cookie: ownerCookie }).catch(() => null);
    if (revoked?.status !== 200)
      cleanup.push({ status: "rejected" });
  }
  if (stageName === "publish" && report.outcome === "passed") {
    for (const id of [...report.fixtures.agents.map(name => "agents/"+name),...report.fixtures.roles.map(name => "roles/"+name)]) {
      const removed = await http("DELETE","/api/admin/"+id,{cookie:ownerCookie,body:{dryRun:false}}).catch(()=>null);
      if(removed?.status !== 200) cleanup.push({status:"rejected"});
    }
  }
  if (cleanup.some(r => r.status === "rejected")) {
    report.outcome = "failed";
    report.cleanup = "failed";
    process.exitCode = 1;
  }
  report.end = new Date().toISOString();
  writeFileSync("inbox/du-" + stageName + "-" + Date.now() + ".json", JSON.stringify(report, null, 2));
  console.log(report.outcome, report.stage, report.failure, report.checks.slice(-3));
}
