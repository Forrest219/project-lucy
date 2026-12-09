#!/usr/bin/env node
// KScc real-client identities: 4 business Roles, 20 Agents round-robin, 1 control Agent
// without lucy_query. One temporary token each; plaintext only in ~/.lucy-uat/w1a/kscc (0600).
// Env: LUCY_DEMO_WEBUI_HOST_PORT, COOKIE_FILE.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { randomUUID } from "node:crypto";

const B = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT}`;
const cookie = readFileSync(process.env.COOKIE_FILE, "utf8").trim();
const dir = `${os.homedir()}/.lucy-uat/w1a/kscc`;
mkdirSync(dir, { recursive: true, mode: 0o700 });
const results = [];
async function req(method, url, body) {
  const t = Date.now();
  const r = await fetch(B + url, { method, headers: { cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ms: Date.now() - t, j };
}
async function twoStep(name, url, body, existsUrl) {
  if (existsUrl && (await req("GET", existsUrl)).status === 200) {
    results.push({ step: name, skipped: "exists", status: 200 });
    return;
  }
  const dry = await req("POST", url, { ...body, dryRun: true });
  const d = dry.j.data ?? {};
  const commitBody = { ...body, dryRun: false, operationId: randomUUID() };
  for (const k of ["previewToken", "baseObjectVersion"]) if (d[k]) commitBody[k] = d[k];
  if (d.gate?.previewToken) commitBody.previewToken = d.gate.previewToken;
  const commit = await req("POST", url, commitBody);
  const c = commit.j.data ?? {};
  results.push({ step: name, dryRun: { status: dry.status, ms: dry.ms }, commit: { status: commit.status, ms: commit.ms, error: commit.j.error?.code, runtimeAck: c.runtimeAck, policyRev: c.policyRev } });
  if (commit.status !== 200) throw new Error(`${name}: ${JSON.stringify(commit.j).slice(0, 400)}`);
}
const selector = [{ connection: "demo-mysql", schema: "dataforai", names: ["superstore_orders"] }];
const role = (description, tools) => ({ description, allow: { connections: ["demo-mysql"], tableSelectors: selector, tools } });
const BUSINESS_TOOLS = ["lucy_catalog", "lucy_read_source", "lucy_query", "connection_list"];

for (let r = 1; r <= 4; r++) await twoStep(`role uat_ks_role_${r}`, "/api/admin/roles", { roleId: `uat_ks_role_${r}`, role: role(`UAT KScc business role ${r}`, BUSINESS_TOOLS) }, `/api/admin/roles/uat_ks_role_${r}`);
await twoStep("role uat_ks_ctrl_role", "/api/admin/roles", { roleId: "uat_ks_ctrl_role", role: role("UAT KScc control role (no lucy_query)", ["lucy_catalog", "lucy_read_source", "connection_list"]) }, "/api/admin/roles/uat_ks_ctrl_role");

const agents = [];
for (let i = 1; i <= 20; i++) agents.push({ id: `uat_ks_${String(i).padStart(2, "0")}`, role: `uat_ks_role_${((i - 1) % 4) + 1}` });
agents.push({ id: "uat_ks_ctrl", role: "uat_ks_ctrl_role" });
for (const a of agents) {
  await twoStep(`agent ${a.id}`, "/api/admin/agents", { agent: { id: a.id, name: `UAT KScc ${a.id.slice(7)}`, roles: [a.role] } }, `/api/admin/agents/${a.id}`);
  const t = await req("POST", `/api/admin/agents/${a.id}/tokens`, { label: "kscc-temp", expires_in: "30d" });
  const plain = t.j.data?.token ?? t.j.data?.plaintext ?? t.j.data?.secret;
  if (!plain) throw new Error(`token ${a.id}: ${t.status} ${t.j.error?.code}`);
  writeFileSync(`${dir}/${a.id}`, plain, { mode: 0o600 });
  results.push({ step: `token ${a.id}`, status: t.status, ms: t.ms });
}
writeFileSync(`${dir}/roster.json`, JSON.stringify(agents, null, 2), { mode: 0o600 });
writeFileSync(new URL("./kscc-setup.json", import.meta.url), JSON.stringify({ agents, results }, null, 2));
console.log(JSON.stringify({ agents: agents.length, failures: results.filter((r) => (r.commit?.status ?? r.status) !== 200).length, maxCommitMs: Math.max(...results.map((r) => r.commit?.ms ?? 0)) }));
