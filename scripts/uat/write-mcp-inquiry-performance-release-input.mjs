#!/usr/bin/env node
/**
 * write-mcp-inquiry-performance-release-input.mjs — P1-78 Task 6。
 *
 * 从最近一次（--run-id 指定或 evidence 目录中最新的）release 档跑次证据中
 * 产出性能发布输入文件：
 *   <out-dir>/results/mcp-inquiry-performance.json   合同 PERFORMANCE_RELEASE_INPUT_CONTRACT
 *   <out-dir>/perf-evidence/<runId>/attempts.ndjson.gz  原始尝试（gzip）
 *
 * 聚合器（scripts/e2e/lib/mcp-inquiry-performance-gate.mjs）从 runDir 相对路径
 * 复算 attempts digest 并校验候选绑定；本脚本不解读判定，只如实登记 runner
 * 退出码与状态。
 *
 * 用法：
 *   node scripts/uat/write-mcp-inquiry-performance-release-input.mjs \
 *     --candidate-digest sha256:... [--run-id <id>] [--trigger release] \
 *     [--out-dir inbox/mcp-inquiry-performance-release] [--status <S>] [--exit <n>]
 */
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EVIDENCE_ROOT = path.join(REPO_ROOT, "docs/qa/uat/suites/mcp-inquiry-performance/evidence");
const CONTRACT = "lucy-mcp-inquiry-performance-release-input-v1";

function parseArgv(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--candidate-digest") out.candidateDigest = argv[++i];
    else if (a === "--run-id") out.runId = argv[++i];
    else if (a === "--trigger") out.trigger = argv[++i] ?? "release";
    else if (a === "--out-dir") out.outDir = argv[++i];
    else if (a === "--status") out.status = argv[++i];
    else if (a === "--exit") out.exit = Number(argv[++i]);
    else if (a === "--help") out.help = true;
    else throw new Error("unknown option " + a);
  }
  return out;
}

function latestRunId() {
  const entries = readdirSync(EVIDENCE_ROOT)
    .filter((d) => d.startsWith("mip-") && existsSync(path.join(EVIDENCE_ROOT, d, "formal.json")) &&
      JSON.parse(readFileSync(path.join(EVIDENCE_ROOT, d, "formal.json"))).trigger === "release")
    .sort();
  if (entries.length === 0) throw new Error("no performance evidence runs found");
  return entries[entries.length - 1];
}

const hash = (body) => "sha256:" + createHash("sha256").update(body).digest("hex");

export function writeReleaseInput({ runId, outDir, candidateDigest, trigger = "release", status, exit }, evidenceRoot = EVIDENCE_ROOT) {
  if (!/^mip-[a-zA-Z0-9_-]+$/.test(runId) || !/^sha256:[a-f0-9]{64}$/.test(candidateDigest) || trigger !== "release") {
    throw new Error("expected release run ID and image digest");
  }
  const runDir = path.join(evidenceRoot, runId);
  const plain = path.join(runDir, "attempts.ndjson");
  const body = existsSync(plain) ? readFileSync(plain) : gunzipSync(readFileSync(plain + ".gz"));
  const formal = readFileSync(path.join(runDir, "formal.json"));
  const controls = readFileSync(path.join(runDir, "negative-controls.json"));
  const report = JSON.parse(formal);
  const rows = body.toString().split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  const attemptsDigest = hash(body);
  if (report.runId !== runId || report.trigger !== trigger || report.candidateFingerprint !== candidateDigest ||
      report.attemptsDigest !== attemptsDigest || JSON.parse(controls).runId !== runId || (status && report.status !== status) ||
      (report.status === "PASS" && (exit !== 0 || report.releaseReady !== true || !report.baselineDigest || !report.baselineRunId)) ||
      !rows.length || rows.some((row) => row.runId !== runId || row.candidateFingerprint !== candidateDigest)) {
    throw new Error("inconsistent formal release report, exit code, run ID or candidate");
  }
  // Always compress the bytes actually verified. A stale adjacent gzip file
  // must never silently replace the declared source evidence.
  const gz = gzipSync(body);
  const { environmentFingerprint, questionSetDigest, configDigest, budgetDigest } = report.fingerprints;
  const input = {
    contract: CONTRACT, runId, trigger, tier: "formal", status: report.status, exitCode: exit ?? null,
    candidateDigest, candidateFingerprint: report.candidateFingerprint, environmentFingerprint,
    questionSetDigest, configDigest, budgetDigest, attemptsDigest, attemptCount: rows.length,
    baselineRunId: report.baselineRunId, baselineDigest: report.baselineDigest,
    formalDigest: hash(formal), negativeControlsDigest: hash(controls), attemptsGzDigest: hash(gz),
    evidenceDir: path.join("perf-evidence", runId), generatedAt: new Date().toISOString()
  };
  const dir = path.resolve(REPO_ROOT, outDir ?? "inbox/mcp-inquiry-performance-release");
  const archive = path.join(dir, input.evidenceDir);
  mkdirSync(path.join(dir, "results"), { recursive: true });
  mkdirSync(archive, { recursive: true });
  writeFileSync(path.join(archive, "attempts.ndjson.gz"), gz);
  writeFileSync(path.join(archive, "formal.json"), formal);
  writeFileSync(path.join(archive, "negative-controls.json"), controls);
  writeFileSync(path.join(dir, "results", "mcp-inquiry-performance.json"), JSON.stringify(input, null, 2) + "\n");
  return input;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgv(process.argv.slice(2));
  if (args.help || !args.candidateDigest) {
    console.log("用法：--candidate-digest <sha256:...> [--run-id <id>] [--trigger release] [--out-dir <dir>] [--status S] [--exit n]");
    process.exit(args.help ? 0 : 2);
  }
  const input = writeReleaseInput({ ...args, runId: args.runId ?? latestRunId() });
  console.log(JSON.stringify({ written: "results/mcp-inquiry-performance.json", runId: input.runId,
    status: input.status, attemptsDigest: input.attemptsDigest.slice(0, 19), candidateDigest: input.candidateDigest }));
}
