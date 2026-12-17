#!/usr/bin/env node
/**
 * REQ-0257 — QCF-v043 strict UAT 套件执行器。
 *
 * 契约来源：docs/qa/uat/suites/question-cost-capture-foundation/fixtures.md
 * 退出码：0 = 所选必做全 PASS；1 = 任一 FAIL；2 = BLOCKED / SKIPPED / NOT RUN / 输入或证据非法。
 */
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  QCF_CASE_SET,
  QCF_PROFILE,
  QCF_RESULT_SLOT,
  buildExpectedOracle,
  computeCaseSetDigest,
  sha256Hex,
  validateResolvedManifest
} from "./qcf-fixtures.mjs";
import { createLiveContext, runLiveCase } from "./qcf-live.mjs";

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    }
  }
  return flags;
}

function parseSelectedCases(rawCase) {
  if (!rawCase || typeof rawCase !== "string") {
    return { error: "--case is required (use 'all' or comma-separated QCF-* ids)" };
  }
  if (rawCase === "all") {
    return { selected: [...QCF_CASE_SET], partial: false };
  }
  const parts = rawCase
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length === 0) return { error: "empty --case list" };
  const seen = new Set();
  for (const id of parts) {
    if (!QCF_CASE_SET.includes(id)) return { error: `unknown case id: ${id}` };
    if (seen.has(id)) return { error: `duplicate case id: ${id}` };
    seen.add(id);
  }
  const isFull = parts.length === QCF_CASE_SET.length && QCF_CASE_SET.every((id) => seen.has(id));
  return { selected: parts, partial: !isFull };
}

async function probeMcpRuntime(mcpUrl) {
  const started = process.hrtime.bigint();
  try {
    const response = await fetch(mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "qcf-r0-probe", method: "ping", params: {} }),
      signal: AbortSignal.timeout(3_000)
    });
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    return { reachable: true, status: response.status, elapsedMs: Number(elapsedMs.toFixed(2)) };
  } catch (error) {
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    return {
      reachable: false,
      status: null,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

async function ensureFreshOutDir(outDir, protectedPaths) {
  const resolvedOut = path.resolve(outDir);
  for (const protectedPath of protectedPaths) {
    if (resolvedOut === path.resolve(protectedPath)) {
      return `output path must not overwrite input path: ${protectedPath}`;
    }
  }
  try {
    const info = await stat(resolvedOut);
    if (!info.isDirectory()) return `output path exists and is not a directory: ${outDir}`;
    const entries = await readdir(resolvedOut);
    if (entries.length > 0) return `output directory must be empty to prevent overwriting prior evidence: ${outDir}`;
  } catch {
    await mkdir(resolvedOut, { recursive: true });
  }
  return null;
}

export async function runQcfSuite(argv) {
  const flags = parseArgs(argv);
  if (flags.profile !== QCF_PROFILE) {
    console.error(`Invalid --profile: expected "${QCF_PROFILE}", got "${String(flags.profile)}"`);
    return 2;
  }
  if (!flags.manifest || !flags.expected || !flags.out) {
    console.error(
      "Usage: node scripts/uat/qcf-suite-runner.mjs --profile v043 --manifest <run-manifest.resolved.json> --expected <expected.metadata.json> --case all --strict --out <run-dir>"
    );
    return 2;
  }

  const caseSelection = parseSelectedCases(flags.case);
  if (caseSelection.error) {
    console.error(caseSelection.error);
    return 2;
  }

  const outErr = await ensureFreshOutDir(flags.out, [flags.manifest, flags.expected]);
  if (outErr) {
    console.error(outErr);
    return 2;
  }

  let manifestRaw;
  let manifest;
  let expectedRaw;
  let expected;
  try {
    manifestRaw = await readFile(flags.manifest, "utf8");
    manifest = JSON.parse(manifestRaw);
    expectedRaw = await readFile(flags.expected, "utf8");
    expected = JSON.parse(expectedRaw);
  } catch (error) {
    console.error(`Failed to read manifest or expected file: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  const manifestErrors = validateResolvedManifest(manifest);
  if (manifestErrors.length > 0) {
    console.error(JSON.stringify({ ok: false, errors: manifestErrors }, null, 2));
    return 2;
  }

  const resolvedManifestSha256 = sha256Hex(manifestRaw);
  const expectedSha256 = sha256Hex(expectedRaw);
  if (manifest.oracle.expectedSha256 !== expectedSha256) {
    console.error(
      `expectedSha256 mismatch: manifest declares ${manifest.oracle.expectedSha256}, actual is ${expectedSha256}`
    );
    return 2;
  }

  const referenceOracle = buildExpectedOracle();
  if (expected.caseSetDigest !== computeCaseSetDigest() || expected.utf8Primitive?.expectedBytes !== 9) {
    console.error("expected oracle failed integrity check (caseSetDigest or utf8Primitive)");
    return 2;
  }
  if (
    expected.numericOverflow?.arms?.[0]?.exactSumDecimal !== referenceOracle.numericOverflow.arms[0].exactSumDecimal ||
    expected.numericOverflow?.arms?.[1]?.exactSumDecimal !== referenceOracle.numericOverflow.arms[1].exactSumDecimal
  ) {
    console.error("expected oracle failed numericOverflow decimal integrity check");
    return 2;
  }

  const probe = await probeMcpRuntime(manifest.environment.mcpUrl);
  const evidenceLines = [];
  const caseResults = {};
  let liveCtx = null;
  let liveSetupError = null;
  if (probe.reachable) {
    try {
      liveCtx = await createLiveContext(manifest);
    } catch (error) {
      liveSetupError = error instanceof Error ? error.message : String(error);
    }
  }

  for (const caseId of caseSelection.selected) {
    if (!probe.reachable) {
      caseResults[caseId] = {
        status: "BLOCKED",
        reason: `isolated MCP runtime unreachable at ${manifest.environment.mcpUrl}: ${probe.error ?? "no_response"}`,
        runtimeProbe: probe
      };
    } else if (!liveCtx) {
      caseResults[caseId] = {
        status: "BLOCKED",
        reason: `live isolated stack auth/setup failed: ${liveSetupError ?? "unknown"}`,
        runtimeProbe: probe
      };
    } else {
      try {
        const live = await runLiveCase(caseId, liveCtx, manifest);
        caseResults[caseId] = {
          status: live.status,
          reason: live.reason,
          evidence: live.evidence ?? null,
          runtimeProbe: caseId === "QCF-R0" ? probe : undefined
        };
      } catch (error) {
        caseResults[caseId] = {
          status: "BLOCKED",
          reason: `live assertion driver error: ${error instanceof Error ? error.message : String(error)}`
        };
      }
    }
    evidenceLines.push(
      JSON.stringify({
        caseId,
        status: caseResults[caseId].status,
        reason: caseResults[caseId].reason,
        evidence: caseResults[caseId].evidence ?? null,
        resolvedManifestSha256,
        expectedSha256,
        recordedAt: new Date().toISOString()
      })
    );
  }

  const statuses = Object.values(caseResults).map((entry) => entry.status);
  const hasFail = statuses.includes("FAIL");
  const hasIncomplete = statuses.some((s) => s === "BLOCKED" || s === "SKIPPED" || s === "NOT RUN");
  const verdict = hasFail
    ? "FAIL"
    : hasIncomplete
      ? "BLOCKED"
      : caseSelection.partial
        ? "PARTIAL_PASS"
        : "PASS";

  const result = {
    profile: QCF_PROFILE,
    resultSlot: QCF_RESULT_SLOT,
    runId: manifest.runId,
    partial: caseSelection.partial,
    selectedCaseSet: caseSelection.selected,
    resolvedManifestSha256,
    expectedSha256,
    caseSetDigest: manifest.caseSetDigest,
    verdict,
    cases: caseResults,
    evidenceIndex: "evidence-index.jsonl",
    recordedAt: new Date().toISOString()
  };

  await writeFile(path.join(flags.out, "evidence-index.jsonl"), `${evidenceLines.join("\n")}\n`, "utf8");
  await writeFile(path.join(flags.out, "result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");

  if (hasFail) return 1;
  if (hasIncomplete) return 2;
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runQcfSuite(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    });
}
