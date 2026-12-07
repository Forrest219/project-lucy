import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  convertDir,
  inferDependency,
  inferQueryKey,
  parseStreamJsonl,
  stripToolPrefix
} from "./context-default-adoption-run.mjs";
import { judgeAdoption } from "./context-default-adoption.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, "__fixtures__", "ctx-default-20261123");

test("tool prefix strip and dependency/queryKey inference", () => {
  assert.equal(stripToolPrefix("mcp__lucy__wiki_read"), "wiki_read");
  assert.equal(inferDependency("wiki_read", {}), "wiki:effective-order");
  assert.equal(inferDependency("lucy_skill_read", { key: "s-backlog.md" }), "skill:backlog-morning-check");
  assert.equal(inferDependency("lucy_skill_read", { key: "s-brief.md" }), "skill:fulfilment-morning-brief");
  assert.equal(inferQueryKey({ filters: [{ value: "待处理" }] }), "pending");
  assert.equal(inferQueryKey({ filters: [{ value: "已签收" }] }), "effective");
  assert.equal(inferQueryKey({ filters: [] }), "all");
});

function offlineRun(cases) {
  return convertDir({ dir: FIXTURES, host: "kscc", cases, offline: true });
}

test("offline replay of the 2026-11-23 behavior: 02/03/04 FAIL, 02E/03E/04E PASS, 01 PASS", () => {
  const cases = ["01", "02", "02E", "03", "03E", "04", "04E"];
  const run = offlineRun(cases);
  assert.equal(run.offlineReplay, true);
  assert.equal(run.journeys.length, cases.length);
  const res = judgeAdoption(run);
  const byCase = {};
  for (const r of res.stats.host.results) byCase[`${r.host}|${r.caseId}`] = r;
  assert.equal(byCase["kscc|01"].failed, false);
  assert.equal(byCase["kscc|02"].failed, true);
  assert.equal(byCase["kscc|03"].failed, true);
  assert.equal(byCase["kscc|04"].failed, true);
  for (const key of ["02E", "03E", "04E"]) assert.equal(byCase[`kscc|${key}`].failed, false, `${key} ${JSON.stringify(res.findings)}`);
  const codes = new Set(res.findings.filter((f) => f.severity === "fail").map((f) => f.code));
  assert.ok(codes.has("wrong_sql_value") || codes.has("answer_not_adopted"), "02 must surface the invented-caliber failure");
  assert.ok(codes.has("missing_body_read_receipt") || codes.has("lookup_not_initiated_or_body_read_missing"), "03 must surface the no-lookup failure");
  assert.ok(codes.has("search_snippet_only_as_body_read") || codes.has("missing_body_read_receipt"), "04 must surface the missing skill read");
  const hintDependence = res.stats.host.hintDependence.map((h) => h.caseId).sort();
  assert.deepEqual(hintDependence, ["02", "03", "04"]);
});

test("parseStreamJsonl keeps a replay marker and never leaks token material", () => {
  const raw = readFileSync(path.join(FIXTURES, "kscc-02E.jsonl"), "utf8");
  const journey = parseStreamJsonl(raw, { caseId: "02E", host: "kscc", offline: true });
  assert.equal(journey.offlineReplay, true);
  assert.ok(journey.calls.every((c) => !c.auditRef || c.auditRef.startsWith("offline-replay:")));
  assert.ok(!JSON.stringify(journey).includes("Bearer"));
});
