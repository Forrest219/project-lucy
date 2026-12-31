#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { changelogSection, collectConsistencyErrors } from "./release-consistency.mjs";
import { PREVIEW_MARKER, PREVIEW_TEXT } from "./version-projection.mjs";
import { CHECKER_PATHS, WORKFLOW_PATH, computeTrustedDigests } from "./release-admission.mjs";
import { planRelease, releaseStatus, validateCutoverApproval } from "./release-runner.mjs";

function setup(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "rel-cons-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

test("changelogSection 提取当前版本段,截止 ---;不存在返回 null", () => {
  const text = "# Changelog\n\n## 0.43.0\n\n正文 A\n\n---\n\n## 0.42.0\n\n正文 B\n";
  assert.equal(changelogSection(text, "0.43.0"), "## 0.43.0\n\n正文 A");
  assert.equal(changelogSection(text, "9.9.9"), null);
});

test("一致 → 无错误", () => {
  const dir = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": "## 1.2.3\n\nhello\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({ commit: "PENDING" })
  });
  assert.deepEqual(collectConsistencyErrors(dir), []);
});

test("CHANGELOG 缺当前版本段 → 错误", () => {
  const dir = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": "## 0.0.0\n\nold\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({ commit: "PENDING" })
  });
  const errors = collectConsistencyErrors(dir);
  assert.ok(errors.some((e) => e.includes("缺少 `## 1.2.3` 段")), JSON.stringify(errors));
});

test("release notes 与 CHANGELOG 段不一致 → 错误", () => {
  const dir = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": "## 1.2.3\n\nhello\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({ commit: "PENDING" }),
    "docs/releases/v1.2.3-release-notes.md": "## 1.2.3\n\ndifferent content\n"
  });
  const errors = collectConsistencyErrors(dir);
  assert.ok(errors.some((e) => e.includes("不一致")), JSON.stringify(errors));
});

test("release notes 与 CHANGELOG 段一致 → 无错误", () => {
  const dir = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": "## 1.2.3\n\nhello\n\n### Added\n\n- x\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({ commit: "PENDING" }),
    "docs/releases/v1.2.3-release-notes.md": "## 1.2.3\n\nhello\n\n### Added\n\n- x\n"
  });
  assert.deepEqual(collectConsistencyErrors(dir), []);
});

test("VERSION 非 X.Y.Z → 错误", () => {
  const dir = setup({ VERSION: "v1.2\n" });
  const errors = collectConsistencyErrors(dir);
  assert.ok(errors.some((e) => e.includes("严格 X.Y.Z")), JSON.stringify(errors));
});

// ---------------------------------------------------------------------------
// REQ-030-072 §2.2.3/2.2.4: preview placeholder consistency and release:plan
// cutover preflight (approval comes from a trusted file, never a flag).
// ---------------------------------------------------------------------------

function previewLedger(overrides = {}) {
  return {
    productVersion: "1.2.3",
    releaseTag: "v1.2.3",
    commit: "PENDING",
    releasedAt: null,
    deliveryPackage: null,
    runs: [],
    gates: [],
    noDeliveryReason: "预览开发中，尚未发布，无交付包。",
    notes: ["预览开发中"],
    ...overrides
  };
}

const PREVIEW_CHANGELOG = `# Changelog\n\n---\n\n## 1.2.3\n\n${PREVIEW_MARKER}\n\n${PREVIEW_TEXT}。\n\n---\n`;

test("preview placeholder consistency accepts the exact placeholder and rejects forged or incomplete states", () => {
  const good = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": PREVIEW_CHANGELOG,
    "docs/releases/v1.2.3.json": JSON.stringify(previewLedger(), null, 2)
  });
  assert.deepEqual(collectConsistencyErrors(good), []);

  const withNotes = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": PREVIEW_CHANGELOG,
    "docs/releases/v1.2.3.json": JSON.stringify(previewLedger(), null, 2),
    "docs/releases/v1.2.3-release-notes.md": "## 1.2.3\n\nfinal\n"
  });
  assert.ok(collectConsistencyErrors(withNotes).some((e) => e.includes("不得为预览开发中生成正式 release notes")));

  for (const [label, overrides] of [
    ["commit", { commit: "a".repeat(40) }],
    ["releasedAt", { releasedAt: "2026-12-27" }],
    ["deliveryPackage", { deliveryPackage: { name: "x" } }],
    ["runs", { runs: [{ id: "1" }] }],
    ["gates", { gates: [{ name: "x" }] }],
    ["noDeliveryReason", { noDeliveryReason: "" }],
    ["notes", { notes: [] }],
    ["productVersion", { productVersion: "1.2.4" }]
  ]) {
    const dir = setup({
      VERSION: "1.2.3\n",
      "CHANGELOG.md": PREVIEW_CHANGELOG,
      "docs/releases/v1.2.3.json": JSON.stringify(previewLedger(overrides), null, 2)
    });
    const errors = collectConsistencyErrors(dir);
    assert.ok(errors.some((e) => e.includes("预览占位")), `${label}: ${JSON.stringify(errors)}`);
  }

  const duplicateMarker = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": `# Changelog\n\n---\n\n## 1.2.3\n\n${PREVIEW_MARKER}\n${PREVIEW_MARKER}\n\n${PREVIEW_TEXT}。\n\n---\n`,
    "docs/releases/v1.2.3.json": JSON.stringify(previewLedger(), null, 2)
  });
  assert.ok(collectConsistencyErrors(duplicateMarker).some((e) => e.includes("预览标记") && e.includes("唯一")));

  const missingText = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": `# Changelog\n\n---\n\n## 1.2.3\n\n${PREVIEW_MARKER}\n\n---\n`,
    "docs/releases/v1.2.3.json": JSON.stringify(previewLedger(), null, 2)
  });
  assert.ok(collectConsistencyErrors(missingText).some((e) => e.includes(PREVIEW_TEXT)));

  const duplicateHeading = setup({
    VERSION: "1.2.3\n",
    "CHANGELOG.md": `${PREVIEW_CHANGELOG}\n## 1.2.3\n\nold\n`,
    "docs/releases/v1.2.3.json": JSON.stringify(previewLedger(), null, 2)
  });
  assert.ok(collectConsistencyErrors(duplicateHeading).some((e) => e.includes("重复")));
});

const RUNNER_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "release-runner.mjs");

function git(repo, ...args) {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stdout}${result.stderr}`);
  return result.stdout.trim();
}

function makeRunnerRepo(t, {
  line = "main",
  status = "切版中",
  preview = false,
  notes = true,
  scope = true,
  tag = false,
  ledgerCommit = "PENDING"
} = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-runner-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    VERSION: "1.2.3\n",
    "CHANGELOG.md": preview
      ? `# Changelog\n\n---\n\n## 1.2.3\n\n${PREVIEW_MARKER}\n\n${PREVIEW_TEXT}。\n\n---\n`
      : "# Changelog\n\n---\n\n## 1.2.3\n\nFinalized notes.\n\n---\n",
    "docs/releases/v1.2.3.json": JSON.stringify({
      productVersion: "1.2.3",
      releaseTag: "v1.2.3",
      commit: ledgerCommit,
      releasedAt: null,
      deliveryPackage: null,
      runs: [],
      gates: [],
      noDeliveryReason: "开线占位",
      notes: ["占位"]
    }, null, 2) + "\n"
  };
  if (scope) {
    files["docs/releases/v1.2.3-scope.md"] = `# v1.2.3 范围单\n\n| 元数据 | 内容 |\n|---|---|\n| 开发目标线 | ${line} |\n| 开发目标版本 | 1.2.3 |\n| 目标状态 | ${status} |\n`;
  }
  if (notes && !preview) {
    files["docs/releases/v1.2.3-release-notes.md"] = "## 1.2.3\n\nFinalized notes.\n";
  }
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  git(dir, "init", "-q", "--template=", "-b", "main");
  git(dir, "config", "user.name", "Lucy Runner Fixture");
  git(dir, "config", "user.email", "fixture@example.invalid");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "fixture");
  const head = git(dir, "rev-parse", "HEAD");
  git(dir, "remote", "add", "origin", "https://github.com/example/project-lucy.git");
  if (tag) git(dir, "tag", "v1.2.3", head);
  return { dir, head };
}

function approvalFileFor(t, head, overrides = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-approval-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "cutover-approval.json");
  const record = {
    schemaVersion: 1,
    approvalId: "REL-APPROVAL-1",
    repository: "https://github.com/example/project-lucy",
    line: "main",
    version: "1.2.3",
    commit: head,
    action: "cutover",
    targetName: "v1.2.3",
    expiresAt: "2099-01-01T00:00:00Z",
    ...overrides
  };
  writeFileSync(file, JSON.stringify(record, null, 2), "utf8");
  return file;
}

test("release:plan on an unconnected line preserves old checks and warns it cannot prove the new target", (t) => {
  const fixture = makeRunnerRepo(t, { scope: false, notes: false });
  const result = planRelease("1.2.3", fixture.dir);
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  assert.equal(result.connected, false);
  assert.ok(result.warnings.some((warning) => warning.includes("未接入")));
  assert.ok(result.checks.some((check) => check.name === "version-target" && check.detail.includes("未接入")));
});

test("release:plan connected line requires cutover state, no preview, matching notes, clean tree and valid approval", (t) => {
  const fixture = makeRunnerRepo(t);
  const approval = approvalFileFor(t, fixture.head);
  const ready = planRelease("1.2.3", fixture.dir, { approvalFile: approval });
  assert.equal(ready.exitCode, 0, JSON.stringify(ready));
  assert.equal(ready.connected, true);
  assert.equal(ready.approvalId, "REL-APPROVAL-1");
  assert.equal(ready.writePermission, false);

  const expectedBlockers = [
    [{ status: "开发中" }, /目标状态/],
    [{ preview: true, notes: false }, /预览标记/],
    [{ notes: false }, /发布说明/],
    [{ tag: true }, /PENDING/]
  ];
  for (const [options, pattern] of expectedBlockers) {
    const dirFixture = makeRunnerRepo(t, options);
    const approvalForThis = approvalFileFor(t, dirFixture.head);
    const result = planRelease("1.2.3", dirFixture.dir, { approvalFile: approvalForThis });
    assert.equal(result.exitCode, 1, JSON.stringify(result));
    assert.ok(result.blockers.some((blocker) => pattern.test(blocker)), `${JSON.stringify(options)}: ${JSON.stringify(result.blockers)}`);
  }

  // Dirty worktree blocks preflight.
  writeFileSync(path.join(fixture.dir, "dirty.txt"), "dirty\n");
  const dirty = planRelease("1.2.3", fixture.dir, { approvalFile: approval });
  assert.equal(dirty.exitCode, 1);
  assert.ok(dirty.blockers.some((blocker) => blocker.includes("工作区不干净")));
});

test("release:plan distinguishes an active cutover from a future plan on the same line", t => {
  const withPlans = (versions, options) => {
    const { dir } = makeRunnerRepo(t, options);
    const line = options?.line ?? "main";
    for (const version of versions) {
      writeFileSync(path.join(dir, "docs/releases", `v${version}-scope.md`),
        `# v${version} 范围单\n\n| 元数据 | 内容 |\n|---|---|\n| 开发目标线 | ${line} |\n| 开发目标版本 | ${version} |\n| 目标状态 | 待开线 |\n`);
    }
    git(dir, "add", "docs/releases");
    git(dir, "commit", "-qm", "register plan");
    const approvalFile = approvalFileFor(t, git(dir, "rev-parse", "HEAD"), { line });
    return (version = "1.2.3", approval = approvalFile) =>
      planRelease(version, dir, { approvalFile: approval });
  };

  assert.equal(withPlans(["1.2.4"], { line: "release/1.2" })().exitCode, 0);
  const plan = withPlans(["1.10.0"]);
  const ready = plan();
  assert.equal(ready.exitCode, 0, JSON.stringify(ready.blockers));
  assert.equal(ready.writePermission, false);
  assert.equal(plan("1.10.0").exitCode, 1);
  assert.equal(plan("1.2.3", approvalFileFor(t, "a".repeat(40))).exitCode, 1);
  for (const [versions, options, reason] of [
    [["1.2.2"], {}, /待开线目标/],
    [["1.3.0"], { line: "release/1.2" }, /不属于维护线/],
    [["1.03.0"], {}, /开发目标版本/],
    [["1.3.0", "1.4.0"], {}, /多条待开线/],
    [["1.3.0"], { status: "开发中" }, /目标状态/],
    [["1.3.0"], { scope: false }, /无活动版本/],
    [["1.2.3"], {}, /无活动版本/]
  ]) {
    const result = withPlans(versions, options)();
    assert.equal(result.exitCode, 1);
    assert.ok(result.blockers.some(message => reason.test(message)), JSON.stringify(result.blockers));
  }
});

test("cutover approval is validated from a trusted file outside the repo; user flags cannot bypass it", (t) => {
  const fixture = makeRunnerRepo(t);
  const missing = planRelease("1.2.3", fixture.dir);
  assert.equal(missing.exitCode, 1, JSON.stringify(missing));
  assert.ok(missing.blockers.some((blocker) => blocker.includes("批准文件")));

  const deltas = [
    { commit: "b".repeat(40) },
    { version: "1.2.4" },
    { line: "release/1.2" },
    { action: "candidate" },
    { targetName: "v1.2.4" },
    { repository: "https://github.com/other/project-lucy" },
    { expiresAt: "2000-01-01T00:00:00Z" },
    { revoked: true },
    { issuedAt: "2099-01-01T00:00:00Z" },
    { extraFlag: true }
  ];
  for (const delta of deltas) {
    const file = approvalFileFor(t, fixture.head, delta);
    const result = planRelease("1.2.3", fixture.dir, { approvalFile: file });
    assert.equal(result.exitCode, 1, `${JSON.stringify(delta)}: ${JSON.stringify(result)}`);
    assert.ok(result.blockers.some((blocker) => blocker.includes("批准记录")), `${JSON.stringify(delta)}: ${JSON.stringify(result.blockers)}`);
  }

  const revokeAt = approvalFileFor(t, fixture.head, { revoked: false, revokedAt: "2026-12-27T00:00:00Z" });
  assert.equal(planRelease("1.2.3", fixture.dir, { approvalFile: revokeAt }).exitCode, 1);

  const wide = approvalFileFor(t, fixture.head);
  chmodSync(wide, 0o666);
  const wideResult = planRelease("1.2.3", fixture.dir, { approvalFile: wide });
  assert.equal(wideResult.exitCode, 1);
  assert.ok(wideResult.blockers.some((blocker) => blocker.includes("权限过宽")));

  const inside = path.join(fixture.dir, "approval.json");
  writeFileSync(inside, readFileSync(approvalFileFor(t, fixture.head), "utf8"));
  const insideResult = planRelease("1.2.3", fixture.dir, { approvalFile: inside });
  assert.equal(insideResult.exitCode, 1);
  assert.ok(insideResult.blockers.some((blocker) => blocker.includes("不得位于待验 ref 的工作树内")), JSON.stringify(insideResult.blockers));
  rmSync(inside);

  // Direct validator rejects symlink approval files too.
  const target = approvalFileFor(t, fixture.head);
  const linkDir = mkdtempSync(path.join(tmpdir(), "lucy-approval-link-"));
  t.after(() => rmSync(linkDir, { recursive: true, force: true }));
  const link = path.join(linkDir, "approval.json");
  spawnSync("ln", ["-s", target, link]);
  const linkResult = validateCutoverApproval({
    root: fixture.dir, approvalFile: link, version: "1.2.3", line: "main", head: fixture.head
  });
  assert.equal(linkResult.ok, false);
  assert.ok(linkResult.errors.some((error) => error.includes("非符号链接")));

  // CLI accepts only the trusted file path/env; a boolean-like flag exits 2.
  const flagAttempt = spawnSync(process.execPath, [RUNNER_SCRIPT, "plan", "1.2.3", "--repo", fixture.dir, "--approve"], { encoding: "utf8" });
  assert.equal(flagAttempt.status, 2);
  assert.match(flagAttempt.stderr, /不接受放行 flag/);
  const viaEnv = spawnSync(process.execPath, [RUNNER_SCRIPT, "plan", "1.2.3", "--repo", fixture.dir], {
    encoding: "utf8",
    env: { ...process.env, LUCY_RELEASE_APPROVAL_FILE: target }
  });
  assert.equal(viaEnv.status, 0, viaEnv.stdout + viaEnv.stderr);
  assert.match(viaEnv.stdout, /READY/);
  assert.match(viaEnv.stdout, /不授予写权限/);
});

test("cutover approval also accepts a unique formal-release record from the protected approval document shape", (t) => {
  const fixture = makeRunnerRepo(t);
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-approval-doc-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "approval-doc.json");
  writeFileSync(file, JSON.stringify({
    schemaVersion: 1,
    lines: [],
    approvals: [{
      approvalId: "2026-12-27-main-1.2.3-cutover",
      repository: "example/project-lucy",
      line: "main",
      version: "1.2.3",
      commit: fixture.head,
      action: "formal-release",
      targetName: "v1.2.3",
      validFrom: "2020-01-01T00:00:00Z",
      expiresAt: "2099-01-01T00:00:00Z",
      revoked: false
    }]
  }, null, 2));
  const result = planRelease("1.2.3", fixture.dir, { approvalFile: file });
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  assert.equal(result.approvalId, "2026-12-27-main-1.2.3-cutover");

  // Ambiguous approvals are rejected.
  const ambiguous = JSON.parse(readFileSync(file, "utf8"));
  ambiguous.approvals.push({ ...ambiguous.approvals[0], approvalId: "second" });
  writeFileSync(file, JSON.stringify(ambiguous));
  const blocked = planRelease("1.2.3", fixture.dir, { approvalFile: file });
  assert.equal(blocked.exitCode, 1, JSON.stringify(blocked));
});


test("portable Skill adapters use identical instructions and resolvable repository links", () => {
  const root = path.resolve(path.dirname(RUNNER_SCRIPT), "../..");
  const files = ["docs/runbooks/lucy-release.md"];
  for (const name of ["lucy-release", "lucy-customer-k8s-delivery"]) {
    let canonical;
    for (const client of [".agents", ".claude", ".cursor"]) {
      const file = path.join(client, "skills", name, "SKILL.md");
      const text = readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n");
      canonical ??= text;
      assert.equal(text, canonical);
      assert.ok(text.startsWith(`---\nname: ${name}\ndescription: `));
      assert.match(text, /docs\/runbooks\/lucy-release\.md/);
      files.push(file);
    }
  }
  for (const file of files) {
    const full = path.join(root, file);
    const text = readFileSync(full, "utf8");
    assert.doesNotMatch(text, /\/Users\/|\/home\/|~\/|\$HOME|localhost/);
    for (const [, href] of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      const dest = path.resolve(path.dirname(full), href);
      assert.ok(dest.startsWith(root + path.sep) && readFileSync(dest).length, href);
    }
  }
});

test("status needs a complete formal approval and verifies both digests, source and ancestry", t => {
  const { dir } = makeRunnerRepo(t);
  for (const file of [WORKFLOW_PATH, ...CHECKER_PATHS]) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), file);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "onboard");
  const head = git(dir, "rev-parse", "HEAD");
  const approvalFile = approvalFileFor(t, head);
  const status = () => releaseStatus("1.2.3", dir, { approvalFile });
  assert.equal(status().phase, "BLOCKED");
  const repository = "Forrest219/project-lucy";
  git(dir, "remote", "set-url", "origin", "git@github.com:Forrest219/project-lucy.git");
  const line = { repository, line: "main", onboardingCommit: head, allowedSources: ["refs/heads/main"],
    ...computeTrustedDigests(dir) };
  const approval = { repository, line: "main", commit: head, version: "1.2.3", action: "formal-release",
    targetName: "v1.2.3", approvalId: "fixture", validFrom: "2020-01-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z" };
  const save = (fields = {}, changes = {}, extra = []) => writeFileSync(approvalFile, JSON.stringify({
    schemaVersion: 1, lines: [{ ...line, ...fields }], approvals: [{ ...approval, ...changes }, ...extra]
  }));
  save();
  const ready = status();
  assert.equal(ready.phase, "MANUAL_REVIEW", JSON.stringify(ready));
  assert.equal(ready.writePermission, false);
  assert.equal(ready.remote, "not_checked");
  assert.equal(ready.expiresAt, approval.expiresAt);
  const lower = { repository: repository.toLowerCase() };
  save(lower, lower);
  assert.equal(status().phase, "BLOCKED");
  save();
  const inside = path.join(dir, "..approval.json");
  writeFileSync(inside, readFileSync(approvalFile));
  assert.equal(validateCutoverApproval({ root: dir, approvalFile: inside, version: "1.2.3",
    line: "main", head, protectedCopy: true }).ok, false);
  rmSync(inside);
  for (const args of [
    [{ workflowSha256: "0".repeat(64) }], [{ checkerSha256: "0".repeat(64) }],
    [{ onboardingCommit: "0".repeat(40) }], [{ allowedSources: ["refs/heads/other"] }],
    [{ repository: "other/project-lucy" }], [{}, { commit: "0".repeat(40) }],
    [{}, { revoked: true }], [{}, { expiresAt: "2021-01-01T00:00:00Z" }],
    [{}, {}, [{ ...approval, approvalId: "second", targetName: "v1.2.4" }]]
  ]) {
    save(...args);
    const blocked = status();
    assert.equal(blocked.phase, "BLOCKED", JSON.stringify(args));
    assert.equal(blocked.writePermission, false);
    assert.doesNotMatch(blocked.next.join(" "), /push|gh release/);
  }
  save();
  const ledgerFile = path.join(dir, "docs/releases/v1.2.3.json");
  const ledger = JSON.parse(readFileSync(ledgerFile, "utf8"));
  for (const changes of [{ productVersion: "1.2.4" }, { releaseTag: "v1.2.4" }]) {
    writeFileSync(ledgerFile, JSON.stringify({ ...ledger, ...changes }));
    git(dir, "commit", "-qam", "wrong ledger identity");
    save({}, { commit: git(dir, "rev-parse", "HEAD") });
    assert.equal(status().phase, "BLOCKED");
  }
  writeFileSync(ledgerFile, JSON.stringify(ledger));
  git(dir, "commit", "-qam", "restore ledger");
  save({}, { commit: git(dir, "rev-parse", "HEAD") });
  assert.equal(status().phase, "MANUAL_REVIEW");
  writeFileSync(path.join(dir, "dirty"), "untracked");
  assert.equal(status().phase, "BLOCKED");
  assert.equal(git(dir, "tag", "--list"), "");
});

test("status reads a matching annotated tag after HEAD moves without confusing formal and customer results", t => {
  const { dir, head } = makeRunnerRepo(t);
  git(dir, "tag", "-a", "v1.2.3", "-m", "release");
  const file = path.join(dir, "docs/releases/v1.2.3.json");
  const ledger = { productVersion: "1.2.3", releaseTag: "v1.2.3", commit: head,
    tagObject: git(dir, "rev-parse", "v1.2.3"),
    runs: [{ ref: "refs/tags/v1.2.3", scope: "formal product workflow", sha: head, conclusion: "failure" }],
    customerPublication: { productCommit: head, productionReady: false, latest: true, revision: "20261231-r2" } };
  const record = () => {
    writeFileSync(file, JSON.stringify(ledger));
    git(dir, "commit", "-qam", "record");
  };
  assert.equal(releaseStatus("1.2.3", dir).phase, "BLOCKED");
  record();
  const result = spawnSync(process.execPath, [RUNNER_SCRIPT, "status", "1.2.3", "--repo", dir, "--json"],
    { cwd: tmpdir(), encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.phase, "TAG_RECORDED");
  assert.equal(report.snapshot.formalRuns[0].conclusion, "failure");
  assert.equal(report.snapshot.customer.latestAtRecording, true);
  assert.equal(report.snapshot.customer.productionReady, false);
  assert.equal(report.writePermission, false);
  assert.equal(git(dir, "status", "--porcelain"), "");
  ledger.tagObject = "0".repeat(40);
  record();
  assert.equal(releaseStatus("1.2.3", dir).phase, "BLOCKED");
  assert.equal(releaseStatus("1.2.3", makeRunnerRepo(t, { tag: true }).dir).phase, "BLOCKED");
  for (const flag of ["--approve", "publish"]) {
    assert.equal(spawnSync(process.execPath, [RUNNER_SCRIPT, "status", "1.2.3", flag]).status, 2);
  }
});

test("status blocks a ledger matching a tag on the wrong product version", t => {
  const { dir } = makeRunnerRepo(t);
  writeFileSync(path.join(dir, "VERSION"), "9.9.9\n");
  git(dir, "commit", "-qam", "different version");
  git(dir, "tag", "-a", "v1.2.3", "-m", "incorrect release");
  writeFileSync(path.join(dir, "docs/releases/v1.2.3.json"), JSON.stringify({
    productVersion: "1.2.3", releaseTag: "v1.2.3", commit: git(dir, "rev-parse", "HEAD"),
    tagObject: git(dir, "rev-parse", "v1.2.3")
  }));
  git(dir, "commit", "-qam", "record");
  const report = releaseStatus("1.2.3", dir);
  assert.equal(report.phase, "BLOCKED");
  assert.deepEqual(report.checks.filter(c => !c.ok).map(c => c.name), ["tag-version"]);
});

test("maintenance cutover requires a matching major and minor even without a future plan", t => {
  for (const line of ["release/1.2", "release/1.3"]) {
    const { dir, head } = makeRunnerRepo(t, { line });
    const approvalFile = approvalFileFor(t, head, { line });
    const result = planRelease("1.2.3", dir, { approvalFile });
    assert.equal(result.exitCode, line === "release/1.2" ? 0 : 1, JSON.stringify(result));
  }
});

test("tag checkout resolves descendant receipts, preserving partial evidence and separate customer builds", t => {
  const { dir, head } = makeRunnerRepo(t);
  git(dir, "tag", "-a", "v1.2.3", "-m", "release");
  const source = "1".repeat(40);
  const receipt = { productVersion: "1.2.3", releaseTag: "v1.2.3", commit: head,
    runs: [{ id: "123", trigger: "push", ref: "refs/tags/v1.2.3", sha: head }],
    customerPublication: { productCommit: source, revision: "20261224-r3" },
    offlineDeliveryPreparation: { source, revision: "20261224-r3" } };
  const save = () => {
    writeFileSync(path.join(dir, "docs/releases/v1.2.3.json"), JSON.stringify(receipt));
    git(dir, "commit", "-qam", "receipt");
  };
  save();
  const ledgerHead = git(dir, "rev-parse", "HEAD");
  git(dir, "checkout", "-q", "--detach", head);
  const result = releaseStatus("1.2.3", dir);
  assert.equal(result.phase, "TAG_PARTIAL");
  assert.equal(result.ledgerHead, ledgerHead);
  assert.deepEqual(result.snapshot.formalRuns, [{ id: "123", conclusion: null }]);
  assert.equal(result.snapshot.customer.productCommit, source);
  git(dir, "checkout", "-q", "main");
  receipt.tagObject = git(dir, "rev-parse", "v1.2.3");
  save();
  assert.equal(releaseStatus("1.2.3", dir).phase, "TAG_RECORDED");
  receipt.offlineDeliveryPreparation.revision = "20261224-r4";
  save();
  const conflict = releaseStatus("1.2.3", dir);
  assert.equal(conflict.phase, "BLOCKED");
  assert.equal(conflict.snapshot.formalRuns[0].id, "123");
});
