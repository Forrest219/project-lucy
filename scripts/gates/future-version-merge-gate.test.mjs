import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CONFIRM_MARKER,
  confirmMarkerFor,
  evaluateFutureVersionGate,
  extractDeclaredTargets,
  isFutureVersion,
  parseProductVersion,
  versionTokensIn
} from "./future-version-merge-gate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(ROOT, "scripts/gates/future-version-merge-gate.mjs");

const v = (text) => {
  const parsed = parseProductVersion(text);
  assert.ok(parsed, `invalid version fixture ${text}`);
  return parsed;
};

test("parseProductVersion accepts X.Y, X.Y.Z and a v prefix, and rejects garbage", () => {
  assert.deepEqual(parseProductVersion("0.45.0"), { major: 0, minor: 45, patch: 0, text: "v0.45.0" });
  assert.deepEqual(parseProductVersion("v0.46.0\n"), { major: 0, minor: 46, patch: 0, text: "v0.46.0" });
  assert.deepEqual(parseProductVersion("0.46"), { major: 0, minor: 46, patch: 0, text: "v0.46.0" });
  assert.equal(parseProductVersion("0.46-AI-W1"), null);
  assert.equal(parseProductVersion("待确认"), null);
});

test("isFutureVersion compares major.minor trains, not patches", () => {
  assert.equal(isFutureVersion(v("v0.46.0"), v("v0.45.0")), true);
  assert.equal(isFutureVersion(v("v0.45.1"), v("v0.45.0")), false);
  assert.equal(isFutureVersion(v("v0.45.0"), v("v0.45.0")), false);
  assert.equal(isFutureVersion(v("v0.44.9"), v("v0.45.0")), false);
  assert.equal(isFutureVersion(v("v1.0.0"), v("v0.45.0")), true);
  assert.equal(isFutureVersion(v("v0.50.0"), v("v0.45.0")), true);
  assert.equal(isFutureVersion(null, v("v0.45.0")), false);
  assert.equal(isFutureVersion(v("v0.46.0"), null), false);
});

test("versionTokensIn reads markdown links and skips date-like text", () => {
  assert.equal(versionTokensIn("[v0.45.0](../../releases/v0.45.0-scope.md) AI-W2")[0].text, "v0.45.0");
  assert.equal(versionTokensIn("2026-12-27 / `v0.46.0` AI-W2")[0].text, "v0.46.0");
  assert.equal(versionTokensIn("V0.46.0").length, 1);
  assert.deepEqual(versionTokensIn("2026-12-27"), []);
});

test("branch versions require a v prefix and accept uppercase V", () => {
  const input = {
    baseVersion: v("v0.45.0"),
    targets: [],
    headSha: "head-sha",
    approvers: "Forrest219"
  };
  const uppercase = evaluateFutureVersionGate({
    ...input,
    targets: [{ version: versionTokensIn("V0.46.0")[0], file: "docs/specs/demo.md", line: 1, identity: "id" }]
  });
  assert.equal(uppercase.blocked, true);
});

test("extractDeclaredTargets reads Spec metadata rows and target-version tables", () => {
  const spec = [
    "| 元数据 | 内容 |",
    "|---|---|",
    "| 目标版本 | `v0.46.0`（原 `0.45-AI-W1`；自 `v0.45.0` 推迟） |",
    "| 状态 | S4.2 |"
  ].join("\n");
  const specTargets = extractDeclaredTargets(spec, "docs/specs/demo-spec.md");
  assert.equal(specTargets.length, 1);
  assert.equal(specTargets[0].version.text, "v0.46.0");
  assert.match(specTargets[0].identity, /meta\|目标版本$/);
  assert.equal(specTargets[0].line, 3);

  const dated = [
    "| 元数据 | 内容 |",
    "|---|---|",
    "| 日期 / 目标版本 | 2026-12-27 / [v0.45.0](../releases/v0.45.0-scope.md) AI-W2 |"
  ].join("\n");
  assert.equal(extractDeclaredTargets(dated, "docs/specs/dated.md")[0].version.text, "v0.45.0");

  const priority = [
    "| 字段 | 内容 |",
    "| --- | --- |",
    "| 优先级 | P1（目标版本 `v0.46.0`） |",
    "| 状态 | 目标版本为 v0.41.0，已收口 |"
  ].join("\n");
  const priorityTargets = extractDeclaredTargets(priority, "docs/specs/priority.md");
  assert.deepEqual(priorityTargets.map(target => target.version.text), ["v0.46.0", "v0.41.0"]);

  const backlog = [
    "| 稳定 ID | 优先级 | 目标版本 | 关联文档 |",
    "|---|---|---|---|",
    "| REQ-0318 | P1 | v0.46.0 | body |",
    "| REQ-0099 | P1 | — | body |"
  ].join("\n");
  const backlogTargets = extractDeclaredTargets(backlog, "docs/backlog/README.md");
  assert.equal(backlogTargets.length, 1);
  assert.equal(backlogTargets[0].identity, "docs/backlog/README.md|table|REQ-0318");
  assert.equal(backlogTargets[0].version.text, "v0.46.0");

  const roadmap = [
    "| 路线图模块 | 目标版本 / 波次 | 稳定 ID |",
    "| :--- | :--- | :--- |",
    "| P1-0 | `v0.46.0` · W1 | REQ-0199 |"
  ].join("\n");
  assert.equal(extractDeclaredTargets(roadmap, "docs/roadmap/demo.md")[0].version.text, "v0.46.0");

  assert.deepEqual(extractDeclaredTargets("目标版本为 v0.46.0 的说明文字。", "docs/notes.md"), []);
});

test("evaluateFutureVersionGate does not block without future targets", () => {
  const result = evaluateFutureVersionGate({
    baseVersion: v("v0.45.0"),
    targets: [{ version: v("v0.45.0"), file: "docs/specs/demo.md", line: 1, identity: "id" }],
    headSha: "head",
    approvers: "owner"
  });
  assert.equal(result.blocked, false);
  assert.equal(result.ok, true);
});

test("evaluateFutureVersionGate blocks future targets until an allowlisted comment after head", () => {
  const input = {
    baseVersion: v("v0.45.0"),
    targets: [{ version: v("v0.46.0"), file: "docs/specs/demo.md", line: 3, identity: "id" }],
    headSha: "head-sha",
    approvers: "Forrest219"
  };
  const blocked = evaluateFutureVersionGate(input);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.confirmation, null);

  const confirmed = evaluateFutureVersionGate({
    ...input,
    comments: [{
      user: { login: "Forrest219" },
      body: `LGTM\n${confirmMarkerFor("head-sha")}\n`,
      created_at: "2026-12-28T00:01:00Z"
    }]
  });
  assert.equal(confirmed.blocked, false);
  assert.equal(confirmed.confirmation.method, "comment");
  assert.equal(confirmed.confirmation.by, "Forrest219");

  const wrongSha = evaluateFutureVersionGate({
    ...input,
    comments: [{
      user: { login: "Forrest219" },
      body: confirmMarkerFor("older-sha"),
      created_at: "2026-12-28T00:01:00Z"
    }]
  });
  assert.equal(wrongSha.blocked, true);

  const bareMarker = evaluateFutureVersionGate({
    ...input,
    comments: [{ user: { login: "Forrest219" }, body: CONFIRM_MARKER, created_at: "2026-12-28T00:01:00Z" }]
  });
  assert.equal(bareMarker.blocked, true);

  const wrongAuthor = evaluateFutureVersionGate({
    ...input,
    comments: [{ user: { login: "not-owner" }, body: confirmMarkerFor("head-sha"), created_at: "2026-12-28T00:01:00Z" }]
  });
  assert.equal(wrongAuthor.blocked, true);

  const inlineOnly = evaluateFutureVersionGate({
    ...input,
    comments: [{ user: { login: "Forrest219" }, body: `not ${confirmMarkerFor("head-sha")}`, created_at: "2026-12-28T00:01:00Z" }]
  });
  assert.equal(inlineOnly.blocked, true);
});

test("evaluateFutureVersionGate accepts only the latest allowlisted review at the head SHA", () => {
  const input = {
    baseVersion: v("v0.45.0"),
    targets: [{ version: v("v0.46.0"), file: "docs/specs/demo.md", line: 3, identity: "id" }],
    headSha: "head-sha",
    approvers: ["Forrest219"]
  };
  const approved = evaluateFutureVersionGate({
    ...input,
    reviews: [[{
      user: { login: "Forrest219" },
      state: "APPROVED",
      commit_id: "head-sha",
      submitted_at: "2026-12-28T00:01:00Z"
    }]]
  });
  assert.equal(approved.blocked, false);
  assert.equal(approved.confirmation.method, "review");

  const staleCommit = evaluateFutureVersionGate({
    ...input,
    reviews: [{
      user: { login: "Forrest219" },
      state: "APPROVED",
      commit_id: "older-sha",
      submitted_at: "2026-12-28T00:01:00Z"
    }]
  });
  assert.equal(staleCommit.blocked, true);

  const changedMind = evaluateFutureVersionGate({
    ...input,
    reviews: [
      { user: { login: "Forrest219" }, state: "APPROVED", commit_id: "head-sha", submitted_at: "2026-12-28T00:01:00Z" },
      { user: { login: "Forrest219" }, state: "CHANGES_REQUESTED", commit_id: "head-sha", submitted_at: "2026-12-28T00:02:00Z" }
    ]
  });
  assert.equal(changedMind.blocked, true);

  const wrongAuthor = evaluateFutureVersionGate({
    ...input,
    reviews: [{
      user: { login: "not-owner" },
      state: "APPROVED",
      commit_id: "head-sha",
      submitted_at: "2026-12-28T00:01:00Z"
    }]
  });
  assert.equal(wrongAuthor.blocked, true);

  const dismissed = evaluateFutureVersionGate({
    ...input,
    reviews: [
      { user: { login: "Forrest219" }, state: "APPROVED", commit_id: "head-sha", submitted_at: "2026-12-28T00:01:00Z" },
      { user: { login: "Forrest219" }, state: "DISMISSED", commit_id: "head-sha", submitted_at: "2026-12-28T00:02:00Z" }
    ]
  });
  assert.equal(dismissed.blocked, true);
});

function git(repo, ...args) {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}

function makeRepo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "future-version-gate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, "repo");
  mkdirSync(path.join(repo, "docs", "specs"), { recursive: true });
  mkdirSync(path.join(repo, "docs", "backlog"), { recursive: true });
  git(repo, "init", "-q", "--template=", "-b", "main");
  git(repo, "config", "user.name", "gate fixture");
  git(repo, "config", "user.email", "gate-fixture@example.invalid");
  git(repo, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(repo, "VERSION"), "0.45.0\n");
  writeFileSync(path.join(repo, "docs", "specs", "demo.md"), [
    "# Demo Spec",
    "",
    "| 元数据 | 内容 |",
    "|---|---|",
    "| 目标版本 | v0.45.0 |"
  ].join("\n") + "\n");
  writeFileSync(path.join(repo, "docs", "backlog", "README.md"), [
    "| 稳定 ID | 目标版本 |",
    "|---|---|",
    "| REQ-0318 | v0.46.0 |",
    "| REQ-0099 | v0.45.0 |"
  ].join("\n") + "\n");
  writeFileSync(path.join(repo, "README.md"), "initial\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "base");
  return repo;
}

function runGate(repo, args = []) {
  return spawnSync("node", [SCRIPT, "--repo-root", repo, "--base-ref", "main", "--approvers", "Forrest219", ...args], {
    encoding: "utf8"
  });
}

test("CLI blocks a PR that raises a Spec target version above VERSION", (t) => {
  const repo = makeRepo(t);
  const baseSha = git(repo, "rev-parse", "HEAD");
  git(repo, "switch", "-qc", "feat/future-demo");
  writeFileSync(path.join(repo, "docs", "specs", "demo.md"), [
    "# Demo Spec",
    "",
    "| 元数据 | 内容 |",
    "|---|---|",
    "| 目标版本 | v0.46.0 |"
  ].join("\n") + "\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "raise target");
  const headSha = git(repo, "rev-parse", "HEAD");
  const result = runGate(repo, ["--base-sha", baseSha, "--head-sha", headSha]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /v0\.46\.0/);
  assert.match(result.stdout, /BLOCKED by default/);
});

test("CLI passes an unrelated edit while a pre-existing future row stays unchanged", (t) => {
  const repo = makeRepo(t);
  const baseSha = git(repo, "rev-parse", "HEAD");
  git(repo, "switch", "-qc", "docs/unrelated");
  writeFileSync(path.join(repo, "README.md"), "unrelated edit\n");
  writeFileSync(path.join(repo, "docs", "backlog", "README.md"), [
    "| 稳定 ID | 目标版本 |",
    "|---|---|",
    "| REQ-0318 | v0.46.0 |",
    "| REQ-0099 | v0.45.0 |",
    "| REQ-0100 | v0.45.0 |"
  ].join("\n") + "\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "unrelated docs edit");
  const headSha = git(repo, "rev-parse", "HEAD");
  const result = runGate(repo, ["--base-sha", baseSha, "--head-sha", headSha]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("CLI accepts a head-SHA-bound owner comment and rejects a stale one", (t) => {
  const repo = makeRepo(t);
  const baseSha = git(repo, "rev-parse", "HEAD");
  git(repo, "switch", "-qc", "feat/future-demo");
  writeFileSync(path.join(repo, "VERSION"), "0.46.0\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "bump version");
  const headSha = git(repo, "rev-parse", "HEAD");

  const commentsFile = path.join(path.dirname(repo), "comments.json");
  writeFileSync(commentsFile, JSON.stringify([{
    user: { login: "Forrest219" },
    body: confirmMarkerFor(headSha),
    created_at: "2026-12-28T00:01:00Z"
  }]));
  const accepted = runGate(repo, ["--base-sha", baseSha, "--head-sha", headSha, "--comments", commentsFile]);
  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  assert.match(accepted.stdout, /Manual confirmation accepted/);

  writeFileSync(commentsFile, JSON.stringify([{
    user: { login: "Forrest219" },
    body: confirmMarkerFor("0000000000000000000000000000000000000000"),
    created_at: "2026-12-28T00:01:00Z"
  }]));
  const stale = runGate(repo, ["--base-sha", baseSha, "--head-sha", headSha, "--comments", commentsFile]);
  assert.equal(stale.status, 1, stale.stdout + stale.stderr);
  assert.match(stale.stdout, /BLOCKED by default/);
});

test("CLI detects release scopes, branch names and skips non-main bases", (t) => {
  const repo = makeRepo(t);
  const baseSha = git(repo, "rev-parse", "HEAD");
  git(repo, "switch", "-qc", "feat/demo");
  writeFileSync(path.join(repo, "README.md"), "branch-only change\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "plain branch change");
  const plainHeadSha = git(repo, "rev-parse", "HEAD");

  const branch = runGate(repo, [
    "--base-sha", baseSha, "--head-sha", plainHeadSha, "--head-ref", "feat/v0.46.0-demo"
  ]);
  assert.equal(branch.status, 1, branch.stdout + branch.stderr);
  assert.match(branch.stdout, /分支名|branch name|v0\.46\.0/);

  const uppercaseBranch = runGate(repo, [
    "--base-sha", baseSha, "--head-sha", plainHeadSha, "--head-ref", "feat/V0.46.0-demo"
  ]);
  assert.equal(uppercaseBranch.status, 1, uppercaseBranch.stdout + uppercaseBranch.stderr);

  const dateLikeBranch = runGate(repo, [
    "--base-sha", baseSha, "--head-sha", plainHeadSha, "--head-ref", "docs/2026.12-summary"
  ]);
  assert.equal(dateLikeBranch.status, 0, dateLikeBranch.stdout + dateLikeBranch.stderr);

  mkdirSync(path.join(repo, "docs", "releases"), { recursive: true });
  writeFileSync(path.join(repo, "docs", "releases", "v0.46.0-scope.md"), "# v0.46.0 scope\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "add future scope");
  const headSha = git(repo, "rev-parse", "HEAD");
  const scope = runGate(repo, ["--base-sha", baseSha, "--head-sha", headSha]);
  assert.equal(scope.status, 1, scope.stdout + scope.stderr);

  const skipped = spawnSync("node", [SCRIPT, "--repo-root", repo, "--base-ref", "release/0.45",
    "--base-sha", baseSha, "--head-sha", headSha], { encoding: "utf8" });
  assert.equal(skipped.status, 0, skipped.stdout + skipped.stderr);
  assert.match(skipped.stdout, /SKIP/);
});

test("CLI passes when a future target is deferred back to the current train", (t) => {
  const repo = makeRepo(t);
  writeFileSync(path.join(repo, "docs", "specs", "demo.md"), [
    "# Demo Spec",
    "",
    "| 元数据 | 内容 |",
    "|---|---|",
    "| 目标版本 | v0.46.0 |"
  ].join("\n") + "\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "future target on base");
  const baseSha = git(repo, "rev-parse", "HEAD");
  git(repo, "switch", "-qc", "docs/defer");
  writeFileSync(path.join(repo, "docs", "specs", "demo.md"), [
    "# Demo Spec",
    "",
    "| 元数据 | 内容 |",
    "|---|---|",
    "| 目标版本 | v0.45.0 |"
  ].join("\n") + "\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "defer target");
  const headSha = git(repo, "rev-parse", "HEAD");
  const result = runGate(repo, ["--base-sha", baseSha, "--head-sha", headSha]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
