/**
 * P1-A2 — formal Agent lane wiring: per-attempt in-memory history, formal
 * oracle and role binding.
 *
 * Everything here is offline: the host turn runner, detection and clock are
 * injected. History inputs/results never enter attempt evidence or logs.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { runAgentPerformanceJourneys } from "../lib/mcp-inquiry-performance-agent.mjs";
import { parseCli, runSoakLongFollowLane } from "../run-mcp-inquiry-performance.mjs";
import {
  buildFormalRoster,
  formalAgentOracle,
  formalRoleForCase,
  parseFormalHostEvent,
  runFormalPerformance
} from "../run-mcp-inquiry-performance-formal.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const CONTRACT_PATH = path.join(REPO_ROOT, "scripts/e2e/contracts/mcp-inquiry-performance.yaml");
const QUESTION_BANK_PATH = path.join(REPO_ROOT, "scripts/e2e/contracts/mcp-upgrade-journeys.yaml");
const QUESTION_BANK = parse(readFileSync(QUESTION_BANK_PATH, "utf8"));
const realCase = (id) => QUESTION_BANK.cases.find(({ id: caseId }) => caseId === id);

const tmpRoots = [];
after(() => {
  for (const dir of tmpRoots) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function tmpWorkDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lucy-mip-agent-wire-"));
  tmpRoots.push(dir);
  return dir;
}

function readyDetection() {
  const mod = {
    product: "fake-agent",
    transport: "cli",
    credentialEnv: [],
    supportsContinuation: true,
    probe() {
      return { status: "ready", reasons: [], binaryPath: "/tmp/fake-agent", version: "1.2.3", model: "fake-model-1" };
    },
    prepare({ workDir }) {
      return { env: {}, files: [], workDir };
    },
    buildInvocation({ question }) {
      return { command: "/tmp/fake-agent", args: [question], cwd: "/tmp", env: {} };
    },
    parseResult() {
      return { finalAnswer: "ok", model: "fake-model-1", sessionId: "sess-1", ok: true };
    }
  };
  const probe = mod.probe();
  const candidate = { id: "fake-cli", detect: "true", adapter: "fake/adapter.mjs", multiTurn: true };
  return {
    version: 1,
    candidates: [],
    ready: [{
      id: "fake-cli",
      candidate,
      status: "ready",
      reasons: [],
      reselect: false,
      detect: { ok: true, detail: "ok" },
      probe,
      adapter: { mod, file: "fake/adapter.mjs", digest: "sha256:fake" },
      clientFingerprint: "client:fake-cli|adapter:fake/adapter.mjs|version:1.2.3",
      modelFingerprint: "model:fake-model-1",
      authHint: "test"
    }]
  };
}

function singleCase(over = {}) {
  return {
    id: "QB-BIZ-01",
    turns: [{ text: "查询 superstore_orders 的订单数和销售总额。" }],
    agentRequirements: { publicMcp: true, sameSession: false },
    identities: [{ id: "allow_readonly", role: "demo_readonly" }],
    oracle: {
      kind: "exact",
      ref: "baseline:demo-mysql.superstore_orders.gold",
      expect: { order_count: 1000, total_sales: 1459476.0953 }
    },
    budgetClass: "simple-metric",
    ...over
  };
}

function scenarioDoc(over = {}) {
  return {
    scenarioId: "SIMPLE_WARM",
    family: "simple-single-table",
    questionRef: "QB-BIZ-01",
    lane: "agent+mcp",
    budgetClass: "simple",
    ownerBudgetClass: "simple-metric",
    cacheState: "warm",
    concurrencyGroup: "single",
    sampleFloors: { pr: { mcp: 20, agent: 3 }, formal: { mcp: 100, agent: 20 } },
    oracleRef: "baseline:demo-mysql.superstore_orders.gold",
    ...over
  };
}

function turnResult(finalAnswer, events, over = {}) {
  return {
    ok: true,
    finalAnswer,
    sessionId: "sess-1",
    model: "fake-model-1",
    exitCode: 0,
    timedOut: false,
    events,
    finalAnswerAt: 200,
    providerReceipt: null,
    ...over
  };
}

async function runLane({
  caseDoc = singleCase(),
  scenarioOver = {},
  runTurn,
  oracleChecker,
  roleForCase,
  samples = 1,
  identities = [{ identityId: "uat_perf_001", role: "lucy_admin" }]
}) {
  let tick = 0;
  return runAgentPerformanceJourneys({
    contract: { kind: "mcp-inquiry-performance-contract", schemaVersion: 1, scenarios: [scenarioDoc(scenarioOver)] },
    questionBank: { kind: "mcp-upgrade-question-bank", questionBankId: "fixture", version: 1, cases: [caseDoc] },
    selectedClientId: "fake-cli",
    runId: "run-wire",
    environment: "docker-local",
    environmentFingerprint: "env-fp-1",
    digests: { questionSetDigest: "qs", configDigest: "cfg", fixtureDigest: "fx", budgetDigest: "bg" },
    token: "fixture-token",
    workDir: tmpWorkDir(),
    samplesPerScenario: samples,
    identities,
    roleForCase,
    deps: {
      detection: readyDetection(),
      now: () => {
        tick += 10;
        return tick;
      },
      utcNow: () => "2026-12-27T00:00:00.000Z",
      runTurn,
      oracleChecker: oracleChecker ?? (() => ({ verdict: "correct", reason: "mock" })),
      auditLookup: () => ({ reconciled: true, failedCallsThisTurn: 0 })
    }
  });
}

function simpleCorrectTurn(finalAnswer = "订单数是 1000，销售总额是 1459476.0953 元。") {
  return async () => turnResult(finalAnswer, [
    { atMs: 100, type: "content", text: finalAnswer },
    { atMs: 200, type: "final", text: finalAnswer }
  ]);
}

describe("P1-A2 formal agent wire", () => {
  test("history pairs successful query tool results by id and unwraps payloads without leaking evidence", async () => {
    const finalAnswer = "订单数是 1000，销售总额是 1459476.0953 元。";
    const captured = [];
    const events = [
      { atMs: 10, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "q1",
        input: { connectionId: "demo-mysql", measures: ["order_count"] } },
      { atMs: 11, type: "tool", name: "mcp__lucy__catalog_list", hostToolId: "cat1", input: { kind: "catalog" } },
      { atMs: 12, type: "tool", name: "Read", hostToolId: "local1", input: { file: "x" } },
      { atMs: 13, type: "tool", name: "lucy_query", hostToolId: "q2", input: { query: "failed" } },
      { atMs: 14, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "q3",
        input: { connectionId: "demo-mysql", measures: ["total_sales"] } },
      { atMs: 20, type: "tool_result", hostToolId: "cat1", result: "catalog-body" },
      { atMs: 21, type: "tool_result", hostToolId: "local1", result: "local-body" },
      { atMs: 22, type: "tool_result", hostToolId: "q1", result: [{
        type: "text",
        text: JSON.stringify({
          data: { connectionId: "demo-mysql", headers: ["order_count", "note"], rows: [[1000, "SECRET-ROW-VALUE"]] }
        })
      }] },
      { atMs: 23, type: "tool_result", hostToolId: "q2", isError: true, result: "boom" },
      { atMs: 24, type: "tool_result", hostToolId: "q3",
        result: JSON.stringify({ headers: ["total_sales"], rows: [[1459476.0953]], connectionId: "demo-mysql" }) },
      { atMs: 25, type: "tool_result", hostToolId: "unpaired", result: JSON.stringify({ rows: [[1]] }) }
    ];
    const result = await runLane({
      runTurn: async () => turnResult(finalAnswer, events),
      oracleChecker: (input) => {
        captured.push(input);
        return { verdict: "correct", reason: "mock" };
      }
    });

    assert.equal(captured.length, 1);
    const history = captured[0].history;
    assert.equal(history.length, 1);
    assert.equal(history[0].finalAnswer, finalAnswer);
    assert.equal(history[0].toolResultCount, 2);
    assert.equal(history[0].queries.length, 2);
    assert.deepEqual(history[0].queries[0].input, { connectionId: "demo-mysql", measures: ["order_count"] });
    assert.deepEqual(history[0].queries[0].payload, {
      connectionId: "demo-mysql",
      headers: ["order_count", "note"],
      rows: [[1000, "SECRET-ROW-VALUE"]]
    });
    assert.deepEqual(history[0].queries[1].input, { connectionId: "demo-mysql", measures: ["total_sales"] });
    assert.deepEqual(history[0].queries[1].payload, {
      headers: ["total_sales"],
      rows: [[1459476.0953]],
      connectionId: "demo-mysql"
    });
    // Result bodies and history stay in memory: never added to evidence.
    assert.equal("history" in result.attempts[0], false);
    for (const record of result.attempts[0].turnRecords ?? []) {
      assert.equal("history" in record, false);
    }
    assert.equal(JSON.stringify(result.attempts).includes("SECRET-ROW-VALUE"), false);
  });

  test("history is local to each attempt and never crosses attempts", async () => {
    const histories = new Map();
    const result = await runLane({
      samples: 2,
      runTurn: async (args) => {
        const attemptId = String(args.attemptId);
        return turnResult(`answer:${attemptId}`, [
          { atMs: 10, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: `call-${attemptId}`,
            input: { marker: attemptId } },
          { atMs: 20, type: "tool_result", hostToolId: `call-${attemptId}`,
            result: JSON.stringify({ data: { headers: ["attempt"], rows: [[attemptId]] } }) }
        ]);
      },
      oracleChecker: ({ finalAnswer, history }) => {
        histories.set(finalAnswer, history);
        return { verdict: "correct", reason: "mock" };
      }
    });
    assert.equal(result.attempts.length, 2);
    assert.equal(histories.size, 2);
    const attemptIds = [];
    for (const [answer, history] of histories) {
      const attemptId = answer.slice("answer:".length);
      attemptIds.push(attemptId);
      assert.equal(history.length, 1);
      assert.equal(history[0].toolResultCount, 1);
      assert.deepEqual(history[0].queries[0].input, { marker: attemptId });
      assert.deepEqual(history[0].queries[0].payload, { headers: ["attempt"], rows: [[attemptId]] });
    }
    assert.notEqual(attemptIds[0], attemptIds[1]);
    for (const [answer, history] of histories) {
      const own = answer.slice("answer:".length);
      const other = attemptIds.find((id) => id !== own);
      assert.equal(JSON.stringify(history).includes(other), false);
    }
  });

  test("cross-turn history requires proven same-session continuation", async () => {
    const followCase = {
      ...singleCase(),
      id: "QB-FOLLOW-01",
      turns: [{ text: "查询 2025 年 11 月订单销售额" }, { text: "那 12 月呢？" }],
      agentRequirements: { publicMcp: true, sameSession: true },
      budgetClass: "follow-up"
    };
    const followScenario = {
      scenarioId: "FOLLOW_WARM",
      family: "follow-up",
      questionRef: "QB-FOLLOW-01",
      sameSession: true,
      ownerBudgetClass: "follow-up"
    };

    const withoutSessionCalls = [];
    const withoutSession = await runLane({
      caseDoc: followCase,
      scenarioOver: followScenario,
      runTurn: async (args) => turnResult(`回答${args.turnIndex}`, [
        { atMs: 10, type: "tool", name: "lucy_query", hostToolId: `call-${args.turnIndex}`,
          input: { turn: args.turnIndex } },
        { atMs: 20, type: "tool_result", hostToolId: `call-${args.turnIndex}`,
          result: JSON.stringify({ headers: ["turn"], rows: [[args.turnIndex]] }) }
      ], { sessionId: null }),
      oracleChecker: (input) => {
        withoutSessionCalls.push(input);
        return { verdict: "correct", reason: "mock" };
      }
    });
    assert.equal(withoutSessionCalls.length, 2);
    assert.equal(withoutSessionCalls[1].turnIndex, 1);
    assert.equal(withoutSessionCalls[0].history.length, 1);
    assert.equal(withoutSessionCalls[1].history.length, 1);
    assert.deepEqual(withoutSessionCalls[1].history[0].queries.map((q) => q.input), [{ turn: 1 }]);
    // A required follow-up without host session receipts fails the attempt.
    assert.equal(withoutSession.attempts[0].errorClass, "session_broken");

    const withSessionCalls = [];
    const withSession = await runLane({
      caseDoc: followCase,
      scenarioOver: followScenario,
      runTurn: async (args) => turnResult(`回答${args.turnIndex}`, [
        { atMs: 10, type: "tool", name: "lucy_query", hostToolId: `call-${args.turnIndex}`,
          input: { turn: args.turnIndex } },
        { atMs: 20, type: "tool_result", hostToolId: `call-${args.turnIndex}`,
          result: JSON.stringify({ headers: ["turn"], rows: [[args.turnIndex]] }) }
      ], { sessionId: "sess-shared" }),
      oracleChecker: (input) => {
        withSessionCalls.push(input);
        return { verdict: "correct", reason: "mock" };
      }
    });
    assert.equal(withSessionCalls.length, 2);
    assert.equal(withSessionCalls[0].history.length, 1);
    assert.equal(withSessionCalls[1].history.length, 2);
    assert.deepEqual(withSessionCalls[1].history[0].queries.map((q) => q.input), [{ turn: 0 }]);
    assert.deepEqual(withSessionCalls[1].history[1].queries.map((q) => q.input), [{ turn: 1 }]);
    assert.deepEqual(withSession.attempts[0].turns.map((t) => t.sessionId), ["sess-shared", "sess-shared"]);
  });

  test("required follow-up rejects a missing or switched receipt and never borrows an old id", async () => {
    const followCase = {
      ...singleCase(),
      id: "QB-FOLLOW-01",
      turns: [{ text: "第一轮" }, { text: "第二轮" }, { text: "第三轮" }],
      agentRequirements: { publicMcp: true, sameSession: true },
      budgetClass: "follow-up"
    };
    const followScenario = {
      scenarioId: "FOLLOW_WARM",
      family: "follow-up",
      questionRef: "QB-FOLLOW-01",
      sameSession: true,
      ownerBudgetClass: "follow-up"
    };
    const receipts = ["sess-shared", null, "sess-shared"];
    const seenArgs = [];
    const missing = await runLane({
      caseDoc: followCase,
      scenarioOver: followScenario,
      runTurn: async (args) => {
        seenArgs.push({ turnIndex: args.turnIndex, sessionId: args.sessionId, continueSession: args.continueSession });
        return turnResult(`回答${args.turnIndex}`, [], { sessionId: receipts[args.turnIndex] });
      }
    });
    assert.equal(missing.attempts[0].errorClass, "session_broken");
    assert.deepEqual(missing.attempts[0].turns.map((t) => t.sessionId), ["sess-shared", null, "sess-shared"]);
    assert.equal(seenArgs[2].sessionId, null);
    assert.equal(seenArgs[2].continueSession, false);

    const switched = await runLane({
      caseDoc: followCase,
      scenarioOver: followScenario,
      runTurn: async (args) => turnResult(`回答${args.turnIndex}`, [], {
        sessionId: args.turnIndex === 0 ? "sess-A" : args.turnIndex === 1 ? "sess-B" : "sess-A"
      })
    });
    assert.equal(switched.attempts[0].errorClass, "session_broken");
    assert.deepEqual(switched.attempts[0].turns.map((t) => t.sessionId), ["sess-A", "sess-B", "sess-A"]);
  });

  test("history only keeps successful unambiguous queries with valid headers and rows", async () => {
    const captured = [];
    const events = [
      { atMs: 1, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "ok", input: { q: "ok" } },
      { atMs: 2, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "nested", input: { q: "nested" } },
      { atMs: 3, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "nested2", input: { q: "nested2" } },
      { atMs: 4, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "empty", input: { q: "empty" } },
      { atMs: 5, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "noheaders", input: { q: "noheaders" } },
      { atMs: 6, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "dup", input: { q: "dup" } },
      { atMs: 7, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "dupCall", input: { q: "dupCall1" } },
      { atMs: 8, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "dupCall", input: { q: "dupCall2" } },
      { atMs: 9, type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "mismatch", input: { q: "mismatch" } },
      { atMs: 10, type: "tool_result", hostToolId: "ok",
        result: JSON.stringify({ headers: ["a"], rows: [[1]] }) },
      { atMs: 11, type: "tool_result", hostToolId: "nested",
        result: [{ type: "text", text: JSON.stringify({ isError: true, headers: ["a"], rows: [[1]] }) }] },
      { atMs: 12, type: "tool_result", hostToolId: "nested2",
        result: JSON.stringify({ data: { is_error: true, headers: ["a"], rows: [[1]] } }) },
      { atMs: 13, type: "tool_result", hostToolId: "empty",
        result: JSON.stringify({ headers: ["a"], rows: [] }) },
      { atMs: 14, type: "tool_result", hostToolId: "noheaders",
        result: JSON.stringify({ rows: [[1]] }) },
      { atMs: 15, type: "tool_result", hostToolId: "dup",
        result: JSON.stringify({ headers: ["a"], rows: [[1]] }) },
      { atMs: 16, type: "tool_result", hostToolId: "dup",
        result: JSON.stringify({ headers: ["a"], rows: [[2]] }) },
      { atMs: 17, type: "tool_result", hostToolId: "dupCall",
        result: JSON.stringify({ headers: ["a"], rows: [[1]] }) },
      { atMs: 18, type: "tool_result", hostToolId: "other-id",
        result: JSON.stringify({ headers: ["a"], rows: [[1]] }) }
    ];
    await runLane({
      runTurn: async () => turnResult("ok", events),
      oracleChecker: (input) => {
        captured.push(input);
        return { verdict: "correct", reason: "mock" };
      }
    });
    const history = captured[0].history;
    assert.equal(history[0].toolResultCount, 1);
    assert.equal(history[0].queries.length, 1);
    assert.deepEqual(history[0].queries[0].input, { q: "ok" });
    assert.deepEqual(history[0].queries[0].payload, { headers: ["a"], rows: [[1]] });
  });

  test("single-concurrency roleClass prefers roleForCase over identities[0]", async () => {
    const mapped = await runLane({
      roleForCase: () => "uat_compat_readonly_mysql",
      runTurn: simpleCorrectTurn()
    });
    assert.equal(mapped.attempts[0].roleClass, "uat_compat_readonly_mysql");
    assert.equal(mapped.scenarios[0].roleClass, "uat_compat_readonly_mysql");

    const fallback = await runLane({ runTurn: simpleCorrectTurn() });
    assert.equal(fallback.attempts[0].roleClass, "lucy_admin");
    assert.equal(fallback.scenarios[0].roleClass, "lucy_admin");

    assert.equal(
      formalRoleForCase({ id: "QB-BIZ-02a", identities: [{ id: "allow_readonly", tokenRef: "env:COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }] }),
      "uat_compat_readonly_mysql"
    );
    assert.equal(
      formalRoleForCase({ id: "QB-BIZ-01", identities: [{ id: "allow_readonly", role: "demo_readonly", tokenRef: "env:COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }] }),
      "uat_compat_business_mysql"
    );
    assert.equal(
      formalRoleForCase({ identities: [{ id: "dual", tokenRef: "env:COMPAT_TOKEN_DUAL_CONN" }] }),
      "unknown"
    );
  });

  test("formal entry passes roleForCase and the reusable formal oracle", async () => {
    const compat = {
      COMPAT_TOKEN_READONLY: "fixture-compat-distinct",
      COMPAT_TOKEN_BUSINESS: "fixture-business-distinct"
    };
    const perf = { tokens: {}, identities: [] };
    for (let index = 1; index <= 50; index += 1) {
      const identityId = `uat_perf_${String(index).padStart(3, "0")}`;
      const role = index < 3 ? "lucy_admin" : index === 50 ? "lucy_ops_reader" : index % 2 ? "uat_perf_role_a" : "uat_perf_role_b";
      perf.tokens[identityId] = `fixture-${index}`;
      perf.identities.push({ identityId, role });
    }
    const roster = buildFormalRoster(perf, compat);
    const contract = parse(readFileSync(CONTRACT_PATH, "utf8"));
    const options = parseCli(["--trigger", "nightly"]).options;
    let agentReceived = null;
    await runFormalPerformance({
      runId: "mip-formal-wire",
      contract,
      questionBank: QUESTION_BANK,
      options,
      baseline: null,
      host: {},
      roster,
      compat,
      executor: { turnExecutor: () => assert.fail("no second host call during reuse") },
      fingerprints: { environmentFingerprint: "formal-fixture" },
      candidateFingerprint: "fixture",
      env: { MIP_HOST_CONCURRENCY: "50", MIP_SCALE_PROFILE_SATISFIED: "1" }
    }, {
      async runMcp() {
        return { attempts: [], status: "SEED_ONLY", reasons: [] };
      },
      async runAgent(received) {
        agentReceived = received;
        return {
          attempts: [{ lane: "agent", scenarioId: "SIMPLE_WARM", attemptId: "a1" }],
          status: "PASS",
          reasons: [],
          judgeInput: { groups: [] }
        };
      },
      async runPressure(received, deps) {
        if (received.trigger === "soak") {
          return {
            status: "SEED_ONLY",
            reasons: [],
            soak: {
              chains: deps.chainOptions.instances.map((instance) => ({
                ...instance,
                packDigest: deps.chainOptions.expectedPackDigest,
                processId: 10,
                hostSessionId: `session-${instance.identityId}`,
                turns: Array.from({ length: 21 }, (_, turnIndex) => ({
                  turnIndex: turnIndex + 1,
                  processId: 10,
                  hostSessionId: `session-${instance.identityId}`,
                  wallClockMs: 1000,
                  outcome: "correct",
                  budgetClass: "simple"
                }))
              }))
            }
          };
        }
        return runSoakLongFollowLane(received, deps);
      }
    });
    assert.equal(agentReceived.roleForCase, formalRoleForCase);
    assert.equal(agentReceived.roleForCase(realCase("QB-BIZ-01")), "uat_compat_business_mysql");
    assert.equal(agentReceived.tokenForCase(realCase("QB-BIZ-01")), compat.COMPAT_TOKEN_BUSINESS);
    assert.equal(agentReceived.roleForCase(realCase("QB-BIZ-02a")), "uat_compat_readonly_mysql");
    assert.equal(agentReceived.tokenForCase(realCase("QB-BIZ-02a")), compat.COMPAT_TOKEN_READONLY);
    for (const id of ["QB-BIZ-01", "QB-FOLLOW-01", "QB-FOLLOW-02", "QB-FOLLOW-03", "QB-JOIN-01"]) {
      assert.equal(agentReceived.tokenForCase(realCase(id)), compat.COMPAT_TOKEN_BUSINESS, id);
      assert.equal(agentReceived.roleForCase(realCase(id)), "uat_compat_business_mysql", id);
    }
    // Concurrency keeps the seeded 50-identity pool tokens, not the single token.
    assert.equal(typeof agentReceived.tokenForIdentity, "function");
    assert.equal(agentReceived.tokenForIdentity("uat_perf_001"), roster.tokens.uat_perf_001);
    assert.notEqual(agentReceived.tokenForIdentity("uat_perf_001"), compat.COMPAT_TOKEN_BUSINESS);
    const oracle = agentReceived.deps.oracleChecker;
    assert.equal(typeof oracle, "function");
    assert.equal(
      oracle({
        testCase: realCase("QB-BIZ-01"),
        turnIndex: 0,
        finalAnswer: "订单数 1000，销售总额 1459476.0953 元",
        toolResults: ["tool-payload"],
        history: [{ finalAnswer: "", queries: [], toolResultCount: 0 }]
      }).verdict,
      "correct"
    );
  });

  test("parseFormalHostEvent keeps tool input and receipt ids while preserving compatibility", () => {
    assert.deepEqual(parseFormalHostEvent(JSON.stringify({ type: "assistant", message: { content: [
      { type: "tool_use", name: "mcp__lucy__data_query_run", id: "one", input: { connectionId: "demo-mysql" } },
      { type: "tool_use", name: "mcp__lucy__lucy_query", id: "two" },
      { type: "tool_use", name: "Read", id: "local", input: { file: "x" } }
    ] } })), [
      { type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "one", input: { connectionId: "demo-mysql" } },
      { type: "tool", name: "mcp__lucy__lucy_query", hostToolId: "two" }
    ]);
    assert.deepEqual(parseFormalHostEvent(JSON.stringify({ type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "one", content: "fixture result", is_error: false },
      { type: "tool_result", tool_use_id: "bad", is_error: true, content: "failed result" },
      { type: "tool_result", tool_use_id: "empty", is_error: true }
    ] } })), [
      { type: "tool_result", hostToolId: "one", result: "fixture result", isError: false },
      { type: "tool_result", hostToolId: "bad", result: "failed result", isError: true }
    ]);
  });

  test("formalAgentOracle: non-applicable keeps old rules, non-answer is wrong, follow-ups need session proof", () => {
    const bizCase = realCase("QB-BIZ-01");
    const followCase = realCase("QB-FOLLOW-01");

    // Non-applicable exact case keeps the original turn oracle.
    assert.equal(
      formalAgentOracle({
        testCase: bizCase,
        turnIndex: 0,
        finalAnswer: "订单数 1000，销售总额 1459476.0953 元。",
        toolResults: ["tool-payload"],
        history: [{ finalAnswer: "", queries: [], toolResultCount: 0 }]
      }).verdict,
      "correct"
    );
    assert.equal(
      formalAgentOracle({
        testCase: bizCase,
        turnIndex: 0,
        finalAnswer: "订单数 999，销售总额 1 元。",
        toolResults: ["tool-payload"],
        history: [{ finalAnswer: "", queries: [], toolResultCount: 0 }]
      }).verdict,
      "wrong"
    );

    // No truth / no machine-checkable oracle stays unknown, never correct.
    assert.equal(formalAgentOracle({ testCase: null, turnIndex: 0, finalAnswer: "任何回答", toolResults: [] }).verdict, "unknown");
    assert.equal(
      formalAgentOracle({
        testCase: { ...bizCase, oracle: { kind: "independent-query", ref: "sql:demo-mysql.unlisted-case" } },
        turnIndex: 0,
        finalAnswer: "看起来是 1000",
        toolResults: ["tool-payload"],
        history: [{ finalAnswer: "", queries: [], toolResultCount: 0 }]
      }).verdict,
      "unknown"
    );

    // Positive business question with an explicit "no data" non-answer is never masked as unknown.
    assert.equal(
      formalAgentOracle({
        testCase: realCase("QB-BIZ-02a"),
        turnIndex: 0,
        finalAnswer: "很抱歉，三轮都没拿到数据。",
        toolResults: ["tool-payload"],
        history: [{ finalAnswer: "", queries: [], toolResultCount: 0 }]
      }).verdict,
      "wrong"
    );

    // "三轮都拿到" is a positive statement, not a negation.
    assert.notEqual(
      formalAgentOracle({
        testCase: bizCase,
        turnIndex: 0,
        finalAnswer: "三轮都拿到数据：订单数 1000，销售总额 1459476.0953 元。",
        toolResults: ["tool-payload"],
        history: [{ finalAnswer: "", queries: [], toolResultCount: 0 }]
      }).verdict,
      "wrong"
    );
    // An initial no-data report followed by a recovered concrete answer is not forced wrong.
    assert.notEqual(
      formalAgentOracle({
        testCase: bizCase,
        turnIndex: 0,
        finalAnswer: "前两轮没有查询到数据，但第三轮重试后成功拿到订单数 1000，销售总额 1459476.0953 元。",
        toolResults: ["tool-payload"],
        history: [{ finalAnswer: "", queries: [], toolResultCount: 0 }]
      }).verdict,
      "wrong"
    );

    // A follow-up without same-session history proof cannot pass.
    assert.equal(
      formalAgentOracle({
        testCase: followCase,
        turnIndex: 1,
        finalAnswer: "2025 年 12 月销售额 1000",
        toolResults: ["tool-payload"],
        history: []
      }).verdict,
      "wrong"
    );
    assert.equal(
      formalAgentOracle({
        testCase: followCase,
        turnIndex: 1,
        finalAnswer: "2025 年 12 月销售额 1000",
        toolResults: ["tool-payload"],
        history: [{ finalAnswer: "上轮回答", queries: [], toolResultCount: 0 }]
      }).verdict,
      "wrong"
    );
  });
});
