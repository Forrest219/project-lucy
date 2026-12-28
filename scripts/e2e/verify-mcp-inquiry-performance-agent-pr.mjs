// Offline re-evaluation of a complete PR receipt. This does not confer
// acceptance, authenticate the host, or replace the separate service audit.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { computeFingerprints, loadQuestionBank, loadScenarioContract, parseCli, selectScenarios }
  from "./run-mcp-inquiry-performance.mjs";
import { createDemoAgentJudge, inspectReceipts, firstVerifiedQuery, originalProtocol, protocolDigest }
  from "./lib/mcp-inquiry-performance-agent-oracle.mjs";
import { judgeAbsolute } from "./lib/mcp-inquiry-performance.mjs";

import { businessDigest, verifyBusinessProfile, verifyBusinessTurn, attributeTurn } from "./lib/mcp-inquiry-performance-business.mjs";
import { readinessVersion, checkReadiness, matchesHostClock } from "./lib/mcp-inquiry-performance-readiness.mjs";

const sha = x => "sha256:" + createHash("sha256").update(x).digest("hex");
import { createScopedJudge, scopedFirstQuery, checkVersion, scopeVersion as inventoryVersion } from "./lib/mcp-inquiry-performance-scope.mjs";

const raw = readFileSync(process.argv[2]);
const { result, protocolDigest: digest, fingerprints, traces, readinessVersion: mode, scopeVersion } = JSON.parse(raw);
const scoped = checkVersion(scopeVersion, traces);
if (scoped) assert.equal(digest, businessDigest);
assert.ok(mode === undefined || mode === readinessVersion);
const { options } = parseCli(["--trigger", "pr"]);
const questionBank = loadQuestionBank(options.questionBankPath);
const contract = loadScenarioContract(options.contractPath);
const expected = computeFingerprints({ contractPath: options.contractPath, questionBankPath: options.questionBankPath, questionBank });
const fixture = sha(readFileSync(new URL("../../examples/docker-demo/mysql/01-init.sql", import.meta.url)));
const original = digest === sha(originalProtocol);
assert.ok(original || digest === protocolDigest || digest === businessDigest);
if (digest === businessDigest) assert.equal(mode, readinessVersion);
verifyBusinessProfile(traces, digest, result);
for (const key of ["questionSetDigest", "contractDigest", "budgetDigest"]) assert.equal(fingerprints[key], expected[key]);
assert.equal(fingerprints.configDigest, sha(JSON.stringify([expected.configDigest, digest, "P1-54-pair", ...(mode ? [mode] : []), ...(scoped ? [scopeVersion] : [])])));
if (!original || fingerprints.fixtureDigest) assert.equal(fingerprints.fixtureDigest, fixture);
const scenarios = selectScenarios({ contract, trigger: "pr" }).scenarios.filter(s => s.lane.includes("agent"));
const checkResult = scoped ? scopedFirstQuery : firstVerifiedQuery;
const judge = scoped ? createScopedJudge(scopeVersion) : createDemoAgentJudge(), groups = [], turns = [], sessions = new Set();
assert.equal(scenarios.length, 5);
assert.equal(result.attempts.length, 15);
assert.equal(traces.length, 33);
assert.equal(new Set(result.attempts.map(a => a.attemptId)).size, 15);
for (const s of scenarios) {
  const testCase = questionBank.cases.find(c => c.id === s.questionRef);
  const instances = result.attempts.filter(a => a.scenarioId === s.scenarioId);
  assert.equal(instances.length, 3);
  const samples = [];
  for (const a of instances) {
    assert.equal(a.caseId, testCase.id);
    assert.equal(a.runId, result.runId);
    assert.equal(a.turns.length, testCase.turns.length);
    const session = a.turns[0].sessionId;
    if (mode) assert.equal(a.firstTokenMs, a.turns[0].firstTokenMs);
    let ok = !!session && !sessions.has(session) && !a.blocked && !a.hardLimitExceeded &&
      ["correct", "wrong_answer", "missing_evidence"].includes(a.outcome) &&
      (!a.errorClass || ["oracle_unverified", "wrong_answer"].includes(a.errorClass));
    sessions.add(session);
    for (const [index, t] of a.turns.entries()) {
      const matched = traces.filter(v => v.attemptId === a.attemptId && v.turnIndex === index);
      assert.equal(matched.length, 1);
      const [trace] = matched;
      assert.equal(t.turnIndex, index);
      assert.equal(t.text, testCase.turns[index].text);
      if (digest === businessDigest) verifyBusinessTurn(trace.events[0], t.text, index);
      assert.equal(t.finalAnswer, trace.finalAnswer);
      assert.equal(t.oracleVerdict, trace.verdict.verdict);
      assert.equal(t.oracleReason, trace.verdict.reason);
      const sessionValid = !!session && trace.sameHostSession && t.sessionId === session;
      const hostOk = t.ok && !t.timedOut && t.exitCode === 0 && !!t.model &&
        result.modelFingerprint === "model:" + t.model;
      const integrity = sessionValid && hostOk && (!mode || matchesHostClock(trace.events, t, a.toolTrace)) &&
        Number.isFinite(t.turnWallClockMs) &&
        Number.isFinite(t.finalAnswerMs) && t.turnWallClockMs <= 120000 &&
        t.finalAnswerMs >= 0 && t.finalAnswerMs <= t.turnWallClockMs;
      const ready = !mode || checkReadiness(trace.events, t.sessionId, t.questionStartedAt, t.turnWallClockMs);
      const v = (scoped || ready) ? judge({ ...trace, testCase, sameHostSession: sessionValid,
        hostOk, ready, startedAt: t.questionStartedAt, duration: t.turnWallClockMs, answerMs: t.finalAnswerMs }) : { verdict: "unknown", reason: "discovery_unverified" };
      if (scoped) assert.deepEqual(v, trace.verdict);
      const { events } = trace;
      const receipts = inspectReceipts(events);
      const first = events.find(event => event.type === "tool_result" &&
        checkResult({ testCase, turnIndex: index, events, event }));
      const firstMs = first ? first.atMs - t.questionStartedAt : null;
      const calculated = testCase.id === "QB-FOLLOW-01" && index === 2;
      const clockValid = calculated || (Number.isFinite(firstMs) && firstMs >= 0 && firstMs <= t.finalAnswerMs);
      if (!original && index === 0 && first) assert.equal(a.firstCorrectResultMs, firstMs);
      if (scoped && v.axes.performance === "PASS") assert(integrity && clockValid);
      if (v.verdict !== "correct" || !integrity || !clockValid) ok = false;
      const listed = events.find(e => e.type === "discovery")?.listed;
      turns.push({
        attempt: a.attemptId, scenario: s.scenarioId, index, sessionValid, integrity, clockValid,
        names: events.filter(e => e.type === "tool").map(e => e.name),
        results: events.filter(e => e.type === "tool_result").length, pairing: receipts.reason,
        discovery: mode ? { verified: ready, status: events.find(e=>e.type==="discovery")?.status ?? "missing" } : null,
        ordersRead: receipts.schemas.includes("superstore_orders"),
        ms: t.turnWallClockMs, firstTokenMs: t.firstTokenMs, firstCorrectResultMs: firstMs, answerMs: t.finalAnswerMs,
        answerDigest: sha(t.finalAnswer), traceDigest: sha(JSON.stringify(events)),
        first: t.oracleReason, check: v.verdict, reason: v.reason,
        ...(scoped ? { axes: v.axes } : {}),
        ...(scopeVersion === inventoryVersion ? {
          listedCount: Array.isArray(listed) ? listed.length : 0,
          unlistedCalls: events.filter(e => e.type === "tool" && !(Array.isArray(listed) && listed.includes(e.name))).length
        } : {}),
        observation: attributeTurn({events, ready: mode ? ready : false, integrity, reason: v.reason})
      });
    }
    if (ok) samples.push(a.turns.at(-1).finalAnswerMs);
  }
  const absolute = judgeAbsolute({
    tier: "pr", lane: "agent", ownerBudgetClass: s.ownerBudgetClass, budgetClass: s.budgetClass,
    cacheState: s.cacheState, latencies: samples, turns: instances,
    firstTokenSamples: instances.map(a => a.firstTokenMs).filter(Number.isFinite)
  });
  groups.push({
    id: s.scenarioId, verified: samples.length, complete: samples.length === 3,
    absolute: absolute.verdict, median: absolute.summary.medianMs,
    prior: result.scenarios.find(q => q.scenarioId === s.scenarioId).verdict
  });
}
console.log(JSON.stringify({
  scopeVersion, runId: result.runId, sourceDigest: sha(raw), protocolDigest: digest, fingerprints, independentFixtureDigest: fixture,
  host: result.clientFingerprint, model: result.modelFingerprint, firstVerdict: result.status, groups, turns
}, null, 2));
if (result.status !== "PASS" || groups.some(g => !g.complete || g.absolute !== "PASS" || (scoped && g.prior !== "PASS"))) process.exitCode = 1;
