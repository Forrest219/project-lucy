import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ATU_CASE_SET,
  ATU_ELEMENT_IDS,
  ATU_REQUIRED_SCENARIO_IDS,
  runFixturesCli,
  sha256Hex,
  validateExpectedManifest,
  validatePrepareManifest,
  validateResolvedManifest
} from "../atu-fixtures.mjs";
import { parseSelectedCases, runSuiteCli } from "../atu-suite-runner.mjs";

function makeExpected(runId = "atu-run-1") {
  return {
    schema_version: 1,
    slot: "ATU-v043",
    runId,
    seedPlanSha256: "a".repeat(64),
    candidateImageDigest: "sha256:" + "b".repeat(64),
    dataSnapshotFingerprint: "snap-1",
    caseIds: [...ATU_CASE_SET],
    scenarios: ATU_REQUIRED_SCENARIO_IDS.map((scenarioId) => ({
      scenarioId,
      caseIds: ["ATU-01"],
      setupInputs: { kind: "synthetic" },
      identityLabel: "interactiveMcp",
      plannedTimeRange: { since: "2026-12-10T00:00:00.000Z", until: "2026-12-17T00:00:00.000Z" },
      expectedMembership: null,
      expectedCounts: null,
      expectedFields: null,
      expectedError: null,
      oracleMethod: "db_raw_facts",
      evidenceSlots: ["case-results"]
    }))
  };
}

function makePrepareManifest(tmpDir, runId = "atu-run-1", artifactPath = "", artifactSha = "") {
  const caseEvidencePath = path.join(tmpDir, "runtime-evidence.json");
  return {
    schema_version: 1,
    phase: "prepare",
    slot: "ATU-v043",
    profile: "v043",
    runId,
    executorLabel: "unit-test-runner",
    candidateSource: { gitSha: "1804c98a" },
    baselineSource: { imageRef: "project-lucy:base" },
    environment: {
      composeProject: "lucy-v043-atu-iso",
      composeFiles: ["deploy/compose/demo.yml"],
      volumeNamespace: "lucy-v043-atu-iso-vol",
      webuiUrl: "http://127.0.0.1:55243",
      mcpUrl: "http://127.0.0.1:57943/mcp",
      sharedWritableVolume: false
    },
    identities: {
      auditReader: { label: "audit-reader", permissionFingerprint: "fp-1" },
      noAuditReader: { label: "no-audit-reader", permissionFingerprint: "fp-2" },
      interactiveMcp: { label: "interactive-mcp", permissionFingerprint: "fp-3" },
      integrationMcp: { label: "integration-mcp", permissionFingerprint: "fp-4" },
      probeMcp: { label: "probe-mcp", permissionFingerprint: "fp-5" }
    },
    scenarioPlan: { seedPrefix: "atu-iso-" },
    outputSlots: { caseEvidencePath },
    resolvedInputs: {
      candidate: {
        gitSha: "1804c98a",
        imageDigest: "sha256:" + "b".repeat(64),
        gitDirty: false,
        dirtyDiffSha256: null,
        lucyVersion: "0.43.0",
        ktxVersion: "0.16.0"
      },
      environment: {
        composeProject: "lucy-v043-atu-iso",
        composeFiles: ["deploy/compose/demo.yml"],
        serviceContainerIds: { webui: "cid-1" },
        volumes: { audit: "lucy-v043-atu-iso-audit" },
        webuiUrl: "http://127.0.0.1:55243",
        mcpUrl: "http://127.0.0.1:57943/mcp",
        fixtureTier: "scale",
        scaleCheckArtifact: { path: artifactPath, sha256: artifactSha },
        isolatedDbIdentity: "sqlite-iso-1"
      },
      browser: {
        chromeVersion: "159.0.0.0",
        viewport: "1920x1080",
        foreground: true,
        sessionRef: "chrome-fg-1"
      },
      baseline: {
        preChangeImageDigest: "sha256:" + "c".repeat(64),
        dataSnapshotFingerprint: "snap-1",
        firstPageSamples: { path: artifactPath },
        csvBaseHashes: { turnsSha256: "d".repeat(64), callsSha256: "e".repeat(64) }
      },
      fixtures: {
        seedPlanPath: path.join(tmpDir, "seed/seed-plan.json"),
        seedPlanSha256: "a".repeat(64),
        seedPrefix: "atu-iso-",
        objectBindingsPath: path.join(tmpDir, "seed/object-bindings.json"),
        objectBindingsSha256: "f".repeat(64)
      },
      preparedArtifacts: artifactPath ? { scaleCheck: { path: artifactPath, sha256: artifactSha } } : {}
    }
  };
}

test("parseSelectedCases enforces exact 15-case v043 set (ATU-10 excluded) and rejects future SC-14..17", () => {
  const all = parseSelectedCases("all");
  assert.equal(all.partial, false);
  assert.equal(all.selected.length, 15);
  assert.deepEqual(all.selected, [...ATU_CASE_SET]);
  assert.ok(!all.selected.includes("ATU-10"));

  const subset = parseSelectedCases("ATU-02,ATU-03");
  assert.equal(subset.partial, true);
  assert.deepEqual(subset.selected, ["ATU-02", "ATU-03"]);

  assert.match(parseSelectedCases("SC-14").error ?? "", /out-of-profile/);
  assert.match(parseSelectedCases("ATU-10").error ?? "", /excluded|deferred/);
  assert.match(parseSelectedCases("ATU-02,ATU-10").error ?? "", /excluded|deferred/);
  assert.match(parseSelectedCases("ATU-99").error ?? "", /unknown/);
  assert.match(parseSelectedCases("").error ?? "", /required/);
});

test("validatePrepareManifest rejects demo compose project and secret fields", () => {
  const prep = makePrepareManifest("/tmp/atu");
  prep.environment.composeProject = "demo";
  prep.identities.auditReader.password = "leak";
  const res = validatePrepareManifest(prep);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("composeProject")));
  assert.ok(res.errors.some((e) => e.includes("secret")));
});

test("two-phase fixtures CLI (prepare -> seed -> oracle -> resolved check -> runner -> cleanup)", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "atu-harness-test-"));
  try {
    const artifactPath = path.join(tmpDir, "scale-check.json");
    const artifactBody = '{"ok":true}\n';
    await writeFile(artifactPath, artifactBody, "utf8");
    const artifactSha = sha256Hex(artifactBody);

    const prepPath = path.join(tmpDir, "prepare-manifest.json");
    const expPath = path.join(tmpDir, "expected.json");
    const prep = makePrepareManifest(tmpDir, "atu-run-test", artifactPath, artifactSha);
    const exp = makeExpected("atu-run-test");
    await writeFile(prepPath, JSON.stringify(prep, null, 2), "utf8");
    await writeFile(expPath, JSON.stringify(exp, null, 2), "utf8");

    assert.equal(validateExpectedManifest(exp).ok, true);

    // 1. prepare check
    assert.equal(
      await runFixturesCli(["check", "--phase", "prepare", "--manifest", prepPath, "--out", path.join(tmpDir, "prep-check")]),
      0
    );

    // 2. seed
    assert.equal(
      await runFixturesCli(["seed", "--manifest", prepPath, "--expected", expPath, "--out", path.join(tmpDir, "seed")]),
      0
    );

    // 3. oracle freezes resolved-manifest.json
    const oracleDir = path.join(tmpDir, "oracle");
    assert.equal(
      await runFixturesCli(["oracle", "--manifest", prepPath, "--expected", expPath, "--out", oracleDir]),
      0
    );
    const resolvedPath = path.join(oracleDir, "resolved-manifest.json");
    const resolved = JSON.parse(await readFile(resolvedPath, "utf8"));
    assert.equal(validateResolvedManifest(resolved).ok, true);

    // 4. resolved check (offline probe skip for deterministic unit test)
    assert.equal(
      await runFixturesCli([
        "check", "--phase", "resolved",
        "--manifest", resolvedPath,
        "--expected", expPath,
        "--out", path.join(tmpDir, "preflight"),
        "--skip-network-probes"
      ]),
      0
    );

    // 5. runner rejects prepare manifest (exit 2)
    assert.equal(
      await runSuiteCli([
        "--profile", "v043",
        "--manifest", prepPath,
        "--expected", expPath,
        "--case", "all",
        "--strict",
        "--out", path.join(tmpDir, "run-bad-prepare"),
        "--skip-network-probes"
      ]),
      2
    );

    // 6. runner without runtime evidence reports BLOCKED with all 15 cases (exit 2)
    const blockedDir = path.join(tmpDir, "run-blocked");
    assert.equal(
      await runSuiteCli([
        "--profile", "v043",
        "--manifest", resolvedPath,
        "--expected", expPath,
        "--case", "all",
        "--strict",
        "--out", blockedDir,
        "--skip-network-probes"
      ]),
      2
    );
    const blockedResult = JSON.parse(await readFile(path.join(blockedDir, "result.json"), "utf8"));
    assert.equal(blockedResult.verdict, "BLOCKED");
    assert.equal(blockedResult.cases.length, 15);
    assert.equal(blockedResult.deferredCases.length, 1);
    assert.equal(blockedResult.deferredCases[0], "ATU-10");
    assert.equal(blockedResult.elements.length, 20);

    // 7. runner with complete passing evidence exits 0
    const completeEvidence = {
      cases: Object.fromEntries(ATU_CASE_SET.filter((id) => id !== "ATU-E").map((id) => [id, { status: "PASS" }])),
      elements: ATU_ELEMENT_IDS.map((id) => ({ id, status: "PASS" }))
    };
    await writeFile(prep.outputSlots.caseEvidencePath, JSON.stringify(completeEvidence, null, 2), "utf8");
    assert.equal(await runSuiteCli(["--profile","v043","--manifest",resolvedPath,"--expected",expPath,
      "--case","all","--strict","--out",path.join(tmpDir,"bare"),"--skip-network-probes"]), 2);
    const proof = JSON.stringify({ runId: resolved.runId, observations: ["test"] });
    await writeFile(path.join(tmpDir,"proof.json"), proof);
    completeEvidence.artifactHashes = {"proof.json": sha256Hex(proof)};
    completeEvidence.runId = resolved.runId;
    completeEvidence.resolvedManifestSha256 = sha256Hex(await readFile(resolvedPath,"utf8"));
    completeEvidence.expectedSha256 = sha256Hex(await readFile(expPath,"utf8"));
    for (const item of [...Object.values(completeEvidence.cases), ...completeEvidence.elements]) {
      Object.assign(item, {browserTimingMs: 21, apiTimingMs: 12, evidenceRefs: ["proof.json"]});
    }
    await writeFile(prep.outputSlots.caseEvidencePath, JSON.stringify(completeEvidence));
    const passDir = path.join(tmpDir, "run-pass");
    assert.equal(
      await runSuiteCli([
        "--profile", "v043",
        "--manifest", resolvedPath,
        "--expected", expPath,
        "--case", "all",
        "--strict",
        "--out", passDir,
        "--skip-network-probes"
      ]),
      0
    );
    const passResult = JSON.parse(await readFile(path.join(passDir, "result.json"), "utf8"));
    assert.equal(passResult.verdict, "PASS");
    assert.equal(passResult.cases.length, 15);

    await writeFile(path.join(tmpDir, "proof.json"), "changed");
    assert.equal(await runSuiteCli(["--profile","v043","--manifest",resolvedPath,"--expected",expPath,
      "--case","all","--strict","--out",path.join(tmpDir,"tampered"),"--skip-network-probes"]), 2);

    // 8. runner with any FAIL exits 1
    completeEvidence.cases["ATU-02"] = { status: "FAIL", reason: "watermark_mismatch" };
    await writeFile(prep.outputSlots.caseEvidencePath, JSON.stringify(completeEvidence, null, 2), "utf8");
    assert.equal(
      await runSuiteCli([
        "--profile", "v043",
        "--manifest", resolvedPath,
        "--expected", expPath,
        "--case", "all",
        "--strict",
        "--out", path.join(tmpDir, "run-fail"),
        "--skip-network-probes"
      ]),
      1
    );

    // 9. cleanup
    assert.equal(
      await runFixturesCli(["cleanup", "--manifest", resolvedPath, "--expected", expPath, "--out", path.join(tmpDir, "cleanup")]),
      0
    );
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});
