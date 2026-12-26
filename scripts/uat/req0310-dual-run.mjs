// Dedicated loopback SQLite lean calibration. No mutation or fault injection.
import { randomUUID, createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { buildEvidenceManifest, checkEvidenceManifest, dualSample } from "./req0310-mixed.mjs";
import { admit, collectWindow, replayControls } from "./req0310-dual.mjs";

const docker = async (...args) => (await promisify(execFile)("docker", args, { timeout: 5000 })).stdout.trim();
const project = "rsdual1227";
const service = project + "-lucy-1";
const gateway = project + "-gateway-1";
const roots = { direct: "http://127.0.0.1:19434", gateway: "http://127.0.0.1:19433" };
const runId = randomUUID();
const plan = { runId, commit: process.env.RS_COMMIT, imageDigest: process.env.RS_IMAGE_DIGEST,
  productVersion: process.env.RS_VERSION, seconds: 20, admin: 1, mcp: 1, expectedErrors: [] };
const out = "inbox/dual/" + runId;
await mkdir("inbox/dual", { recursive: true });
await mkdir(out, { recursive: false });
console.log(out);
const save = (file, value) => writeFile(out + "/" + file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
await save("plan.json", plan);

async function inspect(name, serviceName, sourcePort, hostPort) {
  const fmt = ['{{index .Config.Labels "com.docker.compose.project"}}', '{{index .Config.Labels "com.docker.compose.service"}}',
    '{{.Id}}', '{{.Image}}', '{{.State.Pid}}', '{{.HostConfig.Memory}}', '{{.HostConfig.NanoCpus}}', '{{json .NetworkSettings.Ports}}',
    '{{range .Mounts}}{{if eq .Destination "/data/lucy"}}{{.Name}}{{end}}{{end}}'].join("|");
  const [group, role, id, image, pid, memory, cpu, ports, volume] = (await docker("inspect", "--format", fmt, name)).split("|");
  const target = JSON.parse(ports)[sourcePort + "/tcp"];
  if (group !== project || role !== serviceName || target?.length !== 1 ||
      target[0].HostIp !== "127.0.0.1" || target[0].HostPort !== hostPort ||
      (serviceName === "lucy" && (volume !== project + "_lucy-sqlite-demo-data" ||
        memory !== "4294967296" || cpu !== "2000000000")))
    throw Error("isolated stack required");
  return { id, image, pid, memory, cpu, volume };
}
const inspectStack = async () => ({
  lucy: await inspect(service, "lucy", 5174, "19434"),
  gateway: await inspect(gateway, "gateway", 8080, "19433")
});
const stack = await inspectStack();
const get = (route, path, init = {}) => fetch(roots[route] + path,
  { signal: AbortSignal.timeout(6000), redirect: "error", ...init });
const json = async (route, path) => (await (await get(route, path)).json()).data;
const version = await json("direct", "/api/version");
const proxyVersion = await json("gateway", "/api/version");
if (stack.lucy.image !== plan.imageDigest || version.gitSha !== plan.commit || version.gitDirty !== false ||
    proxyVersion.gitSha !== plan.commit || proxyVersion.gitDirty !== false) throw Error("candidate mismatch");
const password = process.env.LUCY_DEMO_ADMIN_PASSWORD;
const token = process.env.LUCY_SQLITE_DEMO_FULL_TOKEN;
if (!password || !token) throw Error("need synthetic identities");
const login = await get("gateway", "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ adminId: "owner", password }) });
if (login.status !== 200) throw Error("login denied");
const cookie = login.headers.getSetCookie().map(s => s.split(";")[0]).join("; ");
async function admin(id) {
  const res = await get("gateway", "/api/auth/me", { headers: { cookie, "x-rs-id": id } });
  const body = await res.json();
  return { id, kind: "admin", status: res.status,
    ok: res.status === 200 && body.ok === true && body.data?.me?.id === "owner" && body.data.me.role === "owner" };
}

async function state() {
  const t = Date.now();
  const text = await docker("exec", stack.lucy.id, "sh", "-ec", `
    cd /data/lucy/.ktx-ui
    date +%s%3N
    awk '$1=="oom_kill"{print $2}' /sys/fs/cgroup/memory.events
    if test -f causal-diagnostics.jsonl; then
      stat -c "%i %s" causal-diagnostics.jsonl
      grep -c unclean_exit_detected causal-diagnostics.jsonl || test "$?" = 1
      grep -c event_loop_stall causal-diagnostics.jsonl || test "$?" = 1
    else printf '0 0\\n0\\n0\\n'; fi
    hb=$(cat runtime-heartbeat.json)
    pid=$(printf "%s" "$hb" | awk '/^  "pid":/ {print int($2)}')
    awk '{print $1,$22,$24}' "/proc/$pid/stat"
    cat /sys/fs/cgroup/memory.current
    printf "%s" "$hb"`);
  const [clock, oom, cursor, exits, stalls, proc, memory, ...raw] = text.split("\n");
  if (![clock, oom, exits, stalls, memory].every(v => /^\d+$/.test(v))) throw Error("missing counters");
  const { processRunId, pid, startedAt, updatedAt, generation, batch, cleanExit, rssMb, heapUsedMb } = JSON.parse(raw.join("\n"));
  const [inode, bytes] = cursor.split(" ").map(Number);
  const [osPid, startTicks, rssPages] = proc.split(" ").map(Number);
  if (osPid !== pid || !startTicks) throw Error("missing Node identity");
  return { clockSkewMs: Number(clock) - Math.round((Date.now() + t) / 2), oom: +oom, exits: +exits, stalls: +stalls,
    inode, bytes, memory: +memory, heartbeat: { processRunId, pid, startedAt, updatedAt, generation, batch, cleanExit,
      rssMb, heapUsedMb, osPid, startTicks, rssPages } };
}
const initial = await state();
const health = await json("gateway", "/api/health");
const actual = { runId, imageDigest: stack.lucy.image, commit: version.gitSha, gitDirty: version.gitDirty,
  productVersion: version.productVersion, ktx: version.bundledKtxVersion, policyVersion: health.policy.policyVersion,
  policyHealthy: health.policy.healthy, owner: (await admin("preflight")).ok, clockSkewMs: initial.clockSkewMs };
const wrongImageBlocked = !admit({ ...plan, imageDigest: "sha256:" + "0".repeat(64) }, actual);
const admitted = admit(plan, actual) && wrongImageBlocked && health.status === "ok" && health.ktxRuntime.ready;
const config = await readFile(new URL("./req0310-dual.conf", import.meta.url));
await save("preflight.json", { actual, stack, initial, wrongImageBlocked, admitted,
  ktxReady: health.ktxRuntime.ready, nginxSha256: createHash("sha256").update(config).digest("hex") });
if (!admitted) throw Error("preflight blocked");

let session;
async function rpc(method, params, id) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream",
    authorization: "Bearer " + token, "x-rs-id": id };
  if (session) headers["mcp-session-id"] = session;
  const res = await get("gateway", "/mcp", { method: "POST", headers, body: JSON.stringify({
    jsonrpc: "2.0", ...(method.startsWith("notifications/") ? {} : { id }), method, params }) });
  const raw = await res.text();
  const data = raw.startsWith("event:") ? raw.split("\n").find(line => line.startsWith("data: "))?.slice(6) : raw;
  const body = data ? JSON.parse(data) : null;
  if (!res.ok || body?.error) throw Error("rpc failed");
  if (method === "initialize") session = res.headers.get("mcp-session-id");
  return { status: res.status, body };
}
async function workload(observe) {
  await delay(1100);
  observe(await admin(runId + "-admin"));
  await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {},
    clientInfo: { name: "rs0310-calibration", version: "1" } }, runId + "-init");
  if (!session) throw Error("no session");
  try {
    await rpc("notifications/initialized", {}, runId + "-notify");
    const id = runId + "-mcp";
    const { status, body } = await rpc("tools/call", { name: "lucy_query",
      arguments: { connectionId: "sqlite-demo", measures: ["orders.row_count", "orders.total_amount"] } }, id);
    const rows = body?.result?.structuredContent?.rows;
    const values = Object.values(rows?.[0] ?? {}).map(Number);
    observe({ id, kind: "mcp", status, ok: status === 200 && body?.id === id && !body?.result?.isError &&
      rows?.length === 1 && values.length === 2 && values[0] === 6 && values[1] === 600 });
  } finally {
    const closed = await get("gateway", "/mcp", { method: "DELETE",
      headers: { authorization: "Bearer " + token, "mcp-session-id": session, "x-rs-id": runId + "-close" } });
    await closed.text();
    if (!closed.ok) throw Error("session close failed");
  }
}
const timeline = [];
async function readState() {
  const current = await state();
  timeline.push(current);
  return { heartbeat: current.heartbeat, newUncleanExits: current.exits - initial.exits,
    oomKills: current.oom - initial.oom };
}
let serial = 0;
const probe = (route, endpoint, signal) => get(route, "/api/" + endpoint,
  { signal, headers: { "x-rs-id": runId + "-" + route + "-" + endpoint + "-" + serial++ } });
const window = await collectWindow({ plan, initial, probe, readState, workload });
await save("samples.json", window);
await delay(11000);
const final = await state();
const after = await inspectStack();
const positiveTimeline = timeline.slice();
const controls = window.result.verdict === "PASS" ? replayControls(plan, window.rows) : [];
const logs = (await docker("logs", stack.gateway.id)).split("\n").filter(line => line.startsWith(runId + "-"));
const positive = logs.filter(line => /^[-\w]+ \d{3} \d{3} [\d.]+ [\d.]+$/.test(line));
const live = [];
for (const status of [502, 503]) {
  const sample = await dualSample({ runId: runId + "-negative-" + status, tick: 0, readState,
    probe: (route, endpoint, signal) => route === "gateway" && endpoint === "readyz"
      ? get(route, "/negative/" + status, { signal }) : probe(route, endpoint, signal) });
  live.push(sample);
}
await save("controls.json", { controls, live });
const issues = [];
if (JSON.stringify(after) !== JSON.stringify(stack) || final.heartbeat.processRunId !== initial.heartbeat.processRunId ||
    final.oom !== initial.oom || final.exits !== initial.exits || final.heartbeat.startTicks !== initial.heartbeat.startTicks)
  issues.push("identity_or_exit");
if (positiveTimeline.length !== plan.seconds || [...positiveTimeline, final].some(s => s.inode !== initial.inode || s.bytes < initial.bytes)) issues.push("cursor_changed");
const expected = new Map(["admin", "init", "notify", "mcp", "close"].map(key =>
  [runId + "-" + key, key === "notify" ? "202" : "200"]));
for (let tick = 0; tick < plan.seconds; tick++)
  for (const [index, name] of ["readyz", "health", "livez"].entries())
    expected.set(runId + "-gateway-" + name + "-" + (tick * 6 + 3 + index), "200");
if (logs.length !== positive.length || positive.length !== expected.size || positive.some(line => {
  const [id, status, upstream] = line.split(" ");
  return expected.get(id) !== status || upstream !== status || !expected.delete(id);
}))
  issues.push("gateway_accounting");
if (controls.length !== 13 || controls.some(c => c.actual !== c.expected || c.expectedCount !== c.newUncleanExits) ||
    !live.every((s, i) => s.direct.readyz.ok && s.gateway.readyz.status === 502 + i && s.gateway.readyz.ok === false))
  issues.push("controls");
await save("drain.json", { final, after, timeline: positiveTimeline, positive, issues });
const paths = ["plan.json", "preflight.json", "samples.json", "controls.json", "drain.json"];
const entries = await Promise.all(paths.map(async path => ({ runId, path, data: await readFile(out + "/" + path) })));
const manifest = buildEvidenceManifest(plan, entries);
await save("manifest.json", manifest);
const integrity = checkEvidenceManifest({ ...plan, paths }, manifest, entries);
console.log({ result: window.result, issues, integrity });
if (window.result.verdict !== "PASS" || issues.length || integrity !== "VERIFIED") process.exitCode = 1;
