import assert from "node:assert/strict";
import test from "node:test";
import { checkPagingWindow } from "../atu-iqc-joint.mjs";
import { judgeBudgetBoundary } from "../iqc-phase-smoke.mjs";

test("pagination separates membership churn, missing anchors and lost IDs", () => {
  const sample = { first: ["a","b"], second: ["c"], expected: ["a","b","c"], total: 3,
    firstGeneration: 1, currentGeneration: 1, code: 200, sent: true, pinned: true };
  assert.equal(checkPagingWindow(sample), "complete");
  assert.equal(checkPagingWindow({code:503}), "mismatch");
  assert.equal(checkPagingWindow({code:409, sent:true, pinned:true}), "unexpected_conflict");
  for (const change of [{second:["a"]},{second:["d"]},{total:4},{pinned:false},{sent:false}]) {
    assert.equal(checkPagingWindow({...sample,...change}), "mismatch");
  }
  assert.equal(checkPagingWindow({...sample, code:409}), "unexpected_conflict");
  assert.equal(checkPagingWindow({...sample, code:409, currentGeneration:2}), "membership_changed");
  assert.equal(checkPagingWindow({...sample, code:400, sent:false}), "missing_anchor");
});

test("budget traces keep threshold disagreement separate from valid recovery", () => {
  const sample = { warm:57, attempts:[58,59,60,60].map((calls, i) =>
    ({calls, success:i<3, exhausted:i===3})), declaration:true, retry:true, nextMode:"continue", after:1 };
  const verdict = judgeBudgetBoundary(sample);
  assert.equal(verdict.stopOrdinal, 4);
  assert.equal(verdict.thirdStopped, false);
  assert.equal(verdict.recovered, true);
  assert.equal(judgeBudgetBoundary({...sample, after:60}).recovered, false);
  assert.equal(judgeBudgetBoundary({...sample, retry:false}).recovered, false);
  assert.equal(judgeBudgetBoundary({...sample, warm:1}).continuous, false);
  assert.equal(judgeBudgetBoundary({...sample, attempts:[]}).continuous, false);
  assert.equal(judgeBudgetBoundary({...sample, attempts:[{calls:1,success:true},...sample.attempts.slice(1)]}).continuous,false);
});

test("IOR-04 compares structured client reasons against whole reason codes, never tool names in prose", async () => {
  const { compareClientError } = await import("../ior-cases-core.mjs");
  const resp = { json: { result: { data: { reason:"invalid_arguments" } } },
    payload:{text:"data_query_run requires a non-empty measures list"} };
  const row = {decision_reason:"invalid_arguments:lucy_query:query_shape_required"};
  assert.equal(compareClientError(resp,row).matches,true);
  assert.equal(compareClientError(resp,{error_detail:"not_invalid_arguments"}).matches,false);
  assert.equal(compareClientError({payload:resp.payload},row).code,null);
  assert.equal(compareClientError({payload:{parsed:{reason:"invalid_arguments"}}},row).matches,true);
});

test("access order pins the original turn and only promotes on a probe", async () => {
  const { checkAccessOrder } = await import("../iqc-access-sequences.mjs");
  const normal = { ok: true, linked: true, callClass: "interactive", base: "interactive",
    current: "interactive", marked: true };
  const probe = { ...normal, callClass: "probe", current: "probe" };
  assert.ok(checkAccessOrder(["interactive", "probe"], [normal, probe]));
  assert.ok(checkAccessOrder(["probe", "interactive"], [probe, { ...normal, current: "probe" }]));
  assert.equal(checkAccessOrder(["probe", "interactive"], [probe, normal]), false);
  for (const patch of [{linked:false}, {base:"probe"}, {callClass:"interactive"}, {marked:false}, {ok:false}]) {
    assert.equal(checkAccessOrder(["probe"], [{...probe, ...patch}]), false);
  }
  assert.equal(checkAccessOrder(["interactive"], []), false);
});

test("an observed phase failure survives absent phases and later repeats", async () => {
  const { evaluatePhaseArtifacts } = await import("../iqc-artifact-cases.mjs");
  const phases = [{ phase:"legacy-threshold", status:"FAIL" }, { phase:"legacy-threshold", status:"PASS" }];
  assert.equal(evaluatePhaseArtifacts({phases}, ["budget-off","legacy-threshold"]).status,"FAIL");
  assert.equal(evaluatePhaseArtifacts({phases}, ["legacy-threshold"]).status,"FAIL");
  assert.equal(evaluatePhaseArtifacts({phases}, ["budget-off"]).status,"BLOCKED");
});

test("identity changes require old base and a real post-restore control", async () => {
  const { checkIdentityChange } = await import("../iqc-access-sequences.mjs");
  const row = cls => ({ call:cls, base:cls, current:cls });
  const before = row("integration");
  const flip = { before, after:row("interactive"), previous:[before], restored:before, originalRestored:true };
  assert.ok(checkIdentityChange(flip));
  assert.equal(checkIdentityChange({...flip, previous:[flip.after]}),false);
  assert.equal(checkIdentityChange({...flip, originalRestored:false}),false);
});

test("response buffer replay requires large errors, both identities and small successful controls", async () => {
  const { checkResponseBuffer } = await import("../iqc-access-sequences.mjs");
  const make = capped => ["ID-I","ID-P"].flatMap(label => [1000,5].map(limit => {
    const hit = capped && limit === 1000;
    const cls = label === "ID-P" ? "probe" : "interactive";
    return { label, limit, http:200, isError:hit, oversize:hit, count:hit ? undefined : limit,
      row:[{ cls, marked:Number(label === "ID-P"), base:"interactive", current:cls,
        limited:Number(hit), outcome:hit ? "error" : "ok" }] };
  }));
  const sample = {before:make(false), capped:make(true), restored:make(false)};
  assert.ok(checkResponseBuffer(sample));
  assert.equal(checkResponseBuffer({...sample, restored:[]}),false);
  assert.equal(checkResponseBuffer({...sample, capped:sample.before}),false);
  sample.capped[2].row[0].current = "interactive";
  assert.equal(checkResponseBuffer(sample),false);
});

test("the joint batch receipts reproduce the budget failure and both separate controls", async () => {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { checkIdentityChange, checkResponseBuffer } = await import("../iqc-access-sequences.mjs");
  const { runLiveCase } = await import("../iqc-live-cases.mjs");
  const folder = new URL("../../../docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b2-main/", import.meta.url);
  const phaseResults = fileURLToPath(new URL("budget.json", folder));
  const result = await runLiveCase("IQC-05", { artifacts: { phaseResults } });
  assert.equal(result.status, "FAIL");
  assert.equal(result.reason, "phase_results_failed:budget-threshold,legacy-threshold");
  const { joint, separateControls } = JSON.parse(await readFile(new URL("access.json", folder), "utf8"));
  assert.equal(joint.status, "BLOCKED");
  assert.ok(checkIdentityChange(separateControls.flip));
  assert.ok(checkResponseBuffer(separateControls));
});

test("IQC-05 counts back from the first rejected query, including automatic escape and reopen", () => {
  const sample = { warm:58, attempts:[59,60,60].map((calls, i) =>
    ({calls, success:i<2, exhausted:i===2})), declaration:true, retry:true, nextMode:"continue", after:1 };
  assert.equal(judgeBudgetBoundary(sample).thirdStopped, true);
  assert.equal(judgeBudgetBoundary({...sample, warm:57, attempts:[58,59,59].map((calls,i) =>
    ({calls, success:i<2, exhausted:i===2}))}).thirdStopped, false);
  assert.equal(judgeBudgetBoundary({...sample, nextMode:"new_question"}).recovered, false);
  assert.equal(judgeBudgetBoundary({...sample, expectedMode:"new_question", nextMode:"new_question"}).recovered,true);
  const auto = {...sample, auto:true, attempts:[59,60,1].map(calls=>({calls,success:true,exhausted:false})), windowChanged:true};
  assert.equal(judgeBudgetBoundary(auto).automatic, true);
  assert.equal(judgeBudgetBoundary({...auto,windowChanged:false}).automatic, false);
  assert.equal(judgeBudgetBoundary({...auto,attempts:auto.attempts.slice(0,2)}).automatic,false);
});

test("IOR-04 releases the fault even on a client failure and rejects empty success", async () => {
  const { withCommitGateOversize, isCommitGateError } = await import("../ior-cases-core.mjs");
  let config = {};
  const faults = {
    get: async () => ({ok:true, config, events:[]}),
    put: async value => { config = value; return faults.get(); },
    clear: async () => { config = {}; return faults.get(); }
  };
  await assert.rejects(withCommitGateOversize(faults, async () => {
    assert.equal(config.commitGateOversize,1);
    throw new Error("aborted");
  }), /aborted/);
  assert.deepEqual(config,{});
  const call = {status:502, json:{error:{data:{code:"RESPONSE_TOO_LARGE"}}}};
  assert.equal(isCommitGateError(call),true);
  assert.equal(isCommitGateError({status:200,json:{}}),false);
  assert.equal(isCommitGateError({...call,json:{...call.json,result:{rows:[]}}}),false);
  config = {projectionWriteFailures:1};
  await assert.rejects(withCommitGateOversize(faults, async () => {}),/not_idle/);
  assert.equal(config.projectionWriteFailures,1);
});

test("Wm-F cannot pass when a 30s poll replaces the stale list before manual recovery", async () => {
  const { judgeRebuildConflicts } = await import("../atu-rebuild-evidence.mjs");
  const changes = [1,2].map(generation => ({ before:{generation,total:10+generation}, after:{generation:generation+1,total:11+generation} }));
  const lists = [1,2,3].map(round => ({round,status:200,sameFilter:true,total:10+round,generation:round}));
  const facets = lists.map(({round}) => ({round,status:round===3?200:409,error:round===3?undefined:"AUDIT_READ_VIEW_INVALIDATED"}));
  const report = {changes,lists,facets,held:true,heldMs:32000,offered:true,stillOffered:true,focus:true,
    focusEnd:true,focusHeld:true,beforeManual:2,manualMs:50,probes:[true,true],mcpCalls:2};
  assert.equal(judgeRebuildConflicts(report),"complete");
  assert.equal(judgeRebuildConflicts({...report,beforeManual:3,held:false}),"extra_automatic_refresh");
  assert.equal(judgeRebuildConflicts({...report,changes:[]}),"unproven_conflict");
  assert.equal(judgeRebuildConflicts({...report,heldMs:500}),"insufficient_observation");
  assert.equal(judgeRebuildConflicts({...report,mcpCalls:3}),"control_failed");
  assert.equal(judgeRebuildConflicts({...report,lists:lists.slice(0,2)}),"manual_recovery_failed");
});

test("B3 receipts keep the scope fix, incomplete IQC-05 and extra automatic refresh distinct", async () => {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { createHash } = await import("node:crypto");
  const { judgeRebuildConflicts } = await import("../atu-rebuild-evidence.mjs");
  const { runLiveCase } = await import("../iqc-live-cases.mjs");
  const folder = new URL("../../../docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b3-legacy/", import.meta.url);
  const read = async name => JSON.parse(await readFile(new URL(name, folder), "utf8"));
  const phaseResults = fileURLToPath(new URL("budget.json", folder));
  const { phases, upgrade } = await read("budget.json");
  assert.equal(phases.length, 6);
  for (const { sample } of phases) {
    const result = judgeBudgetBoundary(sample);
    assert.equal(sample.unchangedBegins, 5);
    assert.ok(sample.windowChanged);
    assert.ok(sample.auto ? result.automatic : result.thirdStopped && result.recovered);
  }
  assert.ok(upgrade.oldRejected && upgrade.declared && upgrade.retry);
  assert.deepEqual(upgrade.oldStop, upgrade.persisted);
  assert.equal(upgrade.final.calls, 1);
  assert.equal((await runLiveCase("IQC-05", { artifacts: { phaseResults } })).status, "BLOCKED");
  const { browser, emptyWindowTrial, api } = await read("race.json");
  assert.ok(api.ok);
  assert.equal(judgeRebuildConflicts(emptyWindowTrial), "unproven_conflict");
  assert.equal(judgeRebuildConflicts(browser), "extra_automatic_refresh");
  const digest = createHash("sha256").update(await readFile(new URL("ior-input.json", folder))).digest("hex");
  const { before, on, restored } = await read("ior.json");
  assert.deepEqual([before, on, restored].map(s => s.route), [404, 200, 404]);
  assert.ok([before, on, restored].every(s => s.manifestSha256 === digest && s.legal && s.image === upgrade.after));
  assert.ok(on.cleared && on.checks.length === 17 && on.checks.every(c => c.status === "PASS"));
});
