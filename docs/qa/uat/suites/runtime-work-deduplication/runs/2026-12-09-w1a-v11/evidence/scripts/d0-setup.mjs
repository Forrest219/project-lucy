#!/usr/bin/env node
// RWD-D0 setup: two test Roles (tested + control, neither has lucy_query), one
// Agent each, one Token each. Token plaintext goes to ~/.lucy-uat/w1a (0600) only.
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { randomUUID } from "node:crypto";

const B = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT}`;
const cookie = readFileSync("/tmp/w1a-cookie", "utf8");
const dir = `${os.homedir()}/.lucy-uat/w1a`;
const results = [];
async function req(method, url, body) {
  const t = Date.now();
  const r = await fetch(B + url, { method, headers: { cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ms: Date.now() - t, j };
}
async function twoStep(name, url, body) {
  const dry = await req("POST", url, { ...body, dryRun: true });
  const d = dry.j.data ?? {};
  const commitBody = { ...body, dryRun: false, operationId: randomUUID() };
  for (const k of ["previewToken", "baseObjectVersion"]) if (d[k]) commitBody[k] = d[k];
  if (d.gate?.previewToken) commitBody.previewToken = d.gate.previewToken;
  const commit = await req("POST", url, commitBody);
  results.push({ step: name, dryRun: { status: dry.status, ms: dry.ms }, commit: { status: commit.status, ms: commit.ms, ok: commit.j.ok, error: commit.j.error?.code, keys: Object.keys(commit.j.data ?? {}) } });
  if (commit.status !== 200) console.error(name, JSON.stringify(commit.j).slice(0, 600));
  return commit;
}
const role = (description) => ({ description, allow: { connections: ["demo-mysql"], tableSelectors: [{ connection: "demo-mysql", schema: "dataforai", names: ["superstore_orders"] }], tools: ["lucy_catalog", "lucy_read_source", "connection_list"] } });
await twoStep("role uat_w1a_role", "/api/admin/roles", { roleId: "uat_w1a_role", role: role("UAT W1a RWD-09 tested role") });
await twoStep("role uat_w1a_ctrl", "/api/admin/roles", { roleId: "uat_w1a_ctrl", role: role("UAT W1a RWD-09 control role") });
await twoStep("agent uat_w1a_a", "/api/admin/agents", { agent: { id: "uat_w1a_a", name: "UAT W1a A", roles: ["uat_w1a_role"] } });
await twoStep("agent uat_w1a_b", "/api/admin/agents", { agent: { id: "uat_w1a_b", name: "UAT W1a B", roles: ["uat_w1a_ctrl"] } });
for (const [agent, file] of [["uat_w1a_a", "token-a"], ["uat_w1a_b", "token-b"]]) {
  const r = await req("POST", `/api/admin/agents/${agent}/tokens`, { label: "rwd09", expires_in: "30d" });
  const plain = r.j.data?.token ?? r.j.data?.plaintext ?? r.j.data?.secret;
  if (plain) writeFileSync(`${dir}/${file}`, plain, { mode: 0o600 });
  results.push({ step: `token ${agent}`, status: r.status, ms: r.ms, stored: Boolean(plain), keys: Object.keys(r.j.data ?? {}) });
}
console.log(JSON.stringify(results, null, 1));
writeFileSync(new URL("./d0-setup.json", import.meta.url), JSON.stringify(results, null, 2));
