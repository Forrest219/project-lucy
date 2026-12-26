import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeCircuitLogs, evaluateCircuitBreaker, FAULT_MARKER } from "../run-req0316-circuit-breaker.mjs";
import { compileEvidence, policyCommit, policyVerdict, traceVerdict, combinedVerdict } from "../lib/req0316-verdicts.mjs";
import { assertIsolatedStack } from "../lib/req0316-isolation.mjs";

const archive = new URL("../../../docs/qa/uat/suites/req0316-runtime-stall-watchdog/runs/2026-12-26-req0316-lean-2c4g/", import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, archive), "utf8"));
const previous = read("day0-report.json").cases;

test("SC-02 rejects the archived two replacements counted as four", () => {
  const r = read("uat-0316-02-circuit-breaker.json");
  assert.equal(r.verdict, "PASS");
  const result = evaluateCircuitBreaker({ analysis: r.logs, threshold: r.faultInjection.threshold,
    exitStatus: r.container.state, exitCode: r.container.exitCode, finishedAtMs: r.container.finishedAtMs, cleanupOk: true });
  assert.equal(result.verdict, "FAIL");
  assert.equal(result.checks.counters, false);
  assert.equal(result.checks.thresholdReached, false);
});

const start = Date.parse("2026-12-27T01:02:03.000Z");
function runCircuit(rows, changes = {}) {
  const analysis = analyzeCircuitLogs(rows.map((row, i) => new Date(start + i * 50).toISOString() + " " + row).join("\n"));
  return evaluateCircuitBreaker({ analysis, threshold: 3, exitStatus: "exited", exitCode: 78,
    finishedAtMs: start + 2000, cleanupOk: true, ...changes }).verdict;
}

test("SC-02 needs exactly one initial exit, three ordered distinct generations, one exit 78 within 60s", () => {
  const log = [FAULT_MARKER, "webui-exit: pid=88 generation=000000001 status=1"];
  for (let i = 1; i <= 3; ++i) log.push(FAULT_MARKER, "webui-replace: start_failed failures=" + i + " generation=" + (i + 1));
  log.push("webui-replace: circuit_open_exit consecutiveReplaceFailures=3");
  assert.equal(runCircuit(log), "PASS");
  assert.equal(runCircuit(log, { exitCode: 143 }), "FAIL");
  assert.equal(runCircuit(log, { finishedAtMs: start + 60_000 }), "FAIL");
  assert.equal(runCircuit(log, { finishedAtMs: null }), "BLOCKED");
  assert.equal(runCircuit(log.slice(1)), "BLOCKED");
  assert.equal(runCircuit([...log, log.at(-1)]), "FAIL");
  assert.equal(runCircuit(log.map(l => l.replace("generation=3", "generation=2"))), "FAIL");
  assert.equal(runCircuit(log.map(l => l.replace("failures=2", "failures=1"))), "FAIL");
  assert.equal(runCircuit([log.at(-1), ...log.slice(0, -1)]), "FAIL");
});

const oldTrace = previous["UAT-0316-03"];
const trace = { ...oldTrace, confirmedStall: false, purgeFailed: false, cleanup: { remaining: 0 }, healthFailures: 0, purge: { ...oldTrace.purge, errors: 0 },
  autoVacuum: 0, vacuumWarns: 1, seed: { ...oldTrace.seed, auto: 0, bytes: 513 * 1024 ** 2 } };
test("SC-03 legacy mode is mandatory, incremental control is reported separately", () => {
  assert.equal(traceVerdict(oldTrace).verdict, "BLOCKED");
  assert.equal(traceVerdict(trace).verdict, "PASS");
  const incremental = { ...trace, autoVacuum: 2, seed: { ...trace.seed, auto: 2 }, vacuumWarns: 0 };
  assert.deepEqual(traceVerdict(incremental), { modeVerdict: "PASS", verdict: "BLOCKED" });
  for (const gap of [{ p99Ms: null }, { serverEventLoopMaxMs: null }, { vacuumWarns: null },
    { purge: { ...trace.purge, triggered: false } }, { purge: { ...trace.purge, remaining: null } }]) {
    assert.equal(traceVerdict({ ...trace, ...gap }).verdict, "BLOCKED");
  }
  for (const failure of [{ p99Ms: 150 }, { serverEventLoopMaxMs: 50 }, { dbstat: true }, { confirmedStall: true },
    { purgeFailed: true }, { cleanup: { remaining: 1 } },
    { vacuumWarns: 0 }, { vacuumWarns: 2 }, { probe200Count: 88 }, { healthFailures: 1 }]) {
    assert.equal(traceVerdict({ ...trace, ...failure }).verdict, "FAIL");
  }
});

const binding = { processRunId: "current", sinceMs: 10, untilMs: 30, previousVersion: "p0", policyVersion: "p1", compileGeneration: 2 };
const row = { tsMs: 20, processRunId: "current", kind: "policy_compile", origin: "commitEffectivePolicy", outcome: "slice",
  evidence: { policyVersion: "p1", rowPolicyCount: 500, compileGeneration: 2 }, timingsMs: { maxSliceMs: 15.8 } };
test("SC-04 rejects stale runs, alternate origins, unrelated commits, partial loads and nulls", () => {
  for (const gap of [{ processRunId: "other" }, { origin: "preview" }, { outcome: "other" },
    { tsMs: 1 }, { tsMs: 31 }, { timingsMs: { maxSliceMs: null } }, { timingsMs: { maxSliceMs: 0 } },
    { evidence: { ...row.evidence, rowPolicyCount: 499 } }, { evidence: { ...row.evidence, policyVersion: "other" } },
    { evidence: { ...row.evidence, compileGeneration: 1 } }]) {
    const result = compileEvidence([{ ...row, ...gap }], binding);
    assert.equal(result.complete, false);
    assert.equal(result.maxSliceMs, null);
  }
});

const ack = (policyVersion, extra = {}) => policyCommit({ status: 200, json: { ok: true, data: {
  written: true, policyRuntimeAck: true, policyVersion, ...extra
} } });
test("enabled-tables persistence does not imply an acknowledged policy commit", () => {
  assert.equal(ack("v1").verdict, "PASS");
  assert.equal(ack("v1", { policyRuntimeAck: false }).verdict, "FAIL");
  assert.equal(ack("v1", { written: false }).verdict, "FAIL");
  assert.equal(ack("v1", { policyRuntimeAck: undefined }).verdict, "BLOCKED");
  assert.equal(ack("").verdict, "BLOCKED");
});

test("SC-04 archived preview and synthetic 99.5% do not establish either live result", () => {
  const old = previous["UAT-0316-04"];
  assert.equal(old.cacheHitRate, 0.995);
  assert.equal(policyVerdict(old).verdict, "BLOCKED");
  assert.equal(policyVerdict(old).compileVerdict, "BLOCKED");
  const current = { ...old, generationObserved: true, guardProbe: { ok: true }, guardBefore: { verifierAvailable: false },
    compile: { ...old.compile, put: ack("p1") },
    generation: { ...old.generation, policyVersionBefore: "p0" },
    cleanup: { ...old.cleanup, postPolicyVersion: "p0", commitAttempts: [ack("p0")] },
    compileDiagnostic: compileEvidence([row], binding) };
  const checked = policyVerdict(current);
  assert.equal(checked.compileVerdict, "PASS");
  assert.equal(checked.cacheVerdict, "BLOCKED");
  assert.equal(checked.verdict, "BLOCKED");
  assert.equal(policyVerdict({ ...current, compile: { ...current.compile, put: ack("p2") } }).verdict, "FAIL");
  assert.equal(policyVerdict({ ...current, cleanup: { ...current.cleanup, postPolicyVersion: "p2" } }).verdict, "FAIL");
  assert.equal(policyVerdict({ ...current, cleanup: { ...current.cleanup, commitAttempts:
    [ack("p0", { policyRuntimeAck: false }), ack("p0")] } }).verdict, "FAIL");
  const slow = compileEvidence([row, { ...row, timingsMs: { maxSliceMs: 50 } }], binding);
  assert.equal(policyVerdict({ ...current, compileDiagnostic: slow }).verdict, "FAIL");
  assert.equal(policyVerdict({ ...current, guardProbe: { ok: false } }).verdict, "FAIL");
});
test("partial evidence is BLOCKED, later failures always prevail", () => {
  assert.equal(combinedVerdict([]), "BLOCKED");
  assert.equal(combinedVerdict(["PASS","BLOCKED","PASS"]), "BLOCKED");
  assert.equal(combinedVerdict(["PASS","BLOCKED","FAIL"]), "FAIL");
  assert.equal(combinedVerdict(["PASS","PASS"]), "PASS");
});
test("fixture writes require same project, volume, service, resources and loopback transport", () => {
  const ports = { "5174/tcp": [{ HostIp: "127.0.0.1", HostPort: "10001" }], "7879/tcp": [{ HostIp: "127.0.0.1", HostPort: "10002" }] };
  const inspect = "lucy-uat-req0316-test|lucy|sha256:xyz|2000000000|4294967296|lucy-uat-req0316-test_lucy-sqlite-demo-data|" + JSON.stringify(ports);
  const options = { container: "test", web: "http://127.0.0.1:10001", mcp: "http://127.0.0.1:10002/mcp" };
  assert.equal(assertIsolatedStack(options, () => inspect).image, "sha256:xyz");
  for (const bad of [inspect.replace("127.0.0.1", "0.0.0.0"), inspect.replace("10001", "10009"),
    inspect.replace("lucy-uat-req0316-test", "other"), inspect.replace("_lucy-sqlite", "_other"),
    inspect.replace("4294967296", "0")]) {
    assert.throws(() => assertIsolatedStack(options, () => bad));
  }
});
