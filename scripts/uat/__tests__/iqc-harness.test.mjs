import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  IQC_CASE_SET,
  IQC_FORBIDDEN_FUTURE_CASES,
  IQC_PROFILE,
  IQC_RESULT_SLOT,
  buildExpectedOracle,
  computeCaseSetDigest,
  sha256Hex,
  validateExpectedManifest,
  validatePrepareManifest,
  validateResolvedManifest
} from "../iqc-fixtures.mjs";
import { runIqcFixturesCli } from "../iqc-fixtures.mjs";
import { parseSelectedCases, runIqcSuite } from "../iqc-suite-runner.mjs";
import { buildHostArgs, extractToolCallsFromLog, inferHostKind, runIqcHostCapture } from "../iqc-host-capture.mjs";
import {
  evaluateBaseCompareArtifact,
  evaluateHostCaptureArtifacts,
  evaluatePhaseArtifacts
} from "../iqc-artifact-cases.mjs";

const tempDirs = [];
afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function silence(fn) {
  const log = console.log;
  const error = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
    console.error = error;
  }
}

const Q1 = "营业额\n  按区域";
const Q2 = "再按月份拆分";

function basePrepareManifest(overrides = {}) {
  const hostCapture = overrides.hostCapture ?? {
    questions: [
      { id: "q1", text: Q1, followUp: false },
      { id: "q2", text: Q2, followUp: true }
    ]
  };
  const { hostCapture: _ignored, ...rest } = overrides;
  return {
    phase: "prepare",
    profile: IQC_PROFILE,
    resultSlot: IQC_RESULT_SLOT,
    caseSet: [...IQC_CASE_SET],
    caseSetDigest: computeCaseSetDigest(),
    source: { commitSha: "candidate-sha" },
    authorization: { owner: "qa-lead", window: "2026-12-12" },
    environment: {
      composeFile: "deploy/compose/docker-compose.demo.yml",
      projectName: "lucy-iqc-v043-iso",
      tier: "lean",
      mcpUrl: "http://127.0.0.1:1/mcp"
    },
    identities: [
      { label: "ID-A", participation: "active", workloadClass: "interactive" },
      { label: "ID-I", participation: "inactive", workloadClass: "interactive" }
    ],
    base: { commitSha: "434b0caa", imageDigest: "sha256:base" },
    fixture: { seedVersion: "iqc-v043-seed-v1", fixtureDigest: "fixture-digest-v1" },
    host: {
      name: "codex",
      model: "test-model",
      version: "fake-host 1.2.3",
      configDigest: "config-digest"
    },
    hostCapture,
    ...rest
  };
}

function resolvedManifest(overrides = {}) {
  const prepare = basePrepareManifest();
  const merged = {
    phase: "resolved",
    runId: "iqc-v043-test-run",
    prepareSha256: sha256Hex("prepare"),
    candidate: { commitSha: "candidate-sha", imageDigest: "sha256:candidate" },
    fixture: { seedVersion: "iqc-v043-seed-v1", fixtureDigest: "fixture-digest-v1" },
    oracle: { expectedSha256: "placeholder" },
    ...prepare,
    ...overrides
  };
  merged.phase = "resolved";
  merged.host = {
    ...prepare.host,
    ...(overrides.host ?? {})
  };
  merged.identities = overrides.identities ?? prepare.identities;
  merged.hostCapture = overrides.hostCapture ?? prepare.hostCapture;
  return merged;
}

function createFakeHostScript(dir, name, { version = "fake-host 1.2.3", mode = "active-begin" } = {}) {
  const scriptPath = path.join(dir, name);
  const script = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes("--version")) {
  ${version ? `console.log(${JSON.stringify(version)});` : ""}
  process.exit(0);
}
const prompt = String(args[args.length - 1] ?? "");
const match = /User question:\\n([\\s\\S]*)$/.exec(prompt);
const questionText = match ? match[1] : "";
const followUp = /followUp=true/.test(prompt);
function emit(event) { console.log(JSON.stringify(event)); }
const mode = ${JSON.stringify(mode)};
if (mode === "silent") {
  process.exit(0);
}
if (mode !== "mcode-inactive-param") {
  emit({ type: "thread.started", thread_id: "fake-thread-1", model: "test-model" });
}
if (mode === "active-begin") {
  emit({
    type: "item.completed",
    item: {
      id: "call-1",
      type: "mcp_tool_call",
      tool: "lucy_begin_question",
      arguments: { question: questionText, intentSummary: "fake", followUp }
    }
  });
} else if (mode === "inactive-param") {
  emit({
    type: "item.completed",
    item: {
      id: "call-1",
      type: "mcp_tool_call",
      tool: "lucy_query",
      arguments: { question: questionText, limit: 10, followUp }
    }
  });
} else if (mode === "inactive-two-calls") {
  emit({
    type: "item.completed",
    item: {
      id: "call-1",
      type: "mcp_tool_call",
      tool: "lucy_query",
      arguments: { question: questionText, limit: 10 }
    }
  });
  emit({
    type: "item.completed",
    item: {
      id: "call-2",
      type: "mcp_tool_call",
      tool: "lucy_query",
      arguments: { limit: 10 }
    }
  });
} else if (mode === "inactive-begin-only") {
  emit({
    type: "item.completed",
    item: {
      id: "call-1",
      type: "mcp_tool_call",
      tool: "lucy_begin_question",
      arguments: { question: questionText, intentSummary: "fake" }
    }
  });
} else if (mode === "mcode-inactive-param") {
  emit({ type: "exec.started", sessionId: "mvs_fake_session", runId: "r1", sequence: 1 });
  emit({
    type: "item.started",
    sessionId: "mvs_fake_session",
    item: { id: "item_1", type: "tool_call", toolCall: { id: "tc_1", name: "mcp__lucy__query", status: 4 } }
  });
  emit({
    type: "item.updated",
    sessionId: "mvs_fake_session",
    item: { id: "item_1", type: "tool_call", toolCall: { id: "tc_1", name: "mcp__lucy__query", status: 1, input: { question: questionText, limit: 10, followUp } } }
  });
  emit({
    type: "item.completed",
    sessionId: "mvs_fake_session",
    item: { id: "item_1", type: "tool_call", toolCall: { id: "tc_1", name: "mcp__lucy__query", status: 2, output: "ok" } }
  });
  emit({
    type: "exec.completed",
    sessionId: "mvs_fake_session",
    model: { providerId: "minimax", modelId: "DeepSeek-Flash" }
  });
} else if (mode === "no-question") {
  emit({
    type: "item.completed",
    item: {
      id: "call-1",
      type: "mcp_tool_call",
      tool: "lucy_query",
      arguments: { limit: 10 }
    }
  });
}
`;
  return writeFile(scriptPath, script, "utf8").then(() => chmod(scriptPath, 0o755)).then(() => scriptPath);
}

async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return filePath;
}

async function writeText(filePath, value) {
  await writeFile(filePath, value, "utf8");
  return filePath;
}

describe("REQ-0218 IQC-v043 fixtures & independent oracle", () => {
  it("builds expected oracle with minimal text gold, NFC compare group, 8001 truncation and credential hits", () => {
    assert.equal(IQC_CASE_SET.length, 13);
    assert.equal(IQC_CASE_SET[0], "IQC-R0");
    assert.ok(IQC_FORBIDDEN_FUTURE_CASES.includes("SC-13"));
    assert.ok(!IQC_CASE_SET.some((id) => IQC_FORBIDDEN_FUTURE_CASES.includes(id)));

    const oracle = buildExpectedOracle(resolvedManifest());
    assert.equal(oracle.profile, IQC_PROFILE);
    assert.equal(oracle.resultSlot, IQC_RESULT_SLOT);
    assert.equal(oracle.caseSetDigest, computeCaseSetDigest());
    assert.equal(oracle.mandatoryTextGold.storedText, "营业额\n  按区域");
    assert.equal(oracle.mandatoryTextGold.originalCodePointLength, 9);
    assert.equal(oracle.mandatoryTextGold.truncated, false);
    assert.equal(oracle.mandatoryTextGold.scrubHits, 0);

    const minimal = oracle.inputs.find((entry) => entry.fixtureKey === "input-q-minimal-whitespace");
    assert.equal(minimal.stored, "营业额\n  按区域");
    assert.equal(minimal.originalLength, 9);
    assert.equal(minimal.truncated, false);
    assert.equal(minimal.scrubHits, 0);

    const combining = oracle.inputs.find((entry) => entry.fixtureKey === "input-q-nfc-combining");
    const precomposed = oracle.inputs.find((entry) => entry.fixtureKey === "input-q-nfc-precomposed");
    assert.equal(combining.compareKeyGroup, precomposed.compareKeyGroup);
    assert.equal(combining.compareKey, precomposed.compareKey);
    assert.notEqual(combining.stored, precomposed.stored);

    const long = oracle.inputs.find((entry) => entry.fixtureKey === "input-q-8001-codepoints");
    assert.equal(long.originalCodePointLength, 8001);
    assert.equal(long.storedCodePointLength, 8000);
    assert.equal(long.truncated, true);

    const creds = oracle.inputs.find((entry) => entry.fixtureKey === "input-q-credentials");
    assert.equal(creds.scrubHits, 3);
    assert.ok(creds.stored.includes("password=[REDACTED]"));
    assert.ok(creds.stored.includes("Bearer [REDACTED]"));
    assert.ok(creds.stored.includes("alice@example.com"));
    assert.ok(creds.stored.includes("13800138000"));
    assert.ok(!creds.stored.includes("sk-uat"));
    const jsonCreds = oracle.inputs.find((entry) => entry.fixtureKey === "input-q-json-credentials");
    assert.equal(jsonCreds.scrubHits, 2);
    assert.ok(jsonCreds.stored.includes('"password":"[REDACTED]"'));
    assert.ok(jsonCreds.stored.includes('"token":"[REDACTED]"'));
  });

  it("validates prepare/resolved manifests, rejects shared demo projects and future cases", () => {
    const prepare = basePrepareManifest();
    assert.deepEqual(validatePrepareManifest(prepare), []);

    const shared = basePrepareManifest({
      environment: { ...prepare.environment, projectName: "lucy-demo" }
    });
    assert.ok(validatePrepareManifest(shared).some((msg) => msg.includes("shared demo")));

    const missingCase = basePrepareManifest({ caseSet: IQC_CASE_SET.slice(0, 12) });
    assert.ok(validatePrepareManifest(missingCase).some((msg) => msg.includes("missing required case")));

    const future = basePrepareManifest({
      caseSet: [...IQC_CASE_SET.slice(0, 12), "SC-13"]
    });
    assert.ok(validatePrepareManifest(future).some((msg) => msg.includes("unknown or out-of-profile")));

    const resolved = resolvedManifest();
    assert.deepEqual(validateResolvedManifest(resolved), []);
    const missingDigest = resolvedManifest({ oracle: {} });
    assert.ok(validateResolvedManifest(missingDigest).some((msg) => msg.includes("expected manifest digest")));
    const missingHostVersion = resolvedManifest({ host: { version: undefined, binaryDigest: undefined, binarySha256: undefined } });
    assert.ok(validateResolvedManifest(missingHostVersion).some((msg) => msg.includes("host version")));
  });

  it("CLI check/oracle/cleanup honor phases and refuse shared demo writes", async () => {
    const dir = await makeTempDir("lucy-iqc-fixtures-");
    const preparePath = await writeJson(path.join(dir, "prepare.json"), basePrepareManifest());
    const outDir = path.join(dir, "out");
    assert.equal(
      await silence(() => runIqcFixturesCli(["check", "--manifest", preparePath, "--out", outDir, "--phase", "prepare"])),
      0
    );
    // check --phase resolved rejects prepare manifest (missing resolved fields).
    assert.equal(
      await silence(() => runIqcFixturesCli(["check", "--manifest", preparePath, "--out", outDir, "--phase", "resolved"])),
      2
    );
    // check without explicit phase exits 2.
    assert.equal(
      await silence(() => runIqcFixturesCli(["check", "--manifest", preparePath, "--out", outDir])),
      2
    );
    assert.equal(
      await silence(() => runIqcFixturesCli(["oracle", "--manifest", preparePath, "--out", path.join(dir, "oracle")])),
      0
    );
    const expectedRaw = await readFile(path.join(dir, "oracle", "expected.json"), "utf8");
    const expected = JSON.parse(expectedRaw);
    assert.deepEqual(validateExpectedManifest(expected, JSON.parse(await readFile(preparePath, "utf8"))), []);
    assert.equal(expected.mandatoryTextGold.originalCodePointLength, 9);

    // Seed refuses a shared demo project.
    const sharedPath = await writeJson(
      path.join(dir, "prepare-shared.json"),
      basePrepareManifest({
        environment: { ...basePrepareManifest().environment, projectName: "lucy-demo" }
      })
    );
    assert.equal(
      await silence(() => runIqcFixturesCli(["seed", "--manifest", sharedPath, "--out", path.join(dir, "seed-shared")])),
      2
    );
    process.env.IQC_ALLOW_METADATA_ONLY_SEED = "1";
    try {
      assert.equal(
        await silence(() => runIqcFixturesCli(["seed", "--manifest", preparePath, "--out", path.join(dir, "seed")])),
        0
      );
    } finally {
      delete process.env.IQC_ALLOW_METADATA_ONLY_SEED;
    }
    // Live seed without an isolated container must fail closed (exit 2).
    assert.equal(
      await silence(() => runIqcFixturesCli(["seed", "--manifest", preparePath, "--out", path.join(dir, "seed-live")])),
      2
    );
    const seedMeta = JSON.parse(await readFile(path.join(dir, "seed", "seed-metadata.json"), "utf8"));
    assert.equal(seedMeta.isolatedProject, "lucy-iqc-v043-iso");
    assert.equal(seedMeta.command, "seed");
  });
});

describe("REQ-0218 IQC-v043 artifact-backed cases", () => {
  it("requires every phase artifact to pass", () => {
    assert.deepEqual(
      evaluatePhaseArtifacts(null, ["budget-off"]),
      { status: "BLOCKED", reason: "phase_results_artifact_missing" }
    );
    assert.equal(
      evaluatePhaseArtifacts({ phases: [{ phase: "budget-off", status: "PASS" }] }, ["budget-off", "legacy"]).status,
      "BLOCKED"
    );
    assert.equal(
      evaluatePhaseArtifacts(
        {
          phases: [
            { phase: "budget-off", status: "PASS" },
            { phase: "legacy", status: "PASS" },
            { phase: "budget-threshold", status: "PASS" }
          ]
        },
        ["budget-off", "legacy", "budget-threshold"]
      ).status,
      "PASS"
    );
  });

  it("evaluates Base comparison checks without turning missing evidence into PASS", () => {
    assert.equal(evaluateBaseCompareArtifact(null, "result_set_equal").status, "BLOCKED");
    assert.equal(
      evaluateBaseCompareArtifact({ checks: [{ name: "result_set_equal", ok: true }] }, "result_set_equal").status,
      "PASS"
    );
    assert.equal(
      evaluateBaseCompareArtifact({ checks: [{ name: "result_set_equal", ok: false }] }, "result_set_equal").status,
      "FAIL"
    );
  });

  it("requires both host arms to pass", () => {
    assert.equal(evaluateHostCaptureArtifacts(null, null).status, "BLOCKED");
    assert.equal(
      evaluateHostCaptureArtifacts({ verdict: "PASS" }, { verdict: "FAIL" }).status,
      "FAIL"
    );
    assert.equal(
      evaluateHostCaptureArtifacts({ verdict: "PASS" }, { verdict: "PASS" }).status,
      "PASS"
    );
  });
});

describe("REQ-0218 IQC-v043 strict suite runner", () => {
  it("parses strict case selection and rejects unknown/duplicate/future ids", () => {
    assert.deepEqual(parseSelectedCases("all"), { selected: [...IQC_CASE_SET], partial: false });
    assert.deepEqual(parseSelectedCases("IQC-R0,IQC-08"), { selected: ["IQC-R0", "IQC-08"], partial: true });
    assert.ok(parseSelectedCases("IQC-99").error);
    assert.ok(parseSelectedCases("IQC-01,IQC-01").error);
    assert.ok(parseSelectedCases("SC-13").error);
    assert.ok(parseSelectedCases("").error);
  });

  it("exits 2 when runtime is unreachable and records profile/caseSetDigest/verdict", async () => {
    const dir = await makeTempDir("lucy-iqc-runner-blocked-");
    const manifest = resolvedManifest({
      environment: { ...basePrepareManifest().environment, mcpUrl: "http://127.0.0.1:1/mcp" }
    });
    const expected = buildExpectedOracle(manifest);
    const expectedRaw = `${JSON.stringify(expected, null, 2)}\n`;
    const expectedPath = await writeText(path.join(dir, "expected.json"), expectedRaw);
    manifest.oracle = { expectedSha256: sha256Hex(expectedRaw) };
    const manifestPath = await writeJson(path.join(dir, "run-manifest.resolved.json"), manifest);
    assert.deepEqual(validateResolvedManifest(manifest), []);

    const outDir = path.join(dir, "out");
    const code = await silence(() =>
      runIqcSuite([
        "--profile", "v043",
        "--manifest", manifestPath,
        "--expected", expectedPath,
        "--case", "all",
        "--strict",
        "--out", outDir
      ])
    );
    assert.equal(code, 2);
    const result = JSON.parse(await readFile(path.join(outDir, "result.json"), "utf8"));
    assert.equal(result.profile, IQC_PROFILE);
    assert.equal(result.resultSlot, IQC_RESULT_SLOT);
    assert.equal(result.caseSetDigest, computeCaseSetDigest());
    assert.equal(result.verdict, "BLOCKED");
    assert.equal(result.partial, false);
    assert.equal(result.selectedCaseSet.length, 13);
    assert.equal(result.cases["IQC-R0"].status, "BLOCKED");
    const evidenceLines = (await readFile(path.join(outDir, "evidence-index.jsonl"), "utf8"))
      .trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(evidenceLines.length, 13);
    assert.ok(evidenceLines.every((entry) => entry.profile === IQC_PROFILE && entry.entryDigest));
  });

  it("rejects invalid case ids and expected digest mismatch with exit 2", async () => {
    const dir = await makeTempDir("lucy-iqc-runner-invalid-");
    const manifest = resolvedManifest();
    const expected = buildExpectedOracle(manifest);
    const expectedRaw = `${JSON.stringify(expected, null, 2)}\n`;
    const expectedPath = await writeText(path.join(dir, "expected.json"), expectedRaw);
    manifest.oracle = { expectedSha256: sha256Hex(expectedRaw) };
    const manifestPath = await writeJson(path.join(dir, "run-manifest.resolved.json"), manifest);

    assert.equal(
      await silence(() =>
        runIqcSuite([
          "--profile", "v043", "--manifest", manifestPath, "--expected", expectedPath,
          "--case", "IQC-99", "--strict", "--out", path.join(dir, "out-bad-case")
        ])
      ),
      2
    );
    manifest.oracle = { expectedSha256: sha256Hex("tampered") };
    const tamperedPath = await writeJson(path.join(dir, "tampered-manifest.json"), manifest);
    assert.equal(
      await silence(() =>
        runIqcSuite([
          "--profile", "v043", "--manifest", tamperedPath, "--expected", expectedPath,
          "--case", "all", "--strict", "--out", path.join(dir, "out-tampered")
        ])
      ),
      2
    );
  });

  it("passes IQC-R0 partial subset against reachable runtime and blocks live cases", async () => {
    const server = createServer((req, res) => {
      req.on("data", () => {});
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: "iqc", result: {} }));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = server.address().port;
      const dir = await makeTempDir("lucy-iqc-runner-live-");
      const manifest = resolvedManifest({
        environment: { ...basePrepareManifest().environment, mcpUrl: `http://127.0.0.1:${port}/mcp` }
      });
      const expected = buildExpectedOracle(manifest);
      const expectedRaw = `${JSON.stringify(expected, null, 2)}\n`;
      const expectedPath = await writeText(path.join(dir, "expected.json"), expectedRaw);
      manifest.oracle = { expectedSha256: sha256Hex(expectedRaw) };
      const manifestPath = await writeJson(path.join(dir, "run-manifest.resolved.json"), manifest);

      const r0Out = path.join(dir, "out-r0");
      const r0Code = await silence(() =>
        runIqcSuite([
          "--profile", "v043", "--manifest", manifestPath, "--expected", expectedPath,
          "--case", "IQC-R0", "--strict", "--out", r0Out
        ])
      );
      assert.equal(r0Code, 0);
      const r0Result = JSON.parse(await readFile(path.join(r0Out, "result.json"), "utf8"));
      assert.equal(r0Result.verdict, "PARTIAL_PASS");
      assert.equal(r0Result.partial, true);
      assert.equal(r0Result.cases["IQC-R0"].status, "PASS");

      const allOut = path.join(dir, "out-all");
      const allCode = await silence(() =>
        runIqcSuite([
          "--profile", "v043", "--manifest", manifestPath, "--expected", expectedPath,
          "--case", "all", "--strict", "--out", allOut
        ])
      );
      assert.equal(allCode, 2);
      const allResult = JSON.parse(await readFile(path.join(allOut, "result.json"), "utf8"));
      assert.equal(allResult.verdict, "BLOCKED");
      assert.equal(allResult.cases["IQC-R0"].status, "PASS");
      assert.equal(allResult.cases["IQC-12"].status, "BLOCKED");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("REQ-0218 IQC-v043 fixed real-host capture", () => {
  it("rejects invalid arguments and enforces resolved manifest for the candidate arm", async () => {
    const dir = await makeTempDir("lucy-iqc-host-invalid-");
    assert.equal(
      await silence(() => runIqcHostCapture(["--manifest", "missing.json", "--arm", "bogus", "--identity", "active", "--out", path.join(dir, "o0")])),
      2
    );
    const preparePath = await writeJson(path.join(dir, "prepare.json"), basePrepareManifest());
    const outDir = path.join(dir, "out-candidate-prepare");
    const code = await silence(() =>
      runIqcHostCapture(["--manifest", preparePath, "--arm", "candidate", "--identity", "active", "--out", outDir])
    );
    assert.equal(code, 2);
    const result = JSON.parse(await readFile(path.join(outDir, "result.json"), "utf8"));
    assert.equal(result.verdict, "BLOCKED");
    assert.ok(result.reasons.some((reason) => reason.includes("resolved manifest")));
  });

  it("drives the fixed host for the base active arm, archives raw logs, and writes the base attachment", async () => {
    const dir = await makeTempDir("lucy-iqc-host-base-");
    await writeFile(path.join(dir, "token.txt"), "secret-token-value\n", "utf8");
    const scriptPath = await createFakeHostScript(dir, "fake-host-active.mjs", { mode: "active-begin" });
    const manifest = basePrepareManifest({
      host: {
        name: "codex",
        binaryPath: scriptPath,
        model: "test-model",
        version: "fake-host 1.2.3",
        configDigest: "config-digest"
      },
      identities: [
        { label: "ID-A", participation: "active", workloadClass: "interactive", bearerTokenFile: "token.txt" },
        { label: "ID-I", participation: "inactive", workloadClass: "interactive" }
      ]
    });
    const manifestPath = await writeJson(path.join(dir, "prepare.json"), manifest);
    const outDir = path.join(dir, "out");
    const code = await silence(() =>
      runIqcHostCapture(["--manifest", manifestPath, "--arm", "base", "--identity", "active", "--out", outDir])
    );
    assert.equal(code, 0);
    const result = JSON.parse(await readFile(path.join(outDir, "result.json"), "utf8"));
    assert.equal(result.verdict, "PASS");
    assert.equal(result.arm, "base");
    assert.equal(result.profile, IQC_PROFILE);
    assert.equal(result.caseSetDigest, computeCaseSetDigest());
    assert.equal(result.host.model, "test-model");
    assert.equal(result.host.version, "fake-host 1.2.3");
    assert.equal(result.questions.length, 2);
    assert.equal(result.questions[0].capturePath, "begin");
    assert.equal(result.questions[0].followUpArg, false);
    assert.equal(result.questions[1].capturePath, "begin");
    assert.equal(result.questions[1].followUpArg, true);
    assert.equal(result.questions[1].relationRecorded, "follow_up");

    const attachment = JSON.parse(await readFile(path.join(outDir, "base-attachment.json"), "utf8"));
    assert.equal(attachment.kind, "iqc-host-base-attachment");
    assert.deepEqual(attachment.perQuestionCalls, { q1: 1, q2: 1 });

    // Raw per-question logs are archived and contain the actual host output.
    const logFiles = await readdir(path.join(outDir, "logs"));
    assert.ok(logFiles.some((name) => name.includes("q1.attempt1.stdout.log")));
    assert.ok(logFiles.some((name) => name.includes("q2.attempt1.stdout.log")));
    const rawLog = await readFile(path.join(outDir, "logs", "q1.attempt1.stdout.log"), "utf8");
    assert.ok(rawLog.includes("lucy_begin_question"));

    // Never persist the token value into evidence/config files.
    const configRaw = await readFile(path.join(outDir, "codex-home", "config.toml"), "utf8");
    assert.ok(!configRaw.includes("secret-token-value"));
    const resultRaw = await readFile(path.join(outDir, "result.json"), "utf8");
    assert.ok(!resultRaw.includes("secret-token-value"));
  });

  it("passes candidate inactive param path when call-count delta is 0 and fails on nonzero delta", async () => {
    const dir = await makeTempDir("lucy-iqc-host-candidate-");
    const paramScript = await createFakeHostScript(dir, "fake-host-param.mjs", { mode: "inactive-param" });
    const twoCallScript = await createFakeHostScript(dir, "fake-host-two.mjs", { mode: "inactive-two-calls" });
    const baseline = { perQuestionCalls: { q1: 1, q2: 1 } };

    const makeCandidate = async (scriptPath, baselineCounts, name) => {
      const manifest = resolvedManifest({
        host: {
          name: "codex",
          binaryPath: scriptPath,
          model: "test-model",
          version: "fake-host 1.2.3",
          configDigest: "config-digest"
        },
        hostCapture: {
          baseline: { perQuestionCalls: baselineCounts },
          questions: [
            { id: "q1", text: Q1, followUp: false },
            { id: "q2", text: Q2, followUp: true }
          ]
        }
      });
      const manifestPath = await writeJson(path.join(dir, `${name}.json`), manifest);
      const outDir = path.join(dir, `${name}-out`);
      const code = await silence(() =>
        runIqcHostCapture(["--manifest", manifestPath, "--arm", "candidate", "--identity", "inactive", "--out", outDir])
      );
      const result = JSON.parse(await readFile(path.join(outDir, "result.json"), "utf8"));
      return { code, result };
    };

    const passRun = await makeCandidate(paramScript, baseline.perQuestionCalls, "pass");
    assert.equal(passRun.code, 0);
    assert.equal(passRun.result.verdict, "PASS");
    assert.equal(passRun.result.questions[0].capturePath, "param");
    assert.equal(passRun.result.questions[0].delta, 0);
    assert.equal(passRun.result.questions[1].relationRecorded, "follow_up");

    const failRun = await makeCandidate(twoCallScript, baseline.perQuestionCalls, "delta");
    assert.equal(failRun.code, 1);
    assert.equal(failRun.result.verdict, "FAIL");
    assert.equal(failRun.result.reason, "host_call_count_delta_nonzero");
  });

  it("fails when the host never passes original text or uses the wrong capture path", async () => {
    const dir = await makeTempDir("lucy-iqc-host-fail-");
    const beginOnlyScript = await createFakeHostScript(dir, "fake-host-begin-only.mjs", { mode: "inactive-begin-only" });
    const noQuestionScript = await createFakeHostScript(dir, "fake-host-no-question.mjs", { mode: "no-question" });

    const runInactive = async (scriptPath, name) => {
      const manifest = resolvedManifest({
        host: {
          name: "codex",
          binaryPath: scriptPath,
          model: "test-model",
          version: "fake-host 1.2.3",
          configDigest: "config-digest"
        },
        hostCapture: {
          baseline: { perQuestionCalls: { q1: 1 } },
          questions: [{ id: "q1", text: Q1, followUp: false }]
        }
      });
      const manifestPath = await writeJson(path.join(dir, `${name}.json`), manifest);
      const outDir = path.join(dir, `${name}-out`);
      const code = await silence(() =>
        runIqcHostCapture(["--manifest", manifestPath, "--arm", "candidate", "--identity", "inactive", "--out", outDir])
      );
      return { code, result: JSON.parse(await readFile(path.join(outDir, "result.json"), "utf8")) };
    };

    const mismatch = await runInactive(beginOnlyScript, "path-mismatch");
    assert.equal(mismatch.code, 1);
    assert.equal(mismatch.result.verdict, "FAIL");
    assert.equal(mismatch.result.reason, "host_capture_path_mismatch");
    assert.equal(mismatch.result.questions[0].attempts.length, 3);

    const missingQuestion = await runInactive(noQuestionScript, "no-question");
    assert.equal(missingQuestion.code, 1);
    assert.equal(missingQuestion.result.verdict, "FAIL");
    assert.equal(missingQuestion.result.reason, "host_question_not_passed");
  });

  it("blocks when model, host version or per-question logs are missing", async () => {
    const dir = await makeTempDir("lucy-iqc-host-blocked-");
    const silentScript = await createFakeHostScript(dir, "fake-host-silent.mjs", { mode: "silent" });
    const noVersionScript = await createFakeHostScript(dir, "fake-host-no-version.mjs", { mode: "active-begin", version: "" });

    const baseManifest = (hostOverrides = {}) => basePrepareManifest({
      host: {
        name: "codex",
        binaryPath: silentScript,
        model: "test-model",
        version: "fake-host 1.2.3",
        configDigest: "config-digest",
        ...hostOverrides
      }
    });

    // Missing model -> BLOCKED exit 2.
    const missingModelManifest = baseManifest();
    delete missingModelManifest.host.model;
    const missingModelPath = await writeJson(path.join(dir, "no-model.json"), missingModelManifest);
    const missingModelOut = path.join(dir, "out-no-model");
    assert.equal(
      await silence(() =>
        runIqcHostCapture(["--manifest", missingModelPath, "--arm", "base", "--identity", "active", "--out", missingModelOut])
      ),
      2
    );
    const missingModelResult = JSON.parse(await readFile(path.join(missingModelOut, "result.json"), "utf8"));
    assert.equal(missingModelResult.verdict, "BLOCKED");
    assert.ok(missingModelResult.reasons.some((reason) => reason.includes("host.model")));

    // Missing host version -> BLOCKED exit 2.
    const noVersionManifest = baseManifest({ binaryPath: noVersionScript, version: undefined });
    const noVersionPath = await writeJson(path.join(dir, "no-version.json"), noVersionManifest);
    const noVersionOut = path.join(dir, "out-no-version");
    assert.equal(
      await silence(() =>
        runIqcHostCapture(["--manifest", noVersionPath, "--arm", "base", "--identity", "active", "--out", noVersionOut])
      ),
      2
    );
    const noVersionResult = JSON.parse(await readFile(path.join(noVersionOut, "result.json"), "utf8"));
    assert.equal(noVersionResult.verdict, "BLOCKED");
    assert.equal(noVersionResult.reason, "host_version_missing");

    // Missing per-question logs (empty stdout) -> BLOCKED exit 2.
    const silentPath = await writeJson(path.join(dir, "silent.json"), baseManifest());
    const silentOut = path.join(dir, "out-silent");
    assert.equal(
      await silence(() =>
        runIqcHostCapture(["--manifest", silentPath, "--arm", "base", "--identity", "active", "--out", silentOut])
      ),
      2
    );
    const silentResult = JSON.parse(await readFile(path.join(silentOut, "result.json"), "utf8"));
    assert.equal(silentResult.verdict, "BLOCKED");
    assert.equal(silentResult.reason, "host_log_missing:q1:attempt1");
  });

  it("parses Codex-style JSONL tool calls without double-counting item events", () => {
    const log = [
      JSON.stringify({ type: "thread.started", thread_id: "t-9", model: "m" }),
      JSON.stringify({
        type: "item.started",
        item: { id: "c1", type: "mcp_tool_call", tool: "lucy_begin_question", arguments: { question: Q1 } }
      }),
      JSON.stringify({
        type: "item.completed",
        item: { id: "c1", type: "mcp_tool_call", tool: "lucy_begin_question", arguments: { question: Q1 } }
      }),
      JSON.stringify({
        type: "item.completed",
        item: { id: "c2", type: "mcp_tool_call", tool: "lucy_query", arguments: { limit: 10 } }
      })
    ].join("\n");
    const parsed = extractToolCallsFromLog(log);
    assert.equal(parsed.parsedEvents, 4);
    assert.equal(parsed.threadId, "t-9");
    assert.equal(parsed.reportedModel, "m");
    assert.equal(parsed.toolCalls.length, 2);
    assert.deepEqual(parsed.toolCalls.map((call) => call.name), ["lucy_begin_question", "lucy_query"]);
    assert.equal(parsed.toolCalls[0].args.question, Q1);
  });

  it("parses mcode stream-json multi-frame tool_call items and object models", () => {
    const log = [
      JSON.stringify({ type: "exec.started", sessionId: "mvs_x", runId: "r1", sequence: 1 }),
      JSON.stringify({
        type: "item.started",
        sessionId: "mvs_x",
        item: { id: "item_1", type: "tool_call", toolCall: { id: "tc_1", name: "mcp__lucy__begin_question", status: 4 } }
      }),
      JSON.stringify({
        type: "item.updated",
        sessionId: "mvs_x",
        item: { id: "item_1", type: "tool_call", toolCall: { id: "tc_1", name: "mcp__lucy__begin_question", status: 1, input: { question: Q2, followUp: true } } }
      }),
      JSON.stringify({
        type: "item.completed",
        sessionId: "mvs_x",
        item: { id: "item_1", type: "tool_call", toolCall: { id: "tc_1", name: "mcp__lucy__begin_question", status: 2, output: "ok" } }
      }),
      JSON.stringify({
        type: "exec.completed",
        sessionId: "mvs_x",
        model: { providerId: "minimax", modelId: "DeepSeek-Flash", variant: "thinking" }
      })
    ].join("\n");
    const parsed = extractToolCallsFromLog(log);
    assert.equal(parsed.parsedEvents, 5);
    assert.equal(parsed.threadId, "mvs_x");
    assert.equal(parsed.reportedModel, "minimax/DeepSeek-Flash");
    assert.equal(parsed.toolCalls.length, 1);
    assert.equal(parsed.toolCalls[0].name, "mcp__lucy__begin_question");
    assert.equal(parsed.toolCalls[0].args.question, Q2);
    assert.equal(parsed.toolCalls[0].args.followUp, true);
  });

  it("builds mcode exec arguments with --session only on follow-up questions", () => {
    const base = {
      host: { kind: "mcode" },
      binary: "/opt/mcode",
      commandPrefix: [],
      model: "minimax/DeepSeek-Flash",
      workDir: "/tmp/host-work",
      lastMessageFile: "/tmp/host-work/q1.txt",
      prompt: "hello"
    };
    const first = buildHostArgs({ ...base, sessionId: null, isFollowUp: false });
    assert.deepEqual(first, [
      "exec",
      "--cwd", "/tmp/host-work",
      "--model", "minimax/DeepSeek-Flash",
      "--output-format", "stream-json",
      "--no-ptc",
      "--max-steps", "8",
      "--output-last-message", "/tmp/host-work/q1.txt",
      "hello"
    ]);
    const followUp = buildHostArgs({ ...base, sessionId: "mvs_x", isFollowUp: true });
    assert.ok(followUp.includes("--session"));
    assert.equal(followUp[followUp.indexOf("--session") + 1], "mvs_x");
    assert.equal(followUp[followUp.length - 1], "hello");
    assert.equal(inferHostKind({}, "/Users/x/.minimax-code/bin/mcode"), "mcode");
    assert.equal(inferHostKind({ kind: "codex" }, "/opt/mcode"), "codex");
    const templated = buildHostArgs({ ...base, host: { invocation: ["bin", "--q", "{prompt}"] }, isFollowUp: false });
    assert.deepEqual(templated, ["bin", "--q", "hello"]);
  });

  it("drives an mcode-kind host, merges streamed frames, and writes a token-free .mcp.json", async () => {
    const dir = await makeTempDir("lucy-iqc-host-mcode-");
    await writeFile(path.join(dir, "token.txt"), "secret-token-value\n", "utf8");
    const scriptPath = await createFakeHostScript(dir, "fake-mcode-host.mjs", { mode: "mcode-inactive-param" });
    const manifest = resolvedManifest({
      host: {
        kind: "mcode",
        name: "mcode",
        binaryPath: scriptPath,
        model: "minimax/DeepSeek-Flash",
        version: "0.8.8",
        configDigest: "config-digest"
      },
      identities: [
        { label: "ID-A", participation: "active", workloadClass: "interactive" },
        { label: "ID-I", participation: "inactive", workloadClass: "interactive", bearerTokenFile: "token.txt" }
      ],
      hostCapture: {
        baseline: { perQuestionCalls: { q1: 1, q2: 1 } },
        questions: [
          { id: "q1", text: Q1, followUp: false },
          { id: "q2", text: Q2, followUp: true }
        ]
      }
    });
    const manifestPath = await writeJson(path.join(dir, "resolved.json"), manifest);
    const outDir = path.join(dir, "out");
    const code = await silence(() =>
      runIqcHostCapture(["--manifest", manifestPath, "--arm", "candidate", "--identity", "inactive", "--out", outDir])
    );
    assert.equal(code, 0);
    const result = JSON.parse(await readFile(path.join(outDir, "result.json"), "utf8"));
    assert.equal(result.verdict, "PASS");
    assert.equal(result.host.kind, "mcode");
    assert.equal(result.host.mcpConfigFile, "host-work/.mcp.json");
    assert.equal(result.questions[0].capturePath, "param");
    assert.equal(result.questions[0].toolCallCount, 1);
    assert.equal(result.questions[1].relationRecorded, "follow_up");
    const mcpRaw = await readFile(path.join(outDir, "host-work", ".mcp.json"), "utf8");
    const mcp = JSON.parse(mcpRaw);
    assert.equal(mcp.mcpServers.lucy.type, "http");
    assert.equal(mcp.mcpServers.lucy.headers.Authorization, "Bearer ${LUCY_IQC_BEARER_TOKEN}");
    assert.ok(!mcpRaw.includes("secret-token-value"));
  });
});
