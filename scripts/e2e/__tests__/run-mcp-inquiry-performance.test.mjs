/**
 * P1-78 Task 3 — deterministic Public MCP performance runner tests.
 *
 * Spec: docs/specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md
 *   (D2 dual lane, D3 full denominator, D4 timing, D5 scenario isolation,
 *    D11 trigger tiers, D15 fail closed, D16 legal control, §4.2 timing,
 *    §4.3 attempt fields, §5.3 concurrency, §6.1 evidence layout)
 * Plan: docs/plans/lucy-20261123-mcp-inquiry-performance-baseline-plan.md Task 3
 *
 * Everything runs offline: the MCP transport and the monotonic clock are
 * injected. No real Public MCP connection, no Docker, no performance run.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";
import { simulatedPressure } from "./helpers/mcp-inquiry-performance-pressure.mjs";
import { redactEvidence } from "../lib/mcp-inquiry-performance-evidence.mjs";
import { prepareOpsControl, reconcileOpsJourney } from "../lib/mcp-inquiry-performance-ops-oracle.mjs";
import { loadPrBaseline, PR_BASELINES, checkPrSample } from "../../uat/lib/mcp-inquiry-performance-pr-baseline.mjs";
import {
  confirmPrRelativeRegression,
  MipRelativeRegressionError,
  validateMipRun,
  runWithSentinel
} from "../../uat/mcp-inquiry-performance-uat.mjs";

import {
  ATTEMPT_REQUIRED_FIELDS,
  buildAttemptRecord,
  checkOracleAgainstResult,
  createInFlightTracker,
  createPerformanceMcpClient,
  runMcpPerformanceJourney,
  summarizeRoleFairness
} from "../lib/mcp-inquiry-performance-client.mjs";
import {
  FORBIDDEN_FLAGS,
  NOT_WIRED_TRIGGERS,
  TRIGGER_DISPATCH,
  USAGE,
  buildSoakLanePlan,
  comparePressureLane,
  verifyPressureEvidence,
  verifyMcpConcurrency,
  formatDryRunReport,
  parseCli,
  resolveScenarioPlan,
  runDryRun,
  runMcpInquiryPerformance,
  runnerSummary,
  selectScenarios,
  sha256FileDigest,
  validateAttemptRecord,
  writeAttemptsNdjson
} from "../run-mcp-inquiry-performance.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const CONTRACT_PATH = path.join(REPO_ROOT, "scripts/e2e/contracts/mcp-inquiry-performance.yaml");
const QUESTION_BANK_PATH = path.join(REPO_ROOT, "scripts/e2e/contracts/mcp-upgrade-journeys.yaml");
const RUNNER_PATH = path.join(REPO_ROOT, "scripts/e2e/run-mcp-inquiry-performance.mjs");

const ALL_TOOLS = [
  "lucy_catalog",
  "lucy_query",
  "lucy_begin_question",
  "lucy_continue_question"
];
const NO_QUERY_TOOLS = ["lucy_catalog", "lucy_begin_question"];

const CORRECT_PAYLOAD = {
  measures: [
    { name: "superstore_orders.order_count", value: 1000 },
    { name: "superstore_orders.total_sales", value: 1459476.0953 }
  ],
  rows: [{ order_count: 1000, total_sales: 1459476.0953 }]
};
const WRONG_PAYLOAD = {
  measures: [
    { name: "superstore_orders.order_count", value: 999 },
    { name: "superstore_orders.total_sales", value: 1 }
  ],
  rows: [{ order_count: 999, total_sales: 1 }]
};
const EXACT_ORACLE = {
  kind: "exact",
  ref: "baseline:demo-mysql.superstore_orders.gold",
  expect: { order_count: 1000, total_sales: 1459476.0953 }
};

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

function makeClock(start = 0) {
  const state = { t: start };
  return {
    now: () => state.t,
    advance(ms) {
      state.t += ms;
    }
  };
}

function jsonResponse(status, body, headers = {}) {
  const text = body === null ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(headers),
    async text() {
      return text;
    },
    async json() {
      return JSON.parse(text);
    }
  };
}

/**
 * Fake Public MCP surface. The behaviour is selected by the bearer token so a
 * denial identity (no lucy_query) and a legal control identity can live in the
 * same run.
 */
function makeFakeMcp({
  clock,
  latencyMs = 5,
  profiles = {},
  defaultProfile = { tools: ALL_TOOLS, payload: CORRECT_PAYLOAD }
} = {}) {
  const queryCalls = new Map();
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const auth = String(init?.headers?.authorization ?? "");
    const match = Object.entries(profiles).find(([token]) => auth.includes(token));
    const profile = match ? match[1] : defaultProfile;
    if (latencyMs) clock.advance(latencyMs);
    if (body.method === "notifications/initialized") {
      return jsonResponse(202, "");
    }
    if (body.method === "initialize") {
      return jsonResponse(200, {
        jsonrpc: "2.0",
        id: body.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          serverInfo: { name: "lucy-fake" }
        }
      });
    }
    if (body.method === "tools/list") {
      return jsonResponse(200, {
        jsonrpc: "2.0",
        id: body.id,
        result: { tools: (profile.tools ?? ALL_TOOLS).map((name) => ({ name })) }
      });
    }
    if (body.method === "tools/call") {
      const name = body.params?.name;
      if (name === "lucy_query") {
        const count = (queryCalls.get(auth) ?? 0) + 1;
        queryCalls.set(auth, count);
        if (profile.failFirstQueries && count <= profile.failFirstQueries) {
          throw new Error("simulated transport failure");
        }
        if (profile.queryError) {
          return jsonResponse(200, {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              isError: true,
              content: [{ type: "text", text: JSON.stringify(profile.queryError) }]
            }
          });
        }
        return jsonResponse(200, {
          jsonrpc: "2.0",
          id: body.id,
          result: { content: [{ type: "text", text: JSON.stringify(profile.payload ?? CORRECT_PAYLOAD) }] }
        });
      }
      if (name === "lucy_catalog") {
        return jsonResponse(200, {
          jsonrpc: "2.0",
          id: body.id,
          result: { content: [{ type: "text", text: JSON.stringify({ sources: ["superstore_orders"] }) }] }
        });
      }
      return jsonResponse(200, {
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] }
      });
    }
    return jsonResponse(404, {
      jsonrpc: "2.0",
      id: body.id,
      error: { code: -32601, message: "method not found" }
    });
  };
  return { fetchImpl };
}

function tmpDir(prefix = "mip-test-") {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runJourney(overrides = {}) {
  const clock = overrides.clock ?? makeClock();
  const fake = overrides.fake ?? makeFakeMcp({ clock, latencyMs: 5 });
  const client = createPerformanceMcpClient({
    baseUrl: "http://fake.local/mcp",
    token: overrides.token ?? "token",
    fetchImpl: overrides.fetchImpl ?? fake.fetchImpl,
    now: clock.now
  });
  const journey = await runMcpPerformanceJourney({
    client,
    scenario: { scenarioId: "SIMPLE_WARM", questionRef: "QB-BIZ-01" },
    control: {
      begin: "查询 superstore_orders 订单数与销售总额",
      query: { connectionId: "demo-mysql", measures: ["superstore_orders.order_count"] }
    },
    oracle: EXACT_ORACLE,
    expectedOutcome: "allow",
    ...overrides.journey
  });
  return { journey, client, clock };
}

// ---------------------------------------------------------------------------
// journey
// ---------------------------------------------------------------------------

describe("P1-78 Task 3 — deterministic Public MCP journey", () => {
  test("does not classify a tools/list outage as a verified tool denial", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const fetchImpl = (url, options) => {
      const request = JSON.parse(options.body);
      if (request.method !== "tools/list") return fake.fetchImpl(url, options);
      return jsonResponse(503, { jsonrpc: "2.0", id: request.id, error: { code: -32004, message: "unavailable" } });
    };
    const { journey } = await runJourney({ clock, fetchImpl, journey: { expectedOutcome: "deny" } });
    assert.equal(journey.outcome, "crash");
    assert.equal(journey.correctness, "incorrect");
    assert.match(journey.errorMessage, /503/);
  });
  test("runs initialize → notifications/initialized → tools/list → catalog → begin → query → continue in order", async () => {
    const { journey } = await runJourney();
    assert.deepEqual(
      journey.stages.map((s) => s.stage),
      [
        "initialize",
        "notifications_initialized",
        "tools_list",
        "catalog",
        "begin",
        "query",
        "continue"
      ]
    );
    // `continue` is optional and must say why it did not run.
    assert.equal(journey.stages[6].skipped, true);
    assert.equal(journey.stages[6].reason, "not_required");
    assert.equal(journey.outcome, "correct");
    assert.equal(journey.correctness, "correct");
    assert.ok(journey.firstCorrectResultMs <= journey.mcpJourneyMs);
  });

  test("attributes every stage duration and keeps the unattributed remainder", async () => {
    const { journey } = await runJourney();
    const observed = journey.stages
      .filter((s) => !s.skipped)
      .reduce((sum, s) => sum + s.durationMs, 0);
    assert.ok(observed > 0, "stages must carry a duration");
    assert.equal(journey.unattributedMs, journey.mcpJourneyMs - observed);
    assert.ok(journey.unattributedMs >= 0);
    for (const stage of journey.stages) {
      assert.equal(stage.durationMs, stage.endedAtMs - stage.startedAtMs);
    }
  });

  test("records the notification as a protocol receipt and never invents an RTT", async () => {
    const { journey } = await runJourney();
    const notification = journey.mcpCalls.find((c) => c.notification);
    assert.ok(notification, "the notification must be recorded");
    assert.equal(notification.method, "notifications/initialized");
    assert.equal(notification.mcpClientRttMs, null);
    assert.equal(notification.rttMeasured, false);
    assert.equal(notification.notificationReceipt.acknowledged, true);
    assert.equal(notification.notificationReceipt.bodyAbsent, true);
    // The handshake itself does carry a real RTT.
    const initialize = journey.mcpCalls.find((c) => c.method === "initialize");
    assert.equal(typeof initialize.mcpClientRttMs, "number");
    assert.ok(initialize.mcpClientRttMs > 0);
  });

  test("REQ-0252: pins the legacy tool-profile header on every request", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const seenProfiles = [];
    const fetchImpl = async (url, options) => {
      seenProfiles.push(options?.headers?.["x-mcp-tool-profile"]);
      return fake.fetchImpl(url, options);
    };
    const { journey } = await runJourney({ clock, fetchImpl });
    assert.equal(journey.outcome, "correct");
    assert.ok(
      seenProfiles.length >= 5,
      "initialize, notification, tools/list and tool calls must all hit the transport"
    );
    for (const profile of seenProfiles) {
      assert.equal(profile, "legacy");
    }
  });

  test("skips begin — with a reason — when tools/list does not expose it", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({
      clock,
      latencyMs: 5,
      defaultProfile: { tools: ["lucy_query"], payload: CORRECT_PAYLOAD }
    });
    const { journey } = await runJourney({ clock, fake });
    const begin = journey.stages.find((s) => s.stage === "begin");
    assert.equal(begin.skipped, true);
    assert.equal(begin.reason, "begin_not_visible");
    assert.equal(
      journey.mcpCalls.some((c) => c.tool === "lucy_begin_question"),
      false,
      "no fabricated begin call"
    );
  });

  test("a missing query tool is recorded as a denial and stays in the denominator", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({
      clock,
      latencyMs: 5,
      defaultProfile: { tools: NO_QUERY_TOOLS, payload: CORRECT_PAYLOAD }
    });
    const { journey } = await runJourney({
      clock,
      fake,
      journey: { expectedOutcome: "deny" }
    });
    assert.equal(journey.outcome, "denied");
    assert.equal(journey.errorClass, "tool_forbidden");
    assert.equal(journey.correctness, "correct");
    const query = journey.stages.find((s) => s.stage === "query");
    assert.equal(query.skipped, true);
    assert.equal(query.reason, "query_tool_not_visible");
    assert.equal(
      journey.mcpCalls.some((c) => c.tool === "lucy_query"),
      false,
      "no fabricated query call"
    );
  });

  test("REQ-0259: localized tool denials use an exact public reason and still fail the legal control", async () => {
    async function observed(reason, expectedOutcome, text = "当前请求未能完成。", isError = true) {
      const clock = makeClock();
      const fake = makeFakeMcp({ clock });
      const { journey } = await runJourney({
        clock,
        fetchImpl(url, init) {
          const rpc = JSON.parse(init.body);
          if (rpc.params?.name !== "lucy_query") return fake.fetchImpl(url, init);
          return jsonResponse(200, {
            jsonrpc: "2.0", id: rpc.id,
            result: {
              isError, data: { reason, feedback: { category: "authorization" } },
              content: [{ type: "text", text }]
            }
          });
        },
        journey: { expectedOutcome }
      });
      return journey;
    }
    for (const reason of ["source_ambiguity_gate", "table_forbidden", "unknown_or_forbidden_connection", "source_or_connection_forbidden"]) {
      const denied = await observed(reason, "deny");
      assert.equal(denied.outcome, "denied");
      assert.equal(denied.correctness, "correct");
      assert.equal(denied.errorMessage, reason);
      assert.equal((await observed(reason, "allow")).correctness, "incorrect");
    }
    for (const invalid of [undefined, "timeout", "not_table_forbidden", "table_forbidden:untrusted"]) {
      const crash = await observed(invalid, "deny", "table_forbidden");
      assert.equal(crash.outcome, "crash");
      assert.equal(crash.correctness, "incorrect");
    }
    const allowed = await observed("table_forbidden", "deny", "ok", false);
    assert.equal(allowed.outcome, "allowed");
    assert.equal(allowed.correctness, "incorrect");
  });

  test("D3: an allowed response to a denial scenario is a failure", async () => {
    const { journey } = await runJourney({ journey: { expectedOutcome: "deny", oracle: { kind: "deny" } } });
    assert.equal(journey.outcome, "allowed");
    assert.equal(journey.correctness, "incorrect");
  });

  test("D3: a later multi-connection step cannot hide a failed first query", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    let queries = 0;
    const { journey } = await runJourney({
      clock, fetchImpl: (url, init) => {
        if (JSON.parse(init.body).params?.name === "lucy_query" && ++queries === 1) throw new Error("first step");
        return fake.fetchImpl(url, init);
      },
      journey: { control: { query: { steps: [{ connectionId: "a" }, { connectionId: "b" }] } } }
    });
    assert.equal(journey.outcome, "crash");
    assert.equal(queries, 1);
  });

  test("the regional JOIN compares every manager, distinct order count and sales value against the demo fixture", () => {
    const oracle = { kind: "independent-query", ref: "sql:demo-mysql.superstore_orders_people_by_region" };
    const rows = [
      ["East", "Alice", "550670.8159", 371], ["Southwest", "David", "242646.2038", 184],
      ["Central South", "Bob", "363958.9831", 232], ["Northeast", "Cathy", "302200.0925", 213]
    ];
    const check = (actual) => checkOracleAgainstResult({ oracle, payload: {
      connectionId: "demo-mysql", headers: ["region", "regional_manager", "total_sales", "order_count"],
      rows: actual, totalRows: actual.length
    } });
    assert.equal(check(rows).status, "matched");
    for (const bad of [
      rows.slice(1), [...rows.slice(1), rows[1]], [["East", "Bob", "550670.8159", 371], ...rows.slice(1)],
      [["East", "Alice", "550670.8158", 371], ...rows.slice(1)], [["East", "Alice", null, 371], ...rows.slice(1)]
    ]) assert.equal(check(bad).status, "mismatched");
    assert.equal(checkOracleAgainstResult({ oracle, payload: {} }).status, "not_verifiable");
  });

  test("a wrong answer never passes and an undecidable oracle stays unverified", async () => {
    const wrong = checkOracleAgainstResult({ oracle: EXACT_ORACLE, payload: WRONG_PAYLOAD });
    assert.equal(wrong.status, "mismatched");

    const undecidable = checkOracleAgainstResult({
      oracle: { kind: "independent-query", ref: "sql:demo-mysql.region_order_count_profit_margin" },
      payload: CORRECT_PAYLOAD
    });
    assert.equal(undecidable.status, "not_verifiable");
    assert.ok(undecidable.reason);

    // A partially observable oracle is not a pass either.
    const partial = checkOracleAgainstResult({
      oracle: EXACT_ORACLE,
      payload: { rows: [{ order_count: 1000 }] }
    });
    assert.equal(partial.status, "not_verifiable");
    assert.deepEqual(partial.details.missingKeys, ["total_sales"]);

    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5, defaultProfile: { tools: ALL_TOOLS, payload: WRONG_PAYLOAD } });
    const { journey } = await runJourney({ clock, fake });
    assert.equal(journey.outcome, "wrong_answer");
    assert.equal(journey.correctness, "incorrect");
    assert.equal(journey.oracle.status, "mismatched");
  });

  test("a KTX paired headers/rows payload verifies by header name, never by index", async () => {
    // Real KTX Lucy shape: { headers: ["order_count"], rows: [[1000]], connectionId: "demo-mysql", ... }.
    const paired = {
      connectionId: "demo-mysql",
      headers: ["order_count", "total_sales"],
      rows: [[1000, 1459476.0953]]
    };
    const matched = checkOracleAgainstResult({ oracle: EXACT_ORACLE, payload: paired });
    assert.equal(matched.status, "matched");

    // A wrong value under the same paired shape still fails.
    const pairedWrong = { ...paired, rows: [[999, 1]] };
    assert.equal(checkOracleAgainstResult({ oracle: EXACT_ORACLE, payload: pairedWrong }).status, "mismatched");

    // Missing headers: positional values have no names — unverifiable, never keyed "0".
    const unnamed = checkOracleAgainstResult({
      oracle: EXACT_ORACLE,
      payload: { rows: [[1000, 1459476.0953]] }
    });
    assert.equal(unnamed.status, "not_verifiable");

    // Null is not a number: no invented zero, stays unverifiable.
    const nullValue = checkOracleAgainstResult({
      oracle: { kind: "exact", ref: EXACT_ORACLE.ref, expect: { order_count: 0 } },
      payload: { headers: ["order_count"], rows: [[null]] }
    });
    assert.equal(nullValue.status, "not_verifiable");

    // Non-string header entries cannot name a column.
    const badHeaders = checkOracleAgainstResult({
      oracle: { kind: "exact", ref: EXACT_ORACLE.ref, expect: { order_count: 1000 } },
      payload: { headers: [null], rows: [[1000]] }
    });
    assert.equal(badHeaders.status, "not_verifiable");
  });

  test("invalid positional columns and nonnumeric values cannot prove an exact oracle", () => {
    const oracle = { kind: "exact", ref: EXACT_ORACLE.ref, expect: { order_count: 0 } };
    const payloads = [
      { headers: ["order_count"], rows: [[false]] },
      { headers: ["order_count"], rows: [["  "]] },
      { headers: ["order_count", "total_sales"], rows: [[0]] },
      { headers: ["order_count", "order_count"], rows: [[0, 9]] },
      { headers: ["order_count"], rows: [[0, 9]] }
    ];
    for (const payload of payloads) {
      assert.equal(checkOracleAgainstResult({ oracle, payload }).status, "not_verifiable");
    }
    assert.equal(checkOracleAgainstResult({
      oracle, payload: { rows: [{ order_count: "0" }] }
    }).status, "matched");
  });

  test("a timeout keeps the elapsed time and the attempt", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const { journey } = await runJourney({
      clock,
      fake,
      journey: { deadlineMs: 1 }
    });
    assert.equal(journey.outcome, "timeout");
    assert.equal(journey.errorClass, "timeout");
    assert.ok(journey.timeoutMs > 0);
    assert.equal(journey.firstCorrectResultMs, null);
  });

  test("a cancellation is recorded and kept", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const controller = new AbortController();
    controller.abort();
    const { journey } = await runJourney({
      clock,
      fake,
      journey: { signal: controller.signal }
    });
    assert.equal(journey.outcome, "error");
    assert.equal(journey.errorClass, "cancelled");
    assert.ok(journey.stages.some((s) => s.reason === "cancelled"));
  });
});

// ---------------------------------------------------------------------------
// in-flight receipts
// ---------------------------------------------------------------------------

describe("P1-78 Task 3 — in-flight receipts", () => {
  test("recomputes the actual in-flight peak from the entry receipts", async () => {
    const clock = makeClock();
    const tracker = createInFlightTracker({ now: clock.now });
    const fetchImpl = async (url, init) => {
      clock.advance(10);
      return jsonResponse(200, { jsonrpc: "2.0", id: JSON.parse(init.body).id, result: { ok: true } });
    };
    const tracked = tracker.wrapFetch(fetchImpl, { laneId: "lane-a" });
    await Promise.all([
      tracked("http://fake/mcp", { body: "{}" }),
      tracked("http://fake/mcp", { body: "{}" }),
      tracked("http://fake/mcp", { body: "{}" })
    ]);
    const inFlight = tracker.computeInFlight();
    assert.equal(tracker.receipts.length, 3);
    assert.ok(inFlight.peakRequests >= 1);
    for (const receipt of tracker.receipts) {
      assert.ok(receipt.admittedAtMs <= receipt.settledAtMs);
      assert.equal(receipt.outcome, "response");
    }
  });

  test("detects a synchronous burst that never reached the planned in-flight", async () => {
    const clock = makeClock();
    // The transport answers instantly without ever advancing the clock: the
    // requests were "sent" but never observably in flight.
    const fake = makeFakeMcp({ clock, latencyMs: 0 });
    const tracker = createInFlightTracker({ now: clock.now });
    const lanes = 20;
    await Promise.all(
      Array.from({ length: lanes }, async (_unused, index) => {
        const tracked = tracker.wrapFetch(fake.fetchImpl, { laneId: `lane-${index}` });
        await tracked("http://fake/mcp", {
          method: "POST",
          body: JSON.stringify({ jsonrpc: "2.0", id: index, method: "tools/list" })
        });
      })
    );
    const inFlight = tracker.computeInFlight();
    assert.equal(tracker.receipts.length, lanes, "every request produced an admission receipt");
    assert.ok(
      inFlight.peakLanes < lanes,
      `the receipts must show less than ${lanes} lanes in flight (got ${inFlight.peakLanes})`
    );
  });
});

// ---------------------------------------------------------------------------
// CLI contract
// ---------------------------------------------------------------------------

describe("P1-78 Task 3 — CLI contract", () => {
  test("rejects every forbidden flag", () => {
    for (const flag of FORBIDDEN_FLAGS) {
      assert.throws(
        () => parseCli(["--trigger", "pr", `--${flag}`]),
        /forbidden flag/,
        `--${flag} must be rejected`
      );
    }
    // No rename may smuggle a bypass in.
    for (const flag of ["--skip-everything", "--allow-anything", "--accept-it", "--ignore-errors", "--force-pass"]) {
      assert.throws(() => parseCli(["--trigger", "pr", flag]), /forbidden flag/);
    }
  });

  test("names the forbidden flags in the help text", () => {
    for (const flag of FORBIDDEN_FLAGS) {
      assert.ok(USAGE.includes(`--${flag}`), `the help text must name --${flag}`);
    }
    assert.match(USAGE, /--dry-run/);
    assert.match(USAGE, /--trigger/);
    assert.match(USAGE, /--scenario/);
    assert.match(USAGE, /--baseline/);
    assert.match(USAGE, /--evidence-dir/);
  });

  test("refuses the not-yet-wired soak / long_follow triggers but keeps the dispatch table open", () => {
    for (const trigger of NOT_WIRED_TRIGGERS) {
      assert.throws(() => parseCli(["--trigger", trigger]), /not wired yet/);
    }
    for (const trigger of ["pr", "nightly", "release", "upgrade-pre", "upgrade-post", "optimization-ab"]) {
      assert.ok(TRIGGER_DISPATCH[trigger], `${trigger} must be wired`);
      const parsed = parseCli(["--trigger", trigger]);
      assert.equal(parsed.options.trigger, trigger);
    }
  });
});

// ---------------------------------------------------------------------------
// SOAK / LONG_FOLLOW trigger tiers (Plan Task 8)
// ---------------------------------------------------------------------------

describe("P1-78 Task 8 — SOAK / LONG_FOLLOW trigger tiers", () => {
  const contract = parse(readFileSync(CONTRACT_PATH, "utf8"));
  const soakScenario = contract.scenarios.find((s) => s.scenarioId === "SOAK");
  const longFollowScenario = contract.scenarios.find((s) => s.scenarioId === "LONG_FOLLOW");

  test("both trigger tiers are wired into the dispatch table with their own lane", () => {
    for (const trigger of ["soak", "long_follow"]) {
      assert.ok(TRIGGER_DISPATCH[trigger], `${trigger} must be wired`);
      assert.equal(TRIGGER_DISPATCH[trigger].tier, "formal");
      assert.equal(TRIGGER_DISPATCH[trigger].requiresBaseline, false);
      const parsed = parseCli(["--trigger", trigger]);
      assert.equal(parsed.options.trigger, trigger);
    }
    assert.deepEqual(TRIGGER_DISPATCH.soak.families, ["soak"]);
    assert.deepEqual(TRIGGER_DISPATCH.long_follow.families, ["long-follow"]);
    assert.equal(TRIGGER_DISPATCH.soak.lane, "soak");
    assert.equal(TRIGGER_DISPATCH.long_follow.lane, "long-follow");
    assert.equal(NOT_WIRED_TRIGGERS.length, 0, "every trigger of the table is wired");
  });

  test("the MCP lane never picks up the SOAK / LONG_FOLLOW scenarios", () => {
    const selection = selectScenarios({ contract, trigger: "nightly" });
    assert.ok(selection.problems.length === 0, selection.problems.join("; "));
    for (const scenario of selection.scenarios) {
      assert.ok(!["soak", "long-follow"].includes(scenario.family), scenario.scenarioId);
    }
    const forced = selectScenarios({ contract, trigger: "nightly", requested: ["SOAK"] });
    assert.equal(forced.scenarios.length, 0);
    assert.ok(forced.problems.some((p) => /SOAK/.test(p)));
  });

  test("the soak trigger selects the SOAK scenario and the long_follow trigger the LONG_FOLLOW one", () => {
    const soakSelection = selectScenarios({ contract, trigger: "soak" });
    assert.deepEqual(soakSelection.problems, []);
    assert.deepEqual(soakSelection.scenarios.map((s) => s.scenarioId), ["SOAK"]);
    const longSelection = selectScenarios({ contract, trigger: "long_follow" });
    assert.deepEqual(longSelection.problems, []);
    assert.deepEqual(longSelection.scenarios.map((s) => s.scenarioId), ["LONG_FOLLOW"]);
  });

  test("the soak trigger reads the arrival model from scale-baseline §1.1 and the windows from the contract", () => {
    const plan = buildSoakLanePlan({ scenario: soakScenario, contract });
    assert.deepEqual(plan.problems, []);
    assert.equal(plan.arrival.muSeconds, 60);
    assert.equal(plan.arrival.sigmaSeconds, 20);
    assert.equal(plan.arrival.clipMinSeconds, 20);
    assert.equal(plan.arrival.clipMaxSeconds, 120);
    assert.equal(plan.arrival.seed, 20261124);
    assert.deepEqual(plan.plan.windows, { count: 12, seconds: 150 });
    assert.equal(plan.plan.identityCount, 50);
    assert.equal(plan.plan.minEffectiveSeconds, 1800);
  });

  test("the soak trigger dispatches to the SOAK orchestration with the contract parameters", async () => {
    const calls = [];
    const result = await runMcpInquiryPerformance(
      { trigger: "soak", contractPath: CONTRACT_PATH, questionBankPath: QUESTION_BANK_PATH, scenarioIds: [] },
      {
        now: () => 0,
        runId: "run-soak-1",
        runSoakScenario: async (options) => {
          calls.push(options);
          return { scenarioId: "SOAK", verdict: "PASS", reasons: [], turns: [], windowRecords: [] };
        }
      }
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].arrival.muSeconds, 60);
    assert.deepEqual(calls[0].windows, { count: 12, seconds: 150 });
    assert.equal(calls[0].requiredIdentityCount, 50);
    assert.equal(calls[0].minEffectiveSeconds, 1800);
    assert.equal(calls[0].drainMs, 120_000);
    assert.equal(calls[0].runId, "run-soak-1");
    // A lane run without an accepted baseline comparison is never release evidence.
    assert.equal(result.status, "SEED_ONLY");
    assert.equal(result.releaseReady ?? false, false);
  });

  test("the soak trigger fails closed when the host identities are missing", async () => {
    const result = await runMcpInquiryPerformance(
      { trigger: "soak", contractPath: CONTRACT_PATH, questionBankPath: QUESTION_BANK_PATH, scenarioIds: [] },
      { now: () => 0, runId: "run-soak-2" }
    );
    assert.equal(result.status, "BLOCKED");
    assert.notEqual(result.status, "FAIL");
    assert.ok(result.reasons.some((r) => /identities/i.test(r)));
  });

  test("the whole soak lane runs offline with an injected clock, session factory and turn executor", async () => {
    const roleClasses = ["read_only", "lucy_admin", "restricted_A", "restricted_B"];
    const identities = Array.from({ length: 50 }, (_unused, index) => ({
      identityId: `agent-${String(index + 1).padStart(3, "0")}`,
      roleClass: roleClasses[index % roleClasses.length]
    }));
    const sessionFactory = async (identityId) => ({
      processId: `proc-${identityId}`,
      hostSessionId: `session-${identityId}`,
      supportsMultiTurn: true
    });
    const turnExecutor = async () => ({ outcome: "correct", wallClockMs: 1_000 });
    const result = await runMcpInquiryPerformance(
      { trigger: "soak", contractPath: CONTRACT_PATH, questionBankPath: QUESTION_BANK_PATH, scenarioIds: [] },
      {
        now: () => 0,
        runId: "run-soak-3",
        identities,
        sessionFactory,
        turnExecutor,
        clock: { now: () => 0 }
      }
    );
    assert.equal(result.soak.verdict, "PASS", result.reasons.join("; "));
    assert.equal(result.soak.effectiveWindowSeconds, 1800);
    assert.equal(result.soak.identityCount, 50);
    assert.equal(result.soak.dispatchedCount, result.soak.offeredCount);
    assert.equal(result.soak.undispatchedCount, 0);
    assert.equal(result.soak.unfinishedCount, 0);
    assert.ok(result.soak.windowRecords.length === 12);
    // The lane never turns into release evidence on its own.
    assert.equal(result.status, "SEED_ONLY");
  });

  test("the long_follow trigger dispatches to the LONG_FOLLOW orchestration with the frozen pack digest", async () => {
    const calls = [];
    const chains = Array.from({ length: 5 }, (_unused, index) => ({
      chainId: `QB-LONG-0${index + 1}×agent-${index + 1}×run-lf-1`,
      templateId: `QB-LONG-0${index + 1}`,
      identityId: `agent-${index + 1}`,
      runId: "run-lf-1",
      packDigest: longFollowScenario.packDigest,
      processId: `proc-${index + 1}`,
      hostSessionId: `session-${index + 1}`,
      turns: Array.from({ length: 21 }, (_turn, turnIndex) => ({
        turnIndex,
        outcome: "correct",
        wallClockMs: 1_000,
        budgetClass: "simple",
        cacheState: "warm"
      }))
    }));
    const result = await runMcpInquiryPerformance(
      { trigger: "long_follow", contractPath: CONTRACT_PATH, questionBankPath: QUESTION_BANK_PATH, scenarioIds: [] },
      {
        now: () => 0,
        runId: "run-lf-1",
        runLongFollowScenario: async (options) => {
          calls.push(options);
          return { scenarioId: "LONG_FOLLOW", verdict: "PASS", reasons: [], chains, plannedChainCount: 50 };
        }
      }
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].expectedPackDigest, longFollowScenario.packDigest);
    assert.match(calls[0].packPath, /mcp-inquiry-long-followups\.yaml$/);
    assert.equal(calls[0].runId, "run-lf-1");
    // A lane run without an accepted baseline comparison is never release evidence.
    assert.equal(result.status, "SEED_ONLY");
  });

  test("the long_follow trigger is BLOCKED when the question pack is unavailable", async () => {
    const result = await runMcpInquiryPerformance(
      { trigger: "long_follow", contractPath: CONTRACT_PATH, questionBankPath: QUESTION_BANK_PATH, scenarioIds: [] },
      {
        now: () => 0,
        runId: "run-lf-2",
        packPath: "scripts/e2e/contracts/mcp-inquiry-long-followups.absent.yaml"
      }
    );
    assert.equal(result.status, "BLOCKED");
    assert.notEqual(result.status, "FAIL");
    assert.notEqual(result.status, "PASS");
    assert.ok(result.reasons.some((r) => /question_pack_missing/.test(r)));
  });

  test("the long_follow trigger is BLOCKED when the pack digest does not match", async () => {
    const result = await runMcpInquiryPerformance(
      { trigger: "long_follow", contractPath: CONTRACT_PATH, questionBankPath: QUESTION_BANK_PATH, scenarioIds: [] },
      {
        now: () => 0,
        runId: "run-lf-3",
        expectedPackDigest: `sha256:${"0".repeat(64)}`
      }
    );
    assert.equal(result.status, "BLOCKED");
    assert.ok(result.reasons.some((r) => /question_pack_digest_mismatch/.test(r)));
  });

  test("the dry run of both trigger tiers reports NOT RUN and writes nothing", () => {
    for (const trigger of ["soak", "long_follow"]) {
      const dir = tmpDir();
      const evidenceDir = path.join(dir, "evidence");
      const report = runDryRun({
        trigger,
        scenarioIds: [],
        evidenceDir,
        contractPath: CONTRACT_PATH,
        questionBankPath: QUESTION_BANK_PATH,
        baselinePath: null,
        tokenEnv: {}
      });
      assert.equal(report.status, "NOT RUN", trigger);
      assert.equal(report.evidenceWritten, false);
      assert.equal(report.baselineWritten, false);
      const text = formatDryRunReport(report);
      assert.match(text, /NOT RUN/);
      assert.ok(!text.includes("PASS"), `the ${trigger} dry run must never claim a pass`);
      assert.ok(!existsSync(evidenceDir), `the ${trigger} dry run must not write evidence`);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the CLI dry run of both trigger tiers prints NOT RUN and creates no evidence", () => {
    for (const trigger of ["soak", "long_follow"]) {
      const dir = tmpDir();
      const evidenceDir = path.join(dir, "evidence");
      let stdout = "";
      let status = 0;
      try {
        stdout = execFileSync(
          process.execPath,
          [RUNNER_PATH, "--trigger", trigger, "--evidence-dir", evidenceDir, "--dry-run"],
          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
        );
      } catch (error) {
        stdout = String(error.stdout ?? "");
        status = error.status ?? 1;
      }
      assert.match(stdout, /NOT RUN/);
      assert.ok(!stdout.includes("PASS"), `the ${trigger} dry run must never claim a pass`);
      assert.notEqual(status, 0, "a dry run is not a success signal");
      assert.ok(!existsSync(evidenceDir), `the ${trigger} dry run must not write evidence`);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the dry run of the long_follow tier reports the frozen pack digest and the referenced chains", () => {
    const report = runDryRun({
      trigger: "long_follow",
      scenarioIds: [],
      evidenceDir: path.join(tmpDir(), "evidence"),
      contractPath: CONTRACT_PATH,
      questionBankPath: QUESTION_BANK_PATH,
      baselinePath: null,
      tokenEnv: {}
    });
    assert.deepEqual(report.problems, []);
    const plan = report.scenarios[0];
    assert.equal(plan.kind, "long-follow");
    assert.equal(plan.packDigest, longFollowScenario.packDigest);
    assert.deepEqual(plan.requiredChainIds, ["QB-LONG-01", "QB-LONG-02", "QB-LONG-03"]);
    assert.equal(plan.chainCount, 5);
    assert.equal(plan.minTotalTurns, 21);
    assert.equal(plan.chainInstanceRatio, 0.1);
  });
});

// ---------------------------------------------------------------------------
// dry run
// ---------------------------------------------------------------------------

describe("P1-78 Task 3 — dry run", () => {
  test("reports NOT RUN, writes nothing and never claims a result", () => {
    const dir = tmpDir();
    const evidenceDir = path.join(dir, "evidence");
    const report = runDryRun({
      trigger: "pr",
      scenarioIds: ["SIMPLE_WARM"],
      evidenceDir,
      contractPath: CONTRACT_PATH,
      questionBankPath: QUESTION_BANK_PATH,
      baselinePath: null,
      tokenEnv: {}
    });
    assert.equal(report.status, "NOT RUN");
    assert.equal(report.evidenceWritten, false);
    assert.equal(report.baselineWritten, false);
    const text = formatDryRunReport(report);
    assert.match(text, /NOT RUN/);
    assert.ok(!text.includes("PASS"), "a dry run must never claim a pass");
    assert.ok(!existsSync(evidenceDir), "a dry run must not write evidence");
    rmSync(dir, { recursive: true, force: true });
  });

  test("the CLI dry run prints NOT RUN and creates no evidence", () => {
    const dir = tmpDir();
    const evidenceDir = path.join(dir, "evidence");
    let stdout = "";
    let status = 0;
    try {
      stdout = execFileSync(
        process.execPath,
        [
          RUNNER_PATH,
          "--trigger",
          "pr",
          "--scenario",
          "SIMPLE_WARM",
          "--evidence-dir",
          evidenceDir,
          "--dry-run"
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
      );
    } catch (error) {
      stdout = String(error.stdout ?? "");
      status = error.status ?? 1;
    }
    assert.match(stdout, /NOT RUN/);
    assert.ok(!stdout.includes("PASS"));
    assert.notEqual(status, 0, "a dry run is not a success signal");
    assert.ok(!existsSync(evidenceDir), "the CLI dry run must not write evidence");
    rmSync(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// scenario planning
// ---------------------------------------------------------------------------

describe("P1-78 Task 3 — scenario planning", () => {
  test("the PR trigger selects the minimal matrix and never the SOAK lane", () => {
    const contract = { scenarios: [
      { scenarioId: "SIMPLE_WARM", family: "simple-single-table" },
      { scenarioId: "JOIN_WARM", family: "multi-table-join" },
      { scenarioId: "DENIAL_NO_QUERY_WARM", family: "denial-with-legal-control" },
      { scenarioId: "WIDE_SIMPLE", family: "wide-catalog" },
      { scenarioId: "SOAK", family: "soak" }
    ] };
    const selection = selectScenarios({ contract, trigger: "pr" });
    const ids = selection.scenarios.map((s) => s.scenarioId);
    assert.ok(ids.includes("SIMPLE_WARM"));
    assert.ok(ids.includes("JOIN_WARM"));
    assert.ok(ids.includes("DENIAL_NO_QUERY_WARM"));
    assert.ok(!ids.includes("WIDE_SIMPLE"), "wide catalog is not part of the PR matrix");
    assert.ok(!ids.includes("SOAK"), "SOAK belongs to the not-yet-wired lane");
  });

  test("a denial scenario resolves its legal control from the question bank", () => {
    const contract = { scenarios: [] };
    const questionBank = {
      cases: [
        {
          id: "QB-ACL-01",
          budgetClass: "denial",
          oracle: { kind: "deny", ref: "deny:tool-forbidden-paired-allow" },
          identities: [
            { id: "deny_no_query", role: "compat_fixture_no_lucy_query", tokenRef: "env:COMPAT_TOKEN_NO_QUERY", expect: { outcome: "deny" } },
            { id: "allow_readonly", role: "demo_readonly", tokenRef: "env:COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }
          ],
          mcpControls: [
            { identity: "deny_no_query", query: { connectionId: "demo-mysql" } },
            { identity: "allow_readonly", query: { connectionId: "demo-mysql" } }
          ]
        },
        {
          id: "QB-BIZ-01",
          budgetClass: "simple-metric",
          oracle: { kind: "exact", ref: "baseline:demo-mysql.superstore_orders.gold", expect: { order_count: 1000 } },
          identities: [
            { id: "allow_readonly", role: "demo_readonly", tokenRef: "env:COMPAT_TOKEN_READONLY", expect: { outcome: "allow" } }
          ],
          mcpControls: [{ identity: "allow_readonly", query: { connectionId: "demo-mysql" } }]
        }
      ]
    };
    const plan = resolveScenarioPlan({
      scenario: {
        scenarioId: "DENIAL_NO_QUERY_WARM",
        questionRef: "QB-ACL-01",
        oracleRef: "deny:tool-forbidden-paired-allow",
        legalControlRef: "QB-BIZ-01",
        budgetClass: "denial",
        ownerBudgetClass: "denial",
        cacheState: "warm",
        concurrencyGroup: "single"
      },
      questionBank
    });
    assert.deepEqual(plan.problems, []);
    assert.equal(plan.expectedOutcome, "deny");
    assert.equal(plan.identityId, "deny_no_query");
    assert.equal(plan.legalControl.caseId, "QB-BIZ-01");
    assert.equal(plan.legalControl.expectedOutcome, "allow");
    assert.equal(plan.legalControl.scenarioId, "DENIAL_NO_QUERY_WARM__legal_control__QB-BIZ-01");
  });

  test("a missing question reference blocks instead of inventing a question", () => {
    const plan = resolveScenarioPlan({
      scenario: {
        scenarioId: "SIMPLE_WARM",
        questionRef: "QB-DOES-NOT-EXIST",
        oracleRef: "baseline:x",
        budgetClass: "simple",
        ownerBudgetClass: "simple-metric",
        cacheState: "warm",
        concurrencyGroup: "single"
      },
      questionBank: { cases: [] }
    });
    assert.ok(plan.problems.some((p) => /not in the question bank/.test(p)));
  });
});

// ---------------------------------------------------------------------------
// execution
// ---------------------------------------------------------------------------

describe("P1-78 Task 3 — execution", () => {
  const baseOptions = {
    trigger: "pr",
    mcpUrl: "http://fake.local/mcp",
    evidenceDir: "/tmp/mip-not-used",
    contractPath: CONTRACT_PATH,
    questionBankPath: QUESTION_BANK_PATH,
    tokenEnv: {
      COMPAT_TOKEN_READONLY: "readonly-token",
      COMPAT_TOKEN_NO_QUERY: "noquery-token"
    },
    clientFingerprint: "test-client",
    modelFingerprint: "test-model"
  };

  test("PR SEED_ONLY is report-only solely for a complete absolute pass", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const run = (scenarioIds) => runMcpInquiryPerformance({ ...baseOptions, scenarioIds },
      { fetchImpl: fake.fetchImpl, now: clock.now });
    const seed = await run(["SIMPLE_WARM"]);
    assert.equal(seed.status, "SEED_ONLY");
    assert.equal(seed.exitCode, 0);
    assert.equal(seed.verdict.releaseReady, false);
    const incomplete = await run(["SIMPLE_WARM", "UNKNOWN_SCENARIO"]);
    assert.equal(incomplete.status, "BLOCKED");
    assert.notEqual(incomplete.exitCode, 0);
    const follow = await run(["FOLLOW_WARM"]);
    assert.equal(follow.status, "BLOCKED");
    assert.equal(follow.attempts.length, 20);
    assert.equal(follow.verdict.perScenario.FOLLOW_WARM.counts.correct, 0);
    assert.equal(follow.verdict.perScenario.FOLLOW_WARM.counts.missingEvidence, 20);
  });

  test("PR reference is named, digest-bound and reproduced from independent measurements", (t) => {
    const dir = tmpDir();
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    assert.throws(() => loadPrBaseline(dir), /unaccepted PR baseline/);
    const { baseline, pointer, file } = loadPrBaseline();
    assert.equal(baseline.status, "PASS");
    assert.equal(baseline.scenarios.length, 17);
    const row = baseline.scenarios[0];
    checkPrSample({ ...row, candidateFingerprint: "git:later" }, row);
    for (const field of ["budgetDigest", "questionSetDigest", "fixtureDigest", "environmentFingerprint",
      "configDigest", "clientModel", "modelFingerprint", "cacheState", "concurrencyGroup"]) {
      assert.throws(() => checkPrSample({ ...row, [field]: "changed" }, row), /incomparable PR sample/);
    }
    const target = path.join(dir, pointer.baselineFile);
    writeFileSync(path.join(dir, "LATEST.json"), JSON.stringify(pointer));
    writeFileSync(target, readFileSync(file));
    assert.throws(() => loadPrBaseline(dir), /ENOENT/); // no frozen attempts
    writeFileSync(target, JSON.stringify({ ...baseline, status: "SEED_ONLY" }));
    assert.throws(() => loadPrBaseline(dir), /unaccepted PR baseline/);
    const signDigest = () => writeFileSync(path.join(dir, "LATEST.json"),
      JSON.stringify({ ...pointer, baselineDigest: sha256FileDigest(target).slice(7) }));
    signDigest();
    assert.throws(() => loadPrBaseline(dir), /unaccepted PR baseline/);
    const edited = structuredClone(baseline);
    edited.scenarios[0].p95Ms += 10;
    writeFileSync(target, JSON.stringify(edited));
    signDigest();
    cpSync(path.join(PR_BASELINES, "seed"), path.join(dir, "seed"), { recursive: true });
    assert.throws(() => loadPrBaseline(dir), /differs from measured samples/);
  });

  test("UAT requires matching process, sentinel, verdict and attempts evidence", async (t) => {
    const dir = tmpDir();
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const contract = parse(readFileSync(CONTRACT_PATH, "utf8"));
    contract.scenarios = contract.scenarios.filter(({ scenarioId }) => scenarioId === "SIMPLE_WARM");
    const result = await runMcpInquiryPerformance(baseOptions, {
      contract, fetchImpl: fake.fetchImpl, now: clock.now, runId: "mip-fault-tests",
      writeEvidence: ({ runId, attempts }) => writeAttemptsNdjson({ runId, attempts, evidenceDir: dir })
    });
    const summary = runnerSummary(result);
    const sentinel = { exitCode: 0, passed: true, summary: { mode: "gate", verdict: "PASS", sampleCount: 1, violations: [] } };
    const check = (changes = {}) => validateMipRun({
      trigger: "pr", evidenceDir: dir, contract, child: { status: 0 }, sentinel, summary, ...changes
    });
    assert.equal(check(), "SEED_ONLY");
    const pass = runnerSummary(await runMcpInquiryPerformance(baseOptions, {
      contract, fetchImpl: fake.fetchImpl, now: clock.now, runId: "mip-pass-test",
      baselineDocument: { scenarios: [{ scenarioId: "SIMPLE_WARM", sampleCount: 20, p50Ms: 30,
        p95Ms: 40, medianMs: 30, evidenceBodyDigest: "sha256:fixture" }] },
      writeEvidence: ({ runId, attempts }) => writeAttemptsNdjson({ runId, attempts, evidenceDir: dir })
    }));
    assert.equal(check({ summary: pass }), "PASS");
    const sample = JSON.parse(readFileSync(pass.evidencePath, "utf8").split("\n")[0]);
    const baseline = { runId: "reference", scenarios: [{ ...sample, p95Ms: 40 }] };
    assert.equal(check({ summary: pass, baseline }), "PASS");
    assert.throws(() => check({ baseline }), /independent comparison/);
    assert.throws(() => check({ summary: pass, baseline: { ...baseline, scenarios: [] } }), /independent comparison/);
    assert.throws(() => check({ summary: pass, baseline: { ...baseline, runId: pass.runId } }), /independent comparison/);
    baseline.scenarios[0].p95Ms = 41;
    assert.throws(() => check({ summary: pass, baseline }), /comparison mismatch/);
    pass.perScenario.SIMPLE_WARM.relative.deltas = null;
    assert.throws(() => check({ summary: pass }), /comparison mismatch/);
    for (const child of [{ status: 1 }, { status: 2 }, { status: null, signal: "SIGTERM" }, { status: 0, error: "spawn" }]) {
      assert.throws(() => check({ child }));
    }
    for (const bad of [null, { ...sentinel, exitCode: 1 }, { ...sentinel, passed: false },
      ...[{ verdict: "FAIL" }, { violations: ["slow"] }, { sampleCount: 0 }].map((patch) =>
        ({ ...sentinel, summary: { ...sentinel.summary, ...patch } }))]) {
      assert.throws(() => check({ sentinel: bad }));
    }
    for (const patch of [{ status: "FAIL" }, { status: "BLOCKED" }, { status: "NOT RUN" }, { status: "PASS" },
      { trigger: "nightly" }, { reasons: ["missing token"] }, { attemptCount: 0 }, { attemptCount: 21 },
      { perScenario: {} }, { evidencePath: null }, { attemptsDigest: null }, { runId: "another-run" }]) {
      assert.throws(() => check({ summary: { ...summary, ...patch } }));
    }
    assert.throws(() => check({ summary: null }));
    assert.throws(() => check({ contract: parse(readFileSync(CONTRACT_PATH, "utf8")) }));
    assert.throws(() => check({ trigger: "release", summary: { ...summary, trigger: "release", tier: "formal" } }));
    for (const key of ["started", "planned", "correct", "completed", "failed", "missingEvidence"]) {
      const conflict = structuredClone(summary);
      delete conflict.perScenario.SIMPLE_WARM.counts[key];
      assert.throws(() => check({ summary: conflict }));
    }
    const rewrite = (changes) => {
      const raw = result.attempts.map((a) => JSON.stringify({ ...a, ...changes })).join("\n") + "\n";
      writeFileSync(summary.evidencePath, raw);
      return check({ summary: { ...summary, attemptsDigest: sha256FileDigest(summary.evidencePath) } });
    };
    assert.throws(() => rewrite({ initializeRttMs: 201 }), /inconsistent/);
    assert.throws(() => rewrite({ firstCorrectResultMs: 5001 }), /inconsistent/);
    assert.throws(() => rewrite({ correctness: "unknown" }), /conflicting/);
    assert.throws(() => rewrite({ planItemId: "duplicate" }), /conflicting/);
    writeFileSync(summary.evidencePath, "{}\n");
    assert.throws(() => check());
    rmSync(summary.evidencePath);
    assert.throws(() => check());
  });

  test("PR relative-only failure is isolated for one independent confirmation", async (t) => {
    const dir = tmpDir();
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 120 });
    const contract = parse(readFileSync(CONTRACT_PATH, "utf8"));
    contract.scenarios = contract.scenarios.filter(({ scenarioId }) => scenarioId === "SIMPLE_WARM");
    const failed = await runMcpInquiryPerformance(baseOptions, {
      contract, fetchImpl: fake.fetchImpl, now: clock.now, runId: "mip-relative-fail",
      baselineDocument: { scenarios: [{ scenarioId: "SIMPLE_WARM", sampleCount: 20, p50Ms: 30,
        p95Ms: 1, medianMs: 30, evidenceBodyDigest: "sha256:fixture" }] },
      writeEvidence: ({ runId, attempts }) => writeAttemptsNdjson({ runId, attempts, evidenceDir: dir })
    });
    const failedSummary = runnerSummary(failed);
    assert.equal(failedSummary.status, "FAIL");
    assert.equal(failedSummary.reasons.length, 0);
    const sample = JSON.parse(readFileSync(failedSummary.evidencePath, "utf8").split("\n")[0]);
    const baseline = { runId: "reference", scenarios: [{ ...sample, p95Ms: 1 }] };
    const sentinel = { exitCode: 0, passed: true, summary: { mode: "gate", verdict: "PASS", sampleCount: 1, violations: [] } };
    assert.throws(() => validateMipRun({
      trigger: "pr", evidenceDir: dir, contract, child: { status: 1 }, sentinel, summary: failedSummary, baseline
    }), (error) => error instanceof MipRelativeRegressionError && /SIMPLE_WARM/.test(error.message));

    let calls = [];
    const attempts = async (attempt) => {
      calls.push(attempt);
      if (attempt === 1) throw new MipRelativeRegressionError(["SIMPLE_WARM: p95Ms relative regression"]);
      return "PASS";
    };
    assert.equal(await confirmPrRelativeRegression({ runAttempt: attempts, log: () => {} }), "PASS");
    assert.deepEqual(calls, [1, 2]);

    calls = [];
    await assert.rejects(confirmPrRelativeRegression({
      runAttempt: async (attempt) => {
        calls.push(attempt);
        throw new MipRelativeRegressionError(["SIMPLE_WARM: p95Ms relative regression"]);
      },
      log: () => {}
    }), /confirmed in 2 independent runs/);
    assert.deepEqual(calls, [1, 2]);

    calls = [];
    await assert.rejects(confirmPrRelativeRegression({
      runAttempt: async (attempt) => {
        calls.push(attempt);
        throw new Error("hard failure");
      },
      log: () => {}
    }), /hard failure/);
    assert.deepEqual(calls, [1]);
  });

  test("UAT stops the sentinel on nonzero exit, signal and missing or malformed JSON", async () => {
    for (const code of ["process.exit(1)", "process.kill(process.pid, 'SIGTERM')", "", "console.log('PASS')"]) {
      let stopped = 0;
      const sentinel = { async stop() { stopped++; return { passed: true, exitCode: 0 }; } };
      await assert.rejects(runWithSentinel({ trigger: "pr", sentinel, args: ["-e", code] }));
      assert.equal(stopped, 1);
    }
  });

  test("the orchestrator propagates its own interrupt and waits for sentinel cleanup", async () => {
    const signals = ["SIGINT", "SIGTERM"];
    for (const signal of signals) {
      const previous = process.listenerCount(signal);
      let stopped = 0;
      const sentinel = { async stop() { stopped++; return { passed: true }; } };
      const pending = runWithSentinel({ trigger: "pr", sentinel, args: ["-e", "setTimeout(()=>{}, 10000)"] });
      process.emit(signal, signal);
      await assert.rejects(pending, /interrupted/);
      assert.equal(stopped, 1);
      assert.equal(process.listenerCount(signal), previous);
    }
  });

  test("FOLLOW executes the original three turns on one initialized MCP session", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const queries = [], begins = [];
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.method === "initialize") return jsonResponse(200, { result: {} }, { "mcp-session-id": "one-session" });
      assert.equal(init.headers["mcp-session-id"], "one-session");
      if (body.params?.name === "lucy_begin_question") begins.push(body.params.arguments.question);
      if (body.params?.name !== "lucy_query") return fake.fetchImpl(url, init);
      queries.push(body.params.arguments);
      const payload = { connectionId: "demo-mysql", headers: ["total_sales"], rows: [[queries.length === 2 ? 24344.7728 : 35850.1895]] };
      return jsonResponse(200, { result: { content: [{ type: "text", text: JSON.stringify(payload) }] } });
    };
    const result = await runMcpInquiryPerformance({ ...baseOptions, scenarioIds: ["FOLLOW_WARM"] },
      { fetchImpl, now: clock.now, sampleCountOverride: 1 });
    assert.equal(result.attempts[0].correctness, "correct");
    assert.deepEqual(begins, ["查询 2025 年 11 月订单销售额", "那 12 月呢？", "和上月相比呢？"]);
    assert.deepEqual(queries.map((q) => q.filters[0].value), ["2025-11-01", "2025-12-01", "2025-11-01"]);
    assert.ok(result.attempts[0].oracle.details.monthOverMonth < 0);
    assert.ok(result.attempts[0].firstCorrectResultMs < result.attempts[0].finalCorrectAnswerMs);
  });

  test("FOLLOW requires each region, SUM/SUM and the declared returns path, on the same session", () => {
    const payload = (headers, rows) => ({ connectionId: "demo-mysql", headers, rows });
    const sale = (n) => payload(["total_sales"], [[n]]);
    const regions = [
      ["Central South", 12808.3974, 0.22889374], ["East", 12409.4956, 0.22976202],
      ["Northeast", 4274.1399, 0.21692898], ["Southwest", 6358.1566, 0.13236220]
    ];
    const managers = [
      [null, "Central South", "Bob", 351188.6674], [null, "East", "Alice", 527199.005],
      [null, "Northeast", "Cathy", 289765.0328], [null, "Southwest", "David", 221650.6539],
      ["是", "Central South", "Bob", 12770.3157], ["是", "East", "Alice", 23471.8109],
      ["是", "Northeast", "Cathy", 12435.0597], ["是", "Southwest", "David", 20995.5499]
    ];
    for (const [ref, payloads] of [
      ["sql:demo-mysql.superstore_orders.sales_2025_11_by_region_margin", [
        sale(35850.1895), payload(["region", "total_sales"], regions.map((r) => r.slice(0, 2))),
        payload(["region", "total_sales", "profit_margin"], regions)
      ]],
      ["sql:demo-mysql.superstore_declared_joins_path", [
        sale(1459476.0953), payload(["region", "returned", "total_sales"], managers.map(([flag, area, , sum]) => [area, flag, sum])),
        payload(["returned", "region", "regional_manager", "total_sales"], managers)
      ]]
    ]) {
      const oracle = { kind: "independent-query", ref };
      assert.equal(checkOracleAgainstResult({ oracle, payloads }).status, "not_verifiable");
      assert.equal(checkOracleAgainstResult({ oracle, payloads, sessionDigest: "same" }).status, "matched");
      payloads[2].rows[0][2] = "wrong";
      assert.equal(checkOracleAgainstResult({ oracle, payloads, sessionDigest: "same" }).status, "mismatched");
    }
  });

  test("OPS verifies one complete event prefix, both connections and the exact governance snapshot", () => {
    const bank = parse(readFileSync(QUESTION_BANK_PATH, "utf8"));
    const head = { eventId: 10, fromDay: "2026-12-01", endDay: "2026-12-07" };
    const snapshot = "e99b2c08-8b23-448e-909c-66fdf8d9d8ce";
    const read = (_, args) => {
      if (args.mode === "start") return head;
      if (args.mode === "population") return args.snapshotId === snapshot ? { agent_count: 7, available_token_count: 3 } : null;
      return { head: { ...head, eventId: 12 }, initial: [{ tool: "a", call_count: 4, denied_count: 1 }],
        changes: [{ tool: "a", denied: 1 }, { tool: "b", denied: 0 }] };
    };
    const check = (id, payload, orders = 1000, reader = read) => {
      const c = bank.cases.find((entry) => entry.id === id);
      const context = prepareOpsControl({ oracle: c.oracle, control: c.mcpControls[0] }, "dummy", reader);
      if (id === "QB-OPS-06") assert.equal(context.control.query.sourceName, "ops_agents");
      if (id === "QB-OPS-01" && context.before) assert.deepEqual(context.control.query.filters.map((f) => f.value), [head.fromDay, head.endDay]);
      const call = (value) => ({ tool: "lucy_query", payload: value, parsed: { ok: true } });
      const mcpCalls = [call({ ...payload, connectionId: "lucy-ops" })];
      if (id === "QB-DB-01") mcpCalls.unshift(call({ connectionId: "demo-mysql", headers: ["order_count"], rows: [[orders]] }));
      mcpCalls[0].endedAtMs = 777;
      const journey = { outcome: "correct", correctness: "unknown", mcpCalls, questionStartedAt: 10, mcpJourneyMs: 777 };
      reconcileOpsJourney(journey, context);
      if (journey.correctness === "correct") {
        assert.equal(journey.firstCorrectResultMs, 767);
        assert.equal(journey.finalCorrectAnswerMs, 777);
      }
      return journey.correctness;
    };
    const tools = { headers: ["tool", "call_count", "denied_count"], rows: [["a", 5, 2]] };
    assert.equal(check("QB-OPS-01", tools), "correct");
    assert.equal(check("QB-OPS-01", { ...tools, rows: [["a", 4, 1], ["b", 1, 0]] }), "incorrect");
    assert.equal(check("QB-OPS-01", tools, 1000, () => null), "unknown");
    const calls = { headers: ["call_count"], rows: [[6]] };
    assert.equal(check("QB-DB-01", calls), "correct");
    assert.equal(check("QB-DB-01", calls, 999), "incorrect");
    const population = { sql: `WHERE ops_agents.snapshot_id = '${snapshot}'`, headers: ["agent_count", "available_token_count"], rows: [[7, 3]] };
    assert.equal(check("QB-OPS-06", population), "correct");
    assert.equal(check("QB-OPS-06", { ...population, sql: "" }), "unknown");
    assert.equal(check("QB-OPS-06", { ...population, rows: [[0, null]] }), "incorrect");
  });

  test("runs the denial scenario together with its legal control in the same window", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({
      clock,
      latencyMs: 5,
      profiles: {
        "noquery-token": { tools: NO_QUERY_TOOLS },
        "readonly-token": { tools: ALL_TOOLS, payload: CORRECT_PAYLOAD }
      }
    });
    const result = await runMcpInquiryPerformance(
      { ...baseOptions, scenarioIds: ["DENIAL_NO_QUERY_WARM"] },
      { fetchImpl: fake.fetchImpl, now: clock.now, runId: "run-denial", sampleCountOverride: 4 }
    );
    const denials = result.attempts.filter((a) => a.scenarioId === "DENIAL_NO_QUERY_WARM");
    const controls = result.attempts.filter((a) => a.scenarioId.includes("__legal_control__"));
    assert.equal(denials.length, 4);
    assert.equal(controls.length, 4);
    for (const denial of denials) {
      assert.equal(denial.outcome, "denied");
      assert.equal(denial.errorClass, "tool_forbidden");
      assert.ok(denial.legalControlAttemptId, "the denial must point at its paired control");
      const control = controls.find((c) => c.attemptId === denial.legalControlAttemptId);
      assert.ok(control, "the paired control attempt must exist");
      assert.equal(control.pairedDenialAttemptId, denial.attemptId);
      assert.equal(control.outcome, "correct");
      assert.equal(control.expectedOutcome, "allow");
    }
  });

  test("fails the denial scenario when the legal control does not deal (D16)", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({
      clock,
      latencyMs: 5,
      profiles: {
        "noquery-token": { tools: NO_QUERY_TOOLS },
        "readonly-token": { tools: ALL_TOOLS, payload: WRONG_PAYLOAD }
      }
    });
    const result = await runMcpInquiryPerformance(
      { ...baseOptions, scenarioIds: ["DENIAL_NO_QUERY_WARM"] },
      { fetchImpl: fake.fetchImpl, now: clock.now, runId: "run-d16", sampleCountOverride: 4 }
    );
    const denialEntry = result.verdict.perScenario.DENIAL_NO_QUERY_WARM;
    assert.equal(denialEntry.verdict, "FAIL");
    assert.ok(
      denialEntry.reasons.some((r) => /D16/.test(r)),
      `the legal control failure must be reported: ${JSON.stringify(denialEntry.reasons)}`
    );
  });

  test("errors, timeouts and retries all stay in the denominator", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({
      clock,
      latencyMs: 5,
      profiles: {
        "readonly-token": { tools: ALL_TOOLS, payload: CORRECT_PAYLOAD, failFirstQueries: 1 }
      }
    });
    const result = await runMcpInquiryPerformance(
      { ...baseOptions, scenarioIds: ["SIMPLE_WARM"] },
      {
        fetchImpl: fake.fetchImpl,
        now: clock.now,
        runId: "run-retry",
        sampleCountOverride: 2,
        maxRetries: 1
      }
    );
    const attempts = result.attempts.filter((a) => a.scenarioId === "SIMPLE_WARM");
    // Plan item 1: one failed attempt + one successful retry. Plan item 2: one
    // successful attempt. Nothing is dropped.
    assert.equal(attempts.length, 3);
    const failed = attempts.filter((a) => a.outcome === "crash");
    const recovered = attempts.filter((a) => a.outcome === "correct");
    assert.equal(failed.length, 1);
    assert.equal(recovered.length, 2);
    assert.equal(failed[0].errorClass, "transport_error");
    assert.equal(failed[0].firstAttempt, true);
    assert.equal(failed[0].finalAttempt, false);
    assert.equal(failed[0].retryOf, null);
    const retry = recovered.find((a) => a.retryOf === failed[0].attemptId);
    assert.ok(retry, "the retry must reference the attempt it retries");
    assert.equal(retry.firstAttempt, false);
    assert.equal(retry.finalAttempt, true);
    assert.equal(retry.planItemId, failed[0].planItemId);
    // The failed attempt stays in the denominator of its plan item.
    const group = result.groups.find((g) => g.scenarioId === "SIMPLE_WARM");
    assert.equal(group.plannedCount, 2);
    assert.equal(group.attempts.length, 3);
    assert.equal(new Set(group.attempts.map((a) => a.planItemId)).size, 2);
  });

  test("a plan item whose retries are exhausted never turns into a pass", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({
      clock,
      latencyMs: 5,
      profiles: {
        "readonly-token": { tools: ALL_TOOLS, payload: CORRECT_PAYLOAD, failFirstQueries: 2 }
      }
    });
    const result = await runMcpInquiryPerformance(
      { ...baseOptions, scenarioIds: ["SIMPLE_WARM"] },
      {
        fetchImpl: fake.fetchImpl,
        now: clock.now,
        runId: "run-retry-exhausted",
        sampleCountOverride: 2,
        maxRetries: 1
      }
    );
    const attempts = result.attempts.filter((a) => a.scenarioId === "SIMPLE_WARM");
    const failed = attempts.filter((a) => a.outcome === "crash");
    assert.equal(failed.length, 2, "the exhausted plan item keeps both failed attempts");
    assert.equal(failed[0].finalAttempt, false);
    assert.equal(failed[1].finalAttempt, true);
    assert.equal(failed[1].retryOf, failed[0].attemptId);
    assert.equal(result.verdict.perScenario.SIMPLE_WARM.verdict, "FAIL");
    assert.notEqual(result.status, "PASS");
  });

  test("the concurrency gate refuses a run that never reached the planned in-flight", async () => {
    const clock = makeClock();
    // Instant answers: the requests are sent but never observably in flight.
    const fake = makeFakeMcp({ clock, latencyMs: 0 });
    const contract = {
      scenarios: [
        {
          scenarioId: "CONCURRENT_C20_SIMPLE",
          family: "concurrent-fairness",
          questionRef: "QB-BIZ-01",
          lane: "agent+mcp",
          budgetClass: "simple",
          ownerBudgetClass: "simple-metric",
          cacheState: "warm",
          concurrencyGroup: "c20",
          waves: 1,
          sampleFloors: { pr: { mcp: 20, agent: 3 }, formal: { mcp: 100, agent: 20 } },
          oracleRef: "baseline:demo-mysql.superstore_orders.gold"
        }
      ]
    };
    const result = await runMcpInquiryPerformance(
      { ...baseOptions, scenarioIds: ["CONCURRENT_C20_SIMPLE"] },
      { fetchImpl: fake.fetchImpl, now: clock.now, runId: "run-c20-burst", contract }
    );
    const report = result.concurrencyReports.find((r) => r.scenarioId === "CONCURRENT_C20_SIMPLE");
    assert.ok(report, "the concurrency report must exist");
    assert.equal(report.plannedLanes, 20);
    assert.ok(report.receiptCount > 0, "the entry receipts must be kept");
    assert.ok(
      report.actualInFlightPeak < 20,
      `the receipts must not prove 20 lanes in flight (got ${report.actualInFlightPeak})`
    );
    assert.equal(report.achieved, false);
    assert.equal(result.status, "BLOCKED");
    assert.ok(
      result.reasons.some((r) => /in-flight peak/.test(r)),
      `the concurrency failure must be reported: ${JSON.stringify(result.reasons)}`
    );
  });

  test("the concurrency gate accepts a run whose receipts prove the planned in-flight", async () => {
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const contract = {
      scenarios: [
        {
          scenarioId: "CONCURRENT_C20_SIMPLE",
          family: "concurrent-fairness",
          questionRef: "QB-BIZ-01",
          lane: "agent+mcp",
          budgetClass: "simple",
          ownerBudgetClass: "simple-metric",
          cacheState: "warm",
          concurrencyGroup: "c20",
          waves: 1,
          sampleFloors: { pr: { mcp: 20, agent: 3 }, formal: { mcp: 100, agent: 20 } },
          oracleRef: "baseline:demo-mysql.superstore_orders.gold"
        }
      ]
    };
    const result = await runMcpInquiryPerformance(
      { ...baseOptions, scenarioIds: ["CONCURRENT_C20_SIMPLE"] },
      { fetchImpl: fake.fetchImpl, now: clock.now, runId: "run-c20-real", contract }
    );
    const report = result.concurrencyReports.find((r) => r.scenarioId === "CONCURRENT_C20_SIMPLE");
    assert.ok(report.actualInFlightPeak >= 20, `expected 20 lanes in flight, got ${report.actualInFlightPeak}`);
    assert.equal(report.achieved, true);
  });

  test("formal C20 uses five complete waves of distinct roster identities and real role groups", async () => {
    const clock = makeClock();
    const { fetchImpl } = makeFakeMcp({ clock, latencyMs: 5 });
    const concurrencyIdentities = Array.from({ length: 20 }, (_, i) =>
      ({ identityId: `agent-${i}`, roleClass: i % 2 ? "restricted_A" : "restricted_B" }));
    const concurrencyTokens = concurrencyIdentities.map(({ identityId }) => `fake-${identityId}`);
    const options = { ...baseOptions, trigger: "nightly", scenarioIds: ["CONCURRENT_C20_SIMPLE"] };
    const deps = { fetchImpl, now: clock.now, runId: "offline-concurrent", concurrencyIdentities, concurrencyTokens };
    const result = await runMcpInquiryPerformance(options, deps);
    assert.equal(result.concurrencyReports[0].plannedWaves, 5);
    assert.equal(result.attempts.length, 100);
    assert.equal(new Set(result.attempts.map(a => a.identityId)).size, 20);
    assert.deepEqual(result.fairnessReports[0].groups.map(g => g.count), [50, 50]);
    assert.deepEqual(result.attempts.slice(0, 20).map(a => a.roleClass), concurrencyIdentities.map(i => i.roleClass));
    const scenario = parse(readFileSync(CONTRACT_PATH, "utf8")).scenarios.find(s => s.scenarioId === options.scenarioIds[0]);
    const plan = resolveScenarioPlan({ scenario, questionBank: parse(readFileSync(QUESTION_BANK_PATH, "utf8")) });
    assert.deepEqual(verifyMcpConcurrency(result.attempts, plan), { verdict: "PASS", reasons: [] });
    result.attempts[0].concurrency.receipts[0].laneId = "wrong";
    assert.equal(verifyMcpConcurrency(result.attempts, plan).verdict, "BLOCKED");
    concurrencyTokens[1] = concurrencyTokens[0];
    concurrencyTokens.push("unused-extra");
    const blocked = await runMcpInquiryPerformance(options, deps);
    assert.equal(blocked.status, "BLOCKED");
    assert.equal(blocked.attempts.length, 0);
  });

  test("an accepted baseline is read and the relative gate really runs", async () => {
    const dir = tmpDir();
    const baselinePath = path.join(dir, "baseline.json");
    writeFileSync(
      baselinePath,
      JSON.stringify({
        contract: "lucy-mcp-inquiry-performance-baseline-v1",
        scenarios: [
          {
            scenarioId: "SIMPLE_WARM",
            cacheState: "warm",
            concurrencyGroup: "single",
            budgetClass: "simple",
            sampleCount: 20,
            p50Ms: 120,
            p95Ms: 900,
            p99Ms: "not_estimable",
            medianMs: 120,
            maxMs: 1500,
            evidenceBodyDigest: "sha256:baseline"
          }
        ]
      }),
      "utf8"
    );
    const clock = makeClock();
    const fake = makeFakeMcp({ clock, latencyMs: 5 });
    const result = await runMcpInquiryPerformance(
      { ...baseOptions, scenarioIds: ["SIMPLE_WARM"], baselinePath },
      { fetchImpl: fake.fetchImpl, now: clock.now, runId: "run-baseline", sampleCountOverride: 20 }
    );
    const group = result.groups.find((g) => g.scenarioId === "SIMPLE_WARM");
    assert.ok(group.baseline, "the baseline record must reach the judge");
    assert.equal(group.baseline.p95Ms, 900);
    const entry = result.verdict.perScenario.SIMPLE_WARM;
    assert.notEqual(entry.relative.verdict, "SEED_ONLY", "the relative gate must really run");
    assert.ok(entry.relative.deltas, "the relative deltas must be computed");
    rmSync(dir, { recursive: true, force: true });
  });

  test("role fairness is summarized per role group", () => {
    const attempts = [
      { roleCategory: "demo_readonly", journeyMs: 100 },
      { roleCategory: "demo_readonly", journeyMs: 120 },
      { roleCategory: "demo_ops", journeyMs: 130 }
    ];
    const fairness = summarizeRoleFairness(attempts);
    assert.equal(fairness.groups.length, 2);
    assert.equal(fairness.fair, true);
  });
});

// ---------------------------------------------------------------------------
// evidence
// ---------------------------------------------------------------------------

describe("P1-78 Task 3 — evidence contract", () => {
  test("attempts.ndjson matches the coordination contract", async () => {
    const dir = tmpDir();
    const clock = makeClock();
    const fake = makeFakeMcp({
      clock,
      latencyMs: 5,
      profiles: {
        "noquery-token": { tools: NO_QUERY_TOOLS },
        "readonly-token": { tools: ALL_TOOLS, payload: CORRECT_PAYLOAD }
      }
    });
    const result = await runMcpInquiryPerformance(
      {
        trigger: "pr",
        scenarioIds: ["DENIAL_NO_QUERY_WARM"],
        mcpUrl: "http://fake.local/mcp",
        evidenceDir: dir,
        contractPath: CONTRACT_PATH,
        questionBankPath: QUESTION_BANK_PATH,
        tokenEnv: {
          COMPAT_TOKEN_READONLY: "readonly-token",
          COMPAT_TOKEN_NO_QUERY: "noquery-token"
        },
        clientFingerprint: "test-client",
        modelFingerprint: "test-model"
      },
      { fetchImpl: fake.fetchImpl, now: clock.now, runId: "run-evidence", sampleCountOverride: 3 }
    );
    const written = writeAttemptsNdjson({
      runId: "run-evidence",
      attempts: result.attempts,
      evidenceDir: dir
    });
    assert.ok(existsSync(written.file));
    const lines = readFileSync(written.file, "utf8").split("\n").filter(Boolean);
    assert.equal(lines.length, result.attempts.length);
    for (const line of lines) {
      const attempt = JSON.parse(line);
      const check = validateAttemptRecord(attempt);
      assert.ok(check.ok, `attempt record invalid: ${JSON.stringify(check.problems)}`);
      for (const field of ATTEMPT_REQUIRED_FIELDS) {
        assert.ok(field in attempt, `the coordination contract requires ${field}`);
      }
      assert.equal(attempt.runId, "run-evidence");
      assert.ok(Array.isArray(attempt.mcpCalls) && attempt.mcpCalls.length > 0);
      assert.ok(Array.isArray(attempt.stages) && attempt.stages.length > 0);
      assert.equal(typeof attempt.unattributedMs, "number");
      assert.ok(attempt.questionSetDigest);
      assert.ok(attempt.configDigest);
      assert.ok(attempt.budgetDigest);
      assert.ok(attempt.fixtureDigest);
      assert.ok(attempt.budgetClass);
      assert.ok(attempt.cacheState);
      assert.ok(attempt.concurrencyGroup);
      assert.ok(attempt.roleClass);
      assert.ok(attempt.clientFingerprint);
      assert.ok(attempt.modelFingerprint);
      assert.ok(attempt.clientModel);
      assert.ok(attempt.environment);
      assert.ok(attempt.environmentFingerprint);
      assert.ok(attempt.lane);
      // Identity fields that may be absent must carry the reason inline.
      for (const field of ["retryOf", "traceId", "rpcRequestId"]) {
        if (attempt[field] == null) {
          assert.ok(
            attempt[`${field}MissingReason`],
            `${field} is null without a missing reason`
          );
        }
      }
      assert.ok("correctness" in attempt);
      assert.ok("errorClass" in attempt);
      assert.ok("timeoutMs" in attempt);
      assert.equal(typeof attempt.firstAttempt, "boolean");
      assert.equal(typeof attempt.finalAttempt, "boolean");
      assert.ok(Array.isArray(attempt.concurrency.receipts));
    }
    rmSync(dir, { recursive: true, force: true });
  });

  test("an attempt record states why an absent field is absent", () => {
    const record = buildAttemptRecord({
      runId: "run-x",
      scenario: { scenarioId: "SIMPLE_WARM", questionRef: "QB-BIZ-01", budgetClass: "simple" },
      attemptId: "attempt-1",
      journey: { outcome: "correct", correctness: "correct", stages: [], mcpCalls: [] }
    });
    assert.equal(record.retryOf, null);
    assert.equal(record.retryOfMissingReason, "first attempt of the plan item");
    assert.equal(record.traceId, null);
    assert.equal(record.traceIdMissingReason, "server audit trace id not exposed");
    assert.equal(record.rpcRequestId, null);
    assert.equal(record.rpcRequestIdMissingReason, "no decisive rpc call recorded");
    assert.ok(record.missingReasons);
  });
});

describe("P1-78 formal flow", () => {
  test("the formal matrix shares one run ID and judges the SOAK chains without a second host execution", async () => {
    const { buildFormalRoster, buildPressureRoster, runFormalPerformance } = await import("../run-mcp-inquiry-performance-formal.mjs");
    const { runSoakLongFollowLane } = await import("../run-mcp-inquiry-performance.mjs");
    const compat = {
      COMPAT_TOKEN_READONLY: "fixture-compat-distinct", COMPAT_TOKEN_QUERY_ONLY: "five-tools",
      COMPAT_TOKEN_CHAIN_A: "orders-only", COMPAT_TOKEN_CHAIN_B: "orders-with-people"
    };
    const perf = { tokens: {}, identities: [] };
    for (let index = 1; index <= 50; index++) {
      const identityId = `uat_perf_${String(index).padStart(3, "0")}`;
      const role = index < 3 ? "lucy_admin" : index === 50 ? "lucy_ops_reader"
        : index % 2 ? "uat_perf_role_a" : "uat_perf_role_b";
      perf.tokens[identityId] = `fixture-${index}`;
      perf.identities.push({ identityId, role });
    }
    const roster = buildFormalRoster(perf, compat);
    assert.equal(roster.identities.length, 50);
    assert.equal(new Set(roster.concurrencyTokens).size, 50);
    assert.ok(roster.concurrencyTokens.includes(compat.COMPAT_TOKEN_QUERY_ONLY));
    assert.ok(!roster.concurrencyTokens.includes(compat.COMPAT_TOKEN_READONLY));
    const pressure = buildPressureRoster(perf, compat, roster);
    assert.equal(new Set(Object.values(pressure.tokens)).size, 50);
    assert.equal(pressure.identities[2].identityId, "uat_compat_chain_a");
    assert.equal(pressure.identities[3].identityId, "uat_compat_chain_b");
    assert.equal(roster.identities[2].identityId, "uat_perf_003");
    assert.ok(!pressure.tokens.uat_perf_003);
    for (const bad of ["", compat.COMPAT_TOKEN_CHAIN_B, "fixture-3"]) {
      assert.throws(() => buildPressureRoster(perf, { ...compat, COMPAT_TOKEN_CHAIN_A: bad }, roster), /dedicated/);
    }
    assert.throws(() => buildFormalRoster(perf, { COMPAT_TOKEN_READONLY: "fixture-1" }), /distinct/);
    const contract = parse(readFileSync(CONTRACT_PATH, "utf8"));
    const questionBank = parse(readFileSync(QUESTION_BANK_PATH, "utf8"));
    const options = parseCli(["--trigger", "nightly"]).options;
    const runId = "mip-formal-fixture";
    const stages = [];
    const result = await runFormalPerformance({
      runId, contract, questionBank, options, baseline: null, host: {}, roster, compat,
      executor: { turnExecutor: () => assert.fail("no second host call during reuse") },
      fingerprints: { environmentFingerprint: "formal-fixture" }, candidateFingerprint: "fixture",
      env: { MIP_HOST_CONCURRENCY: "50", MIP_SCALE_PROFILE_SATISFIED: "1" }
    }, {
      async runMcp(received, deps) {
        stages.push("mcp");
        assert.equal(received.trigger, "nightly");
        assert.equal(deps.runId, runId);
        assert.equal(deps.concurrencyTokens.length, 50);
        return { attempts: [], status: "SEED_ONLY", reasons: [] };
      },
      async runAgent(received) {
        stages.push("agent");
        assert.equal(received.runId, runId);
        assert.equal(received.contract.scenarios.some(({ scenarioId }) => scenarioId === "SOAK"), false);
        assert.equal(received.tokenForCase(questionBank.cases.find(({ id }) => id === "QB-BIZ-01")), compat.COMPAT_TOKEN_READONLY);
        assert.notEqual(received.tokenForIdentity("uat_perf_001"), received.tokenForIdentity("uat_perf_002"));
        return { attempts: [{ lane: "agent", scenarioId: "SIMPLE_WARM", attemptId: "a1" }], status: "PASS", reasons: [], judgeInput: { groups: [] } };
      },
      async runPressure(received, deps) {
        stages.push(received.trigger);
        assert.equal(deps.runId, runId);
        if (received.trigger === "soak") {
          assert.equal(deps.realtime, true);
          assert.equal(deps.chainOptions.instances.length, 5);
          assert.equal(deps.chainOptions.plannedChainCount, 50);
          return { status: "SEED_ONLY", reasons: [], soak: {
            chains: deps.chainOptions.instances.map((instance) => ({
              ...instance, packDigest: deps.chainOptions.expectedPackDigest, processId: 10,
              hostSessionId: `session-${instance.identityId}`,
              turns: Array.from({ length: 21 }, (_, turnIndex) => ({ turnIndex: turnIndex + 1, processId: 10,
                hostSessionId: `session-${instance.identityId}`, wallClockMs: 1000, outcome: "correct", budgetClass: "simple" }))
            }))
          } };
        }
        assert.equal(deps.reuseChains.chains.length, 5);
        assert.equal(deps.sessionFactory, undefined);
        return runSoakLongFollowLane(received, deps);
      }
    });
    assert.deepEqual(stages, ["mcp", "agent", "soak", "long_follow"]);
    assert.equal(result.longFollow.longFollow.reused, true);
    assert.deepEqual(result.longFollow.longFollow.chains, result.soak.soak.chains);
    assert.equal(result.status, "SEED_ONLY");
    assert.equal(result.attempts[0].scenarioId, "SIMPLE_WARM::agent");
  });

  test("the host stream keeps real Lucy tool receipts apart from answer tokens", async () => {
    const { parseFormalHostEvent } = await import("../run-mcp-inquiry-performance-formal.mjs");
    assert.deepEqual(parseFormalHostEvent(JSON.stringify({ type: "assistant", message: { content: [
      { type: "tool_use", name: "mcp__lucy__lucy_query", id: "one" },
      { type: "tool_use", name: "Read", id: "local" }
    ] } })), [{ type: "tool", name: "mcp__lucy__lucy_query", hostToolId: "one" }]);
    assert.deepEqual(parseFormalHostEvent(JSON.stringify({ type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "one", content: "fixture result" },
      { type: "tool_result", tool_use_id: "bad", is_error: true }
    ] } })), [{ type: "tool_result", hostToolId: "one", result: "fixture result" },
      { type: "tool_result", hostToolId: "bad", isError: true, result: null }]);
    assert.deepEqual(parseFormalHostEvent(JSON.stringify({ type: "stream_event", event: { delta: { type: "text_delta", text: "done" } } })), { type: "delta" });
  });

  test("upgrade pressure detects regressions and blocks missing lanes", async () => {
    const { compareUpgradePressure, readUpgradePre } = await import("../run-mcp-inquiry-performance-formal.mjs");
    const sample = (wallClockMs) => ({ outcome: "correct", wallClockMs, budgetClass: "simple" });
    const report = (ms) => ({
      soak: { windowRecords: [{ windowIndex: 0, turns: Array.from({ length: 21 }, () => sample(ms)) }] },
      longFollow: { chains: [{ templateId: "template", identityId: "identity", turns: Array.from({ length: 21 }, () => sample(ms)) }] }
    });
    assert.equal(compareUpgradePressure(report(1000), report(1200)).verdict, "PASS");
    assert.equal(compareUpgradePressure(report(1000), report(4000)).verdict, "FAIL");
    assert.equal(compareUpgradePressure(report(1000), {}).verdict, "BLOCKED");
    const dir = mkdtempSync(path.join(os.tmpdir(), "mip-upgrade-guard-"));
    try {
      writeFileSync(path.join(dir, "pre.json"), JSON.stringify({
        trigger: "upgrade-pre", status: "SEED_ONLY", runId: "mip-fixture", fingerprints: { instance: "first" }
      }));
      assert.throws(() => readUpgradePre(dir, { instance: "second" }), /same preserved instance/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("formal evidence and release decisions", () => {
  test("sensitive answer text and tool bodies are absent in both attempt layouts", async () => {
    const { safeAttempt } = await import("../run-mcp-inquiry-performance-formal.mjs");
    const turn = { text: "private question", finalAnswer: "private response", toolResults: ["private payload"], wallClockMs: 300 };
    const row = safeAttempt({ turns: [turn], turnRecords: [turn], finalAnswer: "private" }, {});
    assert.deepEqual(row.turns, [{ wallClockMs: 300 }]);
    assert.deepEqual(row.turnRecords, row.turns);
    assert.doesNotMatch(JSON.stringify(row), /private/);
  });

  test("real answer requires one observed model, transport errors retain structured receipts only", async () => {
    const { parseFormalResult } = await import("../run-mcp-inquiry-performance-formal.mjs");
    const result = (...models) => parseFormalResult({ exitCode: 0, stdout: [
      ...models.map((model) => JSON.stringify({ type: "assistant", message: { model } })),
      JSON.stringify({ type: "result", result: "answer" })
    ].join("\n") });
    assert.equal(result("a", "a").ok, true);
    assert.equal(result().ok, false);
    assert.equal(result("a", "b").ok, false);
    const bad = parseFormalResult({ exitCode: 1, stdout: JSON.stringify({
      type: "result", api_error_status: 429, timestamp: "2026-12-28T00:00:00Z", is_error: true, result: "private"
    }) });
    assert.equal(bad.providerReceipt.statusCode, 429);
    assert.doesNotMatch(JSON.stringify(bad), /private/);
  });

  test("only independent comparisons passing the controls and both pressure checks can release", async () => {
    const { formalDecision } = await import("../run-mcp-inquiry-performance-formal.mjs");
    const { EXIT_CODES } = await import("../lib/common.mjs");
    const args = { trigger: "release", result: { status: "PASS" }, pressure: { verdict: "PASS" },
      pressureComparison: { verdict: "PASS" }, controls: { controls: [{ detected: true }] }, baseline: { baselineDigest: "fixture" } };
    assert.deepEqual(formalDecision(args), { status: "PASS", releaseReady: true, exitCode: EXIT_CODES.passed });
    assert.equal(formalDecision({ ...args, trigger: "nightly" }).releaseReady, false);
    for (const change of [{ pressureComparison: null }, { baseline: null }, { pressure: { verdict: "BLOCKED" } },
      { pressureComparison: { verdict: "FAIL" } }, { result: { status: "SEED_ONLY" } }, { controls: { controls: [] } }]) {
      const outcome = formalDecision({ ...args, ...change });
      assert.equal(outcome.releaseReady, false);
      assert.notEqual(outcome.exitCode, EXIT_CODES.passed);
    }
  });
});

describe("formal pressure evidence", () => {
  test("SOAK and LONG_FOLLOW consume accepted samples and replay the complete redacted archive", async (t) => {
    const baseline = await simulatedPressure(t, "offline-pre");
    assert.equal(baseline.soakLane.status, "SEED_ONLY");
    assert.equal(baseline.longFollowLane.status, "SEED_ONLY");
    const runId = "offline-post";
    const { soakLane, longFollowLane, soak, longFollow, packDigest } = await simulatedPressure(t, runId, baseline);
    assert.equal(soakLane.status, "PASS", soakLane.reasons.join(", "));
    assert.equal(longFollowLane.status, "PASS", longFollowLane.reasons.join(", "));
    assert.equal(soakLane.pressureComparison.checks.length, 12 * 2 * 2);
    assert.equal(longFollowLane.pressureComparison.checks.length, 5 * 2);
    const report = JSON.parse(JSON.stringify(redactEvidence({ soak, longFollow }, { sessionScope: runId })));
    const replay = () => verifyPressureEvidence(report, { runId, packDigest });
    assert.deepEqual(replay(), { verdict: "PASS", reasons: [] });
    assert.equal(verifyPressureEvidence(report, { runId: "other", packDigest }).verdict, "BLOCKED");
    assert.equal(verifyPressureEvidence(report, { runId, packDigest: "other" }).verdict, "BLOCKED");
    for (const [value, key, changed] of [
      [report.soak, "finishedAtMs", soak.startedAtMs + 1_799_999],
      [report.soak, "identityCount", 49],
      [report.soak, "offeredCount", soak.offeredCount - 1],
      [report.soak.turns[0], "offeredAtMs", soak.startedAtMs],
      [report.soak.turns[0], "wallClockMs", null],
      [report.soak.windowRecords[0].turns[0], "outcome", "wrong_answer"],
      [report.soak.fairness, "fair", false],
      [report.longFollow, "reused", false],
      [report.longFollow, "plannedChainCount", 5],
      [report.longFollow.chains[0].turns[0], "hostSessionId", "replaced"]
    ]) {
      const before = value[key];
      value[key] = changed;
      assert.equal(replay().verdict, "BLOCKED", key);
      value[key] = before;
    }
    for (const lane of [report.soak, report.longFollow]) lane.chains[0].turns[0].turnIndex += 1;
    assert.equal(replay().verdict, "BLOCKED", "tampering with both copies must not pass");
  });

  test("comparison enforces D8, N<20 fallback, exact denominators and distinct runs", () => {
    const lane = (runId, ms, count = 19) => ({ runId, windowRecords: [
      { windowIndex: 0, turns: Array.from({ length: count }, () => ({ outcome: "correct", budgetClass: "simple", wallClockMs: ms })) }
    ] });
    const baseline = { soak: lane("pre", 10_000) };
    const compare = current => comparePressureLane("soak", baseline, current);
    assert.equal(compare(lane("post", 12_000)).verdict, "PASS");
    assert.deepEqual(compare(lane("post", 12_000)).checks.map(c => c.metric), ["median"]);
    assert.equal(compare(lane("post", 12_001)).verdict, "FAIL");
    assert.equal(compare(lane("post", 100, 18)).verdict, "BLOCKED");
    assert.equal(compare(lane("post", -1)).verdict, "BLOCKED");
    assert.equal(compare(lane("pre", 10_000)).verdict, "BLOCKED");
    const duplicate = lane("post", 10_000);
    duplicate.windowRecords.push(duplicate.windowRecords[0]);
    assert.equal(compare(duplicate).verdict, "BLOCKED");
    const sample = lane("post", 10_000);
    sample.windowRecords[0].turns[0].outcome = "wrong_answer";
    assert.notEqual(compare(sample).verdict, "PASS");
  });
});

test("formal gateway preflight categorizes synthetic refusals without publishing provider output", async () => {
  const { diagnoseFormalProbe } = await import("../run-mcp-inquiry-performance-formal.mjs");
  const stdout = [
    { type: "assistant", error: "authentication_failed", message: { model: "<synthetic>" } },
    { type: "result", is_error: true, result: "API Error: 401 private response" }
  ].map((event) => JSON.stringify(event)).join("\n");
  const diagnosis = diagnoseFormalProbe({ stdout, status: 1 }, "expected");
  assert.equal(diagnosis.http, 401);
  assert.equal(diagnosis.reason, "authentication");
  assert.doesNotMatch(JSON.stringify(diagnosis), /private/);
  assert.equal(diagnoseFormalProbe({ stderr: "Unknown option --tools", status: 1 }, "model").reason, "client options");
  assert.equal(diagnoseFormalProbe({ stdout: null, error: { code: "ETIMEDOUT" } }, "model").reason, "host timeout");
});
