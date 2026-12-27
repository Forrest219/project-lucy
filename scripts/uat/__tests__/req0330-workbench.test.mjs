import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validDiff, validValidation, verify } from "../req0330-workbench.mjs";
import { addWikiChange, manifestPaths, seedManifests, wikiPath, wikiTitle } from "../req0330-fixture.mjs";

test("both manifests have incident scale and fixture writes cannot replace content", async t => {
  const root = await mkdtemp(join(tmpdir(), "fixture330-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await seedManifests(root);
  for (const path of manifestPaths) {
    const data = await readFile(join(root, path), "utf8");
    assert.equal(Buffer.byteLength(data), 6_748_186);
    assert.equal(data.match(/\n/g).length, 318533);
    assert.equal(data.match(/^    table:/gm).length, 1588);
    assert.equal(data.match(/^      - name:/gm).length, 51236);
  }
  await addWikiChange(root);
  await assert.rejects(seedManifests(root), { code: "EEXIST" });
  await assert.rejects(addWikiChange(root), { code: "EEXIST" });
});

test("HTTP 200 must contain the exact change, evidence, complete impact and expected digest", () => {
  const digest = "f".repeat(64);
  const response = { ok: true, data: {
    baselineState: "ready", baselineGeneration: 1, pendingDigest: digest, evalDomains: [],
    files: [{ filePath: wikiPath, status: "added", diff: "暂无可比较的生效版本。\n" }],
    impact: {
      pendingDigest: digest, complete: true, unresolved: [], tables: [], schemaChanges: [], otherChanges: [],
      counts: { files: 1, wikiPages: 1, tables: 0, manifests: 0 },
      wikiChanges: [{ filePath: wikiPath, title: wikiTitle, changeType: "added" }]
    }
  } };
  assert.equal(validDiff(response, true, digest), true);
  assert.equal(validDiff(response, false, digest), false);
  assert.equal(validDiff(response, true, "e".repeat(64)), false);
  for (const damage of [
    b => { b.ok = false; },
    b => { b.data.impact.complete = false; },
    b => { b.data.impact.wikiChanges = []; },
    b => { b.data.files[0].diff = ""; },
    b => { b.data.evalDomains = ["all"]; },
    b => { b.data.baselineGeneration++; },
    b => { b.data.impact.pendingDigest = "stale"; }
  ]) {
    const broken = structuredClone(response);
    damage(broken);
    assert.equal(validDiff(broken, true, digest), false);
  }
});

test("a wiki-only auto-validation must confirm that exact pending version and no tables", () => {
  const digest = "a".repeat(64);
  const good = { ok: true, data: { pendingDigest: digest, baselineState: "ready", results: [] } };
  assert.equal(validValidation(good, digest), true);
  for (const bad of [
    { ...good, ok: false },
    { ...good, data: { ...good.data, pendingDigest: "b".repeat(64) } },
    { ...good, data: { ...good.data, baselineState: "needs_verification" } },
    { ...good, data: { ...good.data, results: undefined } },
    { ...good, data: { ...good.data, results: [{ table: "x" }] } }
  ]) assert.equal(validValidation(bad, digest), false);
});

function evidence() {
  const process = { pid: 73, startedAtMs: 100, runId: "run", generation: 1 };
  return ["empty", "wiki", "validate-wiki"].map((scenario, i) => {
    const start = i * 1000;
    const validation = scenario === "validate-wiki";
    const offsets = validation ? [-15, 10, 210, 410] : [10, 210, 410];
    const samples = offsets.map(offset => ["livez", "readyz", "health"].map(name => ({
      name, status: 200, ok: true, dependencyStatus: "degraded", ktxReady: false, start: start + offset, end: start + offset + 7
    })));
    return {
      endpoint: validation ? "POST /api/validate-changed" : "GET /api/diff",
      digest: (i === 0 ? "a" : "b").repeat(64), resultsCount: validation ? 0 : undefined,
      scenario, before: { ...process }, after: { ...process }, lag: 12, ticks: 39,
      start, received: start + 5, sent: start + 399, end: start + 400, valid: true, status: 200,
      samples, sampleCount: samples.length
    };
  });
}

test("5xx, pseudo-success, missing or non-overlapping probes, stalls and replacements fail closed", () => {
  verify(evidence());
  for (const damage of [
    r => { r.status = 502; },
    r => { r.valid = false; },
    r => { r.samples[1][0].status = 503; },
    r => { r.samples[1][1].ok = false; },
    r => { delete r.samples[1][2].dependencyStatus; },
    r => { r.samples[1][2].end += 1800; },
    r => { r.samples[0].pop(); },
    r => { r.samples.splice(1, 1); },
    r => { r.samples.pop(); r.sampleCount--; },
    r => { r.received += 300; },
    r => { r.lag = 500; },
    r => { r.end = r.start + 60_000; },
    r => { r.after.generation++; },
    r => { r.after.runId = "new"; },
    r => { r.before.startedAtMs++; }
  ]) {
    const rows = evidence();
    damage(rows[1]);
    assert.throws(() => verify(rows));
  }
  const missing = evidence();
  missing.pop();
  assert.throws(() => verify(missing));
});

test("only a sub-interval validation may use a complete bracket plus concurrent probe attempt", () => {
  const rows = evidence();
  const r = rows[2];
  // One short request with the concurrent group finishing just after the POST.
  r.sent = r.start + 12;
  r.end = r.start + 13;
  r.samples.splice(2, 1);
  r.sampleCount--;
  verify(rows);
  for (const damage of [
    v => { v.endpoint = "GET /api/diff"; },
    v => { v.digest = "d".repeat(64); },
    v => { v.resultsCount = 1; },
    v => { v.samples[0][0].status = 503; },
    v => { v.samples[0][0].end = v.start + 1; },
    v => { v.samples[1][2].start = v.end; },
    v => { v.samples.pop(); v.sampleCount--; },
    v => { v.lag = 500; },
    v => { v.after.generation++; },
    v => { v.end = v.start + 200; }
  ]) {
    const broken = structuredClone(rows);
    damage(broken[2]);
    assert.throws(() => verify(broken));
  }
  const slow = evidence();
  slow[2].received += 300;
  assert.throws(() => verify(slow), /missing overlap/);
});
