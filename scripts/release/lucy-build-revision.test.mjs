import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertBuildSourceUnchanged,
  buildIdentityFileContents,
  collectBuildSource,
  loadClientRevision,
  loadRuntimeRevision,
  parseBuildDirtyFlag,
  parseProductVersion,
  parseReleaseChannel,
  parseStampText,
  resolveOrdinaryBuildSource,
  revisionFromBuildArgs,
  verifyBuildInputs,
  writeBuildIdentityFiles
} from "./lucy-build-revision.mjs";
import {
  buildReceiptFromInspect,
  createBuildReceipt,
  runReceiptCli,
  validateBuildReceipt
} from "./lucy-build-receipt.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(ROOT, "scripts/release/lucy-build-revision.mjs");
const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);

test("stamp text accepts a full sha, a dirty sha, and unknown", () => {
  assert.deepEqual(parseStampText(`${SHA}\n`), { gitSha: SHA, gitDirty: false });
  assert.deepEqual(parseStampText(`${SHA}-dirty`), { gitSha: SHA, gitDirty: true });
  assert.deepEqual(parseStampText("unknown\n"), { gitSha: "unknown", gitDirty: false });
  assert.equal(parseStampText("v0.2.0"), null);
  assert.equal(parseStampText(`${SHA.toUpperCase()}\n`), null);
});

test("build args never invent a sha", () => {
  assert.deepEqual(revisionFromBuildArgs("", "1"), { gitSha: "unknown", gitDirty: false });
  assert.deepEqual(revisionFromBuildArgs("deadbeef", "1"), { gitSha: "unknown", gitDirty: false });
  assert.deepEqual(revisionFromBuildArgs(SHA, "1"), { gitSha: SHA, gitDirty: true });
  assert.deepEqual(revisionFromBuildArgs(SHA, "true"), { gitSha: SHA, gitDirty: false });
});

test("runtime stamp is final and ignores LUCY_GIT_SHA", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-rev-"));
  const stampPath = path.join(dir, "BUILD_REVISION");
  const previous = process.env.LUCY_GIT_SHA;
  process.env.LUCY_GIT_SHA = OTHER;
  try {
    writeFileSync(stampPath, `${SHA}-dirty\n`);
    assert.deepEqual(loadRuntimeRevision({ stampPath, repoRoot: ROOT }), { gitSha: SHA, gitDirty: true });

    writeFileSync(stampPath, "not-a-commit\n");
    assert.deepEqual(loadRuntimeRevision({ stampPath, repoRoot: ROOT }), { gitSha: "unknown", gitDirty: false });
  } finally {
    if (previous === undefined) delete process.env.LUCY_GIT_SHA;
    else process.env.LUCY_GIT_SHA = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runtime without a stamp uses the Lucy checkout, not LUCY_GIT_SHA", () => {
  const previous = process.env.LUCY_GIT_SHA;
  process.env.LUCY_GIT_SHA = OTHER;
  try {
    const revision = loadRuntimeRevision({
      stampPath: path.join(tmpdir(), "lucy-rev-missing-stamp"),
      repoRoot: ROOT
    });
    assert.match(revision.gitSha, /^[0-9a-f]{40}$/);
    assert.notEqual(revision.gitSha, OTHER);
  } finally {
    if (previous === undefined) delete process.env.LUCY_GIT_SHA;
    else process.env.LUCY_GIT_SHA = previous;
  }
});

test("client build prefers the checkout over a build arg", () => {
  const previousSha = process.env.LUCY_GIT_SHA;
  const previousDirty = process.env.LUCY_GIT_DIRTY;
  process.env.LUCY_GIT_SHA = OTHER;
  process.env.LUCY_GIT_DIRTY = "1";
  try {
    const revision = loadClientRevision({
      stampPath: path.join(tmpdir(), "lucy-rev-missing-stamp"),
      repoRoot: ROOT
    });
    assert.notEqual(revision.gitSha, OTHER);
    assert.match(revision.gitSha, /^[0-9a-f]{40}$/);
  } finally {
    if (previousSha === undefined) delete process.env.LUCY_GIT_SHA;
    else process.env.LUCY_GIT_SHA = previousSha;
    if (previousDirty === undefined) delete process.env.LUCY_GIT_DIRTY;
    else process.env.LUCY_GIT_DIRTY = previousDirty;
  }
});

test("client build uses a valid build arg only when no checkout and no stamp exist", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-rev-empty-"));
  const previousSha = process.env.LUCY_GIT_SHA;
  const previousDirty = process.env.LUCY_GIT_DIRTY;
  process.env.LUCY_GIT_SHA = SHA;
  process.env.LUCY_GIT_DIRTY = "1";
  try {
    assert.deepEqual(
      loadClientRevision({ stampPath: path.join(dir, "missing"), repoRoot: dir }),
      { gitSha: SHA, gitDirty: true }
    );
  } finally {
    if (previousSha === undefined) delete process.env.LUCY_GIT_SHA;
    else process.env.LUCY_GIT_SHA = previousSha;
    if (previousDirty === undefined) delete process.env.LUCY_GIT_DIRTY;
    else process.env.LUCY_GIT_DIRTY = previousDirty;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stamp writer records the build arg and rejects a fake sha", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-rev-write-"));
  const out = path.join(dir, "BUILD_REVISION");
  try {
    const ok = spawnSync(process.execPath, [SCRIPT, out], {
      env: { ...process.env, LUCY_GIT_SHA: SHA, LUCY_GIT_DIRTY: "1" },
      encoding: "utf8"
    });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(readFileSync(out, "utf8"), `${SHA}-dirty\n`);

    const bad = spawnSync(process.execPath, [SCRIPT, out], {
      env: { ...process.env, LUCY_GIT_SHA: "0.2.0", LUCY_GIT_DIRTY: "0" },
      encoding: "utf8"
    });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /40 lowercase hex/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stamp writer refuses an empty LUCY_GIT_SHA instead of writing unknown", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-rev-empty-sha-"));
  const out = path.join(dir, "BUILD_REVISION");
  try {
    const empty = spawnSync(process.execPath, [SCRIPT, out], {
      env: { ...process.env, LUCY_GIT_SHA: "", LUCY_GIT_DIRTY: "0" },
      encoding: "utf8"
    });
    assert.notEqual(empty.status, 0);
    assert.match(empty.stderr, /LUCY_GIT_SHA/);
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("health uses the runtime revision helper and does not read LUCY_GIT_SHA", () => {
  const src = readFileSync(path.join(ROOT, "webui/server/index.ts"), "utf8");
  assert.match(src, /resolveLucyIdentity\(\{/);
  const identity = readFileSync(path.join(ROOT, "webui/server/lucy-version.ts"), "utf8");
  assert.match(identity, /loadRuntimeRevision\(\{/);
  assert.doesNotMatch(identity, /process\.env\.LUCY_GIT_SHA/);
  assert.equal(/process\.env\.LUCY_GIT_SHA/.test(src), false);
});

test("runtime resolver source does not read LUCY_GIT_SHA", () => {
  const src = readFileSync(SCRIPT, "utf8");
  const start = src.indexOf("export function loadRuntimeRevision");
  const end = src.indexOf("export function loadClientRevision");
  assert.ok(start !== -1 && end > start);
  assert.equal(src.slice(start, end).includes("LUCY_GIT_SHA"), false);
});

test("strict build input parsers reject coercion and invalid raw values", () => {
  assert.equal(parseProductVersion("0.45.0"), "0.45.0");
  assert.equal(parseProductVersion("0.0.0"), "0.0.0");
  for (const bad of ["v0.45.0", "01.2.3", "1.2", "1.2.3.4", " 0.45.0", "0.45.0\n", "", null, 123]) {
    assert.throws(() => parseProductVersion(bad), /numeric X\.Y\.Z/, JSON.stringify(bad));
  }
  assert.equal(parseReleaseChannel("preview"), "preview");
  assert.equal(parseReleaseChannel("unknown"), "unknown");
  for (const bad of ["Preview", "stable", "", " preview", "preview ", null]) {
    assert.throws(() => parseReleaseChannel(bad), /preview, unknown/, JSON.stringify(bad));
  }
  assert.equal(parseBuildDirtyFlag("0"), "0");
  assert.equal(parseBuildDirtyFlag("1"), "1");
  for (const bad of ["", "true", "2", " 1", "0\n", 1, null, undefined]) {
    assert.throws(() => parseBuildDirtyFlag(bad), /raw value 0 or 1/, JSON.stringify(bad));
  }
  assert.deepEqual(buildIdentityFileContents({
    productVersion: "0.45.0",
    releaseChannel: "preview",
    gitSha: SHA,
    gitDirty: true
  }).buildInfo, {
    schemaVersion: 1,
    productVersion: "0.45.0",
    releaseChannel: "preview",
    gitSha: SHA,
    gitDirty: true
  });
  assert.throws(() => buildIdentityFileContents({
    productVersion: "0.45.0",
    releaseChannel: "preview",
    gitSha: SHA,
    gitDirty: "1"
  }), /boolean/);
});

test("legacy stamp writer rejects missing or coerced dirty values", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-rev-dirty-"));
  const out = path.join(dir, "BUILD_REVISION");
  try {
    for (const bad of [undefined, "", "true", "2"]) {
      const env = { ...process.env, LUCY_GIT_SHA: SHA };
      if (bad === undefined) delete env.LUCY_GIT_DIRTY;
      else env.LUCY_GIT_DIRTY = bad;
      const result = spawnSync(process.execPath, [SCRIPT, out], { env, encoding: "utf8" });
      assert.notEqual(result.status, 0, `dirty=${JSON.stringify(bad)} must be rejected`);
      assert.equal(existsSync(out), false);
    }
    for (const good of ["0", "1"]) {
      const result = spawnSync(process.execPath, [SCRIPT, out], {
        env: { ...process.env, LUCY_GIT_SHA: SHA, LUCY_GIT_DIRTY: good },
        encoding: "utf8"
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(out, "utf8"), good === "1" ? `${SHA}-dirty\n` : `${SHA}\n`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-build-inputs compares context VERSION and frontend value", () => {
  assert.deepEqual(verifyBuildInputs({
    productVersion: "0.45.0",
    frontendVersion: "0.45.0",
    releaseChannel: "preview",
    gitSha: SHA,
    gitDirtyFlag: "0",
    contextVersion: "0.45.0"
  }), {
    productVersion: "0.45.0",
    frontendVersion: "0.45.0",
    releaseChannel: "preview",
    gitSha: SHA,
    gitDirty: false
  });
  assert.throws(() => verifyBuildInputs({
    productVersion: "0.45.0",
    frontendVersion: "0.44.2",
    releaseChannel: "preview",
    gitSha: SHA,
    gitDirtyFlag: "0",
    contextVersion: "0.45.0"
  }), /VITE_LUCY_VERSION.*does not match LUCY_VERSION/);
  assert.throws(() => verifyBuildInputs({
    productVersion: "0.45.0",
    frontendVersion: "0.45.0",
    releaseChannel: "preview",
    gitSha: SHA,
    gitDirtyFlag: "0",
    contextVersion: "0.44.2"
  }), /context VERSION.*does not match/);
  assert.throws(() => verifyBuildInputs({
    productVersion: "0.45.0",
    frontendVersion: "0.45.0",
    releaseChannel: "stable",
    gitSha: SHA,
    gitDirtyFlag: "0",
    contextVersion: "0.45.0"
  }), /LUCY_RELEASE_CHANNEL/);
});

function cleanupIdentityFixture(base, identityDir) {
  const unlock = (dir) => {
    try { chmodSync(dir, 0o755); } catch { /* missing */ }
  };
  unlock(identityDir);
  unlock(path.dirname(identityDir));
  unlock(path.dirname(path.dirname(identityDir)));
  rmSync(base, { recursive: true, force: true });
}

test("writeBuildIdentityFiles writes three root-format files and compatibility copies", () => {
  const base = mkdtempSync(path.join(tmpdir(), "lucy-identity-"));
  const compatDir = path.join(base, "app");
  const identityDir = path.join(base, "root", "lucy", "build");
  mkdirSync(compatDir, { recursive: true });
  writeFileSync(path.join(compatDir, "VERSION"), "0.45.0\n");
  try {
    const written = writeBuildIdentityFiles({
      identityDir,
      compatDir,
      productVersion: "0.45.0",
      frontendVersion: "0.45.0",
      releaseChannel: "preview",
      gitSha: SHA,
      gitDirtyFlag: "1",
      expectedRootOwner: false
    });
    assert.equal(written.buildInfo.releaseChannel, "preview");
    assert.equal(readFileSync(path.join(identityDir, "VERSION"), "utf8"), "0.45.0\n");
    assert.equal(readFileSync(path.join(identityDir, "BUILD_REVISION"), "utf8"), `${SHA}-dirty\n`);
    const info = JSON.parse(readFileSync(path.join(identityDir, "BUILD_INFO.json"), "utf8"));
    assert.deepEqual(Object.keys(info).sort(), ["gitDirty", "gitSha", "productVersion", "releaseChannel", "schemaVersion"]);
    assert.deepEqual(info, {
      schemaVersion: 1,
      productVersion: "0.45.0",
      releaseChannel: "preview",
      gitSha: SHA,
      gitDirty: true
    });
    assert.equal(readFileSync(path.join(compatDir, "VERSION"), "utf8"), "0.45.0\n");
    assert.equal(readFileSync(path.join(compatDir, "BUILD_REVISION"), "utf8"), `${SHA}-dirty\n`);
    assert.equal(statSync(path.join(identityDir, "VERSION")).mode & 0o777, 0o444);
    assert.equal(statSync(identityDir).mode & 0o777, 0o555);
    assert.equal(statSync(path.dirname(identityDir)).mode & 0o777, 0o555);

    // Context VERSION mismatch is rejected before touching the identity tree.
    assert.throws(() => writeBuildIdentityFiles({
      identityDir: path.join(base, "root2", "lucy", "build"),
      compatDir,
      productVersion: "0.46.0",
      frontendVersion: "0.46.0",
      releaseChannel: "preview",
      gitSha: SHA,
      gitDirtyFlag: "0",
      expectedRootOwner: false
    }), /does not match LUCY_VERSION/);
    assert.equal(existsSync(path.join(base, "root2")), false);
  } finally {
    cleanupIdentityFixture(base, identityDir);
    try { chmodSync(path.join(base, "root2"), 0o755); } catch { /* missing */ }
    rmSync(path.join(base, "root2"), { recursive: true, force: true });
  }
});

test("writeBuildIdentityFiles rejects symlinked identity paths", () => {
  const base = mkdtempSync(path.join(tmpdir(), "lucy-identity-link-"));
  const compatDir = path.join(base, "app");
  const realDir = path.join(base, "real");
  const linkDir = path.join(base, "link");
  mkdirSync(compatDir, { recursive: true });
  mkdirSync(realDir, { recursive: true });
  writeFileSync(path.join(compatDir, "VERSION"), "0.45.0\n");
  symlinkSync(realDir, linkDir);
  try {
    assert.throws(() => writeBuildIdentityFiles({
      identityDir: linkDir,
      compatDir,
      productVersion: "0.45.0",
      frontendVersion: "0.45.0",
      releaseChannel: "preview",
      gitSha: SHA,
      gitDirtyFlag: "0",
      expectedRootOwner: false
    }), /real directory, not a symlink/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("write-build-identity CLI writes the new format and rejects bad dirty", () => {
  const base = mkdtempSync(path.join(tmpdir(), "lucy-identity-cli-"));
  const compatDir = path.join(base, "app");
  const identityDir = path.join(base, "root", "lucy", "build");
  mkdirSync(compatDir, { recursive: true });
  writeFileSync(path.join(compatDir, "VERSION"), "0.45.0\n");
  const env = {
    ...process.env,
    LUCY_VERSION: "0.45.0",
    VITE_LUCY_VERSION: "0.45.0",
    LUCY_RELEASE_CHANNEL: "unknown",
    LUCY_GIT_SHA: SHA,
    LUCY_GIT_DIRTY: "0"
  };
  try {
    const ok = spawnSync(process.execPath, [SCRIPT, "--write-build-identity", "--identity-dir", identityDir, "--compat-dir", compatDir], {
      env,
      encoding: "utf8"
    });
    assert.equal(ok.status, 0, ok.stderr);
    const info = JSON.parse(readFileSync(path.join(identityDir, "BUILD_INFO.json"), "utf8"));
    assert.equal(info.releaseChannel, "unknown");
    assert.equal(info.gitDirty, false);

    const bad = spawnSync(process.execPath, [SCRIPT, "--verify-build-inputs", "--compat-dir", compatDir], {
      env: { ...env, LUCY_GIT_DIRTY: "true" },
      encoding: "utf8"
    });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /raw value 0 or 1/);
  } finally {
    cleanupIdentityFixture(base, identityDir);
  }
});

test("source collection rejects git failures and raw env mismatches", () => {
  const base = mkdtempSync(path.join(tmpdir(), "lucy-source-"));
  const repo = path.join(base, "repo");
  mkdirSync(repo);
  try {
    writeFileSync(path.join(repo, "VERSION"), "0.45.0\n");
    assert.throws(() => collectBuildSource({ repoRoot: repo }), /git rev-parse HEAD failed/);
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
    execFileSync("git", ["add", "VERSION"], { cwd: repo });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });
    const clean = collectBuildSource({ repoRoot: repo });
    assert.equal(clean.productVersion, "0.45.0");
    assert.match(clean.gitSha, /^[0-9a-f]{40}$/);
    assert.equal(clean.gitDirty, false);

    assert.deepEqual(resolveOrdinaryBuildSource({ repoRoot: repo, env: {} }), {
      productVersion: "0.45.0",
      gitSha: clean.gitSha,
      gitDirty: false,
      gitDirtyFlag: "0",
      releaseChannel: "preview"
    });
    assert.throws(() => resolveOrdinaryBuildSource({ repoRoot: repo, env: { LUCY_GIT_DIRTY: "true" } }), /raw value 0 or 1/);
    assert.throws(() => resolveOrdinaryBuildSource({ repoRoot: repo, env: { LUCY_GIT_DIRTY: "1" } }), /does not match source status=0/);
    assert.throws(() => resolveOrdinaryBuildSource({ repoRoot: repo, env: { LUCY_GIT_SHA: OTHER } }), /does not match source HEAD/);
    assert.throws(() => resolveOrdinaryBuildSource({ repoRoot: repo, env: { LUCY_VERSION: "0.44.2" } }), /does not match VERSION/);
    assert.throws(() => resolveOrdinaryBuildSource({ repoRoot: repo, env: { LUCY_RELEASE_CHANNEL: "unknown" } }), /only accepts LUCY_RELEASE_CHANNEL=preview/);
    assert.throws(() => resolveOrdinaryBuildSource({ repoRoot: repo, env: { LUCY_RELEASE_CHANNEL: "" } }), /preview, unknown/);

    writeFileSync(path.join(repo, "local.txt"), "dirty\n");
    const dirty = collectBuildSource({ repoRoot: repo });
    assert.equal(dirty.gitDirty, true);
    writeFileSync(path.join(repo, "local.txt"), "altered\n");
    assert.throws(() => assertBuildSourceUnchanged(dirty, collectBuildSource({ repoRoot: repo }), "build"), /dirtyDigest/);
    assert.throws(() => assertBuildSourceUnchanged(clean, dirty, "build"), /source changed during build/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

const IMAGE_ID = `sha256:${"c".repeat(64)}`;
const SOURCE = {
  productVersion: "0.45.0",
  releaseChannel: "preview",
  gitSha: SHA,
  gitDirty: true
};

test("print-build-source CLI emits the five strict source lines or fails closed", () => {
  const ok = spawnSync(process.execPath, [SCRIPT, "--print-build-source", "--repo-root", ROOT], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  const lines = ok.stdout.trim().split("\n");
  assert.equal(lines.length, 5);
  assert.match(lines[4], /^(clean|[a-f0-9]{64})$/);
  assert.match(lines[0], /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  assert.match(lines[1], /^[0-9a-f]{40}$/);
  assert.ok(lines[2] === "0" || lines[2] === "1");
  assert.equal(lines[3], "preview");

  const bad = spawnSync(process.execPath, [SCRIPT, "--print-build-source", "--repo-root", path.join(tmpdir(), `lucy-no-such-repo-${process.pid}`)], {
    encoding: "utf8"
  });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /FAIL:/);
});

test("build receipt records format, entry, source, platform, image ID and digest types", () => {
  const receipt = createBuildReceipt({
    entry: "upgrade",
    identityFormat: "schema1",
    source: SOURCE,
    platform: "linux/amd64",
    imageId: IMAGE_ID,
    imageRef: "project-lucy:demo",
    digests: [
      { type: "image-id", value: IMAGE_ID },
      { type: "manifest", value: `sha256:${"d".repeat(64)}` }
    ],
    recordedAt: "2026-12-27T00:00:00.000Z"
  });
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.identityFormat, "schema1");
  assert.equal(receipt.entry, "upgrade");
  assert.deepEqual(receipt.source, SOURCE);
  assert.equal(receipt.platform, "linux/amd64");
  assert.equal(receipt.imageId, IMAGE_ID);
  assert.deepEqual(receipt.digests.map((entry) => entry.type), ["image-id", "manifest"]);
  assert.deepEqual(validateBuildReceipt(receipt), receipt);

  assert.throws(() => createBuildReceipt({
    entry: "upgrade",
    source: { ...SOURCE, releaseChannel: "stable" },
    platform: "linux/amd64",
    imageId: IMAGE_ID
  }), /preview, unknown/);
  assert.throws(() => createBuildReceipt({
    entry: "upgrade",
    source: { ...SOURCE, gitDirty: "1" },
    platform: "linux/amd64",
    imageId: IMAGE_ID
  }), /boolean/);
  assert.throws(() => createBuildReceipt({
    entry: "Bad Entry",
    source: SOURCE,
    platform: "linux/amd64",
    imageId: IMAGE_ID
  }), /entry must match/);
  assert.throws(() => createBuildReceipt({
    entry: "upgrade",
    source: SOURCE,
    platform: "linux",
    imageId: IMAGE_ID
  }), /platform/);
  assert.throws(() => createBuildReceipt({
    entry: "upgrade",
    source: SOURCE,
    platform: "linux/amd64",
    imageId: "not-a-digest"
  }), /imageId/);
  assert.throws(() => createBuildReceipt({
    entry: "upgrade",
    source: SOURCE,
    platform: "linux/amd64",
    imageId: IMAGE_ID,
    digests: [{ type: "manifest", value: IMAGE_ID }]
  }), /image-id/);
  assert.throws(() => validateBuildReceipt({ ...receipt, extra: true }), /unexpected receipt field/);
  assert.throws(() => validateBuildReceipt({ ...receipt, schemaVersion: 2 }), /unsupported receipt schemaVersion/);
});

test("build receipt inspects the real image and rejects label or identity mismatches", () => {
  const goodInspect = () => ({ id: IMAGE_ID, platform: "linux/amd64", schemaLabel: "1" });
  const receipt = buildReceiptFromInspect({
    entry: "p0-smoke",
    source: SOURCE,
    platform: "linux/amd64",
    imageRef: "project-lucy:demo",
    inspectImage: goodInspect
  });
  assert.equal(receipt.imageId, IMAGE_ID);
  assert.deepEqual(receipt.digests, [{ type: "image-id", value: IMAGE_ID }]);

  assert.throws(() => buildReceiptFromInspect({
    entry: "p0-smoke",
    source: SOURCE,
    platform: "linux/amd64",
    imageRef: "project-lucy:demo",
    inspectImage: () => ({ id: IMAGE_ID, platform: "linux/amd64", schemaLabel: null })
  }), /io\.lucy\.build\.schema=1/);
  assert.throws(() => buildReceiptFromInspect({
    entry: "p0-smoke",
    identityFormat: "legacy",
    source: SOURCE,
    platform: "linux/amd64",
    imageRef: "project-lucy:demo",
    inspectImage: goodInspect
  }), /legacy receipt rejected/);
  assert.throws(() => buildReceiptFromInspect({
    entry: "p0-smoke",
    source: SOURCE,
    platform: "linux/amd64",
    imageRef: "project-lucy:demo",
    imageId: `sha256:${"e".repeat(64)}`,
    inspectImage: goodInspect
  }), /does not match actual image ID/);
  assert.throws(() => buildReceiptFromInspect({
    entry: "p0-smoke",
    source: SOURCE,
    platform: "linux/arm64",
    imageRef: "project-lucy:demo",
    inspectImage: goodInspect
  }), /does not match actual image platform/);

  const withDigest = buildReceiptFromInspect({
    entry: "demo",
    source: SOURCE,
    platform: "linux/amd64",
    imageRef: "project-lucy:demo",
    digests: [{ type: "manifest", value: `sha256:${"f".repeat(64)}` }],
    inspectImage: goodInspect
  });
  assert.deepEqual(withDigest.digests.map((entry) => entry.type), ["image-id", "manifest"]);
});

test("build receipt CLI writes an independent JSON file and rejects bad inputs", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-receipt-cli-"));
  const out = path.join(dir, "receipt.json");
  const inspectImage = () => ({ id: IMAGE_ID, platform: "linux/amd64", schemaLabel: "1" });
  try {
    const outcome = runReceiptCli([
      "--out", out,
      "--entry", "split",
      "--identity-format", "schema1",
      "--image-ref", "project-lucy:demo",
      "--image-id", IMAGE_ID,
      "--platform", "linux/amd64",
      "--product-version", "0.45.0",
      "--release-channel", "preview",
      "--git-sha", SHA,
      "--git-dirty", "1",
      "--manifest-digest", `sha256:${"a".repeat(64)}`
    ], { inspectImage });
    assert.equal(outcome.receipt.identityFormat, "schema1");
    const stored = JSON.parse(readFileSync(out, "utf8"));
    assert.deepEqual(stored, outcome.receipt);
    assert.deepEqual(stored.digests.map((entry) => entry.type), ["image-id", "manifest"]);
    assert.throws(() => runReceiptCli([
      "--out", out,
      "--entry", "split",
      "--image-ref", "project-lucy:demo",
      "--product-version", "0.45.0",
      "--release-channel", "preview",
      "--git-sha", SHA,
      "--git-dirty", "true"
    ], { inspectImage }), /raw value 0 or 1/);
    assert.throws(() => runReceiptCli(["--entry", "split"], { inspectImage }), /--out is required/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
