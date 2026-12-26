// Disposable synthetic fixture only. Never persist credentials, query text, raw archives or row values.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { setTimeout as sleep } from "node:timers/promises";

const image = "sha256:2a573a40601396dd66b37f588f1f2d7ae58fb8c44c0d739ce64ca1163932cf3d";
const [id, project, volume, ports] = execFileSync("docker", ["inspect", "--format",
  '{{.Image}}|{{index .Config.Labels "com.docker.compose.project"}}|{{range .Mounts}}{{if eq .Destination "/data/lucy"}}{{.Name}}{{end}}{{end}}|{{json .NetworkSettings.Ports}}',
  "rslean1227-lucy-1"], { encoding: "utf8" }).trim().split("|");
assert.equal(id, image);
assert.equal(project, "rslean1227");
assert.equal(volume, "rslean1227_formal_fault");
for (const [port, target] of [["5174/tcp", "19431"], ["7879/tcp", "19432"]]) {
  assert.deepEqual(JSON.parse(ports)[port], [{ HostIp: "127.0.0.1", HostPort: target }]);
}
const root = "http://127.0.0.1:19431";
async function api(path, cookie, body, bearer) {
  const res = await fetch(root + "/api/" + path, { method: body ? "POST" : "GET",
    headers: { ...(cookie ? { cookie } : {}), ...(bearer ? { authorization: "Bearer " + bearer } : {}), "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(65000), redirect: "error" });
  const buf = Buffer.from(await res.arrayBuffer());
  const json = res.headers.get("content-type")?.includes("json") ? JSON.parse(buf) : {};
  return { buf, status: res.status, data: json.data, code: json.error?.code,
    cookie: res.headers.getSetCookie().map(x => x.split(";")[0]).join("; ") };
}
const owner = await api("auth/login", null, { adminId: "owner", password: process.env.LUCY_DEMO_ADMIN_PASSWORD });
assert.equal(owner.status, 200);
const issued = await api("admin/agents/demo_agent/tokens", owner.cookie,
  { label: "rslean-" + Date.now(), expires_in: "30d", device_name: "lean-probe" });
assert.equal(issued.status, 200);
const token = issued.data.token ?? issued.data.secret;
assert.ok(token);
const results = [];
const record = data => { results.push(data); console.log(JSON.stringify({at:new Date().toISOString(), ...data})); };
async function mcp(phase, get = false) {
  const started = performance.now();
  const res = await fetch("http://127.0.0.1:19432/mcp", {
    method: get ? "GET" : "POST", headers: { "content-type":"application/json", accept:"application/json, text/event-stream",
      authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(35000),
    ...(!get ? { body: JSON.stringify({ jsonrpc:"2.0", id:Math.floor(started), method:"tools/call",
      params:{ name:"lucy_query", arguments:{ connectionId:"sqlite-demo", measures:["orders.row_count"] } } }) } : {})
  });
  if (get && res.status === 200) {
    await res.body.cancel();
    record({phase, method: "GET", status: res.status, ms: Math.round(performance.now()-started)});
    return;
  }
  const body = await res.json().catch(() => ({}));
  const r = body.result;
  const rows = r?.structuredContent?.rows ?? r?.data?.rows;
  const truth = res.status === 200 && !body.error && r?.isError !== true && Array.isArray(rows) && rows.length === 1
    && Object.values(rows[0]).length === 1 && Number(Object.values(rows[0])[0]) === 6;
  record({phase, method:get?"GET":"POST", status:res.status, ms:Math.round(performance.now()-started),
    code:body.error?.code ?? r?.data?.reason, ...(!get ? {truth} : {})});
}
const password = randomBytes(20).toString("hex")+"xW9!";
const adminId = "op" + Date.now();
assert.equal((await api("admin/admins", owner.cookie, { adminId, displayName:"Test Operator", password, role:"operator" })).status, 200);
const operator = await api("auth/login",null,{adminId, password});
assert.equal(operator.status,200);
function exitSummary(tar) {
  for (let i = 0; i + 512 <= tar.length;) {
    const name = tar.toString("utf8", i, i+100).split("\0")[0];
    if (!name) break;
    const size = parseInt(tar.toString("ascii", i+124, i+136).trim(), 8);
    if (!Number.isSafeInteger(size) || size < 0) throw Error("bad tar size");
    if (name === "runtime-exits.json") {
      const {rows, rejected} = JSON.parse(tar.toString("utf8",i+512,i+512+size));
      const unique = new Set(rows.map(x => [x.batch,x.generation,x.kind].join("."))).size;
      return { rows:rows.length, unique, rejected };
    }
    i += 512 + Math.ceil(size/512)*512;
  }
  return null;
}
for (const [role, cookie] of [["owner",owner.cookie], ["operator",operator.cookie], ["agent",null], ["anonymous",null]]) {
  for (const action of ["runtime-summary","incident-bundle"]) {
    const ans = await api("admin/diagnostics/" + action + "?hours=1",cookie,undefined,role==="agent" ? token : undefined);
    const archive = action === "incident-bundle" && ans.status===200 ? gunzipSync(ans.buf) : undefined;
    record({role, action, status: ans.status, code: ans.code,
      ...(archive ? {exits: exitSummary(archive), leaked: [password,token,process.env.LUCY_DEMO_ADMIN_PASSWORD,"rs-lean-sentinel"].some(v=>archive.includes(v))}: {})});
  }
}
await mcp("before");
await mcp("before",true);
const pending = api("admin/mcp-runtime/reload",owner.cookie,{reason:"user_confirmed"});
await sleep(250);
await Promise.all([mcp("overlap"),mcp("overlap",true)]);
const reload = await pending;
record({phase:"reload",status:reload.status,code:reload.code,reloadStatus:reload.data?.reloadStatus,
  reachable:reload.data?.mcpReachable, verification:reload.data?.configVerification,
  start:reload.data?.startedAt,finish:reload.data?.finishedAt});
await mcp("after",true);
await mcp("after");
// The process exit code covers this probe only. RS-09 also needs dispatch accounting.
for (const r of results) {
  if (r.role) {
    const authorized = ["owner","operator"].includes(r.role);
    assert.equal(r.status, authorized ? 200 : 401);
    if (authorized && r.action === "incident-bundle") {
      assert.equal(r.leaked,false);
      assert.deepEqual(r.exits,{ rows:5, unique:5, rejected:0 });
    }
  } else if (r.phase === "reload") {
    assert.equal(r.status,200);
    assert.equal(r.reloadStatus,"succeeded");
    assert.equal(r.reachable,"reachable");
    assert.equal(r.verification,"verified");
  } else if (r.phase === "overlap") {
    assert.equal(r.status,503);
    assert.equal(r.code,"EXECUTION_RUNTIME_RELOADING");
  } else if (r.method === "POST") {
    assert.equal(r.truth,true);
  } else {
    // A bare GET may be a stream or a no-session 404. This is not evidence
    // of a successful handshake. The separate POST must return the exact truth.
    assert.ok([200,404].includes(r.status));
  }
}
