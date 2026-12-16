import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  QCF_CASE_SET,
  QCF_PROFILE,
  QCF_RESULT_SLOT,
  buildExpectedOracle,
  computeCaseSetDigest,
  sha256Hex,
  validatePrepareManifest,
  validateResolvedManifest
} from "../qcf-fixtures.mjs";
import { runQcfSuite } from "../qcf-suite-runner.mjs";

const tempDirs = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await rm(dir, { recursive: true, force: true });
  }
});

describe("REQ-0257 QCF-v043 harness & oracle contracts", () => {
  it("builds independent metadata-only oracle with 9B UTF-8 primitive and exact BigInt overflow decimals", () => {
    const oracle = buildExpectedOracle();
    assert.equal(oracle.profile, QCF_PROFILE);
    assert.equal(oracle.resultSlot, QCF_RESULT_SLOT);
    assert.equal(oracle.caseSet.length, 14);
    assert.equal(oracle.caseSetDigest, computeCaseSetDigest());
    assert.equal(oracle.utf8Primitive.expectedBytes, 9);
    assert.equal(oracle.numericOverflow.arms[0].exactSumDecimal, "18014398509481982");
    assert.equal(oracle.numericOverflow.arms[1].exactSumDecimal, "9232379236109515775");
    assert.equal(oracle.summaryArithmetic.expectedSum, 60);
    assert.equal(oracle.bounds.maxCostCaptureBytes, 8192);
    assert.equal(oracle.bounds.maxGroups, 100);
  });

  it("validates prepare & resolved manifests and rejects shared demo project names", () => {
    const validPrepare = {
      phase: "prepare",
      profile: QCF_PROFILE,
      resultSlot: QCF_RESULT_SLOT,
      caseSet: [...QCF_CASE_SET],
      caseSetDigest: computeCaseSetDigest(),
      source: { commitSha: "3e15ff89" },
      authorization: { owner: "qa-lead" },
      environment: { composeFile: "deploy/compose/demo.yml", projectName: "lucy-qcf-v043-iso", tier: "lean" }
    };
    assert.deepEqual(validatePrepareManifest(validPrepare), []);

    const sharedDemo = {
      ...validPrepare,
      environment: { ...validPrepare.environment, projectName: "lucy-demo" }
    };
    assert.ok(validatePrepareManifest(sharedDemo).some((msg) => msg.includes("shared demo")));

    const missingCase = {
      ...validPrepare,
      caseSet: QCF_CASE_SET.slice(0, 10)
    };
    assert.ok(validatePrepareManifest(missingCase).some((msg) => msg.includes("missing required case")));
  });

  it("strict runner exits 2 on invalid case/digest and marks BLOCKED when runtime is unreachable", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-qcf-harness-"));
    tempDirs.push(dir);
    const oracle = buildExpectedOracle();
    const expectedPath = path.join(dir, "expected.metadata.json");
    const expectedRaw = `${JSON.stringify(oracle, null, 2)}\n`;
    await writeFile(expectedPath, expectedRaw, "utf8");

    const resolved = {
      phase: "resolved",
      runId: "qcf-test-run-1",
      profile: QCF_PROFILE,
      resultSlot: QCF_RESULT_SLOT,
      prepareSha256: sha256Hex("prepare"),
      caseSet: [...QCF_CASE_SET],
      caseSetDigest: computeCaseSetDigest(),
      candidate: { commitSha: "3e15ff89", imageDigest: "sha256:cand" },
      baseline: { imageDigest: "sha256:base" },
      environment: {
        composeFile: "deploy/compose/demo.yml",
        projectName: "lucy-qcf-v043-iso",
        mcpUrl: "http://127.0.0.1:1/mcp"
      },
      authorization: { owner: "qa-lead" },
      oracle: { expectedSha256: sha256Hex(expectedRaw) },
      scopes: { primary: "scope-a" },
      producers: { registered: ["fixture-producer"] },
      tooling: { runner: "scripts/uat/qcf-suite-runner.mjs" },
      faults: { reversible: true }
    };
    assert.deepEqual(validateResolvedManifest(resolved), []);

    const manifestPath = path.join(dir, "run-manifest.resolved.json");
    await writeFile(manifestPath, `${JSON.stringify(resolved, null, 2)}\n`, "utf8");

    // Unknown case -> exit 2
    const badCaseOut = path.join(dir, "out-bad-case");
    const badCaseCode = await runQcfSuite([
      "--profile",
      "v043",
      "--manifest",
      manifestPath,
      "--expected",
      expectedPath,
      "--case",
      "QCF-99",
      "--strict",
      "--out",
      badCaseOut
    ]);
    assert.equal(badCaseCode, 2);

    // Valid subset against unreachable runtime -> BLOCKED, exit 2, partial=true
    const outDir = path.join(dir, "out-blocked");
    const code = await runQcfSuite([
      "--profile",
      "v043",
      "--manifest",
      manifestPath,
      "--expected",
      expectedPath,
      "--case",
      "QCF-R0,QCF-01",
      "--strict",
      "--out",
      outDir
    ]);
    assert.equal(code, 2);
    const result = JSON.parse(await readFile(path.join(outDir, "result.json"), "utf8"));
    assert.equal(result.verdict, "BLOCKED");
    assert.equal(result.partial, true);
    assert.deepEqual(result.selectedCaseSet, ["QCF-R0", "QCF-01"]);
    assert.equal(result.cases["QCF-R0"].status, "BLOCKED");
  });
});
