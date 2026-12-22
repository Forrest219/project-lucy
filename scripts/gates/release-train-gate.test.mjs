import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  diffChangedFiles,
  evaluatePolicy,
  isDocsOnlyPath,
  loadTrainConfig,
  parseRawDiff,
} from "./release-train-gate.mjs";

const BASE_CONFIG = {
  openTrain: "v0.44.0",
  freezeMode: false,
  allowFlaggedFutureTrains: true,
  allowDocsOnly: true,
};

describe("release-train-gate policy evaluation", () => {
  it("blocks any PR carrying hold or do-not-merge regardless of train or docs-only", () => {
    for (const brake of ["hold", "do-not-merge"]) {
      const res = evaluatePolicy({
        config: BASE_CONFIG,
        labels: [brake, "train:v0.44.0"],
        changedFiles: ["docs/README.md"],
      });
      assert.equal(res.ok, false);
      assert.match(res.reason, /hold/);
    }
  });

  it("exempts pure docs PRs but rejects docs/SYSTEM_HANDBOOK.md and non-regular files", () => {
    assert.equal(isDocsOnlyPath("docs/governance/DEVELOPMENT.md"), true);
    assert.equal(isDocsOnlyPath("AGENTS.md"), true);
    assert.equal(isDocsOnlyPath("docs/SYSTEM_HANDBOOK.md"), false);
    assert.equal(isDocsOnlyPath("docs/releases/v0.44.0.json"), false);

    const docsPass = evaluatePolicy({
      config: BASE_CONFIG,
      labels: [],
      changedFiles: ["docs/governance/DEVELOPMENT.md", "AGENTS.md"],
    });
    assert.equal(docsPass.ok, true);

    const handbookBlocked = evaluatePolicy({
      config: BASE_CONFIG,
      labels: [],
      changedFiles: ["docs/SYSTEM_HANDBOOK.md"],
    });
    assert.equal(handbookBlocked.ok, false);
    assert.match(handbookBlocked.reason, /Missing target train label/);

    const nonRegularBlocked = evaluatePolicy({
      config: BASE_CONFIG,
      labels: [],
      changedFiles: ["docs/link.md"],
      hasNonRegular: true,
    });
    assert.equal(nonRegularBlocked.ok, false);
  });

  it("enforces exactly one train:vX.Y.Z label for non-docs PRs", () => {
    const missing = evaluatePolicy({
      config: BASE_CONFIG,
      labels: ["enhancement"],
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(missing.ok, false);
    assert.match(missing.reason, /Missing target train label/);

    const multi = evaluatePolicy({
      config: BASE_CONFIG,
      labels: ["train:v0.44.0", "train:v0.45.0"],
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(multi.ok, false);
    assert.match(multi.reason, /Multiple train labels/);
  });

  it("blocks past trains (prVer < openVer)", () => {
    const res = evaluatePolicy({
      config: BASE_CONFIG,
      labels: ["train:v0.43.0"],
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(res.ok, false);
    assert.match(res.reason, /older than current openTrain/);
  });

  it("handles current openTrain in normal and freezeMode", () => {
    const normal = evaluatePolicy({
      config: BASE_CONFIG,
      labels: ["train:v0.44.0"],
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(normal.ok, true);

    const frozen = { ...BASE_CONFIG, freezeMode: true };
    const blocked = evaluatePolicy({
      config: frozen,
      labels: ["train:v0.44.0"],
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(blocked.ok, false);
    assert.match(blocked.reason, /freezeMode/);

    const blockerAllowed = evaluatePolicy({
      config: frozen,
      labels: ["train:v0.44.0", "release-blocker"],
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(blockerAllowed.ok, true);
  });

  it("handles future trains, strict default-off Flag declaration, and freezeMode block", () => {
    const unflagged = evaluatePolicy({
      config: BASE_CONFIG,
      labels: ["train:v0.45.0"],
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(unflagged.ok, false);

    // Rejects loose Flag values like `Flag: true` or placeholder `Flag: <key>=false`
    for (const badBody of ["", "Flag: true", "Flag: TBD", "Flag: <key>=false", "Flag: foo=1"]) {
      const badFlag = evaluatePolicy({
        config: BASE_CONFIG,
        labels: ["train:v0.45.0", "flag-gated"],
        prBody: badBody,
        changedFiles: ["webui/src/App.tsx"],
      });
      assert.equal(badFlag.ok, false, `Expected failure for body: ${JSON.stringify(badBody)}`);
    }

    for (const goodBody of [
      "Summary\nFlag: req0304_onboarding=false\n",
      "Flag: lucy.new-ui = off",
      "  flag: feature_x=0",
    ]) {
      const ok = evaluatePolicy({
        config: BASE_CONFIG,
        labels: ["train:v0.45.0", "flag-gated"],
        prBody: goodBody,
        changedFiles: ["webui/src/App.tsx"],
      });
      assert.equal(ok.ok, true, `Expected pass for body: ${JSON.stringify(goodBody)}`);
    }

    // Freeze mode must block future-train PRs even when flag-gated
    const frozenFuture = evaluatePolicy({
      config: { ...BASE_CONFIG, freezeMode: true },
      labels: ["train:v0.45.0", "flag-gated"],
      prBody: "Flag: req0304_onboarding=false",
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(frozenFuture.ok, false);
    assert.match(frozenFuture.reason, /freezeMode/);
  });

  it("blocks product PRs that mix in control-plane files, while allowing dedicated control-plane PRs", () => {
    const mixed = evaluatePolicy({
      config: BASE_CONFIG,
      labels: ["train:v0.44.0"],
      changedFiles: [".github/release-train.json", "webui/src/App.tsx"],
    });
    assert.equal(mixed.ok, false);
    assert.match(mixed.reason, /control-plane files cannot be mixed/i);

    const dedicated = evaluatePolicy({
      config: BASE_CONFIG,
      labels: ["train:v0.44.0"],
      changedFiles: [
        ".github/CODEOWNERS",
        ".github/release-train.json",
        ".github/workflows/release-train-gate.yml",
        "scripts/gates/release-train-gate.mjs",
        "scripts/gates/release-train-gate.test.mjs",
        "scripts/gates/root-test-registry.json",
        "docs/governance/DEVELOPMENT.md",
      ],
    });
    assert.equal(dedicated.ok, true);
  });

  it("emits a warning when release scope doc is missing without hard-blocking", () => {
    const res = evaluatePolicy({
      config: BASE_CONFIG,
      labels: ["train:v0.44.0"],
      changedFiles: ["webui/src/App.tsx"],
      scopeDocExists: () => false,
    });
    assert.equal(res.ok, true);
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /v0\.44\.0-scope\.md/);
  });
});

describe("release-train-gate git diff & config loading", () => {
  it("flags symlinks in raw diff as non-regular so they cannot bypass docs-only", () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "lucy-train-gate-"));
    try {
      const git = (...args) => execFileSync("git", args, { cwd: tmp, encoding: "utf8" });
      git("init", "-b", "main");
      git("config", "user.email", "test@example.com");
      git("config", "user.name", "Test");
      mkdirSync(path.join(tmp, ".github"), { recursive: true });
      mkdirSync(path.join(tmp, "docs"), { recursive: true });
      writeFileSync(path.join(tmp, ".github/release-train.json"), JSON.stringify(BASE_CONFIG));
      writeFileSync(path.join(tmp, "docs/a.md"), "hello\n");
      git("add", ".");
      git("commit", "-m", "base");
      const baseSha = git("rev-parse", "HEAD").trim();

      git("checkout", "-b", "feat/symlink");
      symlinkSync("../.github/release-train.json", path.join(tmp, "docs/sneaky.md"));
      git("add", "docs/sneaky.md");
      git("commit", "-m", "add symlink");
      const headSha = git("rev-parse", "HEAD").trim();

      const diff = diffChangedFiles(baseSha, headSha, tmp);
      assert.deepEqual(diff.paths, ["docs/sneaky.md"]);
      assert.equal(diff.hasNonRegular, true);

      const loaded = loadTrainConfig({ baseRef: baseSha, baseLabel: "base", cwd: tmp });
      assert.equal(loaded.config.openTrain, "v0.44.0");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("handles parseRawDiff empty input cleanly", () => {
    assert.deepEqual(parseRawDiff(""), { paths: [], hasNonRegular: false });
  });

  it("matches the live .github/release-train.json schema", () => {
    const raw = readFileSync(path.resolve(".github/release-train.json"), "utf8");
    const cfg = JSON.parse(raw);
    const res = evaluatePolicy({
      config: cfg,
      labels: [`train:${cfg.openTrain}`],
      changedFiles: ["webui/src/App.tsx"],
    });
    assert.equal(res.ok, true);
  });

  it("workflow executes the authoritative gate script from origin/main when present", () => {
    const wf = readFileSync(path.resolve(".github/workflows/release-train-gate.yml"), "utf8");
    assert.match(wf, /git cat-file -e refs\/remotes\/origin\/main:scripts\/gates\/release-train-gate\.mjs/);
    assert.match(wf, /git show refs\/remotes\/origin\/main:scripts\/gates\/release-train-gate\.mjs/);
  });
});
