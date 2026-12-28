import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { judgeOriginalFallback, judgeRebuildConflicts } from "../atu-rebuild-evidence.mjs";
import { checkBudgetUpgrade, checkBudgetPhases, checkBudgetRegression } from "../iqc-budget-upgrade.mjs";
import { checkIdentityChange, checkResponseBuffer } from "../iqc-access-sequences.mjs";
import { verifyControlTarget } from "../iqc-access-controls.mjs";
import { runLiveCase } from "../iqc-live-cases.mjs";

const folder = new URL("../../../docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b4-dto4/", import.meta.url);
const read = async name => JSON.parse(await readFile(new URL(name + ".json", folder), "utf8"));
const base = { imageDigest:"sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988" };

test("DTO-4 holds across a poll and supports both manual and original-list recovery", async () => {
  const { race7, fallback } = await read("browser");
  assert.equal(judgeRebuildConflicts(race7), "complete");
  assert.equal(judgeOriginalFallback(fallback), "complete");
  for (const change of [{ token:true }, { sameFilter:false }, { schema:"1" }, { parallelMcp:false }, { distinct:50 }]) {
    const sample = structuredClone(fallback);
    Object.assign(sample.original[1], change);
    assert.notEqual(judgeOriginalFallback(sample), "complete");
  }
  assert.equal(judgeOriginalFallback({ ...fallback, beforeManual:3 }), "extra_automatic_refresh");
});

test("IQC-05 keeps the frozen legacy failure separate from the repaired image", async () => {
  const frozen = await read("frozen-pair");
  const old = { environment:{ projectName:frozen.project }, base,
    candidate:{ imageDigest:"sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42" } };
  assert.equal(frozen.arms.stable.retry, true);
  assert.equal(frozen.arms.legacy.retry, false);
  assert.equal(checkBudgetUpgrade(frozen, old), false);
  const { initial } = await read("environment");
  const manifest = { environment:{ projectName:"lucy-trace-base-b4-1228" }, base,
    candidate:{ imageDigest:initial.imageId, commitSha:initial.gitSha } };
  const ctx = { manifest, artifacts:{ phaseResults:fileURLToPath(new URL("budget.json", folder)) } };
  assert.equal((await runLiveCase("IQC-05", ctx)).status, "PASS");
  assert.equal((await runLiveCase("IQC-05", { ...ctx, manifest:old })).status, "FAIL");
  const { regression, upgradeB1, phases } = await read("budget");
  assert.equal(checkBudgetPhases(phases.slice(1), upgradeB1), false);
  assert.equal(checkBudgetRegression(regression, initial.gitSha, ["absent.test.ts"]), false);
  const automatic = phases.find(p => p.phase === "legacy-automatic-reopen");
  automatic.sample.attempts[2].calls = 60;
  assert.equal(checkBudgetPhases(phases, upgradeB1), false);
  upgradeB1.arms.legacy.persisted.calls = 0;
  assert.equal(checkBudgetUpgrade(upgradeB1, manifest), false);
});

test("IQC-10 binds live controls to the seed and verifies both restorations", async () => {
  const data = await read("access");
  assert.equal(data["joint-initial"].status, "FAIL");
  const { evidence, status } = data.joint;
  assert.equal(status, "PASS");
  assert.equal(evidence.atuRunId, data["seed-receipt"].runId);
  assert.equal(evidence.objectBindingsSha256, data["seed-receipt"].objectBindingsSha256);
  const observed = name => evidence.checks.find(c => c.name === name).observed;
  assert.ok(checkIdentityChange(observed("identity_change_preserves_original_and_restores")));
  assert.ok(checkResponseBuffer(observed("response_buffer_limit_and_recovery")));
});

test("IQC-10 refuses a different service, shared mount, image drift or public endpoint", () => {
  const project = "lucy-trace-test";
  const ctx = { manifest:{ environment:{ projectName:project }, candidate:{ imageDigest:"image" } },
    webuiUrl:"http://127.0.0.1:56118", mcpUrl:"http://127.0.0.1:58118/mcp" };
  const port = HostPort => [{ HostIp:"127.0.0.1", HostPort }];
  const d = { Image:"image", Mounts:[{ Destination:"/data/lucy", Type:"volume", Name:project + "_lucy-demo-data" }],
    NetworkSettings:{ Ports:{ "5174/tcp":port("56118"), "7879/tcp":port("58118") } },
    Config:{ Labels:{ "com.docker.compose.project":project, "com.docker.compose.service":"lucy" }, Env:[] } };
  verifyControlTarget(d, ctx, false);
  assert.throws(() => verifyControlTarget(d, ctx, true));
  for (const mutate of [x => x.Image = "foreign", x => x.Mounts[0].Name = "shared",
    x => x.Config.Labels["com.docker.compose.service"] = "db",
    x => x.NetworkSettings.Ports["5174/tcp"][0].HostIp = "0.0.0.0"]) {
    const sample = structuredClone(d);
    mutate(sample);
    assert.throws(() => verifyControlTarget(sample, ctx, false));
  }
});

test("IOR retains the missing projections even after a successful retry and fault cleanup", async () => {
  for (const family of ["ior", "x"]) {
    const receipt = await read(family);
    const hash = createHash("sha256").update(await readFile(new URL(family + "-input.json", folder))).digest("hex");
    assert.deepEqual([receipt.before, receipt.on, receipt.restored].map(s => s.route), [404, 200, 404]);
    for (const stage of [receipt.before, receipt.on, receipt.restored]) {
      assert.equal(stage.manifestSha256, hash);
      assert.ok(stage.legal);
    }
    assert.ok(receipt.on.cases.every(c => c.cleared && c.control.ledger === "response_delivered"
      && c.control.projection === "delivered" && c.control.rows > 0));
    if (family === "ior") {
      assert.equal(receipt.on.cases.find(c => c.id === "ior08").status, "FAIL");
      assert.equal(receipt.interruptedNoRows.length, 2);
    } else {
      assert.equal(receipt["first-on"].cases[0].status, "FAIL");
      assert.equal(receipt.on.cases[0].status, "PASS");
      const admitted = receipt.on.disconnects.filter(c => c.trigger === "admitted");
      assert.equal(admitted.length, 2);
      assert.ok(admitted.every(c => c.matchedRequest && c.matchedAdmission && !c.received
        && c.reason === "client_closed" && c.terminal === "response_failed" && c.projection === "failed"));
    }
  }
});
