import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  APPROVAL_ENV,
  CHECKER_PATHS,
  RELEASE_ACTIONS,
  classifyRelease,
  computeTrustedDigests,
  validateApprovalDocument,
  verifyReleaseApproval
} from "./release-admission.mjs";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "release-admission.mjs");
const REPOSITORY = "Forrest219/project-lucy";
const PRODUCT_VERSION = "0.45.0";
const COMMIT = "a".repeat(40);
const OTHER_COMMIT = "b".repeat(40);
const ONBOARDING = "c".repeat(40);
const TAG_OBJECT = "d".repeat(40);
const NOW = "2026-12-27T12:00:00Z";
const RUN_CREATED_AT = "2026-12-27T08:00:00Z";
const RUN_DATE = "20261227";
const MANUAL_TARGET = `customer-amd64-${PRODUCT_VERSION}-${RUN_DATE}-${COMMIT.slice(0, 7)}`;
const FORMAL_TARGET = `v${PRODUCT_VERSION}`;

function fixture(options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-admission-"));
  const files = {
    "scripts/release/version-projection.mjs": "// fixture projection",
    "scripts/release/version-target-governance.mjs": "// fixture governance",
    VERSION: `${PRODUCT_VERSION}\n`,
    ".github/workflows/lucy-release.yml": "name: lucy-release fixture\n",
    "scripts/release/release-admission.mjs": "// fixture checker admission\n",
    "scripts/release/release-build-proof.mjs": "// fixture checker proof\n",
    [`docs/releases/v${PRODUCT_VERSION}-scope.md`]: `# v${PRODUCT_VERSION} scope\n\n| 元数据 | 内容 |\n|---|---|\n| 开发目标线 | main |\n| 开发目标版本 | ${PRODUCT_VERSION} |\n| 目标状态 | 切版中 |\n`,
    [`docs/releases/v${PRODUCT_VERSION}.json`]: JSON.stringify({
      productVersion: PRODUCT_VERSION,
      releaseTag: FORMAL_TARGET,
      commit: "PENDING"
    }),
    "CHANGELOG.md": `# Changelog\n\n---\n\n## ${PRODUCT_VERSION}\n\n- entry\n\n---\n`,
    [`docs/releases/v${PRODUCT_VERSION}-release-notes.md`]: `## ${PRODUCT_VERSION}\n\n- entry\n`,
    ...(options.files ?? {})
  };
  for (const [relativePath, content] of Object.entries(files)) {
    if (content === undefined) continue;
    const full = path.join(dir, relativePath);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  const digests = computeTrustedDigests(dir);
  const lineRecord = {
    repository: REPOSITORY,
    line: "main",
    onboardingCommit: ONBOARDING,
    workflowSha256: digests.workflowSha256,
    checkerSha256: digests.checkerSha256,
    allowedSources: ["refs/heads/main"],
    ...(options.line ?? {})
  };
  const approvalRecord = {
    approvalId: "approval-1",
    repository: REPOSITORY,
    line: "main",
    version: PRODUCT_VERSION,
    commit: COMMIT,
    action: RELEASE_ACTIONS.formal,
    targetName: FORMAL_TARGET,
    validFrom: "2026-12-27T00:00:00Z",
    expiresAt: "2026-12-28T00:00:00Z",
    revoked: false,
    ...(options.approval ?? {})
  };
  const document = {
    schemaVersion: 1,
    lines: options.lines ?? [lineRecord],
    approvals: options.approvals ?? [approvalRecord]
  };
  const records = JSON.stringify(document);
  const git = {
    head: () => options.head ?? COMMIT,
    isClean: () => options.clean ?? true,
    isAncestor: () => options.ancestor ?? true,
    tagInfo: () => options.tag ?? { exists: false, objectType: null, objectSha: null, commit: null },
    ...(options.git ?? {})
  };
  return { dir, digests, lineRecord, approvalRecord, document, records, git };
}

function formalContext(f, overrides = {}) {
  return {
    repository: REPOSITORY,
    eventName: "push",
    ref: `refs/tags/${FORMAL_TARGET}`,
    refType: "tag",
    sha: COMMIT,
    mode: "",
    releaseTagInput: "",
    runCreatedAt: RUN_CREATED_AT,
    repoRoot: f.dir,
    approvalRecords: f.records,
    now: NOW,
    git: f.git,
    ...overrides
  };
}

function formalFixture(options = {}) {
  const f = fixture({
    ...options,
    tag: options.tag ?? { exists: true, objectType: "tag", objectSha: TAG_OBJECT, commit: COMMIT }
  });
  return f;
}

function manualFixture(options = {}) {
  return fixture({
    ...options,
    approval: {
      action: RELEASE_ACTIONS.candidate,
      targetName: MANUAL_TARGET,
      ...(options.approval ?? {})
    },
    tag: options.tag ?? { exists: false, objectType: null, objectSha: null, commit: null }
  });
}

function manualContext(f, overrides = {}) {
  return {
    repository: REPOSITORY,
    eventName: "workflow_dispatch",
    ref: "refs/heads/main",
    refType: "branch",
    sha: COMMIT,
    mode: RELEASE_ACTIONS.candidate,
    releaseTagInput: "",
    runCreatedAt: RUN_CREATED_AT,
    repoRoot: f.dir,
    approvalRecords: f.records,
    now: NOW,
    git: f.git,
    ...overrides
  };
}

test("approval records are loaded only from the protected source and malformed docs reject", () => {
  assert.throws(() => validateApprovalDocument(undefined), /protected release approval records are missing/);
  assert.throws(() => validateApprovalDocument(""), /protected release approval records are missing/);
  assert.throws(() => validateApprovalDocument("{not json"), /not valid JSON/);
  const f = fixture();
  assert.deepEqual(validateApprovalDocument(f.records), f.document);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, schemaVersion: 2 })), /schemaVersion must be 1/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, extra: 1 })), /exactly these fields/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, lines: [f.lineRecord, f.lineRecord] })), /duplicates/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, approvals: [f.approvalRecord, { ...f.approvalRecord, commit: OTHER_COMMIT }] })), /approvalId is duplicated/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, approvals: [{ ...f.approvalRecord, action: "tag" }] })), /action must be/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, approvals: [{ ...f.approvalRecord, commit: "short" }] })), /commit is invalid/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, approvals: [{ ...f.approvalRecord, validFrom: "yesterday" }] })), /validFrom/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, approvals: [{ ...f.approvalRecord, validFrom: "2026-12-29T00:00:00Z" }] })), /validity window is inverted/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, approvals: [{ ...f.approvalRecord, revoked: "no" }] })), /revoked must be a boolean/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, lines: [{ ...f.lineRecord, line: "feature/x" }] })), /line must be main or release/);
  assert.throws(() => validateApprovalDocument(JSON.stringify({ ...f.document, lines: [{ ...f.lineRecord, allowedSources: ["main"] }] })), /allowedSources/);
});

test("trusted digests cover the loaded workflow and checker files", () => {
  const f = fixture();
  assert.match(f.digests.workflowSha256, /^[0-9a-f]{64}$/);
  assert.match(f.digests.checkerSha256, /^[0-9a-f]{64}$/);
  const result = spawnSync(process.execPath, [SCRIPT, "digests", "--repo-root", f.dir], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.workflowSha256, f.digests.workflowSha256);
  assert.equal(output.checkerSha256, f.digests.checkerSha256);
});

test("formal release cannot use an undeclared, ended or developing target", () => {
  for (const status of ["待开线", "已结束", "开发中"]) {
    const f = formalFixture();
    const file = path.join(f.dir, `docs/releases/v${PRODUCT_VERSION}-scope.md`);
    writeFileSync(file, readFileSync(file, "utf8").replace("切版中", status));
    assert.throws(() => classifyRelease(formalContext(f)), /active target|切版中/);
  }
});

test("formal release tag is admitted only for its protected annotated tag and approval", () => {
  const f = formalFixture();
  const result = classifyRelease(formalContext(f));
  assert.equal(result.route, "formal-release");
  assert.equal(result.allowedWrite, true);
  assert.equal(result.readOnly, false);
  assert.equal(result.productVersion, PRODUCT_VERSION);
  assert.equal(result.gitSha, COMMIT);
  assert.equal(result.purpose, "formal-release");
  assert.equal(result.line, "main");
  assert.equal(result.targetName, FORMAL_TARGET);
  assert.equal(result.approvalId, "approval-1");
  assert.equal(result.candidateTag, `candidate-amd64-${PRODUCT_VERSION}-${RUN_DATE}-${COMMIT.slice(0, 7)}`);
  assert.equal(result.runDate, RUN_DATE);
});

test("formal release rejects missing, revoked, expired, ambiguous, mismatched or unonboarded records", () => {
  const cases = [
    [formalFixture(), formalContext(formalFixture(), { approvalRecords: undefined }), /approval records are missing/],
    [formalFixture({ approval: { revoked: true } }), null, /revoked/],
    [formalFixture({ approval: { expiresAt: "2026-12-27T11:00:00Z" } }), null, /expired/],
    [formalFixture({ approval: { validFrom: "2026-12-27T13:00:00Z" } }), null, /not valid before/],
    [formalFixture({ approval: { targetName: "v0.44.2" } }), null, /binds target/],
    [formalFixture({ approval: { version: "0.44.2" } }), null, /binds version/],
    [formalFixture({ approval: { repository: "Other/repo" } }), null, /no protected approval record/],
    [formalFixture({ lines: [] }), null, /not onboarded/],
    [formalFixture({ approval: { line: "release/0.44" }, line: { line: "release/0.44" } }), null, /line release\/0\.44 does not match product version/],
    [formalFixture({ ancestor: false }), null, /does not include onboarding baseline/],
    [formalFixture({ line: { workflowSha256: "0".repeat(64) } }), null, /workflow digest/],
    [formalFixture({ line: { checkerSha256: "0".repeat(64) } }), null, /checker digest/],
    [formalFixture({ clean: false }), null, /dirty/],
    [formalFixture({ tag: { exists: true, objectType: "commit", objectSha: COMMIT, commit: COMMIT } }), null, /annotated tag/],
    [formalFixture({ tag: { exists: false, objectType: null, objectSha: null, commit: null } }), null, /does not exist/],
    [formalFixture({ tag: { exists: true, objectType: "tag", objectSha: TAG_OBJECT, commit: OTHER_COMMIT } }), null, /does not match tag/],
    [formalFixture({ files: { VERSION: "0.44.2\n" } }), null, /VERSION=0\.44\.2 does not match/],
    [formalFixture(), formalContext(formalFixture(), { now: "not-a-time" }), /approval.*(not valid|expired)|invalid/],
    [formalFixture({
      approvals: [
        { ...fixture().approvalRecord, approvalId: "a1", targetName: FORMAL_TARGET },
        { ...fixture().approvalRecord, approvalId: "a2", targetName: FORMAL_TARGET }
      ]
    }), null, /ambiguous/]
  ];
  for (const [f, context, pattern] of cases) {
    assert.throws(() => classifyRelease(context ?? formalContext(f)), pattern);
  }
});

test("formal release verifies cutover readiness (scope, ledger, notes and no preview marker)", () => {
  const previewChangelog = `# Changelog\n\n---\n\n## ${PRODUCT_VERSION}\n\n<!-- lucy:preview -->\n\n- entry\n\n---\n`;
  const files = [
    [{ [`docs/releases/v${PRODUCT_VERSION}-scope.md`]: undefined }, /missing scope file/],
    [{ [`docs/releases/v${PRODUCT_VERSION}.json`]: undefined }, /missing release ledger/],
    [{ [`docs/releases/v${PRODUCT_VERSION}-release-notes.md`]: undefined }, /missing release notes/],
    [{ "CHANGELOG.md": previewChangelog, [`docs/releases/v${PRODUCT_VERSION}-release-notes.md`]: `## ${PRODUCT_VERSION}\n\n<!-- lucy:preview -->\n\n- entry\n` }, /preview placeholder/],
    [{ "CHANGELOG.md": `# Changelog\n\n---\n\n## 0.44.2\n\n- old\n` }, /exactly one ## 0\.45\.0 section/],
    [{ [`docs/releases/v${PRODUCT_VERSION}.json`]: JSON.stringify({ productVersion: PRODUCT_VERSION, releaseTag: FORMAL_TARGET, commit: OTHER_COMMIT }) }, /does not match the release commit/]
  ];
  for (const [override, pattern] of files) {
    const f = formalFixture({ files: override });
    assert.throws(() => classifyRelease(formalContext(f)), pattern);
  }
});

test("manual customer-candidate derives the UTC start-date target and checks protected branch, commit and approval", () => {
  const f = manualFixture();
  const result = classifyRelease(manualContext(f));
  assert.equal(result.route, "customer-candidate");
  assert.equal(result.allowedWrite, true);
  assert.equal(result.productVersion, PRODUCT_VERSION);
  assert.equal(result.gitSha, COMMIT);
  assert.equal(result.purpose, "customer-candidate");
  assert.equal(result.line, "main");
  assert.equal(result.targetName, MANUAL_TARGET);
  assert.equal(result.approvalId, "approval-1");
  assert.equal(result.runDate, RUN_DATE);
  assert.equal(result.candidateTag, `candidate-amd64-${PRODUCT_VERSION}-${RUN_DATE}-${COMMIT.slice(0, 7)}`);

  assert.equal(classifyRelease(manualContext(f, { releaseTagInput: MANUAL_TARGET })).targetName, MANUAL_TARGET);
  // Retry of the same run keeps the original controlled-start UTC date even if the calendar day rolled.
  const nextDay = "20261228";
  const nextTarget = `customer-amd64-${PRODUCT_VERSION}-${nextDay}-${COMMIT.slice(0, 7)}`;
  const nextDayFixture = manualFixture({
    approval: { targetName: nextTarget }
  });
  assert.equal(classifyRelease(manualContext(nextDayFixture, { runCreatedAt: "2026-12-28T00:00:00Z" })).targetName, nextTarget);
  assert.equal(classifyRelease(manualContext(nextDayFixture, {
    runCreatedAt: "2026-12-28T00:00:00Z",
    releaseTagInput: nextTarget
  })).targetName, nextTarget);
});

test("manual customer-candidate rejects wrong ref, source, approval, target, date, SHA and inactive version", () => {
  const f = manualFixture();
  const formalOnly = fixture({
    approval: { action: RELEASE_ACTIONS.formal, targetName: FORMAL_TARGET },
    tag: { exists: false, objectType: null, objectSha: null, commit: null }
  });
  const inactive = manualFixture({
    files: {
      [`docs/releases/v${PRODUCT_VERSION}.json`]: JSON.stringify({
        productVersion: PRODUCT_VERSION,
        releaseTag: FORMAL_TARGET,
        commit: COMMIT
      })
    }
  });
  const cases = [
    [manualContext(f, { ref: `refs/tags/${FORMAL_TARGET}`, refType: "tag" }), /protected branch, not a tag ref/],
    [manualContext(f, { ref: "refs/heads/feature/x" }), /not an approved source/],
    [manualContext(f, { sha: OTHER_COMMIT }), /does not match checked-out commit/],
    [manualContext(f, { sha: "short" }), /SHA is missing or invalid/],
    [manualContext(f, { approvalRecords: undefined }), /approval records are missing/],
    [manualContext(formalOnly), /no protected approval record/],
    [manualContext(f, { runCreatedAt: "" }), /controlled task start timestamp/],
    [manualContext(f, { runCreatedAt: "not-a-time" }), /controlled task start timestamp/],
    [manualContext(manualFixture({ approval: { targetName: `customer-amd64-${PRODUCT_VERSION}-20261226-${COMMIT.slice(0, 7)}` } })), /binds target/],
    [manualContext(manualFixture({ approval: { line: "release/0.44" }, line: { line: "release/0.44" } })), /line release\/0\.44 does not match product version/],
    [manualContext(f, { releaseTagInput: "1" }), /bare number/],
    [manualContext(f, { releaseTagInput: FORMAL_TARGET }), /formal release name/],
    [manualContext(f, { releaseTagInput: `customer-multiarch-${PRODUCT_VERSION}-${RUN_DATE}-${COMMIT.slice(0, 7)}` }), /cross-platform/],
    [manualContext(f, { releaseTagInput: `refs/tags/${FORMAL_TARGET}` }), /tag ref/],
    [manualContext(f, { releaseTagInput: `customer-amd64-${PRODUCT_VERSION}-20261226-${COMMIT.slice(0, 7)}` }), /wrong date or SHA/],
    [manualContext(f, { releaseTagInput: `customer-amd64-${PRODUCT_VERSION}-${RUN_DATE}-${OTHER_COMMIT.slice(0, 7)}` }), /wrong date or SHA/],
    [manualContext(f, { releaseTagInput: `customer-amd64-${PRODUCT_VERSION}-${RUN_DATE}-${COMMIT.slice(0, 8)}` }), /must equal/],
    [manualContext(inactive), /active \(PENDING\) version/]
  ];
  for (const [context, pattern] of cases) {
    assert.throws(() => classifyRelease(context), pattern);
  }
  // Dirty controlled source and missing onboarding ancestry reject before any target is issued.
  const dirty = manualFixture({ clean: false });
  assert.throws(() => classifyRelease(manualContext(dirty)), /dirty/);
  const notAncestor = manualFixture({ ancestor: false });
  assert.throws(() => classifyRelease(manualContext(notAncestor)), /does not include onboarding baseline/);
  const digestMismatch = manualFixture({ line: { checkerSha256: "0".repeat(64) } });
  assert.throws(() => classifyRelease(manualContext(digestMismatch)), /checker digest/);
  const tagged = manualFixture({ tag: { exists: true, objectType: "tag", objectSha: TAG_OBJECT, commit: COMMIT } });
  assert.throws(() => classifyRelease(manualContext(tagged)), /formal tag v0\.45\.0 already exists/);
});

test("read-only routes never grant writes on diagnostics, ktx-compat, rc tags or unknown inputs", () => {
  const f = fixture();
  for (const mode of ["diagnostics", "ktx-compat"]) {
    const result = classifyRelease({
      repository: REPOSITORY,
      eventName: "workflow_dispatch",
      ref: "refs/tags/v0.45.0-rc.2",
      refType: "tag",
      sha: COMMIT,
      mode,
      releaseTagInput: FORMAL_TARGET,
      runCreatedAt: RUN_CREATED_AT,
      repoRoot: f.dir,
      approvalRecords: undefined,
      now: NOW,
      git: f.git
    });
    assert.equal(result.route, "diagnostic");
    assert.equal(result.allowedWrite, false);
    assert.equal(result.readOnly, true);
    assert.equal(result.purpose, mode);
    assert.equal(result.targetName, null);
    assert.equal(result.approvalId, null);
  }
  const rc = classifyRelease({
    repository: REPOSITORY,
    eventName: "push",
    ref: "refs/tags/v0.45.0-rc.2",
    refType: "tag",
    sha: COMMIT,
    repoRoot: f.dir,
    approvalRecords: undefined,
    now: NOW,
    git: f.git
  });
  assert.equal(rc.route, "preview-ref");
  assert.equal(rc.allowedWrite, false);
  assert.equal(rc.readOnly, true);
  assert.equal(rc.productVersion, PRODUCT_VERSION);
  for (const tag of ["v0.45.0-rc.0", "v0.45.0-rc.01", "v0.45.0-rc.abc", "v1.2", "vfoo", "v0.45.0-beta.1"]) {
    const result = classifyRelease({
      repository: REPOSITORY,
      eventName: "push",
      ref: `refs/tags/${tag}`,
      refType: "tag",
      sha: COMMIT,
      repoRoot: f.dir,
      approvalRecords: undefined,
      now: NOW,
      git: f.git
    });
    assert.equal(result.route, "rejected", tag);
    assert.equal(result.allowedWrite, false, tag);
  }
  for (const event of [
    { eventName: "push", ref: "refs/heads/main", refType: "branch" },
    { eventName: "pull_request", ref: "refs/pull/1/merge", refType: "branch" },
    { eventName: "schedule", ref: "refs/heads/main", refType: "branch" }
  ]) {
    const result = classifyRelease({
      repository: REPOSITORY,
      sha: COMMIT,
      repoRoot: f.dir,
      approvalRecords: undefined,
      now: NOW,
      git: f.git,
      ...event
    });
    assert.equal(result.route, "rejected");
    assert.equal(result.allowedWrite, false);
  }
  assert.throws(() => classifyRelease({
    repository: REPOSITORY,
    eventName: "workflow_dispatch",
    ref: "refs/heads/main",
    refType: "branch",
    sha: COMMIT,
    mode: "release",
    repoRoot: f.dir,
    approvalRecords: undefined,
    now: NOW,
    git: f.git
  }), /unknown workflow_dispatch mode/);
});

test("write jobs can independently re-verify the exact protected approval and tag", () => {
  const f = formalFixture();
  const formal = verifyReleaseApproval({
    repository: REPOSITORY,
    action: RELEASE_ACTIONS.formal,
    version: PRODUCT_VERSION,
    commit: COMMIT,
    line: "main",
    targetName: FORMAL_TARGET,
    tag: FORMAL_TARGET,
    repoRoot: f.dir,
    approvalRecords: f.records,
    now: NOW,
    git: f.git
  });
  assert.equal(formal.ok, true);
  assert.equal(formal.approvalId, "approval-1");

  const base = {
    repository: REPOSITORY,
    action: RELEASE_ACTIONS.formal,
    version: PRODUCT_VERSION,
    commit: COMMIT,
    line: "main",
    targetName: FORMAL_TARGET,
    tag: FORMAL_TARGET,
    repoRoot: f.dir,
    approvalRecords: f.records,
    now: NOW,
    git: f.git
  };
  assert.throws(() => verifyReleaseApproval({ ...base, approvalRecords: undefined }), /approval records are missing/);
  assert.throws(() => verifyReleaseApproval({ ...base, tag: "" }), /requires the annotated tag name/);
  assert.throws(() => verifyReleaseApproval({ ...base, targetName: "v0.44.2" }), /formal release target must be/);
  assert.throws(() => verifyReleaseApproval({ ...base, commit: OTHER_COMMIT }), /checked-out commit|no protected approval/);
  assert.throws(() => verifyReleaseApproval({ ...base, now: "2026-12-29T00:00:00Z" }), /expired/);
  assert.throws(() => verifyReleaseApproval({
    ...base,
    git: { ...f.git, tagInfo: () => ({ exists: true, objectType: "commit", objectSha: COMMIT, commit: COMMIT }) }
  }), /annotated/);
  assert.throws(() => verifyReleaseApproval({
    ...base,
    git: { ...f.git, tagInfo: () => ({ exists: true, objectType: "tag", objectSha: TAG_OBJECT, commit: OTHER_COMMIT }) }
  }), /does not point at approved commit/);

  const m = manualFixture();
  const manual = verifyReleaseApproval({
    repository: REPOSITORY,
    action: RELEASE_ACTIONS.candidate,
    version: PRODUCT_VERSION,
    commit: COMMIT,
    line: "main",
    targetName: MANUAL_TARGET,
    repoRoot: m.dir,
    approvalRecords: m.records,
    now: NOW,
    git: m.git
  });
  assert.equal(manual.ok, true);
  assert.equal(manual.targetName, MANUAL_TARGET);
  assert.throws(() => verifyReleaseApproval({
    repository: REPOSITORY,
    action: RELEASE_ACTIONS.candidate,
    version: PRODUCT_VERSION,
    commit: COMMIT,
    line: "main",
    targetName: `customer-amd64-${PRODUCT_VERSION}-20261226-${COMMIT.slice(0, 7)}`,
    repoRoot: m.dir,
    approvalRecords: m.records,
    now: NOW,
    git: m.git
  }), /binds target/);
});

test("CLI requires the protected environment and rejects approval-file or unknown flags", () => {
  const f = fixture();
  const digest = spawnSync(process.execPath, [SCRIPT, "digests", "--repo-root", f.dir], { encoding: "utf8" });
  assert.equal(digest.status, 0, digest.stderr);
  assert.equal(JSON.parse(digest.stdout).checkerSha256, f.digests.checkerSha256);

  const unknown = spawnSync(process.execPath, [SCRIPT, "classify", "--approval-file", "approvals.json"], { encoding: "utf8" });
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /unknown option --approval-file/);

  const missing = spawnSync(process.execPath, [
    SCRIPT, "classify",
    "--repository", REPOSITORY,
    "--event", "workflow_dispatch",
    "--ref", "refs/heads/main",
    "--ref-type", "branch",
    "--sha", COMMIT,
    "--mode", "customer-candidate",
    "--run-created-at", RUN_CREATED_AT,
    "--repo-root", f.dir,
    "--now", NOW
  ], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, [APPROVAL_ENV]: "" }
  });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /approval records are missing|approval record/);
});
