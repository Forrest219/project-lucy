#!/usr/bin/env node
// Separate PR Agent lane for the isolated P1-54 demo. No release verdict.
import { mkdtempSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { formalHost } from "./run-mcp-inquiry-performance-formal.mjs";
import { checkCalibrationStack } from "../uat/lib/p154-readonly.mjs";
import { runAgentPerformanceJourneys } from "./lib/mcp-inquiry-performance-agent.mjs";
import { createMcpClient, resolveTokenRef } from "./lib/mcp-compatibility-client.mjs";
import { firstVerifiedQuery, createDemoAgentJudge } from "./lib/mcp-inquiry-performance-agent-oracle.mjs";
import { computeFingerprints, loadQuestionBank, loadScenarioContract, parseCli, selectScenarios }
  from "./run-mcp-inquiry-performance.mjs";

import { businessInvocation, businessDigest as protocolDigest } from "./lib/mcp-inquiry-performance-business.mjs";
import { readinessVersion, readinessEvent, checkReadiness } from "./lib/mcp-inquiry-performance-readiness.mjs";

const env = process.env;
checkCalibrationStack(env);
if (env.LUCY_E2E_TOKEN) throw Error("unexpected external token in calibration environment");
const mcpUrl = env.LUCY_MCP_URL;
if (!env.LUCY_E2E_CLAUDE_MODEL || !/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(mcpUrl) ||
    mcpUrl !== "http://127.0.0.1:" + env.MIP_STACK_PROXY_PORT + "/mcp") throw Error("fixed model and local demo required");
const file = env.UAT_COMPAT_TOKEN_FILE;
if ((statSync(file).mode & 0o077) !== 0) throw Error("private token file required");
const exported = JSON.parse(readFileSync(file));
const compat = exported.tokens ?? exported;
if (!compat.COMPAT_TOKEN_READONLY || !compat.COMPAT_TOKEN_QUERY_ONLY ||
    compat.COMPAT_TOKEN_QUERY_ONLY === compat.COMPAT_TOKEN_READONLY) throw Error("distinct P1-54 pair required");
const { options } = parseCli(["--trigger", "pr"]);
const questionBank = loadQuestionBank(options.questionBankPath);
const contract = loadScenarioContract(options.contractPath);
const scenarios = selectScenarios({contract, trigger: "pr"}).scenarios.filter(s => s.lane.includes("agent"));
// Default lite uses a query-only substitute. Never use it as the owner role.
if (scenarios.length !== 5) throw Error("review P1-54 Agent coverage before running this contract");
for (const scenario of scenarios) {
  const test = questionBank.cases.find(c => c.id === scenario.questionRef);
  const identity = test?.identities.find(i => i.expect.outcome === "allow");
  if (identity?.role !== "demo_readonly" || identity.tokenRef !== "env:COMPAT_TOKEN_READONLY") {
    throw Error("unexpected question bank role");
  }
}
for (const [token, expected] of [[compat.COMPAT_TOKEN_QUERY_ONLY, false], [compat.COMPAT_TOKEN_READONLY, true]]) {
  const client = createMcpClient({ baseUrl: mcpUrl, token });
  await client.initialize();
  const tools = (await client.toolsList()).json?.result?.tools;
  const matched = tools?.some(t => ["data_schema_get", "lucy_read_source"].includes(t.name));
  const result = (await client.toolsCall("data_schema_get", {
    connectionId: "demo-mysql", sourceName: "superstore_orders"
  })).json?.result;
  if (matched !== expected || !result || (expected
    ? result.isError || !result.structuredContent
    : result.isError !== true || result.data?.reason !== "tool_forbidden")) {
    throw Error("P1-54 effective tool grant mismatch");
  }
}
const runId = "mip-agent-pr-" + randomUUID();
const workDir = mkdtempSync(path.join(tmpdir(), "mip-agent-pr-"));
const host = formalHost(env);
const selected = host.detection.ready[0];
const adapter = selected.adapter.mod;
const judge = createDemoAgentJudge();
const traces = [];
selected.adapter.mod = {
  ...adapter,
  requireContinuation: true,
  buildInvocation(args) {
    const inv = adapter.buildInvocation(args);
    return businessInvocation(inv, args.question, host, args);
  },
  parseStreamEvent(line) {
    let discovery;
    try { discovery = readinessEvent(JSON.parse(line)); } catch { return null; }
    if (discovery) return discovery;
    const events = adapter.parseStreamEvent(line);
    if (!Array.isArray(events)) {
      if (events?.type === "final") events.sessionId = JSON.parse(line).session_id;
      return events;
    }
    const blocks = JSON.parse(line).message.content;
    for (const block of blocks) {
      if (block.type === "tool_result" && block.is_error === true) {
        events.push({ type: "tool_result", hostToolId: block.tool_use_id, isError: true });
      }
    }
    for (const e of events) {
      e.sessionId = JSON.parse(line).session_id;
      if (e.type === "tool") e.input = blocks.find(b => b.type === "tool_use" && b.id === e.hostToolId)?.input;
    }
    return events;
  }
};

console.log(runId, host.clientFingerprint, host.modelFingerprint, protocolDigest);
const fingerprints = computeFingerprints({ contractPath: options.contractPath,
  questionBankPath: options.questionBankPath, questionBank });
fingerprints.configDigest = "sha256:" + createHash("sha256")
  .update(JSON.stringify([fingerprints.configDigest, protocolDigest, "P1-54-pair", readinessVersion])).digest("hex");
const container = JSON.parse(execFileSync("docker", ["inspect", "--format",
  "{{json .Config.Labels}}", env.UAT_LUCY_CONTAINER], { encoding: "utf8" }));
const sha = container["lucy.uat.source"] ?? container["org.opencontainers.image.revision"];
if (!/^[a-f0-9]{40}$/.test(sha ?? "") || container["com.docker.compose.project"] !== env.MIP_STACK_PROJECT) {
  throw Error("unknown candidate or mismatched Compose project");
}
fingerprints.environmentFingerprint = "sha256:" + createHash("sha256")
  .update(JSON.stringify({ baseUrl: mcpUrl, profile: questionBank?.configProfileId ?? null })).digest("hex");
fingerprints.fixtureDigest = "sha256:" + createHash("sha256")
  .update(readFileSync(new URL("../../examples/docker-demo/mysql/01-init.sql", import.meta.url))).digest("hex");
fingerprints.runnerCheckout = fingerprints.candidateFingerprint;
fingerprints.candidateFingerprint = "git:" + sha;
const result = await runAgentPerformanceJourneys({
  tier: "pr", samplesPerScenario: 3, contract: { ...contract, scenarios }, questionBank,
  selectedClientId: "claude-code", env, runId, workDir, mcpUrl,
  environment: fingerprints.environmentFingerprint, environmentFingerprint: fingerprints.environmentFingerprint,
  digests: fingerprints,
  tokenForCase: test => resolveTokenRef(test.identities.find(i => i.expect.outcome === "allow")?.tokenRef, compat).token,
  deps: {
    detection: host.detection,
    resultOracleChecker: firstVerifiedQuery,
    oracleChecker(input) {
      const ready = checkReadiness(input.events, input.hostSessionId, input.startedAt, input.duration);
      const verdict = ready ? judge(input) : { verdict: "unknown", reason: "discovery_unverified" };
      const { attemptId, turnIndex, sameHostSession, events, finalAnswer } = input;
      // Private, synthetic evidence only. Public reports must omit answers and payloads.
      traces.push({ hostOk: input.hostOk, attemptId, turnIndex, sameHostSession, events, finalAnswer, verdict });
      console.log(input.testCase.id, turnIndex, verdict.verdict, verdict.reason);
      return verdict;
    }
  }
});
const output = path.join(workDir, "private.json");
writeFileSync(output, JSON.stringify({ result, protocolDigest, fingerprints, traces, readinessVersion }), {mode: 0o600, flag: "wx"});
console.log("Private result", output);
console.log(result.status, result.attempts.length);
if (result.status !== "PASS" || result.attempts.length !== 15) process.exitCode = 1;
