#!/usr/bin/env node
/**
 * UAT-CTX-DEFAULT 正式跑次编排器（P1-77／REQ-030-098，2026-12-13 精简口径）。
 *
 * 判定器与单题采集器分别复用 `context-default-adoption.mjs`／`context-default-adoption-run.mjs`；
 * 本文件只负责把「live 逐题」「协议层 initialize A/B」「01/05 与 02/03/04 首尝试重复采样」
 * 串成一份可复算回执，避免人工拼接导致证据口径漂移。
 *
 * 子命令：
 *   live    --host kscc --evidence <seed> --tokens <tokens.json> --expected-file <expected-06.json> --out <dir>
 *   init    --side a|b --samples 12 --mcp-url <url> --tokens <tokens.json> --out <init-side.json>
 *   repeat  --group mainPath|dependent --runs 3 --host kscc --evidence <seed> --tokens <tokens.json> --out <perf.json>
 *   judge   --live <receipts-live.json> --init-a <a.json> --init-b <b.json> --mainpath <m.json> --dependent <d.json> --out <dir>
 *
 * token 只经文件读取（0600，inbox 内），不进 argv；回执内只保留指纹。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateAdapter } from "../e2e/adapters/_contract.mjs";
import {
  CASE_PROMPTS,
  parseStreamJsonl,
  reconcileCalls,
  RECONCILE_RULE,
  runCaseOnce
} from "./context-default-adoption-run.mjs";
import { DEPS, INFO_CASES, classifyTool, judgeAdoption, judgeJourney } from "./context-default-adoption.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha256 = (s) => createHash("sha256").update(String(s ?? "")).digest("hex");
const finite = (v) => typeof v === "number" && Number.isFinite(v);

const LIVE_CASES = ["01", "02", "02E", "03", "03E", "04", "04E", "05", "06a", "06b", "06c", "06d", "06e"];
const MAIN_PATH_CASES = ["01", "05"];
const DEPENDENT_CASES = ["02", "03", "04"];

const arg = (argv, name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const flag = (argv, name) => argv.includes(`--${name}`);
const readJson = (file) => JSON.parse(readFileSync(path.resolve(ROOT, file), "utf8"));
const writeJson = (file, value) => {
  const target = path.resolve(ROOT, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
  return target;
};

function parseArgs(argv) {
  return {
    host: arg(argv, "host", "kscc"),
    mcpUrl: arg(argv, "mcp-url", "http://127.0.0.1:57881/mcp"),
    container: arg(argv, "lucy-container", "compose-lucy-1"),
    timeoutMs: Number(arg(argv, "timeout-ms", "180000")),
    evidence: arg(argv, "evidence", ""),
    tokens: arg(argv, "tokens", ""),
    expectedFile: arg(argv, "expected-file", ""),
    out: arg(argv, "out", ""),
    cases: String(arg(argv, "cases", "")).split(",").map((s) => s.trim()).filter(Boolean),
    side: arg(argv, "side", ""),
    samples: Number(arg(argv, "samples", "12")),
    group: arg(argv, "group", ""),
    runs: Number(arg(argv, "runs", "3")),
    live: arg(argv, "live", ""),
    initA: arg(argv, "init-a", ""),
    initB: arg(argv, "init-b", ""),
    mainpath: arg(argv, "mainpath", ""),
    dependent: arg(argv, "dependent", ""),
    token: arg(argv, "token", ""),
    image: arg(argv, "image", "project-lucy:demo")
  };
}

function tokenFor(tokens, caseId) {
  const key = /^06[a-e]$/.test(caseId) ? caseId : caseId === "05" ? "05" : "main";
  const entry = tokens?.tokens?.[key];
  if (!entry?.token) throw new Error(`missing token for identity ${key} (case ${caseId})`);
  return { identity: key, token: entry.token, fp: entry.fp, agentId: entry.agentId };
}

function expectFaults(journey, expected) {
  const faultTools = expected?.faultTools;
  if (!Array.isArray(faultTools)) return;
  for (const call of journey.calls) {
    const ok = call.httpStatus === 200 && !call.rpcError && !call.timedOut && !call.aborted;
    if (faultTools.includes(call.tool) && !ok) call.expectedFailure = true;
  }
}

async function prepareHost(opts, outDir) {
  const adapterModule = await import(`../e2e/adapters/${opts.host}.mjs`);
  const problems = validateAdapter(adapterModule);
  if (problems.length) throw new Error(`adapter ${opts.host} invalid: ${problems.join(", ")}`);
  const probe = adapterModule.probe({
    env: process.env,
    spawnSync: (file, args, spawnOpts) => {
      try {
        const stdout = execFileSync(file, args, { ...spawnOpts, encoding: "utf8" });
        return { status: 0, stdout, stderr: "" };
      } catch (error) {
        return { status: error.status ?? 1, stdout: error.stdout ?? "", stderr: error.stderr ?? String(error) };
      }
    }
  });
  if (probe.status !== "ready") throw new Error(`host ${opts.host} probe BLOCKED: ${probe.reasons.join("; ")}`);
  const workDir = mkdtempSync(path.join(os.tmpdir(), "ctx-default-uat-"));
  const prepared = adapterModule.prepare({ workDir, mcpUrl: opts.mcpUrl });
  return { adapterModule, probe, workDir, prepared };
}

async function captureCase({ opts, hostCtx, evidence, expectedByCase, caseId, tokens, outDir, suffix = "" }) {
  const question = CASE_PROMPTS[caseId];
  if (!question) throw new Error(`no prompt for case ${caseId}`);
  const identity = tokenFor(tokens, caseId);
  const windowStart = new Date().toISOString();
  const capture = await runCaseOnce({
    adapter: hostCtx.adapterModule,
    binaryPath: hostCtx.probe.binaryPath,
    prepared: hostCtx.prepared,
    question,
    workDir: hostCtx.workDir,
    token: identity.token,
    timeoutMs: opts.timeoutMs,
    outFile: path.join(outDir, `${opts.host}-${caseId}${suffix ? `-${suffix}` : ""}.jsonl`)
  });
  const windowEnd = new Date().toISOString();
  const journey = parseStreamJsonl(capture.stdout, { caseId, host: opts.host, offline: false, lineTs: capture.lineTs });
  journey.id = `${opts.host}-${caseId}${suffix ? `-${suffix}` : ""}`;
  journey.capture = {
    timedOut: capture.timedOut,
    exitCode: capture.exitCode,
    signal: capture.signal,
    spawnError: capture.spawnError,
    processWallMs: capture.wallMs
  };
  const recon = reconcileCalls(journey.calls, {
    container: opts.container,
    agentId: identity.agentId ?? "",
    windowStart,
    windowEnd,
    ev: evidence
  });
  const infoOverride = caseId === "02"
    ? { deps: [], optionalDeps: [DEPS.wiki] }
    : INFO_CASES.includes(caseId)
      ? { deps: [], optionalDeps: [DEPS.skillBacklog, DEPS.skillBrief, DEPS.wiki] }
      : {};
  const expected = {
    ...(evidence?.fingerprints ? { fingerprints: evidence.fingerprints } : {}),
    ...infoOverride,
    ...(expectedByCase?.[caseId] ?? {})
  };
  if (Object.keys(expected).length) journey.expected = expected;
  expectFaults(journey, expected);
  return {
    journey,
    identity,
    window: { caseId, start: windowStart, end: windowEnd, matched: recon.matched, unmatched: recon.unmatched, timedOut: capture.timedOut, stdoutLines: capture.stdoutLines, wallMs: capture.wallMs }
  };
}

function perfSample(journey, run) {
  const judged = judgeJourney(journey, {});
  const fails = judged.findings.filter((f) => f.severity === "fail");
  const blocked = judged.findings.filter((f) => f.severity === "blocked");
  const contextCalls = journey.calls.filter((c) => ["wiki_search", "wiki_read", "skill_search", "skill_read"].includes(classifyTool(c.tool))).length;
  const byDep = new Map();
  for (const call of journey.calls) {
    const kind = classifyTool(call.tool);
    if (!["wiki_search", "wiki_read", "skill_search", "skill_read"].includes(kind) || !call.dependency) continue;
    const bucket = byDep.get(call.dependency) ?? { searches: 0, reads: 0 };
    if (kind.endsWith("_search")) bucket.searches += 1;
    else bucket.reads += 1;
    byDep.set(call.dependency, bucket);
  }
  const maxLookupsPerDep = Math.max(0, ...[...byDep.values()].map((b) => b.searches));
  const maxReadsPerDep = Math.max(0, ...[...byDep.values()].map((b) => b.reads));
  const finalMs = finite(journey.timing?.finalAnswerMs) && finite(journey.timing?.submitMs)
    ? journey.timing.finalAnswerMs - journey.timing.submitMs
    : null;
  return {
    run,
    finalMs,
    correct: fails.length === 0 && blocked.length === 0,
    firstAttempt: journey.calls.every((c) => (c.attempt ?? 1) === 1),
    contextCalls,
    maxLookupsPerDep,
    maxReadsPerDep,
    failures: fails,
    blocked
  };
}

async function cmdLive(opts) {
  if (!opts.evidence || !opts.tokens) throw new Error("live requires --evidence and --tokens");
  const evidence = readJson(opts.evidence);
  const tokens = readJson(opts.tokens);
  const expectedByCase = opts.expectedFile ? readJson(opts.expectedFile) : {};
  const cases = opts.cases.length ? opts.cases : LIVE_CASES;
  const outDir = path.resolve(ROOT, opts.out || `inbox/uat-ctx-default-${new Date().toISOString().slice(0, 10)}/live-${opts.host}`);
  mkdirSync(outDir, { recursive: true });
  const hostCtx = await prepareHost(opts, outDir);

  const journeys = [];
  const windows = [];
  for (const caseId of cases) {
    const result = await captureCase({ opts, hostCtx, evidence, expectedByCase, caseId, tokens, outDir });
    journeys.push(result.journey);
    windows.push(result.window);
    const judged = judgeJourney(result.journey, {});
    const fails = judged.findings.filter((f) => f.severity === "fail");
    const blocked = judged.findings.filter((f) => f.severity === "blocked");
    console.log(`[live] ${opts.host}/${caseId} calls=${result.journey.calls.length} auditMatched=${result.window.matched} wall=${result.window.wallMs}ms fail=${fails.length} blocked=${blocked.length}`);
    if (fails.length || blocked.length) {
      console.log(`       findings: ${[...fails, ...blocked].map((f) => `${f.severity}:${f.code}`).join(",")}`);
    }
  }
  const receipts = {
    schema: "ctx-adoption-receipts/1",
    offlineReplay: false,
    runId: `live-${opts.host}-${new Date().toISOString().slice(0, 19)}`,
    plan: {
      hosts: [opts.host],
      scope: ["host", "perf"],
      requiredCases: cases.filter((caseId) => !INFO_CASES.includes(caseId)),
      caseSource: evidence?.marker ?? null
    },
    host: { id: opts.host, version: hostCtx.probe.version, model: hostCtx.probe.model, binaryPath: hostCtx.probe.binaryPath },
    journeys,
    reconciliation: { rule: RECONCILE_RULE, windows }
  };
  const receiptsPath = writeJson(path.join(opts.out || path.relative(ROOT, outDir), "receipts-live.json"), receipts);
  const verdict = judgeAdoption(receipts);
  writeJson(path.join(path.dirname(receiptsPath), "verdict-live.json"), verdict);
  console.log(`receipts -> ${receiptsPath}`);
  console.log(`live verdict=${verdict.verdict} codes=${verdict.codes.join(",")}`);
  return verdict.verdict === "PASS" ? 0 : 1;
}

function parseInitBody(text) {
  const trimmed = String(text ?? "").trim();
  try { return JSON.parse(trimmed); } catch { /* SSE */ }
  const data = trimmed.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).filter(Boolean);
  for (const chunk of data.reverse()) {
    try { return JSON.parse(chunk); } catch { /* keep looking */ }
  }
  return null;
}

async function initOnce(mcpUrl, token) {
  const start = performance.now();
  const response = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "uat-ctx-default-init", version: "1" } }
    })
  });
  const text = await response.text();
  const elapsed = performance.now() - start;
  return { status: response.status, elapsed, body: parseInitBody(text) };
}

async function cmdInit(opts) {
  if (!["a", "b"].includes(opts.side)) throw new Error("init requires --side a|b");
  if (!opts.tokens) throw new Error("init requires --tokens");
  const tokens = readJson(opts.tokens);
  const main = tokens?.tokens?.main;
  if (!main?.token) throw new Error("init: missing main token");

  for (let i = 0; i < 2; i += 1) await initOnce(opts.mcpUrl, main.token);
  const samples = [];
  let instructions = null;
  let status = null;
  for (let i = 0; i < opts.samples; i += 1) {
    const result = await initOnce(opts.mcpUrl, main.token);
    status = result.status;
    samples.push(Math.round(result.elapsed * 1000) / 1000);
    instructions = instructions ?? result.body?.result?.instructions ?? null;
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const nearest = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  const out = {
    side: opts.side,
    mcpUrl: opts.mcpUrl,
    status,
    samples,
    p50Ms: nearest(0.5),
    p95Ms: nearest(0.95),
    instructions: String(instructions ?? ""),
    instructionsBytes: Buffer.byteLength(String(instructions ?? "")),
    instructionsSha256: sha256(String(instructions ?? "")),
    capturedAt: new Date().toISOString()
  };
  const target = writeJson(opts.out || `inbox/uat-ctx-default-${new Date().toISOString().slice(0, 10)}/init-${opts.side}.json`, out);
  console.log(`[init] side=${opts.side} n=${samples.length} p50=${out.p50Ms}ms p95=${out.p95Ms}ms bytes=${out.instructionsBytes} sha256=${out.instructionsSha256.slice(0, 12)}`);
  console.log(`init -> ${target}`);
  return status === 200 && out.instructionsBytes > 0 ? 0 : 1;
}

async function cmdRepeat(opts) {
  if (!opts.evidence || !opts.tokens) throw new Error("repeat requires --evidence and --tokens");
  if (!["mainPath", "dependent"].includes(opts.group)) throw new Error("repeat requires --group mainPath|dependent");
  const evidence = readJson(opts.evidence);
  const tokens = readJson(opts.tokens);
  const expectedByCase = opts.expectedFile ? readJson(opts.expectedFile) : {};
  const cases = opts.cases.length ? opts.cases : (opts.group === "mainPath" ? MAIN_PATH_CASES : DEPENDENT_CASES);
  const outDir = path.resolve(ROOT, opts.out ? path.dirname(opts.out) : `inbox/uat-ctx-default-${new Date().toISOString().slice(0, 10)}/repeat-${opts.group}`);
  mkdirSync(outDir, { recursive: true });
  const hostCtx = await prepareHost(opts, outDir);
  const groups = [];
  let blockedSamples = 0;
  for (const caseId of cases) {
    const runs = [];
    for (let run = 1; run <= opts.runs; run += 1) {
      const result = await captureCase({ opts, hostCtx, evidence, expectedByCase, caseId, tokens, outDir, suffix: `run${run}` });
      const sample = perfSample(result.journey, run);
      blockedSamples += sample.blocked.length;
      runs.push(sample);
      console.log(`[${opts.group}] ${caseId} run=${run} finalMs=${sample.finalMs} correct=${sample.correct} ctx=${sample.contextCalls} lookups=${sample.maxLookupsPerDep} reads=${sample.maxReadsPerDep} first=${sample.firstAttempt} fail=${sample.failures.length} blocked=${sample.blocked.length}`);
    }
    groups.push({ host: opts.host, caseId, runs });
  }
  const target = writeJson(opts.out || path.join(path.relative(ROOT, outDir), `perf-${opts.group}.json`), { host: opts.host, group: opts.group, runsPerCase: opts.runs, groups });
  console.log(`perf -> ${target}`);
  return blockedSamples === 0 ? 0 : 3;
}

function imageInfo(image = "project-lucy:demo") {
  try {
    const raw = execFileSync("docker", ["image", "inspect", image, "--format", "{{json .}}"], { encoding: "utf8" });
    const info = JSON.parse(raw);
    return { id: info.Id, repoTags: info.RepoTags, created: info.Created };
  } catch (error) {
    return { error: String(error).slice(0, 200) };
  }
}

function healthInfo() {
  try {
    return JSON.parse(execFileSync("curl", ["-s", "http://127.0.0.1:55176/api/health"], { encoding: "utf8" }))?.data ?? null;
  } catch {
    return null;
  }
}

async function cmdJudge(opts) {
  for (const [name, file] of [["live", opts.live], ["init-a", opts.initA], ["init-b", opts.initB], ["mainpath", opts.mainpath], ["dependent", opts.dependent]]) {
    if (!file || !existsSync(path.resolve(ROOT, file))) throw new Error(`judge requires --${name} <file>`);
  }
  const live = readJson(opts.live);
  const initA = readJson(opts.initA);
  const initB = readJson(opts.initB);
  const mainpath = readJson(opts.mainpath);
  const dependent = readJson(opts.dependent);
  const tokens = opts.tokens ? readJson(opts.tokens) : null;

  const receipts = {
    schema: "ctx-adoption-receipts/1",
    offlineReplay: false,
    runId: `uat-ctx-default-${new Date().toISOString().slice(0, 19)}`,
    plan: { hosts: [opts.host], scope: ["host", "perf"], requiredCases: live.plan?.requiredCases ?? LIVE_CASES, caseSource: live.plan?.caseSource ?? null },
    host: live.host,
    journeys: live.journeys,
    perf: {
      init: { a: initA.samples, b: initB.samples },
      mainPath: mainpath.groups,
      dependent: dependent.groups
    },
    reconciliation: live.reconciliation
  };
  const outDir = path.resolve(ROOT, opts.out || `inbox/uat-ctx-default-${new Date().toISOString().slice(0, 10)}/judge`);
  mkdirSync(outDir, { recursive: true });
  const receiptsPath = writeJson(path.join(opts.out || path.relative(ROOT, outDir), "receipts.json"), receipts);
  const verdict = judgeAdoption(receipts);
  writeJson(path.join(path.dirname(receiptsPath), "verdict.json"), verdict);

  const freezeFiles = [
    "scripts/uat/context-default-adoption.mjs",
    "scripts/uat/context-default-adoption-run.mjs",
    "scripts/uat/context-default-adoption-uat.mjs",
    "scripts/uat/seed-context-default.mjs",
    "docs/specs/lucy-20261123-default-business-context-adoption-spec.md",
    "docs/qa/uat/suites/context-content/cases.md",
    "docs/qa/uat/suites/context-content/fixtures.md",
    "docs/plans/lucy-20261207-req030-098-s5-closure-plan.md"
  ];
  const manifest = {
    runId: receipts.runId,
    product: {
      image: imageInfo(opts.image),
      health: healthInfo()
    },
    host: live.host,
    mcpUrl: opts.mcpUrl,
    freeze: {
      harnessHead: execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", cwd: ROOT }).trim(),
      harnessDirtyFiles: execFileSync("git", ["status", "--porcelain"], { encoding: "utf8", cwd: ROOT }).trim().split("\n").filter(Boolean).length,
      files: Object.fromEntries(freezeFiles.map((file) => [file, sha256(readFileSync(path.resolve(ROOT, file), "utf8"))]))
    },
    init: {
      a: { samples: initA.samples.length, p50Ms: initA.p50Ms, p95Ms: initA.p95Ms, instructionsSha256: initA.instructionsSha256, instructionsBytes: initA.instructionsBytes },
      b: { samples: initB.samples.length, p50Ms: initB.p50Ms, p95Ms: initB.p95Ms, instructionsSha256: initB.instructionsSha256, instructionsBytes: initB.instructionsBytes }
    },
    identityFingerprints: tokens ? Object.fromEntries(Object.entries(tokens.tokens ?? {}).map(([key, value]) => [key, value.fp])) : null,
    cases: receipts.plan.requiredCases,
    reconciliationRule: RECONCILE_RULE,
    reconciliationWindows: live.reconciliation?.windows ?? null
  };
  writeJson(path.join(path.dirname(receiptsPath), "run-manifest.json"), manifest);
  console.log(`receipts -> ${receiptsPath}`);
  console.log(`verdict=${verdict.verdict} codes=${verdict.codes.join(",")}`);
  for (const finding of verdict.findings) console.log(`  [${finding.severity}] ${finding.code} ${JSON.stringify(finding).slice(0, 220)}`);
  return verdict.verdict === "PASS" ? 0 : 1;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opts = { ...parseArgs(rest), side: arg(rest, "side", ""), group: arg(rest, "group", "") };
  if (!opts.host) opts.host = "kscc";
  switch (cmd) {
    case "live": return cmdLive(opts);
    case "init": return cmdInit(opts);
    case "repeat": return cmdRepeat(opts);
    case "judge": return cmdJudge(opts);
    default:
      console.error("usage: context-default-adoption-uat.mjs live|init|repeat|judge [options]");
      return 64;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main()
    .then((code) => { process.exitCode = code; })
    .catch((error) => { console.error(error); process.exitCode = 3; });
}
