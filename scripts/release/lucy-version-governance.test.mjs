import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertProductVersion,
  collectVersionGovernanceErrors,
  hasCurrentChartRow,
  isCustomerImageRefForVersion,
  isReleaseTagForVersion
} from "./lucy-version-governance.mjs";
import {
  FIELD_DEFINITIONS,
  PREVIEW_MARKER,
  PREVIEW_TEXT,
  PRODUCT_VERSION_FILES,
  collectProjectionErrors,
  createFsTree,
  createGitTree,
  renderOpenChanges,
  sha256
} from "./version-projection.mjs";
import {
  analyzeLineState,
  changelogSectionRange,
  classifyTransition,
  ledgerFilePath,
  notesFilePath,
  parseScopeDoc,
  scopeFilePath,
  setScopeStatus,
  validateStateAtCommit
} from "./version-target-governance.mjs";
import { openVersion, verifyApplied } from "./version-open.mjs";
import { runTargetCheck } from "./version-target-check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// The product version is read from the repo-root VERSION file instead of being hardcoded here.
// A release bump (VERSION 0.20.0 -> 0.25.0) used to leave these two contracts asserting a stale
// literal, which turned a version check into a version-drift failure. Reading VERSION keeps the
// assertion exactly as strong — the build script must still name the CURRENT repo version — and
// stops the next bump from breaking it.
const REPO_VERSION = collectVersionGovernanceErrors().version;
const REPO_VERSION_IN_REGEX = REPO_VERSION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A version that is guaranteed to disagree with the repo version, whatever the repo version is.
const WRONG_VERSION = (() => {
  const [major, minor, patch] = REPO_VERSION.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
})();

test("product version accepts only numeric X.Y.Z", () => {
  assert.equal(assertProductVersion("0.17.0"), "0.17.0");
  for (const invalid of ["v0.17.0", "0.17", "0.17.0-beta", "garbage", ""]) {
    assert.throws(() => assertProductVersion(invalid), /numeric X\.Y\.Z/);
  }
});

test("customer image tag must carry the exact Lucy product version", () => {
  assert.equal(
    isCustomerImageRefForVersion("registry.example.com:5000/lucy:customer-amd64-0.17.0-20260902-b262798", "0.17.0"),
    true
  );
  assert.equal(isCustomerImageRefForVersion("project-lucy:customer-amd64-0.16.0-20260902-b262798", "0.17.0"), false);
  assert.equal(isCustomerImageRefForVersion("project-lucy:0.17.0", "0.17.0"), false);
});

test("release tag accepts exact product releases and immutable customer tags", () => {
  for (const tag of ["0.17.0", "v0.17.0", "customer-amd64-0.17.0-20260902-b262798", "customer-multiarch-0.17.0-20260902-b262798"]) {
    assert.equal(isReleaseTagForVersion(tag, "0.17.0"), true, tag);
  }
  for (const tag of ["v0.16.0", "manual-deadbee", "customer-amd64-0.16.0-20260902-b262798"]) {
    assert.equal(isReleaseTagForVersion(tag, "0.17.0"), false, tag);
  }
});

test("all committed Lucy version projections match VERSION", () => {
  const result = collectVersionGovernanceErrors();
  assert.deepEqual(result.errors, []);
});

test("identity surfaces that lagged the 0.30 open must stay aligned with VERSION", () => {
  const result = collectVersionGovernanceErrors();
  assert.equal(
    result.errors.some((error) => /SYSTEM_HANDBOOK|K8S_CONTRACT|handbook-baseline/i.test(error)),
    false,
    result.errors.join("\n")
  );
  assert.match(
    readFileSync(path.join(ROOT, "deploy/k8s/K8S_CONTRACT.md"), "utf8"),
    new RegExp(`current baseline \`${REPO_VERSION_IN_REGEX}\``)
  );
  assert.match(
    readFileSync(path.join(ROOT, "docs/SYSTEM_HANDBOOK.md"), "utf8"),
    new RegExp(`\\| 产品版本（\`VERSION\`） \\| ${REPO_VERSION_IN_REGEX} \\|`)
  );
});

test("customer build fails before Docker when IMAGE tag disagrees with VERSION", () => {
  const result = spawnSync("bash", ["scripts/release/build-customer-amd64-image.sh"], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      IMAGE: `project-lucy:customer-amd64-${WRONG_VERSION}-20260902-b262798`
    }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`customer image tag must be customer-amd64-${REPO_VERSION_IN_REGEX}`));
  assert.doesNotMatch(result.stdout + result.stderr, /building \(see/);
});

test("customer build rejects a LUCY_VERSION override that disagrees with VERSION", () => {
  const result = spawnSync("bash", ["scripts/release/build-customer-amd64-image.sh"], {
    cwd: ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      LUCY_VERSION: WRONG_VERSION
    }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, new RegExp(`does not match repo VERSION=${REPO_VERSION_IN_REGEX}`));
  assert.doesNotMatch(result.stdout + result.stderr, /building \(see/);
});

test("compatibility requires the actual chart and product on the same unique Current row", () => {
  const row = "| `0.2.10` | `0.42.1` | `0.16.0` | HTTP | **Current** |";
  const check = text => hasCurrentChartRow(text, "0.2.10", "0.42.1");
  assert.ok(check(row));
  assert.ok(!check(row.replace("0.2.10", "0.2.8")));
  assert.ok(!check(row.replace("Current", "Older") + "\n" + row.replace("0.42.1", "0.42.0")));
  assert.ok(!check(row + "\n" + row));
});

// ---------------------------------------------------------------------------
// REQ-030-072 T1/T2/T6: shared projection manifest, target governance,
// opening tool, and daily CI target-state check. Every fixture is an isolated
// temporary Git repository; the real repo is never modified by these tests.
// ---------------------------------------------------------------------------

const NEXT_VERSION = (() => {
  const [major, minor, patch] = REPO_VERSION.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
})();
const VERSION_OPEN_SCRIPT = path.join(ROOT, "scripts/release/version-open.mjs");
const TARGET_CHECK_SCRIPT = path.join(ROOT, "scripts/release/version-target-check.mjs");

function git(repo, ...args) {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stdout}${result.stderr}`);
  return args[0] === "show" ? result.stdout : result.stdout.trim();
}

function writeFixtureFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

function forkTempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lucy-version-target-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeScopeDoc({ line = "main", target = NEXT_VERSION, status = "待开线", extraRows = "" }) {
  return [
    `# v${target} 范围单`,
    "",
    "| 元数据 | 内容 |",
    "|---|---|",
    "| 文档类型 | fixture |",
    `| 开发目标线 | ${line} |`,
    `| 开发目标版本 | ${target} |`,
    `| 目标状态 | ${status} |`,
    ...(extraRows ? [extraRows] : []),
    ""
  ].join("\n");
}

function makeFixture(t, {
  scope = "pending",
  line = "main",
  target = NEXT_VERSION,
  scopeStatus = "待开线",
  extraRows = "",
  extraFiles = {}
} = {}) {
  const dir = forkTempDir(t);
  for (const rel of PRODUCT_VERSION_FILES) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
  }
  // Simulate an already closed baseline even when this checkout is itself
  // an active preview. The real repository is linted separately.
  const closed = readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8")
    .replace(PREVIEW_MARKER, "").replace(PREVIEW_TEXT, "历史基线");
  writeFileSync(path.join(dir, "CHANGELOG.md"), closed);
  const files = { ...extraFiles };
  const scopePath = scopeFilePath(target);
  if (scope === "pending") {
    files[scopePath] = makeScopeDoc({ line, target, status: scopeStatus, extraRows });
  } else if (scope === "historical") {
    files[scopePath] = `# v${target} 范围单\n\n| 元数据 | 内容 |\n|---|---|\n| 文档类型 | fixture |\n`;
  }
  writeFixtureFiles(dir, files);
  git(dir, "init", "-q", "--template=", "-b", "main");
  git(dir, "config", "user.name", "Lucy Fixture");
  git(dir, "config", "user.email", "fixture@example.invalid");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  const base = git(dir, "rev-parse", "HEAD");
  git(dir, "update-ref", `refs/remotes/origin/${line}`, base);
  return { dir, base, target, line };
}

function commitFiles(repo, files, message) {
  writeFixtureFiles(repo, files);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", message);
  return git(repo, "rev-parse", "HEAD");
}

function commitTreeMerge(repo, base, branchTip) {
  const tree = git(repo, "rev-parse", `${branchTip}^{tree}`);
  return git(repo, "commit-tree", tree, "-p", base, "-p", branchTip, "-m", "fixture merge").trim();
}

function openFixture(t, options = {}) {
  const fixture = makeFixture(t, options);
  const store = forkTempDir(t);
  const result = openVersion({
    repo: fixture.dir,
    target: fixture.target,
    line: fixture.line,
    base: fixture.base,
    storeDir: store
  });
  const bundle = JSON.parse(readFileSync(result.path, "utf8"));
  const patchFile = path.join(store, "fixture.patch");
  writeFileSync(patchFile, bundle.patch, "utf8");
  git(fixture.dir, "apply", patchFile);
  git(fixture.dir, "add", "-A");
  git(fixture.dir, "commit", "-qm", "open fixture");
  const openBase = git(fixture.dir, "rev-parse", "HEAD");
  git(fixture.dir, "update-ref", `refs/remotes/origin/${fixture.line}`, openBase);
  return { ...fixture, base: openBase, openBase, store, bundle };
}

function makeCutoverCommit(repo, target, { line = "main", notes = true, extraFiles = {} } = {}) {
  const scopePath = scopeFilePath(target);
  const scope = setScopeStatus(readFileSync(path.join(repo, scopePath), "utf8"), "切版中");
  const changelog = readFileSync(path.join(repo, "CHANGELOG.md"), "utf8");
  const range = changelogSectionRange(changelog, target);
  let section = range.sectionRaw
    .replace(PREVIEW_MARKER, "")
    .replace(`${PREVIEW_TEXT}。`, "");
  section = section.replace(/\n{3,}/g, "\n\n");
  const nextLog = changelog.slice(0, range.start) + section + changelog.slice(range.end);
  const files = { [scopePath]: scope, "CHANGELOG.md": nextLog, ...extraFiles };
  if (notes) {
    const nextRange = changelogSectionRange(nextLog, target);
    files[notesFilePath(target)] = `${nextRange.section}\n`;
  }
  return commitFiles(repo, files, "cutover fixture");
}

test("shared projection manifest lints the repository and rejects missing/duplicated anchors", (t) => {
  assert.deepEqual(collectProjectionErrors(createFsTree(ROOT)).errors, []);
  const fixture = makeFixture(t, { scope: null });
  const valuesPath = path.join(fixture.dir, "deploy/k8s/helm/lucy/values.yaml");
  writeFileSync(valuesPath, readFileSync(valuesPath, "utf8").replace(`tag: "${REPO_VERSION}"`, `tag: "${WRONG_VERSION}"`));
  const errors = collectProjectionErrors(createFsTree(fixture.dir)).errors;
  assert.ok(errors.some((error) => error.includes("values image.tag")), errors.join("\n"));
  const instancePath = path.join(fixture.dir, "deploy/k8s/examples/instance.install.http.example.json");
  writeFileSync(instancePath, readFileSync(instancePath, "utf8").replace(`"version": "${REPO_VERSION}"`, `"version": "${WRONG_VERSION}"`));
  assert.ok(
    collectProjectionErrors(createFsTree(fixture.dir)).errors
      .some((error) => error.includes("instance.install.http.example.json")),
    "instance example projection must be covered"
  );
});

test("each projection file corruption is located by the shared manifest", (t) => {
  const fixture = makeFixture(t, { scope: null });
  for (const rel of PRODUCT_VERSION_FILES) {
    const full = path.join(fixture.dir, rel);
    const original = readFileSync(full, "utf8");
    if (!original.includes(REPO_VERSION)) continue;
    writeFileSync(full, original.split(REPO_VERSION).join(WRONG_VERSION), "utf8");
    try {
      const errors = collectProjectionErrors(createFsTree(fixture.dir)).errors;
      const ids = FIELD_DEFINITIONS.filter((definition) => definition.path === rel).map((definition) => definition.id);
      assert.ok(
        errors.some((error) => error.includes(rel) || ids.some((id) => error.includes(id))),
        `${rel} corruption was not located: ${errors.join(" | ")}`
      );
    } finally {
      writeFileSync(full, original, "utf8");
    }
  }
});

test("scope metadata validation rejects partial, duplicate and malformed records", () => {
  const partial = parseScopeDoc("| 元数据 | 内容 |\n|---|---|\n| 开发目标线 | main |\n| 开发目标版本 | 1.2.3 |\n", { file: "docs/releases/v1.2.3-scope.md" });
  assert.ok(partial.errors.some((error) => error.includes("格式残缺")));
  const duplicate = parseScopeDoc("| 元数据 | 内容 |\n|---|---|\n| 开发目标线 | main |\n| 开发目标线 | release/1.2 |\n| 开发目标版本 | 1.2.3 |\n| 目标状态 | 待开线 |\n", { file: "docs/releases/v1.2.3-scope.md" });
  assert.ok(duplicate.errors.some((error) => error.includes("重复")));
  const mismatch = parseScopeDoc(makeScopeDoc({ target: "1.2.3" }), { file: "docs/releases/v1.2.4-scope.md" });
  assert.ok(mismatch.errors.some((error) => error.includes("文件名版本")));
  const badLine = parseScopeDoc(makeScopeDoc({ line: "feature/x" }), { file: "docs/releases/v1.2.3-scope.md" });
  assert.ok(badLine.errors.some((error) => error.includes("main 或 release/X.Y")));
  const missingStatus = parseScopeDoc(makeScopeDoc({ status: "进行中" }), { file: "docs/releases/v1.2.3-scope.md" });
  assert.ok(missingStatus.errors.some((error) => error.includes("不是 待开线")));
});

test("T1: old projection lint is green while connected target check rejects an un-opened product change", (t) => {
  const fixture = makeFixture(t);
  const head = commitFiles(fixture.dir, { "webui/server/fixture-change.ts": "export const changed = true;\n" }, "product change without open");
  assert.deepEqual(collectProjectionErrors(createGitTree(fixture.dir, head)).errors, []);
  const merge = commitTreeMerge(fixture.dir, fixture.base, head);
  const result = runTargetCheck({
    repo: fixture.dir,
    event: "pull_request",
    payload: { pull_request: { base: { ref: "main", sha: fixture.base }, head: { sha: head } } },
    mergeSha: merge
  });
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.ok(result.errors.some((error) => /开线|允许的类别/.test(error)), JSON.stringify(result.errors));
});

test("plan transition: first registration is allowed; product changes in the same PR are rejected", (t) => {
  const fixture = makeFixture(t, { scope: "historical" });
  const scopePath = scopeFilePath(fixture.target);
  const planDoc = makeScopeDoc({ target: fixture.target });
  const planHead = commitFiles(fixture.dir, { [scopePath]: planDoc }, "plan register");
  const plan = classifyTransition({ repo: fixture.dir, baseSha: fixture.base, headSha: planHead, line: "main" });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.equal(plan.category, "plan");

  const fixture2 = makeFixture(t, { scope: "historical" });
  const mixedHead = commitFiles(fixture2.dir, {
    [scopeFilePath(fixture2.target)]: makeScopeDoc({ target: fixture2.target }),
    "webui/server/mixed-product.ts": "export const mixed = true;\n"
  }, "plan mixed with product");
  const mixed = classifyTransition({ repo: fixture2.dir, baseSha: fixture2.base, headSha: mixedHead, line: "main" });
  assert.equal(mixed.ok, false, JSON.stringify(mixed));
  assert.ok(mixed.errors.some((error) => /夹带|计划/.test(error)), JSON.stringify(mixed.errors));
});

test("plan revocation turns the only pending record ended with a reason and preserves it", (t) => {
  const fixture = makeFixture(t);
  const scopePath = scopeFilePath(fixture.target);
  const revoked = setScopeStatus(readFileSync(path.join(fixture.dir, scopePath), "utf8"), "已结束")
    .replace(/(\| 目标状态 \| 已结束 \|)/, "$1\n| 撤销原因 | 目标调整 |");
  const head = commitFiles(fixture.dir, { [scopePath]: revoked }, "revoke pending");
  const result = classifyTransition({ repo: fixture.dir, baseSha: fixture.base, headSha: head, line: "main" });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.category, "plan-revoke");
  assert.ok(result.warnings.some((warning) => warning.includes("撤销")));

  const missingReason = makeFixture(t);
  const headNoReason = commitFiles(missingReason.dir, {
    [scopeFilePath(missingReason.target)]: setScopeStatus(
      readFileSync(path.join(missingReason.dir, scopeFilePath(missingReason.target)), "utf8"),
      "已结束"
    )
  }, "revoke pending without reason");
  const rejected = classifyTransition({
    repo: missingReason.dir,
    baseSha: missingReason.base,
    headSha: headNoReason,
    line: "main"
  });
  assert.equal(rejected.ok, false, JSON.stringify(rejected));
});

test("plan transition rejects duplicate registration and deleting connection fields", (t) => {
  const duplicateFixture = makeFixture(t, { scope: "historical" });
  const secondTarget = (() => {
    const [major, minor, patch] = fixtureVersion(duplicateFixture).split(".").map(Number);
    return `${major}.${minor}.${patch + 3}`;
  })();
  const duplicateHead = commitFiles(duplicateFixture.dir, {
    [scopeFilePath(duplicateFixture.target)]: makeScopeDoc({ target: duplicateFixture.target }),
    [scopeFilePath(secondTarget)]: makeScopeDoc({ target: secondTarget })
  }, "duplicate pending");
  const duplicate = classifyTransition({
    repo: duplicateFixture.dir,
    baseSha: duplicateFixture.base,
    headSha: duplicateHead,
    line: "main"
  });
  assert.equal(duplicate.ok, false, JSON.stringify(duplicate));
  assert.ok(duplicate.errors.some((error) => /多条待开线|重复登记/.test(error)), JSON.stringify(duplicate.errors));

  const connected = makeFixture(t);
  const unlabeledHead = commitFiles(connected.dir, {
    [scopeFilePath(connected.target)]: `# v${connected.target} 范围单\n\n| 元数据 | 内容 |\n|---|---|\n| 文档类型 | fixture |\n`
  }, "delete machine fields");
  const deleted = classifyTransition({ repo: connected.dir, baseSha: connected.base, headSha: unlabeledHead, line: "main" });
  assert.equal(deleted.ok, false, JSON.stringify(deleted));
  assert.ok(deleted.errors.some((error) => error.includes("接入标志被删除")), JSON.stringify(deleted.errors));

  const crossLineFixture = makeFixture(t);
  const crossLineHead = commitFiles(crossLineFixture.dir, {
    "docs/releases/v0.49.0-scope.md": makeScopeDoc({ line: "release/0.49", target: "0.49.0" })
  }, "cross-line registration");
  const crossLine = classifyTransition({
    repo: crossLineFixture.dir,
    baseSha: crossLineFixture.base,
    headSha: crossLineHead,
    line: "main"
  });
  assert.equal(crossLine.ok, false, JSON.stringify(crossLine));
  assert.ok(crossLine.errors.some((error) => error.includes("跨线")), JSON.stringify(crossLine.errors));
});

test("target fields outside the scope header cannot establish authority", (t) => {
  const fixture = makeFixture(t);
  const rel = scopeFilePath(fixture.target);
  const original = readFileSync(path.join(fixture.dir, rel), "utf8");
  const changed = commitFiles(fixture.dir, {
    [rel]: original.replace("| 开发目标线", "\n## example\n\n| 开发目标线")
  }, "move target fields outside header");
  const state = validateStateAtCommit(createGitTree(fixture.dir, changed), { line: "main" });
  assert.equal(state.ok, false);
  assert.ok(state.errors.some(message => message.includes("头表")));
});

test("open transition: exact rendered tree is accepted; self-certification, occupied tag and extra edits are rejected", (t) => {
  const fixture = makeFixture(t);
  const store = forkTempDir(t);
  const generated = openVersion({ repo: fixture.dir, target: fixture.target, line: "main", base: fixture.base, storeDir: store });
  const bundle = JSON.parse(readFileSync(generated.path, "utf8"));
  const patchFile = path.join(store, "open.patch");
  writeFileSync(patchFile, bundle.patch);
  git(fixture.dir, "apply", patchFile);
  git(fixture.dir, "add", "-A");
  git(fixture.dir, "commit", "-qm", "open");
  const openHead = git(fixture.dir, "rev-parse", "HEAD");
  const openResult = classifyTransition({ repo: fixture.dir, baseSha: fixture.base, headSha: openHead, line: "main" });
  assert.equal(openResult.ok, true, JSON.stringify(openResult));
  assert.equal(openResult.category, "open");

  // Extra edit in the same PR is rejected.
  const extraFixture = makeFixture(t);
  const extraStore = forkTempDir(t);
  const extraGenerated = openVersion({ repo: extraFixture.dir, target: extraFixture.target, line: "main", base: extraFixture.base, storeDir: extraStore });
  const extraBundle = JSON.parse(readFileSync(extraGenerated.path, "utf8"));
  const extraPatch = path.join(extraStore, "open.patch");
  writeFileSync(extraPatch, extraBundle.patch);
  git(extraFixture.dir, "apply", extraPatch);
  writeFixtureFiles(extraFixture.dir, { "webui/server/extra.ts": "export const extra = true;\n" });
  git(extraFixture.dir, "add", "-A");
  git(extraFixture.dir, "commit", "-qm", "open with extra");
  const extraHead = git(extraFixture.dir, "rev-parse", "HEAD");
  const extraResult = classifyTransition({ repo: extraFixture.dir, baseSha: extraFixture.base, headSha: extraHead, line: "main" });
  assert.equal(extraResult.ok, false, JSON.stringify(extraResult));
  assert.ok(extraResult.errors.some((error) => /额外|不一致/.test(error)), JSON.stringify(extraResult.errors));

  // Same PR self-certification: unconnected B, H directly applies open result.
  const selfFixture = makeFixture(t, { scope: "historical" });
  const rendered = renderOpenChanges(createGitTree(selfFixture.dir, selfFixture.base), selfFixture.target, { line: "main" });
  const selfChanges = new Map(rendered.changes);
  selfChanges.set(scopeFilePath(selfFixture.target), makeScopeDoc({ target: selfFixture.target, status: "开发中" }));
  const selfHead = commitFiles(selfFixture.dir, Object.fromEntries(selfChanges), "self certify open");
  const selfResult = classifyTransition({ repo: selfFixture.dir, baseSha: selfFixture.base, headSha: selfHead, line: "main" });
  assert.equal(selfResult.ok, false, JSON.stringify(selfResult));

  // Occupied formal tag rejects opening.
  const tagFixture = makeFixture(t);
  const tagStore = forkTempDir(t);
  const tagGenerated = openVersion({ repo: tagFixture.dir, target: tagFixture.target, line: "main", base: tagFixture.base, storeDir: tagStore });
  git(tagFixture.dir, "tag", `v${tagFixture.target}`, tagFixture.base);
  assert.throws(() => openVersion({ repo: tagFixture.dir, target: tagFixture.target,
    line: "main", base: tagFixture.base, storeDir: tagStore }), /已占用正式 tag/);
  const tagBundle = JSON.parse(readFileSync(tagGenerated.path, "utf8"));
  const tagPatch = path.join(tagStore, "open.patch");
  writeFileSync(tagPatch, tagBundle.patch);
  git(tagFixture.dir, "apply", tagPatch);
  git(tagFixture.dir, "add", "-A");
  git(tagFixture.dir, "commit", "-qm", "open on occupied tag");
  const tagHead = git(tagFixture.dir, "rev-parse", "HEAD");
  const tagResult = classifyTransition({ repo: tagFixture.dir, baseSha: tagFixture.base, headSha: tagHead, line: "main" });
  assert.equal(tagResult.ok, false, JSON.stringify(tagResult));
  assert.ok(tagResult.errors.some((error) => /已占用正式 tag|已占用发行记录|tag/.test(error)), JSON.stringify(tagResult.errors));
});

test("openVersion rejects lower versions, maintenance cross-line targets and stale protected baselines", (t) => {
  const [major, minor, patch] = REPO_VERSION.split(".").map(Number);
  const lowerVersion = patch > 0 ? `${major}.${minor}.${patch - 1}` : `${major}.${Math.max(minor - 1, 0)}.0`;
  const lower = makeFixture(t, { target: lowerVersion });
  assert.throws(
    () => openVersion({ repo: lower.dir, target: lowerVersion, line: "main", base: lower.base, storeDir: forkTempDir(t) }),
    /必须大于基线版本/
  );
  const maintenanceLine = `release/${major}.${minor}`;
  const crossTarget = `${major}.${minor + 1}.0`;
  const maintenance = makeFixture(t, { line: maintenanceLine, target: crossTarget });
  assert.throws(
    () => openVersion({ repo: maintenance.dir, target: crossTarget, line: maintenanceLine, base: maintenance.base, storeDir: forkTempDir(t) }),
    /只升同 X\.Y 补丁/
  );
  const stale = makeFixture(t);
  const newer = commitFiles(stale.dir, { "docs/reviews/newer.md": "newer\n" }, "advance protected tip");
  git(stale.dir, "update-ref", "refs/remotes/origin/main", newer);
  git(stale.dir, "reset", "--hard", stale.base);
  assert.throws(
    () => openVersion({ repo: stale.dir, target: stale.target, line: "main", base: stale.base, storeDir: forkTempDir(t) }),
    /过期基线/
  );
});

test("cutover prepare / reverse / release end / abandon follow the allowed transitions", (t) => {
  const open = openFixture(t);
  const cutoverHead = makeCutoverCommit(open.dir, open.target);
  const cutover = classifyTransition({ repo: open.dir, baseSha: open.openBase, headSha: cutoverHead, line: "main" });
  assert.equal(cutover.ok, true, JSON.stringify(cutover));
  assert.equal(cutover.category, "cutover-prep");
  const cutoverBase = cutoverHead;
  git(open.dir, "update-ref", "refs/remotes/origin/main", cutoverBase);

  // Cutover with product change is frozen/rejected.
  const frozen = classifyTransition({
    repo: open.dir,
    baseSha: cutoverBase,
    headSha: commitFiles(open.dir, { "webui/server/frozen.ts": "export const frozen = true;\n" }, "frozen product"),
    line: "main"
  });
  assert.equal(frozen.ok, false, JSON.stringify(frozen));

  // Reverse cutover requires no tag and a recorded reason; restore preview marker and remove notes.
  const reverseFixture = openFixture(t);
  const reverseCutover = makeCutoverCommit(reverseFixture.dir, reverseFixture.target);
  const cutoverText = git(reverseFixture.dir, "show", `${reverseCutover}:${scopeFilePath(reverseFixture.target)}`);
  const reverseScopeText = setScopeStatus(cutoverText, "开发中")
    .replace(/(\| 目标状态 \| 开发中 \|)/, "$1\n| 切版撤销原因 | 复审撤销 |");
  let reverseLog = git(reverseFixture.dir, "show", `${reverseCutover}:CHANGELOG.md`);
  const reverseRange = changelogSectionRange(reverseLog, reverseFixture.target);
  const restoredSection = reverseRange.sectionRaw.replace(
    `## ${reverseFixture.target}`,
    `## ${reverseFixture.target}\n\n${PREVIEW_MARKER}\n\n${PREVIEW_TEXT}。`
  );
  reverseLog = reverseLog.slice(0, reverseRange.start) + restoredSection + reverseLog.slice(reverseRange.end);
  rmSync(path.join(reverseFixture.dir, notesFilePath(reverseFixture.target)), { force: true });
  const reverseHead = commitFiles(reverseFixture.dir, {
    [scopeFilePath(reverseFixture.target)]: reverseScopeText,
    "CHANGELOG.md": reverseLog
  }, "reverse cutover");
  const reverse = classifyTransition({ repo: reverseFixture.dir, baseSha: reverseCutover, headSha: reverseHead, line: "main" });
  assert.equal(reverse.ok, true, JSON.stringify(reverse));
  assert.equal(reverse.category, "cutover-revoke");

  // Release end: tag matches ledger commit + release receipt, notes stay consistent.
  const endFixture = openFixture(t);
  const endCutoverHead = makeCutoverCommit(endFixture.dir, endFixture.target);
  git(endFixture.dir, "tag", `v${endFixture.target}`, endCutoverHead);
  const ledger = JSON.parse(git(endFixture.dir, "show", `${endCutoverHead}:${ledgerFilePath(endFixture.target)}`));
  ledger.commit = endCutoverHead;
  ledger.releasedAt = "2026-12-27";
  ledger.runs = [{ id: "100", trigger: "push" }];
  ledger.gates = [{ name: "Required main checks", status: "passed", required: true, run: "100" }];
  const endScope = setScopeStatus(git(endFixture.dir, "show", `${endCutoverHead}:${scopeFilePath(endFixture.target)}`), "已结束");
  const endHead = commitFiles(endFixture.dir, {
    [ledgerFilePath(endFixture.target)]: `${JSON.stringify(ledger, null, 2)}\n`,
    [scopeFilePath(endFixture.target)]: endScope
  }, "release end");
  const releaseEnd = classifyTransition({ repo: endFixture.dir, baseSha: endCutoverHead, headSha: endHead, line: "main" });
  assert.equal(releaseEnd.ok, true, JSON.stringify(releaseEnd));
  assert.equal(releaseEnd.category, "release-end");

  // Missing tag rejects release end.
  const noTagFixture = openFixture(t);
  const noTagCutover = makeCutoverCommit(noTagFixture.dir, noTagFixture.target);
  const noTagLedger = JSON.parse(git(noTagFixture.dir, "show", `${noTagCutover}:${ledgerFilePath(noTagFixture.target)}`));
  noTagLedger.commit = noTagCutover;
  noTagLedger.releasedAt = "2026-12-27";
  noTagLedger.runs = [{ id: "1", trigger: "push" }];
  const noTagHead = commitFiles(noTagFixture.dir, {
    [ledgerFilePath(noTagFixture.target)]: `${JSON.stringify(noTagLedger, null, 2)}\n`,
    [scopeFilePath(noTagFixture.target)]: setScopeStatus(git(noTagFixture.dir, "show", `${noTagCutover}:${scopeFilePath(noTagFixture.target)}`), "已结束")
  }, "end without tag");
  const noTagEnd = classifyTransition({ repo: noTagFixture.dir, baseSha: noTagCutover, headSha: noTagHead, line: "main" });
  assert.equal(noTagEnd.ok, false, JSON.stringify(noTagEnd));
  assert.ok(noTagEnd.errors.some((error) => /正式 tag/.test(error)), JSON.stringify(noTagEnd.errors));

  // Abandon active version requires an independent termination record.
  const abandonFixture = openFixture(t);
  const abandonScope = (() => {
    const text = readFileSync(path.join(abandonFixture.dir, scopeFilePath(abandonFixture.target)), "utf8");
    const ended = setScopeStatus(text, "已结束");
    return ended.replace(/^(\| 目标状态 \| 已结束 \|)$/m, "$1\n| 终止记录 | 独立终止记录 |");
  })();
  const abandonHead = commitFiles(abandonFixture.dir, {
    "CHANGELOG.md": readFileSync(path.join(abandonFixture.dir, "CHANGELOG.md"), "utf8")
      .replace(PREVIEW_MARKER, "").replace(PREVIEW_TEXT, "已终止，尚未发布"),
    [scopeFilePath(abandonFixture.target)]: abandonScope
  }, "abandon active");
  const abandon = classifyTransition({ repo: abandonFixture.dir, baseSha: abandonFixture.openBase, headSha: abandonHead, line: "main" });
  assert.equal(abandon.ok, true, JSON.stringify(abandon));
  assert.equal(abandon.category, "release-abandon");
  const ended = validateStateAtCommit(createGitTree(abandonFixture.dir, abandonHead), { line: "main" });
  assert.equal(ended.ok, true, JSON.stringify(ended));

  // Abandon without an independent termination record is rejected.
  const abandonMissingFixture = openFixture(t);
  const missingHead = commitFiles(abandonMissingFixture.dir, {
    [scopeFilePath(abandonMissingFixture.target)]: setScopeStatus(
      readFileSync(path.join(abandonMissingFixture.dir, scopeFilePath(abandonMissingFixture.target)), "utf8"),
      "已结束"
    )
  }, "abandon missing record");
  const abandonMissing = classifyTransition({
    repo: abandonMissingFixture.dir,
    baseSha: abandonMissingFixture.openBase,
    headSha: missingHead,
    line: "main"
  });
  assert.equal(abandonMissing.ok, false, JSON.stringify(abandonMissing));
  assert.ok(abandonMissing.errors.some((error) => /独立终止记录/.test(error)), JSON.stringify(abandonMissing.errors));
});

test("product and documentation transitions retain preview marker and reject reserved edits", (t) => {
  const fixture = openFixture(t);
  const productHead = commitFiles(fixture.dir, { "webui/server/active-change.ts": "export const active = true;\n" }, "active product");
  const product = classifyTransition({ repo: fixture.dir, baseSha: fixture.openBase, headSha: productHead, line: "main" });
  assert.equal(product.ok, true, JSON.stringify(product));
  assert.equal(product.category, "product");

  const docsFixture = openFixture(t);
  const docsHead = commitFiles(docsFixture.dir, { "docs/reviews/fixture-review.md": "# review\n" }, "ordinary docs");
  const docs = classifyTransition({ repo: docsFixture.dir, baseSha: docsFixture.openBase, headSha: docsHead, line: "main" });
  assert.equal(docs.ok, true, JSON.stringify(docs));
  assert.equal(docs.category, "docs-only");

  const noPreviewFixture = openFixture(t);
  const log = readFileSync(path.join(noPreviewFixture.dir, "CHANGELOG.md"), "utf8")
    .replace(PREVIEW_MARKER, "")
    .replace(`${PREVIEW_TEXT}。`, "");
  const noPreviewHead = commitFiles(noPreviewFixture.dir, {
    "CHANGELOG.md": log,
    "webui/server/active2.ts": "export const active2 = true;\n"
  }, "remove preview marker");
  const noPreview = classifyTransition({ repo: noPreviewFixture.dir, baseSha: noPreviewFixture.openBase, headSha: noPreviewHead, line: "main" });
  assert.equal(noPreview.ok, false, JSON.stringify(noPreview));
  assert.ok(noPreview.errors.some((error) => /预览标记/.test(error)), JSON.stringify(noPreview.errors));

  const ledgerFixture = openFixture(t);
  const ledgerHead = commitFiles(ledgerFixture.dir, {
    [ledgerFilePath(ledgerFixture.target)]: `${JSON.stringify({ ...JSON.parse(readFileSync(path.join(ledgerFixture.dir, ledgerFilePath(ledgerFixture.target)), "utf8")), notes: ["changed"] }, null, 2)}\n`
  }, "ledger edit during dev");
  const ledgerResult = classifyTransition({ repo: ledgerFixture.dir, baseSha: ledgerFixture.openBase, headSha: ledgerHead, line: "main" });
  assert.equal(ledgerResult.ok, false, JSON.stringify(ledgerResult));
});

test("maintenance line open works independently and only bumps same X.Y patch", (t) => {
  const line = `release/${REPO_VERSION.split(".").slice(0, 2).join(".")}`;
  const fixture = makeFixture(t, { line });
  const store = forkTempDir(t);
  const generated = openVersion({ repo: fixture.dir, target: fixture.target, line, base: fixture.base, storeDir: store });
  const bundle = JSON.parse(readFileSync(generated.path, "utf8"));
  const patchFile = path.join(store, "maintenance.patch");
  writeFileSync(patchFile, bundle.patch);
  git(fixture.dir, "apply", patchFile);
  git(fixture.dir, "add", "-A");
  git(fixture.dir, "commit", "-qm", "maintenance open");
  const head = git(fixture.dir, "rev-parse", "HEAD");
  const result = classifyTransition({ repo: fixture.dir, baseSha: fixture.base, headSha: head, line });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.category, "open");
  assert.ok(bundle.changedPaths.includes("CHANGELOG.md"));
});

test("version:open dry-run writes nothing; generate publishes complete bundle, reuses it and survives concurrency", async (t) => {
  const fixture = makeFixture(t, {
    extraFiles: {
      [`docs/releases/v${REPO_VERSION}-release-notes.md`]: `## ${REPO_VERSION}\n\nhistorical notes stay byte-identical\n`
    }
  });
  const store = forkTempDir(t);
  const dry = spawnSync(process.execPath, [
    VERSION_OPEN_SCRIPT, fixture.target, "--line", "main", "--base", fixture.base,
    "--repo", fixture.dir, "--store", store, "--dry-run"
  ], { encoding: "utf8" });
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(dry.stdout, /mode=dry-run/);
  assert.equal(git(fixture.dir, "status", "--porcelain"), "");
  assert.deepEqual(
    spawnSync("ls", ["-A", store], { encoding: "utf8" }).stdout.trim(),
    "",
    "dry-run must not write the store"
  );

  const first = spawnSync(process.execPath, [
    VERSION_OPEN_SCRIPT, fixture.target, "--line", "main", "--base", fixture.base,
    "--repo", fixture.dir, "--store", store
  ], { encoding: "utf8" });
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /reused=false wrote=true/);
  const pathMatch = /path=(.+)/.exec(first.stdout);
  assert.ok(pathMatch, first.stdout);
  const bundle = JSON.parse(readFileSync(pathMatch[1].trim(), "utf8"));
  assert.equal(bundle.schemaVersion, 1);
  assert.equal(bundle.patchSha256, sha256(bundle.patch));
  assert.equal(bundle.targetVersion, fixture.target);
  for (const rel of PRODUCT_VERSION_FILES) {
    assert.ok(bundle.changedPaths.includes(rel), `${rel} must be in the opening patch`);
  }
  assert.ok(bundle.changedPaths.includes("CHANGELOG.md"));
  assert.ok(bundle.changedPaths.includes(scopeFilePath(fixture.target)));
  assert.ok(bundle.changedPaths.includes(ledgerFilePath(fixture.target)));
  assert.ok(!bundle.changedPaths.some((rel) => /-release-notes\.md$/.test(rel)), "opening must not create formal release notes");
  assert.ok(!bundle.changedPaths.includes(`docs/releases/v${REPO_VERSION}-release-notes.md`), "historical release notes must stay unchanged");
  assert.ok(!bundle.patch.includes("historical notes stay byte-identical"));
  const second = spawnSync(process.execPath, [
    VERSION_OPEN_SCRIPT, fixture.target, "--line", "main", "--base", fixture.base,
    "--repo", fixture.dir, "--store", store
  ], { encoding: "utf8" });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.match(second.stdout, /reused=true wrote=false/);

  // Concurrent generation in two clean clones: one exclusive publish, other reuses.
  const cloneA = path.join(forkTempDir(t), "cloneA");
  const cloneB = path.join(forkTempDir(t), "cloneB");
  git(path.dirname(cloneA), "clone", "-q", fixture.dir, cloneA);
  git(path.dirname(cloneB), "clone", "-q", fixture.dir, cloneB);
  for (const clone of [cloneA, cloneB]) {
    git(clone, "update-ref", "refs/remotes/origin/main", fixture.base);
  }
  const concurrentStore = forkTempDir(t);
  const runAsync = (repo) => new Promise((resolve) => {
    const child = spawn(process.execPath, [
      VERSION_OPEN_SCRIPT, fixture.target, "--line", "main", "--base", fixture.base,
      "--repo", repo, "--store", concurrentStore
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("close", (code) => resolve({ code, output }));
  });
  const [raceA, raceB] = await Promise.all([runAsync(cloneA), runAsync(cloneB)]);
  assert.equal(raceA.code, 0, raceA.output);
  assert.equal(raceB.code, 0, raceB.output);
  const combined = raceA.output + raceB.output;
  assert.match(combined, /reused=false wrote=true/);
  assert.match(combined, /reused=true wrote=false/);
});

test("version:open recovery: corrupted/conflicting output stops, verify-applied detects partial and unknown edits", (t) => {
  const fixture = makeFixture(t);
  const store = forkTempDir(t);
  const dry = openVersion({ repo: fixture.dir, target: fixture.target, line: "main", base: fixture.base, storeDir: store, dryRun: true });
  writeFileSync(dry.path, "{broken json", "utf8");
  assert.throws(
    () => openVersion({ repo: fixture.dir, target: fixture.target, line: "main", base: fixture.base, storeDir: store }),
    /既有完整输出损坏/
  );
  assert.equal(readFileSync(dry.path, "utf8"), "{broken json");

  const freshStore = forkTempDir(t);
  const generated = openVersion({ repo: fixture.dir, target: fixture.target, line: "main", base: fixture.base, storeDir: freshStore });
  const bundle = JSON.parse(readFileSync(generated.path, "utf8"));
  const patchFile = path.join(freshStore, "open.patch");
  writeFileSync(patchFile, bundle.patch);
  git(fixture.dir, "apply", patchFile);
  const applied = verifyApplied({ repo: fixture.dir, line: "main", base: fixture.base });
  assert.equal(applied.ok, true);
  assert.equal(applied.zeroDiff, true);

  writeFixtureFiles(fixture.dir, { "docs/reviews/unexpected.md": "unexpected\n" });
  assert.throws(() => verifyApplied({ repo: fixture.dir, line: "main", base: fixture.base }), /未知编辑/);
  rmSync(path.join(fixture.dir, "docs/reviews/unexpected.md"));
  const versionPath = path.join(fixture.dir, "VERSION");
  const saved = readFileSync(versionPath, "utf8");
  writeFileSync(versionPath, `${REPO_VERSION}\n`);
  assert.throws(() => verifyApplied({ repo: fixture.dir, line: "main", base: fixture.base }), /部分应用/);
  writeFileSync(versionPath, saved);
  const cli = spawnSync(process.execPath, [
    VERSION_OPEN_SCRIPT, "--verify-applied", "--line", "main", "--base", fixture.base, "--repo", fixture.dir
  ], { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /zeroDiff=true/);
});

test("daily CI target check: PR merge candidate, push, protected baseline and shallow clone", (t) => {
  const fixture = makeFixture(t);
  const store = forkTempDir(t);
  const generated = openVersion({ repo: fixture.dir, target: fixture.target, line: "main", base: fixture.base, storeDir: store });
  const bundle = JSON.parse(readFileSync(generated.path, "utf8"));
  const patchFile = path.join(store, "open.patch");
  writeFileSync(patchFile, bundle.patch);
  git(fixture.dir, "apply", patchFile);
  git(fixture.dir, "add", "-A");
  git(fixture.dir, "commit", "-qm", "open");
  const openHead = git(fixture.dir, "rev-parse", "HEAD");

  // PR event requires the actual merge commit with base + branch tip parents.
  const merge = commitTreeMerge(fixture.dir, fixture.base, openHead);
  const prPayloadFile = path.join(forkTempDir(t), "pr.json");
  writeFileSync(prPayloadFile, JSON.stringify({
    pull_request: { base: { ref: "main", sha: fixture.base }, head: { sha: openHead } }
  }));
  const pr = spawnSync(process.execPath, [
    TARGET_CHECK_SCRIPT, "--repo", fixture.dir, "--event", "pull_request",
    "--event-json", prPayloadFile, "--merge-sha", merge
  ], { encoding: "utf8" });
  assert.equal(pr.status, 0, pr.stdout + pr.stderr);
  assert.match(pr.stdout, /category=open/);

  const notMerge = spawnSync(process.execPath, [
    TARGET_CHECK_SCRIPT, "--repo", fixture.dir, "--event", "pull_request",
    "--event-json", prPayloadFile, "--merge-sha", openHead
  ], { encoding: "utf8" });
  assert.notEqual(notMerge.status, 0);
  assert.match(notMerge.stderr, /实际合并提交/);

  // Baseline advanced on protected ref: reject and require rerun.
  git(fixture.dir, "update-ref", "refs/remotes/origin/main", openHead);
  const advanced = runTargetCheck({
    repo: fixture.dir,
    event: "pull_request",
    payload: { pull_request: { base: { ref: "main", sha: fixture.base }, head: { sha: openHead } } },
    mergeSha: merge
  });
  assert.equal(advanced.ok, false, JSON.stringify(advanced));
  assert.ok(advanced.errors.some((error) => /基线已前移/.test(error)), JSON.stringify(advanced.errors));

  // Push event compares before/after against the protected ref.
  const push = runTargetCheck({
    repo: fixture.dir,
    event: "push",
    payload: { ref: "refs/heads/main", before: fixture.base, after: openHead }
  });
  assert.equal(push.ok, true, JSON.stringify(push));
  const rewrite = runTargetCheck({
    repo: fixture.dir,
    event: "push",
    payload: { ref: "refs/heads/main", before: openHead, after: fixture.base }
  });
  assert.equal(rewrite.ok, false, JSON.stringify(rewrite));
  const zeroBefore = runTargetCheck({
    repo: fixture.dir,
    event: "push",
    payload: { ref: "refs/heads/main", before: "0".repeat(40), after: openHead }
  });
  assert.equal(zeroBefore.ok, false, JSON.stringify(zeroBefore));

  // Shallow clone is rejected.
  const shallowDir = path.join(forkTempDir(t), "shallow");
  const clone = spawnSync("git", ["clone", "-q", "--depth", "1", `file://${fixture.dir}`, shallowDir], { encoding: "utf8" });
  assert.equal(clone.status, 0, clone.stderr);
  const shallow = runTargetCheck({ repo: shallowDir, event: "schedule", payload: {}, headSha: openHead });
  assert.equal(shallow.ok, false, JSON.stringify(shallow));
  assert.ok(shallow.errors.some((error) => /浅克隆/.test(error)), JSON.stringify(shallow.errors));
});

test("daily CI target check: schedule/manual verify state only; unconnected line warns and keeps old projection check", (t) => {
  const open = openFixture(t);
  const schedule = runTargetCheck({ repo: open.dir, event: "schedule", payload: {}, headSha: open.openBase });
  assert.equal(schedule.ok, true, JSON.stringify(schedule));
  assert.equal(schedule.category, "state-only");

  const brokenLog = readFileSync(path.join(open.dir, "CHANGELOG.md"), "utf8")
    .replace(PREVIEW_MARKER, "")
    .replace(`${PREVIEW_TEXT}。`, "");
  const brokenHead = commitFiles(open.dir, { "CHANGELOG.md": brokenLog }, "state missing preview");
  const broken = runTargetCheck({ repo: open.dir, event: "workflow_dispatch", payload: {}, headSha: brokenHead });
  assert.equal(broken.ok, false, JSON.stringify(broken));
  assert.ok(broken.errors.some((error) => /预览标记/.test(error)), JSON.stringify(broken.errors));

  const unconnected = makeFixture(t, { scope: null });
  const docsHead = commitFiles(unconnected.dir, { "docs/reviews/unconnected.md": "# docs\n" }, "docs on unconnected line");
  const merge = commitTreeMerge(unconnected.dir, unconnected.base, docsHead);
  const result = runTargetCheck({
    repo: unconnected.dir,
    event: "pull_request",
    payload: { pull_request: { base: { ref: "main", sha: unconnected.base }, head: { sha: docsHead } } },
    mergeSha: merge
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.warnings.some((warning) => warning.includes("未接入")), JSON.stringify(result.warnings));
  assert.equal(result.category, "unconnected");
});

test("daily CI target check rejects global-like rule bypass: only active developing product changes allowed", (t) => {
  const open = openFixture(t);
  const docs = commitFiles(open.dir, { "docs/reviews/bypass.md": "# docs\n" }, "docs");
  const merge = commitTreeMerge(open.dir, open.openBase, docs);
  const pr = runTargetCheck({
    repo: open.dir,
    event: "pull_request",
    payload: { pull_request: { base: { ref: "main", sha: open.openBase }, head: { sha: docs } } },
    mergeSha: merge
  });
  assert.equal(pr.ok, true, JSON.stringify(pr));
  assert.equal(pr.category, "docs-only");

  const versionOnly = commitFiles(open.dir, { VERSION: `${NEXT_VERSION}1\n` }, "version mismatch only");
  const state = validateStateAtCommit(createGitTree(open.dir, versionOnly), { line: "main" });
  assert.equal(state.ok, false, JSON.stringify(state));
});

function fixtureVersion(fixture) {
  return readFileSync(path.join(fixture.dir, "VERSION"), "utf8").trim();
}
