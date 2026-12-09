#!/usr/bin/env node
// BRR 真实 MCP 对照（隔离栈）。仅测试工具：不属于产品运行代码。
//   node mcp-uat.mjs setup --arm a --web http://127.0.0.1:55276 --container lucy-brr-a-lucy-1 --secret-dir <dir> --out <dir>
//   node mcp-uat.mjs run   --arm a --mcp http://127.0.0.1:57981/mcp --out <dir> [--repeats 5]
// setup：认领首个管理员 → 经上传 API 灌 Wiki（allowed_roles=demo_readonly）→ 灌 Skill → 建 Agent、签 token（0600，不打印）。
// run：同一份 queries.json 经真实 MCP 的 wiki_search / lucy_skill_search 各跑 repeats 次，输出召回、覆盖、稳定性。
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const [cmd, ...rest] = process.argv.slice(2);
const opt = (n, d) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] : d; };
const arm = opt("arm", "a");
const out = opt("out", ".");
mkdirSync(out, { recursive: true });
const tokenFile = join(out, `token-${arm}.env`);
const adminFile = join(out, `admin-${arm}.txt`);

async function setup() {
  const base = opt("web");
  const container = opt("container");
  const bootstrap = readFileSync(join(opt("secret-dir"), "webui-bootstrap-token"), "utf8").trim();
  let cookie = "";
  const api = async (method, url, body, headers = {}) => {
    const res = await fetch(`${base}${url}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const sc = res.headers.getSetCookie?.() ?? [];
    if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const step = (n, r) => console.log(`${r.status >= 400 ? "FAIL" : "ok  "} ${n} HTTP ${r.status}${r.status >= 400 ? " " + JSON.stringify(r.json).slice(0, 200) : ""}`);

  let admin = existsSync(adminFile) ? Object.fromEntries(readFileSync(adminFile, "utf8").split("\n").filter(Boolean).map((l) => l.split(": "))) : null;
  if (!admin) {
    admin = { adminId: "brruat", password: randomBytes(12).toString("hex") + "Aa1!" };
    const r = await api("POST", "/api/auth/bootstrap", { adminId: admin.adminId, displayName: "BRR UAT", password: admin.password }, { "x-lucy-bootstrap-token": bootstrap });
    step("claim first admin", r);
    if (r.status >= 400) process.exit(1);
    writeFileSync(adminFile, `adminId: ${admin.adminId}\npassword: ${admin.password}\n`, { mode: 0o600 });
  } else {
    step("login", await api("POST", "/api/auth/login", { adminId: admin.adminId, password: admin.password }));
  }

  const wikiDir = join(here, "wiki/global");
  for (const f of readdirSync(wikiDir).sort()) {
    const key = `global/${f}`;
    const markdown = readFileSync(join(wikiDir, f), "utf8");
    const prev = await api("POST", "/api/wiki/upload/preview", { key, markdown, mode: "create", sourceFileName: f });
    if (prev.status >= 400) { step(`wiki preview ${key}`, prev); continue; }
    const d = prev.json?.data;
    const mode = d?.exists ? "replace" : "create";
    const r = await api("POST", "/api/wiki/upload/commit", { key, markdown, mode, sourceFileName: f, expected_version: d?.currentFileVersion ?? undefined, access: { mode: "set", allowed_roles: ["demo_readonly"] }, preview_digest: d?.access?.preview_digest });
    step(`wiki commit ${key}`, r);
  }

  const skillsDir = join(here, "skills/domains");
  execFileSync("docker", ["cp", skillsDir + "/.", `${container}:/tmp/brr-skills`], { stdio: "ignore" });
  execFileSync("docker", ["exec", "-u", "root", container, "sh", "-c", "mkdir -p /data/lucy/config/skills/domains && cp -r /tmp/brr-skills/. /data/lucy/config/skills/domains/ && chown -R 10001:10001 /data/lucy/config/skills/domains && rm -rf /tmp/brr-skills"]);
  step("skills reload", await api("POST", "/api/skills/reload", {}));

  const agentId = "brr_uat_zh";
  if ((await api("GET", `/api/admin/agents/${agentId}`)).status !== 200)
    step("create agent", await api("POST", "/api/admin/agents", { dryRun: false, agent: { id: agentId, name: "BRR UAT", roles: ["demo_readonly"], workloadClass: "interactive" } }));
  const tok = await api("POST", `/api/admin/agents/${agentId}/tokens`, { label: `brr-${Date.now().toString(36)}`, expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(), dryRun: false });
  step("issue token", tok);
  const plain = tok.json?.data?.token ?? tok.json?.data?.plaintext ?? tok.json?.token ?? "";
  if (!plain) process.exit(1);
  writeFileSync(tokenFile, `LUCY_TOKEN=${plain}\n`, { mode: 0o600 });
  chmodSync(tokenFile, 0o600);
  console.log(`token written (0600): ${tokenFile}`);
}

async function mcpSession(url, token) {
  let sid = "", id = 0;
  const rpc = async (method, params, notify = false) => {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id: ++id }), method, params }) });
    sid = res.headers.get("mcp-session-id") ?? sid;
    const text = await res.text();
    const line = text.includes("data:") ? text.split("\n").filter((l) => l.startsWith("data:")).pop().slice(5) : text;
    try { return { status: res.status, data: JSON.parse(line) }; } catch { return { status: res.status, data: { raw: text.slice(0, 200) } }; }
  };
  const init = await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "brr-uat", version: "1" } });
  if (init.status >= 400) throw new Error(`initialize HTTP ${init.status}`);
  await rpc("notifications/initialized", {}, true);
  return { async call(name, args) { const r = await rpc("tools/call", { name, arguments: args }); const t = (r.data?.result?.content ?? []).map((c) => c.text ?? "").join("\n"); let body = null; try { body = JSON.parse(t); } catch {} return { status: r.status, isError: Boolean(r.data?.result?.isError), text: t, body }; } };
}

const wikiKeys = (b) => (b?.results ?? b?.items ?? []).map((x) => String(x.key ?? x.page_key ?? x.pageKey ?? "").replace(/^global\//, "").replace(/\.md$/, "")).filter(Boolean);
const skillNames = (b) => (b?.skills ?? []).map((s) => s.name);

async function run() {
  const token = readFileSync(tokenFile, "utf8").trim().split("=").slice(1).join("=");
  const repeats = Number(opt("repeats", "5"));
  const { queries, wiki_pages } = JSON.parse(readFileSync(join(here, "queries.json"), "utf8"));
  const sess = await mcpSession(opt("mcp"), token);
  const rows = [];
  for (const q of queries) {
    const w = [], s = [];
    let rawW = null;
    for (let r = 0; r < repeats; r++) {
      const wr = await sess.call("wiki_search", { query: q.text, limit: 5 });
      rawW ??= wr;
      w.push(wikiKeys(wr.body));
      const sr = await sess.call("lucy_skill_search", { query: q.text });
      s.push(skillNames(sr.body));
    }
    const stab = (a) => a.every((x) => JSON.stringify(x) === JSON.stringify(a[0]));
    rows.push({ ...q, wiki: w[0], skill: s[0], wikiStable: stab(w), skillStable: stab(s), wikiTotalFound: rawW?.body?.totalFound ?? null, wikiErr: rawW?.isError ? rawW.text.slice(0, 120) : null });
  }
  writeFileSync(join(out, `mcp-rows-${arm}.json`), JSON.stringify({ arm, repeats, rows }, null, 2));
  console.log(`wrote ${join(out, `mcp-rows-${arm}.json`)} (${rows.length} queries x ${repeats})`);
}

if (cmd === "setup") await setup();
else if (cmd === "run") await run();
else { console.error("usage: setup|run"); process.exit(2); }
