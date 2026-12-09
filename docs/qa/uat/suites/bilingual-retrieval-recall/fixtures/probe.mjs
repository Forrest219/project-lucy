#!/usr/bin/env node
// BRR 检索探针：对夹具问题集测 Wiki（真实 ktx）与 Skill（离线等价谓词）的召回、覆盖与稳定性。
// 用法（也可 --rows <mcp-rows.json> 直接评分真实 MCP 结果）：node probe.mjs --ktx "docker exec <container> ktx" --project-dir /tmp/brr/proj --repeats 5 [--json out.json]
// 仅测试工具：不属于产品运行代码，不写入任何运行时目录。
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const ktx = (arg("ktx", "ktx")).split(/\s+/);
const projectDir = arg("project-dir", "");
const repeats = Number(arg("repeats", "5"));
const limit = Number(arg("limit", "5"));
const outJson = arg("json", "");
const { queries, wiki_pages: allPages } = JSON.parse(readFileSync(join(here, "queries.json"), "utf8"));

// ---- Skill：与 webui/server/proxy/mcp-proxy.ts lucy_skill_search 同谓词（整串 includes），离线复现 ----
function loadSkills() {
  const out = [];
  const root = join(here, "skills/domains");
  for (const dom of readdirSync(root)) for (const f of readdirSync(join(root, dom))) {
    if (!f.endsWith(".skill.md")) continue;
    const fm = readFileSync(join(root, dom, f), "utf8").split(/^---$/m)[1];
    const one = (k) => (fm.match(new RegExp(`^${k}: (.*)$`, "m")) || [])[1]?.trim() ?? "";
    const trig = fm.split(/^triggers:\n/m)[1]?.split(/^[a-z_]+:/m)[0].split("\n").map((l) => l.replace(/^\s*- /, "").trim()).filter(Boolean) ?? [];
    out.push({ name: one("name"), title: one("title"), description: one("description"), triggers: trig });
  }
  return out;
}
const skills = loadSkills();
const skillSearch = (qs) => {
  const s = qs.trim().toLowerCase();
  return skills.filter((k) => !s || k.name.toLowerCase().includes(s) || k.title.toLowerCase().includes(s)
    || k.triggers.some((t) => t.toLowerCase().includes(s)) || k.description.toLowerCase().includes(s)).map((k) => k.name);
};

function wikiSearch(text) {
  const a = [...ktx.slice(1), "wiki", text, "--json", "--limit", String(limit)];
  if (projectDir) a.push("--project-dir", projectDir);
  const raw = execFileSync(ktx[0], a, { encoding: "utf8", maxBuffer: 1 << 24 });
  return JSON.parse(raw).data.items.map((i) => i.key);
}

const rowsFile = arg("rows", "");
const rows = [];
if (rowsFile) rows.push(...JSON.parse(readFileSync(rowsFile, "utf8")).rows);
else for (const q of queries) {
  const wRuns = [], sRuns = [];
  for (let r = 0; r < repeats; r++) { wRuns.push(wikiSearch(q.text)); sRuns.push(skillSearch(q.text)); }
  const stable = (runs) => runs.every((x) => JSON.stringify(x) === JSON.stringify(runs[0]));
  rows.push({ ...q, wiki: wRuns[0], skill: sRuns[0], wikiStable: stable(wRuns), skillStable: stable(sRuns) });
}

const ok = (row, s) => {
  const exp = s === "wiki" ? row.expect_wiki : row.expect_skill;
  const got = row[s];
  const hit = exp.length > 0 && exp.some((e) => got.slice(0, limit).includes(e));
  const rank = exp.length ? Math.min(...exp.map((e) => got.indexOf(e)).filter((i) => i >= 0).map((i) => i + 1), Infinity) : Infinity;
  return { hit, rr: Number.isFinite(rank) ? 1 / rank : 0 };
};
const pct = (n, d) => (d ? `${n}/${d} = ${((100 * n) / d).toFixed(0)}%` : "n/a");
const summary = {};
for (const s of ["wiki", "skill"]) {
  const scored = rows.filter((r) => (s === "wiki" ? r.expect_wiki : r.expect_skill).length > 0 && !r.report_only);
  const byTier = {};
  for (const t of ["L1", "L3", "L4", "L5"]) {
    const g = scored.filter((r) => r.tier === t);
    byTier[t] = pct(g.filter((r) => ok(r, s).hit).length, g.length);
  }
  const expSet = new Set(scored.flatMap((r) => (s === "wiki" ? r.expect_wiki : r.expect_skill)));
  const hitSet = new Set(scored.flatMap((r) => (ok(r, s).hit ? (s === "wiki" ? r.expect_wiki : r.expect_skill) : [])
    .filter((e) => r[s].includes(e))));
  summary[s] = {
    questions: scored.length,
    recallAtK: pct(scored.filter((r) => ok(r, s).hit).length, scored.length),
    byTier,
    mrr: (scored.reduce((a, r) => a + ok(r, s).rr, 0) / (scored.length || 1)).toFixed(3),
    coverage: pct([...expSet].filter((e) => hitSet.has(e)).length, expSet.size),
    stability: pct(rows.filter((r) => r[`${s}Stable`]).length, rows.length),
  };
}
const neg = rows.filter((r) => r.tier === "N");
summary.noise = { wikiNonEmpty: pct(neg.filter((r) => r.wiki.length > 0).length, neg.length), skillNonEmpty: pct(neg.filter((r) => r.skill.length > 0).length, neg.length) };
const l2 = rows.filter((r) => r.report_only);
summary.l2ReportOnly = l2.map((r) => ({ id: r.id, text: r.text, wikiHit: ok(r, "wiki").hit }));
const distractor = new Set(["hr-attendance-playbook", "logistics-delivery-playbook"]);
summary.intrusion = pct(rows.filter((r) => r.tier !== "N" && r.wiki.some((k) => distractor.has(k) && !r.expect_wiki.includes(k))).length, rows.filter((r) => r.tier !== "N").length);

console.log(`# BRR probe  repeats=${repeats} limit=${limit} wikiPages=${allPages.length} skills=${skills.length}\n`);
console.log("| id | tier | query | wiki top | wiki | skill hits | skill |\n|---|---|---|---|---|---|---|");
for (const r of rows) {
  const mark = (s) => (r[`expect_${s}`].length ? (ok(r, s).hit ? "HIT" : "MISS") : "—");
  console.log(`| ${r.id} | ${r.tier} | ${r.text} | ${r.wiki.slice(0, 3).join(", ") || "∅"} | ${mark("wiki")} | ${r.skill.join(", ") || "∅"} | ${mark("skill")} |`);
}
console.log("\n" + JSON.stringify(summary, null, 2));
if (outJson) writeFileSync(outJson, JSON.stringify({ summary, rows }, null, 2));
