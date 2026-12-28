// REQ-0341. Inspect the whole candidate, including docs-only PRs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parse } from "yaml";
import { classify, selectedJobs } from "./ci-scope.mjs";
import { evaluate } from "./ci-required-gate.mjs";

const read = path => readFileSync(path,"utf8");
const jobs = parse(read(".github/workflows/lucy-ci.yml")).jobs;
function wiring(jobs) {
  const spec = jobs["spec-checks"];
  const tests = spec.steps.filter(step => step.run === "npm run lint:mcp-tool-names");
  assert.equal(tests.length,1);
  for (const node of [spec,tests[0]]) {
    assert.equal(node.if,undefined);
    assert.equal(node["continue-on-error"],undefined);
  }
  assert.ok(jobs["workflow-contracts"].steps.some(s=>s.run==="node scripts/gates/mcp-tool-names.mjs"));
  const expected = jobs["ci-required"].needs;
  assert.ok(expected.includes("spec-checks"));
  for (const [tier,path] of Object.entries({docs:"docs/example.md",ui:"webui/src/pages/Home.tsx",
    runtime:"webui/server/help.ts",full:"webui/server/proxy/mcp-proxy.ts"})) {
    assert.equal(classify([path]).tier,tier);
    assert.ok(selectedJobs(tier).includes("spec-checks"));
    const needs = Object.fromEntries(expected.map(job=>[job,"success"]));
    assert.ok(evaluate({needs,expected}).ok);
    for (const result of ["failure","skipped","cancelled"]) {
      assert.ok(!evaluate({needs:{...needs,"spec-checks":result},expected}).ok);
    }
  }
}
wiring(jobs);
for (const change of ["skip","omit","aggregate"]) {
  const bad = structuredClone(jobs), steps = bad["spec-checks"].steps;
  const i = steps.findIndex(s=>s.run==="npm run lint:mcp-tool-names");
  if (change==="omit") steps.splice(i,1);
  if (change==="skip") steps[i].if = "false";
  if (change==="aggregate") bad["ci-required"].needs = bad["ci-required"].needs.filter(k=>k!=="spec-checks");
  assert.throws(()=>wiring(bad));
}

function scan(text, path = "") {
  // Audit exclusion blocks are data, never calls. Fold literal concatenations before checking slots.
  const flat = text.replace(/<!-- control-plane-tools:start -->[\s\S]*?<!-- control-plane-tools:end -->/g,"")
    .replace(/["']\s*\+\s*["']/g,"");
  const machine = /(?:\b(?:nextTools|next_tools)["']?\s*:\s*\[[^\]]*|(?:next_step|calls)["']?\s*:[^;]{0,250}?\btool["']?\s*:\s*|\baction["']?\s*:\s*)["'`](?:(?:lucy_|kx_|sl_)[a-z0-9_]+|wiki_read)\b/;
  // Only the budget builder's internal discriminants, projected before serialization.
  const checked = path === "webui/server/proxy/question-experience.ts"
    ? flat.replace(/^\s*(?:\||\?|:)\s*\{ action: "lucy_(?:continue|begin)_question"[,;] (?:mode: [^\n{}]+[,;] )?then: "retry_data_tool" \}\s*$/gm,"")
    : flat;
  assert.doesNotMatch(checked,machine);
  for (const line of flat.split("\n")) {
    if (/prefer fetching .*`lucy_skill_read`/.test(line))
      assert.ok(line.trim().startsWith('project("When analyzing specific business domains,'), "Unprojected Skill instruction");
  }
  const forbidden = /(?:\b(?:nextTools|next_tools|userAction|hint)["']?\s*:\s*(?:\[\s*)?["'`]|(?:调用|走本连接的|使用|\bcall|\buse|invoke)\s*`?)((?:lucy_|kx_|sl_)[a-z0-9_]+|wiki_read)\b/i;
  for (const line of flat.split("\n")) {
    if (!forbidden.test(line) || /^\s*(?:\/\/|\/\*)/.test(line)) continue;
    // Specific input templates and parser expressions. Their public output is tested over MCP.
    const source = path.split("/").pop();
    if (source === "inquiry-feedback.ts" && /feedback\.userAction = withTrace\(/.test(line)) continue;
    if (source === "acl.ts" && /Call lucy_read_source with |call lucy_query with exactly this shape/.test(line)) continue;
    if (source === "starter-questions.ts" && /const (query|guide)Match = \/\^/.test(line)) continue;
    if (source === "mcp-proxy.ts" &&
        /Recommended: at the start of|If a query needs data|If .*metric_get.*broken_link|line\.(startsWith|lastIndexOf|replace)\(|guidance\.text\(/.test(line)) continue;
    assert.fail("Unprojected tool recommendation: " + line.slice(0,100));
  }
}
for (const mutation of ['next_step:{calls:[{tool:"wiki_read"}]}','nextTools:["wiki_search","wiki_read"]',
  '{action: "lucy_begin_question", then: "retry_data_tool"}', 'prefer fetching SOPs via `lucy_skill_read`','Use lucy_query','{action:"lucy_begin_question"}','next_tools:["wiki_search","lucy_query"]',
  'next_step:{calls:[{tool:"lucy_query"}]}', 'hint: "lucy_query"', 'nextTools:["lucy_"+"read_source"]', '调用`lucy_fake`', 'userAction: `lucy_query`']) {
  assert.throws(()=>scan(mutation));
}
const sources = execFileSync("git",["ls-files","-z","webui/server","webui/config","skills","wiki","config"],{encoding:"utf8"})
  .split("\0").filter(p=>/\.ts$/.test(p) && !p.includes("__tests__/") && !p.endsWith(".test.ts") ||
    /(?:skills|wiki)\/.*\.md$/.test(p));
assert.ok(sources.length > 100);
for (const path of sources) {
  try { scan(read(path),path); } catch (err) { throw new Error(path+" "+err.message.slice(0,180)); }
}
const registry = read("webui/server/mcp/tool-registry.ts");
const published = new Set([...registry.matchAll(/(?:alias|canonicalName): "(\w+)"/g)].map(m=>m[1]));
const instructions = read("webui/config/data-qa-instructions.md");
for (const [name] of instructions.matchAll(/\b(?:lucy_|sl_|kx_)\w+/g))
  assert.ok(published.has(name) || name === "lucy_detail_count", "unknown template reference " + name);
const proxy = read("webui/server/proxy/mcp-proxy.ts");
for (const [,name] of proxy.matchAll(/\bname: "((?:lucy_|kx_)\w+)"/g)) assert.ok(published.has(name),name);
assert.match(proxy,/identifyCall\(parsed\.params\?\.name/);
assert.match(read("webui/server/admin/audit-inquiry-trace-query-core.ts"),/access_log\.requested_tool = @requestedTool/);
assert.match(proxy,/identifyCall\(params\?\.name, requestToolProfile\);\s+const rawRequestedTool = canonicalMetricToolName/);
assert.match(proxy,/toolIdentity: traceContext\?\.toolIdentity/);
assert.match(proxy,/guidance\.names\(options\)/);
assert.match(proxy,/scope\.bridge\(\)/);
assert.match(proxy,/\.descriptions\(projectToolsListForProfile/);
assert.match(read("webui/server/proxy/inquiry-feedback.ts"),/guidance\.text\(feedback\.userAction\)/);
for (const test of ["names","guidance","identity"]) {
  const body = read("webui/server/__tests__/req0341-"+test+".test.ts");
  assert.match(body,/\bit\("/);
  assert.doesNotMatch(body,/\b(?:it|describe|test)\.(?:skip|only|todo|skipIf)\b/);
}
console.log("REQ-0341: checked",sources.length,"files, four CI tiers and negative controls");
