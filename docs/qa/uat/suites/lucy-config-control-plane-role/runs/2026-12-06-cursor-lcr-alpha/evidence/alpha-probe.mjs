// LCR-α read-only evidence probe. Prints JSON; never prints tokens or cookies.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const S1 = { webui: "http://127.0.0.1:55201", mcp: "http://127.0.0.1:57901/mcp", cookie: "cookie.txt", token: "config.token" };
const S2 = { webui: "http://127.0.0.1:55202", mcp: "http://127.0.0.1:57902/mcp", cookie: "cookie2.txt", token: "a2.token" };

function cookieHeader(file) {
  return readFileSync(file, "utf8").split("\n").map((l) => l.replace(/^#HttpOnly_/, ""))
    .filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.split("\t"))
    .filter((c) => c.length >= 7).map((c) => `${c[5]}=${c[6]}`).join("; ");
}
async function api(s, method, path, body) {
  const res = await fetch(`${s.webui}${path}`, {
    method, headers: { "content-type": "application/json", cookie: cookieHeader(s.cookie) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, json };
}
function mcpTools(s, tokenFile) {
  const out = execFileSync("node", ["/tmp/lucy-lcr-a1/mcp.mjs", s.mcp, `/tmp/lucy-lcr-a1/${tokenFile}`, "tools/list"], { encoding: "utf8" });
  const j = JSON.parse(out);
  if (!j.call) return { initialize: j.initialize, error: j.error?.error?.message ?? null };
  return { initialize: j.initialize, status: j.call.status, tools: (j.call.result?.result?.tools ?? []).map((t) => t.name) };
}
async function health(s) {
  const j = (await (await fetch(`${s.webui}/api/health`)).json()).data;
  return { gitSha: j.gitSha, gitDirty: j.gitDirty, lucyVersion: j.lucyVersion, status: j.status };
}

const evidence = { generatedAt: new Date().toISOString(), stacks: {} };
evidence.stacks.A_fresh_formal = { health: await health(S1) };
evidence.stacks.B_fresh_template = { health: await health(S2) };

// LCR-R0 / LCR-01 / LCR-02 on stack A (formal seed)
const roleA = (await api(S1, "GET", "/api/admin/roles/lucy_config")).json.data;
evidence.stacks.A_fresh_formal.formalRole = {
  id: roleA.id, source: roleA.source, dataPlaneTools: roleA.role?.allow?.tools ?? null,
  ops: roleA.role?.allow?.ops ?? null, usersBound: roleA.users?.map((u) => ({ id: u.id, tokenCount: u.tokenCount }))
};
const agentA = (await api(S1, "GET", "/api/admin/agents/demo_config")).json.data.agent;
evidence.stacks.A_fresh_formal.demoConfigAgent = { roles: agentA.roles, configuredTokens: agentA.configuredTokens ?? agentA.tokens?.length ?? null };
evidence.stacks.A_fresh_formal.mcpToolsWithIssuedToken = mcpTools(S1, "config.token");

// Cross-instance negative: stack A credential on stack B MCP (AC1/AC2)
evidence.crossInstanceCredential = { credentialFrom: "A", presentedTo: "B", ...mcpTools(S2, "config.token") };

// LCR-06 copy-contract probes on formal source (preview only; commit probes in run note)
const probe = async (roleId, conns) => {
  const role = { description: "LCR-06 probe", allow: { ops: [
    { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: conns },
    { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: conns }] } };
  const r = await api(S1, "POST", "/api/admin/roles/lucy_config/copy", { dryRun: true, newRoleId: roleId, role });
  return r.json.ok ? { result: "preview_ok" } : { result: "rejected", code: r.json.error.code, message: r.json.error.message };
};
evidence.lcr06Preview = {
  emptyConnections: await probe("lcr06_empty", []),
  unknownConnection: await probe("lcr06_unknown", ["no-such-connection"]),
  wildcard: await probe("lcr06_wildcard", ["*"]),
  exactDemoMysql: await probe("lcr06_valid", ["demo-mysql"])
};
evidence.lcr06NoWriteCheck = {};
for (const id of ["lcr06_empty", "lcr06_unknown", "lcr06_wildcard"]) {
  evidence.lcr06NoWriteCheck[id] = (await api(S1, "GET", `/api/admin/roles/${id}`)).status;
}

// Template path on stack B (AC2 second route): copied role from reference template
const roleB = (await api(S2, "GET", "/api/admin/roles/lcr_a2_config_copy")).json.data;
evidence.stacks.B_fresh_template.copiedRole = { id: roleB.id, source: roleB.source, ops: roleB.role?.allow?.ops ?? null };
evidence.stacks.B_fresh_template.copiedAgentTools = mcpTools(S2, "a2.token");
evidence.stacks.B_fresh_template.formalLucyConfigRoleAfterDelete = (await api(S2, "GET", "/api/admin/roles/lucy_config")).json.data?.source ?? null;

writeFileSync(process.argv[2] ?? "/dev/stdout", JSON.stringify(evidence, null, 2) + "\n");
console.log("written");
