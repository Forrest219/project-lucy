import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from "../../../webui/node_modules/playwright/index.mjs";
const { CAA_BATCH: batch, CAA_IMAGE, CAA_IMAGE_ID, CAA_REVISION, LUCY_SQLITE_DEMO_SECRET_DIR: dir } = process.env;
assert(/^\d{10,20}$/.test(batch));
const project = "lucy-s5-caa-" + batch, WEBUI = "http://127.0.0.1:55541", MCP = "http://127.0.0.1:57941/mcp", CONTAINER = project + "-lucy-1";
const inspect = (pattern) => execFileSync("docker", ["inspect", "--format", pattern, CONTAINER], { encoding: "utf8" }).trim();
assert.equal(inspect('{{index .Config.Labels "com.docker.compose.project"}}'), project);
assert.equal(inspect('{{.Config.Image}}'), CAA_IMAGE);
for (const [inside, outside] of [["5174", "55541"], ["7879", "57941"]]) {
  assert.equal(execFileSync("docker", ["port", CONTAINER, inside + "/tcp"], { encoding: "utf8" }).trim(), "127.0.0.1:" + outside);
}
assert.equal(inspect("{{.Image}}"), CAA_IMAGE_ID);
assert.equal(execFileSync("docker", ["exec", CONTAINER, "cat", "/app/BUILD_REVISION"], {encoding:"utf8"}).trim(), CAA_REVISION);
const password = randomBytes(26).toString("hex")+"Aa2!", adminId = "caa_owner", RUN = Date.now().toString().slice(-7);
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
          clientInfo: { name: "req0177-duty-uat", version: "1.0" }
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
        name: `REQ-0177 ${agentId}`,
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
      device_name: "req0177-uat"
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
  // Third business table keeps the two disjoint capability tuples below the wide-package threshold.
  execFileSync("docker", ["exec", CONTAINER, "node", "-e",
    'const db = new (require("/app/webui/node_modules/better-sqlite3"))("/data/lucy/data/sqlite-demo-fixture.sqlite", {fileMustExist:true}); db.exec("CREATE TABLE archive(id INTEGER PRIMARY KEY)")']);
  const tables = ["orders", "people", "archive"];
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
async function setup() {
  stage = "bootstrap";
  {
    const res = await http("POST", "/api/auth/bootstrap", { body: { adminId, password, displayName: "验收所有者" }, headers: { "x-lucy-bootstrap-token": readFileSync(dir + "/webui-bootstrap-token", "utf8").trim() } });
    expectApiOk(res, "bootstrap");
    ownerCookie = cookieOf(res.headers);
  }

  if (!ownerCookie)
    ownerCookie = await login(adminId);
  stage = "prepare sqlite";
  await prepareSQLite();
}
report.start = new Date().toISOString();
report.image = inspect("{{.Image}}");
report.limits = [inspect("{{.HostConfig.NanoCpus}}"), inspect("{{.HostConfig.Memory}}")];
let browser;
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

async function restart() {
  execFileSync("docker", ["compose", "-p", project, "-f", "deploy/compose/docker-compose.sqlite-demo.yml", "-f", "scripts/uat/req0251/limits.yml", "restart", "lucy"], { env: { ...process.env, LUCY_SQLITE_DEMO_IMAGE: CAA_IMAGE, LUCY_SQLITE_DEMO_SECRET_DIR: dir }, stdio: "pipe" });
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

async function open(cookie, path, ready) {
  browser ??= await chromium.launch({ channel: "chrome", headless: false, args: ["--start-maximized"] });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.addCookies(cookie.split("; ").map(c => ({ name: c.split("=")[0], value: c.slice(c.indexOf("=") + 1), url: WEBUI })));
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.bringToFront();
  const start = performance.now();
  await page.goto(WEBUI + path, { waitUntil: "domcontentloaded" });
  await page.getByText(ready, { exact: false }).first().waitFor();
  await observed(page, path, start);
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

const roleTool = "gov_role_apply", rowTool = "gov_row_policy_apply", readTool = "gov_role_read", readRow = "gov_row_policy_read";
const connection = "sqlite-demo", links = "admin/admins/mcp-delegations";
const writerId = "caa_writer", observerId = "caa_view", customerId = "caa_reader", partnerId = "caa_partner";
const roleId = "caa_sales", second = "caa_people", helper = "caa_maintain";
const ordinary = (names, tools) => ({ permission_model_version: 2, allow: { connections: [connection], tools,
    tableSelectors: [{connection, schema:"main", names, row_access:"all"}] } });
const metadata = ordinary(["people"],["data_schema_get"]), desired = ordinary(["orders"],["data_query_run"]);
const grant = (tool, actions) => ({tools:[tool],asset_kinds:["governance"],actions});
const update = { target_id: roleId, action:"update", role:desired };
const bind = { target_id:roleId, action:"bind", source:"main.orders", connection_id:connection, template:"east" };
const tuple = (capability_id, action = "read") => ({capability_id, action, view:action === "read" ? "metadata" : "change"});
const writes = [tuple(roleTool,"update"), tuple(rowTool,"bind"), tuple(rowTool,"unbind")];
const ceiling = {object_keys:[roleId],role_ids:[roleId, second],agent_ids:[customerId,partnerId],
  connection_ids:[connection], allowed_row_policy_templates:["east"],
  allowed_sources:[["orders","data_query_run"],["people","data_schema_get"]].map(([table,capability])=>
    ({connection_id:connection,source:"main."+table,capability}))};
const scopeKey = (delegate_agent_id, capabilities, scope=ceiling) => ({delegate_agent_id,capabilities,scope,
  relationship:"unbound",expires_at:new Date(Date.now()+3600000).toISOString()});
const record = (label, data={}) => { report.checks.push({label,...data});console.log(label); };
const actual = async (client, name, args, label, expected=true) => {
  stage = label;
  const start=performance.now(), out=await client.call(name,args);
  const safeCode=out.data?.code??out.data?.reason??"ok";
  record(label,{succeeded:!out.isError,code:safeCode,ms:Math.round(performance.now()-start)});
  assert.equal(!out.isError,expected,label+" "+safeCode);
  return out.data;
};
const plan = async (client, tool, args, label) => {
  const pre = await actual(client,tool,args,label);
  assert.equal(pre.mode,"preview");
  if (args.target_id===roleId) assert.deepEqual(pre.per_target[0].after.affected_agent_ids,[partnerId,customerId].sort());
  assert(pre.plan_id && pre.confirm_digest);
  report.checks.at(-1).plan=sha256(pre.plan_id).slice(0,12);
  report.checks.at(-1).after=pre.per_target[0].after;
  return {...args,plan_id:pre.plan_id,confirm_digest:pre.confirm_digest,dry_run:false,idempotency_key:randomUUID()};
};
async function mutate(action, params, fail=false) {
  const path=links+"/"+action, request={...params, expected_policy_generation:(await api(links)).generation};
  if (fail) {
    const res=await http("POST","/api/"+path+"/preview",{cookie:ownerCookie,body:request});
    assert([400,409].includes(res.status));
    record("denied "+action,{code:res.json?.error?.code});return;
  }
  const {plan_id,confirm_digest}=await api(path+"/preview",request);
  const body={...request,plan_id,confirm_digest,idempotency_key:randomUUID()};
  const done=await api(path+"/commit",body);
  assert.equal(done.phase,"active");
  const replay=await api(path+"/commit",body);
  assert(replay.replayed && replay.digest===done.digest && replay.generation===done.generation);
  record("owner "+action,{generation:done.generation,replayed:replay.replayed,operation:sha256(done.operation_id).slice(0,12),stamp:sha256(done.digest).slice(0,12)});
  return done.delegation_id;
}
function nativeAudit() {
  return JSON.parse(execFileSync("docker",["exec",CONTAINER,"node","-e",
    'const db=new (require("/app/webui/node_modules/better-sqlite3"))("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true,fileMustExist:true});console.log(JSON.stringify(db.prepare("SELECT source,actor_type,change_type,write_status FROM config_change_log WHERE target_id IN (?,?) AND file_path LIKE ? ORDER BY id").all("caa_sales","caa_wide","%access.yaml")))']));
}
async function bootstrapRoles(){
  stage = "ordinary and control roles";
  await ensureRole(roleId,metadata);
  await ensureRole(second,metadata);
  await ensureRole(helper,{permission_model_version:2,allow:{ops:[grant(roleTool,["create","update"]),grant(rowTool,["bind","unbind"])]}});
  await ensureRole("caa_inspect",{permission_model_version:2,allow:{ops:[grant(readTool,["read"]),grant(readRow,["read"])]}});
  await ensureRole("caa_wide",ordinary(["orders","people","archive"],["data_query_run"]));
  await createAgent(customerId,[roleId,second]);
  await createAgent(partnerId,[roleId]);
  await createAgent(writerId,[helper,"sqlite_east"]);
  await createAgent(observerId,["caa_inspect"]);
  const template={name:"east",predicates:[{field:"region",op:"eq",value:"East"}]};
  const {version,candidateDigest}=await api("admin/row-policy/templates",{...template,dryRun:true});
  assert((await api("admin/row-policy/templates",{...template,dryRun:false,version,candidateDigest})).runtimeAck);
}
async function credentials() {
  stage="19 explicit Explorer and separated operator";
  const listing=(await api("admin/roles")).roles;
  const explorer=listing.find(r=>["system_catalog_explorer","lucy_admin"].includes(r.id)&&r.source==="yaml")?.id;
  const explorerId=explorer??"lucy_admin";
  if(!explorer) await ensureRole(explorerId,{permission_model_version:2,allow:{connections:[connection],source_scope:"catalog_bound",
    tools:["data_query_run","data_schema_get","data_catalog_list"]}});
  const actor="caa_explorer";
  await createAgent(actor,[explorerId]);
  const viewer=await mcp(actor);
  await ask(viewer,truth[0],"19 explicit Explorer");
  await actual(viewer,roleTool,update,"19 no inherited write",false);
  await api("admin/admins",{adminId:"caa_operator",role:"operator",password,displayName:"仅站点运维"});
  const operator=await login("caa_operator");
  const elevation=await createRole("caa_refused",{permission_model_version:2,allow:{ops:[grant(roleTool,["update"])]}},{cookie:operator});
  assert.equal(elevation.status,403);
  record("17 operator cannot authorize",{status:elevation.status});
  stage="19 revocation and reissue";
  const id="caa_rekey", reader="sqlite_east", additional="caa_extend";
  await ensureRole(additional,{permission_model_version:2,allow:{ops:[grant(roleTool,["create"])]}});
  await createAgent(id,[reader]);
  const patch=async(roles,blocked=false)=>{
    const res=await http("PATCH","/api/admin/agents/"+id,{cookie:ownerCookie,body:{dryRun:false,patch:{roles}}});
    if(blocked){assert.equal(res.status,409);assert.equal(res.json.error.code,"FIRST_GRANT_TOKENS_NOT_REVOKED");}
    else expectApiOk(res,"owner rebind");
    record("19 owner role assignment",{roles,status:res.status});
  };
  const retire=async c=>{
    const t=tokenLabels.pop();assert.equal(t.agentId,id);
    await call(ownerCookie,"admin/agents/"+id+"/tokens/"+t.label,200,undefined,"DELETE");
    await refusedToken(c,"19 durable revocation");
  };
  const old=await mcp(id);
  await ask(old,truth[1],"19 old key before first write");
  await patch([reader,additional],true);
  await retire(old);
  await patch([reader,additional]);
  const first=await mcp(id);
  await ask(first,truth[1],"19 new key after first write");
  await patch([reader,additional,helper]);
  assert((await first.listTools()).includes(rowTool));
  await ask(first,truth[1],"19 existing writer expanded without key churn");
  await patch([reader]);
  await patch([reader,helper],true);
  await retire(first);
  await patch([reader,helper]);
  const replaced=await mcp(id);
  assert((await replaced.listTools()).includes(rowTool));
  await ask(replaced,truth[1],"19 re-granted fresh key");
}
async function checkBound(writer) {
  stage="16 new bound relationship";
  const person=(await account()).accounts.find(a=>a.id==="caa_operator");
  const duty={grant_id:"caa_duty",revision:1,subject_account_uid:person.account_uid,
    capabilities:writes,scope:ceiling};
  const revise=async duty_grants=>{
    const policy=await account();
    const request={mode:"legacy",expected_generation:policy.generation,duty_grants};
    const {plan_id,confirm_digest}=await api(root+"/preview",request);
    const response=await api(root+"/commit",{...request,plan_id,confirm_digest,idempotency_key:randomUUID()});
    assert.equal(response.phase,"active");
    record("16 bound duty revision",{generation:response.generation,count:duty_grants.length});
  };
  const limited={...scopeKey(writerId,writes),relationship:"bound",subject_account_uid:person.account_uid};
  await mutate("create",limited,true);
  await revise([duty]);
  const link=await mutate("create",limited);
  await mutate("create",scopeKey(writerId,writes),true);
  const candidate=await plan(writer,rowTool,bind,"16 valid linked basis");
  await revise([]);
  await actual(writer,rowTool,candidate,"16 withdrawn underlying duty",false);
  await mutate("revoke",{delegation_id:link,expected_revision:1});
}

function isolateFault(event) {
  assert(["duty_create","duty_active","none"].includes(event));
  const trigger="DROP TRIGGER IF EXISTS caa_duty_fault;"+
    (event==="none"?"":"CREATE TRIGGER caa_duty_fault BEFORE INSERT ON config_change_log WHEN NEW.change_type='"+event+"' BEGIN SELECT RAISE(ABORT,'CAA fault'); END");
  execFileSync("docker",["exec",CONTAINER,"node","-e",
    'const db=new (require("/app/webui/node_modules/better-sqlite3"))("/data/lucy/.ktx-ui/audit.sqlite",{fileMustExist:true});db.exec(process.argv[1])',trigger]);
}
async function resumeAppointment(params,writer) {
  stage="18 interrupted delegation";
  const before=await account(), path=links+"/create", request={...params,expected_policy_generation:before.generation};
  const {plan_id,confirm_digest}=await api(path+"/preview",request);
  const body={...request,plan_id,confirm_digest,idempotency_key:randomUUID()};
  let pending;
  try {
    isolateFault("duty_create");
    await call(ownerCookie,path+"/commit",503,body);
    assert.equal((await account()).digest,before.digest);
    isolateFault("duty_active");
    pending=await api(path+"/commit",body);
    assert.equal(pending.phase,"pending_runtime");
  } finally { isolateFault("none"); }
  await actual(writer,roleTool,update,"18 pending grant unavailable",false);
  const {operation_id,target_generation,digest}=pending;
  await restart();
  ownerCookie=await login(adminId);
  clients.forEach(c=>{c.sessionId=null;});
  const after=await account();
  assert.equal(after.activation.phase,"pending_runtime");
  assert.equal(after.digest,digest);
  await actual(writer,roleTool,update,"18 pending after restart",false);
  await ask(writer,truth[1],"18 unrelated business access during interrupted delegation");
  assert.equal((await api(root+"/resume",{operation_id,target_generation,digest})).phase,"active");
  const replay=await api(path+"/commit",body);
  assert(replay.replayed && replay.digest===digest && replay.generation===target_generation);
  record("18 resumed delegation",{generation:target_generation,stamp:sha256(digest).slice(0,12),operation:sha256(operation_id).slice(0,12)});
  return replay.delegation_id;
}
async function staleApprovals(writer){
  const staleRole=await plan(writer,roleTool,update,"18 preview before role revision");
  await call(ownerCookie,"admin/roles/"+roleId,200,{dryRun:false,patch:{description:"管理页另行核对"}},"PATCH");
  await actual(writer,roleTool,staleRole,"18 changed role rejected",false);
  const staleAgent=await plan(writer,roleTool,update,"18 preview before reference change");
  await call(ownerCookie,"admin/agents/"+partnerId,200,{dryRun:false,patch:{roles:[second]}},"PATCH");
  await actual(writer,roleTool,staleAgent,"18 changed reference rejected",false);
  await call(ownerCookie,"admin/agents/"+partnerId,200,{dryRun:false,patch:{roles:[roleId]}},"PATCH");
}
async function cleanup() {
  const cleaned=[];
  for(const id of report.fixtures.agents.toReversed()) {
    await call(ownerCookie,"admin/agents/"+id,200,{dryRun:false},"DELETE");
    cleaned.push(id);
  }
  for(const id of report.fixtures.roles.toReversed().filter(id=>id.startsWith("caa_"))) {
    await call(ownerCookie,"admin/roles/"+id,200,{dryRun:false},"DELETE");
    cleaned.push(id);
  }
  const route="admin/row-policy/templates/east";
  const {version,candidateDigest}=await call(ownerCookie,route,200,{dryRun:true},"DELETE");
  await call(ownerCookie,route,200,{dryRun:false,version,candidateDigest},"DELETE");
  await call(ownerCookie,"admin/admins/caa_operator",200,undefined,"DELETE");
  report.cleaned=[...cleaned,"east","caa_operator"];
}

async function exercise(){
  const customer=await mcp(customerId), partner=await mcp(partnerId), writer=await mcp(writerId), reader=await mcp(observerId);
  const marker=await account();
  assert.equal(marker.duty_grants.length,0);
  assert.deepEqual(marker.agents.filter(a=>a.roles.includes(roleId)).map(a=>a.id).sort(),ceiling.agent_ids.slice().sort());
  const people={connectionId:connection,sourceName:"people"};
  const peopleQuery={connectionId:connection,measures:["people.people_count"]};
  await actual(customer,"lucy_read_source",people,"R0 original metadata");
  await ask(customer,null,"R0 no orders yet");
  await ask(writer,truth[1],"19 original dual credential");
  assert((await writer.listTools()).includes(roleTool));
  assert(!(await customer.listTools()).includes(roleTool));
  assert(!(await reader.listTools()).includes(roleTool));
  await actual(writer,roleTool,update,"16 no delegation",false);
  await actual(customer,roleTool,update,"01 no tool grant",false);
  await mutate("create",scopeKey(customerId,writes),true);
  await mutate("create",scopeKey(writerId,writes,{...ceiling,agent_ids:[customerId]}),true);
  await mutate("create",scopeKey(writerId,writes,{...ceiling,allowed_sources:[]}),true);
  const appointment=scopeKey(writerId,writes);
  const halves=[];
  for (const source of ceiling.allowed_sources)
    halves.push(await mutate("create",scopeKey(writerId,[tuple(roleTool,"update")],{...ceiling,allowed_sources:[source]})));
  await actual(writer,roleTool,update,"16 two incomplete grants cannot combine",false);
  for (const delegation_id of halves) await mutate("revoke",{delegation_id,expected_revision:1});
  const expires=Date.now()+4000;
  const brief=await mutate("create",{...appointment,expires_at:new Date(expires).toISOString()});
  const underDeadline=await plan(writer,roleTool,update,"16 preview within duration");
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,expires-Date.now()+150)));
  await actual(writer,roleTool,underDeadline,"16 expired approval forbidden",false);
  await mutate("revoke",{delegation_id:brief,expected_revision:1});
  const first=await resumeAppointment(appointment,writer);
  const readLink=await mutate("create",scopeKey(observerId,[tuple(readTool),tuple(readRow)]));
  const impact=await actual(reader,readTool,{view:"impact",target_id:roleId},"15 separate reader");
  assert(!impact.plan_id && !impact.confirm_digest);
  assert.deepEqual(impact.items[0].agent_ids.sort(),ceiling.agent_ids.slice().sort());
  await actual(reader,roleTool,update,"15 reader cannot write",false);
  await actual(writer,readTool,{view:"list"},"15 writer cannot list",false);
  const originalDigest=sha256(JSON.stringify((await api("admin/roles/"+roleId)).role));
  const previous=nativeAudit();
  for(const [label,patch] of [
    ["03 manual wide",{role:ordinary(["orders","people","archive"],["data_query_run"])}],
    ["04 control grant",{role:{allow:{ops:[grant(roleTool,["create"])]}}}],
    ["05 unknown",{role:ordinary(["no_table"],["data_query_run"])}],
    ["06 unauthorized cross",{role:ordinary(["people"],["data_query_run"])}],
    ["16 self",{target_id:helper}],["17 admin claim",{delegated_from:"owner"}],
    ...["lucy_admin","system_catalog_explorer","lucy_ops_reader","system_usage_analyst","lucy_config","template_config_operator","lucy_ops_probe_reader","template_ops_observer"].map(target_id=>["17 reserved "+target_id,{target_id}]),
    ...["lucy-ops","platform-telemetry"].map(c=>["17 telemetry "+c,{role:{allow:{...desired.allow,connections:[c]}}}])
  ]) await actual(writer,roleTool,{...update,...patch},label,false);
  assert.deepEqual(nativeAudit(),previous);
  assert.equal(sha256(JSON.stringify((await api("admin/roles/"+roleId)).role)),originalDigest);
  record("09 unchanged denied target",{digest:originalDigest.slice(0,12)});
  await staleApprovals(writer);
  const stale=await plan(writer,roleTool,update,"18 preview before withdrawal");
  await mutate("revoke",{delegation_id:first,expected_revision:1});
  await actual(writer,roleTool,stale,"18 withdrawn old plan",false);
  await ask(writer,truth[1],"18 other data stays live");
  const live=await mutate("create",appointment);
  await actual(writer,roleTool,stale,"18 replaced delegation",false);
  const ready=await plan(writer,"lucy_ops_role_apply",update,"02 authorized preview");
  await restart();
  ownerCookie=await login(adminId);
  clients.forEach(c=>{c.sessionId=null;});
  const response=await actual(writer,roleTool,ready,"02 confirmed after restart");
  assert(response.runtimeAck && response.operation_state==="succeeded");
  assert((await actual(writer,roleTool,ready,"18 lost response replay")).replayed);
  await actual(reader,readTool,{view:"detail",target_id:roleId},"02 independent detail");
  await ask(customer,truth[0],"11 original token in scope");
  await ask(partner,truth[0],"08 second original token");
  await actual(customer,"lucy_read_source",people,"06 second tuple");
  await ask(customer,null,"06 cross still refused",peopleQuery);
  for (const [label,extra] of [["unlisted",{template:"west"}],["definition",{action:"create"}],["inline",{predicates:[]}],["params",{parameters:{region:"West"}}]])
    await actual(writer,rowTool,{...bind,...extra},"07 "+label,false);
  const scoped=await plan(writer,"lucy_ops_row_policy_apply",bind,"07 bind preview");
  assert((await actual(writer,rowTool,scoped,"07 bound")).runtimeAck);
  await ask(customer,truth[1],"07 scoped");
  await ask(partner,truth[1],"08 shared scope");
  const detail=await actual(reader,readRow,{target_id:roleId},"07 template lookup");
  assert.deepEqual(detail.items[0].templates,["east"]);
  await actual(writer,roleTool,update,"07 bypass unbind",false);
  const openRows=await plan(writer,rowTool,{...bind,action:"unbind"},"07 unbind preview");
  assert((await actual(writer,rowTool,openRows,"07 unbound")).runtimeAck);
  await ask(customer,truth[0],"07 restored");
  await ask(customer,null,"11 cross after restore",peopleQuery);
  await mutate("revoke",{delegation_id:live,expected_revision:1});
  await mutate("revoke",{delegation_id:readLink,expected_revision:1});
  await actual(reader,readTool,{view:"impact",target_id:roleId},"15 read delegation removed",false);
  assert((await api("admin/roles/"+roleId)).role);
  await checkBound(writer);
  await restart();
  for(const c of clients)c.sessionId=null;
  ownerCookie=await login(adminId);
  await actual(writer,roleTool,ready,"18 no revival after restart",false);
  await ask(customer,truth[0],"18 original consumer after restart");
  await ask(writer,truth[1],"18 original dual after restart");
  const audit=nativeAudit();
  record("09 native audit",{audit});
  assert.equal(audit.filter(x=>x.actor_type==="mcp_control_plane" && x.write_status==="committed").length,3);
}
async function roleBrowser() {
  stage="13 role terminology";
  const blank = await open(ownerCookie, "/admin/roles/new","用途说明");
  const copy=await blank.getByTestId("access-role-purpose-callout").innerText();
  assert(copy.includes("登录账户") && copy.includes("站点角色") && copy.includes("授权角色"));
  await blank.context().close();
  const id="caa_wide", route="/api/admin/roles/"+id;
  stage="10 role detail";
  const page=await open(ownerCookie,"/admin/roles/"+id+"?tab=overview","授权角色标识");
  const description=page.locator("#role-description-input"), expected="所有者复核全部已启用表";
  await description.fill(expected);
  const save=page.getByRole("button",{name:"保存权限配置",exact:true});
  const confirm=page.getByRole("button",{name:"确认保存",exact:true});
  let failed=false;
  const explicit=r=>r.method()==="PATCH" && new URL(r.url()).pathname===route &&
    (r.postDataJSON().baseObjectVersion || r.postDataJSON().version || r.postDataJSON().dryRun===false);
  await page.route("**"+route,async interception=>{
    const req=interception.request();
    if (!failed && explicit(req) && req.postDataJSON().dryRun) {
      failed=true;
      await interception.fulfill({status:409,json:{ok:false,error:{code:"ACCESS_WRITE_PREPARATION_TIMEOUT",message:"预演暂不可用，请重试"}}});
    } else await interception.continue();
  });
  stage="10 retained draft";
  let start=performance.now();
  await save.click();
  await page.getByText("预演暂不可用，请重试",{exact:false}).first().waitFor();
  assert(failed && await description.inputValue()===expected);
  await observed(page,"10 injected preparation timeout",start);
  stage="10 retry";
  start=performance.now();
  await save.click();
  await confirm.waitFor();
  await observed(page,"10 review",start);
  stage="17 owner confirmation";
  start=performance.now();
  const [written]=await Promise.all([page.waitForResponse(r=>explicit(r.request()) && !r.request().postDataJSON().dryRun),confirm.click()]);
  assert.equal(written.status(),200);
  await page.getByTestId("role-dirty-bar").waitFor({state:"hidden"});
  await observed(page,"17 confirmed wide role",start);
  start=performance.now();
  await page.reload();
  await description.waitFor();
  assert.equal(await description.inputValue(),expected);
  await observed(page,"10 re-read",start);
  const detail=await api("admin/roles/"+id);
  assert.equal(detail.role.description,expected);
  assert.deepEqual(detail.role.allow.tableSelectors.flatMap(s=>s.names).sort(),["archive","orders","people"]);
  const audit=nativeAudit().filter(x=>x.actor_type!=="mcp_control_plane" && x.write_status==="committed");
  assert(audit.some(x=>x.change_type==="role_patch"));
  record("09 owner audit",{audit});
  await browser.close();
  browser=undefined;
}

try {
  await setup();
  await bootstrapRoles();
  await roleBrowser();
  await credentials();
  await exercise();
  report.result="PASS";
} catch(e) {
  process.exitCode=1;
  report.result="FAIL"; report.stage=stage;
  console.error(stage,String(e.message).split("\n")[0].slice(0,180));
} finally {
  await browser?.close();
  for (const c of clients) await c.close().catch(()=>{});
  for (const {agentId,label} of tokenLabels) {
    const res=await http("DELETE","/api/admin/agents/"+agentId+"/tokens/"+label,{cookie:ownerCookie});
    if(res.status!==200){report.cleanupFailed=true;process.exitCode=1;}
  }
  if(report.result==="PASS"){
    try { await cleanup(); assert(!report.cleanupFailed); }
    catch(e){report.cleanupFailed=true;report.result="FAIL";process.exitCode=1;console.error("cleanup",e.message.split("\n")[0].slice(0,160));}
  }
  report.project=project;
  report.revision=CAA_REVISION;
  report.finished=new Date().toISOString();
  writeFileSync("inbox/"+project+".json",JSON.stringify(report,null,2)+"\n",{mode:0o600});
  console.log(project,report.result);
}
