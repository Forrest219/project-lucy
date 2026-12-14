import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";

const BASE = "http://127.0.0.1:55251";
const CONTAINER = "lucy-s5-build2-20261213-lucy-1";
const OUT = path.resolve("inbox/metric-s5-build2/evidence");
await mkdir(OUT, { recursive: true });
const token = "lucy-demo-agent-token";
const assertions = [];
function check(id, pass, detail) {
  assertions.push({ id, pass: Boolean(pass), detail });
}
async function adminLogin() {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ adminId: "s5b2_admin", password: "S5Build2!20261213" })
  });
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}
async function admin(cookie, method, pathname, body) {
  const response = await fetch(BASE + pathname, {
    method,
    headers: { origin: BASE, cookie, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { status: response.status, body: data };
}
async function mcp(body) {
  const encoded = Buffer.from(JSON.stringify(body)).toString("base64");
  const output = execFileSync("docker", ["exec", CONTAINER, "node", "-e", `
    const body=Buffer.from(${JSON.stringify(encoded)},'base64').toString('utf8');
    fetch('http://127.0.0.1:7879/mcp',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer ${token}'},body})
      .then(async r=>console.log(JSON.stringify({httpStatus:r.status,body:await r.text()})))
      .catch(e=>{console.error(e.message);process.exit(1)});
  `], { encoding: "utf8" });
  const parsed = JSON.parse(output.trim());
  let data = null;
  try { data = JSON.parse(parsed.body); } catch { data = parsed.body; }
  return { httpStatus: parsed.httpStatus, body: data, text: parsed.body };
}
function metric(name, extra = {}) {
  return {
    name,
    domain: "mcatmcp",
    display_name: `Build2 MCP ${name}`,
    description: "Build2 MCP UAT。",
    synonyms: ["Build2MCP词"],
    governance: { status: "certified", owner: "指标 UAT" },
    binding: { status: "unbound" },
    ...extra
  };
}

const cookie = await adminLogin();
for (const body of [
  metric("text_only"),
  metric("healthy", { binding: { status: "bound", connection: "demo-mysql", source: "dataforai.superstore_orders", measure_ref: "total_sales" } }),
  metric("broken_measure", { binding: { status: "bound", connection: "demo-mysql", source: "dataforai.superstore_orders", measure_ref: "missing_measure" } })
]) {
  const created = await admin(cookie, "POST", "/api/metrics", body);
  check(`MCP fixture ${body.name}`, created.status === 201, created.status);
}

const list = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
const names = list.body?.result?.tools?.map((tool) => tool.name) ?? [];
check("20 canonical tools listed", names.includes("metric_search") && names.includes("metric_get") && !names.includes("lucy_metric_search") && !names.includes("lucy_metric_read"), names);

const search = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "metric_search", arguments: { query: "Build2MCP词" } } });
const searchText = search.body?.result?.content?.[0]?.text ?? "";
check("20 search succeeds", search.body?.result?.isError !== true && searchText.includes("mcatmcp.text_only"), searchText.slice(0, 500));
const searchPayload = (() => { try { return JSON.parse(searchText); } catch { return null; } })();
const textOnlyItem = searchPayload?.items?.find((item) => item.id === "mcatmcp.text_only");
check(
  "21 unbound text-only projection",
  textOnlyItem && !("connection" in textOnlyItem) && !("source" in textOnlyItem) && !("measure_ref" in textOnlyItem),
  textOnlyItem
);

const readText = await mcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "metric_get", arguments: { id: "mcatmcp.text_only" } } });
const readTextBody = readText.body?.result?.content?.[0]?.text ?? "";
check("21 read text-only", readText.body?.result?.isError !== true && !readTextBody.includes("binding"), readTextBody.slice(0, 500));

const readBroken = await mcp({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "metric_get", arguments: { id: "mcatmcp.broken_measure" } } });
const readBrokenBody = readBroken.body?.result?.content?.[0]?.text ?? "";
check("22 broken-link projection", readBrokenBody.includes("broken_link") && readBrokenBody.includes("queryAllowed") && !readBrokenBody.includes("measure_ref") && !readBrokenBody.includes("\"binding\""), readBrokenBody.slice(0, 700));

const alias = await mcp({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "lucy_metric_search", arguments: { query: "Build2MCP词" } } });
check("20 legacy alias call", alias.body?.result?.isError !== true, alias.body?.result?.content?.[0]?.text?.slice(0, 200));

const legal = await mcp({
  jsonrpc: "2.0",
  id: 6,
  method: "tools/call",
  params: {
    name: "lucy_query",
    arguments: {
      connectionId: "demo-mysql",
      measures: ["dataforai.superstore_orders.total_sales"]
    }
  }
});
check("23 legal query path", legal.body?.result?.isError !== true, legal.body?.result?.content?.[0]?.text?.slice(0, 300));

const result = {
  at: new Date().toISOString(),
  candidate: "project-lucy:metric-s5-build2-b62fc065",
  assertions,
  summary: { passed: assertions.filter((item) => item.pass).length, failed: assertions.filter((item) => !item.pass).length },
  evidence: { names, searchText, readTextBody, readBrokenBody, alias: alias.body, legal: legal.body }
};
await writeFile(path.join(OUT, "build2-mcp-ff1.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ summary: result.summary, assertions: assertions.map(({ id, pass }) => ({ id, pass })) }, null, 2));
