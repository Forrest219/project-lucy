import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { classify, decide, diffPaths, selectedJobs, verify } from "./ci-scope.mjs";

// Kimi Code counterexamples, adapted to the repository's actual server allowlist.
for (const [tier, files] of [
  ["docs", ["docs/governance/DEVELOPMENT.md", "docs/qa/uat/suite-faces.json"]],
  ["ui", ["webui/src/__tests__/page-header.test.tsx"]],
  ["ui", ["webui/src/app.css", "webui/src/lib/util.ts"]],
  ["runtime", ["docs/SYSTEM_HANDBOOK.md"]],
  ["runtime", ["webui/server/branding.ts"]],
  ["ui", ["docs/old-spec.md", "webui/src/new-spec.ts"]],
  ["runtime", ["webui/src/app.tsx", "webui/server/help.ts"]],
  ["full", ["docs/a.md", ".github/workflows/lucy-ci.yml"]],
  ["full", ["webui/server/proxy/mcp-proxy.ts", "docs/moved.md"]],
]) {
  test(tier + " covers " + files.join(", "), () => {
    for (const paths of [files, [...files].reverse()]) assert.deepEqual(classify(paths), { tier });
  });
}

test("unknown, sensitive and invalid paths cannot downgrade coverage", () => {
  for (const file of [
    "docs/releases/script.mjs", "inbox/README.md", "webui/server/auth/session.ts",
    "webui/server/middleware/permission-check.ts", "webui/server/migrations/0042.ts",
    "webui/src/pages/Login.tsx", "webui/src/lib/permissions.ts", "webui/server/unknown.ts",
    "package.json", "webui/package-lock.json", "deploy/compose/docker-compose.demo.yml",
    "webui/vitest.config.ts", ".cursor/rules/new.mdc", "webui/src/lib/apiClient.ts", ".github/workflows/x.yml", "scripts/gates/ci-scope.mjs",
    "", null, 42, "/etc/passwd", "docs/../webui/src/x.ts", "docs\\evil.md", "docs//x.md",
    "docs/%2e%2e/foo.md", "DOCS/A.MD", "docs/x\n.md",
  ]) assert.equal(classify(["docs/a.md", file]).tier, "full", String(file));
  for (const input of [null, "docs/a.md", []]) assert.equal(classify(input).tier, "full");
});

test("PR and push classify the correct base, manual, scheduled and forced runs are full", () => {
  const base = "a".repeat(40);
  const payload = { before: base, pull_request: { base: { sha: base } } };
  const diff = sha => { assert.equal(sha, base); return ["docs/a.md"]; };
  for (const event of ["pull_request", "push"]) assert.equal(decide(event, payload, diff).tier, "docs");
  for (const event of ["workflow_dispatch", "schedule", "unknown"]) assert.equal(decide(event, payload, diff).tier, "full");
  assert.equal(decide("push", { before: "0".repeat(40) }, diff).tier, "full");
  assert.equal(decide("pull_request", {}, diff).tier, "full");
  assert.throws(() => decide("push", payload, () => { throw new Error("diff failed"); }), /diff failed/);
  payload.pull_request.labels = [{ name: "ci-full" }];
  assert.equal(decide("pull_request", payload, diff).tier, "full");
});

test("real Git raw diff counts deleted paths and rejects symlink changes", t => {
  const cwd = mkdtempSync(path.join(tmpdir(), "lucy-ci-scope-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "core.hooksPath", "/dev/null");
  git("config", "user.name", "ci-test");
  git("config", "user.email", "ci-test@example.invalid");
  const commit = () => {
    git("add", "-A");
    git("commit", "--no-gpg-sign", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  mkdirSync(path.join(cwd, "docs"));
  writeFileSync(path.join(cwd, "app.js"), "code");
  const a = commit();
  git("mv", "app.js", "docs/renamed.md");
  const b = commit();
  assert.deepEqual(diffPaths(a, cwd), ["app.js", "docs/renamed.md"]);
  writeFileSync(path.join(cwd, "docs/test file.md"), "text");
  const c = commit();
  assert.equal(classify(diffPaths(b, cwd)).tier, "docs");
  symlinkSync("renamed.md", path.join(cwd, "docs/link.md"));
  commit();
  git("sparse-checkout", "set", "--no-cone", "/scripts/gates/ci-scope.mjs");
  assert.deepEqual(diffPaths(a, cwd), []); // includes a symlink outside the sparse checkout
  assert.equal(classify(diffPaths(c, cwd)).tier, "full");
  git("checkout", "--detach", "-q", b);
  assert.deepEqual(diffPaths(a, cwd), ["app.js", "docs/renamed.md"]);
  assert.equal(classify(diffPaths(a, cwd)).tier, "full");
});

test("scope receipts must match the plan including all partitions and all exclusions", () => {
  for (const tier of ["docs", "ui", "runtime", "full"]) {
    const selected = selectedJobs(tier);
    const needs = Object.fromEntries(selectedJobs("full").map(job => [job, { outputs: { outcome: selected.includes(job) ? "success" : "skipped" } }]));
    const indices = ["runtime", "full"].includes(tier) ? [1, 2, 3, 4] : [1, 2, 3];
    needs["ci-scope"] = { outputs: { tier, selected: JSON.stringify(selected), shards: JSON.stringify(indices) } };
    needs["mcp-inquiry-performance-pr"].outputs = { required: "false", outcome: "skipped" };
    needs.vitest.outputs = Object.fromEntries(indices.map(i => ["shard" + i, tier]));
    const mismatch = structuredClone(needs);
    mismatch["ci-scope"].outputs.shards = "[1,2]";
    assert.throws(() => verify(mismatch), /shard/i);
    const wrong = structuredClone(needs);
    wrong.vitest.outputs.shard4 = tier === "full" ? "runtime" : "full";
    assert.throws(() => verify(wrong), /partition/i);
    assert.doesNotThrow(() => verify(needs));
    for (const [key, field] of [["ci-scope", "tier"], ["ci-scope", "selected"], ["ci-scope", "shards"],
      ...indices.map(i => ["vitest", "shard" + i]), ["docker-smoke", "outcome"], ["k8s-static", "outcome"],
      ["mcp-inquiry-performance-pr", "required"]]) {
      const broken = structuredClone(needs);
      delete broken[key].outputs[field];
      assert.throws(() => verify(broken));
    }
    needs["mcp-inquiry-performance-pr"].outputs.required = "true";
    assert.throws(() => verify(needs), /MIP/);
    needs["mcp-inquiry-performance-pr"].outputs.outcome = "success";
    assert.doesNotThrow(() => verify(needs));
    needs["k8s-upgrade-gate"].outputs.outcome = tier === "full" ? "skipped" : "success";
    assert.throws(() => verify(needs), /k8s-upgrade-gate/);
  }
});

test("narrow governance exceptions keep release inputs and mixed paths protected", () => {
  for (const file of ["CHANGELOG.md", "docs/governance/alignment-legacy.json"]) {
    assert.equal(classify([file]).tier, "docs");
    assert.equal(classify([file, "webui/src/app.tsx"]).tier, "ui");
    for (const path of ["VERSION", "docs/releases/v0.45.1.json", "docs/governance/other.json", ".cursor/rules/x.mdc", "Dockerfile"])
      assert.equal(classify([file, path]).tier, "full");
  }
});

test("preflight uses the outgoing tree, flags approval and never pretends a stale branch is integrated", async t => {
  const { preview } = await import("./ci-preflight.mjs");
  const repo = mkdtempSync(path.join(tmpdir(), "lucy-preflight-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=ci",
    "-c", "user.email=ci@example.invalid", ...args], { cwd: repo, encoding: "utf8" }).trim();
  const commit = (file, data) => {
    writeFileSync(path.join(repo, file), data);
    git("add", file);
    git("commit", "--no-gpg-sign", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  const base = commit("VERSION", "0.46.0\n");
  const head = commit("CHANGELOG.md", "notes");
  const later = commit("Dockerfile", "FROM scratch");
  symlinkSync("CHANGELOG.md", path.join(repo, "README.md"));
  git("add", "README.md");
  git("commit", "--no-gpg-sign", "-qm", "symlink");
  const unusual = preview({ repo, base: later, headRef: "docs/links" });
  assert.equal(unusual.tier, "full");
  assert.deepEqual(unusual.causes, ["README.md"]);
  const plan = preview({ repo, base, head, headRef: "docs/v0.50" });
  assert.equal(plan.current, true);
  assert.deepEqual(plan.causes, ["CHANGELOG.md"]);
  assert.equal(plan.tier, "docs");
  assert.equal(plan.targets[0].version.text, "v0.50.0");
  assert.ok(plan.transition);
  const stale = preview({ repo, base: later, head, headRef: "docs/example" });
  assert.equal(stale.current, false);
  assert.equal(stale.transition, null);
});
