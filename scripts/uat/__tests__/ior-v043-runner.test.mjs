import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  IOR_V043_ARMS,
  IOR_V043_CASE_SET,
  IOR_V043_PROFILE,
  IOR_V043_RESULT_SLOT,
  computeV043Verdict,
  parseSelectedCases,
  runCli
} from "../ior-v043-runner.mjs";

const tempDirs = [];
const originalFetch = globalThis.fetch;

function makeTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-ior-v043-runner-"));
  tempDirs.push(dir);
  return dir;
}

function makePrepareManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    manifestKind: "prepare",
    runId: "ior-v043-test-run-001",
    productVersion: "0.43.0",
    profile: IOR_V043_PROFILE,
    resultSlot: IOR_V043_RESULT_SLOT,
    specRefs: ["docs/qa/uat/suites/lucy-io-full-record/fixtures-ior.md"],
    candidate: { gitSha: "abc1234", dirty: false },
    base: { gitSha: "434b0ca", lucyVersion: "0.41.0" },
    isolation: {
      composeProject: "lucy-ior-uat",
      composeFiles: ["deploy/compose/docker-compose.demo.yml", "deploy/compose/docker-compose.ior-uat.yml"],
      endpoints: { webui: "http://127.0.0.1:55299/api/healthz", mcp: "http://127.0.0.1:57999/mcp" }
    },
    cases: [...IOR_V043_CASE_SET],
    arms: IOR_V043_ARMS,
    authorizationRefs: ["docs/plans/lucy-20261212-trace-development-handoff-plan.md"],
    outputs: { runsDir: "inbox/ior-v043/test" },
    cleanup: { downCommand: "docker compose -p lucy-ior-uat down" },
    ...overrides
  };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("REQ-0219 IOR-v043 strict runner (WP-04)", () => {
  it("freezes exact 23-case set (IOR-R0 + IOR-01..22) and rejects future IOR-23..26 or duplicates", () => {
    assert.equal(IOR_V043_CASE_SET.length, 23);
    assert.equal(IOR_V043_CASE_SET[0], "IOR-R0");
    assert.equal(IOR_V043_CASE_SET[22], "IOR-22");
    for (const caseId of IOR_V043_CASE_SET) {
      assert.ok(Array.isArray(IOR_V043_ARMS[caseId]) && IOR_V043_ARMS[caseId].length > 0, `arms missing for ${caseId}`);
    }

    assert.equal(parseSelectedCases("all").partial, false);
    assert.equal(parseSelectedCases("IOR-01,IOR-13").partial, true);
    assert.match(parseSelectedCases("IOR-23").error, /out-of-profile future case/);
    assert.match(parseSelectedCases("IOR-26").error, /out-of-profile future case/);
    assert.match(parseSelectedCases("IOR-01,IOR-01").error, /duplicate case id/);
    assert.match(parseSelectedCases("IOR-99").error, /unknown case id/);
  });

  it("rejects forbidden flags (--profile narrow, --accept-frozen-guard, --skip-ior-12) with exit 2", async () => {
    const narrow = await runCli(["check", "--profile", "narrow", "--manifest", "x.json", "--case", "all", "--out", "o.json"]);
    assert.equal(narrow.exitCode, 2);
    assert.match(narrow.payload.error, /narrow/);

    const frozen = await runCli(["run", "--profile", "v043", "--accept-frozen-guard", "--manifest", "x.json", "--case", "all", "--out", "o"]);
    assert.equal(frozen.exitCode, 2);
    assert.match(frozen.payload.error, /accept-frozen-guard/);

    const skip12 = await runCli(["run", "--profile", "v043", "--skip-ior-12", "--manifest", "x.json", "--case", "all", "--out", "o"]);
    assert.equal(skip12.exitCode, 2);
    assert.match(skip12.payload.error, /IOR-12/);
  });

  it("two-phase manifest negative controls: prepare -> resolved, cross-phase rejection, hash mismatch, and READY check without future run artifacts", async () => {
    const dir = makeTempDir();
    const preparePath = path.join(dir, "prepare-manifest.json");
    const resolvedPath = path.join(dir, "resolved-run-manifest.json");
    const preparedDir = path.join(dir, "prepared-artifacts");

    // 1. prepare-baseline succeeds WITHOUT imageDigest, fixtureDigest, or base samples
    writeFileSync(preparePath, JSON.stringify(makePrepareManifest(), null, 2));
    const prep = await runCli([
      "prepare-baseline",
      "--profile",
      "v043",
      "--manifest",
      preparePath,
      "--resolved-out",
      resolvedPath,
      "--out",
      preparedDir
    ]);
    assert.equal(prep.exitCode, 0);
    assert.equal(prep.payload.verdict, "BASE_PREPARED");

    // 2. Passing prepare manifest to check/run MUST fail with exit 2
    const wrongCheck = await runCli([
      "check",
      "--profile",
      "v043",
      "--manifest",
      preparePath,
      "--case",
      "all",
      "--out",
      path.join(dir, "wrong-check.json")
    ]);
    assert.equal(wrongCheck.exitCode, 2);

    const wrongRun = await runCli([
      "run",
      "--profile",
      "v043",
      "--manifest",
      preparePath,
      "--case",
      "all",
      "--out",
      path.join(dir, "wrong-run")
    ]);
    assert.equal(wrongRun.exitCode, 2);

    // 3. Passing resolved manifest to prepare-baseline MUST fail with exit 2
    const wrongPrep = await runCli([
      "prepare-baseline",
      "--profile",
      "v043",
      "--manifest",
      resolvedPath,
      "--resolved-out",
      path.join(dir, "resolved-2.json"),
      "--out",
      path.join(dir, "prep-2")
    ]);
    assert.equal(wrongPrep.exitCode, 2);

    // 4. Tampering with a resolved hash MUST fail check with exit 2
    const tamperedPath = path.join(dir, "tampered-resolved.json");
    const resolvedObj = JSON.parse(readFileSync(resolvedPath, "utf8"));
    resolvedObj.specHashes["docs/qa/uat/suites/lucy-io-full-record/fixtures-ior.md"] = "0".repeat(64);
    writeFileSync(tamperedPath, JSON.stringify(resolvedObj, null, 2));
    const tamperedCheck = await runCli([
      "check",
      "--profile",
      "v043",
      "--manifest",
      tamperedPath,
      "--case",
      "all",
      "--out",
      path.join(dir, "tampered-check.json")
    ]);
    assert.equal(tamperedCheck.exitCode, 2);
    assert.ok(tamperedCheck.payload.structuralErrors.some((e) => e.includes("sha256 mismatch")));

    // 5. Valid resolved manifest WITHOUT future candidate samples/receipts returns READY (exit 0) when endpoints are reachable
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
    const readyCheck = await runCli([
      "check",
      "--profile",
      "v043",
      "--manifest",
      resolvedPath,
      "--case",
      "all",
      "--out",
      path.join(dir, "ready-check.json")
    ]);
    assert.equal(readyCheck.exitCode, 0);
    assert.equal(readyCheck.payload.verdict, "READY");

    // 6. Unreachable stack returns BLOCKED (exit 3)
    globalThis.fetch = async () => {
      throw new Error("ECONNREFUSED");
    };
    const blockedCheck = await runCli([
      "check",
      "--profile",
      "v043",
      "--manifest",
      resolvedPath,
      "--case",
      "all",
      "--out",
      path.join(dir, "blocked-check.json")
    ]);
    assert.equal(blockedCheck.exitCode, 3);
    assert.equal(blockedCheck.payload.verdict, "BLOCKED");
  });

  it("rejects non-isolated lucy-demo composeProject in prepare-baseline with exit 2", async () => {
    const dir = makeTempDir();
    const preparePath = path.join(dir, "demo-prepare.json");
    writeFileSync(
      preparePath,
      JSON.stringify(
        makePrepareManifest({
          isolation: { composeProject: "lucy-demo", composeFiles: [] }
        })
      )
    );
    const res = await runCli([
      "prepare-baseline",
      "--profile",
      "v043",
      "--manifest",
      preparePath,
      "--resolved-out",
      path.join(dir, "resolved.json"),
      "--out",
      path.join(dir, "prepared")
    ]);
    assert.equal(res.exitCode, 2);
    assert.ok(res.payload.errors.some((e) => e.includes("isolated project")));
  });

  it("run writes append-only evidence-index.jsonl and result.json without mutating frozen resolved manifest", async () => {
    const dir = makeTempDir();
    const preparePath = path.join(dir, "prepare.json");
    const resolvedPath = path.join(dir, "resolved.json");
    const preparedDir = path.join(dir, "prepared");
    const runOutDir = path.join(dir, "run-out");

    writeFileSync(preparePath, JSON.stringify(makePrepareManifest(), null, 2));
    const prep = await runCli([
      "prepare-baseline",
      "--profile",
      "v043",
      "--manifest",
      preparePath,
      "--resolved-out",
      resolvedPath,
      "--out",
      preparedDir
    ]);
    assert.equal(prep.exitCode, 0);
    const resolvedBefore = readFileSync(resolvedPath, "utf8");

    globalThis.fetch = async () => {
      throw new Error("ECONNREFUSED");
    };
    const runRes = await runCli([
      "run",
      "--profile",
      "v043",
      "--manifest",
      resolvedPath,
      "--case",
      "IOR-01,IOR-13",
      "--strict",
      "--out",
      runOutDir
    ]);
    assert.equal(runRes.exitCode, 3);
    assert.equal(runRes.payload.v043Verdict, "BLOCKED");
    assert.equal(runRes.payload.partialSelection, true);
    assert.equal(readFileSync(resolvedPath, "utf8"), resolvedBefore, "frozen resolved manifest must never be mutated");

    const indexLines = readFileSync(path.join(runOutDir, "evidence-index.jsonl"), "utf8").trim().split("\n");
    assert.ok(indexLines.length > 1);
    for (const line of indexLines) {
      const rec = JSON.parse(line);
      assert.equal(rec.runId, "ior-v043-test-run-001");
      assert.equal(rec.resolvedManifestSha256, prep.payload.resolvedManifestSha256);
      assert.match(rec.sha256, /^[0-9a-f]{64}$/);
    }
  });

  it("enforces strict exit code precedence: FAIL (1) > BLOCKED (3) > SUBSET/SKIPPED (4) > PASS (0)", () => {
    assert.deepEqual(
      computeV043Verdict({ cases: [{ status: "PASS", arms: [{ status: "PASS" }] }], partial: false, cleanupPassed: true }),
      { v043Verdict: "PASS", exitCode: 0 }
    );
    assert.deepEqual(
      computeV043Verdict({ cases: [{ status: "PASS", arms: [{ status: "PASS" }] }], partial: true, cleanupPassed: true }),
      { v043Verdict: "SUBSET_RUN", exitCode: 4 }
    );
    assert.deepEqual(
      computeV043Verdict({ cases: [{ status: "BLOCKED", arms: [{ status: "BLOCKED" }] }], partial: true, cleanupPassed: true }),
      { v043Verdict: "BLOCKED", exitCode: 3 }
    );
    assert.deepEqual(
      computeV043Verdict({
        cases: [{ status: "FAIL", arms: [{ status: "FAIL" }] }, { status: "BLOCKED", arms: [{ status: "BLOCKED" }] }],
        partial: true,
        cleanupPassed: true
      }),
      { v043Verdict: "FAIL", exitCode: 1 }
    );
    assert.deepEqual(
      computeV043Verdict({ cases: [{ status: "PASS", arms: [{ status: "PASS" }] }], partial: false, cleanupPassed: false }),
      { v043Verdict: "FAIL", exitCode: 1 }
    );
  });
});
