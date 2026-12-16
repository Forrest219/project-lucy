#!/usr/bin/env node
/**
 * REQ-0257 — QCF-v043 专属夹具、三阶段清单校验与独立元数据 oracle。
 *
 * 契约来源：docs/qa/uat/suites/question-cost-capture-foundation/fixtures.md
 * 只保存受控元数据、散列与期望算式；严禁保存业务原文、SQL、结果单元格或凭据。
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const QCF_PROFILE = "v043";
export const QCF_RESULT_SLOT = "QCF-v043";
export const QCF_SPEC_VERSION = "v1.0";
export const QCF_CASE_SET = Object.freeze([
  "QCF-R0",
  "QCF-01",
  "QCF-02",
  "QCF-03",
  "QCF-04",
  "QCF-05",
  "QCF-06",
  "QCF-07",
  "QCF-08",
  "QCF-09",
  "QCF-10",
  "QCF-11",
  "QCF-12",
  "QCF-13"
]);

const FORBIDDEN_SHARED_PROJECTS = new Set(["project-lucy", "lucy-demo", "lucy", "demo", "default"]);

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.keys(value)
    .sort()
    .filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
  return `{${entries.join(",")}}`;
}

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function computeCaseSetDigest(caseSet = QCF_CASE_SET) {
  return sha256Hex(
    canonicalJson({
      profile: QCF_PROFILE,
      resultSlot: QCF_RESULT_SLOT,
      version: QCF_SPEC_VERSION,
      caseSet: [...caseSet]
    })
  );
}

export function validateCaseSet(caseSet, digest) {
  const errors = [];
  if (!Array.isArray(caseSet)) {
    return ["caseSet must be an array"];
  }
  const seen = new Set();
  for (const id of caseSet) {
    if (typeof id !== "string" || !QCF_CASE_SET.includes(id)) {
      errors.push(`unknown case id: ${String(id)}`);
    } else if (seen.has(id)) {
      errors.push(`duplicate case id: ${id}`);
    } else {
      seen.add(id);
    }
  }
  for (const required of QCF_CASE_SET) {
    if (!seen.has(required)) {
      errors.push(`missing required case: ${required}`);
    }
  }
  if (errors.length === 0) {
    const expectedDigest = computeCaseSetDigest(caseSet);
    if (digest !== expectedDigest) {
      errors.push(`caseSetDigest mismatch: expected ${expectedDigest}, got ${String(digest)}`);
    }
  }
  return errors;
}

export function buildExpectedOracle() {
  // UTF-8 primitive computed strictly in memory from code points (U+0041 U+4E2D U+1F642 U+000A); text is never persisted.
  const primitiveText = String.fromCodePoint(0x0041, 0x4e2d, 0x1f642, 0x000a);
  const primitiveBytes = Buffer.byteLength(primitiveText, "utf8");
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
  const body = {
    schemaVersion: 1,
    profile: QCF_PROFILE,
    resultSlot: QCF_RESULT_SLOT,
    specVersion: QCF_SPEC_VERSION,
    caseSet: [...QCF_CASE_SET],
    caseSetDigest: computeCaseSetDigest(),
    utf8Primitive: {
      sampleId: "utf8-primitive-v1",
      codePoints: ["U+0041", "U+4E2D", "U+1F642", "U+000A"],
      expectedBytes: primitiveBytes
    },
    numericOverflow: {
      maxSafeInteger: Number.MAX_SAFE_INTEGER,
      arms: [
        {
          arm: "js_safe_integer_boundary",
          multiplier: 2,
          exactSumDecimal: (maxSafe * 2n).toString(10),
          expectedState: "unavailable",
          expectedReason: "numeric_overflow"
        },
        {
          arm: "sqlite_i64_sum_overflow",
          multiplier: 1025,
          exactSumDecimal: (maxSafe * 1025n).toString(10),
          expectedState: "unavailable",
          expectedReason: "numeric_overflow"
        }
      ]
    },
    summaryArithmetic: {
      validValues: [10, 20, 30],
      missingCount: 1,
      expectedCount: 4,
      expectedValidCount: 3,
      expectedMissingCount: 1,
      expectedSum: 60,
      expectedMin: 10,
      expectedMax: 30
    },
    bounds: {
      maxCostCaptureBytes: 8192,
      maxAttempts: 16,
      maxAssetRefs: 16,
      maxAssetRefBytes: 1536,
      maxNamespaceIdBytes: 128,
      maxResourceKeyBytes: 512,
      maxVersionRefBytes: 128,
      maxMissingReasonsBytes: 1024,
      maxModelRowBytes: 4096,
      maxModelBatch: 32,
      maxGroups: 100,
      retentionDays: 365,
      retentionBatchMax: 1000,
      summaryBudgetMs: 2000
    },
    overheadGate: {
      sampleCount: 300,
      minFloorMs: 1,
      baselineRatio: 0.05
    },
    forbiddenInEvidence: [
      "raw_question_text",
      "raw_sql",
      "result_cell_values",
      "credentials_or_tokens",
      "model_prompt_or_completion"
    ]
  };
  return {
    ...body,
    oracleSha256: sha256Hex(canonicalJson(body))
  };
}

export function validatePrepareManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["prepare manifest must be a JSON object"];
  }
  if (manifest.phase !== "prepare") errors.push(`phase must be "prepare", got ${String(manifest.phase)}`);
  if (manifest.profile !== QCF_PROFILE) errors.push(`profile must be "${QCF_PROFILE}"`);
  if (manifest.resultSlot !== QCF_RESULT_SLOT) errors.push(`resultSlot must be "${QCF_RESULT_SLOT}"`);
  errors.push(...validateCaseSet(manifest.caseSet, manifest.caseSetDigest));
  if (!manifest.source?.commitSha) errors.push("source.commitSha is required");
  if (!manifest.authorization?.owner) errors.push("authorization.owner is required");
  if (!manifest.environment?.composeFile) errors.push("environment.composeFile is required");
  if (!manifest.environment?.projectName) {
    errors.push("environment.projectName is required");
  } else if (FORBIDDEN_SHARED_PROJECTS.has(String(manifest.environment.projectName).trim().toLowerCase())) {
    errors.push(`environment.projectName must be isolated, cannot target shared demo "${manifest.environment.projectName}"`);
  }
  if (!manifest.environment?.tier || manifest.environment.tier !== "lean") {
    errors.push(`environment.tier must be "lean" (minimum sufficient tier)`);
  }
  return errors;
}

export function validateResolvedManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["resolved manifest must be a JSON object"];
  }
  if (manifest.phase !== "resolved") errors.push(`phase must be "resolved", got ${String(manifest.phase)}`);
  if (!manifest.runId || typeof manifest.runId !== "string") errors.push("runId is required");
  if (manifest.profile !== QCF_PROFILE) errors.push(`profile must be "${QCF_PROFILE}"`);
  if (manifest.resultSlot !== QCF_RESULT_SLOT) errors.push(`resultSlot must be "${QCF_RESULT_SLOT}"`);
  if (!manifest.prepareSha256 || typeof manifest.prepareSha256 !== "string") {
    errors.push("prepareSha256 is required");
  }
  errors.push(...validateCaseSet(manifest.caseSet, manifest.caseSetDigest));
  if (!manifest.candidate?.commitSha || !manifest.candidate?.imageDigest) {
    errors.push("candidate.commitSha and candidate.imageDigest are required");
  }
  if (!manifest.baseline?.imageDigest) errors.push("baseline.imageDigest is required");
  if (!manifest.environment?.composeFile || !manifest.environment?.projectName || !manifest.environment?.mcpUrl) {
    errors.push("environment.composeFile, environment.projectName, and environment.mcpUrl are required");
  } else if (FORBIDDEN_SHARED_PROJECTS.has(String(manifest.environment.projectName).trim().toLowerCase())) {
    errors.push(`environment.projectName must be isolated, cannot target shared demo "${manifest.environment.projectName}"`);
  }
  if (!manifest.authorization?.owner) errors.push("authorization.owner is required");
  if (!manifest.oracle?.expectedSha256) errors.push("oracle.expectedSha256 is required");
  if (!manifest.scopes || !manifest.producers) errors.push("scopes and producers metadata are required");
  if (!manifest.tooling || !manifest.faults) errors.push("tooling and faults declarations are required");
  return errors;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (!next || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    }
  }
  return { command, flags };
}

async function readJson(filePath) {
  const raw = await readFile(filePath, "utf8");
  return { raw, data: JSON.parse(raw) };
}

async function runCli(argv) {
  const { command, flags } = parseArgs(argv);
  if (command === "oracle") {
    if (!flags.out) {
      console.error("Usage: qcf-fixtures.mjs oracle --out <expected.metadata.json>");
      return 2;
    }
    const oracle = buildExpectedOracle();
    await mkdir(path.dirname(path.resolve(flags.out)), { recursive: true });
    await writeFile(flags.out, `${JSON.stringify(oracle, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ ok: true, out: flags.out, oracleSha256: oracle.oracleSha256 }));
    return 0;
  }

  if (command === "check") {
    const phase = flags.phase;
    if ((phase !== "prepare" && phase !== "resolved") || !flags.manifest) {
      console.error("Usage: qcf-fixtures.mjs check --phase prepare|resolved --manifest <path>");
      return 2;
    }
    const { data } = await readJson(flags.manifest);
    const errors = phase === "prepare" ? validatePrepareManifest(data) : validateResolvedManifest(data);
    if (errors.length > 0) {
      console.error(JSON.stringify({ ok: false, phase, errors }, null, 2));
      return 2;
    }
    console.log(JSON.stringify({ ok: true, phase, caseSetDigest: data.caseSetDigest }));
    return 0;
  }

  if (command === "seed") {
    if (!flags.manifest || !flags.out) {
      console.error("Usage: qcf-fixtures.mjs seed --manifest <prepare-manifest.json> --out <dir>");
      return 2;
    }
    const { raw, data } = await readJson(flags.manifest);
    const errors = validatePrepareManifest(data);
    if (errors.length > 0) {
      console.error(JSON.stringify({ ok: false, errors }, null, 2));
      return 2;
    }
    const outDir = path.resolve(flags.out);
    await mkdir(outDir, { recursive: true });
    const oracle = buildExpectedOracle();
    const expectedPath = path.join(outDir, "expected.metadata.json");
    const expectedRaw = `${JSON.stringify(oracle, null, 2)}\n`;
    await writeFile(expectedPath, expectedRaw, "utf8");
    const expectedSha256 = sha256Hex(expectedRaw);
    const seedMeta = {
      schemaVersion: 1,
      isolatedProject: data.environment.projectName,
      prepareSha256: sha256Hex(raw),
      expectedPath,
      expectedSha256,
      createdAt: new Date().toISOString()
    };
    const seedPath = path.join(outDir, "seed-metadata.json");
    await writeFile(seedPath, `${JSON.stringify(seedMeta, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ ok: true, seedPath, expectedPath, expectedSha256 }));
    return 0;
  }

  if (command === "cleanup") {
    if (!flags.manifest) {
      console.error("Usage: qcf-fixtures.mjs cleanup --manifest <run-manifest.resolved.json>");
      return 2;
    }
    const { data } = await readJson(flags.manifest);
    const errors = validateResolvedManifest(data);
    if (errors.length > 0) {
      console.error(JSON.stringify({ ok: false, errors }, null, 2));
      return 2;
    }
    const targets = Array.isArray(data.fixture?.cleanupPaths) ? data.fixture.cleanupPaths : [];
    const removed = [];
    for (const target of targets) {
      if (typeof target !== "string" || !target.includes(data.environment.projectName)) {
        console.error(`Refusing to remove path without isolated project prefix: ${String(target)}`);
        return 2;
      }
      try {
        await stat(target);
        await rm(target, { recursive: true, force: true });
        removed.push(target);
      } catch {
        // Already absent.
      }
    }
    console.log(JSON.stringify({ ok: true, projectName: data.environment.projectName, removed }));
    return 0;
  }

  console.error("Usage: qcf-fixtures.mjs <check|oracle|seed|cleanup> [options]");
  return 2;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    });
}
