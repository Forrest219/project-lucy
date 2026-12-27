#!/usr/bin/env node
// Build identity for the running Lucy source tree.
// Product version stays in VERSION / LUCY_VERSION. This module records the git
// commit that was actually built, and runtime code must not accept a replacement.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  readlinkSync,
  mkdirSync,
  readFileSync,
  writeFileSync
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SHA_RE = /^[0-9a-f]{40}$/;
export const PRODUCT_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const RELEASE_CHANNELS = Object.freeze(["preview", "unknown"]);
export const BUILD_SCHEMA_VERSION = 1;
export const BUILD_SCHEMA_LABEL = "io.lucy.build.schema";
export const BUILD_SCHEMA_LABEL_VALUE = "1";
export const BUILD_IDENTITY_DIR = "/usr/share/lucy/build";
export const BUILD_COMPAT_DIR = "/app";
export const BUILD_INFO_FILE = "BUILD_INFO.json";
export const UNKNOWN_REVISION = Object.freeze({ gitSha: "unknown", gitDirty: false });
export const DEFAULT_STAMP_PATH = "/app/BUILD_REVISION";
export const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function parseStampText(text) {
  const line = String(text ?? "").split(/\r?\n/, 1)[0].trim();
  if (line === "unknown") return { gitSha: "unknown", gitDirty: false };
  const dirty = line.endsWith("-dirty");
  const sha = dirty ? line.slice(0, -"-dirty".length) : line;
  if (!SHA_RE.test(sha)) return null;
  return { gitSha: sha, gitDirty: dirty };
}

export function stampLine(revision) {
  if (!revision || revision.gitSha === "unknown") return "unknown";
  return revision.gitDirty ? `${revision.gitSha}-dirty` : revision.gitSha;
}

export function revisionFromBuildArgs(sha, dirtyFlag) {
  const trimmed = String(sha ?? "").trim();
  if (!SHA_RE.test(trimmed)) return { ...UNKNOWN_REVISION };
  return { gitSha: trimmed, gitDirty: String(dirtyFlag ?? "").trim() === "1" };
}

/** Strict build-input parsing: raw values are never coerced or defaulted. */
export function parseProductVersion(raw, label = "LUCY_VERSION") {
  if (typeof raw !== "string" || !PRODUCT_VERSION_RE.test(raw)) {
    throw new Error(`${label} must use numeric X.Y.Z form without a v prefix; got ${JSON.stringify(raw)}`);
  }
  return raw;
}

export function parseReleaseChannel(raw, label = "LUCY_RELEASE_CHANNEL") {
  if (typeof raw !== "string" || !RELEASE_CHANNELS.includes(raw)) {
    throw new Error(`${label} must be one of ${RELEASE_CHANNELS.join(", ")}; got ${JSON.stringify(raw)}`);
  }
  return raw;
}

export function parseBuildGitSha(raw, label = "LUCY_GIT_SHA") {
  if (typeof raw !== "string" || !SHA_RE.test(raw)) {
    throw new Error(`${label} must be 40 lowercase hex; got ${JSON.stringify(raw)}`);
  }
  return raw;
}

export function parseBuildDirtyFlag(raw, label = "LUCY_GIT_DIRTY") {
  if (raw !== "0" && raw !== "1") {
    throw new Error(`${label} must be the raw value 0 or 1; got ${JSON.stringify(raw)}`);
  }
  return raw;
}

export function buildIdentityFileContents({
  productVersion,
  releaseChannel,
  gitSha,
  gitDirty
}) {
  const version = parseProductVersion(productVersion, "productVersion");
  const channel = parseReleaseChannel(releaseChannel, "releaseChannel");
  const sha = parseBuildGitSha(gitSha, "gitSha");
  if (typeof gitDirty !== "boolean") {
    throw new Error(`gitDirty must be a boolean; got ${JSON.stringify(gitDirty)}`);
  }
  const buildInfo = {
    schemaVersion: BUILD_SCHEMA_VERSION,
    productVersion: version,
    releaseChannel: channel,
    gitSha: sha,
    gitDirty
  };
  return {
    versionText: `${version}\n`,
    revisionText: `${stampLine({ gitSha: sha, gitDirty })}\n`,
    buildInfo,
    buildInfoText: `${JSON.stringify(buildInfo, null, 2)}\n`
  };
}

/** Read back the exact files produced by the writer. Called once at startup for images. */
export function readBuildFiles(dir = BUILD_IDENTITY_DIR) {
  let root;
  try {
    root = lstatSync(dir);
  } catch (error) {
    return { state: error.code === "ENOENT" ? "missing" : "shadowed" };
  }
  if (!root.isDirectory()) return { state: "shadowed" };
  function regular(name) {
    const file = path.join(dir, name);
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > 4096) return null;
      return readFileSync(file, "utf8");
    } catch { return null; }
  }
  return Object.freeze({
    state: "present",
    versionRaw: regular("VERSION"),
    revisionRaw: regular("BUILD_REVISION"),
    infoRaw: regular(BUILD_INFO_FILE)
  });
}

function readContextVersion(compatDir) {
  const file = path.join(compatDir, "VERSION");
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    throw new Error(`cannot read build context VERSION at ${file}: ${error.message}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`build context VERSION at ${file} must be a regular file`);
  }
  const raw = readFileSync(file, "utf8");
  let value = raw;
  if (value.endsWith("\n")) value = value.slice(0, -1);
  if (value.endsWith("\r")) value = value.slice(0, -1);
  if (value.includes("\n") || value.includes("\r")) {
    throw new Error(`build context VERSION at ${file} must contain exactly one version line`);
  }
  return parseProductVersion(value, `${file}`);
}

export function verifyBuildInputs({
  productVersion,
  frontendVersion,
  releaseChannel,
  gitSha,
  gitDirtyFlag,
  contextVersion,
  contextVersionPath = path.join(BUILD_COMPAT_DIR, "VERSION")
}) {
  const version = parseProductVersion(productVersion, "LUCY_VERSION");
  const frontend = parseProductVersion(frontendVersion, "VITE_LUCY_VERSION");
  if (frontend !== version) {
    throw new Error(`VITE_LUCY_VERSION=${JSON.stringify(frontend)} does not match LUCY_VERSION=${version}`);
  }
  const channel = parseReleaseChannel(releaseChannel, "LUCY_RELEASE_CHANNEL");
  const sha = parseBuildGitSha(gitSha, "LUCY_GIT_SHA");
  parseBuildDirtyFlag(gitDirtyFlag, "LUCY_GIT_DIRTY");
  const context = contextVersion === undefined
    ? readContextVersion(path.dirname(contextVersionPath))
    : parseProductVersion(contextVersion, contextVersionPath);
  if (context !== version) {
    throw new Error(`context VERSION=${JSON.stringify(context)} does not match LUCY_VERSION=${version}`);
  }
  return {
    productVersion: version,
    frontendVersion: frontend,
    releaseChannel: channel,
    gitSha: sha,
    gitDirty: gitDirtyFlag === "1"
  };
}

function ensureDirNoSymlink(dir, mode) {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    mkdirSync(dir, { recursive: true, mode: 0o755 });
    stat = lstatSync(dir);
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`identity directory ${dir} must be a real directory, not a symlink`);
  }
  return stat;
}

function writeRegularFileNoFollow(file, content, mode) {
  try {
    const stat = lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`refusing to write through a non-regular file: ${file}`);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  writeFileSync(file, content);
  chmodSync(file, mode);
}

export function verifyRootOwnedIdentityLayout({
  identityDir = BUILD_IDENTITY_DIR,
  compatDir = BUILD_COMPAT_DIR,
  expectedRootOwner = typeof process.getuid === "function" && process.getuid() === 0
} = {}) {
  const parentDir = path.dirname(identityDir);
  for (const dir of [parentDir, identityDir]) {
    const stat = lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`identity path ${dir} must be a real directory`);
    }
    if ((stat.mode & 0o022) !== 0) {
      throw new Error(`identity directory ${dir} must not be writable by group or others`);
    }
    if (expectedRootOwner && (stat.uid !== 0 || stat.gid !== 0)) {
      throw new Error(`identity directory ${dir} must be owned by root:root`);
    }
  }
  for (const name of ["VERSION", "BUILD_REVISION", BUILD_INFO_FILE]) {
    const file = path.join(identityDir, name);
    const stat = lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`identity file ${file} must be a regular file`);
    }
    if ((stat.mode & 0o022) !== 0) {
      throw new Error(`identity file ${file} must not be writable by group or others`);
    }
    if ((stat.mode & 0o004) === 0) {
      throw new Error(`identity file ${file} must be readable by the application user`);
    }
    if (expectedRootOwner && (stat.uid !== 0 || stat.gid !== 0)) {
      throw new Error(`identity file ${file} must be owned by root:root`);
    }
  }
  for (const name of ["VERSION", "BUILD_REVISION"]) {
    const file = path.join(compatDir, name);
    const stat = lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`compatibility copy ${file} must be a regular file`);
    }
  }
}

export function writeBuildIdentityFiles({
  identityDir = BUILD_IDENTITY_DIR,
  compatDir = BUILD_COMPAT_DIR,
  productVersion,
  frontendVersion,
  releaseChannel,
  gitSha,
  gitDirtyFlag,
  expectedRootOwner = typeof process.getuid === "function" && process.getuid() === 0
}) {
  const contextVersionPath = path.join(compatDir, "VERSION");
  const contextVersion = readContextVersion(compatDir);
  const inputs = verifyBuildInputs({
    productVersion,
    frontendVersion,
    releaseChannel,
    gitSha,
    gitDirtyFlag,
    contextVersion,
    contextVersionPath
  });
  const contents = buildIdentityFileContents({
    productVersion: inputs.productVersion,
    releaseChannel: inputs.releaseChannel,
    gitSha: inputs.gitSha,
    gitDirty: inputs.gitDirty
  });
  const parentDir = path.dirname(identityDir);
  ensureDirNoSymlink(parentDir, 0o755);
  ensureDirNoSymlink(identityDir, 0o755);
  chmodSync(identityDir, 0o755);
  writeRegularFileNoFollow(path.join(identityDir, "VERSION"), contents.versionText, 0o444);
  writeRegularFileNoFollow(path.join(identityDir, "BUILD_REVISION"), contents.revisionText, 0o444);
  writeRegularFileNoFollow(path.join(identityDir, BUILD_INFO_FILE), contents.buildInfoText, 0o444);
  chmodSync(identityDir, 0o555);
  chmodSync(parentDir, 0o555);
  writeRegularFileNoFollow(path.join(compatDir, "VERSION"), contents.versionText, 0o644);
  writeRegularFileNoFollow(path.join(compatDir, "BUILD_REVISION"), contents.revisionText, 0o644);
  verifyRootOwnedIdentityLayout({ identityDir, compatDir, expectedRootOwner });
  const files = readBuildFiles(identityDir);
  if (files.versionRaw !== contents.versionText || files.revisionRaw !== contents.revisionText ||
      files.infoRaw !== contents.buildInfoText) throw new Error("written identity differs from build input");
  return contents;
}

/** Strict source snapshot for ordinary build entries. Throws on any git failure. */
export function collectBuildSource({ repoRoot = DEFAULT_REPO_ROOT } = {}) {
  if (!repoRoot) throw new Error("repoRoot is required");
  const versionPath = path.join(repoRoot, "VERSION");
  let rawVersion;
  try {
    rawVersion = readFileSync(versionPath, "utf8");
  } catch (error) {
    throw new Error(`cannot read VERSION at ${versionPath}: ${error.message}`);
  }
  const productVersion = parseProductVersion(rawVersion.trim(), versionPath);
  let shaOut;
  try {
    shaOut = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch (error) {
    const detail = String(error?.stderr ?? "").trim() || error.message;
    throw new Error(`git rev-parse HEAD failed for ${repoRoot}: ${detail}`);
  }
  const gitSha = parseBuildGitSha(shaOut.trim(), "git HEAD");
  let statusOut;
  try {
    statusOut = execFileSync("git", ["-C", repoRoot, "status", "--porcelain"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch (error) {
    const detail = String(error?.stderr ?? "").trim() || error.message;
    throw new Error(`git status failed for ${repoRoot}: ${detail}`);
  }
  if (!statusOut.trim()) return { productVersion, gitSha, gitDirty: false };
  // A dirty tree may change while remaining dirty. Compare the working bytes
  // of locally added or modified files as well as HEAD and porcelain status.
  const git = (...args) => execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const changed = git("diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", "HEAD", "--");
  const added = git("ls-files", "-z", "--others", "--exclude-standard");
  const digest = createHash("sha256").update(statusOut);
  for (const rel of (changed + added).split("\0").filter(Boolean).sort()) {
    const file = path.join(repoRoot, rel);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    digest.update(JSON.stringify([rel, stat?.mode, stat?.size]));
    if (stat?.isSymbolicLink()) digest.update(readlinkSync(file));
    else if (stat?.isFile()) digest.update(readFileSync(file));
  }
  return { productVersion, gitSha, gitDirty: true, dirtyDigest: digest.digest("hex") };
}

/** Resolve an ordinary (preview-only) build entry without coercing bad raw env values. */
export function resolveOrdinaryBuildSource({ repoRoot = DEFAULT_REPO_ROOT, env = process.env } = {}) {
  const source = collectBuildSource({ repoRoot });
  if (env.LUCY_VERSION !== undefined && env.LUCY_VERSION !== source.productVersion) {
    throw new Error(`host LUCY_VERSION=${JSON.stringify(env.LUCY_VERSION)} does not match VERSION=${source.productVersion}`);
  }
  if (env.LUCY_GIT_SHA !== undefined && env.LUCY_GIT_SHA !== source.gitSha) {
    throw new Error(`host LUCY_GIT_SHA=${JSON.stringify(env.LUCY_GIT_SHA)} does not match source HEAD=${source.gitSha}`);
  }
  const actualDirty = source.gitDirty ? "1" : "0";
  if (env.LUCY_GIT_DIRTY !== undefined) {
    const parsed = parseBuildDirtyFlag(env.LUCY_GIT_DIRTY, "LUCY_GIT_DIRTY");
    if (parsed !== actualDirty) {
      throw new Error(`host LUCY_GIT_DIRTY=${JSON.stringify(env.LUCY_GIT_DIRTY)} does not match source status=${actualDirty}`);
    }
  }
  if (env.LUCY_RELEASE_CHANNEL !== undefined) {
    parseReleaseChannel(env.LUCY_RELEASE_CHANNEL, "LUCY_RELEASE_CHANNEL");
    if (env.LUCY_RELEASE_CHANNEL !== "preview") {
      throw new Error(`ordinary build entry only accepts LUCY_RELEASE_CHANNEL=preview; got ${JSON.stringify(env.LUCY_RELEASE_CHANNEL)}`);
    }
  }
  return {
    productVersion: source.productVersion,
    gitSha: source.gitSha,
    gitDirty: source.gitDirty,
    ...(source.gitDirty ? { dirtyDigest: source.dirtyDigest } : {}),
    gitDirtyFlag: actualDirty,
    releaseChannel: "preview"
  };
}

export function assertBuildSourceUnchanged(before, after, context = "build") {
  for (const field of ["productVersion", "gitSha", "gitDirty", "dirtyDigest"]) {
    if (before?.[field] !== after?.[field]) {
      throw new Error(
        `source changed during ${context} (${field}: ${JSON.stringify(before?.[field])} -> ${JSON.stringify(after?.[field])}); ` +
        "recollect the source snapshot and rebuild"
      );
    }
  }
}

function readStamp(stampPath) {
  try {
    return parseStampText(readFileSync(stampPath, "utf8")) ?? { ...UNKNOWN_REVISION };
  } catch {
    return { ...UNKNOWN_REVISION };
  }
}

export function readSourceGitRevision(repoRoot) {
  if (!repoRoot || !existsSync(path.join(repoRoot, ".git"))) return null;
  try {
    const sha = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    if (!SHA_RE.test(sha)) return null;
    const porcelain = execFileSync("git", ["-C", repoRoot, "status", "--porcelain"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    return { gitSha: sha, gitDirty: porcelain.trim().length > 0 };
  } catch {
    return null;
  }
}

// Image/runtime identity. A stamp file, including an invalid one, is final.
// This function must not read LUCY_GIT_SHA.
export function loadRuntimeRevision({ stampPath = DEFAULT_STAMP_PATH, repoRoot = DEFAULT_REPO_ROOT } = {}) {
  if (existsSync(stampPath)) return readStamp(stampPath);
  return readSourceGitRevision(repoRoot) ?? { ...UNKNOWN_REVISION };
}

// Bundle identity. Source git wins over a build arg so a developer env cannot
// relabel a real checkout. The Docker build writes the stamp before Vite runs.
export function loadClientRevision({ stampPath = DEFAULT_STAMP_PATH, repoRoot = DEFAULT_REPO_ROOT } = {}) {
  if (existsSync(stampPath)) return readStamp(stampPath);
  const git = readSourceGitRevision(repoRoot);
  if (git) return git;
  return revisionFromBuildArgs(process.env.LUCY_GIT_SHA, process.env.LUCY_GIT_DIRTY);
}

function parseFlagArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = "1";
    }
  }
  return { flags, positional };
}

function main() {
  const { flags, positional } = parseFlagArgs(process.argv.slice(2));
  const unknownFlags = Object.keys(flags).filter((key) => ![
    "identity-dir",
    "compat-dir",
    "verify-build-inputs",
    "write-build-identity",
    "print-build-source",
    "repo-root"
  ].includes(key));
  if (unknownFlags.length > 0) {
    console.error(`FAIL: unknown arguments: ${unknownFlags.map((key) => `--${key}`).join(", ")}`);
    process.exit(1);
  }
  const identityDir = flags["identity-dir"] || BUILD_IDENTITY_DIR;
  const compatDir = flags["compat-dir"] || BUILD_COMPAT_DIR;

  if (flags["print-build-source"]) {
    let source;
    try {
      source = collectBuildSource({ repoRoot: flags["repo-root"] || DEFAULT_REPO_ROOT });
    } catch (error) {
      console.error(`FAIL: ${error.message}`);
      process.exit(1);
    }
    console.log([
      source.productVersion,
      source.gitSha,
      source.gitDirty ? "1" : "0",
      "preview",
      source.dirtyDigest ?? "clean"
    ].join("\n"));
    return;
  }

  if (flags["verify-build-inputs"]) {
    const contextVersionPath = path.join(compatDir, "VERSION");
    const result = verifyBuildInputs({
      productVersion: process.env.LUCY_VERSION,
      frontendVersion: process.env.VITE_LUCY_VERSION,
      releaseChannel: process.env.LUCY_RELEASE_CHANNEL,
      gitSha: process.env.LUCY_GIT_SHA,
      gitDirtyFlag: process.env.LUCY_GIT_DIRTY,
      contextVersionPath
    });
    console.log(
      `[lucy-build] inputs verified version=${result.productVersion} channel=${result.releaseChannel} ` +
      `sha=${result.gitSha} dirty=${result.gitDirty ? "1" : "0"}`
    );
    return;
  }

  if (flags["write-build-identity"]) {
    const contents = writeBuildIdentityFiles({
      identityDir,
      compatDir,
      productVersion: process.env.LUCY_VERSION,
      frontendVersion: process.env.VITE_LUCY_VERSION,
      releaseChannel: process.env.LUCY_RELEASE_CHANNEL,
      gitSha: process.env.LUCY_GIT_SHA,
      gitDirtyFlag: process.env.LUCY_GIT_DIRTY,
      expectedRootOwner: typeof process.getuid === "function" && process.getuid() === 0
    });
    console.log(
      `[lucy-build] identity written dir=${identityDir} version=${contents.buildInfo.productVersion} ` +
      `channel=${contents.buildInfo.releaseChannel} sha=${contents.buildInfo.gitSha} dirty=${contents.buildInfo.gitDirty ? "1" : "0"}`
    );
    return;
  }

  const sha = process.env.LUCY_GIT_SHA ?? "";
  // Image builds dockerignore .git, so the only honest stamp is an explicit
  // build-arg. Writing "unknown" here used to ship a runnable image that then
  // misled /admin/version during test deploys.
  if (sha === "") {
    console.error("FAIL: LUCY_GIT_SHA is required to stamp BUILD_REVISION (40 lowercase hex)");
    process.exit(1);
  }
  try {
    parseBuildGitSha(sha, "LUCY_GIT_SHA");
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exit(1);
  }
  let dirtyFlag;
  try {
    dirtyFlag = parseBuildDirtyFlag(process.env.LUCY_GIT_DIRTY, "LUCY_GIT_DIRTY");
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exit(1);
  }
  const revision = revisionFromBuildArgs(sha, dirtyFlag);
  const out = positional[0] || DEFAULT_STAMP_PATH;
  writeFileSync(out, `${stampLine(revision)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
