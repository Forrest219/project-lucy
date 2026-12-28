#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 strict UAT suite runner.
 *
 * 契约来源：docs/qa/uat/suites/inquiry-question-capture/fixtures.md
 *
 * 退出码冻结：
 *   0 = 所选必做全部 PASS（部分选择只能是子集结论）
 *   1 = 任一 FAIL
 *   2 = NOT RUN / BLOCKED / SKIPPED、前置/授权/证据不全、非法参数
 *
 * 结果强制带 `profile=v043`、`caseSetDigest`、候选与 expected 清单摘要；
 * 候选记录与回执只追加写入 `evidence-index.jsonl`，不回写冻结 manifest。
 */
import { mkdir, readdir, readFile, stat, writeFile, appendFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  IQC_CASE_SET,
  IQC_FORBIDDEN_FUTURE_CASES,
  IQC_PROFILE,
  IQC_RESULT_SLOT,
  IQC_SPEC_VERSION,
  IQC_SUITE_ID,
  canonicalJson,
  computeCaseSetDigest,
  getExpectedDigest,
  sha256Hex,
  validateExpectedManifest,
  validateResolvedManifest
} from "./iqc-fixtures.mjs";
import { loadIdentityTokens } from "./iqc-driver-lib.mjs";
import { createJointTrace } from "./atu-iqc-joint.mjs";
import { runLiveCase } from "./iqc-live-cases.mjs";

export { IQC_CASE_SET, IQC_PROFILE, IQC_RESULT_SLOT, computeCaseSetDigest };

export function parseSelectedCases(rawCase) {
  if (!rawCase || typeof rawCase !== "string") {
    return { error: "--case is required (use 'all' or comma-separated IQC-* ids)" };
  }
  if (rawCase === "all") {
    return { selected: [...IQC_CASE_SET], partial: false };
  }
  const parts = rawCase
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length === 0) return { error: "empty --case list" };
  const seen = new Set();
  for (const id of parts) {
    if (IQC_FORBIDDEN_FUTURE_CASES.includes(id)) {
      return { error: `out-of-profile future case id rejected by v043 profile: ${id}` };
    }
    if (!IQC_CASE_SET.includes(id)) return { error: `unknown case id: ${id}` };
    if (seen.has(id)) return { error: `duplicate case id: ${id}` };
    seen.add(id);
  }
  const isFull = parts.length === IQC_CASE_SET.length && IQC_CASE_SET.every((id) => seen.has(id));
  return { selected: parts, partial: !isFull };
}

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

async function probeMcpRuntime(mcpUrl) {
  const started = process.hrtime.bigint();
  try {
    const response = await fetch(mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "iqc-r0-probe", method: "ping", params: {} }),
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
    if (resolvedOut.includes(path.resolve(protectedPath))) {
      return `output path must not be an input path: ${protectedPath}`;
    }
  }
  try {
    const info = await stat(resolvedOut);
    if (!info.isDirectory()) return `output path exists and is not a directory: ${outDir}`;
    const entries = await readdir(resolvedOut);
    if (entries.length > 0) {
      return `output directory must be empty to prevent overwriting prior evidence: ${outDir}`;
    }
  } catch {
    await mkdir(resolvedOut, { recursive: true });
  }
  return null;
}

function blockedCase(caseId, reason, detail = null) {
  return { status: "BLOCKED", reason, evidence: detail };
}

function passCase(evidence) {
  return { status: "PASS", reason: null, evidence };
}

function failCase(reason, evidence = null) {
  return { status: "FAIL", reason, evidence };
}

async function clearFaultArmIfNeeded(manifest) {
  const faults = manifest.faults;
  if (!faults || typeof faults !== "object") {
    return { armed: false, cleared: true, rerunIqc08: "not_required" };
  }
  const armed = faults.armed === true
    || (typeof faults.activeArm === "string" && faults.activeArm.length > 0)
    || (Array.isArray(faults.activeArms) && faults.activeArms.length > 0)
    || faults.enabled === true;
  if (!armed) {
    return { armed: false, cleared: true, rerunIqc08: "not_required" };
  }
  try {
    if (typeof faults.clearUrl === "string" && faults.clearUrl) {
      const response = await fetch(faults.clearUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clear: true, runId: manifest.runId ?? null }),
        signal: AbortSignal.timeout(5_000)
      });
      if (!response.ok) {
        return { armed: true, cleared: false, reason: `fault_clear_http_${response.status}`, rerunIqc08: "blocked" };
      }
    } else if (typeof faults.clearCommand !== "string" || !faults.clearCommand) {
      return { armed: true, cleared: false, reason: "fault_clear_hook_missing", rerunIqc08: "blocked" };
    } else {
      return { armed: true, cleared: false, reason: "fault_clear_command_not_executed", rerunIqc08: "blocked" };
    }
  } catch (error) {
    return {
      armed: true,
      cleared: false,
      reason: `fault_clear_failed: ${error instanceof Error ? error.message : String(error)}`,
      rerunIqc08: "blocked"
    };
  }
  // Fault cleared, but this runner never fabricates a Day-0 requery result:
  // the caller must see the recorded flag and cannot get a full PASS without
  // a real IQC-08 rerun evidence entry.
  return { armed: true, cleared: true, rerunIqc08: "blocked_no_live_day0_driver" };
}

function caseBlockedReason(caseId) {
  if (caseId === "IQC-12") return "host_fixture_missing:IQC-12";
  if (caseId === "IQC-11") return "performance_baseline_missing:IQC-11";
  if (caseId === "IQC-10") return "identity_and_watermark_fixture_missing:IQC-10";
  if (caseId === "IQC-09") return "journey_and_retention_fixture_missing:IQC-09";
  if (caseId === "IQC-04") return "upstream_observation_and_row_policy_fixture_missing:IQC-04";
  if (caseId === "IQC-05") return "budget_fixture_missing:IQC-05";
  if (caseId === "IQC-07") return "concurrency_and_restart_fixture_missing:IQC-07";
  if (caseId === "IQC-02") return "journey_file_and_active_begin_fixture_missing:IQC-02";
  if (caseId === "IQC-01") return "identity_matrix_fixture_missing:IQC-01";
  if (caseId === "IQC-03") return "inquiry_capture_fixture_missing:IQC-03";
  if (caseId === "IQC-06") return "session_fixture_missing:IQC-06";
  return "live_fixture_driver_missing";
}

export async function runIqcSuite(argv) {
  const flags = parseArgs(argv);
  if (flags.profile !== IQC_PROFILE) {
    console.error(`Invalid --profile: expected "${IQC_PROFILE}", got "${String(flags.profile)}"`);
    return 2;
  }
  if (!flags.manifest || !flags.expected || !flags.out || typeof flags.manifest !== "string" || typeof flags.expected !== "string" || typeof flags.out !== "string") {
    console.error(
      "Usage: node scripts/uat/iqc-suite-runner.mjs --profile v043 --manifest <run-manifest.resolved.json> --expected <expected.json> --case all --strict --out <run-dir>"
    );
    return 2;
  }
  const caseSelection = parseSelectedCases(flags.case);
  if (caseSelection.error) {
    console.error(caseSelection.error);
    return 2;
  }
  if (typeof flags["secrets-dir"] === "string") process.env.IQC_SECRETS_DIR = flags["secrets-dir"];
  if (typeof flags["tokens-file"] === "string") process.env.IQC_IDENTITY_TOKENS_FILE = flags["tokens-file"];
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
  const expectedErrors = validateExpectedManifest(expected, manifest);
  if (expectedErrors.length > 0) {
    console.error(JSON.stringify({ ok: false, errors: expectedErrors }, null, 2));
    return 2;
  }

  const resolvedManifestSha256 = sha256Hex(manifestRaw);
  const expectedSha256 = sha256Hex(expectedRaw);
  const declaredExpectedDigest = getExpectedDigest(manifest);
  if (declaredExpectedDigest !== expectedSha256) {
    console.error(
      `expectedSha256 mismatch: manifest declares ${declaredExpectedDigest}, actual is ${expectedSha256}`
    );
    return 2;
  }

  const probe = await probeMcpRuntime(manifest.environment.mcpUrl);
  const tokenInfo = loadIdentityTokens();
  const artifacts = {
    phaseResults: typeof flags["phase-results"] === "string" ? flags["phase-results"] : null,
    baseCompare: typeof flags["base-compare-result"] === "string" ? flags["base-compare-result"] : null,
    hostCandidate: typeof flags["host-candidate-result"] === "string" ? flags["host-candidate-result"] : null,
    hostBase: typeof flags["host-base-result"] === "string" ? flags["host-base-result"] : null
  };
  const liveCtx = tokenInfo.tokens
    ? {
        manifest,
        expected,
        artifacts,
        tokens: tokenInfo.tokens,
        tokenFilePath: tokenInfo.file,
        mcpUrl: manifest.environment.mcpUrl,
        webuiUrl: manifest.environment.webuiUrl,
        lucyContainer: process.env.IQC_LUCY_CONTAINER || `${manifest.environment.projectName}-lucy-1`,
        demoDbContainer: process.env.IQC_DEMO_DB_CONTAINER || `${manifest.environment.projectName}-demo-db-1`
      }
    : null;
  const caseResults = {};
  const evidenceEntries = [];
  let previousDigest = null;

  const runLive = async (caseId) => {
    try {
      if (caseId === "IQC-07" && flags["restart-proxy"] === true) {
        return await runLiveCase(caseId, { ...liveCtx, restartProxy: true });
      }
      if (caseId === "IQC-10" && (flags["atu-seed-dir"] || flags["atu-admin-file"] || flags["access-sequences"] || flags["access-controls"])) {
        if (![flags["atu-seed-dir"], flags["atu-admin-file"]].every(v => typeof v === "string")) {
          return blockedCase(caseId, "joint_seed_dir_and_private_admin_file_required");
        }
        const jointTrace = await createJointTrace(liveCtx, flags["atu-seed-dir"], flags["atu-admin-file"]);
        const accessControls = flags["access-controls"] === true;
        return await runLiveCase(caseId, {
          ...liveCtx, jointTrace: { ...jointTrace, accessSequences: accessControls || flags["access-sequences"] === true, accessControls }
        });
      }
      const live = await runLiveCase(caseId, liveCtx);
      return live;
    } catch (error) {
      return blockedCase(caseId, `live_driver_exception:${error instanceof Error ? error.message : String(error)}`, {
        runtimeProbe: probe,
        liveDriver: "iqc-live-driver-v1"
      });
    }
  };

  for (const caseId of caseSelection.selected) {
    let result;
    if (!probe.reachable) {
      result = blockedCase(
        caseId,
        `isolated MCP runtime unreachable at ${manifest.environment.mcpUrl}: ${probe.error ?? "no_response"}`,
        { runtimeProbe: probe }
      );
    } else if (!liveCtx) {
      // Without a private identity token file only the unauthenticated R0
      // probe is possible; every live case stays BLOCKED.
      if (caseId === "IQC-R0") {
        if (probe.status !== null && probe.status >= 200 && probe.status < 300) {
          result = passCase({
            runtimeProbe: probe,
            candidate: {
              commitSha: manifest.candidate.commitSha,
              imageDigest: manifest.candidate.imageDigest
            },
            expectedSha256,
            caseSetDigest: manifest.caseSetDigest,
            identities: manifest.identities,
            liveDriver: "identity_tokens_missing"
          });
        } else {
          result = blockedCase(caseId, `mcp runtime returned HTTP ${String(probe.status)} during R0 probe`, { runtimeProbe: probe });
        }
      } else {
        result = blockedCase(caseId, caseBlockedReason(caseId), {
          runtimeProbe: probe,
          requiredProfile: IQC_PROFILE,
          expectedSha256,
          liveDriver: "identity_tokens_missing"
        });
      }
    } else if (caseId === "IQC-R0") {
      result = await runLive(caseId);
      if (result.evidence && typeof result.evidence === "object") result.evidence.runtimeProbe = probe;
    } else {
      // Live drivers record real checks; any fixture or baseline that is not
      // delivered keeps the case BLOCKED instead of synthesizing a PASS.
      result = await runLive(caseId);
      if (result.evidence && typeof result.evidence === "object") result.evidence.runtimeProbe = probe;
    }
    caseResults[caseId] = result;
    const entry = {
      index: evidenceEntries.length + 1,
      suiteId: IQC_SUITE_ID,
      profile: IQC_PROFILE,
      resultSlot: IQC_RESULT_SLOT,
      specVersion: IQC_SPEC_VERSION,
      runId: manifest.runId,
      caseId,
      status: result.status,
      reason: result.reason,
      evidence: result.evidence ?? null,
      resolvedManifestSha256,
      expectedSha256,
      caseSetDigest: manifest.caseSetDigest,
      candidateDigest: manifest.candidate.imageDigest,
      previousEntryDigest: previousDigest,
      recordedAt: new Date().toISOString()
    };
    entry.entryDigest = sha256Hex(canonicalJson(entry));
    previousDigest = entry.entryDigest;
    evidenceEntries.push(entry);
  }

  const faultArm = await clearFaultArmIfNeeded(manifest);
  if (faultArm.armed) {
    caseResults["__faultArm__"] = {
      status: faultArm.cleared && faultArm.rerunIqc08 === "not_required" ? "PASS" : "BLOCKED",
      reason: faultArm.reason ?? null,
      evidence: faultArm
    };
  }

  const statuses = Object.values(caseResults).map((entry) => entry.status);
  const hasFail = statuses.includes("FAIL");
  const hasIncomplete = statuses.some((s) => s === "BLOCKED" || s === "SKIPPED" || s === "NOT RUN");
  const faultArmIncomplete = faultArm.armed && !(faultArm.cleared && faultArm.rerunIqc08 === "not_required");
  const verdict = hasFail
    ? "FAIL"
    : hasIncomplete || faultArmIncomplete
      ? "BLOCKED"
      : caseSelection.partial
        ? "PARTIAL_PASS"
        : "PASS";

  const result = {
    suiteId: IQC_SUITE_ID,
    profile: IQC_PROFILE,
    resultSlot: IQC_RESULT_SLOT,
    specVersion: IQC_SPEC_VERSION,
    runId: manifest.runId,
    strict: flags.strict === true,
    partial: caseSelection.partial,
    selectedCaseSet: caseSelection.selected,
    caseSetDigest: manifest.caseSetDigest,
    resolvedManifestSha256,
    expectedSha256,
    candidateDigest: manifest.candidate.imageDigest,
    candidateCommit: manifest.candidate.commitSha,
    fixtureDigest: manifest.fixture.fixtureDigest,
    seedVersion: manifest.fixture.seedVersion,
    verdict,
    cases: caseResults,
    faultArm: faultArm.armed ? faultArm : null,
    evidenceIndex: "evidence-index.jsonl",
    recordedAt: new Date().toISOString()
  };

  // Append-only evidence index: write line by line, each entry chained.
  const evidencePath = path.join(flags.out, "evidence-index.jsonl");
  for (const entry of evidenceEntries) {
    await appendFile(evidencePath, `${JSON.stringify(entry)}\n`, "utf8");
  }
  await writeFile(path.join(flags.out, "result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");

  if (hasFail) return 1;
  if (hasIncomplete || faultArmIncomplete) return 2;
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runIqcSuite(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    });
}
