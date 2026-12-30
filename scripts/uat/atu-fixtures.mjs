#!/usr/bin/env node
/**
 * REQ-0220 — ATU-v043 two-phase manifest, fixture seed, independent oracle,
 * preflight check, and isolated cleanup CLI.
 *
 * Contract: docs/qa/uat/suites/audit-inquiry-trace-upgrade/suite.md
 *   - check --phase prepare --manifest <prepare-manifest.json> --out <dir>
 *   - seed --manifest <prepare-manifest.json> --expected <expected.json> --out <dir>
 *   - oracle --manifest <prepare-manifest.json> --expected <expected.json> --out <dir>
 *   - check --phase resolved --manifest <resolved-manifest.json> --expected <expected.json> --out <dir>
 *   - cleanup --manifest <resolved-manifest.json> --expected <expected.json> --out <dir>
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ATU_SCHEMA_VERSION = 1;
export const ATU_SUITE_ID = "UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE";
export const ATU_SPEC_VERSION = "v1.3.2";
export const ATU_PROFILE = "v043";
export const ATU_RESULT_SLOT = "ATU-v043";

/**
 * 0.43 必做 15 项（v1.3.2 Q1 裁决）：ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E。
 * ATU-10 已移出本版（延至 v0.44／独立任务），不得进入 --case all。
 */
export const ATU_CASE_SET = Object.freeze([
  "ATU-R0",
  "ATU-01",
  "ATU-02",
  "ATU-03",
  "ATU-04",
  "ATU-05",
  "ATU-06",
  "ATU-07",
  "ATU-08",
  "ATU-09",
  "ATU-11",
  "ATU-12",
  "ATU-13",
  "ATU-D",
  "ATU-E"
]);

/** v1.3.2 起移出 0.43 出口的用例（v0.44／独立任务，单列 excluded）。 */
export const ATU_DEFERRED_043_CASES = Object.freeze(["ATU-10"]);

/** 仅属非出口场景组（PERF 随 ATU-10 移出 0.43 必做场景）。 */
export const ATU_NON_EXIT_SCENARIO_IDS = Object.freeze([
  "PERF-BASE",
  "PERF-CANDIDATE",
  "PERF-DEFAULT",
  "PERF-SHAPE"
]);

export const ATU_ELEMENT_IDS = Object.freeze(
  Array.from({ length: 20 }, (_, i) => `E${i + 1}`)
);

export const ATU_FORBIDDEN_FUTURE_CASES = Object.freeze([
  "SC-14",
  "SC-15",
  "SC-16",
  "SC-17",
  "ATU-14",
  "ATU-15",
  "ATU-16",
  "ATU-17"
]);

export const ATU_REQUIRED_SCENARIO_IDS = Object.freeze([
  "SRC-I-01", "SRC-I-02", "SRC-I-03", "SRC-I-04", "SRC-I-05", "SRC-I-06",
  "SRC-G-01",
  "SRC-P-01", "SRC-P-02", "SRC-P-03", "SRC-P-04", "SRC-P-05",
  "SRC-MIX-01", "SRC-MIX-02",
  "SRC-LEGACY-01",
  "FU-CHAIN-01", "FU-CHAIN-02", "FU-CHAIN-03", "FU-SUPPRESSED", "FU-TRUNCATED", "FU-EXPIRED",
  "SH-01-A", "SH-01-B", "SH-02-A", "SH-02-B", "SH-03-A", "SH-03-B", "SH-04-A", "SH-04-B",
  "SH-05-A", "SH-05-B", "SH-06-A", "SH-06-B", "SH-07-A", "SH-07-B", "SH-08-A", "SH-08-B",
  "SH-09-A", "SH-09-B", "SH-10-A", "SH-10-B", "SH-11-A", "SH-11-B",
  "SH-NOQUERY-01", "SH-NOQUERY-02",
  "STEP-OK", "STEP-DBFAIL", "STEP-DENIED", "STEP-RECOVER", "STEP-PRESEND",
  "STEP-MIDSEND", "STEP-PENDING", "STEP-DIRECT", "STEP-LEGACY",
  "GAP-CURRENT", "GAP-HISTORICAL", "GAP-METADATA", "GAP-PENDING", "GAP-NOEVICTION", "GAP-EVICTION",
  "EXP-N", "EXP-N1", "EXP-LARGE-MORE", "EXP-LARGE-END", "EXP-SAME-TIME", "EXP-LATE", "EXP-FILTER-CHANGE",
  "READ-PROBE", "READ-APPEND", "READ-LATE-SOP", "READ-PURGE", "READ-REBIND", "READ-REBUILD",
  "READ-TWO-CONFLICTS", "READ-BASE", "READ-LEGACY-BASE",
  "READ-CLOSE-NORMAL", "READ-CLOSE-NO-TERMINAL", "READ-CLOSE-IDEMPOTENT",
  "READ-SETTLE-15M", "READ-CUTOFF-365D", "READ-FUTURE-LIVE", "READ-FUTURE-LEDGER",
  "READ-CROSS-BOUND", "READ-HISTORY-OVERFLOW", "READ-LONG-SSE", "READ-SOP-OLD-STATE",
  "READ-TAIL", "READ-BUDGET", "READ-ADAPTER-COMBINED", "READ-ADAPTER-MISSING", "READ-FIRST-FALLBACK",
  "TOKEN-LENGTH", "TOKEN-FORGE", "TOKEN-EXPIRE", "TOKEN-WALL-JUMP", "TOKEN-HISTORY-TTL",
  "TOKEN-BOOT", "TOKEN-SUBJECT", "TOKEN-FILTER", "TOKEN-AUTH",
  "READONLY-MCP", "TRANSLATE-POSITIVE",
  "DEEPLINK-KEY", "DEEPLINK-NO", "DEEPLINK-EVENT", "DEEPLINK-CONFLICT", "DEEPLINK-MISSING",
  "EMPTY", "ZERO-MATCH", "FAULT-LIST", "FAULT-FACET", "FAULT-STEP"
]);

const FORBIDDEN_COMPOSE_PROJECTS = new Set(["demo", "lucy-demo", "lucy-v042", "v042", "default"]);
const SECRET_KEY_PATTERN = /(password|passwd|secret|bearer|api_?key|access_?token|private_?key)/i;

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export function sha256Hex(content) {
  return createHash("sha256").update(content).digest("hex");
}

export function computeCaseSetDigest(cases = ATU_CASE_SET) {
  return sha256Hex(canonicalJson([...cases]));
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function findSecretKeys(obj, prefix = "", out = []) {
  if (!obj || typeof obj !== "object") return out;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => findSecretKeys(item, `${prefix}[${idx}]`, out));
    return out;
  }
  for (const [key, val] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (SECRET_KEY_PATTERN.test(key) && val !== null && val !== undefined && val !== "") {
      out.push(full);
    }
    if (val && typeof val === "object") findSecretKeys(val, full, out);
  }
  return out;
}

function validateComposeProject(project, errors) {
  if (!isNonEmptyString(project)) {
    errors.push("environment.composeProject is required");
    return;
  }
  const lowered = project.trim().toLowerCase();
  if (FORBIDDEN_COMPOSE_PROJECTS.has(lowered) || lowered.includes("demo") || lowered.includes("042")) {
    errors.push(`environment.composeProject must be isolated (rejected: ${project})`);
  }
}

export function validatePrepareManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") {
    return { ok: false, errors: ["prepare manifest must be a JSON object"] };
  }
  if (manifest.schema_version !== ATU_SCHEMA_VERSION) errors.push("schema_version must be 1");
  if (manifest.phase !== "prepare") errors.push("phase must be 'prepare'");
  if (manifest.slot !== ATU_RESULT_SLOT) errors.push(`slot must be '${ATU_RESULT_SLOT}'`);
  if (manifest.profile !== ATU_PROFILE) errors.push(`profile must be '${ATU_PROFILE}'`);
  if (!isNonEmptyString(manifest.runId)) errors.push("runId is required");
  if (!isNonEmptyString(manifest.executorLabel)) errors.push("executorLabel is required");

  const secrets = findSecretKeys(manifest);
  if (secrets.length > 0) errors.push(`manifest must not contain secret fields: ${secrets.join(", ")}`);

  const env = manifest.environment;
  if (!env || typeof env !== "object") {
    errors.push("environment section is required");
  } else {
    validateComposeProject(env.composeProject, errors);
    if (!Array.isArray(env.composeFiles) || env.composeFiles.length === 0) {
      errors.push("environment.composeFiles must be a non-empty array");
    }
    if (!isNonEmptyString(env.volumeNamespace)) errors.push("environment.volumeNamespace is required");
    if (!isNonEmptyString(env.webuiUrl)) errors.push("environment.webuiUrl is required");
    if (!isNonEmptyString(env.mcpUrl)) errors.push("environment.mcpUrl is required");
    if (env.sharedWritableVolume === true) {
      errors.push("sharedWritableVolume=true is forbidden");
    }
  }

  if (!manifest.candidateSource || !isNonEmptyString(manifest.candidateSource.gitSha)) {
    errors.push("candidateSource.gitSha is required");
  }
  if (!manifest.baselineSource || !isNonEmptyString(manifest.baselineSource.imageRef)) {
    errors.push("baselineSource.imageRef is required");
  }
  if (!manifest.identities || typeof manifest.identities !== "object") {
    errors.push("identities section is required");
  }
  if (!manifest.scenarioPlan || !isNonEmptyString(manifest.scenarioPlan.seedPrefix)) {
    errors.push("scenarioPlan.seedPrefix is required");
  }
  if (!manifest.outputSlots || typeof manifest.outputSlots !== "object") {
    errors.push("outputSlots section is required");
  }

  return { ok: errors.length === 0, errors };
}

export function validateResolvedManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") {
    return { ok: false, errors: ["resolved manifest must be a JSON object"] };
  }
  if (manifest.schema_version !== ATU_SCHEMA_VERSION) errors.push("schema_version must be 1");
  if (manifest.phase !== "resolved") errors.push("phase must be 'resolved' (prepare manifest is rejected)");
  if (manifest.slot !== ATU_RESULT_SLOT) errors.push(`slot must be '${ATU_RESULT_SLOT}'`);
  if (manifest.profile !== ATU_PROFILE) errors.push(`profile must be '${ATU_PROFILE}'`);
  if (!isNonEmptyString(manifest.runId)) errors.push("runId is required");
  if (!isNonEmptyString(manifest.executorLabel)) errors.push("executorLabel is required");
  if (!isNonEmptyString(manifest.generatedAt)) errors.push("generatedAt is required");
  if (!isNonEmptyString(manifest.prepareManifestSha256)) errors.push("prepareManifestSha256 is required");

  const secrets = findSecretKeys(manifest);
  if (secrets.length > 0) errors.push(`manifest must not contain secret fields: ${secrets.join(", ")}`);

  const cand = manifest.candidate;
  if (!cand || typeof cand !== "object") {
    errors.push("candidate section is required");
  } else {
    if (!isNonEmptyString(cand.gitSha)) errors.push("candidate.gitSha is required");
    if (!isNonEmptyString(cand.imageDigest) || !cand.imageDigest.startsWith("sha256:")) {
      errors.push("candidate.imageDigest must be a sha256:... digest");
    }
    if (typeof cand.gitDirty !== "boolean") errors.push("candidate.gitDirty must be boolean");
    if (cand.gitDirty === false && cand.dirtyDiffSha256 !== null) {
      errors.push("candidate.dirtyDiffSha256 must be null when gitDirty=false");
    }
    if (cand.gitDirty === true && !isNonEmptyString(cand.dirtyDiffSha256)) {
      errors.push("candidate.dirtyDiffSha256 is required when gitDirty=true");
    }
    if (!isNonEmptyString(cand.lucyVersion)) errors.push("candidate.lucyVersion is required");
    if (!isNonEmptyString(cand.ktxVersion)) errors.push("candidate.ktxVersion is required");
  }

  const env = manifest.environment;
  if (!env || typeof env !== "object") {
    errors.push("environment section is required");
  } else {
    validateComposeProject(env.composeProject, errors);
    if (!Array.isArray(env.composeFiles) || env.composeFiles.length === 0) {
      errors.push("environment.composeFiles must be non-empty");
    }
    if (!env.serviceContainerIds || typeof env.serviceContainerIds !== "object" || Object.keys(env.serviceContainerIds).length === 0) {
      errors.push("environment.serviceContainerIds is required");
    }
    if (!env.volumes || typeof env.volumes !== "object" || Object.keys(env.volumes).length === 0) {
      errors.push("environment.volumes is required");
    }
    if (!isNonEmptyString(env.webuiUrl)) errors.push("environment.webuiUrl is required");
    if (!isNonEmptyString(env.mcpUrl)) errors.push("environment.mcpUrl is required");
    if (env.fixtureTier !== "scale") errors.push("environment.fixtureTier must be 'scale'");
    if (!env.scaleCheckArtifact || !isNonEmptyString(env.scaleCheckArtifact.path) || !isNonEmptyString(env.scaleCheckArtifact.sha256)) {
      errors.push("environment.scaleCheckArtifact.{path,sha256} is required");
    }
    if (!isNonEmptyString(env.isolatedDbIdentity)) errors.push("environment.isolatedDbIdentity is required");
  }

  const browser = manifest.browser;
  if (!browser || typeof browser !== "object") {
    errors.push("browser section is required");
  } else {
    if (!isNonEmptyString(browser.chromeVersion)) errors.push("browser.chromeVersion is required");
    if (browser.viewport !== "1920x1080") errors.push("browser.viewport must be '1920x1080'");
    if (browser.foreground !== true) errors.push("browser.foreground must be true");
    if (!isNonEmptyString(browser.sessionRef)) errors.push("browser.sessionRef is required");
  }

  if (!manifest.identities || typeof manifest.identities !== "object") {
    errors.push("identities section is required");
  } else {
    for (const role of ["auditReader", "noAuditReader", "interactiveMcp", "integrationMcp", "probeMcp"]) {
      const entry = manifest.identities[role];
      if (!entry || !isNonEmptyString(entry.label) || !isNonEmptyString(entry.permissionFingerprint)) {
        errors.push(`identities.${role}.{label,permissionFingerprint} is required`);
      }
    }
  }

  const baseline = manifest.baseline;
  if (!baseline || typeof baseline !== "object") {
    errors.push("baseline section is required");
  } else {
    if (!isNonEmptyString(baseline.preChangeImageDigest)) errors.push("baseline.preChangeImageDigest is required");
    if (!isNonEmptyString(baseline.dataSnapshotFingerprint)) errors.push("baseline.dataSnapshotFingerprint is required");
    if (!baseline.firstPageSamples || !isNonEmptyString(baseline.firstPageSamples.path)) {
      errors.push("baseline.firstPageSamples.path is required");
    }
    if (!baseline.csvBaseHashes || !isNonEmptyString(baseline.csvBaseHashes.turnsSha256) || !isNonEmptyString(baseline.csvBaseHashes.callsSha256)) {
      errors.push("baseline.csvBaseHashes.{turnsSha256,callsSha256} is required");
    }
  }

  const contract = manifest.contract;
  if (!contract || typeof contract !== "object") {
    errors.push("contract section is required");
  } else {
    if (contract.traceSchemaVersion !== 1) errors.push("contract.traceSchemaVersion must be 1");
    if (!Array.isArray(contract.caseIds) || contract.caseIds.length !== ATU_CASE_SET.length || !ATU_CASE_SET.every((id) => contract.caseIds.includes(id)) || contract.caseIds.some((id) => ATU_DEFERRED_043_CASES.includes(id))) {
      errors.push("contract.caseIds must match the exact 15 ATU-v043 case IDs (ATU-10 excluded)");
    }
    if (!Array.isArray(contract.excludedCases) || !ATU_DEFERRED_043_CASES.every((id) => contract.excludedCases.includes(id))) {
      errors.push("contract.excludedCases must list ATU-10 as deferred to v0.44");
    }
    if (!Array.isArray(contract.elementIds) || contract.elementIds.length !== 20 || !ATU_ELEMENT_IDS.every((id) => contract.elementIds.includes(id))) {
      errors.push("contract.elementIds must include E1..E20");
    }
    if (!Array.isArray(contract.excludedFutureSc) || contract.excludedFutureSc.length === 0) {
      errors.push("contract.excludedFutureSc must list excluded 0.45 SC-14..SC-17");
    }
  }

  const fixtures = manifest.fixtures;
  if (!fixtures || typeof fixtures !== "object") {
    errors.push("fixtures section is required");
  } else {
    for (const field of ["seedPlanPath", "seedPlanSha256", "seedPrefix", "expectedPath", "expectedSha256", "objectBindingsPath", "objectBindingsSha256"]) {
      if (!isNonEmptyString(fixtures[field])) errors.push(`fixtures.${field} is required`);
    }
  }

  if (!manifest.preparedArtifacts || typeof manifest.preparedArtifacts !== "object") {
    errors.push("preparedArtifacts section is required");
  }
  if (!manifest.outputSlots || typeof manifest.outputSlots !== "object") {
    errors.push("outputSlots section is required");
  }

  return { ok: errors.length === 0, errors };
}

export function validateExpectedManifest(expected) {
  const errors = [];
  if (!expected || typeof expected !== "object") {
    return { ok: false, errors: ["expected manifest must be a JSON object"] };
  }
  if (expected.schema_version !== ATU_SCHEMA_VERSION) errors.push("expected.schema_version must be 1");
  if (expected.slot !== ATU_RESULT_SLOT) errors.push(`expected.slot must be '${ATU_RESULT_SLOT}'`);
  if (!isNonEmptyString(expected.runId)) errors.push("expected.runId is required");
  if (!isNonEmptyString(expected.seedPlanSha256)) errors.push("expected.seedPlanSha256 is required");
  if (!isNonEmptyString(expected.candidateImageDigest)) errors.push("expected.candidateImageDigest is required");
  if (!isNonEmptyString(expected.dataSnapshotFingerprint)) errors.push("expected.dataSnapshotFingerprint is required");

  if (!Array.isArray(expected.caseIds) || expected.caseIds.length !== ATU_CASE_SET.length || !ATU_CASE_SET.every((id) => expected.caseIds.includes(id)) || expected.caseIds.some((id) => ATU_DEFERRED_043_CASES.includes(id))) {
    errors.push("expected.caseIds must contain all 15 ATU-v043 case IDs (ATU-10 excluded)");
  }

  const scenarios = Array.isArray(expected.scenarios) ? expected.scenarios : [];
  const byId = new Map();
  for (const item of scenarios) {
    if (!item || typeof item !== "object" || !isNonEmptyString(item.scenarioId)) {
      errors.push("each scenario must have a non-empty scenarioId");
      continue;
    }
    byId.set(item.scenarioId, item);
    for (const key of [
      "caseIds",
      "setupInputs",
      "identityLabel",
      "plannedTimeRange",
      "expectedMembership",
      "expectedCounts",
      "expectedFields",
      "expectedError",
      "oracleMethod",
      "evidenceSlots"
    ]) {
      if (!Object.prototype.hasOwnProperty.call(item, key)) {
        errors.push(`scenario ${item.scenarioId} missing required key '${key}'`);
      }
    }
  }
  const missingScenarios = ATU_REQUIRED_SCENARIO_IDS.filter((id) => !byId.has(id));
  if (missingScenarios.length > 0) {
    errors.push(`missing required scenarioIds (${missingScenarios.length}): ${missingScenarios.slice(0, 8).join(", ")}${missingScenarios.length > 8 ? "..." : ""}`);
  }

  return { ok: errors.length === 0, errors };
}

async function readJsonFile(filePath) {
  const raw = await readFile(filePath, "utf8");
  return { raw, sha256: sha256Hex(raw), json: JSON.parse(raw) };
}

async function probeHttp(url, options = {}) {
  const started = process.hrtime.bigint();
  try {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(3_000) });
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    return { reachable: true, status: res.status, elapsedMs: Number(elapsedMs.toFixed(2)) };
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

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (!tok.startsWith("--")) continue;
    const key = tok.slice(2);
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

async function writeJson(filePath, data) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export async function runFixturesCli(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  const flags = parseFlags(rest);
  if (!command || !["check", "seed", "oracle", "cleanup"].includes(command)) {
    console.error("Usage: atu-fixtures.mjs <check|seed|oracle|cleanup> --manifest <path> [--expected <path>] [--phase prepare|resolved] --out <dir>");
    return 2;
  }
  const outDir = flags.out;
  if (!isNonEmptyString(flags.manifest) || !isNonEmptyString(outDir)) {
    console.error("Both --manifest and --out are required");
    return 2;
  }

  let manifestFile;
  try {
    manifestFile = await readJsonFile(flags.manifest);
  } catch (error) {
    console.error(`Failed to read manifest: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  if (command === "check") {
    const phase = flags.phase;
    if (phase !== "prepare" && phase !== "resolved") {
      console.error("check requires --phase prepare|resolved");
      return 2;
    }
    if (phase === "prepare") {
      const check = validatePrepareManifest(manifestFile.json);
      const report = {
        schema_version: ATU_SCHEMA_VERSION,
        suiteId: ATU_SUITE_ID,
        slot: ATU_RESULT_SLOT,
        profile: ATU_PROFILE,
        phase: "prepare",
        verdict: check.ok ? "READY" : "NOT_READY",
        checkedAt: new Date().toISOString(),
        prepareManifestSha256: manifestFile.sha256,
        errors: check.errors
      };
      await writeJson(path.join(outDir, "check-prepare.json"), report);
      if (!check.ok) {
        console.error(`prepare check failed: ${check.errors.join("; ")}`);
        return 2;
      }
      return 0;
    }

    // phase === "resolved"
    if (!isNonEmptyString(flags.expected)) {
      console.error("check --phase resolved requires --expected <expected.json>");
      return 2;
    }
    let expectedFile;
    try {
      expectedFile = await readJsonFile(flags.expected);
    } catch (error) {
      console.error(`Failed to read expected: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    const resolvedCheck = validateResolvedManifest(manifestFile.json);
    const expectedCheck = validateExpectedManifest(expectedFile.json);
    const errors = [...resolvedCheck.errors, ...expectedCheck.errors];

    if (manifestFile.json.runId && expectedFile.json.runId && manifestFile.json.runId !== expectedFile.json.runId) {
      errors.push("runId mismatch between resolved manifest and expected.json");
    }

    // Verify prepared artifacts exist and match declared sha256
    const preparedArtifacts = manifestFile.json.preparedArtifacts ?? {};
    for (const [name, entry] of Object.entries(preparedArtifacts)) {
      if (!entry || typeof entry !== "object" || !isNonEmptyString(entry.path) || !isNonEmptyString(entry.sha256)) {
        errors.push(`preparedArtifacts.${name} must declare path and sha256`);
        continue;
      }
      try {
        const content = await readFile(entry.path);
        const actualSha = sha256Hex(content);
        if (actualSha !== entry.sha256) {
          errors.push(`preparedArtifacts.${name} sha256 mismatch`);
        }
      } catch {
        errors.push(`preparedArtifacts.${name} missing on disk: ${entry.path}`);
      }
    }

    let probes = null;
    if (flags["skip-network-probes"] !== true && manifestFile.json.environment) {
      const webuiHealth = await probeHttp(`${String(manifestFile.json.environment.webuiUrl).replace(/\/$/, "")}/api/health`);
      const mcpProbe = await probeHttp(String(manifestFile.json.environment.mcpUrl), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "atu-preflight", method: "ping", params: {} })
      });
      probes = { webuiHealth, mcpProbe };
      if (!webuiHealth.reachable || webuiHealth.status !== 200) {
        errors.push(`webui health unreachable or non-200 (${webuiHealth.status ?? webuiHealth.error})`);
      }
      if (!mcpProbe.reachable) {
        errors.push(`mcp endpoint unreachable (${mcpProbe.error})`);
      }
    }

    const report = {
      schema_version: ATU_SCHEMA_VERSION,
      suiteId: ATU_SUITE_ID,
      slot: ATU_RESULT_SLOT,
      profile: ATU_PROFILE,
      phase: "resolved",
      verdict: errors.length === 0 ? "READY" : "NOT_READY",
      checkedAt: new Date().toISOString(),
      resolvedManifestSha256: manifestFile.sha256,
      expectedSha256: expectedFile.sha256,
      caseSetDigest: computeCaseSetDigest(),
      probes,
      errors
    };
    await writeJson(path.join(outDir, "preflight.json"), report);
    if (errors.length > 0) {
      console.error(`resolved check failed: ${errors.join("; ")}`);
      return 2;
    }
    return 0;
  }

  if (command === "seed") {
    if (!isNonEmptyString(flags.expected)) {
      console.error("seed requires --expected <expected.json>");
      return 2;
    }
    const prepCheck = validatePrepareManifest(manifestFile.json);
    let expectedFile;
    try {
      expectedFile = await readJsonFile(flags.expected);
    } catch (error) {
      console.error(`Failed to read expected: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    const expCheck = validateExpectedManifest(expectedFile.json);
    const errors = [...prepCheck.errors, ...expCheck.errors];
    if (manifestFile.json.runId !== expectedFile.json.runId) errors.push("seed runId mismatch");
    if (errors.length > 0) {
      console.error(`seed validation failed: ${errors.join("; ")}`);
      return 2;
    }
    const seedPlan = {
      schema_version: ATU_SCHEMA_VERSION,
      slot: ATU_RESULT_SLOT,
      runId: manifestFile.json.runId,
      composeProject: manifestFile.json.environment.composeProject,
      volumeNamespace: manifestFile.json.environment.volumeNamespace,
      seedPrefix: manifestFile.json.scenarioPlan.seedPrefix,
      scenarioCount: expectedFile.json.scenarios.length,
      persistedAt: new Date().toISOString()
    };
    const seedPlanPath = path.join(outDir, "seed-plan.json");
    await writeJson(seedPlanPath, seedPlan);
    const expectedSnapshotPath = path.join(outDir, "expected.snapshot.json");
    await mkdir(outDir, { recursive: true });
    await writeFile(expectedSnapshotPath, expectedFile.raw, "utf8");
    const objectBindings = {
      schema_version: ATU_SCHEMA_VERSION,
      slot: ATU_RESULT_SLOT,
      runId: manifestFile.json.runId,
      seedPrefix: manifestFile.json.scenarioPlan.seedPrefix,
      bindings: Object.fromEntries(
        expectedFile.json.scenarios.map((s) => [s.scenarioId, { scenarioId: s.scenarioId, status: "planned" }])
      )
    };
    const objectBindingsPath = path.join(outDir, "object-bindings.json");
    // 真实写入审计库（仅当提供隔离 AUDIT_DB 时）；否则保持纯文件落盘（向后兼容）。
    const auditDb = process.env.AUDIT_DB || process.env.LUCY_AUDIT_DB || "";
    if (auditDb) {
      const { seedDatabase, buildScenarioPlan, cleanupSeededRows, probeLiveStack } = await import("./atu-seed.mjs");
      const { default: Database } = await import("better-sqlite3");
      const db = new Database(auditDb, { fileMustExist: true });
      try {
        const scenarioPlan = buildScenarioPlan({
          seedPrefix: manifestFile.json.scenarioPlan.seedPrefix,
          runId: manifestFile.json.runId
        });
        await writeJson(path.join(outDir, "scenario-plan.json"), scenarioPlan);
        const probe = flags["skip-network-probes"] ? null : await probeLiveStack(manifestFile.json.environment);
        if (probe) await writeJson(path.join(outDir, "live-probe.json"), probe);
        const { removedBefore, seedResult } = db.transaction(() => ({
          removedBefore: cleanupSeededRows(db, scenarioPlan),
          seedResult: seedDatabase(db, { scenarioPlan, expected: expectedFile.json, probe })
        }))();
        objectBindings.composeProject = seedPlan.composeProject;
        objectBindings.since = new Date(Date.parse(scenarioPlan.generatedAt) - 30 * 86400000).toISOString();
        Object.assign(objectBindings.bindings, seedResult.bindings);
        await writeJson(path.join(outDir, "real-seed-receipt.json"), {
          schema_version: ATU_SCHEMA_VERSION,
          slot: ATU_RESULT_SLOT,
          runId: manifestFile.json.runId,
          seedPrefix: scenarioPlan.seedPrefix,
          removedBefore,
          seeded: seedResult.seeded,
          live: seedResult.live,
          blocked: seedResult.blocked,
          liveScenarios: seedResult.liveScenarios,
          seededAt: new Date().toISOString()
        });
      } finally {
        db.close();
      }
    }
    await writeJson(objectBindingsPath, objectBindings);
    await writeJson(path.join(outDir, "seed-receipt.json"), {
      schema_version: ATU_SCHEMA_VERSION,
      slot: ATU_RESULT_SLOT,
      runId: manifestFile.json.runId,
      prepareManifestSha256: manifestFile.sha256,
      expectedSha256: expectedFile.sha256,
      seedPlanPath,
      seedPlanSha256: sha256Hex(await readFile(seedPlanPath, "utf8")),
      objectBindingsPath,
      objectBindingsSha256: sha256Hex(await readFile(objectBindingsPath, "utf8")),
      seededAt: new Date().toISOString()
    });
    return 0;
  }

  if (command === "oracle") {
    if (!isNonEmptyString(flags.expected)) {
      console.error("oracle requires --expected <expected.json>");
      return 2;
    }
    const prepCheck = validatePrepareManifest(manifestFile.json);
    let expectedFile;
    try {
      expectedFile = await readJsonFile(flags.expected);
    } catch (error) {
      console.error(`Failed to read expected: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    const expCheck = validateExpectedManifest(expectedFile.json);
    const errors = [...prepCheck.errors, ...expCheck.errors];
    if (!manifestFile.json.resolvedInputs || typeof manifestFile.json.resolvedInputs !== "object") {
      errors.push("prepare manifest missing resolvedInputs needed to freeze resolved-manifest.json");
    }
    if (errors.length > 0) {
      console.error(`oracle failed: ${errors.join("; ")}`);
      return 2;
    }

    const ri = manifestFile.json.resolvedInputs;
    const resolvedManifest = {
      schema_version: ATU_SCHEMA_VERSION,
      slot: ATU_RESULT_SLOT,
      runId: manifestFile.json.runId,
      profile: ATU_PROFILE,
      phase: "resolved",
      executorLabel: manifestFile.json.executorLabel,
      generatedAt: new Date().toISOString(),
      prepareManifestSha256: manifestFile.sha256,
      candidate: ri.candidate,
      environment: ri.environment,
      browser: ri.browser,
      identities: manifestFile.json.identities,
      baseline: ri.baseline,
      contract: {
        specVersion: ATU_SPEC_VERSION,
        traceSchemaVersion: 1,
        caseIds: [...ATU_CASE_SET],
        elementIds: [...ATU_ELEMENT_IDS],
        excludedCases: [...ATU_DEFERRED_043_CASES],
        excludedFutureSc: ["SC-14", "SC-15", "SC-16", "SC-17"],
        ...(ri.contract ?? {})
      },
      fixtures: {
        ...(ri.fixtures ?? {}),
        expectedPath: path.resolve(flags.expected),
        expectedSha256: expectedFile.sha256
      },
      preparedArtifacts: ri.preparedArtifacts ?? {},
      outputSlots: manifestFile.json.outputSlots
    };

    const resolvedValidation = validateResolvedManifest(resolvedManifest);
    if (!resolvedValidation.ok) {
      console.error(`oracle refused to fabricate incomplete resolved manifest: ${resolvedValidation.errors.join("; ")}`);
      return 2;
    }

    const resolvedPath = path.join(outDir, "resolved-manifest.json");
    await writeJson(resolvedPath, resolvedManifest);
    await writeJson(path.join(outDir, "oracle-report.json"), {
      schema_version: ATU_SCHEMA_VERSION,
      suiteId: ATU_SUITE_ID,
      slot: ATU_RESULT_SLOT,
      runId: manifestFile.json.runId,
      generatedAt: new Date().toISOString(),
      prepareManifestSha256: manifestFile.sha256,
      expectedSha256: expectedFile.sha256,
      resolvedManifestPath: resolvedPath,
      resolvedManifestSha256: sha256Hex(await readFile(resolvedPath, "utf8")),
      scenarioCount: expectedFile.json.scenarios.length,
      caseSetDigest: computeCaseSetDigest()
    });
    return 0;
  }

  if (command === "cleanup") {
    if (!isNonEmptyString(flags.expected)) {
      console.error("cleanup requires --expected <expected.json>");
      return 2;
    }
    const resolvedCheck = validateResolvedManifest(manifestFile.json);
    let expectedFile;
    try {
      expectedFile = await readJsonFile(flags.expected);
    } catch (error) {
      console.error(`Failed to read expected: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    const errors = [...resolvedCheck.errors];
    if (manifestFile.json.runId !== expectedFile.json.runId) {
      errors.push("runId mismatch between resolved manifest and expected.json");
    }
    if (errors.length > 0) {
      console.error(`cleanup validation failed: ${errors.join("; ")}`);
      return 2;
    }
    const auditDb = process.env.AUDIT_DB || process.env.LUCY_AUDIT_DB;
    let removed = null;
    if (auditDb) {
      if (manifestFile.json.fixtures.expectedSha256 !== expectedFile.sha256) {
        console.error("cleanup expected.json hash mismatch");
        return 2;
      }
      const { cleanupSeededRows } = await import("./atu-seed.mjs");
      const { default: Database } = await import("better-sqlite3");
      const db = new Database(auditDb, { fileMustExist: true });
      try {
        removed = cleanupSeededRows(db, {
          runId: manifestFile.json.runId, seedPrefix: manifestFile.json.fixtures.seedPrefix
        });
      } finally {
        db.close();
      }
    }
    await writeJson(path.join(outDir, "cleanup-receipt.json"), {
      removed,
      scope: auditDb ? "run_seed" : "files_only",
      schema_version: ATU_SCHEMA_VERSION,
      slot: ATU_RESULT_SLOT,
      runId: manifestFile.json.runId,
      composeProject: manifestFile.json.environment.composeProject,
      preserveNamedVolumes: true,
      cleanedAt: new Date().toISOString(),
      status: "CLEANED"
    });
    return 0;
  }

  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const code = await runFixturesCli(process.argv.slice(2));
  process.exit(code);
}
