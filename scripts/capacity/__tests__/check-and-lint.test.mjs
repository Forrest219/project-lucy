import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CAPACITY_LADDER_RUNGS } from "../../../webui/shared/context-capacity.ts";
import { checkFiles } from "../check.mjs";
import { OFFICIAL_COPY_GROUPS, runBuiltinCapacityLint } from "../check-builtin.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tmpDirs = [];

function makeSyntheticRepo({ recommendTokens = 4000, includeConfig = true } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lucy-cap-lint-"));
  tmpDirs.push(dir);

  for (const group of OFFICIAL_COPY_GROUPS) {
    for (const rel of group.paths) {
      const dst = path.join(dir, rel);
      mkdirSync(path.dirname(dst), { recursive: true });
      cpSync(path.join(REPO_ROOT, rel), dst);
    }
  }
  const stockDst = path.join(dir, "webui/server/ops-evidence/stock-digests.ts");
  mkdirSync(path.dirname(stockDst), { recursive: true });
  cpSync(path.join(REPO_ROOT, "webui/server/ops-evidence/stock-digests.ts"), stockDst);

  if (includeConfig) {
    const combos = ["claude-deepseek", "codex-gpt", "kimi-k32"];
    const assets = ["skill", "wiki", "semantic_yaml"];
    const cells = [];
    for (const c of combos) {
      for (const a of assets) {
        let firstFail = -1;
        for (let i = 0; i < CAPACITY_LADDER_RUNGS.length; i += 1) {
          const r = CAPACITY_LADDER_RUNGS[i];
          if (firstFail !== -1 && i > firstFail + 2) break;
          const pass = r <= recommendTokens;
          if (firstFail === -1 && !pass) firstFail = i;
          cells.push({
            comboId: c,
            assetType: a,
            sizeTokens: r,
            buckets: {
              front: { valid: 5, attempts: 5, failures: pass ? 0 : 2 },
              mid: { valid: 5, attempts: 5, failures: 0 },
              tail: { valid: 5, attempts: 5, failures: 0 }
            }
          });
        }
        // Global bisect fails => recommendTokens stays at G
        cells.push({
          comboId: c,
          assetType: a,
          sizeTokens: 5500,
          buckets: {
            front: { valid: 5, attempts: 5, failures: 2 },
            mid: { valid: 5, attempts: 5, failures: 0 },
            tail: { valid: 5, attempts: 5, failures: 0 }
          }
        });
      }
    }
    const report = {
      reportId: "2027-01-01-req0374-capacity-probe",
      matrixId: "req0374-local-3combo-v1",
      measuredAt: "2027-01-01T00:00:00.000Z",
      estimatorDivisor: 3,
      frozenCombos: combos,
      assetTypes: assets,
      windowsByCombo: { "claude-deepseek": 128000, "codex-gpt": 200000, "kimi-k32": 1048576 },
      cells
    };
    const reviewsDir = path.join(dir, "docs/reviews");
    mkdirSync(reviewsDir, { recursive: true });
    writeFileSync(path.join(reviewsDir, `${report.reportId}.json`), JSON.stringify(report, null, 2));

    const decidedBy = [];
    for (const c of combos) for (const a of assets) decidedBy.push(`${c}:${a}`);
    decidedBy.sort();
    const cfg = {
      configVersion: "v1-test",
      reportId: report.reportId,
      matrixId: report.matrixId,
      measuredAt: report.measuredAt,
      estimatorDivisor: 3,
      recommendTokens,
      decidedBy,
      binding: "recall",
      staleAfterDays: 90
    };
    const cfgDir = path.join(dir, "webui/config");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(path.join(cfgDir, "context-capacity.json"), JSON.stringify(cfg, null, 2));

    // Align asset-authoring cited threshold in synthetic repo
    for (const rel of OFFICIAL_COPY_GROUPS.find((g) => g.id === "skills/asset-authoring").paths) {
      const p = path.join(dir, rel);
      const t = readFileSync(p, "utf8").replace(
        /<!-- capacity-threshold:[^>]+ -->/,
        `<!-- capacity-threshold:${recommendTokens} -->`
      );
      writeFileSync(p, t, "utf8");
    }
  }
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("REQ-0374 SC-10 & SC-04: lint:capacity 7 mutation negatives & capacity:check CLI", () => {
  it("passes cleanly on actual repository (unconfigured warns only) and on configured synthetic repo", () => {
    const live = runBuiltinCapacityLint({ repoRoot: REPO_ROOT });
    assert.equal(live.ok, true, live.errors.join("\n"));

    const syn = makeSyntheticRepo({ recommendTokens: 4000 });
    const res = runBuiltinCapacityLint({ repoRoot: syn });
    assert.equal(res.ok, true, res.errors.join("\n"));
  });

  it("fails on all 7 SC-10 mutation negatives + config tampering", () => {
    // 1. Deleted reference file
    {
      const d = makeSyntheticRepo();
      rmSync(path.join(d, "skills/lucy-ops/ops-questioning-diagnostics.md"));
      const r = runBuiltinCapacityLint({ repoRoot: d });
      assert.equal(r.ok, false);
      assert.ok(r.errors.some((e) => e.includes("Missing official copy")));
    }
    // 2. Missing reference key in entry
    {
      const d = makeSyntheticRepo();
      for (const rel of OFFICIAL_COPY_GROUPS[0].paths) {
        const p = path.join(d, rel);
        writeFileSync(p, readFileSync(p, "utf8").replaceAll("ops-questioning-diagnostics", "removed-ref"));
      }
      const r = runBuiltinCapacityLint({ repoRoot: d });
      assert.equal(r.ok, false);
      assert.ok(r.errors.some((e) => e.includes("missing explicit reference key")));
    }
    // 3. Same-type copy drift
    {
      const d = makeSyntheticRepo();
      writeFileSync(path.join(d, "config/skills/lucy-ops/ops-questioning.md"), "drifted", "utf8");
      const r = runBuiltinCapacityLint({ repoRoot: d });
      assert.equal(r.ok, false);
      assert.ok(r.errors.some((e) => e.includes("Official copy drift")));
    }
    // 4. asset-authoring rule lines > 8
    {
      const d = makeSyntheticRepo();
      const extraRules = Array.from({ length: 9 }, (_, i) => `${i + 1}. Rule ${i + 1}`).join("\n");
      for (const rel of OFFICIAL_COPY_GROUPS.find((g) => g.id === "skills/asset-authoring").paths) {
        const p = path.join(d, rel);
        writeFileSync(
          p,
          readFileSync(p, "utf8").replace(
            /<!-- capacity-rules:start -->[\s\S]*?<!-- capacity-rules:end -->/,
            `<!-- capacity-rules:start -->\n${extraRules}\n<!-- capacity-rules:end -->`
          )
        );
      }
      const r = runBuiltinCapacityLint({ repoRoot: d });
      assert.equal(r.ok, false);
      assert.ok(r.errors.some((e) => e.includes("rule lines must be 1..8")));
    }
    // 5. Oversized builtin asset (> recommendTokens)
    {
      const d = makeSyntheticRepo({ recommendTokens: 4000 });
      const big = "\n" + "超长内容填充段落。".repeat(600);
      for (const rel of OFFICIAL_COPY_GROUPS[0].paths) {
        const p = path.join(d, rel);
        writeFileSync(p, readFileSync(p, "utf8") + big, "utf8");
      }
      const r = runBuiltinCapacityLint({ repoRoot: d });
      assert.equal(r.ok, false);
      assert.ok(r.errors.some((e) => e.includes("Builtin asset exceeds recommendTokens")));
    }
    // 6. Mismatched cited threshold number in asset-authoring
    {
      const d = makeSyntheticRepo({ recommendTokens: 4000 });
      for (const rel of OFFICIAL_COPY_GROUPS.find((g) => g.id === "skills/asset-authoring").paths) {
        const p = path.join(d, rel);
        writeFileSync(p, readFileSync(p, "utf8").replace("capacity-threshold:4000", "capacity-threshold:9999"));
      }
      const r = runBuiltinCapacityLint({ repoRoot: d });
      assert.equal(r.ok, false);
      assert.ok(r.errors.some((e) => e.includes("cited threshold")));
    }
    // 7. Unregistered pre-split stock digest
    {
      const d = makeSyntheticRepo();
      const sp = path.join(d, "webui/server/ops-evidence/stock-digests.ts");
      writeFileSync(
        sp,
        readFileSync(sp, "utf8").replace("09e10afd0259f2b0ec4548d910e679d44dc94c629b4c77621dba38e1670ccad3", "0000")
      );
      const r = runBuiltinCapacityLint({ repoRoot: d });
      assert.equal(r.ok, false);
      assert.ok(r.errors.some((e) => e.includes("Pre-split official digest missing")));
    }
    // SC-04: Tampered config recommendTokens vs report re-derivation
    {
      const d = makeSyntheticRepo({ recommendTokens: 4000 });
      const cp = path.join(d, "webui/config/context-capacity.json");
      const cfg = JSON.parse(readFileSync(cp, "utf8"));
      cfg.recommendTokens = 8000;
      writeFileSync(cp, JSON.stringify(cfg, null, 2));
      const r = runBuiltinCapacityLint({ repoRoot: d });
      assert.equal(r.ok, false);
      assert.ok(r.errors.some((e) => e.includes("Config mismatch on recommendTokens")));
    }
  });

  it("capacity:check returns exitCode 0 for ok/advise/unmeasured and exitCode 2 for unreadable/missing files", () => {
    const d = makeSyntheticRepo({ recommendTokens: 4000 });
    const cfgPath = path.join(d, "webui/config/context-capacity.json");
    const okFile = path.join(d, "skills/lucy-ops/asset-authoring.md");
    const bigFile = path.join(d, "big.md");
    writeFileSync(bigFile, "a".repeat(15000), "utf8");

    const rOk = checkFiles({ filePaths: [okFile, bigFile], configPath: cfgPath, reportDir: path.join(d, "docs/reviews") });
    assert.equal(rOk.exitCode, 0);
    assert.equal(rOk.results[0].capacity.state, "ok");
    assert.equal(rOk.results[1].capacity.state, "advise");

    const rBad = checkFiles({ filePaths: [path.join(d, "does-not-exist.md")], configPath: cfgPath });
    assert.equal(rBad.exitCode, 2);

    const rEmpty = checkFiles({ filePaths: [], configPath: cfgPath });
    assert.equal(rEmpty.exitCode, 2);
  });
});
