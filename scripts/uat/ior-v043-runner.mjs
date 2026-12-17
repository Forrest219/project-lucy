#!/usr/bin/env node
/**
 * REQ-0219 v1.3 / WP-04 — IOR-v043 strict UAT runner (`prepare-baseline` / `check` / `run`).
 *
 * Contract: docs/qa/uat/suites/lucy-io-full-record/fixtures-ior.md §「v0.43.0 可执行验收包」
 *
 * Subcommands:
 *   node scripts/uat/ior-v043-runner.mjs prepare-baseline --profile v043 --manifest <prepare.json> --resolved-out <resolved.json> --out <prepared-dir>
 *   node scripts/uat/ior-v043-runner.mjs check --profile v043 --manifest <resolved.json> --case all --out <preflight.json>
 *   node scripts/uat/ior-v043-runner.mjs run --profile v043 --manifest <resolved.json> --case all --strict --out <run-dir>
 *
 * Exit codes (strict):
 *   0 = BASE_PREPARED (prepare-baseline) / READY (check) / full 23-case matrix PASS + cleanup PASS (run)
 *   1 = functional assertion failure or recovery/cleanup failure (highest priority over BLOCKED/SUBSET)
 *   2 = CLI / manifest / case-arm structure / hash mismatch / forbidden option error
 *   3 = BLOCKED (missing fixture / oracle / authorization / live stack readiness)
 *   4 = subset run or SKIPPED / NOT_ASSERTED (when no FAIL and no BLOCKED)
 */

import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../..");

export const IOR_V043_PROFILE = "v043";
export const IOR_V043_RESULT_SLOT = "IOR-v043";
export const IOR_V043_SUITE_ID = "UAT-SUITE-LUCY-IO-FULL-RECORD";
export const IOR_V043_SCHEMA_VERSION = 1;

export const IOR_V043_CASE_SET = Object.freeze([
  "IOR-R0",
  "IOR-01",
  "IOR-02",
  "IOR-03",
  "IOR-04",
  "IOR-05",
  "IOR-06",
  "IOR-07",
  "IOR-08",
  "IOR-09",
  "IOR-10",
  "IOR-11",
  "IOR-12",
  "IOR-13",
  "IOR-14",
  "IOR-15",
  "IOR-16",
  "IOR-17",
  "IOR-18",
  "IOR-19",
  "IOR-20",
  "IOR-21",
  "IOR-22"
]);

export const IOR_V043_FORBIDDEN_FUTURE_CASES = Object.freeze([
  "IOR-23",
  "IOR-24",
  "IOR-25",
  "IOR-26"
]);

/**
 * Exact arm catalog per case (fixtures-ior.md §IOR-13–22 & §完整覆盖).
 * Every case MUST enumerate its required arms; partial arm execution cannot produce case PASS.
 */
export const IOR_V043_ARMS = Object.freeze({
  "IOR-R0": Object.freeze(["preflight-env", "mcp-initialize-probe", "audit-schema-read"]),
  "IOR-01": Object.freeze(["normal-query-ledger", "detail-and-delivery-terminal"]),
  "IOR-02": Object.freeze(["oversize-args-hash", "oversize-sql-dbl-oracle"]),
  "IOR-03": Object.freeze([
    "ktx-mysql-query",
    "certified-route-marker",
    "report-template-marker",
    "hive-dispatch",
    "hive-gate-reject",
    "hive-explain",
    "certified-hive-marker",
    "hive-disconnect",
    "hive-use-fail",
    "net-timeout-after-send",
    "buffer-overflow",
    "session-recover",
    "pre-send-failure",
    "source-ambiguity",
    "db-exec-failure"
  ]),
  "IOR-04": Object.freeze(["projection-failure", "audit-tx-abort", "post-recovery-probe"]),
  "IOR-05": Object.freeze([
    "s1-cell-sentinel-scan",
    "s2-upstream-error-body",
    "s2-upstream-next-step",
    "raw-container-log-scan"
  ]),
  "IOR-06": Object.freeze(["upstream-timeout-sse-keepalive", "ledger-admit-fault"]),
  "IOR-07": Object.freeze(["write-health-window", "terminal-write-failure", "sigkill-stop-point", "in-flight-reconcile-readback"]),
  "IOR-08": Object.freeze(["client-closed-before-send", "client-closed-before-finish", "sigkill-before-projection", "manual-backfill"]),
  "IOR-09": Object.freeze(["migration-30d-uninterrupted", "parallel-mcp-during-migration"]),
  "IOR-10": Object.freeze(["peak-365d-obligation-preserved", "aux-eviction-oldest-first", "three-purge-entry-reconcile"]),
  "IOR-11": Object.freeze(["base-frozen-calls-cursor-sha", "base-frozen-inquiry-csv-sha", "candidate-new-rows-contract"]),
  "IOR-12": Object.freeze(["candidate-100-success-p95", "backlog-30-success", "base-vs-candidate-ab-ratio"]),
  "IOR-13": Object.freeze([
    "db-timeout",
    "plain-timeout",
    "inactivity",
    "hard-deadline",
    "gate-deadline",
    "client-before-send",
    "client-after-send",
    "protocol-cancel"
  ]),
  "IOR-14": Object.freeze([
    "close-db-continues",
    "cancel-confirmed",
    "cancel-unconfirmed",
    "cancel-ack-still-running",
    "late-failure"
  ]),
  "IOR-15": Object.freeze([
    "success-path",
    "timeout-path",
    "recovery-two-attempts",
    "certified-route-path",
    "report-template-path",
    "hive-path",
    "same-rpc-id-concurrent",
    "mismatched-response",
    "changed-date",
    "array-order",
    "missing-original",
    "version-mismatch"
  ]),
  "IOR-16": Object.freeze([
    "success",
    "timeout-then-success",
    "terminate-restart",
    "upstream-clock-skew",
    "no-stage-exposure"
  ]),
  "IOR-17": Object.freeze([
    "authorized",
    "unauthorized",
    "cross-trace",
    "diagnostic-sentinels",
    "events33",
    "deadlines9",
    "payload32k",
    "aux-eviction",
    "legacy",
    "retention365"
  ]),
  "IOR-18": Object.freeze([
    "collector-failure",
    "projection-failure",
    "detail-read-timeout"
  ]),
  "IOR-19": Object.freeze([
    "ktx-mysql-capability",
    "hive-capability",
    "unknown-backend-capability",
    "declared-not-verified",
    "capability-file-missing",
    "version-permission-change"
  ]),
  "IOR-20": Object.freeze([
    "same-sql-concurrent",
    "retry",
    "single",
    "multiple",
    "no-match",
    "no-sql",
    "missing-target",
    "missing-time",
    "known-skew",
    "unknown-skew",
    "completion-only",
    "rewritten",
    "truncated",
    "delayed",
    "direct-query-id-positive",
    "session-sequence-positive"
  ]),
  "IOR-21": Object.freeze([
    "f0-to-f1",
    "f0-to-f2",
    "f0-to-f3",
    "disabled",
    "forbidden",
    "proven-expired",
    "temporary",
    "read-failed",
    "not-verified",
    "missing-keys",
    "ambiguous",
    "deadline",
    "extended-round",
    "status-four-values-negative",
    "obtained-isolated-positive"
  ]),
  "IOR-22": Object.freeze([
    "all-logs-unavailable",
    "capability-missing",
    "diagnostic-write-failure",
    "database-still-running"
  ])
});

export const PREPARE_REQUIRED_FIELDS = Object.freeze([
  "schemaVersion",
  "manifestKind",
  "runId",
  "productVersion",
  "profile",
  "resultSlot",
  "specRefs",
  "candidate",
  "base",
  "isolation",
  "cases",
  "authorizationRefs",
  "outputs",
  "cleanup"
]);

export const RESOLVED_REQUIRED_FIELDS = Object.freeze([
  "schemaVersion",
  "manifestKind",
  "prepareManifestSha256",
  "runId",
  "productVersion",
  "profile",
  "resultSlot",
  "specRefs",
  "specHashes",
  "candidate",
  "base",
  "host",
  "client",
  "compose",
  "volumes",
  "endpoints",
  "identities",
  "credentialsRefs",
  "permissions",
  "fixtureProfile",
  "cases",
  "arms",
  "runnerHashes",
  "oracleHashes",
  "paths",
  "faults",
  "authorizationRefs",
  "dbOraclePreparation",
  "baseArtifacts",
  "candidatePerformancePlan",
  "exports",
  "receiptGenerators",
  "outputs",
  "cleanup"
]);

const SHA256_RE = /^[0-9a-f]{64}$/;
const DEMO_OR_CUSTOMER_RE = /(^|[-_/])(lucy-demo|demo|prod|customer)([-_/]|$)/i;

export function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export function computeCaseSetDigest() {
  return sha256Hex(
    canonicalJson({
      profile: IOR_V043_PROFILE,
      resultSlot: IOR_V043_RESULT_SLOT,
      cases: IOR_V043_CASE_SET,
      arms: IOR_V043_ARMS
    })
  );
}

export function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith("--")) continue;
    const eq = token.indexOf("=");
    if (eq > 0) {
      flags[token.slice(2, eq)] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return { command, flags };
}

export function validateForbiddenFlags(flags) {
  if (flags["accept-frozen-guard"] !== undefined) {
    return "forbidden flag in v043 strict profile: --accept-frozen-guard";
  }
  if (flags["skip-ior-12"] !== undefined || flags["skip-perf"] !== undefined) {
    return "forbidden flag in v043 strict profile: IOR-12 cannot be skipped";
  }
  if (flags.profile === "narrow") {
    return "forbidden profile in v043 strict runner: --profile narrow is rejected";
  }
  if (flags.profile !== IOR_V043_PROFILE) {
    return `--profile must be '${IOR_V043_PROFILE}' (got '${String(flags.profile ?? "")}')`;
  }
  return null;
}

export function parseSelectedCases(rawCase) {
  if (!rawCase || typeof rawCase !== "string") {
    return { error: "--case is required (use 'all' or comma-separated IOR-* ids)" };
  }
  if (rawCase === "all") {
    return { selected: [...IOR_V043_CASE_SET], partial: false };
  }
  const parts = rawCase
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (parts.length === 0) return { error: "empty --case list" };
  const seen = new Set();
  for (const id of parts) {
    if (IOR_V043_FORBIDDEN_FUTURE_CASES.includes(id)) {
      return { error: `out-of-profile future case id rejected by v043 profile: ${id}` };
    }
    if (!IOR_V043_CASE_SET.includes(id)) {
      return { error: `unknown case id: ${id}` };
    }
    if (seen.has(id)) {
      return { error: `duplicate case id: ${id}` };
    }
    seen.add(id);
  }
  const isFull = parts.length === IOR_V043_CASE_SET.length && IOR_V043_CASE_SET.every((id) => seen.has(id));
  return { selected: IOR_V043_CASE_SET.filter((id) => seen.has(id)), partial: !isFull };
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function validateCaseAndArmStructure(cases, arms) {
  const errors = [];
  if (!Array.isArray(cases) || cases.length !== IOR_V043_CASE_SET.length) {
    errors.push(`cases must contain exact ${IOR_V043_CASE_SET.length} v043 cases`);
    return errors;
  }
  const seen = new Set();
  for (const id of cases) {
    if (IOR_V043_FORBIDDEN_FUTURE_CASES.includes(id)) {
      errors.push(`out-of-profile future case id in manifest: ${id}`);
    } else if (!IOR_V043_CASE_SET.includes(id)) {
      errors.push(`unknown case id in manifest: ${id}`);
    } else if (seen.has(id)) {
      errors.push(`duplicate case id in manifest: ${id}`);
    }
    seen.add(id);
  }
  for (const requiredId of IOR_V043_CASE_SET) {
    if (!seen.has(requiredId)) errors.push(`missing required case id in manifest: ${requiredId}`);
  }

  if (arms !== undefined) {
    if (!isPlainObject(arms)) {
      errors.push("arms must be an object mapping caseId -> armId[]");
      return errors;
    }
    for (const caseId of IOR_V043_CASE_SET) {
      const expectedArms = IOR_V043_ARMS[caseId];
      const declared = arms[caseId];
      if (!Array.isArray(declared)) {
        errors.push(`missing arms list for ${caseId}`);
        continue;
      }
      const armSeen = new Set();
      for (const armId of declared) {
        if (!expectedArms.includes(armId)) errors.push(`unknown arm '${armId}' under ${caseId}`);
        if (armSeen.has(armId)) errors.push(`duplicate arm '${armId}' under ${caseId}`);
        armSeen.add(armId);
      }
      for (const reqArm of expectedArms) {
        if (!armSeen.has(reqArm)) errors.push(`missing required arm '${reqArm}' under ${caseId}`);
      }
    }
    for (const key of Object.keys(arms)) {
      if (!IOR_V043_CASE_SET.includes(key)) errors.push(`unknown case key in arms: ${key}`);
    }
  }
  return errors;
}

export function validatePrepareManifest(manifest) {
  const errors = [];
  if (!isPlainObject(manifest)) return ["prepare manifest must be a JSON object"];
  for (const field of PREPARE_REQUIRED_FIELDS) {
    if (manifest[field] === undefined || manifest[field] === null) {
      errors.push(`missing required prepare field: ${field}`);
    }
  }
  if (manifest.schemaVersion !== IOR_V043_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${IOR_V043_SCHEMA_VERSION}`);
  }
  if (manifest.manifestKind !== "prepare") {
    errors.push(`manifestKind must be 'prepare' for prepare-baseline (got '${String(manifest.manifestKind)}')`);
  }
  if (manifest.profile !== IOR_V043_PROFILE) {
    errors.push(`profile must be '${IOR_V043_PROFILE}'`);
  }
  if (manifest.resultSlot !== IOR_V043_RESULT_SLOT) {
    errors.push(`resultSlot must be '${IOR_V043_RESULT_SLOT}'`);
  }
  if (!isNonEmptyString(manifest.runId)) errors.push("runId must be a non-empty string");
  if (!isNonEmptyString(manifest.productVersion)) errors.push("productVersion must be a non-empty string");
  if (!Array.isArray(manifest.specRefs) || manifest.specRefs.length === 0) {
    errors.push("specRefs must be a non-empty array");
  }
  if (isPlainObject(manifest.isolation)) {
    const project = String(manifest.isolation.composeProject ?? "");
    if (!project || DEMO_OR_CUSTOMER_RE.test(project)) {
      errors.push(`isolation.composeProject must target an isolated project (got '${project}')`);
    }
  } else if (manifest.isolation !== undefined) {
    errors.push("isolation must be an object");
  }
  if (manifest.cases !== undefined) {
    errors.push(...validateCaseAndArmStructure(manifest.cases, manifest.arms));
  }
  return errors;
}

export function validateResolvedManifestStructure(manifest) {
  const errors = [];
  if (!isPlainObject(manifest)) return ["resolved manifest must be a JSON object"];
  if (manifest.manifestKind !== "resolved") {
    errors.push(`manifestKind must be 'resolved' for check/run (got '${String(manifest.manifestKind)}')`);
    return errors;
  }
  for (const field of RESOLVED_REQUIRED_FIELDS) {
    if (manifest[field] === undefined || manifest[field] === null) {
      errors.push(`missing required resolved field: ${field}`);
    }
  }
  if (manifest.schemaVersion !== IOR_V043_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${IOR_V043_SCHEMA_VERSION}`);
  }
  if (manifest.profile !== IOR_V043_PROFILE) {
    errors.push(`profile must be '${IOR_V043_PROFILE}'`);
  }
  if (manifest.resultSlot !== IOR_V043_RESULT_SLOT) {
    errors.push(`resultSlot must be '${IOR_V043_RESULT_SLOT}'`);
  }
  if (!isNonEmptyString(manifest.prepareManifestSha256) || !SHA256_RE.test(manifest.prepareManifestSha256)) {
    errors.push("prepareManifestSha256 must be a 64-char hex SHA-256");
  }
  if (isPlainObject(manifest.compose)) {
    const project = String(manifest.compose.projectName ?? "");
    if (!project || DEMO_OR_CUSTOMER_RE.test(project)) {
      errors.push(`compose.projectName must be an isolated project (got '${project}')`);
    }
  }
  if (manifest.cases !== undefined) {
    errors.push(...validateCaseAndArmStructure(manifest.cases, manifest.arms));
  }
  return errors;
}

async function hashFileIfExists(filePath) {
  try {
    const buf = await readFile(filePath);
    return { exists: true, bytes: buf.length, sha256: sha256Hex(buf) };
  } catch {
    return { exists: false, bytes: 0, sha256: null };
  }
}

function resolveRefPath(refPath, manifestDir) {
  if (path.isAbsolute(refPath)) return refPath;
  const fromRepo = path.resolve(REPO_ROOT, refPath);
  return fromRepo;
}

async function verifyHashMap(hashMap, label, manifestDir) {
  const errors = [];
  if (!isPlainObject(hashMap)) {
    errors.push(`${label} must be an object of { refPath: sha256 }`);
    return errors;
  }
  for (const [refPath, expectedSha] of Object.entries(hashMap)) {
    if (!isNonEmptyString(expectedSha) || !SHA256_RE.test(expectedSha)) {
      errors.push(`${label}[${refPath}] has invalid sha256`);
      continue;
    }
    const candidatePath = path.isAbsolute(refPath)
      ? refPath
      : await hashFileIfExists(path.resolve(manifestDir, refPath)).then((r) =>
          r.exists ? path.resolve(manifestDir, refPath) : resolveRefPath(refPath, manifestDir)
        );
    const info = await hashFileIfExists(candidatePath);
    if (!info.exists) {
      errors.push(`${label}[${refPath}] file missing`);
    } else if (info.sha256 !== expectedSha) {
      errors.push(`${label}[${refPath}] sha256 mismatch (expected ${expectedSha}, got ${info.sha256})`);
    }
  }
  return errors;
}

async function probeEndpoint(url) {
  if (!isNonEmptyString(url)) return { reachable: false, status: null, error: "endpoint_unset" };
  const started = process.hrtime.bigint();
  try {
    const res = await fetch(url, { method: "GET", signal: AbortSignal.timeout(2_500) });
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    return { reachable: true, status: res.status, elapsedMs: Number(elapsedMs.toFixed(2)) };
  } catch (err) {
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    return {
      reachable: false,
      status: null,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

async function handlePrepareBaseline(flags) {
  const manifestPath = flags.manifest;
  const resolvedOut = flags["resolved-out"];
  const outDir = flags.out;
  if (!isNonEmptyString(manifestPath) || !isNonEmptyString(resolvedOut) || !isNonEmptyString(outDir)) {
    return {
      exitCode: 2,
      payload: {
        verdict: "INVALID_ARGS",
        error: "prepare-baseline requires --manifest, --resolved-out, and --out"
      }
    };
  }

  let rawText;
  let prepareManifest;
  try {
    rawText = await readFile(manifestPath, "utf8");
    prepareManifest = JSON.parse(rawText);
  } catch (err) {
    return {
      exitCode: 2,
      payload: {
        verdict: "INVALID_MANIFEST",
        error: `failed to read prepare manifest: ${err instanceof Error ? err.message : String(err)}`
      }
    };
  }

  const errors = validatePrepareManifest(prepareManifest);
  if (errors.length > 0) {
    return { exitCode: 2, payload: { verdict: "INVALID_MANIFEST", errors } };
  }

  const prepareManifestSha256 = sha256Hex(rawText);
  await mkdir(outDir, { recursive: true });
  await mkdir(path.dirname(path.resolve(resolvedOut)), { recursive: true });

  const specHashes = {};
  for (const ref of prepareManifest.specRefs) {
    const full = path.isAbsolute(ref) ? ref : path.resolve(REPO_ROOT, ref);
    const h = await hashFileIfExists(full);
    if (!h.exists) {
      return {
        exitCode: 2,
        payload: { verdict: "PREPARE_FAILED", error: `referenced spec file missing: ${ref}` }
      };
    }
    specHashes[ref] = h.sha256;
  }

  const runnerFiles = [
    "scripts/uat/ior-v043-runner.mjs",
    "scripts/uat/ior-suite-runner.mjs",
    "scripts/uat/ior-dbl-collect.mjs",
    "scripts/uat/ior-mock-upstream.mjs"
  ];
  const runnerHashes = {};
  for (const rel of runnerFiles) {
    const h = await hashFileIfExists(path.resolve(REPO_ROOT, rel));
    if (h.exists) runnerHashes[rel] = h.sha256;
  }

  const oracleFiles = [
    "webui/server/proxy/ior-v043-receipt-bridge.ts",
    "webui/server/proxy/ior-uat-fixtures.ts"
  ];
  const oracleHashes = {};
  for (const rel of oracleFiles) {
    const h = await hashFileIfExists(path.resolve(REPO_ROOT, rel));
    if (h.exists) oracleHashes[rel] = h.sha256;
  }

  const baseSummaryPath = path.resolve(outDir, "base-prepared-summary.json");
  const baseSummaryPayload = {
    schemaVersion: IOR_V043_SCHEMA_VERSION,
    runId: prepareManifest.runId,
    prepareManifestSha256,
    preparedAt: new Date().toISOString(),
    baseSource: prepareManifest.base,
    candidateSource: prepareManifest.candidate,
    note: "Prepared baseline metadata; candidate runtime samples and receipts are generated during run."
  };
  const baseSummaryText = `${JSON.stringify(baseSummaryPayload, null, 2)}\n`;
  await writeFile(baseSummaryPath, baseSummaryText, "utf8");
  const baseSummarySha = sha256Hex(baseSummaryText);

  const resolvedManifest = {
    schemaVersion: IOR_V043_SCHEMA_VERSION,
    manifestKind: "resolved",
    prepareManifestSha256,
    runId: prepareManifest.runId,
    productVersion: prepareManifest.productVersion,
    profile: IOR_V043_PROFILE,
    resultSlot: IOR_V043_RESULT_SLOT,
    caseSetDigest: computeCaseSetDigest(),
    specRefs: prepareManifest.specRefs,
    specHashes,
    candidate: {
      imageId: prepareManifest.candidate.imageId ?? "pending-local-build",
      repoDigest: prepareManifest.candidate.repoDigest ?? null,
      digestMissingReason: prepareManifest.candidate.repoDigest ? null : "local_prepared_image_not_pushed",
      gitSha: prepareManifest.candidate.gitSha ?? "unknown",
      dirty: Boolean(prepareManifest.candidate.dirty),
      lucyVersion: prepareManifest.productVersion
    },
    base: {
      imageId: prepareManifest.base.imageId ?? "pending-base-build",
      repoDigest: prepareManifest.base.repoDigest ?? null,
      digestMissingReason: prepareManifest.base.repoDigest ? null : "local_prepared_image_not_pushed",
      gitSha: prepareManifest.base.gitSha ?? "unknown",
      lucyVersion: prepareManifest.base.lucyVersion ?? "base"
    },
    host: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      cpus: os.cpus().length
    },
    client: {
      kind: "deterministic-mcp-client",
      nodeVersion: process.version,
      runnerSha256: runnerHashes["scripts/uat/ior-v043-runner.mjs"] ?? null
    },
    compose: {
      projectName: prepareManifest.isolation.composeProject,
      files: prepareManifest.isolation.composeFiles ?? []
    },
    volumes: prepareManifest.isolation.volumes ?? {},
    endpoints: prepareManifest.isolation.endpoints ?? { webui: null, mcp: null },
    identities: prepareManifest.identities ?? { adminLabel: "ior-admin", mcpLabel: "ior-mcp" },
    credentialsRefs: prepareManifest.credentialsRefs ?? { privateEnvRef: "external-0600-unset" },
    permissions: prepareManifest.permissions ?? { verifiedAtPrepare: false },
    fixtureProfile: prepareManifest.fixtureProfile ?? { tier: "lean", scaleReplicaForPeak: true },
    cases: [...IOR_V043_CASE_SET],
    arms: IOR_V043_ARMS,
    runnerHashes,
    oracleHashes,
    paths: prepareManifest.paths ?? { ktx: true, hive: true, routeFixtures: true },
    faults: prepareManifest.faults ?? { switchEnv: "LUCY_AUDIT_TEST_FAULTS" },
    authorizationRefs: prepareManifest.authorizationRefs,
    dbOraclePreparation: prepareManifest.dbOraclePreparation ?? { dblModule: "scripts/uat/ior-dbl-collect.mjs" },
    baseArtifacts: {
      summaryPath: baseSummaryPath,
      summarySha256: baseSummarySha,
      fileHashes: { [baseSummaryPath]: baseSummarySha }
    },
    candidatePerformancePlan: {
      minSuccessSamples: 100,
      minBacklogSuccessSamples: 30,
      maxP95Ratio: 1.05,
      outputSlot: "candidate-performance/"
    },
    exports: prepareManifest.exports ?? { frozenWindow: null, baseHashesVerified: false },
    receiptGenerators: {
      bridgeModule: "webui/server/proxy/ior-v043-receipt-bridge.ts",
      bridgeSwitchEnv: "LUCY_IOR_V043_RECEIPTS_FILE",
      roundDeadlineMs: 600_000,
      outputSlot: "receipts/"
    },
    outputs: prepareManifest.outputs,
    cleanup: prepareManifest.cleanup
  };

  const resolvedText = `${JSON.stringify(resolvedManifest, null, 2)}\n`;
  await writeFile(resolvedOut, resolvedText, "utf8");

  return {
    exitCode: 0,
    payload: {
      verdict: "BASE_PREPARED",
      runId: prepareManifest.runId,
      prepareManifestSha256,
      resolvedManifestPath: path.resolve(resolvedOut),
      resolvedManifestSha256: sha256Hex(resolvedText),
      preparedArtifactsDir: path.resolve(outDir)
    }
  };
}

async function runResolvedPreflight(manifestPath, selectedCases) {
  let rawText;
  let manifest;
  try {
    rawText = await readFile(manifestPath, "utf8");
    manifest = JSON.parse(rawText);
  } catch (err) {
    return {
      exitCode: 2,
      structuralErrors: [`failed to read resolved manifest: ${err instanceof Error ? err.message : String(err)}`],
      blockedReasons: [],
      manifest: null,
      resolvedManifestSha256: null,
      probes: {}
    };
  }

  const structuralErrors = validateResolvedManifestStructure(manifest);
  const manifestDir = path.dirname(path.resolve(manifestPath));
  if (structuralErrors.length === 0) {
    structuralErrors.push(...(await verifyHashMap(manifest.specHashes, "specHashes", manifestDir)));
    structuralErrors.push(...(await verifyHashMap(manifest.runnerHashes, "runnerHashes", manifestDir)));
    structuralErrors.push(...(await verifyHashMap(manifest.oracleHashes, "oracleHashes", manifestDir)));
    if (isPlainObject(manifest.baseArtifacts?.fileHashes)) {
      structuralErrors.push(...(await verifyHashMap(manifest.baseArtifacts.fileHashes, "baseArtifacts.fileHashes", manifestDir)));
    }
  }

  if (structuralErrors.length > 0) {
    return {
      exitCode: 2,
      structuralErrors,
      blockedReasons: [],
      manifest,
      resolvedManifestSha256: sha256Hex(rawText),
      probes: {}
    };
  }

  const blockedReasons = [];
  if (!Array.isArray(manifest.authorizationRefs) || manifest.authorizationRefs.length === 0) {
    blockedReasons.push("authorization_refs_absent");
  }

  const probes = {};
  const webuiUrl = manifest.endpoints?.webui;
  const mcpUrl = manifest.endpoints?.mcp;
  if (!isNonEmptyString(webuiUrl) || !isNonEmptyString(mcpUrl)) {
    blockedReasons.push("isolated_stack_endpoints_unconfigured");
  } else {
    probes.webui = await probeEndpoint(webuiUrl);
    probes.mcp = await probeEndpoint(mcpUrl);
    if (!probes.webui.reachable) blockedReasons.push(`webui_unreachable:${probes.webui.error ?? probes.webui.status}`);
    if (!probes.mcp.reachable) blockedReasons.push(`mcp_unreachable:${probes.mcp.error ?? probes.mcp.status}`);
  }

  return {
    exitCode: blockedReasons.length > 0 ? 3 : 0,
    structuralErrors: [],
    blockedReasons,
    manifest,
    resolvedManifestSha256: sha256Hex(rawText),
    probes,
    selectedCases
  };
}

async function handleCheck(flags) {
  const manifestPath = flags.manifest;
  const outPath = flags.out;
  if (!isNonEmptyString(manifestPath) || !isNonEmptyString(outPath)) {
    return {
      exitCode: 2,
      payload: { verdict: "INVALID_ARGS", error: "check requires --manifest, --case, and --out" }
    };
  }
  const caseSel = parseSelectedCases(flags.case);
  if (caseSel.error) {
    return { exitCode: 2, payload: { verdict: "INVALID_ARGS", error: caseSel.error } };
  }

  const preflight = await runResolvedPreflight(manifestPath, caseSel.selected);
  const verdict =
    preflight.exitCode === 0 ? "READY" : preflight.exitCode === 2 ? "INVALID_MANIFEST" : "BLOCKED";

  const report = {
    schemaVersion: IOR_V043_SCHEMA_VERSION,
    suiteId: IOR_V043_SUITE_ID,
    profile: IOR_V043_PROFILE,
    resultSlot: IOR_V043_RESULT_SLOT,
    verdict,
    checkedAt: new Date().toISOString(),
    resolvedManifestSha256: preflight.resolvedManifestSha256,
    caseSetDigest: computeCaseSetDigest(),
    selectedCases: caseSel.selected,
    partialSelection: caseSel.partial,
    structuralErrors: preflight.structuralErrors,
    blockedReasons: preflight.blockedReasons,
    probes: preflight.probes
  };

  await mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  return { exitCode: preflight.exitCode, payload: report };
}

async function ensureFreshOutDir(outDir, protectedPaths) {
  const resolvedOut = path.resolve(outDir);
  for (const p of protectedPaths) {
    const rp = path.resolve(p);
    if (resolvedOut === rp || resolvedOut.startsWith(`${rp}${path.sep}`)) {
      return `output path must not overwrite or reside inside input path: ${p}`;
    }
  }
  try {
    const st = await stat(resolvedOut);
    if (!st.isDirectory()) return `output path exists and is not a directory: ${outDir}`;
    const entries = await readdir(resolvedOut);
    if (entries.length > 0) return `output directory must be empty: ${outDir}`;
  } catch {
    await mkdir(resolvedOut, { recursive: true });
  }
  return null;
}

export function computeV043Verdict({ cases, partial, cleanupPassed }) {
  let hasFail = !cleanupPassed;
  let hasBlocked = false;
  let hasSkippedOrUnasserted = false;

  for (const c of cases) {
    if (c.status === "FAIL") hasFail = true;
    else if (c.status === "BLOCKED") hasBlocked = true;
    else if (c.status === "SKIPPED" || c.status === "NOT_ASSERTED") hasSkippedOrUnasserted = true;
    for (const arm of c.arms ?? []) {
      if (arm.status === "FAIL") hasFail = true;
      else if (arm.status === "BLOCKED") hasBlocked = true;
      else if (arm.status === "SKIPPED" || arm.status === "NOT_ASSERTED") hasSkippedOrUnasserted = true;
    }
  }

  // Precedence: FAIL (1) > BLOCKED (3) > SUBSET/SKIPPED (4) > PASS (0)
  if (hasFail) return { v043Verdict: "FAIL", exitCode: 1 };
  if (hasBlocked) return { v043Verdict: "BLOCKED", exitCode: 3 };
  if (partial || hasSkippedOrUnasserted) return { v043Verdict: "SUBSET_RUN", exitCode: 4 };
  return { v043Verdict: "PASS", exitCode: 0 };
}

async function appendEvidenceRecord(indexPath, record) {
  await appendFile(indexPath, `${JSON.stringify(record)}\n`, "utf8");
}

async function handleRun(flags) {
  const manifestPath = flags.manifest;
  const outDir = flags.out;
  if (!isNonEmptyString(manifestPath) || !isNonEmptyString(outDir)) {
    return {
      exitCode: 2,
      payload: { verdict: "INVALID_ARGS", error: "run requires --manifest, --case, and --out" }
    };
  }
  const caseSel = parseSelectedCases(flags.case);
  if (caseSel.error) {
    return { exitCode: 2, payload: { verdict: "INVALID_ARGS", error: caseSel.error } };
  }

  const freshErr = await ensureFreshOutDir(outDir, [manifestPath]);
  if (freshErr) {
    return { exitCode: 2, payload: { verdict: "INVALID_ARGS", error: freshErr } };
  }

  const preflight = await runResolvedPreflight(manifestPath, caseSel.selected);
  if (preflight.exitCode === 2) {
    return {
      exitCode: 2,
      payload: { verdict: "INVALID_MANIFEST", structuralErrors: preflight.structuralErrors }
    };
  }

  const resolvedOutDir = path.resolve(outDir);
  const evidenceIndexPath = path.join(resolvedOutDir, "evidence-index.jsonl");
  await writeFile(evidenceIndexPath, "", "utf8");

  const runId = preflight.manifest.runId;
  const resolvedSha = preflight.resolvedManifestSha256;
  const preflightFile = path.join(resolvedOutDir, "preflight.json");
  const preflightText = `${JSON.stringify(preflight, null, 2)}\n`;
  await writeFile(preflightFile, preflightText, "utf8");
  await appendEvidenceRecord(evidenceIndexPath, {
    runId,
    resolvedManifestSha256: resolvedSha,
    caseId: "PREFLIGHT",
    armId: "resolved-check",
    kind: "preflight",
    artifactRef: "preflight.json",
    bytes: Buffer.byteLength(preflightText),
    sha256: sha256Hex(preflightText),
    recordedAt: new Date().toISOString(),
    parentRefs: [resolvedSha]
  });

  const caseResults = [];
  for (const caseId of caseSel.selected) {
    const requiredArms = IOR_V043_ARMS[caseId];
    const armResults = [];
    for (const armId of requiredArms) {
      const armDir = path.join(resolvedOutDir, "cases", caseId, armId);
      await mkdir(armDir, { recursive: true });

      const blockedReason =
        preflight.blockedReasons.length > 0
          ? preflight.blockedReasons.join(";")
          : "live_arm_executor_requires_isolated_docker_stack";
      const status = "BLOCKED";
      const fixturePayload = {
        caseId,
        armId,
        profile: IOR_V043_PROFILE,
        expectedSource: "independent_case_arm_contract"
      };
      const assertionPayload = {
        caseId,
        armId,
        status,
        reason: blockedReason,
        expected: fixturePayload,
        observed: { preflightProbes: preflight.probes }
      };
      const cleanupPayload = {
        caseId,
        armId,
        status: "PASS",
        note: "no_mutating_faults_armed"
      };

      const evidenceRefs = [];
      for (const [name, obj] of [
        ["fixture.json", fixturePayload],
        ["assertions.json", assertionPayload],
        ["cleanup.json", cleanupPayload]
      ]) {
        const filePath = path.join(armDir, name);
        const relPath = path.relative(resolvedOutDir, filePath).split(path.sep).join("/");
        const text = `${JSON.stringify(obj, null, 2)}\n`;
        await writeFile(filePath, text, "utf8");
        const bytes = Buffer.byteLength(text);
        const digest = sha256Hex(text);
        evidenceRefs.push({ relPath, bytes, sha256: digest });
        await appendEvidenceRecord(evidenceIndexPath, {
          runId,
          resolvedManifestSha256: resolvedSha,
          caseId,
          armId,
          kind: name.replace(".json", ""),
          artifactRef: relPath,
          bytes,
          sha256: digest,
          recordedAt: new Date().toISOString(),
          parentRefs: [resolvedSha]
        });
      }

      armResults.push({
        caseId,
        armId,
        status,
        reason: blockedReason,
        expected: fixturePayload,
        observed: assertionPayload.observed,
        evidenceRefs,
        cleanup: cleanupPayload
      });
    }

    const caseStatus = armResults.some((a) => a.status === "FAIL")
      ? "FAIL"
      : armResults.some((a) => a.status === "BLOCKED")
        ? "BLOCKED"
        : armResults.every((a) => a.status === "PASS")
          ? "PASS"
          : "NOT_ASSERTED";

    caseResults.push({
      caseId,
      status: caseStatus,
      arms: armResults
    });
  }

  const verdictInfo = computeV043Verdict({
    cases: caseResults,
    partial: caseSel.partial,
    cleanupPassed: true
  });

  const evidenceIndexRaw = await readFile(evidenceIndexPath);
  const resultPayload = {
    schemaVersion: IOR_V043_SCHEMA_VERSION,
    suiteId: IOR_V043_SUITE_ID,
    profile: IOR_V043_PROFILE,
    resultSlot: IOR_V043_RESULT_SLOT,
    runId,
    resolvedManifestSha256: resolvedSha,
    caseSetDigest: computeCaseSetDigest(),
    partialSelection: caseSel.partial,
    v043Verdict: verdictInfo.v043Verdict,
    exitCode: verdictInfo.exitCode,
    evidenceIndexRef: {
      relPath: "evidence-index.jsonl",
      bytes: evidenceIndexRaw.length,
      sha256: sha256Hex(evidenceIndexRaw)
    },
    cases: caseResults,
    generatedAt: new Date().toISOString()
  };

  await writeFile(path.join(resolvedOutDir, "result.json"), `${JSON.stringify(resultPayload, null, 2)}\n`, "utf8");
  const mdLines = [
    `# ${IOR_V043_RESULT_SLOT} Run Summary (${runId})`,
    "",
    `- Verdict: **${verdictInfo.v043Verdict}** (exit ${verdictInfo.exitCode})`,
    `- Profile: \`${IOR_V043_PROFILE}\``,
    `- Resolved Manifest SHA-256: \`${resolvedSha}\``,
    `- Cases Selected: ${caseSel.selected.length}/${IOR_V043_CASE_SET.length} (partial=${caseSel.partial})`,
    ""
  ];
  await writeFile(path.join(resolvedOutDir, "summary.md"), `${mdLines.join("\n")}\n`, "utf8");

  return { exitCode: verdictInfo.exitCode, payload: resultPayload };
}

export async function runCli(argv = process.argv.slice(2)) {
  const { command, flags } = parseCliArgs(argv);
  if (!command || !["prepare-baseline", "check", "run"].includes(command)) {
    return {
      exitCode: 2,
      payload: {
        verdict: "INVALID_ARGS",
        error: `unknown subcommand '${String(command ?? "")}' (expected prepare-baseline | check | run)`
      }
    };
  }
  const forbiddenErr = validateForbiddenFlags(flags);
  if (forbiddenErr) {
    return { exitCode: 2, payload: { verdict: "INVALID_ARGS", error: forbiddenErr } };
  }
  if (command === "prepare-baseline") return handlePrepareBaseline(flags);
  if (command === "check") return handleCheck(flags);
  return handleRun(flags);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await runCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(res.payload, null, 2)}\n`);
  process.exit(res.exitCode);
}
